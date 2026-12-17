import { getSettings, saveSettings, hostOf, ruleFor, setSiteRule, clearSiteRules } from '../lib/settings.js';
import { hibernateEligible, hibernateActive, freedEstimate, lastSamples, systemStats, openTaskManager, updateBadge } from '../lib/engine.js';
import { getStats } from '../lib/log.js';
import { mb, pct, el, minutesLabel } from '../lib/format.js';

const $ = id => document.getElementById(id);
let settings, current;

const level = (v, warn, bad) => v >= bad ? 'bad' : v >= warn ? 'warn' : '';

async function render() {
  settings = await getSettings();
  const tabs = await chrome.tabs.query({});
  [current] = await chrome.tabs.query({ active: true, currentWindow: true });

  const paused = Date.now() < settings.pausedUntil;
  const st = $('status');
  st.textContent = paused
    ? 'Paused until ' + new Date(settings.pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : 'Auto after ' + minutesLabel(settings.idleMinutes);
  st.className = 'chip ' + (paused ? 'warn' : 'accent');
  $('pause').textContent = paused ? 'Resume' : 'Pause for 1 hour';

  $('tabs').textContent = tabs.length;
  $('hib').textContent = tabs.filter(t => t.discarded).length;
  const freed = await freedEstimate(tabs);
  $('freed').textContent = freed.known ? mb(freed.mb) : '—';
  const stats = await getStats();
  $('today').textContent = `Today: ${stats.todayCount} tab${stats.todayCount === 1 ? '' : 's'} hibernated, ≈${mb(stats.todaySavedMB)} freed.`;

  const host = hostOf(current?.url || '');
  const rule = host && ruleFor(current.url, settings.siteRules);
  const never = rule && rule.action === 'never';
  $('rule').textContent = never ? 'Allow hibernating this site' : 'Never hibernate this site';
  $('rule').disabled = !host;
  $('hibThis').disabled = !current || current.discarded || tabs.filter(t => t.windowId === current.windowId).length < 2;

  const samples = await lastSamples();
  const byId = new Map(tabs.map(t => [t.id, t]));
  const top = Object.entries(samples)
    .filter(([id, s]) => s.heapMB != null && byId.has(+id) && !byId.get(+id).discarded)
    .sort((a, b) => b[1].heapMB - a[1].heapMB).slice(0, 5);
  $('top').replaceChildren(...(top.length ? top.map(([id, s]) => {
    const t = byId.get(+id);
    return el('li', {},
      el('img', { src: t.favIconUrl || '../../icons/icon16.png', alt: '' }),
      el('span', { class: 't', title: t.title, text: t.title || t.url }),
      el('span', { class: 'num ' + level(s.heapMB, settings.memoryAlertMB / 2, settings.memoryAlertMB), text: mb(s.heapMB) }));
  }) : [el('li', { class: 'empty', text: 'No measurements yet. Open the task manager to measure tabs.' })]));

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

$('hibAll').onclick = e => busy(e.target, async () => {
  const n = await hibernateEligible(settings, { force: true });
  e.target.textContent = n ? `Hibernated ${n} tab${n > 1 ? 's' : ''}` : 'Nothing to hibernate';
  setTimeout(() => { e.target.textContent = 'Hibernate background tabs'; }, 2000);
});
$('hibThis').onclick = e => busy(e.target, () => hibernateActive(current, settings));
$('rule').onclick = e => busy(e.target, () => {
  const h = hostOf(current.url);
  const r = ruleFor(current.url, settings.siteRules);
  return r && r.action === 'never' ? clearSiteRules(h) : setSiteRule(h, { action: 'never' });
});
$('pause').onclick = e => busy(e.target, () =>
  saveSettings({ pausedUntil: Date.now() < settings.pausedUntil ? 0 : Date.now() + 3600000 }));
$('tm').onclick = () => openTaskManager().then(() => window.close());
$('opts').onclick = () => chrome.runtime.openOptionsPage();
$('ver').textContent = 'v' + chrome.runtime.getManifest().version;

render();
