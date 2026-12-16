/* FHX survey: the data side of Coverage Check. One region-wide download of iNaturalist records
   (quadtree over the parks, no per-park cap), records assigned to parks with the same in-boundary rules
   as Spot Finder, and for each park a species-by-visit-day table that feeds FHX.coverage, plus the
   spread, seasonal and sequencing summaries. A visit-day is one observer on one date at one park.
   Taxon units: species-rank identifications (infraspecific taxa folded into their species) and
   provisional species names, which count as species and take precedence over the record's taxon.
   Network functions report what failed or was cut short; nothing here invents a value. */
(function (root) {
  const FHX = (root.FHX = root.FHX || {});
  const V = (FHX.survey = {});
  const G = FHX.geo, S = FHX.sources, Cv = FHX.coverage;

  // ---------------- records ----------------
  V.FIELDS = 'id,observed_on,location,obscured,positional_accuracy,geoprivacy,taxon_geoprivacy,quality_grade,user.login,taxon.id,taxon.rank,taxon.name,taxon.min_species_taxon_id,taxon.ancestor_ids,ofvs.name,ofvs.value';
  /** Lichen-forming groups, for the lichen switch. iNaturalist has no lichen taxon, so a record counts as a
      lichen when its taxon is in, or under, one of these: the lichenized orders of Lucking, Hodkinson & Leavitt
      2016 (The Bryologist 119:361-416, as updated in Wijayawardene et al. 2022), and the lichenized genera of
      orders that are mostly non-lichen (basidiolichens). iNaturalist ids checked 2026-12-04; Graphidales,
      Gyalectales, Odontotrematales, Thelenellales and Schaereriales are not orders on iNaturalist, and their
      genera sit under Ostropales or Sarrameanales, which are listed. Approximate at the edges: a few
      non-lichenized members of these orders (some Ostropales) are caught, and lichenized genera in other
      mostly non-lichen orders (e.g. Capnodiales, Pleosporales) are missed. Records identified only above
      order (e.g. "Lecanoromycetes") are not flagged. */
  V.LICHEN_TAXA = [[117930, 'Acarosporales'], [55452, 'Arthoniales'], [152549, 'Baeomycetales'], [372828, 'Caliciales'], [152550, 'Candelariales'], [791575, 'Coniocybales'], [791201, 'Collemopsidiales'], [791203, 'Eremithallales'], [48327, 'Lecanorales'], [125752, 'Lecideales'], [777018, 'Lepidostromatales'], [791890, 'Leprocaulales'], [152529, 'Lichinales'], [791622, 'Monoblastiales'], [117956, 'Ostropales'], [48712, 'Peltigerales'], [117423, 'Pertusariales'], [117881, 'Pyrenulales'], [117897, 'Rhizocarpales'], [791361, 'Sarrameanales'], [735410, 'Strigulales'], [54755, 'Teloschistales'], [791374, 'Thelocarpales'], [152541, 'Trypetheliales'], [1094443, 'Umbilicariales'], [117869, 'Verrucariales'], [791375, 'Vezdaeales'],
    [118252, 'Lichenomphalia'], [175541, 'Multiclavula'], [128050, 'Dictyonema'], [491234, 'Cora'], [878763, 'Acantholichen'], [175895, 'Cyphellostereum'], [1029604, 'Corella'], [493228, 'Lepidostroma'], [915657, 'Sulzbacheromyces']];
  V.LICHEN_IDS = new Set(V.LICHEN_TAXA.map((x) => x[0]));
  V.LICHEN_LIST_VERSION = 'L1'; // part of the download cache key: change it when the list changes
  V.SPECIES_RANKS = new Set(['species', 'hybrid', 'subspecies', 'variety', 'form', 'infrahybrid']);
  V.normLabel = (v) => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();
  V.isObscured = (o) => o.obscured === true || ['obscured', 'private'].includes(o.geoprivacy) || ['obscured', 'private'].includes(o.taxon_geoprivacy);
  /** API record -> compact record (what is cached and analysed). sp = species taxon id (infraspecific
      taxa folded in via min_species_taxon_id), prov = provisional name (first in sort order if several),
      its = has a DNA Barcode ITS value longer than 50 characters (the rule Spot Finder uses).
      lich = taxon in or under V.LICHEN_TAXA.
      Records need V.FIELDS (with taxon.min_species_taxon_id and taxon.ancestor_ids); Spot Finder's S.INAT_FIELDS lacks both. */
  V.compact = function (o) {
    const [lat, lng] = String(o.location || '').split(',').map(Number), t = o.taxon || {}, ofvs = Array.isArray(o.ofvs) ? o.ofvs : [];
    const provs = [...new Set(ofvs.filter((f) => /^provisional species name$/i.test(String(f.name || '').trim()) && String(f.value || '').trim()).map((f) => String(f.value).trim().replace(/\s+/g, ' ')))].sort();
    const its = ofvs.some((f) => /dna barcode its/i.test(String(f.name || '')) && String(f.value || '').trim().length > 50);
    const sp = V.SPECIES_RANKS.has(t.rank) ? t.min_species_taxon_id || t.id || null : null; // without min_species_taxon_id a variety stays its own unit rather than dropping off the list
    return { id: o.id, d: o.observed_on || null, u: o.user?.login || '', lat: Number.isFinite(lat) ? lat : null, lng: Number.isFinite(lng) ? lng : null, acc: o.positional_accuracy ?? null, obsc: V.isObscured(o) ? 1 : 0, q: o.quality_grade || '', tid: t.id ?? null, sp: sp ?? null, rank: t.rank || '', name: t.name || '', prov: provs[0] || null, nProv: provs.length, its: its ? 1 : 0, lich: V.LICHEN_IDS.has(t.id) || (t.ancestor_ids || []).some((a) => V.LICHEN_IDS.has(a)) ? 1 : 0 };
  };
  /** The record's taxon unit, or null if it is identified only above species (effort, but no list entry). */
  V.taxonKey = (r) => (r.prov ? 'prov:' + V.normLabel(r.prov) : r.sp ? 'sp:' + r.sp : null);

  // ---------------- region-wide download ----------------
  /** All records of q.taxonId in q.bbox (optionally only iNaturalist project q.projectId), by quadtree:
      a box with more than q.leafCap records is split into quadrants, keeping only quadrants that touch a
      box in q.keep (the parks' bounding boxes), down to q.maxDepth; a leaf is paged in full by id_above,
      so no park is capped. q.maxObs is a safety limit for the whole download; reaching it is reported as
      truncated. Leaves and split decisions are cached, so a rerun or a resumed run fetches only what is missing.
      Returns { recs (compact), total, truncated, pages, leaves, cachedLeaves, failed: [{box, error}] }. */
  V.download = async function (q, opts = {}) {
    const leafCap = q.leafCap ?? 5000, maxDepth = q.maxDepth ?? 6, maxObs = q.maxObs ?? 250000, keep = q.keep || null;
    const base = { taxon_id: String(q.taxonId), per_page: '200', order_by: 'id', order: 'asc', fields: V.FIELDS };
    if (q.d1) base.d1 = q.d1; if (q.d2) base.d2 = q.d2; if (q.quality) base.quality_grade = q.quality; if (q.projectId) base.project_id = String(q.projectId);
    const keyOf = (bb) => ['region:v2', V.LICHEN_LIST_VERSION, q.taxonId, q.d1 || '', q.d2 || '', q.quality || '', q.projectId || '', [bb.s, bb.w, bb.n, bb.e].map((x) => x.toFixed(5)).join(',')].join(':');
    const out = { recs: [], total: 0, truncated: false, pages: 0, leaves: 0, cachedLeaves: 0, failed: [] }, seen = new Set();
    const add = (rs) => { for (const r of rs) if (!seen.has(r.id)) { seen.add(r.id); out.recs.push(r); } };
    const get = async (bb, idAbove) => { const params = Object.assign({}, base, { swlat: bb.s.toFixed(5), swlng: bb.w.toFixed(5), nelat: bb.n.toFixed(5), nelng: bb.e.toFixed(5), id_above: String(idAbove) }); const d = await FHX.fetchJSON(S.ENDPOINTS.inat + '?' + new URLSearchParams(params), { label: 'iNat region', signal: opts.signal }); out.pages++; return d; };
    const quads = (bb) => { const mLat = (bb.s + bb.n) / 2, mLng = (bb.w + bb.e) / 2; return [{ s: bb.s, w: bb.w, n: mLat, e: mLng }, { s: bb.s, w: mLng, n: mLat, e: bb.e }, { s: mLat, w: bb.w, n: bb.n, e: mLng }, { s: mLat, w: mLng, n: bb.n, e: bb.e }].filter((x) => !keep || keep.some((k) => G.bboxIntersects(k, x))); };
    const visit = async (bb, depth) => {
      if (out.recs.length >= maxObs) { out.truncated = true; return; }
      const key = keyOf(bb), hit = await FHX.cache.get(key, FHX.TTL_DAYS.inat);
      if (hit && hit.v.split) { for (const x of quads(bb)) await visit(x, depth + 1); return; }
      if (hit) { out.cachedLeaves++; out.leaves++; out.total += hit.v.total; add(hit.v.recs); return; }
      try {
        let d = await get(bb, 0); const total = Number(d.total_results) || 0;
        if (total > leafCap && depth < maxDepth) { await FHX.cache.set(key, { split: true, total }); for (const x of quads(bb)) await visit(x, depth + 1); return; }
        const recs = []; let complete = true;
        while (true) {
          const rs = d.results || []; for (const o of rs) recs.push(V.compact(o));
          opts.progress?.('iNaturalist: ' + (out.recs.length + recs.length) + ' records (' + out.pages + ' requests)'); opts.tick?.(out.recs.length + recs.length);
          if (rs.length < 200) break;
          if (out.recs.length + recs.length >= maxObs) { complete = false; break; }
          d = await get(bb, rs[rs.length - 1].id);
        }
        out.leaves++; out.total += total; add(recs);
        if (complete) await FHX.cache.set(key, { recs, total }); else out.truncated = true;
      } catch (e) { if (e.kind === 'aborted') throw e; out.failed.push({ box: bb, error: e.message }); }
    };
    await visit(q.bbox, 0);
    out.retrieved = new Date().toISOString();
    return out;
  };

  // ---------------- statewide context ----------------
  /** iNaturalist place id of a US state or a Canadian province (admin level 10 under place 1, United States,
      or 6712, Canada), by name. Matching on the admin level matters: "Ohio" also names counties, and a
      guessed id can be another state. Accents are ignored, so "Quebec" finds iNaturalist's "Québec". */
  V.statePlace = async function (stateName, opts = {}) {
    const key = 'inatplace:v1:' + FHX.normName(stateName), hit = await FHX.cache.get(key, FHX.TTL_DAYS.boundary);
    if (hit) return hit.v;
    const d = await FHX.fetchJSON(S.ENDPOINTS.inatV1 + '/places/autocomplete?' + new URLSearchParams({ q: stateName, per_page: '20' }), { label: 'iNat place', signal: opts.signal });
    const p = (d.results || []).find((r) => r.admin_level === 10 && ((r.ancestor_place_ids || []).includes(1) || (r.ancestor_place_ids || []).includes(6712)) && FHX.normName(r.name) === FHX.normName(stateName));
    if (!p) throw new FHX.FetchError('iNaturalist has no state or province place named "' + stateName + '"', 'api');
    const v = { id: p.id, name: p.name }; await FHX.cache.set(key, v); return v;
  };
  /** Records per calendar month in the state, all years, verifiable records only (iNat histogram). */
  V.monthHistogram = async function (placeId, taxonId, opts = {}) {
    const key = 'monthhist:v1:' + placeId + ':' + taxonId, hit = await FHX.cache.get(key, FHX.TTL_DAYS.seq);
    if (hit) return hit.v;
    const d = await FHX.fetchJSON(S.ENDPOINTS.inatV1 + '/observations/histogram?' + new URLSearchParams({ place_id: String(placeId), taxon_id: String(taxonId), verifiable: 'true', date_field: 'observed', interval: 'month_of_year' }), { label: 'iNat month histogram', signal: opts.signal });
    const m = d.results?.month_of_year; if (!m) throw new FHX.FetchError('No month histogram returned', 'api');
    const v = Array.from({ length: 12 }, (_, i) => Number(m[i + 1] ?? m[String(i + 1)] ?? 0)); await FHX.cache.set(key, v); return v;
  };
  /** Records with a DNA Barcode ITS field, per species, in the whole state: one paged species_counts query
      with the field filter (checked live 2026-12-04: the endpoint honours it). Counts records carrying the
      field at all, not only values over 50 characters. Returns { counts: Map(taxonId -> records), species, complete }. */
  V.stateITSCounts = async function (placeId, taxonId, opts = {}) {
    const key = 'stateits:v1:' + placeId + ':' + taxonId, hit = await FHX.cache.get(key, FHX.TTL_DAYS.seq);
    if (hit) return { counts: new Map(hit.v.pairs), species: hit.v.pairs.length, complete: hit.v.complete, fromCache: true };
    const pairs = []; let complete = false, total = null;
    for (let page = 1; page <= (opts.maxPages ?? 40); page++) {
      const d = await FHX.fetchJSON(S.ENDPOINTS.inatV1 + '/observations/species_counts?' + new URLSearchParams({ place_id: String(placeId), taxon_id: String(taxonId), 'field:DNA Barcode ITS': '', per_page: '500', page: String(page) }), { label: 'iNat ITS counts', signal: opts.signal });
      total = Number(d.total_results); const rs = d.results || [];
      for (const r of rs) if (r.taxon?.id) pairs.push([r.taxon.id, Number(r.count) || 0]);
      if (rs.length < 500 || pairs.length >= total) { complete = true; break; }
    }
    await FHX.cache.set(key, { pairs, complete });
    return { counts: new Map(pairs), species: pairs.length, complete, total };
  };

  /** An iNaturalist project from a URL, slug, numeric id or name: { id, slug, title }. Tries the project
      record first (URL, slug or id), then the name search. */
  V.resolveProject = async function (text, opts = {}) {
    const raw = String(text || '').trim(); if (!raw) throw new FHX.FetchError('Enter an iNaturalist project', 'user');
    const m = raw.match(/inaturalist\.org\/projects\/([^/?#\s]+)/i), key = (m ? m[1] : raw).trim();
    const pick = (r) => ({ id: r.id, slug: r.slug, title: r.title });
    if (/^[\w-]+$/.test(key)) {
      try { const d = await FHX.fetchJSON(S.ENDPOINTS.inatV1 + '/projects/' + encodeURIComponent(key), { label: 'iNat project', signal: opts.signal, retries: 1 }); if (d.results?.[0]) return pick(d.results[0]); }
      catch (e) { if (e.kind === 'aborted') throw e; if (e.status !== 404 && e.status !== 422) throw e; }
    }
    const d = await FHX.fetchJSON(S.ENDPOINTS.inatV1 + '/projects/autocomplete?' + new URLSearchParams({ q: key.replace(/-/g, ' '), per_page: '5' }), { label: 'iNat project search', signal: opts.signal });
    if (!d.results?.length) throw new FHX.FetchError('iNaturalist has no project matching "' + raw + '"', 'user');
    return pick(d.results[0]);
  };

  // ---------------- records -> parks ----------------
  /** Assign compact records to parks: inside a polygon part, public point (obscured records are counted,
      per park when their public point falls in the park's bounding box, but never placed), accuracy no
      worse than maxAccuracyM (unknown accuracy is kept and counted). A record inside overlapping parks
      counts for each. */
  V.assign = function (recs, props, opts = {}) {
    const maxAcc = opts.maxAccuracyM ?? 500, idx = FHX.atlas.index(props), byPark = new Map();
    const slot = (p) => { if (!byPark.has(p.id)) byPark.set(p.id, { recs: [], obscuredNear: 0, lowAccuracy: 0, accuracyUnknown: 0 }); return byPark.get(p.id); };
    const totals = { records: recs.length, obscured: 0, noLocation: 0, outside: 0, lowAccuracy: 0, placed: 0 };
    for (const r of recs) {
      if (r.lat == null || r.lng == null) { totals.noLocation++; continue; }
      const near = idx.near(r.lng, r.lat, 0);
      if (r.obsc) { totals.obscured++; for (const p of near) if (r.lat >= p.bbox.s && r.lat <= p.bbox.n && r.lng >= p.bbox.w && r.lng <= p.bbox.e) slot(p).obscuredNear++; continue; }
      const hits = near.filter((p) => G.partsContains(p.parts, r.lng, r.lat));
      if (!hits.length) { totals.outside++; continue; }
      if (r.acc != null && r.acc > maxAcc) { totals.lowAccuracy++; for (const p of hits) slot(p).lowAccuracy++; continue; }
      totals.placed++;
      for (const p of hits) { const s = slot(p); s.recs.push(r); if (r.acc == null) s.accuracyUnknown++; }
    }
    return { byPark, totals };
  };

  // ---------------- one park's table ----------------
  /** Visit-days, species list and incidence data for one park's records. Records without a date cannot
      form a visit-day and are counted (noDate) but otherwise left out, so every count here agrees with the
      incidence data. A visit-day with no species-level record still counts as a sample (inc.T).
      inc: species (Test A); incSeq: visit-days with an ITS record as samples, taxa on those records (Test C).
      opts.lichens === false drops lichen records first, as if they had not been recorded (a visit-day with
      only lichens then disappears); lichenRecords says how many there were either way. */
  V.parkTable = function (recsIn, opts = {}) {
    const lichenRecords = recsIn.filter((r) => r.lich).length, recs = opts.lichens === false ? recsIn.filter((r) => !r.lich) : recsIn;
    const visits = new Map(), taxa = new Map(), users = new Set(); let noDate = 0, keyed = 0, itsRecords = 0, multiProv = 0, first = null, last = null, n = 0;
    for (const r of recs) {
      if (!r.d) { noDate++; continue; }
      n++; users.add(r.u); if (!first || r.d < first) first = r.d; if (!last || r.d > last) last = r.d;
      const k = V.taxonKey(r); if (k) keyed++; if (r.its) itsRecords++; if (r.nProv > 1) multiProv++;
      const vk = r.u + '|' + r.d;
      if (!visits.has(vk)) visits.set(vk, { date: r.d, login: r.u, records: 0, its: 0, taxa: new Set(), seqTaxa: new Set() });
      const v = visits.get(vk); v.records++;
      if (r.its) { v.its++; if (k) v.seqTaxa.add(k); }
      if (!k) continue;
      v.taxa.add(k);
      if (!taxa.has(k)) taxa.set(k, { key: k, kind: r.prov ? 'provisional' : 'species', name: r.prov || r.name, taxonId: r.prov ? null : r.sp, records: 0, its: 0, days: new Set(), first: r.d, last: r.d });
      const t = taxa.get(k); t.records++; if (r.its) t.its++; t.days.add(vk); if (r.d < t.first) t.first = r.d; if (r.d > t.last) t.last = r.d;
      if (t.kind === 'species' && r.rank === 'species' && r.tid === r.sp) t.name = r.name; // prefer the species' own name over a variety's
    }
    const vs = [...visits.values()], seqVs = vs.filter((v) => v.its > 0);
    const inc = Cv.fromVisits(vs.map((v) => v.taxa)), incSeq = Cv.fromVisits(seqVs.map((v) => v.seqTaxa));
    const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, visitDays: 0, years: {} }));
    for (const v of vs) { const m = months[Number(v.date.slice(5, 7)) - 1]; if (!m) continue; m.visitDays++; const y = v.date.slice(0, 4); m.years[y] = (m.years[y] || 0) + 1; }
    return {
      records: n, noDate, lichenRecords, lichensIncluded: opts.lichens !== false, observers: users.size, visitDays: vs.length, firstDate: first, lastDate: last,
      keyedRecords: keyed, keyedShare: n ? keyed / n : null, itsRecords, sequencingVisitDays: seqVs.length, multiProvisional: multiProv,
      inc: { T: inc.T, y: inc.y }, incSeq: { T: incSeq.T, y: incSeq.y },
      taxa: [...taxa.values()].map((t) => ({ key: t.key, kind: t.kind, name: t.name, taxonId: t.taxonId, records: t.records, its: t.its, visitDays: t.days.size, first: t.first, last: t.last })).sort((a, b) => b.visitDays - a.visitDays || b.records - a.records || a.name.localeCompare(b.name)),
      months,
    };
  };

  // ---------------- spread ----------------
  /** Share of an even grid of points inside the park (about spacingKm apart) with any placed record within
      radiusKm. Reported, not scored. The grid is coarsened to at most maxPoints points for very large parks;
      spacingKm in the result is the spacing actually used. */
  V.spread = function (prop, recs, opts = {}) {
    const radius = opts.radiusKm ?? 0.25, maxPts = opts.maxPoints ?? 3000;
    let spacing = opts.spacingKm ?? 0.5; const area = prop.areaKm2 || G.partsArea(prop.parts);
    if (area / (spacing * spacing) > maxPts) spacing = Math.sqrt(area / maxPts);
    const pts = G.systematicSample(prop.parts, Math.max(1, Math.round(area / (spacing * spacing))), 'spread|' + prop.id);
    if (!pts.length) return null;
    const cell = radius / 111, grid = new Map(), ck = (a, b) => a + ':' + b;
    for (const r of recs) { if (r.lat == null) continue; const k = ck(Math.floor(r.lat / cell), Math.floor(r.lng / cell)); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(r); }
    const kx = 111.32 * Math.cos(((prop.bbox.s + prop.bbox.n) / 2) * Math.PI / 180), cellLng = radius / kx;
    const span = Math.ceil(cellLng / cell) + 1;
    let visited = 0; const points = [];
    for (const p of pts) {
      const i0 = Math.floor(p.lat / cell), j0 = Math.floor(p.lng / cell); let hit = false;
      for (let i = i0 - 1; i <= i0 + 1 && !hit; i++) for (let j = j0 - span; j <= j0 + span && !hit; j++) for (const r of grid.get(ck(i, j)) || []) { const dx = (r.lng - p.lng) * kx, dy = (r.lat - p.lat) * 111.0; if (dx * dx + dy * dy <= radius * radius) { hit = true; break; } }
      if (hit) visited++; points.push([p.lat, p.lng, hit ? 1 : 0]);
    }
    return { share: visited / pts.length, visited, n: pts.length, spacingKm: Math.sqrt(area / pts.length), radiusKm: radius, points };
  };

  // ---------------- seasons (Test B data) ----------------
  /** Fruiting months from the state's monthly record counts: every month holding >= minShare of them. */
  V.fruitingMonths = function (hist, minShare = 0.05) {
    const tot = hist.reduce((a, b) => a + b, 0); if (!tot) return { months: [], shares: hist.map(() => null), total: 0, minShare };
    const shares = hist.map((c) => c / tot);
    return { months: shares.map((s, i) => (s >= minShare ? i + 1 : null)).filter(Boolean), shares, total: tot, minShare };
  };
  /** For each fruiting month: visit-days at the park and the years they fell in. Lists the gaps; the verdict is the page's. */
  V.seasonal = function (table, fruiting) {
    const rows = fruiting.months.map((m) => { const r = table.months[m - 1]; return { month: m, visitDays: r.visitDays, years: Object.keys(r.years).map(Number).sort((a, b) => a - b) }; });
    return { rows, neverVisited: rows.filter((r) => !r.visitDays).map((r) => r.month), oneYearOnly: rows.filter((r) => r.years.length === 1).map((r) => ({ month: r.month, year: r.years[0] })), minYears: rows.length ? Math.min(...rows.map((r) => r.years.length)) : null };
  };

  // ---------------- sequencing (Test C data) ----------------
  /** Taxa seen at the park with no ITS record there, rarest-in-the-state first. stateITS is the Map from
      stateITSCounts (or null if it failed: counts are then unknown, never zero). Provisional names have no
      statewide count (they are not iNaturalist taxa). wellSequenced marks state counts >= wellSequencedMin. */
  V.sequencingPriority = function (table, stateITS, opts = {}) {
    const min = opts.wellSequencedMin ?? 10;
    const list = table.taxa.filter((t) => !t.its).map((t) => { const c = stateITS && t.taxonId != null ? stateITS.get(t.taxonId) ?? 0 : null; return Object.assign({}, t, { stateITS: c, wellSequenced: c != null && c >= min }); });
    list.sort((a, b) => (a.stateITS ?? Infinity) - (b.stateITS ?? Infinity) || b.visitDays - a.visitDays || a.name.localeCompare(b.name));
    const sequencedHere = table.taxa.filter((t) => t.its > 0).length;
    return { list, observed: table.taxa.length, sequencedHere, shareSequenced: table.taxa.length ? sequencedHere / table.taxa.length : null, noneInState: list.filter((t) => t.stateITS === 0).length, wellSequencedMin: min };
  };

  // ---------------- stage ----------------
  /** Parks Coverage Check looks at by default: in the focus area, a real name, not an easement unless allowed. */
  V.selectParks = (run, opts = {}) => run.props.filter((p) => FHX.analysis.inFocus(p, run.settings) && !FHX.atlas.isGenericName(p.name) && (run.settings.includeEasements || p.dominantFeatClass !== 'Easement') && p.areaKm2 * 100 >= (opts.minAreaHa ?? 0));
  /** Download, assign and tabulate for run.props (from P.buildAtlas or A.fromPadus). Settings used:
      coverageTaxon (default 'Fungi'), d1, d2, quality, projectId, maxAccuracyM, state (for the statewide
      context), includeLichens (default true; see tabulate). With projectId the download covers the whole state and the parks are those holding any of
      the project's records. Sets p.survey on each park and returns run.survey (provenance and failures). */
  V.measure = async function (run, cb = {}) {
    const s = run.settings, taxon = await S.resolveTaxon(s.coverageTaxon || 'Fungi', { signal: cb.signal });
    const candidates = s.projectId ? run.props : cb.parks || V.selectParks(run);
    const bbox = s.projectId ? G.bbox(run.boundary.shape) : candidates.reduce((b, p) => ({ s: Math.min(b.s, p.bbox.s), w: Math.min(b.w, p.bbox.w), n: Math.max(b.n, p.bbox.n), e: Math.max(b.e, p.bbox.e) }), { s: 90, w: 180, n: -90, e: -180 });
    const info = { taxon, projectId: s.projectId || null, parksConsidered: candidates.length, errors: [] };
    run.survey = info;
    if (!candidates.length) return info;
    cb.stage?.('survey');
    const dl = await V.download({ bbox, keep: s.projectId ? null : candidates.flatMap((p) => p.parts.map((q) => q._bb || (q._bb = G.bbox(q)))), taxonId: taxon.id, d1: s.d1, d2: s.d2, quality: s.quality, projectId: s.projectId, maxObs: s.maxRegionObs, leafCap: s.leafCap }, { signal: cb.signal, progress: cb.progress, tick: (d) => cb.tick?.('survey', d, null) });
    Object.assign(info, { download: { records: dl.recs.length, total: dl.total, truncated: dl.truncated, pages: dl.pages, leaves: dl.leaves, cachedLeaves: dl.cachedLeaves, failedBoxes: dl.failed, retrieved: dl.retrieved, bbox } });
    const asg = V.assign(dl.recs, candidates, { maxAccuracyM: s.maxAccuracyM });
    info.assignment = asg.totals;
    const parks = s.projectId ? candidates.filter((p) => asg.byPark.get(p.id)?.recs.length) : candidates;
    run.surveyAll = dl.recs; run.surveyParks = parks; run.surveyRecs = new Map(parks.map((p) => [p.id, asg.byPark.get(p.id) || { recs: [], obscuredNear: 0, lowAccuracy: 0, accuracyUnknown: 0 }]));
    run.surveyIncomplete = (p) => dl.truncated || dl.failed.some((f) => G.bboxIntersects(f.box, p.bbox));
    info.parks = parks.map((p) => p.id);
    // statewide context; each part may fail alone (its test then cannot be judged)
    try {
      const place = await V.statePlace(run.boundary?.name || s.state, { signal: cb.signal }); info.statePlace = place;
      try { info.fruiting = V.fruitingMonths(await V.monthHistogram(place.id, taxon.id, { signal: cb.signal }), s.fruitingMinShare ?? 0.05); } catch (e) { if (e.kind === 'aborted') throw e; info.errors.push('Monthly records: ' + e.message); }
      try { const its = await V.stateITSCounts(place.id, taxon.id, { signal: cb.signal }); info.stateITS = { species: its.species, complete: its.complete }; run.stateITS = its.counts; } catch (e) { if (e.kind === 'aborted') throw e; info.errors.push('Statewide ITS counts: ' + e.message); }
    } catch (e) { if (e.kind === 'aborted') throw e; info.errors.push('State place: ' + e.message); }
    V.tabulate(run);
    return info;
  };
  /** (Re)build p.survey for every park from the records already downloaded, with the current settings
      (includeLichens, default true; wellSequencedMin). Cheap: the page calls it again when a switch changes. */
  V.tabulate = function (run) {
    const s = run.settings, info = run.survey || {};
    for (const p of run.surveyParks || []) {
      const a = run.surveyRecs.get(p.id), recs = s.includeLichens === false ? a.recs.filter((r) => !r.lich) : a.recs;
      p.survey = Object.assign(V.parkTable(a.recs, { lichens: s.includeLichens !== false }), { obscuredNear: a.obscuredNear, lowAccuracyExcluded: a.lowAccuracy, accuracyUnknown: a.accuracyUnknown, incomplete: run.surveyIncomplete(p) });
      p.survey.spread = V.spread(p, recs);
      p.survey.seasonal = info.fruiting ? V.seasonal(p.survey, info.fruiting) : null;
      p.survey.sequencing = V.sequencingPriority(p.survey, run.stateITS || null, { wellSequencedMin: s.wellSequencedMin });
    }
    return run;
  };
})(typeof window !== 'undefined' ? window : globalThis);
