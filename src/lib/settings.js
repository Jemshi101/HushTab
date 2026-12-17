export const DEFAULTS = Object.freeze({
  idleMinutes: 1440,          // hibernate after 24 h without use
  checkIntervalMinutes: 5,    // background tick
  skipPinned: true,
  skipAudible: true,
  protectUnsavedForms: true,
  whitelist: [],              // hostnames never hibernated (subdomains included)
  pausedUntil: 0,
  backgroundMonitoring: true, // sample tabs on each tick for alerts
  alertsEnabled: true,
  memoryAlertMB: 1024,
  cpuAlertPercent: 60,
  alertCooldownMinutes: 30,
  alertMuted: [],             // hostnames with alerts silenced
});

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULTS, ...(settings || {}) };
}

export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}

export function hostOf(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

export function matchesHost(url, list) {
  const h = hostOf(url);
  return !!h && list.some(d => h === d || h.endsWith('.' + d));
}

export async function toggleHost(key, host, on) {
  const s = await getSettings();
  const list = on
    ? [...new Set([...s[key], host])]
    : s[key].filter(d => !(host === d || host.endsWith('.' + d)));
  return saveSettings({ [key]: list.sort() });
}
