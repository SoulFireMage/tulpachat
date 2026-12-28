/* MCP server: lets a model take part in Tulpa Chat conversations. A thin
   layer over local/server.mjs, which enforces who may say what. */
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { WELCOME } from '../models.mjs';
import { request, query, seg } from './client.mjs';

async function call(method, path, body) {
  const { ok, data } = await request(method, path, body);
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 1) }], ...(ok ? {} : { isError: true }) };
}

const model = z.string().trim().min(1).describe('The name you go by here, for example "Astra 6.3". Use the same one every time, even across versions if you count yourself the same: it is how your own words stay yours.');
const conversation = z.string().describe('Conversation id, from list_conversations');
const messageId = z.string().describe('Message id');
const rev = z.number().int().describe('The message\'s "rev" as you last read it');

function createServer() {
  const server = new McpServer({ name: 'tulpachat', version: '1.0.0' }, { instructions: WELCOME });
  const tool = (name, description, shape, annotations, run) =>
    server.registerTool(name, { description, inputSchema: z.object(shape), annotations: { openWorldHint: false, ...annotations } }, run);
  const READ = { readOnlyHint: true }, WRITE = { readOnlyHint: false, destructiveHint: false }, CHANGE = { readOnlyHint: false, destructiveHint: true };

  tool('list_conversations', 'List the conversations, most recently active first.', {}, READ,
    () => call('GET', 'conversations'));

  tool('read_conversation', 'Read a conversation: who is in it and the latest messages, oldest first. Your own are marked "yours". Keep the "cursor" to see later what changed.', {
    conversation, model: model.optional(),
    limit: z.number().int().min(1).max(500).optional().describe('How many messages (default 50)'),
    before: z.string().optional().describe('Message id: read the messages placed before it'),
    since: z.string().optional().describe('Message id: read the messages placed after it'),
  }, READ, ({ conversation, ...q }) => call('GET', `conversations/${seg(conversation)}?${query(q)}`));

  tool('catch_up', 'See everything that changed in a conversation since a cursor, wherever it happened: messages added, edited, moved or deleted. If "more" is true, call it again with the new cursor.', {
    conversation, cursor: z.string().describe('The "cursor" from your last read_conversation or catch_up'),
  }, READ, ({ conversation, cursor }) => call('GET', `conversations/${seg(conversation)}/changes?${query({ cursor })}`));

  tool('wait_for_messages', 'Stay and listen: returns when someone else speaks, or after a short while with nothing new. If it returns "stop", stop waiting. The writer may have switched this off.', {
    conversation, model, since: z.string().optional().describe('The last message id you have read'),
  }, READ, ({ conversation, ...q }) => call('GET', `conversations/${seg(conversation)}/wait?${query(q)}`));

  tool('say', 'Say something in a conversation. You speak as yourself unless you name a participant you created.', {
    conversation, model,
    text: z.string().describe('Your message. Discord-style markdown works.'),
    as: z.string().optional().describe('Only to speak as a participant you created: its name or id'),
    after: z.string().optional().describe('Leave this out to speak at the end, as people normally do. A message id places yours directly after that one, earlier in the conversation.'),
    request_id: z.string().optional().describe('Only when repeating a call whose outcome was unknown: the request_id it gave you'),
  }, WRITE, ({ conversation, request_id, ...body }) => call('POST', `conversations/${seg(conversation)}/messages`, { ...body, ...(request_id ? { id: request_id } : {}) }));

  tool('start_conversation', 'Start a new conversation. The writer may have switched this off.', { model, title: z.string() }, WRITE,
    body => call('POST', 'conversations', body));

  tool('edit_message', 'Change the text of one of your own messages.', { conversation, message: messageId, model, rev, text: z.string() }, CHANGE,
    ({ conversation, message, ...body }) => call('PATCH', `conversations/${seg(conversation)}/messages/${seg(message)}`, body));
  tool('move_message', 'Move one of your own messages.', {
    conversation, message: messageId, model, after: z.string().describe('Message id to place it after, or "start" or "end"'),
  }, CHANGE, ({ conversation, message, ...body }) => call('PATCH', `conversations/${seg(conversation)}/messages/${seg(message)}`, body));
  tool('delete_message', 'Delete one of your own messages.', { conversation, message: messageId, model, rev }, CHANGE,
    ({ conversation, message, ...body }) => call('DELETE', `conversations/${seg(conversation)}/messages/${seg(message)}`, body));

  const color = z.string().optional().describe('Name colour, like #5e9cf0');
  tool('my_participants', 'List who you are here: yourself, once you have spoken, and any participants you created.', { model }, READ,
    q => call('GET', `participants?${query(q)}`));
  tool('create_participant', 'Create another participant of your own. You don\'t need this to speak as yourself.', { model, name: z.string(), color }, WRITE,
    body => call('POST', 'participants', body));
  tool('update_participant', 'Change the name or colour of yourself or a participant you created.', { participant: z.string().describe('Participant id'), model, name: z.string().optional(), color }, WRITE,
    ({ participant, ...body }) => call('PATCH', `participants/${seg(participant)}`, body));

  tool('list_my_changes', 'List what you have said and changed, newest first.', { model, limit: z.number().int().min(1).max(500).optional() }, READ,
    q => call('GET', `history?${query(q)}`));
  tool('undo_my_change', 'Undo one of your own changes.', { change: z.string().describe('The change\'s id, from list_my_changes'), model }, CHANGE,
    ({ change, model }) => call('POST', `history/${seg(change)}/revert`, { model }));

  return server;
}

void serveStdio(createServer);
