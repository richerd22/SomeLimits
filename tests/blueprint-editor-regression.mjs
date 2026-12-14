// Round 25: production-source semantics for classic blueprint and track continuation.
// Does not rely on a replacement implementation or affect ride physics.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../play/index.html',import.meta.url),'utf8');
const moduleScript=html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
assert.ok(moduleScript,'the game module exists');
new Function(moduleScript.replace(/^import[^\n]*\n/gm,'')); // browser JS syntax
const guideSource=moduleScript.match(/function buildGuide\([\s\S]*?\n}/)?.[0];
assert.ok(guideSource,'the persistent guide must use the production step selector');
const buildGuide=new Function(guideSource+'; return buildGuide;')();
assert.match(buildGuide(true,0,false,'top','Click')[1],/place your station/);
assert.match(buildGuide(true,0,false,'side','Click')[1],/Switch to TOP/);
assert.match(buildGuide(true,1,false,'top','Tap')[1],/^Tap.*3 more points at the current height/);
assert.match(buildGuide(true,3,false,'side','Click')[1],/1 more point at the height you choose/);
assert.match(buildGuide(true,2,false,'3d','Click')[1],/2 more points at 3 m/);
assert.match(buildGuide(true,4,true,'top','Click')[1],/Press Close circuit/);
assert.match(buildGuide(false,4,false,'top','Click')[1],/Press RIDE IT/);
console.log('PASS persistent build guide selects station, points, closure and test ride by editor state');
const closeLoopSource=moduleScript.match(/function closeLoop\([\s\S]*?\n}/)?.[0];
assert.ok(closeLoopSource,'the production closure action must be available');
const closeDraft=new Function('nodes', `
  let building=true,selected=nodes.length-1,track={samples:[]},saved;
  const buildTrack=()=>{},trackData=()=>({maxDropM:15}),toast=()=>{};
  const commit=()=>{saved={building,selected,nodes:structuredClone(nodes)};};
  ${closeLoopSource}
  closeLoop();
  return saved;
`);
const approach=[
  {x:0,z:0,h:3,bank:0,station:true},
  {x:0,z:35,h:18,bank:0},
  {x:25,z:30,h:22,bank:0},
  {x:25,z:0,h:20,bank:0}
];
const elevated={x:0,z:0,h:18,bank:0};
assert.deepEqual(closeDraft([...approach,elevated]),{
  building:false,selected:0,nodes:[...approach,elevated]
},'a point directly above the station is not a duplicate');
const redundant={x:0.8,z:0.8,h:3,bank:0};
assert.deepEqual(closeDraft([...approach,redundant]).nodes,approach,
  'a redundant endpoint at station height is still removed');
assert.deepEqual(closeDraft([...approach.slice(0,3),redundant]).nodes,[...approach.slice(0,3),redundant],
  'closure still keeps at least four vertices');
console.log('PASS closure preserves elevated endpoints and trims only nearby 3D duplicates above the four-point minimum');
const a=moduleScript.indexOf('function openExtension(a, b, kind) {');
const b=moduleScript.indexOf('function extendOpenTrack(kind',a);
assert.ok(a>=0&&b>a,'the actual continuation helper must be available');
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const extend=new Function('THREE',moduleScript.slice(a,b)+'\nreturn openExtension;')({MathUtils:{clamp}});
const low={x:0,z:0,h:3,bank:0};
const crest={x:0,z:-14,h:42.5,bank:26};
const before=structuredClone([low,crest]);
const level=extend(crest,low,'level');
assert.deepEqual(level,{x:0,z:-28,h:42.5,bank:26},
  'adding beyond the lift crest must be level at the exact crest height');
const left=extend(crest,low,'left'),right=extend(crest,low,'right');
assert.ok(left.x<0&&right.x>0,'turn labels must match the TOP drawing');
assert.equal(left.h,42.5);assert.equal(right.h,42.5);
assert.equal(left.bank,26,'continuations keep existing banking');
assert.equal(right.bank,26);
const drop=extend(crest,low,'drop');
assert.deepEqual({z:drop.z,h:drop.h,bank:drop.bank},{z:-34,h:22.5,bank:26},
  'a deliberately requested drop descends by 20 metres');
assert.equal(extend(low,{x:0,z:14,h:3},'drop').h,3,'drop stops at ground-level floor');
assert.deepEqual([low,crest],before,'extension must not change upstream control points');
const edge=extend({x:150,z:10,h:50,bank:0},{x:136,z:10,h:50,bank:0},'level');
assert.equal(edge.x,150,'end nodes must remain inside editable plot bounds');
// The editing views must use an actual orthographic projection, never 3D
// perspective pretending to be a blueprint by merely rotating the eye.
for(const text of [
  'const orthoCamera = new THREE.OrthographicCamera(',
  "controls.mouseButtons.LEFT = view === '3d' ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN",
  'controls.object = camera;',
  "controls.touches.ONE = view === '3d' ? THREE.TOUCH.ROTATE : THREE.TOUCH.PAN",
  "if ((editorView === 'side' || editorView === 'front') && elevationPress && grabSnap)",
  "const pointHeight = view === 'top' ? prev.h : 3;",
  "if (editorView !== '3d') setEditorView('3d');",
  "setEditorView('top');",
  "controls.mouseButtons.MIDDLE = view === '3d' ? THREE.MOUSE.PAN : THREE.MOUSE.DOLLY",
  "panPerspective(e.key.toLowerCase())"
]) assert.ok(moduleScript.includes(text),'missing editor behavior '+text);
for(const view of ['top','side','front','3d'])
  assert.ok(html.includes('data-editor-view="'+view+'"'),'missing visible '+view+' view');
for(const id of ['btnContinue','btnTurnLeft','btnTurnRight','btnMakeDrop'])
  assert.ok(html.includes('id="'+id+'"'),'missing continuation control '+id);
for(const text of [
  'btnPrimaryTangent',
  "const PRIMARY_TANGENT_KEY='somelimits-primary-tangent-lock-v1'",
  'primaryDragTangent=linkedTangent(editorView,nodes,i,!building)',
  'constrainToTangent(planePoint(editorView,grabSnap),candidate,primaryDragTangent)',
  "if(editorView==='top'&&primaryTangentLocked&&primaryDragTangent)",
  "$('btnPrimaryTangent').disabled = view === '3d'",
  'function buildPrimaryTangentGuide() {',
  'new THREE.LineDashedMaterial({',
  'a lone node has no invented rail direction'
]) assert.ok(moduleScript.includes(text),'missing primary tangent editor contract '+text);
assert.ok(html.includes('font-variant-numeric:tabular-nums;pointer-events:none'),
  'empty primary editor dock space must not block drawing-canvas touches');
assert.ok(html.includes('#editorDock{top:auto;bottom:12px;height:auto}'),
  'narrow-screen drafting controls must leave the central paper reachable');
for(const id of ['btnPrimaryTangentBack','btnPrimaryTangentForward'])
  assert.ok(html.includes('id="'+id+'"'),'missing primary tangent nudge control '+id);
for(const text of [
  'function nudgePrimaryTangent(direction,distance=1)',
  'moveAlongTangent(editorView,nodes[selected],tangent,direction*distance,0)',
  "$('btnPrimaryTangentBack').disabled = view === '3d'",
  "$('btnPrimaryTangentForward').disabled = view === '3d'"
]) assert.ok(moduleScript.includes(text),'missing primary tangent nudge contract '+text);
for(const text of [
  'function syncPrimaryTangentAvailability() {',
  "const usable=mode==='edit'&&editorView!=='3d'&&!!linkedTangent(editorView,nodes,selected,!building);",
  'Select a node with a visible rail tangent first'
]) assert.ok(moduleScript.includes(text),'missing primary tangent availability contract '+text);
const core=html.match(/\/\* === CORE START === \*\/([\s\S]*?)\/\* === CORE END === \*\//)?.[1] || '';
assert.ok(!core.includes('primaryTangent'),
  'primary tangent preference must not enter the ride physics core');
for(const token of [
  'const elevationGrid = new THREE.GridHelper(260, 52,',
  'elevationGrid.rotation.set(Math.PI / 2, 0, 0)',
  'elevationGrid.rotation.set(0, 0, -Math.PI / 2)',
  'function updateDraftingVisibility() {',
  'terrain.visible = showWorld;',
  'gridGroup.visible = (mode === \'edit\') && (building || editorView === \'top\')',
  'elevationGrid.visible = drafting && (editorView === \'side\' || editorView === \'front\')',
  "if (editorView === 'side' || editorView === 'front')"
]) assert.ok(moduleScript.includes(token),'missing orthographic drafting contract '+token);
console.log('PASS blueprint drafting grid and 3D world visibility contract');
console.log('PASS blueprint/elevation input contract, exact crest continuation, left/right, drop and old physics untouched');
