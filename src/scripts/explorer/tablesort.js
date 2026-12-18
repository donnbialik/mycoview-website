// Sortable, filterable tables in a scroll box, for Explorer lists that grow with every run or edit (jobs, audit log,
// reviewers, trees). The page keeps rendering its rows into <tbody> as before; this watches the tbody and re-applies
// the person's sort and filter after every re-render, so a refresh never loses their place.
//
// Markup:  <div class="xp-box"><table data-sort="jobs" data-sort-default="3:desc">…</table></div>
//   - every <th> becomes a sort button, unless it has data-nosort
//   - a cell's sort value is its data-v attribute, else a checkbox's state, a text box's value, or the cell's text
//   - numbers (and dates given as data-v ISO strings) sort as numbers/dates; everything else alphabetically
//   - a filter box is added above the box when the table has data-filter (its value is the placeholder)
// The chosen column and direction are remembered in this browser (localStorage), per table.
const KEY = 'xp-sort:';
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function cellValue(td) {
  if (!td) return '';
  if (td.dataset.v !== undefined) return td.dataset.v;
  const box = td.querySelector('input[type=checkbox]');
  if (box) return box.checked ? '1' : '0';
  const txt = td.querySelector('input[type=text],input:not([type])');
  if (txt) return txt.value;
  return td.textContent.trim();
}
const asNumber = v => (v !== '' && /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?%?$/i.test(v) ? parseFloat(v) : null);

export function compare(a, b) {
  const x = asNumber(a), y = asNumber(b);
  if (x !== null && y !== null) return x - y;
  if (x !== null) return -1;                 // numbers before text
  if (y !== null) return 1;
  if (a === '' && b !== '') return 1;        // blanks last
  if (b === '' && a !== '') return -1;
  return collator.compare(a, b);
}

// A placeholder row ("No jobs yet.", "Loading.") spans every column and is never sorted or filtered away.
const isPlaceholder = tr => tr.cells.length === 1 && tr.cells[0].colSpan > 1;

export function sortableTable(table) {
  if (!table || table.dataset.sortReady) return;
  table.dataset.sortReady = '1';
  const id = table.dataset.sort || table.id || '';
  const tbody = table.tBodies[0];
  const ths = [...table.tHead.rows[0].cells];
  let [col, dir] = (table.dataset.sortDefault || '0:asc').split(':');
  try { const saved = JSON.parse(localStorage.getItem(KEY + id) || 'null'); if (saved && saved.col < ths.length) ({ col, dir } = saved); } catch {}
  col = +col;

  ths.forEach((th, i) => {
    if (th.hasAttribute('data-nosort')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'xp-sort';
    b.innerHTML = th.innerHTML + '<span class="xp-sort-arrow" aria-hidden="true"></span>';
    b.title = 'Sort by this column';
    th.textContent = ''; th.appendChild(b);
    b.addEventListener('click', () => {
      dir = col === i && dir === 'asc' ? 'desc' : col === i ? 'asc' : (th.dataset.firstDir || 'asc');
      col = i;
      try { localStorage.setItem(KEY + id, JSON.stringify({ col, dir })); } catch {}
      apply();
    });
  });

  // optional filter box with a "shown" count
  let input = null, count = null;
  if (table.hasAttribute('data-filter')) {
    const bar = document.createElement('div'); bar.className = 'xp-boxbar';
    input = document.createElement('input'); input.type = 'search';
    input.placeholder = table.dataset.filter || 'Filter'; input.setAttribute('aria-label', input.placeholder);
    count = document.createElement('span'); count.className = 'small muted'; count.setAttribute('aria-live', 'polite');
    bar.append(input, count);
    const box = table.closest('.xp-box') || table;
    box.parentNode.insertBefore(bar, box);
    input.addEventListener('input', apply);
  }

  let busy = false;
  function apply() {
    busy = true;
    ths.forEach((th, i) => {
      if (th.hasAttribute('data-nosort')) return;
      th.setAttribute('aria-sort', i === col ? (dir === 'asc' ? 'ascending' : 'descending') : 'none');
      th.querySelector('.xp-sort-arrow').textContent = i === col ? (dir === 'asc' ? ' ▲' : ' ▼') : '';
    });
    const rows = [...tbody.rows];
    if (rows.length && !rows.some(isPlaceholder)) {
      const sign = dir === 'desc' ? -1 : 1;
      rows.map((tr, n) => ({ tr, n, v: cellValue(tr.cells[col]) }))
        .sort((a, b) => sign * compare(a.v, b.v) || a.n - b.n)
        .forEach(r => tbody.appendChild(r.tr));
    }
    if (input) {
      const q = input.value.trim().toLowerCase();
      let shown = 0, total = 0;
      for (const tr of tbody.rows) {
        if (isPlaceholder(tr)) { tr.hidden = false; continue; }
        total++;
        const hit = !q || tr.textContent.toLowerCase().includes(q) || [...tr.querySelectorAll('input')].some(i => (i.value || '').toLowerCase().includes(q));
        tr.hidden = !hit; if (hit) shown++;
      }
      count.textContent = total ? (q ? `${shown} of ${total} shown` : `${total} in all`) : '';
    }
    observer.takeRecords();
    busy = false;
  }
  // re-apply after the page re-renders the rows
  const observer = new MutationObserver(() => { if (!busy) apply(); });
  observer.observe(tbody, { childList: true });
  apply();
}

export function sortableTables(root = document) {
  root.querySelectorAll('table[data-sort]').forEach(sortableTable);
}
