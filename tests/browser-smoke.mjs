// Actual desktop + simulated mobile browser smoke test.
// Maintainer-only, NOT imported by the game. Requires test-only Playwright
// and pinned Three.js, as installed by the GitHub Actions regression job.
// Run: node tests/browser-smoke.mjs
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

// fileURLToPath(new URL('../', ...)) ends with '/', so normalize it.
// Otherwise root + path.sep becomes a double slash and rejects every
// perfectly legitimate local /play/ request with a false 403.
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
const threeRoot=path.join(root,'node_modules','three');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.svg':'image/svg+xml','.png':'image/png','.css':'text/css; charset=utf-8'};
const server=createServer(async(req,res)=>{
  try {
    const uri=new URL(req.url,'http://127.0.0.1');
    let rel=decodeURIComponent(uri.pathname);
    if(rel.endsWith('/'))rel+='index.html';
    const filename=path.resolve(root,'.'+rel);
    if(!filename.startsWith(root+path.sep)){
      res.writeHead(403);res.end('forbidden');return;
    }
    const body=await readFile(filename);
    res.writeHead(200,{'content-type':mime[path.extname(filename)]||'application/octet-stream'});
    res.end(body);
  } catch(e) {
    res.writeHead(404);res.end('not found');
  }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const baseURL='http://127.0.0.1:'+server.address().port+'/play/';
let browser;
async function prepare(page){
  const requests=[],failedRequests=[];
  page.on('requestfailed',req=>failedRequests.push(req.url()+' : '+req.failure()?.errorText));
  page.on('response',resp=>{if(resp.status()>=400)failedRequests.push(resp.status()+' '+resp.url());});
  // Importmap URLs still name the exact shipped CDN dependency, but the
  // browser test supplies the already-installed Three.js files locally.
  // Test reliability is not dependent on a third-party CDN being up.
  await page.route('https://unpkg.com/three@0.160.0/**',async route=>{
    requests.push(route.request().url());
    const u=new URL(route.request().url());
    const rel=decodeURIComponent(u.pathname.replace(/^\/three@0\.160\.0\//,''));
    const filename=path.resolve(threeRoot,rel);
    if(!filename.startsWith(threeRoot+path.sep)){
      await route.fulfill({status:403,body:'forbidden'});return;
    }
    try {
      const body=await readFile(filename);
      await route.fulfill({status:200,body,contentType:'text/javascript',
        headers:{'access-control-allow-origin':'*'}});
    } catch(err) {
      await route.fulfill({status:404,body:'missing test module: '+rel,
        headers:{'access-control-allow-origin':'*'}});
    }
  });
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',msg=>{if(msg.type()==='error' && !msg.text().includes('favicon'))errors.push(msg.text());});
  /* commit only means the local document was received. The real boot
     assertion below waits for all modules, scene construction and app state. */
  await page.goto(baseURL,{waitUntil:'commit',timeout:15000});
  try {
    await page.waitForFunction(()=>window.__slBooted===true,null,{timeout:14000});
  } catch(err) {
    const state=await page.evaluate(()=>({
      booted:window.__slBooted,
      toast:document.querySelector('#toast')?.textContent,
      title:document.title,
      canvas:!!document.querySelector('#app canvas'),
      text:document.body?.innerText?.slice(0,350)
    })).catch(e=>({evalError:e.message}));
    throw new Error('WebGL game boot did not complete: '+
      JSON.stringify({state,errors,failedRequests,servedThreeModules:requests.slice(0,16),count:requests.length}));
  }
  assert.deepEqual(errors,[],'uncaught errors during boot: '+JSON.stringify({failedRequests,requests}));
  return errors;
}
async function accelerateLaps(page){
  await page.route(baseURL,async route=>{
    const response=await route.fetch();
    const html=await response.text();
    const update="if (mode === 'ride' && ride) poseRide(dt);";
    assert.ok(html.includes(update),'ride frame update not found');
    await route.fulfill({response,body:html.replace('window.__slBooted = true;',`
      window.__testDraftColors = () => {
        const visible = speedRibbon?.visible ? speedRibbon : segmentRibbon;
        return {speed: !!speedRibbon?.visible, segment: !!segmentRibbon?.visible,
          colors: [...(visible?.geometry.attributes.color.array ?? [])]};
      };
      window.__testWorkspace = () => {
        const node = nodes[selected];
        camera.updateMatrixWorld();
        const point = new THREE.Vector3(node.x, node.h, node.z).project(camera);
        const x = (point.x + 1) * innerWidth / 2, y = (1 - point.y) * innerHeight / 2;
        return {
          view: editorView, selected, painted: [segmentRibbon, speedRibbon, warningRibbon].map(mesh => !!mesh?.visible),
          handles: !!handleGroup?.visible, physicalTrack: trackGroup.visible,
          panelScroll: document.getElementById('ui').scrollTop,
          x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100,
          clear: point.z > -1 && point.z < 1 && x >= 20 && x <= innerWidth - 20 &&
            y >= 20 && y <= document.getElementById('ui').getBoundingClientRect().top - 20 &&
            document.elementFromPoint(x, y) === renderer.domElement
        };
      };
      window.__testSheetDrag = () => ({dragging, camera: camera.position.toArray()});
      window.__testFillWarnings = () => {
        warningResult = analyzeRide(track, nodes.length);
        warningResult.bySpan = new Map(nodes.map((_, i) => [i, new Set(['long minimum-speed crawl'])]));
        renderRideWarnings();
      };
      window.__slBooted = true;`).replace(update,`if (mode === 'ride' && ride) {
      if (window.__testFastLap) {
        for (let i = 0; i < 1199 && !ride.finished; i++) stepRide(track, ride, 1 / 60);
        poseRide(1 / 60);
      } else poseRide(dt);
      if (ride.finished) window.__testStationReturn = ride.s === track.stationS && ride.v === 0;
    }`)});
  });
}
async function finishBrowserLap(page,{touch=false}={}){
  const press=async selector=>touch ? page.locator(selector).tap() : page.locator(selector).click();
  await page.evaluate(()=>{ window.__testStationReturn=false; window.__testFastLap=true; });
  await press('#btnRide');
  assert.equal(await page.locator('#modeTxt').textContent(),'RIDE');
  await page.locator('#lapScreen.open').waitFor({timeout:45000});
  assert.equal(await page.evaluate(()=>window.__testStationReturn),true);
  assert.match(await page.locator('#lapName').textContent(),/back in the station/);
  assert.match(await page.locator('#lapTime').textContent(),/^\d+:\d\d\.\d$/);
  assert.ok(parseFloat(await page.locator('#lapLen').textContent())>0);
  assert.ok(parseFloat(await page.locator('#lapMaxV').textContent())>0);
  await page.evaluate(()=>{ window.__testFastLap=false; });
}
async function assertCleanRide(page,{touch=false}={}){
  const press=async selector=>touch ? page.locator(selector).tap() : page.locator(selector).click();
  const autosave=()=>page.evaluate(()=>localStorage.getItem('somelimits-autosave-v1'));
  const workspace=()=>page.evaluate(()=>window.__testWorkspace());
  const beforeSave=await autosave();
  const before=await workspace();
  assert.ok(before.handles && before.painted.some(Boolean),'exercise an editor with diagnostic paint');
  await press('#btnRide');
  for(const selector of ['#ui','#mode','#hint','#editorDock','#linkedPane','#hLabel','#toast',
    '#titleScreen','#libraryScreen','#manualScreen','#lapScreen'])
    assert.equal(await page.locator(selector).isVisible(),false,selector+' during POV');
  assert.equal(await page.locator('#hud button:visible').count(),1);
  for(const id of ['hudSpeed','hudG','hudLap','btnExitRide'])
    assert.equal(await page.locator('#'+id).isVisible(),true);
  const during=await workspace();
  assert.deepEqual(during.painted,[false,false,false]);
  assert.equal(during.handles,false);
  assert.equal(during.physicalTrack,true);
  await press('#btnExitRide');
  assert.equal(await page.locator('#hud').isVisible(),false);
  assert.deepEqual(await workspace(),before);
  assert.equal(await autosave(),beforeSave);
}
try {
  browser=await chromium.launch({headless:true,args:[
    '--no-sandbox','--use-gl=angle','--use-angle=swiftshader',
    '--enable-unsafe-swiftshader','--enable-webgl'
  ]});

  const guidedDesktop=await browser.newContext({viewport:{width:1280,height:844},deviceScaleFactor:1});
  const guide=await guidedDesktop.newPage();
  await accelerateLaps(guide);
  const guideErrors=await prepare(guide);
  const guideState=()=>guide.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const step=()=>guide.locator('#buildStep').textContent();
  const closeCircuit=guide.locator('#btnCloseCircuit');
  const rideButton=guide.locator('#btnRide');
  await guide.locator('#btnStartNew').click();
  assert.match(await step(),/PLACE STATION/);
  assert.equal(await closeCircuit.isVisible(),false);
  assert.equal(await rideButton.isDisabled(),true);
  for(const selector of ['#btnGridSnap','#btnPrimaryTangent','#nodePositionFields','#linkedPane','[data-editor-view="front"]','[data-editor-view="3d"]'])
    assert.equal(await guide.locator(selector).isVisible(),false,selector+' is hidden by default');
  for(const selector of ['[data-editor-view="top"]','[data-editor-view="side"]','#btnAdvanced','#trackLegend'])
    assert.equal(await guide.locator(selector).isVisible(),true,selector+' is visible by default');
  const screenshots=process.env.SOMELIMITS_SCREENSHOTS;
  if(screenshots){
    await guide.waitForFunction(()=>getComputedStyle(document.getElementById('toast')).display==='none');
    await guide.screenshot({path:path.join(screenshots,'somelimits-blank.png')});
  }
  await guide.locator('#btnStarterLoop').click();
  const starter=await guideState();
  assert.equal(starter.building,false);
  assert.ok(starter.nodes.length>=4 && starter.nodes.filter(n=>n.station).length===1);
  assert.match(await step(),/TEST RIDE/);
  assert.equal(await rideButton.isEnabled(),true);
  assert.equal(await guide.locator('#selSegment').inputValue(),'auto');
  await guide.keyboard.press(']');
  assert.equal(starter.nodes[1].lift,true,'Starter has a legacy force flag on the nearly level span');
  assert.equal(await guide.locator('#selSegment').inputValue(),'lift','legacy forced lift is editable');
  await guide.locator('#selSegment').selectOption('auto');
  const clearedLegacy=await guideState();
  assert.deepEqual(clearedLegacy.nodes,starter.nodes.map((n,i)=>i===1?{...n,lift:false}:n),
    'Auto clears the legacy force on only the selected outgoing span');
  await guide.locator('#btnUndo').click();
  assert.deepEqual(await guideState(),starter);
  await guide.keyboard.press('[');
  console.log('PASS Auto clears only the selected legacy lift; Undo restores it exactly');
  await finishBrowserLap(guide);
  await guide.locator('#btnLapEdit').click();
  await guide.locator('#btnUndo').click();
  assert.deepEqual((await guideState()).nodes,[]);
  assert.match(await step(),/PLACE STATION/);
  assert.equal(await guide.locator('#btnStarterLoop').isVisible(),true);
  await guide.locator('#btnRedo').click();
  assert.deepEqual(await guideState(),starter);
  await guide.locator('#btnUndo').click();
  await guide.mouse.click(535,575);
  assert.match(await step(),/ADD POINTS/);
  assert.match(await guide.locator('#buildInstruction').textContent(),/3 more points at the current height/);
  assert.equal(await guide.locator('#btnStarterLoop').isVisible(),false);
  // The editor debounces newly placed ground points for 350 ms.
  await guide.mouse.click(535,330,{delay:400});
  await guide.mouse.click(870,330,{delay:400});
  assert.equal(await closeCircuit.isVisible(),false);
  await guide.mouse.click(870,575,{delay:400});
  assert.equal((await guideState()).nodes.length,4);
  assert.match(await step(),/CLOSE CIRCUIT/);
  assert.equal(await closeCircuit.isVisible(),true);
  assert.equal(await rideButton.isDisabled(),true);
  if(screenshots){
    await guide.waitForFunction(()=>getComputedStyle(document.getElementById('toast')).display==='none');
    await guide.screenshot({path:path.join(screenshots,'somelimits-closable.png')});
  }
  await closeCircuit.click();
  assert.equal((await guideState()).building,false);
  assert.equal(await closeCircuit.isVisible(),false);
  assert.match(await step(),/TEST RIDE/);
  const desktopSegmentPicker = guide.locator('#selSegment');
  for (const view of ['top','side']) {
    await guide.locator(`[data-editor-view="${view}"]`).click();
    const before = await guideState();
    await desktopSegmentPicker.press('ArrowDown');
    const after = await guideState();
    assert.deepEqual(after.nodes.map(({segment,...point})=>point),before.nodes,
      view+' arrow on a focused segment picker must not move track points');
    assert.equal(await desktopSegmentPicker.inputValue(),'lift',view+' arrow selects Lift');
    assert.equal((await guideState()).nodes[0].segment,'lift',view+' keyboard choice is saved');
    await desktopSegmentPicker.selectOption('auto');
    assert.deepEqual(await guideState(),before);
  }
  console.log('PASS TOP and SIDE keyboard segment selection leaves point coordinates unchanged');
  const beforeShortcuts = await guideState();
  await desktopSegmentPicker.selectOption('lift');
  const withLift = await guideState();
  assert.equal(withLift.nodes[0].segment,'lift');
  await desktopSegmentPicker.press('Control+z');
  assert.deepEqual(await guideState(),beforeShortcuts,'Ctrl+Z undoes the segment choice with the picker focused');
  await desktopSegmentPicker.press('Meta+Shift+z');
  assert.deepEqual(await guideState(),withLift,'Cmd+Shift+Z redoes the segment choice with the picker focused');
  await desktopSegmentPicker.press('Meta+z');
  await desktopSegmentPicker.press('Control+y');
  assert.deepEqual(await guideState(),withLift,'Ctrl+Y redoes the segment choice with the picker focused');
  await desktopSegmentPicker.press('Control+s');
  const quickSave = await guide.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-library-v1')));
  assert.equal(quickSave[0].nodes[0].segment,'lift','Ctrl+S saves the segment choice to the library');
  const nameInput = guide.locator('#inpName');
  const originalName = await nameInput.inputValue();
  await nameInput.press('End');
  await guide.keyboard.insertText('!');
  assert.equal(await nameInput.inputValue(),originalName+'!');
  await nameInput.press('Control+z');
  assert.equal(await nameInput.inputValue(),originalName,'text input keeps native undo');
  assert.deepEqual(await guideState(),withLift,'text undo does not undo a track edit');
  await desktopSegmentPicker.press('Control+z');
  assert.deepEqual(await guideState(),beforeShortcuts);
  console.log('PASS focused segment picker preserves track undo, redo and quick-save; name field keeps native text undo');
  await guide.locator('[data-editor-view="side"]').click();
  const sideView=guide.locator('[data-editor-view="side"]');
  await finishBrowserLap(guide);
  await guide.locator('#btnLapEdit').click();
  assert.equal(await sideView.getAttribute('aria-pressed'),'true','lap results return to SIDE drafting');
  await rideButton.click();
  assert.equal(await guide.locator('#modeTxt').textContent(),'RIDE');
  await guide.locator('#btnExitRide').click();
  assert.equal(await sideView.getAttribute('aria-pressed'),'true','exiting a ride restores SIDE drafting');
  const advanced=guide.locator('#btnAdvanced');
  await advanced.click();
  assert.equal(await advanced.getAttribute('aria-expanded'),'true');
  assert.equal(await guide.locator('#btnGridSnap').isVisible(),true);
  assert.equal(await guide.locator('#linkedPane').isVisible(),true);
  assert.equal(await guide.locator('#ui').evaluate(el=>getComputedStyle(el).backdropFilter),'none',
    'the scrolling inspector must not blur the WebGL/linked drawing layers');
  await guide.locator('#selSegment').selectOption('brakes');
  assert.equal((await guideState()).nodes[0].segment,'brakes');
  await guide.locator('#btnNextNode').click();
  await guide.locator('#selSegment').selectOption('lift');
  assert.equal((await guideState()).nodes[1].segment,'lift');
  await guide.locator('#btnPrevNode').click();
  await guide.locator('[data-editor-view="top"]').click();
  if(screenshots){
    await guide.screenshot({path:path.join(screenshots,'somelimits-segments.png')});
    await sideView.click();
    await guide.screenshot({path:path.join(screenshots,'somelimits-segments-side.png')});
    await guide.locator('[data-editor-view="top"]').click();
  }
  await guide.locator('#btnGridSnap').click();
  await guide.reload();
  await guide.waitForFunction(()=>window.__slBooted);
  await guide.locator('#btnStartBuild').click();
  assert.equal(await guide.locator('#selSegment').inputValue(),'brakes','segment choice survives reload');
  assert.equal(await advanced.getAttribute('aria-expanded'),'true','Advanced persists after reload');
  assert.equal(await guide.locator('#btnGridSnap').textContent(),'snap: 1m');
  await advanced.click();
  assert.equal(await guide.locator('#btnGridSnap').isVisible(),false);
  assert.equal(await guide.locator('#linkedPane').isVisible(),false);
  assert.equal(await guide.locator('[data-editor-view="top"]').getAttribute('aria-pressed'),'true');
  assert.deepEqual(guideErrors,[]);
  console.log('PASS desktop blank to ride: Starter loop and hand-built circuit both return to station with lap results; SIDE view and segment preference restored');
  for(const preset of ['classic','oval','wild','loop']){
    await guide.reload();
    await guide.waitForFunction(()=>window.__slBooted);
    await guide.locator(`#titleScreen [data-preset="${preset}"]`).click();
    await finishBrowserLap(guide);
    await guide.locator('#btnLapEdit').click();
    console.log('PASS full browser lap: '+preset);
  }
  await guide.evaluate(()=>{
    const nodes=[[-58,58],[-58,-58],[58,-58],[58,58]].map(([x,z],i)=>({x,z,h:3,bank:0,station:i===0}));
    localStorage.setItem('somelimits-autosave-v1',JSON.stringify({name:'Assist workshop',building:false,nodes}));
  });
  await guide.reload();
  await guide.waitForFunction(()=>window.__slBooted);
  await guide.locator('#btnStartBuild').click();
  await desktopSegmentPicker.selectOption('booster');
  const boosterInput=guide.locator('#inpBoosterSpeed');
  assert.equal(await boosterInput.inputValue(),'25');
  await boosterInput.fill('32');
  await boosterInput.press('Tab');
  assert.equal((await guideState()).nodes[0].boosterKmh,32);
  const warningButton=guide.locator('#btnRideWarnings');
  await warningButton.waitFor({state:'visible'});
  assert.match(await warningButton.textContent(),/^\d+ warnings?$/);
  assert.equal(await guide.locator('#dsV').textContent(),'32 km/h','the powered estimate includes the Booster');
  if(screenshots)await guide.screenshot({path:path.join(screenshots,'somelimits-assist-desktop.png')});
  await guide.locator('#btnAdvanced').click();
  await guide.locator('[data-editor-view="3d"]').click();
  if(screenshots)await guide.screenshot({path:path.join(screenshots,'somelimits-assist-3d.png')});
  await guide.locator('[data-editor-view="top"]').click();
  await warningButton.click();
  assert.notEqual(await guide.locator('#nodeIdx').textContent(),'#1 of 4','warning jumps from the Booster to an unpowered span');
  assert.match(await guide.locator('#toast').textContent(),/minimum-speed crawl/);
  await guide.locator('#rngH').evaluate(el=>{
    el.value='15';
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await guide.locator('#rngB').evaluate(el=>{
    el.value='30';
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
  });
  const rough=await guideState();
  await guide.locator('#btnSmooth').click();
  const eased=await guideState();
  assert.equal(eased.nodes.filter((n,i)=>n.h!==rough.nodes[i].h && n.bank!==rough.nodes[i].bank).length,3);
  await guide.locator('#btnUndo').click();
  assert.deepEqual(await guideState(),rough,'one Undo restores all smoothed nodes and their segment types');
  console.log('PASS desktop ride assist: adjustable Booster, warning jump, Smooth and one-step Undo');
  await guide.evaluate(()=>{
    const nodes=[3,15].map((h,i)=>({x:0,z:0,h,bank:i*60,station:i===0}));
    localStorage.setItem('somelimits-autosave-v1',JSON.stringify({name:'Vertical draft',building:true,nodes}));
  });
  await guide.reload();
  await guide.waitForFunction(()=>window.__slBooted);
  await guide.locator('#btnStartBuild').click();
  const stacked=await guideState();
  await guide.locator('#btnSmooth').click();
  assert.deepEqual((await guideState()).nodes.map(n=>n.h),[3,15]);
  assert.deepEqual((await guideState()).nodes.map(n=>n.bank),[30,30]);
  assert.equal(await guide.locator('#dsLen').textContent(),'12 m');
  await guide.locator('#btnUndo').click();
  assert.deepEqual(await guideState(),stacked);
  console.log('PASS stacked vertical draft stays drawable and smoothing can be undone');
  await guide.evaluate(()=>{
    const nodes=[[-110,110],[-110,-110],[110,-110],[110,110]].map(([x,z],i)=>({x,z,h:3,bank:0,station:i===0,
      ...(i===2&&{segment:'booster',boosterKmh:36})}));
    localStorage.setItem('somelimits-autosave-v1',JSON.stringify({name:'Late Booster',building:false,nodes}));
  });
  await guide.reload();
  await guide.waitForFunction(()=>window.__slBooted);
  await guide.locator('#btnStartBuild').click();
  await guide.locator('#rideAnalysisStatus').waitFor({state:'visible'});
  assert.match(await guide.locator('#rideAnalysisStatus').textContent(),/Lap too slow to analyze fully/);
  assert.match(await warningButton.textContent(),/\(partial\)/);
  assert.equal(await guide.locator('#dsV').textContent(),'—');
  console.log('PASS long-lap preview marks warnings partial and withholds the unchecked Booster speed');
  await warningButton.click();
  const noFixState=await guideState();
  await guide.getByRole('button',{name:'Fix Point 2: long minimum-speed crawl',exact:true}).click();
  assert.match(await guide.locator('#rideFixStatus').textContent(),/Could not clear.*Track unchanged/);
  assert.deepEqual(await guideState(),noFixState);
  assert.equal(await guide.locator('#btnUndo').isDisabled(),true);

  await guide.evaluate(()=>{
    const nodes=[[-22,22,3],[-22,7,65],[-22,-7,3],[-22,-22,3],[22,-22,3],[22,22,3]]
      .map(([x,z,h],i)=>({x,z,h,bank:0,station:i===0}));
    localStorage.setItem('somelimits-autosave-v1',JSON.stringify({name:'Speed preview workshop',building:false,nodes}));
  });
  await guide.reload();
  await guide.waitForFunction(()=>window.__slBooted);
  await guide.locator('#btnStartBuild').click();
  await warningButton.waitFor({state:'visible'});
  const speedToggle=guide.locator('#btnSpeedColor');
  const speedLegend=guide.locator('#speedLegend');
  const untouched=await guideState();
  assert.equal(await speedToggle.getAttribute('aria-pressed'),'false');
  if(await guide.locator('#btnAdvanced').getAttribute('aria-expanded')==='false')
    await guide.locator('#btnAdvanced').click();
  if(!(await guide.locator('#linkedPane').isVisible())) await guide.locator('#btnLinkedPane').click();
  const colors=()=>guide.evaluate(()=>window.__testDraftColors());
  const linkedImage=()=>guide.locator('#linkedCanvas').evaluate(canvas=>canvas.toDataURL());
  for(const view of ['top','side']){
    await guide.locator(`[data-editor-view="${view}"]`).click();
    const normal=await colors(), linked=await linkedImage();
    assert.ok(normal.segment&&!normal.speed);
    await speedToggle.click();
    assert.equal(await speedLegend.isVisible(),true);
    const heat=await colors();
    assert.ok(heat.speed&&!heat.segment);
    assert.notDeepEqual(heat.colors,normal.colors);
    assert.notEqual(await linkedImage(),linked,'the linked canvas paints predicted speed');
    await speedToggle.click();
    assert.deepEqual(await colors(),normal,'turning speed colors off restores exact segment colors');
    assert.equal(await linkedImage(),linked);
  }
  assert.deepEqual(await guideState(),untouched);
  assert.equal(await guide.locator('#btnUndo').isDisabled(),true);
  await speedToggle.click();
  assert.deepEqual((await guide.evaluate(()=>window.__testWorkspace())).painted,[false,true,true]);
  await assertCleanRide(guide);
  await guide.locator('#selSegment').selectOption('booster');
  await guide.locator('[data-editor-view="3d"]').click();
  assert.equal((await guide.evaluate(()=>window.__testWorkspace())).painted[0],true,'3D displays the Booster ribbon in edit');
  await assertCleanRide(guide);
  await guide.locator('#btnUndo').click();
  await guide.locator('[data-editor-view="side"]').click();
  console.log('PASS desktop POV: hides editor DOM, handles, warnings, heat and 3D Booster paint; restores workspace');
  await warningButton.click();
  const highGFix=guide.getByRole('button',{name:'Fix Point 2: high vertical G',exact:true});
  for(const view of ['top','side']){
    await guide.locator(`[data-editor-view="${view}"]`).click();
    for(const button of [highGFix,guide.locator('#btnHideRideWarnings'),warningButton]){
      await button.press('ArrowDown');
      assert.deepEqual(await guideState(),untouched,view+' arrows on warning buttons do not edit points');
    }
  }
  await nameInput.fill('Warning keyboard test');
  await highGFix.focus();
  await highGFix.press('Control+z');
  assert.deepEqual(await guideState(),untouched,'Ctrl+Z works from a warning-list button');
  await highGFix.press('Meta+Shift+z');
  assert.equal((await guideState()).name,'Warning keyboard test');
  await highGFix.press('Control+s');
  assert.ok(await guide.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-library-v1'))
    .some(entry=>entry.name==='Warning keyboard test')));
  await highGFix.press('Control+z');
  console.log('PASS warning buttons keep native arrows and preserve undo, redo and quick-save');
  if(screenshots){
    await guide.locator('#btnFrameView').click();
    await guide.waitForFunction(()=>getComputedStyle(document.getElementById('toast')).display==='none');
    await guide.screenshot({path:path.join(screenshots,'somelimits-nl1-fixes-desktop.png')});
  }
  await highGFix.click();
  assert.match(await guide.locator('#rideFixStatus').textContent(),/^Fixed Point 2/);
  assert.ok((await guideState()).nodes[1].h<untouched.nodes[1].h);
  await guide.waitForFunction(()=>!document.querySelector('[aria-label="Fix Point 2: high vertical G"]')||
    document.getElementById('rideWarningList').hidden);
  await guide.locator('#btnUndo').click();
  assert.deepEqual(await guideState(),untouched);
  console.log('PASS warning Fix commits cleared high G in one Undo step and rolls back an unverifiable fix');
  console.log('PASS speed colors paint TOP, SIDE and the linked canvas; Off restores exact segment colors without an edit');
  assert.deepEqual(guideErrors,[]);
  await guidedDesktop.close();

  // Desktop: real game boot, editing, autosave, library save and lazy PNG.
  const desktop=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,acceptDownloads:true});
  const p=await desktop.newPage();
  const deskErrors=await prepare(p);
  const supports=await p.evaluate(()=>window.__slSupports);
  assert.ok(supports && supports.centreBruteUpperBound>0,'supports not generated');
  assert.ok(supports.centreCandidatesTested < supports.centreBruteUpperBound,
    'support index not used by real WebGL build');
  await p.locator('#btnStartBuild').click();
  assert.equal(await p.locator('#titleScreen').evaluate(el=>el.classList.contains('open')),false);
  const before=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.ok(before?.nodes?.length>=4,'classic preset missing');
  const firstHeight=before.nodes[0].h;
  await p.locator('#rngH').evaluate(el=>{
    el.value='20';
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
  });
  const after=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(after.nodes[0].h,20,'height slider did not commit to autosave');
  assert.equal(after.nodes[0].bank,before.nodes[0].bank,'height edit moved the bank');
  /* The checkbox selects WHICH point is the station. Unchecking
     the only station must not silently strip the role from all nodes. */
  await p.locator('#chkStation').click(); // app intentionally rechecks sole station
  assert.equal(await p.locator('#chkStation').isChecked(),true,
    'the unique station cannot be unchecked');
  const afterStationClick=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(afterStationClick.nodes.filter(n=>n.station).length,1);
  await p.locator('#btnSaveLib').click();
  const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-library-v1')));
  assert.ok(saved?.length===1,'library save did not create an entry');
  assert.equal(saved[0].thumb,undefined,'library wrote a PNG into persistent storage');
  await p.locator('#btnLibrary').click();
  await p.waitForFunction(()=>document.querySelector('.libcard img')?.src.startsWith('data:image/png'),null,{timeout:30000});
  const image=await p.locator('.libcard img').first().evaluate(el=>({complete:el.complete,w:el.naturalWidth}));
  assert.ok(image.complete && image.w>0,'visible library thumbnail did not load');
  assert.deepEqual(deskErrors,[],'desktop page errors after editing');
  console.log('PASS desktop WebGL: boot, supports, station, height edit, autosave, library, visible blueprint (from '+firstHeight+'m)');

  await p.locator('#btnLibClose').click();
  const libraryState=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-library-v1')));
  const coasterName=p.locator('#inpName');
  await coasterName.fill('Quick-save draft name');
  await coasterName.press('Control+s');
  const namedSaves=await libraryState();
  assert.deepEqual(namedSaves.find(entry=>entry.id===saved[0].id),saved[0],
    'quick-saving a new name must preserve the original library entry');
  const namedSave=namedSaves.find(entry=>entry.name==='Quick-save draft name');
  assert.ok(namedSave,'quick-save commits the name field before saving');
  await p.locator('#btnAdvanced').click();
  const coord=p.locator('#inpNodeX');
  const newX=Number(await coord.inputValue())+1;
  await coord.fill(String(newX));
  await coord.press('Meta+s');
  const movedSave=(await libraryState()).find(entry=>entry.id===namedSave.id);
  assert.equal(movedSave.nodes[0].x,newX,'quick-save commits the pending coordinate before saving');
  await p.locator('#btnLibrary').click();
  const card=p.locator('.libcard').filter({hasText:saved[0].name});
  await card.locator('[data-act="rename"]').click();
  const renameField=p.locator('.libcard .nm input');
  await renameField.fill('Quick-save draft name');
  await renameField.press('Control+s');
  const renamedSaves=await libraryState();
  assert.notDeepEqual(saved[0].nodes,movedSave.nodes,'exercise a same-name collision with different geometry');
  assert.deepEqual(renamedSaves.find(entry=>entry.id===saved[0].id),{...saved[0],name:'Quick-save draft name'},
    'Ctrl+S in an inline rename changes the name only');
  assert.deepEqual(renamedSaves.find(entry=>entry.id===namedSave.id),movedSave,
    'the card sharing the new name is not affected');
  assert.deepEqual(await p.locator('.libcard .nm').allTextContents(),
    ['Quick-save draft name','Quick-save draft name'],'open library shows both cards');
  await p.locator('#btnLibClose').click();
  await p.locator('#btnAdvanced').click();
  console.log('PASS quick-save commits pending name, coordinate and library rename edits without overwriting other saves');

  // Browser-level recovery: download a 1-node open draft and import
  // the same real JSON file without accidentally closing the track.
  await p.locator('#btnNew').click();
  await p.locator('#btnNew').click(); // two-click guard when edits exist
  await p.waitForFunction(() => {
    const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return st?.building === true && st.nodes?.length === 0;
  });
  const blankControls=await p.evaluate(()=>({
    index:document.querySelector('#nodeIdx').textContent,
    hLabel:document.querySelector('#hVal').textContent,
    bLabel:document.querySelector('#bVal').textContent,
    heightDisabled:document.querySelector('#rngH').disabled,
    bankDisabled:document.querySelector('#rngB').disabled,
    stationDisabled:document.querySelector('#chkStation').disabled,
    segmentDisabled:document.querySelector('#selSegment').disabled,
    deleteDisabled:document.querySelector('#btnDel').disabled,
    nodeCount:document.querySelector('#dsN').textContent,
    length:document.querySelector('#dsLen').textContent
  }));
  assert.deepEqual(blankControls,{
    index:'-',hLabel:'-',bLabel:'-',heightDisabled:true,bankDisabled:true,
    stationDisabled:true,segmentDisabled:true,deleteDisabled:true,
    nodeCount:'0',length:'-'
  },'empty draft must not display old node controls or previous stats');
  await p.mouse.click(850,480); // free canvas area, not the side panel
  await p.waitForFunction(() => {
    const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return st?.building === true && st.nodes?.length === 1 && st.nodes[0].station === true;
  });
  assert.equal(await p.locator('#rngH').isDisabled(),false,'height editor returns with a station');
  assert.equal(await p.locator('#rngB').isDisabled(),false,'bank editor returns with a station');
  assert.equal(await p.locator('#chkStation').isDisabled(),true,'station checkbox locked while building');
  assert.equal(await p.locator('#dsN').textContent(),'1','one station is one actual node');
  assert.match(await p.locator('#dsH').textContent(),/3\.0 m/,'lone station height must be real');
  const downloadPending=p.waitForEvent('download');
  await p.locator('#btnExportJson').click();
  const downloaded=await downloadPending;
  assert.ok(downloaded.suggestedFilename().endsWith('.somelimits-draft.json'));
  const readStream=await downloaded.createReadStream(),chunks=[];
  for await(const chunk of readStream) chunks.push(chunk);
  const exported=Buffer.concat(chunks),draft=JSON.parse(exported.toString('utf8'));
  assert.equal(draft.app,'somelimits');
  assert.equal(draft.building,true);
  assert.equal(draft.nodes.length,1);
  const stationBefore=draft.nodes[0];
  await p.locator('#fileImp').setInputFiles([{
    name:'restored.somelimits-draft.json',mimeType:'application/json',buffer:exported
  }]);
  await p.waitForFunction((expected) => {
    const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return st?.building === true && st.nodes?.length === 1 &&
      st.nodes[0].x === expected.x && st.nodes[0].z === expected.z &&
      st.nodes[0].station === true;
  },stationBefore,{timeout:10000});
  assert.deepEqual(deskErrors,[], 'desktop errors after exporting/importing open draft');
  console.log('PASS desktop draft rescue: 1-node open build exported and restored without closing the circuit');
  /* Round 32: actual simultaneous 3D + independently editable SIDE/FRONT
     drafting canvas, no second WebGL renderer, same points and history. */
  await p.locator('#btnAdvanced').click();
  assert.equal(await p.locator('#linkedPane').isVisible(),true,
    'roomy desktop should show linked drawing by default');
  await p.locator('[data-editor-view="3d"]').click();
  await p.locator('[data-linked-view="side"]').click();
  await p.locator('#linkedFit').click();
  const linkedPixel=async projection=>p.evaluate(async v=>{
    const lib=await import('/play/linked-drafter.js');
    const n=JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[0];
    const rect=document.getElementById('linkedCanvas').getBoundingClientRect();
    const vp=lib.fitLinkedView(v,[n],[],rect.width,rect.height);
    const pixel=lib.planeToCanvas(vp,lib.planePoint(v,n),rect.width,rect.height);
    return {x:rect.x+pixel.x,y:rect.y+pixel.y};
  },projection);
  const initialLinked=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const sidePixel=await linkedPixel('side');
  await p.mouse.move(sidePixel.x,sidePixel.y);
  await p.mouse.down();
  await p.mouse.move(sidePixel.x+42,sidePixel.y-33,{steps:8});
  await p.mouse.up();
  await p.waitForFunction(before=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===1&&d.nodes[0].h>before.nodes[0].h+1&&
      d.nodes[0].x>before.nodes[0].x+2;
  },initialLinked,{timeout:15000});
  const afterLinkedSide=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(afterLinkedSide.nodes[0].z,initialLinked.nodes[0].z,'SIDE linked drag preserves hidden Z exactly');
  assert.equal(afterLinkedSide.nodes[0].bank,initialLinked.nodes[0].bank,'SIDE linked drag never changes banking');
  assert.equal(afterLinkedSide.nodes[0].station,true,'SIDE linked drag preserves station');
  assert.equal(await p.locator('[data-editor-view="3d"]').getAttribute('aria-pressed'),'true',
    'secondary 2D editing cannot hijack the main 3D camera');
  await p.locator('#btnUndo').click();
  assert.deepEqual((await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    initialLinked.nodes,'one linked drag should Undo as exactly one track edit');
  await p.locator('#btnRedo').click();
  assert.deepEqual((await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    afterLinkedSide.nodes,'Redo restores the original linked drag');
  await p.locator('[data-linked-view="front"]').click();
  await p.locator('#linkedFit').click();
  const frontPixel=await linkedPixel('front');
  await p.mouse.move(frontPixel.x,frontPixel.y);
  await p.mouse.down();
  await p.mouse.move(frontPixel.x+36,frontPixel.y,{steps:7});
  await p.mouse.up();
  await p.waitForFunction(before=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===1 && d.nodes[0].z<before.z-1;
  },afterLinkedSide.nodes[0],{timeout:15000});
  const afterLinkedFront=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(afterLinkedFront.nodes[0].x,afterLinkedSide.nodes[0].x,'FRONT linked drag preserves hidden X');
  assert.equal(afterLinkedFront.nodes[0].h,afterLinkedSide.nodes[0].h,'horizontal FRONT drag preserves height');
  await p.locator('#btnUndo').click();
  assert.deepEqual((await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    afterLinkedSide.nodes,'FRONT drag Undo returns preceding drawing');
  await p.locator('[data-linked-view="side"]').click();
  await p.locator('#linkedFit').click();
  const endPoint=await linkedPixel('side');
  await p.mouse.click(endPoint.x+72,endPoint.y-32);
  await p.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.building && d.nodes.length===2;
  },null,{timeout:15000});
  const addedLinked=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(addedLinked.nodes[1].z,afterLinkedSide.nodes[0].z,
    'tapping SIDE linked paper adds next node while retaining hidden Z');
  assert.ok(addedLinked.nodes[1].h>afterLinkedSide.nodes[0].h+1,
    'SIDE linked paper can draw an uphill segment with 3D still visible');
  /* Round 34: Shift is an explicit tangent-shaping constraint. It is
     available on the desktop drawing paper, moves only the grabbed source
     node, and must create no new curve controls or hidden node changes. */
  await p.locator('#linkedFit').click();
  const tangentBefore=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const tangentPixel=await p.evaluate(async()=>{
    const lib=await import('/play/linked-drafter.js');
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    const rect=document.getElementById('linkedCanvas').getBoundingClientRect();
    const vp=lib.fitLinkedView('side',d.nodes,[],rect.width,rect.height);
    const px=lib.planeToCanvas(vp,lib.planePoint('side',d.nodes[0]),rect.width,rect.height);
    return {x:rect.x+px.x,y:rect.y+px.y};
  });
  await p.mouse.move(tangentPixel.x,tangentPixel.y);
  await p.mouse.down();
  await p.keyboard.down('Shift');
  await p.mouse.move(tangentPixel.x+44,tangentPixel.y-53,{steps:8});
  await p.keyboard.up('Shift');
  await p.mouse.up();
  await p.waitForFunction(before=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===2 && (d.nodes[0].x!==before.nodes[0].x || d.nodes[0].h!==before.nodes[0].h);
  },tangentBefore,{timeout:15000});
  const tangentAfter=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const dx=tangentAfter.nodes[0].x-tangentBefore.nodes[0].x;
  const dh=tangentAfter.nodes[0].h-tangentBefore.nodes[0].h;
  const tx=tangentBefore.nodes[1].x-tangentBefore.nodes[0].x;
  const th=tangentBefore.nodes[1].h-tangentBefore.nodes[0].h;
  assert.ok(Math.abs(dx*th-dh*tx)/Math.hypot(tx,th)<0.2,
    'desktop Shift-drag must constrain the linked SIDE node to its visible tangent');
  assert.deepEqual(tangentAfter.nodes.slice(1),tangentBefore.nodes.slice(1),
    'tangent shaping must not silently move neighboring source nodes');
  await p.locator('#btnUndo').click();
  await p.waitForFunction(before=>JSON.stringify(JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes)===JSON.stringify(before.nodes),
    tangentBefore,{timeout:10000});
  /* The same constraint must be usable without a physical keyboard. The
     TANGENT toggle is intentionally editor-session-only: its only effect is
     to constrain this next drag, never to add document data. */
  await p.locator('#linkedTangent').click();
  assert.equal(await p.locator('#linkedTangent').getAttribute('aria-pressed'),'true',
    'tangent control must expose its locked state to keyboard and touch users');
  await p.mouse.move(tangentPixel.x,tangentPixel.y);
  await p.mouse.down();
  await p.mouse.move(tangentPixel.x+44,tangentPixel.y-53,{steps:8});
  await p.mouse.up();
  await p.waitForFunction(before=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===2 && (d.nodes[0].x!==before.nodes[0].x || d.nodes[0].h!==before.nodes[0].h);
  },tangentBefore,{timeout:15000});
  const toggledTangent=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const toggleDx=toggledTangent.nodes[0].x-tangentBefore.nodes[0].x;
  const toggleDh=toggledTangent.nodes[0].h-tangentBefore.nodes[0].h;
  assert.ok(Math.abs(toggleDx*th-toggleDh*tx)/Math.hypot(tx,th)<0.2,
    'TANGENT toggle constrains a pointer drag without a Shift key');
  assert.deepEqual(toggledTangent.nodes.slice(1),tangentBefore.nodes.slice(1),
    'TANGENT toggle must not move a neighboring source node');
  await p.locator('#btnUndo').click();
  await p.waitForFunction(before=>JSON.stringify(JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes)===JSON.stringify(before.nodes),
    tangentBefore,{timeout:10000});
  await p.locator('#linkedTangent').click();
  assert.equal(await p.locator('#linkedTangent').getAttribute('aria-pressed'),'false',
    'tangent control can be released before ordinary editing resumes');
  assert.equal(await p.evaluate(()=>localStorage.getItem('somelimits-linked-tangent-lock-v1')),'0',
    'turning tangent lock off persists only a workspace preference');
  await p.locator('#linkedCanvas').press('t');
  assert.equal(await p.locator('#linkedTangent').getAttribute('aria-pressed'),'true',
    'focused linked paper accepts T as a keyboard alternative to the visible toggle');
  assert.equal(await p.evaluate(()=>localStorage.getItem('somelimits-linked-tangent-lock-v1')),'1',
    'T shortcut persists the editor preference without touching the coaster');
  assert.deepEqual((await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    tangentBefore.nodes,'tangent preference cannot mutate a saved coaster');
  /* Undo restores the selected node too. Choose the intended point again
     through the real linked paper before testing its explicit nudge. */
  await p.mouse.click(tangentPixel.x,tangentPixel.y);
  const nudgeBefore=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  await p.locator('#linkedTangentForward').click();
  await p.waitForFunction(before=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===2 && (d.nodes[0].x!==before.nodes[0].x || d.nodes[0].h!==before.nodes[0].h);
  },nudgeBefore,{timeout:10000});
  const nudgeAfter=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const nudgeDx=nudgeAfter.nodes[0].x-nudgeBefore.nodes[0].x;
  const nudgeDh=nudgeAfter.nodes[0].h-nudgeBefore.nodes[0].h;
  assert.ok(Math.abs(nudgeDx*th-nudgeDh*tx)/Math.hypot(tx,th)<0.2,
    '+T nudge follows the same rail tangent as constrained drag');
  assert.deepEqual(nudgeAfter.nodes.slice(1),nudgeBefore.nodes.slice(1),
    '+T nudge must leave the neighboring source node untouched');
  await p.locator('#btnUndo').click();
  await p.waitForFunction(before=>JSON.stringify(JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes)===JSON.stringify(before.nodes),
    nudgeBefore,{timeout:10000});
  console.log('PASS desktop linked tangent: Shift, toggle, T shortcut and ±T nudge keep node edits explicit');
  await p.locator('#btnUndo').click();
  assert.deepEqual((await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    afterLinkedSide.nodes,'linked click-to-extend is a single undoable document edit');
  await p.locator('#linkedClose').click();
  assert.equal(await p.locator('#linkedPane').isVisible(),false,'linked close hides the pane');
  assert.equal(await p.locator('#btnLinkedPane').textContent(),'linked 2D pane: off',
    'closing the linked canvas must synchronize the main inspector toggle');
  await p.locator('#btnLinkedPane').click();
  assert.equal(await p.locator('#linkedPane').isVisible(),true,'inspector toggle reopens linked pane');
  assert.equal(await p.locator('#btnLinkedPane').textContent(),'linked 2D pane: on',
    'main inspector and linked view stay synchronized after reopening');
  /* Round 33: the linked window can move/resize without altering any
     source node or creating a second WebGL renderer, and its layout
     persists separately from the coaster document across reloads. */
  const originalLayout=await p.locator('#linkedPane').boundingBox();
  const nodesBeforeWindowMove=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes);
  await p.mouse.move(originalLayout.x+48,originalLayout.y+14);
  await p.mouse.down();
  await p.mouse.move(originalLayout.x+4,originalLayout.y-16,{steps:6});
  await p.mouse.up();
  const shiftedLayout=await p.locator('#linkedPane').boundingBox();
  assert.ok(shiftedLayout.x<originalLayout.x-25 && shiftedLayout.y<originalLayout.y-15,
    'dragging the empty pane header moves the entire linked window');
  await p.mouse.move(shiftedLayout.x+shiftedLayout.width-9,
    shiftedLayout.y+shiftedLayout.height-9);
  await p.mouse.down();
  await p.mouse.move(shiftedLayout.x+shiftedLayout.width+26,
    shiftedLayout.y+shiftedLayout.height+16,{steps:6});
  await p.mouse.up();
  const resizedLayout=await p.locator('#linkedPane').boundingBox();
  assert.ok(resizedLayout.width>=shiftedLayout.width+20 &&
    resizedLayout.height>=shiftedLayout.height+15,
    'lower-right lime grip resizes actual linked drawing canvas');
  const savedLayout=await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-linked-pane-layout-v1')));
  assert.ok(savedLayout&&savedLayout.left>=8&&savedLayout.width>=360,
    'window coordinates are validated and stored as editor-only preference');
  assert.deepEqual((await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes)),
    nodesBeforeWindowMove,'moving/resizing paper never alters coaster nodes or autosave');
  await p.reload({waitUntil:'commit',timeout:15000});
  await p.waitForFunction(()=>window.__slBooted===true,null,{timeout:14000});
  const reloadedLayout=await p.locator('#linkedPane').boundingBox();
  assert.ok(Math.abs(reloadedLayout.x-resizedLayout.x)<2 &&
    Math.abs(reloadedLayout.width-resizedLayout.width)<2 &&
    Math.abs(reloadedLayout.height-resizedLayout.height)<2,
    'linked paper size and position must survive reload without changing coaster');
  assert.deepEqual((await p.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes)),
    nodesBeforeWindowMove,'reload keeps source nodes identical after pane layout edits');
  assert.equal(await p.locator('#linkedTangent').getAttribute('aria-pressed'),'true',
    'saved tangent workspace preference restores independently of coaster nodes');
  console.log('PASS linked workspace WINDOW: header move, corner resize, independent stored layout, and exact restored nodes after reload');
  assert.deepEqual(deskErrors,[],'no errors in linked two-pane WebGL/Canvas2D workflow');
  console.log('PASS desktop LINKED 2D+3D: SIDE+FRONT actual drags, exact hidden axes, independent main 3D view, open-track placement, Undo/Redo and toggle');
  /* A continuous desktop software-WebGL render loop can starve the
     second Chromium page on GitHub's shared CPU runner. The two user
     journeys are independent, so retire desktop before mobile boots. */
  await desktop.close();

  const phoneBuild=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true});
  const phone=await phoneBuild.newPage();
  await accelerateLaps(phone);
  const phoneErrors=await prepare(phone);
  const phoneDoc=()=>phone.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  await phone.locator('#btnStartNew').tap();
  for(const selector of ['#btnStarterLoop','#btnRide','#btnPanel','#btnAdvanced','[data-editor-view="top"]','[data-editor-view="side"]']){
    const box=await phone.locator(selector).boundingBox();
    assert.ok(box.width>=40&&box.height>=40,selector+' needs a 40px touch target');
  }
  if(screenshots)await phone.screenshot({path:path.join(screenshots,'somelimits-phone-blank.png'),scale:'css'});
  await phone.locator('#btnStarterLoop').tap();
  assert.equal((await phoneDoc()).building,false,'Starter loop is reachable by touch');
  await phone.locator('#btnPanel').tap();
  await phone.locator('#btnUndo').tap();
  await phone.locator('#btnPanel').tap();
  assert.deepEqual((await phoneDoc()).nodes,[]);
  const points=[[111,475],[111,240],[281,240],[281,475]];
  for(const [i,[x,y]] of points.entries()){
    assert.equal(await phone.evaluate(([x,y])=>document.elementFromPoint(x,y)?.tagName,[x,y]),'CANVAS');
    await phone.touchscreen.tap(x,y);
    await phone.waitForFunction(count=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes.length===count,i+1);
    await phone.waitForTimeout(400);
  }
  assert.match(await phone.locator('#buildStep').textContent(),/CLOSE CIRCUIT/);
  const [x,y]=points.at(-1);
  const beforeDrag=await phoneDoc();
  const phoneTouch=await phoneBuild.newCDPSession(phone);
  await phoneTouch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  await phoneTouch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-10,y:y-6}]});
  await phoneTouch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-34,y:y-20}]});
  await phoneTouch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  const afterDrag=await phoneDoc();
  assert.deepEqual(afterDrag.nodes.slice(0,-1),beforeDrag.nodes.slice(0,-1),'drag must not move other points');
  assert.equal(afterDrag.nodes.length,4,'drag must not place new track');
  assert.notDeepEqual(afterDrag.nodes[3],beforeDrag.nodes[3],'touch drag moves the last node');
  await phone.locator('#btnPanel').tap();
  assert.equal(await phone.locator('#btnAdvanced').getAttribute('aria-expanded'),'false');
  const nodeIndex=phone.locator('#nodeIdx');
  const selected=(await nodeIndex.textContent()).trim();
  for (const id of ['btnPrevNode','btnNextNode']) {
    const target=phone.locator('#'+id);
    await target.scrollIntoViewIfNeeded();
    const box=await target.boundingBox();
    assert.ok(box.width>=40&&box.height>=40,'node navigation has 40px touch targets');
    await target.tap();
    assert.equal((await nodeIndex.textContent()).trim()===selected,id==='btnNextNode');
  }
  if(screenshots)await phone.screenshot({path:path.join(screenshots,'somelimits-phone-node-navigation.png'),scale:'css'});
  console.log('PASS phone Simple Inspector: prev and next select nodes by touch');
  const segmentPicker=phone.locator('#selSegment');
  await segmentPicker.scrollIntoViewIfNeeded();
  const segBox=await segmentPicker.boundingBox();
  assert.ok(segBox.width>=40&&segBox.height>=40);
  assert.equal(await segmentPicker.evaluate(el=>{
    const r=el.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;
  }),true,'inspector must not sit under the view dock');
  assert.equal(await phone.locator('#editorDock').isVisible(),false);
  if(screenshots)await phone.screenshot({path:path.join(screenshots,'somelimits-phone-inspector.png'),scale:'css'});
  await segmentPicker.selectOption('booster');
  const phoneBoost=phone.locator('#inpBoosterSpeed');
  await phoneBoost.scrollIntoViewIfNeeded();
  for (const target of [phoneBoost,phone.locator('#btnSmooth')]) {
    const box=await target.boundingBox();
    assert.ok(box.width>=40&&box.height>=40,'new inspector controls have 40px touch targets');
  }
  assert.equal(await phoneBoost.inputValue(),'25');
  if(screenshots)await phone.screenshot({path:path.join(screenshots,'somelimits-assist-phone-inspector.png'),scale:'css'});
  await phone.locator('#btnPanel').tap();
  const closeBox=await phone.locator('#btnCloseCircuit').boundingBox();
  assert.ok(closeBox.width>=40&&closeBox.height>=40);
  if(screenshots)await phone.screenshot({path:path.join(screenshots,'somelimits-phone-closable.png'),scale:'css'});
  await phone.locator('#btnCloseCircuit').tap();
  const phoneWarning=phone.locator('#btnRideWarnings');
  await phoneWarning.waitFor({state:'visible'});
  const warningBox=await phoneWarning.boundingBox();
  assert.ok(warningBox.width>=40&&warningBox.height>=40);
  if(screenshots){
    await phone.waitForFunction(()=>getComputedStyle(document.getElementById('toast')).display==='none');
    await phone.screenshot({path:path.join(screenshots,'somelimits-assist-phone.png'),scale:'css'});
  }
  await finishBrowserLap(phone,{touch:true});
  if(screenshots)await phone.screenshot({path:path.join(screenshots,'somelimits-phone-lap.png'),scale:'css'});
  await phone.locator('#btnLapEdit').tap();
  assert.equal(await phone.locator('[data-editor-view="top"]').getAttribute('aria-pressed'),'true');
  assert.deepEqual(phoneErrors,[]);
  console.log('PASS 390x844 touch build: Starter loop, station, points, drag, inspector, close circuit and full lap');
  await phone.evaluate(()=>{
    const nodes=[[-25,25],[-25,-25],[25,-25],[25,25]].map(([x,z],i)=>({x,z,h:3,bank:0,station:i===0}));
    localStorage.setItem('somelimits-autosave-v1',JSON.stringify({name:'Touch workshop',building:false,nodes}));
    localStorage.setItem('somelimits-library-v1','[]');
  });
  await phone.reload();
  await phone.waitForFunction(()=>window.__slBooted);
  await phone.locator('#btnStartBuild').tap();
  const phoneBeforeFix=await phoneDoc();
  const phoneSpeed=phone.locator('#btnSpeedColor'), phoneShare=phone.locator('#btnShare');
  await phoneWarning.waitFor({state:'visible'});
  await phoneSpeed.tap();
  await phone.locator('#speedLegend').waitFor({state:'visible'});
  await phoneWarning.tap();
  const crawlFix=phone.getByRole('button',{name:'Fix Point 2: long minimum-speed crawl',exact:true});
  for(const button of [phoneSpeed,phoneShare,crawlFix]){
    const box=await button.boundingBox();
    assert.ok(box.width>=40&&box.height>=40,'phone ride-assist actions have 40px touch targets');
  }
  if(screenshots){
    await phone.locator('#btnFrameView').tap();
    await phone.waitForFunction(()=>getComputedStyle(document.getElementById('toast')).display==='none');
    await phone.screenshot({path:path.join(screenshots,'somelimits-nl1-fixes-phone.png'),scale:'css'});
  }
  await crawlFix.tap();
  assert.match(await phone.locator('#rideFixStatus').textContent(),/^Fixed Point 2/);
  assert.equal((await phoneDoc()).nodes[1].boosterKmh,25);
  await phone.locator('#btnPanel').tap();
  await phone.locator('#btnUndo').tap();
  assert.deepEqual(await phoneDoc(),phoneBeforeFix);
  await phone.locator('#btnPanel').tap();
  if(await phone.locator('#btnHideRideWarnings').isVisible()) await phone.locator('#btnHideRideWarnings').tap();
  await phoneBuild.grantPermissions(['clipboard-read','clipboard-write'],{origin:new URL(baseURL).origin});
  await phoneShare.tap();
  await phone.waitForFunction(()=>document.getElementById('toast').textContent.includes('share link copied'));
  const sharedUrl=await phone.evaluate(()=>navigator.clipboard.readText());
  assert.match(sharedUrl,/\/play\/#c=[\w-]+$/);
  assert.equal(new URL(phone.url()).hash,'','copying a link does not replace the address');
  await phone.evaluate(()=>{
    const nodes=[[-25,25,0.5],[-25,-25,0.5],[25,-25,10],[25,25,10]]
      .map(([x,z,h],i)=>({x,z,h,bank:0,station:i===0}));
    localStorage.setItem('somelimits-autosave-v1',JSON.stringify({name:'Unrelated local draft',nodes,building:false}));
  });
  await phone.reload();
  await phone.waitForFunction(()=>window.__slBooted);
  await phone.locator('#btnStartBuild').tap();
  await phone.locator('#btnPanel').tap();
  await phone.locator('#btnAdd').tap();
  const refinedAutosave=await phone.evaluate(()=>localStorage.getItem('somelimits-autosave-v1'));
  const refinedNodes=JSON.parse(refinedAutosave).nodes;
  assert.equal(refinedNodes.length,5);
  assert.ok(refinedNodes[1].h<0.5,'refinement inserts a point below the import height minimum');
  await phone.locator('#btnPanel').tap();
  await phone.reload();
  await phone.waitForFunction(()=>window.__slBooted);
  assert.equal(await phone.evaluate(()=>localStorage.getItem('somelimits-autosave-v1')),refinedAutosave);
  console.log('PASS browser reload keeps an ordinary refined point below 0.5 m byte-for-byte');
  await phone.goto(sharedUrl);
  await phone.waitForFunction(()=>document.getElementById('toast').textContent.includes('as an unsaved copy'));
  assert.equal(await phone.locator('#inpName').inputValue(),'Touch workshop');
  assert.equal((await phoneDoc()).name,'Unrelated local draft','opening a shared copy does not overwrite an autosave');
  assert.equal(await phone.evaluate(()=>localStorage.getItem('somelimits-library-v1')),'[]');
  await phone.reload();
  await phone.waitForFunction(()=>window.__slBooted);
  assert.equal(new URL(phone.url()).hash,new URL(sharedUrl).hash);
  assert.equal(await phone.locator('#inpName').inputValue(),'Touch workshop','refresh reopens the unsaved share');
  assert.equal((await phoneDoc()).name,'Unrelated local draft');
  assert.equal(await phone.evaluate(()=>localStorage.getItem('somelimits-library-v1')),'[]');
  for(const [hash,message] of [['%bad','Invalid share link'],['A'.repeat(65537),'Share link is too large']]){
    await phone.evaluate(hash=>{ location.hash='c='+hash; },hash);
    await phone.waitForFunction(message=>document.getElementById('toast').textContent.includes(message),message);
    assert.equal(await phone.locator('#inpName').inputValue(),'Touch workshop');
  }
  await phone.locator('#btnPanel').tap();
  const phoneName=phone.locator('#inpName');
  await phoneName.fill('Edited share');
  await phoneName.press('Tab');
  assert.equal(new URL(phone.url()).hash,'','the first persisted edit clears the share hash');
  await phone.reload();
  await phone.waitForFunction(()=>window.__slBooted);
  assert.equal(await phoneName.inputValue(),'Edited share','refresh keeps the edited share');
  const phoneLibrary=()=>phone.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-library-v1')));
  const [recoveredClosed]=await phoneLibrary();
  assert.equal(recoveredClosed.name,'Recovered draft: Unrelated local draft');
  assert.equal(recoveredClosed.recoveredAutosave,refinedAutosave,'recovery archives the exact autosave bytes');
  assert.ok(!recoveredClosed.building);
  await phone.locator('#btnStartLibrary').tap();
  const recoveredRefined=phone.locator('.libcard').filter({hasText:recoveredClosed.name});
  await recoveredRefined.getByRole('button',{name:'open',exact:true}).tap();
  assert.equal(JSON.stringify((await phoneDoc()).nodes),JSON.stringify(refinedNodes),'opening a recovered draft does not re-normalize its nodes');
  console.log('PASS autosave recovery preserves exact bytes and reopens a sub-minimum refined point without clamping');
  const openLocal={
    name:'Unfinished local track',building:true,
    nodes:[{x:17,z:-15,h:3,bank:0,lift:false,station:true},{x:18,z:5,h:13,bank:35,lift:false,station:false}]
  };
  await phone.evaluate(draft=>localStorage.setItem('somelimits-autosave-v1',JSON.stringify(draft)),openLocal);
  await phone.goto(sharedUrl);
  await phone.waitForFunction(()=>document.getElementById('toast').textContent.includes('as an unsaved copy'));
  assert.deepEqual(await phoneDoc(),openLocal,'import leaves an unrelated open draft untouched');
  await phone.locator('#btnPanel').tap();
  await phone.locator('#btnSaveLib').tap();
  assert.equal(new URL(phone.url()).hash,'','saving also clears the share hash');
  await phone.reload();
  await phone.waitForFunction(()=>window.__slBooted);
  assert.equal(await phoneName.inputValue(),'Touch workshop','refresh keeps the explicitly saved share');
  const libAfterShare=await phoneLibrary();
  assert.ok(libAfterShare.some(entry=>entry.name==='Touch workshop'));
  assert.ok(libAfterShare.some(entry=>entry.name===recoveredClosed.name),'later recovery does not overwrite previous copies');
  await phone.locator('#btnStartLibrary').tap();
  const recoveredOpen=phone.locator('.libcard').filter({hasText:'Recovered draft: Unfinished local track'});
  await recoveredOpen.getByRole('button',{name:'open',exact:true}).tap();
  assert.deepEqual(await phoneDoc(),{...openLocal,name:'Recovered draft: Unfinished local track'});
  console.log('PASS shared coaster survives refresh; first edit and library save preserve prior autosaves as recoverable drafts');
  assert.deepEqual(phoneErrors,[]);
  console.log('PASS 390x844 touch: Fix crawl with Undo, Speed colors, clipboard share, unsaved link import and invalid/oversized rejection');
  await phoneBuild.close();

  // Mobile: 3x simulated device should render at 2x while preserving
  // touch-first blank-plot building. No external images or modes.
  const mobile=await browser.newContext({
    viewport:{width:390,height:844},deviceScaleFactor:3,
    isMobile:true,hasTouch:true
  });
  const mp=await mobile.newPage();
  const mobileErrors=await prepare(mp);
  assert.equal(await mp.locator('#linkedPane').isVisible(),false,
    'the secondary drafting canvas must never steal default 390px phone touch area');
  const dims=await mp.evaluate(()=>{
    const canvas=document.querySelector('#app canvas');
    const hint=document.querySelector('#hint');
    return {cssW:window.innerWidth,cssH:window.innerHeight,
      screenW:screen.width,visualW:window.visualViewport?.width,
      docClientW:document.documentElement.clientWidth,
      bodyScrollW:document.body.scrollWidth,
      hintBox:hint?.getBoundingClientRect().toJSON(),
      backingW:canvas.width,backingH:canvas.height};
  });
  console.log('MOBILE VIEWPORT METRICS: '+JSON.stringify(dims));
  assert.equal(dims.cssW,390,'mobile layout viewport expanded unexpectedly');
  assert.equal(dims.backingW,780,'3x device must draw at capped 2x DPR');
  assert.equal(dims.backingH,1688,'mobile canvas height must cap at 2x');
  await mp.locator('#btnStartNew').tap();
  assert.equal(await mp.locator('[data-editor-view="top"]').getAttribute('aria-pressed'),'true',
    'new coaster must start in 2D blueprint view');
  /* Existing real mobile cap/grip/orbit regressions explicitly exercise
     classic 3D; the new blueprint authoring journey runs afterward. */
  await mp.locator('#btnAdvanced').tap();
  await mp.locator('[data-editor-view="3d"]').tap();
  const blank=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(blank.building,true);
  assert.equal(blank.nodes.length,0,'new must begin with an empty plot');
  await mp.waitForFunction(()=>document.getElementById('hLabel').style.display==='none',
    null,{timeout:8000}); // no point = no floating number
  // The view/build dock may not steal the central build canvas.
  const centerHit=await mp.evaluate(()=>({
    tag:document.elementFromPoint(195,380)?.tagName,
    dock:document.getElementById('editorDock').getBoundingClientRect().toJSON()
  }));
  console.log('MOBILE BLUEPRINT DOCK '+JSON.stringify(centerHit));
  assert.equal(centerHit.tag,'CANVAS','editor view/build dock must not block central canvas');
  await mp.touchscreen.tap(195,380);
  await mp.waitForFunction(()=>{
    const doc=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return doc?.nodes?.length===1 && doc.nodes[0].station===true;
  },null,{timeout:8000});
  assert.deepEqual(mobileErrors,[],'mobile page errors after station tap');
  /* A first station has no spline, but its height label must already
     be visible. The old render-loop guard required track !== null. */
  await mp.waitForFunction(()=>{
    const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    const label=document.getElementById('hLabel');
    return st?.building&&st.nodes?.length===1&&label.style.display==='block'&&
      label.textContent===st.nodes[0].h.toFixed(1)+' m';
  },null,{timeout:10000});
  console.log('PASS mobile WebGL: 3x -> 2x raster, blank plot, station and first-point height label');

  /* Real Chromium touch events, not element.tap() or fake JS edits:
     the station has no cap/grip, so aiming a finger at its projected
     centre tests the same lime-node gesture users have. Frame Track
     puts the one point at the exact centre of the viewport. */
  await mp.evaluate(()=>document.getElementById('btnFrame').click());
  const original=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const station=original.nodes[0];
  const center={x:195,y:422};
  const cdp=await mobile.newCDPSession(mp);
  const finger=(id,x,y)=>({id,x,y});
  const send=(type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
  await send('touchStart',[finger(10,center.x,center.y)]);
  await send('touchMove',[finger(10,center.x,center.y-105)]);
  await send('touchEnd',[]);
  await mp.waitForFunction((before)=>{
    const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return st?.nodes?.length===1 && st.nodes[0].h > before.h+3;
  },station,{timeout:12000});
  const raised=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(raised.nodes[0].x,station.x,'vertical drag moved ground x');
  assert.equal(raised.nodes[0].z,station.z,'vertical drag moved ground z');
  assert.equal(raised.nodes[0].bank,station.bank,'vertical drag altered bank');
  assert.equal(raised.nodes[0].station,true,'vertical drag lost station role');
  await mp.evaluate(()=>document.getElementById('btnUndo').click());
  await mp.waitForFunction((before)=>{
    const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return st?.nodes?.length===1 && st.nodes[0].h===before.h;
  },station,{timeout:8000});
  await mp.evaluate(()=>document.getElementById('btnRedo').click());
  await mp.waitForFunction((h)=>{
    const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return st?.nodes?.length===1 && st.nodes[0].h===h;
  },raised.nodes[0].h,{timeout:8000});
  console.log('PASS true touch drag: raise one station point, unchanged x/z/bank, undo and redo');

  /* Simulate an interrupted touch: move the grabbed point, then
     lose window focus before finger-up. Uncommitted point movement
     must roll back, and a subsequent pointer must work normally. */
  await mp.evaluate(()=>document.getElementById('btnUndo').click());
  await mp.evaluate(()=>document.getElementById('btnFrame').click());
  await send('touchStart',[finger(21,center.x,center.y)]);
  await send('touchMove',[finger(21,center.x,center.y-80)]);
  await mp.waitForFunction((h)=>document.getElementById('hVal').textContent !== h.toFixed(1)+' m',
    station.h,{timeout:9000});
  await mp.evaluate(()=>window.dispatchEvent(new Event('blur')));
  await send('touchEnd',[]);
  await mp.waitForFunction((h)=>document.getElementById('hVal').textContent === h.toFixed(1)+' m',
    station.h,{timeout:9000});
  const aborted=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.deepEqual(aborted.nodes,original.nodes,'blur cannot commit a half drag');
  console.log('PASS interrupted touch: blur restores node and does not change persisted document');

  /* A second simultaneous touch is not an instruction to move the
     grabbed point with the passenger finger. It must undo the first
     uncommitted edit, hold OrbitControls while the grab is unresolved,
     and release all ownership when both fingers lift. */
  await mp.evaluate(()=>document.getElementById('btnFrame').click());
  await send('touchStart',[finger(31,center.x,center.y)]);
  await send('touchMove',[finger(31,center.x,center.y-85)]);
  await mp.waitForFunction(h=>document.getElementById('hVal').textContent !== h.toFixed(1)+' m',
    station.h,{timeout:9000});
  await send('touchStart',[finger(31,center.x,center.y-85),finger(32,center.x+50,center.y-25)]);
  await mp.waitForFunction(h=>document.getElementById('hVal').textContent === h.toFixed(1)+' m',
    station.h,{timeout:9000});
  await send('touchMove',[finger(31,center.x,center.y-120),finger(32,center.x+65,center.y-15)]);
  await send('touchEnd',[]);
  const afterPinch=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.deepEqual(afterPinch.nodes,original.nodes,'two-finger cancellation must not persist a half edit');

  /* Capture loss is distinct from pointercancel: some browsers
     drop it when focus changes or a gesture is handed to browser
     chrome. Revoke canvas capture while the finger remains down. */
  await mp.evaluate(()=>{
    const canvas=document.querySelector('#app canvas');
    canvas.addEventListener('pointerdown',e=>{window.__slTestActiveId=e.pointerId;},{capture:true});
    document.getElementById('btnFrame').click();
  });
  await send('touchStart',[finger(41,center.x,center.y)]);
  await send('touchMove',[finger(41,center.x,center.y-80)]);
  await mp.waitForFunction(h=>document.getElementById('hVal').textContent !== h.toFixed(1)+' m',
    station.h,{timeout:9000});
  const hadCapture=await mp.evaluate(()=>{
    const canvas=document.querySelector('#app canvas'),id=window.__slTestActiveId;
    if(id==null)return false;
    const held=canvas.hasPointerCapture(id);
    if(held)canvas.releasePointerCapture(id);
    return held;
  });
  assert.equal(hadCapture,true,'node drag must own pointer capture');
  /* Pointer Events processes a pending release at the NEXT pointer
     event; releasePointerCapture() does not guarantee synchronous
     lostpointercapture dispatch. Move while the finger is still
     down to trigger real browser capture-release ordering. */
  await send('touchMove',[finger(41,center.x,center.y-81)]);
  await mp.waitForFunction(h=>document.getElementById('hVal').textContent === h.toFixed(1)+' m',
    station.h,{timeout:9000});
  await send('touchEnd',[]);
  const afterLost=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.deepEqual(afterLost.nodes,original.nodes,'lostpointercapture must roll back uncommitted drag');

  /* The next touch must still work. This also detects a stuck
     activePtr or controlsHeld after either cancellation path. */
  await mp.evaluate(()=>document.getElementById('btnFrame').click());
  await send('touchStart',[finger(51,center.x,center.y)]);
  await send('touchMove',[finger(51,center.x,center.y-75)]);
  await send('touchEnd',[]);
  await mp.waitForFunction(h=>{
    const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return st?.nodes?.length===1&&st.nodes[0].h>h+3;
  },station.h,{timeout:12000});
  console.log('PASS multi-touch and capture loss: uncommitted drags roll back; next touch remains usable');

  /* This is the original playtest's companion: actual SIDEWAYS
     finger movement should change the plan x/z but not the point's
     height or banking. Unit tests only established the mutation
     helper; this exercises picking, axis intent and camera projection.
     The station is the sole node, so Frame Track centers it. */
  await mp.evaluate(()=>document.getElementById('btnFrame').click());
  const beforeSide=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const beforeNode=beforeSide.nodes[0];
  await send('touchStart',[finger(61,center.x,center.y)]);
  await send('touchMove',[finger(61,center.x+95,center.y+1)]);
  await send('touchEnd',[]);
  await mp.waitForFunction(before=>{
    const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return st?.nodes?.length===1 &&
      Math.hypot(st.nodes[0].x-before.x,st.nodes[0].z-before.z)>3;
  },beforeNode,{timeout:12000});
  const afterSide=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(afterSide.nodes[0].h,beforeNode.h,'sideways drag must not change height');
  assert.equal(afterSide.nodes[0].bank,beforeNode.bank,'sideways drag must not change banking');
  assert.equal(afterSide.nodes[0].station,true,'sideways drag must retain station role');
  await mp.evaluate(()=>document.getElementById('btnUndo').click());
  await mp.waitForFunction(before=>{
    const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return st?.nodes?.length===1 && st.nodes[0].x===before.x &&
      st.nodes[0].z===before.z;
  },beforeNode,{timeout:8000});
  await mp.evaluate(()=>document.getElementById('btnRedo').click());
  await mp.waitForFunction(after=>{
    const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return st?.nodes?.length===1 && st.nodes[0].x===after.x &&
      st.nodes[0].z===after.z;
  },afterSide.nodes[0],{timeout:8000});
  console.log('PASS sideways touch drag: x/z move, unchanged height/bank, undo/redo exactly restore coordinates');

  /* A newly placed station has ONE point and NO sampled track. It
     used to lack its orange cap and blue grip entirely. Project the
     documented 2.4m orange cap and 2.6m roll grip into the known
     Frame Track camera, then exercise the *actual* grabbable meshes
     with Chromium's real touch events. No test-only app hooks. */
  const gameSource=await readFile(path.join(root,'play/index.html'),'utf8');
  const gripSrcStart=gameSource.indexOf('function editGripRadius(n) {');
  const gripSrcEnd=gameSource.indexOf('function buildSelectedEditHandles()',gripSrcStart);
  assert.ok(gripSrcStart>=0&&gripSrcEnd>gripSrcStart,'grip radius must be implemented once in game source');
  const gripSrc=gameSource.slice(gripSrcStart,gripSrcEnd);
  async function loneHandlePixels(){
    await mp.evaluate(()=>document.getElementById('btnFrame').click());
    return mp.evaluate(async (gripSrc)=>{
      const THREE=await import('three');
      const doc=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
      const n=doc.nodes[0];
      const eye=new THREE.PerspectiveCamera(62,innerWidth/innerHeight,0.1,1000);
      eye.position.set(n.x+52,n.h+44,n.z+74);
      eye.lookAt(n.x,n.h,n.z);
      eye.updateMatrixWorld();
      const gripRadius=new Function('THREE','camera','COARSE','innerHeight',
        gripSrc+'\nreturn editGripRadius;')(THREE,eye,true,innerHeight)(n);
      const screen=(x,y,z)=>{
        const v=new THREE.Vector3(x,y,z).project(eye);
        return {x:Math.round((v.x+1)*innerWidth/2),
                y:Math.round((1-v.y)*innerHeight/2)};
      };
      /* A lone station's tangent is +X by definition; its side is
         world -Z and up is +Y. This works at ANY banking angle, so
         the browser can probe grip/cap overlap around +/-90 degrees
         instead of assuming the original zero-bank state. */
      const rad=THREE.MathUtils.degToRad(n.bank);
      return {cap:screen(n.x,n.h+2.4,n.z),
              grip:screen(n.x,n.h-Math.sin(rad)*gripRadius,
                n.z-Math.cos(rad)*gripRadius),
              rollDown:screen(n.x,n.h-gripRadius,n.z),
              node:screen(n.x,n.h,n.z),
              gripRadius,nodeData:{...n}};
    },gripSrc);
  }
  const beforeCap=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const capPix=await loneHandlePixels();
  console.log('LONE HANDLE PIXELS '+JSON.stringify(capPix));
  assert.equal(beforeCap.building,true);
  assert.equal(beforeCap.nodes.length,1);
  await send('touchStart',[finger(71,capPix.cap.x,capPix.cap.y)]);
  await send('touchMove',[finger(71,capPix.cap.x,capPix.cap.y-76)]);
  await mp.waitForFunction(h=>{
    const label=document.getElementById('hLabel');
    return label.style.display==='block'&&label.textContent.endsWith(' m')&&
      parseFloat(label.textContent)>h+2;
  },beforeCap.nodes[0].h,{timeout:11000});
  const whileCap=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.deepEqual(whileCap.nodes,beforeCap.nodes,
    'orange cap must not autosave an uncommitted touch movement');
  await send('touchEnd',[]);
  await mp.waitForFunction(h=>{
    const doc=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return doc?.nodes?.length===1&&doc.nodes[0].h>h+2;
  },beforeCap.nodes[0].h,{timeout:11000});
  const afterCap=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(afterCap.nodes[0].x,beforeCap.nodes[0].x,'orange cap moved x');
  assert.equal(afterCap.nodes[0].z,beforeCap.nodes[0].z,'orange cap moved z');
  assert.equal(afterCap.nodes[0].bank,beforeCap.nodes[0].bank,'orange cap moved bank');
  await mp.evaluate(()=>document.getElementById('btnUndo').click());
  await mp.waitForFunction(h=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[0].h===h,
    beforeCap.nodes[0].h,{timeout:8000});
  await mp.evaluate(()=>document.getElementById('btnRedo').click());
  await mp.waitForFunction(h=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[0].h===h,
    afterCap.nodes[0].h,{timeout:8000});
  console.log('PASS orange cap: first station precision touch drag, unchanged ground/bank, exact undo/redo');

  /* Return to zero bank and frame the newly raised station. A touch
     starting exactly on the blue grip, then moving to the -Y spoke,
     should roll the same one point toward +90 degrees. */
  const beforeGrip=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const gripPix=await loneHandlePixels();
  await send('touchStart',[finger(81,gripPix.grip.x,gripPix.grip.y)]);
  await send('touchMove',[finger(81,gripPix.rollDown.x,gripPix.rollDown.y)]);
  /* During an active drag the bank is updated in memory and in
     the on-screen slider, but autosave must NOT change until
     pointerup commits. Comparing the live text to localStorage
     here is a category error—and would make this test impossible. */
  await mp.waitForFunction(b=>{
    const label=document.getElementById('hLabel');
    const liveBank=parseInt(document.getElementById('bVal').textContent,10);
    return label.style.display==='block'&&Number.isFinite(liveBank)&&
      Math.abs(liveBank-b)>30 &&
      label.textContent==='bank '+liveBank+' deg';
  },beforeGrip.nodes[0].bank,{timeout:11000});
  const whileGrip=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.deepEqual(whileGrip.nodes,beforeGrip.nodes,
    'blue grip must not autosave an uncommitted touch movement');
  await send('touchEnd',[]);
  await mp.waitForFunction(b=>{
    const doc=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return doc?.nodes?.length===1&&Math.abs(doc.nodes[0].bank-b)>30;
  },beforeGrip.nodes[0].bank,{timeout:11000});
  const afterGrip=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(afterGrip.nodes[0].h,beforeGrip.nodes[0].h,'blue grip moved height');
  assert.equal(afterGrip.nodes[0].x,beforeGrip.nodes[0].x,'blue grip moved x');
  assert.equal(afterGrip.nodes[0].z,beforeGrip.nodes[0].z,'blue grip moved z');
  await mp.evaluate(()=>document.getElementById('btnUndo').click());
  await mp.waitForFunction(b=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[0].bank===b,
    beforeGrip.nodes[0].bank,{timeout:8000});
  await mp.evaluate(()=>document.getElementById('btnRedo').click());
  await mp.waitForFunction(b=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[0].bank===b,
    afterGrip.nodes[0].bank,{timeout:8000});
  console.log('PASS blue grip: first station bank touch drag, unchanged position/height, exact undo/redo');
  await mp.waitForFunction(h=>{
    const label=document.getElementById('hLabel');
    return label.style.display==='block'&&label.textContent===h.toFixed(1)+' m';
  },afterGrip.nodes[0].h,{timeout:8000});
  console.log('PASS first-point floating readout: height visible without spline; live cap height and grip bank; reset after release');

  /* The rolled blue grip comes closest to the orange cap near
     -90 degrees (the up-pointing bank orientation). Both have
     thumb-sized hit proxies, so a ray can hit BOTH. The aimed
     screen centre must pick the intended handle. Run each case
     in the actual WebGL page, not as a fake handler call. */
  for (const angle of [-90,-80,90]) {
    await mp.evaluate(bank=>{
      const slider=document.getElementById('rngB');
      slider.value=String(bank);
      slider.dispatchEvent(new Event('input',{bubbles:true}));
      slider.dispatchEvent(new Event('change',{bubbles:true}));
    },angle);
    await mp.waitForFunction(bank=>{
      const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
      return st?.nodes?.length===1&&st.nodes[0].bank===bank;
    },angle,{timeout:9000});
    const centers=await loneHandlePixels();
    const separation=Math.hypot(centers.cap.x-centers.grip.x,
      centers.cap.y-centers.grip.y);
    console.log('EXTREME BANK HANDLE CENTERS '+JSON.stringify({
      angle,cap:centers.cap,grip:centers.grip,node:centers.node,
      separation,gripRadius:centers.gripRadius
    }));
    assert.ok(separation>=8,'bank '+angle+' leaves cap and grip visually inseparable in mobile frame');
    const stored=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
    for(const [kind,expected] of [['cap','ns-resize'],['grip','grabbing']]){
      const pt=centers[kind],id=220+angle+ (kind==='grip'?1:0);
      const topElement=await mp.evaluate(point=>document.elementFromPoint(point.x,point.y)?.tagName,pt);
      assert.equal(topElement,'CANVAS','mobile dock must not cover '+kind+' at bank '+angle+' (screen '+pt.x+','+pt.y+')');
      await send('touchStart',[finger(id,pt.x,pt.y)]);
      const actual=await mp.evaluate(()=>document.querySelector('#app canvas').style.cursor);
      console.log('EXTREME HANDLE TOUCH '+JSON.stringify({angle,kind,actual,expected}));
      assert.equal(actual,expected,
        'touch exactly at '+kind+' center must select '+kind+' at bank '+angle);
      await send('touchEnd',[]);
    }
    /* A cap halo can cover the lime node's center even when the
       grip and cap correctly pick themselves. Editing the point
       directly is more important than halo ordering: touching
       the visible node must NOT initiate an orange or blue drag. */
    await send('touchStart',[finger(290+angle,centers.node.x,centers.node.y)]);
    const nodePick=await mp.evaluate(()=>document.querySelector('#app canvas').style.cursor);
    console.log('EXTREME LIME NODE PICK '+JSON.stringify({angle,nodePick}));
    assert.ok(nodePick!=='ns-resize'&&nodePick!=='grabbing',
      'lime node center at bank '+angle+' must not be stolen by precision controls');
    await send('touchEnd',[]);
    const afterTaps=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
    assert.deepEqual(afterTaps.nodes,stored.nodes,
      'testing handles with touch taps must not commit a false edit');
  }
  console.log('PASS extreme bank screen-space picking: orange cap and blue grip remain distinct at -90, -80 and +90 degrees');
  assert.deepEqual(mobileErrors,[],'mobile errors after precision handle and overlap touch tests');

  /* Round 25 genuine browser workflow: the rest of this test retained
     the old 3D gestures, now verify an actual blueprint lift crest
     continues LEVEL instead of magically falling to 3m. */
  await mp.evaluate(()=>{
    document.getElementById('btnNew').click();
    document.getElementById('btnNew').click();
  });
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.building && d.nodes.length===0 &&
      document.querySelector('[data-editor-view="top"]').getAttribute('aria-pressed')==='true';
  });
  await mp.touchscreen.tap(195,380);
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===1;
  });
  await mp.evaluate(()=>{
    const s=document.querySelector('#rngH');
    s.value='42.5';s.dispatchEvent(new Event('input',{bubbles:true}));
    s.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.[0]?.h===42.5;
  });
  /* Physical interaction, not a static source assertion:
     SIDE and FRONT must move the point in only the two displayed axes.
     The first lone node is centered by Frame Track in each view.
     Real touch-start/move/end and actual WebGL projection govern the edit. */
  async function projectedLoneElevation(view) {
    await mp.locator('[data-editor-view="'+view+'"]').tap();
    await mp.waitForFunction(which=>
      document.querySelector('[data-editor-view="'+which+'"]')?.getAttribute('aria-pressed')==='true',view);
    /* A real mobile tap immediately after changing projection can land while
       OrbitControls has not rendered its new drawing plane on a busy CI
       worker. Wait one presented frame before deriving the physical pixel. */
    await mp.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    return mp.evaluate(async which=>{
      const THREE=await import('three');
      const n=JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[0];
      const target=new THREE.Vector3(n.x,Math.max(2,n.h),n.z);
      const mn=new THREE.Vector3(target.x-58,0,target.z-58);
      const mx=new THREE.Vector3(target.x+58,Math.max(50,target.y+15),target.z+58);
      const center=mn.clone().add(mx).multiplyScalar(.5);
      const aspect=innerWidth/innerHeight;
      const horizontal=116,vertical=mx.y-mn.y;
      const halfHeight=Math.max(18,vertical*.66,horizontal/aspect*.66);
      const eye=new THREE.OrthographicCamera(-halfHeight*aspect,halfHeight*aspect,halfHeight,-halfHeight,.1,1000);
      eye.up.set(0,1,0);
      if(which==='side')eye.position.set(center.x,center.y,center.z+190);
      else eye.position.set(center.x+190,center.y,center.z);
      eye.lookAt(center);eye.updateMatrixWorld();
      const point=new THREE.Vector3(n.x,n.h,n.z).project(eye);
      return {x:Math.round((point.x+1)*innerWidth/2),
        y:Math.round((1-point.y)*innerHeight/2)};
    },view);
  }
  for(const view of ['side','front']){
    const before=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
    const pixel=await projectedLoneElevation(view);
    const onCanvas=await mp.evaluate(point=>document.elementFromPoint(point.x,point.y)?.tagName,pixel);
    assert.equal(onCanvas,'CANVAS',view+' station needs a tappable elevation node');
    const id=view==='side'?491:492;
    await send('touchStart',[finger(id,pixel.x,pixel.y)]);
    await send('touchMove',[finger(id,pixel.x+42,pixel.y-54)]);
    await send('touchEnd',[]);
    await mp.waitForFunction(({h})=>{
      const a=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
      return a?.nodes?.length===1 && a.nodes[0].h>h+4;
    },{h:before.nodes[0].h},{timeout:12000});
    const edited=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
    assert.notEqual(edited.nodes[0][view==='side'?'x':'z'],
      before.nodes[0][view==='side'?'x':'z'],
      view+' dragging horizontally changes the visible lateral coordinate');
    assert.equal(edited.nodes[0][view==='side'?'z':'x'],
      before.nodes[0][view==='side'?'z':'x'],
      view+' must keep the hidden perpendicular coordinate');
    assert.equal(edited.nodes[0].bank,before.nodes[0].bank,view+' should never change banking');
    await mp.evaluate(()=>document.getElementById('btnUndo').click());
    const undone2=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
    assert.deepEqual(undone2.nodes,before.nodes,view+' Undo should restore exact coordinates');
    console.log('PASS '+view.toUpperCase()+' real touch elevation drag: visible plane only, bank preserved, exact Undo');
  }
  /* Round 39: the primary blueprint paper exposes the same tangent lock
     as the linked drafter. This is deliberately a real touch gesture on
     the WebGL canvas, not a call into an editing helper. Give the station
     one real adjacent node first: tangent shaping refuses to invent a
     direction for a lone point. */
  await mp.locator('[data-editor-view="top"]').tap();
  await mp.locator('#btnContinue').tap();
  await mp.waitForFunction(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1'))?.nodes?.length===2,
    null,{timeout:10000});
  await mp.evaluate(()=>document.getElementById('btnFrame').click());
  await mp.locator('#btnPrimaryTangent').tap();
  assert.equal(await mp.locator('#btnPrimaryTangent').getAttribute('aria-pressed'),'true',
    'primary tangent control must expose its locked state to touch users');
  /* The test projects a genuine source node, which can coincide with a
     real dock button on a short phone canvas. The dock is already used to
     enable the feature; hide it only for the canvas gesture, then restore
     it for the visible +T control below. */
  await mp.evaluate(()=>document.getElementById('editorDock').style.display='none');
  const primaryTangentBefore=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const primaryTangentPixel=await mp.evaluate(async()=>{
    const THREE=await import('three');
    const nodes=JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes;
    const xs=nodes.map(n=>n.x),zs=nodes.map(n=>n.z),hs=nodes.map(n=>n.h);
    const min=new THREE.Vector3(Math.min(...xs),Math.min(...hs),Math.min(...zs));
    const max=new THREE.Vector3(Math.max(...xs),Math.max(...hs),Math.max(...zs));
    const center=min.clone().add(max).multiplyScalar(.5),aspect=innerWidth/innerHeight;
    const halfHeight=Math.max(18,(max.z-min.z)*.66,(max.x-min.x)/aspect*.66);
    const eye=new THREE.OrthographicCamera(-halfHeight*aspect,halfHeight*aspect,halfHeight,-halfHeight,.1,1000);
    eye.up.set(0,0,-1);eye.position.set(center.x,center.y+190,center.z);eye.lookAt(center);eye.updateMatrixWorld();
    const point=new THREE.Vector3(nodes[0].x,nodes[0].h,nodes[0].z).project(eye);
    return {x:Math.round((point.x+1)*innerWidth/2),y:Math.round((1-point.y)*innerHeight/2)};
  });
  assert.equal(await mp.evaluate(point=>document.elementFromPoint(point.x,point.y)?.tagName,primaryTangentPixel),'CANVAS',
    'primary TOP tangent test needs a tappable source node');
  await send('touchStart',[finger(493,primaryTangentPixel.x,primaryTangentPixel.y)]);
  await send('touchMove',[finger(493,primaryTangentPixel.x+42,primaryTangentPixel.y-54)]);
  await send('touchEnd',[]);
  await mp.waitForFunction(before=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===2 && (d.nodes[0].x!==before.nodes[0].x || d.nodes[0].z!==before.nodes[0].z);
  },primaryTangentBefore,{timeout:12000});
  const primaryTangentAfter=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const pdx=primaryTangentAfter.nodes[0].x-primaryTangentBefore.nodes[0].x;
  const pdz=primaryTangentAfter.nodes[0].z-primaryTangentBefore.nodes[0].z;
  const ptx=primaryTangentBefore.nodes[1].x-primaryTangentBefore.nodes[0].x;
  const ptz=primaryTangentBefore.nodes[1].z-primaryTangentBefore.nodes[0].z;
  assert.ok(Math.abs(pdx*ptz-pdz*ptx)/Math.hypot(ptx,ptz)<.2,
    'primary tangent lock rejects the off-rail TOP component');
  assert.equal(primaryTangentAfter.nodes[0].h,primaryTangentBefore.nodes[0].h,
    'primary TOP tangent lock preserves height');
  assert.equal(primaryTangentAfter.nodes[0].bank,primaryTangentBefore.nodes[0].bank,
    'primary tangent lock never changes banking');
  assert.deepEqual(primaryTangentAfter.nodes.slice(1),primaryTangentBefore.nodes.slice(1),
    'primary tangent lock never moves a neighboring source node');
  await mp.evaluate(()=>document.getElementById('btnUndo').click());
  assert.deepEqual((await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    primaryTangentBefore.nodes,'primary tangent touch drag Undo restores exact geometry');
  /* Round 41: the same full-size paper gets a touch-sized, exact nudge.
     It follows the visible guide but deliberately ignores grid snap, and
     remains one ordinary Undo edit. */
  await send('touchStart',[finger(494,primaryTangentPixel.x,primaryTangentPixel.y)]);
  await send('touchEnd',[]); // Undo restores its prior selection; choose node 1 explicitly.
  await mp.evaluate(()=>document.getElementById('editorDock').style.display='block');
  const primaryNudgeBefore=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  await mp.locator('#btnPrimaryTangentForward').tap();
  await mp.waitForFunction(before=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===2 && (d.nodes[0].x!==before.nodes[0].x || d.nodes[0].z!==before.nodes[0].z);
  },primaryNudgeBefore,{timeout:10000});
  const primaryNudgeAfter=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const ndx=primaryNudgeAfter.nodes[0].x-primaryNudgeBefore.nodes[0].x;
  const ndz=primaryNudgeAfter.nodes[0].z-primaryNudgeBefore.nodes[0].z;
  assert.ok(Math.abs(ndx*ptz-ndz*ptx)/Math.hypot(ptx,ptz)<.2,
    'primary +T follows the visible rail tangent');
  assert.equal(primaryNudgeAfter.nodes[0].h,primaryNudgeBefore.nodes[0].h,
    'primary TOP +T preserves height');
  assert.deepEqual(primaryNudgeAfter.nodes.slice(1),primaryNudgeBefore.nodes.slice(1),
    'primary +T never moves neighboring source nodes');
  await mp.evaluate(()=>document.getElementById('btnUndo').click());
  assert.deepEqual((await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    primaryNudgeBefore.nodes,'primary +T Undo restores exact geometry');
  await mp.locator('#btnPrimaryTangent').tap();
  assert.equal(await mp.evaluate(()=>localStorage.getItem('somelimits-primary-tangent-lock-v1')),'0',
    'primary tangent preference persists independently from the coaster document');
  console.log('PASS primary tangent mobile WebGL: touch lock and +T keep deliberate edits on the rail tangent');
  /* Return this established blueprint journey to its original lone crest;
     the extra node above existed solely to supply a genuine tangent. */
  await mp.evaluate(()=>document.getElementById('btnUndo').click());
  await mp.waitForFunction(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1'))?.nodes?.length===1,
    null,{timeout:10000});
  await mp.locator('[data-editor-view="top"]').tap();
  assert.equal((await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes[0].h,
    42.5,'return from elevation view must preserve the original lift crest');
  await mp.locator('#btnContinue').tap();
  await mp.locator('#btnTurnLeft').tap();
  await mp.locator('#btnMakeDrop').tap();
  const blueprint=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(blueprint.nodes.length,4,'LEVEL, LEFT and DROP add one node each');
  assert.deepEqual(blueprint.nodes.map(n=>n.h),[42.5,42.5,42.5,22.5],
    'crest remains level through the turn and drops only when asked');
  assert.ok(blueprint.nodes[2].x<blueprint.nodes[1].x,'LEFT really turns left');
  await mp.evaluate(()=>document.getElementById('btnUndo').click());
  const undone=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(undone.nodes.length,3,'Undo removes deliberate drop');
  await mp.evaluate(()=>document.getElementById('btnRedo').click());
  assert.deepEqual((await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    blueprint.nodes,'Redo restores the exact node geometry');
  for(const view of ['side','front','top','3d']){
    await mp.locator('[data-editor-view="'+view+'"]').tap();
    assert.equal(await mp.locator('[data-editor-view="'+view+'"]').getAttribute('aria-pressed'),'true',
      'view selector must report '+view);
  }
  assert.equal(await mp.locator('#nodeIdx').textContent(),'#4 of 4',
    'Redo must restore selection to the newly inserted DROP node');
  /* Precision after construction: TOP arrow nudges must touch only the
     selected point and only the visible axis. Inspector coordinate edits
     are undoable, and prev/next selection must not create document edits
     even if stacked nodes are impossible to distinguish by screen tap. */
  await mp.locator('[data-editor-view="top"]').tap();
  const preNudge=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  /* A soft-keyboard input must keep its own arrow keys; use the game
     canvas/body as a real external keyboard target for editor nudges. */
  await mp.evaluate(()=>document.activeElement?.blur());
  await mp.keyboard.press('ArrowLeft');
  await mp.waitForFunction(x=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===4&&d.nodes[3].x<x-.5;
  },preNudge.nodes[3].x,{timeout:9000});
  const afterNudge=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.deepEqual(afterNudge.nodes.slice(0,3),preNudge.nodes.slice(0,3),'nudge moves only selected node');
  assert.equal(afterNudge.nodes[3].z,preNudge.nodes[3].z,'left nudge leaves Z alone');
  assert.equal(afterNudge.nodes[3].h,preNudge.nodes[3].h,'left nudge leaves height alone');
  assert.equal(afterNudge.nodes[3].bank,preNudge.nodes[3].bank,'left nudge leaves banking alone');
  await mp.evaluate(()=>{
    const x=document.getElementById('inpNodeX');
    x.value='22.7';x.dispatchEvent(new Event('change',{bubbles:true}));
  });
  const afterNumber=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(afterNumber.nodes[3].x,22.7,'numeric X editor commits exact 0.1 m');
  assert.deepEqual(afterNumber.nodes.slice(0,3),preNudge.nodes.slice(0,3),'numeric edit leaves neighbors alone');
  await mp.evaluate(()=>document.getElementById('btnUndo').click());
  const afterCoordUndo=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.deepEqual(afterCoordUndo.nodes,afterNudge.nodes,'Undo restores pre-number position');
  await mp.evaluate(()=>document.getElementById('btnPrevNode').click());
  assert.equal(await mp.locator('#nodeIdx').textContent(),'#3 of 4','prev selects stacked neighbor exactly');
  await mp.evaluate(()=>document.getElementById('btnNextNode').click());
  assert.equal(await mp.locator('#nodeIdx').textContent(),'#4 of 4','next reselects actual last node');
  assert.deepEqual((await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    afterNudge.nodes,'node selection never changes autosave document');
  console.log('PASS precision WebGL: TOP arrow nudge axis isolation, numeric X, Undo, previous/next no document changes');
  /* Round 28: SIDE and FRONT can now CREATE nodes on an open layout, not
     only move old points. Test actual finger taps with WebGL raycasting,
     inherited hidden coordinates, exact Undo/Redo and camera view memory. */
  await mp.evaluate(()=>{
    document.getElementById('btnNew').click();
    document.getElementById('btnNew').click();
  });
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.building===true&&d.nodes.length===0;
  });
  await mp.touchscreen.tap(195,380);
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.building===true&&d.nodes.length===1&&d.nodes[0].station===true;
  });
  const stationForDrawing=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[0]);
  const stationSidePixel=await projectedLoneElevation('side');
  const sideNext={x:stationSidePixel.x+70,y:stationSidePixel.y-54};
  assert.equal(await mp.evaluate(pt=>document.elementFromPoint(pt.x,pt.y)?.tagName,sideNext),
    'CANVAS','SIDE drawing surface must remain tappable after view dock additions');
  await mp.touchscreen.tap(sideNext.x,sideNext.y);
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===2;
  },null,{timeout:14000});
  const drawnSide=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(drawnSide.nodes[1].z,stationForDrawing.z,'SIDE new point inherits hidden Z');
  assert.equal(drawnSide.nodes[1].bank,stationForDrawing.bank,'SIDE new point inherits bank');
  assert.ok(drawnSide.nodes[1].x>stationForDrawing.x+5,'SIDE tap extends along the X drawing axis');
  assert.ok(drawnSide.nodes[1].h>stationForDrawing.h+8,'SIDE tap creates the uphill lift directly');
  await mp.locator('#btnZoomIn').tap();
  await mp.waitForFunction(()=>document.getElementById('zoomReadout').textContent==='1.3x',
    null,{timeout:6000});
  await mp.locator('[data-editor-view="top"]').tap();
  await mp.locator('[data-editor-view="side"]').tap();
  await mp.waitForFunction(()=>document.getElementById('zoomReadout').textContent==='1.3x',
    null,{timeout:6000});
  assert.deepEqual((await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    drawnSide.nodes,'changing/returning drafting view must preserve node data');
  await mp.locator('#btnFrameView').tap();
  await mp.waitForFunction(()=>document.getElementById('zoomReadout').textContent==='1.0x',
    null,{timeout:6000});
  await mp.locator('[data-editor-view="front"]').tap();
  const frontNext={x:260,y:425};
  assert.equal(await mp.evaluate(pt=>document.elementFromPoint(pt.x,pt.y)?.tagName,frontNext),
    'CANVAS','FRONT drawing surface cannot be covered by controls');
  await mp.touchscreen.tap(frontNext.x,frontNext.y);
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===3;
  },null,{timeout:14000});
  const drawnFront=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(drawnFront.nodes[2].x,drawnSide.nodes[1].x,'FRONT new point inherits hidden X');
  assert.notEqual(drawnFront.nodes[2].z,drawnSide.nodes[1].z,'FRONT tap controls Z');
  assert.equal(drawnFront.nodes[2].bank,drawnSide.nodes[1].bank,'FRONT tap inherits bank');
  assert.deepEqual(drawnFront.nodes.slice(0,2),drawnSide.nodes,'FRONT placement never changes upstream nodes');
  await mp.evaluate(()=>document.getElementById('btnUndo').click());
  assert.deepEqual((await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    drawnSide.nodes,'Undo removes only the FRONT extension');
  await mp.evaluate(()=>document.getElementById('btnRedo').click());
  assert.deepEqual((await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    drawnFront.nodes,'Redo returns exact FRONT-drawn geometry');
  console.log('PASS elevation DRAW WebGL: SIDE tap creates lift, FRONT tap shapes next segment, camera zoom survives view switching, FIT resets, exact Undo/Redo');
  /* Round 29: opt-in 5m grid snapping across the three blueprint views.
     Real touch tests use the game's actual click-to-place path, not a
     fake call into the quantizer. The default OFF case has already
     been checked in every previous 3D/2D gesture. */
  await mp.locator('#btnGridSnap').tap();
  assert.equal(await mp.locator('#btnGridSnap').textContent(),'snap: 1m');
  await mp.locator('#btnGridSnap').tap();
  assert.equal(await mp.locator('#btnGridSnap').textContent(),'snap: 5m');
  await mp.locator('[data-editor-view="top"]').tap();
  await mp.evaluate(()=>{
    document.getElementById('btnNew').click();
    document.getElementById('btnNew').click();
  });
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===0&&d?.building===true;
  });
  await mp.touchscreen.tap(195,380);
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===1&&d.nodes[0].station===true;
  });
  const snappedStation=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[0]);
  assert.equal(Math.abs(snappedStation.x%5),0,'TOP station X snapped to 5m grid');
  assert.equal(Math.abs(snappedStation.z%5),0,'TOP station Z snapped to 5m grid');
  const snapSidePixel=await projectedLoneElevation('side');
  await mp.touchscreen.tap(snapSidePixel.x+70,snapSidePixel.y-54);
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===2;
  },null,{timeout:14000});
  const snappedSide=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const sidePlacedBy=await mp.evaluate(()=>performance.now());
  assert.equal(Math.abs(snappedSide.nodes[1].x%5),0,'SIDE new point X snaps to 5m');
  assert.equal(Math.abs(snappedSide.nodes[1].h%5),0,'SIDE new point height snaps to 5m');
  assert.equal(snappedSide.nodes[1].z,snappedStation.z,'SIDE hidden Z stays exact');
  await mp.locator('[data-editor-view="top"]').tap();
  /* Move a real mouse over otherwise empty drafting paper. The
     ghost preview shows distance + height change without persisting
     a point or forcing an expensive track rebuild. */
  await mp.mouse.move(110,510);
  await mp.waitForFunction(()=>{
    const label=document.getElementById('draftMeasure').textContent;
    return label.includes('m curve · ')&&label.includes('m H');
  },null,{timeout:7000});
  assert.deepEqual((await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    snappedSide.nodes,'moving ghost preview never edits the coaster');
  // The editor ignores another placement within 350 ms of the previous tap.
  await mp.waitForFunction(placed=>performance.now()-placed>350,sidePlacedBy);
  await mp.touchscreen.tap(110,510);
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes?.length===3;
  },null,{timeout:14000});
  const snappedTop=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(Math.abs(snappedTop.nodes[2].x%5),0,'TOP new turn X snaps to 5m');
  assert.equal(Math.abs(snappedTop.nodes[2].z%5),0,'TOP new turn Z snaps to 5m');
  assert.equal(snappedTop.nodes[2].h,snappedSide.nodes[1].h,
    'TOP still inherits exact lift crest height');
  await mp.locator('#btnGridSnap').tap();
  assert.equal(await mp.locator('#btnGridSnap').textContent(),'snap: off');
  assert.deepEqual((await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    snappedTop.nodes,'toggling snap does not retroactively change any source point');
  console.log('PASS real 5m SNAP WebGL: TOP station, SIDE uphill new node, TOP turn and curved ghost readout; snap OFF leaves geometry unchanged');
  /* Round 30: pressing +node on a lift segment must place the control
     point ON the actual Catmull-Rom rail, not at the X/Z/H chord
     midpoint. This split must preserve auto lift on both halves.
     A real Undo/Redo must restore the exact source document. */
  const beforeRefine=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const expectedRefine=await mp.evaluate(async()=>{
    const THREE=await import('three');
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    const curve=new THREE.CatmullRomCurve3(d.nodes.map(n=>new THREE.Vector3(n.x,n.h,n.z)),
      false,'centripetal',0.5);
    const p=curve.getPoint(0.5/(d.nodes.length-1));
    const a=d.nodes[0],b=d.nodes[1];
    return {x:Math.round(p.x*10)/10,z:Math.round(p.z*10)/10,
      h:Math.round(THREE.MathUtils.clamp(p.y,Math.min(a.h,b.h)-1.5,
        Math.max(a.h,b.h)+1.5)*10)/10};
  });
  await mp.evaluate(()=>{
    document.getElementById('btnPrevNode').click();
    document.getElementById('btnPrevNode').click();
    document.getElementById('btnAdd').click();
  });
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.building===true && d.nodes.length===4;
  },null,{timeout:12000});
  const afterRefine=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  for(const k of ['x','z','h'])assert.equal(afterRefine.nodes[1][k],expectedRefine[k],
    'new control '+k+' matches exact spline, not chord midpoint');
  assert.equal(afterRefine.nodes[0].station,true,'original station ownership remains');
  assert.ok(afterRefine.nodes[0].lift && afterRefine.nodes[1].lift,
    'splitting an automatic lift cannot silently disable either half');
  assert.deepEqual(afterRefine.nodes.slice(2),beforeRefine.nodes.slice(1),
    'refining a lift does not move subsequent source control points');
  await mp.evaluate(()=>document.getElementById('btnUndo').click());
  assert.deepEqual((await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    beforeRefine.nodes,'refine Undo restores original coordinates and automatic lift status');
  await mp.evaluate(()=>document.getElementById('btnRedo').click());
  assert.deepEqual((await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    afterRefine.nodes,'refine Redo restores exact on-rail insertion and both lift flags');
  assert.deepEqual(mobileErrors,[], 'curved preview and lift refinement produce no mobile WebGL errors');
  console.log('PASS real WebGL CURVE REFINE: midpoint on original rail, chain retained on both split halves, exact Undo/Redo');
  /* Round 31: a real 390px phone editor accepts custom segment
     dimensions while keeping the dock's one-tap actions. Verify the
     button click results and exact defaults separately in the
     source-level regression—never silently alter old coasters. */
  await mp.evaluate(()=>{
    document.getElementById('btnNew').click();
    document.getElementById('btnNew').click();
  });
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.building && d.nodes.length===0;
  });
  await mp.touchscreen.tap(195,380);
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes.length===1 && d.nodes[0].station;
  });
  await mp.evaluate(()=>{
    const h=document.getElementById('rngH');
    h.value='42.5';h.dispatchEvent(new Event('input',{bubbles:true}));
    h.dispatchEvent(new Event('change',{bubbles:true}));
    for(const [id,value] of [
      ['optSectionLength','30'],['optSectionTurn','30'],
      ['optSectionDropRun','35'],['optSectionDropHeight','12']
    ]) {
      const input=document.getElementById(id);
      input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));
    }
  });
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes[0].h===42.5 &&
      JSON.parse(localStorage.getItem('somelimits-section-dimensions-v1'))?.turnDegrees===30;
  });
  assert.ok((await mp.locator('#btnTurnLeft').getAttribute('title')).includes('30°'),
    'turn preview tooltip should reflect chosen angle');
  const beforeCustom=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.ok(!('turnDegrees' in beforeCustom),'editor preferences must not leak into saved coaster');
  await mp.locator('#btnContinue').tap();
  await mp.locator('#btnTurnLeft').tap();
  await mp.locator('#btnMakeDrop').tap();
  await mp.waitForFunction(()=>{
    const d=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return d?.nodes.length===4;
  },null,{timeout:12000});
  const custom=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(custom.nodes[1].h,42.5,'LEVEL stays on actual lift crest');
  assert.equal(custom.nodes[2].h,42.5,'custom turn stays level');
  assert.equal(custom.nodes[3].h,30.5,'custom DROP descends requested 12m');
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
  assert.ok(Math.abs(distance(custom.nodes[0],custom.nodes[1])-30)<.001,'custom level run =30m');
  assert.ok(Math.abs(distance(custom.nodes[1],custom.nodes[2])-30)<.001,'custom turn run =30m');
  assert.ok(Math.abs(distance(custom.nodes[2],custom.nodes[3])-35)<.001,'custom drop forward run =35m');
  assert.ok(custom.nodes[2].x<custom.nodes[1].x-14,'custom LEFT direction turns by 30°');
  await mp.evaluate(()=>document.getElementById('btnUndo').click());
  const undoCustom=await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.equal(undoCustom.nodes.length,3,'custom drop Undo removes only its section');
  await mp.evaluate(()=>document.getElementById('btnRedo').click());
  assert.deepEqual((await mp.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')))).nodes,
    custom.nodes,'custom dimension Redo restores exact geometry');
  console.log('PASS adjustable sections WebGL: 30m level, 30° turn, 35m forward /12m down drop, exact Undo/Redo and local preference isolation');
  assert.deepEqual(mobileErrors,[],'real blueprint continuation and camera views produced no WebGL errors');
  console.log('PASS blueprint WebGL: TOP new, 42.5m crest, LEVEL, LEFT, DROP, Undo/Redo, SIDE/FRONT/3D views');
  await mobile.close();

  /* A lone station has a special +X tangent fallback. Verify the
     SAME gestures on an elevated, banked, non-station control point
     in an actual completed circuit with a genuine geometric tangent.
     Frame Track computes its own camera from the sampled spline;
     the test projects the selected node from THE EXACT computeTrack
     source so no camera test hook is added to the player. */
  const loopNodes=[
    {x:-45,z:45,h:3,bank:0,station:true},
    {x:-45,z:-45,h:27,bank:40,lift:true},
    {x:20,z:-55,h:9,bank:60},
    {x:54,z:12,h:8,bank:-35},
    {x:0,z:62,h:3,bank:15}
  ];
  const realCore=gameSource.match(/\/\* === CORE START === \*\/([\s\S]*?)\/\* === CORE END === \*\//)?.[1];
  assert.ok(realCore,'must project same physics source the game uses');
  const multi=await browser.newContext({viewport:{width:390,height:844},
    deviceScaleFactor:3,isMobile:true,hasTouch:true});
  const q=await multi.newPage();
  const multiErrors=await prepare(q);
  await q.locator('#btnStartBuild').tap();
  await q.locator('#btnAdvanced').tap();
  await q.locator('[data-editor-view="3d"]').tap();
  await q.locator('#fileImp').setInputFiles([{
    name:'five-point-test.somelimits.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({app:'somelimits',version:1,
      name:'five point real touch',nodes:loopNodes}))
  }]);
  await q.waitForFunction(()=> {
    const doc=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return doc?.building===false&&doc.nodes?.length===5&&doc.nodes[1].h===27;
  },null,{timeout:20000});
  await q.evaluate(()=>document.getElementById('btnFrame').click());

  async function projectedMultiPoint(idx,targetBank=null){
    const doc=await q.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
    return q.evaluate(async ({core,nodes,idx,targetBank,gripSrc})=>{
      const THREE=await import('three');
      const computeTrack=new Function('THREE',core+'\nreturn computeTrack;')(THREE);
      const track=computeTrack(nodes);
      const mn=new THREE.Vector3(1e9,1e9,1e9),mx=new THREE.Vector3(-1e9,-1e9,-1e9);
      for(const sm of track.samples){mn.min(sm.pos);mx.max(sm.pos)}
      const center=mn.clone().add(mx).multiplyScalar(0.5);
      const radius=Math.max(20,mn.distanceTo(mx)/2);
      const dist=radius/Math.sin(THREE.MathUtils.degToRad(62/2))*1.05;
      const dir=new THREE.Vector3(0.85,0.62,1).normalize();
      const camera=new THREE.PerspectiveCamera(62,390/844,0.1,1000);
      camera.position.copy(center).addScaledVector(dir,dist);
      camera.lookAt(center);camera.updateMatrixWorld();
      const gripRadius=new Function('THREE','camera','COARSE','innerHeight',
        gripSrc+'\nreturn editGripRadius;')(THREE,camera,true,innerHeight)(nodes[idx]);
      const px=v=>{
        const p=v.clone().project(camera);
        return {x:Math.round((p.x+1)*390/2),y:Math.round((1-p.y)*844/2)};
      };
      const n=nodes[idx],prev=nodes[(idx-1+nodes.length)%nodes.length],
        next=nodes[(idx+1)%nodes.length];
      const tan=new THREE.Vector3(next.x-prev.x,next.h-prev.h,next.z-prev.z).normalize();
      const up=new THREE.Vector3(0,1,0).addScaledVector(tan,-tan.y).normalize();
      const side=new THREE.Vector3().crossVectors(up,tan).normalize();
      const roll=(deg)=>{
        const rad=THREE.MathUtils.degToRad(deg);
        return new THREE.Vector3(n.x,n.h,n.z)
          .addScaledVector(side,gripRadius*Math.cos(rad))
          .addScaledVector(up,-gripRadius*Math.sin(rad));
      };
      const pos=new THREE.Vector3(n.x,n.h,n.z);
      return {node:px(pos),cap:px(pos.clone().add(new THREE.Vector3(0,2.4,0))),
        grip:px(roll(n.bank)),gripTarget:px(roll(targetBank??n.bank)),
        gripRadius,index:idx,savedNode:n};
    },{core:realCore,nodes:doc.nodes,idx,targetBank,gripSrc});
  }

  const pick=await projectedMultiPoint(1);
  console.log('MULTI-NODE PIXELS '+JSON.stringify(pick));
  assert.ok(pick.node.x>45&&pick.node.x<345&&pick.node.y>120&&pick.node.y<425,
    'elevated non-station point must be inside the visible touch-safe viewport');
  await q.touchscreen.tap(pick.node.x,pick.node.y);
  await q.waitForFunction(()=>document.getElementById('nodeIdx').textContent==='#2 of 5',
    null,{timeout:12000});
  assert.equal(await q.locator('#rngB').inputValue(),'40',
    'selected non-station point must show its OWN 40° bank');

  const multiCDP=await multi.newCDPSession(q);
  const touch=(id,x,y)=>({id,x,y});
  const gesture=(type,pts)=>multiCDP.send('Input.dispatchTouchEvent',{type,touchPoints:pts});
  const beforeElevated=await q.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const capP=await projectedMultiPoint(1);
  await gesture('touchStart',[touch(101,capP.cap.x,capP.cap.y)]);
  await gesture('touchMove',[touch(101,capP.cap.x,capP.cap.y-65)]);
  await gesture('touchEnd',[]);
  await q.waitForFunction(h=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[1].h>h+2,
    beforeElevated.nodes[1].h,{timeout:18000});
  const higher=await q.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.deepEqual(higher.nodes.filter((_,i)=>i!==1),beforeElevated.nodes.filter((_,i)=>i!==1),
    'dragging cap of node 2 must never shift the four neighboring nodes');
  assert.equal(higher.nodes[1].x,beforeElevated.nodes[1].x);
  assert.equal(higher.nodes[1].z,beforeElevated.nodes[1].z);
  assert.equal(higher.nodes[1].bank,beforeElevated.nodes[1].bank);
  await q.evaluate(()=>document.getElementById('btnUndo').click());
  await q.waitForFunction(h=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[1].h===h,
    beforeElevated.nodes[1].h,{timeout:8000});
  await q.evaluate(()=>document.getElementById('btnRedo').click());
  await q.waitForFunction(h=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[1].h===h,
    higher.nodes[1].h,{timeout:8000});
  console.log('PASS multi-node cap: edited only elevated point 2; four neighbors untouched; exact undo/redo');

  await q.evaluate(()=>document.getElementById('btnFrame').click());
  const beforeBank=await q.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const gripP=await projectedMultiPoint(1,120);
  console.log('MULTI-NODE BANK PIXELS '+JSON.stringify(gripP));
  assert.ok(Math.hypot(gripP.grip.x-gripP.node.x,gripP.grip.y-gripP.node.y)>=14,
    'mobile grip must be at least 14 screen px from the node center');
  assert.ok(Math.hypot(gripP.gripTarget.x-gripP.grip.x,gripP.gripTarget.y-gripP.grip.y)>=12,
    'bank target must be far enough away to represent a deliberate gesture');
  await gesture('touchStart',[touch(111,gripP.grip.x,gripP.grip.y)]);
  const gripCursor=await q.evaluate(()=>document.querySelector('#app canvas')?.style.cursor);
  console.log('MULTI-NODE TOUCH PICK '+JSON.stringify({gripCursor}));
  await gesture('touchMove',[touch(111,gripP.gripTarget.x,gripP.gripTarget.y)]);
  await gesture('touchEnd',[]);
  await q.waitForFunction(b=>{
    const doc=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return Math.abs(doc.nodes[1].bank-b)>20;
  },beforeBank.nodes[1].bank,{timeout:18000});
  const banked=await q.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.deepEqual(banked.nodes.filter((_,i)=>i!==1),beforeBank.nodes.filter((_,i)=>i!==1),
    'banking node 2 must not rewrite neighbor banking or any adjacent positions');
  for(const key of ['x','z','h','station','lift']){
    assert.equal(banked.nodes[1][key],beforeBank.nodes[1][key],
      'banking non-station node changed its '+key);
  }
  await q.evaluate(()=>document.getElementById('btnUndo').click());
  await q.waitForFunction(b=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[1].bank===b,
    beforeBank.nodes[1].bank,{timeout:8000});
  await q.evaluate(()=>document.getElementById('btnRedo').click());
  await q.waitForFunction(b=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[1].bank===b,
    banked.nodes[1].bank,{timeout:8000});
  assert.deepEqual(multiErrors,[],'real multi-node canvas editing raised browser errors');
  console.log('PASS multi-node bank: nonstation grip adjusts only point 2 bank, neighbors stable, undo/redo exact');

  /* The bank and height grips both work on an elevated nonstation
     node. Now verify touching the ACTUAL LIME NODE on the same
     completed, banked circuit. Large touch halos can overlap:
     center-aiming a lime point must start a point drag, not steal
     its orange cap or blue grip. This test catches that failure. */
  await q.evaluate(()=>document.getElementById('btnFrame').click());
  const groundBefore=await q.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const groundP=await projectedMultiPoint(1);
  await gesture('touchStart',[touch(121,groundP.node.x,groundP.node.y)]);
  const nodeCursor=await q.evaluate(()=>document.querySelector('#app canvas').style.cursor);
  console.log('MULTI NODE DIRECT PICK '+JSON.stringify({nodeCursor,groundP}));
  /* A lime node pointerdown deliberately leaves cursor unchanged
     until the first move chooses horizontal vs vertical intent.
     Cap/grip set their own cursors synchronously on pointerdown.
     Assert neither special handle stole the press, then verify
     the actual axis intent after movement. */
  assert.ok(nodeCursor!=='ns-resize'&&nodeCursor!=='grabbing',
    'touch at lime centre must not be claimed by cap or bank grip');
  await gesture('touchMove',[touch(121,groundP.node.x+86,groundP.node.y+1)]);
  const groundCursor=await q.evaluate(()=>document.querySelector('#app canvas').style.cursor);
  assert.equal(groundCursor,'move','sideways node touch must resolve to ground-plan drag');
  await gesture('touchEnd',[]);
  await q.waitForFunction(before=>{
    const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return Math.hypot(st.nodes[1].x-before.x,st.nodes[1].z-before.z)>4;
  },groundBefore.nodes[1],{timeout:18000});
  const groundAfter=await q.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.deepEqual(groundAfter.nodes.filter((_,i)=>i!==1),groundBefore.nodes.filter((_,i)=>i!==1),
    'nonstation sideways lime drag moved neighbors');
  assert.equal(groundAfter.nodes[1].h,groundBefore.nodes[1].h,'sideways lime drag moved height');
  assert.equal(groundAfter.nodes[1].bank,groundBefore.nodes[1].bank,'sideways lime drag changed its banking');
  await q.evaluate(()=>document.getElementById('btnUndo').click());
  await q.waitForFunction(before=>{
    const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return st.nodes[1].x===before.x&&st.nodes[1].z===before.z;
  },groundBefore.nodes[1],{timeout:9000});
  await q.evaluate(()=>document.getElementById('btnRedo').click());
  await q.waitForFunction(after=>{
    const st=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return st.nodes[1].x===after.x&&st.nodes[1].z===after.z;
  },groundAfter.nodes[1],{timeout:9000});
  console.log('PASS multi-node direct sideways lime drag: only point 2 x/z, height/bank unchanged, undo/redo exact');

  await q.evaluate(()=>document.getElementById('btnFrame').click());
  const directUpBefore=await q.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const upP=await projectedMultiPoint(1);
  await gesture('touchStart',[touch(131,upP.node.x,upP.node.y)]);
  const upCursor=await q.evaluate(()=>document.querySelector('#app canvas').style.cursor);
  assert.ok(upCursor!=='ns-resize'&&upCursor!=='grabbing',
    'vertical drag touch at lime centre must not be claimed by cap/grip');
  await gesture('touchMove',[touch(131,upP.node.x+1,upP.node.y-90)]);
  const verticalCursor=await q.evaluate(()=>document.querySelector('#app canvas').style.cursor);
  assert.equal(verticalCursor,'ns-resize','vertical lime node touch should choose height intent');
  await gesture('touchEnd',[]);
  await q.waitForFunction(h=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[1].h>h+3,
    directUpBefore.nodes[1].h,{timeout:18000});
  const directUpAfter=await q.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.deepEqual(directUpAfter.nodes.filter((_,i)=>i!==1),directUpBefore.nodes.filter((_,i)=>i!==1),
    'nonstation vertical lime drag moved neighbors');
  for(const key of ['x','z','bank','station','lift']){
    assert.equal(directUpAfter.nodes[1][key],directUpBefore.nodes[1][key],
      'vertical lime drag changed '+key);
  }
  await q.evaluate(()=>document.getElementById('btnUndo').click());
  await q.waitForFunction(h=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[1].h===h,
    directUpBefore.nodes[1].h,{timeout:9000});
  await q.evaluate(()=>document.getElementById('btnRedo').click());
  await q.waitForFunction(h=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')).nodes[1].h===h,
    directUpAfter.nodes[1].h,{timeout:9000});
  console.log('PASS multi-node direct upward lime drag: only point 2 height, ground/bank unchanged, undo/redo exact');
  assert.deepEqual(multiErrors,[],'multi-node lime point gestures raised browser errors');

  /* The source-level BVH test proves exact terrain math and fewer
     segment projections. Exercise a real 80-node import AND edit
     through the actual browser to catch stale proximity indexes,
     geometry rebuild exceptions, or subtle saved-node corruption.
     Timing is diagnostic only: headless software WebGL is not a
     valid physical iPhone FPS benchmark. */
  const largeNodes=Array.from({length:80},(_,i)=>{
    const angle=i*Math.PI/40;
    return {x:Math.cos(angle)*(71+6*Math.sin(i*.42)),
      z:Math.sin(angle)*(63+8*Math.cos(i*.37)),
      h:8+15*(1+Math.sin(i*.19))/2,
      bank:Math.round(40*Math.sin(i*.27)),
      station:i===0,lift:i===1};
  });
  const importStarted=Date.now();
  await q.locator('#fileImp').setInputFiles([{
    name:'eighty-node-performance.somelimits.json',
    mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({app:'somelimits',version:1,
      name:'eighty-point browser performance',nodes:largeNodes}))
  }]);
  await q.waitForFunction(()=> {
    const doc=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return doc?.nodes?.length===80&&doc.nodes[0].station===true&&
      doc.name==='eighty-point browser performance';
  },null,{timeout:60000});
  const importWallMs=Date.now()-importStarted;
  const fullBefore=await q.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  const desiredHeight=fullBefore.nodes[0].h+6;
  const editStarted=Date.now();
  await q.evaluate(value=>{
    const slider=document.getElementById('rngH');
    slider.value=String(value);
    slider.dispatchEvent(new Event('input',{bubbles:true}));
    slider.dispatchEvent(new Event('change',{bubbles:true}));
  },desiredHeight);
  await q.waitForFunction(h=>{
    const doc=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return doc?.nodes?.length===80&&Math.abs(doc.nodes[0].h-h)<1e-7;
  },desiredHeight,{timeout:60000});
  const editWallMs=Date.now()-editStarted;
  const fullAfter=await q.evaluate(()=>JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
  assert.deepEqual(fullAfter.nodes.slice(1),fullBefore.nodes.slice(1),
    '80-node height slider must not move any of 79 other nodes');
  assert.equal(fullAfter.nodes.filter(n=>n.station).length,1);
  await q.evaluate(()=>document.getElementById('btnUndo').click());
  await q.waitForFunction(h=>{
    const doc=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return doc?.nodes?.length===80&&Math.abs(doc.nodes[0].h-h)<1e-7;
  },fullBefore.nodes[0].h,{timeout:60000});
  await q.evaluate(()=>document.getElementById('btnRedo').click());
  await q.waitForFunction(h=>{
    const doc=JSON.parse(localStorage.getItem('somelimits-autosave-v1'));
    return doc?.nodes?.length===80&&Math.abs(doc.nodes[0].h-h)<1e-7;
  },fullAfter.nodes[0].h,{timeout:60000});
  assert.deepEqual(multiErrors,[],'80-node import/edit browser errors');
  console.log('PASS 80-node WebGL import/height edit/undo-redo: all 79 neighbors unchanged; '+
    'import wall '+importWallMs+'ms, slider edit wall '+editWallMs+'ms (software WebGL timing diagnostic)');
  await multi.close();

  const sheetContext=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const sheetPage=await sheetContext.newPage();
  await accelerateLaps(sheetPage);
  const sheetErrors=await prepare(sheetPage);
  await sheetPage.locator('#btnStartNew').tap();
  await sheetPage.locator('#btnStarterLoop').tap();
  await sheetPage.locator('[data-editor-view="side"]').tap();
  await sheetPage.locator('#btnPanel').tap();
  const sheetNode=()=>sheetPage.evaluate(()=>window.__testWorkspace());
  await sheetPage.waitForFunction(()=>window.__testWorkspace().clear);
  const start=await sheetNode();
  const cameraBefore=await sheetPage.evaluate(()=>window.__testSheetDrag().camera);
  await sheetPage.mouse.move(start.x,start.y);
  await sheetPage.mouse.down();
  assert.equal(await sheetPage.evaluate(()=>window.__testSheetDrag().dragging),start.selected);
  await sheetPage.mouse.move(start.x,45);
  await sheetPage.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const cameraDuring=await sheetPage.evaluate(()=>window.__testSheetDrag().camera);
  assert.ok(cameraDuring.every((value,i)=>Math.abs(value-cameraBefore[i])<1e-8),
    'the sheet must not move the raycasting camera until the drag releases');
  await sheetPage.mouse.move(start.x,44);
  await sheetPage.mouse.up();
  await sheetPage.waitForFunction(()=>window.__testWorkspace().clear);
  await sheetPage.locator('#btnUndo').tap();
  console.log('PASS phone Inspector defers camera panning until the node drag releases');
  for(const [width,height] of [[390,844],[360,740],[844,390]]){
    await sheetPage.setViewportSize({width,height});
    assert.equal(await sheetPage.locator('#btnPanel').getAttribute('aria-expanded'),'true');
    for(let i=0;i<9;i++){
      await sheetPage.locator('#btnNextNode').tap();
      await sheetPage.waitForFunction(()=>window.__testWorkspace().clear,null,{timeout:4000});
    }
  }
  await sheetPage.evaluate(()=>window.__testFillWarnings());
  await sheetPage.locator('#btnRideWarnings').tap();
  await sheetPage.locator('#rideWarningList').waitFor({state:'visible'});
  await sheetPage.waitForFunction(()=>{
    const hint=document.getElementById('hint');
    const node=window.__testWorkspace();
    return node.clear && node.y>=hint.getBoundingClientRect().bottom+20;
  },null,{timeout:4000});
  const guideScroll=await sheetPage.locator('#hint').evaluate(hint=>{
    const before=hint.scrollTop;
    hint.scrollTop=hint.scrollHeight;
    return hint.scrollTop>before;
  });
  assert.equal(guideScroll,true,'long warnings must remain reachable by scrolling the phone guide');
  await sheetPage.locator('#btnHideRideWarnings').tap();
  console.log('PASS expanded phone warnings scroll and leave the selected node clear');
  for(const [width,height] of [[915,412],[932,430]]){
    await sheetPage.setViewportSize({width,height});
    const toggle=sheetPage.locator('#btnPanel');
    assert.equal(await toggle.isVisible(),true,`touch Inspector toggle at ${width}x${height}`);
    await toggle.tap();
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    await toggle.tap();
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    await sheetPage.waitForFunction(()=>window.__testWorkspace().clear);
  }
  console.log('PASS touch Inspector folds and clears its node at 915x412 and 932x430');
  await sheetPage.setViewportSize({width:390,height:844});
  await sheetPage.locator('#selSegment').selectOption('booster');
  await sheetPage.locator('#btnSpeedColor').tap();
  await sheetPage.waitForFunction(()=>window.__testWorkspace().clear);
  await assertCleanRide(sheetPage,{touch:true});
  assert.equal(await sheetPage.locator('#btnPanel').getAttribute('aria-expanded'),'true');
  await sheetPage.waitForFunction(()=>window.__testWorkspace().clear);
  assert.deepEqual(sheetErrors,[]);
  console.log('PASS touch Inspector: every selected node above open sheet at 390x844, 360x740 and 844x390; clean POV restores it');
  await sheetContext.close();

  console.log('PASS browser smoke: actual Three.js module + editor DOM in headless Chromium');
} finally {
  if(browser)await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
