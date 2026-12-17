import { getSettings, saveSettings, hostOf, ruleFor, setSiteRule, clearSiteRules } from '../lib/settings.js';
import { hibernateEligible, hibernateActive, hibernateMany, lastSamples, systemStats, openTaskManager, updateBadge, protection, isOwnPage } from '../lib/engine.js';
import { getStats } from '../lib/log.js';
import { mb, pct, el, minutesLabel } from '../lib/format.js';

const $ = id => document.getElementById(id);
const CIRC = 2 * Math.PI * 50;
let settings, current;

const level = (v, warn, bad) => v >= bad ? 'bad' : v >= warn ? 'warn' : '';

async function render() {
  settings = await getSettings();
  const all = await chrome.tabs.query({});
  const tabs = all.filter(t => !isOwnPage(t)); // HushTab's own pages aren't "your" tabs
  [current] = await chrome.tabs.query({ active: true, currentWindow: true });

  // status pill + pause button
  const paused = Date.now() < settings.pausedUntil;
  $('status').className = 'status' + (paused ? ' paused' : '');
  $('status').querySelector('span').textContent = paused
    ? 'Paused · ' + new Date(settings.pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : 'Auto after ' + minutesLabel(settings.idleMinutes);
  $('status').title = paused ? 'Automatic hibernation is paused' : 'Tabs unused for this long are hibernated automatically';
  $('pause').classList.toggle('on', paused);
  $('pause').querySelector('span').textContent = paused ? 'Resume' : 'Pause 1h';
  $('pauseIcon').setAttribute('d', paused ? 'M7 4l13 8-13 8z' : 'M9 5v14 M15 5v14');
  $('pause').title = paused ? 'Resume automatic hibernation' : 'Pause automatic hibernation for 1 hour';

  // summary
  const hibernated = tabs.filter(t => t.discarded).length;
  $('hib').textContent = hibernated;
  $('tabs').textContent = tabs.length;
  $('loaded').textContent = tabs.length - hibernated;
  const share = tabs.length ? hibernated / tabs.length : 0;
  $('arc').setAttribute('stroke-dasharray', `${Math.max(share * CIRC, share ? 6 : 0)} ${CIRC}`);
  const stats = await getStats();
  $('freed').textContent = stats.todayCount ? '≈' + mb(stats.todaySavedMB) : '—';
  $('freed').title = `${stats.todayCount} tab${stats.todayCount === 1 ? '' : 's'} hibernated today`;

  // primary action shows what it will do
  const eligible = tabs.filter(t => !protection(t, settings)).length;
  $('hibAll').textContent = eligible ? `Hibernate ${eligible} background tab${eligible === 1 ? '' : 's'}` : 'All background tabs are resting';
  $('hibAll').disabled = !eligible;

  // quick actions
  const host = hostOf(current?.url || '');
  const rule = host && ruleFor(current.url, settings.siteRules);
  const never = rule && rule.action === 'never';
  $('rule').classList.toggle('on', !!never);
  $('rule').querySelector('span').textContent = never ? 'Site kept' : 'Keep site';
  $('rule').title = host ? (never ? `Allow hibernating ${host} again` : `Never hibernate ${host}`) : 'Not available on this page';
  $('rule').disabled = !host;
  $('hibThis').disabled = !current || current.discarded || all.filter(t => t.windowId === current.windowId).length < 2;
  $('hibThis').title = 'Hibernate the tab you are viewing and switch to the previous one';

  // heaviest tabs: click to open, 💤 to hibernate
  const samples = await lastSamples();
  const byId = new Map(tabs.map(t => [t.id, t]));
  const top = Object.entries(samples)
    .filter(([id, s]) => s.heapMB != null && byId.has(+id) && !byId.get(+id).discarded)
    .sort((a, b) => b[1].heapMB - a[1].heapMB).slice(0, 3);
  const max = top.length ? top[0][1].heapMB : 1;
  $('top').replaceChildren(...(top.length ? top.map(([id, s]) => {
    const t = byId.get(+id);
    const cls = level(s.heapMB, settings.memoryAlertMB / 2, settings.memoryAlertMB);
    const z = el('button', { class: 'z', text: '💤', title: t.active ? 'This is the tab you are viewing' : 'Hibernate this tab', disabled: t.active,
      onclick: async e => { e.stopPropagation(); await hibernateMany([[t, 'manual']], settings, { respectForms: false }); render(); } });
    return el('li', { class: 'row', title: t.url, onclick: async () => { await chrome.tabs.update(t.id, { active: true }); await chrome.windows.update(t.windowId, { focused: true }); window.close(); } },
      el('img', { src: t.favIconUrl || '../../icons/icon16.png', alt: '' }),
      el('span', { class: 't' }, el('span', { class: 'name', text: t.title || t.url }),
        el('span', { class: 'mini' }, el('i', { class: cls, style: `width:${Math.max(4, (s.heapMB / max) * 100)}%` }))),
      el('span', { class: 'v ' + cls, text: mb(s.heapMB) }),
      z);
  }) : [el('li', { class: 'empty', text: 'No measurements yet. Open Tasks to measure your tabs.' })]));

  updateBadge(settings, tabs, samples);
  systemStats().then(sys => {
    const memPct = (sys.memUsedMB / sys.memTotalMB) * 100;
    $('memv').textContent = `${pct(memPct)} of ${mb(sys.memTotalMB)}`;
    $('memb').style.width = memPct + '%';
    $('memb').className = level(memPct, settings.pressurePercent - 10, settings.pressurePercent);
    $('cpuv').textContent = pct(sys.cpu);
    $('cpub').style.width = Math.min(100, sys.cpu) + '%';
    $('cpub').className = level(sys.cpu, 50, 85);
  });
}

async function busy(btn, fn) {
  btn.disabled = true;
  try { await fn(); } finally { btn.disabled = false; await render(); }
}

$('hibAll').onclick = e => busy(e.currentTarget, () => hibernateEligible(settings, { force: true }));
$('hibThis').onclick = e => busy(e.currentTarget, () => hibernateActive(current, settings));
$('rule').onclick = e => busy(e.currentTarget, () => {
  const h = hostOf(current.url);
  const r = ruleFor(current.url, settings.siteRules);
  return r && r.action === 'never' ? clearSiteRules(h) : setSiteRule(h, { action: 'never' });
});
$('pause').onclick = e => busy(e.currentTarget, () =>
  saveSettings({ pausedUntil: Date.now() < settings.pausedUntil ? 0 : Date.now() + 3600000 }));
$('tm').onclick = () => openTaskManager().then(() => window.close());
$('all').onclick = () => openTaskManager().then(() => window.close());
$('opts').onclick = () => chrome.runtime.openOptionsPage();

render();
