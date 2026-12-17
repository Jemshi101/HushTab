import { getSettings, hostOf, matchesHost, toggleHost } from './lib/settings.js';
import { hibernate, hibernateEligible, sampleTabs } from './lib/engine.js';

const ALARM = 'hushtab-tick';

async function schedule() {
  const { checkIntervalMinutes: every } = await getSettings();
  const cur = await chrome.alarms.get(ALARM);
  if (!cur || cur.periodInMinutes !== every) {
    await chrome.alarms.create(ALARM, { periodInMinutes: every, delayInMinutes: Math.min(every, 1) });
  }
}

async function tick() {
  const s = await getSettings();
  if (s.backgroundMonitoring && s.alertsEnabled) {
    const tabs = await chrome.tabs.query({});
    const samples = await sampleTabs(tabs, 'bg');
    await checkAlerts(tabs, samples, s);
  }
  if (Date.now() >= s.pausedUntil) await hibernateEligible(s);
}

async function checkAlerts(tabs, samples, s) {
  const { alerted = {} } = await chrome.storage.session.get('alerted');
  const cooldown = s.alertCooldownMinutes * 60000;
  const now = Date.now();
  for (const tab of tabs) {
    const smp = samples[tab.id];
    if (!smp || matchesHost(tab.url, s.alertMuted)) continue;
    const reasons = [];
    if (smp.heapMB != null && smp.heapMB >= s.memoryAlertMB) reasons.push(`using ${Math.round(smp.heapMB)} MB of memory`);
    if (smp.cpu != null && smp.cpu >= s.cpuAlertPercent) reasons.push(`keeping the CPU ${Math.round(smp.cpu)}% busy`);
    if (!reasons.length || now - (alerted[tab.id] || 0) < cooldown) continue;
    alerted[tab.id] = now;
    chrome.notifications.create(`alert:${tab.id}`, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title: 'Heavy tab: ' + (hostOf(tab.url) || tab.title || 'page'),
      message: `"${(tab.title || '').slice(0, 60)}" is ${reasons.join(' and ')}.`,
      contextMessage: 'Hibernate it to free resources; it reloads when you open it.',
      buttons: [{ title: 'Hibernate tab' }, { title: 'Stop alerts for this site' }],
      priority: 1,
    });
  }
  await chrome.storage.session.set({ alerted });
}

function info(message) {
  chrome.notifications.create({ type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title: 'HushTab', message });
}

chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.alarms.onAlarm.addListener(a => { if (a.name === ALARM) tick(); });

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== 'settings-changed') return false;
  schedule().then(() => reply(true));
  return true;
});

chrome.notifications.onButtonClicked.addListener(async (id, button) => {
  if (!id.startsWith('alert:')) return;
  chrome.notifications.clear(id);
  const tabId = Number(id.slice(6));
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return;
  if (button === 0) {
    if (tab.active) info('Switch to another tab first: the tab you are viewing can\'t be hibernated.');
    else if (!(await hibernate(tab))) info('Could not hibernate this tab.');
  } else {
    const h = hostOf(tab.url);
    if (h) await toggleHost('alertMuted', h, true);
  }
});

chrome.notifications.onClicked.addListener(async id => {
  if (!id.startsWith('alert:')) return;
  chrome.notifications.clear(id);
  const tab = await chrome.tabs.get(Number(id.slice(6))).catch(() => null);
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  }
});
