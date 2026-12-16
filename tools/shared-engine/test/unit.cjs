// Offline unit tests (no network). Run: node test/unit.cjs
const FHX = require('./load.cjs');
const G = FHX.geo, A = FHX.atlas, X = FHX.analysis, S = FHX.sources, P = FHX.pipeline;
let pass = 0, fail = 0; const failures = [];
const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; failures.push(name); console.log('  FAIL ' + name + ': ' + e.message); } };
const eq = (a, b, m) => { if (a !== b) throw Error((m || '') + ' expected ' + JSON.stringify(b) + ' got ' + JSON.stringify(a)); };
const ok = (c, m) => { if (!c) throw Error(m || 'assertion failed'); };
const near = (a, b, tol, m) => { if (!(Math.abs(a - b) <= tol)) throw Error((m || '') + ' expected ' + b + '±' + tol + ' got ' + a); };

// fixtures (lon/lat); ~1 km = 0.009° lat, ~0.0119° lng at 41°N
const sq = (x, y, d) => [[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]];
const square = { rings: [sq(-81.5, 41.0, 0.02)] };
const withHole = { rings: [sq(-81.5, 41.0, 0.02), sq(-81.495, 41.005, 0.01)] };
const cShape = { rings: [[[-81.5, 41.0], [-81.44, 41.0], [-81.44, 41.01], [-81.49, 41.01], [-81.49, 41.03], [-81.44, 41.03], [-81.44, 41.04], [-81.5, 41.04], [-81.5, 41.0]]] };
const padF = (id, name, mgr, shape, extra = {}) => ({ a: Object.assign({ OBJECTID: id, Unit_Nm: name, Mang_Name: mgr, FeatClass: 'Fee', Pub_Access: 'OA', GAP_Sts: '3', GIS_Acres: 100 }, extra), shape: { rings: shape.rings.map((r) => r.map((p) => p.slice())) } });

(async () => {
  console.log('geometry');
  await t('point in polygon / outside / in hole', () => { ok(G.contains(square, -81.49, 41.01)); ok(!G.contains(square, -81.6, 41.01)); ok(G.contains(withHole, -81.499, 41.001)); ok(!G.contains(withHole, -81.49, 41.01), 'hole point should be outside'); });
  await t('area: square ~ 3.7 km², hole subtracts 25%', () => { const a = G.areaKm2(square), h = G.areaKm2(withHole); near(a, 0.02 * 111.32 * Math.cos(41.01 * Math.PI / 180) * 0.02 * 110.574, 0.01); near(h / a, 0.75, 0.01); });
  await t('interior point of C-shape lies inside (centre of bbox does not)', () => { const b = G.bbox(cShape); ok(!G.contains(cShape, (b.w + b.e) / 2 + 0.01, (b.s + b.n) / 2), 'bbox centre region is outside'); const r = G.interiorPoint(cShape); ok(G.contains(cShape, r.lng, r.lat)); });
  await t('systematic sample: all inside, near target, deterministic', () => { const a = G.systematicSample([withHole], 80, 'x'), b = G.systematicSample([withHole], 80, 'x'); ok(a.length >= 48 && a.length <= 120, 'n=' + a.length); ok(a.every((p) => G.contains(withHole, p.lng, p.lat))); eq(JSON.stringify(a), JSON.stringify(b)); });
  await t('systematic sample on thin strip still returns points', () => { const strip = { rings: [[[-81.5, 41.0], [-81.4, 41.0], [-81.4, 41.0004], [-81.5, 41.0004], [-81.5, 41.0]]] }; ok(G.systematicSample([strip], 40, 's').length >= 10); });
  await t('distance to polygon', () => { eq(G.distanceKm(square, -81.49, 41.01), 0); near(G.distanceKm(square, -81.5 - 0.0119, 41.01), 1.0, 0.05); });
  await t('multipart: overlapping parcels are not holes', () => { const parts = [square, { rings: [sq(-81.49, 41.01, 0.02)] }]; ok(G.partsContains(parts, -81.485, 41.015), 'overlap region inside'); });

  console.log('OpenStreetMap geometry');
  await t('closed way -> ring; open way -> rejected', () => { const geom = sq(-81.5, 41, 0.01).map(([lon, lat]) => ({ lon, lat })); ok(G.fromOverpass({ type: 'way', geometry: geom }).shape); const r = G.fromOverpass({ type: 'way', geometry: geom.slice(0, 4) }); ok(!r.shape && /not closed/.test(r.issues[0])); });
  await t('multipolygon relation stitched from split, reversed outer ways + inner', () => { const P1 = (a) => a.map(([lon, lat]) => ({ lon, lat })); const rel = { type: 'relation', members: [{ type: 'way', role: 'outer', geometry: P1([[-81.5, 41], [-81.48, 41], [-81.48, 41.02]]) }, { type: 'way', role: 'outer', geometry: P1([[-81.5, 41], [-81.5, 41.02], [-81.48, 41.02]]) }, { type: 'way', role: 'inner', geometry: P1(sq(-81.495, 41.005, 0.01)) }] }; const { shape, issues } = G.fromOverpass(rel); eq(issues.length, 0); eq(shape.rings.length, 2); ok(G.contains(shape, -81.499, 41.001)); ok(!G.contains(shape, -81.49, 41.01)); });
  await t('relation with a gap reports an issue instead of inventing a ring', () => { const P1 = (a) => a.map(([lon, lat]) => ({ lon, lat })); const { shape, issues } = G.fromOverpass({ type: 'relation', members: [{ type: 'way', role: 'outer', geometry: P1([[-81.5, 41], [-81.48, 41], [-81.48, 41.02]]) }] }); ok(!shape && issues.length === 1); });
  await t('node is point-only', () => { ok(!G.fromOverpass({ type: 'node' }).shape); });

  console.log('atlas');
  await t('same name + manager, adjacent parcels -> one property', () => { const ps = A.fromPadus([padF(1, 'Big Woods', 'SDNR', square), padF(2, 'Big Woods', 'SDNR', { rings: [sq(-81.48, 41.0, 0.02)] })], 'OH'); eq(ps.length, 1); eq(ps[0].nParts, 2); });
  await t('same name in different places (different counties) stays separate', () => { const ps = A.fromPadus([padF(1, 'Wildwood Park', 'CITY', square), padF(2, 'Wildwood Park', 'CITY', { rings: [sq(-82.5, 40.0, 0.02)] })], 'OH'); eq(ps.length, 2); ok(ps[0].id !== ps[1].id); });
  await t('same name, different managers stays separate', () => { eq(A.fromPadus([padF(1, 'Mill Creek', 'CITY', square), padF(2, 'Mill Creek', 'NGO', square)], 'OH').length, 2); });
  await t('property IDs are stable across runs and OBJECTID changes', () => { const a = A.fromPadus([padF(1, 'X Woods', 'SDNR', square)], 'OH')[0].id, b = A.fromPadus([padF(999, 'X Woods', 'SDNR', square)], 'OH')[0].id; eq(a, b); });
  await t('access breakdown is area-weighted', () => { const p = A.fromPadus([padF(1, 'J Hollow', 'SDNR', square, { Pub_Access: 'RA', GIS_Acres: 3276 }), padF(2, 'J Hollow', 'SDNR', { rings: [sq(-81.48, 41.0, 0.005)] }, { Pub_Access: 'OA', GIS_Acres: 169 })], 'OH')[0]; eq(p.dominantAccess, 'RA'); });
  await t('generic names flagged; real names pass', () => { for (const n of ['Unknown Park', 'Land', 'OH DoA Easement', 'Vacant Municipal', 'Farm and Ranch Lands Protection Program (FRPP), Miami, OH', 'Preserve']) ok(A.isGenericName(n), n); for (const n of ['Jockey Hollow Wildlife Area', 'Land of Illusion Preserve', 'Hinckley Reservation']) ok(!A.isGenericName(n), n); });
  await t('name scoring handles designations, sub-units and misspellings', () => { eq(A.nameScore('Battelle Darby Creek Metro Park', 'Batelle-Darby Creek Metropark'), 1); eq(A.nameScore('Sand Run Metro Park', 'Fairlawn Golf Club'), 0); ok(A.nameJaccard('Hocking Hills State Park', 'Hocking Hills State Park') > A.nameJaccard('Hocking Hills State Park', 'Hocking State Forest')); });
  await t('named site prefers the name match over the property containing the point', () => { const golf = A.fromPadus([padF(1, 'Fairlawn Golf Club', 'PVT', square)], 'OH')[0]; const park = A.fromPadus([padF(2, 'Sand Run Metro Park', 'CNTY', { rings: [sq(-81.478, 41.0, 0.02)] })], 'OH')[0]; const m = A.matchNamedPoints([{ name: 'Sand Run Metro Park', lat: 41.01, lng: -81.49 }], [golf, park], null)[0]; eq(m.property.name, 'Sand Run Metro Park'); eq(m.how, 'name'); });
  await t('named site with wrong coordinates matched by unambiguous name within 15 km', () => { const bog = A.fromPadus([padF(1, 'Triangle Lake Bog State Nature Preserve', 'SDNR', { rings: [sq(-81.25, 41.11, 0.005)] })], 'OH')[0]; const m = A.matchNamedPoints([{ name: 'Triangle Lake Bog', lat: 41.2, lng: -81.19 }], [bog], null)[0]; eq(m.property?.name, bog.name); ok(/km off/.test(m.how)); });
  await t('adjoining detection', () => { const ps = A.fromPadus([padF(1, 'Known Park', 'CITY', square), padF(2, 'Neighbour Woods', 'CITY', { rings: [sq(-81.4799, 41.0, 0.02)] }), padF(3, 'Far Woods', 'CITY', { rings: [sq(-81.3, 41.0, 0.02)] })], 'OH'); const known = ps.find((p) => p.name === 'Known Park'); const adj = A.adjoining(ps, new Set([known.id]), 0.3); ok(adj.has(ps.find((p) => p.name === 'Neighbour Woods').id)); ok(!adj.has(ps.find((p) => p.name === 'Far Woods').id)); });
  await t('OSM area inside PAD-US property becomes alias; outside becomes new property', () => { const ps = A.fromPadus([padF(1, 'State Forest', 'SDNR', square)], 'OH'); const geom = (x, y, d) => sq(x, y, d).map(([lon, lat]) => ({ lon, lat })); const r = A.mergeOsm(ps, [{ type: 'way', id: 5, tags: { name: 'SF trails' }, geometry: geom(-81.495, 41.005, 0.01) }, { type: 'way', id: 6, tags: { name: 'Land Trust Preserve' }, geometry: geom(-81.3, 41.0, 0.02) }, { type: 'way', id: 6, tags: { name: 'dup' }, geometry: geom(-81.3, 41.0, 0.02) }], 'OH'); eq(r.report.aliased, 1); eq(r.report.added, 1); eq(r.report.duplicates, 1); ok(ps[0].aliases.includes('SF trails')); });

  console.log('habitat + status');
  const mkProp = (name = 'Test Woods') => Object.assign(A.fromPadus([padF(1, name, 'SDNR', square)], 'OH')[0], {});
  const lut = FHX.EVT_LUT; const oak = 7303, bm = Object.keys(lut).find((k) => /Beech-Maple/.test(lut[k][3]) && lut[k][1] === 'Tree');
  const vals = (n, nl, ev, eh) => ({ nlcd: Array(n).fill(nl), evt: Array(n).fill(ev), evh: Array(n).fill(eh) });
  await t('forest share, SE, height and community from samples', () => { const p = mkProp(); const pts = G.systematicSample(p.parts, 60, 'h'); const v = vals(pts.length, 41, oak, 122); v.nlcd[0] = 82; const h = X.habitatFeatures(p, pts, v, square); near(h.forestShare, (pts.length - 1) / pts.length, 1e-9); ok(h.forestHaSE > 0); eq(h.medianTreeHeightM, 22); eq(h.topCommunities[0].name, lut[oak][0]); eq(h.inStateShare, 1); });
  await t('missing raster values are missing, never a class', () => { const p = mkProp(); const pts = G.systematicSample(p.parts, 40, 'h'); const v = vals(pts.length, null, null, null); const h = X.habitatFeatures(p, pts, v, square); eq(h.forestShare, null); eq(h.forestHa, null); eq(h.evtN, 0); });
  await t('cross-border property: in-state share from samples', () => { const p = mkProp(); const pts = G.systematicSample(p.parts, 80, 'h'); const westHalf = { rings: [[[-81.51, 40.99], [-81.49, 40.99], [-81.49, 41.03], [-81.51, 41.03], [-81.51, 40.99]]] }; const h = X.habitatFeatures(p, pts, vals(pts.length, 41, oak, 120), westHalf); near(h.inStateShare, 0.5, 0.12); });
  const flags = () => ({ known: new Set(), visited: new Set(), dismissed: new Set(), prior: new Set(), adjoin: new Set() });
  const st = Object.assign(P.defaultSettings(), { conus: true });
  await t('status: unknown habitat is HABITAT_FAILED, never LOW_FOREST', () => { const p = mkProp(); p.habitatError = 'timeout'; eq(X.status(p, st, flags()), 'HABITAT_FAILED'); });
  await t('status: failed iNat query is EFFORT_FAILED, never zero effort', () => { const p = mkProp(); const pts = G.systematicSample(p.parts, 60, 'h'); p.habitat = X.habitatFeatures(p, pts, vals(pts.length, 41, oak, 120), square); p.effortError = 'HTTP 502'; eq(X.status(p, st, flags()), 'EFFORT_FAILED'); eq(X.effortDensity(p), null); });
  await t('status: out of state', () => { const p = mkProp(); const pts = G.systematicSample(p.parts, 60, 'h'); p.habitat = X.habitatFeatures(p, pts, vals(pts.length, 41, oak, 120), { rings: [sq(-90, 30, 0.1)] }); eq(X.status(p, st, flags()), 'OUT_OF_STATE'); });
  await t('status precedence: dismissed/known/visited/adjoining before habitat', () => { const p = mkProp(); const f = flags(); f.dismissed.add(p.id); eq(X.status(p, st, f), 'USER_DISMISSED'); const f2 = flags(); f2.adjoin.add(p.id); eq(X.status(p, st, f2), 'ADJOINS_KNOWN'); });
  await t('status: non-natural land-use names excluded by default, switchable', () => { const p = mkProp('Shelter Harbor Golf Club'); eq(X.status(p, st, flags()), 'LAND_USE_NAME'); ok(X.status(p, Object.assign({}, st, { excludeLandUseNames: false }), flags()) !== 'LAND_USE_NAME'); ok(!X.LAND_USE_RE.test('Golfview Woods Preserve')); });
  await t('status: well-sequenced property becomes WELL_SEQUENCED', () => { const p = mkProp(); const pts = G.systematicSample(p.parts, 60, 'h'); p.habitat = X.habitatFeatures(p, pts, vals(pts.length, 41, oak, 120), square); p.effort = { provisionalLabels: 12, observerDays: 3, itsObs: 0, provisionalObs: 12 }; eq(X.status(p, Object.assign({}, st, { maxProvisionalLabels: 10 }), flags()), 'WELL_SEQUENCED'); eq(X.status(p, Object.assign({}, st, { maxProvisionalLabels: 0 }), flags()), 'ELIGIBLE'); });
  await t('status: small area and easements excluded with reasons', () => { const p = mkProp(); eq(X.status(p, Object.assign({}, st, { minAreaHa: 1e6 }), flags()), 'SMALL_AREA'); p.dominantFeatClass = 'Easement'; eq(X.status(p, st, flags()), 'EASEMENT'); });

  console.log('effort');
  const obs = (id, lat, lng, extra = {}) => Object.assign({ id, location: lat + ',' + lng, positional_accuracy: 20, obscured: false, observed_on: '2025-10-0' + ((id % 9) + 1), user: { login: 'u' + (id % 3) }, taxon: { id: 100 + (id % 5), rank: 'species' }, ofvs: [] }, extra);
  await t('in-boundary counting excludes outside, obscured and imprecise records', () => { const p = mkProp(); const pull = { obs: [obs(1, 41.01, -81.49), obs(2, 41.01, -81.49), obs(3, 41.5, -81.49), obs(4, 41.01, -81.49, { obscured: true }), obs(5, 41.01, -81.49, { positional_accuracy: 5000 }), obs(6, 41.01, -81.49, { positional_accuracy: null })], total: 6, truncated: false }; const e = X.effortMetrics(p, pull, { maxAccuracyM: 500 }); eq(e.n, 3); eq(e.obscuredInBbox, 1); eq(e.lowAccuracyExcluded, 1); eq(e.accuracyUnknown, 1); });
  await t('observer-days, provisional labels (normalized), labelers, ITS field', () => { const p = mkProp(); const seq = 'ACGT'.repeat(40); const pull = { obs: [obs(1, 41.01, -81.49, { ofvs: [{ name: 'Provisional Species Name', value: 'Mycena sp. IN10' }] }), obs(4, 41.01, -81.49, { ofvs: [{ name: 'Provisional Species Name', value: '  mycena  sp. in10 ' }, { name: 'DNA Barcode ITS', value: seq }] }), obs(7, 41.01, -81.49, { observed_on: '2025-10-02', ofvs: [{ name: 'DNA Barcode ITS', value: 'short' }] })], total: 3 }; const e = X.effortMetrics(p, pull); eq(e.provisionalLabels, 1); eq(e.provisionalObs, 2); eq(e.provisionalLabelers, 1); eq(e.itsObs, 1); eq(e.observers, 1); eq(e.observerDays, 2, 'same observer + same day counts once'); });
  await t('exact rarefaction', () => { near(X.rarefy([1, 1], 1), 1, 1e-12); near(X.rarefy([1, 1, 2], 2), 1 + 1 - 0 + 0 - (1 - (2 / 4) * (1 / 3)) + 0, 1, 'sanity'); near(X.rarefy([5, 5], 10), 2, 1e-12); eq(X.rarefy([1], 2), null); near(X.rarefy([2, 1, 1], 2), (1 - (2 / 4) * (1 / 3)) + 2 * (1 - (3 / 4) * (2 / 3)), 1e-12); });

  console.log('similarity + ranking');
  await t('Bray-Curtis: identical = 1, disjoint = 0', () => { eq(X.brayCurtisSim({ a: 0.5, b: 0.5 }, { a: 0.5, b: 0.5 }), 1); eq(X.brayCurtisSim({ a: 1 }, { b: 1 }), 0); });
  await t('similarity has deterministic bootstrap interval containing the estimate', () => { const p = { id: 'p', habitat: { naturalNames: [...Array(30).fill('A'), ...Array(10).fill('B')] } }; const refs = [{ id: 'r', name: 'Ref', comp: { A: 0.6, B: 0.2, C: 0.2 } }]; const s1 = X.similarity(p, refs), s2 = X.similarity(p, refs); eq(JSON.stringify(s1), JSON.stringify(s2)); ok(s1.lo <= s1.sim + 1e-9 && s1.hi >= s1.lo); near(s1.sim, 0.8, 1e-9); eq(s1.refName, 'Ref'); });
  await t('similarity withheld when too few vegetation samples', () => { eq(X.similarity({ id: 'p', habitat: { naturalNames: ['A', 'A'] } }, [{ id: 'r', comp: { A: 1 } }]), null); });
  await t('a property is never its own nearest reference', () => { const p = { id: 'r', habitat: { naturalNames: Array(20).fill('A') } }; eq(X.similarity(p, [{ id: 'r', comp: { A: 1 } }]), null); });
  await t('Pareto ranks', () => { const items = [{ s: 0.9, e: 5 }, { s: 0.8, e: 1 }, { s: 0.7, e: 6 }, { s: 0.95, e: 9 }]; const r = X.paretoRanks(items, [{ get: (x) => x.s, dir: 1 }, { get: (x) => x.e, dir: -1 }]); eq(JSON.stringify(r), JSON.stringify([1, 1, 2, 1])); });
  await t('effort bins make near-zero differences ties', () => { eq(X.effortBin(0), X.effortBin(0.2)); ok(X.effortBin(10) > X.effortBin(2)); });

  console.log('sources');
  await t('Overpass tiles are equal-size (no V21-style 0.06° slivers)', () => { const tiles = S.overpassTiles({ s: 40.0, w: -84.6, n: 41.82, e: -80.55 }, 1.0); const h = tiles.map((x) => +(x.n - x.s).toFixed(4)); ok(Math.min(...h) > 0.5, 'min tile height ' + Math.min(...h)); eq(Math.max(...h), Math.min(...h)); });
  // fetch mocks
  const realSleep = FHX.sleep; FHX.sleep = async () => {}; FHX.HOST_INTERVAL_MS['mock.test'] = 0;
  const res = (status, body, headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: { get: (k) => headers[k] ?? null }, json: async () => body });
  const seqFetch = (list) => { let i = 0; return async () => { const r = list[Math.min(i++, list.length - 1)]; if (r instanceof Error) throw r; return r; }; };
  await t('429 with Retry-After is retried, then succeeds', async () => { const d = await FHX.fetchJSON('https://mock.test/a', { fetchImpl: seqFetch([res(429, {}, { 'Retry-After': '2' }), res(200, { ok: 1 })]) }); eq(d.ok, 1); });
  await t('persistent 502 throws (never returns empty data)', async () => { let threw = false; try { await FHX.fetchJSON('https://mock.test/b', { retries: 2, fetchImpl: seqFetch([res(502, {})]) }); } catch (e) { threw = e.kind === 'http' && e.status === 502; } ok(threw); });
  await t('network timeout retried then reported as timeout', async () => { const abortErr = Object.assign(new Error('aborted'), { name: 'AbortError' }); let kind; try { await FHX.fetchJSON('https://mock.test/c', { retries: 1, fetchImpl: seqFetch([abortErr]) }); } catch (e) { kind = e.kind; } eq(kind, 'timeout'); });
  await t('ArcGIS 200-with-error 500 retried; 400 not retried', async () => { const d = await FHX.fetchJSON('https://mock.test/d', { fetchImpl: seqFetch([res(200, { error: { code: 500, message: 'x' } }), res(200, { v: 2 })]) }); eq(d.v, 2); let calls = 0; try { await FHX.fetchJSON('https://mock.test/e', { fetchImpl: async () => { calls++; return res(200, { error: { code: 400, message: 'bad' } }); } }); } catch (e) {} eq(calls, 1); });
  await t('ArcGIS quota error (429 inside 200) waits and retries', async () => { let calls = 0; const d = await FHX.fetchJSON('https://mock.test/q', { fetchImpl: async () => (++calls === 1 ? res(200, { error: { code: 429, message: 'Too many requests', details: ['Retry after 1 sec.'] } }) : res(200, { ok: 2 })) }); eq(d.ok, 2); eq(calls, 2); });
  await t('HTTP 404 not retried', async () => { let calls = 0; try { await FHX.fetchJSON('https://mock.test/f', { fetchImpl: async () => { calls++; return res(404, {}); } }); } catch (e) {} eq(calls, 1); });
  await t('stop button aborts before the next request', async () => { const c = new AbortController(); c.abort(); let kind; try { await FHX.fetchJSON('https://mock.test/g', { signal: c.signal, fetchImpl: async () => res(200, {}) }); } catch (e) { kind = e.kind; } eq(kind, 'aborted'); });
  await t('iNat pager: truncation reported, split flag when over cap', async () => { const page = (ids, total) => res(200, { total_results: total, results: ids.map((id) => ({ id })) }); const ids = (a) => Array.from({ length: 200 }, (_, i) => a + i); const realF = FHX.fetchImpl; FHX.HOST_INTERVAL_MS['api.inaturalist.org'] = 0; FHX.fetchImpl = seqFetch([page(ids(1), 450), page(ids(201), 450)]); const r = await S.inatBbox({ s: 41, w: -82, n: 41.1, e: -81.9 }, { taxonId: 1, d1: 'a', d2: 'b', maxObs: 400 }); eq(r.obs.length, 400); ok(r.truncated); FHX.fetchImpl = seqFetch([page(ids(1), 5000)]); const s2 = await S.inatBbox({ s: 41, w: -82, n: 41.1, e: -81.9 }, { taxonId: 1, d1: 'a', d2: 'b', maxObs: 400, splitIfOver: 400 }); ok(s2.split); FHX.fetchImpl = realF; FHX.HOST_INTERVAL_MS['api.inaturalist.org'] = 1100; });
  await t('raster samples joined by locationId; missing values stay null', async () => { const realF = FHX.fetchImpl; FHX.HOST_INTERVAL_MS['di-nlcd.img.arcgis.com'] = 0; FHX.fetchImpl = async () => res(200, { samples: [{ locationId: 2, value: '41' }, { locationId: 0, value: '90' }] }); const v = await S.samplePoints('nlcd', [{ lng: 0, lat: 0 }, { lng: 1, lat: 1 }, { lng: 2, lat: 2 }]); eq(JSON.stringify(v), JSON.stringify([90, null, 41])); FHX.fetchImpl = realF; FHX.HOST_INTERVAL_MS['di-nlcd.img.arcgis.com'] = 400; });
  await t('cache TTL: stale entries are not returned', async () => { await FHX.cache.set('ttl:test', 1); ok(await FHX.cache.get('ttl:test', 1)); const rec = await FHX.cache.get('ttl:test'); rec.at = Date.now() - 3 * 86400000; eq(await FHX.cache.get('ttl:test', 1), undefined); });
  console.log('pipeline');
  const mkRun = () => { const run = P.newRun({ state: 'OH', minAreaHa: 1, minForestHa: 1 }); run.settings.conus = true; run.boundary = { shape: { rings: [sq(-82, 40.5, 1.5)] } }; run.props = A.fromPadus([padF(1, 'Alpha Woods', 'SDNR', square), padF(2, 'Beta Woods', 'SDNR', { rings: [sq(-81.3, 41.0, 0.02)] }), padF(3, 'Unknown Park', 'CITY', { rings: [sq(-81.1, 41.0, 0.02)] }), padF(4, 'Ref Forest', 'SDNR', { rings: [sq(-80.9, 41.0, 0.02)] })], 'OH'); P.applyUserMatches(run, {}); return run; };
  for (const h of ['di-nlcd.img.arcgis.com', 'lfps.usgs.gov']) FHX.HOST_INTERVAL_MS[h] = 0;
  const rasterMock = (failLandfire, failNlcd) => async (url, init) => { const body = new URLSearchParams(init.body); const n = JSON.parse(body.get('geometry')).points.length; if (url.includes('lfps') && failLandfire) return res(500, {}); if (url.includes('nlcd') && failNlcd) return res(502, {}); const v = url.includes('nlcd') ? '41' : url.includes('EVT') ? String(oak) : '121'; return res(200, { samples: Array.from({ length: n }, (_, i) => ({ locationId: i, value: v })) }); };
  await t('LANDFIRE down: NLCD habitat kept, partial not cached, similarity UNKNOWN (not low)', async () => { const run = mkRun(); const ref = run.props.find((p) => p.name === 'Ref Forest'); run.referenceIds = new Set([ref.id]); const realF = FHX.fetchImpl; FHX.fetchImpl = rasterMock(true, false); await P.measureHabitat(run, {}); FHX.fetchImpl = realF; const a = run.props.find((p) => p.name === 'Alpha Woods'); ok(a.habitat && a.habitat.forestHa > 0, 'forest from NLCD'); ok(a.habitat.layerErrors?.evt, 'evt error recorded'); eq(run.coverage.habitat.partialNoLandfire, 3); a.effort = X.effortMetrics(a, { obs: [], total: 0 }); P.rank(run); eq(run.rankBasis.useSim, false, 'no usable reference -> explicit forest-area fallback'); ok(run.rankBasis.refsSelectedUnusable === 1); });
  await t('usable reference + candidate missing LANDFIRE -> SIMILARITY_UNKNOWN', async () => { const run = mkRun(); const ref = run.props.find((p) => p.name === 'Ref Forest'); run.referenceIds = new Set([ref.id]); const realF = FHX.fetchImpl; FHX.fetchImpl = rasterMock(false, false); await P.measureHabitat(run, {}); FHX.fetchImpl = realF; const a = run.props.find((p) => p.name === 'Alpha Woods'); a.habitatRaw = Object.assign({}, a.habitatRaw, { vals: Object.assign({}, a.habitatRaw.vals, { evt: a.habitatRaw.vals.evt.map(() => null) }), layerErrors: { evt: 'x' } }); P.computeHabitat(run); for (const p of run.props) p.effort = X.effortMetrics(p, { obs: [], total: 0 }); P.rank(run); eq(run.rankBasis.useSim, true); eq(a.status, 'SIMILARITY_UNKNOWN'); eq(run.props.find((p) => p.name === 'Beta Woods').status, 'ELIGIBLE'); });
  await t('NLCD down: habitat FAILED (unknown), no forest value invented', async () => { await FHX.cache.clear(); const run = mkRun(); const realF = FHX.fetchImpl; FHX.fetchImpl = rasterMock(false, true); await P.measureHabitat(run, {}); FHX.fetchImpl = realF; P.rank(run); const a = run.props.find((p) => p.name === 'Alpha Woods'); eq(a.status, 'HABITAT_FAILED'); eq(a.habitat, undefined); });
  await t('funnel accounts for every property exactly once', async () => { const run = mkRun(); const realF = FHX.fetchImpl; FHX.fetchImpl = rasterMock(false, false); await P.measureHabitat(run, {}); FHX.fetchImpl = realF; P.rank(run); eq(run.funnel.reduce((a, f) => a + f.n, 0), run.props.length); ok(run.funnel.some((f) => f.code === 'GENERIC_NAME')); });
  await t('re-run is deterministic (same samples, same similarity)', async () => { const a1 = mkRun(), a2 = mkRun(); const realF = FHX.fetchImpl; FHX.fetchImpl = rasterMock(false, false); await FHX.cache.clear(); await P.measureHabitat(a1, {}); await FHX.cache.clear(); await P.measureHabitat(a2, {}); FHX.fetchImpl = realF; eq(JSON.stringify(a1.props.map((p) => p.habitatRaw?.pts)), JSON.stringify(a2.props.map((p) => p.habitatRaw?.pts))); });
  await t('focus area: counties and distance limit', () => { const p = mkProp(); p.county = 'Summit County'; /* TIGERweb NAME includes the suffix */ ok(X.inFocus(p, { focusCounties: 'Portage, Summit' })); ok(X.inFocus(p, { focusCounties: 'summit county' })); p.county = 'Summit'; ok(X.inFocus(p, { focusCounties: 'Portage, Summit County' })); p.county = 'Summit County'; ok(!X.inFocus(p, { focusCounties: 'Geauga' })); ok(X.inFocus(p, { focusPoint: '41.0,-81.49', focusKm: 5 })); ok(!X.inFocus(p, { focusPoint: '39.0,-84', focusKm: 50 })); eq(X.status(p, Object.assign({}, st, { focusCounties: 'Geauga' }), flags()), 'OUTSIDE_FOCUS'); });
  await t('sequenced-effort metric uses ITS/provisional records', () => { const p = { habitat: { forestHa: 200 }, effort: { observerDays: 40, itsObs: 3, provisionalObs: 5 } }; eq(X.effortDensity(p, 'observerDays'), 20); eq(X.effortDensity(p, 'sequenced'), 2.5); });
  await t('per-reference mode: each reference habitat represented in the shortlist', async () => { const run = mkRun(); const realF = FHX.fetchImpl; FHX.fetchImpl = async (url, init) => { const n = JSON.parse(new URLSearchParams(init.body).get('geometry')).points.length; const v = url.includes('nlcd') ? '41' : url.includes('EVH') ? '121' : null; return res(200, { samples: Array.from({ length: n }, (_, i) => ({ locationId: i, value: v || String(i % 2 ? oak : bm) })) }); }; await FHX.cache.clear(); await P.measureHabitat(run, {}); FHX.fetchImpl = realF; for (const p of run.props) p.effort = X.effortMetrics(p, { obs: [], total: 0 }); const ids = run.props.filter((p) => /Ref|Beta/.test(p.name)).map((p) => p.id); run.referenceIds = new Set(ids); run.settings.minSimilarity = 0; P.rank(run); ok(run.rankBasis.perReference); ok(run.shortlist.length >= 1); ok(run.shortlist.every((p) => !ids.includes(p.id) || p.status === 'ELIGIBLE')); });
  console.log('your visits (iNaturalist username)');
  await t('user observations assigned to properties; obscured not placed; days counted', () => { const ps = A.fromPadus([padF(1, 'Alpha Woods', 'SDNR', square), padF(2, 'Beta Woods', 'SDNR', { rings: [sq(-81.3, 41.0, 0.02)] })], 'OH'); const pull = { login: 'me', total: 5, obs: [{ id: 1, location: '41.01,-81.49', observed_on: '2025-10-01' }, { id: 2, location: '41.01,-81.49', observed_on: '2025-10-01' }, { id: 3, location: '41.012,-81.492', observed_on: '2025-10-08' }, { id: 4, location: '41.01,-81.49', observed_on: '2025-10-09', obscured: true }, { id: 5, location: '40.0,-80.0', observed_on: '2025-10-09' }] }; const r = A.userVisits([pull], ps); const a = r.byProp.get(ps[0].id); eq(a.obs, 3); eq(a.days, 2); eq(a.last, '2025-10-08'); ok(!r.byProp.has(ps[1].id)); eq(r.summary[0].obscured, 1); eq(r.summary[0].outside, 1); });
  await t('visited threshold and "Include anyway" override', () => { const run = P.newRun({ state: 'OH', myMinDays: 2 }); run.props = A.fromPadus([padF(1, 'Alpha Woods', 'SDNR', square), padF(2, 'Beta Woods', 'SDNR', { rings: [sq(-81.3, 41.0, 0.02)] })], 'OH'); const [a, b] = run.props; run.myVisits = { byProp: new Map([[a.id, { obs: 9, days: 3 }], [b.id, { obs: 1, days: 1 }]]) }; ok(P.isVisited({ obs: 46, days: 1 }, run.settings), 'one heavy foray counts'); ok(!P.isVisited({ obs: 46, days: 1 }, Object.assign({}, run.settings, { myMinObs: 0 }))); P.applyUserMatches(run, {}); ok(run.flags.visited.has(a.id)); ok(!run.flags.visited.has(b.id), 'single visit stays listed'); P.applyUserMatches(run, { tags: { [a.id]: { status: 'include' } } }); ok(!run.flags.visited.has(a.id), 'override wins'); });
  await t('unknown iNaturalist username gives a clear error', async () => { const realF = FHX.fetchImpl; FHX.HOST_INTERVAL_MS['api.inaturalist.org'] = 0; FHX.fetchImpl = async () => res(422, { errors: [{ message: 'Unknown user_id' }] }); let msg; try { await S.inatUserObs('nobody_zz', { s: 40, w: -82, n: 41, e: -81 }, null); } catch (e) { msg = e.message; } FHX.fetchImpl = realF; FHX.HOST_INTERVAL_MS['api.inaturalist.org'] = 1100; ok(/does not recognise the username "nobody_zz"/.test(msg), msg); });
  FHX.sleep = realSleep;

  console.log('coverage estimators (incidence data, visit-days as samples)');
  const CV = FHX.coverage, INX = require('./fixtures/inext-incidence.json');
  const incOf = (v) => ({ T: v[0], y: v.slice(1) });
  // Small worked example: T = 5 visit-days; taxa seen on 1, 1, 1, 3 and 5 of them -> U = 11, Q1 = 3, Q2 = 0.
  const tiny = { T: 5, y: [1, 1, 1, 3, 5] };
  await t('fromVisits: T counts every visit-day (empty ones too); repeats within a day count once', () => { const r = CV.fromVisits([['a', 'b', 'a'], ['a'], [], ['c']]); eq(r.T, 4); eq(JSON.stringify([...r.taxa]), JSON.stringify([['a', 2], ['b', 1], ['c', 1]])); });
  await t('stats reject impossible counts', () => { let threw = 0; for (const bad of [{ T: 3, y: [4] }, { T: 3, y: [1.5] }, { T: -1, y: [] }]) { try { CV.stats(bad); } catch (e) { threw++; } } eq(threw, 3); });
  await t('worked example: coverage, extrapolated coverage, inverse, extrapolated richness (hand arithmetic)', () => {
    // Q0 = (4/5)*3*2/2 = 2.4; A = (4*2)/(4*2+2) = 0.8; C(T) = 1 - (3/11)*0.8 (eq C.7)
    near(CV.coverage(tiny), 1 - (3 / 11) * 0.8, 1e-12);
    near(CV.coverageAt(tiny, 7), 1 - (3 / 11) * 0.8 ** 3, 1e-12); // eq C.10, t* = 2
    const r = CV.visitsToCoverage(tiny, 0.95); eq(r.method, 'extrapolation'); near(r.t, 5 + (Math.log(11 / 3) + Math.log(0.05)) / Math.log(0.8) - 1, 1e-9); near(r.t, 11.6025, 1e-4); ok(r.beyondDouble, '11.6 > 2*5');
    near(CV.coverageAt(tiny, r.t), 0.95, 1e-12, 'round trip');
    near(CV.richnessAt(tiny, 8), 5 + 2.4 * (1 - (1 - 3 / 15) ** 3), 1e-12); near(CV.richnessAt(tiny, 8), 6.1712, 1e-9);
  });
  await t('rarefied richness equals the exact mean over every subset of visit-days', () => {
    const visits = [['a', 'b'], ['a'], ['a', 'c', 'd'], ['b'], [], ['a', 'e'], ['c', 'f', 'b']], inc = CV.fromVisits(visits), T = visits.length;
    const subsets = (k, start = 0, acc = []) => (k === 0 ? [acc] : visits.slice(start).flatMap((_, i) => subsets(k - 1, start + i + 1, [...acc, start + i])));
    for (let k = 1; k < T; k++) { const ss = subsets(k), mean = ss.reduce((a, s) => a + new Set(s.flatMap((i) => visits[i])).size, 0) / ss.length; near(CV.richnessAt(inc, k), mean, 1e-10, 't=' + k); }
  });
  await t('rarefied coverage obeys 1 - C(t) = (T/U)[S(t+1) - S(t)] (eq C.9 vs the rarefaction curve)', () => { const s = CV.stats(incOf(INX.ciliates.EtoshaPan)); for (let k = 1; k < s.T - 1; k++) near(1 - CV.coverageAt(s, k), (s.T / s.U) * (CV.richnessAt(s, k + 1) - CV.richnessAt(s, k)), 1e-10, 't=' + k); });
  await t('curves are monotone and continuous at T; non-integer t interpolates', () => { const s = CV.stats(incOf(INX.ant.h1070m)); const c = CV.curve(s); ok(c.some((p) => p.t === s.T && p.method === 'observed')); for (let i = 1; i < c.length; i++) { ok(c[i].S >= c[i - 1].S - 1e-9 && c[i].C >= c[i - 1].C - 1e-12, 'monotone at ' + c[i].t); } near(CV.coverageAt(s, s.T - 1e-9), CV.coverageAt(s, s.T), 1e-6); near(CV.richnessAt(s, 10.5), (CV.richnessAt(s, 10) + CV.richnessAt(s, 11)) / 2, 1e-12); eq(c[c.length - 1].t, 2 * s.T); });
  await t('iNEXT DataInfo/AsyEst (vignette): ciliates coverage and Chao2 point estimates', () => {
    const want = { EtoshaPan: [19, 516, 216, 0.8017, 339.255], CentralNamibDesert: [17, 379, 130, 0.8425, 196.706], SouthernNamibDesert: [15, 358, 150, 0.7816, 262.067] };
    for (const [k, [T, U, S, SC, est]] of Object.entries(want)) { const s = CV.stats(incOf(INX.ciliates[k])); eq(s.T, T, k); eq(s.U, U, k); eq(s.Sobs, S, k); near(CV.coverage(s), SC, 5e-5, k); near(CV.chao2(s).est, est, 5e-4, k); }
  });
  await t('iNEXT estimateD(ant, base="coverage", level=0.985) (vignette): visit-days and richness at 98.5% coverage', () => {
    const want = { h50m: [327.165, 'rarefaction', 197.488], h500m: [342.859, 'extrapolation', 268.726], h1070m: [158.951, 'extrapolation', 123.609], h1500m: [125.959, 'rarefaction', 50.479], h2000m: [104.631, 'rarefaction', 12.910] };
    for (const [k, [tt, method, S]] of Object.entries(want)) { const inc = incOf(INX.ant[k]), r = CV.visitsToCoverage(inc, 0.985); eq(r.method, method, k); near(r.t, tt, 2e-3, k); near(CV.richnessAt(inc, r.t), S, 2e-3, k); }
  });
  await t('Chao2 s.e. and log-normal interval: classic, no-doubleton and no-undetected forms (Chao 1987 as in iNEXT ChaoRichness)', () => {
    const e = CV.chao2(incOf(INX.ciliates.EtoshaPan)); eq(e.form, 'classic'); near(e.se, 32.1937452625285, 1e-9); near(e.lcl, 290.4956289, 1e-6); near(e.ucl, 419.9279642, 1e-6);
    const z0 = CV.chao2(tiny); eq(z0.form, 'no doubletons'); near(z0.est, 7.4, 1e-12); near(z0.se, 3.556493870182915, 1e-9); near(z0.lcl, 5.2901986, 1e-6); near(z0.ucl, 24.8484771, 1e-6);
    const nu = CV.chao2({ T: 4, y: [2, 3, 4, 4] }); eq(nu.form, 'no undetected'); eq(nu.est, 4); near(nu.se, 0.34647025518913493, 1e-9); eq(nu.lcl, 4); near(nu.ucl, 4.953694135, 1e-6);
  });
  await t('edge cases: no records, one visit-day, everything seen every visit, target already met', () => {
    eq(CV.coverage({ T: 5, y: [] }), null); eq(CV.coverage({ T: 1, y: [1, 1] }), null, 'T = 1 says nothing about repeats'); eq(CV.visitsToCoverage({ T: 1, y: [1] }, 0.9), null);
    eq(CV.coverage({ T: 4, y: [4, 4] }), 1); eq(CV.chao2({ T: 4, y: [4, 4] }).est, 2);
    const r = CV.visitsToCoverage(incOf(INX.ant.h50m), 0.9); eq(r.method, 'rarefaction'); eq(r.extra, 0); ok(r.t < 599);
    let threw = false; try { CV.visitsToCoverage(tiny, 1); } catch (e) { threw = true; } ok(threw, 'coverage 1 is never reached while singletons exist');
  });
  await t('bootstrap assemblage: adjusted detection probabilities + ceil(Q0) undetected taxa (Chao et al. 2014 App. G)', () => {
    // a = (Q1/T)*A = 0.48; b = sum (Y/T)(1-Y/T)^T = 0.202752; w = a/b; p_i = (Y_i/T)(1 - w(1-Y_i/T)^T); 3 unseen at a/3
    const p = CV.bootAssemblage(tiny); eq(p.length, 8); [0.0448484848, 0.0448484848, 0.0448484848, 0.5854545455, 1, 0.16, 0.16, 0.16].forEach((v, i) => near(p[i], v, 1e-9, 'p' + i));
  });
  await t('bootstrap: deterministic per seed, finite s.e., intervals contain the estimate and stay in range', () => {
    const inc = incOf(INX.ciliates.EtoshaPan), o = { B: 100, seed: 'park-1', targets: [0.8, 0.9], ts: [10, 38] };
    const a = CV.bootstrap(inc, o), b = CV.bootstrap(inc, o); eq(JSON.stringify(a), JSON.stringify(b)); eq(a.n, 100);
    for (const [k, v] of Object.entries(a)) if (v && v.ci) { ok(v.se > 0 || k === 'extra@0.8', k + ' se'); ok(v.ci[0] <= v.est + 1e-9 && v.ci[1] >= v.est - 1e-9, k + ' contains est'); }
    ok(a.coverage.ci[1] <= 1 && a.chao2.ci[0] >= 216 && a['extra@0.9'].ci[0] >= 0);
    ok(a.chao2.se > 15 && a.chao2.se < 40, 'Chao2 bootstrap s.e. near iNEXT\'s 23.1 (vignette, B = 50): ' + a.chao2.se);
  });
  await t('summarize: Test A numbers in one call', () => {
    const r = CV.summarize(incOf(INX.ciliates.EtoshaPan), { seed: 'x', B: 50 }); eq(r.T, 19); eq(r.sobs, 216); near(r.coverage, 0.8017, 5e-5);
    eq(r.toTarget[0.8].extra, 0); near(r.toTarget[0.9].extra, 15.3238, 1e-3); ok(r.toTarget[0.9].range[0] < 15.32 && r.toTarget[0.9].range[1] > 15.32); ok(!r.toTarget[0.9].beyondDouble);
    eq(CV.summarize(tiny, { B: 0 }).toTarget[0.9].range, null);
  });
  console.log('survey data (region download, parks, visit-day tables)');
  const V = FHX.survey;
  // Fake iNaturalist: v2 observations by bbox / id_above / project_id; v1 places, histogram, species_counts.
  const fakeInat = (records, o = {}) => { const calls = []; const fn = async (url) => {
    const u = new URL(url), q = Object.fromEntries(u.searchParams); calls.push({ path: u.pathname, q });
    if (o.fail && o.fail(u, q)) return res(502, {});
    if (u.pathname === '/v2/observations') {
      const [s, w, n, e] = ['swlat', 'swlng', 'nelat', 'nelng'].map((k) => Number(q[k]));
      const inBox = records.filter((r) => { const [la, ln] = r.location.split(',').map(Number); return la >= s && la <= n && ln >= w && ln <= e && (!q.project_id || r._project === q.project_id); }).sort((a, b) => a.id - b.id);
      return res(200, { total_results: inBox.length, results: inBox.filter((r) => r.id > Number(q.id_above || 0)).slice(0, Number(q.per_page)) });
    }
    if (u.pathname === '/v1/projects/crane-hollow-fungal-diversity-survey' || u.pathname === '/v1/projects/200344') return res(200, { results: [{ id: 200344, slug: 'crane-hollow-fungal-diversity-survey', title: 'Crane Hollow Fungal Diversity Survey' }] });
    if (u.pathname === '/v1/projects/autocomplete') return res(200, { results: /crane/i.test(q.q) ? [{ id: 200344, slug: 'crane-hollow-fungal-diversity-survey', title: 'Crane Hollow Fungal Diversity Survey' }] : [] });
    if (u.pathname.startsWith('/v1/projects/')) return res(404, {});
    if (u.pathname === '/v1/places/autocomplete') return res(200, { results: [{ id: 10, name: 'Oregon', admin_level: 10, ancestor_place_ids: [97394, 1, 10] }, { id: 2816, name: 'Ohio', admin_level: 20, ancestor_place_ids: [97394, 1, 20, 2816] }, { id: 31, name: 'Ohio', admin_level: 10, ancestor_place_ids: [97394, 1, 31] }] });
    if (u.pathname === '/v1/observations/histogram') return res(200, { results: { month_of_year: { 1: 10, 2: 10, 3: 20, 4: 40, 5: 60, 6: 30, 7: 40, 8: 90, 9: 200, 10: 300, 11: 150, 12: 50 } } });
    if (u.pathname === '/v1/observations/species_counts') { const all = o.itsCounts || [], page = Number(q.page), per = Number(q.per_page); return res(200, { total_results: all.length, results: all.slice((page - 1) * per, page * per).map(([id, c]) => ({ taxon: { id }, count: c })) }); }
    return res(404, {});
  }; fn.calls = calls; return fn; };
  const ob = (id, lat, lng, x = {}) => Object.assign({ id, location: lat + ',' + lng, observed_on: '2024-09-1' + (id % 3), positional_accuracy: 30, user: { login: 'u' + (id % 4) }, taxon: { id: 500 + (id % 7), rank: 'species', name: 'Sp ' + (500 + (id % 7)), min_species_taxon_id: 500 + (id % 7) }, ofvs: [] }, x);
  const withInat = async (fake, fn) => { const rf = FHX.fetchImpl, rs = FHX.sleep; FHX.fetchImpl = fake; FHX.sleep = async () => {}; FHX.HOST_INTERVAL_MS['api.inaturalist.org'] = 0; try { return await fn(); } finally { FHX.fetchImpl = rf; FHX.sleep = rs; FHX.HOST_INTERVAL_MS['api.inaturalist.org'] = 1100; } };
  const ITS = 'ACGT'.repeat(40);
  await t('compact: provisional name wins and is normalised; varieties fold into their species; genus has no unit; ITS needs > 50 characters', () => {
    const a = V.compact(ob(1, 41, -81, { taxon: { id: 47, rank: 'genus', name: 'Mycena' }, ofvs: [{ name: 'Provisional Species Name', value: ' Mycena  sp. IN10 ' }, { name: 'DNA Barcode ITS', value: ITS }] }));
    eq(a.prov, 'Mycena sp. IN10'); eq(a.sp, null); eq(a.its, 1); eq(V.taxonKey(a), 'prov:mycena sp. in10');
    const v = V.compact(ob(2, 41, -81, { taxon: { id: 321524, rank: 'variety', name: 'Amanita muscaria guessowii', min_species_taxon_id: 48715 } })); eq(v.sp, 48715); eq(V.taxonKey(v), 'sp:48715'); eq(V.compact(ob(8, 41, -81, { taxon: { id: 321524, rank: 'variety', name: 'A. m. guessowii' } })).sp, 321524, 'missing min_species_taxon_id: own unit, not dropped');
    eq(V.taxonKey(V.compact(ob(3, 41, -81, { taxon: { id: 47, rank: 'genus', name: 'Mycena', min_species_taxon_id: 47 } }))), null);
    eq(V.compact(ob(4, 41, -81, { ofvs: [{ name: 'DNA Barcode ITS', value: 'ACGT' }] })).its, 0);
    eq(V.taxonKey(V.compact(ob(7, 41, -81, { taxon: { id: 48715, rank: 'species', name: 'Amanita muscaria', min_species_taxon_id: 48715 }, ofvs: [{ name: 'Provisional Species Name', value: 'Amanita sp. A01' }] }))), 'prov:amanita sp. a01', 'a provisional name beats a species-rank ID');
    eq(V.compact(ob(5, 41, -81, { taxon_geoprivacy: 'obscured' })).obsc, 1);
    const two = V.compact(ob(6, 41, -81, { ofvs: [{ name: 'Provisional Species Name', value: 'Zeta sp. 2' }, { name: 'Provisional Species Name', value: 'Alpha sp. 1' }] })); eq(two.prov, 'Alpha sp. 1'); eq(two.nProv, 2);
  });
  await t('lichen flag: taxon in or under a lichenized order or basidiolichen genus; stinkhorns and unplaced records are not', () => {
    eq(V.compact(ob(1, 41, -81, { taxon: { id: 117951, rank: 'genus', name: 'Flavoparmelia', ancestor_ids: [48460, 47170, 48250, 372740, 54743, 952186, 48327, 117951] } })).lich, 1, 'Lecanorales');
    eq(V.compact(ob(2, 41, -81, { taxon: { id: 175541, rank: 'genus', name: 'Multiclavula', ancestor_ids: [48460, 47170, 47169, 492000, 50814, 175541] } })).lich, 1, 'basidiolichen genus itself');
    eq(V.compact(ob(3, 41, -81, { taxon: { id: 129993, rank: 'genus', name: 'Pseudocolus', ancestor_ids: [48460, 47170, 47169, 492000, 50814, 891028, 48708, 129993] } })).lich, 0, 'Phallales');
    eq(V.compact(ob(4, 41, -81, { taxon: { id: 54743, rank: 'class', name: 'Lecanoromycetes', ancestor_ids: [48460, 47170, 48250, 372740, 54743] } })).lich, 0, 'above order: not flagged');
    eq(V.LICHEN_IDS.size, V.LICHEN_TAXA.length, 'no duplicate ids'); ok(V.FIELDS.includes('taxon.ancestor_ids'));
  });
  // Region: dense park A (900 records), sparse park B, records far from both parks, and project tags.
  const parkA = { s: 41.0, w: -81.5, n: 41.02, e: -81.48 }, farBox = { s: 41.3, w: -81.2, n: 41.35, e: -81.15 };
  const regionRecs = []; let rid = 1;
  for (let i = 0; i < 900; i++) regionRecs.push(ob(rid++, 41.001 + (i % 30) * 0.0006, -81.499 + Math.floor(i / 30) * 0.0006, { _project: i % 2 ? 'p1' : 'p2' }));
  for (let i = 0; i < 40; i++) regionRecs.push(ob(rid++, 41.001 + i * 0.0004, -81.299, { _project: 'p1' }));
  for (let i = 0; i < 300; i++) regionRecs.push(ob(rid++, 41.31 + (i % 10) * 0.003, -81.19 + Math.floor(i / 10) * 0.001));
  const keepAB = [parkA, { s: 41.0, w: -81.3, n: 41.02, e: -81.28 }], region = { s: 40.95, w: -81.55, n: 41.4, e: -81.1 };
  await t('download: quadtree skips boxes with no park, gets every park record once with no per-park cap, then reruns from cache', async () => {
    await FHX.cache.clear(); const fake = fakeInat(regionRecs);
    const r = await withInat(fake, () => V.download({ bbox: region, keep: keepAB, taxonId: 47170, leafCap: 300, maxDepth: 6 }));
    const ids = new Set(r.recs.map((x) => x.id)); eq(ids.size, r.recs.length, 'no duplicates');
    ok(regionRecs.slice(0, 940).every((x) => ids.has(x.id)), 'all 940 park-area records present'); ok(!regionRecs.slice(940).some((x) => ids.has(x.id)), 'far-away box never fetched'); ok(!r.truncated); eq(r.failed.length, 0);
    ok(fake.calls.every((c) => c.q.fields.includes('taxon.min_species_taxon_id')));
    const n1 = fake.calls.length, again = await withInat(fake, () => V.download({ bbox: region, keep: keepAB, taxonId: 47170, leafCap: 300, maxDepth: 6 }));
    eq(fake.calls.length, n1, 'rerun made no requests'); eq(again.recs.length, r.recs.length); eq(again.cachedLeaves, again.leaves);
    // one leaf holding all 900 records of park A: paged by id_above in 5 requests (4 x 200 + 100), no cap
    const f2 = fakeInat(regionRecs), one = await withInat(f2, () => V.download({ bbox: parkA, taxonId: 9, leafCap: 5000 }));
    eq(one.recs.length, 900); eq(one.pages, 5); eq(JSON.stringify(f2.calls.map((c) => Number(c.q.id_above))), JSON.stringify([0, 200, 400, 600, 800]));
  });
  await t('download: project filter, safety limit reported as truncation (partial leaf not cached), failed box reported and others kept', async () => {
    await FHX.cache.clear(); let fake = fakeInat(regionRecs);
    const p = await withInat(fake, () => V.download({ bbox: region, taxonId: 1, projectId: 'p1', leafCap: 5000 })); eq(p.recs.length, 450 + 40); ok(fake.calls.every((c) => c.q.project_id === 'p1'));
    await FHX.cache.clear(); fake = fakeInat(regionRecs);
    const tr = await withInat(fake, () => V.download({ bbox: region, keep: keepAB, taxonId: 2, leafCap: 5000, maxObs: 400 })); ok(tr.truncated); ok(tr.recs.length >= 400 && tr.recs.length < 940);
    const n = fake.calls.length; await withInat(fake, () => V.download({ bbox: region, keep: keepAB, taxonId: 2, leafCap: 5000, maxObs: 400 })); ok(fake.calls.length > n, 'partial leaf was not cached');
    await FHX.cache.clear(); fake = fakeInat(regionRecs, { fail: (u, q) => Number(q.swlng) > -81.35 });
    const f = await withInat(fake, () => V.download({ bbox: region, keep: keepAB, taxonId: 3, leafCap: 300 })); ok(f.failed.length >= 1); ok(regionRecs.slice(0, 900).every((x) => f.recs.some((y) => y.id === x.id)), 'park A complete despite the failure elsewhere');
  });
  const propsAB = A.fromPadus([padF(1, 'Alpha Woods', 'SDNR', { rings: [sq(-81.5, 41.0, 0.02)] }), padF(2, 'Beta Woods', 'SDNR', { rings: [sq(-81.3, 41.0, 0.02)] })], 'OH');
  await t('assign: outside, obscured (counted near the park, never placed), low accuracy, unknown accuracy, no location', () => {
    const recs = [ob(1, 41.01, -81.49), ob(2, 41.01, -81.49, { obscured: true }), ob(3, 41.01, -81.49, { positional_accuracy: 900 }), ob(4, 41.01, -81.49, { positional_accuracy: null }), ob(5, 41.5, -81.0), ob(6, 41.01, -81.29), { id: 7, location: null }].map(V.compact);
    const a = V.assign(recs, propsAB); eq(JSON.stringify(a.totals), JSON.stringify({ records: 7, obscured: 1, noLocation: 1, outside: 1, lowAccuracy: 1, placed: 3 }));
    const A0 = a.byPark.get(propsAB[0].id); eq(A0.recs.length, 2); eq(A0.obscuredNear, 1); eq(A0.lowAccuracy, 1); eq(A0.accuracyUnknown, 1); eq(a.byPark.get(propsAB[1].id).recs.length, 1);
  });
  await t('park table: visit-day = observer + date; visit-days with no species still count; incidence agrees with the species list and a brute recount', () => {
    const R = (id, u, d, x = {}) => V.compact(ob(id, 41.01, -81.49, Object.assign({ user: { login: u }, observed_on: d }, x)));
    const sp = (tid) => ({ taxon: { id: tid, rank: 'species', name: 'S' + tid, min_species_taxon_id: tid } }), genus = { taxon: { id: 9, rank: 'genus', name: 'G' } };
    const recs = [R(1, 'a', '2023-09-01', sp(1)), R(2, 'a', '2023-09-01', sp(1)), R(3, 'a', '2023-09-01', sp(2)), R(4, 'b', '2023-09-01', sp(1)), R(5, 'a', '2023-10-05', genus), R(6, 'c', '2024-09-20', Object.assign(sp(3), { ofvs: [{ name: 'DNA Barcode ITS', value: ITS }] })), R(7, 'c', '2024-09-20', Object.assign({}, genus, { ofvs: [{ name: 'Provisional Species Name', value: 'G sp. X' }, { name: 'DNA Barcode ITS', value: ITS }] })), R(8, 'd', null, sp(4)), R(9, 'b', '2024-05-02', { taxon: { id: 77, rank: 'variety', name: 'S1 var. v', min_species_taxon_id: 1 } })];
    const tb = V.parkTable(recs);
    eq(tb.records, 8); eq(tb.noDate, 1); eq(tb.visitDays, 5); eq(tb.observers, 3); eq(tb.keyedRecords, 7); eq(tb.inc.T, 5, 'the genus-only visit counts');
    eq(JSON.stringify(tb.taxa.map((x) => [x.key, x.visitDays])), JSON.stringify([['sp:1', 3], ['prov:g sp. x', 1], ['sp:2', 1], ['sp:3', 1]]));
    eq(JSON.stringify(tb.inc.y.slice().sort()), JSON.stringify(tb.taxa.map((x) => x.visitDays).sort()));
    eq(tb.taxa[0].name, 'S1', 'species name preferred over the variety'); eq(tb.incSeq.T, 1); eq(JSON.stringify(tb.incSeq.y), '[1,1]'); eq(tb.sequencingVisitDays, 1);
    eq(tb.months[8].visitDays, 3); eq(JSON.stringify(tb.months[8].years), JSON.stringify({ 2023: 2, 2024: 1 })); eq(tb.months[4].visitDays, 1);
    const L = (id, u, d, x) => Object.assign(R(id, u, d, x), { lich: 1 });
    const withL = recs.concat([L(20, 'e', '2024-06-01', sp(30)), L(21, 'a', '2023-09-01', sp(31))]);
    const on = V.parkTable(withL), off = V.parkTable(withL, { lichens: false });
    eq(on.lichenRecords, 2); eq(off.lichenRecords, 2); ok(on.lichensIncluded && !off.lichensIncluded); eq(on.visitDays, 6); eq(on.taxa.length, 6);
    eq(off.visitDays, 5, 'lichen-only visit-day gone'); eq(off.taxa.length, 4); eq(JSON.stringify(off.inc), JSON.stringify(tb.inc), 'identical to never having recorded them');
    const brute = new Map(); for (const r of recs) if (r.d && V.taxonKey(r)) { const k = V.taxonKey(r); if (!brute.has(k)) brute.set(k, new Set()); brute.get(k).add(r.u + r.d); } eq(JSON.stringify([...brute.values()].map((s) => s.size).sort()), JSON.stringify(tb.inc.y.slice().sort()));
  });
  await t('spread: records only in the west half -> that half plus the search radius is visited', () => {
    const p = propsAB[0], recs = []; for (let i = 0; i < 20; i++) for (let j = 0; j < 10; j++) recs.push({ lat: 41.0005 + i * 0.001, lng: -81.4995 + j * 0.001 });
    // records span longitudes -81.4995..-81.4905; the 250 m radius (0.003 deg at 41 N) reaches -81.4875, i.e. 62.5% of the park's width
    const s = V.spread(p, recs); ok(s.n >= 10, 'n=' + s.n); near(s.share, 0.625, 0.08); const one = [{ lat: 41.01, lng: -81.49 }], s1 = V.spread(p, one); ok(s1.visited > 0); for (const [la, ln, v] of s1.points) { const d = FHX.km({ lat: la, lng: ln }, one[0]); if (Math.abs(d - 0.25) > 0.002) eq(v, d <= 0.25 ? 1 : 0, 'point at ' + d.toFixed(3) + ' km'); } eq(s.points.length, s.n); eq(V.spread(p, []).share, 0);
  });
  await t('fruiting months from the state histogram; seasonal gaps named', () => {
    const f = V.fruitingMonths([10, 10, 20, 40, 60, 30, 40, 90, 200, 300, 150, 50]); eq(JSON.stringify(f.months), '[5,8,9,10,11,12]', 'May 6%, Dec exactly 5% in; Apr and Jul 4% out'); near(f.shares[9], 0.3, 1e-12);
    const table = { months: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, visitDays: 0, years: {} })) }; table.months[8] = { month: 9, visitDays: 4, years: { 2023: 3, 2024: 1 } }; table.months[9] = { month: 10, visitDays: 1, years: { 2024: 1 } };
    const s = V.seasonal(table, f); eq(JSON.stringify(s.neverVisited), '[5,8,11,12]'); eq(JSON.stringify(s.oneYearOnly), JSON.stringify([{ month: 10, year: 2024 }])); eq(s.minYears, 0);
  });
  await t('sequencing priority: unsequenced-in-state first, unknown counts last (never zero), well-sequenced flagged', () => {
    const table = { taxa: [{ key: 'sp:1', kind: 'species', name: 'A', taxonId: 1, its: 0, visitDays: 5 }, { key: 'sp:2', kind: 'species', name: 'B', taxonId: 2, its: 0, visitDays: 1 }, { key: 'sp:3', kind: 'species', name: 'C', taxonId: 3, its: 2, visitDays: 1 }, { key: 'prov:x', kind: 'provisional', name: 'X', taxonId: null, its: 0, visitDays: 2 }, { key: 'sp:4', kind: 'species', name: 'D', taxonId: 4, its: 0, visitDays: 3 }] };
    const r = V.sequencingPriority(table, new Map([[1, 25], [4, 3]])); eq(JSON.stringify(r.list.map((x) => [x.name, x.stateITS, x.wellSequenced])), JSON.stringify([['B', 0, false], ['D', 3, false], ['A', 25, true], ['X', null, false]]));
    eq(r.sequencedHere, 1); near(r.shareSequenced, 0.2, 1e-12); eq(r.noneInState, 1); ok(V.sequencingPriority(table, null).list.every((x) => x.stateITS === null), 'failed statewide query -> unknown');
  });
  await t('statewide context: state place by admin level (not a same-name county or a guessed id), histogram, paged ITS counts', async () => {
    await FHX.cache.clear(); const its = Array.from({ length: 1203 }, (_, i) => [1000 + i, i % 9]), fake = fakeInat([], { itsCounts: its });
    await withInat(fake, async () => {
      eq((await V.statePlace('Ohio')).id, 31); const h = await V.monthHistogram(31, 47170); eq(h.length, 12); eq(h[9], 300);
      const c = await V.stateITSCounts(31, 47170); eq(c.species, 1203); ok(c.complete); eq(c.counts.get(1005), 5);
      const sc = fake.calls.filter((x) => x.path.endsWith('species_counts')); eq(sc.length, 3); ok(sc.every((x) => 'field:DNA Barcode ITS' in x.q && x.q.place_id === '31'));
      let threw = false; try { await V.statePlace('Atlantis'); } catch (e) { threw = /no state or province place/.test(e.message); } ok(threw);
    });
  });
  await t('project from URL, slug, id or name; unknown project is a clear error', async () => {
    await FHX.cache.clear(); const fake = fakeInat([]);
    await withInat(fake, async () => {
      for (const x of ['https://www.inaturalist.org/projects/crane-hollow-fungal-diversity-survey?tab=obs', 'crane-hollow-fungal-diversity-survey', '200344', 'Crane Hollow survey']) eq((await V.resolveProject(x)).id, 200344, x);
      let msg; try { await V.resolveProject('no-such-project'); } catch (e) { msg = e.message; } ok(/no project matching/.test(msg), msg);
    });
  });
  await t('measure: end to end on two parks; failed statewide queries leave Test B/C data empty, not zero', async () => {
    await FHX.cache.clear(); FHX.cache.set('taxon:Fungi', { id: 47170, name: 'Fungi', rank: 'kingdom' });
    const extra = [ob(5001, 41.01, -81.29, { ofvs: [{ name: 'DNA Barcode ITS', value: ITS }] }), ob(5002, 41.01, -81.29, { obscured: true })];
    const run = P.newRun({ state: 'OH' }); run.boundary = { name: 'Ohio', shape: { rings: [sq(-82, 40.5, 1.5)] } }; run.props = A.fromPadus([padF(1, 'Alpha Woods', 'SDNR', { rings: [sq(-81.5, 41.0, 0.02)] }), padF(2, 'Beta Woods', 'SDNR', { rings: [sq(-81.3, 41.0, 0.02)] }), padF(3, 'Unknown Park', 'CITY', { rings: [sq(-81.2, 41.31, 0.02)] })], 'OH');
    const fake = fakeInat(regionRecs.concat(extra), { itsCounts: [[500, 4], [501, 0]] });
    const info = await withInat(fake, () => V.measure(run, {}));
    eq(info.parksConsidered, 2, 'generic name skipped'); eq(info.statePlace.id, 31); eq(JSON.stringify(info.fruiting.months), '[5,8,9,10,11,12]'); eq(info.errors.length, 0);
    const [a, b] = run.props; eq(a.survey.records, 900); eq(b.survey.records, 41); eq(b.survey.obscuredNear, 1); eq(b.survey.itsRecords, 1); ok(a.survey.spread.share > 0.5); ok(!a.survey.incomplete);
    eq(a.survey.inc.T, a.survey.visitDays); ok(a.survey.seasonal.neverVisited.includes(5)); eq(a.survey.sequencing.list.find((x) => x.taxonId === 501).stateITS, 0);
    ok(!fake.calls.some((c) => c.path === '/v2/observations' && Number(c.q.swlat) > 41.25), 'the generic park\'s area was not downloaded');
    const cov = FHX.coverage.summarize(a.survey.inc, { B: 0 }); eq(cov.T, a.survey.visitDays); eq(cov.sobs, a.survey.taxa.length);
    // lichen switch: flag some of park A's records, flip the setting, retabulate without downloading
    for (const r of run.surveyRecs.get(a.id).recs) if (r.id % 5 === 0) r.lich = 1;
    const nCalls = fake.calls.length; V.tabulate(run); const withAll = a.survey.records; run.settings.includeLichens = false; V.tabulate(run);
    eq(withAll, 900); eq(a.survey.records, 720); eq(a.survey.lichenRecords, 180); ok(!a.survey.lichensIncluded); eq(fake.calls.length, nCalls, 'no new requests');
    await FHX.cache.clear(); FHX.cache.set('taxon:Fungi', { id: 47170, name: 'Fungi', rank: 'kingdom' });
    const run2 = P.newRun({ state: 'OH' }); run2.boundary = run.boundary; run2.props = A.fromPadus([padF(1, 'Alpha Woods', 'SDNR', { rings: [sq(-81.5, 41.0, 0.02)] })], 'OH');
    const info2 = await withInat(fakeInat(regionRecs, { fail: (u) => u.pathname.startsWith('/v1/') }), () => V.measure(run2, {}));
    eq(info2.errors.length, 1); ok(/State place/.test(info2.errors[0])); eq(run2.props[0].survey.seasonal, null); ok(run2.props[0].survey.sequencing.list.every((x) => x.stateITS === null)); eq(run2.props[0].survey.records, 900);
  });

  console.log('returns (is it still worth going back?)');
  const RT = FHX.returns;
  const cr = (id, u, d, sp, x = {}) => Object.assign({ id, u, d, sp, prov: null, its: 0, lich: 0 }, x);
  await t('firsts: first record of each taxon in the area by date (ties to lower id), first ITS separately, lichens optional', () => {
    const recs = [cr(5, 'a', '2020-05-01', 1), cr(3, 'b', '2020-05-01', 1), cr(1, 'a', '2021-01-01', 1, { its: 1 }), cr(2, 'a', '2019-01-01', 2, { lich: 1 }), cr(4, 'a', null, 3), cr(6, 'c', '2022-01-01', null, { prov: 'X sp. 1', its: 1 })];
    const f = RT.firsts(recs); eq(f.any.get('sp:1').id, 3); eq(f.its.get('sp:1').id, 1); eq(f.any.get('sp:2').id, 2); ok(!f.any.has('sp:3'), 'undated skipped'); eq(f.its.get('prov:x sp. 1').id, 6); eq(f.from, '2019-01-01');
    ok(!RT.firsts(recs, { lichens: false }).any.has('sp:2'));
  });
  await t('visits and effort kinds: all, foray (>= 5 species), sequencing (>= 1 ITS record)', () => {
    const recs = [1, 2, 3, 4, 5].map((s, i) => cr(10 + i, 'a', '2025-09-01', s)).concat([cr(20, 'b', '2025-09-02', 1, { its: 1 }), cr(21, 'c', '2025-09-03', 9)]);
    const vs = RT.visits(recs, RT.firsts(recs)); eq(vs.length, 3); eq(vs[0].date, '2025-09-03', 'newest first');
    eq(vs.filter((v) => RT.qualifies(v, 'all')).length, 3); eq(vs.filter((v) => RT.qualifies(v, 'foray')).length, 1); eq(vs.filter((v) => RT.qualifies(v, 'sequencing')).length, 1); eq(vs.filter((v) => RT.qualifies(v, 'foray', 1)).length, 3);
    eq(vs.find((v) => v.login === 'a').newArea, 5); eq(vs.find((v) => v.login === 'b').newArea, 0); eq(vs.find((v) => v.login === 'b').newSeq, 1);
  });
  await t('park returns: latest N qualifying visit-days inside the year limit; the N before them; prior visit-days', () => {
    const recs = []; let id = 1;
    for (let y = 2018; y <= 2026; y++) for (let m = 1; m <= 9; m++) recs.push(cr(id++, 'u' + m, y + '-0' + m + '-15', 1000 * y + m));
    const r = RT.parkReturns(recs, RT.firsts(recs), { returnsEffort: 'all', returnsVisits: 10, returnsMaxYears: 3 }, '2026-12-04');
    eq(r.effort, 10); eq(r.to, '2026-09-15'); eq(r.from, '2025-09-15', '9 visit-days in 2026 + 1 from 2025'); eq(r.newArea, 10); eq(r.previous.effort, 27, 'the 3 years before the cutoff: 2021-2023'); eq(r.previous.to, '2023-09-15'); eq(r.previous.from, '2021-01-15');
    const nocap = RT.parkReturns(recs, RT.firsts(recs), { returnsEffort: 'all' }, '2026-12-04'); eq(nocap.effort, 27, 'default: every qualifying visit in 3 years'); eq(nocap.trend.general.direction, 'steady'); eq(r.cutoff, '2023-12-04'); eq(r.priorDays, 9 * 6 - 0, 'visit-days before the cutoff (2018-2023)'); eq(r.allDays, 81);
    const old = RT.parkReturns(recs.filter((x) => x.d < '2022'), RT.firsts(recs), { returnsEffort: 'all', returnsVisits: 10, returnsMaxYears: 3 }, '2026-12-04'); eq(old.effort, 0, 'nothing recent'); eq(old.previous.effort, 9, 'only 2021 is inside the earlier 3 years'); eq(old.trend.general, null);
    eq(RT.parkReturns(recs, RT.firsts(recs), { returnsEffort: 'all', returnsVisits: 10, returnsMaxYears: 3 }, '2024-03-01').to, '2024-02-15', 'asOf in the past');
  });
  await t('trend: per-visit finds now vs the 3 years before; falling = under half; needs 5 visits in each', () => {
    const recs = []; let id = 1;
    for (let i = 0; i < 20; i++) recs.push(cr(id++, 'a' + i, '2022-0' + (1 + (i % 9)) + '-1' + (i % 10), 100 + i)); // 20 visits, each a new taxon
    for (let i = 0; i < 20; i++) recs.push(cr(id++, 'b' + i, '2025-0' + (1 + (i % 9)) + '-1' + (i % 10), i < 3 ? 900 + i : 100)); // 3 new in 20
    const r = RT.parkReturns(recs, RT.firsts(recs), { returnsEffort: 'all' }, '2026-12-04');
    near(r.trend.general.was, 1, 1e-12); near(r.trend.general.now, 0.15, 1e-12); eq(r.trend.general.direction, 'falling'); eq(r.trend.seq.direction, 'steady', 'no sequencing either period');
    const thin = RT.parkReturns(recs.slice(0, 24), RT.firsts(recs), { returnsEffort: 'all' }, '2026-12-04'); eq(thin.trend.general, null, 'only 4 recent visits');
  });
  await t('baseline: pooled over lightly visited parks; falls back to all parks and says so', () => {
    const rets = [{ priorDays: 300, effort: 30, newArea: 3, newSeq: 0 }, { priorDays: 5, effort: 12, newArea: 12, newSeq: 3 }, { priorDays: 0, effort: 8, newArea: 4, newSeq: 1 }];
    const b = RT.baseline(rets); eq(b.basis, 'lightly visited parks'); eq(b.effort, 20); near(b.general, 16 / 20, 1e-12); near(b.seq, 4 / 20, 1e-12); eq(b.parks, 2);
    const f = RT.baseline(rets, { minBaselineEffort: 25 }); ok(/^all parks/.test(f.basis)); eq(f.effort, 50); near(f.general, 19 / 50, 1e-12);
  });
  await t('rating bar: shrunk toward the fresh-place rate, capped at 100; a park cools only with enough empty visits', () => {
    const base = { general: 0.5, seq: 0.1 };
    const fresh = RT.score({ effort: 0, newArea: 0, newSeq: 0 }, base, { returnsPrior: 20 }); eq(fresh.score, 100); eq(fresh.label, 'still hot'); ok(fresh.fewVisits);
    const few = RT.score({ effort: 4, newArea: 0, newSeq: 0 }, base, { returnsPrior: 20 }); near(few.general, 100 * (20 * 0.5) / 24 / 0.5, 1e-9); near(few.score, 100 * 20 / 24, 1e-9); eq(few.label, 'still hot');
    const mined = RT.score({ effort: 30, newArea: 3, newSeq: 0 }, base, { returnsPrior: 20 }); near(mined.general, 100 * ((3 + 10) / 50) / 0.5, 1e-9); near(mined.seq, 100 * ((0 + 2) / 50) / 0.1, 1e-9); near(mined.score, (52 + 40) / 2, 1e-9); eq(mined.label, 'cooling');
    const cold = RT.score({ effort: 200, newArea: 2, newSeq: 0 }, base); near(RT.score({ effort: 30, newArea: 0, newSeq: 0 }, base, { returnsPrior: 20 }).score, 40, 1e-9, 'floor 100*k/(N+k) with a 30-visit window'); ok(cold.score < 25, String(cold.score)); eq(cold.label, 'cold');
    eq(RT.score({ effort: 30, newArea: 30, newSeq: 10 }, base).score, 100, 'better than fresh places is still 100');
    const noSeq = RT.score({ effort: 30, newArea: 3, newSeq: 0 }, { general: 0.5, seq: 0 }); eq(noSeq.seq, null); near(noSeq.score, noSeq.general, 1e-12);
    near(RT.score({ effort: 30, newArea: 3, newSeq: 0 }, base, { returnsWeightSeq: 1, returnsPrior: 20 }).score, mined.seq, 1e-9);
  });
  await t('every visit is scored on the plain rate (no presumed-hot prior); forays keep the prior', () => {
    const base = { general: 0.5, seq: 0.1 };
    const raw = RT.score({ mode: 'all', effort: 4, newArea: 0, newSeq: 0 }, base); eq(raw.prior, 0); eq(raw.score, 0, 'four empty visits: plain rate 0'); eq(raw.label, 'cold');
    const half = RT.score({ mode: 'all', effort: 20, newArea: 5, newSeq: 1 }, base); near(half.general, 50, 1e-9); near(half.seq, 50, 1e-9);
    const none = RT.score({ mode: 'all', effort: 0, newArea: 0, newSeq: 0 }, base); eq(none.score, null); eq(none.label, 'no visits');
    const foray = RT.score({ mode: 'foray', effort: 4, newArea: 0, newSeq: 0 }, base); eq(foray.prior, 10); near(foray.score, 100 * 10 / 14, 1e-9);
    eq(RT.score({ mode: 'all', effort: 4, newArea: 0, newSeq: 0 }, base, { returnsPrior: 10 }).prior, 10, 'an explicit prior still wins');
  });
  await t('measure: a mined park cools, a fresh one stays hot, the effort kind changes what counts', () => {
    const recs = []; let id = 1; const busy = [], quiet = [];
    for (let i = 0; i < 400; i++) { const d = '20' + String(16 + Math.floor(i / 40)).padStart(2, '0') + '-0' + (1 + (i % 9)) + '-1' + (i % 10); const r = cr(id++, 'b' + (i % 7), d, 1 + (i % 15), { its: i % 50 === 0 ? 1 : 0 }); busy.push(r); }
    for (let i = 0; i < 40; i++) { const r = cr(id++, 'q' + (i % 3), '2025-0' + (1 + (i % 9)) + '-2' + (i % 10), 500 + i, { its: i % 4 === 0 ? 1 : 0 }); quiet.push(r); }
    const pB = { id: 'B', name: 'Busy' }, pQ = { id: 'Q', name: 'Quiet' };
    const run = { settings: { returnsEffort: 'all' }, surveyAll: busy.concat(quiet), surveyParks: [pB, pQ], surveyRecs: new Map([['B', { recs: busy }], ['Q', { recs: quiet }]]) };
    const info = RT.measure(run, '2026-12-04'); eq(info.baseline.basis, 'lightly visited parks'); eq(info.baseline.effort, 40, 'quiet park, all its visits'); eq(info.areaTaxa, 55);
    ok(pB.returns.rating.score < pQ.returns.rating.score, pB.returns.rating.score + ' < ' + pQ.returns.rating.score); eq(pQ.returns.rating.score, 100); eq(pB.returns.newArea, 0, 'busy park keeps refinding its 15 species');
    run.settings.returnsEffort = 'sequencing'; RT.measure(run, '2026-12-04'); ok(pB.returns.effort < 20 && pB.returns.effort > 0, 'only ITS visit-days count: ' + pB.returns.effort); eq(pB.returns.mode, 'sequencing');
  });

  await t('helpers: lgamma and normal quantile', () => { near(CV.lgamma(10), Math.log(362880), 1e-12); near(CV.lgamma(1001), 5912.128178488163, 1e-8); near(CV.qnorm(0.975), 1.959963984540054, 1e-8); near(CV.qnorm(0.005), -2.5758293035489, 1e-8); });

  console.log('Canada (CPCAD + OpenStreetMap parks, census divisions)');
  {
    const K = FHX.canada, ring = (x, y, d) => sq(x, y, d);
    await t('provinces: codes do not collide with US states; PRUID kept apart from FIPS', () => { const us = new Set(S.STATES.map((s) => s[0])); for (const [c] of K.PROVINCES) ok(!us.has(c), c + ' collides'); eq(K.PROVINCES.length, 13); ok(K.isCanada('ON') && !K.isCanada('OH')); eq(K.province('QC').pruid, '24'); eq(K.province('ON').loc, 9); });
    await t('CPCAD record -> PAD-US-like feature; private land counts as an easement', () => {
      const f = K.cpcadFeature({ id: 7, n: 'Rattray Marsh Conservation Area', m: 'Credit Valley Conservation Authority', ot: 8, gt: 2, t: 'Conservation Area', ha: 38.4, r: [ring(-79.6, 43.5, 0.01)] });
      eq(f.a.Unit_Nm, 'Rattray Marsh Conservation Area'); eq(f.a.FeatClass, 'Fee'); near(f.a.GIS_Acres, 94.89, 0.01); eq(f.a.Own_Type, 'Non-profit organizations');
      eq(K.cpcadFeature({ id: 8, n: 'X Natural Area Under Private Stewardship', ot: 6, r: [ring(-73, 45, 0.01)] }).a.FeatClass, 'Easement');
      eq(K.cpcadFeature({ id: 9, n: 'No shape', r: [] }).shape, null);
    });
    await t('CPCAD names in capitals shown in normal case; mixed case untouched', () => {
      eq(K.nameCase('MOUNT SEYMOUR PARK'), 'Mount Seymour Park'); eq(K.nameCase('CYPRESS PARK'), 'Cypress Park'); eq(K.nameCase('PINECONE BURKE PARK'), 'Pinecone Burke Park');
      eq(K.nameCase('MCDONALD CREEK PARK'), 'McDonald Creek Park'); eq(K.nameCase("O'HARA LAKE"), "O'Hara Lake"); eq(K.nameCase('SAINT-JEAN-DE-MATHA RESERVE'), 'Saint-Jean-de-Matha Reserve');
      eq(K.nameCase('LAKE OF THE WOODS'), 'Lake of the Woods'); eq(K.nameCase('THE PINES'), 'The Pines'); eq(K.nameCase('CATHEDRAL PARK II'), 'Cathedral Park II');
      eq(K.nameCase('Rattray Marsh Conservation Area'), 'Rattray Marsh Conservation Area'); eq(K.nameCase('Parc du Mont-Royal'), 'Parc du Mont-Royal'); eq(K.nameCase(''), ''); eq(K.nameCase(null), '');
      eq(K.cpcadFeature({ id: 1, n: 'MOUNT SEYMOUR PARK', m: 'BC PARKS', r: [ring(-123, 49.3, 0.01)] }).a.Unit_Nm, 'Mount Seymour Park');
    });
    await t('OSM merge: inside CPCAD -> alias; same park tagged twice -> one; separate park -> added; unnamed and generic skipped', () => {
      const props = A.fromPadus([K.cpcadFeature({ id: 1, n: 'Dundas Valley Conservation Area', m: 'Hamilton CA', ot: 8, r: [ring(-80.0, 43.2, 0.04)] })], 'ON');
      const osm = [
        { id: 'w1', n: 'Dundas Valley', k: 'nature_reserve', r: [ring(-79.995, 43.205, 0.035)] },  // inside CPCAD, similar size
        { id: 'w6', n: 'Sulphur Springs', k: 'park', r: [ring(-79.99, 43.21, 0.005)] },          // small park inside CPCAD: its own place
        { id: 'r2', n: 'High Park', k: 'park', r: [ring(-79.47, 43.64, 0.012)] },                  // new
        { id: 'w3', n: 'High Park', k: 'protected_area', r: [ring(-79.4699, 43.6401, 0.0118)] },   // same park, smaller polygon
        { id: 'w4', n: '', k: 'park', r: [ring(-79.3, 43.7, 0.01)] },                               // unnamed
        { id: 'w5', n: 'Parc', k: 'park', r: [ring(-73.6, 45.5, 0.01)] },                           // generic French name
      ];
      const { props: out, report } = K.mergeOsm(props, osm, 'ON');
      eq(out.length, 3, 'CPCAD park + High Park + nested Sulphur Springs'); eq(report.aliased, 2); eq(report.added, 2); eq(report.nested, 1); eq(report.unnamed, 2);
      ok(out[0].aliases.includes('Dundas Valley')); const hp = out.find((p) => p.name === 'High Park'); eq(hp.source, 'OSM'); ok(hp.osmIds.includes('r2') && hp.osmIds.includes('w3'), 'larger kept, smaller aliased');
    });
    await t('OSM merge is order-independent (largest first)', () => {
      const a = [{ id: 'w3', n: 'High Park', k: 'protected_area', r: [ring(-79.4699, 43.6401, 0.0118)] }, { id: 'r2', n: 'High Park', k: 'park', r: [ring(-79.47, 43.64, 0.012)] }];
      const x = K.mergeOsm([], a, 'ON').props, y = K.mergeOsm([], a.slice().reverse(), 'ON').props; eq(x.length, 1); eq(x[0].id, y[0].id); eq(x[0].id, 'O-ON-r2');
    });
    await t('tile choice: named divisions, or divisions whose bbox meets the area', () => {
      const index = { cds: [{ uid: '3506', name: 'Ottawa', bbox: [-76.36, 44.96, -75.24, 45.54] }, { uid: '3509', name: 'Lanark', bbox: [-76.7, 44.7, -75.9, 45.3] }, { uid: '3520', name: 'Toronto', bbox: [-79.64, 43.58, -79.11, 43.86] }] };
      eq(K.pickTiles(index, { divisions: ['3509'] }).map((c) => c.name).join(), 'Lanark');
      eq(K.pickTiles(index, { bbox: K.circleBbox(45.42, -75.5, 20) }).map((c) => c.name).join(), 'Ottawa');
      eq(K.pickTiles(index, { bbox: K.circleBbox(45.2, -75.95, 20) }).map((c) => c.name).join(), 'Ottawa,Lanark');
    });
    await t('parks(): tiles deduplicated across divisions; a failed tile is reported, not fatal', async () => {
      const cp = { id: 11, n: 'Gatineau Park', m: 'NCC', ot: 1, r: [ring(-75.9, 45.5, 0.05)] };
      const files = { 'index.json': { built: '2026-12-15T00:00:00Z', cds: [{ uid: 'A', name: 'A', bbox: [-76, 45, -75, 46] }, { uid: 'B', name: 'B', bbox: [-76, 45, -75, 46] }, { uid: 'C', name: 'C', bbox: [-76, 45, -75, 46] }] }, 'A.json': { cpcad: [cp], osm: [] }, 'B.json': { cpcad: [cp], osm: [{ id: 'w9', n: 'Mud Lake', k: 'nature_reserve', r: [ring(-75.6, 45.3, 0.01)] }] } };
      const saved = FHX.fetchJSON; FHX.fetchJSON = async (url) => { const f = url.split('/').pop(); if (!files[f]) throw new FHX.FetchError('HTTP 404', 'http', 404); return JSON.parse(JSON.stringify(files[f])); };
      try { await FHX.cache.clear(); const r = await K.parks('ON', { bbox: { s: 45.1, w: -75.9, n: 45.6, e: -75.5 } });
        eq(r.props.length, 2); eq(r.report.cpcadRecords, 1); eq(r.report.failedTiles.length, 1); eq(r.props.find((p) => p.name === 'Gatineau Park').source, 'CPCAD');
      } finally { FHX.fetchJSON = saved; }
    });
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed' + (fail ? ': ' + failures.join('; ') : ''));
  process.exit(fail ? 1 : 0);
})();
