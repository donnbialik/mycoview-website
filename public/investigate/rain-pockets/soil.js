/* Rain Pockets · NASA soil moisture as a percentile of normal for the month, read from the soil-data tiles (updated every 6 hours).
 * NASA SPoRT-LIS, 10-40 cm, 3 km grid. Used for the "conditions for this time of year" card; it is shown as a measured fact, not a forecast. */
(() => {
'use strict';
const RP = window.RP = window.RP || {};
const SOIL = 'https://raw.githubusercontent.com/mycogeeky/mycoview-website/soil-data/soil/latest/';
let META = null, metaT = 0;
const tiles = new Map();
/* ---------- soil percentile from the NASA tiles ---------- */
async function soilMeta() {
  if (META && Date.now() - metaT < 30 * 6e4) return META;
  const r = await fetch(SOIL + 'meta.json', { cache: 'no-cache' }); if (!r.ok) throw new Error('soil meta'); META = await r.json(); metaT = Date.now(); return META;
}
async function tilePixels(key) {
  if (tiles.has(key)) return tiles.get(key);
  const p = (async () => {
    const r = await fetch(SOIL + 't/' + key + '.png'); if (!r.ok) throw new Error('soil tile');
    const blob = await r.blob(); let bmp;
    try { bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); } catch (e) { bmp = await createImageBitmap(blob); }
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0);
    return { w: bmp.width, h: bmp.height, d: g.getImageData(0, 0, bmp.width, bmp.height).data };
  })();
  tiles.set(key, p); p.catch(() => tiles.delete(key)); return p;
}
// percentile 0-100 of normal for this month at the 3 km cell (null where NASA has no value, e.g. water)
async function soilAt(lat, lon) {
  const m = await soilMeta(), step = m.grid.step_deg, T = m.grid.tile_deg;
  const key = `${Math.floor(lat / T) * T}_${Math.floor(lon / T) * T}`, t = m.tiles.find(x => x.key === key); if (!t) return null;
  const px = await tilePixels(key), r = Math.round((t.north - lat) / step), c = Math.round((lon - t.west) / step);
  const near = [[0, 0], [0, 1], [1, 0], [0, -1], [-1, 0]];        // a shoreline spot can sit on a water cell: use a land neighbour
  for (const [dr, dc] of near) { const rr = r + dr, cc = c + dc; if (rr < 0 || cc < 0 || rr >= px.h || cc >= px.w) continue; const v = px.d[(rr * px.w + cc) * 4]; if (v <= 100) return { pct: v, valid: m.valid_utc }; }
  return null;
}

RP.soil = { at: soilAt };
})();
