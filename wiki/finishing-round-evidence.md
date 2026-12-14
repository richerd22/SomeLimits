# NL1 finishing-round evidence

## Starting point

`main` at `97459e1`; PRs #45 and #47–#51 are not bases for these changes.
The owner authorized using `round17-lift-fingerprint.md` and `60a9041`
instead of the unavailable November 27 audit. Round 17 reverted curve-T
lift/bank attribution, rolling dispatch and powered-flat drive. It kept
the provisional 7.0 m/s chain speed; none of these mechanisms is changed here.

### Cold path before changes

Fresh Chromium desktop profile, 1440×900, no manual, tutorial, preset, or
view switches. The site opened on a title overlay with multiple pathways,
not on the blank plot. After **New**, TOP and SIDE drafting controls and
continuation tools were on the front surface.

The scripted builder placed four points, used the point height control to
raise the last point to 19 m, closed the circuit and pressed Ride. **6
clicks + one height adjustment from the empty plot, zero chosen modes**;
the title overlay cost one additional click. The test reached Ride in
10.5 seconds from the title screen (10.3 seconds from the empty plot).
This is browser automation, not a human NL1-builder verdict. Web Audio
reported a running AudioContext after Ride. With two software-rendered
browser jobs competing, the unaccelerated lap did not reach the results
screen within the 150-second wall-clock limit.

### Preset matrix

Run `node tests/physics-regression.mjs [optional path to served player HTML]`
with Three.js 0.160.0. `phaseA` uses the repository's existing November
playtest 47.5 m shared-layout fixture; it is not a fifth in-game preset.

| Layout | Main baseline: seconds / km/h / m |
|---|---:|
| Classic | 44.44 / 86 / 286 |
| Oval | 29.82 / 76 / 229 |
| Wild | 49.04 / 90 / 334 |
| Looper | 60.30 / 73 / 295 |
| phaseA | 87.25 / 91 / 522 |
| Flat | 181.49 / 4 / 210 |

Baseline verification after the evidence commit: all 22 Node regression
suites and desktop/mobile Chromium smoke passed.

### Direct editor and Workshop (`6482f6f`)

Fresh desktop Chromium went from blank plot to Ride in 18.7 seconds:
**6 clicks + one cap drag, zero mode choices**. There was no title click,
and Workshop remained closed. The browser also opened Workshop, exercised
its drafting views and checked that it closed on reload. Blank and
close-ready screenshots: `~/somelimits-blank.png` and
`~/somelimits-closable.png` (local session artifacts).

All six fingerprint values matched the baseline table, including Classic
44.44 / 86 / 286. All 22 Node regression suites and desktop/mobile
Chromium smoke passed.

### Orange height-cap drag

On the previous commit, a 390 × 844 Chromium touch replay at a steep
camera angle aimed the cap center at 19 m. A centered press saved 19.0 m;
pressing 12 px above the center within the cap halo and making the same
screen-space movement saved 25.5 m. The old calculation subtracted a fixed
world-height offset even though perspective changes the world value of
that pixel offset along the drag. The fix preserves the grab offset in
screen pixels before unprojecting to the cap's actual height. Replaying
both presses with the fix saved 19.0 m, with position and bank unchanged.
The checked-in Chromium smoke covers off-center aiming with the normal
Frame Track camera.

After the cap-fix commit (`c95591e`), all 22 Node regression suites and
desktop/mobile Chromium smoke passed. All six fingerprint values matched
the baseline table. The cold replay reached Ride in 9.3 seconds with
the same 6 clicks, one cap drag and zero mode choices.

The production physics CORE is byte-identical to `main`. Chromium uses
SwiftShader here; the human sound-mix and real-GPU verdicts are pending.

### First push: live verification

Both `https://somelimits.cold.fyi/` and `/play/` returned HTTP 200, and
their HTML byte-matched `origin/main`, the Pages deployment source.
Extracting the live player CORE reproduced all six baseline fingerprints.
The feature-branch push did not deploy the candidate.

Richard's decisions remain open: keep the 7.0 m/s lift or return to
5.2 m/s (44.4 s versus 47.8 s Classic); keep the root redirect to
`./play/` (currently preserving query and hash) or restore the copy;
and whether to carry tracking at all. The unmerged `claude/meta-pixel`
branch (PR #30) was not touched.
