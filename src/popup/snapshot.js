// The browser shows a popup only after its page has fully loaded, so this page loads as
// little as possible: this script paints the last known numbers from localStorage
// (synchronous, no extension API call), and the rest of the popup (popup.js and its
// modules) is fetched only after the load event, when the popup is already on screen.
addEventListener('load', () => import('./popup.js'), { once: true });

(() => {
  let s;
  const t0 = performance.now();
  // timing for Settings → Popup speed: when this script ran and how long the read took
  try { s = JSON.parse(localStorage.getItem('hushtab:popup')); } catch { return; }
  finally { window.__hushtabSnap = { at: t0, readMs: performance.now() - t0 }; }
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
