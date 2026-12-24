/**
 * DEADFALL — render engine
 *
 * WebGPURenderer (auto WebGL2 fallback) + TSL RenderPipeline:
 *   scene pass (+ guarded GTAO / SSR on WebGPU) → selective bloom → chromatic aberration
 *   → filmic grade (S-curve, split-tone, cinema / bodycam optics, damage, flash)
 *   → film grain → AgX output.
 *
 * Also builds the apocalyptic-dusk PMREM environment: 32-bit industrial_sunset_02_puresky_2k.hdr
 * → approaching_storm_2k.hdr → sky_dusk.jpg, over an instant procedural storm sky.
 */
import * as THREE from 'three/webgpu';
import {
  pass,
  uniform,
  float,
  vec2,
  vec3,
  vec4,
  screenUV,
  length,
  smoothstep,
  mix,
  mul,
  sub,
  add,
  dot,
  pow,
  max,
  mrt,
  normalView,
  builtinAOContext,
} from 'three/tsl';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { chromaticAberration } from 'three/addons/tsl/display/ChromaticAberrationNode.js';
import { film } from 'three/addons/tsl/display/FilmNode.js';

const TONE_MAPPING = THREE.AgXToneMapping;
const TONE_EXPOSURE = 1.0;
// Dark slate dusk haze matched to industrial_sunset_02_puresky_2k.hdr.
const FOG_COLOR = 0x343a44;
const FOG_DENSITY = 0.0165;

const HDR_URL = './textures/industrial_sunset_02_puresky_2k.hdr';
const HDR_FALLBACK_URL = './textures/approaching_storm_2k.hdr';
// LDR backdrop plate shown on WebGL2 so the raw float HDR can be freed after PMREM baking.
const BG_PLATE_URL = './textures/dusk_storm_bg.jpg';
const SKY_URL = './textures/sky_dusk.jpg';
const SKY_LOAD_TIMEOUT_MS = 25000;
const HDR_BACKGROUND_INTENSITY = 0.64;
const HDR_ENVIRONMENT_INTENSITY = 0.8;
const BG_PLATE_INTENSITY = 0.72;
const SKY_BACKGROUND_INTENSITY = 0.85;
const SKY_ENVIRONMENT_INTENSITY = 0.95;

// Bodycam optics: extra sensor grain + lateral colour fringe on top of the quality preset.
const BODYCAM_GRAIN_BOOST = 0.03;
const BODYCAM_FRINGE = 0.04;

// Threshold 1.08 = only true HDR emitters (fires, beacons, muzzle flash) bloom.
const BLOOM_STRENGTH = 0.16;
const BLOOM_RADIUS = 0.42;
const BLOOM_THRESHOLD = 1.08;
const VIGNETTE_BASE = 0.28;

/** @type {Record<'ultra'|'high'|'medium', { pixelRatio: number, aberration: boolean, aberrationBase: number, grain: number, bloomStrength: number }>} */
const QUALITY_PRESETS = {
  ultra: { pixelRatio: 2.0, aberration: true, aberrationBase: 0.018, grain: 0.028, bloomStrength: BLOOM_STRENGTH },
  high: { pixelRatio: 1.5, aberration: true, aberrationBase: 0.014, grain: 0.022, bloomStrength: BLOOM_STRENGTH },
  medium: { pixelRatio: 1.0, aberration: false, aberrationBase: 0.0, grain: 0.018, bloomStrength: BLOOM_STRENGTH * 0.85 },
};

/* -------------------------------------------------------------------------- */
/*  Renderer + post pipeline                                                  */
/* -------------------------------------------------------------------------- */

async function initRenderer() {
  const configure = (renderer) => {
    renderer.toneMapping = TONE_MAPPING;
    renderer.toneMappingExposure = TONE_EXPOSURE;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    return renderer;
  };

  try {
    const renderer = configure(new THREE.WebGPURenderer({ antialias: true, powerPreference: 'high-performance' }));
    await renderer.init();
    return renderer;
  } catch (err) {
    console.warn('[DEADFALL] WebGPU initialisation failed — forcing WebGL2 backend.', err);
    const renderer = configure(new THREE.WebGPURenderer({ antialias: true, forceWebGL: true }));
    await renderer.init();
    return renderer;
  }
}

/**
 * Screen-space photographic grade, in scene-linear HDR ahead of the AgX output transform:
 * muted saturation → filmic S-curve → cool-shadow / amber-highlight split-tone → lens vignette
 * (plus wide-angle cos⁴ falloff in bodycam mode) → crimson damage pulse → hot flash.
 *
 * `uLensScale` maps centred screen UV to a circular lens radius (1.0 at the frame corners).
 */
function buildGrade(inputNode, uDamage, uVignette, uFlash, uBodycam, uLensScale) {
  const raw = inputNode.rgb;
  const centered = sub(screenUV, vec2(0.5, 0.5));
  const dist = length(centered); // 0 at centre -> ~0.707 in corners

  // Tonal position on a perceptual (cube-root) scale: 0 = deep shadow, 0.5 = 18% grey, 1 = highlight.
  const luma = dot(raw, vec3(0.2126, 0.7152, 0.0722));
  const tone = smoothstep(float(0.18), float(0.95), pow(max(luma, float(1e-5)), float(1 / 3)));

  // Muted photographic saturation (0.88 cinema / 0.72 bodycam); warm highlights (fire, sodium,
  // muzzle flash) keep extra chroma so they stay amber instead of washing out to white.
  const peak = max(max(raw.r, raw.g), max(raw.b, float(1e-4)));
  const warmth = smoothstep(float(0.18), float(0.6), mul(sub(raw.r, raw.b), pow(peak, float(-1.0))));
  const sat = add(
    mix(float(0.88), float(0.72), uBodycam),
    mul(mul(warmth, tone), mix(float(0.1), float(0.04), uBodycam)),
  );
  const muted = mix(vec3(luma, luma, luma), raw, sat);

  // Filmic contrast S-curve as a monotonic exposure gain pivoting on 18% grey (gain 1.0 there).
  // The gain plateaus at both ends, so shadows sink (~-0.3 EV cinema, ~-0.47 EV bodycam) but are
  // never crushed to black, and highlights lift without a runaway into the AgX shoulder.
  const shadowGain = mix(float(0.82), float(0.72), uBodycam);
  const highlightGain = mix(float(1.18), float(1.28), uBodycam);
  const contrasted = mul(muted, mix(shadowGain, highlightGain, tone));

  // Split-tone: cool dusk-slate shadows → amber highlights (cinema); colder CMOS cast (bodycam).
  const shadowTint = mix(vec3(0.945, 0.985, 1.05), vec3(0.9, 0.98, 1.075), uBodycam);
  const highlightTint = mix(vec3(1.045, 1.0, 0.93), vec3(0.985, 1.0, 1.015), uBodycam);
  const rgb = mul(contrasted, mix(shadowTint, highlightTint, tone));

  // Lens vignette: soft mechanical edge shading (uVignette) × natural cos⁴ illumination falloff
  // of a wide-angle bodycam lens — 1/(1 + k·r²)², circular in pixel space, ~-0.9 EV at the corners.
  const vignetteMask = smoothstep(mix(float(0.32), float(0.27), uBodycam), float(0.84), dist);
  const vigStrength = add(uVignette, mul(uBodycam, float(0.06)));
  const lensRadius = mul(centered, uLensScale);
  const lensFalloff = pow(
    add(float(1.0), mul(dot(lensRadius, lensRadius), mul(uBodycam, float(0.36)))),
    float(-2.0),
  );
  const vignetted = mul(rgb, mul(sub(float(1.0), mul(vignetteMask, vigStrength)), lensFalloff));

  // Damage: blood-red filter creeping in from the frame edges + a faint full-frame wash
  const damageLevel = smoothstep(float(0.0), float(1.0), uDamage);
  const damageEdge = smoothstep(float(0.14), float(0.72), dist);
  const damageMask = mul(damageLevel, add(float(0.18), mul(damageEdge, float(0.82))));
  const bloodFiltered = add(
    mul(vignetted, vec3(1.0, 0.2, 0.16)),
    mul(vec3(0.5, 0.012, 0.008), mul(damageEdge, float(0.42))),
  );
  const damaged = mix(vignetted, bloodFiltered, damageMask);

  // Flash: exposure kick + warm-white veil, strongest at screen centre
  const flashLevel = smoothstep(float(0.0), float(1.0), uFlash);
  const flashAmount = mul(flashLevel, sub(float(1.0), mul(vignetteMask, float(0.45))));
  const lifted = mul(damaged, add(float(1.0), mul(flashAmount, float(0.85))));
  const flashed = mix(lifted, vec3(1.35, 1.2, 0.98), mul(flashAmount, float(0.4)));

  return vec4(flashed, float(1.0));
}

/**
 * @param {HTMLElement} container
 * @param {THREE.Scene} scene
 * @param {THREE.PerspectiveCamera} camera
 */
export async function createRenderer(container, scene, camera) {
  const renderer = await initRenderer();
  const backendName = renderer.backend && renderer.backend.isWebGPUBackend === true ? 'WebGPU' : 'WebGL2';

  let width = Math.max(1, (container && container.clientWidth) || window.innerWidth);
  let height = Math.max(1, (container && container.clientHeight) || window.innerHeight);
  let quality = 'high';
  let optics = 'cinema';
  let disposed = false;

  const canvas = renderer.domElement;
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  if (container) container.appendChild(canvas);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY_PRESETS[quality].pixelRatio));
  renderer.setSize(width, height, false);

  // Public post uniforms (driven by main.js / HUD feedback)
  const uDamage = uniform(0.0);
  const uVignette = uniform(VIGNETTE_BASE);
  const uFlash = uniform(0.0);
  const uBodycam = uniform(0.0);

  // Internal tuning uniforms
  const uGrain = uniform(QUALITY_PRESETS[quality].grain);
  const uAberration = uniform(QUALITY_PRESETS[quality].aberrationBase);
  const uAberrationDamage = uniform(1.25);
  // Centred screen UV → circular lens radius (1.0 at the frame corners) for the optical falloff.
  const uLensScale = uniform(new THREE.Vector2(1, 1));
  const updateLensScale = () => {
    const aspect = width / height;
    const k = 2 / Math.sqrt(aspect * aspect + 1);
    uLensScale.value.set(aspect * k, k);
  };
  updateLensScale();

  let renderPipeline = null;
  let bloomNode = null;
  let ssrPass = null;
  let postActive = false;
  const outputVariants = { ultra: null, full: null, lite: null };

  // GTAO: real WebGPU backend + 'ultra' / 'high' only. 'medium' and WebGL2 skip the MRT pre-pass.
  let scenePassRef = null;
  let aoPrePass = null;
  let aoPass = null;
  let aoContext = null;
  let aoActive = false;
  const wantsAO = (level) => aoContext !== null && (level === 'ultra' || level === 'high');

  function applyAO(enabled) {
    if (!scenePassRef || !renderPipeline) return;
    const on = enabled && aoContext !== null;
    if (on === aoActive) return;
    try {
      scenePassRef.contextNode = on ? aoContext : null;
      aoActive = on;
      renderPipeline.needsUpdate = true;
    } catch (err) {
      console.warn('[DEADFALL] GTAO toggle failed — ambient occlusion disabled.', err);
      aoContext = null;
      aoActive = false;
    }
  }

  try {
    renderPipeline = new THREE.RenderPipeline(renderer);

    const scenePass = pass(scene, camera);
    const sceneColor = scenePass.getTextureNode('output');

    if (backendName === 'WebGPU') {
      try {
        aoPrePass = pass(scene, camera);
        aoPrePass.transparent = false;
        aoPrePass.setMRT(mrt({ output: normalView }));
        aoPass = ao(aoPrePass.getTextureNode('depth'), aoPrePass.getTextureNode(), camera);
        aoPass.resolutionScale = 0.5;
        aoContext = builtinAOContext(aoPass.getTextureNode().sample(screenUV).r);
      } catch (err) {
        console.warn('[DEADFALL] GTAO unavailable — continuing without ambient occlusion.', err);
        aoPrePass = null;
        aoPass = null;
        aoContext = null;
      }
    }
    scenePassRef = scenePass;

    // Threshold 1.08 keeps bloom strictly selective: fires, beacons, muzzle flash — never lit surfaces or sky.
    bloomNode = bloom(sceneColor, BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD);
    const bloomed = sceneColor.add(bloomNode);

    const aberrationStrength = add(
      uAberration,
      add(mul(uBodycam, float(BODYCAM_FRINGE)), mul(smoothstep(float(0.0), float(1.0), uDamage), uAberrationDamage)),
    );

    const buildOutput = (baseColor, withAberration) => {
      const source = withAberration
        ? chromaticAberration(baseColor, aberrationStrength, vec2(0.5, 0.5), 1.1)
        : baseColor;
      return film(buildGrade(source, uDamage, uVignette, uFlash, uBodycam, uLensScale), uGrain);
    };

    outputVariants.lite = buildOutput(bloomed, false);
    try {
      outputVariants.full = buildOutput(bloomed, true);
    } catch (err) {
      console.warn('[DEADFALL] Chromatic aberration unavailable — using lite post chain.', err);
      outputVariants.full = outputVariants.lite;
    }

    // Screen-Space Reflections on hardware WebGPU ultra quality only (guarded).
    outputVariants.ultra = outputVariants.full;
    if (backendName === 'WebGPU' && aoPrePass) {
      try {
        ssrPass = ssr(sceneColor, scenePass.getTextureNode('depth'), aoPrePass.getTextureNode(), {
          camera,
          reflectNonMetals: true,
        });
        const ssrBlended = vec4(
          mix(sceneColor.rgb, ssrPass.rgb, mul(ssrPass.a, float(0.45))),
          float(1.0),
        );
        const ssrBloomed = ssrBlended.add(bloomNode);
        outputVariants.ultra = buildOutput(ssrBloomed, true);
      } catch (err) {
        console.warn('[DEADFALL] WebGPU SSR unavailable — falling back to IBL reflections.', err);
        ssrPass = null;
        outputVariants.ultra = outputVariants.full;
      }
    }

    const pickVariant = (lvl) => {
      if (lvl === 'ultra' && backendName === 'WebGPU' && outputVariants.ultra) return outputVariants.ultra;
      return QUALITY_PRESETS[lvl].aberration ? outputVariants.full : outputVariants.lite;
    };

    renderPipeline.outputNode = pickVariant(quality);
    postActive = true;
    applyAO(wantsAO(quality));
  } catch (err) {
    console.warn('[DEADFALL] Post-processing pipeline unavailable — rendering scene directly.', err);
    renderPipeline = null;
    postActive = false;
  }

  function disablePost(err) {
    postActive = false;
    console.warn('[DEADFALL] renderPipeline.render() failed — falling back to renderer.render().', err);
    // A throw mid-pipeline can leave the renderer in the pipeline's temporary state.
    try {
      renderer.setRenderTarget(null);
    } catch (_) {
      /* ignore */
    }
    renderer.toneMapping = TONE_MAPPING;
    renderer.toneMappingExposure = TONE_EXPOSURE;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  }

  function render() {
    if (disposed) return;
    const usePost = postActive && renderPipeline && !(quality === 'medium' && backendName !== 'WebGPU');
    if (usePost) {
      try {
        renderPipeline.render();
        return;
      } catch (err) {
        if (aoActive) {
          // Most likely the MRT pre-pass: drop GTAO/SSR for good and retry the plain pipeline once.
          console.warn('[DEADFALL] Render with GTAO/SSR failed — retrying without MRT effects.', err);
          applyAO(false);
          aoContext = null;
          outputVariants.ultra = outputVariants.full;
          if (renderPipeline.outputNode !== outputVariants.full) {
            renderPipeline.outputNode = outputVariants.full;
            renderPipeline.needsUpdate = true;
          }
          try {
            renderer.setRenderTarget(null);
            renderPipeline.render();
            return;
          } catch (err2) {
            disablePost(err2);
          }
        } else {
          disablePost(err);
        }
      }
    }
    renderer.render(scene, camera);
  }

  /** @param {'ultra'|'high'|'medium'} level */
  function setQuality(level) {
    const key = Object.prototype.hasOwnProperty.call(QUALITY_PRESETS, level) ? level : 'high';
    const preset = QUALITY_PRESETS[key];
    quality = key;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.pixelRatio));
    renderer.setSize(width, height, false);

    uGrain.value = preset.grain + (optics === 'bodycam' ? BODYCAM_GRAIN_BOOST : 0);
    uAberration.value = preset.aberrationBase;
    if (bloomNode && bloomNode.strength && 'value' in bloomNode.strength) {
      bloomNode.strength.value = preset.bloomStrength;
    }

    if (renderPipeline && postActive) {
      const next =
        key === 'ultra' && backendName === 'WebGPU' && outputVariants.ultra
          ? outputVariants.ultra
          : preset.aberration
            ? outputVariants.full
            : outputVariants.lite;
      if (next && renderPipeline.outputNode !== next) {
        renderPipeline.outputNode = next;
        renderPipeline.needsUpdate = true;
      }
      applyAO(wantsAO(key));
    }
    return quality;
  }

  /** @param {'cinema'|'bodycam'} mode */
  function setOptics(mode) {
    optics = mode === 'bodycam' ? 'bodycam' : 'cinema';
    uBodycam.value = optics === 'bodycam' ? 1.0 : 0.0;
    uGrain.value = QUALITY_PRESETS[quality].grain + (optics === 'bodycam' ? BODYCAM_GRAIN_BOOST : 0);
    return optics;
  }

  function resize(w, h) {
    width = Math.max(1, Math.floor(w));
    height = Math.max(1, Math.floor(h));
    renderer.setSize(width, height, false);
    updateLensScale();
    if (camera && camera.isPerspectiveCamera) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    postActive = false;
    try {
      if (bloomNode && typeof bloomNode.dispose === 'function') bloomNode.dispose();
      if (ssrPass && typeof ssrPass.dispose === 'function') ssrPass.dispose();
      if (aoPass && typeof aoPass.dispose === 'function') aoPass.dispose();
      if (aoPrePass && typeof aoPrePass.dispose === 'function') aoPrePass.dispose();
      if (renderPipeline && typeof renderPipeline.dispose === 'function') renderPipeline.dispose();
    } catch (err) {
      console.warn('[DEADFALL] Post pipeline dispose failed.', err);
    }
    renderer.dispose();
    if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
  }

  return {
    renderer,
    renderPipeline,
    backendName,
    uniforms: { uDamage, uVignette, uFlash, uBodycam },
    setQuality,
    setOptics,
    render,
    resize,
    dispose,
    get quality() {
      return quality;
    },
    get optics() {
      return optics;
    },
    get postFXActive() {
      return postActive;
    },
    get aoActive() {
      return postActive && aoActive;
    },
    get ssrActive() {
      return postActive && ssrPass !== null && quality === 'ultra' && backendName === 'WebGPU';
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  Environment lighting (PMREM storm sky)                                    */
/* -------------------------------------------------------------------------- */

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const sstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

function hash3(x, y, z) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function noise3(x, y, z) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fy = y - iy;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const l = (a, b, t) => a + (b - a) * t;
  const x00 = l(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), fx);
  const x10 = l(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), fx);
  const x01 = l(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), fx);
  const x11 = l(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), fx);
  return l(l(x00, x10, fy), l(x01, x11, fy), fz);
}

function fbm3(x, y, z, octaves) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise3(x, y, z) * amp;
    norm += amp;
    amp *= 0.5;
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 5.7;
    z = z * 2.03 + 9.3;
  }
  return sum / norm;
}

/**
 * Off-screen scene rendered into the PMREM: gradient storm dome (vertex-coloured, HDR linear),
 * a pale moon, a burning horizon and a couple of sodium-light cards for wet speculars.
 */
function buildStormSkyScene() {
  const envScene = new THREE.Scene();

  const domeGeo = new THREE.SphereGeometry(60, 96, 48);
  const pos = domeGeo.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  // Low dusk sun breaking through the storm deck (variable name kept from the nocturnal build).
  const moonDir = new THREE.Vector3(0.78, 0.17, 0.62).normalize();
  const fireA = new THREE.Vector2(0.78, 0.62).normalize(); // main burning district
  const fireB = new THREE.Vector2(-0.93, 0.36).normalize(); // secondary wreck fires
  const dir = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    dir.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
    const y = dir.y;
    const hLen = Math.hypot(dir.x, dir.z) || 1e-5;
    const hx = dir.x / hLen;
    const hz = dir.z / hLen;

    const lobeA = Math.pow(Math.max(0, hx * fireA.x + hz * fireA.y), 5);
    const lobeB = Math.pow(Math.max(0, hx * fireB.x + hz * fireB.y), 9);

    let r;
    let g;
    let b;

    if (y >= 0) {
      // Golden hazy horizon → slate storm mid sky → dark blue-grey zenith
      const toMid = sstep(0.0, 0.32, y);
      const toZenith = sstep(0.25, 1.0, y);
      r = 0.4 + (0.15 - 0.4) * toMid;
      g = 0.29 + (0.155 - 0.29) * toMid;
      b = 0.19 + (0.19 - 0.19) * toMid;
      r += (0.05 - r) * toZenith;
      g += (0.062 - g) * toZenith;
      b += (0.095 - b) * toZenith;

      // Storm cloud masses
      const cloud = fbm3(dir.x * 3.1 + 4.0, y * 5.2 + 1.5, dir.z * 3.1 + 9.0, 4);
      const cloudMul = 0.5 + cloud * 1.05;
      r *= cloudMul;
      g *= cloudMul;
      b *= cloudMul;

      // Golden sun glow bleeding through the overcast
      const md = Math.max(0, dir.dot(moonDir));
      const halo = Math.pow(md, 10) * 0.5 * (0.55 + cloud * 0.9) + Math.pow(md, 420) * 0.85;
      r += 1.0 * halo;
      g += 0.7 * halo;
      b += 0.36 * halo;

      // Burning horizon under-lighting the cloud base
      const elev = Math.exp(-y * 8.5);
      const fire = (lobeA * 0.52 + lobeB * 0.22) * elev * (0.7 + cloud * 0.6);
      r += 1.0 * fire;
      g += 0.34 * fire;
      b += 0.07 * fire;

      // Light-polluted city haze hugging the skyline
      const haze = Math.exp(-y * 12) * 0.08;
      r += haze * 1.1;
      g += haze * 0.92;
      b += haze * 0.78;
    } else {
      // Wet street bounce: dark cool base, faint sky sheen near the horizon, warm fire spill
      const depth = -y;
      const sheen = Math.exp(-depth * 6);
      const wet = fbm3(dir.x * 6.0 + 2.0, 0.5, dir.z * 6.0 + 7.0, 3);
      r = 0.035 + sheen * 0.12;
      g = 0.036 + sheen * 0.1;
      b = 0.042 + sheen * 0.09;
      const wetMul = 0.7 + wet * 0.6;
      r *= wetMul;
      g *= wetMul;
      b *= wetMul;

      const fire = (lobeA * 0.2 + lobeB * 0.08) * Math.exp(-depth * 5);
      r += 1.0 * fire;
      g += 0.36 * fire;
      b += 0.08 * fire;
    }

    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }

  domeGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const dome = new THREE.Mesh(
    domeGeo,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, toneMapped: false, depthWrite: false }),
  );
  envScene.add(dome);

  const addEmitter = (direction, distance, radius, rgb) => {
    const material = new THREE.MeshBasicMaterial({ fog: false, toneMapped: false });
    material.color.setRGB(rgb[0], rgb[1], rgb[2]);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 20, 12), material);
    mesh.position.copy(direction).normalize().multiplyScalar(distance);
    envScene.add(mesh);
  };

  // Low dusk sun — small HDR disc for crisp golden highlights on puddles, gunmetal and wet skin
  addEmitter(moonDir.clone(), 54, 2.2, [9.0, 6.2, 3.1]);
  // Burning horizon cores
  addEmitter(new THREE.Vector3(fireA.x, 0.03, fireA.y), 52, 4.6, [2.5, 0.82, 0.15]);
  addEmitter(new THREE.Vector3(fireB.x, 0.02, fireB.y), 52, 2.6, [1.7, 0.5, 0.09]);
  // Sodium streetlight cards
  addEmitter(new THREE.Vector3(0.3, 0.24, -0.92), 50, 1.7, [2.3, 1.2, 0.36]);
  addEmitter(new THREE.Vector3(-0.72, 0.2, 0.66), 50, 1.4, [1.9, 0.98, 0.3]);

  return envScene;
}

function disposeSceneResources(root) {
  root.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) obj.material.dispose();
  });
}

/** Loads a 32-bit float Radiance .hdr equirectangular environment. Resolves null on error/timeout. */
function loadHDRTexture(url) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = 0;
    const finish = (tex) => {
      if (settled) {
        if (tex) tex.dispose();
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(tex);
    };
    timer = setTimeout(() => finish(null), SKY_LOAD_TIMEOUT_MS);
    try {
      const loader = new HDRLoader();
      loader.setCrossOrigin('anonymous');
      loader.load(url, (tex) => finish(tex), undefined, () => finish(null));
    } catch {
      finish(null);
    }
  });
}

/** Loads the fallback photographic LDR equirect sky. Resolves `null` on error/timeout. */
function loadSkyTexture(url) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = 0;
    const finish = (tex) => {
      if (settled) {
        if (tex) tex.dispose(); // arrived after the timeout
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(tex);
    };
    timer = setTimeout(() => finish(null), SKY_LOAD_TIMEOUT_MS);
    try {
      const loader = new THREE.TextureLoader();
      loader.setCrossOrigin('anonymous');
      loader.load(url, (tex) => finish(tex), undefined, () => finish(null));
    } catch {
      finish(null);
    }
  });
}

/**
 * Builds the apocalyptic-dusk IBL and assigns scene.environment / background / fog.
 * A procedural sky is applied synchronously; the real 32-bit float
 * `industrial_sunset_02_puresky_2k.hdr` (then `approaching_storm_2k.hdr`, then `sky_dusk.jpg`)
 * replaces it via PMREM as soon as it decodes. On WebGL2 the visible backdrop is the LDR
 * `dusk_storm_bg.jpg` plate and the raw float HDR is disposed once the PMREM is baked.
 *
 * @param {THREE.WebGPURenderer} renderer
 * @param {THREE.Scene} scene
 */
export function createEnvironmentLighting(renderer, scene) {
  scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);

  let renderTarget = null;
  let envTexture = null;
  let fallbackLight = null;
  let skyTexture = null;
  let disposed = false;

  try {
    const envScene = buildStormSkyScene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    renderTarget = pmrem.fromScene(envScene, 0.04);
    envTexture = renderTarget.texture;
    pmrem.dispose();
    disposeSceneResources(envScene);

    scene.environment = envTexture;
    scene.environmentIntensity = HDR_ENVIRONMENT_INTENSITY;

    // Procedural storm sky as the instant background until the 32-bit HDRI arrives.
    scene.background = envTexture;
    scene.backgroundBlurriness = 0;
    scene.backgroundIntensity = 0.78;
  } catch (err) {
    console.warn('[DEADFALL] PMREM environment generation failed — using flat ambient fallback.', err);
    if (renderTarget) renderTarget.dispose();
    renderTarget = null;
    envTexture = null;

    scene.environment = null;
    scene.environmentIntensity = 1.0;
    scene.background = new THREE.Color(FOG_COLOR);
    fallbackLight = new THREE.HemisphereLight(0x8894a2, 0x26282a, 0.9);
    fallbackLight.name = 'envFallbackHemisphere';
    scene.add(fallbackLight);
  }

  const handle = {
    envTexture,
    skyTexture: null,
    usingPhotoSky: false,
    usingHDR: false,
    ready: null,
    dispose() {
      disposed = true;
      if (scene.environment === envTexture || scene.environment === skyTexture) scene.environment = null;
      if (scene.background === envTexture || scene.background === skyTexture) {
        scene.background = new THREE.Color(FOG_COLOR);
      }
      if (renderTarget) renderTarget.dispose();
      if (skyTexture) skyTexture.dispose();
      if (fallbackLight) scene.remove(fallbackLight);
      renderTarget = null;
      skyTexture = null;
      fallbackLight = null;
    },
  };

  const isWebGPU = renderer.backend && renderer.backend.isWebGPUBackend === true;

  const applyEquirect = (tex, isHDR, bgOverride = null, name = '') => {
    if (disposed) {
      tex.dispose();
      if (bgOverride && bgOverride !== tex) bgOverride.dispose();
      return false;
    }

    tex.name = name || (isHDR ? 'dusk_hdr' : 'sky_dusk');
    tex.mapping = THREE.EquirectangularReflectionMapping;
    if (!isHDR) tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;

    let photoTarget = null;
    let photoEnv = tex;
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      photoTarget = pmrem.fromEquirectangular(tex);
      photoEnv = photoTarget.texture;
      pmrem.dispose();
    } catch (err) {
      console.warn('[DEADFALL] PMREM of equirect sky failed — using equirect texture directly.', err);
      photoTarget = null;
      photoEnv = tex;
    }

    let bgTex = tex;
    if (bgOverride && photoTarget) {
      bgOverride.name = 'dusk_storm_bg';
      bgOverride.mapping = THREE.EquirectangularReflectionMapping;
      bgOverride.colorSpace = THREE.SRGBColorSpace;
      bgOverride.wrapS = THREE.RepeatWrapping;
      bgOverride.generateMipmaps = false;
      bgOverride.minFilter = THREE.LinearFilter;
      bgOverride.magFilter = THREE.LinearFilter;
      bgOverride.needsUpdate = true;
      bgTex = bgOverride;
      // Release the 32MB raw float HDR buffer on WebGL2 once PMREM is baked!
      tex.dispose();
    }

    scene.environment = photoEnv;
    scene.environmentIntensity = isHDR ? HDR_ENVIRONMENT_INTENSITY : SKY_ENVIRONMENT_INTENSITY;
    scene.background = bgTex;
    scene.backgroundBlurriness = 0;
    scene.backgroundIntensity =
      bgTex === bgOverride ? BG_PLATE_INTENSITY : isHDR ? HDR_BACKGROUND_INTENSITY : SKY_BACKGROUND_INTENSITY;

    if (renderTarget) renderTarget.dispose();
    if (fallbackLight) scene.remove(fallbackLight);
    fallbackLight = null;
    renderTarget = photoTarget;
    envTexture = photoEnv;
    skyTexture = bgTex;

    handle.envTexture = photoEnv;
    handle.skyTexture = bgTex;
    handle.usingPhotoSky = true;
    handle.usingHDR = isHDR;
    return true;
  };

  handle.ready = Promise.all([
    loadHDRTexture(HDR_URL),
    isWebGPU ? Promise.resolve(null) : loadSkyTexture(BG_PLATE_URL),
  ])
    .then(async ([primaryHdr, bgPlate]) => {
      let hdrTex = primaryHdr;
      let hdrName = 'industrial_sunset_02_puresky_2k_hdr';
      if (!hdrTex) {
        console.warn('[DEADFALL] industrial_sunset_02_puresky_2k.hdr unavailable — trying approaching_storm_2k.hdr.');
        hdrTex = await loadHDRTexture(HDR_FALLBACK_URL);
        hdrName = 'approaching_storm_2k_hdr';
      }
      if (hdrTex) return applyEquirect(hdrTex, true, bgPlate, hdrName);
      if (bgPlate) return applyEquirect(bgPlate, false, null, 'dusk_storm_bg');
      console.warn('[DEADFALL] No HDR environment available — falling back to sky_dusk.jpg.');
      const ldrTex = await loadSkyTexture(SKY_URL);
      if (ldrTex) return applyEquirect(ldrTex, false, null);
      console.warn('[DEADFALL] sky_dusk.jpg unavailable — keeping procedural storm sky.');
      return false;
    })
    .catch((err) => {
      console.warn('[DEADFALL] HDRI sky setup failed — keeping procedural storm sky.', err);
      return false;
    });

  return handle;
}
