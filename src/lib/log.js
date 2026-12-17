const MAX = 200;
const today = () => new Date().toLocaleDateString('en-CA');

// Appends hibernation/alert events and updates totals in one storage write.
export async function record(events) {
  if (!events.length) return;
  await navigator.locks.request('hushtab-log', () => recordLocked(events));
}

async function recordLocked(events) {
  const { log = [], stats: old } = await chrome.storage.local.get(['log', 'stats']);
  const stats = { total: 0, savedMB: 0, byReason: {}, day: today(), todayCount: 0, todaySavedMB: 0, ...old };
  if (stats.day !== today()) Object.assign(stats, { day: today(), todayCount: 0, todaySavedMB: 0 });
  for (const e of events) {
    if (e.kind !== 'hibernate') continue;
    const mb = e.heapMB || 0;
    stats.total++; stats.savedMB += mb; stats.todayCount++; stats.todaySavedMB += mb;
    stats.byReason[e.reason] = (stats.byReason[e.reason] || 0) + 1;
  }
  await chrome.storage.local.set({ log: [...[...events].reverse(), ...log].slice(0, MAX), stats });
}

export async function getStats() {
  const { stats } = await chrome.storage.local.get('stats');
  const s = { total: 0, savedMB: 0, byReason: {}, day: today(), todayCount: 0, todaySavedMB: 0, ...stats };
  if (s.day !== today()) Object.assign(s, { todayCount: 0, todaySavedMB: 0 });
  return s;
}

export async function getLog() {
  const { log = [] } = await chrome.storage.local.get('log');
  return log;
}
