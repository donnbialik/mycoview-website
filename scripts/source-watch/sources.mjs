// Every outside service the Workbench tools depend on, with one small real request for each.
// Adding a new service to a tool? Add it here too: tests/source-watch.test.mjs fails if a host is missing.
//   url      address, or a function (context) => address
//   tools    what a visitor would notice is broken
//   ok       (body, context) => true, or a sentence saying what is wrong. body: JSON (type 'json'), or a Buffer (type 'png'/'text')
//   browser  true: called from visitors' browsers, so redirects and CORS are judged as a browser would
const IEM = 'https://mesonet.agron.iastate.edu', ARCH = 'https://iem.weather.im', INAT = 'https://api.inaturalist.org';
const RAW = 'https://raw.githubusercontent.com/mycogeeky/mycoview-website', SITE = 'https://mycoview.com';
const LAT = 41.21, LON = -81.63, HOUR = 36e5;
const pad = n => String(n).padStart(2, '0');
const day = (back, t = Date.now()) => new Date(t - back * 24 * HOUR).toISOString().slice(0, 10);
const has = (cond, msg) => cond ? true : msg;
const fresh = (iso, hours, what) => { const h = (Date.now() - new Date(iso)) / HOUR; return has(h <= hours, `${what} is ${Number.isFinite(h) ? Math.round(h) + ' hours old' : 'undated'} (limit ${hours})`); };
const arcSample = b => has(Array.isArray(b.samples) && b.samples.length && b.samples[0].value !== undefined, 'no sample value returned');
const point = encodeURIComponent(JSON.stringify({ x: LON, y: LAT, spatialReference: { wkid: 4326 } }));
const samples = base => `${base}/getSamples?geometry=${point}&geometryType=esriGeometryPoint&returnFirstValueOnly=true&f=json`;
const img = (b) => has(b.length > 100, 'image is empty');
const overpass = host => ({ url: host, body: 'data=' + encodeURIComponent('[out:json][timeout:25];node(1);out ids;'), type: 'json', ok: b => has(Array.isArray(b.elements), 'no element list') });

export const SOURCES = [
  // Rain Pockets
  { name: 'IEM radar, current totals', tools: ['Rain Pockets map', 'My spots'], browser: true, type: 'json', url: `${IEM}/data/gis/images/4326/mrms/p72h.json`, ok: b => fresh(b.meta?.end_valid, 12, 'the newest radar total') },
  { name: 'IEM radar, current image', tools: ['Rain Pockets map', 'My spots'], browser: true, type: 'png', url: `${IEM}/data/gis/images/4326/mrms/p24h.png`, ok: img },
  { name: 'IEM radar archive', tools: ['Rain Pockets map over 3 days', 'My spots 7-day totals'], browser: true, type: 'png', ok: img,
    url: () => { const d = new Date(Date.now() - 4 * 24 * HOUR), y = d.getUTCFullYear(), m = pad(d.getUTCMonth() + 1), a = pad(d.getUTCDate()); return `${ARCH}/archive/data/${y}/${m}/${a}/GIS/mrms/p24h_${y}${m}${a}0000.png`; } },
  { name: 'IEM daily rain history', tools: ['My spots'], browser: true, type: 'json', url: () => `${IEM}/iemre/multiday/${day(6)}/${day(2)}/${LAT}/${LON}/json`, ok: b => has(b.data?.length >= 4, 'fewer days returned than asked for') },
  { name: 'IEM hourly history', tools: ['My spots'], browser: true, type: 'json', url: () => `${IEM}/iemre/hourly/${day(2)}/${LAT}/${LON}/json`, ok: b => has(b.data?.length >= 20, 'fewer hours returned than expected') },
  { name: 'IEM radar stations', tools: ['My spots radar quality'], browser: true, type: 'json', url: `${IEM}/api/1/network/NEXRAD.json`, ok: b => has(b.data?.length > 100, 'station list is short') },
  { name: 'IEM live radar tiles', tools: ['Rain Pockets, Radar now'], browser: true, image: true, type: 'png', url: `${IEM}/cache/tile.py/1.0.0/nexrad-n0q-900913/6/17/24.png`, ok: b => has(b.length > 50, 'image is empty') },
  { name: 'MycoView soil moisture (our own 6-hourly job)', tools: ['Rain Pockets conditions'], browser: true, type: 'json', url: `${RAW}/soil-data/soil/latest/meta.json`, ok: b => fresh(b.valid_utc, 48, 'the soil data') },
  { name: 'Photon place search', tools: ['Rain Pockets search'], browser: true, type: 'json', url: 'https://photon.komoot.io/api/?q=Furnace%20Run&limit=1&lang=en', ok: b => has(b.features?.length, 'no results') },
  { name: 'Nominatim park outlines', tools: ['Rain Pockets search'], browser: true, type: 'json', url: 'https://nominatim.openstreetmap.org/lookup?osm_ids=R162061&format=json', ok: b => has(Array.isArray(b), 'unexpected answer') },
  // Weather
  { name: 'Open-Meteo forecast', tools: ['Rain Pockets', 'Plan a Visit'], browser: true, type: 'json', url: `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&daily=precipitation_sum&timezone=auto`, ok: b => has(b.daily?.time?.length >= 7, 'no 7-day forecast') },
  { name: 'Open-Meteo weather history', tools: ['Foray Report', 'Ecology Profile', 'Plan a Visit'], browser: true, type: 'json', url: () => `https://archive-api.open-meteo.com/v1/archive?latitude=${LAT}&longitude=${LON}&start_date=${day(20)}&end_date=${day(15)}&daily=precipitation_sum&timezone=auto`, ok: b => has(b.daily?.precipitation_sum?.some(v => v != null), 'no rainfall values') },
  { name: 'Open-Meteo elevation', tools: ['Ecology Profile'], browser: true, type: 'json', url: `https://api.open-meteo.com/v1/elevation?latitude=${LAT}&longitude=${LON}`, ok: b => has(Number.isFinite(b.elevation?.[0]), 'no elevation') },
  { name: 'USGS elevation', tools: ['Ecology Profile'], browser: true, type: 'json', url: `https://epqs.nationalmap.gov/v1/json?x=${LON}&y=${LAT}&units=Meters&wkid=4326`, ok: b => has(Number(b.value) > 100, 'no elevation') },
  // Records
  { name: 'MycoMap sequences (through our own lookup)', tools: ['Sequencing Plate Tagger'], type: 'json', url: `${SITE}/api/mycomap/sequences?inat=375587948`, ok: b => has(b.observations?.['375587948']?.length, 'a known sequence was not returned') },
  { name: 'iNaturalist API v1', tools: ['most tools'], browser: true, type: 'json', url: `${INAT}/v1/observations?taxon_id=47170&per_page=1`, ok: b => has(b.total_results > 1e6, 'far fewer fungi records than expected') },
  { name: 'iNaturalist API v2', tools: ['Spot Finder', 'Coverage Check'], browser: true, type: 'json', url: `${INAT}/v2/observations?taxon_id=47170&per_page=1&fields=(id:!t)`, ok: b => has(b.results?.[0]?.id, 'no records') },
  { name: 'iNaturalist DNA barcode field', tools: ['Provisional Finder', 'Seasonality Explorer'], browser: true, type: 'json', url: `${INAT}/v1/observations?field:DNA%20Barcode%20ITS=&per_page=1`, ok: b => has(b.total_results > 1000, 'the DNA Barcode ITS filter finds almost nothing') },
  { name: 'GBIF records', tools: ['Observation Footprint'], browser: true, type: 'json', url: 'https://api.gbif.org/v1/occurrence/search?taxonKey=5&limit=0', ok: b => has(b.count > 1e6, 'far fewer records than expected') },
  // Land, soil, vegetation, boundaries
  { name: 'MycoView vegetation lookup (LANDFIRE)', tools: ['Ecology Profile', 'Habitat Profiler'], type: 'json', url: `${SITE}/api/env/vegetation?lat=${LAT}&lon=${LON}`, ok: b => has(b.available === true, `not available: ${b.reason}`) },
  { name: 'MycoView soil lookup (SSURGO)', tools: ['Ecology Profile', 'Habitat Profiler'], type: 'json', url: `${SITE}/api/env/soil?lat=${LAT}&lon=${LON}`, ok: b => has(b.available === true, `not available: ${b.reason}`) },
  { name: 'LANDFIRE vegetation type', tools: ['Spot Finder', 'Coverage Check'], browser: true, type: 'json', url: samples('https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_EVT_CONUS/ImageServer'), ok: arcSample },
  { name: 'LANDFIRE vegetation height', tools: ['Spot Finder', 'Coverage Check'], browser: true, type: 'json', url: samples('https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2024/LF2024_EVH_CONUS/ImageServer'), ok: arcSample },
  { name: 'NLCD land cover', tools: ['Spot Finder', 'Coverage Check'], browser: true, type: 'json', url: samples('https://di-nlcd.img.arcgis.com/arcgis/rest/services/USA_NLCD_Annual_LandCover/ImageServer'), ok: arcSample },
  { name: 'PAD-US parks', tools: ['Spot Finder', 'Coverage Check'], browser: true, type: 'json', url: `https://services.arcgis.com/v01gqwM5QqNysAAi/arcgis/rest/services/Manager_Name_PADUS/FeatureServer/0/query?where=${encodeURIComponent("State_Nm='OH' AND FeatClass IN ('Fee','Easement')")}&outFields=OBJECTID,Unit_Nm&returnGeometry=false&resultRecordCount=1&f=json`, ok: b => has(b.features?.length, 'no Ohio parks returned') },
  { name: 'Census state outlines', tools: ['Spot Finder', 'Coverage Check'], browser: true, type: 'json', url: `https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/0/query?where=${encodeURIComponent("STUSAB='OH'")}&outFields=NAME&returnGeometry=false&f=json`, ok: b => has(b.features?.length, 'Ohio not found') },
  { name: 'Census counties', tools: ['Spot Finder', 'Coverage Check'], browser: true, type: 'json', url: `https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/1/query?where=${encodeURIComponent("STATE='39'")}&outFields=NAME&returnGeometry=false&f=json`, ok: b => has(b.features?.length === 88, `${b.features?.length ?? 0} Ohio counties returned, not 88`) },
  { name: 'Statistics Canada boundaries', tools: ['Coverage Check, Canada'], browser: true, type: 'json', url: `https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Cartographic_boundary_files/MapServer/0/query?where=${encodeURIComponent("PRUID='35'")}&outFields=PRUID,PRENAME&returnGeometry=false&f=json`, ok: b => has(b.features?.length, 'Ontario not found') },
  { name: 'MycoView Canadian park files', tools: ['Coverage Check, Canada'], browser: true, type: 'json', url: `${RAW}/canada-parks/v1/AB/4801.json`, ok: b => has(b && typeof b === 'object', 'unexpected answer') },
  { name: 'OpenStreetMap parks (Overpass)', tools: ['Spot Finder', 'Coverage Check'], browser: true, anyOf: [overpass('https://overpass-api.de/api/interpreter'), overpass('https://overpass.private.coffee/api/interpreter')] },
  { name: 'SoilGrids', tools: ['Ecology Profile outside the US'], browser: true, type: 'json', url: `https://rest.isric.org/soilgrids/v2.0/properties/query?lon=${LON}&lat=${LAT}&property=phh2o&depth=0-5cm&value=mean`, ok: b => has(b.properties?.layers?.length, 'no soil layers') },
  { name: 'Terrain tiles', tools: ['Habitat Profiler'], browser: true, type: 'png', url: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/10/279/382.png', ok: img },
  // Base maps and the map library (loaded as images or scripts, which need no CORS header)
  { name: 'USGS topo map', tools: ['maps in six tools'], browser: true, image: true, type: 'png', url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/8/95/69', ok: img },
  { name: 'USGS satellite map', tools: ['Rain Pockets'], browser: true, image: true, type: 'png', url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/8/95/69', ok: img },
  { name: 'Esri maps (services)', tools: ['Rain Pockets'], browser: true, image: true, type: 'png', url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/8/95/69', ok: img },
  { name: 'Esri maps (server)', tools: ['Spot Finder', 'Coverage Check'], browser: true, image: true, type: 'png', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/8/95/69', ok: img },
  { name: 'Leaflet map library', tools: ['every map'], browser: true, image: true, type: 'text', url: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js', ok: b => has(b.length > 1e5, 'file is too short') },
  { name: 'Spreadsheet library (SheetJS)', tools: ['Survey Report Excel export'], browser: true, image: true, type: 'text', url: 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js', ok: b => has(b.length > 1e5, 'file is too short') },
];

// Hosts that appear in the tools only as links, credits or sign-in pages: nothing breaks in a tool if they are slow.
export const LINK_ONLY = ['schema.org', 'www.inaturalist.org', 'www.gbif.org', 'mycomap.org', 'landfire.gov'];
