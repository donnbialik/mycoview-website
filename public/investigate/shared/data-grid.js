/* MycoView data grid: spreadsheet-style column widths for tool result tables.
 *
 * Drag the right edge of any column heading to widen or narrow that column. Double-click the edge to fit the column
 * to its contents. With the edge focused (Tab to it), the arrow keys resize by 10 px, or 40 px with Shift, and Enter fits.
 * Widths are remembered per table in this browser. A "Reset columns" button appears once any width has been changed.
 *
 * Use (any tool):
 *   const grid = MVGrid.attach(tableEl, {
 *     id: 'provfinder.names',          // storage key; one per table
 *     min: { season: 80 },             // optional per-column minimum widths (px); default 48
 *     fit: { season: 320 },            // optional fixed "fit" widths for columns whose content scales to the column
 *     resetHost: footerButtonsEl,      // optional element to hold the Reset columns button
 *     onResize: (key, px) => {},       // optional; called while dragging (once per frame) and after a reset
 *   });
 *   // after every render that rewrites the <thead>:
 *   grid.apply();
 *   grid.width('season')               // current width in px, or null while the table is still auto-sized
 *
 * Header cells need data-k="<column key>". Sorting stays with the tool: a drag on a column edge never triggers a sort.
 * The table switches to fixed layout only once the person resizes something, so untouched tables look as they always did.
 */
(() => {
  'use strict';
  if (window.MVGrid) return;

  const STYLE = `
table.mvgrid-fixed{table-layout:fixed;min-width:0!important}
table.mvgrid-fixed>thead>tr>th,table.mvgrid-fixed>tbody>tr>td{overflow:hidden;text-overflow:ellipsis}
.mvgrid-h{position:absolute;top:0;right:0;width:9px;height:100%;cursor:col-resize;touch-action:none;z-index:3;outline:none}
.mvgrid-h::after{content:'';position:absolute;top:22%;bottom:22%;right:3px;width:2px;border-radius:2px;background:currentColor;opacity:0;transition:opacity .12s}
th:hover>.mvgrid-h::after{opacity:.28}
.mvgrid-h:hover::after,.mvgrid-h:focus-visible::after,.mvgrid-h.drag::after{opacity:.9}
.mvgrid-h:focus-visible::after{top:8%;bottom:8%}
body.mvgrid-dragging,body.mvgrid-dragging *{cursor:col-resize!important;user-select:none!important}
.mvgrid-measure{position:absolute;left:-99999px;top:0;visibility:hidden;width:max-content;white-space:nowrap}
.mvgrid-measure *{min-width:0!important}
@media (pointer:coarse){.mvgrid-h{width:16px}}
.mvgrid-wide-on{max-width:none!important}
@media (max-width:900px){.mvgrid-wide{display:none!important}}
@media print{.mvgrid-h,.mvgrid-reset{display:none!important}}`;

  function addCss() {
    if (document.getElementById('mvgrid-css')) return;
    const s = document.createElement('style'); s.id = 'mvgrid-css'; s.textContent = STYLE; document.head.appendChild(s);
  }
  const load = id => { try { return JSON.parse(localStorage.getItem('mvgrid.' + id)) || null; } catch (e) { return null; } };
  const save = (id, v) => { try { v ? localStorage.setItem('mvgrid.' + id, JSON.stringify(v)) : localStorage.removeItem('mvgrid.' + id); } catch (e) {} };

  function attach(table, opts = {}) {
    addCss();
    const id = opts.id || table.id || 'table';
    let widths = load(id);                       // {key: px} for every column, or null = auto layout
    let raf = 0; const pending = new Set();
    let resetBtn = null;

    const ths = () => [...table.querySelectorAll(':scope > thead > tr:last-child > th')];
    const keyOf = th => th.dataset.k || String(th.cellIndex);
    const minOf = k => (opts.min && opts.min[k]) || 48;

    function notify(k) {
      if (!opts.onResize) return;
      pending.add(k);
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; const ks = [...pending]; pending.clear(); ks.forEach(x => opts.onResize(x, widths ? widths[x] : null)); });
    }

    function snapshot() {                         // freeze the current auto widths so one column can change alone
      widths = {};
      ths().forEach(th => { widths[keyOf(th)] = Math.ceil(th.getBoundingClientRect().width) + 1; });
    }

    function layout() {
      let cg = table.querySelector(':scope > colgroup.mvgrid');
      if (!widths) {
        table.classList.remove('mvgrid-fixed'); table.style.width = '';
        if (cg) cg.remove();
      } else {
        const list = ths();
        list.forEach(th => { const k = keyOf(th); if (!(k in widths)) widths[k] = Math.max(minOf(k), Math.round(th.getBoundingClientRect().width) || 100); });
        if (!cg) { cg = document.createElement('colgroup'); cg.className = 'mvgrid'; table.insertBefore(cg, table.firstChild); }
        cg.innerHTML = list.map(th => `<col data-k="${keyOf(th).replace(/"/g, '')}" style="width:${widths[keyOf(th)]}px">`).join('');
        table.style.width = list.reduce((a, th) => a + widths[keyOf(th)], 0) + 'px';
        table.classList.add('mvgrid-fixed');
      }
      if (resetBtn) resetBtn.hidden = !widths;
    }

    function setWidth(k, px, live) {
      if (!widths) snapshot();
      widths[k] = Math.max(minOf(k), Math.min(1600, Math.round(px)));
      const col = table.querySelector(`:scope > colgroup.mvgrid > col[data-k="${CSS_ESC(k)}"]`);
      if (col && live) {                          // fast path while dragging
        col.style.width = widths[k] + 'px';
        table.style.width = Object.values(widths).reduce((a, b) => a + b, 0) + 'px';
      } else layout();
      if (!live) save(id, widths);
      notify(k);
    }

    function fitWidth(k, th) {
      if (opts.fit && opts.fit[k]) return opts.fit[k];
      const idx = th.cellIndex, n = ths().length;
      const m = document.createElement('div'); m.className = 'mvgrid-measure';
      (table.parentNode || document.body).appendChild(m);
      const measure = cell => {
        const cs = getComputedStyle(cell);
        m.style.font = cs.font; m.style.padding = cs.padding; m.style.letterSpacing = cs.letterSpacing;
        m.innerHTML = cell.innerHTML;
        m.querySelectorAll('.mvgrid-h').forEach(h => h.remove());
        return Math.ceil(m.getBoundingClientRect().width) + 2;
      };
      let w = measure(th) + 10;
      const rows = table.tBodies[0] ? [...table.tBodies[0].rows].slice(0, 300) : [];
      for (const r of rows) if (r.cells.length === n && r.cells[idx]) w = Math.max(w, measure(r.cells[idx]));
      m.remove();
      return Math.min(w, 520);
    }

    function startDrag(e, th, h) {
      if (e.button != null && e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      if (!widths) { snapshot(); layout(); }
      const k = keyOf(th), x0 = e.clientX, w0 = widths[k];
      let moved = false;
      h.classList.add('drag'); document.body.classList.add('mvgrid-dragging');
      try { h.setPointerCapture(e.pointerId); } catch (err) {}
      const move = ev => { const dx = ev.clientX - x0; if (Math.abs(dx) > 2) moved = true; if (moved) setWidth(k, w0 + dx, true); };
      const up = () => {
        h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
        h.classList.remove('drag'); document.body.classList.remove('mvgrid-dragging');
        if (moved) save(id, widths);
        // swallow the click that follows the drag so the column doesn't re-sort
        const stop = ev => { ev.stopPropagation(); ev.preventDefault(); };
        table.addEventListener('click', stop, { capture: true, once: true });
        setTimeout(() => table.removeEventListener('click', stop, { capture: true }), 0);
      };
      h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
    }

    function addHandles() {
      ths().forEach(th => {
        if (th.querySelector(':scope > .mvgrid-h')) return;
        if (getComputedStyle(th).position === 'static') th.style.position = 'relative';
        const h = document.createElement('span');
        h.className = 'mvgrid-h'; h.tabIndex = 0;
        h.setAttribute('role', 'separator'); h.setAttribute('aria-orientation', 'vertical');
        h.setAttribute('aria-label', `Resize column ${th.textContent.trim() || keyOf(th)}`);
        h.dataset.help = 'Drag to resize this column. Double-click to fit it to its contents.';
        h.addEventListener('pointerdown', e => startDrag(e, th, h));
        h.addEventListener('click', e => e.stopPropagation());
        h.addEventListener('dblclick', e => { e.stopPropagation(); setWidth(keyOf(th), fitWidth(keyOf(th), th)); });
        h.addEventListener('keydown', e => {
          const k = keyOf(th), cur = widths ? widths[k] : th.getBoundingClientRect().width, step = e.shiftKey ? 40 : 10;
          if (e.key === 'ArrowRight') setWidth(k, cur + step);
          else if (e.key === 'ArrowLeft') setWidth(k, cur - step);
          else if (e.key === 'Enter') setWidth(k, fitWidth(k, th));
          else return;
          e.preventDefault(); e.stopPropagation();
        });
        th.appendChild(h);
      });
    }

    function reset() {
      const ks = widths ? Object.keys(widths) : [];
      widths = null; save(id, null); layout();
      ks.forEach(notify);
    }

    if (opts.resetHost) {
      resetBtn = document.createElement('button');
      resetBtn.type = 'button'; resetBtn.className = (opts.resetClass || 'ghost sm') + ' mvgrid-reset'; resetBtn.textContent = 'Reset columns';
      resetBtn.dataset.help = 'Put every column of this table back to its automatic width.';
      resetBtn.hidden = true; resetBtn.onclick = reset;
      opts.resetHost.insertBefore(resetBtn, opts.resetHost.firstChild);
    }

    function apply() { addHandles(); layout(); }
    apply();
    return { apply, reset, width: k => (widths && widths[k]) || null, isCustom: () => !!widths };
  }

  const CSS_ESC = s => (window.CSS && window.CSS.escape) ? window.CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&');
  /* Full-width page toggle. Tools have a max page width; on a wide monitor the person can let the page fill the window.
   * MVGrid.widthToggle({ host: el, id: 'provfinder', target: 'main', className: 'ghost sm' }) adds a button to host.
   * The choice is remembered per tool in this browser. */
  function widthToggle(opts = {}) {
    addCss();
    const target = typeof opts.target === 'string' ? document.querySelector(opts.target) : (opts.target || document.querySelector('main'));
    if (!target || !opts.host) return null;
    const key = 'mvgrid.wide.' + (opts.id || 'page');
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = (opts.className || 'ghost sm') + ' mvgrid-wide';
    btn.dataset.help = 'Let the page fill your whole window, for wide monitors. Click again to go back to the normal width.';
    const set = on => {
      target.classList.toggle('mvgrid-wide-on', on);
      btn.textContent = on ? 'Normal width' : 'Full width';
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      try { on ? localStorage.setItem(key, '1') : localStorage.removeItem(key); } catch (e) {}
      window.dispatchEvent(new Event('resize'));
    };
    let on = false; try { on = localStorage.getItem(key) === '1'; } catch (e) {}
    btn.onclick = () => set(!target.classList.contains('mvgrid-wide-on'));
    opts.host.insertBefore(btn, opts.before || null);
    set(on);
    return { set, isOn: () => target.classList.contains('mvgrid-wide-on') };
  }

  window.MVGrid = { attach, widthToggle };
})();
