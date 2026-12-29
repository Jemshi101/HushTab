import { getSettings, hostOf, matchesHost, ruleFor } from './lib/settings.js';
import {
  sampleTabs, planHibernation, hibernateMany, hibernateTabs, hibernateEligible, memoryUsedPct, protection,
  takeRestoreState, pruneRestore, updateBadge, openTaskManager, isOwnPage,
} from './lib/engine.js';
import { record } from './lib/log.js';
import { mb } from './lib/format.js';

const ALARM = 'hushtab-tick';
const ICON = chrome.runtime.getURL('icons/icon128.png');

async function schedule() {
  const { checkIntervalMinutes: every } = await getSettings();
  const cur = await chrome.alarms.get(ALARM);
  if (!cur || cur.periodInMinutes !== every) {
    await chrome.alarms.create(ALARM, { periodInMinutes: every, delayInMinutes: Math.min(every, 1) });
  }
}

// Browsers stop an idle extension after about 30 seconds and shut its process down.
// Opening the popup then has to start a new process, which takes seconds on a busy
// machine. Any extension API call resets the idle timer, so a cheap call every
// 20 seconds keeps the process (and so the popup) ready. Off = the browser's default.
let keepTimer = null;
async function keepReady() {
  const { keepReady: on } = await getSettings();
  clearInterval(keepTimer);
  keepTimer = on ? setInterval(() => chrome.runtime.getPlatformInfo(), 20000) : null;
}
keepReady();

let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const s = await getSettings();
    const tabs = await chrome.tabs.query({});
    const memPct = await memoryUsedPct();
    const samples = s.backgroundMonitoring ? await sampleTabs(tabs, 'bg') : {};
    const paused = Date.now() < s.pausedUntil;

    const auto = s.backgroundMonitoring ? await checkTabs(tabs, samples, s, paused) : [];
    const plan = paused ? new Map() : planHibernation(tabs.filter(t => !auto.some(([a]) => a.id === t.id)), s, memPct);
    await hibernateMany([...auto, ...plan], s);

    if (s.pressureAlerts && memPct >= s.pressurePercent) await pressureAlert(memPct, s, paused);
    // Re-read tabs: some browsers (Opera) give a tab a new id when it is discarded.
    const fresh = await chrome.tabs.query({});
    await pruneRestore(fresh);
    await updateBadge(s, fresh, samples);
  } catch (e) {
    console.error('HushTab tick failed', e);
  } finally { ticking = false; }
}

// Alerts and automatic actions for heavy tabs. Returns [tab, reason] pairs to hibernate.
async function checkTabs(tabs, samples, s, paused) {
  const { alerted = {}, snoozed = {}, strikes = {} } = await chrome.storage.session.get(['alerted', 'snoozed', 'strikes']);
  const now = Date.now();
  const auto = [], events = [], nextStrikes = {};

  for (const tab of tabs) {
    const smp = samples[tab.id];
    if (!smp || isOwnPage(tab)) continue;
    const heavyMem = smp.heapMB != null && smp.heapMB >= s.memoryAlertMB;
    const hotCpu = smp.cpu != null && smp.cpu >= s.cpuAlertPercent;
    if (hotCpu && !tab.active) nextStrikes[tab.id] = (strikes[tab.id] || 0) + 1;

    // Escalation: act on background tabs without asking.
    const r = ruleFor(tab.url, s.siteRules);
    const canAuto = !paused && !tab.active && !(r && r.action === 'never') && !tab.audible;
    let why = null;
    if (canAuto && s.autoHibernateMB > 0 && smp.heapMB >= s.autoHibernateMB) why = `memory over ${mb(s.autoHibernateMB)}`;
    else if (canAuto && s.autoHibernateRunaway && nextStrikes[tab.id] >= 2) why = 'runaway CPU';
    if (why) { auto.push([tab, 'auto: ' + why]); if (s.notifyAutoActions) autoNotice(tab, why, smp); continue; }

    // Otherwise ask.
    if (!s.alertsEnabled || !(heavyMem || hotCpu)) continue;
    if (matchesHost(tab.url, s.alertMuted) || (snoozed[tab.id] || 0) > now) continue;
    if (now - (alerted[tab.id] || 0) < s.alertCooldownMinutes * 60000) continue;
    alerted[tab.id] = now;
    const reasons = [];
    if (heavyMem) reasons.push(`using ${mb(smp.heapMB)} of memory`);
    if (hotCpu) reasons.push(`keeping the CPU ${Math.round(smp.cpu)}% busy${nextStrikes[tab.id] >= 2 ? ' in the background' : ''}`);
    chrome.notifications.create(`alert:${tab.id}`, {
      type: 'basic', iconUrl: ICON, priority: 1,
      title: 'Heavy tab: ' + (hostOf(tab.url) || tab.title || 'page'),
      message: `"${(tab.title || '').slice(0, 60)}" is ${reasons.join(' and ')}.`,
      contextMessage: 'Hibernate it to free resources; it reloads when you open it.',
      buttons: [{ title: 'Hibernate tab' }, { title: 'Snooze 1 hour' }],
    });
    events.push({ t: now, kind: 'alert', reason: reasons.join(', '), title: tab.title, host: hostOf(tab.url), heapMB: smp.heapMB, cpu: smp.cpu });
  }
  await chrome.storage.session.set({ alerted, strikes: nextStrikes });
  await record(events);
  return auto;
}

function autoNotice(tab, why, smp) {
  chrome.notifications.create(`auto:${tab.id}:${Date.now()}`, {
    type: 'basic', iconUrl: ICON, priority: 0,
    title: 'Hibernated ' + (hostOf(tab.url) || 'a tab'),
    message: `"${(tab.title || '').slice(0, 60)}" was hibernated (${why}${smp.heapMB != null ? ', ' + mb(smp.heapMB) : ''}).`,
    contextMessage: 'It reloads when you open it.',
  });
}

async function pressureAlert(memPct, s, paused) {
  const { alerted = {} } = await chrome.storage.session.get('alerted');
  if (Date.now() - (alerted.system || 0) < s.alertCooldownMinutes * 60000) return;
  const tabs = await chrome.tabs.query({});
  const candidates = tabs.filter(t => !protection(t, s)).length;
  if (!candidates) return;
  alerted.system = Date.now();
  await chrome.storage.session.set({ alerted });
  chrome.notifications.create('pressure', {
    type: 'basic', iconUrl: ICON, priority: 1,
    title: `System memory is ${Math.round(memPct)}% full`,
    message: `${candidates} background tab${candidates > 1 ? 's' : ''} could be hibernated to free memory.` +
      (s.pressureEnabled && !paused ? ' HushTab is already hibernating the oldest ones.' : ''),
    buttons: [{ title: 'Hibernate background tabs' }, { title: 'Open task manager' }],
  });
}

function info(message) {
  chrome.notifications.create({ type: 'basic', iconUrl: ICON, title: 'HushTab', message });
}

// ---------------------------------------------------------------- events

chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.alarms.onAlarm.addListener(a => { if (a.name === ALARM) tick(); });

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  switch (msg?.type) {
    case 'hushtab:restore': takeRestoreState(sender.tab).then(reply, () => reply(null)); return true;
    case 'settings-changed': Promise.all([schedule(), keepReady()]).then(() => reply(true)); return true;
    case 'tick-now': tick().then(() => reply(true)); return true;
    default: return false;
  }
});

chrome.notifications.onButtonClicked.addListener(async (id, button) => {
  chrome.notifications.clear(id);
  const s = await getSettings();
  if (id === 'pressure') {
    if (button === 0) await hibernateEligible(s, { force: true, reason: 'memory pressure' });
    else await openTaskManager();
    return;
  }
  if (!id.startsWith('alert:')) return;
  const tab = await chrome.tabs.get(Number(id.slice(6))).catch(() => null);
  if (!tab) return;
  if (button === 0) {
    if (tab.active) info('Switch to another tab first: the tab you are viewing can\'t be hibernated.');
    else {
      const { failed } = await hibernateTabs([[tab, 'alert']], s, { respectForms: false });
      if (failed.length) info(`Could not hibernate “${tab.title || tab.url}”: ${failed[0].why}.`);
    }
  } else {
    const { snoozed = {} } = await chrome.storage.session.get('snoozed');
    snoozed[tab.id] = Date.now() + 3600000;
    await chrome.storage.session.set({ snoozed });
  }
});

chrome.notifications.onClicked.addListener(async id => {
  chrome.notifications.clear(id);
  if (id === 'pressure') return openTaskManager();
  const m = /^(?:alert|auto):(\d+)/.exec(id);
  const tab = m && await chrome.tabs.get(Number(m[1])).catch(() => null);
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  }
});

