// army.js — both armies: the attackers (drone, crawler, soldier, walker, the boss WARDEN) and the player's own robots (soldier, drone, turret, medic).
// One skeleton solver (Rig) poses everything in the unit's own space, so hits never wait for three's matrices.
import * as THREE from 'three';
import {createAir} from './air.js';
import {createBeasts} from './beasts.js';
import {clone as cloneSkinned} from './jsm/utils/SkeletonUtils.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion();
const {clamp, lerp} = THREE.MathUtils;
const UP = V(0, 1, 0), X = V(1, 0, 0), Y = UP, Z = V(0, 0, 1), BACK = V(0, 0, -1);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const ease = t => t * t * (3 - 2 * t);
const toward = (a, b, step) => a < b ? Math.min(b, a + step) : Math.max(b, a - step);

const DEF = {  // aim: height of the chest; r: how much room it needs
  drone: {hp: 2, score: 100, scrap: 10, r: .45, aim: 0, big: .42, model: 'drone', cap: 4, pool: 10},
  crawler: {hp: 1, score: 120, scrap: 8, r: .3, aim: .15, big: .5, model: 'crawler', cap: 3, pool: 5},
  soldier: {hp: 4, score: 180, scrap: 15, r: .36, aim: 1.25, big: 1.15, model: 'soldier', cap: 5, pool: 12, step: .3, lift: .1, speed: 2.05},
  walker: {hp: 9, score: 350, scrap: 30, r: .5, aim: 1.3, big: 1.2, model: 'walker', cap: 2, pool: 3, step: .44, lift: .11, speed: 1.05},
  boss: {hp: 70, score: 3000, scrap: 150, r: .8, aim: 1.9, big: 2.1, model: 'boss', cap: 1, pool: 1, step: .7, lift: .2, speed: .8},
  tank: {hp: 30, score: 900, scrap: 60, r: 1.7, aim: 1.5, big: 3.6, model: 'tank', cap: 2, pool: 3, speed: 2.2},
  turret: {hp: 9, score: 0, scrap: 0, r: .4, aim: .7, big: .9, model: 'turret', cap: 0, pool: 4},
  medic: {hp: 4, score: 0, scrap: 0, r: .4, aim: 0, big: .5, model: 'medic', cap: 0, pool: 3},
};
const ALLY_HP = {soldier: 7, drone: 4, turret: 10, medic: 4}, ALLY_FIELD = {soldier: 16, drone: 6, turret: 3, medic: 2};  // on the floor at once; anything built beyond that waits and steps in when one falls
const BUILD = [
  {kind: 'soldier', name: 'חייל', secs: .8}, {kind: 'drone', name: 'רחפן', secs: .8},
  {kind: 'turret', name: 'צריח', secs: 1.5}, {kind: 'medic', name: 'חובש', secs: 1.5},
];
const WAVES = [
  {name: 'רחפני סיור', drone: 4},
  {name: 'זוחלים', drone: 4, crawler: 4},
  {name: 'חיל רגלים', soldier: 4, drone: 3},
  {name: 'השריון', walker: 1, soldier: 3, drone: 3, crawler: 3},
  {name: 'כוח משולב', walker: 1, soldier: 5, drone: 4, crawler: 4},
  {name: 'איגוף', walker: 2, soldier: 7, drone: 4, crawler: 4},
  {name: 'ההסתערות', walker: 3, soldier: 8, drone: 6, crawler: 6},
  {name: 'השומר', boss: 1, soldier: 6, drone: 5, crawler: 4},
];
const MAX_ENEMIES = 9, LOD_FAR = 7;
const SOLID = {props: true};

// ---------------------------------------------------------------- the walkable grid
const DX = [1, -1, 0, 0, 1, 1, -1, -1], DZ = [0, 0, 1, -1, 1, -1, 1, -1], DC = [1, 1, 1, 1, 1.414, 1.414, 1.414, 1.414];
class Nav {
  constructor(n, grow = 0) {
    Object.assign(this, {cell: n.cell, x0: n.x0, z0: n.z0, w: n.w, h: n.h});
    const N = n.w * n.h, raw = Uint8Array.from({length: N}, (_, i) => +(n.free[i] === '1'));
    this.free = raw;
    if (grow) {  // a wider body: the same grid with every wall moved in
      const k = Math.ceil(grow / n.cell), out = raw.slice();
      for (let j = 0; j < n.h; j++) for (let i = 0; i < n.w; i++) if (raw[j * n.w + i])
        for (let b = -k; b <= k && out[j * n.w + i]; b++) for (let a = -k; a <= k; a++) if (a * a + b * b <= k * k && !(raw[(j + b) * n.w + i + a] && i + a >= 0 && i + a < n.w && j + b >= 0 && j + b < n.h)) { out[j * n.w + i] = 0; break; }
      this.free = out;
    }
    this.near = new Uint8Array(N);  // next to a wall: walkable, but not nice
    for (let j = 1; j < n.h - 1; j++) for (let i = 1; i < n.w - 1; i++) for (let k = 0; k < 8; k++) if (!this.free[(j + DZ[k]) * n.w + i + DX[k]]) this.near[j * n.w + i] = 1;
    this.g = new Float32Array(N); this.f = new Float32Array(N); this.from = new Int32Array(N); this.seen = new Uint32Array(N); this.done = new Uint32Array(N); this.run = 0;
    this.occ = new Uint8Array(N); this.heap = []; this.cache = new Map(); this.searches = 0;
  }
  at(x, z) { const i = Math.floor((x - this.x0) / this.cell), j = Math.floor((z - this.z0) / this.cell); return i < 0 || j < 0 || i >= this.w || j >= this.h ? -1 : j * this.w + i; }
  ok(x, z) { const c = this.at(x, z); return c >= 0 && this.free[c] === 1; }
  x(c) { return this.x0 + (c % this.w + .5) * this.cell; }
  z(c) { return this.z0 + (Math.floor(c / this.w) + .5) * this.cell; }
  nearest(x, z) {  // the closest free cell, looking in growing rings
    const i0 = clamp(Math.floor((x - this.x0) / this.cell), 0, this.w - 1), j0 = clamp(Math.floor((z - this.z0) / this.cell), 0, this.h - 1);
    for (let r = 0; r < Math.max(this.w, this.h); r++) {
      let best = -1, bd = 1e9;
      for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a += Math.abs(b) === r ? 1 : 2 * r || 1) {
        const i = i0 + a, j = j0 + b;
        if (i < 0 || j < 0 || i >= this.w || j >= this.h || !this.free[j * this.w + i]) continue;
        const d = (this.x(j * this.w + i) - x) ** 2 + (this.z(j * this.w + i) - z) ** 2;
        if (d < bd) { bd = d; best = j * this.w + i; }
      }
      if (best >= 0) return best;
    }
    return -1;
  }
  line(ax, az, bx, bz) {  // may a body walk straight from a to b
    const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / (this.cell * .4)) || 1;
    for (let k = 0; k <= n; k++) if (!this.ok(ax + (bx - ax) * k / n, az + (bz - az) * k / n)) return false;
    return true;
  }
  push(c) { const h = this.heap, f = this.f; let i = h.push(c) - 1; while (i) { const p = (i - 1) >> 1; if (f[h[p]] <= f[c]) break; h[i] = h[p]; i = p; } h[i] = c; }
  pop() {
    const h = this.heap, f = this.f, top = h[0], c = h.pop();
    if (h.length) { let i = 0; for (;;) { let k = 2 * i + 1; if (k >= h.length) break; if (k + 1 < h.length && f[h[k + 1]] < f[h[k]]) k++; if (f[h[k]] >= f[c]) break; h[i] = h[k]; i = k; } h[i] = c; }
    return top;
  }
  find(ax, az, bx, bz, crowd = false) {  // -> [x, z, x, z, ...] corner points without the start, or null
    const s = this.ok(ax, az) ? this.at(ax, az) : this.nearest(ax, az), e = this.ok(bx, bz) ? this.at(bx, bz) : this.nearest(bx, bz);
    if (s < 0 || e < 0) return null;
    const key = s * 65536 * 4 + e;
    if (!crowd && this.cache.has(key)) return this.cache.get(key);
    this.searches++;
    const run = ++this.run, {g, f, from, seen, done, w, h} = this, ex = e % w, ez = Math.floor(e / w);
    const H = c => { const a = Math.abs(c % w - ex), b = Math.abs(Math.floor(c / w) - ez); return Math.max(a, b) + .414 * Math.min(a, b); };
    this.heap.length = 0; g[s] = 0; f[s] = H(s); from[s] = -1; seen[s] = run; this.push(s);
    let found = false;
    while (this.heap.length) {
      const c = this.pop();
      if (c === e) { found = true; break; }
      if (done[c] === run) continue;
      done[c] = run;
      const ci = c % w, cj = Math.floor(c / w);
      for (let k = 0; k < 8; k++) {
        const i = ci + DX[k], j = cj + DZ[k];
        if (i < 0 || j < 0 || i >= w || j >= h) continue;
        const n = j * w + i;
        if (!this.free[n] || done[n] === run || k > 3 && (!this.free[cj * w + i] || !this.free[j * w + ci])) continue;
        const cost = g[c] + DC[k] * (1 + this.near[n] * .8 + (crowd ? this.occ[n] * 8 : 0));
        if (seen[n] !== run || cost < g[n]) { seen[n] = run; g[n] = cost; f[n] = cost + H(n); from[n] = c; this.push(n); }
      }
    }
    let out = null;
    if (found) {
      const cells = []; for (let c = e; c >= 0; c = from[c]) cells.push(c);
      cells.reverse(); out = [];
      let ax2 = this.x(s), az2 = this.z(s), i = 1;
      while (i < cells.length) {  // pull the string tight
        let k = i;
        while (k + 1 < cells.length && k - i < 40 && this.line(ax2, az2, this.x(cells[k + 1]), this.z(cells[k + 1])) && (!crowd || !this.occ[cells[k + 1]])) k++;
        ax2 = this.x(cells[k]); az2 = this.z(cells[k]); out.push(ax2, az2); i = k + 1;
      }
      if (this.ok(bx, bz)) { if (out.length) { out[out.length - 2] = bx; out[out.length - 1] = bz; } else out.push(bx, bz); }
    }
    if (!crowd) { if (this.cache.size > 160) this.cache.clear(); this.cache.set(key, out); }
    return out;
  }
}

// ---------------------------------------------------------------- the skeleton solver
const _ra = V(), _rb = V(), _rc = V(), _rd = V(), _re = V(), _rq = Q(), _rq2 = Q(), _rm = new THREE.Matrix4();
function frameQ(u, h, out) {  // the turn whose y axis is u and whose x axis is as close to h as it can be
  _rc.copy(h).addScaledVector(u, -h.dot(u)).normalize(); _rd.crossVectors(_rc, u);
  return out.setFromRotationMatrix(_rm.makeBasis(_rc, u, _rd));
}
class Rig {  // every bone has D: how far it is turned from the rest pose, in the unit's own axes; p: where its joint is
  constructor(root) {
    root.position.set(0, 0, 0); root.quaternion.identity(); root.updateMatrixWorld(true);
    this.root = root; this.bones = []; this.by = {};
    root.traverse(b => {
      if (!b.isBone) return;
      const i = this.bones.length, r = b.getWorldPosition(V()), qr = b.getWorldQuaternion(Q());
      this.bones.push({b, i, up: this.bones.findIndex(o => o.b === b.parent), r, qr, lp: b.position.clone(), lq: b.quaternion.clone(), parent: b.parent,
        pq: b.parent.getWorldQuaternion(Q()), pm: b.parent.matrixWorld.clone().invert(), D: Q(), p: r.clone(), free: false, cut: false, k: V(), kv: V(), ks: 0});
      this.by[b.name.replace(/^[a-z]+_/, '')] = i;
    });
    this.shaken = false;
  }
  has(n) { return this.by[n] !== undefined && !this.bones[this.by[n]].cut; }
  id(n) { return this.by[n] ?? -1; }
  // joint follows the parent, then turns by L (in the unit's axes, on top of the parent's turn)
  fk(i, L = null) {
    const o = this.bones[i];
    if (o.up >= 0) { const u = this.bones[o.up]; o.p.copy(o.r).sub(u.r).applyQuaternion(u.D).add(u.p); o.D.copy(u.D); } else { o.p.copy(o.r); o.D.identity(); }
    if (L) o.D.multiply(L);
    this.shake(o);
    return o;
  }
  setD(i, D) { const o = this.fk(i); o.D.copy(D); this.shake(o); return o; }
  shake(o) { const a = o.k.length(); if (a > .001) o.D.premultiply(_rq.setFromAxisAngle(_ra.copy(o.k).divideScalar(a), a)); }
  kick(i, axis, v) { const o = this.bones[i]; if (o) { o.kv.addScaledVector(axis, v); const l = o.kv.length(); if (l > 9) o.kv.multiplyScalar(9 / l); this.shaken = true; } }
  settle(dt) {  // hits ring out like a stiff spring
    if (!this.shaken) return;
    let e = 0; const h = Math.min(dt, .02), n = Math.ceil(dt / h);
    for (const o of this.bones) {
      for (let s = 0; s < n; s++) { o.kv.addScaledVector(o.k, -190 * h).multiplyScalar(Math.max(0, 1 - 15 * h)); o.k.addScaledVector(o.kv, h); }
      e += o.k.lengthSq() + o.kv.lengthSq() * .01;
    }
    if (e < 1e-5) { this.shaken = false; for (const o of this.bones) { o.k.set(0, 0, 0); o.kv.set(0, 0, 0); } }
  }
  limb(a, b, end, pole) {  // the rest shape of a two-bone limb; end = its tip at rest, pole = where the knee or elbow points at rest
    const A = this.bones[a], B = this.bones[b], u0 = B.r.clone().sub(A.r), v0 = end.clone().sub(B.r), l = V().subVectors(end, A.r).normalize();
    const bend = u0.clone().addScaledVector(l, -u0.dot(l)); if (bend.length() > .015) pole = bend;  // the model itself says which way it bends
    const h = V().crossVectors(l, pole).normalize();
    return {a, b, la: u0.length(), lb: v0.length(), ia: frameQ(u0.normalize(), h, Q()).invert(), ib: frameQ(v0.normalize(), h, Q()).invert(), knee: V(), tip: V()};
  }
  ik(m, target, pole) {  // a's joint must be in place already
    const A = this.fk(m.a), d = _ra.subVectors(target, A.p), dist = clamp(d.length(), Math.abs(m.la - m.lb) + .01, (m.la + m.lb) * .9995);
    d.normalize();
    const ca = clamp((m.la * m.la + dist * dist - m.lb * m.lb) / (2 * m.la * dist), -1, 1), sa = Math.sqrt(1 - ca * ca);
    _rb.copy(pole).addScaledVector(d, -pole.dot(d)).normalize();
    m.tip.copy(A.p).addScaledVector(d, dist);
    _re.crossVectors(d, _rb);  // the hinge
    m.knee.copy(d).multiplyScalar(ca).addScaledVector(_rb, sa);  // direction of the upper bone
    A.D.copy(frameQ(m.knee, _re, _rq2)).multiply(m.ia); this.shake(A);
    m.knee.multiplyScalar(m.la).add(A.p);
    const Bn = this.fk(m.b), v = _ra.subVectors(m.tip, m.knee).normalize();
    Bn.D.copy(frameQ(v, _re, _rq2)).multiply(m.ib); this.shake(Bn);
  }
  apply() {
    for (const o of this.bones) {
      if (o.cut) continue;
      const q = o.b.quaternion;
      if (o.up >= 0) { const u = this.bones[o.up]; _rq.copy(u.D).multiply(u.qr).invert(); q.copy(_rq).multiply(o.D).multiply(o.qr); if (o.free) o.b.position.copy(o.p).sub(u.p).applyQuaternion(_rq); }
      else { q.copy(o.pq).invert().multiply(o.D).multiply(o.qr); o.b.position.copy(o.p).applyMatrix4(o.pm); }
    }
  }
  point(i, rest, out) { const o = this.bones[i]; return out.copy(rest).sub(o.r).applyQuaternion(o.D).add(o.p); }  // a point fixed to a bone, in the unit's space
  reset() {
    for (const o of this.bones) { if (o.b.parent !== o.parent) o.parent.add(o.b); o.b.position.copy(o.lp); o.b.quaternion.copy(o.lq); o.b.scale.set(1, 1, 1); o.cut = false; o.D.identity(); o.p.copy(o.r); o.k.set(0, 0, 0); o.kv.set(0, 0, 0); }
    this.shaken = false;
  }
}

// ---------------------------------------------------------------- the look: one program for every unit; blue livery, and the light line on the lift
const FILL = {value: .5};  // the light that bounces in the room: without it dark steel is a black hole. Follows the grade of the place
function dress(mat, U) {
  mat.userData.U = U;
  mat.onBeforeCompile = function (s) {
    Object.assign(s.uniforms, this.userData.U); s.uniforms.uFill = FILL;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vWY;').replace('#include <project_vertex>', '#include <project_vertex>\nvWY = (modelMatrix * vec4(transformed, 1.)).y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vWY; uniform float uTeam, uFloor, uDead, uFill;')
      .replace('#include <map_fragment>', `if (vWY < uFloor) discard;
        #include <map_fragment>
        { vec3 c = diffuseColor.rgb; float mx = max(c.r, max(c.g, c.b)), sat = (mx - min(c.r, min(c.g, c.b))) / max(mx, .001), gr = c.g / max(c.r, .001);
          float ochre = uTeam * smoothstep(.45, .7, sat) * smoothstep(.16, .28, gr) * (1. - smoothstep(.85, 1., gr)) * step(c.b, c.g);
          diffuseColor.rgb = mix(c, vec3(.09, .4, 1.2) * mx, ochre); diffuseColor.rgb *= 1. - .45 * uDead; }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { float l = max(totalEmissiveRadiance.r, max(totalEmissiveRadiance.g, totalEmissiveRadiance.b));
          totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(.1, .55, 1.) * l, uTeam) * (1. - uDead);
          { vec3 up = (viewMatrix * vec4(0., 1., 0., 0.)).xyz, vd = normalize(vViewPosition); float rim = pow(1. - clamp(dot(normal, vd), 0., 1.), 3.);
            totalEmissiveRadiance += uFill * ((diffuseColor.rgb + .012) * (.65 + .45 * dot(normal, up)) + rim * vec3(.05, .06, .075)); }
          totalEmissiveRadiance += vec3(.3, .9, 2.4) * smoothstep(.07, 0., vWY - uFloor); }`);
  };
  mat.customProgramCacheKey = () => 'army';
}

const tries = {};  // how often each mission was lost since the game was opened: every loss makes the next try a little kinder
export function createArmy(ctx) {
  const trackMaps = [];  // up here: make() below fills it while the army is being created
  const {scene, G, head, L} = ctx, rnd = ctx.rnd || Math.random, range = (a, b) => a + (b - a) * rnd();
  const said = new Set();
  // a missing or broken neighbour is told about once and never stops the frame
  const call = (mod, fn, a, b, c, d, e, f) => {
    const o = ctx[mod];
    if (typeof o?.[fn] !== 'function') return undefined;
    try { return o[fn](a, b, c, d, e, f); } catch (err) { if (!said.has(mod + fn)) { said.add(mod + fn); console.warn('army:', mod, fn, err.message); } return undefined; }
  };
  const fx = (fn, a, b, c, d, e, f) => call('fx', fn, a, b, c, d, e, f), say = (fn, a, b, c) => call('sound', fn, a, b, c);
  const FLOOR = L.floors?.arena ?? 0, BAR = L.barricade || {top: 1, front_z: -1.2, back_z: -.6, half_width: 1.5}, OUT = !!L.stage && L.stage !== 'warehouse', LINE = L.line || null, EDGE = L.floors?.dock_edge_z ?? -1.2;
  const gy = (x, z) => OUT ? ctx.groundY(x, z) : FLOOR, MAX_ALLIES = 24, RESERVE = 999;  // building is free and has no count: 999 only keeps a stuck button finite
  const nav = new Nav(L.nav), wide = new Nav(L.nav, .4), heavy = OUT ? new Nav(L.nav, L.stage === 'city' ? 1 : 1.3) : wide, navOf = u => u.type === 'tank' ? heavy : u.wide ? wide : nav;
  // out of doors only ground that is joined to the line counts: whoever stood in a closed pocket could neither be seen nor arrive
  if (OUT && LINE) for (const n of [nav, wide, heavy]) {
    const s = n.nearest(0, LINE.z + .3), seen = new Uint8Array(n.free.length), q = [s]; if (s < 0) continue; seen[s] = 1;
    while (q.length) { const c = q.pop(), i = c % n.w; for (let k = 0; k < 4; k++) { const a = i + DX[k], m = c + DX[k] + DZ[k] * n.w; if (a >= 0 && a < n.w && n.free[m] && !seen[m]) { seen[m] = 1; q.push(m); } } }
    n.free.set(seen);
  }
  const BAY = V(...(L.bay?.p || L.bay || [-2.6, FLOOR, -3.4]).slice?.(0, 3) || [-2.6, FLOOR, -3.4]);
  const COVER = (L.cover || []).map(c => ({p: V(...c.p), side: c.side, eval: new Map()}));
  const D = {bolt: 5, tele: 1, cool: 3.3, n: 0};
  const setDiff = n => { D.n = n; D.bolt = 5 + n * .42; D.tele = Math.max(.55, 1 - n * .055); D.cool = Math.max(1.7, 3.3 - n * .2); };
  let air = null, time = 0, frame = 0, queue = [], spawnT = 0, waveT = 0, running = false, teleGap = 0, thinks = 0;
  const ORDER = OUT ? V(0, 0, (LINE?.z ?? -5) - 3) : V(0, FLOOR, -4.6), orderP = ORDER.clone(); if (OUT) orderP.y = gy(0, orderP.z);
  const stats = {step: 0, peak: 0, blockedShots: 0, stuck: 0, shots: {ally: 0, enemy: 0}, bolts: 0, killsBy: {player: 0, ally: 0, world: 0}, lost: 0};

  // ---------------------------------------------------------------- templates and pools
  const names = {boss: ['warden', 'boss']};
  const asset = n => { for (const k of names[n] || [n]) try { const o = ctx.assets(k); if (o) return o; } catch { /* the next name */ } return null; };
  const T = {}, units = [];
  const groupOf = n => /^hand/.test(n) ? n.replace('hand', 'fore') : /^foot/.test(n) ? n.replace('foot', 'shin') : /^fan/.test(n) ? n.replace('fan', 'duct') : /^tool/.test(n) ? n.replace('tool', 'arm') : /^l\db$/.test(n) ? n.replace('b', 'a') : n;
  function template(name) {
    if (T[name]) return T[name];
    const src = asset(name); if (!src) return null;
    let far = asset(name + '_lod'); if (far?.isMesh) far = null;  // the soldier's light mesh is already in it, on the same bones
    const hit = ctx.info.hit?.[name] || ctx.info.hit?.[(names[name] || []).find(k => ctx.info.hit?.[k])] || [];
    // the real box of every part, from the vertices that follow its bone: the wreck falls with its true shape
    const root = cloneSkinned(src), rig = new Rig(root), boxes = {}, p = V();
    root.traverse(o => {
      if (!o.isSkinnedMesh) return;
      o.updateMatrixWorld(true);
      const g = o.geometry.attributes;
      for (let i = 0; i < g.position.count; i++) {
        const key = groupOf(o.skeleton.bones[g.skinIndex.getX(i)].name.replace(/^[a-z]+_/, ''));
        (boxes[key] ||= new THREE.Box3()).expandByPoint(p.fromBufferAttribute(g.position, i).applyMatrix4(o.bindMatrix));
      }
    });
    const parts = Object.entries(boxes).filter(([n]) => rig.by[n] !== undefined).map(([n, b]) => ({n, i: rig.by[n], c: b.getCenter(V()), size: b.getSize(V()).max(V(.03, .03, .03))}));
    return T[name] = {src, far, hit, parts};
  }
  const marks = ctx.info.markers || {};
  function make(type) {
    const t = template(DEF[type].model); if (!t) return null;
    const root = cloneSkinned(t.src); root.rotation.order = 'YXZ';
    const rig = new Rig(root), U = {uTeam: {value: 0}, uFloor: {value: -99}, uDead: {value: 0}}, mats = [], hi = [], lo = [];
    const prep = (o, list) => {
      o.material = (/use_v1/.test(o.material.name) ? hi[0] : o).material.clone(); o.material.envMapIntensity = 1.7; dress(o.material, U); mats.push(o.material);  // the room's light alone leaves the dark steel black
      list.push(o);
      o.boundingSphere = new THREE.Sphere(V(0, DEF[type].aim, 0), DEF[type].big * 1.5); o.castShadow = o.receiveShadow = false;
    };
    root.traverse(o => { if (o.isMesh) prep(o, /_lod/.test(o.name) ? lo : hi); });
    if (t.far) {  // the light version hangs on the same bones
      const f = cloneSkinned(t.far), list = [];
      f.updateMatrixWorld(true); f.traverse(o => { if (o.isSkinnedMesh) list.push(o); });
      for (const o of list) {
        const m = o.matrixWorld.clone(), bones = o.skeleton.bones.map(b => rig.bones.find(r => r.b.name === b.name)?.b);
        if (bones.some(b => !b)) { console.warn('army:', type, 'LOD bones differ'); continue; }
        root.add(o); m.decompose(o.position, o.quaternion, o.scale);
        o.bind(new THREE.Skeleton(bones, o.skeleton.boneInverses.map(x => x.clone())), o.bindMatrix.clone()); o.visible = false; prep(o, lo);
      }
    }
    const u = {id: units.length, type, team: 'enemy', root, rig, U, mats, glow0: mats.map(m => m.emissiveIntensity), hi, lo, alive: false, dying: 0, wreck: 0, state: 'off', t: 0, hp: 0, maxHp: 1, slot: -1,
      vel: V(), face: 0, yawV: 0, goal: V(), path: null, pi: 0, wantPath: false, moving: false, stuckT: 0, stuckP: V(), stuckN: 0, wide: false, entering: false, tgt: null, sees: false, thinkT: 0,
      aimW: V(), aimK: 0, kneel: 0, kneelTo: 0, prone: 0, crumple: 0, rec: 0, dip: 0, dipV: 0, lean: 0, leanX: 0, sup: 0, flinch: 0, limb: {}, lost: {}, stubs: [], spot: null, role: '', cycles: 0, burst: 0, cool: 0, shots: 0,
      anim: 0, animAcc: 0, phase: 0, sfx: null, rise: 0, blast: V(), hold: 0, spin: 0, salute: 0, heal: null, station: -1, muzzles: [],
      hit: t.hit.map(h => ({i: rig.bones.findIndex(b => b.b.name === h.bone), off: V(...h.c), r: h.r, zone: h.zone, bone: h.bone, c: V()})).filter(h => h.i >= 0),
      parts: t.parts.map(p => ({...p, w: new THREE.Object3D(), h: null})), feet: [0, 1].map(() => ({p: V(), a: V(), b: V(), t: 1, yaw: 0, y0: 0, y: 0, pitch: 0, lag: 0, tgt: V()}))};
    const mark = (key, bones) => { const b = bones.find(n => rig.by[n] !== undefined); if (marks[key] && b) u.muzzles.push({i: rig.by[b], off: V(...marks[key])}); };
    if (rig.has('thighA')) human(u);
    if (type === 'drone') mark('drone_muzzle', ['body']);
    else if (type === 'walker') { mark('walker_muzzleA', ['foreA']); mark('walker_muzzleB', ['foreB']); }
    else if (type === 'crawler') for (let k = 0; k < 4; k++) { const a = Math.PI / 4 + k * Math.PI / 2; u['side' + k] = V().crossVectors(UP, V(Math.cos(a), 0, -Math.sin(a))).normalize(); }
    u.marks = mark; u.tracks = [];
    if (type === 'tank') for (const o of hi) if (/track/i.test(o.name + (o.material.name || '')) && (o.userData.keep = true)) for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) if (o.material[k]) { const m = o.material[k] = o.material[k].clone(); m.wrapS = m.wrapT = THREE.RepeatWrapping; u.tracks.push(m); trackMaps.push(m); }
    root.visible = false; scene.add(root); units.push(u);
    return u;
  }
  const upBone = V(0, 0, 1);
  function human(u) {
    const r = u.rig, b = n => r.bones[r.by[n]];
    const M = u.man = {root: r.by.root, torso: r.by.torso, head: r.by.head, legs: [], arms: [], rifle: r.by.rifle ?? r.by.gun ?? -1, hip: b('root').r.y};
    for (const s of ['A', 'B']) {
      const foot = b('foot' + s);
      M.legs.push({...r.limb(r.by['thigh' + s], r.by['shin' + s], foot.r, upBone), foot: r.by['foot' + s], ankle: foot.r.clone()});
      const hand = r.by['hand' + s] ?? -1;
      M.arms.push({a: r.by['arm' + s], b: r.by['fore' + s], hand, ik: hand >= 0 ? r.limb(r.by['arm' + s], r.by['fore' + s], r.bones[hand].r, BACK) : null});
    }
    M.span = M.legs[0].la + M.legs[0].lb;
    if (M.rifle >= 0) r.bones[M.rifle].free = true;
  }
  for (const [type, d] of Object.entries(DEF)) for (let i = 0; i < (type === 'tank' && !OUT ? 0 : (OUT && type === 'soldier' ? 16 : d.pool) + (ALLY_FIELD[type] || 0)); i++) if (!make(type)) break;

  // ---------------------------------------------------------------- looking, listening, aiming
  const _a = V(), _b = V(), _c = V(), _d = V(), _e = V(), _f = V(), _g = V(), _h = V(), _q = Q(), _q2 = Q(), _q3 = Q();
  const PLAYER = {player: true, alive: true, team: 'ally', type: 'player', root: {position: head}, vel: V()};
  const _los = V();
  function clear(a, b, gap = .12) {  // nothing solid between two points
    const len = _los.subVectors(b, a).length(); if (len < .05) return true;
    const h = call('phys', 'ray', a, _los.divideScalar(len), len - gap, SOLID);
    return !h || h.t >= len - gap;
  }
  function chest(o, out) {
    if (o.player) { out.copy(head); out.y -= .08; return out; }
    if (o.beast) { out.copy(o.root.position); out.y += o.aimH; return out; }
    out.copy(o.root.position); out.y += o.prone > .5 ? .25 : DEF[o.type].aim * (1 - o.kneel * .34) * (1 - o.crumple * .6);
    return out;
  }
  const world = (u, v) => v.applyQuaternion(u.root.quaternion).add(u.root.position);
  function muzzle(u, k, out) { const m = u.muzzles[k % Math.max(1, u.muzzles.length)]; return m ? world(u, u.rig.point(m.i, m.off, out)) : chest(u, out); }
  const each = (team, f) => { for (const u of units) if (u.alive && u.team === team) f(u); };
  const count = (team, type) => { let n = 0; for (const u of units) if (u.alive && u.team === team && (!type || u.type === type)) n++; return n; };
  // the player is only shot at from the front 120 degrees of the barricade
  const inFront = p => Math.abs(Math.atan2(p.x - head.x, -(p.z - head.z))) < Math.PI / 3 && head.z - p.z > .8;
  const attackers = () => { let n = 0; for (const u of units) if (u.alive && u.team === 'enemy' && u.tgt === PLAYER && /tele|burst|charge|salvo|core/.test(u.state)) n++; return n; };
  const mostAtOnce = () => 1 + Math.floor((D.n + 1) / (OUT ? 5 : 2.5));
  let shieldWas = 3, spared = 0, quiet = 0, alone = 0;
  function mercy(dt) {  // after a hit the player gets a few seconds to look, to move and to shoot back; what is already in the air goes past
    if (G.shield < shieldWas && G.state === 'play') {
      const rest = (OUT ? 11 : 5) - D.n * (OUT ? .5 : .35) + 1.5 * (tries[G.mission] || 0); teleGap = Math.max(teleGap, rest); spared = time + rest;
      G.invuln = Math.max(G.invuln || 0, 3.5);  // storms, jets and blasts too
      for (const b of bolts) if (b.alive && b.tgt === PLAYER) { const t = b.p.distanceTo(head) / Math.max(1, b.v.length()); if (t > .5) b.v.x += (b.p.x + b.v.x * t > head.x ? 1 : -1) * 1.1 / t; }
    }
    if (G.shield < shieldWas || G.shield >= 3 || !running) quiet = 0;
    else if (OUT && (quiet += dt) > Math.max(10, 20 + D.n - 5 * (tries[G.mission] || 0))) { quiet = 0; G.shield++; say('pickup', head); }  // out here there is no wall to rest behind: a shield comes back to who is not hit for a while
    shieldWas = G.shield;
  }
  function mayTelegraph(u) {  // turns: few robots at once draw a bead on the player, one after the other, and not from behind the back
    if (u.tgt !== PLAYER) return true;
    if (G.state !== 'play' || teleGap > 0 || attackers() >= mostAtOnce() || !inFront(u.root.position)) return false;
    ctx.camera.getWorldDirection(_g); _h.subVectors(u.root.position, head).normalize();
    if (_g.x * _h.x + _g.z * _h.z < .2 && u.hold < 3) return false;  // looking away: wait a little, not for ever
    u.hold = 0; teleGap = OUT ? Math.max(1.4, 4 - D.n * .3) : Math.max(.25, .5 - D.n * .035); return true;
  }
  function think(u) {
    u.thinkT = range(.7, 1.3); thinks++;
    let best = null, bs = -1e9, sees = false;
    chest(u, _a); if (u.kneel > .5) _a.y += .4;
    const enemy = u.team === 'enemy', p = u.root.position;
    const beasts = air?.beasts || [];
    for (const o of beasts.length ? units.concat(beasts) : units) {
      if (!o.alive || o.team === u.team || o.rise > 0 || o.entering) continue;
      // the kaiju is seen from far away; roaches only matter when they are close
      const d = o.root.position.distanceTo(p) - (o.type === 'kaiju' ? 30 : 0); if (d > (OUT ? enemy ? 40 : 17 : 22)) continue;  // the far field is the player's: allies only hold what comes near
      let s = -d * 1.1 + (o === u.tgt ? 2 : 0) + (o.type === 'crawler' ? 5 : 0) + (o.type === 'boss' ? 2 : 0) + (o.root.position.z > -4 && !enemy ? 3 : 0);
      if (enemy) s += 1.5 - 1.6 * o.eyes; else s -= .9 * o.eyes;
      if (s < bs) continue;
      const v = clear(_a, chest(o, _b), .3); if (!v) s -= 9;
      if (s > bs) { bs = s; best = o; sees = v; }
    }
    if (enemy) {
      const d = head.distanceTo(p), v = inFront(p) && clear(_a, chest(PLAYER, _b), .3);
      let s = -d * .75 + (u.tgt === PLAYER ? 2 + D.n * .35 : 0) + (v ? 1.5 : -7) - 2.2 * Math.max(0, attackers() - Math.floor((D.n + 1) / 2.5));
      if (s > bs || !best) { best = PLAYER; sees = v; }
    }
    if (u.tgt && !u.tgt.player && u.tgt !== best) u.tgt.eyes = Math.max(0, u.tgt.eyes - 1);
    if (best && !best.player && best !== u.tgt) best.eyes++;
    u.tgt = best; u.sees = sees;
  }
  function friendInWay(u, from, to) {
    const len = _e.subVectors(to, from).length(); _e.divideScalar(len || 1);
    for (const o of units) {
      if (o === u || !o.alive || o.team !== u.team) continue;
      const t = _f.copy(chest(o, _g)).sub(from).dot(_e); if (t < .1 || t > len) continue;
      if (_f.addScaledVector(_e, -t).length() < DEF[o.type].r + .2) return true;
    }
    if (u.team === 'ally') { const t = _f.copy(head).sub(from).dot(_e); if (t > 0 && t < len + 2 && _f.addScaledVector(_e, -t).length() < .55) return true; }
    return false;
  }
  const SHOT = {from: V(), dir: V(), dmg: 1, force: 2, team: 'enemy', range: 60, weapon: 'robot'};
  // robot against robot: a fast round through ctx.fire, so it breaks the room like any other. Holds fire when a friend or a wall is in the way
  function shoot(u, k, spread, dmg) {
    if (!u.tgt || !ctx.fire) return false;
    muzzle(u, k, SHOT.from); chest(u.tgt, _c); if (u.tgt.vel) _c.addScaledVector(u.tgt.vel, .06);
    chest(u, _d); if (u.prone < .5 && u.type !== 'drone') _d.y = Math.max(_d.y, SHOT.from.y - .1);
    if (!clear(_d, SHOT.from, .02) || !clear(SHOT.from, _c, .35)) { stats.blockedShots++; u.sees = false; return false; }
    if (friendInWay(u, SHOT.from, _c)) return false;
    SHOT.dir.subVectors(_c, SHOT.from).normalize(); SHOT.dir.x += range(-spread, spread); SHOT.dir.y += range(-spread, spread); SHOT.dir.z += range(-spread, spread); SHOT.dir.normalize();
    SHOT.dmg = dmg; SHOT.team = u.team; u.rec = Math.min(1.4, u.rec + .8); stats.shots[u.team]++;
    let r; try { r = ctx.fire(SHOT); } catch (e) { if (!said.has('fire')) { said.add('fire'); console.warn('army: fire', e.message); } }
    fx('muzzle', SHOT.from, SHOT.dir, u.team); if (r) fx('tracer', SHOT.from, r.point, u.team);
    say('shotOf', u.type === 'turret' ? 'turret' : u.team, SHOT.from, false);
    return true;
  }
  let dark = 1;  // in a blackout the eyes are what one sees of them
  const glow = (u, k) => { u.glowK = k; for (let i = 0; i < u.mats.length; i++) u.mats[i].emissiveIntensity = u.glow0[i] * k * dark; };

  // ---------------------------------------------------------------- bolts: slow, bright, can be dodged or shot down
  const bolts = Array.from({length: 40}, () => ({alive: false, p: V(), v: V(), life: 0, passed: false, kind: 'bolt', from: V(), tgt: null, turn: 0, src: null, r: .16}));
  function bolt(u, from, aim, speed, miss, kind = 'bolt', tgt = PLAYER) {
    const b = bolts.find(x => !x.alive); if (!b) return null;
    b.p.copy(from); b.v.copy(aim);
    const calm = tgt === PLAYER && time < spared && kind === 'bolt'; if (calm) miss = true;  // also what the ships fire
    if (miss) b.v.add(_h.set(range(-1, 1), range(-.3, .6), 0).normalize().multiplyScalar(calm ? range(.9, 1.4) : range(.45, .8)));  // early shots miss on purpose: the player gets to read the attack first
    b.v.sub(b.p).normalize().multiplyScalar(speed);
    Object.assign(b, {life: kind === 'rocket' ? 7 : 5, alive: true, passed: false, kind, tgt, turn: 0, src: u, shell: false, r: kind === 'rocket' ? .2 : .16}); b.from.copy(from);
    stats.bolts++; u.rec = Math.min(1.4, u.rec + 1);
    say('zap', b.p); fx('muzzle', b.p, _h.copy(b.v).normalize(), 'enemy');
    return b;
  }
  function blowRocket(b) { b.alive = false; say('boltHit', b.p); if (b.shell) { ctx.explode?.({p: b.p.clone(), r: 2.6, dmg: 3, force: 9, team: 'enemy', size: 1.4}); return; } ctx.explode?.({p: b.p, r: 1.7, dmg: 1.6, force: 5, team: 'enemy', size: .7}); }
  function near(a, b, c) {  // how close the way a..b comes to c
    _g.subVectors(b, a); const t = clamp(_h.subVectors(c, a).dot(_g) / Math.max(1e-6, _g.lengthSq()), 0, 1);
    return _h.copy(a).addScaledVector(_g, t).distanceTo(c);
  }
  const STOP = L.colliders.filter(c => c.tag === 'board' || OUT && /^(cover|block)$/.test(c.tag) && c.min[2] > -13 || c.tag === 'cover' && c.max[2] > BAR.front_z - .1 && c.min[2] < BAR.back_z + .1), STOPPED = {t: 0, n: V(), surface: '', prop: null};
  function boxStop(o, d, len, h) {  // the bags and the hanging board stop a bolt over their whole box, also where the round bags leave a gap
    let bt = h ? h.t : len, hit = h;
    for (const c of STOP) {
      let t0 = 0, t1 = bt, ax = -1;
      for (let k = 0; k < 3; k++) { const p = o.getComponent(k), v = d.getComponent(k); if (Math.abs(v) < 1e-9) { if (p < c.min[k] || p > c.max[k]) t1 = -1; continue; } const a = (c.min[k] - p) / v, b = (c.max[k] - p) / v; if (Math.min(a, b) > t0) { t0 = Math.min(a, b); ax = k; } t1 = Math.min(t1, Math.max(a, b)); }
      if (ax < 0 || t0 > t1) continue;
      bt = STOPPED.t = t0; STOPPED.n.set(0, 0, 0).setComponent(ax, -Math.sign(d.getComponent(ax))); STOPPED.surface = c.tag === 'board' ? 'metal' : 'sand'; hit = STOPPED;
    }
    return hit;
  }
  function stepBolts(dt) {
    let live = 0;
    for (const b of bolts) {
      if (!b.alive) continue;
      live++; b.life -= dt;
      if (b.kind === 'rocket') {  // lobbed up first, then it bends toward its target, slower than one can step aside
        b.turn += dt;
        if (!b.shell && b.turn > .45 && b.turn < 2.6 && b.tgt?.alive) { const s = b.v.length(); chest(b.tgt, _c).sub(b.p).normalize(); _d.copy(b.v).divideScalar(s).lerp(_c, Math.min(1, 1.7 * dt)).normalize(); b.v.copy(_d).multiplyScalar(s); }
        if (frame % 3 === 0) fx('smoke', b.p, .12);
      }
      const len = b.v.length() * dt; _d.copy(b.v).normalize();
      const h = boxStop(b.p, _d, len, call('phys', 'ray', b.p, _d, len, SOLID));
      if (h) {
        _c.copy(b.p).addScaledVector(_d, h.t); _e.copy(h.n);
        const prop = h.prop;
        if (b.kind === 'rocket') { b.p.copy(_c).addScaledVector(_e, .08); blowRocket(b); continue; }
        fx('impact', h.surface, _c, _e, _d, .8, prop);
        if (prop && call('phys', 'hit', prop, _c, _d, 3, 1, 'enemy')?.through) { b.p.copy(_c).addScaledVector(_d, .03); continue; }
        b.p.copy(_c); b.alive = false; fx('sparks', _c, _e, _d); say('boltHit', _c);
        continue;
      }
      _a.copy(b.p); b.p.addScaledVector(b.v, dt);
      let gone = false;
      for (const u of units) {
        if (!u.alive || u.team !== 'ally' || near(_a, b.p, chest(u, _b)) > DEF[u.type].r) continue;
        if (b.kind === 'rocket') blowRocket(b); else { b.alive = false; say('boltHit', b.p); hurt(u, 1, b.p, _d, 'body', 'enemy'); }
        gone = true; break;
      }
      if (gone) continue;
      _b.copy(head); _b.y -= .45;
      const dh = near(_a, b.p, head);
      if (dh < .2 || near(_a, b.p, _b) < .24) {
        if (b.kind === 'rocket') blowRocket(b); else { b.alive = false; fx('sparks', b.p, _d, _d); say('boltHit', b.p); }
        ctx.hurtPlayer?.(1, b.from); continue;
      }
      if (!b.passed && dh < 1.3 && b.v.dot(_e.subVectors(head, b.p)) < 0) { b.passed = true; say('whoosh', b.p); }
      if (b.life <= 0) { if (b.kind === 'rocket') blowRocket(b); else { b.alive = false; say('endOrb', b.p); } }
    }
    fx('bolts', bolts);
    return live;
  }
  function popBolt(i) {
    const b = bolts[i]; if (!b?.alive) return false;
    b.alive = false; say('boltPop', b.p);
    if (b.kind === 'rocket') ctx.explode?.({p: b.p, r: 1.2, dmg: 1, force: 4, team: 'player', size: .55}); else fx('sparks', b.p, UP, UP);
    fx('light', b.p, 0xffa040, 6, 3, .12);
    return true;
  }
  function sphere(o, d, c, r, max) { _los.subVectors(o, c); const b = _los.dot(d), h = b * b - _los.lengthSq() + r * r; if (h < 0) return -1; const t = -b - Math.sqrt(h); return t > 0 && t < max ? t : -1; }
  const BOLT = {t: 0, i: 0, p: V()};
  function rayBolt(o, d, max = 60) {
    let best = -1, bt = max;
    for (let i = 0; i < bolts.length; i++) { if (!bolts[i].alive) continue; const t = sphere(o, d, bolts[i].p, bolts[i].r, bt); if (t >= 0) { bt = t; best = i; } }
    if (best < 0) return null;
    BOLT.t = bt; BOLT.i = best; BOLT.p.copy(o).addScaledVector(d, bt);
    return BOLT;
  }

  // ---------------------------------------------------------------- bullets that meet units
  const RAY = {t: 0, unit: null, zone: '', bone: '', p: V()};
  const centre = (u, h) => world(u, u.rig.point(h.i, h.off, h.c));
  const blocks = (x, z, pad) => units.some(u => u.alive && u.team === 'enemy' && u.type !== 'drone' && Math.hypot(u.root.position.x - x, u.root.position.z - z) < pad + .2);
  const enemiesNear = (p, r, n) => units.filter(u => u.alive && u.team === 'enemy' && u.root.position.distanceTo(p) < r + 2).map(u => chest(u, V())).filter(c => c.distanceTo(p) < r).sort((a, b) => a.distanceTo(p) - b.distanceTo(p)).slice(0, n);
  function ray(o, d, max = 60, ignoreTeam = '', aimed = true) {
    let bt = max; RAY.unit = null;
    for (const u of units) {
      if (!u.alive || u.team === ignoreTeam) continue;
      const def = DEF[u.type]; _f.copy(u.root.position); _f.y += def.aim;
      const along = _g.subVectors(_f, o).dot(d); if (along < -def.big * 1.4 || along - def.big * 1.4 > bt) continue;
      const miss = _g.addScaledVector(d, -along).length();
      if (aimed && miss < 1.3 && along < max + 1 && u.type === 'soldier') u.sup = Math.min(1.5, u.sup + .3);  // a near miss: head down. ctx.fire calls this for every bullet
      if (miss > def.big * 1.35) continue;
      for (const h of u.hit) {
        if (u.rig.bones[h.i].cut) continue;
        const t = sphere(o, d, centre(u, h), h.r, bt);
        if (t >= 0) { bt = t; RAY.unit = u; RAY.zone = h.zone; RAY.bone = h.bone; }
      }
    }
    const fl = air?.ray(o, d, bt, ignoreTeam); if (fl && fl.t < bt) return fl;
    if (!RAY.unit) return null;
    RAY.t = bt; RAY.p.copy(o).addScaledVector(d, bt);
    return RAY;
  }
  const _ax = V(), _inv = Q(), _hd = V(), _hp = V();
  const friends = (team, u) => u.team === team || u.team === 'ally' && team === 'player';
  function hurt(u, dmg, p, dir, zone = 'body', team = 'player', bone = '') {
    if (u?.air) return air.hurt(u, dmg, p, dir, zone, team, bone);
    if (!u?.alive || !(dmg > 0)) return false;
    _hd.copy(dir || UP); _hp.copy(p || u.root.position);
    const ally = friends(team, u);
    // the bone that was hit is knocked round its joint, the torso takes the rest
    const bi = u.rig.bones.findIndex(b => b.b.name === bone); _ax.crossVectors(UP, _hd).applyQuaternion(_inv.copy(u.root.quaternion).invert()).normalize();
    if (_ax.lengthSq() > .5) { const s = (u.type === 'boss' ? .8 : u.type === 'walker' ? 2.2 : 4) * Math.min(1.6, .5 + dmg * .5) * (ally ? .3 : 1); if (bi >= 0) u.rig.kick(bi, _ax, s); if (u.man) u.rig.kick(u.man.torso, _ax, s * .5); }
    if (ally) return false;
    const back = _hd.dot(_c.set(Math.sin(u.root.rotation.y), 0, Math.cos(u.root.rotation.y))) > .2;
    let k = zone === 'head' ? 3 : 1;
    if (u.type === 'boss') k = bossHit(u, zone, back, dmg, bi); else if (u.type === 'tank') k = tankHit(u, zone, dmg, bone);
    u.hp -= dmg * k; u.flinch = Math.max(u.flinch, .3); u.sup = Math.min(1.5, u.sup + .5);
    u.vel.addScaledVector(_hd, u.type === 'drone' || u.type === 'medic' ? 1.5 : u.man && u.type === 'soldier' ? .35 : .1);
    fx('sparks', _hp, _e.copy(_hd).negate(), _hd); say('metal', _hp, u.type === 'walker' || u.type === 'boss');
    const mine = team === 'player';
    if (mine && G.state === 'play' && k >= .5) ctx.addScore?.(k >= 3 ? 30 : 10);
    if (u.hp > 0 && u.type !== 'boss' && bi >= 0) shotOff(u, bi, dmg, zone, team);
    if (u.hp <= 0) { kill(u, team, k >= 3 && zone === 'head' ? 'head' : zone === 'blast' || u.hp < -6 ? 'burst' : 'fall', bi); }
    return true;
  }
  function shotOff(u, bi, dmg, zone, team) {
    if (zone !== 'limb') return;
    const n = groupOf(u.rig.bones[bi].b.name.replace(/^[a-z]+_/, '')), key = n.replace(/^fore/, 'arm').replace(/^shin/, 'leg').replace(/^thigh/, 'leg');
    u.limb[key] = (u.limb[key] || 0) + dmg;
    const need = {drone: .9, crawler: .9, medic: 2, soldier: 1.9, walker: 3.9}[u.type] ?? 1e9;
    if (u.limb[key] < need || u.lost[key]) return;
    if (u.type === 'drone' || u.type === 'medic') { u.lost[key] = true; cut(u, n, 3); kill(u, team, 'spin'); return; }
    if (u.type === 'soldier' || u.type === 'walker') {
      u.lost[key] = true;
      cut(u, key.startsWith('leg') ? (/^shin/.test(n) ? n : 'thigh' + key.slice(-1)) : /^fore/.test(n) && u.type === 'soldier' ? n : 'arm' + key.slice(-1), 1.6);
      if (key.startsWith('leg')) { if (u.type === 'walker') { u.hp = 0; return; } u.legless = true; drop(u); }
      else if (u.type === 'walker') { if (u.lost.armA && u.lost.armB) u.hp = 0; }
      else if (key === 'armB') { u.unarmed = true; if (u.man.rifle >= 0 && u.rig.has(u.rig.bones[u.man.rifle].b.name.replace(/^[a-z]+_/, ''))) cut(u, u.rig.bones[u.man.rifle].b.name.replace(/^[a-z]+_/, ''), .8); drop(u); }
    }
  }
  const drop = u => { fx('hideBeam', 'u' + u.id); glow(u, 1); u.state = 'broken'; u.t = 0; u.path = null; u.moving = false; u.spot = null; };
  // a part leaves the body: its bones move into a holder with the part's own box, and the physics takes it from there
  const _w = V(), _w2 = V();
  function cut(u, name, speed, burst = null) {
    const part = u.parts.find(p => p.n === name); if (!part || u.rig.bones[part.i].cut) return;
    const o = u.rig.bones[part.i], up = o.up;
    u.root.updateMatrixWorld(true);
    part.w.position.copy(world(u, u.rig.point(part.i, part.c, _w))); part.w.quaternion.copy(u.root.quaternion).multiply(o.D); part.w.scale.setScalar(1);
    scene.add(part.w); part.w.updateMatrixWorld(true); part.w.attach(o.b);
    for (const b of u.rig.bones) if (b === o || b.up >= 0 && u.rig.bones[b.up].cut) b.cut = true;
    _w2.copy(u.vel);
    if (burst) _w2.add(_w.subVectors(part.w.position, burst).normalize().multiplyScalar(speed * range(.6, 1.3))); else _w2.add(_w.set(range(-1, 1), range(.4, 1.2), range(-1, 1)).multiplyScalar(speed));
    _w2.y += speed * .35; _w2.add(u.blast);
    const vol = part.size.x * part.size.y * part.size.z;
    part.h = call('phys', 'body', part.w, {shape: 'box', size: [part.size.x * .9, part.size.y * .9, part.size.z * .9], mass: clamp(vol * 1400, .3, 60), vel: _w2.clone(), spin: V(range(-1, 1), range(-1, 1), range(-1, 1)).multiplyScalar(speed * 2.2), surface: 'metal', life: 40}) ?? null;
    for (const m of [...u.hi, ...u.lo]) m.frustumCulled = false;  // its parts are not where the unit is any more
    if (u.alive && up >= 0) { u.stubs.push({i: up, off: o.r}); fx('sparks', part.w.position, UP, UP); say('metal', part.w.position, false); }
  }
  function release(u) {  // off the living: its place, its beams, its sounds
    if (u.slot >= 0) { fx('shadow', u.slot, u.root.position, 0); call('phys', 'kinematic', 'unit' + u.slot, null, 0); slots[u.slot] = null; u.slot = -1; }
    if (u.type === 'tank') { u.sfx?.stop?.(); u.sfx = null; }
    fx('hideBeam', 'u' + u.id); u.spot = null; u.sfx?.set?.(u.root.position, 0, 1); if (u.sfx) { hums.push(u.sfx); u.sfx = null; }
    if (u.tgt && !u.tgt.player) u.tgt.eyes = Math.max(0, u.tgt.eyes - 1); u.tgt = null;
    for (const o of units) if (o.tgt === u) { o.tgt = null; o.sees = false; o.thinkT = Math.min(o.thinkT, .15); }
  }
  function kill(u, by = 'world', how = 'fall', bi = -1) {
    if (!u.alive) return;
    u.alive = false; u.hp = 0; release(u);
    if (u.team === 'enemy') {
      stats.killsBy[by === 'player' ? 'player' : by === 'ally' ? 'ally' : 'world']++;
      if (G.state === 'play') { G.kills = (G.kills || 0) + 1; if (by === 'player') ctx.addScore?.(DEF[u.type].score); if (by !== 'self') ctx.addScrap?.(DEF[u.type].scrap); }
    } else stats.lost++;
    glow(u, 1); u.how = how; u.dying = 1; u.t = 0;
    if (how === 'head' && u.type !== 'boss') cut(u, 'head', 2.6);
    if (u.type === 'drone' || u.type === 'medic') { if (how === 'spin' || how !== 'burst' && rnd() < .5) { spinDown(u); return; } wreck(u, 3); }
    else if (u.type === 'crawler') { wreck(u, 3.2); ctx.explode?.({p: chest(u, _a), r: 1.5, dmg: 1.2, force: 4, team: by === 'ally' ? 'ally' : 'player', size: .6}); }
    else if (u.type === 'tank') { ctx.explode?.({p: chest(u, _a).clone(), r: 4.5, dmg: 3, force: 12, team: by === 'ally' ? 'ally' : 'player', size: 1.6}); wreck(u, 4); }
    else if (u.type === 'turret' || how === 'burst') wreck(u, 3);
    // soldiers, walkers and the boss fold up first: see dying()
  }
  function spinDown(u) { u.dying = 1; u.how = 'spin'; u.t = 0; u.spin = 4; say('servo', u.root.position); }
  function wreck(u, speed) {
    chest(u, _a); const c = _a.clone(), size = {walker: 1.3, boss: 2.4, turret: 1, tank: 3, soldier: u.how === 'burst' ? .6 : .32, drone: .5, medic: .55}[u.type] || .5;
    u.U.uDead.value = 1; u.U.uFloor.value = -99;
    if (u.type === 'tank') { for (const n of ['hatch', 'wheelA1', 'wheelB3', 'yaw']) if (u.rig.has(n)) cut(u, n, n === 'yaw' ? 4 : 5, _w.copy(c).setY(c.y - 1.4).clone()); }  // the turret is thrown off, the hull stays and burns
    else for (const p of [...u.parts].sort((a, b) => b.i - a.i)) cut(u, p.n, speed, c);  // from the tips inward, so that every part leaves alone
    u.dying = 0; u.wreck = u.type === 'tank' ? 26 : 14; u.stubs.length = 0;
    call('phys', 'debris', c, UP, 'metal', Math.ceil(size * 6), 3.5);
    if (u.type === 'tank') fx('plume', _b.copy(c).setY(c.y + .3).clone(), 22, 1.2);
    fx('explosion', c, size); if (ctx.sound?.boom) say('boom', c, size); else say('explode', c, size);
    fx('smoke', c, .5 * size + .3); if (u.type === 'walker' || u.type === 'boss') fx('fire', _b.copy(c).setY(floorAt(c) + .05), 5, .5 * size);
  }
  function bury(u) {
    for (const p of u.parts) { if (p.h) { call('phys', 'remove', p.h); p.h = null; } p.w.removeFromParent(); }
    u.rig.reset(); u.root.visible = false; u.wreck = u.dying = 0; u.alive = false; u.state = 'off';
    for (const m of [...u.hi, ...u.lo]) m.frustumCulled = true;
  }
  function dying(u, dt) {
    u.t += dt;
    if (u.how === 'spin') {  // a rotor is gone: it spirals down, faster and faster, and breaks on whatever it meets
      u.spin = Math.min(22, u.spin + 14 * dt); u.root.rotation.y += u.spin * dt; u.root.rotation.z = lerp(u.root.rotation.z, .5, 2 * dt); u.root.rotation.x = Math.sin(u.t * 9) * .25;
      u.vel.x += Math.sin(u.t * 6) * 5 * dt; u.vel.z += Math.cos(u.t * 6) * 5 * dt; u.vel.y -= 4.6 * dt;
      rotors(u, dt);
      const len = u.vel.length() * dt + .16, h = call('phys', 'ray', u.root.position, _d.copy(u.vel).normalize(), len, SOLID);
      if (h || u.root.position.y < floorAt(u.root.position) + .12 || u.t > 5) { if (h?.prop) call('phys', 'hit', h.prop, _c.copy(u.root.position), _d, 6, 1, 'enemy'); u.vel.multiplyScalar(.3); wreck(u, 2.4); return; }
      u.root.position.addScaledVector(u.vel, dt); u.rig.settle(dt); u.rig.apply();
      if (frame % 3 === 0) fx('smoke', u.root.position, .16); if (frame % 9 === 0) fx('sparks', u.root.position, UP, UP);
      return;
    }
    // the knees give way, then it comes apart where it lies
    const T0 = u.type === 'boss' ? 2.2 : u.type === 'walker' ? .8 : .5;
    u.crumple = Math.min(1, u.t / T0) ** 1.6; u.vel.multiplyScalar(Math.max(0, 1 - 4 * dt)); u.moving = false;
    if (u.type === 'boss' && frame % 12 === 0) { chest(u, _a); _a.x += range(-.6, .6); _a.y += range(-.8, .6); fx('explosion', _a, .5); say('explode', _a, .7); }
    if (u.prone > .5 || u.t >= T0) { wreck(u, u.type === 'soldier' ? 1.1 : 2.2); return; }
    pose(u, dt);
  }
  const floorAt = p => OUT ? gy(p.x, p.z) : p.z > EDGE ? (Math.abs(p.x) < BAR.half_width && p.z < BAR.back_z ? BAR.top : L.floors.dock) : FLOOR;

  function explode(p, r = 3, dmg = 4, force = 9, team = 'player') {
    if (!Number.isFinite(p?.x + p?.y + p?.z) || !(r > 0)) return;
    air?.explode(p, r, dmg, force, team);
    for (const u of units) {
      if (!u.alive || u.rise > 0) continue;
      const d = chest(u, _a).distanceTo(p) - DEF[u.type].r * .6; if (d > r) continue;
      let k = Math.sqrt(1 - Math.max(0, d) / r);
      if (!clear(_b.copy(p).addScaledVector(UP, .1), _a, .3)) k *= .35;  // cover helps
      const ally = friends(team, u); if (ally && team !== 'enemy') k = 0; else if (ally) k *= .4;
      _d.subVectors(_a, p).normalize(); _d.y += .35;
      u.blast.copy(_d).multiplyScalar(force * .35 * k); if (u.type !== 'boss' && u.type !== 'turret') u.vel.addScaledVector(_d, force * .12 * k);
      if (k > 0) { _e.copy(_d).normalize(); const dir = _e.clone(), at = _a.clone(); if (ally) { u.hp -= dmg * k; if (u.hp <= 0) kill(u, 'world', 'burst'); } else hurt(u, dmg * k, at, dir, 'blast', team); }
      if (u.alive) u.blast.set(0, 0, 0);
    }
    for (const b of bolts) if (b.alive && b.p.distanceTo(p) < r * .6) { b.alive = false; say('endOrb', b.p); }
  }

  // ---------------------------------------------------------------- walking: one path search per frame, corners pulled tight, never into a wall
  function go(u, x, z, crowd = false) { u.goal.set(x, gy(x, z), z); u.path = null; u.wantPath = crowd ? 2 : 1; u.moving = true; }
  function searchPaths() {
    for (let k = 0; k < units.length; k++) {
      const u = units[(k + frame) % units.length];
      if (!u.alive || !u.wantPath || u.entering) continue;
      const n = navOf(u), p = u.root.position, crowd = u.wantPath === 2, s0 = n.searches;
      if (crowd) for (const o of units) if (o !== u && o.alive && o.type !== 'drone' && o.type !== 'medic' && !o.moving) mark(n, o.root.position, .5, 1);
      u.path = n.find(p.x, p.z, u.goal.x, u.goal.z, crowd); u.pi = 0; u.wantPath = 0;
      if (crowd) n.occ.fill(0);
      if (!u.path) { u.moving = false; u.state === 'walk' && (u.state = 'aim'); }
      if (n.searches > s0) return;  // a cached path is free, a search is the whole frame's budget
    }
  }
  function mark(n, p, r, v) { const k = Math.ceil(r / n.cell), c = n.at(p.x, p.z); if (c < 0) return; const i = c % n.w, j = Math.floor(c / n.w); for (let b = -k; b <= k; b++) for (let a = -k; a <= k; a++) if (i + a >= 0 && i + a < n.w && j + b >= 0 && j + b < n.h) n.occ[(j + b) * n.w + i + a] = v; }
  const _mv = V();
  function follow(u, dt, speed) {  // -> true when it has arrived
    const p = u.root.position, def = DEF[u.type];
    _mv.set(0, 0, 0);
    let done = !u.moving;
    if (u.moving && (u.path || u.entering)) {
      const last = u.entering || u.pi * 2 >= u.path.length - 2;
      const tx = u.entering ? u.goal.x : u.path.length ? u.path[u.pi * 2] : p.x, tz = u.entering ? u.goal.z : u.path.length ? u.path[u.pi * 2 + 1] : p.z, d = Math.hypot(tx - p.x, tz - p.z);
      if (d < (u.entering ? .45 : last ? .09 : .28)) { if (!last) u.pi++; else if (u.entering) { u.entering = false; done = true; } else { u.moving = false; done = true; } }
      else _mv.set((tx - p.x) / d, 0, (tz - p.z) / d).multiplyScalar(Math.min(speed, last ? Math.max(.25, d * 3.2) : speed));
    }
    // keep apart: whoever stands still is walked around
    if (u.type !== 'tank') for (const o of units) {
      if (o === u || !o.alive || o.type === 'drone' || o.type === 'medic') continue;
      const dx = p.x - o.root.position.x, dz = p.z - o.root.position.z, d = Math.hypot(dx, dz), room = (def.r + DEF[o.type].r) * (u.moving ? 1 : .8);
      if (d < room && d > .001) { const k = (1 - d / room) * 2.4; _mv.x += dx / d * k; _mv.z += dz / d * k; if (u.moving && o.moving) { _mv.x -= dz / d * k * .5; _mv.z += dx / d * k * .5; } }
    }
    const a = Math.min(1, (u.type === 'soldier' ? 7 : u.type === 'crawler' ? 12 : 3.5) * dt);  // mass: it takes time to start and to stop
    u.vel.x += (_mv.x - u.vel.x) * a; u.vel.z += (_mv.z - u.vel.z) * a; u.vel.y = 0;
    if (Math.abs(u.vel.x) + Math.abs(u.vel.z) < .004) { u.vel.x = u.vel.z = 0; }
    const n = navOf(u), nx = p.x + u.vel.x * dt, nz = p.z + u.vel.z * dt;
    if (u.entering || n.ok(nx, nz) || !n.ok(p.x, p.z)) {
      if (!u.entering && !n.ok(p.x, p.z)) { const c = n.nearest(p.x, p.z); p.x = toward(p.x, n.x(c), .8 * dt); p.z = toward(p.z, n.z(c), .8 * dt); } else { p.x = nx; p.z = nz; }
    } else if (n.ok(nx, p.z)) { p.x = nx; u.vel.z = 0; } else if (n.ok(p.x, nz)) { p.z = nz; u.vel.x = 0; } else u.vel.set(0, 0, 0);
    // stuck: no ground gained for a second. Look for a way round the others, then give the place up
    if (u.moving && !u.wantPath) {
      u.stuckT += dt;
      if (u.stuckT > 1.1) {
        if (u.stuckP.distanceTo(p) < .18) {
          u.stuckN++; stats.stuck++;
          if (u.stuckN > 2) {
            u.stuckN = 0; u.moving = false; u.gaveUp = true; done = true;
            if (u.entering) { const c = n.nearest(p.x, p.z); if (c >= 0) { p.x = n.x(c); p.z = n.z(c); p.y = gy(p.x, p.z); } u.entering = false; }
          } else if (!u.entering) go(u, u.goal.x, u.goal.z, true);
        } else u.stuckN = 0;
        u.stuckT = 0; u.stuckP.copy(p);
      }
    } else { u.stuckT = 0; u.stuckP.copy(p); }
    return done;
  }
  function turn(u, x, z, dt, rate) {
    const p = u.root.position, d = wrap(Math.atan2(x - p.x, z - p.z) - u.root.rotation.y), want = clamp(d * 6, -rate, rate);
    u.yawV += (want - u.yawV) * Math.min(1, 10 * dt); u.root.rotation.y = wrap(u.root.rotation.y + u.yawV * dt);
    return Math.abs(d);
  }

  // ---------------------------------------------------------------- places to fight from
  function judge(c, target, tp) {  // is this cover any good against that point: hidden on the knee, and a way to shoot past it
    const key = target.player ? 'p' + Math.round(tp.x * 2) + '_' + Math.round(tp.z * 2) : Math.round(tp.x) + '_' + Math.round(tp.z) + '_' + Math.round(tp.y), old = c.eval.get(key);
    if (old && time - old.at < 6) return old;
    if (c.eval.size > 24) c.eval.clear();
    const r = {at: time, ok: false, stand: false, x: c.p.x, z: c.p.z}; c.eval.set(key, r);
    _a.copy(c.p); _a.y = c.p.y + .75; if (clear(_a, tp, .3)) return r;
    _a.y = c.p.y + 1.42; if (clear(_a, tp, .3)) { r.ok = r.stand = true; return r; }
    const dx = tp.x - c.p.x, dz = tp.z - c.p.z, l = Math.hypot(dx, dz) || 1;
    for (const s of [.5, -.5, .85, -.85]) {
      const x = c.p.x - dz / l * s, z = c.p.z + dx / l * s; if (!nav.line(c.p.x, c.p.z, x, z)) continue;
      _a.set(x, gy(x, z) + 1.25, z); if (clear(_a, tp, .3)) { r.ok = true; r.x = x; r.z = z; return r; }
    }
    return r;
  }
  const cand = [];
  function pickPlace(u) {
    const enemy = u.team === 'enemy', p = u.root.position, tp = _hp;
    let tgt = u.tgt; if (tgt) chest(tgt, tp); else tp.set(0, .8, -11);
    if (enemy && (!tgt || !tgt.player && rnd() < .5)) { tgt = PLAYER; chest(PLAYER, tp); }
    const T0 = tgt || {player: false};
    cand.length = 0;
    for (const c of COVER) {
      let taken = false;
      for (const o of units) if (o !== u && o.alive && o.type !== 'drone' && o.type !== 'medic' && ((o.spot?.c === c) || Math.hypot(o.root.position.x - c.p.x, o.root.position.z - c.p.z) < .7)) { taken = true; break; }
      if (taken) continue;
      const d = Math.hypot(c.p.x - p.x, c.p.z - p.z), dh = Math.hypot(c.p.x - head.x, c.p.z - head.z); let s;
      if (enemy) {
        const want = OUT ? Math.max(9, (u.role === 'push' ? 22 : u.role === 'flank' ? 24 : 30) - (u.moves || 0) * 6) : Math.max(3.8, (u.role === 'push' ? 6 : u.role === 'flank' ? 6.5 : 9) - u.cycles * .8), side = Math.abs(Math.atan2(c.p.x, -c.p.z));
        s = -Math.abs(dh - want) * 1.2 - d * .35 + (u.role === 'flank' ? side * 3.5 * (Math.sign(c.p.x) === u.flank ? 1 : -.5) : 0) + rnd() * 1.5 - (u.spot?.c === c ? 2 : 0) - (dh < 3.2 ? 6 : 0);
      } else { const o = Math.hypot(c.p.x - orderP.x, c.p.z - orderP.z); if (o > (OUT ? 9 : 4.2)) continue; s = -o * 1.3 - d * .1 - (Math.abs(c.p.x) < .9 ? 2 : 0) + rnd() * .5; }
      cand.push({c, s: s + (c.side === u.team ? 1.5 : 0)});
    }
    cand.sort((a, b) => b.s - a.s);
    for (let i = 0; i < Math.min(5, cand.length); i++) {
      const j = judge(cand[i].c, T0, tp); if (!j.ok) continue;
      u.spot = {c: cand[i].c, x: cand[i].c.p.x, z: cand[i].c.p.z, px: j.x, pz: j.z, stand: j.stand}; go(u, u.spot.x, u.spot.z); return;
    }
    // no good cover left: an open place, spread out around the point, down on the knee
    for (let i = 0; i < 14; i++) {
      const a = range(0, 6.283), r = enemy ? (OUT ? range(12, 28) : range(5, 9.5)) : range(.6, OUT ? 5 : 3), x = enemy ? head.x + Math.sin(a) * r : orderP.x + Math.sin(a) * r * 1.3, z = enemy ? head.z - Math.abs(Math.cos(a)) * r : orderP.z + Math.cos(a) * r;
      if (!nav.ok(x, z) || !enemy && Math.abs(x) < .7) continue;
      let full = false; for (const o of units) if (o !== u && o.alive && Math.hypot((o.spot?.x ?? o.root.position.x) - x, (o.spot?.z ?? o.root.position.z) - z) < 1) full = true;
      if (full) continue;
      _a.set(x, gy(x, z) + 1, z); if (tgt && i < 10 && !clear(_a, tp, .3)) continue;
      u.spot = {c: null, x, z, px: x, pz: z, stand: false}; go(u, x, z); return;
    }
    const c = nav.nearest(enemy ? range(-4, 4) : orderP.x + range(-1.5, 1.5), enemy ? (OUT ? range(-28, -14) : range(-9, -5)) : orderP.z + range(-1, 1)); u.spot = {c: null, x: nav.x(c), z: nav.z(c), px: nav.x(c), pz: nav.z(c), stand: false}; go(u, u.spot.x, u.spot.z);
  }

  // ---------------------------------------------------------------- the soldier, on either side
  function stepSoldier(u, dt) {
    const enemy = u.team === 'enemy', p = u.root.position;
    u.t += dt; u.sup = Math.max(0, u.sup - dt * .55); u.hold += dt;
    if (enemy && LINE && !u.entering && !u.unarmed && !u.legless && u.state !== 'rush' && (u.age += dt) > 60) rush(u);
    const speed = DEF.soldier.speed * (u.flinch > 0 ? .35 : 1) * (enemy ? 1 + D.n * .03 : 1.05) * (OUT && (u.state === 'rush' || /move|enter/.test(u.state)) ? 1.6 : 1);
    let lookX = p.x + Math.sin(u.root.rotation.y), lookZ = p.z + Math.cos(u.root.rotation.y);
    const tgt = u.tgt; if (tgt) { chest(tgt, _hp); lookX = _hp.x; lookZ = _hp.z; aimAt(u, _hp, dt, enemy ? 5 : 6); } else { _hp.set(p.x, .7, p.z - 6); aimAt(u, _hp, dt, 3); if (!enemy) lookX = p.x, lookZ = p.z - 5; }
    const arrived = follow(u, dt, u.legless ? .32 : speed);
    const run = u.moving && Math.hypot(u.vel.x, u.vel.z) > .25;
    if (u.legless) u.prone = Math.min(1, u.prone + dt * 2.4);
    let raise = 0;
    switch (u.state) {
      case 'enter': if (arrived) { think(u); u.state = 'move'; pickPlace(u); u.t = 0; } break;
      case 'move':
        u.kneelTo = 0; raise = .35;
        if (arrived) { u.gaveUp = false; u.state = 'hide'; u.t = 0; u.cool = range(.4, 1.1); if (rnd() < .3) say('unitVoice', 'soldier', p); }
        break;
      case 'rush': u.kneelTo = 0; raise = .5; if (arrived) { u.gaveUp = false; rush(u); } break;
      case 'hide': {
        u.kneelTo = 1; raise = .15;
        if (u.salute > 0) { u.salute -= dt; u.kneelTo = 0; raise = 0; u.t = 0; break; }
        if (!u.spot) { u.state = 'move'; pickPlace(u); u.t = 0; break; }  // fresh from the lift
        if (u.t > u.cool + u.sup * .9 && tgt && (enemy ? G.state === 'play' : true)) {
          const s = u.spot; chest(tgt, _hp); _a.set(s ? s.px : p.x, gy(s ? s.px : p.x, s ? s.pz : p.z) + (s?.stand ? 1.42 : 1.2), s ? s.pz : p.z);
          if (clear(_a, _hp, .35)) { u.state = 'peek'; u.t = 0; u.blind = 0; if (s && (s.px !== s.x || s.pz !== s.z)) go(u, s.px, s.pz); }
          else { u.t = 0; u.cool = range(.5, 1); u.thinkT = 0; if (++u.blind > 1) { u.blind = 0; u.state = 'move'; pickPlace(u); } }
        } else if (u.t > 5 && enemy && !tgt) { u.state = 'move'; pickPlace(u); u.t = 0; }
        break;
      }
      case 'peek':
        u.kneelTo = u.spot && !u.spot.stand && u.spot.c === null ? 1 : u.spot?.stand ? 0 : .15; raise = 1;
        if (!tgt) { back(u); break; }
        if (u.sup > 1 && u.t < .6 && rnd() < dt * 4) { back(u); break; }  // pinned down
        if (u.t > .55 && u.aimK > .9 && !u.moving && aimed(u) < .12) {
          if (!clear(chest(u, _a), _hp, .35)) { back(u); u.blind++; break; }
          if (tgt.player) { if (mayTelegraph(u)) { u.state = 'tele'; u.t = 0; say('charge', p, D.tele); } else if (u.t > 3.2) back(u); }
          else { u.state = 'burst'; u.t = 0; u.burst = 0; u.rounds = enemy ? 4 : 4; }
        } else if (u.t > 4) back(u);
        break;
      case 'tele':
        raise = 1; u.kneelTo = u.spot?.c === null ? 1 : u.spot?.stand ? 0 : .15;
        if (!tgt || !tgt.player || u.flinch > .25) { fx('hideBeam', 'u' + u.id); glow(u, 1); back(u); break; }  // a hit spoils the aim: shooting first pays
        laser(u, 0, u.t / D.tele);
        if (u.t > D.tele) { u.state = 'burst'; u.t = 0; u.burst = 0; u.rounds = D.n > 4 ? 3 : 2; fx('hideBeam', 'u' + u.id); glow(u, 1); }
        break;
      case 'burst': {
        raise = 1;
        if (!tgt) { back(u); break; }
        const gap = tgt.player ? .26 : .13;
        if (u.t > u.burst * gap) {
          if (tgt.player) boltAt(u, 0, u.shots++ < 1); else if (!shoot(u, 0, enemy ? .035 : .03, enemy ? .55 : .34)) { u.burst += 1; }
          if (++u.burst >= u.rounds) { u.cycles += .5; back(u); }
        }
        break;
      }
      case 'broken': broken(u, dt, arrived, _hp); raise = u.unarmed ? 0 : 1; break;
      default: u.state = 'move'; pickPlace(u);
    }
    // in cover for long enough: move up, or round the side, while the others keep shooting
    if (enemy && u.state === 'hide' && u.cycles >= 1.5 && u.sup < .4) { u.cycles = 0; u.moves = (u.moves || 0) + 1; u.role = rnd() < .45 ? 'push' : 'flank'; if (LINE && u.moves > 2) rush(u); else { u.state = 'move'; pickPlace(u); u.t = 0; } }
    if (u.state !== 'tele') { u.aimK = toward(u.aimK, raise, dt * 4.5); } else u.aimK = toward(u.aimK, 1, dt * 5);
    u.kneel = toward(u.kneel, run ? 0 : u.kneelTo, dt * 3.4);
    if (run && (u.state === 'move' || u.state === 'rush')) turn(u, p.x + u.vel.x, p.z + u.vel.z, dt, 6); else if (!u.legless || u.state === 'broken') turn(u, lookX, lookZ, dt, u.legless ? 1.5 : 5);
    p.y = gy(p.x, p.z);
  }
  // over the last stretch: at the line it is lost to the defenders, see step()
  function rush(u) { fx('hideBeam', 'u' + u.id); glow(u, 1); u.spot = null; u.state = u.type === 'soldier' ? 'rush' : 'walk'; u.t = 0; const n = navOf(u); let c = -1; for (let k = 0; k < 9 && (c < 0 || n.z(c) < LINE.z); k++) c = n.nearest(clamp(u.root.position.x * .6 * (1 - k / 8) + range(-3, 3), -12, 12), LINE.z + .3); if (c >= 0) go(u, n.x(c), n.z(c)); }  // a place on the line itself, not short of it
  function back(u) { u.state = 'hide'; u.t = 0; u.cool = (u.team === 'enemy' ? range(.9, 1.9) * (1.25 - D.n * .05) : range(1, 1.9)); const s = u.spot; if (s && (s.px !== s.x || s.pz !== s.z)) go(u, s.x, s.z); }
  // no rifle: it runs at the barricade and blows itself up. No leg: it lies and crawls, still shooting, and runs dry
  function broken(u, dt, arrived, tp) {
    const p = u.root.position; u.kneelTo = 0; u.hp -= dt * (u.legless ? .11 : .04);
    if (u.hp <= 0) { kill(u, 'player', 'fall'); return; }
    if (u.team === 'ally') { if (u.unarmed && !u.moving && !u.gaveUp && u.t > 1) { u.t = 0; go(u, BAY.x + range(-.8, .8), BAY.z + range(.6, 1.2)); } if (!u.unarmed && u.tgt && u.t > 1.6) { u.t = 0; shoot(u, 0, .05, .34); } return; }
    if (u.unarmed) {
      if (LINE && !u.moving && !u.arm && p.distanceTo(head) > 3.1) { const s = u.state; rush(u); u.state = s; } else if (!u.moving && !u.arm) { if (p.distanceTo(head) > 3.1) { const x = clamp(p.x, -1.1, 1.1); go(u, x, EDGE - .45); if (arrived && Math.abs(p.z - EDGE) < 1) u.arm = .01; } else u.arm = .01; }
      if (u.arm) { u.arm += dt; glow(u, 1 + 3 * (Math.sin(u.arm * 30) > 0)); if (Math.floor(u.arm * 9) !== Math.floor((u.arm - dt) * 9)) say('beep', p, 3000); if (u.arm > 1.5) { chest(u, _a); const at = _a.clone(); kill(u, 'self', 'burst'); ctx.explode?.({p: at, r: 2.8, dmg: 3, force: 7, team: 'enemy', size: 1}); if (G.state === 'play' && at.distanceTo(head) < 2.1) ctx.hurtPlayer?.(1, at); } }
      return;
    }
    if (!u.tgt) return;
    if (!u.moving && u.t > .5 && u.t < .6 && p.distanceTo(head) > (OUT ? 12 : 5)) go(u, lerp(p.x, 0, .3), p.z + 1.4);
    if (u.t > 2.4 && u.prone > .9 && clear(muzzle(u, 0, _a), tp, .35)) {
      if (!u.tgt.player) { u.t = 0; shoot(u, 0, .06, .5); }
      else if (u.aiming) { u.aiming += dt; laser(u, 0, u.aiming / D.tele); if (u.aiming > D.tele) { u.aiming = 0; u.t = 0; fx('hideBeam', 'u' + u.id); glow(u, 1); boltAt(u, 0, false); } }
      else if (attackers() < 2 && G.state === 'play') u.aiming = .01;
    }
  }
  function aimAt(u, p, dt, rate) { if (u.fresh) { u.aimW.copy(p); u.fresh = false; } u.aimW.lerp(p, 1 - Math.exp(-rate * dt)); }
  function aimed(u) { if (!u.tgt) return 9; chest(u.tgt, _b); chest(u, _a); return _b.sub(_a).angleTo(_c.subVectors(u.aimW, _a)) + Math.max(0, Math.abs(wrap(Math.atan2(_b.x, _b.z) - u.root.rotation.y)) - .7); }
  function laser(u, k, t) { muzzle(u, k, _a); _b.copy(head); _b.y -= .1; if (clear(_a, _b, .1)) fx('beam', 'u' + u.id, _a, _b.addScaledVector(_c.subVectors(_a, _b).normalize(), .7), 0xff2010, .005 + .007 * t); else fx('hideBeam', 'u' + u.id); glow(u, 1 + t * 3); }
  function boltAt(u, k, miss, spread = 0) {
    muzzle(u, k, _a); chest(u, _b); if (u.type !== 'drone' && u.prone < .5) _b.y = Math.max(_b.y, _a.y - .1);
    if (!clear(_b, _a, .02)) return false;  // the barrel is inside something
    chest(PLAYER, _c); if (spread) { _c.x += spread; }
    if (OUT) miss ||= rnd() < clamp(.4 + (_a.distanceTo(_c) - 10) / 40 - D.n * .03, .1, .8);  // from far away nobody is a sniper
    return !!bolt(u, _a, _c, Math.max(D.bolt, _a.distanceTo(_c) / 2.4), miss);  // from far away it flies faster, but never less than about two seconds
  }

  // ---------------------------------------------------------------- the heavy: walks to a firing place, draws a bead, three heavy bolts
  function pickStation(u) {
    if (LINE && u.type !== 'boss' && (u.moves = (u.moves || 0) + 1) > (u.type === 'tank' ? 2 : 3) && !u.stopped) { rush(u); return; }
    const S = L.stations || [], free = S.filter((s, i) => i !== u.station && !units.some(o => o !== u && o.alive && o.station === i && (o.type === 'walker' || o.type === 'boss' || o.type === 'tank')) && (u.type !== 'boss' || Math.abs(s[0]) < 4.5 || OUT));
    const s = free[Math.floor(rnd() * free.length)] || [range(-3, 3), 0, OUT ? range(-30, -18) : range(-10, -7)]; u.station = S.indexOf(s); go(u, s[0], s[2]);
  }
  function stepWalker(u, dt) {
    const p = u.root.position, boss = u.type === 'boss', tgt = u.tgt; u.t += dt; u.hold += dt;
    if (tgt) { chest(tgt, _hp); aimAt(u, _hp, dt, 4); }
    const sp = DEF[u.type].speed * (u.flinch > 0 && !boss ? .25 : 1) * (boss && u.phase3 ? 1.45 : 1), arrived = follow(u, dt, sp);
    if (u.state === 'enter' && arrived) { u.state = 'walk'; pickStation(u); }
    else if (u.state === 'walk' && arrived) { u.state = 'aim'; u.t = 0; say('servo', p); }
    if (Math.hypot(u.vel.x, u.vel.z) > .2 && u.moving) turn(u, p.x + u.vel.x, p.z + u.vel.z, dt, boss ? 1.6 : 2.6); else if (tgt) turn(u, _hp.x, _hp.z, dt, boss ? 1.3 : 2.2);
    u.aimK = toward(u.aimK, u.moving ? .3 : 1, dt * 2.5); p.y = gy(p.x, p.z);
    if (boss) { stepBoss(u, dt); return; }
    const guns = u.lost.armA ? 1 : u.lost.armB ? 0 : -1, gun = k => guns < 0 ? k % 2 : guns;
    if (u.state === 'aim' && u.t > .5) {
      if (tgt && !clear(muzzle(u, gun(0), _a), _hp, .35)) { if (u.t > 2) { u.state = 'walk'; pickStation(u); } u.thinkT = Math.min(u.thinkT, .2); }
      else if (tgt && aimed(u) < .15 && (tgt.player ? mayTelegraph(u) : true)) { u.state = 'tele'; u.t = 0; say('charge', p, D.tele); }
      else if (u.t > 7) { u.state = 'walk'; pickStation(u); }
    } else if (u.state === 'tele') {
      if (!tgt) { u.state = 'aim'; u.t = 0; glow(u, 1); fx('hideBeam', 'u' + u.id); return; }
      if (tgt.player) laser(u, gun(0), u.t / D.tele); else glow(u, 1 + u.t * 3);
      if (u.t > D.tele) { u.state = 'burst'; u.t = 0; u.burst = 0; fx('hideBeam', 'u' + u.id); glow(u, 1); }
    } else if (u.state === 'burst') {
      const pl = tgt?.player, gap = pl ? .2 : .14;
      if (u.t > u.burst * gap) { if (tgt) { if (pl) boltAt(u, gun(u.burst), u.shots++ < 2); else shoot(u, gun(u.burst), .035, .7); } if (++u.burst >= (pl ? 3 : 7)) { u.state = 'cool'; u.t = 0; } }
    } else if (u.state === 'cool' && u.t > D.cool * .7) { if (--u.relocate <= 0) { u.relocate = 2; u.state = 'walk'; pickStation(u); } else { u.state = 'aim'; u.t = 0; } }
  }

  // ---------------------------------------------------------------- WARDEN. The shield eats what comes from the front while the chest core is shut;
  // the core opens when it charges and while it vents, the back core is always bare, and the launchers can be shot off
  let shieldMesh = null;
  function bossHit(u, zone, back, dmg, bi) {
    const open = u.open > .5 || u.phase3, bn = bi >= 0 ? u.rig.bones[bi].b.name : '';
    if (/launch|pod|rocket/i.test(zone + bn)) {
      const s = /B$|1$|_r$/.test(bn) ? 1 : 0; u.pods[s] -= dmg;
      if (u.pods[s] <= 0 && !u.podGone[s]) { u.podGone[s] = true; const n = bn.replace(/^[a-z]+_/, ''); const part = u.parts.find(p => p.n === n); if (part) { const at = world(u, u.rig.point(part.i, part.c, V())); cut(u, n, 3); ctx.explode?.({p: at, r: 1.6, dmg: 1, force: 6, team: 'player', size: 1}); } u.hp -= 7; u.stagger = 1; }
      return 1;
    }
    if (zone === 'core' || zone === 'weak') return back ? 3 : open ? 3 : shieldTick(u);
    if (back || open) return zone === 'head' ? 1.6 : 1;
    return shieldTick(u);
  }
  const shieldTick = u => { u.shieldHit = 1; return .15; };
  function stepBoss(u, dt) {
    const p = u.root.position, tgt = u.tgt, k = u.hp / u.maxHp;
    if (!u.phase3 && k < .33) { u.phase3 = true; u.stagger = 1; say('bossRoar', p); chest(u, _a); fx('explosion', _a, 1); }
    if (!u.phase2 && k < .66) { u.phase2 = true; u.stagger = 1; say('bossRoar', p); }
    u.shieldHit = Math.max(0, u.shieldHit - dt * 4);
    if (u.stagger > 0) { u.stagger -= dt * .7; u.open = 1; if (u.stagger > .95) { fx('hideBeam', 'u' + u.id); u.state = 'vent'; u.t = 0; } }
    const wantOpen = u.state === 'core' || u.state === 'vent' || u.phase3; u.open = toward(u.open, wantOpen ? 1 : 0, dt * 2.5);
    glow(u, 1 + u.open * (2.2 + Math.sin(time * 14) * .8));
    const speed = u.phase3 ? .72 : u.phase2 ? .86 : 1, step = u.stomp;
    // the stomp: anyone at its feet is thrown over
    if (step > 0) { u.stomp += dt; if (step < .8 && u.stomp >= .8) { fx('debrisDust', p); say('bossStep', p); ctx.pulse?.('left', .5, 120); ctx.pulse?.('right', .5, 120); _a.copy(p); _a.y += .3; for (const o of units) if (o.alive && o.team === 'ally' && o.root.position.distanceTo(p) < 2.9) hurt(o, 2.5, chest(o, _b), _d.subVectors(_b, p).normalize().clone(), 'blast', 'enemy'); u.dipV -= 2.4; } if (u.stomp > 1.5) { u.stomp = 0; u.stompCool = 5; } return; }
    u.stompCool = Math.max(0, (u.stompCool || 0) - dt);
    if (u.stompCool <= 0 && !u.moving) for (const o of units) if (o.alive && o.team === 'ally' && o.root.position.distanceTo(p) < 2.5) { u.stomp = .01; say('servo', p); return; }
    const pods = [0, 1].filter(s => !u.podGone[s]);
    switch (u.state) {
      case 'aim':
        if (u.t > .7 * speed && tgt && aimed(u) < .25) {
          let a = u.attack++ % 3; if (a === 1 && !pods.length) a = 2; if (a === 0 && !clear(muzzle(u, 0, _a), _hp, .35)) a = 1;
          if (tgt.player && !mayTelegraph(u) && u.t < 4) { u.attack--; break; }
          u.state = ['tele', 'salvo', 'core'][a]; u.t = 0; u.burst = 0; say('charge', p, D.tele * 1.3); if (a === 2) say('bossRoar', p);
        } else if (u.t > 5) { u.state = 'walk'; pickStation(u); }
        break;
      case 'tele': if (tgt?.player) laser(u, 0, u.t / 1.1); if (u.t > 1.1 * speed) { u.state = 'burst'; u.t = 0; u.burst = 0; fx('hideBeam', 'u' + u.id); } break;
      case 'burst': if (u.t > u.burst * .22) { if (tgt?.player) boltAt(u, u.burst, u.shots++ < 2, (u.burst % 5 - 2) * .3); else if (tgt) shoot(u, u.burst, .04, .8); if (++u.burst >= (u.phase2 ? 7 : 5)) next(u); } break;
      case 'salvo':
        if (u.t > 1.25 * speed + u.burst * .3) {
          const s = pods[u.burst % pods.length]; if (s === undefined) { next(u); break; }
          podAt(u, s, _a); _b.copy(_a).addScaledVector(UP, 1.6); _b.x += (s ? -1 : 1) * range(.1, .6); _b.z += 1.2;
          const al = units.filter(o => o.alive && o.team === 'ally'), t = u.burst % 2 && al.length ? al[Math.floor(rnd() * al.length)] : PLAYER;
          bolt(u, _a, _b, Math.max(3.7 + D.n * .06, p.distanceTo(head) / 4), false, 'rocket', t); u.dipV -= .5;
          if (++u.burst >= (u.phase2 ? 5 : 3)) next(u);
        } else for (const s of pods) if (frame % 5 === 0) fx('sparks', podAt(u, s, _a), UP, UP);
        break;
      case 'core':
        if (!u.lit) { u.lit = true; fx('light', chest(u, _a), 0xff5010, 9, 6, 2.4); }
        if (u.t > 2.4 * speed) { chest(u, _a); _a.addScaledVector(_b.set(Math.sin(u.root.rotation.y), 0, Math.cos(u.root.rotation.y)), .7); for (const s of [-.55, 0, .55]) { chest(PLAYER, _c); _c.x += s; bolt(u, _a, _c, Math.max(D.bolt * 1.05, p.distanceTo(head) / 2.4), false); } u.lit = false; u.state = 'vent'; u.t = 0; u.dipV -= 1; }
        break;
      case 'vent': if (frame % 8 === 0) { chest(u, _a); fx('smoke', _a, .3); } if (u.t > 2.1) next(u); break;
    }
  }
  function next(u) { u.t = 0; if (--u.relocate <= 0) { u.relocate = 2; u.state = 'walk'; pickStation(u); } else u.state = 'aim'; }
  function podAt(u, s, out) { const m = u.podM?.[s]; return m ? world(u, u.rig.point(m.i, m.off, out)) : world(u, out.set(s ? -.6 : .6, 2.7, .1)); }

  // ---------------------------------------------------------------- the tank: it drives, it does not walk. Stops at a firing place, the turret comes round, a long red line, one shell
  function tankHit(u, zone, dmg, bone) {
    if (zone === 'blast') return 1;
    if (/track/.test(bone)) { const s = /B$/.test(bone) ? 1 : 0; if (u.trackHp[s] > 0 && (u.trackHp[s] -= dmg) <= 0) { u.stopped = true; u.moving = false; u.path = null; u.wantPath = 0; if (u.state === 'walk') { u.state = 'aim'; u.t = 0; } say('track', u.root.position); fx('sparks', _hp, UP, UP); } return .15; }
    return zone === 'weak' ? 1.8 : dmg >= 5 ? .9 : .15;  // rifles only hurt the hatch, the sight and the engine at the back
  }
  function stepTank(u, dt) {
    const p = u.root.position, tgt = u.tgt; u.t += dt; u.hold += dt;
    if (tgt) { chest(tgt, _hp); aimAt(u, _hp, dt, 4); } else u.aimW.set(p.x + Math.sin(u.root.rotation.y) * 9, p.y + 1.9, p.z + Math.cos(u.root.rotation.y) * 9);
    let k = 0; if (u.moving && u.path && u.path.length > u.pi * 2 + 1) { const x = u.path[u.pi * 2], z = u.path[u.pi * 2 + 1], d = turn(u, x, z, dt, .55); k = Math.max(0, 1 - d * 1.4); } else u.yawV = 0;
    const arrived = follow(u, dt, u.stopped ? 0 : DEF.tank.speed * k);
    if (u.moving && k < .3) { u.stuckT = 0; u.stuckP.copy(p); }  // turning on the spot is not being stuck
    p.y = u.floorY ?? gy(p.x, p.z); u.sfx?.move?.(p); u.sfx?.set?.(.45 + Math.min(1, Math.hypot(u.vel.x, u.vel.z) * .3));
    if ((u.clank = (u.clank || 0) + Math.hypot(u.vel.x, u.vel.z) * dt) > 2.6) { u.clank = 0; say('track', p); fx('groundDust', _a.copy(p), 1); }
    if (u.state === 'enter' && !u.entering) { u.state = 'walk'; pickStation(u); return; }
    if (u.state === 'walk') { if (arrived && !u.wantPath) { u.state = 'aim'; u.t = 0; } return; }
    if (u.state === 'aim') {
      if (tgt && u.t > 1 && Math.abs(u.off) < .06) {
        if (!clear(muzzle(u, 0, _a), _hp, .6)) { if (u.t > 3) { u.state = 'walk'; u.stopped ? (u.state = 'aim', u.t = 0) : pickStation(u); } }
        else if (tgt.player ? mayTelegraph(u) : true) { u.state = 'tele'; u.t = 0; say('charge', p, 1.9); }
      }
      if (u.state === 'aim' && u.t > 9) { u.t = 0; if (!u.stopped) { u.state = 'walk'; pickStation(u); } }
    } else if (u.state === 'tele') {
      const T0 = 1.6 + D.tele * .6; if (!tgt) { u.state = 'aim'; u.t = 0; glow(u, 1); fx('hideBeam', 'u' + u.id); return; }
      if (tgt.player) laser(u, 0, 1 + u.t / T0); else glow(u, 1 + u.t * 2);
      if (u.t > T0) {
        fx('hideBeam', 'u' + u.id); glow(u, 1); muzzle(u, 0, _a); chest(tgt, _b); const b = bolt(u, _a.clone(), _b.clone(), Math.max(9, _a.distanceTo(_b) / 1.7), tgt.player && u.shots++ < 1, 'rocket', tgt); if (b) b.shell = true;
        fx('muzzle', _a, _d.subVectors(_b, _a).normalize(), 'tank'); say('tankGun', _a); u.rec = 1.4; u.dipV = -1.2; u.state = 'cool'; u.t = 0;
      }
    } else if (u.t > D.cool * 1.3) { u.t = 0; if (--u.relocate <= 0 && !u.stopped) { u.relocate = 2; u.state = 'walk'; pickStation(u); } else u.state = 'aim'; }
  }
  function poseTank(u, dt) {
    const r = u.rig, p = u.root.position, yaw = u.root.rotation.y, s = Math.sin(yaw), c = Math.cos(yaw), t = Math.min(1, 4 * dt);
    // the hull lies on the ground under its four corners, and rocks back when the gun fires
    const f = gy(p.x + s * 2.4, p.z + c * 2.4), b = gy(p.x - s * 2.4, p.z - c * 2.4), l = gy(p.x + c * 1.4, p.z - s * 1.4), q = gy(p.x - c * 1.4, p.z + s * 1.4);
    u.floorY = lerp(u.floorY ?? p.y, Math.min((f + b) / 2, (l + q) / 2, gy(p.x, p.z)) - .03, t);
    u.root.rotation.x = lerp(u.root.rotation.x, clamp(Math.atan2(b - f, 4.8), -.4, .4), t); u.root.rotation.z = lerp(u.root.rotation.z, clamp(Math.atan2(l - q, 2.8), -.35, .35), t);
    u.dipV += (-u.dip * 60 - u.dipV * 7) * Math.min(dt, .03); u.dip += u.dipV * Math.min(dt, .03);
    const v = u.vel.x * s + u.vel.z * c, want = wrap(Math.atan2(u.aimW.x - p.x, u.aimW.z - p.z) - yaw); u.off = wrap(want - u.ty); u.ty = wrap(u.ty + clamp(u.off * 4, -.8, .8) * dt);
    const pit = r.bones[r.by.pitch], y0 = pit ? pit.r.y : 1.9; u.tp = lerp(u.tp, clamp(Math.atan2(u.aimW.y - p.y - y0, Math.hypot(u.aimW.x - p.x, u.aimW.z - p.z)) + u.root.rotation.x * Math.cos(u.ty), -.14, .35), Math.min(1, 3 * dt));
    u.phase += v * dt / .42; u.scroll = (u.scroll || 0) + v * dt / (marks.tank_track_tile || .6);
    for (const o of r.bones) {
      const n = o.b.name.replace(/^[a-z]+_/, '');
      if (n === 'hull') r.fk(o.i, _q.setFromAxisAngle(X, u.dip)); else if (n === 'yaw') r.fk(o.i, _q.setFromAxisAngle(UP, u.ty)); else if (n === 'pitch') r.fk(o.i, _q.setFromAxisAngle(X, -u.tp));
      else if (n === 'barrel') { r.fk(o.i); o.free = true; o.p.addScaledVector(_c.set(0, 0, -1).applyQuaternion(o.D), .32 * Math.min(1, u.rec)); }
      else if (/^wheel/.test(n)) r.fk(o.i, _q.setFromAxisAngle(X, u.phase)); else r.fk(o.i);
    }
    for (const m of u.tracks) m.offset.y = u.scroll % 1;
  }

  // ---------------------------------------------------------------- things that fly
  function rotors(u, dt) {
    u.phase += dt * 40; const r = u.rig, b = r.by.body ?? r.by.root ?? 0; r.fk(b);
    for (const o of r.bones) { if (o.i === b) continue; if (/^r\d|rotor|fan/.test(o.b.name.replace(/^[a-z]+_/, ''))) r.fk(o.i, _q.setFromAxisAngle(UP, (u.phase + o.i) * (o.i % 2 ? 1 : -1))); else r.fk(o.i); }
  }
  function hover(u) {
    const enemy = u.team === 'enemy', p = u.root.position;
    for (let i = 0; i < 8; i++) {
      if (u.type === 'medic') { const o = u.heal; if (o) { u.goal.copy(o.player ? _a.set(head.x + .95, head.y - .1, -1.75) : _a.copy(o.root.position).setY(o.root.position.y + 1.9)); u.goal.x += range(-.4, .4); u.goal.z += .5; } else u.goal.set(BAY.x + range(-.8, .8), OUT ? BAY.y + 1.7 : 1.1, BAY.z + range(-.6, .6)); }
      else if (enemy && OUT) { const a = range(-.8, .8), d = range(7, 16); u.goal.set(head.x + Math.sin(a) * d, 0, head.z - Math.cos(a) * d - 1.2); u.goal.y = Math.max(gy(u.goal.x, u.goal.z) + 1.4, head.y + range(-.4, 3)); }
      else if (enemy) { const a = range(-.8, .8), d = range(4.5, 9.5); u.goal.set(Math.sin(a) * d, range(1.3, 2.6), -Math.cos(a) * d - 1.2); }
      else { u.goal.set(orderP.x + range(-2.6, 2.6), OUT ? orderP.y + range(1.6, 3.2) : range(.9, 2.1), orderP.z + range(-2, 1.4)); if (Math.abs(u.goal.x) < .9) u.goal.x = Math.sign(u.goal.x || 1) * range(.9, 2); }
      u.goal.z = Math.min(u.goal.z, -1.7);
      // room for the whole body on the way there
      _b.subVectors(u.goal, p); _c.set(-_b.z, 0, _b.x).normalize().multiplyScalar(.4); let ok = true;
      for (const s of [0, 1, -1]) if (!clear(_a.copy(p).addScaledVector(_c, s), _d.copy(u.goal).addScaledVector(_c, s), -.35)) { ok = false; break; }
      if (ok) return;
    }
    if (enemy && OUT) { u.goal.set(head.x + (p.x - head.x) * .3, Math.max(gy(p.x, p.z) + 9, p.y + 2), p.z + 5); if (clear(p, u.goal, -.35)) return; const c = nav.nearest(p.x * .5, Math.min(p.z + 6, -14)); u.goal.set(nav.x(c), p.y + 1, nav.z(c)); return; }  // walled in: up, and toward the middle of the street
    u.goal.copy(p); u.goal.y = OUT ? Math.max(u.goal.y, gy(p.x, p.z) + 1.5) : clamp(u.goal.y, FLOOR + 1.5, 2.4);
  }
  function fly(u, dt, acc) {
    const p = u.root.position;
    _a.subVectors(u.goal, p); const far = _a.length(), pull = OUT && far > 12 ? 9 : 2.4; if (far > pull) _a.multiplyScalar(pull / far);
    _a.multiplyScalar(acc).addScaledVector(u.vel, -1.8);
    for (const o of units) if (o !== u && o.alive && (o.type === 'drone' || o.type === 'medic')) { const d = o.root.position.distanceTo(p); if (d < 1.1 && d > .01) _a.addScaledVector(_b.subVectors(p, o.root.position), (1.1 - d) * 7 / d); }
    u.vel.addScaledVector(_a, dt);
    const v = u.vel.length(); if (v > .05) {  // never through anything, whatever pushed it
      const reach = v * dt + .42, h = boxStop(p, _b.copy(u.vel).divideScalar(v), reach, call('phys', 'ray', p, _b, reach, SOLID));
      if (h) { const into = u.vel.dot(_c.copy(h.n)); if (into < 0) u.vel.addScaledVector(_c, -1.35 * into); if (u.goal.distanceTo(p) > .6) u.goalT = 99; }
    }
    p.addScaledVector(u.vel, dt); p.y = clamp(p.y + Math.sin(u.phase * .05) * .12 * dt, gy(p.x, p.z) + .5, OUT ? gy(p.x, p.z) + 16 : 5.9);
    const yw = u.root.rotation.y, f = u.vel.x * Math.sin(yw) + u.vel.z * Math.cos(yw), s = u.vel.x * Math.cos(yw) - u.vel.z * Math.sin(yw), t = Math.min(1, 6 * dt);
    u.root.rotation.x = lerp(u.root.rotation.x, clamp(f * .14 + _a.dot(_b.set(Math.sin(yw), 0, Math.cos(yw))) * .03 - u.rec * .16, -.5, .5), t); u.root.rotation.z = lerp(u.root.rotation.z, clamp(-s * .16, -.5, .5), t);
    u.sfx?.set?.(p, u.type === 'medic' ? .5 : 1, 1 + v * .12);
    return far;
  }
  function stepDrone(u, dt) {
    u.t += dt; u.goalT = (u.goalT || 0) + dt; u.hold += dt; const p = u.root.position, tgt = u.tgt, enemy = u.team === 'enemy';
    if (u.goalT > (u.goalN || 4) && u.state !== 'charge') { hover(u); u.goalT = 0; u.goalN = range(3.2, 5.5); }
    const far = fly(u, dt, 2.2);
    if (u.state === 'enter' && (far < 1.5 || u.t > (OUT ? 25 : 4))) { u.state = 'fly'; u.t = 0; }
    if (tgt) { chest(tgt, _hp); aimAt(u, _hp, dt, 5); turn(u, _hp.x, _hp.z, dt, 3.4); } else turn(u, p.x, p.z - (enemy ? -4 : 4), dt, 2);
    u.cool -= dt; if (!tgt) { if (u.state === 'charge') { u.state = 'fly'; glow(u, 1); } return; }
    if (u.state === 'fly' && u.cool <= 0 && (!enemy || G.state === 'play')) {
      if (!u.sees || !clear(p, _hp, .35)) { u.cool = .4; u.thinkT = Math.min(u.thinkT, .2); if (++u.blind > 3) { u.blind = 0; u.goalT = 99; } }
      else if (tgt.player ? mayTelegraph(u) : true) { u.blind = 0; u.state = 'charge'; u.t = 0; u.burst = 0; if (tgt.player) say('charge', p, D.tele); } else u.cool = .3;
    }
    if (u.state === 'charge') {
      const T0 = tgt.player ? D.tele : .3, k = u.t / T0;
      if (enemy) glow(u, 1 + Math.min(1, k) * 3 + Math.sin(k * 40) * .5);
      if (k >= 1) {
        if (tgt.player) { boltAt(u, 0, u.shots++ === 0); u.burst = 9; } else if (u.t > T0 + u.burst * .12) { shoot(u, 0, .035, enemy ? .4 : .3); u.burst++; }
        if (u.burst >= 3) { glow(u, 1); u.state = 'fly'; u.cool = enemy ? D.cool * (tgt.player ? 1 : .7) + range(-.4, .6) : range(1.5, 2.3); }
      }
    }
  }
  function stepMedic(u, dt) {
    u.t += dt; u.goalT = (u.goalT || 0) + dt; const p = u.root.position;
    if (u.state === 'enter') { u.state = 'fly'; u.goalT = 99; }
    if (u.gift && G.state === 'play' && G.shield < 3 && G.shield > 0) { if (!u.heal?.player) { u.heal = PLAYER; u.goalT = 99; } }
    else if (!u.heal || u.heal.player || !u.heal.alive || u.heal.hp >= u.heal.maxHp) {
      let best = null, bs = .92; for (const o of units) if (o.alive && o.team === 'ally' && o !== u && o.rise <= 0 && o.hp / o.maxHp < bs) { bs = o.hp / o.maxHp; best = o; }
      if (best !== u.heal) { u.heal = best; u.goalT = 99; }
    }
    if (u.goalT > (u.heal ? 2.5 : 5)) { hover(u); u.goalT = 0; }
    fly(u, dt, 2.6);
    const o = u.heal;
    if (!o) { turn(u, p.x + u.vel.x, p.z - 3, dt, 2); fx('hideBeam', 'u' + u.id); return; }
    if (o.player) { _hp.copy(head); _hp.y -= .35; } else chest(o, _hp);
    turn(u, _hp.x, _hp.z, dt, 4);
    muzzle(u, 0, _a);
    if (_a.distanceTo(_hp) < (o.player ? 3.4 : 2.6) && clear(_a, _hp, .3)) {
      fx('beam', 'u' + u.id, _a, _hp, 0x40ffa0, .008 + .004 * Math.sin(time * 20)); u.mend = (u.mend || 0) + dt;
      if (o.player) { if (u.mend > 1.6) { u.mend = 0; u.gift = false; u.heal = null; G.shield = Math.min(3, G.shield + 1); say('pickup', head); ctx.pulse?.('left', .4, 90); ctx.pulse?.('right', .4, 90); fx('hideBeam', 'u' + u.id); } }
      else { o.hp = Math.min(o.maxHp, o.hp + dt * .9); if (Math.floor(u.mend * 3) !== Math.floor((u.mend - dt) * 3)) fx('sparks', _hp, UP, UP); }
    } else { u.mend = 0; fx('hideBeam', 'u' + u.id); }
  }

  // ---------------------------------------------------------------- the crawler: along the floor, up the barricade, boom
  function stepCrawler(u, dt) {
    const p = u.root.position; u.t += dt;
    u.phase += dt * (u.moving ? 18 : 3);
    if (u.state === 'enter' || u.state === 'run') {
      const done = follow(u, dt, (OUT ? 4.2 : 2.4 + D.n * .1) * (u.flinch > 0 ? .3 : 1));
      if (LINE && !u.moving && !u.entering) { rush(u); u.state = 'run'; }
      else if (u.state === 'enter' && done) { u.state = 'run'; go(u, range(-1.05, 1.05), EDGE - .42); }
      else if (done && !u.wantPath) { if (Math.abs(p.z - EDGE) < 1.1 && Math.abs(p.x) < BAR.half_width) { u.state = 'jump'; u.t = 0; u.from = p.clone(); u.to = V(clamp(p.x, -1.2, 1.2), BAR.top, (BAR.front_z + BAR.back_z) / 2); } else go(u, range(-1, 1), EDGE - .42, true); }
      if (Math.hypot(u.vel.x, u.vel.z) > .1) turn(u, p.x + u.vel.x, p.z + u.vel.z, dt, 9);
      p.y = gy(p.x, p.z);
      for (const o of units) if (o.alive && o.team !== u.team && o.type !== 'drone' && o.type !== 'medic' && o.rise <= 0 && o.root.position.distanceTo(p) < 1.05) { u.state = 'arm'; u.t = .25; u.moving = false; }
      if (u.t > (u.beep || 0)) { say('beep', p); u.beep = u.t + clamp(p.distanceTo(head) * .12, .15, 1); }
    } else if (u.state === 'jump') {
      const k = Math.min(1, u.t / .55); p.lerpVectors(u.from, u.to, k); p.y += Math.sin(k * Math.PI) * .6; turn(u, head.x, head.z, dt, 8); u.root.rotation.x = Math.cos(k * Math.PI) * -.5 * (k < 1);
      if (k >= 1) { u.state = 'arm'; u.t = 0; u.beep = 0; }
    } else if (u.state === 'arm') {
      turn(u, head.x, head.z, dt, 8); glow(u, 1 + 3 * (Math.sin(u.t * 30) > 0));
      if (u.t > (u.beep || 0)) { say('beep', p, 3000); u.beep = u.t + .1; }
      if (u.t > .95 && G.state === 'play') { const at = p.clone(); at.y += .2; const nearP = at.distanceTo(head) < 2.4; u.alive = false; u.dying = 1; release(u); wreck(u, 3.4); ctx.explode?.({p: at, r: 1.8, dmg: 2.4, force: 6, team: 'enemy', size: .9}); if (nearP) ctx.hurtPlayer?.(1, at); }
    }
  }

  // ---------------------------------------------------------------- the turret glides to its post, sinks down and shoots
  function stepTurret(u, dt) {
    u.t += dt; const p = u.root.position, tgt = u.tgt, done = follow(u, dt, 1.1); p.y = gy(p.x, p.z) + (u.moving ? .05 : 0);
    if (u.state === 'enter' || u.state === 'move' && done) { if (u.state === 'enter') { u.state = 'move'; pickPost(u); } else { u.state = 'post'; u.t = 0; say('servo', p); } }
    if (tgt) { chest(tgt, _hp); aimAt(u, _hp, dt, 7); }
    if (tgt && u.state === 'post') {
      if (u.burst > 0) { if (u.t > .11) { u.t = 0; u.burst--; if (!shoot(u, u.burst, .028, .3)) { u.burst = 0; u.cool = .5; } else u.spin = 1; if (!u.burst) u.cool = range(1.3, 1.9); } }
      else if ((u.cool -= dt) <= 0) { if (clear(muzzle(u, 0, _a), _hp, .35)) { u.burst = 5; u.t = 0; } else { u.cool = .4; u.thinkT = Math.min(u.thinkT, .15); } }
    }
  }
  function pickPost(u) {
    for (let i = 0; i < 24; i++) {
      const x = orderP.x + range(-2.6, 2.6), z = orderP.z + range(-1.6, 1.6);
      if (!nav.ok(x, z) || Math.abs(x) < .8 || Math.hypot(x - BAY.x, z - BAY.z) < 1.1 || units.some(o => o !== u && o.alive && o.type !== 'drone' && Math.hypot((o.spot?.x ?? o.root.position.x) - x, (o.spot?.z ?? o.root.position.z) - z) < 1.1)) continue;
      _a.set(x, gy(x, z) + .9, z); let open = 0; for (const a of [-.8, -.4, 0, .4, .8]) if (clear(_a, _b.set(x + Math.sin(a) * 5, _a.y + .1, z - Math.cos(a) * 5), .1)) open++;
      if (open < 3 && i < 18) continue;
      u.spot = {c: null, x, z, px: x, pz: z}; go(u, x, z); return;
    }
    u.moving = false;
  }

  // ---------------------------------------------------------------- poses
  const _p1 = V(), _p2 = V(), _p3 = V(), _p4 = V(), _dq = Q(), _dq2 = Q(), _dq3 = Q(), _aim = Q(), _eul = new THREE.Euler(0, 0, 0, 'YXZ'), _pole = V();
  const local = (u, w, out) => out.copy(w).sub(u.root.position).applyQuaternion(_dq3.copy(u.root.quaternion).invert());
  const toe = [[.03, .27, 0], [-.03, -.3, .95]];  // on the knee: one foot forward, the other behind on its toes
  function pose(u, dt) {
    const r = u.rig; r.settle(dt); u.rec = Math.max(0, u.rec - dt * 7);
    if (u.man) poseMan(u, dt);
    else if (u.type === 'crawler') {
      r.fk(0, _q.setFromAxisAngle(Z, Math.sin(u.phase) * .05));
      for (const o of r.bones) { const m = /l(\d)([ab])$/.exec(o.b.name); if (!m) continue; const k = +m[1], ph = u.phase + (k % 2) * Math.PI, up = Math.max(0, Math.cos(ph));
        if (m[2] === 'a') r.fk(o.i, _q.setFromAxisAngle(UP, Math.sin(ph) * .35).multiply(_q2.setFromAxisAngle(u['side' + k], up * -.5))); else r.fk(o.i, _q.setFromAxisAngle(u['side' + k], up * .3)); }
    } else if (u.type === 'turret') poseTurret(u, dt); else if (u.type === 'tank') poseTank(u, dt); else rotors(u, dt);
    r.apply();
  }
  function poseTurret(u, dt) {
    const r = u.rig, p = u.root.position, yaw = wrap(Math.atan2(u.aimW.x - p.x, u.aimW.z - p.z) - u.root.rotation.y), y0 = r.bones[r.by.pitch]?.r.y ?? .7, pitch = Math.atan2(u.aimW.y - p.y - y0, Math.hypot(u.aimW.x - p.x, u.aimW.z - p.z));
    u.ty = wrap((u.ty || 0) + clamp(wrap(yaw - (u.ty || 0)) * 8, -4, 4) * dt); u.tp = lerp(u.tp || 0, clamp(pitch, -.6, .9), Math.min(1, 8 * dt)); u.spin = Math.max(0, u.spin - dt * 2); u.phase += u.spin * dt * 40;
    for (const o of r.bones) { const n = o.b.name.replace(/^[a-z]+_/, ''); if (n === 'yaw') r.fk(o.i, _q.setFromAxisAngle(UP, u.ty)); else if (n === 'pitch') { r.fk(o.i, _q.setFromAxisAngle(X, -u.tp - u.rec * .05)); } else if (/barrel|spin/.test(n)) r.fk(o.i, _q.setFromAxisAngle(Z, u.phase)); else r.fk(o.i); }
  }
  function poseMan(u, dt) {
    const r = u.rig, M = u.man, def = DEF[u.type], p = u.root.position, yaw = u.root.rotation.y, sy = Math.sin(yaw), cy = Math.cos(yaw), big = M.hip / .98, heavy = u.type !== 'soldier';
    const speed = Math.hypot(u.vel.x, u.vel.z), kneel = ease(u.kneel) * (heavy ? 0 : 1), stand = 1 - u.prone, cr = u.crumple;
    // feet: planted in the world; the one that lags further swings when its turn comes, and lands ahead of the hips
    const home = (k, out) => { const a = M.legs[k].ankle, t = toe[k], x = a.x + t[0] * kneel, z = a.z + t[1] * kneel + (k ? -.05 : .05) * (1 - kneel) * big; return out.set(p.x + x * cy + z * sy, 0, p.z - x * sy + z * cy); };
    const T0 = def.step * (speed > 2.2 ? .85 : 1);
    let worst = -1, we = 0;
    for (let k = 0; k < 2; k++) { const f = u.feet[k]; home(k, f.tgt); if (f.t < 1) { worst = -2; continue; } const e = Math.hypot(f.p.x - f.tgt.x, f.p.z - f.tgt.z) + Math.abs(wrap(f.yaw - yaw)) * .18 * big; if (e > we && worst !== -2) { we = e; worst = k; } }
    if (worst >= 0 && we > Math.max(.07 * big, speed * T0 * .42) && stand > .5 && cr === 0) { const f = u.feet[worst]; f.t = 0; f.a.copy(f.p); f.y0 = f.yaw; }
    for (let k = 0; k < 2; k++) {
      const f = u.feet[k]; f.lag = 0;
      if (Math.hypot(f.p.x - f.tgt.x, f.p.z - f.tgt.z) > 1.2 * big) { f.p.copy(f.tgt); f.t = 1; f.yaw = yaw; }  // thrown by a blast
      if (f.t < 1) {
        f.t = Math.min(1, f.t + dt / T0); const left = T0 * (1 - f.t) + T0 * .46;
        f.b.copy(f.tgt); f.b.x += u.vel.x * left; f.b.z += u.vel.z * left;
        const e = ease(f.t); f.p.lerpVectors(f.a, f.b, e); f.y = Math.sin(Math.PI * f.t) * def.lift * (speed > .3 ? 1 : .55); f.yaw = f.y0 + wrap(yaw - f.y0) * e; f.pitch = Math.sin(Math.PI * f.t) * .5 * (1 - 1.7 * f.t);
        if (f.t >= 1) {
          f.y = 0; f.pitch = 0; u.dipV -= (heavy ? .75 : .42) * Math.min(1, .35 + speed * .5);
          if (speed > .2 || heavy) { if (u.type === 'boss') { say('bossStep', p); fx('debrisDust', _p1.copy(f.p).setY(p.y + .02)); } else say('step', _p1.copy(f.p).setY(p.y)); }
        }
      } else { const d = (f.tgt.x - f.p.x) * sy + (f.tgt.z - f.p.z) * cy; f.pitch = clamp(d / (.55 * big), 0, 1) * .55 * Math.min(1, speed); }
    }
    // hips: dip when a foot takes the weight, sway over the standing foot, lean into the speed
    u.dipV += (-u.dip * 150 - u.dipV * 15) * Math.min(dt, .03); u.dip = clamp(u.dip + u.dipV * Math.min(dt, .03), -.16, .1);
    const lf = u.vel.x * sy + u.vel.z * cy, ls = u.vel.x * cy - u.vel.z * sy;
    u.lean = lerp(u.lean, clamp(lf * (heavy ? .07 : .115), -.2, .26), Math.min(1, 6 * dt)); u.leanX = lerp(u.leanX, clamp(ls * -.08, -.16, .16), Math.min(1, 6 * dt));
    const sway = (u.feet[0].t < 1 ? -1 : u.feet[1].t < 1 ? 1 : 0) * Math.sin(Math.PI * Math.min(u.feet[0].t, u.feet[1].t)) * (heavy ? .05 : .028) * big;
    u.sway = lerp(u.sway || 0, sway, Math.min(1, 14 * dt));
    const R = r.bones[M.root], breath = Math.sin(time * 1.9 + u.id) * .004 * big, stomp = u.stomp > 0 ? Math.sin(Math.min(1, u.stomp / .8) * Math.PI) : 0;
    r.fk(M.root, _dq.setFromEuler(_eul.set(u.lean * .5 + u.prone * 1.42 + cr * .5, -(u.feet[0].t < 1 ? 1 : u.feet[1].t < 1 ? -1 : 0) * .06 * Math.min(1, speed), u.leanX + u.sway * .6 + stomp * .1)));
    R.p.set(R.r.x + u.sway - stomp * .12 * big, 0, R.r.z + u.lean * .1); R.p.y = lerp(M.hip * (1 - .03 - Math.min(.035, speed * .015)) + u.dip * big + breath - kneel * .4 * big - cr * .62 * M.hip, .13, u.prone);
    // where to look, in the unit's own axes
    local(u, u.aimW, _p1); _p1.y -= r.bones[M.torso].r.y + .25 * big - (M.hip - R.p.y);
    const wantYaw = Math.atan2(_p1.x, Math.max(_p1.z, -.5)), ay = clamp(wantYaw, -1.15, 1.15), ap = clamp(Math.atan2(_p1.y, Math.hypot(_p1.x, _p1.z)), -.7, .8), k = ease(u.aimK), sal = u.salute > .3 && u.salute < 1.7 ? 1 : 0;
    const swing = speed > .2 ? Math.sin((u.feet[0].t < 1 ? u.feet[0].t : 1 + (u.feet[1].t < 1 ? u.feet[1].t : 0)) * Math.PI) * .1 : 0;
    r.setD(M.torso, _dq.setFromEuler(_eul.set(u.lean + kneel * .16 - ap * .35 * k + u.prone * 1.2 + cr * .75 - u.rec * .05, ay * lerp(.45, M.rifle >= 0 ? .92 : .62, k) + swing, u.leanX * 1.3 - u.sway * .5)));
    if (M.head >= 0 && !r.bones[M.head].cut) r.setD(M.head, _dq.setFromEuler(_eul.set(-ap * .8 + (1 - k) * .05 + cr * .8, clamp(wantYaw, -1.4, 1.4) * (1 - cr) + Math.sin(time * .7 + u.id * 2) * .12 * (1 - k), 0)));
    // legs
    for (let i = 0; i < 2; i++) {
      const m = M.legs[i], f = u.feet[i]; if (r.bones[m.a].cut) continue;
      if (u.prone > .6) { const push = Math.max(0, Math.sin(time * 3.4 + i * 3)) * Math.min(1, speed * 5); r.fk(m.a, _dq.setFromEuler(_eul.set(-.08 - push * .5, 0, (i ? -1 : 1) * (.12 + push * .35)))); r.fk(m.b, _dq.setFromAxisAngle(X, .03 + push * .6)); if (m.foot >= 0) r.fk(m.foot, _dq.setFromAxisAngle(X, .8)); continue; }
      _p2.set(f.p.x, p.y, f.p.z); local(u, _p2, _p2); const ty = i ? toe[1][2] * kneel : 0, pit = f.pitch + ty;
      _p2.y = m.ankle.y + (OUT ? clamp(gy(f.p.x, f.p.z) - p.y, -.3, .4) : 0) + f.y + Math.sin(clamp(pit, 0, 1.3)) * .13 * big + (i === 0 ? stomp * .45 * big : 0);
      _pole.set(Math.sin(f.yaw - yaw) + (i ? -.12 : .12), .1, Math.cos(f.yaw - yaw)); r.ik(m, _p2, _pole);
      if (m.foot >= 0) r.setD(m.foot, _dq.setFromEuler(_eul.set(pit, wrap(f.yaw - yaw), 0)));
    }
    // arms
    const tor = r.bones[M.torso];
    if (M.rifle >= 0 && M.arms[1].ik) { holdRifle(u, M, tor, ay, ap, k, sal, cr, big); return; }
    for (let i = 0; i < 2; i++) {  // guns on the forearms: upper arm hangs and gives with the recoil, forearm on the target
      const a = M.arms[i]; if (r.bones[a.a].cut) continue;
      r.fk(a.a, _dq.setFromEuler(_eul.set(-ap * .5 * k + (1 - k) * (.12 + (i ? -1 : 1) * swing * 2.2) + u.rec * .25 * ((u.burst + i) % 2) + cr * -.6, 0, (i ? -1 : 1) * .06)));
      if (r.bones[a.b].cut) continue;
      const A = r.bones[a.b]; r.fk(a.b); _p2.copy(_p1).y += r.bones[M.torso].r.y + .25 * big - (M.hip - R.p.y); _p2.sub(A.p);
      const fy = lerp(tor.D.y * 2, clamp(Math.atan2(_p2.x, Math.max(.3, _p2.z)), -1.2, 1.2), k), fp = Math.atan2(_p2.y, Math.hypot(_p2.x, _p2.z));
      r.setD(a.b, _dq.setFromEuler(_eul.set(lerp(.35, -clamp(fp, -.8, .9), k) + cr * .8, fy, 0))); if (a.hand >= 0) r.fk(a.hand);
    }
  }
  // the rifle leads: at the shoulder on the target, or low across the chest; the hands go where its grips are
  const _ho = V(), cy0 = u => Math.cos(u.root.rotation.y);
  function holdRifle(u, M, tor, ay, ap, k, sal, cr, big) {
    const r = u.rig, W = r.bones[M.rifle], armR = M.arms[1], armL = M.arms[0], g = u.grip;
    _aim.setFromEuler(_eul.set(-ap - u.rec * .05, ay, 0)); _dq2.setFromEuler(_eul.set(.62, .75 + ay * .4, .25)).premultiply(_dq.setFromAxisAngle(UP, 0));
    if (u.prone > .5) k = Math.max(k, .8);
    _dq2.slerp(_aim, k); if (cr) _dq2.multiply(_dq.setFromAxisAngle(X, cr * .7));
    if (!W.cut) {
      W.D.copy(_dq2);
      // butt in the shoulder when aiming, stock under the arm when not
      _p3.copy(g.pocket).sub(tor.r).applyQuaternion(tor.D).add(tor.p); _p4.copy(g.low).sub(tor.r).applyQuaternion(tor.D).add(tor.p);
      _p4.lerp(_p3, k); W.p.copy(W.r).sub(g.butt).applyQuaternion(W.D).add(_p4); _ho.set(0, 0, -.035 * u.rec).applyQuaternion(W.D); W.p.add(_ho);
    }
    const put = (arm, at, side) => {
      if (r.bones[arm.a].cut) return;
      if (r.bones[arm.b].cut || W.cut) { // nothing to hold: it hangs and swings with the steps, or just the stump that is left
        const A = r.fk(arm.a), sw = clamp((u.feet[side > 0 ? 1 : 0].tgt.z - u.feet[side > 0 ? 1 : 0].p.z) * .5, -.22, .22) * Math.sign(cy0(u)) * (1 - u.prone);
        if (r.bones[arm.b].cut) { r.setD(arm.a, _dq.copy(tor.D).multiply(_dq2.setFromAxisAngle(X, .7))); return; }
        _p3.set(A.p.x + side * .07, lerp(A.p.y - .47, .06, u.prone), A.p.z + .08 - sw + u.prone * .3); r.ik(arm.ik, _p3, _pole.set(side * .4, 0, -1)); if (arm.hand >= 0) r.fk(arm.hand); return;
      }
      _p3.copy(at).sub(W.r).applyQuaternion(W.D).add(W.p); _pole.set(side * .75, -1, -.25); r.ik(arm.ik, _p3, _pole);
      if (arm.hand >= 0) r.setD(arm.hand, W.D);
    };
    if (sal) { put(armR, g.right, -1); r.fk(armL.a); _p3.set(tor.p.x + .16 * big, r.bones[M.head].p.y + .16 * big, tor.p.z + .14 * big); r.ik(armL.ik, _p3, _pole.set(1, -.2, .1)); r.setD(armL.hand, _dq.setFromEuler(_eul.set(-.5, 0, 1.9))); return; }
    put(armR, g.right, -1); put(armL, g.left, 1);
  }

  // ---------------------------------------------------------------- birth
  const slots = new Array(70).fill(null), hums = []; let humCount = 0;
  const hum = () => hums.pop() || (humCount < 6 ? (humCount++, say('droneLoop') || null) : null);
  function spawn(type, team, x, y, z, opt = {}) {
    const free = units.filter(u => u.type === type && !u.alive && !u.dying);
    let u = free.find(q => !q.wreck) || free.sort((a, b) => a.wreck - b.wreck)[0]; if (!u) return null;
    const slot = slots.indexOf(null); if (slot < 0) return null;
    bury(u); slots[slot] = u;
    const hp = team === 'ally' && ALLY_HP[type] || DEF[type].hp;
    Object.assign(u, {team, alive: true, hp, maxHp: hp, age: 0, hidT: 0, lift: 0, stopped: false, trackHp: [8, 8], floorY: undefined, slot, state: 'enter', t: 0, path: null, wantPath: 0, moving: false, entering: false, stuckT: 0, stuckN: 0, tgt: null, sees: false, eyes: 0, thinkT: rnd() * .4, fresh: true, aimK: 0, kneel: 0, kneelTo: 0,
      prone: 0, crumple: 0, rec: 0, dip: 0, dipV: 0, lean: 0, leanX: 0, sway: 0, sup: 0, flinch: 0, limb: {}, lost: {}, spot: null, role: opt.role || 'push', flank: rnd() < .5 ? -1 : 1, cycles: 0, moves: 0, burst: 0, cool: range(.6, 1.6), shots: 0, animAcc: 0, phase: rnd() * 6, rise: 0, hold: 0, spin: 0,
      salute: 0, heal: null, gift: true, station: -1, relocate: 2, blind: 0, goalT: 0, goalN: 0, beep: 0, arm: 0, aiming: 0, unarmed: false, legless: false, gaveUp: false, yawV: 0, wide: type === 'boss' || type === 'walker' && false,
      open: 0, stagger: 0, stomp: 0, stompCool: 0, attack: 0, phase2: false, phase3: false, pods: [8, 8], podGone: [false, false], shieldHit: 0, lit: false, mend: 0, how: '', ty: 0, tp: 0});
    u.stubs.length = 0; u.vel.set(0, 0, 0); u.blast.set(0, 0, 0); u.root.position.set(x, y, z); u.root.rotation.set(0, opt.yaw ?? 0, 0); u.root.visible = true; u.stuckP.copy(u.root.position); u.goal.copy(u.root.position);
    u.U.uTeam.value = team === 'ally' ? 1 : 0; u.U.uDead.value = 0; u.U.uFloor.value = -99; glow(u, 1); u.aimW.set(x, y + 1, z + (team === 'ally' ? -6 : 6));
    for (const [k, f] of u.feet.entries()) { f.t = 1; f.y = f.pitch = 0; f.yaw = u.root.rotation.y; if (u.man) { const a = u.man.legs[k].ankle; f.p.set(x + a.x * Math.cos(f.yaw) + a.z * Math.sin(f.yaw), 0, z - a.x * Math.sin(f.yaw) + a.z * Math.cos(f.yaw)); } }
    if (type === 'drone' || type === 'medic') { u.sfx = hum(); hover(u); }
    if (type === 'tank') { u.sfx = say('tankEngine', u.root.position) || null; u.ty = u.tp = u.roll = 0; }
    pose(u, .001); lod(u);
    return u;
  }
  function lod(u) { const far = u.lo.length && (u.alive ? u.root.position : u.root.position).distanceTo(head) > LOD_FAR * (u.type === 'tank' ? 2.4 : 1) + (u.far ? -.4 : .4); u.far = far; for (const m of u.hi) m.visible = !far || m.userData.keep === true; for (const m of u.lo) m.visible = !!far; }

  // ---------------------------------------------------------------- waves
  // spec: the wave's own numbers, {soldier: 4, drone: 2}; mult: how sharp they shoot (1 = what the mission's place in the campaign says); gap: seconds between arrivals. A bare number is one of the old waves
  let wave = WAVES[0], gap = 0;
  function startWave(spec = 0, i = G.wave || 0) {
    const old = typeof spec !== 'object' || !spec;
    wave = old ? WAVES[clamp(Math.floor(spec) || 0, 0, WAVES.length - 1)] : spec;
    const m = G.mission || 0;
    setDiff(old ? WAVES.indexOf(wave) : clamp(m < 8 ? m * .5 + i * .65 : 2 + (m - 8) * .13 + i * .5, 0, 9) * (+spec.mult || 1) * (old ? 1 : 1 - .2 * (tries[m] || 0))); gap = +wave.gap || 0;
    const q = []; for (const [type, c] of Object.entries(wave)) if (DEF[type] ? units.some(u => u.type === type) : air?.types.includes(type)) for (let k = 0; k < Math.min(40, c | 0); k++) q.push(type);
    for (let i = q.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [q[i], q[j]] = [q[j], q[i]]; }
    if (q[0] === 'walker' && q.length > 1) q.push(q.shift());
    if (wave.boss) { const boss = q.indexOf('boss'); if (boss >= 0) { q.splice(boss, 1); q.splice(Math.min(3, q.length), 0, 'boss'); } }
    queue = q; spawnT = 1.2; waveT = 0; running = true;
    each('ally', u => { u.gift = true; });
    if (doorsNow.length) checkDoors();
    const foot = OUT && q.some(t => DEF[t] && t !== 'drone'), walls = (L.gate?.wall || []).filter(id => call('phys', 'get', id)?.live);
    if (foot && !gateOpen && L.gate?.ids?.length) { gateProps = L.gate.ids.map(byId).filter(solid); gateT = 2.6; spawnT = Math.max(spawnT, 3.4); }  // first they blow the gate
    else if (foot && i > 0 && walls.length && m > 9) { gateProps = [byId(walls[Math.floor(rnd() * walls.length)])].filter(solid); if (gateProps.length) gateT = 2.6; }  // later a second hole beside it
  }
  let gateT = -1, gateOpen = false;
  const byId = id => (L.props || []).find(p => p.id === id), solid = p => p?.p && p.size;
  let gateProps = (L.gate?.ids || []).map(byId).filter(solid);
  // the gate and the weak pieces of the wall are in the way until they are really broken, by anybody
  const doorsNow = L.gate?.p ? [...(L.gate.ids || []), ...(L.gate.wall || [])].map(byId).filter(solid).map(p => ({p, shut: null})) : [], grids = [[nav, .35], [wide, .75], [heavy, 1.6]].map(([n, grow]) => ({n, grow, base: n.free.slice()}));
  function checkDoors() {
    let change = false; for (const d of doorsNow) { const t = call('phys', 'get', d.p.id), shut = t ? t.live !== false : !gateOpen; if (shut !== d.shut) { d.shut = shut; change = true; } }
    if (!change) return;
    for (const {n, grow, base} of grids) {
      n.free.set(base); n.cache.clear();
      for (const {p, shut} of doorsNow) if (shut) for (let x = p.p[0] - p.size[0] / 2 - grow; x <= p.p[0] + p.size[0] / 2 + grow; x += n.cell / 2) for (let z = p.p[2] - .5 - grow; z <= p.p[2] + .5 + grow; z += n.cell / 2) { const c = n.at(x, z); if (c >= 0) n.free[c] = 0; }
    }
  }
  function stepGate(dt) {  // charges on the gate: a light that blinks faster, the horn, the blast
    if (doorsNow.length && frame % 30 === 0) checkDoors();
    if (gateT < 0) return; const was = gateT; gateT -= dt;
    if (Math.floor(was * 5) !== Math.floor(gateT * 5)) for (const g of gateProps) { _a.set(...g.p); fx('light', _a, 0xff2010, 9, 5, .1); say('beep', _a, 1800); }
    if (gateT > 0) return; gateT = -1; gateOpen = true; frame += 30 - frame % 30 - 1;  // look at the doors in the next frame
    for (const [i, g] of gateProps.entries()) { const at = V(...g.p), prop = call('phys', 'get', g.id); if (i < 3) ctx.explode?.({p: at, r: 4, dmg: 12, force: 16, team: 'enemy', size: 2.6}); if (prop) call('phys', 'hit', prop, at, _d.set(range(-.2, .2), .25, 1).normalize(), 40, 99, 'enemy'); }
    if (!gateProps.length) return; _a.set(...gateProps[0].p); fx('debrisDust', _a, 2); say('collapse', _a);
  }
  function pump(dt) {
    waveT += dt; spawnT -= dt; if (!queue.length || spawnT > 0 || G.state !== 'play') return;
    if (count('enemy') >= MAX_ENEMIES) { spawnT = .5; return; }
    let i = queue.findIndex(t => DEF[t] ? count('enemy', t) < DEF[t].cap : air.units.filter(u => u.alive && u.type === t).length < (air.caps?.[t] || 2)); if (i < 0) { spawnT = .4; return; }
    const type = queue.splice(i, 1)[0]; let u;
    if (type === 'drone' && OUT) { const S = L.spawns.ground, s = S[Math.floor(rnd() * S.length)], c = nav.nearest(s.p[0] + range(-4, 4), s.p[2]), x = nav.x(c), z = nav.z(c); u = spawn('drone', 'enemy', x, gy(x, z) + range(5, 9), z); }
    else if (type === 'drone') { const v = L.vents[Math.floor(rnd() * L.vents.length)]; u = spawn('drone', 'enemy', v[0], v[1] - .1, v[2]); }
    else if (air?.types.includes(type)) { if (!air.spawn(type)) { queue.unshift(type); spawnT = 1; return; } spawnT = air.gaps?.[type] || gap || 6; return; }
    else if (OUT) {
      const n = type === 'tank' ? heavy : type === 'boss' ? wide : nav, near = L.spawns.ground.filter(s => { const c = n.nearest(s.p[0], s.p[2]); return Math.hypot(n.x(c) - s.p[0], n.z(c) - s.p[2]) < 3; }), S = near.length ? near : L.spawns.ground, s = S[Math.floor(rnd() * S.length)], c = n.nearest(s.p[0] + (type === 'tank' ? 0 : range(-1.5, 1.5)), s.p[2] + range(-1, 1)), x = n.x(c), z = n.z(c);
      if (type === 'tank' && units.some(o => o.alive && Math.hypot(o.root.position.x - x, o.root.position.z - z) < 4.5)) { queue.unshift(type); spawnT = 1; return; }
      u = spawn(type, 'enemy', x, gy(x, z), z, {role: ['push', 'hold', 'flank'][Math.floor(rnd() * 3)]}); if (u && type === 'boss') say('bossRoar', u.root.position);
    }
    else {
      const door = rnd() < .5 ? 0 : 1, d = L.doors[door], x = d[0] + (type === 'boss' ? 0 : range(-.9, .9)); u = spawn(type, 'enemy', x, FLOOR, d[2], {role: ['push', 'hold', 'flank'][Math.floor(rnd() * 3)]});
      if (u) { u.entering = true; u.moving = true; const n = u.wide ? wide : nav; let z = -15.2; while (!n.ok(x, z) && z < -12) z += .1; u.goal.set(x, FLOOR, z + .3); if (type === 'boss') say('bossRoar', u.root.position); }
    }
    if (!u) { queue.unshift(type); spawnT = 1; return; }
    spawnT = D.n > 1 && rnd() < .4 ? .4 : gap || Math.max(.7, 2.1 - D.n * .18);  // from the third wave on they also come in pairs
  }

  // ---------------------------------------------------------------- the build console
  const con = makeConsole(); let job = null; const line = [];
  function makeConsole() {
    let m; try { m = ctx.assets('console'); } catch { return null; }
    const at = L.console || {p: [-1.15, 0, .8], yaw: 90}; m = m.clone(); m.position.set(...at.p); m.rotation.set(0, at.yaw * Math.PI / 180, 0); scene.add(m); m.updateMatrixWorld(true);
    const btn = [0, 1, 2, 3].map(i => { const b = m.getObjectByName('console_b' + i); if (!b) return null; const mk = marks['console_b' + i], top = mk ? m.localToWorld(V(...mk)) : b.getWorldPosition(V()); let mat = null; b.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); mat = o.material; } }); return {b, p0: b.position.clone(), top, down: false, push: 0, mat, ok: null}; });
    const press = marks.console_press || {n: [0, 1, 0], travel: .01}, n = V(...press.n), nw = n.clone().transformDirection(m.matrixWorld);
    const c = document.createElement('canvas'); c.width = 1024; c.height = 454; const g = c.getContext('2d'), t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    const s = m.getObjectByName('console_screen'), size = ctx.info.screens?.console_screen || {w: .52, h: .23}; let mesh = null;
    if (s) { mesh = new THREE.Mesh(new THREE.PlaneGeometry(size.w, size.h), new THREE.MeshBasicMaterial({map: t, toneMapped: false})); mesh.position.z = .001; s.add(mesh); }
    return {m, btn, n, nw, travel: press.travel, c, g, t, mesh, key: '', flash: 0, bad: -1};
  }
  const canBuild = () => G.state === 'count' || G.state === 'play' || G.state === 'break';
  function why(kind) {  // why it can not be built now, in Hebrew; '' = it can
    if (!BUILD.some(x => x.kind === kind)) return '?';
    if (!canBuild()) return 'ממתין לקרב'; if (line.length >= RESERVE) return 'הצבא מלא'; return '';
  }
  function build(kind) {
    if (typeof kind === 'number') kind = BUILD[kind]?.kind;
    const no = why(kind), i = BUILD.findIndex(b => b.kind === kind); if (con) { con.flash = .9; con.bad = no ? i : -1; con.note = no; }
    if (no) { say('click'); return false; }
    const b = BUILD[i]; line.push({kind, t: 0, secs: b.secs, name: b.name}); say('build', BAY); return true;
  }
  // the army is kept from mission to mission: who is alive (or paid for) at the win walks out of the bay again, free
  const roster = () => Object.fromEntries(BUILD.map(b => [b.kind, count('ally', b.kind) + line.filter(x => x.kind === b.kind).length + (job?.kind === b.kind ? 1 : 0)]));
  function muster(have) { for (const b of BUILD) for (let i = Math.min(have?.[b.kind] || 0, RESERVE); i > 0 && line.length < RESERVE; i--) line.push({kind: b.kind, t: 0, secs: .35, name: b.name}); }
  function stepBuild(dt) {
    if (!job && line.length) {  // the first one in the line that has room on the floor; the rest stay in reserve
      const room = count('ally') < MAX_ALLIES, i = room ? line.findIndex(x => count('ally', x.kind) < ALLY_FIELD[x.kind]) : -1; if (i >= 0) job = line.splice(i, 1)[0];
    }
    if (job) {
      job.t += dt;
      // whoever stands on the bay holds the next one back for a moment, never for good
      if (job.t >= job.secs && (job.t > job.secs + 1.2 || !units.some(u => u.alive && u.type !== 'drone' && u.type !== 'medic' && Math.hypot(u.root.position.x - BAY.x, u.root.position.z - BAY.z) < .75))) {
        const u = spawn(job.kind, 'ally', BAY.x, BAY.y - 1.9, BAY.z, {yaw: Math.PI}); if (u) { u.rise = 1; u.U.uFloor.value = BAY.y + .015; if (job.kind === 'drone' || job.kind === 'medic') u.goal.copy(BAY).y = BAY.y + 1.6; say('servo', BAY); fx('light', _a.copy(BAY).setY(BAY.y + .4), 0x3090ff, 8, 4, 1.8); } job = null;
      }
    }
  }
  const _hand = V();
  function stepConsole(dt) {
    if (!con) return;
    con.flash = Math.max(0, con.flash - dt);
    for (let i = 0; i < 4; i++) {
      const b = con.btn[i]; if (!b) continue; let touch = false;
      for (const side of ['left', 'right']) { const h = ctx.hands?.[side]; if (!h?.grip || !h.source) continue; h.grip.getWorldPosition(_hand); _hand.sub(b.top); const high = _hand.dot(con.nw); if (high < (b.down ? .115 : .09) && high > -.09 && _hand.addScaledVector(con.nw, -high).length() < .066) { touch = true; if (!b.down) { ctx.pulse?.(side, .7, 45); say('click'); build(BUILD[i].kind); } } }
      b.down = touch; b.push = lerp(b.push, touch ? 1 : 0, Math.min(1, 25 * dt)); b.b.position.copy(b.p0).addScaledVector(con.n, -b.push * con.travel);
      if (b.mat) { const ok = !why(BUILD[i].kind); if (b.ok !== ok) { b.ok = ok; b.mat.emissive?.setHex(ok ? 0x2a7cff : 0x301008); b.mat.emissiveIntensity = ok ? 1.4 : .5; } }
    }
    if (con.mesh && (frame % 12 === 0 || con.flash > .85)) drawConsole();
  }
  function drawConsole() {
    const w = 1024, h = 454, g = con.g, pr = job ? Math.floor(Math.min(1, job.t / job.secs) * 20) : -1, reasons = BUILD.map(b => why(b.kind)), key = [G.scrap, pr, job?.kind, line.length, reasons.join(), count('ally'), con.flash > 0 ? con.bad : -1].join('|');
    if (key === con.key) return; con.key = key;
    const text = (s, x, y, px, col, al = 'center') => { g.font = `700 ${px}px "Segoe UI", Arial, sans-serif`; g.fillStyle = col; g.textAlign = al; g.direction = 'rtl'; g.fillText(s, x, y); };
    g.fillStyle = '#06121f'; g.fillRect(0, 0, w, h); g.fillStyle = '#0c2238'; g.fillRect(0, 0, w, 84);
    text('בנייה חופשית', w - 28, 61, 56, '#ffd9a0', 'right'); text(line.length ? `צבא ${count('ally')} + ${line.length}` : `צבא ${count('ally')}`, 28, 60, 50, '#9fd0ff', 'left');
    BUILD.forEach((b, i) => {
      const x = 14 + i * 250, ok = !reasons[i], bad = con.flash > 0 && con.bad === i; g.fillStyle = bad ? '#5a1510' : ok ? '#123f74' : '#101a26'; g.fillRect(x, 100, 242, 226); g.strokeStyle = ok ? '#4aa8ff' : '#2a3a4c'; g.lineWidth = 5; g.strokeRect(x + 2, 102, 238, 222);
      icon(g, b.kind, x + 62, 176, ok ? '#cfe8ff' : '#5d7186'); text('∞', x + 172, 204, 90, ok ? '#ffd9a0' : '#7c8fa3'); text(b.name, x + 121, 298, 62, ok ? '#ffffff' : '#7c8fa3');
    });
    if (job) { g.fillStyle = '#0c2238'; g.fillRect(14, 404, w - 28, 36); g.fillStyle = '#38a0ff'; g.fillRect(14 + (w - 28) * (1 - pr / 20), 404, (w - 28) * pr / 20, 36); text(`בונה ${job.name}${line.length ? ` (עוד ${line.length})` : ''}`, w / 2, 386, 48, '#cfe8ff'); }
    else text(con.flash > 0 && con.note ? con.note : canBuild() ? 'לחצו על כפתור כדי לבנות' : 'הצבא מחכה לתחילת הקרב', w / 2, 402, 52, con.flash > 0 && con.note ? '#ff9a80' : '#7fb8ea');
    con.t.needsUpdate = true;
  }
  function icon(g, kind, x, y, col) {
    g.save(); g.translate(x, y); g.fillStyle = g.strokeStyle = col; g.lineWidth = 9; g.lineCap = 'round'; const l = (...p) => { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
    if (kind === 'soldier') { g.fillRect(-13, -58, 26, 24); g.fillRect(-23, -28, 46, 42); l(-12, 18, -15, 52); l(12, 18, 15, 52); l(-32, -10, 46, -22); }
    else if (kind === 'drone') { g.fillRect(-20, -12, 40, 24); l(-46, -26, 46, 26); l(-46, 26, 46, -26); for (const [a, b] of [[-46, -26], [46, 26], [-46, 26], [46, -26]]) { g.beginPath(); g.ellipse(a, b, 20, 9, 0, 0, 7); g.stroke(); } }
    else if (kind === 'turret') { g.fillRect(-24, -34, 48, 34); l(20, -24, 56, -24); l(20, -10, 56, -10); l(0, 4, 0, 24); l(0, 24, -34, 50); l(0, 24, 34, 50); }
    else { g.beginPath(); g.ellipse(0, 0, 46, 40, 0, 0, 7); g.stroke(); g.fillRect(-8, -26, 16, 52); g.fillRect(-26, -8, 52, 16); }
    g.restore();
  }

  // ---------------------------------------------------------------- orders
  let beacon = null, beaconT = 0; try { beacon = ctx.assets('beacon').clone(); beacon.visible = false; scene.add(beacon); } catch { /* fx shows the mark alone */ }
  function order(p) {
    if (!p || !Number.isFinite(p.x + p.z)) return false;
    const c = nav.nearest(p.x, p.z); if (c < 0) return false;
    orderP.set(nav.x(c), gy(nav.x(c), nav.z(c)), nav.z(c)); if (beacon) { beacon.position.copy(orderP); beacon.visible = true; beaconT = 12; }
    let first = true;
    each('ally', u => {
      if (u.rise > 0 || u.legless) return;
      if (first) { say('unitVoice', u.type, u.root.position); first = false; }
      if (u.type === 'soldier' && !u.unarmed) { u.spot = null; u.state = 'move'; pickPlace(u); u.t = 0; fx('hideBeam', 'u' + u.id); }
      else if (u.type === 'turret') { if (Math.hypot(u.root.position.x - orderP.x, u.root.position.z - orderP.z) > 3) { u.state = 'move'; pickPost(u); } }
      else if (u.type === 'drone') u.goalT = 99;
    });
    return true;
  }

  // ---------------------------------------------------------------- every frame
  // wind and water: vec is a pull in m/s². It drags whoever stands in it, and what it holds long enough is carried off
  function push(p, r, vec, dt) {
    if (!(dt > 0) || !Number.isFinite(vec?.x + vec?.y + vec?.z)) return;
    const a = vec.length(); air?.push(p, r, vec, dt);
    for (const u of units) {
      if (!u.alive || u.rise > 0) continue; const k = p ? 1 - u.root.position.distanceTo(p) / r : 1; if (!(k > 0)) continue;
      const fly = u.type === 'drone' || u.type === 'medic', m = {crawler: .5, soldier: 1, walker: 2.2, turret: 1.6, tank: 7, boss: 1e9}[u.type] || .6; u.vel.addScaledVector(vec, k * dt * (fly ? 1 : .6 / m));
      if (a < 9) continue; u.lift += a / 12 * k * dt * 1.6;
      if (u.lift > m * .8 + .3) { u.blast.copy(vec).multiplyScalar(.55); kill(u, 'world', 'burst'); u.blast.set(0, 0, 0); }
    }
  }
  const STEP = {tank: stepTank, soldier: stepSoldier, walker: stepWalker, boss: stepWalker, drone: stepDrone, medic: stepMedic, crawler: stepCrawler, turret: stepTurret};
  function step(dt) {
    if (!(dt > 0)) return;
    const t0 = performance.now(); dt = Math.min(dt, .05); time += dt; frame++; teleGap = Math.max(0, teleGap - dt); mercy(dt);
    if (frame % 20 === 0) { const k = running && call('events', 'state')?.name === 'blackout' ? 2.4 : 1; if (k !== dark) { dark = k; for (const u of units) if (u.alive) glow(u, u.glowK || 1); } }
    if (frame % 10 === 0) FILL.value = .5 * clamp((scene.environmentIntensity ?? 8) / 8, .12, 1.6);
    if (running) pump(dt);
    // only jets are left and nobody can hit them: after a minute our own fighters do it, a wave must always end
    alone = running && !queue.length && !count('enemy') && air.units.some(u => u.alive && u.team === 'enemy') && !air.units.some(u => u.alive && u.team === 'enemy' && u.type !== 'jet') ? alone + dt : 0;
    if (alone > 60) { alone = 40; const u = air.units.find(u => u.alive && u.team === 'enemy'); air.hurt(u, 1e4, u.root.position, UP, 'body', 'ally'); }
    stepBuild(dt); searchPaths();
    let budget = 2;
    for (const u of units) {
      if (!u.alive) {
        if (u.dying) { dying(u, dt); lod(u); }
        else if (u.wreck > 0) { u.wreck -= dt; if (u.wreck < 5 && u.wreck + dt >= 5) for (const p of u.parts) p.shrink = true; if (u.type === 'tank' && u.wreck < 3) u.root.position.y -= dt * .9; if (u.wreck < .6) for (const p of u.parts) p.w.scale.setScalar(Math.max(.001, u.wreck / .6)); if (u.wreck <= 0) bury(u); }
        continue;
      }
      if (u.rise > 0) { rise(u, dt); continue; }
      u.thinkT -= dt; u.flinch = Math.max(0, u.flinch - dt);
      if (u.thinkT <= 0 && budget > 0 && !u.entering && u.type !== 'crawler' && u.type !== 'medic') { budget--; think(u); }
      if (u.tgt && !u.tgt.alive) u.tgt = null;
      u.lift = Math.max(0, u.lift - dt * .6); STEP[u.type](u, dt); if (!u.alive) continue;
      if (LINE && u.team === 'enemy' && u.type !== 'drone' && u.root.position.z >= LINE.z) { chest(u, _a); kill(u, 'self', 'burst'); fx('explosion', _a, 1); ctx.hurtLine?.(u.type === 'tank' ? 34 : 10); continue; }
      // who can neither move nor be seen would hold the wave up for ever
      if (LINE && u.team === 'enemy' && (u.stopped || u.legless || u.unarmed)) { if ((frame + u.id) % 60 === 0) u.hidT = clear(head, chest(u, _a), .4) ? 0 : (u.hidT || 0) + 60 * dt; if (u.hidT > 25) { kill(u, 'self', 'burst'); continue; } }
      // far away the pose is worked out every second frame; the place is exact in every one
      u.animAcc += dt; if (!u.far || (frame + u.id) % 2) { pose(u, u.animAcc); u.animAcc = 0; }
      if ((frame + u.id) % 10 === 0) lod(u);
      const p = u.root.position; _a.copy(p); _a.y = floorAt(p) + .012; fx('shadow', u.slot, _a, DEF[u.type].r * (u.type === 'drone' || u.type === 'medic' ? 1.6 : 2.6));
      _a.copy(p); if (u.man) _a.y += .4; call('phys', 'kinematic', kinName[u.slot], _a, DEF[u.type].r * .8);
      for (const s of u.stubs) if (rnd() < dt * 3) fx('sparks', world(u, u.rig.point(s.i, s.off, _b)), UP, UP);
      if (u.hp < u.maxHp * .35 && rnd() < dt * 2.5) fx('smoke', chest(u, _b), .14);
    }
    air?.step(dt); stepGate(dt); stepBolts(dt); stepConsole(dt); stepShield();
    if (beaconT > 0 && (beaconT -= dt) <= 0 && beacon) beacon.visible = false; if (beacon?.visible) beacon.rotation.y += dt;
    stats.step = lerp(stats.step, performance.now() - t0, .02); stats.peak = Math.max(stats.peak * .999, performance.now() - t0);
  }
  const kinName = slots.map((_, i) => 'unit' + i);
  function rise(u, dt) {
    u.rise = Math.max(0, u.rise - dt / 1.7); const k = 1 - ease(u.rise), up = u.type === 'drone' || u.type === 'medic' ? 1 : 0;
    u.root.position.y = lerp(BAY.y - 1.9, BAY.y + up, k); pose(u, dt);
    if (u.rise > 0) return;
    u.U.uFloor.value = -99; say('servo', u.root.position); fx('sparks', _a.copy(BAY), UP, UP);
    if (u.type === 'soldier') { u.salute = 2; u.state = 'hide'; u.cool = 2.1; u.t = 0; u.spot = null; say('unitVoice', 'soldier', u.root.position); }
  }
  // the boss's shield: seen when hit and when it is up, gone while the core is open
  function stepShield() {
    const u = units.find(x => x.type === 'boss' && x.alive);
    if (!u) { if (shieldMesh) shieldMesh.visible = false; return; }
    if (!shieldMesh) {
      shieldMesh = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.25, 2.9, 40, 1, true, -1.15, 2.3), new THREE.ShaderMaterial({transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: {t: {value: 0}, a: {value: 0}, h: {value: 0}},
        vertexShader: 'varying vec2 q; varying float f; void main(){ q = uv; vec4 m = modelViewMatrix * vec4(position, 1.); f = 1. - abs(dot(normalize(normalMatrix * normal), normalize(-m.xyz))); gl_Position = projectionMatrix * m; }',
        fragmentShader: `varying vec2 q; varying float f; uniform float t, a, h;
          float hex(vec2 p){ p.x *= 1.1547; p.y += mod(floor(p.x), 2.) * .5; p = abs(mod(p, 1.) - .5); return abs(max(p.x * 1.5 + p.y, p.y * 2.) - 1.); }
          void main(){ float e = smoothstep(.0, .08, q.x) * smoothstep(1., .92, q.x) * smoothstep(0., .1, q.y) * smoothstep(1., .9, q.y), l = 1. - smoothstep(.02, .12, hex(q * vec2(16., 14.))), s = smoothstep(.93, 1., sin(q.y * 9. - t * 3.));
          gl_FragColor = vec4(vec3(1., .34, .08) * (l * (.22 + h * 1.3) + f * .25 + s * .2 + h * .12), 1.) * a * e; }`}));
      shieldMesh.renderOrder = 6; scene.add(shieldMesh);
    }
    shieldMesh.visible = u.open < .98; const m = shieldMesh.material.uniforms; m.t.value = time; m.a.value = 1 - u.open; m.h.value = u.shieldHit;
    shieldMesh.position.copy(u.root.position); shieldMesh.position.y += 1.6; shieldMesh.rotation.y = u.root.rotation.y;
  }

  function reset() {
    queue = []; line.length = 0; job = null; running = false; orderP.copy(ORDER); if (OUT) orderP.y = gy(0, orderP.z); beaconT = 0; if (beacon) beacon.visible = false;
    for (const b of bolts) { if (b.alive) say('endOrb', b.p); b.alive = false; }
    for (const u of units) { if (u.alive) { u.alive = false; release(u); } bury(u); }
    slots.fill(null); fx('bolts', bolts); setDiff(0); teleGap = spared = quiet = 0; shieldWas = 3; Object.assign(stats, {blockedShots: 0, stuck: 0, bolts: 0, lost: 0, shots: {ally: 0, enemy: 0}, killsBy: {player: 0, ally: 0, world: 0}});
    if (con) con.key = ''; gateT = -1; gateOpen = false; air?.reset();
  }
  function endAll(won) {
    if (running) tries[G.mission || 0] = won ? 0 : Math.min(3, (tries[G.mission || 0] || 0) + 1);
    air?.endAll(won); gateT = -1;
    queue = []; running = false; line.length = 0; job = null;
    for (const b of bolts) { if (b.alive) say('endOrb', b.p); b.alive = false; }
    for (const u of units) if (u.alive && (u.team === 'enemy')) { fx('hideBeam', 'u' + u.id); kill(u, 'end', 'fall'); }
    if (won) each('ally', u => { if (u.type === 'soldier' && !u.unarmed && !u.legless) { u.state = 'hide'; u.t = 0; u.salute = 3; u.cool = 3; } });
  }
  function dispose() {
    reset(); air?.dispose(); for (const m of trackMaps) m.dispose(); trackMaps.length = 0;
    for (const u of units) { const sk = new Set(); u.root.traverse(o => { if (o.isSkinnedMesh) sk.add(o.skeleton); }); for (const k of sk) k.dispose(); for (const m of u.mats) m.dispose(); u.root.removeFromParent(); }
    const loops = ctx.sound?.drones; for (const h of hums) { h.set?.(head, 0, 1); const i = loops?.indexOf?.(h) ?? -1; if (i >= 0) loops.splice(i, 1); } hums.length = 0; units.length = 0;
    if (con) { con.m.removeFromParent(); con.t.dispose(); con.mesh?.geometry.dispose(); con.mesh?.material.dispose(); for (const b of con.btn) b?.mat?.dispose(); }
    beacon?.removeFromParent(); if (shieldMesh) { shieldMesh.removeFromParent(); shieldMesh.geometry.dispose(); shieldMesh.material.dispose(); shieldMesh = null; }
  }
  const flying = () => air ? air.count('enemy') : 0;
  const aliveEnemies = () => count('enemy') + queue.length + flying();
  const waveDone = () => running && !queue.length && count('enemy') === 0 && !flying();
  const brief = () => ({name: wave.name || '', enemies: aliveEnemies(), allies: count('ally')});

  // ---------------------------------------------------------------- for tests
  const test = {
    spawn(kind, p, team = 'enemy') { const u = spawn(kind, team, p?.x ?? 0, p?.y ?? (kind === 'drone' || kind === 'medic' ? 1.6 : gy(p?.x ?? 0, p?.z ?? -6)), p?.z ?? -6, {yaw: team === 'ally' ? Math.PI : 0}); return u; },
    killAll() { queue = []; for (const u of units) if (u.alive && u.team === 'enemy') kill(u, 'player', 'burst'); for (const u of [...air.units]) if (u.alive && u.team === 'enemy') air.hurt(u, 1e4, u.root.position, UP, 'core', 'player'); },
    pickTarget(from = head, lead = .025) {
      let urgent = null, soon = 1.6, best = null, score = -1e9; const k = lead * (ctx.TEST?.timeScale || 1), at = V(), f = V().copy(from);
      for (const b of bolts) {
        if (!b.alive || b.v.dot(_e.subVectors(head, b.p)) <= 0) continue;
        const t = b.p.distanceTo(head) / b.v.length(); at.copy(b.p).addScaledVector(b.v, k);
        if (t < soon && b.p.distanceTo(head) > .9 && clear(f, at, .05)) { soon = t; urgent = {p: at.toArray(), kind: 'bolt'}; }
      }
      for (const u of units) {
        if (!u.alive || u.team !== 'enemy') continue;
        const list = u.type === 'boss' || u.type === 'tank' ? u.hit.filter(h => /core|weak|launch|pod/.test(h.zone)).concat(u.hit) : u.man ? u.hit.filter(h => h.zone === 'head').concat(u.hit) : u.hit;
        let seen = null; for (const h of list) { if (u.rig.bones[h.i].cut) continue; at.copy(centre(u, h)).addScaledVector(u.vel, k); if (clear(f, at, h.r)) { seen = h; break; } } if (!seen) continue;
        if (u.type === 'crawler' && (u.state === 'jump' || u.state === 'arm')) { const t = u.state === 'jump' ? 1.5 - u.t : .95 - u.t; if (t < soon) { soon = t; urgent = {p: at.toArray(), kind: 'crawler', unit: u.id}; } continue; }
        const pri = ({drone: 40, crawler: 35, soldier: 34, walker: 30, boss: 26, tank: 28}[u.type]) - u.root.position.distanceTo(head) + (/charge|tele|core/.test(u.state) ? 20 : 0);
        if (pri > score) { score = pri; best = {p: at.toArray(), kind: u.type, unit: u.id}; }
      }
      for (const t of air.targets()) { const pri = 24 - Math.min(20, t.p.distanceTo(head) * .25); if (pri > score && clear(f, t.p, t.r + .3)) { score = pri; best = {p: at.copy(t.p).addScaledVector(t.unit.vel || _e.set(0, 0, 0), k).toArray(), kind: t.unit.type, unit: -1}; } }
      return urgent || best;
    },
    threat() {
      let out = null, soon = 1.4;
      for (const b of bolts) { if (!b.alive) continue; const v2 = b.v.lengthSq(), t = _e.subVectors(head, b.p).dot(b.v) / v2; if (t < 0 || t > soon) continue; _f.copy(b.p).addScaledVector(b.v, t); if (_f.distanceTo(head) < .55 || Math.hypot(_f.x - head.x, _f.z - head.z) < .4 && _f.y < head.y) { soon = t; out = {t, x: _f.x - head.x, side: _f.x > head.x ? -1 : 1}; } }
      // from the air: a lit strip on the ground needs a real step aside (side 2 = a metre), a missile too
      if (!out) for (const u of air.units) if (u.alive && u.team === 'enemy' && u.mode === 'run' && (u.busy === 1 || u.busy === 2)) { const x = (head.x - u.tgt.x) * -u.dir.z + (head.z - u.tgt.z) * u.dir.x; if (Math.abs(x) < 1.5) out = {t: 1, x: u.tgt.x - head.x, side: head.x >= u.tgt.x ? 2.4 : -2.4}; }
      if (!out) for (const m of air.test.shells) if (m.alive && !m.bomb && m.team === 'enemy' && m.p.distanceTo(head) < 32) out = {t: 1, x: m.p.x - head.x, side: m.p.x > head.x ? -2 : 2};
      return out;
    },
    buttons: () => con ? con.btn.map(b => b?.top.toArray()) : [], nav, wide, bolts, D, cover: COVER, clear, chestOf: u => chest(u, V()), line: () => ({queue: queue.slice(), job, line}),
  };
  const state = () => ({enemies: count('enemy'), allies: count('ally'), queue: queue.length, wrecks: units.filter(u => u.wreck > 0).length, bolts: bolts.filter(b => b.alive).length, ms: +stats.step.toFixed(3), peak: +stats.peak.toFixed(2), searches: nav.searches + wide.searches, building: job ? job.kind : '', order: orderP.toArray(), stats: {...stats},
    units: units.filter(u => u.alive).map(u => ({id: u.id, type: u.type, team: u.team, state: u.state, hp: +u.hp.toFixed(2), p: u.root.position.toArray().map(v => +v.toFixed(2)), tgt: u.tgt ? (u.tgt.player ? 'player' : u.tgt.id) : null, moving: u.moving}))});

  // where the shots, the hands and the tools are comes from the models
  for (const u of units) {
    const M = u.man, r = u.rig;
    if (u.type === 'soldier') {
      if (M.rifle < 0) { u.marks('walker_muzzleB', ['foreB']); continue; }
      u.marks('soldier_muzzle', ['gun']);
      const W = r.bones[M.rifle].r, hand = k => r.bones[M.arms[k].hand].r.clone(), butt = W.clone().add(V(0, .06, -.285));
      u.grip = {right: hand(1), left: hand(0), butt, pocket: butt.clone().add(V(-.03, .035, .03)), low: butt.clone().add(V(-.05, -.1, .05))};
    } else if (u.type === 'boss') { u.marks('warden_muzzleA', ['foreA']); u.marks('warden_muzzleB', ['foreB']); u.podM = ['A', 'B'].map(s => marks['warden_pod' + s] && r.by['pod' + s] !== undefined ? {i: r.by['pod' + s], off: V(...marks['warden_pod' + s])} : null); }
    else if (u.type === 'turret') { u.marks('turret_muzzleA', ['pitch']); u.marks('turret_muzzleB', ['pitch']); }
    else if (u.type === 'medic') u.marks('medic_tool', ['body']);
    else if (u.type === 'tank') u.marks('tank_muzzle', ['barrel', 'pitch']);
  }
  const host = {units, hurtAlly: (o, dmg) => hurt(o, dmg, o.root.position, UP, 'body', 'enemy'), stomp: (p, r, dmg, team) => { explode(p, r, dmg, 8, team); if (team === 'enemy' && head.distanceTo(p) < r + 1) ctx.hurtPlayer?.(1); }, bolt: (from, aim, speed, miss, src) => bolt(src || {rec: 0}, from, aim, speed, miss), spawnSoldier(p, yaw = 0) { const c = nav.nearest(p.x, p.z); if (c < 0) return null; const u = spawn('soldier', 'enemy', nav.x(c), gy(nav.x(c), nav.z(c)), nav.z(c), {yaw, role: 'push'}); if (u) u.moves = 1; return u; },
    killed(u, by) { stats.killsBy[by === 'player' ? 'player' : by === 'ally' ? 'ally' : 'world']++; if (G.state !== 'play') return; G.kills = (G.kills || 0) + 1; if (by === 'player') ctx.addScore?.(u.def?.score || 0); ctx.addScrap?.(u.def?.scrap || 0); }, dress};
  air = createBeasts(ctx, createAir(ctx, host), host);
  // what a rocket may lock on: everything that flies, tanks and the big walkers
  const locks = [], targets = () => { locks.length = 0; for (const t of air.targets()) locks.push(t); for (const u of units) if (u.alive && u.team === 'enemy' && (u.type === 'tank' || u.type === 'boss' || u.type === 'walker')) locks.push({unit: u, p: chest(u, u.lockP ||= V()), r: u.type === 'walker' ? .6 : 1.2}); return locks; };
  const airstrike = p => !!air.airstrike(p);
  const beastTest = () => air.test.beasts;  // for qa/beasts.mjs
  return {roster, muster, blocks, enemiesNear, beastTest, push, targets, airstrike, step, startWave, waveDone, reset, endAll, brief, ray, hurt, explode, rayBolt, popBolt, order, build, aliveEnemies, dispose, units, state, test};
}
