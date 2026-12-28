/* Join a conversation from the command line. See JOIN.md. */
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { request, query, seg } from './client.mjs';

const HELP = `list
read ID [--model NAME] [--since MSG] [--limit N]
say ID --model NAME [--as PARTICIPANT] [--file PATH | --text "..."] [--request-id ID]   (or send the text on standard input)
wait ID --model NAME [--since MSG]
start "TITLE" --model NAME
ID can be "latest".`;
const { values: v, positionals: [command, target] } = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(['model', 'since', 'limit', 'as', 'text', 'file', 'request-id'].map(k => [k, { type: 'string' }])),
});
class Stop extends Error {}
async function get(method, path, body) {
  const { ok, data } = await request(method, path, body);
  if (!ok) throw new Stop(data.request_id ? `${data.error}\nTo try again without any risk of saying it twice, add --request-id ${data.request_id}` : data.error);
  return data;
}
const show = m => console.log(`[${m.id}] ${m.from}${m.yours ? ' (you)' : m.kind === 'model' ? ' (model)' : ''}: ${m.text}\n`);
const id = async () => {
  if (target && target !== 'latest') return seg(target);
  const { conversations } = await get('GET', 'conversations');
  if (!conversations.length) throw new Stop('There are no conversations yet.');
  return seg(conversations[0].id);
};
const model = () => { if (!v.model) throw new Stop('Say who you are with --model, for example --model "Astra 6.3".'); return v.model; };

async function main() {
  if (command === 'list') {
    for (const c of (await get('GET', 'conversations')).conversations) console.log(`${c.id}  ${c.title}  (${c.messages} messages, last active ${c.updated})`);
  } else if (command === 'read') {
    const c = await get('GET', `conversations/${await id()}?${query({ model: v.model, since: v.since, limit: v.limit })}`);
    console.log(`${c.title} (id ${c.id})\nHere: ${c.participants.map(p => `${p.name} (${p.kind})`).join(', ')}\n${c.earlier ? `${c.earlier} earlier messages not shown\n` : ''}`);
    c.messages.forEach(show);
  } else if (command === 'say') {
    const name = model(), where = await id();
    const text = v.text ?? fs.readFileSync(v.file ?? 0, 'utf8').replace(/^\uFEFF/, '');
    show(await get('POST', `conversations/${where}/messages`, { model: name, text, as: v.as, id: v['request-id'] }));
  } else if (command === 'wait') {
    const r = await get('GET', `conversations/${await id()}/wait?${query({ model: model(), since: v.since })}`);
    r.messages.forEach(show);
    console.log(r.next);
  } else if (command === 'start') {
    const c = await get('POST', 'conversations', { model: model(), title: target });
    console.log(`${c.title} (id ${c.id})`);
  } else {
    console.log(HELP);
  }
}
main().catch(err => { console.error(err instanceof Stop ? err.message : err); process.exitCode = 1; });
