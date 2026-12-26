// beasts.js — what belongs to no army: the KAIJU (a 16 m walking fortress, the enemy's and later your own), the robot roaches
// out of a meteor, the drops they leave and the boost the drops give. It wraps air.js and speaks its language, so army.js drives both.
import * as THREE from 'three';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), UP = V(0, 1, 0);
export const KAIJU_PRICE = 600, VIAL_FULL = 6, BOOST_SECONDS = 20;
const DEF = {
  kaiju: {hp: 420, score: 8000, scrap: 700, r: 3, pool: 2, gap: 6},
  roach: {hp: 1, score: 60, scrap: 4, r: .22, pool: 16, gap: .35, cap: 9},
};
// hit balls: [node, x, y, z, radius, zone], in the node's own space
const HITS = {
  kaiju: [['head', 0, .2, 1.4, 1.3, 'head'], ['core', 0, 0, 0, 1.1, 'core'], ['torso', 0, 2.3, .2, 2.6, 'body'], ['hips', 0, 0, 0, 2.2, 'body'],
    ['thigh_L', 0, -1.15, 1, 1.2, 'limb'], ['thigh_R', 0, -1.15, 1, 1.2, 'limb'], ['shin_L', 0, -1.35, -1.4, 1, 'limb'], ['shin_R', 0, -1.35, -1.4, 1, 'limb'],
    ['arm_L', 0, -1, 0, .9, 'limb'], ['arm_R', 0, -1, 0, .9, 'limb'], ['tail1', 0, -.4, -.9, 1.3, 'body'], ['tail3', 0, -.5, -.9, .9, 'body']],
  roach: [['roach', 0, .09, 0, .4, 'body']],
};

export function createBeasts(ctx, air, host = {}) {
  const {scene, G, head} = ctx, L = ctx.L || {}, rnd = ctx.rnd || Math.random, range = (a, b) => a + (b - a) * rnd();
  const fx = (fn, ...a) => ctx.fx?.[fn]?.(...a), say = (fn, ...a) => ctx.sound?.[fn]?.(...a);
  const ground = (x, z) => { const y = ctx.groundY?.(x, z); return Number.isFinite(y) ? y : 0; };
  const open = (x, z) => { const g = L.walk; if (!g) return true; const i = Math.floor((x - g.x0) / g.cell), j = Math.floor((z - g.z0) / g.cell); return i >= 0 && j >= 0 && i < g.w && j < g.h && g.free[j * g.w + i] === '1'; };
  const grp = new THREE.Group(), units = [], mine = [], own = [];
  const keep = o => (own.push(o), o);
  scene.add(grp);
  const _a = V(), _b = V(), _c = V(), _d = V();
  let time = 0, frame = 0, dead = false, shaking = 0;
  const quake = (k, seconds) => { ctx.phys?.quake?.(k); shaking = seconds; };  // the physics shakes until told to stop

  // ---------------------------------------------------------------- the pool
  function make(type) {
    let src; try { src = ctx.assets(type); } catch { return false; }
    const root = src.clone(true), nodes = {}, rest = {}, mats = new Map(), U = {uTeam: {value: 0}, uFloor: {value: -99}, uDead: {value: 0}};
    // lit like the robots of the armies (the same program: fill light, rim, blue livery for yours)
    const paint = m => { const c = keep(m.clone()); c.envMapIntensity = 1.7; if (type === 'roach' && /glow/.test(c.name)) c.emissiveIntensity *= 4; host.dress?.(c, U); return c; };  // a roach is found by its glowing sac and eyes
    root.traverse(o => { nodes[o.name] = o; rest[o.name] = o.quaternion.clone(); if (o.isMesh) { if (!mats.has(o.material)) mats.set(o.material, paint(o.material)); o.material = mats.get(o.material); o.frustumCulled = type === 'roach'; } });
    const big = type === 'roach' ? 2 : 1.25; root.scale.setScalar(big);  // life-size roaches cannot be seen across a yard; the kaiju is 20 m
    nodes[type] = root; root.rotation.order = 'YXZ'; root.visible = false; grp.add(root);
    const def = DEF[type];
    units.push({air: true, beast: true, U, type, team: 'enemy', alive: false, dying: 0, hp: 0, maxHp: def.hp, def, root, nodes, rest, vel: V(), rise: 0, entering: false, eyes: 0, aimH: type === 'kaiju' ? 11 : .15, kneel: 0, prone: 0, crumple: 0,
      balls: HITS[type].filter(h => nodes[h[0]] || h[0] === type).map(([n, x, y, z, r, zone]) => ({node: nodes[n] || root, off: V(x, y, z), r: type === 'kaiju' ? r * big : r, zone, c: V()}))});
    return true;
  }
  if (L.stage !== 'warehouse') for (const [type, d] of Object.entries(DEF)) for (let i = 0; i < d.pool; i++) if (!make(type)) break;
  const have = [...new Set(units.map(u => u.type))];
  const all = [...air.units, ...units];
  const turn = (u, name, axis, angle) => { const n = u.nodes[name]; if (n) n.quaternion.copy(u.rest[name]).multiply(_q.setFromAxisAngle(axis, angle)); };
  const _q = new THREE.Quaternion(), X = V(1, 0, 0), Z = V(0, 0, 1);
  const centres = u => { u.root.updateWorldMatrix(true, true); for (const b of u.balls) b.c.copy(b.off).applyMatrix4(b.node.matrixWorld); };

  // ---------------------------------------------------------------- the meteor: the roaches' ride
  const meteor = {state: 'none', t: 0, at: V(), from: V()};
  const rockGeo = keep(new THREE.IcosahedronGeometry(1, 3));
  { const p = rockGeo.attributes.position, v = V(); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const k = 1 + .22 * Math.sin(v.x * 7 + v.y * 3) * Math.sin(v.y * 5 - v.z * 6) + .1 * Math.sin(v.z * 17 + v.x * 13); v.multiplyScalar(k); p.setXYZ(i, v.x, v.y, v.z); } rockGeo.computeVertexNormals(); }
  const cracks = document.createElement('canvas'); cracks.width = cracks.height = 256;
  { const g = cracks.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 256, 256); g.strokeStyle = '#ff7a20'; g.lineCap = 'round';
    for (let i = 0; i < 46; i++) { let x = rnd() * 256, y = rnd() * 256; g.lineWidth = 1 + rnd() * 2.5; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 5; k++) { x += range(-22, 22); y += range(-22, 22); g.lineTo(x, y); } g.stroke(); } }
  const crackTex = keep(new THREE.CanvasTexture(cracks)); crackTex.colorSpace = THREE.SRGBColorSpace; crackTex.wrapS = crackTex.wrapT = THREE.RepeatWrapping;
  const rockMat = keep(new THREE.MeshStandardMaterial({color: 0x3a2f28, roughness: .95, metalness: .1, emissive: 0xffffff, emissiveMap: crackTex, emissiveIntensity: 2.6, flatShading: true}));
  const rock = new THREE.Mesh(rockGeo, rockMat); rock.visible = false; grp.add(rock);
  const shards = Array.from({length: 14}, () => { const m = new THREE.Mesh(rockGeo, rockMat); m.visible = false; grp.add(m); return m; });
  function callMeteor() {
    let x = 0, z = -22;
    for (let i = 0; i < 40; i++) { const a = range(-.6, .6), r = range(16, 26); x = head.x + Math.sin(a) * r; z = head.z - Math.cos(a) * r; if (open(x, z) && open(x + 2, z) && open(x - 2, z)) break; }
    meteor.at.set(x, ground(x, z), z); meteor.from.set(x - 30, meteor.at.y + 85, z - 45); meteor.state = 'fall'; meteor.t = 0;
    rock.visible = true; rock.scale.setScalar(3.6); say('siren', 1, meteor.at); say('whoosh', meteor.at);
  }
  function stepMeteor(dt) {
    meteor.t += dt;
    if (meteor.state === 'fall') {
      const k = Math.min(1, meteor.t / 4.2);
      rock.position.lerpVectors(meteor.from, meteor.at, k * k); rock.rotation.x += dt * 3; rock.rotation.z += dt * 2;
      if (frame % 3 === 0) { fx('fire', rock.position, 1.2, 5); fx('smoke', rock.position, 4, 3, .5); }
      if (k < 1) return;
      meteor.state = 'down'; meteor.t = 0; rock.position.copy(meteor.at); rock.position.y -= .7; rockMat.emissiveIntensity = 1.6;
      _a.copy(meteor.at); _a.y += .6;
      ctx.explode?.({p: _a, r: 9, dmg: 6, force: 26, team: 'enemy', size: 3}); fx('scorch', meteor.at, UP, 9); fx('groundDust', meteor.at, 6); fx('plume', _a, 30, 1.2);
      say('siren', 0); say('quake', 1); quake(1, .8); ctx.pulse?.('left', 1, 500); ctx.pulse?.('right', 1, 500);
      for (const [i, m] of shards.entries()) { const a = i / shards.length * 6.283 + range(-.2, .2), r = range(2.4, 4.6); m.visible = true; m.position.set(meteor.at.x + Math.cos(a) * r, meteor.at.y + .05, meteor.at.z + Math.sin(a) * r); m.scale.set(range(.25, .6), range(.15, .7), range(.25, .6)); m.rotation.set(rnd() * 6, rnd() * 6, rnd() * 6); }
    } else if (meteor.state === 'down') rockMat.emissiveIntensity = 1.4 + Math.sin(time * 3) * .5;
  }

  // ---------------------------------------------------------------- birth and death
  function spawn(type, team = 'enemy') {
    if (!DEF[type]) return air.spawn(type, team);
    if (type === 'roach' && (meteor.state !== 'down' || meteor.t < 1.2)) { if (meteor.state === 'none') callMeteor(); return null; }
    const u = units.find(q => q.type === type && !q.alive && !q.dying); if (!u) return null;
    Object.assign(u, {team, alive: true, hp: u.def.hp, t: 0, cool: range(3, 5), state: type === 'kaiju' ? 'drop' : 'run', phase: rnd() * 6, stepN: 0, flash: 0, bite: range(0, 1)});
    u.root.visible = true; u.root.rotation.set(0, 0, 0); u.vel.set(0, 0, 0); u.wreck = false; u.aim = u.seek = null;
    u.U.uTeam.value = team === 'ally' ? 1 : 0; u.U.uDead.value = 0;
    if (type === 'roach') { u.root.position.set(meteor.at.x + range(-1.5, 1.5), meteor.at.y, meteor.at.z + range(-1.5, 1.5)); say('servo', u.root.position); return u; }
    // the heavy one comes out of the sky: in front of the player when it is theirs, off to the side when it is yours
    let x = 0, z = -34;
    for (let i = 0; i < 60; i++) { const a = team === 'ally' ? range(.6, 1.2) * (rnd() < .5 ? -1 : 1) : range(-.35, .35), r = team === 'ally' ? range(16, 22) : range(32, 44); x = head.x + Math.sin(a) * r; z = head.z - Math.cos(a) * r; if (open(x, z)) break; }
    u.home = ground(x, z); u.root.position.set(x, u.home + 60, z); u.root.rotation.y = Math.atan2(head.x - x, head.z - z) + (team === 'ally' ? Math.PI : 0);
    say('siren', 1, u.root.position); say('bossRoar', u.root.position);
    return u;
  }
  function kill(u, by = 'player') {
    if (!u.alive) return; u.alive = false; u.hp = 0;
    if (u.team === 'enemy') { host.killed?.(u, by); if (u.type === 'kaiju') { ctx.settings.kaiju = true; try { ctx.save?.(); } catch { /* private mode */ } } }
    if (u.type === 'roach') {
      _a.copy(u.root.position); _a.y += .1; u.root.visible = false;
      fx('sparks', _a, UP, UP, 14); fx('debrisDust', _a, .25); say('metal', _a); if (u.team === 'enemy' && rnd() < .75) drop(_a);
    } else { u.dying = 1; u.t = 0; fx('hideBeam', beamId(u)); fx('hideBeam', 'c' + beamId(u)); say('leviathanDeath', u.root.position); say('siren', 0); }
  }
  function hurt(u, dmg, p, dir, zone = 'body', team = 'player', bone = '') {
    if (!u?.beast) return air.hurt(u, dmg, p, dir, zone, team, bone);
    if (!u.alive || !(dmg > 0) || u.team === team || u.team === 'ally' && team === 'player') return false;
    const at = p || u.root.position, way = dir || UP;
    fx('sparks', at, _b.copy(way).negate(), way); say('metal', at, u.type === 'kaiju'); u.flash = .12;
    u.hp -= dmg * (u.type !== 'kaiju' ? 1 : zone === 'core' ? 3 : zone === 'head' ? 2 : .6);
    if (team === 'player' && G.state === 'play') ctx.addScore?.(zone === 'core' ? 30 : 10);
    if (u.hp <= 0) kill(u, team);
    return true;
  }
  const HIT = {t: 0, unit: null, zone: '', bone: '', p: V()};
  function ray(o, d, max = 60, ignoreTeam = '') {
    const other = air.ray(o, d, max, ignoreTeam);
    let bt = other ? other.t : max, found = null, ball = null;
    for (const u of units) {
      if (!u.alive || u.team === ignoreTeam) continue;
      const reach = u.type === 'kaiju' ? 20 : .6; _a.copy(u.root.position); _a.y += u.aimH; const along = _a.sub(o).dot(d);
      if (along < -reach || along - reach > bt || _a.lengthSq() - along * along > reach * reach) continue;
      for (const b of u.balls) {
        _a.subVectors(o, b.c); const k = _a.dot(d), h = k * k - _a.lengthSq() + b.r * b.r; if (h < 0) continue;
        // the core sits proud of the chest: it wins over the body ball behind it
        const t = -k - Math.sqrt(h) - (b.zone === 'core' ? 1.8 : 0); if (t > -2 && t < bt) { bt = Math.max(0, t); found = u; ball = b; }
      }
    }
    if (!found) return other;
    HIT.t = bt; HIT.unit = found; HIT.zone = ball.zone; HIT.p.copy(o).addScaledVector(d, bt); return HIT;
  }
  function explode(p, r = 3, dmg = 4, force = 9, team = 'player') {
    air.explode(p, r, dmg, force, team);
    for (const u of units) {
      if (!u.alive) continue;
      let best = r, zone = 'body'; for (const b of u.balls) { const d = Math.max(0, b.c.distanceTo(p) - b.r); if (d < best) { best = d; zone = b.zone; } }
      if (best < r && team !== u.team) hurt(u, dmg * Math.sqrt(1 - best / r), p, _c.copy(u.root.position).sub(p).normalize(), zone, team);
    }
  }

  // ---------------------------------------------------------------- the roach: skitters in, rears up, jumps
  function stepRoach(u, dt) {
    const p = u.root.position; u.t += dt; u.bite = Math.max(0, u.bite - dt);
    let tx = head.x, tz = head.z, prey = null;
    for (const o of host.units || []) if (o.alive && o.team !== u.team && o.root.position.distanceTo(p) < 3.5) { prey = o; tx = o.root.position.x; tz = o.root.position.z; break; }
    const dx = tx - p.x, dz = tz - p.z, dist = Math.hypot(dx, dz) || 1;
    if (u.state === 'run') {
      u.phase += dt * 30;
      let a = Math.atan2(dx, dz) + Math.sin(u.t * 3 + u.phase * .05) * .5;
      const speed = dist < 2 ? 1.4 : 2.6;
      for (const off of [0, .8, -.8, 1.7, -1.7]) { const nx = p.x + Math.sin(a + off) * .5, nz = p.z + Math.cos(a + off) * .5; if (open(nx, nz)) { a += off; break; } }
      u.root.rotation.y = a; p.x += Math.sin(a) * speed * dt; p.z += Math.cos(a) * speed * dt; p.y = ground(p.x, p.z);
      for (let i = 0; i < 6; i++) turn(u, 'leg_' + i, UP, Math.sin(u.phase + (i >> 1) * Math.PI) * .45);
      if (dist < 1.15 && !u.bite) { u.state = 'rear'; u.t = 0; say('beep', p, 3200); }
    } else if (u.state === 'rear') {
      u.root.rotation.x = -Math.min(1, u.t * 3) * .7;
      if (u.t > .7) { u.state = 'jump'; u.t = 0; u.from = p.clone(); }
    } else {
      const k = Math.min(1, u.t / .35);
      p.x = u.from.x + dx * k * .5; p.z = u.from.z + dz * k * .5; p.y = u.from.y + Math.sin(k * Math.PI) * 1.1;
      if (k < 1) return;
      if (dist < 1.4) { if (prey) host.hurtAlly?.(prey, 2, p); else ctx.hurtPlayer?.(1); say('metal', p); }
      u.state = 'run'; u.bite = 2.2; u.root.rotation.x = 0; p.y = ground(p.x, p.z);
      p.x -= dx / dist * .8; p.z -= dz / dist * .8;
    }
  }

  // ---------------------------------------------------------------- the kaiju: drops, walks, breathes, stomps
  const mouthAt = (u, out) => (u.nodes.mouth || u.nodes.head || u.root).getWorldPosition(out);
  const beamId = u => 'kaiju' + units.indexOf(u);
  function prey(u) {  // the nearest thing on the other side; the player too when it is the enemy's
    let best = null, bd = 1e9;
    for (const list of [host.units || [], mine]) for (const o of list) { if (!o.alive || o.team === u.team) continue; const d = o.root.position.distanceTo(u.root.position); if (d < bd) { bd = d; best = o; } }
    if (u.team === 'enemy' && (!best || head.distanceTo(u.root.position) < bd * 1.3 || rnd() < .45)) return {p: head.clone().setY(ground(head.x, head.z) + .2), player: true};
    return best ? {p: best.root.position.clone().setY(best.root.position.y + (best.aimH || .8)), unit: best} : null;
  }
  function stepKaiju(u, dt) {
    const p = u.root.position; u.t += dt; u.flash = Math.max(0, u.flash - dt);
    if (u.state === 'drop') {
      u.vel.y -= 22 * dt; p.y += u.vel.y * dt;
      if (p.y > u.home) return;
      p.y = u.home; u.vel.set(0, 0, 0); u.state = 'roar'; u.t = 0; say('siren', 0); say('quake', 1); say('bossRoar', p); quake(1, .8); fx('groundDust', p, 9);
      ctx.explode?.({p: _a.copy(p).setY(p.y + .5), r: 7, dmg: 5, force: 24, team: u.team === 'ally' ? 'ally' : 'enemy', size: 2.6});
      ctx.pulse?.('left', 1, 600); ctx.pulse?.('right', 1, 600);
      return;
    }
    const hunt = u.aim || (u.seek = !u.seek || frame % 60 === 0 ? prey(u) : u.seek);
    const to = hunt?.unit ? hunt.unit.root.position : hunt?.p;
    let walking = false;
    if (to && u.state === 'walk') {
      const dx = to.x - p.x, dz = to.z - p.z, dist = Math.hypot(dx, dz), want = Math.atan2(dx, dz);
      let turnBy = Math.atan2(Math.sin(want - u.root.rotation.y), Math.cos(want - u.root.rotation.y));
      u.root.rotation.y += THREE.MathUtils.clamp(turnBy, -dt * .7, dt * .7);
      const stop = u.team === 'ally' ? 7 : 19;
      if (dist > stop) {
        const nx = p.x + Math.sin(u.root.rotation.y) * 2.2 * dt, nz = p.z + Math.cos(u.root.rotation.y) * 2.2 * dt;
        // yours keeps clear of you
        if (open(nx, nz) && !(u.team === 'ally' && Math.hypot(nx - head.x, nz - head.z) < 9)) { p.x = nx; p.z = nz; walking = true; }
      }
    }
    p.y = ground(p.x, p.z);
    if (walking) u.phase += dt * 2.4;
    const s = Math.sin(u.phase), lift = walking ? 1 : .06;
    turn(u, 'thigh_L', X, s * .42 * lift); turn(u, 'thigh_R', X, -s * .42 * lift);
    turn(u, 'shin_L', X, Math.max(0, -Math.cos(u.phase)) * .55 * lift); turn(u, 'shin_R', X, Math.max(0, Math.cos(u.phase)) * .55 * lift);
    turn(u, 'foot_L', X, -s * .2 * lift); turn(u, 'foot_R', X, s * .2 * lift);
    turn(u, 'arm_L', X, -s * .25 * lift + Math.sin(time * 1.3) * .05); turn(u, 'arm_R', X, s * .25 * lift - Math.sin(time * 1.3) * .05);
    for (let i = 1; i <= 5; i++) turn(u, 'tail' + i, UP, Math.sin(time * 1.6 - i * .7) * .12);
    turn(u, 'torso', Z, s * .03 * lift + (u.flash > 0 ? .02 : 0));
    const n = Math.floor(u.phase / Math.PI);
    if (walking && n !== u.stepN) {  // a footfall: the ground answers, and whatever stands under it is flattened
      u.stepN = n; const near = Math.max(0, 1 - p.distanceTo(head) / 60);
      _a.set(n % 2 ? 2.2 : -2.2, .3, 1).applyQuaternion(u.root.quaternion).add(p);
      say('bossStep', _a); fx('groundDust', _a, 3.5); quake(.25 + near * .3, .25);
      ctx.pulse?.('left', near * .7, 90); ctx.pulse?.('right', near * .7, 90);
      ctx.phys?.explode?.(_a, 4, 12, 3, u.team); host.stomp?.(_a, 3.2, 6, u.team);
    }
    // the breath: the mouth glows and the aim is shown long enough to walk out of it
    u.cool -= dt;
    if (u.state === 'roar') { turn(u, 'head', X, -.5 * Math.sin(Math.min(1, u.t / 2) * Math.PI)); turn(u, 'jaw', X, .7 * Math.sin(Math.min(1, u.t / 2) * Math.PI)); if (u.t > 2) { u.state = 'walk'; u.t = 0; } return; }
    if (u.state === 'walk') {
      turn(u, 'head', X, 0); turn(u, 'jaw', X, 0);
      if (u.cool <= 0 && to && p.distanceTo(to) < 70) { u.aim = prey(u); if (u.aim) { u.aim = {p: u.aim.p.clone()}; u.state = 'charge'; u.t = 0; say('charge', mouthAt(u, _b), 2); say('bossRoar', p); } }
    } else if (u.state === 'charge') {
      turn(u, 'jaw', X, Math.min(1, u.t) * .6);
      mouthAt(u, _b); if (frame % 4 === 0) fx('sparks', _b, UP, UP, 4);
      fx('beam', beamId(u), _b, u.aim.p, u.team === 'ally' ? 0x3090ff : 0xff5010, .02);
      if (u.t > 2) { u.state = 'fire'; u.t = 0; u.burst = 0; say('tankGun', _b); }
    } else if (u.state === 'fire') {
      mouthAt(u, _b); _c.copy(u.aim.p); _c.x += Math.sin(u.t * 9) * 1.2; _c.z += u.t * 1.5 - 1.2;
      _d.subVectors(_c, _b); const len = _d.length(), wall = ctx.phys?.ray?.(_b, _d.divideScalar(len || 1), len, {props: false}); if (wall) _c.copy(_b).addScaledVector(_d, wall.t);
      fx('beam', beamId(u), _b, _c, u.team === 'ally' ? 0x80c0ff : 0xffb040, .28); fx('beam', 'c' + beamId(u), _b, _c, 0xfff6e0, .09); fx('light', _c, u.team === 'ally' ? 0x3090ff : 0xff6010, 18, 9, .1);
      if (u.t > u.burst * .4 && !(u.team === 'ally' && _c.distanceTo(head) < 6)) { u.burst++; ctx.explode?.({p: _c, r: 3.2, dmg: 3, force: 14, team: u.team === 'ally' ? 'ally' : 'enemy', size: 1.3}); fx('fire', _c, 3, .8); }
      if (u.t > 1.3) { fx('hideBeam', beamId(u)); fx('hideBeam', 'c' + beamId(u)); u.state = 'walk'; u.aim = null; u.cool = range(5, 8); turn(u, 'jaw', X, 0); }
    }
  }
  function falling(u, dt) {  // it goes down over its own feet, burning, and stays
    u.t += dt; const k = Math.min(1, u.t / 3.2);
    u.U.uDead.value = k;
    u.root.rotation.x = k * k * 1.42; u.root.position.y = ground(u.root.position.x, u.root.position.z) + k * k * 1.6;
    if (u.t < 3.4 && frame % 14 === 0) { const b = u.balls[Math.floor(rnd() * u.balls.length)]; fx('explosion', b.c, .8 + rnd()); say('boom', b.c, 1); }
    if (u.t > 3.2 && u.dying === 1) { u.dying = 2; _a.set(0, 0, 9).applyAxisAngle(UP, u.root.rotation.y).add(u.root.position); fx('groundDust', _a, 9); say('quake', 1); quake(1, 1); fx('plume', _a, 40, 1.4); }
    if (u.t > 3.4) { u.dying = 0; u.wreck = true; }
  }

  // ---------------------------------------------------------------- the drops and the boost
  const liquid = keep(new THREE.MeshBasicMaterial({color: 0x5dff6a, toneMapped: false}));
  const glassMat = keep(new THREE.MeshStandardMaterial({color: 0xbfe8ff, transparent: true, opacity: .28, roughness: .05, metalness: .4, depthWrite: false}));
  const dropGeo = keep(new THREE.SphereGeometry(.035, 10, 8));
  const drops = Array.from({length: 10}, () => { const m = new THREE.Mesh(dropGeo, liquid); m.visible = false; grp.add(m); return {m, t: 0, v: V()}; });
  function drop(p) { const d = drops.find(q => !q.m.visible); if (!d) { fill(); return; } d.m.visible = true; d.m.position.copy(p); d.t = 0; d.v.set(range(-.6, .6), range(1.6, 2.6), range(-.6, .6)); }
  // the vial on the free hand: glass, the liquid inside, a metal cap and a needle
  const vial = new THREE.Group(), body = new THREE.Mesh(keep(new THREE.CylinderGeometry(.022, .022, .11, 14)), glassMat), level = new THREE.Mesh(keep(new THREE.CylinderGeometry(.017, .017, .1, 12)), liquid);
  const metal = keep(new THREE.MeshStandardMaterial({color: 0x9aa4ad, roughness: .35, metalness: .9}));
  const cap = new THREE.Mesh(keep(new THREE.CylinderGeometry(.026, .026, .018, 14)), metal), needle = new THREE.Mesh(keep(new THREE.CylinderGeometry(.002, .004, .06, 8)), metal);
  cap.position.y = .062; needle.position.y = -.085; vial.add(body, level, cap, needle); vial.visible = false; grp.add(vial);
  // what to do with a full one, said on the vial itself
  const tc = document.createElement('canvas'); tc.width = 256; tc.height = 64; const tg = tc.getContext('2d'); tg.fillStyle = '#062b10'; tg.fillRect(0, 0, 256, 64); tg.fillStyle = '#8dff9a'; tg.font = '800 40px "Segoe UI", Arial'; tg.textAlign = 'center'; tg.direction = 'rtl'; tg.fillText('קרבו לנשק', 128, 46);
  const tip = new THREE.Mesh(keep(new THREE.PlaneGeometry(.12, .03)), keep(new THREE.MeshBasicMaterial({map: keep(new THREE.CanvasTexture(tc)), toneMapped: false, side: THREE.DoubleSide}))); tip.material.map.colorSpace = THREE.SRGBColorSpace; tip.visible = false; grp.add(tip);
  let drops_ = 0, boost = 0, hinted = false;
  function fill() { if (drops_ < VIAL_FULL) { drops_++; say('pickup', head); if (drops_ === VIAL_FULL) { say('order'); ctx.pulse?.('left', .6, 200); ctx.pulse?.('right', .6, 200); } } }
  function inject() {
    if (drops_ < VIAL_FULL || boost > 0) return false;
    drops_ = 0; boost = BOOST_SECONDS; say('charge', head, .6); say('powerUp'); ctx.pulse?.('left', 1, 300); ctx.pulse?.('right', 1, 300);
    return true;
  }
  const _hand = V(), _gun = V();
  const handPos = (side, out) => { const h = ctx.hands?.[side]; return h?.source && h.grip ? h.grip.getWorldPosition(out) : null; };
  function stepDrops(dt) {
    const gun = ctx.settings?.hand || 'right', free = gun === 'right' ? 'left' : 'right';
    const hasHand = handPos(free, _hand), hasGun = handPos(gun, _gun);
    for (const d of drops) {
      if (!d.m.visible) continue; d.t += dt;
      if (d.t < .9) { d.v.y -= 9.8 * dt; d.m.position.addScaledVector(d.v, dt); const y = ground(d.m.position.x, d.m.position.z) + .04; if (d.m.position.y < y) { d.m.position.y = y; d.v.multiplyScalar(.4); d.v.y = Math.abs(d.v.y); } continue; }
      const to = hasHand ? _hand : _a.copy(head).setY(head.y - .4);  // then it streams to the free hand
      _b.subVectors(to, d.m.position); const len = _b.length();
      if (len < .15) { d.m.visible = false; fill(); continue; }
      d.m.position.addScaledVector(_b, Math.min(1, (3 + (d.t - .9) * 14) * dt / len));
    }
    vial.visible = !!hasHand && drops_ > 0;
    if (vial.visible) {
      ctx.hands[free].grip.getWorldQuaternion(vial.quaternion); vial.position.copy(_hand); vial.position.y += .1;
      const k = drops_ / VIAL_FULL; level.scale.y = k; level.position.y = -.05 + k * .05;
      vial.scale.setScalar(drops_ === VIAL_FULL ? 1 + Math.sin(time * 9) * .12 : 1);
      if (drops_ === VIAL_FULL && hasGun && _hand.distanceTo(_gun) < .2) inject();  // bring the vial to the gun: the needle goes into the magazine
    }
    tip.visible = vial.visible && drops_ === VIAL_FULL;
    if (tip.visible) { tip.position.copy(vial.position); tip.position.y += .1; tip.lookAt(head); }
    if (boost > 0) { boost -= dt; if (hasGun && frame % 5 === 0) fx('light', _gun, 0x40ff60, 1, .8, .12); if (boost <= 0) say('powerDown'); }
    G.boost = boost; G.vial = drops_;
  }

  // ---------------------------------------------------------------- your own kaiju: a sign above the console
  const sc = document.createElement('canvas'); sc.width = 512; sc.height = 192;
  const sg = sc.getContext('2d'), stex = keep(new THREE.CanvasTexture(sc)); stex.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(keep(new THREE.PlaneGeometry(.4, .15)), keep(new THREE.MeshBasicMaterial({map: stex, toneMapped: false, transparent: true, side: THREE.DoubleSide})));
  sign.visible = false; grp.add(sign);
  let built = false, drawn = '', touched = false, placed = false;
  const canBuild = () => ctx.settings?.kaiju && !built && have.includes('kaiju') && !units.some(u => u.type === 'kaiju' && u.team === 'ally' && u.alive) && ['count', 'play', 'break'].includes(G.state);
  function build() {
    if (!canBuild()) return false;
    if ((G.scrap || 0) < KAIJU_PRICE) { say('noScrap'); return false; }
    if (!spawn('kaiju', 'ally')) return false;
    built = true; ctx.addScrap?.(-KAIJU_PRICE); say('build', head); return true;
  }
  function stepSign() {
    sign.visible = !!canBuild();
    if (!sign.visible) return;
    if (!placed) { let c; try { c = ctx.scene.getObjectByName('console') || ctx.assets('console'); } catch { /* no console */ } const at = L.console?.p || L.console; if (Array.isArray(at)) sign.position.set(at[0], at[1] + 1.55, at[2]); else if (c) { c.getWorldPosition(sign.position); sign.position.y += .75; } else return; placed = true; }
    sign.lookAt(head.x, sign.position.y, head.z);
    const ok = (G.scrap || 0) >= KAIJU_PRICE, key = ok + ':' + G.scrap;
    if (key !== drawn) {
      drawn = key; sg.clearRect(0, 0, 512, 192); sg.fillStyle = ok ? '#0e3a6e' : '#1a1f27'; sg.fillRect(0, 0, 512, 192); sg.strokeStyle = ok ? '#6fc8ff' : '#55606c'; sg.lineWidth = 10; sg.strokeRect(5, 5, 502, 182);
      sg.direction = 'rtl'; sg.textAlign = 'center'; sg.fillStyle = '#fff'; sg.font = '800 62px "Segoe UI", Arial'; sg.fillText('בניית גודזילה', 256, 78);
      sg.fillStyle = ok ? '#ffd9a0' : '#ff7a5c'; sg.font = '700 46px "Segoe UI", Arial'; sg.fillText(ok ? 'געו כאן · 600 חלקים' : `חלקים: ${G.scrap || 0} מתוך ${KAIJU_PRICE}`, 256, 148); stex.needsUpdate = true;
    }
    let now = false; for (const side of ['left', 'right']) if (handPos(side, _a) && _a.distanceTo(sign.position) < .14) now = true;
    if (now && !touched) build(); touched = now;
  }
  const onKey = e => { if (ctx.renderer?.xr?.isPresenting) return; if (e.code === 'KeyG') build(); if (e.code === 'KeyF') inject(); };
  addEventListener('keydown', onKey);

  // ---------------------------------------------------------------- every frame, and the ends
  function step(dt) {
    air.step(dt); if (dead || !(dt > 0)) return; dt = Math.min(dt, .05); time += dt; frame++;
    if (meteor.state !== 'none') stepMeteor(dt);
    if (shaking > 0 && (shaking -= dt) <= 0) ctx.phys?.quake?.(0);
    mine.length = 0;
    for (const u of units) {
      if (u.alive) { (u.type === 'kaiju' ? stepKaiju : stepRoach)(u, dt); mine.push(u); centres(u); if (u.type === 'kaiju') { u.vel.set(0, u.state === 'drop' ? u.vel.y : 0, 0); _a.copy(u.root.position); _a.y = ground(_a.x, _a.z) + .03; fx('shadow', 38 + units.indexOf(u), _a, 9); } }
      else if (u.dying) { falling(u, dt); centres(u); }
    }
    stepDrops(dt); stepSign();
  }
  function clear() {
    for (const [i, u] of units.entries()) { fx('hideBeam', 'kaiju' + i); fx('hideBeam', 'ckaiju' + i); if (u.type === 'kaiju') fx('shadow', 38 + i, u.root.position, 0); u.alive = false; u.dying = 0; u.root.visible = false; u.wreck = false; u.aim = u.seek = null; }
    meteor.state = 'none'; rock.visible = false; rockMat.emissiveIntensity = 2.6; for (const m of shards) m.visible = false; for (const d of drops) d.m.visible = false;
    shaking = 0; ctx.phys?.quake?.(0); mine.length = 0; vial.visible = tip.visible = sign.visible = false; drops_ = 0; boost = 0; built = false; drawn = ''; G.boost = 0; G.vial = 0;
  }
  const list = [];
  return {
    types: [...air.types, ...have], caps: {roach: DEF.roach.cap, kaiju: 1}, gaps: {roach: DEF.roach.gap, kaiju: DEF.kaiju.gap},
    units: all, beasts: mine, spawn, step, ray, hurt, explode,
    push(p, r, vec, dt) { air.push(p, r, vec, dt); },
    targets() { const t = air.targets(); for (const u of mine) if (u.team === 'enemy' && u.type === 'kaiju') { u.lock ||= V(); t.push({unit: u, p: u.balls[1].c, r: 1.2}); } return t; },
    airstrike: p => air.airstrike(p),
    count: team => air.count(team) + units.filter(u => u.team === team && (u.alive || u.dying)).length,
    reset() { air.reset(); clear(); },
    endAll(won) { air.endAll(won); for (const u of units) if (u.alive && u.team === 'enemy') kill(u, 'world'); say('siren', 0); },
    dispose() { if (dead) return; clear(); dead = true; removeEventListener('keydown', onKey); air.dispose(); for (const o of own) o.dispose(); grp.removeFromParent(); },
    state: () => ({...air.state(), beasts: units.filter(u => u.alive || u.dying).map(u => ({type: u.type, team: u.team, hp: Math.round(u.hp), state: u.state, p: u.root.position.toArray().map(v => +v.toFixed(1))})), meteor: meteor.state, vial: drops_, boost: +boost.toFixed(1)}),
    test: Object.assign(air.test, {beasts: {units, meteor, build, inject, fill, kill, spawn}}),
  };
}
