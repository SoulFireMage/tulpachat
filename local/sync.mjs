/* Shared by the page (local mode) and the local server: what changed between
   two copies of the state, and how to apply those changes to another copy.
   Changes are per message, so two writers never erase each other's lines. */

const MSG_FIELDS = ['text', 'speaker', 'speakerName', 'ts'];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const byId = list => new Map((list || []).map(x => [x.id, x]));

export function diffStates(base, next) {
  const ops = [];

  const listOps = (key, put, del) => {
    const old = byId(base[key]), now = byId(next[key]);
    for (const [id, item] of now) if (!old.has(id) || !same(old.get(id), item)) ops.push({ op: put, item });
    for (const id of old.keys()) if (!now.has(id)) ops.push({ op: del, id });
  };
  listOps('groups', 'group.put', 'group.delete');
  listOps('cast', 'cast.put', 'cast.delete');

  const oldStories = byId(base.stories), newStories = byId(next.stories);
  for (const [id, st] of newStories) {
    if (st.pristine) continue; // an untouched blank page isn't worth storing
    const was = oldStories.get(id);
    const guests = !same((was && was.guests) || [], st.guests || []);
    if (!was || was.title !== st.title || was.updated !== st.updated || guests) {
      ops.push({
        op: 'story.put', id, title: st.title, created: st.created, updated: st.updated, isNew: !was,
        setTitle: !was || was.title !== st.title, ...(guests ? { guests: st.guests || [] } : {}),
      });
    }
    diffMessages(id, (was && was.messages) || [], st.messages, ops);
  }
  for (const [id, st] of oldStories) if (!st.pristine && !newStories.has(id)) ops.push({ op: 'story.delete', id, seen: st.messages.map(m => m.id) });

  if (!same(base.settings, next.settings)) {
    const settings = {};
    for (const k of Object.keys(next.settings || {})) if (!same((base.settings || {})[k], next.settings[k])) settings[k] = next.settings[k];
    ops.push({ op: 'settings', settings });
  }
  return ops;
}

function diffMessages(storyId, oldMsgs, newMsgs, ops) {
  const old = byId(oldMsgs), now = byId(newMsgs);
  for (const id of old.keys()) if (!now.has(id)) ops.push({ op: 'msg.delete', storyId, id });

  // New messages after the last one both sides know go to the very end, even
  // if someone else has added lines there meanwhile.
  let lastKnown = -1;
  newMsgs.forEach((m, i) => { if (old.has(m.id)) lastKnown = i; });
  newMsgs.forEach((m, i) => {
    const was = old.get(m.id);
    if (!was) {
      ops.push({ op: 'msg.put', storyId, msg: m, fields: null, after: i > lastKnown ? undefined : (i ? newMsgs[i - 1].id : null) });
    } else {
      const fields = MSG_FIELDS.filter(f => !same(was[f], m[f]));
      // Giving a line to someone else means exactly the words that were on
      // screen, never a newer version nobody approved for them.
      if (fields.includes('speaker') && !fields.includes('text')) fields.push('text');
      if (fields.length) ops.push({ op: 'msg.put', storyId, msg: m, fields, baseRev: was.rev || 0, wasSpeaker: was.speaker ?? null });
    }
  });

  const keptBefore = oldMsgs.filter(m => now.has(m.id)).map(m => m.id);
  const keptAfter = newMsgs.filter(m => old.has(m.id)).map(m => m.id);
  if (!same(keptBefore, keptAfter)) ops.push({ op: 'msg.order', storyId, order: newMsgs.map(m => m.id) });
}

// after: undefined = the end, null = the start, otherwise a message id.
export function insertMessage(msgs, msg, after) {
  const at = after === undefined ? -1 : after === null ? 0 : msgs.findIndex(m => m.id === after) + 1;
  if (at < 0 || (after && at === 0)) msgs.push(msg); else msgs.splice(at, 0, msg);
}

function put(list, item) {
  const i = list.findIndex(x => x.id === item.id);
  if (i < 0) list.push(item); else list[i] = item;
}

// Applies ops to state in place. log(entry) hears about each real change.
// late: these edits waited a long time, so they give way to anything newer.
export function applyOps(state, ops, log = () => {}, { late = false } = {}) {
  for (const key of ['cast', 'groups', 'stories']) if (!Array.isArray(state[key])) state[key] = [];
  state.deleted = { stories: {}, cast: {}, ...(state.deleted || {}) };

  const recovered = new Set();
  for (const raw of ops) {
    const o = structuredClone(raw);
    const now = Date.now();
    const st = o.storyId ? state.stories.find(s => s.id === o.storyId) : null;
    const info = st ? { storyId: st.id, title: st.title } : {};

    if (o.op === 'group.put') put(state.groups, o.item);
    else if (o.op === 'group.delete') state.groups = state.groups.filter(g => g.id !== o.id);
    else if (o.op === 'cast.put') {
      const before = state.cast.find(t => t.id === o.item.id) || null;
      // Nobody turns from a person into a model, or from one model into another.
      if (before) { if (before.owner) o.item.owner = before.owner; else for (const k of ['owner', 'ownerName', 'self', 'via']) delete o.item[k]; }
      put(state.cast, o.item);
      log({ kind: 'cast.put', before, after: o.item });
    } else if (o.op === 'cast.delete') {
      const before = state.cast.find(t => t.id === o.id);
      if (!before) continue;
      state.cast = state.cast.filter(t => t.id !== o.id);
      state.deleted.cast[before.src || before.id] = now;
      log({ kind: 'cast.delete', before, after: null });
    } else if (o.op === 'settings') {
      state.settings = { ...(state.settings || {}), ...o.settings };
      state.settingsUpdated = now;
    } else if (o.op === 'story.put') {
      const cur = state.stories.find(s => s.id === o.id);
      if (!cur) {
        // Deleted elsewhere while lines were being written here: keep those
        // lines, but don't pass this off as the whole conversation.
        const title = o.isNew ? o.title : `${o.title} (recovered lines)`;
        state.stories.push({ id: o.id, title, created: o.created || now, updated: o.updated || now, messages: [], ...(o.guests ? { guests: o.guests } : {}) });
        delete state.deleted.stories[o.id];
        recovered.add(o.id);
        log({ kind: 'story.add', storyId: o.id, title });
      } else {
        if (o.setTitle && cur.title !== o.title) {
          log({ kind: 'story.title', storyId: o.id, title: o.title, before: cur.title, after: o.title });
          cur.title = o.title;
        }
        cur.updated = Math.max(cur.updated || 0, o.updated || 0);
        if (o.guests) cur.guests = o.guests;
        delete cur.pristine;
      }
    } else if (o.op === 'story.delete') {
      const cur = state.stories.find(s => s.id === o.id);
      if (!cur) continue;
      if (o.seen) {
        // Someone spoke after the delete was confirmed: it needs a second look.
        const seen = new Set(o.seen);
        if (cur.messages.some(m => !seen.has(m.id))) { log({ kind: 'story.kept', storyId: o.id, title: cur.title }); continue; }
      }
      state.stories = state.stories.filter(s => s.id !== o.id);
      state.deleted.stories[o.id] = now;
      log({ kind: 'story.delete', storyId: o.id, title: cur.title, before: cur, after: null });
    } else if (!st) {
      continue; // the conversation is gone
    } else if (o.op === 'msg.put') {
      const i = st.messages.findIndex(m => m.id === o.msg.id);
      if (i < 0 && o.fields && !recovered.has(st.id)) {
        // Deleted meanwhile: an edit doesn't bring it back.
        log({ kind: 'msg.refused', ...info, id: o.msg.id, before: null, after: o.msg });
      } else if (i < 0) {
        const msg = { ...o.msg, ...(o.editedBy ? { editedBy: o.editedBy } : {}), rev: (o.msg.rev || 0) + 1 };
        insertMessage(st.messages, msg, o.after);
        log({ kind: 'msg.add', ...info, id: msg.id, before: null, after: msg });
      } else {
        const cur = st.messages[i];
        const changed = (o.fields || MSG_FIELDS).filter(f => !same(cur[f], o.msg[f]));
        if (!changed.length) continue;
        const clash = o.baseRev != null && o.baseRev !== (cur.rev || 0);
        // Words written for one speaker must never end up in another's mouth.
        const moved = 'wasSpeaker' in o && !o.fields.includes('speaker') && (cur.speaker ?? null) !== o.wasSpeaker;
        if (moved || (late && (clash || !o.fields))) { log({ kind: 'msg.refused', ...info, id: cur.id, before: cur, after: o.msg }); continue; }
        const next = { ...cur, rev: (cur.rev || 0) + 1 };
        for (const f of changed) next[f] = o.msg[f];
        // A line given to someone else stops being the model's, for good.
        if (changed.includes('speaker')) { delete next.owner; delete next.by; }
        if (changed.includes('text')) { if (o.editedBy) next.editedBy = o.editedBy; else delete next.editedBy; }
        st.messages[i] = next;
        log({ kind: 'msg.edit', ...info, id: cur.id, before: cur, after: next, clash });
      }
    } else if (o.op === 'msg.delete') {
      const i = st.messages.findIndex(m => m.id === o.id);
      if (i < 0) continue;
      const [gone] = st.messages.splice(i, 1);
      log({ kind: 'msg.delete', ...info, id: gone.id, before: gone, after: null, prev: i ? st.messages[i - 1].id : null });
    } else if (o.op === 'msg.move') {
      const i = st.messages.findIndex(m => m.id === o.id);
      if (i < 0 || o.after === o.id) continue;
      const prev = i ? st.messages[i - 1].id : null;
      const [msg] = st.messages.splice(i, 1);
      insertMessage(st.messages, msg, o.after);
      const at = st.messages.indexOf(msg);
      if (at !== i) log({ kind: 'msg.move', ...info, id: o.id, before: msg, after: msg, prev, now: at ? st.messages[at - 1].id : null });
    } else if (o.op === 'msg.order') {
      // Lines the other side hasn't seen stay behind the line they followed.
      const listed = new Set(o.order), head = [], tail = new Map();
      let cur = head;
      for (const m of st.messages) {
        if (listed.has(m.id)) { cur = [m]; tail.set(m.id, cur); } else cur.push(m);
      }
      const before = st.messages.map(m => m.id);
      st.messages = [...head, ...o.order.flatMap(id => tail.get(id) || [])];
      const after = st.messages.map(m => m.id);
      if (!same(before, after)) log({ kind: 'msg.order', ...info, before, after });
    }
  }
  return state;
}
