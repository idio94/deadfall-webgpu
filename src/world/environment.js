// DEADFALL — Quarantine Sector 07 (expanded 80m x 80m full-Blender diorama)
// Rain-drenched boulevard crossing under a 3-arch brutalist viaduct at stormy golden dusk.
// WebGPU-safe: only standard / physical / basic / sprite / line materials, no custom GLSL.

import * as THREE from 'three/webgpu';
import {
  normalView, positionViewDirection, dot, abs, pow, uv, smoothstep, float, color, uniform,
  time, positionWorld, floor, fract, hash, sin, vec2, texture,
} from 'three/tsl';

/**
 * One layer of procedural raindrop rings in world XZ: every grid cell fires a drop at a random
 * spot and phase; a short concentric wave train expands from it and fades. Returns 0..1.
 */
function rainRippleLayer(cellsPerMetre, rate, offset) {
  // +offset keeps cell ids positive (hash() converts its seed to an unsigned int).
  const p = positionWorld.xz.mul(cellsPerMetre).add(offset);
  const cell = floor(p);
  const f = fract(p);
  const id = cell.x.add(cell.y.mul(251.0));
  const t = time.mul(rate).add(hash(id).mul(7.0));
  const cycle = floor(t).mod(64.0);
  const ph = fract(t);
  const seed = id.add(cycle.mul(977.0));
  // centre stays in the middle half of the cell so a ring (max radius 0.24) never crosses a cell edge
  const centre = vec2(hash(seed.add(1.0)), hash(seed.add(2.0))).mul(0.5).add(0.25);
  const d = f.sub(centre).length().sub(ph.mul(0.24));
  const band = smoothstep(float(0.0), float(0.05), d.abs()).oneMinus();
  const rings = sin(d.mul(110.0)).mul(0.5).add(0.5);
  return band.mul(rings).mul(ph.oneMinus());
}

/** Wet-film roughness = puddle map, broken up by expanding raindrop rings inside the puddles. */
function rainRippleClearcoatRoughness(roughnessMap) {
  const rough = texture(roughnessMap, uv()).g;
  const puddle = smoothstep(float(0.12), float(0.55), rough).oneMinus();
  const ripple = rainRippleLayer(1.25, 1.15, 160.0).add(rainRippleLayer(2.1, 1.6, 237.5).mul(0.7));
  return rough.add(ripple.mul(puddle).mul(0.42)).clamp(0.0, 1.0);
}

/**
 * Soft volumetric light-shaft material: Fresnel edge fade (no hard silhouette) plus a
 * fade-in below the apex and fade-out toward the base. `uOpacity.value` drives flicker.
 */
function softConeMaterial(hex, baseOpacity) {
  const uOpacity = uniform(baseOpacity);
  const ndotv = abs(dot(normalView, positionViewDirection));
  const edgeFade = pow(ndotv, float(2.4));
  const vFade = smoothstep(float(0.0), float(0.45), uv().y).mul(
    smoothstep(float(0.82), float(1.0), uv().y).oneMinus(),
  );
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.colorNode = color(hex);
  mat.opacityNode = edgeFade.mul(vFade).mul(uOpacity);
  mat.transparent = true;
  mat.depthWrite = false;
  mat.blending = THREE.AdditiveBlending;
  mat.side = THREE.FrontSide;
  mat.fog = false;
  return { mat, uOpacity };
}

// Expanded 80m x 80m district — constants mirror tools/bake_sector07_expanded.py exactly.
const ARENA = 38; // perimeter wall half-extent
const FRONT = 40; // building facade plane
const SW_IN = 35.5; // inner sidewalk curb line
const ROAD_HALF = 42; // ground plane half-extent: Cycles ground GI/AO map 1:1 across [-42..+42]
const ROAD_SIZE = ROAD_HALF * 2;
const PLAYER_CLAMP = 34.8; // hard movement clamp (just inside the curb)
const ARENA_LIMIT = 35.0; // exposed to main.js / controller.js
const SIDEWALK_Y = 0.19; // top of the baked sidewalk slab
const NEON_INTENSITY = 2.4; // vivid storefront neon without blowing out bloom
const VIADUCT = { zFront: -33.0, zBack: -42.5, deck: 10.6 };
const TAU = Math.PI * 2;

const RAIN_COUNT = 3400;
const RAIN_RADIUS = 26;
const RAIN_HEIGHT = 16;
const RAIN_QUALITY = { ultra: 1, high: 0.7, medium: 0.42 };
const WIND_X = -2.4;
const WIND_Z = 1.0;

// Calibrated so real-time shadows + 32-bit HDRI + Cycles baked GI work in harmony without washing out AO.
const SUN_BASE = 1.55;
const HEMI_BASE = 0.34;
// Azimuth of the sunbreak on the horizon (matches the sun light direction).
const SUN_AZ = Math.atan2(-42, -36);

/* -------------------------------------------------------------------------- */
/*  Small utilities                                                           */
/* -------------------------------------------------------------------------- */

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTex(w, h, draw, { srgb = true, repeat = false } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function scaleUV(geo, s) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * s, uv.getY(i) * s);
  uv.needsUpdate = true;
  return geo;
}

/** Box with world-scale UVs (one texture tile every `tile` metres). */
function uvBox(w, h, d, tile = 3) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      uv.setXY(idx, (uv.getX(idx) * dims[f][0]) / tile, (uv.getY(idx) * dims[f][1]) / tile);
    }
  }
  return g;
}

function pbr(set, opts = {}, Cls = THREE.MeshStandardMaterial) {
  const p = {
    map: set.map,
    normalMap: set.normalMap,
    roughnessMap: set.roughnessMap,
    roughness: 1,
    metalness: 0,
  };
  if (set.metalnessMap) {
    p.metalnessMap = set.metalnessMap;
    p.metalness = 1;
  }
  return new Cls(Object.assign(p, opts));
}

/* -------------------------------------------------------------------------- */
/*  Local procedural detail textures                                          */
/* -------------------------------------------------------------------------- */

function buildDetailTextures(rng) {
  const T = {};

  T.glow = canvasTex(128, 128, (g, w, h) => {
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.22, 'rgba(255,255,255,0.55)');
    gr.addColorStop(0.55, 'rgba(255,255,255,0.13)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  });

  T.cone = canvasTex(8, 128, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.35, 'rgba(255,255,255,0.4)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  });

  T.windowDark = canvasTex(128, 160, (g, w, h) => {
    g.fillStyle = '#0a0f15';
    g.fillRect(0, 0, w, h);
    const gr = g.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, 'rgba(70,95,125,0.35)');
    gr.addColorStop(0.5, 'rgba(15,22,32,0.1)');
    gr.addColorStop(1, 'rgba(50,66,90,0.25)');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(120,135,150,${0.03 + rng() * 0.06})`;
      g.fillRect(rng() * w, 0, 1 + rng() * 2, h * (0.3 + rng() * 0.7));
    }
    g.fillStyle = '#1c1d1e';
    g.fillRect(0, 0, w, 7);
    g.fillRect(0, h - 7, w, 7);
    g.fillRect(0, 0, 7, h);
    g.fillRect(w - 7, 0, 7, h);
    g.fillRect(w / 2 - 3, 0, 6, h);
    g.fillRect(0, h * 0.42, w, 6);
  });

  T.windowLit = canvasTex(128, 160, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#ffb85a');
    gr.addColorStop(0.6, '#d9802c');
    gr.addColorStop(1, '#7a3c12');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    // half-drawn blinds
    for (let y = 8; y < h * 0.55; y += 7) {
      g.fillStyle = 'rgba(40,22,8,0.55)';
      g.fillRect(0, y, w, 3);
    }
    // interior clutter silhouette
    g.fillStyle = 'rgba(20,10,4,0.75)';
    g.fillRect(w * 0.12, h * 0.72, w * 0.3, h * 0.3);
    g.fillRect(w * 0.6, h * 0.62, w * 0.14, h * 0.4);
    g.fillStyle = '#15120f';
    g.fillRect(0, 0, w, 7);
    g.fillRect(0, h - 7, w, 7);
    g.fillRect(0, 0, 7, h);
    g.fillRect(w - 7, 0, 7, h);
    g.fillRect(w / 2 - 3, 0, 6, h);
  });

  T.plywood = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#6b5334';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {
      const y = rng() * h;
      g.strokeStyle = `rgba(${40 + rng() * 60},${28 + rng() * 40},${12 + rng() * 20},${0.12 + rng() * 0.25})`;
      g.lineWidth = 0.6 + rng() * 1.6;
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(w * 0.3, y + rng() * 10 - 5, w * 0.7, y + rng() * 10 - 5, w, y + rng() * 8 - 4);
      g.stroke();
    }
    // water staining
    const st = g.createLinearGradient(0, 0, 0, h);
    st.addColorStop(0, 'rgba(15,12,8,0.55)');
    st.addColorStop(0.5, 'rgba(15,12,8,0.1)');
    st.addColorStop(1, 'rgba(15,12,8,0.45)');
    g.fillStyle = st;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#20170d';
    g.lineWidth = 3;
    g.strokeRect(1, 1, w - 2, h - 2);
    g.beginPath();
    g.moveTo(0, h / 2);
    g.lineTo(w, h / 2);
    g.stroke();
    g.fillStyle = '#17130e';
    for (let i = 0; i < 6; i++) {
      for (const y of [10, h / 2 - 8, h / 2 + 8, h - 10]) {
        g.beginPath();
        g.arc(14 + i * ((w - 28) / 5), y, 2.2, 0, TAU);
        g.fill();
      }
    }
    // sprayed X
    g.strokeStyle = 'rgba(150,22,16,0.7)';
    g.lineWidth = 9;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(60, 60);
    g.lineTo(196, 200);
    g.moveTo(198, 58);
    g.lineTo(58, 198);
    g.stroke();
  });

  T.sign = canvasTex(512, 320, (g, w, h) => {
    g.fillStyle = '#7e6c38';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#18191a';
    g.fillRect(0, 0, w, 14);
    g.fillRect(0, h - 14, w, 14);
    g.fillRect(0, 0, 14, h);
    g.fillRect(w - 14, 0, 14, h);
    g.fillRect(14, 96, w - 28, 8);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '900 68px Oswald, Impact, "Arial Narrow", sans-serif';
    g.fillText('QUARANTINE', w / 2, 58);
    g.font = '900 86px Oswald, Impact, "Arial Narrow", sans-serif';
    g.fillStyle = '#5a221d';
    g.fillText('SECTOR 07', w / 2, 162);
    g.fillStyle = '#18191a';
    g.font = '700 30px Rajdhani, "Arial Narrow", sans-serif';
    g.fillText('NO ENTRY  //  INFECTION HAZARD', w / 2, 232);
    g.fillText('LETHAL FORCE AUTHORIZED', w / 2, 272);
    for (let i = 0; i < 110; i++) {
      g.fillStyle = `rgba(22,20,16,${0.06 + rng() * 0.14})`;
      g.fillRect(rng() * w, rng() * h * 0.35, 2 + rng() * 6, h * (0.25 + rng() * 0.75));
    }
    g.fillStyle = 'rgba(48,14,12,0.42)';
    g.beginPath();
    g.ellipse(w * 0.82, h * 0.62, 46, 30, 0.4, 0, TAU);
    g.fill();
  });

  T.hazard = canvasTex(128, 64, (g, w, h) => {
    g.fillStyle = '#7a6834';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#1a1b1c';
    for (let x = -h; x < w + h; x += 64) {
      g.beginPath();
      g.moveTo(x, h);
      g.lineTo(x + 32, h);
      g.lineTo(x + 32 + h, 0);
      g.lineTo(x + h, 0);
      g.closePath();
      g.fill();
    }
    for (let i = 0; i < 150; i++) {
      g.fillStyle = `rgba(18,16,12,${0.08 + rng() * 0.28})`;
      g.fillRect(rng() * w, rng() * h, 1 + rng() * 6, 1 + rng() * 3);
    }
  }, { repeat: true });

  T.manhole = canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#1d1e1f';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#3b3a37';
    g.lineWidth = 4;
    for (let r = 12; r < 64; r += 12) {
      g.beginPath();
      g.arc(64, 64, r, 0, TAU);
      g.stroke();
    }
    for (let a = 0; a < 12; a++) {
      g.beginPath();
      g.moveTo(64 + Math.cos((a / 12) * TAU) * 14, 64 + Math.sin((a / 12) * TAU) * 14);
      g.lineTo(64 + Math.cos((a / 12) * TAU) * 60, 64 + Math.sin((a / 12) * TAU) * 60);
      g.stroke();
    }
    for (let i = 0; i < 200; i++) {
      g.fillStyle = `rgba(${90 + rng() * 60},${50 + rng() * 30},20,${rng() * 0.2})`;
      g.fillRect(rng() * w, rng() * h, 2, 2);
    }
  });

  T.grate = canvasTex(128, 64, (g, w, h) => {
    g.fillStyle = '#2c2b29';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#020202';
    for (let x = 8; x < w - 8; x += 12) g.fillRect(x, 8, 7, h - 16);
    g.strokeStyle = '#4a4339';
    g.lineWidth = 3;
    g.strokeRect(2, 2, w - 4, h - 4);
  });

  T.crackedGlass = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#0b1118';
    g.fillRect(0, 0, w, h);
    const hits = [[90, 110], [180, 70]];
    for (const [cx, cy] of hits) {
      g.strokeStyle = 'rgba(205,220,235,0.75)';
      for (let i = 0; i < 26; i++) {
        const a = rng() * TAU;
        let x = cx;
        let y = cy;
        g.lineWidth = 0.5 + rng() * 1.3;
        g.beginPath();
        g.moveTo(x, y);
        const segs = 4 + Math.floor(rng() * 5);
        for (let s = 0; s < segs; s++) {
          const l = 10 + rng() * 34;
          const aa = a + (rng() - 0.5) * 0.5;
          x += Math.cos(aa) * l;
          y += Math.sin(aa) * l;
          g.lineTo(x, y);
        }
        g.stroke();
      }
      for (let r = 10; r < 90; r += 12 + rng() * 14) {
        g.strokeStyle = `rgba(200,215,230,${0.2 + rng() * 0.35})`;
        g.lineWidth = 0.7;
        g.beginPath();
        g.arc(cx, cy, r, rng() * TAU, rng() * TAU);
        g.stroke();
      }
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, 26);
      gr.addColorStop(0, 'rgba(230,240,250,0.85)');
      gr.addColorStop(1, 'rgba(230,240,250,0)');
      g.fillStyle = gr;
      g.fillRect(cx - 26, cy - 26, 52, 52);
    }
  });

  // Weathered, mud-splattered charcoal/white cruiser door livery.
  T.policeDoor = canvasTex(512, 144, (g, w, h) => {
    g.fillStyle = '#1a1d21';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#c6c5bd';
    g.fillRect(40, 0, 432, h);
    g.fillStyle = '#1a1d21';
    g.fillRect(40, 92, 432, 9);
    g.fillRect(40, 106, 432, 3);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '900 38px Oswald, Impact, "Arial Narrow", sans-serif';
    g.fillText('METRO POLICE // 207', w / 2, 50);
    // door shut lines
    g.strokeStyle = 'rgba(6,7,8,0.85)';
    g.lineWidth = 2;
    for (const x of [40, 262, 472]) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, h);
      g.stroke();
    }
    // rain-washed grime streaks + scuffs
    for (let i = 0; i < 150; i++) {
      g.fillStyle = `rgba(22,22,20,${0.04 + rng() * 0.12})`;
      g.fillRect(rng() * w, rng() * h * 0.5, 1 + rng() * 4, h * (0.2 + rng() * 0.8));
    }
    g.strokeStyle = 'rgba(30,31,32,0.5)';
    g.lineWidth = 1;
    for (let i = 0; i < 26; i++) {
      const x = rng() * w;
      const y = rng() * h;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + 20 + rng() * 90, y + rng() * 8 - 4);
      g.stroke();
    }
    // mud thrown up from the wheels: dense along the sill, thinning upward
    const mud = g.createLinearGradient(0, h * 0.4, 0, h);
    mud.addColorStop(0, 'rgba(52,40,28,0)');
    mud.addColorStop(0.6, 'rgba(52,40,28,0.45)');
    mud.addColorStop(1, 'rgba(40,31,22,0.92)');
    g.fillStyle = mud;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 420; i++) {
      const k = rng() * rng();
      g.fillStyle = `rgba(${44 + rng() * 26},${33 + rng() * 18},${22 + rng() * 12},${0.3 + rng() * 0.55})`;
      g.beginPath();
      g.ellipse(rng() * w, h * (1 - k * 0.85), 0.8 + rng() * 3.2, 0.8 + rng() * 4.5, rng() * 3, 0, TAU);
      g.fill();
    }
  });

  // 4 weathered road-paint strip variants (64px columns): chipped, tyre-worn, alpha-feathered edges.
  T.roadPaint = canvasTex(256, 256, (g, w, h) => {
    const prng = mulberry32(0x9a17d07);
    for (let s = 0; s < 4; s++) {
      const x0 = s * 64;
      g.save();
      g.beginPath();
      g.rect(x0, 0, 64, h);
      g.clip();
      g.fillStyle = '#e9e6dc';
      g.fillRect(x0 + 3, 3, 58, h - 6);
      for (let i = 0; i < 240; i++) {
        g.fillStyle = `rgba(${40 + prng() * 50},${38 + prng() * 45},${34 + prng() * 40},${0.05 + prng() * 0.16})`;
        g.fillRect(x0 + prng() * 64, prng() * h, 1 + prng() * 7, 1 + prng() * 16);
      }
      g.globalCompositeOperation = 'destination-out';
      // feathered worn edges
      const F = 11;
      for (const [ax, ay, bx, by, rx, ry, rw, rh] of [
        [x0, 0, x0 + F, 0, x0, 0, F, h],
        [x0 + 64, 0, x0 + 64 - F, 0, x0 + 64 - F, 0, F, h],
        [0, 0, 0, F, x0, 0, 64, F],
        [0, h, 0, h - F, x0, h - F, 64, F],
      ]) {
        const gr = g.createLinearGradient(ax, ay, bx, by);
        gr.addColorStop(0, 'rgba(0,0,0,1)');
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr;
        g.fillRect(rx, ry, rw, rh);
      }
      // chips (denser toward the edges)
      for (let i = 0; i < 70 + s * 28; i++) {
        const e = prng();
        const cx = x0 + (prng() > 0.5 ? e * e * 32 : 64 - e * e * 32);
        const cy = prng() * h;
        const r = 1.5 + prng() * (5 + s * 1.5);
        const gr = g.createRadialGradient(cx, cy, r * 0.3, cx, cy, r);
        gr.addColorStop(0, `rgba(0,0,0,${0.6 + prng() * 0.4})`);
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr;
        g.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
      // tyre wear along the strip + hairline cracks
      for (let i = 0; i < 12; i++) {
        g.fillStyle = `rgba(0,0,0,${0.12 + prng() * 0.3})`;
        g.fillRect(x0 + prng() * 64, prng() * h, 1 + prng() * 5, 30 + prng() * 130);
      }
      g.strokeStyle = 'rgba(0,0,0,0.95)';
      for (let i = 0; i < 5; i++) {
        let x = x0 + prng() * 64;
        let y = prng() * h;
        g.lineWidth = 0.8 + prng() * 1.2;
        g.beginPath();
        g.moveTo(x, y);
        for (let k = 0; k < 6; k++) {
          x += prng() * 26 - 13;
          y += prng() * 30 - 15;
          g.lineTo(x, y);
        }
        g.stroke();
      }
      g.restore();
    }
  });

  // Soft radial contact shadow (grounds the hero cruiser on the wet road).
  T.contact = canvasTex(128, 128, (g, w, h) => {
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(0,0,0,0.9)');
    gr.addColorStop(0.45, 'rgba(0,0,0,0.72)');
    gr.addColorStop(0.75, 'rgba(0,0,0,0.26)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  });

  // Dead-tree bark: dark grey-brown with furrows running along the limb (tube U axis).
  T.bark = canvasTex(256, 128, (g, w, h) => {
    g.fillStyle = '#2b2520';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 240; i++) {
      const y = rng() * h;
      const x = rng() * w;
      const l = 20 + rng() * 90;
      const v = 18 + rng() * 50;
      g.strokeStyle = `rgba(${v + 8},${v + 2},${v - 4},${0.25 + rng() * 0.5})`;
      g.lineWidth = 0.6 + rng() * 2.4;
      g.beginPath();
      g.moveTo(x, y);
      g.bezierCurveTo(x + l * 0.3, y + rng() * 5 - 2.5, x + l * 0.7, y + rng() * 5 - 2.5, x + l, y + rng() * 4 - 2);
      g.stroke();
    }
    for (let i = 0; i < 30; i++) {
      g.fillStyle = `rgba(8,7,6,${0.3 + rng() * 0.4})`;
      g.beginPath();
      g.ellipse(rng() * w, rng() * h, 3 + rng() * 9, 1 + rng() * 2.5, 0, 0, TAU);
      g.fill();
    }
  }, { repeat: true });
  T.bark.repeat.set(3, 2);

  T.skyline = canvasTex(64, 128, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#1e2631');
    gr.addColorStop(0.55, '#27303c');
    gr.addColorStop(1, '#343d49');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    for (let y = 6; y < h - 4; y += 6) {
      for (let x = 4; x < w - 4; x += 6) {
        const r = rng();
        if (r > 0.962) {
          g.fillStyle = r > 0.988 ? 'rgba(235,145,70,0.65)' : 'rgba(155,145,120,0.32)';
          g.fillRect(x, y, 2, 3);
        }
      }
    }
  });

  // Soft smoky amber horizon haze (wraps seamlessly around the skyline cylinder).
  T.horizon = canvasTex(512, 256, (g, w, h) => {
    const hrng = mulberry32(0x40a2e07);
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, 'rgba(120,64,30,0)');
    gr.addColorStop(0.3, 'rgba(150,80,36,0.04)');
    gr.addColorStop(0.6, 'rgba(196,110,48,0.16)');
    gr.addColorStop(0.85, 'rgba(226,140,66,0.3)');
    gr.addColorStop(1, 'rgba(240,160,84,0.36)');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    // drifting smoke banks carve irregular soft gaps out of the glow
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 28; i++) {
      const x = hrng() * w;
      const y = h * (0.25 + hrng() * 0.75);
      const r = 30 + hrng() * 70;
      const a = 0.25 + hrng() * 0.35;
      for (const ox of [-w, 0, w]) {
        const sm = g.createRadialGradient(x + ox, y, 0, x + ox, y, r);
        sm.addColorStop(0, `rgba(0,0,0,${a})`);
        sm.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = sm;
        g.fillRect(x + ox - r, y - r, r * 2, r * 2);
      }
    }
    g.globalCompositeOperation = 'source-over';
  });

  T.coals = canvasTex(64, 64, (g, w, h) => {
    // Mostly charred black bed with a sparse scatter of small deep-orange glowing cracks.
    g.fillStyle = '#080403';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 26; i++) {
      const x = rng() * w;
      const y = rng() * h;
      const r = 1.2 + rng() * 3.2;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(255,${95 + rng() * 60},${14 + rng() * 26},0.9)`);
      gr.addColorStop(1, 'rgba(120,16,0,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 34; i++) {
      g.fillStyle = `rgba(4,3,3,${0.5 + rng() * 0.4})`;
      g.beginPath();
      g.ellipse(rng() * w, rng() * h, 2 + rng() * 5, 1.5 + rng() * 3, rng() * 3, 0, TAU);
      g.fill();
    }
  });

  return T;
}

/* -------------------------------------------------------------------------- */
/*  createEnvironment                                                         */
/* -------------------------------------------------------------------------- */

export function createEnvironment(scene, textures, assets = null) {
  const rng = mulberry32(0x5ec70707);
  const rr = (a, b) => a + rng() * (b - a);

  const group = new THREE.Group();
  group.name = 'QuarantineSector07';
  scene.add(group);

  const colliders = [];
  const shootableMeshes = [];
  const spawnPoints = [];

  // Make shared PBR sets tile.
  for (const key of ['asphalt', 'concrete', 'brick', 'rustMetal', 'gunmetal', 'polymer', 'zombieCloth']) {
    const set = textures[key];
    if (!set) continue;
    for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) {
      const t = set[k];
      if (t && (t.wrapS !== THREE.RepeatWrapping || t.wrapT !== THREE.RepeatWrapping)) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.needsUpdate = true;
      }
    }
  }

  const D = buildDetailTextures(rng);

  /* ------------------------------ materials ------------------------------ */

  const LM = (assets && assets.lightmaps) || {};
  if (LM.groundGI) LM.groundGI.channel = 1;
  if (LM.groundAO) LM.groundAO.channel = 1;
  if (LM.shellGI) LM.shellGI.channel = 1;
  if (LM.shellAO) LM.shellAO.channel = 1;

  // Wet film: puddles mirror the 32-bit storm HDRI while Cycles baked GI/AO grounds every contact shadow & fire bounce.
  const asphaltOpts = () => {
    const o = {
      color: 0xbec2c6,
      clearcoat: 0.94,
      clearcoatRoughness: 1,
      clearcoatRoughnessMap: textures.asphalt.roughnessMap,
      envMapIntensity: 1.55,
      normalScale: new THREE.Vector2(1.15, 1.15),
    };
    if (LM.groundGI) {
      o.lightMap = LM.groundGI;
      o.lightMapIntensity = 1.55;
    }
    if (LM.groundAO) {
      o.aoMap = LM.groundAO;
      o.aoMapIntensity = 0.94;
    }
    return o;
  };
  let asphaltMat;
  try {
    // Node material: animated raindrop rings shimmer across the puddles (WebGPU + WebGL2).
    asphaltMat = pbr(textures.asphalt, asphaltOpts(), THREE.MeshPhysicalNodeMaterial);
    asphaltMat.clearcoatRoughnessNode = rainRippleClearcoatRoughness(textures.asphalt.roughnessMap);
  } catch (err) {
    console.warn('[DEADFALL] Rain ripple node material unavailable — using static wet asphalt.', err);
    asphaltMat = pbr(textures.asphalt, asphaltOpts(), THREE.MeshPhysicalMaterial);
  }
  const outerAsphaltMat = pbr(textures.asphalt, { color: 0x62666b, roughness: 0.85, envMapIntensity: 0.6 });

  const shellLM = {};
  if (LM.shellGI) {
    shellLM.lightMap = LM.shellGI;
    shellLM.lightMapIntensity = 1.65;
  }
  if (LM.shellAO) {
    shellLM.aoMap = LM.shellAO;
    shellLM.aoMapIntensity = 0.94;
  }
  const shellOverpassMat = pbr(textures.concrete, { color: 0x767b80, roughness: 0.78, envMapIntensity: 0.75, ...shellLM });
  const shellConcreteMat = pbr(textures.concrete, { color: 0x909394, roughness: 0.82, envMapIntensity: 0.72, ...shellLM });
  const shellBrickMat = pbr(textures.brick, { color: 0x8a746b, roughness: 0.90, envMapIntensity: 0.65, ...shellLM });
  const shellSidewalkMat = pbr(textures.concrete, { color: 0x979996, roughness: 0.72, envMapIntensity: 0.88, ...shellLM });
  const shellRecessMat = new THREE.MeshStandardMaterial({
    map: D.windowDark,
    color: 0x262d36,
    roughness: 0.16,
    metalness: 0.78,
    envMapIntensity: 1.1,
    ...shellLM,
  });

  const concreteMat = pbr(textures.concrete, { color: 0x8e9194, roughness: 0.82 });
  const overpassMat = pbr(textures.concrete, { color: 0x6a7076, roughness: 0.76 });
  const sidewalkMat = pbr(textures.concrete, { color: 0x989a96, roughness: 0.72 });
  const trimMat = pbr(textures.concrete, { color: 0x66686c, roughness: 0.8 });
  const rustMat = pbr(textures.rustMetal, { roughness: 0.9 });
  const rustDSMat = pbr(textures.rustMetal, { roughness: 0.9, side: THREE.DoubleSide });
  const burntMat = pbr(textures.rustMetal, { color: 0x453934, roughness: 1 });
  const containerMat = pbr(textures.rustMetal, { color: 0x5c7174, roughness: 0.86 });
  const gunmetalMat = pbr(textures.gunmetal, { roughness: 0.75 });
  const polymerMat = pbr(textures.polymer, { roughness: 0.9 });
  const oliveMat = pbr(textures.gunmetal, { color: 0x656c52, roughness: 0.95, metalness: 0.3 });
  const sandbagMat = pbr(textures.zombieCloth, { color: 0x877b5f, roughness: 0.96 });
  // Dark tinted reflective glass (rain-streaked via the shared roughness map).
  const carGlassMat = new THREE.MeshPhysicalMaterial({
    roughnessMap: textures.gunmetal.roughnessMap,
    color: 0x0b1118,
    roughness: 0.1,
    metalness: 0.92,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.8,
    side: THREE.DoubleSide,
  });
  const crackedGlassMat = new THREE.MeshStandardMaterial({
    map: D.crackedGlass,
    emissiveMap: D.crackedGlass,
    emissive: 0x3a4652,
    emissiveIntensity: 0.35,
    roughness: 0.25,
    metalness: 0.6,
  });
  const windowDarkMat = new THREE.MeshStandardMaterial({ map: D.windowDark, roughness: 0.14, metalness: 0.75 });
  const windowLitMat = new THREE.MeshStandardMaterial({
    map: D.windowLit,
    emissiveMap: D.windowLit,
    emissive: 0xffa550,
    emissiveIntensity: 0.85,
    roughness: 0.5,
  });
  const plywoodMat = new THREE.MeshStandardMaterial({
    map: D.plywood,
    normalMap: textures.concrete.normalMap,
    roughness: 0.8,
  });
  const signMat = new THREE.MeshStandardMaterial({
    map: D.sign,
    emissiveMap: D.sign,
    emissive: 0xffffff,
    emissiveIntensity: 0.06,
    roughness: 0.5,
    metalness: 0.3,
  });
  const hazardMat = new THREE.MeshStandardMaterial({ map: D.hazard, roughness: 0.6, metalness: 0.2 });
  const manholeMat = new THREE.MeshStandardMaterial({
    map: D.manhole,
    normalMap: textures.gunmetal.normalMap,
    roughness: 0.4,
    metalness: 0.85,
  });
  const grateMat = new THREE.MeshStandardMaterial({ map: D.grate, roughness: 0.5, metalness: 0.8 });
  const policeDoorMat = new THREE.MeshPhysicalMaterial({
    map: D.policeDoor,
    roughnessMap: textures.gunmetal.roughnessMap,
    roughness: 0.62,
    metalness: 0.35,
    clearcoat: 0.6,
    clearcoatRoughness: 0.3,
    envMapIntensity: 1.2,
  });
  const contactShadowMat = new THREE.MeshBasicMaterial({
    map: D.contact,
    color: 0x000000,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const wheelDishMat = pbr(textures.polymer, { color: 0x232527, roughness: 0.78 });
  const charMat = pbr(textures.rustMetal, { color: 0x1b1512, roughness: 1, metalness: 0.1 });
  const barkMat = new THREE.MeshStandardMaterial({
    map: D.bark,
    normalMap: textures.concrete.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughnessMap: textures.concrete.roughnessMap,
    roughness: 0.95,
    metalness: 0,
  });
  const policePaintMat = pbr(
    textures.gunmetal,
    { color: 0x4a5058, roughness: 0.55, metalness: 0.6, clearcoat: 0.9, clearcoatRoughness: 0.2, envMapIntensity: 1.3 },
    THREE.MeshPhysicalMaterial,
  );
  const carPaint = (hex) =>
    pbr(
      textures.gunmetal,
      { color: hex, roughness: 0.6, metalness: 0.55, clearcoat: 0.85, clearcoatRoughness: 0.22, envMapIntensity: 1.3 },
      THREE.MeshPhysicalMaterial,
    );
  const skylineMat = new THREE.MeshBasicMaterial({ map: D.skyline, color: 0x9aa6b8, fog: true });
  const deadLampMat = new THREE.MeshStandardMaterial({
    map: D.windowDark,
    roughness: 0.2,
    metalness: 0.7,
  });
  const tailLampMat = new THREE.MeshStandardMaterial({
    map: D.glow,
    color: 0x400806,
    emissive: 0xff1a10,
    emissiveIntensity: 0.25,
    roughness: 0.3,
  });
  const redLampMat = new THREE.MeshStandardMaterial({
    map: D.glow,
    color: 0x3a0503,
    emissive: 0xff2010,
    emissiveIntensity: 2,
    roughness: 0.3,
  });
  const coalMat = new THREE.MeshStandardMaterial({
    map: D.coals,
    emissiveMap: D.coals,
    emissive: 0xff6a1e,
    emissiveIntensity: 3,
    roughness: 1,
  });

  // Storefront neon on sector07_shell.glb (colours = MAT_DEFS in the bake script, linear RGB).
  const neonMat = (r, g, b) => {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0, envMapIntensity: 0.25 });
    m.color.setRGB(r * 0.16, g * 0.16, b * 0.16); // dim glass tube body so only the emission reads
    m.emissive.setRGB(r, g, b);
    m.emissiveIntensity = NEON_INTENSITY;
    return m;
  };
  const neonAmberMat = neonMat(1.0, 0.55, 0.12);
  const neonRedMat = neonMat(1.0, 0.07, 0.05);
  const neonCyanMat = neonMat(0.08, 0.85, 0.9);
  neonAmberMat.name = 'mat_neon_amber';
  neonRedMat.name = 'mat_neon_red';
  neonCyanMat.name = 'mat_neon_cyan';
  const flareMat = new THREE.MeshStandardMaterial({
    color: 0x2a0606,
    emissive: 0xff1a22,
    emissiveIntensity: 5,
    roughness: 0.5,
  });

  const brickCache = new Map();
  function facadeMat(style, tint) {
    const key = `${style}:${tint}`;
    if (!brickCache.has(key)) {
      brickCache.set(
        key,
        pbr(style === 'brick' ? textures.brick : textures.concrete, {
          color: tint,
          roughness: style === 'brick' ? 0.88 : 0.78,
        }),
      );
    }
    return brickCache.get(key);
  }

  /* ------------------------------- helpers ------------------------------- */

  function add(mesh, { cast = true, receive = true, shoot = true, parent = group } = {}) {
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    parent.add(mesh);
    if (shoot) shootableMeshes.push(mesh);
    return mesh;
  }

  const _m = new THREE.Matrix4();
  const _m2 = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3();
  const _c = new THREE.Color();

  const batches = [];
  function createBatch(geometry, material, { cast = false, receive = true, shoot = false } = {}) {
    const mats = [];
    const b = {
      add(px, py, pz, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0, parent = null) {
        _e.set(rx, ry, rz);
        _q.setFromEuler(_e);
        const m = new THREE.Matrix4().compose(_p.set(px, py, pz), _q, _s.set(sx, sy, sz));
        if (parent) m.premultiply(parent);
        mats.push(m);
      },
      build() {
        if (!mats.length) return null;
        const im = new THREE.InstancedMesh(geometry, material, mats.length);
        for (let i = 0; i < mats.length; i++) im.setMatrixAt(i, mats[i]);
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingSphere();
        im.computeBoundingBox();
        add(im, { cast, receive, shoot });
        return im;
      },
    };
    batches.push(b);
    return b;
  }

  function addCollider(minX, maxX, minZ, maxZ, maxY, tag) {
    colliders.push({ minX, maxX, minZ, maxZ, maxY, tag });
  }

  /** Oriented footprint -> one or several tight AABBs along its length. */
  function addObb(cx, cz, len, wid, rot, maxY, tag) {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const aligned = Math.abs(s) < 0.03 || Math.abs(c) < 0.03;
    const n = aligned ? 1 : Math.max(1, Math.round((len / wid) * 1.6));
    const hl = len / (2 * n);
    const hw = wid / 2;
    const ex = Math.abs(c) * hl + Math.abs(s) * hw;
    const ez = Math.abs(s) * hl + Math.abs(c) * hw;
    for (let i = 0; i < n; i++) {
      const t = -len / 2 + hl * (2 * i + 1);
      const px = cx + c * t;
      const pz = cz - s * t;
      addCollider(px - ex, px + ex, pz - ez, pz + ez, maxY, tag);
    }
  }

  function glowSprite(color, size, x, y, z, parent = group, opacity = 1) {
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: D.glow,
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    sp.scale.set(size, size, 1);
    sp.position.set(x, y, z);
    parent.add(sp);
    return sp;
  }

  /* ------------------------- photogrammetry props ------------------------ */

  const _box = new THREE.Box3();

  /**
   * Places a real scanned prop (holder > pivot > prop) or returns null when `assets` cannot
   * supply it, so callers keep their procedural fallback. `alignLong` turns the pivot so the
   * prop's longest horizontal axis runs along the holder's local X.
   */
  function placeProp(key, opts, x, y, z, rotY = 0, { shoot = true, parent = group, alignLong = false } = {}) {
    if (!assets || typeof assets.cloneProp !== 'function') return null;
    let prop = null;
    try {
      prop = assets.cloneProp(key, Object.assign({ receiveShadow: true }, opts));
    } catch (err) {
      prop = null;
    }
    if (!prop) return null;
    _box.setFromObject(prop);
    if (_box.isEmpty()) return null;
    const size = _box.getSize(new THREE.Vector3());
    const pivot = new THREE.Group();
    pivot.add(prop);
    if (alignLong && size.z > size.x) pivot.rotation.y = Math.PI / 2;
    const holder = new THREE.Group();
    holder.name = `prop:${key}`;
    holder.position.set(x, y, z);
    holder.rotation.y = rotY;
    holder.add(pivot);
    parent.add(holder);
    if (shoot) {
      prop.traverse((o) => {
        if (o.isMesh) shootableMeshes.push(o);
      });
    }
    return { holder, pivot, prop, size, length: Math.max(size.x, size.z), width: Math.min(size.x, size.z) };
  }

  /** Tight world AABB collider around a placed prop (holder must sit directly in `group`). */
  function propCollider(p, tag, pad = 0.05) {
    p.holder.updateMatrixWorld(true);
    _box.setFromObject(p.holder);
    addCollider(_box.min.x + pad, _box.max.x - pad, _box.min.z + pad, _box.max.z - pad, _box.max.y, tag);
  }

  /** Slumped pile of scanned cement sacks (no-op when the scan is unavailable). */
  function cementStack(x, z, rot, n) {
    let h = 0;
    for (let i = 0; i < n; i++) {
      const p = placeProp(
        'cementBag',
        { maxDim: 0.72 },
        x + rr(-0.05, 0.05), h, z + rr(-0.05, 0.05),
        rot + (i % 2) * 0.35 + rr(-0.12, 0.12),
        { alignLong: true },
      );
      if (!p) break;
      h += p.size.y * 0.94;
      if (p.size.y > p.width) break; // upright sack: don't stack a tower
    }
    if (h > 0) addCollider(x - 0.34, x + 0.34, z - 0.34, z + 0.34, h, 'cement');
  }

  /* ------------------------------- batches ------------------------------- */

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const trimB = createBatch(unitBox, trimMat);
  const winDarkB = createBatch(unitBox, windowDarkMat);
  const winLitB = createBatch(unitBox, windowLitMat);
  const plyB = createBatch(unitBox, plywoodMat);
  const signB = createBatch(unitBox, signMat);
  const rustB = createBatch(unitBox, rustMat);
  const metalB = createBatch(unitBox, gunmetalMat, { cast: true });
  const grateB = createBatch(unitBox, grateMat);
  const skylineB = createBatch(unitBox, skylineMat, { receive: false });
  const redLampB = createBatch(new THREE.SphereGeometry(0.5, 10, 8), redLampMat, { receive: false });

  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 20).rotateX(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.23, 0.23, 0.25, 20).rotateX(Math.PI / 2);
  const wheelB = createBatch(wheelGeo, polymerMat, { cast: true });
  const hubB = createBatch(hubGeo, gunmetalMat);
  // Multi-spoke alloy: bright rim lip (hub) + dark recessed dish + 10 spokes + centre cap.
  const dishB = createBatch(new THREE.CylinderGeometry(0.185, 0.185, 0.256, 18).rotateX(Math.PI / 2), wheelDishMat);
  const spokeB = createBatch(new THREE.BoxGeometry(0.39, 0.042, 0.264), gunmetalMat);
  const capB = createBatch(new THREE.CylinderGeometry(0.06, 0.06, 0.276, 10).rotateX(Math.PI / 2), gunmetalMat);
  const darkB = createBatch(unitBox, polymerMat, { cast: true });

  function addCarWheel(M, wx, wz, steer = 0, flat = 1) {
    const y = 0.34 * flat;
    wheelB.add(wx, y, wz, 1, flat, 1, 0, steer, 0, M);
    hubB.add(wx, y, wz, 1, flat, 1, 0, steer, 0, M);
    dishB.add(wx, y, wz, 1, flat, 1, 0, steer, 0, M);
    capB.add(wx, y, wz, 1, 1, 1, 0, steer, 0, M);
    for (let k = 0; k < 5; k++) spokeB.add(wx, y, wz, 1, 1, 1, 0, steer, (k / 5) * Math.PI, M);
  }

  const jerseyShape = new THREE.Shape();
  jerseyShape.moveTo(-0.3, 0);
  jerseyShape.lineTo(0.3, 0);
  jerseyShape.lineTo(0.3, 0.18);
  jerseyShape.lineTo(0.14, 0.42);
  jerseyShape.lineTo(0.1, 0.85);
  jerseyShape.lineTo(-0.1, 0.85);
  jerseyShape.lineTo(-0.14, 0.42);
  jerseyShape.lineTo(-0.3, 0.18);
  jerseyShape.closePath();
  const jerseyGeo = new THREE.ExtrudeGeometry(jerseyShape, { depth: 3, bevelEnabled: false });
  jerseyGeo.translate(0, 0, -1.5);
  jerseyGeo.rotateY(Math.PI / 2);
  scaleUV(jerseyGeo, 0.6);
  const jerseyB = createBatch(jerseyGeo, concreteMat, { cast: true, shoot: true });

  const sandbagGeo = new THREE.SphereGeometry(0.5, 10, 7);
  const sandbagB = createBatch(sandbagGeo, sandbagMat, { cast: true, shoot: true });

  const rubbleGeo = new THREE.DodecahedronGeometry(0.5, 0);
  const rubbleB = createBatch(rubbleGeo, concreteMat, { cast: true });
  const charB = createBatch(rubbleGeo, charMat);

  const manholeB = createBatch(new THREE.CylinderGeometry(0.46, 0.46, 0.03, 24), manholeMat);

  /* -------------------------------- lights ------------------------------- */

  // Dusk chiaroscuro: low cool slate fill so Cycles baked GI & crevice AO stay deep and rich.
  const hemi = new THREE.HemisphereLight(0x627c9e, 0x1e2024, HEMI_BASE);
  group.add(hemi);

  // Raking warm storm-break key with tight 28m shadow frustum (rendered once at boot for static props).
  const sun = new THREE.DirectionalLight(0xffa862, SUN_BASE);
  sun.position.set(-36, 18, -42);
  sun.target.position.set(0, 0, -2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -44;
  sun.shadow.camera.right = 44;
  sun.shadow.camera.top = 40;
  sun.shadow.camera.bottom = -40;
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 130;
  sun.shadow.bias = -0.00045;
  sun.shadow.normalBias = 0.045;
  group.add(sun, sun.target);

  /* -------------------------------- ground ------------------------------- */

  {
    // Main 84x84m wet asphalt plane with UV0 tiled PBR + UV1 exact [0..1] Cycles GI/AO lightmap
    // (u = (x + 42) / 84, v = (42 - z) / 84 — identical to the Blender ground bake).
    const geo = new THREE.PlaneGeometry(ROAD_SIZE, ROAD_SIZE, 1, 1);
    const uv0 = geo.attributes.uv;
    geo.setAttribute('uv1', new THREE.BufferAttribute(new Float32Array(uv0.array), 2));
    scaleUV(geo, ROAD_SIZE / 5.5);
    geo.rotateX(-Math.PI / 2);
    const ground = add(new THREE.Mesh(geo, asphaltMat), { cast: false });
    ground.name = 'ground';

    // Outer ground apron extending beneath buildings so no horizon gap ever shows.
    const outerGeo = new THREE.PlaneGeometry(240, 240, 1, 1);
    scaleUV(outerGeo, 240 / 8);
    outerGeo.rotateX(-Math.PI / 2);
    const outerGround = new THREE.Mesh(outerGeo, outerAsphaltMat);
    outerGround.position.y = -0.025;
    outerGround.receiveShadow = false;
    group.add(outerGround);

    // Storm grates along the curbs: the baked shell already models them, so only the
    // procedural fallback needs these.
    if (!assets?.sectorShell?.scene) {
      for (const s of [-1, 1]) {
        for (const p of [-28, -14, 0, 14, 28]) {
          grateB.add(s * (SW_IN - 0.32), 0.012, p, 0.5, 0.03, 1.0);
          if (s > 0) grateB.add(p, 0.012, SW_IN - 0.32, 1.0, 0.03, 0.5);
        }
      }
    }

    // Ultra-flush weathered road-paint decals (one merged mesh, y = 0.004). uv = paint strip atlas,
    // uv1 = the ground's lightmap UV, so the same puddle film + baked GI/AO carry straight across them.
    {
      const pos = [];
      const nrm = [];
      const uvs = [];
      const uv1 = [];
      const col = [];
      const idx = [];
      const WHITE = [0.6, 0.59, 0.55];
      const YELLOW = [0.42, 0.3, 0.07];
      const strip = (cx, cz, wid, len, alongX, c) => {
        const hx = (alongX ? len : wid) / 2;
        const hz = (alongX ? wid : len) / 2;
        const u0 = Math.floor(rng() * 4) / 4;
        const u1 = u0 + 0.25;
        const flip = rng() > 0.5;
        const base = pos.length / 3;
        const corners = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]];
        const cu = alongX ? [[u0, 0], [u0, 1], [u1, 1], [u1, 0]] : [[u0, 0], [u1, 0], [u1, 1], [u0, 1]];
        for (let k = 0; k < 4; k++) {
          const x = cx + corners[k][0];
          const z = cz + corners[k][1];
          pos.push(x, 0.004, z);
          nrm.push(0, 1, 0);
          uvs.push(cu[k][0], flip ? 1 - cu[k][1] : cu[k][1]);
          uv1.push(x / ROAD_SIZE + 0.5, 0.5 - z / ROAD_SIZE);
          col.push(c[0], c[1], c[2]);
        }
        idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
      };
      // Centre-line dashes down both 14m boulevards (broken up by wear).
      for (let t = -32; t <= 32.01; t += 4) {
        if (Math.abs(t) < 11.5) continue;
        if (rng() > 0.14) strip(0, t, 0.15, 2.2, false, YELLOW);
        if (rng() > 0.14) strip(t, 0, 0.15, 2.2, true, YELLOW);
      }
      // Zebra crosswalks boxing the wider intersection (14m carriageway, gantry columns at x = +-7.4).
      for (let t = -6.6; t <= 6.61; t += 1.2) {
        for (const sgn of [-1, 1]) {
          if (rng() > 0.12) strip(t, sgn * 9.4, 0.52, 2.6, false, WHITE);
          if (rng() > 0.12) strip(sgn * 9.4, t, 0.52, 2.6, true, WHITE);
        }
      }
      // Stop lines just outside each crosswalk.
      for (const sgn of [-1, 1]) {
        strip(sgn * 3.4, sgn * 11.5, 6.4, 0.4, false, WHITE);
        strip(-sgn * 11.5, sgn * 3.4, 6.4, 0.4, true, WHITE);
      }
      const paintGeo = new THREE.BufferGeometry();
      paintGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      paintGeo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
      paintGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      paintGeo.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1, 2));
      paintGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      paintGeo.setIndex(idx);

      // Same puddle map as the asphalt, re-addressed through uv1 so puddles line up exactly.
      const puddleTex = textures.asphalt.roughnessMap.clone();
      puddleTex.channel = 1;
      puddleTex.repeat.multiplyScalar(ROAD_SIZE / 5.5);
      puddleTex.needsUpdate = true;
      const paintOpts = {
        map: D.roadPaint,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        roughness: 0.6,
        metalness: 0,
        clearcoat: 0.94,
        clearcoatRoughness: 1,
        clearcoatRoughnessMap: puddleTex,
        envMapIntensity: 1.45,
      };
      if (LM.groundGI) {
        paintOpts.lightMap = LM.groundGI;
        paintOpts.lightMapIntensity = 1.55;
      }
      if (LM.groundAO) {
        paintOpts.aoMap = LM.groundAO;
        paintOpts.aoMapIntensity = 0.94;
      }
      const paint = new THREE.Mesh(paintGeo, new THREE.MeshPhysicalMaterial(paintOpts));
      paint.name = 'roadPaintDecals';
      paint.castShadow = false;
      paint.receiveShadow = true;
      paint.renderOrder = 1;
      group.add(paint);
    }
    manholeB.add(1.8, 0.015, -2.5);
    manholeB.add(-2.4, 0.015, 9.8);
    manholeB.add(10.5, 0.015, 1.4);
    manholeB.add(-9.5, 0.015, -2.1);
    manholeB.add(3.2, 0.015, 21.5);
    manholeB.add(-4.4, 0.015, -23.5);
    manholeB.add(-22.5, 0.015, 1.6);
    manholeB.add(24.5, 0.015, -1.2);
  }

  /* ----------------------- Cycles-baked architectural shell --------------- */

  /** Viaduct pier plinths from Blender build_viaduct() (x = +-13.6 / +-40.2, z in [-42.8, -32.7]). */
  function addViaductColliders() {
    for (const s of [-1, 1]) {
      addCollider(s * 13.6 - 2.05, s * 13.6 + 2.05, -43.0, -32.65, 11, 'overpass');
      addCollider(s * 40.2 - 2.15, s * 40.2 + 2.15, -43.0, -32.65, 11, 'overpass');
    }
  }

  const neonGlows = [];
  let usingBakedShell = false;
  if (assets?.sectorShell?.scene) {
    const shell = assets.sectorShell.scene.clone(true);
    shell.name = 'Sector07BakedShell';
    const matMap = {
      mat_overpass: shellOverpassMat,
      mat_concrete: shellConcreteMat,
      mat_brick: shellBrickMat,
      mat_sidewalk: shellSidewalkMat,
      mat_recess: shellRecessMat,
      // Storefront neon: crisp emissive tubes + glyphs, no lightmap (they ARE the light source).
      mat_neon_amber: neonAmberMat,
      mat_neon_red: neonRedMat,
      mat_neon_cyan: neonCyanMat,
    };
    shell.traverse((obj) => {
      if (!obj.isMesh) return;
      const remap = (m) => matMap[m?.name || ''] || m;
      obj.material = Array.isArray(obj.material) ? obj.material.map(remap) : remap(obj.material);
      obj.castShadow = false; // Cycles already raytraced superior soft GI shadows & AO onto road & shell
      obj.receiveShadow = true;
      shootableMeshes.push(obj);
    });
    group.add(shell);
    usingBakedShell = true;

    addViaductColliders();

    // Soft additive halo hugging each neon light-box (positions = add_sign() calls in the bake script;
    // the coloured bounce on walls / wet road is already in the Cycles lightmaps).
    for (const [hex, x, y, z, nx, nz, w, cyan] of [
      [0xff8c1f, -FRONT + 0.4, 5.6, -13.5, 1, 0, 7.6, false], // CLINIC
      [0x14d9e6, -FRONT + 0.4, 5.6, 31.75, 1, 0, 7.2, true], // MOTEL
      [0xff120d, FRONT - 0.4, 5.6, 15.25, -1, 0, 9.4, false], // PHARMACY
      [0xff8c1f, 0, 9.4, -32.6, 0, 1, 16.5, false], // QUARANTINE SECTOR 07 (viaduct)
      [0xff8c1f, 0, 7.0, FRONT - 1.5, 0, -1, 16.5, false], // QUARANTINE SECTOR 07 (south gate)
    ]) {
      const base = 0.17;
      const sp = glowSprite(hex, 1, x + nx * 0.7, y, z + nz * 0.7, group, base);
      sp.scale.set(w, 4.2, 1);
      neonGlows.push({ sp, base, cyan, ph: x * 0.31 + z * 0.17 });
    }

    // Hazard band, quarantine signage & warning beacons on the viaduct's rear blast wall
    // (seen through the three open arches).
    const northBand = add(new THREE.Mesh(uvBox(80, 0.42, 0.08, 1), hazardMat), { cast: false, shoot: false });
    northBand.position.set(0, 3.42, VIADUCT.zBack + 1.54);
    for (const x of [-27, -3.2, 3.2, 27]) signB.add(x, 1.9, VIADUCT.zBack + 1.55, 2.0, 1.25, 0.06);
    for (const x of [-30, -18, 18, 30]) redLampB.add(x, 3.95, VIADUCT.zBack + 1.3, 0.24, 0.24, 0.24);

    // Subtle hazard strips & beacons on E/W/S avenue containment walls.
    for (const [bx, bz, ry] of [[FRONT - 0.62, 0, -Math.PI / 2], [-FRONT + 0.62, 0, Math.PI / 2], [0, FRONT - 0.62, Math.PI]]) {
      const mWall = new THREE.Matrix4().compose(
        new THREE.Vector3(bx, 0, bz),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)),
        new THREE.Vector3(1, 1, 1),
      );
      signB.add(-2.8, 1.9, 0.06, 2.0, 1.25, 0.05, 0, 0, 0.03, mWall);
      signB.add(3.0, 1.85, 0.06, 2.0, 1.25, 0.05, 0, 0, -0.04, mWall);
      redLampB.add(-5.6, 3.65, 0.05, 0.24, 0.24, 0.24, 0, 0, 0, mWall);
      redLampB.add(5.6, 3.65, 0.05, 0.24, 0.24, 0.24, 0, 0, 0, mWall);
    }

    // Subtle fire escapes & boarded storefronts adding micro-silhouette breakup along E/W facades.
    for (const [side, along] of [['E', -14.8], ['W', 15.0]]) {
      const g = new THREE.Group();
      if (side === 'E') { g.position.set(FRONT, 0, along); g.rotation.y = -Math.PI / 2; }
      else { g.position.set(-FRONT, 0, along); g.rotation.y = Math.PI / 2; }
      g.updateMatrix();
      group.add(g);
      const M = g.matrix;
      for (let f = 1; f < 4; f++) {
        const y = 4.1 + (f - 1) * 3.2 + 0.3;
        rustB.add(1.6, y, 0.62, 2.8, 0.07, 1.05, 0, 0, 0, M);
        rustB.add(1.6, y + 0.92, 1.12, 2.8, 0.05, 0.05, 0, 0, 0, M);
        if (f < 3) rustB.add(1.6, y + 1.6, 0.78, 3.6, 0.08, 0.45, 0, 0, (f % 2 ? 1 : -1) * 0.96, M);
      }
      plyB.add(-1.6, 1.9, -0.2, 2.2, 2.4, 0.08, 0, 0, 0, M);
    }
  }

  /* ------------------- fallback procedural overpass/buildings ------------- */

  if (!usingBakedShell) {
    // Same 3-arch viaduct silhouette as the Blender shell (X -42..42, Z -42.5..-33, deck 10.6m).
    const openings = [[-38.4, -15.3], [-11.9, 11.9], [15.3, 38.4]];
    const spring = 4.4;
    const rise = 4.2;
    const top = VIADUCT.deck;
    const shape = new THREE.Shape();
    shape.moveTo(-ROAD_HALF, 0);
    for (const [a, b] of openings) {
      shape.lineTo(a, 0);
      shape.lineTo(a, spring);
      shape.absellipse((a + b) / 2, spring, (b - a) / 2, rise, Math.PI, 0, true, 0);
      shape.lineTo(b, 0);
    }
    shape.lineTo(ROAD_HALF, 0);
    shape.lineTo(ROAD_HALF, top);
    shape.lineTo(-ROAD_HALF, top);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: VIADUCT.zFront - VIADUCT.zBack,
      bevelEnabled: false,
      curveSegments: 24,
    });
    scaleUV(geo, 0.55);
    const deck = add(new THREE.Mesh(geo, overpassMat));
    deck.position.set(0, 0, VIADUCT.zBack);
    addViaductColliders();
  }

  /* --------------------------- subtle horizon haze ----------------------- */

  {
    const glow = new THREE.Mesh(
      new THREE.CylinderGeometry(114, 114, 58, 48, 1, true),
      new THREE.MeshBasicMaterial({
        map: D.horizon,
        color: 0xd0d8e0,
        transparent: true,
        opacity: 0.055,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      }),
    );
    glow.position.y = 24;
    glow.renderOrder = -2;
    group.add(glow);
  }

  /* ----------------------- ruined city skyline ring ---------------------- */

  // Three silhouette layers (r = 76 / 87 / 98m, pushed out and raised to clear the 24m facades of the
  // 80m district) separated by dim fire-orange haze sheets, so the far towers dissolve into smoke
  // while the near ones stay black against the dusk sky.
  const cityGlows = [];
  {
    const srng = mulberry32(0x51c7117e);
    const sr = (a, b) => a + srng() * (b - a);
    for (const [R, count, minH, maxH] of [[76, 36, 30, 50], [87, 30, 40, 64], [98, 26, 50, 80]]) {
      for (let i = 0; i < count; i++) {
        const a = ((i + sr(-0.3, 0.3)) / count) * TAU;
        const r = R + sr(-2.2, 2.2);
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        const w = sr(9, 16);
        const d = sr(8, 13);
        const h = sr(minH, maxH);
        const ry = -a + sr(-0.35, 0.35);
        const lean = srng() > 0.84 ? sr(-0.07, 0.07) : 0;
        skylineB.add(x, h / 2 - 1.5, z, w, h, d, 0, ry, lean);
        // jagged shattered crown: broken floor slabs, stair cores and bare column stubs
        const c = Math.cos(ry);
        const s = Math.sin(ry);
        const stubs = 2 + Math.floor(srng() * 3);
        for (let k = 0; k < stubs; k++) {
          const lx = sr(-0.38, 0.38) * w;
          const thin = srng() > 0.55;
          const sh = thin ? sr(3, 9) : sr(1.5, 6);
          skylineB.add(
            x + c * lx, h - 1.6 + sh / 2, z - s * lx,
            thin ? sr(0.35, 0.8) : w * sr(0.18, 0.42), sh, thin ? sr(0.35, 0.8) : d * sr(0.4, 0.9),
            0, ry, lean + sr(-0.09, 0.09),
          );
        }
      }
    }

    // Broken tower crane silhouetted against the sunbreak: snapped jib hanging from its hinge.
    {
      const cx = -53;
      const cz = -61;
      const cr = Math.hypot(cx, cz);
      const tx = -cz / cr; // jib runs tangent to the ring so it reads in full profile
      const tz = cx / cr;
      const ry = Math.atan2(-tz, tx);
      const at = (l) => [cx + tx * l, cz + tz * l];
      const UP = 18; // lifted so the jib clears the viaduct parapet from anywhere in the arena
      skylineB.add(cx, 21 + UP / 2, cz, 1.5, 44 + UP, 1.5, 0, ry, 0); // mast
      skylineB.add(cx, 43.6 + UP, cz, 2.6, 2.4, 2.6, 0, ry, 0); // slew cab
      skylineB.add(cx, 48 + UP, cz, 0.8, 6, 0.8, 0, ry, 0); // apex
      let [px, pz] = at(8);
      skylineB.add(px, 45 + UP, pz, 16, 1.0, 1.0, 0, ry, 0); // surviving jib
      [px, pz] = at(18.25);
      skylineB.add(px, 39.98 + UP, pz, 11, 0.9, 0.9, 0, ry, -1.15); // snapped outer jib
      [px, pz] = at(-4);
      skylineB.add(px, 45 + UP, pz, 8, 1.0, 1.0, 0, ry, 0); // counter-jib
      [px, pz] = at(-7);
      skylineB.add(px, 43.9 + UP, pz, 2.4, 2.2, 1.8, 0, ry, 0); // counterweight
      [px, pz] = at(6);
      skylineB.add(px, 48.2 + UP, pz, 13.2, 0.2, 0.2, 0, ry, -0.437); // pendant tie
      [px, pz] = at(10);
      skylineB.add(px, 38 + UP, pz, 0.16, 14, 0.16, 0, ry, 0.03); // slack hoist line
    }

    // Fire-lit smoke sheets between the layers.
    for (const [r, op] of [[81.5, 0.5], [92.5, 0.75]]) {
      const haze = new THREE.Mesh(
        new THREE.CylinderGeometry(r, r, 44, 48, 1, true),
        new THREE.MeshBasicMaterial({
          map: D.horizon,
          color: 0xc86a34,
          transparent: true,
          opacity: op,
          blending: THREE.AdditiveBlending,
          side: THREE.BackSide,
          depthWrite: false,
          fog: false,
        }),
      );
      haze.position.y = 20;
      haze.rotation.y = r * 0.37;
      haze.renderOrder = -2;
      haze.raycast = () => {};
      group.add(haze);
    }
    // Distant district fires glowing through the gaps.
    for (const [a, r, size, op] of [
      [-2.3, 81.5, 52, 0.2], [-1.2, 92.5, 62, 0.17], [0.35, 81.5, 42, 0.13], [1.75, 92.5, 58, 0.15], [2.9, 81.5, 46, 0.14],
    ]) {
      const sp = glowSprite(0xff6a24, size, Math.cos(a) * r, 9, Math.sin(a) * r, group, op);
      sp.material.fog = false;
      sp.renderOrder = -1;
      cityGlows.push({ sp, base: op, ph: a * 3.1 });
    }
  }

  /* -------------------------------- sedans ------------------------------- */

  // Sculpted side profile (front = +X): curved bumpers, sloped hood rising to the cowl,
  // raked windshield, crowned roof, fastback rear glass and a sloped trunk lid.
  const sedanProfile = new THREE.Shape();
  sedanProfile.moveTo(-2.26, 0.5);
  sedanProfile.quadraticCurveTo(-2.27, 0.27, -2.1, 0.26);
  sedanProfile.lineTo(-1.86, 0.26);
  sedanProfile.absarc(-1.4, 0.3, 0.46, Math.PI, 0, true);
  sedanProfile.lineTo(0.94, 0.26);
  sedanProfile.absarc(1.4, 0.3, 0.46, Math.PI, 0, true);
  sedanProfile.lineTo(2.12, 0.26);
  sedanProfile.quadraticCurveTo(2.3, 0.27, 2.31, 0.48);
  sedanProfile.quadraticCurveTo(2.32, 0.68, 2.2, 0.74);
  sedanProfile.quadraticCurveTo(1.6, 0.86, 0.98, 0.9);
  sedanProfile.lineTo(0.3, 1.36);
  sedanProfile.quadraticCurveTo(-0.3, 1.44, -0.92, 1.37);
  sedanProfile.lineTo(-1.62, 0.97);
  sedanProfile.quadraticCurveTo(-1.95, 0.93, -2.2, 0.86);
  sedanProfile.quadraticCurveTo(-2.29, 0.8, -2.26, 0.5);
  const sedanBodyGeo = new THREE.ExtrudeGeometry(sedanProfile, {
    depth: 1.7,
    bevelEnabled: true,
    bevelThickness: 0.09,
    bevelSize: 0.06,
    bevelSegments: 4,
    curveSegments: 16,
  });
  sedanBodyGeo.translate(0, 0, -0.85);
  scaleUV(sedanBodyGeo, 0.5);

  /** Cabin tumblehome (greenhouse leans inward) + plan-view taper of nose and tail. */
  function sculptCar(geo) {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const t = Math.min(1, Math.max(0, (pos.getY(i) - 0.88) / 0.5));
      const e = Math.min(1, Math.max(0, (Math.abs(pos.getX(i)) - 1.7) / 0.65));
      const k = (1 - 0.16 * t * t * (3 - 2 * t)) * (1 - 0.1 * e * e * (3 - 2 * e));
      pos.setZ(i, pos.getZ(i) * k);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  }
  sculptCar(sedanBodyGeo);

  // Front + rear door glass (split by a body-coloured B-pillar), leaning with the cabin.
  const glassFront = new THREE.Shape();
  glassFront.moveTo(0.74, 1.0);
  glassFront.lineTo(0.36, 1.31);
  glassFront.lineTo(-0.2, 1.31);
  glassFront.lineTo(-0.2, 1.0);
  glassFront.closePath();
  const glassRear = new THREE.Shape();
  glassRear.moveTo(-0.3, 1.0);
  glassRear.lineTo(-0.3, 1.31);
  glassRear.lineTo(-0.96, 1.31);
  glassRear.lineTo(-1.46, 1.0);
  glassRear.closePath();
  const sideGlassGeoR = sculptCar(new THREE.ShapeGeometry([glassFront, glassRear]).translate(0, 0, 0.956));
  const sideGlassGeoL = sideGlassGeoR.clone().scale(1, 1, -1);
  {
    const idx = sideGlassGeoL.index;
    for (let i = 0; i < idx.count; i += 3) {
      const a = idx.getX(i);
      idx.setX(i, idx.getX(i + 2));
      idx.setX(i + 2, a);
    }
    sideGlassGeoL.computeVertexNormals();
  }

  function buildSedan(x, z, rot, { paint, police = false, burnt = false, tilt = 0 }) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.set(0, rot, tilt);
    g.updateMatrix();
    group.add(g);
    const M = g.matrix;

    add(new THREE.Mesh(sedanBodyGeo, paint), { parent: g });

    if (!burnt) {
      const ws = add(new THREE.Mesh(unitBox, police ? crackedGlassMat : carGlassMat), { parent: g, cast: false });
      // raked windshield + fastback rear glass, inset so the A/C pillars frame them
      ws.scale.set(0.74, 0.14, 1.46);
      ws.position.set(0.657, 1.155, 0);
      ws.rotation.z = Math.atan2(0.46, -0.68);
      const rw = add(new THREE.Mesh(unitBox, carGlassMat), { parent: g, cast: false });
      rw.scale.set(0.7, 0.14, 1.46);
      rw.position.set(-1.285, 1.196, 0);
      rw.rotation.z = Math.atan2(0.4, 0.7);
      add(new THREE.Mesh(sideGlassGeoR, carGlassMat), { parent: g, cast: false, shoot: false });
      add(new THREE.Mesh(sideGlassGeoL, carGlassMat), { parent: g, cast: false, shoot: false });
      // side mirrors on short stalks at the A-pillar base
      for (const sz of [-1, 1]) {
        darkB.add(0.74, 1.0, sz * 0.94, 0.05, 0.04, 0.12, 0, 0, 0, M);
        darkB.add(0.72, 1.03, sz * 1.02, 0.1, 0.1, 0.17, 0, sz * 0.2, 0, M);
      }
    }

    for (const wx of [-1.4, 1.4]) {
      for (const wz of [-0.82, 0.82]) {
        addCarWheel(M, wx, wz, wx > 0 && police ? 0.4 : 0, burnt ? 0.82 : 1);
      }
    }
    // bumpers
    metalB.add(2.33, 0.36, 0, 0.18, 0.16, 1.74, 0, 0, 0, M);
    metalB.add(-2.3, 0.4, 0, 0.16, 0.18, 1.74, 0, 0, 0, M);
    // front grille: dark recess + horizontal slats, lower air dam
    darkB.add(2.365, 0.55, 0, 0.04, 0.19, 0.84, 0, 0, 0, M);
    for (let k = 0; k < 4; k++) metalB.add(2.385, 0.485 + k * 0.043, 0, 0.03, 0.016, 0.8, 0, 0, 0, M);
    darkB.add(2.3, 0.25, 0, 0.16, 0.07, 1.5, 0, 0, 0, M);
    // rocker sills + door handles
    for (const sz of [-1, 1]) {
      darkB.add(0, 0.27, sz * 0.925, 1.84, 0.07, 0.05, 0, 0, 0, M);
      metalB.add(0.1, 0.9, sz * 0.945, 0.16, 0.025, 0.02, 0, 0, 0, M);
      metalB.add(-0.82, 0.9, sz * 0.945, 0.16, 0.025, 0.02, 0, 0, 0, M);
    }

    const out = { group: g, headMat: null, bar: null };
    // lamps
    const headMat = police
      ? new THREE.MeshStandardMaterial({
          map: D.glow,
          color: 0xfff2d8,
          emissive: 0xffe9c4,
          emissiveIntensity: 3,
          roughness: 0.2,
        })
      : deadLampMat;
    out.headMat = police ? headMat : null;
    for (const sz of [-1, 1]) {
      const hl = add(new THREE.Mesh(unitBox, headMat), { parent: g, cast: false, shoot: false });
      hl.scale.set(0.08, 0.15, 0.4);
      hl.position.set(2.34, 0.63, sz * 0.6);
      const tl = add(new THREE.Mesh(unitBox, tailLampMat), { parent: g, cast: false, shoot: false });
      tl.scale.set(0.08, 0.13, 0.42);
      tl.position.set(-2.3, 0.72, sz * 0.58);
    }

    if (police) {
      // Weathered mud-splattered charcoal/white door livery: 'METRO POLICE // 207'.
      for (const sz of [-1, 1]) {
        const door = add(new THREE.Mesh(unitBox, policeDoorMat), { parent: g, cast: false, shoot: false });
        door.scale.set(1.8, 0.5, 0.012);
        door.position.set(0, 0.6, sz * 0.944);
      }
      // Soft grounded contact shadow on the road (kept out of the tilted body group so it stays flat).
      const contact = new THREE.Mesh(new THREE.PlaneGeometry(5.9, 3.1).rotateX(-Math.PI / 2), contactShadowMat);
      contact.position.set(x, 0.006, z);
      contact.rotation.y = rot;
      contact.renderOrder = 2;
      contact.raycast = () => {};
      group.add(contact);
      // ajar driver door
      const ajar = add(new THREE.Mesh(unitBox, policePaintMat), { parent: g });
      ajar.scale.set(1.05, 0.72, 0.06);
      ajar.position.set(0.62, 0.68, 1.32);
      ajar.rotation.y = -0.95;
      // push bar
      metalB.add(2.5, 0.6, 0, 0.07, 0.5, 1.2, 0, 0, 0, M);

      // light bar
      const base = add(new THREE.Mesh(unitBox, polymerMat), { parent: g, shoot: false });
      base.scale.set(0.32, 0.07, 1.3);
      base.position.set(-0.3, 1.5, 0);
      const mkLens = (hex, zc) => {
        const mat = new THREE.MeshStandardMaterial({
          map: D.glow,
          color: hex,
          emissive: hex,
          emissiveIntensity: 1,
          roughness: 0.25,
        });
        const lens = add(new THREE.Mesh(unitBox, mat), { parent: g, cast: false, shoot: false });
        lens.scale.set(0.28, 0.13, 0.54);
        lens.position.set(-0.3, 1.6, zc);
        return mat;
      };
      const redMat = mkLens(0xff1408, -0.34);
      const blueMat = mkLens(0x0a3cff, 0.34);
      const redLight = new THREE.PointLight(0xff2010, 40, 24, 2);
      redLight.position.set(-0.3, 1.89, -0.4);
      const blueLight = new THREE.PointLight(0x1a48ff, 40, 24, 2);
      blueLight.position.set(-0.3, 1.89, 0.4);
      g.add(redLight, blueLight);
      const redGlow = glowSprite(0xff2412, 1.6, -0.3, 1.66, -0.34, g);
      const blueGlow = glowSprite(0x2452ff, 1.6, -0.3, 1.66, 0.34, g);
      const hlGlowL = glowSprite(0xffe6b8, 0.9, 2.44, 0.63, 0.6, g, 0.8);
      const hlGlowR = glowSprite(0xffe6b8, 0.9, 2.44, 0.63, -0.6, g, 0.8);
      out.bar = { redMat, blueMat, redLight, blueLight, redGlow, blueGlow, hlGlowL, hlGlowR, axis: 'x', centre: -0.3 };
    }

    addObb(x, z, 4.7, 1.95, rot, 1.45, 'car');
    return out;
  }

  /* --------------- sculpted Blender hero props (Cycles-matched) ----------- */

  // [x, z, rotation.y] — identical to HERO_PLACEMENTS in tools/bake_sector07_expanded.py, so every
  // prop sits squarely on its raytraced contact shadow in sector07_ground_ao.jpg.
  const HERO = {
    cruiser: [-8.5, -9.5, 0.38],
    mrap: [11.5, -14.0, -0.42],
    burntA: [-14.0, 12.5, 1.18],
    burntB: [15.5, 16.0, -0.85],
    armory: [14.5, 2.5, -1.57],
    gantry: [0, -2.5, 0],
  };

  /**
   * Mounts a hero GLB with its authored origin exactly on (x, 0, z). The props are built resting on
   * Y=0 with +Z = front, and the bake placed that origin (not the bounding-box centre) on these
   * coordinates, so the bbox re-centring cloneProp applies is undone here.
   */
  function mountHero(key, x, z, rotY) {
    if (!assets || typeof assets.cloneProp !== 'function') return null;
    let holder = null;
    try {
      holder = assets.cloneProp(key, { scale: 1 });
    } catch (err) {
      holder = null;
    }
    if (!holder) return null;
    for (const child of holder.children) child.position.set(0, 0, 0);
    holder.name = `hero:${key}`;
    holder.position.set(x, 0, z);
    holder.rotation.y = rotY;
    holder.updateMatrix();
    group.add(holder);
    holder.traverse((o) => {
      if (!o.isMesh) return;
      o.receiveShadow = true;
      shootableMeshes.push(o);
    });
    return holder;
  }

  /** Hero-local (lx, lz) -> world XZ for a prop at (x, z) with rotation.y = rot. */
  const heroPoint = (x, z, rot, lx, lz) => [
    x + lx * Math.cos(rot) + lz * Math.sin(rot),
    z - lx * Math.sin(rot) + lz * Math.cos(rot),
  ];
  /** Footprint collider for a hero vehicle whose length runs along its local +Z. */
  const heroCarCollider = (x, z, rot, len, wid, maxY, tag) => addObb(x, z, len, wid, rot + Math.PI / 2, maxY, tag);
  /** buildSedan() models face +X, hero props face +Z. */
  const sedanRot = (rot) => rot - Math.PI / 2;

  /** Soft blob shadow for large props that were not Cycles occluders (keeps them grounded). */
  function contactBlob(x, z, len, wid, rot) {
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(len, wid).rotateX(-Math.PI / 2), contactShadowMat);
    blob.position.set(x, 0.006, z);
    blob.rotation.y = rot;
    blob.renderOrder = 2;
    blob.raycast = () => {};
    group.add(blob);
  }

  // --- Police cruiser: strobing roof bar -----------------------------------------------
  let cruiser;
  let heroVehicles = false;
  {
    const [x, z, rot] = HERO.cruiser;
    const holder = mountHero('heroPoliceCruiser', x, z, rot);
    if (holder) {
      heroVehicles = true;
      heroCarCollider(x, z, rot, 4.85, 1.95, 1.52, 'car');

      // Private copies of the GLB's emissive lightbar domes + headlamps so they can strobe / flicker.
      const own = {};
      const claim = (m) => {
        const name = m?.name || '';
        const slot = /^Hero_Glow_red/.test(name) ? 'red'
          : /^Hero_Glow_blue/.test(name) ? 'blue'
          : /^Hero_Glow_lamp/.test(name) ? 'lamp'
          : null;
        if (!slot) return m;
        if (!own[slot]) own[slot] = m.clone();
        return own[slot];
      };
      holder.traverse((o) => {
        if (!o.isMesh) return;
        o.material = Array.isArray(o.material) ? o.material.map(claim) : claim(o.material);
      });
      const spare = (hex) =>
        new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 1, roughness: 0.25 });
      const redMat = own.red || spare(0xff1408);
      const blueMat = own.blue || spare(0x0a3cff);
      const headMat = own.lamp || spare(0xffe9c4);

      // Lightbar domes sit at local (+-0.31, 1.47, -0.45): red on +X, blue on -X.
      const BAR_Z = -0.45;
      const redLight = new THREE.PointLight(0xff2010, 40, 26, 2);
      redLight.position.set(0.36, 1.86, BAR_Z);
      const blueLight = new THREE.PointLight(0x1a48ff, 40, 26, 2);
      blueLight.position.set(-0.36, 1.86, BAR_Z);
      holder.add(redLight, blueLight);
      const redGlow = glowSprite(0xff2412, 1.6, 0.31, 1.58, BAR_Z, holder);
      const blueGlow = glowSprite(0x2452ff, 1.6, -0.31, 1.58, BAR_Z, holder);
      const hlGlowL = glowSprite(0xffe6b8, 0.9, 0.7, 0.5, 2.38, holder, 0.8);
      const hlGlowR = glowSprite(0xffe6b8, 0.9, -0.7, 0.5, 2.38, holder, 0.8);
      cruiser = {
        group: holder,
        headMat,
        bar: { redMat, blueMat, redLight, blueLight, redGlow, blueGlow, hlGlowL, hlGlowR, axis: 'z', centre: BAR_Z },
      };
    } else {
      // Fallback only: the old procedural cruiser, parked on the same baked contact shadow.
      cruiser = buildSedan(x, z, sedanRot(rot), { paint: policePaintMat, police: true, tilt: 0.032 });
    }
  }

  // --- MRAP convoy truck ------------------------------------------------------------------
  {
    const [x, z, rot] = HERO.mrap;
    if (mountHero('heroMrapConvoy', x, z, rot)) heroCarCollider(x, z, rot, 5.6, 2.45, 2.6, 'mrap');
    else if (!heroVehicles) buildSedan(x, z, sedanRot(rot), { paint: carPaint(0x3b4038) });
  }

  // --- Two burnt-out sedans (engine bays still smouldering; fires are lit further down) ----
  const wreckFires = [];
  [HERO.burntA, HERO.burntB].forEach(([x, z, rot], i) => {
    let fy = 0.92;
    if (mountHero('heroBurntSedan', x, z, rot)) {
      heroCarCollider(x, z, rot, 4.6, 1.86, 1.42, 'car');
    } else if (!heroVehicles) {
      const w = buildSedan(x, z, sedanRot(rot), { paint: burntMat, burnt: true });
      const coals = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.3), coalMat);
      coals.rotation.x = -Math.PI / 2;
      coals.position.set(1.35, 0.92, 0);
      w.group.add(coals);
      fy = 0.95;
    } else {
      return;
    }
    const [fx, fz] = heroPoint(x, z, rot, 0, 1.35); // over the buckled hood
    wreckFires.push({ x: fx, y: fy, z: fz, lit: i === 0 });
  });

  // --- Quarantine Armory buy station: emerald tactical landmark --------------------------
  const armoryPos = new THREE.Vector3(HERO.armory[0], 0, HERO.armory[1]);
  const armory = { light: null, glow: null, base: 10 };
  {
    const [x, z, rot] = HERO.armory;
    if (!mountHero('heroArmoryStation', x, z, rot)) {
      // Fallback: plain olive requisition locker so the [E] prompt still has a physical anchor.
      const locker = add(new THREE.Mesh(uvBox(2.2, 1.9, 1.1, 1.2), oliveMat));
      locker.position.set(x, 0.95, z);
      locker.rotation.y = rot;
    }
    addObb(x, z, 2.2, 1.1, rot, 2.1, 'armory'); // cabinet is 2.2 wide (local X) x 1.1 deep
    armory.light = new THREE.PointLight(0x28ff78, armory.base, 12, 2);
    armory.light.position.set(13.6, 2.1, 2.5);
    group.add(armory.light);
    armory.glow = glowSprite(0x38ff86, 2.3, 13.95, 2.04, 2.5, group, 0.42);
  }

  // --- Traffic gantry spanning the north-south boulevard -----------------------------------
  {
    const [x, z, rot] = HERO.gantry;
    if (mountHero('heroTrafficGantry', x, z, rot)) {
      for (const s of [-1, 1]) addCollider(s * 7.3 - 0.5, s * 7.3 + 0.5, z - 0.5, z + 0.5, 6.4, 'gantry');
    }
  }

  /* ---------------------- tarped car + cement sacks ---------------------- */

  // Scanned tarped car abandoned mid-resupply on the east avenue, flanked by slumped stacks of
  // scanned cement sacks.
  {
    const x = 24.5;
    const z = -6.0;
    const rot = 0.35;
    const car = placeProp('coveredCar', { height: 1.5 }, x, 0, z, rot, { alignLong: true });
    if (car) {
      addObb(x, z, car.length - 0.2, car.width - 0.2, rot, 1.5, 'car');
      contactBlob(x, z, car.length + 1.1, car.width + 1.1, rot);
    }
    cementStack(25.65, -4.45, 0.5, 4);
    cementStack(23.5, -7.7, -0.2, 3);
    cementStack(22.65, -7.1, 1.1, 1);
  }

  /* -------------------------- shipping container ------------------------- */

  {
    const x = 24.0;
    const z = 27.5;
    const rot = 0.08;
    contactBlob(x, z, 12.6, 4.4, rot);
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    g.updateMatrix();
    group.add(g);
    const M = g.matrix;
    const box = add(new THREE.Mesh(uvBox(10.5, 2.6, 2.44, 2.4), containerMat), { parent: g });
    box.position.y = 1.3;
    const ribMat = createBatch(unitBox, containerMat, { cast: false });
    for (let i = 0; i < 34; i++) {
      const rx = -4.95 + i * 0.3;
      ribMat.add(rx, 1.3, 1.24, 0.1, 2.4, 0.07, 0, 0, 0, M);
      ribMat.add(rx, 1.3, -1.24, 0.1, 2.4, 0.07, 0, 0, 0, M);
    }
    for (const dz of [-0.75, -0.25, 0.25, 0.75]) metalB.add(5.28, 1.3, dz, 0.05, 2.4, 0.05, 0, 0, 0, M);
    metalB.add(5.27, 1.3, 0, 0.04, 2.5, 0.06, 0, 0, 0, M);
    rustB.add(0, 2.63, 0, 10.6, 0.08, 2.5, 0, 0, 0, M);
    signB.add(-2.2, 1.5, -1.3, 1.9, 1.2, 0.05, 0, 0, 0, M);
    addObb(x, z, 10.6, 2.56, rot, 2.65, 'container');
  }

  /* ---------------------------- jersey barriers -------------------------- */

  [
    // south avenue chicane
    [-5.2, 29.5, 0.06], [-1.9, 29.7, -0.08], [1.5, 29.3, 0.12],
    // north viaduct approach
    [-4.6, -27.2, 0.28], [3.9, -28.0, -0.22],
    // cruiser roadblock + central intersection cover
    // (the old [0.6, 12.4] barrier moved south-west so the Power Core at (0, 14) stands clear in the
    // sightline from the south courtyard)
    [-3.8, -12.4, 2.15], [6.5, -8.8, 0.48], [-10.5, 7.8, -0.55], [-9.5, 18.5, 0.25],
    // armory approach
    [18.2, 6.6, 1.52], [18.5, 9.8, 1.44],
    // outer boulevard cover in every quadrant
    [-28.5, 11.0, 0.85], [27.0, -12.5, 1.2], [-21.0, -22.0, -0.4],
    [22.5, 20.5, 0.7], [-24.0, 22.0, 2.4], [7.0, 21.5, 1.1],
  ].forEach(([bx, bz, rot], idx) => {
    // Alternate between both Poly Haven scanned concrete road barrier variants for authentic variety.
    const modelKey = idx % 3 === 1 && assets?.models?.barrier02 ? 'barrier02' : 'barrier';
    const g = new THREE.Group();
    g.position.set(bx, 0, bz);
    g.rotation.y = rot;
    let real = 0;
    for (const sx of [-0.75, 0.75]) {
      const p = placeProp(modelKey, { height: 0.94 }, sx, 0, 0, sx < 0 ? Math.PI : 0, { parent: g, alignLong: true });
      if (!p) break;
      p.holder.scale.x = Math.min(1.15, Math.max(0.7, 1.5 / p.length));
      real++;
    }
    if (real === 2) group.add(g);
    else jerseyB.add(bx, 0, bz, 1, 1, 1, 0, rot, 0);
    addObb(bx, bz, 3, 0.62, rot, 0.85, 'barrier');
  });

  // Evacuation Power Core (0, 0, 14): soft contact shadow grounding it into the wet asphalt.
  contactBlob(0, 14.0, 4.4, 4.4, 0);

  /* -------------------------- sandbag checkpoint ------------------------- */

  function sandbagWall(x0, z0, x1, z1, rows) {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    const rot = Math.atan2(-dz, dx);
    const ux = dx / len;
    const uz = dz / len;
    const step = 0.6;
    for (let r = 0; r < rows; r++) {
      const off = r % 2 ? step / 2 : 0;
      for (let t = off + 0.3; t < len - 0.2; t += step) {
        sandbagB.add(
          x0 + ux * t + rr(-0.03, 0.03),
          0.12 + r * 0.2,
          z0 + uz * t + rr(-0.03, 0.03),
          0.68, 0.27, 0.42,
          0, rot + rr(-0.12, 0.12), rr(-0.05, 0.05),
        );
      }
    }
    addObb((x0 + x1) / 2, (z0 + z1) / 2, len, 0.5, rot, rows * 0.2 + 0.1, 'sandbags');
  }
  // West avenue checkpoint: two sandbag walls with a 5m gate gap, wings running back toward the alley.
  const CP_X = -24;
  sandbagWall(CP_X, -7.5, CP_X, -2.5, 5);
  sandbagWall(CP_X, 2.5, CP_X, 7.5, 5);
  sandbagWall(CP_X - 0.2, -7.5, CP_X - 4.5, -7.5, 4);
  sandbagWall(CP_X - 0.2, 7.5, CP_X - 4.5, 7.5, 4);
  {
    // raised boom gate
    metalB.add(CP_X, 0.7, -2.2, 0.22, 1.4, 0.22);
    const arm = add(new THREE.Mesh(uvBox(0.1, 0.1, 3.8, 1), hazardMat), { shoot: false });
    arm.position.set(CP_X, 2.25, -0.6);
    arm.rotation.x = 0.52;
    addCollider(CP_X - 0.15, CP_X + 0.15, -2.35, -2.05, 1.4, 'post');
    // ammo crates behind the bags
    const realCrate = placeProp('militaryCrate', { height: 0.68 }, -26.6, 0, -5.6, 0.05, { alignLong: true });
    if (realCrate) {
      propCollider(realCrate, 'crate');
      const top = placeProp('militaryCrate', { height: 0.68 }, -26.65, 0.68, -5.58, -0.1, { alignLong: true });
      if (top) colliders[colliders.length - 1].maxY = 1.36;
      const single = placeProp('militaryCrate', { height: 0.68 }, -26.4, 0, 5.8, -0.04, { alignLong: true });
      if (single) propCollider(single, 'crate');
    } else {
      const crate = add(new THREE.Mesh(uvBox(1.1, 0.6, 0.7, 1), oliveMat));
      crate.position.set(-26.6, 0.3, -5.6);
      crate.rotation.y = 0.3;
      addCollider(-27.2, -26.0, -6.0, -5.2, 1.2, 'crate');
    }
  }

  /* --------------------------- floodlight tower -------------------------- */

  const flood = {};
  {
    // Beside the west checkpoint, raking across the boulevard onto the cruiser roadblock.
    const fx = -27.5;
    const fz = -10.5;
    // Scanned old military compressor as the towable generator base (procedural trailer fallback).
    const comp = placeProp('militaryCompressor', { maxDim: 2.6 }, fx, 0, fz, 0.06, { alignLong: true });
    if (comp) {
      propCollider(comp, 'floodlight');
    } else {
      const base = add(new THREE.Mesh(uvBox(2.0, 0.68, 1.3, 1.2), oliveMat));
      base.position.set(fx, 0.6, fz);
      wheelB.add(fx - 0.35, 0.3, fz + 0.72, 0.85, 0.85, 0.78);
      wheelB.add(fx - 0.35, 0.3, fz - 0.72, 0.85, 0.85, 0.78);
      metalB.add(fx + 1.2, 0.45, fz, 0.8, 0.08, 0.08);
      addCollider(fx - 1.05, fx + 1.05, fz - 0.75, fz + 0.75, 1.2, 'floodlight');
    }
    const mast = add(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 6.8, 10), gunmetalMat), { shoot: false });
    mast.position.set(fx, 4.3, fz);
    const target = new THREE.Vector3(-11.0, 0, -7.5);
    const rig = placeProp(
      'floodLights',
      { height: 1.55, castShadow: false },
      fx, 7.65, fz,
      Math.atan2(target.x - fx, target.z - fz),
      { shoot: false },
    );
    if (rig) metalB.add(fx, 7.66, fz, 0.44, 0.06, 0.44);
    const headY = rig ? 8.85 : 7.8;
    const head = new THREE.Group();
    head.position.set(fx, headY, fz);
    head.lookAt(target);
    group.add(head);
    flood.mat = new THREE.MeshStandardMaterial({
      map: D.glow,
      color: 0xdfe8f5,
      emissive: 0xdce8ff,
      emissiveIntensity: 4.2,
      roughness: 0.3,
    });
    const spot = new THREE.SpotLight(0xcfe0fa, 250, 54, 0.58, 0.75, 2);
    spot.position.set(fx, headY, fz).addScaledVector(target.clone().sub(spot.position).normalize(), 0.3);
    spot.target.position.copy(target);
    spot.castShadow = false;
    group.add(spot, spot.target);
    flood.light = spot;
    flood.base = 250;
    flood.glow = glowSprite(0xc8dcf8, 2.4, fx + 0.22, headY - 0.05, fz + 0.14, group, 0.36);
    const floodConeGeo = new THREE.ConeGeometry(4.2, 10, 28, 1, true);
    floodConeGeo.translate(0, -5, 0);
    floodConeGeo.rotateX(-Math.PI / 2);
    const floodCone = new THREE.Mesh(floodConeGeo, softConeMaterial(0xcfe0fa, 0.024).mat);
    floodCone.raycast = () => {};
    head.add(floodCone);
  }

  /* ----------------------------- streetlights ---------------------------- */

  const streetlights = [];
  {
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.13, 6.4, 10);
    // Six sodium lamps lining the north-south boulevard — same XZ as the Sodium_0..5 point lights in
    // the Cycles bake (x = +-11, z = -24 / 0 / 24), so their real-time pools land on the baked ones.
    const LAMP_H = 7.6;
    const LAMP_BASE = 105;
    [[-11, -24], [11, -24], [-11, 0], [11, 0], [-11, 24], [11, 24]].forEach(([px, pz], i) => {
      const dx = -Math.sign(px); // arm reaches in over the carriageway
      const dz = 0;
      const armRot = Math.atan2(-dz, dx);
      const lensMat = new THREE.MeshStandardMaterial({
        map: D.glow,
        color: 0xffb050,
        emissive: 0xff9a3a,
        emissiveIntensity: 4.2,
        roughness: 0.3,
      });
      const realLamp = placeProp('streetLamp', { height: LAMP_H }, px, 0, pz, armRot);
      let lx = px;
      let lz = pz;
      let ly = LAMP_H * 0.944;
      if (!realLamp) {
        const pole = add(new THREE.Mesh(poleGeo, gunmetalMat));
        pole.position.set(px, 3.2, pz);
        ly = 6.2;
      }

      // Wider cone + longer throw than the old 4-lamp intersection: lamps are now 22-24m apart.
      const light = new THREE.SpotLight(0xf6a656, LAMP_BASE, 34, 1.08, 0.85, 2);
      light.position.set(lx, ly, lz);
      const reach = realLamp ? 3.2 : 1.6;
      light.target.position.set(lx + dx * reach, 0, lz + dz * reach);
      group.add(light, light.target);

      const glow = glowSprite(0xffb468, realLamp ? 1.35 : 0.9, lx, ly + 0.04, lz, group, 0.52);
      streetlights.push({ light, lensMat, glow, base: LAMP_BASE, flicker: i === 4, x: lx, y: ly, z: lz, phase: -1 });
      addCollider(px - 0.22, px + 0.22, pz - 0.22, pz + 0.22, 6.5, 'pole');
    });
  }

  /* --------------------------------- fires ------------------------------- */

  const fires = [];
  function addFire(x, y, z, base, scale, smokeH, lit = true) {
    let light = null;
    if (lit) {
      light = new THREE.PointLight(0xff7228, base, 18, 2);
      light.position.set(x, y + 0.6, z);
      group.add(light);
    }
    const f = { x, y, z, base, scale, smokeH, light, flick: 0.8, seed: fires.length * 2.37 + 0.7 };
    fires.push(f);
    return f;
  }
  // Gritty dark rusted steel drum scan ('barrel03'), older red drum scan as fallback.
  const placeDrum = (x, z, rot) =>
    placeProp('barrel03', { height: 0.96 }, x, 0, z, rot) || placeProp('barrel', { height: 0.96 }, x, 0, z, rot);
  function addBarrel(x, z, lit = true) {
    const real = placeDrum(x, z, x * 1.7 + z);
    const bed = real ? 0.972 : 0.78;
    if (!real) {
      const barrel = add(new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.29, 0.92, 18, 1, true), rustDSMat));
      barrel.position.set(x, 0.46, z);
    }
    const coals = new THREE.Mesh(new THREE.CircleGeometry(real ? 0.24 : 0.285, 18), coalMat);
    coals.rotation.x = -Math.PI / 2;
    coals.position.set(x, bed, z);
    group.add(coals);
    for (let i = 0; i < 6; i++) {
      const s = rr(0.08, 0.16);
      const a = rr(0, TAU);
      const r = rr(0, 0.16) * (real ? 0.8 : 1);
      charB.add(x + Math.cos(a) * r, bed + 0.01 + rr(0, 0.05), z + Math.sin(a) * r, s * 1.5, s * 0.7, s, rr(0, 3), rr(0, 6), rr(0, 3));
    }
    addCollider(x - 0.32, x + 0.32, z - 0.32, z + 0.32, 0.92, 'barrel');
    addFire(x, bed + 0.07, z, 42, 1, 5.5, lit);
  }
  addBarrel(4.2, 4.6); // survivors' fire in the middle of the intersection
  addBarrel(-26.8, 3.6, false); // checkpoint
  addBarrel(-6.5, 24.0, false); // south avenue
  // Burnt sedans: the first carries a real light, the second just smoulders (keeps the light budget flat).
  for (const w of wreckFires) addFire(w.x, w.y, w.z, 62, 1.6, 8, w.lit);

  const emberTypes = { EMBER: 0, SPARK: 2 };
  const particles = [];
  for (const f of fires) {
    for (let i = 0; i < 16; i++) {
      const pt = { type: emberTypes.EMBER, fire: f, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 0.05 };
      particles.push(pt);
    }
  }
  const SPARKS = 12;
  const sparkStart = particles.length;
  for (let i = 0; i < SPARKS; i++) particles.push({ type: emberTypes.SPARK, x: 0, y: -10, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1 });

  function respawnEmber(pt, prewarm) {
    const f = pt.fire;
    pt.x = f.x + (Math.random() - 0.5) * 0.4 * f.scale;
    pt.z = f.z + (Math.random() - 0.5) * 0.4 * f.scale;
    pt.y = f.y + Math.random() * 0.3;
    pt.vx = (Math.random() - 0.5) * 0.7 + WIND_X * 0.12;
    pt.vz = (Math.random() - 0.5) * 0.7 + WIND_Z * 0.12;
    pt.vy = 1.1 + Math.random() * 1.8;
    pt.max = 1.4 + Math.random() * 2.2;
    pt.life = prewarm ? Math.random() * pt.max : pt.max;
    pt.size = (0.011 + Math.random() * 0.015) * (0.8 + f.scale * 0.2);
  }
  for (const pt of particles) if (pt.type === emberTypes.EMBER) respawnEmber(pt, true);

  const emberMesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    particles.length,
  );
  emberMesh.frustumCulled = false;
  _m.makeScale(0, 0, 0);
  for (let i = 0; i < particles.length; i++) {
    emberMesh.setMatrixAt(i, _m);
    emberMesh.setColorAt(i, _c.setRGB(0, 0, 0));
  }
  emberMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(emberMesh);

  const smokes = [];
  for (const f of fires) {
    const n = f.scale > 1.2 ? 7 : 5;
    for (let i = 0; i < n; i++) {
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: textures.smokePuff,
          color: 0x262524,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          rotation: rr(0, TAU),
        }),
      );
      group.add(sp);
      const max = rr(4.5, 6.5);
      smokes.push({ sp, fire: f, max, age: (i / n) * max, ox: rr(-0.15, 0.15), oz: rr(-0.15, 0.15), spin: rr(-0.25, 0.25) });
    }
  }

  /* -------------- photogrammetry urban kit & seam-breaking debris -------- */

  // Fine scattered gravel/concrete shards across road & gutters
  for (let i = 0; i < 170; i++) {
    const s = rr(0.06, 0.22);
    rubbleB.add(rr(-34.5, 34.5), s * 0.25, rr(-34.5, 34.5), s * rr(0.8, 1.6), s * rr(0.4, 0.9), s * rr(0.8, 1.5), rr(0, 3), rr(0, 6), rr(0, 3));
  }

  // Spent road flares at the exact spots of the RoadFlare_0..4 point lights in the Cycles bake:
  // their crimson bounce is already in the ground lightmap, so these cost a sprite each and no light.
  const roadFlares = [];
  {
    const flareB = createBatch(new THREE.CylinderGeometry(0.018, 0.018, 0.3, 8).rotateZ(Math.PI / 2), flareMat, { receive: false });
    for (const [fx, fz] of [[-3.0, 6.0], [5.5, -6.5], [-19.0, -2.0], [21.0, 10.0], [2.0, 27.0]]) {
      flareB.add(fx, 0.022, fz, 1, 1, 1, 0, rr(0, TAU), 0);
      const sp = glowSprite(0xff2a2c, 1.1, fx, 0.16, fz, group, 0.7);
      roadFlares.push({ sp, ph: fx * 1.3 + fz * 0.7 });
    }
  }

  if (assets) {
    // 1. REAL scanned rock/rubble mounds at the viaduct pier feet & along the curb seams.
    for (const [rx, rz, rot, h] of [
      [-11.0, -32.0, 0.4, 1.05],
      [11.1, -32.1, 2.3, 1.15],
      [-16.4, -32.0, 4.1, 0.9],
      [-34.4, -21.0, 1.2, 1.1],
      [34.3, -18.5, 3.8, 1.0],
      [34.2, 24.0, 5.2, 1.05],
    ]) {
      const m = placeProp('rubbleRocks', { height: h, castShadow: false }, rx, -0.05, rz, rot);
      if (m) addCollider(rx - 0.95, rx + 0.95, rz - 0.95, rz + 0.95, h * 0.8, 'rubble');
    }

    // 2. REAL scanned modular chainlink quarantine fences: checkpoint flanks, east avenue, south mouth.
    for (const [fx, fz, rot] of [
      [CP_X, -11.5, Math.PI / 2],
      [CP_X, 11.5, Math.PI / 2],
      [31.0, -11.0, Math.PI / 2],
      [28.0, 14.5, Math.PI / 2],
      [-12.0, 31.5, 0],
    ]) {
      const f = placeProp('chainlinkFence', { height: 2.35 }, fx, 0, fz, rot, { alignLong: true });
      if (f) propCollider(f, 'fence', 0.08);
    }

    // 3. REAL scanned fallen dead tree logs resting against the east / west curbs.
    for (const [tx, tz, rot, len] of [
      [34.3, -27.0, 1.48, 2.9],
      [-34.2, -17.5, 1.68, 2.7],
    ]) {
      if (placeProp('deadTree', { maxDim: len }, tx, 0.0, tz, rot, { alignLong: true })) {
        addCollider(tx - 0.5, tx + 0.5, tz - 1.3, tz + 1.3, 0.7, 'log');
      }
    }

    // 4. REAL scanned rusted trash cans (up on the sidewalks), wet cardboard boxes & jerrycans.
    for (const [bx, bz, rot] of [
      [36.6, -29.0, 0.4], [-36.5, -8.0, 1.8], [36.5, 9.0, 0.9], [-9.0, 36.5, 2.6],
    ]) {
      if (placeProp('trashCan', { height: 0.95 }, bx, SIDEWALK_Y, bz, rot)) {
        addCollider(bx - 0.32, bx + 0.32, bz - 0.32, bz + 0.32, 1.2, 'bin');
      }
    }
    for (const [cx, cz, rot, sc] of [
      [33.8, -28.2, 0.3, 0.55], [-25.6, -6.4, 0.5, 0.52], [4.5, -26.5, 0.2, 0.46], [19.5, 25.4, 1.1, 0.5],
    ]) {
      placeProp('cardboardBox', { height: sc, castShadow: false }, cx, 0, cz, rot, { shoot: false });
    }
    for (const [jx, jz, rot] of [
      [5.1, 5.0, 0.7], [-9.6, -6.6, 3.0], [-26.2, -11.6, 1.4],
    ]) {
      placeProp('jerrycan', { height: 0.48, castShadow: false }, jx, 0, jz, rot, { shoot: false });
    }

    // 5. Abandoned tarped cars pulled up along the east and south-west curbs.
    for (const [cx, cz, rot] of [[30.5, -22.0, Math.PI / 2 + 0.05], [-22.5, 30.0, 0.05]]) {
      const car = placeProp('coveredCar', { height: 1.5 }, cx, 0, cz, rot, { alignLong: true });
      if (car) {
        propCollider(car, 'car', 0.1);
        contactBlob(cx, cz, car.length + 1.1, car.width + 1.1, rot);
      }
    }

    // 6. Fire hydrants on the sidewalks beside the avenue mouths.
    for (const [hx, hz, rot] of [[36.4, -9.5, 0.4], [-36.4, 9.5, 2.1], [9.5, 36.4, -1.2]]) {
      if (placeProp('fireHydrant', { height: 0.82 }, hx, SIDEWALK_Y, hz, rot)) {
        addCollider(hx - 0.22, hx + 0.22, hz - 0.22, hz + 0.22, 1.05, 'hydrant');
      }
    }

    // 7. Loose oil drums (cold, no fire).
    for (const [bx, bz] of [[-27.6, 4.9], [17.5, 23.5], [-7.4, -30.5], [29.2, -3.4]]) {
      if (placeDrum(bx, bz, bx + bz * 2.3)) {
        addCollider(bx - 0.32, bx + 0.32, bz - 0.32, bz + 0.32, 0.96, 'barrel');
      }
    }

    // 7b. Cement sacks dumped on the road side of the west sandbag checkpoint.
    cementStack(CP_X + 0.8, 6.6, 0.12, 4);
    cementStack(CP_X + 0.75, -6.7, -0.3, 3);

    // 7c. Scanned ammo tins & medical boxes: behind the Armory, at the checkpoint, by the MRAP tailgate.
    for (const [key, dim, ax, az, rot] of [
      ['ammoBox', 0.46, 15.75, 4.35, 0.4],
      ['ammoBox', 0.46, 15.5, 0.7, -0.3],
      ['medicalBox', 0.52, 16.2, 3.9, 1.2],
      ['medicalBox', 0.52, -25.5, 5.0, 0.3],
      ['ammoBox', 0.46, -25.6, -4.5, 2.0],
      ['ammoBox', 0.46, 13.9, -17.6, 0.9],
    ]) {
      const box = placeProp(key, { maxDim: dim }, ax, 0, az, rot);
      if (box) propCollider(box, 'crate', 0.02);
    }

    // 8. Old tyres leaned against jersey barriers and stacked along curbs.
    const LEAN = 1.22;
    const addTyre = (x, y, z, yaw, lean) => {
      const t = placeProp('oldTyre', { maxDim: 0.72 }, x, y, z, yaw, { shoot: false });
      if (!t) return;
      const { size } = t;
      const thick = Math.min(size.x, size.y, size.z);
      const radius = Math.max(size.x, size.y, size.z) / 2;
      const a = lean ? LEAN : 0;
      t.prop.position.y -= size.y / 2;
      if (size.y === thick) t.pivot.rotation.x = a;
      else if (size.z === thick) t.pivot.rotation.x = a - Math.PI / 2;
      else t.pivot.rotation.set(a, 0, Math.PI / 2);
      t.holder.position.y = y + (lean ? radius * Math.sin(a) + (thick / 2) * Math.cos(a) : thick / 2);
    };
    for (const [bx, bz, rot, side, along] of [
      [18.2, 6.6, 1.52, -1, 0.5],
      [-10.5, 7.8, -0.55, 1, -0.6],
      [1.5, 29.3, 0.12, -1, 0.5],
      [-4.6, -27.2, 0.28, 1, 0.4],
      [27.0, -12.5, 1.2, 1, -0.4],
    ]) {
      const off = side * 0.48;
      addTyre(
        bx + Math.sin(rot) * off + Math.cos(rot) * along,
        0,
        bz + Math.cos(rot) * off - Math.sin(rot) * along,
        side > 0 ? rot : rot + Math.PI,
        true,
      );
    }
    addTyre(33.6, 0, 12.0, 0.3, false);
    addTyre(33.66, 0.2, 12.06, 1.4, false);
    addTyre(-33.5, 0, -24.0, 2.2, false);
    addTyre(-12.5, 0, 33.4, 0.9, false);
    addTyre(13.2, 0, -18.4, 1.7, false);
  }

  /* ------------------- facade dressing & micro-atmosphere ----------------- */

  if (usingBakedShell) {
    // Scanned air-conditioner boxes bracketed to the East & West tenement walls.
    // (kept clear of the neon light-boxes at W z=-13.5 / 31.75 and E z=15.25, and above the awnings).
    for (const [sx, y, z] of [
      [1, 7.4, -24.0], [1, 8.6, 28.5], [1, 6.9, -9.4],
      [-1, 7.6, -24.5], [-1, 8.2, 11.0], [-1, 9.4, 25.5],
    ]) {
      const ac = placeProp('airconUnit', { height: 0.78 }, sx * (FRONT - 0.4), y, z, (sx * Math.PI) / 2, { alignLong: true });
      if (ac) rustB.add(sx * (FRONT - 0.2), y - 0.03, z, 0.5, 0.05, ac.length * 0.9);
    }

    // Muted warm backlit interiors laid over individual recessed glazing bays of the baked facades
    // (centres / sizes derived from build_block(): glazing face sits 0.32m behind the facade plane).
    const interiorMat = new THREE.MeshBasicMaterial({
      map: D.windowLit,
      color: 0x8e5f3a,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const interiorGeo = new THREE.PlaneGeometry(1, 1);
    const INSET = FRONT + 0.3;
    for (const [side, along, y, w, h] of [
      ['E', -24.875, 10.5, 2.5, 2.2],
      ['E', 28.45, 6.75, 2.55, 2.3],
      ['W', -15.125, 13.9, 2.5, 2.04],
      ['W', 28.45, 10.5, 2.55, 2.2],
      ['S', 15.25, 6.85, 2.55, 2.5],
      ['S', -18.55, 14.3, 2.55, 2.2],
    ]) {
      const win = new THREE.Mesh(interiorGeo, interiorMat);
      win.scale.set(w, h, 1);
      if (side === 'E') {
        win.position.set(INSET, y, along);
        win.rotation.y = -Math.PI / 2;
      } else if (side === 'W') {
        win.position.set(-INSET, y, along);
        win.rotation.y = Math.PI / 2;
      } else {
        win.position.set(along, y, INSET);
        win.rotation.y = Math.PI;
      }
      win.raycast = () => {};
      group.add(win);
    }
  }

  // Sagging overhead power lines (parabolic catenaries) between streetlamps and building facades.
  {
    const pts = [];
    const span = (ax, ay, az, bx, by, bz, sag, n = 16) => {
      for (let i = 0; i < n; i++) {
        for (const t of [i / n, (i + 1) / n]) {
          pts.push(ax + (bx - ax) * t, ay + (by - ay) * t - 4 * sag * t * (1 - t), az + (bz - az) * t);
        }
      }
    };
    const twin = (ax, ay, az, bx, by, bz, sag) => {
      span(ax, ay, az, bx, by, bz, sag);
      span(ax, ay - 0.22, az, bx, by - 0.22, bz, sag + 0.28);
    };
    const L = 11; // streetlamp column X
    const H = 7.3; // lamp-head height
    const W = FRONT - 0.05;
    // across the boulevard between each lamp pair
    twin(-L, H, -24, L, H, -24, 1.0);
    twin(-L, H, 0, L, H, 0, 0.8);
    twin(-L, H, 24, L, H, 24, 1.15);
    // along the boulevard, lamp to lamp
    for (const s of [-1, 1]) {
      span(s * L, H - 0.1, -24, s * L, H - 0.1, 0, 1.3, 22);
      span(s * L, H - 0.1, 0, s * L, H - 0.1, 24, 1.45, 22);
    }
    // service drops out to the tenement facades
    twin(L, H, -24, W, 11.4, -27.0, 1.6);
    twin(L, H, 24, W, 10.6, 27.2, 1.9);
    twin(-L, H, -24, -W, 11.0, -26.4, 1.75);
    twin(-L, H, 24, -W, 11.6, 28.0, 1.5);
    span(-W, 12.6, 8.4, W, 11.8, 9.6, 3.6, 40);
    const wireGeo = new THREE.BufferGeometry();
    wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const wires = new THREE.LineSegments(wireGeo, new THREE.LineBasicMaterial({ color: 0x07080a }));
    wires.name = 'powerLines';
    wires.raycast = () => {};
    group.add(wires);
  }

  // Thin sewer steam wisps rising from two manhole covers.
  const steams = [];
  for (const [mx, mz] of [[1.8, -2.5], [-2.4, 9.8]]) {
    for (let i = 0; i < 4; i++) {
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: textures.smokePuff,
          color: 0x97a3b2,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          rotation: rr(0, TAU),
        }),
      );
      group.add(sp);
      const max = rr(3.2, 4.6);
      steams.push({ sp, x: mx, z: mz, max, age: (i / 4) * max, ox: rr(-0.1, 0.1), oz: rr(-0.1, 0.1), spin: rr(-0.3, 0.3) });
    }
  }

  /* ---------------- evacuation helicopter searchlights (sky) -------------- */

  // Two unseen helicopters holding station high above the viaduct, raking soft volumetric beams
  // across the street canyon. Purely additive node-material cones + glow sprites: no real lights.
  const searchlights = [];
  for (const [sx, sy, sz, cx, cz, ax, az, wx, wz, ph] of [
    [-18, 34, -36, -5, -8, 12, 14, 0.13, 0.09, 0.0],
    [20, 36, -34, 6, 2, 13, 15, 0.11, 0.075, 2.4],
  ]) {
    const heli = new THREE.Group();
    heli.position.set(sx, sy, sz);
    group.add(heli);

    const coneGeo = new THREE.ConeGeometry(6.8, 44, 24, 1, true);
    coneGeo.translate(0, -22, 0); // apex at the pivot origin, beam runs down local -Y
    const { mat, uOpacity } = softConeMaterial(0xc8deff, 0.032);
    const pivot = new THREE.Group();
    const cone = new THREE.Mesh(coneGeo, mat);
    cone.raycast = () => {};
    cone.castShadow = false;
    cone.receiveShadow = false;
    pivot.add(cone);
    heli.add(pivot);

    // Aviation anti-collision beacons at the beam origin: slow red pulse + white double-strobe.
    const red = glowSprite(0xff2a1c, 2.6, 0, 0.35, 0, heli, 0.1);
    const white = glowSprite(0xf2f6ff, 1.5, 0.9, 0.1, 0.4, heli, 0.04);
    red.material.fog = false;
    white.material.fog = false;
    red.raycast = () => {};
    white.raycast = () => {};

    searchlights.push({ heli, pivot, uOpacity, red, white, y: sy, cx, cz, ax, az, wx, wz, ph });
  }
  const _slDown = new THREE.Vector3(0, -1, 0);
  const _slDir = new THREE.Vector3();

  /* ------------------- prep-phase breach lane floor chevrons ------------- */

  // Three strips of warning chevrons flowing south toward the Power Core; faded in by setPrepMode().
  const prepLanesGroup = new THREE.Group();
  prepLanesGroup.name = 'prepLanes';
  prepLanesGroup.position.y = 0.038;
  prepLanesGroup.visible = false;
  group.add(prepLanesGroup);
  const prepChevrons = [];
  let prepActive = false;
  let prepFade = 0;
  {
    const ARM = 1.5; // arm length
    const ANG = 0.62; // arm sweep back from the tip
    const armGeo = new THREE.PlaneGeometry(ARM, 0.28).rotateX(-Math.PI / 2);
    const hx = (ARM / 2) * Math.cos(ANG);
    [
      [0, -22, 3, 7, 0.0], // centre viaduct lane
      [-10.5, -6, 6, 4, 1.1], // west flank lane
      [10.5, -6, 6, 4, 2.2], // east flank lane
    ].forEach(([lx, z0, z1, n, lanePhase]) => {
      for (let i = 0; i < n; i++) {
        const mat = new THREE.MeshBasicMaterial({
          color: 0xff3824,
          transparent: true,
          opacity: 0.0,
          blending: THREE.NormalBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const chevron = new THREE.Group();
        chevron.position.set(lx, 0, z0 + ((z1 - z0) * i) / (n - 1));
        // tip points +Z (south), both arms sweep back north, so the V is centred on its slot
        for (const s of [-1, 1]) {
          const arm = new THREE.Mesh(armGeo, mat);
          arm.position.set(s * hx, 0, 0);
          arm.rotation.y = s * ANG;
          arm.renderOrder = 3;
          arm.castShadow = false;
          arm.receiveShadow = false;
          arm.raycast = () => {};
          chevron.add(arm);
        }
        prepLanesGroup.add(chevron);
        prepChevrons.push({ mat, phase: lanePhase - i * 0.9 });
      }
    });
  }
  function setPrepMode(active, instant = false) {
    prepActive = !!active;
    if (instant) {
      prepFade = prepActive ? 1 : 0;
      prepLanesGroup.visible = prepActive;
    }
  }

  /* ------------------------------ perimeter ------------------------------ */

  const OUTER = ROAD_HALF + 10;
  addCollider(-OUTER, OUTER, -OUTER, -ARENA, 30, 'perimeter');
  addCollider(-OUTER, OUTER, ARENA, OUTER, 30, 'perimeter');
  addCollider(-OUTER, -ARENA, -OUTER, OUTER, 30, 'perimeter');
  addCollider(ARENA, OUTER, -OUTER, OUTER, 30, 'perimeter');

  // 19 shadowed spawn points ringing the district, all inside [-33..33] and clear of every collider.
  [
    // north: out of the dark under the three viaduct arches (piers at x = +-13.6 are avoided)
    [-27.0, -32.5], [-19.5, -33.0], [-5.5, -33.0], [5.5, -33.0], [19.5, -33.0], [27.0, -32.5],
    // west side alleys (the middle one pours through the checkpoint gate)
    [-33.0, -28.0], [-33.0, -13.5], [-33.0, 0.0], [-33.0, 15.0], [-33.0, 27.5],
    // east side alleys
    [33.0, -30.5], [32.5, -16.0], [33.0, 1.5], [33.0, 19.5],
    // south avenue mouth, either side of the gate chicane
    [-17.5, 33.0], [-4.0, 33.0], [4.0, 33.0], [17.0, 33.0],
  ].forEach(([x, z]) => spawnPoints.push(new THREE.Vector3(x, 0, z)));

  // Finalise instanced batches.
  for (const b of batches) b.build();

  /* ---------------------------------- rain ------------------------------- */

  const rainPos = new Float32Array(RAIN_COUNT * 6);
  const rainX = new Float32Array(RAIN_COUNT);
  const rainY = new Float32Array(RAIN_COUNT);
  const rainZ = new Float32Array(RAIN_COUNT);
  const rainV = new Float32Array(RAIN_COUNT);
  for (let i = 0; i < RAIN_COUNT; i++) {
    rainX[i] = (Math.random() * 2 - 1) * RAIN_RADIUS;
    rainY[i] = Math.random() * RAIN_HEIGHT;
    rainZ[i] = (Math.random() * 2 - 1) * RAIN_RADIUS;
    rainV[i] = 20 + Math.random() * 10;
  }
  const rainGeo = new THREE.BufferGeometry();
  const rainAttr = new THREE.BufferAttribute(rainPos, 3);
  rainAttr.setUsage(THREE.DynamicDrawUsage);
  rainGeo.setAttribute('position', rainAttr);
  // Each streak tapers from an invisible tail to a faint head (additive), so the 1px lines
  // read as hair-fine motion-blurred drops rather than solid dashes.
  const rainCol = new Float32Array(RAIN_COUNT * 6);
  for (let i = 0; i < RAIN_COUNT; i++) rainCol[i * 6 + 3] = rainCol[i * 6 + 4] = rainCol[i * 6 + 5] = 1;
  rainGeo.setAttribute('color', new THREE.BufferAttribute(rainCol, 3));
  const rain = new THREE.LineSegments(
    rainGeo,
    new THREE.LineBasicMaterial({
      color: 0xa0b4c4, // cool misty slate
      vertexColors: true,
      transparent: true,
      opacity: 0.18,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  rain.frustumCulled = false;
  rain.name = 'rain';
  group.add(rain);

  function updateRain(dt, p, quality) {
    const count = Math.floor(RAIN_COUNT * (RAIN_QUALITY[quality] ?? RAIN_QUALITY.high));
    const R = RAIN_RADIUS;
    const D2 = R * 2;
    const wx = WIND_X * dt;
    const wz = WIND_Z * dt;
    for (let i = 0; i < count; i++) {
      const v = rainV[i];
      let x = rainX[i] + wx;
      let y = rainY[i] - v * dt;
      let z = rainZ[i] + wz;
      if (y < 0) {
        y += RAIN_HEIGHT;
        x = p.x + (Math.random() * 2 - 1) * R;
        z = p.z + (Math.random() * 2 - 1) * R;
      }
      let d = x - p.x;
      if (d > R) x -= D2 * Math.ceil((d - R) / D2);
      else if (d < -R) x += D2 * Math.ceil((-d - R) / D2);
      d = z - p.z;
      if (d > R) z -= D2 * Math.ceil((d - R) / D2);
      else if (d < -R) z += D2 * Math.ceil((-d - R) / D2);
      rainX[i] = x;
      rainY[i] = y;
      rainZ[i] = z;

      const o = i * 6;
      // sheltered under the viaduct deck
      const sheltered = z < VIADUCT.zFront && z > VIADUCT.zBack && y < VIADUCT.deck && x > -ROAD_HALF && x < ROAD_HALF;
      const len = sheltered ? 0 : 0.45 + v * 0.022;
      const k = len / v;
      rainPos[o] = x - WIND_X * k;
      rainPos[o + 1] = y + len;
      rainPos[o + 2] = z - WIND_Z * k;
      rainPos[o + 3] = x;
      rainPos[o + 4] = y;
      rainPos[o + 5] = z;
    }
    rainGeo.setDrawRange(0, count * 2);
    rainAttr.needsUpdate = true;
  }

  /* ---------------------------------- mist ------------------------------- */

  const mistMat = new THREE.MeshBasicMaterial({
    map: textures.smokePuff,
    color: 0x8296b4,
    transparent: true,
    opacity: 0.075,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mistGeo = new THREE.PlaneGeometry(1, 1);
  const mist = [];
  // Same sheet density as before, spread over the larger district (wraps at +-MIST_WRAP).
  const MIST_WRAP = 48;
  for (let i = 0; i < 24; i++) {
    const m = new THREE.Mesh(mistGeo, mistMat);
    const s = rr(14, 25);
    m.scale.set(s, s, 1);
    m.rotation.set(-Math.PI / 2 + rr(-0.06, 0.06), 0, rr(0, TAU));
    m.position.set(rr(-MIST_WRAP, MIST_WRAP), rr(0.3, 0.95), rr(-MIST_WRAP, MIST_WRAP));
    m.renderOrder = 2;
    group.add(m);
    mist.push({ m, vx: rr(-0.55, -0.2), vz: rr(0.05, 0.3), spin: rr(-0.03, 0.03), y: m.position.y, ph: rr(0, TAU) });
  }

  /* -------------------------------- lightning ---------------------------- */

  const bolt = glowSprite(0xbfd2ff, 1, 0, 34, -100, group, 0);
  bolt.material.fog = false;
  bolt.scale.set(150, 70, 1);
  bolt.visible = false;
  bolt.renderOrder = -1;
  let lightningTimer = 7 + Math.random() * 8;
  let flashAge = -1;
  let bgBase = 1;

  /* ------------------------------ collision ------------------------------ */

  function resolveCollision(pos, radius = 0.4) {
    const r2 = radius * radius;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        if (
          pos.x < c.minX - radius || pos.x > c.maxX + radius ||
          pos.z < c.minZ - radius || pos.z > c.maxZ + radius
        ) continue;
        const cx = pos.x < c.minX ? c.minX : pos.x > c.maxX ? c.maxX : pos.x;
        const cz = pos.z < c.minZ ? c.minZ : pos.z > c.maxZ ? c.maxZ : pos.z;
        const dx = pos.x - cx;
        const dz = pos.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r2) continue;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          const push = (radius - d) / d;
          pos.x += dx * push;
          pos.z += dz * push;
        } else {
          // centre is inside the box: exit through the nearest face
          const l = pos.x - c.minX;
          const r = c.maxX - pos.x;
          const n = pos.z - c.minZ;
          const f = c.maxZ - pos.z;
          const m = Math.min(l, r, n, f);
          if (m === l) pos.x = c.minX - radius;
          else if (m === r) pos.x = c.maxX + radius;
          else if (m === n) pos.z = c.minZ - radius;
          else pos.z = c.maxZ + radius;
        }
        moved = true;
      }
      if (!moved) break;
    }
    // Hard district clamp: bodies stay on the asphalt, just inside the curb line (SW_IN = 35.5).
    const lim = Math.min(PLAYER_CLAMP, ARENA_LIMIT - radius * 0.5);
    if (pos.x < -lim) pos.x = -lim;
    else if (pos.x > lim) pos.x = lim;
    if (pos.z < -lim) pos.z = -lim;
    else if (pos.z > lim) pos.z = lim;
    return pos;
  }

  /* --------------------------------- update ------------------------------ */

  const ORIGIN = new THREE.Vector3(0, 1.7, 0);
  const result = { lightningTriggered: false };
  let sparkCursor = 0;

  function emitSparks(x, y, z, n) {
    for (let k = 0; k < n; k++) {
      const pt = particles[sparkStart + sparkCursor];
      sparkCursor = (sparkCursor + 1) % SPARKS;
      pt.x = x;
      pt.y = y;
      pt.z = z;
      pt.vx = (Math.random() - 0.5) * 3.2;
      pt.vz = (Math.random() - 0.5) * 3.2;
      pt.vy = Math.random() * 1.5;
      pt.max = 0.7 + Math.random() * 0.7;
      pt.life = pt.max;
    }
  }

  function update(dt, elapsed, playerPos, quality = 'high') {
    const p = playerPos || ORIGIN;
    dt = Math.min(Math.max(dt || 0, 0), 0.1);
    result.lightningTriggered = false;

    updateRain(dt, p, quality);

    // --- police light bar -------------------------------------------------
    {
      const b = cruiser.bar;
      const ph = elapsed * 9.5;
      const strobe = Math.sin(elapsed * 40) > -0.2 ? 1 : 0.35;
      const r = Math.pow(Math.max(0, Math.sin(ph)), 2) * strobe;
      const bl = Math.pow(Math.max(0, Math.sin(ph + Math.PI)), 2) * strobe;
      b.redLight.intensity = 3 + r * 110;
      b.blueLight.intensity = 3 + bl * 120;
      // rotating-beacon sweep along the car's length (local Z on the hero GLB, X on the fallback sedan)
      b.redLight.position[b.axis] = b.centre + Math.cos(ph) * 0.3;
      b.blueLight.position[b.axis] = b.centre - Math.cos(ph) * 0.3;
      b.redMat.emissiveIntensity = 0.3 + r * 7;
      b.blueMat.emissiveIntensity = 0.3 + bl * 7;
      b.redGlow.material.opacity = 0.1 + r * 0.9;
      b.blueGlow.material.opacity = 0.1 + bl * 0.9;
      const rs = 0.9 + r * 1.6;
      const bs = 0.9 + bl * 1.6;
      b.redGlow.scale.set(rs, rs, 1);
      b.blueGlow.scale.set(bs, bs, 1);
      // one headlight is shorting out
      const hf = Math.sin(elapsed * 23) * Math.sin(elapsed * 7.3) > 0.55 ? 0.25 : 1;
      cruiser.headMat.emissiveIntensity = 2.2 + hf * 1.2;
      b.hlGlowL.material.opacity = 0.75 * hf;
      b.hlGlowR.material.opacity = 0.7;
    }

    // --- fires ------------------------------------------------------------
    for (let i = 0; i < fires.length; i++) {
      const f = fires[i];
      const flick =
        0.78 +
        0.16 * Math.sin(elapsed * 13.1 + f.seed) * Math.sin(elapsed * 5.3 + f.seed * 1.7) +
        0.08 * Math.sin(elapsed * 31 + f.seed * 3) +
        (Math.random() - 0.5) * 0.1;
      f.flick = flick;
      if (f.light) {
        f.light.intensity = f.base * flick;
        f.light.position.y = f.y + 0.6 + (flick - 0.78) * 0.5;
      }
    }
    // smouldering ember bed: slow breathing glow, never a bright blob
    coalMat.emissiveIntensity = 1.3 + fires[0].flick * 1.1;

    // --- flickering sodium lamp --------------------------------------------
    for (let i = 0; i < streetlights.length; i++) {
      const s = streetlights[i];
      let f = 0.96 + 0.04 * Math.sin(elapsed * 120 + i * 2);
      if (s.flicker) {
        const cyc = elapsed % 7.3;
        let phase;
        if (cyc < 3.9) {
          phase = 0;
          f = 0.82 + 0.14 * Math.sin(elapsed * 47) * Math.sin(elapsed * 3.1);
        } else if (cyc < 4.5) {
          phase = 1;
          f = Math.sin(elapsed * 61) * Math.sin(elapsed * 17) > 0 ? 1.1 : 0.08;
        } else if (cyc < 6.0) {
          phase = 2;
          f = 0.03 + 0.02 * Math.sin(elapsed * 9);
        } else {
          phase = 3;
          f = Math.sin(elapsed * 29) > 0.55 ? 0.85 : 0.06 + (cyc - 6.0) * 0.25;
        }
        if (phase !== s.phase) {
          if (phase === 1 || phase === 2) emitSparks(s.x, s.y, s.z, phase === 2 ? 7 : 4);
          s.phase = phase;
        } else if (phase === 1 && Math.random() < dt * 6) {
          emitSparks(s.x, s.y, s.z, 2);
        }
      }
      s.light.intensity = s.base * f;
      s.lensMat.emissiveIntensity = 5 * f;
      s.glow.material.opacity = 0.6 * Math.min(1, f);
    }

    // --- embers / flames / sparks (y-billboarded toward the player) ---------
    for (let i = 0; i < particles.length; i++) {
      const pt = particles[i];
      let sx = 0;
      let sy = 0;
      let x = 0;
      let y = -20;
      let z = 0;
      if (pt.type === emberTypes.EMBER) {
        pt.life -= dt;
        if (pt.life <= 0) respawnEmber(pt, false);
        pt.vx += (Math.random() - 0.5) * 2.4 * dt;
        pt.vz += (Math.random() - 0.5) * 2.4 * dt;
        pt.vy -= 0.35 * dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.z += pt.vz * dt;
        const k = pt.life / pt.max;
        x = pt.x;
        y = pt.y;
        z = pt.z;
        // tiny sharp spark, slightly streaked along its rise
        sx = pt.size * (0.5 + 0.5 * k);
        sy = sx * (1 + Math.min(2.4, Math.abs(pt.vy) * 0.9));
        const tw = 0.7 + 0.3 * Math.sin(elapsed * 30 + i);
        _c.setRGB(3.4 * k * tw, 1.25 * k * k * tw, 0.18 * k * k);
      } else if (pt.life > 0) {
        pt.life -= dt;
        pt.vy -= 9.8 * dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.z += pt.vz * dt;
        if (pt.y < 0.03) {
          pt.y = 0.03;
          pt.vy *= -0.35;
          pt.vx *= 0.6;
          pt.vz *= 0.6;
        }
        const k = Math.max(0, pt.life / pt.max);
        x = pt.x;
        y = pt.y;
        z = pt.z;
        sx = 0.022;
        sy = 0.022 + Math.min(0.26, Math.abs(pt.vy) * 0.03);
        _c.setRGB(4 * k, 2.6 * k, 0.9 * k);
      } else {
        _c.setRGB(0, 0, 0);
      }
      _e.set(0, Math.atan2(p.x - x, p.z - z), 0);
      _q.setFromEuler(_e);
      _m2.compose(_p.set(x, y, z), _q, _s.set(sx, sy, 1));
      emberMesh.setMatrixAt(i, _m2);
      emberMesh.setColorAt(i, _c);
    }
    emberMesh.instanceMatrix.needsUpdate = true;
    emberMesh.instanceColor.needsUpdate = true;

    // --- smoke ---------------------------------------------------------------
    for (let i = 0; i < smokes.length; i++) {
      const s = smokes[i];
      s.age += dt;
      if (s.age > s.max) {
        s.age -= s.max;
        s.ox = (Math.random() - 0.5) * 0.3;
        s.oz = (Math.random() - 0.5) * 0.3;
      }
      const k = s.age / s.max;
      const f = s.fire;
      s.sp.position.set(
        f.x + s.ox + WIND_X * k * k * 1.6,
        f.y + 0.3 + k * f.smokeH,
        f.z + s.oz + WIND_Z * k * k * 1.6,
      );
      // thin dark-grey wisps: start narrow, widen slowly, only a hint of warmth at the base
      const sc = f.scale * (0.32 + k * 2.5);
      s.sp.scale.set(sc * 0.8, sc * 1.25, 1);
      s.sp.material.rotation += s.spin * dt;
      s.sp.material.opacity = Math.sin(Math.PI * Math.min(1, k * 1.05)) * (0.3 + 0.08 * f.scale) * (1 - k * 0.4);
      const heat = Math.max(0, 1 - k * 5);
      s.sp.material.color.setRGB(0.13 + heat * 0.09, 0.125 + heat * 0.03, 0.125);
    }

    // --- sewer steam + distant city fires -----------------------------------------
    for (let i = 0; i < steams.length; i++) {
      const s = steams[i];
      s.age += dt;
      if (s.age > s.max) s.age -= s.max;
      const k = s.age / s.max;
      s.sp.position.set(s.x + s.ox + WIND_X * k * k * 0.45, 0.08 + k * 2.9, s.z + s.oz + WIND_Z * k * k * 0.45);
      const sc = 0.32 + k * 1.5;
      s.sp.scale.set(sc, sc * 1.3, 1);
      s.sp.material.rotation += s.spin * dt;
      s.sp.material.opacity = Math.sin(Math.PI * k) * 0.11;
    }
    for (let i = 0; i < cityGlows.length; i++) {
      const c = cityGlows[i];
      c.sp.material.opacity = c.base * (0.8 + 0.2 * Math.sin(elapsed * 0.7 + c.ph) * Math.sin(elapsed * 0.23 + c.ph * 2));
    }

    // --- ground mist -----------------------------------------------------------
    for (let i = 0; i < mist.length; i++) {
      const c = mist[i];
      const m = c.m;
      m.visible = quality !== 'medium' || i % 2 === 0;
      m.position.x += c.vx * dt;
      m.position.z += c.vz * dt;
      if (m.position.x < -MIST_WRAP) m.position.x += MIST_WRAP * 2;
      if (m.position.z > MIST_WRAP) m.position.z -= MIST_WRAP * 2;
      m.position.y = c.y + Math.sin(elapsed * 0.3 + c.ph) * 0.12;
      m.rotation.z += c.spin * dt;
    }
    mistMat.opacity = 0.07 + 0.015 * Math.sin(elapsed * 0.4);

    // --- warning beacons ---------------------------------------------------------
    redLampMat.emissiveIntensity = (elapsed * 0.8) % 1 < 0.35 ? 3.2 : 0.35;
    flood.light.intensity = flood.base * (0.97 + 0.03 * Math.sin(elapsed * 100));

    // --- armory beacon, storefront neon, road flares ------------------------------------
    {
      const pulse = 0.9 + 0.1 * Math.sin(elapsed * 2.4);
      armory.light.intensity = armory.base * pulse;
      armory.glow.material.opacity = 0.42 * pulse;

      // the MOTEL tube has a failing ballast; the amber / red signs just breathe very slightly
      const buzz = Math.sin(elapsed * 31) * Math.sin(elapsed * 4.7) > 0.72 ? 0.4 : 1;
      neonCyanMat.emissiveIntensity = NEON_INTENSITY * buzz;
      for (let i = 0; i < neonGlows.length; i++) {
        const n = neonGlows[i];
        n.sp.material.opacity = n.base * (n.cyan ? buzz : 0.94 + 0.06 * Math.sin(elapsed * 1.7 + n.ph));
      }

      for (let i = 0; i < roadFlares.length; i++) {
        const f = roadFlares[i];
        const k = 0.72 + 0.28 * Math.sin(elapsed * 27 + f.ph) * Math.sin(elapsed * 11.3 + f.ph * 2);
        f.sp.material.opacity = 0.75 * k;
        const s = 0.9 + 0.5 * k;
        f.sp.scale.set(s, s, 1);
      }
    }

    // --- evacuation helicopter searchlights ------------------------------------------
    for (let i = 0; i < searchlights.length; i++) {
      const s = searchlights[i];
      const h = s.heli.position;
      h.y = s.y + Math.sin(elapsed * 0.5 + s.ph) * 0.5; // gentle hover bob
      const tx = s.cx + s.ax * Math.sin(elapsed * s.wx + s.ph);
      const tz = s.cz + s.az * Math.sin(elapsed * s.wz + s.ph * 1.7);
      _slDir.set(tx - h.x, -h.y, tz - h.z).normalize();
      s.pivot.quaternion.setFromUnitVectors(_slDown, _slDir);
      s.uOpacity.value = 0.032 * (0.82 + 0.18 * Math.sin(elapsed * 0.9 + s.ph));
      const r = 0.5 + 0.5 * Math.sin(elapsed * 2.1 + s.ph);
      s.red.material.opacity = 0.1 + 0.34 * r * r;
      const cyc = (elapsed * 0.8 + s.ph * 0.37) % 1;
      const blip = cyc < 0.06 || (cyc > 0.14 && cyc < 0.2) ? 1 : 0;
      s.white.material.opacity = 0.04 + 0.5 * blip;
    }

    // --- prep-phase breach lane chevrons ----------------------------------------------
    prepFade += ((prepActive ? 1 : 0) - prepFade) * (1 - Math.exp(-dt * 3.5));
    if (prepFade <= 0.005) {
      if (!prepActive) prepFade = 0;
      prepLanesGroup.visible = false;
    } else {
      prepLanesGroup.visible = true;
      for (let i = 0; i < prepChevrons.length; i++) {
        const c = prepChevrons[i];
        const w = 0.5 + 0.5 * Math.sin(elapsed * 3.2 + c.phase);
        c.mat.opacity = prepFade * (0.28 + 0.56 * w * w);
      }
    }

    // --- storm lightning -----------------------------------------------------------
    lightningTimer -= dt;
    if (lightningTimer <= 0 && flashAge < 0) {
      lightningTimer = 9 + Math.random() * 17;
      flashAge = 0;
      result.lightningTriggered = true;
      bgBase = scene.backgroundIntensity ?? 1;
      const a = Math.random() * TAU;
      bolt.position.set(Math.cos(a) * 110, 38 + Math.random() * 16, Math.sin(a) * 110);
    }
    let flash = 0;
    if (flashAge >= 0) {
      flashAge += dt;
      const a = flashAge;
      flash =
        Math.exp(-a * 11) +
        (a > 0.13 ? 0.8 * Math.exp(-(a - 0.13) * 8) : 0) +
        (a > 0.34 ? 0.4 * Math.exp(-(a - 0.34) * 12) : 0);
      if (a > 1.3) {
        flashAge = -1;
        flash = 0;
        scene.backgroundIntensity = bgBase;
      } else {
        scene.backgroundIntensity = bgBase * (1 + flash * 0.6);
      }
    }
    // dusk sky is already bright: lightning is a brief cool lift, not a night-time whiteout
    sun.intensity = SUN_BASE + flash * 1.4;
    hemi.intensity = HEMI_BASE + flash * 0.9;
    bolt.visible = flash > 0.01;
    bolt.material.opacity = Math.min(1, flash) * 0.85;

    return result;
  }

  return {
    group,
    colliders,
    spawnPoints,
    shootableMeshes,
    resolveCollision,
    update,
    // Tower-defense prep phase: fades the animated breach-lane floor chevrons in / out.
    setPrepMode,
    // In-world Quarantine Armory buy station ([E] prompt anchor) + clean movement clamp for
    // main.js / controller.js.
    armoryPos,
    arenaLimit: ARENA_LIMIT,
  };
}
