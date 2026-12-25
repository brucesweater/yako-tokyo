// env.js — the look of the whole game: renderer setup, sky dome, day/night clock, lights, fog, weather (rain streaks +
// splash rings), wet-road planar mirror, post-processing (bloom + grade), dynamic resolution and quality levels.
//
// Pipeline per frame (render()):
//   1. wet mirror: the scene (LAYER.DEFAULT only) from the camera reflected about y = 0, oblique near plane clips
//      everything below ground, half resolution, HDR. Ground materials patched by applyWetReflection() sample it.
//   2. main scene → HDR half-float target (MSAA 4 on high)
//   3. UnrealBloomPass (threshold ~0.9: only emissive signage / lamps bloom) at reduced resolution (its final additive
//      blend is skipped: round 3.1)
//   4. grade ShaderPass → screen: scene + bloom, edge chromatic aberration, vignette, film grain, teal-shadow /
//      warm-highlight grade, then ACES tone mapping (time-of-day exposure) + sRGB in the same shader (round 3.1)
// With G.quality.bloom === false the scene renders straight to the canvas (tone mapping in the materials).
// The passes are chained by hand instead of through EffectComposer so only the scene target pays for MSAA.
// v2: rain streaks / splashes / puddles / ripples are masked inside the 4 rooms (layout.ROOMS) nearest the camera;
// G.env.indoor = the room the camera is in (or null). The grade pass adds a radial speed blur from G.fx.speed / boost
// (no extra pass; off on low and in photo mode). Mirror: mid-size meshes drop out when small for their distance,
// street-furniture detail (props-solid / props-leaf) drops out on medium, and on high when the camera is above 9 m or
// the car is fast. Shadows: meshes under 2.5 m radius cast only near the camera (userData.keepShadow = true opts out).
// PROGRESS NOTES (round 3, env3):
//   done: indoor portal culling (main + mirror) for street rooms, indoor mirror far 70 m, shadow map frozen indoors at
//         night / every 8th frame by day, mirror skipped above its draw distance, INDOOR_BRIGHT for the 10 new kinds + tower.
//   done: global haze patch (fog eases off for HDR-bright fragments: floodlights, beacons, signs); rain verified outside
//         only on the tower main deck. Tower materials use their own fog (tower.js uFogMul), so the tower's look from the
//         scramble is tower.js's to tune. props.js + ground.js tower block done (see their notes).
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { G, LAYER } from '../core/g.js';
import { clamp, lerp, smoothstep, damp } from '../core/util.js';
import { surfaceAt, groundY, ROOMS, roomAt } from '../world/layout.js';

// ───────────────────────── tunables ─────────────────────────
const SKY_R = 1300;
const SHADOW_SPAN = 90;              // metres covered by the shadow map (square)
const SHADOW_BACK = 200;             // light sits this far up-sun of the shadow focus
const MIRROR_FAR = 110;              // the wet mirror only draws what is nearer than this (fog hides the rest anyway)
const MIRROR_SMALL = 1.0;            // non-emissive meshes with a world bounding radius below this skip the mirror
const MIRROR_SMALL_INST = 0.45;      // same for one instance of an InstancedMesh (crowd body parts, bolts …)
// street-furniture detail (thin dark poles, rails, trees): almost invisible in a blurred, rippled reflection
const MIRROR_DETAIL = /^props-(solid|leaf)/;
const SHADOW_CAND_R = 2.5;
const INDOOR_MIRROR_FAR = 70;        // round 3: wet-mirror draw distance while the camera is inside a street room
const INDOOR_SHADOW_EVERY = 8;       // round 3: inside a street room the shadow map refreshes every Nth frame by day, never at night           // meshes smaller than this (world radius) cast shadows only near the camera
// maxMP caps the internal resolution (megapixels) whatever the screen's pixel ratio; minRatio is the dyn-res floor.
// mirrorFar / mirrorSmall: per-level wet-mirror draw distance and small-mesh skip radius (cheaper on medium).
const QUALITY = {
  high: { samples: 4, mirror: true, mirrorScale: 0.5, mirrorFar: MIRROR_FAR, mirrorSmall: MIRROR_SMALL, mirrorDynMax: 9, mirrorDynK: 0.03, mirrorDetailY: 9, mirrorDetailSpeed: 0.5, shadowNear: 26, shadowK: 22, shadowMap: 2048, shadows: true, streaks: 9000, splashes: 260, density: 1, bloomScale: 0.5, maxMP: 2.6e6, minRatio: 0.75 },
  medium: { samples: 0, mirror: true, mirrorScale: 0.34, mirrorFar: 80, mirrorSmall: 1.6, mirrorDynMax: 12, mirrorDynK: 0.055, mirrorSkipNames: MIRROR_DETAIL, shadowNear: 16, shadowK: 14, shadowMap: 1024, shadows: true, streaks: 6000, splashes: 180, density: 0.8, bloomScale: 0.5, maxMP: 1.9e6, minRatio: 0.7 },
  low: { samples: 0, mirror: false, mirrorScale: 0.3, mirrorFar: 90, mirrorSmall: 1.6, shadowMap: 1024, shadows: false, streaks: 1800, splashes: 70, density: 0.5, bloomScale: 0.25, maxMP: 1.0e6, minRatio: 0.6 },
};
const QUALITY_ORDER = ['low', 'medium', 'high'];
/** The presets (tests may tweak them, then call setQuality to apply). mirrorSkipNames: mesh names kept out of the mirror. */
export const QUALITY_PRESETS = QUALITY;
// automatic step-down: average frame time over AUTO_WINDOW seconds of real play, with dyn-res already at its floor
const AUTO_SLOW_MS = 25, AUTO_WINDOW = 4, AUTO_SETTLE = 3;
const MAX_STREAKS = 9000, MAX_SPLASH = 260, SPLASH_LIFE = 0.55;

// Palettes in linear HDR. Blended by night / twilight / overcast.
const P = {
  day: { zen: [0.10, 0.25, 0.64], hor: [0.52, 0.60, 0.72], glowA: [0.10, 0.09, 0.08], glowB: [0.08, 0.08, 0.10], glow: 0.3,
    cLit: [0.95, 0.95, 0.97], cDark: [0.50, 0.53, 0.58], fog: [0.40, 0.46, 0.55],
    hemiSky: [0.56, 0.63, 0.78], hemiGnd: [0.34, 0.30, 0.25], hemiI: 1.05, exposure: 0.8, envI: 0.75 },
  dusk: { zen: [0.010, 0.024, 0.085], hor: [0.17, 0.08, 0.085], glowA: [0.42, 0.15, 0.045], glowB: [0.19, 0.055, 0.16], glow: 1.0,
    cLit: [0.20, 0.09, 0.085], cDark: [0.02, 0.028, 0.07], fog: [0.06, 0.045, 0.07],
    hemiSky: [0.24, 0.26, 0.46], hemiGnd: [0.16, 0.10, 0.08], hemiI: 1.0, exposure: 1.05, envI: 0.45 },
  night: { zen: [0.0018, 0.0030, 0.0085], hor: [0.030, 0.019, 0.026], glowA: [0.11, 0.045, 0.016], glowB: [0.080, 0.020, 0.058], glow: 1.0,
    cLit: [0.048, 0.029, 0.029], cDark: [0.0045, 0.0048, 0.009], fog: [0.034, 0.024, 0.032],
    hemiSky: [0.15, 0.19, 0.33], hemiGnd: [0.12, 0.085, 0.065], hemiI: 1.0, exposure: 1.22, envI: 0.3 },
  overcastDay: { zen: [0.26, 0.28, 0.31], hor: [0.40, 0.42, 0.44], fog: [0.30, 0.32, 0.35], cLit: [0.55, 0.56, 0.58], cDark: [0.24, 0.25, 0.28] },
};

// ───────────────────────── module state ─────────────────────────
let hemi, sun, sky, skyU, rain, rainU, splash, splashU, splashAttr;
let pmrem = null, envNight = null, envDay = null, envIsDay = null;
let sceneRT = null, postRT = null, mirrorRT = null, bloomPass = null, gradePass = null, outputPass = null;
let mirrorCam = null;
let inited = false;
let viewW = 1280, viewH = 720, baseRatio = 1, resStep = 0, dynSlow = 0, dynFast = 0, lastNow = 0, frameAvg = 16;
let dynUpHold = 4, dynLastRaise = -1e9;            // seconds of good frames before raising; doubles when a raise fails
let manualQ = false;                               // the player (or ?q=) picked a level this session: never auto-change it
let autoSettleUntil = 0, autoSum = 0, autoN = 0, autoSteps = 0, autoLast = '';
let callsMirror = 0, trisMirror = 0;
let shadowFrame = 0, shadowValid = false;
const _shPos = new THREE.Vector3(), _shQ = new THREE.Quaternion(), _shSun = new THREE.Vector3();
const mirrorSkip = [], mirrorSkipVis = [];         // meshes hidden during the mirror pass (userData.noMirror)
const mirrorDyn = [], mirrorDynR = [];             // mid-size meshes: hidden in the mirror when small for their distance
const mirrorDynHid = [];                           // the ones hidden this frame (restored right after the pass)
const mirrorDetail = [];                           // MIRROR_DETAIL meshes: dropped from the mirror when high up or fast
const shadowCand = [], shadowCandR = [];           // small shadow casters: cast only near the camera
let mirrorScanAt = -1;
let fxTime = 0;
let qcfg = QUALITY.high;
let shadowsOn = true;
let lightScan = 0;
const rainLights = { points: [], spots: [] };

const W = { // weather state
  target: 0.7, hold: 140, idx: 0, locked: 0, cloud: 0.8,
};
// Rain script: [target intensity, seconds held]. Loops. Starts in the 0.7 shower.
const RAIN_SCRIPT = [[0.7, 140], [0.35, 120], [0.12, 150], [0.0, 200], [0.05, 90], [0.45, 130], [0.9, 100], [0.55, 110], [0.2, 140], [0.0, 160], [0.3, 120]];

// scratch (no per-frame allocations)
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _fwd = new THREE.Vector3(), _focus = new THREE.Vector3(), _R = new THREE.Vector3(), _U = new THREE.Vector3();
const _rot = new THREE.Matrix4(), _q4 = new THREE.Vector4(), _plane = new THREE.Plane(), _clip = new THREE.Vector4();
const _c1 = new THREE.Color(), _c2 = new THREE.Color(), _sz = new THREE.Vector2();
const _moonDir = new THREE.Vector3(), _lightDir = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// ───────────────────────── shared wet-surface uniforms (exist before init) ─────────────────────────
const placeholderTex = new THREE.DataTexture(new Uint8Array([8, 8, 12, 255]), 1, 1);
placeholderTex.needsUpdate = true;
// Room boxes (layout.ROOMS) nearest the camera, up to 4: rain streaks, splashes, puddles and ripples never appear inside.
// A = (x0, z0, x1, z1), B = (y0, y1, 0, 0). Unused slots hold an empty box.
const MAX_ROOMS_MASK = 4;
const ROOM_A = [], ROOM_B = [];
for (let i = 0; i < MAX_ROOMS_MASK; i++) { ROOM_A.push(new THREE.Vector4(1e6, 1e6, -1e6, -1e6)); ROOM_B.push(new THREE.Vector4(1e6, -1e6, 0, 0)); }
const ROOM_GLSL = /* glsl */`
uniform vec4 uRoomA[4]; uniform vec4 uRoomB[4];
float yk_inRoom(vec3 p){
  float r = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 a = uRoomA[i]; vec4 b = uRoomB[i];
    r = max(r, step(a.x, p.x) * step(p.x, a.z) * step(a.y, p.z) * step(p.z, a.w) * step(b.x, p.y) * step(p.y, b.y));
  }
  return r;
}`;
const WET = {
  uRoomA: { value: ROOM_A },
  uRoomB: { value: ROOM_B },
  yEnvWetMirror: { value: placeholderTex },
  yEnvWetMat: { value: new THREE.Matrix4() },
  yEnvWet: { value: G.env.wet },
  yEnvWetTime: { value: 0 },
  yEnvWetRain: { value: G.env.rain },
  yEnvWetMirrorOn: { value: 0 },
  yEnvWetSky: { value: new THREE.Color(0.06, 0.04, 0.05) },
};

// ───────────────────────── GLSL helpers ─────────────────────────
const NOISE_GLSL = /* glsl */`
float yk_hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float yk_hash13(vec3 p3){ p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float yk_noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(yk_hash12(i), yk_hash12(i + vec2(1.0, 0.0)), u.x), mix(yk_hash12(i + vec2(0.0, 1.0)), yk_hash12(i + vec2(1.0, 1.0)), u.x), u.y); }
float yk_fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * yk_noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return s; }
float yk_fbm3(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { s += a * yk_noise(p); p = p * 2.07 + vec2(5.3, 1.1); a *= 0.5; } return s / 0.875; }
`;

// ───────────────────────── sky dome ─────────────────────────
const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
  gl_Position.z = gl_Position.w * 0.99999; // always at the far end of the depth range
}`;
const SKY_FRAG = /* glsl */`
uniform vec3 uZen, uHor, uGlowA, uGlowB, uSunDir, uMoonDir, uSunCol, uCLit, uCDark, uFog;
uniform float uTime, uGlow, uCloud, uStars, uSunVis, uMoonVis, uTw, uNight;
uniform vec2 uWind;
varying vec3 vDir;
${NOISE_GLSL}
void main(){
  vec3 d = normalize(vDir);
  float h = d.y, hp = max(h, 0.0);
  vec3 col = mix(uHor, uZen, pow(smoothstep(0.0, 1.0, hp), 0.42));
  // light pollution / horizon glow, varying with azimuth (sodium orange ↔ neon magenta)
  float az = atan(d.z, d.x);
  float v = clamp(0.5 + 0.38 * sin(az * 2.0 + 1.3) + 0.16 * sin(az * 5.0 + 0.4), 0.0, 1.0);
  vec3 glow = mix(uGlowA, uGlowB, v);
  col += glow * uGlow * (exp(-hp * 7.5) * 0.85 + exp(-hp * 2.2) * 0.15);
  // the sun: halo always, twilight glow toward its azimuth, disc when up
  float sd = max(dot(d, uSunDir), 0.0);
  vec2 dh = normalize(d.xz + 1e-5), sh = normalize(uSunDir.xz + 1e-5);
  float towards = pow(max(dot(dh, sh), 0.0), 3.0);
  col += uSunCol * towards * uTw * exp(-hp * 4.0) * 0.9;
  col += uSunCol * (pow(sd, 8.0) * 0.25 + pow(sd, 90.0) * 0.6) * uSunVis;
  col += uSunCol * smoothstep(0.99965, 0.9998, sd) * 25.0 * uSunVis;
  // stars
  float starMask = uStars * smoothstep(0.05, 0.35, h);
  if (starMask > 0.001) {
    vec3 sp = d * 230.0; vec3 id = floor(sp); float hs = yk_hash13(id);
    if (hs > 0.9962) {
      vec3 f = fract(sp) - 0.5 - (vec3(yk_hash13(id + 3.1), yk_hash13(id + 7.7), yk_hash13(id + 1.9)) - 0.5) * 0.4;
      float s = smoothstep(0.26, 0.0, length(f));
      float tw = 0.65 + 0.35 * sin(uTime * (2.0 + hs * 40.0) + hs * 300.0);
      col += vec3(0.85, 0.92, 1.1) * s * tw * starMask * (0.4 + (hs - 0.9962) / 0.0038 * 2.4);
    }
  }
  // the moon (enlarged a little for drama), with maria and a soft halo
  float md = dot(d, uMoonDir);
  if (uMoonVis > 0.001) {
    const float R = 0.0105;
    vec3 t = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0))); vec3 b = cross(t, uMoonDir);
    vec2 mp = vec2(dot(d, t), dot(d, b)) / R;
    float r = length(mp);
    float disc = smoothstep(1.0, 0.96, r) * step(0.0, md);
    float maria = yk_fbm(mp * 1.6 + 4.0);
    float limb = sqrt(max(1.0 - r * r, 0.0));
    vec3 moon = vec3(1.0, 0.96, 0.88) * (0.55 + 0.45 * smoothstep(0.35, 0.75, maria)) * (0.6 + 0.4 * limb) * 5.0;
    col = mix(col, moon, disc * uMoonVis);
    col += vec3(0.55, 0.62, 0.8) * (pow(max(md, 0.0), 2500.0) * 0.5 + pow(max(md, 0.0), 120.0) * 0.06) * uMoonVis;
  }
  // drifting cloud deck, lit from below by the city at night
  if (h > 0.0) {
    vec2 cuv = d.xz / (h + 0.07) * 0.55 + uWind * uTime;
    float n = yk_fbm(cuv * 0.75);
    float n2 = yk_noise(cuv * 3.1 - uWind * uTime * 1.7);
    n = n * 0.85 + n2 * 0.15;
    float lo = 0.70 - uCloud * 0.55;
    float cov = smoothstep(lo, lo + 0.28, n);
    float thick = smoothstep(lo + 0.05, lo + 0.55, n);
    float fade = smoothstep(0.0, 0.18, h);
    float under = exp(-hp * 3.0);                    // undersides near the horizon catch the most city light
    vec3 cc = mix(uCDark, uCLit, clamp(under * 0.9 + (1.0 - thick) * 0.35 * uNight + (1.0 - uNight) * (1.0 - thick * 0.6), 0.0, 1.0));
    cc += glow * uGlow * under * 0.35 * uNight;
    cc += uSunCol * towards * uTw * 0.6 * (1.0 - thick);
    col = mix(col, cc, cov * fade * 0.96);
  }
  // melt into the fog at and below the horizon
  col = mix(uFog, col, smoothstep(-0.03, 0.16, h) * 0.8 + 0.2 * step(0.0, h) * smoothstep(0.0, 0.05, h));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function makeSky() {
  skyU = {
    uZen: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uGlowA: { value: new THREE.Color() }, uGlowB: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uMoonDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 0.6, 0.3) },
    uCLit: { value: new THREE.Color() }, uCDark: { value: new THREE.Color() }, uFog: { value: new THREE.Color() },
    uTime: { value: 0 }, uGlow: { value: 1 }, uCloud: { value: 0.8 }, uStars: { value: 1 }, uSunVis: { value: 0 }, uMoonVis: { value: 1 },
    uTw: { value: 0 }, uNight: { value: 1 }, uWind: { value: new THREE.Vector2(0.0042, 0.0017) },
  };
  const mat = new THREE.ShaderMaterial({ uniforms: skyU, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide,
    depthWrite: false, depthTest: true, fog: false });
  sky = new THREE.Mesh(new THREE.SphereGeometry(SKY_R, 48, 24), mat);
  sky.name = 'env.sky'; sky.frustumCulled = false; sky.renderOrder = -1000; sky.castShadow = sky.receiveShadow = false;
  G.scene.add(sky);
}

// ───────────────────────── environment maps (PMREM of tiny procedural scenes) ─────────────────────────
function makeEnvMap(day) {
  const s = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { uDay: { value: day ? 1 : 0 } },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: /* glsl */`
      uniform float uDay; varying vec3 vD;
      void main(){
        vec3 d = normalize(vD); float h = d.y;
        vec3 nz = vec3(0.004, 0.006, 0.016), nh = vec3(0.30, 0.12, 0.10), ng = vec3(0.035, 0.028, 0.03);
        vec3 dz = vec3(0.20, 0.42, 0.95), dh = vec3(0.85, 0.90, 1.0), dg = vec3(0.22, 0.21, 0.20);
        vec3 z = mix(nz, dz, uDay), hc = mix(nh, dh, uDay), g = mix(ng, dg, uDay);
        float az = atan(d.z, d.x);
        hc *= 0.8 + 0.4 * (0.5 + 0.5 * sin(az * 3.0));
        vec3 c = h > 0.0 ? mix(hc, z, pow(h, 0.5)) : mix(hc * 0.6, g, smoothstep(0.0, -0.3, h));
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  s.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), mat));
  const geo = new THREE.PlaneGeometry(1, 1);
  const mats = [];
  if (!day) {
    // neon panels and lit windows around the horizon so glossy paint and glass pick up city colour
    const cols = [0xff2a88, 0x22e0ff, 0xffffff, 0xff4422, 0x44ff99, 0xffb040, 0x9a5cff, 0xfff2d0];
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2 + (i % 3) * 0.13;
      const m = new THREE.MeshBasicMaterial({ color: cols[i % cols.length], side: THREE.DoubleSide });
      m.color.multiplyScalar(i % 4 === 2 ? 1.6 : 3.2); mats.push(m);
      const p = new THREE.Mesh(geo, m);
      const r = 30, y = 2 + (i * 7 % 11) * 1.1;
      p.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      p.scale.set(2 + (i * 5 % 4), 1 + (i * 3 % 5) * 0.9, 1);
      p.lookAt(0, y, 0); s.add(p);
    }
    // overhead street lamps (cool white) – gives a crisp highlight on car roofs
    for (let i = 0; i < 6; i++) {
      const m = new THREE.MeshBasicMaterial({ color: 0xdfe8ff, side: THREE.DoubleSide }); m.color.multiplyScalar(4); mats.push(m);
      const p = new THREE.Mesh(geo, m); p.position.set((i - 2.5) * 9, 14, (i % 2 ? 6 : -6)); p.rotation.x = Math.PI / 2; p.scale.set(1.2, 4, 1); s.add(p);
    }
  } else {
    const m = new THREE.MeshBasicMaterial({ color: 0xfff4e0, side: THREE.DoubleSide }); m.color.multiplyScalar(25); mats.push(m);
    const p = new THREE.Mesh(new THREE.SphereGeometry(2.5, 12, 8), m); p.position.set(0, 30, 25); s.add(p);
  }
  const rt = pmrem.fromScene(s, 0.035, 0.1, 100);
  s.traverse(o => { if (o.geometry && o.geometry !== geo) o.geometry.dispose(); });
  geo.dispose(); mat.dispose(); mats.forEach(m => m.dispose());
  return rt.texture;
}

// ───────────────────────── rain streaks ─────────────────────────
const RAIN_VERT = /* glsl */`
attribute vec3 aCorner; // x side -1/1, y 0 = head (bottom) .. 1 = tail, z seed
uniform float uTime, uSpeed, uLen, uAlpha;
uniform vec3 uCam, uBox, uAmb;
uniform vec2 uWind, uWOff; // velocity (m/s) and its integral (m), integrated on the CPU so gusts never jump
uniform vec3 uPLp[4]; uniform vec3 uPLc[4];
uniform vec3 uSPp[2]; uniform vec3 uSPd[2]; uniform vec3 uSPc[2];
varying vec3 vCol; varying vec2 vC; varying float vA; varying vec3 vW;
${ROOM_GLSL}
void main(){
  float seed = aCorner.z;
  float sp = uSpeed * (0.82 + 0.36 * seed);
  vec3 p = position * uBox + vec3(uWOff.x, -sp * uTime, uWOff.y);
  vec3 base = uCam - uBox * 0.5;
  vec3 wp = base + mod(p - base, uBox);
  vec3 vel = normalize(vec3(uWind.x, -sp, uWind.y));
  float len = uLen * (0.65 + 0.7 * fract(seed * 7.31));
  vec3 pos = wp - vel * len * aCorner.y;
  vec3 toCam = cameraPosition - wp; float dist = length(toCam);
  vec3 side = normalize(cross(vel, toCam / max(dist, 1e-3)));
  float width = 0.002 + dist * 0.0016;            // hair-thin up close, ~2 px wide further out
  pos += side * aCorner.x * width;
  vec3 rel = abs(wp - uCam) / (uBox * 0.5);
  float edge = 1.0 - smoothstep(0.7, 1.0, max(rel.x, max(rel.y, rel.z)));
  float nearF = smoothstep(0.9, 2.6, dist) * mix(0.28, 1.0, smoothstep(1.2, 7.0, dist)); // near drops: faint, not white bars
  vec3 c = uAmb;
  for (int i = 0; i < 4; i++) { vec3 d = uPLp[i] - wp; c += uPLc[i] / (1.0 + dot(d, d) * 0.12); }
  for (int i = 0; i < 2; i++) { vec3 d = wp - uSPp[i]; float l = length(d); float cone = smoothstep(0.80, 0.95, dot(d / max(l, 1e-3), uSPd[i])); c += uSPc[i] * cone / (1.0 + l * l * 0.015); }
  vCol = c; vC = aCorner.xy;
  vA = uAlpha * edge * nearF * (0.45 + 0.55 * fract(seed * 13.7)) * clamp(0.016 / width, 0.3, 1.0) / (1.0 + dist * 0.02);
  vW = pos;
  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
  // a streak whose head and tail are both inside a room is dropped whole; the fragment test trims the rest
  if (yk_inRoom(wp) * yk_inRoom(wp - vel * len) > 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const RAIN_FRAG = /* glsl */`
varying vec3 vCol; varying vec2 vC; varying float vA; varying vec3 vW;
${ROOM_GLSL}
void main(){
  if (yk_inRoom(vW) > 0.5) discard;
  float across = 1.0 - abs(vC.x);
  float along = smoothstep(0.0, 0.12, vC.y) * (1.0 - vC.y * 0.75);
  gl_FragColor = vec4(vCol, across * along * vA);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function makeRain() {
  const n = MAX_STREAKS;
  const pos = new Float32Array(n * 4 * 3), cor = new Float32Array(n * 4 * 3), idx = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) {
    const x = Math.random(), y = Math.random(), z = Math.random(), s = Math.random();
    for (let k = 0; k < 4; k++) {
      const o = (i * 4 + k) * 3;
      pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
      cor[o] = k & 1 ? 1 : -1; cor[o + 1] = k >> 1; cor[o + 2] = s;
    }
    const v = i * 4, o = i * 6;
    idx[o] = v; idx[o + 1] = v + 1; idx[o + 2] = v + 2; idx[o + 3] = v + 2; idx[o + 4] = v + 1; idx[o + 5] = v + 3;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aCorner', new THREE.BufferAttribute(cor, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const v3 = () => new THREE.Vector3();
  rainU = {
    uTime: { value: 0 }, uSpeed: { value: 9.5 }, uLen: { value: 0.75 }, uAlpha: { value: 0.5 },
    uCam: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(36, 22, 36) }, uAmb: { value: new THREE.Color(0.3, 0.3, 0.35) },
    uWind: { value: new THREE.Vector2(1.2, 0.5) }, uWOff: { value: new THREE.Vector2() },
    uPLp: { value: [v3(), v3(), v3(), v3()] }, uPLc: { value: [v3(), v3(), v3(), v3()] },
    uSPp: { value: [v3(), v3()] }, uSPd: { value: [v3(), v3()] }, uSPc: { value: [v3(), v3()] },
    uRoomA: WET.uRoomA, uRoomB: WET.uRoomB,
  };
  const m = new THREE.ShaderMaterial({ uniforms: rainU, vertexShader: RAIN_VERT, fragmentShader: RAIN_FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide }); // quad winding flips with view side
  rain = new THREE.Mesh(g, m);
  rain.name = 'env.rain'; rain.frustumCulled = false; rain.renderOrder = 900; rain.layers.set(LAYER.FX);
  G.scene.add(rain);
}

// ───────────────────────── splash rings ─────────────────────────
const SPLASH_VERT = /* glsl */`
attribute vec4 aSp; attribute float aSz;
uniform float uTime, uLife;
varying vec2 vUv; varying float vAge;
void main(){
  vAge = (uTime - aSp.w) / uLife;
  vUv = position.xz;
  float s = aSz * (0.2 + sqrt(clamp(vAge, 0.0, 1.0)) * 0.8);
  vec3 wp = aSp.xyz + vec3(position.x * s, 0.0, position.z * s);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  if (vAge < 0.0 || vAge > 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const SPLASH_FRAG = /* glsl */`
uniform vec3 uCol; uniform float uAlpha;
varying vec2 vUv; varying float vAge;
void main(){
  float r = length(vUv);
  float ring = smoothstep(0.09, 0.0, abs(r - 0.82)) + 0.5 * smoothstep(0.07, 0.0, abs(r - 0.5)) * (1.0 - vAge);
  float a = ring * (1.0 - vAge) * (1.0 - vAge) * uAlpha * step(r, 1.0);
  gl_FragColor = vec4(uCol, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const SP = { x: new Float32Array(MAX_SPLASH), z: new Float32Array(MAX_SPLASH), t: new Float32Array(MAX_SPLASH) };

function makeSplashes() {
  const base = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index; g.setAttribute('position', base.attributes.position);
  splashAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SPLASH * 4), 4);
  splashAttr.setUsage(THREE.DynamicDrawUsage);
  const sz = new Float32Array(MAX_SPLASH);
  for (let i = 0; i < MAX_SPLASH; i++) { sz[i] = 0.07 + Math.random() * 0.09; splashAttr.array[i * 4 + 3] = -1e4; SP.t[i] = -1e4; }
  g.setAttribute('aSp', splashAttr);
  g.setAttribute('aSz', new THREE.InstancedBufferAttribute(sz, 1));
  g.instanceCount = MAX_SPLASH;
  splashU = { uTime: { value: 0 }, uLife: { value: SPLASH_LIFE }, uCol: { value: new THREE.Color(0.5, 0.5, 0.55) }, uAlpha: { value: 0.6 } };
  const m = new THREE.ShaderMaterial({ uniforms: splashU, vertexShader: SPLASH_VERT, fragmentShader: SPLASH_FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  splash = new THREE.Mesh(g, m);
  splash.name = 'env.splash'; splash.frustumCulled = false; splash.renderOrder = 890; splash.layers.set(LAYER.FX);
  G.scene.add(splash);
}

function updateSplashes() {
  const cam = G.camera, arr = splashAttr.array;
  const n = Math.min(qcfg.splashes, MAX_SPLASH);
  const r = G.env.rain;
  let dirty = false;
  const cx = cam.position.x + _fwd.x * 7, cz = cam.position.z + _fwd.z * 7;
  const tooHigh = cam.position.y > 40;
  for (let i = 0; i < MAX_SPLASH; i++) {
    if (fxTime - SP.t[i] < SPLASH_LIFE) continue;
    if (i >= n || tooHigh || Math.random() > r * 1.15) {
      if (arr[i * 4 + 3] > -1e3) { arr[i * 4 + 3] = -1e4; dirty = true; }
      SP.t[i] = fxTime - Math.random() * SPLASH_LIFE * 0.5; // try again a little later (spreads births)
      continue;
    }
    const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * 15;
    const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
    const s = surfaceAt(x, z);
    if ((s !== 'road' && s !== 'sidewalk') || (ROOMS.length && roomAt(x, z, groundY(x, z), 0.3))) { SP.t[i] = fxTime - SPLASH_LIFE * 0.7; continue; }
    const t0 = fxTime - Math.random() * 0.05;
    SP.x[i] = x; SP.z[i] = z; SP.t[i] = t0;
    arr[i * 4] = x; arr[i * 4 + 1] = groundY(x, z) + 0.015; arr[i * 4 + 2] = z; arr[i * 4 + 3] = t0;
    dirty = true;
  }
  if (dirty) splashAttr.needsUpdate = true;
}

// ───────────────────────── wet surface patch ─────────────────────────
/** Patch a MeshStandardMaterial (road, sidewalk …) so it darkens, gets glossy and mirrors the city when wet.
 * opts: {strength 0..1.5 (mirror strength, default 1), puddles 0..1 (how much standing water, default 0.7)}. Returns the material. */
export function applyWetReflection(material, opts = {}) {
  if (!material || !(material.isMeshStandardMaterial) || material.userData.wetPatched) return material;
  const strength = opts.strength ?? 1, puddles = opts.puddles ?? 0.7;
  material.userData.wetPatched = true;
  const local = { yEnvWetStrength: { value: strength }, yEnvWetPuddles: { value: puddles } };
  material.userData.wetUniforms = local;
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;
  material.onBeforeCompile = function (shader, renderer) {
    if (prev) prev.call(this, shader, renderer);
    Object.assign(shader.uniforms, WET, local);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 yEnvWetMat;\nvarying vec3 vWetWorld;\nvarying vec4 vWetMirror;')
      .replace('#include <project_vertex>', `#include <project_vertex>
  {
    vec4 wetWP = vec4(transformed, 1.0);
    #ifdef USE_BATCHING
      wetWP = batchingMatrix * wetWP;
    #endif
    #ifdef USE_INSTANCING
      wetWP = instanceMatrix * wetWP;
    #endif
    wetWP = modelMatrix * wetWP;
    vWetWorld = wetWP.xyz;
    vWetMirror = yEnvWetMat * wetWP;
  }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D yEnvWetMirror;
uniform float yEnvWet, yEnvWetTime, yEnvWetRain, yEnvWetMirrorOn, yEnvWetStrength, yEnvWetPuddles;
uniform vec3 yEnvWetSky;
varying vec3 vWetWorld;
varying vec4 vWetMirror;
${NOISE_GLSL}
${ROOM_GLSL}
// expanding rain-drop rings: two offset cell layers, returns a world-space xz normal tilt
vec2 yk_ripples(vec2 p, float t){
  vec2 acc = vec2(0.0);
  for (int L = 0; L < 2; L++) {
    vec2 uv = p * 2.2 + float(L) * vec2(0.37, 0.71);
    vec2 id = floor(uv); vec2 f = fract(uv) - 0.5;
    float h = yk_hash12(id + float(L) * 17.0);
    vec2 c = (vec2(yk_hash12(id + 3.3), yk_hash12(id + 9.1)) - 0.5) * 0.5;
    vec2 dv = f - c; float r = length(dv);
    float ph = fract(t * (0.9 + h * 0.6) + h * 7.0);
    float rad = ph * 0.42;
    float w = exp(-pow((r - rad) * 22.0, 2.0)) * (1.0 - ph) * step(h, yEnvWetRain * 1.1);
    acc += dv / max(r, 1e-3) * w * sin((r - rad) * 55.0);
  }
  return acc;
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  float wetIn = yk_inRoom(vWetWorld);
  float wetAmt = clamp(yEnvWet, 0.0, 1.0) * (1.0 - wetIn);
  float wetCamD = length(vWetWorld - cameraPosition);
  float wetN = yk_fbm3(vWetWorld.xz * 0.085) * 0.72 + yk_noise(vWetWorld.xz * 0.55) * 0.28;
  float wetTh = mix(0.86, 0.47, wetAmt * yEnvWetPuddles);
  float wetPud = smoothstep(wetTh, wetTh + 0.16, wetN) * wetAmt;
  vec2 wetRip = yk_ripples(vWetWorld.xz, yEnvWetTime) * yEnvWetRain * (1.0 - wetIn) * (1.0 - smoothstep(12.0, 30.0, wetCamD));
  diffuseColor.rgb *= mix(1.0, 0.52, wetAmt) * mix(1.0, 0.7, wetPud);
  roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.38), wetAmt);
  roughnessFactor = mix(roughnessFactor, 0.05, wetPud);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  normal = normalize(mix(normal, nonPerturbedNormal, wetPud * 0.92));
  normal = normalize(normal + (viewMatrix * vec4(wetRip.x, 0.0, wetRip.y, 0.0)).xyz * 0.35);`)
      .replace('#include <opaque_fragment>', `{
    vec2 muv = vWetMirror.xy / vWetMirror.w;
    float wob = yk_noise(vWetWorld.xz * 1.9 + yEnvWetTime * 0.07) - 0.5;
    muv += wetRip * 0.03 + vec2(wob * 0.004, wob * 0.012) * (1.0 - wetPud * 0.8);
    float spread = mix(0.010, 0.0018, wetPud);
    vec3 refl = vec3(0.0);
    refl += texture2D(yEnvWetMirror, muv + vec2(0.0, -2.0 * spread)).rgb * 0.45;
    refl += texture2D(yEnvWetMirror, muv + vec2(0.0, -1.0 * spread)).rgb * 0.75;
    refl += texture2D(yEnvWetMirror, muv).rgb;
    refl += texture2D(yEnvWetMirror, muv + vec2(0.0, 1.0 * spread)).rgb * 0.75;
    refl += texture2D(yEnvWetMirror, muv + vec2(0.0, 2.0 * spread)).rgb * 0.45;
    refl /= 3.4;
    refl = mix(yEnvWetSky, refl, yEnvWetMirrorOn);
    vec3 wetV = normalize(vViewPosition);
    float ndv = clamp(dot(normal, wetV), 0.0, 1.0);
    float fres = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    float k = clamp(fres + wetPud * 0.3, 0.0, 1.0) * wetAmt * yEnvWetStrength * mix(0.42, 1.0, wetPud / max(wetAmt, 1e-3));
    k = clamp(k, 0.0, 0.95);
    outgoingLight = outgoingLight * (1.0 - k * 0.65) + refl * k;
  }
  #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = function () { return 'ykwet2|' + (prevKey ? prevKey.call(this) : ''); };
  material.needsUpdate = true;
  return material;
}

// ───────────────────────── grade pass ─────────────────────────
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null }, tBloom: { value: null }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1280, 720) },
    uCA: { value: 0.0022 }, uVig: { value: 0.32 }, uGrain: { value: 0.045 }, uGrade: { value: 1 }, uSat: { value: 1.06 },
    uShadow: { value: new THREE.Vector3(0.90, 1.0, 1.10) }, uHigh: { value: new THREE.Vector3(1.08, 1.0, 0.90) },
    uSpeedFx: { value: 0 }, uBoostFx: { value: 0 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse, tBloom; uniform float uTime, uCA, uVig, uGrain, uGrade, uSat, uSpeedFx, uBoostFx; uniform vec2 uRes; uniform vec3 uShadow, uHigh;
    varying vec2 vUv;
    float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    // round 3.1: the bloom is added here instead of being blended onto the MSAA scene target (that cost a full-screen
    // multisampled draw + a second resolve). UnrealBloomPass's additive blend was src*srcAlpha + dst: same sum.
    vec3 scn(vec2 uv){ vec4 b = texture2D(tBloom, uv); return texture2D(tDiffuse, uv).rgb + b.rgb * b.a; }
    void main(){
      vec2 d = vUv - 0.5;
      float r2 = dot(d, d);
      vec2 off = d * r2 * uCA * 4.0;
      vec3 col;
      col.r = scn(vUv - off).r;
      col.g = scn(vUv).g;
      col.b = scn(vUv + off).b;
      // speed: radial zoom streaks toward the screen edges, centre stays sharp (only while driving fast / on nitro)
      if (uSpeedFx > 0.002) {
        vec2 da = d * vec2(uRes.x / uRes.y, 1.0);
        float rr = length(da);
        float m = smoothstep(0.2, 0.75, rr) * uSpeedFx;
        if (m > 0.001) {
          float ang = atan(da.y, da.x);
          float ray = 0.5 + 0.5 * sin(ang * 13.0 + uTime * 0.6) * sin(ang * 31.0 - uTime * 1.1 + 1.3);
          float len = m * (0.022 + 0.05 * ray) * (1.0 + uBoostFx * 0.45);
          float jit = h12(gl_FragCoord.xy + fract(uTime * 3.1) * 97.0);   // per-pixel offset: no stepped copies
          vec3 acc = vec3(0.0);
          for (int i = 0; i < 8; i++) acc += scn(vUv - d * (len * (float(i) + jit) / 8.0));
          col = mix(col, acc * 0.125, clamp(m * 1.3, 0.0, 1.0));
          col *= 1.0 + uBoostFx * m * vec3(-0.10, 0.03, 0.22);                    // nitro: cool, a little brighter at the edges
          col += vec3(0.010, 0.020, 0.040) * uBoostFx * m * ray;
        }
      }
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      // grade in a compressed luminance domain: teal shadows, warm highlights
      float l = lum / (lum + 0.35);
      vec3 tint = mix(uShadow, uHigh, smoothstep(0.15, 0.75, l));
      col *= mix(vec3(1.0), tint, uGrade);
      lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = max(mix(vec3(lum), col, uSat), 0.0);
      // vignette (aspect-correct)
      vec2 dv = d * vec2(uRes.x / uRes.y, 1.0) * 0.82;
      col *= mix(1.0, smoothstep(0.95, 0.15, length(dv)), uVig);
      // film grain, luminance-weighted, animated
      float g = h12(vUv * uRes + fract(uTime * 7.31) * 517.0) + h12(vUv * uRes * 0.5 + fract(uTime * 3.7) * 211.0) - 1.0;
      col += col * g * uGrain + g * uGrain * 0.006;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
      // round 3.1: one tone-mapping step, here (was a separate OutputPass): drawn straight to the canvas, three adds
      // ACES (renderer.toneMapping, toneMappingExposure) and the sRGB transfer exactly as OutputPass did.
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

// ───────────────────────── init ─────────────────────────
export function init() {
  const R = G.renderer;
  R.outputColorSpace = THREE.SRGBColorSpace;
  R.toneMapping = THREE.ACESFilmicToneMapping;
  R.toneMappingExposure = 1.2;
  R.shadowMap.enabled = true;
  R.shadowMap.type = THREE.PCFSoftShadowMap;
  R.info.autoReset = false; // render() resets once per frame so stats cover mirror + scene + post

  pickInitialQuality();
  qcfg = QUALITY[G.quality.level] || QUALITY.high;

  G.scene.background = null;
  G.scene.fog = new THREE.FogExp2(0x0c0a10, 0.005);
  // round 3: bright HDR light (floodlit Tokyo Tower, beacons, big signs) carries through the haze better than lit
  // surfaces: the fog factor eases off for fragments far above the bloom threshold (long-exposure look). Patched once,
  // before any material compiles; ordinary surfaces (luminance < ~1) are unchanged.
  if (THREE.ShaderChunk.fog_fragment && !THREE.ShaderChunk.fog_fragment.includes('ykHaze')) {
    THREE.ShaderChunk.fog_fragment = THREE.ShaderChunk.fog_fragment.replace(
      'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
      'float ykHaze = dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );\n\tfogFactor *= 1.0 - 0.5 * smoothstep( 1.2, 6.0, ykHaze );\n\tgl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );');
  }

  hemi = new THREE.HemisphereLight(0x8090c0, 0x302018, 1);
  hemi.name = 'env.hemi';
  G.scene.add(hemi);
  sun = new THREE.DirectionalLight(0xbfd0ff, 0.5);
  sun.name = 'env.sun';
  sun.castShadow = shadowsOn = G.quality.shadows !== false;
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -SHADOW_SPAN / 2; sc.right = sc.top = SHADOW_SPAN / 2; sc.near = 1; sc.far = SHADOW_BACK + 70;
  sun.shadow.mapSize.set(qcfg.shadowMap, qcfg.shadowMap);
  sun.shadow.bias = -0.00035; sun.shadow.normalBias = 0.035;
  G.scene.add(sun); G.scene.add(sun.target);

  makeSky();
  makeRain();
  makeSplashes();

  pmrem = new THREE.PMREMGenerator(R);
  try { envNight = makeEnvMap(false); envDay = makeEnvMap(true); } catch (e) { console.warn('env map failed', e); }
  pmrem.dispose(); pmrem = null;

  mirrorCam = new THREE.PerspectiveCamera();
  mirrorCam.layers.set(LAYER.DEFAULT);

  R.getDrawingBufferSize(_sz);
  const w = Math.max(2, _sz.x), h = Math.max(2, _sz.y);
  sceneRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: qcfg.samples, depthBuffer: true });
  sceneRT.texture.name = 'env.sceneRT';
  mirrorRT = new THREE.WebGLRenderTarget(Math.round(w * qcfg.mirrorScale), Math.round(h * qcfg.mirrorScale), { type: THREE.HalfFloatType, depthBuffer: true });
  mirrorRT.texture.name = 'env.mirror';
  mirrorRT.texture.generateMipmaps = false;
  bloomPass = new UnrealBloomPass(new THREE.Vector2(w * qcfg.bloomScale, h * qcfg.bloomScale), 0.62, 0.55, 0.9);
  // round 3.1: skip the pass's last step (additive blend of the bloom onto the multisampled scene target); the grade
  // pass samples bloomPass.renderTargetsHorizontal[0] itself. The rest of UnrealBloomPass.render runs unchanged.
  { const fq = bloomPass.fsQuad, draw = fq.render.bind(fq); fq.render = r => { if (fq.material !== bloomPass.blendMaterial) draw(r); }; }
  gradePass = new ShaderPass(GradeShader);
  gradePass.uniforms.tBloom.value = bloomPass.renderTargetsHorizontal[0].texture;
  // (OutputPass is folded into the grade shader: tone mapping + sRGB happen there, straight to the canvas)

  const q = /[?&]q=(low|medium|high)/.exec(location.search);
  if (q) { applyQuality(q[1]); manualQ = true; }
  // a new game or a resume compiles shaders / streams things in: do not judge the frame rate for a few seconds
  G.on('start', () => { autoSettleUntil = performance.now() + AUTO_SETTLE * 1000; autoSum = autoN = 0; });
  G.on('pause', () => { autoSettleUntil = performance.now() + AUTO_SETTLE * 1000; autoSum = autoN = 0; });

  inited = true;
  update(0);
}

function pickInitialQuality() {
  if (/[?&]q=/.test(location.search) || G.smoke) return;
  try {
    const gl = G.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    if (/SwiftShader|llvmpipe|Software|Mali|PowerVR|Intel.{0,12}\b(UHD|HD) Graphics|Intel.{0,12}\bGraphics( \d+)?\)?$/i.test(name)) applyQuality('low');
    else if (/Apple M\d|Apple GPU|NVIDIA|GeForce|RTX|Quadro|Radeon|AMD/i.test(name)) applyQuality('high');
    else if (name) applyQuality('medium'); // Iris Xe, Adreno, Mesa and the unknown
  } catch (e) { /* keep defaults */ }
}

// ───────────────────────── clock ─────────────────────────
// lamps, signs and windows (all scaled by G.env.night) start to come on in the golden hour before the 18.9 h sunset
function nightOf(h) { return h >= 12 ? smoothstep(17.6, 20.2, h) : 1 - smoothstep(4.3, 6.3, h); }
const DAY_RATE = 14 / 480, NIGHT_RATE = 10 / 960; // in-game hours per real second (day 14 h in 8 min, night 10 h in 16 min)

function sunDirection(hh, out) {
  // sunrise ~5.6, sunset ~18.9; continuous angle through the night
  const dayLen = 13.3;
  let u = (hh - 5.6 + 24) % 24;
  const th = u < dayLen ? (u / dayLen) * Math.PI : Math.PI + ((u - dayLen) / (24 - dayLen)) * Math.PI;
  return out.set(Math.cos(th), Math.sin(th) * 0.9, 0.42).normalize();
}

const lmix = (a, b, t) => Math.exp(lerp(Math.log(a + 1e-4), Math.log(b + 1e-4), t)) - 1e-4;

// ───────────────────────── update ─────────────────────────
export function update(dt) {
  if (!inited) return;
  dt = dt || 0;
  fxTime += dt;
  const E = G.env;

  // clock
  const nightNow = nightOf(G.clock.hour);
  G.clock.hour = (G.clock.hour + dt * lerp(DAY_RATE, NIGHT_RATE, nightNow)) % 24;
  const hh = G.clock.hour;
  const night = nightOf(hh);
  E.night = night;
  sunDirection(hh, E.sunDir);
  // twilight: the blue-hour bell around half-night, plus golden hour while the sun is low but still up (17–19 h, 5.6–7 h)
  const golden = smoothstep(0.42, 0.12, E.sunDir.y) * (1 - smoothstep(0.0, -0.12, E.sunDir.y)) * 0.75;
  const tw = Math.max(clamp(1 - Math.abs(night - 0.5) / 0.42, 0, 1) ** 1.3, golden);
  const sunUp = smoothstep(-0.02, 0.12, E.sunDir.y);

  // weather drift
  updateWeather(dt, night);
  const rainI = E.rain;
  W.cloud = damp(W.cloud, clamp(0.38 + rainI * 0.9, 0, 1), 0.05, dt || 1);
  const overcast = W.cloud;

  // palette blend
  const dayW = 1 - night;
  // colours are blended in log space: day is ~100x brighter than night, a linear blend would wash the night out
  const mix3 = (key, out) => {
    const d = P.day[key], n = P.night[key], k = P.dusk[key], oc = P.overcastDay[key];
    const w = oc ? overcast * 0.85 : 0, t = tw * 0.85 * (1 - overcast * 0.35);
    const ch = c => {
      const dd = oc ? lerp(d[c], oc[c], w) : d[c];
      return lmix(lmix(dd, n[c], night), k[c], t);
    };
    return out.setRGB(ch(0), ch(1), ch(2));
  };
  const mix1 = key => lerp(lerp(P.day[key], P.night[key], night), P.dusk[key], tw * 0.85);

  mix3('zen', skyU.uZen.value); mix3('hor', skyU.uHor.value);
  mix3('glowA', skyU.uGlowA.value); mix3('glowB', skyU.uGlowB.value);
  mix3('cLit', skyU.uCLit.value); mix3('cDark', skyU.uCDark.value);
  mix3('fog', E.fogColor);
  // overcast rainy nights: the clouds reflect the city, the whole sky gets a warm brown-magenta lift
  const rainyNight = night * overcast;
  skyU.uHor.value.r += rainyNight * 0.02; skyU.uHor.value.g += rainyNight * 0.008; skyU.uHor.value.b += rainyNight * 0.012;
  E.fogColor.r += rainyNight * 0.009 * (0.5 + rainI); E.fogColor.g += rainyNight * 0.0045 * (0.5 + rainI); E.fogColor.b += rainyNight * 0.007 * (0.5 + rainI);
  skyU.uFog.value.copy(E.fogColor);
  skyU.uGlow.value = mix1('glow') * (1 + rainyNight * 0.5);
  skyU.uCloud.value = overcast;
  skyU.uStars.value = night * (1 - overcast) * (1 - overcast * 0.5);
  skyU.uSunVis.value = sunUp * (1 - overcast * 0.85);
  skyU.uTw.value = tw * (1 - overcast * 0.5);
  skyU.uNight.value = night;
  skyU.uSunDir.value.copy(E.sunDir);
  // sun colour: white high, orange low
  const sunLow = 1 - smoothstep(0.05, 0.45, Math.max(E.sunDir.y, 0));
  skyU.uSunCol.value.setRGB(lerp(1.0, 1.0, sunLow), lerp(0.93, 0.48, sunLow), lerp(0.85, 0.22, sunLow));
  // moon: rides opposite the sun, kept reasonably high so moonlight shadows stay short
  _moonDir.set(-E.sunDir.x * 0.85, Math.max(0.42, -E.sunDir.y * 0.9 + 0.25), 0.55).normalize();
  skyU.uMoonDir.value.copy(_moonDir);
  skyU.uMoonVis.value = smoothstep(0.35, 0.8, night) * (1 - overcast * 0.9);
  skyU.uTime.value = fxTime;

  // fog
  const fogD = lerp(0.0016, 0.0027, night) + rainI * 0.0011 + overcast * 0.0003; // the scramble must still read from 250 m up an avenue
  G.scene.fog.color.copy(E.fogColor);
  G.scene.fog.density = fogD;

  // lights
  mix3('hemiSky', hemi.color); mix3('hemiGnd', hemi.groundColor);
  hemi.intensity = mix1('hemiI') * (1 - 0.25 * overcast * dayW);
  // directional: sun by day, moon at night
  const sunI = 3.6 * sunUp * (1 - 0.6 * overcast);
  const moonI = 0.42 * (1 - overcast * 0.45);
  const useMoon = night;
  _v1.copy(E.sunDir); if (_v1.y < 0.22) { _v1.y = 0.22; _v1.normalize(); }
  _lightDir.copy(_v1).multiplyScalar(1 - useMoon).addScaledVector(_moonDir, useMoon).normalize();
  sun.intensity = lerp(sunI, moonI, useMoon);
  _c1.setRGB(1.0, lerp(0.95, 0.62, sunLow), lerp(0.88, 0.4, sunLow));
  _c2.setRGB(0.62, 0.72, 1.0);
  sun.color.copy(_c1).lerp(_c2, useMoon);

  if ((G.quality.shadows !== false) !== shadowsOn) { shadowsOn = G.quality.shadows !== false; sun.castShadow = shadowsOn; }
  followShadow();

  // exposure + environment reflections
  const expo = mix1('exposure') * (1 + overcast * dayW * 0.15) * (1 - 0.12 * indoorK); // bright shops: a little less exposure
  G.renderer.toneMappingExposure = expo;
  const wantDay = night < 0.5;
  if (wantDay !== envIsDay && envNight && envDay) { envIsDay = wantDay; G.scene.environment = wantDay ? envDay : envNight; }
  G.scene.environmentIntensity = mix1('envI') * (1 - overcast * 0.25 * dayW);

  // wet surfaces
  WET.yEnvWet.value = E.wet;
  WET.yEnvWetRain.value = rainI;
  WET.yEnvWetTime.value = fxTime;
  WET.yEnvWetSky.value.copy(skyU.uHor.value).multiplyScalar(0.8).add(_c1.copy(skyU.uGlowA.value).multiplyScalar(skyU.uGlow.value * 0.3));

  // rain streaks
  const cam = G.camera;
  _fwd.set(0, 0, -1).applyQuaternion(cam.quaternion); _fwd.y = 0;
  if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, -1); _fwd.normalize();
  const streaks = Math.round(qcfg.streaks * smoothstep(0.0, 0.35, rainI) * (0.35 + 0.65 * rainI));
  rain.visible = streaks > 30;
  rain.geometry.setDrawRange(0, Math.min(streaks, MAX_STREAKS) * 6);
  rainU.uTime.value = fxTime;
  rainU.uCam.value.copy(cam.position).addScaledVector(_fwd, 6);
  const gust = 0.5 + 0.5 * Math.sin(fxTime * 0.19) * Math.sin(fxTime * 0.071 + 2.1); // 0..1, slow
  rainU.uAlpha.value = (0.5 + rainI * 0.32) * (0.9 + 0.2 * gust);
  rainU.uWind.value.set((1.0 + rainI * 1.6) * (0.8 + 0.45 * gust), (0.4 + rainI * 0.5) * (1.1 - 0.35 * gust));
  rainU.uWOff.value.x = (rainU.uWOff.value.x + rainU.uWind.value.x * dt) % 3600; rainU.uWOff.value.y = (rainU.uWOff.value.y + rainU.uWind.value.y * dt) % 3600;
  rainU.uAmb.value.copy(E.fogColor).multiplyScalar(lerp(1.3, 6.5, night)).addScalar(lerp(0.1, 0.065, night));
  updateRainLights(dt);

  // splashes
  splashU.uTime.value = fxTime;
  splashU.uAlpha.value = 0.35 + rainI * 0.35;
  splashU.uCol.value.copy(rainU.uAmb.value).multiplyScalar(1.1);
  splash.visible = rainI > 0.04;
  if (splash.visible || dt > 0) updateSplashes();

  // the sky dome rides with the camera
  sky.position.copy(cam.position);
}

let indoorK = 0; // eased 0..1: how much the camera is inside a BRIGHT room (bloom and exposure ease down)
const INDOOR_BRIGHT = { konbini: 1, dealer: 1, clothing: 0.8, lobby: 0.7, ramen: 0.5, apartment: 0.4, arcade: 0.2, bar: 0.15, skydeck: 0,
  // round 3: the ten street rooms (strip-lit shops high, dim / neon rooms low) and the Tokyo Tower rooms (decks: night view)
  pharmacy: 1, electronics: 0.9, books: 0.8, sushi: 0.75, sento: 0.65, gym: 0.55, dojo: 0.5, hotel: 0.4, catcafe: 0.45, karaoke: 0.12,
  towerlobby: 0.6, towerdeck: 0.05, towertop: 0 };
// The (up to) 4 rooms nearest the camera go to the rain / wet shaders. G.env.indoor = the room the camera is in, or null.
const _rmD = new Float32Array(MAX_ROOMS_MASK), _rmI = new Int32Array(MAX_ROOMS_MASK);
function updateRoomMask() {
  const cp = G.camera.position;
  let n = 0;
  for (let i = 0; i < ROOMS.length; i++) {
    const r = ROOMS[i];
    if (!(r.x1 > r.x0) || !(r.z1 > r.z0)) continue;
    const dx = Math.max(r.x0 - cp.x, 0, cp.x - r.x1), dz = Math.max(r.z0 - cp.z, 0, cp.z - r.z1);
    const top = (r.y ?? 0.15) + (r.h ?? 2.9), dy = Math.max((r.y ?? 0.15) - cp.y, 0, cp.y - top);
    const d = dx * dx + dz * dz + dy * dy;
    if (d > 3600) continue;                                   // rain only lives in a 36 m box around the camera
    let k = n < MAX_ROOMS_MASK ? n++ : MAX_ROOMS_MASK;
    if (k === MAX_ROOMS_MASK) { if (d >= _rmD[MAX_ROOMS_MASK - 1]) continue; k = MAX_ROOMS_MASK - 1; }
    while (k > 0 && _rmD[k - 1] > d) { _rmD[k] = _rmD[k - 1]; _rmI[k] = _rmI[k - 1]; k--; }
    _rmD[k] = d; _rmI[k] = i;
  }
  let indoor = null;
  for (let k = 0; k < MAX_ROOMS_MASK; k++) {
    if (k < n) {
      const r = ROOMS[_rmI[k]], y = r.y ?? 0.15;
      // rooms whose glass leans out (tower decks: data.glassLean) keep the rain out of that wedge too
      const e = 0.04 + ((r.data && r.data.glassLean) || 0);
      ROOM_A[k].set(r.x0 - e, r.z0 - e, r.x1 + e, r.z1 + e);
      ROOM_B[k].set(y - 0.6, y + (r.h ?? 2.9) + 0.35, 0, 0);
      if (_rmD[k] === 0 && !indoor) indoor = r;
    } else { ROOM_A[k].set(1e6, 1e6, -1e6, -1e6); ROOM_B[k].set(1e6, -1e6, 0, 0); }
  }
  G.env.indoor = indoor;
}

function updateWeather(dt, night) {
  const E = G.env;
  if (dt > 0) {
    if (W.locked > 0) W.locked -= dt;
    else {
      W.hold -= dt;
      if (W.hold <= 0) {
        W.idx = (W.idx + 1) % RAIN_SCRIPT.length;
        const s = RAIN_SCRIPT[W.idx];
        W.target = clamp(s[0] + (Math.random() - 0.5) * 0.12, 0, 1);
        W.hold = s[1] * (0.8 + Math.random() * 0.4);
      }
    }
    // rain eases toward its target over roughly a minute, with a slow gusty wobble
    // gusts (tens of seconds) on top of the script's showers (minutes)
    const wob = Math.sin(fxTime * 0.11) * 0.04 + Math.sin(fxTime * 0.037 + 1.3) * 0.05 + Math.sin(fxTime * 0.23 + 0.7) * 0.025;
    const tgt = W.target > 0.02 ? clamp(W.target + wob, 0, 1) : 0;
    E.rain = damp(E.rain, tgt, 0.016, dt);
    if (E.rain < 0.004) E.rain = 0;
    // wetness: wets fast in rain, dries over minutes
    if (E.rain > 0.05) E.wet = damp(E.wet, clamp(0.55 + E.rain * 0.6, 0, 1), 0.08 + E.rain * 0.25, dt);
    else E.wet = damp(E.wet, 0, lerp(1 / 170, 1 / 300, night), dt); // dries over minutes, faster in daylight
  }
  E.wet = Math.max(E.wet, 0.35 * night);
}

function followShadow() {
  const cam = G.camera;
  // centre the shadow square a bit ahead of the player (or camera): what is behind the camera needs no shadows
  const p = G.mode === 'play' && G.player && G.player.pos ? G.player.pos : cam.position;
  _focus.set(p.x + _fwd.x * 22, 0, p.z + _fwd.z * 22);
  // snap to shadow-map texels in light space to stop shimmering
  const texel = SHADOW_SPAN / sun.shadow.mapSize.x;
  _v2.copy(_lightDir).negate();                       // light forward
  _R.crossVectors(_v2, UP); if (_R.lengthSq() < 1e-6) _R.set(1, 0, 0); _R.normalize();
  _U.crossVectors(_R, _v2).normalize();
  const r = _focus.dot(_R), u = _focus.dot(_U);
  _focus.addScaledVector(_R, Math.round(r / texel) * texel - r).addScaledVector(_U, Math.round(u / texel) * texel - u);
  sun.target.position.copy(_focus);
  sun.position.copy(_focus).addScaledVector(_lightDir, SHADOW_BACK);
  sun.target.updateMatrixWorld();
}

function updateRainLights(dt) {
  lightScan -= dt;
  if (lightScan <= 0 || G.frame < 3) {
    lightScan = 1.5;
    rainLights.points.length = 0; rainLights.spots.length = 0;
    G.scene.traverse(o => {
      if (!o.isLight || o === sun || o === hemi) return;
      if (o.isPointLight && rainLights.points.length < 4) rainLights.points.push(o);
      else if (o.isSpotLight && rainLights.spots.length < 2) rainLights.spots.push(o);
    });
  }
  const U = rainU;
  for (let i = 0; i < 4; i++) {
    const l = rainLights.points[i];
    if (l && l.visible && l.intensity > 0) {
      l.getWorldPosition(U.uPLp.value[i]);
      const k = Math.min(l.intensity, 400) * 0.006;
      U.uPLc.value[i].set(l.color.r * k, l.color.g * k, l.color.b * k);
    } else U.uPLc.value[i].set(0, 0, 0);
  }
  for (let i = 0; i < 2; i++) {
    const l = rainLights.spots[i];
    if (l && l.visible && l.intensity > 0) {
      l.getWorldPosition(U.uSPp.value[i]);
      l.target.getWorldPosition(_v3);
      U.uSPd.value[i].copy(_v3).sub(U.uSPp.value[i]).normalize();
      const k = Math.min(l.intensity, 2000) * 0.0016;
      U.uSPc.value[i].set(l.color.r * k, l.color.g * k, l.color.b * k);
    } else U.uSPc.value[i].set(0, 0, 0);
  }
}

// ───────────────────────── wet mirror pass ─────────────────────────
function renderMirror() {
  const R = G.renderer, cam = G.camera;
  cam.updateMatrixWorld();
  _v1.setFromMatrixPosition(cam.matrixWorld);           // camera world position
  if (_v1.y <= 0.05) return false;                      // camera under the mirror plane: nothing to reflect
  // reflected eye
  _v2.set(_v1.x, -_v1.y, _v1.z);
  // reflected look target
  _rot.extractRotation(cam.matrixWorld);
  _v3.set(0, 0, -1).applyMatrix4(_rot).add(_v1);
  _v3.y = -_v3.y;
  _v4.set(0, 1, 0).applyMatrix4(_rot); _v4.y = -_v4.y;  // reflected up
  mirrorCam.position.copy(_v2);
  mirrorCam.up.copy(_v4);
  mirrorCam.lookAt(_v3);
  mirrorCam.updateMatrixWorld();
  if (cam.isPerspectiveCamera) {
    // same lens, shorter far plane: whole objects past MIRROR_FAR are culled before they reach the GPU
    mirrorCam.fov = cam.fov; mirrorCam.aspect = cam.aspect; mirrorCam.zoom = cam.zoom; mirrorCam.filmGauge = cam.filmGauge;
    mirrorCam.filmOffset = cam.filmOffset; mirrorCam.view = cam.view;
    mirrorCam.near = cam.near; mirrorCam.far = Math.min(cam.far, qcfg.mirrorFar || MIRROR_FAR, PORTAL.ok ? INDOOR_MIRROR_FAR : 1e9);
    mirrorCam.updateProjectionMatrix();
  } else mirrorCam.projectionMatrix.copy(cam.projectionMatrix);
  // texture matrix: world → mirror UV (projective)
  const tm = WET.yEnvWetMat.value;
  tm.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  tm.multiply(mirrorCam.projectionMatrix).multiply(mirrorCam.matrixWorldInverse);
  // oblique near plane = the ground plane, so nothing below y = 0 is drawn
  _plane.set(UP, -0.02);
  _plane.applyMatrix4(mirrorCam.matrixWorldInverse);
  _clip.set(_plane.normal.x, _plane.normal.y, _plane.normal.z, _plane.constant);
  const pm = mirrorCam.projectionMatrix.elements;
  _q4.x = (Math.sign(_clip.x) + pm[8]) / pm[0];
  _q4.y = (Math.sign(_clip.y) + pm[9]) / pm[5];
  _q4.z = -1.0;
  _q4.w = (1.0 + pm[10]) / pm[14];
  _clip.multiplyScalar(2.0 / _clip.dot(_q4));
  pm[2] = _clip.x; pm[6] = _clip.y; pm[10] = _clip.z + 1.0 - 0.0005; pm[14] = _clip.w;
  mirrorCam.projectionMatrixInverse.copy(mirrorCam.projectionMatrix).invert();

  // render: DEFAULT layer only, no shadow-map refresh, and never sample the target we are writing
  const prevAuto = R.shadowMap.autoUpdate;
  R.shadowMap.autoUpdate = false;
  WET.yEnvWetMirror.value = placeholderTex;
  scanMirrorSkips();
  for (let i = 0; i < mirrorSkip.length; i++) { mirrorSkipVis[i] = mirrorSkip[i].visible; mirrorSkip[i].visible = false; }
  hideMirrorDyn(_v1);
  let pHid = false;
  if (PORTAL.ok) {
    // the street seen through the front glass: hide the street-furniture detail and everything the reflected portal misses
    for (let i = 0; i < mirrorDetail.length; i++) if (mirrorDetail[i].visible) { mirrorDetail[i].visible = false; mirrorDynHid.push(mirrorDetail[i]); }
    for (let i = 0; i < 4; i++) _pM[i].set(_pA[i].x, -_pA[i].y, _pA[i].z);
    if (portalPlanes(_v2, _pM)) { portalHide(); pHid = true; }
  }
  R.setRenderTarget(mirrorRT);
  R.clear();
  R.render(G.scene, mirrorCam);
  callsMirror = R.info.render.calls; trisMirror = R.info.render.triangles;
  if (pHid) portalRestore();
  for (let i = 0; i < mirrorDynHid.length; i++) mirrorDynHid[i].visible = true;
  for (let i = 0; i < mirrorSkip.length; i++) mirrorSkip[i].visible = mirrorSkipVis[i];
  R.shadowMap.autoUpdate = prevAuto;
  WET.yEnvWetMirror.value = mirrorRT.texture;
  return true;
}

// Convention for every module: object.userData.noMirror = true keeps a mesh (and its children) out of the wet mirror;
// userData.noMirror = false forces it in. Small non-emissive meshes are flagged automatically (bounding sphere).
const _sph = new THREE.Vector3();
function isGlowing(m) {
  if (!m) return false;
  if (Array.isArray(m)) return m.some(isGlowing);
  if (m.blending === THREE.AdditiveBlending || m.isMeshBasicMaterial || m.isShaderMaterial) return true;
  return !!(m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) * (m.emissiveIntensity ?? 1) > 0.05) || !!m.emissiveMap;
}
function meshRadius(o) {
  const g = o.geometry;
  if (!g.boundingSphere) g.computeBoundingSphere();
  if (!g.boundingSphere || !isFinite(g.boundingSphere.radius)) return 1e9;
  o.getWorldScale(_sph);
  return g.boundingSphere.radius * Math.max(_sph.x, _sph.y, _sph.z);
}
function scanMirrorSkips() {
  if (G.frame < mirrorScanAt) return;
  mirrorScanAt = G.frame + 90; // vehicles / props appear at runtime: rescan every ~1.5 s (a few thousand nodes, cheap)
  mirrorSkip.length = 0; mirrorDetail.length = 0; mirrorDyn.length = 0; mirrorDynR.length = 0; shadowCand.length = 0; shadowCandR.length = 0;
  const small = qcfg.mirrorSmall || MIRROR_SMALL, dynMax = qcfg.mirrorDynMax || 0, skipNames = qcfg.mirrorSkipNames || null;
  const walk = (o, inherited) => {
    if (o === sky || o === rain || o === splash) return;
    let skip = inherited;
    const f = o.userData && o.userData.noMirror;
    // shadow casters: small non-instanced meshes cast only near the camera (userData.keepShadow = true opts out)
    if (o.isMesh && o.geometry && !o.isInstancedMesh && !o.isSkinnedMesh && (o.castShadow || o.userData.ykShadowCand) && !o.userData.keepShadow) {
      const r = meshRadius(o);
      if (r < SHADOW_CAND_R) { o.userData.ykShadowCand = true; shadowCand.push(o); shadowCandR.push(r); }
    }
    if (f === true) skip = true; else if (f === false) skip = false;
    else if (!inherited && skipNames && o.name && skipNames.test(o.name)) skip = true;
    else if (!inherited && o.isMesh && o.name && MIRROR_DETAIL.test(o.name)) { mirrorDetail.push(o); return; }
    else if (!inherited && o.isMesh && o.geometry && (o.layers.mask & 1) && !isGlowing(o.material)) {
      const r = meshRadius(o);
      if (o.isInstancedMesh ? r < MIRROR_SMALL_INST * small / MIRROR_SMALL : (r < small && !o.isSkinnedMesh)) skip = true;
      else if (!o.isInstancedMesh && r < dynMax) { mirrorDyn.push(o); mirrorDynR.push(r); }
    }
    if (skip && !inherited) { mirrorSkip.push(o); return; } // hiding the parent hides the subtree
    for (let i = 0; i < o.children.length; i++) walk(o.children[i], skip);
  };
  walk(G.scene, false);
}

// Mid-size non-glowing meshes whose radius is under mirrorDynK × distance add nothing visible to a blurred, rippled
// reflection: hide them for the mirror pass only.
function hideMirrorDyn(camPos) {
  mirrorDynHid.length = 0;
  const fx = G.fx;
  if (camPos.y > (qcfg.mirrorDetailY || 1e9) || (fx && G.mode === 'play' && G.modal !== 'photo' && fx.speed > (qcfg.mirrorDetailSpeed || 9))) {
    for (let i = 0; i < mirrorDetail.length; i++) if (mirrorDetail[i].visible) { mirrorDetail[i].visible = false; mirrorDynHid.push(mirrorDetail[i]); }
  }
  const k = qcfg.mirrorDynK || 0;
  if (!k) return;
  const k2 = k * k;
  for (let i = 0; i < mirrorDyn.length; i++) {
    const o = mirrorDyn[i];
    if (!o.visible) continue;
    const bs = o.geometry.boundingSphere;
    _sph.copy(bs.center).applyMatrix4(o.matrixWorld);
    const r = mirrorDynR[i];
    if (r * r < _sph.distanceToSquared(camPos) * k2) { o.visible = false; mirrorDynHid.push(o); }
  }
}

// Small shadow casters only cast within a radius that grows with their size (they vanish into the soft map further out).
function cullShadowCasters() {
  const near = qcfg.shadowNear || 0;
  if (!near) { for (let i = 0; i < shadowCand.length; i++) shadowCand[i].castShadow = true; return; }
  const cp = G.camera.position, k = qcfg.shadowK || 20;
  for (let i = 0; i < shadowCand.length; i++) {
    const o = shadowCand[i], bs = o.geometry.boundingSphere;
    if (!bs) continue;
    _sph.copy(bs.center).applyMatrix4(o.matrixWorld);
    const lim = near + shadowCandR[i] * k;
    o.castShadow = _sph.distanceToSquared(cp) < lim * lim;
  }
}

// ── round 3: indoor portal culling ──
// Standing inside a street-level room the city is only seen through the front (glass + doorway). Every mesh outside the
// room whose world bounding sphere misses the "portal frustum" (eye → the front-wall rectangle) is hidden for the main
// pass; the mirror pass uses the reflected eye and the reflected rectangle (what the wet street through the glass shows).
// Upper rooms (glass all round) and custom rooms (tower) are never portal-culled. userData.noPortalCull = true opts out.
const PORTAL = { room: null, ok: false, list: [], scanAt: -1, hid: [], n: 0, tested: 0 };
const _pA = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const _pM = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const _pPl = [new THREE.Plane(), new THREE.Plane(), new THREE.Plane(), new THREE.Plane(), new THREE.Plane()];
const _pN = new THREE.Vector3(), _pC = new THREE.Vector3(), _pProbe = new THREE.Vector3(), _pE = new THREE.Vector3();
const _pBox = { x0: 0, x1: 0, y0: 0, y1: 0, z0: 0, z1: 0 };
function portalRoom(r) {
  if (!r || r.upper || (r.y ?? 0.15) > 1 || !r.door || (r.data && r.data.custom) || !r.shell) return false;
  const d = r.door, nl = Math.hypot(d.nx || 0, d.nz || 0);
  if (!(nl > 0.5) || !Number.isFinite(d.x) || !Number.isFinite(d.z)) return false;
  return true;
}
/** Front-wall rectangle of room r (world corners in _pA, outward normal in _pN). */
function portalRect(r) {
  const d = r.door, nl = Math.hypot(d.nx, d.nz), nx = d.nx / nl, nz = d.nz / nl, tx = -nz, tz = nx;
  let s0 = 1e9, s1 = -1e9;
  for (let i = 0; i < 4; i++) { // the four corners (no per-frame arrays)
    const x = i & 1 ? r.x1 : r.x0, z = i & 2 ? r.z1 : r.z0, s = (x - d.x) * tx + (z - d.z) * tz;
    if (s < s0) s0 = s; if (s > s1) s1 = s;
  }
  s0 -= 0.45; s1 += 0.45;
  const y = r.y ?? 0.15, y0 = y - 0.35, y1 = y + (r.h ?? 2.9) + 0.7, fx = d.x + nx * 0.05, fz = d.z + nz * 0.05;
  _pA[0].set(fx + tx * s0, y0, fz + tz * s0); _pA[1].set(fx + tx * s1, y0, fz + tz * s1);
  _pA[2].set(fx + tx * s1, y1, fz + tz * s1); _pA[3].set(fx + tx * s0, y1, fz + tz * s0);
  _pN.set(nx, 0, nz);
  _pBox.x0 = r.x0 - 1; _pBox.x1 = r.x1 + 1; _pBox.z0 = r.z0 - 1; _pBox.z1 = r.z1 + 1; _pBox.y0 = y - 1; _pBox.y1 = y + (r.h ?? 2.9) + 1;
}
/** Build the 5 portal planes for eye e through corners c[0..3] (facade normal _pN). False when degenerate. */
function portalPlanes(e, c) {
  _pC.copy(c[0]).add(c[1]).add(c[2]).add(c[3]).multiplyScalar(0.25);
  const dist = _pN.dot(_pE.copy(_pC).sub(e));
  if (dist < 0.08) return false;                           // eye on / in front of the facade plane: no culling
  _pProbe.copy(_pC).addScaledVector(_pN, 20);
  for (let i = 0; i < 4; i++) {
    const pl = _pPl[i];
    pl.setFromCoplanarPoints(e, c[i], c[(i + 1) & 3]);
    if (pl.distanceToPoint(_pProbe) < 0) pl.negate();
  }
  _pPl[4].setFromNormalAndCoplanarPoint(_pN, _pC);
  return true;
}
function portalScan() {
  PORTAL.list.length = 0;
  const walk = o => {
    if (o === sky || o === rain || o === splash || o.isLight || o.isCamera) return;
    if (o.userData && o.userData.noPortalCull) return;
    if ((o.isMesh || o.isPoints || o.isLine) && o.geometry && o.frustumCulled && !o.isInstancedMesh && !o.isSkinnedMesh) {
      const g = o.geometry;
      if (!g.boundingSphere) g.computeBoundingSphere();
      if (g.boundingSphere && isFinite(g.boundingSphere.radius) && g.boundingSphere.radius < 420) PORTAL.list.push(o);
    }
    for (let i = 0; i < o.children.length; i++) walk(o.children[i]);
  };
  walk(G.scene);
}
const _pS = new THREE.Vector3();
/** Hide every listed mesh outside the room box and outside the current portal planes (restored by portalRestore). */
function portalHide() {
  const L = PORTAL.list, B = _pBox;
  let tested = 0;
  for (let i = 0; i < L.length; i++) {
    const o = L[i];
    if (!o.visible) continue;
    const bs = o.geometry.boundingSphere;
    _pS.copy(bs.center).applyMatrix4(o.matrixWorld);
    const e = o.matrixWorld.elements;
    const sc = Math.sqrt(Math.max(e[0] * e[0] + e[1] * e[1] + e[2] * e[2], e[4] * e[4] + e[5] * e[5] + e[6] * e[6], e[8] * e[8] + e[9] * e[9] + e[10] * e[10]));
    const rad = bs.radius * sc + 0.6;
    tested++;
    // touches the room box (expanded): always kept
    const dx = Math.max(B.x0 - _pS.x, 0, _pS.x - B.x1), dy = Math.max(B.y0 - _pS.y, 0, _pS.y - B.y1), dz = Math.max(B.z0 - _pS.z, 0, _pS.z - B.z1);
    if (dx * dx + dy * dy + dz * dz <= rad * rad) continue;
    let inside = true;
    for (let k = 0; k < 5; k++) if (_pPl[k].distanceToPoint(_pS) < -rad) { inside = false; break; }
    if (inside) continue;
    o.visible = false; PORTAL.hid.push(o);
  }
  PORTAL.tested = tested;
}
function portalRestore() {
  const H = PORTAL.hid;
  for (let i = 0; i < H.length; i++) H[i].visible = true;
  PORTAL.n = Math.max(PORTAL.n, H.length);
  H.length = 0;
}
/** Per frame: is the camera inside a portal-cullable room? Sets PORTAL.ok and the room rectangle. */
function portalUpdate() {
  const r = G.env.indoor;
  const ok = !!r && portalRoom(r) && G.mode !== 'title';
  if (!ok) { PORTAL.ok = false; PORTAL.room = null; return; }
  if (r !== PORTAL.room || G.frame >= PORTAL.scanAt) { PORTAL.room = r; PORTAL.scanAt = G.frame + 120; portalScan(); }
  portalRect(r);
  PORTAL.n = 0;
  PORTAL.ok = true;
}

/** Debug / test numbers (dynamic resolution, mirror skips). */
export function stats() {
  return { ratio: +currentRatio().toFixed(3), baseRatio: +baseRatio.toFixed(3), gov, resStep, mirrorFresh, mirrorRate: +(mirrorFreshN / Math.max(1, renderN)).toFixed(2), shadowRate: +(shadowN / Math.max(1, renderN)).toFixed(2), frameAvg: +frameAvg.toFixed(2), upHold: dynUpHold,
    mirrorSkip: mirrorSkip.length, mirrorDyn: mirrorDyn.length, mirrorDynHid: mirrorDynHid.length, shadowCand: shadowCand.length,
    callsMirror, trisMirror, portal: PORTAL.ok ? PORTAL.room.id : null, portalList: PORTAL.list.length, portalHid: PORTAL.n, level: G.quality.level, manual: manualQ, autoSteps, autoLast, maxSteps: dynMaxSteps(), buf: G.renderer ? G.renderer.getDrawingBufferSize(_sz).toArray() : null };
}

/** Debug: estimated cost per pass, grouped by the nearest named ancestor (frustum tests only, ignores occlusion).
 * Returns {main, mirror, shadow}: each {calls, tris, top: [[name, calls, tris], …]}. Allocates: tests only. */
export function costReport(n = 12) {
  const fr = new THREE.Frustum(), m4 = new THREE.Matrix4();
  const skip = new Set(mirrorSkip), dynHid = new Set();
  const cp = new THREE.Vector3().setFromMatrixPosition(G.camera.matrixWorld);
  const k = qcfg.mirrorDynK || 0;
  mirrorDyn.forEach((o, i) => { const c = o.geometry.boundingSphere.center.clone().applyMatrix4(o.matrixWorld); if (k && mirrorDynR[i] < c.distanceTo(cp) * k) dynHid.add(o); });
  const passes = {};
  const run = (key, cam, test) => {
    cam.updateMatrixWorld();
    fr.setFromProjectionMatrix(m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const by = new Map(); let calls = 0, tris = 0;
    const walk = (o, name, hidden) => {
      if (!o.visible || o === sky) return;
      if (key === 'mirror' && (skip.has(o) || dynHid.has(o))) hidden = true;
      if (o.name) name = o.name;
      if (!hidden && (o.isMesh || o.isPoints || o.isLine) && test(o) && (!o.frustumCulled || fr.intersectsObject(o))) {
        const g = o.geometry, cnt = g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0);
        let t = Math.min(cnt, g.drawRange.count) / 3;
        if (o.isInstancedMesh) t *= o.count; else if (g.isInstancedBufferGeometry) t *= g.instanceCount;
        const ng = Array.isArray(o.material) ? Math.max(1, g.groups.length) : 1;
        calls += ng; tris += t;
        const e = by.get(name) || [name, 0, 0]; e[1] += ng; e[2] += t; by.set(name, e);
      }
      for (const c of o.children) walk(c, name, hidden);
    };
    walk(G.scene, 'scene', false);
    passes[key] = { calls, tris: Math.round(tris), top: [...by.values()].sort((a, b) => b[2] - a[2]).slice(0, n).map(e => [e[0], e[1], Math.round(e[2])]) };
  };
  run('main', G.camera, o => true);
  if (WET.yEnvWetMirrorOn.value) run('mirror', mirrorCam, o => (o.layers.mask & 1) === 1);
  if (sun.castShadow) run('shadow', sun.shadow.camera, o => o.castShadow && (o.layers.mask & G.camera.layers.mask));
  return passes;
}

// Shadow map refresh policy (round 3.1): every frame while the camera moves faster than SHADOW_MOVE per frame (running,
// driving) or turns fast; otherwise every second frame, preferably on the frames whose wet mirror was reused, so a
// still or walking camera pays for one of the two extra scene passes per frame, not both. A skipped frame keeps the
// whole map and its matrices from the frame it was drawn (consistent); only moving casters lag one frame.
const SHADOW_MOVE = 0.05, SHADOW_TURN = 0.9994;    // metres per frame; quaternion |dot| (~4°)
let shadowAge = 0;
function shadowNeedsUpdate(mirrorNew) {
  if (!sun.castShadow) { shadowValid = false; return false; }
  const cam = G.camera;
  shadowFrame++; shadowAge++;
  const big = !shadowValid || cam.position.distanceToSquared(_shPos) > SHADOW_MOVE * SHADOW_MOVE * shadowAge * shadowAge ||
    Math.abs(cam.quaternion.dot(_shQ)) < SHADOW_TURN || _lightDir.dot(_shSun) < 0.999985;
  if (!big && !(shadowAge >= 2 || (shadowAge === 1 && !mirrorNew))) return false;
  // round 3: inside a street room the outside is seen only through the front. The map is frozen at night (moonlight
  // shadows are faint) and refreshed every INDOOR_SHADOW_EVERY frames by day (those frames skip portal culling).
  if (PORTAL.ok && shadowValid) {
    if (G.env.night > 0.6 || shadowFrame % INDOOR_SHADOW_EVERY) return false;
  }
  _shPos.copy(cam.position); _shQ.copy(cam.quaternion); _shSun.copy(_lightDir);
  shadowValid = true; shadowAge = 0; shadowN++;
  return true;
}

// Wet-mirror reuse (round 3.1): the mirror texture and its world → UV matrix stay valid together, so the previous
// frame's mirror can be shown again when the camera has barely moved (a pure turn changes nothing in a planar
// reflection but the edges, so turns are allowed up to ~1°). At most one reuse in a row: the mirror is redrawn at least
// every other frame, every frame while the camera travels faster than MIRROR_MOVE per frame (running, driving).
// G.quality.mirrorEvery = 1 forces a redraw every frame (tests).
const MIRROR_MOVE = 0.05, MIRROR_TURN = 0.99996;
let mirrorOk = false, mirrorAge = 0, mirrorFresh = false, mirrorPortal = false, renderN = 0, mirrorFreshN = 0, shadowN = 0;
const _mrPos = new THREE.Vector3(), _mrQ = new THREE.Quaternion();
function mirrorReusable() {
  if (!mirrorOk || mirrorAge >= 1 || G.quality.mirrorEvery === 1 || PORTAL.ok !== mirrorPortal) return false;
  const cam = G.camera;
  return cam.position.distanceToSquared(_mrPos) < MIRROR_MOVE * MIRROR_MOVE && Math.abs(cam.quaternion.dot(_mrQ)) > MIRROR_TURN;
}

// ───────────────────────── render ─────────────────────────
/** Draw the frame (mirror pass + post-processing). Called by main.js once per frame. */
export function render() {
  const R = G.renderer;
  if (!inited) { R.render(G.scene, G.camera); return; }
  R.info.reset();
  dynamicResolution();
  sky.position.copy(G.camera.position);
  rainU.uCam.value.copy(G.camera.position).addScaledVector(_fwd, 6);
  updateRoomMask();
  portalUpdate();
  R.setClearColor(G.env.fogColor, 1);
  R.shadowMap.autoUpdate = false;
  R.shadowMap.needsUpdate = false;

  // (a camera higher than the mirror's draw distance would reflect nothing: skip the pass)
  const wantMirror = G.quality.reflections !== false && qcfg.mirror && G.env.wet > 0.05 && G.camera.position.y < (qcfg.mirrorFar || MIRROR_FAR);
  let mirrored = false;
  renderN++;
  mirrorFresh = false;
  if (wantMirror) {
    if (mirrorReusable()) { mirrored = true; mirrorAge++; }
    else if ((mirrored = renderMirror())) { mirrorFresh = true; mirrorFreshN++; mirrorAge = 0; mirrorOk = true; _mrPos.copy(G.camera.position); _mrQ.copy(G.camera.quaternion); mirrorPortal = PORTAL.ok; }
  }
  if (!mirrored) mirrorOk = false;
  WET.yEnvWetMirrorOn.value = mirrored ? 1 : 0;
  if (!mirrored) { WET.yEnvWetMirror.value = placeholderTex; callsMirror = trisMirror = 0; }
  R.shadowMap.needsUpdate = shadowNeedsUpdate(mirrorFresh);
  if (R.shadowMap.needsUpdate) { if (!mirrorFresh) scanMirrorSkips(); cullShadowCasters(); }

  // main pass: portal culling inside street rooms (not on the frames that refresh the shadow map)
  let pHid = false;
  if (PORTAL.ok && !R.shadowMap.needsUpdate) {
    G.camera.updateMatrixWorld();
    _v1.setFromMatrixPosition(G.camera.matrixWorld);
    if (portalPlanes(_v1, _pA)) { portalHide(); pHid = true; }
  }
  if (G.quality.bloom === false) {
    R.setRenderTarget(null);
    R.render(G.scene, G.camera);
    if (pHid) portalRestore();
    return;
  }
  R.setRenderTarget(sceneRT);
  R.clear();
  R.render(G.scene, G.camera);
  if (pHid) portalRestore();
  const night = G.env.night;
  updateSpeedFx();
  // inside a bright room (white walls, strip lights) the bloom would veil the whole picture: ease it down by room kind
  const inRoom = G.env.indoor, inK = inRoom ? (INDOOR_BRIGHT[inRoom.kind] !== undefined ? INDOOR_BRIGHT[inRoom.kind] : 0.5) : 0;
  indoorK += (inK - indoorK) * 0.08;
  bloomPass.strength = (lerp(0.32, 0.40, night) + G.env.rain * 0.04 + speedBoost * 0.12) * (1 - 0.65 * indoorK);
  bloomPass.radius = 0.5 + G.env.rain * 0.08;
  bloomPass.threshold = lerp(1.15, 1.12, night) + 0.4 * indoorK;
  bloomPass.render(R, null, sceneRT, 0, false);
  const gu = gradePass.uniforms;
  gu.uTime.value = fxTime;
  gu.uGrade.value = lerp(0.35, 1.0, night);
  gu.uSat.value = lerp(1.02, 1.08, night);
  gu.uGrain.value = lerp(0.025, 0.045, night);
  gu.uSpeedFx.value = speedAmt;
  gu.uBoostFx.value = speedBoost;
  gu.tBloom.value = bloomPass.renderTargetsHorizontal[0].texture;
  gradePass.renderToScreen = true;
  gradePass.render(R, null, sceneRT, 0, false);
}

// Speed effect amounts (G.fx written by vehicles.js). Eased with wall-clock time so it also settles in photo mode.
let speedAmt = 0, speedBoost = 0, speedLast = 0;
function updateSpeedFx() {
  const now = performance.now();
  const dt = G.smoke ? 1 / 60 : clamp((now - speedLast) / 1000, 0, 0.1); speedLast = now;
  const fx = G.fx || null;
  const on = fx && G.mode === 'play' && G.modal !== 'photo' && G.quality.level !== 'low';
  const sp = on ? clamp(+fx.speed || 0, 0, 1) : 0, bo = on ? clamp(+fx.boost || 0, 0, 1) : 0;
  const tgt = clamp(smoothstep(0.4, 1.0, sp) * 0.65 + bo * 0.35 * smoothstep(0.15, 0.5, sp), 0, 1);
  speedAmt = damp(speedAmt, tgt, tgt > speedAmt ? 4 : 2.5, dt);
  speedBoost = damp(speedBoost, bo, bo > speedBoost ? 6 : 2.5, dt);
  if (!on && G.modal === 'photo') speedAmt = speedBoost = 0;
  if (speedAmt < 0.003) speedAmt = 0;
  if (speedBoost < 0.003) speedBoost = 0;
}

// ── round 3.1: resolution governor ──
// The render size is baseRatio × gov, gov in [GOV_MIN, 1] (baseRatio = the level's pixel-ratio cap, ≤ 1.5 and ≤ maxMP).
// It holds the loop's frame interval (G.paceMs from main.js: 16.7 ms at the 60 fps cap) by small steps with hysteresis:
// down 5 % (10 % when far too slow) after ~1 s of slow frames, up 5 % after upHold seconds of good ones (upHold doubles
// when a raise turns slow again within 20 s: no pumping). Every change waits ≥ 1.2 s and skips the resize hitch.
// The HUD is DOM, so it stays sharp. The feature step-down (autoQuality) only runs while gov sits at its floor.
const GOV_STEP = 0.05, GOV_MIN = { high: 0.7, medium: 0.7, low: 0.6 };
let gov = 1, govLastChange = -1e9;
function govMin() { return GOV_MIN[G.quality.level] || 0.7; }
function govSteps(g) { return Math.round((1 - g) / GOV_STEP); }
function dynMaxSteps() { return govSteps(govMin()); }

// Only wall-clock frame times from the real requestAnimationFrame loop get here: smoke runs (T.step) never adapt.
function dynamicResolution() {
  const now = performance.now();
  const ft = now - lastNow; lastNow = now;
  if (G.smoke) return;
  if (G.quality.govHold) { if (gov !== 1) { gov = 1; resStep = 0; applyRatio(); } return; }
  // hidden tab, pause, title, or a stall long enough that main.js clamped dt: not a measurement
  if (G.mode !== 'play' || (typeof document !== 'undefined' && document.hidden) || !(ft > 0) || ft > 250) {
    if (ft > 250) { autoSum = autoN = 0; }
    return;
  }
  if (!autoSettleUntil) autoSettleUntil = now + AUTO_SETTLE * 1000; // the first seconds after boot compile shaders
  const tgt = Math.max(1000 / 60, +G.paceMs || 0);
  frameAvg += (ft - frameAvg) * 0.06;
  const s = ft / 1000;
  // slow: the average frame is 12 % over the target. good: within 5 % of it (the display's vsync or the fps cap)
  if (frameAvg > tgt * 1.12) { dynSlow += s; dynFast = 0; }
  else if (frameAvg < tgt * 1.05) { dynFast += s; dynSlow = Math.max(0, dynSlow - s); }
  else { dynSlow = Math.max(0, dynSlow - s * 0.5); dynFast = Math.max(0, dynFast - s * 0.5); }
  const gMin = govMin();
  if (now > autoSettleUntil && now - govLastChange > 1200) {
    if (dynSlow > 1.0 && gov > gMin + 1e-6) {
      const step = frameAvg > tgt * 1.6 ? GOV_STEP * 2 : GOV_STEP;
      gov = Math.max(gMin, +(gov - step).toFixed(3));
      // a raise that turned slow again within 20 s was a mistake: wait twice as long before the next try
      if (now - dynLastRaise < 20000) dynUpHold = Math.min(dynUpHold * 2, 240);
      govChanged(now, tgt);
      return;
    } else if (dynFast > dynUpHold && gov < 1 - 1e-6) {
      gov = Math.min(1, +(gov + GOV_STEP).toFixed(3));
      dynLastRaise = now;
      govChanged(now, tgt);
      return;
    }
  }
  autoQuality(now, ft, tgt);
}
function govChanged(now, tgt) {
  resStep = govSteps(gov); dynSlow = dynFast = 0; frameAvg = tgt; govLastChange = now;
  applyRatio();
  autoSettleUntil = now + 1000; autoSum = autoN = 0; // a resize reallocates targets: one hitch, not a measurement
}

// Step high → medium → low (once each, never back up) when real play stays 50 % over the frame target (25 ms at the
// 60 fps cap) for 4 s with the governor already at its floor. Never when the player picked a level by hand.
function autoQuality(now, ft, tgt) {
  if (manualQ || G.mode !== 'play' || now < autoSettleUntil || gov > govMin() + 1e-6) { autoSum = autoN = 0; return; }
  autoSum += ft; autoN++;
  if (autoSum < AUTO_WINDOW * 1000) return;
  const avg = autoSum / autoN;
  autoSum = autoN = 0;
  if (avg <= Math.max(AUTO_SLOW_MS, tgt * 1.5)) return;
  const i = QUALITY_ORDER.indexOf(G.quality.level);
  if (i <= 0) return;
  const next = QUALITY_ORDER[i - 1], prevRatio = currentRatio();
  applyQuality(next);
  // keep roughly the resolution we had (the floor) rather than jumping back to full size; the governor raises it
  gov = clamp(prevRatio / Math.max(1e-3, baseRatio), govMin(), 1);
  gov = Math.round(gov / GOV_STEP) * GOV_STEP;
  resStep = govSteps(gov);
  if (gov < 1) applyRatio();
  autoSteps++; autoLast = `${next} @ ${avg.toFixed(1)} ms`;
  G.quality.auto = next;
  if (G.toast) G.toast(`Graphics lowered to ${next} · 画質を自動調整`, 'For a smoother frame rate · change it in the pause menu (Esc)', 4200);
}

function capRatio(r) { return Math.max(0.5, Math.min(r, Math.sqrt((qcfg.maxMP || 2.6e6) / Math.max(1, viewW * viewH)))); }
function currentRatio() { return Math.max(0.35, baseRatio * gov); }

function applyRatio() {
  const R = G.renderer;
  R.setPixelRatio(currentRatio());
  R.setSize(viewW, viewH, false);
  resizeTargets();
}

function resizeTargets() {
  if (!sceneRT) return;
  G.renderer.getDrawingBufferSize(_sz);
  const w = Math.max(2, _sz.x), h = Math.max(2, _sz.y);
  sceneRT.setSize(w, h);
  mirrorRT.setSize(Math.max(2, Math.round(w * qcfg.mirrorScale)), Math.max(2, Math.round(h * qcfg.mirrorScale)));
  mirrorOk = false; shadowValid = false;
  bloomPass.setSize(Math.round(w * qcfg.bloomScale), Math.round(h * qcfg.bloomScale));
  gradePass.uniforms.uRes.value.set(w, h);
}

/** Called by main.js after it set the renderer size / pixel ratio. */
export function resize(w, h) {
  viewW = w || viewW; viewH = h || viewH;
  if (!G.renderer) return;
  baseRatio = capRatio(G.renderer.getPixelRatio());
  const r = currentRatio();
  if (Math.abs(r - G.renderer.getPixelRatio()) > 1e-3) { G.renderer.setPixelRatio(r); G.renderer.setSize(viewW, viewH, false); }
  resizeTargets();
}

/** Jump the clock (0..24). */
export function setTime(hour) {
  G.clock.hour = ((hour % 24) + 24) % 24;
  if (inited) update(0);
}

/** Set rain intensity 0..1 (held for about five minutes, then the weather drifts again). */
export function setWeather(r) {
  const v = clamp(+r || 0, 0, 1);
  G.env.rain = v; W.target = v; W.locked = 300; W.cloud = clamp(0.38 + v * 0.9, 0, 1);
  if (v > 0.05) G.env.wet = Math.max(G.env.wet, 0.55 + v * 0.4);
}

/** 'low' | 'medium' | 'high': sets G.quality fields and adapts targets, shadow map, rain density.
 * A call from outside after init (the title / pause buttons, a stored preference) counts as the player's own pick:
 * the automatic step-down then leaves the quality alone for the rest of the session. */
export function setQuality(level) {
  if (inited) manualQ = true;
  applyQuality(level);
}

function applyQuality(level) {
  if (!QUALITY[level]) level = 'high';
  mirrorScanAt = -1; // skip radius depends on the level: rescan
  autoSettleUntil = performance.now() + AUTO_SETTLE * 1000; autoSum = autoN = 0;
  qcfg = QUALITY[level];
  const Q = G.quality;
  Q.level = level;
  Q.reflections = qcfg.mirror;
  Q.bloom = true;
  Q.shadows = qcfg.shadows;
  Q.density = qcfg.density;
  if (!sun) return; // called before init (pickInitialQuality): init reads qcfg
  if (sun.shadow.mapSize.x !== qcfg.shadowMap) {
    sun.shadow.mapSize.set(qcfg.shadowMap, qcfg.shadowMap);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  if (sceneRT && sceneRT.samples !== qcfg.samples) { sceneRT.samples = qcfg.samples; sceneRT.dispose(); }
  const R = G.renderer;
  if (R) {
    baseRatio = capRatio(Math.min(devicePixelRatio || 1, level === 'low' ? 1 : 1.5));
    resStep = 0; gov = 1; dynSlow = dynFast = 0; dynUpHold = 4; frameAvg = 16;
    if (viewW && viewH) { R.setPixelRatio(baseRatio); R.setSize(viewW, viewH, false); }
    resizeTargets();
  }
}
