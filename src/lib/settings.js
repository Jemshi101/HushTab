export const DEFAULTS = Object.freeze({
  // Hibernation
  idleMinutes: 1440,           // hibernate after 24 h without use
  checkIntervalMinutes: 5,     // background tick
  skipPinned: true,
  skipAudible: true,
  skipLocalhost: false,
  unsavedForms: 'skip',        // 'skip' = leave the tab loaded, 'save' = save drafts and hibernate
  siteRules: [],               // [{ host, action: 'never' | 'after', minutes }]
  pausedUntil: 0,
  keepReady: true,             // keep the background process running so the popup opens at once

  // Smart hibernation
  pressureEnabled: true,       // hibernate least-recently-used tabs when system RAM is high
  pressurePercent: 85,
  pressureMinIdleMinutes: 15,
  pressureBatch: 3,
  maxLoadedTabs: 0,            // per window; 0 = no limit

  // Restore
  restoreState: true,          // scroll position + form drafts
  markTitles: true,            // prefix hibernated tab titles with 💤

  // Monitoring + alerts
  backgroundMonitoring: true,
  alertsEnabled: true,
  memoryAlertMB: 1024,
  cpuAlertPercent: 60,
  alertCooldownMinutes: 30,
  autoHibernateMB: 0,          // 0 = off; hibernate background tabs above this heap size
  autoHibernateRunaway: false, // hibernate background tabs that stay over the CPU threshold
  notifyAutoActions: true,
  pressureAlerts: true,
  alertMuted: [],
  badge: 'alerts',             // 'alerts' | 'hibernated' | 'off'
});

function migrate(raw) {
  const s = { ...raw };
  if (Array.isArray(s.whitelist)) {
    if (!s.siteRules) s.siteRules = s.whitelist.map(host => ({ host, action: 'never' }));
    delete s.whitelist;
  }
  if (typeof s.protectUnsavedForms === 'boolean') {
    if (!s.unsavedForms) s.unsavedForms = s.protectUnsavedForms ? 'skip' : 'save';
    delete s.protectUnsavedForms;
  }
  return s;
}

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULTS, ...migrate(settings || {}) };
}

export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}

export function hostOf(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

const hostMatches = (h, d) => h === d || h.endsWith('.' + d);

export function matchesHost(url, list) {
  const h = hostOf(url);
  return !!h && list.some(d => hostMatches(h, d));
}

// Most specific rule for a URL (longest matching host wins).
export function ruleFor(url, rules) {
  const h = hostOf(url);
  if (!h) return null;
  let best = null;
  for (const r of rules) if (hostMatches(h, r.host) && (!best || r.host.length > best.host.length)) best = r;
  return best;
}

export async function setSiteRule(host, rule) {
  const s = await getSettings();
  const rest = s.siteRules.filter(r => r.host !== host);
  return saveSettings({ siteRules: (rule ? [...rest, { host, ...rule }] : rest).sort((a, b) => a.host.localeCompare(b.host)) });
}

// Remove every rule that applies to this host (including parent-domain rules).
export async function clearSiteRules(host) {
  const s = await getSettings();
  return saveSettings({ siteRules: s.siteRules.filter(r => !hostMatches(host, r.host)) });
}

export async function setMuted(host, on) {
  const s = await getSettings();
  const list = on ? [...new Set([...s.alertMuted, host])] : s.alertMuted.filter(d => !hostMatches(host, d));
  return saveSettings({ alertMuted: list.sort() });
}
