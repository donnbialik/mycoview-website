/* Rain Pockets · fruiting outlook (RETIRED v2 engine, not shipped; kept for the 2027 prediction log and as a base for v3).
 * Fixed after the 2026-12-04 independent review: soil is no longer silently set to the median when missing, soil held fixed over the
 * 7 days is now explicit (soilHeld on each day, or pass soilByDay), and the dew test tolerates floating-point noise on the threshold.
 * Forecast rain is used exactly as issued (raw); the lead-time replay's rescaling is NOT applied here, so use replay.py ... raw to match.
 *
 * A 7-day outlook for a spot: the chance of a better-than-usual foray compared with a typical day at that time of year.
 * Model: outlook-model.json, fitted on 2018-2025 NE Ohio fungal forays by iNaturalist power collectors (rain lag curve, NASA soil
 * moisture against the cell's normal for the month, dew mornings). Tested by replaying 2024-25 forecasts: firm calls hold to 3 days,
 * softer calls to 5; days 6-7 only say better or worse than usual. In fall only dry, poor days stand out, so there are no "prime" calls in fall.
 * Inputs (nothing about the spot is sent anywhere except the usual weather lookups):
 *   - daily rain: IEM daily analysis (past), Open-Meteo (today's remaining hours and the days ahead)
 *   - soil: NASA SPoRT-LIS 3 km soil moisture, 10-40 cm, as a percentile of normal, from the soil-data tiles (updated every 6 h)
 *   - dew mornings: Open-Meteo hourly temperature and dew point at 6 am, past and forecast
 */
(() => {
'use strict';
const RP = (typeof window !== 'undefined' ? (window.RP = window.RP || {}) : (globalThis.RP = globalThis.RP || {}));
const SOIL = 'https://raw.githubusercontent.com/mycogeeky/mycoview-website/soil-data/soil/latest/';
const METEO = 'https://api.open-meteo.com/v1/forecast';
const ymdUTC = d => d.toISOString().slice(0, 10);
const addD = (s, n) => ymdUTC(new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5));
const diffD = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
const month = s => +s.slice(5, 7);
let MODEL = null, META = null, metaT = 0;
const tiles = new Map(), dewCache = new Map();
async function model() { if (!MODEL) MODEL = await (await fetch('outlook-model-v2.json')).json(); return MODEL; }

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

/* ---------- dew mornings: 6 am temperature minus dew point, past 8 and next 8 days ---------- */
async function dewFor(list) {
  const need = list.filter(s => !dewCache.has(s.id) || Date.now() - dewCache.get(s.id).t > 60 * 6e4);
  for (let i = 0; i < need.length; i += 40) {
    const part = need.slice(i, i + 40);
    const u = `${METEO}?latitude=${part.map(s => s.lat.toFixed(3)).join(',')}&longitude=${part.map(s => s.lon.toFixed(3)).join(',')}&hourly=temperature_2m,dew_point_2m&past_days=8&forecast_days=8&timezone=auto`;
    let d = await (await fetch(u)).json(); if (!Array.isArray(d)) d = [d];
    part.forEach((s, k) => { const h = d[k] && d[k].hourly; if (!h) return; const dep = new Map();
      h.time.forEach((t, j) => { if (t.slice(11, 13) === '06' && h.temperature_2m[j] != null && h.dew_point_2m[j] != null) dep.set(t.slice(0, 10), h.temperature_2m[j] - h.dew_point_2m[j]); });
      dewCache.set(s.id, { t: Date.now(), dep }); });
  }
}

/* ---------- the score ---------- */
// hist: [{date, p (in), partial?}] (IEM daily, oldest first); fc: [{date, p (in)}] (Open-Meteo daily; fc[0].p = today's remaining hours);
// soil: percentile 0-100 or null; dep: Map date -> 6 am temp minus dew point (C); t0: today 'YYYY-MM-DD'
// soilByDay (optional): Map date -> soil percentile for that day. NASA has no soil forecast, so without it soil is held at today's value for
// all 7 days and every day says so (soilHeld: true). A missing soil value is never replaced: the result is { incomplete: 'soil' }.
const DEW_TOL = 1e-6;                                  // 6 am departures are 0.1 C apart, so a value ON the threshold must count as dew
const isDew = (x, thr) => x <= thr + DEW_TOL;
function outlook(M, { hist, fc, soil, soilByDay, dep, t0 }) {
  if (!M.months.includes(month(t0))) return { off: true };
  if (soil == null && !(soilByDay && soilByDay.size)) return { incomplete: 'soil' };
  const rain = new Map(); let todaySoFar = 0;
  hist.forEach(r => { if (r.partial) todaySoFar = r.p || 0; else rain.set(r.date, r.p || 0); });
  const f0 = fc.find(x => x.date === t0); rain.set(t0, todaySoFar + (f0 ? f0.p || 0 : 0));
  fc.forEach(x => { if (x.date > t0) rain.set(x.date, x.p || 0); });
  const clampSoil = v => Math.max(0, Math.min(100, Math.round(v)));
  const days = [];
  for (let i = 0; i < 7; i++) {
    const D = addD(t0, i), mo = month(D); if (!M.months.includes(mo)) { days.push({ date: D, lead: i, off: true }); continue; }
    const S = mo >= M.fall_from_month ? 'fall' : 'summer', w = M.rain_w[S];
    let lp = 0, miss = 0;
    for (let k = 0; k < 36; k++) { const d = addD(D, -k - 1), v = rain.get(d); if (v == null) { miss++; continue; } lp += w[k] * Math.log1p(v * 25.4); }
    const sd = soilByDay && soilByDay.get(D), sv = sd != null ? sd : soil;
    if (sv == null) { days.push({ date: D, lead: i, incomplete: 'soil' }); continue; }
    lp += M.soil_lut[S][clampSoil(sv)];
    let d3 = 0, d7 = 0;
    for (let j = 0; j < 7; j++) { const d = addD(D, -j - 1), x = dep.get(d); if (x == null) continue; const N = Math.max(0, Math.min(7, diffD(t0, d))); if (isDew(x, M.dew_thr_c[N])) { d7++; if (j < 3) d3++; } }
    const c = M.coef; lp += (c.dew3 + (S === 'fall' ? c.dew3_fall : 0)) * d3 + (c.dew7 + (S === 'fall' ? c.dew7_fall : 0)) * d7;
    const rel = lp - M.centre[mo], fifth = M.cuts[S].filter(x => rel > x).length;
    let label = M.labels[S][fifth]; if (i >= 6 && label === 'prime') label = 'good';      // days 6-7: no peak claims
    days.push({ date: D, lead: i, season: S, fifth, label, chance: M.rate_by_fifth[S][fifth], rel, dew3: d3, missing: miss, hedge: i >= 4, soilHeld: sd == null && i > 0 });
  }
  return { days, soil: soil == null ? null : clampSoil(soil), headline: headline(M, days.filter(d => !d.incomplete)) };
}
const RANK = { poor: 0, 'below usual': 1, usual: 2, good: 3, prime: 4 };
const dow = d => new Date(d + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'long', timeZone: 'UTC' });
function headline(M, days) {
  const on = days.filter(d => !d.off); if (!on.length) return null;
  const t = on[0], next3 = on.filter(d => d.lead >= 1 && d.lead <= 3), later = on.filter(d => d.lead >= 4 && d.lead <= 5);
  const best = (a) => a.reduce((b, d) => !b || RANK[d.label] > RANK[b.label] || (RANK[d.label] === RANK[b.label] && d.rel > b.rel) ? d : b, null);
  const b3 = best(next3), b5 = best(later), cap = s => s[0].toUpperCase() + s.slice(1);
  const name = d => d.lead === 1 ? 'tomorrow' : dow(d.date);
  // claim a change only when it is clearly bigger than day-to-day wobble near a tier boundary
  const better = (x, y) => x && RANK[x.label] > RANK[y.label] && x.chance - y.chance >= 0.02 && x.rel - y.rel >= 0.06;
  const lower = (x, y) => RANK[x.label] < RANK[y.label] && y.chance - x.chance >= 0.02 && y.rel - x.rel >= 0.06;
  if (t.season === 'fall') {
    if (t.label === 'poor') { const up = next3.find(d => better(d, t)); return up ? `Poor today (too dry). Back to usual by ${name(up)}` : 'Poor: too dry for a typical fall day'; }
    const di = next3.findIndex(d => lower(d, t)), dn = di >= 0 && next3.slice(di).every(d => d.label === 'poor') ? next3[di] : null;
    return dn ? `Usual for fall today. Drying out by ${name(dn)}` : di >= 0 ? `Usual for fall today, a dry day ${name(next3[di])}` : 'Usual for this point in fall';
  }
  if (better(b3, t)) return `${cap(t.label)} today, ${b3.label === 'prime' ? 'prime' : 'better'} ${name(b3)}`;
  if (better(b5, t) && (!b3 || RANK[b5.label] > RANK[b3.label])) return `${cap(t.label)} now, likely ${b5.label === 'prime' ? 'prime' : 'better'} by ${dow(b5.date)}`;
  // 'fading' only when it stays lower for the rest of the 3 days; otherwise say it goes up and down
  const wi = next3.findIndex(d => lower(d, t)), worse = wi >= 0 && next3.slice(wi).every(d => RANK[d.label] < RANK[t.label]) ? next3[wi] : null, mixed = wi >= 0 && !worse;
  if (t.label === 'prime') return worse ? `Prime today. Fading by ${name(worse)}` : mixed ? 'Prime today, on and off for the next few days' : 'Prime today and holding';
  if (worse) return `${cap(t.label)} today. Go soon: ${worse.label} by ${name(worse)}`;
  if (mixed) return `${cap(t.label)} today, on and off for the next few days`;
  return `${cap(t.label)}: about the same for the next few days`;
}
RP.outlook = { model, soilAt, dewFor, dew: id => (dewCache.get(id) || {}).dep || new Map(), compute: outlook, isDew, RANK };
})();
