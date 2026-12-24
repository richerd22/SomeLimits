# Round 44 - development gates

Closes everything in [issue #17](https://github.com/richerd22/SomeLimits/issues/17) that does not need a physical phone, apart from two repository settings listed at the end.

## Handles from any orbit

From free camera angles the touch halos overlap, and the one nearer the camera won. A tap on the centre of a point could grab the orange cap 40 px above it. On touch screens the handle you aimed at now wins (`aimedHandle()`).

With the blue ring seen edge-on, its angle maths blew up: a 5 px move could swing the bank by about 160 degrees. Below 30 degrees off edge-on the drag now slides along the ring's visible line, and every bank drag starts from the bank you picked up.

| 240-touch sweep, simulated phone | Before | After |
| --- | ---: | ---: |
| Wrong handle grabbed | 57 | 0 |
| Largest swing from a 5 px bank drag | 159 deg | 10 deg |

## Exact round trips

Draft import, close circuit, share link, ride and back to edit keep every position, height and bank exact, with one station. No bug found; now a test.

## Feel line

The selected point says what it will feel like: slope, curve, speed, push into the seat, airtime, sideways shove and a bank to try. Speed is estimated in one pass with the ride's own rules, within 0.5 m/s of the real ride on every preset (allowing 2 m either way at the chain's speed step). It is game feel, not engineering.

## Supports

Posts were checked against rails, not riders, so on rolled track some passed through the train. Posts and side-frame legs now also clear the space 0.5-1.3 m off the rail, sliding up to 6 m to find a clear spot. Track, ride and existing rail clearance are unchanged.

## Profile

Headless Chromium with software rendering. Draw calls carry over to real devices; milliseconds do not.

| Nodes | Draw calls before | Draw calls after | Rebuild (ms) |
| ---: | ---: | ---: | ---: |
| 5 | 343 | 50 | 10-14 |
| 30 | 372 | 75 | 11 |
| 80 | 422 | 125 | 11-12 |
| 120 | 462 | 165 | 14-17 |

About 250 of those calls were individual tree meshes; they are now four instanced meshes. Track sampling is under 1 ms, support indexing about 0.1 ms, and terrain is the largest single part of a rebuild at 4-9 ms. None of that justified approximating geometry, so it was left alone.

## Scene

Green ground, brighter sky light and lighter supports, so the track no longer sinks into near-black dirt. The sky shader also took a power of a negative number just above the horizon; fixed. All code-drawn.

## Needs the repository owner

Deleting the 23 branches from PRs #1-#16 and #18-#24, and turning on *Automatically delete head branches*. All 23 heads were checked against their merged PRs, but this session's GitHub access could not delete branches or change settings.

## Follow-up: three things a phone run turned up

- **Hidden twin points.** Two quick taps on a point, cap or grip went through the handle to the rail behind it and inserted an extra point on top of yours. A double tap on a handle now does nothing; on bare rail it still inserts.
- **Open end under the toolbar.** On a phone the toolbar wraps to several rows, so after Helix or Corkscrew the end of the track was hidden behind it. The view now zooms out until the end is clear.
- **The manual** did not mention the element buttons or the feel line. It does now, and so does the player guide.

All three are display or input changes. CORE is byte-identical, so the ride is unchanged.
