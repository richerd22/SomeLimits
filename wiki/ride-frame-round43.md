# Round 43 - a ride frame that does not flip, plus Helix and Corkscrew

[PR #57](https://github.com/richerd22/SomeLimits/pull/57) added the **Helix** and **Corkscrew** buttons and a circuit-wide frame pass, `stabilizeClosedFrame()`. The follow-up in this note fixes two cases that pass still got wrong.

## What went wrong after #57

- **Stolen inversions.** Near-vertical crossings were paired by strength in either order, so a vertical loop's descent could pair with a steep return. The loop crown went upright and the next corkscrew's exit rode upside down.
- **Roll snaps.** Righting the frame after an overhanging or kinked point squeezed up to half a roll into the few samples of the crossing.

## The rules now

1. An inversion is a climb past vertical followed by a dive past vertical, with a compact top (crown at least 0.2 of its track length above its feet). A dive followed by a climb is a valley and stays upright.
2. The frame is stored as a roll angle relative to a frame carried along the rail, across the lap seam.
3. That roll is capped at `MAX_FRAME_ROLL`, 15 degrees per metre. Where the target already obeys the cap it is unchanged. Bank authored on points is added afterwards and is not capped.

Layouts the pass does not need to touch still return early, so the presets' samples are bit-identical and the fingerprint matrix is unchanged.

## Limits

- A return hill shaped like a loop, tall and overhanging at both ends, is ridden as a loop.
- A station placed directly under a vertical kink can start partly rolled.
- An open draft is not stabilized until the circuit closes.

`tests/physics-regression.mjs` covers the stolen inversion and sweeps 360 circuits for roll rate.
