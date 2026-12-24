# Decisions and open work

## Current decisions

| Decision | Status and rationale |
| --- | --- |
| Lift speed | Keep `LIFT_SPEED = 7.0` m/s. Classic is 44.44 s, 86 km/h, 286 m; 5.2 m/s was 47.8 s at the same speed and length. #55 added optional per-coaster `liftSpeed`; an absent value and all presets use the baseline. |
| Root URL | Keep the redirect to `./play/` with query and hash intact. One maintained player entry point and old root share links still work. |
| Feel line | Each selected point gets one plain sentence: slope, curve, speed, push, and a bank to try. It is an estimate from the game's own physics, never feeds back into the ride, and is not a safety check. |
| Pieces | One-click pieces are runs of ordinary points, shaped for the speed at the open end. No new node type, mode or saved field. A Lift hill piece puts its chain on its own points; every other coaster, presets included, keeps the Round 17 chain placement. |
| Three.js | r160 lives in the repo, unmodified. The game must not stop working because another server did. |
| Meta Pixel | #53 shipped the approved ID `1106684958853714` (not the map site's ID). Only the player queues a PageView. See [live evidence and delivery limits](wiki/meta-pixel-verification.md#live-after-55). |

## Fingerprint history

[Round 17](wiki/round17-lift-fingerprint.md) and [commit `60a9041`](https://github.com/richerd22/SomeLimits/commit/60a9041) are the historical record. Round 17 reverted the curve-parameter lift/bank attribution, rolling dispatch and powered-flat drive and kept 7.0 m/s chain speed. These are three separate ways a seemingly small change can move the baseline; do not reintroduce them as side effects. [PR #52](https://github.com/richerd22/SomeLimits/pull/52) shipped blank-plot entry, Workshop demotion and exact orange cap dragging without moving that baseline. See [finishing-round evidence](wiki/finishing-round-evidence.md) and [Testing](TESTING.md#sacred-baseline).

#55 relocated a completely missed chain on Richard's second hill and cut the 323-443 m crawl from 99.95 s to zero. The first hill's 56 m rise had a 40.34 m legacy slot too: the chain ran from about 40-81 m on a climb spanning roughly 33-102 m. The final handoff extends the same narrow correction to partial coverage when no other chain overlaps. At 7 m/s, Richard's lap falls from 115.84 s to 95.02 s, and total minimum-speed assist from 23.71 s to 1.59 s. The remaining assist is before the first chain, not on the main climb. The six fingerprints are unchanged.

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

- Richard marked the human audio and real-GPU checks Done. AudioContext initialization and SwiftShader smoke are separate automated checks, not substitutes for those owner checks.
- The [unintercepted Chromium check](wiki/meta-pixel-verification.md#live-after-55) confirmed an HTTP 200 PageView beacon in headed mode; headless sent none within 10 seconds. Meta Events Manager ingestion is unverified.
- The original `games-checkin-2026-11-27/audit-somelimits.md` was unavailable. The owner approved the Round 17 note and commit above as the substitute; don't invent findings from the missing file.
- The measured blank-to-Ride path was automated. A returning NL1 builder's first-hand cold verdict hasn't been recorded.
- Hand-set bank on a closed layout is still placed by lap fraction, so on uneven spacing the roll can land away from its point. It is part of the Round 17 baseline; Helix and Corkscrew points opt out with `bankAtPoint`. Changing it for every point needs an owner decision.
- Physical iPhone checks are listed in [issue #17](https://github.com/richerd22/SomeLimits/issues/17).
