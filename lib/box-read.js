/* Baby Town · which product is on the photo of a box. It uses the words that lib/invoice-read.js reads, and the names of HangPopok.
   A product is only "seen" when its brand is on the photo and every other product of that brand is ruled out by something that was really read:
   the number (1, 2, 3), the size (900g), the pieces of a diaper pack, or a word of the name. When two products are still possible the answer is no, and a person looks. */
'use strict';
const BX = (() => {
  const low = s => String(s || '').normalize('NFKC').toLowerCase(), nrm = s => low(s).replace(/[^a-z0-9]/g, '').replace(/^lactogrow/, 'lactogen'), med = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0 };
  /* how many letters are different, never more than m + 1 */
  const far = (a, b, m) => { if (Math.abs(a.length - b.length) > m) return m + 1; let p = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q } return p[b.length] };
  const slip = w => w.length > 8 ? 2 : w.length > 5 ? 1 : 0;
  /* is the word w in the text t (letters and numbers only) */
  const has = (t, w) => { if (!w || t.length < w.length - slip(w)) return false; if (t === w || w.length > 3 && t.includes(w)) return true; const m = slip(w); if (!m) return false; if (t.length <= w.length + m) return far(t, w, m) <= m; for (let i = 0; i + w.length <= t.length; i++) if (far(t.slice(i, i + w.length), w, 1) <= 1) return true; return false };
  const SZ = {g: 1, gr: 1, gm: 1, gram: 1, kg: 1000, ml: 1, l: 1000}, size = t => { const m = /(^|[^\d.,])(\d{1,4}(?:[.,]\d{1,2})?)\s?(kg|grams?|gr|gm|g|ml|l)(?![a-z])/.exec(low(t)); return m ? Math.round(parseFloat(m[2].replace(',', '.')) * SZ[m[3].replace('grams', 'gram')]) + (/l$/.test(m[3]) ? 'ml' : 'g') : '' };
  const FIT = /^(nb|s|m|l|xl|xxl|xxxl|2xl|3xl|4xl|xxxxl)$/, fit = f => f === '2xl' ? 'xxl' : f === '3xl' ? 'xxxl' : f === '4xl' ? 'xxxxl' : f, SKIP = /^(the|and|for|with|new|promo|size|stage|step|pcs|pack)$/;
  /* the name of a product in parts: w words (the first is the brand), n the number 1, 2, 3 …, s size, f fit and c pieces of diapers */
  function parts(name) {
    const o = {w: [], n: '', s: '', f: '', c: ''}; let t = low(name).replace(/\([^)]*\d\s*x\s*\d[^)]*\)/g, ' ').replace(/\s-\s?dc\b.*$/, ' ').replace(/[^\x20-\x7e]/g, ' ');
    o.s = size(t); t = t.replace(/\b\d{1,4}(?:[.,]\d{1,2})?\s?(kg|grams?|gr|gm|g|ml|l)\b/g, ' ');
    t = t.replace(/\b(nb|s|m|l|xl|xxl|xxxl|2xl|3xl|4xl)\s?-?\s?(\d{2,3})\b/, (m, f, c) => { o.f = fit(f); o.c = c; return ' ' }); t = t.replace(/\b\d+\s?-\s?\d+\s?(m|y|months?|years?)\b/g, ' ').replace(/\b\d+m\+/g, ' ');
    t = t.replace(/\b(xo)(\d)\b/, '$1 $2'); t.split(/[\s/,&+]+|\.(?=\D|$)/).forEach(x => { if (/^0?\d$/.test(x)) { if (o.n === '') o.n = String(+x); return } const k = nrm(x); if (k.length > 1 && !/^\d+$/.test(k) && !SKIP.test(k) && !o.w.includes(k)) o.w.push(k) });
    return o;
  }
  const isNo = w => /^[0-9]\+?$/.test(w.t) && w.s >= .8;
  /* words of one brand on the photo: W all words [{t, s, x, y, l, r, h}] */
  const near = (W, b, k) => W.filter(w => Math.abs(w.x - b.x) < Math.max(k * b.h, (b.r - b.l) * 1.1) && Math.abs(w.y - b.y) < k * b.h);
  /* p against the words: q the parts of p, S the other products of the brand. → 1 seen, 0 not sure, −1 something else was read */
  function judge(q, S, N, A, bh) {
    const T = N.filter(w => w.s > .5).map(w => nrm(w.t)).filter(Boolean), rd = w => T.some(t => has(t, w)), D = N.filter(w => isNo(w) && w.h > bh * .5), top = Math.max(0, ...D.map(w => w.h)), no = [...new Set(D.filter(w => w.h > top * .6).map(w => w.t[0]))], Z = new Set(A.filter(w => w.s > .6).map(w => size(w.t)).filter(Boolean)), sz = new Set(S.map(x => x.q.s).concat(q.s).filter(Boolean)), zs = [...Z].filter(z => sz.has(z)), C = new Set(A.filter(w => w.s > .7).map(w => (/^(\d{2,3})\s?(p|pcs|pc|pieces)?$/.exec(low(w.t)) || [])[1]).filter(Boolean)), fs = new Set(A.filter(w => w.s > .7).map(w => fit(nrm(w.t))).filter(f => FIT.test(f)));
    if (q.n !== '' && no.length === 1 && no[0] !== q.n && S.some(s => s.q.n === no[0])) return -1; if (q.s && zs.length && !zs.includes(q.s)) return -1;
    const out = s => q.n !== '' && s.n !== q.n && no.length === 1 && no[0] === q.n || q.s && s.s && s.s !== q.s && zs.length === 1 && zs[0] === q.s || q.c && s.c !== q.c && C.has(q.c) && !C.has(s.c) || q.f && s.f !== q.f && fs.has(q.f) && fs.size === 1 || q.w.some(w => !s.w.includes(w) && rd(w)) && !(s.w.some(w => !q.w.includes(w)) && s.w.every(w => q.w.includes(w) || rd(w)));
    const more = q.w.slice(1).some(rd) || q.n !== '' && no.length === 1 && no[0] === q.n || q.s && zs.includes(q.s) || q.c && C.has(q.c); return more && S.every(s => out(s.q)) ? 1 : 0;
  }
  /* ask: the products that should be there [pid]. cat: every product [{pid, name}]. ocr(x, y, w, h, k): the words of that part of the photo, k times as big, in the pixels of the photo.
     → {ok: [pid seen], other: {pid: the product that the photo shows instead}} */
  async function look(im, ask, cat, ocr, own) {
    const P = new Map(cat.map(p => [String(p.pid), p.q || (p.q = parts(p.name))])), ok = new Set(), other = {}, all = await ocr(0, 0, im.w, im.h, 1); let sm = null; const mine = new Set((own || ask).map(String));
    const B = new Map(); ask.forEach(k => { const q = P.get(String(k)); if (q && q.w[0] && q.w[0].length > 2) (B.get(q.w[0]) || B.set(q.w[0], []).get(q.w[0])).push(String(k)) });
    for (const [b, L] of B) {
      const S = cat.filter(p => p.q.w.includes(b)), hit = W => W.filter(w => w.s > .5 && has(nrm(w.t), b)); let H = hit(all); if (!H.length) { sm = sm || await ocr(0, 0, im.w, im.h, Math.min(1, 420 / Math.max(im.w, im.h))); H = hit(sm) } H.sort((x, y) => y.h - x.h); H = H.filter((w, i) => w.h > H[0].h * .45 && !H.slice(0, i).some(v => Math.abs(v.x - w.x) < 2 * v.h && Math.abs(v.y - w.y) < 2 * v.h)).slice(0, 4); const seen = [];
      for (const w of H) {
        const Z = []; let N, V = {};   /* the number stands close to the brand, mostly under it: a small part of the photo, made big, shows it best */
        for (const [rx, up, dn, t] of [[3.2, 1.5, 5, 72], [3.2, 1.5, 5, 48], [7, 7, 7, 30]]) {
          const r = Math.max(rx * w.h, (w.r - w.l) * .75), x0 = Math.max(0, w.x - r), y0 = Math.max(0, w.y - up * w.h), x1 = Math.min(im.w, w.x + r), y1 = Math.min(im.h, w.y + dn * w.h); Z.push(...await ocr(x0, y0, x1 - x0, y1 - y0, t / w.h));
          N = near(all, w, 9).concat(Z); V = {}; S.forEach(p => { V[p.pid] = judge(p.q, S.filter(s => s !== p), N, all.concat(Z), w.h) }); if (Object.values(V).some(v => v > 0)) break;
        }
        seen.push(Object.keys(V).filter(k => V[k] > 0));
      }
      const alien = seen.find(x => x.length && !x.some(k => mine.has(k))); L.forEach(k => { if (alien) other[k] = alien[0]; else if (seen.some(x => x.length === 1 && x[0] === k)) ok.add(k) });
    }
    return {ok: [...ok], other, words: all};
  }
  /* is it a photo of an invoice, not of a box? The words of the table head, prices, and the codes of our products */
  const HD = ['invoice', 'receipt', 'description', 'quantity', 'amount', 'price', 'total', 'discount', 'qty', 'unit', 'unitprice', 'subtotal', 'grandtotal', 'deliverynote', 'customer', 'vat', 'balance', 'salesman'].map(w => w.replace(/l/g, 'i'));
  function paper(W, codes) {
    const T = W.filter(w => w.s > .4).map(w => w.t), H = new Set(), K = new Set((codes || []).map(c => String(c).replace(/\D/g, '')).filter(c => c.length > 7)), K6 = new Set([...K].map(c => c.slice(-6))), C = new Set(); let M = 0;
    T.forEach(t => { const k = nrm(t).replace(/[l1]/g, 'i'); HD.forEach(h => { if (k === h || h.length > 4 && k.length < 24 && (k.includes(h) || Math.abs(k.length - h.length) < 2 && far(k, h, 1) < 2)) H.add(h) }); if (/(^|[^\d])\d{1,3}(,\d{3})*\.\d{2}(?!\d)/.test(t) && !/\d\.\d{2}\.\d/.test(t)) M++; (t.match(/\d{6,14}/g) || []).forEach(d => { if (K.has(d) || d.length === 6 && K6.has(d)) C.add(d) }) });
    return H.size > 2 || H.size > 1 && M > 2 || M > 5 || C.size > 2 && (H.size > 0 || M > 1);
  }
  return {parts, judge, look, paper, has, size, nrm};
})();
if (typeof module !== 'undefined') module.exports = BX;
