import { getSettings, hostOf, ruleFor, setSiteRule, clearSiteRules, setMuted, matchesHost } from '../lib/settings.js';
import { sampleTabs, protection, idleMs, hibernateMany, hibernateEligible, systemStats, isOwnPage, updateBadge } from '../lib/engine.js';
import { getStats, getLog } from '../lib/log.js';
import { mb, pct, cpuText, duration, el } from '../lib/format.js';

const $ = id => document.getElementById(id);
const REFRESH_MS = 3000, HISTORY = 40;
let view = 'tabs', sort = { tabs: ['heap', false], sites: ['heap', false] };
let timer = null, running = false;
let settings, tabs = [], samples = {};
const history = new Map();      // tabId -> { mem: [], cpu: [] }
const selected = new Set();

// ---------------------------------------------------------------- data

const sansHash = u => (u || '').split('#')[0];
function duplicates() {
  const groups = new Map();
  for (const t of tabs) if (/^https?:/.test(t.url || '')) groups.set(sansHash(t.url), [...(groups.get(sansHash(t.url)) || []), t]);
  const extra = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    // keep the active/pinned/most recent one
    const keep = [...g].sort((a, b) => (b.active - a.active) || (b.pinned - a.pinned) || ((b.lastAccessed || 0) - (a.lastAccessed || 0)))[0];
    extra.push(...g.filter(t => t !== keep));
  }
  return extra;
}

function remember(id, s) {
  const h = history.get(id) || { mem: [], cpu: [] };
  h.mem.push(s?.heapMB ?? null); h.cpu.push(s?.cpu ?? null);
  if (h.mem.length > HISTORY) { h.mem.shift(); h.cpu.shift(); }
  history.set(id, h);
}

async function refresh() {
  if (running) return;
  running = true;
  try {
    settings = await getSettings();
    tabs = (await chrome.tabs.query({})).filter(t => !isOwnPage(t));
    samples = await sampleTabs(tabs, 'tm');
    const live = new Set(tabs.map(t => t.id));
    for (const id of history.keys()) if (!live.has(id)) history.delete(id);
    for (const id of selected) if (!live.has(id)) selected.delete(id);
    for (const t of tabs) if (!t.discarded) remember(t.id, samples[t.id]);
    updateBadge(settings, tabs, samples);
    await render();
    kpis();
  } finally { running = false; }
}

async function kpis() {
  const loaded = tabs.filter(t => !t.discarded);
  $('count').textContent = tabs.length;
  $('countsub').textContent = `${loaded.length} loaded · ${tabs.length - loaded.length} hibernated`;
  $('heap').textContent = mb(loaded.reduce((a, t) => a + (samples[t.id]?.heapMB || 0), 0));
  const st = await getStats();
  $('freed').textContent = '≈' + mb(st.todaySavedMB);
  $('freedsub').textContent = `${st.todayCount} tabs today · ${st.total} total`;
  const sys = await systemStats();
  const memPct = sys.memUsedMB / sys.memTotalMB * 100;
  $('cpu').textContent = pct(sys.cpu);
  $('mem').textContent = `${mb(sys.memUsedMB)} / ${mb(sys.memTotalMB)}`;
  $('cpub').style.width = Math.min(100, sys.cpu) + '%'; $('cpub').className = level(sys.cpu, 50, 85);
  $('memb').style.width = memPct + '%'; $('memb').className = level(memPct, settings.pressurePercent - 10, settings.pressurePercent);
}

// ---------------------------------------------------------------- helpers

const level = (v, warn, bad) => v == null ? '' : v >= bad ? 'bad' : v >= warn ? 'warn' : '';
const memLevel = v => level(v, settings.memoryAlertMB / 2, settings.memoryAlertMB);
const cpuLevel = v => level(v, settings.cpuAlertPercent / 2, settings.cpuAlertPercent);

function spark(values) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 56 18'); svg.setAttribute('aria-hidden', 'true');
  const pts = values.map((v, i) => [i, v]).filter(([, v]) => v != null);
  if (pts.length > 1) {
    const max = Math.max(...pts.map(p => p[1]), 1e-6), min = Math.min(...pts.map(p => p[1]), 0);
    const x = i => (i / (HISTORY - 1)) * 56 + (56 - (values.length - 1) / (HISTORY - 1) * 56);
    const y = v => 16 - ((v - min) / (max - min || 1)) * 14;
    const pl = document.createElementNS(svg.namespaceURI, 'polyline');
    pl.setAttribute('points', pts.map(([i, v]) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' '));
    svg.append(pl);
  }
  return svg;
}

const metric = (text, cls, values) => el('span', { class: 'metric ' + cls }, values ? spark(values) : null, el('b', { class: 'num', text }));

function headers(cols, key) {
  const [k, asc] = sort[key];
  return el('thead', {}, el('tr', {}, ...cols.map(c => {
    if (!c.k) return el('th', { class: 'nosort ' + (c.cls || '') }, c.node || c.label || '');
    return el('th', { class: [c.cls, k === c.k && 'sorted', k === c.k && asc && 'asc'].filter(Boolean).join(' '),
      onclick: () => { sort[key] = [c.k, k === c.k ? !asc : c.defAsc ?? false]; render(); } }, c.label);
  })));
}

const sorter = (key, value) => (a, b) => {
  const [k, asc] = sort[key];
  const x = value(a, k), y = value(b, k);
  return (x < y ? -1 : x > y ? 1 : 0) * (asc ? 1 : -1);
};

const query = () => $('filter').value.trim().toLowerCase();
const matches = t => { const q = query(); return !q || (t.title || '').toLowerCase().includes(q) || (t.url || '').toLowerCase().includes(q); };

async function act(fn) { await fn(); await refresh(); }
async function focus(t) {
  await chrome.tabs.update(t.id, { active: true });
  await chrome.windows.update(t.windowId, { focused: true });
}
const hibernateTabs = list => hibernateMany(list.filter(t => !t.discarded && !t.active).map(t => [t, 'manual']), settings, { respectForms: false });

// ---------------------------------------------------------------- views

function stateOf(t) {
  if (t.discarded) return ['Hibernated', ''];
  if (t.active) return ['Active', 'good'];
  const why = protection(t, settings);
  if (why) return ['Protected', 'accent', why];
  return ['Idle', ''];
}

function renderTabs() {
  const dupes = new Set(duplicates().map(t => t.id));
  const value = (t, k) => {
    const s = samples[t.id] || {};
    switch (k) {
      case 'title': return (t.title || t.url || '').toLowerCase();
      case 'state': return stateOf(t)[0];
      case 'idle': return t.active ? 0 : idleMs(t);
      case 'heap': return s.heapMB ?? -1;
      case 'cpu': return s.cpu ?? -1;
      case 'storage': return s.storageMB ?? -1;
    }
  };
  const list = tabs.filter(matches).sort(sorter('tabs', value));
  const all = el('input', { type: 'checkbox', 'aria-label': 'Select all' });
  all.checked = list.length > 0 && list.every(t => selected.has(t.id));
  all.addEventListener('change', () => { list.forEach(t => all.checked ? selected.add(t.id) : selected.delete(t.id)); render(); });

  if (!list.length) return el('div', { class: 'empty-state', text: query() ? 'No tabs match the filter.' : 'No tabs.' });
  return el('table', {},
    headers([
      { node: all, cls: 'cb' },
      { k: 'title', label: 'Tab', defAsc: true }, { k: 'state', label: 'State', defAsc: true }, { k: 'idle', label: 'Idle', cls: 'r' },
      { k: 'heap', label: 'JS memory', cls: 'r' }, { k: 'cpu', label: 'CPU (est.)', cls: 'r' }, { k: 'storage', label: 'Site storage', cls: 'r' },
      { label: '' },
    ], 'tabs'),
    el('tbody', {}, list.map(t => {
      const s = samples[t.id] || {};
      const h = t.discarded ? null : history.get(t.id);
      const [state, tone, why] = stateOf(t);
      const cb = el('input', { type: 'checkbox', 'aria-label': 'Select tab' });
      cb.checked = selected.has(t.id);
      cb.addEventListener('change', () => { cb.checked ? selected.add(t.id) : selected.delete(t.id); render(); });
      return el('tr', { class: [t.discarded && 'discarded', selected.has(t.id) && 'sel'].filter(Boolean).join(' ') },
        el('td', { class: 'cb' }, cb),
        el('td', { class: 'tab' },
          el('div', { class: 'row1' },
            el('img', { src: t.favIconUrl || '../../icons/icon16.png', alt: '' }),
            el('span', { class: 'title', title: t.title, text: t.title || t.url, onclick: () => focus(t) })),
          el('div', { class: 'host' }, hostOf(t.url) || t.url,
            dupes.has(t.id) ? el('span', { class: 'chip warn', text: 'duplicate' }) : null,
            t.pinned ? el('span', { class: 'chip', text: 'pinned' }) : null,
            t.audible ? el('span', { class: 'chip', text: 'audio' }) : null,
            s.dirty ? el('span', { class: 'chip', text: 'unsaved input' }) : null)),
        el('td', { title: why || '' }, el('span', { class: 'chip ' + tone, text: state })),
        el('td', { class: 'r num', text: t.active ? '—' : duration(idleMs(t)) }),
        el('td', { class: 'r' }, metric(mb(s.heapMB), memLevel(s.heapMB), h?.mem)),
        el('td', { class: 'r', title: s.cpuMode === 'sample' ? 'Background tab: quick sample of how busy the page is right now' : '' }, metric(cpuText(s), cpuLevel(s.cpu), h?.cpu)),
        el('td', { class: 'r num', text: mb(s.storageMB) }),
        el('td', { class: 'act' },
          t.discarded
            ? el('button', { class: 'sm', text: 'Wake', onclick: () => act(() => chrome.tabs.reload(t.id)) })
            : el('button', { class: 'sm', text: 'Hibernate', disabled: t.active, title: t.active ? 'This is the active tab' : '', onclick: () => act(() => hibernateTabs([t])) }),
          el('button', { class: 'sm ghost danger', text: 'Close', onclick: () => act(() => chrome.tabs.remove(t.id)) })));
    })));
}

function renderSites() {
  const sites = new Map();
  for (const t of tabs.filter(matches)) {
    const host = hostOf(t.url) || '(other)';
    const s = samples[t.id] || {};
    const e = sites.get(host) || { host, tabs: [], loaded: 0, heap: 0, cpu: null, storage: null, url: t.url };
    e.tabs.push(t);
    if (!t.discarded) e.loaded++;
    e.heap += s.heapMB || 0;
    if (s.cpu != null) e.cpu = Math.max(e.cpu ?? 0, s.cpu);
    if (s.storageMB != null) e.storage = Math.max(e.storage ?? 0, s.storageMB); // storage is per site, shared by its tabs
    sites.set(host, e);
  }
  const value = (e, k) => ({ host: e.host, count: e.tabs.length, heap: e.heap, cpu: e.cpu ?? -1, storage: e.storage ?? -1 })[k];
  const list = [...sites.values()].sort(sorter('sites', value));
  if (!list.length) return el('div', { class: 'empty-state', text: 'No sites.' });
  return el('table', {},
    headers([
      { k: 'host', label: 'Site', defAsc: true }, { k: 'count', label: 'Tabs', cls: 'r' }, { k: 'heap', label: 'JS memory', cls: 'r' },
      { k: 'cpu', label: 'Max CPU', cls: 'r' }, { k: 'storage', label: 'Site storage', cls: 'r' }, { label: 'Rules' }, { label: '' },
    ], 'sites'),
    el('tbody', {}, list.map(e => {
      const real = e.host !== '(other)';
      const rule = real ? ruleFor(e.url, settings.siteRules) : null;
      const muted = real && matchesHost(e.url, settings.alertMuted);
      const never = rule?.action === 'never';
      return el('tr', {},
        el('td', { class: 'tab' }, el('div', { class: 'row1' },
          el('img', { src: e.tabs.find(t => t.favIconUrl)?.favIconUrl || '../../icons/icon16.png', alt: '' }),
          el('span', { class: 'title', text: e.host }))),
        el('td', { class: 'r num', text: `${e.loaded} / ${e.tabs.length}` }),
        el('td', { class: 'r' }, metric(mb(e.heap), memLevel(e.heap))),
        el('td', { class: 'r' }, metric(pct(e.cpu), cpuLevel(e.cpu))),
        el('td', { class: 'r num', text: mb(e.storage) }),
        el('td', {},
          never ? el('span', { class: 'chip accent', text: 'never hibernate' }) : rule ? el('span', { class: 'chip accent', text: `after ${rule.minutes} min` }) : null,
          muted ? el('span', { class: 'chip', text: 'alerts muted' }) : null),
        el('td', { class: 'act' },
          real ? el('button', { class: 'sm ghost', text: never ? 'Allow hibernating' : 'Never hibernate',
            onclick: () => act(() => never ? clearSiteRules(e.host) : setSiteRule(e.host, { action: 'never' })) }) : null,
          real ? el('button', { class: 'sm ghost', text: muted ? 'Unmute alerts' : 'Mute alerts', onclick: () => act(() => setMuted(e.host, !muted)) }) : null,
          el('button', { class: 'sm', text: 'Hibernate all', disabled: !e.tabs.some(t => !t.discarded && !t.active), onclick: () => act(() => hibernateTabs(e.tabs)) })));
    })));
}

async function renderActivity() {
  const log = (await getLog()).filter(e => { const q = query(); return !q || (e.title || '').toLowerCase().includes(q) || (e.host || '').includes(q); });
  if (!log.length) return el('div', { class: 'empty-state', text: 'Nothing yet. Hibernations and alerts will show up here.' });
  const fmt = t => {
    const d = new Date(t), today = new Date().toDateString() === d.toDateString();
    return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  };
  return el('ul', { class: 'log' }, log.map(e => el('li', {},
    el('span', { class: 'when', text: fmt(e.t) }),
    el('span', { text: e.kind === 'alert' ? '⚠️' : '💤' }),
    el('span', { class: 'what' }, e.kind === 'alert' ? 'Alert: ' : 'Hibernated ', el('b', { text: e.title || e.host || 'tab' }),
      el('small', { text: `${e.host || ''} · ${e.reason}` })),
    el('span', { class: 'chip ' + (e.kind === 'alert' ? 'warn' : ''), text: e.heapMB != null ? mb(e.heapMB) : '—' }))));
}

async function render() {
  document.querySelectorAll('#views button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
  const main = $('view'), scroll = main.scrollTop;
  main.replaceChildren(view === 'tabs' ? renderTabs() : view === 'sites' ? renderSites() : await renderActivity());
  main.scrollTop = scroll;

  const sel = tabs.filter(t => selected.has(t.id));
  const show = view === 'tabs' && sel.length > 0;
  $('selinfo').textContent = show ? `${sel.length} selected` : '';
  $('selHib').hidden = !show; $('selClose').hidden = !show;
  const d = duplicates();
  $('dupes').hidden = !d.length;
  $('dupes').textContent = `Close ${d.length} duplicate${d.length === 1 ? '' : 's'}`;
}

// ---------------------------------------------------------------- wiring

$('views').addEventListener('click', e => { const v = e.target.dataset?.view; if (v) { view = v; render(); } });
$('filter').addEventListener('input', () => render());
$('selHib').addEventListener('click', () => act(() => hibernateTabs(tabs.filter(t => selected.has(t.id)))));
$('selClose').addEventListener('click', () => act(async () => {
  const ids = [...selected];
  if (ids.length > 3 && !confirm(`Close ${ids.length} tabs?`)) return;
  await chrome.tabs.remove(ids); selected.clear();
}));
$('dupes').addEventListener('click', () => act(() => chrome.tabs.remove(duplicates().map(t => t.id))));
$('hibAll').addEventListener('click', () => act(async () => hibernateEligible(await getSettings(), { force: true })));

function start() { if (!timer) { refresh(); timer = setInterval(refresh, REFRESH_MS); } }
function stop() { clearInterval(timer); timer = null; }
document.addEventListener('visibilitychange', () => document.hidden ? stop() : start());
start();
