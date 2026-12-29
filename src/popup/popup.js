import { getSettings, saveSettings, hostOf, ruleFor, setSiteRule, clearSiteRules } from '../lib/settings.js';
import { hibernateEligible, hibernateActive, hibernateTabs, lastSamples, systemStats, openTaskManager, updateBadge, protection, isOwnPage } from '../lib/engine.js';
import { getStats } from '../lib/log.js';
import { mb, pct, el, minutesLabel, toast, working, hibernateSummary } from '../lib/format.js';

// Loading order, fastest first, so the popup never waits on the slow parts:
//   0. snapshot.js has already painted the last known numbers and loaded this module
//      after the load event, so nothing here delays the popup appearing.
//   1. settings + the current tab: status chip and quick actions become usable.
//   2. the full tab list (large with many tabs): counts, heaviest tabs, main button.
//   3. system CPU, which needs two readings 400 ms apart.
// Each step saves its part of the snapshot for the next time the popup opens.

const $ = id => document.getElementById(id);
const CIRC = 2 * Math.PI * 50;
const SNAP = 'hushtab:popup';
let settings, current, windowTabCount = 0; // tab count is known after step 2
const snap = (() => { try { return JSON.parse(localStorage.getItem(SNAP)) || {}; } catch { return {}; } })();
const saveSnap = patch => { Object.assign(snap, patch); try { localStorage.setItem(SNAP, JSON.stringify(snap)); } catch {} };

const level = (v, warn, bad) => v >= bad ? 'bad' : v >= warn ? 'warn' : '';
const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

// ---------------------------------------------------------------- step 1
async function renderQuick() {
  [settings, [current]] = await Promise.all([
    getSettings(),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);

  const paused = Date.now() < settings.pausedUntil;
  const status = {
    cls: 'status' + (paused ? ' paused' : ''),
    text: paused
      ? 'Paused · ' + new Date(settings.pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : 'Auto after ' + minutesLabel(settings.idleMinutes),
  };
  $('status').className = status.cls;
  $('status').querySelector('span').textContent = status.text;
  $('status').title = paused ? 'Automatic hibernation is paused' : 'Tabs unused for this long are hibernated automatically';
  $('pause').classList.toggle('on', paused);
  $('pause').querySelector('span').textContent = paused ? 'Resume' : 'Pause 1h';
  $('pauseIcon').setAttribute('d', paused ? 'M7 4l13 8-13 8z' : 'M9 5v14 M15 5v14');
  $('pause').title = paused ? 'Resume automatic hibernation' : 'Pause automatic hibernation for 1 hour';

  const host = hostOf(current?.url || '');
  const rule = host && ruleFor(current.url, settings.siteRules);
  const never = rule && rule.action === 'never';
  $('rule').classList.toggle('on', !!never);
  $('rule').querySelector('span').textContent = never ? 'Site kept' : 'Keep site';
  $('rule').title = host ? (never ? `Allow hibernating ${host} again` : `Never hibernate ${host}`) : 'Not available on this page';
  $('rule').disabled = !host;
  $('hibThis').disabled = !current || current.discarded || windowTabCount === 1;
  $('hibThis').title = 'Hibernate the tab you are viewing and switch to the previous one';

  const stats = await getStats();
  const freed = stats.todayCount ? '≈' + mb(stats.todaySavedMB) : '—';
  $('freed').textContent = freed;
  $('freed').title = `${stats.todayCount} tab${stats.todayCount === 1 ? '' : 's'} hibernated today`;
  saveSnap({ status, freed });
}

// ---------------------------------------------------------------- step 2
async function renderTabs() {
  const [all, samples] = await Promise.all([chrome.tabs.query({}), lastSamples()]);
  const tabs = all.filter(t => !isOwnPage(t)); // HushTab's own pages aren't "your" tabs
  windowTabCount = current ? all.filter(t => t.windowId === current.windowId).length : 0;
  $('hibThis').disabled = !current || current.discarded || windowTabCount < 2;

  const hibernated = tabs.filter(t => t.discarded).length;
  const share = tabs.length ? hibernated / tabs.length : 0;
  const arc = `${Math.max(share * CIRC, share ? 6 : 0)} ${CIRC}`;
  $('hib').textContent = hibernated;
  $('tabs').textContent = tabs.length;
  $('loaded').textContent = tabs.length - hibernated;
  $('arc').setAttribute('stroke-dasharray', arc);

  // primary action shows what it will do
  const eligible = tabs.filter(t => !protection(t, settings)).length;
  const hibAll = eligible ? `Hibernate ${eligible} background tab${eligible === 1 ? '' : 's'}` : 'All background tabs are resting';
  $('hibAll').textContent = hibAll;
  $('hibAll').disabled = !eligible;

  // heaviest tabs: click to open, 💤 to hibernate
  const byId = new Map(tabs.map(t => [t.id, t]));
  const top = Object.entries(samples)
    .filter(([id, s]) => s.heapMB != null && byId.has(+id) && !byId.get(+id).discarded)
    .sort((a, b) => b[1].heapMB - a[1].heapMB).slice(0, 3)
    .map(([id, s]) => {
      const t = byId.get(+id);
      return { t, heapMB: s.heapMB, cls: level(s.heapMB, settings.memoryAlertMB / 2, settings.memoryAlertMB) };
    });
  const max = top.length ? top[0].heapMB : 1;
  const width = r => Math.max(4, (r.heapMB / max) * 100);
  $('top').replaceChildren(...(top.length ? top.map(r => {
    const { t } = r;
    const z = el('button', { class: 'z', text: '💤', title: t.active ? 'This is the tab you are viewing' : 'Hibernate this tab', disabled: t.active,
      onclick: e => { e.stopPropagation(); hibernate(e.currentTarget, '', () => hibernateTabs([[t, 'manual']], settings, { respectForms: false })); } });
    return el('li', { class: 'row', title: t.url, onclick: async () => { await chrome.tabs.update(t.id, { active: true }); await chrome.windows.update(t.windowId, { focused: true }); window.close(); } },
      el('img', { loading: 'lazy', alt: '', src: t.favIconUrl || '../../icons/icon16.png' }), // lazy before src
      el('span', { class: 't' }, el('span', { class: 'name', text: t.title || t.url }),
        el('span', { class: 'mini' }, el('i', { class: r.cls, style: `width:${width(r)}%` }))),
      el('span', { class: 'v ' + r.cls, text: mb(r.heapMB) }),
      z);
  }) : [el('li', { class: 'empty', text: 'No measurements yet. Open Tasks to measure your tabs.' })]));

  updateBadge(settings, tabs, samples);
  saveSnap({
    hib: hibernated, tabs: tabs.length, loaded: tabs.length - hibernated, arc, hibAll,
    // data: favicons can be large, so only short favicon URLs are kept
    top: top.map(r => ({ name: r.t.title || r.t.url, v: mb(r.heapMB), cls: r.cls, w: width(r),
      fav: r.t.favIconUrl && r.t.favIconUrl.length < 300 ? r.t.favIconUrl : null })),
  });
}

// ---------------------------------------------------------------- step 3
async function renderSystem() {
  const sys = await systemStats();
  const memPct = (sys.memUsedMB / sys.memTotalMB) * 100;
  const mem = { text: `${pct(memPct)} of ${mb(sys.memTotalMB)}`, w: memPct, cls: level(memPct, settings.pressurePercent - 10, settings.pressurePercent) };
  const cpu = { text: pct(sys.cpu), w: Math.min(100, sys.cpu), cls: level(sys.cpu, 50, 85) };
  for (const [k, m] of [['mem', mem], ['cpu', cpu]]) {
    $(k + 'v').textContent = m.text;
    $(k + 'b').style.width = m.w + '%';
    $(k + 'b').className = m.cls;
  }
  saveSnap({ mem, cpu });
}

async function refresh() {
  await renderQuick();
  await nextFrame(); // let the browser show the popup before the big tab query
  await renderTabs();
}

async function busy(btn, fn) {
  btn.disabled = true;
  try { await fn(); } finally { btn.disabled = false; await refresh(); }
}

// Runs a hibernation with a spinner on the button, then says what happened.
async function hibernate(btn, label, fn) {
  try {
    const res = await working(btn, label, fn);
    const { text, kind } = hibernateSummary(res);
    toast(text, kind);
  } catch (e) {
    toast('Hibernation failed: ' + (e?.message || e), 'err');
  }
  await refresh();
}

const progress = set => (i, n) => { if (n > 1 && i < n) set(`Hibernating ${i + 1} of ${n}…`); };
$('hibAll').onclick = e => hibernate(e.currentTarget, 'Hibernating…',
  set => hibernateEligible(settings, { force: true, onProgress: progress(set) }));
$('hibThis').onclick = e => hibernate(e.currentTarget, null, () => hibernateActive(current, settings));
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

// Timing of this open, shown under Settings → Data & about to tell a slow browser
// apart from a slow popup.
const ready = refresh().then(() => {
  const nav = performance.getEntriesByType('navigation')[0] || {};
  const T = window.__hushtabT || { css: {} };
  const r = Math.round;
  try {
    localStorage.setItem('hushtab:popupTiming', JSON.stringify({
      at: Date.now(), shownMs: r(nav.loadEventEnd || 0), liveMs: r(performance.now()),
      steps: {
        page: r(nav.responseEnd || 0),            // popup.html received
        script: r(T.script || 0),                  // snapshot.js received and started
        uiCss: r(T.css['ui.css'] || 0),            // stylesheets loaded
        popupCss: r(T.css['popup.css'] || 0),
        read: r(T.read || 0),                      // reading the saved numbers
        parsed: r(nav.domContentLoadedEventEnd || 0),
      },
    }));
  } catch {}
});
ready.then(() => nextFrame()).then(() => renderSystem());
