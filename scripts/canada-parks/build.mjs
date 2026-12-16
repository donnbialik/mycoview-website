// Builds the Canadian park tiles that Coverage Check reads (tools/shared-engine/src/canada.js).
//
//   node scripts/canada-parks/build.mjs --osm-dir osm --out out [--only ON,QC]
//
// For each province or territory it writes  out/v1/<CODE>/index.json  and  out/v1/<CODE>/<CDUID>.json,
// one file per 2021 census division, holding every park whose bounding box meets the division's:
//   cpcad: CPCAD protected and conserved areas (not delisted, not marine), from ECCC's map service;
//   osm:   named OpenStreetMap parks, nature reserves, protected areas, national parks and forests, read
//          from  <osm-dir>/<CODE>.geojsonseq  (made by the workflow with osmium from Geofabrik's extract).
// Nothing is merged here: the page groups CPCAD parcels and folds OpenStreetMap areas into them, so the
// rules live in one place (canada.js) and are unit-tested there.
// Run by .github/workflows/canada-parks.yml, which publishes out/ to the canada-parks branch.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith('--') ? a.concat([[x.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]]) : a), []));
const OUT = path.resolve(args.out || 'out'), OSM_DIR = path.resolve(args['osm-dir'] || 'osm');
// code, name, PRUID, CPCAD LOC, Geofabrik name  (keep in step with canada.js)
export const PROVINCES = [['AB', 'Alberta', '48', 1, 'alberta'], ['BC', 'British Columbia', '59', 2, 'british-columbia'], ['MB', 'Manitoba', '46', 3, 'manitoba'], ['NB', 'New Brunswick', '13', 4, 'new-brunswick'], ['NL', 'Newfoundland and Labrador', '10', 5, 'newfoundland-and-labrador'], ['NT', 'Northwest Territories', '61', 6, 'northwest-territories'], ['NS', 'Nova Scotia', '12', 7, 'nova-scotia'], ['NU', 'Nunavut', '62', 8, 'nunavut'], ['ON', 'Ontario', '35', 9, 'ontario'], ['PE', 'Prince Edward Island', '11', 10, 'prince-edward-island'], ['QC', 'Quebec', '24', 11, 'quebec'], ['SK', 'Saskatchewan', '47', 12, 'saskatchewan'], ['YT', 'Yukon', '60', 13, 'yukon']];
const STATCAN = 'https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Cartographic_boundary_files/MapServer/4/query';
const CPCAD = 'https://maps-cartes.ec.gc.ca/arcgis/rest/services/CWS_SCF/CPCAD/MapServer/0/query';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJSON(url, params, label) {
  for (let a = 0; a < 6; a++) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(Object.assign({ f: 'json' }, params)) });
      if (r.ok) { const d = await r.json(); if (d.error) throw new Error(JSON.stringify(d.error)); return d; }
      throw new Error('HTTP ' + r.status);
    } catch (e) { console.warn(label + ' attempt ' + (a + 1) + ': ' + e.message); await sleep(3000 * 2 ** a); }
  }
  throw new Error(label + ' failed');
}
async function paged(url, params, label, size) {
  const out = [];
  for (let offset = 0; ; ) {
    const d = await getJSON(url, Object.assign({}, params, { resultOffset: offset, resultRecordCount: size }), label + ' @' + offset);
    const fs_ = d.features || []; out.push(...fs_); offset += fs_.length;
    if (!fs_.length || !d.exceededTransferLimit) break;
  }
  return out;
}

const r5 = (x) => Math.round(x * 1e5) / 1e5;
const bboxOf = (rings) => { let w = 180, s = 90, e = -180, n = -90; for (const r of rings) for (const [x, y] of r) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; } return [w, s, e, n]; };
const meets = (a, b) => !(a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]);
// Douglas–Peucker in degrees (tolerance ~3 m), keeping rings closed and at least 4 points.
function simplify(ring, tol) {
  if (ring.length <= 5) return ring;
  const keep = new Uint8Array(ring.length); keep[0] = keep[ring.length - 1] = 1;
  const stack = [[0, ring.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop(); const [ax, ay] = ring[i], [bx, by] = ring[j]; const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let best = -1, bi = -1;
    for (let k = i + 1; k < j; k++) { const [px, py] = ring[k]; let t = L ? ((px - ax) * dx + (py - ay) * dy) / L : 0; t = Math.max(0, Math.min(1, t)); const d = Math.hypot(px - ax - t * dx, py - ay - t * dy); if (d > best) { best = d; bi = k; } }
    if (best > tol) { keep[bi] = 1; stack.push([i, bi], [bi, j]); }
  }
  const out = ring.filter((_, k) => keep[k]);
  return out.length >= 4 ? out : ring;
}
// Split a multipart record into its parts (each outer ring with the holes inside it). Some CPCAD records
// are one record for hundreds of scattered areas across a province (British Columbia's "Old Growth
// Management Areas" has 1.8 million vertices), so filing them whole by bounding box put the entire record
// into every census division. Parts keep the record's name and manager, so the page regroups adjacent
// parts exactly as it groups adjacent PAD-US parcels.
const signedArea = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a / 2; };
const inRing = (x, y, r) => { let ins = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins; } return ins; };
export function splitParts(rings) {
  if (rings.length < 2) return [rings];
  // ESRI: outer rings clockwise, holes counter-clockwise. If none look clockwise, treat all as outers.
  let outers = rings.filter((r) => signedArea(r) < 0), holes = rings.filter((r) => signedArea(r) >= 0); // this sum is negative for clockwise rings
  if (!outers.length) { outers = rings; holes = []; }
  const parts = outers.map((o) => [o]);
  for (const h of holes) { const k = outers.findIndex((o) => inRing(h[0][0], h[0][1], o)); if (k >= 0) parts[k].push(h); else parts.push([h]); }
  return parts;
}
const clean = (rings) => rings.map((r) => simplify(r, 0.00003).map(([x, y]) => [r5(x), r5(y)])).filter((r) => r.length >= 4);

async function buildProvince([code, name, pruid, loc]) {
  console.log('== ' + name);
  const cds = (await paged(STATCAN, { where: "PRUID='" + pruid + "'", outFields: 'CDUID,CDNAME,CDTYPE', outSR: 4326, maxAllowableOffset: 0.002, geometryPrecision: 5 }, name + ' census divisions', 200))
    .map((f) => ({ uid: f.attributes.CDUID, name: f.attributes.CDNAME, type: f.attributes.CDTYPE, bbox: bboxOf(f.geometry.rings), cpcad: [], osm: [] }));
  if (!cds.length) throw new Error('no census divisions for ' + name);
  const place = (item) => { let k = 0; for (const c of cds) if (meets(c.bbox, item.b)) { c[item.kind].push(item.v); k++; } return k; };

  // CPCAD
  const cp = await paged(CPCAD, { where: 'LOC=' + loc + " AND STATUS<>0 AND BIOME<>'M'", outFields: 'OBJECTID,NAME_E,MGMT_E,OWNER_E,OWNER_TYPE,GOV_TYPE,TYPE_E,PA_OECM_DF,O_AREA_HA', outSR: 4326, maxAllowableOffset: 0.00005, geometryPrecision: 5, orderByFields: 'OBJECTID' }, name + ' CPCAD', 500);
  let cpN = 0, cpOut = 0;
  for (const f of cp) {
    if (!f.geometry?.rings?.length) continue;
    const rings = clean(f.geometry.rings); if (!rings.length) continue;
    const a = f.attributes, parts = splitParts(rings);
    for (let k = 0; k < parts.length; k++) {
      // one part keeps the plain id; split parts get id-k, and the record's area is not divided (ha is shown as reported)
      const v = { id: parts.length > 1 ? a.OBJECTID + '-' + k : a.OBJECTID, n: a.NAME_E || '', m: a.MGMT_E || '', o: a.OWNER_E || '', ot: a.OWNER_TYPE, gt: a.GOV_TYPE, t: a.TYPE_E || '', d: a.PA_OECM_DF, ha: parts.length > 1 ? null : a.O_AREA_HA, r: parts[k] };
      if (place({ kind: 'cpcad', b: bboxOf(parts[k]), v })) cpN++; else cpOut++;
    }
  }
  console.log('  CPCAD: ' + cp.length + ' records, ' + cpN + ' parts placed, ' + cpOut + ' outside every division bbox');

  // OpenStreetMap (osmium export, GeoJSON text sequence)
  const file = path.join(OSM_DIR, code + '.geojsonseq');
  let osmN = 0, osmSkip = 0, osmTimestamp = null;
  if (fs.existsSync(file)) {
    const stamp = path.join(OSM_DIR, code + '.timestamp'); if (fs.existsSync(stamp)) osmTimestamp = fs.readFileSync(stamp, 'utf8').trim();
    const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
    for await (const line0 of rl) {
      const line = line0.replace(/^\x1e/, '').trim(); if (!line) continue;
      let f; try { f = JSON.parse(line); } catch (e) { osmSkip++; continue; }
      const p = f.properties || {}, g = f.geometry;
      const kind = ['park', 'nature_reserve'].includes(p.leisure) ? p.leisure : ['protected_area', 'national_park'].includes(p.boundary) ? p.boundary : p.landuse === 'forest' ? 'forest' : null;
      if (!kind || !p.name || !g) { osmSkip++; continue; }
      const raw = g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : null;
      if (!raw) { osmSkip++; continue; }
      const rings = clean(raw); if (!rings.length) { osmSkip++; continue; }
      const id = (p['@type'] === 'relation' ? 'r' : 'w') + p['@id'];
      const v = { id, n: p.name, k: kind, op: p.operator || '', ac: p.access || '', r: rings };
      if (place({ kind: 'osm', b: bboxOf(rings), v })) osmN++;
    }
    console.log('  OSM: ' + osmN + ' named areas placed, ' + osmSkip + ' skipped');
  } else console.warn('  OSM: no ' + file + ' — tiles hold CPCAD only');

  const dir = path.join(OUT, 'v1', code); fs.mkdirSync(dir, { recursive: true });
  const built = new Date().toISOString();
  const index = { version: 1, province: code, name, pruid, built, sources: { cpcad: 'CPCAD via maps-cartes.ec.gc.ca, read ' + built.slice(0, 10), osm: osmTimestamp ? 'OpenStreetMap (ODbL) via Geofabrik ' + code + ' extract of ' + osmTimestamp : fs.existsSync(file) ? 'OpenStreetMap (ODbL) via Geofabrik' : null }, cds: [] };
  for (const c of cds) {
    const body = JSON.stringify({ uid: c.uid, name: c.name, cpcad: c.cpcad, osm: c.osm });
    fs.writeFileSync(path.join(dir, c.uid + '.json'), body);
    index.cds.push({ uid: c.uid, name: c.name, type: c.type, bbox: c.bbox, cpcad: c.cpcad.length, osm: c.osm.length, bytes: body.length });
  }
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index));
  const big = index.cds.slice().sort((a, b) => b.bytes - a.bytes)[0];
  console.log('  wrote ' + cds.length + ' tiles; largest ' + big.name + ' ' + (big.bytes / 1e6).toFixed(1) + ' MB');
  if (big.bytes > 90e6) throw new Error('tile ' + big.name + ' is over 90 MB, too big for GitHub');
}

if (import.meta.url === 'file://' + process.argv[1]) {
  const only = args.only ? new Set(String(args.only).split(',')) : null;
  for (const p of PROVINCES) if (!only || only.has(p[0])) await buildProvince(p);
}
