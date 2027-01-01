/* Baby Town · Receive goods: staff count with the PDA, the Store Manager confirms, Lee checks the prices and discounts of the invoice, Accounting pays.
   Page of the Shop app (shop.html#rcv). Part 1 is only calculation, part 2 is the page.

   Firestore: receives/<id> {br, sup, po order id, pn its number, st, open 1 | 0, at, by, byId, upd,
     L: {pid: {n, bc, k, q good pieces, dm damaged, by, c0 first count}}   ·   x1, x2 … = a code that is not in HangPopok
     sm {by, at}  lee {by, at}  gm {by, at}
     v: {no invoice number, d its date, dp discount %, da discount $ typed by hand, cp COD %, ca, cm 'inv' COD is on the invoice | 'pay' it comes off when we pay, days credit days (0 = COD), tot total on the invoice, tw 1 = that total is wrong,
         ot: [{k cn | nu | ds | add, n, a}] credit note, New User, other discount, added cost}
     P: {pid: {u price each on the invoice, iq pieces on the invoice, dc discount % of this line, r 'new' | 'old' answer to a higher price, s 'off' | 'cn' answer to missing pieces}}
     due, pay {a, m, mn, at, by, cod 1 | 0, ref, note}, log [{st, by, at, note}]}
   st: count → sm → lee → (gm when a price went up) → acc → paid
   receivepics/<id> {rid, k 'inv' | 'pay', d, at, by}   ·   receives/_book {p: {pid: {u, n net each, at, by}}, t: {company: {dp, cp, cm, days}}} what was approved last time */
'use strict';
const RC = (() => {
  const r2 = n => Math.round((+n || 0) * 100 + (n < 0 ? -1e-6 : 1e-6)) / 100, sum = (L, f) => L.reduce((a, x) => a + f(x), 0);
  const nrm = s => String(s || '').toLowerCase().replace(/[^a-z0-9ក-៿]+/g, ' ').trim();

  /* the invoice, calculated from the top: pieces × price − discount − COD − credit note, New User … */
  function calc(v, L) {
    v = v || {};
    const R = L.map(l => { const iq = l.iq == null ? l.q : +l.iq, a = r2(iq * (+l.u || 0)), d = r2(a * (+l.dc || 0) / 100); return {l, pid: l.pid, iq, a, d} });
    const gross = r2(sum(R, x => x.a)), ld = r2(sum(R, x => x.d)), aft = r2(gross - ld), dA = v.da != null ? r2(v.da) : r2(aft * (+v.dp || 0) / 100), s1 = r2(aft - dA), cA = v.ca != null ? r2(v.ca) : r2(s1 * (+v.cp || 0) / 100);
    let ded = 0, add = 0; (v.ot || []).forEach(o => { if (o.k === 'add') add += +o.a || 0; else ded += +o.a || 0 });
    const onPay = v.cm === 'pay', tot = r2(s1 - (onPay ? 0 : cA) - ded + add), f = (aft > 0 ? s1 / aft : 1) * (s1 > 0 ? (s1 - cA) / s1 : 1);
    R.forEach(x => { x.each = (+x.l.u || 0) * (1 - (+x.l.dc || 0) / 100) * f });
    return {R, gross, ld, aft, dA, s1, cA, ded: r2(ded), add: r2(add), tot, onPay};
  }
  /* the last times this product was bought: [{t, c stock order, s company, q, n net price each}], newest first. HangPopok has the price after all discounts */
  function hist(recv, pid, sup, before, skip) {
    if (!recv) return []; const ns = nrm(sup), A = [];
    recv.v.forEach(v => { if (v[0] >= before || v[2] === skip) return; v[3].forEach(l => { if (l[0] === pid && l[1] > 0 && l[2] / l[1] > .004) A.push({t: v[0], c: v[2], s: recv.s[v[1]] || '', q: l[1], n: l[2] / l[1]}) }) });
    A.sort((a, b) => b.t - a.t); const S = ns ? A.filter(x => nrm(x.s) === ns) : []; return S.length ? S : A;
  }
  /* a price that is less than half or more than double of the usual one is a typing mistake in HangPopok: it is not a price to compare with */
  const sane = H => { const s = H.slice(0, 7).map(x => x.n).sort((a, b) => a - b), m = s[s.length >> 1]; return H.length < 2 ? H : H.filter(x => x.n > m * .5 && x.n < m * 2) };
  /* the normal buys: a small buy (less than one carton) at a higher price is not a price to compare with. In HangPopok these are goods at full price,
     such as scheme money that the company gave back in products. H is newest first, k = pieces in one carton */
  function base(H, k) {
    const S = sane(H); if (S.length < 2) return S; const q = S.slice(0, 7).map(x => x.q).sort((a, b) => a - b), m = q[q.length >> 1], lim = (k > 1 ? Math.min(k, m) : m) - .01, g = S.find(x => x.q >= lim); return g ? S.filter(x => x.q >= lim || x.n <= g.n * 1.004) : S;
  }
  /* which stock order of HangPopok is this delivery? One stock order belongs to one delivery only, so BT1 and BT2 with the same products are not mixed.
     The date of a stock order can be days before the delivery (it was made with the order), so the moment it was really saved decides, when it is known:
     live: Map code → {t really saved, by, m: Map product → pieces}, asked from HangPopok now, and r.hp {c, t, by}, what was found that way before.
     Q: [{id, r, C}] → Map id → {c code, t its date, sv really saved, by, a amount, cost ours, ex same products and pieces, same amount, cs another company, old its date is before the delivery and nobody knows when it was saved,
     dif [{pid, w on the invoice, h in HangPopok}]} or {may} = not entered, but this stock order has the same product */
  function match(recv, Q, live) {
    const out = new Map(), T = [], DAY = 864e5, d0 = t => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }; if (!recv) return out; live = live || new Map();
    const V = recv.v.map(v => { const m = new Map(); let a = 0; if (Q.length) v[3].forEach(l => { m.set(l[0], (m.get(l[0]) || 0) + l[1]); a += l[2] }); const x = live.get(v[2]); return {c: v[2], t: v[0], s: recv.s[v[1]], m, a: r2(a), sv: x ? x.t : 0, by: x ? x.by : ''} }), has = new Set(V.map(v => v.c));
    live.forEach((x, c) => { if (!has.has(c)) V.push({c, t: x.t, s: null, m: x.m, a: null, sv: x.t, by: x.by}) });
    Q.forEach(({id, r, C}) => {
      const R = C.R.filter(x => /^\d+$/.test(x.pid) && (x.iq > 0 || x.l.q > 0)); out.set(id, null); if (!R.length) return;
      const W = new Map(R.map(x => [+x.pid, [x.iq > 0 ? x.iq : +x.l.q, +x.l.q || 0]])), ns = nrm(r.sup), inv = (r.v || {}).d ? new Date(r.v.d + 'T00:00:00').getTime() : r.at, d1 = Math.max(d0(Math.min(inv, r.at)), d0(r.at) - 14 * DAY), lo = d1 - DAY, hi = r.at + 30 * DAY;
      const full = R.every(x => x.l.u != null && x.l.u !== ''), cost = full ? r2(sum(R, x => x.each * x.iq)) : null, off = (r.res || {}).off || 0, ours = full ? [cost, r2(sum(R, x => x.each * (+x.l.q || 0))), r2(cost - off), r2(cost - C.ded)] : [];
      V.forEach(v => {
        const hp = r.hp && r.hp.c === v.c ? r.hp : null, sv = v.sv || (hp ? hp.t : 0), by = v.by || (hp ? hp.by : ''); if (sv ? sv < lo || sv > hi : v.t < lo - 20 * DAY || v.t > hi) return;
        const own = v.s == null || nrm(v.s) === ns, m = v.m, a = v.a; if (!own && ![...m.keys()].every(p => W.has(p))) return;
        const dif = []; let ok = 0, hit = 0; W.forEach((w, p) => { const h = m.get(p) || 0; if (h) hit++; if (h && w.some(q => Math.abs(q - h) < .01)) ok++; else dif.push({pid: p, w: w[0], h}) }); m.forEach((h, p) => { if (!W.has(p)) dif.push({pid: p, w: 0, h}) }); if (!hit) return;
        const all = W.size + dif.filter(x => !x.w).length, d = full && a != null ? Math.min(...ours.map(c => Math.abs(a - c))) : null, same = d != null && d <= Math.max(.1, cost * .002), ex = !dif.length, old = !sv && v.t < lo;
        if (!own && !(ex && same)) return; if (old && !ex || v.s == null && !ex) return; const near = ok && ok / all >= .5 || hit === all && all > 1, day = Math.abs(d0(sv || v.t) - d0(inv)) / DAY;
        T.push({id, o: {c: v.c, t: v.t, sv, by, a, cost, ex, same, cs: own ? '' : v.s, old, dif}, near: ex || near, k: (ex ? 0 : near ? 1e6 : 2e6) + (ex ? 0 : (1 - ok / all) * 1e5) + (d == null ? 0 : same ? 0 : 100 + Math.min(d, 900)) + (own ? 0 : 50) + (old ? 2000 : 0) + Math.min(day, 40)});
      });
    });
    const used = new Set(); T.sort((a, b) => a.k - b.k).forEach(x => { if (used.has(x.o.c)) return; const g = out.get(x.id); if (g) return; used.add(x.o.c); out.set(x.id, x.near ? x.o : {may: x.o}) }); return out;
  }
  /* is each price the same as before? ref = the price approved last time in this app, else the last normal buy before the day of the invoice (the other outlet can have the same new price on that day). up = higher by more than 0.4 % */
  function check(r, C, recv, book, skip) {
    const day = t => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }, inv = (r.v || {}).d ? new Date(r.v.d + 'T00:00:00').getTime() : r.at, before = Math.max(Math.min(day(r.at), inv || r.at), day(r.at) - 14 * 864e5); return C.R.map(x => {
      const H = hist(recv, +x.pid, r.sup, before, skip), b = book && book.p && book.p[x.pid], h0 = base(H, +x.l.k || 0)[0], ref = b && b.n > 0 && b.rid !== r.id ? {n: b.n, t: b.at, u: b.u, ok: 1} : h0 ? {n: h0.n, t: h0.t, c: h0.c, q: h0.q} : null, set = x.l.u != null && x.l.u !== '';
      const d = ref && set && x.each > 0 ? x.each - ref.n : 0, big = Math.max(.006, ref ? ref.n * .004 : 0);
      return Object.assign(x, {H, ref, set, free: set && !(+x.l.u > 0), up: d > big ? d : 0, down: d < -big ? -d : 0, pc: ref && ref.n ? d / ref.n * 100 : 0, short: Math.max(0, x.iq - x.l.q), over: Math.max(0, x.l.q - x.iq)});
    });
  }
  /* what is not right yet, and what comes off the payment. Everything must be answered before Lee can approve */
  function judge(r, C, K, book, others) {
    const v = r.v || {}, I = [], t = book && book.t && book.t[nrm(r.sup)] || null; let off = 0;
    const no = K.filter(x => !x.set); if (no.length) I.push({k: 'price0', n: no.length});
    const up = K.filter(x => x.up && x.iq > 0), upN = up.filter(x => !x.l.r); if (upN.length) I.push({k: 'up', n: upN.length});
    up.forEach(x => { if (x.l.r === 'old') off += r2(x.up * x.iq) });
    const sh = K.filter(x => x.short), shN = sh.filter(x => !x.l.s); if (shN.length) I.push({k: 'short', n: shN.length});
    sh.forEach(x => { if (x.l.s === 'off') off += r2(x.short * (x.l.r === 'old' && x.ref ? x.ref.n : x.each)) });
    const less = t && !no.length ? (+t.dp || 0) > (+v.dp || 0) + .01 && v.da == null ? 'dp' : (+t.cp || 0) > (+v.cp || 0) + .01 && v.ca == null && +v.days === 0 ? 'cp' : '' : '';
    const diff = v.tot == null || v.tot === '' ? null : r2(+v.tot - C.tot), totOk = diff != null && Math.abs(diff) <= Math.max(.05, C.R.length * .011);
    if (diff == null) I.push({k: 'tot0'}); else if (!totOk && !v.tw) I.push({k: 'tot', n: diff});
    if (!v.no) I.push({k: 'no'}); if (v.days == null || v.days === '') I.push({k: 'days'});
    const dup = v.no ? (others || []).find(o => o.id !== r.id && o.v && nrm(o.v.no) === nrm(v.no) && nrm(o.sup) === nrm(r.sup)) : null; if (dup) I.push({k: 'dup', o: dup});
    off = r2(off); const base = totOk ? +v.tot : C.tot, pay = r2(base - off);
    return {I, up, sh, less, t, diff, totOk, dup, off, pay, payCod: C.onPay ? r2(pay - C.cA) : pay, gm: up.some(x => x.l.r === 'new') || (less && v.lk === 1)};
  }
  const dueOf = (v, from) => { const p = String(from).split('-'), d = new Date(+p[0], +p[1] - 1, +p[2] + (+v.days || 0), 12), z = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) };

  /* ---------- the words of the photo (lib/invoice-read.js) become price, pieces, discount, COD, total, number and date ---------- */
  const tight = t => String(t).replace(/\s+/g, '');
  function numOf(t) {
    let s = tight(t).replace(/^(us)?[$s]+(?=[\dob.])/i, ''); if (!/^[\dOoBlI|,.]+$/.test(s) || !/\d/.test(s)) return null; s = s.replace(/[Oo]/g, '0').replace(/B/g, '8').replace(/[lI|]/g, '1').replace(/,(?=\d{3}(\D|$))/g, '').replace(/,(\d\d)$/, '.$1');
    return /^\d*\.?\d+$/.test(s) ? +s : null;
  }
  const nice = (part, whole) => { if (!(part > 0) || !(whole > 0)) return 0; for (let p = 1; p <= 80; p++) if (Math.abs(r2(whole * p / 200) - part) <= .021) return p / 2; return 0 };
  const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], monOf3 = s => { s = s.toLowerCase().slice(0, 3); let i = MON.indexOf(s); if (i >= 0) return i + 1; const N = MON.map((m, j) => [j, [...m].filter((c, z) => c === s[z]).length]).filter(x => x[1] === 2); return N.length === 1 ? N[0][0] + 1 : 0 };
  function datesIn(t, now) {
    const o = [], z = n => String(n).padStart(2, '0'), add = (d, m, y) => { const s = Date.UTC(y, m - 1, d); if (m > 0 && m < 13 && d > 0 && d < 32 && s < now + 2 * 864e5 && s > now - 120 * 864e5) o.push(y + '-' + z(m) + '-' + z(d)) }; let m;
    const a = /(\d{1,2})[-\s./]*([a-z]{3,12})[-\s.,]*(20\d\d)/gi; while ((m = a.exec(t))) add(+m[1], monOf3(m[2]), +m[3]); const b = /(\d{1,2})[-./](\d{1,2})[-./](20\d\d)/g; while ((m = b.exec(t))) add(+m[1], +m[2], +m[3]); return o;
  }
  /* L: [{pid, q counted, codes [barcodes]}] */
  function parse(pg, L, now, base) {
    now = now || Date.now(); base = base || {G: 0, got: {}}; const W = pg.words || [], med = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0 }, out = {no: '', d: '', P: {}, miss: [], extra: [], dp: null, cp: null, cm: '', tot: null, days: null, ot: [], gross: null};
    if (!W.length) return out;
    const D = w => w.c0 || (w.c0 = tight(w.t).replace(/[Oo]/g, '0')), isC = w => /^\D{0,3}\d{12,14}(?!\d)/.test(D(w)) || /^P0\d{5,7}/i.test(D(w));
    let CW = W.filter(isC); if (CW.length) { const x = med(CW.map(w => w.l)); const t = CW.filter(w => Math.abs(w.l - x) < pg.w * .07); if (t.length) CW = t }
    /* the line of each product: its code, one wrong digit is allowed when no other product is that near */
    const near = (s, c) => { let b = 9; for (let i = 0; i + c.length <= s.length; i++) { let d = 0; for (let j = 0; j < c.length && d < 2; j++) if (s[i + j] !== c[j]) d++; if (d < b) b = d } return b };
    const row = new Map(), used = new Set();
    for (const lim of [0, 1]) L.forEach(l => { if (row.has(l.pid)) return; for (const c of l.codes || []) { const k = String(c).trim(); if (k.length < 7) continue; const w = W.find(w => !used.has(w) && D(w).length >= k.length && near(D(w).toUpperCase(), k.toUpperCase()) <= lim); if (w) { row.set(l.pid, w); used.add(w); return } } });
    const cy = [...new Set(CW.concat([...row.values()]))].map(w => w.y).sort((a, b) => a - b), hh = med((CW.length ? CW : W).map(w => w.h)), gaps = cy.slice(1).map((y, i) => y - cy[i]).filter(g => g > hh * .5), gap = gaps.length ? med(gaps) : hh * 2.4;
    const N = []; W.forEach(w => { const t = tight(w.t), pc = /(\d{1,2}(?:\.\d+)?)%/.exec(t); if (pc) N.push({w, x: w.x, y: w.y, pc: +pc[1]}); const rest = pc ? t.replace(/\(?\d{1,2}(?:\.\d+)?%\)?/, '') : t, n = rest ? numOf(rest) : null; if (n != null) N.push({w, x: w.x + (pc ? w.h : 0), y: w.y, n, m: /[$.]/.test(rest)}) });
    /* pieces × price = amount, in the numbers beside the code. The pieces the staff counted are looked for first */
    let sh = 0; const took = new Set(), line = (w, q0) => {
      const y = w.y + sh, A = N.filter(v => v.n != null && v.w !== w && !took.has(v) && v.x > w.r && Math.abs(v.y - y) < Math.max(gap * .8, hh)), I = A.filter(v => Number.isInteger(v.n) && !v.m); let b = null;
      for (const p of A) for (const a of A) { if (p === a || !(p.n > 0) || !(a.n > 0) || a.x <= p.x) continue; const q = Math.round(a.n / p.n); if (q < 1 || q > 9999 || Math.abs(q * p.n - a.n) > .0061 * Math.max(1, Math.min(q, 4))) continue;
        const s = I.find(v => v.n === q && v !== p && v !== a && v.x < p.x + hh * 2), c = (Math.abs(p.y - y) + Math.abs(a.y - y) + (s ? Math.abs(s.y - y) : 0)) / gap + (q === q0 ? 0 : .35) + (s ? 0 : .5) + (p.m ? 0 : .4) + (a.m ? 0 : .4) - (a.x / pg.w) * .15; if (!b || c < b.c) b = {c, q, u: p.n, a: a.n, s: !!s, dy: a.y - w.y, T: [p, a]} }
      if (b && b.c < 2.2) return b;
      const s = I.find(v => v.n === q0 && Math.abs(v.y - y) < gap * .5), o = A.filter(v => v.n === 0 && Math.abs(v.y - y) < gap * .5 && v !== s); return s && o.length > 1 ? {c: 1, q: q0, u: 0, a: 0, s: true, dy: s.y - w.y, T: []} : null;   /* a free product: $0.00 */
    };
    /* on some invoices the numbers are printed a little higher or lower than the codes: the lines that fit exactly tell how much */
    const sure = L.map(l => { const w = row.get(l.pid), z = w && line(w, l.q); return z && z.q === l.q && z.s ? z.dy : null }).filter(x => x != null); if (sure.length) sh = med(sure); else { const a = CW.map(w => line(w, -1)).filter(z => z && z.s).map(z => z.dy); if (a.length > 1) sh = med(a) }
    let G = 0; L.forEach(l => { const w = row.get(l.pid), z = w && line(w, l.q); if (!z) { if (!base.got[l.pid]) out.miss.push(l.pid); return } z.T.forEach(v => took.add(v)); const o = {u: z.u, iq: z.q}, pcs = N.filter(v => v.pc > 0 && v.x > w.r && Math.abs(v.y - w.y) < gap * .5); if (pcs.length && N.some(v => v.n != null && Math.abs(v.y - w.y) < gap * .5 && Math.abs(v.n - r2(z.a * pcs[0].pc / 100)) < .02)) o.dc = pcs[0].pc; out.P[l.pid] = o; G += z.a });
    CW.forEach(w => { if (used.has(w)) return; const z = line(w, -1); if (z && z.s && z.c < 1.4) { z.T.forEach(v => took.add(v)); const c = (/\d{12,14}/.exec(D(w)) || [D(w)])[0].slice(0, 13); out.extra.push({c, q: z.q, u: z.u, a: z.a}); G += z.a } });
    out.G = r2(G); G = r2(G + base.G);
    /* the foot: total − discount − COD = what must be paid */
    const yL = cy.length ? cy[cy.length - 1] : pg.h * .4, F = N.filter(v => v.n > 0 && v.m && v.y > yL - gap * .5).sort((a, b) => a.y - b.y), lab = v => W.filter(w => w !== v.w && w.x < v.x && Math.abs(w.y - v.y) < hh * .75).map(w => tight(w.t)).join(' ');
    const full = !out.miss.length && G > 0; let best = null;
    if (full) for (const T of F) { const z = {n: 0, y: -1e9};
      for (const d of [z, ...F]) for (const c of [z, ...F]) { if (d === T || c === T || (c.n && (!d.n || d === c)) || (d.n && d.y > T.y) || (c.n && (c.y > T.y || c.y < d.y))) continue; const x = r2(G - d.n - c.n - T.n); if (Math.abs(x) > .031) continue; const pd = d.n ? nice(d.n, G) : 0, pcD = c.n ? nice(c.n, r2(G - d.n)) : 0; if ((d.n && !pd) || (c.n && !pcD)) continue;
        const s = (/grand|net|due|payable/i.test(lab(T)) ? 3 : 0) + (d.n ? 1 : 0) + (c.n ? 1 : 0) + T.y / pg.h; if (!best || s > best.s) best = {s, T, d, c, pd, pcD} } }
    if (best) {
      out.gross = G; out.tot = best.T.n; let dp = best.pd, cp = best.pcD; const isCod = v => /c[o0]d/i.test(lab(v)); if (best.d.n && !best.c.n && isCod(best.d)) { cp = dp; dp = 0 } out.dp = dp; if (cp) { out.cp = cp; out.cm = 'inv' }
    } else { const T = F.filter(v => /grand|net\s*amount|amountdue|netamount|totaldue|payable/i.test(lab(v))).pop(); if (T) out.tot = T.n;
      if (full && T) { const d = F.find(v => v.y < T.y && /disc/i.test(lab(v)) && nice(v.n, G)), dp = d ? nice(d.n, G) : 0, s = r2(G - (d ? d.n : 0)), c = F.find(v => v.y < T.y && /c[o0]d/i.test(lab(v)) && nice(v.n, s)); if (dp) out.dp = dp; if (c) { out.cp = nice(c.n, s); out.cm = 'inv' } const x = r2(s - (c ? c.n : 0) - T.n); if (x > .05 && x < G * .6) out.ot.push({k: 'cn', n: '', a: x, g: 1}) } }
    /* the same % on every line is the discount of the invoice */
    const dcs = Object.values(out.P).map(p => p.dc || 0); if (dcs.length && dcs[0] > 0 && dcs.every(x => x === dcs[0]) && (out.dp == null || out.dp === dcs[0] || out.dp === 0)) { out.dp = dcs[0]; Object.values(out.P).forEach(p => { delete p.dc }) } else if (dcs.some(x => x > 0) && out.dp) out.dp = 0;
    const all = W.map(w => tight(w.t)).join(' '), cod = /c[o0]d[a-z]{0,8}\W{0,3}(\d{1,2}(?:\.\d)?)%/i.exec(all); if (cod && !out.cp && +cod[1] > 0 && +cod[1] < 15) { out.cp = +cod[1]; out.cm = 'pay' }
    /* the head: number, date, days of credit */
    const y0 = cy.length ? cy[0] - gap * .7 : pg.h * .35, H = W.filter(w => w.y < y0), cnt = {};
    H.forEach(w => datesIn(w.t, now).forEach(d => { cnt[d] = (cnt[d] || 0) + (/deliver|issue|sale|dn|inv/i.test(tight(w.t) + ' ' + W.filter(z => z !== w && z.x < w.x && Math.abs(z.y - w.y) < hh * .8).map(z => tight(z.t)).join(' ')) ? 1.5 : 1) })); out.d = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a] || (a < b ? -1 : 1))[0] || '';
    let bn = null; H.forEach(w => { const t = tight(w.t); let m = /(?:inv(?:oice)?|dn|do|so)\.?(?:no|number|n°|#)\W*([A-Z]{0,5}-?\d[-\/\d]{3,})/i.exec(t), c = m ? m[1] : (/^[A-Z]{0,5}-?\d[-\/\d]{4,}$/i.exec(t) || [''])[0]; if (!c || datesIn(t, now).length || /^0\d{8,9}$/.test(c) || /^\d{12,}$/.test(c)) return;
      const lb = tight(W.filter(z => z !== w && z.x < w.x && w.x - z.x < pg.w * .35 && Math.abs(z.y - w.y) < hh * .9).map(z => z.t).join(' ')), s = (m ? 4 : 0) + (/inv|dn|n[o°]\b|n[o°][.:]|tax|number/i.test(lb) ? 2 : 0) + (/[-A-Z]/i.test(c) ? 1 : 0) - (/tel|phone|mobile|code|customer|ref/i.test(lb) ? 3 : 0); if (!bn || s > bn.s) bn = {s, c} }); if (bn && bn.s > 0) out.no = bn.c.toUpperCase();
    const ht = H.map(w => tight(w.t)), dy = ht.map(t => /(?:^|\D)(\d{1,2}|o)days?/i.exec(t)).find(Boolean); if (dy) out.days = /o/i.test(dy[1]) ? 0 : +dy[1]; if (!out.days && ht.some(t => /(^|\W)c[o0]d(\W|$)/i.test(t))) out.days = 0;
    return out;
  }
  function pages(P, L, now) {
    if (P.length < 2) return parse(P[0] || {}, L, now); const A = P.map(p => ({p, o: parse(p, L, now)})), last = A.slice().reverse().find(x => x.o.tot != null) || A[A.length - 1], rest = A.filter(x => x !== last), got = {}; let G = 0; rest.forEach(x => { Object.assign(got, x.o.P); G += x.o.G || 0 });
    const o = parse(last.p, L, now, {G, got}); rest.forEach(x => { Object.entries(x.o.P).forEach(([k, v]) => { if (!o.P[k]) o.P[k] = v }); o.extra = o.extra.concat(x.o.extra); ['no', 'd'].forEach(k => { if (x.o[k] && (k === 'no' || !o.d)) o[k] = x.o[k] }); if (o.days == null) o.days = x.o.days; if (o.dp == null && x.o.dp != null) o.dp = x.o.dp }); return o;
  }
  return {r2, nrm, sane, pages, calc, hist, base, match, check, judge, dueOf, parse, numOf, datesIn};
})();
if (typeof module !== 'undefined') module.exports = RC;

/* ============================ 2. the page ============================ */
const RVW = {
  rcv: ['Receive goods', 'ទទួលទំនិញ'], rvNew: ['New', 'ថ្មី'], rvNewT: ['Receive goods from', 'ទទួលទំនិញពី'], rvPoH: ['Orders on the way', 'កម្មង់កំពុងមក'], rvFindP: ['PO number or supplier', 'លេខ PO ឬ ក្រុមហ៊ុន'], rvNoneN: ['No order on the way with this number', 'គ្មានការកម្មង់លេខនេះទេ'], rvNewS: ['New supplier', 'ក្រុមហ៊ុនថ្មី'], rvSupC: ['Change supplier', 'ប្តូរក្រុមហ៊ុន'], rvNoPo: ['Without a PO', 'គ្មាន PO'], rvSup: ['Supplier', 'អ្នកផ្គត់ផ្គង់'], rvNoneW: ['Nothing on the way.', 'គ្មានទំនិញកំពុងមកទេ។'],
  rvSt: ['Step', 'ជំហាន'], rvOpen: ['Not finished', 'មិនទាន់ចប់'], rvMy: ['My turn', 'វេនខ្ញុំ'], s_count: ['Staff counting', 'បុគ្គលិកកំពុងរាប់'], s_sm: ['Store Manager', 'អ្នកគ្រប់គ្រងហាង'], s_lee: ['Lee: price check', 'Lee ពិនិត្យតម្លៃ'], s_gm: ['General Manager', 'អ្នកគ្រប់គ្រងទូទៅ'], s_acc: ['To pay', 'ត្រូវបង់'], s_paid: ['Paid', 'បានបង់'],
  n_count: ['Staff', 'បុគ្គលិក'], n_sm: ['Store Manager', 'អ្នកគ្រប់គ្រង'], n_lee: ['Lee', 'Lee'], n_acc: ['Accounting', 'គណនេយ្យ'],
  rvBack: ['Back', 'ត្រឡប់'], rvAllO: ['All outlets', 'គ្រប់ហាង'], rvInv: ['Invoice', 'វិក្កយបត្រ'], rvRec: ['Received', 'ទទួល'], rvPay: ['To pay', 'ត្រូវបង់'], rvBy: ['Pay by', 'បង់មុន'], rvNoNo: ['No invoice number', 'គ្មានលេខវិក្កយបត្រ'],
  rvScan: ['Scan the product', 'ស្កេនទំនិញ'], rvType: ['Type the code', 'វាយបាកូដ'], rvPcs: ['pcs', 'ដុំ'], rvCtn: ['ctn', 'កេស'], rvDmg: ['Damaged', 'ខូច'], rvRm: ['Remove', 'ដកចេញ'], rvList: ['Counted', 'បានរាប់'], rvEmpty: ['Scan the first product', 'ស្កេនទំនិញដំបូង'], rvNotPo: ['Not on the PO', 'មិនមានក្នុង PO'], rvLeft: ['On the PO, not counted yet', 'មានក្នុង PO តែមិនទាន់រាប់'],
  rvPh: ['Invoice photo', 'រូបវិក្កយបត្រ'], rvPhN: ['Take a photo of the invoice first', 'សូមថតរូបវិក្កយបត្រជាមុនសិន'], rvCntN: ['Scan the products first', 'សូមស្កេនទំនិញជាមុនសិន'], rvAddPh: ['Add photo', 'បន្ថែមរូប'], rvSaving: ['Saving the photo…', 'កំពុងរក្សាទុករូប…'],
  rvToSm: ['Send to Store Manager', 'ផ្ញើទៅអ្នកគ្រប់គ្រង'], rvToLee: ['Send to Lee', 'ផ្ញើទៅ Lee'], rvToAcc: ['Approve', 'អនុម័ត'], rvToGm: ['Send to General Manager', 'ផ្ញើទៅអ្នកគ្រប់គ្រងទូទៅ'], rvGmOk: ['New price is OK', 'តម្លៃថ្មីត្រឹមត្រូវ'], rvPaidB: ['Paid', 'បានបង់ប្រាក់'],
  rvBkB: ['Send back', 'ផ្ញើត្រឡប់'], rvBkH: ['What is wrong?', 'មានបញ្ហាអ្វី?'], rvDel: ['Delete', 'លុប'], rvDelQ: ['Delete this delivery and its photos?', 'លុបការទទួលនេះ និងរូបថត?'], rvSent: ['Sent', 'បានផ្ញើ'], rvUnk: ['Not in HangPopok', 'មិនមានក្នុង HangPopok'], rvUnkN: ['Name of the product', 'ឈ្មោះទំនិញ'], rvAdd: ['Add', 'បន្ថែម'],
  rvOrd: ['Ordered', 'បានកម្មង់'], rvCnt: ['Counted', 'បានរាប់'], rvDif: ['Difference', 'ខុសគ្នា'], rvSame: ['Same', 'ដូចគ្នា'], rvWas: ['staff counted', 'បុគ្គលិករាប់'], rvNotC: ['Not counted', 'មិនបានរាប់'],
  rvRead: ['Read the invoice', 'អានវិក្កយបត្រ'], rvReadA: ['Read again', 'អានម្តងទៀត'], rvReadP: ['Reading the invoice…', 'កំពុងអានវិក្កយបត្រ…'], rvReadL: ['Loading the reader…', 'កំពុងផ្ទុកកម្មវិធីអាន…'], rvReadOk: ['The invoice was read. Check it with the photo.', 'បានអានវិក្កយបត្រ។ សូមផ្ទៀងជាមួយរូប។'], rvReadNo: ['The photo could not be read. Type the prices.', 'អានរូបមិនបានទេ។ សូមវាយតម្លៃ។'], rvReadS: ['Some lines were not read. Type them.', 'ជួរខ្លះអានមិនបានទេ។ សូមវាយបញ្ចូល។'],
  rvIq: ['On invoice', 'លើវិក្កយបត្រ'], rvU: ['Price each', 'តម្លៃរាយ'], rvDc: ['Disc. %', 'បញ្ចុះ %'], rvAm: ['Amount', 'ទឹកប្រាក់'], rvNet: ['We pay each', 'យើងបង់ ក្នុង ១ដុំ'], rvLast: ['Last time we paid', 'លើកមុនយើងបង់'], rvMoreW: ['more', 'ថ្លៃជាង'], rvLessW: ['less', 'ថោកជាង'], rvCmp: ['Compared', 'ប្រៀបធៀប'], rvFirst: ['First time', 'លើកដំបូង'], rvFree: ['Free', 'ថែម'], rvHist: ['Bought before', 'ធ្លាប់ទិញ'], rvAppr: ['approved', 'បានអនុម័ត'],
  rvNewP: ['New price', 'តម្លៃថ្មី'], rvOldP: ['Mistake, pay the old price', 'ខុស បង់តម្លៃចាស់'], rvOffS: ['Take it off', 'កាត់ចេញ'], rvCnS: ['Credit note or comes later', 'CN ឬមកពេលក្រោយ'], rvAllN: ['All: new price', 'ទាំងអស់៖ តម្លៃថ្មី'], rvAllM: ['All: mistake', 'ទាំងអស់៖ ខុស'],
  kPcs: ['Pieces', 'ចំនួន'], kPrice: ['Price', 'តម្លៃ'], kDisc: ['Discount', 'បញ្ចុះតម្លៃ'], kTot: ['Total', 'សរុប'], kSameC: ['Same as counted', 'ដូចចំនួនរាប់'], kShort: ['missing', 'ខ្វះ'], kSameL: ['Same as last time', 'ដូចលើកមុន'], kLess: ['Less than last time', 'តិចជាងលើកមុន'], kType: ['Type the prices', 'សូមវាយតម្លៃ'], kTypeT: ['Type the total on the invoice', 'សូមវាយសរុបលើវិក្កយបត្រ'], kDiff: ['different', 'ខុសគ្នា'], kUpN: ['went up', 'ឡើងថ្លៃ'], kLower: ['Not higher than last time', 'មិនថ្លៃជាងលើកមុន'],
  rvNo: ['Invoice no.', 'លេខវិក្កយបត្រ'], rvD: ['Invoice date', 'ថ្ងៃវិក្កយបត្រ'], rvGross: ['Products', 'ទំនិញ'], rvDp: ['Discount', 'បញ្ចុះតម្លៃ'], rvCod: ['COD discount', 'បញ្ចុះ COD'], rvOnI: ['On the invoice', 'លើវិក្កយបត្រ'], rvOnP: ['When we pay', 'ពេលបង់'], rvTotO: ['Total by our numbers', 'សរុបតាមយើងគណនា'], rvTotI: ['Total on the invoice', 'សរុបលើវិក្កយបត្រ'], rvOff: ['Taken off', 'កាត់ចេញ'], rvLdB: ['Discount per product', 'បញ្ចុះតាមមុខទំនិញ'],
  o_cn: ['Credit note', 'Credit note (CN)'], o_nu: ['New User', 'New User'], o_ds: ['Other discount', 'បញ្ចុះផ្សេងទៀត'], o_add: ['Added cost', 'ថ្លៃបន្ថែម'], rvTw: ['The supplier’s total is wrong: pay our number', 'សរុបរបស់អ្នកផ្គត់ផ្គង់ខុស៖ បង់តាមយើង'],
  rvTerm: ['Payment term', 'លក្ខខណ្ឌបង់ប្រាក់'], rvCodT: ['COD, today', 'COD ថ្ងៃនេះ'], rvDays: ['days', 'ថ្ងៃ'], rvOth: ['Other', 'ផ្សេងទៀត'], rvDup: ['This invoice is already here', 'វិក្កយបត្រនេះមានរួចហើយ'],
  rvNeed: ['Not yet:', 'នៅខ្វះ៖'], m_price0: ['price', 'តម្លៃ'], m_up: ['answer the higher price', 'ឆ្លើយតម្លៃដែលឡើង'], m_short: ['answer the missing pieces', 'ឆ្លើយចំនួនខ្វះ'], m_tot0: ['total on the invoice', 'សរុបលើវិក្កយបត្រ'], m_tot: ['the total is not the same', 'សរុបមិនដូចគ្នា'], m_no: ['invoice number', 'លេខវិក្កយបត្រ'], m_days: ['payment term', 'លក្ខខណ្ឌបង់'], m_dup: ['this invoice is already here', 'វិក្កយបត្រនេះមានរួចហើយ'],
  rvWhy: ['What did the supplier say about the new price?', 'អ្នកផ្គត់ផ្គង់និយាយអ្វីអំពីតម្លៃថ្មី?'], rvUpH: ['The price went up', 'តម្លៃបានឡើង'], rvMoreA: ['more on this invoice', 'ច្រើនជាងមុនលើវិក្កយបត្រនេះ'],
  rvHow: ['Payment method', 'វិធីបង់ប្រាក់'], rvAmt: ['Amount paid', 'ចំនួនបានបង់'], rvShot: ['Screenshot', 'រូបថតអេក្រង់'], rvShotN: ['Add the screenshot first', 'សូមបន្ថែមរូបថតអេក្រង់ជាមុន'], rvHowN: ['Choose the payment method', 'សូមជ្រើសវិធីបង់ប្រាក់'], rvAmtN: ['The amount is different. Write why in the note.', 'ចំនួនខុសគ្នា។ សូមសរសេរមូលហេតុក្នុងកំណត់សម្គាល់។'], rvNote: ['Note', 'កំណត់សម្គាល់'], rvCash: ['Cash', 'សាច់ប្រាក់'], rvWCod: ['With COD', 'មាន COD'], rvNCod: ['Without COD', 'គ្មាន COD'], rvLateC: ['The COD day is over. Ask if the COD discount is still OK.', 'ហួសថ្ងៃ COD ហើយ។ សូមសួរថាបញ្ចុះ COD នៅបានទេ។'], rvPaste: ['or paste it with Ctrl+V', 'ឬបិទភ្ជាប់ដោយ Ctrl+V'],
  rvHpY: ['Entered in HangPopok', 'បានបញ្ចូលក្នុង HangPopok'], rvHpN: ['Not in HangPopok yet', 'មិនទាន់មានក្នុង HangPopok'], rvHpX: ['HangPopok is different', 'HangPopok មិនដូចគ្នា'], rvHpS: ['Same pieces and amount', 'ចំនួន និងទឹកប្រាក់ដូចគ្នា'], rvHpQ: ['Same pieces', 'ចំនួនដូចគ្នា'], rvHpT: ['Last check', 'ពិនិត្យចុងក្រោយ'], rvHpB: ['Check now', 'ពិនិត្យឥឡូវ'], rvHpW: ['Checking HangPopok…', 'កំពុងពិនិត្យ HangPopok…'], rvHpE: ['HangPopok did not answer. Try again.', 'HangPopok មិនឆ្លើយ។ សូមសាកម្តងទៀត។'], rvHpV: ['Saved', 'រក្សាទុកនៅ'], rvHpO: ['Same products, but an older date', 'ទំនិញដូចគ្នា តែថ្ងៃចាស់ជាង'], rvHpM: ['Same product in', 'ទំនិញដូចគ្នាក្នុង'], rvAmtH: ['Amount', 'ទឹកប្រាក់'],
  rvUpP: ['Prices that went up', 'តម្លៃដែលឡើង'], rvUpL: ['Last buy', 'ទិញចុងក្រោយ'], rvUpB: ['Before', 'មុន'], rvUpX: ['Extra cost', 'ចំណាយបន្ថែម'], rvToday: ['today', 'ថ្ងៃនេះ'], rvLate: ['late', 'យឺត'], rvDue1: ['tomorrow', 'ថ្ងៃស្អែក'], rvPaidM: ['Paid with', 'បង់តាម'], rvPw: ['Period', 'រយៈពេល'], rvFrG: ['Free goods to get', 'ទំនិញថែមត្រូវទទួល'], rvSum: ['Products', 'មុខទំនិញ']
};
const RVP = ['rv.count', 'rv.ok', 'rv.price', 'rv.pay'], RVS = ['count', 'sm', 'lee', 'gm', 'acc', 'paid'], canRv = () => RVP.some(can);
const rvMoney = () => can('rv.price') || can('rv.pay');   /* only they see prices and amounts */
let RCV = new Map(), rvA = new Map(), rvB = new Map(), rvId = '', rvOn = false, rvBook = null, rvRecv = null, rvRecvAt = 0, rvLast = '', rvF = {st: '', br: '', w: 60}, rvKb = false, rvRd = null, rvJob = 0, rvPm = {}, rvZ = 0;
const rvPics = new Map(), rvPend = new Map(); let rvT = 0;
const rvMg = (a, b) => { for (const k in b) { const v = b[k]; if (v && typeof v === 'object' && !Array.isArray(v)) { if (!a[k] || typeof a[k] !== 'object' || Array.isArray(a[k])) a[k] = {}; rvMg(a[k], v) } else a[k] = v } return a };
const rvCol = () => fdb.collection('receives');
/* open ones always, finished ones of the last weeks */
function rvWatch() {
  if (rvOn || !canRv()) return; rvOn = true;
  const mix = () => { RCV = new Map([...rvB, ...rvA]); RCV.forEach((r, id) => { const p = rvPend.get(id); if (p) rvMg(r, JSON.parse(JSON.stringify(p))); if (!r.L) r.L = {} }); later() }, put = M => q => { M.clear(); q.docs.forEach(d => { if (d.id !== '_book' && BRS.includes(d.data().br)) M.set(d.id, Object.assign({id: d.id}, d.data())) }); mix() };
  un.push(rvCol().where('open', '==', 1).onSnapshot(put(rvA), qErr)); un.push(rvCol().where('upd', '>=', Date.now() - (rvMoney() ? 45 : 10) * 864e5).onSnapshot(put(rvB), qErr));
  if (rvMoney()) { un.push(rvCol().doc('_book').onSnapshot(d => { rvBook = d.exists ? d.data() : {}; later() }, () => {})); setTimeout(rvClean, 9000) }
}
async function rvLoadRecv() {
  const m = X.meta; if (!rvMoney() || !m || !m.recvAt || m.recvAt === rvRecvAt || rvLoadRecv.b) return; rvLoadRecv.b = 1;
  try { let c = await kGet('recv'); if (!c || !c.R || c.at !== m.recvAt) { const d = await fdb.collection('pos').doc('recv').get(); if (d.exists) { const x = d.data(), j = J(x.j, null); if (j) { c = {at: m.recvAt, R: {s: j.s || [], v: j.v || [], n: j.n || {}, from: x.from || ''}}; kSet('recv', c) } } } if (c && c.R) { rvRecv = c.R; rvRecvAt = c.at; later() } } catch (e) {} rvLoadRecv.b = 0;
}
/* what is typed or scanned shows at once and is saved a moment later, together */
function rvSet(r, ch, now) {
  rvMg(r, JSON.parse(JSON.stringify(ch))); rvPend.set(r.id, rvMg(rvPend.get(r.id) || {}, JSON.parse(JSON.stringify(ch)))); clearTimeout(rvT); if (now) return rvFlush(); rvT = setTimeout(rvFlush, 900);
}
async function rvFlush() {
  clearTimeout(rvT); const L = [...rvPend]; rvPend.clear();
  for (const [id, ch] of L) { ch.upd = Date.now(); const r = RCV.get(id); if (r) r.upd = ch.upd; try { await rvCol().doc(id).set(ch, {merge: true}) } catch (e) { dErr(e) } }
}
if (typeof window !== 'undefined') { window.addEventListener('pagehide', () => rvFlush()); document.addEventListener('visibilitychange', () => { if (document.hidden && rvPend.size) rvFlush() }) }
const rvLines = r => Object.entries(r.L || {}).filter(x => x[1]).map(([pid, l]) => Object.assign({pid}, l)), rvIt = l => X.byId.get(+l.pid) || {pid: 0, name: l.n || l.bc, bc: l.bc, img: ''}, rvPo = r => r.po && ORD.get(r.po) || null, rvPoQ = r => { const o = rvPo(r), m = new Map(); if (o) (o.lines || []).forEach(l => { const q = +(l.q || {})[r.br] || 0; if (q > 0) m.set(String(l.pid), (m.get(String(l.pid)) || 0) + q) }); return m };
const rvFull = r => rvLines(r).filter(l => (+l.q || 0) > 0 || ((r.P || {})[l.pid] || {}).iq > 0).sort((a, b) => (a.t || 0) - (b.t || 0)).map(l => Object.assign({}, l, {q: +l.q || 0}, (r.P || {})[l.pid] || {}));
/* the stock orders of HangPopok against all deliveries that Lee has: worked out again only when something changed */
const RV_ASK = 'https://script.google.com/macros/s/AKfycbywFutCnqh_qkxBTWiN1EoMiGBHLFKfFcygEEmwFcW3hbRkoUreNiHSwgC7g-gyIjla/exec';   /* the same question as in the Cycle Count app: only reads */
let rvHpC = {k: '', M: new Map()}, rvLv = new Map(), rvLvAt = {}, rvLvTry = {}, rvLvB = '', rvAskT = 0;
function rvHpM() {
  if (!rvRecv) return rvHpC.M; const A = [...RCV.values()].filter(r => RVS.indexOf(r.st) > 1), c = RCV.get(rvId), k = rvRecvAt + '|' + rvLv.size + JSON.stringify(rvLvAt) + A.map(r => r.id + (r.upd || 0) + r.st).join() + (c ? JSON.stringify([c.v, c.P, c.L]) : ''); if (k === rvHpC.k) return rvHpC.M;
  const live = new Map(rvLv); A.forEach(r => { if (r.hp && r.hp.t > rvRecvAt - 36e5 && !live.has(r.hp.c)) live.set(r.hp.c, {t: r.hp.t, by: r.hp.by, m: new Map(rvFull(r).filter(l => /^\d+$/.test(l.pid)).map(l => [+l.pid, +l.q]))}) });
  rvHpC = {k, M: RC.match(rvRecv, A.map(r => ({id: r.id, r, C: RC.calc(r.v, rvFull(r))})), live)}; return rvHpC.M;
}
const rvHpOf = r => rvHpM().get(r.id) || null, rvHpIn = r => { const o = rvHpOf(r); return !!(o && o.c && !o.old) }, rvHpNo = r => !!rvRecv && (r.st === 'acc' || r.st === 'paid') && !rvHpIn(r);   /* approved, but no stock order in HangPopok */
/* asks HangPopok now which stock orders were saved in the last 3 days (about 20 seconds). By itself at most every 10 minutes, and only when a delivery is not found */
async function rvHpAsk(br, now) {
  if (rvLvB || !rvRecv || !rvMoney() || !navigator.onLine || (!now && Date.now() - (rvLvTry[br] || 0) < 6e5)) return; const A = [...RCV.values()].filter(r => r.br === br && RVS.indexOf(r.st) > 1 && (now && r.id === rvId || r.at > Date.now() - 12 * 864e5)), P = [...new Set(A.flatMap(r => rvLines(r).map(l => +l.pid).filter(Boolean)))]; if (!P.length) return;
  rvLvB = br; rvLvTry[br] = Date.now(); later(); const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 9e4);
  try {
    const idToken = await firebase.auth().currentUser.getIdToken(), j = await (await fetch(RV_ASK, {method: 'POST', body: JSON.stringify({idToken, branch: br, what: 'moves', from: Date.now() - 3 * 864e5, pids: P}), signal: ac.signal})).json(); if (!j.ok) throw new Error(j.error || '');
    const N = new Map(); (j.moves || []).forEach(m => { if (m.k !== 'R') return; const x = N.get(m.d) || {t: m.t, by: m.by || '', m: new Map()}; x.m.set(+m.p, (x.m.get(+m.p) || 0) + m.q); N.set(m.d, x) }); N.forEach((x, c) => rvLv.set(c, x)); rvLvAt[br] = Date.now();
    rvHpM().forEach((o, id) => { const r = RCV.get(id); if (r && r.br === br && o && o.c && o.sv && !(r.hp && r.hp.c === o.c)) rvSet(r, {hp: {c: o.c, t: o.sv, by: o.by || ''}}) });
  } catch (e) { if (now) toast(T('rvHpE'), true) }
  clearTimeout(tm); rvLvB = ''; later();
}
function rvAskAll() { if (!rvRecv || rvLvB) return; const r = rvId && RCV.get(rvId), bad = x => RVS.indexOf(x.st) > 1 && x.at > Date.now() - 12 * 864e5 && !rvHpIn(x) && Date.now() - (rvLvTry[x.br] || 0) > 6e5, x = r ? bad(r) && r : [...RCV.values()].find(bad); if (x) rvHpAsk(x.br) }
function rvCalc(r) { const C = RC.calc(r.v, rvFull(r)), o0 = rvHpOf(r), o = o0 && o0.c && !o0.old ? o0 : null, K = RC.check(r, C, rvRecv, rvBook, o ? o.c : ''); return {C, K, o, J: RC.judge(r, C, K, rvBook, [...RCV.values()])} }
/* whose turn: staff count at their shop, the Store Manager confirms, Lee checks, Accounting pays what is due */
const rvMine = r => isGM() ? r.st === 'gm' : r.st === 'count' ? r.br === OUT && can('rv.count') && !can('rv.ok') : r.st === 'sm' ? r.br === OUT && can('rv.ok') : r.st === 'lee' ? can('rv.price') : r.st === 'acc' ? can('rv.pay') && (r.due || '') <= today() : false;
const rvSee = r => rvMoney() || r.br === OUT, rvCntN = () => [...RCV.values()].filter(rvMine).length;
const rvMulti = () => rvMoney() && BRS.length > 1;
const rvCan = r => r.st === 'count' ? can('rv.count') || can('rv.ok') : r.st === 'sm' ? can('rv.ok') : r.st === 'lee' ? can('rv.price') : r.st === 'gm' ? isGM() : r.st === 'acc' ? can('rv.pay') : false;
const rvTg = r => '<span class="tg ' + ({count: 'way', sm: 'near', lee: 'near', gm: 'now', acc: 'way', paid: 'ok'})[r.st] + '"><i></i>' + T('s_' + r.st) + '</span>';
const rvDueH = r => { if (r.st !== 'acc' || !r.due) return ''; const n = daysTo(r.due); return '<span class="tg ' + (n < 0 ? 'now' : n === 0 ? 'near' : 'mut') + '">' + (n < 0 ? nf(-n) + ' ' + T('rvDays') + ' ' + T('rvLate') : n === 0 ? T('rvToday') : n === 1 ? T('rvDue1') : dmy2(r.due)) + '</span>' };

/* ---------- the list ---------- */
function renderRcv() {
  rvLoadRecv(); if (rvMoney()) { clearTimeout(rvAskT); rvAskT = setTimeout(rvAskAll, 1500) } const m = $('#main'), key = rvId || 'list'; if (m._rv !== key) { m._rv = key; m._tab = '' }
  if (rvId === 'prices') return rvPricesP(); if (rvId) { const r = RCV.get(rvId); if (r) return rvPage(r); if (rvOn && rvA.size + rvB.size === 0) return setMain('<div class="emp">' + ic('clock', 28) + '<b>' + T('loading') + '</b></div>') }
  const A = [...RCV.values()].filter(r => rvSee(r) && (!rvF.br || r.br === rvF.br)), op = A.filter(r => r.st !== 'paid'), n = s => A.filter(r => r.st === s).length, my = A.filter(rvMine), mo = rvMoney();
  const F = [['', T('rvOpen'), op, 'prog'], ['my', T('rvMy'), my, 'bad']].concat(mo ? [['hp', T('rvHpN'), A.filter(rvHpNo), 'bad']] : [], RVS.map(s => [s, T('s_' + s), A.filter(r => r.st === s), ({count: 'blu', sm: 'warn', lee: 'warn', gm: 'bad', acc: 'blu', paid: 'good'})[s]])).filter(f => !f[0] || f[0] === rvF.st || f[2].length), cur = F.find(f => f[0] === rvF.st) || F[0];
  const L = cur[2].slice().sort((a, b) => rvMine(b) - rvMine(a) || (cur[0] === 'paid' ? (b.upd || 0) - (a.upd || 0) : (a.st === 'acc' && b.st === 'acc' ? (a.due < b.due ? -1 : 1) : (b.at || 0) - (a.at || 0)))), due = A.filter(r => r.st === 'acc'), dueT = due.filter(r => (r.due || '') <= today()), sm = X => X.reduce((t, r) => t + (r.res ? r.res.payCod : 0), 0);
  const acts = (mo ? '<a class="btn" href="#rcv/prices">▲ ' + T('rvUpP') + '</a>' : '') + (can('rv.count') || can('rv.ok') ? '<button type="button" class="btn pri" id="rvNew">' + ic('plus', 18) + T('rvNew') + '</button>' : '');
  setMain(layH(fsH(T('rvSt'), '<div class="sl">' + F.map(f => siH('data-rvf="' + f[0] + '"', f === cur, f[1], f[2].length, f[3])).join('') + '</div>') + (rvMulti() ? fsH(T('outlet'), '<div class="sl">' + [''].concat(BRS).map(b => siH('data-rvb="' + b + '"', rvF.br === b, b || T('rvAllO'), null, 'idle')).join('') + '</div>') : ''),
    headH(T('rcv') + lvH(), [rvMulti() ? null : outM()], acts) +
    heroH([{i: 'user', l: T('rvMy'), v: nf(my.length), s: '', at: 'data-rvf="my"', on: rvF.st === 'my'}, mo ? {i: 'receipt', l: T('rvPay') + ' · ' + T('rvToday'), v: usd0(sm(dueT)), s: nf(dueT.length) + ' / ' + nf(due.length), at: 'data-rvf="acc"', on: rvF.st === 'acc'} : {i: 'clock', l: T('s_sm'), v: nf(n('sm')), s: '', at: 'data-rvf="sm"', on: rvF.st === 'sm'}, mo ? {i: 'warn', l: T('rvHpN'), v: rvRecv ? nf(A.filter(rvHpNo).length) : '–', s: '', at: 'data-rvf="hp"', on: rvF.st === 'hp'} : {i: 'ok', l: T('s_paid'), v: nf(n('paid')), s: '', at: 'data-rvf="paid"', on: rvF.st === 'paid'}]) +
    lhH(cur[1], L.length) + '<div class="list">' + (L.length ? tblH([[T('rvSup')], [T('outlet')], [T('rvRec')], [T('rvSum'), 'n'], mo ? [T('rvPay'), 'n'] : null, [T('rvSt')]].filter(Boolean), L.map(r => { const l = rvLines(r), v = r.v || {}, up = r.res && r.res.up;
      return '<tr data-k="' + esc(r.id) + '" data-rv="' + esc(r.id) + '"' + (rvMine(r) ? ' class="rvM"' : '') + '><td><b>' + esc(r.sup || '–') + '</b><small class="rvs1">' + esc([v.no, r.pn ? poN(r.pn, r.br) : ''].filter(Boolean).join(' · ')) + '</small></td><td>' + esc(r.br) + '</td><td>' + at(r.at) + '<div class="hint">' + esc(r.by || '') + '</div></td><td class="n"><b>' + nf(l.length) + '</b><div class="hint">' + nf(l.reduce((t, x) => t + (+x.q || 0), 0)) + ' ' + T('rvPcs') + '</div></td>' + (mo ? '<td class="n">' + (r.res ? '<b>' + usd(r.pay ? r.pay.a : r.res.payCod) + '</b>' : '–') + '</td>' : '') +
        '<td><div class="tags">' + rvTg(r) + rvDueH(r) + (mo ? rvHpG(r) : '') + (mo && up ? '<span class="tg now">▲ ' + nf(up) + '</span>' : '') + (r.pay ? '<span class="tg mut">' + esc(r.pay.m === 'Other' ? r.pay.mn || 'Other' : r.pay.m) + '</span>' : '') + '</div></td></tr>' })) : '<div class="emp">' + ic('truck', 28) + '<b>' + T('nothing') + '</b></div>') + '</div>'));
}
/* a new delivery: one box finds the order on the way (number of the PO or company), and the company without a PO. With r: correct the company of this delivery */
function rvNewB(r) {
  const M = r ? [r.br] : BRS.filter(b => OUTS.includes(b)), S = supNames(), P = br => shopOrders().filter(o => (o.st === 'ordered' || r && o.id === r.po) && (o.lines || []).some(l => +(l.q || {})[br] > 0)); let br = M.includes(OUT) ? OUT : M[0], q = '';
  box('<h3>' + T(r ? 'rvSupC' : 'rvNewT') + '</h3>' + (M.length > 1 ? '<div class="rvb" id="rvNB">' + M.map(b => '<button type="button" data-b="' + b + '" aria-pressed="' + (b === br) + '">' + esc(b) + '</button>').join('') + '</div>' : '') + '<form id="rvNF"><input class="in" name="s" type="search" autocomplete="off" enterkeyhint="go" placeholder="' + esc(T('rvFindP')) + '" aria-label="' + esc(T('rvFindP')) + '"></form><div class="rvo" id="rvNO"></div>');
  const list = () => {
    const n = q.toLowerCase().trim(), num = n.replace(/^po[\s.:-]*/, ''), dg = /^\d+$/.test(num), O = P(br).filter(o => !n || (dg ? String(poS(o.no, br)).includes(num) : (o.sup + ' ' + poN(o.no || '', br)).toLowerCase().includes(n))), W = n.length > 1 && !dg ? S.filter(x => x.toLowerCase().includes(n)).slice(0, 8) : [];
    $('#rvNO').innerHTML = (O.length ? '<p class="rvh">' + T('rvPoH') + '</p>' + O.map(o => { const L = o.lines.filter(l => +(l.q || {})[br] > 0), busy = !r && [...RCV.values()].find(x => x.po === o.id && x.br === br && x.st === 'count'); return '<button type="button" data-o="' + esc(o.id) + '"><b>' + esc(o.sup || '–') + '</b><span>' + esc(poN(o.no || '', br)) + ' · ' + nf(L.length) + ' ' + T('products') + (busy ? ' · ' + T('s_count') : '') + '</span></button>' }).join('') : dg ? '<p class="hint">' + T('rvNoneN') + '</p>' : n ? '' : '<p class="hint">' + T('rvNoneW') + '</p>') +
      (W.length || n.length > 1 && !dg ? '<p class="rvh">' + T('rvNoPo') + '</p>' + W.map(x => '<button type="button" data-s="' + esc(x) + '"><b>' + esc(x) + '</b></button>').join('') + (W.length ? '' : '<button type="button" data-s="' + esc(q.trim()) + '"><b>“' + esc(q.trim()) + '”</b><span>' + T('rvNewS') + '</span></button>') : '');
  };
  const go = (sup, o) => {
    if (r) { closeBox(); return rvSet(r, {sup, po: o ? o.id : null, pn: o ? o.no || '' : null}), render() }
    const g = o && [...RCV.values()].find(x => x.po === o.id && x.br === br && x.st === 'count'); closeBox(); if (g) return rvGo(g.id);
    const now = Date.now(), id = br.split('-')[0] + '_' + now.toString(36) + Math.random().toString(36).slice(2, 5), n = {br, sup, st: 'count', open: 1, at: now, by: ME.name, byId: mineId, upd: now, L: {}, log: [{st: 'count', by: ME.name, at: now, note: ''}]}; if (o) { n.po = o.id; n.pn = o.no || '' } const x = Object.assign({id}, n); rvA.set(id, x); RCV.set(id, x); rvCol().doc(id).set(n).catch(dErr); rvGo(id) };
  const F = $('#rvNF'), pick = b => { if (b.dataset.o) { const o = ORD.get(b.dataset.o); if (o) go(o.sup || '', o) } else go(b.dataset.s, null) };
  F.s.addEventListener('input', () => { q = F.s.value; list() }); F.addEventListener('submit', e => { e.preventDefault(); const B = [...$('#rvNO').querySelectorAll('[data-o],[data-s]')], n = q.trim().toLowerCase(), x = B.filter(b => b.dataset.o).length === 1 ? B[0] : B.find(b => b.dataset.s && b.dataset.s.toLowerCase() === n && S.includes(b.dataset.s)); if (x) pick(x) });
  $('#rvNO').addEventListener('click', e => { const b = e.target.closest('[data-o],[data-s]'); if (b) pick(b) });
  const nb = $('#rvNB'); if (nb) nb.addEventListener('click', e => { const b = e.target.closest('[data-b]'); if (!b) return; br = b.dataset.b; nb.querySelectorAll('[data-b]').forEach(x => x.setAttribute('aria-pressed', x === b)); list() });
  list(); if (innerWidth > 700) F.s.focus();
}
/* a popup that closes goes one step back in the history first; the new page comes after that */
function rvGo(id) { const go = () => { rvLast = ''; rvKb = false; const h = id ? '#rcv/' + id : '#rcv'; if (location.hash === h) route(); else location.hash = h }; if (!bxBack) return go(); let t = 0; const f = () => { clearTimeout(t); window.removeEventListener('popstate', f); setTimeout(go, 0) }; window.addEventListener('popstate', f); t = setTimeout(f, 500) }

/* ---------- one delivery ---------- */
const rvBar = (r, acts) => headH(esc(r.sup || '–') + (rvMine(r) || isGM() && r.st !== 'paid' ? ' <button type="button" class="rvpen" data-rva="sup" aria-label="' + esc(T('rvSupC')) + '" title="' + esc(T('rvSupC')) + '">' + ic('pen', 17) + '</button>' : ''), [['home', '', esc(r.br)], r.pn ? ['receipt', '', esc(poN(r.pn, r.br))] : null, (r.v || {}).no ? ['file', T('rvInv'), esc(r.v.no)] : null, ['clock', '', at(r.at)]], acts);
function rvSteps(r) {
  const i = RVS.indexOf(r.st), by = s => { const x = (r.log || []).slice().reverse().find(l => l.st === s && !l.bk); return x ? '<span>' + esc(x.by) + '</span> <span>' + dmy(ymd(x.at)).slice(0, 5) + ' ' + hm(x.at) + '</span>' : '' }, nd = (n, name, on, ok, s) => '<div class="' + (ok ? 'ok' : on ? 'on' : '') + '"><i>' + (ok ? ic('ok', 17) : n) + '</i><b>' + name + '</b><span>' + (s || '') + '</span></div>';
  return '<div class="wst rvw">' + nd(1, T('n_count'), i === 0, i > 0, i > 0 ? by('sm') || by('lee') : esc(r.by || '')) + nd(2, T('n_sm'), i === 1, i > 1, i > 1 ? by('lee') : '') + nd(3, r.st === 'gm' ? T('s_gm') : T('n_lee'), i === 2 || i === 3, i > 3, i > 3 ? by('acc') : '') + nd(4, T('n_acc'), i === 4, i > 4, i > 4 ? by('paid') : r.st === 'acc' && r.due ? T('rvBy') + ' ' + dmy2(r.due) : '') + '</div>';
}
const rvBkN = r => { const x = (r.log || []).slice(-1)[0]; return x && x.bk && x.note ? '<div class="note">' + ic('warn') + '<span><b>' + esc(x.by) + '</b>: “' + esc(x.note) + '”</span></div>' : '' };
function rvPage(r) {
  if (!rvSee(r)) return setMain('<div class="emp">' + T('nothing') + '</div>'); rvLoadPics(r.id); const me = rvCan(r), back = '<button type="button" class="btn rvbk" data-rva="list" aria-label="' + esc(T('rvBack')) + '">‹</button>', del = isGM() || (r.st === 'count' && (r.byId === mineId || can('rv.ok'))) ? '<button type="button" class="btn dang rvic" data-rva="del" aria-label="' + esc(T('rvDel')) + '" title="' + esc(T('rvDel')) + '">' + ic('trash', 18) + '</button>' : '', bk = '<button type="button" class="btn" data-rva="bk">' + ic('undo', 18) + T('rvBkB') + '</button>', B = (k, t, i) => '<button type="button" class="btn pri" data-rva="' + k + '">' + ic(i || 'ok', 18) + t + '</button>';
  let body = '', acts = '', cls = '';
  if (r.st === 'count' && me) { body = rvCountH(r); acts = back + del + B('next', T(can('rv.ok') ? 'rvToLee' : 'rvToSm'), 'arr') }
  else if (r.st === 'sm' && me) { body = rvSmH(r); acts = back + del + bk + B('next', T('rvToLee'), 'arr') }
  else if (r.st === 'lee' && me) { const Z = rvCalc(r); body = rvLeeH(r, Z); acts = back + del + bk + B('next', T(Z.J.gm && !isGM() ? 'rvToGm' : 'rvToAcc'), 'arr'); cls = ' wd' }
  else if (r.st === 'gm' && rvMoney()) { body = rvGmH(r); acts = back + del + (me ? bk + B('next', T('rvGmOk')) : ''); cls = ' wd' }
  else if (r.st === 'acc' && me) { body = rvAccH(r); acts = back + del + bk + B('next', T('rvPaidB')); cls = ' wd' }
  else { body = rvSumH(r); acts = back + del; cls = rvMoney() ? ' wd' : '' }
  setMain('<div class="rvx' + cls + '">' + rvBar(r, acts) + rvSteps(r) + rvBkN(r) + body + '</div>'); if (r.st === 'count' && me) rvFoc();
}
const rvQ = l => { const k = +l.k || 1, q = +l.q || 0; return k > 1 && q >= k ? ' · ' + n1(q / k) + ' ' + T('rvCtn') : '' };
const rvPhH = (r, k, ed) => { const P = (rvPics.get(r.id) || []).filter(p => p.k === k); return '<div class="rvp">' + P.map(p => '<span><button type="button" data-rvz="' + p.id + '"><img src="' + p.d + '" alt=""></button>' + (ed ? '<button type="button" class="rvpx" data-rvpx="' + p.id + '" aria-label="' + esc(T('rvRm')) + '">' + ic('x', 14) + '</button>' : '') + '</span>').join('') + (ed ? '<label class="rvpa">' + ic('cam', 24) + '<b>' + (rvJob ? T('rvSaving') : P.length ? T('rvAddPh') : T(k === 'pay' ? 'rvShot' : 'rvPh')) + '</b><input type="file" accept="image/*" multiple data-rvph="' + k + '"></label>' : '') + '</div>' };

/* 1. the staff count: scan, scan, scan. How many were ordered is not shown, so everybody really counts */
function rvCountH(r) {
  const L = rvLines(r).sort((a, b) => (b.t || 0) - (a.t || 0)), po = rvPoQ(r), c = rvLast && r.L[rvLast] ? Object.assign({pid: rvLast}, r.L[rvLast]) : null, left = [...po.keys()].filter(p => !r.L[p]), o = rvPo(r), fr = o ? freeOf(o) : [];
  const card = c ? '<div class="rvc" data-k="cur' + c.pid + '">' + picH(rvIt(c), 'big') + '<div><b>' + esc(rvIt(c).name) + '</b><small>' + esc(c.bc || '') + ((+c.k || 1) > 1 ? ' · 1 ' + T('rvCtn') + ' = ' + c.k + ' ' + T('rvPcs') : '') + '</small>' + (po.size && !po.has(c.pid) ? '<span class="tg near">' + T('rvNotPo') + '</span>' : '') + '</div>' +
    '<div class="stp"><button type="button" data-rq="-1" aria-label="−">−</button><input class="in" id="rvq_' + c.pid + '" data-rvq="' + c.pid + '" type="number" inputmode="numeric" min="0" aria-label="' + esc(T('qty')) + '" value="' + (+c.q || 0) + '"><button type="button" data-rq="1" aria-label="+">+</button></div><div class="rvk">' + ((+c.k || 1) > 1 ? '<button type="button" class="btn" data-rq="' + c.k + '">+ 1 ' + T('rvCtn') + '</button>' : '') + '<button type="button" class="btn' + (c.dm ? ' dang' : '') + '" data-rva="dm">' + T('rvDmg') + (c.dm ? ' ' + nf(c.dm) : '') + '</button><button type="button" class="btn dang" data-rva="rm" aria-label="' + esc(T('rvRm')) + '">' + ic('trash', 18) + '</button></div></div>' : '';
  return '<div class="rvsc"><label class="qs">' + ic('scan') + '<input id="rvS" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="' + (rvKb ? 'text' : 'none') + '" enterkeyhint="done" placeholder="' + esc(T(rvKb ? 'rvType' : 'rvScan')) + '" aria-label="' + esc(T('rvScan')) + '"></label><button type="button" class="btn rvic" data-rva="kb" aria-pressed="' + rvKb + '" aria-label="' + esc(T('rvType')) + '" title="' + esc(T('rvType')) + '">' + ic('search', 18) + '</button>' + (canScan() && matchMedia('(pointer:coarse)').matches ? '<button type="button" class="btn rvic" data-rva="cam" aria-label="' + esc(T('scan')) + '">' + ic('cam', 20) + '</button>' : '') + '</div>' + card +
    '<div class="rvcols"><section>' + lhH(T('rvList'), L.length, '<b class="rvtot">' + nf(L.reduce((t, l) => t + (+l.q || 0), 0)) + ' ' + T('rvPcs') + '</b>') + (L.length ? '<div class="tw rvl">' + L.map(l => '<button type="button" data-k="l' + esc(l.pid) + '" data-rvl="' + esc(l.pid) + '" class="' + (l.pid === rvLast ? 'on' : '') + '">' + rvIm(l) + '<span><b>' + esc(rvIt(l).name) + '</b><small>' + esc(l.bc || '') + (l.dm ? ' · <i class="red">' + T('rvDmg') + ' ' + nf(l.dm) + '</i>' : '') + (po.size && !po.has(l.pid) ? ' · <i class="amb">' + T('rvNotPo') + '</i>' : '') + '</small></span><em>' + nf(l.q) + '</em></button>').join('') + '</div>' : '<div class="emp rve">' + ic('scan', 28) + '<b>' + T('rvEmpty') + '</b></div>') + '</section>' +
    '<section>' + lhH(T('rvPh')) + rvPhH(r, 'inv', true) + (fr.length ? '<div class="note rvf1">' + ic('gift') + '<span><b>' + T('rvFrG') + '</b><br>' + fr.map(f => esc(f.name)).join('<br>') + '</span></div>' : '') + (left.length && L.length ? '<details class="rvd"><summary>' + T('rvLeft') + ' <b>' + nf(left.length) + '</b></summary>' + left.map(p => '<div>' + esc((X.byId.get(+p) || {}).name || p) + '</div>').join('') + '</details>' : '') + '</section></div>';
}
const rvIm = l => { const it = rvIt(l); return '<span class="pic">' + (it.img ? '<img src="' + esc(it.img) + '" alt="" loading="lazy">' : ic('cube', 20)) + '</span>' };
/* 2. the Store Manager: ordered, counted, difference */
function rvSmH(r) {
  const po = rvPoQ(r), L = rvLines(r), P = L.concat([...po.keys()].filter(p => !r.L[p]).map(p => ({pid: p, q: 0, no: 1, n: (X.byId.get(+p) || {}).name || p, bc: (X.byId.get(+p) || {}).bc || '', k: 1})));
  return tblH([[T('prodsH')], po.size ? [T('rvOrd'), 'n'] : null, [T('rvCnt'), 'n'], po.size ? [T('rvDif'), 'n'] : null].filter(Boolean), P.map(l => { const o = po.get(l.pid) || 0, q = +l.q || 0, d = q - o, c0 = l.c0 != null && l.c0 !== q;
    return '<tr data-k="' + esc(l.pid) + '"' + (l.no ? ' class="rvn"' : '') + '><td>' + pcH(rvIt(l), esc(l.bc || '') + rvQ(l), (l.dm ? '<div class="hint red">' + T('rvDmg') + ' ' + nf(l.dm) + '</div>' : '') + (l.no ? '<div class="hint red">' + T('rvNotC') + '</div>' : '')) + '</td>' + (po.size ? '<td class="n">' + (o ? nf(o) : '–') + '</td>' : '') + '<td class="n"><span class="stp"><button type="button" data-rs="-1" data-p2="' + esc(l.pid) + '" aria-label="−">−</button><input class="in" id="rvq_' + esc(l.pid) + '" data-rvq="' + esc(l.pid) + '" type="number" inputmode="numeric" min="0" aria-label="' + esc(T('rvCnt')) + '" value="' + q + '"><button type="button" data-rs="1" data-p2="' + esc(l.pid) + '" aria-label="+">+</button></span>' + (c0 ? '<div class="hint">' + T('rvWas') + ' ' + nf(l.c0) + '</div>' : '') + '</td>' +
      (po.size ? '<td class="n">' + (!o ? '<b class="amb">' + T('rvNotPo') + '</b>' : d ? '<b class="' + (d < 0 ? 'red' : 'blu2') + '">' + (d > 0 ? '+' : '−') + nf(Math.abs(d)) + '</b>' : '<span class="rvok">' + ic('ok', 16) + T('rvSame') + '</span>') + '</td>' : '') + '</tr>' })) + '<div>' + lhH(T('rvPh')) + rvPhH(r, 'inv', true) + '</div>';
}
/* the photo beside the numbers: a press makes it big, the mouse moves it */
function rvPane(r, k) {
  const P = (rvPics.get(r.id) || []).filter(p => p.k === (k || 'inv')); if (!P.length) return '<div class="rvpane"><div class="emp">' + ic('cam', 28) + '<b>' + (rvPics.has(r.id) ? T('rvPh') + ' –' : T('loading')) + '</b></div></div>'; const i = Math.min(rvZ, P.length - 1);
  return '<div class="rvpane">' + (P.length > 1 ? '<div class="rvb">' + P.map((p, j) => '<button type="button" data-rvi="' + j + '" aria-pressed="' + (j === i) + '">' + (j + 1) + '</button>').join('') + '</div>' : '') + '<div class="rvimg" data-k="im' + P[i].id + '"><img src="' + P[i].d + '" alt="' + esc(T('rvPh')) + '"></div></div>';
}
const rvIn = (at, v, ph, w) => '<input class="in rvn1" ' + at + ' inputmode="decimal" autocomplete="off" value="' + (v == null ? '' : esc(v)) + '" placeholder="' + (ph || '') + '"' + (w ? ' style="width:' + w + 'px"' : '') + '>';
const rvN3 = n => '$' + (+n || 0).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 3});
const rvDf = x => usd(Math.abs(RC.r2(x.each) - RC.r2(x.ref.n)));   /* the difference of the two prices as they are shown */
function rvLastH(x, r) {
  if (x.free) return '<span class="tg ok">' + T('rvFree') + '</span>'; if (!x.ref) return '<span class="hint">' + T('rvFirst') + '</span>';
  return '<button type="button" class="rvh1" data-rvh="' + x.pid + '"><b>' + usd(x.ref.n) + '</b><small>' + dmy2(ymd(x.ref.t)).slice(0, 5) + (x.ref.ok ? ' · ' + T('rvAppr') : '') + '</small></button>' + (x.up ? '<div class="rvup">▲ ' + rvDf(x) + ' ' + T('rvMoreW') + ' (' + n1(x.pc) + '%)</div>' : x.down ? '<div class="rvdn">▼ ' + rvDf(x) + ' ' + T('rvLessW') + '</div>' : x.set ? '<div class="rvok">' + ic('ok', 14) + T('rvSame') + '</div>' : '');
}
function rvChk(Z) {
  const {C, K, J: j} = Z, v = C, no = K.filter(x => !x.set).length, sh = K.filter(x => x.short), ov = K.filter(x => x.over), upA = j.up.reduce((t, x) => t + x.up * x.iq, 0), upO = j.up.filter(x => !x.l.r).length, c = (st, h, t) => '<div class="rvq ' + st + '"><i>' + ic(st === 'ok' ? 'ok' : st === 'bad' ? 'warn' : 'clock', 18) + '</i><b>' + h + '</b><span>' + t + '</span></div>';
  return '<div class="rvqs">' + c(sh.length ? (sh.every(x => x.l.s) ? 'warn' : 'bad') : 'ok', T('kPcs'), sh.length ? nf(sh.reduce((t, x) => t + x.short, 0)) + ' ' + T('rvPcs') + ' ' + T('kShort') : ov.length ? '+' + nf(ov.reduce((t, x) => t + x.over, 0)) + ' ' + T('rvPcs') : T('kSameC')) +
    c(no ? 'wait' : j.up.length ? (upO ? 'bad' : 'warn') : 'ok', T('kPrice'), no ? T('kType') : j.up.length ? nf(j.up.length) + ' ' + T('kUpN') + ' · +' + usd(upA) : K.some(x => x.ref) ? T(K.some(x => x.down) ? 'kLower' : 'kSameL') : T('rvFirst')) +
    c(no ? 'wait' : j.less ? 'warn' : 'ok', T('kDisc'), no ? '–' : j.less ? T('kLess') + ': ' + n2(+j.t[j.less]) + '% → ' + n2(+(rvCur().v || {})[j.less] || 0) + '%' : j.t ? T('kSameL') : T('rvFirst')) +
    c(j.diff == null ? 'wait' : j.totOk ? 'ok' : 'bad', T('kTot'), j.diff == null ? T('kTypeT') : j.totOk ? usd(C.tot) : usd(Math.abs(j.diff)) + ' ' + T('kDiff')) + '</div>';
}
const rvCur = () => RCV.get(rvId) || {};
/* 3. Lee: the numbers of the invoice beside its photo */
function rvLeeH(r, Z) {
  const {C, K, o, J: j} = Z, v = r.v || {}, ld = v.ld || K.some(x => x.l.dc > 0), OT = v.ot || [], D = [0, 3, 7, 14, 30], dy = v.days == null || v.days === '' ? null : +v.days, od = dy != null && !D.includes(dy) || v.do1, seg = (at, A, cur) => '<div class="rvb">' + A.map(a => '<button type="button" ' + at + '="' + a[0] + '" aria-pressed="' + (a[0] === cur) + '">' + a[1] + '</button>').join('') + '</div>';
  const dcs = [+v.dp > 0 ? '−' + n2(+v.dp) + '%' : '', +v.cp > 0 ? '−' + n2(+v.cp) + '% COD' : ''].filter(Boolean).join(' '), rd = rvRd && rvRd.id === r.id ? rvRd : null, row = (l, m, a, cls) => '<div class="rvr' + (cls ? ' ' + cls : '') + '"><span>' + l + '</span><span>' + (m || '') + '</span><b>' + a + '</b></div>';
  const T1 = tblH([[T('prodsH')], [T('rvCnt'), 'n'], [T('rvIq'), 'n'], [T('rvU'), 'n'], ld ? [T('rvDc'), 'n'] : null, [T('rvAm'), 'n'], [T('rvNet'), 'n'], [T('rvLast'), 'n']].filter(Boolean), K.map(x => '<tr data-k="' + esc(x.pid) + '"' + (x.up && !x.l.r || x.short && !x.l.s ? ' class="rvbad"' : '') + '><td>' + pcH(rvIt(x.l), esc(x.l.bc || ''),
      (x.up && x.iq ? '<div class="rvan">' + ['new', 'old'].map(k => '<button type="button" data-vr="' + k + '" data-p2="' + esc(x.pid) + '" aria-pressed="' + (x.l.r === k) + '">' + T(k === 'new' ? 'rvNewP' : 'rvOldP') + (k === 'old' ? ' −' + usd(x.up * x.iq) : '') + '</button>').join('') + '</div>' : '') + (x.short ? '<div class="rvan">' + ['off', 'cn'].map(k => '<button type="button" data-vs="' + k + '" data-p2="' + esc(x.pid) + '" aria-pressed="' + (x.l.s === k) + '">' + nf(x.short) + ' ' + T('rvPcs') + ': ' + T(k === 'off' ? 'rvOffS' : 'rvCnS') + '</button>').join('') + '</div>' : '')) + '</td><td class="n">' + nf(x.l.q) + '</td><td class="n">' + rvIn('id="vi_' + x.pid + '" data-vi="' + esc(x.pid) + '"', x.iq, '', 64) + '</td><td class="n">' + rvIn('id="vu_' + x.pid + '" data-vu="' + esc(x.pid) + '"', x.l.u, '0.00', 84) + '</td>' + (ld ? '<td class="n">' + rvIn('id="vc_' + x.pid + '" data-vc="' + esc(x.pid) + '"', x.l.dc || '', '0', 58) + '</td>' : '') +
      '<td class="n">' + (x.set ? usd(x.a - x.d) : '–') + '</td><td class="n">' + (x.set ? '<b class="' + (x.up ? 'red' : '') + '">' + usd(x.each) + '</b>' + (dcs && !x.free ? '<div class="hint">' + dcs + '</div>' : '') : '–') + '</td><td class="n">' + rvLastH(x, r) + '</td></tr>'));
  const S = '<div class="box2 rvsum"><div class="rv2"><label class="fld">' + T('rvNo') + '<input class="in" id="v_no" data-v="no" autocomplete="off" value="' + esc(v.no || '') + '"></label><label class="fld">' + T('rvD') + '<input class="in" id="v_d" data-v="d" type="date" value="' + esc(v.d || '') + '"></label></div>' + (j.dup ? '<div class="note">' + ic('warn') + '<span><b>' + T('rvDup') + '</b> · ' + esc(j.dup.br) + ' · ' + at(j.dup.at) + ' · ' + T('s_' + j.dup.st) + '</span></div>' : '') +
    row(T('rvGross'), '', usd(C.aft)) + row(T('rvDp'), rvIn('id="v_dp" data-v="dp"', v.dp || '', '0', 62) + ' %', '−' + usd(C.dA)) + row(T('rvCod'), rvIn('id="v_cp" data-v="cp"', v.cp || '', '0', 62) + ' %' + (+v.cp > 0 ? seg('data-cm', [['inv', T('rvOnI')], ['pay', T('rvOnP')]], v.cm === 'pay' ? 'pay' : 'inv') : ''), C.onPay ? '<small>' + T('rvOnP') + '</small>' : '−' + usd(C.cA)) +
    OT.map((x, i) => row(T('o_' + x.k), '<input class="in rvn2" id="on_' + i + '" data-on="' + i + '" autocomplete="off" value="' + esc(x.n || '') + '" placeholder="' + (x.k === 'cn' ? 'CN no.' : esc(T('rvNote'))) + '">' + rvIn('id="oa_' + i + '" data-oa="' + i + '"', x.a || '', '0.00', 84) + '<button type="button" class="rvx1" data-ox="' + i + '" aria-label="' + esc(T('rvRm')) + '">' + ic('x', 15) + '</button>', (x.k === 'add' ? '+' : '−') + usd(x.a || 0))).join('') +
    '<div class="rvad">' + ['cn', 'nu', 'ds', 'add'].map(k => '<button type="button" data-oadd="' + k + '">' + ic('plus', 14) + T('o_' + k) + '</button>').join('') + (ld ? '' : '<button type="button" data-rva="ld">' + ic('plus', 14) + T('rvLdB') + '</button>') + '</div>' + row(T('rvTotO'), '', usd(C.tot), 'big') +
    row(T('rvTotI'), rvIn('id="v_tot" data-v="tot"', v.tot == null ? '' : v.tot, '0.00', 104), j.diff == null ? '' : j.totOk ? '<span class="rvok">' + ic('ok', 18) + '</span>' : '<span class="red">' + (j.diff > 0 ? '+' : '−') + usd(Math.abs(j.diff)) + '</span>', 'tot') + (j.diff != null && !j.totOk ? '<label class="rvtk"><input type="checkbox" data-v="tw"' + (v.tw ? ' checked' : '') + '>' + T('rvTw') + '</label>' : '') +
    (j.off ? row(T('rvOff'), '', '−' + usd(j.off), 'red') : '') + '<div class="fld">' + T('rvTerm') + '<div class="rvb wr">' + D.map(d => '<button type="button" data-dy="' + d + '" aria-pressed="' + (!od && dy === d) + '">' + (d ? d + ' ' + T('rvDays') : T('rvCodT')) + '</button>').join('') + '<button type="button" data-dy="x" aria-pressed="' + !!od + '">' + T('rvOth') + '</button>' + (od ? rvIn('id="v_days" data-v="days"', v.days, '0', 62) + ' ' + T('rvDays') : '') + '</div></div>' +
    '<div class="rvpay"><span>' + T('rvPay') + (dy != null ? '<small>' + T('rvBy') + ' ' + dmy2(RC.dueOf(v, v.d || ymd(r.at))) + '</small>' : '') + '</span><b>' + usd(j.payCod) + (C.onPay && C.cA ? '<small>' + T('rvNCod') + ' ' + usd(j.pay) + '</small>' : '') + '</b></div>' + rvHpH(r) + '</div>';
  const need = j.I.length ? '<div class="rvneed"><b>' + T('rvNeed') + '</b> ' + j.I.map(x => T('m_' + x.k)).join(' · ') + '</div>' : '';
  const read = '<div class="rvrd">' + (rd && rd.st === 'run' ? '<span class="rvpr"><i style="width:' + Math.round((rd.p || 0) * 100) + '%"></i></span><b>' + T(rd.dl ? 'rvReadL' : 'rvReadP') + '</b>' : '<button type="button" class="btn" data-rva="read">' + ic('file', 18) + T(r.rd ? 'rvReadA' : 'rvRead') + '</button>' + (rd && rd.m ? '<span class="' + (rd.bad ? 'amb' : 'rvok') + '">' + T(rd.m) + '</span>' : '')) + (j.up.length > 1 ? '<span class="rvall"><button type="button" class="btn sm" data-vall="new">' + T('rvAllN') + '</button><button type="button" class="btn sm" data-vall="old">' + T('rvAllM') + '</button></span>' : '') + '</div>';
  return rvChk(Z) + '<div class="rvg">' + rvPane(r) + '<div class="rvm">' + read + T1 + S + need + '</div></div>';
}
/* is it entered in HangPopok? green = the same, yellow = something is different, red = approved but not entered */
function rvHpH(r) {
  if (!rvRecv) return ''; const o = rvHpOf(r), nm = p => esc((X.byId.get(+p) || {}).name || (rvRecv.n[p] || [])[0] || p), done = r.st === 'acc' || r.st === 'paid', busy = rvLvB === r.br, ck = T('rvHpT') + ' ' + at(Math.max(rvRecvAt, rvLvAt[r.br] || 0));
  const bx = (c, i, h, t, b) => '<div class="rvhx ' + c + '">' + ic(i, 20) + '<div><b>' + h + '</b>' + t.filter(Boolean).map(x => '<span>' + x + '</span>').join('') + '</div>' + (b ? '<button type="button" class="btn sm" data-rva="hp"' + (busy ? ' disabled' : '') + '>' + T(busy ? 'rvHpW' : 'rvHpB') + '</button>' : '') + '</div>', dt = x => x.sv ? T('rvHpV') + ' ' + at(x.sv) + (x.by ? ' · ' + esc(x.by) : '') : dmy2(ymd(x.t)), md = o && o.may ? o.may.dif.filter(x => x.w && x.h).slice(0, 3) : [];
  if (!o || !o.c) return bx(done ? 'bad' : 'wait', done ? 'warn' : 'clock', T('rvHpN'), [md.length ? T('rvHpM') + ' ' + esc(o.may.c) + ' · ' + dmy2(ymd(o.may.t)) + ': ' + md.map(x => nf(x.h) + ' ' + T('rvPcs')).join(', ') : '', ck], 1);
  if (o.old) return bx('warn', 'warn', T('rvHpO') + ': ' + esc(o.c), [dt(o) + (o.a != null ? ' · ' + usd(o.a) : ''), ck], 1);
  const amt = o.cost != null && o.a != null && !o.same ? T('rvAmtH') + ': HangPopok <i>' + usd(o.a) + '</i> · ' + T('rvInv') + ' ' + usd(o.cost) : '';
  if (o.ex && !amt && !o.cs) return bx('ok', 'ok', T('rvHpY') + ': ' + esc(o.c), [o.same ? T('rvHpS') + ' ' + usd(o.a) : T('rvHpQ'), dt(o)]);
  return bx('warn', 'warn', T('rvHpX') + ': ' + esc(o.c), [dt(o)].concat(o.cs ? [T('rvSup') + ': ' + esc(o.cs)] : [], o.dif.slice(0, 12).map(x => nm(x.pid) + ': HangPopok <i>' + nf(x.h) + '</i> · ' + T('rvInv') + ' ' + nf(x.w)), amt, ck), 1);
}
/* the small mark in the list */
const rvHpG = r => { if (!rvRecv || RVS.indexOf(r.st) < 2) return ''; const o = rvHpOf(r); return rvHpIn(r) ? '<span class="tg ' + (o.ex && !o.cs && (o.cost == null || o.a == null || o.same) ? 'ok">HangPopok ✓ ' + esc(o.c) : 'near">HangPopok ≠ ' + esc(o.c)) + '</span>' : rvHpNo(r) ? '<span class="tg now">' + T('rvHpN') + '</span>' : '' };
/* 4. a higher price needs the General Manager */
function rvGmH(r) {
  const Z = rvCalc(r), up = Z.J.up.filter(x => x.l.r === 'new'), n = (r.log || []).slice(-1)[0];
  return '<div class="rvg nf">' + rvPane(r) + '<div class="rvm">' + lhH(T('rvUpH'), up.length, '<b class="red">+' + usd(up.reduce((t, x) => t + x.up * x.iq, 0)) + ' ' + T('rvMoreA') + '</b>') + (n && n.note ? '<div class="note">' + ic('user') + '<span><b>' + esc(n.by) + '</b>: “' + esc(n.note) + '”</span></div>' : '') +
    tblH([[T('prodsH')], [T('rvPcs'), 'n'], [T('rvUpB'), 'n'], [T('rvNewP'), 'n'], ['+', 'n']], up.map(x => '<tr data-k="' + x.pid + '"><td>' + pcH(rvIt(x.l), esc(x.l.bc || '')) + '</td><td class="n">' + nf(x.iq) + '</td><td class="n"><button type="button" class="rvh1" data-rvh="' + x.pid + '"><b>' + usd(x.ref.n) + '</b><small>' + dmy2(ymd(x.ref.t)).slice(0, 5) + '</small></button></td><td class="n"><b class="red">' + usd(x.each) + '</b></td><td class="n"><span class="rvup">+' + rvDf(x) + ' (' + n1(x.pc) + '%)</span></td></tr>')) + rvBrk(r) + '</div></div>';
}
/* what is paid and why, line by line */
function rvBrk(r) {
  const v = r.v || {}, C = RC.calc(v, rvFull(r)), s = r.res || {}, row = (a, b, c) => b ? '<div class="rvr' + (c ? ' ' + c : '') + '"><span>' + a + '</span><span></span><b>' + b + '</b></div>' : '';
  return '<div class="box2 rvsum">' + row(T('rvGross'), usd(C.aft)) + (C.dA ? row(T('rvDp') + (v.dp ? ' ' + n2(+v.dp) + '%' : ''), '−' + usd(C.dA)) : '') + (C.cA && !C.onPay ? row('COD ' + n2(+v.cp) + '%', '−' + usd(C.cA)) : '') + (v.ot || []).map(x => row(T('o_' + x.k) + (x.n ? ' ' + esc(x.n) : ''), (x.k === 'add' ? '+' : '−') + usd(x.a))).join('') + row(T('rvTotI'), usd(v.tot != null && v.tot !== '' ? v.tot : C.tot), 'big') + (s.off ? row(T('rvOff'), '−' + usd(s.off), 'red') : '') + (C.onPay && C.cA ? row('COD ' + n2(+v.cp) + '% · ' + T('rvOnP'), '−' + usd(C.cA)) : '') +
    '<div class="rvpay"><span>' + T('rvPay') + (r.due ? '<small>' + T('rvBy') + ' ' + dmy2(r.due) + '</small>' : '') + '</span><b>' + usd(s.payCod != null ? s.payCod : C.tot) + '</b></div>' + rvHpH(r) + '</div>';
}
/* 5. Accounting: how it was paid, with the screenshot */
function rvAccH(r) {
  const s = r.res || {}, p = rvPm.id === r.id ? rvPm : (rvPm = {id: r.id, m: '', cod: 1}), two = s.pay != null && s.payCod != null && s.pay - s.payCod > .004, late = r.due && daysTo(r.due) < 0 && (+(r.v || {}).cp > 0) && +(r.v || {}).days === 0, a = two && !p.cod ? s.pay : s.payCod, amt = p.a != null ? p.a : (+a || 0).toFixed(2);
  return '<div class="rvg nf">' + rvPane(r) + '<div class="rvm">' + rvBrk(r) + '<form class="box2 rvac" id="rvPF">' + (two ? '<div class="rvb">' + [[1, T('rvWCod') + ' ' + usd(s.payCod)], [0, T('rvNCod') + ' ' + usd(s.pay)]].map(x => '<button type="button" data-pc="' + x[0] + '" aria-pressed="' + (!!p.cod === !!x[0]) + '">' + x[1] + '</button>').join('') + '</div>' : '') + (late ? '<div class="note">' + ic('warn') + '<span>' + T('rvLateC') + '</span></div>' : '') +
    '<div class="fld">' + T('rvHow') + '<div class="rvmt">' + ['ABA', 'ACLEDA', 'Cash', 'Other'].map(m => '<button type="button" data-pm="' + m + '" aria-pressed="' + (p.m === m) + '">' + (m === 'Cash' ? T('rvCash') : m === 'Other' ? T('rvOth') : m) + '</button>').join('') + '</div>' + (p.m === 'Other' ? '<input class="in" id="p_mn" data-pf="mn" autocomplete="off" placeholder="' + esc(T('rvHow')) + '" value="' + esc(p.mn || '') + '">' : '') + '</div>' +
    '<div class="rv2"><label class="fld">' + T('rvAmt') + ' ($)<input class="in" id="p_a" data-pf="a" inputmode="decimal" autocomplete="off" value="' + esc(amt) + '"></label><label class="fld">' + T('rvNote') + '<input class="in" id="p_n" data-pf="note" maxlength="200" autocomplete="off" value="' + esc(p.note || '') + '"></label></div><div class="fld">' + T('rvShot') + (matchMedia('(pointer:fine)').matches ? ' <small class="hint">' + T('rvPaste') + '</small>' : '') + rvPhH(r, 'pay', true) + '</div></form></div></div>';
}
/* finished, or the turn of somebody else */
function rvSumH(r) {
  const L = rvLines(r), mo = rvMoney(), C = mo && r.v ? RC.calc(r.v, rvFull(r)) : null, by = C ? new Map(C.R.map(x => [x.pid, x])) : null, p = r.pay;
  const t = tblH([[T('prodsH')], [T('rvCnt'), 'n'], by ? [T('rvU'), 'n'] : null, by ? [T('rvNet'), 'n'] : null].filter(Boolean), L.map(l => { const x = by && by.get(l.pid); return '<tr data-k="' + esc(l.pid) + '"><td>' + pcH(rvIt(l), esc(l.bc || '') + rvQ(l), l.dm ? '<div class="hint red">' + T('rvDmg') + ' ' + nf(l.dm) + '</div>' : '') + '</td><td class="n"><b>' + nf(l.q) + '</b></td>' + (by ? '<td class="n">' + (x && x.l.u != null ? usd(x.l.u) : '–') + '</td><td class="n">' + (x && x.l.u != null ? usd(x.each) : '–') + '</td>' : '') + '</tr>' }));
  if (!mo) return t + '<div>' + lhH(T('rvPh')) + rvPhH(r, 'inv') + '</div>';
  return (p ? '<div class="rvdone">' + ic('ok', 24) + '<div><b>' + usd(p.a) + '</b><span>' + T('rvPaidM') + ' ' + esc(p.m === 'Other' ? p.mn || 'Other' : p.m) + ' · ' + esc(p.by) + ' · ' + at(p.at) + (p.note ? ' · “' + esc(p.note) + '”' : '') + '</span></div>' + rvPhH(r, 'pay') + '</div>' : '') + '<div class="rvg nf">' + rvPane(r) + '<div class="rvm">' + t + (r.res ? rvBrk(r) : '') + '</div></div>';
}
/* prices that went up: the last buy against the buy before, from the stock orders of HangPopok */
function rvPricesP() {
  const cut = Date.now() - rvF.w * 864e5, A = []; if (rvRecv) { if (!rvRecv.ix) { const m = rvRecv.ix = new Map(); rvRecv.v.forEach(v => v[3].forEach(l => { if (l[1] > 0 && l[2] / l[1] > .004) { if (!m.has(l[0])) m.set(l[0], []); m.get(l[0]).push({t: v[0], s: v[1], c: v[2], q: l[1], n: l[2] / l[1]}) } })); m.forEach(L => L.sort((a, b) => b.t - a.t)) }
    rvRecv.ix.forEach((L, pid) => { if (!L.length || L[0].t < cut) return; const S = RC.base(L.filter(x => x.s === L[0].s), packOf(X.byId.get(pid) || {}) || 0), b = S[0]; if (!b || b.t < cut) return; const day = ymd(b.t), a = S.find(x => ymd(x.t) !== day); if (!a) return; const d = b.n - a.n; if (d > Math.max(.006, a.n * .004)) A.push({pid, a, b, d, x: d * L.filter(x => ymd(x.t) === day && x.s === b.s).reduce((t, x) => t + x.q, 0)}) }) }
  A.sort((x, y) => y.x - x.x);
  setMain(layH(fsH(T('rvPw'), '<div class="sl">' + [30, 60, 90, 180].map(w => siH('data-rvw="' + w + '"', rvF.w === w, w + ' ' + T('rvDays'), null, 'idle')).join('') + '</div>'), headH(T('rvUpP'), [], '<button type="button" class="btn" data-rva="list">‹ ' + T('rcv') + '</button>') + lhH(T('prodsH'), A.length, '<b class="red">+' + usd(A.reduce((t, x) => t + x.x, 0)) + '</b>') +
    (rvRecv ? A.length ? tblH([[T('prodsH')], [T('rvSup')], [T('rvUpB'), 'n'], [T('rvUpL'), 'n'], ['+', 'n'], [T('rvUpX'), 'n']], A.slice(0, 200).map(x => { const it = X.byId.get(x.pid) || {pid: 0, name: (rvRecv.n[x.pid] || [])[0] || String(x.pid), bc: (rvRecv.n[x.pid] || [])[1] || ''}; return '<tr data-k="' + x.pid + '"><td>' + pcH(it, esc(it.bc || '')) + '</td><td>' + esc(rvRecv.s[x.b.s] || '–') + '</td><td class="n"><button type="button" class="rvh1" data-rvh="' + x.pid + '"><b>' + rvN3(x.a.n) + '</b><small>' + dmy2(ymd(x.a.t)).slice(0, 5) + '</small></button></td><td class="n"><b>' + rvN3(x.b.n) + '</b><div class="hint">' + dmy2(ymd(x.b.t)).slice(0, 5) + ' · ' + esc(x.b.c) + '</div></td><td class="n"><span class="rvup">+' + n1(x.d / x.a.n * 100) + '%</span></td><td class="n"><b class="red">' + usd(x.x) + '</b></td></tr>' })) : '<div class="emp">' + ic('ok', 28) + '<b>' + T('nothing') + '</b></div>' : '<div class="emp">' + ic('clock', 28) + '<b>' + T('loading') + '</b></div>')));
}
function rvHistB(pid) {
  const r = RCV.get(rvId), H = RC.hist(rvRecv, +pid, r ? r.sup : '', Date.now() + 864e5, '').slice(0, 12), it = X.byId.get(+pid) || {name: ''}, kx = r && RVS.indexOf(r.st) > 1 ? rvCalc(r).K.find(x => +x.pid === +pid) : null, rc = kx && kx.ref ? kx.ref.c : '';
  box('<h3>' + T('rvHist') + '</h3><p class="hint">' + esc(it.name) + '</p>' + (H.length ? '<div class="rvhs">' + H.map((h, i) => { const p = H[i + 1], d = p ? h.n - p.n : 0; return '<div' + (h.c === rc ? ' class="on"' : '') + '><span>' + dmy2(ymd(h.t)) + '</span><span>' + esc(h.c) + (h.c === rc ? ' <i class="tg ok">' + T('rvCmp') + '</i>' : '') + '</span><span>' + nf(h.q) + ' ' + T('rvPcs') + '</span><b class="' + (d > .006 ? 'red' : d < -.006 ? 'rvok' : '') + '">' + rvN3(h.n) + '</b></div>' }).join('') + '</div>' : '<div class="emp">' + T('rvFirst') + '</div>'));
}

/* ---------- photos: big until the prices are checked (the letters must be readable), small after that, deleted 180 days after the payment ---------- */
let rvPicUn = null, rvPicId = '';
const rvPc = () => fdb.collection('receivepics'), RV_KEEP = 180;
function rvLoadPics(id) { if (rvPicId === id) return; if (rvPicUn) rvPicUn(); rvPicId = id; rvZ = 0; rvBig = false; rvPicUn = id ? rvPc().where('rid', '==', id).onSnapshot(q => { rvPics.set(id, q.docs.map(d => Object.assign({id: d.id}, d.data())).sort((a, b) => a.at - b.at)); later(); rvAuto() }, qErr) : null }
let rvBig = false;
const rvImg = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('img')); i.src = src });
function rvJpg(im, max, lim) { let w = max, q = .74, d = ''; for (let i = 0; i < 9; i++) { const k = Math.min(1, w / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, c.width, c.height); d = c.toDataURL('image/jpeg', q); if (d.length <= lim) break; if (q > .5) q -= .08; else w *= .86 } return d }
async function rvAddPh(files, k) {
  const r = RCV.get(rvId), L = [...files].filter(f => /^image\//.test(f.type)).slice(0, 6); if (!r || !L.length) return; rvJob++; render();
  for (const f of L) { const u = URL.createObjectURL(f); try { const im = await rvImg(u), d = k === 'pay' ? rvJpg(im, 1300, 200000) : rvJpg(im, 2100, 900000), id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), p = {rid: r.id, k, d, at: Date.now(), by: ME.name}; rvPics.set(r.id, (rvPics.get(r.id) || []).concat([Object.assign({id}, p)])); rvPc().doc(id).set(p).catch(dErr) } catch (e) { toast(T('rvReadNo'), true) } URL.revokeObjectURL(u) }
  rvJob--; render();
}
async function rvSmall(id) { for (const p of (rvPics.get(id) || []).slice()) if (p.k === 'inv' && p.d.length > 260000) try { const d = rvJpg(await rvImg(p.d), 1400, 240000); if (d.length < p.d.length) await rvPc().doc(p.id).set({d}, {merge: true}) } catch (e) {} }
async function rvClean() {
  if (lsG('rv_clean') === today()) return; lsS('rv_clean', today());
  try { const q = await rvPc().where('at', '<', Date.now() - RV_KEEP * 864e5).limit(40).get(), seen = new Map(); for (const d of q.docs) { const id = d.data().rid; if (!seen.has(id)) { const r = await rvCol().doc(id).get(); seen.set(id, !r.exists || r.data().st === 'paid' && (r.data().pay || {}).at < Date.now() - RV_KEEP * 864e5) } if (seen.get(id)) await rvPc().doc(d.id).delete() } } catch (e) {}
}

/* ---------- the invoice reader, in this phone or computer ---------- */
let rvWk = null, rvSeq = 0;
function rvAuto() { const r = RCV.get(rvId); if (r && r.st === 'lee' && can('rv.price') && !isGM() && !r.rd && !rvRd && (r.v || {}).tot == null && innerWidth > 700 && (rvPics.get(r.id) || []).some(p => p.k === 'inv')) rvReadI(r) }
async function rvReadI(r) {
  if (rvRd && rvRd.st === 'run') return; const P = (rvPics.get(r.id) || []).filter(p => p.k === 'inv'), id = r.id; if (!P.length) return toast(T('rvPhN'), true);
  const S = rvRd = {id, st: 'run', p: 0, dl: 1}, tell = () => { if (rvId === id) later() }, end = (m, bad) => { S.st = ''; S.m = m; S.bad = bad; tell() }; render();
  try {
    if (!rvWk) rvWk = new Worker('lib/invoice-read.js?v=2'); const pages = [];
    for (let i = 0; i < P.length; i++) {
      const im = await rvImg(P[i].d), c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(im, 0, 0); const b = g.getImageData(0, 0, c.width, c.height).data.buffer, n = ++rvSeq;
      pages.push(await new Promise((ok, no) => { rvWk.onerror = () => no(new Error('worker')); rvWk.onmessage = e => { const m = e.data; if (m.prog != null) { S.dl = m.prog < 1 ? 1 : 0; S.p = m.prog < 1 ? m.prog : 0; return tell() } if (m.id !== n) return; if (m.err) return no(new Error(m.err)); if (m.page) return ok(m.page); S.dl = 0; S.p = (i + m.step) / P.length; tell() }; rvWk.postMessage({id: n, buf: b, w: c.width, h: c.height, words: 1}, [b]) }));
    }
    const x = RCV.get(id); if (!x) return; const L = rvLines(x).map(l => { const it = rvIt(l); return {pid: l.pid, q: +l.q || 0, codes: [l.bc, it.bc, it.bc2].filter(Boolean)} }), o = RC.pages(pages, L), ch = {P: {}, v: {}, rd: 1};
    Object.entries(o.P).forEach(([k, p]) => { ch.P[k] = {u: p.u, iq: p.iq, dc: p.dc || 0, r: null, s: null} });
    let ex = 0; o.extra.forEach(e => { const p = byCode(e.c); if (!p) return; const k = String(p.pid); if (o.P[k]) return; if (!x.L[k]) { (ch.L || (ch.L = {}))[k] = {n: p.name, bc: p.bc, k: packOf(p) || 1, q: 0, by: ME.name, t: Date.now()} } ch.P[k] = {u: e.u, iq: e.q, dc: 0, r: null, s: null}; ex++ });
    if (o.no) ch.v.no = o.no; if (o.d) ch.v.d = o.d; if (o.dp != null) ch.v.dp = o.dp; if (o.cp != null) { ch.v.cp = o.cp; ch.v.cm = o.cm || 'inv' } if (o.days != null) ch.v.days = o.days; if (o.tot != null) ch.v.tot = o.tot; if (o.ot.length) ch.v.ot = o.ot.map(z => ({k: z.k, n: z.n, a: z.a}));
    rvSet(x, ch, true); const got = Object.keys(o.P).length; end(!got && o.tot == null ? 'rvReadNo' : o.miss.length || o.tot == null ? 'rvReadS' : 'rvReadOk', !got || o.miss.length > 0 || o.tot == null);
  } catch (e) { if (rvWk) { try { rvWk.terminate() } catch (x) {} rvWk = null } end('rvReadNo', 1) }
}

/* ---------- the PDA: it types the code and presses Enter ---------- */
let rvAu = null, rvTy = 0;
function rvBeep(ok) { try { rvAu = rvAu || new (window.AudioContext || window.webkitAudioContext)(); const t = rvAu.currentTime, o = rvAu.createOscillator(), g = rvAu.createGain(); o.type = ok ? 'sine' : 'square'; o.frequency.value = ok ? 1320 : 220; g.gain.setValueAtTime(ok ? .25 : .2, t); g.gain.exponentialRampToValueAtTime(.001, t + (ok ? .12 : .45)); o.connect(g); g.connect(rvAu.destination); o.start(t); o.stop(t + (ok ? .13 : .46)) } catch (e) {} try { if (navigator.vibrate) navigator.vibrate(ok ? 40 : [120, 60, 120]) } catch (e) {} }
const rvOnC = () => { const r = tab === 'rcv' && RCV.get(rvId); return r && r.st === 'count' && rvCan(r) ? r : null };
function rvFoc() { const s = $('#rvS'), a = document.activeElement; if (s && a !== s && $('#dlg').hidden && (!a || !a.matches || !a.matches('input,textarea,select'))) s.focus({preventScroll: true}) }
function rvCode(c) {
  const r = rvOnC(); c = String(c || '').trim(); if (!r || !c) return; const z = s => bcKey(s || '').replace(/^0+/, ''), k = z(c), M = (X.prods || []).filter(p => k && (z(p.bc) === k || z(p.bc2) === k)), p = byCode(c);
  if (!p) { const u = Object.entries(r.L).find(x => x[1] && x[1].u && z(x[1].bc) === k); if (u) { rvPlus(r, u[0], 1); return rvBeep(true) } rvBeep(false);
    box('<h3>' + T('rvUnk') + '</h3><p class="hint">' + esc(c) + '</p><form id="rvUF"><label class="fld">' + T('rvUnkN') + '<input class="in" name="n" maxlength="120" required autocomplete="off"></label><label class="fld">' + T('qty') + '<input class="in" name="q" type="number" inputmode="numeric" min="1" value="1"></label><div class="dact"><button type="button" class="btn" data-close>' + T('cancel') + '</button><button class="btn pri">' + T('rvAdd') + '</button></div></form>');
    return $('#rvUF').addEventListener('submit', e => { e.preventDefault(); const id = 'x' + Date.now().toString(36), n = e.target.n.value.trim(), q = Math.max(1, Math.round(+e.target.q.value || 1)); closeBox(); rvLast = id; rvSet(r, {L: {[id]: {n, bc: c, k: 1, q, u: 1, by: ME.name, t: Date.now()}}}); render() }) }
  const ct = M.length > 0 && M.every(x => x.bp), n = ct ? packOf(p) || 1 : 1; rvPlus(r, String(p.pid), n, p); rvBeep(true);
}
function rvPlus(r, pid, n, p) { const l = r.L[pid]; rvLast = pid; rvSet(r, {L: {[pid]: l ? {q: (+l.q || 0) + n, t: Date.now(), by: ME.name} : {n: p.name, bc: p.bc, k: packOf(p) || 1, q: n, t: Date.now(), by: ME.name}}}); render() }
const rvNum = v => { const s = String(v == null ? '' : v).replace(/[$,\s]/g, ''); return s === '' || !isFinite(+s) ? null : +s };
const rvAsk = (h, ph, must) => new Promise(ok => { box('<h3>' + h + '</h3><form id="rvAF"><textarea class="in" name="t" maxlength="300"' + (must ? ' required' : '') + ' aria-label="' + esc(h) + '"></textarea><div class="dact"><button type="button" class="btn" data-close>' + T('cancel') + '</button><button class="btn pri">' + T('send') + '</button></div></form>'); $('#rvAF').t.focus(); $('#rvAF').addEventListener('submit', e => { e.preventDefault(); const v = e.target.t.value.trim(); closeBox(); ok(v || ' ') }) });

/* ---------- the next step ---------- */
function rvMove(r, st, ch, note, bk) { rvSet(r, Object.assign({st, open: st === 'paid' ? 0 : 1, log: (r.log || []).concat([Object.assign({st, by: ME.name, at: Date.now(), note: (note || '').trim()}, bk ? {bk: 1} : {})])}, ch || {}), true); toast(st === 'paid' ? T('s_paid') + ' ✓' : T('rvSent') + ' → ' + T('s_' + st)); rvGo('') }
async function rvNext(r) {
  const now = Date.now(), me = {by: ME.name, at: now};
  if (r.st === 'count') { const L = rvLines(r).filter(l => +l.q > 0 || +l.dm > 0); if (!L.length) return toast(T('rvCntN'), true); if (!(rvPics.get(r.id) || []).some(p => p.k === 'inv')) { const a = document.querySelector('.rvpa'); if (a) a.scrollIntoView({block: 'center'}); return toast(T('rvPhN'), true) } const ch = {L: {}}; L.forEach(l => { ch.L[l.pid] = {c0: +l.q || 0} }); return can('rv.ok') ? rvMove(r, 'lee', Object.assign(ch, {sm: me})) : rvMove(r, 'sm', ch) }
  if (r.st === 'sm') return rvMove(r, 'lee', {sm: me});
  if (r.st === 'lee') {
    const Z = rvCalc(r), j = Z.J; if (j.I.length) { render(); return toast(T('rvNeed') + ' ' + j.I.map(x => T('m_' + x.k)).join(' · '), true) }
    if (j.gm && !isGM()) { const n = await rvAsk(T('rvWhy'), '', true); return rvMove(r, 'gm', Object.assign({lee: me}, rvRes(r, Z)), n) } return rvOkd(r, Z, {lee: me});
  }
  if (r.st === 'gm') return rvOkd(r, rvCalc(r), {gm: me});
  if (r.st === 'acc') {
    const p = rvPm.id === r.id ? rvPm : {}, s = r.res || {}, want = !p.cod && s.pay != null ? s.pay : s.payCod, a = p.a != null ? rvNum(p.a) : want; if (!p.m || p.m === 'Other' && !(p.mn || '').trim()) return toast(T('rvHowN'), true); if (!(a > 0)) { const i = $('#p_a'); if (i) i.focus(); return }
    if (Math.abs(a - want) > .011 && !(p.note || '').trim()) { const i = $('#p_n'); if (i) i.focus(); return toast(T('rvAmtN'), true) } if (p.m !== 'Cash' && !(rvPics.get(r.id) || []).some(x => x.k === 'pay')) return toast(T('rvShotN'), true);
    const y = {a: RC.r2(a), m: p.m, at: now, by: ME.name, cod: p.cod ? 1 : 0}; if (p.m === 'Other') y.mn = p.mn.trim(); if ((p.note || '').trim()) y.note = p.note.trim(); return rvMove(r, 'paid', {pay: y});
  }
}
const rvRes = (r, Z) => ({due: RC.dueOf(r.v, (r.v || {}).d || ymd(r.at)), res: {tot: Z.C.tot, off: Z.J.off, pay: Z.J.pay, payCod: Z.J.payCod, up: Z.J.up.length, upA: RC.r2(Z.J.up.reduce((t, x) => t + x.up * x.iq, 0))}});
/* approved: these prices and discounts are what the next invoice of this company is compared with */
function rvOkd(r, Z, ch) {
  const b = {p: {}, t: {}}, v = r.v || {}; Z.K.forEach(x => { if (x.free || !(x.each > 0) || !/^\d+$/.test(x.pid) || x.l.r === 'old') return; b.p[x.pid] = {u: +x.l.u, n: Math.round(x.each * 1e4) / 1e4, at: Date.now(), by: ME.name, rid: r.id} }); b.t[RC.nrm(r.sup)] = {dp: +v.dp || 0, cp: +v.cp || 0, cm: v.cm || 'inv', days: +v.days || 0};
  rvCol().doc('_book').set(b, {merge: true}).catch(dErr); const id = r.id; rvMove(r, 'acc', Object.assign(ch, rvRes(r, Z))); rvSmall(id);
}
async function rvAct(k, r) {
  if (k === 'list') return rvGo(''); if (!r) return;
  if (k === 'next') return rvNext(r); if (k === 'read') return rvReadI(r); if (k === 'hp') return rvHpAsk(r.br, 1); if (k === 'sup') return rvNewB(r); if (k === 'ld') { rvSet(r, {v: {ld: 1}}); return render() }
  if (k === 'kb') { rvKb = !rvKb; render(); const s = $('#rvS'); s.blur(); return s.focus() } if (k === 'cam') return rvCam();
  if (k === 'bk') { const to = ({sm: 'count', lee: 'sm', gm: 'lee', acc: 'lee'})[r.st], n = await rvAsk(T('rvBkH'), '', true); return rvMove(r, to, {}, n, 1) } if (k === 're') return rvMove(r, 'acc', {}, '', 1);
  if (k === 'rm' && rvLast) { rvSet(r, {L: {[rvLast]: null}}); rvLast = ''; return render() }
  if (k === 'dm' && rvLast) { const l = r.L[rvLast], id = rvLast; box('<h3>' + T('rvDmg') + '</h3><p class="hint">' + esc(rvIt(Object.assign({pid: id}, l)).name) + '</p><form id="rvDF"><input class="in" name="q" type="number" inputmode="numeric" min="0" value="' + (l.dm || '') + '" aria-label="' + esc(T('rvDmg')) + '"><div class="dact"><button type="button" class="btn" data-close>' + T('cancel') + '</button><button class="btn pri">' + T('save') + '</button></div></form>'); $('#rvDF').q.focus(); return $('#rvDF').addEventListener('submit', e => { e.preventDefault(); const q = Math.max(0, Math.round(+e.target.q.value || 0)); closeBox(); rvSet(r, {L: {[id]: {dm: q}}}); render() }) }
  if (k === 'del') { box('<h3>' + T('rvDel') + '</h3><p class="hint">' + T('rvDelQ') + '</p><div class="dact"><button type="button" class="btn" data-close>' + T('cancel') + '</button><button type="button" class="btn dang" id="rvDelOk">' + T('rvDel') + '</button></div>'); return $('#rvDelOk').addEventListener('click', async () => { closeBox(); const id = r.id, P = (rvPics.get(id) || []).slice(); rvPend.delete(id); rvA.delete(id); rvB.delete(id); RCV.delete(id); rvGo(''); try { await rvCol().doc(id).delete(); for (const p of P) await rvPc().doc(p.id).delete() } catch (e) { dErr(e) } }) }
}
/* the camera of a phone instead of the PDA: it stays open, each new code counts */
async function rvCam() {
  let st = null; box('<h3>' + T('rvScan') + '</h3><div class="vw"><video id="vid" playsinline muted autoplay></video><i></i></div><p class="vwh" id="vHint">' + T('rdLoad') + '</p>'); const v = $('#vid'), end = () => { if (st) st.getTracks().forEach(t => t.stop()) }, rd = barReader(); rd.catch(() => {});
  try { st = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: 'environment', width: {ideal: 1920}, height: {ideal: 1080}}}); if (!v.isConnected) return end(); v.srcObject = st; await v.play(); const bd = await rd; if (v.isConnected) $('#vHint').textContent = T('rdHint');
    while (v.isConnected) { let q = []; try { q = await bd.detect(v) } catch (e) {} if (q[0] && q[0].rawValue && v.isConnected) { const c = q[0].rawValue; closeBox(); rvCode(c); break } await new Promise(k => setTimeout(k, 140)) } } catch (e) { if (v.isConnected) { closeBox(); toast(T('noCam'), true) } } finally { end() }
}

/* ---------- presses and typing ---------- */
function rvInit() {
  const M = $('#main'), cur = () => tab === 'rcv' ? RCV.get(rvId) : null;
  M.addEventListener('click', e => {
    if (tab !== 'rcv') return; const t = e.target, q = s => t.closest(s), r = cur(); let b;
    if (q('#rvNew')) return rvNewB(); if (b = q('[data-rvf]')) { rvF.st = b.dataset.rvf; return render() } if (b = q('[data-rvb]')) { rvF.br = b.dataset.rvb; return render() } if (b = q('[data-rvw]')) { rvF.w = +b.dataset.rvw; return render() }
    if (b = q('[data-rva]')) return void rvAct(b.dataset.rva, r); if (b = q('[data-rvh]')) return rvHistB(b.dataset.rvh); if ((b = q('tr[data-rv]')) && !q('button,a')) return rvGo(b.dataset.rv); if (!r) return;
    if (b = q('[data-rvz]')) { const p = (rvPics.get(r.id) || []).find(p => p.id === b.dataset.rvz); if (p) { $('#zImg').src = p.d; $('#zoom').hidden = false } return }
    if (b = q('[data-rvpx]')) { const id = b.dataset.rvpx; rvPics.set(r.id, (rvPics.get(r.id) || []).filter(p => p.id !== id)); rvPc().doc(id).delete().catch(dErr); return render() } if (b = q('[data-rvi]')) { rvZ = +b.dataset.rvi; rvBig = false; return render() }
    if (b = q('.rvimg')) { const im = b.querySelector('img'), k = im.getBoundingClientRect(), fx = (e.clientX - k.left) / k.width, fy = (e.clientY - k.top) / k.height; rvBig = !rvBig; b.classList.toggle('big', rvBig); if (rvBig) { b.scrollLeft = fx * im.offsetWidth - b.clientWidth / 2; b.scrollTop = fy * im.offsetHeight - b.clientHeight / 2 } return }
    if (b = q('[data-rvl]')) { rvLast = b.dataset.rvl; render(); window.scrollTo(0, 0); return } if ((b = q('[data-rq]')) && rvLast) { const l = r.L[rvLast]; rvSet(r, {L: {[rvLast]: {q: Math.max(0, (+l.q || 0) + +b.dataset.rq), t: Date.now(), by: ME.name}}}); return render() }
    if (b = q('[data-rs]')) { const id = b.dataset.p2, l = r.L[id], p = X.byId.get(+id); rvSet(r, {L: {[id]: l ? {q: Math.max(0, (+l.q || 0) + +b.dataset.rs)} : {n: p ? p.name : id, bc: p ? p.bc : '', k: p ? packOf(p) || 1 : 1, q: Math.max(0, +b.dataset.rs), c0: 0, by: ME.name, t: Date.now()}}}); return render() }
    if (r.st === 'lee' && rvCan(r)) {
      if (b = q('[data-vr]')) { const id = b.dataset.p2, c = ((r.P || {})[id] || {}).r; rvSet(r, {P: {[id]: {r: c === b.dataset.vr ? null : b.dataset.vr}}}); return render() } if (b = q('[data-vs]')) { const id = b.dataset.p2, c = ((r.P || {})[id] || {}).s; rvSet(r, {P: {[id]: {s: c === b.dataset.vs ? null : b.dataset.vs}}}); return render() }
      if (b = q('[data-vall]')) { const ch = {P: {}}; rvCalc(r).J.up.forEach(x => { ch.P[x.pid] = {r: b.dataset.vall} }); rvSet(r, ch); return render() } if (b = q('[data-cm]')) { rvSet(r, {v: {cm: b.dataset.cm}}); return render() }
      if (b = q('[data-dy]')) { const x = b.dataset.dy === 'x'; rvSet(r, {v: {days: x ? null : +b.dataset.dy, do1: x ? 1 : 0}}); render(); if (x) $('#v_days').focus(); return } if (b = q('[data-oadd]')) { rvSet(r, {v: {ot: ((r.v || {}).ot || []).concat([{k: b.dataset.oadd, n: '', a: 0}])}}); render(); const i = $('#oa_' + (r.v.ot.length - 1)); if (i) i.focus(); return } if (b = q('[data-ox]')) { rvSet(r, {v: {ot: r.v.ot.filter((x, i) => i !== +b.dataset.ox)}}); return render() }
    }
    if (r.st === 'acc') { if (b = q('[data-pm]')) { rvPm.m = b.dataset.pm; return render() } if (b = q('[data-pc]')) { rvPm.cod = +b.dataset.pc; rvPm.a = null; return render() } }
  });
  M.addEventListener('input', e => {
    const r = cur(), d = e.target.dataset, t = e.target; if (!r) return;
    if (t.id === 'rvS') { clearTimeout(rvTy); if (!rvKb) rvTy = setTimeout(() => { const c = t.value; if (c.trim().length > 5) { t.value = ''; rvCode(c) } }, 260); return }
    if (d.pf) { rvPm[d.pf] = t.value; return } if (d.vu) rvSet(r, {P: {[d.vu]: {u: rvNum(t.value), r: null}}}); else if (d.vi) rvSet(r, {P: {[d.vi]: {iq: rvNum(t.value), s: null}}}); else if (d.vc) rvSet(r, {P: {[d.vc]: {dc: rvNum(t.value) || 0}}}); else if (d.v && t.type !== 'checkbox') rvSet(r, {v: {[d.v]: d.v === 'no' || d.v === 'd' ? t.value.trim() : rvNum(t.value)}}); else if (d.oa || d.on) { const o = (r.v.ot || []).map(x => Object.assign({}, x)); if (d.oa) o[+d.oa].a = rvNum(t.value) || 0; else o[+d.on].n = t.value; rvSet(r, {v: {ot: o}}) } else return; later();
  });
  M.addEventListener('change', e => {
    const r = cur(), t = e.target, d = t.dataset; if (!r) return; if (d.rvph) { const f = [...t.files]; t.value = ''; return void rvAddPh(f, d.rvph) } if (d.v === 'tw') { rvSet(r, {v: {tw: t.checked ? 1 : 0}}); return render() }
    if (d.rvq) { const l = r.L[d.rvq], s = t.value.trim(); if (s.length > 5 && r.st === 'count') { t.value = l ? l.q : 0; return rvCode(s) } const q = Math.max(0, Math.round(+s || 0)), p = X.byId.get(+d.rvq); rvSet(r, {L: {[d.rvq]: l ? {q, by: ME.name} : {n: p ? p.name : d.rvq, bc: p ? p.bc : '', k: p ? packOf(p) || 1 : 1, q, c0: 0, by: ME.name, t: Date.now()}}}); render(); if (r.st === 'count') { t.blur(); rvFoc() } }
  });
  M.addEventListener('focusin', e => { if (e.target.matches && e.target.matches('.rvn1,[data-rvq]')) e.target.select() });
  M.addEventListener('submit', e => { if (tab === 'rcv') e.preventDefault() });
  document.addEventListener('keydown', e => {
    if (tab !== 'rcv' || !$('#dlg').hidden) return; const t = e.target;
    if (t.id === 'rvS') { if (e.key === 'Enter' || (e.key === 'Tab' && t.value)) { e.preventDefault(); clearTimeout(rvTy); const c = t.value; t.value = ''; rvCode(c) } return }
    if (e.key === 'Enter' && t.matches && t.matches('.rvm input,[data-rvq]')) { e.preventDefault(); if (t.dataset.rvq) return t.blur(); const L = [...M.querySelectorAll('.rvm input:not([type=file]):not([type=checkbox])')], n = L[L.indexOf(t) + 1]; if (n) n.focus(); return }
    if (rvOnC() && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !(t.matches && t.matches('input,textarea,select'))) { const s = $('#rvS'); if (s) s.focus({preventScroll: true}) }
  });
  document.addEventListener('paste', e => { const r = cur(); if (!r || !e.clipboardData || !$('#dlg').hidden) return; const f = [...e.clipboardData.files].filter(x => /^image\//.test(x.type)); if (!f.length) return; if (r.st === 'acc' && rvCan(r)) { e.preventDefault(); rvAddPh(f, 'pay') } else if ((r.st === 'count' || r.st === 'sm') && rvCan(r)) { e.preventDefault(); rvAddPh(f, 'inv') } });
}
