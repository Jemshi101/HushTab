// Injected into pages with chrome.scripting.executeScript. Must be self-contained.
// State lives in the extension's isolated world, so it persists between calls and
// is invisible to the page. `consumer` keeps separate CPU windows for the
// background tick and the task manager so they don't reset each other.
//
// CPU estimate:
// - visible page: share of *visible* time spent in long tasks (Chromium only reports
//   long tasks while a page is visible);
// - hidden page: a short responsiveness sample (<=120 ms) that measures how long the
//   main thread keeps a message waiting. Near-free on idle pages.
export function probe(consumer) {
  const K = '__hushtab__';
  const now = performance.now();
  let st = globalThis[K];
  if (!st) {
    st = globalThis[K] = { windows: {}, typed: false, storage: null, storageAt: -1e9, visAt: now, visible: !document.hidden };
    const flush = t => {
      if (st.visible) for (const w of Object.values(st.windows)) w.vis += t - st.visAt;
      st.visAt = t;
    };
    st.flush = flush;
    try {
      new PerformanceObserver(list => {
        let d = 0;
        for (const e of list.getEntries()) d += e.duration;
        for (const w of Object.values(st.windows)) w.busy += d;
      }).observe({ type: 'longtask' });
    } catch (_) { /* unsupported */ }
    addEventListener('visibilitychange', () => { flush(performance.now()); st.visible = !document.hidden; }, { passive: true });
    addEventListener('input', e => {
      const t = e.target;
      if (t && (t.tagName === 'TEXTAREA' || t.isContentEditable)) st.typed = true;
    }, { capture: true, passive: true });
    addEventListener('submit', () => { st.typed = false; }, { capture: true, passive: true });
  }

  let cpu = null, cpuMode = null;
  if (consumer) {
    st.flush(now);
    const w = st.windows[consumer];
    if (w && w.vis >= 1000) { cpu = Math.min(100, (w.busy / w.vis) * 100); cpuMode = 'visible'; }
    st.windows[consumer] = { busy: 0, vis: 0 };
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
  const out = { heap: m ? m.usedJSHeapSize : null, cpu, cpuMode, dirty, storage: st.storage };
  const jobs = [];

  if (consumer && cpu == null && document.hidden) {
    jobs.push(new Promise(res => {
      const ch = new MessageChannel();
      const start = performance.now();
      let last = start, blocked = 0, n = 0;
      ch.port1.onmessage = () => {
        const t = performance.now(), gap = t - last;
        if (gap > 4) blocked += gap;
        last = t;
        if (++n < 40 && t - start < 120) ch.port2.postMessage(0);
        else {
          ch.port1.close();
          out.cpu = Math.min(100, (blocked / Math.max(t - start, 20)) * 100);
          out.cpuMode = 'sample';
          res();
        }
      };
      ch.port2.postMessage(0);
    }));
  }
  if (now - st.storageAt > 60000 && navigator.storage && navigator.storage.estimate) {
    st.storageAt = now;
    jobs.push(navigator.storage.estimate().then(e => { st.storage = e.usage ?? null; out.storage = st.storage; }, () => {}));
  }
  return jobs.length ? Promise.all(jobs).then(() => out) : out;
}
