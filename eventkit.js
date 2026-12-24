// What tsunami.js and wildfire.js share: calm calls to the neighbours, light and fog, soft puffs, things a bullet can hit, places from the layout, and the clock with its phases.
import * as THREE from 'three';
import {noiseTexture} from './world.js';

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), v4 = (...a) => ({value: new THREE.Vector4(...a)}), UP = V(0, 1, 0), TAU = Math.PI * 2;
export const R = Math.random, rr = (a, b) => a + (b - a) * Math.random(), clamp = (x, a, b) => x < a ? a : x > b ? b : x, mix = (a, b, k) => a + (b - a) * k;
export const smooth = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); }, toward = (a, b, d) => a < b ? Math.min(b, a + d) : Math.max(b, a - d);
export const ok = p => !!p && Number.isFinite(p.x + p.y + p.z);
export const PHASES = ['quiet', 'warning', 'build', 'thing', 'aftermath', 'over'];  // game.js waits for 'aftermath' or 'over'
const ZEN = [.06, .1, .2], HOR = [.3, .32, .42], SUN = [.2, .17, .2], SUN_DIR = [.3, .35, -.9];  // the city's blue hour

// colours are written as the screen shows them, like the baked world
export const GL = /* glsl */`
  uniform float uT, uDay; uniform vec3 uSun, uSunC, uHor, uZen, uFogC, uFog; uniform sampler2D uNoise;
  float ns(vec2 p) { return texture2D(uNoise, p).r; }
  vec3 air(vec3 c, float d) { return mix(c, uFogC, uFog.z * smoothstep(uFog.x, uFog.y, d)); }
  vec3 skyAt(vec3 d) { float h = clamp(d.y, 0., 1.); return (mix(uHor, uZen, pow(h, .45)) + uSunC * pow(max(dot(d, uSun), 0.), 24.) * .8) * uDay; }
  vec3 sunlit(vec3 n) { return (mix(uHor, uZen, n.y * .5 + .5) * 1.1 + uSunC * max(dot(n, uSun) * .75 + .25, 0.)) * uDay; }`;
export const PUT = 'gl_FragColor = linearToOutputTexel(vec4(max(c, 0.), 1.)); gl_FragColor.a = a;';
export const PREPUT = 'gl_FragColor = vec4(linearToOutputTexel(vec4(max(c, 0.), 1.)).rgb * a, a * cover);';  // premultiplied: cover 0 = only adds light, 1 = hides what is behind
export const ALPHA = {transparent: true, depthWrite: false}, PRE = {...ALPHA, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor};

const PUFF = [/* glsl */`attribute vec4 iA, iB, iC; varying vec2 vQ; varying vec4 vC; varying vec3 vL, vR, vU; varying vec4 vK; varying float vD;
  void main() { vec3 w = iA.xyz, to = normalize(cameraPosition - w), rt = normalize(cross(vec3(0., 1., 0.), to) + vec3(1e-5, 0., 0.)), up = cross(to, rt); float s = sin(iC.x), k = cos(iC.x); vec2 q = position.xy * 2.; vQ = q; vK = iC;
    vR = rt * k + up * s; vU = up * k - rt * s; vL = to; vD = distance(cameraPosition, w); vC = iB; vC.a *= smoothstep(.8, 5., vD - iA.w * .5);
    gl_Position = vC.a < .004 ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(w + (vR * q.x + vU * q.y) * iA.w, 1.); }`,
  /* glsl */`varying vec2 vQ; varying vec4 vC; varying vec3 vL, vR, vU; varying vec4 vK; varying float vD;   // vK: turn, seed, kind (0 smoke, 1 spray), age
  void main() { float r2 = dot(vQ, vQ); if (r2 > 1.) discard; vec2 u = vQ * mix(.17, .24, vK.z) + vec2(vK.y, vK.y * 1.7); vec4 n = texture2D(uNoise, u + uT * .006); vec4 m = texture2D(uNoise, u * 3.1 + (n.gb - .5) * .12 - uT * .011); float f = ns(u * 9. + m.gb * .1);
    float b = mix(n.r * .6 + m.r * .4, n.r * .3 + m.r * .35 + f * .35, vK.z), lump = (1. - r2) * 1.3 + (b - .62) * mix(1.7, 3.2, vK.z) - vK.w * vK.w * mix(.35, .9, vK.z);
    float a = smoothstep(0., mix(.95, .8, vK.z), lump) * vC.a; if (a < .008) discard;
    vec3 N = normalize(vR * (vQ.x + (n.g - .5) * 1.5) + vU * (vQ.y + (n.b - .5) * 1.5) + vL * .75);
    vec3 c = air(vC.rgb * sunlit(N) * (.55 + .7 * b), vD); ${PUT} }`];

export const instanced = g => { const i = new THREE.InstancedBufferGeometry(); i.index = g.index; for (const k in g.attributes) i.setAttribute(k, g.attributes[k]); return i; };
export const quad = () => instanced(new THREE.PlaneGeometry(1, 1));
export function merged(parts) {  // [geometry, r, g, b, part]: one mesh with vertex colours; `part` tells moving pieces apart
  const p = [], n = [], c = [], w = [];
  for (const [g0, r, g, b, part = 0] of parts) { const q = g0.index ? g0.toNonIndexed() : g0; for (const v of q.attributes.position.array) p.push(v); for (const v of q.attributes.normal.array) n.push(v); for (let i = 0; i < q.attributes.position.count; i++) { c.push(r, g, b); w.push(part); } if (q !== g0) q.dispose(); g0.dispose(); }
  const out = new THREE.BufferGeometry(); for (const [k, a, s] of [['position', p, 3], ['normal', n, 3], ['color', c, 3], ['part', w, 1]]) out.setAttribute(k, new THREE.Float32BufferAttribute(a, s)); return out;
}
export const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z), tube = (r0, r1, h, x, y, z, turn = '', n = 12) => { const g = new THREE.CylinderGeometry(r0, r1, h, n); if (turn === 'x') g.rotateX(Math.PI / 2); if (turn === 'z') g.rotateZ(Math.PI / 2); return g.translate(x, y, z); };

export function createKit(ctx, label, maxPuffs) {
  const {scene, L = {}} = ctx, G = ctx.G || {}, W = ctx.W || {}, group = new THREE.Group(); group.name = label; scene.add(group);
  const horizon = L.fog?.color?.length === 3 ? L.fog.color : HOR, ownNoise = W.uniforms?.uNoise?.value ? null : noiseTexture();
  const U = {uT: {value: 0}, uDay: {value: 1}, uSun: {value: V(...(L.sun?.dir || SUN_DIR)).normalize()}, uSunC: {value: V(...SUN)}, uHor: {value: V(...horizon)}, uZen: {value: V(...ZEN)}, uFogC: {value: V(...horizon)}, uFog: {value: V(30, 200, 0)}, uNoise: {value: ownNoise || W.uniforms.uNoise.value}};
  const gy = (x, z) => { let y; try { y = ctx.groundY?.(x, z); } catch { y = 0; } return Number.isFinite(y) ? y : L.floors?.arena ?? 0; };

  // one draw call per family
  const F = {};
  function family(name, g, shader, {max = 0, vecs = 0, uniforms = {}, order = 0, ...opt} = {}) {
    const f = F[name] = {g, n: 0, max, vecs, data: null, mesh: null};
    if (vecs) { f.data = new Float32Array(max * vecs * 4); f.buf = new THREE.InstancedInterleavedBuffer(f.data, vecs * 4); f.buf.setUsage(THREE.DynamicDrawUsage); for (let i = 0; i < vecs; i++) g.setAttribute('i' + 'ABCD'[i], new THREE.InterleavedBufferAttribute(f.buf, 4, i * 4)); g.instanceCount = 0; }
    const m = new THREE.ShaderMaterial({name: label + ' ' + name, uniforms: {...U, ...uniforms}, vertexShader: GL + shader[0], fragmentShader: GL + shader[1], ...opt}); m.toneMapped = false;
    f.mesh = new THREE.Mesh(g, m); f.mesh.name = label + '_' + name; f.mesh.frustumCulled = false; f.mesh.matrixAutoUpdate = false; f.mesh.renderOrder = order; f.mesh.visible = false; group.add(f.mesh); return f;
  }
  function upload(f, n) { if (!n && !f.n) return; f.n = f.g.instanceCount = n; f.mesh.visible = n > 0; if (!n) return; f.buf.clearUpdateRanges(); f.buf.addUpdateRange(0, n * f.vecs * 4); f.buf.needsUpdate = true; }

  // neighbours: whatever is missing or throws must not stop the frame
  const warned = new Set();
  function call(o, names, a, b, c, d, e, g) { if (o) for (let i = 0; i < names.length; i++) { const n = names[i]; if (typeof o[n] === 'function') { try { return o[n](a, b, c, d, e, g); } catch (x) { if (!warned.has(n)) { warned.add(n); console.warn(label + ': ' + n + ': ' + x.message); } return undefined; } } } return undefined; }
  const N = {roar: ['wave', 'waveRoar', 'roar'], fire: ['fire', 'fireLoop'], siren: ['siren', 'airRaid'], sea: ['sea'], wind: ['wind'], collapse: ['collapse'], steam: ['steam'], jet: ['jet'], metal: ['metal'], servo: ['servo'], boom: ['boom'], thud: ['thud'], glass: ['glass'], push: ['push'], hurt: ['hurt'], light: ['light'], scorch: ['scorch'], sparks: ['sparks'], grade: ['grade']};
  const say = (k, a, b, c, d) => call(ctx.sound, N[k], a, b, c, d), fx = (k, a, b, c, d, e, g) => call(ctx.fx, N[k], a, b, c, d, e, g), MOVE = ['move', 'set'], END = ['stop', 'end'];
  const pulse = (s, ms = 70) => { try { ctx.pulse?.('left', s, ms); ctx.pulse?.('right', s, ms); } catch {} };
  const loops = new Map(), levels = new Map();
  const loop = (k, p) => { if (!loops.has(k)) loops.set(k, say(k, p) || null); }, moveLoop = (k, p) => { const h = loops.get(k); if (h) call(h, MOVE, p); }, endLoop = k => { const h = loops.get(k); loops.delete(k); if (h) call(h, END); };
  const level = (k, v) => { v = Math.round(v * 25) / 25; if (levels.get(k) === v) return; levels.set(k, v); say(k, v); };
  const push = (p, r, v, dt) => { call(ctx.phys, N.push, p, r, v, dt); call(ctx.army, N.push, p, r, v, dt); };
  const NONE = [], units = () => Array.isArray(ctx.army?.units) ? ctx.army.units : NONE;
  const score = n => { try { ctx.addScore?.(n); } catch {} };

  // light and fog of the whole place; my shaders follow the same numbers
  const own = {fog: L.fog ? L.fog.strength ?? 1 : 0, near: L.fog?.near ?? 30, far: L.fog?.far ?? 200}, day = {want: 1, fog: own.fog, near: own.near, far: own.far, c: V(...horizon), rate: .6}; let graded = false;
  function grade(g, rate = .6) { graded = true; day.want = g.exposure ?? 1; day.rate = rate; day.fog = g.fog ?? own.fog; day.near = g.near ?? own.near; day.far = g.far ?? own.far; day.c.fromArray(g.fogColor || horizon); call(W, N.grade, {...g, rate}); }
  function stepDay(dt) { const k = 1 - Math.exp(-day.rate * dt * 2.2), f = U.uFog.value; U.uDay.value += (day.want - U.uDay.value) * k; f.x += (day.near - f.x) * k; f.y += (day.far - f.y) * k; f.z += (day.fog - f.z) * k; U.uFogC.value.lerp(day.c, k); }
  function resetDay() { day.want = U.uDay.value = 1; U.uFog.value.set(day.near = own.near, day.far = own.far, day.fog = own.fog); U.uFogC.value.copy(day.c.fromArray(horizon)); if (graded) { graded = false; call(W, N.grade, {}); } }

  // soft puffs: spray, dust, smoke, steam
  const P = Array.from({length: maxPuffs}, () => ({p: V(), v: V(), t: 0, life: 1, s: 1, grow: 0, a: 0, r: 1, g: 1, b: 1, rot: 0, spin: 0, seed: 0, grav: 0, drag: 1, kind: 0})); let nextP = 0;
  const puffs = family('puffs', quad(), PUFF, {max: maxPuffs, vecs: 3, order: 14, ...ALPHA});
  function puff(x, y, z, vx, vy, vz, size, life, c, a, grow = 1, grav = 0, drag = .6, kind = 0) {
    if (!Number.isFinite(x + y + z + vx + vy + vz)) return; const q = P[nextP], k = rr(.88, 1.1); nextP = (nextP + 1) % maxPuffs; q.p.set(x, y, z); q.v.set(vx, vy, vz); q.t = q.life = life; q.s = size; q.grow = grow; q.a = a; q.r = c[0] * k; q.g = c[1] * k; q.b = c[2] * k; q.rot = R() * TAU; q.spin = rr(-.4, .4); q.seed = R() * 4; q.grav = grav; q.drag = drag; q.kind = kind;
  }
  function stepPuffs(dt) {
    let n = 0; const D = puffs.data;
    for (const q of P) { if (q.t <= 0) continue; q.t -= dt; const k = 1 - Math.max(0, q.t) / q.life, e = Math.exp(-q.drag * dt); q.v.x *= e; q.v.y = q.v.y * e - q.grav * dt; q.v.z *= e; q.p.addScaledVector(q.v, dt); q.rot += q.spin * dt; const o = n++ * 12;
      D[o] = q.p.x; D[o + 1] = q.p.y; D[o + 2] = q.p.z; D[o + 3] = q.s * (1 + q.grow * k); D[o + 4] = q.r; D[o + 5] = q.g; D[o + 6] = q.b; D[o + 7] = q.a * Math.min(1, k * 9) * (1 - k * k); D[o + 8] = q.rot; D[o + 9] = q.seed; D[o + 10] = q.kind; D[o + 11] = k; }
    upload(puffs, n);
  }

  // things a bullet can hit: ctx.fire and ctx.explode are wrapped, so every gun and blast finds them
  const targets = [], _a = V(), _b = V(), _c = V(), _d = V();
  const target = (p, r, hp, hit) => { const t = {p, r, hp, full: hp, hit, on: true}; targets.push(t); return t; };  // hit(t, dead)
  function strike(t, dmg) { if (!t.on || !(dmg > 0)) return; t.hp -= dmg; const dead = t.hp <= 0; if (dead) t.on = false; try { t.hit(t, dead); } catch (e) { console.warn(label + ': ' + e.message); } }
  const oldFire = ctx.fire, oldExplode = ctx.explode; let gone = false;
  const myFire = o => {
    const res = oldFire(o); if (gone || !targets.length || !res || o.team === 'enemy' || !ok(o.from) || !ok(o.dir)) return res;
    _a.copy(o.dir).normalize(); let best = null, max = res.kind === 'air' || !ok(res.point) ? 220 : _b.copy(res.point).sub(o.from).length() + .6;
    for (const t of targets) { if (!t.on) continue; _b.copy(t.p).sub(o.from); const along = _b.dot(_a), r = t.r + along * .006; if (along < 0 || along - r > max) continue; if (_b.lengthSq() - along * along < r * r) { best = t; max = Math.max(0, along - r); } }  // a little kinder far away
    if (best) { _c.copy(o.from).addScaledVector(_a, max); fx('sparks', _c, _d.copy(_a).negate(), _a); say('metal', _c); if (o.team === 'player') { G.hits = (G.hits || 0) + 1; score(10); } strike(best, o.dmg ?? 1); }
    return res;
  };
  const myExplode = o => { const res = oldExplode(o); if (!gone && o && ok(o.p) && o.team !== 'enemy') for (const t of targets) if (t.on && t.p.distanceTo(o.p) < (o.r ?? 3) + t.r) strike(t, o.dmg ?? 4); return res; };
  if (oldFire) ctx.fire = myFire; if (oldExplode) ctx.explode = myExplode;

  // places from the layout, with stand-ins ([x, height over the ground, z])
  const spot = e => { const p = Array.isArray(e) ? e : e?.p; return Array.isArray(p) ? {...(Array.isArray(e) ? {} : e), p: V(...p)} : null; };
  function spots(key, types, other) {
    const listed = Array.isArray(L[key]) ? L[key].map(spot).filter(s => s && ok(s.p)) : []; if (listed.length) return listed.map(s => ({...s, mine: !s.id && !s.prop}));
    const from = (L.props || []).filter(p => types.includes(p.type) && Array.isArray(p.p)).map(p => ({id: p.id, p: V(...p.p), mine: false})); return from.length ? from : other.map(([x, y, z]) => ({p: V(x, gy(x, z) + y, z), mine: true}));
  }

  function run(def) {  // def: {name, len, texts, start(opt), step(dt), stop(), say(), lost, dispose()}
    const S = {i: 0, t: 0, pt: 0, k: 0, len: def.len.slice(), on: false}, goal = {done: 0, of: 0}, out = {name: '', phase: '', t: 0, goal, failed: false, text: ''}; let words = -1, bad = false;
    const next = () => { if (S.on && S.i < 5) { S.i++; S.pt = S.k = 0; words = -1; } };
    function stop() { if (S.on) { S.on = false; call(def, END); } for (const k in F) { F[k].mesh.visible = false; F[k].n = 0; } for (const q of P) q.t = 0; targets.length = 0; for (const k of [...loops.keys()]) endLoop(k); for (const [k, v] of levels) if (v) level(k, 0); resetDay(); S.i = S.t = S.pt = S.k = 0; goal.done = goal.of = 0; out.failed = false; words = -1; }
    function start(opt = {}) { if (gone) return false; stop(); S.len = def.len.slice(); S.on = true; bad = false; try { def.start(opt || {}); } catch (x) { console.error(def.name + ': ' + (x.stack || x.message)); stop(); return false; } return true; }
    function step(dt) {
      if (gone || !S.on || !(dt > 0) || !Number.isFinite(dt)) return; dt = Math.min(dt, .1); U.uT.value = (U.uT.value + dt) % 7200; S.t += dt; S.pt += dt; const len = S.len[S.i] ?? Infinity; S.k = Number.isFinite(len) ? clamp(S.pt / len, 0, 1) : 0;
      try { def.step(dt); } catch (x) { if (!bad) { bad = true; console.error(def.name + ': ' + (x.stack || x.message)); } }
      if (S.on && S.pt >= len) next(); stepDay(dt); stepPuffs(dt);
    }
    function state() { out.name = S.on ? def.name : ''; out.phase = S.on ? PHASES[S.i] : ''; out.t = S.t; if (!S.on) { out.text = ''; return out; } const w = out.failed ? -2 : S.i * 1e6 + Math.floor(S.pt) * 100 + goal.done; if (w !== words) { words = w; out.text = out.failed ? def.lost : def.texts[S.i] ?? def.say(); } return out; }
    function dispose() { if (gone) return; stop(); gone = true; if (ctx.fire === myFire) ctx.fire = oldFire; if (ctx.explode === myExplode) ctx.explode = oldExplode; for (const k in F) { F[k].g.dispose(); F[k].mesh.material.dispose(); } call(def, ['dispose']); ownNoise?.dispose(); group.removeFromParent(); }
    return {S, goal, out, next, api: {start, step, stop, state, dispose, group, targets, test: {S, F, U, P, next}}};
  }
  return {L, G, W, U, F, gy, family, upload, call, say, fx, pulse, loop, moveLoop, endLoop, level, push, units, score, grade, puff, target, spots, run, group};
}
