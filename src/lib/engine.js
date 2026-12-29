import { hostOf, ruleFor } from './settings.js';
import { probe } from './probe.js';
import { capture, unmark } from './capture.js';
import { record } from './log.js';

export const MB = 1024 * 1024;
const INJECTABLE = /^(https?|file):/;
const OWN = chrome.runtime.getURL('');
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$|\.(localhost|local|test)$/;
const RESTORE_ID = 'hushtab-restore';

export const isOwnPage = tab => (tab.url || tab.pendingUrl || '').startsWith(OWN);
export const canProbe = tab => !tab.discarded && INJECTABLE.test(tab.url || '');
export const idleMs = tab => (tab.lastAccessed ? Date.now() - tab.lastAccessed : 0);
const isLocal = url => LOCAL.test(hostOf(url));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Serialises read-modify-write of shared state across the service worker, popup and
// task manager (they share an origin, so Web Locks covers all of them).
export const withState = fn => navigator.locks.request('hushtab-state', fn);
const sansHash = url => (url || '').split('#')[0];

// A frozen or very busy page may never answer, so give up after `timeout` ms.
async function inject(tabId, func, args = [], timeout = 0) {
  try {
    const run = chrome.scripting.executeScript({ target: { tabId }, func, args });
    const [r] = await (timeout ? Promise.race([run, sleep(timeout).then(() => [])]) : run);
    return r ? r.result : null;
  } catch { return null; }
}

// ---------------------------------------------------------------- sampling

export async function probeTab(tabId, consumer) {
  const v = await inject(tabId, probe, [consumer || null]);
  if (!v) return null;
  return {
    heapMB: v.heap == null ? null : v.heap / MB,
    cpu: v.cpu,
    cpuMode: v.cpuMode || null,
    storageMB: v.storage == null ? null : v.storage / MB,
    dirty: !!v.dirty,
    t: Date.now(),
  };
}

// Probe tabs a few at a time so a large session doesn't spike the browser.
export async function sampleTabs(tabs, consumer, concurrency = 6) {
  const list = tabs.filter(canProbe);
  const out = {};
  let i = 0;
  const worker = async () => {
    while (i < list.length) {
      const tab = list[i++];
      const s = await probeTab(tab.id, consumer);
      if (s) out[tab.id] = s;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  await chrome.storage.session.set({ samples: out });
  return out;
}

export async function lastSamples() {
  const { samples } = await chrome.storage.session.get('samples');
  return samples || {};
}

// ---------------------------------------------------------------- rules

// Why a tab may not be hibernated automatically; null when it may be.
export function protection(tab, s) {
  if (tab.active) return 'active';
  if (isOwnPage(tab)) return 'HushTab page';
  if (tab.discarded) return 'hibernated';
  if (s.skipPinned && tab.pinned) return 'pinned';
  if (s.skipAudible && tab.audible) return 'playing audio';
  if (s.skipLocalhost && isLocal(tab.url)) return 'local dev site';
  const r = ruleFor(tab.url, s.siteRules);
  if (r && r.action === 'never') return 'site rule: never';
  return null;
}

export function idleLimitMs(tab, s) {
  const r = ruleFor(tab.url, s.siteRules);
  return (r && r.action === 'after' ? r.minutes : s.idleMinutes) * 60000;
}

// Picks tabs to hibernate on a background tick. Returns Map<tab, reason>.
export function planHibernation(tabs, s, memUsedPct) {
  const plan = new Map();
  const free = tabs.filter(t => !protection(t, s));

  for (const t of free) if (idleMs(t) >= idleLimitMs(t, s)) plan.set(t, 'idle');

  if (s.maxLoadedTabs > 0) {
    const byWin = new Map();
    for (const t of tabs) if (!t.discarded && !isOwnPage(t)) byWin.set(t.windowId, [...(byWin.get(t.windowId) || []), t]);
    for (const [win, loaded] of byWin) {
      let excess = loaded.length - s.maxLoadedTabs - [...plan.keys()].filter(t => t.windowId === win).length;
      const lru = free.filter(t => t.windowId === win && !plan.has(t)).sort((a, b) => a.lastAccessed - b.lastAccessed);
      for (const t of lru) { if (excess-- <= 0) break; plan.set(t, 'tab limit'); }
    }
  }

  if (s.pressureEnabled && memUsedPct >= s.pressurePercent) {
    const minIdle = s.pressureMinIdleMinutes * 60000;
    const lru = free.filter(t => !plan.has(t) && idleMs(t) >= minIdle).sort((a, b) => a.lastAccessed - b.lastAccessed);
    for (const t of lru.slice(0, s.pressureBatch)) plan.set(t, 'memory pressure');
  }
  return plan;
}

// ---------------------------------------------------------------- hibernation

// Why a tab could not be hibernated, in words for the user.
export const WHY = {
  hibernated: 'it is already hibernated',
  active: 'it is the tab you are viewing',
  unsaved: 'it has unsaved input',
  closed: 'the tab was closed',
  refused: 'the browser would not unload it',
  alone: 'it is the only tab in its window',
};

// Returns { id, heapMB, state } when hibernated, or { code } (a WHY key) when not.
async function hibernateOne(tab, s, heapMB, respectForms) {
  if (tab.discarded) return { code: 'hibernated' };
  if (tab.active) return { code: 'active' };
  let state = null, marked = false;
  if (canProbe(tab)) {
    // a page that doesn't answer within 1.5 s is hibernated without saving its state
    const c = await inject(tab.id, capture, [{
      wantState: s.restoreState,
      mark: s.markTitles,
      skipDirty: respectForms && s.unsavedForms === 'skip',
    }], 1500);
    if (c) {
      if (c.heap != null) heapMB = c.heap / MB;
      if (c.dirty && respectForms && s.unsavedForms === 'skip') return { code: 'unsaved' };
      state = c.state;
      marked = c.marked;
    }
  }
  if (marked) {
    // The new title reaches the browser asynchronously; give it a moment so the
    // hibernated tab keeps the 💤 marker.
    for (let i = 0; i < 10; i++) {
      const cur = await chrome.tabs.get(tab.id).catch(() => null);
      if (!cur || (cur.title || '').startsWith('\u{1F4A4}')) break;
      await sleep(30);
    }
  }
  let code = 'refused';
  try {
    const d = await chrome.tabs.discard(tab.id);
    if (d) return { id: d.id, heapMB, state };
  } catch (e) {
    if (/no tab/i.test(e?.message || '')) code = 'closed';
  }
  if (marked) await inject(tab.id, unmark, [], 1500);
  return { code };
}

/**
 * Hibernates tabs one by one, then saves state, stats and the activity log in one go.
 * `entries` is an array of [tab, reason]. `onProgress(doneCount, total)` is called
 * before each tab. Returns { done: log events, failed: [{ tab, code, why }] }.
 */
export async function hibernateTabs(entries, s, { respectForms = true, onProgress } = {}) {
  const failed = [];
  if (!entries.length) return { done: [], failed };
  const samples = await lastSamples();
  const done = [];
  for (const [i, [tab, reason]] of entries.entries()) {
    onProgress?.(i, entries.length);
    const r = await hibernateOne(tab, s, samples[tab.id]?.heapMB ?? null, respectForms);
    if (r.code) failed.push({ tab, code: r.code, why: WHY[r.code] });
    else done.push({ r, tab, reason });
  }
  onProgress?.(entries.length, entries.length);
  if (!done.length) return { done: [], failed };
  const events = done.map(({ r, tab, reason }) => ({ t: Date.now(), kind: 'hibernate', reason, title: tab.title, host: hostOf(tab.url), heapMB: r.heapMB }));
  await withState(async () => {
    const { hibernated = {}, restore = {} } = await chrome.storage.session.get(['hibernated', 'restore']);
    for (const { r, tab, reason } of done) {
      hibernated[r.id] = { heapMB: r.heapMB, at: Date.now(), reason };
      if (r.state) restore[r.id] = { ...r.state, url: tab.url, at: Date.now() };
    }
    await chrome.storage.session.set({ hibernated, restore });
    if (done.some(d => d.r.state)) await syncRestoreScript(restore);
  });
  await record(events);
  return { done: events, failed };
}

// Same as hibernateTabs, returning only the log events of tabs hibernated.
export const hibernateMany = (entries, s, opts) => hibernateTabs(entries, s, opts).then(r => r.done);

// Hibernates every background tab that may be hibernated. Returns hibernateTabs' result.
export async function hibernateEligible(s, { force = false, reason = 'manual', onProgress } = {}) {
  const tabs = await chrome.tabs.query({});
  const list = tabs.filter(t => !protection(t, s) && (force || idleMs(t) >= idleLimitMs(t, s)));
  return hibernateTabs(list.map(t => [t, force ? reason : 'idle']), s, { onProgress });
}

// Hibernate the tab the user is looking at: switch to the most recent other tab first.
// Returns hibernateTabs' result.
export async function hibernateActive(tab, s) {
  const others = (await chrome.tabs.query({ windowId: tab.windowId }))
    .filter(t => t.id !== tab.id)
    .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  if (!others.length) return { done: [], failed: [{ tab, code: 'alone', why: WHY.alone }] };
  const next = others.find(t => !t.discarded) || others[0];
  await chrome.tabs.update(next.id, { active: true });
  return hibernateTabs([[{ ...tab, active: false }, 'manual']], s, { respectForms: false });
}

// ---------------------------------------------------------------- restore

// Keep a content script registered only for URLs that have saved state.
export async function syncRestoreScript(restore) {
  const matches = [...new Set(Object.values(restore).map(e => {
    try {
      const u = new URL(e.url);
      return /^https?:$/.test(u.protocol) ? `${u.protocol}//${u.hostname}${u.pathname}*` : null;
    } catch { return null; }
  }).filter(Boolean))].slice(0, 500);
  const [cur] = await chrome.scripting.getRegisteredContentScripts({ ids: [RESTORE_ID] });
  try {
    if (!matches.length) { if (cur) await chrome.scripting.unregisterContentScripts({ ids: [RESTORE_ID] }); return; }
    const def = { id: RESTORE_ID, js: ['src/content/restore.js'], matches, runAt: 'document_idle', persistAcrossSessions: false };
    await (cur ? chrome.scripting.updateContentScripts([def]) : chrome.scripting.registerContentScripts([def]));
  } catch (e) { console.warn('HushTab: restore script', e); }
}

// Called by the restore content script; hands over (and forgets) the tab's state.
export async function takeRestoreState(tab) {
  if (!tab) return null;
  return withState(async () => {
    const { restore = {} } = await chrome.storage.session.get('restore');
    const e = restore[tab.id];
    if (!e || sansHash(e.url) !== sansHash(tab.url)) return null;
    delete restore[tab.id];
    await chrome.storage.session.set({ restore });
    await syncRestoreScript(restore);
    return e;
  });
}

// Drop saved state of tabs that were closed or woke up without using it.
export function pruneRestore(tabs) {
  return withState(() => pruneRestoreLocked(tabs));
}

async function pruneRestoreLocked(tabs) {
  const { restore = {} } = await chrome.storage.session.get('restore');
  const byId = new Map(tabs.map(t => [t.id, t]));
  let changed = false;
  for (const [id, e] of Object.entries(restore)) {
    const t = byId.get(+id);
    if (!t) { delete restore[id]; changed = true; continue; }
    if (!t.discarded) {
      if (!e.liveSince) { e.liveSince = Date.now(); changed = true; }
      else if (Date.now() - e.liveSince > 120000) { delete restore[id]; changed = true; }
    }
  }
  if (changed) {
    await chrome.storage.session.set({ restore });
    await syncRestoreScript(restore);
  }
}

// ---------------------------------------------------------------- stats + ui helpers

export async function freedEstimate(tabs) {
  const { hibernated = {} } = await chrome.storage.session.get('hibernated');
  let mb = 0, known = 0;
  for (const t of tabs) {
    const h = t.discarded && hibernated[t.id];
    if (h && h.heapMB != null) { mb += h.heapMB; known++; }
  }
  return { mb, known };
}

export async function memoryUsedPct() {
  const m = await chrome.system.memory.getInfo();
  return ((m.capacity - m.availableCapacity) / m.capacity) * 100;
}

export async function systemStats() {
  const [mem, a] = await Promise.all([chrome.system.memory.getInfo(), chrome.system.cpu.getInfo()]);
  await new Promise(r => setTimeout(r, 400));
  const b = await chrome.system.cpu.getInfo();
  let busy = 0, total = 0;
  b.processors.forEach((p, i) => {
    const q = a.processors[i].usage;
    busy += (p.usage.user - q.user) + (p.usage.kernel - q.kernel);
    total += p.usage.total - q.total;
  });
  return {
    memTotalMB: mem.capacity / MB,
    memUsedMB: (mem.capacity - mem.availableCapacity) / MB,
    cpu: total ? (busy / total) * 100 : 0,
    cores: b.numOfProcessors,
  };
}

export const isHeavy = (smp, s) => !!smp && ((smp.heapMB ?? 0) >= s.memoryAlertMB || (smp.cpu ?? 0) >= s.cpuAlertPercent);

export async function updateBadge(s, tabs, samples) {
  let text = '', color = '#6b7084';
  if (s.badge === 'hibernated') {
    const n = tabs.filter(t => t.discarded).length;
    text = n ? String(n) : '';
  } else if (s.badge === 'alerts') {
    const n = tabs.filter(t => !t.discarded && isHeavy(samples[t.id], s)).length;
    text = n ? String(n) : '';
    color = '#d92d20';
  }
  await chrome.action.setBadgeText({ text });
  if (text) await chrome.action.setBadgeBackgroundColor({ color });
}

export async function openTaskManager() {
  const url = chrome.runtime.getURL('src/taskmanager/taskmanager.html');
  const [existing] = await chrome.tabs.query({ url });
  if (existing) {
    await chrome.windows.update(existing.windowId, { focused: true });
    return;
  }
  await chrome.windows.create({ url, type: 'popup', width: 1120, height: 720 });
}
