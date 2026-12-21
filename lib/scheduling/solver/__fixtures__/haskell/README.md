# ScholarCal Solver Differential Fixtures

150 deterministic differential test fixtures (`001.request.json`–`150.request.json`) paired with the exact CLI stdout (`001.response.json`–`150.response.json`) produced by the Haskell reference solver (`scholarcal-solver solve < NNN.request.json`).

## Purpose

A TypeScript port of `scholarcal-solver` can feed each `NNN.request.json` into its solver entrypoint and assert exact equivalence against `NNN.response.json`:
- `status: "ok"`: identical `timezone`, `totalCandidatesConsidered`, and ranked `slots` (`start`, `end`, `localStart`, `localEnd`, `score`, `reason`).
- `status: "no_slot"`: identical `timezone` and `explanation` (`summary`, sequential minute counts, and `eliminations`).
- `status: "error"`: `status: "error"` and non-zero CLI exit code (exact error message may differ if the TypeScript port uses custom wording, though validation failure must agree on every `invalid_input` case).

## Generator

[generate_fixtures.py](file:///Users/ethanrisden/haskell-exploration/solver-fixtures/generate_fixtures.py) builds all 150 requests deterministically (using fixed PRNG seed `20261218` for the 1,000-interval stress fixtures), executes the built Haskell `scholarcal-solver solve` binary on each request, writes the exact stdout to `NNN.response.json`, and verifies exit codes, JSON validity, status expectations, interval invariants, buffer clearance, and deterministic sort order.

To regenerate all fixtures after building `../scholarcal-solver`:

```bash
export PATH=/Users/ethanrisden/.ghcup/bin:/opt/homebrew/bin:$PATH
(cd ../scholarcal-solver && cabal build all)
python3 generate_fixtures.py
```

## Categories (150 total)

| Range | Count | Category | Outcomes | Coverage |
| --- | ---: | --- | --- | --- |
| `001`–`025` | 25 | `normal_days` | 25 `ok` | Single- & two-party scheduling, `America/New_York`, `Europe/London`, `Asia/Tokyo`, `America/Los_Angeles`, `Asia/Kolkata` (+05:30), `America/Sao_Paulo`, `Australia/Sydney`, `morning`/`afternoon`/`evening`/custom preferences, `stepMinutes` (1, 5, 10, 30, 60), durations (15–120m), `maxResults=1`, partial preference overlap, permuted overlapping busy lists (`006` vs `007`). |
| `026`–`045` | 20 | `dst_spring_forward` | 18 `ok`, 2 `no_slot` | Spring-forward transitions in `America/New_York` (`2026-03-08`, `2025-03-09`) and `Europe/London` (`2026-03-29`, `2025-03-30`): slots crossing the skipped hour, working hours inside/starting-in/ending-in the gap, buffers crossing the jump, daytime post-transition offsets, multi-day windows. |
| `046`–`065` | 20 | `dst_fall_back` | 19 `ok`, 1 `no_slot` | Fall-back transitions in `America/New_York` (`2026-11-01`, `2025-11-02`) and `Europe/London` (`2026-10-25`, `2025-10-26`): 2-hour repeated `01:00–02:00` windows, busy in first vs second occurrence, slots spanning the fold, buffers across the fold, two-party saturation of both occurrences. |
| `066`–`085` | 20 | `buffers` | 16 `ok`, 4 `no_slot` | `bufferMinutes=0` touching endpoints, exact buffer boundary fits (`60m` gap with `30m` dur + `15m` buf vs `59m` gap), busy outside working hours / outside window whose buffer bleeds in, empty-window edge invariance, primary + counterparty buffer merging, non-grid `7m` buffer, `120m` buffer elimination, slack scoring. |
| `086`–`105` | 20 | `working_hours_edges` | 15 `ok`, 5 `no_slot` | Non-grid boundary starts (`fStart`, `latestStart`), `00:00–24:00`, `HH:MM:SS` precision, seconds-precision windows, weekend-only and all-`null`/`{}` working hours, mixed-case weekday keys, midnight-adjacent shifts, `stepMinutes=1440`, `Pacific/Honolulu` (-10:00) and `Pacific/Auckland` (+12:00) date-line offsets, `1m` duration. |
| `106`–`115` | 10 | `empty_calendars` | 9 `ok`, 1 `no_slot` | Empty `busy` with omitted or `[]` `counterpartyBusy`, all preference presets + custom, multi-day `maxResults=20`, `480m` exact fit vs `481m` `no_slot`. |
| `116`–`130` | 15 | `no_slot` | 15 `no_slot` | Single- and two-party full-day saturation, fragmented gaps shorter than `durationMinutes`, buffer-induced elimination, window outside working hours, multi-day out-of-office, Swiss-cheese calendars exercising `explanation` minute counters. |
| `131`–`145` | 15 | `invalid_input` | 15 `error` | Unknown timezone, `start == end` and `start > end` windows, `durationMinutes <= 0`, `bufferMinutes < 0`, `stepMinutes` `0` and `1441`, `maxResults == 0`, reversed `workingHours`, unknown/reversed `preferredTimeOfDay`, invalid primary/counterparty busy intervals, invalid clock time `24:30`. |
| `146`–`150` | 5 | `stress_1000` | 4 `ok`, 1 `no_slot` | 1,000-interval stress inputs: 1,000 primary intervals over 30 days, 500 primary + 500 counterparty over 20 days, 1,000 shuffled contiguous 15m blocks (`no_slot`), 1,000 intervals across `America/New_York` fall-back DST, and 800+200 intervals packed into a single day leaving one 45m gap. |
