#!/usr/bin/env python3
"""Coach CLI: talks to the tracker server, where the program config and athlete context live.

Standard library only. Server address comes from --url or $TRACKER_URL (default http://127.0.0.1:8000).

  python coach/coach.py context get                 # print the athlete context (markdown)
  python coach/coach.py context put notes.md        # replace it
  python coach/coach.py program get --out program.json
  python coach/coach.py program put program.json    # validated server-side (trial-builds every scheme)
  python coach/coach.py tm                          # show training maxes
  python coach/coach.py tm squat=495 deadlift=550   # change them (only after the athlete agrees)
  python coach/coach.py generate --week 8 --scheme B \\
      --days squat:Monday,bench:Tuesday,deadlift:Wednesday,upper:Thursday,volume:Friday [--upload]
  python coach/coach.py trends [--json]             # top sets, e1RMs, velocity, TM suggestions
"""
import argparse
import json
import os
import pathlib
import sys
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent


class Api:
    def __init__(self, base):
        self.base = base.rstrip("/")

    def call(self, method, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method,
                                     headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                return json.loads(res.read() or b"null")
        except urllib.error.HTTPError as exc:
            try:
                detail = json.loads(exc.read()).get("detail")
            except Exception:
                detail = exc.reason
            if isinstance(detail, list):
                detail = "\n  ".join(map(str, detail))
            sys.exit(f"error {exc.code} from {path}:\n  {detail}")
        except urllib.error.URLError as exc:
            sys.exit(f"cannot reach {self.base} ({exc.reason}); set TRACKER_URL or --url")


def parse_pairs(text, sep="="):
    out = {}
    for item in filter(None, (text or "").split(",")):
        k, v = item.split(sep, 1)
        out[k.strip()] = v.strip()
    return out


def write_or_print(text, out):
    if out:
        pathlib.Path(out).write_text(text)
        print(f"wrote {out}")
    else:
        print(text)


def cmd_context(api, a):
    if a.action == "get":
        write_or_print(api.call("GET", "/coach/context")["markdown"], a.out)
    else:
        api.call("PUT", "/coach/context", {"markdown": pathlib.Path(a.file).read_text()})
        print("context saved")


def cmd_program(api, a):
    if a.action == "get":
        write_or_print(json.dumps(api.call("GET", "/coach/program"), indent=2), a.out)
    else:
        api.call("PUT", "/coach/program", json.loads(pathlib.Path(a.file).read_text()))
        print("program saved")


def cmd_tm(api, a):
    cfg = api.call("GET", "/coach/program")
    before = dict(cfg["training_maxes"])
    if not a.changes:
        print(" / ".join(f"{k} {v}" for k, v in before.items()))
        return
    for change in a.changes:
        k, v = change.split("=", 1)
        if k not in before:
            sys.exit(f"unknown lift {k!r}; choose from {list(before)}")
        cfg["training_maxes"][k] = float(v) if "." in v else int(v)
    api.call("PUT", "/coach/program", cfg)
    for k in before:
        mark = "" if before[k] == cfg["training_maxes"][k] else "  (changed)"
        print(f"{k:<9} {before[k]} -> {cfg['training_maxes'][k]}{mark}")


def cmd_generate(api, a):
    days = [dict(zip(("key", "label"), x.split(":", 1))) for x in a.days.split(",")]
    tm = {k: float(v) for k, v in parse_pairs(a.tm).items()}
    body = {
        "week": a.week, "scheme": a.scheme, "days": days,
        "skip": [s.strip() for s in (a.skip or "").split(",") if s.strip()],
        "sets": {k: int(v) for k, v in parse_pairs(a.sets).items()},
        "tm": tm, "save": a.upload,
    }
    res = api.call("POST", "/coach/generate", body)
    out = pathlib.Path(a.out) if a.out else HERE / "out" / f"week-{a.week}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(res["week"], indent=2))
    for c in res["set_counts"]:
        print(f"{c['day']:<10} {c['focus']:<22} {c['sets']} sets")
    print(f"week {a.week}: {res['total_sets']} sets -> {out}")
    if res["saved_id"] is not None:
        print(f"uploaded to tracker as program id {res['saved_id']}")


def fmt(v, suffix=""):
    return "-" if v is None else f"{v:g}{suffix}"


def cmd_trends(api, a):
    res = api.call("GET", "/coach/trends")
    if a.json:
        print(json.dumps(res, indent=2))
        return
    print(f"{'week':>4}  {'lift':<9} {'sch':<6} {'TM':>6}  {'top set':<17} {'RPE':>4} {'e1RM':>6}  {'m/s':>5} {'V-loss':>6}")
    for r in res["top_sets"]:
        if r["logged"]:
            src = "" if r["weight_source"] == "actual" else "*"
            top = f"{r['weight']:g}{src} x{r['reps']:g}"
        else:
            top = "not logged"
        print(f"{r['week']:>4}  {r['lift']:<9} {r['scheme'] or '?':<6} {fmt(r['tm_used']):>6}  {top:<17} "
              f"{fmt(r['RPE']):>4} {fmt(r['e1rm']):>6}  {fmt(r['mean_velocity']):>5} {fmt(r['velocity_drop_pct'], '%'):>6}")
    print("* weight not logged, prescribed weight used\n")
    for lift, s in res["tm_suggestions"].items():
        if s["status"] == "no completed wave":
            print(f"{lift:<9} TM {s['current_tm']}: no completed wave yet")
            continue
        print(f"{lift:<9} TM {s['current_tm']}: {s['status']} -> {s['suggested_tm']} "
              f"(weeks {s['wave_weeks']}, {s['amraps_beating_tm']}/{s['amraps_in_wave']} AMRAPs above TM, "
              f"90% of best e1RM = {s['tm_at_90pct_best_e1rm']})")
        if s.get("warning"):
            print(f"{'':<9} warning: {s['warning']}")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default=os.environ.get("TRACKER_URL", "http://127.0.0.1:8000"))
    sub = ap.add_subparsers(dest="cmd", required=True)

    for name in ("context", "program"):
        p = sub.add_parser(name)
        p.add_argument("action", choices=["get", "put"])
        p.add_argument("file", nargs="?", help="file to upload (put)")
        p.add_argument("--out", help="write to a file instead of printing (get)")

    p = sub.add_parser("tm")
    p.add_argument("changes", nargs="*", help="e.g. squat=495 bench=315")

    p = sub.add_parser("generate")
    p.add_argument("--week", type=int, required=True)
    p.add_argument("--scheme", required=True, help="A, B, C or deload")
    p.add_argument("--days", required=True, help="comma list of key:Label, e.g. squat:Monday,bench:Tuesday")
    p.add_argument("--tm", help="one-off TM overrides, e.g. squat=490,bench=315")
    p.add_argument("--skip", help="comma list of exercise names to drop")
    p.add_argument("--sets", help="set-count overrides, e.g. 'Belt Squat=3,Larsen Press=3'")
    p.add_argument("--out", help="output file (default coach/out/week-N.json)")
    p.add_argument("--upload", action="store_true", help="also save the week to the tracker")

    p = sub.add_parser("trends")
    p.add_argument("--json", action="store_true")

    a = ap.parse_args(argv)
    if a.cmd in ("context", "program") and a.action == "put" and not a.file:
        ap.error(f"{a.cmd} put needs a file")
    api = Api(a.url)
    {"context": cmd_context, "program": cmd_program, "tm": cmd_tm,
     "generate": cmd_generate, "trends": cmd_trends}[a.cmd](api, a)


if __name__ == "__main__":
    main()
