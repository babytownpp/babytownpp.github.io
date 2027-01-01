/* Baby Town · Receive goods: staff count with the PDA, the Store Manager confirms, Lee checks the prices and discounts of the invoice, Accounting pays.
   Page of the Shop app (shop.html#rcv). Part 1 is only calculation, part 2 is the page.

   Firestore: receives/<id> {br, sup, po order id, pn its number, st, open 1 | 0, at, by, byId, upd,
     L: {pid: {n, bc, k, q good pieces, dm damaged, by, c0 first count}}   ·   x1, x2 … = a code that is not in HangPopok
     sm {by, at, b 1 = the backup person of the shop, a 1 = nobody, everything was the same}  lee {by, at}  gm {by, at}
     v: {no invoice number, d its date, dp discount %, da discount $ typed by hand, cp COD %, ca, cm 'inv' COD is on the invoice | 'pay' it comes off when we pay, days credit days (0 = COD), tot total on the invoice, tw 1 = that total is wrong,
         ot: [{k cn | nu | ds | add, n, a}] credit note, New User, other discount, added cost}
     P: {pid: {u price each on the invoice, iq pieces on the invoice, dc discount % of this line, r 'new' | 'old' answer to a higher price, s 'off' | 'cn' answer to missing pieces}}
     due, pay {a, m, mn, at, by, cod 1 | 0, ref, note}, log [{st, by, at, note}]}
   st: count → sm → lee → (gm when a price went up) → acc → paid
   receivepics/<id> {rid, k 'inv' | 'pay', d, at, by}   ·   receives/_book {p: {pid: {u, n net each, at, by}}, t: {company: {dp, cp, cm, days}}} what was approved last time
   receives/_codes {c: {code: {pid, c, by, at, rid}}} new barcodes of the suppliers that are not in HangPopok yet · a line counted with one has nb: the code */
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
    const N = []; W.forEach(w => { const t = tight(w.t), pc = /(\d{1,2}(?:\.\d+)?)%/.exec(t); if (pc) N.push({w, x: w.x, y: w.y, pc: +pc[1]}); const rest = pc ? t.replace(/\(?\d{1,2}(?:\.\d+)?%\)?/, '') : t, n = rest ? numOf(rest) : null; if (n != null) N.push({w, x: w.x + (pc ? w.h : 0), y: w.y, n, m: /[$.]/.test(rest)}); else { const j = /^(.*[a-z].*?)[:=]?\$?(\d[\d,]*\.\d\d)$/i.exec(rest), v = j && numOf(j[2]); if (v != null && /total|disc|c[o0]d|amount|net|due|payable/i.test(j[1])) N.push({w, x: w.r - w.h, y: w.y, n: v, m: true, lb: j[1]}) } });   /* "Grand Total: $494.70" read as one piece */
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
    let G = 0; L.forEach(l => { const w = row.get(l.pid), z = w && line(w, l.q); if (!z) { if ((w || !l.o) && !base.got[l.pid]) out.miss.push(l.pid); return } z.T.forEach(v => took.add(v)); const o = {u: z.u, iq: z.q}, pcs = N.filter(v => v.pc > 0 && v.x > w.r && Math.abs(v.y - w.y) < gap * .5); if (pcs.length && N.some(v => v.n != null && Math.abs(v.y - w.y) < gap * .5 && Math.abs(v.n - r2(z.a * pcs[0].pc / 100)) < .02)) o.dc = pcs[0].pc; out.P[l.pid] = o; G += z.a });
    CW.forEach(w => { if (used.has(w)) return; const z = line(w, -1); if (z && z.s && z.c < 1.4) { z.T.forEach(v => took.add(v)); const c = (/\d{12,14}/.exec(D(w)) || [D(w)])[0].slice(0, 13); out.extra.push({c, q: z.q, u: z.u, a: z.a}); G += z.a } });
    out.G = r2(G); G = r2(G + base.G);
    /* the foot: total − discount − COD = what must be paid */
    const yL = cy.length ? cy[cy.length - 1] : pg.h * .4, F = N.filter(v => v.n > 0 && v.m && v.y > yL - gap * .5).sort((a, b) => a.y - b.y), lab = v => W.filter(w => w !== v.w && w.x < v.x && Math.abs(w.y - v.y) < hh * .75).map(w => tight(w.t)).join(' ') + ' ' + (v.lb || '');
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
  rcv: ['Receive goods', 'ទទួលទំនិញ'], rvNew: ['New', 'ថ្មី'], rvPoH: ['Orders on the way', 'កម្មង់កំពុងមក'], rvFindP: ['PO number or supplier', 'លេខ PO ឬ ក្រុមហ៊ុន'], rvNoneN: ['No order on the way with this number', 'គ្មានការកម្មង់លេខនេះទេ'], rvNewS: ['New supplier', 'ក្រុមហ៊ុនថ្មី'], rvSupC: ['Change supplier', 'ប្តូរក្រុមហ៊ុន'], rvNoPo: ['Without a PO', 'គ្មាន PO'], rvSup: ['Supplier', 'អ្នកផ្គត់ផ្គង់'], rvNoneW: ['Nothing on the way.', 'គ្មានទំនិញកំពុងមកទេ។'],
  rvTo: ['To receive', 'ត្រូវទទួល'], rvCont: ['Continue', 'ធ្វើបន្ត'], rvT1: ['Count', 'រាប់'], rvT2: ['Invoice', 'វិក្កយបត្រ'], rvSaveB: ['Save', 'រក្សាទុក'], rvSavd: ['Saved', 'បានរក្សាទុក'], rvCanc: ['Cancel', 'បោះបង់'], rvWait: ['Waiting for scan…', 'រង់ចាំស្កេន…'], rvRun: ['Counting', 'កំពុងរាប់'], rvLateN: ['Late', 'យឺត'], rvAllP: ['Orders', 'កម្មង់'], rvMenu: ['Menu', 'ម៉ឺនុយ'], rvHome: ['Home', 'ទំព័រដើម'], rvNyC: ['Not counted', 'មិនទាន់រាប់'], rvNx: ['Next: invoice', 'បន្ទាប់៖ វិក្កយបត្រ'], rvCtnF: ['Carton', 'កេស'], rvPcsF: ['Pieces', 'ដុំ'], rvMoreF: ['Add more', 'បន្ថែម'], rvTt: ['Total', 'សរុប'], rvQtyN: ['Enter the quantity. 0 is OK.', 'សូមបញ្ចូលចំនួន។ 0 ក៏បាន។'], rvBigN: ['That number is too big. Check it.', 'ចំនួនច្រើនពេក។ សូមពិនិត្យ។'],
  rvAgQ: ['These did not all come yet. Receive more now?', 'ទំនិញទាំងនេះមិនទាន់មកគ្រប់ទេ។ ទទួលបន្ថែមឥឡូវ?'], rvNal: ['Not all came', 'មិនទាន់មកគ្រប់'], rvAgY: ['Yes, more came', 'មែន មកបន្ថែម'], rvNoCm: ['Not counted. Did they not come?', 'មិនទាន់រាប់។ វាមិនមកមែនទេ?'], rvNoCy: ['Yes, they did not come', 'មែន វាមិនមកទេ'], rvBkC: ['Go back', 'ត្រឡប់ទៅរាប់'], rvDfN: ['Different', 'ខុសគ្នា'], rvDfQ: ['Different from the invoice. Is it right?', 'ខុសពីវិក្កយបត្រ។ ត្រឹមត្រូវទេ?'], rvDfY: ['Yes, send', 'ត្រឹមត្រូវ ផ្ញើ'], rvIvN: ['Type the quantity on the invoice', 'សូមវាយចំនួនលើវិក្កយបត្រ'], rvNcm: ['Did not come', 'មិនមក'], rvLf: ['To type', 'ត្រូវវាយ'], rvPhB: ['Photo of the invoice', 'ថតរូបវិក្កយបត្រ'],
  rvRd1: ['The invoice was read. Check the numbers.', 'បានអានវិក្កយបត្រ។ សូមពិនិត្យចំនួន។'], rvRd2: ['Some products were not read. Type them.', 'ទំនិញខ្លះអានមិនបានទេ។ សូមវាយបញ្ចូល។'], rvRd3: ['The photo could not be read. Type the numbers.', 'អានរូបមិនបានទេ។ សូមវាយចំនួន។'],
  rvSt: ['Step', 'ជំហាន'], rvOpen: ['Not finished', 'មិនទាន់ចប់'], rvMy: ['My turn', 'វេនខ្ញុំ'], s_count: ['Staff counting', 'បុគ្គលិកកំពុងរាប់'], s_sm: ['Store Manager', 'អ្នកគ្រប់គ្រងហាង'], s_lee: ['Lee: price check', 'Lee ពិនិត្យតម្លៃ'], s_gm: ['General Manager', 'អ្នកគ្រប់គ្រងទូទៅ'], s_acc: ['To pay', 'ត្រូវបង់'], s_paid: ['Paid', 'បានបង់'],
  n_count: ['Staff', 'បុគ្គលិក'], n_sm: ['Store Manager', 'អ្នកគ្រប់គ្រង'], n_lee: ['Lee', 'Lee'], n_acc: ['Accounting', 'គណនេយ្យ'],
  rvBack: ['Back', 'ត្រឡប់'], rvAllO: ['All outlets', 'គ្រប់ហាង'], rvInv: ['Invoice', 'វិក្កយបត្រ'], rvRec: ['Received', 'ទទួល'], rvPay: ['To pay', 'ត្រូវបង់'], rvBy: ['Pay by', 'បង់មុន'],
  rvScan: ['Scan the product', 'ស្កេនទំនិញ'], rvType: ['Type the code', 'វាយបាកូដ'], rvPcs: ['pcs', 'ដុំ'], rvCtn: ['ctn', 'កេស'], rvDmg: ['Damaged', 'ខូច'], rvRm: ['Remove', 'ដកចេញ'], rvList: ['Counted', 'បានរាប់'], rvEmpty: ['Scan the first product', 'ស្កេនទំនិញដំបូង'], rvNotPo: ['Not on the PO', 'មិនមានក្នុង PO'],
  rvPh: ['Invoice photo', 'រូបវិក្កយបត្រ'], rvQrB: ['Photo with a phone', 'ថតរូបដោយទូរស័ព្ទ'], rvQr1: ['Open the camera on a phone', 'បើកកាមេរ៉ាលើទូរស័ព្ទ'], rvQr2: ['Point it at this code and open the link', 'ស្កេនកូដនេះ ហើយបើកតំណ'], rvQr3: ['Take the photo of the invoice', 'ថតរូបវិក្កយបត្រ'], rvQrH: ['The photo comes here by itself. Next time, open the Shop app on the phone and press the camera beside the order.', 'រូបនឹងមកដល់ទីនេះដោយខ្លួនឯង។ លើកក្រោយ សូមបើកកម្មវិធី Shop លើទូរស័ព្ទ ហើយចុចកាមេរ៉ានៅក្បែរការកម្មង់។'], rvQrN: ['Done without the photo', 'រួចរាល់ ដោយគ្មានរូប'], rvOvH: ['More than we ordered', 'ច្រើនជាងការកម្មង់'], rvOvO: ['Ordered', 'បានកម្មង់'], rvOvK: ['Keep it', 'ទទួលយក'], rvOvC: ['Change the count', 'កែចំនួនរាប់'], rvOvT: ['Tell the Store Manager before the driver leaves. If it goes back with the driver, change the count and write it on the invoice.', 'សូមប្រាប់អ្នកគ្រប់គ្រងមុនពេលអ្នកដឹកចេញ។ បើប្រគល់ត្រឡប់វិញ សូមកែចំនួនរាប់ ហើយសរសេរលើវិក្កយបត្រ។'], rvNiQ: ['These did not come. Are they on the invoice?', 'ទំនិញទាំងនេះមិនមកទេ។ តើវាមាននៅលើវិក្កយបត្រទេ?'], rvNiN: ['No, not on the invoice', 'ទេ មិនមានលើវិក្កយបត្រ'], rvNiY: ['Yes, type it', 'មាន ខ្ញុំវាយចំនួន'], rvAuS: ['Not needed, all the same', 'មិនចាំបាច់ ដូចគ្នាទាំងអស់'], rvQrO: ['The photo is here', 'រូបមកដល់ហើយ'], rvQrE: ['Could not load. Check the internet.', 'មិនអាចបើកបាន។ សូមពិនិត្យអ៊ីនធឺណិត។'],
  rvPhN: ['Take a photo of the invoice first', 'សូមថតរូបវិក្កយបត្រជាមុនសិន'], rvCntN: ['Scan the products first', 'សូមស្កេនទំនិញជាមុនសិន'], rvAddPh: ['Add photo', 'បន្ថែមរូប'], rvSaving: ['Saving the photo…', 'កំពុងរក្សាទុករូប…'],
  rvNsc: ['Not scanned', 'មិនបានស្កេន'], rvDfS: ['Count these again', 'សូមរាប់ម្តងទៀត'], rvDfH: ['Still different? Write it on the invoice and ask the driver to sign.', 'នៅតែខុស? សូមសរសេរលើវិក្កយបត្រ ហើយឱ្យអ្នកដឹកចុះហត្ថលេខា។'], rvDfA: ['Count again', 'រាប់ម្តងទៀត'], rvDfO: ['Still different', 'នៅតែខុស'],
  rvDn: ['Done', 'រួចរាល់'], rvCfB: ['Confirm', 'បញ្ជាក់'], rvCfT: ['To confirm', 'ត្រូវបញ្ជាក់'], rvBup: ['backup', 'អ្នកជំនួស'], rvToSm: ['Send to Store Manager', 'ផ្ញើទៅអ្នកគ្រប់គ្រង'], rvToLee: ['Send to Lee', 'ផ្ញើទៅ Lee'], rvToAcc: ['Approve', 'អនុម័ត'], rvToGm: ['Send to General Manager', 'ផ្ញើទៅអ្នកគ្រប់គ្រងទូទៅ'], rvGmOk: ['New price is OK', 'តម្លៃថ្មីត្រឹមត្រូវ'], rvPaidB: ['Paid', 'បានបង់ប្រាក់'],
  rvBkB: ['Send back', 'ផ្ញើត្រឡប់'], rvBkH: ['What is wrong?', 'មានបញ្ហាអ្វី?'], rvDel: ['Delete', 'លុប'], rvDelQ: ['Delete this delivery and its photos?', 'លុបការទទួលនេះ និងរូបថត?'], rvSent: ['Sent', 'បានផ្ញើ'], rvNb: ['New barcode', 'បាកូដថ្មី'], rvWhQ: ['Which product is this?', 'តើនេះជាទំនិញមួយណា?'], rvWhS: ['Name or old barcode', 'ឈ្មោះ ឬបាកូដចាស់'], rvWhN: ['Not in this list, a new product', 'មិនមានក្នុងបញ្ជីនេះ ជាទំនិញថ្មី'], rvNbH: ['New barcode. Add it to the product in HangPopok', 'បាកូដថ្មី។ សូមបញ្ចូលទៅទំនិញក្នុង HangPopok'], rvUnk: ['Not in HangPopok', 'មិនមានក្នុង HangPopok'], rvUnkN: ['Name of the product', 'ឈ្មោះទំនិញ'], rvAdd: ['Add', 'បន្ថែម'],
  rvPcB: ['Photo', 'ថតរូប'], rvPcR: ['Reading…', 'កំពុងអាន…'], rvPcK: ['Keep this page open until the photo is read', 'សូមបើកទំព័រនេះទុក រហូតអានរូបរួច'], rvPcD: ['The photo is saved and read. Go on with the count.', 'រូបបានរក្សាទុក និងអានរួច។ សូមបន្តរាប់។'], rvPcN: ['The photo is saved. Some numbers must be typed later.', 'រូបបានរក្សាទុក។ លេខខ្លះត្រូវវាយពេលក្រោយ។'], rvPcW: ['A phone is reading the invoice…', 'ទូរស័ព្ទកំពុងអានវិក្កយបត្រ…'], rvEqA: ['All the same as the invoice', 'ដូចវិក្កយបត្រទាំងអស់'], rvEqN: ['{n} the same as the invoice', 'ទំនិញ {n} មុខ ដូចវិក្កយបត្រ'],
  rvX: ['Expiry date', 'ថ្ងៃផុតកំណត់'], rvXo: ['No date', 'គ្មានថ្ងៃ'], rvXa: ['Another date', 'ថ្ងៃផ្សេងទៀត'], rvXz: ['No expiry date', 'គ្មានថ្ងៃផុតកំណត់'], rvXc: ['Type a date', 'វាយថ្ងៃ'], rvXm: ['{n} months left', 'នៅសល់ {n} ខែ'], rvXd: ['{n} days left', 'នៅសល់ {n} ថ្ងៃ'], rvXe: ['Expired', 'ផុតកំណត់ហើយ'], rvXs: ['Short date', 'ថ្ងៃខ្លី'], rvXf: ['Use the EXP date, not MFG', 'យកថ្ងៃ EXP មិនមែន MFG'], rvXb: ['Check the date', 'សូមពិនិត្យថ្ងៃ'], rvXn: ['Type the expiry date', 'សូមវាយថ្ងៃផុតកំណត់'], rvXq: ['More pieces than the total', 'ចំនួនលើសសរុប'], rvXh: ['Short expiry date', 'ថ្ងៃផុតកំណត់ខ្លី'], rvXk: ['Keep them', 'ទទួលយក'],
  rvXt: ['Ask the driver to change them, or tell the Store Manager before the driver leaves. If they go back with the driver, change the count.', 'សូមឱ្យអ្នកដឹកប្តូរ ឬប្រាប់អ្នកគ្រប់គ្រងមុនពេលអ្នកដឹកចេញ។ បើប្រគល់ត្រឡប់វិញ សូមកែចំនួនរាប់។'],
  rvCnt: ['Counted', 'បានរាប់'], rvSame: ['Same', 'ដូចគ្នា'], rvWas: ['staff counted', 'បុគ្គលិករាប់'],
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
const RVP = ['rv.count', 'rv.ok', 'rv.back', 'rv.price', 'rv.pay'], RVS = ['count', 'sm', 'lee', 'gm', 'acc', 'paid'], canRv = () => RVP.some(can);
const rvMoney = () => can('rv.price') || can('rv.pay');   /* only they see prices and amounts */
let RCV = new Map(), rvA = new Map(), rvB = new Map(), rvC = new Map(), rvDr = new Map(), rvAl = new Map(), rvId = '', rvOn = false, rvBook = null, rvRecv = null, rvRecvAt = 0, rvLast = '', rvF = {st: '', br: '', w: 60}, rvKb = false, rvRd = null, rvJob = 0, rvPm = {}, rvZ = 0;
const rvPics = new Map(), rvPend = new Map(); let rvT = 0;
const rvMg = (a, b) => { for (const k in b) { const v = b[k]; if (v && typeof v === 'object' && !Array.isArray(v)) { if (!a[k] || typeof a[k] !== 'object' || Array.isArray(a[k])) a[k] = {}; rvMg(a[k], v) } else a[k] = v } return a };
const rvCol = () => fdb.collection('receives');
/* open ones always, finished ones of the last weeks */
function rvWatch() {
  if (rvOn || !canRv()) return; rvOn = true;
  const mix = () => { RCV = new Map([...rvDr, ...rvC, ...rvB, ...rvA]); rvJoin(); RCV.forEach((r, id) => { const p = rvPend.get(id); if (p) rvMg(r, JSON.parse(JSON.stringify(p))); if (!r.L) r.L = {} }); later() }, put = M => q => { M.clear(); q.docs.forEach(d => { if (d.id !== '_book' && BRS.includes(d.data().br)) M.set(d.id, Object.assign({id: d.id}, d.data())) }); mix() };
  un.push(rvCol().where('open', '==', 1).onSnapshot(put(rvA), qErr)); un.push(rvCol().where('upd', '>=', Date.now() - (rvMoney() ? 45 : 10) * 864e5).onSnapshot(put(rvB), qErr));
  un.push(rvCol().doc('_codes').onSnapshot(d => { rvCds = (d.exists && d.data().c) || {}; rvNox = (d.exists && d.data().x) || {}; later() }, () => {}));
  if (rvMoney()) { un.push(rvCol().doc('_book').onSnapshot(d => { rvBook = d.exists ? d.data() : {}; later() }, () => {})); setTimeout(rvClean, 9000) }
}
async function rvLoadRecv() {
  const m = X.meta; if (!rvMoney() || !m || !m.recvAt || m.recvAt === rvRecvAt || rvLoadRecv.b) return; rvLoadRecv.b = 1;
  try { let c = await kGet('recv'); if (!c || !c.R || c.at !== m.recvAt) { const d = await fdb.collection('pos').doc('recv').get(); if (d.exists) { const x = d.data(), j = J(x.j, null); if (j) { c = {at: m.recvAt, R: {s: j.s || [], v: j.v || [], n: j.n || {}, from: x.from || ''}}; kSet('recv', c) } } } if (c && c.R) { rvRecv = c.R; rvRecvAt = c.at; later() } } catch (e) {} rvLoadRecv.b = 0;
}
/* rvDr: a PO that was only opened. It is kept on this device and saved with the first product, so looking at a PO does not start the count.
   rvMt: nothing counted yet, it is not shown as "Counting". rvJoin: another PDA started the same PO in the meantime, both go on with that one */
/* the supplier changed the barcode: staff say once which product it is. From then on every PDA of both shops knows the new code, until it is in HangPopok */
let rvCds = {};
const rvKey = s => bcKey(s || '').replace(/^0+/, ''), rvBy = c => { const p = byCode(c), x = p ? null : rvCds[rvKey(c)]; return p || x && X.byId.get(+x.pid) || null }, rvCdOf = pid => Object.values(rvCds).filter(x => x && x.pid === String(pid)).map(x => x.c);
function rvCdSet(c, pid, r) { const k = rvKey(c), v = pid == null ? null : {pid: String(pid), c, by: ME.name, at: Date.now(), rid: r.id}; rvCds = Object.assign({}, rvCds, {[k]: v}); rvCol().doc('_codes').set({c: {[k]: v}}, {merge: true}).catch(dErr) }
/* ---------- expiry dates ----------
   asked for what people eat, drink or put on the skin, and for groups where some products have a date (rvXk 1 and 2), not for bottles, toys or clothes (0).
   "No date" is asked once for a product. Food, milk, drinks and vitamins always have a date (2): there the Store Manager confirms it the first time.
   Line: x = [{d, q}], the pieces of each date, or nx = 1, no date on the box */
let rvNox = {};
const rvXk = pid => { const i = X.byId.get(+pid); if (!i) return 0; const g = (/^\s*([A-Z]+)\s*:/.exec(i.group || '') || [])[1] || ''; return /^[AGHILPX]$/.test(g) ? 2 : /^([EFMNOQRSU]|ZZ)$/.test(g) ? 0 : 1 };
const rvXl = pid => /^[H]\s*:/.test((X.byId.get(+pid) || {}).group || '') ? 90 : 180;   /* fewer days than this is short. UHT milk lives shorter */
const rvXg = pid => !rvXk(pid) || !!rvNox[pid];   /* no date is needed */
function rvXo(pid, on, r) { if (!!rvNox[pid] === !!on) return; const v = on ? {by: ME.name, at: Date.now(), rid: r.id} : null; rvNox = Object.assign({}, rvNox, {[pid]: v}); rvCol().doc('_codes').set({x: {[pid]: v}}, {merge: true}).catch(dErr) }
/* what is typed: 150328, 15/03/2028, 2028-03-15, or only the month: 03/2028, 0328 (then the last day of it). The first way that gives a date from last year on */
function rvXp(s) {
  const n = String(s || '').split(/\D+/).map(x => x.length === 1 ? '0' + x : x).join(''), c = (a, b) => n.slice(a, b), Y = new Date().getFullYear(), ok = (y, m, d) => { y = y.length === 2 ? 2000 + +y : +y; m = +m; if (y < 2015 || y > Y + 10 || m < 1 || m > 12) return ''; const e = new Date(y, m, 0).getDate(); d = d == null ? e : +d; return d > 0 && d <= e ? y + '-' + pad(m) + '-' + pad(d) : '' };
  const A = (n.length === 4 ? [ok(c(2), c(0, 2))] : n.length === 6 ? [ok(c(4), c(2, 4), c(0, 2)), ok(c(2), c(0, 2)), ok(c(0, 4), c(4)), ok(c(0, 2), c(2, 4), c(4))] : n.length === 8 ? [ok(c(4), c(2, 4), c(0, 2)), ok(c(0, 4), c(4, 6), c(6))] : []).filter(Boolean); return A.find(d => d >= (Y - 1) + today().slice(4)) || A[0] || '';
}
const rvXv = (pid, d) => { const n = daysTo(d); return n < 0 ? 2 : n < rvXl(pid) ? 1 : 0 }, rvXw = d => { const n = daysTo(d); return n < 0 ? T('rvXe') : n < 60 ? T('rvXd').replace('{n}', nf(n)) : T('rvXm').replace('{n}', nf(Math.floor(n / 30.44))) };
const rvXx = l => l && l.q > 0 ? (l.x || []).filter(x => x && x.d && x.q > 0) : [], rvXno = (pid, l) => !!l && l.q > 0 && !!l.nx && rvXk(pid) === 2 && !rvNox[pid];
const rvXt = (pid, l) => rvXx(l).map((x, i, A) => { const v = rvXv(pid, x.d); return ' · <i class="' + (v > 1 ? 'red' : v ? 'amb' : '') + '">' + dmy2(x.d) + (A.length > 1 ? ' (' + nf(x.q) + ')' : '') + '</i>' }).join('') + (rvXno(pid, l) ? ' · <i class="amb">' + T('rvXz') + '</i>' : '');
const rvXi = (r, all) => rvLines(r).flatMap(l => rvXx(l).filter(x => rvXv(l.pid, x.d)).map(x => [rvIt(l).name || l.n, dmy2(x.d) + ' · ' + rvXw(x.d) + ' · ' + nf(x.q) + ' ' + T('rvPcs')]).concat(all && rvXno(l.pid, l) ? [[rvIt(l).name || l.n, T('rvXz')]] : []));
const rvXiN = r => { const A = rvXi(r); return A.length ? '<div class="note">' + ic('warn') + '<span><b>' + T('rvXh') + '</b>' + A.map(x => '<br>' + esc(x[0]) + ' · <b>' + x[1] + '</b>').join('') + '</span></div>' : '' };
/* the count is confirmed: its dates go to the Expiry page and the Order app. Confirmed again after it was sent back: the old ones are replaced */
async function rvXs(r) {
  const E = fdb.collection('expiry'), W = new Map(); rvLines(r).forEach(l => rvXx(l).forEach(x => { const i = X.byId.get(+l.pid); if (!i) return; const id = [r.br, l.pid, x.d, r.id].join('_'), o = W.get(id); W.set(id, {br: r.br, pid: +l.pid, name: i.name || l.n || '', bc: i.bc || l.bc || '', d: x.d, q: x.q + (o ? o.q : 0), by: l.by || ME.name, byId: r.byId || '', at: r.at || Date.now(), rid: r.id, on: 1}) }));
  try { const q = await E.where('rid', '==', r.id).get(), b = fdb.batch(), D = q.docs.filter(d => !W.has(d.id)); if (!W.size && !D.length) return; D.forEach(d => b.delete(E.doc(d.id))); W.forEach((v, id) => b.set(E.doc(id), v)); await b.commit() } catch (e) { dErr(e) }
}
const rvNbT = l => l && l.nb ? ' · <i class="amb">' + T('rvNb') + ' ' + esc(l.nb) + '</i>' : '';
const rvNs = x => !!(x.l && x.l.sc === 0 && x.q > 0);   /* typed in without a scan */
const rvMt = r => r.st === 'count' && !rvLines(r).length && (r.log || []).length < 2;
function rvJoin() { rvDr.forEach((x, id) => { const g = x.po && [...RCV.values()].find(y => y.id !== id && y.po === x.po && y.br === x.br && y.st === 'count'); if (!g) return; rvDr.delete(id); RCV.delete(id); rvAl.set(id, g.id); if (rvId === id) { rvId = g.id; rvLoadPics(g.id) } }) }
/* what is typed or scanned shows at once and is saved a moment later, together */
function rvSet(r, ch, now) {
  r = RCV.get(rvAl.get(r.id)) || r; if (ch.L && rvMt(r)) { const t = Date.now(); ch = Object.assign({at: t, by: ME.name, byId: mineId, log: [{st: 'count', by: ME.name, at: t, note: ''}]}, ch) }   /* the count starts with the first product */
  rvMg(r, JSON.parse(JSON.stringify(ch))); rvPend.set(r.id, rvMg(rvPend.get(r.id) || {}, JSON.parse(JSON.stringify(ch)))); clearTimeout(rvT); if (now) return rvFlush(); rvT = setTimeout(rvFlush, 900);
}
async function rvFlush() {
  clearTimeout(rvT); const L = [...rvPend]; rvPend.clear();
  for (let [id, ch] of L) { const n = rvDr.get(id); if (n) { if (rvMt(n) && !n.ph) continue; rvDr.delete(id); rvA.set(id, n); ch = JSON.parse(JSON.stringify(n)); delete ch.id } ch.upd = Date.now(); const r = RCV.get(id); if (r) r.upd = ch.upd; try { await rvCol().doc(id).set(ch, {merge: true}) } catch (e) { dErr(e) } }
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
const rvMine = r => isGM() ? r.st === 'gm' : r.st === 'count' ? r.br === OUT && can('rv.count') && !can('rv.ok') : r.st === 'sm' ? r.br === OUT && rvCfm(r) : r.st === 'lee' ? can('rv.price') : r.st === 'acc' ? can('rv.pay') && (r.due || '') <= today() : false;
/* the Store Manager confirms a count. The backup person of the shop (rv.back) can do it too when the manager is busy or off, but never a count they helped with:
   lines they correct while they check it (after the count was sent) do not make it their own count */
const rvOwn = r => { const s = (r.log || []).filter(l => l.st === 'sm' && !l.bk).slice(-1)[0], t = s ? s.at : Infinity; return r.byId === mineId || rvLines(r).some(l => l.by === ME.name && (l.t || 0) <= t) };
const rvCfm = r => can('rv.ok') || can('rv.back') && r.br === OUT && !rvOwn(r);
/* staff only scan and type: what happens after that (sent, steps, who checks) is not shown to them */
const rvStf = () => !can('rv.ok') && !rvMoney();
const rvSee = r => rvMoney() || r.br === OUT, rvCntN = () => [...RCV.values()].filter(r => rvMine(r) && !rvMt(r)).length;
const rvMulti = () => rvMoney() && BRS.length > 1;
const rvCan = r => r.st === 'count' ? can('rv.count') || can('rv.ok') : r.st === 'sm' ? rvCfm(r) : r.st === 'lee' ? can('rv.price') : r.st === 'gm' ? isGM() : r.st === 'acc' ? can('rv.pay') : false;
const rvTg = r => '<span class="tg ' + ({count: 'way', sm: 'near', lee: 'near', gm: 'now', acc: 'way', paid: 'ok'})[r.st] + '"><i></i>' + T('s_' + r.st) + '</span>';
const rvDueH = r => { if (r.st !== 'acc' || !r.due) return ''; const n = daysTo(r.due); return '<span class="tg ' + (n < 0 ? 'now' : n === 0 ? 'near' : 'mut') + '">' + (n < 0 ? nf(-n) + ' ' + T('rvDays') + ' ' + T('rvLate') : n === 0 ? T('rvToday') : n === 1 ? T('rvDue1') : dmy2(r.due)) + '</span>' };

/* ---------- the list ---------- */
function renderRcv() {
  rvLoadRecv(); rvCamQ(); if (rvMoney()) { clearTimeout(rvAskT); rvAskT = setTimeout(rvAskAll, 1500) } const m = $('#main'), key = (rvId || 'list') + (rvVw() || ''); if (m._rv !== key) { m._rv = key; m._tab = '' }
  if (rvId === 'prices') return rvPricesP(); if (rvId === 'new' || !rvId && !rvMoney()) return rvPickP(); if (rvId) { const r = RCV.get(rvId); if (r && rvStf() && !rvCan(r)) return rvPickP(); if (r) return rvPage(r); if (rvOn && rvA.size + rvB.size === 0) return setMain('<div class="emp">' + ic('clock', 28) + '<b>' + T('loading') + '</b></div>'); if (!rvMoney()) return rvPickP() }
  const A = [...RCV.values()].filter(r => rvSee(r) && !rvMt(r) && (!rvF.br || r.br === rvF.br)), op = A.filter(r => r.st !== 'paid'), n = s => A.filter(r => r.st === s).length, my = A.filter(rvMine), mo = rvMoney();
  const F = [['', T('rvOpen'), op, 'prog'], ['my', T('rvMy'), my, 'bad']].concat(mo ? [['hp', T('rvHpN'), A.filter(rvHpNo), 'bad']] : [], RVS.map(s => [s, T('s_' + s), A.filter(r => r.st === s), ({count: 'blu', sm: 'warn', lee: 'warn', gm: 'bad', acc: 'blu', paid: 'good'})[s]])).filter(f => !f[0] || f[0] === rvF.st || f[2].length), cur = F.find(f => f[0] === rvF.st) || F[0];
  const L = cur[2].slice().sort((a, b) => rvMine(b) - rvMine(a) || (cur[0] === 'paid' ? (b.upd || 0) - (a.upd || 0) : (a.st === 'acc' && b.st === 'acc' ? (a.due < b.due ? -1 : 1) : (b.at || 0) - (a.at || 0)))), due = A.filter(r => r.st === 'acc'), dueT = due.filter(r => (r.due || '') <= today()), sm = X => X.reduce((t, r) => t + (r.res ? r.res.payCod : 0), 0);
  const acts = (mo ? '<a class="btn" href="#rcv/prices">▲ ' + T('rvUpP') + '</a>' : '') + (can('rv.count') || can('rv.ok') ? '<button type="button" class="btn pri" id="rvNew">' + ic('plus', 18) + T('rvNew') + '</button>' : '');
  setMain(layH(fsH(T('rvSt'), '<div class="sl">' + F.map(f => siH('data-rvf="' + f[0] + '"', f === cur, f[1], f[2].length, f[3])).join('') + '</div>') + (rvMulti() ? fsH(T('outlet'), '<div class="sl">' + [''].concat(BRS).map(b => siH('data-rvb="' + b + '"', rvF.br === b, b || T('rvAllO'), null, 'idle')).join('') + '</div>') : ''),
    headH(T('rcv') + lvH(), [rvMulti() ? null : outM()], acts) +
    heroH([{i: 'user', l: T('rvMy'), v: nf(my.length), s: '', at: 'data-rvf="my"', on: rvF.st === 'my'}, mo ? {i: 'receipt', l: T('rvPay') + ' · ' + T('rvToday'), v: usd0(sm(dueT)), s: nf(dueT.length) + ' / ' + nf(due.length), at: 'data-rvf="acc"', on: rvF.st === 'acc'} : {i: 'clock', l: T('s_sm'), v: nf(n('sm')), s: '', at: 'data-rvf="sm"', on: rvF.st === 'sm'}, mo ? {i: 'warn', l: T('rvHpN'), v: rvRecv ? nf(A.filter(rvHpNo).length) : '–', s: '', at: 'data-rvf="hp"', on: rvF.st === 'hp'} : {i: 'ok', l: T('s_paid'), v: nf(n('paid')), s: '', at: 'data-rvf="paid"', on: rvF.st === 'paid'}]) +
    lhH(cur[1], L.length) + '<div class="list">' + (L.length ? tblH([[T('rvSup')], [T('outlet')], [T('rvRec')], [T('rvSum'), 'n'], mo ? [T('rvPay'), 'n'] : null, [T('rvSt')]].filter(Boolean), L.map(r => { const l = rvLines(r).filter(x => +x.q > 0 || +x.dm > 0), v = r.v || {}, up = r.res && r.res.up;
      return '<tr data-k="' + esc(r.id) + '" data-rv="' + esc(r.id) + '"' + (rvMine(r) ? ' class="rvM"' : '') + '><td><b>' + esc(r.sup || '–') + '</b><small class="rvs1">' + esc([v.no, r.pn ? poN(r.pn, r.br) : ''].filter(Boolean).join(' · ')) + '</small></td><td>' + esc(r.br) + '</td><td>' + at(r.at) + '<div class="hint">' + esc(r.by || '') + '</div></td><td class="n"><b>' + nf(l.length) + '</b><div class="hint">' + nf(l.reduce((t, x) => t + (+x.q || 0), 0)) + ' ' + T('rvPcs') + '</div></td>' + (mo ? '<td class="n">' + (r.res ? '<b>' + usd(r.pay ? r.pay.a : r.res.payCod) + '</b>' : '–') + '</td>' : '') +
        '<td><div class="tags">' + rvTg(r) + rvDueH(r) + (mo ? rvHpG(r) : '') + (mo && up ? '<span class="tg now">▲ ' + nf(up) + '</span>' : '') + (r.pay ? '<span class="tg mut">' + esc(r.pay.m === 'Other' ? r.pay.mn || 'Other' : r.pay.m) + '</span>' : '') + '</div></td></tr>' })) : '<div class="emp">' + ic('truck', 28) + '<b>' + T('nothing') + '</b></div>') + '</div>'));
}
/* ---------- page 1: choose the PO. One box finds the number of the PO or the company; a company without a PO is found by its name ---------- */
let rvPq = '', rvPt = '', rvPb = '', rvPf = '', rvCf = '', rvIs = null;
/* these pages look and work like Cycle Count: on a PDA the bar below takes the place of the top of the app */
const rvPda = () => { if (tab !== 'rcv') return false; if (rvId === 'new' || !rvId && !rvMoney()) return true; const r = RCV.get(rvId); return r && !(rvStf() && !rvCan(r)) ? (r.st === 'count' || r.st === 'sm') && rvCan(r) : !rvMoney() };
const rvBi = k => RVW[k][0] + ' · <span class="kh">' + RVW[k][1] + '</span>', rvK1 = k => '1 ' + T('rvCtn') + ' = ' + nf(k) + ' ' + T('rvPcs');
/* B: the buttons [[attributes, text, on]], c: the green box [line 1, line 2, can be pressed], w: how much is done, 0 to 1 */
const rvBarH = (back, B, c, w) => '<div class="rkb">' + (back ? '<button type="button" class="rkx" data-rva="' + back + '" aria-label="' + esc(T('rvBack')) + '">‹</button>' : '') + '<div class="rkm">' + B.map(b => '<button type="button" ' + b[0] + ' aria-pressed="' + !!b[2] + '">' + b[1] + '</button>').join('') + '</div><button type="button" class="rko"' + (c[2] ? ' data-rva="out"' : ' disabled') + '><b>' + c[0] + (c[2] ? ic('car', 12) : '') + '</b><span>' + c[1] + '</span></button><button type="button" class="rkx" data-rva="menu" aria-label="' + esc(T('rvMenu')) + '">' + ic('list', 19) + '</button><div class="rkt"><i style="width:' + Math.round((w || 0) * 100) + '%"></i></div></div>';
const rvChp = (at, cls, t, n, on) => '<button type="button" ' + at + ' class="' + cls + '" aria-pressed="' + !!on + '">' + t + ' ' + nf(n) + '</button>';
/* something after the popup is closed (a popup that closes goes one step back in the history first) */
function rvThen(go) { if (!bxBack) return go(); let t = 0; const f = () => { clearTimeout(t); window.removeEventListener('popstate', f); setTimeout(go, 0) }; window.addEventListener('popstate', f); t = setTimeout(f, 500) }
function rvMenuB(r) {
  const cn = r && !rvInv(r), del = r && (isGM() || r.st === 'count' && (r.byId === mineId || can('rv.ok'))), I = (k, i, t, c) => '<button type="button" class="' + (c || '') + '" data-m="' + k + '">' + ic(i, 19) + '<span>' + t + '</span></button>', O = OUTS.length > 1 && !rvMulti() ? OUTS : [];
  box('<h3>' + T('rvMenu') + '</h3><div class="rkl">' + (cn ? I('kb', 'search', T('rvType')) + (canScan() ? I('cam', 'cam', T('scan')) : '') : '') + (r && (!r.po || can('rv.ok')) ? I('sup', 'pen', T('rvSupC')) : '') + (del ? I('del', 'trash', T('rvDel'), 'red') : '') + (r ? '<hr>' : '') + O.map(b => I('o:' + b, 'store', esc(b) + (b === OUT ? ' ✓' : ''))).join('') + tabs().filter(t => t[0] !== 'rcv').map(t => I('t:' + t[0], t[1], tabN(t[0]))).join('') + I('home', 'home', T('rvHome')) + I('lang', 'apps', LANG === 'km' ? 'English' : 'ភាសាខ្មែរ') + '</div>');
  $('#dlg .rkl').addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b) return; const k = b.dataset.m; closeBox(); rvThen(() => { if (k[1] === ':') { if (k[0] === 'o') setOut(k.slice(2)); else location.hash = k.slice(2) } else if (k === 'home') location.href = 'index.html#home'; else if (k === 'lang') $('#lgBtn').click(); else rvAct(k, r) }) });
}
const rvVw = () => location.hash.split('/')[2] || '', rvOrd = br => [...ORD.values()].filter(o => o.st === 'ordered' && (o.lines || []).some(l => +(l.q || {})[br] > 0)).sort((a, b) => ((a.exp || '9') < (b.exp || '9') ? -1 : 1));
const rvHit = (q, br) => { const n = q.toLowerCase().trim(), num = n.replace(/^po[\s.:-]*/, ''), dg = /^\d+$/.test(num); return {n, dg, f: (sup, no) => !n || (dg ? String(poS(no || '', br)).includes(num) : ((sup || '') + ' ' + poN(no || '', br)).toLowerCase().includes(n))} };
/* a PO at one shop: got = its last delivery that was sent, L = the products that did not all come yet, full = everything was counted */
function rvDue(o, br) {
  const D = [...RCV.values()].filter(x => x.po === o.id && x.br === br && x.st !== 'count').sort((a, b) => (b.at || 0) - (a.at || 0)), M = new Map(); (o.lines || []).forEach(l => { const q = +(l.q || {})[br] || 0; if (q > 0) { const k = String(l.pid), x = M.get(k) || {n: l.n, bc: l.bc, q: 0}; x.q += q; M.set(k, x) } });
  D.forEach(d => rvLines(d).forEach(l => { const x = M.get(l.pid); if (x) x.q -= +l.q || 0 })); const L = [...M].filter(x => x[1].q > 0).map(([pid, x]) => { const it = X.byId.get(+pid) || {}; return {pid, n: it.name || x.n || pid, bc: it.bc || x.bc || ''} }); return {got: D[0] || null, L, full: D.length > 0 && !L.length};
}
/* finished deliveries are loaded for some days only. An older PO that is still open is asked for once, else it comes back in the list */
const rvOldA = new Set();
function rvOld(br) {
  rvOrd(br).forEach(o => { if (rvOldA.has(o.id) || (o.oat || o.at || 0) > Date.now() - 9 * 864e5 || [...RCV.values()].some(x => x.po === o.id && x.br === br)) return; rvOldA.add(o.id); rvCol().where('po', '==', o.id).get().then(q => { q.docs.forEach(d => { const x = Object.assign({id: d.id, L: {}}, d.data()); if (!BRS.includes(x.br)) return; rvC.set(d.id, x); if (!RCV.has(d.id)) RCV.set(d.id, x) }); if (q.size) later() }).catch(() => {}) });
}
/* the rows: PO (and companies without a PO when a name is typed). r = correct the company of this delivery */
function rvPoL(br) {
  const A = [...RCV.values()].filter(x => x.br === br && !rvMt(x) && (x.st === 'count' || x.st === 'sm') && rvCan(x)).sort((a, b) => (b.st === 'sm') - (a.st === 'sm') || (b.upd || 0) - (a.upd || 0)), run = new Set(A.filter(x => x.po).map(x => x.po));
  const all = rvOrd(br), U = new Map(all.map(o => [o.id, rvDue(o, br)])), N = all.filter(o => !run.has(o.id)); return {A, O: N.filter(o => !U.get(o.id).full), F: N.filter(o => U.get(o.id).full), got: o => (U.get(o.id) || {}).got};
}
function rvPoH(br, q, r) {
  const H = rvHit(q, br), Z = rvPoL(br), f = r ? '' : rvPf, late = o => o.exp && o.exp < today(), A = r || f === 'late' ? [] : Z.A.filter(x => H.f(x.sup, x.pn)), got = Z.got, O = f === 'run' ? [] : (r ? rvOrd(br) : Z.O).filter(o => H.f(o.sup, o.no) && (f !== 'late' || late(o) && !got(o))).sort((a, b) => !!got(a) - !!got(b));
  const S = supNames(), W = H.n.length > 1 && !H.dg ? S.filter(x => x.toLowerCase().includes(H.n)).slice(0, 8) : [], row = (at, t, sub, rt, c) => '<button type="button" ' + at + ' class="rkr np' + (c || '') + '"><span><b>' + esc(t) + '</b><small>' + sub + '</small></span><span class="rkq">' + (rt || '') + '</span></button>', P = !r && rvPho(), cm = (h, at, x) => P ? '<div class="rkpw" data-k="w' + esc(at) + '">' + h + rvPhC(at, x) + '</div>' : h, tg = (c, t) => '<em class="' + c + '">' + t + '</em>';
  return A.map(x => { const R = rvRows(x), c = R.filter(y => y.on).length; return cm(row('data-k="g' + esc(x.id) + '" data-g="' + esc(x.id) + '"', x.sup || '–', (x.pn ? esc(poN(x.pn, br)) + ' · ' : '') + esc(x.by || '') + ' ' + ic('clock', 12) + ' <i>' + hm(x.at) + '</i>', '<b>' + nf(c) + (x.po ? '/' + nf(R.length) : '') + '</b>' + (x.st === 'sm' ? tg('am', T(rvStf() ? 'rvCfT' : 'rvT2')) : tg('bl', T('rvRun'))), ' on'), 'data-pg="' + esc(x.id) + '"', x) }).join('') +
    O.map(o => { const g = got(o); return cm(row('data-k="o' + esc(o.id) + '" data-o="' + esc(o.id) + '"', o.sup || '–', esc(poN(o.no || '', br)) + ' · ' + (g && !r ? T('rvRec') + ' ' + dmy(ymd(g.at)).slice(0, 5) : nf(o.lines.filter(l => +(l.q || {})[br] > 0).length) + ' ' + T('products')), g ? (r ? tg('', T('rvRec') + ' ' + dmy(ymd(g.at)).slice(0, 5)) : tg('am', T('rvNal'))) : o.exp ? '<b>' + dmy(o.exp).slice(0, 5) + '</b>' + (late(o) ? tg('rd', T('rvLateN')) : '') : ''), 'data-po="' + esc(o.id) + '"', rvPhR(o, br)) }).join('') +
    (r || !H.n ? [] : Z.F.filter(o => H.f(o.sup, o.no))).map(o => { const g = got(o); return row('data-k="g' + esc(g.id) + (rvStf() ? '" disabled' : '" data-g="' + esc(g.id) + '"'), o.sup || '–', esc(poN(o.no || '', br)) + ' · ' + esc(g.by || '') + ' ' + ic('clock', 12) + ' <i>' + dmy(ymd(g.at)).slice(0, 5) + ' ' + hm(g.at) + '</i>', tg('', T('rvRec') + ' ✓')) }).join('') +
    (W.length || H.n.length > 1 && !H.dg ? '<p class="rvh">' + T('rvNoPo') + '</p>' + W.map(x => row('data-s="' + esc(x) + '"', x, '')).join('') + (W.length ? '' : row('data-s="' + esc(q.trim()) + '"', '“' + q.trim() + '”', T('rvNewS'))) : '') ||
    '<div class="emp">' + ic('truck', 28) + '<b>' + T(H.dg ? 'rvNoneN' : 'rvNoneW') + '</b></div>';
}
/* Enter: the only PO that fits, or the company with exactly this name */
/* a phone takes the photo of the invoice from the list, also before the count. Its numbers wait with the order: staff count on the PDA and see only what is different */
const rvPho = () => !rvSml() && !rvNoC && rvStfC() && matchMedia('(pointer:coarse)').matches, rvStfC = () => can('rv.count') || can('rv.ok'), rvPhR = (o, br) => [...RCV.values()].find(x => x.po === o.id && x.br === br && x.st === 'count' && x.ph);
const rvPhC = (at, x) => { const run = x && rvRd && rvRd.id === x.id && rvRd.st === 'run', wt = x && rvRq.includes(x.id); return '<label class="rkcm' + (x && x.ph ? ' ok' : '') + '" aria-label="' + esc(T('rvPhB')) + '">' + (run || wt ? '<i class="sp"></i>' : ic('cam', 22)) + '<small>' + (run || wt ? T('rvPcR') : x && x.ph ? '✓' : T('rvPcB')) + '</small><input type="file" accept="image/*" multiple ' + at + '></label>' };
function rvPhL(t) { const f = [...t.files], g = t.dataset.pg, o = t.dataset.po && ORD.get(t.dataset.po), br = rvPbr(); t.value = ''; if (!f.length) return; const r = g ? RCV.get(g) : o && ([...RCV.values()].find(x => x.po === o.id && x.br === br && x.st === 'count') || rvNewR(br, o.sup || '', o)); if (r) rvAddPh(f, 'inv', r.id) }
const rvPick1 = (el, q) => { const B = [...el.querySelectorAll('[data-o],[data-s],[data-g]')], n = q.trim().toLowerCase(), X = B.filter(b => b.dataset.o || b.dataset.g); return !n ? null : X.length === 1 ? X[0] : B.find(b => b.dataset.s && b.dataset.s.toLowerCase() === n && supNames().includes(b.dataset.s)) };
async function rvStart(br, sup, o) {
  const g = o && [...RCV.values()].find(x => x.po === o.id && x.br === br && x.st === 'count'), d = o && !g ? rvDue(o, br) : null, h = d && d.got; if (g) { rvPq = ''; return rvGo(g.id) }
  if (h && d.full) { if (rvStf()) return render(); rvPq = ''; return rvGo(h.id) } if (h && !await rvSure(T('rvAgQ'), d.L.map(x => [x.n, esc(x.bc)]), T('rvAgY'), T('cancel'))) return; rvPq = '';
  rvGo(rvNewR(br, sup, o).id);
}
function rvNewR(br, sup, o) {
  const now = Date.now(), id = br.split('-')[0] + '_' + now.toString(36) + Math.random().toString(36).slice(2, 5), n = {br, sup, st: 'count', open: 1, at: now, by: ME.name, byId: mineId, upd: now, L: {}, log: [{st: 'count', by: ME.name, at: now, note: ''}]}; if (o) { n.po = o.id; n.pn = o.no || '' } const x = Object.assign({id}, n); rvDr.forEach((y, k) => RCV.delete(k)); rvDr.clear(); rvDr.set(id, x); RCV.set(id, x); return x;
}
const rvPbr = () => { const M = BRS.filter(b => OUTS.includes(b)); return rvMulti() ? (M.includes(rvPb) ? rvPb : M.includes(OUT) ? OUT : M[0]) : OUT };
function rvPickP() {
  const br = rvPbr(), S = [...RCV.values()].filter(r => r.br === br && r.st !== 'count' && !(r.st === 'sm' && can('rv.ok'))).sort((a, b) => (b.upd || 0) - (a.upd || 0)), sent = !rvId && rvPt === 'sent' && !rvStf(), mk = can('rv.count') || can('rv.ok'), Z = rvPoL(br), lt = Z.O.filter(o => o.exp && o.exp < today() && !Z.got(o)).length, n = Z.O.length + Z.A.length; if (!sent) rvOld(br); if (rvPf === 'run' && !Z.A.length || rvPf === 'late' && !lt) rvPf = '';
  setMain('<div class="rvx rvk1">' + rvBarH(rvId ? 'list' : '', rvId && rvMulti() ? BRS.filter(b => OUTS.includes(b)).map(b => ['data-pb="' + b + '"', esc(b), b === br]) : [['data-pt=""', T('rvTo'), !sent]].concat(rvStf() ? [] : [['data-pt="sent"', T('rvSent'), sent]]), [esc(br), sent ? nf(S.length) : nf(n) + ' PO', OUTS.length > 1 && !rvMulti()], 0) +
    (sent ? '<div class="rkc rkf">' + (S.length ? S.map(r => '<button type="button" data-k="' + esc(r.id) + '" data-g="' + esc(r.id) + '" class="rkr np"><span><b>' + esc(r.sup || '–') + '</b><small>' + (r.pn ? esc(poN(r.pn, r.br)) + ' · ' : '') + esc(r.by || '') + ' ' + ic('clock', 12) + ' <i>' + at(r.at) + '</i></small></span><span class="rkq">' + rvTg(r) + '</span></button>').join('') : '<div class="emp">' + ic('truck', 28) + '<b>' + T('nothing') + '</b></div>') + '</div>'
      : mk ? '<div class="rkc rks"><div class="rkw"><input id="rvP1" class="rki" type="search" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" placeholder="' + esc(T('rvFindP')) + '" aria-label="' + esc(T('rvFindP')) + '"></div></div><div class="rkc rkf"><div class="rkg">' + rvChp('data-pf=""', 'bl', T('rvAllP'), n, !rvPf) + (Z.A.length ? rvChp('data-pf="run"', '', T('rvRun'), Z.A.length, rvPf === 'run') : '') + (lt ? rvChp('data-pf="late"', 'rd', T('rvLateN'), lt, rvPf === 'late') : '') + '</div><div id="rvPL">' + rvPoH(br, rvPq) + '</div></div>' : '') + '</div>');
  const i = $('#rvP1'); if (i && i.value !== rvPq) i.value = rvPq;
}
/* correct the company of a delivery */
function rvNewB(r) {
  let q = ''; box('<h3>' + T('rvSupC') + '</h3><form id="rvNF"><input class="in" name="s" type="search" autocomplete="off" enterkeyhint="go" placeholder="' + esc(T('rvFindP')) + '" aria-label="' + esc(T('rvFindP')) + '"></form><div class="rkn1" id="rvNO"></div>');
  const F = $('#rvNF'), N = $('#rvNO'), list = () => { N.innerHTML = rvPoH(r.br, q, r) }, pick = b => { const o = b.dataset.o && ORD.get(b.dataset.o); closeBox(); rvSet(r, {sup: o ? o.sup || '' : b.dataset.s, po: o ? o.id : null, pn: o ? o.no || '' : null}, true); render() };
  F.s.addEventListener('input', () => { q = F.s.value; list() }); F.addEventListener('submit', e => { e.preventDefault(); const b = rvPick1(N, q); if (b) pick(b) }); N.addEventListener('click', e => { const b = e.target.closest('[data-o],[data-s]'); if (b) pick(b) }); list(); if (innerWidth > 700) F.s.focus();
}
/* a popup that closes goes one step back in the history first; the new page comes after that */
function rvGo(id) { const go = () => { if (String(id).split('/')[0] !== rvId) { rvLast = ''; rvKb = false; rvIv.clear(); rvCf = '' } rvIs = null; const h = id ? '#rcv/' + id : '#rcv'; if (location.hash === h) route(); else location.hash = h }; rvThen(go) }

/* ---------- one delivery ---------- */
const rvBar = (r, acts) => headH(esc(r.sup || '–') + (rvMine(r) || isGM() && r.st !== 'paid' ? ' <button type="button" class="rvpen" data-rva="sup" aria-label="' + esc(T('rvSupC')) + '" title="' + esc(T('rvSupC')) + '">' + ic('pen', 17) + '</button>' : ''), [['home', '', esc(r.br)], r.pn ? ['receipt', '', esc(poN(r.pn, r.br))] : null, (r.v || {}).no ? ['file', T('rvInv'), esc(r.v.no)] : null, ['clock', '', at(r.at)]], acts);
function rvSteps(r) {
  const i = RVS.indexOf(r.st), by = (s, f) => { const G = (r.log || []).filter(l => l.st === s && !l.bk), x = f ? G[0] : G[G.length - 1]; return x ? '<span>' + esc(x.by) + '</span> <span>' + dmy(ymd(x.at)).slice(0, 5) + ' ' + hm(x.at) + '</span>' : '' }, nd = (n, name, on, ok, s) => '<div class="' + (ok ? 'ok' : on ? 'on' : '') + '"><i>' + (ok ? ic('ok', 17) : n) + '</i><b>' + name + '</b><span>' + (s || '') + '</span></div>';
  return '<div class="wst rvw">' + nd(1, T('n_count'), i === 0, i > 0, i > 0 ? by('sm') || by('lee', 1) : esc(r.by || '')) + nd(2, T('n_sm'), i === 1, i > 1, i > 1 ? r.sm && r.sm.a ? T('rvAuS') : by('lee') + (r.sm && r.sm.b ? ' <span>(' + T('rvBup') + ')</span>' : '') : '') + nd(3, r.st === 'gm' ? T('s_gm') : T('n_lee'), i === 2 || i === 3, i > 3, i > 3 ? by('acc') : '') + nd(4, T('n_acc'), i === 4, i > 4, i > 4 ? by('paid') : r.st === 'acc' && r.due ? T('rvBy') + ' ' + dmy2(r.due) : '') + '</div>';
}
const rvBkN = r => { const x = (r.log || []).slice(-1)[0]; return x && x.bk && x.note ? '<div class="note">' + ic('warn') + '<span><b>' + esc(x.by) + '</b>: “' + esc(x.note) + '”</span></div>' : '' };
function rvPage(r) {
  if (!rvSee(r)) return setMain('<div class="emp">' + T('nothing') + '</div>'); rvLoadPics(r.id); const me = rvCan(r), back = '<button type="button" class="btn rvbk" data-rva="list" aria-label="' + esc(T('rvBack')) + '">‹</button>', del = isGM() || (r.st === 'count' && (r.byId === mineId || can('rv.ok'))) ? '<button type="button" class="btn dang rvic" data-rva="del" aria-label="' + esc(T('rvDel')) + '" title="' + esc(T('rvDel')) + '">' + ic('trash', 18) + '</button>' : '', bk = '<button type="button" class="btn" data-rva="bk">' + ic('undo', 18) + T('rvBkB') + '</button>', B = (k, t, i) => '<button type="button" class="btn pri" data-rva="' + k + '">' + ic(i || 'ok', 18) + t + '</button>';
  let body = '', acts = '', cls = '';
  if ((r.st === 'count' || r.st === 'sm') && me) return rvWork(r);
  if (r.st === 'lee' && me) { const Z = rvCalc(r); body = rvLeeH(r, Z); acts = back + del + bk + B('next', T(Z.J.gm && !isGM() ? 'rvToGm' : 'rvToAcc'), 'arr'); cls = ' wd' }
  else if (r.st === 'gm' && rvMoney()) { body = rvGmH(r); acts = back + del + (me ? bk + B('next', T('rvGmOk')) : ''); cls = ' wd' }
  else if (r.st === 'acc' && me) { body = rvAccH(r); acts = back + del + bk + B('next', T('rvPaidB')); cls = ' wd' }
  else { body = rvSumH(r); acts = back + del; cls = rvMoney() ? ' wd' : '' }
  setMain('<div class="rvx' + cls + '">' + rvBar(r, acts) + rvSteps(r) + rvBkN(r) + rvOvN(r) + rvXiN(r) + rvNbN(r) + body + '</div>');
}
const rvQ = l => { const k = +l.k || 1, q = +l.q || 0; return k > 1 && q >= k ? ' · ' + n1(q / k) + ' ' + T('rvCtn') : '' };
/* a PDA has no camera: a phone takes the photo of the invoice. The PDA shows a code, the phone opens this delivery with it and the photo comes to the PDA by itself */
let rvNoC = false;
function rvCamQ() { const m = navigator.mediaDevices; if (rvCamQ.d || !m || !m.enumerateDevices) return; rvCamQ.d = 1; m.enumerateDevices().then(L => { rvNoC = !L.some(x => x.kind === 'videoinput'); if (rvNoC) later() }).catch(() => {}) }
const rvSml = () => innerWidth <= 340 || rvNoC && matchMedia('(pointer:coarse)').matches;
let rvSkp = '';   /* this delivery goes on without the photo */
async function rvQr(r, skip) {
  if (!window.qrcode) try { await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'lib/qrcode.js?v=1'; s.onload = ok; s.onerror = no; document.head.appendChild(s) }) } catch (e) { return toast(T('rvQrE'), true) }
  const q = qrcode(0, 'M'); q.addData(location.origin + location.pathname + '#rcv/' + r.id + '/inv'); q.make(); const n = q.getModuleCount(); let d = ''; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += 'M' + x + ' ' + y + 'h1v1h-1z';
  box('<h3>' + T('rvQrB') + '</h3><div class="rvqr' + (skip ? ' s' : '') + '" id="rvQr"><svg viewBox="-3 -3 ' + (n + 6) + ' ' + (n + 6) + '" shape-rendering="crispEdges" role="img" aria-label="QR"><path d="' + d + '"/></svg><ol><li>' + T('rvQr1') + '</li><li>' + T('rvQr2') + '</li><li>' + T('rvQr3') + '</li></ol></div><p class="hint">' + T('rvQrH') + '</p>' + (skip ? '<div class="dact"><button type="button" class="btn" id="rvQrN">' + T('rvQrN') + '</button></div>' : ''));
  const b = $('#rvQrN'); if (b) b.addEventListener('click', () => { rvSkp = r.id; closeBox(); rvThen(() => rvNext(RCV.get(r.id) || r)) });
}
const rvPhH = (r, k, ed) => { const P = (rvPics.get(r.id) || []).filter(p => p.k === k); return '<div class="rvp">' + P.map(p => '<span><button type="button" data-rvz="' + p.id + '"><img src="' + p.d + '" alt=""></button>' + (ed ? '<button type="button" class="rvpx" data-rvpx="' + p.id + '" aria-label="' + esc(T('rvRm')) + '">' + ic('x', 14) + '</button>' : '') + '</span>').join('') + (ed && !(k === 'inv' && rvNoC && rvSml()) ? '<label class="rvpa">' + ic('cam', 24) + '<b>' + (rvJob ? T('rvSaving') : P.length ? T('rvAddPh') : T(k === 'pay' ? 'rvShot' : 'rvPhB')) + '</b><input type="file" accept="image/*" multiple data-rvph="' + k + '"></label>' : '') + (ed && k === 'inv' && rvSml() ? '<button type="button" class="rvpa" data-rva="qr" aria-label="' + esc(T('rvQrB')) + '">' + ic('phone', 22) + '<b>' + T('rvQrB') + '</b></button>' : '') + '</div>' };

const rvIm = l => { const it = rvIt(l); return '<span class="pic">' + (it.img ? '<img src="' + esc(it.img) + '" alt="" loading="lazy">' : ic('cube', 20)) + '</span>' };
/* the products of a delivery: those of the PO first, then what came more. on = it was counted (0 too) */
function rvRows(r) {
  const po = rvPoQ(r), o = rvPo(r), on = l => !!(l && !l.iv && l.q != null), P = r.P || {}, R = [...po.keys()].map(pid => { const l = r.L[pid], x = X.byId.get(+pid), z = o ? (o.lines || []).find(y => String(y.pid) === pid) : null; return {pid, po: po.get(pid), l: l || null, n: (l && l.n) || (x && x.name) || (z && z.n) || pid, bc: (l && l.bc) || (x && x.bc) || (z && z.bc) || '', k: +(l && l.k) || (x && packOf(x)) || 1} });
  rvLines(r).forEach(l => { if (!po.has(l.pid)) R.push({pid: l.pid, po: 0, l: r.L[l.pid], n: rvIt(l).name || l.n || '', bc: l.bc || '', k: +l.k || 1}) }); R.forEach(x => { x.on = on(x.l); x.q = x.on ? +x.l.q || 0 : 0; const i = (P[x.pid] || {}).iq; x.iq = i == null || i === '' ? null : +i }); return R;
}
const rvCp = (q, k) => k > 1 && q >= k ? nf(Math.floor(q / k)) + ' <i>' + T('rvCtn') + '</i>' + (q % k ? ' ' + nf(q % k) + ' <i>' + T('rvPcs') + '</i>' : '') : nf(q) + ' <i>' + T('rvPcs') + '</i>';
/* page 2 and 3: count, then compare with the invoice. The same two pages for the staff and for the Store Manager */
const rvInv = r => { const v = rvVw(); return v ? v === 'inv' : r.st === 'sm' };
function rvWork(r) {
  const inv = rvInv(r), R = rvRows(r), ok = can('rv.ok'), c = R.filter(x => x.on).length, D = R.filter(x => x.q > 0 || x.iq > 0), f = D.filter(x => x.iq != null).length, done = inv ? D.length > 0 && D.every(x => x.iq != null) : !!r.po && c > 0 && c === R.length, fix = done || innerWidth > 600, B = (k, t) => '<button type="button" class="rkp" data-rva="' + k + '">' + t + ic('arr', 19) + '</button>';
  setMain('<div class="rvx ' + (inv && innerWidth > 980 ? 'rvk2' : 'rvk1') + (fix ? ' fx' : '') + '">' + rvBarH(inv && r.st === 'count' ? 'cnt' : 'list', [['data-rva="cnt"', T('rvT1'), !inv], ['data-rva="' + (r.st === 'count' ? 'toinv' : 'inv') + '"', T('rvT2'), inv]], [r.pn ? esc(poN(r.pn, r.br)) : T('rvNoPo'), inv ? nf(f) + '/' + nf(D.length) : nf(c) + (r.po ? '/' + nf(R.length) : '')], inv ? f / (D.length || 1) : r.po ? c / (R.length || 1) : 0) + rvBkN(r) + (inv ? rvInvH(r, R) : rvCntH(r, R)) +
    '<div class="rkn' + (fix ? ' fix' : '') + '">' + (inv ? (r.st === 'sm' ? '<button type="button" class="rkp wh" data-rva="bk">' + T('rvBkB') + '</button>' : '') + B('next', T(ok ? 'rvToLee' : r.st === 'sm' ? 'rvCfB' : rvStf() ? 'rvDn' : 'rvToSm')) : B('toinv', T('rvNx'))) + '</div></div>');
  if (!inv) rvFoc();
}
/* the line under the scan box: company, who counted */
const rvLn = r => '<p class="rkh"><b>' + esc(r.sup || '–') + '</b>' + (rvMoney() ? ' · ' + esc(r.br) : '') + (r.st === 'sm' ? ' · ' + esc(r.by || '') + ' ' + at(r.at) : '') + '</p>';
/* page 2: scan, type carton and pieces, save. How many were ordered is not shown, so everybody really counts */
function rvCntH(r, R) {
  const o = rvPo(r), fr = o && r.br === OUT ? freeOf(o) : [], A = R.filter(x => !x.on), C = R.filter(x => x.on).sort((a, b) => (b.l.t || 0) - (a.l.t || 0)), N = r.po ? R.filter(x => !x.po) : []; if (rvCf === 'a' && !A.length || rvCf === 'c' && !C.length || rvCf === 'n' && !N.length) rvCf = '';
  const row = x => '<button type="button" data-k="l' + esc(x.pid) + '" data-rvl="' + esc(x.pid) + '" class="rkr' + (x.on ? ' on' : '') + '">' + rvIm(x.l ? Object.assign({pid: x.pid}, x.l) : x) + '<span><b>' + esc(x.n) + '</b><small>' + esc(x.bc) + (x.k > 1 ? ' · ' + rvK1(x.k) : '') + (x.on && x.l.t ? ' ' + ic('clock', 12) + ' <i>' + hm(x.l.t) + '</i>' : '') + (x.l && x.l.dm ? ' · <i class="red">' + T('rvDmg') + ' ' + nf(x.l.dm) + '</i>' : '') + (r.po && !x.po ? ' · <i class="amb">' + T('rvNotPo') + '</i>' : '') + (rvNs(x) ? ' · <i class="amb">' + T('rvNsc') + '</i>' : '') + rvNbT(x.l) + rvXt(x.pid, x.l) + '</small></span><span class="rkq">' + (x.on ? '<b>' + nf(x.q) + ' ' + T('rvPcs') + '</b><em class="bl">✓ ' + (x.k > 1 && x.q >= x.k ? nf(Math.floor(x.q / x.k)) + ' ' + T('rvCtn') + (x.q % x.k ? ' ' + nf(x.q % x.k) + ' ' + T('rvPcs') : '') : T('rvList')) + '</em>' : '<b class="mut">–</b>') + '</span></button>', L = rvCf === 'a' ? A : rvCf === 'c' ? C : rvCf === 'n' ? N : A.concat(C), cam = canScan() && matchMedia('(pointer:coarse)').matches && innerWidth > 340;
  return '<div class="rkc rks"><div class="rkw"><input id="rvS" class="rki" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="' + (rvKb ? 'text' : 'none') + '" enterkeyhint="go" placeholder="' + esc(T(rvKb ? 'rvType' : 'rvWait')) + '" aria-label="' + esc(T('rvScan')) + '">' + (rvKb || innerWidth > 600 ? '<button type="button" class="rkx" data-rva="kb" aria-pressed="' + rvKb + '" aria-label="' + esc(T('rvType')) + '" title="' + esc(T('rvType')) + '">' + ic(rvKb ? 'x' : 'search', 19) + '</button>' : '') + (cam ? '<button type="button" class="rkx" data-rva="cam" aria-label="' + esc(T('scan')) + '">' + ic('cam', 20) + '</button>' : '') + '</div>' + rvLn(r) + '</div>' +
    '<div class="rkc rkf">' + (R.length ? '<div class="rkg">' + (A.length ? rvChp('data-cf="a"', '', T('rvNyC'), A.length, rvCf === 'a') : '') + rvChp('data-cf="c"', 'bl', T('rvList'), C.length, rvCf === 'c') + (N.length ? rvChp('data-cf="n"', 'rd', T('rvNotPo'), N.length, rvCf === 'n') : '') + '</div>' + L.map(row).join('') : '<div class="emp">' + ic('scan', 28) + '<b>' + T('rvEmpty') + '</b></div>') + '</div>' +
    (fr.length ? '<div class="note rvf1">' + ic('gift') + '<span><b>' + T('rvFrG') + '</b><br>' + fr.map(f => esc(f.name)).join('<br>') + '</span></div>' : '');
}
/* page 3: what was counted against the invoice. The numbers come from the photo, or are typed */
const rvIv = new Map();
function rvInvH(r, R) {
  const D0 = R.filter(x => x.q > 0 || x.iq != null || x.po || x.l && x.l.iv), d = x => x.iq == null ? null : x.q - x.iq, kd = x => d(x) == null ? (x.q > 0 || x.l && x.l.iv ? 'e' : 'z') : d(x) ? 'b' : 's', G = k => D0.filter(x => kd(x) === k), ok = can('rv.ok') || rvMoney() || r.st === 'sm', rd = rvRd && rvRd.id === r.id ? rvRd : null, ph = (rvPics.get(r.id) || []).filter(p => p.k === 'inv').length, eq = x => rvStf() && r.st === 'count' && kd(x) === 's' && !(r.P[x.pid] || {}).ih && x.q > 0, EQ = D0.filter(eq), D = (rvIs && rvIs.id === r.id ? D0.filter(x => rvIs.S.has(x.pid)) : D0.filter(x => x.q > 0 || x.l && x.l.iv).concat(D0.filter(x => !(x.q > 0 || x.l && x.l.iv))).filter(x => !eq(x)));
  const row = x => { const z = rvIv.get(x.pid) || {}, q = x.iq, a = z.c != null ? z.c : q == null || x.k < 2 ? '' : Math.floor(q / x.k), b = z.p != null ? z.p : q == null ? '' : x.k < 2 ? q : q % x.k, e = d(x), no = kd(x) === 'z', F = (w, v) => '<label><input class="rki" id="iv' + w + '_' + esc(x.pid) + '" data-iv="' + w + '" data-p2="' + esc(x.pid) + '" inputmode="numeric" autocomplete="off" aria-label="' + esc(T(w === 'c' ? 'rvCtnF' : 'rvPcsF')) + '" value="' + v + '"><span>' + T(w === 'c' ? 'rvCtn' : 'rvPcs') + '</span></label>';
    return '<div class="rvi' + (e == null ? '' : e ? ' bad' : ' ok') + '" data-k="i' + esc(x.pid) + '">' + rvIm(x.l ? Object.assign({pid: x.pid}, x.l) : x) + '<div class="rvi1"><b>' + esc(x.n) + '</b><small>' + esc(x.bc) + (ok && x.po ? ' · <i' + (x.po !== x.q ? ' class="amb"' : '') + '>PO ' + nf(x.po) + '</i>' : '') + (r.po && !x.po ? ' · <i class="amb">' + T('rvNotPo') + '</i>' : '') + (x.l && x.l.c0 != null && x.l.c0 !== x.q ? ' · ' + T('rvWas') + ' ' + nf(x.l.c0) : '') + (x.l && x.l.dm ? ' · <i class="red">' + T('rvDmg') + ' ' + nf(x.l.dm) + '</i>' : '') + (no ? ' · <i class="amb">' + T('rvNcm') + '</i>' : '') + (rvNs(x) ? ' · <i class="amb">' + T('rvNsc') + '</i>' : '') + rvNbT(x.l) + rvXt(x.pid, x.l) + '</small></div>' +
      '<button type="button" class="rvi2" data-rvl="' + esc(x.pid) + '"><span>' + T('rvCnt') + ' <b>' + nf(x.q) + ' ' + T('rvPcs') + '</b></span>' + (x.k > 1 && x.q >= x.k ? '<small>' + rvCp(x.q, x.k) + '</small>' : '') + '</button><div class="rvi3"><span>' + T('rvInv') + ' <b>' + (q == null ? '–' : nf(q) + ' ' + T('rvPcs')) + '</b></span><div>' + (x.k > 1 ? F('c', a) : '') + F('p', b) + '</div></div><div class="rvi4">' + (e == null ? no ? '' : '<i class="q">?</i>' : e ? '<b>' + (e > 0 ? '+' : '−') + nf(Math.abs(e)) + '</b>' : ic('ok', 20)) + '</div></div>' };
  const run = rd && rd.st === 'run', st = !rd ? r.rg && Date.now() - r.rg < 9e4 ? '<span class="rkrd">' + T('rvPcW') + '</span>' : '' : run ? '<span class="rkrd"><b>' + T(rd.dl ? 'rvReadL' : 'rvReadP') + '</b><span class="rvpr"><i style="width:' + Math.round((rd.p || 0) * 100) + '%"></i></span></span>' : rd.m ? '<span class="rkrd' + (rd.bad ? ' amb' : '') + '">' + T(rd.m === 'rvReadOk' ? 'rvRd1' : rd.m === 'rvReadS' ? 'rvRd2' : 'rvRd3') + '</span>' : '';
  const ch = (k, c, t) => { const n = G(k).length; return n || k === 's' ? rvChp('data-if="' + k + '"', c, t, n, rvIs && rvIs.id === r.id && rvIs.k === k) : '' }, big = innerWidth > 980 && ph;
  const body = '<div class="rkc rks' + (ph ? ' ph' : '') + '"><div class="rvph1' + (ph ? '' : ' no') + '">' + rvPhH(r, 'inv', true) + '</div>' + (st || ph ? '<div class="rkrw">' + st + (ph && !run ? '<button type="button" class="rkbt" data-rva="read">' + T(rd || r.rd ? 'rvReadA' : 'rvRead') + '</button>' : '') + '</div>' : '') + rvLn(r) + '</div><div class="rkc rkf"><div class="rkg">' + ch('s', 'gr', T('rvSame')) + ch('b', 'rd', T('rvDfN')) + ch('e', '', T('rvLf')) + ch('z', 'am', T('rvNcm')) + '</div>' + (EQ.length && !(rvIs && rvIs.id === r.id) ? '<button type="button" class="rkeq' + (D.length ? '' : ' all') + '" data-if="s">' + ic('ok', D.length ? 20 : 34) + '<b>' + (D.length ? T('rvEqN').replace('{n}', nf(EQ.length)) : T('rvEqA')) + '</b></button>' : '') + D.map(row).join('') + '</div>';
  return big ? '<div class="rvg">' + rvPane(r, 'inv') + '<div class="rvm1">' + body + '</div></div>' : body;
}
/* the quantity of one product, as in Cycle Count: carton and pieces, Save. Counted before: type only what is more, or change the number on top */
function rvEnt(r, pid, c, nw) {
  const x = rvRows(r).find(y => y.pid === pid) || (p => ({pid, po: 0, l: null, n: p.name, bc: p.bc, k: packOf(p) || 1, on: false, q: 0}))(X.byId.get(+pid) || {name: pid, bc: c || ''}), k = x.k, v = x.on, l = x.l || {}, Q = (id, a, b) => '<div class="rvq2' + (k > 1 ? '' : ' one') + '">' + (k > 1 ? '<label><span>' + rvBi('rvCtnF') + '</span><input class="rki" id="' + id + 'c" inputmode="numeric" autocomplete="off" value="' + a + '"></label>' : '') + '<label><span>' + rvBi('rvPcsF') + '</span><input class="rki" id="' + id + 'p" inputmode="numeric" autocomplete="off" value="' + b + '"></label></div>';
  const im = rvIm(x.l ? Object.assign({pid}, x.l) : x);
  box('<form id="rvE" autocomplete="off"><div class="rkeh"><div><b>' + RVW.rvT1[0] + ' · ' + esc(r.sup || '') + '</b><span>' + RVW.rvT1[1] + ' · ' + RVW.rcv[1] + '</span></div><button type="button" data-close>' + ic('x', 18) + T('rvCanc') + '</button></div><div class="rkeb' + (v ? ' two' : '') + (X.byId.has(+pid) && !rvXg(pid) ? ' sv1' : '') + '"><div class="rkep">' + im + '<div><b>' + esc(x.n) + '</b><div class="rkec"><span class="c">' + esc(x.bc) + (c && !nw ? ' ✓' : '') + '</span>' + (nw || l.nb ? '<span class="am">' + T('rvNb') + ' ' + esc(nw ? c : l.nb) + '</span>' : '') + (k > 1 ? '<span>' + rvK1(k) + '</span>' : '') + (r.po && !x.po ? '<span class="am">' + T('rvNotPo') + '</span>' : '') + '</div></div></div>' +
    (v ? '<div class="rkbr sv"><p>' + rvBi('rvList') + '<em>' + T('rvSavd') + ' ' + hm(l.t || Date.now()) + '</em></p>' + Q('a', k > 1 ? Math.floor(x.q / k) : '', k > 1 ? x.q % k : x.q) + '</div><div class="rkbr bl"><p>' + rvBi('rvMoreF') + '</p>' + Q('b', '', '') + '</div>' : '<div class="rkbr">' + Q('a', '', '') + '</div>') + (X.byId.has(+pid) ? '<div class="rvxp" id="rvXp"></div>' : '') +
    '<div class="rksv"><div class="rkto"><span><span class="lb">' + rvBi('rvTt') + '</span><small id="rvTc"></small></span><b id="rvTo"></b></div><button class="rkp" id="rvSv">' + rvBi('rvSaveB') + '</button></div><div class="rvdm"><label>' + T('rvDmg') + '<input class="rki" id="dmq" inputmode="numeric" autocomplete="off" value="' + (l.dm || '') + '"></label>' + (v ? '<button type="button" class="rkbt red" id="rvEx">' + T('rvRm') + '</button>' : '') + '</div></div></form>');
  $('#dlg').classList.add('rvtp'); const ts = $('#toast') || document.querySelector('.toast'); if (ts && !ts.classList.contains('bad')) ts.classList.remove('on', 'show'); const F = $('#rvE'), I = [...F.querySelectorAll('.rvq2 input')], g = id => { const e = $('#' + id); return e && e.value !== '' ? parseInt(e.value, 10) || 0 : null }, two = id => { const a = g(id + 'c'), b = g(id + 'p'); return a == null && b == null ? null : (a || 0) * k + (b || 0) }, q0 = v ? x.q : null;
  const calc = () => { const a = two('a'), b = v ? two('b') : null; if (a == null && b == null) return null; const now = ((RCV.get(r.id) || r).L[pid] || {}).q, base = v && a === q0 && now != null ? +now : a || 0; return base + (b || 0) }, sum = () => { const t = calc(), e = $('#rvTo'); if (e) e.textContent = nf(t || 0) + ' ' + T('rvPcs'); const m = $('#rvTc'); if (m) m.innerHTML = t != null && k > 1 && t >= k ? rvCp(t, k) : ''; if (XP) xB() };
  /* the expiry date: one date for all pieces, or more dates with the pieces of each. The first one has what is left of the total */
  const XP = $('#rvXp'), x0 = rvXx(l), XR = x0.length ? x0.map(x => ({s: dmy2(x.d), q: x.q})) : [{s: '', q: ''}]; let xo = !x0.length && (!!l.nx || rvXg(pid)), xt = false;
  const xN = i => { const t = calc() || 0, o = XR.slice(1).reduce((n, x) => n + (+x.q || 0), 0); return i ? +XR[i].q || 0 : t - o };
  const xH = i => { const s = XR[i].s, d = rvXp(s), n = s.replace(/\D/g, '').length; if (!d) return n > 7 || n === 6 ? '<b class="red">' + T('rvXb') + '</b>' : '<small>' + T('rvXf') + '</small>'; const z = rvXv(pid, d); return '<b class="' + (z > 1 ? 'red' : z ? 'amb' : 'grn') + '">' + (z === 1 && !i ? T('rvXs') + ' · ' : '') + rvXw(d) + '</b><small>' + (i ? '' : z > 1 ? T('rvXf') : [n < 8 ? dmy2(d) : '', XR.length > 1 && !i ? nf(Math.max(0, xN(0))) + ' ' + T('rvPcs') : ''].filter(Boolean).join(' · ')) + '</small>' };
  const xB = () => { const b = $('#xB'); if (b) b.innerHTML = xo ? T('rvXc') : rvXp(XR[0].s) ? ic('plus', 14) + T('rvXa') : T('rvXo'); XR.forEach((x, i) => { const e = $('#xh' + i); if (e) e.innerHTML = xH(i) }) };
  const xD = () => { if (!XP) return; XP.classList.toggle('no', xo); XP.innerHTML = '<p><span>' + (xo ? T('rvXz') : rvBi('rvX')) + '</span><button type="button" id="xB"></button></p>' + (xo ? '' : XR.map((x, i) => '<div class="rvxr' + (i ? ' m' : '') + '"><input class="rki" id="xd' + i + '" data-xd="' + i + '" inputmode="numeric" autocomplete="off" placeholder="DD/MM/YY" aria-label="' + esc(T('rvX')) + '" value="' + esc(x.s) + '">' + (i ? '<input class="rki" id="xq' + i + '" data-xq="' + i + '" inputmode="numeric" autocomplete="off" placeholder="' + esc(T('rvPcs')) + '" aria-label="' + esc(T('rvPcsF')) + '" value="' + esc(x.q) + '">' : '') + '<span id="xh' + i + '"></span>' + (i ? '<button type="button" data-xr="' + i + '" aria-label="' + esc(T('rvRm')) + '">' + ic('x', 15) + '</button>' : '') + '</div>').join('')); xB() };
  /* what is saved: null = something is missing, the cursor is there */
  const xG = t => {
    if (!XP || !(t > 0)) return {}; if (xo) { if (rvXk(pid)) return {x: null, nx: 1}; return {x: null, nx: null} } const no = (id, k) => { toast(T(k), true); const e = $('#' + id); if (e) e.focus(); return null }, x = [];
    for (let i = 0; i < XR.length; i++) { const d = rvXp(XR[i].s), q = i ? +XR[i].q || 0 : xN(0); if (!d) return no('xd' + i, XR[i].s ? 'rvXb' : 'rvXn'); if (i && !q) return no('xq' + i, 'rvQtyN'); if (!i && q < 1) return no('xq' + (XR.length - 1), 'rvXq'); x.push({d, q}) } return {x, nx: null};
  };
  const typed = () => xt || I.some(e => e.value !== e.defaultValue) || $('#dmq').value !== $('#dmq').defaultValue;
  const save = quiet => { const t = calc(), dm = g('dmq') || 0, xg = t == null ? {} : xG(t); if (!xg) return false; if (t == null) { toast(T('rvQtyN'), true); I[0].focus(); return false } if (t > 99999 || (g('ac') || 0) > 9999 || (g('bc') || 0) > 9999) { toast(T('rvBigN'), true); return false } rvLast = pid; const e = Object.assign({q: t, iv: null, t: Date.now(), by: ME.name}, xg); if (xg.x) rvXo(pid, 0, r); else if (xg.nx && (rvXk(pid) < 2 || can('rv.ok'))) rvXo(pid, 1, r); if (dm || l.dm) e.dm = dm || null; if (c) e.sc = 1; else if (!v) e.sc = 0; if (nw) { e.nb = c; if (nw !== 2) rvCdSet(c, pid, r); nw = 2 } const r1 = RCV.get(r.id) || r; rvSet(r1, {L: {[pid]: r1.L[pid] ? e : Object.assign({n: x.n, bc: x.bc, k}, e)}}, true); if (!quiet) { closeBox(); render(); rvFoc(); toast(T('rvSavd') + ' · ' + nf(t) + ' ' + T('rvPcs') + (k > 1 && t >= k ? ' (' + rvCp(t, k).replace(/<[^>]+>/g, '') + ')' : '')) } return true };
  /* a product scanned while this window is open: this one is saved, the next one opens */
  const scan = code => { const p = rvBy(code); if (p && String(p.pid) === pid || nw && rvKey(code) === rvKey(c)) { rvBeep(true); return I[I.length - 1].focus() } if (typed() && !save(true)) return rvBeep(false); rvCode(code) };
  let bs = '', bt = 0, el = null, ov = ''; const back = () => { if (el) { el.value = ov; if (el.dataset.xd) { XR[+el.dataset.xd].s = ov; xB() } else if (el.dataset.xq) { XR[+el.dataset.xq].q = ov; xB() } } const z = bs; bs = ''; return z };
  F.addEventListener('keydown', e => { const t = e.target; if (!t.matches('input')) return; if (e.key === 'Enter' || e.key === 'Tab' && bs.length > 5) { e.preventDefault(); if (bs.length > 5 && Date.now() - bt < 300) { clearTimeout(rvTy); return scan(back()) } const A = [...F.querySelectorAll('.rvq2 input')], n = A[A.indexOf(t) + 1]; if (t.id.endsWith('c') && n) return n.focus(); const xd = $('#xd0'); if (xd && t !== xd && A.includes(t) && calc() > 0 && !rvXp(XR[0].s)) return xd.focus(); if (t.dataset.xd > 0 && !(+XR[t.dataset.xd].q > 0)) return $('#xq' + t.dataset.xd).focus(); return void save() } if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) { const n = Date.now(); if (n - bt > 90 || el !== t) { bs = ''; el = t; ov = t.value } bs += e.key; bt = n } });
  /* the date: numbers only, the lines come by themselves. A barcode that lands here is a scan */
  const xI = t => { const i = +t.dataset.xd, w = t.value, n = w.replace(/\D/g, ''); xt = true; if (n.length > 8) { clearTimeout(rvTy); rvTy = setTimeout(() => { if (!t.isConnected) return; const c = bs.length > 5 ? back() : n.slice(XR[i].s.replace(/\D/g, '').length); t.value = XR[i].s; scan(c) }, 240); return } const p = w.split(/\D+/); if (/\D$/.test(w) && p.length > 1 && p[p.length - 2].length === 1 && w.length > XR[i].s.length) p[p.length - 2] = '0' + p[p.length - 2]; const z = p.join(''), s = z.length > 4 ? z.slice(0, 2) + '/' + z.slice(2, 4) + '/' + z.slice(4) : z.length > 2 ? z.slice(0, 2) + '/' + z.slice(2) : z; if (s !== w && t.selectionStart === w.length) t.value = s; XR[i].s = s; xB() };
  if (XP) { xD(); XP.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; xt = true; let f = 'xd0'; if (b.dataset.xr) { XR.splice(+b.dataset.xr, 1); f = '' } else if (xo) xo = false; else if (rvXp(XR[0].s)) { if (XR.length < 5) XR.push({s: '', q: ''}); f = 'xd' + (XR.length - 1) } else { xo = true; f = '' } xD(); sum(); if (f) $('#' + f).focus() }) }
  F.addEventListener('input', e => { const t = e.target; if (t.dataset.xd) return xI(t); if (t.dataset.xq) { const z = t.value.replace(/\D/g, '').slice(0, 5); if (z !== t.value) t.value = z; XR[+t.dataset.xq].q = z; xt = true; return xB() } const o = t._v == null ? t.defaultValue : t._v, w = t.value; if (w.length - o.length > 5 || w.length > 5) { clearTimeout(rvTy); rvTy = setTimeout(() => { if (!t.isConnected) return; const c = bs.length > 5 ? back() : w.length - o.length > 5 && w.startsWith(o) ? w.slice(o.length) : w; t.value = el === t && ov.length < 6 ? ov : o.length < 6 ? o : ''; sum(); scan(c) }, 240); return } const z = w.replace(/\D/g, ''); if (z !== w) t.value = z; t._v = z; sum() });
  F.addEventListener('focusin', e => { if (e.target.select) e.target.select() }); F.addEventListener('submit', e => { e.preventDefault(); save() }); const rx = $('#rvEx'); if (rx) rx.addEventListener('click', () => { closeBox(); rvLast = ''; if (l.nb) rvCdSet(l.nb, null, r); rvSet(RCV.get(r.id) || r, {L: {[pid]: null}}, true); render(); rvFoc() });
  sum(); I[I.length - 1].focus();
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
function rvLoadPics(id) { if (rvPicId === id) return; if (rvPicUn) rvPicUn(); rvPicId = id; rvZ = 0; rvBig = false; rvPicUn = id ? rvPc().where('rid', '==', id).onSnapshot(q => { if ($('#rvQr') && q.size > (rvPics.get(id) || []).length) { closeBox(); toast(T('rvQrO') + ' ✓') } rvPics.set(id, q.docs.map(d => Object.assign({id: d.id}, d.data())).sort((a, b) => a.at - b.at)); later(); rvAuto() }, qErr) : null }
let rvBig = false;
const rvImg = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('img')); i.src = src });
function rvJpg(im, max, lim) { let w = max, q = .74, d = ''; for (let i = 0; i < 9; i++) { const k = Math.min(1, w / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, c.width, c.height); d = c.toDataURL('image/jpeg', q); if (d.length <= lim) break; if (q > .5) q -= .08; else w *= .86 } return d }
async function rvAddPh(files, k, id0) {
  const r = RCV.get(id0 || rvId), L = [...files].filter(f => /^image\//.test(f.type)).slice(0, 6); if (!r || !L.length) return; rvJob++; render(); if (id0 && !rvPics.has(r.id)) try { const q = await rvPc().where('rid', '==', r.id).get(); rvPics.set(r.id, q.docs.map(d => Object.assign({id: d.id}, d.data())).sort((a, b) => a.at - b.at)) } catch (e) {}
  for (const f of L) { const u = URL.createObjectURL(f); try { const im = await rvImg(u), d = k === 'pay' ? rvJpg(im, 1300, 200000) : rvJpg(im, 2100, 900000), id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), p = {rid: r.id, k, d, at: Date.now(), by: ME.name}; rvPics.set(r.id, (rvPics.get(r.id) || []).concat([Object.assign({id}, p)])); rvPc().doc(id).set(p).catch(dErr) } catch (e) { toast(T('rvReadNo'), true) } URL.revokeObjectURL(u) }
  rvJob--; const x = RCV.get(rvAl.get(r.id) || r.id); if (k === 'inv' && x && (x.st === 'count' || x.st === 'sm')) { rvSet(x, {ph: (rvPics.get(r.id) || []).filter(p => p.k === 'inv').length}, true); if (id0) toast(T('rvPcK')); if (rvRd && rvRd.st === 'run') { if (rvRd.id === x.id) rvRd.again = 1; else if (!rvRq.includes(x.id)) rvRq.push(x.id) } else rvReadI(x) } render();
}
async function rvSmall(id) { for (const p of (rvPics.get(id) || []).slice()) if (p.k === 'inv' && p.d.length > 260000) try { const d = rvJpg(await rvImg(p.d), 1400, 240000); if (d.length < p.d.length) await rvPc().doc(p.id).set({d}, {merge: true}) } catch (e) {} }
async function rvClean() {
  if (lsG('rv_clean') === today()) return; lsS('rv_clean', today());
  try { const q = await rvPc().where('at', '<', Date.now() - RV_KEEP * 864e5).limit(40).get(), seen = new Map(); for (const d of q.docs) { const id = d.data().rid; if (!seen.has(id)) { const r = await rvCol().doc(id).get(); seen.set(id, !r.exists || r.data().st === 'paid' && (r.data().pay || {}).at < Date.now() - RV_KEEP * 864e5) } if (seen.get(id)) await rvPc().doc(d.id).delete() } } catch (e) {}
}

/* ---------- the invoice reader, in this phone or computer ---------- */
let rvWk = null, rvSeq = 0, rvRq = [];   /* rvRq: photos of other orders that wait for the reader */
function rvAuto() { const r = RCV.get(rvId); if (r && r.st === 'sm' && rvCan(r) && rvInv(r) && !r.rd && !(rvRd && (rvRd.id === r.id || rvRd.st === 'run')) && !rvRows(r).some(x => x.iq != null) && (rvPics.get(r.id) || []).some(p => p.k === 'inv')) return void rvReadI(r); if (r && r.st === 'lee' && can('rv.price') && !isGM() && !r.rd && !rvRd && (r.v || {}).tot == null && innerWidth > 700 && (rvPics.get(r.id) || []).some(p => p.k === 'inv')) rvReadI(r) }
async function rvReadI(r) {
  if (rvRd && rvRd.st === 'run') return; const P = (rvPics.get(r.id) || []).filter(p => p.k === 'inv'), id = r.id; if (!P.length) return toast(T('rvPhN'), true);
  const S = rvRd = {id, st: 'run', p: 0, dl: 1}, tell = () => { if (rvId === id) later() }, end = (m, bad) => { S.st = ''; S.m = m; S.bad = bad; if (!rvId) toast(T(bad ? 'rvPcN' : 'rvPcD'), bad); if (!rvId) later(); else tell(); const y = S.again ? id : rvRq.shift(), x = y && RCV.get(y); if (x && (x.st === 'count' || x.st === 'sm')) rvReadI(x) }; if (r.st === 'count') rvSet(r, {rg: Date.now()}, true); render();
  try {
    if (!rvWk) rvWk = new Worker('lib/invoice-read.js?v=2'); const pages = [];
    for (let i = 0; i < P.length; i++) {
      const im = await rvImg(P[i].d), c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(im, 0, 0); const b = g.getImageData(0, 0, c.width, c.height).data.buffer, n = ++rvSeq;
      pages.push(await new Promise((ok, no) => { rvWk.onerror = () => no(new Error('worker')); rvWk.onmessage = e => { const m = e.data; if (m.prog != null) { S.dl = m.prog < 1 ? 1 : 0; S.p = m.prog < 1 ? m.prog : 0; return tell() } if (m.id !== n) return; if (m.err) return no(new Error(m.err)); if (m.page) return ok(m.page); S.dl = 0; S.p = (i + m.step) / P.length; tell() }; rvWk.postMessage({id: n, buf: b, w: c.width, h: c.height, words: 1}, [b]) }));
    }
    const x = RCV.get(id); if (!x) return; const R0 = rvRows(x), L = R0.map(y => { const it = X.byId.get(+y.pid) || {}; return {pid: y.pid, q: y.on ? y.q : y.po, o: y.on ? 0 : 1, codes: [y.bc, it.bc, it.bc2].concat(rvCdOf(y.pid)).filter(Boolean)} }), o = RC.pages(pages, L), mt = rvMt(x), ch = {P: {}, v: {}, rg: null, rdk: o.gross != null ? 1 : null}, P0 = x.P || {}, iq = (k, q) => (P0[k] || {}).ih ? {} : {iq: q}, nl = y => ({n: y.n, bc: y.bc, k: y.k, q: 0, iv: 1, by: ME.name, t: Date.now()});
    Object.entries(o.P).forEach(([k, p]) => { ch.P[k] = Object.assign({u: p.u, dc: p.dc || 0, r: null, s: null}, iq(k, p.iq)); if (!x.L[k] && !mt) { const y = R0.find(y => y.pid === k); if (y) (ch.L || (ch.L = {}))[k] = nl(y) } });
    let ex = 0; o.extra.forEach(e => { const p = rvBy(e.c); if (!p) return; const k = String(p.pid); if (o.P[k]) return; if (!x.L[k] && !mt) (ch.L || (ch.L = {}))[k] = nl({n: p.name, bc: p.bc, k: packOf(p) || 1}); ch.P[k] = Object.assign({u: e.u, dc: 0, r: null, s: null}, iq(k, e.q)); ex++ });
    if (o.no) ch.v.no = o.no; if (o.d) ch.v.d = o.d; if (o.dp != null) ch.v.dp = o.dp; if (o.cp != null) { ch.v.cp = o.cp; ch.v.cm = o.cm || 'inv' } if (o.days != null) ch.v.days = o.days; if (o.tot != null) ch.v.tot = o.tot; if (o.ot.length) ch.v.ot = o.ot.map(z => ({k: z.k, n: z.n, a: z.a}));
    const got = Object.keys(o.P).length; if (x.st === 'lee' || got && o.tot != null) ch.rd = 1; rvIv.clear(); rvSet(x, ch, true); end(!got && o.tot == null ? 'rvReadNo' : o.miss.length || o.tot == null ? 'rvReadS' : 'rvReadOk', !got || o.miss.length > 0 || o.tot == null);
  } catch (e) { if (rvWk) { try { rvWk.terminate() } catch (x) {} rvWk = null } const x = RCV.get(id); if (x && x.rg) rvSet(x, {rg: null}, true); end('rvReadNo', 1) }
}

/* ---------- the PDA: it types the code and presses Enter ---------- */
let rvAu = null, rvTy = 0, rvBs = '', rvBt = 0, rvB0 = null;
function rvBeep(ok) { try { rvAu = rvAu || new (window.AudioContext || window.webkitAudioContext)(); const t = rvAu.currentTime, o = rvAu.createOscillator(), g = rvAu.createGain(); o.type = ok ? 'sine' : 'square'; o.frequency.value = ok ? 1320 : 220; g.gain.setValueAtTime(ok ? .25 : .2, t); g.gain.exponentialRampToValueAtTime(.001, t + (ok ? .12 : .45)); o.connect(g); g.connect(rvAu.destination); o.start(t); o.stop(t + (ok ? .13 : .46)) } catch (e) {} try { if (navigator.vibrate) navigator.vibrate(ok ? 40 : [120, 60, 120]) } catch (e) {} }
const rvOnC = () => { const r = tab === 'rcv' && RCV.get(rvId); return r && (r.st === 'count' || r.st === 'sm') && rvCan(r) ? r : null };
function rvFoc() { const s = $('#rvS'), a = document.activeElement; if (s && a !== s && $('#dlg').hidden && (!a || !a.matches || !a.matches('input,textarea,select'))) s.focus({preventScroll: true}) }
function rvCode(c) {
  const r = rvOnC(); c = String(c || '').trim(); if (!r || !c) return; const z = rvKey, k = z(c), p = rvBy(c);
  if (!p) { const u = Object.entries(r.L).find(x => x[1] && x[1].u && z(x[1].bc) === k); if (u) { rvBeep(true); return rvEnt(r, u[0], c) } rvBeep(false); return rvWho(r, c) }
  const id = String(p.pid), x = rvRows(r).find(y => y.pid === id);
  if (rvInv(r)) {   /* on the page of the invoice: the cursor goes to this product; a product that is not in the list yet is added */
    rvBeep(true); if (!x) { rvSet(r, {L: {[id]: {n: p.name, bc: p.bc, k: packOf(p) || 1, q: 0, iv: 1, by: ME.name, t: Date.now()}}}); render() } const i = $('#ivc_' + id) || $('#ivp_' + id); if (i) { i.closest('.rvi').scrollIntoView({block: 'center'}); i.focus({preventScroll: true}) } return }
  rvBeep(!r.po || !!(x && x.po)); rvEnt(r, id, c);
}
/* a code that HangPopok does not have: a new barcode on a product of this PO, or really a new product */
function rvWho(r, c) {
  const bc = /^(?=.*\d{5})[\w-]{6,24}$/.test(c);   /* a name that was typed by hand is not a barcode: only the product is looked up */
  const R = rvRows(r).filter(x => x.po > 0), A = R.filter(x => !x.on).concat(R.filter(x => x.on)).map(x => ({pid: x.pid, n: x.n, bc: x.bc, l: x.l, on: x.on}));
  box('<h3>' + T(bc ? 'rvNb' : 'rvUnk') + '</h3><p class="hint">' + esc(c) + '</p><p class="rvwq">' + T('rvWhQ') + '</p><input class="in" id="rvWQ" type="search" autocomplete="off" enterkeyhint="search" placeholder="' + esc(T('rvWhS')) + '" aria-label="' + esc(T('rvWhS')) + '"><div class="rkn1" id="rvWL"></div><div class="dact"><button type="button" class="btn" id="rvWN">' + T('rvWhN') + '</button></div>');
  const I = $('#rvWQ'), L = $('#rvWL'), list = () => { const q = I.value.trim(), F = q ? findProds(q).map(i => ({pid: String(i.pid), n: i.name, bc: i.bc})) : A; L.innerHTML = F.map(x => '<button type="button" class="rkr" data-w="' + esc(x.pid) + '">' + rvIm(x.l ? Object.assign({pid: x.pid}, x.l) : x) + '<span><b>' + esc(x.n) + '</b><small>' + esc(x.bc) + '</small></span><span class="rkq">' + (x.on ? '<em class="bl">✓</em>' : '') + '</span></button>').join(''); L.hidden = !F.length; return F };
  const pick = pid => { const r1 = RCV.get(r.id) || r; if (!bc) { const i = X.byId.get(+pid); closeBox(); return rvThen(() => rvInv(r1) && i ? rvCode(i.bc) : rvEnt(r1, pid)) } if (!rvInv(r1)) return rvEnt(r1, pid, c, 1); closeBox(); rvThen(() => { rvCdSet(c, pid, r1); if (r1.L[pid]) rvSet(r1, {L: {[pid]: {nb: c}}}, true); rvCode(c) }) };
  I.addEventListener('input', list); I.addEventListener('keydown', e => { if (e.key !== 'Enter') return; e.preventDefault(); const F = list(); if (I.value.trim() && F.length === 1) pick(F[0].pid) });
  L.addEventListener('click', e => { const b = e.target.closest('[data-w]'); if (b) pick(b.dataset.w) }); $('#rvWN').addEventListener('click', () => rvUnkB(c)); if (!bc && findProds(c).length) I.value = c; list(); if (innerWidth > 700 || !A.length) I.focus();
}
function rvUnkB(c) {
  const r = rvOnC(); if (!r) return;
  box('<h3>' + T('rvUnk') + '</h3><p class="hint">' + esc(c) + '</p><form id="rvUF"><label class="fld">' + T('rvUnkN') + '<input class="in" name="n" maxlength="120" required autocomplete="off"></label><label class="fld">' + T('qty') + '<input class="in" name="q" type="number" inputmode="numeric" min="1" value="1"></label><div class="dact"><button type="button" class="btn" data-close>' + T('cancel') + '</button><button class="btn pri">' + T('rvAdd') + '</button></div></form>');
    $('#rvUF').addEventListener('submit', e => { e.preventDefault(); const id = 'x' + Date.now().toString(36), n = e.target.n.value.trim(), q = Math.max(1, Math.round(+e.target.q.value || 1)); closeBox(); rvLast = id; rvSet(r, {L: {[id]: {n, bc: c, k: 1, q, u: 1, by: ME.name, t: Date.now()}}}, true); render(); rvFoc() })
}
/* the code that was scanned on page 3, also when the cursor was in a number box */
function rvIvS(t) { const r = RCV.get(rvId), b = rvB0, c = rvBs.length > 5 ? rvBs : t ? t.value : ''; rvBs = ''; rvB0 = null; if (!r) return; if (t && b && b.p === t.dataset.p2) { if (b.z) rvIv.set(b.p, b.z); else rvIv.delete(b.p); rvSet(r, {P: {[b.p]: {iq: b.iq == null ? null : b.iq}}}) } else if (t) rvIv.delete(t.dataset.p2); if (t) t.blur(); render(); rvCode(c) }
const rvNum = v => { const s = String(v == null ? '' : v).replace(/[$,\s]/g, ''); return s === '' || !isFinite(+s) ? null : +s };
const rvAsk = (h, ph, must) => new Promise(ok => { box('<h3>' + h + '</h3><form id="rvAF"><textarea class="in" name="t" maxlength="300"' + (must ? ' required' : '') + ' aria-label="' + esc(h) + '"></textarea><div class="dact"><button type="button" class="btn" data-close>' + T('cancel') + '</button><button class="btn pri">' + T('send') + '</button></div></form>'); $('#rvAF').t.focus(); $('#rvAF').addEventListener('submit', e => { e.preventDefault(); const v = e.target.t.value.trim(); closeBox(); ok(v || ' ') }) });

/* ---------- the next step ---------- */
/* a list to look at, with yes or back */
const rvSure = (h, L, yes, no, hint) => new Promise(ok => { box('<h3>' + h + '</h3><div class="rvsu">' + L.map(x => '<div><span><b>' + esc(x[0]) + '</b>' + (x[1] ? '<small>' + x[1] + '</small>' : '') + '</span>' + (x[2] ? '<em class="' + (x[2] < 0 ? 'red' : 'blu2') + '">' + (x[2] > 0 ? '+' : '−') + nf(Math.abs(x[2])) + '</em>' : '') + '</div>').join('') + '</div>' + (hint ? '<p class="hint">' + hint + '</p>' : '') + '<div class="dact"><button type="button" class="btn" data-close>' + (no || T('rvBkC')) + '</button><button type="button" class="btn pri" id="rvYes">' + yes + '</button></div>'); $('#rvYes').addEventListener('click', () => { closeBox(); ok(true) }) });
/* from the count to the invoice: what was not counted did not come? */
/* numbers that were read before the count: products that nobody counted get their line now */
function rvIvL(r) { const L = {}; Object.entries(r.P || {}).forEach(([k, p]) => { if (!p || !(+p.iq > 0) || r.L[k]) return; const i = X.byId.get(+k), y = rvRows(r).find(z => z.pid === k); if (i || y) L[k] = {n: y ? y.n : i.name, bc: y ? y.bc : i.bc, k: y ? y.k : packOf(i) || 1, q: 0, iv: 1, by: ME.name, t: Date.now()} }); if (Object.keys(L).length) rvSet(r, {L}, true) }
let rvAsk1 = '';
async function rvToInv(r) {
  const R = rvRows(r), A = R.filter(x => !x.on); if (!R.some(x => x.q > 0)) return toast(T('rvCntN'), true); if (rvXn(r, R)) return; if (A.length && r.st === 'count' && rvAsk1 !== r.id + A.map(x => x.pid) && !await rvSure(T('rvNoCm'), A.map(x => [x.n, esc(x.bc)]), T('rvNoCy'))) return; rvAsk1 = r.id + A.map(x => x.pid); rvIvL(r);
  rvGo(r.id + '/inv');
}
function rvMove(r, st, ch, note, bk) { if (st === 'lee' && (r.st === 'count' || r.st === 'sm')) { rvLines(r).forEach(l => { if (rvXno(l.pid, l) && (can('rv.ok') || r.st === 'sm')) rvXo(l.pid, 1, r) }); rvXs(r) } rvSet(r, Object.assign({st, open: st === 'paid' ? 0 : 1, log: (r.log || []).concat([Object.assign({st, by: ME.name, at: Date.now(), note: (note || '').trim()}, bk ? {bk: 1} : {})])}, ch || {}), true); toast(st === 'paid' ? T('s_paid') + ' ✓' : rvStf() ? T('rvDn') + ' ✓' : T('rvSent') + ' → ' + T('s_' + st)); rvGo('') }
/* nothing to check again: the same number on the invoice, not more than the PO, all scanned with a barcode that we know, nothing damaged, with the photo and never sent back. Then the Store Manager is not needed.
   Less than the PO is fine when the invoice says the same: the supplier did not have it. The PO stays open for the rest */
const rvGot = (r, pid) => [...RCV.values()].reduce((t, x) => x.id !== r.id && x.po === r.po && x.br === r.br && x.st !== 'count' ? t + (+((x.L || {})[pid] || {}).q || 0) : t, 0);   /* came with an earlier delivery of this PO */
function rvSame(r, R) {
  return !!r.po && (rvPics.get(r.id) || []).some(p => p.k === 'inv') && !(r.log || []).some(l => l.bk) && R.every(x => !(x.l && +x.l.dm > 0) && (x.q === 0 && !x.iq || x.po > 0 && x.q + rvGot(r, x.pid) <= x.po && x.iq === x.q && !rvNs(x) && !x.l.nb && !rvXno(x.pid, x.l) && !rvXx(x.l).some(y => rvXv(x.pid, y.d))));
}
/* more than the PO, or a product that nobody ordered: staff hear it while the driver is there, the Store Manager decides, Lee and the General Manager see it */
const rvOver = (r, R) => r.po ? R.filter(x => x.q > 0 && x.q + rvGot(r, x.pid) > x.po).map(x => { const g = rvGot(r, x.pid); return [x.n, (x.po ? T('rvOvO') + ' ' + nf(x.po) + ' ' + T('rvPcs') + (g ? ' · ' + T('rvRec') + ' ' + nf(g) : '') : T('rvNotPo')) + ' · ' + T('rvCnt') + ' ' + nf(x.q) + ' ' + T('rvPcs'), x.q + g - x.po] }) : [];
const rvOvN = r => { const O = rvOver(r, rvRows(r)); return O.length ? '<div class="note">' + ic('warn') + '<span><b>' + T('rvOvH') + '</b>' + O.map(x => '<br>' + esc(x[0]) + ' <b>+' + nf(x[2]) + '</b> · ' + x[1]).join('') + '</span></div>' : '' };
const rvNbN = r => { const A = rvLines(r).filter(l => l.nb && !byCode(l.nb)); return A.length ? '<div class="note">' + ic('warn') + '<span><b>' + T('rvNbH') + '</b>' + A.map(l => '<br>' + esc(rvIt(l).name || l.n) + ' · <b>' + esc(l.nb) + '</b>').join('') + '</span></div>' : '' };
/* staff type the date of every product that has one: the first one without it opens */
function rvXn(r, R) { const x = r.st === 'count' && R.find(x => x.q > 0 && !rvXg(x.pid) && !x.l.nx && !rvXx(x.l).length); if (!x) return false; rvEnt(r, x.pid); toast(T('rvXn'), true); return true }
async function rvNext(r) {
  const now = Date.now(), me = {by: ME.name, at: now}; if (!rvCan(r)) return render();
  if (r.st === 'count' || r.st === 'sm') {
    rvIvL(r); const R = rvRows(r), ok = can('rv.ok') || r.st === 'sm', ch = {L: {}}; if (!R.some(x => x.q > 0)) { toast(T('rvCntN'), true); return rvGo(r.id + '/cnt') }
    /* photo, numbers of the invoice and differences: staff answer this too, while the driver is still there. On a PDA staff can go on without the photo: then somebody confirms and adds it */
    if (!(rvPics.get(r.id) || []).some(p => p.k === 'inv') && (ok || !rvSml())) { if (rvSml()) { toast(T('rvPhN'), true); return rvQr(r) } const a = document.querySelector('.rvpa'); if (a) a.scrollIntoView({block: 'center'}); return toast(T('rvPhN'), true) }
    if (rvXn(r, R)) return;
    const e = R.find(x => x.q > 0 && x.iq == null); if (e) { toast(T('rvIvN'), true); const i = $('#ivc_' + e.pid) || $('#ivp_' + e.pid); if (i) { i.closest('.rvi').scrollIntoView({block: 'center'}); i.focus({preventScroll: true}) } return }
    if (!ok && rvSkp !== r.id && !(rvPics.get(r.id) || []).some(p => p.k === 'inv')) return rvQr(r, 1);   /* staff on a PDA: the photo with a phone, or without it */
    const O = rvOver(r, R); if (O.length && !await rvSure(T('rvOvH'), O, T('rvOvK'), ok ? '' : T('rvOvC'), ok ? '' : T('rvOvT'))) return;
    const S = rvXi(r, ok); if (S.length && !await rvSure(T('rvXh'), S, T('rvXk'), ok ? '' : T('rvOvC'), ok ? '' : T('rvXt'))) return;
    const D = R.filter(x => x.iq != null && x.iq !== x.q); if (D.length && !await rvSure(T(ok ? 'rvDfQ' : 'rvDfS'), D.map(x => [x.n, T('rvCnt') + ' ' + nf(x.q) + ' ' + T('rvPcs') + ' · ' + T('rvInv') + ' ' + nf(x.iq) + ' ' + T('rvPcs'), x.q - x.iq]), T(ok ? 'rvDfY' : 'rvDfO'), ok ? '' : T('rvDfA'), ok ? '' : T('rvDfH'))) return;
    const same = !ok && rvSame(r, R), N = same && !r.rdk ? R.filter(x => x.q === 0 && x.iq == null && rvGot(r, x.pid) < x.po) : [];   /* did not come: paid for, when it is on the invoice */
    if (N.length) { const i = $('#ivc_' + N[0].pid) || $('#ivp_' + N[0].pid); if (i) i.closest('.rvi').scrollIntoView({block: 'center'}); if (!await rvSure(T('rvNiQ'), N.map(x => [x.n, esc(x.bc)]), T('rvNiN'), T('rvNiY'))) return }
    if (r.st === 'count') R.forEach(x => { if (x.on) ch.L[x.pid] = {c0: x.q} }); return ok ? rvMove(r, 'lee', Object.assign(r.st === 'count' ? ch : {}, {sm: Object.assign({a: 0, b: can('rv.ok') ? 0 : 1}, me)})) : same ? rvMove(r, 'lee', Object.assign(ch, {sm: {a: 1, b: 0, by: '', at: now}})) : rvMove(r, 'sm', ch);
  }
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
  if (k === 'list') return rvGo(''); if (k === 'menu') return rvMenuB(r); if (k === 'out') return rvMenuB(null); if (!r) return;
  if (k === 'next') return rvNext(r); if (k === 'qr') return rvQr(r); if (k === 'read') return rvReadI(r); if (k === 'hp') return rvHpAsk(r.br, 1); if (k === 'sup') return rvNewB(r); if (k === 'ld') { rvSet(r, {v: {ld: 1}}); return render() }
  if (k === 'cnt') return rvGo(r.id + '/cnt');  if (k === 'inv') return rvGo(r.id + '/inv'); if (k === 'toinv') return void rvToInv(r); if (k === 'kb') { rvKb = !rvKb; render(); const s = $('#rvS'); s.blur(); return s.focus() } if (k === 'cam') return rvCam();
  if (k === 'bk') { const to = ({sm: 'count', lee: 'sm', gm: 'lee', acc: 'lee'})[r.st], n = await rvAsk(T('rvBkH'), '', true); return rvMove(r, to, {}, n, 1) } if (k === 're') return rvMove(r, 'acc', {}, '', 1);
  if (k === 'del') { box('<h3>' + T('rvDel') + '</h3><p class="hint">' + T('rvDelQ') + '</p><div class="dact"><button type="button" class="btn" data-close>' + T('cancel') + '</button><button type="button" class="btn dang" id="rvDelOk">' + T('rvDel') + '</button></div>'); return $('#rvDelOk').addEventListener('click', async () => { closeBox(); const id = r.id, P = (rvPics.get(id) || []).slice(); rvPend.delete(id); rvA.delete(id); rvB.delete(id); rvC.delete(id); const n = rvDr.delete(id); RCV.delete(id); rvGo(''); if (n) return; if (r.st !== 'count') rvXs(Object.assign({}, r, {L: {}})); try { await rvCol().doc(id).delete(); for (const p of P) await rvPc().doc(p.id).delete() } catch (e) { dErr(e) } }) }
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
    if (q('#rvNew')) return rvGo('new'); if (b = q('[data-pt]')) { rvPt = b.dataset.pt; return render() } if (b = q('[data-pf]')) { rvPf = b.dataset.pf; return render() } if (b = q('[data-cf]')) { rvCf = rvCf === b.dataset.cf ? '' : b.dataset.cf; return render() } if (b = q('[data-if]')) { const k = b.dataset.if; rvIs = rvIs && rvIs.id === rvId && rvIs.k === k ? null : {id: rvId, k, S: new Set(rvRows(r).filter(x => { const e = x.iq == null ? null : x.q - x.iq; return k === (e == null ? (x.q > 0 || x.l && x.l.iv ? 'e' : 'z') : e ? 'b' : 's') }).map(x => x.pid))}; return render() } if (b = q('[data-pb]')) { rvPb = b.dataset.pb; return render() } if (b = q('[data-g]')) return rvGo(b.dataset.g); if (b = q('[data-o],[data-s]')) { const o = b.dataset.o && ORD.get(b.dataset.o); return rvStart(rvPbr(), o ? o.sup || '' : b.dataset.s, o || null) } if (b = q('[data-rvf]')) { rvF.st = b.dataset.rvf; return render() } if (b = q('[data-rvb]')) { rvF.br = b.dataset.rvb; return render() } if (b = q('[data-rvw]')) { rvF.w = +b.dataset.rvw; return render() }
    if (b = q('[data-rva]')) return void rvAct(b.dataset.rva, r); if (b = q('[data-rvh]')) return rvHistB(b.dataset.rvh); if ((b = q('tr[data-rv]')) && !q('button,a')) return rvGo(b.dataset.rv); if (!r) return;
    if (b = q('[data-rvz]')) { const p = (rvPics.get(r.id) || []).find(p => p.id === b.dataset.rvz); if (p) { $('#zImg').src = p.d; $('#zoom').hidden = false } return }
    if (b = q('[data-rvpx]')) { const id = b.dataset.rvpx; rvPics.set(r.id, (rvPics.get(r.id) || []).filter(p => p.id !== id)); rvPc().doc(id).delete().catch(dErr); if (r.ph) rvSet(r, {ph: (rvPics.get(r.id) || []).filter(p => p.k === 'inv').length || null}, true); return render() } if (b = q('[data-rvi]')) { rvZ = +b.dataset.rvi; rvBig = false; return render() }
    if (b = q('.rvimg')) { const im = b.querySelector('img'), k = im.getBoundingClientRect(), fx = (e.clientX - k.left) / k.width, fy = (e.clientY - k.top) / k.height; rvBig = !rvBig; b.classList.toggle('big', rvBig); if (rvBig) { b.scrollLeft = fx * im.offsetWidth - b.clientWidth / 2; b.scrollTop = fy * im.offsetHeight - b.clientHeight / 2 } return }
    if (b = q('[data-rvl]')) { if (rvOnC()) rvEnt(r, b.dataset.rvl); return }
    if (r.st === 'lee' && rvCan(r)) {
      if (b = q('[data-vr]')) { const id = b.dataset.p2, c = ((r.P || {})[id] || {}).r; rvSet(r, {P: {[id]: {r: c === b.dataset.vr ? null : b.dataset.vr}}}); return render() } if (b = q('[data-vs]')) { const id = b.dataset.p2, c = ((r.P || {})[id] || {}).s; rvSet(r, {P: {[id]: {s: c === b.dataset.vs ? null : b.dataset.vs}}}); return render() }
      if (b = q('[data-vall]')) { const ch = {P: {}}; rvCalc(r).J.up.forEach(x => { ch.P[x.pid] = {r: b.dataset.vall} }); rvSet(r, ch); return render() } if (b = q('[data-cm]')) { rvSet(r, {v: {cm: b.dataset.cm}}); return render() }
      if (b = q('[data-dy]')) { const x = b.dataset.dy === 'x'; rvSet(r, {v: {days: x ? null : +b.dataset.dy, do1: x ? 1 : 0}}); render(); if (x) $('#v_days').focus(); return } if (b = q('[data-oadd]')) { rvSet(r, {v: {ot: ((r.v || {}).ot || []).concat([{k: b.dataset.oadd, n: '', a: 0}])}}); render(); const i = $('#oa_' + (r.v.ot.length - 1)); if (i) i.focus(); return } if (b = q('[data-ox]')) { rvSet(r, {v: {ot: r.v.ot.filter((x, i) => i !== +b.dataset.ox)}}); return render() }
    }
    if (r.st === 'acc') { if (b = q('[data-pm]')) { rvPm.m = b.dataset.pm; return render() } if (b = q('[data-pc]')) { rvPm.cod = +b.dataset.pc; rvPm.a = null; return render() } }
  });
  M.addEventListener('input', e => {
    const r = cur(), d = e.target.dataset, t = e.target; if (t.id === 'rvP1') { rvPq = t.value; $('#rvPL').innerHTML = rvPoH(rvPbr(), rvPq); return } if (!r) return;
    if (d.iv) {   /* carton and pieces on the invoice */
      if (t.value.length > 5) { clearTimeout(rvTy); rvTy = setTimeout(() => rvIvS(t), 240); return } const z = t.value.replace(/\D/g, ''); if (z !== t.value) t.value = z;
      const x = rvRows(r).find(y => y.pid === d.p2), g = w => { const i = $('#iv' + w + '_' + d.p2); return i ? i.value : '' }, c = g('c'), p = g('p'); if (!x) return; rvIv.set(d.p2, {c, p}); rvSet(r, {P: {[d.p2]: {iq: c === '' && p === '' ? null : (+c || 0) * x.k + (+p || 0), ih: 1, s: null}}}); return later();
    }
    if (t.id === 'rvS') { clearTimeout(rvTy); if (!rvKb) rvTy = setTimeout(() => { const c = t.value; if (c.trim().length > 5) { t.value = ''; rvCode(c) } }, 260); return }
    if (d.pf) { rvPm[d.pf] = t.value; return } if (d.vu) rvSet(r, {P: {[d.vu]: {u: rvNum(t.value), r: null}}}); else if (d.vi) rvSet(r, {P: {[d.vi]: {iq: rvNum(t.value), ih: 1, s: null}}}); else if (d.vc) rvSet(r, {P: {[d.vc]: {dc: rvNum(t.value) || 0}}}); else if (d.v && t.type !== 'checkbox') rvSet(r, {v: {[d.v]: d.v === 'no' || d.v === 'd' ? t.value.trim() : rvNum(t.value)}}); else if (d.oa || d.on) { const o = (r.v.ot || []).map(x => Object.assign({}, x)); if (d.oa) o[+d.oa].a = rvNum(t.value) || 0; else o[+d.on].n = t.value; rvSet(r, {v: {ot: o}}) } else return; later();
  });
  M.addEventListener('change', e => {
    const r = cur(), t = e.target, d = t.dataset; if (d.po || d.pg) return rvPhL(t); if (!r) return; if (d.rvph) { const f = [...t.files]; t.value = ''; return void rvAddPh(f, d.rvph) } if (d.v === 'tw') { rvSet(r, {v: {tw: t.checked ? 1 : 0}}); return render() }
  });
  M.addEventListener('focusin', e => { if (e.target.matches && e.target.matches('.rvn1,[data-iv]')) e.target.select() });
  M.addEventListener('submit', e => { if (tab === 'rcv') e.preventDefault() });
  document.addEventListener('keydown', e => {
    if (tab !== 'rcv' || !$('#dlg').hidden) return; const t = e.target;
    if (t.id === 'rvS') { if (e.key === 'Enter' || (e.key === 'Tab' && t.value)) { e.preventDefault(); clearTimeout(rvTy); const c = t.value; t.value = ''; rvCode(c) } return }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && rvOnC() && rvInv(rvOnC())) { const n = Date.now(), iv = t.dataset && t.dataset.iv; if (n - rvBt > 90) { rvBs = ''; rvB0 = iv ? {p: t.dataset.p2, z: rvIv.get(t.dataset.p2), iq: ((cur().P || {})[t.dataset.p2] || {}).iq} : null } rvBs += e.key; rvBt = n; if (!iv) return }
    if (e.key === 'Enter' && rvBs.length > 5 && Date.now() - rvBt < 300 && rvOnC() && rvInv(rvOnC())) { e.preventDefault(); clearTimeout(rvTy); return rvIvS(t.dataset && t.dataset.iv ? t : null) }
    if (t.id === 'rvP1' && e.key === 'Enter') { e.preventDefault(); const b = rvPick1($('#rvPL'), rvPq); if (b) b.click(); return }
    if (e.key === 'Enter' && t.matches && t.matches('[data-iv]')) { e.preventDefault(); if (t.value.length > 5) { clearTimeout(rvTy); return rvIvS(t) } const L = [...M.querySelectorAll('[data-iv]')], n = L[L.indexOf(t) + 1]; if (n) { n.focus({preventScroll: true}); n.closest('.rvi').scrollIntoView({block: 'center'}) } else t.blur(); return }
    if (e.key === 'Enter' && t.matches && t.matches('.rvm input')) { e.preventDefault(); const L = [...M.querySelectorAll('.rvm input:not([type=file]):not([type=checkbox])')], n = L[L.indexOf(t) + 1]; if (n) n.focus(); return }
    if (rvOnC() && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !(t.matches && t.matches('input,textarea,select'))) { const s = $('#rvS'); if (s) s.focus({preventScroll: true}) }
  });
  document.addEventListener('paste', e => { const r = cur(); if (!r || !e.clipboardData || !$('#dlg').hidden) return; const f = [...e.clipboardData.files].filter(x => /^image\//.test(x.type)); if (!f.length) return; if (r.st === 'acc' && rvCan(r)) { e.preventDefault(); rvAddPh(f, 'pay') } else if ((r.st === 'count' || r.st === 'sm') && rvCan(r)) { e.preventDefault(); rvAddPh(f, 'inv') } });
}
