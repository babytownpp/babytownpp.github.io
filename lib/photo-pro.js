/* Baby Town · Professional photo. Runs inside the phone or computer (a Web Worker): the photo is not sent to any other company.
   An AI (silueta, a small U²-Net, Apache-2.0, run by onnxruntime-web, MIT) finds the product. Everything else here is plain picture work:
   cut out, white background, straighten, brighten, center, square. The product itself is never drawn again: every pixel comes from the photo.
   in:  {id, buf (RGBA), w, h, size, lay}   out: {id, buf, size, info}  ·  {id, err}  ·  {prog 0…1} while the AI is downloaded the first time
   lay: for the edit window. buf is then the whole photo (straight, bright, with its background) and mask says what the AI keeps of it, so a person can erase more or bring a part back */
'use strict';
const VER = 'bt-ai-1', BASE = new URL('ai/', self.location.href).href;
let SES = null;

/* ---------- the AI: downloaded once (31 MB), then kept on the device ---------- */
async function part(name, onP) {
  const url = BASE + name; let c = null, r = null;
  try { c = await caches.open(VER); r = await c.match(url) } catch (e) {}
  if (!r) {
    const f = await fetch(url); if (!f.ok) throw new Error('net');
    const tot = +f.headers.get('content-length') || 0, rd = f.body.getReader(), L = []; let n = 0;
    for (;;) { const x = await rd.read(); if (x.done) break; L.push(x.value); n += x.value.length; onP(n, tot) }
    const b = new Blob(L); if (tot && b.size < tot) throw new Error('net'); r = new Response(b); if (c) try { await c.put(url, r.clone()) } catch (e) {}
  }
  const b = await r.blob(), h = new Uint8Array(await b.slice(0, 2).arrayBuffer()); if (h[0] !== 31 || h[1] !== 139) return b.arrayBuffer();   /* some servers unpack it on the way */
  return new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
const ready = () => SES || (SES = (async () => {
  importScripts(BASE + 'ort.wasm.min.js');
  const S = {}, W = {w: 3.8e6, m: 27e6}, tell = () => postMessage({prog: Math.min(.99, ((S.w || 0) + (S.m || 0)) / (W.w + W.m))});
  const [w, m] = await Promise.all([part('ort-wasm-simd-threaded.wasm.gz', n => { S.w = n; tell() }), part('silueta.onnx.gz', n => { S.m = n; tell() })]);
  ort.env.wasm.numThreads = 1; ort.env.wasm.wasmBinary = w; ort.env.wasm.wasmPaths = BASE;
  const s = await ort.InferenceSession.create(new Uint8Array(m), {executionProviders: ['wasm'], graphOptimizationLevel: 'all'});
  postMessage({prog: 1}); return s;
})().catch(e => { SES = null; throw e }));

const N = 320;
/* the part x,y,s,s of the photo as a small square of n × n (outside the photo: the nearest edge). Averages, so small letters do not flicker */
function grab(P, x, y, sw, sh, nw, nh) {
  const o = new Float32Array(nw * nh * 3), kx = sw / nw, ky = sh / nh, qx = Math.max(1, Math.round(kx)), qy = Math.max(1, Math.round(ky)), {d, w, h} = P;
  for (let j = 0, p = 0; j < nh; j++) for (let i = 0; i < nw; i++, p += 3) {
    let r = 0, g = 0, b = 0;
    for (let v = 0; v < qy; v++) for (let u = 0; u < qx; u++) {
      const fx = Math.min(w - 1.001, Math.max(0, x + (i + (u + .5) / qx) * kx - .5)), fy = Math.min(h - 1.001, Math.max(0, y + (j + (v + .5) / qy) * ky - .5)), a = fx | 0, c = fy | 0, s = fx - a, t = fy - c;
      const k = (c * w + a) * 4, l = k + w * 4, A = (1 - s) * (1 - t), B = s * (1 - t), C = (1 - s) * t, D = s * t;
      r += d[k] * A + d[k + 4] * B + d[l] * C + d[l + 4] * D; g += d[k + 1] * A + d[k + 5] * B + d[l + 1] * C + d[l + 5] * D; b += d[k + 2] * A + d[k + 6] * B + d[l + 2] * C + d[l + 6] * D;
    }
    const n = qx * qy; o[p] = r / n; o[p + 1] = g / n; o[p + 2] = b / n;
  }
  return o;
}
async function look(P, x, y, sw, sh) {
  const s = await ready(), a = grab(P, x, y, sw, sh, N, N), t = new Float32Array(3 * N * N), M = [.485, .456, .406], D = [.229, .224, .225]; let mx = 1;
  /* a dark or coloured photo is shown to the AI as if the light were good */
  if (!P.k) { const u = [0, 1, 2].map(c => { const v = []; for (let i = c; i < a.length; i += 15) v.push(a[i]); return med(v) }), hi = Math.max(...u), lo = Math.min(...u); P.k = hi < 170 || lo / hi < .85 ? u.map(v => clamp(212 / Math.max(20, v), .8, 5)) : [1, 1, 1]; if (hi > 90 && lo / hi < .5) P.k = [1, 1, 1] }
  for (let i = 0; i < a.length; i++) { a[i] = Math.min(255, a[i] * P.k[i % 3]); if (a[i] > mx) mx = a[i] }
  for (let i = 0; i < N * N; i++) for (let c = 0; c < 3; c++) t[c * N * N + i] = (a[i * 3 + c] / mx - M[c]) / D[c];
  const r = await s.run({[s.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, N, N])}, [s.outputNames[0]]), o = r[s.outputNames[0]].data; let lo = 9, hi = -9;
  for (let i = 0; i < o.length; i++) { if (o[i] < lo) lo = o[i]; if (o[i] > hi) hi = o[i] }
  const m = new Float32Array(N * N); if (hi < .3) return m; for (let i = 0; i < m.length; i++) m[i] = (o[i] - lo) / (hi - lo); return m;
}
const smp = (m, w, h, x, y) => { if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return 0; const a = Math.min(w - 2, x | 0), b = Math.min(h - 2, y | 0), s = x - a, t = y - b, k = b * w + a; return (m[k] * (1 - s) + m[k + 1] * s) * (1 - t) + (m[k + w] * (1 - s) + m[k + w + 1] * s) * t };

/* the pieces of a mask above th: keep the biggest one (and others that are at least a tenth of it, near it), and fill the holes inside */
function clean(m, w, h, th) {
  const id = new Int32Array(w * h), st = new Int32Array(w * h), A = [null]; let n = 0;
  for (let i = 0; i < m.length; i++) if (!id[i] && m[i] > th) { let q = 0, c = 0; id[i] = ++n; st[q++] = i; while (q) { const k = st[--q], x = k % w; c++; if (x && !id[k - 1] && m[k - 1] > th) { id[k - 1] = n; st[q++] = k - 1 } if (x < w - 1 && !id[k + 1] && m[k + 1] > th) { id[k + 1] = n; st[q++] = k + 1 } if (k >= w && !id[k - w] && m[k - w] > th) { id[k - w] = n; st[q++] = k - w } if (k < m.length - w && !id[k + w] && m[k + w] > th) { id[k + w] = n; st[q++] = k + w } } A.push(c) }
  if (!n) return null; let b0 = 1; for (let i = 2; i <= n; i++) if (A[i] > A[b0]) b0 = i;
  /* a piece is kept when it stands beside the biggest one. A piece under or over it is a mirror image on the table, or a lamp */
  const lo = new Int32Array(n + 1).fill(h), hi = new Int32Array(n + 1), on = new Uint8Array(w * h); for (let i = 0; i < on.length; i++) if (id[i]) { const y = (i / w) | 0, k = id[i]; if (y < lo[k]) lo[k] = y; if (y > hi[k]) hi[k] = y }
  const keep = A.map((c, i) => i === b0 || c >= A[b0] * .1 && Math.min(hi[i], hi[b0]) - Math.max(lo[i], lo[b0]) > (hi[i] - lo[i]) * .6); for (let i = 0; i < on.length; i++) on[i] = id[i] && keep[id[i]] ? 1 : 0;
  /* outside = reached from the border */
  const out = new Uint8Array(w * h); let q = 0; const push = k => { if (!on[k] && !out[k]) { out[k] = 1; st[q++] = k } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x) } for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1) }
  while (q) { const k = st[--q], x = k % w; if (x) push(k - 1); if (x < w - 1) push(k + 1); if (k >= w) push(k - w); if (k < on.length - w) push(k + w) }
  let x0 = w, x1 = -1, y0 = h, y1 = -1, ar = 0; for (let i = 0; i < on.length; i++) { on[i] = out[i] ? 0 : 1; if (on[i]) { ar++; const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y } }
  return {on, x0, x1: x1 + 1, y0, y1: y1 + 1, ar};
}
function boxBlur(a, w, h, r) {
  const t = new Float32Array(a.length), o = new Float32Array(a.length);
  for (let y = 0; y < h; y++) { let s = 0, n = 0; const k = y * w; for (let x = 0; x < Math.min(w, r + 1); x++) { s += a[k + x]; n++ } for (let x = 0; x < w; x++) { t[k + x] = s / n; if (x + r + 1 < w) { s += a[k + x + r + 1]; n++ } if (x - r >= 0) { s -= a[k + x - r]; n-- } } }
  for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let y = 0; y < Math.min(h, r + 1); y++) { s += t[y * w + x]; n++ } for (let y = 0; y < h; y++) { o[y * w + x] = s / n; if (y + r + 1 < h) { s += t[(y + r + 1) * w + x]; n++ } if (y - r >= 0) { s -= t[(y - r) * w + x]; n-- } } }
  return o;
}
/* the edge of the mask follows the edge that is seen in the photo (guided filter) */
function guide(I, m, w, h, r, eps) {
  const n = I.length, B = a => boxBlur(a, w, h, r), Im = new Float32Array(n), II = new Float32Array(n); for (let i = 0; i < n; i++) { Im[i] = I[i] * m[i]; II[i] = I[i] * I[i] }
  const mI = B(I), mm = B(m), c = B(Im), v = B(II), a = new Float32Array(n), b = new Float32Array(n); for (let i = 0; i < n; i++) { a[i] = (c[i] - mI[i] * mm[i]) / (v[i] - mI[i] * mI[i] + eps); b[i] = mm[i] - a[i] * mI[i] }
  const A = B(a), C = B(b), o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = Math.min(1, Math.max(0, A[i] * I[i] + C[i])); return o;
}

/* ---------- straight sides ---------- */
/* a line through points [t, v]: v = a + b t, without the points that are far off */
function line(L) {
  if (L.length < 12) return null; let u = L, a = 0, b = 0;
  for (let k = 0; k < 4; k++) { let n = 0, st = 0, sv = 0, tt = 0, tv = 0; for (const p of u) { n++; st += p[0]; sv += p[1]; tt += p[0] * p[0]; tv += p[0] * p[1] } const z = n * tt - st * st; if (!z) return null; b = (n * tv - st * sv) / z; a = (sv - b * st) / n; const e = u.map(p => Math.abs(p[1] - a - b * p[0])).sort((x, y) => x - y), lim = Math.max(1.5, e[(e.length * .5) | 0] * 3); u = L.filter(p => Math.abs(p[1] - a - b * p[0]) <= lim); if (u.length < 8) return null }
  return {a, b, ok: u.length / L.length, max: L.map(p => Math.abs(p[1] - a - b * p[0])).sort((x, y) => x - y)[(L.length * .96) | 0]};
}
/* the four sides of the product: how the outline runs along the middle part of every side */
function sides(c, w, h) {
  const {on, x0, x1, y0, y1} = c, L = [], R = [], T = [], B = [], bw = x1 - x0, bh = y1 - y0;
  for (let y = y0 + bh * .16 | 0; y < y1 - bh * .16; y++) { let x = x0; while (x < x1 && !on[y * w + x]) x++; if (x < x1) L.push([y, x]); x = x1 - 1; while (x >= x0 && !on[y * w + x]) x--; if (x >= x0) R.push([y, x + 1]) }
  for (let x = x0 + bw * .16 | 0; x < x1 - bw * .16; x++) { let y = y0; while (y < y1 && !on[y * w + x]) y++; if (y < y1) T.push([x, y]); y = y1 - 1; while (y >= y0 && !on[y * w + x]) y--; if (y >= y0) B.push([x, y + 1]) }
  const low = Z => line(Z.filter(p => p[0] > y0 + bh * .45));   /* a bottle: only its body, without the neck and the pump */
  return {L: line(L), R: line(R), T: line(T), B: line(B), L2: low(L), R2: low(R)};
}
const cross = (v, z) => { const y = (z.a + z.b * v.a) / (1 - z.b * v.b); return [v.a + v.b * y, y] };   /* v: x = a + b y · z: y = a + b x */
/* the numbers that move the corners of a rectangle W × H to the four points q (left-top, right-top, right-bottom, left-bottom) */
function homo(W, H, q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q, dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, z = dx1 * dy2 - dx2 * dy1, g = (sx * dy2 - dx2 * sy) / z, k = (dx1 * sy - sx * dy1) / z;
  return [(x1 - x0 + g * x1) / W, (x3 - x0 + k * x3) / H, x0, (y1 - y0 + g * y1) / W, (y3 - y0 + k * y3) / H, y0, g / W, k / H];
}
const med = a => { a.sort((x, y) => x - y); return a[a.length >> 1] }, clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* how much of the photo the long side of the product takes, the same for every product (also SIZE in photos.html) */
const FILL = .76;
async function make(P, SZ, lay) {
  const {w, h} = P, info = {};
  /* 1. look at the whole photo, then once more closer */
  const m1 = await look(P, 0, 0, w, h), c1 = clean(m1, N, N, .4); if (!c1 || c1.ar < N * N * .004) throw new Error('none');
  const kx = w / N, ky = h / N, bw = (c1.x1 - c1.x0) * kx, bh = (c1.y1 - c1.y0) * ky, S = Math.max(bw, bh) * 1.5, cx = (c1.x0 + c1.x1) / 2 * kx, cy = (c1.y0 + c1.y1) / 2 * ky, X = cx - S / 2, Y = cy - S / 2;
  const near = S < Math.min(w, h) * .92, m2 = near ? await look(P, X, Y, S, S) : null;
  /* 2. one mask of the part around the product, 900 pixels on its long side */
  const pad = Math.max(bw, bh) * .1, ox = cx - bw / 2 - pad, oy = cy - bh / 2 - pad, rw = bw + 2 * pad, rh = bh + 2 * pad, f = 900 / Math.max(rw, rh), mw = Math.round(rw * f), mh = Math.round(rh * f), g3 = grab(P, ox, oy, rw, rh, mw, mh), I = new Float32Array(mw * mh);
  for (let i = 0; i < I.length; i++) I[i] = (g3[i * 3] * .3 + g3[i * 3 + 1] * .59 + g3[i * 3 + 2] * .11) / 255;
  const A = new Float32Array(mw * mh), B = m2 && new Float32Array(mw * mh);
  for (let y = 0, i = 0; y < mh; y++) for (let x = 0; x < mw; x++, i++) { const px = ox + (x + .5) / f, py = oy + (y + .5) / f; A[i] = smp(m1, N, N, px / kx - .5, py / ky - .5); if (B) B[i] = smp(m2, N, N, (px - X) / S * N - .5, (py - Y) / S * N - .5) }
  /* the closer look has the better edge. When it lost a part of the product, both looks are used together */
  let m = A; if (B) { const a = clean(A, mw, mh, .5), b = clean(B, mw, mh, .5); info.same = a && b ? b.ar / a.ar : 0; m = B; if (!b || !a || info.same < .97) { const end = a && b && b.ar > a.ar * .5 ? b.y1 + mh * .012 : mh; m = new Float32Array(A.length); for (let i = 0; i < m.length; i++) m[i] = i / mw < end ? Math.max(A[i], B[i]) : B[i] } }
  let c = clean(m, mw, mh, .5); if (!c) throw new Error('none');
  const hard = new Float32Array(m.length); for (let i = 0; i < m.length; i++) hard[i] = c.on[i];
  let al = guide(I, hard, mw, mh, 5, 4e-4); for (let i = 0; i < al.length; i++) al[i] = clamp((al[i] - .3) / .45, 0, 1);
  const c2 = clean(al, mw, mh, .5); if (c2 && c2.ar > c.ar * .9 && c2.ar < c.ar * 1.1) { c = c2; for (let i = 0; i < al.length; i++) if (!c.on[i] && al[i] > .5) al[i] = 0; else if (c.on[i] && al[i] < .5) al[i] = 1 } else al = boxBlur(hard, mw, mh, 1);
  /* 3. straighten: a box gets four straight sides; another product is only turned */
  const s = sides(c, mw, mh), sz = Math.max(c.x1 - c.x0, c.y1 - c.y0), good = z => z && z.ok > .7 && Math.abs(z.b) < .2; let q = null, box = false, W = c.x1 - c.x0, H = c.y1 - c.y0;
  if (good(s.L) && good(s.R) && good(s.T) && good(s.B)) {
    q = [cross(s.L, s.T), cross(s.R, s.T), cross(s.R, s.B), cross(s.L, s.B)]; const D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), t = D(q[0], q[1]), b = D(q[3], q[2]), l = D(q[0], q[3]), r = D(q[1], q[2]);
    let ar = 0; for (let i = 0; i < 4; i++) { const u = q[i], v = q[(i + 1) % 4]; ar += (u[0] * v[1] - v[0] * u[1]) / 2 } info.fill = c.ar / ar; const far = Math.max(s.L.max, s.R.max, s.T.max, s.B.max) / sz; info.far = far;
    if (info.fill > .95 && info.fill < 1.03 && far < .026 && Math.min(t / b, b / t, l / r, r / l) > .78) { W = (t + b) / 2; H = (l + r) / 2; box = info.fill > .98 && far < .0076 } else q = null;
  }
  let M; if (q) {
    M = homo(W, H, q);
    if (!box) { /* what stands out of the four lines stays on the photo */
      const [a, b, C, d, e, F, g, k] = M, A1 = e - F * k, B1 = C * k - b, C1 = b * F - C * e, D1 = F * g - d, E1 = a - C * g, F1 = C * d - a * F, G1 = d * k - e * g, H1 = b * g - a * k, I1 = a * e - b * d; let u0 = 0, u1 = W, v0 = 0, v1 = H;
      for (let y = c.y0; y < c.y1; y++) for (let x = c.x0; x < c.x1; x++) if (c.on[y * mw + x] && (x === c.x0 || x === c.x1 - 1 || y === c.y0 || y === c.y1 - 1 || !c.on[y * mw + x - 1] || !c.on[y * mw + x + 1] || !c.on[(y - 1) * mw + x] || !c.on[(y + 1) * mw + x])) { const z = G1 * (x + .5) + H1 * (y + .5) + I1, u = (A1 * (x + .5) + B1 * (y + .5) + C1) / z, v = (D1 * (x + .5) + E1 * (y + .5) + F1) / z; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v }
      const z = 1 + g * u0 + k * v0; M = [a / z, b / z, (a * u0 + b * v0 + C) / z, d / z, e / z, (d * u0 + e * v0 + F) / z, g / z, k / z]; W = u1 - u0; H = v1 - v0;
    }
  } else {
    /* the tilt: from the left and right side, and from the top and bottom. The longer, straighter pair counts; when they do not agree, turn less */
    const pair = (a, b, sg, len) => good(a) && good(b) && Math.max(a.max, b.max) < sz * .035 && Math.abs(a.b - b.b) < .14 ? {t: sg * Math.atan((a.b + b.b) / 2), w: len / (Math.max(a.max, b.max) + sz * .004)} : null;
    const u = [pair(s.L, s.R, -1, H) || pair(s.L2, s.R2, -1, H * .5), pair(s.T, s.B, 1, W), good(s.B) && s.B.max < sz * .012 ? {t: Math.atan(s.B.b), w: W / (s.B.max + sz * .01)} : null].filter(Boolean).sort((a, b) => b.w - a.w); let t = u.length ? u[0].t : 0;
    if (u.length > 1 && Math.abs(u[0].t - u[1].t) > .04) t = u[0].t * u[1].t <= 0 ? 0 : Math.sign(t) * Math.min(Math.abs(u[0].t), Math.abs(u[1].t)); if (Math.abs(t) > .16) t = 0; info.turn = +(t * 57.3).toFixed(1); info.tilts = u.map(v => +(v.t * 57.3).toFixed(1));
    const cs = Math.cos(t), sn = Math.sin(t), mx = (c.x0 + c.x1) / 2, my = (c.y0 + c.y1) / 2; let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
    for (let y = c.y0; y < c.y1; y++) for (let x = c.x0; x < c.x1; x++) if (c.on[y * mw + x]) { const u = (x + .5 - mx) * cs + (y + .5 - my) * sn, v = -(x + .5 - mx) * sn + (y + .5 - my) * cs; if (u < a0) a0 = u; if (u > a1) a1 = u; if (v < b0) b0 = v; if (v > b1) b1 = v }
    W = a1 - a0 + 1; H = b1 - b0 + 1; M = [cs, -sn, mx + (a0 - .5) * cs - (b0 - .5) * sn, sn, cs, my + (a0 - .5) * sn + (b0 - .5) * cs, 0, 0];
  }
  info.box = box; info.quad = !!q;
  /* the product touches the edge of the photo: a part of it is missing */
  const rim = .006; info.cut = c1.x0 * kx < w * rim || c1.y0 * ky < h * rim || c1.x1 * kx > w * (1 - rim) || c1.y1 * ky > h * (1 - rim);
  /* a card with round corners: at the corner the wall is still seen, and the card starts a little further in. The same on two or more corners = round */
  let rad = 0; if (box) {
    const mn = Math.min(W, H), at = (x, y) => { const z = M[6] * x + M[7] * y + 1, a = clamp((M[0] * x + M[1] * y + M[2]) / z | 0, 0, mw - 1), b = clamp((M[3] * x + M[4] * y + M[5]) / z | 0, 0, mh - 1), k = (b * mw + a) * 3; return [g3[k], g3[k + 1], g3[k + 2]] }, R = [];
    for (const [x, y, p, o] of [[0, 0, 1, 1], [W, 0, -1, 1], [W, H, -1, -1], [0, H, 1, -1]]) {
      const ref = [0, 1, 2].map(k => med([.012, .018, .024, .03].map(v => at(x - p * v * mn, y - o * v * mn)[k]))), df = v => { const u = at(x + p * v, y + o * v); return Math.max(Math.abs(u[0] - ref[0]), Math.abs(u[1] - ref[1]), Math.abs(u[2] - ref[2])) };
      const V = []; for (let t = 0; t < mn * .05; t += .5) V.push(df(t)); const top = Math.max(...V), t = V.findIndex(v => v > top * .45) / 2; if (top > 40 && t > mn * .0075) R.push(t / .293);
    }
    R.sort((a, b) => a - b); if (R.length > 1 && R[R.length - 1] < R[0] * 2.4) rad = R[R.length >> 1]; info.rad = +(rad / mn).toFixed(3);
  }
  /* 4. light: the wall around the product is white in real life, so it tells how dark and how blue the photo is */
  const rg = [[], [], []], pr = []; const wide = boxBlur(hard, mw, mh, 14);
  for (let i = 0; i < m.length; i += 7) if (wide[i] < .002) for (let k = 0; k < 3; k++) rg[k].push(g3[i * 3 + k]); else if (c.on[i] && wide[i] > .98) pr.push(i);
  let G = [1, 1, 1]; if (rg[0].length > 50) {
    const bg = rg.map(med), hi = Math.max(...bg), lo = Math.min(...bg); info.bg = bg.map(Math.round);
    /* a coloured light colours the white parts of the product in the same way. A coloured table does not: then the colours stay as they are */
    const L = []; for (let i = 0; i < m.length; i += 5) if (c.on[i] && wide[i] > .98) L.push(i); const y = i => g3[i * 3] + g3[i * 3 + 1] + g3[i * 3 + 2]; L.sort((a, b) => y(b) - y(a)); const T = L.slice(0, Math.max(20, L.length * .06 | 0)), wt = [0, 1, 2].map(k => med(T.map(i => g3[i * 3 + k]))), wh = Math.max(...wt), like = Math.max(...bg.map((v, k) => Math.abs(v / hi - wt[k] / wh)));
    info.like = +like.toFixed(3); if (lo / hi > (like < .09 ? .5 : .86) && lo > 30) G = bg.map(v => hi / v);
  }
  for (let i = 0; i < pr.length; i++) { const k = pr[i] * 3; pr[i] = Math.max(g3[k] * G[0], g3[k + 1] * G[1], g3[k + 2] * G[2]) } pr.sort((a, b) => a - b); const top = pr.length ? pr[(pr.length * .985) | 0] : 240, k0 = clamp(249 / top, 1, 2.6); G = G.map(v => v * k0); info.top = top; info.gain = G.map(v => +v.toFixed(2));
  /* dark middle tones are lifted a little; black stays black and white stays white */
  const mid = pr.length ? pr[pr.length >> 1] * k0 : 128, gm = clamp(1 - (150 - mid) / 700, .84, 1), lut = new Float32Array(1024); for (let i = 0; i < 1024; i++) lut[i] = 255 * Math.pow(i / 1023, gm); info.gamma = +gm.toFixed(2);
  /* 5. on white, in the middle, square */
  const fit = SZ * FILL, sc = Math.min(fit / W, fit / H, 3 / f), dw = W * sc, dh = H * sc, dx = (SZ - dw) / 2, dy = (SZ - dh) / 2, out = new Uint8ClampedArray(SZ * SZ * 4).fill(255), e = SZ * .0022, {d} = P, tmp = new Float32Array(SZ * SZ * 3).fill(255), ma = new Float32Array(SZ * SZ), q2 = clamp(Math.round(1 / (sc * f)), 1, 3);
  const al2 = lay && new Uint8Array(SZ * SZ), Rd = rad * sc;
  for (let y = lay ? 0 : Math.max(0, dy - 3 | 0); y < (lay ? SZ : Math.min(SZ, dy + dh + 3)); y++) for (let x = lay ? 0 : Math.max(0, dx - 3 | 0); x < (lay ? SZ : Math.min(SZ, dx + dw + 3)); x++) {
    let r = 0, g = 0, b = 0, a = 0, keep = 0;
    for (let v = 0; v < q2; v++) for (let u = 0; u < q2; u++) {
      const X1 = (x + (u + .5) / q2 - dx) / sc, Y1 = (y + (v + .5) / q2 - dy) / sc, z = M[6] * X1 + M[7] * Y1 + 1, sx = (M[0] * X1 + M[1] * Y1 + M[2]) / z, sy = (M[3] * X1 + M[4] * Y1 + M[5]) / z;
      /* a box: clean straight edges, one pixel inside */
      let t; if (box) { const ex = Math.min(X1, W - X1) * sc - e, ey = Math.min(Y1, H - Y1) * sc - e; t = clamp((ex < Rd && ey < Rd ? Rd - Math.hypot(Rd - ex, Rd - ey) : Math.min(ex, ey)) + .5, 0, 1) } else t = smp(al, mw, mh, sx - .5, sy - .5);
      if (lay) { keep += t; const u = ox + sx / f, v = oy + sy / f; if (!(z > .2) || u < 0 || v < 0 || u > w || v > h) continue; t = 1 } else if (t <= .004) continue;
      const fx = clamp(ox + sx / f - .5, 0, w - 1.001), fy = clamp(oy + sy / f - .5, 0, h - 1.001), i = fx | 0, j = fy | 0, p = fx - i, o = fy - j, k = (j * w + i) * 4, l = k + w * 4, A1 = (1 - p) * (1 - o), B1 = p * (1 - o), C1 = (1 - p) * o, D1 = p * o;
      r += t * (d[k] * A1 + d[k + 4] * B1 + d[l] * C1 + d[l + 4] * D1); g += t * (d[k + 1] * A1 + d[k + 5] * B1 + d[l + 1] * C1 + d[l + 5] * D1); b += t * (d[k + 2] * A1 + d[k + 6] * B1 + d[l + 2] * C1 + d[l + 6] * D1); a += t;
    }
    if (a <= 0) continue; const i = y * SZ + x; ma[i] = a / (q2 * q2); if (lay) al2[i] = 255 * keep / (q2 * q2) + .5; tmp[i * 3] = lut[Math.min(1023, r / a * G[0] * 4.0117 | 0)]; tmp[i * 3 + 1] = lut[Math.min(1023, g / a * G[1] * 4.0117 | 0)]; tmp[i * 3 + 2] = lut[Math.min(1023, b / a * G[2] * 4.0117 | 0)];
  }
  /* a little sharper, only inside the product */
  const ly = new Float32Array(SZ * SZ); for (let i = 0; i < ly.length; i++) ly[i] = tmp[i * 3] * .3 + tmp[i * 3 + 1] * .59 + tmp[i * 3 + 2] * .11; const bl = boxBlur(ly, SZ, SZ, 1);
  for (let i = 0; i < ma.length; i++) { const a = ma[i]; if (!a) continue; const u = a > .99 ? (ly[i] - bl[i]) * .45 : 0; for (let k = 0; k < 3; k++) out[i * 4 + k] = 255 + (tmp[i * 3 + k] + u - 255) * a }
  if (lay) for (let i = 0; i < ma.length; i++) if (ma[i] < .99) out[i * 4 + 3] = 0;   /* outside the photo there is nothing to bring back */
  info.up = +(sc * f).toFixed(2); return {out, info, mask: al2};
}
let chain = Promise.resolve();
self.onmessage = e => { const x = e.data; if (x.warm) return void ready().catch(() => {}); chain = chain.then(async () => { try { const r = await make({d: new Uint8ClampedArray(x.buf), w: x.w, h: x.h}, x.size, x.lay); postMessage({id: x.id, buf: r.out.buffer, size: x.size, info: r.info, mask: r.mask ? r.mask.buffer : null}, r.mask ? [r.out.buffer, r.mask.buffer] : [r.out.buffer]) } catch (er) { postMessage({id: x.id, err: String(er && er.message || er)}) } }) };
