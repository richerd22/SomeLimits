// One-click pieces: whatever order they are laid in, the coaster gets home,
// rides without crushing anyone, and every loop and corkscrew really inverts.
// Uses the shipped generator, open track, return route and ride physics.
// Run: node tests/pieces-regression.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';

const html = readFileSync(new URL('../play/index.html', import.meta.url), 'utf8');
const block = name => html.match(new RegExp(`/\\* === ${name} START === \\*/([\\s\\S]*?)/\\* === ${name} END === \\*/`))[1];
const cut = (from, to) => { const i = html.indexOf(from), j = html.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return html.slice(i, j); };
const game = new Function('THREE', 'window', block('CORE') + block('FEEL') + block('PIECES') +
  cut('function bankAtOpen(', '/* fewer than 2 points') +
  '\nreturn {pieceShape, routeHome, computeTrack, computeOpenTrack, speedProfile, createRide, stepRide, arcOfPoint, GRAV};')(THREE, {});
const {pieceShape, routeHome, computeTrack, computeOpenTrack, speedProfile, createRide, stepRide} = game;
// The app's own plot rules, extracted rather than copied.
const minimum = {loop: 15, corkscrew: 11, helix: 11};
assert.ok(html.includes('{loop: 15, corkscrew: 11, helix: 11}[kind]'), 'minimum sizes moved; update this test');

const speedAtEnd = list => { const T = computeOpenTrack(list); return T ? speedProfile(T, false).at(-1) : 0; };
function lay(list, kind) {
  const end = list.at(-1), prev = list.at(-2), v = speedAtEnd(list);
  const shape = pieceShape(kind, Math.max(v, minimum[kind] || 0), end.h);
  if (!shape) return null;
  let dx = prev ? end.x - prev.x : 0, dz = prev ? end.z - prev.z : -1; const d = Math.hypot(dx, dz); dx /= d; dz /= d;
  const points = shape.map(p => ({x: end.x + p.f * dx - p.l * dz, z: end.z + p.f * dz + p.l * dx, h: Math.max(1, end.h + p.h), bank: p.bank, bankAtPoint: true, ...(p.lift ? {lift: true} : {})}));
  const [a, b] = points.slice(-2), run = Math.hypot(b.x - a.x, b.z - a.z);
  if (points.some(n => Math.max(Math.abs(n.x), Math.abs(n.z)) > 146 || n.h > 80) ||
      Math.max(Math.abs(b.x + (b.x - a.x) / run * 24), Math.abs(b.z + (b.z - a.z) / run * 24)) > 146) return null;
  if (kind === 'lift') end.lift = true;
  return {points, v};
}
let seed = 7; const pick = n => (seed = seed * 16807 % 2147483647) % n;
const kinds = ['left', 'right', 'loop', 'hill', 'helix', 'corkscrew'];
let circuits = 0, inversions = 0, worstG = 0, worstSide = 0, clean = 0;
for (let k = 0; k < 120; k++) {
  const list = [{x: pick(200) - 100, z: 60 + pick(60), h: 3, bank: 0, station: true}], crowns = [];
  const plan = ['lift', ...(pick(2) ? [['left', 'right'][pick(2)]] : []), 'drop', ...Array.from({length: 2 + pick(3)}, () => kinds[pick(6)])];
  let slow = false;
  for (const kind of plan) {
    const piece = lay(list, kind);
    if (!piece) { slow ||= kind === 'drop'; continue; }
    if (kind === 'loop' || kind === 'corkscrew') crowns.push(piece.points.reduce((a, b) => b.h > a.h ? b : a));
    if (piece.v < {loop: 15, corkscrew: 11, helix: 18}[kind]) slow = true;
    list.push(...piece.points);
  }
  const way = routeHome(list, computeOpenTrack(list).samples, speedAtEnd(list));
  assert.ok(way, 'no way home after ' + plan.join(' '));
  list.push(...way.points); circuits++;
  assert.ok(list.every(n => Math.abs(n.x) <= 150 && Math.abs(n.z) <= 150 && n.h >= 1 && n.h <= 80), 'inside the plot');
  const track = computeTrack(list);
  for (const c of crowns) {
    const at = track.samples.reduce((a, b) => b.pos.distanceToSquared(new THREE.Vector3(c.x, c.h, c.z)) < a.pos.distanceToSquared(new THREE.Vector3(c.x, c.h, c.z)) ? b : a);
    assert.ok(at.up.y < -0.8, `inversion rides upright (${at.up.y.toFixed(2)}) in ${plan.join(' ')}`);
    inversions++;
  }
  const ride = createRide(track);
  let g = 0, side = 0;
  for (let i = 0; i < 40000 && !ride.finished; i++) {
    stepRide(track, ride, 1 / 60);
    if (ride.traveled > 12 && track.totalLen - ride.traveled > 30) { g = Math.max(g, Math.abs(ride.gVert)); side = Math.max(side, Math.abs(ride.gLat)); }
  }
  assert.ok(ride.finished, 'the train gets back');
  assert.ok(g < 4.6, `${g.toFixed(1)} g in ${plan.join(' ')}`);
  assert.ok(side < 2.6, `${side.toFixed(1)} g sideways in ${plan.join(' ')}`);
  worstG = Math.max(worstG, g); worstSide = Math.max(worstSide, side);
  if (ride.assistSeconds < 1) clean++;
}
assert.ok(inversions > 30, `only ${inversions} inversions laid`);
// The obvious first coaster must simply work: no crawling, chain on its own hill.
const first = [{x: 60, z: 100, h: 3, bank: 0, station: true}];
for (const kind of ['lift', 'left', 'drop', 'loop', 'hill', 'left']) first.push(...lay(first, kind).points);
first.push(...routeHome(first, computeOpenTrack(first).samples, speedAtEnd(first)).points);
const ride = createRide(computeTrack(first)), T = computeTrack(first);
while (!ride.finished) stepRide(T, ride, 1 / 60);
assert.equal(ride.assistSeconds, 0, 'lift, left, drop, loop, hill, left, home rides without the crawl assist');
// A track that kept its bank reads level on an open draft after a loop, too.
const draft = [{x: 60, z: 100, h: 3, bank: 0, station: true}];
for (const kind of ['lift', 'drop', 'loop']) draft.push(...lay(draft, kind).points);
assert.ok(computeOpenTrack(draft).samples.at(-1).up.y > 0.99, 'open track after a loop is upright');
console.log(`PASS pieces: ${circuits} random coasters all got home; ${inversions} loops and corkscrews inverted; worst ${worstG.toFixed(1)} g, ${worstSide.toFixed(1)} g sideways; ${clean} never needed the crawl assist`);
