// Regression tests for the ITS Bin Comparator (public/investigate/its-bin-comparator/index.html).
// Added by the December 2026 audit. Run with: npm run test:comparator
//
// 1. Core numbers: alignment score and every per-pair count for fixture pairs under all 18 settings combinations, against values
//    computed independently in Python (see tests/fixtures/its-bin-comparator/core-expected.json, "note").
// 2. Page-level: the real page in jsdom, checking that what is shown says which statistic and distance it is, and agrees with
//    the numbers behind it.
// 3. Fixes from the 2026-12-04 evaluation (type kinds, partial reads, alignment centre, "does not separate" support) at the end.
// 4. Known problems that change verdicts are recorded as `todo` tests: they run and report, but do not fail, until a fix is approved.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
import { JSDOM, VirtualConsole } from 'jsdom';

const PAGE = new URL('../public/investigate/its-bin-comparator/index.html', import.meta.url);
const html = readFileSync(PAGE, 'utf8');
const FX = JSON.parse(readFileSync(new URL('./fixtures/its-bin-comparator/core-expected.json', import.meta.url), 'utf8'));
const close = (a, b, msg) => {
  if (a == null || b == null || Number.isNaN(a) || Number.isNaN(b)) return assert.equal(a == null || Number.isNaN(a), b == null || Number.isNaN(b), msg);
  assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);
};

function core() {
  const a = html.indexOf('/*CORE-START*/'), b = html.indexOf('/*CORE-END*/');
  assert.ok(a > 0 && b > a, 'core markers present');
  const ctx = vm.createContext({});
  vm.runInContext(html.slice(a, b) + ';globalThis.C={align,compareAln,orient,cleanSeq,revcomp,detectRegions};', ctx);
  return ctx.C;
}

test('page scripts parse', () => {
  for (const [, attrs, body] of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g))
    if (!/src=|application\/ld\+json|type="module"/.test(attrs)) new vm.Script(body);
});

test('core: alignment score and per-pair counts match the independent implementation (all settings)', () => {
  const C = core(), F = FX.fixtures, plain = { wreg: null };
  for (const e of FX.expected) {
    const A = { work: F[e.a], wreg: null }, B = { work: F[e.b], wreg: null };
    const al = C.align(A.work, B.work);
    const tag = `${e.a}/${e.b} ${e.ambMode}/${e.indelMode}/hp-skip=${e.ignoreHP}`;
    assert.equal(al.score, e.score, `${tag} optimal score`);
    const r = C.compareAln(al.a, al.b, A, B, { ambMode: e.ambMode, indelMode: e.indelMode, ignoreHP: e.ignoreHP });
    for (const [k, kk] of [['L', 'L'], ['d', 'd'], ['subs', 'subs'], ['ts', 'ts'], ['tv', 'tv'], ['amb', 'ambCols'], ['nCols', 'nCols'], ['indelEvents', 'ev'], ['indelLen', 'evlen'], ['hp', 'hp']])
      assert.equal(r[k], e[kk], `${tag} ${k}`);
    close(r.pct, e.pct, `${tag} pct`); close(r.k2p, e.k2p, `${tag} k2p`);
    assert.equal(r.d, r.subs + (r.indD || 0) + (r.ambD || 0), `${tag} d = substitutions + counted indels + ambiguity differences`);
    void plain;
  }
});

test('core: reverse complement is detected and gives identical sequence', () => {
  const C = core(), F = FX.fixtures;
  const o = C.orient(C.cleanSeq(F.rc));
  assert.equal(o.rc, true);
  assert.equal(o.seq, F.base);
});

test('core: N runs and overhanging ends are excluded from the denominator', () => {
  const C = core(), F = FX.fixtures;
  const r = (x, y) => { const A = { work: F[x], wreg: null }, B = { work: F[y], wreg: null }, al = C.align(A.work, B.work); return C.compareAln(al.a, al.b, A, B, { ambMode: 'compatible', indelMode: 'events', ignoreHP: true }); };
  assert.equal(r('base', 'nrun').L, F.base.length - 5);
  assert.equal(r('base', 'partial').L, F.partial.length);
  assert.equal(r('base', 'partial').pct, 0);
});

// ---------- page level ----------
async function page(input, settings = {}) {
  const vc = new VirtualConsole(); const errs = [];
  vc.on('jsdomError', e => errs.push(String(e && e.message || e)));
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc, url: 'https://mycoview.com/investigate/its-bin-comparator/',
    beforeParse(w) { w.fetch = () => Promise.reject(new Error('offline')); w.scrollTo = () => {}; w.Element.prototype.scrollIntoView = () => {}; } });
  const w = dom.window, ev = s => w.eval(s);
  const st = Object.assign({ setAmb: 'compatible', setIndel: 'events', setMetric: 'p', setThr: 1.5, setMinFixed: 3, setHP: true, setTrim: true, setThrMode: 'fixed' }, settings);
  for (const [id, v] of Object.entries(st)) { const el = w.document.getElementById(id); if (el.type === 'checkbox') el.checked = !!v; else el.value = v; }
  w.__in = input.seqs; w.__A = input.A; w.__B = input.B;
  const captured = {}; w.download = (name, text) => { captured[name.replace(/_\d{4}-\d{2}-\d{2}/, '')] = text; };
  // wait for the page's start-up to finish (it no longer loads examples on its own) so it cannot race the test's own run
  await ev(`new Promise(r=>{const t0=Date.now(),t=()=>(state.ready&&!document.getElementById('runBtn').disabled)||Date.now()-t0>20000?r():setTimeout(t,20);t();})`);
  ev(`state.seqs.length=0;state.nextId=1;alnCache.clear();for(const o of window.__in)addSeq({raw:o.raw,label:o.label,group:o.group,source:'Manual',key:o.key||null,meta:{seqTech:o.tech||''}});renderGroups();`);
  await ev('runAnalysis()');
  ev('state.groupA=window.__A;state.groupB=window.__B;renderResults();');
  const t = ev('takeawayData()'), x = ev('takeawayText(takeawayData())');
  const text = id => w.document.getElementById(id).textContent.replace(/\s+/g, ' ').trim();
  return { w, ev, t, x, errs, captured, takeaway: text('takeaway'), report: text('reportBody'), close: async () => { try { await w.eval('state.startup'); } catch {} w.close(); } };
}
// Runs fn on a loaded page and always closes the window, so a failed assertion leaves no timers running.
async function withPage(input, settings, fn) { const P = await page(input, settings); try { return await fn(P); } finally { await P.close(); } }
const median = a => { const s = [...a].sort((p, q) => p - q), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fmt = x => x.toFixed(2);

test('takeaway names its statistic, and its percentage is the median of the chosen distance', async () => {
  for (const metric of ['p', 'k2p']) {
    await withPage(FX.page_cases.separation, { setMetric: metric }, async P => {
    const ab = P.ev(`state.analysis.pairs.filter(p=>{const g=[state.analysis.items[p.i].group,state.analysis.items[p.j].group].sort().join();return g==='A,B';}).map(p=>${metric === 'k2p' ? 'p.res.k2p' : 'p.res.pct'})`);
    const med = median([...ab]);
    assert.match(P.x.head, /median A–B pair|Every A–B pair/i);
    assert.ok(P.x.sub.includes(`Median ${metric === 'k2p' ? 'K2P' : 'p-distance'} ${fmt(med)}%`), P.x.sub);
    assert.ok(/mean \d+\.\d\d%/.test(P.x.sub) && /range /.test(P.x.sub), 'mean and range shown with the median');
    // report shows the same set with mean and median, labelled with the distance
    assert.ok(P.report.includes(`A vs B, ${metric === 'k2p' ? 'K2P' : 'p-distance'} (min–max)`), 'report card names the distance');
    assert.ok(P.report.includes(`median ${fmt(med)}%`), 'report gives the same median');
    });
  }
});

test('takeaway does not claim ITS1–5.8S–ITS2 when trimming is off', async () => {
  await withPage(FX.page_cases.separation, { setTrim: false }, async P => {
  assert.ok(!/of ITS1–5\.8S–ITS2/.test(P.x.sub), P.x.sub);
  assert.match(P.x.sub, /not trimmed/);
  });
});

test('what counts as a difference follows the settings, in the takeaway and its footer', async () => {
  await withPage(FX.page_cases.split_indel, { setIndel: 'bases', setHP: false }, async P => {
  assert.match(P.takeaway, /each indel counts once per base/);
  assert.ok(!/a gap counts once however long/.test(P.takeaway));
  });
});

test('separation line agrees with the verdict barcode gap (partial-read fixture)', async () => {
  await withPage(FX.page_cases.separation, {}, async P => {
  const line = P.x.items.find(i => /closest A–B pair/.test(i[1]));
  assert.ok(line, 'separation line present');
  assert.equal(line[0] === 'good', P.t.rec.gap > 0, `line "${line[1]}" vs gap ${P.t.rec.gap}`);
  });
});

test('pairs tab: % identity is 100 minus p-distance even when K2P is chosen; matrix export names its distance', async () => {
  await withPage(FX.page_cases.separation, { setMetric: 'k2p' }, async P => {
  const head = [...P.w.document.querySelectorAll('#pairTable thead th')].map(th => th.textContent.trim());
  assert.ok(head.some(h => h.startsWith('K2P %')) && head.some(h => h.startsWith('% identity (p)')) && head.some(h => h.startsWith('p-distance %')), head.join(' | '));
  const row = P.w.document.querySelector('#pairTable tbody tr');
  const cells = [...row.querySelectorAll('td')].map(td => td.textContent.trim());
  const iK = head.findIndex(h => h.startsWith('K2P %')), iId = head.findIndex(h => h.startsWith('% identity')), iP = head.findIndex(h => h.startsWith('p-distance %'));
  close(+cells[iId], +(100 - +cells[iP]).toFixed(2), 'identity = 100 - p');
  assert.ok(Number.isFinite(+cells[iK]));
  P.w.document.querySelector('#panel-export [data-exp="matrix"]').click();
  assert.match(P.captured['its_distance_matrix.csv'].split('\n')[0], /^"?K2P %/);
  });
});

test('AY450349 is not treated as type material (it is a representative specimen, not a neotype)', async () => {
  await withPage({ A: 'x', B: 'y', seqs: [{ label: 'AY450349', group: 'x', raw: FX.fixtures.base, key: 'gb:AY450349' }, { label: 'other', group: 'y', raw: FX.fixtures.ts1 }] }, {}, async P => {
  assert.notEqual(P.ev("state.seqs.find(s=>s.label==='AY450349').meta.gbStatus"), 'type');
  });
});

// ---------- fixed-difference counting (audit fixes 1-3, approved 2026-12-03) ----------
test('fixed differences: one indel interrupted by a polymorphic column counts as one event', async () => {
  await withPage(FX.page_cases.split_indel, {}, async P => {
  assert.equal(P.t.fx.indelEvents, 1, `got ${P.t.fx.indelEvents}`);
  });
});
test('fixed differences: homopolymer indels skipped by the distance are not counted as fixed', async () => {
  await withPage(FX.page_cases.homopolymer_fixed, {}, async P => {
  assert.equal(P.t.fx.total, 0, `got ${P.t.fx.total}`);
  });
});
test('fixed differences: a position a group member does not cover is not counted as fixed', async () => {
  await withPage(FX.page_cases.separation, {}, async P => {
  assert.equal(P.t.fx.total, 1, `got ${P.t.fx.total}`);
  });
});

// ---------- fixed sites follow the ambiguity setting (audit fix 2) ----------
test('fixed differences: an ambiguity code that fits only its own group\'s base keeps a site fixed when "match if compatible" is on', async () => {
  const b = FX.fixtures.base, at = 200, sub = (s, i, c) => s.slice(0, i) + c + s.slice(i + 1);
  const x = b[at], y = { A: 'C', C: 'A', G: 'T', T: 'G' }[x];               // transversion partner
  const rCode = { A: 'R', G: 'R', C: 'Y', T: 'Y' }[y];                      // fits y (and its transition partner), not x
  const input = { A: 'A', B: 'B', seqs: [
    { label: 'a1', group: 'A', raw: b }, { label: 'a2', group: 'A', raw: b }, { label: 'a3', group: 'A', raw: b },
    { label: 'b1', group: 'B', raw: sub(b, at, y) }, { label: 'b2', group: 'B', raw: sub(b, at, y) }, { label: 'b3', group: 'B', raw: sub(b, at, rCode) }] };
  await withPage(input, { setAmb: 'compatible' }, async P => assert.equal(P.t.fx.subs, 1, `compatible: ${P.t.fx.subs}`));
  await withPage(input, { setAmb: 'mismatch' }, async P => assert.equal(P.t.fx.subs, 0, `mismatch: ${P.t.fx.subs}`));
});

// ---------- genus standard (audit fix 4) ----------
function calFixture(thr) {
  return { genus: 'Pleurotus', built: '2026-12-03T00:00:00Z', nSp: 12, nSeq: 40, nTypes: 3, per: 5, Lmed: 600, gapN: 8, gapOf: 9, overlap: [], diag: [], secs: 1, opts: { needV: true, useINat: false },
    thr: { pct: thr, bp: 2, err: 0.1, basis: 'test' }, intra: { n: 30, median: 0.1, p95: 0.2, max: 0.3, medianD: 1, p95D: 1 },
    nn: { n: 12, min: 0.3, p5: 0.3, p25: 0.6, median: 1, p75: 1.5, p95: 3, medianD: 6, p25D: 4, p75D: 9, minD: 2 }, rows: [] };
}
const stdCase = () => {
  const b = FX.fixtures.base, ins = s => s.slice(0, 150) + 'GACTGA' + s.slice(150), ts = s => s.slice(0, 300) + ({ A: 'G', G: 'A', C: 'T', T: 'C' }[s[300]]) + s.slice(301);
  const a = ts(ins(b));
  return { A: 'Pleurotus alpha', B: 'Pleurotus beta', seqs: [1, 2, 3].map(k => ({ label: 'a' + k, group: 'Pleurotus alpha', raw: a })).concat([1, 2, 3].map(k => ({ label: 'b' + k, group: 'Pleurotus beta', raw: b }))) };
};
async function pageWithCal(input, settings, cal, fn) {
  return withPage(input, settings, async P => { P.w.__cal = cal; P.ev('state.cal={};state.cal[window.__cal.genus]=window.__cal;renderResults();'); P.t = P.ev('takeawayData()'); return fn(P); });
}
test('genus standard is shown for context but never sets the verdict cutoff (2026-12-04)', async () => {
  // Standard cutoff 0.25% would make this pair "separates"; the fixed 1.5% must be used instead.
  await pageWithCal(stdCase(), { setMinFixed: 2 }, calFixture(0.25), async P => {
    assert.ok(!P.t.thrE.std);
    assert.equal(P.t.thrE.pct, 1.5);
    assert.match(P.t.thrE.src, /does not set the cutoff/);
    assert.notEqual(P.t.rec.cls, 'distinct', P.t.rec.evidence.join(' | '));
  });
});
test('an Ambiguous verdict is not checked: one "no call made" note, no overall level', async () => {
  await pageWithCal(stdCase(), { setMinFixed: 2 }, calFixture(0.25), async P => {
    assert.equal(P.t.rec.cls, 'ambiguous');
    assert.equal(P.t.trust.level, undefined);
    assert.equal(JSON.stringify(P.t.trust.checks.map(c => c.id)), "[10]");
  });
});

// ---------- checks on the evidence (audit fix 5; overall level retired 2026-12-07) ----------
test('checks: a single-sequence group is a serious concern, with the reasons and next steps named; no overall level', async () => {
  // 2026-12-04: the earlier fixture now gives an Ambiguous verdict, which is not rated; this one gives a call (one group of one sequence).
  const F1 = FX.fixtures, one = { A: 'A', B: 'B', seqs: [{ label: 'a1', group: 'A', raw: F1.base }, { label: 'a2', group: 'A', raw: F1.ts1 }, { label: 'b1', group: 'B', raw: F1.base }] };
  await withPage(one, {}, async P => {
    const tr = P.t.trust;
    assert.notEqual(P.t.rec.cls, 'ambiguous');
    assert.equal(tr.level, undefined);
    const c1 = tr.checks.find(c => c.id === 1);
    assert.ok(c1, tr.checks.map(c => c.id).join(','));
    assert.equal(c1.level, 'Weak');
    assert.ok(tr.checks.every(c => c.weak && c.next));
    assert.ok(Array.isArray(tr.clear));
    assert.equal(new Set([...tr.checks.map(c => c.name), ...tr.clear]).size, tr.checks.length + tr.clear.length, 'a check is either a concern or clear, never both');
    assert.match(P.report, /Checks on the evidence/); assert.match(P.report, /serious concern/);
    assert.ok(!/Evidence support/.test(P.report) && !/Heuristic confidence/.test(P.report));
  });
});
test('checks: 3 vs 3 without type material flags group size and anchoring, reproducibly', async () => {
  let first;
  for (let k = 0; k < 2; k++) await withPage(FX.page_cases.homopolymer_fixed, {}, async P => {
    assert.equal(P.t.trust.level, undefined);
    assert.ok(P.t.trust.checks.some(c => c.id === 1) && P.t.trust.checks.some(c => c.id === 2));
    const sig = JSON.stringify(P.t.trust.checks.map(c => [c.id, c.level, c.weak]));
    if (first === undefined) first = sig; else assert.equal(sig, first);
  });
});

// ---------- 2026-12-04 evaluation fixes (approved) ----------
const F4 = FX.fixtures;
const seqsOf = (g, names) => names.map((n, k) => ({ label: `${g}${k}`, group: g, raw: F4[n] }));
test('type kinds: paratype cultures stay paratypes; iso- kinds and ex-type cultures are named; paratypes do not anchor a name', async () => {
  await withPage({ A: 'x', B: 'y', seqs: [...seqsOf('x', ['base', 'ts1']), ...seqsOf('y', ['tv1', 'ambY'])] }, {}, async P => {
    const k = s => P.ev(`kindOf(${JSON.stringify(s)})`);
    assert.equal(k('culture from paratype'), 'paratype');
    assert.equal(k('ex-holotype culture'), 'ex-type');
    assert.equal(k('isolectotype'), 'isolectotype');
    assert.equal(k('Holotype'), 'holotype');
    assert.equal(P.ev("NAME_BEARING.has('paratype')"), false);
    assert.equal(P.ev("NAME_BEARING.has('isotype')"), true);
    assert.ok(P.ev("TYPE_RANK.holotype<TYPE_RANK.isotype&&TYPE_RANK.isotype<TYPE_RANK.epitype&&TYPE_RANK.epitype<TYPE_RANK.paratype"));
  });
});
test('a partial read is never the centre of the alignment', async () => {
  await withPage({ A: 'x', B: 'y', seqs: [...seqsOf('x', ['partial', 'partial', 'base']), ...seqsOf('y', ['ts1', 'tv1'])] }, {}, async P => {
    const c = P.ev('state.analysis.msa.center');
    assert.notEqual(P.ev(`state.analysis.items[${c}].work.length`), F4.partial.length);
  });
});
test('"does not separate" from a group of ITS2-only reads says it rests on ITS2, and "does not separate" is never above Weak', async () => {
  await withPage({ A: 'x', B: 'y', seqs: [...seqsOf('x', ['partial', 'partial']), ...seqsOf('y', ['base', 'ts1'])] }, {}, async P => {
    assert.equal(P.ev("partialKind(state.analysis.items[0].regions)"), 'ITS2');
    assert.equal(P.t.rec.cls, 'conspecific');
    assert.match(P.t.rec.label, /over ITS2 only/);
    assert.ok(P.t.rec.evidence.some(e => /ITS1 was not compared/.test(e)));
    assert.equal(P.t.trust.checks.find(c => c.id === 9).level, 'Weak');
  });
  await withPage({ A: 'x', B: 'y', seqs: [...seqsOf('x', ['base', 'ts1', 'hp1']), ...seqsOf('y', ['base', 'tv1', 'ambY'])] }, {}, async P => {
    assert.equal(P.t.rec.cls, 'conspecific');
    assert.equal(P.t.trust.checks.find(c => c.id === 9).level, 'Weak');
    assert.ok(!P.t.trust.clear.includes('ITS resolution'));
  });
});

// ---------- 2026-12-04 genus portrait ----------
test('genus portrait: finds identical differently named taxa, groups without names, and isolated sequences', async () => {
  const F5 = FX.fixtures;
  await withPage({ A: 'x', B: 'y', seqs: [{ label: 'a', group: 'x', raw: F5.base }, { label: 'b', group: 'y', raw: F5.ts1 }] }, {}, async P => {
    P.w.__F = F5;
    const out = await P.ev(`(async()=>{const mk=(seq,sp,acc,isType)=>{const or=orient(cleanSeq(seq)),s={id:Math.random(),seq:or.seq,regions:or.regions};prepareWork(s,true);return Object.assign(s,{sp,acc,lab:isType?'GenBank type':'GenBank vouchered',isType,kind:isType?'holotype':'',km:kmerSet(s.work)});};
      const far=__F.base.split('').map((c,i)=>i%9===4?({A:'C',C:'G',G:'T',T:'A'}[c]||c):c).join('');
      const st=[{sp:'G alpha',arr:[mk(__F.base,'G alpha','A1',true),mk(__F.ts1,'G alpha','A2',false)]},{sp:'G beta',arr:[mk(__F.base,'G beta','B1',true)]},{sp:'G gamma',arr:[mk(far,'G gamma','C1',false)]}];
      const cmp=async(a,b)=>{const al=align(a.work,b.work),r=compareAln(al.a,al.b,a,b,STD_OPT);return{pct:r.pct,d:r.d,L:r.L};};
      return JSON.stringify(await portraitPass(st,cmp,[]));})()`);
    const r = JSON.parse(out);
    assert.equal(r.identical.length, 1);
    assert.deepEqual([r.identical[0].a.sp, r.identical[0].b.sp].sort(), ['G alpha', 'G beta']);
    assert.equal(r.identical[0].types, 2);
    const g = r.groups.find(x => x.t === 1.5);
    assert.equal(g.nGroups, 2);
    assert.equal(g.multi.length, 1);
    assert.deepEqual(g.multi[0].names, ['G alpha', 'G beta']);
    assert.equal(r.isolated.length, 1);
    assert.equal(r.isolated[0].sp, 'G gamma');
    assert.deepEqual(r.srcCounts, { 'GenBank type': 2, 'GenBank vouchered': 2 });
  });
});

// ---------- 2026-12-07 Atlas Phase 1: portrait headline and label provenance ----------
test('genus portrait headline: local findings first, gap count with denominators, no genus-wide judgement', async () => {
  const F5 = FX.fixtures;
  await withPage({ A: 'x', B: 'y', seqs: [{ label: 'a', group: 'x', raw: F5.base }, { label: 'b', group: 'y', raw: F5.ts1 }] }, {}, async P => {
    const lines = JSON.parse(P.ev(`JSON.stringify(portraitLines({genus:'G',nSp:20,gapN:9,gapOf:16,opts:{mode:'all'},
      rows:[...Array(16)].map(()=>({n:3})).concat([{n:1},{n:1},{n:1},{n:2}]),
      portrait:{n:60,identical:[{a:{sp:'G a'},b:{sp:'G b'},types:2}],groups:[{t:1.5,nGroups:12,nNames:20,multi:[{}],split:[]}],isolated:[],gapGeo:null}}))`));
    const txt = lines.join(' | ');
    assert.ok(lines.findIndex(l => /identical/.test(l)) < lines.findIndex(l => /Barcode gap/.test(l)), txt);
    assert.ok(lines.findIndex(l => /groups at 1.5%/.test(l)) < lines.findIndex(l => /Barcode gap/.test(l)), txt);
    assert.match(txt, /9 of 16 measurable species show one, 7 do not; 3 species have one sequence, so their variation is unknown \(not zero\); 1 could not be compared/);
    assert.ok(!/ITS often does not separate|separates some .* species but not others|Most sampled .* are separated/.test(txt), txt);
    assert.match(txt, /says nothing on its own about any section, complex or species pair/);
  });
});
test('label provenance: only a name-bearing type gets source "type"; every grade is unknown', async () => {
  const F5 = FX.fixtures;
  await withPage({ A: 'x', B: 'y', seqs: [{ label: 'a', group: 'x', raw: F5.base }, { label: 'b', group: 'y', raw: F5.ts1 }] }, {}, async P => {
    const lp = m => JSON.parse(P.ev(`JSON.stringify(labelProvenanceOf(${JSON.stringify(m)}))`));
    assert.equal(lp({ source: 'GenBank', meta: { gbStatus: 'type', typeKind: 'holotype', typeEvidence: 'ncbi' } }).source, 'type');
    assert.equal(lp({ source: 'GenBank', meta: { gbStatus: 'type', typeKind: 'paratype' } }).source, 'unknown');
    assert.match(lp({ source: 'GenBank', meta: { gbStatus: 'type', typeKind: 'paratype' } }).origin, /does not fix the name/);
    assert.match(lp({ source: 'iNat', meta: { prov: "Mycena sp. 'IN10'" } }).origin, /provisional/);
    for (const m of [{ source: 'GenBank', meta: { vouchers: ['X 1'] } }, { source: 'iNat', meta: {} }, { source: 'Manual', meta: {} }])
      assert.equal(lp(m).grade, 'unknown');
  });
});

// ---------- 2026-12-08 Atlas synthetic cases (tests/fixtures/atlas/synthetic/cases.json) ----------
const SYN = JSON.parse(readFileSync(new URL('./fixtures/atlas/synthetic/cases.json', import.meta.url), 'utf8'));
const synCase = (id, groups) => { const c = SYN.cases.find(x => x.id === id); return { A: groups[0], B: groups[1], seqs: c.seqs.filter(x => groups.includes(x.group)).map(x => ({ label: x.label, group: x.group, raw: x.seq })) }; };

test('synthetic type-uncommon-variant: alpha and beta separate whether or not the uncommon holotype variant is included', async () => {
  const c = SYN.cases.find(x => x.id === 'type-uncommon-variant');
  await withPage(synCase('type-uncommon-variant', ['Synthia alpha', 'Synthia beta']), {}, async P => {
    assert.equal(P.t.rec.cls, 'distinct', P.t.rec.label);
  });
  void c;
});

test('synthetic reproductive-claim: identical ITS gives "does not separate" and no merge, conspecificity or hybrid claim', async () => {
  const c = SYN.cases.find(x => x.id === 'reproductive-claim');
  await withPage(synCase('reproductive-claim', ['Synthia mu', 'Synthia nu']), {}, async P => {
    assert.equal(P.t.rec.cls, c.expected.comparator_verdict);
    const text = [P.takeaway, P.report, P.x.plain, P.t.rec.label, ...P.t.rec.evidence].join(' ').toLowerCase();
    for (const bad of c.expected.comparator_must_not_say) assert.ok(!text.includes(bad), `must not say "${bad}"`);
    assert.equal(P.t.trust.checks.find(k => k.id === 9).level, 'Weak', 'ITS resolution is a serious concern');
  });
});

test('synthetic missing-sister: the portrait shows prima\'s close relative only when it is sampled (nothing yet flags its absence)', async () => {
  const c = SYN.cases.find(x => x.id === 'missing-sister'), F5 = FX.fixtures;
  await withPage({ A: 'x', B: 'y', seqs: [{ label: 'a', group: 'x', raw: F5.base }, { label: 'b', group: 'y', raw: F5.ts1 }] }, {}, async P => {
    P.w.__S = c.seqs;
    const run = async groups => JSON.parse(await P.ev(`(async()=>{const mk=(seq,sp,acc)=>{const or=orient(cleanSeq(seq)),s={id:Math.random(),seq:or.seq,regions:or.regions};prepareWork(s,true);return Object.assign(s,{sp,acc,lab:'GenBank vouchered',isType:false,kind:'',km:kmerSet(s.work)});};
      const want=${JSON.stringify(groups)},st=want.map(g=>({sp:g,arr:__S.filter(x=>x.group===g).map(x=>mk(x.seq,g,x.label))}));
      const cmp=async(a,b)=>{const al=align(a.work,b.work),r=compareAln(al.a,al.b,a,b,STD_OPT);return{pct:r.pct,d:r.d,L:r.L};};
      const P=await portraitPass(st,cmp,[]);return JSON.stringify({g05:P.groups.find(g=>g.t===0.5),g1:P.groups.find(g=>g.t===1)});})()`));
    const withSister = await run(['Synthia prima', 'Synthia secunda', 'Synthia tertia']);
    const without = await run(['Synthia prima', 'Synthia tertia']);
    // prima and secunda are 4 differences apart (about 0.7%): separate groups at 0.5%, one group holding both names at 1%
    assert.equal(withSister.g05.nGroups, 3);
    assert.equal(withSister.g1.multi.length, 1);
    assert.deepEqual([...withSister.g1.multi[0].names].sort(), ['Synthia prima', 'Synthia secunda']);
    // without the sister, nothing in the portrait hints that prima has a close relative
    assert.equal(without.g1.multi.length, 0);
    assert.equal(without.g05.nGroups, 2);
  });
});

// ---------- 2026-12-04 methods page stays in step with the code ----------
test('methods page states the same build, scores, anchors, defaults and portrait settings as the code', () => {
  const m = readFileSync(new URL('../public/investigate/its-bin-comparator/methods/index.html', import.meta.url), 'utf8');
  const K = JSON.parse(m.match(/<script type="application\/json" id="methods-constants">([\s\S]*?)<\/script>/)[1]);
  assert.equal(K.build, html.match(/const COMPARATOR_BUILD='([^']+)'/)[1], 'build string');
  assert.match(m, new RegExp(`id="methods-build">${K.build}<`));
  const SC = vm.runInNewContext('(' + html.match(/const SC=(\{[^}]+\})/)[1] + ')');
  assert.deepEqual({ ...SC }, K.score, 'alignment scores');
  const AN = vm.runInNewContext('(' + html.match(/const ANCH=(\{[^}]+\})/)[1] + ')');
  assert.deepEqual({ ...AN }, K.anchors, 'region anchors');
  assert.equal(+html.match(/id="setThr" value="([\d.]+)"/)[1], K.defaults.thr);
  assert.equal(+html.match(/id="setMinFixed" value="(\d+)"/)[1], K.defaults.minFixed);
  const pt = html.match(/const PORTRAIT_K=(\d+),PORTRAIT_T=(\[[^\]]+\])/);
  assert.equal(+pt[1], K.portraitK); assert.deepEqual(JSON.parse(pt[2]), K.portraitT);
  assert.equal(+html.match(/const MAX_RUN=(\d+)/)[1], K.maxRun);
  assert.equal(+html.match(/const HAP_MIN_COVER=([\d.]+)/)[1], K.hapMinCover, 'haplotype coverage');
  const gm = html.match(/const GEO_MIN_CLEAN=(\d+),GEO_MIN_SITES=(\d+),GEO_SITE_KM=(\d+),GEO_FUZZ_KM=(\d+),GEO_PERMS=(\d+),GEO_LATBAND=(\d+),GEO_MAX_ACC_M=(\d+)/).slice(1).map(Number);
  assert.deepEqual(gm, [K.geo.minClean, K.geo.minSites, K.geo.siteKm, K.geo.fuzzKm, K.geo.perms, K.geo.latBand, K.geo.maxAccM], 'place and season settings');
  assert.equal(+html.match(/const GEO_CLOUD_KM=(\d+)/)[1], K.geo.cloudKm, 'cloud width');
  assert.deepEqual(html.match(/const GAP_LOCAL_KM=(\d+),GAP_MIN_PAIRS=(\d+),GAP_MIN_SPECIES=(\d+)/).slice(1).map(Number), [K.gapLocalKm, K.gapMinPairs, K.gapMinSpecies], 'gap and geography settings');
  assert.match(html, /href="\/investigate\/its-bin-comparator\/methods\/"/, 'tool links to the methods page');
});

// ---------- 2026-12-04 step 2: haplotypes and indels ----------
function mutate(seq, i, ch) { return seq.slice(0, i) + ch + seq.slice(i + 1); }
test('haplotypes: identical sequences collapse, a substitution splits, an ambiguity code fitting two is uncertain, a partial read joins', async () => {
  const b = FX.fixtures.base, i = b.indexOf('C', 120);
  const t = mutate(b, i, 'T'), y = mutate(b, i, 'Y');
  const part = FX.fixtures.partial;
  const cs = { A: 'A', B: 'B', seqs: [
    { label: 'a1', group: 'A', raw: b }, { label: 'a2', group: 'A', raw: b }, { label: 'a3', group: 'A', raw: y },
    { label: 'b1', group: 'B', raw: t }, { label: 'b2', group: 'B', raw: t }, { label: 'p1', group: 'B', raw: part }] };
  await withPage(cs, {}, async P => {
    const r = JSON.parse(P.ev(`(()=>{const {haps,of}=haplotypes(state.analysis);const L=k=>state.analysis.items[k].label;return JSON.stringify({haps:haps.map(h=>({id:h.id,m:h.members.map(L).sort(),unc:h.uncertain.map(L)})),of:Object.fromEntries(state.analysis.items.map((s,k)=>[s.label,of[k].fits.length]))});})()`));
    const byMember = l => r.haps.find(h => h.m.includes(l));
    assert.deepEqual(byMember('a1').m.filter(x => x !== 'a3' && x !== 'p1'), ['a1', 'a2']);
    assert.ok(byMember('b1').m.includes('b2'));
    assert.notEqual(byMember('a1').id, byMember('b1').id);
    assert.equal(r.of.a3, 2, 'Y fits both the C and the T haplotype');
    assert.ok(r.haps.some(h => h.unc.includes('a3')));
    assert.equal(r.haps.length, 2, 'the partial read joins an existing haplotype rather than making a new one');
    P.ev('renderHaps()');
    assert.match(P.ev("document.getElementById('hapSummary').textContent"), /2 haplotypes/);
  });
});
test('indel catalogue: a 3-base deletion in all of A is fixed and not a homopolymer; a 1-base deletion in a run is a homopolymer indel', async () => {
  const b = FX.fixtures.base;
  let j = 150; while (b[j] === b[j + 1] || b[j + 1] === b[j + 2] || b[j - 1] === b[j]) j++;
  const del3 = b.slice(0, j) + b.slice(j + 3);
  const run = b.search(/(A{4,}|C{4,}|G{4,}|T{4,})/);
  const delHP = b.slice(0, run) + b.slice(run + 1);
  const cs = { A: 'A', B: 'B', seqs: [
    { label: 'a1', group: 'A', raw: del3 }, { label: 'a2', group: 'A', raw: del3 },
    { label: 'b1', group: 'B', raw: b }, { label: 'b2', group: 'B', raw: delHP }] };
  await withPage(cs, {}, async P => {
    const ev = JSON.parse(P.ev('JSON.stringify(indelEvents(state.analysis).map(e=>({len:e.len,hp:e.hp,cls:e.cls,gapped:e.gapped.map(k=>state.analysis.items[k].label).sort()})))'));
    const d3 = ev.find(e => e.len === 3);
    assert.ok(d3, JSON.stringify(ev));
    assert.equal(d3.hp, false);
    assert.equal(d3.cls, 'fixed');
    assert.deepEqual(d3.gapped, ['a1', 'a2']);
    const h = ev.find(e => e.len === 1 && e.gapped.includes('b2'));
    assert.ok(h, JSON.stringify(ev));
    assert.equal(h.hp, true);
  });
});
test('indel catalogue: a read that starts or ends early is not an indel', async () => {
  const b = FX.fixtures.base;
  const cs = { A: 'A', B: 'B', seqs: [
    { label: 'a1', group: 'A', raw: b }, { label: 'a2', group: 'A', raw: b.slice(40) },
    { label: 'b1', group: 'B', raw: b }, { label: 'b2', group: 'B', raw: b.slice(0, b.length - 40) }] };
  await withPage(cs, { setTrim: false }, async P => {
    const ev = JSON.parse(P.ev('JSON.stringify(indelEvents(state.analysis))'));
    assert.equal(ev.length, 0, JSON.stringify(ev.map(e => [e.start, e.len])));
  });
});

// ---------- 2026-12-04 step 3: place and season ----------
test('place and season tests: clear regional separation gives small p; mixed labels give large p; too few sites is not tested', async () => {
  await withPage({ A: 'x', B: 'y', seqs: [{ label: 'a', group: 'x', raw: FX.fixtures.base }, { label: 'b', group: 'y', raw: FX.fixtures.ts1 }] }, {}, async P => {
    const run = sites => JSON.parse(P.ev(`JSON.stringify(geoTests(${JSON.stringify(sites)},(a,b)=>a===b?0:5,new Set([1,2])))`));
    const mk = (h, lat, lng, region, month) => ({ h, lat, lng, precise: true, region, month });
    const sep = [];
    for (let i = 0; i < 8; i++) sep.push(mk(1, 41 + i * 0.3, -81 - i * 0.3, 'Ohio, US', 9), mk(2, 34 + i * 0.3, -110 - i * 0.3, 'Arizona, US', 3));
    const r1 = run(sep);
    const g = n => r1.find(t => t.name === n);
    assert.ok(g('Haplotype by region').ok && g('Haplotype by region').p < 0.01, JSON.stringify(g('Haplotype by region')));
    assert.ok(g('Isolation by distance').p < 0.01 && g('Isolation by distance').stat > 0.5);
    const mixed = sep.map((s, i) => ({ ...s, h: i % 4 < 2 ? 1 : 2 }));
    const r2 = run(mixed);
    assert.ok(r2.find(t => t.name === 'Haplotype by region').p > 0.2, JSON.stringify(r2));
    assert.ok(r2.find(t => t.name === 'Isolation by distance').p > 0.05);
    const r3 = run([mk(1, 41, -81, 'Ohio, US', 9), mk(1, 42, -81, 'Ohio, US', 9), mk(2, 34, -110, 'Arizona, US', 3)]);
    assert.ok(r3.every(t => !t.ok), JSON.stringify(r3));
    // season within latitude bands: a north-south split with different months is not read as seasonal
    const ns = [];
    for (let i = 0; i < 6; i++) ns.push(mk(1, 45 + i * 0.1, -80, 'North', 9), mk(2, 30 + i * 0.1, -80, 'South', 3));
    assert.ok(run(ns).find(t => t.name === 'Haplotype by month').p > 0.5);
    // sites: two records of one haplotype 200 m apart are one site; an obscured record within 30 km merges with another obscured one
    const sites = JSON.parse(P.ev(`JSON.stringify(geoSites([{h:1,lat:41,lng:-81,precise:true,region:'Ohio, US'},{h:1,lat:41.0015,lng:-81,precise:true,region:'Ohio, US'},{h:1,lat:41.1,lng:-81.1,precise:false,region:''},{h:1,lat:41.2,lng:-81.2,precise:false,region:''},{h:1,lat:null,lng:null,precise:false,region:''}]))`));
    assert.equal(sites.length, 2);
  });
});
test('place and season: an iNaturalist sequence is placed into a haplotype by its sequence, not its name; one already in the run is not counted twice', async () => {
  const b = FX.fixtures.base, i = b.indexOf('C', 120), t = b.slice(0, i) + 'T' + b.slice(i + 1);
  const cs = { A: 'A', B: 'B', seqs: [
    { label: 'a1', group: 'A', raw: b }, { label: 'a2', group: 'A', raw: b }, { label: 'a3', group: 'A', raw: b },
    { label: 'b1', group: 'B', raw: t }, { label: 'b2', group: 'B', raw: t }, { label: 'b3', group: 'B', raw: t }] };
  await withPage(cs, {}, async P => {
    P.w.__obs = [
      { id: 101, taxon: { name: 'Wrong name' }, location: '41.1,-81.5', observed_on: '2025-09-01', place_guess: 'Akron, Ohio, US', ofvs: [{ name: 'DNA Barcode ITS', value: t }] },
      { id: 102, taxon: { name: 'Other' }, location: '35,-100', observed_on: '2025-05-01', ofvs: [{ name: 'DNA Barcode ITS', value: FX.fixtures.base.split('').reverse().join('') }] },
      { id: 103, taxon: { name: 'X' }, ofvs: [{ name: 'Notes', value: 'none' }] }];
    const r = JSON.parse(await P.ev(`(async()=>{const an=state.analysis;an.items[0].key='inat:999';const {haps}=haplotypes(an);__obs.push({id:999,ofvs:[{name:'DNA Barcode ITS',value:an.items[0].seq}]});const res=await placeObservations(an,haps,__obs,()=>{});const hOf=l=>haps.find(h=>h.members.some(k=>an.items[k].label===l)).id;return JSON.stringify({res,hB:hOf('b1'),def:[...defineHaps(an,haps).values()].map(d=>d.ok)});})()`));
    assert.equal(r.res.placed.length, 1);
    assert.equal(r.res.placed[0].id, 101);
    assert.equal(r.res.placed[0].h, r.hB, 'placed by sequence into the B haplotype despite its name');
    assert.equal(r.res.placed[0].region, 'OH, US');
    assert.equal(r.res.placed[0].month, 9);
    assert.equal(r.res.unmatched.length, 1);
    assert.equal(r.res.dup.length, 1);
    assert.equal(r.res.skipped.length, 1);
    assert.deepEqual(r.def, [true, true]);
  });
});

// ---------- 2026-12-05.4: Nanopore-only haplotypes ----------
test('well-defined haplotypes: Nanopore-only haplotypes count by default and are marked; the old rule is an option; the map has its own tab', async () => {
  const b = FX.fixtures.base, i = b.indexOf('C', 120), t = b.slice(0, i) + 'T' + b.slice(i + 1);
  const cs = { A: 'A', B: 'B', seqs: [
    { label: 'a1', group: 'A', raw: b, tech: 'Nanopore' }, { label: 'a2', group: 'A', raw: b, tech: 'Nanopore' }, { label: 'a3', group: 'A', raw: b, tech: 'Nanopore' },
    { label: 'b1', group: 'B', raw: t, tech: 'Nanopore' }, { label: 'b2', group: 'B', raw: t, tech: 'Nanopore' }, { label: 'b3', group: 'B', raw: t, tech: 'Nanopore' }] };
  await withPage(cs, {}, async P => {
    const get = () => JSON.parse(P.ev("(()=>{const an=state.analysis;an._def=null;const H=haplotypes(an).haps;return JSON.stringify([...defineHaps(an,H).values()].map(d=>({ok:d.ok,nano:d.nanoOnly,why:d.why})));})()"));
    const d1 = get();
    assert.equal(d1.length, 2);
    assert.ok(d1.every(d => d.ok && d.nano), JSON.stringify(d1));
    P.ev("document.getElementById('geoNeedSanger').checked=true");
    const d2 = get();
    assert.ok(d2.every(d => !d.ok && d.why.includes('only Nanopore reads')), JSON.stringify(d2));
    P.ev("document.getElementById('geoNeedSanger').checked=false");
    assert.ok(P.ev("!!document.getElementById('resTabs-map')&&!!document.querySelector('#panel-map #geoGo')"), 'map tab holds the controls');
    assert.equal(P.ev("document.getElementById('mapCta').hidden"), false, 'banner shows after a run');
  });
});

// ---------- 2026-12-05.3: quick trim ----------
test('quick trim: Fair or better drops only Weak references; random trim reaches the size, repeats exactly, and keeps type material; haplotype search refuses over 400', async () => {
  const b = FX.fixtures.base, seqs = [];
  for (let i = 0; i < 30; i++) seqs.push({ label: 'a' + i, group: 'A', raw: b });
  for (let i = 0; i < 6; i++) seqs.push({ label: 'b' + i, group: 'B', raw: FX.fixtures.ts1 });
  await withPage({ A: 'A', B: 'B', seqs }, {}, async P => {
    const levels = JSON.parse(P.ev("JSON.stringify(state.seqs.map(s=>refStrength(s).level))"));
    const weak = levels.filter(l => l === 'weak').length;
    const nRef = P.ev("planTrim({...QT_OFF,trimRef:true}).drop.length");
    assert.equal(nRef, weak, 'drops exactly the Weak ones');
    assert.ok(JSON.parse(P.ev("JSON.stringify(planTrim({...QT_OFF,trimRef:true}).drop.every(d=>refStrength(d.s).level==='weak'))")));
    P.ev("state.seqs[0].meta.gbStatus='type'");
    const r1 = JSON.parse(P.ev("JSON.stringify(planTrim({...QT_OFF,trimOld:true,trimCapHow:'random',trimMax:'12'}).drop.map(d=>d.s.label))"));
    const r2 = JSON.parse(P.ev("JSON.stringify(planTrim({...QT_OFF,trimOld:true,trimCapHow:'random',trimMax:'12'}).drop.map(d=>d.s.label))"));
    assert.equal(r1.length, 36 - 12, 'reaches the size');
    assert.deepEqual(r1, r2, 'repeatable');
    assert.ok(!r1.includes('a0'), 'type material kept');
    assert.ok(r1.filter(l => l.startsWith('a')).length > r1.filter(l => l.startsWith('b')).length, 'largest group trimmed first');
    const n = P.ev("quickTrim('cap',12)");
    assert.equal(n, 24); assert.equal(P.ev('state.seqs.filter(s=>s.include).length'), 12);
    P.ev("document.getElementById('qtUndo').click()");
    assert.equal(P.ev('state.seqs.filter(s=>s.include).length'), 36, 'undo');
    // haplotype search size limit
    P.ev(`for(let i=0;i<401;i++)addSeq({raw:${JSON.stringify(b)},label:'h'+i,group:'Big',source:'Manual',meta:{}})`);
    const r = await P.ev("hapRun('Big','core',true,false)");
    assert.equal(r, null);
    assert.match(P.ev("document.getElementById('hapResult').textContent"), /limit is 400/);
  });
});

// ---------- 2026-12-05.2: example data only on request ----------
test('the page opens empty; Load example data adds the synthetic groups, runs them, and Clear examples keeps real sequences', async () => {
  const html = readFileSync(PAGE, 'utf8');
  const vc = new VirtualConsole();
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc, url: 'https://mycoview.com/investigate/its-bin-comparator/',
    beforeParse(w) { w.fetch = () => Promise.reject(new Error('offline')); w.scrollTo = () => {}; w.Element.prototype.scrollIntoView = () => {}; } });
  const w = dom.window, ev = s => w.eval(s);
  await ev(`new Promise(r=>{const t0=Date.now(),t=()=>state.ready||Date.now()-t0>20000?r():setTimeout(t,20);t();})`);
  await ev('state.startup');
  assert.equal(ev('state.seqs.length'), 0, 'no sequences on load');
  assert.equal(ev('state.analysis'), null);
  assert.ok(ev("document.getElementById('exampleBanner').hidden"));
  assert.ok(ev("!!document.getElementById('loadExamples')"));
  ev(`addSeq({raw:${JSON.stringify(FX.fixtures.base)},label:'mine',group:'Mine',source:'Manual',meta:{}})`);
  await ev("loadExamples()");
  assert.equal(ev("state.seqs.filter(s=>s.source==='Example').length"), 10);
  assert.ok(!ev("document.getElementById('exampleBanner').hidden"));
  assert.ok(ev('!!state.analysis'), 'examples are run');
  assert.equal(ev('state.groupA'), 'Example provisional bin');
  await ev("loadExamples()");
  assert.equal(ev("state.seqs.filter(s=>s.source==='Example').length"), 10, 'loading twice does not duplicate');
  ev("document.getElementById('clearExamples').click()");
  assert.deepEqual(JSON.parse(ev("JSON.stringify(state.seqs.map(s=>s.label))")), ['mine']);
  w.close();
});

// ---------- 2026-12-04.7: haplotype cloud map ----------
test('cloud map: map projection round-trips; each cloud peaks at 1 on its densest site, fades with distance, and approximate sites spread wider', async () => {
  await withPage({ A: 'x', B: 'y', seqs: [{ label: 'a', group: 'x', raw: FX.fixtures.base }, { label: 'b', group: 'y', raw: FX.fixtures.ts1 }] }, {}, async P => {
    const r = JSON.parse(P.ev(`(()=>{const z=6,rt=[geoLng(geoMX(-81.5,z),z),geoLat(geoMY(41.1,z),z)];
      const cell=(lat,lng)=>({lat,lng,cos:Math.cos(lat*Math.PI/180)});
      const cells=[cell(41,-81),cell(41,-81.9),cell(41,-84),cell(41,-90),cell(44,-81)];
      const g1=[...geoCloudGrid([{lat:41,lng:-81,precise:true},{lat:41,lng:-81.02,precise:true}],cells,100)];
      const gp=[...geoCloudGrid([{lat:41,lng:-81,precise:true}],cells,50)],ga=[...geoCloudGrid([{lat:41,lng:-81,precise:false}],cells,50)];
      return JSON.stringify({rt,g1,gp,ga,empty:[...geoCloudGrid([],cells,100)]});})()`));
    assert.ok(Math.abs(r.rt[0] + 81.5) < 1e-9 && Math.abs(r.rt[1] - 41.1) < 1e-9, JSON.stringify(r.rt));
    assert.equal(Math.max(...r.g1), 1, 'scaled to its own peak');
    assert.ok(r.g1[0] > r.g1[1] && r.g1[1] > r.g1[2], 'fades with distance');
    assert.equal(r.g1[3], 0, 'nothing beyond three widths');
    assert.ok(r.ga[1] > r.gp[1], 'approximate site spreads wider');
    assert.ok(r.empty.every(v => v === 0));
    // shading by number of sites: raw sums count sites; the shared reference is the densest point at any haplotype's own sites
    const q = JSON.parse(P.ev(`(()=>{const cl=[0,0.01,0.02,0.03].map(d=>({lat:41,lng:-81+d,precise:true})),lone=[{lat:45,lng:-90,precise:true}];
      const at=(lat,lng)=>[{lat,lng,cos:Math.cos(lat*Math.PI/180)}];
      return JSON.stringify({rc:geoCloudGrid(cl,at(41,-81.015),100,true)[0],rl:geoCloudGrid(lone,at(45,-90),100,true)[0],ref:geoCloudRef([cl,lone],100),ref1:geoCloudRef([lone],100),none:geoCloudRef([[]],100)});})()`));
    assert.ok(Math.abs(q.rc - 4) < 0.01, 'four close sites sum to about 4: ' + q.rc);
    assert.equal(q.rl, 1);
    assert.ok(Math.abs(q.ref - 4) < 0.01 && q.ref1 === 1 && q.none === 1, JSON.stringify(q));
    assert.ok(Math.sqrt(q.rl / q.ref) < 0.6, 'a lone site is shaded fainter than a dense cluster');
  });
});

// ---------- 2026-12-04 step 4: barcode gaps and geography ----------
test('gap and geography: a species with two distant lineages has no gap overall but a gap among nearby sequences; tests need enough pairs', async () => {
  await withPage({ A: 'x', B: 'y', seqs: [{ label: 'a', group: 'x', raw: FX.fixtures.base }, { label: 'b', group: 'y', raw: FX.fixtures.ts1 }] }, {}, async P => {
    // X: two sequences in Ohio (identical) and two in Oregon (identical), Ohio vs Oregon 2.0% apart. Y: in Ohio, 1.0% from X's Ohio sequences.
    const g = (lat, lng, region) => ({ lat, lng, precise: true, region, month: 9 });
    const items = [
      { sp: 'X', geo: g(41.1, -81.5, 'OH, US') }, { sp: 'X', geo: g(41.2, -81.6, 'OH, US') },
      { sp: 'X', geo: g(44.0, -123.0, 'OR, US') }, { sp: 'X', geo: g(44.1, -123.1, 'OR, US') },
      { sp: 'Y', geo: g(41.3, -81.4, 'OH, US') }, { sp: 'Y', geo: g(41.0, -81.7, 'OH, US') }];
    const within = [[0, 1, 0], [2, 3, 0], [0, 2, 2], [0, 3, 2], [1, 2, 2], [1, 3, 2], [4, 5, 0]].map(([i, j, pct]) => ({ i, j, pct }));
    const cross = [[0, 4, 1], [1, 5, 1], [2, 4, 2.6], [3, 5, 2.6]].map(([i, j, pct]) => ({ i, j, pct }));
    const r = JSON.parse(P.ev(`JSON.stringify(geoGapStats(${JSON.stringify(items)},${JSON.stringify(within)},${JSON.stringify(cross)}))`));
    const X = r.species.find(s => s.sp === 'X');
    assert.ok(Math.abs(X.gGap - (-1)) < 1e-9, 'no gap over all sequences: closest other species 1.0%, X varies 2.0%');
    assert.ok(Math.abs(X.lGap - 1) < 1e-9, 'gap among nearby sequences: 1.0% vs 0%');
    assert.ok(X.kmMax > 3000, 'the most different X pair is Ohio vs Oregon');
    assert.equal(r.summary.noGap, 1); assert.equal(r.summary.rescued, 1);
    assert.equal(r.ibd.ok, false, 'too few pairs for the pooled test');
  });
});
test('gap and geography: pooled distance test finds distance-linked variation and ignores unlinked variation', async () => {
  await withPage({ A: 'x', B: 'y', seqs: [{ label: 'a', group: 'x', raw: FX.fixtures.base }, { label: 'b', group: 'y', raw: FX.fixtures.ts1 }] }, {}, async P => {
    const items = [], within = [];
    for (let s = 0; s < 4; s++) { const base = items.length; for (let k = 0; k < 6; k++) items.push({ sp: 'S' + s, geo: { lat: 35 + k * 2, lng: -90 + s, precise: true, region: '', month: 6 } });
      for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) within.push({ i: base + a, j: base + b, pct: (b - a) * 0.3 }); }
    const linked = JSON.parse(P.ev(`JSON.stringify(geoGapStats(${JSON.stringify(items)},${JSON.stringify(within)},[]).ibd)`));
    assert.ok(linked.ok && linked.rho > 0.9 && linked.p < 0.01, JSON.stringify(linked));
    const unl = within.map((p, q) => ({ ...p, pct: [0.3, 1.2, 0.6, 0.9, 0.0, 1.5][q % 6] }));
    const un = JSON.parse(P.ev(`JSON.stringify(geoGapStats(${JSON.stringify(items)},${JSON.stringify(unl)},[]).ibd)`));
    assert.ok(un.p > 0.05, JSON.stringify(un));
  });
});

// ---------- 2026-12-04 GBIF type specimens ----------
test('GBIF type-status values are title case (GBIF vocabulary); upper case matches nothing', () => {
  const ts = vm.runInNewContext(html.match(/const TYPE_STATUSES=(\[[^\]]+\])/)[1]);
  assert.ok(ts.includes('Holotype') && ts.includes('Isotype') && ts.includes('Lectotype'));
  assert.ok(ts.every(t => t !== t.toUpperCase()), JSON.stringify(ts));
  assert.doesNotMatch(html, /type_status=HOLOTYPE/);
});
test('type-specimen cell shows status, herbarium and catalogue number, collector, filed name, and a MyCoPortal link when GBIF gives one', async () => {
  await withPage({ A: 'x', B: 'y', seqs: [{ label: 'a', group: 'x', raw: FX.fixtures.base }, { label: 'b', group: 'y', raw: FX.fixtures.ts1 }] }, {}, async P => {
    const s = { name: 'Humidicutis marginata', types: [
      { key: 1, typeStatus: 'holotype', institutionCode: 'NYSM', catalogNumber: 'NYSf1863', recordedBy: 'Peck, Charles H.', year: '', basis: 'PRESERVED_SPECIMEN', verbatimName: 'Hygrophorus marginatus Peck', sci: '', ref: 'https://mycoportal.org/portal/collections/individual/index.php?occid=2208980' },
      { key: 2, typeStatus: 'isotype', institutionCode: 'MICH', catalogNumber: 'MICH-10907', recordedBy: 'A. H. Smith', year: 1949, basis: 'PRESERVED_SPECIMEN', verbatimName: '', sci: 'Humidicutis marginata (Peck) Singer', ref: '' },
      { key: 3, typeStatus: 'holotype', institutionCode: 'J', catalogNumber: 'UCH9223', recordedBy: '', year: 2017, basis: 'MATERIAL_CITATION', verbatimName: '', sci: 'Humidicutis marginata', ref: 'https://treatment.plazi.org/id/X' }] };
    const out = P.ev(`typeSpecCell(${JSON.stringify(s)})`);
    assert.match(out, /Holotype<\/span> · <a href="https:\/\/www\.gbif\.org\/occurrence\/1"[^>]*>NYSM NYSf1863<\/a>/);
    assert.match(out, /Peck, Charles H\./);
    assert.match(out, /as Hygrophorus marginatus/);
    assert.match(out, /href="https:\/\/mycoportal\.org\/portal\/collections\/individual\/index\.php\?occid=2208980"[^>]*>MyCoPortal record/);
    assert.match(out, />MICH-10907<\/a>/, 'catalogue number that already starts with the herbarium code is not doubled');
    assert.match(out, /cited in a treatment/);
    assert.match(out, /Plazi record/);
    assert.match(P.ev(`typeSpecCell({name:'X y',types:[]})`), /none on GBIF/);
  });
});

// ---------- 2026-12-11 (Donn): three rules for ITS bins ----------
// Large spread inside a group is a warning sign; a few consistent differences are leads worth testing; ITS cannot confirm one species.
const swapAt = (seq, idx) => { let s = seq; for (const i of idx) s = s.slice(0, i) + ({ A: 'G', G: 'A', C: 'T', T: 'C' })[s[i]] + s.slice(i + 1); return s; };
const B14 = [60, 75, 90, 110, 130, 150, 170, 190, 420, 440, 460, 480, 500, 520];
const S10 = [65, 85, 105, 125, 145, 165, 425, 445, 465, 485];

test('within-group structure: a group that splits into two clusters is a serious concern, named in the checks and the summary', async () => {
  const b = FX.fixtures.base, far = swapAt(b, S10), bb = swapAt(b, B14);
  const cs = { A: 'A', B: 'B', seqs: [
    { label: 'a1', group: 'A', raw: b }, { label: 'a2', group: 'A', raw: b }, { label: 'a3', group: 'A', raw: b },
    { label: 'a4', group: 'A', raw: far }, { label: 'a5', group: 'A', raw: far },
    { label: 'b1', group: 'B', raw: bb }, { label: 'b2', group: 'B', raw: bb }, { label: 'b3', group: 'B', raw: bb }] };
  await withPage(cs, {}, async P => {
    const n = P.t.struct;
    assert.equal(n.length, 1, JSON.stringify(n));
    assert.equal(n[0].side, 'A'); assert.equal(n[0].kind, 'split'); assert.equal(n[0].level, 'Weak');
    assert.match(n[0].text, /falls into two clusters, 2 and 3 sequences \(a4, a5 \| a1, a2, a3\)/);
    assert.match(n[0].text, /10 differences/);
    assert.ok(P.x.items.some(i => i[0] === 'warn' && /two clusters/.test(i[1])), 'summary warns');
    assert.match(P.report, /falls into two clusters/);
    if (P.t.rec.cls !== 'ambiguous') {
      const c = P.t.trust.checks.find(c => c.id === 11);
      assert.ok(c && c.level === 'Weak' && /TEF1/.test(c.next), JSON.stringify(P.t.trust.checks));
    }
  });
});

test('within-group structure: one sequence standing apart is a minor concern; a single-base outlier is not reported', async () => {
  const b = FX.fixtures.base, bb = swapAt(b, B14);
  const B3 = [{ label: 'b1', group: 'B', raw: bb }, { label: 'b2', group: 'B', raw: bb }, { label: 'b3', group: 'B', raw: bb }];
  const out = { A: 'A', B: 'B', seqs: [{ label: 'a1', group: 'A', raw: b }, { label: 'a2', group: 'A', raw: b }, { label: 'a3', group: 'A', raw: b }, { label: 'odd', group: 'A', raw: swapAt(b, S10) }, ...B3] };
  await withPage(out, {}, async P => {
    assert.equal(P.t.struct.length, 1);
    assert.equal(P.t.struct[0].level, 'Moderate');
    assert.match(P.t.struct[0].text, /odd stands apart/);
  });
  const one = { A: 'A', B: 'B', seqs: [{ label: 'a1', group: 'A', raw: b }, { label: 'a2', group: 'A', raw: b }, { label: 'a3', group: 'A', raw: b }, { label: 'odd', group: 'A', raw: swapAt(b, [300]) }, ...B3] };
  await withPage(one, {}, async P => {
    assert.equal(P.t.struct.length, 0, JSON.stringify(P.t.struct));
    assert.ok(!P.t.trust.checks.some(c => c.id === 11));
    if (P.t.rec.cls !== 'ambiguous') assert.ok(P.t.trust.clear.includes('Within-group structure'));
  });
});

test('within-group structure: spread at or above the cutoff without a clean split is reported', async () => {
  const b = FX.fixtures.base, bb = swapAt(b, B14);
  const cs = { A: 'A', B: 'B', seqs: [
    { label: 'a1', group: 'A', raw: b }, { label: 'a2', group: 'A', raw: swapAt(b, S10.slice(0, 5)) }, { label: 'a3', group: 'A', raw: swapAt(b, S10.slice(5)) },
    { label: 'b1', group: 'B', raw: bb }, { label: 'b2', group: 'B', raw: bb }, { label: 'b3', group: 'B', raw: bb }] };
  await withPage(cs, {}, async P => {
    const n = P.t.struct.find(x => x.side === 'A');
    assert.ok(n, JSON.stringify(P.t.struct));
    assert.equal(n.kind, 'spread');
    assert.match(n.text, /differ by up to \d\.\d\d% p-distance \(a2 and a3\), at or above the 1\.50% cutoff/);
  });
});

test('fixed differences: fewer than the minimum are a lead worth testing, with their places named', async () => {
  const b = FX.fixtures.base, two = swapAt(b, [90, 460]);
  const cs = { A: 'A', B: 'B', seqs: [
    { label: 'a1', group: 'A', raw: b }, { label: 'a2', group: 'A', raw: b }, { label: 'a3', group: 'A', raw: b },
    { label: 'b1', group: 'B', raw: two }, { label: 'b2', group: 'B', raw: two }, { label: 'b3', group: 'B', raw: two }] };
  await withPage(cs, {}, async P => {
    assert.equal(P.t.fx.total, 2);
    assert.equal(P.t.fx.list.length, 2);
    const line = P.x.items.find(i => i[0] === 'key');
    assert.ok(line, JSON.stringify(P.x.items));
    assert.match(line[1], /Every A sequence differs from every B sequence at these 2 places/);
    assert.equal(line[2], 'A lead to test: 2 consistent differences');
    // what stands out: concerns first, then leads, then good signs; each with a title and a hidden word, not colour alone
    const cls = [...P.w.document.querySelectorAll('#takeaway .tk-points li')].map(li => li.className);
    const rank = { bad: 0, warn: 1, key: 2, good: 3 };
    assert.deepEqual(cls, [...cls].sort((a, b) => rank[a] - rank[b]));
    assert.ok(cls.includes('key') && cls.includes('good'), cls.join());
    assert.match(P.takeaway, /Lead: A lead to test/);
    assert.ok(P.w.document.querySelector('#takeaway details.tk-detail'), 'counting details fold away');
    // trimming moves the columns; the two places stay 370 bases apart and carry each group's base
    const pos = [...line[1].matchAll(/ITS\d, position (\d+) in (a1): (\w) in A, (\w) in B/g)];
    assert.equal(pos.length, 2, line[1]);
    assert.equal(+pos[1][1] - +pos[0][1], 370);
    assert.deepEqual([pos[0][3], pos[0][4], pos[1][3], pos[1][4]], [b[90], two[90], b[460], two[460]]);
    assert.match(line[1], /lead worth testing, not a result/);
    assert.match(line[1], /TEF1 or RPB2/);
    assert.ok(!/treat it with caution/.test(P.takeaway));
    assert.match(P.x.next, /Test the 2 consistent differences/);
    assert.ok(P.t.rec.evidence.some(e => /lead worth testing/.test(e) && /alignment column \d+/.test(e)), JSON.stringify(P.t.rec.evidence));
    assert.match(P.report, /a lead worth testing/);
  });
  // at or above the minimum the places are still named, without the lead wording
  const four = swapAt(b, [90, 200, 300, 460]);
  const cs4 = { ...cs, seqs: cs.seqs.map(s => s.group === 'B' ? { ...s, raw: four } : s) };
  await withPage(cs4, { setThr: 0.5 }, async P => {
    const line = P.x.items.find(i => i[0] === 'key');
    assert.match(line[1], /at these 4 places/);
    assert.equal(line[2], '4 consistent differences');
    assert.equal([...line[1].matchAll(/position \d+ in a1/g)].length, 4);
    assert.ok(!/lead worth testing/.test(line[1]));
  });
});
