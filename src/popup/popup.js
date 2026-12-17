import { getSettings, saveSettings, hostOf, matchesHost, toggleHost } from '../lib/settings.js';
import { hibernateEligible, hibernateActive, freedEstimate, lastSamples, systemStats, openTaskManager } from '../lib/engine.js';
import { mb, pct, el } from '../lib/format.js';

const $ = id => document.getElementById(id);
let settings, current;

async function render() {
  settings = await getSettings();
  const tabs = await chrome.tabs.query({});
  [current] = await chrome.tabs.query({ active: true, currentWindow: true });

  const paused = Date.now() < settings.pausedUntil;
  $('status').textContent = paused
    ? 'Paused until ' + new Date(settings.pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : `Auto after ${settings.idleMinutes >= 60 ? settings.idleMinutes / 60 + 'h' : settings.idleMinutes + 'm'}`;
  $('pause').textContent = paused ? 'Resume' : 'Pause for 1 hour';

  const discarded = tabs.filter(t => t.discarded).length;
  $('tabs').textContent = tabs.length;
  $('hib').textContent = discarded;
  const freed = await freedEstimate(tabs);
  $('freed').textContent = freed.known ? '≈' + mb(freed.mb) : '—';
  const { stats = { total: 0 } } = await chrome.storage.local.get('stats');
  $('lifetime').textContent = stats.total;

  const host = hostOf(current?.url || '');
  const allowed = host && matchesHost(current.url, settings.whitelist);
  $('allow').textContent = allowed ? 'Allow hibernating this site' : 'Never hibernate this site';
  $('allow').disabled = !host;
  $('hibThis').disabled = !current || current.discarded || tabs.filter(t => t.windowId === current.windowId).length < 2;

  const samples = await lastSamples();
  const byId = new Map(tabs.map(t => [t.id, t]));
  const top = Object.entries(samples)
    .filter(([id, s]) => s.heapMB != null && byId.has(+id) && !byId.get(+id).discarded)
    .sort((a, b) => b[1].heapMB - a[1].heapMB).slice(0, 5);
  $('top').replaceChildren(...(top.length ? top.map(([id, s]) => {
    const t = byId.get(+id);
    const cls = s.heapMB >= settings.memoryAlertMB ? 'bad' : s.heapMB >= settings.memoryAlertMB / 2 ? 'warn' : '';
    return el('li', {},
      el('img', { src: t.favIconUrl || '../../icons/icon16.png', alt: '' }),
      el('span', { class: 't', title: t.title, text: t.title || t.url }),
      el('span', { class: 'num ' + cls, text: mb(s.heapMB) }));
  }) : [el('li', { class: 'muted', text: 'No measurements yet. Open the task manager to measure tabs.' })]));

  systemStats().then(sys => {
    $('sysmem').textContent = pct((sys.memUsedMB / sys.memTotalMB) * 100);
    $('sysmemsub').textContent = `of ${mb(sys.memTotalMB)} RAM`;
    $('syscpu').textContent = pct(sys.cpu);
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
$('hibThis').onclick = e => busy(e.target, () => hibernateActive(current));
$('allow').onclick = e => busy(e.target, () => {
  const h = hostOf(current.url);
  return toggleHost('whitelist', h, !matchesHost(current.url, settings.whitelist));
});
$('pause').onclick = e => busy(e.target, () =>
  saveSettings({ pausedUntil: Date.now() < settings.pausedUntil ? 0 : Date.now() + 3600000 }));
$('tm').onclick = () => openTaskManager().then(() => window.close());
$('opts').onclick = () => chrome.runtime.openOptionsPage();

render();
