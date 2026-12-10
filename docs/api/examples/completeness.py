"""How complete is a survey's species list? Sample coverage and Chao2 from the MycoView API.

Standard library only. Input: a CSV with one row per record and columns `unit` (a sampling unit, e.g. a date or
"observer|date") and `taxon`. Usage:
    python3 completeness.py records.csv
    python3 completeness.py                      # runs on a small built-in example
"""
import csv
import json
import os
import sys
import urllib.request
from collections import defaultdict

API = os.environ.get("MYCOVIEW_API", "https://mycoview.com/api/v1")


def visits_from_csv(path):
    units = defaultdict(set)
    with open(path, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            units[row["unit"]].add(row["taxon"].strip())
    return [sorted(v - {""}) for v in units.values()]


if len(sys.argv) > 1:
    visits = visits_from_csv(sys.argv[1])
else:  # 12 visit-days, made up for the example
    visits = [["a", "b", "c"], ["a", "d"], ["a", "b"], ["e"], ["a", "f", "g"], ["a", "b", "h"],
              ["i"], ["a", "c"], ["a", "j"], ["a", "b", "k"], ["a"], ["a", "c", "l"]]

body = {"id": "my survey", "visits": visits, "targets": [0.9], "curve": {"knots": 12}}
req = urllib.request.Request(API + "/ecology/completeness", data=json.dumps(body).encode(),
                             headers={"content-type": "application/json", "user-agent": "mycoview-example/1"})
try:
    res = json.load(urllib.request.urlopen(req, timeout=60))
except urllib.error.HTTPError as e:
    p = json.load(e)
    raise SystemExit(f"{p['status']} {p['code']}: {p['detail']} {p.get('errors', '')}")

r = res["results"]
c, ch = r["counts"], r["chao2"]
print(f"{c['sampling_units']} sampling units, {c['taxa_observed']} taxa ({c['singletons']} singletons, {c['doubletons']} doubletons)")
print(f"Sample coverage: {r['sample_coverage']['estimate']:.3f}")
print(f"Chao2: {ch['estimate']:.1f} (95% CI {ch['ci_lower']:.1f} to {ch['ci_upper']:.1f}; form: {ch['form']})")
if r["effort_to_target"]:
    t = r["effort_to_target"]["0.9"]
    print(f"Units needed for 90% coverage: {t['total_sampling_units']:.1f} in total ({t['additional_sampling_units']:.1f} more)")
for w in res["warnings"]:
    print("WARNING", w["code"], "-", w["message"])
print(f"\nmethod {res['tool']['method_version']}; api {res['api_version']}; build {res['reproducibility']['build_commit']}")
