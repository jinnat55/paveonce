"""Synthetic inputs: these check the logic, they are not results."""
import random
import sys
import unittest
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline"))
import build  # noqa: E402
from core import History, auc, block_key, calibrate, calibrator, fit_logistic, is_utility, predict, top_share  # noqa: E402

K = ("313980", "336930", "375430")


class Core(unittest.TestCase):
    def test_block_key_ignores_cross_order_spacing_and_rejects_points(self):
        self.assertEqual(block_key("Brooklyn", "AVENUE  H ", "EAST 1 ST", "EAST 2 ST"),
                         block_key("BROOKLYN", "avenue h", "East 2 St", "East 1 St"))
        self.assertIsNone(block_key("Brooklyn", "AVENUE H", "EAST 1 ST", ""))
        self.assertIsNone(block_key("Brooklyn", "AVENUE H", "EAST 1 ST", "EAST 1 ST"))

    def test_classification(self):
        self.assertTrue(is_utility("REPAIR GAS - PROTECTED"))
        self.assertTrue(is_utility("MICRO TRENCHING - PROTECTED"))
        for t in ("TREE PITS - PROTECTED", "REGRADE HARDWARE", "OPEN PROTECTED SIDEWALK FOR FOUNDATION"):
            self.assertFalse(is_utility(t), t)

    def test_cut_window_skips_grace_emergency_and_late(self):
        h = History([(K, 103, True, False, "a"), (K, 150, True, True, "b"),
                     (K, 200, True, False, "c"), (K, 465, True, False, "d"), (K, 466, True, False, "e")])
        self.assertEqual([r[3] for r in h.cuts_after(K, 100)], ["c", "d"])

    def test_features_never_see_the_future(self):
        past = [(K, 90, True, False, "a")]
        future = past + [(K, 100, True, False, "b"), (K, 300, True, False, "c")]
        self.assertEqual(History(past).features(K, 100), History(future).features(K, 100))

    def test_auc_and_top_share(self):
        self.assertEqual(auc([0.9, 0.8, 0.2, 0.1], [1, 1, 0, 0]), 1.0)
        self.assertEqual(auc([1, 1, 1, 1], [1, 0, 1, 0]), 0.5)
        self.assertEqual(top_share([9, 8, 1, 0], [1, 0, 0, 1], 0.5), (0.5, 0.5))

    def test_logistic_learns_direction(self):
        random.seed(1)
        X = [[random.random()] for _ in range(400)]
        y = [1 if random.random() < x[0] else 0 for x in X]
        w = fit_logistic(X, y)
        self.assertGreater(predict(w, [0.9]), predict(w, [0.1]) + 0.4)


    def test_calibration_is_monotone_and_matches_observed_rates(self):
        random.seed(3)
        scores = [random.random() for _ in range(4000)]
        y = [1 if random.random() < s / 2 else 0 for s in scores]  # raw score is 2x too confident
        curve = calibrator(scores, y)
        rates = [r for _, r in curve]
        self.assertEqual(rates, sorted(rates))
        self.assertAlmostEqual(calibrate(curve, 0.8), 0.4, delta=0.08)
        self.assertEqual(calibrate(curve, 5), rates[-1])


class Ties(unittest.TestCase):
    def test_calibration_keeps_tied_scores_together(self):
        curve = calibrator([0.1] * 900 + [0.9] * 100, ([1] + [0] * 9) * 100)
        self.assertAlmostEqual(curve[0][1], 0.1, delta=0.001)


class EndToEnd(unittest.TestCase):
    def test_build(self):
        random.seed(2)
        permits, paved, ratings = [], [], []

        def stamp(d):
            return (date(2022, 1, 1) + timedelta(days=d)).isoformat()

        for i in range(200):
            names = {"onstreetname": f"STREET {i}", "fromstreetname": "A ST", "tostreetname": "B ST", "boroughname": "Brooklyn"}
            busy = i % 3 == 0
            for year in (0, 1, 2):
                if busy:
                    permits.append({**names, "permittypedesc": "REPAIR GAS", "permitteename": "X",
                                    "issuedworkstartdate": stamp(year * 365 + random.randint(0, 300))})
            end = stamp(365 * (1 + i % 2) + 150)
            paved.append({"borough_code": "B", "location_on_street": f"STREET {i}", "location_from_street": "B ST",
                          "location_to_street": "A ST", "location_actual_paving_end_date": end})
            ratings.append({"boroughname": "Brooklyn", "fromstreet": "A ST", "tostreetna": "B ST", "systemrating": "3",
                            "inspection": "2026-01-01", "onstreetna": f"STREET {i}",
                            "the_geom": {"coordinates": [[[-73.9, 40.7], [-73.901, 40.701]]]}})
        summary, blocks, streets = build.build(permits, paved, ratings, "2026-12-23")
        self.assertEqual(summary["paved"], 100)
        self.assertEqual(len(streets["Brooklyn"]), 200)
        self.assertEqual(summary["backtest"]["trainedOn"], 2023)
        self.assertTrue(blocks["audit"] and blocks["queue"])
        self.assertGreaterEqual(blocks["queue"][0][6], blocks["queue"][-1][6])


if __name__ == "__main__":
    unittest.main()
