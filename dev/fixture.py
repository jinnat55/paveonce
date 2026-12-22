"""SYNTHETIC grid for layout work only. Writes to dev/site/, never to docs/data."""
import json, random, shutil, sys
from datetime import date, timedelta
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "pipeline"))
import build  # noqa: E402

random.seed(7)
permits, paved, ratings = [], [], []
st = lambda d: (date(2022, 1, 1) + timedelta(days=d)).isoformat()
for row in range(46):
    for col in range(40):
        on, a, b = (f"SAMPLE {row} ST", f"{col} AVE", f"{col + 1} AVE")
        x, y = -73.99 + col * .0026 + row * .0004, 40.63 + row * .00095 - col * .0001
        names = {"boroughname": "Brooklyn", "onstreetname": on, "fromstreetname": a, "tostreetname": b}
        heat = random.random() ** 2 * (1.6 if (row // 6 + col // 7) % 3 == 0 else .6)
        for d in range(0, 1800, 45):
            if random.random() < heat * .12:
                permits.append({**names, "permittypedesc": "REPAIR GAS", "issuedworkstartdate": st(d),
                                "permitteename": f"SAMPLE UTILITY {random.randint(1, 4)}"})
        if random.random() < .4:
            paved.append({"borough_code": "B", "location_on_street": on, "location_from_street": a,
                          "location_to_street": b, "location_actual_paving_end_date": st(random.randint(400, 1440))})
        ratings.append({"boroughname": "Brooklyn", "onstreetna": on, "fromstreet": a, "tostreet": b, "tostreetna": b,
                        "systemrating": str(random.randint(2, 10)), "inspection": "2026-10-01",
                        "the_geom": {"coordinates": [[[x, y], [x + .0026, y - .0001]]]}})
summary, blocks, streets = build.build(permits, paved, ratings, "2026-12-23")
summary["sample"] = True
site = root / "dev" / "site"
shutil.rmtree(site, ignore_errors=True)
shutil.copytree(root / "docs", site)
(site / "data").mkdir(exist_ok=True)
(site / "data" / "summary.json").write_text(json.dumps(summary))
(site / "data" / "blocks.json").write_text(json.dumps(blocks))
(site / "data" / "streets.json").write_text(json.dumps(streets))
print(len(blocks["audit"]), len(blocks["queue"]))
