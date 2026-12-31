/* ☰ panel on phones and tablets, the same in every app: a short list of main menus, a tap on one opens its sub menu.
   foldMenu([{k, ic, l, items, on}]) gives the HTML: ic and items are HTML, l is plain text; {html} is a plain row.
   One sub menu is open at a time; the app you are in starts open. */
/* pages of the Shop app that are hidden for now, in the menu of every app (their data stays): take a name out of this list to show the page again.
   dlv Deliveries, exp Expiry */
const SHOP_OFF = new Set(['dlv', 'exp']);
(() => {
  const st = document.createElement('style');
  st.textContent = `.hp-nav>.hp-i{width:100%;min-height:40px}
.hp-m .fc{margin-left:auto;flex:none;color:#667085;width:15px;height:15px;transition:transform .15s}
.hp-m[aria-expanded=true]{background:#f5f7fa;font-weight:700}
.hp-m[aria-expanded=true] .fc{transform:rotate(180deg)}
.hp-sub{margin:2px 0 6px 17px;padding-left:8px;border-left:2px solid #e4e7ec}
.hp-sub .hp-i{padding:0 6px;gap:8px}
.hp-me .lo{flex:none;white-space:nowrap}
.hp-sub[hidden]{display:none}
@media(prefers-reduced-motion:reduce){.hp-m .fc{transition:none}}`;
  document.head.appendChild(st);
  const car = '<svg class="fc" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  window.foldMenu = rows => rows.map(m => m.html || (m.items ? '<button type="button" class="hp-i hp-m" data-fold="' + m.k + '" aria-expanded="' + !!m.on + '" aria-controls="hpS-' + m.k + '">' + m.ic + '<span>' + m.l + '</span>' + car + '</button>' +
    '<div class="hp-sub" id="hpS-' + m.k + '"' + (m.on ? '' : ' hidden') + '><div class="hp-grid">' + m.items + '</div></div>' : '')).join('');
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-fold]'); if (!b) return;
    const open = b.getAttribute('aria-expanded') !== 'true', p = b.closest('.hp');
    p.querySelectorAll('[data-fold]').forEach(x => { const on = x === b && open; x.setAttribute('aria-expanded', on); document.getElementById('hpS-' + x.dataset.fold).hidden = !on });
    if (open) document.getElementById('hpS-' + b.dataset.fold).scrollIntoView({block: 'nearest'});
  });
})();
