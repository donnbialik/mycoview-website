"""Live soil job: newest NASA SPoRT-LIS analysis (public, hourly) -> 10-40 cm soil moisture as a percentile of normal for this
month at every 3 km cell -> small PNG tiles the app can read for any spot.  Writes into ./out/soil/.
Percentile 0-100 is stored as the pixel value (grayscale); 255 = no data (water, outside the US)."""
import json, os, sys, time, urllib.request, datetime as dt, numpy as np, eccodes, zlib, struct
BASE = 'https://nssrgeo.ndc.nasa.gov/SPoRT/modeling/lis/conus3km/nwp/'
CLIM = 'https://github.com/mycogeeky/mycoview-website/releases/download/soil-climatology/clim_{m:02d}.npz'
get = lambda u, t=180: urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'MycoView Rain Pockets (mycoview.com)'}), timeout=t).read()
now = dt.datetime.now(dt.timezone.utc)
names = [x['filename'] for x in json.loads(get(BASE + '?format=json'))['directory_listing'] if x['filename'].startswith('sportlis_conus3km_model_')]
def when(n): return dt.datetime.strptime(n[24:37], '%Y%m%d_%H%M').replace(tzinfo=dt.timezone.utc)
past = sorted([n for n in names if when(n) <= now], key=when)           # files dated in the future are not analyses; skip them
if not past: sys.exit('no current file')
name = past[-1]; valid = when(name); print('using', name)
data = get(BASE + name, 600)
# find the 10-40 cm volumetric soil moisture message
v = None; off = 0
while off < len(data):
    g = eccodes.codes_new_from_message(data[off:]); n = eccodes.codes_get_message_size(g)
    if eccodes.codes_get(g, 'shortName') == 'soilw' and eccodes.codes_get(g, 'scaledValueOfFirstFixedSurface') == 10:
        v = eccodes.codes_get_values(g); ni, nj = eccodes.codes_get(g, 'Ni'), eccodes.codes_get(g, 'Nj')
        la0, lo0 = eccodes.codes_get(g, 'latitudeOfFirstGridPointInDegrees'), eccodes.codes_get(g, 'longitudeOfFirstGridPointInDegrees')
        dla, dlo = eccodes.codes_get(g, 'jDirectionIncrementInDegrees'), eccodes.codes_get(g, 'iDirectionIncrementInDegrees')
    eccodes.codes_release(g); off += n
    if v is not None: break
if v is None: sys.exit('soil layer not found')
lo0 = lo0 - 360 if lo0 > 180 else lo0
V = v.reshape(nj, ni); bad = (V >= 9999) | (V < 0) | (V > 1)
X = np.round(V * 400)                                                   # same units as the climatology
Z = np.load(__import__('io').BytesIO(get(CLIM.format(m=valid.month), 600))); Q = Z['q'].astype(np.float32); L = Z['levels'].astype(np.float32)
Q[Q == 255] = np.nan
# percentile by linear interpolation between the stored levels; below the 5th / above the 95th taper to 0 / 100
P = np.full(V.shape, np.nan, np.float32)
lo = np.concatenate([[0], L]); qs = np.concatenate([np.zeros((1,) + V.shape, np.float32), Q]); qs[0] = np.nan_to_num(Q[0]) - (np.nan_to_num(Q[1]) - np.nan_to_num(Q[0]))
for k in range(len(lo) - 1):
    a, b = qs[k], qs[k + 1]; m = (X >= a) & (X < b) & np.isnan(P)
    P[m] = lo[k] + (lo[k + 1] - lo[k]) * (X[m] - a[m]) / np.maximum(b[m] - a[m], 1)
top = np.isnan(P) & (X >= Q[-1]); P[top] = (95 + 5 * np.clip((X - Q[-1]) / np.maximum(Q[-1] - Q[-2], 1), 0, 1))[top]
P[np.isnan(P) & (X < qs[0])] = 0
P[bad | np.isnan(Q[5])] = np.nan
img = np.where(np.isnan(P), 255, np.clip(np.round(P), 0, 100)).astype(np.uint8)
def png(a):
    raw = b''.join(b'\x00' + a[r].tobytes() for r in range(a.shape[0]))
    ch = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', a.shape[1], a.shape[0], 8, 0, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw, 9)) + ch(b'IEND', b'')
# tiles of 5 x 5 degrees, north at the top. Tile key = south-west corner, e.g. 40_-85 covers 40-45 N, 85-80 W
TILE = 5; per = int(round(TILE / dla)); os.makedirs('out/soil/latest/t', exist_ok=True); tiles = []
lat_n = la0 + dla * np.arange(nj); lon_n = lo0 + dlo * np.arange(ni)
for s in range(int(np.floor(lat_n[0] / TILE)) * TILE, int(np.ceil(lat_n[-1])), TILE):
    for w in range(int(np.floor(lon_n[0] / TILE)) * TILE, int(np.ceil(lon_n[-1])), TILE):
        r = np.where((lat_n >= s) & (lat_n < s + TILE))[0]; c = np.where((lon_n >= w) & (lon_n < w + TILE))[0]
        if not len(r) or not len(c): continue
        t = img[np.ix_(r, c)][::-1]                                     # north up
        if (t == 255).all(): continue
        open(f'out/soil/latest/t/{s}_{w}.png', 'wb').write(png(np.ascontiguousarray(t))); tiles.append({'key': f'{s}_{w}', 'north': round(float(lat_n[r[-1]]), 4), 'west': round(float(lon_n[c[0]]), 4), 'rows': len(r), 'cols': len(c)})
meta = {'source': 'NASA SPoRT-LIS 3 km (doi:10.5067/SPORT/LIS/DATA101), soil moisture 10-40 cm', 'valid_utc': valid.strftime('%Y-%m-%dT%H:%MZ'),
        'made_utc': now.strftime('%Y-%m-%dT%H:%MZ'), 'value': 'percentile of normal for this month (2015-2025), 0-100; 255 = no data',
        'grid': {'step_deg': dla, 'tile_deg': TILE, 'note': 'tile key = south-west corner of the 5-degree box; pixel (row, col) centre = (north - row*step, west + col*step); row 0 is the north edge'},
        'tiles': tiles}
json.dump(meta, open('out/soil/latest/meta.json', 'w'), indent=1)
# keep a daily snapshot (the run closest to 12Z) for trend views; the publish step keeps the last 14
if valid.hour in (10, 11, 12, 13, 14):
    import shutil; shutil.copytree('out/soil/latest', f'out/soil/{valid:%Y%m%d}', dirs_exist_ok=True)
ok = img[img != 255]; print('valid', meta['valid_utc'], '| tiles', len(tiles), '| land cells', ok.size, '| median percentile', int(np.median(ok)))
