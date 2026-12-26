// The hall and its props: baked light, detail textures, box-projected reflections, wet floor, and lights that change while playing.
import * as THREE from 'three';
import {GLTFLoader} from './jsm/loaders/GLTFLoader.js';

// the headset holds every picture uncompressed: shrink the ones nobody looks at closely (the border took 1054 MB)
export async function slim(gltf) {
  const made = new Map(), jobs = [];
  gltf.scene.traverse(o => { for (const m of [o.material].flat()) for (const t of Object.values(m || {})) {
    if (!t?.isTexture || !t.image?.width) continue;
    const max = /_(normal|orm)$/.test(t.name) ? 1024 : /^(field|wall|land)$/.test(t.name) ? 2048 : 0;
    if (!max || t.image.width <= max) continue;
    if (!made.has(t.source)) made.set(t.source, createImageBitmap(t.image, {resizeWidth: max, resizeHeight: Math.round(t.image.height * max / t.image.width), resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none'}));
    jobs.push(made.get(t.source).then(b => { t.source.data = b; t.needsUpdate = true; }));
  } });
  await Promise.all(jobs); return gltf;
}

export const MAX_LIGHTS = 6, MAX_SURFACES = 24;
// how each kind of surface looks when layout.json does not say: rough, metal, spec, detail, wet
const DEFAULTS = {concrete: [.8, 0, .5, .8, .5], brick: [.9, 0, .3, .8, 0], metal: [.35, .9, .9, .6, 0], paint: [.4, .1, .7, .6, 0], wood: [.7, 0, .4, .8, 0], cardboard: [.9, 0, .2, .7, 0], fabric: [1, 0, .1, .8, 0],
  rubber: [.75, 0, .4, .6, 0], plastic: [.4, 0, .6, .4, 0], glass: [.05, 0, 1, .1, 0], asphalt: [.85, 0, .5, .8, .8], plaster: [.9, 0, .3, .7, 0], paper: [.9, 0, .2, .4, 0], dirt: [1, 0, .1, .8, .2]};
const V1_GROUP = {floor: 'concrete', room: 'plaster', far: 'asphalt', back: 'metal', frame: 'metal', near: 'paint', props: 'paint'};  // old world.glb has no _mat

// where the hall ends, for the reflections; and a grid over it that remembers how much light broken lamps took away
const BOX = new THREE.Box3(new THREE.Vector3(-10.2, -.6, -15.8), new THREE.Vector3(10.2, 6.3, 3.8)), PROBE = new THREE.Vector3(.3, 1.8, -5);
const FIELD = new THREE.Box3(new THREE.Vector3(-45, -5, -115), new THREE.Vector3(45, 25, 15)), AFIELD = new THREE.Vector3(0, 3, -12);  // the same two for a place under the sky
const GRID = [42, 14, 40], DARK_SCALE = 12;

// ---------------------------------------------------------------- shaders
// shared with fx.js, so that sparks, chips and smoke are lit by the same lights
export const LIGHTS_GLSL = /* glsl */`
  uniform vec4 uLp[${MAX_LIGHTS}]; uniform vec4 uLc[${MAX_LIGHTS}]; uniform int uLn;
  uniform highp sampler3D uDark; uniform float uDarkOn; uniform vec3 uBoxMin, uBoxMax;
  uniform vec3 uExpo, uFog, uFogC; uniform float uSat, uRain, uFlash; uniform vec3 uFlashD;  // rain 0..1; lightning: strength, where it comes from. W.grade: light left in the room, fog (near, far, strength) and its colour as the screen shows it
  float fogAt(vec3 way, float d) { return uFog.z * smoothstep(uFog.x, uFog.y, d) * (1. - smoothstep(.03, .4, way.y) * smoothstep(250., 450., d)); }  // way: unit, from the eye; the sky keeps its top
  vec3 graded(vec3 d) { d = mix(d, d * d * (3. - 2. * d), .28); return mix(vec3(dot(d, vec3(.2126, .7152, .0722))), d, uSat * 1.08); }  // deeper shadows, brighter lights, a little more colour
  float lampLoss(vec3 p) { return uDarkOn > 0. ? texture(uDark, (p - uBoxMin) / (uBoxMax - uBoxMin)).r * ${DARK_SCALE.toFixed(1)} : 0.; }
  float lightFade(float d2, float r) { float q = d2 / (r * r); q = max(0., 1. - q * q); return q * q / (d2 + .12); }
  vec3 toScreen(vec3 x) { return x / (x + .82); }        // close to the AgX curve the pictures were baked with, and easy to undo
  vec3 fromScreen(vec3 d) { return .82 * d / (1. - min(d, vec3(.965))); }`;

const vertexShader = /* glsl */`
  #include <common>
  #include <batching_pars_vertex>
  attribute float _mat; attribute vec3 _alb; attribute vec2 uv1;
  uniform vec4 uS[${MAX_SURFACES}]; uniform float uWet[${MAX_SURFACES}];
  varying vec2 vUv, vUv1; varying vec3 vP, vN; flat varying vec3 vAlb; flat varying vec4 vS; flat varying vec3 vLW;
  void main() {
    #include <batching_vertex>
    mat4 M = modelMatrix;
    #ifdef USE_BATCHING
      M = M * batchingMatrix;
    #endif
    #ifdef USE_INSTANCING
      M = M * instanceMatrix;
    #endif
    int m = clamp(int(_mat + .5), 0, ${MAX_SURFACES - 1});
    vUv = uv; vUv1 = uv1; vAlb = _alb; vS = uS[m]; vLW = vec3(float(m), uWet[m], 0.);
    #ifdef USE_BATCHING
      vLW.z = 1.;  // props can fall and show sides that lay in the dark when the light was painted
    #endif
    vec4 w = M * vec4(position, 1.); vP = w.xyz; vN = mat3(M) * normal;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const fragmentShader = /* glsl */`
  #define FAR_C 34.
  #define FAR_N 18.
  #include <common>
  precision highp sampler2DArray;
  uniform sampler2D map, uNoise, uWetMap; uniform sampler2DArray uDetC, uDetN; uniform samplerCube uEnv;
  uniform float uQ, uEnvK, uWetOn, uTime, uHaze; uniform vec3 uProbe, uLift; uniform vec4 uWetR;
  varying vec2 vUv, vUv1; varying vec3 vP, vN; flat varying vec3 vAlb; flat varying vec4 vS; flat varying vec3 vLW;
  ${LIGHTS_GLSL}
  void main() {
    vec3 x = fromScreen(texture2D(map, vUv).rgb) * uExpo;
    #ifdef SKY  // no detail, no reflections, and only a storm's fog: the place's own haze is painted in
      gl_FragColor = vec4(mix(graded(toScreen(x + uFlash * vec3(.2, .24, .3))), uFogC, max(0., uFog.z - uHaze) / max(.01, 1. - uHaze)), 1.);
    #else
    vec3 V = cameraPosition - vP; float dist = length(V); V /= dist;
    vec3 G = normalize(vN); if (dot(G, V) < 0.) G = -G;
    if (vLW.z > 0.) {  // the blurred picture tells whether the whole side is black, or only a dark line on it
      float side = dot(fromScreen(textureLod(map, vUv, 4.).rgb), vec3(.33)) / max(.004, dot(vAlb * uLift, vec3(.33)));
      // A fallen prop exposes faces that were baked in shadow. Keep a little
      // material fill during blackout so those faces remain readable.
      vec3 propExpo = vLW.z > 0. ? max(uExpo, vec3(.16)) : uExpo;
      x += vAlb * propExpo * uLift * (.7 + .3 * G.y) * (1. - smoothstep(.1, .55, side));
    }
    vec3 N = G; float rough = vS.x, metal = vS.y; vec3 alb = vAlb;
    float loss = lampLoss(vP);
    if (loss > .001) {  // the broken lamp's share of the light goes, a little bounce stays
      float r = loss * dot(alb, vec3(.33)) * uExpo.g / PI / max(.004, dot(x, vec3(.33))); r *= r;
      x *= 1. - .93 * sqrt(r / sqrt(1. + r * r));
    }
    vec3 dc = vec3(1.); float nearC = vS.w * (1. - smoothstep(FAR_C * .6, FAR_C, dist)), nearN = vS.w * (1. - smoothstep(FAR_N * .6, FAR_N, dist));  // far away the detail is smaller than a pixel: do not pay for it
    if (nearC > .004) { vec3 grain = texture(uDetC, vec3(vUv1, vLW.x)).rgb * 1.992; if (G.y > .9) grain = pow(grain, vec3(1.4));  // floors and roads: a harder grain
      dc = mix(dc, grain, nearC); x *= dc; alb *= dc; }
    if (uQ > .5 && nearN > .004) {
      vec3 dn = texture(uDetN, vec3(vUv1, vLW.x)).rgb;
      vec3 q0 = dFdx(vP), q1 = dFdy(vP); vec2 s0 = dFdx(vUv1), s1 = dFdy(vUv1);
      vec3 a = cross(q1, G), b = cross(G, q0), T = a * s0.x + b * s1.x, B = a * s0.y + b * s1.y;
      float k = max(dot(T, T), dot(B, B));
      if (k > 0.) { vec2 n = (dn.xy * 2. - 1.) * vec2(nearN, -nearN); N = normalize(G + (T * n.x + B * n.y) * inversesqrt(k)); }
      rough = mix(rough, dn.b, .75 * smoothstep(0., .3, nearN));
    }
    if (abs(vLW.x - float(FABRIC)) < .5 && dist < 9.) {  // sandbags and tarps: folds and a coarse weave, so close up they are cloth and not clay
      vec2 q = vP.xz + vP.y * vec2(.71, .53); float cloth = 1. + ((texture2D(uNoise, q * .37).r - .5) * .5 + (texture2D(uNoise, q * 2.3).g - .5) * .55) * (1. - smoothstep(6., 9., dist)); x *= cloth; alb *= cloth;
    }
    float wet = 0.; vec2 wp = vec2(vP.x - uWetR.x, uWetR.y + uWetR.w - vP.z) / uWetR.zw;  // layout.wetmap
    #ifdef OUTDOORS
      bool painted = vLW.y > 0. && all(lessThan(abs(wp - .5), vec2(.5)));
    #else
      bool painted = wp.y > 0. && vP.y < -.3;
    #endif
    if (G.y > .8 && uWetOn > 0. && painted) {  // the puddles painted for the bake, which has them dark already
      float m = texture2D(uWetMap, wp).r + (dot(dc, vec3(.333)) - 1.) * -.35, damp = smoothstep(.08, .4, m); wet = smoothstep(.42, .62, m);
      rough = mix(mix(rough, rough * .6, damp), .045, wet); N = normalize(mix(N, G, wet * .95)); x *= 1. - .22 * damp - .2 * wet;
    }
    #ifndef OUTDOORS
    else if (vLW.y > 0. && G.y > .8) {  // damp patches with real puddles in the middle; under the sky only the rain makes them
      float h = texture2D(uNoise, vP.xz * .105 + .37).r * .72 + texture2D(uNoise, vP.zx * .41).r * .28;
      h -= (1. - dot(dc, vec3(.333))) * -.12;  // the low, dark spots of the floor fill first
      float damp = smoothstep(.58 - vLW.y * .16, .66 - vLW.y * .14, h); wet = smoothstep(.65 - vLW.y * .14, .675 - vLW.y * .14, h);
      x *= 1. - .42 * damp; alb *= 1. - .42 * damp;
      rough = mix(mix(rough, rough * .55, damp), .045, wet); N = normalize(mix(N, G, wet * .96));
    }
    #endif
    #ifdef OUTDOORS
      if (uRain > .01 && dist < 120.) {  // everything the rain reaches gets darker and shines; flat ground collects puddles with rings in them
        float up = smoothstep(-.1, .7, G.y) * uRain; x *= 1. - .3 * up * (1. - wet); alb *= 1. - .3 * up; rough = mix(rough, min(rough, .32), up * .85);
        if (G.y > .9 && vLW.y > 0.) {
          float pool = smoothstep(.72 - .1 * uRain, .8 - .1 * uRain, texture2D(uNoise, vP.xz * .09 + .37).r * .75 + texture2D(uNoise, vP.zx * .37).r * .25);
          wet = max(wet, pool); x *= 1. - .55 * pool; rough = mix(rough, .045, pool); N = normalize(mix(N, G, pool * .95));
          if (dist < 14.) { vec2 g = vP.xz * 5., c = floor(g), h = fract(sin(vec2(dot(c, vec2(127.1, 311.7)), dot(c, vec2(269.5, 183.3)))) * 437.585), o = fract(g) - .3 - .4 * h; float t = fract(uTime * 1.3 + h.x * 7.), r = length(o), k = sin((r - t * .5) * 40.) * smoothstep(.12, 0., abs(r - t * .5)) * (1. - t);
            N = normalize(N + vec3(o.x, 0., o.y) / max(r, .01) * k * .35 * wet * uRain * (1. - dist / 14.)); }
        }
      }
    #endif
    if (wet > .01 && dist < 18.) {  // water is never a flat mirror: it trembles  (the speeds are whole turns when uTime wraps)
      vec2 r = texture2D(uNoise, vP.xz * .55 + uTime * vec2(.011, .007)).gb - .5; N = normalize(N + vec3(r.x, 0., r.y) * .14 * wet * (1. - dist / 18.));
    }
    rough = clamp(rough, .04, 1.);
    float nv = clamp(dot(N, V), 0., 1.), spec = max(vS.z, wet);
    vec3 f0 = mix(vec3(.04), alb, metal), F = f0 + (max(vec3(1. - rough), f0) - f0) * pow(1. - nv, 5.);
    F = mix(F, vec3(.09 + .91 * pow(1. - nv, 2.6)), wet);  // stronger than real water: seen from eye height it must still read as wet
    vec3 lit = vec3(0.), shine = vec3(0.); float a2 = rough * rough; a2 = max(a2 * a2, .0004);
    for (int i = 0; i < uLn; i++) {
      vec3 l = uLp[i].xyz - vP; float d2 = dot(l, l), r = uLp[i].w;
      if (d2 > r * r) continue;
      l *= inversesqrt(d2 + 1e-5);
      vec3 e = uLc[i].rgb * lightFade(d2, r);
      lit += e * max(0., dot(N, l) * .92 + .08);
      vec3 h = normalize(l + V); float nh = max(0., dot(N, h)), q = nh * nh * (a2 - 1.) + 1.;
      shine += e * min(30., a2 / (q * q) * .25) * step(0., dot(G, l));
    }
    lit += uFlash * vec3(.75, .86, 1.) * (.5 + max(0., dot(N, uFlashD)));
    #ifdef OUTDOORS
      float mirror = uEnvK * (1. - smoothstep(45., 80., dist)) * (1. - .62 * uRain);  // the sky was photographed in good weather  // and no reflections on the hills
    #else
      float mirror = uEnvK;
    #endif
    if (mirror > 0.) {
      float room = dot(x, vec3(.33)), open = mix(clamp(room * 9., 0., 1.), 1., .25 + .6 * wet);  // dark corners do not see the lamps
      vec3 R = reflect(-V, N);
      #ifdef OUTDOORS
        vec3 to = R; to.y = abs(to.y);  // under the horizon there is only ground
      #else
        vec3 far = max((uBoxMax - vP) / R, (uBoxMin - vP) / R), to = vP + R * max(0., min(far.x, min(far.y, far.z))) - uProbe;
      #endif
      vec3 e = textureLod(uEnv, to, rough * 6.).rgb * uExpo * mirror;
      x = x * (1. - metal * .45 * spec * mirror) + e * F * (spec * open);
    }
    x += (alb * (1. - metal * .6) * lit + shine * F * spec) / PI;
    gl_FragColor = vec4(mix(graded(toScreen(max(x, 0.))), uFogC, fogAt(-V, dist)), 1.);
    #endif
    #include <colorspace_fragment>
  }`;

// ---------------------------------------------------------------- textures
let noise = null; const kept = {};  // the same in every place: made once, never thrown away
export function noiseTexture(size = 256, seed = 3) {  // tileable, four octaves in r; other channels are other seeds
  const data = new Uint8Array(size * size * 4);
  const hash = (x, y, s) => { let h = (x * 374761393 + y * 668265263 + s * 1442695041) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  for (let c = 0; c < 4; c++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = 0, a = .5;
    for (let o = 0, n = 6; o < 4; o++, n *= 2, a /= 2) {
      const fx = x / size * n, fy = y / size * n, i = Math.floor(fx), j = Math.floor(fy); let u = fx - i, w = fy - j; u = u * u * (3 - 2 * u); w = w * w * (3 - 2 * w);
      const s = seed + c * 17 + o * 5, A = hash(i % n, j % n, s), B = hash((i + 1) % n, j % n, s), C = hash(i % n, (j + 1) % n, s), D = hash((i + 1) % n, (j + 1) % n, s);
      v += a * (A + (B - A) * u + (C - A) * w + (A - B - C + D) * u * w);
    }
    data[(y * size + x) * 4 + c] = Math.max(0, Math.min(255, (v / .9375 - .5) * 1.5 * 255 + 128));
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}
function arrayTexture(data, size, layers) {
  const t = new THREE.DataArrayTexture(data, size, size, layers);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  t.onUpdate = () => { t.source.data.data = null; t.onUpdate = null; };  // 56 MB that only the GPU needs
  return t;
}
const flat = rgb => arrayTexture(new Uint8Array([...rgb, 255]), 1, 1);
async function strip(kind, url, layers) {  // a tall picture of square tiles -> one layer each
  const k = kept[kind]; if (k?.url === url && k.layers === layers) return k.t;
  const img = await new THREE.ImageLoader().loadAsync(url), s = img.width, n = Math.min(layers, Math.floor(img.height / s)), data = new Uint8Array(s * s * 4 * layers).fill(128);
  const c = document.createElement('canvas'); c.width = c.height = s;
  const g = c.getContext('2d', {willReadFrequently: true});
  for (let i = 0; i < n; i++) { g.drawImage(img, 0, i * s, s, s, 0, 0, s, s); data.set(g.getImageData(0, 0, s, s).data, i * s * s * 4); }
  k?.t.dispose(); kept[kind] = {url, layers, t: arrayTexture(data, s, layers)};
  return kept[kind].t;
}
// what shiny surfaces mirror: the loaded hall itself, photographed from the middle of the arena (env.png was taken behind the sandbags), then one blur level per roughness step
function reflectionCube(renderer, place, from, far) {
  const xr = renderer.xr.enabled, old = renderer.getRenderTarget(); renderer.xr.enabled = false;
  const raw = new THREE.WebGLCubeRenderTarget(256, {type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter}), eye = new THREE.CubeCamera(.1, far, raw);
  eye.position.copy(from); eye.updateMatrixWorld(); eye.update(renderer, place);
  const size = 256, rt = new THREE.WebGLCubeRenderTarget(size, {type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false});
  const m = new THREE.ShaderMaterial({uniforms: {sky: {value: raw.texture}, face: {value: 0}, rough: {value: 0}}, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 q; void main() { q = position.xy; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: /* glsl */`varying vec2 q; uniform samplerCube sky; uniform int face; uniform float rough;
      vec3 look(vec3 d, float lod) { vec3 c = textureLod(sky, d, lod).rgb; return .82 * c / (1. - min(c, vec3(.965))); }
      void main() {
        vec3 n = face == 0 ? vec3(1., -q.y, -q.x) : face == 1 ? vec3(-1., -q.y, q.x) : face == 2 ? vec3(q.x, 1., q.y) : face == 3 ? vec3(q.x, -1., -q.y) : face == 4 ? vec3(q.x, -q.y, 1.) : vec3(-q.x, -q.y, -1.);
        n = normalize(n); vec3 up = abs(n.y) < .99 ? vec3(0., 1., 0.) : vec3(1., 0., 0.), t = normalize(cross(up, n)), b = cross(n, t), sum = vec3(0.); float w = 0., a = rough * rough;
        for (int i = 0; i < 64; i++) {
          float u = (float(i) + .5) / 64., p = float(i) * 2.39996323, c = sqrt((1. - u) / (1. + (a * a - 1.) * u)), s = sqrt(1. - c * c);
          vec3 h = t * cos(p) * s + b * sin(p) * s + n * c, l = 2. * dot(n, h) * h - n; float nl = dot(n, l);
          if (nl > 0.) { float k = c * c * (a * a - 1.) + 1., D = a * a / (3.14159 * k * k), lod = rough > 0. ? .5 * log2(4. / (64. * D) / (12.566 / 393216.)) + 1. : 0.;  // each ray covers its share of the picture: no speckles
            sum += look(l, clamp(lod, 0., 7.)) * nl; w += nl; }
        }
        gl_FragColor = vec4(sum / w, 1.);
      }`});
  const s = new THREE.Scene(), cam = new THREE.Camera(), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); quad.frustumCulled = false; s.add(quad);
  for (let level = 0; level <= 6; level++) {
    rt.texture.generateMipmaps = level === 0;  // the first level makes room for the others
    m.uniforms.rough.value = level / 6; rt.viewport.set(0, 0, size >> level, size >> level);
    for (let f = 0; f < 6; f++) { m.uniforms.face.value = f; renderer.setRenderTarget(rt, f, level); renderer.render(s, cam); }
  }
  renderer.setRenderTarget(old); renderer.xr.enabled = xr;
  m.dispose(); quad.geometry.dispose(); raw.dispose();
  return rt;
}

// ---------------------------------------------------------------- loading
export async function loadWorld(renderer, scene, folder = 'assets/', progress = () => {}, L = {}) {
  renderer.toneMapping = THREE.AgXToneMapping;  // the same look Blender used
  const names = L.surfaces || Object.keys(DEFAULTS).map(name => ({name})), n = Math.min(MAX_SURFACES, names.length);
  const optional = (wanted, load) => wanted ? load().catch(e => { console.warn('world: ' + e.message); return null; }) : null;
  const detail = L.detail === '../' ? folder.replace(/[^/]+\/$/, '') : folder;
  const glb = (file, part) => new GLTFLoader().loadAsync(folder + file, e => progress(part, e)).then(slim);
  const [gltf, sky, props, detC, detN, wetMap] = await Promise.all([glb('world.glb', 'world'), new THREE.TextureLoader().loadAsync(folder + 'env.png'),
    optional(L.props, () => glb('props.glb', 'props')), optional(L.surfaces, () => strip('c', detail + 'detail_c.jpg', n)), optional(L.surfaces, () => strip('n', detail + 'detail_n.jpg', n)),
    optional(L.env?.box === null ? L.wetmap : L.surfaces, () => new THREE.TextureLoader().loadAsync(folder + (L.wetmap?.file || 'wet.jpg')))]);

  sky.mapping = THREE.EquirectangularReflectionMapping; sky.colorSpace = THREE.SRGBColorSpace; sky.wrapS = THREE.RepeatWrapping;
  scene.environment = sky; scene.environmentIntensity = 8;  // bake.py saves it 8 times darker, so lamps are not cut off

  const dark = new Uint8Array(GRID[0] * GRID[1] * GRID[2]), darkTex = new THREE.Data3DTexture(dark, ...GRID);
  darkTex.format = THREE.RedFormat; darkTex.minFilter = darkTex.magFilter = THREE.LinearFilter; darkTex.unpackAlignment = 1; darkTex.needsUpdate = true;
  const S = [], wet = [];
  for (let i = 0; i < MAX_SURFACES; i++) {
    const s = names[i] || {}, d = DEFAULTS[s.name] || DEFAULTS.paint, of = (k, j) => Number.isFinite(s[k]) ? s[k] : d[j];
    S.push(new THREE.Vector4(of('rough', 0), of('metal', 1), of('spec', 2), of('detail', 3))); wet.push(of('wet', 4));
  }
  const outdoors = L.env?.box === null, box = outdoors ? FIELD : BOX, probe = outdoors ? AFIELD : PROBE, wm = L.wetmap || {x0: -10, z0: -27, w: 20, h: 26};
  const uniforms = {uS: {value: S}, uWet: {value: wet}, uDetC: {value: detC || flat([128, 128, 128])}, uDetN: {value: detN || flat([128, 128, 160])}, uNoise: {value: noise ??= noiseTexture()}, uWetMap: {value: wetMap}, uWetOn: {value: wetMap ? 1 : 0}, uEnv: {value: null},
    uLp: {value: Array.from({length: MAX_LIGHTS}, () => new THREE.Vector4(0, 0, 0, 1))}, uLc: {value: Array.from({length: MAX_LIGHTS}, () => new THREE.Vector4())}, uLn: {value: 0},
    uDark: {value: darkTex}, uDarkOn: {value: 0}, uBoxMin: {value: box.min}, uBoxMax: {value: box.max}, uProbe: {value: probe}, uWetR: {value: new THREE.Vector4(wm.x0, wm.z0, wm.w, wm.h)},
    uRain: {value: 0}, uFlash: {value: 0}, uHaze: {value: Math.min(.99, L.fog ? L.fog.strength ?? 1 : 0)}, uFlashD: {value: new THREE.Vector3(0, 1, 0)}, uTime: {value: 0}, uLift: {value: outdoors ? new THREE.Vector3(.2, .21, .24) : new THREE.Vector3(.16, .145, .125)}, uQ: {value: 1}, uEnvK: {value: 0},
    uExpo: {value: new THREE.Vector3(1, 1, 1)}, uFog: {value: new THREE.Vector3(20, 200, 0)}, uFogC: {value: new THREE.Vector3(.3, .3, .3)}, uSat: {value: 1}};
  const surfaceIndex = name => Math.max(0, names.findIndex(s => s.name === name));

  const materials = {};
  function baked(name, map, side, surface) {
    const m = new THREE.ShaderMaterial({name, uniforms: {...uniforms, map: {value: map}}, vertexShader, fragmentShader, side, defines: {FABRIC: surfaceIndex('fabric'), ...(outdoors && {OUTDOORS: 1}), ...(name === 'sky' && {SKY: 1})}});
    m.toneMapped = false;  // the look is already in the picture
    m.defaultAttributeValues = {...m.defaultAttributeValues, _mat: [surface], _alb: [.32, .3, .28], uv1: [0, 0]};
    return materials[name] = m;
  }
  function dress(root, group) {
    root.traverse(o => {
      if (!o.isMesh) return;
      const old = o.material, map = old.map, key = group || o.name || o.parent.name, g = o.geometry;
      if (map?.channel === 1) { const a = g.attributes.uv1; if (g.attributes.uv) g.setAttribute('uv1', g.attributes.uv); else g.deleteAttribute('uv1'); g.setAttribute('uv', a); map.channel = 0; }
      if (!g.attributes.normal) g.computeVertexNormals();
      if (map) map.anisotropy = 8;
      o.material = materials[key] || baked(key, map, old.side, surfaceIndex(V1_GROUP[key] || 'paint'));
      if (old !== o.material) old.dispose();
      o.matrixAutoUpdate = false; o.updateMatrix();
    });
  }
  dress(gltf.scene);
  if (props) dress(props.scene, 'props_all');
  const place = new THREE.Scene(), hidden = []; place.background = new THREE.Color(0x020306); place.add(gltf.scene);
  if (props) { place.add(props.scene); props.scene.traverse(o => { if (/[#!]/.test(o.name) && o.visible) { o.visible = false; hidden.push(o); } }); }  // whole things only
  const mirror = reflectionCube(renderer, place, probe, outdoors ? 900 : 100); uniforms.uEnv.value = mirror.texture; uniforms.uEnvK.value = 1;
  for (const o of hidden) o.visible = true;
  props?.scene.removeFromParent(); scene.add(gltf.scene);

  // a lamp that broke: its light leaves the room. lamp: an entry of layout.lamps
  const at = new THREE.Vector3();
  function darken(lamp) {
    const I = (lamp.energy || 100) / (4 * Math.PI) * 1.3, r = (lamp.r || 5) * 2;  // its glow reaches further than its bright circle
    at.fromArray(lamp.p);
    let i = 0;
    for (let z = 0; z < GRID[2]; z++) for (let y = 0; y < GRID[1]; y++) for (let x = 0; x < GRID[0]; x++, i++) {
      const dx = box.min.x + (x + .5) / GRID[0] * (box.max.x - box.min.x) - at.x, dy = box.min.y + (y + .5) / GRID[1] * (box.max.y - box.min.y) - at.y, dz = box.min.z + (z + .5) / GRID[2] * (box.max.z - box.min.z) - at.z;
      const d2 = dx * dx + dy * dy + dz * dz, q = Math.max(0, 1 - d2 / (r * r));
      if (q > 0) dark[i] = Math.min(255, dark[i] + I * q / (d2 + .3) * 255 / DARK_SCALE);
    }
    darkTex.needsUpdate = true; uniforms.uDarkOn.value = 1;
  }
  function relight() { if (!uniforms.uDarkOn.value) return; dark.fill(0); darkTex.needsUpdate = true; uniforms.uDarkOn.value = 0; }

  // the mood of a mission: {exposure, tint: [r, g, b], sat, fog: strength 0..1, near, far, fogColor: [r, g, b] as the screen shows it, rate}; what is missing goes back to the place's own. Changes slowly, step() moves it
  const own = L.fog ? {fog: L.fog.strength ?? 1, near: L.fog.near, far: L.fog.far, color: L.fog.color} : {fog: 0, near: 10, far: 140, color: null};
  const want = {e: new THREE.Vector3(1, 1, 1), f: new THREE.Vector3(own.near, own.far, own.fog), c: new THREE.Vector3(...(own.color || [.3, .3, .3])), s: 1, rate: 1.5};
  const num = (v, d) => Number.isFinite(v) ? v : d, rgb = (v, d) => Array.isArray(v) && Number.isFinite(v[0] + v[1] + v[2]) ? v : d;
  scene.fog = new THREE.Fog(0, 1e5, 2e5);  // the robots and guns use three's own fog; always there, so nothing compiles again when a storm comes
  let gone = false;
  function grade(g = {}, now = false) {
    g = g || {}; const e = Math.max(0, num(g.exposure, 1));
    want.e.fromArray(rgb(g.tint, [1, 1, 1])).multiplyScalar(e); want.s = num(g.sat, 1); want.rate = num(g.rate, 1.5);
    want.f.set(num(g.near, own.near), Math.max(num(g.near, own.near) + 1, num(g.far, own.far)), num(g.fog, own.fog));
    want.c.fromArray(rgb(g.fogColor, null) || (own.color || [.34, .37, .41]).map(v => v * Math.min(1, e)));
    if (now) step(1e3);
  }
  function step(dt) {
    if (!scene.fog || gone) return;
    const k = 1 - Math.exp(-want.rate * dt * 2.2), u = uniforms, f = u.uFog.value; u.uTime.value = (u.uTime.value + Math.min(dt, .1)) % 1000;
    u.uExpo.value.lerp(want.e, k); u.uFogC.value.lerp(want.c, k); u.uSat.value += (want.s - u.uSat.value) * k;
    if (f.z < .01) f.set(want.f.x, want.f.y, f.z);  // nothing to see yet: start where it will be
    f.x += (want.f.x - f.x) * k; f.y += (want.f.y - f.y) * k; f.z += (want.f.z - f.z) * k;
    const x = u.uExpo.value; scene.environmentIntensity = (outdoors ? 4 : 8) * (x.x + x.y + x.z) / 3;
    if (f.z > .01) { scene.fog.near = f.x; scene.fog.far = f.x + (f.y - f.x) / f.z; } else { scene.fog.near = 1e5; scene.fog.far = 2e5; }
    const c = u.uFogC.value; scene.fog.color.setRGB(c.x, c.y, c.z);  // three turns it into screen colours itself
  }
  grade({}, true);
  function dispose() {
    if (gone) return; gone = true;
    for (const root of [gltf.scene, props?.scene]) { if (!root) continue; root.removeFromParent(); root.traverse(o => o.geometry?.dispose()); }
    for (const m of Object.values(materials)) { const t = m.uniforms.map.value; if (t) { t.dispose(); t.source?.data?.close?.(); } m.dispose(); }
    mirror.dispose(); darkTex.dispose(); wetMap?.dispose(); sky.dispose();
    if (scene.environment === sky) scene.environment = null;
    scene.fog = null;
  }

  return {grade, step, dispose, mirror: mirror.texture, world: gltf.scene, props: props?.scene || null, uniforms, darken, relight,
    material: (kind = 'props_all') => materials[kind === 'props' && props ? 'props_all' : kind] || materials.props_all || materials.props || Object.values(materials)[0],  // 'props' = for props.glb and its BatchedMesh; or a group's name
    quality(q) { uniforms.uQ.value = q >= 1 ? 1 : 0; uniforms.uEnvK.value = 1; }};
}
