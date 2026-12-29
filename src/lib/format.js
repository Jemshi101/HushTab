export function mb(v) {
  if (v == null || Number.isNaN(v)) return '—';
  if (v >= 1024) return (v / 1024).toFixed(v >= 10240 ? 0 : 1) + ' GB';
  return (v >= 100 ? Math.round(v) : v.toFixed(1)) + ' MB';
}
export function pct(v) {
  return v == null ? '—' : (v < 10 ? v.toFixed(1) : Math.round(v)) + '%';
}
// CPU of a tab: '≈' marks a quick sample taken while the tab was in the background.
export function cpuText(smp) {
  if (!smp || smp.cpu == null) return '—';
  return (smp.cpuMode === 'sample' ? '≈' : '') + pct(smp.cpu);
}
export function duration(ms) {
  if (!ms || ms < 60000) return 'now';
  const m = Math.floor(ms / 60000);
  if (m < 60) return m + 'm';
  const h = Math.floor(m / 60);
  if (h < 48) return h + 'h ' + (m % 60) + 'm';
  return Math.floor(h / 24) + 'd ' + (h % 24) + 'h';
}
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'text') n.textContent = v;
    else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) n.append(k);
  return n;
}
export function minutesLabel(m) {
  if (m < 60) return m + ' min';
  if (m < 1440) return (m / 60) + (m === 60 ? ' hour' : ' hours');
  if (m % 10080 === 0) return (m / 10080) + (m === 10080 ? ' week' : ' weeks');
  return (m / 1440) + (m === 1440 ? ' day' : ' days');
}

// ---------------------------------------------------------------- feedback

// Short message at the bottom of the page. kind: '' (neutral), 'ok' or 'err'.
// Errors stay a little longer so there is time to read them.
let toastTimer;
export function toast(msg, kind = '') {
  let n = document.getElementById('toast');
  if (!n) { n = el('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(n); }
  n.textContent = msg;
  n.className = 'toast show ' + kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => n.classList.remove('show'), kind === 'err' ? 5000 : 2600);
}

// Shows a spinner on `btn` while `fn(setLabel)` runs. The button's label (its <span>
// if it has one, so icons stay) can be changed during the run; it is put back after.
export async function working(btn, label, fn) {
  const target = btn.querySelector('span') || btn;
  const prev = target.textContent;
  const set = t => { target.textContent = t; };
  btn.classList.add('working');
  btn.setAttribute('aria-busy', 'true');
  if (label != null) set(label);
  try { return await fn(set); }
  finally { btn.classList.remove('working'); btn.removeAttribute('aria-busy'); set(prev); }
}

// Failure reasons (engine WHY codes) in a few words, for summaries of many tabs.
const WHY_SHORT = {
  hibernated: 'already hibernated', active: 'tab you are viewing', unsaved: 'unsaved input',
  closed: 'tab closed', refused: 'browser refused', alone: 'only tab in window', error: 'error',
};
const short = t => { t = (t || 'this tab').trim(); return t.length > 42 ? t.slice(0, 40) + '…' : t; };

// One line describing a hibernateTabs() result, and whether it is an error.
export function hibernateSummary({ done, failed }) {
  if (!done.length && !failed.length) return { text: 'No tabs to hibernate', kind: '' };
  if (done.length + failed.length === 1) {
    if (done.length) {
      const e = done[0];
      return { text: `Hibernated “${short(e.title)}”` + (e.heapMB ? ` · freed ≈${mb(e.heapMB)}` : ''), kind: 'ok' };
    }
    return { text: `Couldn't hibernate “${short(failed[0].tab.title)}”: ${failed[0].why}`, kind: 'err' };
  }
  const freed = done.reduce((a, e) => a + (e.heapMB || 0), 0);
  let text = done.length
    ? `Hibernated ${done.length} tab${done.length === 1 ? '' : 's'}` + (freed ? ` · freed ≈${mb(freed)}` : '')
    : 'No tabs were hibernated';
  if (failed.length) {
    const counts = {};
    for (const f of failed) counts[f.code] = (counts[f.code] || 0) + 1;
    text += ` · ${failed.length} couldn't be: ` + Object.entries(counts).map(([c, n]) => `${WHY_SHORT[c] || c} (${n})`).join(', ');
  }
  return { text, kind: done.length ? (failed.length ? '' : 'ok') : 'err' };
}
