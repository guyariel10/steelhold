// Mission 19. The birds leave, the sea draws back, 90 seconds to shoot the locks of the flood gates, then the wall of water: closed gates break it, open ones let it up the boulevard.
// The water is one mesh; where it may go is a small picture (r: height of the ground, g: how much of the water gets there past the gates) that the shader and waterAt() both read.
import * as THREE from 'three';
import {createKit, V, v4, R, rr, clamp, mix, smooth, toward, ok, instanced, merged, box, tube, ALPHA, PUT} from './eventkit.js';

const GW = 64, GH = 160, FLOTSAM = 56, BIRDS = 42, SLOPE = .014, GATE_H = 4.1;
const SPRAY = [1.35, 1.42, 1.46], FROTH = [1.2, 1.18, 1.12], DUST = [.72, .66, .58];

const WATER = [/* glsl */`
  uniform vec4 uW, uX, uSea; uniform vec3 uFlow; uniform sampler2D uGround; uniform vec4 uGR; varying vec3 vP; varying float vD, vS, vF, vM, vUp;
  // uW: front z, crest, level behind, level ahead. uX: length behind, width of the face, curl, wobble of the front. uSea: edge z, bed at the edge, half width, far z. uFlow: way gone, mud, wet
  void main() { float v = position.y, x = position.x * (uSea.z + 340. * pow(abs(position.x), 5.)), c0 = clamp(uW.x, -420., uGR.y + uGR.w), last = uGR.y + uGR.w, z;
    if (v < 0.) z = c0 + (c0 - uSea.w) * -pow(-v, 2.6);
    else if (c0 < uSea.x) z = v < .56 ? mix(c0, uSea.x, pow(v / .56, 1.5)) : mix(uSea.x, last, (v - .56) / .44);  // one row lies exactly on the edge of the quay
    else z = mix(c0, last, pow(v, 1.7));
    float land = step(uSea.x + .01, z); vec2 gr = texture2D(uGround, (vec2(x, z) - uGR.xy) / uGR.zw).rg; float g = land > .5 ? gr.r : uSea.y - (uSea.x - z) * ${SLOPE}, m = land > .5 ? gr.g : 1.; vM = m;
    float s = z - uW.x + (1. - m) * 6. - (ns(vec2(x * .012, uT * .015)) - .5) * uX.w - (ns(vec2(x * .05, .4 - uT * .04)) - .5) * uX.w * .4;
    float rise = uW.y - uW.z, top = uW.y + max(rise, .0) * ((ns(vec2(x * .003 + uT * .006, .2)) - .5) * mix(.14, .4, uFlow.y) + (ns(vec2(x * .02, uT * .05)) - .5) * mix(.05, .3, uFlow.y) + (ns(vec2(x * .15 + uT * .1, uT * .22)) - .5) * mix(.03, .22, uFlow.y));
    float e = exp(-s * s / (uX.y * uX.y)), L = s > 0. ? mix(uW.w, top, e) : uW.z + (top - uW.z) * exp(s / uX.x);
    float churn = uFlow.y * exp(-abs(s + 3.) / 14.);
    L += (ns(vec2(x * .06, z * .06 - uT * .2)) - .5) * churn * 1.5 + (ns(vec2(x * .16 + uT * .1, z * .16 - uT * .35)) - .5) * churn * .8;
    L += (ns(vec2(x, z) * .013 + uT * .012) - .5) * 1.1 * smoothstep(0., 60., uSea.x - z);
    if (land > .5) L = g + (L - g) * pow(m, .6) - (1. - smoothstep(0., .04, m)) * .5;
    vD = L - g; vS = s; vF = e; vUp = s > 0. ? clamp((L - uW.w) / max(uW.y - uW.w, .01), 0., 1.) : exp(s / 5.);
    vP = vec3(x, max(L, g + .035), z + vUp * vUp * uX.z * m); gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.); }`,
/* glsl */`
  uniform vec4 uW, uX, uSea; uniform vec3 uFlow; varying vec3 vP; varying float vD, vS, vF, vM, vUp;
  float web(vec2 p, float fine) { vec4 a = texture2D(uNoise, p), b = texture2D(uNoise, p * 2.7 + a.gb * .1); return (1. - abs(a.r * 2. - 1.)) * .42 + (1. - abs(b.g * 2. - 1.)) * .33 + fine; }  // torn threads of foam
  void main() { vec3 E = cameraPosition - vP; float d = length(E); E /= d; vec2 p = vP.xz; vec3 c; float a = 1., land = step(uSea.x, vP.z), fine = 1. / (1. + d * .02);
    if (land > .5 && abs(vP.x) > uSea.z) discard;
    if (vD < 0.) {
      if (land < .5) {  // the bare sea floor: wet sand with ripples and pools left behind
        vec4 A = texture2D(uNoise, p * vec2(.011, .021)), B = texture2D(uNoise, p * vec2(.05, .22) + A.gb * .25); float pool = smoothstep(.5, .56, A.r * .75 + B.r * .25), film = smoothstep(-1.4, 0., vD);
        vec3 N = normalize(vec3((B.g - .5) * .5 * (1. - pool), 1., (B.b - .5) * 1.1 * (1. - pool) * fine)); float f = mix(.1, .16, pool) + .84 * pow(1. - max(dot(N, E), 0.), 5.);
        c = mix(mix(vec3(.24, .19, .13), vec3(.1, .13, .07), smoothstep(.55, .75, A.g)) * (.5 + .8 * B.r), vec3(.04, .045, .045), max(pool * .85, film * .5)) * sunlit(N) * 1.2 + skyAt(reflect(-E, N)) * f * mix(.3, .85, max(pool, film)); }
      else {  // the street after the water: a wet film, mud in the low places
        if (uFlow.z * vM < .02 || vS > 0.) discard; vec4 A = texture2D(uNoise, p * .06), B = texture2D(uNoise, p * vec2(.5, .22) + A.gb * .2); float pool = smoothstep(.46, .56, A.r * .7 + B.r * .3), mud = smoothstep(.42, .7, B.g * .5 + A.g * .5) * (1. - pool);
        vec3 N = normalize(vec3((B.g - .5) * .35 * (1. - pool), 1., (B.b - .5) * .35 * (1. - pool))); float f = .05 + .95 * pow(1. - max(dot(N, E), 0.), 4.), gone = smoothstep(0., .25, vM) * smoothstep(0., 3., -vS + (B.r - .5) * 5.);
        c = skyAt(reflect(-E, N)) * f * mix(.5, 1., pool) + vec3(.15, .12, .085) * sunlit(N) * (.25 + mud); a = gone * uFlow.z * clamp(.45 + mud * .45 + pool * .2 + f * .3, 0., .94); }
    } else {
      float w2 = uX.y * uX.y, slope = vS > 0. ? (uW.y - uW.w) * vF * -2. * vS / w2 : (uW.y - uW.z) * exp(vS / uX.x) / uX.x, big = clamp((uW.y - uW.z) * .3, 0., 1.), mud = uFlow.y;
      vec2 q = p + vec2(0., vP.y * 1.3 - uFlow.x); float up = smoothstep(.15, .9, vUp) * smoothstep(-1.5, .5, vS);  // up: on the steep front, where the pattern runs up instead of along
      vec4 A = texture2D(uNoise, q * .031 + uT * .004), B = texture2D(uNoise, q * .13 + A.gb * .15 - uT * .01), C = texture2D(uNoise, q * .55 + B.gb * .15 + uT * .02);
      vec3 N = normalize(vec3(((A.g - .5) * .6 + (B.g - .5) * .7 + (C.g - .5) * .6 * fine) * mix(.45, 1., mud), 1., clamp(-slope, -6., 6.) + ((A.b - .5) * .6 + (B.b - .5) * .7 + (C.b - .5) * .6 * fine) * mix(.45, 1., mud))); if (dot(N, E) < .02) N = normalize(N + E * (.04 - dot(N, E)));
      float nv = max(dot(N, E), 0.), f = .025 + .975 * pow(1. - nv, 5.); f *= mix(1., .55, mud);
      vec3 deep = mix(vec3(.018, .05, .06), vec3(.105, .088, .065), mud), thin = mix(vec3(.055, .15, .16), vec3(.2, .165, .12), mud);
      c = mix(deep, thin, clamp(big * up * smoothstep(.2, 1., vUp) * 1.1 + .3 * B.r, 0., 1.)) * sunlit(normalize(N + vec3(0., .5, .2))) * 1.6 + skyAt(reflect(-E, N)) * f;
      float torn = (1. - abs(C.r * 2. - 1.)) * .25, flat_ = web(q * .055, torn), climb = web(vec2(vP.x * mix(.075, .06, mud) + A.r * mix(.03, .07, mud), vP.y * mix(.016, .05, mud) - uT * mix(.03, .11, mud)), torn), tex = mix(flat_, climb, up);
      float lip = smoothstep(mix(.78, .55, mud), 1.02, vF + (tex - .55) * mix(.4, .6, mud)) * smoothstep(-7., -.5, vS), cov = big * (lip * .95 + up * mix(.27 + .3 * smoothstep(.35, .0, vUp), .5, mud) + step(vS, 0.) * exp(vS / 26.) * .4 * (1. - lip));
      cov += mud * (.24 + .5 * exp(-abs(vS + 2.) / 9.) + .5 * smoothstep(.5, .02, vD)) + (1. - mud) * smoothstep(.45, 0., vD) * .5 + (1. - mud) * .05; cov = clamp(cov, 0., .97);
      float foam = smoothstep(1. - cov, mix(1.75, 1.24, mud) - cov, tex), thick = smoothstep(1.1 - cov, 1.5 - cov, tex + .15 * C.r); vec3 Nf = normalize(N + vec3((C.g - .5) * 1.4, .35, .3 + (C.b - .5) * 1.4));
      c = mix(c, mix(vec3(.86, .88, .86), vec3(.8, .72, .6), mud) * sunlit(Nf) * (.45 + .75 * thick + 1.1 * (C.r - .5) + .5 * (B.r - .5)) * mix(1.35, 1.2, mud), foam * mix(.75, .95, thick));
      a = land > .5 ? smoothstep(0., .14, vD + (C.r - .5) * .12) : 1.;
    }
    c = air(c, d); c = mix(c, uHor * uDay, smoothstep(220., 600., d) * .85); ${PUT} }`];

const STEELWORK = [/* glsl */`attribute vec4 iA, iB; attribute vec3 color; attribute float part; varying vec3 vN, vC, vP, vO; varying vec4 vK;   // iB: how far the panel is up, closed 0..1, glow, width
  void main() { float s = sin(iA.w), k = cos(iA.w); vO = vec3(position.x * iB.w, position.yz); vec3 p = vO + vec3(0., part * iB.x, 0.); p = vec3(p.x * k + p.z * s, p.y, p.z * k - p.x * s) + iA.xyz; vN = vec3(normal.x * k + normal.z * s, normal.y, normal.z * k - normal.x * s); vC = color; vK = iB;
    if (color.r > 2.) { vec3 m = iA.xyz + vec3(0., 1.42, 0.); p = m + (p - m) * max(1., distance(cameraPosition, m) * .036); } vP = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
/* glsl */`varying vec3 vN, vC, vP, vO; varying vec4 vK;
  void main() { vec3 N = normalize(vN), E = normalize(cameraPosition - vP), alb = vC, c; float a = 1., n = ns(vO.xy * .31 + vO.z * .23), n2 = ns(vO.yx * 1.3 + vO.z);
    if (vC.r > 2.) { c = mix(vec3(1., .07, .03), vec3(.1, .95, .3), vK.y) * (1. + .5 * sin(uT * mix(9., 1.5, vK.y))) * (.5 + vK.z) * (.7 + .5 * max(dot(N, E), 0.)); ${PUT} return; }  // its lamp, seen from the steps
    if (vC.b < 0.) alb = mix(vec3(.03), vec3(.75, .5, .04), step(.5, fract((vO.x + vO.y) * .9)));  // hazard stripes
    float rust = smoothstep(.6, .8, n * .65 + n2 * .35), run = smoothstep(.55, .8, ns(vec2(vO.x * .9, vO.y * .07))) * .5; alb = mix(alb * (.65 + .5 * n2), vec3(.17, .08, .04), max(rust * .8, run));
    float f = .04 + .96 * pow(1. - max(dot(N, E), 0.), 5.); c = air(alb * sunlit(N) * 1.25 + skyAt(reflect(-E, N)) * f * (1. - rust) * .5, distance(cameraPosition, vP)); ${PUT} }`];

const TURN = 'vec3 turn(vec3 v, vec4 q) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }';
const WRECK = [/* glsl */`attribute vec4 iA, iB, iC; varying vec3 vN, vC, vP, vO; ${TURN}   // iA: place, seed; iB: turn; iC: size, colour as one number
  void main() { vO = position * iC.xyz; vP = turn(vO, iB) + iA.xyz; vN = turn(normal, iB); float k = floor(iC.w); vC = (k < 1. ? vec3(.24, .16, .09) : k < 2. ? vec3(.3, .32, .33) : k < 3. ? vec3(.36, .06, .04) : k < 4. ? vec3(.06, .16, .22) : vec3(.55, .54, .5)) * (.7 + .5 * fract(iC.w)); gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.); }`,
/* glsl */`varying vec3 vN, vC, vP, vO; void main() { vec3 N = normalize(vN), E = normalize(cameraPosition - vP); float n = ns(vO.xz * vec2(.25, 1.7) + vO.y * .9), line = smoothstep(.0, .05, abs(fract(vO.z * 3.3 + .5) - .5)), a = 1.; vec3 c = vC * (.55 + .8 * n) * mix(.45, 1., line) * sunlit(N) * 1.2 + skyAt(reflect(-E, N)) * (.05 + .5 * pow(1. - max(dot(N, E), 0.), 4.)); c = air(c, distance(cameraPosition, vP)); ${PUT} }`];

const BIRD = [/* glsl */`attribute vec4 iA; uniform vec4 uBird; varying float vD;   // uBird: seconds since they left, x, height and z of where they rise
  void main() { float t = max(uBird.x - iA.w * 5., 0.), sp = 11. + 4. * iA.y, wing = abs(position.x), beat = sin(uT * (9. + 4. * iA.z) + iA.x * 20.), glide = smoothstep(.2, .6, sin(uT * .7 + iA.w * 30.));
    vec3 o = uBird.yzw + vec3((iA.x - .5) * 46., 1.5 + iA.y * 6., (iA.z - .5) * 26.); vec3 at = o + vec3(sin(t * .35 + iA.x * 6.) * 5. + (iA.y - .5) * t * 2.4, 15. * (1. - exp(-t * .28)) + sin(t * .9 + iA.z * 9.) * .8, sp * t);
    float turn = cos(t * .35 + iA.x * 6.) * .16 + (iA.y - .5) * .2; vec3 q = vec3(position.x, wing * mix(beat, .22, glide) * .75, position.z) * (.9 + .4 * iA.z); q = vec3(q.x + q.z * turn, q.y, q.z - q.x * turn); vec3 w = at + q; vD = distance(cameraPosition, w);
    gl_Position = uBird.x < iA.w * 5. ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(w, 1.); }`,
/* glsl */`varying float vD; void main() { vec3 c = air(vec3(.05, .055, .065) * uDay, vD); float a = 1.; ${PUT} }`];

const STEEL = [.19, .22, .23], DARK = [.05, .055, .06], RED = [.42, .035, .025], STRIPE = [0, 0, -1], LAMP = [3, 0, 0], STONE = [.3, .3, .29];
function gateShape() {  // one metre wide, stretched to the gap; the panel waits in its slot under the quay
  const H = GATE_H, a = [[box(1, H, .3, 0, -H / 2, 0), ...STEEL, 1], [box(1, .5, .36, 0, -.25, 0), ...STRIPE, 1], [box(1, .07, .8, 0, .02, 0), ...DARK]];
  for (const y of [-1.2, -2.2, -3.2]) a.push([box(1, .16, .5, 0, y, 0), ...DARK, 1]); for (let i = 0; i < 6; i++) a.push([box(.02, H - .6, .46, -.45 + i * .18, -H / 2 - .2, 0), .14, .16, .17, 1]);
  for (const x of [-.485, .485]) a.push([box(.05, GATE_H * .5, .7, x, GATE_H * .25, 0), ...STONE], [box(.055, .2, .74, x, GATE_H * .5, 0), ...STRIPE]); return merged(a);
}
const lockShape = () => merged([[box(.8, .16, .7, 0, .08, 0), ...STONE], [box(.6, 1.05, .46, 0, .68, 0), .62, .42, .05], [box(.66, .07, .52, 0, 1.22, 0), ...DARK], [box(.42, .34, .03, 0, .9, .24), ...DARK], [box(.5, .12, .02, 0, .36, .235), ...STRIPE], [tube(.05, .05, .2, .36, .7, 0, 'z', 8), ...STEEL], [tube(.2, .2, .05, .47, .7, 0, 'z', 14), ...RED], [tube(.12, .15, .12, 0, 1.31, 0), ...DARK], [new THREE.SphereGeometry(.14, 12, 8).translate(0, 1.42, 0), ...LAMP], [tube(.04, .04, .9, -.2, .45, -.27, '', 6), ...STEEL], [tube(.04, .04, .9, .1, .45, -.27, '', 6), ...STEEL]]);
function birdShape() { const g = new THREE.BufferGeometry(), p = []; for (const s of [-1, 1]) p.push(0, 0, -.13, 0, 0, .12, s * .3, 0, -.02, s * .3, 0, -.02, 0, 0, .12, s * .28, 0, .1, s * .3, 0, -.02, s * .28, 0, .1, s * .68, 0, -.1); p.push(0, 0, .3, -.05, 0, 0, .05, 0, 0, 0, 0, -.32, .05, 0, 0, -.05, 0, 0); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); return g; }
function sheet(w, h) {  // half of h times .56 must be whole (the row on the quay's edge); laid flat its upper side is the back side
  const g = new THREE.PlaneGeometry(2, 2, w, h); return g; }

export function createTsunami(ctx) {
  const kit = createKit(ctx, 'tsunami', 170), {L, W, gy, family, upload, say, fx, pulse, loop, moveLoop, endLoop, level, push, units, score, grade, puff, target, spots, call} = kit;
  const EDGE = L.sea?.z ?? -105, PROM = gy(0, EDGE + 6), SEA = L.sea?.y ?? PROM - 1.3, HALF = L.sea?.half ?? 62, TOP = gy(0, -1);
  let foot = -9; if (L.sea?.stop == null) { for (let z = -2; z > EDGE + 20; z--) if (gy(0, z) < PROM + (TOP - PROM) * .2 + .05) { foot = z; break; } } const STOP = L.sea?.stop ?? Math.min(foot + 1, -7), HIGH = clamp((TOP - PROM) * .82, 1, 3);
  const wave = v4(-900, SEA, SEA, SEA), shape = v4(30, 9, 0, 9), sea = v4(EDGE, SEA - 1.1, HALF, -620), flow = {value: V(0, 0, 0)}, rect = v4(-HALF, EDGE - .5, HALF * 2, 12 - EDGE + .5), bird = v4(-1, 0, SEA, EDGE - 18);
  const land = new Float32Array(GW * GH), share = new Float32Array(GW * GH).fill(1), pixels = new Uint16Array(GW * GH * 2), half = THREE.DataUtils.toHalfFloat, ONE = half(1);
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) { const k = j * GW + i; land[k] = gy(rect.value.x + (i + .5) / GW * rect.value.z, rect.value.y + (j + .5) / GH * rect.value.w); pixels[k * 2] = half(land[k]); pixels[k * 2 + 1] = ONE; }
  const ground = new THREE.DataTexture(pixels, GW, GH, THREE.RGFormat, THREE.HalfFloatType); ground.minFilter = ground.magFilter = THREE.LinearFilter; ground.needsUpdate = true;
  const water = family('water', sheet(48, 100), WATER, {uniforms: {uW: wave, uX: shape, uSea: sea, uFlow: flow, uGround: {value: ground}, uGR: rect}, order: 3, transparent: true, side: THREE.BackSide});
  const panels = family('gate', instanced(gateShape()), STEELWORK, {max: 14, vecs: 2}), locks = family('lock', instanced(lockShape()), STEELWORK, {max: 14, vecs: 2});
  const wreck = family('wreck', instanced(new THREE.BoxGeometry(1, 1, 1)), WRECK, {max: FLOTSAM, vecs: 3}), flock = family('birds', instanced(birdShape()), BIRD, {max: BIRDS, vecs: 1, uniforms: {uBird: bird}, side: THREE.DoubleSide});
  for (let i = 0; i < flock.data.length; i++) flock.data[i] = R();

  const _a = V(), _b = V(), at = V(), UPISH = V(0, .3, 1), _q = new THREE.Quaternion(), _w = V();
  const listed = spots('floodgates', [], [-12, -7.2, -2.4, 2.4, 7.2, 12].map(x => [x, 0, EDGE + 5])).slice(0, 14);
  const gates = listed.map(g => ({p: g.p, w: g.w || 4.8, yaw: (g.yaw || 0) * Math.PI / 180, lock: Array.isArray(g.lock) ? V(...g.lock) : V(g.p.x, g.p.y, g.p.z + 1.6), up: 0, v: 0, shut: false, set: false, glow: 0, t: null, dust: 0}));
  const LINE = gates.reduce((n, g) => n + g.p.z, 0) / gates.length, SPAN = [Math.min(...gates.map(g => g.p.x - g.w / 2)), Math.max(...gates.map(g => g.p.x + g.w / 2))];
  const F = Array.from({length: FLOTSAM}, () => ({on: false, p: V(), v: V(), q: new THREE.Quaternion(), w: V(), s: V(1, 1, 1), c: 0, rest: true}));
  const T = {spray: 0, bore: 0, carry: 0, rumble: 0, cut: 0, back: 0}, sums = new Float64Array(GW + 1);
  let run = null, x = {}, speed = 0, slot = 0;

  function spread() {  // how much water gets to each place: the open share of the gate line, seen through a window that widens with the way behind it
    const g = rect.value; for (let i = 0; i < GW; i++) { const px = clamp(g.x + (i + .5) / GW * g.z, SPAN[0] + .01, SPAN[1] - .01); let open = 1; for (const q of gates) if (q.shut && Math.abs(px - q.p.x) <= q.w / 2) open = 0; sums[i + 1] = sums[i] + open; }
    const a0 = Math.max(0, Math.floor((SPAN[0] - g.x) / g.z * GW)), a1 = Math.min(GW, Math.ceil((SPAN[1] - g.x) / g.z * GW));
    for (let j = 0; j < GH; j++) { const far = g.y + (j + .5) / GH * g.w - LINE, r = (.3 + Math.max(0, far) * .32) / g.z * GW; for (let i = 0; i < GW; i++) { const k = j * GW + i; let m = 1; if (far > 0) { const c = clamp(i, a0, a1 - 1), lo = Math.max(a0, Math.round(c - r)), hi = Math.min(a1, Math.max(lo + 1, Math.round(c + r) + 1)); m = (sums[hi] - sums[lo]) / (hi - lo); } share[k] = m; pixels[k * 2 + 1] = half(m); } }
    ground.needsUpdate = true;
  }
  const cell = (px, z) => { const g = rect.value; return clamp(Math.floor((z - g.y) / g.w * GH), 0, GH - 1) * GW + clamp(Math.floor((px - g.x) / g.z * GW), 0, GW - 1); };
  const floor = (px, z) => z < EDGE ? sea.value.y - (EDGE - z) * SLOPE : land[cell(px, z)];
  function waterAt(px, z) {  // the same sum as in the shader, without its small waves
    const w = wave.value, k = z < EDGE ? -1 : cell(px, z), m = k < 0 ? 1 : share[k], s = z - w.x + (1 - m) * 6, q = shape.value.y, l = s > 0 ? mix(w.w, w.y, Math.exp(-s * s / (q * q))) : w.z + (w.y - w.z) * Math.exp(s / shape.value.x);
    return k < 0 ? l : m < .03 ? land[k] - .5 : land[k] + (l - land[k]) * Math.pow(m, .6);
  }

  function litter(px, z, sx, sy, sz, c, turn = R() * 6) { const f = F[slot]; slot = (slot + 1) % FLOTSAM; f.on = true; f.p.set(px, floor(px, z) + sy / 2, z); f.v.set(0, 0, 0); f.w.set(0, 0, 0); f.q.setFromAxisAngle(_w.set(0, 1, 0), turn); f.s.set(sx, sy, sz); f.c = c + R() * .98; f.rest = true; return f; }
  function stepWreck(dt) {
    const D = wreck.data; let n = 0;
    for (const f of F) {
      if (!f.on) continue; const l = waterAt(f.p.x, f.p.z), g = floor(f.p.x, f.p.z), flatY = Math.min(f.s.x, f.s.y, f.s.z) / 2;
      if (l > g + .12) { if (f.rest) { f.rest = false; f.w.set(rr(-2.4, 2.4), rr(-2, 2), rr(-2.4, 2.4)); f.v.x += rr(-1, 1); } const deep = l - f.p.y; f.v.y += clamp(deep * 24, -9.8, 16) * dt; f.v.y *= Math.exp(-3 * dt); f.v.z += (speed - f.v.z) * Math.min(1, 1.8 * dt); f.v.x += (rr(-6, 6) - f.v.x * .6) * dt; f.w.multiplyScalar(Math.exp(-.35 * dt)); if (Math.abs(f.p.x) > 12.5) f.v.x -= Math.sign(f.p.x) * 5 * dt; }
      else if (!f.rest) { f.v.y -= 9.8 * dt; f.v.x *= 1 - 3 * dt; f.v.z *= 1 - 3 * dt; f.w.multiplyScalar(1 - 3 * dt); if (f.p.y <= g + flatY + .02 && f.v.lengthSq() < .3) f.rest = true; }
      if (!f.rest) { f.p.addScaledVector(f.v, dt); f.p.z = Math.min(f.p.z, STOP); if (f.p.y < g + flatY) { f.p.y = g + flatY; if (f.v.y < 0) f.v.y = 0; } const a = f.w.length() * dt; if (a > 1e-5) f.q.premultiply(_q.setFromAxisAngle(_w.copy(f.w).normalize(), a)).normalize(); if (!ok(f.p)) { f.on = false; continue; } }
      const o = n++ * 12; D[o] = f.p.x; D[o + 1] = f.p.y; D[o + 2] = f.p.z; D[o + 3] = 0; D[o + 4] = f.q.x; D[o + 5] = f.q.y; D[o + 6] = f.q.z; D[o + 7] = f.q.w; D[o + 8] = f.s.x; D[o + 9] = f.s.y; D[o + 10] = f.s.z; D[o + 11] = f.c;
    }
    upload(wreck, n);
  }

  function stepGates(dt) {
    const a = panels.data, b = locks.data; let i = 0;
    for (const g of gates) {
      if (g.shut && !g.set) {  // it starts slowly, runs, and lands with a blow
        g.v = Math.min(3.4, g.v + dt * (g.up < .25 ? .5 : 3.2)); g.up += g.v * dt; if ((g.dust -= dt) <= 0) { g.dust = .12; puff(g.p.x + rr(-.5, .5) * g.w, g.p.y + .2, g.p.z + rr(-.4, .4), rr(-.6, .6), rr(.4, 1.6), rr(-.3, .9), .5, 1.6, DUST, .4, 1.8); say('servo', g.p); }
        if (g.up >= GATE_H) { g.up = GATE_H; g.set = true; g.v = .16; say('boom', g.p, .55); say('thud', 'metal', g.p, 9, 3); say('metal', g.p, true); pulse(.16, 90); for (let k = 0; k < 7; k++) puff(g.p.x + rr(-.5, .5) * g.w, g.p.y + (k < 4 ? .3 : GATE_H - .2), g.p.z + .4, rr(-1.4, 1.4), rr(.3, 1.4), rr(.4, 2.4), rr(.6, 1.1), rr(1.4, 2.4), DUST, .5, 2); }
      }
      if (g.set) g.v *= Math.exp(-9 * dt); g.glow = toward(g.glow, 0, dt * 2);
      const o = i * 8; a[o] = g.p.x; a[o + 1] = g.p.y; a[o + 2] = g.p.z; a[o + 3] = g.yaw; a[o + 4] = g.set ? GATE_H - g.v * Math.abs(Math.sin(kit.U.uT.value * 40)) : g.up; a[o + 5] = 0; a[o + 6] = 0; a[o + 7] = g.w - .12;
      b[o] = g.lock.x; b[o + 1] = g.lock.y; b[o + 2] = g.lock.z; b[o + 3] = g.yaw; b[o + 4] = 0; b[o + 5] = g.shut ? 1 : 0; b[o + 6] = .6 + g.glow; b[o + 7] = 1; i++;
    }
    upload(panels, i); upload(locks, i);
  }
  const SEA_WORDS = /^(sea|water|ocean)/i;
  function bakedSea(on) { W.world?.traverse?.(o => { if (o.isMesh && (SEA_WORDS.test(o.name) || SEA_WORDS.test(o.parent?.name || ''))) o.visible = on; }); }  // the still sea of the place steps aside for the moving one
  const crest = (n, y, z, k) => { for (let i = 0; i < n; i++) puff(rr(-42, 42), y + rr(-.4, .7), z + rr(-1.5, 2), rr(-2, 2), rr(1, 4) * k, rr(3, 8) * k, rr(1.2, 2.4) * k, rr(1, 2), SPRAY, .6, 1.6, 5, .4, 1); };

  const def = {
    name: 'tsunami', len: [5, 7, 90, 15, 18], lost: 'הגל שטף את העיר. נסגרו מעט מדי שערים', texts: ['הציפורים בורחות מהים…', 'הים נסוג! אזעקת צונאמי', undefined, 'הגל כאן! הישארו על המדרגות', undefined, ''],
    say: () => run.S.i === 2 ? `ירו במנעולים: ${run.goal.done} מתוך ${run.goal.of} שערים סגורים. ${Math.max(0, Math.ceil(run.S.len[2] - run.S.pt))} שניות לגל` : `המים נסוגים. ${run.goal.done} מתוך ${run.goal.of} שערים החזיקו מעמד`,
    start(opt) {
      if (opt.time > 0) run.S.len[2] = Math.max(20, +opt.time || 0); x = {hit: false, sirens: 0, z0: 0, lz: 0, ly: 0, calm: false, back: false, broke: false}; speed = 0; for (const k in T) T[k] = 0;
      run.goal.of = gates.length; for (const g of gates) { g.up = g.v = g.glow = g.dust = 0; g.shut = g.set = false; g.t = target(_a.copy(g.lock).setY(g.lock.y + .9).clone(), .75, 3, (t, dead) => { g.glow = 1; if (!dead || g.shut || run.S.i > 2) return; g.shut = true; run.goal.done++; score(150); spread(); }); }
      spread(); wave.value.set(-900, SEA, SEA, SEA); shape.value.set(30, 9, 0, 9); flow.value.set(0, 0, 0); water.mesh.visible = true; bakedSea(false); bird.value.set(0, 0, SEA + 1, EDGE - 18); flock.g.instanceCount = BIRDS; flock.mesh.visible = true; flock.buf.needsUpdate = true;
      for (const f of F) f.on = false; slot = 0;
      for (let i = 0; i < 3; i++) { const bx = [-9, 5, 13][i], bz = EDGE - [26, 44, 70][i], t = rr(-.6, .6), h = litter(bx, bz, 2, .9, 5.5, 3 + i % 2, t); h.q.multiply(_q.setFromAxisAngle(_w.set(0, 0, 1), .28)); const k = litter(bx, bz + .6, 1.4, 1.1, 1.7, 4, t); k.p.y += .9; k.q.copy(h.q); h.p.y = k.p.y - .9; }  // boats, left lying on the sea floor
      for (let i = 0; i < 34; i++) { const kind = R(); kind < .5 ? litter(rr(-11, 11), EDGE + rr(9, 74), rr(.18, .4), rr(.05, .1), rr(1.2, 3), 0) : kind < .75 ? litter(rr(-11, 11), EDGE + rr(9, 74), rr(.4, .8), rr(.4, .7), rr(.5, .9), 1) : litter(rr(-11, 11), EDGE + rr(9, 74), rr(.7, 1.1), .06, rr(1, 2), 1 + Math.floor(R() * 4)); }
    },
    step(dt) {
      const S = run.S, w = wave.value, q = shape.value, f = flow.value, goal = run.goal, open = goal.of ? 1 - goal.done / goal.of : 1; let v = .5; for (const k in T) T[k] -= dt;
      bird.value.x = S.t; if (S.t > 32) flock.mesh.visible = false;
      if (S.i === 0) { w.w = SEA - .4 * smooth(.3, 1, S.k); level('sea', .35 * (1 - S.k)); }
      else if (S.i <= 2) {
        const fall = S.i === 1 ? .35 * smooth(0, 1, S.k) : .35 + .65 * smooth(0, 22, S.pt); w.w = SEA - .4 - 5.6 * fall; level('sea', .1); v = -3 * (1 - fall);
        if (!x.sirens && S.i === 1 && S.pt > 2.5) { x.sirens = 1; say('siren', 1); grade({exposure: .86, tint: [.92, .97, 1.06]}, .3); }
        if (S.i === 2) {
          const left = S.len[2] - S.pt, a = clamp(1 - left / Math.min(24, S.len[2] * .5), 0, 1); if (x.sirens < 2 && left < 34) { x.sirens = 2; say('siren', 1); }
          if (a > 0) {
            w.x = mix(-560, EDGE - 46, Math.pow(a, .85)); const h = mix(6, 24, smooth(0, .9, a)); w.z = mix(w.w + 1, SEA + 1.8, a); w.y = SEA + h - 1; q.set(26, mix(20, 9, a), 6 * smooth(.45, 1, a), 9); v = 5;
            loop('roar', at.set(0, w.y, w.x)); moveLoop('roar', at); level('wind', .2 + .4 * a); if (a > .4 && T.spray <= 0) { T.spray = .08; crest(1, w.y, w.x, .9); } if (T.rumble <= 0) { T.rumble = .14; pulse(.04 + .16 * a, 120); }
          }
        }
      } else if (S.i === 3) {
        const crash = 2.6;
        if (S.pt < crash) { const a = S.pt / crash; w.x = mix(EDGE - 46, LINE - 1, a); w.y = SEA + mix(23, 16, a); q.z = mix(6, 8, a); q.y = mix(9, 6, a); v = 14; if (T.spray <= 0) { T.spray = .06; crest(2, w.y, w.x, 1); } x.z0 = LINE; moveLoop('roar', at.set(0, w.y, w.x)); }
        else {
          if (!x.hit) {  // the blow: up the closed gates, through the open ones
            x.hit = true; say('boom', at.set(0, PROM, LINE), 3); say('collapse', at); pulse(.6, 300); grade({exposure: .8, tint: [.92, .97, 1.05], fog: .3, near: 18, far: 220, fogColor: [.3, .33, .38]}, .6);
            for (const g of gates) for (let i = 0; i < (g.shut ? 11 : 4); i++) puff(g.p.x + rr(-.5, .5) * g.w, PROM + (g.shut ? GATE_H : 1.5) + rr(-.5, 1), LINE - rr(-.5, 1.5), rr(-2, 2), g.shut ? rr(9, 20) : rr(3, 8), g.shut ? rr(-1, 4) : rr(6, 11), rr(1.6, 3.2), rr(2, 3.4), SPRAY, .85, 1.5, 9.5, .2, 1);
          }
          const t = S.pt - crash, a = clamp(t / 8.6, 0, 1), e = 1 - Math.pow(1 - a, 2), end = mix(LINE + 16, STOP, Math.pow(open, .25)), z = mix(LINE - 1, end, e), depth = Math.min(HIGH, mix(.8, 3, open)) * (1 - .18 * a); v = (z - x.z0) / Math.max(dt, .001); x.z0 = z; speed = v * .9;
          w.x = z; w.z = PROM + depth; w.y = w.z + .25 + 5.5 * smooth(1, 30, end - z) * (.45 + .55 * open); w.w = PROM - 3; q.set(12, mix(4.4, 2.4, smooth(0, .4, a)), mix(3.4, .5, smooth(0, .6, a)), 10); f.y = Math.max(f.y, smooth(0, .22, a)); f.z = 1;
          if (v > 1 && T.bore <= 0 && open > 0) { T.bore = .03; for (let i = 0; i < 2; i++) { const px = rr(SPAN[0], SPAN[1]), m = share[cell(px, Math.min(z, STOP))]; if (m > .05) puff(px, mix(PROM, w.y, R() * m) + .2, z - (1 - m) * 6 + rr(-.5, 2.2), rr(-1.5, 1.5), rr(1, 4.6), v * .8, rr(.6, 1.4), rr(.6, 1.2), FROTH, .75, 1.7, 7.5, .3, 1); } }
          if (goal.done && t < 5.5 && T.spray <= 0) { T.spray = .07; const g = gates[Math.floor(R() * gates.length)]; if (g.shut) { puff(g.p.x + rr(-.5, .5) * g.w, PROM + GATE_H, LINE, rr(-1.5, 1.5), rr(4, 10) * (1 - t / 8), rr(0, 3), rr(1.1, 2.2), rr(1.2, 2), SPRAY, .7, 1.5, 9, .25, 1); puff(g.p.x + rr(-.5, .5) * g.w, PROM + GATE_H, LINE + .6, 0, .5, rr(1, 2.5), .8, 1.1, SPRAY, .6, 1, 9.8, .1, 1); } }
          if (T.carry <= 0 && v > .4 && open > 0) {  // a few spheres of moving water at a time, along the front and then behind it
            T.carry = .05; x.row = ((x.row || 0) + 1) % 3; const back = [1.5, 8, 17][x.row]; for (let i = -1; i <= 1; i++) { at.set(i * 8, 0, z - back); const l = waterAt(at.x, at.z); at.y = (l + PROM) / 2; const deep = clamp(l - PROM, 0, 3); if (at.z > LINE && deep > .25) push(at, 6, _b.set(0, 2 + deep * 3.4, clamp(v * 2.4, 3, 26) * Math.min(1, deep)), .15); }
            for (const u of units()) if (u?.alive && u.root && u.type !== 'drone' && u.type !== 'medic' && u.type !== 'jet' && u.type !== 'dropship') { const p = u.root.position, l = waterAt(p.x, p.z); if (p.z < z + 1 && p.z > z - 6 && l > p.y + .7) call(ctx.army, HURT, u, 2.5, p, UPISH, 'body', 'world'); }
          }
          moveLoop('roar', at.set(0, PROM + 1, z)); if (T.rumble <= 0) { T.rumble = .1; pulse(.3 * (1 - a) + .03, 100); }
        }
      } else if (S.i === 4) {
        if (!x.back) { x.back = true; endLoop('roar'); x.lz = w.z; x.ly = w.y; grade({exposure: .95}, .15); }
        const e = smooth(0, .8, S.k); w.z = mix(x.lz, SEA - .4, e); w.y = w.z + (x.ly - x.lz) * (1 - e); w.w = mix(PROM - 3, SEA - .4, e); v = -4.2 * Math.sin(Math.min(1, S.k * 1.2) * Math.PI); speed = v; f.y = 1 - e * .8; f.z = 1; q.y = 2.2; q.z = 0; q.w = 6; level('sea', .4 * e);
        if (T.back <= 0 && S.k < .55) { T.back = .1; const pz = rr(LINE + 4, STOP - 4), px = rr(-10, 10), l = waterAt(px, pz); if (l > PROM + .3) push(at.set(px, (l + PROM) / 2, pz), 6, _b.set(0, 2.5, -7 * (1 - S.k)), .2); }
      } else { f.z = Math.max(.4, f.z - dt * .008); speed = 0; w.w = w.z = w.y = SEA; f.y = Math.max(0, f.y - dt * .1); level('sea', .35); }
      f.x += v * dt; stepGates(dt); if (S.i < 3) for (let i = 0; i < 6; i += 2) { const h = F[i], k = F[i + 1]; h.p.y = Math.max(floor(h.p.x, h.p.z) + .45, waterAt(h.p.x, h.p.z) + .1 + .1 * Math.sin(S.t * 1.1 + i)); k.p.y = h.p.y + .9; }  // the boats swim, then lie on the ground
      stepWreck(S.i < 3 ? 0 : dt);
      if (!run.out.failed && goal.of && S.i === 3 && S.pt > 10 && goal.done < Math.ceil(goal.of / 2)) run.out.failed = true;
    },
    stop() { bakedSea(true); speed = 0; for (const f of F) f.on = false; }, dispose() { ground.dispose(); }
  };
  const HURT = ['hurt'];
  run = kit.run(def); run.api.test.gates = gates; run.api.test.waterAt = waterAt; run.api.test.wave = wave.value; run.api.test.wreck = F;
  return run.api;
}
