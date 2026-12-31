'use strict';
/* Baby Town · additional promotions: what a company gives on top of the contract, for a short time.
   Used by scheme.html (the page Additional Promotion), order.html (Lee orders) and shop.html (check a delivery), so all three always give the same numbers.
   xpromos/<id>: n name · sup company · br shops · from, to first and last day
     t 'free' buy x (u) get q × g (fp = the free product in HangPopok), rp 1 = every time, mx the most times
       'over' v $ for every carton above the minimum x, at most mx cartons
       'disc' s [{f from, v}] a discount by amount: k 'pct' % or 'usd' $; u 'usd' the amount, or cartons or pieces
     u 'ctn' cartons, 'usd' dollars, all others are pieces with their own name (tin, box …)
     c what is counted together: 'i' each invoice (one shop) · 'o' each order (all shops) · 'm' each month · 'e' the whole period
     kw, gr, px the products, the same as in a scheme: words in the name, groups, single products ticked (1) or not (0). Nothing = every product of the company
     h how the money comes · no {order: 1} = the company does not count this order · note the message of the company · th small picture
     got {key of the bucket: {a $, e $ expected, d day, h, n slip or note no., ph photos, by, at}} the money · hand {time: {q pieces, d day, x note, ph, by, at}} free products received later
   orders/<id>.fr {promotion: {n name, q {shop: pieces}, m 1 = changed by hand, u = the product it stands under}} the free products on a PO, kept when it is sent · deliveries/<id>.free {promotion: {n, q, ok}} the count at the door */
const XP = (() => {
  const DAY = 864e5, P2 = n => String(n).padStart(2, '0'), ymd = t => { const d = new Date(t); return d.getFullYear() + '-' + P2(d.getMonth() + 1) + '-' + P2(d.getDate()) };
  const addD = (s, n) => { const p = s.split('-'); return ymd(new Date(+p[0], +p[1] - 1, +p[2] + n, 12)) };
  const addM = (s, n) => { const p = s.split('-'), t = +p[0] * 12 + +p[1] - 1 + n, y = Math.floor(t / 12), m = t - y * 12, last = new Date(y, m + 1, 0).getDate(); return y + '-' + P2(m + 1) + '-' + P2(Math.min(+p[2], last)) };
  const days = (a, b) => { const x = a.split('-'), y = b.split('-'); return Math.round((Date.UTC(+y[0], +y[1] - 1, +y[2]) - Date.UTC(+x[0], +x[1] - 1, +x[2])) / DAY) };
  const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(), r2 = n => Math.round(n * 100) / 100, sum = (L, f) => L.reduce((a, x) => a + f(x), 0), sumQ = q => Object.keys(q || {}).reduce((a, k) => a + (+q[k] || 0), 0), EPS = 1e-6;
  /* the months of a promotion, counted from its first day */
  function months(from, to) { const out = []; if (!from || !to || to < from) return out; for (let i = 0; i < 36; i++) { const a = addM(from, i), b = addD(addM(from, i + 1), -1), last = days(b, to) < 8; out.push({a, b: last ? to : b}); if (last) break } return out }
  const isBtn = n => /^\s*(promo|delivery)/i.test(n || '');
  /* is this product in the promotion? */
  function inP(p, pid, it) { const x = (p.px || {})[pid]; if (x != null) return !!x; const n = it ? it.name : ''; if (isBtn(n)) return false; const K = String(p.kw || '').split(',').map(norm).filter(Boolean); return (!K.length || K.some(k => norm(n).includes(k))) && (!(p.gr || []).length || p.gr.includes(it && it.group || 'No group')) }

  /* ---- the orders of a company: the POs of the Order app, and the stock orders of HangPopok that belong to no PO ----
     env = {ords: POs, recv: stock orders of HangPopok or null, it(pid), pack(pid), cost(pid), dlv: checks at the door} */
  function ordersOf(env, sup) {
    const n = norm(sup), C = env.C || (env.C = new Map()); if (C.has(n)) return C.get(n); const R = env.recv, out = [];
    const PO = n ? env.ords.filter(o => (o.st === 'ordered' || o.st === 'done') && norm(o.sup) === n).sort((a, b) => a.at - b.at) : [], left = new Map(PO.map(o => { const m = {}; (o.lines || []).forEach(l => { m[l.pid] = (m[l.pid] || 0) + sumQ(l.q) }); return [o.id, m] })), M = new Map(PO.map(o => [o.id, []]));
    const ix = R && n ? R.s.map((x, i) => norm(x) === n ? i : -1).filter(i => i >= 0) : [], V = ix.length ? R.v.filter(v => ix.includes(v[1])).sort((a, b) => a[0] - b[0]) : [];
    V.forEach(v => {
      const d = ymd(v[0]), take = new Map(); (v[3] || []).forEach(l => { if (!(l[2] > .004)) return; let r = l[1]; for (const o of PO) { if (r <= 0) break; const m = left.get(o.id); if (!(m[l[0]] > 0) || d < ymd(o.at) || days(ymd(o.oat || o.at), d) > 60 || (o.st === 'done' && o.dat && v[0] > o.dat + 2 * DAY)) continue; const k = Math.min(r, m[l[0]]); m[l[0]] -= k; r -= k; take.set(o.id, (take.get(o.id) || 0) + k) } });
      const b = [...take].sort((x, y) => y[1] - x[1])[0]; if (b) M.get(b[0]).push(v); else out.push({k: 'h' + v[2], kind: 'hp', no: v[2], d, t: v[0], br: [], done: 1, V: [v[2]], L: (v[3] || []).filter(l => l[2] > .004).map(l => ({pid: l[0], pcs: l[1], amt: l[2], q: null}))});
    });
    PO.forEach(o => { const vs = M.get(o.id), hp = {}; vs.forEach(v => v[3].forEach(l => { if (!(l[2] > .004)) return; const h = hp[l[0]] || (hp[l[0]] = {q: 0, a: 0}); h.q += l[1]; h.a += l[2] })); const chk = (o.br || []).filter(b => (o.lines || []).some(l => +(l.q || {})[b] > 0)), all = Object.values(left.get(o.id)).every(x => x <= EPS);
      out.push(poObj(o, env, hp, vs.map(v => v[2]), o.st === 'done' || (vs.length > 0 && all) || (chk.length > 0 && chk.every(b => (env.dlv || []).some(d => d.oid === o.id && d.br === b))))) });
    out.sort((a, b) => a.t - b.t); C.set(n, out); return out;
  }
  function poObj(o, env, hp, V, done) {
    hp = hp || {}; const L = [], seen = new Set(); (o.lines || []).forEach(l => { const T = sumQ(l.q), h = hp[l.pid]; seen.add(l.pid); const g = o.got && Object.keys(o.got).length ? o.got : null, pcs = !done ? Math.max(T, h ? h.q : 0) : V && V.length ? h ? h.q : 0 : o.st === 'done' && g ? +g[l.pid] || 0 : T; if (!(pcs > 0)) return;
      L.push({pid: l.pid, n: l.n, pcs, T, q: l.q, amt: r2((h ? h.a : 0) + Math.max(0, pcs - (h ? h.q : 0)) * (+l.c || env.cost(l.pid) || 0))}) });
    Object.keys(hp).forEach(k => { if (!seen.has(+k)) L.push({pid: +k, pcs: hp[k].q, T: 0, q: null, amt: hp[k].a}) });
    return {k: o.id, kind: o.st === 'draft' ? 'draft' : 'po', no: o.no, d: ymd(o.st === 'draft' ? Date.now() : o.oat || o.at), t: o.st === 'draft' ? Date.now() + 1e6 : o.oat || o.at, br: o.br || [], po: o, done: done ? 1 : 0, V: V || [], L};
  }

  /* ---- one promotion ---- */
  const qOf = (p, l, env) => p.u === 'usd' ? l.amt : p.u === 'ctn' ? l.pcs / Math.max(1, env.pack(l.pid) || 1) : l.pcs;
  /* what Q (in the unit of the promotion) for A dollars gives, and what comes next */
  function earn(p, Q, A) {
    const o = {n: 0, usd: 0, pct: 0, ex: 0, nx: null, f0: 0, f1: 0};
    if (p.t === 'free') { const x = Math.max(EPS, +p.x || 1), cap = !p.rp ? 1 : +p.mx > 0 ? +p.mx : Infinity, t = Math.min(cap, Math.floor(Q / x + EPS)); o.t = t; o.n = t * (+p.q || 1); if (t < cap) { o.f0 = t * x; o.f1 = (t + 1) * x; o.nx = {q: o.f1 - Q, n: +p.q || 1} } else { o.f1 = o.f0 = cap * x } }
    else if (p.t === 'over') { const x = +p.x || 0, mx = +p.mx > 0 ? +p.mx : Infinity; o.ex = Math.max(0, Math.min(mx, Q - x)); if (o.ex < EPS) o.ex = 0; o.usd = r2(o.ex * (+p.v || 0)); o.f1 = Q < x - EPS ? x : mx < Infinity ? x + mx : 0; if (Q < x - EPS) o.nx = {q: x - Q, min: 1}; else if (o.ex < mx - EPS) o.nx = {q: mx < Infinity ? mx - o.ex : 1, usd: r2((mx < Infinity ? mx - o.ex : 1) * (+p.v || 0)), more: 1} }
    else { const S = (p.s || []).filter(s => +s.v > 0).map(s => ({f: +s.f || 0, v: +s.v})).sort((a, b) => a.f - b.f), on = Q > EPS ? S.filter(s => Q >= s.f - EPS).pop() : null, nx = S.find(s => s.f > Q + EPS && (!on || s.f > on.f)); if (on) { if (p.k === 'usd') o.usd = on.v; else { o.pct = on.v; o.usd = r2(A * on.v / 100) } o.f0 = on.f } if (nx) { o.f1 = nx.f; o.nx = {q: nx.f - Q, v: nx.v} } else o.f1 = on ? on.f : 0 }
    return o;
  }
  /* n free products shared over the shops of an order, by what each shop buys */
  function share(n, W) { const B = Object.keys(W), T = sumQ(W), out = {}; if (!B.length) return out; let r = n; B.forEach(b => { out[b] = T > 0 ? Math.floor(n * W[b] / T + EPS) : 0; r -= out[b] }); B.map(b => [b, T > 0 ? n * W[b] / T - out[b] : 0, W[b]]).sort((a, b) => b[1] - a[1] || b[2] - a[2]).forEach(x => { if (r > 0) { out[x[0]]++; r-- } }); return out }
  /* the orders that count, with their quantity. add = orders that are only planned (a draft, or what Lee ticked now) */
  function pick(p, env, add) {
    const B0 = p.br || [], out = []; ordersOf(env, p.sup).concat(add || []).forEach(o => {
      if (o.d < p.from || o.d > p.to) return; const L = o.L.filter(l => inP(p, l.pid, env.it(l.pid))); if (!L.length) return;
      const S = o.br.filter(b => !B0.length || B0.includes(b)); if (o.br.length && !S.length) return;
      const part = B => { const X = L.map(l => { if (!l.q || !B.length || !(l.T > 0)) return l; const w = sum(B, b => +l.q[b] || 0) / l.T; return Object.assign({}, l, {pcs: l.pcs * w, amt: r2(l.amt * w)}) }).filter(l => l.pcs > EPS); if (!X.length) return null; const W = {}; B.forEach(b => { W[b] = sum(L, l => l.q ? qOf(p, {pid: l.pid, pcs: +l.q[b] || 0, amt: l.T > 0 ? l.amt * (+l.q[b] || 0) / l.T : 0}, env) : 0) }); return Object.assign({}, o, {br: B, L: X, W, q: sum(X, l => qOf(p, l, env)), usd: r2(sum(X, l => l.amt))}) };
      (p.c === 'i' && S.length ? S.map(b => { const x = part([b]); return x && Object.assign(x, {k: o.k + '_' + b}) }) : [part(S)]).filter(Boolean).forEach(x => { x.off = !!(p.no || {})[x.k]; out.push(x) });
    });
    return out;
  }
  /* the free products written on a PO: a draft only keeps what was changed by hand, a PO that was sent keeps all */
  const frOn = (o, id) => { const m = o && (o.fr || {})[id]; return m && (m.m || o.st !== 'draft') ? m : null };
  function calc(p, env, add) {
    const td = ymd(Date.now()), st = td < p.from ? 'next' : td > p.to ? 'end' : 'run', O = pick(p, env, add), Y = O.filter(o => !o.off), G = p.got || {}, one = p.c === 'i' || p.c === 'o'; let B;
    if (one) B = Y.map(o => ({k: o.k, o, O: [o], a: o.d, b: o.d}));
    else if (p.c === 'm') B = months(p.from, p.to).map(m => ({k: 'm' + m.a, a: m.a, b: m.b, O: Y.filter(o => o.d >= m.a && o.d <= m.b)}));
    else B = [{k: 'e', a: p.from, b: p.to, O: Y}];
    B.forEach(b => {
      b.q = sum(b.O, o => o.q); b.usd = r2(sum(b.O, o => o.usd)); b.E = earn(p, b.q, b.usd); b.cur = one || (b.a <= td && b.b >= td); b.over = one ? !b.O.some(o => o.kind === 'draft') : b.b < td; b.got = G[b.k] || null; b.exp = b.got && b.got.e != null ? +b.got.e : b.E.usd;
      b.st = p.t === 'free' ? '' : b.got ? 'got' : b.E.usd > .004 ? b.over ? 'due' : 'run' : 'none';
      if (p.t === 'free') { let Q = 0; b.O.forEach(o => { const n0 = earn(p, Q, 0).n; Q += o.q; const n = earn(p, Q, 0).n - n0, m = frOn(o.po, p.id), own = {}; if (m) o.br.forEach(s => { if (m.q && m.q[s]) own[s] = +m.q[s] }); o.fr = m ? own : o.br.length ? share(n, o.W) : {}; o.n = m ? sumQ(own) : n; o.man = !!(m && m.m) }) }
    });
    /* money kept for a bucket that has no order any more is still shown */
    Object.keys(G).forEach(k => { if (!B.some(b => b.k === k) && p.t !== 'free') B.push({k, O: [], a: G[k].d, b: G[k].d, q: 0, usd: 0, E: earn(p, 0, 0), got: G[k], exp: +G[k].e || 0, st: 'got', lone: 1}) });
    const o = {st, O, Y, B, one, left: days(td, p.to), cur: one ? null : B.find(b => b.cur) || (st === 'end' ? B[B.length - 1] : B[0])};
    if (p.t === 'free') {
      const F = Y.filter(x => x.n > 0 && x.kind !== 'draft').sort((a, b) => a.t - b.t); o.F = F; o.nDone = sum(F.filter(x => x.done), x => x.n); o.nCome = sum(F.filter(x => !x.done), x => x.n);
      o.hp = p.fp && env.recv ? sum(env.recv.v, v => ymd(v[0]) >= p.from && ymd(v[0]) <= addD(p.to, 120) ? sum(v[3], l => l[0] === p.fp && !(l[2] > .004) ? l[1] : 0) : 0) : 0;
      o.door = sum(env.dlv || [], d => +(((d.free || {})[p.id]) || {}).ok || 0); o.hand = sum(Object.values(p.hand || {}), h => +h.q || 0); o.nGot = Math.max(o.hp, o.door + o.hand);
      let r = o.nGot; F.forEach(x => { x.got = Math.min(r, x.n); r -= x.got }); o.miss = Math.max(0, o.nDone - o.nGot); o.nAll = o.nDone + o.nCome;
    } else { const D = B.filter(b => b.st === 'due'); o.D = D; o.due = r2(sum(D, b => b.E.usd)); o.run = r2(sum(B.filter(b => b.st === 'run'), b => b.E.usd)); o.gotU = r2(sum(B.filter(b => b.got), b => +b.got.a || 0)) }
    o.gr = (p.t === 'free' ? o.miss > 0 : o.D.length) ? 'due' : st; return o;
  }
  /* the promotions of a company that count for an order placed on day d */
  const forO = (L, sup, d, br) => { const n = norm(sup); return n ? L.filter(p => norm(p.sup) === n && p.from <= d && p.to >= d && (!(p.br || []).length || !(br || []).length || p.br.some(b => br.includes(b)))) : [] };
  /* the free products of a PO: [{p, q: {shop: pieces}, n, m}] */
  function free(L, o, env) {
    const dr = o.st === 'draft', d = ymd(dr ? Date.now() : o.oat || o.at), F = {}, out = [];
    forO(L.filter(p => p.t === 'free'), o.sup, d, o.br).forEach(p => { const c = calc(p, env, dr ? [poObj(o, env)] : null), q = {}; let m = false; c.O.filter(x => x.po && x.po.id === o.id && !x.off).forEach(x => { m = m || x.man; Object.keys(x.fr || {}).forEach(b => { if (x.fr[b] > 0) q[b] = (q[b] || 0) + x.fr[b] }) }); const n = sumQ(q); if (n > 0 || m) { out.push({p, id: p.id, name: p.g || 'Free product', pid: p.fp || 0, q, n, m}); F[p.id] = 1 } });
    /* kept on the PO when it was sent, but the promotion was changed or deleted later */
    Object.keys(o.fr || {}).forEach(k => { const x = frOn(o, k); if (x && !F[k] && sumQ(x.q) > 0 && !L.some(p => p.id === k && p.t === 'free' && norm(p.sup) === norm(o.sup))) out.push({p: null, id: k, name: x.n || 'Free product', pid: x.pid || 0, q: x.q, n: sumQ(x.q), m: true, u: x.u || 0}) });
    return out;
  }
  /* the lines of a PO with every free product right under the product it comes with (the last one of its promotion): [{l, i}, {f, j}]. One that belongs to no product comes last */
  function under(F, L, env) {
    const at = F.map(f => { let r = -1; if (f.p) L.forEach((l, i) => { if (inP(f.p, l.pid, env.it(l.pid) || {name: l.n})) r = i }); return r < 0 && f.u ? L.findIndex(l => l.pid === f.u) : r }), out = [];
    L.forEach((l, i) => { out.push({l, i}); F.forEach((f, j) => { if (at[j] === i) out.push({f, j}) }) }); F.forEach((f, j) => { if (at[j] < 0) out.push({f, j}) }); return out;
  }

  /* what a PO keeps when it is sent: every free product of today, also the ones it does not reach */
  function keep(L, o, env) { const F = free(L, o, env), out = {}; forO(L.filter(p => p.t === 'free'), o.sup, ymd(Date.now()), o.br).forEach(p => { out[p.id] = {n: p.g || 'Free product', q: Object.fromEntries((o.br || []).map(b => [b, 0]))}; if (p.fp) out[p.id].pid = p.fp }); F.forEach(f => { const x = out[f.id] || (out[f.id] = {n: f.name, q: Object.fromEntries((o.br || []).map(b => [b, 0]))}); if (f.pid) x.pid = f.pid; Object.assign(x.q, f.q); if (f.m) x.m = 1; const l = f.p && (o.lines || []).filter(l => inP(f.p, l.pid, env.it(l.pid) || {name: l.n})).pop(), u = l ? l.pid : f.u; if (u) x.u = u }); return out }

  /* ---- words ---- */
  const UN = {ctn: ['carton', 'cartons', 'កេស'], tin: ['tin', 'tins', 'កំប៉ុង'], pcs: ['piece', 'pieces', 'ដុំ'], pack: ['pack', 'packs', 'កញ្ចប់'], box: ['box', 'boxes', 'ប្រអប់'], btl: ['bottle', 'bottles', 'ដប'], strip: ['strip', 'strips', 'យួរ']};
  const nz = n => { const v = Math.round(n * 10) / 10; return v.toLocaleString('en-US') }, us = n => '$' + (Math.abs(n - Math.round(n)) < .005 ? Math.round(n).toLocaleString('en-US') : n.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}));
  const un = (p, n) => p.u === 'usd' ? us(n) : nz(n) + ' ' + (UN[p.u] || UN.pcs)[Math.abs(n - 1) < EPS ? 0 : 1], unK = (p, n) => p.u === 'usd' ? us(n) : nz(n) + ' ' + (UN[p.u] || UN.pcs)[2];
  const CT = {i: ['each invoice, each shop alone', 'វិក្កយបត្រនីមួយៗ មួយហាងៗ'], o: ['each order, all shops together', 'ការកម្មង់ម្តងៗ គ្រប់ហាងរួមគ្នា'], m: ['each month', 'ក្នុងមួយខែៗ'], e: ['the whole period', 'ពេញមួយរយៈពេល']};
  const val = (p, v) => p.k === 'usd' ? us(+v) : (+v || 0) + '%', gd = (p, n) => nz(n) + ' × ' + (p.g || 'free product');
  const rule = p => p.t === 'free' ? 'Buy ' + un(p, +p.x || 0) + ', get ' + gd(p, +p.q || 1) : p.t === 'over' ? us(+p.v || 0) + ' for every carton above ' + un(p, +p.x || 0) + (p.c === 'm' ? ' a month' : '') + (+p.mx > 0 ? ', up to ' + nz(+p.mx) + ' more' : '') : (p.s || []).filter(s => +s.v > 0).map(s => 'From ' + un(p, +s.f || 0) + ': ' + val(p, s.v)).join(' · ');
  const ruleK = p => p.t === 'free' ? 'ទិញ ' + unK(p, +p.x || 0) + ' ថែម ' + gd(p, +p.q || 1) : p.t === 'over' ? 'លើសពី ' + unK(p, +p.x || 0) + (p.c === 'm' ? ' ក្នុងមួយខែ' : '') + ' បាន ' + us(+p.v || 0) + ' ក្នុង 1 កេស' + (+p.mx > 0 ? ' (ច្រើនបំផុត ' + nz(+p.mx) + ' កេស)' : '') : (p.s || []).filter(s => +s.v > 0).map(s => 'ចាប់ពី ' + unK(p, +s.f || 0) + ' បាន ' + val(p, s.v)).join(' · ');
  /* "Buy 6 tins more: 1 × car". pc = without dollars of purchases (a user who may not see cost prices): m = "about 4 cartons" */
  const next = (p, E, m) => { const x = E.nx; if (!x) return ''; const a = m || un(p, p.u === 'usd' ? Math.ceil(x.q - EPS) : Math.ceil(x.q * 10 - EPS) / 10); return 'Buy ' + a + ' more: ' + (p.t === 'free' ? gd(p, x.n) : p.t === 'over' ? x.min ? 'then ' + us(+p.v || 0) + ' for every carton' : us(x.usd) + ' more' : val(p, x.v)) };
  const nextK = (p, E, m) => { const x = E.nx; if (!x) return ''; const a = m || unK(p, p.u === 'usd' ? Math.ceil(x.q - EPS) : Math.ceil(x.q * 10 - EPS) / 10); return 'ទិញ ' + a + ' ទៀត៖ ' + (p.t === 'free' ? 'ថែម ' + gd(p, x.n) : p.t === 'over' ? x.min ? 'បន្ទាប់មកបាន ' + us(+p.v || 0) + ' ក្នុង 1 កេស' : 'បាន ' + us(x.usd) + ' ទៀត' : 'បាន ' + val(p, x.v)) };
  const have = (p, E) => p.t === 'free' ? E.n > 0 ? gd(p, E.n) : '' : p.t === 'over' ? E.usd > 0 ? us(E.usd) : '' : p.k === 'usd' ? E.usd > 0 ? us(E.usd) : '' : E.pct > 0 ? E.pct + '%' : '';
  /* dollars still to buy, said in cartons: for a user who may not see cost prices. o = the result of calc */
  function about(p, E, o, env) {
    if (!E || !E.nx) return null; let L = o ? o.O.flatMap(x => x.L) : [], a = 0, c = 0, k1 = 0; if (!L.length && env.list) L = env.list(p).map(pid => ({pid, pcs: Math.max(1, env.pack(pid) || 1), amt: env.cost(pid) * Math.max(1, env.pack(pid) || 1)}));
    L.forEach(l => { const k = Math.max(1, env.pack(l.pid) || 1); if (!(l.amt > 0)) return; a += l.amt; c += l.pcs / k; if (k > 1) k1++ }); if (!(c > 0)) return ['more', 'បន្ថែម']; const n = Math.max(1, Math.ceil(E.nx.q / (a / c) - EPS)), u = k1 ? 'ctn' : 'pcs';
    return ['about ' + nz(n) + ' ' + UN[u][n === 1 ? 0 : 1], 'ប្រហែល ' + nz(n) + ' ' + UN[u][2]];
  }
  /* the number of a PO as it is printed for the supplier: the number of the shop goes in front, 1260008 for BT1 and 2260008 for BT2. A PO for two shops has two numbers; a shop without pieces in it (L = the lines) has no PO */
  const poNo = (no, br, L) => { no = String(no || ''); let B = [].concat(br || []); if (L && B.length > 1) { const W = B.filter(b => L.some(l => ((l.q || {})[b] || 0) > 0)); if (W.length) B = W } return /^\d{6,}$/.test(no) && B.length ? B.map(b => ((/^BT(\d)\b/.exec(b) || [])[1] || '') + no).filter((x, i, A) => A.indexOf(x) === i).join(' + ') : no };
  return {poNo, about, calc, free, under, keep, forO, poObj, inP, earn, months, rule, ruleK, next, nextK, have, un, unK, UN, CT, us, nz, gd, val, sumQ, norm, share};
})();
