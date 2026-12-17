import { getSettings, hostOf } from '../lib/settings.js';
import { sampleTabs, protection, idleMs, hibernate, hibernateEligible, systemStats } from '../lib/engine.js';
import { mb, pct, duration, el } from '../lib/format.js';

const $ = id => document.getElementById(id);
const REFRESH_MS = 3000;
let sortKey = 'heap', asc = false, timer = null, running = false;
let settings, tabs = [], samples = {};

const stateOf = t => t.discarded ? 'Hibernated' : t.active ? 'Active' : protection(t, settings) ? 'Protected' : 'Idle';
const value = (t, k) => {
  const s = samples[t.id] || {};
  switch (k) {
    case 'title': return (t.title || t.url || '').toLowerCase();
    case 'state': return stateOf(t);
    case 'idle': return t.active ? 0 : idleMs(t);
    case 'heap': return s.heapMB ?? -1;
    case 'cpu': return s.cpu ?? -1;
    case 'storage': return s.storageMB ?? -1;
  }
};

async function refresh() {
  if (running) return;
  running = true;
  try {
    settings = await getSettings();
    tabs = (await chrome.tabs.query({})).filter(t => !t.url?.startsWith(location.origin));
    samples = await sampleTabs(tabs, 'tm');
    render();
    systemStats().then(s => {
      $('cpu').textContent = pct(s.cpu);
      $('mem').textContent = `${mb(s.memUsedMB)} / ${mb(s.memTotalMB)}`;
    });
  } finally { running = false; }
}

function render() {
  const q = $('filter').value.trim().toLowerCase();
  const list = tabs
    .filter(t => !q || (t.title || '').toLowerCase().includes(q) || (t.url || '').toLowerCase().includes(q))
    .sort((a, b) => {
      const x = value(a, sortKey), y = value(b, sortKey);
      return (x < y ? -1 : x > y ? 1 : 0) * (asc ? 1 : -1);
    });

  $('count').textContent = tabs.length;
  $('hib').textContent = tabs.filter(t => t.discarded).length;
  document.querySelectorAll('th[data-k]').forEach(th => {
    th.classList.toggle('sorted', th.dataset.k === sortKey);
    th.classList.toggle('asc', th.dataset.k === sortKey && asc);
  });

  $('rows').replaceChildren(...list.map(t => {
    const s = samples[t.id] || {};
    const state = stateOf(t);
    const why = !t.discarded && !t.active ? protection(t, settings) : null;
    const memCls = s.heapMB >= settings.memoryAlertMB ? 'bad' : s.heapMB >= settings.memoryAlertMB / 2 ? 'warn' : '';
    const cpuCls = s.cpu >= settings.cpuAlertPercent ? 'bad' : s.cpu >= settings.cpuAlertPercent / 2 ? 'warn' : '';
    return el('tr', { class: t.discarded ? 'discarded' : '' },
      el('td', { class: 'tab' },
        el('div', { class: 'row1' },
          el('img', { src: t.favIconUrl || '../../icons/icon16.png', alt: '' }),
          el('span', { class: 'title', title: t.title, text: t.title || t.url, onclick: () => focus(t) })),
        el('div', { class: 'host', text: hostOf(t.url) || t.url })),
      el('td', { title: why || '' }, el('span', { class: 'pill', text: state }),
        s.dirty ? el('span', { class: 'muted', text: ' ✎', title: 'Has unsaved form input' }) : null),
      el('td', { class: 'r num', text: t.active ? '—' : duration(idleMs(t)) }),
      el('td', { class: 'r num ' + memCls, text: mb(s.heapMB) }),
      el('td', { class: 'r num ' + cpuCls, text: pct(s.cpu) }),
      el('td', { class: 'r num', text: mb(s.storageMB) }),
      el('td', { class: 'act' },
        t.discarded
          ? el('button', { text: 'Wake', onclick: () => act(() => chrome.tabs.reload(t.id)) })
          : el('button', { text: 'Hibernate', disabled: t.active, title: t.active ? 'Active tab' : '',
              onclick: () => act(() => hibernate(t, { heapMB: s.heapMB ?? null })) }),
        el('button', { text: 'Close', onclick: () => act(() => chrome.tabs.remove(t.id)) })));
  }));
}

async function act(fn) { await fn(); await refresh(); }
async function focus(t) {
  await chrome.tabs.update(t.id, { active: true });
  await chrome.windows.update(t.windowId, { focused: true });
}

function start() { if (!timer) { refresh(); timer = setInterval(refresh, REFRESH_MS); } }
function stop() { clearInterval(timer); timer = null; }

document.querySelectorAll('th[data-k]').forEach(th => th.addEventListener('click', () => {
  const k = th.dataset.k;
  if (k === sortKey) asc = !asc; else { sortKey = k; asc = k === 'title' || k === 'state'; }
  render();
}));
$('filter').addEventListener('input', render);
$('hibAll').addEventListener('click', () => act(async () => hibernateEligible(await getSettings(), { force: true })));
document.addEventListener('visibilitychange', () => document.hidden ? stop() : start());
start();
