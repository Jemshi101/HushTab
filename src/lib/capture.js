// Injected right before a tab is discarded. Self-contained.
// Reports unsaved input, optionally saves scroll + form drafts, and marks the title.
export function capture(o) {
  const MARK = '\u{1F4A4} ';
  const TEXT = ['', 'text', 'email', 'search', 'tel', 'url', 'number'];
  const fields = [];
  let dirty = !!(globalThis.__hushtab__ && globalThis.__hushtab__.typed);
  for (const el of document.querySelectorAll('textarea, input')) {
    if (el.tagName === 'INPUT' && !TEXT.includes((el.getAttribute('type') || '').toLowerCase())) continue;
    const ac = (el.autocomplete || '').toLowerCase();
    if (ac.startsWith('cc-') || ac.includes('password') || ac === 'one-time-code') continue;
    if (!el.value || el.value === el.defaultValue) continue;
    if (el.type !== 'search') dirty = true;
    if (!o.wantState || fields.length >= 50) continue;
    if (el.id) fields.push({ id: el.id, v: el.value.slice(0, 20000) });
    else if (el.name) fields.push({ name: el.name, i: Array.prototype.indexOf.call(document.getElementsByName(el.name), el), v: el.value.slice(0, 20000) });
  }
  const m = performance.memory;
  const heap = m ? m.usedJSHeapSize : null;
  if (dirty && o.skipDirty) return { dirty, heap, state: null, marked: false };

  let state = null;
  if (o.wantState && (scrollX || scrollY || fields.length)) state = { scroll: [Math.round(scrollX), Math.round(scrollY)], fields };
  let marked = false;
  if (o.mark && !document.title.startsWith(MARK)) {
    document.title = MARK + (document.title || location.hostname);
    marked = true;
  }
  return { dirty, heap, state, marked };
}

export function unmark() {
  const MARK = '\u{1F4A4} ';
  if (document.title.startsWith(MARK)) document.title = document.title.slice(MARK.length);
}
