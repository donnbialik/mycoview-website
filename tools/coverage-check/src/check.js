/* Coverage Check UI: where to look, one button, a map and a list of parks with rating bars.
   All analysis lives in the shared engine (survey, returns, coverage); this file orchestrates and renders. */
(function (root) {
  const FHX = root.FHX, P = FHX.pipeline, A = FHX.atlas, S = FHX.sources, V = FHX.survey, R = FHX.returns, C = FHX.coverage, K = FHX.canada;
  const $ = (id) => document.getElementById(id), esc = FHX.esc;
  const fmt = (x, d = 0) => (x == null || !Number.isFinite(Number(x)) ? '—' : Number(x).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
  const pct = (x) => (x == null ? '—' : Math.round(100 * x) + '%');
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const KEY = 'mv.coverageCheck';
  let run = null, controller = null;
  const store = (() => { let u = {}; try { u = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) {} return u; })();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) {} };
  const FORM = ['login', 'state', 'where', 'radius', 'where2', 'effort', 'lichens', 'd1', 'years', 'minSpp', 'wseq', 'quality', 'ease', 'sort', 'nonsite'];
  const restoreForm = () => { for (const id of FORM) if (store[id] != null && $(id)) { if ($(id).type === 'checkbox') $(id).checked = !!store[id]; else $(id).value = store[id]; } };
  const storeForm = () => { for (const id of FORM) store[id] = $(id).type === 'checkbox' ? $(id).checked : $(id).value; save(); };

  // ---------- settings ----------
  function form() {
    const v = (id) => $(id).value, n = (id) => Number($(id).value);
    return { login: v('login').trim().replace(/^@/, ''), state: v('state'), where: v('where'), radiusKm: n('radius'), where2: v('where2').trim(), d1: v('d1'), quality: v('quality'), includeEasements: $('ease').checked };
  }
  /** Settings that only change how downloaded records are read: applied without a new download. */
  function liveSettings() {
    return { returnsEffort: $('effort').value, includeLichens: $('lichens').checked, returnsMaxYears: Number($('years').value), minForaySpecies: Number($('minSpp').value), returnsWeightSeq: Number($('wseq').value) };
  }
  const dlKey = (f) => [f.state, f.where, f.radiusKm, f.where2.toLowerCase(), f.login.toLowerCase(), f.d1, f.quality, f.includeEasements].join('|');

  // ---------- status ----------
  function busy(on) { $('go').disabled = on; $('status').style.display = on ? 'flex' : 'none'; if (!on) $('bar').style.width = '0'; }
  function status(text, frac, eta) { $('stageText').textContent = text; if (frac != null) $('bar').style.width = Math.round(Math.min(0.98, frac) * 100) + '%'; $('eta').textContent = eta || ''; }
  function warn(msg) { const w = $('warn'); w.style.display = msg ? 'block' : 'none'; w.innerHTML = msg || ''; }
  function src(id, ok, text) { const c = $('src-' + id); if (!c) return; c.classList.toggle('live', ok === true); c.classList.toggle('fail', ok === false); c.querySelector('.st').textContent = text; }
  const minutes = (sec) => (sec < 50 ? 'less than a minute' : 'about ' + Math.max(1, Math.round(sec / 60)) + ' min');

  // ---------- your spots (for "Near my observations") ----------
  /** Places you have collected at on two or more days: your public observations binned into ~1 km cells
      (0.01°), keeping cells with 2+ distinct dates. Every such spot gets its own circle, so a second area you
      work (West Branch, say) is covered as well as the one around home; a one-off record far away is not. */
  function mySpots(run) {
    const cells = new Map();
    for (const pull of run.myPulls || []) for (const o of pull.obs) {
      if (o.obscured) continue;
      const [la, ln] = String(o.location || '').split(',').map(Number); if (!Number.isFinite(la) || !Number.isFinite(ln)) continue;
      const k = Math.round(la * 100) + ':' + Math.round(ln * 100);
      if (!cells.has(k)) cells.set(k, { lat: 0, lng: 0, n: 0, days: new Set() });
      const c = cells.get(k); c.lat += la; c.lng += ln; c.n++; if (o.observed_on) c.days.add(String(o.observed_on).slice(0, 10));
    }
    return [...cells.values()].filter((c) => c.days.size >= 2).map((c) => ({ lat: c.lat / c.n, lng: c.lng / c.n, obs: c.n, days: c.days.size }));
  }
  const nearSpot = (run, pt) => run.spots.some((q) => FHX.km(q, pt) <= run.spotKm);

  // ---------- regions (for "Near my observations") ----------
  /** Your spots grouped into regions: spots whose circles touch (centres within twice the distance) are one
      region, so home turf and a far-off area you visit (Hocking from Akron, say) are rated separately. "New to
      the area" and the fresh-place rate are worked out within each region, because the choice the rating
      informs is "go back here or try another place near here". Works for any username: one region for
      someone who collects in one area, several for someone who travels. */
  function makeRegions(run) {
    const sp = run.spots, n = sp.length, parent = sp.map((_, i) => i), find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (FHX.km(sp[i], sp[j]) <= 2 * run.spotKm) parent[find(i)] = find(j);
    const by = new Map(); sp.forEach((q, i) => { const r = find(i); if (!by.has(r)) by.set(r, []); by.get(r).push(i); });
    run.spotRegion = new Array(n);
    const regions = [...by.values()].map((idx, k) => { idx.forEach((i) => (run.spotRegion[i] = k)); return { k, spots: idx.map((i) => sp[i]), days: idx.reduce((a, i) => a + sp[i].days, 0) }; });
    return regions;
  }
  /** Index of the region whose nearest spot is closest to a point (local flat-earth distance: fine at this scale). */
  function regionOf(run, lat, lng) {
    let best = Infinity, k = 0; const kx = Math.cos((lat * Math.PI) / 180);
    for (let i = 0; i < run.spots.length; i++) { const q = run.spots[i], dy = q.lat - lat, dx = (q.lng - lng) * kx, d = dx * dx + dy * dy; if (d < best) { best = d; k = run.spotRegion[i]; } }
    return k;
  }
  /** Rate each region on its own records and parks; one region = the plain whole-area rating. */
  function measureByRegion(run) {
    if (!run.spots || !run.regions || run.regions.length < 2) { run.regionInfo = null; R.measure(run); for (const p of run.surveyParks) p.regionK = null; return; }
    const recsBy = run.regions.map(() => []), parksBy = run.regions.map(() => []);
    for (const r of run.surveyAll || []) if (r.lat != null && r.lng != null) recsBy[regionOf(run, r.lat, r.lng)].push(r);
    for (const p of run.surveyParks) { p.regionK = regionOf(run, p.rep.lat, p.rep.lng); parksBy[p.regionK].push(p); }
    run.regionInfo = run.regions.map((g, k) => {
      const sub = { settings: run.settings, surveyAll: recsBy[k], surveyParks: parksBy[k], surveyRecs: run.surveyRecs };
      const info = parksBy[k].length ? R.measure(sub) : null;
      const counties = new Map(); for (const p of parksBy[k]) if (p.county) counties.set(p.county, (counties.get(p.county) || 0) + (p.survey?.visitDays || 0));
      const top = [...counties.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c.replace(/ County$/, ''));
      const label = top.length ? (top.length === 1 ? top[0] + (/(county|division)$/i.test(top[0]) ? '' : ' County') : (top.length > 2 ? top.slice(0, 2).join(', ') + ' and nearby' : top.join(' and ') + ' Counties')) : 'Region ' + (k + 1);
      return { k, label, info, spots: g.spots.length, days: g.days, records: recsBy[k].length, parks: parksBy[k] };
    }).sort((a, b) => b.days - a.days);
    run.returnsInfo = run.regionInfo.find((g) => g.info)?.info || R.measure(run); // mode and window are the same in every region
  }
  const infoOf = (p) => (p.regionK != null && run.regionInfo ? run.regionInfo.find((g) => g.k === p.regionK)?.info : null) || run.returnsInfo;
  const spotsBbox = (run) => run.spots.map((q) => K.circleBbox(q.lat, q.lng, run.spotKm + 2)).reduce((a, b) => ({ s: Math.min(a.s, b.s), w: Math.min(a.w, b.w), n: Math.max(a.n, b.n), e: Math.max(a.e, b.e) }));

  // ---------- one park listed once ----------
  /** Same-named fragments next to each other become one park: PAD-US lists some preserves parcel by parcel
      ("Princess Ledges Nature Preserve 29", "… 46") or under two spellings ("Silver Creek Metropark" and
      "Silver Creek Metro Park"; "Hinckley" and "Hinckley Reservation"). Names are compared without
      designation words and parcel numbers; parks join only if their outlines lie within linkKm of each other.
      The largest keeps its id and name (without a parcel number), the others become aliases. */
  function mergeFragments(props, linkKm = 1.5) {
    const key = (p) => A.nameTokens(p.name).filter((t) => !/^\d+$/.test(t)).join(' ');
    const groups = new Map();
    for (const p of props) { const k = key(p); if (!k) continue; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
    const drop = new Set();
    const pad = (bb) => { const dy = linkKm / 110.574, dx = linkKm / (111.32 * Math.cos((((bb.s + bb.n) / 2) * Math.PI) / 180)); return { s: bb.s - dy, n: bb.n + dy, w: bb.w - dx, e: bb.e + dx }; };
    for (const ps of groups.values()) {
      if (ps.length < 2) continue;
      const parent = ps.map((_, i) => i), find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
      for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) if (FHX.geo.bboxIntersects(pad(ps[i].bbox), ps[j].bbox)) parent[find(i)] = find(j);
      const cl = new Map(); ps.forEach((p, i) => { const r = find(i); if (!cl.has(r)) cl.set(r, []); cl.get(r).push(p); });
      for (const m of cl.values()) {
        if (m.length < 2) continue;
        m.sort((a, b) => b.areaKm2 - a.areaKm2);
        const base = m[0];
        for (const o of m.slice(1)) {
          base.parts = base.parts.concat(o.parts); base.aliases.push(o.name, ...o.aliases); base.osmIds = base.osmIds.concat(o.osmIds); base.objectIds = base.objectIds.concat(o.objectIds);
          if (!base.county && o.county) base.county = o.county; drop.add(o);
        }
        base.name = base.name.replace(/\s+\d+$/, ''); base.bbox = FHX.geo.partsBbox(base.parts); base.areaKm2 = FHX.geo.partsArea(base.parts); base.nParts = base.parts.length; base.mergedFragments = m.length;
      }
    }
    return props.filter((p) => !drop.has(p));
  }
  /** Places that are not natural areas: shown only when "Include golf courses, ski areas…" is on. */
  const NONSITE = /\b(golf|country club|ski (resort|area|hill)|stadium|ballpark|shooting|gun club|rod (and|&) gun|sportsm[ae]n'?s? club|speedway|raceway)\b/i;
  const nonsite = (p) => NONSITE.test(p.name);

  // ---------- Canada: parks for the chosen area only ----------
  /** In Canada parks come in prebuilt tiles, one per census division (CPCAD + OpenStreetMap; see
      shared-engine/src/canada.js). Only the divisions the area touches are loaded. */
  async function loadCanadianParks(next, f, signal) {
    const st = next.settings, bare = (c) => FHX.normName(String(c || '').replace(/\b(county|counties|census division|division|regional municipality|regional district|united counties|district|municipality)\b/gi, ''));
    let area;
    if (f.where === 'counties') {
      const want = f.where2.split(/[,;]+/).map(bare).filter(Boolean);
      if (!next.counties.length) throw new FHX.FetchError('Census divisions for ' + next.boundary.name + ' could not be loaded from Statistics Canada, so names cannot be matched. Try again, or choose a point instead.', 'network');
      const hit = next.counties.filter((c) => want.includes(bare(c.name)));
      const missing = want.filter((w) => !next.counties.some((c) => bare(c.name) === w));
      if (missing.length) throw new FHX.FetchError('No census division in ' + next.boundary.name + ' is called ' + missing.map((m) => '“' + m + '”').join(', ') + '. Some names there: ' + next.counties.slice(0, 12).map((c) => c.name).join(', ') + '.', 'user');
      area = { divisions: hit.map((c) => c.geoid) };
    } else if (st.projectId) {
      const fungi = await S.resolveTaxon('Fungi', { signal }), bb = await K.projectBounds(st.projectId, fungi.id, { signal });
      if (!bb) throw new FHX.FetchError('That project has no fungus records with public locations, so there are no parks to check.', 'user');
      area = { bbox: bb };
    } else if (next.spots) area = { bbox: spotsBbox(next) };
    else { const [la, ln] = st.focusPoint.split(',').map(Number); area = { bbox: K.circleBbox(la, ln, st.focusKm + 2) }; }
    status('Loading parks and protected areas…', 0.05);
    const pk = await K.parks(f.state, area, { signal, progress: (m) => status(m, 0.05) });
    next.props = pk.props; next.parksReport = pk.report;
    if (next.counties.length) A.assignCounties(next.props, next.counties);
    next.props = mergeFragments(next.props);
    next.idIndex = A.index(next.props); src('padus', true, 'live');
    if (f.login) await P.loadMyVisits(next, { signal }); // your days per park need the parks, which Canada loads only now (from the saved copy)
    if (pk.report.failedTiles.length) next.parkWarning = 'Parks for ' + pk.report.failedTiles.length + ' census division(s) could not be loaded (' + esc(pk.report.failedTiles.join('; ')) + '), so parks there are missing. Press Check again to retry.';
  }

  // ---------- the one button ----------
  async function check() {
    storeForm(); warn('');
    const f = form();
    const CA = K.isCanada(f.state);
    if (f.where === 'counties' && !f.where2) { warn(CA ? 'Type one or more census division names, for example “Ottawa, Lanark”.' : 'Type one or more county names, for example “Summit, Portage”.'); return; }
    if (f.where === 'near' && !f.login) { warn('Enter your iNaturalist username to search near your observations, or choose another option.'); return; }
    if (f.where === 'point' && !/^-?\d+(\.\d+)?[,\s]+-?\d+(\.\d+)?$/.test(f.where2)) { warn('Type a point as latitude, longitude, for example “41.13, -81.57”.'); return; }
    if (f.where === 'project' && !f.where2) { warn('Paste an iNaturalist project link, or type its name.'); return; }
    controller = new AbortController(); const signal = controller.signal; busy(true);
    const t0 = Date.now();
    try {
      status('Mapping parks and preserves…', 0.02);
      const s = Object.assign(P.defaultSettings(), { state: f.state, d1: f.d1, d2: FHX.todayISO(), quality: f.quality, includeEasements: f.includeEasements, myLogins: f.login, coverageTaxon: 'Fungi' }, liveSettings());
      const next = P.newRun(s);
      next.boundary = CA ? await K.boundary(f.state, { signal }) : await S.stateBoundary(f.state, { signal });
      try { next.counties = CA ? await K.divisions(next.boundary.fips, { signal }) : await S.counties(next.boundary.fips, { signal }); } catch (e) { next.counties = []; }
      if (!CA) { // US: the whole state's PAD-US parcels, as before. Canada: only the tiles the area touches, below.
        const pad = await S.padus(f.state, { signal, progress: (m) => status(m, 0.04) });
        next.props = A.fromPadus(pad.features, f.state); if (next.counties.length) A.assignCounties(next.props, next.counties);
        next.props = mergeFragments(next.props);
        next.idIndex = A.index(next.props); src('padus', true, 'live');
      }
      if (f.login) { status('Reading your observations…', 0.06); await P.loadMyVisits(next, { signal }); }
      // the area
      const st = next.settings; st.focusPoint = ''; st.focusKm = 0; st.focusCounties = ''; st.projectId = null;
      if (f.where === 'counties') { st.focusCounties = f.where2; next.areaLabel = CA ? f.where2 + (f.where2.includes(',') ? ' (census divisions)' : ' (census division)') : f.where2 + (/count/i.test(f.where2) ? '' : f.where2.includes(',') ? ' counties' : ' County'); }
      else if (f.where === 'near') {
        const spots = mySpots(next);
        if (!spots.length) throw new FHX.FetchError('No public fungus observations by ' + esc(f.login) + ' were found in ' + next.boundary.name + ' on two or more days at one spot, so there is nothing to search near. Choose counties or a point instead.', 'user');
        next.spots = spots; next.spotKm = f.radiusKm; next.centre = P.myCentre(next) || spots[0]; next.regions = makeRegions(next);
        next.areaLabel = 'within ' + f.radiusKm + ' km of the ' + spots.length + (spots.length === 1 ? ' spot' : ' spots') + ' you have collected at on 2+ days' + (next.regions.length > 1 ? ' (' + next.regions.length + ' regions, each rated on its own)' : '');
      }
      else if (f.where === 'point') { const [la, ln] = f.where2.split(/[,\s]+/).map(Number); st.focusPoint = la + ',' + ln; st.focusKm = f.radiusKm; next.centre = { lat: la, lng: ln }; next.areaLabel = 'within ' + f.radiusKm + ' km of ' + la.toFixed(3) + ', ' + ln.toFixed(3); }
      else { const pj = await V.resolveProject(f.where2, { signal }); st.projectId = pj.id; next.project = pj; next.areaLabel = 'the parks holding records of the project “' + pj.title + '”'; }
      if (CA) await loadCanadianParks(next, f, signal);
      const parks = st.projectId ? null : V.selectParks(next).filter((p) => !next.spots || nearSpot(next, p.rep));
      if (parks && !parks.length) throw new FHX.FetchError('No named parks or preserves were found in that area. Check the ' + (CA ? 'census division names (for example “Ottawa, Lanark”)' : 'county names (for example “Summit, Portage”)') + ' or widen the distance.', 'user');
      // how big is the download? one count request, then an honest estimate
      const fungi = await S.resolveTaxon('Fungi', { signal });
      const bb = st.projectId ? FHX.geo.bbox(next.boundary.shape) : parks.reduce((b, p) => ({ s: Math.min(b.s, p.bbox.s), w: Math.min(b.w, p.bbox.w), n: Math.max(b.n, p.bbox.n), e: Math.max(b.e, p.bbox.e) }), { s: 90, w: 180, n: -90, e: -180 });
      const cq = { taxon_id: String(fungi.id), swlat: bb.s.toFixed(5), swlng: bb.w.toFixed(5), nelat: bb.n.toFixed(5), nelng: bb.e.toFixed(5), d1: st.d1, d2: st.d2, quality_grade: st.quality, per_page: '0' }; if (st.projectId) cq.project_id = String(st.projectId);
      const upTo = Number((await FHX.fetchJSON(S.ENDPOINTS.inat + '?' + new URLSearchParams(cq), { label: 'iNat count', signal })).total_results) || 0;
      next.expected = upTo;
      const perRec = 1.2 / 200; let started = Date.now();
      status('Downloading fungus records (up to ' + fmt(upTo) + ')…', 0.08, minutes(upTo * perRec) + ' left (less if downloaded before)');
      const cb = { signal, stage: () => {}, progress: () => {}, tick: (_k, d) => {
        const el = (Date.now() - started) / 1000, rate = d > 400 && el > 5 ? el / d : perRec, left = Math.max(0, upTo - d) * rate;
        status('Downloading fungus records: ' + fmt(d) + ' of up to ' + fmt(upTo) + '…', 0.08 + 0.85 * (upTo ? d / upTo : 0), minutes(left) + ' left');
      } };
      if (parks) cb.parks = parks;
      await V.measure(next, cb);
      src('inat', true, 'live');
      status('Rating parks…', 0.96);
      run = next; run.downloadKey = dlKey(f); run.took = (Date.now() - t0) / 1000;
      recompute(); render();
      const info = run.survey;
      if (info.download.truncated) warn('The download stopped at its safety limit of ' + fmt(info.download.records) + ' records, so some parks are incomplete (marked). Choose a smaller area.');
      else if (info.download.failedBoxes.length) warn('Part of the area could not be downloaded (' + info.download.failedBoxes.length + ' map squares); parks touching it are marked incomplete. Press Check again to retry just those.');
      else if (run.parkWarning) warn(run.parkWarning);
      else if (info.errors.length) warn('Some statewide context could not be loaded: ' + esc(info.errors.join('; ')) + '. Fruiting-month and statewide sequencing steps are left out; the ratings are unaffected.');
    } catch (e) {
      if (/inaturalist/i.test(e.message)) src('inat', false, 'error'); if (/PAD-US|arcgis|statcan|Canadian park|census division/i.test(e.message)) src('padus', false, 'error');
      if (e.kind === 'aborted') warn('Stopped. Everything downloaded so far is kept; press Check to continue.');
      else if (e.kind === 'user') warn(esc(e.message));
      else warn('Something went wrong: ' + esc(e.message) + '. Nothing unverified is shown; press Check to retry (downloaded data is kept).');
      console.error(e);
    } finally { busy(false); }
  }

  /** Re-read the downloaded records with the live settings (effort kind, lichens, window, weights). */
  function recompute() {
    Object.assign(run.settings, liveSettings());
    V.tabulate(run); measureByRegion(run);
    for (const p of run.surveyParks) {
      const s = p.survey;
      p.cov = s.inc.T >= 10 && s.taxa.length >= 30 ? Object.assign(C.summarize(s.inc, { B: 0 }), { per10: C.richnessAt(C.stats(s.inc), s.inc.T + 10) - s.taxa.length }) : null;
      p.mine = run.myVisits?.byProp?.get(p.id) || null;
    }
  }

  // ---------- rendering ----------
  const COLORS = { 'still hot': '#C2410C', warm: '#D9921A', cooling: '#5F86AD', cold: '#46566A', 'no baseline': '#8A8F98' };
  const GREY = '#8A8F98';
  const color = (p) => (stateOf(p) !== 'untried' ? COLORS[p.returns.rating.label] || GREY : GREY);
  const pl = (n, one, many) => fmt(n) + ' ' + (Number(n) === 1 ? one : many);
  const EFFORT = { foray: ['foray', 'forays'], sequencing: ['sequencing visit', 'sequencing visits'], all: ['visit', 'visits'] };
  const ew = (n, mode = run.returnsInfo.mode) => EFFORT[mode][n === 1 ? 0 : 1];
  const listed = () => run.surveyParks.filter((p) => p.survey.records > 0 && ($('nonsite').checked || !nonsite(p)));
  const judged = (p) => !p.returns.rating.fewVisits;
  /** rated: 5+ chosen visits in the window. early: 1-4, shown with a lighter bar that starts optimistic and
      cools only as visits come back empty (the rating's prior). untried: none in the window, presumed worth a try. */
  const stateOf = (p) => (judged(p) ? 'rated' : p.returns.effort > 0 ? 'early' : 'untried');
  const foundSomething = (p) => p.returns.newArea + p.returns.newSeq > 0;
  const hasMine = () => !!(run.settings.myLogins && run.myVisits);

  function render() {
    $('resSec').style.display = 'block';
    const info = run.survey, ri = run.returnsInfo, b = ri.baseline, L = listed();
    const tile = (v, l, h) => '<div class="tile"' + (h ? ' data-help="' + esc(h) + '"' : '') + '><div class="v">' + v + '</div><div class="l">' + l + '</div></div>';
    $('summary').style.display = 'grid';
    $('summary').innerHTML = tile(fmt(info.parks.filter((p) => $('nonsite').checked || !nonsite(p)).length), 'parks and preserves ' + (/^(within|the parks)/.test(run.areaLabel) ? '' : 'in ') + esc(run.areaLabel), (K.isCanada(run.settings.state) ? 'Named parks and protected areas from CPCAD and OpenStreetMap (unnamed areas' + (run.settings.includeEasements ? '' : ' and privately owned conservation land') + ' left out)' + (run.parksReport?.built ? '; park data built ' + esc(String(run.parksReport.built).slice(0, 10)) : '') + '.' : 'Named PAD-US properties in the area (unnamed parcels' + (run.settings.includeEasements ? '' : ' and private easements') + ' left out).')) +
      tile(fmt(L.length), 'with fungus records', 'Parks with at least one placed record since ' + esc(run.settings.d1) + '. The rest have none: Spot Finder is the tool for those.') +
      tile(fmt(info.assignment.placed), 'records inside parks', fmt(info.download.records) + ' records downloaded; ' + fmt(info.assignment.obscured) + ' obscured (cannot be placed), ' + fmt(info.assignment.lowAccuracy) + ' less precise than 500 m.') +
      (run.regionInfo ? tile(fmt(run.regionInfo.length), 'regions, each rated on its own', 'Your spots fall into ' + run.regionInfo.length + ' separate areas (circles that do not touch). Each is rated against fresh places in that region, and “new” means new to that region.') :
      tile(b.general == null ? '—' : fmt(b.general, 2), 'new-to-area species per ' + ew(1) + ' at fresh places', 'Pooled over ' + esc(b.basis) + ': ' + fmt(b.effort) + ' ' + ew(b.effort) + ' at ' + fmt(b.parks) + ' parks in the last ' + run.settings.returnsMaxYears + ' years. First sequences: ' + (b.seq == null ? '—' : fmt(b.seq, 2)) + ' per ' + ew(1) + '.'));
    $('summaryNote').innerHTML = run.regionInfo ? 'History from ' + esc(ri.historyFrom || '—') + '. ' + run.regionInfo.filter((g) => g.info).map((g) => esc(g.label) + ': ' + fmt(g.info.areaTaxa) + ' species and provisional names, ' + fmt(g.info.areaSequencedTaxa) + ' sequenced').join(' · ') + '.' + (run.took ? ' · Took ' + minutes(run.took) + '.' : '') : 'Area history from ' + esc(ri.historyFrom || '—') + ': ' + fmt(ri.areaTaxa) + ' species and provisional names, ' + fmt(ri.areaSequencedTaxa) + ' with an ITS sequence.' + (ri.historyShort ? ' <span style="color:var(--warn)">The history starts late, so more finds will look new than really are (Adjust → History from).</span>' : '') +
      (run.took ? ' · Took ' + minutes(run.took) + (info.download.cachedLeaves === info.download.leaves ? ' (all from the saved copy).' : '.') : '');
    $('resNote').innerHTML = 'Counting ' + esc(EFFORT[ri.mode][1]) + ' in the last ' + run.settings.returnsMaxYears + ' years' + (run.settings.includeLichens ? '' : ', lichens left out') + '. A full bar means recent visits there found as much new as visits to a fresh place' + (run.regionInfo ? ' in the same region' : b.basis.startsWith('all') ? ' (here measured over all parks, because lightly visited ones had too few ' + esc(EFFORT[ri.mode][1]) + ')' : '') + '.';
    $('legendbar').innerHTML = Object.entries(COLORS).filter(([k]) => k !== 'no baseline').map(([k, c]) => '<span style="display:inline-flex;align-items:center;gap:4px"><span style="width:10px;height:10px;border-radius:50%;background:' + c + '"></span>' + k + '</span>').join(' ');
    renderGroups(); renderMap(L);
  }
  function order(list) {
    const k = $('sort').value, sc = (p) => p.returns.rating.score ?? -1;
    const by = { score: (a, b) => sc(b) - sc(a) || b.returns.effort - a.returns.effort, cool: (a, b) => sc(a) - sc(b) || b.returns.effort - a.returns.effort, visits: (a, b) => b.survey.visitDays - a.survey.visitDays, name: (a, b) => a.name.localeCompare(b.name) }[k];
    return list.slice().sort(by);
  }
  function renderGroups() {
    if (!run.regionInfo) { $('groups').innerHTML = groupsHTML(listed()); return; }
    const L = new Set(listed());
    $('groups').innerHTML = run.regionInfo.map((g) => {
      const ps = g.parks.filter((p) => L.has(p)); if (!ps.length) return '';
      const b = g.info?.baseline;
      return '<section class="region"><h3 class="rgh">' + esc(g.label) + ' <span class="dim">· ' + pl(g.spots, 'of your spots', 'of your spots') + ' · ' + pl(ps.length, 'park', 'parks') + ' with records</span></h3>' +
        '<p class="dim" style="margin:0 0 6px">Fresh places here: ' + (b && b.general != null ? fmt(b.general, 2) + ' new species per ' + esc(ew(1)) + ' (' + esc(b.basis) + ')' : 'too few visits to set a comparison, so parks here cannot be rated') + '.</p>' + groupsHTML(ps) + '</section>';
    }).join('');
  }
  function groupsHTML(L) {
    const byVisits = (a, b) => b.survey.visitDays - a.survey.visitDays || a.name.localeCompare(b.name);
    const byName = (a, b) => a.name.localeCompare(b.name), sortU = (list) => list.slice().sort($('sort').value === 'name' ? byName : byVisits);
    const scored = (list) => order(list.filter((p) => stateOf(p) !== 'untried'));
    const drawer = (list, label) => (list.length ? '<details class="drawer" style="margin-top:4px"><summary>' + label + '</summary><div class="in">' + list.map(row).join('') + '</div></details>' : '');
    const W = esc(EFFORT[run.returnsInfo.mode][1]), Y = run.settings.returnsMaxYears;
    if (hasMine()) {
      const mine = L.filter((p) => p.mine), other = L.filter((p) => !p.mine);
      const mineTop = scored(mine), mineUntried = sortU(mine.filter((p) => stateOf(p) === 'untried'));
      const promising = order(other.filter((p) => stateOf(p) === 'rated' || (stateOf(p) === 'early' && foundSomething(p))));
      const rest = sortU(other.filter((p) => !promising.includes(p))), restBig = rest.filter((p) => p.survey.visitDays >= 3), restSmall = rest.filter((p) => p.survey.visitDays < 3);
      return '<div class="group"><h3>Your places (' + mine.length + ')</h3><p>Parks where you have recorded fungi. Rated ones have 5+ ' + W + ' in the last ' + Y + ' years; early ones 1–4, read as a first impression.</p>' +
          (mineTop.length ? mineTop.map(row).join('') : '<p class="dim">None of your places has ' + W + ' in the last ' + Y + ' years.</p>') + drawer(mineUntried, 'Show ' + pl(mineUntried.length, 'of your places', 'of your places') + ' with no ' + W + ' in the last ' + Y + ' years') + '</div>' +
        '<div class="group"><h3>Other places nearby (' + other.length + ')</h3><p>Alternatives to going back. First: those whose recent ' + W + ' are still turning up new things. The rest have no ' + W + ' lately, or recent ones found nothing new; untried places are presumed worth a try.</p>' +
          (promising.length ? promising.map(row).join('') : '<p class="dim">None with recent finds.</p>') +
          drawer(restBig, 'Show ' + pl(restBig.length, 'other park', 'other parks') + ' with 3 or more visit-days') + drawer(restSmall, 'Show ' + pl(restSmall.length, 'park', 'parks') + ' with only 1–2 visit-days') +
          '<p class="dim" style="margin-top:6px">Parks with no fungus records at all are left out: <a href="/investigate/spot-finder/">Spot Finder</a> looks for those.</p></div>';
    }
    const rated = order(L.filter((p) => stateOf(p) === 'rated')), early = order(L.filter((p) => stateOf(p) === 'early')), untried = sortU(L.filter((p) => stateOf(p) === 'untried'));
    const uBig = untried.filter((p) => p.survey.visitDays >= 3), uSmall = untried.filter((p) => p.survey.visitDays < 3);
    return '<div class="group"><h3>Rated (' + rated.length + ')</h3><p>Parks with 5 or more ' + W + ' in the last ' + Y + ' years.</p>' + (rated.length ? rated.map(row).join('') : '<p class="dim">None yet. Try “Every visit”, or a longer window in Adjust.</p>') + '</div>' +
      '<div class="group"><h3>Early (' + early.length + ')</h3><p>1–4 ' + W + ' in the last ' + Y + ' years: the bar starts full and cools only as visits come back empty, so read it as a first impression.</p>' + early.map(row).join('') + '</div>' +
      '<div class="group"><h3>Untried lately (' + untried.length + ')</h3><p>No ' + W + ' in the last ' + Y + ' years: presumed worth a try. Listed by visit-days. Parks with no fungus records at all are left out: <a href="/investigate/spot-finder/">Spot Finder</a> looks for those.</p>' +
        drawer(uBig, 'Show ' + pl(uBig.length, 'park', 'parks') + ' with 3 or more visit-days') + drawer(uSmall, 'Show ' + pl(uSmall.length, 'park', 'parks') + ' with only 1–2 visit-days') + '</div>';
  }

  const arrowHTML = (t, what) => (!t ? '' : '<span class="arrow ' + (t.direction === 'falling' ? 'down' : t.direction === 'rising' ? 'up' : '') + '" data-help="' + esc(what + ' per visit: ' + fmt(t.was, 2) + ' in the earlier period, ' + fmt(t.now, 2) + ' now.') + '">' + (t.direction === 'falling' ? '↓ ' : t.direction === 'rising' ? '↑ ' : '→ ') + what + ' ' + t.direction + '</span>');
  function meter(p) {
    const g = p.returns.rating, sc = g.score, st = stateOf(p), r = p.returns, n = r.effort, mode = r.mode;
    if (st === 'untried') return '<div class="rate"><span class="rlabel" style="color:' + GREY + '" data-help="' + esc('No ' + EFFORT[mode][1] + ' here in the last ' + run.settings.returnsMaxYears + ' years, so nothing says it has cooled.') + '">untried: no ' + esc(EFFORT[mode][1]) + ' in the last ' + run.settings.returnsMaxYears + ' years, presumed worth a try</span></div>';
    const bar = '<div class="meter' + (st === 'early' ? ' early' : '') + '" role="img" aria-label="Rating ' + (sc == null ? 'unknown' : Math.round(sc) + ' of 100') + (st === 'early' ? ', early' : '') + '"><div style="width:' + (sc == null ? 0 : sc) + '%;background:' + color(p) + '"></div></div>';
    if (st === 'early') {
      const what = foundSomething(p) ? 'found ' + pl(r.newArea, 'new species', 'new species') + (r.newSeq ? ' and ' + pl(r.newSeq, 'first sequence', 'first sequences') : '') + ': promising' : n >= 3 ? 'nothing new yet: first signs of cooling' : 'nothing new yet';
      return '<div class="rate">' + bar + '<span class="rlabel" style="color:' + color(p) + '" data-help="' + esc('Fewer than 5 ' + EFFORT[mode][1] + ' in the period. The bar starts full and only cools as visits come back empty (about 10 empty ' + EFFORT[mode][1] + ' bring it to warm), so read it as a first impression.') + '">early: ' + esc(pl(n, ew(1, mode), ew(2, mode))) + ', ' + esc(what) + '</span></div>';
    }
    return '<div class="rate">' + bar +
      '<span class="rlabel" style="color:' + color(p) + '">' + esc(g.label) + '</span><span class="rnum" data-help="' + esc('Species part ' + (g.general == null ? '—' : Math.round(g.general)) + ', sequencing part ' + (g.seq == null ? '—' : Math.round(g.seq)) + ' (each out of 100).') + '">' + (sc == null ? '' : Math.round(sc) + '/100') + '</span>' +
      arrowHTML(p.returns.trend.general, 'species') + arrowHTML(p.returns.trend.seq, 'sequencing') + '</div>';
  }

  function foundLine(p) {
    const r = p.returns, n = r.effort;
    if (!n) return '<div class="found dim">No ' + esc(EFFORT[r.mode][1]) + ' in the last ' + run.settings.returnsMaxYears + ' years' + (r.previous.effort ? ' (' + r.previous.effort + ' in the ' + run.settings.returnsMaxYears + ' years before, which found ' + r.previous.newArea + ' new species).' : '.') + '</div>';
    return '<div class="found">' + n + ' ' + esc(ew(n, r.mode)) + ' since ' + esc(r.from) + ' found <b>' + r.newArea + '</b> species new to the area' + (r.newProv ? ' (' + pl(r.newProv, 'provisional name', 'provisional names') + ')' : '') + ' and <b>' + r.newSeq + '</b> ' + (r.newSeq === 1 ? 'first sequence' : 'first sequences') + '.' +
      (r.previous.effort >= 5 ? ' <span class="dim">Before: ' + fmt(r.previous.newArea / r.previous.effort, 2) + ' new species per ' + esc(ew(1, r.mode)) + '; now ' + fmt(r.newArea / n, 2) + '.</span>' : '') + '</div>';
  }
  function todo(p) {
    const s = p.survey, out = [], fr = run.survey.fruiting;
    if (s.seasonal && fr && s.visitDays >= 5) {
      const never = s.seasonal.neverVisited, once = s.seasonal.oneYearOnly;
      if (never.length) out.push('Visit in ' + never.map((m) => MONTHS[m - 1]).join(', ') + ': fruiting ' + (never.length === 1 ? 'month' : 'months') + ' with no visits here yet.');
      else if (once.length) out.push(once.map((x) => MONTHS[x.month - 1]).join(', ') + ' only visited in one year (' + [...new Set(once.map((x) => x.year))].join(', ') + ').');
    }
    const q = s.sequencing; if (q && q.list.length) { const none = q.noneInState; out.push('Sequence: ' + fmt(q.list.length) + ' species seen here ' + (q.list.length === 1 ? 'has' : 'have') + ' no ITS record here' + (run.stateITS ? '; ' + fmt(none) + ' ' + (none === 1 ? 'has' : 'have') + ' none in ' + esc(run.boundary.name) : '') + '.'); }
    if (s.spread && s.spread.n >= 8 && s.spread.share < 0.6) out.push('Records reach ' + pct(s.spread.share) + ' of the park (within 250 m); the rest has none.');
    return out.length ? '<ul class="todo">' + out.slice(0, 3).map((x) => '<li>' + x + '</li>').join('') + '</ul>' : '';
  }
  function row(p) {
    const s = p.survey, mine = p.mine;
    return '<div class="park" id="park-' + esc(p.id) + '"><div class="hd"><div><b>' + esc(p.name) + '</b>' + (mine ? '<span class="mine" data-help="' + esc('You: ' + mine.obs + ' fungus observations on ' + mine.days + ' days here.') + '">you: ' + pl(mine.days, 'day', 'days') + '</span>' : '') +
      (s.incomplete ? ' <span class="tag t-warn">incomplete download</span>' : '') + '</div><div class="co">' + esc(p.county || '') + ' · ' + fmt(p.areaKm2 * 100) + ' ha · ' + pl(s.visitDays, 'visit-day', 'visit-days') + ', ' + pl(s.records, 'record', 'records') + '</div></div>' +
      meter(p) + foundLine(p) + todo(p) + '<details data-park="' + esc(p.id) + '"><summary>Details</summary><div class="det"></div></details></div>';
  }
  function detail(p) {
    const s = p.survey, r = p.returns, cov = p.cov, q = s.sequencing, ri = infoOf(p);
    const rr = (x) => (x.effort ? fmt(x.newArea / x.effort, 2) + ' / ' + fmt(x.newSeq / x.effort, 2) : '—');
    let h = '<table class="sub" style="max-width:720px"><thead><tr><th></th><th>' + esc(EFFORT[r.mode][1]) + '</th><th>new species</th><th>provisional</th><th>first sequences</th><th>per visit (species / sequences)</th></tr></thead><tbody>' +
      '<tr><td>Last ' + run.settings.returnsMaxYears + ' years</td><td class="n">' + r.effort + '</td><td class="n">' + r.newArea + '</td><td class="n">' + r.newProv + '</td><td class="n">' + r.newSeq + '</td><td class="n">' + rr(r) + '</td></tr>' +
      '<tr><td>' + run.settings.returnsMaxYears + ' years before</td><td class="n">' + r.previous.effort + '</td><td class="n">' + r.previous.newArea + '</td><td class="n">' + r.previous.newProv + '</td><td class="n">' + r.previous.newSeq + '</td><td class="n">' + rr(r.previous) + '</td></tr>' +
      '<tr><td>Fresh places' + (run.regionInfo ? ' in this region' : '') + '</td><td class="n">' + fmt(ri.baseline.effort) + '</td><td></td><td></td><td></td><td class="n">' + fmt(ri.baseline.general, 2) + ' / ' + fmt(ri.baseline.seq, 2) + '</td></tr></tbody></table>';
    h += '<div class="facts">' +
      '<div><b>All records here</b>' + fmt(s.records) + ' records, ' + fmt(s.visitDays) + ' visit-days by ' + fmt(s.observers) + ' observers, ' + esc(s.firstDate || '—') + ' to ' + esc(s.lastDate || '—') + '. ' + fmt(s.taxa.length) + ' species and provisional names; ' + pct(s.keyedShare) + ' of records identified that far.' + (s.lichenRecords ? ' ' + fmt(s.lichenRecords) + ' lichen records' + (s.lichensIncluded ? ' included.' : ' left out.') : '') + '</div>' +
      '<div><b>Left out</b>' + fmt(s.obscuredNear) + ' obscured records near the park (cannot be placed), ' + fmt(s.lowAccuracyExcluded) + ' less precise than 500 m' + (s.noDate ? ', ' + fmt(s.noDate) + ' without a date' : '') + '.</div>' +
      '<div><b>Coverage (background)</b>' + (cov ? pct(cov.coverage) + ' estimated sample coverage; Chao2 ' + fmt(cov.chao2.est) + ' species (95% interval ' + fmt(cov.chao2.lcl) + '–' + fmt(cov.chao2.ucl) + '); about ' + fmt(cov.per10, 1) + ' new species per 10 more visit-days. Later visits have found more than this predicts.' : 'Needs 10+ visit-days and 30+ species.') + '</div>' +
      '<div><b>Spread</b>' + (s.spread ? pct(s.spread.share) + ' of ' + s.spread.n + ' points about ' + fmt(s.spread.spacingKm * 1000) + ' m apart have a record within 250 m. <button class="linkbtn" type="button" data-boundary="' + esc(p.id) + '">Show on the map</button>' : '—') + '</div></div>';
    if (s.seasonal && run.survey.fruiting) {
      const rows = s.seasonal.rows;
      h += '<p style="margin:12px 0 4px"><b>Fruiting months</b> <span class="dim">(months with 5%+ of ' + esc(run.boundary.name) + '’s fungus records)</span></p><table class="sub" style="max-width:720px"><thead><tr><th>Month</th>' + rows.map((x) => '<th>' + MONTHS[x.month - 1] + '</th>').join('') + '</tr></thead><tbody><tr><td>Visit-days</td>' + rows.map((x) => '<td class="n"' + (x.visitDays ? '' : ' style="color:var(--bad)"') + '>' + x.visitDays + '</td>').join('') + '</tr><tr><td>Years</td>' + rows.map((x) => '<td class="n">' + x.years.length + '</td>').join('') + '</tr></tbody></table>';
    }
    if (q && q.list.length) {
      h += '<p style="margin:12px 0 4px"><b>Species to sequence here</b> <span class="dim">(seen here, no ITS record here; fewest ITS records in ' + esc(run.boundary.name) + ' first' + (run.stateITS ? '' : ' — statewide counts unavailable') + ')</span></p><table class="sub" style="max-width:720px"><thead><tr><th>Taxon</th><th>visit-days here</th><th>ITS records in state</th><th></th></tr></thead><tbody>' +
        q.list.slice(0, 15).map((t) => '<tr><td>' + esc(t.name) + (t.kind === 'provisional' ? ' <span class="dim">(provisional)</span>' : '') + '</td><td class="n">' + t.visitDays + '</td><td class="n">' + (t.stateITS == null ? '—' : fmt(t.stateITS)) + '</td><td>' + (t.wellSequenced ? '<span class="tag t-grey">already well sequenced</span>' : t.stateITS === 0 ? '<span class="tag t-good">none in state</span>' : '') + '</td></tr>').join('') + '</tbody></table>' + (q.list.length > 15 ? '<p class="dim" style="margin:4px 0 0;font-size:12.5px">' + (q.list.length - 15) + ' more in the download.</p>' : '');
    }
    const bb = p.bbox, base = 'https://www.inaturalist.org/observations?taxon_id=47170&swlat=' + bb.s.toFixed(5) + '&swlng=' + bb.w.toFixed(5) + '&nelat=' + bb.n.toFixed(5) + '&nelng=' + bb.e.toFixed(5);
    h += '<p style="margin:10px 0 0;font-size:13px">On iNaturalist (the park’s bounding box, so a little more than the park): <a target="_blank" rel="noopener" href="' + base + '">all fungi</a> · <a target="_blank" rel="noopener" href="' + base + '&field:DNA%20Barcode%20ITS=">ITS-barcoded</a> · <a target="_blank" rel="noopener" href="' + base + '&field:Provisional%20Species%20Name=">provisional names</a></p>';
    return h;
  }

  // ---------- map (tiles + SVG, as in Spot Finder) ----------
  const MX = (lng, z) => ((lng + 180) / 360) * 256 * 2 ** z, MY = (lat, z) => { const r = (lat * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 256 * 2 ** z; };
  function frame(b, W, H, maxZ = 16) { let z = maxZ; while (z > 4 && ((MX(b.e, z) - MX(b.w, z)) * 1.15 > W || (MY(b.s, z) - MY(b.n, z)) * 1.15 > H)) z--; const ox = (MX(b.w, z) + MX(b.e, z)) / 2 - W / 2, oy = (MY(b.n, z) + MY(b.s, z)) / 2 - H / 2; return { z, ox, oy, x: (lng) => MX(lng, z) - ox, y: (lat) => MY(lat, z) - oy }; }
  const TILE = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/';
  function tileImgs(f, W, H, margin = 0, kind) { const out = [], n = 2 ** f.z, src = kind === 'sat' ? TILE.replace('World_Topo_Map', 'World_Imagery') : TILE;
    for (let tx = Math.floor(f.ox / 256) - margin; tx <= Math.floor((f.ox + W) / 256) + margin; tx++) for (let ty = Math.max(0, Math.floor(f.oy / 256) - margin); ty <= Math.min(n - 1, Math.floor((f.oy + H) / 256) + margin); ty++)
      out.push('<image href="' + src + f.z + '/' + ty + '/' + (((tx % n) + n) % n) + '" x="' + (tx * 256 - f.ox).toFixed(0) + '" y="' + (ty * 256 - f.oy).toFixed(0) + '" width="256" height="256"/>');
    return out.join(''); }
  let mapView = null;
  function renderMap(L) {
    if (!L.length) { $('map').innerHTML = ''; return; }
    const b = L.reduce((a, p) => ({ s: Math.min(a.s, p.rep.lat), n: Math.max(a.n, p.rep.lat), w: Math.min(a.w, p.rep.lng), e: Math.max(a.e, p.rep.lng) }), { s: 90, n: -90, w: 180, e: -180 });
    const W = Math.min(1160, $('map').clientWidth || 1100), H = 440, pv = Math.max(0.006, 0.08 * (b.n - b.s)), ph = Math.max(0.008, 0.08 * (b.e - b.w)), f0 = frame({ s: b.s - pv, n: b.n + pv, w: b.w - ph, e: b.e + ph }, W, H, 14);
    const key = L.map((p) => p.id).sort().join('|') + '@' + W, zMin = Math.max(4, f0.z - 1), zMax = Math.min(16, f0.z + 5);
    const f = mapView?.key === key ? { z: mapView.z, ox: mapView.ox, oy: mapView.oy } : { z: f0.z, ox: f0.ox, oy: f0.oy };
    f.x = (lng) => MX(lng, f.z) - f.ox; f.y = (lat) => MY(lat, f.z) - f.oy;
    const keep = () => { mapView = { key, z: f.z, ox: f.ox, oy: f.oy }; }; keep();
    const dot = (p) => { const x = f.x(p.rep.lng), y = f.y(p.rep.lat), c = color(p), st = stateOf(p), faint = hasMine() && !p.mine && !(st === 'rated' || (st === 'early' && foundSomething(p)));
      const r = faint ? 3.5 : 5 + Math.min(7, Math.sqrt(p.survey.visitDays) / 3), solid = st === 'rated';
      return '<g style="cursor:pointer' + (faint ? ';opacity:.45' : '') + '" data-pin="' + esc(p.id) + '"><circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + r.toFixed(1) + '" fill="' + (solid ? c : '#fff') + '" stroke="' + c + '" stroke-width="' + (solid ? 1.5 : faint ? 1.5 : 3) + '"/><title>' + esc(p.name + ': ' + (st === 'rated' ? p.returns.rating.label : st === 'early' ? 'early (' + p.returns.effort + ' recent)' : 'untried lately') + (p.mine ? ' · your place' : '')) + '</title></g>'; };
    const layerHTML = () => tileImgs(f, W, H, 1) + L.slice().sort((a, c) => c.survey.visitDays - a.survey.visitDays).map(dot).join('');
    $('map').innerHTML = '<div class="map" style="position:relative"><svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" style="display:block;cursor:grab;touch-action:none;user-select:none"><g id="mapLayer">' + layerHTML() + '</g></svg>' +
      '<div class="maplegend" aria-label="Map key">' + ['still hot', 'warm', 'cooling', 'cold'].map((k) => '<div><svg width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="' + COLORS[k] + '"/></svg>' + k + '</div>').join('') +
      '<div><svg width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="5" fill="#fff" stroke="#C2410C" stroke-width="3"/></svg>early (1–4 recent visits)</div><div><svg width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="5" fill="#fff" stroke="#8A8F98" stroke-width="3"/></svg>untried lately</div>' + (hasMine() ? '<div class="dim">Small faint dots: other places, nothing new lately</div>' : '') + '<div class="dim">Bigger = more visit-days · click for details</div></div>' +
      '<div class="mapctl"><button type="button" data-zoom="1" aria-label="Zoom in" title="Zoom in">+</button><button type="button" data-zoom="-1" aria-label="Zoom out" title="Zoom out">−</button><button type="button" data-zoom="0" aria-label="Reset view" title="Reset view">⟲</button></div>' +
      '<div class="maphint" hidden>Hold Ctrl (⌘ on a Mac) and scroll to zoom</div><div class="mappop" id="mapPop" hidden></div></div><p class="dim" style="margin:6px 0 0;font-size:12.5px">Basemap © Esri, HERE, Garmin, USGS, NGA, EPA, USDA, NPS.</p>';
    const wrap = $('map').querySelector('.map'), svg = wrap.querySelector('svg'), layer = $('mapLayer'), pop = $('mapPop'), ctl = wrap.querySelector('.mapctl'), hint = wrap.querySelector('.maphint');
    let moved = false;
    const open1 = (p) => {
      pop.innerHTML = '<div class="hd"><b>' + esc(p.name) + '</b><button class="linkbtn" type="button" data-close aria-label="Close">✕</button></div><div class="dim">' + esc(p.county || '') + ' · ' + fmt(p.survey.visitDays) + ' visit-days</div>' + meter(p) + foundLine(p) +
        '<div class="acts" style="margin-top:6px"><button class="ghost sm" type="button" data-jump>Show in the list</button><button class="ghost sm" type="button" data-boundary="' + esc(p.id) + '">Boundary and spread</button></div>';
      pop.hidden = false; const box = wrap.getBoundingClientRect(), k = box.width / W, pw = Math.min(360, box.width - 16); pop.style.width = pw + 'px';
      pop.style.left = Math.max(8, Math.min(box.width - pw - 8, f.x(p.rep.lng) * k - pw / 2)) + 'px'; const ph = pop.offsetHeight, y = f.y(p.rep.lat) * k; pop.style.top = Math.max(8, y - ph - 16 > 8 ? y - ph - 16 : Math.min(box.height - ph - 8, y + 18)) + 'px';
      pop.querySelector('[data-close]').onclick = () => (pop.hidden = true);
      pop.querySelector('[data-jump]').onclick = () => { pop.hidden = true; const el = $('park-' + p.id); if (!el) return; el.closest('details.drawer')?.setAttribute('open', ''); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); const d = el.querySelector('details'); if (d && !d.open) d.open = true; };
    };
    svg.addEventListener('click', (e) => { const g = e.target.closest('[data-pin]'); if (!g || moved) return; e.stopPropagation(); const p = L.find((x) => x.id === g.dataset.pin); if (p) open1(p); });
    const redraw = () => { layer.removeAttribute('transform'); layer.innerHTML = layerHTML(); };
    const svgPt = (e) => { const r = svg.getBoundingClientRect(), k = W / r.width; return [(e.clientX - r.left) * k, (e.clientY - r.top) * k, k]; };
    const zoomAt = (dz, px = W / 2, py = H / 2) => {
      pop.hidden = true;
      if (dz === 0) { f.z = f0.z; f.ox = f0.ox; f.oy = f0.oy; } else { const nz = Math.max(zMin, Math.min(zMax, f.z + dz)); if (nz === f.z) return; const s2 = 2 ** (nz - f.z); f.ox = (f.ox + px) * s2 - px; f.oy = (f.oy + py) * s2 - py; f.z = nz; }
      keep(); redraw(); ctl.querySelector('[data-zoom="1"]').disabled = f.z >= zMax; ctl.querySelector('[data-zoom="-1"]').disabled = f.z <= zMin;
    };
    ctl.querySelectorAll('[data-zoom]').forEach((btn) => (btn.onclick = (e) => { e.stopPropagation(); zoomAt(Number(btn.dataset.zoom)); }));
    svg.addEventListener('dblclick', (e) => { if (e.target.closest('[data-pin]')) return; e.preventDefault(); const [px, py] = svgPt(e); zoomAt(e.shiftKey ? -1 : 1, px, py); });
    let lastWheel = 0, hintT = 0;
    svg.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey)) { hint.hidden = false; clearTimeout(hintT); hintT = setTimeout(() => (hint.hidden = true), 1400); return; }
      e.preventDefault(); const now = Date.now(); if (now - lastWheel < 220 || Math.abs(e.deltaY) < 2) return; lastWheel = now; const [px, py] = svgPt(e); zoomAt(e.deltaY < 0 ? 1 : -1, px, py);
    }, { passive: false });
    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return; const [x0, y0, k] = svgPt(e); let dx = 0, dy = 0; moved = false;
      const mv = (ev) => { const [x, y] = svgPt(ev); dx = x - x0; dy = y - y0; if (!moved && Math.hypot(dx, dy) > 4 * k) { moved = true; pop.hidden = true; svg.style.cursor = 'grabbing'; } if (moved) layer.setAttribute('transform', 'translate(' + dx.toFixed(1) + ' ' + dy.toFixed(1) + ')'); };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); svg.style.cursor = 'grab'; if (moved) { f.ox -= dx; f.oy -= dy; keep(); redraw(); setTimeout(() => (moved = false), 0); } };
      addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    });
  }
  /** Boundary viewer with the spread grid: green points have a record within 250 m, hollow ones don't. */
  function showBoundary(p) {
    document.getElementById('viewer')?.remove();
    const W = Math.min(960, innerWidth - 60), H = Math.min(600, innerHeight - 170), f = frame(p.bbox, W, H, 17), sp = p.survey?.spread;
    const path = p.parts.flatMap((q) => q.rings).map((r) => 'M' + r.map(([lng, lat]) => f.x(lng).toFixed(1) + ',' + f.y(lat).toFixed(1)).join('L') + 'Z').join('');
    const pts = sp ? sp.points.map(([la, ln, v]) => '<circle cx="' + f.x(ln).toFixed(1) + '" cy="' + f.y(la).toFixed(1) + '" r="4" fill="' + (v ? '#1E6B3A' : 'rgba(255,255,255,.85)') + '" stroke="' + (v ? '#fff' : '#A3221B') + '" stroke-width="1.5"/>').join('') : '';
    const draw = (k) => '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" style="display:block">' + tileImgs(f, W, H, 0, k) + '<path d="' + path + '" fill="rgba(255,214,0,.15)" stroke="#ffd400" stroke-width="3" fill-rule="evenodd"/><path d="' + path + '" fill="none" stroke="#1d1d1d" stroke-width="1"/>' + pts + '</svg>';
    const div = document.createElement('div'); div.id = 'viewer'; div.style.cssText = 'position:fixed;inset:0;background:rgba(20,30,24,.55);z-index:50;display:flex;align-items:center;justify-content:center';
    div.innerHTML = '<div style="background:var(--bg);color:var(--ink);border-radius:8px;padding:14px 16px;border:1px solid var(--line)"><div class="hbtns" style="justify-content:space-between;margin-bottom:8px"><div><b>' + esc(p.name) + '</b> <span class="dim">' + esc(p.county || '') + ' · ' + fmt(p.areaKm2 * 100) + ' ha' + (sp ? ' · ' + pct(sp.share) + ' of points have a record within 250 m (green)' : '') + '</span></div><div class="hbtns"><button class="ghost sm" type="button" data-k="topo">Map</button><button class="ghost sm" type="button" data-k="sat">Satellite</button><button class="ghost sm" type="button" data-k="x">Close</button></div></div><div id="viewerMap">' + draw('topo') + '</div></div>';
    document.body.appendChild(div);
    const close = () => { div.remove(); removeEventListener('keydown', key); }, key = (e) => { if (e.key === 'Escape') close(); };
    addEventListener('keydown', key);
    div.onclick = (e) => { if (e.target === div || e.target.dataset.k === 'x') close(); else if (e.target.dataset.k) $('viewerMap').innerHTML = draw(e.target.dataset.k); };
  }

  // ---------- downloads ----------
  const csvCell = (v) => { let s = String(v ?? ''); if (/^[=+@-]/.test(s) && !/^-?\d/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const num = (x, d = 3) => (x == null || !Number.isFinite(x) ? '' : +x.toFixed(d));
  const PARK_COLS = [
    ['park', (p) => p.name], ['region', (p) => (run.regionInfo ? run.regionInfo.find((g) => g.k === p.regionK)?.label || '' : '')], ['county', (p) => p.county], ['latitude', (p) => p.rep.lat.toFixed(5)], ['longitude', (p) => p.rep.lng.toFixed(5)], ['area_ha', (p) => Math.round(p.areaKm2 * 100)],
    ['rating', (p) => num(p.returns.rating.score, 1)], ['rating_label', (p) => p.returns.rating.label], ['rated', (p) => (judged(p) ? 'yes' : 'too few visits')], ['species_part', (p) => num(p.returns.rating.general, 1)], ['sequencing_part', (p) => num(p.returns.rating.seq, 1)],
    ['visit_kind', (p) => p.returns.mode], ['visits_last_period', (p) => p.returns.effort], ['new_to_area', (p) => p.returns.newArea], ['new_provisional', (p) => p.returns.newProv], ['first_sequences', (p) => p.returns.newSeq],
    ['visits_before', (p) => p.returns.previous.effort], ['new_to_area_before', (p) => p.returns.previous.newArea], ['first_sequences_before', (p) => p.returns.previous.newSeq], ['trend_species', (p) => p.returns.trend.general?.direction || ''], ['trend_sequencing', (p) => p.returns.trend.seq?.direction || ''],
    ['records', (p) => p.survey.records], ['visit_days_all', (p) => p.survey.visitDays], ['observers', (p) => p.survey.observers], ['species_and_provisionals', (p) => p.survey.taxa.length], ['share_identified_to_species', (p) => num(p.survey.keyedShare)], ['lichen_records', (p) => p.survey.lichenRecords],
    ['its_records', (p) => p.survey.itsRecords], ['unsequenced_species_here', (p) => p.survey.sequencing?.list.length], ['of_which_none_in_state', (p) => (run.stateITS ? p.survey.sequencing?.noneInState : '')],
    ['fruiting_months_never_visited', (p) => (p.survey.seasonal ? p.survey.seasonal.neverVisited.map((m) => MONTHS[m - 1]).join(' ') : '')], ['spread_share', (p) => num(p.survey.spread?.share)],
    ['coverage', (p) => num(p.cov?.coverage)], ['chao2', (p) => num(p.cov?.chao2.est, 1)], ['chao2_lower95', (p) => num(p.cov?.chao2.lcl, 1)], ['chao2_upper95', (p) => num(p.cov?.chao2.ucl, 1)], ['new_species_per_10_visit_days', (p) => num(p.cov?.per10, 2)],
    ['obscured_near', (p) => p.survey.obscuredNear], ['low_accuracy_excluded', (p) => p.survey.lowAccuracyExcluded], ['incomplete_download', (p) => (p.survey.incomplete ? 'yes' : '')], ['your_days_here', (p) => p.mine?.days ?? ''],
  ];
  const toCsv = (cols, rows) => [cols.map((c) => c[0]).join(','), ...rows.map((r) => cols.map((c) => csvCell(c[1](r))).join(','))].join('\r\n');
  function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
  const needRun = () => { if (!run) { warn('Press Check first.'); return false; } return true; };
  const stamp = () => run.settings.state + '_' + FHX.todayISO();

  // ---------- wiring ----------
  FHX.onRateLimit = (_host, ms) => { $('stageText').textContent = 'iNaturalist asked us to slow down: waiting ' + Math.round(ms / 1000) + ' seconds, then continuing…'; };
  function init() {
    const opt = ([c, n]) => '<option value="' + c + '"' + (c === 'OH' ? ' selected' : '') + '>' + n + '</option>';
    $('state').innerHTML = '<optgroup label="United States">' + S.STATES.filter(([c]) => S.CONUS(c)).map(opt).join('') + '</optgroup><optgroup label="Canada">' + K.PROVINCES.map(opt).join('') + '</optgroup>';
    $('d1').value = '2008-01-01';
    restoreForm();
    const syncWhere = () => { const w = $('where').value, ca = K.isCanada($('state').value); $('radius').style.display = w === 'near' || w === 'point' ? '' : 'none'; $('where2').style.display = w === 'near' ? 'none' : '';
      $('where').options[0].textContent = ca ? 'Choose census divisions' : 'Choose counties';
      $('where2').placeholder = { counties: ca ? 'Ottawa, Lanark' : 'Summit, Portage', point: ca ? '45.42, -75.70' : '41.13, -81.57', project: 'Project link or name' }[w] || ''; };
    $('where').onchange = syncWhere; $('state').addEventListener('change', syncWhere); syncWhere();
    $('go').onclick = check; $('stop').onclick = () => controller?.abort();
    for (const id of ['login', 'where2']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
    const live = () => { storeForm(); if (run) { recompute(); render(); } };
    for (const id of ['effort', 'lichens', 'years', 'minSpp', 'wseq']) $(id).addEventListener('change', live);
    $('sort').addEventListener('change', () => { storeForm(); if (run) renderGroups(); });
    $('nonsite').addEventListener('change', () => { storeForm(); if (run) render(); });
    $('apply').onclick = () => { storeForm(); if (!run) return; if (dlKey(form()) !== run.downloadKey) { check(); return; } recompute(); render(); };
    $('clearCache').onclick = async () => { await FHX.cache.clear(); run = null; warn('Downloaded data cleared. The next check downloads everything again.'); };
    document.addEventListener('toggle', (e) => { const d = e.target; if (d.dataset?.park && d.open && run) { const p = run.surveyParks.find((x) => x.id === d.dataset.park); if (p) d.querySelector('.det').innerHTML = detail(p); } }, true);
    document.addEventListener('click', (e) => { const t = e.target; if (t?.dataset?.boundary && run) { const p = run.surveyParks.find((x) => x.id === t.dataset.boundary); if (p) showBoundary(p); }
      const pp = $('mapPop'); if (pp && !pp.hidden && !t.closest?.('#mapPop') && !t.closest?.('[data-pin]')) pp.hidden = true; });
    document.addEventListener('keydown', (e) => { const pp = $('mapPop'); if (e.key === 'Escape' && pp) pp.hidden = true; });
    $('dlParks').onclick = () => needRun() && download('coverage_check_parks_' + stamp() + '.csv', toCsv(PARK_COLS, order(listed())), 'text/csv;charset=utf-8');
    $('dlSeq').onclick = () => { if (!needRun()) return; const rows = []; for (const p of order(listed())) for (const t of p.survey.sequencing?.list || []) rows.push({ p, t });
      download('coverage_check_to_sequence_' + stamp() + '.csv', toCsv([['park', (r) => r.p.name], ['taxon', (r) => r.t.name], ['kind', (r) => r.t.kind], ['inat_taxon_id', (r) => r.t.taxonId ?? ''], ['visit_days_here', (r) => r.t.visitDays], ['records_here', (r) => r.t.records], ['its_records_in_state', (r) => r.t.stateITS ?? ''], ['already_well_sequenced', (r) => (r.t.wellSequenced ? 'yes' : '')]], rows), 'text/csv;charset=utf-8'); };
    $('dlRun').onclick = () => needRun() && download('coverage_check_run_' + stamp() + '.json', JSON.stringify({ tool: 'Coverage Check', engine: FHX.VERSION, generated: new Date().toISOString(), area: run.areaLabel, project: run.project || null, settings: run.settings, download: run.survey.download, assignment: run.survey.assignment, statePlace: run.survey.statePlace, fruiting: run.survey.fruiting, stateITS: run.survey.stateITS, errors: run.survey.errors, returns: run.returnsInfo, lichenTaxa: V.LICHEN_TAXA, parks: run.parksReport || null, sources: K.isCanada(run.settings.state) ? ['Statistics Canada 2021 boundary files', 'CPCAD (ECCC)', 'OpenStreetMap (ODbL), via Geofabrik', 'iNaturalist API v1/v2'] : ['USGS PAD-US 4.1', 'iNaturalist API v1/v2'] }, null, 2), 'application/json');
    // night mode and hover help, shared with the rest of MycoView
    const r = document.documentElement, themeLabel = () => { $('themeBtn').textContent = r.dataset.theme === 'dark' ? 'Day mode' : 'Night mode'; };
    themeLabel(); $('themeBtn').onclick = () => { r.dataset.theme = r.dataset.theme === 'dark' ? 'light' : 'dark'; try { localStorage.setItem('mv.labTheme', r.dataset.theme === 'dark' ? 'night' : 'day'); } catch (e) {} themeLabel(); };
    let helpOn = true; try { helpOn = localStorage.getItem('mv.hoverHelp') !== 'off'; } catch (e) {}
    const tip = document.createElement('div'); tip.className = 'help'; tip.style.display = 'none'; document.body.appendChild(tip);
    const showTip = (el) => { if (!helpOn) return; tip.textContent = el.dataset.help; tip.style.display = 'block'; const bx = el.getBoundingClientRect(); tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, bx.left)) + scrollX + 'px'; tip.style.top = bx.bottom + scrollY + 6 + 'px'; };
    document.addEventListener('mouseover', (e) => { const el = e.target.closest?.('[data-help]'); if (el) showTip(el); else tip.style.display = 'none'; });
    document.addEventListener('focusin', (e) => { const el = e.target.closest?.('[data-help]'); if (el) showTip(el); });
    document.addEventListener('scroll', () => (tip.style.display = 'none'), { passive: true });
    const helpLabel = () => { $('helpToggle').textContent = 'Hover help: ' + (helpOn ? 'on' : 'off'); $('helpToggle').setAttribute('aria-pressed', String(helpOn)); };
    helpLabel(); $('helpToggle').onclick = () => { helpOn = !helpOn; try { localStorage.setItem('mv.hoverHelp', helpOn ? 'on' : 'off'); } catch (e) {} tip.style.display = 'none'; helpLabel(); };
    S.stateBoundary('OH').then(() => src('padus', true, 'live'), () => src('padus', false, 'not responding'));
    S.resolveTaxon('Fungi').then(() => src('inat', true, 'live'), () => src('inat', false, 'not responding'));
  }
  FHX.coverageCheck = { get run() { return run; }, check, recompute: () => run && (recompute(), render()) };
  document.addEventListener('DOMContentLoaded', init);
})(window);
