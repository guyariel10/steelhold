// STEELHOLD 2, the core: loading, the round, the one bullet and the one blast, the room's buttons and boards, headset in and out.
// The rest lives in world.js (look), fx.js (effects), physics.js (things that move and break), army.js (robots), weapons.js (hands), audio.js. SPEC.md is the contract between them.
import * as THREE from 'three';
import {GLTFLoader} from './jsm/loaders/GLTFLoader.js';
import {loadWorld, slim} from './world.js';
import {createFx} from './fx.js';
import {createPhysics} from './physics.js';
import {createArmy} from './army.js';
import {createWeapons} from './weapons.js';
import {createEvents} from './events.js';
import {Sound} from './audio.js';
import {MISSIONS, PLACES, BONUS, unlockedAt} from './campaign.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;
const _v = V(), _v2 = V(), _m = new THREE.Matrix4();
const UP = V(0, 1, 0);
let seed = 7;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

// ---------------------------------------------------------------- settings and record (local storage may be broken: never trust it)
const KEY = 'steelhold.v1';
function loadSettings() {
  const d = {v: 2, hand: 'right', seated: false, walk: true, angle: 0, best: 0, far: 0, ranks: {}, army: {}};
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (!s || typeof s !== 'object') return d;
    return {v: 2, hand: s.hand === 'left' ? 'left' : 'right', seated: s.seated === true, walk: s.v !== 2 || s.walk !== false,  // saves from before v 2 hold the old default (off), not a choice
           
            angle: [0, 10, 20, -10].includes(s.angle) ? s.angle : 0, best: Number.isFinite(s.best) && s.best >= 0 && s.best < 1e7 ? Math.floor(s.best) : 0,
      far: Number.isInteger(s.far) && s.far >= 0 ? Math.min(s.far, MISSIONS.length - 1) : 0,  // the furthest mission that is open
      army: Object.fromEntries(['soldier', 'drone', 'turret', 'medic'].map(k => [k, Number.isInteger(s.army?.[k]) && s.army[k] > 0 ? Math.min(s.army[k], 999) : 0])),  // the robots that came through the last win
      ranks: Object.fromEntries(MISSIONS.filter(m => ['S', 'A', 'B'].includes(s.ranks?.[m.id])).map(m => [m.id, s.ranks[m.id]]))};
  } catch { return d; }
}
const settings = loadSettings();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ } };

// ---------------------------------------------------------------- renderer, scene, rig
const button = document.getElementById('vr'), bar = document.getElementById('bar');
const renderer = new THREE.WebGLRenderer({antialias: true, powerPreference: 'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFramebufferScaleFactor(1.2);  // sharper than the default; the guard below takes the edges back if the headset cannot keep up
renderer.xr.setFoveation(.4);  // the rim of the lens is soft anyway: frames are worth more there
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x020306);
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, .03, 900);
camera.position.set(0, 1.65, 0);
const rig = new THREE.Group();
rig.add(camera);
scene.add(rig);
const sound = new Sound();
const SHARE = {world: .3, props: .25, models: .1, models2: .2, models3: .15, models5: .05}, got = {};  // rough share of the download
const progress = key => e => { got[key] = e.total ? e.loaded / e.total : 0; travel.part = (Object.entries(SHARE).reduce((n, [k, s]) => n + s * (got[k] || 0), 0)); bar.style.width = Math.round(travel.part * 100) + '%'; };
const travel = {part: 0, to: -1, a: 0, busy: false, error: ''};

const json = u => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
const G = {stage: 0, mission: 0, line: 100, unlocked: [], state: 'title', wave: 0, waves: 2, score: 0, combo: 0, shield: 3, scrap: 0, shots: 0, hits: 0, kills: 0, t: 0, invuln: 0, result: '', count: 0, heart: 0, rank: '', record: false};
const TEST = {timeScale: clamp(+new URLSearchParams(location.search).get('speed') || 1, .1, 6)};
const head = V(0, 1.65, 0), hands = {};
const files = [];
const ctx = {THREE, scene, camera, rig, renderer, head, settings, sound, G, hands, rnd, TEST, info: {hit: {}, markers: {}, screens: {}},
  assets(name) { for (const f of files) { const o = f.getObjectByName(name); if (o) return o; } throw new Error('no model named ' + name); }};
let plate, board, panelLabel, panelM, buttons = [];
let L, W, fx, phys, army, weapons, events, colliders;
const VERSION = 'v7 · 26.12';
const byNumber = {};  // army_waves.json: the numbers the simulation found

// ---------------------------------------------------------------- places: one at a time, the old one is thrown away before the next is built
function heightAt(x, z) {
  const g = L.ground;
  if (!g) return x > -10 && x < 10 && z > -1.2 ? 0 : (L.floors?.arena ?? 0);
  const u = clamp((x - g.x0) / g.cell, 0, g.w - 1.001), v = clamp((z - g.z0) / g.cell, 0, g.h - 1.001), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * g.w + i;
  return (g.y[k] * (1 - a) + g.y[k + 1] * a) * (1 - b) + (g.y[k + g.w] * (1 - a) + g.y[k + g.w + 1] * a) * b;
}
async function enterPlace(place) {
  const dir = PLACES[place].dir;
  G.stage = Object.keys(PLACES).indexOf(place); G.place = place;
  L = ctx.L = await json(dir + 'layout.json'); L.stage ??= place;
  // the whole warehouse floor is open, not only the platform; outdoors the walk grid already is
  if (!L.walk) L.walk_bounds = {x: [-9.6, 9.6], z: [-15, 3.1]};
  L.gates = (L.props || []).filter(p => p.p && p.size && [...(L.gate?.ids || []), ...(L.gate?.wall || [])].includes(p.id));
  G.unlocked = unlockedAt(G.mission >= BONUS ? MISSIONS.length : Math.max(settings.far, G.mission));
  ctx.groundY = heightAt;
  W = ctx.W = await loadWorld(renderer, scene, dir, (part, e) => progress(part)(e), L);
  fx = ctx.fx = createFx(ctx);
  phys = ctx.phys = await createPhysics(ctx, W);
  army = ctx.army = createArmy(ctx);
  weapons = ctx.weapons = createWeapons(ctx);
  events = ctx.events = createEvents(ctx);
  colliders = L.colliders.map(c => ({min: V(...c.min), max: V(...c.max), tag: c.tag}));
  buildRoom();
  sound.ambience?.(place);
  warmUp();
}
function leavePlace() {
  for (const m of [events, weapons, army, phys, fx, W]) m?.dispose?.();
  dropRoom();
  blasts.length = 0; renderer.renderLists.dispose();
}
function warmUp() {  // compile everything while loading, hidden things too: no hitch when the first robot, casing or hint appears
  const hidden = [];
  scene.traverse(o => { if (!o.visible) hidden.push(o); });
  for (const o of hidden) o.visible = true;
  renderer.compile(scene, camera);
  for (const o of hidden) o.visible = false;
}
const roomParts = [];
function dropRoom() {
  for (const o of roomParts.splice(0)) { scene.remove(o); if (o.own) { o.geometry.dispose(); o.material.map?.dispose(); } if (o.material) o.material.dispose(); }
}


// ---------------------------------------------------------------- a bullet and a blast: everybody's guns go through here
const plateState = {a: 0, w: 0, center: V()}, plateHit = {c: [0, 0, 0], r: .2};
function raySphere(o, d, c, r, tMax) {
  _v2.copy(o).sub(c);
  const b = _v2.dot(d), h = b * b - _v2.lengthSq() + r * r;
  if (h < 0) return null;
  const t = -b - Math.sqrt(h);
  return t > 0 && t < tMax ? t : null;
}
const FIRE = {kind: 'air', point: V(), unit: null, zone: '', surface: ''};
const _o = V(), _d = V(), _p = V(), _n = V();
const lastShot = {n: 0, kind: '', from: [0, 0, 0], dir: [0, 0, 0], point: [0, 0, 0]};
ctx.fire = ({from, dir, dmg = 1, force = 4, team = 'player', range = 60, weapon = 'pistol'}) => {
  _o.copy(from); _d.copy(dir).normalize();
  if (G.boost > 0 && team === 'player') { dmg *= 4; force *= 2; }
  FIRE.kind = 'air'; FIRE.unit = null; FIRE.zone = FIRE.surface = '';
  let left = range;
  for (let pass = 0; pass < 4; pass++) {  // glass lets the bullet go on
    let t = left, what = 'air';
    const wall = phys.ray(_o, _d, left, {props: true});
    if (wall) { t = wall.t; what = wall.kind; }
    const bolt = team === 'enemy' ? null : army.rayBolt(_o, _d, t);
    if (bolt) { t = bolt.t; what = 'bolt'; }
    const u = army.ray(_o, _d, t, team === 'player' ? '' : team);
    if (u && u.t < t) { t = u.t; what = 'unit'; }
    if (team === 'player') {
      plateState.center.set(...plateHit.c).applyMatrix4(plate.matrixWorld);
      const h = raySphere(_o, _d, plateState.center, plateHit.r, t);
      if (h !== null) { t = h; what = 'plate'; }
    }
    if (team === 'player' && choosing()) {
      const a = _v.copy(_o).applyMatrix4(board.back), b = _v2.copy(_d).transformDirection(board.back), h = -a.z / b.z;
      if (h > 0 && h < t + .4 && Math.abs(a.x + b.x * h) < L.board.size[0] / 2 && Math.abs(a.y + b.y * h) < L.board.size[1] / 2) choose(a.x + b.x * h, a.y + b.y * h);
    }
    _p.copy(_o).addScaledVector(_d, t);
    FIRE.kind = what; FIRE.point.copy(_p);
    if (what === 'world' || what === 'prop') {
      _n.copy(wall.n); FIRE.surface = wall.surface;
      const prop = wall.prop;
      fx.impact(wall.surface, _p, _n, _d, weapon === 'pistol' ? 1 : weapon === 'shotgun' ? .7 : 1.2, prop);
      sound.impact(FIRE.surface, _p, 1);
      // the wall itself loses pieces: more for heavier rounds
      if (what === 'world' && (dmg >= 2 || Math.random() < .45)) phys.debris(_p, _n, wall.surface, dmg >= 4 ? 5 : dmg >= 2 ? 3 : 1, 1.8);
      if (what === 'prop' && phys.hit(prop, _p, _d, force, dmg, team)?.through) { left -= t + .02; if (left > 0) { _o.copy(_p).addScaledVector(_d, .02); continue; } }
    } else if (what === 'unit') {
      FIRE.unit = u.unit; FIRE.zone = u.zone;
      army.hurt(u.unit, dmg, _p, _d, u.zone, team, u.bone);
    } else if (what === 'bolt') { army.popBolt(bolt.i); if (team === 'player' && G.state === 'play') addScore(25); }
    else if (what === 'plate') {
      plateState.w += 3.5; sound.ding(_p); fx.sparks(_p, _n.copy(_d).negate(), _d);
      if (G.state === 'title' || G.state === 'over') go();
    }
    break;
  }
  // with the liquid in the magazine every round that lands goes off (small enough not to reach the shooter)
  if (G.boost > 0 && team === 'player' && FIRE.kind !== 'air' && FIRE.kind !== 'plate' && FIRE.point.distanceTo(head) > 3 && blasts.length < 3) ctx.explode({p: FIRE.point, r: 1.8, dmg: 2, force: 7, team, size: .45});
  if (team === 'player') {
    lastShot.n++; lastShot.kind = FIRE.kind; from.toArray(lastShot.from); _d.toArray(lastShot.dir); FIRE.point.toArray(lastShot.point);
    if (G.state === 'play') {
      G.shots++;
      if (FIRE.kind === 'bolt' || FIRE.kind === 'unit' && FIRE.unit.team !== 'ally') { G.hits++; G.combo++; } else if (weapon !== 'shotgun') G.combo = 0;
    }
  }
  return FIRE;
};
const blasts = [];  // a barrel sets off the next one: one blast per frame step, never a recursion
ctx.explode = ({p, r = 3, dmg = 4, force = 9, team = 'player', size = 1}) => { if (blasts.length < 24) blasts.push({p: p.clone(), r, dmg, force, team, size}); };
function stepBlasts() {
  for (let i = 0; i < 2 && blasts.length; i++) {
    const b = blasts.shift();
    fx.explosion(b.p, b.size); sound.boom(b.p, b.size);
    phys.explode(b.p, b.r, b.force, b.dmg, b.team); army.explode(b.p, b.r, b.dmg, b.force, b.team);
    const d = b.p.distanceTo(head);
    if (d < b.r * .55) { _d.copy(head).sub(b.p).normalize(); const w = phys.ray(b.p, _d, d - .1, {props: false}); if (!w) hurtPlayer(1, b.p); }
    if (d < b.r * 3) for (const s of ['left', 'right']) pulse(s, clamp(1.2 - d / (b.r * 3), .1, 1), 160);
  }
}

function addScore(n) { G.score += (n || 0) * (1 + Math.min(3, Math.floor(G.combo / 5))); }
function addScrap(n) { G.scrap = clamp(G.scrap + (n || 0), 0, 999); }
const pulse = (side, v, ms) => { hands[side]?.source?.gamepad?.hapticActuators?.[0]?.pulse(v, ms)?.catch?.(() => {}); };  // a refused buzz is not an error
function hurtPlayer(n = 1) {
  if (G.state !== 'play' || G.invuln > 0) return;
  G.shield -= n || 1; G.invuln = 1.3; G.combo = 0;
  hurtPlane.visible = true; hurtPlane.material.opacity = .85;
  sound.hurt(); pulse('left', 1, 220); pulse('right', 1, 220);
  if (G.shield <= 0) endGame(false);
}
Object.assign(ctx, {addScore, addScrap, pulse, hurtPlayer});

// in front of the eyes: red when hurt, a dark tunnel when walking with the stick
// ---------------------------------------------------------------- textures drawn once
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const radial = (stops) => canvasTex(128, 128, (g, w) => {
  const r = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  for (const [o, c] of stops) r.addColorStop(o, c);
  g.fillStyle = r; g.fillRect(0, 0, w, w);
});
const eyePlane = (map) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(.5, .5), new THREE.MeshBasicMaterial({map, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false})); m.position.z = -.1; m.renderOrder = 20; m.visible = false; camera.add(m); return m; };
const hurtPlane = eyePlane(radial([[0, 'rgba(160,0,0,0)'], [.55, 'rgba(160,0,0,0)'], [1, 'rgba(190,10,0,.9)']]));
const veil = eyePlane(null); veil.material.color.set(0); veil.renderOrder = 30; veil.scale.setScalar(4);
const road = screen(1.5, .5, 1024, 341); road.mesh.position.set(0, 0, -2); road.mesh.renderOrder = 31; road.mesh.material.depthTest = false; road.mesh.material.transparent = true; road.mesh.visible = false; camera.add(road.mesh);
function drawRoad() {
  const key = Math.round(travel.part * 40) + travel.error; if (road.key === key) return; road.key = key;
  const g = road.g; g.fillStyle = '#000'; g.fillRect(0, 0, 1024, 341); g.direction = 'rtl';
  text(g, travel.error ? 'הטעינה נכשלה. צאו ונסו שוב' : 'בדרך אל ' + PLACES[travel.place].name, 512, 120, 72, '#ffb347');
  g.fillStyle = '#2a2118'; g.fillRect(212, 220, 600, 14); g.fillStyle = '#ffb347'; g.fillRect(812 - 600 * travel.part, 220, 600 * travel.part, 14);
  road.t.needsUpdate = true;
}
const tunnel = eyePlane(radial([[0, 'rgba(0,0,0,0)'], [.45, 'rgba(0,0,0,0)'], [.8, 'rgba(0,0,0,.92)'], [1, 'rgba(0,0,0,1)']]));

// ---------------------------------------------------------------- the board and the settings panel
// small screens on the gun, on the wrist, on the panel and the hanging board
function screen(w, h, cw, ch) {
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({map: t, toneMapped: false}));
  return {mesh, g: c.getContext('2d'), t, w: cw, h: ch, key: ''};
}
function frameMatrix(f) {
  const right = V(...f.right), up = V(...f.up), normal = V(...f.normal);
  return new THREE.Matrix4().makeBasis(right, up, normal).setPosition(V(...f.origin));
}
function labelLift() {  // how high the baked face plate really is above the panel's origin
  const o = V(L.panel.label[0], L.panel.label[1], .15).applyMatrix4(panelM), d = V(...L.panel.normal).negate();
  scene.updateMatrixWorld(true);
  const hit = new THREE.Raycaster(o, d, 0, .2).intersectObject(W.world, true)[0];
  return (hit ? .15 - hit.distance : 0) + .0015;
}
const BUTTON_TINT = [0xffffff, 0x99ccff, 0x99ffaa, 0xffdd88];
function motes(n = 450, wide = 14, high = 6) {  // dust and ash drifting by: gives the open air depth
  const at = new Float32Array(n * 3).map((_, i) => Math.random() * (i % 3 === 1 ? high : wide)), geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(at, 3));
  const dust = new THREE.Points(geo, new THREE.PointsMaterial({color: 0xffe2bd, size: .016, transparent: true, opacity: .45, depthWrite: false}));
  const wrap = (v, about, span) => about + ((((v - about + span / 2) % span) + span) % span) - span / 2;
  let last = performance.now();
  dust.frustumCulled = false;
  dust.onBeforeRender = () => {
    const now = performance.now(), dt = Math.min(.05, (now - last) / 1000); if (dt < .005) return; last = now;  // once a frame, not once an eye
    for (let i = 0; i < n * 3; i += 3) { at[i] = wrap(at[i] + .22 * dt, head.x, wide); at[i + 1] = wrap(at[i + 1] - .05 * dt, head.y + .5, high); at[i + 2] = wrap(at[i + 2] + .1 * dt, head.z, wide); }
    geo.attributes.position.needsUpdate = true;
  };
  return dust;
}
function buildRoom() {
  const add = (o, own) => { o.own = own; o.matrixAutoUpdate = false; scene.add(o); roomParts.push(o); return o; };
  if (L.walk) add(motes(), true).matrixAutoUpdate = true;
  Object.assign(plateHit, ctx.info.hit.target[0]);
  plate = ctx.assets('target_plate').clone(); plate.position.set(...L.target.hinge); plate.rotation.set(0, 0, 0); add(plate).matrixAutoUpdate = true;
  plate.material = plate.material.clone(); plateState.a = plateState.w = 0;
  board = screen(L.board.size[0], L.board.size[1], 1024, Math.round(1024 * L.board.size[1] / L.board.size[0]));
  add(board.mesh, true).matrix.copy(frameMatrix(L.board)); board.back = frameMatrix(L.board).invert();
  panelM = frameMatrix(L.panel);
  panelLabel = screen(L.panel.label[2], L.panel.label[3], 512, 120);
  const lift = labelLift();
  add(panelLabel.mesh, true).matrix.copy(panelM).multiply(new THREE.Matrix4().makeTranslation(L.panel.label[0], L.panel.label[1], lift));
  buttons = [-.14, -.07, 0, .07, .14].map(x => [x, L.panel.buttons[0][1]]).map(([x, y], i) => {
    const b = add(ctx.assets('button').clone());
    b.material = b.material.clone(); b.material.color.setHex(BUTTON_TINT[i % BUTTON_TINT.length]);
    // the cap's up is the panel's normal; it stands on its yellow collar, 12 mm above the face plate
    const base = panelM.clone().multiply(new THREE.Matrix4().makeBasis(V(1, 0, 0), V(0, 0, 1), V(0, -1, 0)).setPosition(x, y, .012));
    b.matrix.copy(base);
    return {b, base, top: V(x, y, .04).applyMatrix4(panelM), down: false, push: 0};
  });
}

// ---------------------------------------------------------------- the round
const mission = () => MISSIONS[G.mission], waves = () => byNumber[mission().id] || mission().waves;
const choosing = () => G.state === 'title' || G.state === 'over';
let chose = 0;
function choose(x, y) {  // the two arrows in the upper corners of the board
  if (y < L.board.size[1] * .18 || Math.abs(x) < L.board.size[0] * .3) return;
  const to = neighbour(-Math.sign(x));  // Hebrew: onwards is to the left
  if (to === next() || performance.now() - chose < 300) return;  // every pellet of one shotgun blast hits the arrow
  chose = performance.now(); G.pick = to; sound.click();
}
const next = () => G.pick ?? G.mission;
// the mission beside this one: what is not won yet is stepped over, up to the bonus ones
function neighbour(d) {
  const to = next() + d < 0 ? MISSIONS.length - 1 : clamp(next() + d, 0, MISSIONS.length - 1);  // back from the first: the open world
  return to > settings.far && to < BONUS ? d > 0 ? BONUS : settings.far : to;
}
function go() {  // the plate, or the door: start the chosen mission, travel first when it is somewhere else
  if (travel.busy) return;
  const to = next(); G.pick = undefined;
  if (MISSIONS[to].place !== G.place) { G.mission = to; travelTo(MISSIONS[to].place, true); return; }
  G.mission = to; startGame();
}
function travelTo(place, start) {
  if (travel.busy) return;
  Object.assign(travel, {busy: true, a: 0, place, start, part: 0, error: '', step: 0}); for (const k in got) delete got[k];
  got.models = got.models2 = got.models3 = got.models5 = 1;
  G.state = 'travel'; sound.setLevel(0);
}
function stepTravel(dt) {
  if (travel.step === 0) { travel.a = Math.min(1, travel.a + dt * 1.6); if (travel.a === 1) { travel.step = 1; travel.wait = 2; } }
  else if (travel.step === 1) { if (--travel.wait === 0) { travel.step = 2; move(); } }  // two black frames first: what follows blocks for a moment
  else if (travel.step === 3) { travel.a = Math.max(0, travel.a - dt * 1.2); if (!travel.a) { travel.busy = false; travel.step = 0; } }
  veil.visible = travel.a > 0; veil.material.opacity = travel.a; road.mesh.visible = travel.a === 1; if (road.mesh.visible) drawRoad();
}
async function move() {
  try {
    leavePlace();
    await enterPlace(travel.place);
    climb = null; rig.position.set(0, 0, 0); rig.rotation.set(0, 0, 0); fitHeight(); weapons.attach(); weapons.flat(!renderer.xr.isPresenting);
    travel.step = 3; if (travel.start) startGame(); else G.state = 'title';
  } catch (e) { console.error(e); travel.error = e.message; }  // the page is still there: the player can leave VR and load again
}
function startGame() {
  seed = 7 + Math.floor(Math.random() * 1000);
  blasts.length = 0;
  G.unlocked = unlockedAt(G.mission >= BONUS ? MISSIONS.length : Math.max(settings.far, G.mission));
  Object.assign(G, {state: 'count', pick: undefined, wave: 0, waves: waves().length, line: 100, score: 0, combo: 0, shield: 3, scrap: Math.min(240, 60 + G.mission * 10), shots: 0, hits: 0, kills: 0, t: 4.2, count: 5, result: '', invuln: 0, record: false, breach: false});
  events.stop(); army.reset(); army.muster(settings.army); phys.reset(); fx.clear(); weapons.reset(); fitHeight();
  W.grade?.(mission().grade || {});
  sound.setLevel(1);
}
function startWave() {
  G.state = 'play';
  army.startWave(waves()[G.wave % waves().length], G.wave); weapons.newWave();
  if (mission().open) G.shield = 3;
  if (mission().event && G.wave === 0) events.start(mission().event);
  sound.horn(); sound.setLevel(1 + Math.min(3, Math.floor(G.wave * 1.2 + G.mission / 12)));
}
function endGame(won, why = '') {
  if (G.state === 'over') return;
  G.state = 'over'; G.result = won ? 'won' : 'lost'; G.why = why;
  const acc = G.shots ? G.hits / G.shots : 0;
  G.score += won ? 1500 + Math.max(0, G.shield) * 500 : 0;
  G.rank = !won ? 'C' : acc > .6 && G.shield === 3 ? 'S' : acc > .4 ? 'A' : 'B';
  if (G.score > settings.best) { settings.best = G.score; G.record = true; }
  if (won) {
    settings.army = army.roster();  // a lost mission keeps the army it started with
    const old = settings.ranks[mission().id]; if (!old || 'SAB'.indexOf(G.rank) < 'SAB'.indexOf(old)) settings.ranks[mission().id] = G.rank;
    if (G.mission < BONUS - 1) { settings.far = Math.max(settings.far, G.mission + 1); G.pick = G.mission + 1; }
  }
  save();
  army.endAll(won);
  won ? sound.win() : sound.lose();
  sound.setLevel(0);
}
ctx.hurtLine = n => { if (G.state !== 'play' || mission().open) return; G.line = Math.max(0, G.line - n); G.breach = true; sound.hurt(); if (!G.line) endGame(false, 'הם עברו את הקו'); };
const leaving = () => G.state === 'over' && G.result === 'won' && L.stage === 'warehouse' && MISSIONS[next()].place !== G.place;  // the way out of the warehouse is its real door
const DOOR = V(0, .02, 3);
function stepGame(dt) {
  G.invuln = Math.max(0, G.invuln - dt);
  if (G.state === 'count') {
    G.t -= dt;
    const c = Math.ceil(G.t);
    if (c !== G.count && c >= 0 && c <= 3) { G.count = c; sound.count(c === 0); }
    if (G.t <= 0) startWave();
  } else if (G.state === 'play') {
    const e = mission().event && events.state();
    if (e?.failed) endGame(false, e.text);
    else if (army.waveDone()) {
      if (G.wave < G.waves - 1 || mission().open) { G.state = 'break'; G.t = 10; addScrap(20); sound.setLevel(1); }
      else if (!e || !e.name || e.phase === 'aftermath' || e.phase === 'over') endGame(true);  // the disaster must be over too
    }
    if (G.shield === 1) { G.heart -= dt; if (G.heart <= 0) { sound.heartbeat(); G.heart = .9; } }
  } else if (G.state === 'break') {
    G.t -= dt;
    if (G.t <= 0) { G.wave++; startWave(); }
  }
  const out = leaving(); if (out !== G.out) { G.out = out; fx.marker(out ? DOOR : null, 0x59ff8c); }
  if (out && Math.hypot(head.x - DOOR.x, head.z - DOOR.z) < .75) go();
}

// ---------------------------------------------------------------- hands, sticks, buttons of the room
for (const i of [0, 1]) {
  const ray = renderer.xr.getController(i), grip = renderer.xr.getControllerGrip(i);
  rig.add(ray, grip);
  const h = {ray, grip, source: null, side: null, turned: false};
  ray.addEventListener('connected', e => { h.source = e.data; h.side = e.data.handedness; hands[h.side] = h; weapons.attach(); });
  ray.addEventListener('disconnected', () => { if (hands[h.side] === h) delete hands[h.side]; h.source = null; });
}
const gunHand = () => hands[settings.hand], offHand = () => hands[settings.hand === 'right' ? 'left' : 'right'];
let holdRestart = 0;
function stepRoom(dt) {
  const gh = gunHand(), oh = offHand();
  if (gh?.source) {  // the gun hand's stick turns, the free hand's stick walks
    const x = gh.source.gamepad?.axes?.[2] || 0;
    if (Math.abs(x) > .7 && !gh.turned) { gh.turned = true; snapTurn(-Math.sign(x) * Math.PI / 6); } else if (Math.abs(x) < .3) gh.turned = false;
  }
  if (oh?.source) {
    if ((oh.source.gamepad?.buttons?.[5]?.value || 0) > .6 && G.state !== 'title') { holdRestart += dt; if (holdRestart > 1.2) { holdRestart = -1e9; pulse(oh.side, .8, 120); startGame(); } } else holdRestart = 0;
  }
  if (climb) stepClimb(dt); else if (oh?.source && settings.walk) walk(oh, dt); else tunnel.visible = false;
  buttons.forEach((b, i) => {  // touch them with either hand
    let near = 9;
    for (const h of Object.values(hands)) if (h.source) { h.grip.getWorldPosition(_v); near = Math.min(near, _v.distanceTo(b.top)); }
    if (!b.down && near < .055) { b.down = true; b.push = 1; pressButton(i); } else if (b.down && near > .09) b.down = false;
    b.push = Math.max(0, b.push - dt * 6);
    b.b.matrix.copy(b.base).multiply(_m.makeTranslation(0, -.006 * (b.down ? 1 : b.push), 0));
  });
}
function snapTurn(a) {
  camera.getWorldPosition(_v);
  const y = rig.position.y, x = rig.position.x, z = rig.position.z; rig.position.sub(_v).applyAxisAngle(UP, a).add(_v); rig.position.y = y;
  if (climb) { climb.from.x += rig.position.x - x; climb.from.z += rig.position.z - z; }  // turning in the middle of a climb
  rig.rotation.y += a;
}
const BODY = .22, pace = run => run ? 4.8 : 2.6;
let strode = 0;
function walkGap(x, z) {  // how far this spot is from the middle of the platform
  if (L.walk) return Math.hypot(x, z);
  const [x0, x1] = L.walk_bounds.x, [z0, z1] = L.walk_bounds.z;
  return Math.hypot(x - (x0 + x1) / 2, z - (z0 + z1) / 2);
}
const CLIMB = 1.35, inside = (c, x, z, pad) => x > c.min.x - pad && x < c.max.x + pad && z > c.min.z - pad && z < c.max.z + pad;
// how high above the floor the solid thing on this spot reaches: null = free, anything over CLIMB = a wall
function solidTop(x, z) {
  const f = heightAt(x, z); let top = null;
  const put = y => { if (top === null || y - f > top) top = y - f; };
  for (const p of L.gates || []) if (phys.get(p.id)?.live !== false && Math.abs(x - p.p[0]) < p.size[0] / 2 + BODY && Math.abs(z - p.p[2]) < p.size[2] / 2 + BODY) put(f + 9);
  if (L.walk) {
    const g = L.walk, i = Math.floor((x - g.x0) / g.cell), j = Math.floor((z - g.z0) / g.cell);
    if (i < 0 || j < 0 || i >= g.w || j >= g.h) return 9;
    if (g.free[j * g.w + i] !== '1') {  // the grid does not say what is there: a low collider means it can be climbed
      const c = colliders.find(c => c.max.y - c.min.y <= CLIMB && inside(c, x, z, .45));
      put(c ? c.max.y : f + 9);
    }
  } else {
    const [x0, x1] = L.walk_bounds.x, [z0, z1] = L.walk_bounds.z;
    if (x < x0 || x > x1 || z < z0 || z > z1) return 9;
    for (const c of colliders) if (c.tag !== 'dock' && c.max.y > f + .2 && c.min.y < f + 1.5 && inside(c, x, z, BODY)) put(c.max.y);
  }
  const y = phys.blockTop(x, z, f, BODY); if (y !== null) put(y);
  return top;
}
const walkable = (x, z) => solidTop(x, z) === null && !army.blocks(x, z, BODY);
// walking on into something low: up, over and down on the other side
let climb = null, shove = 0;
function findClimb(dx, dz) {
  let top = 0; const f = heightAt(head.x, head.z);
  for (let d = .1; d <= 4.2; d += .1) {
    const x = head.x + dx * d, z = head.z + dz * d, at = solidTop(x, z), s = at === null ? null : at + heightAt(x, z) - f;  // measured from where the player stands, not from the floor beyond an edge
    if (s === null) { if (top) return {t: 0, secs: .6 + d * .2, dx: dx * d, dz: dz * d, from: rig.position.clone(), hx: head.x, hz: head.z, up: Math.max(.35, top * .75)}; if (d > .5) return null; }
    else if (s > CLIMB) return null;
    else top = Math.max(top, s);
  }
  return null;
}
function stepClimb(dt) {
  const k = Math.min(1, (climb.t += dt / climb.secs)), e = k * k * (3 - 2 * k);
  const x = climb.hx + climb.dx * e, z = climb.hz + climb.dz * e;
  rig.position.set(climb.from.x + climb.dx * e, seat + heightAt(x, z) + climb.up * Math.sin(Math.PI * k), climb.from.z + climb.dz * e);
  tunnel.visible = true; tunnel.material.opacity = .55 * Math.sin(Math.PI * k);
  if (k === 1) { climb = null; sound.footstep?.(_v2.set(x, heightAt(x, z), z)); }
}
function walk(h, dt) {
  const ax = h.source.gamepad?.axes || [], x = ax[2] || 0, y = ax[3] || 0, m = Math.hypot(x, y);
  tunnel.visible = m > .15; tunnel.material.opacity = clamp((m - .15) * 1.4, 0, .9);
  if (m <= .15) { shove = 0; return; }
  camera.getWorldDirection(_v).setY(0).normalize();
  _v2.crossVectors(_v, UP);
  const speed = pace(h.source.gamepad?.buttons?.[3]?.pressed);  // pressing the stick in runs
  _v.multiplyScalar(-y * speed * dt).addScaledVector(_v2, x * speed * dt);
  if ((strode += _v.length()) > .8) { strode = 0; sound.footstep?.(_v2.set(head.x, heightAt(head.x, head.z), head.z)); }
  // each axis on its own, so you slide along things; a step that leads back out of an obstacle is always allowed
  const stuck = !walkable(head.x, head.z), want = _v.length(), dx = _v.x / (want || 1), dz = _v.z / (want || 1);
  let went = 0;
  if (walkable(head.x + _v.x, head.z) || stuck && walkGap(head.x + _v.x, head.z) < walkGap(head.x, head.z)) { rig.position.x += _v.x; head.x += _v.x; went += _v.x * _v.x; }
  if (walkable(head.x, head.z + _v.z) || stuck && walkGap(head.x, head.z + _v.z) < walkGap(head.x, head.z)) { rig.position.z += _v.z; head.z += _v.z; went += _v.z * _v.z; }
  // pushing against something for a moment climbs it
  shove = Math.sqrt(went) < want * .5 ? shove + dt : 0;
  if (shove > .25) { shove = 0; if (climb = findClimb(dx, dz)) { sound.footstep?.(_v2.set(head.x, heightAt(head.x, head.z), head.z)); for (const g of Object.values(hands)) g.source?.gamepad?.hapticActuators?.[0]?.pulse?.(.6, 120); } }
  // the body shoves loose things out of the way
  phys.kinematic('player', _v2.set(head.x, heightAt(head.x, head.z) + .5, head.z), .2);
}
// eye height: a player sitting down, or a headset that has the floor wrong, must not play as a child among crates
let seat = 0, low = 0, high = 0, settling = 9;
const fitHeight = () => {
  const y = camera.position.y; if (renderer.xr.isPresenting && y === 0) return;  // no tracking yet
  seat = renderer.xr.isPresenting && (settings.seated || y < 1.4) ? clamp(1.65 - y, 0, 1.7) : 0;
};
const feet = dt => {
  if (settling < 2.5 && (settling += dt) >= 2.5) fitHeight();  // by now the headset is on the head
  const eyes = seat + camera.position.y;  // sat down, or stood up, after being measured
  low = renderer.xr.isPresenting && eyes < 1.05 ? low + dt : 0; high = seat > 0 && eyes > 2.05 ? high + dt : 0;
  if (low > 4 || high > 1.5) { low = high = 0; fitHeight(); }
  if (climb) return;
  const y = seat + heightAt(head.x, head.z); rig.position.y += (y - rig.position.y) * Math.min(1, dt * 12);
};
function pressButton(i) {
  sound.start(); sound.click(); pulse('left', .3, 20); pulse('right', .3, 20);
  if (i === 4) { weapons.more(); return; }
  if (i === 0) { settings.hand = settings.hand === 'right' ? 'left' : 'right'; weapons.attach(); }
  if (i === 1) { settings.seated = !settings.seated; fitHeight(); }
  if (i === 2) settings.walk = !settings.walk;
  if (i === 3) settings.angle = {0: 10, 10: 20, 20: -10, '-10': 0}[settings.angle] ?? 0;
  save();
}

// ---------------------------------------------------------------- drawing the screens (only when the text changes)
function text(g, s, x, y, size, color, align = 'center', weight = 700, font = 'system-ui, "Segoe UI", Arial') {
  g.font = `${weight} ${size}px ${font}`; g.fillStyle = color; g.textAlign = align; g.textBaseline = 'middle';
  g.fillText(s, x, y);
}
function lines(g, s, x, y, size, color, max) {
  let row = ''; g.font = `600 ${size}px system-ui, "Segoe UI", Arial`;
  for (const word of s.split(' ')) { if (row && g.measureText(row + ' ' + word).width > max) { text(g, row, x, y, size, color, 'center', 600); y += size * 1.2; row = word; } else row += (row && ' ') + word; }
  text(g, row, x, y, size, color, 'center', 600);
}
function arrows(g, w) {  // shoot them to choose another mission; dark when there is none
  for (const [x, d, s] of [[80, 1, -1], [w - 80, -1, 1]]) {
    const on = neighbour(d) !== next();
    g.fillStyle = on ? '#ffb347' : '#2a2118'; g.beginPath(); g.moveTo(x + s * 44, 62); g.lineTo(x - s * 30, 18); g.lineTo(x - s * 30, 106); g.closePath(); g.fill();
  }
}
function drawBoard() {
  const acc = G.shots ? Math.round(G.hits / G.shots * 100) : 0, brief = army.brief(), ev = mission().event && G.state !== 'title' ? events.state() : null;
  const mult = Math.min(4, 1 + Math.floor(G.combo / 5));
  const key = [G.state, G.wave, G.score, G.shield, G.scrap, Math.ceil(G.t), mult, settings.best, settings.far, G.line, next(), G.out, ev?.text, paused, settings.hand, brief.enemies, brief.allies].join();
  if (board.key === key) return;
  board.key = key;
  const g = board.g, w = board.w, h = board.h, amber = '#ffb347', dim = '#8a6a3a', red = '#ff5040', blue = '#6fc8ff';
  g.fillStyle = '#07090b'; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(255,180,80,.035)'; for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
  g.direction = 'rtl';
  if (paused) text(g, 'המשחק מושהה', w / 2, h / 2, 96, amber);
  else if (G.state === 'title') {
    const m = MISSIONS[next()];
    text(g, PLACES[m.place].name, w / 2, 48, 40, dim, 'center', 600);
    text(g, `${next() + 1}. ${m.name}`, w / 2, 118, 84, amber, 'center', 800);
    lines(g, m.brief, w / 2, 200, 40, '#ffe2b0', w - 120);
    if (m.unlock) text(g, 'נשק חדש על השולחן', w / 2, 296, 34, blue, 'center', 600);
    text(g, 'ירו בצלחת הפלדה כדי להתחיל', w / 2, h - 42, 48, '#ffe2b0');
    arrows(g, w);
    g.direction = 'ltr'; text(g, VERSION, 24, h - 14, 20, dim, 'left', 500); g.direction = 'rtl';  // so the player can tell which version runs
  } else if (G.state === 'count') {
    text(g, `${Math.max(1, Math.ceil(G.t))}`, w / 2, h / 2 - 55, 200, amber);
    text(g, G.mission ? mission().name : 'כדור אש מתקרב? זוזו הצידה, התכופפו או ירו בו', w / 2, h - 60, 42, '#ffe2b0');
  } else if (G.state === 'play' || G.state === 'break') {
    text(g, mission().open ? `עולם פתוח · גל ${G.wave + 1}` : `גל ${G.wave + 1} מתוך ${G.waves}`, w - 40, 60, 50, amber, 'right');
    g.direction = 'ltr'; text(g, `${G.score}`, 40, 62, 62, amber, 'left', 800); g.direction = 'rtl';
    for (let i = 0; i < 3; i++) { g.fillStyle = i < G.shield ? amber : '#2a2118'; g.fillRect(w / 2 - 120 + i * 85, 40, 70, 26); }
    text(g, 'מגן', w / 2, 92, 26, dim, 'center', 500);
    text(g, `אויבים: ${brief.enemies}`, w - 40, 160, 44, red, 'right');
    text(g, `הצבא שלכם: ${brief.allies}`, w / 2, 160, 44, blue);
    text(g, `חלקים: ${G.scrap}`, 40, 160, 44, '#ffe2b0', 'left');
    if (G.state === 'break') { text(g, `גל ${G.wave + 1} הושלם`, w / 2, 245, 66, '#ffe2b0'); text(g, `זמן לבנות רובוטים. הגל הבא בעוד ${Math.ceil(G.t)}`, w / 2, 315, 42, amber); text(g, `להתחיל מחדש: החזיקו ${settings.hand === 'right' ? 'Y' : 'B'}`, w / 2, 380, 30, dim, 'center', 500); }
    else if (G.combo >= 5) text(g, `רצף \u2066×${mult}\u2069`, w / 2, 280, 80, '#ffe2b0');
    else { const say = ev?.text || mission().name, long = say.length > 34;  // two rows must stay clear of the line meter
      lines(g, say, w / 2, long ? 232 : 245, long ? 40 : 52, ev?.text ? red : '#ffe2b0', w - 90); }
    if (L.line && G.state === 'play' && !mission().open) { text(g, `קו ההגנה: ${G.line}%`, w / 2, 345, 38, G.line > 50 ? amber : red); g.fillStyle = '#2a2118'; g.fillRect(w / 2 - 250, 375, 500, 12); g.fillStyle = G.line > 50 ? amber : red; g.fillRect(w / 2 + 250 - 5 * G.line, 375, 5 * G.line, 12); }
  } else {
    const won = G.result === 'won';
    if (!won && G.why) lines(g, G.why, w / 2, 52, 42, red, w - 380);  // a long reason must not be cut or cover the arrows
    else text(g, won ? (mission().id === 'leviathan' ? 'המדינה ניצלה' : `${mission().name}: ניצחון`) : G.why || 'נפלתם', w / 2, 76, 72, won ? amber : red);
    g.direction = 'ltr'; text(g, G.rank, 150, 230, 190, won ? amber : red, 'center', 900); g.direction = 'rtl';
    text(g, `ניקוד: ${G.score}`, w - 60, 190, 54, '#ffe2b0', 'right');
    text(g, `דיוק: ${acc}%  ·  גל ${G.wave + 1}`, w - 60, 255, 38, '#c9a878', 'right', 600);
    text(g, G.record ? 'שיא חדש!' : `שיא: ${settings.best}`, w - 60, 315, 40, G.record ? amber : dim, 'right');
    const m = MISSIONS[next()];
    text(g, G.out ? 'צאו בדלת הירוקה שמאחוריכם, אל הגבול' : next() === G.mission ? 'ירו בצלחת כדי לשחק שוב' : `ירו בצלחת. הבא: ${next() + 1}. ${m.name}`, w / 2, h - 40, 42, '#ffe2b0');
    arrows(g, w);
  }
  board.t.needsUpdate = true;
}
function drawPanel() {
  const P = panelLabel;
  if (P.hand === settings.hand && P.seated === settings.seated && P.walk === settings.walk && P.angle === settings.angle) return;
  P.hand = settings.hand; P.seated = settings.seated; P.walk = settings.walk; P.angle = settings.angle;
  const g = panelLabel.g, w = panelLabel.w, h = panelLabel.h;
  g.fillStyle = '#111316'; g.fillRect(0, 0, w, h);
  g.direction = 'rtl';
  const items = [['יד', settings.hand === 'right' ? 'ימין' : 'שמאל'], ['ישיבה', settings.seated ? 'פועל' : 'כבוי'], ['הליכה', settings.walk ? 'פועל' : 'כבוי'], ['זווית', `${settings.angle}°`], ['נשקים', 'עוד']];
  // the buttons sit left to right in the room; draw each label under its own button
  items.forEach(([a, b], i) => {
    const x = (i + .5) * w / 5;
    text(g, a, x, 38, 34, '#e9e2d0'); text(g, b, x, 86, 30, '#f0b43c', 'center', 600);
  });
  panelLabel.t.needsUpdate = true;
}

// ---------------------------------------------------------------- loading (everything above must exist by now)
try {
  const load = (f, k) => new GLTFLoader().loadAsync('assets/' + f, progress(k)).then(slim);
  const [i1, i2, i3, i5, AUDIO, waves, m1, m2, m3, m5, beasts] = await Promise.all([json('assets/models.json'), json('assets/models2.json'), json('assets/models3.json'), json('assets/models5.json'), json('assets/audio.json'), json('army_waves.json').catch(() => ({})),
    load('models.glb', 'models'), load('models2.glb', 'models2'), load('models3.glb', 'models3'), load('models5.glb', 'models5'), load('beasts.glb', 'beasts').catch(() => null)]);  // without it the game still plays, only without the two bonus enemies
  ctx.AUDIO = AUDIO; Object.assign(byNumber, waves);
  files.push(m1.scene, m2.scene, m3.scene, m5.scene); if (beasts) files.push(beasts.scene);
  ctx.save = save;
  for (const k of new Set([i1, i2, i3, i5].flatMap(i => Object.keys(i)))) ctx.info[k] = {...i1[k], ...i2[k], ...i3[k], ...i5[k]};
  const want = clamp(Math.floor(+new URLSearchParams(location.search).get('mission') || 0) - 1, -1, location.hostname === '127.0.0.1' ? MISSIONS.length - 1 : settings.far);  // ?mission= never skips ahead of what was won (tests run on 127.0.0.1)
  G.mission = want >= 0 ? want : settings.far;
  await enterPlace(MISSIONS[G.mission].place);
} catch (e) {
  button.textContent = 'שגיאה בטעינה: ' + e.message;
  throw e;
}

// ---------------------------------------------------------------- flat screen (no headset): look with the mouse, hold to shoot, R to reload
let yaw = 0, pitch = 0;
renderer.domElement.addEventListener('pointerdown', () => { sound.start(); if (!renderer.xr.isPresenting) { setPaused(false); dragging = true; weapons.flatFire(true); } });
let dragging = false;
addEventListener('pointerup', () => { if (dragging) weapons.flatFire(false); dragging = false; });
addEventListener('pointermove', e => {
  if (renderer.xr.isPresenting || e.pointerType === 'touch' && !dragging) return;
  yaw -= e.movementX * .003; pitch = clamp(pitch - e.movementY * .003, -1.2, 1.2);
});
addEventListener('keydown', e => { if (e.code === 'KeyR' && !renderer.xr.isPresenting) weapons.flatReload(); });

// ---------------------------------------------------------------- entering VR
(async () => {
  const ok = await navigator.xr?.isSessionSupported('immersive-vr').catch(() => false);
  document.body.classList.add('ready');
  button.textContent = ok ? 'כניסה ל-VR' : 'אין כאן VR · משחקים בעכבר';
  button.disabled = !ok;
  // installed as a Quest app there is no page to click on: go straight into VR, as Meta's PWA guide says
  if (ok && (window.getDigitalGoodsService || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches)) button.click();
})();
let paused = false, fitted = true;
function setPaused(v) {
  if (v === paused) return;
  paused = v;
  if (!v || renderer.xr.isPresenting) weapons.setVisible?.(!v);  // Meta's rule Input.4: no hands of ours behind the Quest menu
  if (v) sound.ctx?.suspend(); else { sound.ctx?.resume(); G.invuln = Math.max(G.invuln, 2); last = performance.now(); }  // two safe seconds to find your feet
}
function flatView() {
  camera.position.set(0, 1.65, 0); rig.position.set(0, 0, 0); rig.rotation.set(0, 0, 0);
  weapons.flat(true);
}
button.onclick = async () => {
  sound.start();
  if (ctx.AUDIO.music) sound.loadTrack(ctx.AUDIO.music);
  button.disabled = true;
  try {
    const session = await navigator.xr.requestSession('immersive-vr', {optionalFeatures: ['local-floor']});
    // the headset is taken off, or the Quest menu is open: everything waits
    session.addEventListener('visibilitychange', () => setPaused(session.visibilityState !== 'visible'));
    session.addEventListener('end', () => { if (travel.error) return location.reload(); button.hidden = false; tunnel.visible = false; flatView(); setPaused(G.state !== 'title' && G.state !== 'over'); });
    await renderer.xr.setSession(session);
    renderer.xr.getReferenceSpace()?.addEventListener?.('reset', () => { settling = 2; });  // the player recentred with the Meta button: measure again
    if (session.supportedFrameRates?.includes(90)) session.updateTargetFrameRate(90).catch(() => {});
    button.hidden = true;
    rig.position.set(0, 0, 0); rig.rotation.set(0, 0, 0);
    weapons.flat(false); weapons.attach(); setPaused(false); fitted = false;
  } catch (e) { button.textContent = 'הכניסה ל-VR נכשלה, נסו שוב'; console.warn(e); }
  button.disabled = false;
};
flatView();
sound.setLevel(.5);

// ---------------------------------------------------------------- the guard: smooth first. Too many late frames lower the effects, a long smooth stretch raises them
const guard = {level: 2, n: 0, late: 0, good: 0};
function watchFrames(ms) {
  guard.n++; if (ms > 1000 / (renderer.xr.getSession()?.frameRate || 72) * 1.5) guard.late++;
  if (guard.n < 180) return;
  if (guard.late > 14 && guard.level > 0) { guard.level--; guard.good = 0; }
  else if (guard.late < 2 && ++guard.good > 12 && guard.level < 2) { guard.level++; guard.good = 0; }
  else if (guard.late >= 2) guard.good = 0;
  guard.n = guard.late = 0;
  if (guard.set !== guard.level) { guard.set = guard.level; fx.quality(guard.level); renderer.xr.setFoveation([1, .7, .4][guard.level]); }
}

// ---------------------------------------------------------------- the loop
let last = performance.now();
renderer.setAnimationLoop(now => {
  const ms = now - last, real = Math.min(ms / 1000, .05); last = now;
  const dt = real * TEST.timeScale, xr = renderer.xr.isPresenting;
  if (xr) { renderer.xr.updateCamera(camera); watchFrames(ms); }
  else camera.rotation.set(pitch, yaw, 0, 'YXZ');
  camera.updateMatrixWorld();
  camera.getWorldPosition(head);
  if (paused && !travel.busy) { drawBoard(); renderer.render(scene, camera); return; }
  if (xr && !fitted) { fitted = true; settling = 0; fitHeight(); }
  sound.listener(camera.matrixWorld);
  if (travel.busy) { stepTravel(real); if (travel.step !== 0 && travel.step !== 3) { renderer.render(scene, camera); return; } }
  if (xr) { stepRoom(real); feet(real); }
  weapons.step(real);
  stepGame(dt);
  army.step(dt);
  events.step(dt);
  stepBlasts();
  phys.step(real);
  // the start plate swings like a hanging steel plate
  plateState.w += (-24.5 * Math.sin(plateState.a) - plateState.w * 1.2) * real;
  plateState.a += plateState.w * real; plate.rotation.x = plateState.a;  // positive: the bottom swings away from the shooter
  if (hurtPlane.visible) { hurtPlane.material.opacity -= real * 1.3; if (hurtPlane.material.opacity <= 0) hurtPlane.visible = false; }
  W.step?.(real); fx.step(real);
  drawBoard(); drawPanel();
  renderer.render(scene, camera);
});
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

// ---------------------------------------------------------------- hooks for the automatic player (play.mjs) and for debugging
window.STEEL = {
  ready: true, ctx,
  state: () => ({state: G.state, place: G.place, mission: G.mission, next: next(), far: settings.far, kept: settings.army, line: G.line, unlocked: G.unlocked, event: events.state(), wave: G.wave, score: G.score, shield: G.shield, scrap: G.scrap, result: G.result, kills: G.kills, shots: G.shots, hits: G.hits, combo: G.combo, paused,
    hand: settings.hand, seated: settings.seated, walk: settings.walk, angle: settings.angle, best: settings.best,
    head: head.toArray(), rig: [...rig.position.toArray(), rig.rotation.y], tunnel: tunnel.visible ? tunnel.material.opacity : 0, shot: {...lastShot}, quality: guard.level,
    memory: {...renderer.info.memory}, children: scene.children.length, weapons: weapons.state(), army: army.state(), phys: phys.state()}),
  test: {solidTop, climbing: () => !!climb, mission: n => { settings.far = Math.max(settings.far, n); G.pick = n; go(); }, win: () => { army.test.killAll(); G.wave = G.waves - 1; }, end: endGame, travel, plate: () => plateState.center.set(...plateHit.c).applyMatrix4(plate.matrixWorld).toArray(), buttons: () => buttons.map(b => b.top.toArray()), arrow: dir => (G.pick = neighbour(dir)), start: startGame, god: v => { G.invuln = v ? 1e9 : 0; }, wave: n => { army.reset(); G.wave = Math.min(n, G.waves - 1); startWave(); }},
};
