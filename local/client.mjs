/* How the MCP server and chat.mjs reach the conversations: through the local
   server if it is running, otherwise by opening the data file for a moment. */
import { randomUUID } from 'node:crypto';
import { createServer, DEFAULT_PORT } from './server.mjs';

const BASE = (process.env.TULPACHAT_URL || `http://127.0.0.1:${process.env.TULPACHAT_PORT || DEFAULT_PORT}`).replace(/\/$/, '');

async function send(base, method, path, body) {
  const res = await fetch(`${base}/api/${path}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({ error: `Unexpected reply (${res.status}).` }));
  return { ok: res.ok, data };
}

export async function request(method, path, body) {
  // The id lets a message be sent again after a lost reply without saying it twice.
  if (method === 'POST' && body && !body.id) body = { ...body, id: randomUUID().replace(/-/g, '').slice(0, 16) };
  try { return await deliver(method, path, body); } catch (err) {
    return { ok: false, data: { error: `It isn't known whether that got through (${err.message}).`, ...(body && body.id ? { request_id: body.id, next: 'To try again without any risk of saying it twice, repeat it with this request_id.' } : {}) } };
  }
}
async function deliver(method, path, body) {
  try { return await send(BASE, method, path, body); } catch (err) {
    if ((err.cause && err.cause.code) !== 'ECONNREFUSED') {
      try { return await send(BASE, method, path, body); } catch { /* it went away: open the file instead */ }
    }
  }
  let server;
  try { server = createServer(); } catch (err) { return { ok: false, data: { error: err.message } }; }
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try { return await send(`http://127.0.0.1:${server.address().port}`, method, path, body); } finally { server.close(); server.closeAllConnections(); }
}
export const query = o => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
export const seg = encodeURIComponent;
