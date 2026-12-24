# Testing SomeLimits

The game has no build dependency. The test environment matches CI (Node 22, npm, Three.js r160, Playwright 1.56.1). From repo root, set up once:

```sh
npm install --no-save --no-package-lock three@0.160.0 playwright@1.56.1
npx playwright install chromium --only-shell
```

If Playwright reports missing Chromium system libraries on Linux, follow its printed dependency instructions. To run **every suite** in one command:

```sh
node tests/run-all.mjs
```

GitHub Actions uses the same command for pull requests to main or stacked branches and for pushes to main.

That runs every `tests/*-regression.mjs` file, then `tests/browser-smoke.mjs`, sequentially and stops at the first failure. For a focused run, pass the individual test to Node (expand a suite prefix as `node tests/<prefix>-regression.mjs`):

| Command or suite prefix (under `tests/`) | What it covers |
| --- | --- |
| `node tests/physics-regression.mjs [player-html]` | Shipped CORE, six exact fingerprints, Richard's two-hill layout, and canonical save/share round trips. Omit the argument to test the checkout; use the matching revision's test with downloaded live HTML to verify deployment. |
| `node tests/browser-smoke.mjs` | Real Chromium DOM, WebGL, desktop/phone-emulated editing, input ownership, restore and Workshop. The linked-workspace check revisits the URL in a new page in the same storage context, after closing the old WebGL page. Fails if the game asks any outside server except the Meta Pixel for something. |
| `editor-runtime`, `library-render`, `draft-rescue`, `empty-panel-station`, `station-framing` | Lifecycle, storage failures, empty UI, station rules and framing. |
| `blueprint-editor`, `drafting-snap`, `elevation-draw`, `precision-node-editor`, `section-dimensions`, `linked-drafter` | Drafting projections, placement, coordinates, tangent and continuation behavior. |
| `direct-point-drag`, `touch-grip-size`, `touch-grip-camera`, `touch-halo-camera` | Exact edits, camera-independent mobile picking and size policies. |
| `roundtrip-browser` | Real Chromium: draft import, share link, ride and back-to-edit keep every value exact; handles stay predictable from freely orbited phone views. |
| `pieces` | 120 random piece-built coasters: each gets home inside the plot, stays under 4.6 g and 2.6 g sideways, and every loop and corkscrew inverts. |
| `node-feel` | The per-point feel line: speed against the real ride, suggested bank, wording. |
| `curve-parameter-cache`, `curve-preview-refinement`, `node-handle-material`, `terrain-distance`, `support-clearance`, `ride-insight` | Geometry equivalence, resource changes, and ride observation. |

Set `SOMELIMITS_SCREENSHOTS` to an existing output directory to capture the cold editor and close-ready states. Software Chromium is not evidence of a ride on a real GPU or of the quality of the audio mix.

## Sacred baseline

The simulation runs the shipped CORE at 1/60 s. Compare all values, not just the first preset. `looper` is `PRESETS.loop`; `phaseA` is the checked-in 47.5 m shared playtest fixture, and `flat` is the intentional flat-crawl control.

```text
  classic 44.44s / 86 km/h / 286 m
  oval 29.82s / 76 km/h / 229 m
  wild 49.04s / 90 km/h / 334 m
  looper 60.30s / 73 km/h / 295 m
  phaseA 87.25s / 91 km/h / 522 m
  flat 181.49s / 4 km/h / 210 m
```

- **No silent fingerprint changes**, including optimizations. If the matrix changes, stop, identify the cause, and record the proposed physics change for owner review. Do not edit expected values to make an unexplained diff pass.
- **No AI-generated imagery.** Use hand-drawn SVG, code geometry, or clean type.
- **Keep the NL1 path thoughtless:** a cold builder reaches a complete ride without a tutorial or view/mode choices; bank lives on the point with local blend, and 8 m+ climbs get an automatic lift. Presets are shortcuts and Workshop is optional.

After each code change, run the full suite and retain the matrix. For user-facing changes also test the cold path and any gestures affected; test old JSON and share links when touching persistence. See [the deployment checklist](ARCHITECTURE.md#deploy-and-verify) and [open verification gaps](DECISIONS.md#known-gaps).
