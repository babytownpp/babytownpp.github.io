/* Baby Town · reads the photos of a supplier's invoice. Runs inside the phone or computer (a Web Worker): the photo is not sent to any other company.
   Two small AIs (PP-OCRv4 by PaddlePaddle, Apache-2.0, run by onnxruntime-web, MIT) find the lines of text and read the letters. Everything else here is
   plain work: which words stand on one line of the table, the product code, the quantity, and the checks (check digit of the barcode, price × quantity = amount).
   in:  {id, buf (RGBA), w, h, codes: "code\n…"}   out: {id, page}  ·  {id, err}  ·  {prog 0…1} while the AI is downloaded the first time  ·  {id, step 0…1}
   with lite: 640 (a photo of boxes) or words: 1 the answer is every word of the photo: page {w, h, words: [{t text, s how sure, x, y, l, r, h}]}
   page: {no, date, sum, rows: [{n, code, ok, name, u, q, sure, amt, box}]} */
'use strict';
const OCR_VER = 'bt-ocr-1';
let OCR = null;                      /* {det(data, dims), rec(data, dims)} */
const med = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0 };

/* ---------- 1. where is text ---------- */
/* the photo, smaller or bigger, as the AI wants it: blue, green, red from −1 to 1 */
function shrink(P, W, H) {
  const t = new Float32Array(3 * W * H), {d, w, h} = P, kx = w / W, ky = h / H, qx = Math.max(1, Math.round(kx)), qy = Math.max(1, Math.round(ky)), nq = qx * qy, N = W * H;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    let r = 0, g = 0, b = 0;
    for (let v = 0; v < qy; v++) for (let u = 0; u < qx; u++) {
      const fx = Math.min(w - 1.001, Math.max(0, (i + (u + .5) / qx) * kx - .5)), fy = Math.min(h - 1.001, Math.max(0, (j + (v + .5) / qy) * ky - .5)), a = fx | 0, c = fy | 0, s = fx - a, q = fy - c, k = (c * w + a) * 4, l = k + w * 4, A = (1 - s) * (1 - q), B = s * (1 - q), C = (1 - s) * q, D = s * q;
      r += d[k] * A + d[k + 4] * B + d[l] * C + d[l + 4] * D; g += d[k + 1] * A + d[k + 5] * B + d[l + 1] * C + d[l + 5] * D; b += d[k + 2] * A + d[k + 6] * B + d[l + 2] * C + d[l + 6] * D;
    }
    const o = j * W + i; t[o] = b / nq / 127.5 - 1; t[N + o] = g / nq / 127.5 - 1; t[2 * N + o] = r / nq / 127.5 - 1;
  }
  return t;
}
/* the smallest box (it may be turned) around points: [centre x, y, length, height, angle] */
function minRect(pts) {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), H = [];
  for (const p of pts) { while (H.length > 1 && cr(H[H.length - 2], H[H.length - 1], p) <= 0) H.pop(); H.push(p) }
  const lo = H.length + 1; for (let i = pts.length - 2; i >= 0; i--) { const p = pts[i]; while (H.length >= lo && cr(H[H.length - 2], H[H.length - 1], p) <= 0) H.pop(); H.push(p) } H.pop();
  let best = null;
  for (let i = 0; i < Math.max(1, H.length); i++) {
    const a = H[i], b = H[(i + 1) % H.length], an = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(an), s = Math.sin(an); let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const p of H) { const u = p[0] * c + p[1] * s, v = p[1] * c - p[0] * s; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v }
    const ar = (u1 - u0 + 1) * (v1 - v0 + 1); if (!best || ar < best.ar) best = {ar, an, u0, u1, v0, v1, c, s};
  }
  const {u0, u1, v0, v1, c, s} = best, u = (u0 + u1) / 2, v = (v0 + v1) / 2; let L = u1 - u0 + 1, T = v1 - v0 + 1, an = best.an; const x = u * c - v * s, y = u * s + v * c;
  while (an > Math.PI / 4) { an -= Math.PI / 2; [L, T] = [T, L] } while (an <= -Math.PI / 4) { an += Math.PI / 2; [L, T] = [T, L] }
  return [x + .5, y + .5, L, T, an];
}
async function detect(P, long) {
  const k = Math.min(long / Math.max(P.w, P.h), 2), W = Math.max(32, Math.round(P.w * k / 32) * 32), H = Math.max(32, Math.round(P.h * k / 32) * 32), m = await OCR.det(shrink(P, W, H), [1, 3, H, W]);
  const on = new Uint8Array(W * H), id = new Uint8Array(W * H), st = new Int32Array(W * H), out = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m[y * W + x] > .3) { on[y * W + x] = 1; if (x + 1 < W) on[y * W + x + 1] = 1; if (y + 1 < H) { on[y * W + W + x] = 1; if (x + 1 < W) on[y * W + W + x + 1] = 1 } }
  for (let i = 0; i < on.length; i++) if (on[i] && !id[i]) {
    let q = 0, n = 0, s = 0; const pts = []; id[i] = 1; st[q++] = i;
    while (q) {
      const c = st[--q], x = c % W, y = c / W | 0; n++; s += m[c]; let e = !x || x === W - 1 || !y || y === H - 1;
      for (let v = -1; v < 2; v++) for (let u = -1; u < 2; u++) { const a = x + u, b = y + v; if (a < 0 || b < 0 || a >= W || b >= H) continue; const j = b * W + a; if (!on[j]) e = true; else if (!id[j]) { id[j] = 1; st[q++] = j } }
      if (e) pts.push([x, y]);
    }
    if (n < 12 || s / n < .45) continue;
    const r = minRect(pts), g = r[2] * r[3] * 1.6 / (2 * (r[2] + r[3])); r[2] += 2 * g; r[3] += 2 * g; if (Math.min(r[2], r[3]) < 5) continue;
    out.push({x: r[0] * P.w / W, y: r[1] * P.h / H, w: r[2] * P.w / W, h: r[3] * P.h / H, a: r[4]});
  }
  return out;
}

/* ---------- 2. what does it say ---------- */
/* only these letters are asked for: Khmer words come out as nonsense, and that is no problem */
const ABC = '0123456789$%.,xX-:/()&+ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwyz ', IX = [26,93,25,94,632,631,933,29,27,1109,4885,1811,466,34,2993,5200,28,32,487,721,965,2854,3573,1221,3588,4244,1220,4381,1219,5128,425,3587,2697,5193,3506,3639,3589,4741,1310,4731,5127,1217,1381,4497,5405,5033,5200,1218,4136,4544,3463,4902,5171,3332,4389,4548,3539,3538,5493,4849,2710,5233,4547,4245,4545,2156,1958,1033,3333,1034,4922,3537,4546,3316,6624];   /* IX: where each letter is in the list of the AI */
/* slow: with a lot of white after the word. The AI is a little more sure then, but it takes twice the time */
async function read(P, b, only, slow) {
  const H = 48, W0 = Math.max(16, Math.round(b.w / b.h * H)), W = Math.max(slow ? 320 : 96, Math.ceil((W0 + (slow ? 8 : 40)) / 8) * 8), {d, w, h} = P, t = new Float32Array(3 * H * W), N = H * W, c = Math.cos(b.a), s = Math.sin(b.a), kx = b.w / W0, ky = b.h / H, qx = Math.max(1, Math.round(kx)), qy = Math.max(1, Math.round(ky)), nq = qx * qy;
  for (let j = 0; j < H; j++) for (let i = 0; i < W0; i++) {
    let R = 0, G = 0, B = 0;
    for (let v = 0; v < qy; v++) for (let u = 0; u < qx; u++) {
      const p = (i + (u + .5) / qx) * kx - b.w / 2, q = (j + (v + .5) / qy) * ky - b.h / 2, fx = Math.min(w - 1.001, Math.max(0, b.x + p * c - q * s - .5)), fy = Math.min(h - 1.001, Math.max(0, b.y + p * s + q * c - .5)), a = fx | 0, e = fy | 0, x = fx - a, y = fy - e, k = (e * w + a) * 4, l = k + w * 4, A = (1 - x) * (1 - y), BB = x * (1 - y), C = (1 - x) * y, D = x * y;
      R += d[k] * A + d[k + 4] * BB + d[l] * C + d[l + 4] * D; G += d[k + 1] * A + d[k + 5] * BB + d[l + 1] * C + d[l + 5] * D; B += d[k + 2] * A + d[k + 6] * BB + d[l + 2] * C + d[l + 6] * D;
    }
    const o = j * W + i; t[o] = B / nq / 127.5 - 1; t[N + o] = G / nq / 127.5 - 1; t[2 * N + o] = R / nq / 127.5 - 1;
  }
  const r = await OCR.rec(t, [1, 3, H, W]), T = r.length / 6625, ix = [...(only || ABC)].map(c => [IX[ABC.indexOf(c)], c]), end = Math.ceil(T * W0 / W) + 1; let last = '', tx = '', sc = 0; const pos = [];
  for (let i = 0; i < T && i <= end; i++) {
    const o = i * 6625; let bk = '', bv = r[o]; for (const k of ix) if (r[o + k[0]] > bv) { bv = r[o + k[0]]; bk = k[1] }
    if (bk && bk !== last) { tx += bk; sc += bv; pos.push(Math.min(1, (i + .5) / T * W / W0)) } last = bk;
  }
  return {t: tx, s: tx ? sc / tx.length : 0, p: pos};
}

/* ---------- 3. the lines of the table ---------- */
const NUM = /^[$sS]?\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)$/;
const num = t => { const m = NUM.exec(t.trim()); return m ? +m[1].replace(/,/g, '') : null };
/* is this the check digit of a real barcode? */
const eanOk = c => { if (!/^\d{8}$|^\d{12,14}$/.test(c)) return false; const d = c.padStart(14, '0'); let s = 0; for (let i = 0; i < 13; i++) s += +d[i] * (i % 2 ? 1 : 3); return (10 - s % 10) % 10 === +d[13] };
/* the product code in a word: "6970597176188Baby Stainless…" → [code, its end]. known: Map code → name */
function codeIn(t, known) {
  const u = t.replace(/[oO](?=\d)/g, '0'); let m = /^\W?(P[0OQD]{1,3}\d{3,6})/i.exec(u);
  if (m) { const c = m[1].toUpperCase().replace(/[OQD]/g, '0').slice(0, 8); if (c.length > 6) return {c, e: m[0].length, k: known.has(c)} }
  m = /^\W?(\d{8,16})/.exec(u); if (!m) return known.size && known.has(t.trim()) && t.trim().length > 4 ? {c: t.trim(), e: t.length, k: true} : null;
  const g = m[1], o = m[0].length - g.length; for (const n of [13, 12, 14, 8]) if (g.length >= n && known.has(g.slice(0, n))) return {c: g.slice(0, n), e: o + n, k: true};
  for (const n of [13, 12, 14, 8]) if (g.length >= n && eanOk(g.slice(0, n)) && (n > 8 || g.length < 10)) return {c: g.slice(0, n), e: o + n, k: false, v: true};
  return {c: g.slice(0, 13), e: o + Math.min(13, g.length), k: false};
}
/* a code with one wrong digit: the only product that is that near */
function near(c, known) { let f = null; for (const k of known.keys()) { if (k.length !== c.length) continue; let d = 0; for (let i = 0; i < c.length && d < 2; i++) if (k[i] !== c[i]) d++; if (d < 2) { if (f) return null; f = k } } return f }

/* the photo turned back by the angle a, so that the lines of the table lie flat */
function turn(P, a) {
  const c = Math.cos(a), s = Math.sin(a), w = Math.ceil(P.w * Math.abs(c) + P.h * Math.abs(s)), h = Math.ceil(P.w * Math.abs(s) + P.h * Math.abs(c)), o = new Uint8ClampedArray(w * h * 4), d = P.d, W = P.w, H = P.h;
  for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) {
    const u = x - w / 2, v = y - h / 2, fx = Math.min(W - 1.001, Math.max(0, u * c - v * s + W / 2)), fy = Math.min(H - 1.001, Math.max(0, u * s + v * c + H / 2)), i = fx | 0, j = fy | 0, p = fx - i, q = fy - j, m = (j * W + i) * 4, n = m + W * 4;
    for (let z = 0; z < 3; z++) o[k + z] = (d[m + z] * (1 - p) + d[m + 4 + z] * p) * (1 - q) + (d[n + z] * (1 - p) + d[n + 4 + z] * p) * q; o[k + 3] = 255;
  }
  return {d: o, w, h, turn: {a, w, h}};
}
async function readPage(P, known, step) {
  let B = await detect(P, 1280); const tilt = med(B.filter(b => b.w > 4 * b.h).map(b => b.a)); if (Math.abs(tilt) > .045 && !P.turn) { P = turn(P, tilt); B = await detect(P, 1360) }
  const tick = i => step && step(.15 + .85 * i / B.length); if (step) step(.15);
  /* the sheet lies a little turned, and more at the top than at the bottom: the slope at height y, from the long words */
  const long = B.filter(b => b.w > 5 * b.h && b.w > P.w * .05), pairs = []; let sA = med(long.map(b => Math.tan(b.a))), sB = 0;
  for (let i = 0; i < long.length; i++) for (let j = i + 1; j < long.length; j++) { const d = long[j].y - long[i].y; if (Math.abs(d) > P.h * .2) pairs.push((Math.tan(long[j].a) - Math.tan(long[i].a)) / d) }
  if (pairs.length > 20) { sB = med(pairs); sA = med(long.map(b => Math.tan(b.a) - sB * b.y)) }
  const lev = (x, y) => y - (x - P.w / 2) * (sA + sB * y);
  B.forEach(b => { b.l = b.x - b.w / 2 * Math.cos(b.a); b.r = b.x + b.w / 2 * Math.cos(b.a) });
  /* the short words first (codes, numbers, units). Of the long ones only those that are needed: a code glued to a name, the head and the foot of the invoice. The names of the products take the most time, and only a few are asked for */
  let done = 0; const get = async L => { for (const b of L) if (b.t == null) { Object.assign(b, await read(P, b)); if (++done % 6 === 0) tick(Math.min(B.length, done * 1.5)) } };
  await get(B.filter(b => b.w < 5.4 * b.h)); const c0 = B.filter(b => b.t && b.s > .3 && codeIn(b.t, known));
  if (c0.length < 3) await get(B); else {
    const xl = med(c0.map(b => b.l)), hh = med(c0.map(b => b.h)), ys = c0.filter(b => Math.abs(b.l - xl) < P.w * .06).map(b => lev(b.x, b.y)), top = Math.min(...ys), bot = Math.max(...ys);
    await get(B.filter(b => { const y = lev(b.x, b.y); return Math.abs(b.l - xl) < P.w * .05 || y < top - hh * 2 || y > bot + hh * 2 }));
  }
  const ok = b => b.t != null && b.s > .3 && b.t.trim(), W = B.filter(ok);
  /* codes */
  let C = []; for (const b of W) { const c = codeIn(b.t, known); if (!c) continue; const p = (b.p[c.e - 1] || 1) + .5 / b.t.length; C.push({b, c: c.c, k: c.k, v: c.v || c.k, l: b.l, r: b.l + (b.r - b.l) * Math.min(1, p), y: lev(b.l + (b.r - b.l) * Math.min(1, p) / 2, b.y - b.w / 2 * Math.sin(b.a) * (1 - Math.min(1, p)))}) }
  /* the codes stand in one column: the biggest group */
  const band = P.w * .06; let best = []; for (const a of C) { const g = C.filter(x => Math.abs((x.l + x.r) / 2 - (a.l + a.r) / 2 - (x.y - a.y) * 0) < band); if (g.length > best.length) best = g } C = best.sort((a, b) => a.y - b.y);
  const pg = {no: '', date: '', came: '', sum: null, turn: P.turn || null, rows: []}, used = new Set(C.map(x => x.b));
  /* numbers and units to the right of the codes */
  const xC = C.length ? med(C.map(x => x.r)) : 0, mk = b => ({b, x: b.x, y: lev(b.x, b.y), n: num(b.t), pc: /^\d+(\.\d+)?\s?%$|^%\d+$/.test(b.t.trim()), u: (/^(pcs?|pes|pos|ctns?|box|bag|can|tin|set|pack|pk|btl|bot|unit|pair|doz)\.?(?:\s*x\s*(\d+))?$/i.exec(b.t.trim()) || null)}), isV = v => v.n != null || v.pc || v.u, V = W.filter(b => !used.has(b) && b.l > xC).map(mk).filter(isV);
  const gap = C.length > 1 ? med(C.slice(1).map((c, i) => c.y - C[i].y)) : P.h * .04, H = med(C.map(c => c.b.h)) || gap / 3;
  const N = W.filter(b => !used.has(b) && b.r < (C.length ? med(C.map(x => x.l)) + H : 0) && /^\D?\d{1,3}\.?$/.test(b.t.trim())).map(b => ({n: +b.t.replace(/\D/g, ''), y: lev(b.x, b.y)}));
  /* every line: a code, or a full set of numbers without a code that could be read */
  const at = y => V.filter(v => Math.abs(v.y - y) < Math.min(gap * .45, H * 1.6)).sort((a, b) => a.x - b.x), rows = C.map(c => ({y: c.y, c, v: at(c.y)}));
  const lone = V.filter(v => (v.u || /[$.]/.test(v.b.t)) && !rows.some(r => r.v.includes(v))); for (const v of lone) { const g = at(v.y); if (g.filter(z => z.n != null).length > 2 && !rows.some(r => Math.abs(r.y - v.y) < gap * .4)) rows.push({y: med(g.map(z => z.y)), c: null, v: g}) }
  rows.sort((a, b) => a.y - b.y);
  /* quantity × price = amount. The amount stands in the last column */
  const xA = med(rows.map(r => Math.max(0, ...r.v.filter(v => v.n != null).map(v => v.b.r))).filter(Boolean)) - H * 3;
  const fit = r => {
    const L = r.v.filter(v => v.n != null && v.b.l < xA + H * 4 && v.b.h < v.b.w * 2.2), A = L[L.length - 1], I = L.filter(v => Number.isInteger(v.n) && !/[$.]/.test(v.b.t)); r.u = r.v.find(v => v.u); r.q = null; if (!A || !A.n || A.b.r < xA) return;
    for (const q of I) if (q !== A && q.n > 0) { const p = L.find(v => v !== q && v !== A && v.x > q.x && v.n > 0 && Math.abs(v.n * q.n - A.n) <= .0051 * q.n + .006); if (p) { r.q = q.n; r.qx = q.x; r.amt = A.n; r.ok = 1; return } }
    for (const p of L.slice(0, -1).reverse()) if (p.n > 0 && /[$.]/.test(p.b.t) && /[$.]/.test(A.b.t)) { const z = Math.round(A.n / p.n); if (z > 0 && Math.abs(z * p.n - A.n) < .0061) { r.q = z; r.amt = A.n; r.ok = 2; r.p1 = p.n; r.p2 = z > 1 && A.b.t.includes('.') && L.filter(v => v !== A && v.n === p.n).length > 1; return } }
  };
  rows.forEach(fit);
  for (const r of rows) if (r.ok !== 1) {
    const L = B.filter(b => !used.has(b) && b.l > xC && b.w < 5.4 * b.h && Math.abs(lev(b.x, b.y) - r.y) < Math.min(gap * .45, H * 1.6)), v0 = r.v, q0 = r.q; for (const b of L) { const g = await read(P, b, null, 1); if (g.s > .3 && g.t.trim()) Object.assign(b, g) }
    r.v = L.filter(ok).map(mk).filter(isV).sort((a, b) => a.x - b.x); fit(r); if (r.q == null && q0 != null) { r.v = v0; fit(r) }
  }
  const Q = rows.filter(r => r.qx); let qAt = null;
  if (Q.length) qAt = y => { const s = Q.slice().sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y)).slice(0, 5); return med(s.map(r => r.qx)) };
  else { const h = W.find(b => /^(q.?ty|quantity)$/i.test(b.t.trim())); if (h) qAt = () => h.x }
  /* a line without a price: the whole number that stands in the column of the quantities */
  for (const r of rows) if ((r.q == null || r.ok === 2) && qAt) {
    const x = qAt(r.y), v = r.v.filter(v => v.n != null && Number.isInteger(v.n) && Math.abs(v.x - x) < H * 2.5).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
    if (r.ok === 2 && v && v.n !== r.q && Math.abs(v.n * r.p1 - r.amt / 100) < .0061) { r.q = v.n; r.amt = r.amt / 100; r.ok = 1; continue }   /* $210 was $2.10 */
    if (r.ok === 2) { r.ok = v && v.n !== r.q && !r.p2 ? 0 : 1; continue }   /* a pen mark over the quantity: price and amount say it */
    if (v) { r.q = v.n; r.qx = v.x; r.ok = v.b.s > .85 && !(r.v.filter(z => z.n > 0).length > 2) ? 1 : 0 }
    else { const y = r.y + (x - P.w / 2) * (sA + sB * r.y), g = await read(P, {x, y, w: H * 3.4, h: H * 1.25, a: Math.atan(sA + sB * r.y)}, '0123456789', 1); if (/^\d{1,4}$/.test(g.t)) { r.q = +g.t; r.ok = 0 } }
  }
  if (!qAt) for (const r of rows) if (r.q == null) { const I = r.v.filter(v => v.n != null && Number.isInteger(v.n)); if (I.length === 1) { r.q = I[0].n; r.ok = I[0].b.s > .85 ? 1 : 0 } }
  /* a code that is no product: look again, a little bigger and a little smaller */
  for (const r of rows) {
    const c = r.c; if (c && c.k) continue; const x0 = med(C.map(x => x.l)), x1 = med(C.map(x => x.r)), y = c ? c.y : r.y, near0 = c ? [c.l, c.r] : [x0, x1], xm = (near0[0] + near0[1]) / 2, sl = sA + sB * y;
    for (const [m, hh] of [[.4, 1], [.7, 1.2], [.2, .9], [1, 1.35]]) { const g = await read(P, {x: xm, y: y + (xm - P.w / 2) * sl, w: near0[1] - near0[0] + 2 * m * H, h: H * hh, a: Math.atan(sl)}, '0123456789P', 1), z = codeIn(g.t, known); if (z && (z.k || z.v && !(r.c && r.c.v))) { r.c = Object.assign(r.c || {}, {c: z.c, k: z.k, v: true}); if (z.k) break } }
    if (r.c && !r.c.k && !r.c.v) { const f = near(r.c.c, known); if (f) { r.c.c = f; r.c.k = true; r.c.g = true } }
  }
  /* the numbers of the lines (1, 2, 3 …) tell when a line is missing */
  rows.forEach((r, i) => { const v = N.filter(v => Math.abs(v.y - r.y) < gap * .4)[0]; r.n0 = v ? v.n : null });
  const off = {}; rows.forEach((r, i) => { if (r.n0 != null) { const k = r.n0 - i; off[k] = (off[k] || 0) + 1 } }); const base = Object.keys(off).sort((a, b) => off[b] - off[a])[0];
  let sh = base == null || off[base] < Math.max(2, rows.length * .3) ? null : +base;
  rows.forEach((r, i) => { if (sh != null && r.n0 != null && r.n0 - i !== sh && rows.slice(i, i + 4).filter((z, j) => z.n0 != null && z.n0 - i - j === r.n0 - i).length > 2) sh = r.n0 - i; r.n = sh == null ? null : i + sh });
  for (const r of rows) {
    const x1 = Math.min(P.w, Math.max(...r.v.map(v => v.b.r), P.w * .6)), xN = r.u ? r.u.b.l : r.v.length ? Math.min(...r.v.map(v => v.b.l)) : P.w;
    if (!r.c || !r.c.k || r.c.g || !r.ok || !eanOk(r.c.c)) await get(B.filter(b => b.l < xN - H && b.r > (r.c ? r.c.r : xC) && Math.abs(lev(b.x, b.y) - r.y) < gap * .5));
    const T = B.filter(ok).filter(b => { const e = r.c && r.c.b === b, y = lev(b.x, b.y); return (e || !used.has(b)) && b.l < xN - H && b.r > (r.c ? r.c.r : xC) && Math.abs(y - r.y) < gap * .5 }).sort((a, b) => lev(a.x, a.y) - lev(b.x, b.y));
    pg.rows.push({n: r.n, code: r.c ? r.c.c : '', ok: !!(r.c && r.c.k && !r.c.g), name: T.map(b => r.c && r.c.b === b ? b.t.slice(codeIn(b.t, known) ? codeIn(b.t, known).e : 0) : b.t).join(' ').trim(), u: r.u ? r.u.u[1] : '', x: r.u && +r.u.u[2] || 1, q: r.q, sure: !!r.ok, amt: r.amt || 0,
      box: {x: (r.c ? r.c.l : xC * .5) - H, y: r.y, w: x1 - (r.c ? r.c.l : xC * .5) + 2 * H, h: gap * .95, a: sA + sB * r.y}});
  }
  /* the head and the foot of the invoice */
  const now = Date.now(), okD = d => { const t = Date.parse(d + 'T00:00:00Z'); return t < now + 864e5 && t > now - 200 * 864e5 }, dOf = t => { const m = /(\d{1,2})[-/.](\d{1,2})[-/.](20\d\d)/.exec(t.replace(/\s+/g, '')); return m && +m[2] < 13 && +m[2] && +m[1] < 32 && +m[1] ? m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0') : '' };
  for (const b of W) {
    const t = b.t.replace(/\s+/g, ''); let m = /inv(?:oice)?\.?(?:no|number|#)\W*([A-Z]{0,4}-?\d{3,}[-\d]*)/i.exec(t); if (m && !pg.no) pg.no = m[1].toUpperCase();
    if (/\d[-/.]\d{1,2}[-/.]\d\d/.test(t) && (!pg.date || /date/i.test(t))) { const n = {}; for (const [k, z] of [[1, 1], [.94, .85], [1.03, 1.15], [1.06, .95], [1, .75], [.97, 1.3]]) { const d = dOf((await read(P, Object.assign({}, b, {w: b.w * k, h: b.h * z}), null, 1)).t); if (d && okD(d)) n[d] = (n[d] || 0) + 1 } const d = Object.keys(n).sort((x, y) => n[y] - n[x])[0]; if (d) pg.date = d }
    m = /^(\d{1,2})(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(20\d\d)$/i.exec(t); if (m && +m[1] < 32) pg.came = m[3] + '-' + String('janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[2].toLowerCase()) / 3 + 1).padStart(2, '0') + '-' + m[1].padStart(2, '0');
    m = /^(?:grandtotal|totalamount)\D{0,4}([\d,]+\.\d\d)$/i.exec(t); if (m) { pg.sum = num(m[1]); continue }
    if (/^(grandtotal|totalamount|subtotal|sub-total)/i.test(t)) { const v = W.filter(z => z !== b && z.l > b.l && Math.abs(lev(z.x, z.y) - lev(b.x, b.y)) < H && num(z.t) != null).sort((a, c) => c.x - a.x)[0]; if (v && (pg.sum == null || /grand/i.test(t))) pg.sum = num(v.t) }
  }
  if (step) step(1); return pg;
}

/* ---------- every word of an invoice, for the check of prices and discounts (lib/receive.js) ----------
   Small letters are made bigger first. y is the height on the sheet after it is laid flat, so words of one line have the same y */
function cutBig(P, B) {
  const q = (L, f) => { const s = L.slice().sort((a, b) => a - b); return s[Math.max(0, Math.min(s.length - 1, Math.round(f * (s.length - 1))))] }, h = med(B.map(b => b.h)), k = Math.max(1, Math.min(2.6, 27 / (h || 27)));
  const x0 = Math.max(0, q(B.map(b => b.x - b.w / 2), .01) - h * 3), x1 = Math.min(P.w, q(B.map(b => b.x + b.w / 2), .99) + h * 3), y0 = Math.max(0, q(B.map(b => b.y), .01) - h * 4), y1 = Math.min(P.h, q(B.map(b => b.y), .99) + h * 4);
  if (k < 1.15 && (x1 - x0) * (y1 - y0) > P.w * P.h * .7) return P;
  const m = Math.min(k, 2600 / Math.max(x1 - x0, y1 - y0)), w = Math.round((x1 - x0) * m), hh = Math.round((y1 - y0) * m), o = new Uint8ClampedArray(w * hh * 4), d = P.d, W = P.w, H = P.h;
  for (let y = 0, z = 0; y < hh; y++) for (let x = 0; x < w; x++, z += 4) {
    const fx = Math.min(W - 1.001, x0 + x / m), fy = Math.min(H - 1.001, y0 + y / m), i = fx | 0, j = fy | 0, a = fx - i, b = fy - j, t = (j * W + i) * 4, u = t + W * 4;
    for (let c = 0; c < 3; c++) o[z + c] = (d[t + c] * (1 - a) + d[t + 4 + c] * a) * (1 - b) + (d[u + c] * (1 - a) + d[u + 4 + c] * a) * b; o[z + 3] = 255;
  }
  return {d: o, w, h: hh};
}
async function readWords(P, step) {
  let B = await detect(P, 1280); if (step) step(.08); if (!B.length) return {w: P.w, h: P.h, words: []};
  const tilt = med(B.filter(b => b.w > 4 * b.h).map(b => b.a)); if (Math.abs(tilt) > .045) { P = turn(P, tilt); B = await detect(P, 1280) }
  const Q = cutBig(P, B); if (Q !== P) { P = Q; B = await detect(P, 1920) } if (step) step(.15);
  const long = B.filter(b => b.w > 5 * b.h && b.w > P.w * .05), pairs = []; let sA = med(long.map(b => Math.tan(b.a))), sB = 0;
  for (let i = 0; i < long.length; i++) for (let j = i + 1; j < long.length; j++) { const d = long[j].y - long[i].y; if (Math.abs(d) > P.h * .2) pairs.push((Math.tan(long[j].a) - Math.tan(long[i].a)) / d) }
  if (pairs.length > 20) { sB = med(pairs); sA = med(long.map(b => Math.tan(b.a) - sB * b.y)) }
  const words = [];
  for (let i = 0; i < B.length; i++) { const b = B[i], g = await read(P, b); if (step && i % 6 === 5) step(.15 + .85 * i / B.length); if (g.t && g.t.trim() && g.s > .3) words.push({t: g.t.trim(), s: Math.round(g.s * 100) / 100, x: Math.round(b.x), y: Math.round(b.y - (b.x - P.w / 2) * (sA + sB * b.y)), l: Math.round(b.x - b.w / 2), r: Math.round(b.x + b.w / 2), h: Math.round(b.h)}) }
  if (step) step(1); return {w: P.w, h: P.h, words: words.sort((a, b) => a.y - b.y || a.x - b.x)};
}

/* a photo of boxes: the big letters are enough, so the photo is looked at once and nothing is turned. long: how big the AI sees it */
async function readLite(P, long, step) {
  const B = await detect(P, long), words = []; if (step) step(.1);
  for (let i = 0; i < B.length; i++) { const b = B[i], g = await read(P, b); if (step && i % 4 === 3) step(.1 + .9 * i / B.length); if (g.t && g.t.trim() && g.s > .3) words.push({t: g.t.trim(), s: Math.round(g.s * 100) / 100, x: Math.round(b.x), y: Math.round(b.y), l: Math.round(b.x - b.w / 2), r: Math.round(b.x + b.w / 2), h: Math.round(b.h)}) }
  if (step) step(1); return {w: P.w, h: P.h, words: words.sort((a, b) => a.y - b.y || a.x - b.x)};
}
/* ---------- the AIs: downloaded once (10 MB), then kept on the device ---------- */
async function part(name, onP) {
  const url = new URL('ai/' + name, self.location.href).href; let c = null, r = null;
  try { r = await caches.match(url); if (!r) c = await caches.open(OCR_VER) } catch (e) {}
  if (!r) {
    const f = await fetch(url); if (!f.ok) throw new Error('net');
    const tot = +f.headers.get('content-length') || 0, rd = f.body.getReader(), L = []; let n = 0;
    for (;;) { const x = await rd.read(); if (x.done) break; L.push(x.value); n += x.value.length; onP(n) }
    const b = new Blob(L); if (tot && b.size < tot) throw new Error('net'); r = new Response(b); if (c) try { await c.put(url, r.clone()) } catch (e) {}
  }
  const b = await r.blob(), h = new Uint8Array(await b.slice(0, 2).arrayBuffer()); if (h[0] !== 31 || h[1] !== 139) return b.arrayBuffer();   /* some servers unpack it on the way */
  return new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
let RDY = null;
const ready = () => RDY || (RDY = (async () => {
  importScripts(new URL('ai/ort.wasm.min.js', self.location.href).href);
  const S = {}, tell = () => postMessage({prog: Math.min(.99, ((S.w || 0) + (S.d || 0) + (S.r || 0)) / 9.9e6)}), get = (f, k) => part(f, n => { S[k] = n; tell() });
  const [w, d, r] = await Promise.all([get('ort-wasm-simd-threaded.wasm.gz', 'w'), get('ppocr4-det.onnx.gz', 'd'), get('ppocr4-rec.onnx.gz', 'r')]);
  ort.env.wasm.numThreads = 1; ort.env.wasm.wasmBinary = w; ort.env.wasm.wasmPaths = new URL('ai/', self.location.href).href;
  const mk = m => ort.InferenceSession.create(new Uint8Array(m), {executionProviders: ['wasm'], graphOptimizationLevel: 'all'}), D = await mk(d), R = await mk(r);
  const run = s => async (t, z) => { const o = await s.run({[s.inputNames[0]]: new ort.Tensor('float32', t, z)}), v = o[s.outputNames[0]], x = v.data; return x };
  OCR = {det: run(D), rec: run(R)}; postMessage({prog: 1});
})().catch(e => { RDY = null; throw e }));

if (typeof importScripts === 'function') {
  let Q = Promise.resolve();
  onmessage = e => { const m = e.data; Q = Q.then(async () => {
    try {
      await ready(); const known = new Map(String(m.codes || '').split('\n').filter(Boolean).map(c => [c, 1]));
      if (m.lite) return postMessage({id: m.id, page: await readLite({d: new Uint8ClampedArray(m.buf), w: m.w, h: m.h}, m.lite, s => postMessage({id: m.id, step: s}))});
      if (m.words) return postMessage({id: m.id, page: await readWords({d: new Uint8ClampedArray(m.buf), w: m.w, h: m.h}, s => postMessage({id: m.id, step: s}))});
      postMessage({id: m.id, page: await readPage({d: new Uint8ClampedArray(m.buf), w: m.w, h: m.h}, known, s => postMessage({id: m.id, step: s}))});
    } catch (er) { postMessage({id: m.id, err: er && er.message === 'net' ? 'net' : String(er && er.message || er)}) }
  }) };
}
if (typeof module !== 'undefined') module.exports = {detect, read, readPage, readWords, codeIn, eanOk, set: o => { OCR = o }, med};
