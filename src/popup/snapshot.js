// Runs before the module script so the popup paints at once with the last known
// numbers; popup.js then fills in live data. localStorage is synchronous, which is
// the point: no extension API call stands between the click and the first frame.
(() => {
  let s;
  try { s = JSON.parse(localStorage.getItem('hushtab:popup')); } catch { return; }
  if (!s) return;
  const $ = id => document.getElementById(id);
  const txt = (id, v) => { if (v != null) $(id).textContent = v; };
  txt('hib', s.hib); txt('tabs', s.tabs); txt('loaded', s.loaded); txt('freed', s.freed);
  if (s.arc) $('arc').setAttribute('stroke-dasharray', s.arc);
  if (s.hibAll) { $('hibAll').textContent = s.hibAll; $('hibAll').disabled = true; }
  for (const k of ['mem', 'cpu']) if (s[k]) {
    txt(k + 'v', s[k].text);
    $(k + 'b').style.width = s[k].w + '%';
    $(k + 'b').className = s[k].cls;
  }
  if (s.status) { $('status').className = s.status.cls; $('status').querySelector('span').textContent = s.status.text; }
  if (Array.isArray(s.top)) {
    const ul = $('top');
    for (const r of s.top) {
      const li = document.createElement('li'); li.className = 'row';
      const img = document.createElement('img'); img.loading = 'lazy'; img.alt = ''; // lazy: never delays the popup
      img.src = r.fav || '../../icons/icon16.png';
      const t = document.createElement('span'); t.className = 't';
      const n = document.createElement('span'); n.className = 'name'; n.textContent = r.name;
      const mini = document.createElement('span'); mini.className = 'mini';
      const bar = document.createElement('i'); bar.className = r.cls; bar.style.width = r.w + '%';
      mini.append(bar); t.append(n, mini);
      const v = document.createElement('span'); v.className = 'v ' + r.cls; v.textContent = r.v;
      const z = document.createElement('button'); z.className = 'z'; z.textContent = '💤'; z.disabled = true;
      li.append(img, t, v, z); ul.append(li);
    }
  }
})();
