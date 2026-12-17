// Registered only for URLs of tabs HushTab hibernated with saved state.
// Asks the service worker for this tab's state (null for any other tab) and applies it.
(() => {
  if (window.__hushtabRestore) return;
  window.__hushtabRestore = true;
  chrome.runtime.sendMessage({ type: 'hushtab:restore' }).then(st => {
    if (!st) return;
    for (const f of st.fields || []) {
      const el = f.id != null ? document.getElementById(f.id) : document.getElementsByName(f.name)[f.i];
      if (!el || !('value' in el) || el.value) continue;
      el.value = f.v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const [x, y] = st.scroll || [0, 0];
    if ((!x && !y) || scrollX || scrollY) return; // nothing saved, or the browser already restored it
    let stop = false, n = 0;
    const halt = () => { stop = true; };
    for (const ev of ['wheel', 'touchstart', 'keydown', 'mousedown']) addEventListener(ev, halt, { once: true, passive: true, capture: true });
    const go = () => {
      if (stop) return;
      window.scrollTo(x, y);
      if (Math.abs(scrollY - y) > 4 && ++n < 25) setTimeout(go, 200); // wait for lazy content
    };
    go();
  }, () => {});
})();
