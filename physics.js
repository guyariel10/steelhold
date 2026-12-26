// Everything that can be hit, moved or broken. The still room is one Rapier trimesh (exact rays); every prop is a rigid body drawn by a BatchedMesh.
// Force = N·s of a bullet (pistol 4). Vector3 arguments are only read. ray() and hit() return one reused object each: copy what you keep.
// A "thing" (ray().prop, body(), nearProp()) has: {id, type, surface, mass, index (place in layout.props, -1 for the rest), matrix (live; zero when it is gone), p, q, v, live, object}.
import * as THREE from 'three';
import RAPIER from './rapier.mjs';

const WORLD = 1, PROP = 2, RAY = 4, UNIT = 8, SMALL = 16, HELD = 32, CATCH = 64, QUERY = 128, ALL = 0xffff;
const groups = (member, filter) => ((member << 16) | filter) >>> 0;
const SOLID = groups(PROP, WORLD | PROP | UNIT | SMALL | HELD | CATCH);
const SOLID_SEEN = groups(PROP | RAY, WORLD | PROP | UNIT | SMALL | HELD | CATCH | QUERY);
const RUBBLE = groups(SMALL | RAY, WORLD | PROP | UNIT | CATCH | QUERY);  // pieces fall on things but not on each other: a third of the cost
const FLUNG = groups(PROP | RAY, WORLD | UNIT | SMALL | CATCH | QUERY);
const TINY = groups(SMALL, WORLD | PROP | CATCH), IN_HAND = groups(HELD | RAY, WORLD | PROP | CATCH | QUERY), HUNG = groups(PROP, PROP | UNIT | SMALL | HELD), SEEN = groups(RAY, QUERY);
const Q_ALL = groups(QUERY | WORLD, WORLD | RAY), Q_WORLD = groups(QUERY | WORLD, WORLD);
const AWAKE_MAX = 220, SPIN_MAX = 28, LOOSE_MAX = 160;
const GRIP = {rubber: .95, metal: .4, paint: .45, glass: .35, plastic: .5, paper: .6, cardboard: .65, fabric: .9, wood: .55};
const BOUNCE = {rubber: .5, metal: .18, plastic: .22, glass: .08, fabric: 0, paper: 0, cardboard: .04};
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const ok3 = v => v && Number.isFinite(v.x + v.y + v.z);
const GONE = new THREE.Matrix4().makeScale(0, 0, 0), ONE = V(1, 1, 1), UP = V(0, 1, 0);

export async function createPhysics(ctx, W) {
  await RAPIER.init();
  const L = ctx.L ?? {}, rnd = ctx.rnd ?? Math.random, surfaces = (L.surfaces ?? []).map(s => s.name ?? s);
  const world = new RAPIER.World({x: 0, y: -9.81, z: 0}), events = new RAPIER.EventQueue(true);
  const byCollider = new Map(), byBody = new Map(), byId = new Map();
  const things = [], props = [], loose = new Set(), busy = new Set(), held = {left: null, right: null}, movers = new Map();
  const _a = V(), _b = V(), _c = V(), _d = V(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _e = new THREE.Euler();
  let time = 0, queryDirty = true, awake = 0, ms = 0, msMax = 0, put = 0, bad = 0, breaks = [], frozen = new Set(), shadowTick = 0, dead = false;
  // a neighbour that is missing or broken must not stop the frame
  const say = (who, what, ...args) => { try { return ctx[who]?.[what]?.(...args); } catch (e) { if (!say.told) { say.told = true; console.warn(who, what, e); } } };

  // the part of the place where things may lie: beyond it (and 30 m) they are put away, and contacts do not know the far hills
  const field = {x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9}, G = L.ground, SPEED_MAX = G ? 42 : 24;
  if (G) Object.assign(field, {x0: G.x0, z0: G.z0, x1: G.x0 + (G.w - 1) * G.cell, z1: G.z0 + (G.h - 1) * G.cell});
  else for (const c of L.colliders ?? []) { field.x0 = Math.min(field.x0, c.min[0]); field.x1 = Math.max(field.x1, c.max[0]); field.z0 = Math.min(field.z0, c.min[2]); field.z1 = Math.max(field.z1, c.max[2]); }
  if (field.x1 < field.x0) Object.assign(field, {x0: -40, x1: 40, z0: -110, z1: 12});
  const within = (x, z, m) => x > field.x0 - m && x < field.x1 + m && z > field.z0 - m && z < field.z1 + m;
  const groundAt = (x, z) => { const y = ctx.groundY?.(x, z); return Number.isFinite(y) ? y : L.floors?.arena ?? 0; };

  // ---------------------------------------------------------------- the still room
  // Rays need every triangle, contacts do not: each rounded box of the room becomes 12 triangles and crumbs are left out, else a crate on a shelf has 140 contact points
  function simpler(pos, idx) {
    const at = new Map(), weld = new Int32Array(pos.length / 3), root = [], find = i => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
    for (let i = 0; i < weld.length; i++) {
      const k = (Math.round((pos[i * 3] - field.x0 + 50) * 1000) * 262144 + Math.round((pos[i * 3 + 2] - field.z0 + 50) * 1000)) * 131072 + ((Math.round(pos[i * 3 + 1] * 1000) + 65536) & 131071);  // millimetres, packed in one number
      let w = at.get(k); if (w === undefined) { at.set(k, w = root.length); root.push(w); } weld[i] = w;
    }
    const near = [];
    const touches = (a, b, c, lo, hi) => Math.max(a, b, c) > lo - 12 && Math.min(a, b, c) < hi + 12;
    for (let i = 0; i < idx.length; i += 3) { const [a, b, c] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3]; if (touches(pos[a], pos[b], pos[c], field.x0, field.x1) && touches(pos[a + 2], pos[b + 2], pos[c + 2], field.z0, field.z1)) near.push(idx[i], idx[i + 1], idx[i + 2]); }
    idx = near;
    for (let i = 0; i < idx.length; i += 3) { const a = find(weld[idx[i]]); root[find(weld[idx[i + 1]])] = a; root[find(weld[idx[i + 2]])] = a; }
    const parts = new Map(), out = {pos: [], idx: []};
    for (let i = 0; i < idx.length; i += 3) { const k = find(weld[idx[i]]); let l = parts.get(k); if (!l) parts.set(k, l = []); l.push(idx[i], idx[i + 1], idx[i + 2]); }
    const lo = [0, 0, 0], hi = [0, 0, 0];
    for (const l of parts.values()) {
      lo.fill(1e9); hi.fill(-1e9); let vol = 0;
      for (const i of l) for (let c = 0; c < 3; c++) { const x = pos[i * 3 + c]; if (x < lo[c]) lo[c] = x; if (x > hi[c]) hi[c] = x; }
      const s = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
      if (Math.max(...s) < .07) continue;
      for (let t = 0; t < l.length; t += 3) {
        const [a, b, c] = [l[t] * 3, l[t + 1] * 3, l[t + 2] * 3], ax = pos[a] - lo[0], ay = pos[a + 1] - lo[1], az = pos[a + 2] - lo[2], bx = pos[b] - lo[0], by = pos[b + 1] - lo[1], bz = pos[b + 2] - lo[2], cx = pos[c] - lo[0], cy = pos[c + 1] - lo[1], cz = pos[c + 2] - lo[2];
        vol += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
      }
      const base = out.pos.length / 3;
      if (l.length > 36 && vol > s[0] * s[1] * s[2] * .9) {
        for (let i = 0; i < 8; i++) out.pos.push(i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]);
        for (const i of [0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5]) out.idx.push(base + i);
      } else for (const i of l) { out.idx.push(out.pos.length / 3); out.pos.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); }
    }
    return out;
  }
  const RAYS = {t: 0, p: V(), n: V(), kind: 'world', surface: 'concrete', prop: null, part: null};
  const room = {tri: null, col: null, front: 0};
  {
    const pos = [], idx = [], tri = [];
    let base = 0;
    W.world?.updateMatrixWorld(true);
    W.world?.traverse(o => {
      if (!o.isMesh || o.userData.noHit || /sky|dome|sun|cloud/i.test(o.name)) return;
      const g = o.geometry, P = g.attributes.position, M = g.attributes._mat, I = g.index, n = I ? I.count : P.count;
      for (let i = 0; i < P.count; i++) { _a.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld); pos.push(_a.x, _a.y, _a.z); }
      for (let i = 0; i < n; i++) { const k = I ? I.getX(i) : i; idx.push(base + k); if (i % 3 === 0) tri.push(M ? Math.round(M.getX(k)) : 0); }
      base += P.count;
    });
    room.tri = Uint8Array.from(tri);
    if (tri.length) {
      room.col = world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(pos), new Uint32Array(idx)).setCollisionGroups(groups(WORLD, QUERY)));
      const plain = simpler(pos, idx);
      room.touch = plain.idx.length / 3;
      world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(plain.pos), new Uint32Array(plain.idx)).setFriction(.7).setCollisionGroups(groups(CATCH, PROP | SMALL | HELD)));
    }
    // a trimesh is a skin without an inside: thick boxes just under it catch whatever slips through
    for (const c of L.colliders ?? []) if (c.tag === 'wall' || c.tag === 'dock') {
      const h = [0, 1, 2].map(i => (c.max[i] - c.min[i]) / 2 - .02), at = [0, 1, 2].map(i => (c.max[i] + c.min[i]) / 2);
      if (Math.min(...h) > .05) world.createCollider(RAPIER.ColliderDesc.cuboid(...h).setTranslation(...at).setFriction(.7).setCollisionGroups(groups(CATCH, PROP | SMALL | HELD)));
    }
  }

  // ---------------------------------------------------------------- shapes, bodies and pictures of the props
  function merged(node) {  // one geometry, in the node's own turned and moved frame, for a node of one or more meshes
    const list = [];
    node.updateWorldMatrix(true, true);
    const p = V(), q = new THREE.Quaternion(), s = V();
    node.matrixWorld.decompose(p, q, s);
    const back = new THREE.Matrix4().compose(p, q, ONE).invert();
    let material = null;
    node.traverse(o => {
      if (!o.isMesh || (o !== node && byName.has(o.name))) return;
      const g = o.geometry.clone().applyMatrix4(_m.multiplyMatrices(back, o.matrixWorld));
      list.push(g); material ??= o.material;
    });
    if (!list.length) return null;
    let count = 0, inds = 0;
    for (const g of list) { count += g.attributes.position.count; inds += g.index ? g.index.count : g.attributes.position.count; }
    const out = new THREE.BufferGeometry(), index = new Uint32Array(inds);
    for (const [name, {size, Type, normalized}] of layoutOf) out.setAttribute(name, new THREE.BufferAttribute(new Type(count * size), size, normalized));
    let v = 0, k = 0;
    for (const g of list) {
      const n = g.attributes.position.count;
      for (const [name, {size}] of layoutOf) {
        const from = g.attributes[name], to = out.attributes[name];
        if (from) for (let i = 0; i < n; i++) for (let c = 0; c < size; c++) to.setComponent(v + i, c, c < from.itemSize ? from.getComponent(i, c) : 1);
      }
      const N = g.index ? g.index.count : n;
      for (let i = 0; i < N; i++) index[k++] = v + (g.index ? g.index.getX(i) : i);
      v += n;
    }
    out.setIndex(new THREE.BufferAttribute(index, 1));
    out.computeBoundingBox();
    return {geometry: out, material, p, q};
  }
  const byName = new Map(), layoutOf = new Map();  // attribute -> size, the same for all: BatchedMesh asks for it
  W.props?.updateMatrixWorld(true);
  W.props?.traverse(o => {
    if (o.name) byName.set(o.name, o);
    if (o.isMesh) for (const [n, a] of Object.entries(o.geometry.attributes)) if (!(layoutOf.get(n)?.size >= a.itemSize)) layoutOf.set(n, {size: a.itemSize, Type: a.array.constructor, normalized: a.normalized});
  });
  const pictures = [];  // {geometry, material, thing, slot}
  function corners(P, c, h) {  // the outermost point of each cell of a 6 x 6 x 6 grid: a hull of 30 points instead of 300 costs a tenth and looks the same
    const cells = new Map();
    for (let i = 0; i < P.count; i++) {
      const x = (P.getX(i) - c.x) / h.x, y = (P.getY(i) - c.y) / h.y, z = (P.getZ(i) - c.z) / h.z, d = x * x + y * y + z * z;
      const k = Math.round(x * 2.5 + 2.5) * 64 + Math.round(y * 2.5 + 2.5) * 8 + Math.round(z * 2.5 + 2.5), old = cells.get(k);
      if (!old || d > old.d) cells.set(k, {d, i});
    }
    const out = new Float32Array(cells.size * 3); let n = 0;
    for (const {i} of cells.values()) { out[n++] = P.getX(i); out[n++] = P.getY(i); out[n++] = P.getZ(i); }
    return out;
  }
  function hullOf(geometry, box, shape) {
    const c = box.getCenter(V()), h = box.getSize(V()).multiplyScalar(.5).max(_a.set(.004, .004, .004));
    let d = null;
    if (shape === 'ball') d = RAPIER.ColliderDesc.ball(Math.max(h.x, h.y, h.z)).setTranslation(c.x, c.y, c.z);
    else if (shape === 'cyl') {
      const ax = Math.abs(h.x - h.z) < .06 * h.x ? 'y' : Math.abs(h.x - h.y) < .06 * h.x ? 'z' : Math.abs(h.y - h.z) < .06 * h.y ? 'x' : '';
      if (ax) {
        d = RAPIER.ColliderDesc.cylinder(h[ax], ax === 'x' ? h.y : h.x).setTranslation(c.x, c.y, c.z);
        if (ax !== 'y') d.setRotation(_q.setFromAxisAngle(ax === 'z' ? _a.set(1, 0, 0) : _a.set(0, 0, 1), Math.PI / 2));
      }
    }
    if (!d && shape !== 'box' && geometry) d = RAPIER.ColliderDesc.convexHull(corners(geometry.attributes.position, c, h));
    return d ?? RAPIER.ColliderDesc.cuboid(h.x, h.y, h.z).setTranslation(c.x, c.y, c.z);
  }
  const ray1 = new RAPIER.Ray({x: 0, y: 0, z: 0}, {x: 0, y: -1, z: 0});
  function restsOn(t) {  // the still room or another prop right below any part of it
    const b = t.box.clone().applyMatrix4(_m.compose(t.p, t.q, ONE)), r = _d.subVectors(b.max, b.min).multiplyScalar(.45);
    for (const x of [0, -1, 1, -.5, .5]) for (const z of [0, -1, 1, -.5, .5]) {
      const at = _c.set((b.min.x + b.max.x) / 2 + x * r.x, b.min.y + Math.min(.05, r.y), (b.min.z + b.max.z) / 2 + z * r.z);
      Object.assign(ray1.origin, {x: at.x, y: at.y, z: at.z}); Object.assign(ray1.dir, {x: 0, y: -1, z: 0});
      if (world.castRay(ray1, .1, true, undefined, Q_WORLD)) return true;
    }
    return W.props && L.props.some(e => e.id !== t.id && e.p && Math.abs(e.p[0] - t.p.x) < (e.size[0] + t.size.x) / 2 && Math.abs(e.p[2] - t.p.z) < (e.size[2] + t.size.z) / 2 && Math.abs(e.p[1] + e.size[1] / 2 - b.min.y) < .06);
  }
  function makeThing(o) {
    const size = o.box.getSize(V());
    return Object.assign({index: -1, id: '', type: '', surface: 'metal', mass: 1, hp: 1, does: {}, matrix: new THREE.Matrix4(), p: V(), q: new THREE.Quaternion(), v: V(), size, reach: size.length() / 2 + .03, live: true, home: null, slot: null,
      pieces: [], joint: null, hook: null, slowAt: 0, thudAt: 0, born: 0, small: Math.max(size.x, size.y, size.z) < .08}, o);
  }
  function addBody(t, desc, geometry, exact, shape) {
    t.body = world.createRigidBody(desc.setTranslation(t.p.x, t.p.y, t.p.z).setRotation(t.q).setAngularDamping(t.surface === 'paper' ? 2.5 : .35).setLinearDamping(t.surface === 'paper' ? 1.8 : .03));
    t.groups = exact ? SOLID : t.whole && t.mass < 40 ? RUBBLE : t.small ? TINY : SOLID_SEEN;
    t.col = world.createCollider(hullOf(geometry, t.box, shape).setMass(t.mass).setFriction(GRIP[t.surface] ?? .6).setRestitution(BOUNCE[t.surface] ?? .1)
      .setCollisionGroups(t.groups).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), t.body);
    byCollider.set(t.col.handle, t); t.mask = t.groups;
    if (exact) {  // bullets see the true surface, contacts use the simple shape
      t.tri = trisOf(geometry); t.sight = SEEN;
      t.seen = world.createCollider(RAPIER.ColliderDesc.trimesh(geometry.attributes.position.array, geometry.index.array).setMass(0).setCollisionGroups(SEEN), t.body);
      byCollider.set(t.seen.handle, t);
    }
    byBody.set(t.body.handle, t);
    things.push(t);
  }
  function mostly(g) {  // the surface most of its corners have
    const M = g.attributes._mat, n = []; if (!M) return null;
    for (let i = 0; i < M.count; i++) { const k = Math.round(M.getX(i)); n[k] = (n[k] ?? 0) + 1; }
    return surfaces[n.reduce((b, x, i) => x > (n[b] ?? 0) ? i : b, 0)];
  }
  // Cars, trams, trees (does: 'parts', or these types): one body whose pieces come off one by one. glass = a window, rubber = a wheel, the largest piece is the body itself
  const partOf = new Map(), COMPOSITE = /^(car|van|truck|bus|tram|jeep|wreck|tree)/;
  function compose(t, parts) {
    const P = V(), Q = new THREE.Quaternion(), S = V(), pts = [], at = V();
    const vol = s => s.size.x * s.size.y * s.size.z;
    t.glass = false; t.does = {...t.does, glass: false};  // only its windows are glass
    t.core = t.pieces.reduce((a, b) => vol(b) > vol(a) && b.surface !== 'glass' ? b : a);
    if (/^tree/.test(t.type)) t.core = t.pieces.reduce((a, b) => b.p.y + b.box.min.y < a.p.y + a.box.min.y ? b : a);  // the trunk: a crown must not stay in the air
    t.parts = t.pieces.map((s, i) => {
      const g = parts[i].geometry, wheel = s.surface === 'rubber', part = {s, on: true, hp0: s.surface === 'glass' ? 1 : wheel ? 2 : 4, wheel};
      s.local.decompose(P, Q, S);
      part.seen = world.createCollider(RAPIER.ColliderDesc.trimesh(g.attributes.position.array, g.index.array).setMass(0).setTranslation(P.x, P.y, P.z).setRotation(Q).setCollisionGroups(SEEN), t.body);
      part.sight = SEEN; part.tri = trisOf(g);
      byCollider.set(part.seen.handle, t); partOf.set(part.seen.handle, part);
      if (wheel) {
        const d = hullOf(g, s.box, 'cyl'), o = d.rotation;  // the shape's place in the piece, then the piece's place in the car
        at.copy(d.translation).applyQuaternion(Q).add(P); _q2.set(o.x, o.y, o.z, o.w).premultiply(Q);
        part.solid = world.createCollider(d.setTranslation(at.x, at.y, at.z).setRotation(_q2).setMass(s.mass).setFriction(.9).setCollisionGroups(SOLID), t.body);
        byCollider.set(part.solid.handle, t);
      } else { const A = corners(g.attributes.position, s.box.getCenter(V()), s.box.getSize(V()).multiplyScalar(.5).max(_a.set(.004, .004, .004))); for (let k = 0; k < A.length; k += 3) { at.set(A[k], A[k + 1], A[k + 2]).applyMatrix4(s.local); pts.push(at.x, at.y, at.z); } }
      return part;
    });
    const hull = RAPIER.ColliderDesc.convexHull(new Float32Array(pts));
    if (hull) {
      byCollider.delete(t.col.handle); world.removeCollider(t.col, false);
      t.col = world.createCollider(hull.setMass(t.mass * .85).setFriction(GRIP[t.surface] ?? .6).setRestitution(.1).setCollisionGroups(t.groups).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), t.body);
      byCollider.set(t.col.handle, t); t.mask = t.groups;
    }
  }
  const trisOf = g => { const M = g.attributes._mat, I = g.index; if (!M) return null; const a = new Uint8Array(I.count / 3); for (let i = 0; i < a.length; i++) a[i] = Math.round(M.getX(I.getX(i * 3))); return a; };
  world.queryPipeline.update(world.colliders);
  const loot = (L.props ?? []).filter(e => /^(can|bottle|tool|spraycan|mug|valve|hardhat|radio)$/.test(e.type) && byName.get(e.id)).map(e => ({g: merged(byName.get(e.id)), e})).filter(l => l.g);
  for (const [index, e] of (L.props ?? []).entries()) {
    const node = byName.get(e.id), g = node && merged(node);
    if (!g) { console.warn('physics: no model for prop ' + e.id); continue; }
    const does = Object.fromEntries((e.does ?? []).map(d => [d, true]));
    const t = makeThing({index, id: e.id, type: e.type, surface: e.surface ?? 'metal', mass: Math.max(.02, e.mass || 1), hp: e.hp ?? 1, hp0: e.hp ?? 1, does, entry: e, box: g.geometry.boundingBox, anchored: !!e.anchored,
      hangs: e.hangs ? V(...e.hangs) : null, home: {p: g.p, q: g.q}});
    t.small = false;
    t.glass = !!does.glass;
    t.p.copy(g.p); t.q.copy(g.q);
    // stands on nothing (an extinguisher on its hook): it stays there until it is hit, like an anchored one that has no screws
    t.perched = !t.anchored && !t.hangs && !does.spin && (e.type === 'extinguisher' || !restsOn(t));
    t.anchored ||= t.perched || e.type === 'tent';  // tents are pegged down
    t.fixed = t.anchored && !t.hangs;
    addBody(t, does.spin ? RAPIER.RigidBodyDesc.kinematicPositionBased() : t.fixed ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic().setSleeping(true), g.geometry, true, e.shape);
    pictures.push({...g, thing: t, slot: 'slot'});
    const hurt = byName.get(e.id + '!'), h = hurt && merged(hurt);
    if (h) pictures.push({...h, thing: t, slot: 'slotHurt'});
    const back = _m.compose(t.p, t.q, ONE).clone().invert(), parts = [];
    for (let i = 0; ; i++) { const n = byName.get(`${e.id}#${i}`), m = n && merged(n); if (!m) break; parts.push(m); }
    const vol = m => { m.geometry.boundingBox.getSize(_a); return Math.max(1e-7, _a.x * _a.y * _a.z); }, total = parts.reduce((s, m) => s + vol(m), 0);
    parts.forEach((m, i) => {
      const w = makeThing({id: `${e.id}#${i}`, type: e.type, surface: t.surface, mass: clamp(t.mass * vol(m) / total, .008, t.mass), box: m.geometry.boundingBox, whole: t, glass: t.glass});
      w.surface = mostly(m.geometry) ?? w.surface;
      w.glass = t.glass && w.surface === 'glass';
      w.local = new THREE.Matrix4().multiplyMatrices(back, new THREE.Matrix4().compose(m.p, m.q, ONE));
      w.p.copy(m.p); w.q.copy(m.q); w.live = false;
      addBody(w, RAPIER.RigidBodyDesc.dynamic(), m.geometry, false, 'hull');
      w.body.setEnabled(false);
      pictures.push({...m, thing: w, slot: 'slot'});
      t.pieces.push(w);
    });
    if (parts.length > 1 && (does.parts || COMPOSITE.test(e.type ?? ''))) compose(t, parts);
    if (loot.length && t.pieces.length && /^(box|crate|ammobox|toolbox)$/.test(e.type ?? '')) for (let i = 0; i < 3; i++) {
      const {g: m, e: from} = loot[(index + i * 3) % loot.length], mid = t.box.getCenter(V());
      const w = makeThing({id: `${e.id}*${i}`, type: from.type, surface: from.surface ?? 'metal', mass: .25, box: m.geometry.boundingBox, whole: t});
      w.local = new THREE.Matrix4().makeTranslation(mid.x + (i - 1) * .1, mid.y + (i % 2) * .06, mid.z);
      w.p.copy(t.p); w.q.copy(t.q); w.live = false;
      addBody(w, RAPIER.RigidBodyDesc.dynamic(), m.geometry, false, 'hull');
      w.body.setEnabled(false);
      pictures.push({...m, thing: w, slot: 'slot'});
      t.pieces.push(w);
    }
    props.push(t); byId.set(t.id, t);
  }
  const batches = new Map(), stage = new THREE.Group();
  stage.name = 'props';
  for (const pic of pictures) { const b = batches.get(pic.material) ?? {n: 0, v: 0, i: 0, seen: new Set()}; b.n++; if (!b.seen.has(pic.geometry)) { b.seen.add(pic.geometry); b.v += pic.geometry.attributes.position.count; b.i += pic.geometry.index.count; } batches.set(pic.material, b); }
  for (const [material, b] of batches) {
    b.mesh = new THREE.BatchedMesh(b.n, b.v, b.i, material);
    b.mesh.sortObjects = false; b.mesh.frustumCulled = false;  // each prop is culled on its own; the box of all of them moves
    b.mesh.name = 'props_batch';
    stage.add(b.mesh);
  }
  for (const pic of pictures) {
    const mesh = batches.get(pic.material).mesh;
    pic.thing[pic.slot] = {mesh, id: mesh.addInstance(pic.geometry.userData.at ??= mesh.addGeometry(pic.geometry)), on: null};
    pic.geometry.dispose();
  }
  pictures.length = 0;
  if (W.props) W.props.visible = false;
  ctx.scene?.add(stage);

  // cables of hanging things: the model may bring its own; draw one only when its top does not reach the hook
  const wires = props.filter(t => t.hangs).map(t => ({t, top: V((t.box.min.x + t.box.max.x) / 2, t.box.max.y, (t.box.min.z + t.box.max.z) / 2)}))
    .filter(w => _a.copy(w.top).applyMatrix4(_m.compose(w.t.p, w.t.q, ONE)).distanceTo(w.t.hangs) > .04);
  const wireMesh = wires.length ? new THREE.InstancedMesh(new THREE.CylinderGeometry(.004, .004, 1, 6), new THREE.MeshBasicMaterial({color: 0x0b0b0c}), wires.length) : null;
  if (wireMesh) { wireMesh.frustumCulled = false; stage.add(wireMesh); wires.forEach((w, i) => { w.i = i; w.t.wire = w; }); }
  function drawWire(w) {
    if (w.t.joint || !w.t.freed) {
      _a.copy(w.top).applyMatrix4(w.t.matrix); _b.copy(w.t.hangs).sub(_a);
      const len = _b.length();
      _m.compose(_c.copy(_a).addScaledVector(_b, .5), _q.setFromUnitVectors(UP, _b.divideScalar(len || 1)), _d.set(1, len, 1));
    } else _m.compose(_c.copy(w.t.hangs).addScaledVector(UP, -.09), _q.identity(), _d.set(1, .18, 1));  // the torn end
    wireMesh.setMatrixAt(w.i, _m); wireMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------- pictures follow bodies
  function show(t) {
    const hurt = t.live && t.hurt && t.slotHurt;
    if (t.parts) for (const x of t.parts) if (!x.s.live) { const s = x.s.slot, on = t.live && !hurt && !!t.split && x.on; if (s.on !== on) { s.mesh.setVisibleAt(s.id, on); s.on = on; } }
    for (const [s, on] of [[t.slot, t.live && !hurt && !(t.parts && t.split)], [t.slotHurt, !!hurt]]) if (s && s.on !== on) { s.mesh.setVisibleAt(s.id, on); s.on = on; }
    place(t);
  }
  function place(t) {
    if (t.live) t.matrix.compose(t.p, t.q, ONE); else t.matrix.copy(GONE);
    const s = t.hurt && t.slotHurt ? t.slotHurt : t.slot;
    if (s && t.live) s.mesh.setMatrixAt(s.id, t.matrix);
    if (t.parts && t.split && t.live) for (const x of t.parts) if (x.on) x.s.slot.mesh.setMatrixAt(x.s.slot.id, _m2.multiplyMatrices(t.matrix, x.s.local));
    if (t.object && t.live) {
      const o = t.object, par = o.parent;
      if (par && par !== ctx.scene) {
        _m.copy(par.matrixWorld).invert().multiply(t.matrix).decompose(o.position, o.quaternion, _a);
      } else { o.position.copy(t.p); o.quaternion.copy(t.q); }
    }
    if (t.wire) drawWire(t.wire);
    if (t.index >= 0) t.moved = true;
  }
  function pull(t) {  // body -> numbers; false when it had to be put away
    const p = t.body.translation(), q = t.body.rotation(), v = t.body.linvel();
    if (!(Number.isFinite(p.x + p.y + p.z + q.x + q.w + v.x + v.y + v.z) && Math.abs(p.x) < 1e4 && Math.abs(p.z) < 1e4)) { bad++; putAway(t); return false; }
    // Rapier's own CCD costs 60 ms a step against this room, so fast things are swept with one ray instead
    _a.copy(p).sub(t.p);
    const way = _a.length(), thick = Math.min(t.size.x, t.size.y, t.size.z) / 2;
    t.q.set(q.x, q.y, q.z, q.w); t.v.copy(v);
    if (way > thick && way < 2 && !t.joint && !t.hand) {
      _a.divideScalar(way);
      const R = ray1; R.origin.x = t.p.x; R.origin.y = t.p.y; R.origin.z = t.p.z; R.dir.x = _a.x; R.dir.y = _a.y; R.dir.z = _a.z;
      const h = world.castRayAndGetNormal(R, way, false, undefined, Q_WORLD);
      if (h) {
        _b.copy(h.normal); if (_b.dot(_a) > 0) _b.negate();
        t.p.addScaledVector(_a, h.timeOfImpact).addScaledVector(_b, thick + .004);
        const into = t.v.dot(_b);
        if (into < 0) { const speed = -into; t.v.addScaledVector(_b, into * -(1 + (BOUNCE[t.surface] ?? .1) + .1)).multiplyScalar(.8); contact(t.col.handle, -1, true, speed); if (!t.live) return false; }
        t.body.setTranslation(t.p, true); t.body.setLinvel(t.v, true);
        return true;
      }
    }
    if (t.soft > time && !t.hand && !t.joint && t.v.lengthSq() > 1 && t.v.y > -.1) { t.v.setLength(.5); t.body.setLinvel(t.v, true); }  // woken where it overlaps something: slides out, does not jump
    t.p.copy(p);
    const g = groundAt(p.x, p.z);
    if (p.y < g - 4 || p.y > g + 120 || !within(p.x, p.z, 30)) { putAway(t); return false; }
    if (G && p.y < g - .12 - thick && within(p.x, p.z, 0)) {  // the terrain is a skin: whoever got under it is lifted out
      t.p.y = g + thick; t.v.y = Math.max(0, t.v.y); t.body.setTranslation(t.p, true); t.body.setLinvel(t.v, true);
    }
    return true;
  }
  const lost = [];  // for tests: who was put away, and where
  function putAway(t) {
    if (lost.length < 40) lost.push([t.id, ...t.p.toArray().map(x => +x.toFixed(1)), ...t.v.toArray().map(x => +x.toFixed(1))]);
    put++;
    if (t.loose) { t.object.visible = false; t.end?.(t); remove(t); } else vanish(t);
  }
  // Rapier wakes everything around a collider whose groups are set, even to the same value
  function mask(t, g) { if (t.mask !== g) { t.mask = g; t.col.setCollisionGroups(g); } }
  function sight(t) {  // what bullets may meet: the whole thing, or the pieces it still has
    const whole = t.live && (!t.parts || t.hurt && t.slotHurt) ? SEEN : 0;
    if (t.seen && t.sight !== whole) { t.sight = whole; t.seen.setCollisionGroups(whole); }
    if (t.parts) for (const x of t.parts) {
      const g = t.live && !whole && x.on ? SEEN : 0; if (x.sight !== g) { x.sight = g; x.seen.setCollisionGroups(g); }
      if (x.solid) { const w = t.live && x.on ? SOLID : 0; if ((x.rolls ?? SOLID) !== w) { x.rolls = w; x.solid.setCollisionGroups(w); } }
    }
  }
  function losePart(t, x, p, dir, force) {
    if (!x.on || !t.live) return;
    x.on = false; t.split = true; const s = x.s;
    if (s.surface === 'glass') { say('fx', 'glass', p, _c.copy(dir).negate()); say('sound', 'glass', p); }
    else {
      _m.multiplyMatrices(t.matrix, s.local).decompose(s.p, s.q, _a); awaken(s);
      _a.copy(s.p).sub(t.p).setY(0).normalize().multiplyScalar(1.2 + force * .12).addScaledVector(dir, Math.min(5, force * .3)).add(t.v); _a.y += .8 + force * .08;
      s.body.setLinvel(_a, true); s.body.setAngvel(_a.set(rnd() - .5, rnd() - .5, rnd() - .5).multiplyScalar(8), true); calm(s);
      say('fx', 'sparks', p, _c.copy(dir).negate(), dir);
      if (x.wheel && !t.fixed) { dynamic(t); t.body.applyImpulseAtPoint({x: 0, y: -t.mass * .5, z: 0}, s.p, true); }  // it sinks onto that corner
    }
    sight(t); show(t); queryDirty = true;
  }
  function partAt(t, p) {  // the piece the last ray met, otherwise the nearest one
    if (RAYS.prop === t && RAYS.part?.on && RAYS.p.distanceToSquared(p) < 1e-3) return RAYS.part;
    let best = null, d = 1e9;
    for (const x of t.parts) if (x.on) { const g = x.s.box.distanceToPoint(_a.copy(p).applyMatrix4(_m.multiplyMatrices(t.matrix, x.s.local).invert())); if (g < d) { d = g; best = x; } }
    return best;
  }
  function vanish(t) {
    letGo(t); unhook(t); stopNoise(t); frozen.delete(t);
    t.live = false;
    mask(t, 0); sight(t);  // rays of this very frame must already miss it
    t.body.setEnabled(false);
    show(t); queryDirty = true;
  }
  function freeze(t) { t.body.setBodyType(RAPIER.RigidBodyType.Fixed, false); t.v.set(0, 0, 0); frozen.add(t); }
  function dynamic(t) {
    frozen.delete(t); t.slowAt = time;
    if (!t.body.isDynamic()) { t.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true); t.soft = time + .4; } else if (t.body.isSleeping()) t.soft = time + .4;
    t.body.wakeUp();
  }
  const pin = {};
  function hookTo(t, at, axis) {  // hangs from a point of the world, about an axis (a screw) or freely (a cable)
    unhook(t);
    t.hook = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(t.p.x, t.p.y, t.p.z).setRotation(t.q));
    Object.assign(pin, _a.copy(at).sub(t.p).applyQuaternion(_q.copy(t.q).invert()));
    const a = {x: pin.x, y: pin.y, z: pin.z};
    t.joint = world.createImpulseJoint(axis ? RAPIER.JointData.revolute(a, a, axis) : RAPIER.JointData.spherical(a, a), t.hook, t.body, false);
    t.body.setAngularDamping(axis ? 1.4 : .55); mask(t, HUNG);  // it hangs flush with a wall or a beam and would be pushed out of it
  }
  // a body must lose its joint before it is disabled: Rapier 0.14 panics otherwise
  function unhook(t) {
    if (!t.joint) return;
    world.removeImpulseJoint(t.joint, true); world.removeRigidBody(t.hook);
    t.joint = t.hook = null; t.body.setAngularDamping(.35);
    if (t.live) mask(t, t.groups);
  }
  function wakeNear(p, r) { for (const t of things) if (t.live && !t.fixed && !t.does.spin && t.p.distanceTo(p) < r + t.size.length() / 2) { if (frozen.has(t)) dynamic(t); else if (t.body.isDynamic()) t.body.wakeUp(); } }
  function free(t) {  // off its hook, screw or cable
    if (t.does.spin || !t.live) return;
    t.freed = true; unhook(t);
    if (t.fixed) { t.fixed = false; wakeNear(t.p, .1); }
    dynamic(t);
    if (t.wire) drawWire(t.wire);
  }
  const sturdy = t => !t.perched && (t.mass > 60 || t.size.y > 2 || t.type === 'tent');  // walls, gates, posts, trees: a bullet chips them, only their end brings them down
  function sway(t, dir, force) {  // posts, trees, tents and gates give way and swing back, about their foot
    if (t.mass > 4000 || !t.fixed) return;
    const x = dir.z, z = -dir.x, l = Math.hypot(x, z); if (l < .05) return;
    t.bend = Math.min(.09, Math.max(t.bend || 0, force * .025 / (1 + t.mass / 60) ** .6)); t.bendT = 0; (t.bendAxis ??= V()).set(x / l, 0, z / l); busy.add(t);
  }
  function swing(t, dt) {
    t.bendT += dt; const a = t.bend * Math.exp(-2.4 * t.bendT) * Math.sin(t.bendT * (t.mass > 60 ? 9 : 17));
    if (t.bendT > 2.2 || !t.fixed) { t.bend = 0; if (!t.fixed) return; t.p.copy(t.home.p); t.q.copy(t.home.q); }
    else {
      _q.setFromAxisAngle(t.bendAxis, a); t.q.copy(t.home.q).premultiply(_q);
      _a.set(0, t.size.y / 2, 0); t.p.copy(_a).applyQuaternion(_q).sub(_a).add(t.home.p);
    }
    t.body.setTranslation(t.p, false); t.body.setRotation(t.q, false); place(t);
  }
  function loosen(t, p, dir) {  // hangs on one screw: turns in the plane of the wall about a top corner, on the side away from the hit
    t.fixed = false; t.freed = true; dynamic(t);
    const s = t.size, ax = s.x <= s.z && s.x <= s.y ? 'x' : s.z <= s.y ? 'z' : 'y';
    if (ax === 'y') return;
    const wide = ax === 'x' ? 'z' : 'x', mid = t.box.getCenter(V());
    if (t.type === 'lockerdoor') {  // slams and springs open on its hinge, always out of the locker
      mid[wide] = t.box.min[wide];
      hookTo(t, mid.applyQuaternion(t.q).add(t.p), {x: 0, y: 1, z: 0});
      const out = -Math.sign(_a.copy(dir).applyQuaternion(_q.copy(t.q).invert())[ax] || 1), turn = ax === 'z' ? -out : out;
      t.joint.setLimits(turn > 0 ? 0 : -1.9, turn > 0 ? 1.9 : 0);
      t.body.setAngvel(_a.set(0, turn * 5, 0).applyQuaternion(t.q), true); t.door = true;
      return;
    }
    const local = _b.copy(p).sub(t.p).applyQuaternion(_q.copy(t.q).invert());
    mid[wide] += (local[wide] > mid[wide] ? -1 : 1) * s[wide] * .42; mid.y += s.y * .42;
    hookTo(t, mid.applyQuaternion(t.q).add(t.p), {x: ax === 'x' ? 1 : 0, y: 0, z: ax === 'z' ? 1 : 0});
  }

  // ---------------------------------------------------------------- what a hit does
  function knock(t, p, dir, force) {
    if (t.fixed || t.fan || !t.live) return;
    dynamic(t); if (frozen.size) wakeNear(t.p, .08);
    // real bullets hardly move heavy things; a little more shows that the hit counted. Light things are capped, not launched into orbit
    let j = force * Math.sqrt(clamp(t.mass, 1, 30));
    j = Math.min(j, t.mass * 6.5);
    _a.copy(dir).multiplyScalar(j);
    if (!t.joint && t.v.lengthSq() < 1) _a.y = Math.max(_a.y, 0) + Math.max(Math.min(j * .3, t.mass * 1.7), dir.y < -.6 ? t.mass * .9 : 0);  // what lies on a table jumps instead of being nailed to it
    kick(t, _a, p);
  }
  function kick(t, J, at) {
    const b = t.body; t.soft = 0;
    if (b.effectiveInvMass().x > 0) b.applyImpulseAtPoint(J, at, true);
    else {  // it was fixed until now: Rapier gives it its mass only in the next step, and an impulse would be lost
      const v = b.linvel(), w = b.angvel(), m = 1 / t.mass, i = m / (t.reach * t.reach * .35), x = at.x - t.p.x, y = at.y - t.p.y, z = at.z - t.p.z;
      b.setLinvel({x: v.x + J.x * m, y: v.y + J.y * m, z: v.z + J.z * m}, true);
      b.setAngvel({x: w.x + (y * J.z - z * J.y) * i, y: w.y + (z * J.x - x * J.z) * i, z: w.z + (x * J.y - y * J.x) * i}, true);
    }
    calm(t);
  }
  function calm(t) {
    const v = t.body.linvel(), w = t.body.angvel(), s = Math.hypot(v.x, v.y, v.z), a = Math.hypot(w.x, w.y, w.z);
    if (s > SPEED_MAX) t.body.setLinvel({x: v.x * SPEED_MAX / s, y: v.y * SPEED_MAX / s, z: v.z * SPEED_MAX / s}, true);
    if (a > SPIN_MAX) t.body.setAngvel({x: w.x * SPIN_MAX / a, y: w.y * SPIN_MAX / a, z: w.z * SPIN_MAX / a}, true);
  }
  function setHurt(t) { if (!t.hurt) { t.hurt = true; sight(t); show(t); queryDirty = true; } }
  function floorUnder(p, out, skip) {
    ray1.origin.x = p.x; ray1.origin.y = p.y; ray1.origin.z = p.z; ray1.dir.x = 0; ray1.dir.y = -1; ray1.dir.z = 0;
    const h = world.castRay(ray1, 8, true, undefined, Q_ALL, undefined, skip);
    return h ? out.set(p.x, p.y - h.timeOfImpact, p.z) : null;
  }
  function shatter(t, p, dir, force) {
    if (!t.live || t.broken) return;
    const from = V().copy(p), way = V().copy(dir), v = V().copy(t.body.linvel()), w = V().copy(t.body.angvel()), mat = new THREE.Matrix4().compose(t.p, t.q, ONE), c = V().copy(t.p);
    if (!t.body.isDynamic()) { v.set(0, 0, 0); w.set(0, 0, 0); }
    t.broken = true;
    if (t.surface === 'glass' || t.glass) { say('fx', 'glass', from, _c.copy(way).negate()); say('sound', 'glass', from); } else say('fx', 'debrisDust', from);
    if (!t.pieces.length) { setHurt(t); free(t); return; }
    vanish(t);
    for (const s of t.pieces) {
      _m.multiplyMatrices(mat, s.local).decompose(s.p, s.q, _a);
      awaken(s);
      const out = _b.copy(s.p).sub(from), d = out.length();
      out.divideScalar(d || 1);
      const near = 1 / (1 + 9 * d * d), kick = Math.min(5.5, force * .55 / Math.sqrt(Math.max(.15, s.mass)));
      _c.copy(s.p).sub(c); _a.copy(w).cross(_c).add(v).addScaledVector(way, kick * near).addScaledVector(out, .35 + kick * .35 * near);
      _a.x += (rnd() - .5) * .5; _a.y += rnd() * .5; _a.z += (rnd() - .5) * .5;
      s.body.setLinvel(_a, true);
      s.body.setAngvel(_c.set(rnd() - .5, rnd() - .5, rnd() - .5).multiplyScalar(4 + 10 * near).add(w), true);
      calm(s);
    }
    wakeNear(c, .25);
  }
  function awaken(s) {
    s.live = true; s.fan = null; s.born = s.slowAt = time;
    s.body.setEnabled(true); if (!s.body.isDynamic()) s.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    s.body.setTranslation(s.p, true); s.body.setRotation(s.q, true);
    mask(s, s.groups); show(s); queryDirty = true;
  }
  function stopNoise(t) {
    t.jet?.stop?.(); t.hiss?.stop?.(); t.hissFx?.stop?.(); t.flame?.stop?.();
    t.jet = t.hiss = t.hissFx = t.flame = null; t.spray = t.steam = t.sparks = t.fuse = 0;
    busy.delete(t);
  }
  function boom(t) {
    const e = t.entry, big = e.r ?? 3, at = V().copy(t.p), team = t.team ?? 'player';
    stopNoise(t); t.broken = true; free(t);
    if (t.parts) {
      const all = t.parts.filter(x => x.s !== t.core);
      for (const x of all) losePart(t, x, V().setFromMatrixPosition(_m.multiplyMatrices(t.matrix, x.s.local)), UP, 22);
      setHurt(t);
      t.body.setLinvel(_a.set((rnd() - .5) * 1.6, 3.4 + rnd(), (rnd() - .5) * 1.6), true); t.body.setAngvel(_a.set((rnd() - .5) * 3.4, (rnd() - .5), (rnd() - .5) * 3.4), true);
      say('fx', 'fire', at, 12, 1.2);
    } else if (t.pieces.length) { t.broken = false; shatter(t, _c.copy(at).addScaledVector(UP, -t.size.y * .4), UP, 14); }
    else {
      setHurt(t);
      t.body.setLinvel(_a.set((rnd() - .5) * 4, 5 + rnd() * 2.5, (rnd() - .5) * 4), true);
      t.body.setAngvel(_a.set((rnd() - .5) * 14, (rnd() - .5) * 6, (rnd() - .5) * 14), true);
    }
    if (ctx.explode) ctx.explode({p: at, r: big, dmg: e.dmg ?? 4, force: 11, team, size: clamp(big / 3, .4, 1.6)});
    else explode(at, big, 11, e.dmg ?? 4, team);
  }
  function burst(t) {  // the end of a jet
    if (t.does.explode) { boom(t); return; }
    const at = V().copy(t.p);
    stopNoise(t); t.broken = true;
    if (t.pieces.length) { t.broken = false; shatter(t, at, UP, 6); } else setHurt(t);
    say('fx', 'smoke', at, .8);
    ctx.explode?.({p: at, r: 1.7, dmg: 1, force: 5, team: t.team ?? 'player', size: .45});
  }
  function startSpray(t, p, dir) {
    if (t.spray || t.broken) return;
    free(t);
    t.spray = 1.6 + rnd() * 1.2;
    const inv = _q.copy(t.q).invert();
    t.hole = V().copy(p).sub(t.p).applyQuaternion(inv);
    t.holeOut = V().copy(dir).negate().applyQuaternion(inv).normalize();
    t.jet = say('sound', 'jet', p); busy.add(t);
  }
  function dropBlade(fan, p, dir, force) {  // a fan loses the blade that was hit; the rest goes on turning, unbalanced
    const on = fan.pieces.filter(s => s.live && s.fan);
    const blades = on.filter(s => s !== fan.hub);
    let s = null, best = 1e9;
    for (const b of blades) { const d = b.p.distanceTo(p); if (d < best) { best = d; s = b; } }
    s ??= fan.hub;
    if (!s?.fan) return;
    s.fan = null; s.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true); mask(s, s.groups);
    _b.copy(s.p).sub(fan.p); _a.set(0, fan.turn, 0).cross(_b).addScaledVector(dir, Math.min(4, force * .5));
    s.body.setLinvel(_a, true); s.body.setAngvel(_a.set(rnd() * 3, fan.turn, rnd() * 3), true);
    say('fx', 'sparks', p, _c.copy(dir).negate(), dir);
    if (!blades.length || s === fan.hub) busy.delete(fan);
    else if (blades.length === 1) fan.dying = true;
  }
  function hitFan(t, p, dir, force) {
    if (t.pieces.length < 2) { t.does.spinning = false; t.does = {...t.does, spin: false}; t.fanWas = true; t.fixed = false; free(t); knock(t, p, dir, force); return; }
    if (t.live) {
      _m.compose(t.p, t.q, ONE); const mat = _m.clone();
      vanish(t); t.broken = true;
      t.hub = t.pieces.reduce((a, b) => Math.hypot(a.local.elements[12], a.local.elements[14]) <= Math.hypot(b.local.elements[12], b.local.elements[14]) ? a : b);
      for (const s of t.pieces) {
        _m.multiplyMatrices(mat, s.local).decompose(s.p, s.q, _a); awaken(s);
        s.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true); s.fan = t;
        mask(s, groups(PROP | RAY, UNIT | HELD | QUERY));
      }
      busy.add(t);
    }
    dropBlade(t, p, dir, force);
  }
  const HIT = {through: false};
  function hit(t, p, dir, force = 4, dmg = 1, team = 'player') {
    HIT.through = false;
    if (dead || !t?.live || !ok3(p) || !ok3(dir) || !Number.isFinite(force) || !Number.isFinite(dmg)) return HIT;
    p = V().copy(p); dir = V().copy(dir).normalize();
    force = clamp(force, 0, 60);
    if (t.loose) { knock(t, p, dir, force); try { t.onHit?.(t, p, dir, force, dmg, team); } catch (e) { console.warn('onHit', e); } return HIT; }
    if (t.whole) {
      if (t.fan) hitFan(t.fan, p, dir, force);
      else if (t.glass) { HIT.through = true; knock(t, p, dir, force * .3); if (time - t.born > .15) { say('fx', 'glass', p, _c.copy(dir).negate()); if (t.size.length() < .25) vanish(t); } }
      else knock(t, p, dir, force);
      return HIT;
    }
    HIT.through = t.glass;
    if (t.parts && !(t.hurt && t.slotHurt)) {
      const x = partAt(t, p);
      if (x?.s.surface === 'glass') { losePart(t, x, p, dir, force); HIT.through = true; return HIT; }
      if (x && x.s !== t.core && (x.hp -= dmg) <= 0) losePart(t, x, p, dir, force);
    }
    damage(t, p, dir, force, dmg, team, false);
    return HIT;
  }
  function damage(t, p, dir, force, dmg, team, blast) {
    const does = t.does, first = !t.touched, e = t.entry;
    t.touched = true; t.team = team; t.hp -= dmg;
    const back = V().copy(dir).negate();
    if (does.bell) say('sound', 'bell', p);
    if (does.spin) { hitFan(t, p, dir, force); return; }
    if (does.lamp && !t.dark) {
      t.dark = true; setHurt(t); if (!blast) t.hp = Math.max(t.hp, .5);  // the first shot darkens it and lets it swing, the next one brings it down
      const lamp = (L.lamps ?? []).find(l => l.id === t.id);
      if (lamp) say('fx', 'lampOut', lamp);
      say('sound', 'lampPop', p); say('fx', 'glass', p, back); say('fx', 'sparks', p, back, dir);
    }
    if (does.screen && !t.cracked) {
      t.cracked = true; setHurt(t); if (!blast) t.hp = Math.max(t.hp, .5);
      say('sound', 'screen', p); say('fx', 'glass', p, back); say('fx', 'sparks', p, back, dir);
      t.sparks = 1.4; t.sparkAt = V().copy(p).sub(t.p).applyQuaternion(_q.copy(t.q).invert()); busy.add(t);
    }
    if (does.spark && !t.broken) { say('fx', 'sparks', p, back, dir); t.sparks = 2.2; t.sparkAt = V().copy(p).sub(t.p).applyQuaternion(_q.copy(t.q).invert()); busy.add(t); }
    if (t.type === 'fusebox' && !t.broken) { t.sparks = 5; say('sound', 'zap', p); say('fx', 'zap', p, _c.copy(p).addScaledVector(back, 1.2), .3); }
    if (does.spill && !t.spilled) { t.spilled = true; const g = floorUnder(t.p, V(), t.body); if (g) say('fx', 'spill', g, e.color ?? (does.explode ? 0x2a1c08 : 0x1a2226)); }
    if (does.steam && !t.steamed) {
      t.steamed = true; t.steam = 8; const out = back.clone().addScaledVector(UP, .3).normalize();
      t.hissFx = say('fx', 'steam', p, out); t.hiss = say('sound', 'steam', p); busy.add(t);
    }
    if (does.spray) { if (t.spray && t.hp <= 0) t.spray = Math.min(t.spray, .05); else startSpray(t, p, dir); }
    else if (does.explode && !t.broken) {
      if (t.hp <= 0 || blast && dmg > .5) { t.fuse = Math.min(t.fuse || 9, .06 + rnd() * .22); }
      else if (!t.fuse) { t.fuse = 2.2 + rnd(); t.flame = say('fx', 'fire', p, t.fuse, .5); }  // it burns first: time to run
      busy.add(t);
    } else if (t.glass || (t.hp <= 0 && !t.parts && (does.shatter || t.pieces.length))) { shatter(t, p, dir, force); return; }
    if (t.hp <= 0 && !t.broken && !does.explode && !does.spray) { if (t.parts) t.broken = true; setHurt(t); if (!t.freed || t.joint) free(t); }
    else if (t.fixed && sturdy(t)) { if (t.mass > 60) { say('fx', 'debrisDust', p); if (t.mass > 1500) say('fx', 'sparks', p, back, dir); } sway(t, dir, Math.max(force, dmg * 2)); return; }
    else if (t.fixed && first && !does.explode && !does.spray && !does.steam) { if (t.perched || t.mass < 1.5 && !does.bell) free(t); else loosen(t, p, dir); if (t.door && t.joint) return; }
    knock(t, p, dir, force);
  }
  function blockedBetween(a, b) {
    _d.copy(b).sub(a); const d = _d.length(); if (d < .15) return false; _d.divideScalar(d);
    const h = ray(a, _d, d - .1, {props: false}); return !!h;
  }
  function explode(p, r = 3, force = 9, dmg = 4, team = 'player') {
    if (dead || !ok3(p) || !(r > 0) || !Number.isFinite(force + dmg)) return;
    const at = V().copy(p), far = Math.min(r, 20) * 1.35;
    force = clamp(force, 0, 80);
    blastDebris(at, r, force);
    for (const t of things.slice()) {  // a copy: breaking adds nothing, but a handler may remove
      if (!t.live) continue;
      const half = t.size.length() / 2, gap = Math.max(0, t.p.distanceTo(at) - half * .6);
      if (gap > far) continue;
      let k = (1 - gap / far) ** 1.3;
      if (blockedBetween(at, t.p)) k *= .2;
      const dir = V().copy(t.p).sub(at); dir.y += .25 * r * .3; if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0); dir.normalize();
      const area = clamp((t.size.x * t.size.y + t.size.y * t.size.z + t.size.x * t.size.z) / 3 / .15, .02, 60);
      const spot = V().set(rnd() - .5, rnd() - .5, rnd() - .5).multiply(t.size).multiplyScalar(.5).add(t.p);
      const wasLive = t.live;
      if (t.parts && !t.hurt) for (const x of t.parts) if (x.on && x.s !== t.core && dmg * k > (x.s.surface === 'glass' ? .4 : 2.5) * (.6 + rnd())) losePart(t, x, _m.multiplyMatrices(t.matrix, x.s.local) && V().setFromMatrixPosition(_m), dir, force * k);
      if (!t.whole && !t.loose && dmg * k > .25) damage(t, spot, dir, 0, dmg * k, team, true);
      else if (t.fan) hitFan(t.fan, t.p, dir, 3);
      else if (t.loose && t.onHit && k > .3) { try { t.onHit(t, spot, dir, force * k, dmg * k, team); } catch (e) { console.warn('onHit', e); } }
      if (wasLive && !t.live) { for (const s of t.pieces) if (s.live) {
        // set the speed: a body that was enabled just now has no mass yet and ignores impulses
        const near = clamp(1 - s.p.distanceTo(at) / far, 0, 1);  // blocks of a wall: a breach where the blast was, the rest only cracks and leans
        if (s.mass < 40) _c.copy(dir).multiplyScalar(Math.min(6, force * k * .5 / Math.sqrt(Math.max(.1, s.mass))));
        else { _c.copy(s.p).sub(at).normalize(); _c.y += .35; _c.normalize().multiplyScalar(Math.min(6, force * near * near * .3)); }
        const v = s.body.linvel(); _c.x += v.x; _c.y += v.y; _c.z += v.z; s.body.setLinvel(_c, true); calm(s);
        if (s.mass >= 40 && _c.length() > 1.5) { mask(s, FLUNG); s.free = time + .3; busy.add(s); }  // blocks sit tight between each other and would jam: out first, then solid
      } continue; }
      if (t.live) blow(t, dir, Math.min(force * 1.6 * k * area, t.mass * 10), spot);
    }
  }
  function blow(t, dir, j, spot) {
    if (t.fixed || t.fan || t.does.spin) return;
    dynamic(t);
    j = Math.min(j, t.mass * 9);
    kick(t, _a.copy(dir).multiplyScalar(j), spot);
  }

  // ---------------------------------------------------------------- rays
  
  function ray(o, d, max = 60, opt) {  // returns the same object every time
    if (dead || !ok3(o) || !ok3(d) || !(max > 0)) return null;
    if (queryDirty) refresh();
    const R = ray1; R.origin.x = o.x; R.origin.y = o.y; R.origin.z = o.z; R.dir.x = d.x; R.dir.y = d.y; R.dir.z = d.z;
    const h = world.castRayAndGetNormal(R, max, true, undefined, opt?.props === false ? Q_WORLD : Q_ALL);
    if (!h) return null;
    RAYS.t = h.timeOfImpact; RAYS.p.copy(d).multiplyScalar(RAYS.t).add(o); RAYS.n.copy(h.normal);
    if (RAYS.n.lengthSq() < .5) RAYS.n.copy(d).negate(); else if (RAYS.n.dot(d) > 0) RAYS.n.negate();
    const t = byCollider.get(h.collider.handle), part = t?.parts ? partOf.get(h.collider.handle) : null, tri = part ? part.tri : t ? t.tri : room.tri, f = h.featureId;
    RAYS.part = part ?? null; RAYS.prop = t ?? null; RAYS.kind = t ? 'prop' : 'world';
    RAYS.surface = (tri && f !== undefined && surfaces[tri[f % tri.length]]) || t?.surface || 'concrete';
    return RAYS;
  }
  function refresh() { world.propagateModifiedBodyPositionsToColliders(); world.queryPipeline.update(world.colliders); queryDirty = false; }

  // ---------------------------------------------------------------- loose bodies: magazines, casings, dropped weapons, robot parts, grenades
  const boxOf = o => {
    if (o.userData.physBox) return o.userData.physBox;
    o.updateWorldMatrix(true, true);
    const box = new THREE.Box3(), inv = o.matrixWorld.clone(), p = V(), q = new THREE.Quaternion(), s = V();
    inv.decompose(p, q, s); inv.compose(p, q, ONE).invert();
    o.traverse(m => { if (m.isMesh && m.geometry && !m.isInstancedMesh) { m.geometry.boundingBox ?? m.geometry.computeBoundingBox(); box.union(new THREE.Box3().copy(m.geometry.boundingBox).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld))); } });
    return o.userData.physBox = box;
  };
  function soupOf(object, t) {
    const pos = [], idx = []; let skinned = false;
    _m2.copy(object.matrixWorld).decompose(_a, _q, _b); const back = new THREE.Matrix4().compose(_a, _q, ONE).invert(), v = V();
    object.traverseVisible(m => {
      if (!m.isMesh) return; if (m.isSkinnedMesh || m.isInstancedMesh) { skinned = true; return; }
      const P = m.geometry.attributes.position, I = m.geometry.index, base = pos.length / 3, to = _m.multiplyMatrices(back, m.matrixWorld);
      for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(to); pos.push(v.x, v.y, v.z); }
      for (let i = 0, n = I ? I.count : P.count; i < n; i++) idx.push(base + (I ? I.getX(i) : i));
    });
    if (skinned || idx.length < 12) return null;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
    g.computeBoundingBox(); t.box = g.boundingBox; t.box.getSize(t.size); t.reach = t.size.length() / 2 + .03;
    return g;
  }
  function body(object, {shape = 'box', size, mass = 1, vel, spin, surface = 'metal', life = 0, onHit, onContact, onEnd} = {}) {
    if (dead) return null;
    if (loose.size >= LOOSE_MAX) { let old = null; for (const t of loose) if (t.life && !t.hand) { old = t; break; } if (old) putAway(old); }
    let box = boxOf(object);
    if (size) { const s = Array.isArray(size) ? size : typeof size === 'number' ? [size, size, size] : [size.x, size.y, size.z], c = box.isEmpty() ? V() : box.getCenter(V()); box = new THREE.Box3().setFromCenterAndSize(c, V(...s)); }
    else if (box.isEmpty()) box = new THREE.Box3().setFromCenterAndSize(V(), V(.05, .05, .05));
    const t = makeThing({id: object.name || 'loose', type: 'loose', surface, mass: Math.max(.004, +mass || 1), box, loose: true, object, life, onHit, onContact, end: onEnd, born: time, slowAt: time});
    if (!object.parent) ctx.scene?.add(object);
    object.updateWorldMatrix(true, false); object.matrixWorld.decompose(t.p, t.q, _a);
    if (!ok3(t.p) || !Number.isFinite(t.q.w)) { t.p.set(0, 1, 0); t.q.identity(); }
    object.visible = true;
    const own = shape === 'hull' ? soupOf(object, t) : null;  // large wrecks: bullets see the true surface
    addBody(t, RAPIER.RigidBodyDesc.dynamic(), own, !!own, shape === 'hull' && !own ? 'box' : shape);
    if (own) own.dispose();
    if (ok3(vel)) t.body.setLinvel(vel, true);
    if (ok3(spin)) t.body.setAngvel(spin, true);
    calm(t); t.v.copy(t.body.linvel()); loose.add(t); place(t); queryDirty = true;
    return t;
  }
  function remove(t) {
    if (!t?.loose || !loose.has(t)) return;
    letGo(t); loose.delete(t); frozen.delete(t); busy.delete(t);
    byCollider.delete(t.col.handle); if (t.seen) byCollider.delete(t.seen.handle); byBody.delete(t.body.handle);
    world.removeRigidBody(t.body); things.splice(things.indexOf(t), 1);
    t.live = false; t.matrix.copy(GONE); queryDirty = true;
  }

  // ---------------------------------------------------------------- hands
  const canGrab = t => t.live && !t.hand && t.mass <= 12 && !t.fan && !t.hangs && !(t.fixed && (t.does.glass || t.does.lamp || t.does.steam || t.does.spin || t.does.spark || t.mass > 9)) && !(t.whole && t.size.length() < .06);
  const gapTo = (t, p) => { _a.copy(p).sub(t.p).applyQuaternion(_q.copy(t.q).invert()); return t.box.distanceToPoint(_a); };
  function nearProp(p, r = .12) {  // the nearest prop or broken piece a hand could take
    let best = null, d = r;
    for (const t of things) if (!t.loose && t.live && t.p.distanceToSquared(p) < (r + t.size.length()) ** 2 && canGrab(t)) { const g = gapTo(t, p); if (g < d) { d = g; best = t; } }
    return best;
  }
  const handPose = (side, p, q) => { const g = ctx.hands?.[side]?.grip; if (!g) return false; g.updateWorldMatrix(true, false); g.matrixWorld.decompose(p, q, _d); return ok3(p); };
  function grab(t, side) {
    if (!t?.live || !(side in held) || (!t.loose && !canGrab(t))) return false;
    const p = V(), q = new THREE.Quaternion();
    if (!handPose(side, p, q)) return false;
    release(side); if (t.hand) letGo(t);
    if (!t.loose) free(t); else dynamic(t);
    const inv = q.clone().invert();
    t.hand = {side, at: V().copy(t.p).sub(p).applyQuaternion(inv), turn: inv.multiply(t.q), last: p.clone(), v: V()};
    // what was caught at arm's length settles into the palm
    const g = gapTo(t, p); if (g > .02) t.hand.at.multiplyScalar(Math.max(0, 1 - g / Math.max(.02, t.hand.at.length())));
    mask(t, IN_HAND); t.body.setGravityScale(0, true); held[side] = t;
    return true;
  }
  function letGo(t) {
    if (!t.hand) return;
    held[t.hand.side] = null; t.hand = null; t.free = time + .25;  // until the hand is out of the way
    t.body.setGravityScale(1, true);
    if (t.live) busy.add(t);
  }
  function release(side, vel) {  // -> the thing that was let go, or null; it flies with vel (m/s) or else with the hand's own speed
    const t = held[side];
    if (!t) return null;
    const v = t.hand.v; letGo(t);
    if (ok3(vel)) _a.copy(vel); else _a.copy(v).multiplyScalar(1.15);
    t.body.setLinvel(_a, true); calm(t); t.v.copy(_a);
    return t;
  }
  function carry(t, dt) {
    const h = t.hand, p = _b, q = _q2;
    if (!handPose(h.side, p, q)) return;
    _c.copy(p).sub(h.last).divideScalar(dt); h.last.copy(p);
    if (_c.length() < 20) h.v.lerp(_c, .45);
    _a.copy(h.at).applyQuaternion(q).add(p).sub(t.p);
    if (_a.length() > .8) { t.body.setTranslation(_c.copy(_a).add(t.p), true); _a.set(0, 0, 0); }
    _a.divideScalar(dt); if (_a.length() > 18) _a.setLength(18);
    t.body.setLinvel(_a, true);
    q.multiply(h.turn).multiply(_q.copy(t.q).invert()); if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    const a = 2 * Math.acos(Math.min(1, q.w)), s = Math.sqrt(1 - q.w * q.w);
    if (s > 1e-4) _a.set(q.x, q.y, q.z).multiplyScalar(Math.min(a / dt, SPIN_MAX) / s); else _a.set(0, 0, 0);
    t.body.setAngvel(_a, true);
  }
  function kinematic(name, p, r = .1) {  // a ball that pushes things; call it every frame, it goes away half a second after the last call (or with r = 0)
    if (dead) return;
    let m = movers.get(name);
    if (!ok3(p) || !(r > 0)) { if (m) { world.removeRigidBody(m.body); movers.delete(name); } return; }
    if (!m) {
      const b = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(p.x, p.y, p.z));
      m = {body: b, r, p: V().copy(p), col: world.createCollider(RAPIER.ColliderDesc.ball(r).setFriction(.4).setCollisionGroups(groups(UNIT, PROP | SMALL)), b)};
      movers.set(name, m);
    }
    if (Math.abs(m.r - r) > .01) { m.r = r; m.col.setRadius(r); }
    m.seen = time;
    if (m.p.distanceTo(p) > .4) m.body.setTranslation(p, true);  // a jump must not hit like a cannon ball
    else if (m.p.distanceToSquared(p) > 1e-8) m.body.setNextKinematicTranslation(p);
    if ((shadowTick + movers.size) % 3 === 0) for (const t of frozen) if (t.p.distanceToSquared(p) < (r + t.reach) ** 2) dynamic(t);
    m.p.copy(p);
  }

  // ---------------------------------------------------------------- the frame
  function contact(h1, h2, started, hard) {
    if (!started) return;
    const a = byCollider.get(h1), b = byCollider.get(h2), t = !a ? b : !b ? a : a.v.lengthSq() >= b.v.lengthSq() ? a : b, o = t === a ? b : a;
    if (!t?.live) return;
    const speed = hard ?? (o ? _a.copy(t.v).sub(o.v).length() : t.v.length());
    if (speed < .55) return;
    if (t.onContact) try { t.onContact(t, speed, o); } catch (e) { console.warn('onContact', e); }
    if (!t.live) return;
    if (time > t.thudAt && thuds < 5) {
      thuds++; t.thudAt = time + .13;
      say('sound', 'thud', t.surface, t.p, speed, Math.max(t.size.x, t.size.y, t.size.z));
      if (speed > 2.6 && t.mass > 1.2) say('fx', 'debrisDust', _b.copy(t.p).addScaledVector(UP, -Math.min(t.size.x, t.size.y, t.size.z) / 2));
    }
    for (const x of [t, o]) if (x && x.index >= 0 && !x.broken && !x.hand && !x.fixed) {
      if (speed > 3.1 && (x.glass || x.does.shatter && x.hp0 <= 2 && x.mass < 6)) breaks.push(x);
      else if (speed > 2.2 && (x.does.screen && !x.cracked || x.does.lamp && !x.dark)) breaks.push(x);
    }
  }
  let thuds = 0;
  const seenAwake = [];
  const visit = b => { const t = byBody.get(b.handle); if (t?.live) seenAwake.push(t); };
  function work(t, dt) {  // things that go on doing something by themselves
    if (t.free && time > t.free) { t.free = 0; if (t.live && !t.hand && !t.joint) mask(t, t.groups); }
    if (t.bend > 0) swing(t, dt);
    if (t.fuse > 0 && (t.fuse -= dt) <= 0) { t.fuse = 0; boom(t); return; }
    if (t.spray > 0) {
      t.spray -= dt;
      const out = _b.copy(t.holeOut).applyQuaternion(t.q), at = _c.copy(t.hole).applyQuaternion(t.q).add(t.p);
      say('fx', 'jet', at, out); t.jet?.move?.(at);
      const j = -t.mass * 21 * dt;
      dynamic(t);
      _a.copy(out).multiplyScalar(j); _a.y += t.mass * 6 * dt; _a.x += (rnd() - .5) * t.mass * 14 * dt; _a.z += (rnd() - .5) * t.mass * 14 * dt;
      t.body.applyImpulseAtPoint(_a, at, true);
      const v = t.body.linvel(), s = Math.hypot(v.x, v.y, v.z); if (s > 9) t.body.setLinvel({x: v.x * 9 / s, y: v.y * 9 / s, z: v.z * 9 / s}, true);
      const w = t.body.angvel(), a = Math.hypot(w.x, w.y, w.z); if (a > 13) t.body.setAngvel({x: w.x * 13 / a, y: w.y * 13 / a, z: w.z * 13 / a}, true);
      if (t.spray <= 0) { burst(t); return; }
    }
    if (t.type === 'fusebox' && t.sparks > 0 && rnd() < dt * 9) {
      const at = V().copy(t.sparkAt).applyQuaternion(t.q).add(t.p), c = ctx.army?.enemiesNear?.(at, 4.5, 1)?.[0];
      const to = c ?? V(at.x + (rnd() - .5) * 2.4, at.y - rnd() * 1.6, at.z + (rnd() - .5) * 2.4);
      say('fx', 'zap', at, to); if (c) ctx.army.explode(c, .4, 1.2, 1, 'player'); if (rnd() < .3) say('sound', 'zap', at);
    }
    if (t.sparks > 0) { t.sparks -= dt; if (rnd() < dt * 7) { const at = _c.copy(t.sparkAt).applyQuaternion(t.q).add(t.p); say('fx', 'sparks', at, UP, _b.set(rnd() - .5, -.4, rnd() - .5).normalize()); } }
    if (t.steam > 0 && (t.steam -= dt) <= 0) { t.hiss?.stop?.(); t.hissFx?.stop?.(); t.hiss = t.hissFx = null; }
    if (t.hub) {  // a fan that lost blades
      t.turn *= Math.exp(-dt * (t.dying ? .9 : .12)); t.angle += t.turn * dt;
      const lost = t.pieces.filter(s => !s.fan).length, tilt = Math.min(.16, lost * .045) * Math.min(1, Math.abs(t.turn) / 2);
      _q.setFromEuler(_e.set(Math.sin(time * 9) * tilt, t.angle, Math.cos(time * 9) * tilt, 'YXZ')).premultiply(t.home.q);
      const mat = new THREE.Matrix4().compose(t.home.p, _q, ONE);
      for (const s of t.pieces) if (s.fan) { _m.multiplyMatrices(mat, s.local).decompose(s.p, s.q, _a); s.body.setNextKinematicTranslation(s.p); s.body.setNextKinematicRotation(s.q); place(s); }
      if (t.dying && t.hub.fan && Math.abs(t.turn) < .5) t.dying = false;
      return;
    }
    if (!(t.free || t.bend > 0 || t.fuse > 0 || t.spray > 0 || t.sparks > 0 || t.steam > 0)) busy.delete(t);
  }
  function shadow(t) {
    t.moved = false;
    if (!ctx.fx?.contact) return;
    if (!t.live) { say('fx', 'contact', t.index, 0, -50, 0, .01, .01, 0, 0); return; }
    const e = _m.makeRotationFromQuaternion(t.q).elements, upright = e[5] > .93, s = t.size;
    const hx = (Math.abs(e[0]) * s.x + Math.abs(e[4]) * s.y + Math.abs(e[8]) * s.z), hy = (Math.abs(e[1]) * s.x + Math.abs(e[5]) * s.y + Math.abs(e[9]) * s.z) / 2, hz = (Math.abs(e[2]) * s.x + Math.abs(e[6]) * s.y + Math.abs(e[10]) * s.z);
    const g = floorUnder(t.p, _b, t.body), gap = g ? Math.max(0, t.p.y - hy - g.y) : 9;
    say('fx', 'contact', t.index, t.p.x, g ? g.y : -50, t.p.z, upright ? s.x : hx, upright ? s.z : hz, upright ? Math.atan2(e[8], e[0]) : 0, clamp(1 - gap / .45, 0, 1));
  }
  // world.step() would also rebuild the ray tree in every substep
  const rawStep = () => world.physicsPipeline.step(world.gravity, world.integrationParameters, world.islands, world.broadPhase, world.narrowPhase, world.bodies, world.colliders, world.impulseJoints, world.multibodyJoints, world.ccdSolver, events);
  function step(dt) {
    if (!(dt > 0) || dead) return;
    const t0 = performance.now();
    dt = Math.min(dt, .05); time += dt; thuds = 0;
    for (const [name, m] of movers) if (time - m.seen > .5) kinematic(name, null, 0);
    for (const side in held) if (held[side]) carry(held[side], dt);
    for (const t of spinners) if (t.live) {
      t.angle += t.turn * dt; t.q.setFromAxisAngle(UP, t.angle).premultiply(t.home.q);
      t.body.setNextKinematicRotation(t.q); place(t); t.moved = false;
    }
    for (const t of busy) work(t, dt);
    if (shake > 0) rumble(dt);
    const n = Math.max(1, Math.ceil(dt * 60 - .01));
    world.timestep = dt / n;
    for (let i = 0; i < n; i++) rawStep();
    events.drainCollisionEvents(contact);
    stepDebris();
    seenAwake.length = 0;
    world.forEachActiveRigidBody(visit);
    awake = 0;
    for (const t of seenAwake) {
      if (!t.body.isDynamic()) continue;
      awake++;
      if (!pull(t)) continue;
      if (t.v.lengthSq() > SPEED_MAX * SPEED_MAX) calm(t);
      place(t);
      // rubble in a heap trembles for ever and keeps the whole heap awake: what is slow long enough stands still
      if (t.v.lengthSq() > .02 || t.joint || t.hand || t.spray > 0) t.slowAt = time; else if (time - t.slowAt > (t.index < 0 ? .7 : 2.5)) freeze(t);
    }
    if (awake > AWAKE_MAX) {  // the slowest ones stand still until somebody touches them
      seenAwake.sort((a, b) => a.v.lengthSq() - b.v.lengthSq());
      let over = awake - AWAKE_MAX;
      for (const t of seenAwake) { if (over <= 0 || t.v.lengthSq() > .5) break; if (t.live && !t.hand && !t.joint && t.body.isDynamic()) { freeze(t); over--; } }
    }
    if (breaks.length) { for (const t of breaks.splice(0)) if (t.live && !t.broken) { t.hp = Math.min(t.hp, t.glass || t.does.shatter ? 0 : t.hp); damage(t, V().copy(t.p), _d.copy(t.v).normalize().lengthSq() ? _d.clone() : V(0, -1, 0), 1, 0, t.team ?? 'player', false); } }
    for (const t of loose) if (t.life && time - t.born > t.life && !t.hand) { t.object.visible = false; t.end?.(t); remove(t); }
    world.queryPipeline.update(world.colliders); queryDirty = false;
    shadowTick++;
    for (const t of props) if (t.moved && (shadowTick + t.index) % 2 === 0) shadow(t);
    ms += (performance.now() - t0 - ms) * .05; msMax = Math.max(msMax * .995, performance.now() - t0);
  }
  const spinners = props.filter(t => t.does.spin);
  // ---------------------------------------------------------------- wind, water and the shaking earth
  function push(p, r, vec, dt) {  // a stream of air or water: vec = its pull in m/s² on something of middling weight; p = null: everywhere. Nothing asleep wakes up for a breeze
    if (!ok3(vec) || !(dt > 0) || (p && (!ok3(p) || !(r > 0)))) return;
    dt = Math.min(dt, .2);
    const might = vec.length();
    for (const t of things) {
      if (!t.live || t.hand || t.fan || t.does.spin) continue;
      let k = 1;
      if (p) { const d = Math.max(0, t.p.distanceTo(p) - t.reach * .5) / r; if (d >= 1) continue; k = 1 - d * d; }
      const s = t.size, light = clamp((s.x * s.y + s.y * s.z + s.x * s.z) * 9 / t.mass, .6, 1.6) * k, a = might * light;
      if (t.fixed) {
        if (t.does.glass ? a > 14 && rnd() < dt * 3 : a > 16 && rnd() < dt * 1.5) { if (t.does.glass) shatter(t, t.p, _c.copy(vec).normalize(), 3); else tear(t, vec); }
        continue;
      }
      if (t.body.isDynamic() && !t.body.isSleeping() ? a < .3 : a < 5) continue;
      dynamic(t);
      const m = t.mass * light * dt * clamp(1 - t.v.dot(vec) / (might * might * .5), 0, 1.5);  // a stream carries nothing faster than itself
      _b.copy(t.p); _b.x += (rnd() - .5) * s.x * .4; _b.y += (rnd() - .3) * s.y * .4; _b.z += (rnd() - .5) * s.z * .4;  // never quite in the middle: it tumbles
      kick(t, _a.copy(vec).multiplyScalar(m), _b);
    }
  }
  function tear(t, way) {  // off the wall without a bullet
    if (t.does.explode && !t.perched || t.does.steam || sturdy(t) && (t.mass > 1500 || rnd() > .1)) return;
    t.touched = true; const at = _d.copy(t.p).addScaledVector(UP, -t.size.y * .3).clone();
    if (t.perched || t.mass < 1.5 || sturdy(t) || !t.does.bell && t.type !== 'sign' && t.type !== 'lockerdoor') free(t); else loosen(t, at, way.lengthSq() ? way : UP);
    if (t.does.bell) say('sound', 'bell', t.p);
  }
  let shake = 0, shakeT = 0, edges = false;
  const quake = strength => { shake = clamp(+strength || 0, 0, 1); };  // call it with the present strength, 0 ends it
  function findEdges() {  // where each thing could fall: the side of its shelf with a free way out and a drop behind it
    edges = true;
    for (const t of props) {
      t.edge = null; t.gain = .5 + rnd(); if (t.fixed || t.hangs || t.does.spin || !t.live) continue;
      const own = floorUnder(_c.copy(t.p), V(), t.body); if (!own) continue;
      let best = .45;
      for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const far = (x ? t.size.x : t.size.z) / 2 + .55, h = ray(t.p, _d.set(x, 0, z), far + .1, {props: false}); if (h) continue;
        const g = floorUnder(_c.copy(t.p).addScaledVector(_d.set(x, 0, z), far), V()), drop = own.y - (g ? g.y : t.p.y - 8);
        if (drop > best) { best = drop; t.edge = V(x, 0, z); }
      }
    }
  }
  function rumble(dt) {
    if (!edges) findEdges();
    shakeT += dt;
    const w = shakeT, ax = (Math.sin(w * 15.1) + Math.sin(w * 23.7 + 1) * .8 + Math.sin(w * 6.3) * .6) * 4.2 * shake, az = (Math.sin(w * 13.3 + 2) + Math.sin(w * 26.9) * .8 + Math.sin(w * 5.1 + 1) * .6) * 4.2 * shake, jolt = shake * shake;
    for (const t of props) {
      if (!t.live || t.does.spin) continue;
      if (t.fixed) {  // signs lose a screw, extinguishers their hook, lockers spring open, a pane cracks
        if (shake > .5 && rnd() < dt * jolt * (t.does.glass ? .02 : t.perched ? .16 : t.type === 'sign' || t.type === 'lockerdoor' || t.type === 'tool' || t.type === 'clock' ? .09 : 0)) {
          if (t.does.glass) shatter(t, t.p, _c.set(0, -1, 0), 1.5); else tear(t, _d.set(ax, 0, az));
        }
        continue;
      }
      const asleep = !t.body.isDynamic() || t.body.isSleeping();
      if (asleep) { if (awake > 130 || rnd() > dt * shake * (t.hangs ? 5 : t.edge ? 2.2 : .7) * t.gain) continue; dynamic(t); }
      const m = t.mass * dt, g = t.joint ? .55 : t.gain;
      _a.set(ax * g * m, t.joint ? 0 : Math.max(0, Math.sin(w * 31 + t.index * 1.7)) * 9 * shake * g * m, az * g * m);
      if (t.edge && shake > .3 && t.p.distanceToSquared(t.home.p) < 1) _a.addScaledVector(t.edge, m * 5 * shake * t.gain);
      _b.copy(t.p); if (!t.joint) _b.y += t.size.y * .3;
      t.body.applyImpulseAtPoint(_a, _b, true); t.slowAt = time;
    }
  }
  function wake() { for (const t of things) if (t.live && !t.fixed && !t.fan && !t.does.spin && !t.hand) dynamic(t); }

  // ---------------------------------------------------------------- chunks knocked out of walls, floors and robots: a fixed pool, the oldest goes first
  const CHUNKS = 96, TINT = {brick: 0xa4523a, concrete: 0x97938c, plaster: 0xd2cabb, asphalt: 0x46464b, metal: 0x767c84, paint: 0x66707c, wood: 0x93693c, dirt: 0xa58656, fabric: 0x8f7a55};
  const BLAST_WAYS = [[0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].map(a => V(...a));
  const chunks = [], tint = new THREE.Color(), _at = V(), _n = V(); let chunkAt = 0;
  const rock = new THREE.DodecahedronGeometry(1, 0);  // cut uneven, the shading painted on its faces
  {
    const a = rock.attributes.position, shade = new Float32Array(a.count * 3);
    for (let i = 0; i < a.count; i++) { const k = 1 + Math.sin(a.getX(i) * 12.9 + a.getY(i) * 78.2 + a.getZ(i) * 37.7) * .35; a.setXYZ(i, a.getX(i) * k, a.getY(i) * k * .7, a.getZ(i) * k); }
    rock.computeVertexNormals(); const n = rock.attributes.normal;
    for (let i = 0; i < a.count; i++) shade.fill(.3 + .6 * Math.max(0, n.getY(i) * .8 + n.getX(i) * .35 + .2), i * 3, i * 3 + 3);
    rock.setAttribute('color', new THREE.BufferAttribute(shade, 3));
  }
  const chunkMesh = new THREE.InstancedMesh(rock, new THREE.MeshBasicMaterial({vertexColors: true}), CHUNKS);
  chunkMesh.frustumCulled = false;
  for (let i = 0; i < CHUNKS; i++) { chunkMesh.setMatrixAt(i, GONE); chunkMesh.setColorAt(i, tint); }
  stage.add(chunkMesh);
  for (let i = 0; i < CHUNKS; i++) {  // all made while loading: the first blast must not stall a frame
    const s = .06 + rnd() * rnd() * .1, body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setEnabled(false));  // no CCD: in a pile it cost 130 ms a step
    world.createCollider(RAPIER.ColliderDesc.cuboid(s, s * .7, s).setDensity(1800).setFriction(.8).setRestitution(.2).setCollisionGroups(groups(SMALL, WORLD | PROP | UNIT | CATCH)), body);
    chunks.push({body, s, live: false});
  }
  function debris(p, n, surface = 'concrete', count = 3, speed = 2.5) {
    if (dead || !ok3(p) || !ok3(n)) return;
    for (let k = 0; k < count; k++) {
      const i = chunkAt = (chunkAt + 1) % CHUNKS, c = chunks[i];
      c.live = true; c.body.setEnabled(true);
      c.body.setTranslation({x: p.x + n.x * (c.s + .03) + (rnd() - .5) * .12, y: p.y + n.y * (c.s + .03) + rnd() * .08, z: p.z + n.z * (c.s + .03) + (rnd() - .5) * .12}, true);
      c.body.setLinvel({x: (n.x + (rnd() - .5) * 1.4) * speed * (.4 + rnd()), y: (n.y + rnd() * .9) * speed * (.4 + rnd()), z: (n.z + (rnd() - .5) * 1.4) * speed * (.4 + rnd())}, true);
      c.body.setAngvel({x: (rnd() - .5) * 18, y: (rnd() - .5) * 18, z: (rnd() - .5) * 18}, true);
      chunkMesh.setColorAt(i, tint.setHex(TINT[surface] ?? TINT.concrete).multiplyScalar(.8 + rnd() * .4));
    }
    chunkMesh.instanceColor.needsUpdate = true;
  }
  function blastDebris(at, r, force) {  // what a blast tears out of the room around it, and throws of what already lies there
    for (const c of chunks) {
      if (!c?.live) continue;
      const t = c.body.translation(), d = _n.set(t.x - at.x, t.y - at.y + .3, t.z - at.z).length();
      if (d < r * 1.3 && d > .01) c.body.setLinvel(_n.multiplyScalar(Math.min(6, force * .5) * (1 - d / (r * 1.3)) / d), true);
    }
    for (const way of BLAST_WAYS) {
      const h = ray(at, way, Math.min(r * .7, 3), {props: false});
      if (h) { _at.copy(h.p); _n.copy(h.n); debris(_at, _n, h.surface, Math.min(9, Math.ceil(r * 1.7)), 1.8 + Math.min(force, 14) * .25); }
    }
  }
  function stepDebris() {
    let moved = false;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i]; if (!c?.live || c.body.isSleeping()) continue;
      const t = c.body.translation(), q = c.body.rotation(); moved = true;
      if (t.y < -8) { c.live = false; c.body.setEnabled(false); chunkMesh.setMatrixAt(i, GONE); say('fx', 'rubbleShadow', i, 0, -50, 0, .01, 0); continue; }
      const floor = ctx.groundY?.(t.x, t.z) ?? 0;
      say('fx', 'rubbleShadow', i, t.x, floor, t.z, c.s * 2.4, Math.max(0, 1 - (t.y - floor - c.s) / .5));
      chunkMesh.setMatrixAt(i, _m.compose(_a.set(t.x, t.y, t.z), _q.set(q.x, q.y, q.z, q.w), _b.setScalar(c.s)));
    }
    if (moved) chunkMesh.instanceMatrix.needsUpdate = true;
  }
  function clearDebris() {
    for (let i = 0; i < chunks.length; i++) if (chunks[i]) { chunks[i].live = false; chunks[i].body.setEnabled(false); chunkMesh.setMatrixAt(i, GONE); say('fx', 'rubbleShadow', i, 0, -50, 0, .01, 0); }
    chunkMesh.instanceMatrix.needsUpdate = true;
  }

  function reset() {  // everything stands where it stood when the game was loaded
    if (dead) return;
    clearDebris();
    restore(); for (const t of props) { unhook(t); t.body.setEnabled(false); } rawStep(); events.clear();  // one step lets Rapier forget old contacts, which would wake the things again
    restore(); rawStep(); events.clear(); put = bad = msMax = 0; refresh();  // the second one makes them visible to rays again
  }
  function restore() {
    release('left'); release('right');
    for (const t of [...loose]) { if (t.life) t.object.visible = false; remove(t); }
    for (const [name] of [...movers]) kinematic(name, null, 0);
    busy.clear(); frozen.clear(); breaks.length = 0; shake = shakeT = 0; edges = false;
    for (const t of props) {
      stopNoise(t); unhook(t);
      if (t.fanWas) { t.does = {...t.does, spin: true}; }
      Object.assign(t, {live: true, hurt: false, broken: false, touched: false, dark: false, cracked: false, spilled: false, steamed: false, freed: false, door: false, bend: 0, soft: 0, dying: false, fanWas: false, hub: null, free: 0, born: 0, thudAt: 0, hp: t.hp0, fixed: t.anchored && !t.hangs, team: null, angle: 0, turn: 5.2});
      t.p.copy(t.home.p); t.q.copy(t.home.q); t.v.set(0, 0, 0);
      const b = t.body, type = t.does.spin ? RAPIER.RigidBodyType.KinematicPositionBased : t.fixed ? RAPIER.RigidBodyType.Fixed : RAPIER.RigidBodyType.Dynamic;
      if (!b.isEnabled()) b.setEnabled(true); if (b.bodyType() !== type) b.setBodyType(type, false);
      b.setTranslation(t.p, false); b.setRotation(t.q, false); b.setGravityScale(1, false);
      if (t.hangs) hookTo(t, t.hangs); else mask(t, t.groups);
      t.split = false; if (t.parts) for (const x of t.parts) { x.on = true; x.hp = x.hp0; x.s.live = false; }
      sight(t);
      if (type === RAPIER.RigidBodyType.Dynamic) { b.setLinvel(t.v, false); b.setAngvel(t.v, false); b.sleep(); }
      show(t); t.moved = true;
      for (const s of t.pieces) {
        s.live = false; s.fan = null; s.hand = null; s.free = 0; s.thudAt = 0; s.v.set(0, 0, 0);
        if (!s.body.isDynamic()) s.body.setBodyType(RAPIER.RigidBodyType.Dynamic, false);
        s.body.setLinvel(s.v, false); s.body.setAngvel(s.v, false); s.body.setGravityScale(1, false);
        s.body.setEnabled(false); mask(s, 0); show(s);
      }
    }
  }
  reset();

  function dispose() {  // the material and the model files belong to world.js; what others gave to body() is theirs
    if (dead) return;
    release('left'); release('right');
    for (const t of props) stopNoise(t);
    for (const t of [...loose]) { if (t.life) t.object.visible = false; remove(t); }
    dead = true;
    stage.removeFromParent();
    rock.dispose(); chunkMesh.material.dispose(); chunkMesh.dispose();
    for (const b of batches.values()) b.mesh.dispose();
    if (wireMesh) { wireMesh.geometry.dispose(); wireMesh.material.dispose(); wireMesh.dispose(); }
    for (const l of [things, props, spinners, seenAwake, wires]) l.length = 0;
    for (const m of [byCollider, byBody, byId, byName, partOf, movers, batches, busy, frozen]) m.clear();
    room.tri = null; events.free(); world.free();
  }

  // the top of the highest heavy thing that stands on this spot, or null: the player walks into those, never through them
  const solid = new THREE.Box3(), solidM = new THREE.Matrix4();
  function blockTop(x, z, floor, pad) {
    let top = null;
    for (const t of things) {
      if (!t.live || t.hand || t.hangs || t.whole || t.mass < 6 || Math.abs(t.p.x - x) > 6 || Math.abs(t.p.z - z) > 6) continue;
      solid.copy(t.box).applyMatrix4(solidM.compose(t.p, t.q, ONE));
      if (/^(tree|streetlamp|trafficlight|sunshade|floodlight|flag)$/.test(t.type)) { solid.min.x = t.p.x - .2; solid.max.x = t.p.x + .2; solid.min.z = t.p.z - .2; solid.max.z = t.p.z + .2; solid.min.y = Math.min(solid.min.y, floor); }  // only the trunk or pole, not the air under the crown
      if (x > solid.min.x - pad && x < solid.max.x + pad && z > solid.min.z - pad && z < solid.max.z + pad && solid.max.y > floor + .25 && solid.min.y < floor + 1.5) top = top === null ? solid.max.y : Math.max(top, solid.max.y);
    }
    return top;
  }

  return {blockTop, dispose, push, quake, wake, world, ray, hit, explode, debris, body, remove, grab, release, kinematic, nearProp, reset, step, props, get: id => byId.get(id), held, stage, lost,
    state: () => dead ? {dead} : ({props: props.length, things: things.length, awake, frozen: frozen.size, loose: loose.size, movers: movers.size, busy: busy.size, broken: props.filter(t => t.broken).length, touched: props.filter(t => t.touched).length,
      pieces: things.filter(t => t.whole && t.live).length, putAway: put, nan: bad, ms: +ms.toFixed(3), msMax: +msMax.toFixed(2), bodies: world.bodies.len(), colliders: world.colliders.len(), joints: world.impulseJoints.len(), tris: room.tri.length, touchTris: room.touch})};
}
