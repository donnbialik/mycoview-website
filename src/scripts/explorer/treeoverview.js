// "Whole tree" window of the reviewer tree viewer (/explorer/tree/), and the clade card that opens from it.
//
// The window floats over the page: drag it by its title bar, resize it from its lower right corner, scroll through
// the tree inside it. Every row shows the tip's review colour, name and where the specimen was collected, so the
// tree can be read without clicking; hovering a row gives its details. Clicking a tip (or a triangle) opens a card for
// the clade that tip belongs to: a small drawing of it and what it holds (names, evidence, where and when the
// specimens were collected, support, how different its sequences are, papers), with buttons to climb to bigger clades.
//
// Only the rows in view are drawn, so trees of thousands of tips scroll smoothly. Nothing here is sent to the server;
// the window's size and position are kept in this browser.
import { esc } from './common.js';

const isLeaf = d => !(d.children && d.children.length);
const idOf = d => (d.data && (d.data.__original_name || d.data.name)) || d.name;
const blen = d => { const v = parseFloat(d.data && d.data.attribute); return Number.isFinite(v) ? v : 0; };
const leavesOf = d => { const out = []; const walk = n => { if (isLeaf(n)) out.push(n); else n.children.forEach(walk); }; walk(d); return out; };
const fmtN = n => Number(n).toLocaleString('en-US');

// ------------------------------------------------------------------ where specimens come from
// Broad regions for colouring the "collected in" column. Countries as GenBank spells them (exporter: origin.py).
export const REGIONS = {
  'North America': { color: '#3b6fb6', countries: ['USA', 'Canada'] },
  'Mexico, Central America & Caribbean': { color: '#2f8f83', countries: ['Mexico', 'Guatemala', 'Belize', 'Honduras', 'El Salvador', 'Nicaragua', 'Costa Rica', 'Panama', 'Cuba', 'Jamaica', 'Haiti', 'Dominican Republic', 'Puerto Rico', 'Martinique', 'Guadeloupe', 'Trinidad and Tobago', 'Bahamas', 'British Virgin Islands', 'Barbados'] },
  'South America': { color: '#c08a2e', countries: ['Argentina', 'Bolivia', 'Brazil', 'Chile', 'Colombia', 'Ecuador', 'French Guiana', 'Guyana', 'Paraguay', 'Peru', 'Suriname', 'Uruguay', 'Venezuela'] },
  Europe: { color: '#7a5aa6', countries: ['Austria', 'Belgium', 'Bulgaria', 'Croatia', 'Czech Republic', 'Denmark', 'Estonia', 'Finland', 'France', 'Germany', 'Greece', 'Hungary', 'Iceland', 'Ireland', 'Italy', 'Latvia', 'Lithuania', 'Luxembourg', 'Malta', 'Montenegro', 'Netherlands', 'Norway', 'Poland', 'Portugal', 'Romania', 'Russia', 'Serbia', 'Slovakia', 'Slovenia', 'Spain', 'Sweden', 'Switzerland', 'Ukraine', 'United Kingdom', 'Belarus', 'Bosnia and Herzegovina', 'North Macedonia', 'Albania', 'Moldova'] },
  Africa: { color: '#a8503c', countries: ['Algeria', 'Benin', 'Burkina Faso', 'Burundi', 'Cameroon', 'Democratic Republic of the Congo', 'Republic of the Congo', 'Egypt', 'Ethiopia', 'Gabon', 'Ghana', 'Guinea', 'Ivory Coast', "Cote d'Ivoire", 'Kenya', 'Madagascar', 'Malawi', 'Morocco', 'Mozambique', 'Namibia', 'Nigeria', 'Rwanda', 'Sao Tome and Principe', 'Senegal', 'South Africa', 'Tanzania', 'Togo', 'Tunisia', 'Uganda', 'Zambia', 'Zimbabwe', 'Reunion'] },
  Asia: { color: '#b8536b', countries: ['Armenia', 'Azerbaijan', 'Bangladesh', 'Bhutan', 'Cambodia', 'China', 'Georgia', 'India', 'Indonesia', 'Iran', 'Iraq', 'Israel', 'Japan', 'Jordan', 'Kazakhstan', 'Kyrgyzstan', 'Laos', 'Lebanon', 'Malaysia', 'Mongolia', 'Myanmar', 'Nepal', 'North Korea', 'Pakistan', 'Philippines', 'Saudi Arabia', 'Singapore', 'South Korea', 'Sri Lanka', 'Syria', 'Taiwan', 'Tajikistan', 'Thailand', 'Timor-Leste', 'Turkey', 'Uzbekistan', 'Viet Nam', 'Afghanistan', 'Brunei', 'Oman', 'Yemen'] },
  'Australia & Pacific': { color: '#4a8b4a', countries: ['Australia', 'New Zealand', 'Papua New Guinea', 'New Caledonia', 'Fiji', 'Vanuatu', 'French Polynesia', 'Micronesia', 'Samoa', 'Solomon Islands', 'Hawaii'] },
};
const REGION_OF = new Map(Object.entries(REGIONS).flatMap(([r, v]) => v.countries.map(c => [c, r])));
export const regionOf = country => REGION_OF.get(country) || (country ? 'Elsewhere' : '');
export const regionColor = country => (REGIONS[regionOf(country)] || {}).color || (country ? '#777' : '#ccc');
const SHORT = { 'United Kingdom': 'UK', 'Democratic Republic of the Congo': 'DR Congo', 'Sao Tome and Principe': 'São Tomé', 'British Virgin Islands': 'BVI' };
export const originText = t => {
  if (!t || !t.country) return '';
  const c = SHORT[t.country] || t.country;
  return [c, t.region, t.year].filter(Boolean).join(' · ');
};

// ------------------------------------------------------------------ floating windows
const GEOM_KEY = id => `tv-win:${id}`;
// Make el (position: fixed) draggable by its handle and remember its size and place. CSS gives it resize: both.
export function floating(el, handle, defaults) {
  let g = null; try { g = JSON.parse(localStorage.getItem(GEOM_KEY(el.id)) || 'null'); } catch { /* private mode */ }
  const vw = window.innerWidth, vh = window.innerHeight;
  const d = defaults();
  g = g && g.w > 200 && g.h > 150 ? g : d;
  g.w = Math.min(g.w, vw - 16); g.h = Math.min(g.h, vh - 16);
  g.x = Math.max(8, Math.min(g.x, vw - g.w - 8)); g.y = Math.max(8, Math.min(g.y, vh - g.h - 8));
  Object.assign(el.style, { left: g.x + 'px', top: g.y + 'px', width: g.w + 'px', height: g.h + 'px' });
  const save = () => { const r = el.getBoundingClientRect(); try { localStorage.setItem(GEOM_KEY(el.id), JSON.stringify({ x: r.left, y: r.top, w: r.width, h: r.height })); } catch { /* ignore */ } };
  if (!handle.dataset.drag) {
    handle.dataset.drag = '1';
    handle.addEventListener('pointerdown', ev => {
      if (ev.target.closest('button, input, select, label, a')) return;
      ev.preventDefault();
      const r = el.getBoundingClientRect(), dx = ev.clientX - r.left, dy = ev.clientY - r.top;
      const move = e => { el.style.left = Math.max(-r.width + 80, Math.min(window.innerWidth - 80, e.clientX - dx)) + 'px'; el.style.top = Math.max(0, Math.min(window.innerHeight - 40, e.clientY - dy)) + 'px'; };
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); save(); };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    });
    new ResizeObserver(() => { if (!el.hidden) save(); }).observe(el);
  }
}
// Above the site header (z-index 1200) and the shortcut bar (1100), which otherwise cover the window's title bar.
export const front = el => { document.querySelectorAll('.tv-win').forEach(w => { w.style.zIndex = 1300; }); el.style.zIndex = 1301; };

// ------------------------------------------------------------------ the whole-tree window
let O = null;          // state of the open window
const ROW_STEPS = [2, 3, 4, 6, 8, 10, 12, 14, 16, 18, 22];

export function openOverview(ctx) {
  const win = document.getElementById('ovl');
  win.hidden = false; front(win);
  floating(win, win.querySelector('.tv-ovl-head'), () => ({ x: 24, y: 24, w: Math.min(1100, window.innerWidth - 48), h: window.innerHeight - 48 }));
  const top = ctx.from; if (!top) return 0;
  // Rows: one per tip, or one per folded group.
  const rows = [], rowOf = new Map();
  const walk = n => {
    if (isLeaf(n) || (ctx.grouped && n.collapsed)) { const r = { n, ids: leavesOf(n).map(idOf), i: rows.length }; rows.push(r); rowOf.set(n, r); return; }
    n.children.forEach(walk);
  };
  walk(top);
  const dist = new Map(); const dw = (n, a) => { dist.set(n, a); (n.children || []).forEach(k => dw(k, a + blen(k))); }; dw(top, 0);
  const depthOf = n => { const ls = leavesOf(n); return ls.reduce((s, t) => s + dist.get(t) - dist.get(n), 0) / ls.length; };
  const nodes = []; const all = n => { if (rowOf.has(n)) return; nodes.push(n); n.children.forEach(all); }; all(top);
  const prev = O && O.top === top && O.rows.length === rows.length ? O : null;
  O = { ctx, top, rows, rowOf, dist, depthOf, nodes, rowH: prev ? prev.rowH : null, hover: -1, sel: prev ? prev.sel : null };
  const sc = document.getElementById('ovlScroll');
  if (!O.rowH) O.rowH = 14;
  layout(); draw();
  if (!sc.dataset.wired) wireOverview(sc);
  return rows.length;
}

function layout() {
  const sc = document.getElementById('ovlScroll'), sp = document.getElementById('ovlSpace');
  const W = sc.clientWidth;
  sp.style.height = Math.ceil(O.rows.length * O.rowH + 16) + 'px';
  const maxD = Math.max(...O.rows.map(r => O.dist.get(r.n) + (r.ids.length > 1 ? O.depthOf(r.n) : 0))) || 1;
  // Columns: branches | name | where collected. The name column shrinks on narrow windows.
  // Branches take what the names and places (about 420px) leave, but at least a third of the window.
  O.treeW = Math.max(W / 3, W - 440);
  O.sx = O.treeW / maxD;
  O.pad = 8;
  O.X = n => O.pad + O.dist.get(n) * O.sx;
  const yMap = new Map();
  const Y = n => { if (yMap.has(n)) return yMap.get(n); let y; if (O.rowOf.has(n)) y = O.pad + (O.rowOf.get(n).i + 0.5) * O.rowH; else { const ys = n.children.map(Y); y = (ys[0] + ys[ys.length - 1]) / 2; } yMap.set(n, y); return y; };
  Y(O.top); O.Y = Y;
  O.span = new Map(); for (const n of O.nodes) { const ys = n.children.map(Y); O.span.set(n, [ys[0], ys[ys.length - 1]]); }
  const note = document.getElementById('ovlNote');
  const red = O.rows.reduce((s, r) => s + r.ids.filter(id => O.ctx.review[id]).length, 0);
  const placed = O.rows.reduce((s, r) => s + r.ids.filter(id => O.ctx.tips[id] && O.ctx.tips[id].country).length, 0);
  const total = O.rows.reduce((s, r) => s + r.ids.length, 0);
  note.textContent = `${fmtN(total)} tips${O.ctx.grouped ? ` in ${fmtN(O.rows.length)} rows (same-name groups folded)` : ''} · ${fmtN(red)} need review · ${fmtN(placed)} with a place of collection · outgroup left out`;
  document.getElementById('ovlRow').textContent = O.rowH >= 6 ? `${O.rowH}px rows` : 'all on screen';
}

function draw() {
  if (!O) return;
  const sc = document.getElementById('ovlScroll'), cv = document.getElementById('ovlCanvas');
  const W = sc.clientWidth, H = sc.clientHeight, dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = W + 'px'; cv.style.height = H + 'px'; cv.style.marginBottom = -H + 'px'; }
  const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  const y0 = sc.scrollTop, y1 = y0 + H; c.translate(0, -y0);
  const { rows, rowH, ctx } = O;
  const first = Math.max(0, Math.floor((y0 - O.pad) / rowH) - 1), last = Math.min(rows.length - 1, Math.ceil((y1 - O.pad) / rowH) + 1);
  // Colour zones behind everything.
  for (const z of ctx.zones || []) {
    const set = new Set(z.ids); let a = -1, b = -1;
    for (const r of rows) if (r.ids.some(id => set.has(id))) { if (a < 0) a = r.i; b = r.i; }
    if (a < 0) continue;
    const top = O.pad + a * rowH, bot = O.pad + (b + 1) * rowH; if (bot < y0 || top > y1) continue;
    const node = mrcaOf(rows.slice(a, b + 1).map(r => r.n));
    const x0 = node ? O.X(node) - 4 : O.pad;
    c.fillStyle = z.color + '26'; c.fillRect(x0, top, W - x0, bot - top);
    c.fillStyle = z.color; c.fillRect(W - 4, top, 4, bot - top);
    c.save(); c.font = '600 12px system-ui, sans-serif'; c.textBaseline = 'top'; c.textAlign = 'right';
    c.fillText(z.label || '', W - 8, Math.max(top + 3, y0 + 3)); c.restore();
  }
  // Selected clade (the open clade card) and the row under the pointer.
  if (O.sel) { const ys = leafRows(O.sel); if (ys) { c.fillStyle = '#fff2c4'; c.fillRect(O.X(O.sel) - 3, O.pad + ys[0] * rowH, W, (ys[1] - ys[0] + 1) * rowH); } }
  if (O.hover >= first && O.hover <= last) { c.fillStyle = '#eef3ff'; c.fillRect(0, O.pad + O.hover * rowH, W, rowH); }
  // Branches (only those that cross the view).
  c.strokeStyle = '#666'; c.lineWidth = rowH < 3 ? 0.6 : 1; c.beginPath();
  for (const n of O.nodes) {
    const [a, b] = O.span.get(n); if (b < y0 - 2 || a > y1 + 2) continue;
    const x = O.X(n); c.moveTo(x, a); c.lineTo(x, b);
    for (const k of n.children) { const y = O.Y(k); if (y < y0 - rowH || y > y1 + rowH) continue; c.moveTo(x, y); c.lineTo(O.X(k), y); }
  }
  c.stroke();
  // Support on branching points when rows are tall enough to read it: weak values in orange.
  if (rowH >= 11 && ctx.supportOf) {
    c.font = '9px system-ui, sans-serif'; c.textAlign = 'right'; c.textBaseline = 'bottom';
    for (const n of O.nodes) {
      const y = O.Y(n); if (y < y0 || y > y1 || n === O.top) continue;
      const s = ctx.supportOf(n); if (!s) continue;
      c.fillStyle = (s.ufboot < 95 || s.alrt < 80) ? '#c46a00' : '#444';
      c.fillText(`${trim(s.alrt)}/${trim(s.ufboot)}`, O.X(n) - 2, y - 1);
    }
  }
  // Rows: triangle or tick, name, where collected.
  const fs = Math.min(12.5, rowH * 0.86);
  for (let i = first; i <= last; i++) {
    const r = rows[i], x = O.X(r.n), y = O.Y(r.n);
    let tx = x + 8;
    if (r.ids.length > 1) {
      const w = Math.max(6, O.depthOf(r.n) * O.sx), h = Math.max(2, rowH * 0.9);
      c.fillStyle = r.ids.some(id => ctx.colorOf(id) === 'review') ? '#d6272899' : '#8889';
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + w, y - h / 2); c.lineTo(x + w, y + h / 2); c.closePath(); c.fill();
      tx = x + w + 3;
    } else {
      const col = ctx.colors[ctx.colorOf(r.ids[0])] || '#333';
      c.fillStyle = col; c.fillRect(x + 1, y - Math.max(0.5, rowH * 0.35), 5, Math.max(1, rowH * 0.7));
    }
    if (fs >= 6.5) {
      const t = ctx.tips[r.ids[0]] || {};
      const red = r.ids.filter(id => ctx.review[id]).length;
      c.textAlign = 'left'; c.textBaseline = 'middle';
      c.font = `italic ${fs}px system-ui, sans-serif`;
      c.fillStyle = r.ids.length === 1 ? (ctx.colors[ctx.colorOf(r.ids[0])] || '#222') : (red ? '#b71c1c' : '#222');
      const label = r.ids.length > 1 ? `${groupName(r.ids, ctx.tips)} ×${r.ids.length}${red ? ` · ${red} red` : ''}` : (t.name || r.ids[0]);
      const maxW = W - 8 - tx;
      const name = fit(c, label, maxW * 0.6);
      c.fillText(name, tx, y);
      let ex = tx + c.measureText(name).width;
      if (r.ids.length === 1) {
        c.font = `${fs * 0.9}px system-ui, sans-serif`; c.fillStyle = '#777';
        const a = fit(c, ' ' + ctx.acc(r.ids[0]), W - 8 - ex); c.fillText(a, ex, y); ex += c.measureText(a).width;
      }
      // Where it was collected, right after the name: a square in the colour of the part of the world, then the place.
      const o = r.ids.length > 1 ? groupOrigin(r.ids, ctx.tips) : { country: t.country, text: originText(t) };
      if (o.country && W - ex > 40) {
        c.fillStyle = regionColor(o.country); c.fillRect(ex + 8, y - fs * 0.33, fs * 0.66, fs * 0.66);
        c.font = `${fs * 0.88}px system-ui, sans-serif`; c.fillStyle = '#555';
        c.fillText(fit(c, o.text, W - 8 - ex - 12 - fs), ex + 12 + fs * 0.66, y);
      }
    } else {
      const t = ctx.tips[r.ids[0]] || {};
      if (t.country) { c.fillStyle = regionColor(t.country); c.fillRect(tx + 1, y - Math.max(0.5, rowH * 0.35), 5, Math.max(1, rowH * 0.7)); }
    }
  }
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
}
const trim = v => (Math.round(v * 10) / 10).toString();
function fit(c, text, w) {
  if (w <= 10) return '';
  if (c.measureText(text).width <= w) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (c.measureText(text.slice(0, m) + '…').width <= w) lo = m; else hi = m - 1; }
  return lo ? text.slice(0, lo) + '…' : '';
}
function groupName(ids, tips) {
  const c = {}; ids.forEach(id => { const n = (tips[id] || {}).name; if (n) c[n] = (c[n] || 0) + 1; });
  return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || '?';
}
function groupOrigin(ids, tips) {
  const c = {}; let n = 0;
  ids.forEach(id => { const k = (tips[id] || {}).country; if (k) { c[k] = (c[k] || 0) + 1; n++; } });
  const list = Object.entries(c).sort((a, b) => b[1] - a[1]);
  if (!list.length) return { country: '', text: '' };
  return { country: list[0][0], text: list.slice(0, 3).map(([k, v]) => `${SHORT[k] || k} ${v}`).join(', ') + (list.length > 3 ? ` +${list.length - 3} more` : '') };
}
function mrcaOf(ns) {
  if (!ns.length) return null;
  const path = n => { const p = []; for (let x = n; x; x = x.parent) p.push(x); return p; };
  let common = path(ns[0]);
  for (const n of ns.slice(1)) { const s = new Set(path(n)); common = common.filter(x => s.has(x)); }
  return common[0] || null;
}
function leafRows(node) {
  let a = -1, b = -1; const walk = n => { const r = O.rowOf.get(n); if (r) { if (a < 0 || r.i < a) a = r.i; if (r.i > b) b = r.i; return; } (n.children || []).forEach(walk); };
  walk(node); return a < 0 ? null : [a, b];
}
const rowAt = ev => { const sc = document.getElementById('ovlScroll'); const b = sc.getBoundingClientRect(); const i = Math.floor((ev.clientY - b.top + sc.scrollTop - O.pad) / O.rowH); return i >= 0 && i < O.rows.length ? i : -1; };

function wireOverview(sc) {
  sc.dataset.wired = '1';
  let raf = 0; const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
  sc.addEventListener('scroll', redraw);
  new ResizeObserver(() => { if (O && !document.getElementById('ovl').hidden) { layout(); draw(); } }).observe(sc);
  const tip = document.getElementById('ovlTip');
  sc.addEventListener('mousemove', ev => {
    if (!O) return;
    const i = rowAt(ev); if (i !== O.hover) { O.hover = i; redraw(); }
    if (i < 0) { tip.hidden = true; return; }
    tip.innerHTML = rowHtml(O.rows[i]); tip.hidden = false;
    const r = sc.getBoundingClientRect();
    const x = Math.min(ev.clientX - r.left + 16, r.width - tip.offsetWidth - 8), y = ev.clientY - r.top + 18;
    tip.style.left = Math.max(4, x) + 'px'; tip.style.top = sc.scrollTop + (y + tip.offsetHeight > r.height ? y - tip.offsetHeight - 30 : y) + 'px';
  });
  sc.addEventListener('mouseleave', () => { tip.hidden = true; if (O) { O.hover = -1; redraw(); } });
  sc.addEventListener('click', ev => {
    if (!O) return; const i = rowAt(ev); if (i < 0) return;
    const r = O.rows[i];
    // The clade a tip belongs to: the smallest one holding at least 5 tips, so the card has something to compare
    // (the small circles in its drawing open smaller clades, and "Bigger clade" climbs).
    let n = r.ids.length > 1 ? r.n : (r.n.parent || r.n);
    while (n.parent && n !== O.top && leavesOf(n).length < 5) n = n.parent;
    openClade(n, r.ids.length === 1 ? r.ids[0] : null);
  });
  sc.addEventListener('dblclick', ev => { if (!O) return; const i = rowAt(ev); if (i >= 0) { O.ctx.onGoTip(O.rows[i].ids[0]); } });
  const zoom = k => {
    if (!O) return;
    const fitH = Math.max(0.5, (sc.clientHeight - 20) / O.rows.length);
    const steps = [fitH, ...ROW_STEPS.filter(s => s > fitH + 0.5)];
    const cur = steps.findIndex(s => s >= O.rowH - 0.01);
    const midRow = (sc.scrollTop + sc.clientHeight / 2 - O.pad) / O.rowH;
    O.rowH = k === 'fit' ? fitH : steps[Math.max(0, Math.min(steps.length - 1, (cur < 0 ? steps.length - 1 : cur) + k))];
    layout(); sc.scrollTop = Math.max(0, midRow * O.rowH + O.pad - sc.clientHeight / 2); draw();
  };
  document.getElementById('ovlLess').addEventListener('click', () => zoom(-1));
  document.getElementById('ovlMore').addEventListener('click', () => zoom(1));
  document.getElementById('ovlFit').addEventListener('click', () => zoom('fit'));
  document.getElementById('ovl').addEventListener('pointerdown', () => front(document.getElementById('ovl')));
}

function rowHtml(r) {
  const { tips, review, acc, provShort } = O.ctx;
  if (r.ids.length > 1) {
    const g = groupOrigin(r.ids, tips);
    const red = r.ids.filter(id => review[id]).length;
    return `<strong><em>${esc(groupName(r.ids, tips))}</em> ×${r.ids.length}</strong> (folded triangle)<br>${red ? `<span class="tv-red">${red} need review</span><br>` : ''}${g.text ? `Collected in: ${esc(g.text)}` : 'No place of collection recorded'}<br><span class="muted">Click for this clade · double-click to go to it in the tree</span>`;
  }
  const id = r.ids[0], t = tips[id] || {};
  return `<strong><em>${esc(t.name || id)}</em></strong> ${esc(acc(id))}<br>${esc(provShort[t.provenance] || t.provenance || '')}${review[id] ? ' · <span class="tv-red">needs review</span>' : ''}${t.copies ? ` · +${t.copies} identical` : ''}${t.specimen ? `<br>voucher ${esc(t.specimen)}` : ''}<br>${t.country ? `Collected in ${esc([t.country, t.region].filter(Boolean).join(', '))}${t.year ? ` in ${esc(t.year)}` : ''}` : 'No place of collection recorded'}<br><span class="muted">Click for the clade around it · double-click to go to it in the tree</span>`;
}

// ------------------------------------------------------------------ the clade card
let C = null;          // { node, from (tip id), history }
export function closeOverlays() { ['ovl', 'cladeCard', 'guideWin'].forEach(id => { const e = document.getElementById(id); if (e) e.hidden = true; }); if (O) { O.sel = null; } }

function openClade(node, fromTip, keepHistory = false) {
  const card = document.getElementById('cladeCard');
  if (!keepHistory) C = { node, fromTip, history: [] };
  else C.node = node;
  O.sel = node; draw();
  card.hidden = false; front(card);
  floating(card, card.querySelector('.tv-ovl-head'), () => ({ x: Math.max(24, window.innerWidth - 760), y: 60, w: Math.min(720, window.innerWidth - 48), h: Math.min(820, window.innerHeight - 90) }));
  renderClade();
}

function renderClade() {
  const { node } = C, ctx = O.ctx, { tips, review } = ctx;
  const leaves = leavesOf(node), ids = leaves.map(idOf);
  const names = count(ids.map(id => (tips[id] || {}).name || '?'));
  const top = names[0] ? names[0][0] : '?';
  document.getElementById('cladeTitle').innerHTML = `Clade: <em>${esc(top)}</em>${names.length > 1 ? ` and ${names.length - 1} other name${names.length > 2 ? 's' : ''}` : ''} · ${fmtN(ids.length)} tips`;
  document.getElementById('cladeUp').disabled = !node.parent || node === O.top;
  document.getElementById('cladeBack').disabled = !C.history.length;
  document.getElementById('cladeBody').innerHTML = `<div class="tv-card-grid"><div class="tv-card-tree">${miniTree(node)}</div><div class="tv-card-info">${cladeInfo(node, ids)}</div></div>`;
  document.querySelectorAll('#cladeBody [data-clade-tip]').forEach(a => a.addEventListener('click', ev => { ev.preventDefault(); ctx.onGoTip(a.dataset.cladeTip); }));
  document.querySelectorAll('#cladeBody [data-sub]').forEach(g => g.addEventListener('click', () => {
    const k = subNodes.get(Number(g.dataset.sub)); if (k && !isLeaf(k)) { C.history.push(C.node); openClade(k, null, true); }
  }));
}
const count = list => { const c = {}; list.forEach(x => { c[x] = (c[x] || 0) + 1; }); return Object.entries(c).sort((a, b) => b[1] - a[1]); };

// A small drawing of the clade: branches to scale, tips coloured by review state, with name, accession and place.
let subNodes = new Map();
function miniTree(node) {
  const ctx = O.ctx, leaves = leavesOf(node);
  subNodes = new Map(); let k = 0;
  const many = leaves.length > 150, rh = many ? Math.max(3, Math.min(8, 900 / leaves.length)) : 17;
  const d = new Map(); const dw = (n, a) => { d.set(n, a); (n.children || []).forEach(c => dw(c, a + blen(c))); }; dw(node, 0);
  const maxD = Math.max(...leaves.map(l => d.get(l))) || 1e-6;
  const treeW = many ? 300 : 150, labelW = many ? 10 : 260, W = treeW + labelW + 20;
  const X = n => 10 + (d.get(n) / maxD) * treeW;
  let row = 0; const yOf = new Map();
  const Y = n => { if (yOf.has(n)) return yOf.get(n); let y; if (isLeaf(n)) y = 8 + (row++ + 0.5) * rh; else { const ys = n.children.map(Y); y = (ys[0] + ys[ys.length - 1]) / 2; } yOf.set(n, y); return y; };
  Y(node);
  const H = 16 + leaves.length * rh;
  const parts = [];
  const walk = n => {
    if (isLeaf(n)) return;
    const ys = n.children.map(Y), x = X(n), id = k++; subNodes.set(id, n);
    parts.push(`<line x1="${x}" y1="${ys[0]}" x2="${x}" y2="${ys[ys.length - 1]}" />`);
    for (const c of n.children) { parts.push(`<line x1="${x}" y1="${Y(c)}" x2="${X(c)}" y2="${Y(c)}" />`); walk(c); }
    if (n !== node) {
      const s = ctx.supportOf && ctx.supportOf(n);
      parts.push(`<circle data-sub="${id}" cx="${x}" cy="${Y(n)}" r="4" class="tv-card-node"><title>Open this smaller clade${s ? ` (support ${trim(s.alrt)}/${trim(s.ufboot)})` : ''}</title></circle>`);
      if (s && !many) parts.push(`<text x="${x - 3}" y="${Y(n) - 3}" text-anchor="end" class="tv-card-sup${(s.ufboot < 95 || s.alrt < 80) ? ' weak' : ''}">${trim(s.alrt)}/${trim(s.ufboot)}</text>`);
    }
  };
  walk(node);
  for (const l of leaves) {
    const id = idOf(l), t = ctx.tips[id] || {}, col = ctx.colors[ctx.colorOf(id)] || '#222', y = Y(l), x = X(l);
    if (many) { parts.push(`<rect x="${x + 1}" y="${y - rh * 0.4}" width="6" height="${Math.max(1, rh * 0.8)}" fill="${col}" />`); continue; }
    const mark = id === C.fromTip ? ' font-weight="700"' : '';
    parts.push(`<rect x="${x + 2}" y="${y - 4}" width="8" height="8" fill="${regionColor(t.country)}"><title>${esc(t.country ? [t.country, t.region].filter(Boolean).join(', ') : 'place not recorded')}</title></rect>`);
    parts.push(`<a href="#" data-clade-tip="${esc(id)}"><text x="${x + 14}" y="${y + 4}" fill="${col}"${mark}><tspan font-style="italic">${esc(t.name || id)}</tspan> ${esc(ctx.acc(id))}${t.country ? ` · ${esc(SHORT[t.country] || t.country)}` : ''}${t.year ? ` ${esc(t.year)}` : ''}</text></a>`);
  }
  return `<svg class="tv-card-svg" viewBox="0 0 ${W + 160} ${H}" width="${W + 160}" height="${H}" xmlns="http://www.w3.org/2000/svg"><g class="tv-card-br">${parts.join('')}</g></svg>`;
}

// Everything worth knowing about a clade, in plain words.
function cladeInfo(node, ids) {
  const ctx = O.ctx, { tips, review, papers, provShort } = ctx;
  const t = id => tips[id] || {};
  const names = count(ids.map(id => t(id).name || '?'));
  const prov = count(ids.map(id => provShort[t(id).provenance] || t(id).provenance || '?'));
  const red = ids.filter(id => review[id]).length;
  const copies = ids.reduce((s, id) => s + (Number(t(id).copies) || 0), 0);
  // Where and when.
  const placed = ids.filter(id => t(id).country);
  const countries = count(placed.map(id => t(id).country));
  const regionsByCountry = {}; placed.forEach(id => { const r = t(id).region; if (r) (regionsByCountry[t(id).country] ||= []).push(r); });
  const years = ids.map(id => Number(t(id).year)).filter(Boolean).sort((a, b) => a - b);
  const broad = count(placed.map(id => regionOf(t(id).country)));
  const maxC = countries.length ? countries[0][1] : 1;
  const where = placed.length ? `<p class="small">${broad.length === 1 ? `All ${fmtN(placed.length)} with a recorded place come from <strong>${esc(broad[0][0])}</strong>.` : `From ${broad.length} parts of the world: ${broad.map(([r, n]) => `<span class="tv-dot" style="background:${(REGIONS[r] || {}).color || '#777'}"></span>${esc(r)} ${n}`).join(', ')}.`}${placed.length < ids.length ? ` ${fmtN(ids.length - placed.length)} record${ids.length - placed.length > 1 ? 's' : ''} give${ids.length - placed.length > 1 ? '' : 's'} no place.` : ''}</p>
    <table class="tv-where">${countries.slice(0, 12).map(([c, n]) => `<tr><td>${esc(c)}</td><td><span class="tv-barc" style="width:${Math.max(4, 120 * n / maxC)}px;background:${regionColor(c)}"></span> ${n}</td><td class="small muted">${esc(count(regionsByCountry[c] || []).slice(0, 4).map(([r, k]) => `${r}${k > 1 ? ` ${k}` : ''}`).join(', '))}</td></tr>`).join('')}</table>
    ${countries.length > 12 ? `<p class="small muted">and ${countries.length - 12} more countries.</p>` : ''}
    ${years.length ? `<p class="small">Collected ${years[0] === years[years.length - 1] ? `in ${years[0]}` : `between ${years[0]} and ${years[years.length - 1]}`} (${fmtN(years.length)} records give a year).</p>` : ''}`
    : '<p class="small muted">None of these records says where the specimen was collected.</p>';
  // How different are the sequences: the longest path between two tips, and the mean distance to the clade's base.
  const d = new Map(); const dw = (n, a) => { d.set(n, a); (n.children || []).forEach(c => dw(c, a + blen(c))); }; dw(node, 0);
  let diam = 0; const far = n => { if (isLeaf(n)) return 0; const hs = n.children.map(c => far(c) + blen(c)).sort((a, b) => b - a); if (hs.length > 1) diam = Math.max(diam, hs[0] + hs[1]); return hs[0]; }; far(node);
  const multi = ctx.loci && ctx.loci.length > 1;
  const diff = v => { const n = Math.round(v * 600); return multi ? `${v.toFixed(4)} substitutions per site` : `${v.toFixed(4)} substitutions per site (${n < 1 ? 'less than one difference' : `about ${n} difference${n > 1 ? 's' : ''}`} in a 600-base ITS)`; };
  const s = node !== O.top && ctx.supportOf ? ctx.supportOf(node) : null;
  const strong = s && s.alrt >= 80 && s.ufboot >= 95;
  // Its closest relatives: the sister clade.
  const sis = node.parent ? node.parent.children.filter(k => k !== node) : [];
  const sisIds = sis.flatMap(k => leavesOf(k).map(idOf));
  const sisNames = count(sisIds.map(id => t(id).name || '?'));
  // Papers that published sequences in it.
  const cites = new Map(); ids.forEach(id => { const p = papers && papers[id]; if (p && p.cite) { const k = p.cite; if (!cites.has(k)) cites.set(k, { ...p, n: 0 }); cites.get(k).n++; } });
  const paperList = [...cites.values()].sort((a, b) => b.n - a.n);
  const age = ctx.ageHtml ? ctx.ageHtml(node) : '';
  return `
    <p class="small"><strong>${fmtN(ids.length)}</strong> sequences${copies ? ` (and ${fmtN(copies)} more identical ${copies > 1 ? 'ones share' : 'one shares'} their tips)` : ''}${red ? ` · <span class="tv-red">${fmtN(red)} need review</span>` : ''}.</p>
    <h3>Names</h3><p class="small">${names.slice(0, 10).map(([n, k]) => `<em>${esc(n)}</em> ${k}`).join(' · ')}${names.length > 10 ? ` · and ${names.length - 10} more` : ''}</p>
    <h3>What the names rest on</h3><p class="small">${prov.map(([p, k]) => `${esc(p)} ${k}`).join(' · ')}</p>
    <h3>Where and when the specimens were collected</h3>${where}
    <h3>How well the tree supports this clade</h3>
    <p class="small">${s ? `SH-aLRT ${trim(s.alrt)} / UFBoot ${trim(s.ufboot)}: <strong>${strong ? 'strongly supported' : 'not strongly supported'}</strong> (strong means SH-aLRT at least 80 and UFBoot at least 95, as the IQ-TREE authors advise).` : node === O.top ? 'This is the whole genus as drawn.' : 'No support value on this branch.'}</p>
    <h3>How different its sequences are</h3>
    <p class="small">The two most different sequences are ${diff(diam)} apart along the tree.${ids.length > 2 ? ` On average a tip is ${diff(leavesOf(node).reduce((a, l) => a + d.get(l), 0) / ids.length)} from the clade's base.` : ''}</p>
    ${age}
    ${sis.length ? `<h3>Its closest relatives</h3><p class="small">The sister clade has ${fmtN(sisIds.length)} tip${sisIds.length > 1 ? 's' : ''}: ${sisNames.slice(0, 5).map(([n, k]) => `<em>${esc(n)}</em> ${k}`).join(' · ')}${sisNames.length > 5 ? ' …' : ''}.</p>` : ''}
    ${paperList.length ? `<h3>Papers with sequences in it</h3><ul class="small">${paperList.slice(0, 8).map(p => `<li>${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.cite)}</a>` : esc(p.cite)} (${p.n})</li>`).join('')}</ul>${paperList.length > 8 ? `<p class="small muted">and ${paperList.length - 8} more.</p>` : ''}` : ''}
    <p class="small muted">Places and years are what the GenBank, iNaturalist and UNITE records say, kept to country and state or province.</p>`;
}

export function wireCladeCard(ctxFns) {
  document.getElementById('cladeClose').addEventListener('click', () => { document.getElementById('cladeCard').hidden = true; if (O) { O.sel = null; draw(); } });
  document.getElementById('cladeUp').addEventListener('click', () => { if (C && C.node.parent && C.node !== O.top) { C.history.push(C.node); openClade(C.node.parent, null, true); } });
  document.getElementById('cladeBack').addEventListener('click', () => { if (C && C.history.length) openClade(C.history.pop(), null, true); });
  document.getElementById('cladeGo').addEventListener('click', () => { if (C) ctxFns.onGoClade(C.node); });
  document.getElementById('cladeCard').addEventListener('pointerdown', () => front(document.getElementById('cladeCard')));
}
