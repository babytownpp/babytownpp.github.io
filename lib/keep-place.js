/* Baby Town · the page stays where the reader is when new data comes in.
   Safari (every iPhone) jumps to the top when a long list is taken out and put back, so:
   KP.patch(el, html)  changes only the rows that are different; the others are not touched
   KP.hold(draw)       draws, and keeps the same product at the same place on the screen
   KP.busy()           a finger is on the screen or the page is still moving: draw a moment later */
const KP = (() => {
  let moved = 0, down = 0, up = 0, typed = null;
  const O = {passive: true, capture: true}, now = () => Date.now();
  window.addEventListener('scroll', e => { if (e.target === document) moved = now() }, O);
  ['touchstart', 'touchmove', 'mousedown'].forEach(n => window.addEventListener(n, () => { down = now() }, O));
  ['touchend', 'touchcancel', 'mouseup'].forEach(n => window.addEventListener(n, e => { if (!e.touches || !e.touches.length) { down = 0; up = now() } }, O));
  window.addEventListener('click', () => { down = up = 0 }, O);   /* the press is finished: what it does is drawn at once */
  /* a number or a text that is being typed and not saved yet is never overwritten */
  document.addEventListener('input', e => { typed = e.target }, true);
  ['change', 'submit', 'focusout'].forEach(n => document.addEventListener(n, () => { typed = null }, true));
  const busy = () => (down > 0 && now() - down < 4000) || now() - moved < 300 || now() - up < 300;

  const ROW = ['data-p', 'data-lp', 'data-k'], SEL = ROW.map(a => '[' + a + ']').join(',');
  const key = n => { if (n.nodeType !== 1) return ''; for (const a of ROW) { const v = n.getAttribute(a); if (v) return a + '=' + v } return n.id ? '#' + n.id : '' };

  /* a button is never used again for another job */
  const job = n => n.nodeName === 'BUTTON' || n.nodeName === 'A' ? [...n.attributes].filter(x => x.name.startsWith('data-') || x.name === 'href').map(x => x.name + '=' + x.value).sort().join() : '';

  function same(a, b) {
    if (a.isEqualNode(b)) return;
    if (a.nodeType !== 1) { a.data = b.data; return }
    for (const x of [...a.attributes]) if (!b.hasAttribute(x.name)) a.removeAttribute(x.name);
    for (const x of [...b.attributes]) if (a.getAttribute(x.name) !== x.value) a.setAttribute(x.name, x.value);
    kids(a, b);
  }
  function kids(a, b) {
    const old = new Map(), want = new Set();
    for (const c of a.children) { const k = key(c); if (k && !old.has(k)) old.set(k, c) }
    for (const c of b.children) { const k = key(c); if (k) want.add(k) }
    let p = a.firstChild;
    for (let n = b.firstChild, nx; n; n = nx) {
      nx = n.nextSibling; const k = key(n);
      /* rows that are not in the new list any more go first, so the rows after them do not have to move */
      while (p && key(p) && !want.has(key(p))) { const q = p.nextSibling; p.remove(); p = q }
      let m = null;
      if (k) { m = old.get(k) || null; old.delete(k); if (m && m.nodeName !== n.nodeName) m = null }
      else if (p && !key(p) && p.nodeType === n.nodeType && p.nodeName === n.nodeName && (n.nodeType !== 1 || job(p) === job(n))) m = p;
      if (!m) { a.insertBefore(n, p); continue }
      if (m === p) p = p.nextSibling; else a.insertBefore(m, p);
      same(m, n);
    }
    while (p) { const q = p.nextSibling; p.remove(); p = q }
  }
  function patch(el, html) {
    const t = document.createElement('template'), f = document.activeElement; t.innerHTML = html; kids(el, t.content);
    el.querySelectorAll('input,textarea').forEach(i => {
      if (i === typed && i === document.activeElement) return;
      if (i.type === 'checkbox' || i.type === 'radio') { if (i.checked !== i.defaultChecked) i.checked = i.defaultChecked } else if (i.type !== 'file' && i.value !== i.defaultValue) i.value = i.defaultValue;
    });
    if (f && f !== document.activeElement && f.isConnected && el.contains(f)) f.focus({preventScroll: true});
  }

  /* the products on the screen now, from the top: [key, distance from the top of the screen] */
  function marks(m) {
    const A = [], h = window.innerHeight;
    for (const e of m.querySelectorAll(SEL)) { const r = e.getBoundingClientRect(); if (!r.height || r.bottom < 90) continue; if (r.top > h || A.length > 11) break; if (A.length || r.top < h * .7) A.push([key(e), r.top]) }
    return A;
  }
  function hold(draw) {
    const m = [...document.querySelectorAll('main')].find(x => x.offsetHeight), y = window.scrollY; if (!m || y < 1) return draw();
    const A = marks(m), mh = m.style.minHeight; m.style.minHeight = m.offsetHeight + 'px';   /* the page never gets short while it is drawn */
    try { draw() } finally {
      m.style.minHeight = mh; let to = y;
      for (const [k, top] of A) { const i = k.indexOf('='), e = m.querySelector('[' + k.slice(0, i) + '="' + CSS.escape(k.slice(i + 1)) + '"]'), r = e && e.getBoundingClientRect(); if (r && r.height) { to = window.scrollY + r.top - top; break } }
      if (Math.abs(to - window.scrollY) >= 1) window.scrollTo(0, Math.max(0, to));
    }
  }
  /* a product comes into view when it is not on the screen */
  function show(e) { if (!e) return; const r = e.getBoundingClientRect(); if (r.top < 90 || r.bottom > window.innerHeight - 90) window.scrollTo(0, Math.max(0, window.scrollY + r.top - Math.max(100, (window.innerHeight - r.height) * .3))) }
  return {busy, patch, hold, show};
})();
