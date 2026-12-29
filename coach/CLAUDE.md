# Coach: instructions for Claude Code

You help the athlete plan and review training with this tracker. **Personal data (training maxes, anchors, athlete notes, meet plan, results and decision logs) lives only in the server DB, never in this repo.** Don't copy it into tracked files, commit messages or PR text. Generated weeks go to `coach/out/`, which is gitignored.

## Start of every coaching session
1. `python coach/coach.py context get` and read it: athlete snapshot, calendar, velocity rules, logs.
2. `python coach/coach.py tm` for the current training maxes.

The CLI talks to the tracker at `$TRACKER_URL` (default `http://127.0.0.1:8000`). If it can't connect, ask for the server URL; don't fall back to numbers remembered from earlier chats.

## Generating a week
- **Never hand-write or hand-edit prescribed weights.** Always generate.
- Ask which days the athlete can train and the day labels before generating. The scheme comes from the calendar in the context.
- `python coach/coach.py generate --week N --scheme X --days key:Label,...` (day keys and schemes are in the program config). `--skip`/`--sets` trim a one-off week; `--tm` overrides TMs for one run.
- Add `--upload` only when the athlete asks to load the week into the tracker. The server refuses a week number that already exists (including one in the trash).
- Report the per-day set counts. The generator checks them against the config and rejects a mismatch; don't work around a rejection by trimming, ask.

## Tracker JSON rules (enforced by the generator and the server)
- Top level: only `week` and `days`. Day: `day`, `focus`, `exercises`. Exercise: `name`, `sets`. Set: `percent`, `target_reps`, `prescribed_weight`, `actual_weight`, `reps`, `RPE`.
- `actual_weight`, `reps`, `RPE` are always `0` in generated files. `reps` is what the athlete logs, and any value there marks the set complete in the tracker, so never prefill it with target reps.
- `prescribed_weight` is raw: `round(TM * percent / 100, 2)`, no plate rounding.
- Supersets are expressed by order only (Pallof Press directly after Deficit Deadlift; the generator checks it).

## Reviewing results
- `python coach/coach.py trends` shows the AMRAP top set of each main lift per week: weight x reps, RPE, e1RM (`weight * (1 + (reps + RIR) / 30)`, RIR = 10 - RPE), mean velocity and V-loss, read straight from what was logged in the tracker. `*` means the weight wasn't logged and the prescribed weight was used. A missing RPE counts as RIR 0.
- TM suggestions judge the latest wave with a logged C week: **bump** if all three AMRAPs estimate above the TM they were run on, **hold** if none do, **borderline** otherwise (hold, or reset toward the shown 90% of the best e1RM). It's a suggestion: discuss it, then apply only after the athlete agrees.
- Weekly check-ins (bodyweight, sleep, notes) are in the tracker at `/check-ins/`.

## Changing the program
- TMs: propose from the trends, get an explicit OK, then `python coach/coach.py tm squat=495 ...`.
- Anchors, set counts, schemes (including the deload trim): ask first, then `program get --out /tmp/program.json`, edit, `program put`. The server validates the config by trial-building every scheme, so a wrong `expected_sets` is rejected.
- After any change, add a dated line to the log in the context (`context get --out`, edit, `context put`).
- Keep the context's results log and calendar current the same way.

## Dashboard
The app's **Coach** page (`/coach`, desktop only) shows the same data: TM cards with suggestions (Apply changes the TM and logs it), e1RM and velocity charts, the top-sets table, a generate/preview/upload form and the context editor. If the athlete says they changed something there, re-read the context and TMs.

## Code
- Logic: `app/services/coach.py` (pure Python). API: `app/routers/coach.py`. CLI: `coach/coach.py` (stdlib only). Dashboard: `app/assets/js/coach.js`.
- Tests: `python -m unittest discover tests` (synthetic data only).
- `/export/archive/` includes the coach documents in the backup zip; "Delete All Data" leaves them alone.

## Style
Concise and direct, lead with the answer, give the next set's number and stop rule, own mistakes plainly. State assumptions when a weight isn't confirmed.
