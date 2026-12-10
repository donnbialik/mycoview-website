"""Describe the mapped vegetation and soil at collection sites with the MycoView API.

Standard library only (Python 3.8+). Usage:
    python3 site_characterization.py                 # uses the example points below
    MYCOVIEW_API=http://localhost:8788/api/v1 python3 site_characterization.py

Uses POST so coordinates stay out of URLs and logs. Prints a table and every warning: read them.
"""
import json
import os
import urllib.request

API = os.environ.get("MYCOVIEW_API", "https://mycoview.com/api/v1")

points = [  # id, lat, lon, coordinate uncertainty in metres (e.g. iNaturalist positional accuracy)
    {"id": "site A", "lat": 41.2213, "lon": -81.5797, "uncertainty_m": 8},
    {"id": "site B", "lat": 39.4329, "lon": -82.5765, "uncertainty_m": 15},
]


def post(path, body):
    req = urllib.request.Request(
        API + path,
        data=json.dumps(body).encode(),
        headers={"content-type": "application/json", "user-agent": "mycoview-example/1 (your contact here)"},
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:  # RFC 9457 problem details
        problem = json.load(e)
        raise SystemExit(f"{problem['status']} {problem['code']}: {problem['detail']} {problem.get('errors', '')}")


res = post("/ecology/sites", {"points": points})
print(f"{res['tool']['name']} · method {res['tool']['method_version']} · validation: {res['tool']['validation_status']}\n")
for r in res["results"]:
    veg, soil = r["vegetation"], r["soil"]
    top = (soil.get("components") or [{}])[0]
    print(f"{r['id']:8} vegetation [{veg['status']}]: {veg.get('name')}")
    print(f"{'':8} soil       [{soil['status']}]: {soil.get('mapunit')} (major component {top.get('name')}, "
          f"{top.get('percent')}%, {top.get('drainage')}, surface pH {top.get('phSurface')})")
for w in res["warnings"]:
    print("WARNING", w["code"], "-", w["message"])
print("\nWhat this does not mean:")
for line in res["interpretation"]["does_not_mean"]:
    print(" -", line)
for s in res["provenance"]["sources"]:
    print(f"Source: {s['name']} ({s['version']}), {s['license']}; retrieved {s['retrieved_at']}")
