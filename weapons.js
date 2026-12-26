// Two hands and everything they hold: weapons, magazines, grenades, holsters, the table, the army pointer, the wrist screen and the coach.
// All bullets leave through ctx.fire, all loose things become bodies of ctx.phys. Hand code is written for the left hand and mirrored.
import * as THREE from 'three';
import {clone as cloneSkinned} from './jsm/utils/SkeletonUtils.js';
import {mergeGeometries} from './jsm/utils/BufferGeometryUtils.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const {clamp, lerp, degToRad} = THREE.MathUtils;
const UP = V(0, 1, 0), XAXIS = V(1, 0, 0), ONE = V(1, 1, 1), SIDES = ['left', 'right'], FINGERS = ['i', 'm', 'r', 'p', 't'];
const _a = V(), _b = V(), _c = V(), _d = V(), _e = V(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const other = side => (side === 'left' ? 'right' : 'left');
const ease = (k, dt) => 1 - Math.exp(-k * dt);
const between = (a, b) => a + (b - a) * Math.random();

// kick (m/s) and rot, yaw (rad/s) push the recoil springs; force is what a hit prop feels; travel is how far the slide or bolt runs
const KINDS = {
  pistol: {model: 'gun', cap: 12, chamber: true, gap: .09, dmg: 1, force: 4, spread: .002, kick: 2.4, rot: 10, yaw: 1.5, travel: .032, lock: .028, spring: 1800, damp: 60, mass: .9, buzz: [.9, 45], casing: 'casing', eject: 1},
  smg: {model: 'smg', cap: 30, chamber: true, auto: true, gap: 60 / 850, dmg: .55, force: 2.6, spread: .009, kick: 1.15, rot: 3.4, yaw: 5, travel: .036, lock: .03, spring: 5200, damp: 95, mass: 2.4, buzz: [.55, 28], casing: 'casing', eject: 1.1, long: true, solo: 1.15, upright: true},
  rifle: {model: 'rifle', cap: 30, chamber: true, auto: true, gap: 60 / 560, dmg: 1.35, force: 6, spread: .0035, kick: 2.1, rot: 5.2, yaw: 4, travel: .05, lock: .042, spring: 3600, damp: 85, mass: 3.6, buzz: [.8, 42], casing: 'casing_rifle', eject: 1.5, long: true, solo: 1.7},
  shotgun: {model: 'shotgun', cap: 6, chamber: true, tube: true, pump: .07, gap: .12, dmg: .6, force: 3.2, pellets: 9, spread: .036, kick: 5, rot: 15, yaw: 3, travel: 0, spring: 1800, damp: 60, mass: 3.3, buzz: [1, 90], casing: 'shell', eject: 1.2, long: true, solo: 1.35},
  launcher: {model: 'launcher', cap: 6, tube: true, gap: .42, dmg: 6, force: 14, spread: 0, speed: 26, blast: 2.7, kick: 3.8, rot: 11, yaw: 2, travel: 0, spring: 1800, damp: 60, mass: 5, buzz: [1, 70], long: true, solo: 1.35, upright: true},
  magnum: {model: 'magnum', standin: 'gun', cap: 6, chamber: true, gap: .34, dmg: 4.5, force: 18, spread: .002, kick: 5.2, rot: 17, yaw: 2, travel: 0, spring: 1500, damp: 55, mass: 1.5, buzz: [1, 100], solo: 1.1},
  flamer: {model: 'flamer', standin: 'smg', cap: 60, chamber: true, auto: true, flame: true, gap: .08, range: 9, dmg: .5, force: .5, spread: .08, kick: .25, rot: .5, yaw: 1, travel: 0, spring: 3000, damp: 90, mass: 3, buzz: [.35, 30], long: true, solo: 1, upright: true},
  tesla: {model: 'tesla', standin: 'smg', cap: 24, chamber: true, auto: true, zap: true, gap: .22, range: 30, dmg: 2.5, force: 5, spread: 0, kick: 1, rot: 3, yaw: 3, travel: 0, spring: 3000, damp: 85, mass: 3, buzz: [.8, 60], long: true, solo: 1.2},
  // out of doors. standin: the model used until models3 has the real one; feed: seconds at the hip for one round
  railgun: {model: 'railgun', standin: 'rifle', cap: 4, range: 180, pierce: 3, scope: 4, gap: 1.3, dmg: 14, force: 34, spread: 0, kick: 5.5, rot: 9, yaw: 1, travel: 0, spring: 1800, damp: 60, mass: 5.5, buzz: [1, 110], long: true, solo: 1.6},
  rocket: {model: 'rocket', standin: 'launcher', cap: 1, tube: true, feed: .8, rocket: true, gap: .8, dmg: 26, blast: 4.2, force: 26, spread: 0, kick: 4.5, rot: 8, yaw: 2, travel: 0, spring: 1800, damp: 60, mass: 6.5, buzz: [1, 120], long: true, solo: 1.3, upright: true},
  designator: {model: 'designator', standin: 'gun', cap: 1, tube: true, charge: 90, range: 200, gap: .5, dmg: 0, force: 0, spread: 0, kick: 0, rot: 0, yaw: 0, travel: 0, spring: 1800, damp: 60, mass: .7, buzz: [.6, 60]},
};
KINDS.rifle.range = 110;
const MINI = {rate: 24, dmg: .75, force: 5, spread: .011, range: 120, heat: 1 / 6, cool: 1 / 4.5, casing: 'casing_rifle', eject: 1.5};
// out of doors there are more kinds than slots: the newest that are unlocked come first
const ORDER = ['tesla', 'flamer', 'magnum', 'rocket', 'railgun', 'designator', 'rifle', 'launcher', 'smg', 'shotgun', 'pistol'];
const ZERO = {magnum: 14, flamer: 6, tesla: 12, pistol: 12, smg: 12, rifle: 16, shotgun: 10, launcher: 10, railgun: 40, rocket: 40, designator: 40}, GRAV = 9.81;
// where the bare hand sits on the weapon (left hand; the right one is the mirror picture)
const HOLD = {
  empty: {p: V(), r: [0, 0, 0]},
  pistol: {p: V(-.03, .014, .022), r: [-.26, 0, 0]},
};
const POSES = {
  open: {i: [.08, .1, .05], m: [.1, .12, .06], r: [.12, .14, .08], p: [.15, .16, .1], t: [.1, 0, 0]},
  fist: {i: [1.45, 1.5, .9], m: [1.5, 1.55, .9], r: [1.5, 1.55, .9], p: [1.45, 1.5, .9], t: [.9, .4, .3]},
  mag: {i: [1.15, 1.2, .7], m: [1.2, 1.25, .75], r: [1.25, 1.3, .75], p: [1.25, 1.3, .8], t: [.65, .3, .2]},
  pistol: {i: [.45, .85, .35], m: [1.4, 1.5, .85], r: [1.45, 1.5, .85], p: [1.4, 1.5, .9], t: [.55, .2, .1]},
  fore: {i: [1, 1.05, .6], m: [1.05, 1.1, .6], r: [1.1, 1.1, .6], p: [1.1, 1.15, .65], t: [.3, .3, .15]},
  wrap: {i: [1.3, 1.4, .8], m: [1.38, 1.45, .85], r: [1.4, 1.48, .85], p: [1.38, 1.45, .85], t: [.95, .4, .25]},
  shell: {i: [.95, .75, .4], m: [1, .8, .45], r: [1.35, 1.4, .8], p: [1.4, 1.45, .85], t: [.75, .25, .15]},
  ball: {i: [.7, .8, .45], m: [.75, .85, .5], r: [.8, .9, .5], p: [.9, 1, .55], t: [.45, .3, .2]},
  point: {i: [.08, .1, .05], m: [1.4, 1.5, .85], r: [1.45, 1.5, .85], p: [1.4, 1.5, .9], t: [.8, .4, .3]},
};

const HINTS = {
  shoot: ['כוונו לצלחת הפלדה', 'ולחצו על ההדק'],
  ejectR: ['המחסנית ריקה', 'לחצו על כפתור A'], ejectL: ['המחסנית ריקה', 'לחצו על כפתור X'],
  grab: ['הורידו את היד למותן', 'ולחצו על כפתור האחיזה'],
  insert: ['הכניסו את המחסנית', 'לתחתית הנשק'],
  hip: ['קרבו את הנשק למותן', 'ומחסנית חדשה תיכנס'],
  pump: ['משכו את היד הקדמית', 'אחורה ואז קדימה'],
  shell: ['קחו כדור מהמותן', 'והכניסו לתחתית הרובה'],
  drum: ['קרבו את המטול למותן', 'כדי לטעון רימונים'],
  second: ['יש עוד אקדח במותן', 'הורידו יד ולחצו על האחיזה'],
  table: ['כלי נשק על השולחן מימין', 'כוונו יד ולחצו על האחיזה'],
  pull: ['לחצו על כפתור האחיזה', 'והנשק יעוף אליכם'],
  two: ['החזיקו גם מקדימה', 'ביד השנייה, בכפתור האחיזה'],
  holster: ['יד למותן ולחיצה על האחיזה:', 'הנשק נכנס לנרתיק'],
  drop: ['לחיצה על האחיזה', 'מניחה את הנשק'],
  grenade: ['רימון: יד לחזה', 'והחזיקו את כפתור האחיזה'],
  pin: ['לחצו על ההדק', 'כדי לשלוף את הנצרה'],
  throw: ['הניפו את היד', 'ושחררו את האחיזה'],
  orderR: ['החזיקו את B, כוונו לרצפה', 'ושחררו: הצבא יבוא'], orderL: ['החזיקו את Y, כוונו לרצפה', 'ושחררו: הצבא יבוא'],
  prop: ['לחצו על כפתור האחיזה', 'להרים ולזרוק'],
  cell: ['קרבו את הנשק למותן', 'כדי לטעון אותו'],
  rail: ['קרבו עין לכוונת', 'הירייה חודרת הכול'],
  lock: ['כוונו למטרה לשנייה', 'עד לצפצוף רצוף, וירו'],
  strike: ['כוונו את הלייזר לאויב', 'לחצו על ההדק להפצצה'],
  mini: ['תפסו את שתי הידיות', 'ולחצו על ההדק'],
  hot: ['המקלע התחמם מדי', 'שחררו רגע את ההדק'],
};
const BASIC = new Set(['shoot', 'ejectR', 'ejectL', 'grab', 'insert', 'hip', 'pump', 'shell', 'drum', 'pin', 'throw', 'cell', 'hot']);

function joint(root, name, axisRoot) {
  const b = root.getObjectByName(name);
  if (!b) throw new Error('bone missing: ' + name);
  const bq = b.getWorldQuaternion(new THREE.Quaternion()), rq = root.getWorldQuaternion(new THREE.Quaternion());
  return {b, q0: b.quaternion.clone(), axis: axisRoot.clone().applyQuaternion(bq.invert().multiply(rq)).normalize()};
}
function makeScreen(w, h, cw, ch) {
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return {mesh: new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({map: t, toneMapped: false})), g: c.getContext('2d'), t, w: cw, h: ch, key: null};
}
function text(g, s, x, y, size, color, weight = 700, font = 'system-ui, "Segoe UI", Arial') {
  g.font = `${weight} ${size}px ${font}`; g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s, x, y);
}
const glowMat = (color, opacity) => new THREE.MeshBasicMaterial({color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false});
function softTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, '#fff'); r.addColorStop(.4, 'rgba(255,255,255,.5)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// the red dot of a reflex sight: drawn at infinity for each eye on its own, so it stays on the target wherever the eye is behind the glass
function dotMaterial(S) {
  return new THREE.ShaderMaterial({uniforms: {ticks: {value: S.ticks}, size: {value: new THREE.Vector2(S.window.w / 2, S.window.h / 2)}}, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'varying vec3 ray; varying vec2 at; void main(){ at = position.xy; ray = position - (inverse(modelMatrix) * vec4(cameraPosition, 1.)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `uniform vec3 ticks; uniform vec2 size; varying vec3 ray; varying vec2 at;
      float mark(vec2 d, float half_, float px){ return (1. - smoothstep(.0009, .0009 + px, abs(d.y))) * (1. - smoothstep(half_, half_ + px, abs(d.x))); }
      void main(){
        vec2 q = abs(at) / size; if (pow(q.x, 5.) + pow(q.y, 5.) > 1.) discard;
        if (ray.z > 0.) { gl_FragColor = vec4(.1, .2, .25, .10); return; }
        vec2 d = ray.xy / -ray.z; float r = length(d), px = max(fwidth(r), .0002) * 1.2;
        float a = 1. - smoothstep(.0016, .0016 + px, r);
        a = max(a, .75 * (1. - smoothstep(.0008, .0008 + px, abs(r - .021))));
        vec2 e = abs(d); a = max(a, .8 * step(.021, max(e.x, e.y)) * step(max(e.x, e.y), .027) * (1. - smoothstep(.0008, .0008 + px, min(e.x, e.y))));
        a = max(a, .9 * mark(d + vec2(0., ticks.x), .006, px)); a = max(a, .9 * mark(d + vec2(0., ticks.y), .0045, px)); a = max(a, .9 * mark(d + vec2(0., ticks.z), .003, px));
        gl_FragColor = mix(vec4(.25, .45, .55, .07), vec4(1., .16, .07, 1.), a);
      }`});
}

// the scope: a small picture of the far away, laid on the direction of view, so it only fills the glass when the eye is behind it
function scopeMaterial(S, zoom, half) {
  return new THREE.ShaderMaterial({uniforms: {map: {value: null}, on: {value: 0}, k: {value: 1 / (zoom * 2 * half)}, size: {value: new THREE.Vector2(S.window.w / 2, S.window.h / 2)}}, transparent: false,
    vertexShader: 'varying vec3 ray; varying vec2 at; void main(){ at = position.xy; ray = position - (inverse(modelMatrix) * vec4(cameraPosition, 1.)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `uniform sampler2D map; uniform float on, k; uniform vec2 size; varying vec3 ray; varying vec2 at;
      void main(){
        vec2 q = abs(at) / size; if (dot(q, q) > 1.) discard;
        vec3 c = vec3(.012, .02, .03) + .05 * vec3(.3, .5, .8) * smoothstep(.2, 1., q.y);
        if (ray.z < 0.) {
          vec2 d = ray.xy / -ray.z * k; float r = length(d), px = max(fwidth(r), .001);
          vec3 p = texture2D(map, .5 + d).rgb * (1. - smoothstep(.40, .49, r));
          vec2 e = abs(d); float a = 1. - smoothstep(.0015, .0015 + px, min(e.x, e.y)); a *= step(.02, r);
          a = max(a, 1. - smoothstep(.004, .004 + px, r));
          c = mix(c, mix(p, vec3(1., .14, .05), a * .85 * step(r, .47)), on);
        }
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`});
}

export function createWeapons(ctx) {
  const {scene, camera, rig, renderer, head, settings, sound, G, hands} = ctx;
  const say = (name, ...a) => { try { sound?.[name]?.(...a); } catch (e) { console.warn('sound ' + name, e); } };  // a sound is never worth a lost frame
  const L = ctx.L || {}, FLOOR = L.floors?.arena ?? -.6;
  const right = V(1, 0, 0), fwd = V(0, 0, -1);  // the body's own directions, smoothed from the head
  const mine = new Set(), own = o => { mine.add(o); scene.add(o); };  // everything of ours in the scene, for dispose()
  let mainSide = settings.hand, isFlat = false, visible = true, time = 0;

  // ---------------------------------------------------------------- weapons: one live model with moving parts, one merged mesh for when it only lies there
  // black gear in a dim hall disappears without some extra light; daylight needs none. It follows the room, also when a storm or a blackout dims it
  const glossy = new Set(), GAIN = !L.sun ? 2 : L.sun.energy > 1 ? 1 : 3.5, FULL = scene.environmentIntensity || 1, gain = () => Math.max(scene.environmentIntensity || 0, FULL * .22) * GAIN;
  let gainNow = gain();
  const room = ctx.W?.mirror;  // gun metal mirrors the street or hall you stand in, not the bare sky; cloth gloves keep the soft sky light
  const shine = m => m.envMap === room && room ? .32 / FULL : 1;
  const gloss = m => { m.envMap = room && m.metalness > .5 ? room : scene.environment; m.envMapIntensity = gainNow * shine(m); glossy.add(m); };
  function stepGloss() { const g = gain(); if (Math.abs(g - gainNow) < .01) return; gainNow = g; for (const m of glossy) m.envMapIntensity = g * shine(m); }
  const shared = {}, has = n => { try { return !!ctx.assets(n); } catch { return false; } };
  const modelOf = D => (D.standin && !has(D.model) ? D.standin : D.model);
  function studyKind(kind) {
    if (shared[kind]) return shared[kind];
    const D = KINDS[kind], P = modelOf(D), src = ctx.assets(P).clone(true);
    src.position.set(0, 0, 0); src.quaternion.identity(); src.updateMatrixWorld(true);
    const at = n => { const o = src.getObjectByName(`${P}_${n}`); return o ? o.getWorldPosition(V()) : null; };
    const S = {src, muzzle: at('muzzle'), eject: at('eject'), well: at('magwell'), sight: at('sight'), fore: at('fore'), box: new THREE.Box3()};
    if (!S.muzzle || !src.getObjectByName(P + '_frame')) throw new Error('weapon model incomplete: ' + P);
    // merged copy, and the box around it
    const geos = []; let mat = null;
    src.traverse(o => { if (!o.isMesh) return; mat ||= o.material; geos.push(o.geometry.clone().applyMatrix4(o.matrixWorld)); });
    for (const g of geos) for (const n of Object.keys(g.attributes)) if (!geos.every(o => o.attributes[n])) g.deleteAttribute(n);
    S.rest = geos.length > 1 ? mergeGeometries(geos) || geos[0] : geos[0];
    S.rest.computeBoundingBox(); S.box.copy(S.rest.boundingBox); S.rest.computeBoundingSphere();
    S.center = S.box.getCenter(V()); S.size = S.box.getSize(V());
    // the iron sights are read from the model itself: the highest thing on the middle line at the front, and at the rear
    const a = S.rest.attributes.position, mk = ctx.info?.markers || {}, rz = S.sight?.z ?? .04, fz = kind === 'pistol' ? -.06 : S.muzzle.z * .5;
    const T = S.sights = {front: -1, fz: 0, rear: -1, rz: 0};
    for (let i = 0; i < a.count; i++) {
      const x = a.getX(i), y = a.getY(i), z = a.getZ(i);
      if (z < fz && Math.abs(x) < .004 && y > T.front) { T.front = y; T.fz = z; }
      if (Math.abs(z - rz) < .03 && Math.abs(x) < .012 && y > T.rear) { T.rear = y; T.rz = z; }
    }
    S.window = mk[P + '_window'] || (D.scope && ctx.info?.screens?.[P + '_screen']);
    if (S.window && S.sight) { T.front = T.rear = S.sight.y; T.rz = S.sight.z; T.fz = S.sight.z - .3; }  // a reflex sight: the dot floats on this line
    // zeroed like a real gun: the bullet meets the line through the sights at ZERO metres; the slow grenade starts higher
    const far = ZERO[kind], y = T.rear + (T.front - T.rear) * (-far - T.rz) / (T.fz - T.rz);
    S.aim = V(0, y, -far).sub(S.muzzle).normalize();
    if (D.speed) S.aim.set(0, y - S.muzzle.y + GRAV / 2 * (far / D.speed) ** 2, -far - S.muzzle.z).normalize();
    if (D.charge) S.aim.set(0, 0, -1);  // a laser has no sights; the antenna is not one either
    // below the dot, where the falling grenade is at 15, 20 and 25 m
    const drop = d => { const t = d / (D.speed * -S.aim.z); return (T.rear - S.muzzle.y - S.aim.y * D.speed * t + GRAV / 2 * t * t) / d; };
    S.ticks = D.speed ? V(drop(15), drop(20), drop(25)) : V(9, 9, 9);
    S.travel = mk[P + '_pump_travel'] || D.pump;
    // the magazine: a clone's top must meet the well
    const mag = src.getObjectByName(P + '_mag');
    if (mag && !D.tube) { S.mag = mag; mag.geometry.computeBoundingBox(); S.magBox = mag.geometry.boundingBox; }
    return shared[kind] = S;
  }

  const items = [], SCOPE_HALF = Math.tan(degToRad(3));
  let page = 0;  // which of the weapons are on the table
  function makeItem(kind, home) {
    const D = KINDS[kind], S = studyKind(kind), P = modelOf(D);
    const full = S.src.clone(true), root = new THREE.Group(), carrier = new THREE.Group();
    let mat = null; full.traverse(o => { if (o.isMesh) { mat ||= o.material.clone(); o.material = mat; } });
    gloss(mat);
    const rest = new THREE.Mesh(S.rest, mat);
    root.add(full, rest); root.name = 'weapon ' + kind;
    const part = n => full.getObjectByName(`${P}_${n}`) || null, slide = part('slide') || part('bolt');
    const keep = o => o && {o, p: o.position.clone(), q: o.quaternion.clone()};
    const it = {id: items.length, kind, D, S, home, root, full, rest, mat, tint: mat.color.clone(), carrier, where: '', side: null, hand: null, fore: null, body: null, looseT: 0, lit: 0, tries: 0,
      slide: keep(slide), trigger: keep(part('trigger')), magPart: D.tube ? null : keep(part('mag')), pump: keep(part('pump')), drum: keep(part('drum')), well: part('magwell'), muzzle: part('muzzle'), eject: part('eject'),
      easeP: V(), easeQ: new THREE.Quaternion(), easeT: 0, easeFor: .1, st: {}};
    it.magDown = it.magPart ? V(0, -1, 0).applyQuaternion(it.magPart.q) : V(0, -1, 0);
    const holder = part('screen');
    if (holder && !(D.scope && P === D.model)) {
      const s = ctx.info?.screens?.[P] || ctx.info?.screens?.[P + '_screen'], w = s?.w || .0175, h = s?.h || .009;
      it.scr = makeScreen(w, h, 128, Math.round(clamp(128 * h / w, 32, 128)));
      it.scr.mesh.position.z = .0004; holder.add(it.scr.mesh);
    }
    if (S.window) {
      const g = new THREE.Mesh(new THREE.PlaneGeometry(S.window.w, S.window.h), D.scope ? scopeMaterial(S, D.scope, SCOPE_HALF) : dotMaterial(S));
      if (D.scope) it.glass = g;
      g.position.copy(S.sight); g.renderOrder = 5; full.add(g);
    }
    if (D.rocket && has('rocket_round') && part('seat')) { const r = ctx.assets('rocket_round').clone(true); r.position.set(0, 0, 0); r.quaternion.identity(); r.traverse(o => { if (/flame/.test(o.name)) o.visible = false; }); part('seat').add(r); it.round = r; }
    refill(it);
    items.push(it);
    return it;
  }
  function refill(it) {
    const D = it.D;
    Object.assign(it.st, {chamber: !!D.chamber, mag: D.chamber && !D.tube ? D.cap - 1 : D.cap, hasMag: true, locked: false, spent: false, slide: 0, slideV: 0, kick: 0, kickV: 0, rot: 0, rotV: 0, yaw: 0, yawV: 0, trig: 0,
      inserting: 0, ejecting: 0, cool: 0, charge: 0, lock: 0, pump: 0, stage: 0, auto: 0, dwell: 0, drum: 0, drumTo: 0, reload: 0, release: 0, need: false});
    if (it.magPart) { it.magPart.o.visible = true; it.magPart.o.position.copy(it.magPart.p); }
  }
  const total = it => (it.st.chamber ? 1 : 0) + (it.st.hasMag ? it.st.mag : 0);
  const live = (it, on) => { it.full.visible = on; it.rest.visible = !on; };

  const TABLE = Array.from({length: 6}, (_, i) => L.table?.slots?.[i] || {p: [1.573 + i % 3 * .177, 1.105, i < 3 ? 1 : 1.72], yaw: 0});
  const allowed = kind => !G.unlocked?.length || G.unlocked.includes(kind);
  // the stands of the table: z from the slot, height above the table top (build.py weapon_table)
  const TOP = L.table?.top ?? .92, STANDS = [[-.2, .17], [.13, .135]], LIE = .003;
  // how a gun comes to rest: of all tilts the one where its middle is lowest while nothing sinks into a stand or the table
  function layDown(S, D) {
    if (S.lie) return S.lie;
    if (!D.long) return S.lie = {q: new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), Math.PI / 2), p: V(S.center.y, LIE - S.box.min.x, 0)};
    const low = new Map(), a = S.rest.attributes.position, ix = S.rest.index, n = ix ? ix.count : a.count, at = (i, o) => o.fromBufferAttribute(a, ix ? ix.getX(i) : i);
    const put = (y, z) => { const k = Math.round(z * 200); if (!(low.get(k) <= y)) low.set(k, y); };
    for (let i = 0; i < n; i += 3) {
      const t = [at(i, _a), at(i + 1, _b), at(i + 2, _c)];
      for (let j = 0; j < 3; j++) { const u = t[j], w = t[(j + 1) % 3], m = Math.max(1, Math.ceil(Math.abs(u.z - w.z) * 250)); for (let k = 0; k <= m; k++) put(lerp(u.y, w.y, k / m), lerp(u.z, w.z, k / m)); }
    }
    let pick = null;
    for (let dz = -.06; dz <= .0601; dz += .02) {  // pushed forward or back a little, whichever lies flattest
      let best = null;
      for (let t = -.25; t <= .2501; t += .01) {
        const c = Math.cos(t), si = Math.sin(t); let y = -9;
        for (const [k, v] of low) { const z = v * si + k / 200 * c + dz; let h = LIE; for (const [sz, sh] of STANDS) if (Math.abs(z - sz) < .02) h = sh; y = Math.max(y, h - (v * c - k / 200 * si)); }
        const mid = y + S.center.y * c - S.center.z * si;
        if (!best || mid < best.mid) best = {mid, t, y, dz};
      }
      if (!pick || Math.abs(best.t) + Math.abs(dz) < Math.abs(pick.t) + Math.abs(pick.dz)) pick = best;
    }
    return S.lie = {q: new THREE.Quaternion().setFromAxisAngle(XAXIS, pick.t), p: V(0, pick.y, pick.dz)};
  }
  const holsters = {left: {g: new THREE.Group(), item: null}, right: {g: new THREE.Group(), item: null}};
  for (const s of SIDES) own(holsters[s].g);

  // ---------------------------------------------------------------- gloves and hands
  const glove0 = ctx.assets('glove');
  glove0.traverse(o => { if (o.isMesh) gloss(o.material); });
  const wrist = makeScreen(.026, .036, 160, 220);
  function makeHand(side) {
    const sx = side === 'left' ? 1 : -1, mount = new THREE.Group(), recoil = new THREE.Group(), g = cloneSkinned(glove0);
    g.position.set(0, 0, 0); g.quaternion.identity();
    g.traverse(o => { if (o.isMesh) o.frustumCulled = false; });
    g.updateMatrixWorld(true);
    const J = {}, curl = V(0, -1, 0), thumb = V(0, -.82, -.57).normalize();
    for (const f of FINGERS) J[f] = [1, 2, 3].map(k => joint(g, `g_${f}${k}`, f === 't' ? thumb : curl));
    const scr = new THREE.Mesh(wrist.mesh.geometry, wrist.mesh.material);
    scr.rotation.x = -Math.PI / 2; scr.position.y = .0004; scr.scale.x = sx;
    g.getObjectByName('glove_screen').add(scr);
    g.scale.x = sx; recoil.add(g); mount.add(recoil);
    return {side, sx, mount, recoil, glove: g, J, now: Object.fromEntries(FINGERS.map(f => [f, POSES.open[f].slice()])), item: null, held: null, ammo: null, fore: null, foreL: V(), prop: null, grenade: null,
      trig: 0, squeeze: 0, was: {trig: false, grip: false, low: false, up: false}, p: V(), last: V(), v: V(), hist: Array.from({length: 7}, () => V()), hi: 0, seen: false, target: null, again: false, live: false};
  }
  const H = {left: makeHand('left'), right: makeHand('right')};
  const mirrorP = (h, p, out) => out.set(p.x * h.sx, p.y, p.z), mirrorQ = (h, q, out) => out.set(q.x, q.y * h.sx, q.z * h.sx, q.w);
  const eul = r => new THREE.Quaternion().setFromEuler(new THREE.Euler(...r));
  for (const o of Object.values(HOLD)) o.q = eul(o.r);
  // the second hand under a handguard: palm up, fingers forward and across, turned so that the elbow hangs low
  function foreHold(S, D) {
    if (S.foreHold) return S.foreHold;
    if (D.upright) return S.foreHold = {p: S.fore.clone().add(V(-.03, 0, .022)), q: eul([-.1, 0, 0]), pose: 'wrap'};
    const c = Math.cos(.95), s = Math.sin(.95), roll = -.42;
    const q = new THREE.Quaternion().setFromRotationMatrix(_m.makeBasis(V(0, 1, 0), V(-c, 0, -s), V(-s, 0, c)));
    q.premultiply(_q.setFromAxisAngle(V(0, 0, 1), roll));
    const p = S.fore.clone().sub(V(D.foreR ?? .04, 0, -.03).applyQuaternion(q));
    return S.foreHold = {p, q, pose: 'fore'};
  }

  // ---------------------------------------------------------------- pooled small things: casings, magazines, shells, grenades
  const casings = {};
  for (const [name, n] of [['casing', 22], ['casing_rifle', 14], ['shell', 8]]) {
    let src; try { src = ctx.assets(name); } catch { continue; }
    let mesh = null; src.traverse(o => { if (o.isMesh) mesh ||= o; });
    const inst = new THREE.InstancedMesh(mesh.geometry, mesh.material, n);
    inst.frustumCulled = false; inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.geometry.computeBoundingBox();
    const size = mesh.geometry.boundingBox.getSize(V());
    casings[name] = {inst, next: 0, size: size.toArray(), list: Array.from({length: n}, () => ({o: new THREE.Object3D(), t: -1, body: null, bounces: 0}))};
    for (const c of casings[name].list) c.onContact = () => { if (c.bounces++ < 3) say('casing', c.o.position, 1 / c.bounces); };
    _m.makeScale(0, 0, 0); for (let i = 0; i < n; i++) inst.setMatrixAt(i, _m);
    own(inst);
  }
  function drop(handle) { if (handle) try { ctx.phys?.remove?.(handle); } catch { /* already gone after phys.reset */ } }
  function toss(o, opts) { try { return ctx.phys?.body?.(o, opts) || null; } catch (e) { console.warn('body', e); return null; } }
  function ejectCasing(it) {
    const C = casings[it.D.casing] || casings.casing;
    if (!C || !it.eject) return;
    const c = C.list[C.next]; C.next = (C.next + 1) % C.list.length;
    drop(c.body);
    it.eject.getWorldPosition(c.o.position); it.root.getWorldQuaternion(c.o.quaternion);
    const k = it.D.eject || 1;
    _a.set((1.6 + Math.random() * .6) * k, 1.3 + Math.random() * .5, .4).applyQuaternion(c.o.quaternion).addScaledVector(it.hand ? it.hand.v : UP, it.hand ? .7 : 0);
    if (it.kind !== 'shotgun') c.o.quaternion.multiply(_q.setFromAxisAngle(XAXIS, Math.PI / 2));
    c.t = 3.5; c.bounces = 0;
    c.body = toss(c.o, {shape: 'cyl', size: C.size, mass: .012, vel: _a.clone(), spin: V(between(-25, 25), between(-20, 20), 20), surface: 'metal', life: 3.5, onContact: c.onContact});
    if (!c.body) c.t = 0;
  }
  function stepCasings(dt) {
    for (const n in casings) {
      const C = casings[n]; let any = false;
      for (let i = 0; i < C.list.length; i++) {
        const c = C.list[i];
        if (c.t <= -1) continue;
        any = true; c.t -= dt;
        if (c.t <= 0) { c.t = -1; drop(c.body); c.body = null; _m.makeScale(0, 0, 0); } else _m.compose(c.o.position, c.o.quaternion, ONE);
        C.inst.setMatrixAt(i, _m);
      }
      if (any) C.inst.instanceMatrix.needsUpdate = true;
    }
  }
  // magazines and shells that fall: the visible mesh sits off-centre in its carrier, so that the body turns about its middle
  const loose = {};
  function dropAmmo(kind, matrixWorld, vel) {
    const S = studyKind(kind), P = loose[kind] ||= {next: 0, list: []};
    let d = P.list[P.next];
    if (!d) {
      const m = kind === 'shotgun' ? shellMesh() : S.mag.clone(), box = kind === 'shotgun' ? m.geometry.boundingBox : S.magBox, c = box.getCenter(V());
      m.visible = true; m.quaternion.identity(); m.position.copy(c).negate();
      d = P.list[P.next] = {o: new THREE.Group(), c, size: box.getSize(V()).toArray(), t: 0, body: null};
      d.o.add(m); own(d.o);
    }
    P.next = (P.next + 1) % 3;
    drop(d.body);
    matrixWorld.decompose(d.o.position, d.o.quaternion, _e);
    d.o.position.add(_e.copy(d.c).applyQuaternion(d.o.quaternion));
    d.o.visible = true; d.t = 7;
    d.body = toss(d.o, {shape: 'box', size: d.size, mass: kind === 'shotgun' ? .04 : .25, vel: vel.clone(), spin: V(between(-3, 3), 0, between(-3, 3)), surface: 'metal', life: 7});
    if (!d.body) d.o.visible = false;
  }
  function stepLoose(dt) {
    for (const k in loose) for (const d of loose[k].list) if (d.t > 0 && (d.t -= dt) <= 0) { drop(d.body); d.body = null; d.o.visible = false; }
  }
  function shellMesh() {
    let mesh = null; ctx.assets('shell').traverse(o => { if (o.isMesh) mesh ||= o; });
    mesh.geometry.computeBoundingBox();
    return new THREE.Mesh(mesh.geometry, mesh.material);
  }
  // what a hand holds for loading: one clone per hand and kind, made when first needed
  function ammoMesh(h, kind) {
    h.ammoOf ||= {};
    if (h.ammoOf[kind]) return h.ammoOf[kind];
    const m = kind === 'shotgun' ? shellMesh() : studyKind(kind).mag.clone(), b = kind === 'shotgun' ? m.geometry.boundingBox : studyKind(kind).magBox;
    if (kind === 'pistol') m.position.set(h.sx * .026, .075, -.03);
    else if (kind === 'shotgun') { m.position.set(h.sx * .034, .02, -.055); m.quaternion.setFromAxisAngle(XAXIS, -Math.PI / 2); }
    else { m.quaternion.identity(); m.position.set(h.sx * .034, .055 - b.max.y + .03, -.03 - (b.min.z + b.max.z) / 2); }
    m.visible = false; h.mount.add(m);
    return h.ammoOf[kind] = m;
  }

  // ---------------------------------------------------------------- grenades: by hand or from the launcher, one pool
  const NADES = 10, nades = [];
  const nadeSrc = ctx.assets('grenade');
  nadeSrc.traverse(o => { if (o.isMesh) gloss(o.material); });
  const soft = softTexture();
  for (let i = 0; i < NADES; i++) {
    const hand = i < 4, o = new THREE.Group();
    let m;
    if (hand) { m = nadeSrc.clone(true); m.position.set(0, 0, 0); m.quaternion.identity(); } else { m = shellMesh(); m.scale.set(2, 1.15, 2); m.quaternion.setFromAxisAngle(XAXIS, -Math.PI / 2); }
    const blink = new THREE.Sprite(new THREE.SpriteMaterial({map: soft, color: 0xff5a20, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false}));
    blink.scale.setScalar(.07); o.add(m, blink); o.visible = false; own(o);
    const n = {hand, o, m, blink, pin: hand ? m.getObjectByName('grenade_pin') : null, lever: hand ? m.getObjectByName('grenade_lever') : null, state: 'off', t: 0, age: 0, body: null, hit: false, last: V(), beep: 0};
    n.onContact = () => { if (n.age > .03) { n.hit = true; if (n.hand) say('bounce', n.o.position); } };
    n.onHit = () => { if (n.state === 'live') n.t = 0; };  // shot out of the air
    nades.push(n);
  }
  let grenades = 3;
  function freeNade(hand) {
    let best = null;
    for (const n of nades) if (n.hand === hand && (n.state === 'off' || n.state === 'dud')) { best = n; if (n.state === 'off') break; }
    if (best) endNade(best);
    return best;
  }
  function endNade(n) {
    drop(n.body); n.body = null; n.state = 'off'; n.hit = false; n.o.visible = false; own(n.o); n.o.scale.setScalar(1);
    for (const h of [H.left, H.right]) if (h.grenade === n) { h.grenade = null; if (h.held === 'grenade') h.held = null; }
  }
  function fly(n, vel, spin) {
    n.age = 0; n.hit = false; n.last.copy(n.o.position);
    n.body = toss(n.o, {shape: 'ball', size: n.hand ? [.032, .032, .032] : [.02, .02, .02], mass: n.hand ? .4 : .25, vel: vel.clone(), spin, surface: 'metal', life: 12, onHit: n.onHit, onContact: n.onContact});
    if (!n.body && n.state !== 'dud') n.t = .01; else if (!n.body) endNade(n);
  }
  function stepNades(dt) {
    for (const n of nades) {
      if (n.state === 'off' || n.state === 'held') continue;
      n.age += dt; n.t -= dt;
      if (n.state === 'dud') { if (n.t <= 0) endNade(n); continue; }
      const p = n.o.position;
      _a.copy(p).sub(n.last); const len = _a.length();
      let boom = n.t <= 0 || (!n.hand && n.hit && n.age > .1);
      // a fast round may cross a robot between two frames of the physics
      if (!boom && !n.hand && n.age > .06 && len > .01) { const u = ctx.army?.ray?.(n.last, _a.divideScalar(len), len + .1, 'ally'); if (u) { p.copy(n.last).addScaledVector(_a, u.t); boom = true; } }
      n.last.copy(p);
      if (n.hand && (n.beep -= dt) <= 0) { n.beep = .3; say('beep', p, 1900); }
      n.blink.visible = !n.hand || n.beep > .18;
      if (boom) {
        const D = KINDS.launcher; _b.copy(p); endNade(n);
        ctx.explode?.({p: _b, r: n.hand ? 3.2 : D.blast, dmg: n.hand ? 8 : D.dmg, force: D.force, team: 'player', size: n.hand ? 1.15 : .9});
      }
    }
  }

  // ---------------------------------------------------------------- where a weapon is: hand, holster, table, or loose in the room
  function leave(it) {
    if (it.body) { drop(it.body); it.body = null; }
    if (it.fore) letGoFore(it.fore);
    if (it.hand) { it.hand.item = null; it.hand = null; }
    for (const s of SIDES) if (holsters[s].item === it) holsters[s].item = null;
    it.st.trig = 0; it.st.dwell = 0;
  }
  function settle(it, parent, p, q) {  // into a new place without a jump: it glides from where it is now
    it.root.updateWorldMatrix(true, false); parent.updateWorldMatrix(true, false);
    const from = _d.setFromMatrixPosition(it.root.matrixWorld).clone();
    if (it.root.parent) parent.attach(it.root); else parent.add(it.root);
    it.root.scale.setScalar(1);
    it.restP = (it.restP || V()).copy(p); it.restQ = (it.restQ || new THREE.Quaternion()).copy(q);
    it.easeP.copy(it.root.position); it.easeQ.copy(it.root.quaternion);
    it.easeFor = it.easeT = it.where ? clamp(.07 + from.distanceTo(_e.setFromMatrixPosition(parent.matrixWorld)) * .07, .07, .32) : .0001;
  }
  const NONE = new THREE.Quaternion(), ZEROV = V();
  function take(h, it) {
    leave(it); endReload(it);
    it.where = 'hand'; it.hand = h; it.side = h.side; h.item = it; it.looseT = 0;
    settle(it, h.recoil, ZEROV, NONE); live(it, true);
    say('pickup', h.p); ctx.pulse?.(h.side, .5, 40);
  }
  function endReload(it) { const s = it.st; if (s.ejecting > 0) { s.ejecting = 0; it.magPart.o.visible = false; } if (s.inserting > 0) { s.inserting = 0; it.magPart.o.position.copy(it.magPart.p); finishInsert(it); } }
  function holster(it, side) {
    leave(it); endReload(it);
    it.where = 'holster'; it.side = side; holsters[side].item = it;
    // muzzle down, grip to the rear, the long ones a bit lower and further back
    settle(it, holsters[side].g, _c.set(0, it.D.long ? .02 : .0, it.D.long ? .09 : .03), _q3.setFromEuler(new THREE.Euler(-Math.PI / 2 + .12, 0, side === 'left' ? -.06 : .06)));
    live(it, !it.st.hasMag); say('holster', H[side].p);
  }
  function putAway(it) { leave(it); refill(it); it.where = 'away'; it.side = null; it.root.removeFromParent(); it.easeT = 0; }  // not unlocked yet, or no slot for it here
  function toTable(it) {
    const s = TABLE[it.home];
    if (!s || !allowed(it.kind)) return putAway(it);
    leave(it); refill(it);
    it.where = 'table'; it.side = null;
    const l = layDown(it.S, it.D); _q3.setFromAxisAngle(UP, degToRad(s.yaw || 0));
    settle(it, scene, _c.copy(l.p).applyQuaternion(_q3).add(_d.set(s.p[0], TOP, s.p[2])), _q3.multiply(l.q));
    it.easeT = .0001; live(it, false); it.root.scale.setScalar(.01);
  }
  function letFall(it, vel) {
    const h = it.hand;
    leave(it); endReload(it);
    it.where = 'loose'; it.side = null; it.looseT = 10;
    it.root.updateWorldMatrix(true, false); it.root.matrixWorld.decompose(_a, _q, _b);
    it.carrier.quaternion.copy(_q); it.carrier.position.copy(it.S.center).applyQuaternion(_q).add(_a);
    own(it.carrier); it.carrier.add(it.root); it.root.position.copy(it.S.center).negate(); it.root.quaternion.identity(); it.root.scale.setScalar(1); it.easeT = 0;
    live(it, !it.st.hasMag);
    it.body = toss(it.carrier, {shape: 'box', size: it.S.size.toArray(), mass: it.D.mass, vel: (vel || ZEROV).clone(), spin: V(between(-1.5, 1.5), between(-1, 1), between(-1.5, 1.5)), surface: 'metal', life: 1e6});
    if (!it.body) it.looseT = .01;
    if (h) ctx.pulse?.(h.side, .25, 25);
  }
  function goHome(it) {  // the spare pistol lives in the holster of the other hip; if that is taken, any free place
    const off = other(mainSide);
    if (it.home === 'hip') { const s = !holsters[off].item ? off : !holsters[mainSide].item ? mainSide : null; if (!s) { it.looseT = 3; return; } refill(it); leave(it); it.where = ''; holster(it, s); live(it, false); }
    else toTable(it);
  }
  function stepItems(dt) {
    for (const it of items) {
      if (it.where === 'loose') {
        it.looseT -= dt;
        if (it.carrier.position.y < -4 || !Number.isFinite(it.carrier.position.y)) it.looseT = 0;
        if (it.looseT <= 0) goHome(it);
      } else if (it.easeT > 0) {
        it.easeT = Math.max(0, it.easeT - dt);
        const k = 1 - (it.easeT / it.easeFor) ** 2;
        it.root.position.lerpVectors(it.easeP, it.restP, k); it.root.quaternion.slerpQuaternions(it.easeQ, it.restQ, k);
      }
      if (it.where === 'table' && it.root.scale.x < 1) it.root.scale.setScalar(Math.min(1, it.root.scale.x + dt * 5));
      if (it.D.charge && it.st.mag < 1 && (it.st.charge += dt) >= it.D.charge) { it.st.mag = 1; it.st.charge = 0; if (it.where === 'hand') { say('beep', it.hand.p, 1400); ctx.pulse?.(it.hand.side, .5, 60); } }
      const lit = it.lit > 0 ? 1 + .9 * (.6 + .4 * Math.sin(time * 9)) : 1; it.lit -= dt;
      if (it.litNow !== lit) { it.litNow = lit; it.mat.color.copy(it.tint).multiplyScalar(lit); }
      stepMechanics(it, dt);
    }
  }

  // ---------------------------------------------------------------- the weapon's own mechanics (v1's springs)
  function stepMechanics(it, dt) {
    const s = it.st, D = it.D;
    s.cool -= dt;
    if (it.where !== 'hand' && !s.kick && !s.slide && !s.rot) return;
    const rest = s.locked ? -D.lock : 0, n = Math.max(1, Math.ceil(dt * 300)), h = dt / n;
    for (let i = 0; i < n; i++) {
      if (D.travel) {
        s.slideV += ((rest - s.slide) * D.spring - s.slideV * D.damp) * h;
        s.slide = clamp(s.slide + s.slideV * h, -D.travel, 0);
        if (s.slide <= -D.travel && s.slideV < 0) s.slideV = 0;
      }
      s.kickV += (-s.kick * 2500 - s.kickV * 100) * h; s.kick += s.kickV * h;
      s.rotV += (-s.rot * 2500 - s.rotV * 100) * h; s.rot += s.rotV * h;
      s.yawV += (-s.yaw * 2500 - s.yawV * 100) * h; s.yaw += s.yawV * h;
    }
    if (Math.abs(s.kick) + Math.abs(s.kickV) + Math.abs(s.rot) + Math.abs(s.rotV) + Math.abs(s.yaw) < 1e-4) s.kick = s.kickV = s.rot = s.rotV = s.yaw = s.yawV = 0;
    if (it.slide) it.slide.o.position.copy(it.slide.p).z -= s.slide;
    if (it.trigger) it.trigger.o.quaternion.copy(it.trigger.q).multiply(_q.setFromAxisAngle(XAXIS, -s.trig * .32));
    if (it.drum && s.drum !== s.drumTo) { s.drum = Math.min(s.drumTo, s.drum + dt * 7); it.drum.o.quaternion.copy(it.drum.q).multiply(_q.setFromAxisAngle(_a.set(0, 0, 1), s.drum)); }
    if (D.pump) stepPump(it, dt);
    if (s.ejecting > 0) {
      s.ejecting -= dt;
      it.magPart.o.position.copy(it.magPart.p).addScaledVector(it.magDown, .04 * (1 - Math.max(0, s.ejecting) / .07));
      if (s.ejecting <= 0) {
        it.magPart.o.updateWorldMatrix(true, false); it.magPart.o.visible = false;
        dropAmmo(it.kind, it.magPart.o.matrixWorld, _a.copy(it.magDown).transformDirection(it.full.matrixWorld).multiplyScalar(1.2).add(it.hand ? it.hand.v : ZEROV));
        it.magPart.o.position.copy(it.magPart.p);
      }
    }
    if (s.inserting > 0) {
      s.inserting -= dt;
      it.magPart.o.position.copy(it.magPart.p).addScaledVector(it.magDown, .11 * Math.max(0, s.inserting / .09));
      if (s.inserting <= 0) finishInsert(it);
    }
    if (s.release > 0 && (s.release -= dt) <= 0) { say(it.kind === 'pistol' ? 'slideRelease' : 'boltRack', it.root.getWorldPosition(_a)); if (it.hand) ctx.pulse?.(it.hand.side, .7, 50); }
    if (s.reload > 0 && (s.reload -= dt) <= 0) { if (D.tube) loadOne(it, D.cap); else { s.ejecting = 0; insertMag(it); } }
    if (it.round) it.round.visible = s.mag > 0;
    if (it.scr) drawAmmo(it);
  }
  function ejectMag(it) {
    const s = it.st;
    if (!it.magPart || !s.hasMag || s.ejecting > 0 || s.inserting > 0) return false;
    s.hasMag = false; s.ejecting = .07; s.mag = 0;
    say('magOut', it.magPart.o.getWorldPosition(_a)); if (it.hand) ctx.pulse?.(it.hand.side, .4, 30);
    return true;
  }
  function insertMag(it) {
    it.st.inserting = .09; it.magPart.o.visible = true;
    say('magIn', it.magPart.o.getWorldPosition(_a));
    if (it.hand) ctx.pulse?.(it.hand.side, .6, 40);
  }
  function finishInsert(it) {
    const s = it.st;
    s.hasMag = true; s.mag = it.D.cap; learn('grab'); learn('insert');
    if (it.D.chamber && !s.chamber) { s.chamber = true; s.mag--; if (s.locked) { s.locked = false; s.slideV = 4; } s.release = .06; }
  }
  function loadOne(it, n = 1) {
    const s = it.st;
    if (s.mag >= it.D.cap) return false;
    s.mag = Math.min(it.D.cap, s.mag + n);
    if (it.drum) s.drumTo += Math.PI / 3;
    say('shellIn', it.root.getWorldPosition(_a)); if (it.hand) ctx.pulse?.(it.hand.side, .45, 30);
    if (it.D.pump && !s.chamber && !s.stage) { s.need = true; s.stage = 1; s.auto = 0; }
    return true;
  }
  // the pump: by the second hand when there is one, else by itself
  function stepPump(it, dt) {
    const s = it.st, max = it.S.travel, back = () => { if (s.stage !== 1) return; s.stage = 2; if (s.spent) { s.spent = false; ejectCasing(it); } say('pump', it.root.getWorldPosition(_a)); if (it.hand) ctx.pulse?.(it.hand.side, .5, 30); if (it.fore) ctx.pulse?.(it.fore.side, .6, 35); };
    const home = () => { s.stage = 0; s.need = false; s.auto = 0; if (s.mag > 0) { s.mag--; s.chamber = true; } if (it.fore) { ctx.pulse?.(it.fore.side, .6, 35); learn('pump'); } };
    if (s.need && it.fore && !s.auto) {
      s.pump = clamp(it.fore.foreL.length() - it.fore.p.distanceTo(it.hand.p), 0, max);
      if (s.pump > max * .6) back(); else if (s.pump < max * .3 && s.stage === 2) home();
    } else if (s.need) {
      s.auto += dt; const k = clamp((s.auto - .16) / .36, 0, 1);
      s.pump = Math.sin(k * Math.PI) * max;
      if (k > .5) back(); if (k >= 1) { s.pump = 0; home(); }
    } else s.pump = lerp(s.pump, 0, ease(30, dt));
    if (it.pump) it.pump.o.position.copy(it.pump.p).z += s.pump;
    if (it.slide) it.slide.o.position.copy(it.slide.p).z += s.pump * .7;
  }

  // ---------------------------------------------------------------- shooting
  const from = V(), dir = V(), pellet = V(), across = V(), above = V();
  let shots = 0;
  const lastShot = {n: 0, kind: '', side: '', from: [0, 0, 0], dir: [0, 0, 0], point: [0, 0, 0]};
  function shoot(it, first) {
    const s = it.st, D = it.D, h = it.hand;
    if (it.easeT > .03 || s.cool > 0) return;
    if (D.charge && s.mag > 0 && !(it.aimed?.ok && ctx.army?.airstrike)) { if (first) { say('dry', h.p); ctx.pulse?.(h.side, .2, 20); } return; }
    say('start');
    const ready = D.chamber ? s.chamber && s.stage === 0 : s.mag > 0;
    it.muzzle.updateWorldMatrix(true, false);
    from.setFromMatrixPosition(it.muzzle.matrixWorld);
    if (!ready) { if (first) { say('dry', from); ctx.pulse?.(h.side, .2, 20); it.tries++; } return; }
    const boost = G.boost > 0 && !D.charge;  // the liquid from the roaches: faster, green, and the magazine does not empty
    s.cool = Math.max(s.cool, -.03) + D.gap * (boost ? .65 : 1);
    if (D.pump) { s.chamber = false; s.spent = true; s.need = true; s.stage = 1; s.auto = 0; }
    else if (D.chamber) { s.chamber = boost; if (!boost) { if (s.hasMag && s.mag > 0) { s.mag--; s.chamber = true; } else s.locked = true; } }
    else { if (!boost) s.mag--; s.drumTo += Math.PI / 3; }
    dir.copy(it.S.aim).transformDirection(it.root.matrixWorld);
    if (isFlat) { camera.getWorldPosition(from); camera.getWorldDirection(dir); if (D.speed) dir.y += .06; dir.normalize(); }
    else {  // a muzzle pushed through a wall must not shoot behind it
      _a.copy(from).sub(h.p); const len = _a.length(), wall = len > .02 && ctx.phys?.ray?.(h.p, _a.divideScalar(len), len, {props: false});
      if (wall) from.copy(h.p);
    }
    const calm = it.fore ? .42 : D.solo || 1;
    s.slideV = -Math.sqrt(D.spring) * D.travel * 4.4; s.kickV += D.kick * calm; s.rotV += D.rot * calm; s.yawV += between(-1, 1) * D.yaw * calm;
    if (D.charge) say('beep', from, 1100); else { if (!D.flame && !D.zap) ctx.fx?.muzzle?.(from, dir, it.kind); say('shotOf', it.kind, from, true); if (!sound?.shotOf) say('shot', from); }
    ctx.pulse?.(h.side, ...D.buzz); if (it.fore) ctx.pulse?.(it.fore.side, D.buzz[0] * .6, D.buzz[1]);
    shots++; lastShot.n++; lastShot.side = h.side; from.toArray(lastShot.from); dir.toArray(lastShot.dir);
    if (D.charge) {
      it.aimed.p.toArray(lastShot.point); lastShot.kind = 'strike';
      let coming = true; try { coming = ctx.army.airstrike(it.aimed.p.clone()) !== false; } catch (e) { console.warn('airstrike', e); }
      if (coming) { learn('strike'); say('order'); holo(it.aimed.p); strikeT = 6; } else { s.mag = 1; say('dry', from); }  // no jets are free: nothing is lost
    } else if (D.zap) lightning(D); else if (D.flame) burn(it, D); else if (D.rocket) launch(it); else if (D.pierce) pierce(it);
    else if (D.speed) {
      const n = freeNade(false);
      if (n) {
        n.state = 'live'; n.t = 4; n.o.visible = true; n.blink.visible = true; n.o.position.copy(from); n.o.quaternion.setFromUnitVectors(_a.set(0, 0, -1), dir);
        fly(n, _b.copy(dir).multiplyScalar(D.speed), V(0, 0, 0)); lastShot.kind = 'grenade';
      }
    } else {
      across.crossVectors(dir, UP).normalize(); above.crossVectors(across, dir);
      const spread = D.spread * (it.fore || !D.long || D.pellets ? 1 : 1.8);
      for (let i = 0; i < (D.pellets || 1); i++) {
        const r = spread * Math.sqrt(Math.random()), a = Math.random() * 6.283;
        pellet.copy(dir).addScaledVector(across, Math.cos(a) * r).addScaledVector(above, Math.sin(a) * r).normalize();
        if (hitTable(from, pellet, D.force)) { if (i === 0) lastShot.kind = 'weapon'; continue; }
        const hit = ctx.fire?.({from, dir: pellet, dmg: D.dmg, force: D.force, team: 'player', range: D.range || 60, weapon: it.kind});
        if (!hit) continue;
        if (i < 4) { _a.copy(from).addScaledVector(pellet, .3); if (from.distanceTo(hit.point) > .6) ctx.fx?.tracer?.(_a, hit.point, boost ? 'boost' : 'player'); }
        if (i === 0) { lastShot.kind = hit.kind; hit.point.toArray(lastShot.point); pellet.toArray(lastShot.dir); }
      }
    }
    if (D.casing && !D.pump) ejectCasing(it);
    learn('shoot');
  }

  // lightning hits what it points at, then jumps between the robots around it
  function lightning(D) {
    const hit = ctx.fire?.({from, dir, dmg: D.dmg, force: D.force, team: 'player', range: D.range, weapon: 'tesla'});
    const end = hit ? hit.point.clone() : from.clone().addScaledVector(dir, D.range);
    ctx.fx?.zap?.(from, end);
    if (!hit) return;
    hit.point.toArray(lastShot.point); lastShot.kind = hit.kind;
    let at = end;
    for (const c of ctx.army?.enemiesNear?.(end, 5, 3) || []) { if (c.distanceTo(end) < .6) continue; ctx.fx?.zap?.(at, c); ctx.army.explode(c, .5, D.dmg * .7, 2, 'player'); at = c; }
  }
  // fire burns every robot in a narrow cone; now and then a real bullet too, so barrels burst and thin things break
  function burn(it, D) {
    ctx.fx?.flame?.(from, dir);
    for (const c of ctx.army?.enemiesNear?.(from, D.range, 8) || []) if (_a.copy(c).sub(from).normalize().dot(dir) > .94) ctx.army.explode(c, .4, D.dmg, .2, 'player');
    if ((it.burst = ((it.burst || 0) + 1) % 4)) return;
    const hit = ctx.fire?.({from, dir, dmg: D.dmg, force: D.force, team: 'player', range: D.range, weapon: 'flamer'});
    if (hit && Math.random() < .35) ctx.fx?.fire?.(hit.point, 2.5, .25);
  }

  // ---------------------------------------------------------------- the weapons of the open field
  const RAIL = 0x8fd8ff, beams = {};
  function beam(id, a, b, color, w, t) { try { ctx.fx?.beam?.(id, a, b, color, w); beams[id] = t; } catch (e) { console.warn('beam', e); } }
  function stepBeams(dt) { for (const id in beams) if ((beams[id] -= dt) <= 0) { delete beams[id]; try { ctx.fx?.hideBeam?.(id); } catch { /* fx is gone */ } } }
  const railA = V(), railEnd = V();
  function pierce(it) {  // straight through up to three things, the wall stops it
    const D = it.D; let left = D.range, last = null; railA.copy(from); railEnd.copy(from).addScaledVector(dir, left);
    for (let i = 0; i < D.pierce && left > .5; i++) {
      if (!i && hitTable(from, dir, D.force)) { lastShot.kind = 'weapon'; continue; }
      const hit = ctx.fire?.({from: railA, dir, dmg: D.dmg, force: D.force, team: 'player', range: left, weapon: it.kind});
      if (!hit) break;
      const kind = hit.kind, unit = hit.unit; railEnd.copy(hit.point);
      if (!i || lastShot.kind === 'weapon') { lastShot.kind = kind; hit.point.toArray(lastShot.point); }
      if (kind !== 'unit' && kind !== 'prop' && kind !== 'bolt') break;
      last = unit; railA.copy(railEnd).addScaledVector(dir, .3);
      for (let k = 0; last && k < 12 && ctx.army?.ray?.(railA, dir, .5, 'ally')?.unit === last; k++) railA.addScaledVector(dir, .5);  // out at the back, not into the same one again
      left = D.range - railA.distanceTo(from); railEnd.copy(from).addScaledVector(dir, D.range);
    }
    beam('rail', from, railEnd, RAIL, .02, .16); learn('rail');
  }
  const rockets = []; let strikeT = 0;
  // the lock: four arcs around the target, seen through dust and walls
  const ring = new THREE.Mesh(mergeGeometries([0, 1, 2, 3].map(k => new THREE.RingGeometry(.9, 1, 10, 1, k * Math.PI / 2 + .25, 1.07))), new THREE.MeshBasicMaterial({transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide}));
  ring.renderOrder = 9; ring.visible = false; own(ring);
  function launch(it) {
    let r = rockets.find(r => r.t <= 0);
    if (!r) {
      if (rockets.length > 3) return;
      const o = new THREE.Group(); let m;
      if (has('rocket_round')) { m = ctx.assets('rocket_round').clone(true); m.position.set(0, 0, 0); m.quaternion.identity(); } else { m = shellMesh(); m.scale.set(2.6, 4, 2.6); m.quaternion.setFromAxisAngle(XAXIS, -Math.PI / 2); }
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({map: soft, color: 0xffa040, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false})); glow.scale.setScalar(.45); glow.position.z = .2;
      o.add(m, glow); own(o); rockets.push(r = {o, glow, v: V(), speed: 0, t: 0, unit: null, puff: 0, noise: null});
    }
    r.t = 6; r.speed = 14; r.puff = 0; r.v.copy(dir); r.o.position.copy(from); r.o.visible = true; r.o.quaternion.setFromUnitVectors(_a.set(0, 0, -1), dir);
    r.unit = it.st.lock >= 1 ? it.target : null; lastShot.kind = r.unit ? 'homing' : 'rocket'; if (r.unit) learn('lock');
    it.st.lock = 0; it.target = null;
    try { r.noise = sound?.missile?.(r.o.position) || null; } catch { r.noise = null; }
  }
  const middle = (u, out) => (u.p?.isVector3 ? out.copy(u.p) : u.root ? out.copy(u.root.position).setY(u.root.position.y + (u.height || 1) * .5) : null);
  function endRocket(r) { r.t = 0; r.o.visible = false; r.unit = null; try { r.noise?.stop?.(); } catch { /* it ended by itself */ } r.noise = null; }
  function stepRockets(dt) {
    const seen = rockets.some(r => r.t > 0 && r.unit) ? lockables() : null;  // asks the army where they are now
    for (const r of rockets) {
      if (r.t <= 0) continue;
      if (r.unit) r.unit = seen.find(t => t === r.unit) || seen.find(t => t.unit === r.unit.unit) || null;
      r.t -= dt; const fast = r.unit?.unit?.air; r.speed = Math.min(fast ? 170 : 52, r.speed + (fast ? 220 : 70) * dt);  // a jet flies at up to 96
      if (r.unit && r.unit.unit?.alive !== false && middle(r.unit, _a)) { _a.sub(r.o.position).normalize(); const a = r.v.angleTo(_a); if (a > 1e-3) r.v.lerp(_a, Math.min(1, 3.4 * dt / a)).normalize(); }
      const p = r.o.position, len = r.speed * dt; let t = len, hit = r.t <= 0 || !!fast && middle(r.unit, _a) && _a.distanceTo(p) < 3.2 + len;
      const w = ctx.phys?.ray?.(p, r.v, len, {props: true}); if (w) { t = w.t; hit = true; }
      const u = ctx.army?.ray?.(p, r.v, t, 'ally'); if (u && u.t <= t) { t = u.t; hit = true; }
      p.addScaledVector(r.v, t); r.o.quaternion.setFromUnitVectors(_a.set(0, 0, -1), r.v); r.glow.scale.setScalar(.4 + .15 * Math.random());
      if ((r.puff -= dt) <= 0) { r.puff = .035; ctx.fx?.smoke?.(_b.copy(p).addScaledVector(r.v, -.3), .22, 1, .25); }
      if (hit) { const D = KINDS.rocket; _b.copy(p).addScaledVector(r.v, -.1); endRocket(r); ctx.explode?.({p: _b.clone(), r: D.blast, dmg: D.dmg, force: D.force, team: 'player', size: 1.5}); }
    }
  }
  // what the launcher may lock on: [{unit, p, r}] from the army, or every big or flying enemy
  const LIGHT = new Set(['soldier', 'crawler']);
  function lockables() {
    try { const t = ctx.army?.targets?.(true); if (Array.isArray(t)) return t; } catch (e) { console.warn('targets', e); }
    return (ctx.army?.units || []).filter(u => u.alive && u.team !== 'ally' && !LIGHT.has(u.type)).map(u => ({unit: u, root: u.root, height: u.height}));
  }
  function clearTo(t) {  // from the muzzle in _c: a rocket cannot be locked through a wall
    middle(t, _e).sub(_c); const l = _e.length(), free = l - (t.r || .6) - .6;
    return free <= 0 || !ctx.phys?.ray?.(_c, _e.divideScalar(l), free, {props: false});
  }
  function stepSpecial(h, dt) {
    const it = h.item; if (!it || (!it.D.rocket && !it.D.charge)) return;
    const s = it.st, D = it.D; it.muzzle.updateWorldMatrix(true, false); _c.setFromMatrixPosition(it.muzzle.matrixWorld); _d.copy(it.S.aim).transformDirection(it.root.matrixWorld);
    if (D.rocket) {
      let best = null, wide = .12;
      if (s.mag > 0) for (const t of lockables()) { if (!middle(t, _a)) continue; const a = _a.sub(_c).angleTo(_d) - Math.min(.1, (t.r || .5) / Math.max(1, _a.length())); if (a < wide && clearTo(t)) { wide = a; best = t; } }
      if ((best?.unit || null) !== (it.target?.unit || null)) s.lock = 0;
      it.target = best; const was = s.lock; s.lock = best ? Math.min(1, s.lock + dt) : 0;
      if (!best) { s.tone = 0; return; }
      if ((s.tone = (s.tone || 0) - dt) <= 0) { s.tone = s.lock >= 1 ? .12 : lerp(.3, .1, s.lock); say('lockTone', s.lock); }
      if (was < 1 && s.lock >= 1) ctx.pulse?.(h.side, .8, 80);
      middle(best, _a); const far = _a.distanceTo(_c), r = Math.max(best.r || .6, far * .03) * lerp(1.9, 1, s.lock);
      ring.visible = true; ring.position.copy(_a); ring.lookAt(head); ring.rotateZ(s.lock < 1 ? time * 2 : Math.PI / 4); ring.scale.setScalar(r); ring.material.color.copy(s.lock >= 1 ? RED : AMBER);
    } else {
      const aim = it.aimed ||= {ok: false, p: V()}, w = ctx.phys?.ray?.(_c, _d, D.range, {props: true}), u = ctx.army?.ray?.(_c, _d, w ? w.t : D.range, 'ally'), t = u ? u.t : w ? w.t : 0;
      aim.ok = t > 6 && s.mag > 0; aim.p.copy(_c).addScaledVector(_d, t || D.range);
      beam('laser_' + h.side, _c, aim.p, aim.ok ? 0xff2010 : 0xffa030, .012, .05);
      if (t) for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283 + time * 2; dot(_e.set(aim.p.x + Math.cos(a) * 1.4, aim.p.y + .06, aim.p.z + Math.sin(a) * 1.4), .03 + t * .002, aim.ok ? RED : AMBER); }
    }
  }
  // the aiming mark: a small sight that sits where the bullet of each held gun will land, red on an enemy
  const marks = {};
  for (const side of ['left', 'right']) {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    const draw = (w, style) => {
      g.strokeStyle = g.fillStyle = style; g.lineWidth = w; g.beginPath(); g.arc(32, 32, 19, 0, 6.2832);
      for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(32 + x * 19, 32 + y * 19); g.lineTo(32 + x * 29, 32 + y * 29); }
      g.stroke(); g.beginPath(); g.arc(32, 32, w * .7, 0, 6.2832); g.fill();
    };
    draw(8, 'rgba(0,0,0,.65)'); draw(4, '#fff');
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
    const m = marks[side] = new THREE.Sprite(new THREE.SpriteMaterial({map, depthTest: false, depthWrite: false, toneMapped: false, fog: false, transparent: true}));
    m.renderOrder = 20; m.visible = false; own(m);
  }
  const markAt = V(), markDir = V(), markTo = V(), markV = V();
  function aimHit(o, d, len) {  // the first enemy or solid thing along a straight piece of the flight
    const w = ctx.phys?.ray?.(o, d, len, {props: true}), t = w ? w.t : len, u = ctx.army?.ray?.(o, d, t, 'ally');
    return u && u.t <= t ? {t: u.t, enemy: true} : w ? {t, enemy: false} : null;
  }
  function stepAim(h) {
    const m = marks[h.side], M = h.turret, it = h.item; m.visible = false;
    if (M) { markAt.setFromMatrixPosition(M.muzzle.matrixWorld); markDir.set(0, 0, -1).transformDirection(M.gun.matrixWorld); }
    else if (!it || it.D.charge) return;  // the designator has its own beam and ring
    else if (isFlat) { camera.getWorldPosition(markAt); camera.getWorldDirection(markDir); if (it.D.speed) markDir.y += .06; markDir.normalize(); }
    else { it.muzzle.updateWorldMatrix(true, false); markAt.setFromMatrixPosition(it.muzzle.matrixWorld); markDir.copy(it.S.aim).transformDirection(it.root.matrixWorld); }
    let hit = null;
    if (!M && it.D.speed) {  // a grenade drops: follow its arc
      markV.copy(markDir).multiplyScalar(it.D.speed);
      for (let i = 0; i < 16 && !hit; i++) {
        markTo.copy(markV).multiplyScalar(.1); markTo.y -= GRAV * .005; markV.y -= GRAV * .1;
        const len = markTo.length(); markTo.divideScalar(len); hit = aimHit(markAt, markTo, len); markAt.addScaledVector(markTo, hit ? hit.t : len);
      }
    } else { const far = M ? MINI.range : it.D.range || 60; hit = aimHit(markAt, markDir, far); markAt.addScaledVector(markDir, hit ? hit.t : Math.min(far, 40)); }
    // like a shooter game: a small ring with four lines that never drifts far away; with the eye behind the gun, a big one that turns red
    let aiming = false;
    if (!isFlat && !M) { it.muzzle.getWorldPosition(_a); _b.copy(head).sub(_a); const along = _b.dot(markDir); aiming = along < 0 && h.p.distanceTo(head) < .6 && _b.addScaledVector(markDir, -along).length() < .13; }
    const far = markAt.distanceTo(head), near = Math.min(far, 3);
    m.position.copy(head).lerp(markAt, far > .01 ? near / far : 1); m.scale.setScalar(Math.max(.006, near * (aiming ? .045 : .02)));
    m.material.color.copy(hit?.enemy && (aiming || isFlat || M) ? RED : MARK); m.userData.aiming = aiming; (m.userData.at ||= V()).copy(markAt); m.visible = true;
  }
  // the picture in the scope: drawn only while an eye is behind it, every second frame, small and with a very narrow view, so almost nothing of the scene is in it
  let scopeRT = null, scopeOdd = 0; const scopeCam = new THREE.PerspectiveCamera(6, 1, 1, 400);
  function stepScope() {
    for (const h of [H.left, H.right]) {
      const it = h.item; if (!it?.glass) continue;
      const U = it.glass.material.uniforms; it.glass.updateWorldMatrix(true, false); _c.setFromMatrixPosition(it.glass.matrixWorld); _d.set(0, 0, -1).transformDirection(it.glass.matrixWorld);
      let near = false; const eyes = renderer.xr.isPresenting ? renderer.xr.getCamera().cameras : [];
      for (const e of eyes) { _a.setFromMatrixPosition(e.matrixWorld); _b.copy(_c).sub(_a); const l = _b.length(); if (l < .42 && _b.dot(_d) > l * .94) near = true; }
      U.on.value = near ? 1 : 0; if (!near) continue;
      if (scopeRT && (scopeOdd ^= 1)) continue;
      scopeRT ||= new THREE.WebGLRenderTarget(320, 320, {type: THREE.HalfFloatType}); U.map.value = scopeRT.texture;
      scopeCam.position.copy(_c); scopeCam.quaternion.setFromRotationMatrix(it.glass.matrixWorld); scopeCam.updateMatrixWorld();
      const rt = renderer.getRenderTarget(), xr = renderer.xr.enabled, sh = renderer.shadowMap.autoUpdate, seen = [it.root, H.left.mount, H.right.mount, coach.mesh, dots, marks.left, marks.right].filter(o => o.visible);
      for (const o of seen) o.visible = false;
      try { renderer.xr.enabled = false; renderer.shadowMap.autoUpdate = false; renderer.setRenderTarget(scopeRT); renderer.render(scene, scopeCam); }
      finally { renderer.setRenderTarget(rt); renderer.xr.enabled = xr; renderer.shadowMap.autoUpdate = sh; for (const o of seen) o.visible = true; }
    }
  }

  const ray = new THREE.Ray(), spot = V();
  function hitTable(o, d, force) {  // a bullet never goes through a weapon on the table: it knocks it off
    let best = null, near = 6;
    for (const it of items) {
      if (it.where !== 'table') continue;
      ray.origin.copy(o); ray.direction.copy(d); ray.applyMatrix4(_m.copy(it.root.matrixWorld).invert());
      if (ray.intersectBox(it.S.box, spot)) { const t = spot.distanceTo(ray.origin); if (t < near) { near = t; best = it; } }
    }
    if (!best) return false;
    if (ctx.phys?.ray?.(o, d, near, {props: true})) return false;
    letFall(best, _d.copy(d).multiplyScalar(force / best.D.mass).add(UP));
    _e.copy(o).addScaledVector(d, near); ctx.fx?.sparks?.(_e, _c.copy(d).negate(), d); say('metal', _e);
    return true;
  }

  // ---------------------------------------------------------------- where the body is: hips and chest follow the head
  function stepBody(dt) {
    _a.setFromMatrixColumn(camera.matrixWorld, 0).setY(0);
    if (_a.lengthSq() < .01) return;
    _a.normalize();
    // the hips turn after the head, slowly, so looking down at the holster does not move it away
    if (!stepBody.on || right.angleTo(_a) > .9) { stepBody.on = true; right.lerp(_a, .5).normalize(); } else right.lerp(_a, ease(2.5, dt)).normalize();
    fwd.crossVectors(UP, right);
    for (const s of SIDES) {
      const g = holsters[s].g, k = s === 'right' ? 1 : -1;
      hipPoint(s, g.position); g.rotation.set(0, Math.atan2(-fwd.x, -fwd.z), 0);
      g.position.addScaledVector(right, k * .015);
    }
  }
  const hipPoint = (side, out) => out.copy(head).addScaledVector(right, side === 'right' ? .2 : -.2).addScaledVector(fwd, -.02).setY(head.y - .69);
  const chestPoint = out => out.copy(head).addScaledVector(fwd, .13).setY(head.y - .33);
  const atHip = p => p.y < head.y - .42 && Math.hypot(p.x - head.x, p.z - head.z) < .6;
  const hipSide = p => ((p.x - head.x) * right.x + (p.z - head.z) * right.z >= 0 ? 'right' : 'left');
  const atOwnHip = h => h.p.distanceTo(hipPoint(h.side, _d)) < .3;  // a weapon resting there takes fresh ammunition

  // ---------------------------------------------------------------- hands: what the buttons do
  function wants(it) { return it && !it.D.charge && (it.D.tube ? it.D.pump && it.st.mag < it.D.cap : !it.st.hasMag && it.st.inserting <= 0); }
  function takeAmmo(h, kind) {
    h.held = kind === 'shotgun' ? 'shell' : 'mag'; h.ammo = kind; ammoMesh(h, kind).visible = true;
    say('pouch', h.p); ctx.pulse?.(h.side, .5, 40);
  }
  function dropAmmoFrom(h, used) {
    const m = h.ammoOf[h.ammo]; m.visible = false;
    if (!used) { m.updateWorldMatrix(true, false); dropAmmo(h.ammo, m.matrixWorld, h.v); }
    h.held = null;
  }
  function reach(it, p) {  // distance from a hand to the weapon's body; the grip counts more than the barrel, they lie close together
    it.root.updateWorldMatrix(true, false);
    const a = _a.setFromMatrixPosition(it.root.matrixWorld), b = _b.copy(it.S.muzzle).applyMatrix4(it.root.matrixWorld).sub(a);
    const k = clamp(_c.copy(p).sub(a).dot(b) / b.lengthSq(), 0, .8);
    const grip = a.distanceTo(p); return Math.min(grip, a.addScaledVector(b, k).distanceTo(p) + .09);
  }
  const forePoint = (it, out) => { it.root.updateWorldMatrix(true, false); return out.copy(it.S.fore || it.S.muzzle).applyMatrix4(it.root.matrixWorld); };
  function tableWeapon(p, d) {  // the closest weapon lying about, within d
    let best = null;
    for (const it of items) if (it.where === 'table' || it.where === 'loose') { const r = reach(it, p); if (r < d) { d = r; best = it; } }
    return best;
  }
  function gripDown(h) {
    if (!h.held && !h.prop && holdTurret(h)) return;
    const o = H[other(h.side)];
    if (h.item) {  // attaching always leaves the hand empty: whatever was in the way goes back to the table
      const it = h.item, onTable = tableWeapon(h.p, .18);
      if (atHip(h.p)) {
        let side = hipSide(h.p); if (holsters[side].item && !holsters[other(side)].item) side = other(side);
        const inside = holsters[side].item; if (inside) toTableAny(inside);
        holster(it, side); learn('holster');
      } else if (onTable) { toTableAny(it); take(h, onTable); learn('table'); } else { letFall(it, h.v); learn('drop'); }
      return;
    }
    if (h.held || h.prop) return;
    if (o.item?.S.fore && !o.item.fore && forePoint(o.item, _d).distanceTo(h.p) < .16) return holdFore(h, o.item);
    const best = tableWeapon(h.p, .25);
    if (best) { if (best.where === 'table') learn('table'); return take(h, best); }
    if (atHip(h.p)) {
      const side = hipSide(h.p), gun = holsters[side].item;
      if (wants(o.item)) return takeAmmo(h, o.item.kind);
      if (gun) { take(h, gun); learn('second'); return; }
      if (o.item?.magPart) return takeAmmo(h, o.item.kind);
      return ctx.pulse?.(h.side, .15, 15);
    }
    if (L.crate && o.item?.magPart && _a.set(...L.crate).distanceTo(h.p) < .3) return takeAmmo(h, o.item.kind);
    if (h.p.distanceTo(chestPoint(_d)) < .24) return takeGrenade(h);
    const prop = nearProp(h);
    if (prop) { try { h.prop = ctx.phys.grab(prop, h.side) === false ? null : prop; } catch (e) { console.warn('grab', e); } if (h.prop) { learn('prop'); ctx.pulse?.(h.side, .4, 30); } return; }
    if (h.target) { if (h.target.where === 'table') learn('table'); learn('pull'); take(h, h.target); say('whoosh', h.p); }
  }
  const nearProp = h => { try { return ctx.phys?.nearProp?.(h.p, .13) || null; } catch { return null; } };
  function gripUp(h) {
    h.again = false;
    if (h.fore) letGoFore(h); if (h.turret) letGoTurret(h);
    if (h.held === 'grenade') throwGrenade(h); else if (h.held) dropAmmoFrom(h, false);
    if (h.prop) { try { ctx.phys.release(h.side, throwSpeed(h, _a)); } catch (e) { console.warn('release', e); } h.prop = null; }
  }
  function holdFore(h, it) {
    h.fore = it; it.fore = h;
    h.foreL.copy(h.p).applyMatrix4(_m.copy(it.root.matrixWorld).invert());
    it.full.attach(h.glove); h.glove.scale.set(h.sx, 1, 1);
    ctx.pulse?.(h.side, .4, 30); say('pickup', h.p); learn('two');
  }
  function letGoFore(h) {
    const it = h.fore; if (!it) return;
    h.fore = null; it.fore = null; h.recoil.attach(h.glove); h.glove.scale.set(h.sx, 1, 1);
    if (it.st.need) it.st.auto = .01;
  }
  function takeGrenade(h) {
    const n = grenades > 0 && freeNade(true);
    if (!n) return ctx.pulse?.(h.side, .15, 15);
    grenades--; h.held = 'grenade'; h.grenade = n; n.state = 'held'; n.pulled = false; n.o.visible = true; n.blink.visible = false;
    if (n.pin) n.pin.visible = true; if (n.lever) n.lever.visible = true;
    h.mount.add(n.o); n.o.position.set(h.sx * .035, .012, -.035); n.o.quaternion.identity();
    say('pouch', h.p); ctx.pulse?.(h.side, .5, 40); learn('grenade');
  }
  function pullPin(h) {
    const n = h.grenade; if (!n || n.pulled) return;
    n.pulled = true; if (n.pin) n.pin.visible = false;
    say('pinPull', h.p); ctx.pulse?.(h.side, .7, 40); learn('pin');
  }
  function throwSpeed(h, out) {  // the fastest moment of the last few frames: people let go late
    let best = 0; out.set(0, 0, 0);
    for (const v of h.hist) { const l = v.lengthSq(); if (l > best) { best = l; out.copy(v); } }
    return out.multiplyScalar(1.35).clampLength(0, 17);
  }
  function throwGrenade(h) {
    const n = h.grenade; h.held = null; h.grenade = null;
    if (!n) return;
    n.o.updateWorldMatrix(true, false); scene.attach(n.o); n.o.scale.setScalar(1);
    throwSpeed(h, _a);
    if (n.pulled) { n.state = 'live'; n.t = 2.5; n.beep = 0; if (n.lever) n.lever.visible = false; learn('throw'); say('whoosh', h.p); }
    else { grenades = Math.min(3, grenades + 1); n.state = 'dud'; n.t = 4; }  // the pin is still in: it only falls, and is not lost
    fly(n, _a, V(between(-8, 8), between(-4, 4), between(-8, 8)));
  }

  // ---------------------------------------------------------------- the minigun on its tripod: both hands turn it, any trigger fires, it gets hot
  const turrets = [], PIVOT = 1.08, dark = new THREE.MeshStandardMaterial({color: 0x2a2c2e, metalness: .75, roughness: .45});
  function makeTurret(m, i) {
    const base = new THREE.Group(), gun = new THREE.Group(), barrels = new THREE.Group(), muzzle = new THREE.Object3D(), eject = new THREE.Object3D();
    const M = {i, base, gun, muzzle, eject, root: gun, kind: 'minigun', D: MINI, hand: null, hold: {left: false, right: false}, grips: {left: V(-.11, 0, .36), right: V(.11, 0, .36)}, yaw: 0, pitch: 0, spin: 0, heat: 0, hot: false, cool: 0, puff: 0, on: false, noise: null, shots: 0};
    base.position.set(...m.p); base.rotation.y = degToRad(m.yaw || 0); base.name = 'minigun place ' + i;
    const stands = m.p[1] - floorAt(m.p[0], m.p[2]) > .5 && m.p[1] > .5;  // the place is already the top of a tripod built into the world
    M.high = stands ? 0 : has('minigun_pivot') ? ctx.assets('minigun_pivot').position.y : PIVOT; gun.position.y = M.high; gun.rotation.order = 'YXZ'; base.add(gun);
    if (has('minigun')) {
      const g = ctx.assets('minigun').clone(true); g.position.set(0, 0, 0); g.quaternion.identity(); gun.add(g); g.updateMatrixWorld(true);
      const at = n => g.getObjectByName('minigun_' + n), local = o => gun.worldToLocal(o.getWorldPosition(V())); gun.updateWorldMatrix(true, true);
      if (at('screen')) { const z = ctx.info?.screens?.minigun_screen || {w: .07, h: .038}; M.scr = makeScreen(z.w, z.h, 160, 88); M.scr.mesh.position.z = .0006; at('screen').add(M.scr.mesh); }
      M.barrels = at('barrels'); if (at('muzzle')) muzzle.position.copy(local(at('muzzle'))); if (at('eject')) eject.position.copy(local(at('eject')));
      for (const s of SIDES) { const o = at('handle' + s[0].toUpperCase()); if (o) M.grips[s].copy(local(o)); }
      if (has('minigun_mount') && !stands) { const t = ctx.assets('minigun_mount').clone(true); t.position.set(0, 0, 0); t.quaternion.identity(); base.add(t); M.yoke = t.getObjectByName('minigun_yoke'); }
    } else {  // stand-in until the model comes
      const tube = (r, l, x, y, z, up) => { const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 14), dark); if (!up) c.rotation.x = Math.PI / 2; c.position.set(x, y, z); return c; };
      for (let k = 0; k < 6; k++) barrels.add(tube(.011, .62, Math.cos(k * 1.0472) * .038, Math.sin(k * 1.0472) * .038, -.42));
      gun.add(barrels, tube(.062, .05, 0, 0, -.62), tube(.075, .3, 0, 0, 0), tube(.055, .16, 0, 0, .2), tube(.017, .13, -.11, 0, .36, true), tube(.017, .13, .11, 0, .36, true));
      const bar = tube(.012, .22, 0, .06, .36, true); bar.rotation.z = Math.PI / 2; gun.add(bar);
      if (!stands) base.add(tube(.035, PIVOT, 0, PIVOT / 2, 0, true)); for (let k = 0; k < 3; k++) { const l = tube(.022, .7, Math.sin(k * 2.094) * .22, .27, Math.cos(k * 2.094) * .22, true); l.rotation.set(-Math.cos(k * 2.094) * .75, 0, Math.sin(k * 2.094) * .75); base.add(l); }
      M.barrels = barrels; muzzle.position.set(0, 0, -.75); eject.position.set(.08, -.02, 0);
    }
    base.traverse(o => { if (o.isMesh) gloss(o.material); }); gun.add(muzzle, eject); own(base); turrets.push(M);
  }
  (L.mounts || []).forEach(makeTurret);
  const gripAt = (M, side, out) => { M.gun.updateWorldMatrix(true, false); return out.copy(M.grips[side]).applyMatrix4(M.gun.matrixWorld); };
  function holdTurret(h) {
    for (const M of turrets) {
      if (!M.on || M.hold[h.side] || gripAt(M, h.side, _a).distanceTo(h.p) > .2) continue;
      if (h.fore) letGoFore(h);
      if (h.item) { if (holsters[h.side].item) letFall(h.item); else holster(h.item, h.side); }
      h.turret = M; M.hold[h.side] = true; M.gun.attach(h.glove); h.glove.scale.set(h.sx, 1, 1);
      say('pickup', h.p); ctx.pulse?.(h.side, .5, 40); return true;
    }
    return false;
  }
  function letGoTurret(h) { const M = h.turret; if (!M) return; h.turret = null; M.hold[h.side] = false; h.recoil.attach(h.glove); h.glove.scale.set(h.sx, 1, 1); }
  function stepTurrets(dt) {
    for (const M of turrets) {
      const on = M.on && !!(M.hold.left || M.hold.right); let yaw = 0, pitch = 0, n = 0, trig = false;
      if (on) for (const h of [H.left, H.right]) if (h.turret === M) {
        M.base.updateWorldMatrix(true, false); _a.copy(h.p).applyMatrix4(_m.copy(M.base.matrixWorld).invert()); _a.y -= M.high; const g = M.grips[h.side];
        if (!h.live || gripAt(M, h.side, _b).distanceTo(h.p) > .5) { letGoTurret(h); continue; }
        yaw += Math.atan2(_a.x, _a.z) - Math.atan2(g.x, g.z); pitch += Math.atan2(g.y, g.z) - Math.atan2(_a.y, Math.hypot(_a.x, _a.z)); n++; trig ||= h.trig > .6;
      }
      if (n) { const k = ease(28, dt); M.yaw = lerp(M.yaw, clamp(yaw / n, -1.4, 1.4), k); M.pitch = lerp(M.pitch, clamp(pitch / n, -.44, .96), k); }
      const both = M.hold.left && M.hold.right, go = both && trig && !M.hot, was = M.spin;
      M.spin = clamp(M.spin + (go ? dt / .45 : -dt / 1.1), 0, 1);
      if (M.spin > 0 && !M.noise) { M.gun.getWorldPosition(_a); try { M.noise = sound?.minigunSpin?.(_a.clone()) || null; } catch { /* no sound */ } }
      if (M.spin !== was) try { M.noise?.set?.(M.spin); if (!M.spin) { M.noise?.stop?.(); M.noise = null; } } catch { M.noise = null; }
      if (M.barrels) M.barrels.rotation.z += M.spin * 34 * dt;
      if (both && trig && M.hot && (M.puff -= dt) <= 0) { M.puff = .4; say('dry', gripAt(M, mainSide, _a)); }
      const shooting = go && M.spin > .95; M.heat = clamp(M.heat + (shooting ? MINI.heat : -MINI.cool) * dt, 0, 1);
      if (M.heat >= 1 && !M.hot) { M.hot = true; M.muzzle.getWorldPosition(_a); say('steam', _a); }
      if (M.hot && M.heat < .3) M.hot = false;
      if ((M.hot || M.heat > .7) && (M.vent = (M.vent || 0) - dt) <= 0) { M.vent = .12; ctx.fx?.smoke?.(M.muzzle.getWorldPosition(_a), .12, 1, .1); }
      if (M.scr) drawHeat(M);
      if (M.yoke) M.yoke.rotation.y = M.yaw;
      M.gun.rotation.set(M.pitch, M.yaw, 0); M.gun.position.set(shooting ? between(-.002, .002) : 0, M.high + (shooting ? between(-.002, .002) : 0), shooting ? between(0, .008) : 0);
      M.cool = Math.max(-1 / MINI.rate, M.cool - dt); if (!shooting || M.cool > 0) continue;
      M.cool += 1 / MINI.rate; M.gun.updateWorldMatrix(true, true);
      from.setFromMatrixPosition(M.muzzle.matrixWorld); dir.set(0, 0, -1).transformDirection(M.gun.matrixWorld); across.crossVectors(dir, UP).normalize(); above.crossVectors(across, dir);
      const r = MINI.spread * Math.sqrt(Math.random()), a = Math.random() * 6.283; pellet.copy(dir).addScaledVector(across, Math.cos(a) * r).addScaledVector(above, Math.sin(a) * r).normalize();
      const hit = ctx.fire?.({from, dir: pellet, dmg: MINI.dmg, force: MINI.force, team: 'player', range: MINI.range, weapon: 'minigun'});
      M.shots++; shots++; lastShot.n++; lastShot.side = mainSide; lastShot.kind = hit?.kind || ''; from.toArray(lastShot.from); pellet.toArray(lastShot.dir); hit?.point.toArray(lastShot.point);
      if (hit && M.shots % 2 === 0) ctx.fx?.tracer?.(_a.copy(from).addScaledVector(pellet, .3), hit.point, 'player');
      ctx.fx?.muzzle?.(from, dir, 'minigun'); say('shotOf', 'minigun', from, true); ejectCasing(M); learn('mini');
      for (const s of SIDES) ctx.pulse?.(s, .5, 30);
    }
  }
  function drawHeat(M) {
    const S = M.scr, k = Math.round(M.heat * 20), key = k + (M.hot ? 100 : 0); if (S.key === key) return; S.key = key;
    const g = S.g, w = S.w, h = S.h; g.fillStyle = '#020403'; g.fillRect(0, 0, w, h); g.direction = 'rtl';
    text(g, M.hot ? 'חם מדי' : 'מוכן', w / 2, h * .34, 36, M.hot ? '#ff4a30' : '#7dff9a', 800);
    for (let i = 0; i < 10; i++) { g.fillStyle = i < k / 2 ? (i > 6 ? '#ff4a30' : '#ffb347') : '#16201a'; g.fillRect(10 + i * 14, h * .66, 11, 18); }
    S.t.needsUpdate = true;
  }
  function stockTurrets() { for (const M of turrets) { M.on = allowed('minigun'); M.base.visible = M.on; M.heat = 0; M.hot = false; } }

  // ---------------------------------------------------------------- each frame: where the hands are
  const button = (h, i) => hands[h.side]?.source?.gamepad?.buttons?.[i]?.value || 0;
  function stepHand(h, dt) {
    const c = hands[h.side];
    h.live = !!c?.source && !isFlat;
    if (!h.live) return;
    c.grip.updateWorldMatrix(true, false);
    h.p.setFromMatrixPosition(c.grip.matrixWorld);
    if (!h.seen) { h.last.copy(h.p); h.seen = true; }
    _a.copy(h.p).sub(h.last).divideScalar(Math.max(dt, .004)); h.last.copy(h.p);
    if (_a.lengthSq() > 200) _a.set(0, 0, 0);  // a snap turn or lost tracking, not a throw
    h.v.lerp(_a, .6); h.hist[h.hi = (h.hi + 1) % h.hist.length].copy(h.v);
    if (!h.fore) aimMount(h, c);
    h.trig = button(h, 0); h.squeeze = lerp(h.squeeze, button(h, 1), ease(14, dt));
    try { ctx.phys?.kinematic?.('hand_' + h.side, h.p, .045); } catch { /* physics is not ready */ }
  }
  const tweak = new THREE.Quaternion();
  function aimMount(h, c) {  // the grip holds it, the aim ray points it; a second hand at the front points it along both hands
    tweak.setFromAxisAngle(XAXIS, degToRad(settings.angle || 0));
    _q.copy(c.ray.quaternion).multiply(tweak);
    const it = h.item, o = it?.fore, oc = o && hands[o.side];
    if (oc) {
      _a.copy(o.foreL).applyQuaternion(_q); _b.copy(oc.grip.position).sub(c.grip.position);
      const d = _b.length(), d0 = o.foreL.length();
      if (d < .06 || d > d0 + .2 || _a.angleTo(_b) > 1.1) letGoFore(o);
      else {
        if (!it.st.need || d > d0) o.foreL.multiplyScalar(lerp(1, d / d0, it.st.need ? 1 : .2));  // the hand may slide along the handguard
        _q.premultiply(_q2.setFromUnitVectors(_a.normalize(), _b.divideScalar(d)));
      }
    }
    h.mount.quaternion.copy(c.grip.quaternion).invert().multiply(_q);
  }
  function stepInput(h, dt) {
    if (!h.live) { h.was.trig = h.was.grip = false; return; }
    const o = H[other(h.side)], w = h.was, trig = h.trig > .6, grip = button(h, 1) > .6, low = button(h, 4) > .6, up = button(h, 5) > .6;
    if (grip && !w.grip) gripDown(h);
    if (!grip && w.grip) gripUp(h);
    const it = h.item;
    if (it) {
      it.st.trig = h.trig;
      if (trig && (!w.trig || it.D.auto)) shoot(it, !w.trig);
      if (low && !w.low && ejectMag(it)) learn(h.side === 'right' ? 'ejectR' : 'ejectL');
      // full hands: the weapon held at its own hip takes what it needs
      const s = it.st, room = it.D.charge ? false : it.D.tube ? s.mag < it.D.cap : !s.hasMag && s.ejecting <= 0 && s.inserting <= 0;
      if (room && !trig && o.held !== 'mag' && o.held !== 'shell' && atOwnHip(h)) {
        s.dwell += dt;
        if (s.dwell > (it.D.feed || (s.fed ? .24 : .33))) { s.dwell = 0; s.fed = true; if (it.D.tube) loadOne(it); else insertMag(it); learn(it.kind === 'launcher' ? 'drum' : it.D.tube && !it.D.pump ? 'cell' : 'hip'); }
      } else { s.dwell = 0; s.fed = false; }
    } else if (h.held === 'grenade' && trig && !w.trig) pullPin(h);
    if (h.held === 'mag' || h.held === 'shell') {
      const t = o.item;
      if (t && t.kind === h.ammo && (h.held === 'shell' ? t.st.mag < t.D.cap : !t.st.hasMag && t.st.inserting <= 0 && t.st.ejecting <= 0) && gap(h, t) < .11) {
        dropAmmoFrom(h, true); ctx.pulse?.(h.side, .6, 40);
        if (t.D.tube) { loadOne(t); learn('shell'); h.again = true; } else insertMag(t);
      }
    } else if (h.again && grip && !h.held && h.p.distanceTo(hipPoint(hipSide(h.p), _d)) < .26 && wants(o.item)) takeAmmo(h, o.item.kind);  // shell after shell without opening the hand
    if (h.side === mainSide) stepPointer(h, up, dt);
    w.trig = trig; w.grip = grip; w.low = low; w.up = up;
  }
  const magTop = (h, out) => { const m = h.ammoOf[h.ammo], b = h.ammo === 'shotgun' ? null : shared[h.ammo].magBox; m.updateWorldMatrix(true, false); return out.set(0, b && h.ammo !== 'pistol' ? b.max.y : 0, b && h.ammo !== 'pistol' ? (b.min.z + b.max.z) / 2 : 0).applyMatrix4(m.matrixWorld); };
  const wellPoint = (it, out) => { it.root.updateWorldMatrix(true, false); return it.S.well ? out.copy(it.S.well).applyMatrix4(it.root.matrixWorld) : out.setFromMatrixPosition(it.root.matrixWorld); };
  const gap = (h, it) => magTop(h, _a).distanceTo(wellPoint(it, _b));

  function stepTargets() {  // the weapon an empty hand points at from afar
    for (const h of [H.left, H.right]) {
      const was = h.target; h.target = null;
      if (!h.live || h.item || h.held || h.fore || h.prop || h.turret) continue;
      _d.set(0, 0, -1).applyQuaternion(hands[h.side].ray.getWorldQuaternion(_q));
      let best = .97;
      for (const it of items) {
        if (it.where !== 'table' && it.where !== 'loose') continue;
        _a.copy(it.S.center).applyMatrix4(it.root.matrixWorld).sub(h.p); const d = _a.length();
        if (d > 4 || d < .2) continue;
        const k = _a.dot(_d) / d + (it === was ? .006 : 0);
        if (k > best) { best = k; h.target = it; }
      }
      if (h.target) { h.target.lit = .05; if (h.target !== was) ctx.pulse?.(h.side, .15, 12); }
    }
  }

  // ---------------------------------------------------------------- lines of light: the army pointer and the pull line, all dots in one draw call
  const DOTS = 72, dots = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), glowMat(0xffffff, .85), DOTS), HID = new THREE.Matrix4().makeScale(0, 0, 0);
  dots.material.blending = THREE.NormalBlending; dots.frustumCulled = false; dots.renderOrder = 6; dots.instanceMatrix.setUsage(THREE.DynamicDrawUsage); own(dots);
  const BLUE = new THREE.Color(0x3fc4ff), RED = new THREE.Color(0xff4a30), AMBER = new THREE.Color(0xffb347), MARK = new THREE.Color(0x52ff70);
  for (let i = 0; i < DOTS; i++) { dots.setMatrixAt(i, HID); dots.setColorAt(i, BLUE); }
  let dotN = 0, dotWas = 0;
  function dot(p, size, color) { if (dotN >= DOTS) return; _m.makeScale(size, size, size).setPosition(p); dots.setMatrixAt(dotN, _m); dots.setColorAt(dotN++, color); }
  const marker = new THREE.Group(); marker.visible = false; own(marker);  // the puck itself; the hologram over it belongs to fx
  const holo = p => { try { ctx.fx?.marker?.(p, 0x3fc4ff); } catch (e) { console.warn('marker', e); } };
  try { const b = ctx.assets('beacon').clone(true); b.position.set(0, 0, 0); marker.add(b); } catch { /* the hologram alone is enough */ }
  const order = {on: false, ok: false, p: V(), t: 0, given: 0};
  function floorAt(x, z) { return L.ground && ctx.groundY ? ctx.groundY(x, z) : FLOOR; }
  function free(x, z) {  // the nearest spot a robot can stand on, or null
    if (!L.ground && (x < -9.4 || x > 9.4 || z < -15 || z > -1.7)) return null;
    const N = L.nav;
    if (!N?.free) return _e.set(x, floorAt(x, z), z);
    const cx = Math.floor((x - N.x0) / N.cell), cz = Math.floor((z - N.z0) / N.cell);
    for (let r = 0; r * N.cell < 1.3; r++) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
      const a = cx + i, b = cz + j;
      if (a >= 0 && b >= 0 && a < N.w && b < N.h && N.free[b * N.w + a] === '1') { const X = r ? N.x0 + (a + .5) * N.cell : x, Z = r ? N.z0 + (b + .5) * N.cell : z; return _e.set(X, floorAt(X, Z), Z); }
    }
    return null;
  }
  function stepPointer(h, up, dt) {
    if (up) {
      order.on = true;
      hands[h.side].ray.getWorldQuaternion(_q); _d.set(0, 0, -11.5).applyQuaternion(_q); _c.copy(h.p).addScaledVector(_d, .01);
      let land = false; const step = .05;
      for (let i = 0; i < 44 && !land; i++) {
        const y0 = _c.y; _d.y -= GRAV * step; _a.copy(_c); _c.addScaledVector(_d, step);
        const f = floorAt(_c.x, _c.z); if (_c.y <= f) { _c.lerpVectors(_a, _c, clamp((y0 - f) / Math.max(1e-6, y0 - _c.y), 0, 1)); land = true; }
        if (i) dot(_c, .011 + .005 * Math.sin(time * 12 - i * .7), order.ok ? BLUE : RED);
      }
      const p = land && free(_c.x, _c.z);
      order.ok = !!p; if (p) order.p.copy(p);
      marker.visible = order.ok; marker.position.copy(order.p); order.t = 1e9; holo(order.ok ? order.p : null);
      if (order.ok && !order.was) ctx.pulse?.(h.side, .2, 15);
      order.was = order.ok;
    } else if (order.on) {
      order.on = false; order.was = false;
      if (order.ok) { try { ctx.army?.order?.(order.p); } catch (e) { console.warn('order', e); } order.given++; order.t = 7; say('order'); ctx.pulse?.(h.side, .7, 60); learn('orderR'); learn('orderL'); } else { marker.visible = false; holo(null); }
      order.ok = false;
    }
  }
  function stepLights(dt) {
    for (const h of [H.left, H.right]) if (h.target) {
      _a.copy(h.target.S.center).applyMatrix4(h.target.root.matrixWorld);
      for (let i = 1; i < 14; i++) { const k = (i + time * 6 % 1) / 14; _b.lerpVectors(h.p, _a, k); _b.y += Math.sin(k * Math.PI) * .06; dot(_b, .0022 + .0016 * k, AMBER); }
    }
    if (dotN || dotWas) { for (let i = dotN; i < dotWas; i++) dots.setMatrixAt(i, HID); dots.instanceMatrix.needsUpdate = true; if (dots.instanceColor) dots.instanceColor.needsUpdate = true; }
    dotWas = dotN; dotN = 0;
    if (strikeT > 0 && (strikeT -= dt) <= 0 && !marker.visible) holo(null);
    if (marker.visible) {
      order.t -= dt;
      if (order.t <= 0) { marker.visible = false; holo(null); }
    }
  }

  // ---------------------------------------------------------------- fingers and gloves
  function stepGlove(h, dt) {
    const it = h.item, f = h.fore, k = ease(24, dt);
    let pose = h.squeeze > .5 ? 'fist' : h.target ? 'point' : 'open', hold = HOLD.empty;
    if (f) { hold = foreHold(f.S, f.D); pose = hold.pose; } else if (it) { pose = it.S.pose || 'pistol'; hold = HOLD[it.kind] || HOLD.pistol; } else if (h.held) pose = h.held === 'mag' ? 'mag' : h.held === 'shell' ? 'shell' : 'ball'; else if (h.prop) pose = 'ball';
    if (h.turret) { hold = HOLD.pistol; pose = 'pistol'; }
    mirrorP(h, hold.p, _a); mirrorQ(h, hold.q, _q); if (h.turret) _a.add(h.turret.grips[h.side]);
    if (f) _a.z += f.st.pump;
    h.glove.position.lerp(_a, k); h.glove.quaternion.slerp(_q, k);
    const P = POSES[pose];
    for (const n of FINGERS) for (let s = 0; s < 3; s++) {
      let v = P[n][s];
      if (n === 'i' && it && !f) v += h.trig * (s === 0 ? .25 : .35);
      if (pose === 'open') v = lerp(v, POSES.fist[n][s], n === 'i' ? Math.max(h.trig * .8, h.squeeze) : h.squeeze);
      const j = h.J[n][s]; h.now[n][s] = lerp(h.now[n][s], v, k);
      j.b.quaternion.copy(j.q0).multiply(_q.setFromAxisAngle(j.axis, h.now[n][s]));
    }
    const s = it?.st;
    h.recoil.position.set(0, s ? s.kick * .2 : 0, s ? s.kick : 0); h.recoil.rotation.set(s ? s.rot : 0, s ? s.yaw : 0, 0);
    // a barrel does not go into a wall or a crate: the weapon stops at the surface
    let back = 0;
    if (it && h.live) {
      it.muzzle.updateWorldMatrix(true, false); _c.setFromMatrixPosition(it.muzzle.matrixWorld);
      _c.addScaledVector(_d.set(0, 0, 1).applyQuaternion(h.mount.getWorldQuaternion(_q)), -(h.push || 0));  // where it would be without last frame's push
      const len = _a.copy(_c).sub(h.p).length(), hit = len > .05 && ctx.phys?.ray?.(h.p, _a.divideScalar(len), len + .02);
      if (hit) back = Math.min(.6, len + .02 - hit.t);
    }
    if (back > .03 && !(h.push > .015)) ctx.pulse?.(h.side, .35, 30);
    h.push = lerp(h.push || 0, back, .6); h.recoil.position.z += h.push;
  }

  // ---------------------------------------------------------------- screens
  function drawAmmo(it) {
    const wait = it.D.charge && it.st.mag < 1 ? Math.ceil(it.D.charge - it.st.charge) : 0, locked = it.D.rocket && it.st.lock >= 1, n = wait || total(it), S = it.scr, key = (it.st.hasMag ? n : -1 - n) * 8 + (it.st.need ? 1 : 0) + (locked ? 2 : 0) + (wait ? 4 : 0);
    if (key === S.key) return;
    S.key = key;
    const g = S.g, w = S.w, h = S.h, low = locked || !!wait || n <= it.D.cap * .25;
    g.fillStyle = '#020403'; g.fillRect(0, 0, w, h); g.direction = 'ltr';
    text(g, locked ? 'LOCK' : it.st.hasMag ? String(n).padStart(2, '0') : '--', w / 2, h * .47, Math.min(50, h * .8), low ? '#ff4a30' : '#7dff9a', 800, 'ui-monospace, Consolas, monospace');
    g.fillStyle = low ? '#ff4a30' : '#2f8f4c'; g.fillRect(8, h - 7, (w - 16) * clamp(wait ? it.st.charge / it.D.charge : n / it.D.cap, 0, 1), 3);
    S.t.needsUpdate = true;
  }
  function drawWrist() {
    const s = wrist, waves = G.waves || 8, playing = G.state === 'play' || G.state === 'break', key = `${G.shield}|${playing}|${G.wave}|${G.scrap}|${grenades}`;
    if (s.key === key) return;
    s.key = key;
    const g = s.g, w = s.w;
    g.fillStyle = '#04070a'; g.fillRect(0, 0, w, s.h); g.direction = 'rtl';
    text(g, 'מגן', w / 2, 22, 24, '#7fa8c8', 600);
    for (let i = 0; i < 3; i++) { g.fillStyle = i < G.shield ? '#59d6ff' : '#14202a'; g.fillRect(18 + i * 44, 40, 36, 36); }
    text(g, playing ? `גל ${G.wave + 1}/${waves}` : 'מוכן', w / 2, 102, 32, '#e7f4ff');
    text(g, 'רימונים', w / 2 + 34, 140, 20, '#7fa8c8', 600);
    for (let i = 0; i < 3; i++) { g.fillStyle = i < grenades ? '#9ae06a' : '#1a2418'; g.beginPath(); g.arc(20 + i * 20, 140, 7, 0, 7); g.fill(); }
    text(g, 'חלקים', w / 2 + 34, 180, 20, '#7fa8c8', 600);
    text(g, String(G.scrap || 0), 38, 180, 30, '#ffb347', 800);
    s.t.needsUpdate = true;
  }

  // ---------------------------------------------------------------- the coach: one short line beside the hand that has to act, gone once you know it
  const coach = makeScreen(.23, .062, 768, 208);
  coach.mesh.material.transparent = true; coach.mesh.material.depthWrite = false; coach.mesh.renderOrder = 8; coach.mesh.visible = false; own(coach.mesh);
  const wellGlow = new THREE.Sprite(new THREE.SpriteMaterial({map: soft, color: 0x5dffa0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false}));
  wellGlow.visible = false; wellGlow.renderOrder = 7; own(wellGlow);
  const KEY = 'steelhold2.learned';
  let known = {};
  try { const k = JSON.parse(localStorage.getItem(KEY) || '{}'); if (k && typeof k === 'object') for (const n in HINTS) if (Number.isFinite(k[n])) known[n] = clamp(k[n], 0, 9); } catch { /* private mode or a broken save */ }
  function learn(n) { if ((known[n] || 0) >= 9) return; known[n] = (known[n] || 0) + 1; if (known[n] < 4) try { localStorage.setItem(KEY, JSON.stringify(known)); } catch { /* private mode */ } }
  const hint = {step: '', side: 'right', t: 0, rest: {}};
  function pickHint() {  // sets hint.want and hint.at
    const m = H[mainSide], o = H[other(mainSide)], R = settings.hand === 'right', fresh = n => !known[n] && !(hint.rest[n] > time);
    const set = (step, h) => { hint.want = step; hint.at = h; return true; };
    // what stops you from shooting comes first
    for (const h of [m, o]) {
      const it = h.item, f = H[other(h.side)];
      if (h.held === 'grenade') return set(h.grenade?.pulled ? 'throw' : 'pin', h);
      if (!it || !h.live) continue;
      const s = it.st;
      if (it.magPart) {
        if (!s.hasMag && s.inserting <= 0) return f.item ? set('hip', h) : f.held === 'mag' ? set('insert', h) : set('grab', f);
        if (!total(it)) return set(h.side === 'right' ? 'ejectR' : 'ejectL', h);
      } else if (it.D.pump) {
        if (s.need && it.fore) return set('pump', it.fore);
        if (!s.chamber && s.mag === 0 && !s.need) return f.item ? set('hip', h) : set('shell', f);
      } else if (it.D.charge) { if (s.mag > 0 && fresh('strike')) return set('strike', h); }
      else if (s.mag === 0) return set(it.kind === 'launcher' ? 'drum' : 'cell', h);
      else if (it.D.rocket && fresh('lock')) return set('lock', h); else if (it.D.scope && fresh('rail')) return set('rail', h);
    }
    for (const M of turrets) for (const h of [m, o]) if (h.turret === M) { if (M.hot) return set('hot', h); if (fresh('mini')) return set('mini', h); }
    if (G.state === 'title' && !known.shoot) return set('shoot', m);
    // the rest only while nobody shoots at you, each until it was done once
    const calm = G.state !== 'play', free = h => h.live && !h.item && !h.held && !h.fore && !h.prop && !h.turret;
    for (const h of [m, o]) if (free(h) && h.target && fresh('pull')) return set('pull', h);
    if (free(o) && m.item?.S.fore && !m.item.fore && fresh('two')) return set('two', o);
    if (calm) {
      if (free(o) && holsters[o.side].item && fresh('second')) return set('second', o);
      if (o.live && o.item && !holsters[o.side].item && fresh('holster')) return set('holster', o);
      const e = free(o) ? o : free(m) ? m : null;
      if (e && fresh('table') && items.some(i => i.where === 'table')) return set('table', e);
      if (o.live && o.item && known.holster && fresh('drop')) return set('drop', o);
      if (e && fresh('prop') && ctx.phys && (hint.scan = (hint.scan || 0) + 1) % 12 === 0) hint.near = !!nearProp(e);
      if (e && fresh('prop') && hint.near) return set('prop', e);
    }
    for (const M of turrets) if (M.on) for (const h of [o, m]) if (h.live && !h.turret && M.base.position.distanceTo(_a.copy(h.p).setY(M.base.position.y)) < 1 && fresh('mini')) return set('mini', h);
    const g = free(o) ? o : free(m) ? m : null;
    if (g && grenades > 0 && G.wave >= 1 && fresh('grenade')) return set('grenade', g);
    if (m.live && calm && fresh(R ? 'orderR' : 'orderL') && hasAllies()) return set(R ? 'orderR' : 'orderL', m);
    if (G.state === 'title') return set('shoot', m);
    return set('', m);
  }
  function hasAllies() { const u = ctx.army?.units; if (!u) return false; for (const x of u) if (x.alive && x.team === 'ally') return true; return false; }
  function stepCoach(dt) {
    pickHint();
    const step = hint.want, basic = BASIC.has(step);
    if (step !== hint.step) { hint.step = step; hint.t = 0; hint.side = hint.at.side; }
    hint.t += dt;
    if (step && !basic && hint.t > 9) { hint.rest[step] = time + 25; hint.step = ''; }  // not now, then: ask again later
    const wait = !basic ? 1.2 : step === 'shoot' ? .15 : (known[step] || 0) < 2 ? .15 : 3, show = !!hint.step && hint.at.live && hint.t > wait;
    coach.mesh.visible = show;
    const loader = hint.at.live && (step === 'insert' ? hint.at.item : step === 'shell' && hint.at.held === 'shell' ? H[other(hint.at.side)].item : null);
    wellGlow.visible = !!loader;
    if (loader) { wellPoint(loader, wellGlow.position); wellGlow.scale.setScalar(.07 + .02 * Math.sin(time * 9)); }
    if (!show) return;
    if (coach.key !== step) {
      coach.key = step;
      const g = coach.g, w = coach.w, h = coach.h;
      g.clearRect(0, 0, w, h);
      g.fillStyle = 'rgba(8,11,14,.86)'; g.beginPath(); g.roundRect(4, 4, w - 8, h - 8, 34); g.fill();
      g.strokeStyle = '#ffb347'; g.lineWidth = 5; g.stroke(); g.direction = 'rtl';
      text(g, HINTS[step][0], w / 2, 66, 58, '#ffffff'); text(g, HINTS[step][1], w / 2, 144, 58, '#ffc266');
      coach.t.needsUpdate = true;
    }
    // beside the hand, on the side of the body's middle, never in front of the sights
    const low = step === 'grab' || step === 'second' || step === 'shell' || step === 'hip' || step === 'drum' || step === 'cell' || step === 'holster';
    _a.copy(hint.at.p); _b.copy(_a).sub(head).setY(0).normalize(); _c.crossVectors(_b, UP);
    _a.addScaledVector(_c, hint.at.side === 'right' ? -.19 : .19); _a.y = Math.max(_a.y + (low ? .13 : -.08), head.y - .46);
    if (hint.t < wait + dt * 2) coach.mesh.position.copy(_a); else coach.mesh.position.lerp(_a, 1 - Math.pow(.00005, dt));
    coach.mesh.lookAt(head);
  }

  // ---------------------------------------------------------------- the whole kit: start, new game, switching hands
  makeItem('pistol', 'hip'); makeItem('pistol', 'hip');  // always the first two
  [...ORDER, 'smg'].forEach((kind, i) => { try { makeItem(kind, i); } catch (e) { console.warn('no weapon ' + kind, e); } });
  stockTable(); for (const it of items) if (it.id > 1) toTable(it);
  holster(items[1], other(mainSide)); live(items[1], false);
  take(H[mainSide], items[0]);
  for (const it of items) if (it.restP) { it.easeT = .0001; it.root.scale.setScalar(1); }

  stockTurrets();

  function attach() {
    if (mainSide !== settings.hand) {  // the other hand leads now: everything changes sides
      mainSide = settings.hand;
      for (const h of [H.left, H.right]) emptyHand(h, false);
      const [a, b, c, d] = [H.left.item, H.right.item, holsters.left.item, holsters.right.item];
      for (const it of [a, b, c, d]) if (it) { leave(it); it.where = 'swap'; }
      if (a) take(H.right, a); if (b) take(H.left, b); if (c) holster(c, 'right'); if (d) holster(d, 'left');
    }
    if (isFlat) return flat(true);
    for (const h of [H.left, H.right]) {
      const c = hands[h.side];
      if (c?.grip) { c.grip.add(h.mount); h.mount.position.set(0, 0, 0); } else h.mount.removeFromParent();
      h.glove.visible = true; h.seen = false;
    }
  }
  function emptyHand(h, all = true) {
    if (h.fore) letGoFore(h); if (h.turret) letGoTurret(h);
    if (h.held === 'mag' || h.held === 'shell') dropAmmoFrom(h, true);
    if (h.held === 'grenade') { grenades = Math.min(3, grenades + 1); endNade(h.grenade); }
    if (h.prop) { try { ctx.phys?.release?.(h.side, ZEROV); } catch { /* reset already let go */ } h.prop = null; }
    h.held = null; h.grenade = null; h.again = false;
    if (all && h.item) letFall(h.item);
  }
  function stockTable() {  // there are more weapons than places on the table: the panel button shows the next ones
    const open = items.filter(it => it.id > 1 && allowed(it.kind)).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
    for (const it of items) if (it.id > 1) it.home = -1;
    for (let i = 0; i < Math.min(TABLE.length, open.length); i++) open[(page * TABLE.length + i) % open.length].home = i;
    for (const it of items) if (it.id > 1 && it.where === 'table') { leave(it); it.where = ''; }
  }
  function more() {
    page++; stockTable();
    for (const it of items) if (it.id > 1 && (it.where === '' || it.where === 'away') && allowed(it.kind)) toTable(it);
  }
  function reset() {  // a new game: what you hold and carry stays, everything is full again
    for (const h of [H.left, H.right]) emptyHand(h, false);
    for (const n of nades) endNade(n);
    for (const r of rockets) endRocket(r);
    stockTurrets();
    for (const k in loose) for (const d of loose[k].list) { drop(d.body); d.body = null; d.t = 0; d.o.visible = false; }
    for (const k in casings) for (const c of casings[k].list) if (c.t > 0) c.t = 0;
    grenades = 3;
    for (const it of items) { const {trig, cool, kick, kickV, rot, rotV} = it.st; refill(it); Object.assign(it.st, {trig, cool, kick, kickV, rot, rotV}); }  // the shot that hit the start plate still kicks
    stockTable();
    for (const it of items) if (!allowed(it.kind)) putAway(it); else if (it.where === 'away') it.where = '';
    for (const it of items) if (it.where === 'loose' || it.where === '' || it.where === 'swap') { drop(it.body); it.body = null; goHome(it); if (it.where === 'loose') it.looseT = 1; }
    for (const it of items) live(it, it.where === 'hand');
    if (!H.left.item && !H.right.item) { const it = items.find(i => i.kind === 'pistol' && i.where !== 'holster') || items[0]; take(H[mainSide], it); live(it, true); }
    order.on = false; order.t = strikeT = 0; marker.visible = false; holo(null);
  }
  const newWave = () => { grenades = 3; for (const h of [H.left, H.right]) if (h.held === 'grenade') grenades = 2; };

  // without a headset: the main weapon hangs on the camera
  const flatState = {down: false, was: false};
  function flat(on) {
    if (gone) return;  // the headset left while a place was being swapped
    setVisible(true); isFlat = !!on; flatState.down = flatState.was = false;
    const m = H[mainSide], o = H[other(mainSide)];
    if (!isFlat) { attach(); return; }
    for (const h of [m, o]) { emptyHand(h, false); h.live = false; h.glove.visible = false; h.target = null; }
    camera.add(m.mount); m.mount.position.set(.16, -.2, -.42); m.mount.quaternion.identity(); o.mount.removeFromParent();
    if (!m.item) take(m, items.find(i => i.where !== 'hand' && i.kind === 'pistol') || items.find(i => i.where !== 'hand'));
    coach.mesh.visible = wellGlow.visible = marker.visible = false; order.on = false;
  }
  function flatReload() {
    const it = H[mainSide].item; if (!it || it.st.reload > 0 || it.st.inserting > 0) return;
    if (it.D.tube ? it.st.mag < it.D.cap : ejectMag(it) || !it.st.hasMag) it.st.reload = .3;
  }
  let hid = [];
  function setVisible(v) {  // behind the headset's own menu: no hands and nothing that hangs on them; afterwards exactly what was there before
    v = !!v; if (v === visible) return; visible = v;
    if (v) { for (const o of hid) o.visible = true; hid = []; return; }
    stepBeams(1e9);
    hid = [H.left.mount, H.right.mount, H.left.turret && H.left.glove, H.right.turret && H.right.glove, holsters.left.g, holsters.right.g, coach.mesh, wellGlow, dots, ring, marks.left, marks.right].filter(o => o && o.visible);
    for (const o of hid) o.visible = false;
  }

  function step(dt) {
    if (gone || !(dt > 0)) return; dt = Math.min(dt, .05);
    time += dt;
    stepBody(dt); stepGloss();
    if (isFlat) {
      const h = H[mainSide], it = h.item;
      camera.updateWorldMatrix(true, false); h.mount.updateWorldMatrix(true, false); h.p.setFromMatrixPosition(h.mount.matrixWorld);
      if (it) { it.st.trig = flatState.down ? 1 : 0; if (flatState.down && (!flatState.was || it.D.auto)) shoot(it, !flatState.was); }
      flatState.was = flatState.down;
    } else {
      // the front hand first, so that this frame's aim uses this frame's hands
      const l = H.left, r = H.right;
      if (l.fore) { stepHand(l, dt); stepHand(r, dt); } else { stepHand(r, dt); stepHand(l, dt); }
      for (const h of [l, r]) if (h.item?.fore && !(h.live && h.item.fore.live)) letGoFore(h.item.fore);
      stepTargets(); stepTurrets(dt);
      stepInput(H[mainSide], dt); stepInput(H[other(mainSide)], dt);
    }
    stepItems(dt); stepCasings(dt); stepLoose(dt); stepNades(dt); stepRockets(dt); stepBeams(dt);
    ring.visible = false; for (const h of [H.left, H.right]) if (h.live || isFlat) stepSpecial(h, dt);
    for (const h of [H.left, H.right]) { marks[h.side].visible = false; if (visible && (isFlat ? h === H[mainSide] : h.live)) stepAim(h); }
    for (const h of [H.left, H.right]) if (h.live || h.item) stepGlove(h, dt);
    if (!isFlat && visible) stepCoach(dt);
    stepLights(dt); drawWrist(); stepScope();
  }

  // ---------------------------------------------------------------- for the automatic player and for debugging
  const local = p => rig.worldToLocal(p).toArray();
  const sideOf = s => H[s || mainSide];
  function give(kind, side) {
    const h = sideOf(side); if (h.item?.kind === kind) return true;
    const it = items.find(i => i.kind === kind && i.where !== 'hand') || items.find(i => i.kind === kind); if (!it) return false;
    emptyHand(h, false); if (h.item) goHomeNow(h.item);
    take(h, it); it.easeFor = it.easeT = .0001;
    return true;
  }
  const goHomeNow = it => { goHome(it); if (it.where === 'hand') { leave(it); it.where = ''; toTableAny(it); } };
  const toTableAny = it => { if (it.home === 'hip') putAway(it); else toTable(it); };  // a hip pistol has no place there: the table has its own
  const test = {
    turrets: () => turrets.map(M => ({on: M.on, yaw: M.yaw, pitch: M.pitch, spin: M.spin, heat: M.heat, hot: M.hot, hold: {...M.hold}, shots: M.shots, grips: {left: local(gripAt(M, 'left', V())), right: local(gripAt(M, 'right', V()))}})),
    aimTurret(i, p) {  // where both hands must be so that minigun i points at p
      const M = turrets[i], c = M.gun.getWorldPosition(V()), d = V(...p).sub(c), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.atan2(d.y, Math.hypot(d.x, d.z)), Math.atan2(-d.x, -d.z), 0, 'YXZ'));
      return Object.fromEntries(SIDES.map(s => [s, local(M.grips[s].clone().applyQuaternion(q).add(c))]));
    },
    rockets: () => rockets.filter(r => r.t > 0).map(r => ({p: r.o.position.toArray(), speed: r.speed, homing: !!r.unit})),
    give, learn, kinds: () => Object.keys(KINDS),
    forget() { known = {}; hint.rest = {}; try { localStorage.removeItem(KEY); } catch { /* private mode */ } },
    know() { for (const n in HINTS) known[n] = 9; },
    // yaw and pitch (degrees, inside the rig) for that hand so that its shot goes through p (world); fore: where the other hand holds the front then
    aim(p, side) {
      const h = sideOf(side), it = h.item, c = hands[h.side]; if (!it || !c) return null;
      const S = it.S, hp = c.grip.getWorldPosition(V()), t = V(...p), d = t.clone().sub(hp).normalize(), q = new THREE.Quaternion(), base = Math.asin(S.aim.y);
      let yw = 0, pt = 0;
      for (let i = 0; i < 6; i++) {
        yw = Math.atan2(-d.x, -d.z); let el = Math.asin(clamp(d.y, -1, 1));
        const from = S.muzzle.clone().applyQuaternion(q.setFromEuler(new THREE.Euler(el - base, yw, 0, 'YXZ'))).add(hp);
        d.copy(t).sub(from);
        if (it.D.speed) { const x = Math.hypot(d.x, d.z), y = d.y, v2 = it.D.speed ** 2, k = v2 * v2 - GRAV * (GRAV * x * x + 2 * y * v2); el = Math.atan((v2 - Math.sqrt(Math.max(0, k))) / (GRAV * x)); d.y = x * Math.tan(el); }
        d.normalize(); pt = Math.asin(clamp(d.y, -1, 1)) - base; yw = Math.atan2(-d.x, -d.z);
      }
      q.setFromEuler(new THREE.Euler(pt, yw, 0, 'YXZ'));
      const f = it.fore ? it.fore.foreL : S.fore;
      return {yaw: THREE.MathUtils.radToDeg(yw - rig.rotation.y), pitch: THREE.MathUtils.radToDeg(pt) - (settings.angle || 0), fore: f ? local(f.clone().applyQuaternion(q).add(hp)) : null};
    },
    // where to put the other hand so that the magazine or shell it holds meets the weapon in `side`
    reloadPose(side) {
      const h = sideOf(side), o = H[other(h.side)]; if (!h.item || !o.ammo || !hands[o.side]) return null;
      return local(wellPoint(h.item, V()).sub(magTop(o, V()).sub(hands[o.side].grip.getWorldPosition(V()))));
    },
    // the hand's position that puts the rear sight just under the eye of that side
    sightPose(side) { const h = sideOf(side), T = h.item.S.sights, eye = renderer.xr.getCamera().cameras[h.side === 'right' ? 1 : 0] || camera; return local(V().setFromMatrixPosition(eye.matrixWorld).sub(V(0, T.rear + (h.item.S.window ? 0 : .004), T.rz))); },
    sights: side => { const it = sideOf(side).item; return {...it.S.sights, zero: ZERO[it.kind], aim: it.S.aim.toArray()}; },
    // how far (metres, up is +) the last bullet of that hand landed from the line through the iron sights
    sightError(side) {
      const it = sideOf(side).item, T = it.S.sights, p = it.root.worldToLocal(V(...lastShot.point));
      return {distance: -p.z, x: p.x, y: p.y - (T.rear + (T.front - T.rear) * (p.z - T.rz) / (T.fz - T.rz))};
    },
    hip: side => local(hipPoint(side || mainSide, V())), chest: () => local(chestPoint(V())),
    fore: side => { const it = sideOf(side).item; return it?.S.fore ? local(forePoint(it, V())) : null; },
    grabPose: kind => { const it = items.find(i => i.kind === kind && (i.where === 'table' || i.where === 'loose')); return it ? local(it.root.getWorldPosition(V())) : null; },
    items: () => items.map(it => ({kind: it.kind, where: it.where, side: it.side, ammo: total(it), p: it.root.getWorldPosition(V()).toArray()})),
    hold: HOLD, poses: POSES, H, all: items, foreHold,
  };
  function handState(h) {
    const it = h.item, s = it?.st;
    return {kind: it?.kind || '', ammo: it ? total(it) : 0, hasMag: !!s?.hasMag, locked: !!s?.locked, chamber: !!s?.chamber, needPump: !!s?.need, inserting: (s?.inserting || 0) > 0, two: !!it?.fore, fore: !!h.fore, held: h.held || (h.prop ? 'prop' : ''), pulled: !!h.grenade?.pulled,
      slide: s?.slide || 0, recoil: s?.rot || 0, target: h.target?.kind || '', holster: holsters[h.side].item?.kind || ''};
  }
  const state = () => ({main: mainSide, flat: isFlat, left: handState(H.left), right: handState(H.right), grenades, coach: coach.mesh.visible ? hint.step : '', shot: {...lastShot}, orders: order.given, order: order.p.toArray(), pointing: order.on, orderOk: order.ok,
    live: nades.filter(n => n.state === 'live').length, casings: Object.values(casings).reduce((n, c) => n + c.list.filter(x => x.t > 0).length, 0), looseMags: Object.values(loose).reduce((n, l) => n + l.list.filter(d => d.t > 0).length, 0),
    looseGuns: items.filter(i => i.where === 'loose').length, table: items.filter(i => i.where === 'table').map(i => i.kind), known: {...known}});

  function torch(side, p, d) {  // the lamp under the barrel of the gun in that hand: fills p and d, false when there is none
    const it = H[side]?.item; if (!it || !it.muzzle) return false;
    it.root.updateWorldMatrix(true, false); p.copy(it.S.muzzle).setY(it.S.muzzle.y - .025).applyMatrix4(it.root.matrixWorld); d.copy(it.S.aim).transformDirection(it.root.matrixWorld); return true;
  }

  // the next place builds its own kit: everything of ours goes, the shared model files stay
  let gone = false;
  function dispose() {
    if (gone) return; gone = true;
    try { holo(null); } catch { /* fx may be gone already */ }
    for (const h of [H.left, H.right]) emptyHand(h, false);
    for (const r of rockets) endRocket(r); for (const M of turrets) try { M.noise?.stop?.(); } catch { /* silent already */ }
    stepBeams(1e9); scopeRT?.dispose(); dark.dispose();
    for (const n of nades) drop(n.body);
    for (const k in loose) for (const d of loose[k].list) drop(d.body);
    for (const k in casings) for (const c of casings[k].list) drop(c.body);
    const theirs = new Set();
    for (const n of ['glove', 'grenade', 'shell', 'casing', 'casing_rifle', 'beacon', 'rocket_round', 'minigun', 'minigun_mount', ...Object.values(KINDS).map(modelOf)]) try { ctx.assets(n).traverse(o => { if (o.isMesh) theirs.add(o.geometry).add(o.material); }); } catch { /* this file has no such model */ }
    const roots = [...mine, H.left.mount, H.right.mount]; for (const it of items) { drop(it.body); roots.push(it.root, it.carrier); }
    for (const r of roots) {
      r.traverse(o => {
        if (o.isInstancedMesh) o.dispose(); o.skeleton?.dispose();
        if (o.geometry && !theirs.has(o.geometry)) o.geometry.dispose();
        for (const m of [o.material].flat()) if (m && !theirs.has(m)) { if (m.map?.isCanvasTexture) m.map.dispose(); m.dispose(); }
      });
      r.removeFromParent();
    }
    mine.clear(); items.length = 0;
  }

  attach();
  return {more, step, dispose, torch, attach, reset, newWave, flat, flatFire: d => { flatState.down = !!d; }, flatReload, setVisible, state, test};
}
