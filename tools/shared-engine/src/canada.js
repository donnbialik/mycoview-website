/* FHX canada: Canadian provinces and territories for Coverage Check.
   PAD-US and TIGERweb stop at the border, so in Canada:
   - provinces and census divisions (the county equivalent) come from Statistics Canada's 2021
     cartographic boundary service;
   - parks come from prebuilt tiles (one file per census division) that merge two sources:
     CPCAD, Canada's official protected and conserved areas database, and named OpenStreetMap parks,
     nature reserves, protected areas and forests. CPCAD alone misses most city parks (Toronto: 16% of
     recent fungus records fall inside CPCAD areas, against 62% inside PAD-US in Summit County, OH);
     with OpenStreetMap added Toronto reaches 57% and Ottawa 75%. See the project doc
     coverage-check-canada-2026-12-15.md.
   The tiles are built monthly by .github/workflows/canada-parks.yml (scripts/canada-parks/build.mjs)
   and served from the repo's canada-parks branch, so a run never depends on the public Overpass
   servers, which were refusing or failing most queries when this was written.
   Only Coverage Check inlines this module; Spot Finder is unchanged. */
(function (root) {
  const FHX = (root.FHX = root.FHX || {});
  const G = FHX.geo, A = FHX.atlas;
  const K = (FHX.canada = {});

  // code, name, Statistics Canada PRUID, CPCAD LOC code
  K.PROVINCES = [['AB', 'Alberta', '48', 1], ['BC', 'British Columbia', '59', 2], ['MB', 'Manitoba', '46', 3], ['NB', 'New Brunswick', '13', 4], ['NL', 'Newfoundland and Labrador', '10', 5], ['NT', 'Northwest Territories', '61', 6], ['NS', 'Nova Scotia', '12', 7], ['NU', 'Nunavut', '62', 8], ['ON', 'Ontario', '35', 9], ['PE', 'Prince Edward Island', '11', 10], ['QC', 'Quebec', '24', 11], ['SK', 'Saskatchewan', '47', 12], ['YT', 'Yukon', '60', 13]];
  const byCode = new Map(K.PROVINCES.map((p) => [p[0], p]));
  K.isCanada = (code) => byCode.has(code);
  K.province = (code) => { const p = byCode.get(code); return p ? { code: p[0], name: p[1], pruid: p[2], loc: p[3] } : null; };
  K.INAT_CANADA = 6712; // iNaturalist place id of Canada (provinces are admin level 10 under it)

  K.ENDPOINTS = {
    statcan: 'https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Cartographic_boundary_files/MapServer/',
    tiles: 'https://raw.githubusercontent.com/donnbialik/mycoview-website/canada-parks/v1/',
  };
  K.LAYER_INFO = {
    provinces: 'Statistics Canada 2021 cartographic boundary file, provinces and territories (generalized 0.002°)',
    divisions: 'Statistics Canada 2021 cartographic boundary file, census divisions (generalized 0.002°)',
    parks: 'CPCAD (Environment and Climate Change Canada) + named OpenStreetMap parks, nature reserves, protected areas and forests (Geofabrik extract), prebuilt per census division',
  };
  FHX.HOST_INTERVAL_MS['geo.statcan.gc.ca'] = 300;
  FHX.HOST_INTERVAL_MS['raw.githubusercontent.com'] = 100;

  const arc = (layer, params, label, opts = {}) => FHX.fetchJSON(K.ENDPOINTS.statcan + layer + '/query', { body: new URLSearchParams(Object.assign({ f: 'json' }, params)), label, timeoutMs: 90000, signal: opts.signal });

  /** Province or territory outline, shaped like sources.stateBoundary's result. fips is 'CA' + PRUID so
      it can never be mistaken for a US state FIPS code (Ontario's PRUID 35 is New Mexico's FIPS). */
  K.boundary = async function (code, opts = {}) {
    const pr = K.province(code); if (!pr) throw new FHX.FetchError('Unknown province ' + code, 'user');
    const key = 'boundary:ca:' + code, hit = await FHX.cache.get(key, FHX.TTL_DAYS.boundary);
    if (hit) return Object.assign({ fromCache: true }, hit.v);
    const d = await arc(0, { where: "PRUID='" + pr.pruid + "'", outFields: 'PRUID,PRENAME', outSR: 4326, maxAllowableOffset: 0.002, geometryPrecision: 5, returnGeometry: true }, 'province boundary', opts);
    const f = d.features?.[0];
    if (!f?.geometry?.rings?.length) throw new FHX.FetchError('No boundary returned for ' + pr.name, 'api');
    const v = { name: pr.name, fips: 'CA' + pr.pruid, country: 'CA', shape: G.fromEsri(f.geometry), retrieved: FHX.todayISO(), source: K.LAYER_INFO.provinces };
    await FHX.cache.set(key, v); return v;
  };

  /** Census divisions of a province, shaped like sources.counties' result ({name, geoid, shape}). */
  K.divisions = async function (fips, opts = {}) {
    const pruid = String(fips).replace(/^CA/, ''), key = 'boundary:ca:cd:' + pruid, hit = await FHX.cache.get(key, FHX.TTL_DAYS.boundary);
    if (hit) return hit.v;
    const out = [];
    for (let offset = 0, guard = 0; guard < 20; guard++) {
      const d = await arc(4, { where: "PRUID='" + pruid + "'", outFields: 'CDNAME,CDUID,CDTYPE', outSR: 4326, maxAllowableOffset: 0.002, geometryPrecision: 5, resultOffset: offset, resultRecordCount: 200 }, 'census divisions', opts);
      const fs = d.features || []; out.push(...fs.map((f) => ({ name: f.attributes.CDNAME, geoid: f.attributes.CDUID, type: f.attributes.CDTYPE, shape: G.fromEsri(f.geometry) })).filter((c) => c.shape));
      offset += fs.length; if (!d.exceededTransferLimit || !fs.length) break;
    }
    if (!out.length) throw new FHX.FetchError('No census divisions returned for PRUID ' + pruid, 'api');
    await FHX.cache.set(key, out); return out;
  };

  // ---------- parks ----------
  const OWNER = { 1: 'Federal', 2: 'Provincial / territorial', 3: 'Municipal', 4: 'Indigenous', 5: 'Communal', 6: 'Individual landowners', 7: 'For-profit organizations', 8: 'Non-profit organizations', 9: 'Joint ownership', 10: 'Multiple ownership', 11: 'Contested', 12: 'Not reported' };
  const GOV = { 1: 'National government', 2: 'Sub-national government', 3: 'Government-delegated management', 4: 'Transboundary governance', 5: 'Collaborative governance', 6: 'Joint governance', 7: 'Individual landowners', 8: 'Non-profit organizations', 9: 'For-profit organizations', 10: 'Indigenous peoples', 11: 'Local communities', 12: 'Not reported' };
  /** Names some provinces report in capitals ("MOUNT SEYMOUR PARK") in normal case; mixed-case names are left
      alone. Small joining words stay lower case except first, and Mc/Mac, O' and hyphenated parts are capitalised
      ("MCDONALD CREEK" -> "McDonald Creek", "SAINT-JEAN" -> "Saint-Jean"). Roman numerals stay upper case. */
  const SMALL = new Set('a an and as at by for in of on or the to de du des la le les et en sur aux au'.split(' '));
  K.nameCase = function (name) {
    const s = String(name || '').trim();
    if (!/[A-Z]/.test(s) || s !== s.toUpperCase()) return s;
    const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
    return s.toLowerCase().split(/(\s+)/).map((tok, i) => {
      if (/^\s+$/.test(tok)) return tok;
      if (/^(i|ii|iii|iv|v|vi|vii|viii|ix|x)$/.test(tok.replace(/[^a-z]/g, '')) && tok.replace(/[^a-z]/g, '').length) return tok.toUpperCase();
      if (i > 0 && SMALL.has(tok)) return tok;
      return tok.split('-').map((part, k) => (k > 0 && SMALL.has(part) ? part : part.split(/(?<=')/).map((q) => { let w = cap(q); if (/^Mc[a-z]/.test(w)) w = 'Mc' + cap(w.slice(2)); return w; }).join(''))).join('-');
    }).join('');
  };
  /** A CPCAD tile record as a PAD-US-like feature, so atlas.fromPadus groups it unchanged. Land owned by
      individuals or companies (mostly Quebec's private stewardship areas) is marked as an easement, so the
      page's "include private easements" switch treats it as it treats PAD-US easements. */
  K.cpcadFeature = (c) => ({
    a: { OBJECTID: c.id, Unit_Nm: K.nameCase(c.n), Mang_Name: K.nameCase(c.m), Mang_Type: GOV[c.gt] || '', Own_Name: K.nameCase(c.o), Own_Type: OWNER[c.ot] || '', Des_Tp: c.t || '', GIS_Acres: (Number(c.ha) || 0) * 2.471054, Pub_Access: 'UK', GAP_Sts: '?', FeatClass: c.ot === 6 || c.ot === 7 ? 'Easement' : 'Fee', Source_PAID: 'CPCAD ' + c.id },
    shape: c.r && c.r.length ? { rings: c.r } : null,
  });

  /** Index of a province's tiles: [{uid, name, type, bbox:[w,s,e,n], cpcad, osm}], plus build provenance. */
  K.tileIndex = async function (code, opts = {}) {
    const key = 'caparks:index:v1:' + code, hit = await FHX.cache.get(key, 7);
    if (hit) return hit.v;
    const v = await FHX.fetchJSON(K.ENDPOINTS.tiles + code + '/index.json', { label: 'Canadian park index', timeoutMs: 60000, signal: opts.signal });
    if (!Array.isArray(v.cds)) throw new FHX.FetchError('Canadian park index has no census divisions', 'parse');
    await FHX.cache.set(key, v); return v;
  };
  const bbOf = (b) => ({ w: b[0], s: b[1], e: b[2], n: b[3] });
  /** Tiles whose census division bbox meets the area's bbox; with names, those divisions only. */
  K.pickTiles = function (index, area) {
    if (area.divisions && area.divisions.length) { const want = new Set(area.divisions.map(String)); return index.cds.filter((c) => want.has(String(c.uid))); }
    return index.cds.filter((c) => G.bboxIntersects(bbOf(c.bbox), area.bbox));
  };

  /** Parks for an area of a province: CPCAD properties (grouped as PAD-US ones are) with OpenStreetMap
      areas merged in. area = {bbox} or {divisions: [CDUID...]}. Returns {props, report}. */
  K.parks = async function (code, area, opts = {}) {
    const index = await K.tileIndex(code, opts), tiles = K.pickTiles(index, area);
    const cp = new Map(), osm = new Map(), failed = [];
    let i = 0;
    for (const t of tiles) {
      opts.progress?.('Parks: census division ' + (++i) + ' of ' + tiles.length + ' (' + t.name + ')');
      const key = 'caparks:tile:v1:' + code + ':' + t.uid + ':' + (index.built || '');
      let d = (await FHX.cache.get(key, 35))?.v;
      if (!d) {
        try { d = await FHX.fetchJSON(K.ENDPOINTS.tiles + code + '/' + t.uid + '.json', { label: 'Canadian parks ' + t.name, timeoutMs: 90000, signal: opts.signal }); await FHX.cache.set(key, d); }
        catch (e) { if (e.kind === 'aborted') throw e; failed.push(t.name + ': ' + e.message); continue; }
      }
      for (const c of d.cpcad || []) if (!cp.has(c.id)) cp.set(c.id, c); // features crossing a division line sit in both tiles
      for (const o of d.osm || []) if (!osm.has(o.id)) osm.set(o.id, o);
    }
    if (failed.length === tiles.length && tiles.length) throw new FHX.FetchError('Canadian park tiles could not be loaded: ' + failed.join('; '), 'network');
    const feats = [...cp.values()].map(K.cpcadFeature).filter((f) => f.shape);
    let props = A.fromPadus(feats, code);
    for (const p of props) p.source = 'CPCAD';
    const merged = K.mergeOsm(props, [...osm.values()], code);
    props = merged.props;
    return { props, report: { tiles: tiles.length, failedTiles: failed, cpcadRecords: cp.size, osmAreas: osm.size, merge: merged.report, built: index.built || null, sources: index.sources || null } };
  };

  /** Merge OpenStreetMap areas into properties. Largest first, an OSM area whose sample points fall mostly
      (>= overlapThreshold) inside a property already listed, CPCAD or OSM, and which is at least half that
      property's size, becomes an alias of it, so the same park tagged twice (leisure=park and
      boundary=protected_area) or already in CPCAD is listed once; smaller parks inside it stay listed.
      Otherwise it becomes an OSM-only property (access unknown). Same rule as atlas.mergeOsm, plus the
      OSM-to-OSM check, which atlas.mergeOsm (used by Spot Finder) does not make. */
  // Names that say nothing, in French or English, beyond atlas.isGenericName's list (which the page also applies).
  K.GENERIC_NAME = /^(parc|parcs|parc municipal|parc de quartier|espace vert|espaces verts|terrain de jeux|aire de jeux|boisé|bois|square|playground|green space|greenspace|parkette|tot lot)$/i;
  K.mergeOsm = function (props, osm, st, opts = {}) {
    const thr = opts.overlapThreshold ?? 0.5, minHa = opts.minHa ?? 0;
    const report = { areas: osm.length, aliased: 0, nested: 0, added: 0, skippedNoArea: 0, skippedSmall: 0, unnamed: 0 };
    const list = props.slice(), idx = A.index(props), extra = [];
    const items = [];
    for (const o of osm) {
      if (!o.n || !String(o.n).trim() || K.GENERIC_NAME.test(String(o.n).trim())) { report.unnamed++; continue; }
      if (!o.r || !o.r.length) { report.skippedNoArea++; continue; }
      const shape = { rings: o.r }; shape._bb = G.bbox(shape);
      const area = G.areaKm2(shape);
      if (!(area > 0)) { report.skippedNoArea++; continue; }
      if (area * 100 < minHa) { report.skippedSmall++; continue; }
      items.push({ o, shape, area });
    }
    items.sort((a, b) => b.area - a.area || String(a.o.id).localeCompare(String(b.o.id)));
    for (const { o, shape, area } of items) {
      const pts = G.systematicSample(shape, 25, String(o.id));
      const hits = new Map();
      const added = extra.filter((p) => G.bboxIntersects(p.bbox, shape._bb));
      for (const q of pts) for (const p of idx.near(q.lng, q.lat, 0).concat(added)) if (G.partsContains(p.parts, q.lng, q.lat)) hits.set(p, (hits.get(p) || 0) + 1);
      const best = [...hits.entries()].sort((a, b) => b[1] - a[1])[0];
      // Alias only a near-duplicate: mostly inside AND the listed park is not much bigger. A smaller named park
      // inside a bigger one (Bruce Pit inside the NCC Greenbelt, Lime Kiln inside Stony Swamp) is a place of its
      // own and stays listed; records in both count for both, as with overlapping PAD-US parcels.
      if (best && pts.length && best[1] / pts.length >= thr && best[0].areaKm2 <= (opts.maxSizeRatio ?? 2) * area) { best[0].aliases.push(o.n); best[0].osmIds.push(o.id); report.aliased++; continue; }
      if (best && pts.length && best[1] / pts.length >= thr) report.nested++;
      const rep = G.interiorPoint(shape);
      const p = {
        id: 'O-' + st + '-' + o.id, name: String(o.n).trim(), source: 'OSM', state: st, manager: o.op || '', managerType: '', owner: '', ownerType: '',
        designations: [o.k].filter(Boolean), featClass: {}, dominantFeatClass: 'OSM', access: {}, dominantAccess: o.ac ? 'OSM:' + o.ac : 'UK', gap: {}, dominantGap: '?',
        padusAcres: null, objectIds: [], sourcePaids: [], parts: [shape], bbox: shape._bb, areaKm2: area, rep, nParts: 1, aliases: [], osmIds: [o.id], county: null,
      };
      list.push(p); extra.push(p); report.added++;
    }
    return { props: list, report };
  };

  /** Bounding box of a project's fungus records (iNaturalist return_bounds), so a project run loads only
      the census divisions it touches. */
  K.projectBounds = async function (projectId, taxonId, opts = {}) {
    const d = await FHX.fetchJSON(FHX.sources.ENDPOINTS.inatV1 + '/observations?' + new URLSearchParams({ project_id: String(projectId), taxon_id: String(taxonId), per_page: '0', return_bounds: 'true' }), { label: 'iNat project bounds', signal: opts.signal });
    const b = d.total_bounds;
    if (!b || !Number.isFinite(b.swlat)) return null;
    return { s: b.swlat, w: b.swlng, n: b.nelat, e: b.nelng };
  };
  /** bbox of a circle (km) around a point. */
  K.circleBbox = (lat, lng, km) => { const dy = km / 110.574, dx = km / (111.32 * Math.cos((lat * Math.PI) / 180)); return { s: lat - dy, n: lat + dy, w: lng - dx, e: lng + dx }; };
})(typeof window !== 'undefined' ? window : globalThis);
