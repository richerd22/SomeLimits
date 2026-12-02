// Run from the repository root:
//   npm install --no-save --no-package-lock three@0.160.0
//   node tests/physics-regression.mjs
// Uses the CORE section from the shipped game verbatim. No game build step.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const html = readFileSync(new URL('../play/index.html', import.meta.url), 'utf8');
const coreSource = html.match(/\/\* === CORE START === \*\/([\s\S]*?)\/\* === CORE END === \*\//)?.[1];
assert.ok(coreSource, 'game core markers missing');
const { PRESETS, computeTrack, sampleAt, createRide, stepRide, analyzeRide, tryRideFix, smoothLocalNodes, encodeCoaster, decodeCoaster, serializeCoaster, serializeDraft, proposeElement, shortestAngleDelta } =
  new Function('THREE', coreSource + '\nreturn {PRESETS, computeTrack, sampleAt, createRide, stepRide, analyzeRide, tryRideFix, smoothLocalNodes, encodeCoaster, decodeCoaster, serializeCoaster, serializeDraft, proposeElement, shortestAngleDelta};')(THREE);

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

function lap(nodes, physicalSpans = false) {
  const track = computeTrack(nodes, physicalSpans);
  const ride = createRide(track);
  const top = Math.max(...nodes.map(n => n.h));
  let firstLift = null, crest = null;
  for (let i = 0; i < 36000 && !ride.finished; i++) {
    const here = sampleAt(track, ride.s);
    if (firstLift === null && here.lift) firstLift = ride.time;
    if (crest === null && here.pos.y >= top - 0.5) crest = ride.time;
    stepRide(track, ride, 1 / 60);
  }
  assert.ok(ride.finished, 'lap never finished');
  assert.equal(ride.s,track.stationS,'the train returns to the station');
  assert.equal(ride.v,0,'the train stops at the station');
  return {seconds:ride.time, maxKmh:Math.round(ride.maxV * 3.6), firstLift, crest, track};
}
function near(actual, expected, tolerance, what) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    what + ': expected ' + expected + ' +/- ' + tolerance + ', got ' + actual);
}

{
  const starter = PRESETS.oval;
  const original = JSON.stringify(starter);
  const base = computeTrack(starter);
  for (const kind of ['hill', 'loop', 'helix', 'corkscrew']) {
    const result = proposeElement(starter, 0, true, kind, computeTrack, () => 0);
    assert.ok(!result.error, kind + ': ' + result.error);
    assert.equal(result.nodes[0], starter[0]);
    assert.equal(result.nodes[result.selected + 1], starter[1]);
    const {track} = lap(result.nodes, true);
    assert.ok(track.curve.getTangent(0).dot(base.curve.getTangent(0)) > 0.999);
    assert.ok(track.curve.getTangent((result.selected + 1) / result.nodes.length)
      .dot(base.curve.getTangent(1 / starter.length)) > 0.999, kind + ' exit tangent');
    const inserted = result.nodes.slice(1, result.selected + 1);
    assert.ok(inserted.some(n => n.h > 5), kind + ' has a real rise');
    const spans = track.samples.map((_, i) =>
      Math.floor(track.curve.getUtoTmapping(i / (track.samples.length - 1)) * result.nodes.length) % result.nodes.length);
    const isClimb = i => spans[i] === result.selected + 1 || spans[i] === result.selected + 2;
    const climb = track.samples.filter((_, i) => isClimb(i));
    assert.ok(climb.length > 0 && climb.every(s => s.lift), kind + ' retains the lift on the Starter climb');
    assert.ok(climb.every(s => s.up.y > 0), kind + ' exits upright through the climb');
    assert.ok(track.samples.every((s, i, samples) => i === 0 || s.up.dot(samples[i - 1].up) > 0),
      kind + ' never flips between neighboring frames');
    assert.deepEqual(track.samples[0].up, track.samples.at(-1).up, kind + ' has a continuous seam');
    assert.ok(track.samples.every((s, i) => !s.lift || isClimb(i)),
      kind + ' does not move its lift to another span');
    if (kind === 'corkscrew') {
      const bank = [starter[0], ...inserted, starter[1]];
      near(bank.slice(1).reduce((turn, n, i) => turn + shortestAngleDelta(bank[i].bank, n.bank), 0),
        360, 1e-6, 'corkscrew roll');
      assert.ok(track.samples.some((s, i) => spans[i] <= result.selected && Math.abs(shortestAngleDelta(0, s.bankDeg)) > 90),
        'the train rolls upside down within the Corkscrew');
      assert.ok(track.samples.every((s, i) => spans[i] <= result.selected || Math.abs(shortestAngleDelta(0, s.bankDeg)) < 90),
        'the train does not roll upside down on the original track');
      assert.ok(track.samples.some((s, i) => spans[i] <= result.selected && s.up.y < -0.5),
        'the banked Corkscrew still turns the train upside down inside the insert');
      const shared = decodeCoaster(encodeCoaster('Corkscrew', result.nodes, true));
      assert.equal(shared.physicalSpans, true);
      assert.deepEqual(computeTrack(shared.nodes, shared.physicalSpans).samples, track.samples);
    }
    if (kind === 'loop') assert.ok(track.samples.some((s, i) => spans[i] <= result.selected && s.up.y < -0.5),
      'a geometric loop still inverts an unbanked train at the top');
    const rotated = starter.map(({x, z, ...node}) => ({...node, x: -z, z: x}));
    const other = proposeElement(rotated, 0, true, kind, computeTrack, () => 0);
    other.nodes.slice(1, other.selected + 1).forEach((n, i) => {
      near(n.x, -inserted[i].z, 1e-8, kind + ' rotated X');
      near(n.z, inserted[i].x, 1e-8, kind + ' rotated Z');
    });
    console.log('PASS ' + kind + ' inserts tangent to the Starter loop, rotates with its heading, and rides back to the station');
  }
  assert.match(proposeElement(starter, 0, true, 'hill', computeTrack, () => 2.3).error, /ground/);
  assert.match(proposeElement(starter, 3, true, 'loop', computeTrack, () => 0).error, /reach the next point/);
  assert.equal(JSON.stringify(starter), original);
  const inclined = [{...starter[0]}, {...starter[1], h: 13}, ...starter.slice(2)];
  const splitLift = proposeElement(inclined, 0, true, 'hill', computeTrack, () => 0);
  assert.ok(splitLift.nodes.slice(0, splitLift.selected + 1).every(n => n.lift), 'splitting an Auto climb retains its chain');
  assert.equal(inclined[0].lift, undefined, 'the original Auto span is untouched');
  console.log('PASS mapped Corkscrew rolls within its own spans and each insert keeps the original Starter climb powered');
  console.log('PASS all four elements leave the original Starter climb upright without removing either inversion');
}

{
  const setups = {...PRESETS, starter: structuredClone(PRESETS.oval)};
  for (const [name, original] of Object.entries(setups)) {
    const baseline = computeTrack(original);
    const existingInversions = new Set(baseline.samples.flatMap((s, i) =>
      name === 'loop' && s.up.y <= 0
        ? [Math.floor(baseline.curve.getUtoTmapping(i / (baseline.samples.length - 1)) * original.length)]
        : []));
    for (const kind of ['hill', 'loop', 'helix', 'corkscrew']) {
      const result = proposeElement(original, 0, true, kind, computeTrack, () => 0);
      assert.ok(!result.error, name + ' ' + kind + ': ' + result.error);
      for (let point = 1; point <= result.selected; point++) {
        for (const delta of [1, -1]) {
          const label = `${name} ${kind}, point ${point} nudged ${delta} m`;
          const nodes = result.nodes.map((n, i) => i === point ? {...n, h: Math.round((n.h + delta) * 10) / 10} : n);
          const track = computeTrack(nodes, true);
          const unbanked = computeTrack(nodes.map(n => ({...n, bank: 0})), true);
          for (const [i, sample] of track.samples.entries()) {
            const span = sample.nodeSeg - result.selected;
            if (span <= 0 || existingInversions.has(span)) continue;
            assert.ok(unbanked.samples[i].up.y > 0, label + ' inverted the frame on original span ' + span);
            if (Math.abs(shortestAngleDelta(0, sample.bankDeg)) < 90)
              assert.ok(sample.up.y > 0, label + ' inverted the ride on original span ' + span);
          }
          assert.ok(track.samples.every((s, i, samples) => i === 0 || s.up.dot(samples[i - 1].up) > 0),
            label + ' produced an abrupt frame flip');
          if (existingInversions.size)
            assert.ok(track.samples.some(s => existingInversions.has(s.nodeSeg - result.selected) && s.up.y < -0.5),
              label + ' removed the original loop inversion');
        }
      }
    }
  }
  console.log('PASS nudging every inserted point both ways keeps untouched frames upright, except existing inversions');
}

{
  for (const segment of ['booster','lift','brakes','normal']) {
    const configured = [{...PRESETS.oval[0], segment, ...(segment === 'booster' && {boosterKmh: 47})},
      ...PRESETS.oval.slice(1)];
    const {nodes, selected} = proposeElement(configured, 0, true, 'hill', computeTrack, () => 0);
    const affected = computeTrack(nodes).samples.filter(s => s.span <= selected);
    assert.ok(affected.length > 0);
    assert.ok(affected.every(s => s.override === segment), segment + ' must cover every piece of the split span');
    if (segment === 'booster') assert.ok(affected.every(s => s.boost === 47 / 3.6), 'split Booster keeps its target');
  }
  console.log('PASS splitting a configured span preserves its type and Booster speed across the full insert');
}

/* Round 17 restored the sacred ride integrator and deliberately changed
   only LIFT_SPEED from 5.2 to 7.0 m/s. These values lock that documented,
   provisional baseline: never rebaseline merely to make a physics change
   pass. They are fixed-step 1/60s CORE simulations using pinned Three.js
   r160, not promises for browser-frame-paced lap UI timings. */
const EXPECTED = Object.freeze({
  classic: {seconds: 44.40, maxKmh: 86},
  oval:    {seconds: 29.80, maxKmh: 76},
  wild:    {seconds: 49.00, maxKmh: 90},
  loop:    {seconds: 60.30, maxKmh: 73}
});
assert.deepEqual(Object.keys(EXPECTED).sort(),Object.keys(PRESETS).sort(),
  'every available preset must have a checked physics fingerprint');
const presetLaps = {};
for (const [name, expected] of Object.entries(EXPECTED)) {
  const result = lap(PRESETS[name]);
  near(result.seconds, expected.seconds, 0.15, name + ' lap seconds');
  assert.equal(result.maxKmh, expected.maxKmh, name + ' max km/h');
  assert.ok(result.track.totalLen > 0, name + ' computed track length');
  presetLaps[name] = result;
}
console.log('Physics fingerprint (game CORE @ 1/60s, Three.js r160):');
for (const [name, result] of Object.entries(presetLaps)) {
  console.log(' ', name, result.seconds.toFixed(2) + 's / ' + result.maxKmh + ' km/h');
}
const player = lap(userNodes);
near(player.seconds, 87.25, 0.15, 'playtest circuit seconds');
near(player.firstLift, 35.08, 0.15, 'time to playtest lift');
near(player.crest, 40.10, 0.15, 'time to playtest crest');
assert.ok(player.track.samples.some(s => s.lift));
assert.ok(player.track.samples.every(s => !s.lift || s.nodeSeg === 1),
  'auto chain belongs only to the 47.5m climb, not some other stretch');
const flat = lap(flatNodes);
assert.equal(flat.track.poweredFlat, undefined,
  'flat circuits retain the baseline minimum-speed crawl; no tire-drive mode is present');
near(flat.seconds, 181.49, 0.15, 'flat minimum-speed lap');
assert.equal(flat.maxKmh, 4);
const overrideFlat = flatNodes.map(n => ({...n}));
overrideFlat[1].lift = true;
assert.equal(computeTrack(overrideFlat).poweredFlat, undefined,
  'a lift flag on a flat segment must not introduce tire-drive physics');

// Save/share schema remains unchanged; banking stays on each node.
const encoded = encodeCoaster('playtest', userNodes);
assert.deepEqual(decodeCoaster(encoded).nodes, userNodes.map(n =>
  ({x:n.x,z:n.z,h:n.h,bank:n.bank,lift:!!n.lift,station:!!n.station})));
assert.equal(serializeCoaster('playtest',userNodes.map(n=>({...n,segment:'auto'}))),
  serializeCoaster('playtest',userNodes),'Auto keeps the existing save bytes');
const typed = (nodes, i, segment) => nodes.map((n,j) => j===i ? {...n,segment} : n);
const boostFlat = kmh => flatNodes.map(n=>({...n,segment:'booster',boosterKmh:kmh}));
const defaultBoost = lap(boostFlat(undefined));
const fasterBoost = lap(boostFlat(36));
assert.equal(defaultBoost.maxKmh,25,'Booster defaults to 25 km/h on flat track');
assert.equal(fasterBoost.maxKmh,36,'Booster honors the adjustable speed target');
assert.ok(fasterBoost.seconds < defaultBoost.seconds && defaultBoost.seconds < flat.seconds,
  'tire drives make powered flat laps faster than the legacy minimum-speed lap');
assert.equal(decodeCoaster(encodeCoaster('booster',boostFlat(36))).nodes[0].boosterKmh,36);
assert.equal(JSON.parse(serializeDraft('booster',boostFlat(400))).nodes[0].boosterKmh,80);
const warnings = (nodes, track = computeTrack(nodes)) => analyzeRide(track, nodes.length).bySpan;
for (const [name, nodes] of Object.entries(PRESETS)) {
  const track = presetLaps[name].track;
  const before = structuredClone(track.samples);
  const preview = analyzeRide(track,nodes.length);
  assert.equal(preview.bySpan.size,0,name+' preset has no sustained warnings');
  assert.equal(preview.speeds.length,track.samples.length-1);
  assert.ok(preview.speeds.every(speed=>Number.isFinite(speed) && speed>=0));
  assert.ok(Math.max(...preview.speeds)-Math.min(...preview.speeds)>20);
  assert.equal(JSON.stringify(track.samples),JSON.stringify(before),'preview never mutates ride samples');
  const link = encodeCoaster(name,nodes);
  const shared = decodeCoaster(link);
  assert.equal(shared.name,name);
  assert.equal(serializeCoaster(shared.name,shared.nodes),serializeCoaster(name,nodes));
  assert.equal(encodeCoaster(shared.name,shared.nodes),link);
}
assert.equal(decodeCoaster('%%%'),null);
assert.equal(decodeCoaster('A'.repeat(65537)),null);
assert.equal(decodeCoaster(btoa(JSON.stringify({nodes:[...flatNodes,null]})).replace(/=+$/,'')),null);
assert.ok(warnings(flatNodes,flat.track).get(1)?.has('long minimum-speed crawl'),
  'the unpowered flat lap warns on the actual crawling span');
assert.equal(warnings(boostFlat(25),defaultBoost.track).size,0,'adding power clears the crawl');
const crawl = 'long minimum-speed crawl', highG = 'high vertical G';
const fixedCrawl = tryRideFix(flatNodes,1,crawl);
assert.equal(fixedCrawl[1].segment,'booster');
assert.equal(fixedCrawl[1].boosterKmh,25);
assert.ok(!warnings(fixedCrawl).get(1)?.has(crawl));
assert.deepEqual(fixedCrawl.filter((_,i)=>i!==1),flatNodes.filter((_,i)=>i!==1));
assert.equal(flatNodes[1].segment,undefined,'trying a fix must not mutate the input document');
const closingSpan = flatNodes.length - 1;
assert.ok(warnings(flatNodes,flat.track).get(closingSpan)?.has(crawl));
assert.ok(computeTrack(typed(flatNodes,closingSpan,'booster')).samples
  .some((sm,i)=>flat.track.samples[i].brake && sm.boost && !sm.brake),
  'the crawl on the closing span shares its span with the automatic brakes');
assert.equal(tryRideFix(flatNodes,closingSpan,crawl),null,'a crawl fix must not replace station brakes');
const fixedCrawlLap = lap(fixedCrawl);
assert.deepEqual(fixedCrawlLap.track.samples.map(sm=>sm.brake),flat.track.samples.map(sm=>sm.brake));
assert.equal(analyzeRide(fixedCrawlLap.track,fixedCrawl.length).stoppedAtStation,true);
console.log('PASS crawl Fix rejects overlaps with automatic brakes; an accepted Booster preserves the brake run and stops at the station');
const normalApproach = typed(flatNodes,closingSpan,'normal');
const normalTrack = computeTrack(normalApproach);
assert.ok(warnings(normalApproach,normalTrack).get(closingSpan)?.has(crawl));
assert.ok(!normalTrack.samples.some(sm=>sm.span===closingSpan && sm.brake));
const fixedApproach = tryRideFix(normalApproach,closingSpan,crawl);
assert.equal(fixedApproach?.[closingSpan].segment,'booster','Normal already disables the brakes in this span');
const approachLap=lap(fixedApproach);
assert.deepEqual(approachLap.track.samples.map(sm=>sm.brake),normalTrack.samples.map(sm=>sm.brake));
assert.ok(!warnings(fixedApproach,approachLap.track).get(closingSpan)?.has(crawl));
console.log('PASS a crawl Fix on a Normal station approach is allowed when no active brakes would be lost');
const steep = [[-22,22,3],[-22,7,65],[-22,-7,3],[-22,-22,3],[22,-22,3],[22,22,3]]
  .map(([x,z,h],i)=>({x,z,h,bank:0,station:i===0}));
assert.ok(warnings(steep).get(1)?.has(highG));
const fixedG = tryRideFix(steep,1,highG);
assert.ok(!warnings(fixedG).get(1)?.has(highG));
assert.ok(fixedG[1].h<steep[1].h);
assert.equal(steep[1].h,65);
const lateBooster = flatNodes.map((n,i)=>({...n,x:n.x*4.4,z:n.z*4.4,
  ...(i===2&&{segment:'booster',boosterKmh:36})}));
const longLap = lap(lateBooster);
assert.equal(longLap.maxKmh,36,'the complete long lap reaches the late Booster');
const partial = analyzeRide(longLap.track,lateBooster.length);
assert.equal(partial.incomplete,true,'a lap beyond the preview budget must be marked partial');
assert.equal(partial.maxKmh,null,'an unchecked late Booster must not yield a top-speed estimate');
assert.equal(partial.speeds,null,'an incomplete preview cannot paint the whole lap');
assert.equal(tryRideFix(lateBooster,1,crawl),null,'do not commit a fix that cannot be verified');
assert.ok(partial.bySpan.get(1)?.has('long minimum-speed crawl'),'partial analysis retains warnings from the checked section');
const hairpin = [[8,100],[8,0],...Array.from({length:7},(_,i)=>{
  const angle = -(i+1)*Math.PI/8;
  return [8*Math.cos(angle),8*Math.sin(angle)];
}),[-8,0],[-8,100]].map(([x,z],i)=>({x,z,h:3,bank:0,station:i===0,segment:'booster',boosterKmh:80}));
assert.ok(warnings(hairpin).get(4)?.has('high lateral G'),'a fast hairpin warns at the high-G span');
const corner = [
  {x:0,z:0,h:8,bank:170,station:true,segment:'booster',boosterKmh:36},
  {x:20,z:0,h:20,bank:-171},
  {x:20,z:20,h:8,bank:170},
  {x:0,z:20,h:12,bank:170}
];
const smoothed = structuredClone(corner);
assert.ok(smoothLocalNodes(smoothed,0,false));
assert.deepEqual(smoothed.map(n=>n.h),[14,14,8,12],'open smoothing uses the original neighboring heights');
assert.ok(Math.abs(smoothed[0].bank)>=175,'banking smooths across the 180-degree seam');
assert.deepEqual(smoothed.map(({h,bank,...rest})=>rest),corner.map(({h,bank,...rest})=>rest));
assert.deepEqual(smoothed.slice(2),corner.slice(2),'open endpoints never wrap');
for (const lastBank of [165,175]) {
  const draft = [0,-20,55,lastBank].map((bank,i)=>({x:i*10,z:0,h:3,bank}));
  assert.ok(smoothLocalNodes(draft,0,false),'the far end of an open draft does not block local banking');
  assert.ok(draft[0].bank<0 && draft[1].bank>-20,'smoothing still moves both local banks toward their neighbors');
  assert.deepEqual(draft.slice(2).map(n=>n.bank),[55,lastBank]);
}
assert.ok(smoothLocalNodes(smoothed,0,true));
assert.notEqual(smoothed[3].h,corner[3].h,'a closed station smooths its preceding neighbor');
const stack = [3,15].map((h,i)=>({x:0,z:0,h,bank:i*60}));
assert.ok(smoothLocalNodes(stack,0,false),'banking can still be smoothed on stacked points');
assert.deepEqual(stack.map(n=>n.h),[3,15],'smoothing must not collapse a vertical span');
assert.deepEqual(stack.map(n=>n.bank),[30,30]);
const zeroArc = computeTrack(flatNodes.map(n=>({...n,x:0,z:0})));
assert.equal(zeroArc.totalLen,0);
assert.deepEqual(sampleAt(zeroArc,0).pos,zeroArc.samples[0].pos,'sampling a zero-length arc returns the first sample');
const corkscrew = [0,120,-120,0].map((bank,i)=>({x:i*10,z:0,h:3,bank}));
const openRoll = structuredClone(corkscrew);
smoothLocalNodes(openRoll,1,false);
assert.deepEqual(openRoll,corkscrew,'smoothing an evenly spaced open corkscrew retains its full roll');
const unevenRoll = [0,91,-110,0].map((bank,i)=>({...corkscrew[i],bank}));
assert.ok(smoothLocalNodes(unevenRoll,1,false));
assert.deepEqual(unevenRoll.map(n=>n.bank),[0,108,-122,0],
  'an uneven corkscrew smooths toward its neighbors on the same revolution');
const closedRoll = [corkscrew[2],corkscrew[3],corkscrew[0],corkscrew[1]].map(n=>({...n}));
smoothLocalNodes(closedRoll,0,true);
const turn = closedRoll.map((n,i)=>((closedRoll[(i+1)%closedRoll.length].bank-n.bank+540)%360)-180);
assert.ok(turn.every(delta=>delta>=0),'smoothing a corkscrew across the station seam does not reverse banking');
assert.equal(turn.reduce((sum,delta)=>sum+delta,0),360,'closed smoothing preserves a full turn across the seam');
const bankTurn = (a,b) => ((b-a+540)%360)-180;
for (const [banks, minimum] of [[[0,120,-120,0,-30],360],[[0,90,180,150],180]]) {
  for (const direction of [-1,1]) {
    const draft = banks.map((bank,i)=>({x:i*10,z:0,h:3,bank:bank*direction}));
    const original = draft.slice(1).map((n,i)=>bankTurn(draft[i].bank,n.bank));
    smoothLocalNodes(draft,0,false);
    const deltas = draft.slice(1).map((n,i)=>bankTurn(draft[i].bank,n.bank));
    assert.ok(deltas.every((delta,i)=>delta*original[i]>=0),'no physical draft span reverses its banking');
    assert.ok(deltas.slice(0,-1).reduce((sum,delta)=>sum+delta,0)*direction>=minimum,
      'a later bank-back does not hide a completed half or full roll');
  }
}
console.log('PASS Smooth preserves local half and full rolls even when the draft banks back');
console.log('PASS Booster speeds and round-trip, clean preset warnings, crawl and high-G detection, local smoothing');
const gentle = [{...userNodes[0],h:3}, {...userNodes[1],h:9}, ...userNodes.slice(2).map(n=>({...n,h:3}))];
const lifted = lap(typed(gentle,0,'lift'));
assert.ok(lifted.seconds < lap(gentle).seconds,'Lift must power a climb shorter than 8 m');
assert.ok(lifted.track.samples.every(s=>s.lift===(s.span===0)),'Lift follows the true outgoing span on unequal track');
const brakedNodes = typed(PRESETS.classic,2,'brakes');
const braked = lap(brakedNodes);
assert.ok(braked.seconds > presetLaps.classic.seconds,'explicit brakes must slow the train away from the station');
assert.ok(braked.track.samples.some(s=>s.override==='brakes' && s.brake && !s.lift));
const normalClimb = lap(typed(userNodes,1,'normal'));
assert.ok(normalClimb.seconds > player.seconds,'Normal must suppress automatic lift power');
assert.ok(normalClimb.track.samples.some(s=>s.nodeSeg===1 && s.span!==1),
  'uneven layout places part of the legacy lift outside its physical span');
assert.ok(normalClimb.track.samples.every(s=>!s.lift),
  'Normal must remove the only automatic lift including its legacy samples outside the physical span');
const flaggedClimb = typed(userNodes,1,'normal').map((n,i)=>i===1?{...n,lift:true}:n);
assert.ok(computeTrack(flaggedClimb).samples.every(s=>!s.lift),
  'an explicit override must also supersede a saved legacy lift flag');
const explicitClimb = computeTrack(typed(userNodes,1,'lift'));
assert.ok(explicitClimb.samples.every(s=>s.lift===(s.span===1)),
  'explicit lift replaces rather than extends the legacy lift zone');
const normalStation = lap(typed(flatNodes,3,'normal'));
assert.ok(normalStation.track.samples.filter(s=>s.span===3).every(s=>!s.lift&&!s.brake));
assert.ok(normalStation.seconds < flat.seconds,'Normal must suppress station approach brakes on that span');
assert.equal(decodeCoaster(encodeCoaster('brakes',brakedNodes)).nodes[2].segment,'brakes');
assert.equal(JSON.parse(serializeDraft('brakes',brakedNodes)).nodes[2].segment,'brakes');
assert.equal(JSON.parse(serializeCoaster('legacy',overrideFlat)).nodes[1].lift,true);
console.log('PASS explicit outgoing spans: lift, brakes, Normal, legacy Auto bytes, and draft/share round-trip');
console.log('PASS: all four preset time+speed fingerprints, custom 47.5m hill, flat crawl, lift/crest, share round-trip');
console.log('Playtest lift:', player.firstLift.toFixed(2)+'s, crest:',player.crest.toFixed(2)+'s');
