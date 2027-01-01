'use strict';
/* Baby Town · shared order calculation, used by order.html (managers) and shop.html (shop staff).
   Helpers, Firebase config, the order formula, ABC, NPD, storage limits, expiry dates and shop requests.
   Loaded as a classic script before each page's own script, so both pages always give the same numbers. */
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const pad = n => String(n).padStart(2, '0');
const ymd = t => { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) };
const today = () => ymd(Date.now());
const addD = (s, n) => { const p = s.split('-'); return ymd(new Date(+p[0], +p[1] - 1, +p[2] + n, 12)) };
const dmy = s => s ? s.split('-').reverse().join('/') : '';
const hm = t => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()) };
const at = t => t ? dmy(ymd(t)) + ' ' + hm(t) : '–';
const nf = n => (Math.round(n) || 0).toLocaleString('en-US');
const n1 = n => (Math.round(n * 10) / 10).toLocaleString('en-US');
const n2 = n => n >= 100 ? nf(n) : n >= 10 ? n1(n) : (Math.round(n * 100) / 100).toLocaleString('en-US');
const f2 = n => (Math.round(n * 100) / 100).toLocaleString('en-US');
const usd = n => '$' + (+n || 0).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const usd0 = n => '$' + nf(n);
const pl = (n, w) => nf(n) + ' ' + w + (n === 1 ? '' : 's');
const ic = (n, s) => '<svg class="i"' + (s ? ' style="width:' + s + 'px;height:' + s + 'px"' : '') + '><use href="#i-' + n + '"/></svg>';
const lsG = k => { try { return localStorage.getItem(k) } catch (e) { return null } };
const lsS = (k, v) => { try { localStorage.setItem(k, v) } catch (e) {} };
let toastT = 0;
function toast(m, bad) { const t = $('#toast'); t.textContent = m; t.className = 'toast on' + (bad ? ' bad' : ''); clearTimeout(toastT); toastT = setTimeout(() => { t.className = 'toast' + (bad ? ' bad' : '') }, bad ? 4200 : 2400) }

const FB_CONFIG = {
  apiKey: "AIzaSyCM9xnAS4d32CuMRshOhmjkitPmt4w_g2k",
  authDomain: "babytown-55b45.firebaseapp.com",
  projectId: "babytown-55b45",
  storageBucket: "babytown-55b45.firebasestorage.app",
  messagingSenderId: "773828999625",
  appId: "1:773828999625:web:19892ab63b8fb0b27d5018"
};
/* Google Apps Script web-app URL of the POS sync (Deploy → Manage deployments, ends with /exec) */
const POS_SYNC_URL = 'https://script.google.com/macros/s/AKfycbywFutCnqh_qkxBTWiN1EoMiGBHLFKfFcygEEmwFcW3hbRkoUreNiHSwgC7g-gyIjla/exec';

/* ============================ the calculation ============================ */
/* one product at one outlet. r = {lt, cy, sd, w}: lead time, order every … days, safety days, weight of the last 30 days in % */
function calcOne(q30, q90, n30, n90, stock, coming, r) {
  const w = r.w / 100, a30 = q30 / (n30 || 30), a90 = q90 / (n90 || 90), ads = w * a30 + (1 - w) * a90;
  const ss = ads * r.sd, rop = ads * r.lt + ss, target = ads * (r.lt + r.cy) + ss;
  const s = Math.max(0, stock), pos = s + coming; let need = Math.max(0, target - pos);
  if (coming > 0 && need < 1) need = 0;   /* an order shared over the outlets is in whole pieces: less than one piece is no new need */
  const st = q90 <= 0 ? (s > 0 ? 'dead' : 'none') : pos < rop - 1e-9 ? 'now' : s < rop - 1e-9 ? 'way' : need > 1e-9 ? 'near' : 'ok';
  return {q30, q90, a30, a90, ads, ss, rop, target, raw: stock, s, coming, pos, need, st};
}
const RANK = {now: 0, way: 1, near: 2, ok: 3, dead: 4, none: 5};
/* all chosen outlets together: each outlet is checked by itself, then the needs are added and rounded up to full packs once */
function calcAll(parts, pack) {
  const o = {q30: 0, q90: 0, a30: 0, a90: 0, ads: 0, rop: 0, target: 0, s: 0, raw: 0, coming: 0, lst: 0, need: 0, st: 'none'};
  parts.forEach(p => { ['q30', 'q90', 'a30', 'a90', 'ads', 'rop', 'target', 's', 'raw', 'coming', 'lst', 'need'].forEach(k => { o[k] += p[k] || 0 }); if (RANK[p.st] < RANK[o.st]) o.st = p.st });
  const k = pack > 1 ? pack : 1;
  o.capped = parts.some(p => p.capped);   /* storage limit: round down, so the order still fits */
  o.sug = o.need > 1e-9 ? (o.capped ? Math.floor(o.need / k + 1e-9) : Math.ceil(o.need / k - 1e-9)) * k : 0;
  o.days = o.ads > 0 ? o.s / o.ads : null;
  return o;
}
/* NPD = new product: from the day it was received from a supplier for the first time (day 1) to day 90, then it ends by itself.
   est: the first 14 days are only an estimate · min: in the first week the average is sold ÷ 7, so one good day does not count too much · slow: no sale after 30 days · from: products that end from this day on ask for a decision */
const NPD = {days: 90, est: 14, min: 7, slow: 30, from: '2026-12-15'};
const dayNo = s => { const p = String(s).split('-'); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 864e5) };
function npdCalc(launch, now) {
  if (!launch) return null;
  const day = dayNo(now) - dayNo(launch) + 1;
  return {d: launch, day, on: day >= 1 && day <= NPD.days, end: addD(launch, NPD.days - 1)};
}
/* share a total over the outlets by their need (or by their sales when nobody needs any); whole pieces, the sum stays the same */
function splitQty(total, parts) {
  let w = parts.map(p => p.need); let W = w.reduce((a, b) => a + b, 0);
  if (W <= 1e-9) { w = parts.map(p => p.stop ? 0 : p.ads); W = w.reduce((a, b) => a + b, 0) }
  if (W <= 1e-9) { const go = parts.some(p => !p.stop); w = parts.map(p => go && p.stop ? 0 : 1); W = w.reduce((a, b) => a + b, 0) }
  const raw = w.map(x => total * x / W), out = raw.map(x => Math.floor(x + 1e-9));
  let left = total - out.reduce((a, b) => a + b, 0);
  raw.map((x, i) => [x - out[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).forEach(x => { if (left > 0) { out[x[1]]++; left-- } });
  return out;
}

/* ============================ data ============================ */
const X = {meta: null, prods: null, byId: new Map(), stock: {}, stockAt: {}, sales: null, buy: {s: [], p: {}}, buyAt: 0, err: ''};
const POS_IMG = 'https://s3-ap-southeast-1.amazonaws.com/hangpopok.com/product/';
const DEF0 = {lt: 3, cy: 7, w: 60, sA: 10, sB: 7, sC: 3, t1: 100, x1: 30, t2: 300, x2: 20};   /* sA, sB, sC: safety days of the fast, medium and slow products · Top 1 to t1: x1 % more safety stock, up to t2: x2 % more */
let RULES = {def: {}, sup: {}, cap: {}}, PR = {}, ORD = new Map(), ordOk = false, RSUP = [];
let fdb = null, user = null, ME = null, ROLE = '', BRS = [], OUTS = [], OUT = 'ALL', ACC = new Set(), HAS = () => false;
let un = [], stUn = {}, prodAt = 0, salesAt = 0, buyAt = 0, ROWS = null, LINES = null;
const can = p => HAS(p);
const uid = () => ME ? ME.name : '';
const dErr = e => toast(e && e.code === 'permission-denied' ? 'This user is not allowed to save or read this data.' : e && e.code === 'resource-exhausted' ? 'The free daily Firebase limit is used up. Try again tomorrow.' : 'Firebase: ' + (e && e.message || e), true);
const DEL = () => firebase.firestore.FieldValue.delete();

const def = () => Object.assign({}, DEF0, RULES.def);
const ruleOf = sup => { const d = def(), s = (sup && RULES.sup[sup]) || {}; return {lt: s.lt != null ? s.lt : d.lt, cy: s.cy != null ? s.cy : d.cy, w: d.w} };
/* ABC, the same rule as Cycle Count so a product has the same letter in both apps: by 90-day sales value at one outlet,
   A = first 80 % of the value, B = next 15 %, C = the rest and no sales. A barcode counts once; products Cycle Count never counts are left out. */
const bcKey = s => String(s).trim().replace(/\s+/g, '').toUpperCase();
let NEVER = {}, ABC = {}, SHELF = null;
const val90 = (it, i) => { const S = X.sales, sv = S.j[it.pid]; return sv && i >= 0 ? Math.max(0, +sv[S.cols.length + i] || 0) * (it.price || 0) : 0 };
function abcOf(br) {
  const key = [prodAt, X.sales.to, salesAt, (NEVER[br] || []).join()].join('|'); if (ABC[br] && ABC[br].key === key) return ABC[br];
  if (!SHELF || SHELF.at !== X.prods) SHELF = {at: X.prods, L: X.prods.filter(x => !x.bp && !x.off).sort((a, b) => (a.group || '\uffff').localeCompare(b.group || '\uffff') || a.name.localeCompare(b.name) || a.pid - b.pid)};
  const no = new Set(NEVER[br] || []), seen = new Set(), i = X.sales.cols.indexOf(br), R = [], m = new Map();
  SHELF.L.forEach(it => { const k = bcKey(it.bc); if (seen.has(k) || no.has(it.pid)) return; seen.add(k); const v = val90(it, i); if (v > 0) R.push([it.pid, v]) });
  const tot = R.reduce((n, x) => n + x[1], 0); let cum = 0, vA = Infinity, vB = Infinity;
  R.sort((a, b) => b[1] - a[1]).forEach(x => { const c = cum < tot * .8 ? 'A' : cum < tot * .95 ? 'B' : 'C'; m.set(x[0], c); if (c === 'A') vA = x[1]; if (c === 'B') vB = x[1]; cum += x[1] });
  return (ABC[br] = {key, cls: it => { if (m.has(it.pid)) return m.get(it.pid); const v = val90(it, i); return v > 0 && v >= vA ? 'A' : v > 0 && v >= vB ? 'B' : 'C' }});
}
/* Top 1 = the best seller: products in order of their 90-day sales value at these outlets. Promo items and the delivery service have no number. */
function topOf(brs) {
  const ix = brs.map(b => X.sales.cols.indexOf(b)), R = [], m = new Map();
  X.prods.forEach(it => { if (it.bp || it.off || (AUTO_SKIP.test(it.name) && skipOf(it))) return; const v = ix.reduce((n, i) => n + val90(it, i), 0); if (v > 0) R.push([it.pid, v, it.name]) });
  R.sort((a, b) => b[1] - a[1] || a[2].localeCompare(b[2]) || a[0] - b[0]).forEach((x, i) => m.set(x[0], i + 1));
  return m;
}
/* safety days of one product at one outlet: its own days, else the days of its class. A new product (NPD) uses B until day 90: it has too few sales for a fair class */
const safeOf = (it, cls, d) => { const p = PR[it.pid]; return p && p.sd != null ? p.sd : d['s' + cls] };
/* % more safety stock for the best sellers of one outlet; not for new products and not for products with their own safety days */
const moreOf = (it, top, npd, d) => { const p = PR[it.pid]; return !top || npd || (p && p.sd != null) ? 0 : top <= d.t1 ? d.x1 : top <= d.t2 ? d.x2 : 0 };
const buyOf = pid => X.buy.p[pid] || null;
const supOf = pid => { const p = PR[pid]; if (p && p.s) return p.s; const b = buyOf(pid); return b && b[0] >= 0 ? X.buy.s[b[0]] || '' : '' };
const packOf = it => { const p = PR[it.pid]; return p && p.k ? p.k : it.k || 1 };
/* promo items and the delivery service are sold in HangPopok but never ordered; a choice made by hand always wins */
const AUTO_SKIP = /^\s*(promo(cs)?|delivery)\b/i;
/* HangPopok does not list this product any more (it.ls = the last day it was seen). HangPopok's list also leaves out good products by mistake, so it only counts
   as removed when it was never bought from a supplier and no shop shown here has stock. A tick in "Do not suggest" (p.x) always decides first */
const goneOf = (it, O) => !!it.ls && !!X.buyAt && !buyOf(it.pid) && (PR[it.pid] || {}).x == null && !/^\s*(promo|delivery)/i.test(it.name) && O.every(b => !(+(X.stock[b] || {})[it.pid] > 0));
/* stopped at one shop only (PR.so = {outlet: the moment}): "Stop ordering" in the Shop app, or the ticks per outlet in Suggest order. The other shop goes on */
const stopOf = (pid, b) => { const s = (PR[pid] || {}).so; return !!(s && s[b]) };
const skipOf = it => { const p = PR[it.pid]; return p && p.x != null ? !!p.x : AUTO_SKIP.test(it.name) };
/* launch date: the first received date of HangPopok, or the date typed by hand (PR.ld; 'no' = not a new product) */
const posLaunch = pid => { const b = buyOf(pid); return b && b[4] > 0 ? ymd(b[4]) : '' };
const npdOf = it => { const p = PR[it.pid] || {}; return p.ld === 'no' || skipOf(it) ? null : npdCalc(p.ld || posLaunch(it.pid), today()) };
const costOf = pid => { const b = buyOf(pid); return b && b[1] > 0 ? b[1] : null };
const outs = () => OUT === 'ALL' ? OUTS : [OUT];
const short = b => b === 'Warehouse' ? 'WH' : b.split('-').pop();
function supNames() {
  const s = new Set(Object.keys(RULES.sup)); X.buy.s.forEach(n => n && s.add(n)); RSUP.forEach(n => n && s.add(n));
  Object.keys(PR).forEach(k => PR[k] && PR[k].s && s.add(PR[k].s));
  return [...s].sort((a, b) => a.localeCompare(b));
}

/* what is still coming: saved orders that are not finished, less what HangPopok already received after the order was placed (oldest order first) */
function openLines() {
  if (LINES) return LINES;
  const com = new Map(), got = new Map(), rec = new Map();   /* com: pid → {outlet: pcs} · got: order id → {pid: pcs received} · rec: order id → {stock order: {pid: pcs on it}}, see gotBy */
  /* finished orders also take their own goods, so one delivery is never given to a second order */
  const L = [...ORD.values()].filter(o => o.st === 'draft' || o.st === 'ordered' || (o.st === 'done' && o.oat)).sort((a, b) => (a.oat || a.at) - (b.oat || b.at));
  const by = new Map();
  L.forEach(o => { got.set(o.id, {}); rec.set(o.id, {}); (o.lines || []).forEach(l => { const T = sumQ(l.q); if (!by.has(l.pid)) by.set(l.pid, []); by.get(l.pid).push({o, l, T, left: T}) }) });
  by.forEach((ls, pid) => {
    const b = buyOf(pid);
    ((b && b[3]) || []).slice().sort((x, y) => x[0] - y[0]).forEach(r => {
      let q = r[1];
      ls.forEach(x => { const q0 = q; if (q <= 0 || x.o.st === 'draft' || r[0] <= (x.o.oat || x.o.at) || (x.o.st === 'done' && r[0] > (x.o.dat || 0) + 2 * 864e5)) return; const n = Math.min(q, x.left); x.left -= n; q -= n; const g = got.get(x.o.id); g[pid] = (g[pid] || 0) + n; const R = rec.get(x.o.id), c = r[2] || 't' + r[0], d = R[c] = R[c] || {}, y = d[pid] || {q: 0, n: 0}; d[pid] = {q: y.q + q0, n: y.n + n} });
    });
  });
  LINES = {com, got, rec, by: new Map()};   /* gotBy needs the received goods of all products, so what is still coming is added up after that */
  by.forEach((ls, pid) => { const c = {}; ls.forEach(x => { if (x.o.st === 'done') return; const d = dueBy(x.o, x.l, x.left); Object.keys(d).forEach(b => { c[b] = (c[b] || 0) + d[b] }) }); com.set(pid, c) });
  return LINES;
}
/* the pieces of one PO line that still come to each shop: {outlet: pcs}. left = ordered less received, all shops together.
   What a shop received is taken off that shop only; when it is not clear which shop has it, it is shared by the quantities of the PO */
function dueBy(o, l, left) {
  const T = sumQ(l.q), out = {}; if (!(left > 0 && T > 0)) return out;
  const v = left < T ? gotBy(o)[l.pid] : null;
  Object.keys(l.q).forEach(b => { const q = +l.q[b] || 0; out[b] = v ? Math.max(0, q - (v[b] || 0)) : q * left / T });
  return out;
}
/* what each shop of a PO received: {pid: {outlet: pcs}}; a product is left out when it is not clear which shop has it.
   HangPopok does not say the outlet of a stock order, but staff save one stock order per shop: the shop whose quantities in the PO
   fit it best is taken, over all products and all stock orders of the PO together. An exact quantity counts more than a near one. */
const GOTBY = {max: 6, margin: .15, both: .5};
function gotBy(o) {
  const C = openLines(); if (C.by.has(o.id)) return C.by.get(o.id);
  const out = {}, R = C.rec.get(o.id) || {}, g = C.got.get(o.id) || {}, L = (o.lines || []).filter(l => sumQ(l.q) > 0), B = [...new Set(L.flatMap(l => Object.keys(l.q).filter(b => +l.q[b] > 0)))];
  C.by.set(o.id, out);
  /* a stock order that only has goods this PO did not need any more is not about this PO */
  const D = Object.values(R).filter(d => Object.values(d).some(x => x.n > 0));
  if (D.length > GOTBY.max || !B.length) return out;
  L.forEach(l => { if (!g[l.pid]) out[l.pid] = Object.fromEntries(B.map(b => [b, 0])) });
  if (!D.length) return out;
  /* w = the shop of every stock order; the last choice, K, is one stock order for all the shops together */
  const K = B.length, N = K + 1, nD = D.length, W = [], cost = [];
  const R1 = L.map(l => { const T = sumQ(l.q); return {pid: l.pid, T, q: B.map(b => +l.q[b] || 0), d: D.map(d => d[l.pid] ? d[l.pid].q : 0)} });
  const share = (r, w, k) => { let n = 0; for (let i = 0; i < nD; i++) if (r.d[i]) n += w[i] === k ? r.d[i] : w[i] === K ? r.d[i] * r.q[k] / r.T : 0; return n };
  for (let m = 0; m < N ** nD; m++) {
    const w = D.map((d, i) => Math.floor(m / N ** i) % N); let c = w.filter(k => k === K).length * GOTBY.both;
    for (const r of R1) for (let k = 0; k < K; k++) c += Math.sqrt(Math.abs(share(r, w, k) - r.q[k]) / r.T);
    W.push(w); cost.push(c);
  }
  const best = cost.indexOf(Math.min(...cost)), near = W.filter((w, m) => cost[m] < cost[best] + GOTBY.margin);
  R1.forEach(r => {
    if (!g[r.pid]) return;
    const V = near.map(w => r.d.some((q, i) => q && w[i] === K) ? null : r.q.map((q, k) => Math.min(share(r, w, k), q)).join());
    if (V[0] != null && V.every(v => v === V[0])) out[r.pid] = Object.fromEntries(B.map((b, k) => [b, +V[0].split(',')[k]]));
  });
  return out;
}
const sumQ = q => Object.keys(q || {}).reduce((a, k) => a + (+q[k] || 0), 0);

/* every product that has stock, was sold in 90 days or is on order, at the chosen outlets */
function rows() {
  if (ROWS) return ROWS;
  if (!X.prods || !X.sales || !outs().every(b => X.stock[b])) return null;
  const O = outs(), S = X.sales, C = S.cols.length, ix = O.map(b => S.cols.indexOf(b)), n30 = Math.min(30, S.d30 || 30), n90 = S.d90 || 90, com = openLines().com, out = [], DF = def(), AB = O.map(abcOf), TP = topOf(O), T1 = O.length > 1 ? O.map(b => topOf([b])) : [TP], none = [];
  /* pieces in approved shop lists that Lee has not ordered yet: they are as good as ordered, so they are not suggested again */
  const pend = new Map(); LISTS.forEach(L => { if (L.st !== 'approved' || !O.includes(L.br)) return; lLines(L).forEach(l => { if (!(l.q > 0) || l.oid) return; const m = pend.get(l.pid) || {}; m[L.br] = (m[L.br] || 0) + l.q; pend.set(l.pid, m) }) });
  const pre = [];
  X.prods.forEach(it => {
    if (it.bp || it.off) return;
    const sv = S.j[it.pid], sup = supOf(it.pid), r = ruleOf(sup), c = com.get(it.pid) || {}, pd = pend.get(it.pid) || {};
    /* new products: the average uses the days since launch until it is 30 and 90 days old */
    const so = O.map(b => stopOf(it.pid, b)), stop = so.length > 0 && so.every(Boolean), N = stop ? null : npdOf(it), on = !!(N && N.on), nd = on ? Math.max(NPD.min, dayNo(S.to) - dayNo(N.d) + 1) : 999, u30 = Math.min(n30, nd), u90 = Math.min(n90, nd);
    const parts = O.map((b, i) => { const cls = on ? 'B' : AB[i].cls(it), sd = safeOf(it, cls, DF), top = T1[i].get(it.pid) || null, ex = moreOf(it, top, on, DF); return Object.assign(calcOne(Math.max(0, sv && ix[i] >= 0 ? +sv[ix[i]] || 0 : 0), Math.max(0, sv && ix[i] >= 0 ? +sv[C + ix[i]] || 0 : 0), u30, u90, +X.stock[b][it.pid] || 0, (c[b] || 0) + (pd[b] || 0), Object.assign({}, r, {sd: sd * (1 + ex / 100)})), {coming: c[b] || 0, lst: pd[b] || 0, cls, sd, ex, top, stop: so[i]}) });
    parts.forEach(p => { if (p.stop && (p.st === 'now' || p.st === 'near')) p.st = 'ok' });
    pre.push({it, sup, r, N, on, u30, u90, parts, pack: packOf(it), x: skipOf(it) || goneOf(it, O) || stop, stop: stop && !skipOf(it), gone: goneOf(it, O)});
  });
  capParts(pre, O);
  pre.forEach(({it, sup, r, N, on, u30, u90, parts, pack, x, stop, gone}) => {
    const a = calcAll(parts, pack);
    /* no stock, no sale in 90 days, nothing coming: not in the list, only found by a search (rows.none) */
    if (a.st === 'none' && !stop) { none.push(Object.assign(a, {it, pid: it.pid, parts, pack, sup, r, cost: costOf(it.pid), fresh: false, st: x ? 'skip' : 'none', tag: '', u30, u90, top: null, cls: 'C', npd: null, est: false, ended: null, promo: false, exp: expOf(it.pid, O, parts), req: reqOf(it.pid, O)})); return }
    const b = buyOf(it.pid);
    /* goods received in the last 30 days that have no sale yet are new, not dead stock */
    const fresh = !on && a.st === 'dead' && b && b[2] > Date.now() - 30 * 864e5, est = on && N.day <= NPD.est, pr = PR[it.pid] || {};
    let st = x ? 'skip' : fresh ? 'ok' : a.st, tag = stop ? 'Stopped' : gone ? 'Not in HangPopok' : fresh ? 'New stock' : '';
    if (on && a.q90 <= 0) { st = 'ok'; if (N.day > NPD.slow) tag = 'Slow NPD' }
    else if (est && a.s <= 0 && st === 'now') tag = 'Out of stock';
    out.push(Object.assign(a, {it, pid: it.pid, parts, pack, sup, r, cost: costOf(it.pid), fresh, st, tag, stop, u30, u90, top: TP.get(it.pid) || null, cls: parts.reduce((m, p) => p.cls < m ? p.cls : m, 'C'), npd: on ? N : null, est: est && a.sug > 0, ended: !x && N && N.day > NPD.days && N.end >= NPD.from && !pr.nd ? N : null, promo: !x && pr.nd === 'promo', exp: expOf(it.pid, O, parts), req: reqOf(it.pid, O)}));
  });
  rows.none = none; return (ROWS = out);
}

/* ============================ storage limits, expiry dates and shop requests ============================ */
/* storage limit: the most cartons one outlet can hold, per product group or per product (order/rules → cap).
   cap = {outlet: {g: {group: cartons}, p: {pid: cartons}}}. Stock + coming + the new order must fit. */
let GCAP = {};   /* outlet → group → {cap, used, want}: shown on the Order rules page */
const capOf = b => (RULES.cap && RULES.cap[b]) || {};
function capParts(pre, O) {
  GCAP = {};
  O.forEach((b, i) => {
    const C = capOf(b), P = C.p || {}, G = C.g || {}, by = {};
    pre.forEach(e => {
      const p = e.parts[i], k = e.pack > 1 ? e.pack : 1;
      if (e.x || p.stop) p.need = 0;   /* never ordered: takes room, needs none */
      const n = +P[e.it.pid] || 0;
      if (n > 0) { const room = Math.max(0, n * k - p.pos); p.capMax = n; if (p.need > room + 1e-9) { p.need = room; p.capped = 1 } }
      const g = e.it.group || ''; if (g && +G[g] > 0) (by[g] = by[g] || []).push([p, k]);
    });
    Object.keys(by).forEach(g => {
      const cap = +G[g], used = by[g].reduce((n, x) => n + Math.max(0, x[0].pos) / x[1], 0), want = by[g].reduce((n, x) => n + x[0].need / x[1], 0), room = Math.max(0, cap - used);
      (GCAP[b] = GCAP[b] || {})[g] = {cap, used, want};
      if (want > room + 1e-9) { const f = want > 0 ? room / want : 0; by[g].forEach(x => { if (x[0].need > 0) { x[0].need *= f; x[0].capped = 1 } }) }
    });
  });
}
/* expiry dates typed when goods come, or on the Expiry page (collection expiry). What is still there of each date: the shop sells the oldest first, so the stock that is left is the newest dates.
   Goods that came less than 3 days before the stock was read may not be in it yet: they count in full */
function expLeft(L, b) {
  const S = X.stock[b]; let s = S && X.stockAt[b] && Object.keys(S).length ? null : -1; const T = (X.stockAt[b] || 0) - 3 * 864e5;
  return L.filter(e => e.br === b).sort((x, y) => x.d < y.d ? 1 : x.d > y.d ? -1 : (+y.at || 0) - (+x.at || 0)).map(e => { const q = +e.q || 0; if (s === -1 || (+e.at || 0) > T) return Object.assign({}, e, {left: q}); if (s == null) s = Math.max(0, +S[e.pid] || 0); const left = Math.min(q, s); s -= left; return Object.assign({}, e, {left}) }).reverse();
}
const expIn = (pid, b) => { const L = EXP.get(pid); return L ? expLeft(L, b).filter(e => e.left > 0) : [] };   /* oldest first */
/* the nearest date at the chosen outlets, and how many pieces may not sell before it */
let EXP = new Map(), REQ = [], ASK = [];
function expOf(pid, O, parts) {
  const L = EXP.get(pid); if (!L) return null; let best = null;
  O.forEach((b, i) => {
    let cum = 0; const ads = parts[i] ? parts[i].ads : 0;
    expIn(pid, b).forEach(e => {
      cum += e.left; const days = dayNo(e.d) - dayNo(today()), un = Math.max(0, Math.round(cum - ads * Math.max(0, days)));
      if (days <= EXP_DAYS && (!best || e.d < best.d)) best = {d: e.d, days, q: e.left, un, br: b};
    });
  });
  return best;
}
const EXP_DAYS = 90;
/* open requests from the shops for one product at the chosen outlets */
const reqOf = (pid, O) => { const L = REQ.filter(q => q.pid === pid && O.includes(q.br) && (q.st === 'new' || q.st === 'seen' || q.st === 'yes')); return L.length ? {n: L.length, q: L.reduce((a, x) => a + (+x.q || 0), 0)} : null };

/* ============================ weekly shop lists (Staff → Store Manager → Lee → supplier) ============================
   shoplists/<outlet>_<monday>: {br, mon, st, lines: {pid: {pid, n, bc, k, q, q0, q1, q2, note, oid, no, h: [{by, s, at, f, t}]}}, log: [{st, by, at, note}], at, upd, by}
   st: draft → sent (staff) → approved (Store Manager) → ordered (Lee); back_staff / back_mgr = sent back with a note. Received is worked out from the orders.
   no = Lee does not order this product: {r (reason, see NOR), f (from outlet), po (PO numbers), t (note), q (pieces asked), by, at}; the line then has q 0. */
let LISTS = [];
const WKD = {s: 3, m: 4, l: 0, h: 24};   /* deadlines: staff Wednesday, Store Manager Thursday, Lee Sunday, at the end of the day (day: 1 = Monday … 6 = Saturday, 0 = Sunday; h: the hour, 24 = end of the day, 23:59) */
const wkDef = () => Object.assign({}, WKD, RULES.wk || {});
function monOf(t) { const d = new Date(t); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return ymd(d) }
const dueAt = (mon, day) => { const p = mon.split('-'), w = wkDef(), eod = !(w.h < 24); return new Date(+p[0], +p[1] - 1, +p[2] + (day + 6) % 7, eod ? 23 : w.h, eod ? 59 : 0, eod ? 59 : 0).getTime() };
const listDue = L => { const w = wkDef(); return {s: dueAt(L.mon, w.s), m: dueAt(L.mon, w.m), l: dueAt(L.mon, w.l)} };
/* Save sends each product to the Store Manager at once, so an open list is the manager's to approve */
const whoDue = st => st === 'draft' || st === 'back_staff' || st === 'sent' || st === 'back_mgr' ? 'm' : st === 'approved' ? 'l' : '';
const LSTS = {draft: ['Manager checking', 'អ្នកគ្រប់គ្រងកំពុងពិនិត្យ'], sent: ['Sent to manager', 'បានផ្ញើទៅអ្នកគ្រប់គ្រង'], back_staff: ['Sent back to staff', 'បញ្ជូនត្រឡប់ទៅបុគ្គលិក'], approved: ['Manager approved', 'អ្នកគ្រប់គ្រងបានអនុម័ត'],
  back_mgr: ['Sent back to manager', 'បញ្ជូនត្រឡប់ទៅអ្នកគ្រប់គ្រង'], ordered: ['Ordered', 'បានកម្មង់'], received: ['Received', 'បានទទួល'], none: ['Not ordered', 'មិនកម្មង់']};
const LSTC = {draft: 'mut', sent: 'way', back_staff: 'near', approved: 'way', back_mgr: 'near', ordered: 'ok', received: 'ok', none: 'now'};
/* why Lee does not order a product; the shop reads it in the Shop app */
const NOR = {way: ['Already ordered, it is coming', 'បានកម្មង់រួចហើយ កំពុងមក'], out: ['The company has no stock', 'ក្រុមហ៊ុនអស់ស្តុក'], enough: ['The shop still has enough stock', 'ហាងនៅមានស្តុកគ្រប់គ្រាន់'], move: ['Transfer from', 'ផ្ទេរពី'], oth: ['Other reason', 'មូលហេតុផ្សេង']};
const noL = l => l && !(l.q > 0) && l.no || null;
const noTx = (n, km) => { const a = (NOR[n.r] || NOR.oth)[km ? 1 : 0]; return n.r === 'oth' && n.t ? n.t : a + (n.r === 'move' && n.f ? ' ' + n.f : '') + (n.r === 'way' && n.po ? ' · ' + n.po : '') + (n.t ? ' · ' + n.t : '') };
/* an ordered list is received when every supplier order it went into is finished; none = Lee ordered nothing of it */
function listSt(L) { if (L.st !== 'ordered') return L.st; const ids = [...new Set(Object.values(L.lines || {}).map(l => l.oid).filter(Boolean))]; if (!ids.length) { const N = Object.values(L.lines || {}).map(noL).filter(Boolean); if (N.length && N.every(n => n.r !== 'way')) return 'none' } return ids.length && ids.every(id => { const o = ORD.get(id); return o && o.st === 'done' }) ? 'received' : 'ordered' }
const lateL = L => { const k = whoDue(L.st); return !!k && Date.now() > listDue(L)[k] };
const lLines = L => Object.values(L.lines || {}).filter(l => l && l.pid);
/* the weekday name and time of a deadline */
const DAYS = [['Sun', 'អាទិត្យ'], ['Mon', 'ច័ន្ទ'], ['Tue', 'អង្គារ'], ['Wed', 'ពុធ'], ['Thu', 'ព្រហស្បតិ៍'], ['Fri', 'សុក្រ'], ['Sat', 'សៅរ៍']];
const dueTx = (t, km) => { const d = new Date(t); return DAYS[d.getDay()][km ? 1 : 0] + ' ' + pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) };
