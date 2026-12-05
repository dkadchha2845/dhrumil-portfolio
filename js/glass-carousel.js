/* ------------------------------------------------------------
   Liquid-glass carousel: vanilla port of the React
   LiquidGlassCarousel (three.js + GSAP).

   An endless row of image panels is drawn into a render target, then a
   full-screen lens pass bends the middle of it: tangential rim warp,
   chromatic dispersion, a soft glow and a shimmering ring. Click a side
   panel to bring it to the centre; click the centre panel to focus it
   (the rest drop away, the lens clears); click it again to open.

   Site additions on top of the original:
   - continuous auto-drift (Orbit pace) that slows over a panel and pauses on drag, focus and keyboard use,
     then resumes after a short idle;
   - vertical wheel and vertical swipes scroll the page, while horizontal
     ones move the row (the row sits inside a scrolling page);
   - frame-rate independent easing, sRGB-correct output and a half-float
     buffer (the original output linear colour, so images came out too dark);
   - wall-clock failsafes on the entry and focus timelines.
------------------------------------------------------------ */
import * as THREE from "three";

const LENS_DEFAULTS = {
  sizeX: 0.565, sizeY: 1, posX: 0.5, posY: 0.5, rotation: 65, spin: 0, zoom: 0,
  dispersion: 11, blur: 0, glow: 4.2, whiteGlow: 0.24, novaSize: 12, blueRing: 6,
  ringRadius: 0.49, ringWidth: 0.014, shimmer: true, shimmerFreq: 12, shimmerSpeed: 3.5,
  shimmerDepth: 0.12, rimStart: 0.578, rimTangential: 0.6, rimInward: 0, rimFreq1: 2,
  rimFreq2: 1, ringColor: "#009dff", rimLine: 1.4, rimLinePos: 0.488, rimLineWidth: 0.003,
  vignette: 0, vignetteSize: 0.3, samples: 16,
};

const FOCUS = {
  cardDuration: 0.7, focusDuration: 0.9, cardEase: "power4.out", focusEase: "power3.out",
  stagger: 0.06, dropDist: 1.4, centerScale: 1.18, lensFade: 0.85,
};

const ENTRY = {
  delay: 0.2, startH: 80, riseDuration: 1.0, stagger: 0.07, riseEase: "power3.out",
  fromBelow: 0.9, growDelay: 0.25, growDuration: 2.15, growEase: "expo.inOut",
  growStagger: 0.085, lensBloom: 1.4, lensBloomEase: "power2.inOut",
};

const LENS_VERTEX = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const LENS_FRAGMENT = /* glsl */ `
#define PI 3.14159265
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uRes;
uniform vec2 uCenter;
uniform float uSizeX;
uniform float uSizeY;
uniform float uAspect;
uniform float uZoom;
uniform float uDispersion;
uniform float uBlur;
uniform float uGlow;
uniform float uWhiteGlow;
uniform float uNovaSize;
uniform float uBlueRing;
uniform float uRingRadius;
uniform float uRingWidth;
uniform float uShimmer;
uniform float uShimmerFreq;
uniform float uShimmerSpeed;
uniform float uShimmerDepth;
uniform float uTime;
uniform float uRimStart;
uniform float uRimTangential;
uniform float uRimInward;
uniform float uRimFreq1;
uniform float uRimFreq2;
uniform vec3 uBlueColor;
uniform float uRimLine;
uniform float uRimLinePos;
uniform float uRimLineWidth;
uniform float uVignette;
uniform float uVignetteSize;
uniform float uShape;
uniform float uSquareRound;
uniform float uRotation;
uniform int uSamples;

const int MAX_SAMPLES = 16;

float sdRoundBox(vec2 p, vec2 b, float r){
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

vec3 discLens(vec2 center, float aspectCorrect, out float outA) {
  vec2 p = (vUv - center);
  p.x *= aspectCorrect;
  float ca = cos(uRotation), sa = sin(uRotation);
  p = mat2(ca, -sa, sa, ca) * p;
  vec2 halfSize = vec2(uSizeX, uSizeY);
  float dist = length(p / halfSize);
  outA = 0.0;

  float maskND;
  if (uShape > 0.5) {
    float corner = min(uSizeX, uSizeY) * clamp(uSquareRound, 0.0, 1.0);
    float sd = sdRoundBox(p, halfSize, corner);
    maskND = 1.0 + sd / min(uSizeX, uSizeY);
  } else {
    maskND = dist;
  }
  if (maskND > 1.0) return vec3(0.0);

  float shapeND = clamp(maskND, 0.0, 1.0);
  float nd = clamp(dist, 0.0, 1.0);
  vec2 offset = vUv - center;
  vec2 radialDir = normalize(offset + 1e-6);
  vec2 tangentDir = vec2(-radialDir.y, radialDir.x);
  float angle = atan(p.y, p.x);

  float pull = uZoom * 0.30 * (nd * nd);
  float rimStrength = smoothstep(uRimStart, 1.0, nd);
  float fluidWave = sin(angle * uRimFreq1) * 0.55 + sin(angle * uRimFreq2) * 0.25;
  float rScreen = (uSizeX + uSizeY) * 0.5;
  vec2 rimOff = tangentDir * fluidWave * rimStrength * rScreen * uRimTangential;
  vec2 rimPull = -radialDir * rimStrength * rScreen * uRimInward;

  vec2 baseUV = center + offset * (1.0 - pull) + rimOff + rimPull;

  float rimMask = smoothstep(0.55, 1.0, nd);
  vec2 dispDir = offset * uDispersion * 0.004 * rimMask;
  int N = uSamples;
  if (N < 2) N = 2;
  if (N > MAX_SAMPLES) N = MAX_SAMPLES;
  vec3 col = vec3(0.0);
  vec3 caW = vec3(0.0);
  for (int i = 0; i < MAX_SAMPLES; i++) {
    if (i >= N) break;
    float t = float(i) / float(N - 1);
    vec2 sUV = baseUV + dispDir * (t - 0.5);
    vec3 s = texture2D(uTex, sUV).rgb;
    vec3 w = vec3(
      exp(-pow((t - 0.00) / 0.38, 2.0)),
      exp(-pow((t - 0.50) / 0.38, 2.0)),
      exp(-pow((t - 1.00) / 0.38, 2.0))
    );
    col += s * w;
    caW += w;
  }
  col /= max(caW, vec3(0.001));

  float blurFade = 1.0 - smoothstep(0.72, 0.98, nd);
  if (uBlur > 0.01 && blurFade > 0.01) {
    vec2 blurRad = vec2(uBlur) / uRes * blurFade;
    vec3 bcol = vec3(0.0);
    float btw = 0.0;
    for (float a = 0.0; a < PI * 2.0; a += PI * 2.0 / 6.0) {
      for (float rr = 0.4; rr <= 1.001; rr += 0.3) {
        vec2 o = vec2(cos(a), sin(a)) * blurRad * rr;
        float w = 1.0 - rr * 0.38;
        bcol += texture2D(uTex, baseUV + o).rgb * w;
        btw += w;
      }
    }
    col = mix(bcol / btw, col, rimMask);
  }

  col *= mix(0.91, 1.0, smoothstep(0.0, 0.38, shapeND));

  float r2 = shapeND * shapeND * 0.25;
  float gs = max(uNovaSize * uGlow * 0.003, 0.004);
  float nova = exp(-r2 / gs) + exp(-r2 / (gs * 7.0)) * 0.18;
  nova *= uWhiteGlow * (uGlow / 17.0) * 1.15;
  col += vec3(nova);

  float dC = shapeND * 0.5;
  float tR = clamp(uRingRadius, 0.1, 0.49);
  float rW = max(uRingWidth, 0.003);
  float ring = exp(-pow((dC - tR) / rW, 2.0));
  ring *= uBlueRing * (uGlow / 17.0) * 1.8;
  if (uShimmer > 0.5) ring *= sin(angle * uShimmerFreq + uTime * uShimmerSpeed) * uShimmerDepth + (1.0 - uShimmerDepth);
  float ringAura = exp(-pow((dC - tR) / (rW * 6.0), 2.0)) * 0.28 * uBlueRing * (uGlow / 17.0);
  col += uBlueColor * (ring + ringAura);
  col += vec3(exp(-pow((dC - uRimLinePos) / max(uRimLineWidth, 0.0001), 2.0)) * uRimLine);

  outA = smoothstep(1.0, 0.93, maskND);
  return col;
}

void main(){
  vec3 base = texture2D(uTex, vUv).rgb;
  vec3 outc = base;
  float a = 0.0;
  vec3 c = discLens(uCenter, uAspect, a);
  outc = mix(outc, c, a);
  if (uVignette > 0.001) {
    vec2 vc = vUv - 0.5;
    vc.x *= uAspect;
    float d = length(vc) / max(uVignetteSize, 0.0001);
    float vig = 1.0 - uVignette * smoothstep(0.5, 1.0, d);
    outc *= clamp(vig, 0.0, 1.0);
  }
  gl_FragColor = vec4(outc, 1.0);
  #include <colorspace_fragment>
}
`;

const LENS_FX_KEYS = ["uDispersion", "uBlueRing", "uRimLine", "uVignette", "uZoom", "uRimTangential", "uRimInward"];
const REPEATS = 4;
const CLICK_SLOP = 6;
const TOUCH_CLICK_SLOP = 12;
const FLICK_IDLE_MS = 90;

export function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch (e) {
    return false;
  }
}

/**
 * createGlassCarousel(mount, options) → handle | null
 *  options: items [{src, title, aspect}], panelHeight, gap, background, ringColor, lens (overrides),
 *           entry, autoplay (px/s), reduced,
 *           onActiveChange(i), onFocusChange(open), onEntryDone(done),
 *           onHover(null | "view" | "open"), onOpen(i)
 *  handle:  next(), previous(), openFocus(), closeFocus(), activate(), playEntry(),
 *           isFocused(), destroy()
 *  Indices passed to callbacks are indices into options.items.
 */
export function createGlassCarousel(mount, options) {
  const gsap = window.gsap;
  const LENS = Object.assign({}, LENS_DEFAULTS, options.lens || {});
  const reduced = !!options.reduced;
  const entryOn = options.entry !== false && !reduced;
  const userItems = options.items || [];
  if (!userItems.length || !gsap) return null;
  // A short list is doubled so the entry row and the loop are always full.
  const items = [];
  while (items.length < 8) items.push(...userItems);
  const realIndex = (i) => ((i % userItems.length) + userItems.length) % userItems.length;

  let W = Math.max(1, mount.clientWidth);
  let H = Math.max(1, mount.clientHeight);
  const panelHFor = () => Math.max(120, Math.min(options.panelHeight || 450, Math.round(H * 0.52)));
  let PANEL_H = panelHFor();
  const GAP = options.gap ?? 12;
  const EASE = reduced ? 0.28 : 0.09;
  const SNAP_EASE = reduced ? 0.22 : 0.05;
  const WHEEL = 1.4;
  const DRAG = 1.6;
  const TOUCH_DRAG = 1;
  const TOUCH_EASE = 0.22;
  const FRICTION = 0.865;
  const SNAP_IDLE_MS = 120;
  const SHRINK_MAX = 60;
  const SHRINK_ATTACK = 0.25;
  const SHRINK_DECAY = 0.06;
  const DRIFT = reduced ? 0 : (options.autoplay ?? 26);
  const DRIFT_IDLE_MS = 1600;
  const DRIFT_HOVER = 0.4; // over a panel the row keeps moving, just slower, so it stays easy to click

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
  } catch (e) {
    return null;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  renderer.setSize(W, H, false);
  renderer.setClearColor(new THREE.Color(options.background || "#0c0c0a"), 1);
  const el = renderer.domElement;
  Object.assign(el.style, { display: "block", width: "100%", height: "100%", touchAction: "pan-y", userSelect: "none" });
  el.setAttribute("aria-hidden", "true");
  mount.appendChild(el);

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-W / 2, W / 2, H / 2, -H / 2, -100, 100);
  camera.position.z = 10;

  const loader = new THREE.TextureLoader();
  const sources = items.map((img) => {
    const s = { tex: null, aspect: img.aspect || 0.75, locked: img.aspect != null };
    loader.load(img.src, (tex) => {
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      tex.colorSpace = THREE.SRGBColorSpace;
      if (!s.locked && tex.image) s.aspect = tex.image.width / tex.image.height;
      s.tex = tex;
      recomputeTotal();
      if (!userInteracted) { scroll = centerForIndex(0); target = scroll; }
    });
    return s;
  });

  const slotWidth = (i) => sources[i].aspect * PANEL_H + GAP;
  let offsets = [];
  let totalWidth = 0;
  function recomputeTotal() {
    offsets = [];
    let acc = 0;
    for (let i = 0; i < sources.length; i++) { offsets.push(acc); acc += slotWidth(i); }
    totalWidth = acc;
  }
  recomputeTotal();

  function centerForIndex(idx) {
    const N = sources.length;
    const loop = Math.floor(idx / N);
    const s = ((idx % N) + N) % N;
    return offsets[s] + slotWidth(s) / 2 - GAP / 2 + loop * totalWidth;
  }
  function nearestIndex(value) {
    if (!totalWidth) return 0;
    const N = sources.length;
    let best = 0, bestDist = Infinity;
    for (let i = 0; i < N; i++) {
      const c = offsets[i] + slotWidth(i) / 2 - GAP / 2;
      const k = Math.round((value - c) / totalWidth);
      const d = Math.abs(c + k * totalWidth - value);
      if (d < bestDist) { bestDist = d; best = i + k * N; }
    }
    return best;
  }
  function centerIndex(value) {
    if (!totalWidth) return 0;
    let bestI = 0, bestDist = Infinity;
    for (let i = 0; i < sources.length; i++) {
      const c = offsets[i] + slotWidth(i) / 2 - GAP / 2;
      const k = Math.round((value - c) / totalWidth);
      const d = Math.abs(c + k * totalWidth - value);
      if (d < bestDist) { bestDist = d; bestI = i; }
    }
    return bestI;
  }

  let lastCenter = -1;
  const pool = [];
  const placeholder = new THREE.Color(options.placeholder || "#1a1a16");
  for (let r = 0; r < REPEATS; r++) {
    for (let i = 0; i < sources.length; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: placeholder.clone(), transparent: true });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 1, 1), mat);
      mesh.visible = false;
      scene.add(mesh);
      pool.push({ mesh, mat, srcIndex: i, bound: false });
    }
  }

  let scroll = centerForIndex(0);
  let target = scroll;
  let userInteracted = false;
  let velocity = 0;
  let prevScroll = scroll;
  let scrollEnergy = 0;
  let pendingFocus = null;
  let lastInput = performance.now();
  let snapped = false;
  let held = false; // keyboard focus inside the carousel pauses the drift
  let drifting = false;
  let driftV = 0; // current drift speed (px/s), eased so starts and slow-downs never jerk

  const rt = new THREE.WebGLRenderTarget(W * dpr, H * dpr, { type: THREE.HalfFloatType });
  const lensScene = new THREE.Scene();
  const lensCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const U = {
    uTex: { value: rt.texture },
    uRes: { value: new THREE.Vector2(W * dpr, H * dpr) },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uSizeX: { value: LENS.sizeX }, uSizeY: { value: LENS.sizeY },
    uShape: { value: 0 }, uSquareRound: { value: 0 }, uRotation: { value: 0 },
    uAspect: { value: W / H }, uZoom: { value: LENS.zoom },
    uDispersion: { value: LENS.dispersion }, uBlur: { value: LENS.blur },
    uGlow: { value: LENS.glow }, uWhiteGlow: { value: LENS.whiteGlow }, uNovaSize: { value: LENS.novaSize },
    uBlueRing: { value: LENS.blueRing }, uRingRadius: { value: LENS.ringRadius }, uRingWidth: { value: LENS.ringWidth },
    uShimmer: { value: reduced || !LENS.shimmer ? 0 : 1 }, uShimmerFreq: { value: LENS.shimmerFreq },
    uShimmerSpeed: { value: LENS.shimmerSpeed }, uShimmerDepth: { value: LENS.shimmerDepth },
    uTime: { value: 0 },
    uRimStart: { value: LENS.rimStart }, uRimTangential: { value: LENS.rimTangential }, uRimInward: { value: LENS.rimInward },
    uRimFreq1: { value: LENS.rimFreq1 }, uRimFreq2: { value: LENS.rimFreq2 },
    uBlueColor: { value: new THREE.Color(options.ringColor || LENS.ringColor) },
    uRimLine: { value: LENS.rimLine }, uRimLinePos: { value: LENS.rimLinePos }, uRimLineWidth: { value: LENS.rimLineWidth },
    uVignette: { value: LENS.vignette }, uVignetteSize: { value: LENS.vignetteSize },
    uSamples: { value: LENS.samples },
  };
  const lensMat = new THREE.ShaderMaterial({ uniforms: U, vertexShader: LENS_VERTEX, fragmentShader: LENS_FRAGMENT });
  const lensQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), lensMat);
  lensScene.add(lensQuad);

  const focusState = { active: false, srcIndex: -1, poolIdx: -1, lensFx: entryOn ? 0 : 1, anim: null };
  const drop = new Array(pool.length).fill(0);
  let focusScale = 1;
  const lastCenterX = new Array(pool.length);
  const pEntry = new Array(pool.length).fill(entryOn ? 0 : 1);
  let entryActive = entryOn;
  let entrySettled = false;
  let entryStarted = !entryOn;
  const growArr = new Array(pool.length).fill(entryOn ? 0 : 1);
  let entryAnim = null;
  let entryFailsafe = 0;
  let focusFailsafe = 0;

  const lensFxFull = {};
  for (const k of LENS_FX_KEYS) lensFxFull[k] = U[k].value;

  let panelRects = [];
  let centeredPanel = null;

  function layout() {
    panelRects = [];
    centeredPanel = null;
    let centeredDist = Infinity;
    const half = W / 2;
    const buffer = PANEL_H;
    const N = sources.length;
    const midRep = Math.floor(REPEATS / 2);
    const inEntry = entryActive || entrySettled;
    const cSrc = inEntry ? centerIndex(scroll) : 0;
    const slotH = (s) => ENTRY.startH + (PANEL_H - ENTRY.startH) * (growArr[midRep * N + s] || 0);

    pool.forEach((p, poolIdx) => {
      const rep = Math.floor(poolIdx / N);
      const i = p.srcIndex;
      const src = sources[i];
      let x = offsets[i] + slotWidth(i) / 2 - GAP / 2 - scroll;
      x = ((x % totalWidth) + totalWidth) % totalWidth;
      x += (rep - midRep) * totalWidth;
      if (x > half + totalWidth) x -= totalWidth * REPEATS;
      const centerX = x;

      if (!inEntry && (centerX < -half - buffer || centerX > half + buffer)) {
        p.mesh.visible = false;
        lastCenterX[poolIdx] = undefined;
        return;
      }
      lastCenterX[poolIdx] = centerX;

      const shrink = 1 - 0.25 * scrollEnergy;
      const h = PANEL_H * shrink;
      const wPx = src.aspect * PANEL_H * shrink;

      if (src.tex && !p.bound) {
        p.mat.map = src.tex;
        p.mat.color.set(0xffffff);
        p.mat.needsUpdate = true;
        p.bound = true;
      }

      let y = 0;
      const isFocused = focusState.active && focusState.poolIdx === poolIdx;
      const d = drop[poolIdx] || 0;
      let drawW = wPx, drawH = h;
      if (isFocused) { drawW = wPx * focusScale; drawH = h * focusScale; }
      else if (d > 0) y = -d * H * FOCUS.dropDist;

      p.mesh.visible = true;
      let finalX = centerX, finalY = y, finalW = drawW, finalH = drawH;
      if (inEntry) {
        if (rep !== midRep) { p.mesh.visible = false; lastCenterX[poolIdx] = undefined; return; }
        const pe = pEntry[poolIdx] || 0;
        const g = growArr[poolIdx] || 0;
        finalH = ENTRY.startH + (drawH - ENTRY.startH) * g;
        finalW = finalH * src.aspect;
        let di = i - cSrc;
        if (di > N / 2) di -= N;
        if (di < -N / 2) di += N;
        let off = 0;
        const stepTo = (a, b) => (sources[a].aspect * slotH(a) + sources[b].aspect * slotH(b)) / 2 + GAP;
        for (let k = 0; k < Math.abs(di); k++) {
          const dir = di > 0 ? 1 : -1;
          const sa = (((cSrc + dir * k) % N) + N) % N;
          const sb = (((cSrc + dir * (k + 1)) % N) + N) % N;
          off += dir * stepTo(sa, sb);
        }
        finalX = off;
        if (finalX < -half - buffer || finalX > half + buffer) { p.mesh.visible = false; lastCenterX[poolIdx] = undefined; return; }
        const below = -H * ENTRY.fromBelow;
        finalY = below + (y - below) * pe;
      }

      p.mesh.position.set(finalX, finalY, 0);
      p.mesh.scale.set(finalW, finalH, 1);

      const sx = centerX + W / 2;
      const sy = H / 2 - y;
      panelRects.push({ left: sx - drawW / 2, right: sx + drawW / 2, top: sy - drawH / 2, bottom: sy + drawH / 2, poolIdx, srcIndex: i, centerX });

      if (Math.abs(centerX) < centeredDist) {
        centeredDist = Math.abs(centerX);
        centeredPanel = { srcIndex: i, centerX, wPx, h, poolIdx };
      }
    });
  }

  function panelAtPointer(px, py) {
    // focused panel first: it is drawn on top of its dropped neighbours
    if (focusState.active) {
      const f = panelRects.find((r) => r.poolIdx === focusState.poolIdx);
      if (f && px >= f.left && px <= f.right && py >= f.top && py <= f.bottom) return f;
      return null;
    }
    for (const r of panelRects) if (px >= r.left && px <= r.right && py >= r.top && py <= r.bottom) return r;
    return null;
  }
  function localPoint(e) {
    const rect = el.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  // ---------------------------------------------------------------- input
  let dragging = false, dragPointerId = null, dragStartX = 0, dragStartY = 0, dragLastX = 0;
  let dragDist = 0, dragVel = 0, dragMoveT = 0, suppressClick = false, dragPointerType = "mouse";
  let lastPointerX = NaN, lastPointerY = NaN, pointerInside = false, lastPointerType = "mouse";
  let hoverState = null;

  const entryLocked = () => entryActive || entrySettled;
  const inputLocked = () => focusState.active || entryLocked();
  // any direct input takes over from the drift (without the drift-stop re-snap)
  const markInput = () => { lastInput = performance.now(); snapped = false; userInteracted = true; drifting = false; };

  function setHover(state) {
    if (entryLocked() || dragging) state = null;
    if (state === hoverState) return;
    hoverState = state;
    el.style.cursor = state ? "pointer" : "";
    if (options.onHover) options.onHover(state);
  }
  function refreshHover() {
    if (!pointerInside || lastPointerType !== "mouse" || !Number.isFinite(lastPointerX)) return;
    const hit = panelAtPointer(lastPointerX, lastPointerY);
    setHover(hit ? (focusState.active ? "open" : "view") : null);
  }

  function onWheel(e) {
    // Only sideways scrolling moves the row; vertical wheel is the page's.
    const dx = e.deltaX || (e.shiftKey ? e.deltaY : 0);
    if (Math.abs(dx) <= Math.abs(e.shiftKey ? 0 : e.deltaY)) return;
    e.preventDefault();
    e.stopPropagation();
    if (inputLocked()) return;
    pendingFocus = null;
    target += dx * WHEEL;
    markInput();
  }

  function onPointerDown(e) {
    suppressClick = false;
    if (inputLocked() || dragging) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    dragging = true;
    dragPointerId = e.pointerId;
    dragPointerType = e.pointerType || "mouse";
    const p = localPoint(e);
    dragStartX = dragLastX = lastPointerX = p.x;
    dragStartY = lastPointerY = p.y;
    dragDist = 0;
    dragVel = 0;
    dragMoveT = performance.now();
    velocity = 0;
    pendingFocus = null;
    markInput();
  }

  let captured = false;
  function onPointerMove(e) {
    const p = localPoint(e);
    if (dragging && e.pointerId === dragPointerId) {
      // capture only once it is clearly a drag, so a plain click still lands on the canvas
      if (!captured && Math.abs(p.x - dragStartX) > 4) {
        try { el.setPointerCapture(e.pointerId); captured = true; } catch (err) { /* best effort */ }
        setHover(null);
      }
      const sens = dragPointerType === "mouse" ? DRAG : TOUCH_DRAG;
      const dx = p.x - dragLastX;
      dragLastX = p.x;
      dragDist += Math.abs(dx);
      target -= dx * sens;
      dragVel = dragVel * 0.6 + -dx * sens * 0.4;
      dragMoveT = performance.now();
      markInput();
    }
    lastPointerX = p.x;
    lastPointerY = p.y;
    lastPointerType = e.pointerType || "mouse";
    pointerInside = true;
    if (lastPointerType === "mouse" && !dragging) refreshHover();
  }

  function onPointerUp(e) {
    if (!dragging) return;
    if (e && dragPointerId !== null && e.pointerId !== dragPointerId) return;
    dragging = false;
    if (captured) { try { el.releasePointerCapture(dragPointerId); } catch (err) { /* released */ } }
    captured = false;
    dragPointerId = null;
    const cancelled = e && e.type === "pointercancel";
    velocity = cancelled || performance.now() - dragMoveT > FLICK_IDLE_MS ? 0 : dragVel;
    dragVel = 0;
    markInput();
    suppressClick = dragDist > (dragPointerType === "mouse" ? CLICK_SLOP : TOUCH_CLICK_SLOP);
    if (dragPointerType === "mouse") refreshHover();
  }

  function onEnter(e) { pointerInside = true; lastPointerType = e.pointerType || "mouse"; }
  function onLeave() { pointerInside = false; setHover(null); }

  function onClick(e) {
    if (suppressClick) { suppressClick = false; return; }
    if (entryLocked()) return;
    const p = localPoint(e);
    const hit = panelAtPointer(p.x, p.y);
    if (focusState.active) {
      if (hit) { if (options.onOpen) options.onOpen(realIndex(hit.srcIndex)); }
      else closeFocus();
      return;
    }
    if (!hit) return;
    if (centeredPanel && hit.poolIdx === centeredPanel.poolIdx && Math.abs(centeredPanel.centerX) < 4) {
      pendingFocus = null;
      openFocus();
      return;
    }
    userInteracted = true;
    drifting = false;
    velocity = 0;
    target = centerForIndex(nearestIndex(scroll + hit.centerX));
    snapped = true;
    pendingFocus = { srcIndex: hit.srcIndex };
    lastInput = performance.now();
  }

  // ---------------------------------------------------------------- focus
  function rankedByDistance(list, focusX, desc) {
    const sorted = list.map((o) => ({ idx: o.idx, dist: Math.abs((o.x ?? 0) - focusX) }))
      .sort((a, b) => (desc ? b.dist - a.dist : a.dist - b.dist));
    let rank = 0, prev = -1;
    return sorted.map((o) => {
      if (prev >= 0 && Math.abs(o.dist - prev) > 1) rank += 1;
      prev = o.dist;
      return { idx: o.idx, rank };
    });
  }

  function openFocus() {
    if (focusState.active || !centeredPanel || entryLocked()) return;
    const src = sources[centeredPanel.srcIndex];
    if (!src || !src.tex) return;
    clearTimeout(focusFailsafe);
    focusState.active = true;
    focusState.srcIndex = centeredPanel.srcIndex;
    const focusPoolIdx = centeredPanel.poolIdx;
    focusState.poolIdx = focusPoolIdx;
    target = centerForIndex(nearestIndex(scroll));
    velocity = 0;

    const focusX = lastCenterX[focusPoolIdx] || 0;
    const others = pool.map((_, idx) => ({ idx, x: lastCenterX[idx] })).filter((o) => o.idx !== focusPoolIdx && o.x !== undefined);
    const ranked = rankedByDistance(others, focusX, false);

    if (focusState.anim) focusState.anim.kill();
    const scaleProxy = { v: focusScale };
    const tl = gsap.timeline();
    tl.to(focusState, { lensFx: 0, duration: FOCUS.lensFade, ease: "power3.out" }, 0);
    tl.to(scaleProxy, { v: FOCUS.centerScale, duration: FOCUS.focusDuration, ease: FOCUS.focusEase, onUpdate() { focusScale = scaleProxy.v; } }, 0);
    ranked.forEach((o) => tl.to(drop, { [o.idx]: 1, duration: FOCUS.cardDuration, ease: FOCUS.cardEase }, o.rank * FOCUS.stagger));
    focusState.anim = tl;
    setHover(null);
    if (options.onFocusChange) options.onFocusChange(true, realIndex(focusState.srcIndex));
  }

  function settleClosed() {
    clearTimeout(focusFailsafe);
    focusState.active = false;
    focusState.srcIndex = -1;
    focusState.poolIdx = -1;
    focusState.lensFx = 1;
    focusScale = 1;
    drop.fill(0);
    lastInput = performance.now();
    refreshHover();
  }

  function closeFocus() {
    if (!focusState.active) return;
    if (focusState.anim) focusState.anim.kill();
    const focusX = lastCenterX[focusState.poolIdx] || 0;
    const others = pool.map((_, idx) => ({ idx, x: lastCenterX[idx] })).filter((o) => o.x !== undefined && (drop[o.idx] || 0) > 0);
    const ranked = rankedByDistance(others, focusX, true);
    if (options.onFocusChange) options.onFocusChange(false, realIndex(focusState.srcIndex));
    const scaleProxy = { v: focusScale };
    const tl = gsap.timeline({ onComplete: settleClosed });
    tl.to(focusState, { lensFx: 1, duration: FOCUS.lensFade * 0.8, ease: "power3.inOut" }, 0);
    tl.to(scaleProxy, { v: 1, duration: FOCUS.focusDuration * 0.85, ease: FOCUS.focusEase, onUpdate() { focusScale = scaleProxy.v; } }, 0);
    let last = FOCUS.focusDuration * 0.85;
    ranked.forEach((o) => {
      const at = o.rank * FOCUS.stagger * 0.7;
      last = Math.max(last, at + FOCUS.cardDuration * 0.85);
      tl.to(drop, { [o.idx]: 0, duration: FOCUS.cardDuration * 0.85, ease: FOCUS.cardEase }, at);
    });
    focusState.anim = tl;
    // wall-clock finish: a throttled rAF must never leave the row locked
    clearTimeout(focusFailsafe);
    focusFailsafe = setTimeout(() => {
      if (!focusState.active) return;
      if (focusState.anim) focusState.anim.kill();
      settleClosed();
    }, last * 1000 + 600);
  }

  // ---------------------------------------------------------------- entry
  function finishEntry() {
    clearTimeout(entryFailsafe);
    entryActive = false;
    entrySettled = false;
    pEntry.fill(1);
    growArr.fill(1);
    focusState.lensFx = 1;
    if (options.onEntryDone) options.onEntryDone(true);
    lastInput = performance.now();
    refreshHover();
  }

  function playEntry() {
    if (entryStarted) return;
    entryStarted = true;
    if (!entryOn) { finishEntry(); return; }
    if (entryAnim) entryAnim.kill();
    pEntry.fill(0);
    growArr.fill(0);
    entryActive = true;
    entrySettled = false;
    focusState.lensFx = 0;
    if (options.onEntryDone) options.onEntryDone(false);
    target = centerForIndex(nearestIndex(scroll));
    scroll = target;
    velocity = 0;
    snapped = true;
    layout();
    const visible = [];
    for (let k = 0; k < lastCenterX.length; k++) if (lastCenterX[k] !== undefined) visible.push(k);
    const tl = gsap.timeline({ delay: ENTRY.delay });
    const spread = ENTRY.stagger * Math.max(visible.length - 1, 1);
    let lastRiseEnd = 0;
    visible.forEach((idx) => {
      const at = Math.random() * spread;
      lastRiseEnd = Math.max(lastRiseEnd, at + ENTRY.riseDuration);
      tl.to(pEntry, { [idx]: 1, duration: ENTRY.riseDuration, ease: ENTRY.riseEase }, at);
    });
    tl.call(() => { entryActive = false; entrySettled = true; }, [], lastRiseEnd);
    const cSrc = centerIndex(scroll);
    const N = sources.length;
    const midRep = Math.floor(REPEATS / 2);
    const growList = [];
    let maxRank = 0;
    for (let k = 0; k < lastCenterX.length; k++) {
      if (lastCenterX[k] === undefined || Math.floor(k / N) !== midRep) continue;
      let di = (k % N) - cSrc;
      if (di > N / 2) di -= N;
      if (di < -N / 2) di += N;
      maxRank = Math.max(maxRank, Math.abs(di));
      growList.push({ idx: k, r: Math.abs(di) });
    }
    const growStart = lastRiseEnd + ENTRY.growDelay;
    let growEnd = growStart;
    tl.to(focusState, { lensFx: 1, duration: ENTRY.lensBloom, ease: ENTRY.lensBloomEase }, growStart);
    growList.forEach((o) => {
      const at = growStart + (maxRank - o.r) * ENTRY.growStagger;
      growEnd = Math.max(growEnd, at + ENTRY.growDuration);
      tl.to(growArr, { [o.idx]: 1, duration: ENTRY.growDuration, ease: ENTRY.growEase }, at);
    });
    tl.call(finishEntry, [], growEnd);
    entryAnim = tl;
    entryFailsafe = setTimeout(() => { if (entryActive || entrySettled) { tl.kill(); finishEntry(); } }, (ENTRY.delay + growEnd) * 1000 + 1200);
  }

  function step(direction) {
    if (inputLocked()) return;
    velocity = 0;
    pendingFocus = null;
    target = centerForIndex(nearestIndex(target) + direction);
    markInput();
    snapped = true;
  }

  el.addEventListener("wheel", onWheel, { passive: false });
  el.addEventListener("pointerdown", onPointerDown);
  el.addEventListener("pointermove", onPointerMove);
  el.addEventListener("pointerup", onPointerUp);
  el.addEventListener("pointercancel", onPointerUp);
  el.addEventListener("pointerenter", onEnter);
  el.addEventListener("pointerleave", onLeave);
  el.addEventListener("click", onClick);

  // ---------------------------------------------------------------- loop
  let raf = 0;
  let running = true;
  let visible = true;
  let lastT = performance.now();
  const rad = (a) => (a * Math.PI) / 180;

  function tick() {
    if (!running) return;
    if (!visible || document.hidden) { raf = 0; return; }
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    const f60 = dt * 60; // the original tuned its per-frame constants at 60 fps

    if (!dragging) {
      target += velocity * f60;
      velocity *= Math.pow(FRICTION, f60);
      if (Math.abs(velocity) < 0.05) velocity = 0;

      const overPanel = pointerInside && lastPointerType === "mouse" && hoverState === "view";
      const drift = DRIFT > 0 && !held && !focusState.active && !entryLocked() && !pendingFocus
        && velocity === 0 && now - lastInput > DRIFT_IDLE_MS;
      const wantV = drift ? DRIFT * (overPanel ? DRIFT_HOVER : 1) : 0;
      driftV += (wantV - driftV) * (1 - Math.pow(0.02, dt)); // ~1 s ease toward the wanted speed
      if (drift) {
        target += driftV * dt;
        snapped = true;
        drifting = true;
      } else {
        driftV = 0;
        if (drifting) { drifting = false; snapped = false; lastInput = now - SNAP_IDLE_MS; }
        if (!snapped && !focusState.active && now - lastInput > SNAP_IDLE_MS) {
          target = centerForIndex(nearestIndex(scroll));
          snapped = true;
        }
      }
    }
    const k = dragging && dragPointerType !== "mouse" ? TOUCH_EASE : snapped && !pendingFocus && !drifting ? SNAP_EASE : EASE;
    scroll += (target - scroll) * (1 - Math.pow(1 - k, f60));

    const ci = centerIndex(scroll);
    if (ci !== lastCenter) {
      lastCenter = ci;
      if (options.onActiveChange) options.onActiveChange(realIndex(ci));
    }

    const rawSpeed = (scroll - prevScroll) / f60;
    prevScroll = scroll;
    const norm = Math.min(1, Math.abs(rawSpeed) / SHRINK_MAX);
    const kk = norm > scrollEnergy ? SHRINK_ATTACK : SHRINK_DECAY;
    scrollEnergy += (norm - scrollEnergy) * (1 - Math.pow(1 - kk, f60));

    layout();
    refreshHover();

    if (pendingFocus && !focusState.active && Math.abs(target - scroll) < 0.5) {
      const pf = pendingFocus;
      pendingFocus = null;
      if (centeredPanel && centeredPanel.srcIndex === pf.srcIndex) openFocus();
    }

    U.uCenter.value.set(LENS.posX, LENS.posY);
    U.uAspect.value = W / H;
    U.uTime.value = now * 0.001;
    U.uRotation.value = rad(LENS.rotation) + rad(LENS.spin) * (now * 0.001);
    for (const key of LENS_FX_KEYS) U[key].value = lensFxFull[key] * focusState.lensFx;

    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(lensScene, lensCam);
    raf = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (!running || raf) return;
    lastT = performance.now();
    raf = requestAnimationFrame(tick);
  }
  startLoop();

  function onResize() {
    W = Math.max(1, mount.clientWidth);
    H = Math.max(1, mount.clientHeight);
    PANEL_H = panelHFor();
    recomputeTotal();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(ratio);
    renderer.setSize(W, H, false);
    camera.left = -W / 2; camera.right = W / 2; camera.top = H / 2; camera.bottom = -H / 2;
    camera.updateProjectionMatrix();
    rt.setSize(W * ratio, H * ratio);
    U.uRes.value.set(W * ratio, H * ratio);
    target = centerForIndex(nearestIndex(scroll));
    scroll = target;
  }

  const resizeObserver = new ResizeObserver(onResize);
  resizeObserver.observe(mount);
  const intersection = new IntersectionObserver(([entry]) => {
    const box = entry && entry.boundingClientRect;
    if (!box || (box.width === 0 && box.height === 0)) return;
    visible = entry.isIntersecting;
    if (visible) startLoop();
  });
  intersection.observe(mount);
  const onVisibility = () => { if (!document.hidden) startLoop(); };
  document.addEventListener("visibilitychange", onVisibility);

  function destroy() {
    running = false;
    cancelAnimationFrame(raf);
    clearTimeout(entryFailsafe);
    clearTimeout(focusFailsafe);
    resizeObserver.disconnect();
    intersection.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
    el.removeEventListener("wheel", onWheel);
    el.removeEventListener("pointerdown", onPointerDown);
    el.removeEventListener("pointermove", onPointerMove);
    el.removeEventListener("pointerup", onPointerUp);
    el.removeEventListener("pointercancel", onPointerUp);
    el.removeEventListener("pointerenter", onEnter);
    el.removeEventListener("pointerleave", onLeave);
    el.removeEventListener("click", onClick);
    if (focusState.anim) focusState.anim.kill();
    if (entryAnim) entryAnim.kill();
    renderer.dispose();
    rt.dispose();
    lensQuad.geometry.dispose();
    lensMat.dispose();
    pool.forEach((p) => { p.mesh.geometry.dispose(); p.mat.dispose(); });
    sources.forEach((s) => s.tex && s.tex.dispose());
    if (el.parentNode) el.parentNode.removeChild(el);
  }

  return {
    next: () => step(1),
    previous: () => step(-1),
    openFocus: () => { if (!inputLocked() && centeredPanel) { target = centerForIndex(nearestIndex(scroll)); scroll = target; layout(); openFocus(); } },
    closeFocus,
    isFocused: () => focusState.active,
    focusedIndex: () => (focusState.active ? realIndex(focusState.srcIndex) : -1),
    uniforms: U,
    lensFx: lensFxFull,
    hold: (on) => { held = !!on; if (on) markInput(); },
    playEntry,
    destroy,
  };
}
