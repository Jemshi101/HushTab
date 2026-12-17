import { matchesHost } from './settings.js';
import { probe } from './probe.js';

const MB = 1024 * 1024;
const INJECTABLE = /^(https?|file):/;
const OWN = chrome.runtime.getURL('');
export const isOwnPage = tab => (tab.url || tab.pendingUrl || '').startsWith(OWN);

export const canProbe = tab => !tab.discarded && INJECTABLE.test(tab.url || '');

export async function probeTab(tabId, consumer) {
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: probe, args: [consumer || null] });
    const v = r && r.result;
    if (!v) return null;
    return {
      heapMB: v.heap == null ? null : v.heap / MB,
      cpu: v.cpu,
      storageMB: v.storage == null ? null : v.storage / MB,
      dirty: !!v.dirty,
      t: Date.now(),
    };
  } catch { return null; }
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

// Why a tab may not be hibernated automatically; null when it may be.
export function protection(tab, s) {
  if (tab.active) return 'active';
  if (isOwnPage(tab)) return 'HushTab page';
  if (tab.discarded) return 'hibernated';
  if (s.skipPinned && tab.pinned) return 'pinned';
  if (s.skipAudible && tab.audible) return 'playing audio';
  if (matchesHost(tab.url, s.whitelist)) return 'whitelisted';
  return null;
}

export const idleMs = tab => (tab.lastAccessed ? Date.now() - tab.lastAccessed : 0);

export async function hibernate(tab, { checkForms = false, heapMB = null } = {}) {
  if (tab.discarded) return false;
  if (checkForms && canProbe(tab)) {
    const p = await probeTab(tab.id, null);
    if (p && p.dirty) return false;
    if (p && p.heapMB != null) heapMB = p.heapMB;
  }
  try {
    const d = await chrome.tabs.discard(tab.id);
    if (!d) return false;
    const { hibernated = {} } = await chrome.storage.session.get('hibernated');
    hibernated[d.id] = { heapMB, at: Date.now() };
    const { stats = { total: 0 } } = await chrome.storage.local.get('stats');
    stats.total++;
    await chrome.storage.session.set({ hibernated });
    await chrome.storage.local.set({ stats });
    return true;
  } catch { return false; }
}

// Hibernate every eligible tab; idle-only unless `force`.
export async function hibernateEligible(s, { force = false } = {}) {
  const tabs = await chrome.tabs.query({});
  const samples = await lastSamples();
  const limit = s.idleMinutes * 60000;
  let n = 0;
  for (const tab of tabs) {
    if (protection(tab, s)) continue;
    if (!force && idleMs(tab) < limit) continue;
    const ok = await hibernate(tab, { checkForms: s.protectUnsavedForms, heapMB: samples[tab.id]?.heapMB ?? null });
    if (ok) n++;
  }
  return n;
}

// Hibernate the tab the user is looking at: switch to the most recent other tab first.
export async function hibernateActive(tab) {
  const others = (await chrome.tabs.query({ windowId: tab.windowId }))
    .filter(t => t.id !== tab.id)
    .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  if (!others.length) return false;
  const next = others.find(t => !t.discarded) || others[0];
  await chrome.tabs.update(next.id, { active: true });
  return hibernate({ ...tab, active: false });
}

export async function freedEstimate(tabs) {
  const { hibernated = {} } = await chrome.storage.session.get('hibernated');
  let mb = 0, known = 0;
  for (const t of tabs) {
    const h = t.discarded && hibernated[t.id];
    if (h && h.heapMB != null) { mb += h.heapMB; known++; }
  }
  return { mb, known };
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

export async function openTaskManager() {
  const url = chrome.runtime.getURL('src/taskmanager/taskmanager.html');
  const [existing] = await chrome.tabs.query({ url });
  if (existing) {
    await chrome.windows.update(existing.windowId, { focused: true });
    return;
  }
  await chrome.windows.create({ url, type: 'popup', width: 980, height: 640 });
}
