// STEELHOLD sound: everything is synthesized (no samples to download). Each sound is computed once into a buffer, in a worker
// while the page loads (this same file is the worker), so in play a sound costs one buffer, one gain and one panner.
// Rooms: one shared convolver with a generated concrete-and-steel hall. Music: five loops in sync, faded in by wave.
const SR = 48000;

// ---------------------------------------------------------------- small synthesis kit (plain arrays, no Web Audio)
let rs = 1;
const rnd = () => { rs = rs + 0x6D2B79F5 | 0; let t = Math.imul(rs ^ rs >>> 15, 1 | rs); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const between = (a, b) => a + rnd() * (b - a);
const make = (sec, sr = SR) => { const d = new Float32Array(Math.round(sec * sr)); d.sr = sr; return d; };

// a biquad filter over the whole array; f may slide to f1 with time constant tau
function filt(d, type, f, q = .7, f1 = f, tau = .05) {
  d.sr ||= SR;  // a sliced array has lost it
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, b0, b1, b2, a1, a2;
  for (let i = 0; i < d.length; i++) {
    if (i === 0 || (f1 !== f && i % 32 === 0)) {
      const w = 2 * Math.PI * Math.min(.45, (f1 + (f - f1) * Math.exp(-i / d.sr / tau)) / d.sr), c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
      if (type === 'lp') { b1 = (1 - c) / a0; b0 = b2 = b1 / 2; } else if (type === 'hp') { b1 = -(1 + c) / a0; b0 = b2 = -b1 / 2; } else { b0 = al / a0; b1 = 0; b2 = -b0; }
      a1 = -2 * c / a0; a2 = (1 - al) / a0;
    }
    const x = d[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y; d[i] = y;
  }
  return d;
}
// adds src into d at a time; wraps around, so loops have no seam
function mix(d, src, at = 0, vol = 1) { const o = Math.round(at * d.sr); for (let i = 0; i < src.length; i++) d[(o + i) % d.length] += src[i] * vol; return d; }
// a burst of filtered noise: attack then exponential decay (tau)
function hiss(d, {at = 0, tau = .02, attack = .0004, vol = 1, type = 'bp', f = 1000, q = .8, f1 = f, sweep = tau}) {
  const n = make(Math.min(attack + tau * 7, d.length / d.sr), d.sr);
  for (let i = 0; i < n.length; i++) n[i] = rnd() * 2 - 1;
  filt(n, type, f, q, f1, sweep);
  let e = 0; for (const x of n) e += x * x;
  const k = .35 / Math.sqrt(e / n.length || 1);  // the same loudness whatever the filter lets through
  for (let i = 0; i < n.length; i++) { const t = i / d.sr; n[i] *= k * Math.min(1, t / attack) * Math.exp(-Math.max(0, t - attack) / tau) * Math.min(1, (n.length - i) / 64); }
  return mix(d, n, at, vol);
}
// a decaying sine (one mode of a struck object); f may slide to f1
function ring(d, f, vol, tau, at = 0, f1 = f, attack = .0003, slide = tau) {
  const n = Math.min(d.length, Math.round((attack + tau * 7) * d.sr)), o = Math.round(at * d.sr);
  let ph = 0, e = vol, u = 1;
  const de = Math.exp(-1 / d.sr / tau), du = Math.exp(-1 / d.sr / slide), k = 2 * Math.PI / d.sr, na = attack * d.sr;
  for (let i = 0; i < n; i++) {
    ph += k * (f1 + (f - f1) * u); u *= du;
    d[(o + i) % d.length] += Math.sin(ph) * e * (i < na ? i / na : 1) * Math.min(1, (n - i) / 64); e *= de;
  }
  return d;
}
// a held tone of harmonics with a rise and a fall
function hold(d, f, vol, at, dur, rise, fall, bright = 6, tilt = 1.3) {
  const n = Math.round(dur * d.sr), o = Math.round(at * d.sr);
  for (let h = 1; h <= bright && f * h < d.sr * .45; h++) {
    const w = 2 * Math.PI * f * h / d.sr, p = rnd() * 6.28, a = vol / Math.pow(h, tilt), k = 2 * Math.cos(w);
    let y1 = Math.sin(p - w), y2 = Math.sin(p - 2 * w);  // sine by recurrence: several times faster than Math.sin
    for (let i = 0; i < n; i++) {
      const t = i / d.sr, e = Math.min(1, t / rise, (dur - t) / fall), y = k * y1 - y2; y2 = y1; y1 = y;
      d[(o + i) % d.length] += y * a * (e < 1 ? Math.pow(e, 1 + h * .15) : 1);  // brighter as it gets louder, like brass
    }
  }
  return d;
}
const clack = (d, at, vol, modes, tau = .006) => { hiss(d, {at, tau: tau * .5, vol: vol * .9, type: 'hp', f: 1500}); for (const f of modes) ring(d, f * between(.97, 1.03), vol * between(.25, .5), tau * between(.7, 1.6), at); return d; };
function finish(d, drive = 0, peak = .95) {  // soft saturation, no DC, a set peak, a silent end
  filt(d, 'hp', 24);
  let m = 0; for (const x of d) m = Math.max(m, Math.abs(x));
  if (drive) { for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] / m * drive); m = Math.tanh(drive); }
  for (let i = 0; i < d.length; i++) d[i] *= peak / m * Math.min(1, (d.length - i) / 240);
  let end = d.length; while (end > 480 && Math.abs(d[end - 1]) < 6e-4) end--;  // silence would cost memory and hold a voice
  return d.slice(0, end);
}
function loopNoise(sec, sr, type, f, q) {  // noise whose end flows into its start
  const x = Math.round(.25 * sr), n = make(sec + .25, sr), d = make(sec, sr);
  for (let i = 0; i < n.length; i++) n[i] = rnd() * 2 - 1;
  filt(n, type, f, q);
  for (let i = 0; i < d.length; i++) d[i] = i < x ? n[i] * Math.sqrt(i / x) + n[d.length + i] * Math.sqrt(1 - i / x) : n[i];
  let e = 0; for (const v of d) e += v * v;
  const k = 1 / Math.sqrt(e / d.length); for (let i = 0; i < d.length; i++) d[i] *= k;
  return d;
}
function level(d, peak) { let m = 0; for (const x of d) m = Math.max(m, Math.abs(x)); for (let i = 0; i < d.length; i++) d[i] *= peak / m; return d; }

// a gunshot: pressure wave, crack, hot gas, the push in the chest
function blast(d, wave, [cf, ct, cv], [bf, bt, bv], [pf, pf1, pt, pv]) {
  for (let i = 0; i < wave * 8 * SR && i < d.length; i++) { const t = i / SR / wave; d[i] += 1.4 * (1 - t) * Math.exp(-t) * Math.min(1, i / 6); }
  hiss(d, {tau: ct, vol: cv, type: 'hp', f: cf, attack: .00015});
  hiss(d, {tau: bt, vol: bv, type: 'lp', f: bf, f1: bf * .07, sweep: bt * .8});
  return ring(d, pf * between(.95, 1.05), pv, pt, 0, pf1, .0006, pt * .7);
}
// many small pieces: each a tick and (with ring times) a tiny bell. bunch > 1 packs them near the start
function bits(d, n, from, to, vol, lo, hi, tau, bunch = 2) {
  for (let i = 0; i < n; i++) {
    const at = from + Math.pow(rnd(), bunch) * (to - from), v = vol * between(.25, 1) * (1 - .6 * (at - from) / (to - from)), f = lo * Math.pow(hi / lo, rnd());
    hiss(d, {at, tau: .0015, vol: v, f, q: 1.5});
    if (tau) { const t = tau * between(.4, 1.5); ring(d, f, v * .6, t, at); ring(d, f * between(1.5, 1.9), v * .3, t * .6, at); }
  }
  return d;
}
const modes = (d, f, list, at = 0, v = 1) => { for (const [k, a, t] of list) ring(d, f * k * between(.97, 1.03), a * v, t, at); return d; };
// a robot's syllable: a buzzing reed through two moving resonances (a mouth of steel)
function speak(d, at, dur, f0, f1, [a0, a1], [b0, b1], rasp = 0) {
  const n = make(dur); let p = 0;
  for (let i = 0; i < n.length; i++) { const x = i / n.length, t = i / SR; p += (f0 + (f1 - f0) * x) / SR; n[i] = (2 * (p % 1) - 1) * (1 - rasp + rasp * Math.sin(2 * Math.PI * 57 * t)) * Math.min(1, t / .008, (dur - t) / .02); }
  const a = filt(n.slice(0), 'bp', a0, 5), b = filt(n.slice(0), 'bp', b0, 6), a2 = filt(n.slice(0), 'bp', a1, 5), b2 = filt(n, 'bp', b1, 6), o = make(dur);
  for (let i = 0; i < o.length; i++) { const x = i / o.length; o[i] = (a[i] + b[i] * .7) * (1 - x) + (a2[i] + b2[i] * .7) * x; }
  return mix(d, o, at, 2);
}

// slow random movement for loops, about -2..2, the end flows into the start
function slow(T, sr, f) { const n = loopNoise(T, 200, 'lp', f, .6), k = 200 / sr; return i => { const x = i * k, a = Math.floor(x), v = n[a % n.length] + (n[(a + 1) % n.length] - n[a % n.length]) * (x - a); return Math.max(-2, Math.min(2, v)); }; }
// noise through a resonance that wanders: howling. It goes round twice and keeps the second lap, so there is no seam
function howl(T, sr, f, q) {
  const d = make(T, sr), n = d.length; for (let i = 0; i < n; i++) d[i] = rnd() * 2 - 1;
  let lo = 0, bp = 0, g = 0, e = 0; const k = 1 / q, o = make(T, sr);
  for (let i = 0; i < n * 2; i++) { const j = i % n; if (i % 16 === 0) g = Math.tan(Math.PI * Math.min(.4, f(j) / sr)); const h = (d[j] - lo - (g + k) * bp) / (1 + g * (g + k)), b = g * h + bp; bp = g * h + b; const l = g * b + lo; lo = g * b + l; if (i >= n) { o[j] = b; e += b * b; } }
  const m = 1 / Math.sqrt(e / n); for (let i = 0; i < n; i++) o[i] *= m;
  return o;
}
const fill = (T, sr, fn) => { const d = make(T, sr); for (let i = 0; i < d.length; i++) d[i] = fn(i, i / sr); return d; };
const wave = (d, t0, v) => { for (let i = 0; i < t0 * 8 * d.sr && i < d.length; i++) { const t = i / d.sr / t0; d[i] += v * (1 - t) * Math.exp(-t) * Math.min(1, i / 10); } };
const squash = (d, k) => { let e = 0; for (const x of d) e += x * x; k /= Math.sqrt(e / d.length); for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * k); return level(d, .9); };
function half(d, soft = true) { if (soft) filt(d, 'lp', 10500); const o = new Float32Array(d.length >> 1); for (let i = 0; i < o.length; i++) o[i] = (d[2 * i] + d[2 * i + 1]) / 2; return o; }  // to 24 kHz
const LOW = 24000;

// ---------------------------------------------------------------- the sounds. at: only loaded in these places (w warehouse, b border, c city), everywhere when missing. n: how many variants, so no two in a row are the same
const RECIPES = {
  shot: {n: 4, make() {
    const d = make(.6);
    for (let i = 0; i < 1400; i++) { const t = i / SR; d[i] += 1.2 * (1 - t / .0034) * Math.exp(-t / .0034) * Math.min(1, i / 6); }  // the pressure wave
    hiss(d, {tau: .007, vol: 4.6, type: 'hp', f: 2400, attack: .00015});             // crack
    hiss(d, {tau: .03, vol: 2.4, type: 'lp', f: 6500, f1: 500, sweep: .025});        // body
    ring(d, between(150, 170), 1.1, .045, 0, 52, .0006, .03);                         // the push in the chest
    hiss(d, {at: .012, tau: .09, attack: .008, vol: .3, type: 'lp', f: 1500, f1: 400});
    clack(d, .026, .5, [1750, 2900, 4600, 6900]);                                    // slide back
    clack(d, .068, .42, [1350, 2350, 3900, 5800], .009);                             // slide home
    return finish(d, 2.6);
  }},
  dry: {n: 2, make() { const d = make(.12); clack(d, 0, .35, [3100, 5200], .003); clack(d, .011, 1, [1900, 3600, 5900], .005); return finish(d); }},
  magOut: {n: 2, make() {
    const d = make(.35); clack(d, 0, .8, [2300, 4100, 6200], .004);
    hiss(d, {at: .012, tau: .05, attack: .03, vol: .35, f: 3200, f1: 1500, q: 1.2});
    clack(d, .1, .4, [900, 1700, 3300], .008); return finish(d);
  }},
  magIn: {n: 2, make() {
    const d = make(.35); hiss(d, {tau: .03, attack: .03, vol: .35, f: 1600, f1: 3000, q: 1.2});
    clack(d, .055, 1, [620, 1500, 2700, 4800], .009); ring(d, 190, .7, .018, .055); clack(d, .085, .7, [3300, 5600], .004); return finish(d, 1.3);
  }},
  slide: {n: 2, make() {
    const d = make(.4); hiss(d, {tau: .015, attack: .018, vol: .35, f: 2600, q: 1});
    clack(d, .028, 1.1, [1150, 2250, 3700, 5400, 7600], .012); ring(d, 240, .7, .02, .028, 160); clack(d, .046, .3, [2900, 4900], .006); return finish(d, 1.5);
  }},
  pouch: {n: 2, make() {
    const d = make(.3); for (let i = 0; i < 5; i++) hiss(d, {at: i * .022 + rnd() * .01, tau: .018, attack: .008, vol: between(.3, .6), type: 'hp', f: 1700});
    clack(d, .13, .5, [1200, 2600], .005); return finish(d);
  }},
  casing: {n: 4, make() {  // a brass tube: high, not harmonic, and it rattles down
    const d = make(.5), f = between(3900, 4700); let at = 0, v = 1;
    for (let i = 0; i < 4; i++) { hiss(d, {at, tau: .0015, vol: v * .7, type: 'hp', f: 3000}); for (const [k, a, t] of [[1, .5, .035], [1.52, .35, .025], [2.36, .3, .015], [2.9, .15, .01]]) ring(d, f * k * between(.99, 1.01), v * a, t, at); at += between(.05, .09) / (1 + i * .7); v *= .45; }
    return finish(d);
  }},
  magDrop: {n: 2, make() { const d = make(.5); for (const [at, v] of [[0, 1], [.085, .45], [.14, .22]]) { clack(d, at, v, [780, 1650, 2900, 4300], .013); ring(d, 210, v * .6, .02, at); } return finish(d); }},
  metal: {n: 4, make() {  // a bullet on armour plate: the smack, then the plate rings
    const d = make(.9), f = between(620, 860);
    hiss(d, {tau: .004, vol: 1.6, type: 'hp', f: 1800, attack: .0002}); hiss(d, {tau: .02, vol: .7, f: 1400, q: .6}); ring(d, 230, .8, .02, 0, 130);
    for (const [k, a, t] of [[1, .4, .16], [1.59, .35, .13], [2.27, .32, .1], [2.83, .25, .075], [3.91, .2, .05], [5.4, .15, .03], [7.1, .1, .02]]) { const x = f * k * between(.97, 1.03); ring(d, x, a, t); ring(d, x * 1.006, a * .6, t * .9); }
    return finish(d, 1.4);
  }},
  concrete: {n: 3, make() {
    const d = make(.6); hiss(d, {tau: .003, vol: 1.5, type: 'hp', f: 2500, attack: .0002}); hiss(d, {tau: .022, vol: 1.5, type: 'lp', f: 2600, f1: 500}); ring(d, 170, .7, .02, 0, 95);
    for (let i = 0; i < 14; i++) hiss(d, {at: .04 + rnd() * .4, tau: .002, vol: between(.03, .14), f: between(1800, 6000), q: 2});  // chips falling
    return finish(d, 1.3);
  }},
  ding: {make() {  // the hanging steel plate
    const d = make(2.6); hiss(d, {tau: .003, vol: 1, type: 'hp', f: 2000});
    for (const [f, a, t] of [[418, .5, .5], [421, .3, .5], [1093, .45, .4], [1101, .25, .38], [2040, .3, .26], [3178, .2, .16], [4490, .12, .09], [6100, .08, .05]]) ring(d, f, a, t);
    return finish(d);
  }},
  zap: {n: 3, make() {
    const d = make(.5); hiss(d, {tau: .03, vol: .9, f: 3200, f1: 500, q: .8}); ring(d, 1900, .5, .06, 0, 170, .001, .035); ring(d, 1260, .45, .08, 0, 110, .001, .045); ring(d, 120, .9, .06, 0, 55, .001);
    for (let i = 0; i < 12; i++) hiss(d, {at: rnd() * .16, tau: .0015, vol: between(.1, .4), type: 'hp', f: 3500}); return finish(d, 2);
  }},
  charge: {make() {  // capacitors filling: one second, played faster in later waves
    const d = make(1); let p = 0, q = 0;
    for (let i = 0; i < d.length; i++) { const t = i / SR; p += 2 * Math.PI * (260 + 1150 * t * t) / SR; q += 2 * Math.PI * (18 + 40 * t) / SR; d[i] = (Math.sin(p) + .5 * Math.sin(p * 2.01) + .3 * Math.sin(p * 3.98)) * (.65 + .35 * Math.sin(q)) * Math.pow(t, 1.3) * Math.min(1, (1 - t) / .02); }
    for (let i = 0; i < 26; i++) { const at = Math.sqrt(rnd()) * .95; hiss(d, {at, tau: .0015, vol: at * .5, type: 'hp', f: 4000}); }
    return finish(d);
  }},
  whoosh: {n: 2, make() { const d = make(.5); hiss(d, {tau: .06, attack: .11, vol: 1, f: 1900, f1: 450, q: 1.1, sweep: .14}); ring(d, 260, .35, .07, .04, 120, .08); return finish(d); }},
  boltHit: {n: 2, make() { const d = make(.6); hiss(d, {tau: .035, vol: 1.3, type: 'lp', f: 4500, f1: 400}); ring(d, 160, 1, .05, 0, 60); for (let i = 0; i < 16; i++) hiss(d, {at: .01 + rnd() * .3, tau: .002, vol: between(.05, .35), type: 'hp', f: 3000}); return finish(d, 1.6); }},
  boltPop: {n: 2, make() { const d = make(.5); hiss(d, {tau: .008, vol: 1.2, type: 'hp', f: 1500}); ring(d, 700, .7, .05, 0, 2600, .001, .04); hiss(d, {at: .01, tau: .05, vol: .6, f: 3500, f1: 1200}); ring(d, 130, .7, .03, 0, 70); return finish(d, 1.4); }},
  explode: {n: 3, make() {
    const d = make(2.2);
    for (let i = 0; i < 6000; i++) { const t = i / SR; d[i] += 1.6 * (1 - t / .011) * Math.exp(-t / .011) * Math.min(1, i / 12); }
    hiss(d, {tau: .012, vol: 1.8, type: 'hp', f: 1500, attack: .0003}); hiss(d, {tau: .16, vol: 2.2, type: 'lp', f: 5000, f1: 220, sweep: .09});
    hiss(d, {at: .03, tau: .35, attack: .04, vol: .7, type: 'lp', f: 420}); ring(d, 95, 1.6, .16, 0, 34, .001, .08);
    for (let i = 0; i < 16; i++) { const at = .18 + rnd() * 1.3, v = between(.04, .16) * (1.7 - at); clack(d, at, v, [between(700, 1500), between(1800, 3000), between(3200, 5500)], .018); }  // the robot's parts land
    return finish(d, 2.4);
  }},
  step: {n: 4, make() {  // a heavy steel foot: thud, plate rattle, then the leg motor
    const d = make(.55); ring(d, 105, 1.4, .045, 0, 48, .001); hiss(d, {tau: .018, vol: .9, type: 'lp', f: 1400, f1: 300}); clack(d, .004, .35, [540, 1180, 2100, 3300], .02); clack(d, .034, .16, [900, 2500], .012);
    const s = make(.3), f = between(300, 350); hold(s, f, .06, 0, .28, .05, .16, 9, .8); for (let i = 0; i < s.length; i++) s[i] *= 1 + .4 * Math.sin(i / SR * 2 * Math.PI * 47); mix(d, s, .1);
    hiss(d, {at: .12, tau: .05, attack: .02, vol: .08, type: 'hp', f: 3500}); return finish(d, 1.5);
  }},
  servo: {n: 2, make() {  // a geared motor turning, and its brake
    const d = make(.6); let p = 0;
    for (let i = 0; i < .42 * SR; i++) { const t = i / SR, e = Math.min(1, t / .06, (.42 - t) / .08), f = 230 + 330 * e; p += 2 * Math.PI * f / SR; let x = 0; for (let h = 1; h < 9; h++) x += Math.sin(p * h) / (h * .8 + (h % 3 ? .8 : 0)); d[i] = x * e * .3 * (1 + .35 * Math.sin(p / 7)); }
    hiss(d, {tau: .2, attack: .1, vol: .12, f: 3800, q: 1.5}); clack(d, .42, .4, [1250, 2700, 4300], .008); return finish(d);
  }},
  beep: {make() { const d = make(.09); for (let i = 0; i < .07 * SR; i++) { const t = i / SR, e = Math.min(1, t / .0015, (.07 - t) / .01), w = 2 * Math.PI * 2300 * t; d[i] = Math.tanh(2.5 * Math.sin(w) + .5 * Math.sin(w * 2)) * e; } return finish(d); }},
  skitter: {n: 3, make() { const d = make(.4); for (let i = 0; i < 11; i++) clack(d, i * .032 + rnd() * .012, between(.4, 1), [between(1300, 1700), between(2700, 3600), 5200], .004); return finish(d); }},
  hurt: {make() {
    const d = make(1.8); ring(d, 130, 1.8, .11, 0, 38, .001, .06); hiss(d, {tau: .05, vol: 1.7, type: 'lp', f: 3200, f1: 250}); hiss(d, {tau: .006, vol: 1.1, type: 'hp', f: 1500});
    for (let i = 0; i < 14; i++) hiss(d, {at: .02 + rnd() * .35, tau: .003, vol: between(.1, .35), type: 'hp', f: 2500}); finish(d, 2);
    ring(d, 3150, .05, .45, .06, 3150, .08); return finish(d);  // ears ring
  }},
  heart: {make() { const d = make(.5); for (const [at, v] of [[0, 1], [.19, .7]]) { ring(d, 78, v, .045, at, 46, .006); hiss(d, {at, tau: .02, attack: .004, vol: v * .25, type: 'lp', f: 300}); } return finish(d); }},
  click: {make() { const d = make(.12); clack(d, 0, 1, [1700, 3400], .004); ring(d, 420, .4, .012); clack(d, .045, .4, [2300, 4200], .003); return finish(d); }},
  count: {make() { const d = make(.3); ring(d, 660, .8, .05, 0, 660, .002); ring(d, 1320, .3, .035, 0, 1320, .002); ring(d, 90, .6, .04); return finish(d); }},
  go: {make() { const d = make(1); hold(d, 660, .5, 0, .6, .004, .5, 4); ring(d, 80, 1, .1, 0, 45); return finish(d); }},
  horn: {make() {  // the building's alarm horn
    const d = make(2); for (const f of [146.8, 147.6, 185, 220.5]) hold(d, f, .3, 0, 1.7, .07, .35, 14, .75); finish(d, 2); filt(d, 'bp', 700, .45); return finish(d);
  }},
  win: {make() {
    const d = make(4.2); const hit = at => { ring(d, 82, 1.1, .3, at, 55, .002); hiss(d, {at, tau: .05, vol: .35, type: 'lp', f: 900}); };
    [[0, [220, 277.2, 329.6]], [.42, [246.9, 311.1, 370]], [.84, [110, 220, 277.2, 329.6, 440, 554.4]]].forEach(([at, c], i) => { hit(at); for (const f of c) for (const x of [.998, 1.003]) hold(d, f * x, .13, at, i < 2 ? .5 : 3, .05, i < 2 ? .15 : 2.2, 9, 1.1); });
    hiss(d, {at: .84, tau: .7, vol: .18, type: 'hp', f: 5000}); return finish(d, 1.2);
  }},
  lose: {make() {
    const d = make(4.2); ring(d, 70, 1.4, .5, 0, 34, .002); hiss(d, {tau: .15, vol: .5, type: 'lp', f: 700});
    for (const [at, c] of [[.05, [110, 164.8, 220]], [.9, [103.8, 155.6, 207.7]], [1.75, [82.4, 116.5, 164.8]]]) for (const f of c) for (const x of [.996, 1.004]) hold(d, f * x, .14, at, at > 1.7 ? 2.3 : 1.1, .12, at > 1.7 ? 1.8 : .4, 8, 1.2);
    ring(d, 900, .16, .8, .1, 45, .05, .6); return finish(d, 1.2);  // the power goes down
  }},
  drip: {n: 3, make() { const d = make(.3); hiss(d, {tau: .002, vol: .2, type: 'hp', f: 3000}); ring(d, between(700, 900), .8, .03, .008, between(1500, 2100), .002, .05); ring(d, 2400, .25, .015, .03, 3000, .002); return finish(d); }},
  creak: {n: 3, make() {  // steel under load, far away
    const d = make(1.8), f = between(120, 180); let at = 0; while (at < 1.1) { const v = Math.sin(at / 1.1 * Math.PI); for (const k of [1, 2.7, 4.6, 7.3]) ring(d, f * k * (1 + at * .15), v * .3 / k, .05, at); at += between(.012, .045); } return finish(d);
  }},
  clank: {n: 2, make() { const d = make(1.6), f = between(210, 300); hiss(d, {tau: .01, vol: .6, type: 'lp', f: 1800}); for (const [k, a, t] of [[1, .6, .25], [2.4, .4, .2], [3.7, .3, .12], [5.9, .15, .07]]) ring(d, f * k, a, t); return finish(d); }},

  // ---- weapons
  smg: {n: 5, make() {  // light, sharp and quick, with the bolt chattering
    const d = make(.42); blast(d, .0022, [3000, .005, 4.4], [7000, .02, 2.1], [215, 80, .026, .9]);
    clack(d, .02, .5, [2100, 3700, 5600], .005); clack(d, .046, .45, [1500, 2800, 4900], .006); return finish(d, 2.3);
  }},
  rifle: {n: 5, make() {  // a supersonic crack, then the weight behind it
    const d = make(.95); blast(d, .003, [2100, .009, 5.2], [8000, .048, 3], [138, 46, .065, 1.6]);
    hiss(d, {at: .0095, tau: .006, vol: 1.6, type: 'hp', f: 3200, attack: .0002}); hiss(d, {at: .02, tau: .15, attack: .012, vol: .5, type: 'lp', f: 2400, f1: 320});
    clack(d, .034, .4, [1300, 2500, 4300, 6300], .007); clack(d, .078, .36, [980, 1900, 3500], .01); return finish(d, 3);
  }},
  shotgun: {n: 4, make() {  // the big one: a door slammed by a truck
    const d = make(1.3); blast(d, .0062, [1300, .011, 3.2], [4600, .085, 3.6], [104, 34, .12, 2.4]);
    hiss(d, {at: .025, tau: .24, attack: .02, vol: .75, type: 'lp', f: 1000, f1: 160}); bits(d, 8, .004, .03, .5, 1800, 6000, 0); return finish(d, 3.2);
  }},
  launcher: {n: 3, make() {  // "thoonk": a short fat tube blown like a bottle
    const d = make(.9); blast(d, .0045, [1200, .006, .7], [1500, .04, 1.6], [120, 52, .07, 1.3]);
    for (const [k, a, t] of [[1, 1.5, .085], [3, .5, .045], [5, .2, .025]]) ring(d, 178 * k * between(.98, 1.02), a, t, .001, 142 * k, .002, .05);
    hiss(d, {at: .015, tau: .1, attack: .02, vol: .4, f: 620, q: .8}); clack(d, .13, .28, [820, 1700, 3100], .01); clack(d, .165, .2, [1300, 2600], .006); return finish(d, 1.8);
  }},
  ally: {n: 4, make() {  // friends: a clean falling tone in the shot
    const d = make(.5); blast(d, .0022, [2600, .006, 2.6], [5500, .028, 1.9], [170, 66, .035, .9]);
    ring(d, 1750, .75, .04, 0, 520, .0006, .03); ring(d, 2630, .4, .03, 0, 780, .0006, .03); return finish(d, 1.8);
  }},
  enemy: {n: 5, make() {  // foes: a dirty rasp, lower
    const d = make(.55); blast(d, .003, [1700, .007, 2.4], [3800, .036, 2.3], [150, 50, .045, 1.2]);
    const r = make(.14); let p = 0; for (let i = 0; i < r.length; i++) { const t = i / SR; p += (170 + 520 * Math.exp(-t / .03)) / SR; r[i] = (p % 1 < .4 ? 1 : -1) * Math.exp(-t / .032) * Math.min(1, i / 20); } mix(d, filt(r, 'bp', 1100, .6), 0, .9);
    return finish(d, 2.4);
  }},
  turret: {n: 4, make() {  // two barrels, a heavy bolt and the frame shaking
    const d = make(.6); blast(d, .0034, [2000, .007, 3], [5200, .035, 2.6], [165, 58, .045, 1.4]);
    modes(d, 390, [[1, .3, .05], [2.3, .25, .04], [4.1, .18, .025]], .003); clack(d, .024, .8, [700, 1500, 2700, 4400], .01); return finish(d, 2.4);
  }},
  pump: {n: 3, make() {  // back, and home
    const d = make(.5); hiss(d, {tau: .035, attack: .035, vol: .4, f: 1500, f1: 2600, q: 1}); clack(d, .06, .85, [760, 1650, 3000, 4700], .01); ring(d, 230, .5, .02, .06);
    hiss(d, {at: .17, tau: .03, attack: .035, vol: .42, f: 2500, f1: 1300, q: 1}); clack(d, .225, 1.1, [620, 1400, 2600, 4300, 6100], .013); ring(d, 175, .8, .025, .225, 130); clack(d, .25, .3, [2900, 5100], .004); return finish(d, 1.5);
  }},
  shellIn: {n: 4, make() {  // a plastic shell pushed past a spring gate
    const d = make(.3); hiss(d, {tau: .03, attack: .03, vol: .3, f: 1100, f1: 2100, q: 1.2}); ring(d, 330, .35, .014, .05); clack(d, .058, .7, [980, 2100, 3700], .006); clack(d, .1, 1, [1700, 3300, 5600], .005); ring(d, 4100, .12, .03, .1); return finish(d, 1.2);
  }},
  boltRack: {n: 3, make() {
    const d = make(.48); clack(d, 0, .4, [2400, 4300], .004); hiss(d, {at: .005, tau: .04, attack: .04, vol: .4, f: 2000, f1: 3300, q: 1.1}); clack(d, .085, .8, [1050, 2300, 3900], .009);
    hiss(d, {at: .15, tau: .016, attack: .02, vol: .4, f: 3000, f1: 1700, q: 1}); clack(d, .185, 1.2, [860, 1800, 3300, 5200, 7300], .013); ring(d, 220, .8, .022, .185, 150); return finish(d, 1.5);
  }},
  pinPull: {n: 2, make() {  // the ring, the wire dragged out, the spoon springs away
    const d = make(.6); modes(d, 3300, [[1, .3, .05], [1.71, .25, .035], [2.4, .15, .02]]); hiss(d, {at: .02, tau: .02, attack: .025, vol: .4, f: 4300, q: 1.6}); clack(d, .07, .7, [2700, 4700, 6900], .005);
    modes(d, 1480, [[1, .5, .07], [2.76, .4, .06], [5.4, .2, .03]], .15); clack(d, .15, .8, [1900, 3900], .004); return finish(d);
  }},
  bounce: {n: 4, make() {  // half a kilo of steel egg on a hard floor
    const d = make(.32), f = between(1050, 1250); ring(d, 240, 1, .02, 0, 170); hiss(d, {tau: .004, vol: .9, type: 'lp', f: 5000}); modes(d, f, [[1, .45, .035], [1.83, .4, .028], [2.9, .25, .018], [4.4, .15, .01]]); return finish(d, 1.3);
  }},
  // ---- a bullet into each material (concrete and armour are above)
  iBrick: {n: 4, make() {  // softer than concrete, and it crumbles
    const d = make(.6); hiss(d, {tau: .0035, vol: 1.1, f: 2100, q: .6, attack: .0002}); hiss(d, {tau: .03, vol: 1.7, type: 'lp', f: 1700, f1: 350}); ring(d, 215, .8, .018, 0, 130); ring(d, 880, .3, .008); bits(d, 26, .025, .5, .2, 900, 3200, 0, 1.6); return finish(d, 1.4);
  }},
  iSheet: {n: 5, make() {  // thin sheet: punched, and the whole panel booms
    const d = make(.85), f = between(150, 210); hiss(d, {tau: .003, vol: 1.7, type: 'hp', f: 2600, attack: .0002}); hiss(d, {tau: .016, vol: .8, f: 1900, q: .7});
    modes(d, f, [[1, .75, .08], [2.13, .55, .1], [3.4, .45, .12], [5.1, .4, .13], [7.7, .36, .11], [11.2, .3, .08], [15.9, .24, .05], [22, .18, .03]]); hiss(d, {at: .004, tau: .06, vol: .25, f: 3400, q: 3}); return finish(d, 1.4);
  }},
  iWood: {n: 4, make() {  // a knock, and splinters
    const d = make(.4), f = between(270, 350); hiss(d, {tau: .003, vol: 1.7, f: 2600, q: .6, attack: .0002}); hiss(d, {tau: .012, vol: 1, type: 'lp', f: 2200});
    modes(d, f, [[1, 1.1, .022], [2.35, .7, .014], [4.1, .45, .009], [6.3, .25, .006]]); bits(d, 9, .008, .11, .4, 1400, 4200, 0); return finish(d, 1.4);
  }},
  iCard: {n: 4, make() {  // a hollow thump and torn paper
    const d = make(.35); ring(d, between(225, 275), 1.1, .024, 0, 165, .001); ring(d, 430, .35, .012); hiss(d, {tau: .02, vol: 1.3, type: 'lp', f: 1300, f1: 400}); hiss(d, {at: .003, tau: .018, attack: .004, vol: .4, f: 2100, q: .7}); return finish(d, 1.2);
  }},
  iPaper: {n: 3, make() { const d = make(.3); hiss(d, {tau: .009, vol: .9, f: 3000, q: .5}); for (let i = 0; i < 9; i++) hiss(d, {at: .01 + rnd() * .16, tau: .008, attack: .003, vol: between(.1, .4), type: 'hp', f: 2400}); ring(d, 240, .3, .01); return finish(d); }},
  iFabric: {n: 3, make() { const d = make(.28); ring(d, 205, .8, .02, 0, 130, .002); hiss(d, {tau: .022, attack: .002, vol: 1.5, type: 'lp', f: 950, f1: 380}); return finish(d); }},
  iRubber: {n: 3, make() {  // a tight slap that bends down
    const d = make(.32); ring(d, 360, 1.2, .028, 0, 170, .001, .02); ring(d, 720, .45, .014, 0, 340, .001, .01); hiss(d, {tau: .008, vol: .8, type: 'lp', f: 1700}); return finish(d, 1.5);
  }},
  iPlastic: {n: 4, make() {  // a dry crack of a hollow shell
    const d = make(.35), f = between(620, 800); hiss(d, {tau: .0025, vol: 1.3, type: 'hp', f: 2800, attack: .0002}); modes(d, f, [[1, .7, .014], [1.9, .6, .011], [3.2, .5, .008], [5.3, .35, .005]]); hiss(d, {tau: .008, vol: .6, f: 1800, q: .8}); bits(d, 7, .02, .2, .3, 1800, 5000, .004); return finish(d, 1.3);
  }},
  iGlass: {n: 4, make() { const d = make(.55); hiss(d, {tau: .002, vol: 1.3, type: 'hp', f: 4500, attack: .0001}); modes(d, between(2300, 2900), [[1, .5, .03], [1.7, .45, .025], [2.6, .35, .018]]); bits(d, 16, .006, .35, .45, 3000, 11000, .012); return finish(d); }},
  iDirt: {n: 3, make() { const d = make(.4); ring(d, 200, .7, .016, 0, 120, .001); hiss(d, {tau: .024, vol: 1.6, type: 'lp', f: 1300, f1: 350}); bits(d, 22, .02, .3, .13, 700, 2600, 0); return finish(d, 1.2); }},
  // ---- things that fall and knock. Played softer, duller and lower by speed and size
  tStone: {n: 4, make() { const d = make(.3); ring(d, 290, .8, .014, 0, 190); hiss(d, {tau: .01, vol: 1.6, type: 'lp', f: 3000, f1: 800}); ring(d, 1250, .4, .006); clack(d, .03, .18, [1500, 2600], .004); return finish(d, 1.2); }},
  tMetal: {n: 5, make() {  // a hollow steel thing
    const d = make(.75), f = between(260, 340); hiss(d, {tau: .003, vol: .7, type: 'hp', f: 1500}); ring(d, 120, .6, .02);
    modes(d, f, [[1, .6, .09], [1.73, .5, .12], [2.6, .45, .1], [3.9, .35, .08], [5.8, .25, .05], [8.3, .15, .03]]); clack(d, .055 + rnd() * .02, .25, [f * 2.6, f * 5.8], .02); return finish(d, 1.1);
  }},
  tWood: {n: 4, make() { const d = make(.28), f = between(190, 250); hiss(d, {tau: .004, vol: .6, type: 'lp', f: 3000}); modes(d, f, [[1, 1, .028], [2.4, .55, .016], [4.3, .3, .009]]); modes(d, f * 1.12, [[1, .25, .02], [2.4, .15, .01]], .05); return finish(d); }},
  tCard: {n: 3, make() { const d = make(.3); ring(d, 185, .9, .03, 0, 140, .002); ring(d, 340, .3, .014); hiss(d, {tau: .024, attack: .001, vol: 1.1, type: 'lp', f: 900, f1: 350}); hiss(d, {at: .012, tau: .03, attack: .01, vol: .12, f: 1900}); return finish(d); }},
  tPlastic: {n: 5, make() { const d = make(.3), f = between(480, 640); for (const [at, v] of [[0, 1], [.045 + rnd() * .02, .4], [.085 + rnd() * .02, .2]]) { hiss(d, {at, tau: .002, vol: v * .8, f: 2800, q: .6}); modes(d, f, [[1, .5, .015], [2.1, .45, .01], [3.7, .3, .007]], at, v); } return finish(d); }},
  tGlass: {n: 4, make() { const d = make(.45), f = between(1900, 2400); hiss(d, {tau: .0015, vol: .6, type: 'hp', f: 4000}); modes(d, f, [[1, .5, .06], [2.32, .4, .045], [4.1, .25, .025]]); modes(d, f * 1.03, [[1, .2, .03], [2.32, .15, .02]], .06); return finish(d); }},
  tSoft: {n: 3, make() { const d = make(.25); ring(d, 165, .7, .022, 0, 115, .003); hiss(d, {tau: .02, attack: .003, vol: 1.1, type: 'lp', f: 700, f1: 300}); return finish(d); }},
  // ---- things that break
  glass: {n: 4, make() {  // the pane gives, bursts, and the shards rain on the floor
    const d = make(1.7); hiss(d, {tau: .004, vol: 1.8, type: 'hp', f: 3500, attack: .0001}); hiss(d, {tau: .035, vol: .9, f: 5200, q: .5}); ring(d, 310, .5, .02, 0, 200);
    bits(d, 46, .002, .3, .75, 2200, 11000, .016, 1.7); bits(d, 44, .34, 1.45, .5, 2600, 9500, .022, 1.5); return finish(d, 1.5);
  }},
  screen: {n: 3, make() {  // a thick panel cracks, its light dies in sparks
    const d = make(1.4); hiss(d, {tau: .004, vol: 1.5, f: 3200, q: .5, attack: .0001}); modes(d, 520, [[1, .7, .016], [2.2, .5, .012], [3.6, .3, .008]]); ring(d, 150, .9, .03, 0, 80); bits(d, 34, .003, .5, .5, 2000, 7500, .009, 1.8);
    ring(d, 2400, .3, .12, .02, 90, .002, .07); for (let i = 0; i < 15; i++) hiss(d, {at: .05 + rnd() * .75, tau: between(.001, .005), vol: between(.15, .6), type: 'hp', f: 3000});
    const z = make(.3); for (let i = 0; i < z.length; i++) { const t = i / SR; z[i] = Math.tanh(3 * Math.sin(2 * Math.PI * 100 * t)) * (rnd() < .5 ? 1 : .2) * Math.exp(-t / .07); } mix(d, filt(z, 'hp', 900), .08, .5); bits(d, 12, .5, 1.2, .2, 2600, 8000, .012); return finish(d, 1.4);
  }},
  lampPop: {n: 3, make() {  // an empty bulb: a hollow pop, thin glass, the ballast's last buzz
    const d = make(1.1); ring(d, 520, 1.2, .012, 0, 190, .0004, .01); hiss(d, {tau: .004, vol: 1.6, type: 'hp', f: 2500, attack: .0001}); bits(d, 26, .002, .25, .5, 4200, 12500, .009); bits(d, 18, .5, 1, .22, 4200, 12000, .012);
    const z = make(.4); for (let i = 0; i < z.length; i++) { const t = i / SR; z[i] = Math.sign(Math.sin(2 * Math.PI * 100 * t)) * Math.exp(-t / .09) * (Math.sin(2 * Math.PI * 13 * t) > -.2 ? 1 : 0); } mix(d, filt(z, 'bp', 2600, .7), .015, .5); return finish(d, 1.2);
  }},
  boom: {n: 3, make() {  // the big explosion: a slap, a wall of low noise, a long roll and rubble
    const d = make(3.6); for (let i = 0; i < 9600; i++) { const t = i / SR / .018; d[i] += 2 * (1 - t) * Math.exp(-t) * Math.min(1, i / 14); }
    hiss(d, {tau: .012, vol: 2, type: 'hp', f: 1300, attack: .0003}); hiss(d, {tau: .2, vol: 2.8, type: 'lp', f: 5200, f1: 150, sweep: .1}); ring(d, 78, 2.6, .28, 0, 27, .001, .13); ring(d, 41, 1.2, .5, .03, 29, .03);
    hiss(d, {at: .04, tau: .55, attack: .08, vol: 1.1, type: 'lp', f: 330, f1: 90, sweep: .5}); for (let i = 0; i < 5; i++) hiss(d, {at: .15 + i * .19 + rnd() * .1, tau: .16, attack: .04, vol: .5 - i * .07, type: 'lp', f: 420});  // the roll
    bits(d, 60, .25, 3, .3, 500, 3800, 0, 1.4); for (let i = 0; i < 9; i++) { const at = .35 + rnd() * 1.6; clack(d, at, between(.05, .22) * (2.3 - at), [between(380, 900), between(1100, 2300), 3400], .03); } return finish(d, 2.8);
  }},
  bell: {n: 2, make() {  // the fire bell, one stroke
    const d = make(2.4); hiss(d, {tau: .002, vol: .8, type: 'hp', f: 2500}); for (const [k, a, t] of [[1, .5, .55], [2.02, .5, .42], [2.99, .4, .3], [4.1, .3, .2], [5.43, .2, .12], [6.8, .12, .07]]) { ring(d, 1130 * k, a, t); ring(d, 1130 * k * 1.0035, a * .6, t * .9); } return finish(d);
  }},
  // ---- the player's hands and the console
  pickup: {n: 3, make() { const d = make(.25); hiss(d, {tau: .015, attack: .006, vol: .5, f: 1300, q: .7}); clack(d, .02, .6, [900, 2000, 3600], .008); clack(d, .06, .25, [2300, 4200], .004); return finish(d); }},
  holster: {n: 3, make() { const d = make(.35); hiss(d, {tau: .05, attack: .04, vol: .7, f: 900, f1: 1700, q: .7}); ring(d, 170, .6, .02, .11); clack(d, .115, .45, [1500, 2900], .005); return finish(d); }},
  noScrap: {make() { const d = make(.4); for (const [at, f] of [[0, 196], [.14, 147]]) { hold(d, f, .5, at, .12, .004, .03, 9, .7); hold(d, f * 1.06, .3, at, .12, .004, .03, 7, .8); } return finish(d, 1.4); }},
  order: {make() {  // a radio: click, two rising tones, squelch
    const d = make(.45); clack(d, 0, .3, [2400, 4100], .003); hold(d, 880, .5, .02, .09, .004, .02, 3, 1.4); hold(d, 1318.5, .55, .12, .13, .004, .04, 3, 1.4); hiss(d, {at: .255, tau: .025, attack: .003, vol: .35, f: 2300, q: .7}); return finish(d);
  }},
  build: {n: 2, make() {  // welding, motors, four locks, ready
    const d = make(2.5); for (let i = 0; i < 70; i++) hiss(d, {at: rnd() * .95, tau: .003, vol: between(.1, .55), type: 'hp', f: 3200}); const z = make(1); for (let i = 0; i < z.length; i++) { const t = i / SR; z[i] = Math.tanh(4 * Math.sin(2 * Math.PI * 100 * t)) * Math.min(1, t / .03, (1 - t) / .08) * (.6 + .4 * rnd()); } mix(d, filt(z, 'bp', 1900, .5), 0, .3);
    for (const [at, f, l] of [[.3, 210, .5], [.85, 260, .55]]) { const m = make(l); let p = 0; for (let i = 0; i < m.length; i++) { const t = i / SR, e = Math.min(1, t / .08, (l - t) / .08); p += 2 * Math.PI * f * (1 + e) / SR; m[i] = (Math.sin(p) + .5 * Math.sin(p * 2) + .4 * Math.sin(p * 5)) * e; } mix(d, m, at, .22); }
    for (const at of [.82, 1.02, 1.2, 1.42]) { clack(d, at, .9, [540, 1250, 2500, 4100], .014); ring(d, 130, .9, .03, at, 80); } hiss(d, {at: 1.45, tau: .12, attack: .02, vol: .4, type: 'hp', f: 2500}); hold(d, 659.3, .3, 1.62, .16, .005, .08, 4); hold(d, 987.8, .32, 1.78, .6, .005, .5, 4); return finish(d, 1.3);
  }},
  // ---- robots. Each kind has its own throat
  vSoldier: {n: 6, make() { const d = make(.6); let at = .02; clack(d, 0, .15, [2500, 4000], .003); for (let i = 0, n = 2 + (rnd() * 3 | 0); i < n; i++) { const l = between(.055, .12), f = [98, 117, 131, 147][rnd() * 4 | 0]; speak(d, at, l, f, f * between(.85, 1.2), [between(380, 800), between(380, 800)], [between(1100, 2300), between(1100, 2300)], .5); at += l + between(.01, .03); } hiss(d, {at, tau: .015, vol: .25, f: 2300, q: .8}); return finish(d, 1.3); }},
  vDrone: {n: 5, make() { const d = make(.45); let at = 0; for (let i = 0, n = 2 + (rnd() * 3 | 0); i < n; i++) { const f = between(1500, 2900), l = between(.018, .035); ring(d, f, .7, l, at, f * between(.6, 1.7), .002, l); ring(d, f * 2.01, .2, l * .7, at, f * 2.4, .002, l); at += l * between(2, 3.2); } return finish(d, 1.2); }},
  vMedic: {n: 4, make() { const d = make(.75), k = [523.3, 659.3, 784, 1046.5], a = rnd() * 2 | 0; hold(d, k[a], .4, 0, .16, .02, .08, 3, 1.6); hold(d, k[a + 1 + (rnd() * 2 | 0)], .45, .13, .3, .02, .22, 3, 1.6); for (let i = 0; i < d.length; i++) d[i] *= 1 + .2 * Math.sin(2 * Math.PI * 9 * i / SR); return finish(d); }},
  vTurret: {n: 3, make() { const d = make(.5); speak(d, 0, .16, 180, 300, [500, 900], [1700, 2600], .2); clack(d, .17, .5, [900, 2100, 3700], .008); hold(d, between(1150, 1300), .4, .2, .06, .003, .02, 3); hold(d, between(1150, 1300), .4, .3, .06, .003, .02, 3); return finish(d, 1.2); }},
  vHeavy: {n: 4, make() { const d = make(1); let at = 0; for (let i = 0; i < 2 + (rnd() * 2 | 0); i++) { const l = between(.17, .27), f = between(48, 62); speak(d, at, l, f, f * between(.75, 1.05), [between(190, 420), between(190, 420)], [between(600, 1100), between(600, 1100)], .35); at += l + .03; } ring(d, 55, .5, .1, 0, 42, .01); return finish(d, 1.8); }},
  bossStep: {n: 4, make() {  // three metres of steel: the floor drops, the plates answer, the hydraulics breathe
    const d = make(1.1); ring(d, 95, 1.5, .11, 0, 34, .001, .05); hiss(d, {tau: .045, vol: 2, type: 'lp', f: 1900, f1: 260}); hiss(d, {tau: .004, vol: 1, f: 2200, q: .6}); modes(d, 205, [[1, 1, .09], [2.3, .75, .08], [4.3, .5, .06], [7.9, .3, .03]], .003); clack(d, .07, .35, [430, 980, 1900, 3100], .025);
    hiss(d, {at: .2, tau: .13, attack: .05, vol: .3, type: 'hp', f: 2300}); const s = make(.5); hold(s, 150, .12, 0, .5, .12, .3, 9, .8); mix(d, s, .22); return finish(d, 2);
  }},
  bossRoar: {n: 2, make() {  // a machine that learned to be angry
    const T = 3, d = make(T), n = make(T); let p = 0, q = 0;
    for (let i = 0; i < n.length; i++) { const t = i / SR, f = 46 + 44 * Math.min(1, t / .35) * Math.exp(-Math.max(0, t - .5) / 1.1) + 2 * Math.sin(t * 34); p += f / SR; q += f * 1.507 / SR; n[i] = ((2 * (p % 1) - 1) + .7 * (2 * (q % 1) - 1) + (rnd() - .5) * .9) * (.65 + .35 * Math.sin(2 * Math.PI * 27 * t)) * Math.min(1, t / .09, (T - t) / 1.2); }
    for (const [a, b, w, v] of [[260, 620, 2.5, 2.4], [780, 1450, 3, 2.2], [2300, 1700, 3, 1.3]]) mix(d, filt(n.slice(0), 'bp', a * between(.95, 1.05), w, b, .6), 0, v); mix(d, filt(n, 'lp', 130), 0, .35);
    ring(d, 44, .4, .6, .02, 30, .1); hold(d, 311, .1, .15, 2, .3, 1.2, 9, .6); hold(d, 330, .1, .15, 2, .3, 1.2, 9, .6); return finish(d, 2.6);
  }},
  // ---- gas, as loops
  jet: {make() { const T = 1.5, d = make(T), a = loopNoise(T, SR, 'hp', 2600, .6), b = loopNoise(T, SR, 'bp', 900, .5), c = loopNoise(T, SR, 'lp', 22, .7); for (let i = 0; i < d.length; i++) d[i] = (a[i] * .8 + b[i] * .5) * (1 + .22 * Math.max(-2, Math.min(2, c[i]))); return level(d, .9); }},
  steam: {make() { const T = 2, d = make(T), a = loopNoise(T, SR, 'hp', 4300, .6), b = loopNoise(T, SR, 'bp', 3150, 9), c = loopNoise(T, SR, 'lp', 6, .7); for (let i = 0; i < d.length; i++) d[i] = a[i] * .7 + b[i] * (.28 + .1 * Math.max(-2, Math.min(2, c[i]))); return level(d, .9); }},
  // ---- the building in trouble
  quakeLow: {at: 'w', sr: LOW, make() {  // the ground itself: more felt than heard, with grinding stone above it for small speakers
    const m = slow(8, LOW, 1.2);
    return [0, 1].map(() => { const a = loopNoise(8, LOW, 'lp', 52, .8), b = loopNoise(8, LOW, 'bp', 135, .7), c = loopNoise(8, LOW, 'bp', 370, .6), e = slow(8, LOW, 9), g = slow(8, LOW, 3); return squash(fill(8, LOW, i => a[i] * .8 * (1 + .35 * m(i)) + b[i] * .75 * (1 + .4 * e(i)) + c[i] * .5 * Math.max(0, .5 + .6 * e(i)) * (1 + .3 * g(i))), .75); });
  }},
  quakeRattle: {at: 'w', sr: LOW, make() {  // racks, sheets, chains and bottles, each shaking at its own rate
    return [0, 1].map(() => { const d = make(6, LOW);
      for (let o = 0; o < 26; o++) { const f = between(260, 1500), k = [f, f * between(1.6, 2.3), f * between(2.9, 3.8), f * between(4.6, 6)].filter(x => x < 10000), rate = between(8, 16), n = between(6, 26) | 0; let at = rnd() * 6; const v = between(.12, .5); for (let i = 0; i < n; i++) { clack(d, at % 6, v * between(.4, 1) * Math.sin(Math.PI * (i + .5) / n), k, between(.008, .03)); at += between(.75, 1.25) / rate; } }
      for (let i = 0; i < 26; i++) { const at = rnd() * 6, f = between(2400, 5200); for (let j = 0; j < 3; j++) ring(d, f * between(.99, 1.01), between(.03, .12), .03, (at + j * between(.05, .09)) % 6); }
      for (let i = 0; i < 9; i++) hiss(d, {at: rnd() * 6, tau: between(.05, .12), attack: .01, vol: between(.2, .5), type: 'lp', f: between(300, 900)});  // things land
      return level(d, .9); });
  }},
  groan: {n: 3, sr: LOW, make() {  // a steel beam under more load than it was made for
    const T = between(1.6, 2.4), d = make(T, LOW), f0 = between(90, 150); let p = 0;
    for (let i = 0; i < d.length; i++) { const t = i / LOW, e = Math.sin(Math.PI * t / T); p += (f0 + 40 * Math.sin(t * between(2.9, 3.1)) + 25 * e) / LOW; d[i] = (p % 1 < .12 ? 1 : -.13) * e * (.6 + .4 * Math.sin(t * 21)); }
    const o = make(T, LOW); for (const [f, v] of [[310, 1], [720, .7], [1330, .5], [2450, .3]]) mix(o, filt(d.slice(0), 'bp', f * between(.9, 1.1), 14, f * between(.75, 1.2), .8), 0, v);
    return finish(o, 1.5);
  }},
  collapse: {n: 2, sr: LOW, make() {  // walls: the crack, the slide, tons landing, rubble that will not stop
    const d = make(5, LOW); hiss(d, {tau: .02, vol: 2.4, type: 'hp', f: 900, attack: .0004}); hiss(d, {at: .09, tau: .012, vol: 1.6, type: 'hp', f: 1200}); ring(d, 95, 1.2, .12, 0, 40);
    for (let i = 0; i < 60; i++) { const at = .15 + (rnd() + rnd() + rnd() * rnd()) * 1.1, v = between(.3, 1.2) * Math.exp(-Math.pow((at - 1) / 1.1, 2)); hiss(d, {at, tau: between(.03, .11), attack: .002, vol: v, type: 'lp', f: between(350, 2200), f1: 160}); ring(d, between(70, 150), v * .8, between(.05, .13), at, between(34, 55), .002); }
    hiss(d, {at: .2, tau: .8, attack: .5, vol: .9, type: 'lp', f: 480, f1: 170, sweep: 1}); hiss(d, {at: .5, tau: .7, attack: .6, vol: .22, f: 2600, q: .4});
    bits(d, 170, .2, 4.7, .35, 260, 3800, 0, 1.3); for (let i = 0; i < 7; i++) clack(d, .5 + rnd() * 2.4, between(.1, .3), [between(300, 700), between(900, 1900), 3000], .04); return finish(d, 2.4);
  }},
  alarm: {at: 'w', sr: LOW, make() {  // the building's emergency klaxon, one blast and a breath. A loop
    const d = make(1.7, LOW); for (const f of [392, 397, 494]) hold(d, f, .3, 0, 1.05, .03, .09, 14, .55); squash(d, 1.6); filt(d, 'bp', 1150, .5); return level(d, .9);
  }},
  powerDown: {at: 'w', sr: LOW, make() {  // the main breaker, then everything that hummed runs out of breath
    const d = make(4.2, LOW); ring(d, 98, 1.5, .09, 0, 48, .001); clack(d, 0, 1.3, [340, 820, 1700, 3300], .03); clack(d, .16, .6, [520, 1300, 2700], .02);
    const h = make(4, LOW), n = howl(4, LOW, i => 90 + 1300 * Math.exp(-i / LOW / 1.1), 1.2); let p = 0;
    for (let i = 0; i < h.length; i++) { const t = i / LOW, f = 18 + 106 * Math.exp(-t / 1.15); p += 2 * Math.PI * f / LOW; let x = 0; for (let k = 1; k < 14; k++) x += Math.sin(p * k + k) / Math.pow(k, .8); h[i] = (x * .22 + n[i] * .3) * Math.exp(-t / 1.4) * Math.min(1, (4 - t) / .5); }
    mix(d, h, .02, .9); for (const at of [.9, 1.5, 1.72, 2.6, 3.4]) clack(d, at, between(.05, .16), [1900, 3700, 6100], .006); return finish(d, 1.6);
  }},
  powerUp: {at: 'w', sr: LOW, make() {  // the breaker again, the hum climbs, the tubes tick alight
    const d = make(3, LOW); ring(d, 98, 1.4, .08, 0, 50, .001); clack(d, 0, 1.2, [380, 900, 1900, 3500], .025);
    const h = make(2.9, LOW); let p = 0; for (let i = 0; i < h.length; i++) { const t = i / LOW; p += 2 * Math.PI * (100 - 70 * Math.exp(-t / .35)) / LOW; let x = 0; for (let k = 1; k < 12; k++) x += Math.sin(p * k + k * k) / k; h[i] = x * .3 * Math.min(1, t / .3, (2.9 - t) / 1.4); } mix(d, h, .05);
    for (let i = 0; i < 16; i++) { const at = .3 + rnd() * 1.7; clack(d, at, between(.1, .35), [between(2300, 3300), between(4300, 7000)], .005); if (i % 2) hiss(d, {at, tau: .04, vol: .16, f: 3000, q: 1}); } return finish(d, 1.3);
  }},
  // ---- heavy weapons, everywhere (they come along on replays)
  railgun: {n: 3, make() {  // no powder: a whip crack, rails that sing down, burnt air
    const d = make(1.5); blast(d, .0016, [3400, .006, 5], [9500, .022, 2.4], [150, 44, .085, 1.9]); ring(d, 7400, .5, .1, 0, 170, .0004, .035); ring(d, 5100, .35, .12, .002, 120, .0004, .05);
    modes(d, 640, [[1, .2, .22], [2.76, .16, .17], [5.4, .1, .1], [8.9, .06, .05]], .004); hiss(d, {at: .02, tau: .2, attack: .01, vol: .35, type: 'hp', f: 4200}); bits(d, 34, .03, .8, .3, 3000, 9000, 0, 1.6); return finish(d, 2.6);
  }},
  rocket: {n: 3, make() {  // the kick of the launch charge, the motor lights and tears away
    const d = make(1.9); blast(d, .0055, [1400, .009, 2.6], [3600, .06, 3], [125, 42, .09, 1.7]); hiss(d, {at: .05, tau: .34, attack: .05, vol: 1.7, f: 2300, f1: 520, q: .45, sweep: .5}); hiss(d, {at: .04, tau: .3, attack: .04, vol: 1.1, type: 'lp', f: 700, f1: 180, sweep: .4});
    const c = make(1.2); for (let i = 0; i < c.length; i++) { const t = i / SR; c[i] = (rnd() * 2 - 1) * (rnd() < .06 ? 3 : .2) * Math.min(1, t / .04) * Math.exp(-t / .3); } mix(d, filt(c, 'bp', 1500, .5), .05, .8); return finish(d, 2.4);
  }},
  missile: {make() {  // a rocket motor close by: tearing cloth and a hollow roar
    const T = 1.5, a = loopNoise(T, SR, 'hp', 1700, .6), b = loopNoise(T, SR, 'bp', 480, .6), c = loopNoise(T, SR, 'lp', 130, .7), m = slow(T, SR, 24), g = slow(T, SR, 60);
    return level(fill(T, SR, i => a[i] * .42 * (1 + .45 * g(i)) + b[i] * .7 * (1 + .35 * m(i)) + c[i] * .5), .9);
  }},
  lock: {n: 1, make() { const d = make(.1); for (let i = 0; i < .085 * SR; i++) { const t = i / SR; d[i] = Math.tanh(2.2 * Math.sin(2 * Math.PI * 1180 * t) + .6 * Math.sin(2 * Math.PI * 590 * t)) * Math.min(1, t / .003, (.085 - t) / .008); } return finish(d); }},
  locked: {make() {  // the seeker growls: it has it
    const d = make(.5); for (let i = 0; i < d.length; i++) { const t = i / SR; d[i] = Math.tanh(2.4 * Math.sin(2 * Math.PI * 1620 * t + 2.5 * Math.sin(2 * Math.PI * 46 * t)) * (.7 + .3 * Math.sin(2 * Math.PI * 23 * t))) * Math.min(1, t / .004, (.5 - t) / .02); } return finish(d);
  }},
  spin: {make() { const T = 1, n = loopNoise(T, SR, 'bp', 2600, 1.2), m = slow(T, SR, 14); return level(fill(T, SR, (i, t) => { const a = 2 * Math.PI * t; return .5 * Math.sin(a * 610) + .3 * Math.sin(a * 1220 + 1) + .22 * Math.sin(a * 1830 + 2) * (1 + .4 * Math.sin(a * 61)) + .16 * Math.sin(a * 2928) + .12 * Math.sin(a * 122) + n[i] * .16 * (1 + .3 * m(i)); }), .9); }},
  mini: {make() {  // fifty rounds a second: one tearing roar, no two shots alike
    const d = make(1); for (let i = 0; i < 50; i++) { const at = (i * .02 + between(0, .0014)) % 1, v = between(.75, 1.15); hiss(d, {at, tau: .0032, vol: 3 * v, type: 'hp', f: between(1900, 2600), attack: .0002}); hiss(d, {at, tau: .0075, vol: 2.4 * v, type: 'lp', f: 3600, f1: 500}); ring(d, between(150, 175), 1.1 * v, .011, at, 70); if (i % 2) clack(d, at, .25, [1700, 3300, 5600], .004); }
    return squash(d, 1.1);
  }},
  miniEnd: {n: 2, make() { const d = make(1.2); blast(d, .003, [2100, .006, 3.4], [5200, .04, 2.6], [150, 50, .05, 1.4]); hiss(d, {at: .02, tau: .22, attack: .015, vol: .7, type: 'lp', f: 1500, f1: 260}); for (let i = 0; i < 16; i++) clack(d, .05 + i * .035 * (1 + i * .05), .2 * (1 - i / 18), [1400, 2900], .004); return finish(d, 2.4); }},
  radio: {n: 7, make() {  // somebody shouts orders through a bad set. No words, only the way they sound
    const T = between(1.3, 2.3), d = make(T + .3), base = between(105, 175); let at = .1; clack(d, .005, .4, [1500, 2600], .006);
    while (at < T - .15) {
      const words = 2 + rnd() * 4 | 0; for (let i = 0; i < words && at < T - .15; i++) {
        const l = between(.075, .17), up = base * (1.22 - .34 * at / T) * between(.92, 1.12), a = [[730, 1150], [300, 2250], [560, 1850], [420, 900], [640, 1450]], x = a[rnd() * 5 | 0], y = a[rnd() * 5 | 0];
        if (rnd() < .6) { hiss(d, {at, tau: between(.012, .03), attack: .004, vol: between(.25, .6), f: between(1700, 3100), q: .9}); at += between(.02, .05); }
        speak(d, at, l, up, up * between(.86, 1.06), [x[0], y[0]], [x[1], y[1]], .06); at += l + between(0, .02);
      } at += between(.05, .16);
    }
    const e = d.slice(0); filt(e, 'hp', 420, .8); filt(e, 'lp', 2700, .9); let m = 0; for (const x of e) m += x * x; m = 2.4 / Math.sqrt(m / e.length); const n = loopNoise(T + .3, SR, 'bp', 1900, .5), w = slow(T + .3, SR, 7), end = T * SR | 0;
    for (let i = 0; i < e.length; i++) e[i] = i < end ? (Math.tanh(e[i] * m) * .8 + n[i] * .07 * (1.4 + w(i))) * (w(i) > 1.75 ? .25 : 1) : 0;
    hiss(e, {at: T - .02, tau: .05, attack: .003, vol: .7, f: 1900, q: .5}); if (rnd() < .5) ring(e, 1450, .25, .05, T + .02, 1450, .004); return half(finish(e));
  }, sr: LOW},

  // ---- the open field and the city
  wind: {at: 'bc', sr: LOW, make() {
    const g = slow(10, LOW, .4), h = slow(10, LOW, .7);
    return [0, 1].map(ch => { const a = loopNoise(10, LOW, 'lp', 300, .5), b = howl(10, LOW, i => 430 + 130 * g(i) + 60 * h(i) + ch * 25, 6), c = howl(10, LOW, i => 860 + 260 * h(i) + ch * 60, 11), e = loopNoise(10, LOW, 'bp', 2300, .4), k = slow(10, LOW, 2.5);
      return level(fill(10, LOW, i => { const q = Math.max(.15, 1 + .5 * g(i) + .15 * k(i)); return a[i] * .6 * q + b[i] * .3 * q * q + c[i] * .1 * q * q * Math.max(0, 1 + h(i)) + e[i] * .13 * q; }), .9); });
  }},
  rain: {at: 'bc', make() {  // a sheet of hiss, thousands of drops, some into puddles
    return [0, 1].map(() => { const T = 5, d = make(T), a = loopNoise(T, SR, 'hp', 2400, .5), b = loopNoise(T, SR, 'bp', 800, .4), m = slow(T, SR, 1.2);
      for (let i = 0; i < d.length; i++) d[i] = (a[i] * .1 + b[i] * .05) * (1 + .2 * m(i));
      for (let i = 0; i < 1500; i++) ring(d, between(1600, 8500), Math.pow(rnd(), 3) * .5, between(.0006, .002), rnd() * T);
      for (let i = 0; i < 130; i++) { const f = between(700, 1900); ring(d, f, between(.03, .16), between(.006, .014), rnd() * T, f * between(1.3, 1.9), .001, .012); }
      return level(d, .9); });
  }},
  thunderNear: {at: 'bc', n: 2, sr: LOW, make() {  // the sky tears, then falls
    const d = make(7, LOW); let at = 0; for (let i = 0; i < 16; i++) { const v = between(.6, 1.6) * (1 + i / 12); hiss(d, {at, tau: between(.006, .02), vol: v, type: 'hp', f: between(700, 1600), attack: .0004}); hiss(d, {at, tau: .025, vol: v * .7, type: 'lp', f: 2400, f1: 300}); at += between(.006, .045); }
    hiss(d, {at, tau: .3, vol: 4, type: 'lp', f: 6500, f1: 130, sweep: .12, attack: .001}); ring(d, 74, 2.4, .5, at, 29, .003, .2); hiss(d, {at, tau: .02, vol: 2.4, type: 'hp', f: 1000, attack: .0005});
    for (let i = 0; i < 13; i++) { const t = at + .2 + i * between(.2, .42), v = 1.5 * Math.exp(-i / 6) * between(.5, 1.1); hiss(d, {at: Math.min(5, t), tau: between(.2, .45), attack: between(.03, .12), vol: v, type: 'lp', f: between(150, 700), f1: 80, sweep: .4}); } return finish(d, 2.4);
  }},
  thunderFar: {at: 'bc', n: 3, sr: LOW, make() {  // it walks along the horizon
    const d = make(8, LOW); for (let i = 0; i < 17; i++) { const at = Math.pow(rnd(), 1.3) * 5.2, v = Math.exp(-Math.pow((at - 1) / 2.2, 2)) * between(.5, 1.2); hiss(d, {at, tau: between(.25, .6), attack: between(.06, .25), vol: v, type: 'lp', f: between(130, 420), f1: 75, sweep: .5}); hiss(d, {at, tau: .22, attack: .08, vol: v * .22, f: between(260, 520), q: .7}); } return finish(d, 1.6);
  }},
  war: {at: 'bc', sr: LOW, make() {  // the front, kilometres away: guns, rockets, rifle fire carried by the wind
    return [0, 1].map(() => { const T = 11, d = make(T, LOW); for (let i = 0; i < 19; i++) { const at = rnd() * T, v = Math.pow(between(.4, 1), 2); hiss(d, {at, tau: between(.12, .4), attack: .012, vol: v, type: 'lp', f: between(130, 420), f1: 90, sweep: .2}); ring(d, between(60, 85), v * .5, .16, at, 42, .01); }
      for (let b = 0; b < 9; b++) { let at = rnd() * T; const f = between(500, 1200), v = between(.06, .2), r = between(.07, .13); for (let i = 0, n = between(3, 11) | 0; i < n; i++) { hiss(d, {at: at % T, tau: .012, vol: v, f, q: .7}); hiss(d, {at: (at + .11) % T, tau: .05, vol: v * .3, f: f * .6, q: .6}); at += r * between(.95, 1.05); } }
      const a = loopNoise(T, LOW, 'lp', 90, .7), m = slow(T, LOW, .6); for (let i = 0; i < d.length; i++) d[i] += a[i] * .05 * (1 + .4 * m(i)); return level(d, .9); });
  }},
  raid: {at: 'bc', sr: LOW, make() {  // a motor siren: two rows of holes, it winds up, sinks, rises again and runs down
    const T = 17, d = make(T, LOW), n = loopNoise(T, LOW, 'bp', 1500, .6); let f = 0, p = 0;
    for (let i = 0; i < d.length; i++) { const t = i / LOW, want = t < 5 ? 465 : t < 7.6 ? 330 : t < 12 ? 465 : 0; f += (want - f) / LOW / (want > f ? 1.15 : t < 12 ? 1.9 : 2.1); p += f / LOW; const a = 2 * Math.PI * p, v = Math.pow(f / 465, 1.6); let x = 0; for (let h = 1; h < 8; h++) x += (Math.sin(a * h) + .85 * Math.sin(a * 1.2 * h + 1)) / Math.pow(h, .95); d[i] = (Math.tanh(x * .9) + n[i] * .07) * v * Math.min(1, (T - t) / 2); }
    const o = d.slice(0); o.sr = LOW; filt(o, 'lp', 1500); for (const [at, v] of [[.29, .3], [.52, .24], [.97, .17], [1.6, .1]]) { const k = at * LOW | 0; for (let i = k; i < d.length; i++) d[i] += o[i - k] * v; } return finish(d);
  }},
  // ---- machines of war
  jetRoar: {at: 'bc', make() {  // behind it: afterburner. The crackle is the air itself being torn
    const T = 4, a = loopNoise(T, SR, 'lp', 1000, .5), b = loopNoise(T, SR, 'bp', 210, .5), c = loopNoise(T, SR, 'bp', 1500, .5), h = loopNoise(T, SR, 'hp', 3000, .5), m = slow(T, SR, 7);
    return squash(fill(T, SR, i => a[i] * .6 + b[i] * .65 * (1 + .2 * m(i)) + Math.pow(Math.max(0, c[i] - .5), 2) * .75 + h[i] * .1), .5);
  }},
  jetWhine: {at: 'bc', make() {  // in front of it: the compressor
    const T = 2, h = loopNoise(T, SR, 'hp', 4200, .6), b = loopNoise(T, SR, 'bp', 1600, .7), m = slow(T, SR, 9), w = [[1431, .3], [2862, .5], [2888.5, .35], [4310, .3], [5763, .2], [7204, .12]].map(([f, v]) => [2 * Math.PI * f, v, rnd() * 6]);
    return level(fill(T, SR, (i, t) => { let x = 0; for (const [f, v, p] of w) x += Math.sin(f * t + p) * v; return x * (.7 + .15 * m(i)) + h[i] * .35 + b[i] * .3; }), .9);
  }},
  jetGun: {at: 'bc', n: 3, make() {  // a hundred rounds a second: a zipper through the sky, then the growl arrives
    const d = make(1.9); for (let i = 0; i < 82; i++) { const at = i * .0105 + between(0, .0012), v = between(.8, 1.1) * Math.min(1, .5 + i / 6); hiss(d, {at, tau: .003, vol: 1.6 * v, type: 'hp', f: 1500, attack: .0002}); hiss(d, {at, tau: .007, vol: 2.4 * v, type: 'lp', f: 2300, f1: 400}); ring(d, 128, v, .01, at, 66); }
    hiss(d, {at: .1, tau: .32, attack: .75, vol: 4.5, type: 'lp', f: 1100, f1: 260, sweep: .9}); return finish(d, 2.2);
  }},
  tankEngine: {at: 'bc', sr: LOW, make() {  // twelve big cylinders, none like the other, and a blower
    const T = 2, d = make(T, LOW), cyl = Array.from({length: 12}, () => [between(.6, 1.2), between(-.0025, .0025), between(70, 98)]), a = loopNoise(T, LOW, 'lp', 260, .6), b = loopNoise(T, LOW, 'bp', 1500, .6), m = slow(T, LOW, 11);
    for (let i = 0; i < 96; i++) { const [v, o, f] = cyl[i % 12], at = (i / 48 + o + T) % T; ring(d, f * 1.3, v, .014, at, f * .7, .001); hiss(d, {at, tau: .009, vol: v * .9, type: 'lp', f: 900, f1: 260}); if (i % 3 === 0) clack(d, at, .1 * v, [1150, 2300, 3900], .006); }
    for (let i = 0; i < d.length; i++) { const t = 2 * Math.PI * i / LOW; d[i] += a[i] * .28 + b[i] * .05 * (1 + .5 * m(i)) + .05 * Math.sin(t * 1310) + .035 * Math.sin(t * 1965); } return squash(d, .8);
  }},
  tracks: {at: 'bc', sr: LOW, make() {  // links over sprockets, a dry pin that squeals
    const T = 3, d = make(T, LOW), q = howl(T, LOW, (m => i => 1350 + 170 * m(i))(slow(T, LOW, 3)), 32), g = slow(T, LOW, 1.6); for (let i = 0; i < 39; i++) { const at = (i / 13 + between(0, .008)) % T, v = between(.45, 1); clack(d, at, v, [410, 930, 1750, 3100], .017); ring(d, 150, v * .6, .02, at, 95); if (i % 2) clack(d, (at + .031) % T, v * .4, [780, 2100, 4300], .008); }
    for (let i = 0; i < d.length; i++) d[i] += q[i] * .14 * Math.max(0, g(i)); return level(d, .9);
  }},
  tankGun: {at: 'bc', n: 3, make() {  // 120 millimetres
    const d = make(3); wave(d, .012, 2.4); hiss(d, {tau: .016, vol: 5, type: 'hp', f: 1200, attack: .0002}); hiss(d, {tau: .17, vol: 4, type: 'lp', f: 6000, f1: 130, sweep: .08}); ring(d, 92, 2.6, .24, 0, 28, .0008, .11); modes(d, 268, [[1, .35, .12], [2.4, .28, .1], [4.6, .2, .06]], .004);
    hiss(d, {at: .1, tau: .5, attack: .08, vol: 1, type: 'lp', f: 520, f1: 110, sweep: .5}); clack(d, .42, .3, [520, 1200, 2500, 4000], .02); clack(d, .6, .22, [700, 1500, 3000], .015); bits(d, 40, .3, 2, .1, 900, 4000, 0); return finish(d, 3.2);
  }},
  dropship: {at: 'bc', sr: LOW, make() {  // four ducted fans that beat against each other
    const T = 3, a = loopNoise(T, LOW, 'lp', 420, .5), b = loopNoise(T, LOW, 'bp', 1300, .5), k = [72, 75, 79, 82].map(n => [2 * Math.PI * n / T, rnd() * 6]), w = [[2940, .1], [2961, .09], [4422, .07], [5880, .05]].map(([n, v]) => [2 * Math.PI * n / T, v]);
    return squash(fill(T, LOW, (i, t) => { let x = 0, g = 0; for (const [f, p] of k) { const y = Math.sin(f * t + p); g += y; for (let h = 2; h < 9; h += 1) x += Math.sin(f * h * t + p * h) / h; } for (const [f, v] of w) x += Math.sin(f * t) * v * 6; return x * .16 + a[i] * .8 * (1 + .2 * g) + b[i] * .28 * (1 + .14 * g); }), .75);
  }},
  // ---- echoes. Convolver input, so 48 kHz
  field: {at: 'b', make() {  // open ground: next to nothing, then the wall and the hills answer
    return [0, 1].map(ch => { const d = make(2.6); for (const [at, v, f, t] of [[.021, .5, 5000, .002], [.262, 1, 2600, .012], [.31, .5, 1900, .02], [.62, .5, 1300, .05], [1.05, .3, 800, .09], [1.5, .16, 550, .12]]) hiss(d, {at: at * (1 + ch * .03), tau: t, attack: t * .3, vol: v * .5, type: 'lp', f}); const n = make(2.6); for (let i = 0; i < n.length; i++) n[i] = (rnd() * 2 - 1) * Math.exp(-i / SR / .32) * Math.min(1, i / 9000); mix(d, filt(n, 'lp', 1100), 0, .12); return level(d, .9); });
  }},
  street: {at: 'c', make() {  // stone fronts 22 m apart throw everything back and forth, the boulevard runs on
    return [0, 1].map(ch => { const d = make(2.4); for (let k = 1; k < 20; k++) { const at = k * .064 + (k % 2 === ch ? 0 : .009) + rnd() * .006; hiss(d, {at, tau: .003 + k * .0012, attack: .0006, vol: 1.1 * Math.pow(.79, k), type: 'lp', f: 7500 / (1 + k * .32)}); }
      for (const [f, rt, v] of [[250, 1.9, .5], [900, 1.5, .5], [3200, .9, .3]]) { const n = make(2.4); for (let i = 0; i < n.length; i++) n[i] = (rnd() * 2 - 1) * Math.exp(-6.9 * i / SR / rt) * Math.min(1, i / 2400); mix(d, filt(n, 'bp', f, .5), 0, v * 1.6); } return level(d, .9); });
  }},
  // ---- the tornado, the sea, the fire
  tornado: {at: 'b', sr: LOW, make() {  // people say a freight train
    const T = 8, a = loopNoise(T, LOW, 'lp', 75, .8), b = loopNoise(T, LOW, 'bp', 190, .6), c = howl(T, LOW, (m => i => 290 + 75 * m(i))(slow(T, LOW, .5)), 8), e = howl(T, LOW, (m => i => 610 + 150 * m(i))(slow(T, LOW, .7)), 10), h = loopNoise(T, LOW, 'bp', 2200, .4), g = slow(T, LOW, 2), d = make(T, LOW);
    for (let i = 0; i < 90; i++) { const at = rnd() * T, v = Math.pow(rnd(), 2) * .9; i % 3 ? hiss(d, {at, tau: .02, vol: v, f: between(500, 2500), q: .8}) : clack(d, at, v, [between(250, 600), between(900, 1700), 3100], .03); }
    return squash(fill(T, LOW, (i, t) => { const w = 2 * Math.PI * t, k = 1 + .32 * Math.sin(w * 7.5) + .16 * Math.sin(w * 15.25 + 1), r = 1 + .25 * Math.sin(w * 1.25); return (a[i] * .8 + b[i] * .9) * k + c[i] * .45 * r + e[i] * .18 * (1 + .4 * g(i)) + h[i] * .3 * r + d[i]; }), .75);
  }},
  sea: {at: 'c', sr: LOW, make() {  // each wave rises, breaks and hisses back
    const T = 13, at = [0, 3.4, 6.3, 9.8].map(x => x + between(0, .7)), v = at.map(() => between(.7, 1.15)); return [0, 1].map(ch => { const d = make(T, LOW), a = loopNoise(T, LOW, 'lp', 190, .5); for (let i = 0; i < d.length; i++) d[i] = a[i] * .1;
      at.forEach((x, k) => { x += ch * .22; hiss(d, {at: x, tau: .7, attack: 1.5, vol: .8 * v[k], type: 'lp', f: 260, f1: 900, sweep: 1}); hiss(d, {at: x + 1.35, tau: .55, attack: .28, vol: .75 * v[k], f: 1300, q: .4}); hiss(d, {at: x + 1.6, tau: .95, attack: .8, vol: .24 * v[k], type: 'hp', f: 3600}); for (let i = 0; i < 40; i++) { const f = between(500, 1800); ring(d, f, .03 * v[k], .01, (x + 1.8 + rnd() * 2) % T, f * 1.5, .001, .01); } }); return level(d, .9); });
  }},
  roar: {at: 'c', sr: LOW, make() {  // a wall of water with a street inside it
    const T = 8, a = loopNoise(T, LOW, 'lp', 80, .7), b = loopNoise(T, LOW, 'bp', 210, .5), c = loopNoise(T, LOW, 'bp', 700, .4), h = loopNoise(T, LOW, 'hp', 2600, .5), m = slow(T, LOW, 1), g = slow(T, LOW, 6), d = make(T, LOW);
    for (let i = 0; i < 46; i++) { const at = rnd() * T, v = between(.3, 1.1); ring(d, between(80, 190), v, between(.03, .09), at, 50, .002); hiss(d, {at, tau: between(.02, .07), vol: v, type: 'lp', f: between(700, 2600)}); if (i % 3 === 0) clack(d, at, v * .5, [between(300, 700), 1500, 2900], .03); }
    return squash(fill(T, LOW, i => a[i] * .75 * (1 + .25 * m(i)) + b[i] * .85 * (1 + .25 * g(i)) + c[i] * .55 * (1 + .3 * g(i)) + h[i] * .26 * (1 + .3 * m(i)) + d[i] * .8), .75);
  }},
  fire: {at: 'c', make() {  // the draught, the hiss of sap, wood that bursts
    const T = 5, d = make(T), a = loopNoise(T, SR, 'lp', 150, .6), b = loopNoise(T, SR, 'bp', 520, .5), h = loopNoise(T, SR, 'hp', 3500, .5), m = slow(T, SR, 5), g = slow(T, SR, 2.2); for (let i = 0; i < d.length; i++) d[i] = a[i] * .16 * (1 + .45 * m(i)) + b[i] * .1 * (1 + .5 * m(i)) + h[i] * .022 * (1 + .4 * g(i));
    for (let c = 0; c < 34; c++) { let at = rnd() * T; for (let i = 0, n = between(3, 14) | 0; i < n; i++) { hiss(d, {at: at % T, tau: between(.0006, .0035), vol: Math.pow(rnd(), 2.5) * 1.7, f: between(1100, 6500), q: .8, attack: .0001}); at += Math.pow(rnd(), 2) * .16; } } for (let i = 0; i < 11; i++) { const at = rnd() * T; clack(d, at, between(.4, 1), [between(380, 700), between(1200, 2100)], .007); ring(d, 170, .4, .018, at, 100); } return level(d, .9);
  }},
  crowd: {at: 'c', sr: LOW, make() {  // a square full of people who are still alive
    const T = 6, d = make(T), vowels = [[730, 1120], [600, 1000], [430, 880], [680, 1500]]; for (let i = 0; i < 64; i++) { const f = rnd() < .5 ? between(130, 210) : between(230, 390), v = vowels[rnd() * 4 | 0], w = vowels[rnd() * 4 | 0], l = between(.7, 1.9), o = make(l); speak(o, 0, l, f * between(.85, 1), f * between(.85, 1.15), [v[0], w[0]], [v[1], w[1]], 0); for (let j = 0; j < o.length; j++) o[j] *= Math.min(1, j / SR / .15, (l - j / SR) / .4); mix(d, o, rnd() * T, between(.12, .4)); }
    const n = loopNoise(T, SR, 'bp', 1000, .5), m = slow(T, SR, .8); for (let i = 0; i < d.length; i++) d[i] += n[i] * .09 * (1 + .3 * m(i)); for (let i = 0; i < 620; i++) hiss(d, {at: rnd() * T, tau: between(.004, .009), vol: between(.05, .28), f: between(900, 2100), q: 1.1}); for (let i = 0; i < 5; i++) ring(d, between(1900, 2300), .13, .12, rnd() * T, between(2700, 3300), .05, .1); return level(half(d, false), .9);
  }},
  shell: {at: 'c', n: 2, sr: LOW, make() { const d = make(1.5, LOW), h = howl(1.5, LOW, i => 1500 + 1900 * i / LOW / 1.5, 14); ring(d, 105, 1.4, .06, 0, 48, .001); hiss(d, {tau: .04, vol: 1.2, type: 'lp', f: 2000, f1: 300}); for (let i = 0; i < h.length; i++) h[i] *= Math.min(1, i / LOW / .08) * Math.pow(1 - i / h.length, 1.2); mix(d, h, 0, .22); return finish(d, 1.4); }},
  burst: {at: 'c', n: 4, sr: LOW, make() {  // the shell opens, the stars crackle out
    const d = make(2.6, LOW); wave(d, .006, 1.6); hiss(d, {tau: .06, vol: 2.6, type: 'lp', f: 4200, f1: 260, sweep: .04}); ring(d, 100, 1.7, .1, 0, 40, .001); hiss(d, {at: .06, tau: .3, attack: .04, vol: .4, type: 'lp', f: 500}); if (rnd() < .75) for (let i = 0; i < 170; i++) hiss(d, {at: .3 + Math.pow(rnd(), 1.4) * 1.9, tau: .0022, vol: between(.08, .5), type: 'hp', f: between(2200, 5000), attack: .0002}); return finish(d, 1.9);
  }},
  leviathan: {at: 'c', sr: LOW, make() {  // twenty-six metres of steel standing on four storms
    const T = 8, a = loopNoise(T, LOW, 'lp', 330, .5), b = loopNoise(T, LOW, 'bp', 1100, .4), g = howl(T, LOW, (m => i => 205 + 55 * m(i))(slow(T, LOW, .4)), 28), q = slow(T, LOW, .5), m = slow(T, LOW, 3), k = [36, 37.5, 48.125, 49.25].map(f => [2 * Math.PI * f, rnd() * 6]);
    return squash(fill(T, LOW, (i, t) => { let x = 0; for (const [f, p] of k) for (let h = 1; h < 11; h++) x += Math.sin(f * h * t + p * h) / Math.pow(h, .75); return x * .2 + a[i] * .5 * (1 + .25 * m(i)) + b[i] * .17 + g[i] * .3 * Math.max(0, q(i)) + .09 * Math.sin(2 * Math.PI * 610 * t) + .08 * Math.sin(2 * Math.PI * 613.5 * t); }), .75);
  }},
  leviathanEnd: {at: 'c', sr: LOW, make() {  // engine by engine, the hull screams, then the street takes the weight
    const T = 10, d = make(T, LOW); for (const [at, v] of [[0, .8], [.75, .6], [1.5, .75], [2.3, .55], [2.9, .8], [3.9, .7], [4.6, .6], [5.9, 1.7]]) { hiss(d, {at, tau: .015, vol: 1.6 * v, type: 'hp', f: 1000, attack: .0004}); hiss(d, {at, tau: .17 + v * .12, vol: 2.4 * v, type: 'lp', f: 4600, f1: 140, sweep: .09}); ring(d, 84, 2.2 * v, .2 + v * .1, at, 28, .001, .11); }
    for (const [f, f1, v] of [[330, 120, .55], [505, 170, .4], [760, 240, .28]]) { const h = make(5.6, LOW); let p = 0; for (let i = 0; i < h.length; i++) { const x = i / h.length, t = i / LOW; p += (f + (f1 - f) * x * x + 14 * Math.sin(t * 9)) / LOW; h[i] = ((2 * (p % 1) - 1) + (rnd() - .5) * .5) * Math.min(1, t / 1.2, (5.6 - t) / .3) * (.7 + .3 * Math.sin(t * 40)); } mix(d, filt(h, 'bp', f * 2.2, 2.5, f1 * 2.2, 3), .6, v); }
    hiss(d, {at: 6, tau: .9, attack: .15, vol: 1.6, type: 'lp', f: 420, f1: 90, sweep: .9}); for (let i = 0; i < 40; i++) { const at = 6 + rnd() * rnd() * 2.6, v = between(.2, .8); hiss(d, {at, tau: between(.03, .1), vol: v, type: 'lp', f: between(400, 2200)}); clack(d, at, v * .4, [between(250, 600), between(900, 1800), 3000], .05); } bits(d, 110, 6.1, 9.6, .3, 400, 3800, 0, 1.4); return finish(d, 2.5);
  }},
  // ---- their music
  mField: {at: 'b', sr: 24000, make() {  // war drums and a low horn over the plain
    const d = make(10, 24000), r = [55, 55, 43.65, 41.2]; for (let s = 0; s < 64; s++) { const k = s % 16, v = [1, 0, 0, .5, 0, 0, .8, 0, .9, 0, .45, 0, .8, 0, .5, .6][k]; if (v) { ring(d, 118, v, .17, s * .15625, 52, .002, .05); hiss(d, {at: s * .15625, tau: .03, vol: v * .5, type: 'lp', f: 1500}); ring(d, 235, v * .25, .06, s * .15625, 170); } }
    r.forEach((f, b) => { for (const x of [.997, 1.003]) { hold(d, f * 2 * x, .16, b * 2.5, 1.8, .25, .7, 10, .95); hold(d, f * 3 * x, .1, b * 2.5 + .6, 1.6, .3, .8, 8, 1); } }); return level(d, .85); }},
  mCity: {at: 'c', sr: 24000, make() {  // strings that will not give up, a snare behind them
    const d = make(10, 24000), c = [[220, 329.6, 440, 523.3], [220, 349.2, 440, 523.3], [174.6, 261.6, 349.2, 440], [207.7, 329.6, 415.3, 493.9]]; for (let s = 0; s < 64; s++) { const q = c[s >> 4], f = q[[0, 2, 1, 2, 3, 2, 1, 2][s % 8]]; for (const x of [.997, 1.004]) hold(d, f * x, (s % 4 ? .1 : .17), s * .15625, .13, .014, .08, 9, .85); if (s % 8 === 4 || s % 16 > 13) hiss(d, {at: s * .15625, tau: .05, vol: s % 8 === 4 ? .5 : .25, f: 2100, q: .4}); }
    c.forEach((q, b) => { for (const f of [q[0] / 2, q[1] / 2, q[0]]) for (const x of [.997, 1.003]) hold(d, f * x, .1, b * 2.5, 2.45, .9, .4, 9, 1.05); }); return level(d, .85); }},
  // loops
  drone: {make() {  // four rotors that never agree, blade noise, motor whine
    const d = make(2), air = loopNoise(2, SR, 'bp', 900, .5), g = [];
    for (const f of [182, 189, 196.5, 204]) g.push([2 * Math.PI * f / SR, rnd() * 6]);
    for (let i = 0; i < d.length; i++) { let x = 0, b = 0; for (const [w, p] of g) { const a = w * i + p, s = Math.sin(a); b += s; x += s + .6 * Math.sin(2 * a + 1) + .45 * Math.sin(3 * a) + .3 * Math.sin(5 * a) + .16 * Math.sin(8 * a) + .1 * Math.sin(11 * a); } d[i] = x * .2 + air[i] * (.3 + .09 * b) + .07 * Math.sin(2 * Math.PI * 2310 * i / SR) + .05 * Math.sin(2 * Math.PI * 2385.5 * i / SR); }
    return level(d, .9);
  }},
  orb: {make() {  // plasma in flight
    const d = make(1), n = loopNoise(1, SR, 'bp', 2600, .8);
    for (let i = 0; i < d.length; i++) { const a = 2 * Math.PI * i / SR, m = .6 + .4 * Math.sin(a * 23); d[i] = Math.sin(a * 164 + 2.2 * Math.sin(a * 82)) + .6 * Math.sin(a * 331 + 1.5 * Math.sin(a * 41)) + .3 * Math.sin(a * 742) * m + n[i] * .3 * m * m; }
    return level(d, .9);
  }},
  room: {at: 'w', make() {  // the building: rumble, mains hum, ventilation. Stereo.
    return [0, 1].map(ch => {
      const T = 8, d = make(T), low = loopNoise(T, SR, 'lp', 90, .7), air = loopNoise(T, SR, 'bp', 420, .4);
      for (let i = 0; i < d.length; i++) { const a = 2 * Math.PI * i / SR; d[i] = low[i] * .5 + air[i] * .13 * (1 + .3 * Math.sin(a / T * 2 + ch)) + .16 * Math.sin(a * 100 + ch * .6) + .07 * Math.sin(a * 200) + .04 * Math.sin(a * 300 + ch) + .1 * Math.sin(a * 29.5) * (1 + .5 * Math.sin(a / T)); }
      return level(d, .9);
    });
  }},
  hall: {at: 'w', make() {  // impulse response: 20 x 19 x 7 m, concrete floor, steel roof. Highs die first.
    return [0, 1].map(ch => {
      const T = 2.2, d = make(T);
      for (const [f, rt, v] of [[160, 2.1, 1], [500, 1.8, .9], [1600, 1.35, .75], [4500, .75, .5], [9500, .4, .25]]) { const n = make(T); for (let i = 0; i < n.length; i++) n[i] = (rnd() * 2 - 1) * Math.exp(-6.9 * i / SR / rt) * Math.min(1, i / (.03 * SR)); mix(d, filt(n, 'bp', f, .6), 0, v); }
      const ear = ch ? .09 : -.09;  // first echoes: mirror images of a shooter at the end of the hall
      for (let nx = -2; nx <= 2; nx++) for (let nz = -1; nz <= 1; nz++) for (let ny = -1; ny <= 1; ny++) {
        const k = Math.abs(nx) + Math.abs(ny) + Math.abs(nz); if (!k) continue;
        const r = Math.hypot(nx * 20 + ear, ny ? (ny > 0 ? 10.8 : 3.2) : 0, nz > 0 ? 7 : nz * 31), at = r / 343, a = 3.4 / r * Math.pow(.78, k) * (nx * ear > 0 ? 1 : .75);
        if (at < T - .02) hiss(d, {at, tau: .0009, attack: .0001, vol: a * 4, type: 'lp', f: 7000 / k});
      }
      for (const [f, v] of [[312, .02], [547, .014], [891, .01]]) ring(d, f * (1 + ch * .004), v, .35, .02);  // the steel roof sings a little
      return level(d, .9);
    });
  }},
  // music: 96 BPM, four bars (10 s), low A minor. Rendered at 24 kHz.
  m0: {sr: 24000, make() { const d = make(10, 24000); [[55, 82.4, 110, 164.8], [55, 82.4, 110, 174.6], [43.65, 87.3, 130.8, 174.6], [41.2, 82.4, 123.5, 174.6]].forEach((c, b) => { for (const f of c) for (const x of [.997, 1.004]) hold(d, f * x, .1, b * 2.5, 3.6, 1.1, 1.1, 7, 1.4); }); return level(d, .8); }},
  m1: {sr: 24000, make() { const d = make(10, 24000), root = [55, 55, 43.65, 41.2]; for (let s = 0; s < 32; s++) { const f = root[s >> 3] * ([0, 0, 1, 0, 0, 1, 0, 0][s % 8] ? 2 : 1); hold(d, f, s % 4 ? .35 : .55, s * .3125, .26, .006, .22, 9, 1); } return level(d, .8); }},
  m2: {sr: 24000, make() { const d = make(10, 24000); for (let s = 0; s < 64; s++) { const at = s * .15625, k = s % 16; if (k === 0 || k === 6 || k === 8 || s === 62) { ring(d, 135, k ? .7 : 1, .13, at, 48, .001, .05); hiss(d, {at, tau: .02, vol: .4, type: 'lp', f: 1200}); } if (k % 2 === 0) clack(d, at, k % 4 ? .05 : .09, [3100, 5200], .006); } return level(d, .85); }},
  m3: {sr: 24000, make() { const d = make(10, 24000), n = [[220, 261.6, 329.6], [220, 261.6, 349.2], [174.6, 220, 261.6], [164.8, 207.7, 246.9]]; for (let s = 0; s < 64; s++) hold(d, n[s >> 4][[0, 1, 2, 1][s % 4]], s % 4 ? .16 : .26, s * .15625, .14, .012, .1, 10, .9); for (const at of [.625, 1.875, 3.125, 4.375, 5.625, 6.875, 8.125, 9.375]) { hiss(d, {at, tau: .06, vol: .8, f: 1500, q: .5}); clack(d, at, .5, [410, 930, 1720], .05); } return level(d, .85); }},
  mDread: {sr: 24000, make() {  // nature is the enemy: a cluster that never resolves over a slow heart
    const d = make(10, 24000); for (const f of [55, 58.27, 82.4]) for (const x of [.995, 1.004]) hold(d, f * x, .16, 0, 10, 3, 3, 8, 1.1); for (const [f, at] of [[622.3, .5], [659.3, 3], [698.5, 5.5], [659.3, 7.4]]) hold(d, f, .05, at, 2.5, 1.2, 1.2, 5, 1.3);
    for (let b = 0; b < 8; b++) for (const [o, v] of [[0, 1], [.3125, .6]]) { ring(d, 82, v, .12, b * 1.25 + o, 42, .003); hiss(d, {at: b * 1.25 + o, tau: .03, vol: v * .3, type: 'lp', f: 500}); } return level(d, .85); }},
  mBoss: {sr: 24000, make() {  // low brass and an anvil
    const d = make(10, 24000), r = [55, 55, 65.4, 55, 58.27, 55, 49, 55]; for (let s = 0; s < 32; s++) { const f = r[s % 8] * [1, 1, .794, .749][s >> 3]; for (const x of [.996, 1.005]) hold(d, f, .3 * x, s * .3125, s % 8 === 7 ? .3 : .2, .012, .12, 16, .85); }
    for (let b = 0; b < 16; b++) { ring(d, 105, .9, .14, b * .625, 46, .002); if (b % 2) { modes(d, 540, [[1, .22, .12], [2.31, .2, .1], [4.2, .14, .06]], b * .625); hiss(d, {at: b * .625, tau: .05, vol: .5, f: 1700, q: .5}); } } return squash(d, .55); }},
  m4: {sr: 24000, make() { const d = make(10, 24000); for (let b = 0; b < 4; b++) for (const f of [440, 466.2, [659.3, 698.5, 698.5, 830.6][b]]) for (const x of [.996, 1, 1.005]) hold(d, f * x, .1, b * 2.5, 2.5, 1.9, .25, 7, 1); for (let b = 0; b < 4; b++) hold(d, [110, 116.5, 87.3, 82.4][b], .55, b * 2.5, 1.5, .05, 1.1, 12, .8); return level(d, .85); }},
};

export function render(name, i = 0) {  // -> {sr, ch: [Float32Array]}
  rs = [...name].reduce((h, c) => Math.imul(h, 31) + c.charCodeAt(0) | 0, 7 + i * 977);
  const r = RECIPES[name], d = r.make();
  return {sr: r.sr || SR, ch: Array.isArray(d) ? d : [d]};
}
const listOf = f => Object.keys(RECIPES).filter(f).flatMap(name => Array.from({length: RECIPES[name].n || 1}, (_, i) => [name, i]));
export const LIST = listOf(n => !RECIPES[n].at);  // the order of loading: first what is heard everywhere
export const placeList = place => listOf(n => RECIPES[n].at?.includes(place[0]));

if (typeof document === 'undefined' && typeof self !== 'undefined' && self.name === 'steelhold-audio')
  self.onmessage = e => { const [name, i] = e.data, r = render(name, i); self.postMessage({name, i, ...r}, r.ch.map(d => d.buffer)); };

// ---------------------------------------------------------------- how each sound is played
// gap: at least this many ms between two starts, max: this many at once (both counted per group, which is the name unless grp says otherwise)
// v: volume, wet: how much of the hall, ref: metres at full volume, p: priority when voices run out, flat: cheap panner
const MIX = {
  shot: {v: 1, wet: .75, ref: 2.5, p: 9}, dry: {v: .7, wet: .06, p: 6}, magOut: {v: .65, wet: .1, p: 6}, magIn: {v: .55, wet: .12, p: 6}, slide: {v: .6, wet: .2, p: 6}, pouch: {v: .25, wet: .04, p: 4},
  casing: {v: .4, wet: .12, ref: 1, p: 1, flat: 1}, magDrop: {v: .4, wet: .2, ref: 1, p: 2, flat: 1},
  metal: {v: 1, wet: .4, ref: 2.5, p: 5}, concrete: {v: .85, wet: .35, ref: 2.5, p: 4}, ding: {v: .7, wet: .5, ref: 3, p: 6},
  zap: {v: .6, wet: .35, ref: 2.5, p: 6}, charge: {v: .75, wet: .2, ref: 2, p: 7}, whoosh: {v: .8, wet: .1, ref: 1, p: 6}, boltHit: {v: .6, wet: .3, ref: 1.5, p: 5}, boltPop: {v: .6, wet: .35, ref: 2.5, p: 5},
  explode: {v: 1, wet: .8, ref: 3, p: 8}, step: {v: .75, wet: .35, ref: 2.2, p: 4}, servo: {v: .5, wet: .12, ref: 1.8, p: 3}, beep: {v: .3, wet: .1, ref: 1.6, p: 7}, skitter: {v: .3, wet: .15, ref: 1.6, p: 2, flat: 1},
  hurt: {v: .7, wet: .25, p: 9}, heart: {v: .45, wet: 0, p: 7}, click: {v: .35, wet: .05, p: 5}, count: {v: .3, wet: .2, p: 8}, go: {v: .3, wet: .3, p: 8}, horn: {v: .3, wet: .5, p: 7}, win: {v: .35, wet: .3, p: 9}, lose: {v: .35, wet: .3, p: 9},
  smg: {v: .85, wet: .6, ref: 2.5, p: 9, max: 6}, rifle: {v: 1, wet: .85, ref: 2.5, p: 9, max: 6}, shotgun: {v: 1.15, wet: .95, ref: 2.5, p: 9}, launcher: {v: .95, wet: .6, ref: 2.5, p: 9},
  ally: {v: .8, wet: .5, ref: 2.5, p: 5}, enemy: {v: .9, wet: .5, ref: 2.5, p: 6}, turret: {v: .95, wet: .5, ref: 2.5, p: 5},
  pump: {v: .7, wet: .2, p: 7}, shellIn: {v: .5, wet: .1, p: 6}, boltRack: {v: .65, wet: .15, p: 6}, pinPull: {v: .5, wet: .1, p: 7}, bounce: {v: .55, wet: .25, ref: 1.5, p: 6, max: 3, gap: 50},
  ...Object.fromEntries(Object.entries({iBrick: .85, iSheet: .65, iWood: .8, iCard: .75, iPaper: .4, iFabric: .6, iRubber: .7, iPlastic: .7, iGlass: .65, iDirt: .7}).map(([k, v]) => [k, {v, wet: k === 'iSheet' ? .4 : .28, ref: 2.2, p: 4, grp: 'impact', max: 7, gap: 12}])),
  ...Object.fromEntries(Object.entries({tStone: .7, tMetal: .65, tWood: .7, tCard: .65, tPlastic: .5, tGlass: .65, tSoft: .6}).map(([k, v]) => [k, {v, wet: .22, ref: 1.4, p: 2, flat: 1, grp: 'thud', max: 6, gap: 18}])),
  glass: {v: .95, wet: .45, ref: 2.5, p: 7, max: 3, gap: 60}, screen: {v: .85, wet: .35, ref: 2.2, p: 7, max: 3, gap: 60}, lampPop: {v: .8, wet: .5, ref: 2.5, p: 6, max: 3, gap: 60}, boom: {v: 1.3, wet: 1, ref: 4.5, p: 9, max: 3, gap: 60}, bell: {v: .5, wet: .5, ref: 3, p: 5, max: 2, gap: 90},
  pickup: {v: .45, wet: .08, p: 5}, holster: {v: .45, wet: .06, p: 5}, noScrap: {v: .35, wet: .05, p: 8, max: 1, gap: 200}, order: {v: .35, wet: .08, p: 8, max: 1, gap: 200}, build: {v: .55, wet: .35, ref: 2.5, p: 7, max: 2, gap: 200},
  ...Object.fromEntries(Object.entries({vSoldier: .55, vDrone: .4, vMedic: .4, vTurret: .38, vHeavy: .65}).map(([k, v]) => [k, {v, wet: .3, ref: 2.2, p: 5, grp: 'voice', max: 2, gap: 350}])),
  bossStep: {v: 1.1, wet: .6, ref: 4, p: 7, max: 2, gap: 150}, bossRoar: {v: 1.1, wet: .7, ref: 5, p: 8, max: 1, gap: 1500},
  railgun: {v: 1.05, wet: .8, ref: 3, p: 9}, rocket: {v: 1, wet: .6, ref: 3, p: 9}, miniEnd: {v: .8, wet: .7, ref: 3, p: 7, max: 2, gap: 80}, lock: {v: .22, wet: 0, p: 8, max: 1, gap: 60}, locked: {v: .22, wet: 0, p: 8, max: 1, gap: 380}, radio: {v: .3, wet: .04, ref: 1.5, p: 6, max: 1, gap: 900},
  tankGun: {v: 1.3, wet: .9, ref: 8, p: 9, max: 3, gap: 40}, jetGun: {v: 1.1, wet: .6, ref: 12, p: 8, max: 2, gap: 200}, thunderNear: {v: 1.25, wet: .25, p: 8, max: 2, gap: 150}, thunderFar: {v: .85, wet: .2, p: 7, max: 3, gap: 250}, raid: {v: .55, wet: .5, ref: 22, p: 8, max: 1, gap: 4000},
  shell: {v: .5, wet: .3, ref: 8, p: 5, max: 3, gap: 80}, burst: {v: 1.2, wet: .5, ref: 24, p: 6, max: 5, gap: 40}, leviathanEnd: {v: 1.4, wet: .6, ref: 26, p: 9.5, max: 1, gap: 4000},
  groan: {v: .6, wet: .7, ref: 3, p: 5, max: 2, gap: 400}, collapse: {v: 1.15, wet: .7, ref: 7, p: 8, max: 3, gap: 120}, powerDown: {v: .75, wet: .5, p: 9, max: 1, gap: 500}, powerUp: {v: .6, wet: .5, p: 9, max: 1, gap: 500},
  drip: {v: .16, wet: .7, ref: 1, p: 0, flat: 1}, creak: {v: .14, wet: .8, ref: 3, p: 0, flat: 1}, clank: {v: .12, wet: .9, ref: 3, p: 0, flat: 1},
};
const MAX_VOICES = 28, MAX_FADING = 4, MAX_HRTF = 8, MAX_ORBS = 4, MAX_ROTORS = 5, MAX_GAS = 3;  // 28 is everything: one-shots, loops and voices fading out
const IMPACT = {concrete: ['concrete'], asphalt: ['concrete', .82], brick: ['iBrick'], plaster: ['iBrick', 1.25], metal: ['iSheet'], paint: ['iSheet', .84], wood: ['iWood'], cardboard: ['iCard'], paper: ['iPaper'], fabric: ['iFabric'], rubber: ['iRubber'], plastic: ['iPlastic'], glass: ['iGlass'], dirt: ['iDirt']};
const THUD = {concrete: ['tStone'], asphalt: ['tStone', .85], brick: ['tStone', 1.1], plaster: ['tStone', 1.2], metal: ['tMetal'], paint: ['tMetal', .85], wood: ['tWood'], cardboard: ['tCard'], paper: ['tCard', 1.7], fabric: ['tSoft'], rubber: ['tSoft', 1.35], plastic: ['tPlastic'], glass: ['tGlass'], dirt: ['tSoft', .85]};
const VOICE = {soldier: ['vSoldier'], ally: ['vSoldier', 1.15], enemy: ['vSoldier', .92], drone: ['vDrone'], crawler: ['vDrone', 1.45], medic: ['vMedic'], turret: ['vTurret'], walker: ['vHeavy'], heavy: ['vHeavy'], boss: ['vHeavy', .72], warden: ['vHeavy', .72]};
const SHOTS = {magnum: 'shotgun', flamer: 'whoosh', tesla: 'zap', pistol: 'shot', smg: 'smg', shotgun: 'shotgun', rifle: 'rifle', launcher: 'launcher', ally: 'ally', enemy: 'enemy', turret: 'turret', railgun: 'railgun', rocket: 'rocket', tank: 'tankGun', tankGun: 'tankGun', jet: 'jetGun', jetGun: 'jetGun'};
const pick = (table, key, other) => Object.hasOwn(table, key) ? table[key] : table[other];
// air: metres until the highs start to go. reach: outdoors sound is meant to carry. beds: loops that are always there. verb: how loud the echo is
const PLACES = {
  warehouse: {ir: 'hall', verb: 1, air: 7, reach: 1, beds: {room: 1}},
  border: {ir: 'field', verb: .5, air: 30, reach: 1.8, beds: {wind: .2, war: .6}},
  city: {ir: 'street', verb: .65, air: 26, reach: 1.6, beds: {wind: .08, sea: .3, war: .5}},
};
const MOODS = {calm: {war: .3}, night: {wind: .1, war: .7}, storm: {wind: .5, war: .4}, siege: {war: 1}};  // ambience(place, mood) lays this over the beds
// [volume at level 1, curve, playback rate at 0, at 1]
const BEDS = {room: [.075, 1, 1, 1], wind: [.55, 1.3, .82, 1.15], rain: [.5, 1.1, .94, 1.04], sea: [.5, 1, .95, 1.05], war: [.16, 1, 1, 1], crowd: [.4, 1, 1, 1]};
// loops that belong to a thing. layers: [buffer, volume, what drives it: k = set(0..1), v = its speed, near/away = coming or going]. max: so many heard at once, the nearest ones
const RUNS = {
  quake: {layers: [['quakeLow', .95, k => Math.pow(k, 1.1)], ['quakeRattle', .8, k => Math.pow(k, 1.3)]], max: 1, dread: 1},
  missile: {layers: [['missile', .8]], max: 4, ref: 6, hrtf: 1, clear: 2, life: 20, doppler: 1.4},
  jet: {layers: [['jetWhine', .5, (k, r) => r.v < -5 ? 1 : r.v > 25 ? .18 : .6], ['jetRoar', 1, (k, r) => r.v < -5 ? .3 : r.v > 25 ? 1 : .7]], max: 3, ref: 36, wet: .4, clear: 3, life: 40, fade: .5, rise: .4},
  tank: {layers: [['tankEngine', .75, k => .55 + .45 * Math.min(1, k), (k, r) => .8 + .22 * Math.min(1.5, k) + Math.min(.25, r.speed * .04)], ['tracks', .7, (k, r) => Math.min(1, r.speed / 3.5), (k, r) => .7 + Math.min(.55, r.speed * .09)]], max: 3, ref: 5, wet: .15, clear: 1.5, fade: .4},
  dropship: {layers: [['dropship', .95, k => .5 + .5 * k, k => .8 + .2 * k]], max: 3, ref: 9, wet: .25, clear: 1.6, fade: .5, rise: .6},
  leviathan: {layers: [['leviathan', 1, k => .4 + .6 * k, k => .75 + .25 * k]], max: 1, ref: 30, wet: .3, clear: 2, fade: 1.2, rise: 1.5, boss: 1},
  spin: {layers: [['spin', .32, k => Math.min(1, k * 1.5), k => .3 + .7 * k]], max: 2, ref: 2, hrtf: 1, fade: .06},
  mini: {layers: [['mini', .85]], max: 3, ref: 3.5, wet: .5, clear: 2, fade: .012, rise: .004},
  tornado: {layers: [['tornado', 1, k => .35 + .65 * k, k => .85 + .15 * k]], max: 1, ref: 26, wet: .2, clear: 2, fade: 1.2, rise: 1.5, dread: 1, doppler: 0},
  roar: {layers: [['roar', 1, k => .3 + .7 * k, k => .85 + .15 * k]], max: 1, ref: 34, wet: .25, clear: 2, fade: 1.2, rise: 1.5, dread: 1, doppler: 0},
  fire: {layers: [['fire', 1.3]], max: 4, ref: 6, clear: 1.5, fade: .5, rise: .8, dread: 1},
  alarm: {layers: [['alarm', .3]], max: 1, life: 10.2, at: [0, 5, -15], ref: 7, wet: .5},
};
const real = p => p && Number.isFinite(p.x + p.y + p.z);
const NO_LOOP = {move() {}, set() {}, stop() {}, end() {}};
const on = (from, v) => l => l >= from ? v : 0;
const STEMS = {  // (level, mood) -> how loud each music loop plays
  m0: on(.5, .5), m1: (l, m) => l >= 1 && m !== 'boss' ? .42 : 0, m2: (l, m) => l >= 2 ? m === 'dread' ? .35 : .6 : 0, m3: (l, m) => l >= 3 && !m ? .3 : 0, m4: (l, m) => l >= (m === 'dread' ? 9 : 4) ? .3 : 0,
  mField: (l, m) => l >= 1.5 && !m ? .4 : l >= 3 ? .25 : 0, mCity: (l, m) => l >= 1.5 && !m ? .38 : 0,
  mDread: (l, m) => l >= .5 && m === 'dread' ? .5 : 0, mBoss: (l, m) => l >= 1 && m === 'boss' ? .5 : 0,
};

export class Sound {
  constructor() {
    this.ctx = null; this.level = 0; this.drones = []; this.orbs = []; this.gas = []; this.runs = []; this.beds = {}; this.levels = {}; this.voices = []; this.fading = 0; this.groups = {}; this.ducked = 0; this.bufs = {}; this.ear = {x: 0, y: 1.6, z: 0}; this.gunAt = null; this.frame = 0; this.heat = 0; this.stems = {};
    this.todo = [...LIST]; this.busy = 0; this.place_ = 'warehouse'; this.P = PLACES.warehouse; this.mood = {}; this.todo.push(...placeList('warehouse'));
    try {
      const w = this.worker = new Worker(new URL('./audio.js', import.meta.url), {type: 'module', name: 'steelhold-audio'});
      w.onmessage = e => { this.busy--; this.add(e.data); this.next(); };
      w.onerror = () => { if (!this.worker) return; w.terminate(); this.worker = null; this.busy = 0; this.lost(); this.next(); };
    } catch { this.worker = null; }
    this.next();
  }
  // sounds are asked for a few at a time, so a change of place can change the plan. No worker: one at a time, on this thread
  next() {
    if (this.dead) return;
    if (this.worker) while (this.busy < 3 && this.todo.length) { this.busy++; this.worker.postMessage(this.todo.shift()); }
    else if (this.todo.length && !this.busy) { this.busy = 1; setTimeout(() => { this.busy = 0; const j = this.todo.shift(); if (j && !this.dead) this.add({name: j[0], i: j[1], ...render(...j)}); this.next(); }); }
  }
  lost() { this.todo = [...LIST, ...placeList(this.place_)].filter(([n, i]) => !this.bufs[n]?.[i]); }
  get loaded() { return !this.busy && !this.todo.length; }

  // what the place sounds like when nobody shoots. Frees the last place's sounds, then makes this one's. Same place again: only the mood changes
  ambience(place, mood) {
    if (!Object.hasOwn(PLACES, place) || this.dead) return;
    this.mood = Object.hasOwn(MOODS, mood ?? '') ? MOODS[mood] : {};
    if (place !== this.place_) {
      this.quiet(); this.place_ = place; this.P = PLACES[place];
      for (const n in this.bufs) if (RECIPES[n].at && !RECIPES[n].at.includes(place[0])) { this.stems[n]?.s.stop(); delete this.stems[n]; delete this.bufs[n]; }
      this.lost(); this.next();
      if (this.ctx) { this.verb.buffer = this.bufs[this.P.ir]?.[0] || null; this.verbOut.gain.value = this.P.verb; }
    }
    this.tick(true);
  }
  quiet() {  // everything that goes on by itself ends: the place is left
    for (const r of [...this.runs]) r.stop(); for (const g of [...this.gas]) g.stop(); for (const o of [...this.orbs]) this.endOrb(o.pos); for (const o of [...this.drones]) o.set(null, 0);
    for (const v of [...this.voices]) if (v.s.buffer.duration > 1.5 || RECIPES[v.name].at) this.drop(v);
    this.levels = {}; this.bossOn = false; this.wantRaid = null; for (const n in this.beds) this.endBed(n);
  }
  dispose() {
    if (this.dead) return;
    if (this.ctx) this.quiet(); this.dead = true; this.worker?.terminate(); this.worker = null; clearInterval(this.watch); clearTimeout(this.farT);
    this.ctx?.close().catch(() => {}); this.ctx = null; this.bufs = {}; this.stems = {}; this.todo = []; this.voices = []; this.runs = []; this.gas = []; this.orbs = []; this.drones = [];
  }

  add(r) {  // made into a buffer at once, one per message, so start() has nothing left to copy
    if (this.dead || RECIPES[r.name].at && !RECIPES[r.name].at.includes(this.place_[0])) return;  // came too late: we have left
    const b = new AudioBuffer({numberOfChannels: r.ch.length, length: r.ch[0].length, sampleRate: r.sr});
    r.ch.forEach((d, i) => b.copyToChannel(d, i));
    (this.bufs[r.name] ||= [])[r.i] = b;
    if (this.ctx) this.ready(r.name);
  }
  ready(name) {
    if (!this.bufs[name]) return;
    if (name === this.P.ir && !this.verb.buffer) this.verb.buffer = this.bufs[name][0];
    if (STEMS[name]) this.stem(name);
    if (name === 'raid' && this.wantRaid) { this.play('raid', this.wantRaid); this.wantRaid = null; }
  }

  start() {
    if (this.dead) return;
    if (this.ctx) { this.wake(); return; }
    const c = this.ctx = new (window.AudioContext || window.webkitAudioContext)({latencyHint: 'interactive', sampleRate: SR});
    // master: a fast compressor, then a curve that cannot pass .97, so nothing ever clips
    const comp = c.createDynamicsCompressor(), clip = c.createWaveShaper(), curve = new Float32Array(4097);
    comp.threshold.value = -9; comp.knee.value = 6; comp.ratio.value = 12; comp.attack.value = .002; comp.release.value = .16;
    for (let i = 0; i < curve.length; i++) { const x = (i / 2048 - 1) * 2, a = Math.abs(x); curve[i] = Math.sign(x) * (a < .7 ? a : .7 + .27 * Math.tanh((a - .7) / .27)); }
    clip.curve = curve;
    this.master = this.gain(.8); this.master.connect(comp); comp.connect(this.gain(.4, clip)); clip.connect(c.destination);  // .4: .5 for the curve's range, .8 for the compressor's own make-up
    this.sfx = this.gain(1, this.master); this.musicBus = this.gain(.3, this.master);
    this.verb = c.createConvolver(); this.verbOut = this.gain(this.P.verb, this.master); this.verb.connect(this.verbOut);
    // shots, blasts and hits that are not the player's own: they step back for a moment when the player fires
    this.rest = this.gain(1, this.sfx); this.restVerb = this.gain(1, this.verb);
    this.wake();
    this.t0 = c.currentTime + .1;
    for (const name in this.bufs) this.ready(name);
    // the game calls listener() on every frame: no frames (headset off, tab hidden) means paused, so the sound stops too
    this.watch = setInterval(() => { if (c.state === 'running' && this.frame && performance.now() - this.frame > 1000) { this.asleep = true; c.suspend(); } }, 500);
    this.far();
  }
  wake() { this.asleep = false; if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); }

  gain(v, to) { const g = this.ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; }
  place(p, pos) { if (!real(pos)) return; if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; } else p.setPosition(pos.x, pos.y, pos.z); }
  panner(pos, ref, flat, to = this.sfx) {
    const p = this.ctx.createPanner();
    p.panningModel = flat ? 'equalpower' : 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = ref; p.rolloffFactor = 1.1; p.maxDistance = 1000;
    this.place(p, pos); p.connect(to);
    return p;
  }
  loop(name, to) { const s = this.ctx.createBufferSource(); s.buffer = this.bufs[name][0]; s.loop = true; s.connect(to); s.start(); return s; }
  dist(p) { return Math.hypot(p.x - this.ear.x, p.y - this.ear.y, p.z - this.ear.z); }

  loops() { return this.orbs.length + this.gas.length + this.drones.length; }
  // one sound at a point in the room (HRTF), or in the head (null). rest: not the player's doing, may be ducked. bright: lowpass in Hz
  play(name, pos, vol = 1, rate = 1, {rest = false, grp, p = 0, bright = 20000, max, gap, delay = 0} = {}) {
    const c = this.ctx, all = this.bufs[name], m = MIX[name], now = performance.now();
    if (!c || !all || pos && !real(pos) || !(vol > 0) || !(rate > 0) || c.state !== 'running' && (this.asleep || c.currentTime > 0)) return;  // paused: nothing piles up
    grp ||= m.grp || name; max ||= m.max || 4; gap ??= m.gap ?? 15;
    const d = pos ? this.dist(pos) : 0, open = this.P.reach > 1, ref = (m.ref || 1.6) * (open && m.ref ? this.P.reach : 1), heard = Math.min(4, vol) * m.v / (1 + 1.1 * Math.max(0, d - ref) / ref);
    if (heard < .008) return;
    const last = this.groups[grp] ||= {t: -1e9, heard: 0};
    if (now - last.t < gap && heard < last.heard * 1.5) return;  // a flood: only something clearly louder gets through
    if (open && d > 15) delay += d / 343;  // outdoors the flash comes first
    const v = {name, p: (p || m.p) + Math.min(1, heard) - Math.min(2, d * (open ? .03 : .1)), heard, grp, t: c.currentTime, hrtf: false};
    // too many of its kind, or of everything: the least important goes, and one that is nearly over counts less
    const worst = list => list.reduce((a, b) => b.p * b.left < a.p * a.left ? b : a);
    for (const o of this.voices) o.left = Math.max(.3, 1 - (v.t - o.t) / o.dur);
    const same = this.voices.filter(o => o.grp === grp);
    let out = null;
    if (same.length >= max) out = worst(same);
    else if (this.voices.length + this.loops() + this.fading >= MAX_VOICES) { if (!this.voices.length) return; out = worst(this.voices); }
    if (out && out.p * out.left > v.p) return;
    if (out) this.drop(out, this.voices.length + this.loops() + this.fading >= MAX_VOICES || this.fading >= MAX_FADING);
    last.t = now; last.heard = heard;

    let k = Math.random() * all.length | 0; if (k === last.k && all.length > 1) k = (k + 1) % all.length;  // never the same one twice in a row
    if (!all[k] && !(all[k = 0])) return;
    last.k = k;
    const s = c.createBufferSource(), g = this.gain(m.v * Math.min(4, vol) * (all.length > 1 ? .9 + Math.random() * .2 : 1)), nodes = [s, g];
    s.buffer = all[k]; s.playbackRate.value = Math.max(.25, Math.min(4, rate)) * (all.length > 1 ? .96 + Math.random() * .08 : 1);
    v.dur = delay + s.buffer.duration / s.playbackRate.value;
    let from = s;
    if (d > 4) bright = Math.min(bright, 20000 / (1 + Math.pow((d - 4) / this.P.air, 1.4)));  // far away is dull
    if (bright < 16000) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = .5; f.frequency.value = Math.max(200, bright); s.connect(f); nodes.push(f); from = f; }
    from.connect(g);
    const to = rest ? this.rest : this.sfx;
    if (pos) { const flat = m.flat || v.p < 8 && this.voices.filter(o => o.hrtf).length >= MAX_HRTF, n = this.panner(pos, ref, flat, to); v.hrtf = !flat; g.connect(n); nodes.push(n); } else g.connect(to);
    if (m.wet) { const w = this.gain(m.wet / (1 + d * .07), rest ? this.restVerb : this.verb); g.connect(w); nodes.push(w); }  // the hall fades much slower than the direct sound
    v.s = s; v.g = g;
    s.onended = () => { for (const n of nodes) n.disconnect(); if (v.fades) this.fading--; const i = this.voices.indexOf(v); if (i >= 0) this.voices.splice(i, 1); };
    this.voices.push(v); s.start(delay ? c.currentTime + delay : 0);
  }
  drop(v, now) {
    const t = this.ctx.currentTime; this.voices.splice(this.voices.indexOf(v), 1);
    if (now) { v.s.stop(); return; }
    v.fades = true; this.fading++; v.g.gain.setTargetAtTime(0, t, .004); v.s.stop(t + .03);
  }
  duck(to, hold) {  // music and everybody else's shots step back, then return
    const t = this.ctx?.currentTime;
    if (!t || t < this.ducked && to >= this.duckTo) return;  // already down
    this.ducked = t + Math.min(.05, hold); this.duckTo = to;
    for (const [g, v, k] of [[this.rest, 1, to], [this.restVerb, 1, to], [this.musicBus, .3, .5 + .5 * to]]) { const a = g.gain; a.cancelAndHoldAtTime ? a.cancelAndHoldAtTime(t) : a.cancelScheduledValues(t); a.setTargetAtTime(v * k, t, .006); a.setTargetAtTime(v, t + hold, .16); }
  }

  listener(m) {  // m: the head's world matrix, every frame
    const now = performance.now(), dt = (now - this.frame) / 1000; this.frame = now;
    if (!this.ctx) return;
    if (this.asleep) this.wake();
    const L = this.ctx.listener, e = m.elements;
    if (!Number.isFinite(e.reduce((a, b) => a + b, 0))) return;
    this.ear.x = e[12]; this.ear.y = e[13]; this.ear.z = e[14];
    // plain values, not ramps: a ramp on the listener makes Chrome compute every panner sample by sample
    if (L.positionX) { L.positionX.value = e[12]; L.positionY.value = e[13]; L.positionZ.value = e[14]; L.forwardX.value = -e[8]; L.forwardY.value = -e[9]; L.forwardZ.value = -e[10]; L.upX.value = e[4]; L.upY.value = e[5]; L.upZ.value = e[6]; }
    else { L.setPosition(e[12], e[13], e[14]); L.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6]); }
    this.flyOrbs(dt); this.tick();
  }

  // ---------------------------------------------------------------- things that go on: beds (no place, only a level) and runs (they belong to a thing)
  tick(now) {
    const c = this.ctx, t = c?.currentTime; if (!c || !now && t - (this.ticked || 0) < .045) return;
    const dt = Math.max(.001, t - (this.ticked || 0)); this.ticked = t;
    for (const n in BEDS) {
      const want = Math.max(this.mood[n] ?? this.P.beds[n] ?? 0, this.levels[n] || 0), b = this.beds[n];
      if (!want) { if (b) this.endBed(n); continue; }
      if (b ? b.want === want : !this.bufs[n]?.[0]) continue;
      const [v, curve, r0, r1] = BEDS[n], o = b || (this.beds[n] = {g: this.gain(0, this.sfx)}); if (!b) o.s = this.loop(n, o.g);
      o.want = want; o.g.gain.setTargetAtTime(v * Math.pow(want, curve), t, .4); o.s.playbackRate.setTargetAtTime(r0 + (r1 - r0) * want, t, .6);
    }
    for (const r of [...this.runs]) r.step(t, dt);
    this.heat *= Math.exp(-dt / 5);
    if (t - (this.scored || 0) > .5) { this.scored = t; this.score(); }
  }
  endBed(n) { const b = this.beds[n], t = this.ctx.currentTime; delete this.beds[n]; b.g.gain.setTargetAtTime(0, t, .3); b.s.stop(t + 1.8); b.s.onended = () => b.g.disconnect(); }
  bed(name, v = 1) { this.levels[name] = Number.isFinite(+v) ? Math.max(0, Math.min(1, +v)) : 0; const o = {set: x => { this.levels[name] = Math.max(0, Math.min(1, +x || 0)); }, stop: () => { this.levels[name] = 0; }}; o.move = x => { if (typeof x === 'number') o.set(x); }; o.end = o.stop; return o; }
  // live: pos is the thing's own vector, read on every step; when it stands still the thing is gone. Otherwise pos is copied and move(p) brings news.
  // It is safe to call before the place's sounds are ready: the loop begins when they are.
  run(kind, pos, {live = false, k = 1, vol = 1, life} = {}) {
    if (typeof pos === 'number') { k = Math.max(0, Math.min(1.5, pos || 0)); pos = null; }  // fire(1): everywhere, only a level
    const m = RUNS[kind]; if (this.dead || pos && !real(pos)) return NO_LOOP;
    if (this.runs.length > 40) return NO_LOOP;  // somebody forgets to stop them
    if (!pos && m.at) pos = {x: m.at[0], y: m.at[1], z: m.at[2]};
    const r = {kind, m, k, p: pos && {x: pos.x, y: pos.y, z: pos.z}, src: live ? pos : null, on: null, d: pos ? this.dist(pos) : 0, v: 0, speed: 0, still: 0, age: 0, last: null, vol};
    life ??= m.life ?? 1e9; if (r.p) r.last = {...r.p};
    r.set = x => { if (Number.isFinite(x)) r.k = Math.max(0, Math.min(1.5, x)); };
    r.move = q => { if (typeof q === 'number') r.set(q); else if (r.p && real(q)) { r.src = null; r.age = 0; r.p.x = q.x; r.p.y = q.y; r.p.z = q.z; } };
    r.stop = r.end = () => { const i = this.runs.indexOf(r); if (i < 0) return; this.runs.splice(i, 1); r.off(m.fade || .12); };
    r.off = fade => { const o = r.on; if (!o) return; r.on = null; const t = this.ctx.currentTime; o.g.gain.cancelScheduledValues(t); o.g.gain.setTargetAtTime(0, t, fade); for (const l of o.l) l.s.stop(t + fade * 6); o.l[0].s.onended = () => { for (const n of o.nodes) n.disconnect(); }; };
    r.step = (t, dt) => {
      r.age += dt; if (r.age > life) { r.stop(); return; }
      if (r.src && real(r.src)) { r.p.x = r.src.x; r.p.y = r.src.y; r.p.z = r.src.z; }
      if (r.p) {
        const d = this.dist(r.p), s = Math.hypot(r.p.x - r.last.x, r.p.y - r.last.y, r.p.z - r.last.z) / dt, a = 1 - Math.exp(-dt / .12); r.last.x = r.p.x; r.last.y = r.p.y; r.last.z = r.p.z;
        if (s < 400) { r.v += ((d - r.d) / dt - r.v) * a; r.speed += (s - r.speed) * a; } r.d = d;  // a jump is not a flight
        if (r.src) { r.still = s < .01 ? r.still + dt : 0; if (r.still > .5) { r.stop(); return; } }
      }
      let nearer = 0; for (const o of this.runs) if (o !== r && o.kind === kind && (o.on ? o.d * .8 : o.d) < (r.on ? r.d * .8 : r.d)) nearer++;
      if (nearer >= m.max) { r.off(.15); return; }
      if (!r.on) {
        if (!m.layers.every(l => this.bufs[l[0]]?.[0])) return;
        const g = this.gain(0), f = this.ctx.createBiquadFilter(), nodes = [g, f]; f.type = 'lowpass'; f.Q.value = .4; f.frequency.value = 18000; g.connect(f); let to = this.sfx;
        if (r.p) { const p = this.panner(r.p, (m.ref || 3), !m.hrtf); nodes.push(p); f.connect(p); r.pan = p; } else f.connect(to);
        if (m.wet) { const w = this.gain(m.wet, this.verb); f.connect(w); nodes.push(w); }
        r.on = {g, f, nodes, l: m.layers.map(([n]) => { const lg = this.gain(0, g); nodes.push(lg); return {g: lg, s: this.loop(n, lg)}; })}; g.gain.setTargetAtTime(r.vol, t, m.rise || .08); r.fresh = true;
      }
      const o = r.on, tc = r.fresh ? .001 : .07, bend = r.p ? Math.max(.55, Math.min(1.9, 343 / Math.max(120, 343 + r.v * (m.doppler ?? 1)))) : 1; r.fresh = false;
      if (r.p) { this.place(r.pan, r.p); o.f.frequency.setTargetAtTime(Math.max(300, 18000 / (1 + Math.pow(Math.max(0, r.d - 4) / this.P.air / (m.clear || 1), 1.4))), t, .1); }
      m.layers.forEach(([, v, how, pitch], i) => { o.l[i].g.gain.setTargetAtTime(v * (how ? Math.max(0, how(r.k, r)) : 1), t, tc); o.l[i].s.playbackRate.setTargetAtTime(bend * (pitch ? pitch(r.k, r) : 1), t, tc); });
    };
    this.runs.push(r); return r;
  }

  // energy bolts hum while they fly, with doppler. The game hands over the bolt's own position, which it keeps moving;
  // when that stops moving, the bolt is gone.
  addOrb(pos) {
    this.endOrb(pos);
    if (!this.ctx || !this.bufs.orb || !real(pos) || this.orbs.length >= MAX_ORBS || !this.room()) return;
    const p = this.panner(pos, 1), g = this.gain(0, p), s = this.loop('orb', g);
    g.gain.setTargetAtTime(.28, this.ctx.currentTime, .03);
    this.orbs.push({pos, p, g, s, d: this.dist(pos), x: pos.x, y: pos.y, z: pos.z, still: 0});
  }
  endOrb(pos) {
    const i = this.orbs.findIndex(o => o.pos === pos); if (i < 0) return;
    const [o] = this.orbs.splice(i, 1), t = this.ctx.currentTime;
    o.g.gain.setTargetAtTime(0, t, .01); o.s.stop(t + .06); this.fading++; o.s.onended = () => { this.fading--; o.p.disconnect(); };
  }
  room() {  // place for one more loop: a one-shot gives way
    if (this.voices.length + this.loops() + this.fading < MAX_VOICES) return true;
    const low = this.voices.reduce((a, b) => b.p < a.p ? b : a, {p: 7}); if (!low.s) return false;
    this.drop(low, true); return true;
  }
  flyOrbs(dt) {
    for (const o of [...this.orbs]) {
      const {x, y, z} = o.pos;
      if (x === o.x && y === o.y && z === o.z) { if (++o.still > 2) this.endOrb(o.pos); continue; }
      const d = this.dist(o.pos), v = Math.max(-12, Math.min(12, (d - o.d) / Math.max(dt, .004)));
      o.still = 0; o.x = x; o.y = y; o.z = z; o.d = d; this.place(o.p, o.pos);
      o.s.playbackRate.setTargetAtTime(343 / (343 + v * 8), this.ctx.currentTime, .03);  // eight times real doppler: at 8 m/s the true shift is too small to notice
    }
  }

  // ---------------------------------------------------------------- the gun
  shot(pos) { this.shotOf('pistol', pos, true); }
  shotOf(kind, pos, own = false) {
    if (kind === 'minigun') { this.minigunFire(pos, own); return; }
    let name = pick(SHOTS, kind, 'pistol'); if (!this.bufs[name]) name = 'rifle';  // a heavy gun in a place that did not load it
    if (name === 'tankGun') { this.tankGun(pos); return; } if (name === 'jetGun') { this.jetGun(pos); return; }
    this.heat += own ? .05 : .02;
    if (own) { this.play(name, pos, 1, 1, {gap: 0}); this.duck(kind === 'smg' ? .5 : .38, name === 'shotgun' ? .16 : .08); }
    else this.play(name, pos, .8, 1, {rest: true, grp: 'theirs', max: 7, gap: 22, p: kind === 'enemy' ? 6 : 5});
  }
  pump(pos) { this.play('pump', pos); }
  shellIn(pos) { this.play('shellIn', pos); }
  boltRack(pos) { this.play('boltRack', pos); }
  pinPull(pos) { this.play('pinPull', pos); }
  bounce(pos) { this.play('bounce', pos); }
  pickup(pos) { this.play('pickup', pos); }
  holster(pos) { this.play('holster', pos); }
  dry(pos) { this.play('dry', pos); }
  magOut(pos) { this.play('magOut', pos); }
  magIn(pos) { this.gunAt = real(pos) ? {x: pos.x, y: pos.y, z: pos.z, t: performance.now()} : null; this.play('magIn', pos); }
  slideRelease(pos) { this.play('slide', this.gunAt && performance.now() - this.gunAt.t < 250 ? this.gunAt : pos); }  // right after a magazine v1 calls this with a scratch vector that may have changed: use where the magazine went in
  pouch(pos) { this.play('pouch', pos); }
  casing(pos, big = 1) { this.play('casing', pos, big); }
  magDrop(pos) { this.play('magDrop', pos); }

  // ---------------------------------------------------------------- hits and enemies
  metal(pos, heavy = false) { this.play('metal', pos, 1, heavy ? .74 : 1); }
  concrete(pos) { this.play('concrete', pos); }
  ding(pos) { this.play('ding', pos); }
  impact(surface, pos, power = 1) { const [name, r = 1] = pick(IMPACT, surface, 'concrete'), k = Math.max(.2, Math.min(3, power || 1)); this.play(name, pos, .6 + .4 * Math.sqrt(k), r * Math.pow(k, -.12), {grp: 'impact', max: 7, gap: 12}); }
  // speed in m/s. size: the longest side in metres, .3 when not told
  thud(surface, pos, speed = 1, size = .3) {
    if (!(speed > .25)) return;
    const [name, r = 1] = pick(THUD, surface, 'concrete'), v = Math.min(1, speed / 7), k = Math.max(.05, Math.min(2.5, size || .3)) / .3;
    this.play(name, pos, Math.pow(v, .9) * Math.min(1.6, Math.pow(k, .45)), r * Math.pow(k, -.3) * (.94 + .1 * v), {bright: 900 + 13000 * v * v + 2600 * v, p: 1.5 + 2 * v});
  }
  glass(pos) { this.play('glass', pos); }
  screen(pos) { this.play('screen', pos); }
  lampPop(pos) { this.play('lampPop', pos); }
  bell(pos) { this.play('bell', pos); }
  boom(pos, size = 1) { const k = Math.max(.4, Math.min(3, size || 1)); this.play('boom', pos, Math.pow(k, .4), Math.pow(k, -.3)); this.duck(.35, .3); this.heat += .25; }
  jet(pos) { return this.gasLoop('jet', pos, .5, 10); }
  steam(pos) { return this.gasLoop('steam', pos, .32, 30); }
  gasLoop(name, pos, vol, life) {  // life: seconds until it ends by itself, if nobody stops it
    const now = performance.now();
    if (!this.ctx || !this.bufs[name] || !real(pos) || now - (this.gasAt || 0) < 100) return NO_LOOP;
    if (this.gas.length >= MAX_GAS) this.gas[0].stop();
    if (!this.room()) return NO_LOOP;
    this.gasAt = now;
    const c = this.ctx, p = this.panner(pos, 1.8, true), g = this.gain(0, p), w = this.gain(.25, this.verb), s = this.loop(name, g); g.connect(w);
    g.gain.setTargetAtTime(vol, c.currentTime, .025); s.stop(c.currentTime + life);
    const o = {move: q => { if (this.gas.includes(o)) this.place(p, q); }, stop: () => {
      const i = this.gas.indexOf(o); if (i < 0) return;
      this.gas.splice(i, 1); this.fading++; o.fades = true; g.gain.setTargetAtTime(0, c.currentTime, .05); s.stop(c.currentTime + .25);
    }};
    s.onended = () => { p.disconnect(); w.disconnect(); if (o.fades) this.fading--; const i = this.gas.indexOf(o); if (i >= 0) this.gas.splice(i, 1); };
    this.gas.push(o);
    return o;
  }
  zap(pos) { this.play('zap', pos); this.addOrb(pos); }
  charge(pos, seconds) { this.play('charge', pos, 1, 1 / seconds); }
  whoosh(pos) { this.play('whoosh', pos); }
  boltHit(pos) { this.endOrb(pos); this.play('boltHit', pos); }
  boltPop(pos) { this.endOrb(pos); this.play('boltPop', pos); }
  explode(pos, size = 1) { this.play('explode', pos, 1, 1 / Math.sqrt(size > 0 ? size : 1)); this.duck(.6, .12); }
  step(pos) { this.play('step', pos); }
  servo(pos) { this.play('servo', pos); }
  unitVoice(kind, pos) { const [name, r = 1] = pick(VOICE, kind, 'soldier'); this.play(name, pos, 1, r); }
  bossStep(pos) { this.play('bossStep', pos); }
  bossRoar(pos) { this.play('bossRoar', pos); this.duck(.5, .8); this.bossOn = true; }
  build(pos) { this.play('build', pos); }
  beep(pos, f = 2300) { this.play('beep', pos, 1, f / 2300); if (f === 2300) this.play('skitter', pos); }  // the crawler's legs, under its beep

  // ---------------------------------------------------------------- disasters. The loops give {move(p or level), set(level), stop()}
  quake(k = 1) { return this.run('quake', null, {k: Number.isFinite(k) ? k : 1}); }
  collapse(pos) { this.play('collapse', pos); this.duck(.5, .3); }
  groan(pos) { this.play('groan', pos); }
  powerDown() { this.play('powerDown', null); this.dark = true; if (this.place_ === 'warehouse') this.mood = {room: .12}; }
  powerUp() { this.play('powerUp', null); this.dark = false; this.mood = {}; }
  // thunder: dist in metres. The sound comes when it would really come, up to eight seconds late
  thunder(dist = 600, pos) { const d = Math.max(0, Math.min(6000, Number.isFinite(+dist) ? +dist : 600)), far = d > 900, v = 1 / (1 + d / (far ? 2600 : 900)); this.play(far ? 'thunderFar' : 'thunderNear', null, v, far ? 1 : 1 - d / 5000, {bright: 14000 / (1 + d / 260), delay: Math.min(8, d / 343)}); }
  wind(v) { return this.bed('wind', v); }
  rain(v) { return this.bed('rain', v); }
  sea(v) { return this.bed('sea', v); }
  crowd(v) { return this.bed('crowd', v); }
  roar(pos) { return this.run('roar', pos); }
  wave(pos) { return this.run('roar', pos); }
  tornado(pos) { return this.run('tornado', pos); }
  fire(pos) { return this.run('fire', pos); }
  // ---------------------------------------------------------------- the war outdoors
  jetPass(pos) { return this.run('jet', pos, {live: true}); }  // hand over the jet's own position vector: it is followed until it stands still or stop()
  missile(pos) { return this.run('missile', pos, {live: true}); }  // the same
  jetGun(pos) { this.play('jetGun', pos); this.duck(.6, .3); this.heat += .3; }
  tankEngine(pos) { return this.run('tank', pos, {k: .5}); }  // move(p) on every step: the tracks follow its speed. set(0..1): the engine's load
  tankGun(pos) { this.play(this.bufs.tankGun ? 'tankGun' : 'boom', pos); this.duck(.35, .3); this.heat += .3; }
  track(pos) { this.play('bossStep', pos, .5, 1.5); }  // one heavy clank
  dropship(pos) { return this.run('dropship', pos, {k: .8}); }
  leviathan(pos) { return this.run('leviathan', pos); }
  leviathanDeath(pos) { for (const r of [...this.runs]) if (r.kind === 'leviathan') r.stop(); this.play('leviathanEnd', pos); this.duck(.3, 2); }  // ten seconds, it hits the ground at 5.9
  minigunSpin(pos) { return this.run('spin', pos, {k: 0}); }  // set(0..1): how fast the barrels turn
  minigunFire(pos, own = false) {  // for every round or on every frame while it fires: the roar goes on as long as this is called
    const c = this.ctx; if (!c || !real(pos)) return;
    this.heat += .01; if (own) this.duck(.45, .08);
    let r = this.runs.find(o => o.kind === 'mini' && o.own === own && Math.hypot(o.p.x - pos.x, o.p.y - pos.y, o.p.z - pos.z) < 3);
    if (!r) { r = this.run('mini', pos, {vol: own ? 1 : .8}); if (!r.step) return; r.own = own; const step = r.step; r.step = (t, dt) => { if (performance.now() - r.fed > 130) { r.stop(); this.play('miniEnd', r.p); } else step(t, dt); }; }
    r.fed = performance.now(); r.move(pos); if (!r.on) { r.last.x = pos.x; r.last.y = pos.y; r.last.z = pos.z; r.step(c.currentTime, .05); }
  }
  railgun(pos, own = true) { this.shotOf('railgun', pos, own); }
  rocket(pos, own = true) { this.shotOf('rocket', pos, own); }
  lockTone(k = 0) {  // call it while the seeker looks: k 0..1 beeps faster and faster, 1 = locked, a steady growl
    const now = performance.now(); if (k >= 1) { if (now - (this.toneAt || 0) > 440) { this.toneAt = now; this.play('locked', null); } }
    else if (now - (this.toneAt || 0) > 330 - 230 * Math.max(0, k || 0)) { this.toneAt = now; this.play('lock', null, 1, .9 + .2 * Math.max(0, k || 0)); }
  }
  radio(kind = 'command', pos = null) { const r = {enemy: .8, command: 1, ally: 1.06, jet: 1.14, jets: 1.14, alarm: 1.12}; this.play('radio', pos, kind === 'enemy' ? .8 : 1, Object.hasOwn(r, kind) ? r[kind] : 1); }
  firework(pos) { this.play('burst', pos); }
  fireworkRise(pos) { this.play('shell', pos); }
  fireworks(seconds = 20) {  // a whole show over the roofs, with the crowd. For who has no show of their own
    this.crowd(.9); const end = performance.now() + seconds * 1000, place = this.place_;
    const go = () => { if (this.dead || this.place_ !== place) return; if (performance.now() > end) { this.crowd(.35); return; } const p = {x: (Math.random() - .5) * 90, y: 45 + Math.random() * 25, z: -50 - Math.random() * 50}; this.fireworkRise({...p, y: 2}); setTimeout(() => this.firework(p), 1100); setTimeout(go, 250 + Math.random() * 900); }; go();
  }
  airRaid(pos) { return this.siren(1, pos); }
  siren(on = 1, pos) {  // inside: the klaxon for ten seconds. Outside: the air raid siren, it winds up and dies by itself
    for (const r of this.runs) if (r.kind === 'alarm') r.stop();
    if (!on) { this.wantRaid = null; const v = this.voices.find(v => v.name === 'raid'); if (v) this.drop(v); return NO_LOOP; }
    if (this.P.reach === 1) return this.run('alarm', pos);
    const at = real(pos) ? {x: pos.x, y: pos.y, z: pos.z} : {x: -38, y: 14, z: 25}, name = 'raid', stop = () => { const v = this.voices.find(v => v.name === name); if (v) this.drop(v); };
    if (this.bufs.raid) this.play(name, at, .8 + .2 * Math.min(1, +on || 1)); else this.wantRaid = at;  // still being made: it starts when it is there
    return {move() {}, set() {}, stop, end: stop};
  }

  // a drone's rotors: a loop that follows it. Silent drones cost nothing.
  droneLoop() {
    const o = {on: null, d: 0, t: 0, set: (pos, level, pitch) => {
      if (!this.ctx || !this.bufs.drone) return;
      const t = this.ctx.currentTime;
      if (!level) { if (o.on) { const {g, s, p} = o.on; o.on = null; this.drones.splice(this.drones.indexOf(o), 1); g.gain.setTargetAtTime(0, t, .05); s.stop(t + .3); this.fading++; s.onended = () => { this.fading--; p.disconnect(); }; } return; }
      if (!real(pos) || !(pitch > 0)) return;
      const d = this.dist(pos);
      if (!o.on) { if (this.drones.length >= MAX_ROTORS || !this.room()) return; this.drones.push(o); const p = this.panner(pos, 1.6), g = this.gain(0, p); o.on = {p, g, s: this.loop('drone', g)}; g.gain.setTargetAtTime(.55 * level, t, .15); o.d = d; o.t = t; }
      this.place(o.on.p, pos);
      if (t - o.t > .03) { const v = Math.max(-12, Math.min(12, (d - o.d) / (t - o.t))); o.on.s.playbackRate.setTargetAtTime(pitch * 343 / (343 + v * 3), t, .08); o.d = d; o.t = t; }
    }};
    return o;
  }

  // ---------------------------------------------------------------- the player and the game
  hurt() { this.play('hurt', null); this.heat += .5; }
  heartbeat() { this.play('heart', null); }
  click() { this.play('click', null); }

  footstep(pos) { this.play('iFabric', pos, .3, .55 + Math.random() * .2); }
  order() { this.play('order', null); }
  noScrap() { this.play('noScrap', null); }
  count(last) { this.play(last ? 'go' : 'count', null, 1, last ? 2 : 1); }
  horn() { this.play('horn', null); }
  win() { this.play('win', null); }
  lose() { this.play('lose', null); }

  far() {  // now and then something that has nothing to do with the player
    this.farT = setTimeout(() => {
      const r = Math.random(), a = Math.random() * 6.3, away = (d, y) => ({x: this.ear.x + Math.cos(a) * d, y, z: this.ear.z + Math.sin(a) * d});
      if (this.P.reach > 1) { if (r < .6) this.play('boom', away(60 + r * 60, 6), .35, .8, {bright: 260 + r * 300, rest: true, p: 1}); else if (r < .8) this.play('creak', away(9, 2), .8); }
      else if (r < .1) this.play('boom', away(30, 8), .3, .8, {bright: 170, rest: true, p: 1});  // the war outside, through the walls
      else this.play(r < .6 ? 'drip' : r < .85 ? 'creak' : 'clank', {x: (Math.random() - .5) * 18, y: Math.random() * 5, z: -2 - Math.random() * 13});
      this.far();
    }, 1500 + Math.random() * 4000);
  }

  // ---------------------------------------------------------------- music: loops in step, by level (0 silent, .5 menu .. 4 last wave), by place, by mood, and by how hot the fight is right now
  stem(name) {
    if (this.stems[name]) return;
    const g = this.gain(0, this.musicBus), s = this.ctx.createBufferSource(), t = Math.max(this.t0, this.ctx.currentTime + .05); s.buffer = this.bufs[name][0]; s.loop = true; s.connect(g); s.start(t, (t - this.t0) % s.buffer.duration); s.onended = () => g.disconnect();
    this.stems[name] = {g, s, v: 0}; this.score();
  }
  setLevel(v) { this.level = v; if (v <= 1) { this.heat = 0; this.bossOn = false; } this.score(); }
  musicMood(m) { this.asked = m; this.score(); }  // 'dread', 'boss' or nothing: then it follows the disasters and the boss by itself
  score() {
    if (!this.ctx) return;
    const v = this.level, t = this.ctx.currentTime, menu = this.tune && v < 1, mood = this.asked || (this.runs.some(r => r.m.dread && r.k > .05) ? 'dread' : this.bossOn || this.runs.some(r => r.m.boss) ? 'boss' : '');
    const lv = v < 1.5 ? v : Math.max(1.5, Math.min(4, v + (this.heat > 1.6 ? 1 : this.heat < .15 ? -1 : 0)));  // a lull lets go, a hard moment pushes
    if (this.tune && this.tuneV !== menu) { this.tuneV = menu; this.tune.gain.setTargetAtTime(menu ? .55 : 0, t, .8); }
    for (const n in this.stems) { const o = this.stems[n], w = menu || !v ? 0 : STEMS[n](lv, mood); if (w !== o.v) { o.v = w; o.g.gain.setTargetAtTime(w, t, w > .01 ? .7 : 1.1); } }
  }

  async loadTrack(url) {
    if (!this.ctx || this.tune) return;
    try {
      const buf = await this.ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
      const s = this.ctx.createBufferSource(), g = this.gain(0, this.musicBus);
      s.buffer = buf; s.loop = true; s.connect(g); s.start();
      this.tune = g; this.score();
    } catch (e) { console.warn('music track', e); }
  }
}
