/**
 * DEADFALL — procedural PBR texture library
 *
 * Six surfaces (asphalt, concrete, brick, rustMetal, zombieSkin, gunmetal) are upgraded in place
 * from real photographs in ./textures/*.jpg once they load (see `ready`); the procedural maps
 * below are the instant / offline fallback.
 *
 * Everything else is synthesised at load time with Canvas2D + typed-array noise fields:
 *   albedo (sRGB) + pre-sharpened Sobel tangent-space normal + calibrated roughness (+ metalness).
 * All PBR sets are seamlessly tileable (wrapped noise lattices, wrapped Sobel, 3x3 tiled strokes).
 *
 * Wet asphalt (both paths) runs through `asphaltWetness`: mirror puddles (roughness 0.04) inside an
 * organic multi-octave damp halo (0.28-0.45) on weathered blacktop (0.78-0.90), with porosity
 * darkening of the albedo up to 48% so puddles sit in rain-soaked blacktop rather than on dry grey.
 */
import * as THREE from 'three/webgpu';

const TAU = Math.PI * 2;

/* -------------------------------------------------------------------------- */
/*  Math + noise helpers                                                      */
/* -------------------------------------------------------------------------- */

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/** Deterministic PRNG (mulberry32). */
function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w, h = w) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

/** Adds one octave of tileable value noise (independent X/Y lattice periods) into `out`. */
function addNoiseOctave(out, size, periodX, periodY, amp, rng) {
  const px = Math.max(1, Math.min(size, Math.round(periodX)));
  const py = Math.max(1, Math.min(size, Math.round(periodY)));
  const lattice = new Float32Array(px * py);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rng();

  const x0s = new Int32Array(size);
  const x1s = new Int32Array(size);
  const txs = new Float32Array(size);
  for (let x = 0; x < size; x++) {
    const fx = (x / size) * px;
    const ix = Math.floor(fx);
    const t = fx - ix;
    x0s[x] = ix % px;
    x1s[x] = (ix + 1) % px;
    txs[x] = t * t * t * (t * (t * 6 - 15) + 10);
  }

  for (let y = 0; y < size; y++) {
    const fy = (y / size) * py;
    const iy = Math.floor(fy);
    const t = fy - iy;
    const ty = t * t * t * (t * (t * 6 - 15) + 10);
    const r0 = (iy % py) * px;
    const r1 = ((iy + 1) % py) * px;
    let i = y * size;
    for (let x = 0; x < size; x++, i++) {
      const x0 = x0s[x];
      const x1 = x1s[x];
      const tx = txs[x];
      const a = lattice[r0 + x0];
      const c = lattice[r1 + x0];
      const top = a + (lattice[r0 + x1] - a) * tx;
      const bot = c + (lattice[r1 + x1] - c) * tx;
      out[i] += amp * (top + (bot - top) * ty);
    }
  }
}

function normalizeField(field) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < field.length; i++) {
    const v = field[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const inv = max > min ? 1 / (max - min) : 1;
  for (let i = 0; i < field.length; i++) field[i] = (field[i] - min) * inv;
  return field;
}

/**
 * Tileable fractal value noise, normalised to 0..1.
 * `period` = lattice cells across the texture for the first octave (larger = finer detail).
 * `periodY` lets the noise stretch into streaks (brushing, drips, wrinkles).
 */
function fbm(size, period, octaves, seed, { periodY = period, gain = 0.5, lacunarity = 2 } = {}) {
  const out = new Float32Array(size * size);
  const rng = createRng(seed);
  let amp = 1;
  let px = period;
  let py = periodY;
  for (let o = 0; o < octaves; o++) {
    addNoiseOctave(out, size, px, py, amp, rng);
    if (px >= size && py >= size) break;
    amp *= gain;
    px *= lacunarity;
    py *= lacunarity;
  }
  return normalizeField(out);
}

/** Separable wrapped box blur. */
function blurField(src, size, radius) {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const inv = 1 / (radius * 2 + 1);
  const wrap = (v) => ((v % size) + size) % size;

  for (let y = 0; y < size; y++) {
    const row = y * size;
    let acc = 0;
    for (let k = -radius; k <= radius; k++) acc += src[row + wrap(k)];
    for (let x = 0; x < size; x++) {
      tmp[row + x] = acc * inv;
      acc += src[row + wrap(x + radius + 1)] - src[row + wrap(x - radius)];
    }
  }
  for (let x = 0; x < size; x++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) acc += tmp[wrap(k) * size + x];
    for (let y = 0; y < size; y++) {
      out[y * size + x] = acc * inv;
      acc += tmp[wrap(y + radius + 1) * size + x] - tmp[wrap(y - radius) * size + x];
    }
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Canvas2D feature masks                                                    */
/* -------------------------------------------------------------------------- */

/** Draws white-on-black with the 2D API and returns the red channel as a 0..1 field. */
function drawMask(size, draw) {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  draw(ctx);
  const data = ctx.getImageData(0, 0, size, size).data;
  const out = new Float32Array(size * size);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = data[j] / 255;
  return out;
}

/** Repeats a draw call over the 3x3 neighbourhood so strokes wrap seamlessly. */
function tiled(ctx, size, draw) {
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      ctx.save();
      ctx.translate(ox * size, oy * size);
      draw();
      ctx.restore();
    }
  }
}

/** Random-walk polylines with recursive forks: cracks, veins, hairlines. */
function branchingPaths(rng, size, count, { steps = 30, stepLen = 14, wander = 0.8, branchChance = 0.1, width = 2, depth = 2 } = {}) {
  const paths = [];
  const walk = (x, y, angle, n, w, level) => {
    const pts = [[x, y]];
    for (let s = 0; s < n; s++) {
      angle += (rng() - 0.5) * wander;
      const len = stepLen * (0.5 + rng());
      x += Math.cos(angle) * len;
      y += Math.sin(angle) * len;
      pts.push([x, y]);
      if (level < depth && rng() < branchChance) {
        const side = rng() < 0.5 ? -1 : 1;
        const childSteps = Math.max(3, Math.round(n * (0.25 + rng() * 0.3)));
        walk(x, y, angle + side * (0.5 + rng() * 0.8), childSteps, w * 0.62, level + 1);
      }
    }
    paths.push({ pts, width: w });
  };
  for (let c = 0; c < count; c++) {
    walk(rng() * size, rng() * size, rng() * TAU, Math.round(steps * (0.6 + rng() * 0.8)), width * (0.7 + rng() * 0.6), 0);
  }
  return paths;
}

/** Straight scratch segments; `alongBias` of them follow `alongAngle` (e.g. brushing direction). */
function scratchPaths(rng, size, count, { alongBias = 0.6, alongAngle = 0, minLen = 12, maxLen = 160, width = 1 } = {}) {
  const paths = [];
  for (let k = 0; k < count; k++) {
    const x = rng() * size;
    const y = rng() * size;
    const along = rng() < alongBias;
    const angle = along ? alongAngle + (rng() - 0.5) * 0.26 : rng() * TAU;
    const len = along ? lerp(minLen * 2, maxLen, rng()) : lerp(minLen, maxLen * 0.4, rng());
    paths.push({
      pts: [
        [x, y],
        [x + Math.cos(angle) * len, y + Math.sin(angle) * len],
      ],
      width: width * (0.55 + rng() * 0.9),
    });
  }
  return paths;
}

function strokePaths(ctx, paths, widthMul = 1, alpha = 1) {
  ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
  for (const path of paths) {
    const pts = path.pts;
    ctx.lineWidth = Math.max(0.35, path.width * widthMul);
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
    ctx.stroke();
  }
}

/** Ragged ellipse outlines: wounds, fabric tears, holes. */
function raggedBlobs(rng, size, count, { minLen, maxLen, minWidth, maxWidth, jag = 0.6, segments = 22 }) {
  const polys = [];
  for (let w = 0; w < count; w++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const angle = rng() * TAU;
    const L = lerp(minLen, maxLen, rng());
    const W = lerp(minWidth, maxWidth, rng());
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const pts = [];
    for (let k = 0; k < segments; k++) {
      const a = (k / segments) * TAU;
      const rad = 1 - jag * 0.5 + rng() * jag;
      const lx = Math.cos(a) * L * rad;
      const ly = Math.sin(a) * W * rad;
      pts.push([cx + lx * ca - ly * sa, cy + lx * sa + ly * ca]);
    }
    polys.push(pts);
  }
  return polys;
}

function fillPolys(ctx, polys) {
  ctx.fillStyle = '#fff';
  for (const pts of polys) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
    ctx.closePath();
    ctx.fill();
  }
}

/* -------------------------------------------------------------------------- */
/*  Field → canvas → texture                                                  */
/* -------------------------------------------------------------------------- */

function rgbaToCanvas(rgba, w, h) {
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
  return canvas;
}

function fieldToCanvas(field, size) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let i = 0, j = 0; i < field.length; i++, j += 4) {
    const v = field[i] * 255;
    rgba[j] = v;
    rgba[j + 1] = v;
    rgba[j + 2] = v;
    rgba[j + 3] = 255;
  }
  return rgbaToCanvas(rgba, size, size);
}

/** Unsharp pre-emphasis applied to every height field ahead of the Sobel (0 = plain Sobel). */
const NORMAL_SHARPEN = 0.45;

/** Wrapped 3x3 tent unsharp mask: lifts pixel-scale relief so raking light catches crisp edges. */
function sharpenHeight(height, size, amount) {
  const out = new Float32Array(height.length);
  for (let y = 0; y < size; y++) {
    const ym = ((y - 1 + size) % size) * size;
    const yc = y * size;
    const yp = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const c = height[yc + x];
      const blur =
        (height[ym + xm] +
          height[ym + xp] +
          height[yp + xm] +
          height[yp + xp] +
          2 * (height[ym + x] + height[yp + x] + height[yc + xm] + height[yc + xp]) +
          4 * c) /
        16;
      out[yc + x] = c + (c - blur) * amount;
    }
  }
  return out;
}

/**
 * Wrapped, pre-sharpened Sobel filter → OpenGL-convention tangent-space normal map.
 * Canvas rows run top→bottom while V runs bottom→top (flipY), hence the +gy on green.
 */
function heightToNormalCanvas(sourceHeight, size, strength) {
  const height = NORMAL_SHARPEN > 0 ? sharpenHeight(sourceHeight, size, NORMAL_SHARPEN) : sourceHeight;
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = ((y - 1 + size) % size) * size;
    const yc = y * size;
    const yp = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const tl = height[ym + xm];
      const tr = height[ym + xp];
      const bl = height[yp + xm];
      const br = height[yp + xp];
      const gx = tr + 2 * height[yc + xp] + br - (tl + 2 * height[yc + xm] + bl);
      const gy = bl + 2 * height[yp + x] + br - (tl + 2 * height[ym + x] + tr);
      const nx = -gx * strength;
      const ny = gy * strength;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      const j = (yc + x) * 4;
      rgba[j] = (nx * inv * 0.5 + 0.5) * 255;
      rgba[j + 1] = (ny * inv * 0.5 + 0.5) * 255;
      rgba[j + 2] = (inv * 0.5 + 0.5) * 255;
      rgba[j + 3] = 255;
    }
  }
  return rgbaToCanvas(rgba, size, size);
}

function canvasTexture(canvas, { name = '', srgb = false, repeat = true, anisotropy = 1 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.name = name;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function finalizePBR(name, { size, albedo, height, roughness, metalness = null, normalStrength, anisotropy }) {
  const set = {
    map: canvasTexture(rgbaToCanvas(albedo, size, size), { name: `${name}_albedo`, srgb: true, anisotropy }),
    normalMap: canvasTexture(heightToNormalCanvas(height, size, normalStrength), { name: `${name}_normal`, anisotropy }),
    roughnessMap: canvasTexture(fieldToCanvas(roughness, size), { name: `${name}_roughness`, anisotropy }),
  };
  if (metalness) {
    set.metalnessMap = canvasTexture(fieldToCanvas(metalness, size), { name: `${name}_metalness`, anisotropy });
  }
  return set;
}

/* -------------------------------------------------------------------------- */
/*  Rain-wetness model (shared by procedural + photographic asphalt)          */
/* -------------------------------------------------------------------------- */

const ASPHALT_RING_SEED = 1109; // same field in both paths so damp halos stay put on the photo swap
const PUDDLE_ROUGHNESS = 0.04; // standing water = mirror
const DAMP_ROUGHNESS_OUTER = 0.45; // capillary fringe of the halo
const DAMP_ROUGHNESS_INNER = 0.28; // saturated shoreline
const DAMP_DARKEN_OUTER = 0.4; // porosity darkening of the encoded albedo at the fringe…
const DAMP_DARKEN_INNER = 0.46; // …at the shoreline…
const PUDDLE_DARKEN = 0.48; // …and under standing water (the cap)

/** Shared scratch result (one per pixel would thrash the GC at 1024²). */
const WET = { puddle: 0, damp: 0, soak: 0, darken: 0, rough: 1 };

/**
 * `pv`    basin field (higher = lower ground, collects water)
 * `ring`  multi-octave 0..1 noise: how far the damp halo wicks out from each shoreline
 * `micro` pixel-scale 0..1 noise: ragged capillary fingering along the aggregate
 * `level` basin value where standing water begins
 *
 * Fills WET with: puddle / damp coverage (damp ⊇ puddle), soak (0 fringe → 1 shoreline),
 * darken (albedo fraction removed, ≤ PUDDLE_DARKEN) and the damp-ring roughness (0.28..0.45).
 */
function asphaltWetness(pv, ring, micro, level) {
  const puddle = sstep(level, level + 0.05, pv);
  const edge = level - (0.05 + sstep(0.22, 0.78, ring) * 0.11);
  const damp = sstep(edge - 0.045, edge + 0.03, pv + (micro - 0.5) * 0.03);
  const soak = sstep(edge, level + 0.01, pv);

  WET.puddle = puddle;
  WET.damp = damp;
  WET.soak = soak;
  WET.darken = lerp(damp * lerp(DAMP_DARKEN_OUTER, DAMP_DARKEN_INNER, soak), PUDDLE_DARKEN, puddle);
  WET.rough = Math.min(
    DAMP_ROUGHNESS_OUTER,
    Math.max(DAMP_ROUGHNESS_INNER, lerp(DAMP_ROUGHNESS_OUTER, DAMP_ROUGHNESS_INNER, soak) + (micro - 0.5) * 0.04),
  );
  return WET;
}

/* -------------------------------------------------------------------------- */
/*  PBR set: wet cracked asphalt                                              */
/* -------------------------------------------------------------------------- */

function buildAsphalt(anisotropy) {
  const S = 1024;
  const N = S * S;
  const rng = createRng(0x0a5fa17);

  const macro = fbm(S, 3, 5, 1101);
  const pool = fbm(S, 3, 4, 1102, { gain: 0.42 }); // low-frequency basins that collect rainwater
  const ring = fbm(S, 7, 5, ASPHALT_RING_SEED, { gain: 0.58 }); // organic reach of the damp halo
  const grain = fbm(S, 96, 4, 1103, { gain: 0.66 }); // bitumen + aggregate
  const pebble = fbm(S, 256, 2, 1104, { gain: 0.7 }); // pale exposed stones
  const stain = fbm(S, 5, 5, 1105); // oil / tyre grime
  const wear = fbm(S, 28, 5, 1106, { gain: 0.62 }); // paint chipping

  const cracks = branchingPaths(rng, S, 8, { steps: 34, stepLen: 15, wander: 0.85, branchChance: 0.13, width: 2.4 });
  const hairlines = branchingPaths(rng, S, 14, { steps: 16, stepLen: 9, wander: 1.1, branchChance: 0.08, width: 1.0 });
  const crackMask = drawMask(S, (ctx) =>
    tiled(ctx, S, () => {
      strokePaths(ctx, cracks, 3.4, 0.2);
      strokePaths(ctx, cracks, 1, 1);
      strokePaths(ctx, hairlines, 1, 0.7);
    }),
  );

  // One faded lane dash per tile (reads as a broken lane line once the texture repeats).
  const paintMask = drawMask(S, (ctx) => {
    const w = Math.round(S * 0.015);
    ctx.fillStyle = '#fff';
    ctx.fillRect(Math.round(S * 0.5 - w * 0.5), Math.round(S * 0.14), w, Math.round(S * 0.42));
  });

  const albedo = new Uint8ClampedArray(N * 4);
  const height = new Float32Array(N);
  const roughness = new Float32Array(N);

  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const g = grain[i];
    const m = macro[i];
    const pb = pebble[i];
    const crack = crackMask[i];

    const pv = pool[i] + (g - 0.5) * 0.04 + crack * 0.03;
    const wet = asphaltWetness(pv, ring[i], g, 0.6);
    const damp = wet.damp;
    const puddle = wet.puddle;
    const paint = paintMask[i] * sstep(0.3, 0.5, wear[i]) * (1 - crack);

    // --- albedo
    let v = 42 + g * 28 + (m - 0.5) * 18;
    if (pb > 0.68) v += (pb - 0.68) * 170;
    let r = v * 0.97;
    let gr = v;
    let b = v * 1.06;

    const oilMul = 1 - sstep(0.64, 0.84, stain[i]) * 0.38;
    r *= oilMul;
    gr *= oilMul;
    b *= oilMul * 0.98;

    const pa = paint * 0.78;
    const pt = 0.86 + g * 0.2;
    r = lerp(r, 186 * pt, pa);
    gr = lerp(gr, 180 * pt, pa);
    b = lerp(b, 160 * pt, pa);

    // Porosity darkening: water-filled pores swallow light (road paint is far less porous).
    const dark = (1 - crack * 0.72) * (1 - wet.darken * (1 - pa * 0.45));
    r *= dark;
    gr *= dark;
    b *= dark;

    albedo[j] = r;
    albedo[j + 1] = gr;
    albedo[j + 2] = b;
    albedo[j + 3] = 255;

    // --- height (standing water is a flat mirror; the damp film part-fills the micro-relief)
    let h = 0.5 + (g - 0.5) * 0.42 + (pb - 0.5) * 0.18 + (m - 0.5) * 0.2;
    h -= crack * 0.55;
    h += paint * 0.035;
    h = lerp(h, 0.5, damp * 0.18);
    height[i] = lerp(h, 0.4, puddle);

    // --- roughness: 0.78-0.90 weathered blacktop → 0.45-0.28 damp ring → 0.04 puddle
    let ro = 0.84 + (g - 0.5) * 0.12;
    ro = lerp(ro, 0.62, paint * 0.7);
    ro = lerp(ro, 0.9, crack * 0.8);
    ro = lerp(ro, wet.rough, damp);
    roughness[i] = clamp01(lerp(ro, PUDDLE_ROUGHNESS, puddle));
  }

  return finalizePBR('asphalt', { size: S, albedo, height, roughness, normalStrength: 2.4, anisotropy });
}

/* -------------------------------------------------------------------------- */
/*  PBR set: weathered cast concrete                                          */
/* -------------------------------------------------------------------------- */

function buildConcrete(anisotropy) {
  const S = 1024;
  const N = S * S;
  const H = S / 2;
  const rng = createRng(0x0c0c2e7e);

  const macro = fbm(S, 4, 6, 2101);
  const fine = fbm(S, 128, 3, 2102, { gain: 0.7 });
  const pores = fbm(S, 400, 2, 2103, { gain: 0.6 });
  const streak = fbm(S, 56, 3, 2104, { periodY: 2, gain: 0.55 }); // vertical rain run-off
  const grime = fbm(S, 3, 5, 2105);
  const moss = fbm(S, 7, 5, 2106, { gain: 0.55 });
  const seepN = fbm(S, 14, 4, 2107, { periodY: 3, gain: 0.6 }); // broad damp tide marks

  const cracks = branchingPaths(rng, S, 5, { steps: 30, stepLen: 16, wander: 0.7, branchChance: 0.1, width: 1.6 });
  const crackMask = drawMask(S, (ctx) =>
    tiled(ctx, S, () => {
      strokePaths(ctx, cracks, 3, 0.18);
      strokePaths(ctx, cracks, 1, 1);
    }),
  );

  // Formwork panel seams (staggered) + tie-rod holes
  const seamMask = drawMask(S, (ctx) =>
    tiled(ctx, S, () => {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(S, 0);
      ctx.moveTo(0, H);
      ctx.lineTo(S, H);
      ctx.moveTo(0, 0);
      ctx.lineTo(0, H);
      ctx.moveTo(H, H);
      ctx.lineTo(H, S);
      ctx.stroke();
    }),
  );
  const holeMask = drawMask(S, (ctx) => {
    ctx.fillStyle = '#fff';
    for (const [hx, hy] of [
      [0.25, 0.25],
      [0.75, 0.25],
      [0.25, 0.75],
      [0.75, 0.75],
    ]) {
      ctx.beginPath();
      ctx.arc(hx * S, hy * S, 7, 0, TAU);
      ctx.fill();
    }
  });

  const albedo = new Uint8ClampedArray(N * 4);
  const height = new Float32Array(N);
  const roughness = new Float32Array(N);

  for (let y = 0; y < S; y++) {
    // Run-off staining is heaviest directly below each horizontal seam.
    const below = 1 - (y % H) / H;
    const seamDrip = 0.3 + 0.7 * below * below;
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      const m = macro[i];
      const f = fine[i];
      const gm = grime[i];

      const pore = sstep(0.78, 0.9, pores[i]);
      const crack = crackMask[i];
      const seam = seamMask[i];
      const hole = holeMask[i];
      const gate = sstep(0.3, 0.65, gm);
      const wetStreak = sstep(0.5, 0.82, streak[i]) * seamDrip * gate;
      const seep = sstep(0.55, 0.85, seepN[i]) * (0.35 + gate * 0.65) * (1 - wetStreak);
      const dirt = sstep(0.5, 0.88, gm);
      const algae = sstep(0.66, 0.84, moss[i]) * (0.45 + f * 0.55);

      // --- albedo (deeper micro-contrast: stronger fine grain + pore cavities)
      const v = 108 + (m - 0.5) * 48 + (f - 0.5) * 38;
      let r = v;
      let g = v * 0.985;
      let b = v * 0.95;

      r = lerp(r, r * 0.74, dirt * 0.6);
      g = lerp(g, g * 0.7, dirt * 0.6);
      b = lerp(b, b * 0.62, dirt * 0.6);

      // narrow drip tracks + broad, softer damp seepage
      const streakMul = (1 - wetStreak * 0.42) * (1 - seep * 0.17);
      r *= streakMul;
      g *= streakMul;
      b *= streakMul;

      r = lerp(r, 54, algae * 0.55);
      g = lerp(g, 64, algae * 0.55);
      b = lerp(b, 40, algae * 0.55);

      const cavity = (1 - pore * 0.56) * (1 - crack * 0.7) * (1 - seam * 0.5) * (1 - hole * 0.78);
      albedo[j] = r * cavity;
      albedo[j + 1] = g * cavity;
      albedo[j + 2] = b * cavity;
      albedo[j + 3] = 255;

      // --- height
      height[i] = 0.5 + (m - 0.5) * 0.15 + (f - 0.5) * 0.22 - pore * 0.22 - seam * 0.3 - hole * 0.45 - crack * 0.5;

      // --- roughness
      let ro = 0.86 + (f - 0.5) * 0.12;
      ro = lerp(ro, 0.6, seep * 0.6);
      ro = lerp(ro, 0.48, wetStreak * 0.85);
      ro = lerp(ro, 0.92, algae * 0.7);
      ro = lerp(ro, 0.96, Math.max(pore, crack));
      roughness[i] = clamp01(ro);
    }
  }

  return finalizePBR('concrete', { size: S, albedo, height, roughness, normalStrength: 2.6, anisotropy });
}

/* -------------------------------------------------------------------------- */
/*  PBR set: dark urban brick (running bond)                                  */
/* -------------------------------------------------------------------------- */

function buildBrick(anisotropy) {
  const S = 1024;
  const N = S * S;
  const COLS = 8;
  const ROWS = 16;
  const BW = S / COLS;
  const BH = S / ROWS;
  const rng = createRng(0x0b21c4);

  const edgeN = fbm(S, 64, 3, 3101);
  const surf = fbm(S, 128, 4, 3102, { gain: 0.65 });
  const macro = fbm(S, 3, 5, 3103);
  const chip = fbm(S, 24, 4, 3104);
  const drip = fbm(S, 44, 3, 3105, { periodY: 2, gain: 0.55 });
  const speck = fbm(S, 512, 1, 3106);
  const seepN = fbm(S, 12, 4, 3107, { periodY: 3, gain: 0.6 }); // broad damp patches wicking down the wall

  const tone = new Float32Array(ROWS * COLS);
  const kind = new Float32Array(ROWS * COLS);
  const proud = new Float32Array(ROWS * COLS);
  for (let k = 0; k < tone.length; k++) {
    tone[k] = rng();
    kind[k] = rng();
    proud[k] = rng();
  }

  const albedo = new Uint8ClampedArray(N * 4);
  const height = new Float32Array(N);
  const roughness = new Float32Array(N);

  for (let y = 0; y < S; y++) {
    const row = Math.min(ROWS - 1, Math.floor(y / BH));
    const lv = y - row * BH;
    const offset = row & 1 ? BW * 0.5 : 0;
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      let xx = x + offset;
      if (xx >= S) xx -= S;
      const col = Math.min(COLS - 1, Math.floor(xx / BW));
      const lu = xx - col * BW;
      const id = row * COLS + col;

      const sf = surf[i];
      const mc = macro[i];

      // Distance to the brick edge, roughened and chipped by noise
      let d = Math.min(lu, BW - lu, lv, BH - lv);
      d += (edgeN[i] - 0.5) * 7 - sstep(0.7, 0.86, chip[i]) * 9;
      const face = sstep(3.5, 8.5, d);

      const soot = sstep(0.4, 0.9, mc);
      const gate = sstep(0.35, 0.7, mc);
      const wet = sstep(0.58, 0.88, drip[i]) * gate;
      const seep = sstep(0.56, 0.86, seepN[i]) * (0.3 + gate * 0.7) * (1 - wet);

      // --- brick face colour
      const t = tone[id];
      const k = kind[id];
      let br;
      let bg;
      let bb;
      if (k < 0.16) {
        br = 50 + t * 14; // over-fired clinker
        bg = 40 + t * 10;
        bb = 40 + t * 10;
      } else if (k < 0.3) {
        br = 84 + t * 16; // purple-brown
        bg = 50 + t * 10;
        bb = 52 + t * 12;
      } else {
        br = 92 + t * 34; // red-brown
        bg = 44 + t * 16;
        bb = 34 + t * 10;
      }
      const shade = (0.76 + sf * 0.48) * (speck[i] > 0.9 ? 0.72 : 1); // deeper fired-clay micro-contrast
      br *= shade;
      bg *= shade;
      bb *= shade;

      // --- mortar colour
      const mv = 56 + sf * 32;

      // soot, narrow run-off tracks, and broad damp seepage (porous clay darkens when wet)
      const grimeMul = (1 - soot * 0.42) * (1 - wet * 0.34) * (1 - seep * 0.2);
      albedo[j] = lerp(mv, br, face) * grimeMul;
      albedo[j + 1] = lerp(mv * 0.97, bg, face) * grimeMul;
      albedo[j + 2] = lerp(mv * 0.93, bb, face) * grimeMul;
      albedo[j + 3] = 255;

      // --- height
      const brickH = 0.6 + (sf - 0.5) * 0.22 + proud[id] * 0.08;
      const mortarH = 0.28 + sf * 0.08;
      height[i] = lerp(mortarH, brickH, face);

      // --- roughness
      let ro = lerp(0.95, 0.84 + (sf - 0.5) * 0.12, face);
      ro = lerp(ro, 0.56, seep * 0.6);
      ro = lerp(ro, 0.4, wet * 0.85);
      roughness[i] = clamp01(ro);
    }
  }

  return finalizePBR('brick', { size: S, albedo, height, roughness, normalStrength: 2.0, anisotropy });
}

/* -------------------------------------------------------------------------- */
/*  PBR set: corroded vehicle metal                                           */
/* -------------------------------------------------------------------------- */

function buildRustMetal(anisotropy) {
  const S = 512;
  const N = S * S;
  const rng = createRng(0x0257ed);

  const rustN = fbm(S, 3, 6, 4101, { gain: 0.55 });
  const detail = fbm(S, 64, 4, 4102, { gain: 0.65 });
  const hue = fbm(S, 8, 5, 4103);
  const pit = fbm(S, 256, 2, 4104, { gain: 0.8 });
  const drip = fbm(S, 36, 3, 4105, { periodY: 2, gain: 0.55 });
  const paintVar = fbm(S, 5, 4, 4106);

  const scratches = scratchPaths(rng, S, 42, { alongBias: 0.55, alongAngle: 0.08, minLen: 10, maxLen: 170, width: 1.1 });
  const scratchMask = drawMask(S, (ctx) => tiled(ctx, S, () => strokePaths(ctx, scratches, 1, 1)));

  const albedo = new Uint8ClampedArray(N * 4);
  const height = new Float32Array(N);
  const roughness = new Float32Array(N);
  const metalness = new Float32Array(N);

  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const dt = detail[i];
    const pv = paintVar[i];
    const pt = pit[i];
    const rv = rustN[i] + (dt - 0.5) * 0.16;

    const rust = sstep(0.5, 0.58, rv);
    const blister = sstep(0.4, 0.5, rv) * (1 - rust); // paint bubbling ahead of the corrosion front
    const stainAmt = sstep(0.5, 0.88, drip[i]) * sstep(0.34, 0.5, rv) * (1 - rust);
    const scratch = scratchMask[i] * (1 - rust);

    // --- faded, chalky paint
    const pm = 0.84 + pv * 0.3;
    let r = 128 * pm;
    let g = 134 * pm;
    let b = 130 * pm;

    // rust bleed streaking down the paint
    r = lerp(r, 124, stainAmt * 0.6);
    g = lerp(g, 70, stainAmt * 0.6);
    b = lerp(b, 36, stainAmt * 0.6);

    // bare steel in scratches
    r = lerp(r, 160, scratch * 0.85);
    g = lerp(g, 162, scratch * 0.85);
    b = lerp(b, 164, scratch * 0.85);

    // --- rust: dark oxide → orange → ochre bloom
    const h = hue[i];
    let rr;
    let rg;
    let rb;
    if (h < 0.5) {
      const t = h * 2;
      rr = lerp(58, 132, t);
      rg = lerp(30, 64, t);
      rb = lerp(18, 26, t);
    } else {
      const t = (h - 0.5) * 2;
      rr = lerp(132, 172, t);
      rg = lerp(64, 104, t);
      rb = lerp(26, 46, t);
    }
    const pitMul = 0.72 + pt * 0.5;
    albedo[j] = lerp(r, rr * pitMul, rust);
    albedo[j + 1] = lerp(g, rg * pitMul, rust);
    albedo[j + 2] = lerp(b, rb * pitMul, rust);
    albedo[j + 3] = 255;

    // --- height: paint film sits proud of pitted rust
    const paintH = 0.6 + blister * dt * 0.14 - scratch * 0.12 + (pv - 0.5) * 0.04;
    const rustH = 0.44 + (pt - 0.5) * 0.3 + (dt - 0.5) * 0.15;
    height[i] = lerp(paintH, rustH, rust);

    // --- roughness / metalness
    let ro = 0.42 + (pv - 0.5) * 0.16 + blister * 0.1;
    ro = lerp(ro, 0.62, stainAmt * 0.7);
    ro = lerp(ro, 0.36, scratch);
    roughness[i] = clamp01(lerp(ro, 0.9 + (pt - 0.5) * 0.12, rust));

    const me = lerp(0.3, 1.0, scratch);
    metalness[i] = clamp01(lerp(me, 0.04, Math.max(rust, stainAmt * 0.5)));
  }

  return finalizePBR('rustMetal', { size: S, albedo, height, roughness, metalness, normalStrength: 2.0, anisotropy });
}

/* -------------------------------------------------------------------------- */
/*  PBR set: necrotic zombie skin                                             */
/* -------------------------------------------------------------------------- */

function buildZombieSkin(anisotropy) {
  const S = 512;
  const N = S * S;
  const rng = createRng(0x0dead51);

  const blotch = fbm(S, 4, 5, 5101);
  const livor = fbm(S, 6, 5, 5102);
  const necro = fbm(S, 5, 6, 5103, { gain: 0.55 });
  const pore = fbm(S, 128, 3, 5104, { gain: 0.7 });
  const wrinkle = fbm(S, 10, 4, 5105, { periodY: 80 });
  const stainN = fbm(S, 7, 5, 5106, { gain: 0.58 }); // dried blood smears
  const dampN = fbm(S, 5, 4, 5107); // clammy rain-wet patches

  const veins = branchingPaths(rng, S, 9, { steps: 26, stepLen: 13, wander: 0.75, branchChance: 0.2, width: 2.2, depth: 3 });
  const veinMask = drawMask(S, (ctx) =>
    tiled(ctx, S, () => {
      strokePaths(ctx, veins, 3.4, 0.32);
      strokePaths(ctx, veins, 1, 0.9);
    }),
  );

  // Open wounds + claw rakes
  const wounds = raggedBlobs(rng, S, 6, { minLen: 22, maxLen: 66, minWidth: 6, maxWidth: 19, jag: 0.6 });
  const claws = [];
  for (let c = 0; c < 2; c++) {
    const bx = rng() * S;
    const by = rng() * S;
    const angle = rng() * TAU;
    const len = 90 + rng() * 60;
    const bend = (rng() - 0.5) * 0.5;
    for (let k = -1; k <= 1; k++) {
      const pts = [];
      const ox = -Math.sin(angle) * k * 12;
      const oy = Math.cos(angle) * k * 12;
      const start = rng() * 0.15;
      for (let s = 0; s <= 6; s++) {
        const t = start + (s / 6) * (1 - start);
        const a = angle + bend * t;
        pts.push([bx + ox + Math.cos(a) * len * t, by + oy + Math.sin(a) * len * t]);
      }
      claws.push({ pts, width: 2.6 + rng() * 1.4 });
    }
  }
  const woundMask = drawMask(S, (ctx) =>
    tiled(ctx, S, () => {
      fillPolys(ctx, wounds);
      strokePaths(ctx, claws, 1, 1);
    }),
  );
  const woundSoft = blurField(woundMask, S, 3);
  const bruise = blurField(woundMask, S, 14);

  const albedo = new Uint8ClampedArray(N * 4);
  const height = new Float32Array(N);
  const roughness = new Float32Array(N);

  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const po = pore[i];
    const bl = blotch[i];

    const sallow = sstep(0.5, 0.8, bl) * 0.5;
    const pale = sstep(0.5, 0.2, bl) * 0.4;
    const lv = sstep(0.52, 0.72, livor[i]) * 0.6;
    const ne = sstep(0.66, 0.8, necro[i] + (po - 0.5) * 0.1);
    const vein = veinMask[i] * (1 - ne);
    const ws = woundSoft[i];
    const raw = sstep(0.12, 0.6, ws);
    const core = sstep(0.55, 0.95, ws);
    const halo = clamp01(bruise[i] * 2.2) * (1 - raw);
    const stain = sstep(0.6, 0.78, stainN[i] + (po - 0.5) * 0.12) * (1 - raw);
    const dampSkin = sstep(0.62, 0.8, dampN[i]) * (1 - ne);

    // --- albedo: decayed olive-slate base (kept dark so a close flashlight cannot clip it)
    let r = 102;
    let g = 108;
    let b = 92;
    r = lerp(r, 92, sallow);
    g = lerp(g, 98, sallow);
    b = lerp(b, 64, sallow);
    r = lerp(r, 120, pale);
    g = lerp(g, 124, pale);
    b = lerp(b, 120, pale);
    // livor mortis pooling (bruised violet mottling)
    r = lerp(r, 78, lv * 1.15);
    g = lerp(g, 54, lv * 1.15);
    b = lerp(b, 72, lv * 1.15);
    // dry black necrosis
    r = lerp(r, 34, ne * 0.9);
    g = lerp(g, 31, ne * 0.9);
    b = lerp(b, 28, ne * 0.9);
    // dark sub-dermal veins
    r = lerp(r, 34, vein * 0.85);
    g = lerp(g, 40, vein * 0.85);
    b = lerp(b, 60, vein * 0.85);
    // dried blood smears
    r = lerp(r, 56, stain * 0.75);
    g = lerp(g, 20, stain * 0.75);
    b = lerp(b, 16, stain * 0.75);
    // bruised halo around trauma
    r = lerp(r, 90, halo * 0.7);
    g = lerp(g, 42, halo * 0.7);
    b = lerp(b, 50, halo * 0.7);
    // raw flesh rim → deep clotted core
    r = lerp(r, lerp(128, 46, core), raw);
    g = lerp(g, lerp(26, 6, core), raw);
    b = lerp(b, lerp(22, 8, core), raw);

    const poreMul = 0.9 + po * 0.2;
    albedo[j] = r * poreMul;
    albedo[j + 1] = g * poreMul;
    albedo[j + 2] = b * poreMul;
    albedo[j + 3] = 255;

    // --- height: raised veins + swollen wound lips, sunken wound beds
    const lip = raw * (1 - core);
    height[i] = 0.5 + (po - 0.5) * 0.18 + (wrinkle[i] - 0.5) * 0.12 + vein * 0.07 - ne * 0.06 + lip * 0.1 - core * 0.32;

    // --- roughness: dry dead skin (~0.72-0.85), damp patches, matte dried blood, wet wounds
    let ro = 0.785 + (po - 0.5) * 0.13;
    ro = lerp(ro, 0.5, dampSkin * 0.8);
    ro = lerp(ro, 0.86, stain * 0.6);
    ro = lerp(ro, 0.92, ne);
    ro = lerp(ro, 0.34, raw);
    roughness[i] = clamp01(ro);
  }

  return finalizePBR('zombieSkin', { size: S, albedo, height, roughness, normalStrength: 2.4, anisotropy });
}

/* -------------------------------------------------------------------------- */
/*  PBR set: torn, bloodstained twill cloth                                   */
/* -------------------------------------------------------------------------- */

function buildZombieCloth(anisotropy) {
  const S = 512;
  const N = S * S;
  const THREADS = 128; // 4px per thread, divisible by the 4-thread twill repeat
  const rng = createRng(0x0c107e);

  const dirt = fbm(S, 4, 5, 6101);
  const bloodN = fbm(S, 3, 5, 6102, { gain: 0.55 });
  const fuzz = fbm(S, 256, 2, 6103, { gain: 0.8 });
  const fold = fbm(S, 5, 3, 6104);
  const fray = fbm(S, 64, 3, 6105);

  const tears = raggedBlobs(rng, S, 5, { minLen: 38, maxLen: 104, minWidth: 3, maxWidth: 9, jag: 0.8 });
  const holes = raggedBlobs(rng, S, 7, { minLen: 5, maxLen: 13, minWidth: 5, maxWidth: 12, jag: 0.7, segments: 14 });
  const tearMask = drawMask(S, (ctx) =>
    tiled(ctx, S, () => {
      fillPolys(ctx, tears);
      fillPolys(ctx, holes);
    }),
  );
  const tearSoft = blurField(tearMask, S, 2);

  // Arterial splatter: clustered droplets
  const drops = [];
  for (let c = 0; c < 4; c++) {
    const cx = rng() * S;
    const cy = rng() * S;
    const spread = 26 + rng() * 44;
    for (let k = 0; k < 34; k++) {
      const a = rng() * TAU;
      const d = Math.pow(rng(), 0.7) * spread * 2;
      drops.push([cx + Math.cos(a) * d, cy + Math.sin(a) * d, 1.2 + Math.pow(rng(), 2.2) * 9]);
    }
  }
  const splatMask = drawMask(S, (ctx) =>
    tiled(ctx, S, () => {
      ctx.fillStyle = '#fff';
      for (const [dx, dy, dr] of drops) {
        ctx.beginPath();
        ctx.arc(dx, dy, dr, 0, TAU);
        ctx.fill();
      }
    }),
  );

  const albedo = new Uint8ClampedArray(N * 4);
  const height = new Float32Array(N);
  const roughness = new Float32Array(N);

  for (let y = 0; y < S; y++) {
    const ty = (y * THREADS) / S;
    const iy = Math.floor(ty);
    const weft = Math.sin((ty - iy) * Math.PI);
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      const tx = (x * THREADS) / S;
      const ix = Math.floor(tx);
      const warp = Math.sin((tx - ix) * Math.PI);

      // 2/2 twill: diagonal ribs
      const over = ((ix - iy) & 3) < 2;
      const weave = over ? warp * 0.85 + weft * 0.15 : weft * 0.85 + warp * 0.15;

      const fz = fuzz[i];
      const fr = fray[i];
      const tear = sstep(0.42, 0.58, tearSoft[i] + (fr - 0.5) * 0.5);
      const fringe = sstep(0.1, 0.4, tearSoft[i]) * (1 - tear);
      const soak = sstep(0.6, 0.7, bloodN[i] + (fr - 0.5) * 0.08);
      const blood = Math.max(soak, splatMask[i]);
      const grime = sstep(0.45, 0.8, dirt[i]) * 0.6;

      // --- albedo: neutral grimy cloth (tint via material.color per zombie)
      const shade = (0.76 + weave * 0.32) * (0.85 + fz * 0.3) * (over ? 1 : 0.9);
      let r = 112 * shade;
      let g = 110 * shade;
      let b = 104 * shade;

      r = lerp(r, 62 * shade, grime);
      g = lerp(g, 52 * shade, grime);
      b = lerp(b, 40 * shade, grime);

      // dried-brown at the stain edge, darker where it soaked through
      const deep = sstep(0.68, 0.82, bloodN[i]);
      r = lerp(r, lerp(94, 56, deep) * (0.8 + weave * 0.3), blood * 0.9);
      g = lerp(g, lerp(18, 9, deep) * (0.8 + weave * 0.3), blood * 0.9);
      b = lerp(b, lerp(14, 9, deep) * (0.8 + weave * 0.3), blood * 0.9);

      // frayed pale threads around rips, void inside
      const frayAmt = fringe * sstep(0.45, 0.7, fr) * 0.6;
      r = lerp(r, 150, frayAmt);
      g = lerp(g, 146, frayAmt);
      b = lerp(b, 136, frayAmt);
      r = lerp(r, 10, tear);
      g = lerp(g, 8, tear);
      b = lerp(b, 8, tear);

      albedo[j] = r;
      albedo[j + 1] = g;
      albedo[j + 2] = b;
      albedo[j + 3] = 255;

      // --- height
      const h = 0.3 + fold[i] * 0.25 + weave * 0.3 + fringe * 0.06;
      height[i] = lerp(h, 0.05, tear);

      // --- roughness: dry cloth vs rain-wet blood
      let ro = 0.93 - fz * 0.05;
      ro = lerp(ro, 0.5, blood * 0.85);
      roughness[i] = clamp01(lerp(ro, 1.0, tear));
    }
  }

  return finalizePBR('zombieCloth', { size: S, albedo, height, roughness, normalStrength: 0.9, anisotropy });
}

/* -------------------------------------------------------------------------- */
/*  PBR set: brushed anodised gunmetal                                        */
/* -------------------------------------------------------------------------- */

function buildGunmetal(anisotropy) {
  const S = 512;
  const N = S * S;
  const rng = createRng(0x06a7e7a1);

  const brushA = fbm(S, 4, 3, 7101, { periodY: 256, gain: 0.7 }); // long streaks along U
  const brushB = fbm(S, 2, 2, 7102, { periodY: 512, gain: 0.6 }); // hairline brushing
  const smudge = fbm(S, 4, 5, 7103);
  const wearN = fbm(S, 6, 5, 7104, { gain: 0.6 });
  const speck = fbm(S, 256, 1, 7105);

  const scratches = scratchPaths(rng, S, 46, { alongBias: 0.72, alongAngle: 0, minLen: 10, maxLen: 190, width: 0.9 });
  const scratchMask = drawMask(S, (ctx) => tiled(ctx, S, () => strokePaths(ctx, scratches, 1, 1)));

  const albedo = new Uint8ClampedArray(N * 4);
  const height = new Float32Array(N);
  const roughness = new Float32Array(N);
  const metalness = new Float32Array(N);

  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const ba = brushA[i];
    const bb = brushB[i];
    const sm = smudge[i];
    const scratch = scratchMask[i];
    const worn = sstep(0.68, 0.86, wearN[i]);
    const dust = sstep(0.93, 0.99, speck[i]);

    // --- albedo: dark blue-grey anodising, holster wear to bare steel
    const v = 1 + (ba - 0.5) * 0.3 + (bb - 0.5) * 0.12 + (sm - 0.5) * 0.14;
    let r = 44 * v;
    let g = 47 * v;
    let b = 52 * v;
    r = lerp(r, 122 * v, worn * 0.55);
    g = lerp(g, 124 * v, worn * 0.55);
    b = lerp(b, 126 * v, worn * 0.55);
    r = lerp(r, 166, scratch * 0.8);
    g = lerp(g, 168, scratch * 0.8);
    b = lerp(b, 171, scratch * 0.8);
    r = lerp(r, 96, dust * 0.6);
    g = lerp(g, 90, dust * 0.6);
    b = lerp(b, 80, dust * 0.6);

    albedo[j] = r;
    albedo[j + 1] = g;
    albedo[j + 2] = b;
    albedo[j + 3] = 255;

    // --- height
    height[i] = 0.5 + (ba - 0.5) * 0.1 + (bb - 0.5) * 0.06 - scratch * 0.2;

    // --- roughness / metalness
    let ro = 0.34 + (ba - 0.5) * 0.2 + (sm - 0.5) * 0.12;
    ro = lerp(ro, 0.27, worn * 0.7);
    ro = lerp(ro, 0.2, scratch);
    ro = lerp(ro, 0.8, dust);
    roughness[i] = Math.max(0.12, clamp01(ro));

    let me = lerp(0.9, 1.0, Math.max(worn, scratch));
    me = lerp(me, 0.4, dust);
    metalness[i] = clamp01(me);
  }

  return finalizePBR('gunmetal', { size: S, albedo, height, roughness, metalness, normalStrength: 1.4, anisotropy });
}

/* -------------------------------------------------------------------------- */
/*  PBR set: knurled tactical polymer                                         */
/* -------------------------------------------------------------------------- */

function buildPolymer(anisotropy) {
  const S = 512;
  const N = S * S;
  const KNURL = 32; // diamond rows across the tile (integer → seamless)

  const micro = fbm(S, 256, 2, 8101, { gain: 0.8 });
  const wearN = fbm(S, 4, 5, 8102);
  const dustN = fbm(S, 6, 4, 8103);

  const albedo = new Uint8ClampedArray(N * 4);
  const height = new Float32Array(N);
  const roughness = new Float32Array(N);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;

      // Diamond checkering: intersection of two diagonal triangle waves → pyramids
      const du = ((x + y) * KNURL) / S;
      const dv = ((x - y) * KNURL) / S;
      const fu = du - Math.floor(du);
      const fv = dv - Math.floor(dv);
      const knurl = Math.min(1 - Math.abs(2 * fu - 1), 1 - Math.abs(2 * fv - 1));

      const mi = micro[i];
      const worn = sstep(0.58, 0.82, wearN[i]);
      const peak = sstep(0.5, 0.8, knurl);
      const recess = 1 - sstep(0.05, 0.4, knurl);
      const dust = recess * sstep(0.5, 0.8, dustN[i]);

      // --- height: grip pyramids, flattened where handled
      let h = 0.25 + knurl * 0.6 + (mi - 0.5) * 0.08;
      h = Math.min(h, lerp(1, 0.62, worn));
      height[i] = h;

      // --- albedo: charcoal polymer, groove occlusion, burnished peaks, tan grit in recesses
      const shade = (0.78 + knurl * 0.36) * (0.92 + mi * 0.16);
      let r = 36 * shade;
      let g = 37 * shade;
      let b = 38 * shade;
      const polish = worn * peak;
      r += polish * 16;
      g += polish * 16;
      b += polish * 17;
      r = lerp(r, 92, dust * 0.35);
      g = lerp(g, 84, dust * 0.35);
      b = lerp(b, 70, dust * 0.35);

      albedo[j] = r;
      albedo[j + 1] = g;
      albedo[j + 2] = b;
      albedo[j + 3] = 255;

      // --- roughness
      let ro = 0.68 + (mi - 0.5) * 0.1;
      ro = lerp(ro, 0.4, polish);
      ro = lerp(ro, 0.9, dust);
      roughness[i] = clamp01(ro);
    }
  }

  return finalizePBR('polymer', { size: S, albedo, height, roughness, normalStrength: 1.4, anisotropy });
}

/* -------------------------------------------------------------------------- */
/*  Single-map assets                                                         */
/* -------------------------------------------------------------------------- */

/** LED reflector beam profile: hotspot, corona, spill, reflector rim + faint machining rings. */
function buildFlashlightCookie() {
  const S = 512;
  const c = (S - 1) / 2;
  const mottle = fbm(S, 6, 4, 9101);
  const dust = fbm(S, 180, 2, 9102, { gain: 0.8 });
  const rgba = new Uint8ClampedArray(S * S * 4);
  const encode = (v) => Math.pow(clamp01(v), 1 / 2.2) * 255;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      const dx = (x - c) / c;
      const dy = (y - c) / c;
      const r = Math.sqrt(dx * dx + dy * dy);
      const ang = Math.atan2(dy, dx);
      // slightly imperfect reflector
      const rr = r * (1 + 0.012 * Math.sin(ang * 6 + 0.7) + 0.008 * Math.sin(ang * 11 + 2.1));

      const hotspot = 0.45 * Math.exp(-(rr * rr) / (2 * 0.17 * 0.17));
      const corona = 0.44 * (1 - sstep(0.18, 0.78, rr));
      const spill = 0.14 * (1 - sstep(0.84, 0.95, rr));
      const rim = 0.07 * Math.exp(-((rr - 0.88) * (rr - 0.88)) / (2 * 0.018 * 0.018));
      const rings = 0.018 * Math.sin(rr * 74) * sstep(0.25, 0.5, rr) * (1 - sstep(0.8, 0.92, rr));
      const cutoff = 1 - sstep(0.93, 0.985, rr);

      let I = (hotspot + corona + spill + rim + rings) * cutoff;
      I *= 0.93 + mottle[i] * 0.14;
      if (dust[i] > 0.9) I *= 1 - (dust[i] - 0.9) * 2.5; // lens specks
      I *= 1 - 0.1 * Math.exp(-(rr * rr) / (2 * 0.035 * 0.035)); // LED die shadow

      // cool-white core, warmer corona, faint blue fringe at the bezel
      const warm = sstep(0.1, 0.7, rr);
      rgba[j] = encode(I);
      rgba[j + 1] = encode(I * lerp(0.985, 0.93, warm));
      rgba[j + 2] = encode(I * lerp(0.97, 0.8, warm) + rim * cutoff * 0.5);
      rgba[j + 3] = 255;
    }
  }

  return canvasTexture(rgbaToCanvas(rgba, S, S), { name: 'flashlightCookie', srgb: true, repeat: false, anisotropy: 1 });
}

/** Metaball blood splat: pooled core, lobes, radial cast-off streaks and fine mist. */
function buildBloodDecal() {
  const S = 512;
  const N = S * S;
  const rng = createRng(0x0b100d);
  const field = new Float32Array(N);
  const clot = fbm(S, 24, 4, 9201, { gain: 0.6 });

  // Wyvill kernel; a lone blob's iso-surface (0.3) lands at ~`radius`.
  const addBlob = (cx, cy, radius) => {
    const R = radius / 0.575;
    const R2 = R * R;
    const x0 = Math.max(0, Math.floor(cx - R));
    const x1 = Math.min(S - 1, Math.ceil(cx + R));
    const y0 = Math.max(0, Math.floor(cy - R));
    const y1 = Math.min(S - 1, Math.ceil(cy + R));
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 >= R2) continue;
        const t = 1 - d2 / R2;
        field[y * S + x] += t * t * t;
      }
    }
  };

  const cx = S / 2 + (rng() - 0.5) * 20;
  const cy = S / 2 + (rng() - 0.5) * 20;

  for (let k = 0; k < 7; k++) {
    const a = rng() * TAU;
    const d = rng() * 40;
    addBlob(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 34 + rng() * 24);
  }
  for (let k = 0; k < 11; k++) {
    const a = rng() * TAU;
    const d = 50 + rng() * 46;
    addBlob(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 13 + rng() * 15);
  }
  for (let k = 0; k < 17; k++) {
    const a = rng() * TAU;
    const count = 5 + Math.floor(rng() * 5);
    let d = 58 + rng() * 30;
    let rad = 6 + rng() * 4.5;
    for (let s = 0; s < count && d < 232; s++) {
      const wobble = (rng() - 0.5) * 0.05;
      addBlob(cx + Math.cos(a + wobble) * d, cy + Math.sin(a + wobble) * d, rad);
      d += rad * (1.3 + s * 0.55 + rng() * 0.8);
      rad *= 0.74 + rng() * 0.14;
      if (rad < 1.3) break;
    }
  }
  for (let k = 0; k < 95; k++) {
    const a = rng() * TAU;
    const d = 64 + Math.pow(rng(), 0.8) * 168;
    addBlob(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 1.2 + rng() * rng() * 2.6);
  }

  const rgba = new Uint8ClampedArray(N * 4);
  const half = S / 2;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      const f = field[i];
      const cover = sstep(0.26, 0.36, f);
      if (cover <= 0) continue;

      const thick = clamp01((f - 0.3) / 1.6);
      const rimDry = sstep(0.3, 0.42, f) * (1 - sstep(0.42, 0.75, f)); // darker dried edge
      const n = 0.84 + clot[i] * 0.32;
      const shade = n * (1 - rimDry * 0.3);
      const edgeFade = 1 - sstep(0.44, 0.5, Math.hypot(x - half, y - half) / S);

      rgba[j] = lerp(118, 54, thick) * shade;
      rgba[j + 1] = lerp(10, 3, thick) * shade;
      rgba[j + 2] = lerp(12, 5, thick) * shade;
      rgba[j + 3] = cover * lerp(0.78, 0.97, thick) * edgeFade * 255;
    }
  }

  return canvasTexture(rgbaToCanvas(rgba, S, S), { name: 'bloodDecal', srgb: true, repeat: false, anisotropy: 1 });
}

/** Soft billowing smoke sprite (alpha-shaped by turbulence). */
function buildSmokePuff() {
  const S = 256;
  const c = (S - 1) / 2;
  const billow = fbm(S, 4, 5, 9301, { gain: 0.55 });
  const wisps = fbm(S, 9, 4, 9302);
  const rgba = new Uint8ClampedArray(S * S * 4);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = i * 4;
      const dx = (x - c) / c;
      const dy = (y - c) / c;
      const r2 = dx * dx + dy * dy;
      const body = (1 - r2) * (0.35 + billow[i] * 0.9) - 0.18;
      const alpha = sstep(0.0, 0.55, body) * (1 - sstep(0.8, 1.0, r2));
      if (alpha <= 0) continue;

      // lit from above, denser/darker toward the core underside
      const shade = 196 + wisps[i] * 44 - dy * 14;
      rgba[j] = shade;
      rgba[j + 1] = shade;
      rgba[j + 2] = shade * 1.015;
      rgba[j + 3] = alpha * 235;
    }
  }

  return canvasTexture(rgbaToCanvas(rgba, S, S), { name: 'smokePuff', srgb: true, repeat: false, anisotropy: 1 });
}

/** Vertical motion-blurred rain streak: thin fading tail (top) → brighter, wider head (bottom). */
function buildRainDrop() {
  const W = 64;
  const H = 256;
  const rgba = new Uint8ClampedArray(W * H * 4);

  for (let y = 0; y < H; y++) {
    const v = y / (H - 1);
    const along = sstep(0.0, 0.55, v) * (1 - sstep(0.93, 1.0, v));
    const width = lerp(0.16, 0.4, v);
    for (let x = 0; x < W; x++) {
      const j = (y * W + x) * 4;
      const u = ((x + 0.5) / W) * 2 - 1;
      const q = u / width;
      const sheath = Math.exp(-q * q * 3) * along * (0.5 + 0.5 * v);
      const qc = u / (width * 0.3);
      const core = Math.exp(-qc * qc) * 0.45 * along;
      const alpha = clamp01(sheath * 0.7 + core) * (1 - sstep(0.75, 1.0, Math.abs(u)));

      rgba[j] = 204 + core * 90;
      rgba[j + 1] = 219 + core * 70;
      rgba[j + 2] = 236 + core * 40;
      rgba[j + 3] = alpha * 255;
    }
  }

  return canvasTexture(rgbaToCanvas(rgba, W, H), { name: 'rainDrop', srgb: true, repeat: false, anisotropy: 1 });
}

/* -------------------------------------------------------------------------- */
/*  Photographic surface upgrade (./textures/*.jpg)                           */
/* -------------------------------------------------------------------------- */

const PHOTO_BASE = './textures/';
const PHOTO_TIMEOUT_MS = 20000;

/**
 * Per-surface calibration. `surface(o, r, g, b, t, i, aux)` receives the photo pixel (0..255),
 * its contrast-normalised luminance `t` (0..1) and fills:
 *   o.rough (0..1), o.metal (0..1), o.dark (albedo multiplier), o.flat (0..1 height flattening).
 * Optional `microContrast` (0..1) adds hue-preserving local contrast to the photo albedo.
 */
const PHOTO_SPECS = [
  {
    key: 'asphalt',
    file: 'asphalt.jpg',
    normalStrength: 1.8,
    // Multi-scale rain basins; same seeds as the procedural fields so puddles + halos stay put on swap.
    prepare: (S) => ({
      pool: fbm(S, 3, 4, 1102, { gain: 0.42 }),
      mid: fbm(S, 11, 3, 1107, { gain: 0.55 }),
      fine: fbm(S, 48, 2, 1108),
      ring: fbm(S, 7, 5, ASPHALT_RING_SEED, { gain: 0.58 }),
    }),
    surface(o, r, g, b, t, i, aux) {
      // Water collects in the broad basins, with ragged organic shorelines and in dark low cracks.
      const fine = aux.fine[i];
      const pv = aux.pool[i] * 0.8 + aux.mid[i] * 0.2 + (fine - 0.5) * 0.035 + (0.5 - t) * 0.06;
      const wet = asphaltWetness(pv, aux.ring[i], fine, 0.585);
      let ro = lerp(0.9, 0.78, t); // weathered blacktop: dark cracks roughest → worn pale aggregate
      ro = lerp(ro, wet.rough, wet.damp); // capillary halo: 0.45 fringe → 0.28 shoreline
      o.rough = lerp(ro, PUDDLE_ROUGHNESS, wet.puddle); // standing water = mirror
      o.dark = 1 - wet.darken; // porosity darkening, up to 48% under water
      o.flat = lerp(wet.damp * 0.2, 1, wet.puddle); // water film part-fills the micro-relief
    },
  },
  {
    key: 'concrete',
    file: 'concrete.jpg',
    normalStrength: 1.5,
    microContrast: 0.4,
    // Same seeds as the procedural run-off fields.
    prepare: (S) => ({
      streak: fbm(S, 56, 3, 2104, { periodY: 2, gain: 0.55 }),
      mask: fbm(S, 3, 5, 2105),
      seep: fbm(S, 14, 4, 2107, { periodY: 3, gain: 0.6 }),
    }),
    surface(o, r, g, b, t, i, aux) {
      const gate = sstep(0.3, 0.65, aux.mask[i]);
      const runoff = sstep(0.5, 0.84, aux.streak[i]) * gate; // narrow drip tracks
      const seep = sstep(0.55, 0.85, aux.seep[i]) * (0.35 + gate * 0.65); // broad damp tide marks
      const dampAmt = clamp01(runoff * 0.75 + seep * 0.45);
      // dark rain streaks are damp/glossier, pale faces chalk-dry
      o.rough = lerp(0.8 + (t - 0.5) * 0.24, 0.5, dampAmt * 0.7);
      o.dark = 1 - dampAmt * 0.2;
    },
  },
  {
    key: 'brick',
    file: 'brick.jpg',
    normalStrength: 2.0,
    microContrast: 0.35,
    prepare: (S) => ({
      drip: fbm(S, 44, 3, 3105, { periodY: 2, gain: 0.55 }),
      mask: fbm(S, 3, 5, 3103),
      seep: fbm(S, 12, 4, 3107, { periodY: 3, gain: 0.6 }),
    }),
    surface(o, r, g, b, t, i, aux) {
      const gate = sstep(0.35, 0.7, aux.mask[i]);
      const runoff = sstep(0.58, 0.88, aux.drip[i]) * gate;
      const seep = sstep(0.56, 0.86, aux.seep[i]) * (0.3 + gate * 0.7);
      const dampAmt = clamp01(runoff * 0.8 + seep * 0.4);
      // sooty recesses rough, rain-washed faces slightly smoother, damp clay darker + glossier
      o.rough = lerp(0.84 - (t - 0.5) * 0.16, 0.46, dampAmt * 0.7);
      o.dark = 1 - dampAmt * 0.22;
    },
  },
  {
    key: 'rustMetal',
    file: 'rust_metal.jpg',
    normalStrength: 1.6,
    surface(o, r, g, b, t) {
      const rust = sstep(0.12, 0.42, (r - b) / Math.max(r, g, b, 1)); // warm hue = oxide
      o.rough = lerp(0.52 - (t - 0.5) * 0.2, 0.9 - (t - 0.5) * 0.1, rust);
      o.metal = lerp(0.5, 0.04, rust);
    },
  },
  {
    key: 'zombieSkin',
    file: 'zombie_skin.jpg',
    normalStrength: 1.6,
    surface(o, r, g, b, t) {
      const wetRed = sstep(0.28, 0.6, (r - Math.max(g, b)) / Math.max(r, 1)) * (1 - t * 0.5); // raw, wet flesh
      o.rough = lerp(0.76 - (t - 0.5) * 0.16, 0.38, wetRed * 0.7);
    },
  },
  {
    key: 'gunmetal',
    file: 'gunmetal.jpg',
    normalStrength: 0.7,
    surface(o, r, g, b, t) {
      o.rough = Math.max(0.14, 0.32 - (t - 0.5) * 0.22); // bright brushed wear is the smoothest
      o.metal = 0.88 + t * 0.12;
    },
  },
];

/** Resolves the decoded image, or `null` when offline / missing / timed out (never rejects). */
function loadPhoto(url) {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') {
      resolve(null);
      return;
    }
    const img = new Image();
    let settled = false;
    let timer = 0;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(value);
    };
    timer = setTimeout(() => finish(null), PHOTO_TIMEOUT_MS);
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => finish(img.naturalWidth > 0 ? img : null);
    img.onerror = () => finish(null);
    img.src = url;
  });
}

/** Copies `source` into the texture's existing canvas so already-bound materials update in place. */
function blitIntoTexture(texture, source) {
  const target = texture.image;
  target.getContext('2d').drawImage(source, 0, 0, target.width, target.height);
  texture.needsUpdate = true;
}

/**
 * Replaces a procedural PBR set with maps derived from a photograph:
 * albedo = photo, normal = Sobel of photo luminance, roughness/metalness = calibrated from the pixels.
 * All pixel work happens before any live texture is touched, so a failure leaves the procedural set intact.
 */
function applyPhotoToSet(set, img, spec) {
  const S = set.map.image.width;
  const N = S * S;

  const scratch = makeCanvas(S);
  const ctx = scratch.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, S, S);
  const image = ctx.getImageData(0, 0, S, S); // throws on a tainted canvas → caller keeps procedural
  const px = image.data;

  // Contrast-normalised luminance (±2.5σ → 0..1) so calibration is independent of photo exposure.
  const tone = new Float32Array(N);
  const microContrast = spec.microContrast > 0 ? spec.microContrast : 0;
  const lum = microContrast > 0 ? new Float32Array(N) : null; // raw luminance for the local-contrast pass
  let sum = 0;
  let sumSq = 0;
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const l = (px[j] * 0.2126 + px[j + 1] * 0.7152 + px[j + 2] * 0.0722) / 255;
    tone[i] = l;
    if (lum) lum[i] = l;
    sum += l;
    sumSq += l * l;
  }
  const lumBase = lum ? blurField(lum, S, 4) : null; // ~9px neighbourhood mean
  const mean = sum / N;
  const std = Math.max(0.02, Math.sqrt(Math.max(0, sumSq / N - mean * mean)));
  const inv = 1 / (std * 5);
  for (let i = 0; i < N; i++) tone[i] = clamp01(0.5 + (tone[i] - mean) * inv);

  // Height: crisp per-pixel detail with a touch of smoothing to keep JPEG noise out of the normals.
  const soft = blurField(tone, S, 1);
  const height = new Float32Array(N);
  const roughness = new Float32Array(N);
  const metalness = set.metalnessMap ? new Float32Array(N) : null;
  const aux = spec.prepare ? spec.prepare(S) : null;
  const o = { rough: 0.8, metal: 0, dark: 1, flat: 0 };

  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const t = tone[i];
    o.rough = 0.8;
    o.metal = 0;
    o.dark = 1;
    o.flat = 0;
    spec.surface(o, px[j], px[j + 1], px[j + 2], t, i, aux);

    let gain = o.dark;
    if (lumBase) {
      // Unsharp local contrast on luminance, applied as an RGB gain so hue is untouched.
      const l = lum[i];
      const boosted = (l + (l - lumBase[i]) * microContrast) / Math.max(l, 0.02);
      gain *= boosted < 0.55 ? 0.55 : boosted > 1.6 ? 1.6 : boosted;
    }
    if (gain !== 1) {
      px[j] *= gain;
      px[j + 1] *= gain;
      px[j + 2] *= gain;
    }
    px[j + 3] = 255;
    height[i] = lerp(t * 0.5 + soft[i] * 0.5, 0.42, o.flat);
    roughness[i] = clamp01(o.rough);
    if (metalness) metalness[i] = clamp01(o.metal);
  }

  ctx.putImageData(image, 0, 0);
  const normalCanvas = heightToNormalCanvas(height, S, spec.normalStrength);
  const roughnessCanvas = fieldToCanvas(roughness, S);
  const metalnessCanvas = metalness ? fieldToCanvas(metalness, S) : null;

  blitIntoTexture(set.map, scratch);
  blitIntoTexture(set.normalMap, normalCanvas);
  blitIntoTexture(set.roughnessMap, roughnessCanvas);
  if (metalnessCanvas) blitIntoTexture(set.metalnessMap, metalnessCanvas);
}

/** Kicks off all photographic upgrades; resolves `{ loaded, failed }` (never rejects). */
function upgradeWithPhotos(library) {
  const jobs = PHOTO_SPECS.map(async (spec) => {
    const img = await loadPhoto(PHOTO_BASE + spec.file);
    if (!img) {
      console.warn(`[DEADFALL] ${spec.file} unavailable — keeping procedural ${spec.key}.`);
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 0)); // one surface per task: no single long stall
    try {
      applyPhotoToSet(library[spec.key], img, spec);
      return true;
    } catch (err) {
      console.warn(`[DEADFALL] Photographic ${spec.key} upgrade failed — keeping procedural maps.`, err);
      return false;
    }
  });

  return Promise.all(jobs).then((results) => ({
    loaded: PHOTO_SPECS.filter((_, k) => results[k]).map((spec) => spec.key),
    failed: PHOTO_SPECS.filter((_, k) => !results[k]).map((spec) => spec.key),
  }));
}

/* -------------------------------------------------------------------------- */
/*  Public API                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Procedural maps are available synchronously; `ready` resolves once the six photographic
 * surfaces (asphalt, concrete, brick, rustMetal, zombieSkin, gunmetal) have been swapped into the
 * same texture objects (or have fallen back to procedural). It never rejects.
 *
 * @param {number} [maxAnisotropy=8]
 * @returns {{
 *   asphalt: object, concrete: object, brick: object, rustMetal: object,
 *   zombieSkin: object, zombieCloth: object, gunmetal: object, polymer: object,
 *   flashlightCookie: THREE.CanvasTexture, bloodDecal: THREE.CanvasTexture,
 *   smokePuff: THREE.CanvasTexture, rainDrop: THREE.CanvasTexture,
 *   ready: Promise<{ loaded: string[], failed: string[] }>
 * }}
 */
export function createTextureLibrary(maxAnisotropy = 8) {
  const anisotropy = Math.max(1, Math.min(16, Math.floor(Number(maxAnisotropy)) || 1));

  const library = {
    asphalt: buildAsphalt(anisotropy),
    concrete: buildConcrete(anisotropy),
    brick: buildBrick(anisotropy),
    rustMetal: buildRustMetal(anisotropy),
    zombieSkin: buildZombieSkin(anisotropy),
    zombieCloth: buildZombieCloth(anisotropy),
    gunmetal: buildGunmetal(anisotropy),
    polymer: buildPolymer(anisotropy),
    flashlightCookie: buildFlashlightCookie(),
    bloodDecal: buildBloodDecal(),
    smokePuff: buildSmokePuff(),
    rainDrop: buildRainDrop(),
  };

  library.ready = upgradeWithPhotos(library);
  return library;
}
