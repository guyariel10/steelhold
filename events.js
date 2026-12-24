// The disasters. Each one is a small script over the same few families of meshes (one draw call each): soft puffs, solid chunks, water, funnel, dust wall, storm clouds, bolts, cones, flames, trails, cracks.
// Colours are written as the screen shows them, like the baked world. The player's view is never touched: only things, lights, sounds and the controllers shake.
import * as THREE from 'three';
import {noiseTexture} from './world.js';
import {createTsunami} from './tsunami.js';
import {createWildfire} from './wildfire.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), UP = V(0, 1, 0), TAU = Math.PI * 2;
const R = Math.random, rr = (a, b) => a + (b - a) * Math.random(), clamp = (x, a, b) => x < a ? a : x > b ? b : x, mix = (a, b, k) => a + (b - a) * k, smooth = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const toward = (a, b, step) => a < b ? Math.min(b, a + step) : Math.max(b, a - step);
const ok = p => !!p && Number.isFinite(p.x + p.y + p.z);
const PUFFS = 200, CHUNKS = 72, BOLT = 420, CONES = 10, FLAMES = 64, TRAILS = 14;
const PHASES = ['quiet', 'warning', 'build', 'thing', 'aftermath', 'over'];
// what each place needs, compiled while it loads
const HOME = {warehouse: ['quake', 'blackout'], border: ['sandstorm', 'lightning', 'tornado'], city: ['debris']}, GUESTS = {tsunami: createTsunami, wildfire: createWildfire};
const LIGHT = {  // zenith, horizon, sun colour, sun direction: when layout.json does not say
  warehouse: [[.16, .15, .14], [.3, .27, .23], [.3, .26, .2], [.2, 1, .2]], border: [[.3, .42, .6], [.8, .62, .42], [.9, .62, .34], [-.8, .28, -.5]], city: [[.06, .1, .2], [.3, .32, .42], [.2, .17, .2], [.3, .35, -.9]]};

const GL = /* glsl */`
  uniform float uT, uDay, uFlash; uniform vec3 uSun, uSunC, uHor, uZen, uFogC, uFog, uFlashP; uniform sampler2D uNoise;
  float ns(vec2 p) { return texture2D(uNoise, p).r; }
  vec3 air(vec3 c, float d) { return mix(c, uFogC, uFog.z * smoothstep(uFog.x, uFog.y, d)); }
  vec3 skyAt(vec3 d) { float h = clamp(d.y, 0., 1.); return (mix(uHor, uZen, pow(h, .45)) + uSunC * pow(max(dot(d, uSun), 0.), 24.) * .8) * uDay + uFlash * vec3(.5, .56, .7); }
  vec3 sunlit(vec3 n) { return (mix(uHor, uZen, n.y * .5 + .5) * 1.1 + uSunC * max(dot(n, uSun) * .75 + .25, 0.)) * uDay + uFlash * vec3(.8, .88, 1.) * (.35 + .65 * max(0., dot(n, normalize(uFlashP - cameraPosition)))); }`;
const PUT = 'gl_FragColor = linearToOutputTexel(vec4(max(c, 0.), 1.)); gl_FragColor.a = a;', GLOW = 'gl_FragColor = vec4(linearToOutputTexel(vec4(max(c, 0.), 1.)).rgb, 0.);';
const FACE = 'vec3 to = normalize(cameraPosition - w), rt = normalize(cross(vec3(0., 1., 0.), to) + vec3(1e-5, 0., 0.)), up = cross(to, rt);';
const TURN = 'vec3 turn(vec3 v, vec4 q) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }';

const SHADERS = {
  puffs: [/* glsl */`attribute vec4 iA, iB, iC; varying vec2 vQ; varying vec4 vC; varying vec3 vL, vR, vU; varying float vS, vD;
    void main() { vec3 w = iA.xyz; ${FACE} float s = sin(iC.x), k = cos(iC.x); vec2 q = position.xy * 2.; vQ = q; vS = iC.y; vR = rt * k + up * s; vU = up * k - rt * s; vL = to; vD = distance(cameraPosition, w); vC = iB; vC.a *= smoothstep(.6, 3.5, vD - iA.w * .3);
      gl_Position = vC.a < .004 ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(w + (vR * q.x + vU * q.y) * iA.w, 1.); }`,
    /* glsl */`varying vec2 vQ; varying vec4 vC; varying vec3 vL, vR, vU; varying float vS, vD;
    void main() { float r = length(vQ); if (r > 1.) discard; vec2 u = vQ * .17 + vec2(vS, vS * 1.7); vec4 n = texture2D(uNoise, u + uT * .006); float m = ns(u * 2.7 - uT * .011), b = n.r * .65 + m * .35;
      float d = clamp((1. - r * r) * 1.25 + (b - .62) * 1.5, 0., 1.), a = d * d * (3. - 2. * d) * vC.a; if (a < .006) discard;
      vec3 N = normalize(vR * (vQ.x + (n.g - .5) * 1.5) + vU * (vQ.y + (n.b - .5) * 1.5) + vL * .75);
      vec3 c = air(vC.rgb * sunlit(N) * (.62 + .6 * b), vD); ${PUT} }`],
  chunks: [/* glsl */`attribute vec4 iA, iB, iC, iD; varying vec3 vN, vC, vP; varying float vH; ${TURN}
    void main() { vec3 q = position, n = normal; if (iD.w > .5) { vec3 a = abs(q); float m = max(a.x, max(a.y, a.z)); q *= .5 / m; n = step(m - 1e-4, a) * sign(q); }  // iD.w: sawn square, a plank or a sheet
      vec3 p = turn(q * iA.w * iD.xyz, iB) + iA.xyz; vN = turn(normalize(n / iD.xyz), iB); vC = iC.rgb * (.8 + .4 * fract(position.x * 7.3 + position.y * 3.1)); vH = iC.a; vP = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
    /* glsl */`varying vec3 vN, vC, vP; varying float vH;
    void main() { vec3 N = normalize(vN); float n = ns(vP.xz * .7 + vP.y * .9); vec3 c = vC * sunlit(N) * (.7 + .6 * n); c = mix(c, mix(vec3(1.4, .28, .03), vec3(1.5, 1.1, .6), smoothstep(.45, .9, n + vH * .3)), vH * smoothstep(.15, .6, n + vH * .4)); c = air(c, distance(cameraPosition, vP)); float a = 1.; ${PUT} }`],
  solids: [/* glsl */`attribute vec4 iA, iB; attribute vec3 color; varying vec3 vN, vC, vP, vO; varying vec4 vK;
    void main() { float s = sin(iA.w), k = cos(iA.w); vO = position; vec3 p = vec3(position.x * iB.w, position.y, position.z); p = vec3(p.x * k + p.z * s, p.y + iB.x, p.z * k - p.x * s) + iA.xyz; vN = vec3(normal.x * k + normal.z * s, normal.y, normal.z * k - normal.x * s); vC = color; vK = iB; if (color.r > 2.) { vec3 m = vec3(iA.x, iA.y + iB.x + 1.42, iA.z); p = m + (p - m) * max(1., distance(cameraPosition, m) * .032); } vP = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
    /* glsl */`varying vec3 vN, vC, vP, vO; varying vec4 vK;
    void main() { vec3 N = normalize(vN), V = normalize(cameraPosition - vP), alb = vC; float n = ns(vO.xy * .31 + vO.z * .23), n2 = ns(vO.yx * 1.3 + vO.z);
      if (vC.r > 2.) { alb = mix(vec3(.95, .06, .03), vec3(.1, .95, .25), vK.y) * (1.1 + .5 * sin(uT * mix(9., 1.5, vK.y))) * (.35 + vK.z); vec3 c = alb; float a = 1.; ${PUT} return; }  // its lamp
      if (vC.b < 0.) { float s = step(.5, fract((vO.x + vO.y) * .9)); alb = mix(vec3(.03), vec3(.75, .5, .04), s); }  // hazard stripes
      float rust = smoothstep(.62, .8, n * .7 + n2 * .3); alb = mix(alb * (.7 + .45 * n2), vec3(.2, .09, .04), rust * .8);
      float f = .04 + .96 * pow(1. - max(dot(N, V), 0.), 5.); vec3 c = alb * sunlit(N) + skyAt(reflect(-V, N)) * f * (1. - rust) * .5; c = air(c, distance(cameraPosition, vP)); float a = 1.; ${PUT} }`],
  cracks: [/* glsl */`attribute vec3 aK; varying vec3 vK; varying vec3 vP; void main() { vK = aK; vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`,
    /* glsl */`uniform float uGrow; varying vec3 vK; varying vec3 vP;
    void main() { float open = clamp((uGrow - vK.y) * 5., 0., 1.); if (open <= 0.) discard; float e = abs(vK.x + (ns(vP.xz * 1.9) - .5) * .7), w = open * (.34 + .3 * ns(vP.zx * 1.1)), aa = fwidth(vK.x) + .04;  // a thin dark split, its lip a little paler than the floor
      float gap = 1. - smoothstep(w - aa, w + aa, e), lip = (1. - smoothstep(w, w + .3 + aa, e)) * .22 * open; vec3 c = mix(vec3(.3, .29, .27) * sunlit(vec3(0., 1., 0.)), vec3(.004), gap); float a = max(gap * .94, lip); if (a < .01) discard; ${PUT} }`],
  wall: [/* glsl */`uniform vec4 uWall; varying vec3 vP; varying vec2 vQ; varying float vD;   // x: z of the front, y: height, z: strength
    void main() { float x = position.x, h = position.y; x *= 1. + 2.2 * x * x / 67600.; float far = smoothstep(4., 70., abs(uWall.x - cameraPosition.z)); float n = ns(vec2(x * .0045 + uT * .004, h * .22 - uT * .012)), m = ns(vec2(x * .013 - uT * .006, h * .6 - uT * .03));
      float tall = uWall.y * (.72 + .55 * ns(vec2(x * .0032, .3 + uT * .003))), out_ = sin(min(h * 1.15, 1.) * 3.1416) * 9. + ((n - .5) * 24. * (.3 + h) + (m - .5) * 13.) * (.25 + .75 * far);
      vec3 p = vec3(x, uWall.w - 2. + tall * h, uWall.x + out_ - min(x * x * .0022, 70. + abs(x) * .12)); vQ = vec2(x, h * tall); vP = p; vD = h; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
    /* glsl */`uniform vec4 uWall; varying vec3 vP; varying vec2 vQ; varying float vD;
    void main() { float d = distance(cameraPosition, vP), near = smoothstep(5., 22., d); vec2 u = vQ * vec2(.011, .016); vec2 fl = vec2(uT * .006, -uT * .014);
      vec4 A = texture2D(uNoise, u + fl), B = texture2D(uNoise, u * 2.7 + fl * 2.2 + A.gb * .1), C = texture2D(uNoise, u * 7.1 + fl * 4. + B.gb * .08); float b = A.r * .52 + B.r * .31 + C.r * .17;
      float a = smoothstep(1., .62, vD + (.5 - b) * .55) * near * uWall.z; vec3 fold = normalize(cross(dFdx(vP), dFdy(vP))); a *= smoothstep(0., .26, abs(dot(fold, normalize(cameraPosition - vP)))); if (a < .01) discard;
      vec3 N = normalize(vec3((A.g - .5) * 1.5 + (B.g - .5) * 1.1 + (C.g - .5) * .5, .15 + (b - .42) * 2.6 + vD * .5, .8)); float cave = smoothstep(.22, .68, b);
      vec3 c = vec3(.86, .56, .31) * (sunlit(N) * (.25 + .85 * cave) + uSunC * uDay * .16 * vD) * mix(.55, 1.12, smoothstep(0., .55, vD)); c = air(c, d * .5); ${PUT} }`],
  streaks: [/* glsl */`attribute vec4 iA; uniform vec4 uBox; uniform vec3 uWind; varying vec2 vQ; varying float vA;   // grains, leaves of paper and sand that fly past, wrapped round the head
    void main() { vec3 w = mod(iA.xyz * uBox.w * 2. + uWind * uT * (.7 + iA.w * .6), uBox.w * 2.) - uBox.w; w.y = w.y * .35 + sin(uT * 2. + iA.w * 40.) * .15; float d = length(w); w += uBox.xyz; vec3 al = normalize(uWind + vec3(0., (iA.w - .5) * 6., 0.)), sd = normalize(cross(al, cameraPosition - w));
      vQ = position.xy * 2.; vA = smoothstep(uBox.w, uBox.w * .5, d) * smoothstep(.5, 1.6, d); gl_Position = projectionMatrix * viewMatrix * vec4(w + al * position.y * (.25 + iA.w * .5) + sd * position.x * (.006 + .006 * iA.w), 1.); }`,
    /* glsl */`varying vec2 vQ; varying float vA; uniform float uK; void main() { float a = (1. - vQ.x * vQ.x) * (1. - vQ.y * vQ.y) * vA * uK * .5; vec3 c = mix(uFogC, vec3(1., .8, .55) * uDay, .35); ${PUT} }`],
  clouds: [/* glsl */`uniform vec4 uCloud; varying vec3 vP; varying float vE; void main() { vec3 p = position; vE = length(p.xz) / 560.; p.y = uCloud.w - 78. * vE * vE; p.xz += cameraPosition.xz; vP = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
    /* glsl */`uniform vec4 uCloud; varying vec3 vP; varying float vE;   // x, z: the eye of the whirl, z: how much is there
    void main() { vec2 p = vP.xz, c0 = p - uCloud.xy; float r = length(c0), tw = 46. / (r + 34.) * step(-9000., uCloud.x); float s = sin(tw + uT * .05 * tw), k = cos(tw + uT * .05 * tw); p = mat2(k, -s, s, k) * c0;
      vec2 u = p * .0021 + uT * vec2(.0012, .0007); vec4 A = texture2D(uNoise, u), B = texture2D(uNoise, u * 3.1 + A.gb * .12 - uT * .002), C = texture2D(uNoise, u * 9.7 + B.gb * .1); float b = A.r * .55 + B.r * .3 + C.r * .15;
      float a = smoothstep(1., .55, vE) * smoothstep(1. - uCloud.z, 1.35 - uCloud.z, b + .35); if (a < .01) discard;
      float belly = smoothstep(.25, .78, b), fl = uFlash * exp(-distance(vP.xz, uFlashP.xz) / 150.) * 2.4; float hole = exp(-r * r / 900.) * step(-9000., uCloud.x);
      vec3 c = mix(vec3(.2, .21, .24), vec3(.52, .52, .53), belly) * (uHor * .75 + uZen * .5) * uDay; c = mix(c, uHor * uDay * .7, smoothstep(.45, 1., vE) * .75); c *= 1. - hole * .55; c += vec3(.55, .62, .85) * fl * (.25 + belly); ${PUT} }`],
  funnel: [/* glsl */`uniform vec4 uFun, uFun2; varying vec3 vN, vP; varying vec2 vQ; varying float vI;   // base, height; strength, lean x, lean z
    vec2 axis(float h) { return vec2(sin(h * 3.4 + uT * .55) * 5. + sin(h * 7. - uT * .9) * 1.3, cos(h * 2.9 + uT * .43) * 4.) * h * (1.4 - h) + uFun2.yz * h * h; }
    void main() { float h = position.y, t = position.x * 6.28318, i = float(gl_InstanceID); float r = (2.3 + 4.6 * h + 22. * pow(h, 4.5)) * (.66 + .3 * i) * (1. + .16 * (ns(vec2(position.x, h * 1.4 - uT * .09)) - .5)) * mix(.25, 1., uFun2.x);
      vec2 a = axis(h), o = vec2(cos(t), sin(t)); vec3 p = vec3(uFun.x + a.x + o.x * r, uFun.y + h * uFun.w, uFun.z + a.y + o.y * r); vN = vec3(o.x, -.12, o.y); vP = p; vQ = vec2(position.x, h); vI = i; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
    /* glsl */`uniform vec4 uFun, uFun2; varying vec3 vN, vP; varying vec2 vQ; varying float vI;
    void main() { vec3 N = normalize(vN), V = cameraPosition - vP; float d = length(V); V /= d; float nv = max(dot(N, V), 0.); vec2 u = vec2(vQ.x * 2. + uT * (.42 + .14 * vI) + vQ.y * 1.1, vQ.y * 2.1 - uT * .1 - vQ.x);
      vec4 A = texture2D(uNoise, u * vec2(1., .8)), B = texture2D(uNoise, u * vec2(3., 1.9) + A.gb * .15); float b = A.r * .6 + B.r * .4;
      float dn = smoothstep(.12, .62, b + (1. - vI * .5) * .24) * smoothstep(0., .62, nv); float a = dn * mix(.93, .5, vI * .5) * smoothstep(1., .86, vQ.y) * smoothstep(1. - uFun2.x * 1.02, 1.12 - uFun2.x, vQ.y + .1); if (a < .01) discard;
      vec3 alb = mix(vec3(.37, .28, .2), vec3(.25, .25, .27), smoothstep(.0, .5, vQ.y)); N = normalize(N + (vec3(B.g, B.b, A.g) - .5) * 1.1); vec3 c = air(alb * sunlit(N) * (.45 + .85 * b) * mix(1., .72, vQ.y), d * .6); ${PUT} }`],
  orbit: [/* glsl */`attribute vec4 iA; uniform vec4 uFun, uFun2; varying vec3 vN, vC; varying float vD; ${TURN}   // planks, tin and branches that go round
    void main() { float h = fract(iA.y + uT * (.05 + .06 * iA.w)), r = 2.6 + 6.5 * h + 5. * iA.z, t = iA.x * 6.283 - uT * (9. / (r + 1.)) * 1.5; vec4 q = normalize(vec4(sin(uT * 3. * iA.w + iA.x * 9.), cos(uT * 2.3 + iA.y * 20.), sin(uT * 1.7 + iA.z * 30.), .6));
      vec3 s = mix(vec3(.7, .05, .16), vec3(.35, .4, .02), step(.5, iA.w)) * (.5 + 1.6 * iA.z) * uFun2.x; vec3 w = vec3(uFun.x + cos(t) * r, uFun.y + .4 + h * 19. * uFun2.x, uFun.z + sin(t) * r); vN = turn(normal, q); vC = mix(vec3(.3, .2, .12), vec3(.34, .35, .36), step(.5, iA.w)); vec3 p = w + turn(position * s, q); vD = distance(cameraPosition, p); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
    /* glsl */`varying vec3 vN, vC; varying float vD; void main() { vec3 c = air(vC * sunlit(normalize(vN)), vD); float a = 1.; ${PUT} }`],
  bolt: [/* glsl */`attribute vec4 iA, iB; varying vec2 vQ; varying float vB; void main() { vec3 a = iA.xyz, b = iB.xyz, m = position.y < 0. ? a : b, to = normalize(cameraPosition - m), al = normalize(b - a), sd = normalize(cross(al, to)); float d = distance(cameraPosition, m), w = max(iA.w, d * .0011) * 7.; vB = iB.w; vQ = position.xy * 2.; gl_Position = iB.w <= 0. ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(m + sd * position.x * 2. * w + al * position.y * w * .12, 1.); }`,
    /* glsl */`uniform float uK; varying vec2 vQ; varying float vB; void main() { float r = abs(vQ.x); vec3 c = (vec3(1.) * smoothstep(.2, .1, r) * 2. + vec3(.38, .46, 1.) * pow(1. - r, 4.) * .3) * vB * uK; ${GLOW} }`],
  cones: [/* glsl */`attribute vec4 iA, iB, iC; varying vec3 vN, vP; varying float vH; varying vec4 vC; void main() { vec3 d = iB.xyz, s = normalize(cross(d, vec3(.13, 1., .07))), u = cross(s, d); float r = position.y * iA.w * iB.w + .03; vec3 o = s * position.x + u * position.z, p = iA.xyz + d * position.y * iA.w + o * r; vN = o; vP = p; vH = position.y; vC = iC; vec3 e = cameraPosition - iA.xyz; float h = dot(e, d); vC.a *= 1. - .85 * smoothstep(1.5, .9, length(e - d * h) / max(h * iB.w, .01)) * step(0., h) * smoothstep(1.3, 1., h / iA.w); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
    /* glsl */`varying vec3 vN, vP; varying float vH; varying vec4 vC; void main() { vec3 V = cameraPosition - vP; float d = length(V), e = abs(dot(normalize(vN), V / d)); float n = ns(vP.xz * .13 + vP.y * .21 + uT * .008); vec3 c = vC.rgb * vC.a * e * e * pow(1. - vH, 1.7) * smoothstep(0., .07, vH) * (.5 + n) * smoothstep(.4, 4.5, d); ${GLOW} }`],
  trails: [/* glsl */`attribute vec4 iA, iB; varying vec2 vQ; varying float vS, vK; void main() { vec3 a = iA.xyz, b = iB.xyz, al = normalize(b - a + vec3(1e-4)); float t = position.y + .5; vec3 m = mix(a, b, t * t), to = normalize(cameraPosition - m), sd = normalize(cross(al, to) + vec3(1e-5)); vQ = vec2(position.x + .5, t * t); vS = iB.w; vK = iA.w; float d = distance(cameraPosition, a), w = max(iA.w * 1.35, d * .009); gl_Position = projectionMatrix * viewMatrix * vec4(m + sd * position.x * w * mix(2.2, 3.6, t) - al * w * 1.1 * step(t, .01), 1.); }`,
    /* glsl */`varying vec2 vQ; varying float vS, vK; void main() { float y = vQ.y, x = (vQ.x - .5) * 2. / sqrt(min(1., y * 14. + .003)); if (abs(x) > 1.) discard; float n = ns(vec2(x * .12 + vS, y * .9 + uT * .5)), m = ns(vec2(x * .3 + vS * 3., y * 2.7 + uT * 1.1)), b = n * .6 + m * .4; float w = 1. - abs(x + (n - .5) * y * 1.2) * mix(1.3, 1.9, y); float a = smoothstep(0., .7, w + (b - .5) * 1.4) * (1. - y) ;
      float hot = smoothstep(.42, 0., y + (.5 - b) * .3); vec3 c = mix(vec3(.2, .18, .17) * (uHor + uZen) * uDay * 1.4, mix(vec3(1.2, .32, .04), vec3(1.5, 1.2, .8), smoothstep(.12, 0., y) * w), hot); float al = a * mix(.42, 1., hot); a *= hot; gl_FragColor = vec4(linearToOutputTexel(vec4(c, 1.)).rgb * al, al * mix(1., .3, a)); }`],
};
SHADERS.skirt = [/* glsl */`attribute vec4 iA; uniform vec4 uFun, uFun2; varying vec2 vQ; varying vec4 vC; varying vec3 vL, vR, vU; varying float vS, vD;
  void main() { float r = 2.5 + 7.5 * iA.y, t = iA.x * 6.283 - uT * 11. / (r + 1.5), up_ = fract(iA.z + uT * .11); vec3 w = vec3(uFun.x + cos(t) * r * (1. + up_ * .5), uFun.y + .6 + up_ * up_ * 7.5 * uFun2.x, uFun.z + sin(t) * r * (1. + up_ * .5)); ${FACE} float z = (2.5 + 2.2 * iA.w) * (.6 + up_) * mix(.3, 1., uFun2.x), s = sin(iA.x * 9. + uT * .9), k = cos(iA.x * 9. + uT * .9); vec2 q = position.xy * 2.; vQ = q; vS = iA.w * 3.; vR = rt * k + up * s; vU = up * k - rt * s; vL = to; vD = distance(cameraPosition, w); vC = vec4(.66, .5, .34, .85 * sin(up_ * 3.1416) * uFun2.x * smoothstep(3., 8., vD)); gl_Position = projectionMatrix * viewMatrix * vec4(w + (vR * q.x + vU * q.y) * z, 1.); }`, SHADERS.puffs[1]];
const ALPHA = {transparent: true, depthWrite: false}, ADD = {...ALPHA, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor}, PRE = {...ADD, blendDst: THREE.OneMinusSrcAlphaFactor};
const LOOK = {puffs: [ALPHA, 14], chunks: [{}, 0], solids: [{}, 0], cracks: [{...ALPHA, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, side: THREE.DoubleSide}, 1], wall: [{...ALPHA, side: THREE.DoubleSide}, 8], streaks: [{...ALPHA, side: THREE.DoubleSide}, 15], clouds: [{...ALPHA, side: THREE.DoubleSide}, 1], funnel: [{...ALPHA, side: THREE.BackSide}, 9], orbit: [{}, 0], bolt: [{...ADD, side: THREE.DoubleSide}, 7], cones: [{...ADD, side: THREE.DoubleSide}, 12], trails: [{...PRE, side: THREE.DoubleSide}, 12], skirt: [ALPHA, 10]};

// ---------------------------------------------------------------- shapes
function merged(parts) {  // [geometry, r, g, b]: one mesh with vertex colours
  const p = [], n = [], c = [];
  for (const [g0, r, g, b] of parts) { const q = g0.index ? g0.toNonIndexed() : g0; p.push(...q.attributes.position.array); n.push(...q.attributes.normal.array); for (let i = 0; i < q.attributes.position.count; i++) c.push(r, g, b); if (q !== g0) q.dispose(); g0.dispose(); }
  const out = new THREE.BufferGeometry(); for (const [k, a] of [['position', p], ['normal', n], ['color', c]]) out.setAttribute(k, new THREE.Float32BufferAttribute(a, 3)); return out;
}
const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z), tube = (r0, r1, h, x, y, z, turn = '') => { const g = new THREE.CylinderGeometry(r0, r1, h, 14); if (turn === 'x') g.rotateX(Math.PI / 2); if (turn === 'z') g.rotateZ(Math.PI / 2); return g.translate(x, y, z); };
const DARK = [.05, .055, .06], LAMP = [3, 0, 0];
const SOLIDS = {
  beacon: () => merged([[tube(.13, .15, .05, 0, .025, 0), ...DARK], [new THREE.SphereGeometry(.1, 14, 10).scale(1, 1.2, 1).translate(0, .12, 0), ...LAMP]]),
};
const instanced = g => { const i = new THREE.InstancedBufferGeometry(); i.index = g.index; for (const k in g.attributes) i.setAttribute(k, g.attributes[k]); return i; };
const quad = () => instanced(new THREE.PlaneGeometry(1, 1));
function strip(w, h, x0, x1, y0, y1) { const g = new THREE.PlaneGeometry(1, 1, w, h), a = g.attributes.position; for (let i = 0; i < a.count; i++) a.setXYZ(i, mix(x0, x1, a.getX(i) + .5), mix(y0, y1, a.getY(i) + .5), 0); return g; }
// family name: [geometry, instances, vec4s per instance, own uniforms]
const v4 = (...a) => ({value: new THREE.Vector4(...a)});
const rockShape = () => { const g = new THREE.IcosahedronGeometry(.5, 1), a = g.attributes.position; for (let i = 0; i < a.count; i++) { const x = a.getX(i), y = a.getY(i), z = a.getZ(i), k = .78 + .4 * Math.abs(Math.sin(x * 9 + y * 5.1) * Math.cos(z * 7.7 + x * 3)); a.setXYZ(i, x * k, y * k, z * k); } g.computeVertexNormals(); return g; };

export function createEvents(ctx) {
  const {scene, L = {}} = ctx, G = ctx.G || {}, W = ctx.W || {}, head = ctx.head || V(), stage = HOME[L.stage] ? L.stage : 'warehouse';
  const group = new THREE.Group(); group.name = 'events'; scene.add(group);
  const ownNoise = W.uniforms?.uNoise?.value ? null : noiseTexture(), base = LIGHT[stage], sunDir = V(...(L.sun?.dir || base[3])).normalize(), horizon = L.fog?.color?.length === 3 ? L.fog.color : base[1];
  const U = {uT: {value: 0}, uDay: {value: 1}, uFlash: {value: 0}, uFlashP: {value: V(0, 80, -60)}, uSun: {value: sunDir}, uSunC: {value: V(...base[2])}, uHor: {value: V(...horizon)}, uZen: {value: V(...base[0])}, uFogC: {value: V(...horizon)}, uFog: {value: V(30, 200, 0)}, uNoise: {value: ownNoise || W.uniforms.uNoise.value}};
  const fun = v4(0, 0, 0, 90), fun2 = v4(0, 0, 0, 0), wind = V(-9, 0, 5), k1 = {value: 0}, grow = {value: 0}, sand = v4(-300, 46, 0, 0), boxU = v4(0, 0, 0, 11), cloud = v4(-1e4, 0, 0, 105);
  const gy = (x, z) => { let y; try { y = ctx.groundY?.(x, z); } catch { y = 0; } return Number.isFinite(y) ? y : L.floors?.arena ?? 0; };

  // -------------------------------------------------------------- one draw call per family, made when first needed (or while the place loads)
  const F = {};
  const MAKE = {
    puffs: () => [quad(), PUFFS, 3], chunks: () => [instanced(rockShape()), CHUNKS, 4], cracks: () => [crackShape(), 0, 0, {uGrow: grow}], wall: () => [strip(110, 26, -260, 260, 0, 1), 0, 0, {uWall: sand}], streaks: () => [quad(), 420, 1, {uBox: boxU, uWind: {value: wind}, uK: k1}],
    clouds: () => [new THREE.CircleGeometry(560, 56).rotateX(Math.PI / 2), 0, 0, {uCloud: cloud}], funnel: () => [instanced(strip(40, 44, 0, 1, 0, 1)), 2, 0, {uFun: fun, uFun2: fun2}], orbit: () => [instanced(new THREE.BoxGeometry(1, 1, 1)), 150, 1, {uFun: fun, uFun2: fun2}], skirt: () => [quad(), 15, 1, {uFun: fun, uFun2: fun2}],
    bolt: () => [quad(), BOLT, 2, {uK: {value: 0}}], cones: () => [instanced(new THREE.CylinderGeometry(1, 1, 1, 24, 6, true).translate(0, .5, 0)), CONES, 3], trails: () => [instanced(new THREE.PlaneGeometry(1, 1, 1, 6)), TRAILS, 2]};
  for (const k in SOLIDS) MAKE[k] = () => [instanced(SOLIDS[k]()), 14, 2];
  MAKE.shades = () => [instanced(new THREE.LatheGeometry([[.001, -.5], [.52, -.5], [.52, -.1], [.47, .28], [.34, .5], [.001, .5]].map(p => new THREE.Vector2(...p)), 18)), 24, 4];
  function family(name) {
    if (F[name]) return F[name];
    const [g, max, vecs, own = {}] = MAKE[name](), key = SOLIDS[name] ? 'solids' : name === 'shades' ? 'chunks' : name, [opt, order] = LOOK[key], f = F[name] = {g, max, n: 0, data: null, u: own, vecs};
    if (vecs) { f.data = new Float32Array(max * vecs * 4); f.buf = new THREE.InstancedInterleavedBuffer(f.data, vecs * 4); f.buf.setUsage(THREE.DynamicDrawUsage); for (let i = 0; i < vecs; i++) g.setAttribute('i' + 'ABCD'[i], new THREE.InterleavedBufferAttribute(f.buf, 4, i * 4)); g.instanceCount = 0; } else if (max) g.instanceCount = max;
    const m = f.m = new THREE.ShaderMaterial({name: 'event ' + name, uniforms: {...U, ...own}, vertexShader: GL + SHADERS[key][0], fragmentShader: GL + SHADERS[key][1], ...opt}); m.toneMapped = false;
    f.mesh = new THREE.Mesh(g, m); f.mesh.name = 'event_' + name; f.mesh.frustumCulled = false; f.mesh.matrixAutoUpdate = false; f.mesh.renderOrder = order; f.mesh.visible = false; group.add(f.mesh);
    if (/streaks|orbit|skirt/.test(name)) { for (let i = 0; i < f.data.length; i++) f.data[i] = R(); g.instanceCount = max; }
    return f;
  }
  const show = (name, on = true) => { if (on || F[name]) family(name).mesh.visible = on; };
  function upload(f, n) { if (!n && !f.n) return; f.n = f.g.instanceCount = n; f.mesh.visible = n > 0; if (!n) return; f.buf.clearUpdateRanges(); f.buf.addUpdateRange(0, n * f.vecs * 4); f.buf.needsUpdate = true; }

  // -------------------------------------------------------------- neighbours: whatever is missing or throws must not stop the frame
  const sound = () => ctx.sound, warned = new Set();
  function call(o, names, a, b, c, d, e) { if (o && names) for (const n of names) if (typeof o[n] === 'function') { try { return o[n](a, b, c, d, e); } catch (x) { if (!warned.has(n)) { warned.add(n); console.warn('events: ' + n + ': ' + x.message); } return undefined; } } return undefined; }
  const N = {quake: ['quake', 'quakeRumble', 'rumble'], thunder: ['thunder'], wind: ['wind'], rain: ['rain'], sea: ['sea'], roar: ['wave', 'waveRoar', 'roar'], tornado: ['tornado', 'tornadoLoop'], fire: ['fire', 'fireLoop'], siren: ['siren', 'airRaid'], collapse: ['collapse'], whoosh: ['whoosh'], zap: ['zap'], metal: ['metal'], servo: ['servo'], steam: ['steam'], thud: ['concrete'], lamp: ['lampPop'], glass: ['glass'], boom: ['boom'], beep: ['beep'], push: ['push'], hurt: ['hurt'], light: ['light'], rainOn: ['rain'], explosion: ['explosion'], sparks: ['sparks'], dust: ['debrisDust'], scorch: ['scorch'], grade: ['grade']};
  const say = (k, a, b, c) => call(ctx.sound, N[k], a, b, c), fx = (k, a, b, c, d, e) => call(ctx.fx, N[k], a, b, c, d, e);
  const pulse = (s, ms = 70) => { try { ctx.pulse?.('left', s, ms); ctx.pulse?.('right', s, ms); } catch {} };
  const loops = {};  // sounds that go on: name -> handle, or true when only a level is set
  function loop(k, a) { if (!(k in loops)) loops[k] = say(k, a) || null; }
  function moveLoop(k, p) { const h = loops[k]; if (h) call(h, ['move', 'set'], p); }
  function endLoop(k) { if (!(k in loops)) return; const h = loops[k]; delete loops[k]; if (h) call(h, ['stop', 'end']); }
  const levels = {}; function level(k, v) { v = Math.round(v * 25) / 25; if (levels[k] === v) return; levels[k] = v; say(k, v); }
  // light and fog of the whole place; my own shaders follow the same numbers
  const own = {fog: L.fog ? L.fog.strength ?? 1 : 0, near: L.fog?.near ?? 30, far: L.fog?.far ?? 200};  // the place's own haze, as world.js keeps it
  const day = {want: 1, now: 1, fog: own.fog, near: own.near, far: own.far, c: V(...horizon), rate: .6}; let graded = false; U.uFog.value.set(own.near, own.far, own.fog);
  function grade(g, rate = .6) { graded = true; day.want = g.exposure ?? 1; day.rate = rate; day.fog = g.fog ?? own.fog; day.near = g.near ?? own.near; day.far = g.far ?? own.far; day.c.fromArray(g.fogColor || horizon); call(W, N.grade, {...g, rate}); }
  function stepDay(dt) { const k = 1 - Math.exp(-day.rate * dt * 2.2), f = U.uFog.value; day.now += (day.want - day.now) * k; U.uDay.value = day.now; f.x += (day.near - f.x) * k; f.y += (day.far - f.y) * k; f.z += (day.fog - f.z) * k; U.uFogC.value.lerp(day.c, k); }

  // -------------------------------------------------------------- soft puffs
  const P = Array.from({length: PUFFS}, () => ({p: V(), v: V(), t: 0, life: 1, s: 1, grow: 0, a: 0, r: 1, g: 1, b: 1, rot: 0, spin: 0, seed: 0, grav: 0, drag: 1})); let nextP = 0;
  function puff(x, y, z, vx, vy, vz, size, life, c, a, grw = 1, grav = 0, drag = .6) {
    if (!Number.isFinite(x + y + z + vx + vy + vz)) return; const q = P[nextP]; nextP = (nextP + 1) % PUFFS; q.p.set(x, y, z); q.v.set(vx, vy, vz); q.t = q.life = life; q.s = size; q.grow = grw; q.a = a; const k = rr(.88, 1.1); q.r = c[0] * k; q.g = c[1] * k; q.b = c[2] * k; q.rot = R() * TAU; q.spin = rr(-.4, .4); q.seed = R() * 4; q.grav = grav; q.drag = drag;
  }
  function stepPuffs(dt) {
    let n = 0; const f = F.puffs; if (!f) return; const D = f.data;
    for (const q of P) { if (q.t <= 0) continue; q.t -= dt; const k = 1 - Math.max(0, q.t) / q.life, e = Math.exp(-q.drag * dt); q.v.x *= e; q.v.y = q.v.y * e - q.grav * dt; q.v.z *= e; q.p.addScaledVector(q.v, dt); q.rot += q.spin * dt; const o = n++ * 12;
      D[o] = q.p.x; D[o + 1] = q.p.y; D[o + 2] = q.p.z; D[o + 3] = q.s * (1 + q.grow * k); D[o + 4] = q.r; D[o + 5] = q.g; D[o + 6] = q.b; D[o + 7] = q.a * Math.min(1, k * 9) * (1 - k * k); D[o + 8] = q.rot; D[o + 9] = q.seed; }
    upload(f, n);
  }
  const DUST = [.72, .64, .54], SMOKE = [.16, .15, .145], STEAM = [1.25, 1.25, 1.25], SAND = [.86, .6, .36];

  // -------------------------------------------------------------- solid pieces: plaster, rubble, flotsam, the satellite
  const Q = Array.from({length: CHUNKS}, () => ({on: false, p: V(), v: V(), q: new THREE.Quaternion(), w: V(), size: 1, sx: 1, sy: 1, sz: 1, r: 1, g: 1, b: 1, hot: 0, t: 0, float: false, rest: false, target: null, flat: 0})), _dq = new THREE.Quaternion(), _ax = V(); let nextQ = 0;
  function chunk(x, y, z, vx, vy, vz, size, c, life = 6, sx = 1, sy = 1, sz = 1) {
    let i = nextQ; for (let n = 0; n < CHUNKS && Q[i].on && Q[i].target; n++) i = (i + 1) % CHUNKS; nextQ = (i + 1) % CHUNKS;
    const q = Q[i]; q.on = true; q.p.set(x, y, z); q.v.set(vx, vy, vz); q.q.set(R() - .5, R() - .5, R() - .5, R() - .5).normalize(); q.w.set(rr(-6, 6), rr(-6, 6), rr(-6, 6)); q.size = size; q.sx = sx; q.sy = sy; q.sz = sz; q.r = c[0]; q.g = c[1]; q.b = c[2]; q.hot = 0; q.t = life; q.float = q.rest = false; q.target = null; q.flat = 0; return q;
  }
  function stepChunks(dt) {
    let n = 0; const f = F.chunks; if (!f) return; const D = f.data;
    for (const q of Q) {
      if (!q.on) continue; q.t -= dt; if (q.t <= 0 || !ok(q.p)) { q.on = false; continue; }
      if (!q.rest) { if (!q.target) q.v.y -= 9.8 * dt; q.p.addScaledVector(q.v, dt); const g = gy(q.p.x, q.p.z) + q.size * q.sy * .3; if (!q.target && q.p.y < g) { q.p.y = g; if (q.v.y < -3 && q.size > .12) puff(q.p.x, g, q.p.z, 0, .5, 0, .35 + q.size, 1.2, DUST, .35, 1.4); q.v.y *= -.28; q.v.x *= .55; q.v.z *= .55; q.w.multiplyScalar(.45); if (Math.abs(q.v.y) < .4) q.rest = true; } }
      if (!q.rest) { const a = q.w.length() * dt; if (a > 1e-5) q.q.premultiply(_dq.setFromAxisAngle(_ax.copy(q.w).normalize(), a)).normalize(); }
      if (!q.target) q.hot = Math.max(0, q.hot - dt * .25);
      const o = n++ * 16; D[o] = q.p.x; D[o + 1] = q.p.y; D[o + 2] = q.p.z; D[o + 3] = q.size * Math.min(1, q.t * 2); D[o + 4] = q.q.x; D[o + 5] = q.q.y; D[o + 6] = q.q.z; D[o + 7] = q.q.w; D[o + 8] = q.r; D[o + 9] = q.g; D[o + 10] = q.b; D[o + 11] = q.hot; D[o + 12] = q.sx; D[o + 13] = q.sy; D[o + 14] = q.sz; D[o + 15] = q.flat;
    }
    upload(f, n);
  }

  // -------------------------------------------------------------- things a bullet can hit: ctx.fire and ctx.explode are wrapped, so every gun and blast finds them
  const targets = [], _a = V(), _b = V(), _c = V(), _d = V();
  const target = (p, r, hp, hit, air = false) => { const t = {p, r, hp, hit, air, on: true}; targets.push(t); return t; };
  function strike(t, dmg, at) { if (!t.on || !(dmg > 0)) return; t.hp -= dmg; if (t.hp <= 0) t.on = false; try { t.hit(t, at, t.hp <= 0); } catch (e) { console.warn('events: ' + e.message); } }
  const oldFire = ctx.fire, oldExplode = ctx.explode;
  const myFire = o => {
    const res = oldFire(o); if (!targets.length || !res || o.team === 'enemy' || !ok(o.from) || !ok(o.dir)) return res;
    _a.copy(o.dir).normalize(); const open = res.kind === 'air', max = open ? 220 : _b.copy(res.point).sub(o.from).length() + .6; let best = null, bt = max;
    for (const t of targets) { if (!t.on) continue; _b.copy(t.p).sub(o.from); const along = _b.dot(_a), r = t.r + along * (t.air ? .012 : .006); if (along < 0 || along - r > bt) continue; if (_b.lengthSq() - along * along < r * r) { best = t; bt = Math.max(0, along - r); } }
    if (best) { _c.copy(o.from).addScaledVector(_a, bt); fx('sparks', _c, _d.copy(_a).negate(), _a); say('metal', _c); if (o.team === 'player') { G.hits = (G.hits || 0) + 1; ctx.addScore?.(10); } strike(best, o.dmg ?? 1, _c); }
    return res;
  };
  const myExplode = o => { oldExplode(o); if (o && ok(o.p) && o.team !== 'enemy') for (let i = targets.length; i--;) { const t = targets[i]; if (t?.on && t.p.distanceTo(o.p) < (o.r ?? 3) + t.r) strike(t, o.dmg ?? 4, o.p); } };
  if (oldFire) ctx.fire = myFire; if (oldExplode) ctx.explode = myExplode;
  const blast = (p, r, dmg, force, size) => { try { oldExplode?.({p, r, dmg, force, team: 'world', size}); } catch {} };
  const push = (p, r, v, dt) => { call(ctx.phys, N.push, p, r, v, dt); call(ctx.army, N.push, p, r, v, dt); };
  const units = () => Array.isArray(ctx.army?.units) ? ctx.army.units : [];
  function hurtUnits(p, r, dmg, dir) { for (const u of units()) if (u?.alive && u.root && _d.copy(u.root.position).sub(p).setY(0).lengthSq() < r * r) call(ctx.army, N.hurt, u, dmg, u.root.position, dir, 'body', 'world'); }

  // -------------------------------------------------------------- places from the layout, with stand-ins
  const spot = e => Array.isArray(e) ? {p: V(...e)} : e?.p ? {...e, p: V(...e.p)} : null;
  function spots(key, types, other) {  // a layout list, else props of that type, else made up ('mine': nobody else draws it)
    const own = Array.isArray(L[key]) ? L[key].map(spot).filter(s => s && ok(s.p)) : [];
    if (own.length) return own.map(s => ({...s, mine: !s.id && !s.prop}));
    const from = (L.props || []).filter(p => types.includes(p.type) && Array.isArray(p.p)).map(p => ({id: p.id, p: V(...p.p), size: p.size})); if (from.length) return from;
    return other.map(([x, y, z, e]) => ({p: V(x, gy(x, z) + y, z), mine: true, ...e}));
  }

  // -------------------------------------------------------------- the ground: cracks on it
  function crackShape() {  // jagged strips that open from their root: x = across (-1..1), y = when it opens
    const pos = [], k = [], idx = [], at = [[-.9, -5.2, 2.2], [3.4, -7.5, 4.3], [-5.5, -10.5, 5.6], [2.2, -3, 3.3], [-3, -13, 1.2]];
    const STEP = .11, run = (x, z, a, len, w, t0) => {  // it zigzags round its own heading and keeps splitting into thinner ones
      const n = Math.ceil(len / STEP); let row = -1, turn = 0;
      for (let i = 0; i <= n; i++) {
        const f = i / n, half = w * (1 - f * .8) * rr(.75, 1.25), h = a + turn, sx = -Math.sin(h), sz = Math.cos(h), g = gy(x, z); if (Math.abs(g - gy(x + sx * .3, z + sz * .3)) > .15 || i && Math.abs(g - pos[row * 3 + 1] + .012) > .15) break;
        const b = pos.length / 3; for (const s of [-1, 1]) { pos.push(x + sx * half * s, g + .012, z + sz * half * s); k.push(s, t0 + f * len / 9, half); } if (i) idx.push(row, b, row + 1, row + 1, b, b + 1); row = b;
        if (w > .012 && R() < .075 && i > 3) run(x, z, a + rr(.45, 1.1) * (R() < .5 ? -1 : 1), len * rr(.2, .5), w * .55, t0 + f * len / 9);
        turn = turn * .55 + rr(-.6, .6); a += rr(-.07, .07); x += Math.cos(a + turn) * STEP; z += Math.sin(a + turn) * STEP;
      }
    };
    for (const [x, z, a] of L.cracks || at) run(x, z, a, rr(5, 7.5), .034, rr(0, .3));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aK', new THREE.Float32BufferAttribute(k, 3)); g.setIndex(idx); return g;
  }
  // -------------------------------------------------------------- the disasters. len: seconds of each phase (thing: Infinity = until the last wave is beaten)
  const S = {name: '', phase: '', i: 0, t: 0, pt: 0, k: 0, len: null, opt: {}, x: {}};
  const goal = {done: 0, of: 0}, out = {name: '', phase: '', t: 0, goal, failed: false, text: ''};
  const due = {}; function every(k, s, dt) { due[k] = (due[k] ?? s * R()) - dt; if (due[k] > 0) return false; due[k] = Math.max(s, .01); return true; }  // no name = no memory
  const SM = ['sm0', 'sm1', 'sm2', 'sm3'], GL2 = ['gl0', 'gl1'], TORCH = [.8, .85, .95], TORCH_L = [.95, .97, 1], ALLY = [.3, .55, 1], EYE = [1, .75, .6], EYE_L = [1, .8, .65], ALARM = [1, .06, .03], ALARM_L = [1, .07, .04], BOLT_L = [.72, .82, 1], METEOR_L = [1, .5, .18], SIDES = ['right', 'left'];  // made once, not every frame
  const lampSpots = (L.lamps || []).filter(l => Array.isArray(l.p) && l.p.every(Number.isFinite)).map(l => ({l, p: V(...l.p)}));
  const field = (far = 60) => { _a.set(rr(-26, 26), 0, -rr(14, far)); _a.y = gy(_a.x, _a.z); return _a; };
  const X = {};

  X.quake = {
    len: [5, 4, 5, 15, 13], need: ['puffs', 'chunks', 'cracks'], text: ['משהו רועד מתחת לרצפה…', 'רעידת אדמה! התרחקו מהמדפים', 'זה מתחזק. החזיקו מעמד', 'זהירות, חפצים נופלים!', 'הרעידה נחלשת. ייתכנו רעידות משנה'],
    start() { grow.value = 0; show('cracks'); },
    step(dt, x) {
      const t = S.pt, wob = .75 + .25 * Math.sin(S.t * 2.1) * Math.sin(S.t * .77);
      const s = S.i === 0 ? .04 * S.k : S.i === 1 ? .3 * Math.exp(-Math.pow((t - 1.1) / .6, 2)) + .06 : S.i === 2 ? mix(.12, .6, S.k) * wob : S.i === 3 ? smooth(0, .12, S.k) * smooth(1, .72, S.k) * wob * 1.05 + .12 * (1 - S.k) : S.i === 4 ? .42 * Math.exp(-Math.pow((t - 5.5) / .8, 2)) + .16 * Math.exp(-Math.pow((t - 9.5) / .5, 2)) + .05 * (1 - S.k) : 0;
      x.s = s; if (s > .02 || x.on) { call(ctx.phys, N.quake, s); x.on = s > .02; } if (!x.sound && S.t > .3) { x.sound = true; loop('quake', 1); } moveLoop('quake', s);
      if (S.i >= 2) grow.value = Math.min(1.35, grow.value + dt * s * .11);
      if (s > .05 && every('pulse', .09, dt)) pulse(clamp(s * .7 * rr(.6, 1), 0, .7), 90);
      if (s > .1) {
        const rate = .11 / s;
        if (every('sift', rate, dt)) { const l = lampSpots.length ? lampSpots[Math.floor(R() * lampSpots.length)].p : V(rr(-8, 8), 5.6, rr(-13, -2)), a = rr(-1.2, 1.2), b = rr(-1.2, 1.2), n = Math.min(-2.2, l.z + b); for (let i = 0; i < 4; i++) puff(l.x + a, l.y - .1 - i * .28, n, rr(-.1, .1), -rr(.6, 1.3), rr(-.1, .1), rr(.16, .34), rr(2, 3.2), DUST, .55 * Math.min(1, s * 2), 3.2, .55, .5); if (s > .3) for (let i = 0; i < 3; i++) chunk(l.x + a, l.y - .1, n, rr(-.5, .5), 0, rr(-.5, .5), rr(.03, .12), [.3, .285, .26], 9, 1, .55, 1.2); }
        if (s > .35 && every('floor', .22, dt)) { const px = rr(-9, 9), pz = rr(-14, -2.4), y = gy(px, pz); puff(px, y + .15, pz, rr(-.4, .4), .25, rr(-.4, .4), .6, 3, DUST, .36, 2.6); }
        if (s > .4 && every('flick', .13, dt)) grade({exposure: R() < .4 ? .55 : 1}, 12);
        if (s > .3 && every('metal', .35, dt)) { const l = lampSpots[Math.floor(R() * lampSpots.length)]; if (l) say(R() < .3 ? 'collapse' : 'metal', l.p); }
        if (s > .45 && every('stumble', .5, dt)) push(field(14), 9, _b.set(rr(-3, 3), 0, rr(-3, 3)), .12);
      } else if (day.want !== 1) grade({exposure: 1}, 2);
    },
    stop() { call(ctx.phys, N.quake, 0); }};

  function power(p, on) {  // one lamp: its bulb (the dark version of the prop), the shaft of light under it
    const t = ctx.phys?.get?.(p.l.id); if (t?.live && t.slot?.mesh && t.slotHurt?.mesh && !t.broken && (on ? p.off : !t.hurt)) { t.hurt = !on; p.off = !on; try { for (const [s, v] of [[t.slot, on], [t.slotHurt, !on]]) { s.mesh.setMatrixAt(s.id, t.matrix); s.mesh.setVisibleAt(s.id, v); s.on = v; } } catch {} }
    const a = scene.getObjectByName('fx')?.children.find(m => /shaft/.test(m.name + m.material?.name))?.geometry?.attributes, A = a?.iA, C = a?.iC; if (!A || !C) return;
    for (let i = 0; i < A.count; i++) if (Math.abs(A.getX(i) - p.p.x) + Math.abs(A.getY(i) - p.p.y) + Math.abs(A.getZ(i) - p.p.z) < .01) { if (!on) p.shaft = C.getW(i) || p.shaft; C.setW(i, on ? p.shaft || 0 : 0); (C.data || C).needsUpdate = true; }
  }
  X.blackout = {
    len: [3, 3, 3.2, Infinity, 5], need: ['cones', 'beacon', 'shades'], text: ['האורות מהבהבים…', 'מישהו מנתק את החשמל', 'החשמל נופל!', 'אין חשמל. חפשו את העיניים האדומות', 'החשמל חוזר'],
    start(x) {
      x.order = lampSpots.slice().sort((a, b) => a.p.z - b.p.z); x.next = 0; x.lamps = x.order.length ? [0, Math.floor(x.order.length / 2), x.order.length - 1].map(i => x.order[i].p) : [V(-6, 3, -6), V(6, 3, -9)];
      const f = family('beacon'); x.b = [[-4.9, -2.2], [4.9, -2.2], [0, -14.2]].map(([a, b]) => V(a, gy(a, b) + 2.6, b)); x.b.forEach((p, i) => { f.data.set([p.x, p.y, p.z, 0, 0, 0, 1.6, 1], i * 8); }); upload(f, x.b.length); f.mesh.visible = false; family('cones');
    },
    step(dt, x) {
      if (S.i < 2 && every('flick', S.i ? .16 : .5, dt)) { const d = R() < .45; grade({exposure: d ? .5 : 1}, 14); if (d && R() < .5 && x.order.length) say('zap', x.order[Math.floor(R() * x.order.length)].p); }
      if (S.i === 2) { const n = Math.ceil(S.k * x.order.length); while (x.next < n) { const e = x.order[x.next++]; call(W, ['darken'], W.grade ? e.l : {...e.l, energy: (e.l.energy || 100) * 5, r: (e.l.r || 5) * 1.3}); power(e, false); say('lamp', e.p); fx('light', e.p, [.7, .85, 1], 10, 6, .1); } grade({exposure: mix(1, .2, S.k), tint: [.75, .8, 1.1], sat: .7}, 4); }
      if (S.i === 3 && !x.dark) { x.dark = true; grade({exposure: .2, tint: [1.1, .72, .66], sat: .7}, 2); say('siren', 1); F.beacon.mesh.visible = true; }
      if (S.i === 4 && !x.back) { x.back = true; call(W, ['relight']); for (const e of x.order) power(e, true); grade({exposure: 1}, 3); F.beacon.mesh.visible = false; for (const e of x.order) if (R() < .3) say('lamp', e.p); }
      if (F.cones && S.i >= 2) this.beams(dt, x);
    },
    beams(dt, x) {
      const f = F.cones, D = f.data; let n = 0; const put = (p, d, len, wide, c, a) => { if (n >= CONES || !ok(p) || !ok(d)) return; const o = n++ * 12; D[o] = p.x; D[o + 1] = p.y; D[o + 2] = p.z; D[o + 3] = len; D[o + 4] = d.x; D[o + 5] = d.y; D[o + 6] = d.z; D[o + 7] = wide; D[o + 8] = c[0]; D[o + 9] = c[1]; D[o + 10] = c[2]; D[o + 11] = a; };
      const cover = F.shades, C = cover.data; let m = 0;  // the bulbs are bright in the baked picture: a dark lamp hides each one, and swings with it
      if (S.i === 2 || S.i === 3) for (const e of x.order) { const t = ctx.phys?.get?.(e.l.id); if (!e.off || !t?.live || t.broken || !t.size || m >= 24) continue; const o = m++ * 16; C[o] = t.p.x; C[o + 1] = t.p.y; C[o + 2] = t.p.z; C[o + 3] = 1.12; C[o + 4] = t.q.x; C[o + 5] = t.q.y; C[o + 6] = t.q.z; C[o + 7] = t.q.w; C[o + 8] = C[o + 9] = C[o + 10] = .025; C[o + 11] = 0; C[o + 12] = t.size.x; C[o + 13] = t.size.y; C[o + 14] = t.size.z; C[o + 15] = 0; }
      upload(cover, m);
      const steady = Math.max(dt, .004), on = S.i === 3 ? 1 : 0; if (!on) return upload(f, 0);
      for (const s of SIDES) {  // a torch on each gun
        if (typeof ctx.weapons?.torch === 'function') { let on = false; try { on = ctx.weapons.torch(s, _a, _d); } catch {} if (!on || !ok(_a) || !ok(_d)) continue; } else { const h = ctx.hands?.[s]?.ray; if (!h?.matrixWorld || !ctx.hands[s].source) continue; _a.setFromMatrixPosition(h.matrixWorld); _d.set(0, 0, -1).transformDirection(h.matrixWorld); }
        put(_a, _d, 7, .2, TORCH, .07);
        let r = null; try { r = ctx.phys?.ray?.(_a, _d, 26, {props: true}); } catch {} const t = r ? r.t : 26; _b.copy(_a).addScaledVector(_d, Math.max(.2, t - Math.min(1.1, t * .3))); fx('light', _b, TORCH_L, 1.5 + t * .42, 2.6 + t * .34, steady, .001);
      }
      let lit = 0; for (const u of units()) if (u?.alive && u.type === 'drone' && u.root) { const p = u.root.position; _a.copy(head).sub(p).normalize(); const w = S.t * .8 + (u.id || 0) * 2.1; _a.x += Math.sin(w) * .45; _a.y = Math.min(_a.y - .35 + Math.sin(w * 1.7) * .15, -.12); _a.normalize(); put(p, _a, 9, .19, u.team === 'ally' ? ALLY : EYE, .22); if (lit++ < 2) { _b.copy(p).addScaledVector(_a, 3); fx('light', _b, EYE_L, 2.6, 4, steady, .001); } }
      const turn = S.t * 3.4; for (let i = 0; i < x.b.length; i++) { const p = x.b[i]; for (let s = 0; s < 4; s += Math.PI) { _d.set(Math.cos(turn + i + s), -.12, Math.sin(turn + i + s)).normalize(); put(p, _d, 4, .4, ALARM, .2); } } _b.copy(x.b[Math.floor(S.t * .8) % x.b.length]); _b.x += Math.cos(turn); _b.z += Math.sin(turn); _b.y -= .3; fx('light', _b, ALARM_L, 16 * Math.pow(Math.abs(Math.sin(S.t * .8 * Math.PI)), .7), 11, steady, .001);
      upload(f, n);
    },
    stop(x) { call(W, ['relight']); for (const e of x.order || []) power(e, true); }};

  X.sandstorm = {
    len: [6, 8, 20, Infinity, 12], need: ['wall', 'streaks', 'puffs'], text: ['הרוח פסקה. שקט מדי…', 'קיר חול באופק!', 'סופת חול בדרך. תפסו עמדה', 'רואים רק כמה מטרים. הקשיבו', 'הסופה חולפת'],
    start(x) { x.y = gy(0, -60); sand.value.set(-420, 30, 0, x.y); show('wall'); },
    step(dt, x) {
      const w = sand.value; if (S.i < 3) { const far = S.i === 0 ? mix(-420, -390, S.k) : S.i === 1 ? mix(-390, -300, S.k) : -300 + 312 * Math.pow(S.k, 1.35); w.x = far; w.z = smooth(0, .8, S.i === 0 ? S.k : 1); w.y = mix(30, 54, smooth(-400, -150, far)); }
      if (S.i === 3 && F.wall.mesh.visible) { w.x += dt * 22; w.z -= dt * .6; if (w.z <= 0) show('wall', false); }
      const near = S.i === 2 ? smooth(.5, 1, S.k) : S.i === 3 ? 1 : S.i === 4 ? 1 - S.k : 0; x.near = near;
      if (S.i === 0 && !x.g0) { x.g0 = 1; grade({exposure: .95, tint: [1.04, 1, .92]}, .5); } if (S.i === 1 && !x.g1) { x.g1 = 1; grade({exposure: .88, tint: [1.1, .98, .82], fog: .3, near: 20, far: 260, fogColor: [.62, .43, .26]}, .4); } if (S.i === 2 && S.k > .55 && !x.g2) { x.g2 = 1; grade({exposure: .72, tint: [1.15, .92, .68], fog: .85, near: 5, far: 60, fogColor: [.52, .34, .19]}, .45); } if (S.i === 2 && S.k > .82 && !x.g5) { x.g5 = 1; grade({exposure: .66, tint: [1.15, .9, .65], fog: 1, near: 2, far: 24, fogColor: [.46, .3, .165]}, .9); } if (S.i === 3 && !x.g3) { x.g3 = 1; grade({exposure: .62, tint: [1.15, .88, .62], fog: 1, near: 1.5, far: 15, fogColor: [.44, .28, .15]}, .8); } if (S.i === 4 && !x.g4) { x.g4 = 1; grade({exposure: 1, fog: .25, near: 10, far: 220, fogColor: [.6, .45, .3]}, .3); }
      const gust = .8 + .2 * Math.sin(S.t * .9) + .15 * Math.sin(S.t * 2.3); level('wind', S.i === 0 ? .1 : S.i === 1 ? .3 : mix(.35, 1, near) * gust); k1.value = near * gust; show('streaks', near > .02); boxU.value.x = head.x; boxU.value.y = head.y; boxU.value.z = head.z;
      if (S.i === 2 && w.x > -190 && every('foot', .09, dt)) { const px = rr(-55, 55), pz = w.x + rr(4, 16) + 9; if (pz < head.z - 9) puff(px, gy(px, clamp(pz, -109, 10)) + 1, pz, rr(-2, 2), rr(.5, 2), rr(7, 13), rr(2.5, 4.5), 2.2, SAND, .5, 1.2, 0, .3); }
      if (near > .3 && every('wisp', .2, dt)) { const a = rr(-1.2, 1.2), d = rr(7, 13), px = head.x + Math.sin(a) * d + 5, pz = head.z - Math.cos(a) * d - 3; puff(px, gy(px, pz) + rr(.3, 2.6), pz, wind.x * .8, rr(-.2, .4), wind.z * .8, rr(1.6, 2.8), 2, SAND, .2 * near, .7, 0, .05); }
      if (near > .2 && every('wpush', .1, dt)) { _a.set(rr(-22, 22), 0, -rr(4, 40)); _a.y = gy(_a.x, _a.z) + .6; push(_a, 9, _b.copy(wind).multiplyScalar(.32 * near), .1); }
    }};

  X.lightning = {
    len: [6, 6, 8, Infinity, 12], need: ['clouds', 'bolt', 'puffs'], text: ['העננים מכסים את השמש', 'סופת ברקים מתקרבת', 'גשם. התרחקו מעמודים וממתכת', 'ברקים! התרחקו מעצמים גבוהים', 'הסופה מתרחקת'],
    start(x) { cloud.value.set(-1e4, 0, 0, 105); show('clouds'); family('bolt'); const tall = ['pole', 'mast', 'streetlamp', 'floodlight', 'antenna', 'tree', 'wreck', 'gate', 'tent']; x.posts = [...spots('posts', tall, [[-12, 7, -22], [14, 7, -30], [-20, 7, -44], [6, 7, -52], [24, 7, -60]]), ...(L.posts ? spots('', tall, []) : [])].map(s => ({...s, top: s.mine ? s.p.y : s.p.y + (s.size?.[1] || 1) / 2})); x.wait = 4; x.hum = -1; x.k = 0; x.far = 3; },
    step(dt, x) {
      cloud.value.z = S.i === 0 ? smooth(0, 1, S.k) * .7 : S.i < 4 ? mix(cloud.value.z, 1, .4 * dt) : mix(1, .25, S.k);
      if (S.i === 0 && !x.g0) { x.g0 = 1; grade({exposure: .75, tint: [.9, .95, 1.02], sat: .8}, .25); } if (S.i === 1 && !x.g1) { x.g1 = 1; grade({exposure: .5, tint: [.82, .9, 1.08], sat: .65, fog: .4, near: 30, far: 240, fogColor: [.12, .14, .17]}, .3); } if (S.i === 2 && !x.g2) { x.g2 = 1; grade({exposure: .4, tint: [.8, .9, 1.1], sat: .6, fog: .6, near: 15, far: 170, fogColor: [.1, .115, .14]}, .3); fx('rainOn', true); } if (S.i === 4 && !x.g4) { x.g4 = 1; grade({exposure: .85, tint: [.95, 1, 1.03]}, .15); fx('rainOn', false); }
      level('wind', [.1, .3, .5, .6, .2][S.i]); level('rain', [0, .1, .8, 1, .15][S.i]);
      if ((x.far -= dt) <= 0 && S.i < 4) { x.far = rr(3, 8) / (1 + S.i * .4); const a = rr(-1.1, 1.1), d = rr(170, 330); this.bolt(x, _a.set(Math.sin(a) * d, gy(0, -100) - 2, -Math.cos(a) * d), .75, d); }
      if (S.i === 3) {
        if (x.hum < 0 && (x.wait -= dt) <= 0) { for (let n = 0; n < 12 && x.hum < 0; n++) { const s = x.posts[Math.floor(R() * x.posts.length)]; if (s && s !== x.last && Math.hypot(s.p.x - head.x, s.p.z - head.z) > 7 && (n > 8 || s.p.z < head.z - 6)) { x.at = s; x.hum = 1.7; } } if (x.hum < 0) x.wait = 1; }
        if (x.hum >= 0) { x.hum -= dt; const s = x.at; if (every('corona', .11, dt)) { _a.set(s.p.x, s.top, s.p.z); fx('sparks', _a, UP, null, 3); fx('light', _a, [.45, .55, 1], 12 * (1.8 - x.hum), 7, .1); if (R() < .4) say('zap', _a); }  // the metal hums and glows before it is hit
          if (x.hum < 0) { x.last = s; x.wait = rr(3.5, 7); _a.set(s.p.x, s.top, s.p.z); this.bolt(x, _a, 1.15, _a.distanceTo(head)); blast(_a.clone(), 3.4, 5, 10, .9); _a.y = gy(s.p.x, s.p.z); hurtUnits(_a, 4.5, 6, UP); for (let i = 0; i < 6; i++) puff(s.p.x, _a.y + .3, s.p.z, rr(-3, 3), rr(.5, 2), rr(-3, 3), .8, 1.8, STEAM, .4, 2); if (head.distanceTo(_a) < 25) pulse(.8, 160); if (head.distanceTo(_a) < 3.5) ctx.hurtPlayer?.(1, _a); }
        }
      }
      this.flash(dt, x);
    },
    bolt(x, end, power, dist) {  // midpoint displacement with branches, into one buffer
      const f = family('bolt'), D = f.data; let n = 0; const seg = (a, b, w, k) => { if (n >= BOLT) return; const o = n++ * 8; D[o] = a.x; D[o + 1] = a.y; D[o + 2] = a.z; D[o + 3] = w; D[o + 4] = b.x; D[o + 5] = b.y; D[o + 6] = b.z; D[o + 7] = k; };
      const top = cloud.value.w - 8 - 78 * Math.min(1, dist / 560) ** 2, H = Math.max(20, top - end.y), p = V(end.x + rr(-.25, .25) * H, end.y + H, end.z + rr(-.2, .2) * H), q = V(), steps = 64;
      const walk = (from, to, count, w, k, deep) => { const a = from.clone(), dx = (to.x - from.x) / count, dy = (to.y - from.y) / count, dz = (to.z - from.z) / count, s = Math.hypot(dx, dy, dz); let ox = 0, oz = 0, oy = 0; for (let i = 1; i <= count; i++) { const e = 1 - i / count; ox = ox * .86 + rr(-1, 1) * s * .95; oz = oz * .86 + rr(-1, 1) * s * .95; oy = rr(-.3, .3) * s; const free = Math.min(1, e * 5); q.set(from.x + dx * i + ox * free, from.y + dy * i + oy * free, from.z + dz * i + oz * free); const thin = deep ? e : 1; seg(a, q, w * (deep ? .3 + .7 * e : 1), k * (deep ? .25 + .75 * thin : 1)); a.copy(q); if (deep < 2 && i > 5 && i < count - 4 && R() < (deep ? .1 : .24)) { const l = s * rr(5, 20), a2 = rr(0, TAU); walk(q.clone(), V(q.x + Math.cos(a2) * l * .7, q.y - l * rr(.5, 1), q.z + Math.sin(a2) * l * .7), 8 + Math.floor(R() * 12), w * .5, k * .42, deep + 1); } } };
      walk(p, end, steps, .055 * power, 1, 0); upload(f, n); x.k = x.k0 = power; x.age = 0; x.re = [rr(.07, .12), rr(.16, .24)]; U.uFlashP.value.set(end.x, end.y + H * .55, end.z); x.end = end.clone(); x.dist = dist; x.thunder = clamp(dist / 343, .02, 1.6);
    },
    flash(dt, x) {  // return strokes: it flickers two or three times. The light is a real one, so walls towards it light up
      if (x.thunder > 0 && (x.thunder -= dt) <= 0) say('thunder', x.dist); if (!(x.k0 > 0)) { U.uFlash.value = 0; return; }
      x.age += dt; const g = (t0, fall) => x.age >= t0 ? Math.exp(-(x.age - t0) / fall) : 0, v = Math.max(g(0, .05), g(x.re[0], .045) * .8, g(x.re[1], .11) * .9); family('bolt').u.uK.value = v * x.k0; const near = clamp(90 / Math.max(30, x.dist), .2, 1.6); U.uFlash.value = v * near * .5;
      if (v > .03) { _c.copy(x.end); _c.y += 22; const D = _c.distanceTo(head) + 60; fx('light', _c, BOLT_L, 4500 * v * near, D * 1.6, Math.max(dt, .004), .001); } if (x.age > .75) { x.k0 = 0; U.uFlash.value = 0; upload(F.bolt, 0); }
    },
    stop() { fx('rainOn', false); }};

  X.tornado = {
    len: [6, 8, 9, 58, 14], need: ['clouds', 'funnel', 'skirt', 'orbit', 'puffs', 'chunks'], text: ['הרוח משנה כיוון', 'אזהרת טורנדו! הישארו כפופים', 'המשפך יורד אל הקרקע', 'טורנדו בשטח! התכופפו', 'הטורנדו מתפוגג'],
    start(x) { x.path = (L.tornado || [[-34, -92], [-26, -62], [2, -46], [24, -30], [10, -22], [-17, -27], [-24, -44], [6, -66], [34, -88]]).map(p => V(p[0] ?? p.x, 0, p.length > 2 ? p[2] : p[1])); x.p = x.path[0].clone(); x.p.y = gy(x.p.x, x.p.z); x.curve = new THREE.CatmullRomCurve3(x.path); x.curve.getLengths(120); cloud.value.set(x.p.x, x.p.z, 0, 88); show('clouds'); x.carry = 0; x.throwAt = 6; x.flying = null; },
    step(dt, x) {
      cloud.value.z = S.i === 0 ? smooth(0, 1, S.k) * .75 : S.i < 4 ? toward(cloud.value.z, .95, dt * .1) : mix(.95, .3, S.k); const c = x.p;
      if (S.i === 0 && !x.g0) { x.g0 = 1; grade({exposure: .8, tint: [.95, 1, .92], sat: .85}, .3); } if (S.i === 1 && !x.g1) { x.g1 = 1; say('siren', 1); grade({exposure: .62, tint: [.9, 1.02, .9], sat: .75, fog: .35, near: 30, far: 260, fogColor: [.3, .3, .25]}, .3); } if (S.i === 4 && !x.g4) { x.g4 = 1; grade({exposure: .95}, .2); endLoop('tornado'); }
      const s = S.i === 2 ? smooth(0, 1, S.k) : S.i === 3 ? 1 : S.i === 4 ? 1 - smooth(0, .75, S.k) : S.i === 1 ? .16 * S.k : 0; x.s = s; fun2.value.x = s;
      if (S.i >= 3) { const u = S.i === 3 ? S.k : 1; x.curve.getPointAt(clamp(u, 0, 1), c); c.x += Math.sin(S.t * .9) * 1.2; } c.y = gy(clamp(c.x, -40, 40), clamp(c.z, -109, 10)); if (!ok(c)) return;
      if (c.distanceTo(head) < 13) { _a.copy(c).sub(head).setY(0).normalize(); c.x = head.x + _a.x * 13; c.z = head.z + _a.z * 13; }  // never over the player
      fun.value.set(c.x, c.y, c.z, 86); fun2.value.y = Math.sin(S.t * .21) * 9; fun2.value.z = Math.cos(S.t * .17) * 7; cloud.value.x = c.x + fun2.value.y; cloud.value.y = c.z + fun2.value.z;
      show('funnel', s > .02); show('skirt', s > .3); show('orbit', s > .4); const d = c.distanceTo(head); level('wind', clamp(.25 + s * (1.1 - d / 90), .1, 1)); if (S.i >= 2 && S.i < 4) { loop('tornado', c); moveLoop('tornado', c); }
      if (s > .3 && every('field', .034, dt)) {  // eight little winds round the axis: along the circle, inwards, up
        const h = .034; for (let i = 0; i < 8; i++) { const a = i / 8 * TAU + S.t, co = Math.cos(a), si = Math.sin(a), r = i & 1 ? 3 : 7.5; _a.set(c.x + co * r, c.y + (i & 1 ? 3.2 : 1.6), c.z + si * r); _b.set(si * 17 - co * 15, i & 1 ? 25 : 14, -co * 17 - si * 15).multiplyScalar(s); push(_a, i & 1 ? 5 : 4.6, _b, h); } }
      if (s > .5 && every('grind', .5, dt)) hurtUnits(c, 5, 1.2, UP);
      if (s > .2 && every('trail', .34, dt)) puff(c.x + rr(-5, 5), c.y + .6, c.z + rr(-5, 5), rr(-2, 2), rr(.2, 1), rr(-2, 2), rr(2, 3.4), rr(2, 3.5), DUST, .42 * s, 1.3);
      if (d < 28 && every('hand', .1, dt)) pulse(clamp((28 - d) / 40, .05, .4) * s, 80);
      if (S.i === 3 && !x.flying && (x.throwAt -= dt) <= 0) { x.throwAt = rr(5, 9); if (d < 34) { _a.set(c.x, c.y + 4, c.z); const tm = clamp(d / 15, 1, 2); _b.set(head.x + rr(-.3, .3), gy(head.x, head.z) + 1.62, head.z).sub(_a).divideScalar(tm); const q = chunk(_a.x, _a.y, _a.z, _b.x, _b.y, _b.z, .55, [.32, .22, .13], 5, 2.4, .09, .4); q.flat = 1; q.target = x; q.w.multiplyScalar(1.5); x.flying = q; say('whoosh', q.p); } }  // a plank at head height: duck
      if (x.flying) { const q = x.flying; if (!q.on || q.target !== x) x.flying = null; else if (q.p.distanceTo(head) < .42) { ctx.hurtPlayer?.(1, q.p); pulse(1, 160); q.target = x.flying = null; } else if (q.p.z > head.z + 1 && _a.copy(q.p).sub(head).dot(q.v) > 0) q.target = x.flying = null; }
    }};

  X.debris = {
    len: [6, 5, 5, 66, 9], need: ['trails', 'chunks', 'puffs'], text: ['משהו מתפרק גבוה בשמיים', 'שברי לוויין בדרך לעיר! פוצצו אותם באוויר', 'הנה הם באים', '', 'השמיים נקיים'],
    start(x) { goal.of = S.opt.count || 18; x.sent = x.landed = x.gone = 0; x.live = []; x.wait = 0; x.streak = V(-120, 190, -330); const own = Array.isArray(L.buildings) ? L.buildings.map(b => spot(b)?.p || (b.min && b.max ? V((b.min[0] + b.max[0]) / 2, b.max[1], (b.min[2] + b.max[2]) / 2) : null)).filter(ok) : []; x.aims = own.length ? own : null; family('trails'); },
    drop(x) {
      const a = x.aims && R() < .5 ? x.aims[Math.floor(R() * x.aims.length)] : null, end = a ? a.clone() : V(rr(-26, 26), 0, -rr(13, 62)); if (!a) end.y = gy(end.x, end.z); if (end.z > -12) end.z = -12; const tm = rr(6.5, 9), from = V(end.x * .5 + rr(-70, 70), rr(105, 140), end.z - rr(60, 110)), v = V().copy(end).sub(from).divideScalar(tm), size = rr(1, 1.9);
      const q = chunk(from.x, from.y, from.z, v.x, v.y, v.z, size, [.24, .24, .26], tm + 1, rr(.8, 1.3), rr(.5, 1), rr(.8, 1.4)); q.hot = 1; q.w.multiplyScalar(.6); const o = {q, end, tm, t: 0, seed: R() * 9, cry: false, on: true}; q.target = o; x.live.push(o); x.sent++;
      o.t0 = target(q.p, size * .8 + .55, size > 1.5 ? 3 : 2, (t, at, dead) => { q.hot = 1.3; if (dead) this.pop(x, o); }, true);
    },
    end(o) { o.on = false; o.t0.on = false; o.q.on = false; o.q.target = null; const i = targets.indexOf(o.t0); if (i >= 0) targets.splice(i, 1); },
    pop(x, o) { const q = o.q, p = q.p; this.end(o); goal.done++; x.gone++; ctx.addScore?.(120); fx('explosion', p, 2.2); say('boom', p, 1.2); fx('light', p, [1, .7, .4], 2500, 70, .4); for (let i = 0; i < 7; i++) { const c = chunk(p.x, p.y, p.z, q.v.x * .4 + rr(-9, 9), q.v.y * .3 + rr(-4, 9), q.v.z * .4 + rr(-9, 9), q.size * rr(.15, .4), [.2, .2, .21], 5); c.hot = 1; } for (let i = 0; i < 6; i++) puff(p.x + rr(-1, 1), p.y + rr(-1, 1), p.z + rr(-1, 1), q.v.x * .2 + rr(-3, 3), rr(-2, 2), q.v.z * .2 + rr(-3, 3), rr(1.6, 2.6), rr(2, 4), SMOKE, .7, 1.8); },
    hit(x, o) { const p = o.end.clone(); this.end(o); x.landed++; x.gone++; p.y += .3; if (oldExplode) blast(p, 4.5, 6, 16, 2.4); else fx('explosion', p, 2.4); hurtUnits(p, 4, 5, UP); const d = p.distanceTo(head); if (d < 40) pulse(clamp(1.1 - d / 45, .1, .9), 220); for (let i = 0; i < 6; i++) { const c = chunk(p.x, p.y + .4, p.z, rr(-7, 7), rr(4, 11), rr(-7, 7), rr(.12, .5), [.3, .28, .25], 7); c.hot = R() < .4 ? 1 : 0; } for (let i = 0; i < 7; i++) puff(p.x + rr(-1, 1), p.y + .3, p.z + rr(-1, 1), rr(-5, 5), rr(1, 5), rr(-5, 5), rr(1.4, 2.4), rr(2.5, 4.5), DUST, .55, 2, 0, 1); },
    step(dt, x) {
      const f = F.trails, D = f.data; let n = 0; const put = (p, v, len, w, seed) => { const l = v.length() || 1, o = n++ * 8; D[o] = p.x; D[o + 1] = p.y; D[o + 2] = p.z; D[o + 3] = w; D[o + 4] = p.x - v.x / l * len; D[o + 5] = p.y - v.y / l * len; D[o + 6] = p.z - v.z / l * len; D[o + 7] = seed; };
      if (S.i <= 1) { const t = S.i ? S.pt + S.len[0] : S.pt; _b.set(24, -7.5, 9); const parts = S.i ? 7 : t > 3 ? 3 : 1; for (let i = 0; i < parts; i++) { const k = i ? Math.max(0, t - 3) : 0; _a.set(x.streak.x + 24 * t + Math.sin(i * 2.4) * k * 5, x.streak.y - 7.5 * t + Math.cos(i * 3.1) * k * 3.4, x.streak.z + 9 * t); put(_a, _b, 46 - i * 4, i ? 2.4 : 4, i * 1.3); } if (!x.g0 && t > 3) { x.g0 = 1; say('thunder', 300); } }
      if (S.i === 1 && !x.g1) { x.g1 = 1; say('siren', 1); grade({exposure: .9, tint: [1.05, .97, .92]}, .3); }
      if (S.i >= 2 && S.i < 4 && x.sent < goal.of && (x.wait -= dt) <= 0 && x.live.length < 6) { x.wait = mix(4.4, 2.4, x.sent / goal.of) * rr(.7, 1.3); this.drop(x); if (x.sent > 5 && R() < .35 && x.sent < goal.of) this.drop(x); }
      for (let i = x.live.length; i--;) { const o = x.live[i]; if (o.on) { o.t += dt; if (!o.cry && o.tm - o.t < 2.2) { o.cry = true; say('whoosh', o.end); } if (o.t >= o.tm || !o.q.on) this.hit(x, o); else { put(o.q.p, o.q.v, 17 + o.q.size * 6, o.q.size * 1.35, o.seed); put(o.q.p, o.q.v, 7, o.q.size * 2.1, o.seed + 4); if (i < 2 && every(GL2[i], .05, dt)) fx('light', o.q.p, METEOR_L, 900, 60, .1, .2); if (every(SM[i & 3], .12, dt)) puff(o.q.p.x, o.q.p.y, o.q.p.z, 0, .3, 0, o.q.size * .9, 2.6, SMOKE, .36, 1.4); } } if (!o.on) x.live.splice(i, 1); }
      upload(f, n); if (goal.of && x.landed > goal.of / 2) out.failed = true; if (S.i === 3 && x.gone >= goal.of) next(); if (S.i === 4 && !x.g4) { x.g4 = 1; grade({exposure: 1}, .3); }
    },
    say(x) { return `יורטו באוויר: ${goal.done} מתוך ${goal.of}. פגעו בעיר: ${x.landed}`; }, lost: 'יותר מדי שברים פגעו בעיר'};

  // -------------------------------------------------------------- running them
  // the two big city events live in their own files: they draw, grade and wrap ctx.fire themselves, here they only take the place of S
  const kids = {}, names = [...Object.keys(X), ...Object.keys(GUESTS)]; let gone = false, kid = null;
  const guest = n => kids[n] ??= GUESTS[n](ctx);
  const ask = (f, a) => { try { return kid[f](a); } catch (e) { if (!warned.has(f)) { warned.add(f); console.error('events: ' + S.name + ': ' + (e.stack || e.message)); } } };
  function next() { if (S.i < 5) { S.i++; S.phase = PHASES[S.i]; S.pt = 0; S.k = 0; words = -1; } }
  function finished() { try { return G.state === 'play' && G.wave >= (G.waves || 1) - 1 && !!ctx.army?.waveDone?.(); } catch { return false; } }
  function start(name, opt = {}) {
    if (!gone && Object.hasOwn(GUESTS, name)) { stop(); try { kid = guest(name); } catch (e) { console.error('events: ' + name + ': ' + (e.stack || e.message)); return false; } S.name = name; ask('start', opt || {}); return true; }
    if (gone || !Object.hasOwn(X, name)) { if (!gone) console.warn('events: no event ' + name); return false; }
    stop(); S.name = name; S.opt = opt || {}; S.i = -1; S.t = 0; S.len = X[name].len.slice(); S.x = {}; goal.done = goal.of = 0; out.failed = false; next(); for (const k in due) delete due[k];
    for (const k of X[name].need) family(k); X[name].start?.(S.x); return true;
  }
  function clearAll() {
    for (const k in F) { const f = F[k]; f.mesh.visible = false; f.n = 0; } for (const q of P) q.t = 0; for (const q of Q) { q.on = false; q.target = null; } targets.length = 0; U.uFlash.value = 0; k1.value = 0; for (const k in loops) endLoop(k); for (const k of ['wind', 'rain']) if (levels[k]) level(k, 0); day.want = 1; day.fog = own.fog; day.near = own.near; day.far = own.far; day.c.fromArray(horizon); day.rate = .6;
  }
  function stop() { if (kid) { ask('stop'); kid = null; } const e = X[S.name]; if (e) { try { e.stop?.(S.x); } catch (x) { console.warn('events: ' + x.message); } } S.name = S.phase = ''; S.i = 0; S.x = {}; clearAll(); day.now = 1; U.uDay.value = 1; U.uFog.value.set(own.near, own.far, own.fog); U.uFogC.value.fromArray(horizon); if (graded) { graded = false; call(W, N.grade, {}); } out.failed = false; goal.done = goal.of = 0; }
  let words = -1;
  function step(dt) {
    if (gone || !S.name || !(dt > 0) || !Number.isFinite(dt)) return; dt = Math.min(dt, .1); if (kid) { ask('step', dt); return; } const e = X[S.name];
    U.uT.value = (U.uT.value + dt) % 7200; S.t += dt; S.pt += dt; const len = S.i === 3 && S.len[3] === Infinity && S.opt.hold ? S.opt.hold : S.len[S.i] ?? Infinity; S.k = Number.isFinite(len) ? clamp(S.pt / len, 0, 1) : 0;
    try { e.step(dt, S.x); } catch (x) { if (!warned.has(S.name)) { warned.add(S.name); console.error('events: ' + S.name + ': ' + (x.stack || x.message)); } }
    if (S.i < 5 && S.pt >= len) next(); else if (S.i === 3 && S.len[3] === Infinity && !e.say && S.pt > 4 && finished()) next();
    stepDay(dt); stepPuffs(dt); stepChunks(dt);
  }
  function state() {
    const k = kid && ask('state'); if (k) return k;
    out.name = S.name; out.phase = S.phase; out.t = S.t; if (!S.name) { out.text = ''; return out; }
    const e = X[S.name], w = out.failed ? -2 : S.i * 1e5 + Math.floor(S.pt) + goal.done * .01; if (w !== words) { words = w; out.text = out.failed ? e.lost || '' : S.i === 5 ? '' : e.text[S.i] || e.say?.(S.x) || ''; } return out;
  }
  function dispose() {
    if (gone) return; stop(); gone = true; for (const n of Object.keys(kids).reverse()) try { kids[n].dispose(); } catch {}
    if (ctx.fire === myFire) ctx.fire = oldFire; if (ctx.explode === myExplode) ctx.explode = oldExplode; for (const k in F) { F[k].mesh.removeFromParent(); F[k].g.dispose(); F[k].m.dispose(); delete F[k]; } ownNoise?.dispose(); group.removeFromParent();
  }
  if (stage === 'city' && L.sea && L.sea.stop == null) {  // a boulevard that climbs evenly has no steps to stop the wave: its last tongue dies three quarters of a metre below the player
    const top = gy(0, -1); let z = -12; while (z > L.sea.z + 20 && gy(0, z) > top - .75) z--; L.sea.stop = z;
  }
  if (stage === 'city') for (const n in GUESTS) try { guest(n); } catch (e) { console.error('events: ' + n + ': ' + (e.stack || e.message)); }
  for (const n of HOME[stage]) for (const k of X[n].need) family(k);
  return {start, step, stop, state, dispose, names, get targets() { return kid ? kid.targets : targets; }, test: {get S() { return kid ? kid.test.S : S; }, F, U, get kid() { return kid; }, skip(i) { const T = kid ? kid.test : {S, next}; while (S.name && T.S.i < i) T.next(); }, seek(k) { const s = kid ? kid.test.S : S, l = s.len[s.i]; s.pt = (Number.isFinite(l) ? l : 30) * k; }, day, x: () => S.x}};
}
