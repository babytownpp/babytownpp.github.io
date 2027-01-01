/* Baby Town · Professional photo. Runs inside the phone or computer (a Web Worker): the photo is not sent to any other company.
   An AI (IS-Net general use, Apache-2.0, with 8-bit weights, run by onnxruntime-web, MIT) finds the product. Everything else here is plain picture work:
   cut out, white background, straighten, brighten, center, square. The product itself is never drawn again: every pixel comes from the photo.
   in:  {id, buf (RGBA), w, h, size, lay}   out: {id, buf, size, info}  ·  {id, err}  ·  {prog 0…1} while the AI is downloaded the first time
   lay: for the edit window. buf is then the whole photo (straight, bright, with its background) and mask says what the AI keeps of it, so a person can erase more or bring a part back */
'use strict';
const VER = 'bt-ai-2', BASE = new URL('ai/', self.location.href).href;
let SES = null;

/* ---------- the AI: downloaded once (43 MB), then kept on the device ---------- */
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
  importScripts(BASE + 'ort.wasm.min.js'); try { caches.delete('bt-ai-1') } catch (e) {}
  const S = {}, W = {w: 3.8e6, m: 39.2e6}, tell = () => postMessage({prog: Math.min(.99, ((S.w || 0) + (S.m || 0)) / (W.w + W.m))});
  const [w, m] = await Promise.all([part('ort-wasm-simd-threaded.wasm.gz', n => { S.w = n; tell() }), part('isnet8.onnx.gz', n => { S.m = n; tell() })]);
  ort.env.wasm.numThreads = 1; ort.env.wasm.wasmBinary = w; ort.env.wasm.wasmPaths = BASE;
  const s = await ort.InferenceSession.create(new Uint8Array(m), {executionProviders: ['wasm'], graphOptimizationLevel: 'all'});
  postMessage({prog: 1}); return s;
})().catch(e => { SES = null; throw e }));

const N = 640;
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
/* what the AI sees is made stronger first: the wall gets light grey and everything a little darker or lighter than it stands out. Else a white pack on a white wall is lost. g = how strong */
async function look(P, x, y, sw, sh, g) {
  const s = await ready(), a = grab(P, x, y, sw, sh, N, N), t = new Float32Array(3 * N * N);
  /* a dark or coloured photo is shown to the AI as if the light were good */
  if (!P.k) {
    const u = [0, 1, 2].map(c => { const v = []; for (let i = c; i < a.length; i += 33) v.push(a[i]); return med(v) }), hi = Math.max(...u), lo = Math.min(...u); P.k = hi < 170 || lo / hi < .85 ? u.map(v => clamp(212 / Math.max(20, v), .8, 5)) : [1, 1, 1]; if (hi > 90 && lo / hi < .5) P.k = [1, 1, 1];
    const m = (u[0] * P.k[0] + u[1] * P.k[1] + u[2] * P.k[2]) / 3; P.hi = m > 150 ? Math.max(235, m + 18) : 0;
  }
  const lt = new Float32Array(1025); for (let i = 0; i < 1025; i++) lt[i] = P.hi ? Math.pow(i / 1024, g) : i / 1024; const top = P.hi || 255; let mx = .01;
  for (let i = 0; i < a.length; i++) { a[i] = lt[Math.min(1024, a[i] * P.k[i % 3] / top * 1024 + .5 | 0)]; if (a[i] > mx) mx = a[i] }
  for (let i = 0; i < N * N; i++) for (let c = 0; c < 3; c++) t[c * N * N + i] = a[i * 3 + c] / mx - .5;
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
/* grow (or shrink, v = 0) a mask by r pixels */
function grow(on, w, h, r, v) {
  const f = new Float32Array(on.length); for (let i = 0; i < f.length; i++) f[i] = on[i]; const b = boxBlur(f, w, h, r), o = new Uint8Array(on.length); for (let i = 0; i < o.length; i++) o[i] = v ? b[i] > 1e-4 : b[i] > .9999; return o;
}
/* a white part of a pack in front of a white wall: the AI is not sure of the part itself, but it does see the thin line around it. What such a faint line closes in belongs to the product */
function seal(U, on, w, h, info) {
  let ar = 0; for (let i = 0; i < on.length; i++) ar += on[i]; const r = Math.max(2, Math.round(w * .004)), st = new Int32Array(on.length); let add = 0;
  for (const t of [.2, .12, .07]) {
    const m = new Uint8Array(on.length); for (let i = 0; i < m.length; i++) m[i] = on[i] || U[i] > t ? 1 : 0; const d = grow(m, w, h, r, 1), out = new Uint8Array(on.length); let q = 0;
    const push = k => { if (!d[k] && !out[k]) { out[k] = 1; st[q++] = k } }; for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x) } for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1) }
    while (q) { const k = st[--q], x = k % w; if (x) push(k - 1); if (x < w - 1) push(k + 1); if (k >= w) push(k - w); if (k < on.length - w) push(k + w) }
    /* the closed-in parts, without crumbs */
    const id = new Uint8Array(on.length), H = new Uint8Array(on.length); let n = 0; for (let i = 0; i < on.length; i++) if (!d[i] && !out[i] && !id[i]) { const L = []; id[i] = 1; st[q++] = i; while (q) { const k = st[--q]; L.push(k); for (const j of [k - 1, k + 1, k - w, k + w]) if (!id[j] && !d[j] && !out[j]) { id[j] = 1; st[q++] = j } } if (L.length > ar * .002) { n += L.length; for (const k of L) H[k] = 1 } }
    if (!n) continue; const g = grow(H, w, h, Math.round(w * .016) + r, 1), n2 = grow(H, w, h, r + 1, 1); for (let i = 0; i < on.length; i++) if (!on[i] && (n2[i] || g[i] && m[i])) { on[i] = 1; add++ }
    /* small gaps in the line around such a part */
    const R = Math.round(w * .014), z = grow(grow(on, w, h, R, 1), w, h, R, 0), f = grow(H, w, h, Math.round(w * .05), 1); for (let i = 0; i < on.length; i++) if (!on[i] && z[i] && f[i]) { on[i] = 1; add++ }
  }
  /* a shallow gap in the bottom line of such a pack */
  if (add) {
    const lo = new Int32Array(w).fill(-1), hw = Math.round(w * .09); let x0 = w, x1 = -1; for (let i = 0; i < on.length; i++) if (on[i]) { const x = i % w; lo[x] = i / w | 0; if (x < x0) x0 = x; if (x > x1) x1 = x }
    const mx = lo.map((v, x) => { let m = -1; for (let k = Math.max(x0, x - hw); k <= Math.min(x1, x + hw); k++) if (lo[k] > m) m = lo[k]; return m }); for (let x = x0 + hw; x <= x1 - hw; x++) { let m = h; for (let k = x - hw; k <= x + hw; k++) if (mx[k] < m) m = mx[k]; if (lo[x] >= 0 && m - lo[x] <= w * .015) for (let y = lo[x] + 1; y <= m; y++) on[y * w + x] = 1 }
  }
  if (add) info.seal = +(add / ar).toFixed(3); return add;
}
/* the mirror image of a corner on the shiny table: a pale piece that hangs under the product, that the AI is not sure of, and that looks like what stands above it upside down. It goes away */
function mirror(U, on, g3, w, h, info) {
  const lo = new Int32Array(w).fill(-1); let y1 = 0, y00 = h, x0 = w, x1 = 0, ar = 0; for (let i = 0; i < on.length; i++) if (on[i]) { ar++; const x = i % w, y = i / w | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y00) y00 = y; if (U[i] > .62) { lo[x] = y; if (y > y1) y1 = y } }
  const T = new Uint8Array(on.length), F = new Uint8Array(on.length), gap = Math.round(h * .006), low = y1 - Math.round((y1 - y00) * .12); for (let i = 0; i < F.length; i++) F[i] = U[i] > .62 ? 1 : 0; const G = grow(F, w, h, 3, 1); for (let x = x0; x <= x1; x++) for (let y = Math.max(low, lo[x] + gap); y < h; y++) if (on[y * w + x]) T[y * w + x] = 1;
  /* the thin line of shade along the bottom is no such piece */
  const T2 = grow(grow(T, w, h, 5, 0), w, h, 5, 1); for (let i = 0; i < T.length; i++) T[i] &= T2[i];
  const id = new Uint8Array(on.length), st = [], lum = k => g3[k * 3] * .3 + g3[k * 3 + 1] * .59 + g3[k * 3 + 2] * .11, tb = []; for (let i = low * w; i < on.length; i += 7) if (!on[i]) tb.push(lum(i)); const table = tb.length ? med(tb) : 220; let cut = 0;
  for (let i = 0; i < on.length; i++) if (T[i] && !id[i]) {
    const L = []; id[i] = 1; st.push(i); let a = w, b = 0, c = h, d = 0; while (st.length) { const k = st.pop(), x = k % w, y = k / w | 0; L.push(k); if (x < a) a = x; if (x > b) b = x; if (y < c) c = y; if (y > d) d = y; for (const j of [k - 1, k + 1, k - w, k + w]) if (T[j] && !id[j]) { id[j] = 1; st.push(j) } }
    if (L.length < ar * .0004 || b - a > (x1 - x0) * .4 || Math.min(b - a, d - c) < 7) continue;
    /* only the colours are compared (red − green, blue − green): the light on the table changes from place to place. A mirror image is much paler than the thing itself */
    const px = Math.round((b - a) * .3) + 4, py = Math.round((d - c) * .25) + 3, A0 = Math.max(3, a - px), B0 = Math.min(w - 4, b + px), D0 = Math.min(h - 1, d + py); let best = -1, sl = 0, su = 0, sv = 0;
    for (let y0 = c - Math.round(h * .08); y0 <= c + 3; y0++) for (const dx of [-3, 0, 3]) {
      let n = 0, uu = 0, vv = 0, uv = 0; const M = [0, 0], V = [0, 0], S = []; for (let y = c; y <= D0; y += 2) { const u = 2 * y0 - y; if (u < 0) break; for (let x = A0; x <= B0; x += 2) { if (G[y * w + x]) continue; const p = (u * w + x + dx) * 3, v = (y * w + x) * 3, e = [g3[p] - g3[p + 1], g3[p + 2] - g3[p + 1], g3[v] - g3[v + 1], g3[v + 2] - g3[v + 1]]; S.push(e); M[0] += e[0]; M[1] += e[1]; V[0] += e[2]; V[1] += e[3]; n++ } }
      if (n < 40) continue; for (const e of S) { const p = e[0] - M[0] / n, q = e[1] - M[1] / n, i = e[2] - V[0] / n, j = e[3] - V[1] / n; uu += p * p + q * q; vv += i * i + j * j; uv += p * i + q * j } const k = uv / Math.sqrt(uu * vv + 1); if (k > best) { best = k; sl = uv / (uu + 1); su = Math.sqrt(uu / n); sv = Math.sqrt(vv / n) }
    }
    let u = 0; for (const k of L) u += U[k]; (info.tails = info.tails || []).push([a, c, b, d, L.length, +(u / L.length).toFixed(2), +best.toFixed(2), +sl.toFixed(2), Math.round(su), Math.round(sv)]);
    /* pale: nearly as light as the table. A dark or strong coloured strip is the product itself */
    const pale = med(L.map(lum)) / table, col = med(L.map(k => Math.max(g3[k * 3], g3[k * 3 + 1], g3[k * 3 + 2]) - Math.min(g3[k * 3], g3[k * 3 + 1], g3[k * 3 + 2]))); info.tails[info.tails.length - 1].push(+pale.toFixed(2), Math.round(col));
    if (best > .62 && sl < .3 && pale > .86 && col < 45) { for (const k of L) on[k] = 0; cut += L.length }
  }
  if (cut) info.tail = +((info.tail || 0) + cut / ar).toFixed(4); return cut;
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
/* one straight side of a box: the line that most points of the outline lie on. A spot, a tab or a dent on the way does not pull it. n = how many of the points are on it */
function edge(L, tol) {
  if (L.length < 20) return null; const m = 28, Q = []; for (let i = 0; i < m; i++) Q.push(L[(i + .5) / m * L.length | 0]); let best = null, bn = 0;
  for (let i = 0; i < m; i++) for (let j = i + 6; j < m; j++) { const b = (Q[j][1] - Q[i][1]) / (Q[j][0] - Q[i][0]), a = Q[i][1] - b * Q[i][0]; let n = 0; for (let k = 0; k < L.length; k += 2) if (Math.abs(L[k][1] - a - b * L[k][0]) < tol) n++; if (n > bn) { bn = n; best = [a, b] } }
  let [a, b] = best, u; for (let k = 0; k < 3; k++) { u = L.filter(p => Math.abs(p[1] - a - b * p[0]) < tol); let n = 0, st = 0, sv = 0, tt = 0, tv = 0; for (const p of u) { n++; st += p[0]; sv += p[1]; tt += p[0] * p[0]; tv += p[0] * p[1] } const z = n * tt - st * st; if (!z) return null; b = (n * tv - st * sv) / z; a = (sv - b * st) / n }
  return {a, b, n: u.length / L.length};
}
/* the tilt of what is printed on the product: letters, lines and frames mostly run level or upright. Gives [tilt, how sure] */
function printed(I, on, w, h) {
  const n = 96, H = new Float32Array(n * 2 + 1), st = 8;   /* −12° … 12°, 1/8 of a degree */
  for (let y = 3; y < h - 3; y++) for (let x = 3; x < w - 3; x++) { const i = y * w + x; if (!on[i] || !on[i - 3] || !on[i + 3] || !on[i - 3 * w] || !on[i + 3 * w]) continue;
    const gx = I[i + 1 - w] + 2 * I[i + 1] + I[i + 1 + w] - I[i - 1 - w] - 2 * I[i - 1] - I[i - 1 + w], gy = I[i + w - 1] + 2 * I[i + w] + I[i + w + 1] - I[i - w - 1] - 2 * I[i - w] - I[i - w + 1], g = Math.hypot(gx, gy); if (g < .25) continue;
    /* level edges count more: the letters of italic words lean */
    const lv = Math.abs(gy) > Math.abs(gx), a = (lv ? Math.atan(-gx / gy) : Math.atan(gy / gx)) * 57.2958 * st; if (Math.abs(a) > n - 1) continue; const k = Math.floor(a), f = a - k, v = Math.min(1, g) * (lv ? 1 : .5); H[n + k] += v * (1 - f); H[n + k + 1] += v * f }
  const S = new Float32Array(H.length); let sum = 0; for (let i = 0; i < H.length; i++) { let v = 0; for (let k = -5; k <= 5; k++) if (H[i + k]) v += H[i + k] * (6 - Math.abs(k)) / 36; S[i] = v; sum += v }
  let b = n; for (let i = 0; i < S.length; i++) if (S[i] > S[b]) b = i; return [(b - n) / st / 57.2958, sum > 60 ? S[b] / (sum / S.length) : 0];
}
/* the four sides of the product: how the outline runs along the middle part of every side */
function sides(c, w, h) {
  const {on, x0, x1, y0, y1} = c, L = [], R = [], T = [], B = [], bw = x1 - x0, bh = y1 - y0;
  for (let y = y0 + bh * .16 | 0; y < y1 - bh * .16; y++) { let x = x0; while (x < x1 && !on[y * w + x]) x++; if (x < x1) L.push([y, x]); x = x1 - 1; while (x >= x0 && !on[y * w + x]) x--; if (x >= x0) R.push([y, x + 1]) }
  for (let x = x0 + bw * .16 | 0; x < x1 - bw * .16; x++) { let y = y0; while (y < y1 && !on[y * w + x]) y++; if (y < y1) T.push([x, y]); y = y1 - 1; while (y >= y0 && !on[y * w + x]) y--; if (y >= y0) B.push([x, y + 1]) }
  const low = Z => line(Z.filter(p => p[0] > y0 + bh * .45));   /* a bottle: only its body, without the neck and the pump */
  const tol = Math.max(1.6, Math.max(bw, bh) * .0045), e = Z => edge(Z, tol);
  /* a box with a tab to hang it: the top side is what is left and right of the tab */
  const F = [], up = x => { for (let y = y0; y < y1; y++) if (on[y * w + x]) return y; return -1 }; for (let k = .035; k < .18; k += 1 / bw) for (const x of [x0 + bw * k | 0, x1 - 1 - bw * k | 0]) { const y = up(x); if (y >= 0) F.push([x, y]) } F.sort((a, b) => a[0] - b[0]);
  return {L: line(L), R: line(R), T: line(T), B: line(B), L2: low(L), R2: low(R), e: {L: e(L), R: e(R), T: e(T), B: e(B), F: e(F)}};
}
const cross = (v, z) => { const y = (z.a + z.b * v.a) / (1 - z.b * v.b); return [v.a + v.b * y, y] };   /* v: x = a + b y · z: y = a + b x */
/* the numbers that move the corners of a rectangle W × H to the four points q (left-top, right-top, right-bottom, left-bottom) */
function homo(W, H, q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q, dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, z = dx1 * dy2 - dx2 * dy1, g = (sx * dy2 - dx2 * sy) / z, k = (dx1 * sy - sx * dy1) / z;
  return [(x1 - x0 + g * x1) / W, (x3 - x0 + k * x3) / H, x0, (y1 - y0 + g * y1) / W, (y3 - y0 + k * y3) / H, y0, g / W, k / H];
}
const med = a => { a.sort((x, y) => x - y); return a[a.length >> 1] }, clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* a soft shadow: a very light one all around, so a white product has an edge, and a darker one where the product stands on the ground */
function shadow(ma, S) {
  const h = new Float32Array(S * S), o = new Float32Array(S * S), lo = new Int32Array(S).fill(-1), hi = new Int32Array(S).fill(-1); let y1 = 0, y0 = S; for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (ma[y * S + x] > .5) { lo[x] = y; if (hi[x] < 0) hi[x] = y; if (y > y1) y1 = y; if (y < y0) y0 = y }
  const d = Math.round(S * .004); for (let y = d; y < S; y++) for (let x = 0; x < S; x++) h[y * S + x] = ma[(y - d) * S + x]; const r1 = Math.round(S * .007), a1 = boxBlur(boxBlur(h, S, S, r1), S, S, r1);
  /* the foot: the outline near the lowest point */
  h.fill(0); const near = Math.max(6, (y1 - y0) * .05), t = Math.max(3, Math.round(S * .009)); for (let x = 0; x < S; x++) if (lo[x] >= 0 && y1 - lo[x] < near) for (let y = lo[x] - t; y < Math.min(S, lo[x] + t); y++) if (y >= 0) h[y * S + x] = 1 - (y1 - lo[x]) / near; const r2 = Math.round(S * .009), a2 = boxBlur(boxBlur(h, S, S, r2), S, S, r2);
  for (let i = 0; i < o.length; i++) o[i] = Math.min(90, 34 * a1[i] + 78 * a2[i]); return o;
}

/* ---------- pictures that are not taken with a camera: from a website or a supplier ---------- */
/* the AI looks for what stands out. On such a picture that is often only the drawing on the pack, and the pack itself is lost. The rim of the picture tells more:
   'white' = a pure white background, then everything with a clear colour that is not joined to that white belongs to the product
   'full'  = the pack fills the whole picture up to all four sides, there is no background at all */
function rim(P) {
  const n = 160, q = grab(P, 0, 0, P.w, P.h, n, n), S = [[], [], [], []], at = (x, y) => { const k = (y * n + x) * 3; return [q[k], q[k + 1], q[k + 2]] }; for (let i = 0; i < n; i++) { S[0].push(at(1, i)); S[1].push(at(n - 2, i)); S[2].push(at(i, 1)); S[3].push(at(i, n - 2)) }
  const all = S.flat(), ch = c => Math.max(...c) - Math.min(...c), pure = all.filter(c => Math.min(...c) >= 251).length / all.length, pale = all.filter(c => ch(c) < 40 && Math.min(...c) > 90).length / all.length;
  /* smooth: next to each other the same colour. A shelf or a floor with a pattern is not */
  const sm = S.map(s => { let k = 0; for (let i = 1; i < n; i++) if (Math.max(...s[i].map((v, c) => Math.abs(v - s[i - 1][c]))) < 9) k++; return k / (n - 1) }).sort((x, y) => x - y), md = S.map(s => [0, 1, 2].map(c => med(s.map(v => v[c])))), df = (u, v) => Math.max(...u.map((x, c) => Math.abs(x - v[c]))), two = Math.max(df(md[0], md[1]), df(md[2], md[3])), col = all.filter(c => ch(c) > 80).length / all.length;
  return {two, vivid: all.filter(c => ch(c) > 120).length / all.length > .75, white: pure >= .2 && pure + all.filter(c => ch(c) > 45 || Math.min(...c) < 110).length / all.length > .9, full: pure < .02 && pale < .06 && col > .75 && sm[1] > .9};
}
/* on a pure white background: the clear colours. A grey shade under the product is not one of them */
function solid(g3, w, h) {
  const F = new Float32Array(w * h); for (let i = 0; i < F.length; i++) { const r = g3[i * 3], g = g3[i * 3 + 1], b = g3[i * 3 + 2], hi = Math.max(r, g, b), c = hi - Math.min(r, g, b); if (c > 45 || hi < 100) F[i] = .95 } return F;
}

/* ---------- white parts of a pack in front of a white wall ---------- */
/* the faint lines in the photo. ln: 1 = on a line, S: its long straight pieces [x0, y0, x1, y1, length, strength]. on = what is known of the product (the noise is measured away from it) */
function lines(g3, w, h, on, no) {
  const n = w * h, gx = [], gy = []; for (let c = 0; c < 3; c++) {
    let a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = g3[i * 3 + c]; a = boxBlur(boxBlur(a, w, h, 1), w, h, 1); const X = new Float32Array(n), Y = new Float32Array(n);
    for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) { const p = a[i - w - 1], q = a[i - w + 1], r = a[i + w - 1], s = a[i + w + 1]; X[i] = (q + 2 * a[i + 1] + s - p - 2 * a[i - 1] - r) / 8; Y[i] = (r + 2 * a[i + w] + s - p - 2 * a[i - w] - q) / 8 } gx.push(X); gy.push(Y);
  }
  const G = new Float32Array(n), ax = gx[0], ay = gy[0]; for (let i = 0; i < n; i++) { let b = 0, k = 0, s = 0; for (let c = 0; c < 3; c++) { const v = gx[c][i] ** 2 + gy[c][i] ** 2; s += v; if (v > b) { b = v; k = c } } G[i] = Math.sqrt(s / 3); const u = gx[k][i], v = gy[k][i]; ax[i] = u; ay[i] = v }
  /* where the photo ends there is no line */
  if (no) { const z = grow(no, w, h, 3, 1); for (let i = 0; i < n; i++) if (z[i]) G[i] = 0 }
  const far = grow(on, w, h, Math.round(w * .03), 1), N1 = []; for (let i = 0; i < n; i += 5) if (!far[i] && G[i]) N1.push(G[i]); N1.sort((a, b) => a - b); const lo = Math.max(.55, (N1[N1.length * .8 | 0] || .4) * 1.3), hi = lo * 2;
  /* the top of every ridge, then only pieces that are long and clear enough */
  const t = new Uint8Array(n), ln = new Uint8Array(n), st = new Int32Array(n); for (let y = 2; y < h - 2; y++) for (let x = 2, i = y * w + 2; x < w - 2; x++, i++) if (G[i] > lo) { const d = Math.abs(ax[i]) > Math.abs(ay[i]) ? 1 : w; if (G[i] >= G[i - d] && G[i] > G[i + d]) t[i] = 1 }
  const nb = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]; for (let i = 0; i < n; i++) if (t[i] === 1) { let q = 0, m = 0, x0 = w, x1 = 0, y0 = h, y1 = 0; const L = []; t[i] = 2; st[q++] = i; while (q) { const k = st[--q], x = k % w, y = k / w | 0; L.push(k); if (G[k] > m) m = G[k]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; for (const d of nb) if (t[k + d] === 1) { t[k + d] = 2; st[q++] = k + d } } if (m > hi && Math.max(x1 - x0, y1 - y0) >= 30) for (const k of L) ln[k] = 1 }
  const see = new Uint8Array(n), O = []; for (let i = 0; i < n; i++) if (ln[i]) O.push(i); O.sort((a, b) => G[b] - G[a]); const S = [];
  for (const i of O) if (!see[i]) {
    let q = 0, sx = ax[i] / Math.hypot(ax[i], ay[i]), sy = ay[i] / Math.hypot(ax[i], ay[i]); const L = []; see[i] = 1; st[q++] = i;
    while (q) { const k = st[--q]; L.push(k); for (let v = -2; v < 3; v++) for (let u = -2; u < 3; u++) { const j = k + v * w + u; if (j < 0 || j >= n || see[j] || !ln[j]) continue; const r = Math.hypot(ax[j], ay[j]), e = ax[j] / r, f = ay[j] / r; if ((e * sx + f * sy) / Math.hypot(sx, sy) > .92) { see[j] = 1; sx += e; sy += f; st[q++] = j } } }
    if (L.length < 24) continue; let mx = 0, my = 0, xx = 0, yy = 0, xy = 0; for (const k of L) { mx += k % w; my += k / w | 0 } mx /= L.length; my /= L.length; for (const k of L) { const u = k % w - mx, v = (k / w | 0) - my; xx += u * u; yy += v * v; xy += u * v }
    const a = Math.atan2(2 * xy, xx - yy) / 2, cs = Math.cos(a), sn = Math.sin(a); let a0 = 1e9, a1 = -1e9; const D = L.map(k => { const u = k % w - mx, v = (k / w | 0) - my, p = u * cs + v * sn; if (p < a0) a0 = p; if (p > a1) a1 = p; return Math.abs(v * cs - u * sn) }).sort((p, q) => p - q);
    if (a1 - a0 >= 40 && D[D.length * .9 | 0] < 2.2) S.push([mx + a0 * cs, my + a0 * sn, mx + a1 * cs, my + a1 * sn, a1 - a0, med(L.map(k => G[k]))]);
  }
  return {ln, G, S, lo};
}

/* a pack that stands on a white tray or has a plain white foot: the AI sees only what is printed. The tray stands on the table, and there it makes one long, dark, straight line (a mirror image on the table never has such a line).
   Gives the corners of the part that is missing, as a polygon around it. hint: the height of that line, known from the first look */
function foot(R, c, w, h, hint) {
  const bw = c.x1 - c.x0, bh = c.y1 - c.y0, lvl = s => Math.abs(s[3] - s[1]) < .16 * Math.abs(s[2] - s[0]), at = (s, x) => s[1] + (s[3] - s[1]) * (x - s[0]) / (s[2] - s[0]), cx = (c.x0 + c.x1) / 2, A = R.S.filter(lvl);
  /* the line goes on when the next piece lies on it: a clip or a dent can break it */
  const J = A.filter(s => s[4] > bw * .2).map(s => { const o = s.slice(), U = [s]; for (let go = 1; go;) { go = 0; for (const t of A) { if (U.includes(t) || Math.abs(at(o, (t[0] + t[2]) / 2) - (t[1] + t[3]) / 2) > Math.max(3, h * .01)) continue; const gap = Math.max(t[0] - o[2], o[0] - t[2]); if (gap > w * .13 || gap < -t[4] * .5 && t[0] > o[0] && t[2] < o[2]) continue; U.push(t); go = 1; if (t[0] < o[0]) { o[0] = t[0]; o[1] = t[1] } if (t[2] > o[2]) { o[2] = t[2]; o[3] = t[3] } } }
    let len = 0, g = 0, x = -1e9; U.sort((a, b) => a[0] - b[0]).forEach(t => { const d = t[2] - Math.max(x, t[0]); if (d > 0) { len += d; g += d * t[5]; x = t[2] } }); o[5] = g / len; o[6] = len / (o[2] - o[0]); return o }).filter(s => s[6] > .7 && Math.min(s[2], c.x1) - Math.max(s[0], c.x0) > bw * .5);
  const B = J.filter(s => (s[5] > 6 || hint && s[5] > 2 && Math.abs(at(s, cx) - hint) < h * .015) && at(s, cx) > c.y1 + bh * .035 && at(s, cx) < c.y1 + bh * .8 && s[2] - s[0] > bw * .75 && !(s[0] < 5 && s[2] > w - 6)).sort((a, b) => at(b, cx) - at(a, cx))[0]; if (!B) return null;
  const F = J.filter(s => at(s, cx) > c.y1 - bh * .05 && at(s, cx) < at(B, cx) - Math.max(5, bh * .03) && s[2] - s[0] > (B[2] - B[0]) * .7 && s[2] - s[0] < (B[2] - B[0]) * 1.25 && s[5] > 1.2).sort((a, b) => (b[2] - b[0]) - (a[2] - a[0]))[0];
  /* the sides of the product, from its waist (the foot of a box behind the tray) down to its lowest point. Small gaps between its parts are closed first */
  const q = Math.round(w * .022), on = grow(grow(c.on, w, h, q, 1), w, h, q, 0), l = [], r = []; for (let y = c.y0 + bh * .15 | 0; y < c.y1; y++) { let a = c.x0; while (a < c.x1 && !on[y * w + a]) a++; if (a >= c.x1) continue; let b = c.x1 - 1; while (!on[y * w + b]) b--; l.push([a, y]); r.push([b + 1, y]) }
  const waist = (L, d) => { let far = -1e9, best = 0, k = -1, lo = 0; for (let i = L.length - 1; i >= 0; i--) { const v = -L[i][0] * d; if (v > far) { far = v; lo = i } if (far - v > best) { best = far - v; k = i } } return best > bw * .03 ? k : Math.max(lo, L.length >> 1) }, i0 = waist(l, 1), i1 = waist(r, -1);
  /* the side of the tray is straight: from the waist to its front corner. What stands out a little there is the wall */
  const K = [], sd = (L, i, e, d) => { const p = L[i]; if (!F || e[0] < 5 && B[0] < 5 && d > 0 || e[0] > w - 6 && B[2] > w - 6 && d < 0 || e[1] < p[1] + bh * .05) return L.slice(i); for (let k = i; k < L.length; k++) { const X = p[0] + (e[0] - p[0]) * (L[k][1] - p[1]) / (e[1] - p[1]); if (L[k][1] < e[1] && (X - L[k][0]) * d > w * .022) return L.slice(i) } K.push([p, e, d]); return [p] };
  const P = sd(l, i0, F && [F[0], F[1]], 1).concat(sd(r, i1, F && [F[2], F[3]], -1), [[B[0], B[1]], [B[2], B[3]]], F ? [[F[0], F[1]], [F[2], F[3]]] : []).sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = Q => { const H = []; for (const p of Q) { while (H.length > 1) { const [a, b] = H.slice(-2); if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) <= 0) H.pop(); else break } H.push(p) } H.pop(); return H }, H = half(P).concat(half(P.reverse()));
  /* without the upper front edge the sides of such a foot must be seen */
  if (!F) { let n = 0, k = 0; for (const [x, y, u, v] of [[l[l.length - 1][0], l[l.length - 1][1], B[0], B[1]], [r[r.length - 1][0], r[r.length - 1][1], B[2], B[3]]]) for (let t = 0; t <= 1; t += .02) { const X = Math.round(x + (u - x) * t), Y = Math.round(y + (v - y) * t); n++; let z = 0; for (let d = -4; d < 5; d++) if (X + d >= 0 && X + d < w && R.ln[Y * w + X + d]) z = 1; k += z } if (k / n < .6) return null }
  return {H, K, cut: B[0] < 5 || B[2] > w - 6, B, F};
}
/* fills a polygon with the corners [x, y] */
function fill(H, on, w, h) {
  let n = 0; for (let y = 0; y < h; y++) { const X = [], Y = y + .5; for (let i = 0; i < H.length; i++) { const a = H[i], b = H[(i + 1) % H.length]; if (a[1] <= Y !== b[1] <= Y) X.push(a[0] + (Y - a[1]) * (b[0] - a[0]) / (b[1] - a[1])) } X.sort((a, b) => a - b); for (let i = 0; i + 1 < X.length; i += 2) for (let x = Math.max(0, Math.round(X[i])); x < Math.min(w, Math.round(X[i + 1])); x++) if (!on[y * w + x]) { on[y * w + x] = 1; n++ } } return n;
}
/* a box of which the AI lost a white corner: four straight sides are seen in the photo, and everything the AI found lies inside of them. Gives the whole side of the box as a mask */
function four(R, c, w, h, info) {
  const bw = c.x1 - c.x0, bh = c.y1 - c.y0, sz = Math.max(bw, bh), n = w * h; if (c.ar / (bw * bh) < .5) return null;
  /* the outline of the mask, as points */
  const E = []; for (let y = c.y0; y < c.y1; y += 2) { let a = c.x0; while (a < c.x1 && !c.on[y * w + a]) a++; if (a >= c.x1) continue; let b = c.x1 - 1; while (!c.on[y * w + b]) b--; E.push([a, y], [b + 1, y]) } for (let x = c.x0; x < c.x1; x += 2) { let a = c.y0; while (a < c.y1 && !c.on[a * w + x]) a++; if (a >= c.y1) continue; let b = c.y1 - 1; while (!c.on[b * w + x]) b--; E.push([x, a], [x, b + 1]) }
  /* a side: v = a + b t, t along the side. o: +1 when the product is on the side of the bigger v */
  const side = (up, o) => { const C = []; for (const s of R.S) { const dx = s[2] - s[0], dy = s[3] - s[1], [t0, v0, t1, v1] = up ? [s[1], s[0], s[3], s[2]] : [s[0], s[1], s[2], s[3]]; if (up ? Math.abs(dx) > .3 * Math.abs(dy) : Math.abs(dy) > .3 * Math.abs(dx)) continue; if (s[4] < sz * .1) continue; const b = (v1 - v0) / (t1 - t0), a = v0 - b * t0; C.push({a, b}) }
    /* the far side of the mask in this direction */
    let best = null; for (const z of C) { let out = 0, far = 1e9; const [p0, p1] = up ? [c.y0, c.y1] : [c.x0, c.x1]; for (const e of E) { const t = up ? e[1] : e[0], v = up ? e[0] : e[1], d = (v - z.a - z.b * t) * o; if (d < -sz * .02) out++; if (d < far) far = d } if (out > E.length * .015 || far > sz * .26) continue;
      /* how much of the side is really seen. Also the line is laid exactly through what is seen */
      for (let k = 0; k < 2; k++) { const Q = []; let m = 0, st = 0, sv = 0, tt = 0, tv = 0; for (let t = Math.ceil(p0); t < p1; t++) { const v = z.a + z.b * t; let f = -1, g = 0; for (let d = -3; d < 4; d++) { const q = Math.round(v) + d, i = up ? t * w + q : q * w + t; if (q >= 0 && i >= 0 && i < n && R.ln[i] && R.G[i] > g) { g = R.G[i]; f = q } } m++; if (f >= 0) Q.push([t, f]) } z.n = Q.length / m; if (Q.length < 20) break; const N2 = Q.length; for (const [t, v] of Q) { st += t; sv += v; tt += t * t; tv += t * v } const D = N2 * tt - st * st; z.b = (N2 * tv - st * sv) / D; z.a = (sv - z.b * st) / N2 + 0 } 
      if (!best || z.n > best.n + .04 || z.n > best.n - .04 && (z.a + z.b * (p0 + p1) / 2 - best.a - best.b * (p0 + p1) / 2) * o < 0) best = z } return best };
  const V = [side(true, 1), side(true, -1), side(false, 1), side(false, -1)]; info.four = V.map(v => v ? +v.n.toFixed(2) : 0); if (V.some(v => !v)) return null; const N3 = V.map(v => v.n).sort((a, b) => a - b); if (N3[0] < .6 || N3[1] < .75 || N3[2] < .8) return null;
  const [L, Rr, T, B] = V, q = [cross(L, T), cross(Rr, T), cross(Rr, B), cross(L, B)], D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), t = D(q[0], q[1]), b = D(q[3], q[2]), l = D(q[0], q[3]), r = D(q[1], q[2]); if (Math.min(t / b, b / t, l / r, r / l) < .78) return null;
  const z = new Uint8Array(n), zn = fill(q, z, w, h); let lost = 0, more = 0; for (let i = 0; i < n; i++) if (z[i] && !c.on[i]) lost++; else if (!z[i] && c.on[i]) more++; info.four.push(+(lost / zn).toFixed(3), +(more / zn).toFixed(3)); if (lost < zn * .007 || lost > zn * .4 || more > zn * .05) return null;
  /* a missing part is given back only where both of its sides are seen. Beside a hanging tab there is only the wall */
  let m = 0, k = 0; for (let i = 0; i < 4; i++) { const u = q[i], v = q[(i + 1) % 4], d = D(u, v), ex = (v[0] - u[0]) / d, ey = (v[1] - u[1]) / d, p = Math.round(sz * .02), on = (x, y) => { x = Math.round(x); y = Math.round(y); return x >= 0 && y >= 0 && x < w && y < h ? y * w + x : -1 }; let a = 0, b = 0; for (let t = 4; t < d - 4; t += 2) { const x = u[0] + ex * t, y = u[1] + ey * t, j = on(x - ey * p, y + ex * p); if (j < 0 || c.on[j]) continue; a++; for (let e = -3; e < 4; e++) { const z = on(x - ey * e, y + ex * e); if (z >= 0 && R.ln[z]) { b++; break } } } if (a > d * .06 && b < a * .7) return null; m += a; k += b }
  info.four.push(+(k / Math.max(1, m)).toFixed(2)); return m && k < m * .8 ? null : z;
}

/* how much of the photo the long side of the product takes, the same for every product (also SIZE in photos.html) */
const FILL = .76, TH = .3;
async function make(P, SZ, lay) {
  const {w, h} = P, info = {};
  /* 1. look at the whole photo, then once more closer */
  const m1 = await look(P, 0, 0, w, h, 4), rm = rim(P); if (rm.white) { info.flat = 1; const s = solid(grab(P, 0, 0, w, h, N, N), N, N); for (let i = 0; i < s.length; i++) if (s[i] > m1[i]) m1[i] = s[i] }
  let c1 = clean(m1, N, N, TH); const rm0 = .006, cut = c => c.x0 < N * rm0 || c.y0 < N * rm0 || c.x1 > N * (1 - rm0) || c.y1 > N * (1 - rm0);
  /* a brown or pale colour all around, and the AI finds a whole thing inside of it: that is a table, not a pack. One strong colour all around can be both: then nothing is cut away, and a person looks at it */
  const full = rm.full && (!c1 || rm.vivid || rm.two > 60 || cut(c1)), ask = full && rm.two <= 60; if (full) { info.full = 1; m1.fill(1); c1 = clean(m1, N, N, TH) }
  if (!c1 || c1.ar < N * N * .004) throw new Error('none');
  const kx = w / N, ky = h / N; let bx = [c1.x0 * kx, c1.y0 * ky, c1.x1 * kx, c1.y1 * ky], tray = null;
  /* a white tray or a white side that the AI does not see: the part of the photo that is looked at closer holds it too */
  if (!full && !rm.white) { const k = 900 / Math.max(w, h), a = Math.round(w * k), b = Math.round(h * k), M1 = new Float32Array(a * b); for (let y = 0, i = 0; y < b; y++) for (let x = 0; x < a; x++, i++) M1[i] = smp(m1, N, N, (x + .5) / a * N - .5, (y + .5) / b * N - .5); const c0 = clean(M1, a, b, TH); const H = []; if (c0) { const R = lines(grab(P, 0, 0, w, h, a, b), a, b, c0.on); tray = foot(R, c0, a, b); if (tray) { tray.k = k; H.push(...tray.H) } else { const z = four(R, c0, a, b, {}); if (z) for (let i = 0; i < z.length; i++) if (z[i]) H.push([i % a, i / a | 0]) } }
    for (const p of H) bx = [Math.min(bx[0], p[0] / k), Math.min(bx[1], p[1] / k), Math.max(bx[2], p[0] / k), Math.max(bx[3], p[1] / k)] }
  const bw = bx[2] - bx[0], bh = bx[3] - bx[1], S = Math.max(bw, bh) * 1.3, cx = (bx[0] + bx[2]) / 2, cy = (bx[1] + bx[3]) / 2, X = cx - S / 2, Y = cy - S / 2, m2 = full ? null : await look(P, X, Y, S, S, 2.6);
  /* 2. one mask of the part around the product, 900 pixels on its long side */
  const pad = Math.max(bw, bh) * .12, ox = cx - bw / 2 - pad, oy = cy - bh / 2 - pad, rw = bw + 2 * pad, rh = bh + 2 * pad, f = 900 / Math.max(rw, rh), mw = Math.round(rw * f), mh = Math.round(rh * f), g3 = grab(P, ox, oy, rw, rh, mw, mh), I = new Float32Array(mw * mh);
  for (let i = 0; i < I.length; i++) I[i] = (g3[i * 3] * .3 + g3[i * 3 + 1] * .59 + g3[i * 3 + 2] * .11) / 255;
  const A = new Float32Array(mw * mh), B = new Float32Array(mw * mh), no = new Uint8Array(mw * mh);
  for (let y = 0, i = 0; y < mh; y++) for (let x = 0; x < mw; x++, i++) { const px = ox + (x + .5) / f, py = oy + (y + .5) / f; A[i] = smp(m1, N, N, px / kx - .5, py / ky - .5); /* outside the photo there is no product */ if (px < 0 || py < 0 || px > w || py > h) { no[i] = 1; continue } if (full) A[i] = B[i] = 1; else B[i] = smp(m2, N, N, (px - X) / S * N - .5, (py - Y) / S * N - .5) }
  if (rm.white) { const s = solid(g3, mw, mh); for (let i = 0; i < s.length; i++) if (s[i] && !no[i]) { A[i] = Math.max(A[i], s[i]); B[i] = Math.max(B[i], s[i]) } }
  /* what one of the two looks calls product stays: it is better to keep a little too much than to lose a part */
  const a1 = clean(A, mw, mh, TH), b1 = clean(B, mw, mh, TH); let m = B, c = b1; if (!a1 && !b1) throw new Error('none');
  /* one look goes on under the product: when that part is a mirror image of what stands above it, or runs out of the picture, it is the shiny table */
  if (a1 && b1 && Math.abs(a1.y1 - b1.y1) > mh * .03) {
    const lo = a1.y1 > b1.y1 ? a1 : b1, y0 = Math.min(a1.y1, b1.y1), D = Math.min(lo.y1 - y0, y0, Math.round(mh * .12)), U = [], V = []; for (let d = 2; d < D; d += 2) for (let x = lo.x0; x < lo.x1; x += 2) { U.push(I[(y0 - d) * mw + x]); V.push(I[(y0 + d) * mw + x]) }
    let mu = 0, mv = 0, uu = 0, vv = 0, uv = 0; for (let i = 0; i < U.length; i++) { mu += U[i]; mv += V[i] } mu /= U.length; mv /= U.length; for (let i = 0; i < U.length; i++) { const a = U[i] - mu, b = V[i] - mv; uu += a * a; vv += b * b; uv += a * b } const k = uv / Math.sqrt(uu * vv + 1e-9); info.mir = +k.toFixed(2);
    if (k > .4 || lo.y1 > mh * .985) for (let y = Math.min(mh, y0 + Math.round(mh * .006)), i = y * mw; i < A.length; i++) { a1.on[i] = b1.on[i] = 0; A[i] = B[i] = 0 }
  }
  if (a1 && b1) { let u = 0, n = 0; for (let i = 0; i < A.length; i++) { n += a1.on[i] & b1.on[i]; u += a1.on[i] | b1.on[i] } info.same = +(n / u).toFixed(3); info.y = [a1.y1 / mh, b1.y1 / mh].map(v => +v.toFixed(3));
    info.sure = n / u; if (n / u < .985) { m = new Float32Array(A.length); for (let i = 0; i < m.length; i++) m[i] = Math.max(a1.on[i] ? Math.max(TH + .01, A[i]) : 0, b1.on[i] ? Math.max(TH + .01, B[i]) : 0); c = clean(m, mw, mh, TH) } } else { m = a1 ? A : B; c = a1 || b1; info.same = 0 }
  const U = new Float32Array(m.length), yc = Math.min(mh, Math.max(a1 ? a1.y1 : 0, b1 ? b1.y1 : 0) + 2); for (let i = 0; i < yc * mw; i++) U[i] = Math.max(A[i], B[i]); /* once with what one look is sure of, once with what both are sure of */
  if (mirror(U, c.on, g3, mw, mh, info) + (a1 && b1 ? mirror(A.map((v, i) => Math.min(v, B[i])), c.on, g3, mw, mh, info) : 0) + seal(U, c.on, mw, mh, info)) { const t = new Float32Array(m.length); for (let i = 0; i < t.length; i++) t[i] = c.on[i]; c = clean(t, mw, mh, .5) }
  /* white parts that the AI does not see: the lines in the photo tell where they end */
  if (!full && !rm.white) {
    const R = lines(g3, mw, mh, c.on, no), z = foot(R, c, mw, mh, tray && ((tray.B[1] + tray.B[3]) / 2 / tray.k - oy) * f), q = z ? null : four(R, c, mw, mh, info); let n = 0;
    if (z) { for (const [p, e, d] of z.K) for (let y = Math.ceil(p[1]); y < e[1]; y++) { const X = Math.round(p[0] + (e[0] - p[0]) * (y + .5 - p[1]) / (e[1] - p[1])); if (d > 0) for (let x = 0; x < X; x++) c.on[y * mw + x] = 0; else for (let x = X; x < mw; x++) c.on[y * mw + x] = 0 } n = fill(z.H, c.on, mw, mh); info.foot = +(n / c.ar).toFixed(3) } else if (q) { for (let i = 0; i < q.length; i++) if (q[i] && !c.on[i]) n++; c.on = q; info.add = +(n / c.ar).toFixed(3) }
    if (n) { const t = new Float32Array(m.length); for (let i = 0; i < t.length; i++) t[i] = c.on[i] && !no[i] ? 1 : 0; c = clean(t, mw, mh, .5) }
  }
  const hard = new Float32Array(m.length); for (let i = 0; i < m.length; i++) hard[i] = c.on[i];
  let al = guide(I, hard, mw, mh, 5, 4e-4); for (let i = 0; i < al.length; i++) al[i] = clamp((al[i] - .3) / .45, 0, 1);
  const c2 = clean(al, mw, mh, .5); if (c2 && c2.ar > c.ar * .9 && c2.ar < c.ar * 1.1) { c = c2; for (let i = 0; i < al.length; i++) if (!c.on[i] && al[i] > .5) al[i] = 0; else if (c.on[i] && al[i] < .5) al[i] = 1 } else al = boxBlur(hard, mw, mh, 1); for (let i = 0; i < al.length; i++) if (no[i]) al[i] = 0;
  /* 3. straighten: a box gets four straight sides; another product is only turned */
  const s = sides(c, mw, mh); const sz = Math.max(c.x1 - c.x0, c.y1 - c.y0), good = z => z && z.ok > .7 && Math.abs(z.b) < .2; let q = null, box = false, W = c.x1 - c.x0, H = c.y1 - c.y0;
  /* a box: all four sides are straight lines. A spot on one side is allowed, then the other three must be clear. Bags and bottles fail here */
  /* one line for each side. A side that is straight from end to end: the line through all of it. Else the line that most of it lies on */
  const E = {}; for (const k of ['L', 'R', 'T', 'B']) { const e = s.e[k], l = s[k]; E[k] = e && e.n >= .9 || !good(l) || l.max > sz * .0076 ? e : {a: l.a, b: l.b, n: .96} }
  const tryBox = (V, tab) => {
    const [L, R, T, B] = V; if (V.some(v => !v || Math.abs(v.b) > .3)) return null; const n = (tab ? [L, R, B] : V).map(v => v.n).sort((a, b) => a - b);
    if (tab ? T.n < .7 || n[0] < .7 || n[1] < .93 || n[2] < .95 : n[0] < .65 || !(n[1] > .93 && n[2] > .95 || n[1] > .88 && n[2] > .985)) return null;
    const p = [cross(L, T), cross(R, T), cross(R, B), cross(L, B)], D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), t = D(p[0], p[1]), b = D(p[3], p[2]), l = D(p[0], p[3]), r = D(p[1], p[2]), opp = Math.min(t / b, b / t, l / r, r / l);
    let ar = 0; for (let i = 0; i < 4; i++) { const u = p[i], v = p[(i + 1) % 4]; ar += (u[0] * v[1] - v[0] * u[1]) / 2 } if (opp < .74) return null;
    /* o: product that stands out of the four lines, inn: product that is missing inside of them, out: all of it outside, side: outside but not above the top */
    let o = 0, inn = 0, out = 0, side = 0; for (let y = c.y0; y < c.y1; y++) for (let x = c.x0; x < c.x1; x++) { const X = x + .5, Y = y + .5, u = T.a + T.b * X - Y, d2 = Math.max(L.a + L.b * Y - X, X - R.a - R.b * Y, Y - B.a - B.b * X), d = Math.max(u, d2); if (c.on[y * mw + x]) { if (d > 0) { out++; if (d2 > 0) side++ } if (d > sz * .009) o++ } else if (d < -sz * .012) inn++ }
    const fill = tab ? (c.ar - out) / ar : c.ar / ar; if (fill < (tab ? .99 : .965) || fill > 1.04 || tab && (inn > c.ar * .001 || out > c.ar * .14 || side > c.ar * .012)) return null;
    info.fill = +fill.toFixed(3); info.opp = +opp.toFixed(3); info.out = +(o / c.ar).toFixed(4); info.inn = +(inn / c.ar).toFixed(4); info.lean = V.map(v => +(Math.atan(v.b) * 57.3).toFixed(1)); W = (t + b) / 2; H = (l + r) / 2;
    /* clean cut sides only when nothing stands out of the four lines and nothing is missing inside of them: a tab or the end of a plastic bag stays on the photo as it is */
    box = !tab && n[0] > .8 && inn < c.ar * .001 && o < c.ar * .002; return p;
  };
  /* a box: all four sides are straight lines. A spot on one side is allowed, then the other three must be clear. Bags and bottles fail here */
  info.edges = [s.e.L, s.e.R, s.e.T, s.e.B, s.e.F].map(v => v ? +v.n.toFixed(2) : 0); q = tryBox([E.L, E.R, E.T, E.B], false); if (!q) { q = tryBox([E.L, E.R, s.e.F, E.B], true); if (q) info.tab = 1 }
  let M; if (q) {
    M = homo(W, H, q);
    if (!box) { /* what stands out of the four lines stays on the photo */
      const [a, b, C, d, e, F, g, k] = M, A1 = e - F * k, B1 = C * k - b, C1 = b * F - C * e, D1 = F * g - d, E1 = a - C * g, F1 = C * d - a * F, G1 = d * k - e * g, H1 = b * g - a * k, I1 = a * e - b * d; let u0 = 0, u1 = W, v0 = 0, v1 = H;
      for (let y = c.y0; y < c.y1; y++) for (let x = c.x0; x < c.x1; x++) if (c.on[y * mw + x] && (x === c.x0 || x === c.x1 - 1 || y === c.y0 || y === c.y1 - 1 || !c.on[y * mw + x - 1] || !c.on[y * mw + x + 1] || !c.on[(y - 1) * mw + x] || !c.on[(y + 1) * mw + x])) { const z = G1 * (x + .5) + H1 * (y + .5) + I1, u = (A1 * (x + .5) + B1 * (y + .5) + C1) / z, v = (D1 * (x + .5) + E1 * (y + .5) + F1) / z; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v }
      const z = 1 + g * u0 + k * v0; M = [a / z, b / z, (a * u0 + b * v0 + C) / z, d / z, e / z, (d * u0 + e * v0 + F) / z, g / z, k / z]; W = u1 - u0; H = v1 - v0;
    }
  } else {
    /* the tilt: the product stands on the table, so its print, its bottom side and its left and right side tell it. A bag is never really straight: when they do not agree, it is turned less or not at all. The product is never bent */
    const at = z => Math.atan(z.b), L = good(s.L) ? s.L : good(s.L2) ? s.L2 : null, Rr = good(s.R) ? s.R : good(s.R2) ? s.R2 : null, lim = sz * .02, tb = good(s.B) && s.B.max < lim ? at(s.B) : null, ts = L && Rr && Math.max(L.max, Rr.max) < sz * .035 && Math.abs(L.b - Rr.b) < .16 ? -(at(L) + at(Rr)) / 2 : null;
    const [tp, sure] = printed(I, c.on, mw, mh); let t = 0; if (sure > 1.95) t = tp; else if (tb != null && ts != null) t = Math.abs(tb - ts) < .035 ? (tb + ts) / 2 : tb * ts > 0 ? Math.sign(tb) * Math.min(Math.abs(tb), Math.abs(ts)) : 0; else if (tb != null && s.B.max < sz * .012) t = tb; else if (ts != null && H > W * .8) t = ts; if (Math.abs(t) > .2) t = 0; info.print = [+(tp * 57.3).toFixed(1), +sure.toFixed(1)];
    info.turn = +(t * 57.3).toFixed(1); info.tilts = [tb, ts].map(v => v == null ? null : +(v * 57.3).toFixed(1));
    const cs = Math.cos(t), sn = Math.sin(t), mx = (c.x0 + c.x1) / 2, my = (c.y0 + c.y1) / 2; let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
    for (let y = c.y0; y < c.y1; y++) for (let x = c.x0; x < c.x1; x++) if (c.on[y * mw + x]) { const u = (x + .5 - mx) * cs + (y + .5 - my) * sn, v = -(x + .5 - mx) * sn + (y + .5 - my) * cs; if (u < a0) a0 = u; if (u > a1) a1 = u; if (v < b0) b0 = v; if (v > b1) b1 = v }
    W = a1 - a0 + 1; H = b1 - b0 + 1; M = [cs, -sn, mx + (a0 - .5) * cs - (b0 - .5) * sn, sn, cs, my + (a0 - .5) * sn + (b0 - .5) * cs, 0, 0];
  }
  info.box = box; info.quad = !!q; if (ask) info.sure = .9;
  /* the product touches the edge of the photo: a part of it is missing */
  /* not on a picture from a website: there the pack often goes right up to the edge */
  info.cut = !full && !rm.white && (cut(c1) || !!tray && tray.cut);
  /* a card with round corners: at the corner the wall is still seen, and the card starts a little further in. The same on three or more corners = round */
  let rad = 0; if (box) {
    const mn = Math.min(W, H), at = (x, y) => { const z = M[6] * x + M[7] * y + 1, a = clamp((M[0] * x + M[1] * y + M[2]) / z | 0, 0, mw - 1), b = clamp((M[3] * x + M[4] * y + M[5]) / z | 0, 0, mh - 1), k = (b * mw + a) * 3; return [g3[k], g3[k + 1], g3[k + 2]] }, R = [];
    for (const [x, y, p, o] of [[0, 0, 1, 1], [W, 0, -1, 1], [W, H, -1, -1], [0, H, 1, -1]]) {
      const ref = [0, 1, 2].map(k => med([.012, .018, .024, .03].map(v => at(x - p * v * mn, y - o * v * mn)[k]))), df = v => { const u = at(x + p * v, y + o * v); return Math.max(Math.abs(u[0] - ref[0]), Math.abs(u[1] - ref[1]), Math.abs(u[2] - ref[2])) };
      const V = []; for (let t = 0; t < mn * .05; t += .5) V.push(df(t)); const top = Math.max(...V), t = V.findIndex(v => v > top * .45) / 2; if (top > 40 && t > mn * .0075) R.push(t / .293);
    }
    R.sort((a, b) => a - b); if (R.length > 2 && R[R.length - 1] < R[0] * 2.4) rad = R[R.length >> 1]; info.rad = +(rad / mn).toFixed(3);
  }
  /* 4. light: the wall around the product is white in real life, so it tells how dark and how blue the photo is */
  const rg = [[], [], []], pr = []; const wide = boxBlur(hard, mw, mh, 14);
  for (let i = 0; i < m.length; i += 7) if (wide[i] < .002) for (let k = 0; k < 3; k++) rg[k].push(g3[i * 3 + k]); else if (c.on[i] && wide[i] > .98) pr.push(i);
  let G = [1, 1, 1]; if (!full && rg[0].length > 50) {
    const bg = rg.map(med), hi = Math.max(...bg), lo = Math.min(...bg); info.bg = bg.map(Math.round);
    /* a coloured light colours the white parts of the product in the same way. A coloured table does not: then the colours stay as they are */
    const L = []; for (let i = 0; i < m.length; i += 5) if (c.on[i] && wide[i] > .98) L.push(i); const y = i => g3[i * 3] + g3[i * 3 + 1] + g3[i * 3 + 2]; L.sort((a, b) => y(b) - y(a)); const T = L.slice(0, Math.max(20, L.length * .06 | 0)), wt = [0, 1, 2].map(k => med(T.map(i => g3[i * 3 + k]))), wh = Math.max(...wt), like = Math.max(...bg.map((v, k) => Math.abs(v / hi - wt[k] / wh)));
    info.like = +like.toFixed(3); if (lo / hi > (like < .09 ? .5 : .86) && lo > 30) G = bg.map(v => hi / v);
  }
  /* a white product must not melt into the white background: how much of its edge is white tells how bright its white may be (250 … 240) */
  let we = 0, wn = 0; for (let i = 0; i < m.length; i += 3) if (c.on[i] && wide[i] < .8) { const k = i * 3, a = g3[k] * G[0], b = g3[k + 1] * G[1], d = g3[k + 2] * G[2], hi = Math.max(a, b, d); wn++; if (hi - Math.min(a, b, d) < hi * .1) we += clamp((hi / Math.max(120, info.bg ? Math.max(...info.bg) : 220) - .88) / .1, 0, 1) }
  const white = wn ? we / wn : 0, cap = 250 - 10 * clamp(white * 1.5, 0, 1); info.white = +white.toFixed(2);
  for (let i = 0; i < pr.length; i++) { const k = pr[i] * 3; pr[i] = Math.max(g3[k] * G[0], g3[k + 1] * G[1], g3[k + 2] * G[2]) } pr.sort((a, b) => a - b); const top = pr.length ? pr[(pr.length * .985) | 0] : 240, k0 = clamp((cap - 2) / top, 1, 2.6); info.top = Math.round(top); info.gain = G.map(v => +(v * k0).toFixed(2));
  /* dark middle tones are lifted a little; black stays black. Very light parts are pressed under the limit, but their folds and edges stay */
  const mid = pr.length ? pr[pr.length >> 1] * k0 : 128, gm = clamp(1 - (125 - mid) / 700, .86, 1), kn = cap - 24, lut = new Float32Array(1200); for (let i = 0; i < 1200; i++) { const v = 255 * Math.pow(i / 1023, gm); lut[i] = v < kn ? v : kn + 24 * (1 - Math.exp(-(v - kn) / 24)) } info.gamma = +gm.toFixed(2);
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
    if (a <= 0) continue; const i = y * SZ + x; ma[i] = a / (q2 * q2); if (lay) al2[i] = 255 * keep / (q2 * q2) + .5; tmp[i * 3] = r / a * G[0] * k0; tmp[i * 3 + 1] = g / a * G[1] * k0; tmp[i * 3 + 2] = b / a * G[2] * k0;
  }
  /* the light is changed on the soft picture; the fine picture (letters, folds, edges) is put back on top, a little stronger in the white parts, and a little sharper */
  const ly = new Float32Array(SZ * SZ), lw = new Float32Array(SZ * SZ); for (let i = 0; i < ly.length; i++) { ly[i] = tmp[i * 3] * .3 + tmp[i * 3 + 1] * .59 + tmp[i * 3 + 2] * .11; lw[i] = ly[i] * ma[i] }
  const rb = Math.round(SZ * .012), n1 = boxBlur(boxBlur(lw, SZ, SZ, rb), SZ, SZ, rb), n2 = boxBlur(boxBlur(ma, SZ, SZ, rb), SZ, SZ, rb), bl = boxBlur(ly, SZ, SZ, 1), sh = lay ? null : shadow(ma, SZ);
  for (let i = 0; i < ma.length; i++) {
    const a = ma[i], g0 = sh ? 255 - sh[i] : 255; if (!a) { if (sh) out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = g0; continue }
    const L = ly[i], b = n1[i] / Math.max(1e-4, n2[i]), l = lut[Math.min(1199, b * 4.0117 | 0)], q = clamp((b - 170) / 50, 0, 1), L2 = l + (L - b) * (1 + .3 * q) * (L > b ? clamp((254 - l) / 24, .35, 1) : 1) + (a > .99 ? (L - bl[i]) * .45 : 0), z = L > 6 ? clamp(L2 / L, .4, 3) : 1;
    for (let k = 0; k < 3; k++) out[i * 4 + k] = g0 + (Math.min(255, tmp[i * 3 + k] * z) - g0) * a;
  }
  if (lay) for (let i = 0; i < ma.length; i++) if (ma[i] < .99) out[i * 4 + 3] = 0;   /* outside the photo there is nothing to bring back */
  info.up = +(sc * f).toFixed(2); return {out, info, mask: al2};
}
let chain = Promise.resolve();
self.onmessage = e => { const x = e.data; if (x.warm) return void ready().catch(() => {}); chain = chain.then(async () => { try { const r = await make({d: new Uint8ClampedArray(x.buf), w: x.w, h: x.h}, x.size, x.lay); postMessage({id: x.id, buf: r.out.buffer, size: x.size, info: r.info, mask: r.mask ? r.mask.buffer : null}, r.mask ? [r.out.buffer, r.mask.buffer] : [r.out.buffer]) } catch (er) { postMessage({id: x.id, err: String(er && er.message || er)}) } }) };
