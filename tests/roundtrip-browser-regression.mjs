// Real Chromium: a coaster must survive draft import, share link, a ride and
// "back to edit" with every bank and height intact, and handles must stay
// predictable from any orbit angle.
// Run: node tests/roundtrip-browser-regression.mjs
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
// Read-only view into the module, plus a camera the test can aim.
const probe = `window.__test = {
  aim(index, bank, azimuth, elevation, distance) {
    nodes = structuredClone(PRESETS.classic); building = false; selected = index; nodes[index].bank = bank;
    setEditorView('3d'); buildTrack();
    const n = nodes[index], t = nodeRollFrame(index).tan, rad = Math.PI / 180;
    const a = Math.atan2(t.z, t.x) + azimuth * rad, e = elevation * rad;
    controls.enableDamping = false; controls.target.set(n.x, n.h, n.z); camera.up.set(0, 1, 0);
    camera.position.set(n.x + distance * Math.cos(e) * Math.cos(a), n.h + distance * Math.sin(e), n.z + distance * Math.cos(e) * Math.sin(a));
    controls.update(); refreshTouchBankGizmo(); camera.updateMatrixWorld(); handleGroup.updateMatrixWorld(true);
    const px = p => { const v = p.clone().project(camera); return {x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight}; };
    const handle = key => px(handleGroup.children.find(c => c.userData[key] === index).position);
    return {cap: handle('heightNode'), grip: handle('bankNode'), node: px(new THREE.Vector3(n.x, n.h, n.z))};
  },
  owner: () => heightDrag >= 0 ? 'cap' : gripBank >= 0 ? 'grip' : dragging >= 0 ? 'node' : 'none',
  bank: index => nodes[index].bank,
  count: () => nodes.length,
  view: () => editorView,
  select(i) { selected = i; buildTrack(); },
  flatten() { for (const n of nodes) if (Math.abs(n.bank) < 90) n.bank = 0; buildTrack(); commit(); },
  chainAfterBanking() {
    const keep = nodes, chain = () => track.samples.map(s => +!!s.lift).join('');
    const same = Object.keys(PRESETS).filter(k => ['classic', 'oval', 'wild', 'loop'].includes(k)).filter(k => {
      nodes = structuredClone(PRESETS[k]); for (const n of nodes) if (n.lift) n.bank = 30; buildTrack();
      const before = chain(); $('btnBankAll').click(); return chain() === before && nodes.some(n => n.bankAtPoint);
    });
    nodes = keep; selected = 0; buildTrack(); commit(); return same;
  },
  spike() { nodes[14].h += 14; buildTrack(); commit(); },
  rail(index) { // on screen, halfway along the rail to the next point
    const near = track.samples.filter(s => s.nodeSeg === index), v = near[near.length >> 1].pos.clone().project(camera);
    return {x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight};
  },
  // Cancelling rebuilds the handles; place them now instead of waiting for a frame.
  cancel() { cancelGesture(); handleGroup.updateMatrixWorld(true); },
  element(kind) {
    const n = nodes[selected]; addTrackElement(kind); camera.updateMatrixWorld();
    const e = nodes[selected], v = new THREE.Vector3(e.x, e.h, e.z).project(camera);
    return {added: e !== n, y: (-v.y * 0.5 + 0.5) * innerHeight, bar: document.getElementById('hint').getBoundingClientRect().bottom};
  }
};
window.__slBooted = true;`;
const server = createServer(async (req, res) => {
  try {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, '.' + rel);
    if (!file.startsWith(root + path.sep)) throw new Error('outside');
    let body = await readFile(file);
    if (rel === '/play/index.html') {
      const html = body.toString();
      assert.equal(html.split('window.__slBooted = true;').length, 2, 'boot marker missing');
      body = html.replace('window.__slBooted = true;', () => probe);
    }
    res.writeHead(200, {'content-type': {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.svg': 'image/svg+xml'}[path.extname(file)] || 'application/octet-stream'});
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = 'http://127.0.0.1:' + server.address().port + '/play/';
const browser = await chromium.launch({headless: true, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-webgl']});
async function open(context, hash = '') {
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('https://unpkg.com/three@0.160.0/**', async route => route.fulfill({
    contentType: 'text/javascript', headers: {'access-control-allow-origin': '*'},
    body: await readFile(path.join(root, 'node_modules/three', new URL(route.request().url()).pathname.replace('/three@0.160.0/', '')))}));
  await page.route('https://connect.facebook.net/**', route => route.abort('blockedbyclient'));
  await page.goto(url + hash, {waitUntil: 'commit'});
  await page.waitForFunction(() => window.__slBooted === true, null, {timeout: 20000});
  return {page, errors};
}
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('somelimits-autosave-v1')));
const upload = (page, name, doc) => page.locator('#fileImp').setInputFiles([{name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc))}]);

try {
  // Deliberately awkward numbers: any hidden rounding or smoothing shows.
  const node = (x, z, h, bank, extra = {}) => ({x, z, h, bank, lift: false, station: false, ...extra});
  const nodes = [
    node(-31.37, 44.913, 3.05, 0, {station: true}), node(-31.4, 12.777, 3.21, -1.5), node(-30.9, -28.123, 33.337, 7.25, {lift: true}),
    node(-12.5, -51.01, 12.34, -47.5), node(18.33, -40.4, 9.87, 178.5, {bankAtPoint: true}), node(29.9, 5.55, 14.2, -179.5), node(6.6, 57.7, 4.44, 12.125)];
  const context = await browser.newContext({viewport: {width: 1200, height: 760}, permissions: ['clipboard-read', 'clipboard-write']});
  const {page, errors} = await open(context);

  await upload(page, 'draft.json', {app: 'somelimits', version: 1, name: 'awkward', building: true, nodes});
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('somelimits-autosave-v1'))?.nodes?.length === 7);
  let doc = await saved(page);
  assert.equal(doc.building, true);
  assert.deepEqual(doc.nodes, nodes, 'draft import must be exact');
  await page.getByRole('button', {name: 'Close circuit', exact: true}).click();
  doc = await saved(page);
  assert.equal(doc.building, false);
  assert.deepEqual(doc.nodes, nodes, 'closing the circuit must not move, smooth or re-bank a point');

  await page.locator('#btnShare').click();
  const link = await page.waitForFunction(() => navigator.clipboard.readText().then(t => t.includes('#c=') && t)).then(h => h.jsonValue());
  const guest = await browser.newContext({viewport: {width: 1200, height: 760}});
  const shared = await open(guest, new URL(link).hash);
  doc = await saved(shared.page);
  assert.deepEqual(doc.nodes, nodes, 'share link must be exact');
  assert.equal(doc.nodes.filter(n => n.station).length, 1);

  await shared.page.getByRole('button', {name: 'RIDE IT', exact: true}).click();
  await shared.page.waitForFunction(() => parseInt(document.getElementById('hudSpeed').textContent, 10) > 0);
  await shared.page.keyboard.press('Escape');
  await shared.page.waitForFunction(() => getComputedStyle(document.getElementById('ggraph')).display === 'none');
  assert.deepEqual((await saved(shared.page)).nodes, nodes, 'riding and going back to edit must be exact');
  assert.deepEqual([...errors, ...shared.errors], []);
  await context.close(); await guest.close();
  console.log('PASS round trip: draft import, close, share link, ride and back to edit keep all 7 points exact with one station');

  // Station to rideable coaster with the pieces, then the tools around them.
  const desk = await browser.newContext({viewport: {width: 1280, height: 800}});
  const pieces = await open(desk), q = pieces.page, press = name => q.getByRole('button', {name, exact: true}).click();
  const pressed = () => q.evaluate(() => document.querySelector('[data-editor-view="side"]').getAttribute('aria-pressed'));
  await q.mouse.click(740, 660);
  for (const name of ['Lift hill', 'Left', 'Drop', 'Vertical loop', 'Left', 'Airtime hill']) {
    const before = (await saved(q)).nodes.length;
    await press(name);
    assert.ok((await saved(q)).nodes.length > before, name + ' adds track');
  }
  assert.match(await q.locator('#buildInstruction').textContent(), /about \d+ km\/h/);
  const first = await q.evaluate(() => { document.querySelector('[data-editor-view="side"]').click(); return window.__test.view(); });
  assert.equal(first, 'front', 'SIDE faces a hill that runs up the plan');
  assert.equal(await pressed(), 'true');
  await press('SIDE');
  assert.equal(await q.evaluate(() => window.__test.view()), 'side', 'pressing SIDE again looks from the other side');
  const opened = await saved(q);
  await press('Bring it home');
  let whole = await saved(q);
  assert.equal(whole.building, false);
  assert.deepEqual(whole.nodes.slice(0, opened.nodes.length), opened.nodes, 'coming home moves nothing already built');
  assert.equal(await q.locator('#buildInstruction').textContent(), 'Press RIDE IT to test your coaster.', 'no warning on a clean circuit');
  await press('Keep building');
  assert.deepEqual([(await saved(q)).building, (await saved(q)).nodes.length], [true, whole.nodes.length], 'from the station nothing is cut');
  await q.locator('#btnUndo').click();
  await q.evaluate(() => window.__test.select(12));
  await press('Keep building');
  assert.deepEqual((await saved(q)).nodes, whole.nodes.slice(0, 13), 'cut after the selected point');
  await q.locator('#btnUndo').click();
  assert.deepEqual((await saved(q)).nodes, whole.nodes, 'undo restores the cut');
  // Hand-made flat turns: one press banks them, and a crushing point is named.
  await q.evaluate(() => { window.__test.flatten(); });
  await press('bank all turns');
  assert.ok((await saved(q)).nodes.filter(n => Math.abs(n.bank) > 10).length >= 4, 'bank all turns leans the turns');
  // On hand-built coasters the same button must not move the lift chain.
  assert.deepEqual(await q.evaluate(() => window.__test.chainAfterBanking()), ['classic', 'oval', 'wild', 'loop'], 'banking leaves every chain where it was');
  await q.evaluate(() => window.__test.spike());
  assert.match(await q.locator('#buildInstruction').textContent(), /point \d+/);
  await press('show me');
  assert.equal(await q.locator('#btnShowMe').isVisible(), true);
  assert.deepEqual(pieces.errors, []);
  await desk.close();
  console.log('PASS pieces UI: eight clicks to a clean circuit, SIDE faces the hill, reopen, cut, undo, bank all, show me');

  const phone = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, deviceScaleFactor: 1});
  // A one-click element must leave its open end tappable, not under the toolbar.
  const build = await open(phone);
  await build.page.evaluate(() => { document.getElementById('btnNew').click(); document.getElementById('btnNew').click(); });
  for (const y of [560, 500, 440, 380]) { await build.page.touchscreen.tap(195, y); await build.page.waitForTimeout(150); }
  for (const kind of ['helix', 'corkscrew']) {
    const end = await build.page.evaluate(k => window.__test.element(k), kind);
    assert.ok(end.added && end.y > end.bar + 40, kind + ' open end is under the toolbar: ' + JSON.stringify(end));
  }
  assert.deepEqual(build.errors, []);
  console.log('PASS phone: the open end stays below the toolbar after Helix and Corkscrew');
  await build.page.close();

  // Simulated phone: orbit freely, including ring edge-on (azimuth 85-100).
  const mobile = await open(phone), p = mobile.page, cdp = await phone.newCDPSession(p);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x, y, id: 1, radiusX: 4, radiusY: 4, force: 1}]});
  // Two quick taps insert a point on bare rail, never a hidden twin under a handle.
  const twice = async at => { await Promise.all([0, 1].flatMap(() => [touch('touchStart', at.x, at.y), touch('touchEnd')])); await p.waitForTimeout(600); return p.evaluate(() => window.__test.count()); };
  const spot = await p.evaluate(() => window.__test.aim(3, 0, 85, 40, 60)), count = await p.evaluate(() => window.__test.count());
  for (const kind of ['node', 'cap', 'grip']) assert.equal(await twice(spot[kind]), count, 'double tap on the ' + kind + ' must not add a point');
  assert.equal(await twice(await p.evaluate(() => window.__test.rail(4))), count + 1, 'double tap on bare rail still inserts');
  console.log('PASS double tap: inserts on bare rail, never through a handle');
  let presses = 0, worstJump = 0;
  for (const distance of [35, 110]) for (const bank of [-90, 0, 60, 150]) for (const elevation of [8, 40]) for (const azimuth of [0, 85, 200]) {
    const view = [5, bank, azimuth, elevation, distance];
    const points = await p.evaluate(v => window.__test.aim(...v), view);
    for (const kind of ['node', 'cap', 'grip']) {
      const at = points[kind];
      const apart = Math.min(...['node', 'cap', 'grip'].filter(k => k !== kind).map(k => Math.hypot(points[k].x - at.x, points[k].y - at.y)));
      if (apart < 8 || await p.evaluate(q => document.elementFromPoint(q.x, q.y)?.tagName, at) !== 'CANVAS') continue;
      await touch('touchStart', at.x, at.y);
      assert.equal(await p.evaluate(() => window.__test.owner()), kind, 'aimed at ' + kind + ' from ' + JSON.stringify({bank, azimuth, elevation, distance}));
      if (kind === 'grip') {
        await touch('touchMove', at.x + 5, at.y);
        const moved = await p.evaluate(() => window.__test.bank(5));
        worstJump = Math.max(worstJump, Math.abs(((moved - bank) % 360 + 540) % 360 - 180));
      }
      await p.evaluate(() => window.__test.cancel());
      await touch('touchEnd');
      presses++;
    }
  }
  assert.ok(presses > 60, 'sweep only pressed ' + presses);
  assert.ok(worstJump <= 20, 'a 5 px drag swung the bank ' + worstJump + ' deg');
  assert.deepEqual(mobile.errors, []);
  await phone.close();
  console.log('PASS free orbit: ' + presses + ' aimed touches each took the handle aimed at; a 5 px grip drag moves the bank at most ' + worstJump + ' deg');
} finally {
  await browser.close();
  server.close();
}
