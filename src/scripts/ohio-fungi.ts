// The searchable Ohio fungi list at /neo-myco/ohio-fungi/. Data: public/neo-myco/ohio-fungi/species.json,
// built from the 2021 thesis checklist and a snapshot of Ohio ITS records on iNaturalist and GenBank.
type Row = [string, string, string, number, number, number, number, number, number, number, number, number, number, number[], string[], string, string];
type Data = { retrieved: string; ranks: Record<string, string[]>; rows: Row[] };

const RANKS = ['phylum', 'class', 'order', 'family', 'genus'] as const;
const FIRST_RANK = 4; // column of phylum in a row; the other ranks follow in order
const [NAME, THESIS, AUTHOR, GROUP] = [0, 1, 2, 3] as const;
const [INAT, GENBANK, FLAGS, TAXON, INAT_EX, GB_EX, NOTE, QUOTE] = [9, 10, 11, 12, 13, 14, 15, 16] as const;
const GROUPS = ['Listed, barcoded', 'Listed, no barcode', 'Barcoded, not listed', 'Possible match', 'Excluded in thesis'];
const PAGE = 100;

const root = document.querySelector<HTMLElement>('[data-ohio-fungi]')!;
const $ = <T extends HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
const search = $<HTMLInputElement>('of-search');
const sortBy = $<HTMLSelectElement>('of-sort');
const lichens = $<HTMLSelectElement>('of-lichens');
const ohio = $<HTMLInputElement>('of-ohio');
const body = $<HTMLTableSectionElement>('of-rows');
const status = $('of-status');
const more = $<HTMLButtonElement>('of-more');
const selects = RANKS.map((r) => $<HTMLSelectElement>(`of-${r}`));
const groupInputs = [...root.querySelectorAll<HTMLInputElement>('input[name="of-group"]')];

let data: Data;
let haystack: string[] = [];
let found: Row[] = [];
let shown = PAGE;

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const rank = (r: Row, i: number) => data.ranks[RANKS[i]][r[FIRST_RANK + i] as number] ?? '';
const byText = (a: string, b: string) => (a === b ? 0 : !a ? 1 : !b ? -1 : a < b ? -1 : 1); // blanks last
const inGroup = (r: Row, g: string) =>
  g === 'all' ? r[GROUP] !== 4 : g === 'listed' ? r[GROUP] < 2 : r[GROUP] === Number(g);
const group = () => groupInputs.find((i) => i.checked)?.value ?? 'all';

function el(tag: string, text = '', cls = '') {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function link(href: string, text: string, label: string) {
  const a = el('a', text) as HTMLAnchorElement;
  a.href = href;
  a.setAttribute('aria-label', label);
  return a;
}

/** Rows matching everything except the group choice, so each group can show its own count. */
function matches() {
  const words = plain(search.value).split(/\s+/).filter(Boolean);
  const chosen = selects.map((s) => s.value);
  return data.rows.filter((r, i) =>
    words.every((w) => haystack[i].includes(w)) &&
    chosen.every((v, k) => !v || rank(r, k) === v) &&
    (!ohio.checked || (r[FLAGS] & 2) !== 0) &&
    (lichens.value === 'all' || ((r[FLAGS] & 1) !== 0) === (lichens.value === 'only')));
}

/** Each rank menu offers only what exists under the ranks chosen above it. */
function fillRanks() {
  selects.forEach((select, k) => {
    const keep = select.value;
    const values = new Set<string>();
    for (const r of data.rows) if (selects.slice(0, k).every((s, j) => !s.value || rank(r, j) === s.value)) values.add(rank(r, k));
    values.delete('');
    const any = el('option', 'Any') as HTMLOptionElement;
    any.value = '';
    select.replaceChildren(any, ...[...values].sort().map((v) => el('option', v)));
    select.value = values.has(keep) ? keep : '';
  });
}

function sortRows(rows: Row[]) {
  const key = sortBy.value;
  const k = RANKS.indexOf(key as (typeof RANKS)[number]);
  if (k >= 0) {
    return rows.sort((a, b) => {
      for (let j = k; j < RANKS.length; j++) { const d = byText(rank(a, j), rank(b, j)); if (d) return d; }
      return byText(a[NAME], b[NAME]);
    });
  }
  if (key === 'inat') return rows.sort((a, b) => b[INAT] - a[INAT] || byText(a[NAME], b[NAME]));
  if (key === 'genbank') return rows.sort((a, b) => b[GENBANK] - a[GENBANK] || byText(a[NAME], b[NAME]));
  return rows.sort((a, b) => byText(a[NAME], b[NAME]));
}

function count(n: number, href: string, label: string) {
  const td = el('td', '', 'of-num');
  td.append(n ? link(href, String(n), label) : el('span', '0', 'of-zero'));
  return td;
}

function rowFor(r: Row) {
  const tr = el('tr');
  const name = el('th');
  name.setAttribute('scope', 'row');
  const sci = el('i', r[NAME]);
  if (r[TAXON]) { const a = link(`https://www.inaturalist.org/taxa/${r[TAXON]}`, '', `${r[NAME]} on iNaturalist`); a.append(sci); name.append(a); } else name.append(sci);
  if (r[THESIS]) { const s = el('small', 'In the thesis as '); s.append(el('i', r[THESIS])); name.append(s); }
  if (r[NOTE]) name.append(el('small', r[NOTE]));
  const tags = [r[FLAGS] & 1 ? 'Lichen' : '', r[FLAGS] & 2 ? 'Described from Ohio' : ''].filter(Boolean).join(' · ');
  if (tags) name.append(el('small', tags));
  if (r[QUOTE]) {
    const d = el('details');
    const cite = el('footer', '— Django Grootmyers, 2021 thesis');
    const q = el('blockquote', r[QUOTE]);
    q.append(cite);
    d.append(el('summary', 'Thesis note'), q);
    name.append(d);
  }
  const g = el('td');
  g.append(el('span', GROUPS[r[GROUP]], `of-tag of-g${r[GROUP]}`));
  tr.append(name, g,
    count(r[INAT], `https://www.inaturalist.org/observations?place_id=any&verifiable=any&id=${r[INAT_EX].join(',')}`, `${r[INAT]} iNaturalist records of ${r[NAME]}; open examples`),
    count(r[GENBANK], `https://www.ncbi.nlm.nih.gov/nuccore/${r[GB_EX].join(',')}`, `${r[GENBANK]} GenBank sequences of ${r[NAME]}; open examples`));
  for (let k = 0; k < 4; k++) tr.append(el('td', rank(r, k) || '—'));
  return tr;
}

function draw() {
  const k = RANKS.indexOf(sortBy.value as (typeof RANKS)[number]);
  const totals = new Map<string, number>();
  if (k >= 0) for (const r of found) totals.set(rank(r, k), (totals.get(rank(r, k)) ?? 0) + 1);
  const out: HTMLElement[] = [];
  let last: string | null = null;
  for (const r of found.slice(0, shown)) {
    if (k >= 0 && rank(r, k) !== last) {
      last = rank(r, k);
      const tr = el('tr', '', 'of-break');
      const th = el('th', `${last || `No ${RANKS[k]} given`} (${totals.get(last)!.toLocaleString('en-US')})`) as HTMLTableCellElement;
      th.colSpan = 8;
      th.scope = 'rowgroup';
      tr.append(th);
      out.push(tr);
    }
    out.push(rowFor(r));
  }
  body.replaceChildren(...out);
  const n = Math.min(shown, found.length);
  status.textContent = found.length
    ? `${found.length.toLocaleString('en-US')} ${found.length === 1 ? 'name' : 'names'}${n < found.length ? `, showing the first ${n.toLocaleString('en-US')}` : ''}`
    : 'Nothing matches. Try fewer letters, or clear a filter.';
  more.hidden = n >= found.length;
  root.querySelectorAll<HTMLElement>('th[data-sort]').forEach((th) => {
    const on = th.dataset.sort === sortBy.value;
    if (on) th.setAttribute('aria-sort', ['inat', 'genbank'].includes(sortBy.value) ? 'descending' : 'ascending');
    else th.removeAttribute('aria-sort');
  });
}

function update() {
  const all = matches();
  for (const i of groupInputs) i.parentElement!.querySelector('b')!.textContent = all.filter((r) => inGroup(r, i.value)).length.toLocaleString('en-US');
  const g = group();
  found = sortRows(all.filter((r) => inGroup(r, g)));
  shown = PAGE;
  draw();
  save();
}

/** Keeps the current view in the address, so a filtered list can be bookmarked or shared. */
function save() {
  const p = new URLSearchParams();
  if (search.value.trim()) p.set('q', search.value.trim());
  if (group() !== 'all') p.set('group', group());
  if (sortBy.value !== 'name') p.set('sort', sortBy.value);
  if (lichens.value !== 'all') p.set('lichens', lichens.value);
  if (ohio.checked) p.set('ohio', '1');
  selects.forEach((s, k) => { if (s.value) p.set(RANKS[k], s.value); });
  try { history.replaceState(null, '', p.size ? `?${p}` : location.pathname); } catch { /* the address is a convenience */ }
}
function restore() {
  const p = new URLSearchParams(location.search);
  const pick = (s: HTMLSelectElement, v: string | null) => { if (v && [...s.options].some((o) => o.value === v)) s.value = v; };
  search.value = p.get('q') ?? '';
  for (const i of groupInputs) if (i.value === p.get('group')) i.checked = true;
  pick(sortBy, p.get('sort'));
  pick(lichens, p.get('lichens'));
  ohio.checked = p.get('ohio') === '1';
  fillRanks();
  selects.forEach((s, k) => { pick(s, p.get(RANKS[k])); fillRanks(); });
}

function download() {
  const cell = (v: unknown) => `"${String(v).replace(/"/g, '""')}"`;
  const head = ['current_name', 'thesis_name', 'thesis_author', 'group', 'inat_its_records', 'genbank_ohio_its', ...RANKS, 'lichen', 'described_from_ohio', 'thesis_note', 'source'];
  const lines = found.map((r) => [r[NAME], r[GROUP] === 2 || r[GROUP] === 3 ? '' : r[THESIS] || r[NAME], r[AUTHOR], GROUPS[r[GROUP]], r[INAT], r[GENBANK],
    ...RANKS.map((_, k) => rank(r, k)), r[FLAGS] & 1 ? 'yes' : '', r[FLAGS] & 2 ? 'yes' : '', r[QUOTE],
    r[GROUP] === 2 || r[GROUP] === 3 ? `iNaturalist / GenBank, ${data.retrieved}` : 'Grootmyers 2021'].map(cell).join(','));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + [head.join(','), ...lines].join('\n')], { type: 'text/csv' }));
  a.download = 'ohio-fungi.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function start() {
  try {
    const res = await fetch(root.dataset.src!);
    if (!res.ok) throw new Error(String(res.status));
    data = await res.json();
  } catch {
    status.textContent = 'The list could not load. Please refresh the page to try again.';
    return;
  }
  haystack = data.rows.map((r) => plain([r[NAME], r[THESIS], ...RANKS.map((_, k) => rank(r, k))].join(' ')));
  restore();
  let timer = 0;
  search.addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(update, 120); });
  selects.forEach((s) => s.addEventListener('change', () => { fillRanks(); update(); }));
  [sortBy, lichens, ohio, ...groupInputs].forEach((c) => c.addEventListener('change', update));
  root.querySelectorAll<HTMLElement>('th[data-sort] button').forEach((b) => b.addEventListener('click', () => { sortBy.value = b.parentElement!.dataset.sort!; update(); }));
  more.addEventListener('click', () => {
    const from = body.querySelectorAll('tr:not(.of-break)').length;
    shown += PAGE;
    draw();
    const next = body.querySelectorAll<HTMLElement>('tr:not(.of-break)')[from];
    next?.setAttribute('tabindex', '-1');
    next?.focus({ preventScroll: true });
  });
  $('of-clear').addEventListener('click', () => {
    search.value = ''; sortBy.value = 'name'; lichens.value = 'all'; ohio.checked = false;
    groupInputs[0].checked = true;
    selects.forEach((s) => { s.value = ''; });
    fillRanks(); update(); search.focus();
  });
  $('of-download').addEventListener('click', download);
  root.classList.add('is-ready');
  update();
}
start();

export {};
