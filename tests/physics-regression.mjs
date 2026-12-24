// Run from the repository root:
//   npm install --no-save --no-package-lock three@0.160.0
//   node tests/physics-regression.mjs
// Uses the CORE section from the shipped game verbatim. No game build step.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const html = readFileSync(process.argv[2] ?? new URL('../play/index.html', import.meta.url), 'utf8');
const coreSource = html.match(/\/\* === CORE START === \*\/([\s\S]*?)\/\* === CORE END === \*\//)?.[1];
assert.ok(coreSource, 'game core markers missing');
const { PRESETS, computeTrack, sampleAt, createRide, stepRide, encodeCoaster, decodeCoaster } =
  new Function('THREE', coreSource + '\nreturn {PRESETS, computeTrack, sampleAt, createRide, stepRide, encodeCoaster, decodeCoaster};')(THREE);

// Exact point layout from the Nov 2026 playtest share link, including the 47.5m climb.
const userNodes = [
  {x:23.950903782280555,z:2.2588449686269327,h:3,bank:0,station:true},
  {x:26.982670343133708,z:-34.60064750483943,h:3,bank:0},
  {x:9.550903782280557,z:-72.01115503137306,h:50.5,bank:0},
  {x:-66.73430854960213,z:-70.75025722322589,h:3,bank:0},
  {x:-96.46205699713475,z:41.09828517849408,h:3,bank:0},
  {x:-45.9,z:84.2,h:3,bank:0},
  {x:14.9,z:74.7,h:3,bank:0},
  {x:18.105,z:41.835,h:3,bank:0}
];
const flatNodes = [
  {x:-25,z:25,h:3,bank:0,station:true},
  {x:-25,z:-25,h:3,bank:0},
  {x:25,z:-25,h:3,bank:0},
  {x:25,z:25,h:3,bank:0}
];

function lap(nodes, liftSpeed) {
  const track = computeTrack(nodes);
  const ride = createRide(track, liftSpeed);
  const top = Math.max(...nodes.map(n => n.h));
  let firstLift = null, crest = null;
  let secondClimbCrawl = 0;
  for (let i = 0; i < 36000 && !ride.finished; i++) {
    const here = sampleAt(track, ride.s);
    if (firstLift === null && here.lift) firstLift = ride.time;
    if (crest === null && here.pos.y >= top - 0.5) crest = ride.time;
    const assistBefore = ride.assistSeconds;
    const distanceBefore = ride.traveled;
    stepRide(track, ride, 1 / 60);
    if (distanceBefore >= 323 && distanceBefore < 443) secondClimbCrawl += ride.assistSeconds - assistBefore;
  }
  assert.ok(ride.finished, 'lap never finished');
  return {seconds:ride.time, maxKmh:Math.round(ride.maxV * 3.6), firstLift, crest, track, secondClimbCrawl,
    assistSeconds:ride.assistSeconds};
}
function near(actual, expected, tolerance, what) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    what + ': expected ' + expected + ' +/- ' + tolerance + ', got ' + actual);
}

/* Round 17 restored the sacred ride integrator and deliberately changed
   only LIFT_SPEED from 5.2 to 7.0 m/s. These values lock that documented,
   provisional baseline: never rebaseline merely to make a physics change
   pass. They are fixed-step 1/60s CORE simulations using pinned Three.js
   r160, not promises for browser-frame-paced lap UI timings. */
const EXPECTED = Object.freeze({
  classic: {seconds: 44.40, maxKmh: 86, metres: 286},
  oval:    {seconds: 29.80, maxKmh: 76, metres: 229},
  wild:    {seconds: 49.00, maxKmh: 90, metres: 334},
  loop:    {seconds: 60.30, maxKmh: 73, metres: 295}
});
assert.deepEqual(Object.keys(EXPECTED).sort(),Object.keys(PRESETS).sort(),
  'every available preset must have a checked physics fingerprint');
const presetLaps = {};
for (const [name, expected] of Object.entries(EXPECTED)) {
  const result = lap(PRESETS[name]);
  near(result.seconds, expected.seconds, 0.15, name + ' lap seconds');
  assert.equal(result.maxKmh, expected.maxKmh, name + ' max km/h');
  assert.equal(Math.round(result.track.totalLen), expected.metres, name + ' rounded track length');
  presetLaps[name] = result;
}
assert.equal(presetLaps.classic.seconds.toFixed(1), '44.4', 'classic displayed lap seconds');
const player = lap(userNodes);
near(player.seconds, 87.25, 0.15, 'playtest circuit seconds');
near(player.firstLift, 35.08, 0.15, 'time to playtest lift');
near(player.crest, 40.10, 0.15, 'time to playtest crest');
assert.equal(player.maxKmh, 91, 'playtest max km/h');
assert.equal(Math.round(player.track.totalLen), 522, 'playtest rounded track length');
assert.ok(player.track.samples.some(s => s.lift));
assert.ok(player.track.samples.every(s => !s.lift || s.nodeSeg === 1),
  'auto chain belongs only to the 47.5m climb, not some other stretch');
const flat = lap(flatNodes);
assert.equal(flat.track.poweredFlat, undefined,
  'flat circuits retain the baseline minimum-speed crawl; no tire-drive mode is present');
near(flat.seconds, 181.49, 0.15, 'flat minimum-speed lap');
assert.equal(flat.maxKmh, 4);
assert.equal(Math.round(flat.track.totalLen), 210, 'flat rounded track length');
const legacyMatrix = [...Object.keys(EXPECTED).map(k => [PRESETS[k], presetLaps[k]]),
  [userNodes, player], [flatNodes, flat]];
assert.deepEqual(legacyMatrix.map(([,r]) => r.seconds.toFixed(2)),
  ['44.44', '29.82', '49.04', '60.30', '87.25', '181.49']);
for (const [nodes, result] of legacyMatrix) {
  for (const {nodeSeg, lift} of result.track.samples) {
    const next = (nodeSeg + 1) % nodes.length;
    assert.equal(lift, !!nodes[nodeSeg].lift || nodes[next].h - nodes[nodeSeg].h >= 8,
      'every matrix sample keeps its original lift flag');
  }
}
const overrideFlat = flatNodes.map(n => ({...n}));
overrideFlat[1].lift = true;
assert.equal(computeTrack(overrideFlat).poweredFlat, undefined,
  'a lift flag on a flat segment must not introduce tire-drive physics');

const point = (x, z, h = 3, bank = 0) => ({x, z, h, bank});
const approach = [{...point(0, 80), station:true}, point(0, 50), point(0, 20), point(0, 0)];
const helix = Array.from({length:12}, (_, i) => {
  const a = (i + 1) * Math.PI / 6;
  return point(10 * (1 - Math.cos(a)), -10 * Math.sin(a), 3 + 40 * (i + 1) / 12);
});
const after = [point(0, -24, 43), point(0, -54, 43), point(-50, -60), point(-50, 80)];
function frameAtPoint(track, node) {
  const pos = new THREE.Vector3(node.x, node.h, node.z);
  return track.samples.reduce((a, b) =>
    a.pos.distanceToSquared(pos) < b.pos.distanceToSquared(pos) ? a : b);
}
const helixTrack = computeTrack([...approach, ...helix, ...after]);
assert.ok(frameAtPoint(helixTrack, after[0]).up.y > 0.95,
  'a full helix must not invert the untouched straight after it');
assert.ok(helixTrack.samples.every(s => s.up.y > 0), 'zero-bank helix stays upright');
assert.ok(presetLaps.loop.track.samples.some(s => s.up.y < -0.95),
  'the genuine vertical loop still inverts');
const cork = Array.from({length:12}, (_, i) => {
  const a = (i + 1) * Math.PI / 6;
  return {...point(4 * Math.sin(a), -(i + 1) * 3, 3 + 4 * (1 - Math.cos(a)),
    ((30 * (i + 1) + 180) % 360) - 180), bankAtPoint:true};
});
const exit = [point(0, -44), point(0, -68), point(-45, -68), point(-45, 80)];
for (const lead of [approach, [approach[0], point(0, 67), point(0, 63), ...approach.slice(1)]]) {
  const corkTrack = computeTrack([...lead, ...cork, ...exit]);
  assert.ok(frameAtPoint(corkTrack, cork[5]).up.y < -0.9, 'the corkscrew inverts at its own crest');
  assert.ok(frameAtPoint(corkTrack, exit[0]).up.y > 0.9, 'the corkscrew leaves the exit upright');
}
const nudgedCork = cork.map((n, i) => i === 5 ? {...n, bank:-179} : n);
const restoredCork = decodeCoaster(encodeCoaster('nudged corkscrew', [...approach, ...nudgedCork, ...exit]));
assert.equal(restoredCork.nodes[approach.length + 5].bankAtPoint, true);
const nudgedTrack = computeTrack(restoredCork.nodes);
assert.ok(frameAtPoint(nudgedTrack, nudgedCork[5]).up.y < -0.9, 'nudging the corkscrew bank one degree keeps its crown inverted');
assert.ok(frameAtPoint(nudgedTrack, exit[0]).up.y > 0.9, 'nudging the corkscrew bank does not invert its exit');
const bankedHelix = helix.map((n, i) => ({...n, bank:-24 * Math.sin(Math.PI * (i + 1) / 12), bankAtPoint:true}));
const bankedTrack = computeTrack([...approach, ...bankedHelix, ...after]);
assert.ok(Math.abs(frameAtPoint(bankedTrack, bankedHelix[5]).bankDeg + 24) < 1, 'helix banking stays on its authored point');
assert.equal(frameAtPoint(bankedTrack, after[1]).bankDeg, 0, 'closing a banked helix leaves the exit straight unbanked');
// The fixed-size elements of Round 43. The editor now sizes pieces to the speed, but
// saved coasters contain these shapes, so the frame must keep handling them.
function trackElement(kind, end, prev) {
  let dx = prev ? end.x - prev.x : 0, dz = prev ? end.z - prev.z : -1;
  if (Math.hypot(dx, dz) < 0.1) { dx = 0; dz = -1; }
  const run = Math.hypot(dx, dz);
  const point = (forward, lateral, h, bank) => ({
    x: end.x + (forward * dx - lateral * dz) / run,
    z: end.z + (forward * dz + lateral * dx) / run,
    h: Math.max(3, end.h + h), bank
  });
  if (kind === 'loop') {
    const entry = PRESETS.loop[5];
    return PRESETS.loop.slice(6, 16).map(n =>
      point(entry.z - n.z, n.x - entry.x, n.h - entry.h, n.bank));
  }
  const rise = end.h >= 15 ? -12 : 12;
  const points = [];
  for (let i = 1; i <= 12; i++) {
    const turn = i * Math.PI / 6;
    const bank = ((i * 30 + 180) % 360) - 180;
    const node = kind === 'helix'
      ? point(14 * Math.sin(turn), 14 * (1 - Math.cos(turn)), rise * i / 12, -24 * Math.sin(Math.PI * i / 12))
      : point(36 * i / 12, 4 * Math.sin(turn), 4 * (1 - Math.cos(turn)), bank);
    points.push({...node, bankAtPoint:true});
  }
  points.push(kind === 'helix' ? point(8, 0, rise, 0) : point(44, 0, 0, 0));
  return points;
}
const home = {...point(0, 0), station:true};
const shortLoop = trackElement('loop', home);
const closedShortLoop = computeTrack([home, ...shortLoop]);
assert.ok(frameAtPoint(closedShortLoop, shortLoop[4]).up.y < -0.95,
  'station, Vertical loop, Close circuit retains an inverted crown despite the steep return');
assert.ok(frameAtPoint(closedShortLoop, home).up.y > 0.9, 'the short loop returns upright to the station');
// A steep return must not steal one side of the loop's inversion.
const stolen = [home, ...shortLoop];
stolen.push(...trackElement('corkscrew', stolen.at(-1), stolen.at(-2)), point(28, -68, 25));
const stolenTrack = computeTrack(stolen);
assert.ok(frameAtPoint(stolenTrack, shortLoop[4]).up.y < -0.9, 'loop crown inverts before a steep return');
assert.ok(frameAtPoint(stolenTrack, stolen[16]).up.y < -0.9, 'corkscrew crown inverts before a steep return');
assert.ok(frameAtPoint(stolenTrack, stolen[23]).up.y > 0.7, 'corkscrew exit is upright before a steep return');
// Whatever the return does, the unbanked frame never rolls faster than its cap.
let seed = 11, sweep = 0, worstRoll = 0;
const between = (a, b) => a + (b - a) * ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
for (let k = 0; k < 360; k++) {
  const kinds = [['helix'], ['loop'], ['loop', 'helix'], ['helix', 'loop'], ['helix', 'helix'], ['loop', 'loop']][k % 6];
  const nodes = [home];
  if (k % 4 > 1) nodes.push(point(0, -12), point(0, -40, between(10, 50)), point(0, -65, 12));
  for (const kind of kinds) nodes.push(...trackElement(kind, nodes.at(-1), nodes.at(-2)));
  for (const n of nodes) n.bank = 0;
  const endZ = nodes.at(-1).z, extra = 1 + k % 3;
  for (let i = 1; i <= extra; i++)
    nodes.push(point(between(8, 60), endZ * (1 - i / (extra + 1)) + between(-10, 10), between(3, 40)));
  const {samples} = computeTrack(nodes);
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    const carried = a.up.clone().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(a.tan, b.tan));
    worstRoll = Math.max(worstRoll, THREE.MathUtils.radToDeg(carried.angleTo(b.up)) / Math.max(b.s - a.s, 0.05));
  }
  sweep++;
}
// The cap is 15; the closing sample's one-sided tangent adds a little.
assert.ok(worstRoll < 20, 'frame rolled ' + worstRoll.toFixed(1) + ' deg in a metre');
console.log('PASS steep returns: loop + corkscrew keep their inversions; ' + sweep +
  ' circuits never roll the frame faster than ' + worstRoll.toFixed(1) + ' deg/m');
console.log('PASS closed frames: helix exit upright, corkscrew banks stay local, vertical loop still inverts');

// Legacy share bytes stay unchanged unless the coaster opts in.
const encoded = encodeCoaster('playtest', userNodes);
assert.deepEqual(decodeCoaster(encoded).nodes, userNodes.map(n =>
  ({x:n.x,z:n.z,h:n.h,bank:n.bank,lift:!!n.lift,station:!!n.station})));
assert.equal(encodeCoaster('playtest', userNodes, 7), encoded);
assert.equal(encodeCoaster('playtest', userNodes, 100), encoded);
assert.equal(decodeCoaster(encoded).liftSpeed, undefined);
const faster = decodeCoaster(encodeCoaster('playtest', userNodes, 14));
assert.equal(faster.liftSpeed, 14);
const fasterPlayer = lap(faster.nodes, faster.liftSpeed);
assert.ok(fasterPlayer.crest - fasterPlayer.firstLift < player.crest - player.firstLift,
  'a faster lift must shorten time from chain entry to crest');
console.log('Physics fingerprint (game CORE @ 1/60s, Three.js r160):');
for (const [name, result] of Object.entries({
  classic:presetLaps.classic, oval:presetLaps.oval, wild:presetLaps.wild,
  looper:presetLaps.loop, phaseA:player, flat
})) {
  console.log(' ', name, result.seconds.toFixed(2) + 's / ' + result.maxKmh + ' km/h / ' +
    Math.round(result.track.totalLen) + ' m');
}
console.log('PASS: all four preset time+speed fingerprints, custom 47.5m hill, flat crawl, lift/crest, share round-trip');
console.log('Playtest lift:', player.firstLift.toFixed(2)+'s, crest:',player.crest.toFixed(2)+'s');
console.log('PASS opt-in lift: 7 to 14 m/s shortens climb from',
  (player.crest-player.firstLift).toFixed(2)+'s to',
  (fasterPlayer.crest-fasterPlayer.firstLift).toFixed(2)+'s');

// Exact control points from the final feedback share; station first, no manual lift.
const feedbackNodes = [
  [6.9,24.4,3,0], [6.6,-8.4,3,0], [4.6,-45.4,59,-8], [7.2,-113.7,3,-8],
  [51.4,-118.8,3,-8], [68.9,-85,3,-8], [70.4,-54.4,3,-8], [68.4,-8.3,80,-8],
  [62.2,36.6,80,-8], [32.1,88.2,3,-8], [-18.4,86.1,3,-8], [-76.2,94.4,3,-8],
  [-100.6,78.6,3,-8], [-94,55.1,3,-8], [-78.2,33.4,3,-8], [-58.9,29.2,3,-8],
  [-41.5,42.5,3,-8], [-39.7,63.6,3,-8], [-22.2,67.1,3,-8], [-5,61.6,3,-8],
  [6,59.9,3,-8], [9.8,51.3,3,-8]
].map(([x,z,h,bank],i) => ({x,z,h,bank,station:i === 0,lift:false}));
for (const speed of [undefined,14]) {
  const {track, seconds, secondClimbCrawl, assistSeconds} = lap(feedbackNodes, speed);
  assert.ok(sampleAt(track, 90).lift, 'the first chain reaches the main crest');
  assert.ok(assistSeconds < 2, 'only the brief approach to the first chain may need assist');
  assert.ok(!sampleAt(track, 260).lift, 'do not put the second chain on the preceding flats');
  assert.ok(sampleAt(track, 350).lift, 'recover the completely missed 77 m rise');
  assert.ok(!sampleAt(track, 420).lift, 'do not extend the chain across the level crest');
  assert.ok(secondClimbCrawl < 1, 'the second climb and crest must no longer crawl');
  console.log(`PASS feedback share at ${speed ?? 7} m/s: ${seconds.toFixed(2)}s lap, ${secondClimbCrawl.toFixed(2)}s crawl from 323 to 443 m`);
  console.log(`Feedback share total minimum-speed assist: ${assistSeconds.toFixed(2)}s`);
}

const crossingNodes = [
  [0,36,3], [0,0,3], [0,-26,6], [-50,-60,3], [-50,55,3], [50,65,3], [50,20,3],
  [0,0,3], [5,-16,80], [23,-28,76], [40,-40,3],
  [40,65 / 3 - 40,3], [40,130 / 3 - 40,3], [40,25,3], [20,30,3]
].map(([x,z,h],i) => ({x,z,h,bank:0,station:i === 0}));
const crossing = computeTrack(crossingNodes);
assert.ok(!sampleAt(crossing, 45).lift, 'the earlier uphill pass through the chain base is unpowered');
assert.ok(!sampleAt(crossing, 380).lift, 'the old equal-fraction slot is unpowered');
assert.ok(sampleAt(crossing, 480).lift, 'the later 77 m rise gets its chain');
console.log('PASS crossing: automatic chain follows only the later pass through its base');

const seamNodes = [
  [0,0,80], [0,-18,60], [0,-45,3], [-25,-65,3], [-55,-60,3], [-65,-35,3],
  [-65,-8,3], [-62,20,3], [-55,40,3], [-35,50,3], [-10,50,3], [10,46,3],
  [15,32,3], [7,18,3], [0,0.1,80]
].map(([x,z,h],i) => ({x,z,h,bank:0,station:i === 0}));
const seam = computeTrack(seamNodes);
assert.ok(sampleAt(seam, seam.totalLen - 1).lift, 'the chain reaches the crest next to the closing sample');
assert.ok(!sampleAt(seam, 1).lift, 'the chain does not wrap onto the downhill station exit');
console.log('PASS seam: automatic chain reaches the crest without wrapping onto the next lap');
