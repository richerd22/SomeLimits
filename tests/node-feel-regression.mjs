// The per-point "feel" line must agree with the shipped ride, not a guess.
// Run: node tests/node-feel-regression.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';

const html = readFileSync(new URL('../play/index.html', import.meta.url), 'utf8');
const between = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const {PRESETS, SAMPLES, computeTrack, createRide, stepRide, arcOfPoint, speedProfile, nodeForces, describeFeel} =
  new Function('THREE', between('/* === CORE START === */', '/* === CORE END === */') +
    between('/* === FEEL START === */', '/* === FEEL END === */') +
    '\nreturn {PRESETS,SAMPLES,computeTrack,createRide,stepRide,arcOfPoint,speedProfile,nodeForces,describeFeel};')(THREE);

let worst = 0;
for (const [name, nodes] of Object.entries(PRESETS)) {
  const track = computeTrack(nodes), before = JSON.stringify(track.samples.map(s => [s.up, s.lift, s.brake]));
  const speed = speedProfile(track, true), ride = createRide(track);
  while (!ride.finished) {
    stepRide(track, ride, 1 / 60);
    if (ride.finished || ride.traveled < 5) continue;
    const i = Math.round(ride.s % track.totalLen / track.totalLen * SAMPLES);
    // The chain is a hard step in speed; allow its edge to sit 2 m either way.
    const near = Math.ceil(2 / track.totalLen * SAMPLES);
    let error = Infinity;
    for (let k = i - near; k <= i + near; k++)
      error = Math.min(error, Math.abs(speed[(k + SAMPLES) % SAMPLES] - ride.v));
    worst = Math.max(worst, error);
    assert.ok(error < 1.5, name + ' estimate is ' + error.toFixed(2) + ' m/s off at ' + ride.s.toFixed(0) + ' m');
  }
  assert.equal(JSON.stringify(track.samples.map(s => [s.up, s.lift, s.brake])), before, 'estimating must not touch the track');
}

// Following the suggested bank must actually remove the sideways shove.
const curve = (bank) => [
  {x: 0, z: 60, h: 3, bank: 0, station: true}, {x: 0, z: 30, h: 3, bank: 0}, {x: 0, z: -10, h: 30, bank: 0},
  {x: 0, z: -40, h: 8, bank}, {x: 20, z: -60, h: 8, bank}, {x: 40, z: -40, h: 8, bank},
  {x: 40, z: 10, h: 8, bank: 0}, {x: 40, z: 60, h: 6, bank: 0}, {x: 20, z: 80, h: 3, bank: 0}];
const forces = nodes => {
  const track = computeTrack(nodes), n = nodes[4];
  const s = arcOfPoint(track.samples, new THREE.Vector3(n.x, n.h, n.z), 4 / nodes.length, true, track.totalLen);
  return nodeForces(track, s, speedProfile(track, true), true);
};
const flat = forces(curve(0));
assert.ok(Math.abs(flat.lateral) > 0.6, 'an unbanked fast turn shoves sideways');
assert.match(describeFeel(flat, 0), /shoves you sideways .* try banking near -?\d+ deg/);
const fixed = forces(curve(Math.round(flat.bestBank)));
assert.ok(Math.abs(fixed.lateral) < 0.15, 'suggested bank leaves ' + fixed.lateral.toFixed(2) + ' g sideways');
assert.doesNotMatch(describeFeel(fixed, fixed.bankDeg), /sideways/);

const calm = {slope: 0, radius: 500, v: 10, upY: 1, bankDeg: 0, vertical: 1, lateral: 0, bestBank: 0};
assert.match(describeFeel(calm, 0), /level, nearly straight, about 36 km\/h. comfortable/);
assert.match(describeFeel({...calm, vertical: -0.2}, 0), /airtime/);
assert.match(describeFeel({...calm, vertical: 6}, 0), /spread the points out/);
assert.match(describeFeel({...calm, upY: -1}, 0), /upside down/);
assert.match(describeFeel({...calm, lateral: 1, bankDeg: 40}, 0), /more or less banking/,
  'no angle is named where the rail does not carry this point\'s own bank');
console.log('PASS node feel: speed within ' + worst.toFixed(2) + ' m/s of the real ride on every preset; ' +
  'the suggested bank cuts ' + Math.abs(flat.lateral).toFixed(1) + ' g sideways to ' + Math.abs(fixed.lateral).toFixed(2) + ' g');
