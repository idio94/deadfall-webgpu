// DEADFALL — Quarantine Sector 07: Tower Defense manager.
// Power Core, 8 tactical build pads, 4 deployable defenses (sentry / barricade / flamer / tesla).
//
// WebGPU-safe: only MeshStandardMaterial / MeshBasicMaterial / LineBasicMaterial and stock
// geometries. No ShaderMaterial, no onBeforeCompile.
//
// Conventions
//   * GLBs (and the procedural fallbacks below) face +Z. An object with rotation.y = yaw faces
//     (sin yaw, 0, cos yaw), so "aim at target" is atan2(dx, dz) and north (-Z) is Math.PI.
//   * `assets.cloneProp(key, { height })` returns a wrapper Group whose origin sits at the
//     model's ground-centre, so wrappers are positioned directly on the pad at y = 0.
//   * Zombies are read defensively (see zPos / zId / zAlive): the system never throws when the
//     zombie manager, VFX manager or sound engine is missing or lacks an optional method.

import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/* -------------------------------------------------------------------------- */
/*  Public configuration                                                      */
/* -------------------------------------------------------------------------- */

export const CORE_POS = new THREE.Vector3(0, 0, 14.0);

export const DEFENSE_ORDER = ['sentry', 'barricade', 'flamer', 'tesla'];

export const DEFENSE_CONFIGS = {
  sentry: {
    id: 'sentry', name: 'AUTO-SENTRY MG', short: 'SENTRY', modelKey: 'turretSentry',
    height: 1.65, price: 550, upgradeCost: [450, 700], maxHp: 320,
    damage: 24, fireRate: 6.5, range: 22, color: 0x4cff88,
    desc: 'Dual-feed 7.62mm tracking turret with green laser sight.',
  },
  barricade: {
    id: 'barricade', name: 'SHOCK BARRICADE', short: 'BARRICADE', modelKey: 'defenseBarricade',
    height: 1.35, price: 300, upgradeCost: [250, 400], maxHp: 650,
    damage: 22, fireRate: 1.5, range: 3.4, color: 0x38d8ff,
    desc: 'Heavy razor-wire steel barrier that blocks & shocks zombies.',
  },
  flamer: {
    id: 'flamer', name: 'NAPALM FLAMER', short: 'FLAMER', modelKey: 'turretFlamer',
    height: 1.55, price: 850, upgradeCost: [600, 900], maxHp: 360,
    damage: 34, fireRate: 4.0, range: 11.5, burnDps: 18, burnDur: 3.5, color: 0xff7a24,
    desc: 'Close-range pressurized flame sentry igniting choke points.',
  },
  tesla: {
    id: 'tesla', name: 'ARC TESLA COIL', short: 'TESLA', modelKey: 'turretTesla',
    height: 2.35, price: 900, upgradeCost: [650, 950], maxHp: 340,
    damage: 52, fireRate: 1.15, range: 17.5, chains: 3, slowDur: 2.2, color: 0x3ce8ff,
    desc: 'High-voltage pylon chaining arcs to 3 zombies + EMP slow.',
  },
};

export const BUILD_PADS = [
  { id: 0, label: 'CORE WEST', x: -5.5, z: 12.0, rot: Math.PI + 0.25 },
  { id: 1, label: 'CORE EAST', x: 5.5, z: 12.0, rot: Math.PI - 0.25 },
  { id: 2, label: 'BOULEVARD CHOKE', x: 0.0, z: 6.0, rot: Math.PI },
  { id: 3, label: 'WEST FLANK', x: -8.5, z: 1.5, rot: Math.PI + 0.35 },
  { id: 4, label: 'ARMORY COURT', x: 9.0, z: 1.5, rot: Math.PI - 0.35 },
  { id: 5, label: 'GANTRY WEST', x: -4.4, z: -3.5, rot: Math.PI + 0.1 },
  { id: 6, label: 'GANTRY EAST', x: 4.4, z: -3.5, rot: Math.PI - 0.1 },
  { id: 7, label: 'VIADUCT FORWARD', x: 0.0, z: -16.0, rot: Math.PI },
];

/* -------------------------------------------------------------------------- */
/*  Tunables                                                                  */
/* -------------------------------------------------------------------------- */

const PAD_COUNT = BUILD_PADS.length;
const PAD_Y = 0.032;
const MAX_LEVEL = 3;
const SELL_REFUND = 0.6;

const LEVEL_MULT = [
  { damage: 1.0, range: 1.0, fireRate: 1.0, hp: 1.0 },
  { damage: 1.45, range: 1.15, fireRate: 1.2, hp: 1.35 },
  { damage: 1.95, range: 1.3, fireRate: 1.4, hp: 1.8 },
];

const CORE_BASE_HP = 1000;
const CORE_REPAIR_AMOUNT = 250;
const CORE_UPGRADE_HP = 250;
const CORE_HEIGHT = 3.2;
const CORE_LIGHT_BASE = 34;
const CORE_COLLIDER = { minX: -1.35, maxX: 1.35, minZ: 12.65, maxZ: 15.35, maxY: 3.2, tag: 'core' };

const INTERACT_RANGE = 11;
const PAD_CROSS = 1.65;
const CORE_CROSS = 2.1;
const AIM_DOT = 0.72;
const PROX_RANGE = 4.5;
const PROX_DOT = 0.6;

const TURRET_COLLIDER_HALF = 0.62;
const TESLA_HOP_RANGE = 9;
const TESLA_HOP_FALLOFF = 0.85;
const FLAME_CONE_COS = Math.cos((35 * Math.PI) / 180);
const BARRICADE_MAX_TARGETS = 3;
const BARRICADE_SLOW = 1.4;
const BARRICADE_HALF_SPAN = 1.45;
const ZOMBIE_AIM_HEIGHT = 1.15;
const HP_RING_SEGMENTS = 48;
const TAU = Math.PI * 2;

const COL_CYAN = new THREE.Color(0x38d8ff);
const COL_AMBER = new THREE.Color(0xffa63a);
const COL_CRIMSON = new THREE.Color(0xff2a2a);
const COL_WHITE = new THREE.Color(0xffffff);
const COL_PAD_EMPTY = new THREE.Color(0x38d8ff);
const COL_PAD_OCCUPIED = new THREE.Color(0x1f9d63);
const COL_PAD_HOVER = new THREE.Color(0xd4ffe4);
const COL_PAD_DENIED = new THREE.Color(0xff3b30);
const COL_HP_OK = new THREE.Color(0x4cff88);
const COL_HP_WARN = new THREE.Color(0xffb347);
const COL_HP_CRIT = new THREE.Color(0xff3b30);
const GHOST_OK = 0x3cff9a;
const GHOST_DENIED = 0xff3b30;

const TURRET_META = {
  sentry: Object.freeze({ source: 'turret', turretType: 'sentry' }),
  tesla: Object.freeze({ source: 'turret', turretType: 'tesla' }),
  flamer: Object.freeze({ source: 'turret', turretType: 'flamer' }),
  barricade: Object.freeze({ source: 'turret', turretType: 'barricade' }),
};

/* -------------------------------------------------------------------------- */
/*  Module-level scratch (no per-frame allocation)                            */
/* -------------------------------------------------------------------------- */

const UP = new THREE.Vector3(0, 1, 0);
const _cam = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _v = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _muzzle = new THREE.Vector3();
const _hit = new THREE.Vector3();
const _prev = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _neg = new THREE.Vector3();
const _aim = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _box = new THREE.Box3();
const _col = new THREE.Color();
const _chain = [];
const _near = [null, null, null];
const _nearD = [0, 0, 0];
let _nearestDistSq = 0;

/* -------------------------------------------------------------------------- */
/*  Small helpers                                                             */
/* -------------------------------------------------------------------------- */

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const damp = (dt, rate) => 1 - Math.exp(-rate * dt);

function wrapPi(a) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

/** Critically-smooth, rate-limited yaw turn. */
function turnToward(current, target, dt, maxRate) {
  const d = wrapPi(target - current);
  const step = clamp(d * damp(dt, 12), -maxRate * dt, maxRate * dt);
  return current + step;
}

function zPos(z) {
  return z.position || z.pos || z.root?.position || z.group?.position || z.mesh?.position || null;
}

function zId(z) {
  return z.id ?? z.zombieId;
}

function zAlive(z) {
  if (!z || z.dead || z.isDead || z.dying) return false;
  if (z.state === 'dead' || z.state === 'dying') return false;
  if (typeof z.hp === 'number' && z.hp <= 0) return false;
  return !!zPos(z);
}

function findNamed(root, name) {
  if (!root) return null;
  const exact = root.getObjectByName(name);
  if (exact) return exact;
  let found = null;
  root.traverse((o) => {
    if (!found && o !== root && o.name && o.name.startsWith(name)) found = o;
  });
  return found;
}

function flatRing(inner, outer, material, segments = 64) {
  const mesh = new THREE.Mesh(new THREE.RingGeometry(inner, outer, segments, 1), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.raycast = () => {};
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

function glowMaterial(hex, opacity) {
  return new THREE.MeshBasicMaterial({
    color: hex,
    transparent: true,
    opacity,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

function removeFromArray(arr, item) {
  if (!arr || !item) return;
  const i = arr.indexOf(item);
  if (i !== -1) arr.splice(i, 1);
}

function disposeGeometries(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
  });
}

/* -------------------------------------------------------------------------- */
/*  Procedural armored-steel PBR maps (shared by every fallback mesh)         */
/* -------------------------------------------------------------------------- */

function makeSteelMaps() {
  if (typeof document === 'undefined') return null;
  const S = 256;
  let seed = 0x7f4a7c15;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const mk = () => {
    const c = document.createElement('canvas');
    c.width = c.height = S;
    return c;
  };

  const albedo = mk();
  const rough = mk();
  const a = albedo.getContext('2d');
  const r = rough.getContext('2d');
  if (!a || !r) return null;

  a.fillStyle = '#b9bdc0';
  a.fillRect(0, 0, S, S);
  r.fillStyle = '#7a7a7a';
  r.fillRect(0, 0, S, S);

  // brushed streaks
  for (let i = 0; i < 900; i++) {
    const y = rnd() * S;
    const x = rnd() * S;
    const w = 12 + rnd() * 70;
    const g = 150 + Math.floor(rnd() * 90);
    a.fillStyle = `rgba(${g},${g + 2},${g + 5},0.16)`;
    a.fillRect(x, y, w, 1);
    const rg = 90 + Math.floor(rnd() * 90);
    r.fillStyle = `rgba(${rg},${rg},${rg},0.2)`;
    r.fillRect(x, y, w, 1);
  }
  // grime / rain staining
  for (let i = 0; i < 46; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const rad = 8 + rnd() * 30;
    const grd = a.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, 'rgba(38,34,30,0.24)');
    grd.addColorStop(1, 'rgba(38,34,30,0)');
    a.fillStyle = grd;
    a.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    const rgd = r.createRadialGradient(x, y, 0, x, y, rad);
    rgd.addColorStop(0, 'rgba(205,205,205,0.3)');
    rgd.addColorStop(1, 'rgba(205,205,205,0)');
    r.fillStyle = rgd;
    r.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // panel seams + rivets
  a.strokeStyle = 'rgba(18,20,22,0.7)';
  a.lineWidth = 2;
  r.strokeStyle = 'rgba(230,230,230,0.7)';
  r.lineWidth = 2;
  for (const p of [0, S / 2]) {
    a.strokeRect(p + 1, 1, S / 2 - 2, S - 2);
    r.strokeRect(p + 1, 1, S / 2 - 2, S - 2);
  }
  for (let ix = 0; ix < 2; ix++) {
    for (let k = 0; k < 6; k++) {
      for (const ex of [12, S / 2 - 12]) {
        const x = ix * (S / 2) + ex;
        const y = 16 + k * ((S - 32) / 5);
        a.fillStyle = 'rgba(232,236,240,0.85)';
        a.beginPath();
        a.arc(x, y, 3, 0, TAU);
        a.fill();
        a.fillStyle = 'rgba(15,16,18,0.55)';
        a.beginPath();
        a.arc(x + 1, y + 1.2, 3, 0, TAU);
        a.fill();
        r.fillStyle = 'rgba(60,60,60,0.9)';
        r.beginPath();
        r.arc(x, y, 3, 0, TAU);
        r.fill();
      }
    }
  }
  // edge scratches
  for (let i = 0; i < 70; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const ang = rnd() * TAU;
    const len = 6 + rnd() * 26;
    a.strokeStyle = 'rgba(240,244,248,0.32)';
    a.lineWidth = 0.7;
    a.beginPath();
    a.moveTo(x, y);
    a.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    a.stroke();
    r.strokeStyle = 'rgba(40,40,40,0.5)';
    r.lineWidth = 0.7;
    r.beginPath();
    r.moveTo(x, y);
    r.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    r.stroke();
  }

  const map = new THREE.CanvasTexture(albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  const roughnessMap = new THREE.CanvasTexture(rough);
  for (const t of [map, roughnessMap]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
  }
  return { map, roughnessMap };
}

/* -------------------------------------------------------------------------- */
/*  DefenseSystem                                                             */
/* -------------------------------------------------------------------------- */

export class DefenseSystem {
  constructor(scene, assets, sound, vfx, env) {
    this.scene = scene;
    this.assets = assets || null;
    this.sound = sound || null;
    this.vfx = vfx || null;
    this.env = env || null;

    this.group = new THREE.Group();
    this.group.name = 'DefenseSystem';
    scene?.add?.(this.group);

    this.corePos = CORE_POS.clone();
    this.coreHp = CORE_BASE_HP;
    this.coreMaxHp = CORE_BASE_HP;
    this.coreLevel = 1;
    this.coreUnderAttackT = 0;
    this.coreHitFlash = 0;
    this.selectedType = 'sentry';
    this.repairCost = 100;
    this.coreRepairCost = 200;
    this.coreUpgradeCost = 500;
    this.maxCoreLevel = 3;

    this.pads = BUILD_PADS;
    this.defenses = new Array(PAD_COUNT).fill(null);
    this._nextDefenseId = 1;
    this._hovered = null;
    this._playerDistRef = null;

    // Reused result / state containers (mutated in place every frame).
    this._hoverResult = {
      kind: 'empty_pad', padIndex: -1, pad: null, defense: null, type: 'sentry', config: null,
      canAfford: false, cost: 0, upgradeCost: null, repairCost: 0, sellRefund: 0,
      repairCoreCost: 0, upgradeCoreCost: null, needsRepair: false, canUpgrade: false,
      coreHp: 0, coreMaxHp: 0, coreLevel: 1,
    };
    this._state = {
      coreHp: 0, coreMaxHp: 0, coreLevel: 1, coreUnderAttack: false,
      coreRepairCost: 0, coreUpgradeCost: 0, maxCoreLevel: 3, repairCost: 0,
      selectedType: 'sentry', selectedConfig: null, activeCount: 0, hoveredTarget: null,
      pads: BUILD_PADS.map((p) => ({ id: p.id, label: p.label, x: p.x, z: p.z, defense: null })),
      radarDefenses: [],
    };
    this._radarPool = [];

    this._initMaterials();
    this._buildCore();
    this._buildPads();
    this._buildGhosts();
    this._buildLasers();
  }

  /* ---------------------------------------------------------------------- */
  /*  Construction                                                          */
  /* ---------------------------------------------------------------------- */

  _initMaterials() {
    const maps = makeSteelMaps();
    const steel = (color, metalness, roughness) => {
      const m = new THREE.MeshStandardMaterial({ color, metalness, roughness });
      if (maps) {
        m.map = maps.map;
        m.roughnessMap = maps.roughnessMap;
      }
      return m;
    };
    this._mats = {
      steelDark: steel(0x4a5058, 0.86, 0.62),
      steelLight: steel(0x9aa3ab, 0.9, 0.48),
      armor: steel(0x5d6650, 0.55, 0.78),
      hazard: steel(0xb5892c, 0.45, 0.7),
      rubber: steel(0x1c1e21, 0.15, 0.95),
    };
    this._accentMats = new Map();
    this._ghostMat = new THREE.MeshBasicMaterial({
      color: GHOST_OK, transparent: true, opacity: 0.34, depthWrite: false,
    });
    this._ghostWireMat = new THREE.MeshBasicMaterial({
      color: GHOST_OK, transparent: true, opacity: 0.16, depthWrite: false, wireframe: true,
    });
  }

  /** Shared emissive accent material per colour (used by procedural fallbacks). */
  _accent(hex) {
    let m = this._accentMats.get(hex);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color: 0x0b0d0f, emissive: hex, emissiveIntensity: 2.4, metalness: 0.2, roughness: 0.4,
      });
      this._accentMats.set(hex, m);
    }
    return m;
  }

  _buildCore() {
    const root = new THREE.Group();
    root.name = 'PowerCore';
    root.position.copy(this.corePos);
    this.group.add(root);
    this._coreRoot = root;
    this._coreGlow = []; // { mat, emissive: boolean, base: number }

    let model = null;
    try {
      model = this.assets?.cloneProp?.('heroPowerCore', { height: CORE_HEIGHT }) || null;
    } catch {
      model = null;
    }

    if (model) {
      root.add(model);
      this._coreRotor = findNamed(model, 'CoreRotor');
      const beacon = findNamed(model, 'CoreBeacon');
      if (beacon) {
        beacon.traverse((o) => {
          if (!o.isMesh || !o.material) return;
          const cloneMat = (m) => {
            const c = m.clone();
            const emissive = !!c.emissive;
            this._coreGlow.push({ mat: c, emissive, base: emissive ? Math.max(c.emissiveIntensity || 1, 1.5) : 1 });
            return c;
          };
          o.material = Array.isArray(o.material) ? o.material.map(cloneMat) : cloneMat(o.material);
        });
      }
    } else {
      this._buildCoreFallback(root);
    }

    // Key light: cyan -> amber -> pulsing crimson as integrity drops.
    this._coreColor = COL_CYAN.clone();
    this._coreLight = new THREE.PointLight(0x38d8ff, CORE_LIGHT_BASE, 18, 2);
    this._coreLight.position.set(this.corePos.x, 2.2, this.corePos.z);
    this._coreLight.castShadow = false;
    this.group.add(this._coreLight);

    // Ground shield ring (flashes on damage, grows with shield level).
    this._shieldMat = glowMaterial(0x38d8ff, 0.14);
    this._shieldRing = flatRing(1.95, 2.3, this._shieldMat, 72);
    this._shieldRing.position.set(this.corePos.x, 0.04, this.corePos.z);
    this._shieldRing.renderOrder = 2;
    this.group.add(this._shieldRing);

    this._shieldInnerMat = glowMaterial(0x38d8ff, 0.3);
    this._shieldInner = flatRing(2.36, 2.41, this._shieldInnerMat, 72);
    this._shieldInner.position.set(this.corePos.x, 0.042, this.corePos.z);
    this._shieldInner.renderOrder = 2;
    this.group.add(this._shieldInner);

    // Collider (never removed by reset()).
    const colliders = this.env?.colliders;
    if (Array.isArray(colliders)) {
      this._coreCollider = colliders.find((c) => c && c.tag === 'core') || null;
      if (!this._coreCollider) {
        this._coreCollider = { ...CORE_COLLIDER };
        colliders.push(this._coreCollider);
      }
    } else {
      this._coreCollider = { ...CORE_COLLIDER };
    }
  }

  _buildCoreFallback(root) {
    const M = this._mats;
    const add = (geo, mat, x, y, z, parent = root) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };

    add(new THREE.CylinderGeometry(1.26, 1.34, 0.34, 8), M.steelDark, 0, 0.17, 0);
    add(new THREE.CylinderGeometry(1.02, 1.16, 0.26, 8), M.steelLight, 0, 0.47, 0);
    add(new THREE.CylinderGeometry(0.2, 0.24, 2.3, 12), M.steelLight, 0, 1.75, 0);
    add(new THREE.CylinderGeometry(1.1, 0.86, 0.3, 8), M.steelDark, 0, 2.86, 0);
    add(new THREE.CylinderGeometry(0.5, 0.86, 0.12, 8), M.hazard, 0, 2.66, 0);

    const coilMat = new THREE.MeshStandardMaterial({
      color: 0x06141a, emissive: 0x38d8ff, emissiveIntensity: 3.2, metalness: 0.3, roughness: 0.35,
    });
    const beaconMat = coilMat.clone();
    this._coreGlow.push({ mat: coilMat, emissive: true, base: 3.2 });
    this._coreGlow.push({ mat: beaconMat, emissive: true, base: 4.2 });

    // Armored pylons with glowing conduits.
    const pylonGeo = new THREE.BoxGeometry(0.44, 2.2, 0.26);
    const stripGeo = new THREE.BoxGeometry(0.1, 1.6, 0.05);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      const sx = Math.sin(a);
      const cz = Math.cos(a);
      const pylon = add(pylonGeo, i % 2 ? M.armor : M.steelDark, sx * 0.98, 1.62, cz * 0.98);
      pylon.rotation.y = a;
      const strip = add(stripGeo, coilMat, sx * 1.125, 1.62, cz * 1.125);
      strip.rotation.y = a;
    }

    // Energy column + spinning coil rotor.
    add(new THREE.CylinderGeometry(0.3, 0.3, 1.7, 18), coilMat, 0, 1.75, 0);
    const rotor = new THREE.Group();
    rotor.name = 'CoreRotor';
    rotor.position.set(0, 1.75, 0);
    root.add(rotor);
    const torusGeo = new THREE.TorusGeometry(0.6, 0.055, 10, 40);
    for (let i = -1; i <= 1; i++) {
      const ring = add(torusGeo, coilMat, 0, i * 0.56, 0, rotor);
      ring.rotation.x = Math.PI / 2;
    }
    const finGeo = new THREE.BoxGeometry(0.07, 1.5, 0.24);
    for (let i = 0; i < 3; i++) {
      const a = (i * TAU) / 3;
      const fin = add(finGeo, M.steelLight, Math.sin(a) * 0.6, 0, Math.cos(a) * 0.6, rotor);
      fin.rotation.y = a;
    }
    this._coreRotor = rotor;

    const beacon = add(new THREE.SphereGeometry(0.17, 16, 12), beaconMat, 0, 3.1, 0);
    beacon.name = 'CoreBeacon';
  }

  _buildPads() {
    // One merged decal geometry shared by all 8 pads: outer ring, inner tick ring, cross ticks
    // and 4 corner L-brackets (built in XY, then laid flat).
    const parts = [
      new THREE.RingGeometry(1.26, 1.34, 64, 1),
      new THREE.RingGeometry(0.6, 0.635, 48, 1),
    ];
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const tick = new THREE.PlaneGeometry(0.34, 0.045);
      tick.translate(0.92, 0, 0);
      tick.rotateZ(a);
      parts.push(tick);
      const dot = new THREE.PlaneGeometry(0.16, 0.03);
      dot.translate(0.3, 0, 0);
      dot.rotateZ(a);
      parts.push(dot);
    }
    const C = 1.56;
    const L = 0.42;
    const T = 0.055;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const h = new THREE.PlaneGeometry(L, T);
        h.translate(sx * (C - L / 2), sy * C, 0);
        parts.push(h);
        const v = new THREE.PlaneGeometry(T, L);
        v.translate(sx * C, sy * (C - L / 2), 0);
        parts.push(v);
      }
    }
    let decalGeo = null;
    try {
      decalGeo = mergeGeometries(parts, false);
    } catch {
      decalGeo = null;
    }
    if (decalGeo) {
      for (const p of parts) p.dispose();
    } else {
      decalGeo = parts[0];
    }
    decalGeo.rotateX(-Math.PI / 2);
    const discGeo = new THREE.CircleGeometry(1.26, 48);
    discGeo.rotateX(-Math.PI / 2);
    const levelGeos = [0.92, 1.0, 1.08].map((r) => new THREE.RingGeometry(r, r + 0.035, 64, 1));
    const hpGeoProto = new THREE.RingGeometry(1.15, 1.23, HP_RING_SEGMENTS, 1);

    this._padVisuals = [];
    for (let i = 0; i < PAD_COUNT; i++) {
      const pad = BUILD_PADS[i];
      const mat = glowMaterial(0x38d8ff, 0.4);
      const decal = new THREE.Mesh(decalGeo, mat);
      decal.position.set(pad.x, PAD_Y, pad.z);
      decal.rotation.y = pad.rot;
      decal.renderOrder = 1;
      decal.raycast = () => {};
      this.group.add(decal);

      const discMat = glowMaterial(0x38d8ff, 0.04);
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.position.set(pad.x, PAD_Y - 0.004, pad.z);
      disc.renderOrder = 1;
      disc.raycast = () => {};
      this.group.add(disc);

      // Per-pad status rings (level + HP arc); shown only while a defense occupies the pad.
      const status = new THREE.Group();
      status.position.set(pad.x, PAD_Y + 0.01, pad.z);
      status.visible = false;
      this.group.add(status);

      const levelRings = levelGeos.map((geo) => {
        const m = glowMaterial(0x4cff88, 0.3);
        const ring = new THREE.Mesh(geo, m);
        ring.rotation.x = -Math.PI / 2;
        ring.renderOrder = 2;
        ring.raycast = () => {};
        ring.visible = false;
        status.add(ring);
        return ring;
      });

      const hpMat = glowMaterial(0x4cff88, 0.85);
      const hpRing = new THREE.Mesh(hpGeoProto.clone(), hpMat); // own geometry: per-pad drawRange
      hpRing.rotation.x = -Math.PI / 2;
      hpRing.position.y = 0.006;
      hpRing.renderOrder = 3;
      hpRing.raycast = () => {};
      hpRing.visible = false;
      status.add(hpRing);

      this._padVisuals.push({ decal, mat, disc, discMat, status, levelRings, hpRing, hpMat });
    }
    hpGeoProto.dispose();
  }

  _buildGhosts() {
    this._ghosts = {};
    for (const type of DEFENSE_ORDER) {
      const cfg = DEFENSE_CONFIGS[type];
      let root = null;
      try {
        root = this.assets?.cloneProp?.(cfg.modelKey, { height: cfg.height }) || null;
      } catch {
        root = null;
      }
      if (!root) root = this._buildFallbackModel(type).root;

      // Translucent hologram override + subtle wireframe tint.
      const meshes = [];
      root.traverse((o) => {
        if (o.isMesh) meshes.push(o);
      });
      for (const mesh of meshes) {
        mesh.material = this._ghostMat;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.raycast = () => {};
        mesh.renderOrder = 4;
        const wire = new THREE.Mesh(mesh.geometry, this._ghostWireMat);
        wire.raycast = () => {};
        wire.renderOrder = 5;
        mesh.add(wire);
      }
      root.visible = false;
      this.group.add(root);
      this._ghosts[type] = root;
    }
  }

  _buildLasers() {
    this._lasers = [];
    for (let i = 0; i < PAD_COUNT; i++) {
      const geo = new THREE.BufferGeometry();
      const attr = new THREE.BufferAttribute(new Float32Array(6), 3);
      attr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', attr);
      const mat = new THREE.LineBasicMaterial({ color: 0x2cff66, transparent: true, opacity: 0.55 });
      mat.depthWrite = false;
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      line.visible = false;
      line.raycast = () => {};
      this.group.add(line);
      this._lasers.push(line);
    }
  }

  /**
   * Procedural stand-in matching each turret silhouette (faces +Z, origin at ground centre).
   * Returns { root, head, muzzle, glow }.
   */
  _buildFallbackModel(type) {
    const M = this._mats;
    const cfg = DEFENSE_CONFIGS[type];
    const accent = this._accent(cfg.color);
    const root = new THREE.Group();
    root.userData.isFallback = true;
    let head = null;
    let muzzle = null;
    let glow = null;

    const add = (geo, mat, x, y, z, parent = root) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    const barrelZ = (radius, length) => {
      const g = new THREE.CylinderGeometry(radius, radius, length, 12);
      g.rotateX(Math.PI / 2);
      return g;
    };

    if (type === 'sentry') {
      add(new THREE.CylinderGeometry(0.5, 0.58, 0.14, 10), M.steelDark, 0, 0.07, 0);
      add(new THREE.CylinderGeometry(0.34, 0.44, 0.1, 10), M.hazard, 0, 0.19, 0);
      add(new THREE.CylinderGeometry(0.13, 0.2, 0.86, 10), M.steelLight, 0, 0.67, 0);
      add(new THREE.CylinderGeometry(0.24, 0.24, 0.1, 12), M.steelDark, 0, 1.1, 0);
      head = new THREE.Group();
      head.name = 'Head';
      head.position.set(0, 1.3, 0);
      root.add(head);
      add(new THREE.BoxGeometry(0.4, 0.32, 0.62), M.armor, 0, 0, 0, head);
      add(new THREE.BoxGeometry(0.46, 0.08, 0.5), M.steelDark, 0, 0.19, -0.02, head);
      add(new THREE.BoxGeometry(0.16, 0.26, 0.34), M.steelDark, -0.29, -0.04, -0.06, head);
      add(new THREE.BoxGeometry(0.16, 0.26, 0.34), M.steelDark, 0.29, -0.04, -0.06, head);
      add(barrelZ(0.036, 0.72), M.steelLight, -0.09, 0, 0.62, head);
      add(barrelZ(0.036, 0.72), M.steelLight, 0.09, 0, 0.62, head);
      add(barrelZ(0.062, 0.14), M.rubber, -0.09, 0, 0.94, head);
      add(barrelZ(0.062, 0.14), M.rubber, 0.09, 0, 0.94, head);
      add(new THREE.BoxGeometry(0.1, 0.07, 0.07), accent, 0, 0.14, 0.31, head);
      add(new THREE.CylinderGeometry(0.008, 0.008, 0.32, 5), M.steelLight, -0.16, 0.37, -0.22, head);
      muzzle = new THREE.Object3D();
      muzzle.name = 'Muzzle';
      muzzle.position.set(0, 0, 1.02);
      head.add(muzzle);
    } else if (type === 'flamer') {
      add(new THREE.CylinderGeometry(0.52, 0.6, 0.16, 8), M.steelDark, 0, 0.08, 0);
      add(new THREE.CylinderGeometry(0.2, 0.3, 0.84, 8), M.armor, 0, 0.58, 0);
      add(new THREE.CylinderGeometry(0.26, 0.26, 0.1, 12), M.steelLight, 0, 1.05, 0);
      head = new THREE.Group();
      head.name = 'Head';
      head.position.set(0, 1.25, 0);
      root.add(head);
      add(new THREE.BoxGeometry(0.44, 0.34, 0.56), M.steelDark, 0, 0, 0, head);
      const tankGeo = new THREE.CylinderGeometry(0.115, 0.115, 0.52, 12);
      add(tankGeo, M.hazard, -0.14, 0.12, -0.4, head).rotation.x = Math.PI / 2;
      add(tankGeo, M.hazard, 0.14, 0.12, -0.4, head).rotation.x = Math.PI / 2;
      add(barrelZ(0.055, 0.5), M.steelLight, 0, 0, 0.5, head);
      const nozzle = new THREE.CylinderGeometry(0.11, 0.06, 0.2, 12);
      nozzle.rotateX(Math.PI / 2);
      add(nozzle, M.steelDark, 0, 0, 0.82, head);
      add(new THREE.SphereGeometry(0.035, 8, 6), accent, 0, -0.09, 0.9, head);
      add(new THREE.BoxGeometry(0.3, 0.04, 0.04), accent, 0, 0.19, 0.2, head);
      muzzle = new THREE.Object3D();
      muzzle.name = 'Muzzle';
      muzzle.position.set(0, 0, 0.95);
      head.add(muzzle);
    } else if (type === 'tesla') {
      add(new THREE.CylinderGeometry(0.54, 0.62, 0.18, 8), M.steelDark, 0, 0.09, 0);
      add(new THREE.CylinderGeometry(0.36, 0.48, 0.2, 8), M.hazard, 0, 0.28, 0);
      add(new THREE.CylinderGeometry(0.1, 0.22, 1.62, 10), M.steelLight, 0, 1.19, 0);
      const coilGeo = new THREE.TorusGeometry(0.26, 0.035, 8, 28);
      for (let i = 0; i < 5; i++) {
        const ring = add(coilGeo, i % 2 ? M.steelDark : accent, 0, 0.62 + i * 0.27, 0);
        ring.rotation.x = Math.PI / 2;
        ring.scale.setScalar(1 - i * 0.1);
      }
      const cap = add(new THREE.TorusGeometry(0.3, 0.07, 10, 28), M.steelLight, 0, 2.04, 0);
      cap.rotation.x = Math.PI / 2;
      // Own material instance: pulses when the coil discharges.
      const orbMat = accent.clone();
      glow = add(new THREE.SphereGeometry(0.19, 16, 12), orbMat, 0, 2.16, 0);
      glow.name = 'CoilTop';
      root.userData.ownedMaterials = [orbMat];
    } else {
      // barricade: 3.2m wide along X, shock pylons at both ends, razor wire along the top.
      const pylonGeo = new THREE.BoxGeometry(0.22, 1.3, 0.22);
      const capGeo = new THREE.BoxGeometry(0.14, 0.08, 0.14);
      const footGeo = new THREE.BoxGeometry(0.34, 0.1, 0.9);
      for (const sx of [-1, 1]) {
        add(pylonGeo, M.steelDark, sx * BARRICADE_HALF_SPAN, 0.65, 0);
        add(capGeo, accent, sx * BARRICADE_HALF_SPAN, 1.31, 0);
        add(footGeo, M.rubber, sx * BARRICADE_HALF_SPAN, 0.05, 0);
      }
      const plateGeo = new THREE.BoxGeometry(2.72, 0.3, 0.07);
      add(plateGeo, M.armor, 0, 0.26, 0.05).rotation.x = -0.12;
      add(plateGeo, M.steelLight, 0, 0.62, 0.02).rotation.x = 0.08;
      add(plateGeo, M.armor, 0, 0.98, 0.0).rotation.x = -0.06;
      const braceGeo = new THREE.BoxGeometry(3.0, 0.07, 0.05);
      add(braceGeo, M.hazard, 0, 0.62, -0.08).rotation.z = 0.33;
      add(braceGeo, M.hazard, 0, 0.62, -0.08).rotation.z = -0.33;
      add(new THREE.BoxGeometry(2.72, 0.035, 0.035), accent, 0, 1.16, 0.05);
      const wireGeo = new THREE.TorusGeometry(0.13, 0.012, 5, 14);
      for (let i = 0; i < 9; i++) {
        const loop = add(wireGeo, M.steelLight, -1.2 + i * 0.3, 1.24, 0);
        loop.rotation.y = Math.PI / 2 + (i % 2 ? 0.35 : -0.35);
      }
    }

    return { root, head, muzzle, glow };
  }

  /* ---------------------------------------------------------------------- */
  /*  Blueprint selection                                                   */
  /* ---------------------------------------------------------------------- */

  cycleBlueprint(dir = 1) {
    const n = DEFENSE_ORDER.length;
    const cur = Math.max(0, DEFENSE_ORDER.indexOf(this.selectedType));
    const step = dir < 0 ? -1 : 1;
    this.selectedType = DEFENSE_ORDER[(cur + step + n) % n];
    return DEFENSE_CONFIGS[this.selectedType];
  }

  selectBlueprint(type) {
    if (!Object.prototype.hasOwnProperty.call(DEFENSE_CONFIGS, type)) return null;
    this.selectedType = type;
    return DEFENSE_CONFIGS[type];
  }

  /* ---------------------------------------------------------------------- */
  /*  Targeting (what is the player looking at?)                            */
  /* ---------------------------------------------------------------------- */

  /** Returns an aim score (lower is better) or Infinity. Uses _cam / _fwd scratch. */
  _aimScore(x, y, z, playerPos, crossMax, allowProximity) {
    const pdx = x - playerPos.x;
    const pdz = z - playerPos.z;
    const playerDist = Math.sqrt(pdx * pdx + pdz * pdz);
    if (playerDist > INTERACT_RANGE) return Infinity;

    _v.set(x - _cam.x, y - _cam.y, z - _cam.z);
    const len = _v.length();
    if (len < 1e-4) return 0;
    const t = _v.dot(_fwd);
    const dot = t / len;
    if (t > 0 && dot > AIM_DOT) {
      const cross = Math.sqrt(Math.max(0, len * len - t * t));
      if (cross <= crossMax) return cross;
    }
    if (allowProximity && playerDist < PROX_RANGE && dot > PROX_DOT) {
      return crossMax + playerDist * 0.1; // always loses to a precise aim hit
    }
    return Infinity;
  }

  getLookedAtTarget(camera, playerPos, credits) {
    if (!camera || !playerPos) return null;
    camera.getWorldPosition(_cam);
    camera.getWorldDirection(_fwd);

    let bestScore = Infinity;
    let bestIndex = -2; // -1 = core

    const cx = this.corePos.x;
    const cz = this.corePos.z;
    const coreScore = Math.min(
      this._aimScore(cx, 1.7, cz, playerPos, CORE_CROSS, false),
      this._aimScore(cx, 0.7, cz, playerPos, CORE_CROSS, false),
    );
    if (coreScore < bestScore) {
      bestScore = coreScore;
      bestIndex = -1;
    }

    for (let i = 0; i < PAD_COUNT; i++) {
      const pad = BUILD_PADS[i];
      const def = this.defenses[i];
      let score = this._aimScore(pad.x, 0.05, pad.z, playerPos, PAD_CROSS, true);
      if (def) {
        const body = this._aimScore(pad.x, def.config.height * 0.55, pad.z, playerPos, PAD_CROSS, true);
        if (body < score) score = body;
      }
      if (score < bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }

    if (bestIndex === -2) return null;
    return this._fillHover(bestIndex, Number.isFinite(credits) ? credits : 0);
  }

  _fillHover(index, credits) {
    const r = this._hoverResult;
    r.repairCoreCost = this.coreRepairCost;
    r.upgradeCoreCost = this.coreLevel < this.maxCoreLevel ? this.coreUpgradeCost : null;
    r.coreHp = this.coreHp;
    r.coreMaxHp = this.coreMaxHp;
    r.coreLevel = this.coreLevel;
    r.type = this.selectedType;
    r.config = DEFENSE_CONFIGS[this.selectedType];

    if (index < 0) {
      r.kind = 'core';
      r.padIndex = -1;
      r.pad = null;
      r.defense = null;
      r.cost = this.coreRepairCost;
      r.canAfford = credits >= this.coreRepairCost;
      r.upgradeCost = r.upgradeCoreCost;
      r.canUpgrade = r.upgradeCoreCost !== null && credits >= r.upgradeCoreCost;
      r.repairCost = this.coreRepairCost;
      r.needsRepair = this.coreHp < this.coreMaxHp;
      r.sellRefund = 0;
      return r;
    }

    const def = this.defenses[index];
    r.padIndex = index;
    r.pad = BUILD_PADS[index];
    if (!def) {
      const cfg = DEFENSE_CONFIGS[this.selectedType];
      r.kind = 'empty_pad';
      r.defense = null;
      r.cost = cfg.price;
      r.canAfford = credits >= cfg.price;
      r.upgradeCost = null;
      r.canUpgrade = false;
      r.repairCost = 0;
      r.needsRepair = false;
      r.sellRefund = 0;
      return r;
    }

    const snap = this._snapshot(def);
    r.kind = 'defense';
    r.defense = snap;
    r.type = def.type;
    r.config = def.config;
    r.upgradeCost = snap.upgradeCost;
    r.cost = snap.upgradeCost ?? 0;
    r.canUpgrade = snap.upgradeCost !== null && credits >= snap.upgradeCost;
    r.canAfford = r.canUpgrade;
    r.repairCost = this.repairCost;
    r.needsRepair = def.hp < def.maxHp * 0.99;
    r.sellRefund = snap.sellRefund;
    return r;
  }

  /* ---------------------------------------------------------------------- */
  /*  Economy: place / upgrade / repair / sell                              */
  /* ---------------------------------------------------------------------- */

  _snapshot(def) {
    const s = def.snapshot;
    s.level = def.level;
    s.hp = def.hp;
    s.maxHp = def.maxHp;
    s.invested = def.invested;
    s.upgradeCost = def.level < MAX_LEVEL ? def.config.upgradeCost[def.level - 1] : null;
    s.sellRefund = Math.round(def.invested * SELL_REFUND);
    s.kills = def.kills;
    s.damage = def.damage;
    s.range = def.range;
    s.fireRate = def.fireRate;
    return s;
  }

  _applyLevelStats(def) {
    const cfg = def.config;
    const m = LEVEL_MULT[def.level - 1];
    def.damage = cfg.damage * m.damage;
    def.range = cfg.range * m.range;
    def.fireRate = cfg.fireRate * m.fireRate;
    def.maxHp = Math.round(cfg.maxHp * m.hp);
    def.hp = def.maxHp; // full heal on deploy / upgrade
    def.chains = cfg.chains ? (def.level >= 3 ? 4 : cfg.chains) : 0;
    def.slowDur = cfg.slowDur || 0;
    def.burnDps = cfg.burnDps ? cfg.burnDps * (def.level >= 3 ? 1.35 : 1) : 0;
    def.burnDur = cfg.burnDur || 0;
  }

  placeDefense(padIndex, type, credits) {
    const fail = (message) => ({ ok: false, cost: 0, message });
    if (!Number.isInteger(padIndex) || padIndex < 0 || padIndex >= PAD_COUNT) return fail('INVALID BUILD PAD');
    if (this.defenses[padIndex]) return fail('PAD OCCUPIED');
    const key = type ?? this.selectedType;
    if (!Object.prototype.hasOwnProperty.call(DEFENSE_CONFIGS, key)) return fail('UNKNOWN BLUEPRINT');
    const cfg = DEFENSE_CONFIGS[key];
    if (!(credits >= cfg.price)) return fail(`INSUFFICIENT CREDITS — NEED $${cfg.price}`);

    const pad = BUILD_PADS[padIndex];

    let root = null;
    let headObj = null;
    let muzzleObj = null;
    let glowObj = null;
    let isFallback = false;
    try {
      root = this.assets?.cloneProp?.(cfg.modelKey, { height: cfg.height }) || null;
    } catch {
      root = null;
    }
    if (root) {
      if (key === 'sentry' || key === 'flamer') {
        headObj = findNamed(root, 'Head');
        muzzleObj = findNamed(root, 'Muzzle') || findNamed(root, 'Nozzle');
      }
    } else {
      const fb = this._buildFallbackModel(key);
      root = fb.root;
      headObj = fb.head;
      muzzleObj = fb.muzzle;
      glowObj = fb.glow;
      isFallback = true;
    }

    // The whole prop is oriented to the pad. Turret heads are then driven in *world* yaw by
    // subtracting the yaw of the head's parent chain, so the head spins purely around its own
    // pivot no matter how cloneProp scaled / offset the GLB inside its wrapper.
    root.position.set(pad.x, 0, pad.z);
    root.rotation.set(0, pad.rot, 0);
    this.group.add(root);
    root.updateMatrixWorld(true);

    let headParentYaw = 0;
    let headBaseQuat = null;
    if (headObj) {
      headBaseQuat = headObj.quaternion.clone();
      if (headObj.parent) {
        headObj.parent.getWorldQuaternion(_q);
        _e.setFromQuaternion(_q, 'YXZ');
        headParentYaw = _e.y;
      }
    }

    // Collider.
    let collider;
    if (key === 'barricade') {
      _box.setFromObject(root);
      const hx = _box.isEmpty() ? 1.6 : clamp((_box.max.x - _box.min.x) * 0.5, 0.45, 2.0);
      const hz = _box.isEmpty() ? 0.5 : clamp((_box.max.z - _box.min.z) * 0.5, 0.45, 2.0);
      collider = {
        minX: pad.x - hx, maxX: pad.x + hx, minZ: pad.z - hz, maxZ: pad.z + hz,
        maxY: 1.35, tag: 'barricade', padIndex,
      };
    } else {
      collider = {
        minX: pad.x - TURRET_COLLIDER_HALF, maxX: pad.x + TURRET_COLLIDER_HALF,
        minZ: pad.z - TURRET_COLLIDER_HALF, maxZ: pad.z + TURRET_COLLIDER_HALF,
        maxY: cfg.height, tag: 'turret', padIndex,
      };
    }
    if (Array.isArray(this.env?.colliders)) this.env.colliders.push(collider);

    const def = {
      id: this._nextDefenseId++,
      padIndex,
      pad,
      type: key,
      config: cfg,
      level: 1,
      hp: cfg.maxHp,
      maxHp: cfg.maxHp,
      damage: cfg.damage,
      range: cfg.range,
      fireRate: cfg.fireRate,
      chains: 0,
      slowDur: 0,
      burnDps: 0,
      burnDur: 0,
      invested: cfg.price,
      kills: 0,
      x: pad.x,
      z: pad.z,
      radius: key === 'barricade' ? 1.5 : 0.75,
      yaw: pad.rot,
      baseYaw: pad.rot,
      cooldown: 0.35,
      flash: 0,
      hitFlash: 0,
      muzzleY: cfg.height * (key === 'tesla' ? 0.92 : 0.76),
      root,
      headObj,
      headBaseQuat,
      headParentYaw,
      muzzleObj,
      glowObj,
      isFallback,
      collider,
      snapshot: {
        id: 0, padIndex, type: key, name: cfg.name, short: cfg.short, level: 1,
        hp: 0, maxHp: 0, invested: 0, upgradeCost: null, sellRefund: 0, color: cfg.color,
        kills: 0, damage: 0, range: 0, fireRate: 0, x: pad.x, z: pad.z,
      },
    };
    def.snapshot.id = def.id;
    this._applyLevelStats(def);
    this._applyHeading(def);
    this.defenses[padIndex] = def;
    this._refreshLevelRings(padIndex);

    _pos.set(pad.x, cfg.height * 0.5, pad.z);
    this.vfx?.spawnBuildBurst?.(_pos, cfg.color);
    this.sound?.playBuildPlace?.();

    return { ok: true, cost: cfg.price, defense: this._snapshot(def), message: `${cfg.name} DEPLOYED` };
  }

  upgradeDefense(padIndex, credits) {
    const def = this.defenses[padIndex];
    if (!def) return { ok: false, cost: 0, defense: null, message: 'NO DEFENSE ON PAD' };
    if (def.level >= MAX_LEVEL) {
      return { ok: false, cost: 0, defense: this._snapshot(def), message: `${def.config.short} AT MAX LEVEL` };
    }
    const cost = def.config.upgradeCost[def.level - 1];
    if (!(credits >= cost)) {
      return { ok: false, cost: 0, defense: this._snapshot(def), message: `INSUFFICIENT CREDITS — NEED $${cost}` };
    }
    def.level += 1;
    def.invested += cost;
    this._applyLevelStats(def);
    this._refreshLevelRings(padIndex);

    _pos.set(def.x, def.config.height * 0.5, def.z);
    this.sound?.playBuildUpgrade?.();
    this.vfx?.spawnBuildBurst?.(_pos, 0xffd166);
    return {
      ok: true, cost, defense: this._snapshot(def),
      message: `${def.config.short} UPGRADED — LV.${def.level}`,
    };
  }

  repairDefense(padIndex, credits) {
    const def = this.defenses[padIndex];
    if (!def) return { ok: false, cost: 0, defense: null, message: 'NO DEFENSE ON PAD' };
    if (!(def.hp < def.maxHp * 0.99)) {
      return { ok: false, cost: 0, defense: this._snapshot(def), message: `${def.config.short} AT FULL INTEGRITY` };
    }
    if (!(credits >= this.repairCost)) {
      return {
        ok: false, cost: 0, defense: this._snapshot(def),
        message: `INSUFFICIENT CREDITS — NEED $${this.repairCost}`,
      };
    }
    def.hp = def.maxHp;
    _pos.set(def.x, def.config.height * 0.5, def.z);
    this.sound?.playBuildUpgrade?.();
    this.vfx?.spawnBuildBurst?.(_pos, 0x4cff88);
    return { ok: true, cost: this.repairCost, defense: this._snapshot(def), message: `${def.config.short} REPAIRED` };
  }

  sellDefense(padIndex) {
    const def = this.defenses[padIndex];
    if (!def) return { ok: false, refund: 0, message: 'NO DEFENSE ON PAD' };
    const refund = Math.round(def.invested * SELL_REFUND);
    const short = def.config.short;
    this._removeDefense(padIndex);
    this.sound?.playBuildSell?.();
    return { ok: true, refund, message: `${short} SOLD +$${refund}` };
  }

  _removeDefense(padIndex) {
    const def = this.defenses[padIndex];
    if (!def) return;
    def.root.removeFromParent();
    if (def.isFallback) {
      disposeGeometries(def.root);
      const owned = def.root.userData.ownedMaterials;
      if (owned) for (const m of owned) m.dispose();
    }
    removeFromArray(this.env?.colliders, def.collider);
    this._lasers[padIndex].visible = false;
    this.defenses[padIndex] = null;
    this._refreshLevelRings(padIndex);
    if (this._hovered && this._hovered.padIndex === padIndex) this._hovered = null;
  }

  /* ---------------------------------------------------------------------- */
  /*  Power Core                                                            */
  /* ---------------------------------------------------------------------- */

  repairCore(credits) {
    const base = { hp: this.coreHp, maxHp: this.coreMaxHp };
    if (this.coreHp >= this.coreMaxHp) return { ok: false, cost: 0, ...base, message: 'CORE AT FULL INTEGRITY' };
    if (!(credits >= this.coreRepairCost)) {
      return { ok: false, cost: 0, ...base, message: `INSUFFICIENT CREDITS — NEED $${this.coreRepairCost}` };
    }
    this.coreHp = Math.min(this.coreMaxHp, this.coreHp + CORE_REPAIR_AMOUNT);
    this.vfx?.spawnCorePulse?.(this.corePos, false);
    this.sound?.playBuildUpgrade?.();
    return {
      ok: true, cost: this.coreRepairCost, hp: this.coreHp, maxHp: this.coreMaxHp,
      message: `POWER CORE REPAIRED +${CORE_REPAIR_AMOUNT}`,
    };
  }

  upgradeCoreShield(credits) {
    const base = { level: this.coreLevel, hp: this.coreHp, maxHp: this.coreMaxHp };
    if (this.coreLevel >= this.maxCoreLevel) return { ok: false, cost: 0, ...base, message: 'CORE SHIELD AT MAX LEVEL' };
    if (!(credits >= this.coreUpgradeCost)) {
      return { ok: false, cost: 0, ...base, message: `INSUFFICIENT CREDITS — NEED $${this.coreUpgradeCost}` };
    }
    this.coreLevel += 1;
    this.coreMaxHp += CORE_UPGRADE_HP;
    this.coreHp = Math.min(this.coreMaxHp, this.coreHp + CORE_UPGRADE_HP);
    this.vfx?.spawnCorePulse?.(this.corePos, false);
    this.sound?.playBuildUpgrade?.();
    return {
      ok: true, cost: this.coreUpgradeCost, level: this.coreLevel, hp: this.coreHp, maxHp: this.coreMaxHp,
      message: `CORE SHIELD UPGRADED — LV.${this.coreLevel}`,
    };
  }

  damageCore(amount) {
    const dmg = Number.isFinite(amount) ? Math.max(0, amount) : 0;
    this.coreHp = Math.max(0, this.coreHp - dmg);
    this.coreUnderAttackT = 3.0;
    this.coreHitFlash = 1.0;
    this.vfx?.spawnCorePulse?.(this.corePos, true);
    this.sound?.playCoreAlert?.();
    return { destroyed: this.coreHp <= 0, hp: this.coreHp, maxHp: this.coreMaxHp };
  }

  /* ---------------------------------------------------------------------- */
  /*  Zombie-facing API                                                     */
  /* ---------------------------------------------------------------------- */

  damageDefense(padIndex, amount, attackerZombie) {
    const def = this.defenses[padIndex];
    if (!def) return { destroyed: false, shockDamage: 0, slowDur: 0, hp: 0, maxHp: 0 };

    const dmg = Number.isFinite(amount) ? Math.max(0, amount) : 0;
    def.hp = Math.max(0, def.hp - dmg);
    def.hitFlash = 1;

    // Metallic sparks on the face the attacker is hitting.
    const h = def.config.height;
    const ap = attackerZombie ? zPos(attackerZombie) : null;
    _neg.set(0, 1, 0);
    _pos.set(def.x, h * 0.6, def.z);
    if (ap) {
      _neg.set(ap.x - def.x, 0, ap.z - def.z);
      if (_neg.lengthSq() > 1e-6) {
        _neg.normalize();
        _pos.x += _neg.x * 0.45;
        _pos.z += _neg.z * 0.45;
        _neg.y = 0.35;
        _neg.normalize();
      } else {
        _neg.set(0, 1, 0);
      }
    }
    this.vfx?.spawnImpactSparks?.(_pos, _neg);

    const isBarricade = def.type === 'barricade';
    const shockDamage = isBarricade ? def.damage * 0.65 : 0;
    const slowDur = isBarricade ? BARRICADE_SLOW : 0;
    const destroyed = def.hp <= 0;
    const maxHp = def.maxHp;

    if (destroyed) {
      _pos.set(def.x, h * 0.5, def.z);
      if (typeof this.vfx?.spawnExplosion === 'function') {
        this.vfx.spawnExplosion(_pos);
      } else {
        this.vfx?.spawnImpactSparks?.(_pos, UP);
        this.vfx?.spawnBuildBurst?.(_pos, 0xff3b30);
      }
      const pp = this._playerDistRef;
      const dist = pp ? Math.hypot(pp.x - def.x, pp.z - def.z) : 12;
      this.sound?.playExplosion?.(dist);
      this._removeDefense(padIndex);
    }
    return { destroyed, shockDamage, slowDur, hp: destroyed ? 0 : def.hp, maxHp };
  }

  getNearestDefenseTarget(x, z, maxRange) {
    const range = Number.isFinite(maxRange) ? maxRange : Infinity;
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < PAD_COUNT; i++) {
      const def = this.defenses[i];
      if (!def || def.hp <= 0) continue;
      const d = Math.hypot(def.x - x, def.z - z);
      if (d > range) continue;
      const score = def.type === 'barricade' ? d - 1.5 : d; // barricades draw aggro slightly
      if (score < bestScore) {
        bestScore = score;
        best = def;
      }
    }
    if (!best) return null;
    return {
      padIndex: best.padIndex, x: best.x, z: best.z, radius: best.radius,
      type: best.type, hp: best.hp, maxHp: best.maxHp,
    };
  }

  /* ---------------------------------------------------------------------- */
  /*  Visual updates                                                        */
  /* ---------------------------------------------------------------------- */

  _refreshLevelRings(padIndex) {
    const pv = this._padVisuals[padIndex];
    const def = this.defenses[padIndex];
    if (!def) {
      pv.status.visible = false;
      pv.hpRing.visible = false;
      return;
    }
    pv.status.visible = true;
    pv.status.scale.setScalar(def.type === 'barricade' ? 1.7 : 1);
    const rings = pv.levelRings;
    for (let i = 0; i < rings.length; i++) rings[i].visible = i < def.level;
    if (def.level === 1) {
      rings[0].material.color.setHex(def.config.color);
    } else if (def.level === 2) {
      rings[0].material.color.setHex(0xffb347);
      rings[1].material.color.setHex(0xff8a1f);
    } else {
      rings[0].material.color.setHex(0xffd166);
      rings[1].material.color.setHex(0x5cf2ff);
      rings[2].material.color.setHex(0xffe9a8);
    }
  }

  _updateCoreVisuals(dt, elapsed) {
    const ratio = this.coreMaxHp > 0 ? clamp(this.coreHp / this.coreMaxHp, 0, 1) : 0;
    const critical = ratio < 0.3;
    const lvl = this.coreLevel - 1;

    if (this.coreUnderAttackT > 0) this.coreUnderAttackT = Math.max(0, this.coreUnderAttackT - dt);
    if (this.coreHitFlash > 0) this.coreHitFlash = Math.max(0, this.coreHitFlash - dt * 2.6);
    const flash = this.coreHitFlash;

    if (this._coreRotor) this._coreRotor.rotateY(dt * (1.2 + ratio * 1.8));

    const target = critical ? COL_CRIMSON : ratio < 0.55 ? COL_AMBER : COL_CYAN;
    this._coreColor.lerp(target, damp(dt, 3.5));

    const pulse = critical
      ? 0.6 + 0.4 * Math.sin(elapsed * 9.5)
      : 0.9 + 0.1 * Math.sin(elapsed * 2.2);
    const levelBoost = 1 + lvl * 0.22;

    this._coreLight.color.copy(this._coreColor);
    this._coreLight.intensity = CORE_LIGHT_BASE * levelBoost * pulse * (ratio <= 0 ? 0.25 : 1) + flash * 26;
    this._coreLight.distance = 18 + lvl * 2;

    const beaconPulse = 0.65 + 0.35 * Math.sin(elapsed * (critical ? 12 : 3.4));
    for (let i = 0; i < this._coreGlow.length; i++) {
      const g = this._coreGlow[i];
      if (g.emissive) {
        g.mat.emissive.copy(this._coreColor);
        g.mat.emissiveIntensity = g.base * levelBoost * (i === this._coreGlow.length - 1 ? beaconPulse : pulse) + flash * 2;
      } else {
        g.mat.color.copy(this._coreColor).multiplyScalar(0.5 + beaconPulse * 0.5);
      }
    }

    // Shield ring: breathing glow, white-hot flash when struck, larger/brighter per level.
    const breathe = 0.5 + 0.5 * Math.sin(elapsed * 1.6);
    const s = 1 + lvl * 0.1 + flash * 0.06;
    this._shieldRing.scale.set(s, 1, s);
    this._shieldInner.scale.set(s, 1, s);
    this._shieldMat.color.copy(this._coreColor).lerp(COL_WHITE, flash * 0.55);
    this._shieldMat.opacity = Math.min(0.95, 0.1 + lvl * 0.06 + breathe * 0.05 + flash * 0.6);
    this._shieldInnerMat.color.copy(this._shieldMat.color);
    this._shieldInnerMat.opacity = Math.min(1, 0.22 + lvl * 0.14 + breathe * 0.1 + flash * 0.6);
  }

  _updatePadVisuals(dt, elapsed) {
    const hovered = this._hovered;
    const k = damp(dt, 10);
    for (let i = 0; i < PAD_COUNT; i++) {
      const pv = this._padVisuals[i];
      const def = this.defenses[i];
      const isHovered = !!hovered && hovered.kind !== 'core' && hovered.padIndex === i;

      let color;
      let opacity;
      if (isHovered) {
        const denied = hovered.kind === 'empty_pad' && !hovered.canAfford;
        color = denied ? COL_PAD_DENIED : COL_PAD_HOVER;
        opacity = 0.82 + 0.14 * Math.sin(elapsed * 7);
      } else if (def) {
        color = COL_PAD_OCCUPIED;
        opacity = 0.34;
      } else {
        color = COL_PAD_EMPTY;
        opacity = 0.62 + 0.22 * Math.sin(elapsed * 2.1 + i * 0.9);
      }
      pv.mat.color.lerp(color, k);
      pv.mat.opacity += (opacity - pv.mat.opacity) * k;
      pv.discMat.color.copy(pv.mat.color);
      pv.discMat.opacity = pv.mat.opacity * (isHovered ? 0.24 : 0.14);

      if (!def) continue;

      // Level rings.
      const rings = pv.levelRings;
      if (def.level === 1) {
        rings[0].material.opacity = 0.26;
      } else if (def.level === 2) {
        const p = 0.5 + 0.5 * Math.sin(elapsed * 2.6 + i);
        rings[0].material.opacity = 0.42 + p * 0.2;
        rings[1].material.opacity = 0.3 + (1 - p) * 0.22;
      } else {
        const t = elapsed * 4.2 + i;
        rings[0].material.opacity = 0.6 + 0.3 * Math.sin(t);
        rings[1].material.opacity = 0.6 + 0.3 * Math.sin(t + 2.1);
        rings[2].material.opacity = 0.6 + 0.3 * Math.sin(t + 4.2);
      }

      // HP arc: only when damaged, sweeps with remaining integrity.
      const ratio = def.maxHp > 0 ? clamp(def.hp / def.maxHp, 0, 1) : 0;
      if (def.hitFlash > 0) def.hitFlash = Math.max(0, def.hitFlash - dt * 3);
      if (ratio < 0.99) {
        pv.hpRing.visible = true;
        pv.hpRing.geometry.setDrawRange(0, Math.max(1, Math.ceil(HP_RING_SEGMENTS * ratio)) * 6);
        const hpCol = ratio > 0.6 ? COL_HP_OK : ratio > 0.3 ? COL_HP_WARN : COL_HP_CRIT;
        pv.hpMat.color.copy(hpCol).lerp(COL_WHITE, def.hitFlash * 0.6);
        const crit = ratio <= 0.3 ? 0.25 * Math.sin(elapsed * 10) : 0;
        pv.hpMat.opacity = clamp(0.7 + crit + def.hitFlash * 0.3, 0.2, 1);
      } else {
        pv.hpRing.visible = false;
      }
    }
  }

  _hideGhosts() {
    for (const type of DEFENSE_ORDER) this._ghosts[type].visible = false;
  }

  _updateGhost(elapsed) {
    const h = this._hovered;
    const show = !!h && h.kind === 'empty_pad' && !!h.pad;
    for (const type of DEFENSE_ORDER) {
      const ghost = this._ghosts[type];
      const active = show && type === this.selectedType;
      ghost.visible = active;
      if (!active) continue;
      ghost.position.set(h.pad.x, PAD_Y + 0.01, h.pad.z);
      ghost.rotation.y = h.pad.rot + Math.sin(elapsed * 1.4) * 0.07;
      const hex = h.canAfford ? GHOST_OK : GHOST_DENIED;
      this._ghostMat.color.setHex(hex);
      this._ghostWireMat.color.setHex(hex);
      this._ghostMat.opacity = 0.34 + 0.06 * Math.sin(elapsed * 4.5);
    }
  }

  /**
   * Animates Power Core rotor / beacon / shield and pad rings. Safe to call on its own
   * (title screen, game over): it clears any stale hover + ghost preview.
   */
  updateVisualsOnly(dt, elapsed, _keepHover = false) {
    if (!_keepHover) {
      this._hovered = null;
      this._hideGhosts();
    }
    const step = Number.isFinite(dt) ? clamp(dt, 0, 0.1) : 0;
    const t = Number.isFinite(elapsed) ? elapsed : 0;
    this._updateCoreVisuals(step, t);
    this._updatePadVisuals(step, t);
  }

  /* ---------------------------------------------------------------------- */
  /*  Combat update                                                         */
  /* ---------------------------------------------------------------------- */

  update(dt, elapsed, zombies, camera, playerPos, credits, onTurretKill) {
    const step = Number.isFinite(dt) ? clamp(dt, 0, 0.1) : 0;
    const t = Number.isFinite(elapsed) ? elapsed : 0;

    this._playerDistRef = playerPos || null;
    this._hovered = camera && playerPos ? this.getLookedAtTarget(camera, playerPos, credits) : null;
    this.updateVisualsOnly(step, t, true);
    this._updateGhost(t);

    const alive = zombies?.getAliveZombies?.() || [];
    const onKill = typeof onTurretKill === 'function' ? onTurretKill : null;

    for (let i = 0; i < PAD_COUNT; i++) {
      const def = this.defenses[i];
      if (!def) continue;
      def.cooldown -= step;
      if (def.flash > 0) def.flash = Math.max(0, def.flash - step * 5);
      const distToPlayer = playerPos ? Math.hypot(playerPos.x - def.x, playerPos.z - def.z) : 0;

      switch (def.type) {
        case 'sentry':
          this._updateSentry(def, step, t, zombies, alive, distToPlayer, onKill);
          break;
        case 'tesla':
          this._updateTesla(def, zombies, alive, distToPlayer, onKill);
          break;
        case 'flamer':
          this._updateFlamer(def, step, t, zombies, alive, distToPlayer, onKill);
          break;
        default:
          this._updateBarricade(def, zombies, alive, distToPlayer, onKill);
          break;
      }
    }
  }

  /** Nearest alive zombie to (x, z) within range, skipping anything in `exclude`. */
  _nearestZombie(alive, x, z, range, exclude) {
    let best = null;
    let bestD = range * range;
    for (let i = 0; i < alive.length; i++) {
      const zb = alive[i];
      if (!zAlive(zb)) continue;
      if (exclude && exclude.indexOf(zb) !== -1) continue;
      const p = zPos(zb);
      const dx = p.x - x;
      const dz = p.z - z;
      const d = dx * dx + dz * dz;
      if (d <= bestD) {
        bestD = d;
        best = zb;
      }
    }
    _nearestDistSq = bestD;
    return best;
  }

  _damage(zombies, zb, damage, hitPt, dir, def, onKill) {
    if (typeof zombies?.damageZombie !== 'function') return null;
    const res = zombies.damageZombie(zId(zb), damage, 'torso', hitPt, dir, TURRET_META[def.type]);
    if (res?.killed) {
      def.kills += 1;
      if (onKill) onKill(res, def);
    }
    return res;
  }

  /** Applies def.yaw (world yaw) to the turret head, or to the whole prop if it has no head. */
  _applyHeading(def) {
    if (def.headObj) {
      _q.setFromAxisAngle(UP, def.yaw - def.headParentYaw);
      def.headObj.quaternion.copy(def.headBaseQuat).multiply(_q);
    } else if (def.type === 'sentry' || def.type === 'flamer') {
      def.root.rotation.y = def.yaw;
    }
  }

  /** Writes the muzzle / nozzle world position into `out`. */
  _muzzleWorld(def, out) {
    if (def.muzzleObj) return def.muzzleObj.getWorldPosition(out);
    return out.set(def.x + Math.sin(def.yaw) * 0.85, def.muzzleY, def.z + Math.cos(def.yaw) * 0.85);
  }

  _setLaser(padIndex, from, to, opacity) {
    const line = this._lasers[padIndex];
    const attr = line.geometry.attributes.position;
    const a = attr.array;
    a[0] = from.x; a[1] = from.y; a[2] = from.z;
    a[3] = to.x; a[4] = to.y; a[5] = to.z;
    attr.needsUpdate = true;
    line.material.opacity = opacity;
    line.visible = true;
  }

  _updateSentry(def, dt, elapsed, zombies, alive, distToPlayer, onKill) {
    const target = this._nearestZombie(alive, def.x, def.z, def.range, null);

    if (!target) {
      // Standby: slow scan sweep with a short, faint beam.
      const sweep = def.baseYaw + Math.sin(elapsed * 0.7 + def.padIndex * 1.7) * 0.6;
      def.yaw = turnToward(def.yaw, sweep, dt, 1.6);
      this._applyHeading(def);
      this._muzzleWorld(def, _muzzle);
      _hit.set(
        _muzzle.x + Math.sin(def.yaw) * 3.6,
        Math.max(0.1, _muzzle.y - 0.5),
        _muzzle.z + Math.cos(def.yaw) * 3.6,
      );
      this._setLaser(def.padIndex, _muzzle, _hit, 0.14);
      return;
    }

    const tp = zPos(target);
    const targetYaw = Math.atan2(tp.x - def.x, tp.z - def.z);
    def.yaw = turnToward(def.yaw, targetYaw, dt, 9);
    this._applyHeading(def);
    this._muzzleWorld(def, _muzzle);
    _hit.set(tp.x, tp.y + ZOMBIE_AIM_HEIGHT, tp.z);
    this._setLaser(def.padIndex, _muzzle, _hit, 0.55 + def.flash * 0.4);

    if (def.cooldown > 0 || Math.abs(wrapPi(targetYaw - def.yaw)) > 0.22) return;
    def.cooldown = 1 / def.fireRate;
    def.flash = 1;

    _dir.subVectors(_hit, _muzzle);
    if (_dir.lengthSq() < 1e-8) _dir.set(Math.sin(def.yaw), 0, Math.cos(def.yaw));
    _dir.normalize();
    _neg.copy(_dir).negate();

    this.vfx?.spawnBulletTracer?.(_muzzle, _hit);
    this.vfx?.spawnImpactSparks?.(_hit, _neg);
    this.sound?.playSentryShot?.(distToPlayer);
    this._damage(zombies, target, def.damage, _hit, _dir, def, onKill);
  }

  _updateTesla(def, zombies, alive, distToPlayer, onKill) {
    // Coil orb glow (procedural fallback only): idle shimmer + discharge flash.
    if (def.glowObj?.material?.emissive) {
      def.glowObj.material.emissiveIntensity = 2.2 + def.flash * 6;
      def.glowObj.scale.setScalar(1 + def.flash * 0.35);
    }
    if (def.cooldown > 0) return;

    const first = this._nearestZombie(alive, def.x, def.z, def.range, null);
    if (!first) return;

    _chain.length = 0;
    _chain.push(first);
    while (_chain.length < def.chains) {
      const lp = zPos(_chain[_chain.length - 1]);
      const next = this._nearestZombie(alive, lp.x, lp.z, TESLA_HOP_RANGE, _chain);
      if (!next) break;
      _chain.push(next);
    }

    def.cooldown = 1 / def.fireRate;
    def.flash = 1;
    this.sound?.playTeslaZap?.(distToPlayer);

    _prev.set(def.x, def.muzzleY, def.z);
    let falloff = 1;
    for (let h = 0; h < _chain.length; h++) {
      const zb = _chain[h];
      const p = zPos(zb);
      if (!p) continue;
      _hit.set(p.x, p.y + ZOMBIE_AIM_HEIGHT, p.z);
      _dir.subVectors(_hit, _prev);
      if (_dir.lengthSq() < 1e-8) _dir.set(0, -1, 0);
      _dir.normalize();
      this.vfx?.spawnLightningArc?.(_prev, _hit, 0x55eeff);
      zombies?.applySlow?.(zId(zb), def.slowDur);
      this._damage(zombies, zb, def.damage * falloff, _hit, _dir, def, onKill);
      _prev.copy(_hit);
      falloff *= TESLA_HOP_FALLOFF;
    }
    _chain.length = 0;
  }

  _updateFlamer(def, dt, elapsed, zombies, alive, distToPlayer, onKill) {
    const target = this._nearestZombie(alive, def.x, def.z, def.range, null);
    if (!target) {
      const sweep = def.baseYaw + Math.sin(elapsed * 0.5 + def.padIndex * 2.3) * 0.45;
      def.yaw = turnToward(def.yaw, sweep, dt, 1.2);
      this._applyHeading(def);
      return;
    }

    const tp = zPos(target);
    const targetYaw = Math.atan2(tp.x - def.x, tp.z - def.z);
    def.yaw = turnToward(def.yaw, targetYaw, dt, 5.5);
    this._applyHeading(def);

    if (def.cooldown > 0 || Math.abs(wrapPi(targetYaw - def.yaw)) > 0.45) return;
    def.cooldown = 1 / def.fireRate;
    def.flash = 1;

    const ax = Math.sin(def.yaw);
    const az = Math.cos(def.yaw);
    _aim.set(ax, 0, az);
    this._muzzleWorld(def, _muzzle);
    this.vfx?.spawnFlameJet?.(_muzzle, _aim, def.range);
    this.sound?.playFlamerBurst?.(distToPlayer);

    const rangeSq = def.range * def.range;
    // Backwards: tolerant of the manager splicing its alive list when a zombie dies.
    for (let i = alive.length - 1; i >= 0; i--) {
      const zb = alive[i];
      if (!zAlive(zb)) continue;
      const p = zPos(zb);
      const dx = p.x - def.x;
      const dz = p.z - def.z;
      const dSq = dx * dx + dz * dz;
      if (dSq > rangeSq) continue;
      const d = Math.sqrt(dSq);
      if (d > 0.9 && (dx * ax + dz * az) / d <= FLAME_CONE_COS) continue;
      _hit.set(p.x, p.y + ZOMBIE_AIM_HEIGHT, p.z);
      _dir.subVectors(_hit, _muzzle);
      if (_dir.lengthSq() < 1e-8) _dir.copy(_aim);
      _dir.normalize();
      zombies?.applyBurn?.(zId(zb), def.burnDps, def.burnDur);
      this._damage(zombies, zb, def.damage, _hit, _dir, def, onKill);
      if (i > alive.length) i = alive.length;
    }
  }

  _updateBarricade(def, zombies, alive, distToPlayer, onKill) {
    if (def.cooldown > 0) return;
    def.cooldown = 1 / def.fireRate;

    // Collect up to 3 closest zombies in range (tiny insertion sort into scratch slots).
    const rangeSq = def.range * def.range;
    let count = 0;
    for (let i = 0; i < alive.length; i++) {
      const zb = alive[i];
      if (!zAlive(zb)) continue;
      const p = zPos(zb);
      const dx = p.x - def.x;
      const dz = p.z - def.z;
      const d = dx * dx + dz * dz;
      if (d > rangeSq) continue;
      let slot = count;
      while (slot > 0 && _nearD[slot - 1] > d) slot--;
      if (slot >= BARRICADE_MAX_TARGETS) continue;
      const last = Math.min(count, BARRICADE_MAX_TARGETS - 1);
      for (let j = last; j > slot; j--) {
        _near[j] = _near[j - 1];
        _nearD[j] = _nearD[j - 1];
      }
      _near[slot] = zb;
      _nearD[slot] = d;
      if (count < BARRICADE_MAX_TARGETS) count++;
    }
    if (count === 0) return;

    def.flash = 1;
    this.sound?.playTeslaZap?.(distToPlayer + 12);

    // Shock pylons sit at both ends of the barrier (local X axis).
    const yaw = def.root.rotation.y;
    const ex = Math.cos(yaw) * BARRICADE_HALF_SPAN;
    const ez = -Math.sin(yaw) * BARRICADE_HALF_SPAN;
    for (let k = 0; k < count; k++) {
      const zb = _near[k];
      _near[k] = null;
      const p = zPos(zb);
      if (!p) continue;
      const side = (p.x - def.x) * ex + (p.z - def.z) * ez >= 0 ? 1 : -1;
      _prev.set(def.x + ex * side, 1.28, def.z + ez * side);
      _hit.set(p.x, p.y + ZOMBIE_AIM_HEIGHT * 0.85, p.z);
      _dir.subVectors(_hit, _prev);
      if (_dir.lengthSq() < 1e-8) _dir.set(0, -1, 0);
      _dir.normalize();
      this.vfx?.spawnLightningArc?.(_prev, _hit, 0x45d8ff);
      zombies?.applySlow?.(zId(zb), BARRICADE_SLOW);
      this._damage(zombies, zb, def.damage, _hit, _dir, def, onKill);
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  State / reset                                                         */
  /* ---------------------------------------------------------------------- */

  getState() {
    const s = this._state;
    s.coreHp = this.coreHp;
    s.coreMaxHp = this.coreMaxHp;
    s.coreLevel = this.coreLevel;
    s.coreUnderAttack = this.coreUnderAttackT > 0;
    s.coreRepairCost = this.coreRepairCost;
    s.coreUpgradeCost = this.coreUpgradeCost;
    s.maxCoreLevel = this.maxCoreLevel;
    s.repairCost = this.repairCost;
    s.selectedType = this.selectedType;
    s.selectedConfig = DEFENSE_CONFIGS[this.selectedType];
    s.hoveredTarget = this._hovered;

    let active = 0;
    for (let i = 0; i < PAD_COUNT; i++) {
      const def = this.defenses[i];
      s.pads[i].defense = def ? this._snapshot(def) : null;
      if (!def) continue;
      let r = this._radarPool[active];
      if (!r) {
        r = { x: 0, z: 0, type: '', color: 0, level: 1, hpRatio: 1 };
        this._radarPool[active] = r;
      }
      r.x = def.x;
      r.z = def.z;
      r.type = def.type;
      r.color = def.config.color;
      r.level = def.level;
      r.hpRatio = def.maxHp > 0 ? def.hp / def.maxHp : 0;
      s.radarDefenses[active] = r;
      active++;
    }
    s.radarDefenses.length = active;
    s.activeCount = active;
    return s;
  }

  reset() {
    for (let i = 0; i < PAD_COUNT; i++) {
      this._removeDefense(i);
      this._lasers[i].visible = false;
    }
    // Belt and braces: drop any stray defense colliders, never the Core's.
    const colliders = this.env?.colliders;
    if (Array.isArray(colliders)) {
      for (let i = colliders.length - 1; i >= 0; i--) {
        const c = colliders[i];
        if (c && c !== this._coreCollider && Number.isInteger(c.padIndex) && (c.tag === 'barricade' || c.tag === 'turret')) {
          colliders.splice(i, 1);
        }
      }
      if (this._coreCollider && colliders.indexOf(this._coreCollider) === -1) colliders.push(this._coreCollider);
    }

    this._hovered = null;
    this._hideGhosts();

    this.coreHp = CORE_BASE_HP;
    this.coreMaxHp = CORE_BASE_HP;
    this.coreLevel = 1;
    this.coreUnderAttackT = 0;
    this.coreHitFlash = 0;
    this.selectedType = 'sentry';
    this._coreColor.copy(COL_CYAN);
  }
}
