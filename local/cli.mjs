/* Reaches models through the programs already signed in on this PC, so a
   subscription can be used. Each is run for one reply, in an empty folder,
   with file, command and connected-app access off: what people say in a
   conversation must never be able to steer an agent loose on this computer. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkAnswer } from '../models.mjs';

const LOCAL = process.env.LOCALAPPDATA || '', HOME = os.homedir();
const LMSTUDIO = (process.env.TULPACHAT_LMSTUDIO || 'http://127.0.0.1:1234').replace(/\/$/, '');
const REPORT = 'usage.json';
const TIMEOUT = 5 * 60 * 1000;

function find(name, ...known) {
  const exts = process.platform === 'win32' ? ['.exe'] : [''];
  const onPath = (process.env.PATH || '').split(path.delimiter).filter(Boolean).flatMap(d => exts.map(e => path.join(d, name + e)));
  return [...known, ...onPath].find(f => { try { return fs.statSync(f).isFile(); } catch { return false; } });
}
// Antigravity has no setting that turns off its own web search; the page says so.
const AGY_DENY = JSON.stringify({
  allowNonWorkspaceAccess: false,
  permissions: { allow: [], ask: [], deny: ['command(*)', 'read_file(*)', 'write_file(*)', 'mcp(*)', 'read_url(*)', 'execute_url(*)'] },
});
const CODEX_OFF = ['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'computer_use', 'image_generation', 'view_image', 'multi_agent', 'goals'].flatMap(f => ['--disable', f]);

// Safe mode ignores Hermes's own settings, so its usual model is named for it.
function hermesModel() {
  let text = '';
  try { text = fs.readFileSync(path.join(process.env.HERMES_HOME || (LOCAL ? path.join(LOCAL, 'hermes') : path.join(HOME, '.hermes')), 'config.yaml'), 'utf8'); } catch { /* told below */ }
  const lines = text.split(/\r?\n/), from = lines.findIndex(l => /^model:\s*(#.*)?$/.test(l)) + 1;
  const length = lines.slice(from).findIndex(l => /^[^\s#]/.test(l));
  const block = from ? lines.slice(from, length < 0 ? undefined : from + length).join('\n') : '';
  const get = k => (block.match(new RegExp(`^[ \\t]+${k}:[ \\t]*["']?([^"'#\\s]+)`, 'm')) || [])[1];
  const model = get('default'), provider = get('provider');
  if (!model || !provider) throw new Error('Choose a model and provider in Hermes first (hermes model).');
  return { model, provider };
}

const CLI = {
  claude: {
    find: () => find('claude', path.join(HOME, '.local/bin/claude.exe')),
    models: () => [['claude-fable-5-2', 'Claude Fable 5.2'], ['claude-opus-5-6', 'Claude Opus 5.6'], ['claude-sonnet-5-6', 'Claude Sonnet 5.6'], ['claude-haiku-5-5', 'Claude Haiku 5.5']].map(([id, name]) => ({ id, name })),
    run: ({ model, system, prompt }) => ({
      args: ['-p', '--model', model, '--tools', '', '--strict-mcp-config', '--safe-mode', '--no-session-persistence', '--output-format', 'json', '--system-prompt', system], input: prompt,
    }),
    // It can hand over to another model, and says which one really answered.
    read: ({ out }, model) => {
      const r = JSON.parse(out), used = Object.entries(r.modelUsage || {}).sort((a, b) => b[1].outputTokens - a[1].outputTokens)[0];
      if (r.is_error) throw new Error(r.result || 'It couldn’t answer.');
      if (r.stop_reason === 'refusal') throw new Error('It declined to answer this time.');
      checkAnswer(model, used && (used[1].canonicalModel || used[0]), r.stop_reason === 'max_tokens');
      return r.result || '';
    },
  },
  codex: {
    find: () => find('codex', path.join(LOCAL, 'Programs/OpenAI/Codex/bin/codex.exe')),
    models: () => JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME || path.join(HOME, '.codex'), 'models_cache.json'), 'utf8')).models
      .filter(m => m.visibility === 'list').map(m => ({ id: m.slug, name: m.display_name || m.slug })),
    run: ({ model, system, prompt }) => ({
      args: ['exec', '-m', model, '-s', 'read-only', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules', ...CODEX_OFF, '-c', 'web_search="disabled"', '-'],
      input: `${system}\n\n${prompt}`,
    }),
  },
  agy: {
    find: () => find('agy', path.join(LOCAL, 'agy/bin/agy.exe')),
    models: async exe => (await run(exe, ['models'], { timeout: 20000 })).out.split('\n').map(l => l.trim().split('\t')).filter(p => p.length === 2).map(([id, name]) => ({ id, name })),
    run: ({ model, system, prompt }) => ({ args: ['--model', model, '--sandbox', '--settings', AGY_DENY, '-p', `${system}\n\n${prompt}`] }),
  },
  hermes: {
    find: () => find('hermes', path.join(LOCAL, 'hermes/hermes-agent/.hermes/bin/hermes.exe'), path.join(LOCAL, 'hermes/bin/hermes.exe')),
    models: () => [{ id: '', name: `Hermes, on ${hermesModel().model}` }],
    // Safe mode leaves out its memory, plugins and connections: what it knows
    // about people isn't for sending along with every message. "todo" is a
    // harmless toolset, and naming one leaves all the others off.
    run: ({ system, prompt }) => {
      const { model, provider } = hermesModel();
      return { args: ['--safe-mode', '-m', model, '--provider', provider, '-t', 'todo', '--usage-file', REPORT, '-z', `${system}\n\n${prompt}`] };
    },
    read: ({ out, report }) => {
      if (!report || report.failed || report.completed === false) throw new Error('It didn’t finish its answer, so nothing was posted.');
      checkAnswer(hermesModel().model, report.model);
      return out;
    },
  },
};

const ENV = /^(PATH|PATHEXT|COMSPEC|SYSTEMROOT|SYSTEMDRIVE|WINDIR|OS|TEMP|TMP|TMPDIR|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|USERNAME|USERDOMAIN|USER|LOGNAME|SHELL|COMPUTERNAME|APPDATA|LOCALAPPDATA|PROGRAMDATA|ALLUSERSPROFILE|PUBLIC|PROGRAMFILES.*|PROGRAMW6432|COMMONPROGRAM.*|NUMBER_OF_PROCESSORS|PROCESSOR_.*|LANG|LC_.*|TZ|XDG_.*|(HTTPS?|NO|ALL)_PROXY|SSL_CERT_.*|NODE_EXTRA_CA_CERTS|CODEX_HOME|HERMES_HOME|CLAUDE_CONFIG_DIR)$/i;

function run(exe, args, { input, signal, timeout = TIMEOUT } = {}) {
  return new Promise((resolve, reject) => {
    // Only what a program needs to start and find its own sign-in. Keys and
    // everything else in this server's environment stay here.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => ENV.test(k)));
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'tulpachat-'));
    const child = spawn(exe, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '', why = null;
    const stop = reason => {
      if (why) return;
      why = reason;
      if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
      else child.kill();
    };
    const timer = setTimeout(() => stop('It took too long to answer.'), timeout);
    const onAbort = () => stop('Stopped.');
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    child.stdout.setEncoding('utf8').on('data', d => { out += d; });
    child.stderr.setEncoding('utf8').on('data', d => { err = (err + d).slice(-4000); });
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
    let report = null;
    const finish = fn => {
      try { report = JSON.parse(fs.readFileSync(path.join(cwd, REPORT), 'utf8')); } catch { /* most programs write none */ }
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      fs.rm(cwd, { recursive: true, force: true, maxRetries: 3 }, () => {});
      fn();
    };
    child.on('error', e => finish(() => reject(new Error(why || e.message))));
    child.on('close', code => finish(() => {
      if (why) reject(new Error(why));
      else if (code !== 0) reject(new Error((err.trim().split('\n').pop() || out.trim().split('\n').pop() || `It stopped with code ${code}.`).slice(0, 300)));
      else resolve({ out: out.trim(), report });
    }));
  });
}

async function lmstudio(url, body, signal) {
  let res;
  try { res = await fetch(LMSTUDIO + url, { signal, ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) }); } catch {
    throw new Error('LM Studio’s server isn’t running. In LM Studio, open Developer and start the server.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data.error && (data.error.message || data.error)) || `LM Studio answered ${res.status}.`);
  return data;
}

export function sources() {
  return Object.fromEntries([...Object.keys(CLI).map(k => [k, !!CLI[k].find()]), ['lmstudio', true]]);
}
export async function models(source) {
  if (source === 'lmstudio') return (await lmstudio('/v1/models')).data.filter(m => !/embed/i.test(m.id)).map(m => ({ id: m.id, name: m.id }));
  const exe = CLI[source].find();
  if (!exe) throw new Error('It isn’t installed on this PC.');
  return CLI[source].models(exe);
}
export async function ask({ source, model, system, prompt, signal }) {
  if (source === 'lmstudio') {
    const r = await lmstudio('/v1/chat/completions', { model, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] }, signal);
    checkAnswer(model, '', r.choices[0].finish_reason === 'length');
    return r.choices[0].message.content || '';
  }
  const exe = CLI[source].find();
  if (!exe) throw new Error('It isn’t installed on this PC.');
  const { args, input } = CLI[source].run({ model, system, prompt });
  if (args.reduce((n, a) => n + a.length + (a.match(/["\\]/g) || []).length + 3, exe.length) > 32000) throw new Error('This conversation is too long to pass to that program.');
  const done = await run(exe, args, { input, signal });
  return CLI[source].read ? CLI[source].read(done, model) : done.out;
}
export const known = source => source === 'lmstudio' || Object.hasOwn(CLI, source);
