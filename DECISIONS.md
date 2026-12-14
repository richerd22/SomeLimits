# Decisions and open work

## Current decisions

| Decision | Status and rationale |
| --- | --- |
| Lift speed | Keep `LIFT_SPEED = 7.0` m/s. Classic is 44.4 s rounded to one decimal, 86 km/h, 286 m; 5.2 m/s was 47.8 s at the same speed and length. Do not add a player setting in this finishing round: it would add another control and complicate comparable fingerprints. |
| Root URL | Keep the redirect to `./play/` with query and hash intact. One maintained player entry point and old root share links still work. |
| Meta Pixel | Approved for shipping as a separate, current-main implementation of #30, using ID `1106684958853714` (not the unrelated map site's ID). The player is the PageView destination, including visitors redirected from root; the redirect itself doesn't send a second event. This decision records approval, not a claim that the independent change is live before its PR merges. |

## Fingerprint history

[Round 17](wiki/round17-lift-fingerprint.md) and [commit `60a9041`](https://github.com/richerd22/SomeLimits/commit/60a9041) are the historical record. Round 17 reverted the curve-parameter lift/bank attribution, rolling dispatch and powered-flat drive and kept 7.0 m/s chain speed. These are three separate ways a seemingly small change can move the baseline; do not reintroduce them as side effects. [PR #52](https://github.com/richerd22/SomeLimits/pull/52) shipped blank-plot entry, Workshop demotion and exact orange cap dragging without moving that baseline. See [finishing-round evidence](wiki/finishing-round-evidence.md) and [Testing](TESTING.md#sacred-baseline).

## Open PR triage

These earlier PRs are closed. The table records what superseded them and which ideas should be assessed separately.

| PR | Status / base | Recommendation |
| --- | --- | --- |
| [#30](https://github.com/richerd22/SomeLimits/pull/30) Meta Pixel | Closed; targeted `main` | Superseded by the approved #53 port, merged and verified live. |
| [#45](https://github.com/richerd22/SomeLimits/pull/45) Workshop | Closed; targeted `main` | #52 superseded the Workshop and cap-drag work. |
| [#47](https://github.com/richerd22/SomeLimits/pull/47) Segment types, phone building, full-lap coverage | Closed; targeted `main` | Evaluate full-lap coverage separately from segment behavior; require a fingerprint decision for any physics delta. |
| [#48](https://github.com/richerd22/SomeLimits/pull/48) Booster, warnings and Smooth | Closed; targeted #47 | Boosters and smoothing need separate product and fingerprint review. |
| [#49](https://github.com/richerd22/SomeLimits/pull/49) Warning fixes, speed colors and share links | Closed; targeted #48 | Compare against current share and ride insights; isolate worthwhile fixes. |
| [#50](https://github.com/richerd22/SomeLimits/pull/50) Preserve refined low points | Closed; targeted #49 | Reproduce on current main before porting any fix. |
| [#51](https://github.com/richerd22/SomeLimits/pull/51) Phone framing and ride view | Closed; targeted #50 | Isolate any remaining mobile fix rather than reviving the stack. |

## Known gaps

- A human still needs to hear the sound mix and record a verdict. A running AudioContext only proves audio initialization.
- Complete a ride on a real GPU, record the browser/device and verdict, and note any issue. Local SwiftShader smoke is not that check.
- The original `games-checkin-2026-11-27/audit-somelimits.md` was unavailable. The owner approved the Round 17 note and commit above as the substitute; don't invent findings from the missing file.
- The measured blank-to-Ride path was automated. A returning NL1 builder's first-hand cold verdict hasn't been recorded.
