import { DEFAULTS, getSettings, saveSettings } from '../lib/settings.js';
import { getStats } from '../lib/log.js';
import { el, mb, minutesLabel } from '../lib/format.js';

const ICONS = {
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  spark: 'M13 2 3 14h9l-1 8 10-12h-9l1-8z',
  restore: 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9 M13.7 21a2 2 0 0 1-3.4 0',
  globe: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M2 12h20 M12 2a15 15 0 0 1 0 20 M12 2a15 15 0 0 0 0 20',
  info: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M12 16v-4 M12 8h.01',
};
const icon = name => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
  const p = document.createElementNS(svg.namespaceURI, 'path'); p.setAttribute('d', ICONS[name]); svg.append(p);
  return svg;
};

const SECTIONS = [
  { id: 'hibernation', icon: 'moon', title: 'Hibernation', desc: 'Unload tabs you are not using. They stay in the tab bar and reload when you click them.', items: [
    { key: 'idleMinutes', type: 'duration', label: 'Hibernate tabs after', hint: 'Time since you last looked at the tab.', presets: [30, 60, 240, 720, 1440, 4320, 10080] },
    { key: 'checkIntervalMinutes', type: 'seg', label: 'Check every', hint: 'How often HushTab wakes up. Longer is lighter.', options: [1, 2, 5, 10, 15, 30].map(v => [v, v + ' min']) },
    { key: 'skipPinned', type: 'toggle', label: 'Keep pinned tabs loaded' },
    { key: 'skipAudible', type: 'toggle', label: 'Keep tabs playing audio loaded' },
    { key: 'skipLocalhost', type: 'toggle', label: 'Keep local dev sites loaded', hint: 'localhost, 127.0.0.1, *.local and *.test' },
    { key: 'unsavedForms', type: 'seg', label: 'Tabs with unsaved input', hint: 'Text typed into a form that has not been submitted.', options: [['skip', 'Keep loaded'], ['save', 'Save draft & hibernate']] },
    { key: 'keepReady', type: 'toggle', label: 'Open the popup instantly', hint: 'Keeps HushTab\'s small background process running. Without it the browser stops HushTab after 30 seconds idle, and the popup has to start it again, which can take seconds with many tabs open.' },
  ] },
  { id: 'smart', icon: 'spark', title: 'Smart hibernation', desc: 'Free memory before the browser or system slows down.', items: [
    { key: 'pressureEnabled', type: 'toggle', label: 'Hibernate when system memory is low', hint: 'Unloads the least recently used tabs first, a few per check.' },
    { key: 'pressurePercent', type: 'range', label: 'System memory threshold', min: 60, max: 95, step: 1, fmt: v => v + '%', dep: 'pressureEnabled' },
    { key: 'pressureMinIdleMinutes', type: 'seg', label: 'Only tabs idle for at least', options: [5, 15, 30, 60].map(v => [v, minutesLabel(v)]), dep: 'pressureEnabled' },
    { key: 'pressureBatch', type: 'range', label: 'Tabs per check', min: 1, max: 10, step: 1, fmt: v => String(v), dep: 'pressureEnabled' },
    { key: 'maxLoadedTabs', type: 'range', label: 'Loaded tabs per window', hint: 'Hibernate the oldest tabs beyond this number.', min: 0, max: 60, step: 1, fmt: v => v ? String(v) : 'No limit' },
  ] },
  { id: 'restore', icon: 'restore', title: 'Restore', desc: 'Make waking a tab feel like it never left.', items: [
    { key: 'restoreState', type: 'toggle', label: 'Restore scroll position and form drafts', hint: 'Saved just before hibernating, applied once when the tab reloads. Passwords and card numbers are never saved.' },
    { key: 'markTitles', type: 'toggle', label: 'Mark hibernated tabs with 💤', hint: 'Adds 💤 to the tab title so you can spot hibernated tabs. Opera puts the original title back, so this has no effect there.' },
  ] },
  { id: 'alerts', icon: 'bell', title: 'Alerts', desc: 'Catch pages that use too much memory or CPU.', items: [
    { key: 'backgroundMonitoring', type: 'toggle', label: 'Measure tabs on each check', hint: 'Needed for alerts and automatic actions. Off = almost zero background cost.' },
    { key: 'alertsEnabled', type: 'toggle', label: 'Notify me about heavy tabs', dep: 'backgroundMonitoring' },
    { key: 'memoryAlertMB', type: 'range', label: 'Memory threshold', min: 256, max: 8192, step: 256, fmt: v => mb(v), dep: 'backgroundMonitoring' },
    { key: 'cpuAlertPercent', type: 'range', label: 'CPU threshold', min: 10, max: 100, step: 5, fmt: v => v + '%', dep: 'backgroundMonitoring' },
    { key: 'alertCooldownMinutes', type: 'seg', label: 'Repeat alerts for a tab after', options: [10, 30, 60, 180].map(v => [v, minutesLabel(v)]), dep: 'backgroundMonitoring' },
    { key: 'pressureAlerts', type: 'toggle', label: 'Notify me when system memory is low' },
    { key: 'autoHibernateMB', type: 'range', label: 'Hibernate background tabs above', hint: 'Acts without asking. Never touches the active tab or tabs playing audio.', min: 0, max: 8192, step: 256, fmt: v => v ? mb(v) : 'Off', dep: 'backgroundMonitoring' },
    { key: 'autoHibernateRunaway', type: 'toggle', label: 'Hibernate runaway background tabs', hint: 'Background tabs over the CPU threshold on two checks in a row.', dep: 'backgroundMonitoring' },
    { key: 'notifyAutoActions', type: 'toggle', label: 'Tell me when a tab is hibernated automatically', dep: 'backgroundMonitoring' },
    { key: 'badge', type: 'seg', label: 'Toolbar badge', options: [['alerts', 'Heavy tabs'], ['hibernated', 'Hibernated'], ['off', 'Off']] },
  ] },
  { id: 'sites', icon: 'globe', title: 'Sites', desc: 'Rules for specific sites. Subdomains are included; the most specific rule wins.', custom: renderSites },
  { id: 'data', icon: 'info', title: 'Data & about', custom: renderData },
];

const $ = id => document.getElementById(id);
let S;
const toast = (() => {
  let t;
  return msg => { const n = $('toast'); n.textContent = msg; n.classList.add('show'); clearTimeout(t); t = setTimeout(() => n.classList.remove('show'), 1400); };
})();

async function set(patch, quiet) {
  const prev = S;
  S = await saveSettings(patch);
  // settings the background script acts on right away
  if (['checkIntervalMinutes', 'keepReady'].some(k => k in patch && patch[k] !== prev[k])) chrome.runtime.sendMessage({ type: 'settings-changed' });
  refreshDeps();
  if (!quiet) toast('Saved');
}

// ---------------------------------------------------------------- controls

function toggle(item) {
  const input = el('input', { type: 'checkbox', role: 'switch', 'aria-label': item.label });
  input.checked = !!S[item.key];
  input.addEventListener('change', () => set({ [item.key]: input.checked }));
  return el('label', { class: 'switch' }, input, el('span'));
}

function seg(item) {
  const box = el('div', { class: 'seg', role: 'group', 'aria-label': item.label });
  const paint = () => box.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === String(S[item.key]))));
  for (const [v, label] of item.options) {
    box.append(el('button', { type: 'button', 'data-v': String(v), text: label, onclick: async () => { await set({ [item.key]: v }); paint(); } }));
  }
  paint();
  return box;
}

function range(item) {
  const out = el('span', { class: 'val' });
  const input = el('input', { type: 'range', min: item.min, max: item.max, step: item.step, 'aria-label': item.label });
  input.value = S[item.key];
  const show = () => {
    const v = Number(input.value);
    out.textContent = item.fmt(v);
    input.style.setProperty('--p', ((v - item.min) / (item.max - item.min)) * 100 + '%');
  };
  input.addEventListener('input', show);
  input.addEventListener('change', () => set({ [item.key]: Number(input.value) }));
  show();
  return el('div', { class: 'range' }, el('span', { class: 'lim', text: item.fmt(item.min) }), input, el('span', { class: 'lim', text: item.fmt(item.max) }), out);
}

function duration(item) {
  const wrap = el('div');
  const presets = el('div', { class: 'presets' });
  const num = el('input', { type: 'number', min: 1, step: 1, 'aria-label': 'Custom amount' });
  const unit = el('select', { 'aria-label': 'Custom unit' },
    el('option', { value: 1, text: 'minutes' }), el('option', { value: 60, text: 'hours' }), el('option', { value: 1440, text: 'days' }));
  const paint = () => {
    const v = S[item.key];
    presets.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.v) === v)));
    const u = v % 1440 === 0 ? 1440 : v % 60 === 0 ? 60 : 1;
    unit.value = u; num.value = v / u;
  };
  for (const v of item.presets) presets.append(el('button', { type: 'button', 'data-v': v, text: minutesLabel(v), onclick: async () => { await set({ [item.key]: v }); paint(); } }));
  const custom = async () => { await set({ [item.key]: Math.max(1, Math.round(Number(num.value) || 1)) * Number(unit.value) }); paint(); };
  num.addEventListener('change', custom); unit.addEventListener('change', custom);
  paint();
  wrap.append(presets, el('div', { class: 'custom' }, el('span', { class: 'muted', text: 'Custom' }), num, unit));
  return wrap;
}

const CONTROLS = { toggle, seg, range, duration };

function renderItem(item) {
  const ctl = CONTROLS[item.type](item);
  return el('div', { class: 'item', 'data-dep': item.dep || null },
    el('div', { class: 'text' }, el('div', { class: 'label', text: item.label }), item.hint ? el('div', { class: 'hint', text: item.hint }) : null),
    el('div', { class: 'ctl' }, ctl));
}

function refreshDeps() {
  document.querySelectorAll('.item[data-dep]').forEach(n => n.classList.toggle('disabled', !S[n.dataset.dep]));
}

// ---------------------------------------------------------------- sites

const cleanHost = v => v.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/:?#].*$/, '').replace(/^\*\./, '');
const validHost = h => /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(h);

function renderSites() {
  const card = el('div', { class: 'card' });
  const draw = () => {
    const rows = S.siteRules.map(r => {
      const mins = el('input', { type: 'number', min: 1, step: 1, value: r.minutes || 60, 'aria-label': 'Minutes', disabled: r.action !== 'after' });
      const act = el('select', { 'aria-label': 'Rule' }, el('option', { value: 'never', text: 'Never hibernate' }), el('option', { value: 'after', text: 'Hibernate after' }));
      act.value = r.action;
      const update = () => set({ siteRules: S.siteRules.map(x => x.host === r.host ? { host: r.host, action: act.value, minutes: Math.max(1, Number(mins.value) || 60) } : x) }).then(draw);
      act.addEventListener('change', update); mins.addEventListener('change', update);
      return el('tr', {},
        el('td', { class: 'host', text: r.host }),
        el('td', {}, act),
        el('td', {}, mins, el('span', { class: 'muted', text: ' min' })),
        el('td', {}, el('button', { class: 'ghost danger sm', text: 'Remove', onclick: () => set({ siteRules: S.siteRules.filter(x => x.host !== r.host) }).then(draw) })));
    });
    const host = el('input', { type: 'text', placeholder: 'example.com', 'aria-label': 'Site' });
    const act = el('select', { 'aria-label': 'Rule' }, el('option', { value: 'never', text: 'Never hibernate' }), el('option', { value: 'after', text: 'Hibernate after' }));
    const mins = el('input', { type: 'number', min: 1, value: 30, 'aria-label': 'Minutes', style: 'width:70px', disabled: true });
    act.addEventListener('change', () => { mins.disabled = act.value !== 'after'; });
    const add = async () => {
      const h = cleanHost(host.value);
      if (!validHost(h)) { toast('Enter a domain like example.com'); return; }
      const rule = { host: h, action: act.value, ...(act.value === 'after' ? { minutes: Math.max(1, Number(mins.value) || 30) } : {}) };
      await set({ siteRules: [...S.siteRules.filter(r => r.host !== h), rule].sort((a, b) => a.host.localeCompare(b.host)) });
      draw();
    };
    host.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });

    const muted = el('div', { class: 'chips' }, ...(S.alertMuted.length ? S.alertMuted.map(h => el('span', { class: 'chip' }, h,
      el('button', { 'aria-label': 'Unmute ' + h, text: '×', onclick: () => set({ alertMuted: S.alertMuted.filter(x => x !== h) }).then(draw) }))) : [el('span', { class: 'empty', text: 'No sites muted. Use the task manager or type one below.' })]));
    const mHost = el('input', { type: 'text', placeholder: 'example.com', 'aria-label': 'Site to mute' });
    const addMuted = async () => {
      const h = cleanHost(mHost.value);
      if (!validHost(h)) { toast('Enter a domain like example.com'); return; }
      await set({ alertMuted: [...new Set([...S.alertMuted, h])].sort() });
      draw();
    };
    mHost.addEventListener('keydown', e => { if (e.key === 'Enter') addMuted(); });

    card.replaceChildren(
      el('div', { class: 'item stack' },
        el('div', { class: 'text' }, el('div', { class: 'label', text: 'Hibernation rules' }), el('div', { class: 'hint', text: 'Override the idle time for a site, or never hibernate it.' })),
        rows.length ? el('table', { class: 'rules' }, el('thead', {}, el('tr', {}, el('th', { text: 'Site' }), el('th', { text: 'Rule' }), el('th', { text: 'Idle time' }), el('th'))), el('tbody', {}, rows))
          : el('div', { class: 'empty', text: 'No rules yet.' }),
        el('div', { class: 'add' }, host, act, mins, el('button', { class: 'primary', text: 'Add rule', onclick: add }))),
      el('div', { class: 'item stack' },
        el('div', { class: 'text' }, el('div', { class: 'label', text: 'Muted alerts' }), el('div', { class: 'hint', text: 'Never send heavy-tab alerts for these sites.' })),
        muted,
        el('div', { class: 'add' }, mHost, el('button', { text: 'Mute site', onclick: addMuted }))));
  };
  draw();
  return card;
}

// ---------------------------------------------------------------- data

function renderData() {
  const wrap = el('div', { class: 'card' });
  getStats().then(st => {
    const file = el('input', { type: 'file', accept: 'application/json', hidden: true });
    file.addEventListener('change', async () => {
      try {
        const data = JSON.parse(await file.files[0].text());
        const patch = Object.fromEntries(Object.entries(data).filter(([k, v]) => k in DEFAULTS && typeof v === typeof DEFAULTS[k]));
        await set(patch, true); toast('Settings imported'); render();
      } catch { toast('That file is not a HushTab settings file'); }
    });
    wrap.replaceChildren(
      el('div', { class: 'stats' },
        el('div', {}, el('b', { text: st.todayCount }), el('span', { text: 'hibernated today' })),
        el('div', {}, el('b', { text: '≈' + mb(st.todaySavedMB) }), el('span', { text: 'freed today' })),
        el('div', {}, el('b', { text: st.total }), el('span', { text: 'hibernated in total' })),
        el('div', {}, el('b', { text: '≈' + mb(st.savedMB) }), el('span', { text: 'freed in total' }))),
      el('div', { class: 'item' },
        el('div', { class: 'text' }, el('div', { class: 'label', text: 'Backup' }), el('div', { class: 'hint', text: 'Export your settings and site rules as a JSON file, or import them on another browser.' })),
        el('div', { class: 'ctl' },
          el('button', { text: 'Export', onclick: () => {
            const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' })), download: 'hushtab-settings.json' });
            a.click(); URL.revokeObjectURL(a.href);
          } }),
          el('button', { text: 'Import', onclick: () => file.click() }), file)),
      popupSpeed(),
      el('div', { class: 'item' },
        el('div', { class: 'text' }, el('div', { class: 'label', text: 'Reset' }), el('div', { class: 'hint', text: 'Restore every setting to its default. Site rules are cleared too.' })),
        el('div', { class: 'ctl' }, el('button', { class: 'danger', text: 'Reset to defaults', onclick: async () => {
          if (!confirm('Reset all HushTab settings to their defaults?')) return;
          await chrome.storage.local.set({ settings: { ...DEFAULTS } });
          S = await getSettings(); chrome.runtime.sendMessage({ type: 'settings-changed' }); toast('Settings reset'); render();
        } }))),
      el('div', { class: 'item' },
        el('div', { class: 'text' }, el('div', { class: 'label', text: 'HushTab ' + chrome.runtime.getManifest().version }),
          el('div', { class: 'hint', text: 'Everything stays in your browser. Nothing is sent anywhere.' })),
        el('div', { class: 'ctl' }, el('a', { class: 'btn', href: 'https://github.com/Jemshi101/HushTab', target: '_blank', rel: 'noopener', text: 'GitHub', style: 'text-decoration:none' }))));
  });
  return wrap;
}

// How long the popup took the last time it opened, measured from when the browser
// started loading it. Seconds to appear with small numbers here means the delay is in
// the browser, before HushTab's page starts.
function popupSpeed() {
  let t = null;
  try { t = JSON.parse(localStorage.getItem('hushtab:popupTiming')); } catch {}
  const text = t
    ? `Last opened ${new Date(t.at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}: on screen after ${t.shownMs} ms, live data after ${t.liveMs} ms.`
      + (t.steps ? ` Steps: page ${t.steps.page} ms, script ${t.steps.script} ms, ui.css ${t.steps.uiCss} ms, popup.css ${t.steps.popupCss} ms, saved numbers read in ${t.steps.read} ms, page parsed ${t.steps.parsed} ms.` : '')
    : 'Open the popup once to measure it.';
  return el('div', { class: 'item' },
    el('div', { class: 'text' }, el('div', { class: 'label', text: 'Popup speed' }),
      el('div', { class: 'hint', text: text + ' Times start when the browser begins loading the popup; any wait before that is the browser\'s own.' })));
}

// ---------------------------------------------------------------- page

function render() {
  const main = $('main'), nav = $('nav');
  main.replaceChildren(); nav.replaceChildren();
  for (const sec of SECTIONS) {
    nav.append(el('a', { href: '#' + sec.id, 'data-id': sec.id }, icon(sec.icon), sec.title));
    const body = sec.custom ? sec.custom() : el('div', { class: 'card' }, ...sec.items.map(renderItem));
    main.append(el('section', { id: sec.id },
      el('header', {}, el('h2', { text: sec.title }), sec.desc ? el('p', { text: sec.desc }) : null), body));
  }
  refreshDeps();
  const links = [...nav.querySelectorAll('a')];
  const spy = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) links.forEach(a => a.classList.toggle('on', a.dataset.id === e.target.id));
  }, { rootMargin: '-20% 0px -70% 0px' });
  main.querySelectorAll('section').forEach(s => spy.observe(s));
  links[0].classList.add('on');
}

async function statline() {
  const tabs = await chrome.tabs.query({});
  const paused = Date.now() < S.pausedUntil;
  $('statline').textContent = `${tabs.length} tabs · ${tabs.filter(t => t.discarded).length} hibernated` + (paused ? ' · paused' : '');
}

$('runNow').addEventListener('click', async e => {
  e.target.disabled = true;
  await chrome.runtime.sendMessage({ type: 'tick-now' });
  e.target.disabled = false;
  toast('Check finished'); statline();
});

S = await getSettings();
render();
statline();
