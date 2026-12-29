"""Coach logic: build tracker weeks from the program config and summarise logged results.

Pure Python (no DB/FastAPI imports) so it can be unit-tested without the app stack.
The program config is the JSON stored under the "program" coach document:

  {"training_maxes": {"squat": 400, "bench": 250, "deadlift": 450},
   "tm_increments": {"squat": 10, "bench": 5, "deadlift": 10},
   "warmups": [[40, 5], [50, 5], [60, 3]],
   "schemes": {"A": {"warmups": true, "work": [[65, 5], [75, 5], [85, 5]]}, ...},
   "days": {"squat": {"focus": "...", "main": {"name": "Back Squat", "tm": "squat"} | null,
                      "expected_sets": 24,
                      "accessories": [{"name", "tm", "pct", "sets", "reps", "fixed_weight"?}]}}}

A scheme may also carry "skip" (exercise names), "accessory_sets" ({name: sets}) and
"expected_sets" ({day key: total sets}) to define a trimmed week such as a deload.
"""

TM_KEYS = ("squat", "bench", "deadlift")
DEFAULT_TM_INCREMENTS = {"squat": 10, "bench": 5, "deadlift": 10}


class CoachError(ValueError):
    pass


# ─── Generator ───

def pct_out(p):
    """Whole-number percents stay ints; decimal exceptions (11.5, 5.75...) stay floats."""
    return int(p) if float(p).is_integer() else p


def raw_weight(tms, tm, pct, fixed=None):
    if fixed is not None:
        return fixed
    if tm is None:
        return 0
    return round(tms[tm] * pct / 100, 2)


def make_set(pct, reps, weight):
    return {
        "percent": pct_out(pct),
        "target_reps": reps,
        "prescribed_weight": weight,
        "actual_weight": 0,
        "reps": 0,
        "RPE": 0,
    }


def main_lift(cfg, spec, scheme, tms):
    rows = list(cfg["warmups"]) if scheme["warmups"] else []
    rows += scheme["work"]
    return {
        "name": spec["name"],
        "sets": [make_set(p, r, raw_weight(tms, spec["tm"], p)) for p, r in rows],
    }


def accessory(a, tms, sets_override):
    n = sets_override.get(a["name"], a["sets"])
    w = raw_weight(tms, a["tm"], a["pct"], a.get("fixed_weight"))
    return {"name": a["name"], "sets": [make_set(a["pct"], a["reps"], w) for _ in range(n)]}


def build_week(cfg, week, scheme_name, day_labels, tms=None, skip=(), sets_override=None):
    """day_labels: [(day key, label)], e.g. [("squat", "Monday"), ("bench", "Tuesday")]."""
    if scheme_name not in cfg["schemes"]:
        raise CoachError(f"unknown scheme {scheme_name!r}; choose from {list(cfg['schemes'])}")
    scheme = cfg["schemes"][scheme_name]
    tms = dict(cfg["training_maxes"], **(tms or {}))

    one_off = bool(skip) or bool(sets_override)
    known = {a["name"] for spec in cfg["days"].values() for a in spec["accessories"]}
    unknown = sorted((set(skip) | set(sets_override or {})) - known)
    if unknown:
        raise CoachError(f"unknown exercise name(s): {', '.join(unknown)}")
    skip = set(scheme.get("skip", [])) | set(skip)
    sets_override = dict(scheme.get("accessory_sets", {}), **(sets_override or {}))

    days_out = []
    for key, label in day_labels:
        if key not in cfg["days"]:
            raise CoachError(f"unknown day key {key!r}; choose from {list(cfg['days'])}")
        spec = cfg["days"][key]
        exercises = []
        if spec["main"]:
            exercises.append(main_lift(cfg, spec["main"], scheme, tms))
        for a in spec["accessories"]:
            if a["name"] in skip:
                continue
            exercises.append(accessory(a, tms, sets_override))
        day = {"day": label, "focus": spec["focus"], "exercises": exercises}
        validate_day(day, expected_sets(spec, key, scheme, one_off))
        days_out.append(day)
    return {"week": week, "days": days_out}


def expected_sets(spec, key, scheme, one_off):
    """Set count a day must hit, or None when the week is a one-off trim with no reference."""
    if one_off:
        return None
    if "expected_sets" in scheme:
        return scheme["expected_sets"].get(key)
    if scheme["warmups"]:
        return spec["expected_sets"]
    return None


def validate_day(day, expected):
    n = sum(len(e["sets"]) for e in day["exercises"])
    if expected is not None and n != expected:
        raise CoachError(f"{day['day']}: {n} sets, expected {expected}")
    names = [e["name"] for e in day["exercises"]]
    if len(names) != len(set(names)):
        raise CoachError(f"{day['day']}: duplicate exercise names")
    for e in day["exercises"]:
        for s in e["sets"]:
            for k in ("actual_weight", "reps", "RPE"):
                if s[k] != 0:
                    raise CoachError(f"{day['day']} / {e['name']}: {k} must be 0")
            for k in ("percent", "target_reps", "prescribed_weight"):
                if not isinstance(s[k], (int, float)) or isinstance(s[k], bool):
                    raise CoachError(f"{day['day']} / {e['name']}: {k} must be a number")
    # Pallof press must directly follow deficit deadlift (superset)
    if "Deficit Deadlift" in names and "Pallof Press" in names:
        if names[names.index("Deficit Deadlift") + 1:][:1] != ["Pallof Press"]:
            raise CoachError(f"{day['day']}: Pallof Press must directly follow Deficit Deadlift")


def set_counts(week_data):
    return [
        {"day": d["day"], "focus": d["focus"], "sets": sum(len(e["sets"]) for e in d["exercises"])}
        for d in week_data["days"]
    ]


def validate_program_config(cfg):
    """Shape check plus a trial build of every scheme over every day."""
    if not isinstance(cfg, dict):
        return ["program config must be an object"]
    errors = []
    tms = cfg.get("training_maxes")
    if not isinstance(tms, dict) or any(not _is_num(tms.get(k)) for k in TM_KEYS):
        errors.append("training_maxes must have numeric squat, bench and deadlift")
    if not isinstance(cfg.get("warmups"), list):
        errors.append("warmups must be a list of [percent, reps]")
    if not isinstance(cfg.get("schemes"), dict) or not cfg["schemes"]:
        errors.append("schemes must be a non-empty object")
    if not isinstance(cfg.get("days"), dict) or not cfg["days"]:
        errors.append("days must be a non-empty object")
    if errors:
        return errors

    for key, spec in cfg["days"].items():
        if not isinstance(spec, dict) or not isinstance(spec.get("focus"), str):
            errors.append(f"days.{key} needs a focus string")
            continue
        main = spec.get("main")
        if main is not None and (not isinstance(main, dict) or main.get("tm") not in TM_KEYS):
            errors.append(f"days.{key}.main needs a name and a tm of squat/bench/deadlift")
        for i, a in enumerate(spec.get("accessories") or []):
            missing = [f for f in ("name", "tm", "pct", "sets", "reps") if f not in a]
            if missing:
                errors.append(f"days.{key}.accessories[{i}] missing {', '.join(missing)}")
            elif a["tm"] is not None and a["tm"] not in TM_KEYS:
                errors.append(f"days.{key}.accessories[{i}].tm must be squat/bench/deadlift or null")
    if errors:
        return errors

    all_days = [(key, key) for key in cfg["days"]]
    for name in cfg["schemes"]:
        try:
            build_week(cfg, 0, name, all_days)
        except (CoachError, KeyError, TypeError) as exc:
            errors.append(f"scheme {name}: {exc}")
    return errors


# ─── Results / trends ───

def _is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _num(v):
    """Logged tracker values are numbers or strings; 0 and blanks mean not logged."""
    if _is_num(v):
        return v or None
    try:
        f = float(str(v).strip())
    except (TypeError, ValueError):
        return None
    return f or None


def e1rm(weight, reps, rpe):
    """weight * (1 + (reps + RIR) / 30) with RIR = 10 - RPE; a missing RPE counts as RIR 0."""
    rir = 10 - rpe if rpe else 0
    return round(weight * (1 + (reps + rir) / 30), 1)


def infer_scheme(cfg, top_percent):
    for name, scheme in cfg["schemes"].items():
        if scheme["work"] and scheme["work"][-1][0] == top_percent:
            return name
    return None


def top_sets(cfg, programs):
    """programs: [(week, json_data)]. Returns the last (AMRAP) set of each main lift per week."""
    main_lifts = {
        spec["main"]["name"]: spec["main"]["tm"]
        for spec in cfg["days"].values() if spec.get("main")
    }
    rows = []
    for week, data in sorted(programs, key=lambda p: p[0]):
        for day in (data or {}).get("days") or []:
            for ex in day.get("exercises") or []:
                lift = main_lifts.get(ex.get("name"))
                if not lift or not ex.get("sets"):
                    continue
                top = ex["sets"][-1]
                percent = _num(top.get("percent"))
                prescribed = _num(top.get("prescribed_weight"))
                reps = _num(top.get("reps"))
                actual = _num(top.get("actual_weight"))
                rpe = _num(top.get("RPE"))
                weight = actual or prescribed
                row = {
                    "week": week,
                    "day": day.get("day"),
                    "lift": lift,
                    "scheme": infer_scheme(cfg, percent),
                    "percent": percent,
                    "target_reps": _num(top.get("target_reps")),
                    "tm_used": round(prescribed * 100 / percent, 1) if prescribed and percent else None,
                    "weight": weight,
                    "weight_source": "actual" if actual else "prescribed",
                    "reps": reps,
                    "RPE": rpe,
                    "mean_velocity": _num(top.get("mean_velocity")),
                    "velocity_drop_pct": _num(top.get("velocity_drop_pct")),
                    "logged": bool(reps and weight),
                }
                row["e1rm"] = e1rm(weight, reps, rpe) if row["logged"] else None
                rows.append(row)
    return rows


def tm_suggestions(cfg, rows):
    """For each lift, judge the most recent wave whose C (1s) week is logged.

    Bump when every AMRAP in the wave estimates above the TM it was run on, hold when
    none do, and call it borderline otherwise (hold or reset to ~90% of the best e1RM).
    """
    increments = dict(DEFAULT_TM_INCREMENTS, **cfg.get("tm_increments", {}))
    current = cfg["training_maxes"]
    out = {}
    for lift in TM_KEYS:
        logged = [r for r in rows if r["lift"] == lift and r["logged"]]
        c_weeks = [r for r in logged if r["scheme"] == "C"]
        if not c_weeks:
            out[lift] = {"status": "no completed wave", "current_tm": current[lift]}
            continue
        c = c_weeks[-1]
        wave = [c]
        for scheme in ("B", "A"):
            earlier = [r for r in logged if r["scheme"] == scheme and r["week"] < wave[-1]["week"]]
            if earlier:
                wave.append(earlier[-1])
        wave.reverse()
        beat = [r for r in wave if r["tm_used"] and r["e1rm"] > r["tm_used"]]
        best = max(r["e1rm"] for r in wave)
        wave_tm = max((r["tm_used"] for r in wave if r["tm_used"]), default=None)
        if wave_tm is not None and current[lift] > wave_tm:
            # TM was already raised after this wave; judging it again would double-count
            status, suggested = "already adjusted", current[lift]
        elif len(wave) == 3 and len(beat) == 3:
            status, suggested = "bump", current[lift] + increments[lift]
        elif not beat:
            status, suggested = "hold", current[lift]
        else:
            status, suggested = "borderline", current[lift]
        tm_90 = round(best * 0.9)
        out[lift] = {
            "status": status,
            "current_tm": current[lift],
            "suggested_tm": suggested,
            "tm_at_90pct_best_e1rm": tm_90,
            # Beating the TM is a low bar; flag bumps that outrun the e1RM-based TM
            "warning": f"bump puts TM above 90% of best e1RM ({tm_90})" if status == "bump" and suggested > tm_90 else None,
            "wave_weeks": [r["week"] for r in wave],
            "amraps_beating_tm": len(beat),
            "amraps_in_wave": len(wave),
        }
    return out
