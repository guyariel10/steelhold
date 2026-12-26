// Every effect of the game. One draw call per family (particles, chips, decals, glass cracks, ribbons, shadows, light shafts, dust, order marker);
// a family with nothing alive draws nothing. All pictures are painted by the GPU once, at load.
import * as THREE from 'three';
import {LIGHTS_GLSL, MAX_LIGHTS, noiseTexture} from './world.js';

const MAX_P = 700, MAX_CHIPS = 180, MAX_DECALS = 400, MAX_CRACKS = 60, MAX_TRACERS = 36, MAX_BEAMS = 40, MAX_BOLTS = 64, UNIT_SHADOWS = 40, SLOTS = 14;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), UP = V(0, 1, 0), TAU = Math.PI * 2;
const R = Math.random, rr = (a, b) => a + (b - a) * Math.random(), clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const ok = p => !!p && Number.isFinite(p.x + p.y + p.z);

// ---------------------------------------------------------------- pictures
const NOISE_GLSL = /* glsl */`
  float hash(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
  uniform highp sampler3D dice;  // one lookup instead of eight hashes: compiles and paints many times faster
  float vn(vec3 x) { vec3 i = floor(x), f = fract(x); return texture(dice, (i + f * f * (3. - 2. * f) + .5) / 32.).r; }
  float fbm(vec3 p) { float v = 0., a = .5; for (int i = 0; i < 4; i++) { v += a * vn(p); p = p * 2.03 + 7.1; a *= .5; } return v / .9375; }`;
// 8 x 8 cells. r: heat, g: light from above, a: density. 0-31 fireball, 32-47 smoke, 48-55 flames, 56 57 star, 58 muzzle cone, 59 glow, 60 ring, 61 speck, 62 wisp, 63 streak
const SPRITES = /* glsl */`
  varying vec2 q; uniform int cell; ${NOISE_GLSL}
  float shape(vec3 p, float t, float k) {
    if (k < .5) { float r = mix(.34, .66, 1. - pow(1. - t, 3.)); return (r - length(p) + (fbm(p * 2.6 + vec3(3.1, -t * 1.6, 5.)) - .5) * mix(.7, 1.15, t)) * 5.; }
    if (k < 1.5) return (.56 - length(p) + (fbm(p * 2.1 + vec3(9., 4. - t * .9, t * .8)) - .5) * 1.25) * mix(3.2, 1.7, t);
    float y = p.y * .5 + .5; vec3 w = p; w.x += (vn(vec3(p.y * 2. - t * 4., t, 3.)) - .5) * y * .7;
    return (.42 * (1. - y * .85) * (.45 + .55 * smoothstep(0., .35, y)) - length(w.xz) + (fbm(vec3(w.x * 3., w.y * 2.2 - t * 5., w.z * 3. + t)) - .5) * (.35 + y * .7)) * 6. * smoothstep(0., .12, y);
  }
  vec4 volume(vec2 u, float t, float k) {
    float T = 1., heat = 0., shade = 0.;
    for (int i = 0; i < 30; i++) {
      vec3 p = vec3(u, 1. - (float(i) + hash(vec3(u * 91., t))) / 15.);
      float d = clamp(shape(p, t, k), 0., 1.);
      if (d < .01) continue;
      float up = clamp(shape(p + vec3(.1, .22, .1), t, k), 0., 1.), a = 1. - exp(-d * (k < .5 ? .42 : k < 1.5 ? .34 : .3));
      float core = k < .5 ? clamp(1.12 - t * 1.5 - length(p) * .35 + (fbm(p * 3.4 + vec3(0., -t * 2., 11.)) - .5) * 2.4 * (.3 + t), 0., 1.) : k < 1.5 ? 0. : clamp(d * 1.1 * (1.15 - p.y * .35 - .3), 0., 1.);
      heat += T * a * core; shade += T * a * exp(-up * 1.5); T *= 1. - a;
    }
    float cov = 1. - T;
    return vec4(heat / max(cov, .001), shade / max(cov, .001), 0., cov) * vec4(1., 1., 1., smoothstep(1., .8, max(abs(u.x), abs(u.y))) * smoothstep(1.02, .82, length(u * vec2(1., k > 1.5 ? .8 : 1.))));
  }
  void main() {
    vec2 u = q; float r = length(u), a = atan(u.y, u.x), v = 0., heat = 1.;
    if (cell < 32) { gl_FragColor = volume(u, float(cell) / 31., 0.); return; }
    if (cell < 48) { gl_FragColor = volume(u, float(cell - 32) / 15., 1.); return; }
    if (cell < 56) { gl_FragColor = volume(u, float(cell - 48) / 8., 2.); return; }
    if (cell < 58) { float s = float(cell), sp = pow(vn(vec3(cos(a) * 2.6 + s * 9., sin(a) * 2.6, s)), 2.2) * 1.5 + .14; float len = .15 + sp * .8; v = pow(clamp(1. - r / len, 0., 1.), 1.25) * (.7 + .6 * fbm(vec3(u * 5., s))) + exp(-r * r * 22.); }
    else if (cell == 58) { float y = q.y * .5 + .5, w = .3 * sin(pow(y, .55) * 3.0) + .05; w *= .75 + .6 * fbm(vec3(u.x * 3., y * 5., 2.)); v = smoothstep(w, w * .15, abs(u.x)) * smoothstep(1., .55, y) * smoothstep(0., .06, y) * 1.2; }
    else if (cell == 59) { v = exp(-r * r * 5.5) - .004; v *= smoothstep(1., .7, r); }
    else if (cell == 60) { float w = .05 + .03 * vn(vec3(u * 4., 1.)); v = exp(-pow((r - .85) / w, 2.)) * .9 + smoothstep(.3, .85, r) * smoothstep(.87, .84, r) * .25; }
    else if (cell == 61) { v = smoothstep(.55, .1, r) + exp(-r * r * 9.) * .4; v *= smoothstep(1., .6, r); }
    else if (cell == 62) { float d = fbm(vec3(u * 1.8, 4.) + fbm(vec3(u * 3., 8.)) * .9); v = smoothstep(.36, .8, d) * smoothstep(1., .25, r) * 1.2; heat = 0.; gl_FragColor = vec4(0., .55 + d * .5, 0., clamp(v, 0., 1.)); return; }
    else { float y = q.y * .5 + .5, w = .16 + .5 * y; v = exp(-pow(u.x / w, 2.) * 5.) * pow(y, 1.6) * smoothstep(1., .9, y) * smoothstep(1., .8, abs(u.x)); }
    v = clamp(v, 0., 1.); gl_FragColor = vec4(heat * v, 1., 0., v);
  }`;
// 8 x 8 cells, 4 of a kind. rg: normal, b: value (0 black, .5 = the surface itself, 1 = freshly exposed material), a: cover
export const DECAL = {concrete: 0, brick: 4, metal: 8, paint: 12, wood: 16, cardboard: 20, fabric: 24, plastic: 28, glass: 32, plaster: 36, dirt: 40, crater: 44, scorch: 48, spill: 52};
const MARKS = /* glsl */`
  varying vec2 q; uniform int cell; ${NOISE_GLSL}
  vec2 vor(vec2 x) { vec2 i = floor(x); float a = 9., b = 9.; for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) { vec2 g = i + vec2(z, y); vec2 o = g + vec2(hash(vec3(g, 1.)), hash(vec3(g, 2.))) - x; float d = dot(o, o); if (d < a) { b = a; a = d; } else if (d < b) b = d; } return vec2(sqrt(a), sqrt(b) - sqrt(a)); }
  float cracks(vec2 p, float s, float n, float len, float w) { float r = length(p), v = 0.; for (float i = 0.; i < n; i++) { float a = 6.2832 * (i + .7 * hash(vec3(i, s, 3.))) / n + (vn(vec3(r * 5., i, s)) - .5) * .9; float L = len * (.45 + .75 * hash(vec3(i, s, 5.))), t = dot(p, vec2(cos(a), sin(a))), d = abs(dot(p, vec2(-sin(a), cos(a)))); v = max(v, smoothstep(w, w * .25, d) * smoothstep(L, L * .6, r) * step(0., t)); } return v; }
  vec3 mark(vec2 p, int kind, float s) {  // height, value, cover
    float r = length(p), n = fbm(vec3(p * 3.2, s)), f = fbm(vec3(p * 11., s + 4.)), h = 0., v = .5, c = 0.;
    if (kind == 0 || kind == 1 || kind == 9 || kind == 10 || kind == 11) {  // things that crumble
      float big = kind == 11 ? 1. : 0., E = (kind == 10 ? .34 : .4 + big * .26) * (.62 + .8 * n), hole = kind == 10 ? .16 : mix(.13, .0, big); vec2 ch = vor(p * (kind == 1 ? 5. : 6.5) + s);
      E += (ch.x - .4) * .16; float in_ = smoothstep(E + .015, E - .03, r);
      h = in_ * (-.34 * (1. - r / max(E, .05)) - .06 + ch.x * .13 + f * .05); v = mix(.5, .74 + (f - .5) * .5 - .2 * smoothstep(.12, .0, ch.y), in_);
      float rim = smoothstep(.05, .0, abs(r - E)) * .5; v -= rim * .22;
      v = mix(v, .02, smoothstep(hole * 1.35, hole * .75, r + (f - .5) * .07));
      v = mix(v, .2, big * smoothstep(.45, .1, r) * .8);
      float k = kind == 10 ? 0. : cracks(p, s, 6., .8, .014); v = mix(v, .12, k * (1. - in_)); h -= k * .05;
      float dust = smoothstep(.9, .3, r + (n - .5) * .5) * .4; c = max(max(in_, k * .85), dust); if (in_ < .5 && k < .1) v = max(v, .5) + .07 * (1. - big) - .2 * big;
    } else if (kind == 2 || kind == 3) {  // metal, painted metal
      float E = .2 + (n - .5) * .05, lip = exp(-pow((r - E - .05) / .05, 2.)), flake = .42 * (.55 + .95 * fbm(vec3(p * 5., s + 2.)));
      h = lip * .16 - .22 * exp(-r * r * 7.); v = .5; c = smoothstep(.85, .3, r);
      float bare = kind == 3 ? smoothstep(flake + .012, flake - .012, r) : smoothstep(.36, .28, r); v = mix(v, .86 + (f - .5) * .3, bare);
      if (kind == 3) { v = mix(v, .2, smoothstep(.022, .0, abs(r - flake)) * .7); h += (1. - bare) * .03; }
      v -= (1. - bare) * .16 * smoothstep(.7, .3, r) * (.6 + n);
      v = mix(v, .015, smoothstep(E + .012, E - .012, r));
    } else if (kind == 4) {  // wood: splinters along x
      float g = vn(vec3(p.x * 2.5, p.y * 17., s)), E = .2 + .5 * pow(abs(p.x) / max(r, .01), 3.) * g, in_ = smoothstep(E + .02, E - .02, r);
      h = in_ * (g * .2 - .16); v = mix(.5, .72 + (g - .5) * .55, in_); v = mix(v, .02, smoothstep(.17, .13, r + (g - .5) * .08)); float k = smoothstep(.02, .0, abs(p.y + (vn(vec3(p.x * 4., s, 1.)) - .5) * .12)) * smoothstep(.85, .2, abs(p.x)); v = mix(v, .1, k * .8); c = max(in_, k * .8);
    } else if (kind == 5) {  // cardboard, paper: torn
      float E = .2 + .2 * n + .05 * f, in_ = smoothstep(E + .02, E - .02, r); h = exp(-pow((r - E) / .06, 2.)) * .1; v = mix(.5, .8 + (f - .5) * .4, in_); v = mix(v, .03, smoothstep(E * .62 + .02, E * .62 - .02, r + (f - .5) * .1)); c = max(in_, smoothstep(.6, .3, r) * .5);
    } else if (kind == 6) {  // cloth, rubber: a puckered dark hole
      float w = sin(atan(p.y, p.x) * 9. + n * 7.) * .5 + .5; h = -.2 * exp(-r * r * 9.) + w * .05 * smoothstep(.75, .15, r); v = .5 - .2 * smoothstep(.45, .12, r); v = mix(v, .02, smoothstep(.13, .09, r + (f - .5) * .1)); c = smoothstep(.8, .3, r);
    } else if (kind == 7) {  // plastic: white stress, short cracks
      float k = cracks(p, s, 7., .75, .02); v = .5 + .32 * smoothstep(.5, .2, r) * (.6 + f * .6); v = mix(v, .06, k); v = mix(v, .02, smoothstep(.17, .14, r + (n - .5) * .12)); h = -.1 * exp(-r * r * 12.) - k * .05; c = max(smoothstep(.6, .25, r), k);
    } else if (kind == 8) {  // glass: cover = white cracks
      float a = atan(p.y, p.x) + 3.14159, N = 12., w = (a + .22 * sin(a * 3. + s) * sin(a)) * N / 6.2832, id = mod(floor(w), N), fr = fract(w), k = 0., rings = 0.;
      for (float j = 0.; j < 2.; j++) { float L = .45 + .6 * hash(vec3(mod(id + j, N), s, 5.)); k = max(k, smoothstep(.009, .002, abs(fr - j) * r * 6.2832 / N) * smoothstep(L, L * .75, r)); }
      for (float i = 0.; i < 5.; i++) { float rad = .13 + i * .125 + (hash(vec3(id, i, s)) - .5) * .09; rings = max(rings, smoothstep(.008, .002, abs(r * cos((fr - .5) * 6.2832 / N) - rad)) * step(.45 + i * .08, hash(vec3(id, i, s + 9.)))); }
      float crush = smoothstep(.17, .05, r + (f - .5) * .16); c = max(max(k, rings * .7), crush * (.55 + f * .5)) * smoothstep(1., .75, r) + .05 * smoothstep(.7, .1, r); v = .9; h = k * .1;
    } else if (kind == 12) {  // scorch
      float a = atan(p.y, p.x), st = fbm(vec3(cos(a) * 3.5, sin(a) * 3.5, s + r * .7)); c = smoothstep(.98, .1, r + (st - .5) * .75 + (f - .5) * .3) * .93; v = mix(.03, .2, smoothstep(.1, .8, r)) + (f - .5) * .1;
    } else {  // puddle
      float E = .62 + (n - .5) * .75, d = E - r; c = smoothstep(-.012, .012, d); h = smoothstep(0., .1, d) * .12; v = .22;
    }
    return vec3(h, clamp(v, 0., 1.), clamp(c, 0., 1.) * smoothstep(1., .93, max(abs(p.x), abs(p.y))));
  }
  void main() {
    int kind = cell / 4; float s = float(cell) * 3.7 + 1.; vec3 m = mark(q, kind, s); vec2 g = vec2(dFdx(m.x), dFdy(m.x)) * 128.;
    gl_FragColor = vec4(clamp(-g * .35, -1., 1.) * .5 + .5, m.y, m.z);
  }`;
function atlas(renderer, fragmentShader, size, dice) {
  const rt = new THREE.WebGLRenderTarget(size, size, {depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 4});
  const m = new THREE.ShaderMaterial({uniforms: {cell: {value: 0}, dice: {value: dice}}, vertexShader: 'varying vec2 q; void main() { q = position.xy; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending});
  const s = new THREE.Scene(), cam = new THREE.Camera(), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m), c = size / 8; quad.frustumCulled = false; s.add(quad);
  const xr = renderer.xr.enabled, clear = renderer.autoClear, old = renderer.getRenderTarget(); renderer.xr.enabled = renderer.autoClear = false;
  for (let i = 0; i < 64; i++) {
    rt.texture.generateMipmaps = i === 0 || i === 63;
    m.uniforms.cell.value = i; rt.viewport.set(i % 8 * c, (i >> 3) * c, c, c); renderer.setRenderTarget(rt); renderer.render(s, cam);
  }
  renderer.setRenderTarget(old); renderer.xr.enabled = xr; renderer.autoClear = clear;
  m.dispose(); quad.geometry.dispose();
  return rt.texture;
}

// ---------------------------------------------------------------- what each particle does. cell, n (frames over its life), add (1 = light, 0 = matter), heat (glows by its own heat), stretch (seconds of flight drawn as a line)
const K = {
  spark: {cell: 63, add: 1, stretch: .022, grav: 9, drag: .985, bounce: .45}, firework: {cell: 63, add: 1, stretch: .09, grav: 3.2, drag: .975}, streak: {cell: 63, add: 1, stretch: .05, grav: 5, drag: .93},
  ember: {cell: 61, add: 1, grav: -.35, drag: .965, flutter: 2.2, bounce: .2},
  fireball: {cell: 0, n: 32, heat: 1.12, grav: -1.1, drag: .93, grow: .75, near: 1, spin: .35, hold: 1}, flame: {cell: 48, n: 8, loops: 2.2, add: .75, heat: 1.15, grav: -.9, drag: .98, grow: -.35, near: 1, flip: 1, in: .12},
  smoke: {cell: 32, n: 16, lit: 1, grav: -.22, drag: .972, grow: 1.5, near: 1, spin: .25, in: .12}, dust: {cell: 32, n: 16, lit: 1, grav: .05, drag: .92, grow: 2.2, near: 1, spin: .4, in: .05},
  steam: {cell: 62, lit: 1, grav: -.5, drag: .95, grow: 3, near: 1, spin: .8, in: .08}, jet: {cell: 32, n: 12, lit: 1, grav: .2, drag: .952, grow: 7, near: 1, spin: .8, in: .03},
  glow: {cell: 59, add: 1, grav: 0, drag: 1, near: 1}, star: {cell: 56, add: 1, heat: 1.3, grav: 0, drag: 1, any: 2}, cone: {cell: 58, add: 1, heat: 1.35, stretch: 1, still: 1}, soot: {cell: 32, n: 16, lit: 1, grav: -.12, drag: .996, grow: 2.6, near: 1, spin: .15, in: .06}, column: {cell: 12, n: 20, heat: .75, grav: -.3, drag: .985, grow: 1.8, near: 1, spin: .2, hold: 1}, trail: {cell: 32, n: 16, lit: 1, grav: -.02, drag: .97, grow: 2.4, near: 1, spin: .15, in: .04}, ring: {cell: 60, add: 1, grav: 0, drag: 1, grow: 9, near: 1},
};
// size: of the hole; tint: colour of the fresh material (.5 = same as the surface); chips: how many, colour, longness; dust: puffs, colour; hot: sparks
const GREY = [.42, .4, .37], IMPACT = {
  concrete: {mark: 'concrete', size: .11, tint: [.74, .72, .68], chips: 7, chip: GREY, dust: 3, puff: [.62, .59, .54], hot: 2}, brick: {mark: 'brick', size: .12, tint: [.88, .56, .44], chips: 8, chip: [.45, .17, .1], dust: 3, puff: [.6, .38, .3], hot: 1},
  metal: {mark: 'metal', size: .055, tint: [.98, .97, .95], chips: 0, dust: 1, puff: [.4, .4, .4], hot: 14}, paint: {mark: 'paint', size: .065, tint: [.98, .96, .93], chips: 3, chip: [.35, .34, .3], long: .15, dust: 1, puff: [.45, .43, .4], hot: 10},
  wood: {mark: 'wood', size: .1, tint: [.95, .78, .55], chips: 8, chip: [.62, .42, .22], long: 5, dust: 2, puff: [.55, .45, .33]}, cardboard: {mark: 'cardboard', size: .06, tint: [.85, .74, .58], chips: 5, chip: [.55, .4, .24], long: .12, dust: 1, puff: [.6, .5, .38]},
  paper: {mark: 'cardboard', size: .045, tint: [1, 1, 1], chips: 5, chip: [.8, .78, .72], long: .08, dust: 1, puff: [.7, .7, .68]}, fabric: {mark: 'fabric', size: .06, tint: [.6, .55, .5], chips: 2, chip: [.5, .43, .32], long: .1, dust: 3, puff: [.62, .53, .4]},
  rubber: {mark: 'fabric', size: .045, tint: [.5, .5, .5], chips: 4, chip: [.04, .04, .04], dust: 1, puff: [.2, .2, .2]}, plastic: {mark: 'plastic', size: .055, tint: [.9, .9, .9], chips: 7, chip: [.12, .12, .13], long: .3, dust: 1, puff: [.4, .4, .4]},
  glass: {mark: 'glass', size: .2, tint: [.85, .95, 1], chips: 8, chip: [.6, .75, .8], glass: 1, long: .15, dust: 1, puff: [.7, .74, .76]}, plaster: {mark: 'plaster', size: .12, tint: [.86, .84, .8], chips: 6, chip: [.66, .63, .57], dust: 4, puff: [.74, .71, .65]},
  asphalt: {mark: 'concrete', size: .1, tint: [.68, .68, .68], chips: 8, chip: [.1, .1, .1], dust: 2, puff: [.35, .34, .33], hot: 2}, dirt: {mark: 'dirt', size: .12, tint: [.55, .5, .45], chips: 9, chip: [.2, .14, .09], dust: 4, puff: [.42, .33, .24]}};
// star, cone length, light, smoke, sparks, colour of the light
const GREEN = [.25, 1, .35], FIRE = [1, .56, .22], BLUE = [.3, .62, 1], RED = [1, .3, .12], MUZZLE = {
  pistol: [.17, .16, 5, 1, 3, FIRE], smg: [.14, .15, 4, 1, 2, FIRE], shotgun: [.3, .38, 10, 4, 12, FIRE], rifle: [.2, .3, 7, 1, 4, FIRE], launcher: [.16, .22, 5, 5, 2, FIRE],
  ally: [.24, .3, 8, 0, 1, BLUE], enemy: [.24, .28, 8, 0, 1, RED], turret: [.26, .4, 10, 0, 3, BLUE], tank: [1.5, 2.4, 160, 12, 26, FIRE]};

const SCREEN = `vec4 enc(vec3 c) { return linearToOutputTexel(vec4(c, 1.)); }`;

let pictures = null;  // painted once, used in every place

export function createFx(ctx) {
  const {scene, renderer, L = {}} = ctx, W = ctx.W || {}, U = W.uniforms;
  if (!U) throw new Error('fx needs ctx.W from loadWorld');
  const lightU = {uLp: U.uLp, uLc: U.uLc, uLn: U.uLn, uDark: U.uDark, uDarkOn: U.uDarkOn, uBoxMin: U.uBoxMin, uBoxMax: U.uBoxMax, uExpo: U.uExpo, uFog: U.uFog, uFogC: U.uFogC, uSat: U.uSat, uRain: U.uRain, uFlash: U.uFlash, uFlashD: U.uFlashD}, time = {value: 0};
  const floors = L.floors || {dock: 0, arena: -.6, dock_edge_z: -1.2}, floorAt = z => z > floors.dock_edge_z ? floors.dock : floors.arena, ground = (x, z) => { const y = ctx.groundY ? ctx.groundY(x, z) : floorAt(z); return Number.isFinite(y) ? y : 0; };
  const outdoors = L.env?.box === null || (L.stage && L.stage !== 'warehouse'), sun = ok(V(...(L.sun?.dir || [NaN]))) ? V(...L.sun.dir).normalize() : null;
  const wind = V(.9, 0, .35);
  if (!pictures) {
  const dice = new THREE.Data3DTexture(Uint8Array.from({length: 32768}, () => R() * 256), 32, 32, 32);
  dice.format = THREE.RedFormat; dice.wrapS = dice.wrapT = dice.wrapR = THREE.RepeatWrapping; dice.minFilter = dice.magFilter = THREE.LinearFilter; dice.needsUpdate = true;
  pictures = {sprites: atlas(renderer, SPRITES, 2048, dice), marks: atlas(renderer, MARKS, 2048, dice)}; dice.dispose();
  }
  const {sprites, marks} = pictures, noise = U.uNoise?.value || noiseTexture();
  const group = new THREE.Group(); group.name = 'fx'; scene.add(group);
  // robots and guns are not baked: the room's bounce, and the two strongest effect lights
  const lamps3 = [new THREE.PointLight(0xffffff, 0, 8, 2), new THREE.PointLight(0xffffff, 0, 8, 2)];
  const bounce = new THREE.HemisphereLight(0xfff0dc, 0x6b5a48, 1.1), made = [];
  if (outdoors) bounce.color.set(0xffffff);
  const day = sun ? new THREE.DirectionalLight(new THREE.Color(...(Array.isArray(L.sun.color) ? L.sun.color : [1, .93, .82])), 1) : null, dayPower = clamp((L.sun?.energy || 3) * .55, .2, 2.5); if (day) { day.position.copy(sun).multiplyScalar(50); scene.add(day); }
  scene.add(...lamps3, bounce);
  let Q = 1, level = 2;
  const head = ctx.head || V();

  // one instanced family: a shape, a buffer of `stride` numbers per piece, a shader
  function family(name, shape, max, stride, opts, uniforms, vertexShader, fragmentShader, order) {
    const g = new THREE.InstancedBufferGeometry(); g.index = shape.index; for (const k of ['position', 'normal', 'uv', 'part']) if (shape.attributes[k]) g.setAttribute(k, shape.attributes[k]);
    const data = new Float32Array(max * stride), buffer = new THREE.InstancedInterleavedBuffer(data, stride, 1).setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < stride / 4; i++) g.setAttribute('i' + 'ABCDE'[i], new THREE.InterleavedBufferAttribute(buffer, 4, i * 4));
    g.instanceCount = 0;
    const m = new THREE.ShaderMaterial({name: 'fx_' + name, uniforms: {...lightU, time, ...uniforms}, vertexShader, fragmentShader, ...opts}); m.toneMapped = false;
    const mesh = new THREE.Mesh(g, m); mesh.name = name; mesh.frustumCulled = false; mesh.renderOrder = order; mesh.matrixAutoUpdate = false; mesh.raycast = () => {};
    group.add(mesh);
    return {mesh, g, data, buffer, max, stride, uniforms: m.uniforms,
      upload(n) { g.instanceCount = n; if (n) { buffer.clearUpdateRanges(); buffer.addUpdateRange(0, n * stride); buffer.needsUpdate = true; } },
      touch(i) { buffer.addUpdateRange(i * stride, stride); buffer.needsUpdate = true; }};
  }
  const quad = new THREE.PlaneGeometry(1, 1), IN = n => 'attribute vec4 ' + ['iA', 'iB', 'iC', 'iD', 'iE'].slice(0, n).join(', ') + ';';
  const LAYER = {transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor};  // colour is added, alpha only covers: light and matter in one draw
  const amb = outdoors ? new THREE.Vector3(.72, .7, .68) : new THREE.Vector3(.34, .3, .25), LIT = /* glsl */`uniform vec3 uAmb; vec3 lightAt(vec3 p) { vec3 e = uAmb * uExpo / (1. + lampLoss(p) * .35) + uFlash * .4; for (int i = 0; i < uLn; i++) { vec3 l = uLp[i].xyz - p; e += uLc[i].rgb * lightFade(dot(l, l) + 1., uLp[i].w) * .1; } return e; }`;

  // ---------------------------------------------------------------- particles
  const P = family('particles', quad, MAX_P, 16, LAYER, {map: {value: sprites}, uAmb: {value: amb}}, /* glsl */`
    ${IN(4)} ${LIGHTS_GLSL} ${LIT}
    varying vec2 vQ; varying vec4 vC; varying float vSoft; flat varying vec4 vF; flat varying vec3 vL;
    void main() {
      vec3 c = iA.xyz, to = cameraPosition - c; float d = length(to), size = iA.w, a = iB.a; to /= max(d, 1e-4);
      int all = int(iD.w + .5), bits = all & 255; float ground = float(all >> 8) * .05 - 100.; float next = float(bits & 63); bool near = (bits & 64) > 0, lit = (bits & 128) > 0;
      vec3 up, right; vec2 k = position.xy; float len = dot(iD.xyz, iD.xyz);
      float thin = max(size, d * .0016); a *= size / thin; size = thin;  // never thinner than a pixel: dimmer instead, so nothing flickers
      if (len > 1e-8) { vec3 s = iD.xyz; up = s - to * dot(s, to); float l = length(up); up = l > 1e-4 ? up / l : normalize(cross(to, vec3(1., 0., .01))); right = cross(up, to); c -= s * .5; c += right * k.x * size + up * k.y * (l + size); }
      else { right = normalize(cross(vec3(0., 1., 0.), to) + vec3(1e-4, 0., 0.)); up = cross(to, right); float s = sin(iC.x), o = cos(iC.x); vec2 r = vec2(k.x * o - k.y * s, k.x * s + k.y * o) * size; c += right * r.x + up * r.y; }
      if (near) a *= smoothstep(size * .3, size * .95 + .1, d);
      vQ = k + .5; vC = vec4(iB.rgb, a); vF = vec4(floor(iC.y), next, fract(iC.y), iC.w); vSoft = near ? (c.y - ground) / (iA.w * .22) : 1.;
      vC.a *= 1. - fogAt(-to, d) * (lit ? .75 : 1.); vL = lit ? lightAt(iA.xyz) : vec3(1.); vC.rgb *= vL; vL = vec3(iC.z);
      gl_Position = a < .004 ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(c, 1.);
    }`, /* glsl */`
    uniform sampler2D map; varying vec2 vQ; varying vec4 vC; varying float vSoft; flat varying vec4 vF; flat varying vec3 vL; ${LIGHTS_GLSL} ${SCREEN}
    vec4 cell(float n) { return texture2D(map, (vec2(mod(n, 8.), floor(n / 8.)) + clamp(vQ, .006, .994)) / 8.); }
    void main() {
      vec4 t = cell(vF.x); if (vF.z > .01) t = mix(t, cell(vF.y), vF.z);
      if (vF.x > 62.5) { float w = .12 + .75 * vQ.y; t = vec4(1., 1., 0., max(0., 1. - pow((vQ.x * 2. - 1.) / w, 2.)) * vQ.y * vQ.y * smoothstep(1., .93, vQ.y)); }
      else if (vF.x == 61.) { float r = length(vQ - .5) * 2.; t = vec4(1., 1., 0., max(0., 1. - r * r)); }  // drawn by hand: a thin sprite would vanish in the small mipmaps
      float cover = t.a * vC.a * clamp(vSoft, 0., 1.);
      if (cover < .004) discard;
      vec3 c = vC.rgb * (.3 + t.g * .95);
      if (vF.w > 0.) { float h = t.r * vF.w, h3 = h * h * h; c = c * .12 + (.2 + t.g) * vec3(h3 * 6.4, h3 * h * 2.5, h3 * h3 * .9); }  // sooty at the edges, deep red, then white hot
      gl_FragColor = vec4(enc(toScreen(c)).rgb * cover, cover * (1. - vL.x));
    }`, 6);
  const S = new Float32Array(MAX_P * 20), kinds = new Array(MAX_P).fill(null), order = new Uint16Array(MAX_P), key = new Float32Array(MAX_P);  // x y z vx vy vz age life size r g b a rot spin cell seed
  let nextP = 0, alive = 0;
  function emit(k, x, y, z, vx, vy, vz, size, life, r, g, b, a, delay = 0) {
    if (!Number.isFinite(x + y + z + vx + vy + vz + size + life + r + g + b + a)) return;  // one bad number would spoil the whole sorted list
    let i = nextP;
    for (let n = 0; n < 8 && kinds[i]; n++) i = (i + 1) % MAX_P;
    nextP = (i + 1) % MAX_P; kinds[i] = k; i *= 20;
    S[i] = x; S[i + 1] = y; S[i + 2] = z; S[i + 3] = vx; S[i + 4] = vy; S[i + 5] = vz; S[i + 6] = -delay; S[i + 7] = life; S[i + 8] = size; S[i + 9] = r; S[i + 10] = g; S[i + 11] = b; S[i + 12] = a;
    S[i + 13] = k.flip ? 0 : k.lit || k.heat && k.n ? rr(-.6, .6) : R() * TAU; S[i + 14] = (k.spin || 0) * rr(-1, 1); S[i + 15] = k.cell + (k.any ? Math.floor(R() * k.any) : 0); S[i + 16] = R() * 9;
  }
  function stepParticles(dt) {
    let n = 0; const D = P.data;
    for (let j = 0, i = 0; j < MAX_P; j++, i += 20) {
      const k = kinds[j]; if (!k) continue;
      const age = S[i + 6] += dt;
      if (age >= S[i + 7]) { kinds[j] = null; continue; }
      if (age < 0) continue;
      if (!k.still) {
        const drag = Math.pow(k.drag, dt * 90); S[i + 3] *= drag; S[i + 5] *= drag; S[i + 4] = S[i + 4] * drag - k.grav * dt;
        if (k.flutter) { S[i + 3] += Math.sin(age * 7 + S[i + 16] * 5) * k.flutter * dt; S[i + 5] += Math.cos(age * 6 + S[i + 16] * 7) * k.flutter * dt; }
        S[i] += S[i + 3] * dt; S[i + 1] += S[i + 4] * dt; S[i + 2] += S[i + 5] * dt; S[i + 13] += S[i + 14] * dt;
        if (k.bounce) { const f = ground(S[i], S[i + 2]) + .008; if (S[i + 1] < f && S[i + 1] > f - .4) { S[i + 1] = f; S[i + 4] = Math.abs(S[i + 4]) * k.bounce; S[i + 3] *= .6; S[i + 5] *= .6; } }
      }
      const dx = S[i] - head.x, dy = S[i + 1] - head.y, dz = S[i + 2] - head.z; key[j] = dx * dx + dy * dy + dz * dz;
      let m = n++; while (m > 0 && key[order[m - 1]] < key[j]) { order[m] = order[m - 1]; m--; } order[m] = j;  // far ones first
    }
    for (let m = 0, o = 0; m < n; m++, o += 16) {
      const j = order[m], k = kinds[j], i = j * 20, t = S[i + 6] / S[i + 7];
      let a = S[i + 12] * (k.hold ? Math.min(1, (1 - t) * 2.6) : k.lit ? (1 - t) * (1 - t * .3) : 1 - t * t); if (k.in) a *= Math.min(1, t / k.in);
      D[o] = S[i]; D[o + 1] = S[i + 1]; D[o + 2] = S[i + 2]; D[o + 3] = S[i + 8] * (1 + (k.grow || 0) * (1 - (1 - t) * (1 - t)));
      D[o + 4] = S[i + 9]; D[o + 5] = S[i + 10]; D[o + 6] = S[i + 11]; D[o + 7] = a;
      let f = S[i + 15], nx = f;
      if (k.n) { const l = k.loops ? (t * k.loops + S[i + 16]) % 1 * k.n : t * (k.n - 1); f += l; nx = k.cell + (Math.floor(l) + 1) % k.n; }
      D[o + 8] = S[i + 13]; D[o + 9] = f; D[o + 10] = k.add || 0; D[o + 11] = k.heat || 0;
      const s = k.stretch || 0; D[o + 12] = S[i + 3] * s; D[o + 13] = S[i + 4] * s; D[o + 14] = S[i + 5] * s; D[o + 15] = nx + (k.near ? 64 : 0) + (k.lit ? 128 : 0) + (k.near ? 256 * clamp(Math.round((ground(S[i], S[i + 2]) + 100) * 20), 0, 4e4) : 0);  // the ground under it goes along, so smoke meets it softly
    }
    alive = n; P.upload(n);
  }

  // ---------------------------------------------------------------- chips: small solid pieces that bounce
  const rock = new THREE.IcosahedronGeometry(.5, 0); { const a = rock.attributes.position, h = {}; for (let i = 0; i < a.count; i++) { const k = a.getX(i).toFixed(3) + a.getY(i).toFixed(3) + a.getZ(i).toFixed(3), s = h[k] ??= rr(.55, 1.15); a.setXYZ(i, a.getX(i) * s, a.getY(i) * s, a.getZ(i) * s); } rock.computeVertexNormals(); }
  const C = family('chips', rock, MAX_CHIPS, 16, {}, {uEnv: U.uEnv, uAmb: {value: amb}}, /* glsl */`
    ${IN(4)} ${LIGHTS_GLSL} ${LIT} varying vec3 vC, vN, vP; varying float vG;
    vec3 turn(vec3 v, vec4 q) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
    void main() { vec3 n = turn(normalize(normal / max(iD.xyz, vec3(.05))), iB), p = turn(position * iD.xyz * iA.w, iB) + iA.xyz; vN = n; vP = p; vG = iC.w; vC = iC.rgb * lightAt(p) * (1.25 + n.y * .75); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`, /* glsl */`
    uniform samplerCube uEnv; varying vec3 vC, vN, vP; varying float vG; ${LIGHTS_GLSL} ${SCREEN}
    void main() { vec3 c = vC; if (vG > 0.) { vec3 V = normalize(vP - cameraPosition), N = normalize(vN); float f = pow(1. - abs(dot(N, V)), 3.); c = c * .7 + textureLod(uEnv, reflect(V, N), 1.5).rgb * (.45 + f) * vG + vec3(.02, .05, .055); } vec3 way = vP - cameraPosition; float d = length(way); gl_FragColor = enc(mix(graded(toScreen(c)), uFogC, fogAt(way / d, d))); }`, 0);
  const CS = Array.from({length: MAX_CHIPS}, () => ({t: 0, p: V(), v: V(), q: new THREE.Quaternion(), w: V(), rest: false})), dq = new THREE.Quaternion(), ax = V(); let nextC = 0;
  function chip(p, vx, vy, vz, size, r, g, b, long = 1, glass = 0) {
    const i = nextC, c = CS[i], o = i * 16, D = C.data; nextC = (nextC + 1) % MAX_CHIPS;
    c.t = c.life = rr(1.6, 3.4); c.p.copy(p); c.v.set(vx, vy, vz); c.q.set(R() - .5, R() - .5, R() - .5, R() - .5).normalize(); c.w.set(R() - .5, R() - .5, R() - .5).multiplyScalar(50); c.size = size; c.rest = false;
    const s = rr(.7, 1.15); D[o + 8] = r * s; D[o + 9] = g * s; D[o + 10] = b * s; D[o + 11] = glass; c.long = long;
  }
  const chipOut = {n: 0};
  function stepChips(dt) {
    let n = 0; const D = C.data;
    for (let i = 0; i < MAX_CHIPS; i++) {
      const c = CS[i], o = i * 16; if (c.t <= 0) { D[o + 3] = 0; continue; }
      c.t -= dt; n = i + 1;
      if (!c.rest) {
        c.v.y -= 9.8 * dt; c.p.addScaledVector(c.v, dt);
        const a = c.w.length() * dt; if (a > 1e-5) c.q.premultiply(dq.setFromAxisAngle(ax.copy(c.w).normalize(), a)).normalize();
        const f = ground(c.p.x, c.p.z) + c.size * .2;
        if (c.p.y < f && c.p.y > f - .45) { c.p.y = f; c.v.y *= -.35; c.v.x *= .6; c.v.z *= .6; c.w.multiplyScalar(.5); if (Math.abs(c.v.y) < .25) c.rest = true; }
      }
      D[o] = c.p.x; D[o + 1] = c.p.y; D[o + 2] = c.p.z; D[o + 3] = c.size * Math.min(1, c.t * 4);
      D[o + 4] = c.q.x; D[o + 5] = c.q.y; D[o + 6] = c.q.z; D[o + 7] = c.q.w; D[o + 12] = c.long > 1 ? c.long : 1; D[o + 13] = c.long < 1 ? c.long : c.long > 1 ? .5 : 1; D[o + 14] = c.long > 1 ? .7 : 1; D[o + 15] = 0;
    }
    if (n || chipOut.n) C.upload(n); chipOut.n = n;
  }

  // ---------------------------------------------------------------- decals. The mark multiplies what is under it (x2), so it takes the light of its place by itself
  const markV = /* glsl */`
    ${IN(4)} varying vec2 vQ; varying vec4 vC; varying vec3 vT, vB, vN, vP; flat varying vec2 vK;
    void main() {
      vec3 n = iB.xyz, h = abs(n.y) > .95 ? vec3(1., 0., 0.) : vec3(0., 1., 0.), r = normalize(cross(h, n)), u = cross(n, r); float s = sin(iB.w), c = cos(iB.w);
      vT = r * c + u * s; vB = u * c - r * s; vN = n; vQ = position.xy + .5; vC = iC; vK = iD.xy;
      vP = iA.xyz + (vT * position.x * iD.z + vB * position.y) * iA.w + n * .0025; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.);
    }`;
  const markF = glass => /* glsl */`
    uniform sampler2D map; uniform samplerCube uEnv; varying vec2 vQ; varying vec4 vC; varying vec3 vT, vB, vN, vP; flat varying vec2 vK; ${LIGHTS_GLSL} ${SCREEN}
    void main() {
      vec4 t = texture2D(map, (vec2(mod(vK.x, 8.), floor(vK.x / 8.)) + clamp(vQ, .004, .996)) / 8.); float cover = t.a * vC.a; if (cover < .01) discard;
      vec2 g = t.rg * 2. - 1.; vec3 N = normalize(normalize(vN) + (normalize(vT) * g.x + normalize(vB) * g.y) * 1.3), V = normalize(cameraPosition - vP), key = vec3(.27, .89, .37);
      ${glass ? `vec3 e = textureLod(uEnv, reflect(-V, N), 2.).rgb; gl_FragColor = vec4(enc(toScreen(vC.rgb * (.22 + e * .8))).rgb * cover, cover * .8);`
    : `float shade = 1. + (dot(N, key) - dot(normalize(vN), key)) * 1.5, v = t.b;
      vec3 c = v < .5 ? v * vec3(1.06, 1., .9) : mix(vec3(.5), vC.rgb, (v - .5) * 2.);
      if (vK.y > 1.5) { vec3 e = toScreen(textureLod(uEnv, reflect(-V, N), 1.).rgb); float f = .2 + .8 * pow(1. - max(dot(N, V), 0.), 3.); c = .1 + vC.rgb * .3 + e * f * 1.5; }
      else c = c * shade + vK.y * step(.6, v) * pow(max(0., dot(N, normalize(key + V))), 24.);
      cover *= 1. - fogAt(-V, distance(cameraPosition, vP)); gl_FragColor = vec4(mix(vec3(.5), clamp(c, 0., 1.), cover), 1.);`}
    }`;
  const OFFSET = {transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6};
  function markFamily(name, max, opts, glass, ord) {
    const F = family(name, quad, max, 16, {...OFFSET, ...opts}, {map: {value: marks}, uEnv: U.uEnv}, markV, markF(glass), ord);
    F.next = 0; F.items = Array.from({length: max}, () => ({prop: null, p: V(), n: V(), size: 0, grow: 0, t: 0})); return F;
  }
  const M = markFamily('decals', MAX_DECALS, {blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor}, false, 2);
  const X = markFamily('cracks', MAX_CRACKS, {...LAYER}, true, 3);
  const inv = new THREE.Matrix4(), nm = new THREE.Matrix3(), _p = V(), _n = V(), _d = V(), _t = V(), _b = V(), _a = V();
  function decal(F, cell, p, n, size, angle, tint, alpha, gloss = 0, aspect = 1, prop = null, grow = 0) {
    if (!Number.isFinite(p.x + p.y + p.z + n.x + n.y + n.z + size + angle + tint[0] + tint[1] + tint[2])) return;
    const i = F.next, it = F.items[i], o = i * 16, D = F.data; F.next = (i + 1) % F.max;
    D[o] = p.x; D[o + 1] = p.y; D[o + 2] = p.z; D[o + 3] = grow ? size * .15 : size; D[o + 4] = n.x; D[o + 5] = n.y; D[o + 6] = n.z; D[o + 7] = angle; D[o + 8] = tint[0]; D[o + 9] = tint[1]; D[o + 10] = tint[2]; D[o + 11] = alpha; D[o + 12] = cell; D[o + 13] = gloss; D[o + 14] = aspect;
    it.prop = prop?.matrix && Math.abs(prop.matrix.determinant()) > 1e-9 ? prop : null; it.size = size; it.grow = grow; it.t = 0;
    if (it.prop) { inv.copy(prop.matrix).invert(); it.p.copy(p).applyMatrix4(inv); it.n.copy(n).transformDirection(inv); }
    F.g.instanceCount = Math.max(F.g.instanceCount, i + 1); F.touch(i);
  }
  function stepDecals(F, dt) {
    for (let i = 0; i < F.g.instanceCount; i++) {
      const it = F.items[i], o = i * 16, D = F.data;
      if (it.grow) { it.t += dt; const k = Math.min(1, it.t / it.grow); D[o + 3] = it.size * (.15 + .85 * (1 - (1 - k) * (1 - k))); F.touch(i); if (k === 1) it.grow = 0; }
      if (!it.prop) continue;
      if (it.prop.live === false || it.prop.visible === false) { it.prop = null; D[o + 3] = 0; F.touch(i); continue; }
      _p.copy(it.p).applyMatrix4(it.prop.matrix);
      _n.copy(it.n).transformDirection(it.prop.matrix);
      if (Math.abs(_p.x - D[o]) + Math.abs(_p.y - D[o + 1]) + Math.abs(_p.z - D[o + 2]) + Math.abs(_n.x - D[o + 4]) + Math.abs(_n.y - D[o + 5]) + Math.abs(_n.z - D[o + 6]) < 2e-4) continue;
      D[o] = _p.x; D[o + 1] = _p.y; D[o + 2] = _p.z; D[o + 4] = _n.x; D[o + 5] = _n.y; D[o + 6] = _n.z; F.touch(i);
    }
  }
  function forget(prop) { for (const F of [M, X]) for (let i = 0; i < F.max; i++) if (F.items[i].prop === prop) { F.items[i].prop = null; F.data[i * 16 + 3] = 0; F.touch(i); } }

  // ---------------------------------------------------------------- ribbons: tracers, beams, bolts. A glowing line that is a glowing dot when seen from its end
  const B = family('ribbons', quad, MAX_TRACERS * 2 + MAX_BEAMS + MAX_BOLTS * 2, 12, {...LAYER, blendDst: THREE.OneFactor}, {}, /* glsl */`
    ${IN(3)} ${LIGHTS_GLSL} varying vec2 vQ; varying vec4 vC; flat varying vec2 vS;
    void main() {
      vec3 a = iA.xyz, b = iB.xyz, m = position.y < 0. ? a : b, to = normalize(cameraPosition - m), ax = b - a, al = ax - to * dot(ax, to); float l = length(al), d = distance(cameraPosition, m);
      float w = max(iA.w, d * .0022), k = iA.w / w; al = l > 1e-4 ? al / l : normalize(cross(to, vec3(.01, 0., 1.))); vec3 side = cross(al, to);
      vQ = vec2(position.x * 2., position.y < 0. ? -1. : l / w + 1.); vS = vec2(l / w, iC.w); vC = vec4(iC.rgb, iB.w * k * smoothstep(.05, .35, d) * (1. - .8 * fogAt(-to, d)));
      gl_Position = projectionMatrix * viewMatrix * vec4(m + side * position.x * 2. * w + al * (position.y < 0. ? -w : w), 1.);
    }`, /* glsl */`
    varying vec2 vQ; varying vec4 vC; flat varying vec2 vS; ${LIGHTS_GLSL} ${SCREEN}
    void main() { float y = vQ.y - clamp(vQ.y, 0., vS.x), r = length(vec2(vQ.x, y)); if (r > 1.) discard; float t = vS.x > 0. ? clamp(vQ.y / vS.x, 0., 1.) : 1., halo = pow(1. - r, 2.2), core = smoothstep(.34, .12, r);
      float tail = mix(1., t * t, vS.y); vec3 c = (vC.rgb * halo * 1.6 + mix(vC.rgb, vec3(1.), .8) * core * 3.) * tail * vC.a; gl_FragColor = vec4(enc(toScreen(c)).rgb, 0.); }`, 5);
  const tracers = Array.from({length: MAX_TRACERS}, () => ({t: 9, a: V(), b: V(), len: 0, c: FIRE})), beams = new Map(); let nextT = 0, boltList = null;
  let nB = 0;
  function ribbon(ax, ay, az, bx, by, bz, w, r, g, b, a, tail) { if (nB >= B.max) return; const o = nB++ * 12, D = B.data; D[o] = ax; D[o + 1] = ay; D[o + 2] = az; D[o + 3] = w; D[o + 4] = bx; D[o + 5] = by; D[o + 6] = bz; D[o + 7] = a; D[o + 8] = r; D[o + 9] = g; D[o + 10] = b; D[o + 11] = tail; }
  const SPEED = 190, STREAK = 4.5;
  function stepRibbons(dt) {
    nB = 0;
    for (const T of tracers) {
      if (T.t > T.end) continue;
      T.t += dt; const h = Math.min(T.len, T.t * SPEED), s = Math.max(0, T.t * SPEED - Math.min(STREAK, T.len * .6)), inL = 1 / Math.max(T.len, .001), c = T.c;
      _a.lerpVectors(T.a, T.b, Math.min(1, s * inL)); _b.lerpVectors(T.a, T.b, h * inL);
      if (s < T.len) ribbon(_a.x, _a.y, _a.z, _b.x, _b.y, _b.z, .016, c[0], c[1], c[2], 1, 1);
      ribbon(T.a.x, T.a.y, T.a.z, _b.x, _b.y, _b.z, .006, c[0] * .5 + .2, c[1] * .5 + .2, c[2] * .5 + .2, .16 * (1 - T.t / T.end), 0);  // the air stays disturbed for a moment
    }
    for (const b of beams.values()) if (b.on) ribbon(b.a.x, b.a.y, b.a.z, b.b.x, b.b.y, b.b.z, b.w, b.c[0], b.c[1], b.c[2], .75 + .12 * Math.sin(time.value * 60), 0);
    if (boltList) {
      let n = 0;
      for (const b of boltList) {
        const p = b?.p || b?.pos; if (!ok(p) || b.dead || b.alive === false || n++ >= MAX_BOLTS) continue;
        const v = b.v || b.vel || b.dir, r = b.kind && b.kind !== 'bolt' ? .06 : .042,  // b.r is how near a bullet must pass, not what one sees
           c = b.team === 'ally' || b.team === 'player' ? BLUE : RED; _d.copy(ok(v) ? v : UP).normalize();
        const flick = 1 + .15 * Math.sin(time.value * 50 + n * 2);
        ribbon(p.x - _d.x * r * 9, p.y - _d.y * r * 9, p.z - _d.z * r * 9, p.x, p.y, p.z, r * 1.5 * flick, c[0], c[1], c[2], .8, 1);
        ribbon(p.x - _d.x * r * .8, p.y - _d.y * r * .8, p.z - _d.z * r * .8, p.x, p.y, p.z, r * 2.6 * flick, c[0], c[1], c[2], 1, 0);
      }
    }
    B.upload(nB);
  }

  // ---------------------------------------------------------------- soft shadows under props and robots
  const PROP_SHADOWS = Math.max(64, (L.props || []).length), RUBBLE_SHADOWS = 96;  // one for every chunk of physics.js
  const H = family('shadows', quad.clone().rotateX(-Math.PI / 2), PROP_SHADOWS + UNIT_SHADOWS + RUBBLE_SHADOWS, 8, {...OFFSET, blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneMinusSrcAlphaFactor}, {}, /* glsl */`
    ${IN(2)} ${LIGHTS_GLSL} varying vec2 vQ; flat varying vec4 vS;
    void main() { vec3 way = iA.xyz - cameraPosition; float far = length(way), soft = .06 + iB.w; vec2 half_ = iB.xy * .5 + soft; vQ = position.xz * 2. * half_; vS = vec4(iB.xy * .5, soft, iA.w * (1. - fogAt(way / far, far))); float tilt = floor((iB.z + 5.) / 10.), yaw = iB.z - tilt * 10., s = sin(yaw), c = cos(yaw);  // the slope along it rides in the tens of the yaw
      gl_Position = iA.w < .01 ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(iA.xyz + vec3(vQ.x * c + vQ.y * s, .004 + vQ.y * tilt * .02, -vQ.x * s + vQ.y * c), 1.); }`, /* glsl */`
    varying vec2 vQ; flat varying vec4 vS;
    void main() { vec2 e = 1. - smoothstep(vS.xy - vS.z, vS.xy + vS.z, abs(vQ)); vec2 c = 1. - smoothstep(vec2(0.), vS.xy + vS.z * .5, abs(vQ)); gl_FragColor = vec4(0., 0., 0., vS.w * e.x * e.y * (.72 + .28 * c.x * c.y)); }`, 1);
  H.g.instanceCount = H.max;
  let shadowsLive = false;
  function contact(i, x, y, z, sx, sz, yaw = 0, strength = 1, soft = .03 + .14 * (1 - strength)) {  // strength 1 = lies on the floor
    if (!(i >= 0 && i < H.max) || !Number.isFinite(x + y + z + sx + sz + yaw + strength)) return;
    const o = i * 8, D = H.data; D[o] = x; D[o + 1] = y; D[o + 2] = z; D[o + 3] = clamp(strength, 0, 1) * .68; D[o + 4] = sx; D[o + 5] = sz; D[o + 6] = yaw; D[o + 7] = soft; H.buffer.needsUpdate = true; shadowsLive = true;
  }

  // ---------------------------------------------------------------- light one can see: shafts under the lamps and through the windows, dust, the order marker
  const lampList = (L.lamps || []).filter(l => Array.isArray(l.p) && l.p[1] > 2.2 && l.p[2] > -15.6 && (l.energy || 0) >= 50).slice(0, 13);  // only lamps that hang high enough to have a shaft
  const windows = L.windows || (outdoors ? [] : [[9.9, 5, -3.5], [9.9, 5, -7.5], [9.9, 5, -11.5]]), WIN = V(-.73, -.67, .13).normalize();
  const F = family('shafts', quad, Math.max(1, lampList.length + windows.length), 16, {...LAYER, blendDst: THREE.OneFactor, side: THREE.DoubleSide}, {uNoise: {value: noise}}, /* glsl */`
    ${IN(4)} ${LIGHTS_GLSL} uniform float time; varying vec3 vQ; varying vec3 vC, vP; flat varying float vW;
    void main() { vec3 a = iA.xyz, b = iB.xyz, ax = normalize(b - a); float t = position.y + .5; vec3 m = mix(a, b, t), side = normalize(cross(ax, cameraPosition - m) + vec3(1e-4)); float w = mix(iA.w, iB.w, t), k = clamp(dot(cameraPosition - a, ax) / distance(a, b), 0., 1.);
      float off = length(cameraPosition - mix(a, b, k)), wide = mix(iA.w, iB.w, k); vC = iC.rgb * iC.w * min(vec3(1.), uExpo) * (1. - .85 * fogAt(normalize(m - cameraPosition), distance(m, cameraPosition))) * smoothstep(wide * .4, wide * 1.3 + .3, off) * smoothstep(.15, .5, length(cross(ax, normalize(cameraPosition - m))));
      vP = m + side * position.x * 2. * w; vQ = vec3(position.x * 2. * w, t, w); vW = iD.x; gl_Position = dot(vC, vC) < 1e-7 ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(vP, 1.); }`, /* glsl */`
    uniform sampler2D uNoise; uniform float time; varying vec3 vQ; varying vec3 vC, vP; flat varying float vW;
    void main() { float x = vQ.x / vQ.z, e = max(0., 1. - x * x), n = texture2D(uNoise, vec2(vP.x + vP.z, vP.y) * .16 + time * vec2(.006, -.004)).g; float v = e * e * (.55 + .9 * n) * (vW > .5 ? smoothstep(0., .1, vQ.y) * (1. - vQ.y) : (1. - vQ.y) * (1. - vQ.y)); gl_FragColor = vec4(vC * v, 0.); }`, 4);
  // a glow round every lamp that is on: the air itself lights up, as round a real street lamp at dusk. By daylight none
  const glowList = sun && (L.sun.energy || 0) > 1 ? [] : (L.lamps || []).filter(l => Array.isArray(l.p) && (l.energy || 0) >= 40);
  const G = family('halos', quad, Math.max(1, glowList.length), 8, {...LAYER, blendDst: THREE.OneFactor}, {}, /* glsl */`
    ${IN(2)} ${LIGHTS_GLSL} varying vec2 vQ; flat varying vec3 vC;
    void main() { vec3 to = cameraPosition - iA.xyz; float d = length(to), r = iA.w * (1. + uRain * .7 + uFog.z * .5); to /= max(d, 1e-4);
      vec3 right = normalize(cross(vec3(0., 1., 0.), to) + vec3(1e-4, 0., 0.)), up = cross(to, right);
      vQ = position.xy * 2.; float e = min(1., uExpo.g); vC = iB.rgb * iB.w * e * e * (1. - .6 * fogAt(-to, d)) * smoothstep(.8, 3., d);
      gl_Position = dot(vC, vC) < 1e-6 ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(iA.xyz + to * min(.5, d * .4) + (right * vQ.x + up * vQ.y) * r, 1.); }`, /* glsl */`
    varying vec2 vQ; flat varying vec3 vC; ${LIGHTS_GLSL} ${SCREEN}
    void main() { float r = length(vQ); if (r > 1.) discard; float a = 1. - r, core = max(0., 1. - r * 5.); gl_FragColor = vec4(enc(toScreen(vC * (a * a * .42 + core * core * 1.8))).rgb, 0.); }`, 4);
  function drawHalos() {
    let i = 0;
    for (const l of glowList) { const m = Math.max(...l.color, .01), big = l.energy >= 500; G.data.set([...l.p, big ? outdoors ? 1.3 : .8 : .45, ...l.color.map(c => c / m), l.out || lampOff.has(l) ? 0 : big ? outdoors ? 1.1 : .4 : .35], i++ * 8); }  // under a roof the air is clearer
    G.buffer.needsUpdate = true; G.g.instanceCount = i;
  }
  function drawShafts() {
    let i = 0;
    const put = (a, b, wa, wb, c, k, win) => { F.data.set([...a, wa, ...b, wb, ...c, k, win, 0, 0, 0], i++ * 16); };
    for (const l of lampList) { const m = Math.max(...l.color, .01), h = Math.min(4.2, l.p[1] + .6); put(l.p, [l.p[0], l.p[1] - h, l.p[2]], .16, h * .42, l.color.map(c => c / m), l.out ? 0 : clamp((l.energy || 100) / 1900, .25, 1) * .3, 0); }
    for (const w of windows) put(w, [w[0] + WIN.x * 8, w[1] + WIN.y * 8, w[2] + WIN.z * 8], .75, 1.15, [.42, .6, 1], .75, 1);
    F.buffer.needsUpdate = true; F.g.instanceCount = i;
  }
  const lampOff = new Set();
  const motes = family('dust', quad, 220, 4, {...LAYER, blendDst: THREE.OneFactor}, {win: {value: [0, 1, 2].map(i => windows[i] ? V(...windows[i]) : V(0, -1e4, 0))}, winDir: {value: WIN}}, /* glsl */`
    ${IN(1)} ${LIGHTS_GLSL} uniform float time; uniform vec3 win[3], winDir; varying vec2 vQ; varying vec3 vC;
    void main() { vec3 box = vec3(7., 3.6, 7.), p = iA.xyz * box + time * vec3(.05, -.03, .035) + vec3(sin(time * .4 + iA.w * 40.), sin(time * .3 + iA.w * 70.), cos(time * .35 + iA.w * 20.)) * .12;
      p = mod(p - cameraPosition, box) - box * .5 + cameraPosition; vec3 to = cameraPosition - p; float d = length(to); to /= d;
      float beam = 0.; for (int i = 0; i < 3; i++) { vec3 q = p - win[i]; float k = dot(q, winDir); beam = max(beam, smoothstep(1.1, .4, length(q - winDir * k)) * step(0., k)); }
      float s = .0022 + .0028 * iA.w, w = max(s, d * .0013), a = (s / w) * smoothstep(.3, .8, d) * smoothstep(3.4, 2., d) * (.5 + .5 * sin(time * (.6 + iA.w) + iA.w * 50.)); a *= a < 0. ? 0. : .22 + beam * .9;
      vec3 r = normalize(cross(vec3(0., 1., 0.), to)), u = cross(to, r); vC = mix(vec3(.55, .42, .28), vec3(.5, .7, 1.), beam) * a / (1. + lampLoss(p)); vQ = position.xy * 2.; gl_Position = projectionMatrix * viewMatrix * vec4(p + (r * position.x + u * position.y) * w * 2., 1.); }`, /* glsl */`
    varying vec2 vQ; varying vec3 vC; void main() { gl_FragColor = vec4(vC * max(0., 1. - dot(vQ, vQ)), 0.); }`, 4);
  for (let i = 0; i < motes.data.length; i++) motes.data[i] = R(); motes.buffer.needsUpdate = true;

  // the order marker: rings on the floor, a column of light, falling arrows
  const holoGeo = (() => { const part = (g, n) => { g = g.toNonIndexed(); g.setAttribute('part', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(n), 1)); return g; };
    const a = part(new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2).translate(0, .012, 0), 0), b = part(new THREE.CylinderGeometry(.42, .42, 1.25, 40, 1, true).translate(0, .64, 0), 1), g = new THREE.BufferGeometry();
    for (const k of ['position', 'uv', 'part']) { const x = a.attributes[k], y = b.attributes[k], d = new Float32Array(x.array.length + y.array.length); d.set(x.array); d.set(y.array, x.array.length); g.setAttribute(k, new THREE.BufferAttribute(d, x.itemSize)); } return g; })();
  const O = family('marker', holoGeo, 1, 8, {...LAYER, blendDst: THREE.OneFactor, side: THREE.DoubleSide}, {}, /* glsl */`
    ${IN(2)} attribute float part; uniform float time; varying vec2 vQ; varying vec3 vC; flat varying float vPart; void main() { vQ = uv; vPart = part; vC = iB.rgb * iB.w; float s = mix(.6, 1., iA.w); gl_Position = projectionMatrix * viewMatrix * vec4(position * vec3(s, iA.w, s) + iA.xyz, 1.); }`, /* glsl */`
    uniform float time; varying vec2 vQ; varying vec3 vC; flat varying float vPart;
    void main() { float v; if (vPart < .5) { vec2 p = (vQ - .5) * 2.; float r = length(p), a = atan(p.y, p.x), w = fwidth(r) * 1.2; v = smoothstep(.025 + w, .012, abs(r - .56)) + smoothstep(.02 + w, .008, abs(r - .8)) * step(.35, fract(a * .9549 + time * .25)) * .8; v += smoothstep(.02 + w, 0., abs(r - fract(time * .5) * .9)) * (1. - fract(time * .5)) * .6 + exp(-r * r * 30.) * .8 + exp(-r * r * 5.) * .12; v *= smoothstep(1., .9, r); }
      else { float y = vQ.y, c = fract(vQ.x * 6.) - .5, k = fract(y * 2.6 + time * .8 - abs(c) * .55); v = pow(1. - y, 2.2) * (.16 + .1 * step(.5, fract(y * 46. - time * 2.))) + smoothstep(.0, .06, k) * smoothstep(.2, .14, k) * step(abs(c), .3) * (1. - y) * .7; }
      gl_FragColor = vec4(vC * v, 0.); }`, 5);
  let markerOn = 0, markerWant = 0;
  function marker(p, color) { markerWant = ok(p) ? 1 : 0; if (!markerWant) return; const c = rgb(color ?? 0x4fb4ff); O.data[0] = p.x; O.data[1] = p.y; O.data[2] = p.z; O.data[4] = c[0]; O.data[5] = c[1]; O.data[6] = c[2]; O.data[7] = 1; }
  // for console_screen: a picture that floats in light. map: any texture (white on black is best)
  function hologram(map, color = 0x59b8ff) {
    const m = new THREE.ShaderMaterial({name: 'hologram', uniforms: {time, map: {value: map || null}, on: {value: map ? 1 : 0}, color: {value: new THREE.Color(color)}, power: {value: 1}}, ...LAYER, side: THREE.DoubleSide,
      vertexShader: 'varying vec2 vQ; varying vec3 vN, vV; void main() { vQ = uv; vec4 w = modelMatrix * vec4(position, 1.); vN = mat3(modelMatrix) * normal; vV = cameraPosition - w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */`uniform sampler2D map; uniform vec3 color; uniform float time, on, power; varying vec2 vQ; varying vec3 vN, vV; ${SCREEN}
        void main() { vec2 q = vQ; q.x += step(.985, fract(sin(floor(q.y * 40.) + floor(time * 9.) * 7.7) * 437.5)) * .01; vec3 t = on > .5 ? texture2D(map, q).rgb : vec3(0.); vec2 e = min(vQ, 1. - vQ); float edge = smoothstep(0., .04, min(e.x, e.y));
          float line = .86 + .14 * sin(vQ.y * 420. - time * 5.), sweep = exp(-pow((fract(vQ.y + time * .13) - .5) * 14., 2.)) * .12, f = 1. - abs(dot(normalize(vN), normalize(vV)));
          vec3 c = (t * 1.05 + color * (.06 + sweep + f * .1)) * line * (.96 + .04 * sin(time * 47.)) + color * (1. - smoothstep(0., .012, abs(min(e.x, e.y) - .015))) * .5; gl_FragColor = vec4(enc(c * power).rgb * edge, .55 * edge * power); }`});
    m.toneMapped = false; made.push(m); return m;
  }

  // ---------------------------------------------------------------- lights that come and go
  const _c = new THREE.Color(), _rgb = [1, 1, 1];
  function rgb(c) { if (Array.isArray(c) && Number.isFinite(c[0] + c[1] + c[2])) return c; if (!c?.isColor) c = _c.set(Number.isFinite(c) || typeof c === 'string' ? c : 0xffffff); _rgb[0] = c.r; _rgb[1] = c.g; _rgb[2] = c.b; return _rgb; }
  const lights = Array.from({length: SLOTS}, () => ({p: V(), r: 0, g: 0, b: 0, I: 0, now: 0, rad: 1, t: 0, max: 1, flick: 0})), byPower = [...lights];
  function light(p, color, intensity = 10, radius = 6, seconds = .1, flick = 0) {
    if (!ok(p) || !Number.isFinite(intensity) || !(radius > 0) || !(seconds > 0)) return;
    let s = lights[0]; for (const l of lights) { if (l.t <= 0) { s = l; break; } if (Math.abs(l.now) < Math.abs(s.now)) s = l; }
    const c = rgb(color); s.p.copy(p); s.r = c[0]; s.g = c[1]; s.b = c[2]; s.I = s.now = intensity; s.rad = radius; s.t = s.max = seconds; s.flick = flick;
  }
  const stronger = (a, b) => Math.abs(b.now) - Math.abs(a.now);
  function stepLights(dt) {
    for (const l of lights) { if (l.t <= 0) { l.now = 0; continue; } const k = l.t / l.max; l.now = l.I * (l.flick ? Math.min(1, k * 4) * (1 - l.flick * R()) : k * k); l.t -= dt; }
    byPower.sort(stronger); let n = 0;
    const max = level === 0 ? 2 : MAX_LIGHTS;
    for (; n < max && byPower[n].now; n++) { const l = byPower[n]; U.uLp.value[n].set(l.p.x, l.p.y, l.p.z, l.rad); U.uLc.value[n].set(l.r * l.now, l.g * l.now, l.b * l.now, 0); }
    U.uLn.value = n;
    for (let i = 0; i < 2; i++) { const l = byPower[i], q = lamps3[i]; q.intensity = Math.max(0, l.now); if (l.now > 0) { q.position.copy(l.p); q.color.setRGB(l.r, l.g, l.b); q.distance = l.rad; } }
  }

  // ---------------------------------------------------------------- the effects
  const count = n => { n *= Q; return Math.floor(n) + (R() < n % 1 ? 1 : 0); };
  const spread = (n, k) => _d.set(R() - .5, R() - .5, R() - .5).multiplyScalar(2 * k).add(n);
  function sparks(p, n, dir, amount = 12, color = FIRE) {
    if (!ok(p)) return; _t.copy(ok(n) ? n : UP);
    if (ok(dir)) _t.addScaledVector(dir, .55).addScaledVector(ok(n) ? n : UP, -.55 * Math.min(0, dir.dot(ok(n) ? n : UP)) + .1);  // they glance off, mostly onwards
    for (let i = count(amount); i-- > 0;) { spread(_t, .75); const v = rr(1.5, 7); emit(K.spark, p.x, p.y, p.z, _d.x * v, _d.y * v + .6, _d.z * v, rr(.006, .013), rr(.18, .65), color[0] * 6, color[1] * 6, color[2] * 6, 1); }
  }
  function puffs(k, p, n, amount, size, speed, life, c, a) { for (let i = count(amount); i-- > 0;) { spread(n, .55); const v = speed * rr(.3, 1); emit(k, p.x + _d.x * size * .2, p.y + _d.y * size * .2, p.z + _d.z * size * .2, _d.x * v, _d.y * v, _d.z * v, size * rr(.7, 1.3), life * rr(.7, 1.3), c[0], c[1], c[2], a); } }
  function impact(surface, p, n, dir, power = 1, prop) {
    if (!ok(p) || !ok(n)) return; const I = IMPACT[surface] || IMPACT.concrete, k = clamp(Number.isFinite(power) ? power : 1, .2, 4), s = I.size * rr(.8, 1.2) * Math.sqrt(k);
    _a.copy(n).normalize(); if (!ok(_a) || _a.lengthSq() < .5) _a.copy(UP); const N = V0.copy(_a);
    decal(I.glass ? X : M, DECAL[I.mark] + Math.floor(R() * 4), p, N, s, I.mark === 'wood' ? rr(-.12, .12) : R() * TAU, I.tint, 1, I.mark === 'metal' || I.mark === 'paint' ? .8 : 0, 1, prop);
    for (let i = count(I.chips * k); i-- > 0;) { spread(N, .7); const v = rr(.8, 3.6); chip(p, _d.x * v, _d.y * v + rr(.2, 1.4), _d.z * v, rr(.006, .02) * (I.glass ? 1.3 : 1), I.chip[0], I.chip[1], I.chip[2], I.long, I.glass || 0); }
    puffs(K.dust, p, N, I.dust * k, .09 * Math.sqrt(k), 1.3, .7, I.puff, .42);
    if (I.hot) { sparks(p, N, dir, I.hot * k); if (I.hot > 5) { emit(K.glow, p.x + N.x * .01, p.y + N.y * .01, p.z + N.z * .01, 0, 0, 0, .13, .09, 3, 1.7, .7, .9); light(V1.copy(p).addScaledVector(N, .08), FIRE, .5, 1.6, .07); } }
  }
  const V0 = V(), V1 = V(), V2 = V(), V3 = V();
  function muzzle(p, dir, kind = 'pistol') {
    if (!ok(p) || !ok(dir)) return; const [star, cone, I, smokeN, sparkN, c] = MUZZLE[kind] || MUZZLE.pistol, s = rr(.8, 1.25), blue = c === BLUE; V2.copy(dir).normalize();
    const kStar = blue || c === RED ? K.boltStar : K.star, kCone = blue || c === RED ? K.boltCone : K.cone, h = kStar === K.star ? .1 : 2.4;
    emit(kStar, p.x, p.y, p.z, 0, 0, 0, star * s, .042, c[0] * h, c[1] * h, c[2] * h, 1); emit(K.glow, p.x, p.y, p.z, 0, 0, 0, star * 2.1, .055, c[0] * 1.2, c[1] * 1.2, c[2] * 1.2, .5);
    const l = cone * s; emit(kCone, p.x + V2.x * l, p.y + V2.y * l, p.z + V2.z * l, V2.x * l, V2.y * l, V2.z * l, l * .42, .038, c[0] * h, c[1] * h, c[2] * h, 1);
    light(V1.copy(p).addScaledVector(V2, .12), c, I, 9, .075);
    for (let i = count(smokeN); i-- > 0;) { const v = rr(.5, 1.6); emit(K.dust, p.x + V2.x * .06, p.y + V2.y * .06, p.z + V2.z * .06, V2.x * v + rr(-.12, .12), V2.y * v + rr(.02, .2), V2.z * v + rr(-.12, .12), .05 + star * .15, rr(.35, .8), .7, .68, .65, .17); }
    if (kind === 'tank') { const g = ground(p.x, p.z), X = p.x, Z = p.z; for (let i = 0; i < 3; i++) emit(K.fireball, X + V2.x * (.5 + i * .5), p.y + V2.y * (.5 + i * .5), Z + V2.z * (.5 + i * .5), V2.x * 9, V2.y * 9, V2.z * 9, .8 - i * .15, rr(.22, .4), .5, .45, .4, 1); if (p.y - g < 4) groundDust(_p.set(X + V2.x, g, Z + V2.z), 1.6); }
    for (let i = count(sparkN); i-- > 0;) { spread(V2, .16); const v = rr(4, 11); emit(K.streak, p.x, p.y, p.z, _d.x * v, _d.y * v, _d.z * v, .006, rr(.06, .16), c[0] * 6, c[1] * 6, c[2] * 6, 1); }
  }
  K.boltStar = {...K.star, heat: 0}; K.boltCone = {...K.cone, heat: 0};
  function tracer(a, b, team = 'player') {
    if (!ok(a) || !ok(b)) return; const T = tracers[nextT]; nextT = (nextT + 1) % MAX_TRACERS;
    T.a.copy(a); T.b.copy(b); T.len = Math.min(500, a.distanceTo(b)); T.t = 0; T.end = T.len / SPEED + .13; T.c = team === 'ally' ? BLUE : team === 'enemy' ? RED : team === 'boost' ? GREEN : FIRE;
  }
  function smoke(p, size = .5, amount = 5, dark = .3) { if (!ok(p)) return; for (let i = count(amount); i-- > 0;) emit(K.smoke, p.x + rr(-.2, .2) * size, p.y + rr(0, .2) * size, p.z + rr(-.2, .2) * size, rr(-.25, .25), rr(.2, .7), rr(-.25, .25), size * rr(.6, 1), rr(1.4, 2.8), dark, dark * .97, dark * .93, .5, rr(0, .25)); }
  function scorch(p, n = UP, size = 1) { if (ok(p) && ok(n)) decal(M, DECAL.scorch + Math.floor(R() * 4), p, n, size, R() * TAU, [.5, .5, .5], .95); }
  function spill(p, color = 0x20160c, size = .8) { if (!ok(p)) return; const c = rgb(color); _p.copy(p); const gy = ground(p.x, p.z); _p.y = p.y - gy < 1.5 ? gy + .002 : p.y; decal(M, DECAL.spill + Math.floor(R() * 4), _p, UP, size, R() * TAU, [clamp(c[0] * 1.6, .05, 1), clamp(c[1] * 1.6, .05, 1), clamp(c[2] * 1.6, .05, 1)], .95, 2, 1, null, 2.5); }
  function burnt(p, size) {  // soot on whatever is near
    const f = ground(p.x, p.z); if (p.y - f < 1.3 * size) { const edge = outdoors ? 9 : Math.abs(p.z - floors.dock_edge_z), s = Math.min(rr(1.7, 2.1) * size, Math.max(.4, edge * 2)); _p.set(p.x, f, p.z); scorch(_p, UP, s); if (s > 1) decal(M, DECAL.crater + Math.floor(R() * 4), _p, UP, .42 * size, R() * TAU, [.6, .59, .57], 1); }
    if (!ctx.phys?.ray) return;
    for (const d of SIDES) { let h = null; try { h = ctx.phys.ray(p, d, 1.1 * size, {props: false}); } catch { return; } if (h && ok(h.p) && ok(h.n)) scorch(h.p, h.n, 1.3 * size * (1.2 - h.t / (1.1 * size) * .7)); }
  }
  const SIDES = [V(1, 0, 0), V(-1, 0, 0), V(0, 0, 1), V(0, 0, -1)];
  function explosion(p, size = 1) {
    if (!ok(p)) return; size = clamp(Number.isFinite(size) ? size : 1, .2, 8); const few = Math.min(size, 2.5), q = V3.copy(p), s = size, close = q.distanceTo(head) < 2.2 * s ? .5 : 1, x = q.x, y = q.y, z = q.z, f = ground(x, z);
    emit(K.glow, x, y, z, 0, 0, 0, 4.2 * s, .13, 5, 3.4, 1.8, .95); emit(K.star, x, y, z, 0, 0, 0, 2.6 * s, .07, 1, 1, 1, 1); emit(K.ring, x, y, z, 0, 0, 0, .45 * s, .3, 1.1, .85, .6, .38 / Math.max(1, s * s * .6));
    for (let i = Math.max(3, count(6 * close)); i-- > 0;) emit(K.fireball, x + rr(-.28, .28) * s, y + rr(-.12, .34) * s, z + rr(-.28, .28) * s, rr(-3, 3) * s, rr(0, 3) * s, rr(-3, 3) * s, rr(1.4, 2.25) * s, rr(.75, 1.4), .16, .14, .13, 1, i * .015);
    for (let i = count(8 * close); i-- > 0;) emit(K.smoke, x + rr(-.35, .35) * s, y + rr(0, .5) * s, z + rr(-.35, .35) * s, rr(-.6, .6) * s, rr(.5, 1.3) * s, rr(-.6, .6) * s, rr(1.2, 2) * s, rr(3, 5.5), .3, .285, .27, .8, rr(.25, .7));
    if (y - f < 1.5 * s) for (let i = count(9), n = i; i-- > 0;) { const a = (i + R()) / n * TAU, v = rr(2.5, 4.5) * s; emit(K.dust, x + Math.cos(a) * .3 * s, f + .12, z + Math.sin(a) * .3 * s, Math.cos(a) * v, .15, Math.sin(a) * v, .38 * s, rr(.8, 1.5), .55, .5, .44, .38); }
    for (let i = count(46 * few); i-- > 0;) { _d.set(R() - .5, R() - .32, R() - .5).normalize(); const v = rr(3, 13) * Math.sqrt(s); emit(i % 3 ? K.spark : K.streak, x, y, z, _d.x * v, _d.y * v, _d.z * v, rr(.012, .028), rr(.45, 1.4), 9, 4, 1, 1); }
    for (let i = count(24 * few); i-- > 0;) emit(K.ember, x + rr(-.5, .5) * s, y + rr(-.2, .5) * s, z + rr(-.5, .5) * s, rr(-1.8, 1.8), rr(.4, 2.6), rr(-1.8, 1.8), rr(.01, .022), rr(1.2, 3), 8, 2.4, .4, 1, .15);
    for (let i = count(20 * few); i-- > 0;) { _d.set(R() - .5, R() * .8, R() - .5).normalize(); const v = rr(2, 8); chip(q, _d.x * v, _d.y * v, _d.z * v, rr(.015, .05), .09, .08, .07, i % 3 ? 1 : .25); }
    V1.set(x, Math.max(y + .25, f + .5), z); light(V1, [1, .62, .3], 230 * s, 15 * s ** .8, .32); light(V1, [1, .4, .12], 45 * s, 9, .95, .3);
    if (s > 2) for (let i = count(9); i-- > 0;) emit(K.column, x + rr(-.3, .3) * s, y + rr(.1, .5) * s, z + rr(-.3, .3) * s, wind.x + rr(-.5, .5), rr(1.2, 2.6) * s, wind.z + rr(-.5, .5), rr(1, 1.7) * s, rr(5, 9), .16, .15, .14, .85, rr(.3, .9));
    if (s > 1.6 && y - f < s) groundDust(_p.set(x, f, z), s * 1.6);
    burnt(q, Math.min(s, 3));
    if (y - f < s) fire(_p.set(x, f + .02, z), 2.2 * few, .35 * few);
  }
  function glass(p, n = UP) {
    if (!ok(p)) return; _t.copy(ok(n) ? n : UP); const T = V0.copy(_t);
    for (let i = count(34); i-- > 0;) { spread(T, 1); const v = rr(.5, 3.2); chip(V1.set(p.x + rr(-.09, .09), p.y + rr(-.09, .09), p.z + rr(-.09, .09)), _d.x * v, _d.y * v + .5, _d.z * v, rr(.014, .055), .6, .74, .78, .09, 1); }
    for (let i = count(14); i-- > 0;) { spread(T, .9); const v = rr(.6, 3); emit(K.spark, p.x, p.y, p.z, _d.x * v, _d.y * v + .6, _d.z * v, .006, rr(.3, .8), 1.4, 1.7, 1.9, .8); }
    puffs(K.dust, p, T, 3, .16, 1, .6, [.75, .8, .82], .25);
  }
  function debrisDust(p, size = .4) { if (ok(p)) puffs(K.dust, p, UP, 5, size, 1, 1.2, [.55, .51, .46], .4); }

  function groundDust(p, size = 1) {  // a ring that runs out over the ground: landings, cannons, big blasts
    if (!ok(p)) return; size = clamp(+size || 1, .2, 14); const x = p.x, z = p.z, c = outdoors ? [.62, .53, .42] : [.55, .51, .46];
    for (let i = count(14), n = i; i-- > 0;) { const a = (i + R()) / n * TAU, v = rr(2.2, 4) * size, X = x + Math.cos(a) * .3 * size, Z = z + Math.sin(a) * .3 * size; emit(K.dust, X, ground(X, Z) + .15, Z, Math.cos(a) * v, rr(.1, .5), Math.sin(a) * v, rr(.35, .6) * size, rr(1.2, 2.6), c[0], c[1], c[2], .42); }
  }
  const trails = new Map();
  function contrail(id, p, size = 1, dark = 0) {  // call it every frame for whatever flies: a puff each time it has moved on. No p = it is gone
    if (!ok(p)) return void trails.delete(id); const e = trails.get(id); if (!e) { if (trails.size > 63) trails.delete(trails.keys().next().value); return void trails.set(id, V().copy(p)); }
    size = clamp(+size || 1, .05, 6); const gap = 1.2 * size, d = e.distanceTo(p); if (d < gap) return; if (d > 60) return void e.copy(p);
    const n = Math.min(4, Math.floor(d / gap)), c = dark ? .12 : .95; for (let i = 1; i <= n; i++) { const k = i / n; emit(K.trail, e.x + (p.x - e.x) * k, e.y + (p.y - e.y) * k, e.z + (p.z - e.z) * k, wind.x * .3, 0, wind.z * .3, size, dark ? 2.4 : 1.8, c * 1.8, c * 1.8, c * 1.8, dark ? .75 : .7); } e.copy(p);
  }
  function firework(p, color = [1, .7, .3], size = 1) {
    if (!ok(p)) return; const c = [...rgb(color)], X = p.x, Y = p.y, Z = p.z; size = clamp(+size || 1, .2, 4);
    emit(K.glow, X, Y, Z, 0, 0, 0, 9 * size, .25, c[0] * 2, c[1] * 2, c[2] * 2, .8); light(p, c, 400 * size, 60, .5);
    for (let i = count(90); i-- > 0;) { _d.set(R() - .5, R() - .5, R() - .5).normalize(); const v = rr(10, 15) * size, w = i % 6 ? c : [1, 1, .9]; emit(K.firework, X, Y, Z, _d.x * v, _d.y * v, _d.z * v, .32 * size, rr(1.3, 2.3), w[0] ** 2 * 3, w[1] ** 2 * 3, w[2] ** 2 * 3, 1); }
  }
  // rain round the head (one draw, moved by the graphics card), wet ground, lightning, and the war far away
  let rainWant = 0, wetNow = 0, flash = 0, flashT = 9, war = outdoors, warDue = 2, warN = 0; const warA = V(), warB = V();
  const N = family('rain', quad, 520, 4, {...LAYER, blendDst: THREE.OneFactor}, {fall: {value: 0}}, /* glsl */`
    ${IN(1)} ${LIGHTS_GLSL} uniform float time, fall; varying vec2 vQ; varying float vA;
    void main() { vec3 box = vec3(16., 9., 16.), v = vec3(1.1, -8.5 - iA.w, .5), p = iA.xyz * box + v * time; p = mod(p - cameraPosition, box) - box * .5 + cameraPosition;
      vec3 to = cameraPosition - p; float d = length(to); to /= d; vec3 up = normalize(v), side = normalize(cross(up, to)); float w = max(.0024, d * .0009);
      vA = fall * smoothstep(.5, 1.6, d) * smoothstep(8., 5., d) * (.0024 / w) * (1. + uFlash * 2.) * max(uExpo.g, .45); vQ = position.xy * 2.; gl_Position = projectionMatrix * viewMatrix * vec4(p + side * position.x * w * 2. + up * position.y * .34, 1.); }`, /* glsl */`
    varying vec2 vQ; varying float vA; void main() { gl_FragColor = vec4(vec3(.72, .82, .95) * vA * (1. - vQ.x * vQ.x) * (1. - vQ.y * vQ.y), 0.); }`, 7);
  for (let i = 0; i < N.data.length; i++) N.data[i] = R(); N.buffer.needsUpdate = true;
  function rain(on = true) { rainWant = outdoors ? clamp(on === true ? 1 : +on || 0, 0, 1) : 0; }
  function lightning(p) {  // the flash; what is struck and the bolt itself belong to the caller
    flashT = 0; if (ok(p)) { U.uFlashD.value.copy(p).sub(head).setY(Math.max(12, p.y - head.y)).normalize(); light(V1.set(p.x, p.y + 1.5, p.z), [.75, .86, 1], 260, 26, .3); } else U.uFlashD.value.set(.3, .9, -.3);
  }
  function distant(on = true) { war = !!on && outdoors; }
  function stepSky(dt) {
    wetNow += clamp(rainWant - wetNow, -dt * .12, dt * .35); U.uRain.value = wetNow; N.uniforms.fall.value = Math.min(1, wetNow * 2) * (rainWant ? 1 : wetNow); N.g.instanceCount = wetNow > .01 ? [180, 340, 520][level] : 0;
    flashT += dt; flash = flashT < .5 ? Math.max(Math.exp(-flashT * 16), .55 * Math.exp(-Math.abs(flashT - .16) * 22)) : 0; U.uFlash.value = flash * 1.1;
    if (!war || (warDue -= dt) > 0) return;  // a battery on the horizon fires a few rounds, then rests
    if (!warN) { warN = 3 + Math.floor(R() * 5); const a = rr(-1.1, 1.1), d = rr(170, 280); warA.set(Math.sin(a) * d, 6, -Math.cos(a) * d); warB.set(rr(-160, 160), rr(50, 120), rr(-120, 40)); }
    _a.copy(warA); _b.copy(warB).add(_t.set(rr(-6, 6), rr(-4, 4), rr(-6, 6))).add(warA); tracer(_a, _b, R() < .5 ? 'enemy' : 'player'); emit(K.glow, warA.x, warA.y, warA.z, 0, 0, 0, 5, .12, 2, 1.2, .5, .5);
    warDue = --warN ? .14 : rr(2.5, 8);
  }

  // things that go on for a while. Fixed slots; a handle knows its turn, so an old handle cannot stop a new jet
  const goes = Array.from({length: 16}, () => ({kind: '', p: V(), d: V(), t: 0, size: 1, due: 0, glow: 0, turn: 0}));
  function go(kind, p, d, seconds, size) { let g = goes[0]; for (const e of goes) { if (!e.kind) { g = e; break; } if (e.t < g.t) g = e; } g.kind = kind; g.p.copy(p); g.d.copy(d); g.t = seconds; g.size = size; g.due = g.glow = 0; g.turn++; return g; }
  const NONE = {stop() {}, move() {}};
  const handle = g => { const turn = g.turn; return {stop() { if (g.turn === turn) g.kind = ''; }, move(p) { if (g.turn === turn && ok(p)) g.p.copy(p); }}; };
  function fire(p, seconds = 4, size = .5) { return ok(p) ? handle(go('fire', p, UP, Math.min(60, +seconds || 4), clamp(+size || .5, .08, 2))) : NONE; }
  function plume(p, seconds = 40, size = 1) { return ok(p) ? handle(go('plume', p, UP, Math.min(300, +seconds || 40), clamp(+size || 1, .2, 6))) : NONE; }  // a wreck that burns: fire below, a black column the wind takes along
  function steam(p, dir = UP) { return ok(p) ? handle(go('steam', p, _d.copy(ok(dir) ? dir : UP).normalize(), 600, 1)) : NONE; }
  function stepGoes(dt) {
    for (const g of goes) {
      if (!g.kind) continue; if ((g.t -= dt) <= 0) { g.kind = ''; continue; }
      g.due += dt * Q; g.glow -= dt; const p = g.p, s = g.size;
      if (g.kind === 'fire') {
        const k = Math.min(1, g.t); if (g.glow <= 0) { light(V1.set(p.x, p.y + .35 * s + .1, p.z), [1, .45, .14], 9 * s * k, 5, .16, .35); g.glow = .1; }
        for (; g.due > .036; g.due -= .036) { const z = s * k; emit(K.flame, p.x + rr(-.24, .24) * z, p.y + .46 * z, p.z + rr(-.24, .24) * z, 0, rr(.3, .8) * z, 0, rr(.85, 1.35) * z, rr(.4, .7), .1, .08, .06, .9); if (R() < .15) emit(K.smoke, p.x, p.y + .9 * z, p.z, rr(-.1, .1), rr(.5, .9), rr(-.1, .1), .55 * z, rr(1.3, 2.4), .13, .125, .12, .38); if (R() < .2) emit(K.ember, p.x + rr(-.3, .3) * z, p.y + .3 * z, p.z + rr(-.3, .3) * z, rr(-.2, .2), rr(.8, 1.7), rr(-.2, .2), .007, rr(.7, 1.5), 6, 2.2, .45, 1); }
      } else if (g.kind === 'plume') {
        const k = Math.min(1, g.t * .3); if (g.glow <= 0) { light(V1.set(p.x, p.y + .6 * s, p.z), [1, .45, .14], 26 * s * k, 7 * s, .16, .35); g.glow = .1; }
        for (; g.due > .07; g.due -= .07) { const z = s * k; if (z > .1) emit(K.flame, p.x + rr(-.4, .4) * z, p.y + .5 * z, p.z + rr(-.4, .4) * z, 0, rr(.5, 1.4) * z, 0, rr(1, 1.7) * z, rr(.45, .8), .1, .08, .06, .9); if (R() < .3) emit(K.soot, p.x + rr(-.2, .2) * z, p.y + 1.2 * z, p.z + rr(-.2, .2) * z, wind.x * rr(.6, 1.2), rr(1.4, 2.4) * Math.sqrt(s), wind.z * rr(.6, 1.2), rr(.9, 1.4) * z, rr(5, 8), .07, .068, .065, .85); }
      } else for (; g.due > .03; g.due -= .03) { spread(g.d, .13); const v = rr(2.4, 4); emit(K.steam, p.x, p.y, p.z, _d.x * v, _d.y * v, _d.z * v, .16, rr(.6, 1.3), 2.6, 2.7, 2.8, .75); }
    }
  }
  function jet(p, dir) {  // call it every frame while it blows
    if (!ok(p) || !ok(dir)) return; V2.copy(dir).normalize();
    for (let i = count(2.4); i-- > 0;) { spread(V2, .11); const v = rr(4.5, 8); emit(K.jet, p.x + V2.x * R() * .06, p.y + V2.y * R() * .06, p.z + V2.z * R() * .06, _d.x * v, _d.y * v, _d.z * v, .085, rr(.7, 1.6), 2.6, 2.65, 2.7, .62); }
  }
  // electricity: jagged lines that jump about for a moment
  const zaps = [];
  function zap(a, b, life = .12) { if (ok(a) && ok(b) && zaps.length < 6) zaps.push({a: new THREE.Vector3().copy(a), b: new THREE.Vector3().copy(b), t: life}); }
  const zapA = new THREE.Vector3(), zapB = new THREE.Vector3();
  function stepZaps(dt) {
    for (let i = 0; i < 6; i++) {
      const z = zaps[i], on = z && (z.t -= dt) > 0, long = on ? z.a.distanceTo(z.b) : 0;
      if (on) zapA.copy(z.a);
      for (let k = 1; k <= 5; k++) {
        if (!on) { hideBeam(`zap${i}.${k}`); continue; }
        zapB.lerpVectors(z.a, z.b, k / 5); if (k < 5) { const j = Math.min(.18, long * .07); zapB.x += rr(-j, j); zapB.y += rr(-j, j); zapB.z += rr(-j, j); }
        beam(`zap${i}.${k}`, zapA, zapB, 0x9fd8ff, .012); zapA.copy(zapB);
      }
    }
    for (let i = zaps.length; i-- > 0;) if (zaps[i].t <= 0) zaps.splice(i, 1);
  }
  function flame(p, dir) {  // one puff of the flame thrower
    if (!ok(p) || !ok(dir)) return;
    for (let i = count(5); i-- > 0;) { spread(V2.copy(dir).normalize(), .09); const v = rr(7, 11); emit(K.flame, p.x + dir.x * .05, p.y + dir.y * .05, p.z + dir.z * .05, _d.x * v, _d.y * v + .2, _d.z * v, rr(.1, .34), rr(.35, .6), .1, .08, .06, .9); }
  }
  function lampOut(lamp) {
    if (typeof lamp === 'string') lamp = (L.lamps || []).find(l => l.id === lamp); if (!lamp?.p || lampOff.has(lamp)) return;
    lampOff.add(lamp); const p = new THREE.Vector3(...lamp.p); W.darken?.(lamp); drawHalos();
    sparks(p, V0.set(0, -1, 0), null, 26); glass(p, V0.set(0, -1, 0)); smoke(p, .25, 2, .35); light(p, [.7, .85, 1], 30, 7, .12);
    const i = lampList.indexOf(lamp); if (i >= 0) { F.data[i * 16 + 11] = 0; F.buffer.needsUpdate = true; }
  }
  function beam(id, a, b, color = 0xff2010, w = .004) { if (!ok(a) || !ok(b)) return; let e = beams.get(id); if (!e) { if (beams.size >= MAX_BEAMS) for (const [k, v] of beams) if (!v.on) { beams.delete(k); break; } if (beams.size >= MAX_BEAMS) return; beams.set(id, e = {a: V(), b: V(), c: [1, 1, 1], w: 0, on: true}); } e.a.copy(a); e.b.copy(b); const c = rgb(color); e.c[0] = c[0]; e.c[1] = c[1]; e.c[2] = c[2]; e.w = w; e.on = true; }
  function hideBeam(id) { const e = beams.get(id); if (e) e.on = false; }
  function shadow(i, p, size = 1) {  // i: the robot's place, 0..39. size 0 or no p = gone. A flying one throws a wider, weaker shadow
    if (!(i >= 0 && i < UNIT_SHADOWS)) return; if (!ok(p) || !(size > 0)) return contact(PROP_SHADOWS + i, 0, 0, 0, 0, 0, 0, 0);
    if (sun) {  // it falls away from the sun, as long as the robot is tall
      const k = Math.min(2.6, 1 / Math.max(.2, sun.y)), dx = -sun.x * k, dz = -sun.z * k, h0 = Math.max(0, p.y - ground(p.x, p.z)), X = p.x + dx * h0, Z = p.z + dz * h0, tall = h0 > 1 ? size * .5 : size * 1.5, l = Math.hypot(dx, dz) * tall, q = 1 / Math.max(.01, Math.hypot(dx, dz)) / 2 * l;
      const x = X + dx * q, z = Z + dz * q, s = U.uExpo.value; const e = l / 2 / Math.max(.01, Math.hypot(dx, dz)), g0 = ground(x - dx * e, z - dz * e), g1 = ground(x + dx * e, z + dz * e);
      return contact(PROP_SHADOWS + i, x, Math.max((g0 + g1) / 2, ground(x, z)) + .01, z, size * .6, l + size * .5, Math.atan2(dx, dz) + 10 * Math.round((g1 - g0) / Math.max(.1, l) * 50), .95 * clamp(Math.max(s.x, s.y, s.z), .2, 1) * (1 - .6 * wetNow) / (1 + h0 * .01), size * .12 + Math.min(1.5, h0 * .02));
    }
    const f = ground(p.x, p.z), h = Math.max(0, p.y - f); contact(PROP_SHADOWS + i, p.x, f, p.z, size * .5, size * .5, 0, 1 / (1 + h * .55), size * .28 + h * .07);
  }

  let lastStep = 0;
  function step(dt) {
    dt = clamp(Number.isFinite(dt) ? dt : 0, 0, .05); const e = U.uExpo?.value; if (e) { const s = Math.max(e.x, e.y, e.z, .001), fill = outdoors ? s : Math.max(.24, s); bounce.intensity = (outdoors ? .15 : 1.1) * fill + flash * 3; bounce.color.setRGB(e.x / s, (outdoors ? .97 : .87) * e.y / s, (outdoors ? .92 : .72) * e.z / s); if (day) day.intensity = dayPower * s * s * (1 - .7 * wetNow); }
    time.value = (time.value + dt) % 3600; lastStep = dt; stepSky(dt);
    stepGoes(dt); stepParticles(dt); stepChips(dt); stepDecals(M, dt); stepDecals(X, dt); stepZaps(dt); stepRibbons(dt); stepLights(dt);
    if (markerWant !== markerOn || markerOn) { markerOn = clamp(markerOn + (markerWant ? dt : -dt) * 6, 0, 1); O.data[3] = markerOn; O.upload(markerOn > 0 ? 1 : 0); }
    H.mesh.visible = shadowsLive;
  }
  function quality(q) { level = clamp(Math.round(+q || 0), 0, 2); Q = [.35, .65, 1][level]; F.mesh.visible = level > 0; motes.g.instanceCount = outdoors ? 0 : [0, 90, 220][level]; W.quality?.(level); }
  function clear() {
    kinds.fill(null); for (const c of CS) c.t = 0; for (const f of [M, X]) { f.g.instanceCount = f.next = 0; for (const it of f.items) { it.prop = null; it.grow = 0; } }
    for (const T of tracers) T.t = Infinity; beams.clear(); zaps.length = 0; boltList = null; for (const l of lights) l.t = l.now = 0; for (const g of goes) { g.kind = ''; g.turn++; }
    H.data.fill(0); H.buffer.needsUpdate = true; shadowsLive = false; markerWant = markerOn = 0; rainWant = wetNow = 0; flashT = 9; trails.clear(); O.g.instanceCount = 0; lampOff.clear(); W.relight?.(); drawShafts(); drawHalos(); step(0);
  }
  function dispose() {
    group.removeFromParent(); for (const o of [...lamps3, bounce, day]) if (o) { scene.remove(o); o.dispose(); }
    for (const o of group.children) { o.geometry.dispose(); o.material.dispose(); } for (const m of made) m.dispose();
    for (const g of [quad, rock, holoGeo]) g.dispose(); boltList = null; beams.clear();
    U.uLn.value = U.uFlash.value = U.uRain.value = 0;
  }
  for (const T of tracers) T.end = 0;
  drawShafts(); drawHalos(); quality(2);
  H.mesh.visible = true; renderer.compile(group, ctx.camera, scene); step(0);

  return {impact, muzzle, tracer, explosion, glass, sparks, smoke, fire, steam, jet, spill, scorch, light, lampOut, debrisDust, bolts(list) { boltList = Array.isArray(list) ? list : null; }, beam, hideBeam, zap, flame, shadow, contact, rubbleShadow: (i, x, y, z, s, k) => contact(PROP_SHADOWS + UNIT_SHADOWS + i, x, y, z, s, s, 0, k, .03 + s * .3), marker, hologram, forget, step, quality, clear, dispose, rain, lightning, plume, contrail, groundDust, firework, distant,
    state: () => ({particles: alive, chips: chipOut.n, decals: M.g.instanceCount, cracks: X.g.instanceCount, ribbons: nB, lights: U.uLn.value, quality: level, dt: lastStep})};
}
