# Round 45 - build a whole coaster in eight clicks

Built a coaster the NoLimits 1 way, with real clicks in TOP, SIDE and 3D, and fixed what got in the way.

First coaster: station, **Lift hill**, **Left**, **Drop**, **Vertical loop**, **Left**, **Airtime hill**, **Bring it home**. Then **RIDE IT**.

## What was in the way

| Before | Now |
| --- | --- |
| No button for a lift, drop, hill or turn | Eight pieces, sized and banked for the speed at the end of your track |
| The one-size loop gave 6.1 g at 80 km/h | Pieces peak at 3.6 g across 120 random coasters |
| Close circuit joined the ends with a kink, 5.6 g sideways at the station | **Bring it home** lays a smooth banked return. Close circuit is still there and unchanged |
| A closed circuit could not be opened again | **Keep building**, cutting after the selected point. Undo restores it |
| Every bank set by hand | **Bank it for me** and **bank all turns** |
| SIDE drew a lift that runs up the plan as one dot | SIDE faces the stretch you are on. Press again for the other side |
| A bad spot only showed up in the ride | The top bar names the worst one and **show me** goes to it |
| An open track read as rolled over after a loop | It reads upright |
| A black hole in the 3D sky that looked like a mountain | The camera now sees past the sky dome |

## How it stays simple

A piece is a run of ordinary points. There is no new node type, mode or saved field, so old coasters load as they did and every point of a piece can be dragged, raised or banked.

A Lift hill piece keeps its chain on its own points. Everything else keeps the Round 17 chain placement, and all six ride fingerprints match.

## Limits

- Speed runs out. About a third of the random coasters needed the slow-crawl assist somewhere, usually from a loop or helix late in the track. The editor warns about it; it does not stop you.
- A piece that does not fit the plot, or would hit the height limit, is refused with a message.
- Forces are game feel, not engineering.

`tests/pieces-regression.mjs` lays 120 random coasters, brings each home and rides it with the shipped physics. The round-trip browser test clicks through the eight-click build and the new tools. All of it ran in headless Chromium, not on a real phone.

## Follow-up: nothing left to disappear

The game loaded Three.js from unpkg.com, so an outage there would have taken SomeLimits down with it. The same r160 release, unmodified and with its MIT license, now lives in `play/vendor/three`. The browser smoke test fails if the game asks any outside server except the Meta Pixel for something, and the game runs with that blocked too. Coasters saved before the change load with every value exact.
