"""Download NYC open data and write docs/data/*.json. Standard library only."""
import json
import sys
import time
import urllib.parse
import urllib.request
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from core import (BOROUGH_CODE, HORIZON, History, auc, block_key, calibrate, calibrator, fit_logistic,  # noqa: E402
                  is_utility, predict, top_share)

BASE = "https://data.cityofnewyork.us/resource/{}.json?{}"
PERMITS, PAVED, RATINGS = "tqtj-sjs8", "ffaf-8mrv", "6yyb-pb25"
EPOCH = date(2020, 1, 1)
OUT = Path(__file__).resolve().parents[1] / "docs" / "data"


def fetch(dataset, select, where, page=50000):
    rows, offset = [], 0
    while True:
        q = urllib.parse.urlencode({"$select": select, "$where": where, "$limit": page,
                                    "$offset": offset, "$order": ":id"})
        for attempt in range(5):
            try:
                with urllib.request.urlopen(BASE.format(dataset, q), timeout=180) as r:
                    got = json.load(r)
                break
            except Exception:
                if attempt == 4:
                    raise
                time.sleep(5 * 2 ** attempt)
        rows += got
        print(dataset, len(rows), flush=True)
        if len(got) < page:
            return rows
        offset += page


def day(iso):
    return (date.fromisoformat(iso[:10]) - EPOCH).days


def iso(d):
    return (EPOCH + timedelta(days=d)).isoformat()


def thin(coords, keep=5):
    if len(coords) > keep:
        step = (len(coords) - 1) / (keep - 1)
        coords = [coords[round(i * step)] for i in range(keep)]
    return [[round(x, 5), round(y, 5)] for x, y in coords]


def build(permit_rows, paved_rows, rating_rows, today):
    now = day(today)
    info = {}  # block -> latest rating record (name, geometry)
    for r in sorted(rating_rows, key=lambda r: r.get("inspection", "")):
        key = block_key(r.get("boroughname"), r.get("onstreetna"), r.get("fromstreet"), r.get("tostreetna"))
        geom = r.get("the_geom", {}).get("coordinates")
        score = float(r.get("systemrating") or 0)
        if key and geom and score > 0:
            info[key] = {"name": r.get("onstreetna", "").strip(), "a": r.get("fromstreet", "").strip(),
                         "b": r.get("tostreetna", "").strip(), "boro": r.get("boroughname", ""),
                         "rating": score, "inspected": day(r["inspection"]), "line": thin(geom[0])}

    permits, names = [], {}
    for p in permit_rows:
        key = block_key(p.get("boroughname"), p.get("onstreetname"), p.get("fromstreetname"), p.get("tostreetname"))
        start = p.get("issuedworkstartdate")
        if not key or not start:
            continue
        kind = p.get("permittypedesc", "")
        emerg = bool(p.get("emergencyissuedate")) or "EMERG" in kind.upper()
        who = p.get("permitteename", "UNKNOWN").strip()
        permits.append((key, day(start), is_utility(kind), emerg, names.setdefault(who, who)))
    hist = History(permits)
    recent_rows = [p for p in permit_rows if day(p.get("issuedworkstartdate") or "2000-01-01") >= now - 365]
    if recent_rows:
        matched = sum(1 for p in recent_rows if block_key(p.get("boroughname"), p.get("onstreetname"),
                      p.get("fromstreetname"), p.get("tostreetname"))) / len(recent_rows)
        if matched < 0.5:
            raise SystemExit(f"only {matched:.0%} of last year's permits map to a block; refusing to publish")

    paved = {}
    for r in paved_rows:
        key = block_key(BOROUGH_CODE.get(r.get("borough_code")), r.get("location_on_street"),
                        r.get("location_from_street"), r.get("location_to_street"))
        end = r.get("location_actual_paving_end_date")
        if key and end and day(end) <= now:
            paved[key] = max(paved.get(key, 0), day(end))

    # Cohorts with a complete one-year follow-up only.
    cohorts = {}
    for key, d in paved.items():
        year = (EPOCH + timedelta(days=d)).year
        if 2023 <= year and d + HORIZON <= now:
            cohorts.setdefault(year, []).append((key, d))

    years = sorted(cohorts)
    if len(years) < 2:
        raise SystemExit("need at least two complete paving years to back-test")
    train, tests = years[0], years[1:]

    def xy(year):
        X = [hist.features(k, d) for k, d in cohorts[year]]
        y = [1 if hist.cuts_after(k, d) else 0 for k, d in cohorts[year]]
        return X, y

    Xtr, ytr = xy(train)
    w = fit_logistic(Xtr, ytr)
    curve = calibrator([predict(w, x) for x in Xtr], ytr)  # training year only
    backtest = {"trainedOn": train, "years": []}
    model_wins = []
    for year in tests:
        X, y = xy(year)
        model = [predict(w, x) for x in X]
        count = [x[0] for x in X]
        row = {"year": year, "blocks": len(y), "recut": sum(y), "base": sum(y) / len(y),
               "modelAuc": auc(model, y), "countAuc": auc(count, y)}
        row["modelTop"], row["modelCaught"] = top_share(model, y)
        row["countTop"], row["countCaught"] = top_share(count, y)
        shown = [calibrate(curve, p) for p in model]
        row["reliability"] = []
        for lo, hi in ((0, .15), (.15, .3), (.3, .45), (.45, 1.01)):
            sel = [(p, t) for p, t in zip(shown, y) if lo <= p < hi]
            if sel:
                row["reliability"].append({"said": sum(p for p, _ in sel) / len(sel),
                                           "happened": sum(t for _, t in sel) / len(sel), "n": len(sel)})
        row["bins"] = []
        for label, lo, hi in (("0", 0, 0), ("1", 1, 1), ("2-3", 2, 3), ("4-7", 4, 7), ("8+", 8, 10**9)):
            sel = [t for x, t in zip(X, y) if lo <= round(2.718281828459045 ** x[0] - 1) <= hi]
            row["bins"].append({"label": label, "n": len(sel), "rate": sum(sel) / len(sel) if sel else 0})
        model_wins.append(row["modelAuc"] - row["countAuc"])
        backtest["years"].append(row)
    use_model = min(model_wins) > 0.005  # keep the simple count unless the model clearly beats it
    backtest["uses"] = "model" if use_model else "count"

    if use_model:
        def raw(key, asof):
            return predict(w, hist.features(key, asof))

        def score(key, asof):
            return calibrate(curve, raw(key, asof))
    else:
        rates = [b["rate"] for b in backtest["years"][0]["bins"]]

        def score(key, asof):
            n = round(2.718281828459045 ** hist.features(key, asof)[0] - 1)
            return rates[0 if n == 0 else 1 if n == 1 else 2 if n <= 3 else 3 if n <= 7 else 4]

    if not use_model:
        raw = score

    who_ids, who_list = {}, []

    def wid(who):
        if who not in who_ids:
            who_ids[who] = len(who_list)
            who_list.append(who)
        return who_ids[who]

    audit, total, recut, fast, by_who = [], 0, 0, 0, {}
    for year in tests:
        for key, d in cohorts[year]:
            cuts = hist.cuts_after(key, d)
            total += 1
            if cuts:
                recut += 1
                fast += cuts[0][0] - d <= 90
                for who in {c[3] for c in cuts}:
                    by_who[who] = by_who.get(who, 0) + 1
            b = info.get(key)
            if b:
                audit.append([b["name"], b["a"], b["b"], b["boro"], iso(d), b["line"],
                              [[c[0] - d, wid(c[3])] for c in cuts[:12]]])

    queue = []
    for key, b in info.items():
        if b["rating"] > 6 or b["inspected"] < day("2024-01-01") or paved.get(key, -1) >= b["inspected"]:
            continue
        recent = [r for r in hist.window(key, now - 365, now) if r[1] and not r[2]]
        ahead = [r for r in hist.window(key, now, now + 180) if r[1]]
        queue.append([b["name"], b["a"], b["b"], b["boro"], b["rating"], b["line"],
                      round(score(key, now), 3), len(recent), len(ahead),
                      sorted({wid(r[3]) for r in recent + ahead})[:6], round(raw(key, now), 5)])
    queue.sort(key=lambda q: (-q[10], q[4]))
    for q in queue:
        q.pop()

    summary = {
        "built": today, "cohortYears": tests, "paved": total, "recut": recut, "within90": fast,
        "mapped": len(audit), "queue": len(queue),
        "topCompanies": sorted(by_who.items(), key=lambda kv: -kv[1])[:8],
        "backtest": backtest,
        "sources": {"permits": PERMITS, "paving": PAVED, "ratings": RATINGS},
    }
    streets = {}
    for b in info.values():
        ends = (b["line"][0], b["line"][-1])
        streets.setdefault(b["boro"], []).append([c for pt in ends for c in pt])
    return summary, {"who": who_list, "audit": audit, "queue": queue}, streets


def main():
    today = date.today().isoformat()
    permits = fetch(PERMITS, "boroughname,onstreetname,fromstreetname,tostreetname,issuedworkstartdate,permittypedesc,emergencyissuedate,permitteename",
                    "permitseriesshortdesc='STREET OPENING PERMIT' AND issuedworkstartdate>='2022-01-01'")
    paved = fetch(PAVED, "borough_code,location_on_street,location_from_street,location_to_street,location_actual_paving_end_date",
                  "project_type='Block' AND location_actual_paving_end_date>='2023-01-01'")
    ratings = fetch(RATINGS, "boroughname,onstreetna,fromstreet,tostreetna,systemrating,inspection,the_geom",
                    "inspection>='2021-01-01'", page=20000)
    summary, blocks, streets = build(permits, paved, ratings, today)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "summary.json").write_text(json.dumps(summary, indent=1))
    (OUT / "blocks.json").write_text(json.dumps(blocks, separators=(",", ":")))
    (OUT / "streets.json").write_text(json.dumps(streets, separators=(",", ":")))
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
