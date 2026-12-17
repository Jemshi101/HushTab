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
