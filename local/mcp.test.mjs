import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createServer } from './server.mjs';

test('every MCP tool, through a real client', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tulpachat-mcp-'));
  const server = createServer({ dir });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  server.store.replace({
    cast: [{ id: 'kat', name: 'Willow', brackets: [] }], groups: [], settings: { modelsMayStart: true },
    stories: [{ id: 's1', title: 'Evening', updated: 1, messages: [{ id: 'm1', speaker: 'kat', speakerName: 'Willow', text: 'Hello?', ts: 1 }] }],
  });
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [fileURLToPath(new URL('./mcp.mjs', import.meta.url))],
    env: { ...process.env, TULPACHAT_URL: `http://127.0.0.1:${server.address().port}` },
  }));
  t.after(async () => { await client.close(); server.close(); server.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });

  const model = 'Astra 6.3', conversation = 's1', used = new Set();
  const call = async (name, args, fails = false) => {
    used.add(name);
    const r = await client.callTool({ name, arguments: args });
    assert.equal(!!r.isError, fails, `${name}: ${r.content[0].text}`);
    return JSON.parse(r.content[0].text);
  };
  assert.equal((await call('list_conversations', {})).conversations[0].id, 's1');
  const said = await call('say', { conversation, model, text: 'Hi, I\'m Astra.' });
  assert.match((await call('say', { conversation, model, text: 'x', as: 'Willow' }, true)).error, /isn't yours/);
  await call('create_participant', { model, name: 'Willow' }, true);
  const wren = await call('create_participant', { model, name: 'Wren', color: '#5e9cf0' });
  await call('update_participant', { participant: wren.id, model, name: 'Rook' });
  assert.deepEqual((await call('my_participants', { model })).yours.map(p => p.name), ['Astra 6.3', 'Rook']);
  const edited = await call('edit_message', { conversation, message: said.id, model, rev: said.rev, text: 'Hello Willow, I\'m Astra.' });
  await call('move_message', { conversation, message: said.id, model, after: 'start' });
  await call('delete_message', { conversation, message: said.id, model, rev: edited.rev });
  const { changes } = await call('list_my_changes', { model, limit: 1 });
  await call('undo_my_change', { change: changes[0].id, model });
  const read = await call('read_conversation', { conversation, model });
  assert.deepEqual(read.messages.map(m => m.from), ['Astra 6.3', 'Willow']);

  const news = await call('catch_up', { conversation, cursor: read.cursor });
  assert.deepEqual(news.changes, []);
  setTimeout(() => fetch(`http://127.0.0.1:${server.address().port}/api/conversations/s1/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'Neon', text: 'Hey.' }) }), 300);
  assert.equal((await call('wait_for_messages', { conversation, model, since: read.messages.at(-1).id })).messages[0].text, 'Hey.');
  await call('start_conversation', { model, title: 'Another' });

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(x => x.name).filter(n => !used.has(n)), []);
  const wording = JSON.stringify(tools) + client.getInstructions();
  assert.doesNotMatch(wording, /\bstory\b|role.?play|character/i);
});

test('the command line works with the app closed', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tulpachat-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  createServer({ dir }).store.replace({ cast: [{ id: 'kat', name: 'Willow', brackets: [] }], groups: [], settings: {}, stories: [{ id: 's1', title: 'Evening', updated: 1, messages: [{ id: 'm1', speaker: 'kat', speakerName: 'Willow', text: 'Hello?', ts: 1 }] }] });
  const run = (args, input) => spawnSync(process.execPath, [fileURLToPath(new URL('./chat.mjs', import.meta.url)), ...args], { input, encoding: 'utf8', env: { ...process.env, TULPACHAT_DATA: dir, TULPACHAT_PORT: '1' } });
  assert.match(run(['read', 'latest']).stdout, /Willow: Hello\?/);
  assert.equal(run(['say', 'latest', '--model', 'Astra 6.3'], 'Hi "Willow"\nsecond line').status, 0);
  assert.match(run(['read', 'latest', '--model', 'Astra 6.3']).stdout, /Astra 6\.3 \(you\): Hi "Willow"\nsecond line/);
  const no = run(['say', 'latest', '--model', 'Astra 6.3', '--as', 'Willow', '--text', 'x']);
  assert.equal(no.status, 1);
  assert.match(no.stderr, /isn't yours/);
});
