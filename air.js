// air.js: everything that flies high. Enemy jets, dropships and the command ship LEVIATHAN, and the two blue jets of an air strike. Model convention: nose +z, y up, metres.
import * as THREE from 'three';
import {clone as cloneSkinned} from './jsm/utils/SkeletonUtils.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion();
const {clamp, lerp} = THREE.MathUtils, UP = V(0, 1, 0), X = V(1, 0, 0), Z = V(0, 0, 1);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), ease = t => t * t * (3 - 2 * t), ok = p => !!p && Number.isFinite(p.x + p.y + p.z);
const toward = (a, b, s) => a < b ? Math.min(b, a + s) : Math.max(b, a - s);
const FAR = 60, G9 = 9.8;

// cell: which piece of the wreck a triangle belongs to
const DEF = {
  jet: {hp: 13, score: 600, scrap: 45, pool: 6, cap: 4, r: 8,
    cell: (x, y, z, n) => x > 1.45 + Math.sin(z * 3) * .15 ? 'wingL' : x < -1.45 - Math.sin(z * 4) * .15 ? 'wingR' : z > 2.4 + Math.sin(x * 9) * .2 ? 'nose' : z < -3 + Math.sin(x * 7) * .2 ? 'tail' : 'mid'},
  dropship: {hp: 36, eng: 6, score: 700, scrap: 60, pool: 3, cap: 3, r: 9,
    cell: (x, y, z, n) => /^ramp/.test(n) ? n : /^(eng|fan)\d/.test(n) ? 'eng' + n[3] : z > 2 + Math.sin(x * 5) * .3 ? 'nose' : z < -1.6 + Math.sin(y * 6) * .3 ? 'tail' : 'mid'},
  leviathan: {hp: 50, eng: 17, tur: 14, score: 6000, scrap: 300, pool: 1, cap: 1, r: 17,
    cell: (x, y, z, n) => /^(eng|fan)\d/.test(n) ? 'eng' + n[3] : /^(yaw|pitch)\d/.test(n) ? partOf(n) : /^door/.test(n) ? n : 'hull'},
};
// which breakable part a bone (and zone) belongs to
const partOf = n => { const e = /eng(\d)/.exec(n), t = /(?:yaw|pitch)(\d)/.exec(n); return e ? 'eng' + e[1] : t ? 'turret' + 'AB'[+t[1]] : /core/.test(n) ? 'core' : /eng/.test(n) ? 'eng' : 'body'; };

export function createAir(ctx, host = {}) {
  const {scene, G, head} = ctx, L = ctx.L || {}, rnd = ctx.rnd || Math.random, range = (a, b) => a + (b - a) * rnd(), said = new Set();
  const once = (k, e) => { if (!said.has(k)) { said.add(k); console.warn('air:', k, e.message); } };
  const call = (mod, fn, a, b, c, d) => { const o = ctx[mod]; if (typeof o?.[fn] !== 'function') return undefined; try { return o[fn](a, b, c, d); } catch (e) { once(mod + '.' + fn, e); return undefined; } };
  const ask = (fn, a, b, c, d, e) => { if (typeof host[fn] !== 'function') return undefined; try { return host[fn](a, b, c, d, e); } catch (err) { once('host.' + fn, err); return undefined; } };
  const fx = (fn, a, b, c, d) => call('fx', fn, a, b, c, d), say = (fn, a, b) => call('sound', fn, a, b);
  const ground = (x, z) => { let y; try { y = ctx.groundY?.(x, z); } catch { /* outside the map */ } return Number.isFinite(y) ? y : L.floors?.arena ?? 0; };
  const listOr = (a, d) => Array.isArray(a) && a.length ? a : d, v3 = p => V(...(p?.p || p || [0, 0, 0]));
  // ---------------------------------------------------------------- places
  const LINES = listOr(L.jets, [{from: [-190, 46, -95], to: [190, 40, -60]}, {from: [170, 52, -130], to: [-190, 44, -45]}, {from: [40, 50, -260], to: [-30, 42, 120]}]).map(j => ({a: v3(j.from), b: v3(j.to)}));
  const ENTER = listOr(L.spawns?.air, [{p: [-70, 46, -230]}, {p: [60, 50, -240]}]).map(v3).map(p => p.setLength(Math.max(p.length(), 235)).setY(48)), DROPS = listOr(L.spawns?.drop, [{p: [-14, 0, -34]}, {p: [13, 0, -30]}, {p: [-3, 0, -42]}]).map(v3);
  const STREET = L.stage === 'city', HOVER = L.leviathan ? v3(L.leviathan) : V(0, 17, -44), SUN = L.sun?.dir ? V(...L.sun.dir).normalize() : null;
  for (const l of LINES) l.a.z = Math.max(l.a.z, STREET ? -560 : -310);  // the hills at the border begin at 440 m
  // In the city the towers beside the street reach 127 m, and those across it behind the player 50 m (z 60) and 78 m (z 135): only the boulevard and the harbour are open to low flight.
  if (STREET) {
    LINES.forEach((l, i) => { if (Math.abs(l.a.x - l.b.x) > 100) { l.a.set(150 * Math.sign(l.a.x), l.a.y, -112 - i * 9); l.b.set(-l.a.x, l.b.y, -128 - i * 5); } else l.b.y = 108; });
    for (const p of ENTER) p.set(clamp(p.x, -40, 40), 48, -230);
    for (const p of DROPS) if (p.z > -86) p.x = clamp(p.x, -9, 9); else if (Math.abs(p.x) > 12) p.z = Math.min(p.z, -95);  // room for the engines beside the facades
  }
  const walled = p => STREET ? p.z > 10 || p.z > -95 && Math.abs(p.x) > 16 || p.z > -190 && Math.abs(p.x) > 170 : p.z < -320;
  const LIT = SUN && SUN.y > .12;

  // ---------------------------------------------------------------- models
  const grp = new THREE.Group(); grp.name = 'air'; scene.add(grp);
  const T = {}, units = [], own = [], keep = o => (own.push(o), o);
  const asset = n => { try { return ctx.assets(n) || null; } catch { return null; } };
  const strip = n => n.replace(/^[a-z]{1,2}_/, '');
  const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = Q(), _q2 = Q(), _s = V();
  const _a = V(), _b = V(), _c = V(), _d = V(), _e = V(), _f = V(), _g = V(), _h = V(), _lo = V(), _ld = V(), _w = V();
  function nodesOf(root) {  // every named node or bone: its rest pose and how its parent lies in the model
    const by = {}; root.updateMatrixWorld(true);
    root.traverse(o => { if (!o.name || o === root) return; const pq = o.parent.getWorldQuaternion(Q()); by[strip(o.name)] ??= {o, lq: o.quaternion.clone(), lp: o.position.clone(), ls: o.scale.clone(), pq, pi: pq.clone().invert(), at: o.getWorldPosition(V())}; });
    return by;
  }
  function pieces(root, cell) {  // the model cut once into wreck pieces, each round its own centre
    const bins = {}, p = [V(), V(), V()], n = V(), nm = new THREE.Matrix3();
    root.updateMatrixWorld(true);
    root.traverse(o => {
      if (!o.isMesh || /_lod|flame|burner/.test(o.name)) return;
      const g = o.geometry, a = g.attributes, N = g.index ? g.index.count : a.position.count, id = g.index ? i => g.index.getX(i) : i => i; nm.getNormalMatrix(o.matrixWorld);
      let q = o, own = ''; while (q && q !== root && !own) { if (q.name && !/^mesh/.test(q.name)) own = strip(q.name); q = q.parent; }
      for (let i = 0; i + 2 < N; i += 3) {
        for (let k = 0; k < 3; k++) o.getVertexPosition(id(i + k), p[k]).applyMatrix4(o.matrixWorld);
        const name = o.isSkinnedMesh ? strip(o.skeleton.bones[a.skinIndex.getX(id(i))].name) : own, key = cell((p[0].x + p[1].x + p[2].x) / 3, (p[0].y + p[1].y + p[2].y) / 3, (p[0].z + p[1].z + p[2].z) / 3, name), B = bins[key] ||= {pos: [], nor: [], uv: [], col: []};
        for (let k = 0; k < 3; k++) { const j = id(i + k); B.pos.push(p[k].x, p[k].y, p[k].z); n.fromBufferAttribute(a.normal, j).applyMatrix3(nm).normalize(); B.nor.push(n.x, n.y, n.z); if (a.uv) B.uv.push(a.uv.getX(j), a.uv.getY(j)); if (a.color) B.col.push(a.color.getX(j), a.color.getY(j), a.color.getZ(j)); }
      }
    });
    return Object.entries(bins).map(([key, B]) => {
      const g = keep(new THREE.BufferGeometry()), f = (a, k) => new THREE.BufferAttribute(new Float32Array(a), k);
      g.setAttribute('position', f(B.pos, 3)); g.setAttribute('normal', f(B.nor, 3)); if (B.uv.length) g.setAttribute('uv', f(B.uv, 2)); if (B.col.length) g.setAttribute('color', f(B.col, 3));
      g.computeBoundingBox(); const c = g.boundingBox.getCenter(V()), size = g.boundingBox.getSize(V()).max(V(.1, .1, .1)); g.translate(-c.x, -c.y, -c.z); g.computeBoundingSphere();
      return {key, g, c, size};
    });
  }
  const box = new THREE.Box3();
  function template(type) {
    if (T[type] !== undefined) return T[type];
    const src = asset(type); if (!src) return T[type] = null;
    const root = cloneSkinned(src); root.position.set(0, 0, 0); root.quaternion.identity(); root.updateMatrixWorld(true);
    let mat = null; root.traverse(o => { if (o.isMesh && !mat) mat = [o.material].flat()[0]; });
    if (!mat) return T[type] = null;
    const burnt = keep(mat.clone()); burnt.color?.multiplyScalar(.34); burnt.emissive?.setScalar(0); burnt.side = THREE.DoubleSide; if ('metalness' in burnt) burnt.metalness *= .5;
    const info = ctx.info?.hit?.[type] || [], D = DEF[type]; box.setFromObject(root);
    const hits = info.map(h => ({c: V(...h.c), r: h.r, bone: h.bone, zone: h.zone, part: partOf(h.bone + ' ' + h.zone)}));
    return T[type] = {src, burnt, hits, low: -box.min.y, back: box.min.z, span: box.max.x * .96, pieces: pieces(root, D.cell)};
  }
  const marks = ctx.info?.markers || {};
  function make(type) {
    const t = template(type); if (!t) return null;
    const root = new THREE.Group(), hi = cloneSkinned(t.src), U = {uTeam: {value: 0}, uFloor: {value: -99}, uDead: {value: 0}}, mats = [], own = new Map(); root.rotation.order = 'YXZ';
    const prep = m => { let c = own.get(m); if (!c) { c = m.clone(); if (host.dress) ask('dress', c, U); own.set(m, c); mats.push(c); c.userData.glow = c.emissiveIntensity ?? 1; } return c; };
    const add = o => { o.position.set(0, 0, 0); o.quaternion.identity(); o.visible = true; o.traverse(m => { if (m.isMesh) { m.material = Array.isArray(m.material) ? m.material.map(prep) : prep(m.material); m.frustumCulled = false; m.castShadow = m.receiveShadow = false; } }); root.add(o); return o; };
    add(hi); const by = nodesOf(hi), near = [], lo = []; hi.traverse(o => { if (o.isMesh) (/_lod/.test(o.name) ? lo : near).push(o); }); for (const o of lo) o.visible = false;  // the light mesh hangs on the same bones
    const u = {id: units.length, air: true, type, def: DEF[type], team: 'enemy', root, near, lo, far: false, by, U, mats, t: T[type], alive: false, dying: 0, wreck: 0, hp: 0, maxHp: 1, state: 'off', time: 0, vel: V(), h: 0, g: 0, yr: 0, pr: 0, bank: 0, bankV: 0, speed: 0, burn: 0,
      goal: V(), acc: V(), wind: V(), mode: '', line: null, flip: false, tgt: V(), dir: V(), away: V(), lz: null, home: V(), off: {}, eng: [0, 0, 0, 0], tur: [0, 0], turA: [0, 0], turP: [0, 0], roll: 0, pitch: 0, ammo: 0, shot: 0, rounds: 0, struck: false, cool: 0, busy: 0, run: 0, tilt: 0, ramp: 0, out: 0, face: 0, sound: null, loud: false, open: 0, phase: 0, salvo: 0, salvoT: 0, gun: 0, lag: 0, bombs: 0, prone: 0,
      tail: 'air' + units.length, tipA: 'tipA' + units.length, tipB: 'tipB' + units.length, eng3: [], noz: [], muz: [], span: t.span, heart: t.hits.find(h => h.part === 'core')?.c || V(), flash: 0, burning: null, mist: 0, mist2: false,
      bits: t.pieces.map(p => { const m = new THREE.Mesh(p.g, t.burnt); m.visible = false; m.frustumCulled = true; grp.add(m); return {...p, m, h: null, t: 0}; })};
    // where the jets of fire come out, and the muzzles
    const mk = n => marks[type + '_' + n] ? V(...marks[type + '_' + n]) : null;
    if (type === 'jet') { u.eng3 = [mk('engineA'), mk('engineB')].filter(Boolean); if (!u.eng3.length) u.eng3 = [V(0, 0, t.back)]; u.muz = [mk('gun') || V(0, 0, 5)]; }
    else for (let k = 0; k < 4; k++) { const c = by['eng' + k]?.at || t.hits.find(h => h.part === 'eng' + k)?.c || V(); u.eng3.push(c.clone()); u.noz.push((mk('eng' + k) || c.clone().add(V(0, -1, 0))).sub(c)); }
    root.visible = false; grp.add(root); units.push(u);
    return u;
  }
  if (L.stage !== 'warehouse') for (const [type, d] of Object.entries(DEF)) if (type !== 'leviathan' || L.stage !== 'border') for (let i = 0; i < d.pool; i++) if (!make(type)) break;
  const types = Object.keys(DEF).filter(k => asset(k));

  // ---------------------------------------------------------------- one mesh for all flames, one for all marks on the ground, one for rockets and bombs
  const FL = 40, MK = 72, SH = 20;
  function inst(geo, mat, n, order) {
    const m = new THREE.InstancedMesh(keep(geo), keep(mat), n), k = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    if (order !== null) { k.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aK', k); m.renderOrder = order; } m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.count = 0; m.visible = false; grp.add(m); return m;
  }
  const clock = {value: 0};
  const cone = new THREE.CylinderGeometry(1, .22, 1, 14, 6, true).rotateX(Math.PI / 2).translate(0, 0, -.5);
  const flames = inst(cone, new THREE.ShaderMaterial({transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: {t: clock}, vertexShader: `attribute vec4 aK; varying float l, f; varying vec4 k; varying vec3 q;
    void main() { l = -position.z; k = aK; q = position; vec3 n = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * vec3(position.xy, 0.)); vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.); f = abs(dot(n, normalize(cameraPosition - w.xyz))); gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: `uniform float t; varying float l, f; varying vec4 k; varying vec3 q;
    void main() { float a = atan(q.y, q.x), n = .72 + .28 * sin(a * 3. + l * 9. - t * 47.) * sin(a * 5. - l * 14. - t * 61.), d = .75 + .5 * smoothstep(.55, 1., sin(l * 26. - .6)) * (1. - l);
      float s = pow(max(f, 0.), 1.6) * pow(1. - l, 1.5) * n * d; vec3 c = mix(k.rgb, vec3(1.), pow(1. - l, 7.) * .85);
      if (k.a < 0.) { float b = sin(a * 2. + l * 7. - t * 23.) + sin(a * 3. - l * 11. - t * 31. + 1.7) + sin(a * 5. + l * 17. - t * 41.); s = pow(f, 1.2) * smoothstep(0., .22, l) * smoothstep(1., .35, l) * smoothstep(-.6, 1.6, b); c = mix(vec3(1., .22, .03), vec3(1., .68, .26), smoothstep(.2, 2., b) * (1. - l)); }  // open fire: torn tongues, no nozzle
      gl_FragColor = linearToOutputTexel(vec4(c * s * abs(k.a), 1.)); }`}), FL, 7);
  const signs = inst(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, uniforms: {t: clock}, vertexShader: `attribute vec4 aK; varying vec2 q; varying vec4 k; void main() { q = uv * 2. - 1.; k = aK; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.); }`,
  fragmentShader: `uniform float t; varying vec2 q; varying vec4 k;
    void main() { if (k.x < .5) { float b = max(smoothstep(1., .25, length(q * vec2(4.2, 1.02))), smoothstep(1., .3, length((q - vec2(0., .22)) * vec2(1.05, 2.9)))); gl_FragColor = vec4(0., 0., 0., b * k.y); return; }
      float y = q.y - abs(q.x) * .55, c = smoothstep(.1, .16, y + .35) * smoothstep(.34, .28, y + .02) * step(abs(q.x), .86), e = smoothstep(.9, .94, abs(q.x)) * step(abs(q.x), .99);
      float a = (c * (.35 + .65 * k.z) + e * .8) * k.y; gl_FragColor = linearToOutputTexel(vec4(mix(vec3(.95, .1, .02), vec3(1., .55, .12), k.z), a)); }`}), MK, 1);
  let missile = null; { const m = asset('missile'); let g = null, mat = null; m?.updateMatrixWorld(true); m?.traverse(o => { if (o.isMesh && !g) { g = o.geometry.clone(); g.applyMatrix4(_m.copy(m.matrixWorld).invert().multiply(o.matrixWorld)); mat = o.material.clone(); } }); if (g && marks.missile_flame?.[2] > 0) g.rotateY(Math.PI);  // rounds are modelled nose to -z
    missile = inst(g || new THREE.CylinderGeometry(.09, .13, 2.2, 10).rotateX(Math.PI / 2), mat || new THREE.MeshStandardMaterial({color: 0xb9b4a6, roughness: .45, metalness: .4}), SH, null); }
  let nF = 0, nM = 0, nS = 0;
  const white = V(1, 1, 1);
  function flame(p, q, r, len, cr, cg, cb, a) { if (nF >= FL || !(Math.abs(a) > .01)) return; _m.compose(p, q, _s.set(r, r, len * (.9 + rnd() * .2))).toArray(flames.instanceMatrix.array, nF * 16); const k = flames.geometry.attributes.aK.array, i = nF++ * 4; k[i] = cr; k[i + 1] = cg; k[i + 2] = cb; k[i + 3] = a; }
  function sign(x, z, yaw, w, l, kind, a, on) { if (nM >= MK) return; _m.compose(_s.set(x, ground(x, z) + (kind ? .07 : .045), z), _q2.setFromAxisAngle(UP, yaw), _w.set(w, 1, l)).toArray(signs.instanceMatrix.array, nM * 16); const k = signs.geometry.attributes.aK.array, i = nM++ * 4; k[i] = kind; k[i + 1] = a; k[i + 2] = on; }
  function flush(m, n) { m.count = n; m.visible = n > 0; if (n) { m.instanceMatrix.needsUpdate = true; const k = m.geometry.attributes.aK; if (k) k.needsUpdate = true; } }

  // ---------------------------------------------------------------- small helpers
  let dead = false, time = 0, frame = 0, attackT = 0, warn = null, ms = 0, peak = 0;
  const stats = {runs: 0, rounds: 0, missiles: 0, popped: 0, landed: 0, crashes: 0, kills: 0};
  const world = (u, v, out) => out.copy(v).applyQuaternion(u.root.quaternion).add(u.root.position);
  function turn(u, name, axis, a) { const n = u.by[name]; if (n) n.o.quaternion.copy(n.pi).multiply(_q.setFromAxisAngle(axis, a)).multiply(n.pq).multiply(n.lq); }
  function slide(u, name, x) { const n = u.by[name]; if (n) n.o.position.copy(n.lp).add(_w.set(x, 0, 0).applyQuaternion(n.pi)); }
  function barrel(u, k, out, s = 'A') {  // the mouth of a turret's gun, as it points now
    const y = u.by['yaw' + k], p = u.by['pitch' + k], m = marks['leviathan_muzzle' + k + s]; if (!y || !p || !m) return world(u, u.t.hits.find(h => h.part === 'turret' + 'AB'[k])?.c || u.heart, out);
    out.set(m[0], m[1], m[2]).sub(p.at).applyAxisAngle(X, u.turP[k]).add(p.at).sub(y.at).applyAxisAngle(UP, u.turA[k]).add(y.at); return out.applyQuaternion(u.root.quaternion).add(u.root.position);
  }
  const hide = (u, part, on = true) => { u.off[part] = on; for (const k in u.by) if (partOf(k) === part && part !== 'body') { const n = u.by[k]; if (on) n.o.scale.setScalar(1e-4); else n.o.scale.copy(n.ls); } };
  function clear(a, b, gap = .3) { const l = _w.subVectors(b, a).length(); if (l < .1) return true; const h = call('phys', 'ray', a, _w.divideScalar(l), l - gap, NOPROPS); return !h || h.t >= l - gap; }
  const NOPROPS = {props: false}, PROPS = {props: true}, BLAST = {p: V(), r: 1, dmg: 1, force: 1, team: '', size: 1}, SHOT = {from: V(), dir: V(), dmg: .7, force: 7, team: 'enemy', range: 300, weapon: 'jet'};
  function blast(p, r, dmg, force, team, size) { if (!ok(p)) return; BLAST.p.copy(p); BLAST.r = r; BLAST.dmg = dmg; BLAST.force = force; BLAST.team = team; BLAST.size = size; try { ctx.explode?.(BLAST); } catch (e) { once('explode', e); } }
  const inFront = p => Math.abs(Math.atan2(p.x - head.x, head.z - p.z)) < Math.PI / 3;
  const count = team => { let n = 0; for (const u of units) if (u.team === team && (u.alive || u.type === 'leviathan' && u.dying)) n++; return n; };
  const quiet = u => { try { u.sound?.stop?.(); } catch (e) { once('stop', e); } u.sound = null; };
  function hear(u, name) { const p = u.root.position; if (!u.loud) { u.loud = true; const s = say(name, p); u.sound = s && typeof s === 'object' ? s : null; } try { u.sound?.move?.(p); } catch (e) { once('move', e); } }

  // ---------------------------------------------------------------- pieces of a wreck
  function throwBit(u, b, from, speed) {
    if (b.h) call('phys', 'remove', b.h);
    const m = b.m; world(u, b.c, m.position); m.quaternion.copy(u.root.quaternion); m.scale.setScalar(1); m.visible = true; b.t = range(13, 17);
    _d.subVectors(m.position, from); if (_d.lengthSq() < .01) _d.set(rnd() - .5, 1, rnd() - .5); _d.normalize().multiplyScalar(speed * range(.6, 1.2)); _d.y = Math.abs(_d.y) + speed * range(.3, .8);
    _d.addScaledVector(u.vel, u.alive ? .8 : .3);
    if ((m.position.x - head.x) ** 2 + (m.position.z - head.z) ** 2 < 900) { _e.subVectors(m.position, head).setY(0).normalize(); const k = _d.dot(_e); if (k < 0) _d.addScaledVector(_e, -k * 1.4); }  // never at the player's face
    b.h = call('phys', 'body', m, {shape: 'box', size: b.size.clone().multiplyScalar(.82), mass: clamp(b.size.x * b.size.y * b.size.z * 60, 20, 1500), vel: _d.clone(), spin: V(range(-1, 1), range(-1, 1), range(-1, 1)).multiplyScalar(clamp(9 / b.size.length(), .5, 3)), surface: 'metal', life: 40}) ?? null;
    if (!b.h) b.t = .01;
  }
  function stepBits(u, dt) { for (const b of u.bits) if (b.t > 0) { b.t -= dt; if (b.t < 1) b.m.scale.setScalar(Math.max(.001, b.t)); if (b.t > 8 && (frame + u.id) % 9 === 0 && b.size.length() > 1.5) fx('smoke', b.m.position, .7, 1, .13); if (b.t <= 0) dropBit(b); } }
  function dropBit(b) { if (b.h) call('phys', 'remove', b.h); b.h = null; b.t = 0; b.m.visible = false; }
  function bury(u, bits = true) { quiet(u); u.loud = false; u.alive = false; u.dying = u.wreck = 0; u.state = 'off'; u.root.visible = false; try { u.burning?.stop?.(); } catch { /* gone already */ } u.burning = null; if (warn === u) warn = null; fx('hideBeam', u.tail); if (bits) for (const b of u.bits) dropBit(b); }

  // ---------------------------------------------------------------- arriving
  function spawn(kind, team = 'enemy', opt = {}) {
    const D = DEF[kind]; if (dead || !D || !template(kind)) return null; opt ||= {};
    if (kind === 'leviathan' && units.some(u => u.type === kind && (u.alive || u.dying))) return null;
    if (team === 'enemy') { let n = 0; for (const u of units) if (u.type === kind && u.alive && u.team === team) n++; if (n >= D.cap) return null; }
    let u = units.find(u => u.type === kind && !u.alive && !u.dying && !u.bits.some(b => b.t > 0)) || units.find(u => u.type === kind && !u.alive && !u.dying);
    if (!u && !units.some(u => u.type === kind)) u = make(kind); if (!u) return null;
    bury(u);
    Object.assign(u, {team, alive: true, hp: D.hp, maxHp: D.hp, time: 0, h: 0, g: 0, yr: 0, pr: 0, bank: 0, bankV: 0, burn: 0, mode: '', state: 'come', roll: 0, pitch: 0, ammo: 2, shot: 0, rounds: 0, struck: false, cool: range(2, 4), busy: 0, run: 0, tilt: 0, ramp: 0, out: 0, face: 0, open: 0, phase: 0, salvo: 0, salvoT: 0, gun: 0, lag: 0, bombs: 0, flash: 0, mist: 0, flip: rnd() < .5});
    u.vel.set(0, 0, 0); u.acc.set(0, 0, 0); u.wind.set(0, 0, 0); u.eng.fill(D.eng || 0); u.tur.fill(D.tur || 0); u.turA.fill(0); u.turP.fill(0);
    for (const k in u.off) hide(u, k, false);
    for (const k in u.by) { const n = u.by[k]; n.o.quaternion.copy(n.lq); n.o.position.copy(n.lp); n.o.scale.copy(n.ls); }
    u.U.uTeam.value = team === 'ally' ? 1 : 0; u.U.uDead.value = 0; for (const m of u.mats) if (m.emissive) m.emissiveIntensity = m.userData.glow;
    u.root.visible = true; 
    if (kind === 'jet') { u.speed = 78; nextLine(u); _a.subVectors(u.line.b, u.line.a).normalize(); u.root.position.copy(u.line.a).addScaledVector(_a, -60 - 45 * rnd()); u.h = Math.atan2(_a.x, _a.z); u.mode = 'line'; }
    else if (kind === 'dropship') {
      const free = DROPS.filter(p => !units.some(o => o !== u && o.alive && o.lz === p)); u.lz = ok(opt.p) ? V().copy(opt.p) : free[Math.floor(rnd() * free.length)] || DROPS[0];
      u.root.position.copy(ENTER[Math.floor(rnd() * ENTER.length)]); u.root.position.x += range(-8, 8); u.home.copy(u.root.position); u.vel.subVectors(u.lz, u.root.position).setY(0).normalize().multiplyScalar(30); u.h = Math.atan2(u.vel.x, u.vel.z); u.away.set(u.root.position.x < u.lz.x ? 1 : -1, 0, 0);
    } else { u.root.position.set(HOVER.x + 12, HOVER.y + 26, HOVER.z - 175); u.h = .25; u.vel.set(0, 0, 14); say('bossRoar', u.root.position); }
    if (ok(opt.at)) u.root.position.copy(opt.at);
    pose(u, 1e-3);
    return u;
  }

  // ---------------------------------------------------------------- how a jet flies: it rolls first, and the roll pulls it round
  function steer(u, dt, max = .62) {
    const p = u.root.position; if (walled(p)) u.goal.y = Math.max(u.goal.y, STREET ? 150 : 100); _a.subVectors(u.goal, p); const flat = Math.hypot(_a.x, _a.z), dh = wrap(Math.atan2(_a.x, _a.z) - u.h), dg = clamp(Math.atan2(_a.y, Math.max(30, flat)), -.5, .45) - u.g;
    u.yr = toward(u.yr, clamp(dh * 1.5, -max, max), .85 * dt); u.pr = toward(u.pr, clamp(dg * 1.6, -.32, .32), 1.1 * dt);
    u.h = wrap(u.h + u.yr * dt); u.g = clamp(u.g + u.pr * dt, -.7, .7);
    const low = ground(p.x, p.z) + 13; if (p.y < low) u.g = Math.max(u.g, toward(u.g, .35, 1.6 * dt));
    return flat;
  }
  function fly(u, dt) {
    const c = Math.cos(u.g); u.vel.set(Math.sin(u.h) * c, Math.sin(u.g), Math.cos(u.h) * c).multiplyScalar(u.speed);
    u.root.position.addScaledVector(u.vel, dt).addScaledVector(u.wind, dt * .1);
    const want = clamp(Math.atan2(u.speed * u.yr, G9) * 1.02, -1.35, 1.35); u.bankV = lerp(u.bankV, clamp((want - u.bank) * 3.4, -2.6, 2.6), 1 - Math.exp(-7 * dt)); u.bank += u.bankV * dt;
    u.root.rotation.set(-u.g - .035 - Math.abs(u.yr) * .13, u.h, -u.bank + Math.sin(time * 1.7 + u.id) * .012);
  }
  function nextLine(u) { u.flip = !u.flip; let l = LINES[Math.floor(rnd() * LINES.length)]; if (l === u.line && LINES.length > 1) l = LINES[(LINES.indexOf(l) + 1) % LINES.length]; u.line = l; u.missed = false; }
  const playing = () => G.state === 'play';
  const away = (u, next) => { u.mode = 'away'; u.next = next; u.shot = 0; u.wait = range(3, 8); };
  function aimRun(u) {  // a strafing run: always from the front, over the player, the line on the ground is fixed before the first round
    const a = STREET ? range(-.1, .1) : range(-.4, .4); u.dir.set(Math.sin(a), 0, Math.cos(a));
    u.tgt.set(head.x, 0, head.z); if (stats.runs < 1 || rnd() < .3) u.tgt.x += (rnd() < .5 ? -1 : 1) * range(1.8, 3);  // the first ones miss: the player learns to read them
    u.mode = 'run'; u.shot = 0; u.busy = 0; u.struck = false; u.root.position.copy(u.tgt).addScaledVector(u.dir, STREET ? -430 : -400).setY(56); u.h = Math.atan2(u.dir.x, u.dir.z);
  }
  const STRIP = 34, NEAR = 5;  // the line on the ground: this long, and this far past the player
  function stepJet(u, dt) {
    const p = u.root.position; u.cool -= dt; let burn = 0, v = 74;
    if (u.mode === 'line') {
      _b.subVectors(u.line.b, u.line.a); const len = _b.length(); _b.divideScalar(len); const s = _a.subVectors(p, u.line.a).dot(_b); u.goal.copy(u.line.a).addScaledVector(_b, Math.min(len + 60, Math.max(0, s) + 85));
      steer(u, dt); shootMissile(u, dt);
      if (s > len) away(u, 'run');
    } else if (u.mode === 'away') {  // straight on and up, out of sight, and in again from the start of its next pass: no turn can end in a tower or a hill
      burn = .7; v = 95; u.shot += dt; u.goal.set(p.x + Math.sin(u.h) * 200, 150, p.z + Math.cos(u.h) * 200); steer(u, dt);
      if (u.shot > u.wait && p.distanceTo(head) > 340) {
        if (u.next === 'run' && u.team === 'enemy' && playing()) aimRun(u);
        else { nextLine(u); _b.subVectors(u.line.b, u.line.a).normalize(); p.copy(u.line.a).addScaledVector(_b, -60); u.h = Math.atan2(_b.x, _b.z); u.mode = 'line'; u.ammo = 2; for (const k in u.by) if (/^miss/.test(k)) u.by[k].o.scale.copy(u.by[k].ls); }
        u.g = u.yr = u.pr = u.bank = u.bankV = 0;
      }
    } else if (u.mode === 'run') {
      _a.subVectors(p, u.tgt); const s = -_a.dot(u.dir), offA = Math.abs(wrap(Math.atan2(u.dir.x, u.dir.z) - u.h));  // s: metres still to go to the target
      u.goal.copy(u.tgt).addScaledVector(u.dir, -Math.max(-60, s - 90)); u.goal.y = ground(u.tgt.x, u.tgt.z) + (STREET ? clamp(53 + s * .05, 53, 64) : clamp(17 + s * .125, 17, 46)); steer(u, dt, .5);
      v = s > 190 ? 74 : 66;
      if (u.busy === 0) {  // the scream first, then the marks light up one after the other
        if (s < 128 + 66 * 2.4) { if (offA < .14 && s > 128 + 66 * 1.6 && playing() && attackT <= 0 && (!warn || warn === u)) { u.busy = 1; u.shot = 0; warn = u; stats.runs++; hear(u, 'jetPass'); } else if (s < 128 + 66 * 1.6 || offA > .5) { u.mode = 'pull'; u.shot = 0; } }
      } else if (u.busy === 1) { u.shot += dt; say('lockTone', Math.min(.9, u.shot / 2.2)); if (s < 128) { u.busy = 2; u.shot = 0; u.rounds = 0; say('jetGun', p); } }
      else if (u.busy === 2) { strafe(u, dt); if (u.shot >= 1.25) { u.busy = 3; u.shot = 0; attackT = 3.2; if (warn === u) warn = null; } }
      else { u.shot += dt; if (s < 14 || STREET) { u.mode = 'pull'; u.shot = 0; } }
      if (u.busy === 1 || u.busy === 2) lane(u.tgt, u.dir, u.busy === 1 ? clamp(u.shot / 1.9, 0, 1) : 1, u.busy === 2 ? 1 - u.shot / 1.6 : Math.min(1, u.shot * 3));
    } else if (u.mode === 'pull') {  // afterburner, over the player's head, and round
      burn = 1; v = 96; u.shot += dt; if (u.shot < dt * 1.5) { if (STREET) u.goal.copy(u.tgt).addScaledVector(u.dir, 330); else u.goal.copy(p).addScaledVector(u.dir, 190); if (!STREET) u.goal.x += (u.flip ? 1 : -1) * 80; u.goal.y = 66; }
      if (steer(u, dt) < 50 || u.shot > 5) away(u, 'line');
    } else if (u.mode === 'strike') { burn = u.shot < 4 ? .25 : 1; v = u.shot < 4.2 ? 84 : 104; u.shot += dt; u.goal.copy(u.tgt).addScaledVector(u.dir, u.shot < 4.2 ? 60 : 420).addScaledVector(u.away, u.shot < 4.2 ? 0 : 240); u.goal.y = u.shot < 4.2 ? u.home.y : 105; if (u.shot < 4.2) { u.yr = u.pr = 0; u.g = STREET ? -.16 : 0; } else steer(u, dt, .5); release(u); if (u.shot > 5 && p.distanceTo(head) > 330 || u.shot > 12) return bury(u, false); }
    else { burn = 1; v = 100; u.shot += dt; steer(u, dt); if (p.distanceTo(head) > 330 || u.shot > 10) return bury(u, false); }  // 'leave'
    if (u.off.eng) v *= .8;
    u.speed = toward(u.speed, v, 22 * dt); u.burn = lerp(u.burn, burn, 1 - Math.exp(-4 * dt)); fly(u, dt);
    if (p.distanceTo(head) < 150) hear(u, 'jetPass'); else if (u.loud && u.mode !== 'run' && p.distanceTo(head) > 175) { quiet(u); u.loud = false; }
    const tight = Math.abs(u.yr) > .4 && u.root.position.distanceTo(head) < 220; if (tight || u.mist2) { fx('contrail', u.tipA, tight ? world(u, _c.set(u.span, 0, -2.6), _d) : null, .32); fx('contrail', u.tipB, tight ? world(u, _c.set(-u.span, 0, -2.6), _d) : null, .32); } u.mist2 = tight;  // vapour off the wing tips in a hard turn
  }
  function lane(t, dir, lit, a) { const yaw = Math.atan2(-dir.x, -dir.z), n = 13; for (let i = 0; i < n; i++) { const s = -STRIP + (i + .5) * (STRIP + NEAR) / n, on = lit * (n + 2) > i ? 1 : 0; sign(t.x + dir.x * s, t.z + dir.z * s, yaw + Math.PI, 1.7, 2.5, 1, a * (on ? .7 : .22), on * (.55 + .45 * Math.sin(time * 16 - i * .8))); } }
  function punch(u, from, x, z, dmg) {  // one heavy round from the sky into that place
    const y = ground(x, z); SHOT.from.copy(from); SHOT.dir.set(x, y, z).sub(from); const l = SHOT.dir.length(); if (!(l > .5)) return; SHOT.dir.divideScalar(l); SHOT.range = l + 4; SHOT.dmg = dmg; SHOT.team = u.team;
    let r = null; try { r = ctx.fire?.(SHOT); } catch (e) { once('fire', e); }
    _g.copy(ok(r?.point) ? r.point : _g.set(x, y, z)); fx('debrisDust', _g, .55); stats.rounds++;
    if (!u.struck && playing() && (x - head.x) ** 2 + (z - head.z) ** 2 < .72 && clear(from, _h.copy(head).setY(head.y - .15), .35)) { u.struck = true; ctx.hurtPlayer?.(1, from); }
  }
  function strafe(u, dt) {
    u.shot += dt; world(u, u.muz[0], _b); const total = 34;
    while (u.rounds < total && u.rounds < u.shot / 1.2 * total) {
      const s = lerp(-STRIP, NEAR, u.rounds / (total - 1)), w = range(-.45, .45); _c.copy(u.tgt).addScaledVector(u.dir, s); _c.x += u.dir.z * w; _c.z -= u.dir.x * w; u.rounds++;
      punch(u, _b, _c.x, _c.z, .8); if (u.rounds % 2) { fx('tracer', _b, _g, 'enemy'); fx('muzzle', _b, SHOT.dir, 'turret'); }
    }
  }

  // ---------------------------------------------------------------- missiles and bombs: real things in the air, which can be shot
  const shells = Array.from({length: SH}, (_, i) => ({id: 'm' + i, air: true, type: 'missile', alive: false, bomb: false, team: 'enemy', p: V(), root: null, v: V(), q: Q(), t: 0, tgt: V(), miss: V(), hp: 1, def: {score: 50, scrap: 0}, sound: null}));
  for (const m of shells) m.root = {position: m.p};
  function launch(from, vel, team, bomb = false) {
    const m = shells.find(m => !m.alive); if (!m || !ok(from) || !ok(vel)) return null;
    m.alive = true; m.bomb = bomb; m.team = team; m.p.copy(from); m.v.copy(vel); m.t = 0; m.miss.set(0, 0, 0); m.q.setFromUnitVectors(Z, _w.copy(vel).normalize());
    if (!bomb) { const s = say('missile', m.p); m.sound = s && typeof s === 'object' ? s : null; stats.missiles++; if (stats.missiles < 3) m.miss.set((rnd() < .5 ? -1 : 1) * range(1.8, 2.6), 0, 0); }
    return m;
  }
  function endShell(m) { m.alive = false; fx('contrail', m.id, null); try { m.sound?.stop?.(); } catch (e) { once('stop', e); } m.sound = null; }
  function burst(m, team = m.team) { endShell(m); if (m.bomb) blast(m.p, 6, 15, 16, 'player', 2.6); else blast(m.p, 2.4, 3, 9, team, 1.1); }
  function stepShells(dt) {
    for (const m of shells) {
      if (!m.alive) continue; m.t += dt;
      if (m.bomb) {  // t runs up to 0, the moment it lands on its mark. Nothing on the way stops it: it falls too steeply and too fast for anyone to see it graze a roof
        if (m.t >= 0) { m.p.copy(m.tgt); m.p.y += .15; burst(m); continue; }
        m.p.copy(m.tgt).addScaledVector(m.v, m.t); m.p.y -= .5 * G9 * m.t * m.t; _d.copy(m.v).setY(m.v.y - G9 * m.t).normalize(); m.q.setFromUnitVectors(Z, _d); _m.compose(m.p, m.q, white).toArray(missile.instanceMatrix.array, nS++ * 16); continue;
      }
      else {
        const s0 = m.v.length(); _b.copy(head).add(m.miss); _b.y -= .25; _a.subVectors(_b, m.p); const d = _a.length();
        const s = m.t < .35 ? Math.max(18, s0 - 60 * dt) : Math.min(34, s0 + 26 * dt); _d.copy(m.v).divideScalar(s0 || 1);
        if (m.t > .35 && d > 28 && m.t < 6) { _a.divideScalar(d || 1); const ang = _d.angleTo(_a); if (ang > 1e-4) _d.lerp(_a, Math.min(1, 1.5 * dt / ang)).normalize(); }  // for the last metres it flies straight on: a step aside is enough
        m.v.copy(_d).multiplyScalar(s); if (m.t < .3) m.v.y -= 5 * dt;
        if (m.t > .3) fx('contrail', m.id, _c.copy(m.p).addScaledVector(_d, -1.6), .5);
        try { m.sound?.move?.(m.p); } catch (e) { once('move', e); }
      }
      const l = m.v.length() * dt; _d.copy(m.v).normalize(); m.q.setFromUnitVectors(Z, _d);
      const h = l > 1e-5 ? call('phys', 'ray', m.p, _d, l + .3, PROPS) : null;
      if (h) { m.p.addScaledVector(_d, Math.max(0, h.t - .15)); burst(m); continue; }
      if (!m.bomb) { const k = clamp(_a.subVectors(head, m.p).dot(_d), 0, l); if (_b.copy(m.p).addScaledVector(_d, k).distanceTo(head) < .75) { m.p.copy(_b); burst(m); continue; } }
      m.p.addScaledVector(m.v, dt); const y = ground(m.p.x, m.p.z);
      if (m.p.y < y + .1) { m.p.y = y + .15; burst(m); continue; }
      if (m.t > 9 || !ok(m.p)) { endShell(m); continue; }
      _m.compose(m.p, m.q, white).toArray(missile.instanceMatrix.array, nS++ * 16);
      if (!m.bomb && m.t > .3) flame(_c.copy(m.p).addScaledVector(_d, -.9), m.q, .17, 1.9, 1, .55, .2, 2.2);
    }
  }
  function shootMissile(u, dt) {
    const p = u.root.position, d = p.distanceTo(head);
    if (u.run > 0) { u.run -= dt; say('lockTone', Math.min(.95, 1 - u.run / 1.1)); fx('beam', u.tail, p, _h.copy(head).setY(head.y - .3), 0xff2010, .012); if (u.run <= 0) { fx('hideBeam', u.tail); if (playing() && u.ammo > 0) { u.ammo--; launch(world(u, _c.set(u.ammo ? 2.2 : -2.2, -.6, 0), _d), _e.copy(u.vel).multiplyScalar(.55), 'enemy'); hide2(u, u.ammo); say('rocket', p, false); u.cool = 5; attackT = 2.2; } if (warn === u) warn = null; } return; }
    if (u.team !== 'enemy' || u.ammo <= 0 || u.cool > 0 || attackT > 0 || warn || !playing() || d > 190 || d < 45 || !inFront(p)) return;
    warn = u; u.run = 1.1;
  }
  function hide2(u, k) { const n = u.by[k ? 'missA' : 'missB']; if (n) n.o.scale.setScalar(1e-4); }

  // ---------------------------------------------------------------- the air strike: two blue jets over the player's shoulder, six bombs, four seconds after the call
  function airstrike(p) {
    if (!ok(p) || Math.abs(p.x) > 400 || Math.abs(p.z) > 400 || !T.jet && !template('jet') || units.some(u => u.alive && u.mode === 'strike')) return false;
    _f.set(p.x, 0, p.z); _a.set(_f.x - head.x, 0, _f.z - head.z); let d = _a.length(); if (d < .5) { _a.set(0, 0, -1); d = 1; } else _a.divideScalar(d);
    if (d < 9.5) _f.set(head.x, 0, head.z).addScaledVector(_a, 9.5);  // never on the one who called
    const s = rnd() < .5 ? -1 : 1, D = STREET ? V(s * .05, 0, -1).normalize() : _a.clone().applyAxisAngle(UP, s * .45), at = _f.clone(), R = V(D.z, 0, -D.x); let n = 0;
    for (const k of [-1, 1]) {
      const u = spawn('jet', 'ally'); if (!u) continue; n++;
      u.mode = 'strike'; u.shot = 0; u.bombs = 3; u.dir.copy(D); u.away.copy(R).multiplyScalar(k); u.tgt.copy(at).addScaledVector(R, k * 1.6); u.h = Math.atan2(D.x, D.z); u.g = 0; u.speed = 84;
      u.root.position.copy(u.tgt).addScaledVector(D, -84 * 4.1); const y = STREET ? 88 + (u.root.position.z - 130) * .161 : ground(at.x, at.z) + 38; u.root.position.y = y + k * 1.5; u.home.set(0, y + k * 1.5, 0); 
    }
    if (n) say('radio', 'jets'); return n > 0;
  }
  function release(u) {
    const k = 3 - u.bombs; if (u.bombs <= 0 || u.shot < 2.38 + k * .12) return; u.bombs--;
    const T0 = 1.6; _c.copy(u.tgt).addScaledVector(u.dir, (k - 1) * 3.4); _c.y = ground(_c.x, _c.z); world(u, _d.set((k - 1) * .8, -1, 0), _b);
    _e.subVectors(_c, _b).divideScalar(T0); _e.y -= .5 * G9 * T0;  // the speed it lands with
    const m = launch(_b, _e, 'ally', true); if (m) { m.tgt.copy(_c); m.t = -T0; }
  }

  // ---------------------------------------------------------------- dropships: heavy, on four tilting engines
  function thrust(u, dt, to, vmax, a) {  // brakes in time, never jerks
    _a.subVectors(to, u.root.position); const d = _a.length(); _b.copy(_a).multiplyScalar(Math.min(vmax, Math.sqrt(.75 * a * d), d * .8) / (d || 1)).sub(u.vel); const l = _b.length(); if (l > a) _b.multiplyScalar(a / l); else _b.multiplyScalar(Math.min(1, 2 / Math.max(.3, l)) * Math.min(1, l));
    u.acc.lerp(_b, 1 - Math.exp(-3.5 * dt)); u.vel.addScaledVector(u.acc, dt); u.vel.addScaledVector(u.wind, dt * .5); u.root.position.addScaledVector(u.vel, dt); return d;
  }
  const over = u => STREET ? clamp((Math.hypot(u.root.position.x - u.lz.x, u.root.position.z - u.lz.z) - 4) * 3, 0, 23) : 0;  // above the roofs until it is over its place
  function stepDropship(u, dt) {
    const p = u.root.position, gy = ground(p.x, p.z), stand = u.t.low + .02; u.time += dt; let d = 0, face = u.h;
    const L0 = u.lz, gl = ground(L0.x, L0.z);
    if (u.state === 'come') { d = thrust(u, dt, u.goal.set(L0.x, gl + 13 + over(u), L0.z), 34, 7.5); face = Math.hypot(u.vel.x, u.vel.z) > 9 ? Math.atan2(u.vel.x, u.vel.z) : landYaw(u); if (d < 1.6 && u.vel.length() < 2.2 || u.time > 25) { u.state = 'down'; u.time = 0; } }
    else if (u.state === 'down') { face = landYaw(u); d = thrust(u, dt, u.goal.set(L0.x, gl + stand, L0.z), clamp((p.y - gl - stand) * .7, .55, 4), 5); u.ramp = toward(u.ramp, p.y - gl < 6 ? .55 : 0, dt * .5); if (p.y < gl + stand + .06 || u.time > 14) { u.state = 'land'; u.time = 0; u.vel.set(0, 0, 0); u.acc.set(0, 0, 0); p.y = gl + stand; say('thud', 'metal', p); say('boom', p, .5); fx('groundDust', p, 3.4); u.pitch -= .03; } }
    else if (u.state === 'land') {
      u.ramp = toward(u.ramp, 1, dt * .9); u.vel.set(0, 0, 0); u.acc.set(0, 0, 0); p.y = lerp(p.y, gl + stand - .06, 1 - Math.exp(-5 * dt));
      if (u.ramp >= 1 && u.out < 4 && u.time > 1.2 + u.out * .85 && (playing() || G.state === 'break')) { world(u, _c.set(u.out % 2 ? .6 : -.6, 0, (marks.dropship_ramp?.[2] ?? u.t.back) - .4), _d); _d.y = ground(_d.x, _d.z); if (ask('spawnSoldier', _d, u.h + Math.PI)) stats.landed++; u.out++; }
      if (u.out >= 4 && u.time > 5.4 || u.time > 9) { u.state = 'up'; u.time = 0; }
    } else if (u.state === 'up') { u.ramp = toward(u.ramp, 0, dt * .7); thrust(u, dt, u.goal.set(L0.x, gl + (STREET ? 42 : 15), L0.z), STREET ? 12 : 7, 4.5); if (p.y > gl + (STREET ? 35 : 9)) { u.state = 'go'; u.time = 0; } }
    else { thrust(u, dt, u.goal.copy(u.home).setY(u.home.y + 12), 36, 6.5); face = Math.atan2(_a.x, _a.z); if (p.distanceTo(head) > 215 || u.time > 22 || p.distanceTo(u.home) < 25) return bury(u, false); }
    u.yr = toward(u.yr, clamp(wrap(face - u.h) * 1.1, -.75, .75), .8 * dt); u.h = wrap(u.h + u.yr * dt);
    // the body leans the way it is pushed; a missing engine drags its corner down
    const s = Math.sin(u.h), c = Math.cos(u.h), fwd = u.acc.x * s + u.acc.z * c, lat = u.acc.x * c - u.acc.z * s, v = Math.hypot(u.vel.x, u.vel.z), air = clamp((p.y - gy - stand) / 2, 0, 1); let hr = 0, hp = 0, n = 0;
    for (let k = 0; k < 4; k++) if (u.eng[k] <= 0) { hr -= Math.sign(u.eng3[k].x) * .15; hp += Math.sign(u.eng3[k].z) * .1; n++; }
    const w = n * .05 + .008; u.pitch = lerp(u.pitch, (clamp(fwd * .05, -.32, .28) + hp + Math.sin(time * 2.1 + u.id) * w) * air, 1 - Math.exp(-2.6 * dt)); u.roll = lerp(u.roll, (clamp(-lat * .05 - u.yr * v * .02, -.4, .4) + hr + Math.sin(time * 1.6 + u.id * 2) * w) * air, 1 - Math.exp(-2.6 * dt));
    u.root.rotation.set(u.pitch, u.h, u.roll); u.tilt = lerp(u.tilt, clamp(v / 24, 0, 1), 1 - Math.exp(-2 * dt)); u.burn = u.state === 'land' ? .25 : clamp(.55 + u.acc.y * .08 + v * .01, .3, 1);
    if (p.y - gy < 11 && frame % 11 === 0 && u.state !== 'land' || frame % 40 === 0 && u.state === 'land') fx('groundDust', p, 2.9 * (1 - (p.y - gy) / 14));
    hear(u, 'dropship');
  }
  const landYaw = u => Math.atan2(u.root.position.x - head.x, u.root.position.z - head.z) + u.away.x * .75;  // its back half turned to the player: one sees the ramp and who comes out

  // ---------------------------------------------------------------- LEVIATHAN
  const liveEng = u => u.eng.findIndex(h => h > 0);
  function stepLeviathan(u, dt) {
    const p = u.root.position; u.time += dt; const lost = u.eng.reduce((n, h) => n + (h <= 0 ? 1 : 0), 0);
    if (u.state === 'come') { if (thrust(u, dt, u.goal.copy(HOVER), 15, 2.4) < 4) { u.state = 'fight'; u.time = 0; u.phase = 1; u.cool = 1.5; } }
    else thrust(u, dt, u.goal.set(HOVER.x + Math.sin(u.time * .16) * 1.6, HOVER.y - lost * 1.1 + Math.sin(u.time * .5) * .5, HOVER.z + Math.sin(u.time * .11) * 3), 3, 1.1);
    let hr = 0, hp = 0; for (let k = 0; k < 4; k++) if (u.eng[k] <= 0) { hr -= Math.sign(u.eng3[k].x) * .06; hp += Math.sign(u.eng3[k].z) * .035; }
    u.roll = lerp(u.roll, hr + Math.sin(time * .43) * .012 * (1 + lost), 1 - Math.exp(-.8 * dt)); u.pitch = lerp(u.pitch, hp + Math.sin(time * .31) * .01 + clamp(-u.acc.z * .02, -.05, .05), 1 - Math.exp(-.8 * dt));
    const e = u.phase === 2 ? u.eng3[Math.max(0, liveEng(u))] : null; u.h = lerp(u.h, e ? .3 * Math.sign(e.x * e.z) : .32 + Math.sin(time * .09) * .06, 1 - Math.exp(-.45 * dt));  // the engine whose turn it is comes out from behind the hull
     u.root.rotation.set(u.pitch, u.h, u.roll); u.burn = .7 + .3 * Math.sin(time * 2) * .2;
    hear(u, 'leviathan');
    if (u.phase === 1) turrets(u, dt); else if (u.phase === 2) salvos(u, dt); else if (u.phase === 3) core(u, dt);
    u.open = toward(u.open, u.phase === 3 && u.busy !== 9 ? 1 : 0, dt * .55);
    if (u.phase === 2 && frame % 14 === 0) { const k = liveEng(u); if (k >= 0) { fx('sparks', world(u, u.eng3[k], _c), UP, UP); fx('light', _c, 0xff7a20, 9, 9, .3); } }  // its open cover: that one is next
  }
  function turrets(u, dt) {
    _q.copy(u.root.quaternion).invert();
    for (let k = 0; k < 2; k++) if (u.tur[k] > 0) { _a.copy(head).sub(barrel(u, k, _b)).applyQuaternion(_q); u.turA[k] += clamp(wrap(Math.atan2(_a.x, _a.z) - u.turA[k]), -1.1 * dt, 1.1 * dt); u.turP[k] = toward(u.turP[k], clamp(-Math.atan2(_a.y, Math.hypot(_a.x, _a.z)), -.3, 1), .8 * dt); }
    if (!playing()) { if (u.busy) { u.busy = 0; fx('hideBeam', u.tail); } return; }
    if (!u.busy) { if ((u.cool -= dt) > 0) return; u.gun = u.tur[1 - u.gun] > 0 ? 1 - u.gun : u.gun; if (u.tur[u.gun] <= 0) return; u.busy = 1; u.shot = 0; u.rounds = 0; say('charge', barrel(u, u.gun, _b), 1.2); }
    if (u.tur[u.gun] <= 0) { u.busy = 0; u.cool = 1; fx('hideBeam', u.tail); return; }
    u.shot += dt; barrel(u, u.gun, _b);
    if (u.busy === 1) { fx('beam', u.tail, _b, _c.copy(head).setY(head.y - .12), 0xff2010, .012 + .02 * u.shot); if (u.shot > 1.25) { u.busy = 2; u.shot = 0; fx('hideBeam', u.tail); } }
    else { if (u.rounds < 4 && u.shot > u.rounds * .26) { u.rounds++; barrel(u, u.gun, _b, 'AB'[u.rounds & 1]); _c.copy(head); _c.y -= .15; _c.x += (u.rounds - 2) * .42; ask('bolt', _b, _c, 15, stats.runs++ < 1, u); fx('muzzle', _b, _d.subVectors(_c, _b).normalize(), 'turret'); u.flash = .1; } if (u.shot > 1.3) { u.busy = 0; u.cool = u.tur[1 - u.gun] > 0 ? 1.6 : 2.4; } }
  }
  function salvos(u, dt) {
    if (!playing()) return;
    if (u.busy) { u.shot += dt; if (u.shot < 1.1) say('lockTone', u.shot / 1.2); if (u.rounds < 2 && u.shot > 1.1 + u.rounds * .7) { u.rounds++; world(u, _c.set(u.rounds === 1 ? 3 : -3, 2, 2), _b); launch(_b, _d.set(u.rounds === 1 ? 5 : -5, 13, 9), 'enemy'); say('rocket', _b, false); } if (u.shot > 2.6) { u.busy = 0; u.cool = 6.5; } return; }
    if ((u.cool -= dt) <= 0) { u.busy = 1; u.shot = 0; u.rounds = 0; }
  }
  function core(u, dt) {  // the doors open, it charges, and a beam walks along the marked line; then they shut for a moment
    world(u, u.heart, _b); if (u.open > .3 && frame % 6 === 0) fx('light', _b, 0xff5a18, 14 * u.open, 16, .25);
    if (!playing()) { fx('hideBeam', u.tail); return; }
    if (u.busy === 9) { if ((u.cool -= dt) <= 0) { u.busy = 0; u.cool = 3.5; } return; }
    if (!u.busy) { if (u.open >= 1 && (u.cool -= dt) <= 0) { u.busy = 1; u.shot = 0; u.struck = false; u.rounds = 0; u.tgt.set(head.x, 0, head.z); _a.set(head.x - _b.x, 0, head.z - _b.z).normalize(); u.dir.copy(_a); say('charge', _b, 2.1); stats.runs++; } return; }
    u.shot += dt;
    if (u.busy === 1) { lane(u.tgt, u.dir, clamp(u.shot / 1.8, 0, 1), Math.min(1, u.shot * 3)); if (u.shot > 2.2) { u.busy = 2; u.shot = 0; say('railgun', _b, false); say('boom', _b, 1.5); } return; }
    const k = clamp(u.shot / 1.5, 0, 1); lane(u.tgt, u.dir, 1, 1 - k); _c.copy(u.tgt).addScaledVector(u.dir, lerp(-STRIP, NEAR, k)); _c.y = ground(_c.x, _c.z); fx('beam', u.tail, _b, _c, 0xff7a30, .16 + .04 * Math.sin(time * 60));
    while (u.rounds < k * 30) { u.rounds++; punch(u, _b, _c.x + range(-.3, .3), _c.z + range(-.3, .3), 1); if (u.rounds % 4 === 0) fx('explosion', _g, .5); }
    if (k >= 1) { fx('hideBeam', u.tail); u.busy = 9; u.cool = 2.6; }
  }

  // ---------------------------------------------------------------- being hit
  const HIT = {t: 0, unit: null, zone: '', bone: '', p: V()};
  function sphere(o, d, c, r, max) { _w.subVectors(o, c); const b = _w.dot(d), h = b * b - _w.lengthSq() + r * r; if (h < 0) return -1; const t = -b - Math.sqrt(h); return t > 0 && t < max ? t : -1; }
  const shut = (u, h) => u.off[h.part] || h.part === 'core' && u.open < .5;
  function ray(o, d, max = 60, ignoreTeam = '') {
    if (!ok(o) || !ok(d) || !(max > 0) || d.lengthSq() < .5) return null;
    let bt = max, found = null, bh = null;
    for (const u of units) {
      if (!u.alive || u.team === ignoreTeam) continue; const p = u.root.position; _w.subVectors(p, o); const along = _w.dot(d), R = u.def.r + 1; if (along < -R || along > bt + R || _w.lengthSq() - along * along > R * R) continue;
      _q.copy(u.root.quaternion).invert(); _lo.subVectors(o, p).applyQuaternion(_q); _ld.copy(d).applyQuaternion(_q); const ease0 = 1 + Math.min(.35, along * .0022);  // far things are a little easier to hit than they look
      for (const h of u.t.hits) { if (shut(u, h)) continue; const t = sphere(_lo, _ld, h.c, h.r * ease0, bt); if (t >= 0) { bt = t; found = u; bh = h; } }
    }
    for (const m of shells) if (m.alive && !m.bomb && m.team !== ignoreTeam) { const t = sphere(o, d, m.p, .32 + Math.min(.6, m.p.distanceTo(o) * .009), bt); if (t >= 0) { bt = t; found = m; bh = null; } }
    if (!found) return null;
    HIT.t = bt; HIT.unit = found; HIT.zone = bh ? bh.zone : 'missile'; HIT.bone = bh ? bh.bone : ''; HIT.p.copy(o).addScaledVector(d, bt); return HIT;
  }
  function hurt(u, dmg, p, dir, zone = 'body', team = 'player', bone = '') {
    if (!u?.air || !u.alive || !(dmg > 0)) return false;
    const friend = u.team === team || u.team === 'ally' && team === 'player';
    if (u.type === 'missile') { if (friend || u.bomb) return false; stats.popped++; if (team === 'player' && playing()) ctx.addScore?.(u.def.score); burst(u, 'player'); return true; }
    const at = _hp.copy(ok(p) ? p : u.root.position), way = _hd.copy(ok(dir) ? dir : UP); if (friend) return false;
    const part = partOf(bone + ' ' + zone); fx('sparks', at, _w.copy(way).negate(), way); say('metal', at, true); u.flash = .12;
    if (u.type === 'leviathan') return hurtLeviathan(u, dmg, part, at, team);
    if (u.type === 'dropship' && /^eng\d/.test(part)) { const k = +part[3]; if (u.eng[k] > 0) { u.eng[k] -= dmg; if (u.eng[k] <= 0) loseEngine(u, k, team); if (!u.alive) return true; } }
    u.hp -= dmg * (u.type === 'jet' && part === 'eng' ? 1.6 : 1); if (team === 'player' && playing()) ctx.addScore?.(10);
    if (u.hp <= 0) kill(u, team); return true;
  }
  const _hp = V(), _hd = V();
  function loseEngine(u, k, team) {
    const b = u.bits.find(b => b.key === 'eng' + k); hide(u, 'eng' + k); world(u, u.eng3[k], _f); fx('explosion', _f, u.type === 'leviathan' ? 2.6 : 1.4); say('boom', _f, u.type === 'leviathan' ? 2.2 : 1.2); fx('smoke', _f, 1.4, 6, .12); if (b) throwBit(u, b, u.root.position, 4);
    u.vel.y -= u.type === 'leviathan' ? 1.6 : 2.2; if (u.type === 'dropship' && u.eng.reduce((n, h) => n + (h <= 0 ? 1 : 0), 0) > 1) kill(u, team);
  }
  function hurtLeviathan(u, dmg, part, at, team) {
    const score = n => { if (team === 'player' && playing()) ctx.addScore?.(n); };
    if (u.state === 'come') return false;
    if (/^turret/.test(part) && u.phase === 1) { const k = part === 'turretB' ? 1 : 0; if (u.tur[k] <= 0) return false; u.tur[k] -= dmg; score(10); if (u.tur[k] <= 0) { hide(u, part); barrel(u, k, _f); fx('explosion', _f, 1.6); say('boom', _f, 1.5); const b = u.bits.find(b => b.key === part); if (b) throwBit(u, b, u.root.position, 5); score(300); if (u.tur[0] <= 0 && u.tur[1] <= 0) next(u, 2); } return true; }
    if (/^eng\d/.test(part) && u.phase === 2) { const k = +part[3], now = liveEng(u); if (u.eng[k] <= 0) return false; u.eng[k] -= k === now ? dmg : dmg * .2; score(10); if (u.eng[k] <= 0) { loseEngine(u, k, team); score(400); if (liveEng(u) < 0) next(u, 3); } return true; }
    if (part === 'core' && u.phase === 3 && u.open > .5) { u.hp -= dmg; score(20); fx('light', at, 0xffa040, 10, 8, .1); if (u.hp <= 0) kill(u, team); return true; }
    return false;  // armour
  }
  function next(u, phase) { u.phase = phase; u.busy = 0; u.cool = 3; u.shot = 0; fx('hideBeam', u.tail); say('bossRoar', u.root.position); }
  function kill(u, by = 'world') {
    if (!u.alive) return; u.alive = false; u.dying = 1; u.time = 0; u.hp = 0; stats.kills++; fx('hideBeam', u.tail); if (warn === u) { warn = null; attackT = 1; }
    ask('killed', u, by); const p = u.root.position; fx('explosion', p, 2); say('explode', p, 2);
    u.spin = (rnd() < .5 ? -1 : 1) * range(1.6, 2.6); u.shot = 0; u.lag = 0; u.phase = 4;
    if (u.type === 'jet' && rnd() < .6) { const w = u.spin > 0 ? 'wingR' : 'wingL', b = u.bits.find(b => b.key === w); if (b) throwBit(u, b, p, 6); }
  }
  function trail(u, size) {  // a burning machine: fire torn backwards, a black rope of smoke behind it
    const y = u.type === 'jet' ? .2 : 1.8; fx('contrail', u.tail, world(u, _c.set(0, y, -2.5), _d), size, 1); _d.copy(u.vel).normalize(); _q2.setFromUnitVectors(Z, _d);
    for (let k = 0; k < 3; k++) flame(world(u, _c.set((k - 1) * .8, y, 1 - k * 1.5), _d), _q2, .75 + rnd() * .5, 4 + rnd() * 3, 1, .42, .1, -1.5); if (frame % 7 === 0) fx('light', u.root.position, 0xff7a20, 16, 14, .2); if (rnd() < .06) fx('explosion', world(u, _c.set(range(-1, 1), y, range(-3, 1)), _d), .8);
  }
  function dying(u, dt) {
    u.time += dt; const p = u.root.position;
    if (u.type === 'leviathan') return sink(u, dt);
    if (u.type === 'jet') {  // no lift any more: it rolls faster and faster and its nose drops
      u.lag += (u.spin * 2.4 - u.lag) * Math.min(1, .7 * dt); u.bank += u.lag * dt; u.g = toward(u.g, -.75, (.12 + u.time * .16) * dt); u.h += Math.sin(u.bank) * .16 * dt; u.speed = toward(u.speed, 62, 9 * dt); u.burn = rnd() < .3 ? .8 : .15;
      const c = Math.cos(u.g); u.vel.set(Math.sin(u.h) * c, Math.sin(u.g), Math.cos(u.h) * c).multiplyScalar(u.speed); u.vel.y -= Math.min(14, u.time * 5);
      const y = Math.sin(u.time * 7) * .08; u.root.rotation.set(-u.g + y, u.h + y, -u.bank);
    } else { u.lag += (u.spin * 1.7 - u.lag) * Math.min(1, .8 * dt); u.h += u.lag * dt; u.vel.y = Math.max(-19, u.vel.y - 6.5 * dt); u.vel.x *= 1 - .25 * dt; u.vel.z *= 1 - .25 * dt; u.pitch = lerp(u.pitch, .34, .9 * dt); u.roll = lerp(u.roll, u.spin * .22, .9 * dt); u.root.rotation.set(u.pitch, u.h, u.roll); u.burn = rnd() < .4 ? 1 : .1; }
    // it may roar over the player's head but it does not come down on it
    const fall = (p.y - ground(p.x, p.z)) / Math.max(4, -u.vel.y), hx = p.x + u.vel.x * fall - head.x, hz = p.z + u.vel.z * fall - head.z, m = Math.hypot(hx, hz);
    if (m < 20) { const k = Math.min(1, (20 - m) / 6) * 60 * dt; u.away.set(m > .5 ? hx / m : 1, 0, m > .5 ? hz / m : 0); p.addScaledVector(u.away, k * .5); }
    trail(u, u.type === 'jet' ? 1.1 : 1.5);
    const l = u.vel.length() * dt, h = l > 1e-4 ? call('phys', 'ray', p, _d.copy(u.vel).normalize(), l + 1, NOPROPS) : null; p.addScaledVector(u.vel, dt);
    if (h || p.y < ground(p.x, p.z) + 1 || u.time > 9 || !ok(p)) crash(u, h);
  }
  function crash(u, h) {
    const p = u.root.position; if (!ok(p)) p.set(0, 0, -80); p.y = Math.max(p.y, ground(p.x, p.z) + .8); stats.crashes++; u.dying = 0; quiet(u); u.loud = false; u.root.visible = false;
    blast(p, u.type === 'jet' ? 6 : 6.5, 9, 18, u.team === 'enemy' ? 'player' : 'enemy', 3); fx('scorch', _c.copy(p).setY(ground(p.x, p.z) + .02), UP, 5);
    _e.copy(p).addScaledVector(u.vel, -.04); _e.y = p.y - 1.5; for (const b of u.bits) if (!(b.t > 0) && !u.off[b.key]) throwBit(u, b, _e, 8);
    _f.copy(u.vel).setY(0).normalize(); for (let i = 1; i < 4; i++) { _c.copy(p).addScaledVector(_f, i * 2.6); _c.y = ground(_c.x, _c.z) + .1; fx('fire', _c, 9 + i * 2, 1.7 - i * .3); } fx('groundDust', p, 7); _c.copy(p).setY(ground(p.x, p.z)); fx('plume', _c, 26, 2.4); fx('contrail', u.tail, null); u.state = 'off';
  }
  const SILENCE = 1.2;  // its death sound lasts ten seconds and hits the ground after 5.9: started so that both land together
  function sink(u, dt) {  // slow and heavy: explosions run along the hull, it lists, and lies down burning on the boulevard
    const p = u.root.position; if (u.lag === 0 && u.time > SILENCE) { u.lag = 1; quiet(u); say('leviathanDeath', p); } u.open = 1; u.burn = rnd() < .2 ? .5 : 0; u.vel.x *= 1 - .4 * dt; u.vel.z *= 1 - .4 * dt; u.vel.y = u.time < 2.2 ? lerp(u.vel.y, -.3, dt) : Math.max(-5.2, u.vel.y - .95 * dt); p.addScaledVector(u.vel, dt);
    u.pitch = lerp(u.pitch, .2, .28 * dt); u.roll = lerp(u.roll, -.24, .24 * dt); u.root.rotation.set(u.pitch + Math.sin(time * 9) * .004, u.h, u.roll);
    if ((u.shot -= dt) <= 0) { u.shot = range(.16, .5) * (u.time < 2 ? 1.3 : 1); world(u, _c.set(range(-3, 3), range(-1.5, 2), range(-10.5, 10.5)), _d); fx('explosion', _d, range(.9, 2.1)); say(rnd() < .4 ? 'boom' : 'explode', _d, 1.6); fx('smoke', _d, 2.2, 3, .1); }
    if (frame % 3 === 0) fx('smoke', world(u, _c.set(range(-3, 3), 2, range(-9, 9)), _d), 2, 1, .1);
    for (const m of u.mats) if (m.emissive) m.emissiveIntensity = m.userData.glow * (rnd() < .35 ? .2 : 1) * Math.max(0, 1 - u.time / 7);
    let low = 1e9; for (const z of [-11, 0, 11]) { world(u, _c.set(0, -Math.min(3, u.t.low) * (z ? .55 : 1), z), _d); low = Math.min(low, _d.y - ground(_d.x, _d.z)); }
    if (low > 0 && u.time < 20) return;
    stats.crashes++; u.dying = 0; u.wreck = 1; u.state = 'off'; quiet(u); fx('groundDust', p, 13); u.U.uDead.value = 1; for (const m of u.mats) if (m.emissive) m.emissiveIntensity = 0; 
    for (const z of [-9, -3, 3, 9]) { world(u, _c.set(range(-2, 2), -1, z), _d); _d.y = ground(_d.x, _d.z) + .8; blast(_d, 7, 12, 20, 'player', 3); if (z === -9 || z === 3) fx('plume', _e.copy(_d).setY(_d.y + 2.2), 300, 4.5); else fx('fire', _e.copy(_d).setY(_d.y + 1.6), 60, 2); }
    for (const b of u.bits) if (/^door/.test(b.key) && !(b.t > 0)) { hide(u, b.key); throwBit(u, b, p, 7); }
  }
  function explode(p, r = 3, dmg = 4, force = 9, team = 'player') {
    if (!ok(p) || !(r > 0) || !(dmg > 0)) return;
    for (const u of units) {
      if (!u.alive || u.root.position.distanceTo(p) > u.def.r + r + 2) continue; _q.copy(u.root.quaternion).invert(); _lo.subVectors(p, u.root.position).applyQuaternion(_q); let best = null, bd = r, open = null, od = r;
      for (const h of u.t.hits) { if (shut(u, h)) continue; const d = Math.max(0, h.c.distanceTo(_lo) - h.r); if (d < bd) { bd = d; best = h; } if (d < od && weak(u, h.part)) { od = d; open = h; } }
      if (!best) continue; const h = open || best, k = Math.sqrt(1 - (open ? od : bd) / r) * (u.team === team ? .3 : 1); _x.copy(u.root.position).sub(p).normalize(); if (u.type === 'dropship') u.vel.addScaledVector(_x, force * .05 * k);
      hurt(u, dmg * k, p, _x, h.zone, u.team === team ? 'world' : team, h.bone);
    }
    for (const m of shells) if (m.alive && !m.bomb && m.t > .3 && m.team !== team && m.p.distanceTo(p) < r * .8) { stats.popped++; burst(m, 'player'); }
  }
  const _x = V(), weak = (u, part) => u.type !== 'leviathan' ? part !== 'body' : u.phase === 1 ? /^tur/.test(part) : u.phase === 2 ? part === 'eng' + liveEng(u) : part === 'core';
  const TARGETS = [], tSlot = Array.from({length: 12}, () => ({unit: null, p: V(), r: 1}));
  function targets() {  // what a rocket can lock on: the open weak point of the big ship, the middle of the others. The same list object every time
    TARGETS.length = 0; for (const u of units) if (u.alive && u.team === 'enemy' && TARGETS.length < tSlot.length) { const s = tSlot[TARGETS.length]; s.unit = u; s.r = u.type === 'leviathan' ? 2 : u.def.r * .4; s.p.copy(u.root.position); if (u.type === 'leviathan') for (const h of u.t.hits) if (weak(u, h.part) && !shut(u, h)) { world(u, h.c, s.p); break; } TARGETS.push(s); }
    return TARGETS;
  }
  function push(p, r, vec, dt) { if (!ok(vec) || !(dt > 0) || p && (!ok(p) || !(r > 0))) return; for (const u of units) if (u.alive && u.type !== 'leviathan') { const k = p ? 1 - u.root.position.distanceTo(p) / r : 1; if (k > 0) { u.wind.addScaledVector(vec, k * dt); if (u.wind.length() > 25) u.wind.setLength(25); } } }

  // ---------------------------------------------------------------- the moving parts, the fire of the engines, smoke, shadow
  function pose(u, dt) {
    const far = u.lo.length > 0 && u.root.position.distanceTo(head) > FAR + (u.far ? -4 : 4); if (u.far !== far) { u.far = far; for (const o of u.lo) o.visible = far; for (const o of u.near) o.visible = !far; }
    const b = u.burn;
    if (u.type === 'jet') {
      if (!far) { const e = clamp(u.bankV * .16, -.4, .4); turn(u, 'ailA', X, e); turn(u, 'ailB', X, -e); turn(u, 'tailA', X, e * .5 + u.pr * .7 + .04); turn(u, 'tailB', X, -e * .5 + u.pr * .7 + .04); turn(u, 'flapA', X, -.25 * (1 - b)); turn(u, 'flapB', X, -.25 * (1 - b)); turn(u, 'rudA', UP, -u.yr * .25); turn(u, 'rudB', UP, -u.yr * .25); }
      const blue = u.team === 'ally' ? 1 : 0; for (const e of u.eng3) flame(world(u, e, _c), u.root.quaternion, .34 + .1 * b, 1.2 + 5.4 * b, 1, .5 + .1 * blue, .22 + .5 * blue, .5 + 1.9 * b);
    } else {
      const drop = u.type === 'dropship', lean = drop ? u.tilt * 1.4 : 0;
      for (let k = 0; k < 4; k++) if (u.eng[k] > 0 || drop && u.dying && !u.off['eng' + k]) { if (!far) { turn(u, 'eng' + k, X, lean); turn(u, 'fan' + k, UP, (k % 2 ? 1 : -1) * time * (drop ? 31 : 13) * (u.dying ? .3 : 1)); } _q2.setFromAxisAngle(X, lean - Math.PI / 2).premultiply(u.root.quaternion); world(u, _d.copy(u.noz[k]).applyAxisAngle(X, lean).add(u.eng3[k]), _c); const hot = !drop && u.phase === 2 && k === liveEng(u) ? 1 : 0; flame(_c, _q2, drop ? .5 : 1.25, (drop ? 1.5 : 3.6) * (.5 + b), hot ? 1 : .35, hot ? .35 : .6, hot ? .08 : 1, drop ? .12 + b * .3 : .3 + b * .5 + hot); }
      if (drop) turn(u, 'ramp', X, (marks.dropship_ramp_open ?? -113) * Math.PI / 180 * ease(u.ramp));
      else { const w = (marks.leviathan_door_travel ?? 1.35) * ease(u.open); slide(u, 'doorA', w); slide(u, 'doorB', -w); turn(u, 'radar', UP, time * 1.3); for (let k = 0; k < 2; k++) if (u.tur[k] > 0) { turn(u, 'yaw' + k, UP, u.turA[k]); turn(u, 'pitch' + k, X, u.turP[k]); } }
    }
    // the shadow slides over the ground, away from the sun
    const p = u.root.position; if (u.team && p.distanceTo(head) < 170) { const h = Math.max(0, p.y - ground(p.x, p.z)); let x = p.x, z = p.z; if (LIT) { const k = Math.min(3, h / SUN.y / Math.max(1, h)) * h; x -= SUN.x * k; z -= SUN.z * k; } const s = (u.type === 'jet' ? 13 : u.type === 'dropship' ? 12 : 27) * (1 + h * .004); sign(x, z, u.h, u.type === 'jet' ? s * .75 : s * .55, s, 0, (LIT ? .5 : .32) / (1 + h * .012), 0); }
    if (!u.alive) return; u.mist += dt; const bad = u.type === 'leviathan' ? 0 : 1 - u.hp / u.maxHp;
    if (bad > .4 && u.mist > .02) { u.mist = 0; fx('contrail', u.tail, world(u, _c.set(0, u.type === 'jet' ? .3 : 2.4, -2), _d), .35 + bad * .5, bad > .55 ? 1 : 0); }
    if (bad > .7) flame(world(u, _c.set(.4, u.type === 'jet' ? .2 : 2.4, -1.5), _d), u.root.quaternion, .45, 2.8, 1, .4, .1, -1.3);
    if (u.type !== 'jet') for (let k = 0; k < 4; k++) if (u.eng[k] <= 0 && (frame + k * 2) % 6 === 0) { world(u, u.eng3[k], _d); fx('smoke', _d, u.type === 'dropship' ? .8 : 1.8, 1, .1); if (rnd() < .25) fx('sparks', _d, UP, UP); }
  }
  const STEP = {jet: stepJet, dropship: stepDropship, leviathan: stepLeviathan};
  function step(dt) {
    if (dead || !(dt > 0)) return; const t0 = performance.now(); dt = Math.min(dt, .05); time += dt; clock.value = time % 600; frame++; attackT = Math.max(0, attackT - dt); nF = nM = nS = 0;
    for (const u of units) {
      stepBits(u, dt); if (!u.alive && !u.dying) continue;
      u.wind.multiplyScalar(Math.max(0, 1 - dt)); if (u.alive) STEP[u.type](u, dt); else dying(u, dt);
      if (!ok(u.root.position)) { bury(u); continue; } if (u.alive || u.dying) pose(u, dt);
    }
    stepShells(dt); flush(flames, nF); flush(signs, nM); flush(missile, nS);
    const m = performance.now() - t0; ms = lerp(ms, m, .02); peak = Math.max(peak * .999, m);
  }
  function reset() { for (const u of units) bury(u); for (const m of shells) if (m.alive) endShell(m); attackT = 0; warn = null; nF = nM = nS = 0; flush(flames, 0); flush(signs, 0); flush(missile, 0); for (const k in stats) stats[k] = 0; }
  function endAll(won) {
    for (const m of shells) if (m.alive && !m.bomb) { fx('explosion', m.p, .6); endShell(m); }
    for (const u of units) if (u.alive && u.team === 'enemy') { fx('hideBeam', u.tail); if (won) kill(u, 'world'); else if (u.type === 'jet') { u.mode = 'leave'; u.shot = 0; u.goal.copy(u.root.position).addScaledVector(u.vel, 6).setY(STREET ? 140 : 90); } else if (u.type === 'dropship') { if (u.state !== 'go') { u.state = 'up'; u.time = 0; } } } warn = null;
  }
  function dispose() {
    if (dead) return; reset(); dead = true; for (const u of units) { const sk = new Set(); u.root.traverse(o => { if (o.isSkinnedMesh) sk.add(o.skeleton); }); for (const k of sk) k.dispose(); for (const m of u.mats) m.dispose(); }
    for (const m of [flames, signs, missile]) m.dispose(); for (const o of own) o.dispose(); own.length = units.length = 0; for (const k in T) delete T[k]; grp.clear(); grp.removeFromParent();
  }
  const state = () => ({enemies: count('enemy'), allies: count('ally'), shells: shells.filter(m => m.alive).length, ms: +ms.toFixed(3), peak: +peak.toFixed(2), stats: {...stats}, units: units.filter(u => u.alive || u.dying).map(u => ({type: u.type, team: u.team, state: u.type === 'jet' ? u.mode : u.state, phase: u.phase, hp: +u.hp.toFixed(1), p: u.root.position.toArray().map(x => +x.toFixed(1))}))});
  const test = {shells, launch, kill, crash, lane, killAll() { for (const u of units) if (u.alive && u.team === 'enemy') kill(u, 'player'); }, run: aimRun, meshes: {flames, signs, missile}, DEF};
  return {types, spawn, step, ray, hurt, explode, targets, airstrike, push, units, count, reset, endAll, dispose, state, test};
}
