// Collection-site environment for a few points, from JavaScript (Node 18+ or a browser).
const API = (typeof process !== 'undefined' && process.env.MYCOVIEW_API) || 'https://mycoview.com/api/v1';
const r = await fetch(`${API}/ecology/sites`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ points: [{ id: 'A', lat: 41.2213, lon: -81.5797, uncertainty_m: 8 }, { id: 'B', lat: 44.0, lon: -71.5, uncertainty_m: 30 }] }),
});
const res = await r.json();
if (!r.ok) throw new Error(`${res.code}: ${res.detail}`);
for (const p of res.results) console.log(p.id, '|', p.vegetation.status, p.vegetation.name, '|', p.soil.status, p.soil.mapunit);
for (const w of res.warnings) console.log('WARNING', w.code, '-', w.message);
