# SomeLimits architecture

SomeLimits is a static browser app, not a backend or a bundled JavaScript project. Browser entry: [somelimits.cold.fyi/play/](https://somelimits.cold.fyi/play/). To run it locally, start `python3 -m http.server 8000` at the repo root and open [localhost:8000/play/](http://localhost:8000/play/). Use HTTP: the game imports local ES modules, including the copy of Three.js r160 in `play/vendor/three`.

## File map

| Path | Responsibility |
| --- | --- |
| `index.html` | Redirects to `./play/` with the original query and fragment; timed refresh and link are fallbacks. |
| `play/index.html` | App UI, rendering, controls, ride camera, generated Web Audio, storage, and simulation. Search section headers rather than line numbers. |
| `play/linked-drafter.js` | Independent Canvas2D drawing and projection/tangent helpers. The pane edits the same control points through callbacks; it has no separate physics or history. |
| `prototype/` | Frozen reference, not the current player. |
| `logo/`, `screenshots/`, `research/`, `wiki/` | Original art and screenshots, research, player and engineering notes. |
| `tests/`, `.github/workflows/regression.yml` | Maintainer-only verification, not part of the runtime. |

## Simulation and editor boundaries

- Between `/* === CORE START === */` and `/* === CORE END === */` in `play/index.html`: presets, sanitizers, spline/bank/track math, `computeTrack`, `createRide`, `stepRide`, ride stats, and file/share codecs. The physics test executes this exact section with pinned Three.js and no DOM. Compare its bytes to the base for changes that don't need to touch it.
- Outside CORE: cameras, drag interpretation, gizmos, terrain, scene rebuilds, UI, history, persistence, audio and integrations. `queueTrackPreview` coalesces gesture updates; the completed edit rebuilds and commits once. For disposal and storage details see [editor runtime](wiki/editor-runtime.md).
- The editor opens in TOP, with SIDE and 3D one click away. A draft, saved coaster, or share link can restore the plot. Place the station and points, shape height and bank, close the circuit, ride. A rise of at least 8 m between consecutive points automatically adds a chain; bank blends locally. A preset is a shortcut, not a prerequisite.
- **Workshop** is one optional door for FRONT, linked 2D, snapping, tangent controls and dimensions. It starts closed on load. Drawing preferences aren't geometry or ride settings. Keep basic building usable without opening it.

## Data ownership

Each control point holds `x`, `z`, `h` (metres), `bank` (degrees), and Boolean `lift` and `station` flags. Completed JSON exports contain `{app:"somelimits", version:1, name, nodes}` and require at least four points. The sanitizer preserves the first flagged station (or the first node) and normalizes to exactly one. Draft exports add `building:true`: an empty or short draft is legal, the first point becomes its station, and a draft with four or more points still loads open.

- Autosave key `somelimits-autosave-v1`: `{name,nodes,building}`. Library key `somelimits-library-v1`: browser-only saved layouts. Use JSON export to back up a draft or move a layout between origins/devices.
- Completed share links use `#c=` with base64url-encoded UTF-8 JSON `{name,nodes}`; no account or server fetch resolves it. The origin and full link are needed to pass the layout along. Share URLs are not private.
- Autosave, library entries, JSON exports and share data may also store a coaster-level `liftSpeed` in m/s. A missing value uses exactly 7.0; a custom value sets the minimum speed while the chain is pulling uphill, not a maximum train speed.
- Automatic chains normally keep the legacy equal-distance sample ownership. On a closed circuit, `recoverMissedAutoLifts` corrects a chain when the rise is at least 8 m and taller than its nominal equal-distance slot, and no other chain overlaps the physical climb. It uses the projected endpoint distances, so it can relocate a fully missed chain or extend partial coverage without changing bank attribution, geometry or the ride integrator. No new field is stored.
- The NL2-style CSV bridge exports sampled position/up vectors and reconstructs control points on import; use JSON for a lossless round trip. Camera, selection, undo and drafting preferences are not portable coaster data.

## Deploy and verify

GitHub Pages serves `main:/` with the custom domain in [CNAME](CNAME) and no build step. A feature-branch push doesn't publish the candidate. After a push, compare live against the deployed main; after a merge, fetch `origin/main` and allow Pages to publish before treating a mismatch as a regression:

```sh
git fetch origin main
curl -fsS https://somelimits.cold.fyi/ -o live-root.html
curl -fsS https://somelimits.cold.fyi/play/ -o live-play.html
git show origin/main:index.html | cmp - live-root.html
git show origin/main:play/index.html | cmp - live-play.html
node tests/physics-regression.mjs live-play.html
```

The root uses an HTML/JavaScript redirect, not an HTTP 3xx. Follow it in a browser to verify query/fragment preservation. Keep downloaded artifacts outside your worktree for routine checks.
