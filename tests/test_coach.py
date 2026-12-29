"""Unit tests for app/services/coach.py. Stdlib only:  python -m unittest discover tests

Uses a made-up program; the real one lives in the server DB, never in the repo.
"""
import copy
import unittest

from app.services import coach

CFG = {
    "training_maxes": {"squat": 400, "bench": 250, "deadlift": 450},
    "warmups": [[40, 5], [50, 5], [60, 3]],
    "schemes": {
        "A": {"warmups": True, "work": [[65, 5], [75, 5], [85, 5]]},
        "B": {"warmups": True, "work": [[70, 3], [80, 3], [90, 3]]},
        "C": {"warmups": True, "work": [[75, 5], [85, 3], [95, 1]]},
        "deload": {
            "warmups": False, "work": [[40, 5], [50, 5], [60, 5]],
            "skip": ["Leg Raise"], "accessory_sets": {"Belt Squat": 2, "Pallof Press": 2},
            "expected_sets": {"squat": 5, "deadlift": 8},
        },
    },
    "days": {
        "squat": {
            "focus": "Squat", "main": {"name": "Back Squat", "tm": "squat"}, "expected_sets": 13,
            "accessories": [
                {"name": "Belt Squat", "tm": "squat", "pct": 41, "sets": 4, "reps": 10},
                {"name": "Leg Raise", "tm": None, "pct": 0, "sets": 3, "reps": 12},
            ],
        },
        "deadlift": {
            "focus": "Deadlift", "main": {"name": "Deadlift", "tm": "deadlift"}, "expected_sets": 12,
            "accessories": [
                {"name": "Deficit Deadlift", "tm": "deadlift", "pct": 70, "sets": 3, "reps": 5},
                {"name": "Pallof Press", "tm": "deadlift", "pct": 4, "sets": 3, "reps": 10},
            ],
        },
        "upper": {
            "focus": "Upper", "main": None, "expected_sets": 3,
            "accessories": [
                {"name": "Triceps Extension", "tm": "bench", "pct": 10.5, "sets": 3, "reps": 8},
            ],
        },
    },
}

WEEK = [("squat", "Monday"), ("deadlift", "Wednesday"), ("upper", "Friday")]


def logged(week, lift_name, percent, prescribed, reps, rpe, actual=0):
    sets = [{"percent": percent, "target_reps": 5, "prescribed_weight": prescribed,
             "actual_weight": actual, "reps": reps, "RPE": rpe}]
    return (week, {"week": week, "days": [{"day": "Mon", "exercises": [{"name": lift_name, "sets": sets}]}]})


class GeneratorTests(unittest.TestCase):
    def test_normal_week_counts_weights_and_zeros(self):
        w = coach.build_week(CFG, 3, "A", WEEK)
        self.assertEqual([c["sets"] for c in coach.set_counts(w)], [13, 12, 3])
        squat = w["days"][0]["exercises"][0]["sets"]
        self.assertEqual([s["prescribed_weight"] for s in squat], [160.0, 200.0, 240.0, 260.0, 300.0, 340.0])
        tri = w["days"][2]["exercises"][0]["sets"][0]
        self.assertEqual((tri["percent"], tri["prescribed_weight"]), (10.5, 26.25))
        for d in w["days"]:
            for e in d["exercises"]:
                for s in e["sets"]:
                    self.assertEqual((s["actual_weight"], s["reps"], s["RPE"]), (0, 0, 0))
                    self.assertEqual(set(s), {"percent", "target_reps", "prescribed_weight", "actual_weight", "reps", "RPE"})

    def test_scheme_defined_deload_is_checked(self):
        w = coach.build_week(CFG, 10, "deload", [("squat", "Mon"), ("deadlift", "Wed")])
        self.assertEqual([c["sets"] for c in coach.set_counts(w)], [5, 8])
        self.assertNotIn("Leg Raise", [e["name"] for e in w["days"][0]["exercises"]])

    def test_wrong_set_count_is_rejected(self):
        cfg = copy.deepcopy(CFG)
        cfg["days"]["squat"]["accessories"][0]["sets"] = 5
        with self.assertRaisesRegex(coach.CoachError, "14 sets, expected 13"):
            coach.build_week(cfg, 3, "A", WEEK)
        self.assertTrue(coach.validate_program_config(cfg))

    def test_one_off_trim_skips_count_check(self):
        w = coach.build_week(CFG, 6, "A", [("squat", "Sun")], skip=["Leg Raise"], sets_override={"Belt Squat": 3})
        self.assertEqual(coach.set_counts(w)[0]["sets"], 9)

    def test_misspelled_trim_is_rejected(self):
        with self.assertRaisesRegex(coach.CoachError, "Belt Sqaut"):
            coach.build_week(CFG, 6, "A", [("squat", "Sun")], sets_override={"Belt Sqaut": 3})

    def test_pallof_must_follow_deficit(self):
        cfg = copy.deepcopy(CFG)
        cfg["days"]["deadlift"]["accessories"].reverse()
        with self.assertRaisesRegex(coach.CoachError, "Pallof"):
            coach.build_week(cfg, 3, "A", WEEK)

    def test_unknown_day_and_scheme(self):
        with self.assertRaises(coach.CoachError):
            coach.build_week(CFG, 3, "Z", WEEK)
        with self.assertRaises(coach.CoachError):
            coach.build_week(CFG, 3, "A", [("legs", "Mon")])

    def test_valid_config_has_no_errors(self):
        self.assertEqual(coach.validate_program_config(CFG), [])


class TrendTests(unittest.TestCase):
    def test_top_set_e1rm_and_scheme(self):
        rows = coach.top_sets(CFG, [logged(3, "Back Squat", 85, 340, "6", "9", actual="345")])
        r = rows[0]
        self.assertEqual((r["lift"], r["scheme"], r["tm_used"], r["weight"], r["weight_source"]),
                         ("squat", "A", 400.0, 345.0, "actual"))
        self.assertEqual(r["e1rm"], round(345 * (1 + (6 + 1) / 30), 1))

    def test_unlogged_top_set(self):
        r = coach.top_sets(CFG, [logged(3, "Deadlift", 85, 382.5, 0, 0)])[0]
        self.assertFalse(r["logged"])
        self.assertIsNone(r["e1rm"])

    def test_tm_bump_when_whole_wave_beats_tm(self):
        programs = [
            logged(3, "Deadlift", 85, 382.5, 9, 8.5),
            logged(4, "Deadlift", 90, 405, 7, 9),
            logged(5, "Deadlift", 95, 427.5, 4, 9),
        ]
        s = coach.tm_suggestions(CFG, coach.top_sets(CFG, programs))
        self.assertEqual((s["deadlift"]["status"], s["deadlift"]["suggested_tm"]), ("bump", 460))
        self.assertEqual(s["deadlift"]["wave_weeks"], [3, 4, 5])
        self.assertIsNone(s["deadlift"]["warning"])
        self.assertEqual(s["squat"]["status"], "no completed wave")

    def test_wave_already_applied_is_not_bumped_again(self):
        programs = [
            logged(3, "Deadlift", 85, 382.5, 9, 8.5),
            logged(4, "Deadlift", 90, 405, 7, 9),
            logged(5, "Deadlift", 95, 427.5, 4, 9),
        ]
        cfg = copy.deepcopy(CFG)
        cfg["training_maxes"]["deadlift"] = 460  # bumped after that wave
        s = coach.tm_suggestions(cfg, coach.top_sets(cfg, programs))["deadlift"]
        self.assertEqual((s["status"], s["suggested_tm"], s["warning"]), ("already adjusted", 460, None))

    def test_tm_borderline(self):
        programs = [
            logged(3, "Back Squat", 85, 340, 5, 10),   # e1RM 396.7 < 400
            logged(4, "Back Squat", 90, 360, 4, 9),
            logged(5, "Back Squat", 95, 380, 2, 8.5),
        ]
        s = coach.tm_suggestions(CFG, coach.top_sets(CFG, programs))["squat"]
        self.assertEqual((s["status"], s["suggested_tm"], s["amraps_beating_tm"]), ("borderline", 400, 2))


if __name__ == "__main__":
    unittest.main()
