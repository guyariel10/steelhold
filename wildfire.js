// Mission 20. Fire jumps between the burn spots with the wind; hydrants and water tanks that are shot throw their water at what burns near them.
import * as THREE from 'three';
import {createKit, V, UP, TAU, R, rr, clamp, mix, ok, instanced, quad, merged, box, tube, ALPHA, PRE, PUT, PREPUT} from './eventkit.js';

const RATE = .06, SITES = 16, CARDS = 3, EMBERS = 130, JETS = 8, STAINS = SITES * 2 + 14;
const SMOKE = [.17, .155, .15], STEAM = [1.25, 1.25, 1.27], SPRAY = [1.3, 1.38, 1.42], FIRE_LIGHT = [1, .42, .12];

const FLAME = [/* glsl */`attribute vec4 iA, iB, iC; varying vec2 vQ; varying vec3 vC; varying float vD;   // iA: foot, height. iB: heat, seed, width, lean. iC: way out of the wall, back or front
  void main() { vec3 w = iA.xyz, to = cameraPosition - w; vD = length(to); to = normalize(vec3(to.x, 0., to.z)); vec3 rt = vec3(to.z, 0., -to.x); vQ = vec2(position.x * 2., position.y + .5); vC = iB.xyz; float y = vQ.y, k = iB.x * smoothstep(.8, 2.5, vD);
    vec3 p = w + rt * position.x * iB.z * (1. + .25 * y) + vec3(0., y * iA.w * (.4 + .6 * iB.x), 0.) + vec3(iC.x, 0., iC.y) * (.25 + .5 * sin(min(y * 2.2, 1.57))) + vec3(iB.w, 0., iB.w * 1.6) * y * y + to * iC.z; gl_Position = k < .02 ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(p, 1.); }`,
/* glsl */`varying vec2 vQ; varying vec3 vC; varying float vD;
  void main() { float y = vQ.y, s = vC.y, t = uT; vec2 p = vec2(vQ.x * vC.z * .5, y * mix(1.6, 2.6, vC.x));   // metres, so that big fires have more tongues, not bigger ones
    vec4 A = texture2D(uNoise, p * vec2(.10, .055) + vec2(s, s * 3. - t * .16)); vec4 B = texture2D(uNoise, p * vec2(.24, .1) + (A.gb - .5) * .16 + vec2(s * 5., -t * .36)); vec4 C = texture2D(uNoise, p * vec2(.62, .24) + (B.gb - .5) * .16 + vec2(s * 7., -t * .7));
    float n = A.r * .4 + B.r * .38 + C.r * .22, x = abs(vQ.x + (A.g - .5) * y * 1.3 + (B.g - .5) * y * .5);
    float body = (1. - x * mix(1.05, 1.5, y)) * 1.15 - y * mix(1.35, 1.05, vC.x) + (n - .5) * 2.9 * (.3 + y * .9) + .1; body *= smoothstep(1., .72, abs(vQ.x)) * smoothstep(1., .8, y);
    float f = smoothstep(.0, .22, body) * smoothstep(0., .1, y + (B.r - .5) * .12); if (f < .012) discard;
    float h = clamp(body * .95 - y * .22 + (C.r - .5) * .5, 0., 1.);   // heat inside: deep red at the rims, orange, a pale yellow heart
    vec3 c = mix(vec3(.5, .035, .004), vec3(1., .2, .015), smoothstep(.02, .28, h)); c = mix(c, vec3(1.1, .5, .07), smoothstep(.3, .75, h)); c = mix(c, vec3(1.15, .85, .4), smoothstep(.7, 1.1, h));
    float cover = mix(.2, .6, h), a = f * vC.x * smoothstep(0., .25, vC.x) * mix(1., .72, y); c = mix(c, uFogC, uFog.z * .5 * smoothstep(uFog.x, uFog.y, vD)); ${PREPUT} }`];

const STAIN = [/* glsl */`attribute vec4 iA, iB, iC; varying vec2 vQ; varying vec4 vC; varying vec3 vP; varying float vK;   // iA: place, size. iB: normal, kind (0 wall, 1 ground, 2 wet ground). iC: glow, soot, seed
  void main() { vec3 n = iB.xyz, u = normalize(abs(n.y) > .7 ? vec3(1., 0., 0.) : cross(vec3(0., 1., 0.), n)), v = cross(n, u); vQ = position.xy * 2.; vC = iC; vK = iB.w; vP = iA.xyz + n * .05 + (u * vQ.x + v * vQ.y * (iB.w < .5 ? 1.35 : 1.)) * iA.w + (iB.w < .5 ? v * iA.w * .55 : vec3(0.)); gl_Position = iC.x + iC.y < .01 ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(vP, 1.); }`,
/* glsl */`varying vec2 vQ; varying vec4 vC; varying vec3 vP; varying float vK;
  void main() { float r = length(vQ); vec4 A = texture2D(uNoise, vQ * .13 + vC.z), B = texture2D(uNoise, vQ * .5 + vC.z * 3.); float n = A.r * .6 + B.r * .4; vec3 c; float a, cover; if (r > 1.) discard;
    if (vK > 1.5) { float w = smoothstep(1., .55, r + (n - .5) * 1.1) * vC.x; if (w < .01) discard; vec3 E = normalize(cameraPosition - vP); float f = .06 + .9 * pow(1. - max(E.y, 0.), 4.); c = skyAt(reflect(-E, vec3(0., 1., 0.))) * f * .4; a = w; cover = .5; ${PREPUT} return; }
    float flick = .82 + .3 * ns(vec2(uT * .9 + vC.z, vC.z)) + .12 * sin(uT * 13. + vC.z * 40.), glow = min(.8, pow(1. - r, 1.5) * vC.x * 2.4) * flick * (.8 + .4 * B.r);
    float soot = vK < .5 ? smoothstep(1., .35, length(vec2(vQ.x * (1.7 + .5 * vQ.y), vQ.y * 1.25)) + (n - .5) * 1.0) * vC.y : 0.;
    if (glow + soot < .008) discard;
    gl_FragColor = vec4(linearToOutputTexel(vec4(.8, .22, .035, 1.)).rgb * glow * mix(1., .75, soot), soot * .9); }`];

const EMBER = [/* glsl */`attribute vec4 iA, iB; varying vec2 vQ; varying float vK;   // iA: fire, heat. iB: random
  void main() { float life = 2.2 + 2.6 * iB.x, k = fract(uT / life + iB.y), t = k * life; vec3 w = iA.xyz + vec3((iB.z - .5) * 3., .4, (iB.w - .5) * 3.) + vec3(.35 * t + sin(t * 2.7 + iB.x * 20.) * .45, t * (1.9 + 1.5 * iB.z) - t * t * .12, .9 * t + sin(t * 2.1 + iB.y * 30.) * .4);
    float d = distance(cameraPosition, w), size = max(.018 + .02 * iB.w, d * .0011) * (1. - k * .6); vec3 to = normalize(cameraPosition - w), rt = normalize(cross(vec3(0., 1., 0.), to)), up = cross(to, rt); vQ = position.xy * 2.; vK = step(iB.x * .8, iA.w) * smoothstep(1., .55, k) * smoothstep(0., .05, k) * (.6 + .4 * sin(uT * 17. + iB.y * 50.)) * smoothstep(.4, 1.2, d);
    gl_Position = vK < .02 ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(w + (rt * vQ.x + up * vQ.y * 1.7) * size, 1.); }`,
/* glsl */`varying vec2 vQ; varying float vK; void main() { float r = dot(vQ, vQ), a = smoothstep(1., .1, r) * vK, cover = 0.; if (a < .01) discard; vec3 c = mix(vec3(1.2, .32, .04), vec3(1.4, .9, .4), smoothstep(.5, 0., r)); ${PREPUT} }`];

const JET = [/* glsl */`attribute vec4 iA, iB; varying vec2 vQ; varying float vK, vL, vD; varying vec3 vN;   // a rope of water: iA: from, strength. iB: to, height of the arc
  void main() { float u = position.y + .5, up = min(1., u); vec3 p = mix(iA.xyz, iB.xyz, u), q = mix(iA.xyz, iB.xyz, u + .02); p.y += iB.w * 4. * u * (1. - u); q.y += iB.w * 4. * (u + .02) * (.98 - u); vec3 al = normalize(q - p), to = normalize(cameraPosition - p), sd = normalize(cross(al, to)); vN = to; vD = distance(cameraPosition, p); vL = distance(iA.xyz, iB.xyz); vQ = vec2(position.x * 2., u); vK = iA.w;
    gl_Position = iA.w < .02 ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(p + sd * position.x * mix(.2, 1.7, pow(u, 1.3)), 1.); }`,
/* glsl */`varying vec2 vQ; varying float vK, vL, vD; varying vec3 vN; void main() { float u = vQ.y, l = u * vL; vec2 q = vec2(vQ.x * mix(.05, .16, u), l * .035 - uT * .55); vec4 A = texture2D(uNoise, q), B = texture2D(uNoise, q * vec2(3.1, 2.3) + A.gb * .08); float n = A.r * .5 + B.r * .5, body = (1. - abs(vQ.x) * (.9 + .25 * u)) * 1.35 + (n - .55) * mix(.9, 3., u); float a = smoothstep(.0, mix(.35, .9, u), body) * vK * mix(.95, .5, u) * smoothstep(0., .02, u) * smoothstep(1.05, .85, u); if (a < .01) discard;
    vec3 N = normalize(vN + vec3((A.g - .5) * 1.6, (B.g - .5) * 1.6 + .5, 0.)); float cover = 1.; vec3 c = air(vec3(1.1, 1.18, 1.22) * sunlit(N) * (.6 + .6 * n), vD); ${PREPUT} }`];

const TIN = [/* glsl */`attribute vec4 iA, iB; attribute vec3 color; attribute float part; varying vec3 vN, vC, vP, vO; varying float vW;   // iB.x: which of the two it is (part 1 hydrant, 2 tank), iB.y: wet
  void main() { vO = position; vP = position + iA.xyz; vN = normal; vC = color; vW = iB.y; gl_Position = abs(part - iB.x) > .5 ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(vP, 1.); }`,
/* glsl */`varying vec3 vN, vC, vP, vO; varying float vW; void main() { vec3 N = normalize(vN), E = normalize(cameraPosition - vP); float n = ns(vO.xy * .5 + vO.z * .4), n2 = ns(vO.yx * 1.7 + vO.z), rust = smoothstep(.6, .82, n * .6 + n2 * .4) * .7, a = 1.; vec3 alb = mix(vC * (.7 + .45 * n2), vec3(.17, .08, .04), rust); float f = .04 + .96 * pow(1. - max(dot(N, E), 0.), 5.); vec3 c = air(alb * sunlit(N) * 1.5 + skyAt(reflect(-E, N)) * f * (.5 + vW) * (1. - rust), distance(cameraPosition, vP)); ${PUT} }`];

const RED = [.5, .035, .025], BRASS = [.5, .42, .2], STEEL = [.2, .22, .23], DARK = [.05, .055, .06], TIN_C = [.32, .39, .42];
function tinShape() {  // hydrant and water tank in one mesh; each instance shows one of them
  const h = [[tube(.19, .21, .07, 0, .035, 0), ...RED], [tube(.12, .13, .55, 0, .33, 0), ...RED], [tube(.155, .155, .05, 0, .6, 0), ...RED], [new THREE.SphereGeometry(.13, 12, 6).scale(1, .8, 1).translate(0, .64, 0), ...RED], [tube(.035, .045, .07, 0, .77, 0, '', 6), ...BRASS], [tube(.06, .06, .4, 0, .45, 0, 'z', 10), ...RED], [tube(.075, .075, .05, .2, .45, 0, 'z', 10), ...BRASS], [tube(.075, .075, .05, -.2, .45, 0, 'z', 10), ...BRASS], [tube(.08, .08, .18, 0, .43, .12, 'x', 10), ...BRASS]].map(p => [...p, 1]);
  const t = [[tube(1.05, 1.05, 2, 0, 2.6, 0, '', 20), ...TIN_C], [tube(.12, 1.12, .5, 0, 3.85, 0, '', 20), ...STEEL], ...[1.75, 2.6, 3.45].map(y => [tube(1.08, 1.08, .06, 0, y, 0, '', 20), ...DARK]), [tube(.08, .08, 1.7, 0, .8, 0, '', 8), .1, .2, .4], ...[[-.7, -.7], [.7, -.7], [-.7, .7], [.7, .7]].map(([x, z]) => [box(.1, 1.7, .1, x, .85, z), ...DARK]), [box(1.5, .07, .07, 0, .8, .7), ...DARK], [box(.07, .07, 1.5, .7, .8, 0), ...DARK]].map(p => [...p, 2]);
  return merged([...h, ...t]);
}

export function createWildfire(ctx) {
  const kit = createKit(ctx, 'wildfire', 130), {L, gy, family, upload, say, fx, loop, moveLoop, endLoop, level, score, grade, puff, target, spots} = kit;
  const flames = family('flames', quad(), FLAME, {max: SITES * CARDS, vecs: 3, order: 13, side: THREE.DoubleSide, ...PRE}), stains = family('stains', quad(), STAIN, {max: STAINS, vecs: 3, order: 2, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, ...PRE});
  const embers = family('embers', quad(), EMBER, {max: EMBERS, vecs: 2, order: 15, ...PRE}), jets = family('jets', instanced(new THREE.PlaneGeometry(1, 1, 1, 18)), JET, {max: JETS, vecs: 2, order: 12, side: THREE.DoubleSide, ...PRE}), tins = family('tins', instanced(tinShape()), TIN, {max: 14, vecs: 2});
  const wind = V(.3, 0, 1).normalize(), _a = V(), _b = V(), _n = V(), T = {glow: 0, hint: 0, embers: 0};
  const made = []; for (let i = 0; i < 6; i++) for (const s of [-1, 1]) made.push([s * 13.9, .9 + (i * 2 + (s > 0 ? 1 : 0)) % 3 * 3, -17 - i * 12.6 + 1.4 * s]);  // windows along the boulevard
  const facing = s => Math.abs(s.p.x) + (s.p.z > -12 ? 1000 : 0);  // the walls of the boulevard first: that is what the player sees
  const sites = spots('burn', [], made).sort((a, b) => facing(a) - facing(b)).slice(0, SITES).map(s => ({p: s.p, n: Array.isArray(s.n) && s.n.length === 3 ? V(...s.n).setY(0).normalize() : Math.abs(s.p.x) > 6 ? V(-Math.sign(s.p.x), 0, 0) : V(0, 0, 1), wall: V(), r: clamp(+(s.r ?? s.size) || 2.4, .8, 4), heat: 0, fuel: 1, seed: R() * 9, hot: false, burnt: false, safe: 0, smoke: 0, soot: 0}));
  const pools = [...spots('hydrants', ['hydrant'], [[-7.5, 0, -20], [7.5, 0, -34], [-7.5, 0, -48], [7.5, 0, -62], [-7.5, 0, -76]]).map(s => ({...s, tank: false})), ...spots('tanks', ['watertank'], [[9.5, 0, -24], [-9.5, 0, -57]]).map(s => ({...s, tank: true}))].slice(0, 14).map(s => ({p: s.p, tank: s.tank, mine: s.mine, t: 0, cool: 0, wet: 0, reach: s.tank ? 19 : 23, aim: V(), to: null, flow: 0, spray: 0, sound: null, target: null}));
  let run = null, x = {}, walls = false;
  function findWalls() {  // where the soot goes: the face of the building behind the flames
    walls = true; for (const s of sites) { s.wall.copy(s.p); let h = null; try { h = ctx.phys?.ray?.(_a.copy(s.p).addScaledVector(s.n, 2), _b.copy(s.n).negate(), 4); } catch {} if (h && h.kind === 'world' && ok(h.p) && ok(h.n) && Math.abs(h.n.y) < .5) s.wall.copy(h.p); }
  }
  const light = (s, heat) => { s.hot = true; s.heat = Math.max(s.heat, heat); };
  function doused(s) { s.hot = false; s.heat = 0; s.safe = 11; x.saved++; score(80); say('steam', s.p); for (let i = 0; i < 6; i++) puff(s.p.x + rr(-1, 1), s.p.y + rr(0, 2), s.p.z + rr(-1, 1), rr(-.4, .4) + s.n.x * .6, rr(1, 2.4), rr(0, .7), rr(1, 1.7), rr(2.6, 4), STEAM, .55, 1.9, -.2); }
  function open(w) { w.t = w.tank ? 3.4 : 7; w.cool = 11; say('metal', w.p, true); if (!w.tank) { w.sound = say('steam', w.p); return; } say('boom', w.p, .6); for (let i = 0; i < 20; i++) { const a = R() * TAU, v = rr(3, 9); puff(w.target.p.x, w.target.p.y + rr(-1, 1), w.target.p.z, Math.cos(a) * v, rr(1, 6), Math.sin(a) * v, rr(.9, 1.8), rr(1.2, 2), SPRAY, .75, 1.7, 9, .3, 1); } }
  const hush = w => { try { w.sound?.stop?.(); } catch {} w.sound = null; };

  function stepWater(dt) {
    const D = jets.data, Q = tins.data; let n = 0, m = 0;
    for (const w of pools) {
      if (w.t > 0) {
        w.t -= dt; w.wet = Math.min(1, w.wet + dt * .5); let best = null, bd = w.reach;
        for (const s of sites) if (s.hot) { const d = s.p.distanceTo(w.p); if (w.tank && d < w.reach) s.heat -= dt * .5; if (d < bd) { bd = d; best = s; } }
        if (best && !w.tank) best.heat -= dt * .3; if (best !== w.to) { w.to = best; w.flow = 0; }
        if (w.t <= 0) hush(w);
      } else if (!w.target.on && !w.tank && (w.cool -= dt) <= 0) { w.target.on = true; w.target.hp = w.target.full; }  // the pressure is back: it can be shot again
      else if (w.t <= 0) w.wet = Math.max(0, w.wet - dt * .01);
      w.flow = w.t > 0 ? Math.min(1, w.flow + dt * 2.5) : Math.max(0, w.flow - dt * 2);
      if (!w.tank && w.flow > .02 && n < JETS) {
        _a.set(w.p.x, w.p.y + (w.mine ? .72 : .35), w.p.z); if (w.to) _b.copy(w.to.p).addScaledVector(w.to.n, .4).setY(w.to.p.y + .7); else _b.set(w.p.x - Math.sign(w.p.x || 1) * 3.6, w.p.y + .1, w.p.z + 2.4); const far = _a.distanceTo(_b); if (!w.aim.lengthSq()) w.aim.copy(_b); w.aim.lerp(_b, 1 - Math.exp(-3 * dt));
        const o = n++ * 8; D[o] = _a.x; D[o + 1] = _a.y; D[o + 2] = _a.z; D[o + 3] = w.flow; D[o + 4] = w.aim.x; D[o + 5] = w.aim.y; D[o + 6] = w.aim.z; D[o + 7] = w.to ? 1.2 + far * .17 : 1.7;
        if ((w.spray -= dt) <= 0) { w.spray = .09; puff(w.aim.x + rr(-.6, .6), w.aim.y + rr(-.3, .5), w.aim.z + rr(-.6, .6), rr(-1.5, 1.5), rr(.5, 2.5), rr(-1.5, 1.5), .5, .8, SPRAY, .6, 1.6, 6, .3, 1); if (w.to && R() < .4) puff(w.aim.x, w.aim.y + .5, w.aim.z, rr(-.5, .5), rr(1.6, 3), rr(.2, 1), rr(.8, 1.2), 2.2, STEAM, .5, 2, -.3); }
      }
      if (w.mine) { const o = m++ * 8; Q[o] = w.p.x; Q[o + 1] = w.p.y; Q[o + 2] = w.p.z; Q[o + 3] = 0; Q[o + 4] = w.tank ? 2 : 1; Q[o + 5] = w.wet; Q[o + 6] = Q[o + 7] = 0; }
    }
    upload(jets, n); upload(tins, m);
  }

  function draw() {
    const D = flames.data, Q = stains.data, t = run.S.t; let n = 0, m = 0;
    for (const s of sites) {
      if (s.heat > .01) for (let i = 0; i < CARDS; i++) {  // one broad fire and two that lick out beside it
        const o = n++ * 12, a = s.seed + i * 1.9, k = clamp(s.heat * 1.25 - i * .14, 0, 1), side = i ? (i === 1 ? -.5 : .5) * s.r : 0;
        D[o] = s.p.x + s.n.z * side; D[o + 1] = s.p.y - .4 + (i ? .12 * i : 0); D[o + 2] = s.p.z - s.n.x * side; D[o + 3] = s.r * (i ? 1.45 : 2.2) * (.93 + .07 * Math.sin(t * 5 + a)); D[o + 4] = k; D[o + 5] = a; D[o + 6] = s.r * (i ? .95 : 1.5); D[o + 7] = .3 + .12 * Math.sin(t * 1.3 + a); D[o + 8] = s.n.x; D[o + 9] = s.n.z; D[o + 10] = i * .22; D[o + 11] = 0;
      }
      if (s.heat > .01 || s.soot > .01) { let o = m++ * 12; Q[o] = s.wall.x; Q[o + 1] = s.wall.y; Q[o + 2] = s.wall.z; Q[o + 3] = s.r * 2.3; Q[o + 4] = s.n.x; Q[o + 5] = 0; Q[o + 6] = s.n.z; Q[o + 7] = 0; Q[o + 8] = s.heat * .85; Q[o + 9] = s.soot; Q[o + 10] = s.seed; Q[o + 11] = 0;
        if (s.heat > .05) { o = m++ * 12; const px = s.wall.x + s.n.x * 2.6, pz = s.wall.z + s.n.z * 2.6, g = gy(px, pz), high = clamp((s.p.y - g) / 9, 0, .8); Q[o] = px; Q[o + 1] = g; Q[o + 2] = pz; Q[o + 3] = s.r * 2.5; Q[o + 4] = 0; Q[o + 5] = 1; Q[o + 6] = 0; Q[o + 7] = 1; Q[o + 8] = s.heat * .6 * (1 - high); Q[o + 9] = 0; Q[o + 10] = s.seed + 3; Q[o + 11] = 0; } }
    }
    for (const w of pools) if (w.wet > .02) { const o = m++ * 12; Q[o] = w.p.x; Q[o + 1] = w.p.y + .01; Q[o + 2] = w.p.z; Q[o + 3] = (w.tank ? 5 : 3.2) * (.3 + .7 * w.wet); Q[o + 4] = 0; Q[o + 5] = 1; Q[o + 6] = 0; Q[o + 7] = 2; Q[o + 8] = Math.min(1, w.wet * 2); Q[o + 9] = 0; Q[o + 10] = w.p.z; Q[o + 11] = 0; }
    upload(flames, n); upload(stains, m);
  }

  const def = {
    name: 'wildfire', len: [5, 6, 8, Infinity, 12], lost: 'יותר מדי בניינים נשרפו', texts: ['ריח של עשן…', 'אש! היא מתפשטת עם הרוח', 'האש מתלקחת. ירו בברזי הכיבוי', undefined, 'האש כבתה', ''],
    say: () => `מוקדי אש: ${x.burning || 0}. נשרפו: ${x.burnt || 0}. ירו בברזי הכיבוי ובמכלי המים`,
    start() {
      if (!walls) findWalls(); x = {burning: 0, burnt: 0, lit: false, more: false, end: false, calm: 0, saved: 0}; run.goal.of = sites.length; T.glow = T.hint = T.embers = 0;
      for (const s of sites) { s.heat = s.safe = s.soot = s.smoke = 0; s.fuel = 1; s.hot = s.burnt = false; }
      for (const w of pools) { w.t = w.cool = w.wet = w.flow = w.spray = 0; w.to = null; w.aim.set(0, 0, 0); w.target = target(V(w.p.x, w.p.y + (w.mine ? w.tank ? 2.6 : .4 : 0), w.p.z), w.tank ? 1.35 : .5, w.tank ? 4 : 1, (t, dead) => { if (dead) open(w); }); }
      x.first = sites.reduce((a, s) => s.p.z < a.p.z ? s : a, sites[0]); for (let i = 0; i < EMBERS; i++) { const o = i * 8; for (let k = 4; k < 8; k++) embers.data[o + k] = R(); embers.data[o + 3] = 0; }
    },
    step(dt) {
      const S = run.S, first = x.first; for (const k in T) T[k] -= dt;
      if (S.i === 0 && T.hint <= 0) { T.hint = .3; puff(first.p.x + first.n.x, first.p.y + 1, first.p.z, rr(-.3, .5), rr(1, 1.8), rr(0, .5), .8, 3.5, SMOKE, .35, 2.4, -.05, .2); level('wind', .2); }
      if (S.i === 1 && !x.lit) { x.lit = true; light(first, .3); grade({exposure: .9, tint: [1.08, .97, .88], fog: .28, near: 18, far: 210, fogColor: [.3, .2, .14]}, .2); say('siren', 1); loop('fire', first.p); }
      if (S.i === 2 && !x.more) { x.more = true; let a = null, b = null; const half = first.p.z * .5; for (const s of sites) if (s !== first) { if (!a || s.p.distanceTo(first.p) < a.p.distanceTo(first.p)) a = s; if (!b || Math.abs(s.p.z - half) < Math.abs(b.p.z - half)) b = s; } if (a) light(a, .2); if (b) light(b, .3); }  // the neighbour, and a second fire half way up the street
      let burning = 0, burnt = 0, big = null; stepWater(dt);
      for (const s of sites) {
        if (s.hot) {
          s.heat = Math.min(1, s.heat + dt * .055 * (.4 + s.heat)); s.fuel -= dt * s.heat * .0115; s.soot = Math.min(1, s.soot + dt * s.heat * .05);
          if (s.heat <= 0) doused(s); else if (s.fuel <= 0) { s.hot = false; s.burnt = true; s.heat = 0; say('collapse', s.p); for (let i = 0; i < 6; i++) puff(s.p.x + s.n.x + rr(-1, 1), s.p.y + rr(-1, 1), s.p.z + rr(-1, 1), s.n.x * 1.5, rr(-1, .6), rr(-.5, .8), 1.2, 3, SMOKE, .7, 2, .3); }
          else { burning++; if (!big || s.heat > big.heat) big = s; if (S.i === 3 && s.heat > .55) for (const o of sites) if (!o.hot && !o.burnt && o.safe <= 0) { const d = _n.copy(o.p).sub(s.p).length(); if (d < 19 && R() < dt * RATE * s.heat * (1 - d / 19) * (1.2 + _n.divideScalar(d || 1).dot(wind))) light(o, .08); } }
        }
        if (s.safe > 0) s.safe -= dt; if (s.burnt) burnt++;
        const smoke = s.burnt ? .25 : s.heat; if (smoke > .12 && (s.smoke -= dt) <= 0) { s.smoke = .75 / smoke; puff(s.p.x + s.n.x * .9 + rr(-.5, .5), s.p.y + s.r * (s.burnt ? .4 : 1.35), s.p.z + rr(-.7, .7), rr(.2, .9) + s.n.x * .4, rr(1.8, 3), rr(.7, 1.7), s.r * .55, rr(4, 6), SMOKE, .72 * Math.min(1, .3 + smoke), 2.7, -.12, .12); }
      }
      x.burning = burning; x.burnt = burnt; run.goal.done = run.goal.of - burning - burnt; draw();
      if (T.embers <= 0) { T.embers = .5; let any = false; for (let i = 0; i < EMBERS; i++) { const s = sites[i % sites.length], o = i * 8, D = embers.data; D[o] = s.p.x + s.n.x; D[o + 1] = s.p.y; D[o + 2] = s.p.z; D[o + 3] = s.heat; if (s.heat > .1) any = true; } upload(embers, any ? EMBERS : 0); }
      if (big) { moveLoop('fire', big.p); if (T.glow <= 0) { T.glow = .1; let m = 0; for (const s of sites) if (s.heat > .2 && m < 3) { m++; fx('light', _a.copy(s.wall).addScaledVector(s.n, 1.8).setY(s.p.y + .8), FIRE_LIGHT, 26 * s.heat * s.r, 13, .14, .3); } } }
      level('wind', .25 + .1 * Math.sin(S.t)); if (S.i === 3 && !run.out.failed) { if (burnt > sites.length * .7) run.out.failed = true; else if (!burning) { if (S.pt > 80 && x.saved >= Math.min(4, sites.length) || S.pt > 100 && x.saved) run.next(); else if ((x.calm += dt) > 4) { let n = 3; for (let i = Math.floor(R() * sites.length), k = 0; k < sites.length && n; k++, i = (i + 1) % sites.length) if (!sites[i].burnt) { n--; light(sites[i], .15); } x.calm = 0; } } }  // embers find other windows until the player has fought for it
      if (S.i === 4 && !x.end) { x.end = true; endLoop('fire'); grade({exposure: 1, fog: .12, near: 20, far: 240, fogColor: [.3, .24, .2]}, .15); }
    },
    stop() { for (const w of pools) hush(w); }
  };
  run = kit.run(def); Object.assign(run.api.test, {sites, pools}); return run.api;
}
