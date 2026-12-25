// DEADFALL — first-person weapon system
// Six rigged viewmodels (M9A3 / MP7A2 / MK18 / M870 / M249 / M110), weapon
// ownership for the armory buy menu, ballistics, recoil, reloads, muzzle FX,
// brass physics and throwables (frag grenades + road flares).
import * as THREE from 'three/webgpu';

// ---------------------------------------------------------------------------
// Public weapon configuration
// ---------------------------------------------------------------------------
export const WEAPON_CONFIGS = {
  m9: {
    id: 'm9', index: 0, slot: 1, name: 'M9A3 TACTICAL', category: 'sidearm',
    starter: true, price: 0,
    description: 'Standard-issue 9mm sidearm. Fast draw, tight sights, always on your hip.',
    auto: false, rpm: 450, fireInterval: 60 / 450,
    damage: 38, headshotMultiplier: 2.6, pellets: 1, range: 90,
    magSize: 15, reserveStart: 90, reserveMax: 150,
    reloadTime: 1.45, shellReload: false,
    spreadHip: 0.011, spreadAds: 0.002, spreadMove: 0.008,
    spreadKick: 0.007, spreadMax: 0.045, spreadRecovery: 0.07,
    recoilPitch: 0.021, recoilYaw: 0.008,
    kickBack: 0.022, kickRot: 0.085,
    adsFovScale: 0.86, adsSpeed: 17,
    flashIntensity: 26, flashScale: 0.17,
  },
  mp7: {
    id: 'mp7', index: 1, slot: 2, name: 'MP7A2 PDW', category: 'smg',
    starter: false, price: 850,
    description: 'Suppressed 4.6mm PDW. Blistering fire rate and a 40-round mag for close-quarters hordes.',
    auto: true, rpm: 920, fireInterval: 60 / 920,
    damage: 24, headshotMultiplier: 2.2, pellets: 1, range: 85,
    magSize: 40, reserveStart: 200, reserveMax: 320,
    reloadTime: 1.75, shellReload: false,
    spreadHip: 0.015, spreadAds: 0.0028, spreadMove: 0.009,
    spreadKick: 0.0032, spreadMax: 0.048, spreadRecovery: 0.095,
    recoilPitch: 0.0085, recoilYaw: 0.006,
    kickBack: 0.012, kickRot: 0.022,
    adsFovScale: 0.80, adsSpeed: 16,
    flashIntensity: 18, flashScale: 0.14, // suppressed
  },
  m4: {
    id: 'm4', index: 2, slot: 3, name: 'MK18 CARBINE', category: 'rifle',
    starter: true, price: 0,
    description: 'Short-barrel 5.56 carbine with holographic sight. The all-round workhorse.',
    auto: true, rpm: 760, fireInterval: 60 / 760,
    damage: 32, headshotMultiplier: 2.4, pellets: 1, range: 140,
    magSize: 30, reserveStart: 150, reserveMax: 240,
    reloadTime: 2.15, shellReload: false,
    spreadHip: 0.017, spreadAds: 0.0016, spreadMove: 0.012,
    spreadKick: 0.0042, spreadMax: 0.05, spreadRecovery: 0.085,
    recoilPitch: 0.0115, recoilYaw: 0.0065,
    kickBack: 0.016, kickRot: 0.028,
    adsFovScale: 0.72, adsSpeed: 13,
    flashIntensity: 34, flashScale: 0.24,
  },
  m870: {
    id: 'm870', index: 3, slot: 4, name: 'M870 BREACHER', category: 'shotgun',
    starter: false, price: 1100,
    description: 'Pump-action 12 gauge. Nine pellets of buckshot erase anything inside ten metres.',
    auto: false, rpm: 72, fireInterval: 60 / 72,
    damage: 22, headshotMultiplier: 1.9, pellets: 9, range: 42,
    magSize: 8, reserveStart: 32, reserveMax: 64,
    reloadTime: 0.48, shellReload: true, // reloadTime = seconds per shell
    spreadHip: 0.058, spreadAds: 0.042, spreadMove: 0.008,
    spreadKick: 0.012, spreadMax: 0.085, spreadRecovery: 0.06,
    recoilPitch: 0.058, recoilYaw: 0.016,
    kickBack: 0.06, kickRot: 0.16,
    adsFovScale: 0.84, adsSpeed: 11,
    flashIntensity: 48, flashScale: 0.34,
  },
  lmg: {
    id: 'lmg', index: 4, slot: 5, name: 'M249 SAW LMG', category: 'lmg',
    starter: false, price: 2400,
    description: 'Belt-fed 5.56 squad automatic. 100 rounds of sustained suppression; slow to aim and reload.',
    auto: true, rpm: 820, fireInterval: 60 / 820,
    damage: 34, headshotMultiplier: 2.2, pellets: 1, range: 135,
    magSize: 100, reserveStart: 200, reserveMax: 400,
    reloadTime: 3.1, shellReload: false,
    spreadHip: 0.024, spreadAds: 0.0035, spreadMove: 0.016,
    spreadKick: 0.0048, spreadMax: 0.068, spreadRecovery: 0.075,
    recoilPitch: 0.013, recoilYaw: 0.0085,
    kickBack: 0.020, kickRot: 0.032,
    adsFovScale: 0.76, adsSpeed: 9,
    flashIntensity: 42, flashScale: 0.28,
  },
  dmr: {
    id: 'dmr', index: 5, slot: 6, name: 'M110 SASS DMR', category: 'sniper',
    starter: false, price: 2100,
    description: 'Suppressed 7.62 semi-auto marksman rifle. Scoped, surgical, one round per skull.',
    auto: false, rpm: 190, fireInterval: 60 / 190,
    damage: 155, headshotMultiplier: 3.2, pellets: 1, range: 220,
    magSize: 20, reserveStart: 60, reserveMax: 120,
    reloadTime: 2.35, shellReload: false,
    spreadHip: 0.022, spreadAds: 0.0005, spreadMove: 0.014,
    spreadKick: 0.014, spreadMax: 0.055, spreadRecovery: 0.09,
    recoilPitch: 0.036, recoilYaw: 0.009,
    kickBack: 0.034, kickRot: 0.068,
    adsFovScale: 0.42, adsSpeed: 11,
    flashIntensity: 24, flashScale: 0.19, // suppressed
  },
};

// Slot order: keys 1..6. Index into this array === WEAPON_CONFIGS[id].index.
export const WEAPON_ORDER = ['m9', 'mp7', 'm4', 'm870', 'lmg', 'dmr'];
const STARTER_WEAPONS = ['m9', 'm4'];
const DEFAULT_WEAPON_INDEX = 2; // MK18 CARBINE in hand, M9A3 on the hip

// Viewmodel placement (camera space). ADS offsets put each sight axis on x=0,y=0.
const VIEW = {
  m9: { hip: [0.102, -0.098, -0.405], hipRot: [0.0, 0.11, 0.0], ads: [0, -0.052, -0.34] },
  mp7: { hip: [0.108, -0.125, -0.355], hipRot: [0.0, 0.08, 0.0], ads: [0, -0.098, -0.22] },
  m4: { hip: [0.115, -0.155, -0.285], hipRot: [0.0, 0.05, 0.0], ads: [0, -0.115, -0.175] },
  lmg: { hip: [0.128, -0.168, -0.305], hipRot: [0.0, 0.04, 0.0], ads: [0, -0.122, -0.175] },
  dmr: { hip: [0.118, -0.158, -0.290], hipRot: [0.0, 0.05, 0.0], ads: [0, -0.118, -0.135] },
  m870: { hip: [0.112, -0.146, -0.295], hipRot: [0.0, 0.05, 0.0], ads: [0, -0.0755, -0.245] },
};

const FRAG = { speed: 16.5, lift: 3.4, fuse: 2.6, radius: 7.5, damage: 340, bodyRadius: 0.05 };
const FLARE = { speed: 13.5, lift: 2.8, burn: 24, bodyRadius: 0.03, lightIntensity: 55, lightDistance: 26 };
const MAX_FRAGS = 4;
const MAX_FLARES = 4;
const GRAVITY = 15.5;
const ARENA_LIMIT = 37.5; // expanded 80 m Sector 07 arena
const BRASS_SCALE = { m9: 1, mp7: 1.3, m4: 2.2, lmg: 2.2, dmr: 2.7 };

// Magazine-reload choreography per weapon (m9 and m870 have bespoke poses).
// Offsets are in viewmodel space; `drop` terms scale with the magazine leaving the gun.
const RELOAD_POSE = {
  mp7: {
    dy: 0.012, dx: -0.02, seatY: 0.007, rz: -0.42, rx: 0.3, ry: 0.12, slap: 0.04,
    magX: 0, magY: -0.2, magZ: 0.057, magRx: 0, // straight mag leaves along the raked grip
    handX: 0, handY: -0.11, handDropY: -0.2, handZ: 0.185, handDropZ: 0.05,
  },
  m4: {
    dy: -0.02, dx: -0.025, seatY: 0.008, rz: -0.5, rx: 0.26, ry: 0.14, slap: 0.06,
    magX: 0, magY: -0.24, magZ: 0.02, magRx: 0.45,
    handX: 0, handY: -0.2, handDropY: -0.22, handZ: 0.165, handDropZ: 0.02,
  },
  lmg: {
    dy: -0.03, dx: -0.02, seatY: 0.012, rz: -0.38, rx: 0.22, ry: 0.16, slap: 0.09,
    magX: -0.05, magY: -0.28, magZ: 0, magRx: 0, // ammo box unhooks down and to the left
    handX: -0.03, handY: -0.1, handDropY: -0.26, handZ: 0.2, handDropZ: 0,
  },
  dmr: {
    dy: -0.018, dx: -0.025, seatY: 0.009, rz: -0.46, rx: 0.24, ry: 0.14, slap: 0.07,
    magX: 0, magY: -0.26, magZ: 0.02, magRx: 0.35,
    handX: 0, handY: -0.16, handDropY: -0.24, handZ: 0.19, handDropZ: 0.02,
  },
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const PI = Math.PI;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const ss = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));

function makeCanvasTexture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  draw(ctx, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeFlashTexture() {
  return makeCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    ctx.translate(s / 2, s / 2);
    ctx.globalCompositeOperation = 'lighter';
    const spikes = [1.0, 0.62, 0.9, 0.55, 0.96, 0.6, 0.84, 0.5];
    for (let i = 0; i < spikes.length; i++) {
      ctx.save();
      ctx.rotate((i / spikes.length) * PI * 2 + (i % 2) * 0.12);
      const len = spikes[i] * s * 0.48;
      const g = ctx.createLinearGradient(0, 0, len, 0);
      g.addColorStop(0, 'rgba(255,250,225,1)');
      g.addColorStop(0.3, 'rgba(255,196,96,0.85)');
      g.addColorStop(1, 'rgba(255,90,10,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.05);
      ctx.quadraticCurveTo(len * 0.4, -s * 0.018, len, 0);
      ctx.quadraticCurveTo(len * 0.4, s * 0.018, 0, s * 0.05);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    const core = ctx.createRadialGradient(0, 0, 0, 0, 0, s * 0.24);
    core.addColorStop(0, 'rgba(255,255,245,1)');
    core.addColorStop(0.35, 'rgba(255,214,130,0.8)');
    core.addColorStop(1, 'rgba(255,120,20,0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.24, 0, PI * 2);
    ctx.fill();
  });
}

function makeGlowTexture() {
  return makeCanvasTexture(128, (ctx, s) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,255,255,0.75)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.2)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });
}

function makeReticleTexture() {
  return makeCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    const c = s / 2;
    ctx.strokeStyle = '#fff';
    ctx.fillStyle = '#fff';
    ctx.shadowColor = '#fff';
    ctx.shadowBlur = 10;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(c, c, s * 0.33, 0, PI * 2);
    ctx.stroke();
    ctx.lineWidth = 6;
    for (let i = 0; i < 4; i++) {
      const a = (i * PI) / 2;
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(a) * s * 0.33, c + Math.sin(a) * s * 0.33);
      ctx.lineTo(c + Math.cos(a) * s * 0.43, c + Math.sin(a) * s * 0.43);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(c, c, s * 0.03, 0, PI * 2);
    ctx.fill();
  });
}

// ---------------------------------------------------------------------------
// Extra optic reticles: crisp red dot (MP7 micro sight) + mil-dot (M110 scope)
// ---------------------------------------------------------------------------
function makeRedDotTexture() {
  return makeCanvasTexture(128, (ctx, s) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    const c = s / 2;
    const halo = ctx.createRadialGradient(c, c, 0, c, c, s * 0.34);
    halo.addColorStop(0, 'rgba(255,255,255,0.55)');
    halo.addColorStop(0.35, 'rgba(255,255,255,0.14)');
    halo.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(c, c, s * 0.085, 0, PI * 2);
    ctx.fill();
  });
}

function makeMilDotTexture() {
  return makeCanvasTexture(512, (ctx, s) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    const c = s / 2;
    // Clip to the ocular so the square plane never pokes past the eyepiece.
    ctx.beginPath();
    ctx.arc(c, c, s * 0.49, 0, PI * 2);
    ctx.clip();
    ctx.strokeStyle = '#fff';
    ctx.fillStyle = '#fff';
    ctx.lineCap = 'butt';
    // Fine centre stadia
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(s * 0.04, c); ctx.lineTo(s * 0.96, c);
    ctx.moveTo(c, s * 0.04); ctx.lineTo(c, s * 0.96);
    ctx.stroke();
    // Heavy outer posts (left / right / bottom)
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.moveTo(0, c); ctx.lineTo(s * 0.2, c);
    ctx.moveTo(s, c); ctx.lineTo(s * 0.8, c);
    ctx.moveTo(c, s); ctx.lineTo(c, s * 0.8);
    ctx.stroke();
    // Mil dots, four per arm
    for (let k = 1; k <= 4; k++) {
      const d = k * s * 0.058;
      for (const [x, y] of [[c + d, c], [c - d, c], [c, c + d], [c, c - d]]) {
        ctx.beginPath();
        ctx.arc(x, y, s * 0.0085, 0, PI * 2);
        ctx.fill();
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Static geometry batching — each moving assembly collapses to one mesh per
// material so a detailed viewmodel costs only a handful of draw calls.
// ---------------------------------------------------------------------------
const _bm = new THREE.Matrix4();
const _bq = new THREE.Quaternion();
const _be = new THREE.Euler();
const _bp = new THREE.Vector3();
const _bs = new THREE.Vector3(1, 1, 1);
const _bUp = new THREE.Vector3(0, 1, 0);
const _bd = new THREE.Vector3();

function mergeGeometries(list) {
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  let o = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    uv.set(g.attributes.uv.array, o * 2);
    o += g.attributes.position.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  return out;
}

class PartBuilder {
  constructor() {
    this.buckets = new Map();
  }

  push(geo, mat, matrix) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    g.applyMatrix4(matrix);
    let list = this.buckets.get(mat);
    if (!list) this.buckets.set(mat, (list = []));
    list.push(g);
    return this;
  }

  place(geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) {
    _bq.setFromEuler(_be.set(rx, ry, rz));
    _bm.compose(_bp.set(x, y, z), _bq, _bs);
    return this.push(geo, mat, _bm);
  }

  box(mat, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) {
    return this.place(new THREE.BoxGeometry(w, h, d), mat, x, y, z, rx, ry, rz);
  }

  // Cylinder along Z. `r` is the rear (+Z) radius, `rFront` the muzzle-side radius.
  cylZ(mat, r, len, x, y, z, seg = 18, rFront = r) {
    return this.place(new THREE.CylinderGeometry(r, rFront, len, seg), mat, x, y, z, PI / 2, 0, 0);
  }

  cylY(mat, r, len, x, y, z, seg = 16, rBottom = r) {
    return this.place(new THREE.CylinderGeometry(r, rBottom, len, seg), mat, x, y, z);
  }

  capsule(mat, r, len, x, y, z, rx = 0, ry = 0, rz = 0) {
    return this.place(new THREE.CapsuleGeometry(r, len, 4, 10), mat, x, y, z, rx, ry, rz);
  }

  // Tapered cylinder between two points (r0 at a, r1 at b).
  limb(mat, r0, r1, ax, ay, az, bx, by, bz, seg = 12) {
    _bd.set(bx - ax, by - ay, bz - az);
    const len = _bd.length();
    _bd.normalize();
    _bq.setFromUnitVectors(_bUp, _bd);
    _bm.compose(_bp.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _bq, _bs);
    return this.push(new THREE.CylinderGeometry(r1, r0, len, seg), mat, _bm);
  }

  torus(mat, R, tube, x, y, z) {
    return this.place(new THREE.TorusGeometry(R, tube, 8, 28), mat, x, y, z);
  }

  disc(mat, r, x, y, z, ry = 0) {
    return this.place(new THREE.CircleGeometry(r, 16), mat, x, y, z, 0, ry, 0);
  }

  plane(mat, w, h, x, y, z) {
    return this.place(new THREE.PlaneGeometry(w, h), mat, x, y, z);
  }

  build(parent) {
    for (const [mat, list] of this.buckets) {
      const mesh = new THREE.Mesh(mergeGeometries(list), mat);
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      if (mat.transparent) mesh.renderOrder = 5;
      parent.add(mesh);
    }
    this.buckets.clear();
    return parent;
  }
}

// Picatinny rail running along Z on a face with outward normal (nx, ny).
function addRail(pb, mat, x, y, z0, z1, nx, ny) {
  const zMin = Math.min(z0, z1);
  const len = Math.abs(z1 - z0);
  const bw = nx ? 0.006 : 0.021;
  const bh = ny ? 0.006 : 0.021;
  pb.box(mat, bw, bh, len, x, y, zMin + len / 2);
  const pitch = 0.0105;
  const n = Math.floor((len - 0.004) / pitch);
  for (let i = 0; i < n; i++) {
    pb.box(mat, nx ? 0.004 : 0.021, ny ? 0.004 : 0.021, 0.0056, x + nx * 0.005, y + ny * 0.005, zMin + 0.006 + i * pitch);
  }
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------
function createMaterials(textures) {
  const gm = (textures && textures.gunmetal) || {};
  const pm = (textures && textures.polymer) || {};
  const std = (set, opts) =>
    new THREE.MeshStandardMaterial({
      map: set.map || null,
      normalMap: set.normalMap || null,
      roughnessMap: set.roughnessMap || null,
      metalnessMap: set.metalnessMap || null,
      ...opts,
    });
  const glow = (r, g, b, k) => {
    const m = new THREE.MeshBasicMaterial({ fog: false });
    m.color.setRGB(r * k, g * k, b * k);
    return m;
  };

  const brass = new THREE.MeshStandardMaterial({
    normalMap: gm.normalMap || null,
    roughnessMap: gm.roughnessMap || null,
    color: 0xd6a94e, metalness: 1.0, roughness: 0.38,
  });

  return {
    // Dark anodized gunmetal: tight roughness band + restrained env reflection so
    // edges pick up warm highlights without clipping to white.
    steel: std(gm, { color: 0x8a8d93, metalness: 1.0, roughness: 0.46, envMapIntensity: 0.85 }),
    blued: std(gm, { color: 0x4a4d54, metalness: 1.0, roughness: 0.42, envMapIntensity: 0.85 }),
    black: std(gm, { color: 0x2e3034, metalness: 0.85, roughness: 0.44, envMapIntensity: 0.85 }),
    dark: std(gm, { color: 0x0c0c0d, metalness: 0.4, roughness: 0.95 }),
    polymer: std(pm, { color: 0x8c8c8c, metalness: 0.0, roughness: 0.9 }),
    fde: std(pm, { color: 0xb59c76, metalness: 0.0, roughness: 0.88 }),
    // Matte charcoal-olive cloth: never glows under the flashlight or sky.
    glove: std(pm, { color: 0x242826, metalness: 0.0, roughness: 0.94, envMapIntensity: 0.45 }),
    sleeve: std(pm, { color: 0x2a2f28, metalness: 0.0, roughness: 0.94, envMapIntensity: 0.45 }),
    // Moulded carbon-kevlar knuckle armour: satin, never glossy.
    knuckle: std(gm, { color: 0x34373a, metalness: 0.2, roughness: 0.62, envMapIntensity: 0.5 }),
    crystal: new THREE.MeshPhysicalMaterial({
      color: 0x05080a, metalness: 0.0, roughness: 0.08, clearcoat: 1.0, clearcoatRoughness: 0.04, envMapIntensity: 0.8,
    }),
    pip: glow(0.32, 1.0, 0.42, 0.7),
    hull: std(pm, { color: 0xb32b22, metalness: 0.0, roughness: 0.6 }),
    olive: std(gm, { color: 0x6c7a48, metalness: 0.35, roughness: 0.85 }),
    flareBody: std(pm, { color: 0xd03a2c, metalness: 0.0, roughness: 0.7 }),
    brass,
    lens: new THREE.MeshPhysicalMaterial({
      color: 0x8fb4c2, transparent: true, opacity: 0.13, roughness: 0.03,
      metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.02, depthWrite: false,
    }),
    tritium: glow(0.32, 1.0, 0.42, 2.4),
    ghost: glow(0.3, 1.0, 0.5, 2.0),
  };
}

// ---------------------------------------------------------------------------
// Hands (tactical gloves + BDU sleeves)
// ---------------------------------------------------------------------------
const _hs = new THREE.Vector3();
const _hz = new THREE.Vector3(0, 0, 1);

// Ellipsoid (radii sx/sy/sz) — the organic building block for palms, pads and joints.
function blob(pb, mat, sx, sy, sz, x, y, z, rx = 0, ry = 0, rz = 0, ws = 14, hs = 10) {
  _bq.setFromEuler(_be.set(rx, ry, rz));
  _bm.compose(_bp.set(x, y, z), _bq, _hs.set(sx, sy, sz));
  return pb.push(new THREE.SphereGeometry(1, ws, hs), mat, _bm);
}

// Multi-joint digit: tapered phalanges through `pts` with rounded joints and fingertip.
function chain(pb, mat, pts, r0, r1) {
  const n = pts.length - 1;
  for (let i = 0; i <= n; i++) {
    const r = r0 + (r1 - r0) * (i / n);
    const p = pts[i];
    blob(pb, mat, r, r, r, p[0], p[1], p[2], 0, 0, 0, 12, 8);
    if (i < n) {
      const q = pts[i + 1];
      pb.limb(mat, r, r0 + (r1 - r0) * ((i + 1) / n), p[0], p[1], p[2], q[0], q[1], q[2], 12);
    }
  }
}

// Torus around an arbitrary axis (cuff rolls, straps, fabric folds).
function ring(pb, mat, R, tube, c, d) {
  _bd.set(d[0], d[1], d[2]).normalize();
  _bq.setFromUnitVectors(_hz, _bd);
  _bm.compose(_bp.set(c[0], c[1], c[2]), _bq, _bs);
  return pb.push(new THREE.TorusGeometry(R, tube, 8, 24), mat, _bm);
}

// Tactical field watch worn on the inside of the wrist (dial faces up toward the shooter).
function addWatch(pb, M, c, dArr, rw) {
  const d = new THREE.Vector3(dArr[0], dArr[1], dArr[2]).normalize();
  const n = new THREE.Vector3(0.35, 1, 0.1);
  n.addScaledVector(d, -n.dot(d)).normalize();
  const v = new THREE.Vector3().crossVectors(n, d);
  const C = new THREE.Vector3(c[0], c[1], c[2]);
  const P = (a, b, h) => {
    const p = C.clone().addScaledVector(d, a).addScaledVector(v, b).addScaledVector(n, h);
    return [p.x, p.y, p.z];
  };
  pb.limb(M.dark, rw + 0.0016, rw + 0.0016, ...P(-0.01, 0, 0), ...P(0.01, 0, 0), 22); // strap
  pb.limb(M.blued, 0.0165, 0.0175, ...P(0, 0, rw - 0.001), ...P(0, 0, rw + 0.0075), 28); // case
  pb.limb(M.steel, 0.0175, 0.015, ...P(0, 0, rw + 0.0075), ...P(0, 0, rw + 0.0095), 28); // chamfered bezel
  pb.limb(M.crystal, 0.0142, 0.0142, ...P(0, 0, rw + 0.008), ...P(0, 0, rw + 0.0099), 28); // dark crystal
  pb.limb(M.steel, 0.002, 0.002, ...P(0, 0.0168, rw + 0.004), ...P(0, 0.0205, rw + 0.004), 8); // crown
  const top = rw + 0.01;
  for (let i = 0; i < 12; i++) {
    const a = (i * PI) / 6;
    const s = i % 3 === 0 ? 0.0012 : 0.0008;
    const p = P(Math.cos(a) * 0.0115, Math.sin(a) * 0.0115, top);
    blob(pb, M.pip, s, s, s, p[0], p[1], p[2], 0, 0, 0, 6, 4);
  }
  pb.limb(M.pip, 0.0005, 0.0005, ...P(0, 0, top), ...P(0.004, 0.0062, top), 6); // hour hand
  pb.limb(M.pip, 0.0005, 0.0005, ...P(0, 0, top), ...P(-0.009, 0.003, top), 6); // minute hand
}

// Gauntlet cuff -> rolled BDU cuff -> contoured, creased sleeve. `w` wrist, `e` elbow.
function buildForearm(pb, M, w, e, watch = false) {
  const at = (t) => [w[0] + (e[0] - w[0]) * t, w[1] + (e[1] - w[1]) * t, w[2] + (e[2] - w[2]) * t];
  const d = [e[0] - w[0], e[1] - w[1], e[2] - w[2]];
  const rw = 0.0245;
  blob(pb, M.glove, rw, rw, rw, w[0], w[1], w[2]);
  pb.limb(M.glove, rw, 0.029, ...at(0), ...at(0.1), 16);
  ring(pb, M.glove, 0.0285, 0.0034, at(0.098), d); // gauntlet hem
  if (watch) addWatch(pb, M, at(0.052), d, 0.0268);
  else ring(pb, M.dark, 0.0262, 0.003, at(0.04), d); // wrist closure strap

  const prof = [[0.085, 0.031], [0.2, 0.0375], [0.38, 0.043], [0.6, 0.048], [0.8, 0.051], [1, 0.053]];
  for (let i = 0; i < prof.length - 1; i++) {
    pb.limb(M.sleeve, prof[i][1], prof[i + 1][1], ...at(prof[i][0]), ...at(prof[i + 1][0]), 18);
  }
  // Rolled cuff: three overlapping rolls
  for (let j = 0; j < 3; j++) ring(pb, M.sleeve, 0.0335 + j * 0.0016, 0.006, at(0.1 + j * 0.024), d);
  // Soft fabric folds, each slightly skewed off-axis
  const folds = [0.3, 0.43, 0.56, 0.7, 0.85];
  for (let i = 0; i < folds.length; i++) {
    const t = folds[i];
    let k = 0;
    while (k < prof.length - 2 && prof[k + 1][0] < t) k++;
    const f = (t - prof[k][0]) / (prof[k + 1][0] - prof[k][0]);
    const R = prof[k][1] + (prof[k + 1][1] - prof[k][1]) * f;
    ring(pb, M.sleeve, R - 0.0018, 0.0045, at(t), [d[0] + 0.05 * Math.sin(i * 2.1), d[1] + 0.05 * Math.cos(i * 1.7), d[2]]);
  }
}

function buildGripHand(M) {
  // Right hand wrapped around a raked pistol grip; origin = grip centre.
  const g = new THREE.Group();
  const pb = new PartBuilder();
  const G = M.glove;
  const rake = (y) => -0.29 * y;

  // Contoured palm, heel, thumb web and thenar pad
  blob(pb, G, 0.016, 0.044, 0.031, 0.026, 0.0, 0.01, -0.28, 0, 0);
  blob(pb, G, 0.012, 0.034, 0.026, 0.032, 0.006, 0.006, -0.28, 0, 0);
  blob(pb, G, 0.017, 0.021, 0.017, 0.017, -0.03, 0.03);
  blob(pb, G, 0.025, 0.014, 0.014, 0.003, 0.035, 0.036);
  blob(pb, G, 0.015, 0.02, 0.014, -0.008, 0.02, 0.03, 0, 0, 0.25);

  // Middle / ring / pinky curl around the front strap, tips resting on the left panel
  const ys = [0.012, -0.009, -0.029];
  const fr = [1, 0.96, 0.86];
  for (let i = 0; i < 3; i++) {
    const y = ys[i], o = rake(y), s = fr[i];
    chain(pb, G, [
      [0.029, y + 0.003, -0.014 + o],
      [0.014, y, -0.0325 + o],
      [-0.012, y - 0.002, -0.0325 + o],
      [-0.0245, y - 0.003, -0.018 + o],
      [-0.0245, y - 0.004, o],
    ], 0.0105 * s, 0.0085 * s);
    blob(pb, M.knuckle, 0.0065, 0.0092 * s, 0.0105, 0.033, y + 0.003, -0.015 + o, 0, 0.5, 0, 12, 8);
  }
  // Trigger finger indexed straight along the frame
  chain(pb, G, [
    [0.029, 0.036, -0.016],
    [0.021, 0.045, -0.04],
    [0.0195, 0.0465, -0.058],
    [0.019, 0.0465, -0.072],
  ], 0.0098, 0.0082);
  blob(pb, M.knuckle, 0.0062, 0.0088, 0.0105, 0.0325, 0.036, -0.02, 0, 0.5, 0, 12, 8);
  // Arched thumb riding high on the left side
  chain(pb, G, [
    [-0.012, 0.032, 0.03],
    [-0.026, 0.043, 0.008],
    [-0.0238, 0.0425, -0.014],
    [-0.022, 0.0405, -0.03],
  ], 0.0115, 0.009);
  // Rounded knuckle-guard spine tying the pods together
  blob(pb, M.knuckle, 0.0045, 0.04, 0.012, 0.037, 0.004, -0.008, -0.28, 0, 0);

  const wrist = [0.03, -0.034, 0.056];
  pb.limb(G, 0.0235, 0.0245, 0.024, -0.012, 0.028, wrist[0], wrist[1], wrist[2], 16);
  buildForearm(pb, M, wrist, [0.118, -0.21, 0.446], false);
  return pb.build(g);
}

function buildSupportHand(M, r) {
  // Left hand cradling an object of half-width r from below; origin = object centre.
  // Nothing rises more than ~17 mm above the origin, so it never intrudes on the receiver/optic.
  const g = new THREE.Group();
  const pb = new PartBuilder();
  const G = M.glove;

  // Cupped palm, heel and thenar pad
  blob(pb, G, r + 0.011, 0.012, 0.045, -0.002, -r - 0.0105, -0.002);
  blob(pb, G, 0.021, 0.014, 0.021, -r * 0.5 - 0.008, -r - 0.015, 0.03);
  blob(pb, G, 0.012, 0.017, 0.024, -r - 0.004, -r * 0.55 - 0.008, 0.016);

  // Four fingers wrap under and up the right side
  const fr = [0.98, 1, 0.95, 0.85];
  for (let i = 0; i < 4; i++) {
    const z = -0.034 + i * 0.0212;
    const s = fr[i];
    const lift = i === 3 ? -0.003 : 0;
    chain(pb, G, [
      [r * 0.25, -r - 0.0105, z + 0.002],
      [r + 0.003, -r - 0.0065, z],
      [r + 0.0095, -r * 0.42, z - 0.001],
      [r + 0.0088, 0.001 + lift, z - 0.002],
      [r + 0.0055, 0.011 + lift, z - 0.003],
    ], 0.0102 * s, 0.0084 * s);
    blob(pb, M.knuckle, 0.0098 * s, 0.0062, 0.0098, r + 0.005, -r - 0.0125, z, 0, 0, 0.6, 12, 8);
  }
  // Arched thumb laid forward along the left side
  chain(pb, G, [
    [-r - 0.002, -r - 0.006, 0.02],
    [-r - 0.0098, -r * 0.4, 0.004],
    [-r - 0.0092, -0.001, -0.014],
    [-r - 0.007, 0.005, -0.03],
  ], 0.0112, 0.009);

  const wrist = [-r - 0.022, -r - 0.034, 0.06];
  pb.limb(G, 0.0235, 0.0245, -r * 0.5 - 0.008, -r - 0.017, 0.03, wrist[0], wrist[1], wrist[2], 16);
  buildForearm(pb, M, wrist, [-r - 0.162, -r - 0.212, 0.425], true);
  return pb.build(g);
}

/** Scanned hero props: no culling/shadows, per-instance materials with calibrated dusk-HDRI reflections. */
function calibrateScanned(prop, envMapIntensity = 1.05) {
  const tune = (mat) => {
    if (!mat || !('envMapIntensity' in mat)) return mat;
    const c = mat.clone();
    c.envMapIntensity = envMapIntensity;
    return c;
  };
  prop.traverse((o) => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    o.castShadow = false;
    o.receiveShadow = false;
    o.material = Array.isArray(o.material) ? o.material.map(tune) : tune(o.material);
  });
}

/** Underside + width of a prop within a Z slice (root-parent space); used to seat the support hand. */
function measureSlice(obj, z0, z1) {
  obj.updateMatrixWorld(true);
  const p = new THREE.Vector3();
  const pts = [];
  let minY = Infinity;
  obj.traverse((o) => {
    const attr = o.isMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.position;
    if (!attr) return;
    const step = Math.max(1, Math.floor(attr.count / 60000));
    for (let i = 0; i < attr.count; i += step) {
      p.fromBufferAttribute(attr, i).applyMatrix4(o.matrixWorld);
      if (p.z < z0 || p.z > z1) continue;
      if (p.y < minY) minY = p.y;
      pts.push(p.x, p.y);
    }
  });
  if (pts.length < 16) return null;
  let minX = Infinity, maxX = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    if (pts[i + 1] > minY + 0.03) continue; // forend only — ignore barrel/scope above
    if (pts[i] < minX) minX = pts[i];
    if (pts[i] > maxX) maxX = pts[i];
  }
  return { minY, minX, maxX };
}

// ---------------------------------------------------------------------------
// Weapon models. Barrel points down -Z, +Y up, +X right (camera space).
// ---------------------------------------------------------------------------
function marker(parent, x, y, z) {
  const o = new THREE.Object3D();
  o.position.set(x, y, z);
  parent.add(o);
  return o;
}

/** Vertex-accurate bounds of a prop (in its root parent's space) + centroid of the lowest 30% (= the grip). */
function measureProp(obj) {
  obj.updateMatrixWorld(true);
  const p = new THREE.Vector3();
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  const pts = [];
  obj.traverse((o) => {
    const attr = o.isMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.position;
    if (!attr) return;
    const step = Math.max(1, Math.floor(attr.count / 20000));
    for (let i = 0; i < attr.count; i += step) {
      p.fromBufferAttribute(attr, i).applyMatrix4(o.matrixWorld);
      min.min(p);
      max.max(p);
      pts.push(p.x, p.y, p.z);
    }
  });
  if (!pts.length) return null;
  const cut = min.y + (max.y - min.y) * 0.3;
  let gx = 0, gz = 0, n = 0;
  for (let i = 0; i < pts.length; i += 3) {
    if (pts[i + 1] > cut) continue;
    gx += pts[i]; gz += pts[i + 2]; n++;
  }
  return { min, max, gripX: n ? gx / n : 0, gripZ: n ? gz / n : 0 };
}

/** M9 viewmodel built from the real `servicePistol` GLB. Same part contract as the procedural M9. */
function buildM9FromAsset(M, assets) {
  const prop = assets.cloneProp('servicePistol', { maxDim: 0.34 });
  if (!prop) return null;
  const GRIP_RAKE = -0.28;
  const SIGHT_Y = 0.052; // VIEW.m9.ads puts this line on the camera axis
  const TOP = SIGHT_Y - 0.0005;
  const REAR = 0.072;

  const group = new THREE.Group();
  const holder = new THREE.Group();
  holder.add(prop);

  // The GLB's longest axis is X ([0.222, 0.129, 0.031]). The grip hangs under the REAR of the gun,
  // so its centroid tells us which way the barrel points; yaw it to face -Z.
  let m = measureProp(holder);
  if (!m) return null;
  const longX = m.max.x - m.min.x >= m.max.z - m.min.z;
  if (longX) prop.rotation.y += m.gripX > (m.min.x + m.max.x) * 0.5 ? -PI / 2 : PI / 2;
  else if (m.gripZ < (m.min.z + m.max.z) * 0.5) prop.rotation.y += PI;
  m = measureProp(holder);
  const L = m.max.z - m.min.z;
  const H = m.max.y - m.min.y;
  const W = m.max.x - m.min.x;
  if (!(L > 0.05 && H > 0.02)) return null;

  // Slide top on the sight line, slide rear where the procedural M9's was.
  holder.position.set(-(m.min.x + m.max.x) * 0.5, TOP - m.max.y, REAR - m.max.z);
  group.add(holder);
  calibrateScanned(prop, 1.05);

  const front = REAR - L;
  const k = clamp(H / 0.155, 0.9, 1.4); // size relative to the procedural pistol
  const handY = TOP - 0.62 * H;
  const gripZ = m.gripZ + holder.position.z - 0.06 * H; // raked grip: mid-height sits forward of the butt

  // Reciprocating slide: a separately modelled slide node rides the action; otherwise sights stay fixed.
  const slide = new THREE.Group();
  group.add(slide);
  let slideNode = null;
  prop.traverse((o) => {
    if (!slideNode && o !== prop && /slide/i.test(o.name) && !/stop|release|lock|catch|lever/i.test(o.name)) slideNode = o;
  });
  if (slideNode) {
    group.updateMatrixWorld(true);
    slide.attach(slideNode);
  }

  // Tritium 3-dot sights (dots face the shooter)
  const sights = new THREE.Group();
  const sb = new PartBuilder();
  const frontZ = front + 0.02 * k;
  const rearZ = REAR - 0.012 * k;
  sb.box(M.blued, 0.004, 0.006, 0.008, 0, SIGHT_Y - 0.0005, frontZ);
  sb.disc(M.tritium, 0.0013, 0, SIGHT_Y, frontZ + 0.0042);
  sb.box(M.blued, 0.02, 0.003, 0.01, 0, SIGHT_Y - 0.003, rearZ);
  sb.box(M.blued, 0.005, 0.006, 0.008, -0.0065, SIGHT_Y - 0.0005, rearZ);
  sb.box(M.blued, 0.005, 0.006, 0.008, 0.0065, SIGHT_Y - 0.0005, rearZ);
  sb.disc(M.tritium, 0.0013, -0.0065, SIGHT_Y, rearZ + 0.0042);
  sb.disc(M.tritium, 0.0013, 0.0065, SIGHT_Y, rearZ + 0.0042);
  sb.build(sights);
  (slideNode ? slide : group).add(sights);

  // Fresh magazine: hidden inside the grip at rest, travels along the raked grip axis on reload.
  const mag = new THREE.Group();
  const mb = new PartBuilder();
  mb.box(M.black, 0.016 * k, 0.085 * k, 0.028 * k, 0, handY - 0.004, gripZ, GRIP_RAKE, 0, 0);
  mb.build(mag);
  group.add(mag);

  const rightHand = buildGripHand(M);
  rightHand.scale.setScalar(k);
  rightHand.position.set(0, handY, gripZ);
  group.add(rightHand);
  const leftHand = buildSupportHand(M, Math.max(0.026, W * 0.5 + 0.004));
  const leftHandBase = new THREE.Vector3(-0.006, handY - 0.028 * k, gripZ - 0.01);
  leftHand.position.copy(leftHandBase);
  group.add(leftHand);

  return {
    group, slide, mag, leftHand, leftHandBase,
    magAxis: new THREE.Vector3(0, -Math.cos(GRIP_RAKE), -Math.sin(GRIP_RAKE)),
    muzzle: marker(group, 0, TOP - 0.12 * H, front - 0.004),
    port: marker(group, W * 0.5 + 0.002, TOP - 0.012, REAR - 0.4 * L),
  };
}

function findNode(root, baseName) {
  let found = null;
  root.traverse((o) => {
    if (!found && o !== root && (o.name === baseName || o.name.startsWith(`${baseName}.`))) {
      found = o;
    }
  });
  return found;
}

function wrapPart(group, node) {
  const pivot = new THREE.Group();
  group.add(pivot);
  if (node) {
    group.updateMatrixWorld(true);
    pivot.attach(node);
  }
  return pivot;
}

function buildM9FromFpsRig(assets) {
  const vm = assets.cloneViewmodel('fpsPistol');
  if (!vm) return null;
  const group = new THREE.Group();
  group.add(vm);

  const slide = wrapPart(group, findNode(vm, 'Slide'));
  const mag = wrapPart(group, findNode(vm, 'Mag'));
  const leftHand = wrapPart(group, findNode(vm, 'FPS_LeftArm'));
  const leftHandBase = leftHand.position.clone();
  const GRIP_RAKE = -0.2618; // 15 deg

  return {
    group,
    slide,
    mag,
    leftHand,
    leftHandBase,
    magAxis: new THREE.Vector3(0, -Math.cos(GRIP_RAKE), -Math.sin(GRIP_RAKE)),
    muzzle: marker(group, 0, 0.035, -0.168),
    port: marker(group, 0.014, 0.046, 0.01),
  };
}

function buildM9(M, assets = null) {
  if (assets?.models?.fpsPistol && !assets?.heroSlots?.pistol && typeof assets.cloneViewmodel === 'function') {
    try {
      const rig = buildM9FromFpsRig(assets);
      if (rig) return rig;
    } catch (err) {
      console.warn('[weapons] fpsPistol viewmodel failed, falling back', err);
    }
  }
  if (assets?.models?.servicePistol && typeof assets.cloneProp === 'function') {
    try {
      const real = buildM9FromAsset(M, assets);
      if (real) return real;
    } catch (err) {
      console.warn('[weapons] servicePistol viewmodel failed, using procedural M9', err);
    }
  }
  const group = new THREE.Group();
  const pb = new PartBuilder();
  const GRIP_RAKE = -0.28;

  // Frame + dust cover
  pb.box(M.black, 0.027, 0.02, 0.15, 0, 0.008, -0.05);
  pb.box(M.black, 0.027, 0.022, 0.03, 0, 0.006, 0.035);
  // Under-rail with slots + compact weapon light
  pb.box(M.black, 0.02, 0.008, 0.055, 0, -0.006, -0.092);
  for (let i = 0; i < 4; i++) pb.box(M.dark, 0.0206, 0.003, 0.004, 0, -0.0095, -0.072 - i * 0.012);
  pb.box(M.black, 0.018, 0.008, 0.032, 0, -0.012, -0.098);
  pb.cylZ(M.black, 0.012, 0.05, 0, -0.024, -0.105);
  pb.cylZ(M.steel, 0.0135, 0.008, 0, -0.024, -0.133);
  pb.disc(M.lens, 0.011, 0, -0.024, -0.1372, PI);
  // Trigger guard + trigger
  pb.box(M.black, 0.01, 0.003, 0.042, 0, -0.03, -0.03);
  pb.box(M.black, 0.01, 0.03, 0.003, 0, -0.017, -0.052, 0.25, 0, 0);
  pb.box(M.steel, 0.005, 0.018, 0.004, 0, -0.013, -0.022, 0.3, 0, 0);
  // Grip
  pb.box(M.black, 0.026, 0.1, 0.044, 0, -0.052, 0.018, GRIP_RAKE, 0, 0);
  pb.box(M.polymer, 0.031, 0.075, 0.036, 0, -0.052, 0.018, GRIP_RAKE, 0, 0);
  pb.box(M.polymer, 0.022, 0.085, 0.006, 0, -0.05, 0.042, GRIP_RAKE, 0, 0);
  // Controls
  pb.box(M.steel, 0.006, 0.014, 0.008, 0, 0.024, 0.064, -0.5, 0, 0); // hammer
  pb.box(M.steel, 0.002, 0.004, 0.022, -0.0145, 0.012, -0.03); // slide stop
  pb.box(M.steel, 0.002, 0.005, 0.008, -0.0145, 0.004, -0.058); // takedown lever
  pb.cylZ(M.steel, 0.004, 0.003, 0.0145, -0.012, -0.002); // mag release
  // Barrel (static so the slide rides over it) + thread protector
  pb.cylZ(M.steel, 0.0068, 0.17, 0, 0.03, -0.08);
  pb.cylZ(M.blued, 0.0086, 0.012, 0, 0.03, -0.166);
  pb.disc(M.dark, 0.0045, 0, 0.03, -0.1722, PI);
  pb.build(group);

  // Reciprocating slide
  const slide = new THREE.Group();
  const sb = new PartBuilder();
  sb.box(M.blued, 0.0285, 0.026, 0.205, 0, 0.032, -0.035);
  sb.box(M.blued, 0.02, 0.004, 0.205, 0, 0.0465, -0.035);
  for (let i = 0; i < 7; i++) sb.box(M.dark, 0.0295, 0.018, 0.0022, 0, 0.032, 0.03 + i * 0.005);
  sb.box(M.dark, 0.013, 0.003, 0.032, 0.006, 0.0478, -0.035);
  sb.box(M.steel, 0.011, 0.0034, 0.028, 0.005, 0.0476, -0.036);
  sb.box(M.steel, 0.004, 0.005, 0.014, -0.0155, 0.036, 0.042); // safety lever
  // Tritium 3-dot sights
  sb.box(M.blued, 0.004, 0.006, 0.008, 0, 0.0515, -0.128);
  sb.disc(M.tritium, 0.0013, 0, 0.052, -0.1238);
  sb.box(M.blued, 0.02, 0.003, 0.01, 0, 0.049, 0.058);
  sb.box(M.blued, 0.005, 0.006, 0.008, -0.0065, 0.0515, 0.058);
  sb.box(M.blued, 0.005, 0.006, 0.008, 0.0065, 0.0515, 0.058);
  sb.disc(M.tritium, 0.0013, -0.0065, 0.052, 0.0622);
  sb.disc(M.tritium, 0.0013, 0.0065, 0.052, 0.0622);
  sb.build(slide);
  group.add(slide);

  // Magazine (slides along the raked grip axis)
  const mag = new THREE.Group();
  const mb = new PartBuilder();
  mb.box(M.steel, 0.02, 0.095, 0.034, 0, -0.054, 0.0186, GRIP_RAKE, 0, 0);
  mb.box(M.polymer, 0.028, 0.008, 0.05, 0, -0.1039, 0.0329, GRIP_RAKE, 0, 0);
  mb.build(mag);
  group.add(mag);

  const rightHand = buildGripHand(M);
  rightHand.position.set(0, -0.052, 0.018);
  group.add(rightHand);
  const leftHand = buildSupportHand(M, 0.026);
  const leftHandBase = new THREE.Vector3(-0.006, -0.08, 0.008);
  leftHand.position.copy(leftHandBase);
  group.add(leftHand);

  return {
    group, slide, mag, leftHand, leftHandBase,
    magAxis: new THREE.Vector3(0, -Math.cos(GRIP_RAKE), -Math.sin(GRIP_RAKE)),
    muzzle: marker(group, 0, 0.03, -0.178),
    port: marker(group, 0.014, 0.046, -0.035),
  };
}

/** Rifle viewmodel built from the real Poly Haven `bolt_action_rifle_7_62` (or custom hero/rifle.glb). */
function buildRifleFromAsset(M, assets, reticleTexture) {
  const prop = assets.cloneProp('rifle762', { maxDim: 0.96 });
  if (!prop) return null;

  const group = new THREE.Group();
  const holder = new THREE.Group();
  holder.add(prop);

  // Align longest horizontal axis along -Z (bolt_action_rifle_7_62 has barrel toward +X, bolt handle toward +Z).
  let m = measureProp(holder);
  if (!m) return null;
  if (m.max.x - m.min.x >= m.max.z - m.min.z) {
    prop.rotation.y += PI / 2;
  }
  m = measureProp(holder);
  const L = m.max.z - m.min.z;
  const H = m.max.y - m.min.y;
  if (!(L > 0.25 && H > 0.04)) return null;

  // Seat buttstock back at +0.26, scope line aligned near y = 0.115 (matches VIEW.m4.ads).
  const REAR = 0.27;
  const SCOPE_Y = 0.115;
  holder.position.set(-(m.min.x + m.max.x) * 0.5, SCOPE_Y - m.max.y + 0.018, REAR - m.max.z);
  group.add(holder);
  calibrateScanned(prop, 1.05);

  const front = REAR - L;
  // Subtle illuminated crosshair reticle aligned with scope ocular lens for ADS clarity.
  const reticleMat = new THREE.MeshBasicMaterial({
    map: reticleTexture,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  reticleMat.color.setRGB(2.6, 0.24, 0.14);
  const reticle = new THREE.Mesh(new THREE.PlaneGeometry(0.011, 0.011), reticleMat);
  reticle.position.set(0, SCOPE_Y, -0.02);
  reticle.renderOrder = 10;
  reticle.frustumCulled = false;
  group.add(reticle);

  // Internal magazine group (subtle reload animation pivot)
  const mag = new THREE.Group();
  group.add(mag);

  const rightHand = buildGripHand(M);
  rightHand.position.set(0.004, -0.044, 0.048);
  group.add(rightHand);

  // Seat the support hand snugly under the measured wooden forend so palm & curled fingers hug the wood.
  let foreR = 0.017, foreX = 0.018, foreY = 0.012;
  const fore = measureSlice(holder, -0.32, -0.20);
  if (fore && fore.minY > -0.1 && fore.minY < 0.06 && fore.maxX > fore.minX) {
    foreR = clamp((fore.maxX - fore.minX) * 0.5 + 0.002, 0.015, 0.024);
    foreX = (fore.minX + fore.maxX) * 0.5 + 0.018;
    foreY = fore.minY + foreR + 0.024;
  }
  const leftHand = buildSupportHand(M, foreR);
  const leftHandBase = new THREE.Vector3(foreX, foreY, -0.285);
  leftHand.position.copy(leftHandBase);
  leftHand.rotation.set(0.06, 0.08, -0.16);
  group.add(leftHand);

  return {
    group,
    mag,
    reticle,
    leftHand,
    leftHandBase,
    muzzle: marker(group, 0, SCOPE_Y - 0.056, front - 0.008),
    port: marker(group, 0.022, SCOPE_Y - 0.045, -0.04),
  };
}

function buildM4FromFpsRig(assets, reticleTexture) {
  const vm = assets.cloneViewmodel('fpsRifle');
  if (!vm) return null;
  const group = new THREE.Group();
  group.add(vm);

  const mag = wrapPart(group, findNode(vm, 'Mag'));
  const leftHand = wrapPart(group, findNode(vm, 'FPS_LeftArm'));
  const leftHandBase = leftHand.position.clone();

  // Glowing red EOTech EXPS3 65-MOA holographic reticle dead-center inside optic window (y = 0.115)
  const reticleMat = new THREE.MeshBasicMaterial({
    map: reticleTexture,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  reticleMat.color.setRGB(3.2, 0.22, 0.12);
  const reticle = new THREE.Mesh(new THREE.PlaneGeometry(0.0125, 0.0125), reticleMat);
  reticle.position.set(0, 0.115, -0.042);
  reticle.renderOrder = 10;
  reticle.frustumCulled = false;
  group.add(reticle);

  return {
    group,
    mag,
    reticle,
    leftHand,
    leftHandBase,
    muzzle: marker(group, 0, 0.047, -0.594),
    port: marker(group, 0.02, 0.05, -0.052),
  };
}

function buildM4(M, reticleTexture, assets = null) {
  if (assets?.models?.fpsRifle && !assets?.heroSlots?.rifle && typeof assets.cloneViewmodel === 'function') {
    try {
      const rig = buildM4FromFpsRig(assets, reticleTexture);
      if (rig) return rig;
    } catch (err) {
      console.warn('[weapons] fpsRifle viewmodel failed, falling back', err);
    }
  }
  if (assets?.models?.rifle762 && typeof assets.cloneProp === 'function') {
    try {
      const real = buildRifleFromAsset(M, assets, reticleTexture);
      if (real) return real;
    } catch (err) {
      console.warn('[weapons] rifle762 viewmodel failed, using procedural M4', err);
    }
  }
  const group = new THREE.Group();
  const pb = new PartBuilder();

  // Lower receiver + magwell
  pb.box(M.black, 0.032, 0.042, 0.185, 0, 0.012, -0.03);
  pb.box(M.black, 0.03, 0.05, 0.062, 0, -0.022, -0.088);
  pb.box(M.black, 0.034, 0.006, 0.066, 0, -0.045, -0.088);
  // Upper receiver + flat-top rail
  pb.box(M.black, 0.033, 0.036, 0.205, 0, 0.05, -0.04);
  addRail(pb, M.black, 0, 0.071, -0.1425, 0.0625, 0, 1);
  pb.box(M.dark, 0.002, 0.014, 0.062, 0.0167, 0.048, -0.05); // ejection port
  pb.box(M.steel, 0.003, 0.004, 0.064, 0.0176, 0.039, -0.05); // dust cover
  pb.box(M.black, 0.008, 0.014, 0.012, 0.018, 0.05, -0.008, 0, 0.5, 0); // brass deflector
  pb.limb(M.black, 0.006, 0.006, 0.014, 0.056, 0.016, 0.027, 0.058, 0.036); // forward assist
  pb.box(M.black, 0.04, 0.006, 0.012, 0, 0.064, 0.066); // charging handle
  pb.box(M.steel, 0.003, 0.016, 0.01, -0.0172, 0.022, -0.06); // bolt release
  pb.box(M.steel, 0.003, 0.008, 0.008, 0.0172, 0.012, -0.072); // mag release
  pb.box(M.steel, 0.003, 0.005, 0.016, -0.0172, 0.016, 0.02); // selector
  pb.cylZ(M.steel, 0.003, 0.0345, 0, 0.03, -0.118, 8); // pivot pin (cosmetic)
  // Trigger group
  pb.box(M.black, 0.01, 0.003, 0.066, 0, -0.031, -0.024);
  pb.box(M.steel, 0.005, 0.02, 0.005, 0, -0.018, -0.012, 0.25, 0, 0);
  // Pistol grip
  pb.box(M.fde, 0.028, 0.092, 0.04, 0, -0.052, 0.036, -0.32, 0, 0);
  pb.box(M.fde, 0.03, 0.008, 0.044, 0, -0.096, 0.0505, -0.32, 0, 0);
  // Buffer tube + collapsible stock
  pb.cylZ(M.black, 0.0135, 0.19, 0, 0.047, 0.157);
  pb.cylZ(M.steel, 0.017, 0.01, 0, 0.047, 0.068, 12);
  pb.box(M.fde, 0.036, 0.04, 0.15, 0, 0.045, 0.2);
  pb.box(M.fde, 0.03, 0.05, 0.09, 0, 0.01, 0.235, 0.12, 0, 0);
  pb.box(M.polymer, 0.038, 0.11, 0.016, 0, 0.018, 0.283);
  // Quad-rail handguard
  pb.box(M.black, 0.038, 0.038, 0.23, 0, 0.047, -0.258);
  pb.cylZ(M.steel, 0.021, 0.012, 0, 0.047, -0.146, 16); // barrel nut
  addRail(pb, M.black, 0, 0.069, -0.373, -0.143, 0, 1);
  addRail(pb, M.black, 0, 0.025, -0.373, -0.143, 0, -1);
  addRail(pb, M.black, 0.022, 0.047, -0.373, -0.143, 1, 0);
  addRail(pb, M.black, -0.022, 0.047, -0.373, -0.143, -1, 0);
  pb.box(M.fde, 0.005, 0.023, 0.1, 0.0295, 0.047, -0.3); // rail covers
  pb.box(M.fde, 0.005, 0.023, 0.1, -0.0295, 0.047, -0.3);
  for (let i = 0; i < 5; i++) {
    pb.box(M.dark, 0.0385, 0.005, 0.018, 0, 0.0615, -0.17 - i * 0.042, 0, 0, 0);
    pb.box(M.dark, 0.0385, 0.005, 0.018, 0, 0.0325, -0.17 - i * 0.042, 0, 0, 0);
  }
  // Folded back-up irons
  pb.box(M.black, 0.018, 0.007, 0.035, 0, 0.0795, -0.352);
  pb.box(M.black, 0.02, 0.007, 0.03, 0, 0.0815, 0.044);
  // Barrel + flash hider
  pb.cylZ(M.steel, 0.0085, 0.15, 0, 0.047, -0.445);
  pb.cylZ(M.blued, 0.0115, 0.005, 0, 0.047, -0.52);
  pb.cylZ(M.blued, 0.0108, 0.042, 0, 0.047, -0.538);
  for (let i = 0; i < 3; i++) pb.box(M.dark, 0.0225, 0.0034, 0.024, 0, 0.047, -0.544, 0, 0, (i * PI) / 3);
  pb.disc(M.dark, 0.0042, 0, 0.047, -0.5593, PI);
  // Angled foregrip
  pb.box(M.fde, 0.026, 0.01, 0.085, 0, 0.012, -0.285);
  pb.box(M.fde, 0.03, 0.02, 0.1, 0, 0.0, -0.272, 0.28, 0, 0);
  pb.box(M.fde, 0.03, 0.034, 0.022, 0, -0.018, -0.226, -0.3, 0, 0);
  // Holographic sight housing
  pb.box(M.black, 0.034, 0.016, 0.078, 0, 0.086, -0.025);
  pb.box(M.black, 0.036, 0.018, 0.02, 0, 0.088, -0.066); // battery compartment
  pb.cylZ(M.steel, 0.004, 0.003, 0.0185, 0.082, 0.0, 8);
  pb.box(M.polymer, 0.006, 0.004, 0.002, -0.007, 0.088, 0.0145);
  pb.box(M.polymer, 0.006, 0.004, 0.002, 0.007, 0.088, 0.0145);
  pb.box(M.black, 0.0035, 0.042, 0.05, -0.0195, 0.115, -0.03);
  pb.box(M.black, 0.0035, 0.042, 0.05, 0.0195, 0.115, -0.03);
  pb.box(M.black, 0.0425, 0.0035, 0.05, 0, 0.1375, -0.03);
  pb.box(M.black, 0.03, 0.004, 0.03, 0, 0.1405, -0.03, 0, 0, 0); // hood rib
  pb.plane(M.lens, 0.036, 0.04, 0, 0.115, -0.042);
  pb.build(group);

  // Glowing holographic reticle (65 MOA ring + centre dot)
  const reticleMat = new THREE.MeshBasicMaterial({
    map: reticleTexture, transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, fog: false,
  });
  reticleMat.color.setRGB(3.2, 0.22, 0.12);
  const reticle = new THREE.Mesh(new THREE.PlaneGeometry(0.0125, 0.0125), reticleMat);
  reticle.position.set(0, 0.115, -0.0415);
  reticle.renderOrder = 10;
  reticle.frustumCulled = false;
  group.add(reticle);

  // Magazine (STANAG curve)
  const mag = new THREE.Group();
  const mb = new PartBuilder();
  mb.box(M.black, 0.023, 0.078, 0.058, 0, -0.08, -0.09, 0.1, 0, 0);
  mb.box(M.black, 0.023, 0.066, 0.058, 0, -0.14, -0.099, 0.28, 0, 0);
  mb.box(M.black, 0.0245, 0.07, 0.006, 0, -0.085, -0.076, 0.1, 0, 0);
  mb.box(M.black, 0.0245, 0.07, 0.006, 0, -0.085, -0.103, 0.1, 0, 0);
  mb.box(M.fde, 0.026, 0.008, 0.064, 0, -0.174, -0.109, 0.28, 0, 0);
  mb.build(mag);
  group.add(mag);

  const rightHand = buildGripHand(M);
  rightHand.position.set(0, -0.052, 0.036);
  group.add(rightHand);
  const leftHand = buildSupportHand(M, 0.017);
  const leftHandBase = new THREE.Vector3(0, 0.004, -0.262);
  leftHand.position.copy(leftHandBase);
  group.add(leftHand);

  return {
    group, mag, reticle, leftHand, leftHandBase,
    muzzle: marker(group, 0, 0.047, -0.566),
    port: marker(group, 0.02, 0.05, -0.05),
  };
}

function buildM870FromFpsRig(M, assets) {
  const vm = assets.cloneViewmodel('fpsShotgun');
  if (!vm) return null;
  const group = new THREE.Group();
  group.add(vm);

  const pumpNode = findNode(vm, 'Pump');
  const pump = wrapPart(group, pumpNode);
  // FPS_LeftArm is already parented to Pump inside fps_shotgun.glb so racking Pump carries the arm!
  const leftNode = findNode(pump, 'FPS_LeftArm') || findNode(vm, 'FPS_LeftArm');
  const leftHand = wrapPart(pump, leftNode);
  const leftHandBase = leftHand.position.clone();

  const loadShell = new THREE.Group();
  const lb = new PartBuilder();
  lb.cylZ(M.hull, 0.0095, 0.044, 0, 0, -0.008, 12);
  lb.cylZ(M.brass, 0.0099, 0.014, 0, 0, 0.021, 12);
  lb.build(loadShell);
  loadShell.position.set(0.004, 0.019, -0.302);
  loadShell.visible = false;
  leftHand.add(loadShell);

  return {
    group,
    pump,
    leftHand,
    leftHandBase,
    loadShell,
    muzzle: marker(group, 0, 0.045, -0.628),
    port: marker(group, 0.022, 0.042, -0.05),
  };
}

function buildM870(M, assets = null) {
  if (assets?.models?.fpsShotgun && !assets?.heroSlots?.shotgun && typeof assets.cloneViewmodel === 'function') {
    try {
      const rig = buildM870FromFpsRig(M, assets);
      if (rig) return rig;
    } catch (err) {
      console.warn('[weapons] fpsShotgun viewmodel failed, falling back', err);
    }
  }
  const group = new THREE.Group();
  const pb = new PartBuilder();

  // Receiver
  pb.box(M.blued, 0.036, 0.058, 0.215, 0, 0.028, -0.02);
  pb.cylZ(M.blued, 0.018, 0.215, 0, 0.045, -0.02, 20);
  pb.box(M.dark, 0.002, 0.02, 0.07, 0.0182, 0.04, -0.05); // ejection port
  pb.box(M.steel, 0.0026, 0.016, 0.04, 0.018, 0.04, -0.062); // bolt
  pb.box(M.dark, 0.024, 0.002, 0.085, 0, -0.0015, -0.06); // loading port
  pb.box(M.steel, 0.02, 0.002, 0.04, 0, -0.0012, -0.04); // shell lifter
  // Trigger group
  pb.box(M.black, 0.022, 0.012, 0.085, 0, -0.006, 0.03);
  pb.box(M.black, 0.01, 0.003, 0.055, 0, -0.032, 0.03);
  pb.box(M.black, 0.01, 0.024, 0.003, 0, -0.02, 0.003);
  pb.box(M.black, 0.01, 0.024, 0.003, 0, -0.02, 0.057);
  pb.box(M.steel, 0.005, 0.018, 0.005, 0, -0.018, 0.034, 0.25, 0, 0);
  pb.cylZ(M.steel, 0.003, 0.024, 0, -0.004, 0.066, 8); // cross-bolt safety (cosmetic)
  // Barrel + under-tube magazine
  pb.cylZ(M.blued, 0.0115, 0.47, 0, 0.045, -0.36, 20);
  pb.cylZ(M.steel, 0.0122, 0.012, 0, 0.045, -0.59, 20);
  pb.disc(M.dark, 0.0092, 0, 0.045, -0.5962, PI);
  pb.cylZ(M.blued, 0.0115, 0.4, 0, 0.019, -0.325, 20);
  pb.cylZ(M.steel, 0.013, 0.018, 0, 0.019, -0.532, 16);
  pb.box(M.blued, 0.012, 0.04, 0.014, 0, 0.032, -0.505); // barrel clamp
  pb.cylZ(M.blued, 0.0135, 0.014, 0, 0.045, -0.505, 16);
  pb.cylZ(M.blued, 0.0135, 0.014, 0, 0.019, -0.505, 16);
  // Ghost-ring sights: front blade
  pb.box(M.blued, 0.008, 0.006, 0.03, 0, 0.058, -0.57);
  pb.box(M.blued, 0.003, 0.017, 0.01, 0, 0.0695, -0.575);
  pb.disc(M.ghost, 0.0015, 0, 0.0755, -0.5698);
  // Rear ghost ring with protective wings
  pb.box(M.blued, 0.022, 0.006, 0.03, 0, 0.064, 0.055);
  pb.box(M.blued, 0.003, 0.02, 0.022, -0.0125, 0.075, 0.055);
  pb.box(M.blued, 0.003, 0.02, 0.022, 0.0125, 0.075, 0.055);
  pb.torus(M.blued, 0.0068, 0.0017, 0, 0.0755, 0.06);
  pb.torus(M.ghost, 0.0066, 0.0006, 0, 0.0755, 0.0619);
  // Side-saddle shell carrier
  pb.box(M.black, 0.004, 0.03, 0.115, -0.02, 0.03, -0.03);
  for (let i = 0; i < 5; i++) {
    const z = -0.075 + i * 0.0225;
    pb.cylY(M.hull, 0.0095, 0.04, -0.0305, 0.036, z, 12);
    pb.cylY(M.brass, 0.0099, 0.012, -0.0305, 0.01, z, 12);
    pb.box(M.polymer, 0.012, 0.012, 0.021, -0.0285, 0.03, z);
  }
  // Tactical stock + pistol grip
  pb.box(M.polymer, 0.03, 0.095, 0.042, 0, -0.05, 0.085, -0.35, 0, 0);
  pb.box(M.polymer, 0.034, 0.045, 0.2, 0, 0.02, 0.19, 0.06, 0, 0);
  pb.box(M.polymer, 0.028, 0.03, 0.12, 0, -0.012, 0.22, 0.22, 0, 0);
  pb.box(M.polymer, 0.036, 0.12, 0.02, 0, 0.002, 0.295);
  pb.build(group);

  // Reciprocating ribbed pump forend
  const pump = new THREE.Group();
  const fb = new PartBuilder();
  fb.cylZ(M.polymer, 0.021, 0.165, 0, 0.019, -0.3, 20);
  for (let i = 0; i < 10; i++) fb.cylZ(M.polymer, 0.0234, 0.006, 0, 0.019, -0.228 - i * 0.016, 20);
  fb.box(M.steel, 0.003, 0.006, 0.12, -0.013, 0.022, -0.175);
  fb.box(M.steel, 0.003, 0.006, 0.12, 0.013, 0.022, -0.175);
  fb.build(pump);
  group.add(pump);

  const rightHand = buildGripHand(M);
  rightHand.position.set(0, -0.05, 0.085);
  group.add(rightHand);
  const leftHand = buildSupportHand(M, 0.022);
  const leftHandBase = new THREE.Vector3(0, 0.019, -0.3);
  leftHand.position.copy(leftHandBase);
  pump.add(leftHand);

  // Loose shell carried by the support hand during reloads
  const loadShell = new THREE.Group();
  const lb = new PartBuilder();
  lb.cylZ(M.hull, 0.0095, 0.044, 0, 0, -0.008, 12);
  lb.cylZ(M.brass, 0.0099, 0.014, 0, 0, 0.021, 12);
  lb.build(loadShell);
  loadShell.position.set(0.004, 0.012, -0.012);
  loadShell.visible = false;
  leftHand.add(loadShell);

  return {
    group, pump, leftHand, leftHandBase, loadShell,
    muzzle: marker(group, 0, 0.045, -0.605),
    port: marker(group, 0.022, 0.042, -0.05),
  };
}

// ---------------------------------------------------------------------------
// MP7A2 / M249 / M110 — rigged Blender viewmodels (fps_mp7 / fps_lmg / fps_dmr).
// Anchors mirror tools/fps_anchors.json + tools/build_new_weapons.py exactly.
// ---------------------------------------------------------------------------
const RIG_SPECS = {
  mp7: {
    key: 'fpsMp7', sightY: 0.098, boreY: 0.036,
    // Red dot floats inside the hollow micro-sight tube (z = +0.01 .. -0.05), ahead of its lens pane.
    reticle: { z: -0.02, size: 0.0105, color: [3.4, 0.2, 0.12], idle: 0.3 },
    muzzle: [0, 0.036, -0.425], port: [0.018, 0.042, -0.045],
    grip: [0, -0.048, 0.025], support: [0, -0.022, -0.155], supportR: 0.014,
    mag: [0.024, 0.086, 0.03, 0, -0.115, 0.03],
    recv: [0.06, -0.24], stockZ: 0.19, barrelR: 0.017, width: 0.036,
  },
  lmg: {
    key: 'fpsLmg', sightY: 0.122, boreY: 0.048,
    // Holographic ring sits just shooter-side of the combat optic's lens pane (z = -0.035).
    reticle: { z: -0.033, size: 0.0135, color: [3.2, 0.24, 0.12], idle: 0.3 },
    muzzle: [0, 0.048, -0.655], port: [0.028, 0.044, -0.065],
    grip: [0, -0.05, 0.065], support: [0, -0.002, -0.29], supportR: 0.022,
    mag: [0.07, 0.09, 0.11, -0.004, -0.078, -0.09],
    recv: [0.09, -0.16], stockZ: 0.28, barrelR: 0.011, width: 0.05,
  },
  dmr: {
    key: 'fpsDmr', sightY: 0.118, boreY: 0.047,
    // Mil-dot is drawn on the ocular glass (z = +0.0125); the scope body itself is opaque.
    reticle: { z: 0.0138, size: 0.033, color: [1.9, 0.2, 0.14], idle: 0.04 },
    muzzle: [0, 0.047, -0.715], port: [0.02, 0.05, -0.052],
    grip: [0, -0.048, 0.042], support: [0, 0.004, -0.285], supportR: 0.019,
    mag: [0.026, 0.1, 0.06, 0, -0.082, -0.092],
    recv: [0.06, -0.14], stockZ: 0.3, barrelR: 0.0105, width: 0.034,
  },
};

function addOpticReticle(group, s, texture) {
  const r = s.reticle;
  const mat = new THREE.MeshBasicMaterial({
    map: texture, transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, fog: false,
  });
  mat.color.setRGB(r.color[0], r.color[1], r.color[2]);
  const reticle = new THREE.Mesh(new THREE.PlaneGeometry(r.size, r.size), mat);
  reticle.position.set(0, s.sightY, r.z);
  reticle.renderOrder = 10;
  reticle.frustumCulled = false;
  group.add(reticle);
  return reticle;
}

function finishRig(group, s, parts, reticleTexture) {
  return {
    group,
    mag: parts.mag,
    leftHand: parts.leftHand,
    leftHandBase: parts.leftHandBase,
    reticle: addOpticReticle(group, s, reticleTexture),
    reticleIdle: s.reticle.idle,
    muzzle: marker(group, s.muzzle[0], s.muzzle[1], s.muzzle[2]),
    port: marker(group, s.port[0], s.port[1], s.port[2]),
  };
}

/** Procedural stand-in with the same part contract, used only when a rigged GLB failed to load. */
function buildFallbackGun(M, s, reticleTexture) {
  const group = new THREE.Group();
  const pb = new PartBuilder();
  const [zr, zf] = s.recv;
  const by = s.boreY;
  const sy = s.sightY;
  const mz = s.muzzle[2] + 0.004;

  // Receiver, fire-control housing, top rail, ejection port
  pb.box(M.black, s.width, 0.05, zr - zf, 0, by, (zr + zf) / 2);
  pb.box(M.black, s.width - 0.004, 0.03, (zr - zf) * 0.6, 0, by - 0.036, zr - (zr - zf) * 0.4);
  addRail(pb, M.black, 0, by + 0.028, zf, zr, 0, 1);
  pb.box(M.dark, 0.002, 0.014, 0.05, s.width / 2 + 0.0004, s.port[1], s.port[2]);
  // Barrel / suppressor + bore
  pb.cylZ(M.blued, s.barrelR, zf - mz, 0, by, (zf + mz) / 2, 20);
  pb.disc(M.dark, s.barrelR * 0.45, 0, by, mz - 0.0005, PI);
  // Pistol grip + stock
  pb.box(M.polymer, 0.028, 0.09, 0.04, s.grip[0], s.grip[1], s.grip[2], -0.28, 0, 0);
  pb.box(M.polymer, 0.032, 0.044, s.stockZ - zr, 0, by, (s.stockZ + zr) / 2);
  pb.box(M.polymer, 0.036, 0.1, 0.014, 0, by - 0.02, s.stockZ);
  // Forend under the support hand
  pb.box(M.polymer, s.supportR * 2, s.supportR * 2, 0.11, s.support[0], s.support[1], s.support[2]);
  pb.box(M.black, s.supportR * 1.6, Math.max(0.004, by - s.support[1]), 0.1, 0, (by + s.support[1]) / 2, s.support[2]);
  // Open-window optic centred on the sight line
  const rz = s.reticle.z;
  const railTop = by + 0.031;
  pb.box(M.black, 0.03, Math.max(0.004, sy - 0.021 - railTop), 0.06, 0, (sy - 0.021 + railTop) / 2, rz);
  pb.box(M.black, 0.0035, 0.042, 0.05, -0.0195, sy, rz);
  pb.box(M.black, 0.0035, 0.042, 0.05, 0.0195, sy, rz);
  pb.box(M.black, 0.0425, 0.0035, 0.05, 0, sy + 0.0225, rz);
  pb.box(M.black, 0.0425, 0.0035, 0.05, 0, sy - 0.0225, rz);
  pb.plane(M.lens, 0.036, 0.04, 0, sy, rz - 0.004);
  pb.build(group);

  const mag = new THREE.Group();
  const mb = new PartBuilder();
  mb.box(M.black, s.mag[0], s.mag[1], s.mag[2], s.mag[3], s.mag[4], s.mag[5]);
  mb.build(mag);
  group.add(mag);

  const rightHand = buildGripHand(M);
  rightHand.position.set(s.grip[0], s.grip[1], s.grip[2]);
  group.add(rightHand);
  const leftHand = buildSupportHand(M, s.supportR);
  const leftHandBase = new THREE.Vector3(s.support[0], s.support[1], s.support[2]);
  leftHand.position.copy(leftHandBase);
  group.add(leftHand);

  return finishRig(group, s, { mag, leftHand, leftHandBase }, reticleTexture);
}

/** Mounts a rigged FPS GLB: wraps its 'Mag' and 'FPS_LeftArm' nodes in animatable pivots. */
function mountFpsRig(vm, s, reticleTexture) {
  const group = new THREE.Group();
  group.add(vm);
  const mag = wrapPart(group, findNode(vm, 'Mag'));
  const leftHand = wrapPart(group, findNode(vm, 'FPS_LeftArm'));
  const leftHandBase = leftHand.position.clone();
  return finishRig(group, s, { mag, leftHand, leftHandBase }, reticleTexture);
}

function buildMp7(M, reticleTexture, assets = null) {
  const s = RIG_SPECS.mp7;
  if (assets?.models?.fpsMp7 && typeof assets.cloneViewmodel === 'function') {
    try {
      const vm = assets.cloneViewmodel('fpsMp7');
      if (vm) return mountFpsRig(vm, s, reticleTexture);
    } catch (err) {
      console.warn('[weapons] fpsMp7 viewmodel failed, using procedural MP7', err);
    }
  }
  return buildFallbackGun(M, s, reticleTexture);
}

function buildLmg(M, reticleTexture, assets = null) {
  const s = RIG_SPECS.lmg;
  if (assets?.models?.fpsLmg && typeof assets.cloneViewmodel === 'function') {
    try {
      const vm = assets.cloneViewmodel('fpsLmg');
      if (vm) return mountFpsRig(vm, s, reticleTexture);
    } catch (err) {
      console.warn('[weapons] fpsLmg viewmodel failed, using procedural M249', err);
    }
  }
  return buildFallbackGun(M, s, reticleTexture);
}

function buildDmr(M, reticleTexture, assets = null) {
  const s = RIG_SPECS.dmr;
  if (assets?.models?.fpsDmr && typeof assets.cloneViewmodel === 'function') {
    try {
      const vm = assets.cloneViewmodel('fpsDmr');
      if (vm) return mountFpsRig(vm, s, reticleTexture);
    } catch (err) {
      console.warn('[weapons] fpsDmr viewmodel failed, using procedural M110', err);
    }
  }
  return buildFallbackGun(M, s, reticleTexture);
}

// ---------------------------------------------------------------------------
// Runtime scratch
// ---------------------------------------------------------------------------
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _upv = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _prev = new THREE.Vector3();

// ---------------------------------------------------------------------------
// WeaponSystem
// ---------------------------------------------------------------------------
export class WeaponSystem {
  constructor(camera, scene, textures, sound, assets = null) {
    this.camera = camera;
    this.scene = scene;
    this.textures = textures || {};
    this.sound = sound || null;
    this.assets = assets;
    this.manageFov = true;
    this.baseFov = camera.fov;

    if (!camera.parent) scene.add(camera); // camera children only render when the camera is in the graph

    this.materials = createMaterials(this.textures);
    this._flashTex = makeFlashTexture();
    this._glowTex = makeGlowTexture();
    this._reticleTex = makeReticleTexture();
    this._redDotTex = makeRedDotTexture();
    this._milDotTex = makeMilDotTexture();
    this._owned = new Set(STARTER_WEAPONS);

    // --- viewmodel hierarchy ------------------------------------------------
    this.root = new THREE.Group();
    this.root.name = 'WeaponViewmodelRoot';
    camera.add(this.root);
    this.rig = new THREE.Group();
    this.root.add(this.rig);

    const M = this.materials;
    this.models = {
      m9: buildM9(M, this.assets),
      mp7: buildMp7(M, this._redDotTex, this.assets),
      m4: buildM4(M, this._reticleTex, this.assets),
      m870: buildM870(M, this.assets),
      lmg: buildLmg(M, this._reticleTex, this.assets),
      dmr: buildDmr(M, this._milDotTex, this.assets),
    };
    for (const id of WEAPON_ORDER) {
      this.models[id].group.visible = false;
      this.rig.add(this.models[id].group);
    }

    this._buildMuzzleFlash();
    this._buildPools();

    // --- state --------------------------------------------------------------
    this._ammo = {};
    this._sway = { x: 0, y: 0, roll: 0 };
    this._rk = { z: 0, vz: 0, rx: 0, vrx: 0, rz: 0, vrz: 0, ry: 0, vry: 0 };
    this._lastYaw = null;
    this._lastPitch = 0;
    this._explosions = [];
    this.reset();
  }

  // ------------------------------------------------------------------ setup
  _buildMuzzleFlash() {
    const mat = new THREE.MeshBasicMaterial({
      map: this._flashTex, transparent: true, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    mat.color.setRGB(3.0, 2.3, 1.5);
    this._flashMat = mat;
    this._flash = new THREE.Group();
    // Front-facing star
    const star = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    // Two crossed tongues along the bore
    const tongueGeo = new THREE.PlaneGeometry(0.7, 1.7);
    tongueGeo.rotateX(-PI / 2);
    tongueGeo.translate(0, 0, -0.78);
    const t1 = new THREE.Mesh(tongueGeo, mat);
    const t2 = new THREE.Mesh(tongueGeo, mat);
    t2.rotation.z = PI / 2;
    for (const m of [star, t1, t2]) {
      m.frustumCulled = false;
      m.renderOrder = 12;
      this._flash.add(m);
    }
    this._flash.visible = false;
    this.rig.add(this._flash);

    // Always-on light (intensity 0 when idle) avoids light-count recompiles.
    this._muzzleLight = new THREE.PointLight(0xffa348, 0, 16, 2);
    this._muzzleLight.position.set(0.06, -0.04, -0.85);
    this.root.add(this._muzzleLight);
  }

  _buildPools() {
    const M = this.materials;
    const scene = this.scene;

    // Brass casings
    this._casings = [];
    const brassGeo = new THREE.CylinderGeometry(0.005, 0.005, 0.02, 8);
    for (let i = 0; i < 22; i++) {
      const mesh = new THREE.Mesh(brassGeo, M.brass);
      mesh.visible = false;
      mesh.castShadow = false;
      scene.add(mesh);
      this._casings.push({ obj: mesh, kind: 'brass', vel: new THREE.Vector3(), av: new THREE.Vector3(), life: 0, active: false, bounces: 0, radius: 0.006, baseScale: new THREE.Vector3(1, 1, 1) });
    }
    // Shotgun hulls
    for (let i = 0; i < 8; i++) {
      const g = new THREE.Group();
      const pb = new PartBuilder();
      pb.cylY(M.hull, 0.0098, 0.046, 0, 0.008, 0, 10);
      pb.cylY(M.brass, 0.0102, 0.015, 0, -0.022, 0, 10);
      pb.build(g);
      g.traverse((o) => { o.frustumCulled = true; });
      g.visible = false;
      scene.add(g);
      this._casings.push({ obj: g, kind: 'hull', vel: new THREE.Vector3(), av: new THREE.Vector3(), life: 0, active: false, bounces: 0, radius: 0.011, baseScale: new THREE.Vector3(1, 1, 1) });
    }

    // Smoke puffs
    this._smoke = [];
    const smokeMap = this.textures.smokePuff || this._glowTex;
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.SpriteMaterial({ map: smokeMap, transparent: true, opacity: 0, depthWrite: false });
      const spr = new THREE.Sprite(mat);
      spr.visible = false;
      spr.renderOrder = 6;
      scene.add(spr);
      this._smoke.push({ obj: spr, vel: new THREE.Vector3(), life: 0, maxLife: 1, size: 0.1, grow: 1, opacity: 0.2, active: false });
    }

    // Frag grenades
    this._frags = [];
    for (let i = 0; i < MAX_FRAGS; i++) {
      const g = new THREE.Group();
      const pb = new PartBuilder();
      pb.capsule(M.olive, 0.03, 0.022, 0, 0, 0);
      pb.cylY(M.olive, 0.0315, 0.006, 0, 0.0, 0, 16);
      pb.cylY(M.steel, 0.011, 0.02, 0, 0.048, 0, 10);
      pb.box(M.steel, 0.009, 0.052, 0.004, 0, 0.026, 0.03, 0.22, 0, 0);
      pb.torus(M.steel, 0.01, 0.0014, 0.016, 0.055, 0);
      pb.build(g);
      g.traverse((o) => { o.frustumCulled = true; o.castShadow = true; });
      g.visible = false;
      scene.add(g);
      this._frags.push({ obj: g, vel: new THREE.Vector3(), av: new THREE.Vector3(), fuse: 0, active: false, bounceCd: 0 });
    }

    // Road flares
    this._flares = [];
    for (let i = 0; i < MAX_FLARES; i++) {
      const g = new THREE.Group();
      const pb = new PartBuilder();
      pb.cylY(M.flareBody, 0.011, 0.2, 0, 0, 0, 12);
      pb.cylY(M.polymer, 0.0125, 0.022, 0, -0.1, 0, 12);
      pb.cylY(M.steel, 0.008, 0.012, 0, 0.104, 0, 10);
      pb.build(g);
      g.traverse((o) => { o.frustumCulled = true; });
      const haloMat = new THREE.SpriteMaterial({ map: this._glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      haloMat.color.setRGB(2.6, 0.22, 0.12);
      const halo = new THREE.Sprite(haloMat);
      halo.position.set(0, 0.115, 0);
      const coreMat = new THREE.SpriteMaterial({ map: this._glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      coreMat.color.setRGB(4.0, 2.2, 1.9);
      const core = new THREE.Sprite(coreMat);
      core.position.set(0, 0.115, 0);
      g.add(halo, core);
      g.visible = false;
      scene.add(g);
      this._flares.push({ obj: g, halo, core, vel: new THREE.Vector3(), av: 0, life: 0, active: false, light: null, smokeT: 0, resting: false, seed: Math.random() * 100 });
    }
    // Fixed dynamic-light budget: two flare lights + one detonation flash.
    this._flareLights = [];
    for (let i = 0; i < 2; i++) {
      const l = new THREE.PointLight(0xff2a14, 0, FLARE.lightDistance, 2);
      l.castShadow = false;
      scene.add(l);
      this._flareLights.push({ light: l, owner: null });
    }
    this._boomLight = new THREE.PointLight(0xffb060, 0, 42, 2);
    this._boomLight.castShadow = false;
    scene.add(this._boomLight);
  }

  _sfx(name, ...args) {
    const s = this.sound;
    if (s && typeof s[name] === 'function') {
      try { s[name](...args); } catch (e) { /* audio must never break gameplay */ }
    }
  }

  get current() {
    return WEAPON_CONFIGS[WEAPON_ORDER[this.weaponIndex]];
  }

  get currentModel() {
    return this.models[WEAPON_ORDER[this.weaponIndex]];
  }

  // -------------------------------------------------------------- public API
  reset() {
    for (const id of WEAPON_ORDER) {
      const c = WEAPON_CONFIGS[id];
      this._ammo[id] = { ammo: c.magSize, reserve: c.reserveStart };
    }
    this._owned = new Set(STARTER_WEAPONS);
    this.frags = 2;
    this.flares = 2;
    this.weaponIndex = DEFAULT_WEAPON_INDEX;
    this._pendingIndex = DEFAULT_WEAPON_INDEX;
    this._switchPhase = 0; // weapon starts ready and visible on frame 0
    this._switchT = 0;
    this._reload = null;
    this._fireCooldown = 0;
    this._queuedShot = 0;
    this._triggerHeld = false;
    this._triggerPolled = false;
    this._bloom = 0;
    this._adsT = 0;
    this._sprintT = 0;
    this._moveT = 0;
    this._bobPhase = 0;
    this._flashT = 0;
    this._slideKick = 0;
    this._slideZ = 0;
    this._slideLocked = false;
    this._pumpT = -1;
    this._pumpDelay = 0;
    this._pumpEject = false;
    this._throwT = 0;
    this._throwCooldown = 0;
    this._clinkCooldown = 0;
    this._lastShotAge = 10;
    this._sway.x = this._sway.y = this._sway.roll = 0;
    const rk = this._rk;
    rk.z = rk.vz = rk.rx = rk.vrx = rk.rz = rk.vrz = rk.ry = rk.vry = 0;
    this._lastYaw = null;
    this._explosions.length = 0;

    for (const id of WEAPON_ORDER) this.models[id].group.visible = id === WEAPON_ORDER[this.weaponIndex];
    this._restParts();
    this._flash.visible = false;
    this._muzzleLight.intensity = 0;
    this._boomLight.intensity = 0;
    for (const c of this._casings) { c.active = false; c.obj.visible = false; }
    for (const s of this._smoke) { s.active = false; s.obj.visible = false; }
    for (const f of this._frags) { f.active = false; f.obj.visible = false; }
    for (const f of this._flares) { f.active = false; f.obj.visible = false; f.light = null; }
    for (const fl of this._flareLights) { fl.light.intensity = 0; fl.owner = null; }

    if (this.manageFov && Math.abs(this.camera.fov - this.baseFov) > 0.01) {
      this.camera.fov = this.baseFov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Accepts a slot index (0..5) or a weapon id. Returns false for invalid or locked weapons. */
  switchWeapon(indexOrId) {
    const index = this._resolveIndex(indexOrId);
    if (index < 0) return false;
    if (!this._owned.has(WEAPON_ORDER[index])) return false; // locked: buy it at the armory first
    if (index === this._pendingIndex) return true;
    this._applySwitch(index);
    return true;
  }

  /** Scroll-wheel cycling: steps through owned weapons only (dir > 0 next, dir < 0 previous). */
  cycleWeapon(dir = 1) {
    const n = WEAPON_ORDER.length;
    const step = dir < 0 ? -1 : 1;
    let i = this._pendingIndex;
    for (let k = 1; k < n; k++) {
      i = (i + step + n) % n;
      if (this._owned.has(WEAPON_ORDER[i])) return this.switchWeapon(i);
    }
    return false;
  }

  // ---- ownership / armory buy menu ------------------------------------------
  isOwned(id) {
    return this._owned.has(id);
  }

  /** Owned weapon ids in slot order. */
  getOwnedIds() {
    return WEAPON_ORDER.filter((id) => this._owned.has(id));
  }

  /** Grants a weapon with a full magazine + starting reserve. Returns false for an unknown id. */
  unlockWeapon(id, autoEquip = true) {
    const index = WEAPON_ORDER.indexOf(id);
    if (index < 0) return false;
    const c = WEAPON_CONFIGS[id];
    if (index === this.weaponIndex) this._cancelReload();
    this._owned.add(id);
    const st = this._ammo[id];
    st.ammo = c.magSize;
    st.reserve = Math.max(st.reserve, c.reserveStart);
    if (id === 'm9') this._slideLocked = false;
    if (autoEquip) this.switchWeapon(index);
    return true;
  }

  /** Tops up magazine + reserve (to reserveMax) on every owned weapon. */
  refillAllAmmo() {
    this._cancelReload();
    for (const id of this._owned) {
      const c = WEAPON_CONFIGS[id];
      const st = this._ammo[id];
      st.ammo = c.magSize;
      st.reserve = c.reserveMax;
    }
    this._slideLocked = false;
  }

  restockThrowables() {
    this.frags = MAX_FRAGS;
    this.flares = MAX_FLARES;
  }

  _resolveIndex(v) {
    if (typeof v === 'string' && Number.isNaN(Number(v))) return WEAPON_ORDER.indexOf(v);
    const n = Number(v);
    if (!Number.isFinite(n)) return -1;
    const i = n | 0;
    return i >= 0 && i < WEAPON_ORDER.length ? i : -1;
  }

  _applySwitch(index) {
    this._pendingIndex = index;
    this._cancelReload();
    this._queuedShot = 0;
    if (this._switchPhase !== 1) {
      if (index === this.weaponIndex) {
        this._switchPhase = 2; // changed our mind mid-lower: raise the same gun
      } else {
        this._switchPhase = 1;
        if (this._switchT > 1) this._switchT = 1;
      }
    }
  }

  startReload() {
    if (this._reload || this._switchPhase === 1) return false;
    const cfg = this.current;
    const st = this._ammo[cfg.id];
    if (st.ammo >= cfg.magSize || st.reserve <= 0) return false;
    if (cfg.shellReload) {
      const shells = Math.min(cfg.magSize - st.ammo, st.reserve);
      const tIn = 0.42;
      const tOut = 0.4;
      this._reload = { t: 0, total: tIn + shells * cfg.reloadTime + tOut, tIn, tOut, tShell: cfg.reloadTime, shells, loaded: 0, needPump: st.ammo === 0, applied: false };
    } else {
      this._reload = { t: 0, total: cfg.reloadTime, applied: false, wasEmpty: st.ammo === 0 };
    }
    this._sfx('playReload', cfg.id);
    return true;
  }

  addAmmo(fraction = 0.5) {
    for (const id of WEAPON_ORDER) {
      const c = WEAPON_CONFIGS[id];
      const st = this._ammo[id];
      st.reserve = Math.min(c.reserveMax, st.reserve + Math.max(1, Math.ceil(c.reserveMax * fraction)));
    }
  }

  addThrowables(frags = 0, flares = 0) {
    this.frags = clamp(this.frags + (frags | 0), 0, MAX_FRAGS);
    this.flares = clamp(this.flares + (flares | 0), 0, MAX_FLARES);
  }

  throwFrag(origin, dir) {
    if (this.frags <= 0 || this._throwCooldown > 0) return false;
    const f = this._frags.find((e) => !e.active);
    if (!f) return false;
    this.frags--;
    this._beginThrow();
    _v1.copy(dir).normalize();
    f.obj.position.copy(origin).addScaledVector(_v1, 0.45);
    f.obj.position.y = Math.max(f.obj.position.y - 0.08, FRAG.bodyRadius + 0.02);
    f.vel.copy(_v1).multiplyScalar(FRAG.speed);
    f.vel.y += FRAG.lift;
    f.av.set(rand(-9, 9), rand(-5, 5), rand(-9, 9));
    f.fuse = FRAG.fuse;
    f.bounceCd = 0;
    f.active = true;
    f.obj.visible = true;
    this._sfx('playGrenadeThrow');
    return true;
  }

  throwFlare(origin, dir) {
    if (this.flares <= 0 || this._throwCooldown > 0) return false;
    const f = this._flares.find((e) => !e.active);
    if (!f) return false;
    this.flares--;
    this._beginThrow();
    _v1.copy(dir).normalize();
    f.obj.position.copy(origin).addScaledVector(_v1, 0.45);
    f.obj.position.y = Math.max(f.obj.position.y - 0.08, FLARE.bodyRadius + 0.02);
    f.obj.rotation.set(0, rand(PI * 2), 0);
    f.vel.copy(_v1).multiplyScalar(FLARE.speed);
    f.vel.y += FLARE.lift;
    f.av = rand(8, 14);
    f.life = FLARE.burn;
    f.resting = false;
    f.smokeT = 0;
    f.active = true;
    f.obj.visible = true;
    this._assignFlareLight(f);
    this._sfx('playGrenadeThrow');
    this._sfx('playFlareIgnite');
    return true;
  }

  /** World positions of burning flares (handy for AI distraction / diagnostics). */
  getActiveFlares() {
    const out = [];
    for (const f of this._flares) if (f.active) out.push(f.obj.position);
    return out;
  }

  tryFire(isHoldingTrigger, isAds, camera) {
    this._triggerPolled = true;
    const pressed = !!isHoldingTrigger && !this._triggerHeld;
    this._triggerHeld = !!isHoldingTrigger;
    if (!isHoldingTrigger && this._queuedShot <= 0) return null;
    if (this._switchPhase === 1 || this._switchT > 0.45 || this._throwT > 0.2) return null;

    const cfg = this.current;
    const st = this._ammo[cfg.id];
    let wants = cfg.auto ? !!isHoldingTrigger : pressed || this._queuedShot > 0;
    if (!wants) return null;

    if (this._fireCooldown > 0) {
      // Buffer semi-auto presses that land just before the action cycles.
      if (!cfg.auto && pressed && this._fireCooldown < 0.14) this._queuedShot = 0.16;
      return null;
    }

    if (this._reload) {
      if (cfg.shellReload && st.ammo > 0 && pressed) {
        this._cancelReload(); // interrupt shell-by-shell reload and fire
      } else {
        return null;
      }
    }

    if (st.ammo <= 0) {
      this._queuedShot = 0;
      if (st.reserve > 0) {
        this.startReload();
      } else if (pressed) {
        this._sfx('playEmptyClick');
        this._rk.rx += 0.006;
      }
      return null;
    }

    // ---- discharge --------------------------------------------------------
    this._queuedShot = 0;
    st.ammo--;
    this._fireCooldown = cfg.fireInterval;
    this._lastShotAge = 0;

    const cam = camera || this.camera;
    const origin = cam.getWorldPosition(new THREE.Vector3());
    cam.getWorldQuaternion(_quat);
    _fwd.set(0, 0, -1).applyQuaternion(_quat);
    _right.set(1, 0, 0).applyQuaternion(_quat);
    _upv.set(0, 1, 0).applyQuaternion(_quat);

    const cone = Math.tan(this._computeSpread(isAds ? Math.max(this._adsT, 0.85) : this._adsT));
    const rays = [];
    for (let i = 0; i < cfg.pellets; i++) {
      const a = Math.random() * PI * 2;
      const r = cone * Math.sqrt(Math.random());
      const d = new THREE.Vector3()
        .copy(_fwd)
        .addScaledVector(_right, Math.cos(a) * r)
        .addScaledVector(_upv, Math.sin(a) * r)
        .normalize();
      rays.push({ origin: origin.clone(), dir: d });
    }

    const model = this.currentModel;
    const muzzlePos = model.muzzle.getWorldPosition(new THREE.Vector3());

    // Camera recoil for the controller
    const adsMul = isAds ? 0.72 : 1;
    const recoilPitch = cfg.recoilPitch * rand(0.85, 1.15) * adsMul;
    const recoilYaw = cfg.recoilYaw * rand(-1, 1) * adsMul;

    // Viewmodel recoil spring impulse
    const rk = this._rk;
    const vmMul = lerp(1, 0.55, this._adsT);
    rk.z = Math.min(rk.z + cfg.kickBack * vmMul, cfg.kickBack * 2.2);
    rk.rx = Math.min(rk.rx + cfg.kickRot * vmMul, cfg.kickRot * 2.4);
    rk.rz += rand(-1, 1) * cfg.kickRot * 0.35 * vmMul;
    rk.ry += rand(-1, 1) * cfg.kickRot * 0.2 * vmMul;
    rk.vz += cfg.kickBack * 4;

    this._bloom = Math.min(this._bloom + cfg.spreadKick, cfg.spreadMax);

    // Muzzle flash + light + smoke
    this._flashT = 0.055;
    this._flash.visible = true;
    this._flash.position.copy(model.muzzle.position);
    this._flash.rotation.z = Math.random() * PI * 2;
    const fs = cfg.flashScale * rand(0.8, 1.2) * lerp(1, 0.6, this._adsT);
    this._flash.scale.set(fs, fs, fs * rand(0.8, 1.3));
    this._muzzleLight.intensity = cfg.flashIntensity * rand(0.85, 1.15);
    _v1.copy(_fwd).multiplyScalar(0.55).addScaledVector(_upv, 0.3);
    this._spawnSmoke(muzzlePos, _v1, cfg.id === 'm870' ? 0.2 : 0.11, cfg.id === 'm870' ? 1.3 : 0.95, 0xa3a09a, 0.2);
    if (cfg.id === 'm870') {
      _v1.multiplyScalar(1.6);
      this._spawnSmoke(muzzlePos, _v1, 0.14, 1.0, 0x8f8d88, 0.16);
    }

    // Action cycling
    if (cfg.id === 'm9') {
      this._slideKick = 1;
      if (st.ammo === 0) this._slideLocked = true;
      this._ejectCasing('m9');
    } else if (cfg.id === 'm870') {
      this._pumpDelay = 0.17;
      this._pumpEject = true;
    } else {
      this._ejectCasing(cfg.id); // mp7 / m4 / lmg / dmr: gas-operated, brass out the port
    }

    this._sfx('playGunshot', cfg.id);

    return { weapon: cfg, rays, muzzlePos, recoilPitch, recoilYaw };
  }

  update(dt, elapsed, state) {
    state = state || {};
    dt = clamp(dt || 0, 0, 0.05);
    this._explosions = [];
    const cfg = this.current;
    const model = this.currentModel;
    const st = this._ammo[cfg.id];
    const env = state.env || null;

    // Trigger bookkeeping: if nobody polled tryFire this frame the trigger is up.
    if (!this._triggerPolled) this._triggerHeld = false;
    this._triggerPolled = false;

    this._fireCooldown = Math.max(0, this._fireCooldown - dt);
    this._queuedShot = Math.max(0, this._queuedShot - dt);
    this._throwCooldown = Math.max(0, this._throwCooldown - dt);
    this._clinkCooldown = Math.max(0, this._clinkCooldown - dt);
    this._throwT = Math.max(0, this._throwT - dt);
    this._lastShotAge += dt;
    this._bloom = Math.max(0, this._bloom - cfg.spreadRecovery * dt * (0.6 + this._bloom / cfg.spreadMax * 1.4));

    // ---- weapon switching ---------------------------------------------------
    if (this._switchPhase === 1) {
      this._switchT += dt / 0.17;
      if (this._switchT >= 1) {
        this._switchT = 1;
        this._activate(this._pendingIndex);
        this._switchPhase = 2;
      }
    } else if (this._switchPhase === 2) {
      this._switchT -= dt / 0.26;
      if (this._switchT <= 0) {
        this._switchT = 0;
        this._switchPhase = 0;
      }
    }

    // ---- reload -------------------------------------------------------------
    this._updateReload(dt);

    // ---- blends ---------------------------------------------------------------
    const moving = !!state.isMoving;
    const sprinting = !!state.isSprinting && moving;
    const busy = !!this._reload || this._switchPhase !== 0 || this._throwT > 0;
    const adsTarget = state.isAds && !busy && !sprinting ? 1 : 0;
    this._adsT += (adsTarget - this._adsT) * damp(cfg.adsSpeed, dt);
    if (Math.abs(adsTarget - this._adsT) < 0.0015) this._adsT = adsTarget;
    const sprintTarget = sprinting && !this._reload && this._lastShotAge > 0.3 ? 1 : 0;
    this._sprintT += (sprintTarget - this._sprintT) * damp(9, dt);
    this._moveT += ((moving ? 1 : 0) - this._moveT) * damp(8, dt);
    const adsT = this._adsT;

    // ---- FOV ------------------------------------------------------------------
    if (this.manageFov) {
      const fov = lerp(this.baseFov, this.baseFov * cfg.adsFovScale, adsT);
      if (Math.abs(this.camera.fov - fov) > 0.01) {
        this.camera.fov = fov;
        this.camera.updateProjectionMatrix();
      }
    }

    // ---- look inertia (derived from real camera rotation, unit independent) ----
    this.camera.getWorldDirection(_fwd);
    const yaw = Math.atan2(-_fwd.x, -_fwd.z);
    const pitch = Math.asin(clamp(_fwd.y, -1, 1));
    let yawRate = 0;
    let pitchRate = 0;
    if (this._lastYaw !== null && dt > 1e-5) {
      let dy = yaw - this._lastYaw;
      if (dy > PI) dy -= PI * 2;
      else if (dy < -PI) dy += PI * 2;
      yawRate = dy / dt;
      pitchRate = (pitch - this._lastPitch) / dt;
    }
    this._lastYaw = yaw;
    this._lastPitch = pitch;
    const swayMul = lerp(1, 0.3, adsT);
    const sk = damp(9, dt);
    this._sway.x += (clamp(yawRate * 0.009, -0.035, 0.035) * swayMul - this._sway.x) * sk;
    this._sway.y += (clamp(-pitchRate * 0.009, -0.03, 0.03) * swayMul - this._sway.y) * sk;
    this._sway.roll += (clamp(yawRate * 0.035, -0.16, 0.16) * swayMul - this._sway.roll) * sk;

    // ---- walk / sprint bob ------------------------------------------------------
    const speed = state.moveSpeed > 0 ? state.moveSpeed : sprinting ? 7.5 : 4.5;
    this._bobPhase += dt * clamp(speed * 2.1, 6, 15) * this._moveT;
    const bobAmp = lerp(0.0065, 0.017, this._sprintT) * this._moveT * lerp(1, 0.12, adsT);
    const bobX = Math.cos(this._bobPhase * 0.5) * bobAmp * 1.25;
    const bobY = -Math.abs(Math.sin(this._bobPhase * 0.5)) * bobAmp * 1.5 + bobAmp * 0.6;
    const breath = Math.sin(elapsed * 1.6) * 0.0016 * lerp(1, 0.35, adsT);
    const breathX = Math.sin(elapsed * 0.9 + 1.3) * 0.0009 * lerp(1, 0.35, adsT);

    // ---- recoil spring ----------------------------------------------------------
    this._stepRecoil(dt);
    const rk = this._rk;

    // ---- action animation ---------------------------------------------------------
    this._updateActions(dt);

    // ---- compose rig transform ------------------------------------------------------
    const view = VIEW[cfg.id];
    const pos = this.rig.position;
    const rot = this.rig.rotation;
    pos.set(lerp(view.hip[0], view.ads[0], adsT), lerp(view.hip[1], view.ads[1], adsT), lerp(view.hip[2], view.ads[2], adsT));
    rot.set(view.hipRot[0] * (1 - adsT), view.hipRot[1] * (1 - adsT), view.hipRot[2] * (1 - adsT));

    pos.x += bobX + this._sway.x + breathX;
    pos.y += bobY + this._sway.y + breath;
    rot.y += this._sway.x * 1.6;
    rot.x += -this._sway.y * 1.4;
    rot.z += this._sway.roll + bobX * 1.8;

    pos.z += rk.z;
    pos.y += rk.rx * 0.045;
    rot.x += rk.rx;
    rot.z += rk.rz;
    rot.y += rk.ry;

    const sp = this._sprintT;
    if (sp > 0.001) {
      pos.x -= 0.035 * sp;
      pos.y -= 0.035 * sp;
      pos.z += 0.03 * sp;
      rot.y += 0.48 * sp;
      rot.x -= 0.16 * sp;
      rot.z += 0.12 * sp + Math.sin(this._bobPhase * 0.5) * 0.05 * sp;
    }

    const sw = this._switchT * this._switchT * (3 - 2 * this._switchT);
    if (sw > 0.001) {
      pos.y -= 0.3 * sw;
      pos.x += 0.04 * sw;
      rot.x -= 0.85 * sw;
      rot.z += 0.25 * sw;
    }

    if (this._throwT > 0) {
      const th = Math.sin(PI * (1 - this._throwT / 0.5));
      pos.y -= 0.12 * th;
      pos.x += 0.03 * th;
      rot.z -= 0.3 * th;
      rot.x -= 0.25 * th;
    }

    this._applyReloadPose(cfg, model, pos, rot);

    if (this._pumpT >= 0) {
      const pk = Math.sin(PI * this._pumpT);
      rot.x -= 0.035 * pk;
      pos.z += 0.012 * pk;
      rot.z += 0.03 * pk;
    }

    // Optic reticle (holo / red dot / mil-dot) brightens as the sight comes on axis
    if (model.reticle) {
      const idle = model.reticleIdle === undefined ? 0.3 : model.reticleIdle;
      model.reticle.material.opacity = idle + (1 - idle) * adsT;
    }

    // ---- muzzle flash decay -----------------------------------------------------------
    if (this._flashT > 0) {
      this._flashT -= dt;
      const k = clamp(this._flashT / 0.055, 0, 1);
      this._flashMat.opacity = 0.35 + 0.65 * k;
      if (this._flashT <= 0) this._flash.visible = false;
    }
    if (this._muzzleLight.intensity > 0) {
      this._muzzleLight.intensity *= Math.exp(-dt * 34);
      if (this._muzzleLight.intensity < 0.05) this._muzzleLight.intensity = 0;
    }
    if (this._boomLight.intensity > 0) {
      this._boomLight.intensity *= Math.exp(-dt * 8);
      if (this._boomLight.intensity < 0.1) this._boomLight.intensity = 0;
    }

    // ---- world-space simulation --------------------------------------------------------
    const colliders = (env && env.colliders) || null;
    this._updateCasings(dt);
    this._updateSmoke(dt);
    this._updateFrags(dt, colliders);
    this._updateFlares(dt, elapsed, colliders);

    // Slide-lock sanity: never stay locked open with rounds in the magazine.
    if (cfg.id === 'm9' && st.ammo > 0 && !this._reload) this._slideLocked = false;

    return { explosions: this._explosions };
  }

  getState() {
    const cfg = this.current;
    const st = this._ammo[cfg.id];
    return {
      weaponId: cfg.id,
      weaponIndex: this.weaponIndex,
      name: cfg.name,
      category: cfg.category,
      owned: this.getOwnedIds(),
      ammo: st.ammo,
      magSize: cfg.magSize,
      reserve: st.reserve,
      isReloading: !!this._reload,
      reloadProgress: this._reload ? clamp(this._reload.t / this._reload.total, 0, 1) : 0,
      frags: this.frags,
      flares: this.flares,
      spread: this._computeSpread(this._adsT),
      muzzleFlashActive: this._flashT > 0,
    };
  }

  dispose() {
    this.camera.remove(this.root);
    const drop = (o) => { if (o && o.parent) o.parent.remove(o); };
    for (const c of this._casings) drop(c.obj);
    for (const s of this._smoke) { drop(s.obj); s.obj.material.dispose(); }
    for (const f of this._frags) drop(f.obj);
    for (const f of this._flares) drop(f.obj);
    for (const fl of this._flareLights) drop(fl.light);
    drop(this._boomLight);
    this._flashTex.dispose();
    this._glowTex.dispose();
    this._reticleTex.dispose();
    this._redDotTex.dispose();
    this._milDotTex.dispose();
    for (const k in this.materials) this.materials[k].dispose();
  }

  // ---------------------------------------------------------------- internals
  _computeSpread(adsT) {
    const cfg = this.current;
    return (
      lerp(cfg.spreadHip, cfg.spreadAds, adsT) +
      cfg.spreadMove * this._moveT * lerp(1, 0.35, adsT) * (1 + this._sprintT) +
      this._bloom * lerp(1, 0.45, adsT)
    );
  }

  _activate(index) {
    this.weaponIndex = index;
    for (let i = 0; i < WEAPON_ORDER.length; i++) this.models[WEAPON_ORDER[i]].group.visible = i === index;
    this._restParts();
    this._bloom = 0;
    this._fireCooldown = Math.max(this._fireCooldown, 0.1);
    this._flash.visible = false;
    this._flashT = 0;
    this._pumpT = -1;
    this._pumpDelay = 0;
    this._pumpEject = false;
    const st = this._ammo[WEAPON_ORDER[index]];
    this._slideLocked = WEAPON_ORDER[index] === 'm9' && st.ammo === 0;
    this._slideKick = 0;
  }

  _restParts() {
    const { m4, m870 } = this.models;
    // Magazine-fed weapons: mag seated, support hand back on the gun.
    for (const id of WEAPON_ORDER) {
      const m = this.models[id];
      if (m.mag) {
        m.mag.position.set(0, 0, 0);
        m.mag.rotation.set(0, 0, 0);
      }
      if (m.leftHand && m.leftHandBase) m.leftHand.position.copy(m.leftHandBase);
    }
    m4.leftHand.rotation.set(0, 0, 0);
    m870.loadShell.visible = false;
    m870.pump.position.z = 0;
  }

  _cancelReload() {
    if (!this._reload) return;
    this._reload = null;
    this._restParts();
  }

  _beginThrow() {
    this._throwT = 0.5;
    this._throwCooldown = 0.75;
    this._cancelReload();
  }

  _updateReload(dt) {
    const r = this._reload;
    if (!r) return;
    const cfg = this.current;
    const st = this._ammo[cfg.id];
    r.t += dt;
    if (cfg.shellReload) {
      while (r.loaded < r.shells && r.t >= r.tIn + (r.loaded + 0.68) * r.tShell) {
        if (st.reserve <= 0 || st.ammo >= cfg.magSize) { r.loaded = r.shells; break; }
        st.ammo++;
        st.reserve--;
        r.loaded++;
        this._rk.rx += 0.012;
      }
      if (r.t >= r.total) {
        const needPump = r.needPump;
        this._reload = null;
        this._restParts();
        if (needPump) {
          this._pumpEject = false;
          this._pumpDelay = 0.02;
          this._fireCooldown = Math.max(this._fireCooldown, 0.5);
        }
      }
    } else {
      const p = r.t / r.total;
      if (!r.applied && p >= 0.64) {
        const need = Math.min(cfg.magSize - st.ammo, st.reserve);
        st.ammo += need;
        st.reserve -= need;
        r.applied = true;
        this._rk.rx += 0.02; // mag seating bump
      }
      if (cfg.id === 'm9' && this._slideLocked && p >= 0.84) {
        this._slideLocked = false;
        this._rk.z -= 0.008;
      }
      if (r.t >= r.total) {
        this._reload = null;
        this._restParts();
      }
    }
  }

  _applyReloadPose(cfg, model, pos, rot) {
    const r = this._reload;
    if (!r) return;
    const p = clamp(r.t / r.total, 0, 1);

    if (cfg.id === 'm870') {
      const e = ss(0, r.tIn, r.t) * (1 - ss(r.total - r.tOut, r.total, r.t));
      pos.y += 0.035 * e;
      pos.x -= 0.03 * e;
      rot.z -= 0.75 * e;
      rot.x += 0.3 * e;
      rot.y += 0.12 * e;
      const cyc = (r.t - r.tIn) / r.tShell;
      const inCycle = cyc >= 0 && cyc < r.shells;
      const c = inCycle ? cyc - Math.floor(cyc) : 0;
      // Hand travels pouch -> loading port, thumbs the shell home, returns.
      const reach = inCycle ? ss(0.0, 0.5, c) * (1 - ss(0.78, 1.0, c)) : 0;
      const push = inCycle ? ss(0.5, 0.7, c) : 0;
      const h = model.leftHand.position;
      const b = model.leftHandBase;
      // base (0,0.019,-0.30) ; pouch below-left ; port under the receiver
      const pouchX = -0.06, pouchY = -0.26, pouchZ = 0.16;
      const portX = 0.0, portY = -0.04, portZ = 0.22 - 0.02 * push;
      h.set(
        b.x + lerp(pouchX, portX, reach) * e,
        b.y + lerp(pouchY, portY, reach) * e,
        b.z + lerp(pouchZ, portZ, reach) * e,
      );
      model.loadShell.visible = inCycle && c < 0.7;
      model.loadShell.position.z = -0.012 - 0.03 * push;
      rot.x += 0.02 * push * (1 - ss(0.7, 0.8, c));
      return;
    }

    const e = ss(0, 0.13, p) * (1 - ss(0.86, 1, p));
    const drop = p < 0.36 ? ss(0.14, 0.3, p) : 1 - ss(0.42, 0.6, p);
    const seat = Math.exp(-Math.pow((p - 0.63) / 0.03, 2));
    const hand = ss(0.04, 0.15, p) * (1 - ss(0.7, 0.86, p));
    const h = model.leftHand.position;
    const b = model.leftHandBase;

    const k = RELOAD_POSE[cfg.id];
    if (k) {
      // mp7 / m4 / lmg / dmr: cant the gun, strip the mag, seat a fresh one, slap the bolt release.
      pos.y += k.dy * e;
      pos.x += k.dx * e;
      pos.y += k.seatY * seat;
      rot.z += k.rz * e;
      rot.x += k.rx * e;
      rot.y += k.ry * e;
      rot.z += k.slap * Math.exp(-Math.pow((p - 0.8) / 0.03, 2)); // bolt-release / charging slap
      model.mag.position.set(k.magX * drop, k.magY * drop, k.magZ * drop);
      model.mag.rotation.x = k.magRx * drop;
      h.set(
        b.x + k.handX * hand,
        b.y + (k.handY + k.handDropY * drop) * hand,
        b.z + (k.handZ + k.handDropZ * drop) * hand,
      );
    } else {
      // m9
      pos.y += 0.025 * e;
      pos.x -= 0.02 * e;
      pos.y += 0.006 * seat;
      rot.z -= 0.45 * e;
      rot.x += 0.36 * e;
      rot.y += 0.1 * e;
      const ax = model.magAxis;
      model.mag.position.set(0, ax.y * 0.22 * drop, ax.z * 0.22 * drop);
      h.set(b.x, b.y + (-0.045 + ax.y * 0.2 * drop) * hand, b.z + (0.02 + ax.z * 0.2 * drop) * hand);
    }
  }

  _stepRecoil(dt) {
    const rk = this._rk;
    // Two half-steps keep the stiff spring stable at low frame rates.
    const h = dt * 0.5;
    for (let i = 0; i < 2; i++) {
      rk.vz += (-210 * rk.z - 24 * rk.vz) * h;
      rk.z += rk.vz * h;
      rk.vrx += (-170 * rk.rx - 21 * rk.vrx) * h;
      rk.rx += rk.vrx * h;
      rk.vrz += (-150 * rk.rz - 16 * rk.vrz) * h;
      rk.rz += rk.vrz * h;
      rk.vry += (-150 * rk.ry - 16 * rk.vry) * h;
      rk.ry += rk.vry * h;
    }
  }

  _updateActions(dt) {
    // M9 slide: snaps back on each shot, locks open on empty.
    this._slideKick = Math.max(0, this._slideKick - dt * 12);
    const slideTarget = Math.max(this._slideKick, this._slideLocked ? 1 : 0);
    this._slideZ += (slideTarget - this._slideZ) * damp(55, dt);
    this.models.m9.slide.position.z = 0.034 * this._slideZ;

    // M870 pump: rack back, eject the spent hull, slam forward.
    if (this._pumpDelay > 0) {
      this._pumpDelay -= dt;
      if (this._pumpDelay <= 0) {
        this._pumpT = 0;
        this._sfx('playPumpAction');
      }
    }
    if (this._pumpT >= 0) {
      const prev = this._pumpT;
      this._pumpT += dt / 0.4;
      if (this._pumpEject && prev < 0.45 && this._pumpT >= 0.45) {
        this._pumpEject = false;
        this._ejectCasing('m870');
      }
      if (this._pumpT >= 1) this._pumpT = -1;
    }
    this.models.m870.pump.position.z = this._pumpT >= 0 ? 0.075 * Math.sin(PI * this._pumpT) : 0;
  }

  // ----------------------------------------------------------- casings / smoke
  _ejectCasing(weaponId) {
    const kind = weaponId === 'm870' ? 'hull' : 'brass';
    let c = null;
    let oldest = null;
    for (const e of this._casings) {
      if (e.kind !== kind) continue;
      if (!e.active) { c = e; break; }
      if (!oldest || e.life < oldest.life) oldest = e;
    }
    c = c || oldest;
    if (!c) return;
    const model = this.models[weaponId];
    model.port.getWorldPosition(c.obj.position);
    this.camera.getWorldQuaternion(_quat);
    _right.set(1, 0, 0).applyQuaternion(_quat);
    _upv.set(0, 1, 0).applyQuaternion(_quat);
    _fwd.set(0, 0, -1).applyQuaternion(_quat);
    const power = weaponId === 'm870' ? 0.8 : 1;
    c.vel.set(0, 0, 0)
      .addScaledVector(_right, rand(2.0, 3.1) * power)
      .addScaledVector(_upv, rand(1.5, 2.5) * power)
      .addScaledVector(_fwd, rand(-0.9, 0.3));
    c.av.set(rand(-28, 28), rand(-12, 12), rand(-28, 28));
    c.obj.quaternion.copy(_quat);
    c.obj.rotateX(PI / 2);
    if (kind === 'brass') c.baseScale.set(1, BRASS_SCALE[weaponId] || 1, 1);
    c.obj.scale.copy(c.baseScale);
    c.life = 4.5;
    c.bounces = 0;
    c.active = true;
    c.obj.visible = true;
  }

  _updateCasings(dt) {
    for (const c of this._casings) {
      if (!c.active) continue;
      c.life -= dt;
      if (c.life <= 0) {
        c.active = false;
        c.obj.visible = false;
        continue;
      }
      const p = c.obj.position;
      c.vel.y -= GRAVITY * dt;
      p.addScaledVector(c.vel, dt);
      c.obj.rotation.x += c.av.x * dt;
      c.obj.rotation.y += c.av.y * dt;
      c.obj.rotation.z += c.av.z * dt;
      if (p.y < c.radius) {
        p.y = c.radius;
        if (c.vel.y < -0.7) {
          c.vel.y *= -0.4;
          c.vel.x *= 0.6;
          c.vel.z *= 0.6;
          c.av.multiplyScalar(0.55);
          c.av.x += rand(-6, 6);
          if (c.bounces < 2 && this._clinkCooldown <= 0) {
            this._sfx('playShellClink');
            this._clinkCooldown = 0.05;
          }
          c.bounces++;
        } else {
          c.vel.y = 0;
          const f = Math.exp(-dt * 7);
          c.vel.x *= f;
          c.vel.z *= f;
          c.av.multiplyScalar(Math.exp(-dt * 9));
        }
      }
      if (c.life < 0.35) {
        const s = c.life / 0.35;
        c.obj.scale.set(c.baseScale.x * s, c.baseScale.y * s, c.baseScale.z * s);
      }
    }
  }

  _spawnSmoke(pos, vel, size, life, color, opacity) {
    let s = null;
    let oldest = null;
    for (const e of this._smoke) {
      if (!e.active) { s = e; break; }
      if (!oldest || e.life < oldest.life) oldest = e;
    }
    s = s || oldest;
    if (!s) return;
    s.obj.position.copy(pos);
    s.vel.copy(vel);
    s.vel.x += rand(-0.12, 0.12);
    s.vel.z += rand(-0.12, 0.12);
    s.size = size;
    s.grow = rand(2.2, 3.4);
    s.life = s.maxLife = life;
    s.opacity = opacity;
    s.obj.material.color.setHex(color);
    s.obj.material.rotation = rand(PI * 2);
    s.obj.material.opacity = 0;
    s.obj.scale.setScalar(size);
    s.active = true;
    s.obj.visible = true;
  }

  _updateSmoke(dt) {
    for (const s of this._smoke) {
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        s.obj.visible = false;
        continue;
      }
      const t = 1 - s.life / s.maxLife;
      const d = Math.exp(-dt * 2.2);
      s.vel.x *= d;
      s.vel.z *= d;
      s.vel.y = s.vel.y * d + 0.55 * dt;
      s.obj.position.addScaledVector(s.vel, dt);
      s.obj.scale.setScalar(s.size * (1 + t * s.grow));
      s.obj.material.rotation += dt * 0.4;
      s.obj.material.opacity = s.opacity * Math.min(1, t * 9) * Math.pow(1 - t, 1.5);
    }
  }

  // ------------------------------------------------------------- throwables
  /** Integrates one projectile step against ground, AABB colliders and arena walls. Returns impact speed (0 = none). */
  _collide(pos, prev, vel, r, rest, colliders, dt) {
    let impact = 0;
    const land = () => {
      if (vel.y < -1.1) {
        impact = Math.max(impact, -vel.y);
        vel.y = -vel.y * rest;
        vel.x *= 0.72;
        vel.z *= 0.72;
      } else {
        vel.y = 0;
        const f = Math.exp(-dt * 3.6);
        vel.x *= f;
        vel.z *= f;
      }
    };
    if (pos.y < r) {
      pos.y = r;
      land();
    }
    if (colliders) {
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        const top = c.maxY === undefined ? 3 : c.maxY;
        if (pos.x <= c.minX - r || pos.x >= c.maxX + r || pos.z <= c.minZ - r || pos.z >= c.maxZ + r || pos.y >= top + r) continue;
        if (prev.y >= top + r - 0.02) {
          pos.y = top + r;
          land();
          continue;
        }
        const dl = pos.x - (c.minX - r);
        const dr = c.maxX + r - pos.x;
        const db = pos.z - (c.minZ - r);
        const df = c.maxZ + r - pos.z;
        const m = Math.min(dl, dr, db, df);
        if (m === dl) {
          pos.x = c.minX - r;
          if (vel.x > 0) { impact = Math.max(impact, vel.x); vel.x = -vel.x * rest; }
        } else if (m === dr) {
          pos.x = c.maxX + r;
          if (vel.x < 0) { impact = Math.max(impact, -vel.x); vel.x = -vel.x * rest; }
        } else if (m === db) {
          pos.z = c.minZ - r;
          if (vel.z > 0) { impact = Math.max(impact, vel.z); vel.z = -vel.z * rest; }
        } else {
          pos.z = c.maxZ + r;
          if (vel.z < 0) { impact = Math.max(impact, -vel.z); vel.z = -vel.z * rest; }
        }
      }
    }
    if (pos.x > ARENA_LIMIT) { pos.x = ARENA_LIMIT; if (vel.x > 0) vel.x = -vel.x * rest; }
    else if (pos.x < -ARENA_LIMIT) { pos.x = -ARENA_LIMIT; if (vel.x < 0) vel.x = -vel.x * rest; }
    if (pos.z > ARENA_LIMIT) { pos.z = ARENA_LIMIT; if (vel.z > 0) vel.z = -vel.z * rest; }
    else if (pos.z < -ARENA_LIMIT) { pos.z = -ARENA_LIMIT; if (vel.z < 0) vel.z = -vel.z * rest; }
    return impact;
  }

  _stepProjectile(obj, vel, r, rest, colliders, dt) {
    // Sub-step fast projectiles so they cannot tunnel through thin barricades.
    const steps = Math.max(1, Math.min(4, Math.ceil((vel.length() * dt) / 0.25)));
    const h = dt / steps;
    let impact = 0;
    for (let i = 0; i < steps; i++) {
      _prev.copy(obj.position);
      vel.y -= GRAVITY * h;
      obj.position.addScaledVector(vel, h);
      impact = Math.max(impact, this._collide(obj.position, _prev, vel, r, rest, colliders, h));
    }
    return impact;
  }

  _updateFrags(dt, colliders) {
    for (const f of this._frags) {
      if (!f.active) continue;
      const impact = this._stepProjectile(f.obj, f.vel, FRAG.bodyRadius, 0.4, colliders, dt);
      f.bounceCd = Math.max(0, f.bounceCd - dt);
      if (impact > 1.5) {
        f.av.multiplyScalar(0.6);
        if (f.bounceCd <= 0) {
          this._sfx('playShellClink');
          f.bounceCd = 0.12;
        }
      }
      const spin = clamp(f.vel.length() * 0.25, 0, 1);
      f.obj.rotation.x += f.av.x * dt * spin;
      f.obj.rotation.y += f.av.y * dt * spin;
      f.obj.rotation.z += f.av.z * dt * spin;
      f.fuse -= dt;
      if (f.fuse <= 0) {
        f.active = false;
        f.obj.visible = false;
        const pos = f.obj.position.clone();
        pos.y += 0.25;
        this._explosions.push({ pos, radius: FRAG.radius, damage: FRAG.damage });
        this._boomLight.position.copy(pos).y += 0.8;
        this._boomLight.intensity = 420;
        for (let i = 0; i < 3; i++) {
          _v2.set(rand(-1.2, 1.2), rand(1.2, 2.6), rand(-1.2, 1.2));
          this._spawnSmoke(pos, _v2, rand(0.9, 1.5), rand(1.8, 2.8), 0x55524e, 0.42);
        }
      }
    }
  }

  _assignFlareLight(flare) {
    let slot = this._flareLights.find((s) => !s.owner);
    if (!slot) {
      // Steal from the flare closest to burning out; it gutters within a moment.
      slot = this._flareLights[0];
      for (const s of this._flareLights) if (s.owner.life < slot.owner.life) slot = s;
      slot.owner.light = null;
      slot.owner.life = Math.min(slot.owner.life, 0.6);
    }
    slot.owner = flare;
    flare.light = slot;
  }

  _updateFlares(dt, elapsed, colliders) {
    for (const f of this._flares) {
      if (!f.active) continue;
      f.life -= dt;
      if (f.life <= 0) {
        f.active = false;
        f.obj.visible = false;
        if (f.light) {
          f.light.light.intensity = 0;
          f.light.owner = null;
          f.light = null;
        }
        continue;
      }
      const o = f.obj;
      if (!f.resting) {
        const impact = this._stepProjectile(o, f.vel, FLARE.bodyRadius, 0.3, colliders, dt);
        if (impact > 1.5) f.av *= 0.5;
        o.rotation.x += f.av * dt;
        if (f.vel.lengthSq() < 0.02 && impact === 0 && o.position.y <= FLARE.bodyRadius + 0.3 && Math.abs(f.vel.y) < 0.01) {
          f.resting = true;
        }
      } else {
        // Settle flat on the ground.
        const k = damp(10, dt);
        const targetX = PI / 2;
        let rx = o.rotation.x % (PI * 2);
        if (rx < 0) rx += PI * 2;
        o.rotation.x = rx + (targetX - rx) * k;
      }

      const fade = Math.min(1, f.life / 2.0) * Math.min(1, (FLARE.burn - f.life) * 6 + 0.25);
      const t = elapsed * 31 + f.seed;
      const flicker = 0.8 + 0.14 * Math.sin(t) + 0.1 * Math.sin(t * 2.37 + 1.1) + rand(-0.06, 0.06);
      const glow = Math.max(0, fade * flicker);
      f.halo.scale.setScalar(1.25 * glow + 0.05);
      f.core.scale.setScalar(0.26 * glow + 0.02);
      f.halo.material.opacity = Math.min(1, glow);
      f.core.material.opacity = Math.min(1, glow * 1.2);
      if (f.light) {
        f.core.getWorldPosition(_v3);
        f.light.light.position.set(_v3.x, Math.max(_v3.y + 0.22, 0.3), _v3.z);
        f.light.light.intensity = FLARE.lightIntensity * glow;
      }

      f.smokeT -= dt;
      if (f.smokeT <= 0) {
        f.smokeT = rand(0.16, 0.26);
        f.core.getWorldPosition(_v3);
        _v2.set(rand(-0.15, 0.15), rand(0.7, 1.1), rand(-0.15, 0.15));
        this._spawnSmoke(_v3, _v2, 0.14, 1.5, 0xb06a5c, 0.16 * fade);
      }
    }
  }
}
