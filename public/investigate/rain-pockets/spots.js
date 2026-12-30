/* Rain Pockets · My spots and spot pages.
 * Saved hunting spots live only in this browser (localStorage "rain.spots"); Export / Import move them between devices.
 * Data per spot:
 *   - 1 km radar rain for the past 24 h and 7 days: NOAA MRMS radar-only rasters from IEM (same files as the map), read for all spots in one pass
 *   - daily rain, temperature, 4-inch soil temperature and climate normals: IEM daily reanalysis (~14 km), back to 2019 on spot pages
 *   - storm start/end and rain-or-snow by hour: IEM hourly reanalysis
 *   - forecast, chance of rain, modelled soil moisture: Open-Meteo
 *   - soil moisture percentile of normal: NASA SPoRT-LIS 3 km, via the soil-data tiles (soil.js)
 *   - your finds: iNaturalist, only if you enter your username in Settings
 * Flags are plain statements against thresholds the user sets. The conditions card (dry / about normal / wet for this time of year) is separate
 * It uses the last 30 days of rain against normal and NASA soil moisture as a percentile of normal, on spot pages and as a column on the board.
 */
(() => {
'use strict';
const RP = window.RP; if (!RP) return;
const { IEM, GRID, LUT, HOUR, liveUrl, archUrl, blocksBack, fetchBytes, readWindows, getJSON, esc, store, ymd, addDays, sleep } = RP;
const $ = s => document.querySelector(s);
const METEO = 'https://api.open-meteo.com/v1/forecast', INAT = 'https://api.inaturalist.org', FUNGI = 47170;
const metric = () => RP.mmUnits();
const fIn = (inch, unit = true) => { if (inch == null || !Number.isFinite(inch)) return '—';
  if (metric()) { const mm = inch * 25.4; return `${mm < 10 ? mm.toFixed(1) : Math.round(mm)}${unit ? ' mm' : ''}`; }
  return `${inch < 10 ? inch.toFixed(2) : inch.toFixed(1)}${unit ? ' in' : ''}`; };
const fT = f => f == null || !Number.isFinite(f) ? '—' : metric() ? `${Math.round((f - 32) * 5 / 9)}°C` : `${Math.round(f)}°F`;
const today = () => ymd(new Date(Date.now() - new Date().getTimezoneOffset() * 6e4));
const dayDiff = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 864e5);
const dShort = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const dWeek = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' });
const ago = n => n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`;
const uid = () => Math.random().toString(36).slice(2, 9);
function pool(n) { let act = 0; const q = []; const next = () => { if (act >= n || !q.length) return; act++; const { f, res, rej } = q.shift(); f().then(res, rej).finally(() => { act--; next(); }); };
  return f => new Promise((res, rej) => { q.push({ f, res, rej }); next(); }); }
const qIEM = pool(3);
async function getJ(url, tries = 3) { for (let i = 0; i < tries; i++) { try { const r = await fetch(url); if (r.ok) return await r.json(); if (r.status === 404 || r.status === 400) break; } catch (e) {} await sleep(1200 * (i + 1)); } throw new Error('not reachable'); }

/* ---------- state ---------- */
let spots = store.get('rain.spots') || [];
const DEF = { soak: 0.5, dry: 14, soil: 45, inat: '' };
let set = Object.assign({}, DEF, store.get('rain.spotSettings') || {});
const saveSpots = () => { store.set('rain.spots', spots); RP.drawSpots(spots, id => { location.hash = '#spot-' + id; }); $('#spotCount').textContent = spots.length || ''; };
const daily = new Map(), fc = new Map(); let radar = null, sortKey = store.get('rain.spotSort') || 'name', group = '';

/* ---------- styles ---------- */
const st = document.createElement('style'); st.textContent = `
.sbar{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;margin-bottom:12px}
.sbar .grow{flex:1 1 240px;min-width:0}
.sbar select{width:auto}
.board td{vertical-align:top}
.board .nm a{font-weight:600;font-size:14px;text-decoration:none;color:var(--ink)} .board .nm a:hover{text-decoration:underline}
.board .grp{font-size:13px;color:var(--muted)}
.big{font-family:var(--f-mono);font-size:15px;white-space:nowrap}
.sub2{display:block;font-size:13px;color:var(--muted);white-space:normal}
.fcrow{display:flex;gap:3px}
.fcd{min-width:44px;text-align:center;border-radius:10px;padding:3px 2px;font-size:13px;line-height:1.3;background:var(--surface-2);color:var(--muted)}
.fcd b{display:block;font-weight:600;color:var(--ink);font-size:13px}
.fcd.p1{background:color-mix(in oklab,var(--rain) 22%,var(--surface))}.fcd.p2{background:color-mix(in oklab,var(--rain) 48%,var(--surface));color:var(--ink)}.fcd.p3{background:var(--rain);color:#fff}.fcd.p3 b{color:#fff}
.flags{display:flex;flex-wrap:wrap;gap:4px;margin-top:5px}
.flag{display:inline-block;font-size:13px;padding:2px 8px;border-radius:99px;border:1px solid var(--line);background:var(--surface);white-space:nowrap}
.flag.good{border-color:var(--good);color:var(--good)} .flag.warn{border-color:var(--warn);color:var(--warn)} .flag.cold{border-color:var(--rain);color:var(--rain)}
.olk{margin-top:12px;border:1px solid var(--line);border-radius:14px;padding:12px 14px;background:var(--surface)}
.olh{display:flex;align-items:center;gap:4px;font-size:13px;color:var(--muted)} .olh b{font-weight:600}
.olhead{font-size:17px;font-weight:600;margin:4px 0 8px;color:var(--ink)}
.olt{display:inline-block;font-size:13px;font-weight:600;padding:2px 9px;border-radius:999px;background:var(--surface-2);white-space:nowrap}
.olt.c0{background:color-mix(in oklab,var(--warn) 24%,var(--surface))}.olt.c2{background:color-mix(in oklab,var(--rain,#2b6cb0) 22%,var(--surface))}
.olhead.cnd.c0{color:var(--warn)}
@media (max-width:600px){.olhead{font-size:15.5px}}
.spback{align-self:flex-start;display:inline-block;font-size:14px;font-weight:600;color:var(--accent);text-decoration:none;padding:8px 10px 8px 0;margin:-8px 0 -4px}.spback:hover{text-decoration:underline}
/* the whole row opens the spot, like an iPhone list */
.board tbody tr{cursor:pointer}
.mine{margin-top:12px;border:1px solid var(--line);border-radius:14px;padding:12px 14px;background:var(--surface)}
.mine .mh{display:flex;align-items:center;gap:8px;justify-content:space-between}.mine .mh b{font-size:15px}
.mine .ml{font-size:15px;margin:6px 0 8px;color:var(--ink)} .mine .who{font-size:13px;color:var(--muted)} .mine .who button{font-size:13px;padding:0 4px;border:0;background:none;color:var(--accent);min-height:0}
.mx{border:0;background:none;color:var(--muted);font-size:13px;padding:4px 0;min-height:0}
.mrad{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 8px}.mrad button{min-height:30px;padding:0 12px;border-radius:999px;font-size:13px}.mrad button[aria-pressed=true]{background:var(--accent);color:#fff;border-color:var(--accent)}
.mmo{display:grid;grid-template-columns:repeat(12,1fr);gap:3px;align-items:end;height:46px;margin:6px 0 2px}.mmo i{display:block;background:var(--good);border-radius:3px 3px 0 0;min-height:2px;opacity:.85}
.mmol{display:grid;grid-template-columns:repeat(12,1fr);gap:3px;font-size:13px;color:var(--muted);text-align:center}
.mconn{display:flex;gap:8px;margin-top:8px}.mconn input{flex:1;min-width:0}.mconn button{white-space:nowrap}
.fday{border-bottom:1px solid var(--line);padding:8px 0}.fday summary{cursor:pointer;list-style:none;font-size:14px;line-height:1.4}.fday summary::-webkit-details-marker{display:none}
.fday summary b{font-weight:600}.fday summary .sub2{display:block}.fday .sp{margin:6px 0 2px;font-size:13.5px;line-height:1.6}
.msug{border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin:0 0 14px;background:var(--surface)}
.msn{flex:1;min-width:0;text-align:left;border:0;background:none;padding:2px 0;min-height:44px;color:inherit;font:inherit;display:block;cursor:pointer}.msn b::after{content:' ›';color:var(--muted)}.msn .sub2{display:block}
.sdlg .map{height:220px;border-radius:10px;overflow:hidden;border:1px solid var(--line)}.sdlg .alts{display:flex;gap:6px;flex-wrap:wrap}.sdlg .alts button{min-height:32px;padding:0 10px;border-radius:999px;font-size:13px}
.msi{display:flex;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--line)}.msi:first-of-type{border-top:0}.msi>span{flex:1;min-width:0}.msi .sub2{display:block}
.sub2.mine{color:var(--good)}
.empty-state{padding:26px;text-align:center;color:var(--muted)} .empty-state p{max-width:60ch;margin:6px auto 14px}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:12px}
.shead{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin:4px 0 10px}.stitle{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px}
details.more{position:relative}details.more summary{list-style:none;cursor:pointer;width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:22px;border:1px solid var(--line);background:var(--surface-2)}details.more summary::-webkit-details-marker{display:none}
details.more .menu{position:absolute;right:0;top:46px;z-index:50;display:grid;gap:4px;min-width:200px;padding:6px;background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:0 10px 28px rgba(0,0,0,.3)}details.more .menu button{text-align:left;background:transparent;border:0}
details.more .menu button:hover{background:var(--surface-2)}
.hero{position:relative;height:220px;border-radius:14px;overflow:hidden;border:1px solid var(--line);cursor:pointer;background:#1b2230}.hmap{position:absolute;inset:0}.hmap .leaflet-top.leaflet-right{top:50%;transform:translateY(-50%);margin-top:6px}.hmap .leaflet-bar{border:0;box-shadow:0 1px 4px rgba(0,0,0,.5);margin-bottom:8px!important}.hmap .leaflet-control-zoom{display:block!important}.hmap .leaflet-bar a{width:36px;height:36px;line-height:36px;background:rgba(20,26,38,.82)!important;color:#fff!important;border:0!important;font-size:20px}.hmap .hbase a{width:auto;min-width:36px;padding:0 8px;font-size:13px;font-weight:600}.hmap .leaflet-control-attribution{font-size:11px;background:rgba(0,0,0,.45)!important;color:#ddd!important}
.nowchips{position:absolute;z-index:500;top:10px;left:0;right:0;display:flex;flex-wrap:wrap;justify-content:center;gap:6px;pointer-events:none}.nowchips span{background:rgba(10,14,22,.78);color:#fff;border-radius:999px;padding:4px 11px;font-size:13px;font-weight:600;white-space:nowrap}
.hcoord{position:absolute;z-index:500;left:8px;bottom:6px;font:13px var(--f-mono);color:#fff;background:rgba(10,14,22,.6);border-radius:6px;padding:1px 6px}
.slinks{margin-top:10px}.slinks a,.slinks button{border-radius:999px!important}
.cal .c .pr{display:block;font-size:13px;color:var(--muted)}
.cal .c[data-d]{cursor:pointer}.cal .c[data-d]:hover{outline:1px solid var(--muted);outline-offset:-1px}
.cal .c.mine{box-shadow:inset 0 -3px 0 #34d399}
.cal .c.snow{background-image:repeating-linear-gradient(135deg,transparent 0 6px,rgba(167,139,250,.45) 6px 8px)}
.calfoot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px;margin-top:10px;font-size:13px}
.stabs{display:flex;gap:4px;margin:14px 0 0;overflow-x:auto;scrollbar-width:none;background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:5px}
.stabs button{flex:1 0 auto;border:0;background:transparent;border-radius:10px;min-height:42px;font-weight:600;color:var(--muted);white-space:nowrap}
.stabs button[aria-selected="true"]{background:var(--rain);color:#fff}
.tabp{margin-top:2px}.tabp>.pair{margin-top:12px}
.split{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:13px;margin-top:6px}.split i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}
.charthead{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}.charthead h2{margin:0}
.seg3{display:inline-flex;background:var(--surface-2);border:1px solid var(--line);border-radius:999px;padding:2px}.seg3 button{border:0;background:transparent;border-radius:999px;min-height:32px;padding:2px 14px;font-size:13px}
.seg3 button[aria-pressed="true"]{background:var(--rain);color:#fff}
.qb{display:inline-block;font-size:13px;font-weight:600;padding:2px 9px;border-radius:999px;white-space:nowrap;cursor:help;vertical-align:1px}
.qExcellent{background:rgba(52,211,153,.16);color:#34d399}.qGood{background:rgba(96,165,250,.16);color:#7fb0ff}.qFair{background:rgba(245,158,11,.16);color:#f5b544}.qPoor{background:rgba(239,68,68,.16);color:#f87171}
:root:not([data-theme="dark"]) .qExcellent{color:#047857}:root:not([data-theme="dark"]) .qGood{color:#1d4ed8}:root:not([data-theme="dark"]) .qFair{color:#92400e}:root:not([data-theme="dark"]) .qPoor{color:#b91c1c}
dl.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin:0}dl.facts div{background:var(--surface-2);border-radius:12px;padding:10px 12px}dl.facts dt{font-size:13px;color:var(--muted)}dl.facts dd{margin:2px 0 0;font-size:14.5px}
.prc{display:inline-block;min-width:44px;text-align:center;border-radius:999px;padding:1px 6px;background:color-mix(in oklab,var(--rain) calc(var(--p) * 1%),var(--surface-2));color:var(--ink)}
.scard{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:14px 16px;min-width:0}
.scard h3{font-size:13px;color:var(--muted);font-weight:600;margin-bottom:6px;display:flex;align-items:center}
.scard .hv{font-family:var(--f-mono);font-size:24px;line-height:1.2}
.scard .hs{font-size:13px;color:var(--muted);margin-top:4px}
.shead h2{font-size:26px} .shead .coord{font-family:var(--f-mono);font-size:13px;color:var(--muted)}
.slinks{display:flex;flex-wrap:wrap;gap:6px}
.slinks a,.slinks button{font-size:13px;min-height:34px;display:inline-flex;align-items:center;padding:0 10px;border:1px solid var(--line);border-radius:5px;background:var(--surface-2);color:var(--ink);text-decoration:none}
.cal{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}
.cal .h{font-size:13px;color:var(--muted);text-align:center;padding:2px 0}
.cal .c{min-height:54px;border-radius:10px;padding:4px 5px;background:var(--surface-2);font-size:13px;position:relative}
.cal .c .n{color:var(--muted)} .cal .c .v{display:block;font-family:var(--f-mono);font-size:13px;margin-top:2px;white-space:nowrap}
.cal .c.w1{background:color-mix(in oklab,var(--rain) 22%,var(--surface))}.cal .c.w2{background:color-mix(in oklab,var(--rain) 50%,var(--surface))}.cal .c.w3{background:var(--rain);color:#fff}.cal .c.w3 .n{color:#fff}
.cal .c.snow{background-image:repeating-linear-gradient(135deg,transparent 0 6px,color-mix(in oklab,var(--ink) 14%,transparent) 6px 8px)}
.cal .c.fc{background:transparent;border:1px dashed var(--line)} .cal .c.fc .v{opacity:.8}
.cal .c.today{outline:2px solid var(--accent);outline-offset:-2px}
.cal .c .find{position:absolute;top:4px;right:5px;width:9px;height:9px;border-radius:50%;background:#c2410c;border:1.5px solid var(--surface)}
.cal .c.blank{background:transparent}
.calhead{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}
.calhead b{font-size:15px}
.chart{position:relative;height:240px}.chart svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.chart text{font:13px var(--f-body);fill:var(--muted)}
.ytabs{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px}.ytabs button{min-height:30px;font-size:13px;padding:2px 10px}.ytabs button[aria-pressed=true]{background:var(--accent);color:var(--accent-ink);border-color:var(--accent)}
.rptip{position:fixed;z-index:9999;pointer-events:none;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:6px 9px;font-size:13px;box-shadow:0 6px 20px rgba(0,0,0,.18);white-space:nowrap}
.keyrow{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:13px;color:var(--muted);margin-top:6px}.keyrow i{display:inline-block;width:14px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}
dialog.rpd{border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--ink);padding:18px 20px;width:min(440px,calc(100vw - 24px))}
dialog.rpd::backdrop{background:rgba(0,0,0,.4)} dialog.rpd form{display:grid;gap:10px} dialog.rpd .row{justify-content:flex-end}
details.settings{margin-top:4px} details.settings summary{cursor:pointer;font-weight:600;color:var(--accent)} details.settings .sg{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;margin-top:10px}
@media (max-width:600px){.sbar .ac.grow{flex:1 1 100%;max-width:none!important}.sbar .ac input{width:100%}}
.sbar .ac input{-webkit-appearance:none;appearance:none;font:inherit;font-size:16px;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:8px 38px 8px 10px}
@media (max-width:600px){
  .stack td[data-l="Next 7 days"]{padding-inline-start:0!important}.stack td[data-l="Next 7 days"]::before{float:none;display:block;margin:0 0 4px;width:auto}
  .fcrow{display:grid;grid-template-columns:repeat(7,minmax(0,1fr))}}
@media (max-width:600px){#totals th{white-space:normal;vertical-align:bottom}#totals th,#totals td{padding-left:5px;padding-right:5px}.fcd{min-width:0}.cal .c{min-height:46px;padding:3px}.cal .c .v{font-size:13px}.shead h2{font-size:22px}.scard{padding:11px 12px}.scard .hv{font-size:20px}.scard .hs{font-size:13px}.hero{height:200px}.nowchips span{font-size:13px;padding:3px 9px}}

/* Precip-style look: regular font for numbers, big blue values, quieter chips */
.big,.scard .hv,.cal .c .v{font-family:var(--f-body);font-variant-numeric:tabular-nums}
.big{font-weight:600}
.scard .hv{font-size:30px;font-weight:500;color:var(--rain);letter-spacing:-.01em}
.cal .c .v{font-weight:500}
.flag{border:0;background:var(--surface-2);color:var(--ink);font-size:13px;padding:3px 9px}
.flag.good{background:color-mix(in oklab,var(--good) 18%,var(--surface));color:var(--good)}.flag.warn{background:color-mix(in oklab,var(--warn) 16%,var(--surface));color:var(--warn)}.flag.cold{background:color-mix(in oklab,var(--rain) 18%,var(--surface));color:var(--rain)}
.stabs button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:54px;font-size:13px}
.stabs button svg{width:20px;height:20px}
.stabs{overflow:visible}
.stabs button{flex:1 1 0;min-width:0}
details.more .menu a{display:block;padding:9px 10px;border-radius:8px;color:var(--ink);text-decoration:none;font-size:14px}
details.more .menu a:hover{background:var(--surface-2)}
details.more .menu hr{border:0;border-top:1px solid var(--line);margin:4px 2px}
.card,.scard,.stabs{border-color:transparent}
details.more .menu{z-index:1200}
@media (max-width:600px){.scard .hv{font-size:24px}}
`; document.head.appendChild(st);
const tip = document.createElement('div'); tip.className = 'rptip'; tip.hidden = true; document.body.appendChild(tip);
const showTip = (e, html) => { tip.innerHTML = html; tip.hidden = false; const w = tip.offsetWidth; tip.style.left = Math.min(innerWidth - w - 8, e.clientX + 12) + 'px'; tip.style.top = (e.clientY + 14) + 'px'; };
const hideTip = () => { tip.hidden = true; };
/* Touch-friendly dismissal. iPhone Safari sends no click for taps on plain content, so close the ⋯ menu and chart values on any
 * touch outside them; choosing a menu item closes the menu; boxes (dialogs) close when the dimmed area around them is tapped. */
document.addEventListener('pointerdown', e => {
  const t = e.target;
  document.querySelectorAll('details.more[open]').forEach(d => { if (!d.contains(t)) d.open = false; });
  if (!tip.hidden && !(t.closest && t.closest('.chart, .cal'))) hideTip();
}, true);
document.addEventListener('click', e => { const m = e.target.closest && e.target.closest('details.more .menu a, details.more .menu button'); if (m && !m.dataset.armed && !m.id.endsWith('Del')) m.closest('details').open = false; });
const backdropClose = d => d.addEventListener('click', e => { if (e.target !== d) return; const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close(); });
/* Aerial imagery: USGS (public domain, sharpest in the US) with Esri as the fallback elsewhere; road names on top. */
const inUS = (lat, lon) => (lat > 24 && lat < 50 && lon > -125 && lon < -66) || (lat > 51 && lat < 72 && lon > -170 && lon < -129) || (lat > 18 && lat < 23 && lon > -161 && lon < -154);
function topoLayer(lat, lon) { const us = inUS(lat, lon), r = L.Browser.retina ? 1 : 0;
  return L.tileLayer(us ? 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}' : 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    { maxZoom: 18, maxNativeZoom: (us ? 16 : 17) - r, detectRetina: true, attribution: us ? 'Map: USGS' : 'Map © Esri' }); }
function satLayers(map, lat, lon) {
  const us = inUS(lat, lon);
  L.tileLayer(us ? 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}' : 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    { maxZoom: 18, maxNativeZoom: (us ? 16 : 17) - (L.Browser.retina ? 1 : 0), detectRetina: true, attribution: us ? 'Imagery: USGS' : 'Imagery © Esri, Maxar' }).addTo(map);
  L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18, maxNativeZoom: 17 - (L.Browser.retina ? 1 : 0), detectRetina: true, opacity: .9 }).addTo(map);
}
const buzz = k => { try { if (RP.haptic) RP.haptic(k); } catch (e) {} };      // iPhone app: haptic feedback (no-op on the web)

/* ---------- save / edit dialog ---------- */
const dlg = document.createElement('dialog'); dlg.className = 'rpd'; backdropClose(dlg);
dlg.innerHTML = `<form method="dialog" id="spotForm"><h2 id="dlgT">Save spot</h2>
  <label>Name <input type="text" id="spName" required maxlength="60" placeholder="e.g. Furnace Run, north ravine"></label>
  <label>Group (optional) <input type="text" id="spGroup" maxlength="40" placeholder="e.g. Summit Metro Parks" list="grpList"></label><datalist id="grpList"></datalist>
  <p class="hint" id="spWhere" style="margin:0"></p>
  <div class="row"><button type="button" value="cancel" id="spCancel">Cancel</button><button class="primary" type="submit">Save</button></div></form>`;
document.body.appendChild(dlg);
let dlgCtx = null;
function openSave(ctx) { dlgCtx = ctx; $('#dlgT').textContent = ctx.id ? 'Edit spot' : 'Save spot'; $('#spName').value = ctx.name || ''; $('#spGroup').value = ctx.group || '';
  $('#grpList').innerHTML = [...new Set(spots.map(s => s.group).filter(Boolean))].map(g => `<option value="${esc(g)}">`).join('');
  $('#spWhere').textContent = `${ctx.lat.toFixed(5)}, ${ctx.lon.toFixed(5)} · saved only in this browser; use Export to copy your spots to another device.`;
  try { dlg.showModal(); } catch (e) { dlg.setAttribute('open', ''); } $('#spName').focus(); }
$('#spCancel').onclick = () => dlg.close();
$('#spotForm').addEventListener('submit', e => { e.preventDefault(); const name = $('#spName').value.trim(); if (!name) return;
  if (dlgCtx.id) { const s = spots.find(x => x.id === dlgCtx.id); if (s) { s.name = name; s.group = $('#spGroup').value.trim(); } }
  else spots.push({ id: uid(), name, group: $('#spGroup').value.trim(), lat: +dlgCtx.lat.toFixed(5), lon: +dlgCtx.lon.toFixed(5), added: today() });
  saveSpots(); buzz('success'); dlg.close(); radar = null; route(); });
document.addEventListener('click', e => { const a = e.target.closest('.savespot'); if (!a) return; e.preventDefault(); RP.map.closePopup();
  openSave({ lat: +a.dataset.lat, lon: +a.dataset.lon, name: a.dataset.name || '' }); });

/* ---------- data: daily history, storms, forecast, radar ---------- */
async function loadDaily(sp, from) {
  const key = sp.id + from, hit = daily.get(key); if (hit && Date.now() - hit.t < 30 * 6e4) return hit.d;
  const d = (await qIEM(() => getJ(`${IEM}/iemre/multiday/${from}/${addDays(today(), -1)}/${sp.lat.toFixed(3)}/${sp.lon.toFixed(3)}/json`))).data || [];
  const rows = d.map(r => ({ date: r.date, p: r.daily_precip_in, n: r.climate_daily_precip_in, hi: r.daily_high_f, lo: r.daily_low_f, shi: r.soil4t_high_f, slo: r.soil4t_low_f }));
  const tr = await todaySoFar(sp).catch(() => null); if (tr && (!rows.length || rows.at(-1).date < tr.date)) { const prev = rows.at(-1); if (prev && prev.n != null) tr.n = prev.n * tr.hours / 24; rows.push(tr); } // normal for the part of today that's over
  daily.set(key, { t: Date.now(), d: rows }); return rows;
}
// The daily analysis ends yesterday; add today so far from IEM's hourly analysis (past hours only; its file also holds hours ahead).
async function todaySoFar(sp) {
  const t = today(), cutoff = Date.now() - HOUR;
  const h = ((await qIEM(() => getJ(`${IEM}/iemre/hourly/${t}/${sp.lat.toFixed(3)}/${sp.lon.toFixed(3)}/json`, 2))).data || [])
    .filter(r => new Date(r.valid_utc) <= cutoff && (!r.valid_local || r.valid_local.slice(0, 10) === t));
  if (!h.length) return null;
  const vals = k => h.map(r => r[k]).filter(v => v != null), air = vals('air_temp_f'), soil = vals('soil4t_f');
  return { date: t, partial: true, hours: h.length, p: h.reduce((a, r) => a + (r.hourly_precip_in || 0), 0), n: null,
    hi: air.length ? Math.max(...air) : null, lo: air.length ? Math.min(...air) : null, shi: soil.length ? Math.max(...soil) : null, slo: soil.length ? Math.min(...soil) : null };
}
function storms(rows) { // runs of consecutive days with 0.02 in or more
  const out = []; let cur = null;
  for (const r of rows) { const wet = (r.p || 0) >= 0.02;
    if (wet) { if (!cur) cur = { start: r.date, end: r.date, total: 0, days: 0, cold: 0 }; cur.end = r.date; cur.total += r.p; cur.days++; if (r.hi != null && r.hi <= 34) cur.cold += r.p; }
    else if (cur) { out.push(cur); cur = null; } }
  if (cur) out.push(cur); return out;
}
function summarise(sp, rows) {
  const t = today(), S = storms(rows), lastRain = [...S].reverse().find(s => s.total >= 0.05), lastSoak = [...S].reverse().find(s => s.total >= set.soak);
  const last = n => rows.slice(-n), sum = (a, k) => a.reduce((x, r) => x + (r[k] || 0), 0);
  const r30 = last(30), soilRows = rows.filter(r => r.shi != null && r.slo != null), sNow = soilRows.at(-1), sWeek = soilRows.at(-8);
  return { lastRain, lastSoak, rainAgo: lastRain ? dayDiff(lastRain.end, t) : null, soakAgo: lastSoak ? dayDiff(lastSoak.end, t) : null,
    p30: sum(r30, 'p'), n30: sum(r30, 'n'), soil: sNow ? (sNow.shi + sNow.slo) / 2 : null, soilWas: sWeek ? (sWeek.shi + sWeek.slo) / 2 : null, soilDate: sNow && sNow.date, through: rows.at(-1) && rows.at(-1).date };
}
async function loadForecast(list) {
  const need = list.filter(s => !fc.has(s.id) || Date.now() - fc.get(s.id).t > 30 * 6e4); if (!need.length) return;
  for (let i = 0; i < need.length; i += 40) { const part = need.slice(i, i + 40);
    const u = `${METEO}?latitude=${part.map(s => s.lat.toFixed(4)).join(',')}&longitude=${part.map(s => s.lon.toFixed(4)).join(',')}&daily=precipitation_sum,precipitation_probability_max,temperature_2m_min,temperature_2m_max,wind_speed_10m_max&hourly=precipitation,precipitation_probability&forecast_hours=24&forecast_days=10&timezone=auto&precipitation_unit=inch&temperature_unit=fahrenheit&wind_speed_unit=mph`;
    let d = await getJ(u); if (!Array.isArray(d)) d = [d];
    part.forEach((s, k) => { const x = d[k] && d[k].daily; if (x) fc.set(s.id, { t: Date.now(), elev: d[k].elevation, days: x.time.map((date, j) => ({ date, p: x.precipitation_sum[j], pr: x.precipitation_probability_max[j], lo: x.temperature_2m_min[j], hi: x.temperature_2m_max[j], w: x.wind_speed_10m_max ? x.wind_speed_10m_max[j] : null })) }); if (x) restOfToday(fc.get(s.id).days[0], d[k].hourly); }); }
}
// Today's daily forecast total includes hours that are already over (rain that fell this morning would read as "rain today").
// Keep only the hours still ahead: the hourly series starts at the current hour.
function restOfToday(d0, h) {
  if (!d0 || !h || !h.time) return;
  const idx = h.time.map((t, i) => t.slice(0, 10) === d0.date ? i : -1).filter(i => i >= 0); if (!idx.length) return;
  d0.pDay = d0.p; d0.rest = true;
  d0.p = idx.reduce((a, i) => a + (h.precipitation[i] || 0), 0);
  d0.pr = Math.max(...idx.map(i => h.precipitation_probability[i] ?? 0));
}
/* 1 km radar at every spot: past 24 h (live file) and 7 days (live 3-day + archive), one decode pass per file for all spots */
async function loadRadar(list, onProg) {
  const inGrid = list.filter(s => s.lat > 20.5 && s.lat < 54.9 && s.lon > -129.9 && s.lon < -60.1); if (!inGrid.length) return {};
  const meta = await getJSON(liveUrl(72) + '.json'), end = new Date(meta.meta.end_valid), key = inGrid.map(s => s.id + s.lat + s.lon).join('|') + end.toISOString();
  const cached = store.get('rain.boardRadar'); if (cached && cached.key === key) return Object.assign(cached.v, { _end: end });
  const wins = inGrid.map(s => { const r = Math.round((GRID.lat0 - s.lat) / GRID.d), c = Math.round((s.lon - GRID.lon0) / GRID.d); return { r0: r - 1, r1: r + 1, c0: c - 1, c1: c + 1 }; });
  const files = [{ url: liveUrl(24) + '.png', to: ['d1'] }, { url: liveUrl(72) + '.png', to: ['d7'] }].concat(blocksBack(new Date(end - 72 * HOUR), 96).map(b => ({ url: archUrl(b.h, b.end), to: ['d7'] })));
  const acc = { d1: inGrid.map(() => 0), d7: inGrid.map(() => 0) }, prog = files.map(() => 0);
  let failed = 0; // a file that can't be read blanks only the totals that need it
  await Promise.all(files.map(async (f, i) => { try { const bytes = await fetchBytes(f.url, (g, t) => { prog[i] = g / t; onProg(prog.reduce((a, b) => a + b, 0) / files.length); });
    const outs = await readWindows(bytes, wins); outs.forEach((o, k) => { const v = LUT[o[4]]; f.to.forEach(t => { acc[t][k] = Number.isNaN(acc[t][k]) || Number.isNaN(v) ? NaN : acc[t][k] + v; }); }); } catch (e) { failed++; f.to.forEach(t => acc[t].fill(NaN)); } }));
  if (failed === files.length) throw new Error('radar not reachable');
  const v = {}; inGrid.forEach((s, k) => { v[s.id] = { d1: acc.d1[k] / 25.4, d7: acc.d7[k] / 25.4 }; });
  if (!failed) store.set('rain.boardRadar', { key, v }); return Object.assign(v, { _end: end });
}
function flagsFor(sm, f) {
  const out = [];
  if (sm.lastSoak && sm.soakAgo <= set.dry) out.push(['good', `Soaked ${fIn(sm.lastSoak.total)}, ended ${ago(sm.soakAgo)}`]);
  else if (sm.lastSoak) out.push(['warn', `No soaking (${fIn(set.soak)}+) for ${sm.soakAgo} days`]);
  else if (sm.through) out.push(['warn', `No soaking (${fIn(set.soak)}+) in 90 days`]);
  if (sm.soil != null && sm.soil < set.soil) out.push(['cold', `Soil ${fT(sm.soil)}, below your ${fT(set.soil)} line`]);
  if (f) { const nx = f.days.slice(0, 4);
    const fr = nx.find(d => d.lo != null && d.lo <= 32); if (fr) out.push(['cold', `Frost ${fr.date === today() ? 'tonight' : dWeek(fr.date)}: low ${fT(fr.lo)}`]);
    const rn = nx.find(d => (d.pr || 0) >= 60 && (d.p || 0) >= 0.25); if (rn) out.push(['', `Rain ${rn.date === today() ? 'today' : dWeek(rn.date)}: ${fIn(rn.p)} (${rn.pr}%)`]); }
  return out;
}
const flagHtml = fl => fl.length ? `<div class="flags">${fl.map(([c, t]) => `<span class="flag ${c}">${esc(t)}</span>`).join('')}</div>` : '';

/* ---------- conditions: dry / about normal / wet for this time of year ---------- */
// Two measured things only: the last 30 days of rain against IEM's climate normal, and NASA soil moisture as a percentile of normal for the
// month. "Dry" needs every available measure to be low and "wet" every one to be high; anything mixed or in between is "about normal".
// It describes how wet the ground has been. It is not a forecast and does not say which spot or which day to go. (A day-by-day fruiting
// outlook was tested in December 2026 and not supported, so it was removed; the retired model is in scripts/rain-pockets-model/.)
const helpBtn = (k, l) => `<button type="button" class="mv-i" data-help="${k}" aria-label="${l}" aria-expanded="false" aria-controls="mv-pop">i</button>`;
const ordinal = n => n + ((n % 100 >= 11 && n % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th');
const CND = { dry: ['c0', 'Dry', 'Dry for this time of year'], normal: ['c1', 'About normal', 'About normal for this time of year'], wet: ['c2', 'Wet', 'Wet for this time of year'] };
const COND_NOTE = 'In NE Ohio iNaturalist records 2018–2026, fungi made up a larger share of observations after wetter-than-normal spells. That doesn’t tell you which spot or day to go.';
const tier = (v, lo, hi) => v == null || Number.isNaN(v) ? null : v < lo ? -1 : v > hi ? 1 : 0;
async function conditionsFor(sp, sm) {
  const soil = await (RP.soil ? RP.soil.at(sp.lat, sp.lon) : Promise.resolve(null)).catch(() => null);
  const ratio = sm && sm.n30 > 0.2 ? sm.p30 / sm.n30 : null, pct = soil && soil.pct != null ? soil.pct : null;
  const t = [tier(ratio, 0.8, 1.2), tier(pct, 33, 67)].filter(x => x != null); if (!t.length) return null;
  const lo = t.every(x => x < 0), hi = t.every(x => x > 0);
  return { k: lo ? 'dry' : hi ? 'wet' : 'normal', ratio, p30: sm ? sm.p30 : null, n30: sm ? sm.n30 : null, pct };
}
function conditionsCard(c) {
  const head = `<div class="olh"><b>Conditions for this time of year</b>${helpBtn('cond', 'How the conditions card works')}</div>`;
  if (!c) return `<div class="olk">${head}<p class="hs">There isn’t enough rain or soil data here to say.</p></div>`;
  const facts = [c.ratio != null ? `Last 30 days: ${fIn(c.p30)}, ${Math.round(100 * c.ratio)}% of normal (${fIn(c.n30)})` : 'Last 30 days: no normal available here',
    c.pct != null ? `Soil moisture: ${ordinal(c.pct)} percentile of normal for the month (NASA SPoRT-LIS)` : 'NASA soil moisture isn’t available here'];
  return `<div class="olk">${head}<p class="olhead cnd ${CND[c.k][0]}">${esc(CND[c.k][2])}</p><p class="hs" style="margin:0 0 6px">${facts.map(esc).join('<br>')}</p><p class="note" style="margin:6px 0 0">${esc(COND_NOTE)}</p></div>`;
}
// Experimental mushroom outlook (model v3, frozen 2026-12-04, tested against iNaturalist 2018-2025 in 17 US regions; real test is 2027, see
// scripts/rain-pockets-model/v3/PREREG.md). Whole-area label for the region the spot is in. It is about mushroom REPORTS, not this spot.
const OLK = { below: ['Below usual', 'fewer mushroom reports than usual', 'a smaller'], usual: ['Usual', 'about the usual number of mushroom reports', 'a typical'], above: ['Above usual', 'more mushroom reports than usual', 'a larger'] };
const outlookFor = sp => RP.outlook3 ? RP.outlook3.forSpot(sp).catch(() => ({ state: 'unavailable' })) : Promise.resolve({ state: 'outside' });
function outlookCard(o) {
  const head = `<div class="olh"><b>Mushroom outlook</b> <span class="sub2" style="display:inline">· Experimental</span>${helpBtn('olk3', 'How the mushroom outlook works')}</div>`;
  if (!o || o.state === 'outside') return `<div class="olk">${head}<p class="hs">Not available here yet. It is being tested in 17 US regions, and this spot isn’t in one.</p></div>`;
  if (o.state !== 'ok') return `<div class="olk">${head}<p class="hs">There wasn’t enough recent weather data to work this out just now. Try again later.</p></div>`;
  const t = OLK[o.label];
  return `<div class="olk">${head}<p class="olhead">${esc(t[0])}</p><p class="hs" style="margin:0 0 6px">Weather over the past few weeks in the ${esc(o.name)} area points to ${esc(t[1])} for this time of year.</p>`
    + `<p class="note" style="margin:6px 0 0">Experimental, being tested in 2027. In iNaturalist records 2018–2025 across 17 US regions, weather like this went with ${t[2]} share of fleshy-mushroom reports. It describes the whole area, not this spot, and doesn’t say which day to go.</p></div>`;
}
const conditionsCell = (c, sm) => !c ? '…' : `<span class="olt ${CND[c.k][0]}">${esc(CND[c.k][1])}</span><span class="sub2">${[c.ratio != null ? `30 d: ${Math.round(100 * c.ratio)}% of normal` : '', c.pct != null ? `soil ${ordinal(c.pct)} pct` : ''].filter(Boolean).join(' · ')}</span>`;
// iPhone app only: an earlier version scheduled "looks prime" morning reminders on the phone. They were removed (not supported by the
// review), so clear any that are still scheduled from that version. Nothing is scheduled any more.
const LN = (() => { try { const C = window.Capacitor; return C && C.isNativePlatform && C.isNativePlatform() && C.registerPlugin ? C.registerPlugin('LocalNotifications') : null; } catch (e) { return null; } })();
async function clearOldReminders() {
  if (!LN) return;
  try { const mine = ((await LN.getPending()).notifications || []).filter(n => n.id >= 7000 && n.id < 8000); if (mine.length) await LN.cancel({ notifications: mine.map(n => ({ id: n.id })) }); } catch (e) {}
}
clearOldReminders();

// a searched place gets the same plain flags as a saved spot (taken at its center), plus its last two weeks of daily rain
RP.placeBrief = async pt => {
  const sp = { id: 'place:' + pt.lat.toFixed(3) + ',' + pt.lon.toFixed(3), name: pt.name, lat: pt.lat, lon: pt.lon };
  const [rows] = await Promise.all([loadDaily(sp, addDays(today(), -91)), loadForecast([sp]).catch(() => {})]);
  if (!rows || !rows.length) return null;
  return { flags: flagHtml(flagsFor(summarise(sp, rows), fc.get(sp.id))), rows: rows.slice(-14) };
};const fcCells = f => f ? `<div class="fcrow">${f.days.slice(0, 7).map(d => `<div class="fcd ${d.pr >= 70 ? 'p3' : d.pr >= 40 ? 'p2' : d.pr >= 20 ? 'p1' : ''}" title="${esc(dShort(d.date))}: ${d.pr ?? '?'}% chance, ${fIn(d.p)}; low ${fT(d.lo)}, high ${fT(d.hi)}"><b>${esc(dWeek(d.date).slice(0, 2))}</b>${d.pr ?? '–'}%<br>${fIn(d.p, false)}</div>`).join('')}</div>` : '<span class="muted">—</span>';

/* ---------- My spots board ---------- */
let boardRun = 0;
async function renderBoard() {
  const run = ++boardRun, v = $('#spotsView');
  const groups = [...new Set(spots.map(s => s.group).filter(Boolean))].sort();
  v.innerHTML = `<section class="card">
    <div class="sbar"><h2 style="margin:0">My spots</h2><span class="grow"></span>
      <span class="ac grow" style="max-width:340px"><input type="search" id="addQ" placeholder="Add a spot: search a park, town or trail" aria-label="Add a spot: search a park, town, trail or coordinates" autocomplete="off" enterkeyhint="search" aria-controls="addList" aria-expanded="false"><ul class="aclist hidden" id="addList" role="listbox"></ul></span>
      <a href="#map" class="muted" style="font-size:13px">or pick one on the map</a></div>
    ${spots.length ? `<div class="sbar">
      <label class="inline">Sort <select id="sortSel">${[['name', 'Name'], ['d7', 'Most rain, 7 days'], ['soak', 'Most recent soaking'], ['soil', 'Warmest soil'], ['fc', 'Most rain coming']].map(([k, l]) => `<option value="${k}"${k === sortKey ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      ${groups.length ? `<label class="inline">Group <select id="grpSel"><option value="">All</option>${groups.map(g => `<option${g === group ? ' selected' : ''}>${esc(g)}</option>`).join('')}</select></label>` : ''}
      <span class="grow"></span><span class="hint" id="boardMsg" style="margin:0"></span><button type="button" id="refreshBtn">Refresh</button></div>
    <div id="mineSug"></div>
    <div class="tablewrap"><table class="stack board"><thead><tr><th>Spot</th><th>Conditions<button type="button" class="mv-i" data-help="cond" aria-label="How the conditions card works" aria-expanded="false" aria-controls="mv-pop">i</button></th><th class="num">Past 24 h<button type="button" class="mv-i" data-help="radar1" aria-label="About the radar columns" aria-expanded="false" aria-controls="mv-pop">i</button></th><th class="num">Past 7 days</th><th>Last rain</th><th>Last soaking<button type="button" class="mv-i" data-help="soaking" aria-label="What is a soaking?" aria-expanded="false" aria-controls="mv-pop">i</button></th><th class="num">30 days</th><th class="num">Soil<button type="button" class="mv-i" data-help="soil" aria-label="About soil temperature" aria-expanded="false" aria-controls="mv-pop">i</button></th><th>Next 7 days<button type="button" class="mv-i" data-help="fc" aria-label="About the forecast" aria-expanded="false" aria-controls="mv-pop">i</button></th></tr></thead><tbody id="boardBody"></tbody></table></div>
    <p class="note">Past 24 h and 7 days: 1 km radar at each spot. Last rain, soaking, 30 days and soil: IEM’s daily analysis on a ~14 km grid, so spots a few km apart can show the same values. Forecast: Open-Meteo.</p>`
    : `<div class="empty-state"><h3>No spots saved yet</h3><p>Save the places you hunt to see, side by side, how much rain each got, when each last had a real soaking, how cold the soil is and what rain is coming. Search above, tap a place on the map and choose “Save as one of my spots”, or save a pocket from the map’s results.</p><button type="button" class="primary" id="exampleSpots">Add two example spots</button></div>`}
    <details class="settings"><summary>Settings, export and import</summary>
      <div class="sg">
        <label><span>A soaking is one storm of at least<button type="button" class="mv-i" data-help="soaking" aria-label="What is a soaking?" aria-expanded="false" aria-controls="mv-pop">i</button></span><select id="setSoak">${[0.25, 0.5, 0.75, 1, 1.5].map(x => `<option value="${x}"${x === set.soak ? ' selected' : ''}>${fIn(x)}</option>`).join('')}</select></label>
        <label><span>Flag a dry spell after</span><select id="setDry">${[7, 10, 14, 21, 30].map(x => `<option value="${x}"${x === set.dry ? ' selected' : ''}>${x} days without a soaking</option>`).join('')}</select></label>
        <label><span>Flag soil colder than</span><select id="setSoil">${[35, 40, 45, 50, 55].map(x => `<option value="${x}"${x === set.soil ? ' selected' : ''}>${fT(x)}</option>`).join('')}</select></label>
        <label><span>Your iNaturalist username<button type="button" class="mv-i" data-help="inat" aria-label="Why the username?" aria-expanded="false" aria-controls="mv-pop">i</button></span><input type="text" id="setInat" value="${esc(set.inat)}" placeholder="optional" autocapitalize="off" autocorrect="off" spellcheck="false"><span class="hs" id="inatMsg" aria-live="polite"></span></label>
      </div>
      <div class="row" style="margin-top:12px"><button type="button" id="expBtn">Export spots (file)</button><label class="inline" style="cursor:pointer"><span class="mini" style="border:1px solid var(--line);border-radius:5px;padding:7px 12px;background:var(--surface-2)">Import spots…</span><input type="file" id="impFile" accept=".json,application/json" style="display:none"></label><span class="hint" id="impMsg" style="margin:0"></span></div>
      <p class="hint">Spots are kept only in this browser. Export makes a file you can open on another phone or computer with Import; nothing is sent to MycoView.</p>
    </details></section>`;
  wireAdd(); wireSettings();
  if ($('#exampleSpots')) $('#exampleSpots').onclick = () => { spots.push({ id: uid(), name: 'Cuyahoga Valley NP (example)', group: 'Examples', lat: 41.2808, lon: -81.5678, added: today() }, { id: uid(), name: 'Sand Run Metro Park (example)', group: 'Examples', lat: 41.12784, lon: -81.54008, added: today() }); saveSpots(); renderBoard(); };
  if (!spots.length) return;
  $('#sortSel').onchange = e => { sortKey = e.target.value; store.set('rain.spotSort', sortKey); drawRows(); };
  if ($('#grpSel')) $('#grpSel').onchange = e => { group = e.target.value; drawRows(); };
  $('#refreshBtn').onclick = () => { daily.clear(); fc.clear(); radar = null; store.set('rain.boardRadar', null); renderBoard(); };
  const list = spots.slice(), sums = new Map(), raws = new Map(), conds = new Map();
  const drawRows = () => {
    const rows = list.filter(s => !group || s.group === group).map(s => ({ s, sm: sums.get(s.id), f: fc.get(s.id), r: radar && radar[s.id] }));
    const key = { name: x => x.s.name.toLowerCase(), d7: x => -(x.r && x.r.d7 >= 0 ? x.r.d7 : -1), soak: x => x.sm && x.sm.soakAgo != null ? x.sm.soakAgo : 1e9, soil: x => -(x.sm && x.sm.soil != null ? x.sm.soil : -99), fc: x => -(x.f ? x.f.days.slice(0, 7).reduce((a, d) => a + (d.p || 0), 0) : -1) }[sortKey];
    rows.sort((a, b) => { const ka = key(a), kb = key(b); return ka < kb ? -1 : ka > kb ? 1 : 0; });
    $('#boardBody').onclick = e => { if (e.target.closest('a, button, input, select, summary, label, .mv-i')) return; const a = e.target.closest('tr') && e.target.closest('tr').querySelector('.nm a'); if (a) location.hash = a.getAttribute('href'); };
    $('#boardBody').innerHTML = rows.map(({ s, sm, f, r }) => `<tr>
      <td data-l="Spot" class="nm"><a href="#spot-${esc(s.id)}">${esc(s.name)}</a>${s.group ? `<span class="sub2 grp">${esc(s.group)}</span>` : ''}${mineLine(s)}${NEX ? ` ${qBadge(radarQuality(s, f ? f.elev : null))}` : ''}${sm ? flagHtml(flagsFor(sm, f)) : ''}</td>
      <td data-l="Conditions">${conditionsCell(conds.get(s.id))}</td>
      <td class="num" data-l="Past 24 h"><span class="big">${r ? fIn(r.d1) : radar === null ? '…' : '—'}</span></td>
      <td class="num" data-l="Past 7 days"><span class="big">${r ? fIn(r.d7) : radar === null ? '…' : '—'}</span></td>
      <td data-l="Last rain">${sm ? sm.lastRain ? `<span class="big">${fIn(sm.lastRain.total)}</span><span class="sub2">${sm.lastRain.days > 1 ? sm.lastRain.days + '-day storm, ' : ''}ended ${ago(sm.rainAgo)}${sm.lastRain.cold > sm.lastRain.total / 2 ? ' · probably snow' : ''}</span>` : '<span class="muted">none in 90 days</span>' : '…'}</td>
      <td data-l="Last soaking">${sm ? sm.lastSoak ? `<span class="big">${fIn(sm.lastSoak.total)}</span><span class="sub2">${dShort(sm.lastSoak.end)}, ${ago(sm.soakAgo)}</span>` : '<span class="muted">none in 90 days</span>' : '…'}</td>
      <td class="num" data-l="30 days">${sm ? `<span class="big">${fIn(sm.p30)}</span><span class="sub2">${sm.n30 > 0.2 ? Math.round(100 * sm.p30 / sm.n30) + '% of normal' : ''}</span>` : '…'}</td>
      <td class="num" data-l="Soil">${sm ? `<span class="big">${fT(sm.soil)}</span><span class="sub2">${sm.soil != null && sm.soilWas != null ? (sm.soil - sm.soilWas > 1.5 ? 'warming' : sm.soil - sm.soilWas < -1.5 ? 'cooling' : 'steady') + ' this week' : ''}</span>` : '…'}</td>
      <td data-l="Next 7 days">${f ? fcCells(f) : fcFail ? '<span class="muted">forecast unavailable</span>' : '…'}</td></tr>`).join('');
  };
  let fcFail = false; drawRows();
  const msg = t => { if (run === boardRun && $('#boardMsg')) $('#boardMsg').textContent = t; };
  msg('Loading rain history…');
  const from = addDays(today(), -91);
  await Promise.all([
    ...list.map(s => loadDaily(s, from).then(d => { if (run !== boardRun) return; const r = withGauge(s, d); raws.set(s.id, r); sums.set(s.id, summarise(s, r)); drawRows(); }).catch(() => {})),
    radarSites().then(() => run === boardRun && drawRows()).catch(() => {}),
    loadForecast(list).then(() => run === boardRun && drawRows()).catch(() => { fcFail = true; if (run === boardRun) drawRows(); }),
    (radar ? Promise.resolve(radar) : loadRadar(list, f => msg(`Reading 1 km radar… ${Math.round(f * 100)}%`))).then(v => { radar = v; if (run === boardRun) drawRows(); }).catch(() => { radar = {}; if (run === boardRun) drawRows(); }),
  ]);
  if (run !== boardRun) return;
  $('#mineSug').innerHTML = sugHtml();
  const offM = MINE.on(() => { if (run !== boardRun) { offM(); return; } drawRows(); $('#mineSug').innerHTML = sugHtml(); });
  if (MINE.state().connected) { if (!MINE.state().have) MINE.load().catch(() => {}); else MINE.refreshIfStale(); }
  await Promise.all(list.map(s => conditionsFor(s, sums.get(s.id)).then(c => conds.set(s.id, c)).catch(() => {}))); if (run !== boardRun) return; drawRows();
  const th = sums.size ? [...sums.values()][0].through : null;
  msg(`Radar to ${radar && radar._end ? RP.niceDate(radar._end, true) : '—'} · daily history to ${th ? (th === today() ? 'today so far' : dShort(th)) : '—'}`);
}
function wireAdd() {
  const input = $('#addQ'), list = $('#addList'); if (!input) return;
  // search near your existing spots (or the map view) so local parks come first
  const near = () => spots.length ? L.latLng(spots.reduce((a, s) => a + s.lat, 0) / spots.length, spots.reduce((a, s) => a + s.lon, 0) / spots.length) : RP.map.getCenter();
  RP.attachSearch(input, list, it => { input.value = ''; if (it.spot) { location.hash = '#spot-' + it.spot.id; return; } openSave({ lat: it.lat, lon: it.lon, name: it.src === 'coords' ? '' : it.name.split(',')[0] }); }, near);
}
function wireSettings() {
  const upd = () => { set = { soak: +$('#setSoak').value, dry: +$('#setDry').value, soil: +$('#setSoil').value, inat: $('#setInat').value.trim().replace(/^@/, '') }; store.set('rain.spotSettings', set); };
  ['#setSoak', '#setDry', '#setSoil'].forEach(id => $(id).addEventListener('change', () => { upd(); renderBoard(); }));
  $('#setInat').addEventListener('change', async () => { upd(); const q = $('#setInat').value.trim(); if (!q) { MINE.disconnect(); return; } const u = await MINE.connect(q).catch(() => undefined); const m = $('#inatMsg'); if (m) m.textContent = u ? `Connected as ${u.login}` : u === null ? `No iNaturalist user called “${q}”` : 'iNaturalist isn’t reachable right now'; if (u) { $('#setInat').value = u.login; upd(); } });
  $('#expBtn').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ kind: 'mycoview-rain-spots', version: 1, exported: new Date().toISOString(), spots, settings: set }, null, 1)], { type: 'application/json' }));
    a.download = `mycoview-spots-${today()}.json`; document.body.appendChild(a); a.click(); a.remove(); };
  $('#impFile').onchange = async e => { const f = e.target.files[0]; if (!f) return;
    try { const d = JSON.parse(await f.text()); const inc = (d.spots || []).filter(s => s && typeof s.name === 'string' && Number.isFinite(+s.lat) && Number.isFinite(+s.lon));
      let n = 0; inc.forEach(s => { if (!spots.some(x => Math.abs(x.lat - s.lat) < 1e-4 && Math.abs(x.lon - s.lon) < 1e-4)) { const gauge = {}; if (s.gauge && typeof s.gauge === 'object') Object.entries(s.gauge).forEach(([d, v]) => { if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(+v) && +v >= 0 && +v < 40) gauge[d] = +v; });
        spots.push({ id: uid(), name: String(s.name).slice(0, 60), group: String(s.group || '').slice(0, 40), lat: +(+s.lat).toFixed(5), lon: +(+s.lon).toFixed(5), added: s.added || today(), gauge }); n++; } });
      saveSpots(); radar = null; $('#impMsg').textContent = `Added ${n} spot${n === 1 ? '' : 's'} (${inc.length - n} already here).`; setTimeout(renderBoard, 900);
    } catch (err) { $('#impMsg').textContent = 'That file isn’t a MycoView spots export.'; } };
}

/* ---------- your own rain gauge readings (per spot, kept with the spot in this browser) ---------- */
// A reading replaces the estimate for that calendar day everywhere on the spot page and the board.
const withGauge = (sp, rows) => { const g = sp.gauge || {}; if (!Object.keys(g).length) return rows; return rows.map(r => g[r.date] != null ? { ...r, p: g[r.date], g: true, est: r.p } : r); };
const gdlg = document.createElement('dialog'); gdlg.className = 'rpd'; backdropClose(gdlg);
gdlg.innerHTML = `<form method="dialog" id="gForm"><h2>Got a different amount?</h2>
  <p class="hint" style="margin:0">Enter what your own rain gauge caught on a day at this spot. It replaces the estimate for that day in this spot’s calendar, totals, charts, flags and the My spots table. Kept in this browser and in your spots export.</p>
  <label>Day <input type="date" id="gDate" required></label>
  <p class="hint" id="gEst" style="margin:0"></p>
  <label><span id="gLab">Your gauge read (inches)</span><input type="number" id="gVal" step="0.01" min="0" max="40" inputmode="decimal"></label>
  <div class="row"><button type="button" id="gDel">Remove my reading</button><span style="flex:1"></span><button type="button" id="gCancel">Cancel</button><button class="primary" type="submit">Save</button></div></form>`;
document.body.appendChild(gdlg);
let gCtx = null;
function openGauge(sp, rows, date) {
  gCtx = { sp, rows }; const d = date || addDays(today(), -1); $('#gDate').max = addDays(today(), -1); $('#gDate').min = '2019-01-01'; $('#gDate').value = d;
  $('#gLab').textContent = `Your gauge read (${metric() ? 'mm' : 'inches'})`; showGaugeEst();
  try { gdlg.showModal(); } catch (e) { gdlg.setAttribute('open', ''); } $('#gVal').focus();
}
function showGaugeEst() { const d = $('#gDate').value, r = gCtx.rows.find(x => x.date === d), mine = (gCtx.sp.gauge || {})[d];
  $('#gEst').textContent = r ? `Estimate for ${dShort(d)}: ${fIn(r.est != null ? r.est : r.p)} (IEM daily analysis)${mine != null ? ` · your reading: ${fIn(mine)}` : ''}` : '';
  $('#gVal').value = mine != null ? (metric() ? (mine * 25.4).toFixed(1) : mine.toFixed(2)) : ''; $('#gDel').hidden = mine == null; }
$('#gDate').addEventListener('change', showGaugeEst);
$('#gCancel').onclick = () => gdlg.close();
$('#gDel').onclick = () => { const sp = spots.find(x => x.id === gCtx.sp.id); if (sp && sp.gauge) { delete sp.gauge[$('#gDate').value]; saveSpots(); } gdlg.close(); daily.clear(); route(); };
$('#gForm').addEventListener('submit', e => { e.preventDefault(); const v = parseFloat($('#gVal').value), d = $('#gDate').value; if (!d || !Number.isFinite(v) || v < 0) return;
  const sp = spots.find(x => x.id === gCtx.sp.id); if (!sp) return; sp.gauge = sp.gauge || {}; sp.gauge[d] = +(metric() ? v / 25.4 : v).toFixed(3); buzz('success'); saveSpots(); gdlg.close(); route(); });

/* ---------- radar coverage at a spot (the "quality" badge) ---------- */
// How high the lowest radar beam (0.5° tilt) passes over the spot: the higher, the more rain it can miss or misjudge.
let NEX = null;
async function radarSites() { if (NEX) return NEX; const c = store.get('rain.nexrad'); if (c && Date.now() - c.t < 30 * 864e5) return (NEX = c.d);
  const d = ((await getJ(`${IEM}/api/1/network/NEXRAD.json`, 2)).data || []).filter(s => s.online !== false && s.latitude).map(s => ({ id: s.id, name: s.name, st: s.state, lat: s.latitude, lon: s.longitude, el: s.elevation || 0 }));
  store.set('rain.nexrad', { t: Date.now(), d }); return (NEX = d); }
function radarQuality(sp, elevM) {
  if (!NEX || !NEX.length) return null; const cos = Math.cos(sp.lat * Math.PI / 180);
  let best = null; NEX.forEach(s => { const d = Math.hypot((sp.lat - s.lat) * 111.32, (sp.lon - s.lon) * 111.32 * cos); if (!best || d < best.d) best = { d, s }; });
  const d = best.d, beam = d * Math.sin(0.5 * Math.PI / 180) + d * d / (2 * 8494) + (best.s.el + 20) / 1000 - (elevM != null ? elevM : best.s.el) / 1000;
  const h = Math.max(0, beam), grade = h <= 1 ? 'Excellent' : h <= 2 ? 'Good' : h <= 3 ? 'Fair' : 'Poor';
  return { grade, d, h, site: best.s };
}
const qBadge = q => q ? `<span class="qb q${q.grade}" title="Lowest radar beam about ${q.h.toFixed(1)} km above the ground here; nearest radar ${esc(q.site.name)}, ${esc(q.site.st || '')} (${Math.round(q.d)} km)">Radar: ${q.grade}</span>` : '';

/* ---------- rain, snow or sleet ---------- */
// By air temperature in the hour it fell (spot page storms) or by the day's high (calendar and charts). An estimate: no free source reports precipitation type at a spot.
const dayType = r => r.hi != null && r.hi <= 34 ? 'snow' : 'rain';
const SNOWC = '#a78bfa';

/* ---------- spot page ---------- */
let spotRun = 0, calMonth = null, cumYear = 'past', heroMap = null, barMode = store.get('rain.barMode') || 'months', spotTab = store.get('rain.spotTab') || 'rain';
async function renderSpot(sp) {
  const run = ++spotRun, v = $('#spotView'), ll = `${sp.lat.toFixed(5)}, ${sp.lon.toFixed(5)}`;
  calMonth = today().slice(0, 7);
  const help = (k, l) => `<button type="button" class="mv-i" data-help="${k}" aria-label="${l}" aria-expanded="false" aria-controls="mv-pop">i</button>`;
  v.innerHTML = `<section class="card">
    <a href="#spots" class="spback">← My spots</a>
    <div class="shead"><div class="stitle"><h2>${esc(sp.name)}</h2>${sp.group ? `<span class="tag">${esc(sp.group)}</span>` : ''}<span id="qBadge"></span></div>
      <details class="more"><summary aria-label="More options for this spot">⋯</summary><div class="menu"><button type="button" id="spMap">Rain map around here</button><a href="/investigate/plan-a-visit/?lat=${sp.lat}&lng=${sp.lon}&label=${encodeURIComponent(sp.name)}" target="_blank" rel="noopener">Plan a Visit</a><a href="https://www.inaturalist.org/observations?lat=${sp.lat}&lng=${sp.lon}&radius=1&taxon_id=${FUNGI}" target="_blank" rel="noopener">Fungi found here (iNaturalist)</a><hr><button type="button" class="cp" data-v="${ll}">Copy coordinates</button><button type="button" id="spGauge">Enter my gauge reading</button><button type="button" id="spEdit">Rename or regroup</button><button type="button" id="spDel">Delete spot</button></div></details></div>
    <div class="hero" id="spHero" role="button" tabindex="0" aria-label="Open the rain map around ${esc(sp.name)}"><div class="hmap" id="heroMap"></div><div class="nowchips" id="nowChips"></div><span class="hcoord">${ll}</span></div>
    <div id="spFlags"></div><div id="spCond"></div><div id="spOutlook"></div><div id="spMine"></div></section>
  <nav class="stabs" role="tablist" aria-label="Spot details">${[['rain', 'Rain', '<path d="M12 3c3 4 6 7.5 6 11a6 6 0 0 1-12 0c0-3.5 3-7 6-11z"/>'], ['weather', 'Weather', '<path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0z"/>'], ['soil', 'Soil', '<path d="M3 10h18M3 15h18M3 20h18M8 10V4M16 10V6"/>'], ['insights', 'Insights', '<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>']].map(([k, l, ic]) => `<button type="button" role="tab" data-t="${k}" aria-selected="${k === spotTab}" aria-controls="tab-${k}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ic}</svg>${l}</button>`).join('')}</nav>

  <div class="tabp" id="tab-rain" role="tabpanel">
    <div class="pair">
      <div class="scard"><h3>Last rain${help('split', 'About rain, snow and sleet')}</h3><div id="cLast"><p class="hs">Loading…</p></div></div>
      <div class="scard"><h3>Next rain${help('fc', 'About the forecast')}</h3><div id="cNext"><p class="hs">Loading…</p></div></div>
      <div class="scard"><h3>Last soaking${help('soaking', 'What is a soaking?')}</h3><div id="cSoak"><p class="hs">Loading…</p></div></div>
      <div class="scard"><h3>This month</h3><div id="cMonth"><p class="hs">Loading…</p></div></div>
    </div>
    <div class="g2"><section class="card"><div class="calhead"><button type="button" id="calPrev" aria-label="Previous month">‹</button><div style="text-align:center"><b id="calTitle"></b><div class="hint" id="calSum" style="margin:0"></div></div><button type="button" id="calNext" aria-label="Next month">›</button></div><div class="cal" id="cal"></div>
      <div class="keyrow"><span><i style="background:var(--rain)"></i>rain that day</span><span><i style="background:repeating-linear-gradient(135deg,var(--surface-2) 0 3px,${SNOWC} 3px 5px)"></i>high ≤ ${fT(34)}: probably snow or sleet</span><span><i style="border:1px dashed var(--muted)"></i>forecast, with % chance</span><span><i style="background:var(--surface-2);border-bottom:3px solid #34d399"></i>your gauge reading</span><span><i style="background:#c2410c;border-radius:50%;width:10px"></i>your find here</span></div>
      <div class="calfoot"><span class="hint" style="margin:0">Tap a past day to enter your own reading.</span><a href="#" id="gLink">Got a different amount? ›</a></div></section>
      <section class="card"><h2>Recent totals${help('totals', 'About recent totals')}</h2><div id="totals"><p class="note">Loading…</p></div></section></div>
    <section class="card" style="margin-top:14px"><div class="charthead"><h2>Rain over time${help('bars', 'About this chart')}</h2><div class="seg3" id="barSeg" role="group" aria-label="Group by">${[['days', 'Days'], ['months', 'Months'], ['years', 'Years']].map(([k, l]) => `<button type="button" data-m="${k}" aria-pressed="${k === barMode}">${l}</button>`).join('')}</div></div>
      <p class="hint" id="barNote" style="margin:0 0 6px"></p><div class="chart" id="barChart" style="height:230px"></div><div class="keyrow"><span><i style="background:var(--rain)"></i>rain</span><span><i style="background:${SNOWC}"></i>snow or sleet (melted)</span><span><i style="background:var(--muted);height:3px"></i>normal</span></div></section>
    <section class="card" style="margin-top:14px"><h2>This year against normal</h2><div class="ytabs" id="ytabs"></div><p class="finding" id="cumHead" style="margin:4px 0"></p><div class="chart" id="cumChart"></div><div class="keyrow"><span><i style="background:var(--rain)"></i>rain and melted snow</span><span><i style="background:var(--muted);height:2px"></i>normal</span></div></section>
  </div>

  <div class="tabp" id="tab-weather" role="tabpanel">
    <div class="pair"><div class="scard"><h3>Right now</h3><div id="wNow"><p class="hs">Loading…</p></div></div><div class="scard"><h3>Today</h3><div id="wToday"><p class="hs">Loading…</p></div></div></div>
    <section class="card" style="margin-top:14px"><h2>Next 10 days${help('fc', 'About the forecast')}</h2><div id="wFc"><p class="note">Loading…</p></div></section>
    <section class="card" style="margin-top:14px"><h2>Highs and lows, last 30 days</h2><div class="chart" id="wChart" style="height:220px"></div><div class="keyrow"><span><i style="background:#f59e0b;height:2px"></i>daily high</span><span><i style="background:#60a5fa;height:2px"></i>daily low</span><span><i style="background:var(--muted);height:2px"></i>freezing</span></div><p class="note">IEM daily analysis (~14 km grid).</p></section>
  </div>

  <div class="tabp" id="tab-soil" role="tabpanel">
    <div class="pair"><div class="scard"><h3>4 inches down${help('soil', 'About soil temperature')}</h3><div id="sDeep"><p class="hs">Loading…</p></div></div><div class="scard"><h3>Top 2–3 inches${help('ground', 'About the top soil layer')}</h3><div id="sTop"><p class="hs">Loading…</p></div></div></div>
    <section class="card" style="margin-top:14px"><h2>Soil temperature 4 in down, last 90 days</h2><div class="chart" id="sChart" style="height:220px"></div><div class="keyrow"><span><i style="background:#f59e0b;height:2px"></i>daily average</span><span><i style="background:#60a5fa;height:2px;border-top:2px dashed #60a5fa;background:none"></i>your ${fT(set.soil)} line</span></div><p class="note">IEM daily analysis (~14 km grid). Change the line under My spots → Settings.</p></section>
    <section class="card" style="margin-top:14px"><h2>Soil moisture, last 3 months</h2><div class="chart" id="mChart" style="height:200px"></div><p class="note">Modelled moisture 3–9 cm down from Open-Meteo, shown from the driest (0%) to the wettest (100%) it has been in these 3 months. It shows wetting and drying, not a measured value.</p></section>
  </div>

  <div class="tabp" id="tab-insights" role="tabpanel">
    <section class="card"><h2>At a glance</h2><div id="iFacts"><p class="note">Loading…</p></div></section>
    <section class="card" style="margin-top:14px"><h2>Radar coverage here${help('quality', 'About radar coverage')}</h2><div id="iRadar"><p class="note">Loading…</p></div></section>
    <section class="card" style="margin-top:14px"><h2>Your finds here and the rain before them${help('finds', 'About finds')}</h2><div id="finds"></div></section>
  </div>`;
  const showTab = k => { spotTab = k; store.set('rain.spotTab', k); v.querySelectorAll('.stabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.t === k))); v.querySelectorAll('.tabp').forEach(p => p.hidden = p.id !== 'tab-' + k); window.dispatchEvent(new Event('resize')); };
  v.querySelector('.stabs').onclick = e => { const b = e.target.closest('button[data-t]'); if (b) showTab(b.dataset.t); };
  showTab(spotTab);
  const goMap = () => RP.showMapAt(sp.lat, sp.lon, sp.name);
  $('#spMap').onclick = goMap; $('#spHero').onclick = e => { if (e.target.closest && e.target.closest('.leaflet-control')) return; goMap(); }; $('#spHero').onkeydown = e => { if (e.key === 'Enter') goMap(); };
  $('#spEdit').onclick = () => openSave(sp);
  $('#spDel').onclick = () => { if ($('#spDel').dataset.armed) { spots = spots.filter(x => x.id !== sp.id); saveSpots(); buzz('warning'); location.hash = '#spots'; } else { $('#spDel').dataset.armed = '1'; $('#spDel').textContent = 'Tap again to delete'; } };
  try { if (heroMap) heroMap.remove(); heroMap = L.map('heroMap', { zoomControl: true, attributionControl: true, dragging: !L.Browser.mobile, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: true, minZoom: 10 }).setView([sp.lat, sp.lon], store.get('rain.heroBase') === 'aerial' ? 15 : 14);
    heroMap.attributionControl.setPrefix(false); heroMap.zoomControl.setPosition('topright');
    let hb = null, hm = store.get('rain.heroBase') === 'aerial' ? 'aerial' : 'topo'; const hmap = heroMap;
    const setBase = () => { if (hb) hmap.removeLayer(hb); hb = hm === 'topo' ? topoLayer(sp.lat, sp.lon) : L.layerGroup(); if (hm === 'aerial') { const us = inUS(sp.lat, sp.lon), r = L.Browser.retina ? 1 : 0;
        hb = L.layerGroup([L.tileLayer(us ? 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}' : 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18, maxNativeZoom: (us ? 16 : 17) - r, detectRetina: true, attribution: us ? 'Imagery: USGS' : 'Imagery © Esri, Maxar' }),
          L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18, maxNativeZoom: 17 - r, detectRetina: true, opacity: .9 })]); }
      hb.addTo(hmap); if (hb.bringToBack) hb.bringToBack(); };
    setBase();
    const Tg = L.Control.extend({ options: { position: 'topright' }, onAdd() { const d = L.DomUtil.create('div', 'leaflet-bar hbase'); const a = L.DomUtil.create('a', '', d); a.href = '#'; a.role = 'button';
      const lab = () => { a.textContent = hm === 'topo' ? 'Photo' : 'Map'; a.title = hm === 'topo' ? 'Show aerial photo' : 'Show topographic map (trails, roads, water)'; a.setAttribute('aria-label', a.title); }; lab();
      L.DomEvent.disableClickPropagation(d); L.DomEvent.on(a, 'click', e => { L.DomEvent.preventDefault(e); hm = hm === 'topo' ? 'aerial' : 'topo'; store.set('rain.heroBase', hm); setBase(); lab(); buzz('select'); }); return d; } });
    new Tg().addTo(hmap);
    L.circleMarker([sp.lat, sp.lon], { radius: 9, color: '#fff', weight: 3, fillColor: '#ff7a1a', fillOpacity: 1, interactive: false }).addTo(heroMap);
    setTimeout(() => heroMap && heroMap.invalidateSize(), 60); } catch (e) {}
  // data: IEM daily history (with your gauge readings), Open-Meteo forecast and hourly, NEXRAD sites
  let raw = [];
  try { raw = await loadDaily(sp, '2019-01-01'); } catch (e) { if (run === spotRun) $('#cLast').innerHTML = '<p class="hs">IEM daily data isn’t reachable right now.</p>'; }
  if (run !== spotRun) return;
  const rows = withGauge(sp, raw);
  const [f, om] = await Promise.all([loadForecast([sp]).then(() => fc.get(sp.id)).catch(() => null), loadHourly(sp).catch(() => null), radarSites().catch(() => null)]);
  if (run !== spotRun) return;
  const sm = rows.length ? summarise(sp, rows.slice(-91)) : null, q = radarQuality(sp, om ? om.elevation : f ? f.elev : null);
  $('#qBadge').innerHTML = qBadge(q);
  $('#spFlags').innerHTML = sm ? flagHtml(flagsFor(sm, f)) : '';
  conditionsFor(sp, sm).then(c => { if (run === spotRun) $('#spCond').innerHTML = conditionsCard(c); }).catch(() => {});
  outlookFor(sp).then(o => { if (run === spotRun) $('#spOutlook').innerHTML = outlookCard(o); }).catch(() => {});
  if (sm) {
    $('#cSoak').innerHTML = sm.lastSoak ? `<div class="hv">${fIn(sm.lastSoak.total)}</div><p class="hs">${sm.lastSoak.days > 1 ? `${dShort(sm.lastSoak.start)}–` : ''}${dShort(sm.lastSoak.end)} · ended ${ago(sm.soakAgo)}</p>` : `<div class="hv">—</div><p class="hs">No storm of ${fIn(set.soak)} or more in 90 days.</p>`;
    stormDetail(sp, sm.lastRain, run);
  }
  monthCard(rows); drawTotals(rows); drawCal(rows, f, []); drawYears(rows); drawBars(rows);
  nowAndNext(sp, om, sm); weatherTab(rows, f, om); soilTab(rows, om, sm); insightsTab(sp, rows, sm, q);
  loadFinds(sp, rows, f, run);
  $('#calPrev').onclick = () => { const [y, m] = calMonth.split('-').map(Number); calMonth = ymd(new Date(Date.UTC(y, m - 2, 1))).slice(0, 7); drawCal(rows, f, S_finds); };
  $('#calNext').onclick = () => { const [y, m] = calMonth.split('-').map(Number); calMonth = ymd(new Date(Date.UTC(y, m, 1))).slice(0, 7); drawCal(rows, f, S_finds); };
  $('#cal').onclick = e => { const c = e.target.closest('.c[data-d]'); if (c) openGauge(sp, rows, c.dataset.d); };
  $('#gLink').onclick = e => { e.preventDefault(); openGauge(sp, rows); };
  $('#spGauge').onclick = () => { v.querySelector('details.more').open = false; openGauge(sp, rows); };
  $('#barSeg').onclick = e => { const b = e.target.closest('button[data-m]'); if (!b) return; barMode = b.dataset.m; store.set('rain.barMode', barMode); $('#barSeg').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); drawBars(rows); };
}
let S_finds = [];
const omCache = new Map();
async function loadHourly(sp) {
  const hit = omCache.get(sp.id); if (hit && Date.now() - hit.t < 20 * 6e4) return hit.d;
  const d = await getJ(`${METEO}?latitude=${sp.lat}&longitude=${sp.lon}&hourly=precipitation,precipitation_probability,temperature_2m,relative_humidity_2m,dew_point_2m,wind_speed_10m,wind_gusts_10m,soil_temperature_6cm,soil_moisture_3_to_9cm&past_days=92&forecast_days=4&timezone=auto&precipitation_unit=inch&temperature_unit=fahrenheit&wind_speed_unit=mph`, 2);
  d.T = d.hourly.time.map(t => new Date(t + ':00' + offs(d.utc_offset_seconds)).getTime()); let i0 = d.T.findIndex(t => t > Date.now()); if (i0 < 0) i0 = d.T.length - 1; d.i0 = i0; d.ic = Math.max(0, i0 - 1);
  omCache.set(sp.id, { t: Date.now(), d }); return d;
}
/* Last rain: amount from the daily totals (same as flags, board and calendar); hourly data adds timing and the rain / sleet-or-mix / snow split */
async function stormDetail(sp, storm, run) {
  const box = $('#cLast'); if (!storm) { box.innerHTML = '<div class="hv">—</div><p class="hs">No rain in the last 90 days.</p>'; return; }
  box.innerHTML = `<div class="hv">${fIn(storm.total)}</div><p class="hs">${dShort(storm.start)}${storm.days > 1 ? '–' + dShort(storm.end) : ''} · ended ${ago(dayDiff(storm.end, today()))}</p>`;
  try { const days = [], lastDay = today(); for (let d = addDays(storm.start, -1); d <= addDays(storm.end, 1) && d <= lastDay && days.length < 7; d = addDays(d, 1)) days.push(d);
    const cutoff = Date.now() - HOUR; // past hours only: today's file also holds hours that haven't happened yet
    const hrs = (await Promise.all(days.map(d => qIEM(() => getJ(`${IEM}/iemre/hourly/${d}/${sp.lat.toFixed(3)}/${sp.lon.toFixed(3)}/json`, 2)).then(x => x.data || []).catch(() => [])))).flat().filter(h => new Date(h.valid_utc) <= cutoff);
    if (run !== spotRun) return;
    const inStorm = h => { const dl = h.valid_local ? h.valid_local.slice(0, 10) : null; return !dl || (dl >= storm.start && dl <= addDays(storm.end, 1)); };
    const wet = hrs.filter(h => (h.hourly_precip_in || 0) >= 0.005 && inStorm(h)); if (!wet.length) return;
    // wet-bulb temperature (air temperature lowered for dry air, which cools falling snow and keeps it frozen): rough 1/3 rule
    let tot = 0, sn = 0, mx = 0; wet.forEach(h => { const p = h.hourly_precip_in, t = h.air_temp_f, td = h.dew_point_f; tot += p; if (t == null) return; const tw = td != null ? t - (t - td) / 3 : t; if (tw <= 31.5) sn += p; else if (tw <= 33) mx += p; });
    const k = storm.total / tot, snow = sn * k, mix = mx * k, rain = storm.total - snow - mix;
    const t = s => new Date(s).toLocaleString(undefined, { weekday: 'short', hour: 'numeric' }), s1 = wet.at(-1).valid_utc, hoursAgo = Math.max(1, Math.round((Date.now() - new Date(s1)) / HOUR));
    const parts = [[rain, 'rain', 'var(--rain)'], [mix, 'sleet or mix', '#c4b5fd'], [snow, 'snow', SNOWC]].filter(([x]) => x >= 0.01);
    const depth = snow >= 0.05 ? ` (about ${metric() ? Math.round(snow * 10 * 2.54) + ' cm' : Math.max(1, Math.round(snow * 10)) + ' in'} of snow at a typical 10:1)` : '';
    box.innerHTML = `<div class="hv">${fIn(storm.total)}</div><p class="hs">${esc(t(wet[0].valid_utc))} – ${esc(t(s1))}<br>ended ${hoursAgo < 48 ? hoursAgo + ' hours ago' : Math.round(hoursAgo / 24) + ' days ago'}</p>
      ${parts.length > 1 || (parts[0] && parts[0][1] !== 'rain') ? `<div class="split">${parts.map(([x, l, c]) => `<span><i style="background:${c}"></i>${fIn(x)} ${l}</span>`).join('')}</div><p class="hs">${depth ? 'Snow and sleet as melted water' + depth + '.' : 'Sleet or snow as melted water.'}</p>` : '<p class="hs">Fell as rain.</p>'}`;
  } catch (e) {}
}
function monthCard(rows) {
  const m = today().slice(0, 7), mr = rows.filter(r => r.date.startsWith(m)); if (!mr.length) { $('#cMonth').innerHTML = '<div class="hv">—</div><p class="hs">No days in yet.</p>'; return; }
  const tot = mr.reduce((a, r) => a + (r.p || 0), 0), n = mr.reduce((a, r) => a + (r.n || 0), 0), sn = mr.filter(r => dayType(r) === 'snow').reduce((a, r) => a + (r.p || 0), 0);
  $('#cMonth').innerHTML = `<div class="hv">${fIn(tot)}</div><p class="hs">${n > 0.2 ? `${Math.round(100 * tot / n)}% of normal so far (${fIn(n)})` : ''}${sn >= 0.01 ? `<br>${fIn(tot - sn)} rain · ${fIn(sn)} snow or sleet` : ''}</p>`;
}
function nowAndNext(sp, om, sm) {
  const box = $('#cNext');
  if (!om) { box.innerHTML = '<p class="hs">Forecast isn’t reachable right now.</p>'; return; }
  const h = om.hourly, T = om.T, i0 = om.i0, ic = om.ic, now = Date.now(), air = h.temperature_2m[ic], wind = h.wind_speed_10m[ic];
  $('#nowChips').innerHTML = [air != null ? `${fT(air)} air` : '', wind != null ? `${metric() ? Math.round(wind * 1.609) + ' km/h' : Math.round(wind) + ' mph'} wind` : '', sm && sm.soil != null ? `${fT(sm.soil)} soil (4 in)` : ''].filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('');
  let a = -1; for (let i = i0; i < T.length; i++) if ((h.precipitation[i] || 0) >= 0.01) { a = i; break; }
  if (a < 0) { box.innerHTML = `<div class="hv">None</div><p class="hs">No rain in the next ${Math.round((T.at(-1) - now) / HOUR / 24)} days.</p>`; return; }
  let b = a, tot = 0, pr = 0, gap = 0, cold = 0; for (let i = a; i < T.length; i++) { const p = h.precipitation[i] || 0; if (p >= 0.01) { b = i; gap = 0; } else if (++gap > 3) break; tot += p; if (h.temperature_2m[i] != null && h.temperature_2m[i] <= 32.5) cold += p; pr = Math.max(pr, h.precipitation_probability[i] || 0); }
  const t = ms => new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric' }), inH = Math.round((T[a] - now) / HOUR);
  box.innerHTML = `<div class="hv">${fIn(tot)}</div><p class="hs">${esc(t(T[a]))} – ${esc(t(T[b]))}<br>${inH <= 0 ? 'starting now' : inH < 48 ? `in ${inH} hours` : `in ${Math.round(inH / 24)} days`} · up to ${pr}% chance${cold / tot > 0.3 ? '<br>likely snow or sleet' : ''}</p>`;
}
function weatherTab(rows, f, om) {
  const ff = v => v == null ? '—' : fT(v), wnd = v => v == null ? '—' : metric() ? Math.round(v * 1.609) + ' km/h' : Math.round(v) + ' mph';
  if (om) { const h = om.hourly, i = om.ic;
    $('#wNow').innerHTML = `<div class="hv">${ff(h.temperature_2m[i])}</div><p class="hs">Humidity ${h.relative_humidity_2m[i] != null ? Math.round(h.relative_humidity_2m[i]) + '%' : '—'} · dew point ${ff(h.dew_point_2m[i])}<br>Wind ${wnd(h.wind_speed_10m[i])}${h.wind_gusts_10m[i] != null ? `, gusts ${wnd(h.wind_gusts_10m[i])}` : ''}</p>`;
  } else $('#wNow').innerHTML = '<p class="hs">Not reachable right now.</p>';
  if (f) { const d0 = f.days[0];
    $('#wToday').innerHTML = `<div class="hv">${ff(d0.hi)} / ${ff(d0.lo)}</div><p class="hs">high / low<br>${d0.rest ? 'Rest of today: ' : ''}${d0.pr ?? '–'}% chance of rain, ${fIn(d0.p)}</p>`;
    $('#wFc').innerHTML = `<div class="tablewrap"><table><thead><tr><th>Day</th><th class="num">High</th><th class="num">Low</th><th class="num">Rain chance</th><th class="num">Amount</th><th class="num">Wind</th></tr></thead><tbody>${f.days.map(d => `<tr><td>${d.date === today() ? 'Today' : dWeek(d.date) + ' ' + dShort(d.date)}</td><td class="num">${ff(d.hi)}</td><td class="num">${ff(d.lo)}${d.lo != null && d.lo <= 32 ? ' <span class="tag">frost</span>' : ''}</td><td class="num"><span class="prc" style="--p:${d.pr || 0}">${d.pr ?? '–'}%</span></td><td class="num">${fIn(d.p)}</td><td class="num">${wnd(d.w)}</td></tr>`).join('')}</tbody></table></div><p class="note">Open-Meteo, blending the main weather models. Less reliable after 3 days.</p>`;
  } else { $('#wToday').innerHTML = '<p class="hs">Not reachable right now.</p>'; $('#wFc').innerHTML = '<p class="note">Forecast isn’t reachable right now.</p>'; }
  const last = rows.slice(-30).filter(r => r.hi != null);
  lineChart($('#wChart'), last.map(r => r.date), [{ label: 'High', color: '#f59e0b', vals: last.map(r => r.hi) }, { label: 'Low', color: '#60a5fa', vals: last.map(r => r.lo) }], { fmt: fT, ref: { v: 32, label: 'freezing' } });
}
function soilTab(rows, om, sm) {
  $('#sDeep').innerHTML = sm && sm.soil != null ? `<div class="hv">${fT(sm.soil)}</div><p class="hs">${sm.soilDate ? dShort(sm.soilDate) : 'Yesterday'} average${sm.soilWas != null ? `<br>${sm.soil - sm.soilWas > 1.5 ? 'warming' : sm.soil - sm.soilWas < -1.5 ? 'cooling' : 'steady'} this week (${sm.soil - sm.soilWas >= 0 ? '+' : ''}${metric() ? Math.round((sm.soil - sm.soilWas) * 5 / 9) : Math.round(sm.soil - sm.soilWas)}°)` : ''}${sm.soil < set.soil ? `<br>below your ${fT(set.soil)} line` : ''}</p>` : '<p class="hs">Not available.</p>';
  const d90 = rows.slice(-90).filter(r => r.shi != null && r.slo != null);
  lineChart($('#sChart'), d90.map(r => r.date), [{ label: '4-inch soil', color: '#f59e0b', vals: d90.map(r => (r.shi + r.slo) / 2) }], { fmt: fT, ref: { v: set.soil, label: 'your line', dash: true } });
  if (!om) { $('#sTop').innerHTML = '<p class="hs">Not reachable right now.</p>'; $('#mChart').innerHTML = ''; return; }
  const h = om.hourly, stt = h.soil_temperature_6cm[om.ic], mo = [], md = [];
  for (let i = 0; i <= om.ic; i += 24) { const sl = h.soil_moisture_3_to_9cm.slice(i, i + 24).filter(x => x != null); if (sl.length) { mo.push(sl.reduce((a, b) => a + b, 0) / sl.length); md.push(ymd(new Date(om.T[i] - new Date().getTimezoneOffset() * 6e4))); } }
  const lo = Math.min(...mo), hi = Math.max(...mo), rel = mo.map(x => hi - lo > 1e-3 ? 100 * (x - lo) / (hi - lo) : 50), nowRel = rel.at(-1), wk = rel.at(-8);
  $('#sTop').innerHTML = `<div class="hv">${fT(stt)}</div><p class="hs">now (model)<br>Moisture <b>${Math.round(nowRel)}%</b> of its 3-month range${wk != null ? `, ${nowRel - wk > 5 ? 'wetter' : nowRel - wk < -5 ? 'drier' : 'about the same as'}${Math.abs(nowRel - wk) > 5 ? ' than' : ''} a week ago` : ''}</p>`;
  lineChart($('#mChart'), md, [{ label: 'Soil moisture', color: '#34d399', vals: rel }], { fmt: v => Math.round(v) + '%', min: 0, max: 100 });
}
function insightsTab(sp, rows, sm, q) {
  const facts = [], r90 = rows.slice(-90);
  if (sm && sm.lastSoak) { const after = rows.filter(r => r.date > sm.lastSoak.end).reduce((a, r) => a + (r.p || 0), 0); facts.push(['Since the last soaking', `${sm.soakAgo} day${sm.soakAgo === 1 ? '' : 's'} (ended ${dShort(sm.lastSoak.end)}), with ${fIn(after)} more rain since`]); }
  else if (sm) facts.push(['Since the last soaking', `none of ${fIn(set.soak)} or more in 90 days`]);
  const S = storms(r90), soaks = S.filter(s => s.total >= set.soak); facts.push(['Soakings in the last 90 days', `${soaks.length}${soaks.length ? ` (biggest ${fIn(Math.max(...soaks.map(s => s.total)))}, ${dShort(soaks.reduce((a, b) => b.total > a.total ? b : a).end)})` : ''}`]);
  let run = 0, best = 0; rows.slice(-60).forEach(r => { if ((r.p || 0) < 0.1) { run++; best = Math.max(best, run); } else run = 0; }); facts.push(['Longest dry run, last 60 days', `${best} days in a row under ${fIn(0.1)}`]);
  const y = today().slice(0, 4), yr = rows.filter(r => r.date.startsWith(y)); if (yr.length) { const w = yr.reduce((a, b) => (b.p || 0) > (a.p || 0) ? b : a); facts.push([`Wettest day of ${y}`, `${fIn(w.p)} on ${dShort(w.date)}`]); }
  const t30 = rows.slice(-30), p30 = t30.reduce((a, r) => a + (r.p || 0), 0), n30 = t30.reduce((a, r) => a + (r.n || 0), 0); if (n30 > 0.2) facts.push(['Last 30 days', `${fIn(p30)}, ${Math.round(100 * p30 / n30)}% of normal`]);
  if (sm && sm.soil != null) facts.push(['Soil 4 in down', `${fT(sm.soil)}, ${sm.soilWas != null ? (sm.soil - sm.soilWas > 1.5 ? 'warming' : sm.soil - sm.soilWas < -1.5 ? 'cooling' : 'steady') : ''}${sm.soil < set.soil ? `, below your ${fT(set.soil)} line` : `, above your ${fT(set.soil)} line`}`]);
  const g = Object.keys(sp.gauge || {}).length; if (g) facts.push(['Your gauge readings', `${g} day${g > 1 ? 's' : ''} entered; they replace the estimates on those days`]);
  $('#iFacts').innerHTML = `<dl class="facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl><p class="note">From IEM’s daily analysis (~14 km grid)${g ? ' and your gauge readings' : ''}, through ${rows.at(-1) && rows.at(-1).partial ? 'today so far' : 'yesterday'}.</p>`;
  $('#iRadar').innerHTML = q ? `<p class="finding" style="margin-bottom:6px">${qBadge(q)} The nearest weather radar is ${esc(q.site.name)}, ${esc(q.site.st || '')}, ${Math.round(q.d)} km away. Its lowest beam passes about <b>${q.h.toFixed(1)} km</b> above the ground here.</p>
    <p class="note">${q.grade === 'Excellent' ? 'Low enough to see most rain, including light rain from low clouds.' : q.grade === 'Good' ? 'It sees most rain, but can miss or underestimate light rain and drizzle from low clouds.' : q.grade === 'Fair' ? 'It can miss light rain and drizzle and underestimate winter precipitation. Treat totals here as rough; compare places rather than trust exact amounts.' : 'Radar sees little of the low-level rain here. Totals can be well off, especially in winter.'} Grades: under 1 km Excellent, 1–2 km Good, 2–3 km Fair, above that Poor. Hills and mountains that block the beam aren’t included, so in rugged country coverage can be worse than the grade.</p>` : '<p class="note">Radar site list isn’t reachable right now.</p>';
}
const offs = s => { const a = Math.abs(s), h = String(Math.floor(a / 3600)).padStart(2, '0'), m = String(Math.floor(a % 3600 / 60)).padStart(2, '0'); return (s < 0 ? '-' : '+') + h + ':' + m; };
function drawTotals(rows) {
  if (!rows.length) { $('#totals').innerHTML = '<p class="note">Not available.</p>'; return; }
  const y = today().slice(0, 4), per = [['Yesterday', 1], ['2 days', 2], ['7 days', 7], ['14 days', 14], ['30 days', 30], ['60 days', 60], ['90 days', 90], ['Since Jan 1', rows.filter(r => r.date >= y + '-01-01').length]];
  const ng = rows.slice(-400).filter(r => r.g).length;
  $('#totals').innerHTML = `<div class="tablewrap"><table><thead><tr><th>Period, to yesterday</th><th class="num">Rain</th><th class="num">Snow/sleet</th><th class="num">Normal</th><th class="num">% of normal</th></tr></thead><tbody>${per.map(([l, n]) => { const a = rows.slice(-n), p = a.reduce((x, r) => x + (r.p || 0), 0), sn = a.filter(r => dayType(r) === 'snow').reduce((x, r) => x + (r.p || 0), 0), nn = a.reduce((x, r) => x + (r.n || 0), 0);
    return `<tr><td>${l}</td><td class="num">${fIn(p - sn)}</td><td class="num">${sn >= 0.005 ? fIn(sn) : '—'}</td><td class="num">${fIn(nn)}</td><td class="num">${nn > 0.1 && n >= 7 ? Math.round(100 * p / nn) + '%' : ''}</td></tr>`; }).join('')}</tbody></table></div>
    <p class="note">By calendar day from IEM’s daily analysis (~14 km grid), through ${rows.at(-1).partial ? 'today so far' : dShort(rows.at(-1).date)}. Snow and sleet are melted water, on days when the high stayed at or below ${fT(34)}.${ng ? ` Includes ${ng} of your gauge reading${ng > 1 ? 's' : ''}.` : ''}</p>`;
}
function drawCal(rows, f, finds) {
  const [y, m] = calMonth.split('-').map(Number), first = new Date(Date.UTC(y, m - 1, 1)), nd = new Date(Date.UTC(y, m, 0)).getUTCDate(), t = today();
  const byD = new Map(rows.map(r => [r.date, r])), fcD = new Map((f ? f.days : []).map(d => [d.date, d])), fd = new Set(finds.map(x => x.date));
  $('#calTitle').textContent = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  let tot = 0, sn = 0, cells = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(d => `<div class="h">${d}</div>`).join('') + '<div class="c blank"></div>'.repeat(first.getUTCDay());
  for (let d = 1; d <= nd; d++) { const iso = `${calMonth}-${String(d).padStart(2, '0')}`, r = byD.get(iso), fcd = !r && iso >= t ? fcD.get(iso) : null;
    const p = r ? r.p : fcd ? fcd.p : null; if (r && r.p) { tot += r.p; if (dayType(r) === 'snow') sn += r.p; }
    const w = p == null ? '' : p >= 0.75 ? ' w3' : p >= 0.25 ? ' w2' : p >= 0.02 ? ' w1' : '', snow = r && r.p >= 0.02 && dayType(r) === 'snow' ? ' snow' : '';
    const tipTxt = r ? `${dShort(iso)}: ${fIn(r.p)}${r.g ? ` (your gauge; estimate ${fIn(r.est)})` : ''}${r.hi != null ? `, high ${fT(r.hi)}, low ${fT(r.lo)}` : ''} · tap to enter your reading` : fcd ? `${dShort(iso)} forecast: ${fcd.pr}% chance, ${fIn(fcd.p)}` : dShort(iso);
    cells += `<div class="c${r ? w : fcd ? ' fc' + w : ''}${snow}${r && r.g ? ' mine' : ''}${iso === t ? ' today' : ''}"${r ? ` data-d="${iso}" role="button" tabindex="0"` : ''} title="${esc(tipTxt)}${fd.has(iso) ? ' · you found fungi here' : ''}"><span class="n">${d}</span><span class="v${r && !r.p ? ' muted' : ''}">${r ? (r.p ? fIn(r.p, false) : '0') : fcd ? fIn(fcd.p, false) : ''}</span>${fcd ? `<span class="pr">${fcd.pr ?? '–'}%</span>` : ''}${fd.has(iso) ? '<span class="find"></span>' : ''}</div>`; }
  $('#cal').innerHTML = cells;
  const mr = rows.filter(r => r.date.startsWith(calMonth)), mn = mr.reduce((a, r) => a + (r.n || 0), 0);
  $('#calSum').textContent = mr.length ? `${fIn(tot)}${calMonth === t.slice(0, 7) ? ' so far' : ''}${sn >= 0.01 ? ` (${fIn(sn)} snow or sleet)` : ''}${mn > 0.1 ? ` · normal ${fIn(mn)}` : ''}` : '';
}
/* charts: plain SVG at real pixel size, redrawn on resize; hover readout */
function svgChart(el, draw) { const go = () => { const W = el.clientWidth, H = el.clientHeight; if (W > 0) el.innerHTML = draw(W, H); }; go(); if (el._ro) el._ro.disconnect(); el._ro = new ResizeObserver(go); el._ro.observe(el); }
const tickLab = v => metric() ? String(Math.round(v * 25.4)) : String(+v.toFixed(2));
const niceMax = v => { const s = [0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100]; const u = metric() ? v * 25.4 : v; const step = s.find(x => u / x <= 5) || 100; return { max: Math.ceil(u / step) * step / (metric() ? 25.4 : 1), step: step / (metric() ? 25.4 : 1) }; };
// line chart over dates, any unit (fmt formats values); optional reference line
function lineChart(el, dates, series, o = {}) {
  if (!dates.length) { el.innerHTML = '<p class="note">Not available.</p>'; return; }
  const all = series.flatMap(s => s.vals).filter(v => v != null).concat(o.ref ? [o.ref.v] : []);
  let lo = o.min != null ? o.min : Math.min(...all), hi = o.max != null ? o.max : Math.max(...all); const span = hi - lo || 1; if (o.min == null) lo -= span * 0.08; if (o.max == null) hi += span * 0.08;
  const step = [1, 2, 5, 10, 20, 25, 50].find(s => (hi - lo) / s <= 5) || 100, t0 = Math.ceil(lo / step) * step;
  svgChart(el, (W, H) => { const L = 44, R = 10, T = 10, B = 24, x = i => L + (W - L - R) * i / Math.max(1, dates.length - 1), y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
    let g = ''; for (let v = t0; v <= hi; v += step) g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${esc(o.fmt(v))}</text>`;
    const every = Math.ceil(dates.length / (W > 520 ? 8 : 4)); dates.forEach((d, i) => { if (i % every === 0) g += `<text x="${x(i)}" y="${H - 7}" text-anchor="middle">${esc(dShort(d))}</text>`; });
    if (o.ref) g += `<line x1="${L}" x2="${W - R}" y1="${y(o.ref.v)}" y2="${y(o.ref.v)}" stroke="${o.ref.dash ? '#60a5fa' : 'var(--muted)'}" stroke-width="1.5" stroke-dasharray="5 4"/>`;
    const path = vals => vals.map((v, i) => v == null ? '' : `${i && vals[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    return `<svg role="img" aria-label="${esc(series.map(s => s.label).join(' and '))}">${g}${series.map(s => `<path d="${path(s.vals)}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>`).join('')}<line class="cx" y1="${T}" y2="${H - B}" stroke="var(--muted)" visibility="hidden"/><rect class="hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent"/></svg>`; });
  el.onmousemove = e => { const hit = el.querySelector('.hit'); if (!hit) return; const r = hit.getBoundingClientRect(), i = Math.max(0, Math.min(dates.length - 1, Math.round((e.clientX - r.left) / r.width * (dates.length - 1))));
    const cx = el.querySelector('.cx'), xx = r.left - el.getBoundingClientRect().left + r.width * i / Math.max(1, dates.length - 1); cx.setAttribute('x1', xx); cx.setAttribute('x2', xx); cx.setAttribute('visibility', 'visible');
    showTip(e, `<b>${esc(dShort(dates[i]))}</b>${series.map(s => `<br>${esc(s.label)}: ${esc(s.vals[i] == null ? '—' : o.fmt(s.vals[i]))}`).join('')}`); };
  el.onmouseleave = () => { hideTip(); const cx = el.querySelector('.cx'); if (cx) cx.setAttribute('visibility', 'hidden'); };
}
function drawYears(rows) {
  if (!rows.length) return;
  const yrs = [...new Set(rows.map(r => r.date.slice(0, 4)))].reverse();
  $('#ytabs').innerHTML = [['past', 'Past 12 months'], ...yrs.map(y => [y, y])].map(([k, l]) => `<button type="button" data-y="${k}" aria-pressed="${k === cumYear}">${l}</button>`).join('');
  $('#ytabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; cumYear = b.dataset.y; drawYears(rows); };
  const sel = cumYear === 'past' ? rows.slice(-365) : rows.filter(r => r.date.startsWith(cumYear));
  let a = 0, b = 0; const pts = sel.map(r => ({ d: r.date, a: (a += r.p || 0), n: (b += r.n || 0) }));
  const fullN = cumYear === 'past' || cumYear < today().slice(0, 4) ? b : b + rows.slice(-365).filter(r => r.date.slice(5) > sel.at(-1).date.slice(5)).reduce((x, r) => x + (r.n || 0), 0);
  const pct = b > 0.5 ? Math.round(100 * (a - b) / b) : null;
  $('#cumHead').innerHTML = `<b>${fIn(a)}</b> ${cumYear === 'past' ? `from ${dShort(sel[0].date)}, ${sel[0].date.slice(0, 4)} to ${dShort(sel.at(-1).date)}, ${sel.at(-1).date.slice(0, 4)}` : cumYear === today().slice(0, 4) ? 'so far this year' : `in ${cumYear}`}${pct != null ? ` · <b>${pct >= 0 ? '+' : ''}${pct}%</b> against the normal of ${fIn(b)} for the same days` : ''}`;
  const total = cumYear === 'past' ? 365 : (cumYear % 4 ? 365 : 366);
  svgChart($('#cumChart'), (W, H) => { const L = 44, R = 10, T = 10, B = 26, { max, step } = niceMax(Math.max(a, fullN, 1)), x = i => L + (W - L - R) * i / (total - 1), yv = v => T + (H - T - B) * (1 - v / max);
    let g = ''; for (let v = 0; v <= max + 1e-9; v += step) g += `<line x1="${L}" x2="${W - R}" y1="${yv(v)}" y2="${yv(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${yv(v) + 4}" text-anchor="end">${tickLab(v)}</text>`;
    const mo = []; pts.forEach((p, i) => { if (p.d.slice(8) === '01') mo.push(i); });
    g += mo.filter((_, k) => W > 520 || k % 2 === 0).map(i => `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${new Date(pts[i].d + 'T12:00:00Z').toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })}</text>`).join('');
    const path = k => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${yv(p[k]).toFixed(1)}`).join('');
    return `<svg role="img" aria-label="Cumulative rain against normal"><g>${g}</g><path d="${path('n')}" fill="none" stroke="var(--muted)" stroke-width="2" stroke-dasharray="5 4"/><path d="${path('a')}" fill="none" stroke="var(--rain)" stroke-width="2.5" stroke-linejoin="round"/><line id="cx" y1="${T}" y2="${H - B}" stroke="var(--muted)" visibility="hidden"/><rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent" id="cumHit"/></svg>`; });
  const el = $('#cumChart'); el.onmousemove = e => { const hit = el.querySelector('#cumHit'); if (!hit) return; const r = hit.getBoundingClientRect(), i = Math.max(0, Math.min(pts.length - 1, Math.round((e.clientX - r.left) / r.width * (total - 1))));
    const p = pts[i]; if (!p) return hideTip(); const cx = el.querySelector('#cx'), xx = r.left - el.getBoundingClientRect().left + r.width * i / (total - 1); cx.setAttribute('x1', xx); cx.setAttribute('x2', xx); cx.setAttribute('visibility', 'visible');
    showTip(e, `<b>${dShort(p.d)}</b><br>${fIn(p.a)} so far · normal ${fIn(p.n)}`); };
  el.onmouseleave = () => { hideTip(); const cx = el.querySelector('#cx'); if (cx) cx.setAttribute('visibility', 'hidden'); };
}
// stacked bars (rain + snow/sleet) with the normal as a tick, grouped by day, month or year
function drawBars(rows) {
  if (!rows.length) return; const key = barMode === 'days' ? r => r.date : barMode === 'months' ? r => r.date.slice(0, 7) : r => r.date.slice(0, 4);
  const src = barMode === 'days' ? rows.slice(-60) : rows, by = new Map();
  src.forEach(r => { const k = key(r); const o = by.get(k) || { k, rain: 0, snow: 0, n: 0, d: 0 }; if (dayType(r) === 'snow') o.snow += r.p || 0; else o.rain += r.p || 0; o.n += r.n || 0; o.d++; by.set(k, o); });
  const bs = [...by.values()].slice(barMode === 'months' ? -14 : barMode === 'days' ? -60 : -10), y0 = today().slice(0, 4), m0 = today().slice(0, 7);
  const lab = k => barMode === 'days' ? dShort(k) : barMode === 'months' ? new Date(k + '-15T12:00:00Z').toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' }) : k;
  const full = k => barMode === 'days' ? `${dWeek(k)} ${dShort(k)}, ${k.slice(0, 4)}` : barMode === 'months' ? new Date(k + '-15T12:00:00Z').toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }) : k;
  $('#barNote').textContent = barMode === 'days' ? 'Each day, last 60 days.' : barMode === 'months' ? 'Each month, last 14 months.' : `Each year since 2019; ${y0} is the year so far against the normal to date.`;
  svgChart($('#barChart'), (W, H) => { const L = 40, R = 6, T = 10, B = 24, { max, step } = niceMax(Math.max(...bs.map(b => Math.max(b.rain + b.snow, b.n)), barMode === 'days' ? 0.25 : 1)), bw = (W - L - R) / bs.length, yv = v => T + (H - T - B) * (1 - v / max), gap = bw > 8 ? 2 : 1;
    let g = ''; for (let v = 0; v <= max + 1e-9; v += step) g += `<line x1="${L}" x2="${W - R}" y1="${yv(v)}" y2="${yv(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${yv(v) + 4}" text-anchor="end">${tickLab(v)}</text>`;
    const every = barMode === 'days' ? Math.ceil(bs.length / (W > 520 ? 8 : 4)) : W > 520 ? 1 : 2;
    return `<svg role="img" aria-label="Rain by ${barMode.slice(0, -1)} against normal">${g}${bs.map((b, i) => { const x0 = L + i * bw + gap, w = Math.max(1.5, bw - 2 * gap), yr = yv(b.rain), ys = yv(b.rain + b.snow), rx = Math.min(3, w / 3);
      return `<g class="bb" data-i="${i}">${b.rain > 0 ? `<rect x="${x0}" y="${yr}" width="${w}" height="${Math.max(0, yv(0) - yr)}" rx="${b.snow > 0 ? 0 : rx}" fill="var(--rain)"/>` : ''}${b.snow > 0 ? `<rect x="${x0}" y="${ys}" width="${w}" height="${Math.max(0, yr - ys - (b.rain > 0 ? 1.5 : 0))}" rx="${rx}" fill="${SNOWC}"/>` : ''}${barMode !== 'days' ? `<line x1="${x0 - 1}" x2="${x0 + w + 1}" y1="${yv(b.n)}" y2="${yv(b.n)}" stroke="var(--muted)" stroke-width="3"/>` : ''}
        ${i % every === 0 ? `<text x="${x0 + w / 2}" y="${H - 8}" text-anchor="middle">${esc(lab(b.k))}</text>` : ''}<rect x="${L + i * bw}" y="${T}" width="${bw}" height="${H - T - B}" fill="transparent"/></g>`; }).join('')}${barMode === 'days' ? `<path d="${bs.map((b, i) => `${i ? 'L' : 'M'}${(L + i * bw + bw / 2).toFixed(1)},${yv(b.n).toFixed(1)}`).join('')}" fill="none" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="4 3"/>` : ''}</svg>`; });
  const el = $('#barChart'); el.onmousemove = e => { const g = e.target.closest && e.target.closest('.bb'); if (!g) return hideTip(); const b = bs[+g.dataset.i]; const partial = (barMode === 'years' && b.k === y0) || (barMode === 'months' && b.k === m0);
    showTip(e, `<b>${esc(full(b.k))}</b>${partial ? ' (so far)' : ''}<br>${fIn(b.rain + b.snow)}${b.snow >= 0.01 ? ` (${fIn(b.snow)} snow or sleet)` : ''}<br>normal ${fIn(b.n)}`); };
  el.onmouseleave = hideTip;
}
/* ---------- suggested spot: see it on a map, rename it, then add ---------- */
const sdlg = document.createElement('dialog'); sdlg.className = 'rpd sdlg'; backdropClose(sdlg);
sdlg.innerHTML = `<form method="dialog" id="sugForm"><h2 style="margin:0">Suggested spot</h2>
  <div class="map" id="sugMap" role="img" aria-label="Map showing the suggested spot"></div>
  <p class="hint" id="sugWhere" style="margin:0"></p>
  <label>Name <input type="text" id="sugName" required maxlength="60" autocapitalize="words"></label>
  <div id="sugAlts"></div>
  <div class="row"><button type="button" id="sugHide">Hide</button><button type="button" id="sugCancel">Cancel</button><button class="primary" type="submit">Add spot</button></div></form>`;
document.body.appendChild(sdlg);
let sugCur = null, sugMap = null, sugPin = null;
function openSug(x) {
  sugCur = { ...x }; $('#sugName').value = x.name;
  const alts = (x.alts || []).filter(a => a.name !== x.name);
  $('#sugAlts').innerHTML = alts.length ? `<p class="hint" style="margin:0 0 4px">Other names on your iNaturalist records here:</p><div class="alts">${alts.map(a => `<button type="button" data-sug-alt="${esc(a.name)}">${esc(a.name)}</button>`).join('')}</div>` : '';
  const upd = () => { $('#sugWhere').textContent = `${sugCur.lat.toFixed(5)}, ${sugCur.lon.toFixed(5)} · ${x.days} days with fungi, last ${dLong(x.last)}. Drag the pin to adjust, or just rename.`; }; upd();
  try { sdlg.showModal(); } catch (e) { sdlg.setAttribute('open', ''); }
  setTimeout(() => { try {
    if (sugMap) { sugMap.remove(); sugMap = null; }
    sugMap = L.map('sugMap', { zoomControl: true, attributionControl: true }).setView([x.lat, x.lon], 15);
    satLayers(sugMap, x.lat, x.lon);
    sugPin = L.marker([x.lat, x.lon], { draggable: true }).addTo(sugMap);
    sugPin.on('dragend', () => { const p = sugPin.getLatLng(); sugCur.lat = +p.lat.toFixed(5); sugCur.lon = +p.lng.toFixed(5); upd(); });
    sugMap.invalidateSize();
  } catch (e) { $('#sugMap').textContent = 'Map unavailable right now.'; } }, 60);
}
sdlg.addEventListener('close', () => { if (sugMap) { sugMap.remove(); sugMap = null; } });
$('#sugCancel').onclick = () => sdlg.close();
$('#sugHide').onclick = () => { MINE.hide(sugCur.key); sdlg.close(); renderBoard(); };
$('#sugAlts').addEventListener('click', e => { const b = e.target.closest('[data-sug-alt]'); if (b) { $('#sugName').value = b.dataset.sugAlt; buzz('select'); } });
$('#sugForm').addEventListener('submit', e => { e.preventDefault(); const name = $('#sugName').value.trim(); if (!name) return;
  spots.push({ id: uid(), name, group: '', lat: sugCur.lat, lon: sugCur.lon, added: today() }); saveSpots(); buzz('success'); sdlg.close(); radar = null; renderBoard(); });

/* ---------- your iNaturalist finds (myfinds.js) ---------- */
const MINE = RP.mine;
let mineR = +(store.get('rain.mineR') || 1), mineRedraw = null, mineSug = [];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const yr = d => d.slice(0, 4), dLong = d => `${dShort(d)} ${yr(d)}`;
const connectForm = () => `<form class="mconn" data-mconn><input type="text" name="u" placeholder="iNaturalist username" value="${esc(set.inat || '')}" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go" aria-label="iNaturalist username"><button type="submit" class="primary">Connect</button></form><p class="hs mmsg" aria-live="polite"></p>`;
function mineLine(s) {
  const st = MINE.state(); if (!st.connected || !st.have) return '';
  const d = MINE.near(s.lat, s.lon, mineR); if (!d.length) return '';
  return `<span class="sub2 mine">You: ${d.length} day${d.length === 1 ? '' : 's'} with fungi · last ${dLong(d[0].date)}</span>`;
}
function sugHtml() {
  const st = MINE.state();
  if (!st.connected) return store.get('rain.mineNo') ? '' : `<div class="msug"><div class="mh" style="display:flex;justify-content:space-between;align-items:center"><b>Find your collecting spots automatically</b><button type="button" class="mx" data-mine-no>Not now</button></div><p class="hs" style="margin:4px 0 0">Connect your iNaturalist account and Rain Pockets will suggest the places you find fungi most, and show your finds on each spot.</p>${connectForm()}</div>`;
  if (!st.have) return st.loading ? `<div class="msug"><p class="hs" style="margin:0">Loading your iNaturalist fungi records… ${st.loading.done ? `${st.loading.done.toLocaleString()} of ${(st.loading.total || 0).toLocaleString()}` : ''}</p></div>` : '';
  mineSug = MINE.suggestions(spots); if (!mineSug.length) return '';
  return `<div class="msug"><b>Places you collect that aren’t saved yet</b>${mineSug.map(x => `<div class="msi"><button type="button" class="msn" data-sug-open="${esc(x.key)}" aria-label="Show ${esc(x.name)} on a map and rename it"><b>${esc(x.name)}</b><span class="sub2">${x.days} days with fungi · last ${dLong(x.last)} · tap to see where</span></button><button type="button" class="primary" data-sug-add="${esc(x.key)}">Add</button><button type="button" data-sug-hide="${esc(x.key)}">Hide</button></div>`).join('')}
    <p class="hs" style="margin:6px 0 0">From your own iNaturalist records (about 1 km areas, at least 5 days). Places named like a house, home or yard are never suggested.</p></div>`;
}
function mineCard(sp) {
  const st = MINE.state();
  if (!st.connected) return store.get('rain.mineNo') ? '' : `<div class="mine"><div class="mh"><b>Your finds here</b><button type="button" class="mx" data-mine-no>Not now</button></div><p class="hs" style="margin:4px 0 0">Connect your iNaturalist account to see the days you found fungi at this spot and the conditions before them.</p>${connectForm()}</div>`;
  const who = `<span class="who">${esc(st.login)} · ${(st.have || 0).toLocaleString()} fungi records<button type="button" data-mine-change>Change</button></span>`;
  if (!st.have) return `<div class="mine"><div class="mh"><b>Your finds here</b>${who}</div><p class="hs">Loading your iNaturalist fungi records… ${st.loading && st.loading.done ? `${st.loading.done.toLocaleString()} of ${(st.loading.total || 0).toLocaleString()}` : ''}</p></div>`;
  const days = MINE.near(sp.lat, sp.lon, mineR), n = days.reduce((a, d) => a + d.obs.length, 0);
  const chips = `<div class="mrad" role="group" aria-label="How far from the pin">${[0.5, 1, 2, 5].map(r => `<button type="button" data-mine-r="${r}" aria-pressed="${r === mineR}">${r} km</button>`).join('')}</div>`;
  if (!days.length) return `<div class="mine"><div class="mh"><b>Your finds here</b>${who}</div>${chips}<p class="ml">None of your fungi records are within ${mineR} km of this pin${mineR < 5 ? '. Try a wider circle.' : '.'}</p></div>`;
  const byM = Array(12).fill(0); days.forEach(d => byM[+d.date.slice(5, 7) - 1]++); const mx = Math.max(...byM), best = byM.indexOf(mx);
  return `<div class="mine"><div class="mh"><b>Your finds here</b>${who}</div>${chips}
    <p class="ml"><b>${days.length}</b> day${days.length === 1 ? '' : 's'} with fungi (${n} records) · last <b>${dLong(days[0].date)}</b>${days.length >= 4 ? ` · most in ${MON[best]}` : ''}</p>
    <div class="mmo" aria-hidden="true">${byM.map(c => `<i style="height:${mx ? Math.max(2, Math.round(44 * c / mx)) : 2}px${c ? '' : ';opacity:.25'}"></i>`).join('')}</div><div class="mmol" aria-hidden="true">${MON.map(m => `<span>${m[0]}</span>`).join('')}</div>
    <button type="button" data-mine-see style="margin-top:10px">See each day and the rain before it</button></div>`;
}
/* same time of year, past years: your finds near today's date, and how the weather before them compares with now */
const WIN = 14, med = a => { const b = a.filter(v => v != null).sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : null; };
function nowCond(rows) {
  const hist = rows.filter(r => r.date < today()); if (!hist.length) return null;
  const r14 = hist.slice(-14).reduce((a, r) => a + (r.p || 0), 0), ls = [...storms(hist.slice(-90))].reverse().find(x => x.total >= set.soak), sr = hist.filter(r => r.shi != null && r.slo != null).at(-1);
  return { r14, soakAgo: ls ? dayDiff(ls.end, today()) : null, soil: sr ? (sr.shi + sr.slo) / 2 : null };
}
function inSeason(date) { const t = new Date(today() + 'T00:00:00Z'), [y, m, d] = date.split('-').map(Number);
  return [-1, 0, 1].some(k => Math.abs((Date.UTC(t.getUTCFullYear() + k, m - 1, d) - t.getTime()) / 864e5) <= WIN) && +yr(date) < t.getUTCFullYear(); }
function likeNow(c, n) { // compares one find day's run-up with now
  const bits = []; let ok = 0, tot = 0;
  if (c.r14 != null && n.r14 != null) { tot++; const dr = c.r14 - n.r14, same = Math.abs(dr) <= Math.max(0.4, 0.35 * n.r14); if (same) ok++; bits.push(same ? 'similar rain' : dr > 0 ? 'wetter then' : 'drier then'); }
  if (c.soakAgo != null && n.soakAgo != null) { tot++; const same = Math.abs(c.soakAgo - n.soakAgo) <= 3; if (same) ok++; bits.push(same ? 'soaking about as recent' : c.soakAgo > n.soakAgo ? 'soaking was longer ago' : 'soaking was more recent'); }
  if (c.soil != null && n.soil != null) { tot++; const same = Math.abs(c.soil - n.soil) <= 4; if (same) ok++; bits.push(same ? 'similar soil temp' : c.soil > n.soil ? 'warmer soil then' : 'cooler soil then'); }
  return { tag: !tot ? '' : ok === tot ? 'close match' : ok >= tot / 2 ? 'partly like now' : 'different from now', ok, tot, bits };
}
const gap = (c, n) => { const z = []; // how far a find day's run-up was from now, in "close enough" units (1 = edge of similar)
  if (c.r14 != null && n.r14 != null) z.push(Math.abs(c.r14 - n.r14) / Math.max(0.4, 0.35 * n.r14));
  if (c.soakAgo != null && n.soakAgo != null) z.push(Math.abs(c.soakAgo - n.soakAgo) / 3);
  if (c.soil != null && n.soil != null) z.push(Math.abs(c.soil - n.soil) / 4);
  return z.length >= 2 ? z.reduce((a, b) => a + b, 0) / z.length : null; };
function analogHtml(finds, n) {
  if (!n) return '';
  const near = finds.filter(f => inSeason(f.date)), wd = (a, b) => a === b ? dShort(a) : `${dShort(a)}–${dShort(b)}`;
  const t = new Date(today() + 'T00:00:00Z'), span = wd(ymd(new Date(t.getTime() - WIN * 864e5)), ymd(new Date(t.getTime() + WIN * 864e5)));
  if (!near.length) return `<div class="mine"><div class="mh"><b>Around this date in past years</b></div><p class="hs" style="margin:6px 0 0">No fungi records of yours within ${mineR} km between ${span} in earlier years.</p></div>`;
  const cond = f => ({ r14: f.r14, soakAgo: f.soakAgo, soil: f.soil }), rated = near.filter(f => f.r14 != null).map(f => likeNow(cond(f), n));
  const close = rated.filter(l => l.tag === 'close match').length, mR = med(near.map(f => f.r14)), mS = med(near.map(f => f.soakAgo)), mT = med(near.map(f => f.soil));
  const byY = new Map(); near.forEach(f => { const y = yr(f.date); if (!byY.has(y)) byY.set(y, []); byY.get(y).push(f); });
  const nowTxt = `${fIn(n.r14)} of rain in the last 14 days${n.soakAgo != null ? `, last soaking ${n.soakAgo === 0 ? 'today' : `${n.soakAgo} day${n.soakAgo === 1 ? '' : 's'} ago`}` : ', no soaking in 90 days'}${n.soil != null ? `, soil ${fT(n.soil)}` : ''}`;
  const sum = rated.length >= 2 ? `Typical run-up on your find days in this window: ${fIn(mR)} of rain in the 2 weeks before${mS != null ? `, soaking ${mS} days before` : ''}${mT != null ? `, soil ${fT(mT)}` : ''}. ${close ? `${close} of ${rated.length} find days had a run-up close to now.` : 'None of those find days had a run-up close to now.'}` : '';
  const sp = x => [...new Set(x.obs.map(o => o.taxon.name).filter(Boolean))];
  const best = near.map(f => ({ f, g: gap(cond(f), n) })).filter(x => x.g != null).sort((a, b) => a.g - b.g)[0];
  const bestTxt = best ? `<p class="ml">Closest to now: <b>${dShort(best.f.date)} ${yr(best.f.date)}</b> (${best.f.obs.length} record${best.f.obs.length === 1 ? '' : 's'}: ${sp(best.f).slice(0, 3).map(nm => `<i>${esc(nm)}</i>`).join(', ')}) with ${fIn(best.f.r14)} of rain before${best.f.soakAgo != null ? `, soaking ${best.f.soakAgo} d before` : ''}${best.f.soil != null ? `, soil ${fT(best.f.soil)}` : ''}${best.g > 1 ? ' — still not very close' : ''}.</p>` : '';
  const yrs = [...byY.entries()].sort((a, b) => b[0] - a[0]).map(([y, fs]) => `<details class="fday"${byY.size <= 2 ? ' open' : ''}><summary><b>${y}</b> · ${fs.length} day${fs.length === 1 ? '' : 's'} with fungi <span class="sub2">${wd(fs.at(-1).date, fs[0].date)} · ${(k => `${k} kind${k === 1 ? '' : 's'}`)(new Set(fs.flatMap(sp)).size)}${(c => c ? ` · ${c} close to now` : '')(fs.filter(f => f.r14 != null && likeNow(cond(f), n).tag === 'close match').length)}</span></summary>
    ${fs.map(f => { const l = f.r14 != null ? likeNow(cond(f), n) : { tag: '', bits: [] }, names = sp(f);
      return `<div class="sp"><b>${dShort(f.date)}</b> · ${f.obs.length} record${f.obs.length === 1 ? '' : 's'}${l.tag ? ` · <b>${l.tag}</b>` : ''}<span class="sub2">${f.r14 != null ? `${fIn(f.r14)} rain before${f.soakAgo != null ? `, soaking ${f.soakAgo} d before` : ''}${f.soil != null ? `, soil ${fT(f.soil)}` : ''}${l.bits.length ? ` (${l.bits.join(', ')})` : ''}` : 'no weather for that day'}</span>
      ${names.slice(0, 5).map(nm => `<i>${esc(nm)}</i>`).join(', ')}${names.length > 5 ? ` +${names.length - 5} more` : ''}</div>`; }).join('')}</details>`).join('');
  return `<div class="mine"><div class="mh"><b>Around this date in past years</b></div><p class="hs" style="margin:2px 0 6px">${span}, within ${mineR} km. <b>Now:</b> ${nowTxt}.</p>${sum ? `<p class="ml">${sum}</p>` : ''}${bestTxt}${yrs}
    <p class="hs" style="margin:6px 0 0">“Close match” means rain, soaking timing and soil temperature were all near today’s. It compares conditions on days you went, not what makes fungi fruit.</p></div>`;
}
function findsList(st, finds) {
  if (!st.connected) return `<p class="note">Connect your iNaturalist account (on the spot’s main view, or under My spots → Settings) to list your finds here.</p>`;
  if (!st.have) return '<p class="note">Loading your finds…</p>';
  if (!finds.length) return `<p class="note">None of your fungi records are within ${mineR} km of this pin.</p>`;
  const withS = finds.filter(x => x.soakAgo != null).map(x => x.soakAgo).sort((a, b) => a - b), med = withS.length ? withS[Math.floor(withS.length / 2)] : null;
  const day = x => `<details class="fday"><summary><b>${dLong(x.date)}</b> · ${x.obs.length} record${x.obs.length === 1 ? '' : 's'}<span class="sub2">${x.r14 != null ? `${fIn(x.r14)} of rain in the 2 weeks before` : 'rain before: not available'}${x.soakAgo != null ? ` · last soaking ${x.soakAgo === 0 ? 'that day' : `${x.soakAgo} day${x.soakAgo === 1 ? '' : 's'} before`}` : ' · no soaking in the 90 days before'}${x.soil != null ? ` · soil ${fT(x.soil)}` : ''}</span></summary>
      <div class="sp">${x.obs.map(o => `<a href="https://www.inaturalist.org/observations/${o.id}" target="_blank" rel="noopener"><i>${esc(o.taxon.name || 'Unknown')}</i></a>`).join(', ')}</div></details>`;
  return `${finds.length >= 4 && med != null ? `<p class="finding">On the ${finds.length} days you recorded fungi within ${mineR} km, the last soaking (${fIn(set.soak)} or more) had typically ended <b>${med} days</b> earlier.</p>` : ''}
    ${finds.slice(0, 30).map(day).join('')}${finds.length > 30 ? `<details class="fday"><summary><b>Show ${finds.length - 30} more days</b></summary>${finds.slice(30).map(day).join('')}</details>` : ''}
    <p class="note">Your records within ${mineR} km, newest first; tap a day for what you found. Rain and soil temperature are from IEM’s daily analysis (~14 km grid). These describe your trips; they don’t show what makes fungi fruit.</p>`;
}
async function loadFinds(sp, rows, f, run) {
  const byD = new Map(rows.map(r => [r.date, r])), idx = new Map(rows.map((r, i) => [r.date, i]));
  const draw = () => {
    if (run !== spotRun) return;
    const st = MINE.state(), days = st.connected && st.have ? MINE.near(sp.lat, sp.lon, mineR) : [];
    S_finds = days.map(({ date, obs }) => { const i = idx.get(date); if (i == null) return { date, obs };
      const before = rows.slice(Math.max(0, i - 14), i), r14 = before.reduce((a, r) => a + (r.p || 0), 0), S = storms(rows.slice(Math.max(0, i - 90), i)), ls = [...S].reverse().find(s => s.total >= set.soak), r0 = byD.get(date);
      return { date, obs, r14, soakAgo: ls ? dayDiff(ls.end, date) : null, soil: r0 && r0.shi != null ? (r0.shi + r0.slo) / 2 : null }; });
    const m = $('#spMine'); if (m) m.innerHTML = mineCard(sp) + (st.connected && st.have ? analogHtml(S_finds, nowCond(rows)) : '');
    drawCal(rows, f, S_finds); const box = $('#finds'); if (box) box.innerHTML = findsList(st, S_finds);
  };
  mineRedraw = draw; draw();
  const off = MINE.on(() => { if (run !== spotRun) { off(); return; } draw(); });
  if (MINE.state().connected) { if (!MINE.state().have) MINE.load().catch(() => {}); else MINE.refreshIfStale(); }
}
// one set of handlers for the connect forms, radius chips, suggestions and dismissals
document.addEventListener('submit', async e => {
  const fm = e.target.closest && e.target.closest('form[data-mconn]'); if (!fm) return; e.preventDefault();
  const q = fm.u.value.trim(), msg = fm.nextElementSibling; if (!q) return;
  msg.textContent = 'Checking…';
  try { const u = await MINE.connect(q); if (!u) { msg.textContent = `No iNaturalist user called “${q}”. Check the spelling (it's the name after inaturalist.org/people/).`; return; }
    set.inat = u.login; store.set('rain.spotSettings', set); buzz('success'); msg.textContent = `Connected as ${u.login}. Loading your fungi records…`;
  } catch (x) { msg.textContent = 'iNaturalist isn’t reachable right now. Try again in a minute.'; }
});
document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-mine-r],[data-mine-no],[data-mine-change],[data-mine-see],[data-sug-add],[data-sug-hide],[data-sug-open]'); if (!t) return;
  if (t.dataset.mineR) { mineR = +t.dataset.mineR; store.set('rain.mineR', mineR); if (mineRedraw) mineRedraw(); }
  else if ('mineNo' in t.dataset) { store.set('rain.mineNo', 1); const c = t.closest('.mine, .msug'); if (c) c.remove(); }
  else if ('mineChange' in t.dataset) { MINE.disconnect(); set.inat = ''; store.set('rain.spotSettings', set); if (mineRedraw) mineRedraw(); route(); }
  else if ('mineSee' in t.dataset) { const b = document.querySelector('.stabs button[data-t="insights"]'); if (b) b.click(); setTimeout(() => { const f = $('#finds'); if (f) f.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60); }
  else if (t.dataset.sugOpen) { const x = mineSug.find(s => s.key === t.dataset.sugOpen); if (x) openSug(x); }
  else if (t.dataset.sugAdd) { const x = mineSug.find(s => s.key === t.dataset.sugAdd); if (!x) return; spots.push({ id: uid(), name: x.name, group: '', lat: x.lat, lon: x.lon, added: today() }); saveSpots(); buzz('success'); radar = null; renderBoard(); }
  else if (t.dataset.sugHide) { MINE.hide(t.dataset.sugHide); const r = t.closest('.msi'); if (r) r.remove(); }
});
// connected before this version (username only): fetch the records once
if (set.inat && MINE && !MINE.state().connected) MINE.connect(set.inat).catch(() => {});

/* ---------- help text ---------- */
MVHelp.init({
  radar1: '<b>Past 24 h and 7 days</b> come from the same 1 km NOAA radar files as the map, read at the exact cell of each spot and running to the latest hour IEM has processed. Radar-only: good at where it rained, less exact on amounts, especially in winter. Over a week it usually tracks rain gauges closely but reads about 10% high; single storms can be off.',
  soaking: '<b>Soaking.</b> One storm (a run of days with rain) that added up to at least the amount you set under Settings, 0.5 in to start with. Days are calendar days from IEM’s daily analysis on a ~14 km grid.',
  soil: '<b>Soil 4 inches down.</b> The average of yesterday’s high and low soil temperature 4 inches down, from IEM’s daily analysis (~14 km grid), and how it changed over the week. Flagged when it is below the line you set under Settings.',
  fc: '<b>Forecast</b> from Open-Meteo, blending the main weather models. The percentage is the highest chance of rain in any hour of that day; the amount is the expected total. Forecasts get less reliable after 3 days.',
  ground: '<b>Top 2–3 inches.</b> Modelled soil temperature near the surface right now, and modelled soil moisture 3–9 cm down compared with its own driest and wettest of the last 3 months, from Open-Meteo. A guide to whether the ground is drying out, not a measurement.',
  totals: '<b>Recent totals</b> to the end of yesterday, compared with IEM’s climate normal for the same calendar days. Short periods aren’t given a percentage because one shower swings it.',
  inat: '<b>iNaturalist account.</b> Optional. Rain Pockets downloads your own fungi records from iNaturalist once and keeps them in this browser (or on this phone), then shows your finds on each spot, a “You: 12 days” line on My spots, and suggests the places you collect most. Records whose location you have obscured on iNaturalist are skipped. Nothing about your spots is sent anywhere.',
  split: '<b>Rain, sleet or snow</b> is worked out from the wet-bulb temperature in each hour it fell (air temperature and dew point from IEM’s hourly analysis): 31.5°F or below counts as snow, up to 33°F as sleet or a mix, warmer as rain. It’s an estimate; no free source reports what actually fell at a spot. Amounts are melted water; snow depth uses a typical 10:1 ratio. In the calendar and charts, days with a high of 34°F or less count as snow or sleet.',
  bars: '<b>Rain over time.</b> Days shows the last 60 days with the daily normal as a dashed line; Months the last 14 months; Years each year since 2019. Purple is snow or sleet (melted), on days with a high of 34°F or less; the grey tick is the normal.',
  quality: '<b>Radar coverage</b> grades how high the nearest NEXRAD radar’s lowest beam passes over this spot, from the radar list IEM publishes. The further from the radar, the higher the beam, and the more low rain and snow it misses. Mountains that block the beam aren’t included.',
  olk3: '<b>Mushroom outlook (experimental).</b> Compares the weather of the past ~30 days in your area (rain against normal, dew point, and recent highs and lows, from the same IEM daily analysis as the rest of this page) with what is usual for the date, then puts the area in the bottom, middle or top third of what happened in 2018–2025. The model was fitted once on NE Ohio and 16 other US regions of iNaturalist records and checked by leaving each region and each year out in turn; it was right in direction in every region, but it mostly captures the seasonal swing: warm, humid, wet weeks go with a bigger share of fleshy-mushroom reports. It measures reports (mushrooms found and posted), not mushrooms on the ground, and it describes the whole area rather than this spot or day. NEO Myco is testing it in 2027 against mushrooms found on fixed walks, and the model and rules were written down before that test. Until then, treat it as a rough guide, not a prediction.',
  cond: '<b>Conditions for this time of year.</b> A plain read of how wet the ground has been, from two measured things: the last 30 days of rain against IEM’s climate normal for the same days (under 80% of normal is low, over 120% high; these split NE Ohio summers and falls into roughly equal thirds) and NASA soil moisture at 10–40 cm as a percentile of normal for the month (below the 33rd is low, above the 67th high). Dry means both are low and wet means both are high (if only one is available, that one decides); anything mixed or in between is about normal. It is not a forecast, and it can’t tell you which spot or day to go: an independent test in December 2026 found no reliable way to pick the better day from weather alone.',
  finds: '<b>Your finds and the rain before them.</b> For each day you recorded fungi near this spot: the rain in the 14 days before and how many days since the last soaking ended. Over enough trips it shows how soon after rain this spot tends to produce for you.',
});

/* ---------- routing ---------- */
function route() {
  const h = location.hash, sp = h.startsWith('#spot-') ? spots.find(x => x.id === h.slice(6)) : null, view = sp ? 'spot' : h === '#spots' ? 'spots' : 'map';
  $('#mapView').classList.toggle('hidden', view !== 'map'); $('#mapSteps').classList.toggle('hidden', view !== 'map');
  $('#spotsView').classList.toggle('hidden', view !== 'spots'); $('#spotView').classList.toggle('hidden', view !== 'spot');
  $('#tabMap').setAttribute('aria-selected', String(view === 'map')); $('#tabSpots').setAttribute('aria-selected', String(view !== 'map'));
  document.title = (sp ? sp.name : view === 'spots' ? 'My spots' : 'Rain Pockets') + ' · MycoView';
  if (view === 'map') setTimeout(() => RP.map.invalidateSize(), 30);
  if (view === 'spots') renderBoard();
  if (view === 'spot') { window.scrollTo(0, 0); renderSpot(sp); }
}
window.addEventListener('hashchange', route);
document.addEventListener('rp-units', () => { if (!$('#spotsView').classList.contains('hidden')) renderBoard(); else if (!$('#spotView').classList.contains('hidden')) route(); });
saveSpots(); route();
})();
