// Inventory completeness with the MycoView API from JavaScript (Node 18+ or a browser).
//   node completeness.mjs
//   MYCOVIEW_API=http://localhost:8788/api/v1 node completeness.mjs
const API = (typeof process !== 'undefined' && process.env.MYCOVIEW_API) || 'https://mycoview.com/api/v1';

async function completeness(body) {
  const r = await fetch(`${API}/ecology/completeness`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${j.status} ${j.code}: ${j.detail} ${JSON.stringify(j.errors)}`);
  return j;
}

// Two parks as incidence frequencies: T sampling units, y = units each taxon was recorded in.
const res = await completeness({
  datasets: [
    { id: 'Park A', incidence: { T: 24, y: [1, 1, 1, 2, 2, 3, 5, 12, 1, 4, 1, 1, 2, 7, 9, 1, 3, 1, 1, 2, 1, 6, 1, 1, 2, 1, 3, 1, 1, 1, 4] } },
    { id: 'Park B', incidence: { T: 6, y: [1, 1, 1, 1, 2, 1] } },
  ],
});
for (const r of res.results) {
  console.log(`${r.id}: coverage ${r.sample_coverage.estimate?.toFixed(3)}, Chao2 ${r.chao2.estimate?.toFixed(1)} [${r.chao2.ci_lower?.toFixed(1)}, ${r.chao2.ci_upper?.toFixed(1)}], meets display threshold: ${r.sufficiency.meets_mycoview_display_threshold}`);
}
for (const w of res.warnings) console.log('WARNING', w.code, '-', w.message);
console.log('Does not mean:', res.interpretation.does_not_mean[0]);
