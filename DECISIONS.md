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

Status at handoff; recommendations are not close or merge actions.

| PR | Status / base | Recommendation |
| --- | --- | --- |
| [#30](https://github.com/richerd22/SomeLimits/pull/30) Meta Pixel | Open → `main`; older patch did not instrument the player | Supersede with the approved fresh port. Recheck live after it lands. |
| [#45](https://github.com/richerd22/SomeLimits/pull/45) Workshop | Open → `main`; older finishing work | #52 supersedes the Workshop/cap goals. Review remaining deltas before taking anything from it. |
| [#47](https://github.com/richerd22/SomeLimits/pull/47) Segment types, phone building, full-lap coverage | Open → `main`; stack base | Don't merge wholesale for finishing. Evaluate full-lap coverage separately from segment behavior and require a fingerprint decision for any physics delta. |
| [#48](https://github.com/richerd22/SomeLimits/pull/48) Booster, warnings and Smooth | Open → #47 | Keep separate from finishing; boosters and smoothing need product/fingerprint review. |
| [#49](https://github.com/richerd22/SomeLimits/pull/49) Warning fixes, speed colors and share links | Open → #48 | Compare against current share/insight UI; isolate worthwhile fixes before rebasing. |
| [#50](https://github.com/richerd22/SomeLimits/pull/50) Preserve refined low points | Open → #49 | Reproduce the save/reload issue on current main; port a minimal fix only if it still occurs. |
| [#51](https://github.com/richerd22/SomeLimits/pull/51) Phone framing and ride view | Open → #50 | Recheck on a phone after #52's camera/UI changes; isolate any remaining mobile fix rather than inheriting the entire stack. |

## Known gaps

- A human still needs to hear the sound mix and record a verdict. A running AudioContext only proves audio initialization.
- Complete a ride on a real GPU, record the browser/device and verdict, and note any issue. Local SwiftShader smoke is not that check.
- The original `games-checkin-2026-11-27/audit-somelimits.md` was unavailable. The owner approved the Round 17 note and commit above as the substitute; don't invent findings from the missing file.
- The measured blank-to-Ride path was automated. A returning NL1 builder's first-hand cold verdict hasn't been recorded.
