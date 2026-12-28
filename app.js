/* Tulpa Chat — a local, browser-only stand-in for proxied Discord chat.
   No build step, no framework. State is one plain object saved to
   localStorage (or, in local mode, by local/server.mjs); everything on
   screen is re-rendered from it. */
'use strict';
(() => {

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const THEMES = {
  'discord-dark':  { label: 'Discord dark',  layout: 'rows' },
  'discord-light': { label: 'Discord light', layout: 'rows' },
  'starship':      { label: 'Starship',      layout: 'rows' },
  'whisperer':     { label: 'Whisperer',     layout: 'rows' },
  'bubbles-light': { label: 'Bubbles light', layout: 'bubbles' },
  'bubbles-dark':  { label: 'Bubbles dark',  layout: 'bubbles' },
  'parchment':     { label: 'Parchment (prose)', layout: 'prose' },
};
const CAPTURE_WIDTHS = [360, 480, 640, 800];
const WRITER = '__writer';
const PALETTE = ['#f47b67', '#f8a532', '#e9c46a', '#48b784', '#45b5c4', '#5e9cf0', '#8f7cf0', '#d47bd8', '#f06595', '#9aa5b1'];
const HTML2CANVAS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
const HTML2CANVAS_SRI = 'sha512-BNaRQnYJYiPSqHHDb58B0yaPfCu+Wgds8Gp/gU33kqBtgNS4tSPHuGibyoeqMV/TJlSKda6FXzoEyYGjTe+vXA==';

// ---------------------------------------------------------------------------
// Storage. Phase 2 (accounts / cloud sync) slots in as another object with
// the same load()/save() shape; nothing else needs to know which is in use.
// ---------------------------------------------------------------------------
const LocalStore = {
  key: 'tulpachat:v1',
  load() {
    try { return JSON.parse(localStorage.getItem(this.key)); } catch { return null; }
  },
  save(data) {
    try { localStorage.setItem(this.key, JSON.stringify(data)); return true; } catch { return false; }
  },
  clear() {
    try { localStorage.removeItem(this.key); } catch { /* nothing to clear */ }
  },
};
const store = LocalStore;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
function uid() {
  return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/-/g, '').slice(0, 16);
}
function newStory(title = 'Untitled story') {
  const now = Date.now();
  return { id: uid(), title, created: now, updated: now, messages: [] };
}
function defaultSettings() {
  return {
    theme: 'discord-dark', writerName: 'Writer', writerAvatar: '', writerSide: 'right',
    showTimestamps: true, showTags: true, colorNames: true, groupMessages: true,
    autoLatch: false, imageProxy: true, captureWidth: 480, enterKey: 'auto',
    modelsMayWait: true, modelsMayStart: false, modelTurnLimit: 6,
  };
}
function normaliseState(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const out = {
    v: 1,
    cast: Array.isArray(s.cast) ? s.cast : [],
    groups: Array.isArray(s.groups) ? s.groups : [],
    // A brand-new blank story is "pristine" until written in, so signing in
    // on a fresh device doesn't add an empty story to the account.
    stories: Array.isArray(s.stories) && s.stories.length ? s.stories : [{ ...newStory(), pristine: true }],
    activeStoryId: s.activeStoryId,
    latch: s.latch || null,
    settings: { ...defaultSettings(), ...(s.settings || {}) },
    settingsUpdated: Number(s.settingsUpdated) || 0,
    // Deletion times, so a sync doesn't bring back what another device removed.
    deleted: {
      stories: { ...((s.deleted && s.deleted.stories) || {}) },
      cast: { ...((s.deleted && s.deleted.cast) || {}) },
    },
  };
  if (!THEMES[out.settings.theme]) out.settings.theme = 'discord-dark';
  if (!out.stories.some(st => st.id === out.activeStoryId)) out.activeStoryId = out.stories[0].id;
  for (const t of out.cast) t.brackets = Array.isArray(t.brackets) ? t.brackets : [];
  for (const st of out.stories) st.messages = Array.isArray(st.messages) ? st.messages : [];
  return out;
}

let state = normaliseState(store.load());
const ui = {
  editingId: null,      // message being edited inline
  insertAfterId: null,  // new messages go after this one instead of the end
  activeMsgId: null,    // touch devices: which message shows its tools
  selection: new Set(), // capture mode picks
  capture: false,
};

let saveTimer = 0;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 250);
}
function flush() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (local.on) { localRemember(); localSync(); return; }
  if (!store.save(state)) toast('Could not save — browser storage is full or blocked. Download a backup from Settings.');
  scheduleCloudSync();
}
window.addEventListener('pagehide', () => { if (saveTimer) flush(); });

const story = () => state.stories.find(s => s.id === state.activeStoryId);
function touchStory() {
  const st = story();
  st.updated = Date.now();
  delete st.pristine;
  persist();
}
function touchSettings() { state.settingsUpdated = Date.now(); persist(); }

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const $ = id => document.getElementById(id);

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false && kid !== '') el.append(kid);
  return el;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function safeColor(c) { return /^#[0-9a-f]{3,8}$/i.test(c || '') ? c : ''; }
function hashColor(str) {
  let x = 0;
  for (const ch of String(str)) x = (x * 31 + ch.codePointAt(0)) >>> 0;
  return PALETTE[x % PALETTE.length];
}
function initialsAvatar(name, color) {
  const letters = String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => [...w][0] || '').join('').toUpperCase() || '?';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="${safeColor(color) || '#5865f2'}"/>` +
    `<text x="40" y="40" dy=".35em" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-size="34" font-weight="600" fill="#fff">${esc(letters)}</text></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
function slug(s) { return String(s || 'story').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'story'; }
function fmtTime(ts) {
  const d = new Date(ts);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? `Today at ${time}` : `${d.toLocaleDateString()} ${time}`;
}
function download(blobOrText, filename, mime = 'text/plain') {
  const blob = blobOrText instanceof Blob ? blobOrText : new Blob([blobOrText], { type: mime + ';charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function readFileText(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsText(file);
  });
}
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
// Square-crop and shrink an uploaded image so avatars don't eat localStorage.
function fileToAvatar(file, size = 128) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      c.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/webp', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Not an image')); };
    img.src = url;
  });
}
function loadScript(src, integrity) {
  return new Promise((resolve, reject) => {
    const s = h('script', { src, crossorigin: 'anonymous', ...(integrity ? { integrity } : {}) });
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load ' + src));
    document.head.append(s);
  });
}

let toastTimer = 0;
function toast(text, action) {
  const el = $('toast');
  el.replaceChildren(h('span', { text }));
  if (action) el.append(h('button', { type: 'button', text: action.label, onclick: () => { el.hidden = true; action.run(); } }));
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, action ? 6000 : 3500);
}

// ---------------------------------------------------------------------------
// Discord-flavoured markdown. Input is escaped first, so only the tags
// emitted here can reach the DOM.
// ---------------------------------------------------------------------------
function renderMarkdown(src) {
  const held = [];
  const hold = html => `\u0000${held.push(html) - 1}\u0000`;
  let s = esc(String(src).replace(/\u0000/g, ''));

  s = s.replace(/```(?:[\w+-]*\n)?([\s\S]*?)```/g, (_, code) => hold(`<pre><code>${code.replace(/\n$/, '')}</code></pre>`));
  s = s.replace(/`([^`\n]+)`/g, (_, code) => hold(`<code>${code}</code>`));
  s = s.replace(/\bhttps?:\/\/[^\s<]+[^\s<.,:;!?)\]'"]/g, url => hold(`<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`));

  // Line-level blocks. Block elements swallow their own line break.
  const lines = s.split('\n');
  s = '';
  lines.forEach((line, i) => {
    let m, block = true;
    if ((m = line.match(/^&gt; (.*)$/))) line = `<span class="quote">${m[1]}</span>`;
    else if ((m = line.match(/^(#{1,3}) (.+)$/))) line = `<span class="h h${m[1].length}">${m[2]}</span>`;
    else if ((m = line.match(/^-# (.+)$/))) line = `<span class="sub">${m[1]}</span>`;
    else block = false;
    s += line + (i < lines.length - 1 && !block ? '\n' : '');
  });

  s = s.replace(/\|\|([\s\S]+?)\|\|/g, '<span class="spoiler">$1</span>')
    .replace(/\*\*\*(?!\s)([\s\S]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(?!\s)([\s\S]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__(?!\s)([\s\S]+?)__/g, '<u>$1</u>')
    .replace(/\*(?![\s*])([\s\S]+?)\*/g, '<em>$1</em>')
    .replace(/(^|[^\w])_(?![\s_])([\s\S]+?)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(?!\s)([\s\S]+?)~~/g, '<s>$1</s>');

  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => held[+i]);
}

// ---------------------------------------------------------------------------
// Cast & speakers
// ---------------------------------------------------------------------------
const tupperById = id => (id && id !== WRITER ? state.cast.find(t => t.id === id) : null) || null;

function tagFor(t) {
  if (!state.settings.showTags) return '';
  if (t.tag) return t.tag;
  const g = state.groups.find(g => g.id === t.groupId);
  return (g && g.tag) || '';
}
function tupperInfo(t) {
  const name = (t.nick || t.name || 'Unnamed') + (tagFor(t) ? ' ' + tagFor(t) : '');
  const color = safeColor(t.color) || hashColor(t.name);
  return { key: t.id, name, short: t.nick || t.name, avatar: t.avatarUpload || t.avatar || '', color, side: t.side === 'right' ? 'right' : 'left', isWriter: false, isModel: isModel(t) };
}
function writerInfo() {
  const s = state.settings;
  return { key: WRITER, name: s.writerName || 'Writer', avatar: s.writerAvatar || '', color: '#80848e', side: s.writerSide === 'left' ? 'left' : 'right', isWriter: true };
}
function speakerInfo(msg) {
  if (!msg.speaker) return writerInfo();
  const t = tupperById(msg.speaker);
  if (t) return tupperInfo(t);
  // Speaker was deleted: keep their words under the name we saved with them.
  const name = msg.speakerName || 'Unknown';
  return { key: 'gone:' + msg.speaker, name, avatar: '', color: hashColor(name), side: 'left', isWriter: false, isModel: !!msg.owner };
}
// Participants made by a model speak only for that model, never for you.
const isModel = t => !!t.owner;
const byName = (a, b) => (a.nick || a.name).localeCompare(b.nick || b.name, undefined, { sensitivity: 'base' });

function bracketsLabel(t) {
  return t.brackets.length ? t.brackets.map(([p, s]) => `${p}text${s}`).join('   ') : 'no brackets';
}

// Most specific bracket pair wins, so "kat:" beats "k:" regardless of order.
function matchProxy(text) {
  let best = null;
  for (const t of state.cast) {
    if (isModel(t)) continue;
    for (const [pre, suf] of t.brackets) {
      if (!pre && !suf) continue;
      if (text.length < pre.length + suf.length) continue;
      if (!text.startsWith(pre) || !text.endsWith(suf)) continue;
      const score = pre.length + suf.length;
      if (!best || score > best.score) best = { tupper: t, text: text.slice(pre.length, text.length - suf.length).trim(), score };
    }
  }
  return best;
}

// Work out who a composer message belongs to, Tupperbox-style.
function resolve(raw) {
  const text = raw.trim();
  if (text.startsWith('\\\\')) return { tupper: null, text: text.slice(2).trim(), via: 'unlatch' };
  if (text.startsWith('\\')) return { tupper: null, text: text.slice(1).trim(), via: 'escape' };
  const m = matchProxy(text);
  if (m) return { tupper: m.tupper, text: m.text, via: 'brackets' };
  const latched = tupperById(state.latch);
  if (latched) return { tupper: latched, text, via: 'latch' };
  return { tupper: null, text, via: 'none' };
}

// ---------------------------------------------------------------------------
// Importing: Tupperbox / PluralKit exports, Tulpa Chat story files & backups
// ---------------------------------------------------------------------------
function bracketPairs(arr) {
  if (!Array.isArray(arr)) return [];
  if (arr.every(Array.isArray)) return arr.map(([p = '', s = '']) => [String(p), String(s)]).filter(([p, s]) => p || s);
  const out = [];
  for (let i = 0; i + 1 < arr.length; i += 2) {
    const p = String(arr[i] || ''), s = String(arr[i + 1] || '');
    if (p || s) out.push([p, s]);
  }
  return out;
}

function parseCastExport(data) {
  if (Array.isArray(data.tuppers)) {
    return {
      kind: 'Tupperbox',
      groups: (data.groups || []).map(g => ({ id: 'tb:' + g.id, name: String(g.name || ''), tag: String(g.tag || '') })),
      cast: data.tuppers.map(t => ({
        src: 'tb:' + t.id,
        name: String(t.name || 'Unnamed'),
        nick: String(t.nick || ''),
        tag: String(t.tag || ''),
        groupId: t.group_id != null ? 'tb:' + t.group_id : null,
        brackets: bracketPairs(t.brackets),
        avatar: String(t.avatar_url || ''),
        description: String(t.description || ''),
      })),
    };
  }
  if (Array.isArray(data.members)) {
    return {
      kind: 'PluralKit',
      groups: [],
      cast: data.members.map(m => ({
        src: 'pk:' + (m.uuid || m.id),
        name: String(m.name || 'Unnamed'),
        nick: String(m.display_name || ''),
        tag: String(data.tag || ''),
        groupId: null,
        brackets: (m.proxy_tags || []).map(p => [String(p.prefix || ''), String(p.suffix || '')]).filter(([p, s]) => p || s),
        avatar: String(m.avatar_url || ''),
        color: m.color ? '#' + String(m.color).replace(/^#/, '') : '',
        description: String(m.description || ''),
      })),
    };
  }
  return null;
}

// Re-importing updates people in place and keeps local tweaks (uploaded
// avatar, colour, bubble side) unless the export brings its own colour.
function mergeCast(parsed) {
  let added = 0, updated = 0;
  const ids = new Map(); // incoming id -> id here
  for (const g of parsed.groups) {
    const existing = state.groups.find(x => x.id === g.id);
    if (existing) Object.assign(existing, g); else state.groups.push(g);
  }
  for (const { id: theirs, ...c } of parsed.cast) {
    // People never turn into models, or models into people, whatever a file says.
    const alike = state.cast.filter(x => (x.owner || '') === (c.owner || ''));
    const t = alike.find(x => c.src && x.src === c.src) || alike.find(x => !x.src && x.name === c.name);
    if (t) {
      const keepColor = t.color;
      Object.assign(t, c, { updated: Date.now() });
      if (!c.color) t.color = keepColor || '';
      if (theirs) ids.set(theirs, t.id);
      updated++;
    } else {
      const id = uid();
      state.cast.push({ color: '', side: 'left', avatarUpload: '', ...c, id, updated: Date.now() });
      if (theirs) ids.set(theirs, id);
      added++;
    }
  }
  return { added, updated, ids };
}

async function importFile(file) {
  let data;
  try { data = JSON.parse(await readFileText(file)); } catch {
    toast(`${file.name} isn't valid JSON.`);
    return;
  }
  if (data && data.app === 'tulpachat' && data.kind === 'backup') {
    if (!confirm('Restore this backup? It replaces everything currently ' + (local.on ? 'here. The local server keeps a copy of what was there.' : 'in this browser.'))) return;
    stopTalk();
    if (local.on) {
      try { await localReplace(normaliseState(data.state)); } catch (err) { toast(`Couldn’t restore: ${err.status ? err.message : 'the local server isn’t running.'}`); return; }
    } else {
      state = normaliseState(data.state);
    }
    resetUi();
    flush();
    renderAll();
    toast('Backup restored.');
    return;
  }
  if (data && data.app === 'tulpachat' && data.kind === 'story') {
    const { added, ids } = mergeCast({ groups: data.groups || [], cast: (data.cast || []).map(c => ({ ...c, brackets: bracketPairs(c.brackets) })) });
    // Speaker ids inside the story refer to the sender's cast. One that isn't in
    // the file must not land on whoever happens to have that id here.
    const st = newStory(String(data.story.title || 'Imported story'));
    st.messages = (data.story.messages || []).map(m => ({ ...m, id: uid(), speaker: m.speaker ? ids.get(m.speaker) || 'gone' + uid() : null }));
    state.stories.unshift(st);
    state.activeStoryId = st.id;
    resetUi();
    flush();
    renderAll();
    toast(`Imported “${st.title}” (${st.messages.length} messages${added ? `, ${added} new cast` : ''}).`);
    return;
  }
  const parsed = data && parseCastExport(data);
  if (!parsed) {
    toast(`Couldn't recognise ${file.name} — expected a Tupperbox or PluralKit export.`);
    return;
  }
  const { added, updated } = mergeCast(parsed);
  flush();
  renderCast();
  renderStream({ scroll: 'keep' });
  toast(`${parsed.kind}: ${added} added, ${updated} updated.`);
}

// ---------------------------------------------------------------------------
// Rendering: messages
// ---------------------------------------------------------------------------
function avatarEl(info, cls = 'avatar') {
  const fallback = initialsAvatar(info.short || info.name, info.color);
  const img = h('img', { class: cls, alt: '', referrerpolicy: 'no-referrer', dataset: { fallback } });
  img.onerror = () => { img.onerror = null; img.src = fallback; };
  img.src = info.avatar || fallback;
  return img;
}

function buildGroup(info, firstMsg) {
  const s = state.settings;
  const meta = h('div', { class: 'meta' },
    h('span', { class: 'name', text: info.name }),
    info.isModel && h('span', { class: 'model-badge', text: 'model' }),
    s.showTimestamps && h('time', { text: fmtTime(firstMsg.ts) }));
  const body = h('div', { class: 'body' }, meta);
  const cls = ['group', info.side === 'right' && 'right', info.isWriter && 'writer'].filter(Boolean).join(' ');
  const el = h('div', { class: cls, style: info.isWriter ? null : `--speaker:${info.color}` }, avatarEl(info), body);
  return { el, body };
}

function buildMsg(m, interactive) {
  const el = h('div', { class: 'msg', dataset: { id: m.id } });
  if (interactive && ui.editingId === m.id) {
    el.append(buildEditor(m));
    return el;
  }
  el.append(h('div', { class: 'content', html: renderMarkdown(m.text) }));
  if (interactive) {
    const who = tupperById(m.speaker);
    if (m.by && (!who || (isModel(who) && (who.nick || who.name) !== m.by))) el.append(h('span', { class: 'via', text: 'via ' + m.by }));
    const tool = (icon, label, run, extra = '') =>
      h('button', { type: 'button', class: 'icon-btn ' + extra, title: label, 'aria-label': label, text: icon, onclick: e => { e.stopPropagation(); run(); } });
    el.append(h('div', { class: 'tools' },
      tool('✎', 'Edit', () => startEdit(m.id)),
      tool('↑', 'Move up', () => moveMsg(m.id, -1)),
      tool('↓', 'Move down', () => moveMsg(m.id, 1)),
      tool('↳', 'Write after this', () => setInsertAfter(m.id)),
      tool('🗑', 'Delete', () => deleteMsg(m.id), 'danger')));
    if (ui.selection.has(m.id)) el.classList.add('selected');
    if (ui.activeMsgId === m.id) el.classList.add('active');
    if (ui.insertAfterId === m.id) el.classList.add('insert-point');
  }
  return el;
}

function renderMessages(container, msgs, { interactive = false } = {}) {
  container.replaceChildren();
  container.classList.toggle('interactive', interactive);
  let group = null, prevKey = null;
  for (const m of msgs) {
    const info = speakerInfo(m);
    // Editing breaks a group so the speaker picker sits under a visible name.
    if (!group || info.key !== prevKey || !state.settings.groupMessages || (interactive && ui.editingId === m.id)) {
      group = buildGroup(info, m);
      container.append(group.el);
    }
    group.body.append(buildMsg(m, interactive));
    prevKey = (interactive && ui.editingId === m.id) ? null : info.key;
  }
}

function emptyState() {
  const hasCast = state.cast.length > 0;
  return h('div', { class: 'empty' },
    h('p', { html: '<b>Blank page.</b>' }),
    hasCast
      ? h('p', { html: 'Type with someone’s brackets — like <code>k:hello</code> — or click a name in the cast to latch them.' })
      : h('p', { html: 'Import your cast from the sidebar: Tupperbox <code>tul!export</code> or PluralKit <code>pk;export</code> both work. Or add someone by hand.' }),
    h('p', { class: 'muted small', text: 'Unbracketed text is posted as you. Everything stays ' + (local.on ? 'on this PC.' : 'in this browser.') }));
}

function renderStream({ scroll = 'keep', toId = null } = {}) {
  const stream = $('stream'), inner = $('streamInner');
  const msgs = story().messages;
  const atBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 40;
  const prevTop = stream.scrollTop;
  renderMessages(inner, msgs, { interactive: true });
  if (!msgs.length) inner.append(emptyState());
  if (toId) {
    const el = inner.querySelector(`.msg[data-id="${toId}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  } else if (scroll === 'bottom' || (scroll === 'keep' && atBottom)) {
    stream.scrollTop = stream.scrollHeight;
  } else {
    stream.scrollTop = prevTop;
  }
  updateCaptureInfo();
}

// ---------------------------------------------------------------------------
// Rendering: sidebar, header, speaker bar
// ---------------------------------------------------------------------------
function renderCast() {
  const list = $('castList');
  const q = $('castFilter').value.trim().toLowerCase();
  $('castCount').textContent = state.cast.length;
  list.replaceChildren();

  const writer = writerInfo();
  list.append(castItem({ info: writer, sub: 'unbracketed text', current: !state.latch, onPick: () => setLatch(null), onEdit: openSettings }));

  const everyone = [...state.cast].sort(byName)
    .filter(t => !q || `${t.name} ${t.nick || ''} ${bracketsLabel(t)}`.toLowerCase().includes(q));
  const people = everyone.filter(t => !isModel(t)), models = everyone.filter(isModel);
  for (const t of people) {
    list.append(castItem({
      info: tupperInfo(t), sub: bracketsLabel(t), mono: true, current: state.latch === t.id,
      onPick: () => setLatch(state.latch === t.id ? null : t.id), onEdit: () => openTupperDialog(t.id),
    }));
  }
  if (models.length) list.append(h('div', { class: 'list-head', text: 'Models, speaking for themselves' }));
  for (const t of models) {
    const edit = () => openTupperDialog(t.id);
    list.append(castItem({ info: tupperInfo(t), sub: t.self ? 'itself' : 'made by ' + (t.ownerName || t.owner), title: 'Edit ' + t.name, onPick: edit, onEdit: edit }));
  }
  if (!state.cast.length) list.append(h('p', { class: 'muted small', text: 'No cast yet. Import a Tupperbox or PluralKit export, or add someone by hand.' }));
  else if (!everyone.length) list.append(h('p', { class: 'muted small', text: 'Nobody matches that filter.' }));
}

function castItem({ info, sub, mono, current, title, onPick, onEdit }) {
  return h('div', {
    class: 'item' + (current ? ' current' : ''), role: 'button', tabindex: '0',
    title: title || (current ? 'Speaking as ' + info.name : 'Click to speak as ' + info.name),
    onclick: onPick,
    onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } },
  },
  avatarEl(info, 'avatar sm'),
  h('div', { class: 'item-text' },
    h('div', { class: 'item-title', text: info.name }),
    h('div', { class: 'item-sub' + (mono ? ' mono' : ''), text: sub })),
  h('button', { type: 'button', class: 'icon-btn', text: '✎', title: 'Edit', 'aria-label': 'Edit ' + info.name, onclick: e => { e.stopPropagation(); onEdit(); } }));
}

function renderStories() {
  const list = $('storyList');
  list.replaceChildren();
  const sorted = [...state.stories].sort((a, b) => b.updated - a.updated);
  for (const st of sorted) {
    list.append(h('div', {
      class: 'item' + (st.id === state.activeStoryId ? ' current' : ''), role: 'button', tabindex: '0',
      onclick: () => openStory(st.id),
      onkeydown: e => { if (e.key === 'Enter') openStory(st.id); },
    },
    h('div', { class: 'item-text' },
      h('div', { class: 'item-title', text: st.title || 'Untitled story' }),
      h('div', { class: 'item-sub', text: `${st.messages.length} message${st.messages.length === 1 ? '' : 's'} · ${new Date(st.updated).toLocaleDateString()}` })),
    h('button', { type: 'button', class: 'icon-btn', text: '🗑', title: 'Delete story', 'aria-label': 'Delete ' + st.title, onclick: e => { e.stopPropagation(); deleteStory(st.id); } })));
  }
}

function renderHeader() {
  const title = $('storyTitle');
  if (document.activeElement !== title) title.value = story().title;
  document.title = `${story().title || 'Untitled story'} · Tulpa Chat`;
}

function applyTheme() {
  const s = state.settings, root = document.documentElement;
  root.dataset.theme = s.theme;
  root.dataset.layout = THEMES[s.theme].layout;
  root.classList.toggle('color-names', !!s.colorNames);
  root.style.setProperty('--capture-width', s.captureWidth + 'px');
  $('themeSelect').value = s.theme;
}

function updateSpeakerBar() {
  const bar = $('speakerBar');
  const chips = [];
  const xBtn = (label, run) => h('button', { type: 'button', class: 'icon-btn', text: '✕', title: label, 'aria-label': label, onclick: run });

  if (ui.insertAfterId) {
    chips.push(h('span', { class: 'chip plain' }, '↳ Writing after the marked message ', xBtn('Back to the end', () => setInsertAfter(null))));
  }
  const raw = $('input').value;
  const r = raw.trim() ? resolve(raw) : { tupper: tupperById(state.latch), via: 'latch' };
  if (r.tupper) {
    const info = tupperInfo(r.tupper);
    const lead = r.via === 'latch' ? 'Latched: ' : 'As ';
    chips.push(h('span', { class: 'chip' }, avatarEl(info, 'avatar xs'), lead, h('b', { text: info.name }),
      r.via === 'latch' ? xBtn('Unlatch', () => setLatch(null)) : null));
  } else if (raw.trim()) {
    chips.push(h('span', { class: 'chip' }, avatarEl(writerInfo(), 'avatar xs'), 'As ', h('b', { text: writerInfo().name })));
  }
  bar.replaceChildren(...chips);
  bar.hidden = !chips.length;
}

function renderAll() {
  renderAccount();
  applyTheme();
  renderHeader();
  renderCast();
  renderStories();
  renderStream({ scroll: 'bottom' });
  updateSpeakerBar();
  renderGuests();
  updateEnterHint();
}

// ---------------------------------------------------------------------------
// Actions: messages
// ---------------------------------------------------------------------------
function send() {
  const input = $('input');
  if (!input.value.trim()) return;
  const r = resolve(input.value);
  if (r.via === 'unlatch') state.latch = null;
  if (r.tupper && r.via === 'brackets' && state.settings.autoLatch) state.latch = r.tupper.id;
  if (r.text) {
    const msg = { id: uid(), speaker: r.tupper ? r.tupper.id : null, speakerName: r.tupper ? r.tupper.name : null, text: r.text, ts: Date.now() };
    const msgs = story().messages;
    const at = ui.insertAfterId ? msgs.findIndex(m => m.id === ui.insertAfterId) : -1;
    if (at >= 0) {
      msgs.splice(at + 1, 0, msg);
      ui.insertAfterId = msg.id; // keep writing in sequence
    } else {
      msgs.push(msg);
      ui.insertAfterId = null;
    }
    touchStory();
    renderStream(at >= 0 ? { toId: msg.id } : { scroll: 'bottom' });
    renderStories();
    inviteReplies(story().id);
  } else {
    persist();
  }
  input.value = '';
  autoGrow(input);
  renderCast();
  updateSpeakerBar();
}

function startEdit(id) {
  ui.editingId = id;
  ui.activeMsgId = null;
  renderStream({ toId: id });
}

function buildEditor(m) {
  const ta = h('textarea', { rows: '1', 'aria-label': 'Edit message' });
  ta.value = m.text;
  const sel = h('select', { class: 'field small', 'aria-label': 'Speaker' },
    h('option', { value: WRITER, text: writerInfo().name + ' (you)' }),
    m.speaker && !tupperById(m.speaker) && h('option', { value: m.speaker, text: (m.speakerName || 'Unknown') + ' (removed)' }),
    [...state.cast].sort(byName).filter(t => !isModel(t) || t.id === m.speaker).map(t => h('option', { value: t.id, text: tupperInfo(t).name })));
  sel.value = m.speaker || WRITER;

  const done = () => { ui.editingId = null; renderStream(); $('input').focus(); localSync(); };
  const save = () => {
    const text = ta.value.trim();
    if (!text) { ui.editingId = null; deleteMsg(m.id); return; }
    m.text = text;
    const speaker = sel.value === WRITER ? null : sel.value;
    if (speaker !== m.speaker) {
      m.speaker = speaker;
      m.speakerName = speaker ? tupperById(speaker).name : null;
      delete m.owner; // it's no longer the model's line
      delete m.by;
    }
    touchStory();
    done();
  };
  ta.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); done(); }
    else if (isSubmitKey(e)) { e.preventDefault(); save(); }
  });
  ta.addEventListener('input', () => autoGrow(ta));
  requestAnimationFrame(() => { autoGrow(ta); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); });

  return h('div', { class: 'editor', onclick: e => e.stopPropagation() }, ta,
    h('div', { class: 'editor-row' }, sel,
      h('span', { class: 'muted small spacer', text: `${enterSends() ? 'Enter' : 'Ctrl+Enter'} save · Esc cancel` }),
      h('button', { type: 'button', class: 'btn', text: 'Cancel', onclick: done }),
      h('button', { type: 'button', class: 'btn primary', text: 'Save', onclick: save })));
}

function moveMsg(id, delta) {
  const msgs = story().messages;
  const i = msgs.findIndex(m => m.id === id), j = i + delta;
  if (i < 0 || j < 0 || j >= msgs.length) return;
  [msgs[i], msgs[j]] = [msgs[j], msgs[i]];
  ui.activeMsgId = id;
  touchStory();
  renderStream({ toId: id });
}

function deleteMsg(id) {
  const storyId = story().id, msgs = story().messages;
  const i = msgs.findIndex(m => m.id === id);
  if (i < 0) return;
  const [removed] = msgs.splice(i, 1);
  if (ui.editingId === id) ui.editingId = null;
  if (ui.insertAfterId === id) ui.insertAfterId = i > 0 ? msgs[i - 1].id : null;
  ui.selection.delete(id);
  touchStory();
  renderStream();
  renderStories();
  updateSpeakerBar();
  toast('Message deleted.', { label: 'Undo', run: () => {
    // Look the story up again: a sync may have replaced it since.
    const st = state.stories.find(s => s.id === storyId);
    if (!st || st.messages.some(m => m.id === id)) return;
    st.messages.splice(i, 0, removed);
    st.updated = Date.now();
    persist();
    renderStream({ toId: removed.id });
    renderStories();
  } });
}

function setInsertAfter(id) {
  ui.insertAfterId = id;
  ui.activeMsgId = null;
  renderStream(id ? { toId: id } : { scroll: 'bottom' });
  updateSpeakerBar();
  $('input').focus();
}

function setLatch(id) {
  state.latch = id;
  persist();
  renderCast();
  updateSpeakerBar();
  document.documentElement.classList.remove('sidebar-open');
  $('input').focus();
}

// ---------------------------------------------------------------------------
// Actions: stories
// ---------------------------------------------------------------------------
function resetUi() {
  ui.editingId = ui.insertAfterId = ui.activeMsgId = null;
  ui.selection.clear();
}
function openStory(id) {
  state.activeStoryId = id;
  resetUi();
  persist();
  renderHeader();
  renderStories();
  renderStream({ scroll: 'bottom' });
  updateSpeakerBar();
  renderGuests();
  document.documentElement.classList.remove('sidebar-open');
}
function createStory() {
  const st = newStory();
  state.stories.push(st);
  openStory(st.id);
  $('storyTitle').focus();
  $('storyTitle').select();
}
function deleteStory(id) {
  const st = state.stories.find(s => s.id === id);
  if (!st || !confirm(`Delete “${st.title}” and its ${st.messages.length} messages? This can't be undone.`)) return;
  state.stories = state.stories.filter(s => s.id !== id);
  state.deleted.stories[id] = Date.now();
  if (!state.stories.length) state.stories.push({ ...newStory(), pristine: true });
  if (state.activeStoryId === id) openStory([...state.stories].sort((a, b) => b.updated - a.updated)[0].id);
  else { persist(); renderStories(); }
}

// ---------------------------------------------------------------------------
// Cast editor dialog
// ---------------------------------------------------------------------------
let editingTupperId = null;
let pendingUpload; // undefined = unchanged, '' = removed, data URL = new

function openTupperDialog(id = null) {
  const t = tupperById(id);
  const f = $('tupperForm');
  editingTupperId = t ? t.id : null;
  pendingUpload = undefined;
  $('tupperDialogTitle').textContent = t ? 'Edit ' + (t.nick || t.name) : 'Add a speaker';
  f.name.value = t ? t.name : '';
  f.nick.value = t ? t.nick || '' : '';
  f.tag.value = t ? t.tag || '' : '';
  f.brackets.value = t ? t.brackets.map(([p, s]) => `${p}text${s}`).join('\n') : '';
  f.avatar.value = t ? t.avatar || '' : '';
  f.color.value = (t && safeColor(t.color)) || hashColor((t && t.name) || 'new');
  f.colorAuto.checked = !(t && safeColor(t.color));
  f.side.value = t && t.side === 'right' ? 'right' : 'left';
  f.avatarFile.value = '';
  $('tupperDelete').hidden = !t;
  refreshTupperPreview();
  $('tupperDialog').showModal();
  f.name.focus();
}

function refreshTupperPreview() {
  const f = $('tupperForm');
  const t = tupperById(editingTupperId);
  const upload = pendingUpload !== undefined ? pendingUpload : (t && t.avatarUpload) || '';
  const info = { name: f.name.value || '?', avatar: upload || f.avatar.value.trim(), color: f.colorAuto.checked ? hashColor(f.name.value || 'new') : f.color.value };
  const img = $('tupperAvatarPreview');
  const fallback = initialsAvatar(info.name, info.color);
  img.onerror = () => { img.onerror = null; img.src = fallback; };
  img.src = info.avatar || fallback;
  $('tupperAvatarClear').hidden = !upload;
}

function parseBracketLines(text) {
  const pairs = [], bad = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const i = line.indexOf('text');
    if (i < 0) { bad.push(line); continue; }
    const pair = [line.slice(0, i), line.slice(i + 4)];
    if (pair[0] || pair[1]) pairs.push(pair);
  }
  return { pairs, bad };
}

function saveTupperDialog() {
  const f = $('tupperForm');
  const name = f.name.value.trim();
  if (!name) { f.name.focus(); return false; }
  const { pairs, bad } = parseBracketLines(f.brackets.value);
  if (bad.length) {
    toast(`Each bracket line needs the word “text” where the message goes: ${bad[0]}`);
    f.brackets.focus();
    return false;
  }
  let t = tupperById(editingTupperId);
  if (!t) {
    t = { id: uid(), src: '', groupId: null, avatarUpload: '', description: '' };
    state.cast.push(t);
  }
  Object.assign(t, {
    name, nick: f.nick.value.trim(), tag: f.tag.value.trim(), brackets: pairs,
    avatar: f.avatar.value.trim(), color: f.colorAuto.checked ? '' : f.color.value, side: f.side.value,
    updated: Date.now(),
  });
  if (pendingUpload !== undefined) t.avatarUpload = pendingUpload;
  flush();
  renderCast();
  renderStream();
  updateSpeakerBar();
  return true;
}

function deleteTupper() {
  const t = tupperById(editingTupperId);
  if (!t) return;
  const used = state.stories.reduce((n, st) => n + st.messages.filter(m => m.speaker === t.id).length, 0);
  const note = used ? ` Their ${used} message${used === 1 ? '' : 's'} will keep the name “${t.name}”.` : '';
  if (!confirm(`Remove ${t.nick || t.name} from the cast?${note}`)) return;
  state.cast = state.cast.filter(x => x.id !== t.id);
  state.deleted.cast[t.src || t.id] = Date.now();
  if (state.latch === t.id) state.latch = null;
  $('tupperDialog').close();
  flush();
  renderCast();
  renderStream();
  updateSpeakerBar();
}

// ---------------------------------------------------------------------------
// Settings dialog
// ---------------------------------------------------------------------------
const BOOL_SETTINGS = ['showTimestamps', 'showTags', 'colorNames', 'groupMessages', 'autoLatch', 'imageProxy', 'modelsMayWait', 'modelsMayStart'];

const KEY_FIELDS = ['openrouter', 'openai', 'anthropic'];

function openSettings() {
  const f = $('settingsForm'), s = state.settings;
  f.writerName.value = s.writerName;
  f.writerAvatar.value = s.writerAvatar.startsWith('data:') ? '' : s.writerAvatar;
  f.writerAvatar.placeholder = s.writerAvatar.startsWith('data:') ? '(uploaded image)' : 'https://…';
  f.writerSide.value = s.writerSide;
  f.enterKey.value = s.enterKey;
  for (const k of BOOL_SETTINGS) f[k].checked = !!s[k];
  f.modelTurnLimit.value = s.modelTurnLimit;
  const keys = loadKeys();
  for (const k of KEY_FIELDS) $('key-' + k).value = keys[k] || '';
  $('settingsDialog').showModal();
}

function readSettingsForm() {
  const f = $('settingsForm'), s = state.settings;
  const before = JSON.stringify(s);
  s.writerName = f.writerName.value.trim() || 'Writer';
  if (f.writerAvatar.value.trim() || !s.writerAvatar.startsWith('data:')) s.writerAvatar = f.writerAvatar.value.trim();
  s.writerSide = f.writerSide.value;
  s.enterKey = f.enterKey.value;
  updateEnterHint();
  for (const k of BOOL_SETTINGS) s[k] = f[k].checked;
  s.modelTurnLimit = Math.min(Math.max(Math.round(Number(f.modelTurnLimit.value)) || 6, 1), 50);
  saveKeys(Object.fromEntries(KEY_FIELDS.map(k => [k, $('key-' + k).value.trim()])));
  if (JSON.stringify(s) !== before) touchSettings(); else persist();
  applyTheme();
  renderCast();
  renderStream();
  updateSpeakerBar();
}

function backupData() {
  flush();
  return JSON.stringify({ app: 'tulpachat', kind: 'backup', v: 1, exported: new Date().toISOString(), state }, null, 2);
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------
function plainName(m) { return speakerInfo(m).name; }

const EXPORTS = {
  'md-story': {
    label: 'Story (Markdown)', ext: 'md', mime: 'text/markdown',
    note: 'Name shown once per run of lines; your own lines read as narration.',
    build(st) {
      const out = [`# ${st.title}`, ''];
      let prev = null;
      for (const m of st.messages) {
        const info = speakerInfo(m);
        const text = m.text.replace(/\n/g, '  \n');
        out.push(info.isWriter ? text : (info.key === prev ? text : `**${info.name}:** ${text}`), '');
        prev = info.key;
      }
      return out.join('\n');
    },
  },
  'md-chat': {
    label: 'Chat log (Markdown)', ext: 'md', mime: 'text/markdown',
    note: 'One heading line per speaker turn, messages quoted underneath.',
    build(st) {
      const out = [`# ${st.title}`];
      let prev = null;
      for (const m of st.messages) {
        const info = speakerInfo(m);
        if (info.key !== prev) out.push('', `**${info.name}** · ${new Date(m.ts).toLocaleString()}`);
        out.push(m.text.split('\n').map(l => '> ' + l).join('\n'));
        prev = info.key;
      }
      return out.join('\n') + '\n';
    },
  },
  'txt': {
    label: 'Script (plain text)', ext: 'txt', mime: 'text/plain',
    note: 'Name: line, every message. Markdown symbols are left as typed.',
    build(st) {
      return [st.title, '='.repeat(Math.min(st.title.length, 60)), '',
        ...st.messages.map(m => `${plainName(m)}: ${m.text.replace(/\n/g, '\n    ')}`)].join('\n') + '\n';
    },
  },
  'html': {
    label: 'Web page (current theme)', ext: 'html', mime: 'text/html',
    note: 'A standalone page in the current theme. Avatars are embedded where the image host allows it.',
    build: st => buildHtmlPage(st),
  },
  'json': {
    label: 'Story file (re-importable)', ext: 'tulpachat.json', mime: 'application/json',
    note: 'Give this to someone else with Tulpa Chat: it brings the speakers along.',
    build(st) {
      const ids = new Set(st.messages.map(m => m.speaker).filter(Boolean));
      const cast = state.cast.filter(t => ids.has(t.id)).map(({ id, src, name, nick, tag, brackets, avatar, avatarUpload, color, side, owner, ownerName, self }) =>
        ({ id, src, name, nick, tag, brackets, avatar: avatarUpload || avatar, color, side, owner, ownerName, self }));
      return JSON.stringify({ app: 'tulpachat', kind: 'story', v: 1, story: { title: st.title, messages: st.messages }, cast }, null, 2);
    },
  },
};

const imageCache = new Map();
// Public image proxy that adds CORS headers. Tupperbox's avatar CDN sends
// none, so without this every avatar in a PNG would fall back to initials.
const IMAGE_PROXY = url => `https://wsrv.nl/?url=${encodeURIComponent(url)}&w=160&h=160&fit=cover&output=webp`;

async function fetchDataUrl(url) {
  const res = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!res.ok) throw new Error(res.status);
  return blobToDataUrl(await res.blob());
}

// Swap avatar URLs for data URLs so exports and PNGs are self-contained.
// Direct fetch first, then the proxy (if allowed), then initials.
async function inlineImages(root) {
  await Promise.all([...root.querySelectorAll('img')].map(async img => {
    const src = img.getAttribute('src') || '';
    if (!src.startsWith('data:')) {
      if (!imageCache.has(src)) {
        let data = '';
        try { data = await fetchDataUrl(src); } catch {
          if (state.settings.imageProxy && /^https?:/i.test(src)) {
            try { data = await fetchDataUrl(IMAGE_PROXY(src)); } catch { /* fall through to initials */ }
          }
        }
        if (data) imageCache.set(src, data);
      }
      img.src = imageCache.get(src) || img.dataset.fallback || '';
    }
    img.onerror = null;
    try { await img.decode(); } catch { /* broken image: html2canvas skips it */ }
  }));
}

async function stylesheetText() {
  try {
    const sheet = [...document.styleSheets].find(s => (s.href || '').endsWith('styles.css'));
    if (sheet) return [...sheet.cssRules].map(r => r.cssText).join('\n');
  } catch { /* file:// in some browsers hides rules */ }
  try { return await (await fetch('styles.css')).text(); } catch { return ''; }
}

async function buildHtmlPage(st) {
  const s = state.settings;
  const inner = h('div', { class: 'stream-inner' });
  renderMessages(inner, st.messages);
  await inlineImages(inner);
  const css = await stylesheetText();
  return `<!doctype html>
<html lang="en" data-theme="${s.theme}" data-layout="${THEMES[s.theme].layout}"${s.colorNames ? ' class="color-names"' : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(st.title)}</title>
<style>
${css}
</style>
</head>
<body class="export">
<h1 class="export-title">${esc(st.title)}</h1>
<main class="stream">
${inner.outerHTML}
</main>
<script>document.addEventListener('click',function(e){var s=e.target.closest('.spoiler');if(s)s.classList.toggle('revealed');});<\/script>
</body>
</html>
`;
}

let exportBusy = 0;
async function refreshExport() {
  const fmt = EXPORTS[$('exportFormat').value];
  const ticket = ++exportBusy;
  $('exportNote').textContent = fmt.note;
  $('exportPreview').value = 'Building…';
  const text = await fmt.build(story());
  if (ticket === exportBusy) $('exportPreview').value = text;
}

function openExport() {
  flush();
  $('exportDialog').showModal();
  refreshExport();
}

// ---------------------------------------------------------------------------
// Capture (screenshot) mode
// ---------------------------------------------------------------------------
function setCapture(on) {
  ui.capture = on;
  ui.editingId = ui.activeMsgId = null;
  if (!on) ui.selection.clear();
  document.documentElement.classList.toggle('capture', on);
  document.documentElement.classList.remove('sidebar-open');
  $('captureBar').hidden = !on;
  renderCaptureWidths();
  renderStream();
}

function renderCaptureWidths() {
  $('captureWidths').replaceChildren(...CAPTURE_WIDTHS.map(w => h('button', {
    type: 'button', class: 'btn' + (state.settings.captureWidth === w ? ' on' : ''), text: w + 'px',
    onclick: () => { state.settings.captureWidth = w; persist(); applyTheme(); renderCaptureWidths(); },
  })));
}

function updateCaptureInfo() {
  if (!ui.capture) return;
  const n = ui.selection.size;
  $('captureInfo').textContent = n
    ? `${n} message${n === 1 ? '' : 's'} picked.`
    : 'Tap messages to pick them. None picked = whole story.';
}

async function capturePng(mode) {
  const msgs = story().messages.filter(m => !ui.selection.size || ui.selection.has(m.id));
  if (!msgs.length) { toast('Nothing to capture yet.'); return; }
  const frame = $('captureFrame');
  const inner = h('div', { class: 'stream-inner', style: `width:${state.settings.captureWidth}px;max-width:none` });
  frame.replaceChildren(inner);
  renderMessages(inner, msgs);
  try {
    toast('Rendering…');
    await inlineImages(inner);
    if (!window.html2canvas) await loadScript(HTML2CANVAS_URL, HTML2CANVAS_SRI);
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    const canvas = await window.html2canvas(inner, { backgroundColor: bg || null, scale: Math.max(2, window.devicePixelRatio || 1), logging: false });
    const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
    const filename = `${slug(story().title)}.png`;
    if (mode === 'copy') {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        toast('Image copied — paste it wherever.');
      } catch {
        download(blob, filename);
        toast('This browser won’t copy images, so it downloaded instead.');
      }
    } else {
      download(blob, filename);
      toast('Saved ' + filename);
    }
  } catch (err) {
    toast('Capture failed: ' + err.message + '. You can still screenshot the page as it is.');
  } finally {
    frame.replaceChildren();
  }
}

// ---------------------------------------------------------------------------
// Optional account (Skapi). This browser's copy stays the working copy; the
// account holds one private record per person. Every sync fetches that
// record, merges it with what's here (newest story or speaker wins, and
// deletions are remembered) and writes the result back, so a phone and a PC
// converge without either overwriting the other.
// ---------------------------------------------------------------------------
const SKAPI_PROJECT_ID = '5GJ5SJePWQUiq0jvYr-2ZVgaOLUqOhnse3Hcl8M4d';
const SKAPI_SDK_URL = 'https://cdn.jsdelivr.net/npm/skapi-js@2.2.20/dist/skapi.js';
const CLOUD_TABLE = 'tulpachat';
const CLOUD_FLAG = 'tulpachat:signedIn'; // only load the SDK for people who use an account

const cloud = { skapi: null, ready: null, user: null, busy: false, again: false, timer: 0, status: 'off', lastSync: 0, error: '' };

function syncable(s) {
  return { v: 1, cast: s.cast, groups: s.groups, stories: s.stories, settings: s.settings, settingsUpdated: s.settingsUpdated, deleted: s.deleted };
}

function newerOf(a, b) { return (b.updated || 0) > (a.updated || 0) ? b : a; }
function maxTimes(a = {}, b = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] || 0, Number(v) || 0);
  return out;
}
const isGone = (when, item) => !!when && when >= (item.updated || 0);

function mergeStates(local, remoteRaw) {
  const remote = remoteRaw && typeof remoteRaw === 'object' ? remoteRaw : {};
  const deleted = {
    stories: maxTimes(local.deleted.stories, remote.deleted && remote.deleted.stories),
    cast: maxTimes(local.deleted.cast, remote.deleted && remote.deleted.cast),
  };

  // Cast: newest edit wins per id. The same Tupperbox import on two devices
  // gives two ids for one person, so those are folded together by source id
  // and their messages pointed at the survivor.
  const castById = new Map();
  for (const t of [...(remote.cast || []), ...local.cast]) {
    const cur = castById.get(t.id);
    // People stay people, whichever copy is newer.
    const mixed = cur && (cur.owner || '') !== (t.owner || '');
    castById.set(t.id, !cur ? t : mixed ? (cur.owner ? t : cur) : newerOf(cur, t));
  }
  const bySrc = new Map(), rename = new Map(), cast = [];
  for (const t of castById.values()) {
    if (isGone(deleted.cast[t.src || t.id], t)) continue;
    const src = t.src && `${t.src} ${t.owner || ''}`, twin = src && bySrc.get(src);
    if (!twin) { if (src) bySrc.set(src, t); cast.push(t); continue; }
    const keep = newerOf(twin, t), drop = keep === t ? twin : t;
    rename.set(drop.id, keep.id);
    if (keep !== twin) { cast[cast.indexOf(twin)] = keep; bySrc.set(src, keep); }
  }

  // Stories: newest wins per id; a pristine starter story gives way to real ones.
  const remoteStories = (remote.stories || []).filter(st => !st.pristine);
  const localStories = local.stories.filter(st => !(st.pristine && remoteStories.length));
  const storyById = new Map();
  for (const st of [...remoteStories, ...localStories]) {
    const cur = storyById.get(st.id);
    storyById.set(st.id, cur ? newerOf(cur, st) : st);
  }
  let stories = [...storyById.values()].filter(st => !isGone(deleted.stories[st.id], st));
  if (rename.size) for (const st of stories) for (const m of st.messages || []) if (rename.has(m.speaker)) m.speaker = rename.get(m.speaker);
  if (!stories.length) stories = [{ ...newStory(), pristine: true }];

  const groups = new Map();
  for (const g of [...(remote.groups || []), ...local.groups]) groups.set(g.id, g);

  const remoteSettingsNewer = (Number(remote.settingsUpdated) || 0) > local.settingsUpdated;
  const merged = normaliseState({
    cast, groups: [...groups.values()], stories, deleted,
    settings: remoteSettingsNewer ? remote.settings : local.settings,
    settingsUpdated: Math.max(local.settingsUpdated, Number(remote.settingsUpdated) || 0),
    activeStoryId: local.activeStoryId,
    latch: rename.get(local.latch) || local.latch,
  });
  if (!stories.some(st => st.id === local.activeStoryId)) {
    merged.activeStoryId = [...merged.stories].sort((a, b) => (b.updated || 0) - (a.updated || 0))[0].id;
  }
  if (merged.latch && !merged.cast.some(t => t.id === merged.latch)) merged.latch = null;
  return merged;
}

function cloudConnect() {
  if (!cloud.ready) {
    cloud.ready = loadScript(SKAPI_SDK_URL).then(() => {
      cloud.skapi = new Skapi(SKAPI_PROJECT_ID);
      // Fires on sign-in, sign-out and an expired session.
      cloud.skapi.onLogin = profile => { if (!profile && cloud.user) setCloudUser(null); };
      return cloud.skapi;
    });
    cloud.ready.catch(() => { cloud.ready = null; });
  }
  return cloud.ready;
}

function setCloudUser(profile) {
  cloud.user = profile || null;
  cloud.status = profile ? 'idle' : 'off';
  cloud.error = '';
  try {
    if (profile) localStorage.setItem(CLOUD_FLAG, '1'); else localStorage.removeItem(CLOUD_FLAG);
  } catch { /* storage blocked: we just reconnect on demand */ }
  renderAccount();
}

async function cloudStart() {
  let flagged = false;
  try { flagged = localStorage.getItem(CLOUD_FLAG) === '1'; } catch { /* blocked */ }
  if (!flagged) return;
  try {
    await cloudConnect();
    setCloudUser(await cloud.skapi.getProfile());
    if (cloud.user) cloudSync();
  } catch (err) {
    cloudFailed(err);
  }
}

async function cloudSignIn(email, password) {
  await cloudConnect();
  setCloudUser(await cloud.skapi.login({ email, password }));
  await cloudSync();
}

async function cloudSignUp(email, password) {
  await cloudConnect();
  setCloudUser(await cloud.skapi.signup({ email, password, name: state.settings.writerName }, { login: true }));
  // Send the verification code straight away; the account works either way.
  cloud.skapi.verifyEmail()
    .then(() => { $('verifyMsg').textContent = `We’ve emailed a code to ${email}. Enter it here to verify.`; })
    .catch(() => { /* they can ask for one from Settings */ });
  await cloudSync();
}

// Email verification (needed for password reset) and the reset itself.
async function cloudSendVerification() {
  await cloud.skapi.verifyEmail();
}
async function cloudVerify(code) {
  await cloud.skapi.verifyEmail({ code });
  try { setCloudUser(await cloud.skapi.getProfile({ refreshToken: true })); }
  catch { cloud.user.email_verified = true; renderAccount(); }
  if (cloud.user) cloud.user.email_verified = true;
  renderAccount();
}
async function cloudSendReset(email) {
  await cloudConnect();
  await cloud.skapi.forgotPassword({ email });
}
async function cloudReset(email, code, newPassword) {
  await cloudConnect();
  await cloud.skapi.resetPassword({ email, code, new_password: newPassword });
  await cloudSignIn(email, newPassword);
}

async function cloudSignOut() {
  clearTimeout(cloud.timer);
  try { if (cloud.skapi) await cloud.skapi.logout(); } catch { /* signed out locally either way */ }
  setCloudUser(null);
}

const cloudRecordId = () => 'tulpachat:' + cloud.user.user_id;

async function fetchCloudCopy() {
  try {
    const res = await cloud.skapi.getRecords({ unique_id: cloudRecordId() });
    const rec = res && Array.isArray(res.list) ? res.list[0] : null;
    return rec && rec.data && rec.data.state ? rec.data : null;
  } catch (err) {
    if (err && /NOT_EXISTS|NOT_FOUND/.test(err.code || '')) return null;
    throw err;
  }
}

function scheduleCloudSync(delay = 2500) {
  if (!cloud.user) return;
  clearTimeout(cloud.timer);
  cloud.timer = setTimeout(cloudSync, delay);
}

async function cloudSync() {
  if (!cloud.user) return;
  if (cloud.busy) { cloud.again = true; return; }
  // Don't redraw underneath someone who is mid-edit.
  if (ui.editingId) { scheduleCloudSync(4000); return; }
  clearTimeout(cloud.timer);
  cloud.busy = true;
  cloud.status = 'syncing';
  renderAccount();
  try {
    const remote = await fetchCloudCopy();
    // Merge against the state as it is now, after the fetch, so edits made
    // while the request was in flight aren't lost.
    const mine = JSON.stringify(syncable(state));
    const merged = remote ? mergeStates(state, remote.state) : state;
    const result = JSON.stringify(syncable(merged));
    if (result !== mine) {
      state = merged;
      store.save(state);
      applyTheme();
      renderHeader();
      renderCast();
      renderStories();
      renderStream();
      updateSpeakerBar();
    }
    if (!remote || result !== JSON.stringify(remote.state)) {
      const data = { v: 1, saved: Date.now(), state: syncable(state) };
      if (remote) await cloud.skapi.postRecord(data, { record_id: cloudRecordId() });
      else await cloud.skapi.postRecord(data, { table: { name: CLOUD_TABLE, access_group: 'private' }, unique_id: cloudRecordId() });
    }
    cloud.status = 'idle';
    cloud.error = '';
    cloud.lastSync = Date.now();
  } catch (err) {
    cloudFailed(err);
  } finally {
    cloud.busy = false;
    renderAccount();
    if (cloud.again) { cloud.again = false; scheduleCloudSync(500); }
  }
}

function cloudFailed(err) {
  cloud.status = 'error';
  cloud.error = (err && err.message) || 'Something went wrong talking to the account server.';
  renderAccount();
}

function renderAccount() {
  const signedIn = !!cloud.user;
  $('accountOut').hidden = signedIn;
  $('accountIn').hidden = !signedIn;
  const btn = $('cloudBtn');
  btn.dataset.status = cloud.status;
  let label = 'Sign in', title = 'Sign in to sync between devices';
  $('verifyBox').hidden = !signedIn || !!cloud.user.email_verified;
  if (signedIn) {
    $('accountEmail').textContent = cloud.user.email || cloud.user.name || 'your account';
    if (cloud.status === 'syncing') { label = 'Syncing…'; title = 'Syncing with your account'; }
    else if (cloud.status === 'error') { label = 'Sync problem'; title = cloud.error; }
    else { label = 'Synced'; title = cloud.lastSync ? 'Last synced ' + fmtTime(cloud.lastSync) : 'Signed in'; }
    $('syncStatus').textContent = cloud.status === 'error'
      ? `Couldn’t sync: ${cloud.error} Your changes are safe in this browser and will go up next time.`
      : cloud.status === 'syncing' ? 'Syncing…' : (cloud.lastSync ? 'Last synced ' + fmtTime(cloud.lastSync) + '.' : '');
  }
  $('cloudLbl').textContent = label;
  btn.title = title;
}

// ---------------------------------------------------------------------------
// Local mode: when this page is served by local/server.mjs, a file on this PC
// holds the data and models can join in. The page sends only what changed and
// lays its unsent edits over whatever comes back.
// ---------------------------------------------------------------------------
const LOCAL_UI = 'tulpachat:local-ui';           // which story is open, who is latched
const LOCAL_PENDING = 'tulpachat:pending:';      // edits the server hasn't confirmed: one key per tab and batch
const LOCAL_REJECTED = 'tulpachat:rejected:';    // edits that could not be applied, kept for downloading
const local = {
  on: false, sync: null, base: null, seq: 0, lastEvent: 0, stale: false,
  sending: null, held: null, later: null, busy: false, timer: 0, gen: '', unsafe: false, tab: uid(), n: 0, lost: [],
};

async function localRequest(method, url, body) {
  const text = body && JSON.stringify(body);
  const res = await fetch('/api/' + url, {
    method, body: text, cache: 'no-store', headers: text ? { 'Content-Type': 'application/json' } : {},
    keepalive: !!text && text.length < 15000, // lets the last edit finish as the tab closes
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `The local server answered ${res.status}.`), { status: res.status });
  return data;
}

function localBanner(text) {
  $('localBanner').textContent = text || '';
  $('localBanner').hidden = !text;
}

// Returns false on the hosted site or a plain static server.
async function localStart() {
  const res = await fetch('/api/state', { cache: 'no-store' });
  if (res.headers.get('X-Tulpachat-Local') !== '1') return false;
  let data = await res.json();
  if (!res.ok) throw new Error(data.error);
  local.sync = await import('./local/sync.mjs');

  // Edits a closed tab never got through. The server skips any it already has.
  // A tab that is still open looks after its own.
  if (navigator.locks) navigator.locks.request('tulpachat:tab:' + local.tab, () => new Promise(() => {}));
  const open = navigator.locks ? new Set(((await navigator.locks.query()).held || []).map(l => l.name)) : new Set();
  const waiting = Object.keys(localStorage).filter(k => k.startsWith(LOCAL_PENDING))
    .map(key => ({ key, batch: JSON.parse(localStorage.getItem(key)) }))
    .filter(({ key }) => !open.has('tulpachat:tab:' + key.slice(LOCAL_PENDING.length).split(':')[0]))
    .sort((a, b) => a.batch.at - b.batch.at);
  for (const { key, batch } of waiting) {
    try { data = await localRequest('POST', 'changes', { batch: batch.id, ops: batch.ops, gen: batch.gen, tab: key.slice(LOCAL_PENDING.length).split(':')[0], n: batch.n, late: true }); } catch (err) {
      if (!err.status || err.status >= 500) throw err; // the server's trouble, not theirs: they stay for next time
      if (!localReject(batch)) continue; // this is the only copy left
    }
    if (data.refused && data.refused.length) localReject({ ...batch, id: batch.id + 'r', ops: data.refused });
    localStorage.removeItem(key);
  }

  let view = {};
  try { view = JSON.parse(localStorage.getItem(LOCAL_UI)) || {}; } catch { /* first visit */ }
  local.on = true;
  local.seq = local.lastEvent = data.seq;
  local.gen = data.gen;
  local.base = normaliseState(structuredClone(data.state));
  state = normaliseState({ ...structuredClone(data.state), ...view });
  document.documentElement.classList.add('local');
  localListen();
  return true;
}

function localListen() {
  const events = new EventSource('/api/events');
  events.onopen = () => { localBanner(''); localSync(); };
  events.onmessage = e => {
    local.lastEvent = Number(e.data);
    if (local.lastEvent !== local.seq) { local.stale = true; localSync(); }
  };
  events.onerror = () => {
    localOffline();
    if (events.readyState === EventSource.CLOSED) setTimeout(localListen, 3000);
  };
}
// Returns false if there was only room for it in this tab's memory.
function localReject(batch) {
  const { id, ops } = batch;
  try { localStorage.setItem(LOCAL_REJECTED + id, JSON.stringify({ id, ops })); return true; } catch { local.lost.push({ id, ops }); return false; }
}
// A backup was restored elsewhere. Set aside everything not yet saved, the
// edits being sent and any made since, before taking on the restored copy.
function localSetAside() {
  stopTalk();
  const since = localUnsent();
  if (local.sending) localReject(local.sending);
  if (since) localReject(since);
  localOfferRejected();
}
// Edits that couldn't be applied: say so until they've been downloaded.
function localOfferRejected() {
  const keys = Object.keys(localStorage).filter(k => k.startsWith(LOCAL_REJECTED));
  $('rejectedBar').hidden = !keys.length && !local.lost.length;
  $('rejectedSave').onclick = () => {
    download(JSON.stringify([...keys.map(k => JSON.parse(localStorage.getItem(k))), ...local.lost], null, 2), 'tulpachat-unsaved-changes.json', 'application/json');
    for (const k of keys) localStorage.removeItem(k);
    local.lost = [];
    $('rejectedBar').hidden = true;
  };
}
function localTrouble(problem) {
  localBanner(problem + (local.unsafe
    ? ' This browser has no room to keep your changes either. Leave this tab open until they’re saved, or download a backup from Settings now.'
    : ' You can keep writing: your changes are kept in this browser until they can be saved.'));
}
const localOffline = () => localTrouble('The local server isn’t running.');

// Edits made since the last copy the server confirmed.
function localUnsent() {
  const from = local.sending ? local.sending.snapshot : local.held ? local.held.snapshot : local.base;
  const ops = local.sync.diffStates(from, state);
  if (!ops.length) return null;
  const key = JSON.stringify(ops); // different edits must never share an id
  if (!local.later || local.later.key !== key) local.later = { key, id: uid(), n: ++local.n };
  return { id: local.later.id, n: local.later.n, ops };
}
function localRemember() {
  const mine = LOCAL_PENDING + local.tab + ':';
  const batches = [local.sending, localUnsent()].filter(Boolean);
  const keep = new Set([...batches, ...local.lost].map(b => mine + b.id));
  local.unsafe = false;
  try {
    localStorage.setItem(LOCAL_UI, JSON.stringify({ activeStoryId: state.activeStoryId, latch: state.latch }));
    batches.forEach(({ id, n, ops }, i) => {
      if (!localStorage.getItem(mine + id)) localStorage.setItem(mine + id, JSON.stringify({ id, n, ops, gen: local.gen, at: Date.now() + i }));
    });
  } catch { local.unsafe = batches.length > 0; }
  try {
    // Older copies go only once the newer one is safely in place.
    if (!local.unsafe) for (const k of Object.keys(localStorage)) if (k.startsWith(mine) && !keep.has(k)) localStorage.removeItem(k);
  } catch { /* storage blocked */ }
}

async function localSync() {
  // Don't redraw underneath someone who is mid-edit.
  if (!local.on || local.busy || ui.editingId) return;
  clearTimeout(local.timer);
  local.busy = true;
  try {
    for (;;) {
      if (local.held) {
        const { data, snapshot } = local.held;
        local.held = null;
        localAdopt(data, snapshot);
      }
      if (!local.sending) {
        const batch = localUnsent();
        if (batch) local.sending = { ...batch, snapshot: structuredClone(state) };
      }
      localRemember();
      let data, snapshot = local.base;
      if (local.sending) {
        try { data = await localRequest('POST', 'changes', { batch: local.sending.id, ops: local.sending.ops, gen: local.gen, tab: local.tab, n: local.sending.n }); } catch (err) {
          if (err.status !== 409) throw err;
          data = await localRequest('GET', 'state');
          localSetAside();
          local.sending.snapshot = structuredClone(state);
        }
        snapshot = local.sending.snapshot;
        local.gen = data.gen;
        local.sending = local.later = null;
        if (data.kept && data.kept.length) toast(`Someone spoke in “${data.kept[0]}” just before you deleted it, so it was kept.`);
        if (data.refused && data.refused.length) {
          localReject({ id: uid(), ops: data.refused });
          localOfferRejected();
          toast('That line had just been deleted or given to someone else, so your edit wasn’t applied. You can download it.');
        } else if (data.clashes) toast('A model had just changed that line too. What you saved was kept; theirs is in Model activity.');
      } else if (local.stale) {
        local.stale = false;
        data = await localRequest('GET', 'state');
        if (data.gen !== local.gen) { localSetAside(); local.gen = data.gen; snapshot = structuredClone(state); }
      } else break;
      local.seq = data.seq;
      local.stale = local.lastEvent > data.seq;
      local.held = { data, snapshot };
      if (ui.editingId) { localRemember(); break; }
    }
    localBanner('');
  } catch (err) {
    if (err.status) localTrouble(`Not saved: ${err.message}`); else localOffline();
    if (!local.sending) local.stale = true;
    local.timer = setTimeout(localSync, err.status ? 15000 : 3000);
  } finally {
    local.busy = false;
  }
}

function localVisible() {
  return JSON.stringify([state.stories, state.cast, state.groups, state.settings, state.activeStoryId], (k, v) => (k === 'rev' || k === 'updated' ? undefined : v));
}
function localAdopt(data, snapshot) {
  const before = localVisible();
  const mine = local.sync.diffStates(snapshot, state);
  const next = local.sync.applyOps(structuredClone(data.state), mine);
  if (!next.stories.length) next.stories = state.stories.filter(st => st.pristine);
  local.base = normaliseState(structuredClone(data.state));
  state = normaliseState({ ...next, activeStoryId: state.activeStoryId, latch: state.latch });
  if (localVisible() !== before) localRedraw();
}
function localRedraw() {
  const ids = new Set(story().messages.map(m => m.id));
  if (!ids.has(ui.insertAfterId)) ui.insertAfterId = null;
  for (const id of ui.selection) if (!ids.has(id)) ui.selection.delete(id);
  if (!tupperById(state.latch)) state.latch = null;
  applyTheme();
  renderHeader();
  renderCast();
  renderStories();
  renderStream();
  updateSpeakerBar();
  renderGuests();
}

// Restore a backup or wipe. The server backs up its file first.
async function localReplace(next) {
  stopTalk();
  while (local.busy) await new Promise(r => setTimeout(r, 50));
  local.busy = true;
  try {
    const data = await localRequest('PUT', 'state', { state: { ...syncable(next), stories: next.stories.filter(st => !st.pristine) } });
    local.sending = local.held = local.later = null;
    local.gen = data.gen;
    local.seq = data.seq;
    local.base = normaliseState(structuredClone(data.state));
    state = normaliseState({ ...structuredClone(data.state), activeStoryId: next.activeStoryId });
    localRemember();
  } finally {
    local.busy = false;
  }
}

const CHANGE_LABELS = { 'msg.add': 'said', 'msg.edit': 'edited', 'msg.delete': 'deleted', 'msg.move': 'moved' };
async function openChanges() {
  if (!$('changesDialog').open) $('changesDialog').showModal();
  const list = $('changesList');
  let changes;
  try { ({ changes } = await localRequest('GET', 'history?who=models&limit=100')); } catch (err) {
    list.replaceChildren(h('p', { class: 'muted small', text: err.status ? err.message : 'The local server isn’t running.' }));
    return;
  }
  const undo = async c => {
    flush();
    try { await localRequest('POST', `history/${encodeURIComponent(c.hid)}/revert`, {}); } catch (err) { toast(err.message); }
    openChanges();
  };
  list.replaceChildren(...changes.map(c => {
    const label = c.reverts ? 'undid a change' : CHANGE_LABELS[c.kind] || (c.before ? 'updated a participant' : 'joined');
    const now = c.after && (c.after.text || c.after.name), was = c.before && (c.before.text || c.before.name);
    return h('div', { class: 'change' },
      h('div', { class: 'change-head' }, h('b', { text: c.by }), ` ${label}`, c.title ? ` in “${c.title}”` : '', h('span', { class: 'muted small spacer', text: fmtTime(c.at) }),
        c.reverted ? h('span', { class: 'muted small', text: 'undone' })
          : CHANGE_LABELS[c.kind] && !c.reverts && h('button', { type: 'button', class: 'btn', text: 'Undo', onclick: () => undo(c) })),
      was && was !== now && h('div', { class: 'change-was', text: was }),
      now && h('div', { class: 'change-now', text: now }));
  }));
  if (!changes.length) list.append(h('p', { class: 'muted small', text: 'No model has joined in yet.' }));
}

// ---------------------------------------------------------------------------
// Models added from here. Each conversation keeps its own list (story.guests);
// models.mjs knows how to reach them. Keys stay in this browser: never in a
// backup, an export or an account.
// ---------------------------------------------------------------------------
const KEYS_STORE = 'tulpachat:keys';
const talk = { lib: null, queue: [], now: null, stop: null, timer: 0 };

async function modelsLib() {
  if (!talk.lib) talk.lib = await import('./models.mjs');
  return talk.lib;
}
function loadKeys() { try { return JSON.parse(localStorage.getItem(KEYS_STORE)) || {}; } catch { return {}; } }
function saveKeys(keys) {
  try {
    if (Object.values(keys).some(Boolean)) localStorage.setItem(KEYS_STORE, JSON.stringify(keys)); else localStorage.removeItem(KEYS_STORE);
  } catch { toast('Couldn’t store the key: browser storage is full or blocked.'); }
}
const storyById = id => state.stories.find(s => s.id === id);
const isModelLine = m => { const t = tupperById(m.speaker); return t ? isModel(t) : !!(m.speaker && m.owner); };
const turnLimit = () => Number(state.settings.modelTurnLimit) || 6;
function modelsInARow(st) {
  let n = 0;
  for (let i = st.messages.length - 1; i >= 0 && isModelLine(st.messages[i]); i--) n++;
  return n;
}

function renderGuests() {
  const st = story(), guests = st.guests || [];
  // Syncing replaces these objects, so each button finds the current ones.
  const change = (g, fn) => () => {
    const now = storyById(st.id), guest = now && (now.guests || []).find(x => x.id === g.id);
    if (guest) { fn(guest, now); now.updated = Date.now(); persist(); }
    renderGuests();
  };
  $('guestBar').replaceChildren(...guests.map(g => {
    const mine = x => x && x.guest.id === g.id && x.storyId === st.id;
    const writing = mine(talk.now), waiting = talk.queue.some(mine);
    return h('span', { class: 'chip guest' + (writing ? ' writing' : '') },
      h('button', { type: 'button', class: 'guest-ask', title: `Ask ${g.name} to speak`, disabled: writing || waiting, onclick: () => askGuest(g, st.id) },
        h('b', { text: g.name }), writing ? ' is writing…' : waiting ? ' is next' : ''),
      writing
        ? h('button', { type: 'button', class: 'icon-btn', text: '■', title: 'Stop', 'aria-label': `Stop ${g.name}`, onclick: () => stopTalk() })
        : h('button', {
          type: 'button', class: 'icon-btn' + (g.auto ? ' on' : ''), text: '↻', 'aria-pressed': String(!!g.auto),
          title: g.auto ? 'Answers when someone speaks. Click to answer only when asked.' : 'Answers only when asked. Click to answer when someone speaks.',
          'aria-label': `${g.name} answers by itself`, onclick: change(g, x => { x.auto = !x.auto; }),
        }),
      h('button', {
        type: 'button', class: 'icon-btn', text: '✕', title: `Remove ${g.name} from this conversation`, 'aria-label': `Remove ${g.name}`,
        onclick: change(g, (x, now) => { if (mine(talk.now)) stopTalk(); talk.queue = talk.queue.filter(j => !mine(j)); now.guests = now.guests.filter(y => y.id !== x.id); }),
      }));
  }), h('button', { type: 'button', class: 'linkish small', text: '＋ Add a model', onclick: openGuestDialog }));
}

// auto: nobody asked for this turn, so it must still be wanted, and within the
// limit, when it comes round.
function askGuest(guest, storyId, auto = false) {
  if (talk.queue.some(x => x.guest.id === guest.id && x.storyId === storyId)) return;
  talk.queue.push({ guest, storyId, auto });
  runTalk();
}
function stopTalk() {
  clearTimeout(talk.timer);
  talk.queue = [];
  if (talk.stop) talk.stop.abort();
  renderGuests();
}
// Someone here spoke. Give them a moment to finish, then let the models that
// answer by themselves have a turn.
function inviteReplies(storyId) {
  clearTimeout(talk.timer);
  const st = storyById(storyId);
  if (!st || !(st.guests || []).some(g => g.auto)) return;
  talk.timer = setTimeout(() => {
    const now = storyById(storyId);
    for (const g of (now && now.guests) || []) if (g.auto) askGuest(g, storyId, true);
  }, 3000);
}

async function runTalk() {
  if (talk.now) { renderGuests(); return; }
  while (talk.queue.length) {
    const job = talk.queue.shift(), st = storyById(job.storyId);
    const guest = st && (st.guests || []).find(g => g.id === job.guest.id);
    if (!guest || (job.auto && (!guest.auto || modelsInARow(st) >= turnLimit()))) continue;
    talk.now = job;
    const { signal } = talk.stop = new AbortController();
    renderGuests();
    try {
      const lib = await modelsLib();
      const key = guest.owner || lib.ownerKey(guest.name);
      const people = new Map();
      const person = (name, kind, yours) => people.set(kind + name, { name, kind, yours });
      const messages = st.messages.map(m => {
        const t = tupperById(m.speaker);
        const from = !m.speaker ? writerInfo().name : t ? t.nick || t.name : m.speakerName || 'Unknown';
        const kind = !m.speaker ? 'writer' : isModelLine(m) ? 'model' : 'tulpa', yours = kind === 'model' && (t ? t.owner : m.owner) === key;
        person(from, kind, yours);
        return { from, kind, yours, edited: yours && m.editedBy === 'you', text: m.text };
      });
      person(guest.name, 'model', true);
      const source = lib.SOURCES[guest.source];
      const prompt = lib.buildPrompt({ name: guest.name, title: st.title, people: [...people.values()], messages, room: source.room });
      const text = await lib.ask(guest, prompt, { key: loadKeys()[source.key], signal });
      // Stopped, removed, or replaced by a backup while it was thinking.
      const now = storyById(job.storyId);
      if (signal.aborted || !now || !(now.guests || []).some(g => g.id === guest.id)) { talk.now = null; continue; }
      const said = await postReply(lib, guest, job.storyId, lib.parseReply(text, guest.name));
      const after = storyById(job.storyId);
      if (!said) toast(`${guest.name} is listening, and didn’t add anything.`);
      else if (after && modelsInARow(after) < turnLimit()) {
        // Models that answer by themselves may answer each other too, up to the limit.
        for (const g of after.guests || []) if (g.auto && g.id !== guest.id && !talk.queue.some(x => x.guest.id === g.id)) talk.queue.push({ guest: g, storyId: job.storyId, auto: true });
      }
    } catch (err) {
      if (!signal.aborted) toast(`${guest.name} couldn’t answer: ${err.message}`);
    }
    talk.now = null;
  }
  renderGuests();
}

// Posts what a model said, as itself or as a participant of its own. Anything
// it tried to say as someone else is left out. Returns how much was posted.
async function postReply(lib, guest, storyId, parts) {
  const key = guest.owner || lib.ownerKey(guest.name);
  let said = 0;
  for (const part of parts) {
    const st = storyById(storyId);
    if (!st) return said;
    const mine = state.cast.filter(t => t.owner === key);
    let who = part.as ? mine.find(t => lib.fold(t.name) === lib.fold(part.as) || lib.fold(t.nick) === lib.fold(part.as)) : mine.find(t => t.self);
    if (!who) {
      const name = part.as || guest.name;
      if (lib.nameTaken(state, name, key)) { toast(`${guest.name} tried to speak as ${name}, so that part was left out.`); continue; }
      who = lib.makeParticipant(uid(), name, guest.name, { self: !part.as });
      state.cast.push(who);
    }
    st.messages.push({ id: uid(), speaker: who.id, speakerName: who.name, text: part.text, ts: Date.now(), owner: key, by: guest.name });
    st.updated = Date.now();
    delete st.pristine;
    said++;
  }
  if (said) {
    flush();
    renderCast();
    renderStories();
    if (storyId === state.activeStoryId && !ui.editingId) renderStream();
  }
  return said;
}

// --- adding one ---
let guestModels = [];
async function openGuestDialog() {
  const f = $('guestForm');
  let lib;
  try { lib = await modelsLib(); } catch { toast('Adding models needs the page to be opened from a web address, not a file.'); return; }
  let installed = {};
  if (local.on) { try { ({ installed } = await localRequest('GET', 'sources')); } catch { /* offered once the server is back */ } }
  const usable = Object.entries(lib.SOURCES).filter(([id, s]) => !s.local || installed[id]);
  const before = f.source.value;
  f.source.replaceChildren(...usable.map(([id, s]) => h('option', { value: id, text: s.label })));
  if (usable.some(([id]) => id === before)) f.source.value = before;
  f.auto.checked = false;
  $('guestDialog').showModal();
  loadGuestModels();
}
function fillSelect(sel, values, any) {
  const keep = sel.value;
  sel.replaceChildren(h('option', { value: '', text: any }), ...values.map(v => h('option', { value: v, text: v })));
  sel.value = values.includes(keep) ? keep : '';
  sel.closest('.row').hidden = values.length < 2;
}
async function loadGuestModels() {
  const f = $('guestForm'), source = f.source.value, lib = talk.lib, info = lib.SOURCES[source];
  const say = t => { $('guestMsg').textContent = t || info.note || ''; };
  guestModels = [];
  filterGuestModels();
  const key = loadKeys()[info.key];
  if (info.key && !key && source !== 'openrouter') { say('Add your API key in Settings → Models first.'); return; }
  say('Loading models…');
  try {
    const list = await lib.listModels(source, key);
    if (f.source.value !== source) return; // changed while loading
    guestModels = list;
    say(info.key && !key ? 'Add your API key in Settings → Models before asking it to speak.' : list.length ? '' : 'No models were found there.');
  } catch (err) { if (f.source.value === source) say(err.message); }
  filterGuestModels();
}
function filterGuestModels() {
  const f = $('guestForm');
  const uniq = list => [...new Set(list)].filter(Boolean).sort((a, b) => a.localeCompare(b));
  fillSelect(f.provider, uniq(guestModels.map(m => m.provider)), 'Any provider');
  const some = guestModels.filter(m => !f.provider.value || m.provider === f.provider.value);
  fillSelect(f.family, uniq(some.map(m => m.family)), 'Any family');
  const shown = some.filter(m => !f.family.value || m.family === f.family.value);
  const keep = f.model.value;
  f.model.replaceChildren(...shown.map(m => h('option', { value: m.id, text: m.provider && !f.provider.value ? `${m.provider}: ${m.name}` : m.name })), h('option', { value: '__other', text: 'Another model, by its id…' }));
  if (shown.some(m => m.id === keep)) f.model.value = keep;
  suggestGuestName();
}
function suggestGuestName() {
  const f = $('guestForm'), m = guestModels.find(x => x.id === f.model.value);
  $('guestOther').hidden = f.model.value !== '__other';
  f.name.value = f.source.value === 'hermes' ? 'Hermes' : m ? m.name.replace(/\s*\([^)]*\)/g, '') : '';
}
function addGuest() {
  const f = $('guestForm'), st = story(), lib = talk.lib;
  const model = f.model.value === '__other' ? f.other.value.trim() : f.model.value, name = f.name.value.trim();
  const say = t => { $('guestMsg').textContent = t; return false; };
  if (f.model.value === '__other' && !model) return say('Type the model’s id.');
  if (!lib.ownerKey(name)) return say('Give it the name it goes by.');
  const owner = lib.ownerKey(name), via = `${f.source.value}/${model}`;
  let self = state.cast.find(t => t.self && t.owner === owner);
  if (lib.nameTaken(state, name, owner, self && self.id)) return say(`${name} is already someone’s name here. Choose another.`);
  if ((st.guests || []).some(g => (g.owner || lib.ownerKey(g.name)) === owner)) return say(`${name} is already in this conversation.`);
  // Being the same someone as before is your decision, never an accident of names.
  const known = self ? self.via !== via : state.cast.some(t => t.owner === owner) || state.stories.some(s => s.messages.some(m => m.owner === owner));
  if (known && !confirm(`${(self && self.ownerName) || name} has been here before, from somewhere else or as another model. Continue as the same ${name}?\n\nCancel to give this one a different name.`)) return say('Give this one a different name.');
  if (!self) { self = lib.makeParticipant(uid(), name, name, { self: true }); state.cast.push(self); }
  if (self.via !== via) { self.via = via; self.updated = Date.now(); }
  st.guests = [...(st.guests || []), { id: uid(), source: f.source.value, model, name: self.ownerName || name, owner, auto: f.auto.checked }];
  touchStory();
  renderCast();
  renderGuests();
  return true;
}
async function copyInvite() {
  flush();
  let text;
  try {
    for (let i = 0; i < 40 && (local.busy || localUnsent()); i++) await new Promise(r => setTimeout(r, 50));
    ({ text } = await localRequest('GET', 'invite/' + encodeURIComponent(story().id)));
  } catch (err) { toast(err.status === 404 ? 'Say something first, so there’s a conversation to join.' : 'The local server isn’t running.'); return; }
  try { await navigator.clipboard.writeText(text); toast('Invitation copied. Paste it into Claude, Codex, Antigravity or any agent on this PC.'); }
  catch { prompt('Copy this invitation:', text); }
}

// ---------------------------------------------------------------------------
// Composer
// ---------------------------------------------------------------------------
// Enter sends on keyboards; on touch screens (by default) it's a new line
// and the Send button posts. Ctrl/⌘+Enter always sends.
const coarsePointer = matchMedia('(hover: none) and (pointer: coarse)');
function enterSends() {
  const mode = state.settings.enterKey;
  return mode === 'send' || (mode === 'auto' && !coarsePointer.matches);
}
function isSubmitKey(e) {
  if (e.key !== 'Enter' || e.isComposing) return false;
  if (e.ctrlKey || e.metaKey) return true;
  return enterSends() && !e.shiftKey;
}
function updateEnterHint() {
  const sends = enterSends();
  $('input').setAttribute('enterkeyhint', sends ? 'send' : 'enter');
  $('enterHint').textContent = sends ? 'Enter send · Shift+Enter new line' : 'Enter new line · Ctrl+Enter or Send button posts';
}

function autoGrow(ta) {
  ta.style.height = 'auto';
  ta.style.height = ta.scrollHeight + 2 + 'px';
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
function wire() {
  const input = $('input');
  const touch = matchMedia('(hover: none)');

  $('themeSelect').replaceChildren(...Object.entries(THEMES).map(([id, t]) => h('option', { value: id, text: t.label })));
  $('themeSelect').addEventListener('change', e => { state.settings.theme = e.target.value; touchSettings(); applyTheme(); renderStream(); });

  input.addEventListener('input', () => { autoGrow(input); updateSpeakerBar(); });
  input.addEventListener('keydown', e => {
    if (isSubmitKey(e)) { e.preventDefault(); send(); }
    else if (e.key === 'ArrowUp' && !input.value) {
      const last = story().messages[story().messages.length - 1];
      if (last) { e.preventDefault(); startEdit(last.id); }
    } else if (e.key === 'Escape' && ui.insertAfterId) { e.preventDefault(); setInsertAfter(null); }
  });
  $('sendBtn').addEventListener('click', () => { send(); input.focus(); });

  $('stream').addEventListener('click', e => {
    const spoiler = e.target.closest('.spoiler');
    if (spoiler) { spoiler.classList.toggle('revealed'); return; }
    const msg = e.target.closest('.msg');
    if (!msg || e.target.closest('.tools, .editor, a')) return;
    const id = msg.dataset.id;
    if (ui.capture) {
      if (ui.selection.has(id)) ui.selection.delete(id); else ui.selection.add(id);
      msg.classList.toggle('selected');
      updateCaptureInfo();
    } else if (touch.matches) {
      ui.activeMsgId = ui.activeMsgId === id ? null : id;
      renderStream();
    }
  });
  $('stream').addEventListener('dblclick', e => {
    const msg = e.target.closest('.msg');
    if (msg && !ui.capture && !e.target.closest('.editor')) startEdit(msg.dataset.id);
  });

  $('storyTitle').addEventListener('input', e => {
    story().title = e.target.value;
    touchStory();
    renderStories();
    document.title = `${story().title || 'Untitled story'} · Tulpa Chat`;
  });
  $('storyTitle').addEventListener('blur', e => {
    if (!e.target.value.trim()) { story().title = 'Untitled story'; touchStory(); renderHeader(); renderStories(); }
  });
  $('storyTitle').addEventListener('keydown', e => { if (e.key === 'Enter') input.focus(); });

  // Sidebar
  document.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
    $('castPanel').hidden = tab.dataset.tab !== 'cast';
    $('storiesPanel').hidden = tab.dataset.tab !== 'stories';
  }));
  $('menuBtn').addEventListener('click', () => document.documentElement.classList.toggle('sidebar-open'));
  $('scrim').addEventListener('click', () => document.documentElement.classList.remove('sidebar-open'));
  $('castFilter').addEventListener('input', renderCast);
  $('importInput').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) await importFile(file);
  });
  $('addTupperBtn').addEventListener('click', () => openTupperDialog(null));
  $('newStoryBtn').addEventListener('click', createStory);

  // Speaker dialog
  const tf = $('tupperForm');
  tf.addEventListener('submit', e => { e.preventDefault(); if (saveTupperDialog()) $('tupperDialog').close(); });
  $('tupperCancel').addEventListener('click', () => $('tupperDialog').close());
  $('tupperDelete').addEventListener('click', deleteTupper);
  ['name', 'avatar', 'color', 'colorAuto'].forEach(n => tf[n].addEventListener('input', refreshTupperPreview));
  tf.color.addEventListener('input', () => { tf.colorAuto.checked = false; refreshTupperPreview(); });
  tf.avatarFile.addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    try { pendingUpload = await fileToAvatar(file); refreshTupperPreview(); } catch (err) { toast(err.message); }
  });
  $('tupperAvatarClear').addEventListener('click', () => { pendingUpload = ''; refreshTupperPreview(); });

  // Settings dialog
  $('settingsBtn').addEventListener('click', openSettings);
  $('settingsForm').addEventListener('submit', e => { e.preventDefault(); readSettingsForm(); $('settingsDialog').close(); });
  $('settingsDialog').addEventListener('close', readSettingsForm);
  $('settingsForm').writerAvatarFile.addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      state.settings.writerAvatar = await fileToAvatar(file);
      $('settingsForm').writerAvatar.value = '';
      $('settingsForm').writerAvatar.placeholder = '(uploaded image)';
      touchSettings();
      renderCast();
      renderStream();
    } catch (err) { toast(err.message); }
  });
  $('backupBtn').addEventListener('click', () => download(backupData(), `tulpachat-backup-${new Date().toISOString().slice(0, 10)}.json`, 'application/json'));
  $('restoreBtn').addEventListener('click', () => { $('settingsDialog').close(); $('importInput').click(); });
  $('wipeBtn').addEventListener('click', async () => {
    const msg = local.on
      ? 'Delete every story, speaker and setting? The local server keeps a copy in its backups folder, along with its history.'
      : cloud.user
      ? 'Sign out and delete every story, speaker and setting in this browser? Your account keeps its copy.'
      : 'Delete every story, speaker and setting in this browser? Download a backup first if you might want them.';
    if (!confirm(msg)) return;
    if (cloud.user) await cloudSignOut();
    stopTalk();
    saveKeys({});
    for (const k of KEY_FIELDS) $('key-' + k).value = '';
    if (local.on) {
      try { await localReplace(normaliseState(null)); } catch (err) { toast(`Couldn’t delete: ${err.status ? err.message : 'the local server isn’t running.'}`); return; }
    } else {
      store.clear();
      state = normaliseState(null);
    }
    resetUi();
    flush();
    $('settingsDialog').close();
    renderAll();
    toast('All data deleted.');
  });

  // Account
  const authMsg = text => { $('authMsg').textContent = text || ''; };
  const runAuth = async (action, busyText) => {
    const email = $('authEmail').value.trim(), password = $('authPassword').value;
    if (!email || !password) { authMsg('Enter your email and a password.'); return; }
    if (password.length < 6) { authMsg('The password needs at least 6 characters.'); return; }
    authMsg(busyText);
    $('signInBtn').disabled = $('signUpBtn').disabled = true;
    try {
      await action(email, password);
      $('authPassword').value = '';
      authMsg('');
      toast('Signed in. Your cast and stories now sync with your account.');
    } catch (err) {
      authMsg((err && err.message) || 'That didn’t work. Check your connection and try again.');
    } finally {
      $('signInBtn').disabled = $('signUpBtn').disabled = false;
    }
  };
  $('signInBtn').addEventListener('click', () => runAuth(cloudSignIn, 'Signing in…'));
  $('signUpBtn').addEventListener('click', () => runAuth(cloudSignUp, 'Creating your account…'));
  ['authEmail', 'authPassword'].forEach(id => $(id).addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); runAuth(cloudSignIn, 'Signing in…'); }
  }));
  const step = (msgId, btnIds) => async (work, busy, done) => {
    const say = t => { $(msgId).textContent = t || ''; };
    say(busy);
    btnIds.forEach(id => { $(id).disabled = true; });
    try { await work(); say(done); return true; }
    catch (err) { say((err && err.message) || 'That didn’t work. Check your connection and try again.'); return false; }
    finally { btnIds.forEach(id => { $(id).disabled = false; }); }
  };
  const verifyStep = step('verifyMsg', ['sendVerifyBtn', 'doVerifyBtn']);
  $('sendVerifyBtn').addEventListener('click', () =>
    verifyStep(cloudSendVerification, 'Sending…', `Code sent to ${cloud.user && cloud.user.email}. It can take a minute; check spam too.`));
  $('doVerifyBtn').addEventListener('click', async () => {
    const code = $('verifyCode').value.trim();
    if (!code) { $('verifyMsg').textContent = 'Enter the code from the email.'; return; }
    if (await verifyStep(() => cloudVerify(code), 'Checking…', '')) { $('verifyCode').value = ''; toast('Email verified. You can now reset your password if you ever need to.'); }
  });
  $('verifyCode').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('doVerifyBtn').click(); } });

  const resetStep = step('authMsg', ['sendResetBtn', 'doResetBtn', 'signInBtn', 'signUpBtn']);
  $('forgotBtn').addEventListener('click', () => { $('resetBox').hidden = !$('resetBox').hidden; $('authEmail').focus(); });
  $('sendResetBtn').addEventListener('click', async () => {
    const email = $('authEmail').value.trim();
    if (!email) { authMsg('Enter your email above first.'); return; }
    if (await resetStep(() => cloudSendReset(email), 'Sending…', 'If that email is verified, a code is on its way. Check spam too.')) $('resetStep2').hidden = false;
  });
  $('doResetBtn').addEventListener('click', async () => {
    const email = $('authEmail').value.trim(), code = $('resetCode').value.trim(), pw = $('resetPassword').value;
    if (!email || !code) { authMsg('Enter your email and the code from the email.'); return; }
    if (pw.length < 6) { authMsg('The new password needs at least 6 characters.'); return; }
    if (await resetStep(() => cloudReset(email, code, pw), 'Setting your new password…', '')) {
      $('resetCode').value = $('resetPassword').value = '';
      $('resetBox').hidden = $('resetStep2').hidden = true;
      toast('Password changed and signed in.');
    }
  });
  ['resetCode', 'resetPassword'].forEach(id => $(id).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('doResetBtn').click(); } }));

  $('signOutBtn').addEventListener('click', async () => { await cloudSignOut(); toast('Signed out. Everything is still in this browser.'); });
  $('syncNowBtn').addEventListener('click', () => cloudSync());
  $('cloudBtn').addEventListener('click', () => { openSettings(); (cloud.user ? $('syncNowBtn') : $('authEmail')).focus(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') cloudSync(); });
  setInterval(() => { if (document.visibilityState === 'visible' && !cloud.busy) cloudSync(); }, 60000);

  // Models
  const gf = $('guestForm');
  gf.source.addEventListener('change', () => { gf.provider.value = gf.family.value = ''; loadGuestModels(); });
  gf.provider.addEventListener('change', () => { gf.family.value = ''; filterGuestModels(); });
  gf.family.addEventListener('change', filterGuestModels);
  gf.model.addEventListener('change', suggestGuestName);
  gf.addEventListener('submit', e => { e.preventDefault(); if (addGuest()) $('guestDialog').close(); });
  $('guestCancel').addEventListener('click', () => $('guestDialog').close());
  $('inviteBtn').addEventListener('click', copyInvite);

  // Local mode
  window.addEventListener('beforeunload', e => { if (local.unsafe || local.lost.length) e.preventDefault(); });
  $('changesBtn').addEventListener('click', openChanges);
  $('changesClose').addEventListener('click', () => $('changesDialog').close());

  // Export dialog
  $('exportFormat').replaceChildren(...Object.entries(EXPORTS).map(([id, x]) => h('option', { value: id, text: x.label })));
  $('exportFormat').addEventListener('change', refreshExport);
  $('exportBtn').addEventListener('click', openExport);
  $('exportClose').addEventListener('click', () => $('exportDialog').close());
  $('exportCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('exportPreview').value); toast('Copied.'); }
    catch { $('exportPreview').select(); toast('Select-all done — press Ctrl+C / ⌘C.'); }
  });
  $('exportDownload').addEventListener('click', () => {
    const fmt = EXPORTS[$('exportFormat').value];
    download($('exportPreview').value, `${slug(story().title)}.${fmt.ext}`, fmt.mime);
  });

  // Capture
  $('captureBtn').addEventListener('click', () => setCapture(true));
  $('captureDone').addEventListener('click', () => setCapture(false));
  $('captureClear').addEventListener('click', () => { ui.selection.clear(); renderStream(); });
  $('captureSave').addEventListener('click', () => capturePng('download'));
  $('captureCopy').addEventListener('click', () => capturePng('copy'));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && ui.capture && !document.querySelector('dialog[open]')) setCapture(false);
  });
}

async function boot() {
  let isLocal = false;
  if (location.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(location.hostname)) {
    try { isLocal = await localStart(); } catch (err) {
      localBanner(`Couldn’t open your data: ${err.message} Nothing was changed. Reload once it’s fixed.`);
      return;
    }
  }
  wire();
  renderAll();
  $('input').focus();
  if (isLocal) localOfferRejected(); else cloudStart();
}
boot();

})();
