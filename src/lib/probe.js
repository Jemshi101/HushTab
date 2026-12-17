// Injected into pages with chrome.scripting.executeScript. Must be self-contained.
// State lives in the extension's isolated world, so it persists between calls and
// is invisible to the page. `consumer` keeps separate CPU windows for the
// background tick and the task manager so they don't reset each other.
export function probe(consumer) {
  const K = '__hushtab__';
  const now = performance.now();
  let st = globalThis[K];
  if (!st) {
    st = globalThis[K] = { windows: {}, typed: false, storage: null, storageAt: -1e9 };
    try {
      new PerformanceObserver(list => {
        let d = 0;
        for (const e of list.getEntries()) d += e.duration;
        for (const w of Object.values(st.windows)) w.busy += d;
      }).observe({ type: 'longtask' });
    } catch (_) { /* unsupported */ }
    addEventListener('input', e => {
      const t = e.target;
      if (t && (t.tagName === 'TEXTAREA' || t.isContentEditable)) st.typed = true;
    }, { capture: true, passive: true });
    addEventListener('submit', () => { st.typed = false; }, { capture: true, passive: true });
  }

  let cpu = null;
  if (consumer) {
    const w = st.windows[consumer];
    if (w && now - w.since >= 1000) cpu = Math.min(100, (w.busy / (now - w.since)) * 100);
    st.windows[consumer] = { busy: 0, since: now };
  }

  let dirty = st.typed;
  if (!dirty) {
    const els = document.querySelectorAll('textarea, input:not([type]), input[type=text], input[type=email], input[type=tel], input[type=url], input[type=number]');
    for (let i = 0; i < els.length && i < 300; i++) {
      const el = els[i];
      if (el.value && el.value !== el.defaultValue) { dirty = true; break; }
    }
  }

  const m = performance.memory;
  const out = { heap: m ? m.usedJSHeapSize : null, cpu, dirty, storage: st.storage };
  if (now - st.storageAt > 60000 && navigator.storage && navigator.storage.estimate) {
    st.storageAt = now;
    return navigator.storage.estimate().then(e => {
      st.storage = e.usage ?? null; out.storage = st.storage; return out;
    }, () => out);
  }
  return out;
}
