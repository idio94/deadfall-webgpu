// DEADFALL — Zombie horde: articulated multi-part rigs, AI, Wave Director, acid projectiles,
// supply drops and the title-screen ambient showcase.
//
// Conventions
//  - Rigs face local +Z; `root.rotation.y = atan2(dx, dz)` turns them toward a target.
//  - Ground plane is y = 0. `playerPos` is the camera/eye position (only x/z used for ground logic).
//  - Every raycastable mesh carries `userData = { zombieId, hitZone: 'head'|'torso'|'limb' }`.
//  - `getState().nearestThreats[i].angle` is a WORLD-SPACE yaw bearing from the player to the
//    zombie: `Math.atan2(zombie.x - player.x, zombie.z - player.z)` (0 = +Z, +PI/2 = +X).
//    The HUD must subtract the player's own yaw to get a screen-relative radar angle.
//  - The manager auto-advances waves after each breather countdown. It does NOT call
//    `sound.playWaveStart` or `sound.playPickup`; `main.js` owns those cues (watch `getState().wave`
//    and the `onPickup` callback) so they never double-fire.
//  - Bullet-hit blood sprays are left to the caller of `damageZombie` (it has the exact hit point);
//    the manager itself handles decapitation gore, explosion gore and ground blood pools.

import * as THREE from 'three/webgpu';

// ---------------------------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------------------------

const HEADSHOT_MULT = 2.8;
const LIMB_MULT = 0.65;
const HIP_Y = 0.93;
const ARENA_LIMIT = 21;
const MAX_THREATS = 8;
const PROJECTILE_GRAVITY = 12;
const MAX_PROJECTILES = 12;
const MAX_DROPS = 6;
const DROP_LIFETIME = 50;

const ST_CHASE = 0;
const ST_ATTACK = 1;
const ST_SPIT = 2;
const ST_DYING = 3;
const ST_CORPSE = 4;
const ST_FADING = 5;

const ARCHETYPES = {
  shambler: {
    hp: 100, speed: 1.15, turn: 3.2, radius: 0.42, mass: 1.0, scale: 1.0,
    damage: 12, attackRange: 1.75, attackDur: 0.95, attackCooldown: 0.7,
    score: 100, stride: 5.6, stagger: 1.0, deathDur: 1.05, flank: 6,
  },
  runner: {
    hp: 62, speed: 5.6, turn: 6.5, radius: 0.38, mass: 0.8, scale: 0.98,
    damage: 9, attackRange: 1.65, attackDur: 0.5, attackCooldown: 0.35,
    score: 150, stride: 2.9, stagger: 1.25, deathDur: 0.85, flank: 9,
  },
  brute: {
    hp: 950, speed: 1.85, turn: 2.2, radius: 0.85, mass: 6.0, scale: 1.42,
    damage: 36, attackRange: 2.7, attackDur: 1.25, attackCooldown: 1.0,
    score: 750, stride: 3.3, stagger: 0.18, deathDur: 1.7, flank: 2.5,
  },
  spitter: {
    hp: 85, speed: 2.1, turn: 4.0, radius: 0.4, mass: 0.8, scale: 1.02,
    damage: 8, attackRange: 1.6, attackDur: 0.8, attackCooldown: 0.8,
    score: 220, stride: 5.0, stagger: 1.1, deathDur: 0.95, flank: 7,
    spitDamage: 15, spitRange: 15, spitCooldown: 3.2, spitDur: 1.05,
  },
};

const BODIES = {
  shambler: { chestW: 0.40, chestD: 0.26, bellyW: 0.36, hipW: 0.34, shoulderX: 0.20, hipX: 0.10, arm: 0.085, leg: 0.115, upArm: 0.30, foreArm: 0.27, head: 1.0 },
  runner:   { chestW: 0.35, chestD: 0.21, bellyW: 0.25, hipW: 0.28, shoulderX: 0.185, hipX: 0.09, arm: 0.07, leg: 0.10, upArm: 0.30, foreArm: 0.28, head: 0.96 },
  brute:    { chestW: 0.66, chestD: 0.44, bellyW: 0.56, hipW: 0.50, shoulderX: 0.36, hipX: 0.15, arm: 0.17, leg: 0.19, upArm: 0.31, foreArm: 0.29, head: 0.92 },
  spitter:  { chestW: 0.31, chestD: 0.24, bellyW: 0.19, hipW: 0.24, shoulderX: 0.17, hipX: 0.08, arm: 0.052, leg: 0.07, upArm: 0.34, foreArm: 0.34, head: 1.05 },
};

// Natural muted necrotic tints: light enough that the photographic vein/bruise albedo reads richly.
const SKIN_TINT = { shambler: 0xb4ab9c, runner: 0xc2b8aa, brute: 0xa8a094, spitter: 0xb0b098 };
// charcoal, olive, faded denim, dried-blood maroon, weathered khaki, ash grey
const SHIRT_TINTS = [0x585b60, 0x62684c, 0x607082, 0x663834, 0x7c7566, 0x6d7074].map((h) => new THREE.Color(h));
const PANTS_TINTS = [0x424752, 0x525046, 0x4b5b70, 0x464a3e].map((h) => new THREE.Color(h));
const HAZMAT_TINT = new THREE.Color(0x6f6840);
const SHADOW_OPACITY = 0.68; // core opacity of the contact shadow
const SHADOW_Y = 0.012;
const SAC_GLOW = 0.32; // muted bioluminescence, never a neon bulb

const DROP_COLORS = {
  ammo:    { rgb: [1.0, 0.62, 0.12], css: '#ffb030' },
  medkit:  { rgb: [0.95, 0.16, 0.14], css: '#ff3b34' },
  grenade: { rgb: [0.55, 0.78, 0.25], css: '#a4d94a' },
};

// ---------------------------------------------------------------------------------------------
// Scratch + helpers
// ---------------------------------------------------------------------------------------------

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _src = new THREE.Vector3();
const _upVec = new THREE.Vector3(0, 1, 0);
const _outDir = new THREE.Vector3();

// ---- real skinned Soldier.glb rigs (infected JTF-7 quarantine troopers) ----
const SOLDIER_HEIGHT = { shambler: 1.78, runner: 1.78, brute: 2.28, spitter: 1.62 }; // metres at archetype scale
const SOLDIER_TINT = { shambler: 0x6f7368, runner: 0x705555, brute: 0x4b4e54, spitter: 0x5c6d52 };
const SOLDIER_VISOR = {
  shambler: [0x000000, 0], runner: [0x000000, 0],
  brute: [0x8a5210, 0.38],   // dim amber
  spitter: [0x3f8a1c, 0.42], // toxic green
};
const SOLDIER_HUNCH = { shambler: 0.37, runner: 0.34, brute: 0.29, spitter: 0.45 };
const SOLDIER_REACH = { shambler: 0.44, runner: 0.14, brute: 0.12, spitter: 0.24 }; // idle forward arm reach
// rain-slicked tactical armour: damp base roughness + thin water-film clearcoat per archetype
const SOLDIER_LOOK = {
  shambler: { rough: 0.56, metal: 0.2, coat: 0.4, coatRough: 0.32 },
  runner:   { rough: 0.5, metal: 0.18, coat: 0.46, coatRough: 0.26 },
  brute:    { rough: 0.44, metal: 0.3, coat: 0.55, coatRough: 0.2 },
  spitter:  { rough: 0.58, metal: 0.14, coat: 0.35, coatRough: 0.36 },
};
const SOLDIER_ENV = 1.15; // crisp HDRI / cruiser-strobe glints on wet shoulders and helmets

// ---- distinct Blender-sculpted variants (assets.cloneZombie): archetype -> public variant name ----
const VARIANT = { shambler: 'walker', runner: 'runner', brute: 'brute', spitter: 'spitter' };
// Authored GLBs keep their painted albedo / emissive; they only receive a thin rain film on top.
const VARIANT_WET = {
  shambler: { coat: 0.38, coatRough: 0.3, env: 1.1 },   // soaked fatigues
  runner:   { coat: 0.5, coatRough: 0.22, env: 1.15 },  // blood-slick civilian
  brute:    { coat: 0.55, coatRough: 0.18, env: 1.25 }, // wet EOD plate + decon tanks
  spitter:  { coat: 0.6, coatRough: 0.16, env: 1.2 },   // glossy hazmat rubber
};
const KILL_CREDITS = { walker: 100, runner: 125, spitter: 180, brute: 350 };
const HEADSHOT_CREDITS = 50;
const AGGRO_RANGE = 24;
const AGGRO_SOUND = { shambler: 'aggro', runner: 'runner_shriek', brute: 'brute_roar', spitter: 'spitter_gurgle' };
// ---- hybrid tower-defense + boss tunables ----
const PLAYER_AGGRO_RANGE = 10.5; // inside this the player always outranks defenses / the Power Core
const PLAYER_AGGRO_TIME = 6.5;   // seconds a zombie hunts the player after being shot by them
const DEFENSE_SCAN_RANGE = 4.4;
const CORE_HIT_PAD = 1.35;
const BURN_FX_INTERVAL = 0.18;
const BOSS_NAME = 'ALPHA JUGGERNAUT';
const BOSS_GLOW = 0xff2a14;      // crimson-amber visor / pustule tint
const BOSS_SCORE = 2500;
const BOSS_CREDITS = 800;
// the Alpha reuses the brute rig, clips and behaviour; only its payout differs
const ALPHA_CFG = { ...ARCHETYPES.brute, score: BOSS_SCORE };
const WALK_REF_SPEED = 1.45; // m/s the 'Walk' clip covers at 1.8 m height
const RUN_REF_SPEED = 3.9;

const _qp = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _qc = new THREE.Quaternion();
const _axR = new THREE.Vector3();
const _axF = new THREE.Vector3();
const _armD = new THREE.Vector3();
const _armT = new THREE.Vector3();
const _box = new THREE.Box3();

/** Post-animation additive rotation expressed in WORLD space (independent of bone-local axes). */
function applyWorldRotation(bone, qWorld) {
  bone.parent.getWorldQuaternion(_qp);
  _qi.copy(_qp).invert();
  bone.quaternion.premultiply(_qp).premultiply(qWorld).premultiply(_qi);
}

/** Swing a bone so its length axis blends toward a world-space direction by weight w. */
function aimBone(bone, axisLocal, targetDir, w) {
  bone.parent.getWorldQuaternion(_qp);
  _armD.copy(axisLocal).applyQuaternion(bone.quaternion).applyQuaternion(_qp).normalize();
  _armT.copy(_armD).lerp(targetDir, w).normalize();
  _qa.setFromUnitVectors(_armD, _armT);
  _qi.copy(_qp).invert();
  bone.quaternion.premultiply(_qp).premultiply(_qa).premultiply(_qi);
}

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

function easeOutBounce(t) {
  const n1 = 7.5625, d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) { t -= 1.5 / d1; return n1 * t * t + 0.75; }
  if (t < 2.5 / d1) { t -= 2.25 / d1; return n1 * t * t + 0.9375; }
  t -= 2.625 / d1;
  return n1 * t * t + 0.984375;
}

function pbr(set, opts) {
  const s = set || {};
  return new THREE.MeshStandardMaterial({
    map: s.map || null,
    normalMap: s.normalMap || null,
    roughnessMap: s.roughnessMap || null,
    metalnessMap: s.metalnessMap || null,
    roughness: 1,
    metalness: s.metalnessMap ? 1 : 0,
    ...opts,
  });
}

// ---------------------------------------------------------------------------------------------
// Sculpted anatomy (shared unit-sized geometries, scaled per body part)
// ---------------------------------------------------------------------------------------------

const _sv = new THREE.Vector3();
const gauss = (d, w) => Math.exp(-(d * d) / (w * w));

function organicNoise(x, y, z) {
  return Math.sin(x * 7.1 + 1.3) * Math.sin(y * 6.3 + 2.1) * Math.sin(z * 8.7 + 0.7) * 0.6
    + Math.sin(x * 17.3 + y * 13.1 + 4.2) * Math.sin(z * 15.7 - y * 11.3 + 0.5) * 0.4;
}

/** Average normals of coincident vertices so lathe/sphere seams and poles shade smoothly. */
function weldNormals(geo) {
  const p = geo.attributes.position;
  const n = geo.attributes.normal;
  const acc = new Map();
  const keys = new Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const k = Math.round(p.getX(i) * 1e4) + '_' + Math.round(p.getY(i) * 1e4) + '_' + Math.round(p.getZ(i) * 1e4);
    keys[i] = k;
    let a = acc.get(k);
    if (!a) { a = [0, 0, 0]; acc.set(k, a); }
    a[0] += n.getX(i); a[1] += n.getY(i); a[2] += n.getZ(i);
  }
  for (let i = 0; i < p.count; i++) {
    const a = acc.get(keys[i]);
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    n.setXYZ(i, a[0] / l, a[1] / l, a[2] / l);
  }
  n.needsUpdate = true;
}

/** Deform every vertex with a position-only function (+ optional lumpy organic noise). */
function sculpt(geo, fn, noiseAmt = 0) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    _sv.fromBufferAttribute(p, i);
    if (fn) fn(_sv);
    if (noiseAmt) {
      const k = 1 + organicNoise(_sv.x, _sv.y, _sv.z) * noiseAmt;
      _sv.x *= k; _sv.z *= k;
    }
    p.setXYZ(i, _sv.x, _sv.y, _sv.z);
  }
  p.needsUpdate = true;
  geo.computeVertexNormals();
  weldNormals(geo);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/** Bake a per-vertex colour (sampled from the un-deformed positions). fn(v, rgbArray). */
function paint(geo, fn) {
  const p = geo.attributes.position;
  const col = new Float32Array(p.count * 3);
  const rgb = [1, 1, 1];
  for (let i = 0; i < p.count; i++) {
    _sv.fromBufferAttribute(p, i);
    rgb[0] = rgb[1] = rgb[2] = 1;
    fn(_sv, rgb);
    col[i * 3] = rgb[0]; col[i * 3 + 1] = rgb[1]; col[i * 3 + 2] = rgb[2];
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** Smooth body-of-revolution from a coarse [radius, y] profile (y ascending). Seam faces the back. */
function lathe(profile, radial, rows) {
  const pts = new THREE.SplineCurve(profile.map((q) => new THREE.Vector2(q[0], q[1]))).getPoints(rows);
  for (let i = 0; i < pts.length; i++) if (pts[i].x < 0) pts[i].x = 0;
  const g = new THREE.LatheGeometry(pts, radial);
  g.rotateY(Math.PI);
  return g;
}

function mergeGeos(list) {
  const pos = [], nor = [], uv = [], idx = [];
  let off = 0;
  for (const g of list) {
    const p = g.attributes.position.array, n = g.attributes.normal.array, u = g.attributes.uv.array;
    for (let i = 0; i < p.length; i++) { pos.push(p[i]); nor.push(n[i]); }
    for (let i = 0; i < u.length; i++) uv.push(u[i]);
    const ix = g.index.array;
    for (let i = 0; i < ix.length; i++) idx.push(ix[i] + off);
    off += g.attributes.position.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(idx);
  return out;
}

/** Splayed, gnarled claw hand: bony palm + four knuckled fingers + thumb in one draw call. */
function buildHand(side) {
  const parts = [];
  const palm = new THREE.SphereGeometry(0.5, 10, 8);
  palm.scale(0.68, 0.5, 0.26);
  palm.translate(0, 0.2, 0);
  parts.push(palm);
  const finger = (x, y, len, rad, splay, curl) => {
    const f = new THREE.CylinderGeometry(rad, rad * 0.42, len, 5, 6);
    f.translate(0, -len / 2, 0);
    sculpt(f, (v) => {
      const t = -v.y / len;
      const k = 1 + 0.3 * (gauss(t - 0.36, 0.07) + gauss(t - 0.7, 0.06)); // swollen knuckles
      v.x *= k; v.z *= k;
      v.z -= curl * len * t * t; // clawed curl toward the palm side
    });
    f.rotateZ(splay * side);
    f.translate(x * side, y, 0);
    parts.push(f);
  };
  finger(-0.24, 0.05, 0.22, 0.068, -0.22, 0.55);
  finger(-0.08, 0.03, 0.27, 0.072, -0.06, 0.7);
  finger(0.08, 0.03, 0.26, 0.072, 0.08, 0.65);
  finger(0.24, 0.06, 0.20, 0.062, 0.24, 0.78);
  finger(0.28, 0.28, 0.19, 0.082, 0.88, 0.55); // thumb
  return sculpt(mergeGeos(parts), null, 0.05);
}

function buildAnatomy() {
  // ---- skull: cranium, brow ridge, recessed sockets, cheekbones, gaunt nose bridge, maxilla ----
  const skull = new THREE.SphereGeometry(0.5, 34, 26);
  skull.rotateY(-Math.PI / 2); // UV seam to the back of the head
  paint(skull, (v, c) => {
    const front = clamp(v.z / 0.25, 0, 1);
    const n = organicNoise(v.x * 2, v.y * 2, v.z * 2);
    let k = 0.93 + 0.07 * n;
    for (let s = -1; s <= 1; s += 2) {
      const ex = (v.x - s * 0.2) / 0.12, ey = (v.y - 0.04) / 0.085;
      k *= 1 - 0.8 * Math.exp(-(ex * ex + ey * ey)) * front; // shadowed eye sockets
    }
    k *= 1 - 0.25 * gauss(v.y + 0.22, 0.1) * front * (1 - gauss(v.x, 0.12)); // hollow cheeks
    c[0] = c[1] = c[2] = k;
    // dried blood crusted around the mouth and down the chin
    const w = clamp((gauss(v.x, 0.2) * gauss(v.y + 0.42, 0.13) + 0.6 * gauss(v.x - 0.07, 0.06) * gauss(v.y + 0.3, 0.1))
      * front * (0.8 + 0.5 * n), 0, 0.85);
    c[0] = lerp(c[0], 0.2, w); c[1] = lerp(c[1], 0.05, w); c[2] = lerp(c[2], 0.04, w);
  });
  sculpt(skull, (v) => {
    const x0 = v.x, y0 = v.y, z0 = v.z;
    const front = clamp(z0 / 0.25, 0, 1);
    if (y0 < 0) {
      const t = smooth(-y0 / 0.5);
      v.x *= 1 - 0.42 * t;                 // narrow jaw / chin
      if (z0 < 0) v.z *= 1 - 0.3 * t;      // skull base tucks in toward the neck
    } else if (z0 < 0) {
      v.z *= 1 + 0.1 * smooth(y0 / 0.3);   // elongated cranium
    }
    v.x *= 1 - 0.08 * gauss(y0 - 0.1, 0.12) * front;                       // pinched temples
    v.z += 0.055 * gauss(y0 - 0.17, 0.05) * front * (1 - 0.5 * gauss(x0, 0.06)); // brow ridge
    for (let s = -1; s <= 1; s += 2) {
      const ex = (x0 - s * 0.2) / 0.105, ey = (y0 - 0.04) / 0.075;
      v.z -= 0.15 * Math.exp(-(ex * ex + ey * ey)) * front;                // deep eye sockets
    }
    v.x *= 1 + 0.07 * gauss(y0 + 0.07, 0.05) * front;                      // cheekbones
    v.z += 0.02 * gauss(Math.abs(x0) - 0.25, 0.1) * gauss(y0 + 0.07, 0.05) * front;
    v.x *= 1 - 0.16 * gauss(y0 + 0.24, 0.09) * front;                      // sunken cheeks
    v.z += 0.05 * gauss(x0, 0.07) * gauss(y0 + 0.05, 0.1) * front;         // nose bridge
    v.z += 0.04 * gauss(x0, 0.16) * gauss(y0 + 0.36, 0.1) * front;         // maxilla
  }, 0.025);

  // ---- mandible ----
  const jaw = new THREE.SphereGeometry(0.5, 18, 12);
  jaw.rotateY(-Math.PI / 2);
  paint(jaw, (v, c) => {
    const n = organicNoise(v.x * 2, v.y * 2, v.z * 2);
    const w = clamp(smooth((v.z + 0.05) / 0.35) * (0.55 + 0.35 * n) * (0.5 + 0.5 * smooth((v.y + 0.3) / 0.4)), 0, 0.8);
    c[0] = lerp(0.95, 0.2, w); c[1] = lerp(0.95, 0.05, w); c[2] = lerp(0.95, 0.04, w);
  });
  sculpt(jaw, (v) => {
    const tz = smooth(v.z + 0.5);
    if (v.y > 0) v.y *= 0.3;            // flat tooth line
    else if (v.z < 0) v.y *= 0.7;       // thin ramus at the back
    v.x *= 1 - 0.32 * tz;               // tapers to the chin
    if (v.z > 0.2 && v.y < 0) v.z *= 1.08;
  }, 0.03);

  // ---- gaunt, half-rotted nose ----
  const nose = sculpt(new THREE.SphereGeometry(0.5, 8, 6), (v) => {
    const t = clamp(0.5 - v.y, 0, 1);
    v.x *= lerp(0.35, 1, t);
    v.z *= v.z > 0 ? lerp(0.3, 1, t) : 0.3;
  });

  // ---- jagged tooth arc (opens toward -Z, bulges toward the face) ----
  const teeth = new THREE.TorusGeometry(0.5, 0.1, 5, 18, Math.PI);
  teeth.rotateX(Math.PI / 2);
  sculpt(teeth, (v) => {
    const n = Math.sin(v.x * 61.7 + 1.1) * Math.sin(v.x * 23.3 + v.z * 31.9);
    v.y *= 1 + 0.55 * n;
    if (n < -0.55) v.y *= 0.25; // missing teeth
  });

  // ---- neck: tendons, flared trapezius root ----
  const neck = sculpt(lathe([[0.62, -0.5], [0.5, -0.3], [0.45, 0], [0.47, 0.3], [0.5, 0.5]], 12, 8), (v) => {
    const front = clamp(v.z / 0.2, 0, 1);
    v.z += 0.05 * gauss(Math.abs(v.x) - 0.2, 0.09) * front; // sternomastoid cords
    v.z += 0.04 * gauss(v.x, 0.08) * gauss(v.y - 0.1, 0.15) * front; // larynx
  }, 0.03);

  // ---- ribcage: flared ribs, hunched upper back, collarbones, shoulder girdle ----
  const chest = sculpt(lathe([
    [0, -0.5], [0.36, -0.5], [0.41, -0.4], [0.47, -0.2], [0.5, 0], [0.5, 0.15],
    [0.47, 0.28], [0.4, 0.37], [0.26, 0.44], [0.14, 0.49], [0, 0.5],
  ], 28, 32), (v) => {
    const x0 = v.x, y0 = v.y, z0 = v.z;
    const front = clamp(z0 / 0.2, 0, 1), back = clamp(-z0 / 0.2, 0, 1);
    v.z *= z0 > 0 ? 0.9 : 1 + 0.3 * smooth((y0 + 0.05) / 0.4);            // hunched upper back
    v.x *= 1 + 0.1 * gauss(y0 - 0.24, 0.1);                               // shoulder girdle
    const rib = Math.sin((y0 + 0.5) * 34) * 0.018 * smooth((0.12 - y0) / 0.3) * (1 - gauss(x0, 0.1) * front);
    v.x *= 1 + rib; v.z *= 1 + rib;                                       // rib ridges
    v.z -= 0.035 * gauss(x0, 0.05) * front * smooth((0.3 - y0) / 0.2);    // sternum groove
    v.z += 0.02 * gauss(Math.abs(x0) - 0.2, 0.12) * gauss(y0 - 0.12, 0.1) * front; // wasted pectorals
    v.z += 0.04 * gauss(y0 - 0.31 + Math.abs(x0) * 0.1, 0.04) * front * (1 - gauss(x0, 0.04)); // collarbones
    v.z -= 0.05 * gauss(x0, 0.2) * smooth((-0.2 - y0) / 0.25) * front;    // sunken upper belly
    v.z += 0.03 * gauss(x0, 0.05) * back;                                 // spine groove
    v.z -= 0.03 * gauss(Math.abs(x0) - 0.22, 0.09) * gauss(y0 - 0.15, 0.12) * back; // shoulder blades
  }, 0.02);

  // ---- abdomen: narrow waist flaring up into the ribs ----
  const belly = sculpt(lathe([
    [0, -0.52], [0.46, -0.5], [0.47, -0.3], [0.41, -0.05], [0.42, 0.15], [0.48, 0.4], [0.5, 0.55], [0, 0.56],
  ], 20, 14), (v) => {
    const front = clamp(v.z / 0.2, 0, 1), back = clamp(-v.z / 0.2, 0, 1);
    v.z *= 1 - 0.12 * gauss(v.y, 0.25) * front; // starved, hollow gut
    v.z += 0.03 * gauss(v.x, 0.06) * back;
  }, 0.03);

  // ---- pelvis: iliac crests, narrow groin ----
  const pelvis = new THREE.SphereGeometry(0.5, 18, 12);
  pelvis.rotateY(-Math.PI / 2);
  sculpt(pelvis, (v) => {
    const y0 = v.y;
    if (y0 > 0) v.x *= 1.06;
    else v.x *= 1 - 0.2 * smooth(-y0 / 0.5);
    if (v.z < 0 && y0 < 0.1) v.z *= 1.12;
    else if (v.z > 0) v.z *= 0.92;
  }, 0.03);

  // ---- limbs (pivot at the joint, hanging down -Y) ----
  const upperArm = sculpt(lathe([
    [0, -1.04], [0.3, -1.03], [0.36, -0.97], [0.33, -0.88], [0.36, -0.75], [0.44, -0.5], [0.46, -0.35],
    [0.42, -0.2], [0.5, -0.1], [0.56, 0], [0.5, 0.08], [0.3, 0.14], [0, 0.16],
  ], 12, 16), (v) => {
    const z0 = v.z;
    v.z *= 0.9;
    if (z0 > 0) v.z *= 1 + 0.14 * gauss(v.y + 0.45, 0.2);  // bicep
    else v.z *= 1 + 0.1 * gauss(v.y + 0.55, 0.2);          // tricep
  }, 0.045);

  const foreArm = sculpt(lathe([
    [0, -1.02], [0.2, -1.01], [0.22, -0.92], [0.26, -0.75], [0.38, -0.45], [0.46, -0.22],
    [0.44, -0.1], [0.4, -0.02], [0.36, 0.04], [0.2, 0.07], [0, 0.08],
  ], 12, 14), (v) => {
    if (v.y < -0.55) v.z *= lerp(1, 0.78, smooth((-0.55 - v.y) / 0.4)); // flat bony wrist
    if (v.z < 0) v.z *= 1 + 0.12 * gauss(v.y + 0.03, 0.08);              // elbow point
  }, 0.045);

  const thigh = sculpt(lathe([
    [0, -1.03], [0.3, -1.02], [0.38, -0.96], [0.36, -0.88], [0.38, -0.75], [0.48, -0.45],
    [0.52, -0.2], [0.5, -0.05], [0.42, 0.04], [0.2, 0.08], [0, 0.09],
  ], 12, 14), (v) => {
    if (v.z > 0) v.z += 0.06 * gauss(v.y + 0.95, 0.07) * gauss(v.x, 0.25); // kneecap
  }, 0.04);

  const shin = sculpt(lathe([
    [0, -1.0], [0.2, -0.99], [0.21, -0.9], [0.27, -0.7], [0.4, -0.4], [0.44, -0.25],
    [0.4, -0.1], [0.42, -0.02], [0.36, 0.05], [0.18, 0.08], [0, 0.09],
  ], 12, 14), (v) => {
    if (v.z < 0) v.z *= 1 + 0.25 * gauss(v.y + 0.32, 0.2); // calf
    else v.z *= 0.86;                                      // sharp shin bone
  }, 0.04);

  const foot = sculpt(new THREE.SphereGeometry(0.5, 12, 8), (v) => {
    const tz = smooth(v.z + 0.5);
    if (v.y < 0) v.y *= 0.55;               // flat sole
    else v.y *= 1 - 0.55 * tz;              // slopes down to the toes
    v.x *= 0.72 + 0.28 * smooth((v.z + 0.5) * 1.4); // narrow heel
  }, 0.03);

  const shadowDisc = new THREE.PlaneGeometry(1, 1);
  shadowDisc.rotateX(-Math.PI / 2);

  return {
    skull, jaw, nose, teeth, neck, chest, belly, pelvis,
    upperArm, foreArm, thigh, shin, foot,
    handL: buildHand(1), handR: buildHand(-1),
    shadowDisc,
  };
}

/** Soft radial contact-shadow blob that plants each zombie on the wet asphalt. */
function makeContactShadowTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  // dense occluded core under the boots, long feathered falloff to nothing
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(0.2, 'rgba(0,0,0,0.94)');
  grad.addColorStop(0.42, 'rgba(0,0,0,0.58)');
  grad.addColorStop(0.64, 'rgba(0,0,0,0.24)');
  grad.addColorStop(0.84, 'rgba(0,0,0,0.06)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/**
 * Shared greyscale grime detail (linear data): bright = raised dry crust / dried blood (rough),
 * dark = rain-wet streaks (glossy). Drives roughness, clearcoat roughness and bump. Tileable.
 */
function makeGrimeDetailTexture() {
  if (typeof document === 'undefined') return null;
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(214,214,214)';
  g.fillRect(0, 0, S, S);
  const wrap = (fn) => {
    for (let ox = -S; ox <= S; ox += S) for (let oy = -S; oy <= S; oy += S) { g.save(); g.translate(ox, oy); fn(); g.restore(); }
  };
  const blob = (x, y, r, v, a) => wrap(() => {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${v},${v},${v},${a})`);
    gr.addColorStop(1, `rgba(${v},${v},${v},0)`);
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  });
  for (let i = 0; i < 46; i++) blob(Math.random() * S, Math.random() * S, rnd(14, 46), 168, rnd(0.25, 0.55)); // wet patches
  for (let i = 0; i < 60; i++) blob(Math.random() * S, Math.random() * S, rnd(4, 18), 255, rnd(0.4, 0.9));    // dried blood / mud crust
  // rain run-off streaks
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * S, y = Math.random() * S, len = rnd(18, 80), w = rnd(0.8, 2.4);
    wrap(() => {
      g.strokeStyle = `rgba(150,150,150,${rnd(0.2, 0.5)})`;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x, y);
      g.bezierCurveTo(x + rnd(-3, 3), y + len * 0.3, x + rnd(-4, 4), y + len * 0.7, x + rnd(-5, 5), y + len);
      g.stroke();
    });
  }
  // fine grit speckle
  for (let i = 0; i < 2600; i++) {
    const v = Math.random() < 0.5 ? 255 : 150;
    g.fillStyle = `rgba(${v},${v},${v},${rnd(0.12, 0.4)})`;
    g.fillRect(Math.random() * S, Math.random() * S, rnd(0.6, 1.8), rnd(0.6, 1.8));
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 3);
  t.anisotropy = 4;
  return t;
}

/** Cracked visor detail: glossy dark glass (low value) split by rough raised fracture lines. */
function makeVisorCrackTexture() {
  if (typeof document === 'undefined') return null;
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(84,84,84)';
  g.fillRect(0, 0, S, S);
  g.lineCap = 'round';
  const crack = (x, y, a, len, w, depth) => {
    while (len > 4) {
      const seg = rnd(6, 16);
      const nx = x + Math.cos(a) * seg, ny = y + Math.sin(a) * seg;
      g.strokeStyle = `rgba(255,255,255,${rnd(0.65, 1)})`;
      g.lineWidth = w;
      g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
      x = nx; y = ny; len -= seg;
      a += rnd(-0.55, 0.55);
      if (depth < 2 && Math.random() < 0.3) crack(x, y, a + rnd(0.5, 1.1) * (Math.random() < 0.5 ? -1 : 1), len * 0.55, w * 0.6, depth + 1);
    }
  };
  for (let i = 0; i < 5; i++) {
    const cx = Math.random() * S, cy = Math.random() * S; // impact star
    const rays = 5 + ((Math.random() * 4) | 0);
    for (let r = 0; r < rays; r++) crack(cx, cy, (r / rays) * Math.PI * 2 + rnd(-0.3, 0.3), rnd(40, 120), rnd(1.2, 2.2), 0);
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, 14);
    gr.addColorStop(0, 'rgba(255,255,255,0.8)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(cx - 14, cy - 14, 28, 28);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 2);
  t.anisotropy = 4;
  return t;
}

function makeIconTexture(type, css) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  g.strokeStyle = css;
  g.fillStyle = css;
  g.lineWidth = 7;
  g.save();
  g.translate(64, 64);
  g.rotate(Math.PI / 4);
  g.strokeRect(-39, -39, 78, 78);
  g.restore();
  if (type === 'medkit') {
    g.fillRect(53, 36, 22, 56);
    g.fillRect(36, 53, 56, 22);
  } else if (type === 'ammo') {
    for (let i = 0; i < 3; i++) {
      const x = 41 + i * 17;
      g.fillRect(x, 58, 11, 30);
      g.beginPath();
      g.ellipse(x + 5.5, 58, 5.5, 16, 0, Math.PI, 0);
      g.fill();
    }
  } else {
    g.beginPath();
    g.arc(64, 72, 19, 0, Math.PI * 2);
    g.fill();
    g.fillRect(56, 42, 16, 14);
    g.fillRect(70, 40, 16, 6);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------------------------------------
// ZombieManager
// ---------------------------------------------------------------------------------------------

export class ZombieManager {
  constructor(scene, textures, sound, vfx, assets = null) {
    this.scene = scene;
    this.textures = textures || {};
    this.sound = sound || null;
    this.vfx = vfx || null;
    this.assets = assets;
    this._dt = 1 / 60;
    this._soldierDims = new Map(); // bind-pose height per GLB variant
    this._rigFailed = {};          // archetypes whose skinned rig could not be built
    /** Optional hook: ({ type, headshot, position, credits, archetype, id, score, wave }) => void */
    this.onKill = null;

    // ---- anatomical hitboxes parented to the animated bones of Soldier rigs ----
    this.hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    this.hitGeo = {
      head: new THREE.SphereGeometry(0.17, 10, 8),
      torso: new THREE.BoxGeometry(0.44, 0.55, 0.30),
      limb: new THREE.BoxGeometry(0.46, 0.85, 0.32),
    };

    // ---- shared geometries (unit sized, scaled per part) ----
    const pillar = new THREE.CylinderGeometry(0.12, 0.32, 1, 14, 1, true);
    const ring = new THREE.RingGeometry(0.78, 1, 40);
    ring.rotateX(-Math.PI / 2);
    this.geo = {
      ellip: new THREE.SphereGeometry(0.5, 16, 12),
      joint: new THREE.SphereGeometry(0.5, 10, 8),
      box: new THREE.BoxGeometry(1, 1, 1),
      pillar,
      ring,
      ...buildAnatomy(), // sculpted skull / ribcage / limbs / claw hands
    };
    this.shadowTex = makeContactShadowTexture();
    this.grimeTex = makeGrimeDetailTexture();     // shared by every Soldier clone
    this.visorCrackTex = makeVisorCrackTexture();

    // ---- eyes: dark, wet, sunken. No emissive — the only highlight is a tiny specular glint
    //      picked up from the flashlight / fires. Brute keeps a dim amber cracked-visor slit. ----
    const wetEye = (hex) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.07, metalness: 0, envMapIntensity: 0.9 });
    this.eyeMats = {
      shambler: wetEye(0x0d0b09),
      runner: wetEye(0x180806),
      brute: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 0.19, 0.035) }),
      spitter: wetEye(0x0b0f07),
    };
    this.bileMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.7, 3.2, 0.35) });
    // Alpha Juggernaut visor slits on the procedural fallback rig (HDR crimson-amber, blooms)
    this.bossEyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 0.5, 0.12) });

    // ---- containers ----
    this.zombies = [];
    this.byId = new Map();
    this.pool = { shambler: [], runner: [], brute: [], spitter: [] };
    this._nextId = 1;
    this._targets = [];
    this._targetsDirty = false;

    // ---- acid projectiles ----
    this.projectiles = [];
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      const mesh = new THREE.Mesh(this.geo.ellip, this.bileMat);
      mesh.visible = false;
      mesh.raycast = () => {};
      scene.add(mesh);
      this.projectiles.push({ mesh, active: false, vx: 0, vy: 0, vz: 0, damage: 0, sx: 0, sz: 0, age: 0 });
    }

    // ---- supply drops ----
    this.drops = [];
    this.pendingDrops = [];
    this._dropCycle = 0;
    this.crateMat = pbr(this.textures.polymer || this.textures.gunmetal, { color: 0x6b7350, roughness: 0.9 });
    this.dropMats = {};
    for (const type of Object.keys(DROP_COLORS)) {
      const c = DROP_COLORS[type];
      const col = new THREE.Color(c.rgb[0], c.rgb[1], c.rgb[2]);
      this.dropMats[type] = {
        band: new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(2.6) }),
        pillar: new THREE.MeshBasicMaterial({
          color: col.clone().multiplyScalar(1.6), transparent: true, opacity: 0.2,
          blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
        }),
        ring: new THREE.MeshBasicMaterial({
          color: col.clone().multiplyScalar(2.0), transparent: true, opacity: 0.55,
          blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
        }),
        icon: new THREE.SpriteMaterial({
          map: makeIconTexture(type, c.css), color: col.clone().lerp(new THREE.Color(1, 1, 1), 0.5).multiplyScalar(1.8),
          transparent: true, depthWrite: false,
        }),
      };
    }

    // ---- wave director ----
    this.wave = 0;
    this.betweenWaves = false;
    this.nextWaveTimer = 0;
    this.spawnQueue = [];
    this.spawnTimer = 0;
    this.maxAlive = 12;
    this.aliveCount = 0;
    this.isPrepPhase = false;
    this._aliveCache = [];
    this._defenseSys = null;

    // ---- stats ----
    this.kills = 0;
    this.headshots = 0;
    this.score = 0;

    this._threats = [];
    for (let i = 0; i < MAX_THREATS; i++) this._threats.push({ angle: 0, dist: 0, type: 'shambler' });
    this._threatCount = 0;
    this._groanCd = 0;
    this._hurtCd = 0;
    this._aggroCd = 0;
    this._stepCd = 0;
    this._hordeT = rnd(5, 9);
    this._elapsed = 0;
  }

  // -------------------------------------------------------------------------------------------
  // Rig construction
  // -------------------------------------------------------------------------------------------

  _buildRig(type) {
    const A = this.assets;
    if (A && (typeof A.cloneZombie === 'function' || typeof A.cloneSoldier === 'function') && !this._rigFailed[type]) {
      let real = null;
      try { real = this._buildSoldierRig(type); } catch (err) { console.warn('[zombies] Skinned rig failed, using procedural rig', err); }
      if (real) return real;
      this._rigFailed[type] = true;
    }
    const G = this.geo;
    const T = this.textures;
    const B = BODIES[type];
    const h = B.head;

    const skinOpts = { color: SKIN_TINT[type], roughness: 0.82, metalness: 0, envMapIntensity: 0.45 };
    const skin = pbr(T.zombieSkin, skinOpts);
    // face shares the skin look but multiplies baked vertex colour (socket shadow, mouth blood)
    const face = pbr(T.zombieSkin, { ...skinOpts, vertexColors: true });
    const shirt = pbr(T.zombieCloth, { color: 0x3a3c40, roughness: 0.92, metalness: 0, envMapIntensity: 0.3 });
    const pants = pbr(T.zombieCloth, { color: 0x2c3038, roughness: 0.92, metalness: 0, envMapIntensity: 0.3 });
    const gore = pbr(T.zombieSkin, { color: 0x3a0c0a, roughness: 0.7, envMapIntensity: 0.4 }); // dried blood
    const teethMat = new THREE.MeshStandardMaterial({ color: 0x8a8068, roughness: 0.5, metalness: 0, envMapIntensity: 0.4 });
    const mats = [skin, face, shirt, pants, gore, teethMat];
    let armor = null;
    let sacMat = null;
    if (type === 'brute') {
      armor = pbr(T.polymer || T.gunmetal, { color: 0x2b3038, roughness: 0.8 });
      mats.push(armor);
    }
    if (type === 'spitter') {
      sacMat = new THREE.MeshStandardMaterial({
        map: (T.zombieSkin && T.zombieSkin.map) || null,
        normalMap: (T.zombieSkin && T.zombieSkin.normalMap) || null,
        color: 0x8a9658, emissive: 0x4f7a1e, emissiveIntensity: SAC_GLOW, roughness: 0.3, metalness: 0,
      });
      mats.push(sacMat);
    }

    const hit = [];
    const add = (geo, mat, parent, sx, sy, sz, px, py, pz, zone, shadow) => {
      const m = new THREE.Mesh(geo, mat);
      m.scale.set(sx, sy, sz);
      m.position.set(px, py, pz);
      m.castShadow = !!shadow;
      m.receiveShadow = false;
      if (zone) {
        m.userData = { zombieId: -1, hitZone: zone };
        hit.push(m);
      } else {
        m.raycast = () => {};
      }
      parent.add(m);
      return m;
    };
    const pivot = (parent, x, y, z) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      parent.add(g);
      return g;
    };

    const root = new THREE.Group();

    // ---- soft contact shadow: sits on root (not tilt) so it stays glued to the asphalt ----
    let shadow = null;
    let shadowMat = null;
    const shadowBase = B.chestW * 2.2 + 0.75;
    if (this.shadowTex) {
      shadowMat = new THREE.MeshBasicMaterial({
        map: this.shadowTex, color: 0x000000, transparent: true, opacity: SHADOW_OPACITY,
        depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      shadow = new THREE.Mesh(G.shadowDisc, shadowMat);
      shadow.position.y = SHADOW_Y;
      shadow.scale.set(shadowBase, 1, shadowBase);
      shadow.renderOrder = 1;
      shadow.raycast = () => {};
      root.add(shadow);
    }

    const tilt = pivot(root, 0, 0, 0);
    const pelvis = pivot(tilt, 0, HIP_Y, 0);
    const torsoMat = type === 'spitter' ? skin : shirt;

    // ---- pelvis / narrow waist / sculpted ribcage ----
    add(G.pelvis, pants, pelvis, B.hipW, 0.24, B.chestD * 1.02, 0, 0.02, 0, 'torso', true);
    const spine = pivot(pelvis, 0, 0.08, 0);
    add(G.belly, torsoMat, spine, B.bellyW, 0.3, B.chestD * 0.92, 0, 0.13, 0, 'torso', true);
    const chest = pivot(spine, 0, 0.27, 0);
    add(G.chest, torsoMat, chest, B.chestW, 0.42, B.chestD, 0, 0.14, 0, 'torso', true);

    // ---- neck / skull ----
    const neck = pivot(chest, 0, 0.31, 0.015);
    add(G.neck, skin, neck, 0.11 * h, 0.15, 0.11 * h, 0, 0.035, 0, 'torso', false);
    const head = pivot(neck, 0, 0.1, 0.01);
    add(G.skull, face, head, 0.2 * h, 0.24 * h, 0.225 * h, 0, 0.1 * h, 0, 'head', true);
    add(G.nose, skin, head, 0.042 * h, 0.08 * h, 0.05 * h, 0, 0.074 * h, 0.106 * h, null, false);
    add(G.ellip, gore, head, 0.1 * h, 0.055 * h, 0.08 * h, 0, 0.012 * h, 0.07 * h, null, false); // dark maw
    add(G.teeth, teethMat, head, 0.085 * h, 0.13 * h, 0.09 * h, 0, 0.012 * h, 0.036 * h, null, false);
    const jaw = pivot(head, 0, 0.02 * h, 0.02 * h);
    add(G.jaw, face, jaw, 0.135 * h, 0.075 * h, 0.17 * h, 0, -0.03 * h, 0.05 * h, 'head', false);
    add(G.teeth, teethMat, jaw, 0.075 * h, 0.11 * h, 0.085 * h, 0, -0.014 * h, 0.03 * h, null, false);

    // dark glossy wet eyeballs, sunk deep inside the sockets (no glow)
    const eyes = [];
    const eyeMat = this.eyeMats[type];
    if (type !== 'brute') {
      const er = 0.03 * h;
      eyes.push(add(G.joint, eyeMat, head, er, er, er, 0.04 * h, 0.11 * h, 0.066 * h, null, false));
      eyes.push(add(G.joint, eyeMat, head, er, er, er, -0.04 * h, 0.11 * h, 0.066 * h, null, false));
    }

    // ---- arms (side +1 = zombie's left, at +X) ----
    const sh = [null, null];
    const el = [null, null];
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const a = B.arm;
      const s = pivot(chest, side * B.shoulderX * 0.88, 0.24, 0);
      // shambler: one sleeve torn away to bare rotting skin
      const upperMat = type === 'spitter' || type === 'runner' || (type === 'shambler' && i === 0) ? skin : shirt;
      // overlapping shoulder socket cap prevents joint gap when arms reach forward
      add(G.joint, upperMat, s, a * 1.42, a * 1.25, a * 1.38, -side * a * 0.16, 0.005, 0, 'limb', false);
      // deltoid cap + bicep + elbow knob are all in the upper-arm profile
      add(G.upperArm, upperMat, s, a * 1.3, B.upArm, a * 1.3, 0, 0, 0, 'limb', true);
      const e = pivot(s, 0, -B.upArm, 0);
      add(G.foreArm, skin, e, a * 1.08, B.foreArm, a * 1.08, 0, 0, 0, 'limb', true);
      const handW = a * 1.05 + 0.03;
      add(i === 0 ? G.handL : G.handR, skin, e, handW, 0.17, handW, 0, -B.foreArm - 0.055, 0, 'limb', true);
      sh[i] = s;
      el[i] = e;
    }

    // ---- legs ----
    const hp = [null, null];
    const kn = [null, null];
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const l = B.leg;
      const hpv = pivot(pelvis, side * B.hipX, -0.02, 0);
      add(G.thigh, pants, hpv, l * 1.25, 0.45, l * 1.25, 0, 0, 0, 'limb', true);
      const k = pivot(hpv, 0, -0.45, 0);
      const shinMat = (type === 'shambler' && i === 1) || type === 'spitter' ? skin : pants;
      add(G.shin, shinMat, k, l * 1.08, 0.42, l * 1.08, 0, 0, 0, 'limb', true);
      add(G.foot, pants, k, l * 1.05, 0.11, 0.27, 0, -0.425, 0.07, 'limb', false);
      hp[i] = hpv;
      kn[i] = k;
    }

    // ---- archetype dressing ----
    const sacs = [];
    if (type === 'shambler') {
      // bloodstained bib + hanging shirt tatters
      add(G.ellip, gore, chest, 0.22, 0.24, 0.07, 0.03, 0.1, B.chestD * 0.455, null, false);
      const t1 = add(G.box, shirt, spine, 0.13, 0.2, 0.015, 0.1, -0.06, B.chestD * 0.43, null, false);
      t1.rotation.z = 0.18;
      const t2 = add(G.box, shirt, spine, 0.1, 0.15, 0.015, -0.12, -0.04, -B.chestD * 0.43, null, false);
      t2.rotation.z = -0.25;
    } else if (type === 'runner') {
      // shredded tank-top strap + gore-slick forearms
      const strap = add(G.box, shirt, chest, 0.07, 0.36, B.chestD * 1.04, 0.09, 0.16, 0, null, false);
      strap.rotation.z = 0.32;
      add(G.ellip, gore, el[0], B.arm * 1.12, 0.16, B.arm * 1.12, 0, -B.foreArm * 0.75, 0, null, false);
      add(G.ellip, gore, el[1], B.arm * 1.12, 0.16, B.arm * 1.12, 0, -B.foreArm * 0.75, 0, null, false);
    } else if (type === 'brute') {
      // riot helmet with cracked visor + very dim amber slits (sub-bloom, no glow)
      add(G.ellip, armor, head, 0.29 * h, 0.285 * h, 0.3 * h, 0, 0.125 * h, -0.012 * h, 'head', true);
      add(G.box, armor, head, 0.21 * h, 0.085 * h, 0.03 * h, 0, 0.1 * h, 0.132 * h, 'head', false);
      const s1 = add(G.box, eyeMat, head, 0.062 * h, 0.014 * h, 0.012 * h, 0.052 * h, 0.106 * h, 0.15 * h, null, false);
      s1.rotation.z = -0.2;
      const s2 = add(G.box, eyeMat, head, 0.062 * h, 0.014 * h, 0.012 * h, -0.052 * h, 0.106 * h, 0.15 * h, null, false);
      s2.rotation.z = 0.2;
      const crack = add(G.box, eyeMat, head, 0.005 * h, 0.1 * h, 0.01 * h, 0.012 * h, 0.1 * h, 0.149 * h, null, false);
      crack.rotation.z = 0.55;
      eyes.push(s1, s2, crack);
      // kevlar: chest/back plates, pauldrons, belt rig, shin guards, gauntlets
      add(G.box, armor, chest, 0.54, 0.38, 0.1, 0, 0.13, 0.2, 'torso', true);
      add(G.box, armor, chest, 0.5, 0.36, 0.09, 0, 0.13, -0.2, 'torso', false);
      add(G.box, armor, pelvis, 0.52, 0.1, 0.42, 0, 0.11, 0, 'torso', false);
      add(G.box, armor, pelvis, 0.13, 0.14, 0.08, 0.17, 0.08, 0.23, null, false);
      add(G.box, armor, pelvis, 0.13, 0.14, 0.08, -0.15, 0.08, 0.23, null, false);
      for (let i = 0; i < 2; i++) {
        add(G.ellip, armor, sh[i], 0.32, 0.18, 0.34, 0, 0.05, 0, 'limb', true);
        add(G.box, armor, el[i], B.arm * 1.15, 0.18, B.arm * 1.15, 0, -0.13, 0, 'limb', false);
        add(G.box, armor, kn[i], B.leg * 1.12, 0.3, B.leg * 0.55, 0, -0.2, 0.065, 'limb', false);
      }
    } else if (type === 'spitter') {
      // exposed ribcage ridges
      for (let i = 0; i < 3; i++) {
        add(G.ellip, skin, chest, B.chestW * (1.05 - i * 0.03), 0.036, B.chestD * 1.07, 0, 0.05 + i * 0.085, 0, null, false);
      }
      // pulsing bile sacs: back hump cluster, throat, belly
      const defs = [
        [chest, 0, 0.2, -0.13, 0.21],
        [chest, 0.1, 0.07, -0.12, 0.15],
        [chest, -0.09, 0.3, -0.1, 0.13],
        [neck, 0, 0.0, 0.07, 0.11],
        [spine, 0.02, 0.12, 0.085, 0.13],
      ];
      for (const [parent, x, y, z, r] of defs) {
        const m = add(G.ellip, sacMat, parent, r, r, r, x, y, z, 'torso', false);
        sacs.push({ mesh: m, base: r, phase: Math.random() * 6.28 });
      }
    }

    root.visible = false;

    const joints = {
      pelvis, spine, chest, neck, head, jaw,
      shL: sh[0], shR: sh[1], elL: el[0], elR: el[1],
      hipL: hp[0], hipR: hp[1], knL: kn[0], knR: kn[1],
    };
    return {
      type, root, tilt, joints,
      jointList: Object.values(joints),
      hit, mats, eyes, sacs, sacMat,
      skin, face, shirt, pants,
      shadow, shadowMat, shadowBase,
      body: B,
      transparent: false,
    };
  }

  /**
   * Skinned body for an archetype. Prefers the archetype's own Blender GLB
   * (zombie_walker / runner / brute / spitter via assets.cloneZombie), then the shared Soldier.
   */
  _buildSoldierRig(type) {
    const A = this.assets;
    let clone = null;
    if (typeof A.cloneZombie === 'function') {
      try { clone = A.cloneZombie(VARIANT[type]); } catch (err) { clone = null; }
      if (clone && clone.root && clone.variantKey && clone.variantKey !== 'soldier') {
        try {
          const rig = this._rigFromClone(type, clone);
          if (rig) return rig;
        } catch (err) {
          console.warn(`[zombies] ${VARIANT[type]} variant rig failed, falling back to Soldier`, err);
        }
        clone = null;
      }
    }
    if (!(clone && clone.root) && typeof A.cloneSoldier === 'function') clone = A.cloneSoldier();
    return clone && clone.root ? this._rigFromClone(type, clone) : null;
  }

  /** Skinned GLB body: weathered materials, AnimationMixer, bone-attached hitboxes. */
  _rigFromClone(type, clone) {
    const model = clone.root;
    const variantKey = clone.variantKey || 'soldier';
    // one of the four authored zombie GLBs: keep its painted textures + emissive pustules / visor
    const custom = variantKey !== 'soldier';
    const G = this.geo;
    const T = this.textures;
    const B = BODIES[type];
    // GLTFLoader sanitises node names ('mixamorig:Hips' -> 'mixamorigHips'): accept both
    const bone = (n) => model.getObjectByName(n) || model.getObjectByName(n.replace(':', '')) || null;
    const hips = bone('mixamorig:Hips');
    const head = bone('mixamorig:Head');
    if (!hips || !head) return null;
    const spine1 = bone('mixamorig:Spine1');
    const spine2 = bone('mixamorig:Spine2') || spine1 || hips;
    const lArm = bone('mixamorig:LeftArm');
    const rArm = bone('mixamorig:RightArm');
    const lFore = bone('mixamorig:LeftForeArm');
    const rFore = bone('mixamorig:RightForeArm');

    const root = new THREE.Group();
    let shadow = null;
    let shadowMat = null;
    const shadowBase = B.chestW * 2.2 + 0.75;
    if (this.shadowTex) {
      shadowMat = new THREE.MeshBasicMaterial({
        map: this.shadowTex, color: 0x000000, transparent: true, opacity: SHADOW_OPACITY,
        depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      shadow = new THREE.Mesh(G.shadowDisc, shadowMat);
      shadow.position.y = SHADOW_Y;
      shadow.scale.set(shadowBase, 1, shadowBase);
      shadow.renderOrder = 1;
      shadow.raycast = () => {};
      root.add(shadow);
    }
    const tilt = new THREE.Group();
    root.add(tilt);

    // Soldier.glb faces -Z; rigs must face +Z (root.rotation.y = atan2(dx, dz) turns them to the player)
    model.position.set(0, 0, 0);
    model.rotation.set(0, Math.PI, 0);
    tilt.add(model);

    // ---- measure the skinned bind pose once, then scale to the archetype's real-world height ----
    let dims = this._soldierDims.get(variantKey);
    if (!dims) {
      model.updateMatrixWorld(true);
      let h = 0, minY = 0;
      try {
        _box.setFromObject(model, true);
        h = _box.max.y - _box.min.y;
        minY = _box.min.y;
      } catch (err) { h = 0; }
      if (!(h > 0.05 && h < 1000)) {
        h = head.getWorldPosition(_v).y * 1.12; // skull-base joint -> crown estimate
        minY = 0;
      }
      if (!(h > 0.05)) return null;
      dims = { h, minY };
      this._soldierDims.set(variantKey, dims);
    }
    const unitH = SOLDIER_HEIGHT[type] / ARCHETYPES[type].scale; // root is later scaled by cfg.scale
    const k = unitH / dims.h;
    model.scale.multiplyScalar(k);
    model.position.y = -dims.minY * k;
    const hk = unitH / 1.78; // body-proportion factor for hitboxes / gore

    // ---- reskin: weathered, infected quarantine trooper (never a clean sci-fi soldier) ----
    const mats = [];
    const cache = new Map();
    let bodyMat = null;
    let visorMat = null;
    const visor = SOLDIER_VISOR[type];
    const look = SOLDIER_LOOK[type];
    const grime = this.grimeTex;
    const cracks = this.visorCrackTex;
    const wet = VARIANT_WET[type];
    const glowMats = [];
    // promote to MeshPhysicalMaterial (keeps every glTF map) so the surface gets a wet clearcoat film
    const promote = (src) => {
      if (!(src.isMeshStandardMaterial && !src.isMeshPhysicalMaterial)) return src.clone();
      const p = new THREE.MeshPhysicalMaterial();
      THREE.MeshStandardMaterial.prototype.copy.call(p, src);
      p.defines = { STANDARD: '', PHYSICAL: '' };
      return p;
    };
    const reskin = (src) => {
      if (!src) return src;
      let m = cache.get(src);
      if (m) return m;
      if (custom) {
        // Authored variant: map / normalMap / emissive / emissiveMap / colour / roughness / metalness
        // are left exactly as painted. Only a rain film + reflection calibration is layered on
        // (scalars only — the bolted-on gear and pustule meshes carry no UVs for extra maps).
        m = promote(src);
        if (m.isMeshPhysicalMaterial && !(m.clearcoat > wet.coat)) {
          m.clearcoat = wet.coat;
          m.clearcoatRoughness = wet.coatRough;
        }
        if ('envMapIntensity' in m) m.envMapIntensity = wet.env;
        const e = m.emissive;
        if (e && m.emissiveIntensity > 0 && (m.emissiveMap || e.r + e.g + e.b > 0.01)) {
          glowMats.push({ mat: m, base: m.emissiveIntensity }); // pustules / amber visor / toxic visor
        } else if (src.name === 'VanguardBodyMat' || (!bodyMat && m.map)) {
          bodyMat = m;
        }
        m.transparent = false;
        m.opacity = 1;
        m.depthWrite = true;
        cache.set(src, m);
        mats.push(m);
        return m;
      }
      const isVisor = src.name === 'Vanguard_VisorMat';
      m = isVisor ? src.clone() : promote(src);
      if (isVisor) {
        // near-black smoked glass: mirror-wet between rough, raised fracture lines
        if (m.color) m.color.setHex(0x06080a);
        if ('roughness' in m) {
          m.metalness = 0.55;
          m.envMapIntensity = 1.3;
          if (cracks) {
            m.roughness = 0.5; // x crack map: ~0.16 on glass, ~0.5 along fractures
            m.roughnessMap = cracks;
            m.metalnessMap = null;
            if (!m.normalMap) { m.bumpMap = cracks; m.bumpScale = 0.7; }
          } else {
            m.roughness = 0.16;
          }
        }
        if (m.emissive) {
          m.emissiveMap = null;
          m.emissive.setHex(visor[0]);
          m.emissiveIntensity = visor[1];
        }
        visorMat = m;
      } else {
        if (m.color) m.color.setHex(SOLDIER_TINT[type]);
        if ('roughness' in m) {
          m.roughness = look.rough;
          m.metalness = look.metal;
          m.envMapIntensity = SOLDIER_ENV;
          if (grime) m.roughnessMap = grime; // wet streaks dip glossier, dried crust stays at base roughness
        }
        if (m.isMeshPhysicalMaterial) {
          m.clearcoat = look.coat;
          m.clearcoatRoughness = look.coatRough;
          if (grime) m.clearcoatRoughnessMap = grime;
        }
        if (m.emissive) m.emissive.setHex(0x000000);
        if ('normalMap' in m) {
          const grit = (T.zombieCloth && T.zombieCloth.normalMap) || (T.rustMetal && T.rustMetal.normalMap) || null;
          if (m.normalMap) m.normalScale.set(1.3, 1.3);
          else if (grit) { m.normalMap = grit; m.normalScale.set(0.45, 0.45); }
          else if (grime) { m.bumpMap = grime; m.bumpScale = 0.6; }
        }
        if (src.name === 'VanguardBodyMat' || !bodyMat) bodyMat = m;
      }
      m.transparent = false;
      m.opacity = 1;
      m.depthWrite = true;
      cache.set(src, m);
      mats.push(m);
      return m;
    };
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.material = Array.isArray(o.material) ? o.material.map(reskin) : reskin(o.material);
      o.castShadow = true;
      o.receiveShadow = false;
      o.frustumCulled = false; // bind-pose bounds are useless once animated / collapsed
      o.raycast = () => {};    // bullets test the cheap bone hitboxes, never the SkinnedMesh
    });

    // ---- bone-attached hitboxes (sizes in metres, compensated for the armature's bone scale) ----
    root.updateMatrixWorld(true);
    const hit = [];
    const addHit = (b, geo, zone, oy) => {
      const s = hk / (Math.abs(b.getWorldScale(_v).x) || 1);
      const m = new THREE.Mesh(geo, this.hitMat);
      m.scale.setScalar(s);
      m.position.set(0, oy * s, 0);
      m.userData = { zombieId: -1, hitZone: zone };
      b.add(m);
      hit.push(m);
    };
    addHit(head, this.hitGeo.head, 'head', 0.08);
    addHit(spine2, this.hitGeo.torso, 'torso', 0);
    addHit(hips, this.hitGeo.limb, 'limb', -0.42);

    // ---- gory neck stump revealed on decapitation ----
    let stump = null;
    if (head.parent && head.parent.isObject3D) {
      const gore = pbr(T.zombieSkin, { color: 0x3a0c0a, roughness: 0.55, envMapIntensity: 0.4 });
      mats.push(gore);
      const s = hk / (Math.abs(head.parent.getWorldScale(_v).x) || 1);
      stump = new THREE.Mesh(G.ellip, gore);
      stump.scale.set(0.15 * s, 0.09 * s, 0.15 * s);
      stump.position.copy(head.position);
      stump.visible = false;
      stump.raycast = () => {};
      head.parent.add(stump);
    }

    // ---- animation ----
    const mixer = new THREE.AnimationMixer(model);
    const clips = (clone.animations && clone.animations.length
      ? clone.animations : this.assets.soldier && this.assets.soldier.animations) || [];
    const act = (n) => {
      // exact name first; Blender re-exports may decorate it ('Armature|Walk', 'walk.001')
      const re = new RegExp(`(^|[^a-z])${n}([^a-z]|$)`, 'i');
      const c = THREE.AnimationClip.findByName(clips, n) || clips.find((x) => re.test(x.name || '')) || null;
      return c ? mixer.clipAction(c) : null;
    };
    const idle = act('Idle'), walk = act('Walk'), run = act('Run');
    const axisOf = (child) => (child && child.position.lengthSq() > 1e-10
      ? child.position.clone().normalize() : new THREE.Vector3(0, 1, 0));
    const poseBones = [spine1, head, lArm, rArm].filter(Boolean);

    root.visible = false;
    return {
      type, root, tilt,
      soldier: true,
      custom, variantKey,
      joints: {}, jointList: [],
      hit, mats, eyes: [], sacs: [], sacMat: null,
      bodyMat, visorMat, visorGlow: visor[1],
      glowMats,
      bodyTint: custom
        ? (bodyMat && bodyMat.color ? bodyMat.color.clone() : null)
        : new THREE.Color(SOLDIER_TINT[type]),
      shadow, shadowMat, shadowBase,
      body: B, unitH, lieY: 0.13 * hk,
      transparent: false,
      sk: {
        mixer, idle, walk, run,
        actions: [idle, walk, run].filter(Boolean),
        spine: spine1, head, lArm, rArm,
        lAxis: axisOf(lFore), rAxis: axisOf(rFore),
        binds: poseBones.map((b) => ({ bone: b, q: b.quaternion.clone() })),
        headScale: head.scale.clone(),
        stump,
        runW: 0, headTilt: 0.3, headTwist: 0, lean: 0, armSkew: 0.2,
      },
    };
  }

  _resetSoldierRig(rig) {
    const S = rig.sk;
    const type = rig.type;
    rig.tilt.rotation.set(0, 0, 0);
    rig.tilt.position.set(0, 0, 0);
    S.head.scale.copy(S.headScale);
    if (S.stump) S.stump.visible = false;
    for (let i = 0; i < rig.mats.length; i++) {
      const m = rig.mats[i];
      m.opacity = 1;
      if (rig.transparent) {
        m.transparent = false;
        m.needsUpdate = true;
      }
    }
    rig.transparent = false;
    if (rig.shadow) {
      rig.shadowMat.opacity = SHADOW_OPACITY;
      rig.shadow.position.z = 0;
      rig.shadow.scale.set(rig.shadowBase, 1, rig.shadowBase);
    }
    // per-spawn grime variation + archetype visor glow
    //   (authored variants only get a slight exposure wobble around their painted albedo tint)
    if (rig.bodyMat && rig.bodyMat.color && rig.bodyTint) {
      rig.bodyMat.color.copy(rig.bodyTint).multiplyScalar(rig.custom ? rnd(0.88, 1.0) : rnd(0.8, 1.0));
    }
    if (rig.visorMat && rig.visorMat.emissive) rig.visorMat.emissiveIntensity = rig.visorGlow;
    for (let i = 0; i < rig.glowMats.length; i++) rig.glowMats[i].mat.emissiveIntensity = rig.glowMats[i].base;

    S.runW = type === 'runner' ? 1 : 0;
    // broken-neck asymmetry: head lolls hard to one side, torso sags the other way,
    // and the arm on the head-tilt side claws higher than its twin
    const side = Math.random() < 0.5 ? -1 : 1;
    S.headTilt = rnd(0.24, 0.46) * side;
    S.headTwist = rnd(0.1, 0.32) * (Math.random() < 0.5 ? -1 : 1);
    S.lean = -side * rnd(0.05, 0.12);
    S.armSkew = side * rnd(0.14, 0.28);
    // randomised clip phase so hordes never march in sync
    for (let i = 0; i < S.actions.length; i++) {
      const a = S.actions[i];
      a.reset();
      a.setEffectiveWeight(a === S.idle ? 1 : 0);
      a.time = Math.random() * a.getClip().duration;
      a.play();
    }
  }

  _acquireRig(type) {
    const rig = this.pool[type].pop() || this._buildRig(type);
    if (rig.soldier) {
      this._resetSoldierRig(rig);
      rig.root.visible = true;
      this.scene.add(rig.root);
      return rig;
    }
    const J = rig.joints;
    for (let i = 0; i < rig.jointList.length; i++) rig.jointList[i].rotation.set(0, 0, 0);
    rig.tilt.rotation.set(0, 0, 0);
    rig.tilt.position.set(0, 0, 0);
    J.pelvis.position.y = HIP_Y;
    J.head.visible = true;
    for (let i = 0; i < rig.eyes.length; i++) rig.eyes[i].visible = true;
    for (let i = 0; i < rig.mats.length; i++) {
      const m = rig.mats[i];
      m.opacity = 1;
      if (rig.transparent) {
        m.transparent = false;
        m.needsUpdate = true;
      }
    }
    rig.transparent = false;
    if (rig.sacMat) rig.sacMat.emissiveIntensity = SAC_GLOW;
    if (rig.shadow) {
      rig.shadowMat.opacity = SHADOW_OPACITY;
      rig.shadow.position.z = 0;
      rig.shadow.scale.set(rig.shadowBase, 1, rig.shadowBase);
    }

    // per-spawn wardrobe variety
    if (type === 'brute') {
      rig.shirt.color.copy(HAZMAT_TINT);
      rig.pants.color.copy(HAZMAT_TINT).multiplyScalar(0.8);
    } else {
      rig.shirt.color.copy(SHIRT_TINTS[(Math.random() * SHIRT_TINTS.length) | 0]);
      rig.pants.color.copy(PANTS_TINTS[(Math.random() * PANTS_TINTS.length) | 0]);
    }
    const tone = rnd(0.93, 1.0);
    rig.skin.color.setHex(SKIN_TINT[type]).multiplyScalar(tone);
    rig.face.color.copy(rig.skin.color);

    rig.root.visible = true;
    this.scene.add(rig.root);
    return rig;
  }

  /** Alpha Juggernaut: crimson-amber visor / glow materials with boosted emissive (undone on release). */
  _applyBossLook(rig) {
    const saved = [];
    const tint = (mat, intensity) => {
      if (!mat || !mat.emissive) return;
      saved.push({ mat, color: mat.emissive.clone(), intensity: mat.emissiveIntensity });
      mat.emissive.setHex(BOSS_GLOW);
      mat.emissiveIntensity = intensity;
    };
    if (rig.glowMats) {
      for (let i = 0; i < rig.glowMats.length; i++) tint(rig.glowMats[i].mat, Math.max(1.6, rig.glowMats[i].base * 2.6));
    }
    if (rig.visorMat) tint(rig.visorMat, 1.8);
    // no authored glow at all: a faint furnace heat on the armour so the Boss still reads at a glance
    if (!saved.length && rig.soldier && rig.bodyMat) tint(rig.bodyMat, 0.14);
    rig.bossSaved = saved;
    // procedural fallback rig: swap the shared amber slit material for the boss one
    if (!rig.soldier && rig.eyes) {
      for (let i = 0; i < rig.eyes.length; i++) rig.eyes[i].material = this.bossEyeMat;
    }
  }

  _clearBossLook(rig) {
    const saved = rig.bossSaved;
    if (!saved) return;
    for (let i = 0; i < saved.length; i++) {
      saved[i].mat.emissive.copy(saved[i].color);
      saved[i].mat.emissiveIntensity = saved[i].intensity;
    }
    rig.bossSaved = null;
    if (!rig.soldier && rig.eyes && this.eyeMats[rig.type]) {
      for (let i = 0; i < rig.eyes.length; i++) rig.eyes[i].material = this.eyeMats[rig.type];
    }
  }

  _releaseRig(rig) {
    if (rig.bossSaved) this._clearBossLook(rig);
    rig.root.visible = false;
    this.scene.remove(rig.root);
    this.pool[rig.type].push(rig);
  }

  // -------------------------------------------------------------------------------------------
  // Spawning
  // -------------------------------------------------------------------------------------------

  _spawn(type, x, z, showcase) {
    // 'alpha' = Boss: brute rig / clips / behaviour (z.type stays 'brute'), flagged with isBoss
    const isAlpha = type === 'alpha';
    if (isAlpha) type = 'brute';
    const cfg = isAlpha ? ALPHA_CFG : ARCHETYPES[type];
    const rig = this._acquireRig(type);
    const id = this._nextId++;
    const w = Math.max(0, this.wave - 1);
    const scaleMul = isAlpha ? 1 : rnd(0.95, 1.06);
    const scale = isAlpha ? ARCHETYPES.brute.scale * 1.32 : cfg.scale * scaleMul;

    rig.root.position.set(x, 0, z);
    rig.root.scale.setScalar(scale);
    const yaw = Math.random() * Math.PI * 2;
    rig.root.rotation.set(0, yaw, 0);
    for (let i = 0; i < rig.hit.length; i++) rig.hit[i].userData.zombieId = id;

    const z0 = {
      id, type, cfg, rig,
      voiceId: id,            // stable throat identity for soundEngine.playZombieSound(.., variant)
      aggro: false,           // first-sight vocal fired?
      aggroT: rnd(0.15, 0.9), // reaction delay once the player is inside AGGRO_RANGE
      stepT: rnd(0, 0.3),
      position: rig.root.position,
      showcase: !!showcase,
      alive: true,
      state: ST_CHASE,
      hp: cfg.hp * (1 + 0.07 * w),
      maxHp: cfg.hp * (1 + 0.07 * w),
      speed: cfg.speed * Math.min(1.35, 1 + 0.02 * w) * rnd(0.9, 1.1),
      damage: cfg.damage * (1 + 0.04 * w),
      scale,
      radius: cfg.radius * scaleMul,
      yaw,
      phase: Math.random() * 6.28,
      moveBlend: 0,
      seed: Math.random() * 100,
      flankA: Math.random() * Math.PI * 2,
      flankR: rnd(1.5, cfg.flank),
      strafeSide: Math.random() < 0.5 ? 1 : -1,
      sepX: 0, sepZ: 0,
      kx: 0, kz: 0,
      stagX: 0, stagZ: 0, staggerT: 0, slowT: 0,
      stuckT: 0, avoidT: 0, avoidSide: 1,
      actT: 0, fired: false,
      attackCd: rnd(0, 0.4),
      spitCd: rnd(0.8, 2.4),
      groanT: rnd(1, 7),
      fallDir: -1, deathRoll: 0, corpseT: 0, decalDone: false,
      wx: x, wz: z, wanderT: 0,
      playerAggroT: 0,
      burnT: 0, burnDps: 0, burnFxT: 0,
      isBoss: false, bossName: '',
    };
    if (isAlpha) {
      z0.isBoss = true;
      z0.bossName = BOSS_NAME;
      z0.hp = 2200 + Math.max(0, this.wave - 5) * 350;
      z0.maxHp = z0.hp;
      z0.damage = 42;
      z0.speed = ARCHETYPES.brute.speed * 1.08;
      z0.radius = ARCHETYPES.brute.radius * 1.28;
      this._applyBossLook(rig);
    }
    this.zombies.push(z0);
    this.byId.set(id, z0);
    this._targetsDirty = true;

    if (type === 'brute' && !showcase) this._zsound('brute', 12, id);
    if (isAlpha && !showcase) this._zsound('brute_roar', 6, id);
    return z0;
  }

  _pickSpawn(env, px, pz, out) {
    const pts = env && env.spawnPoints;
    if (pts && pts.length) {
      // Expanded 80 m sector: prefer points out of sight (>14 m) but inside a 46 m engagement band,
      // so the horde arrives from the shadows instead of trekking the whole boulevard.
      let near = null, nearSeen = 0, any = null, anySeen = 0, far = null, farD = -1;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const d2 = (p.x - px) * (p.x - px) + (p.z - pz) * (p.z - pz);
        if (d2 > farD) { farD = d2; far = p; }
        if (d2 > 196) {
          anySeen++;
          if (Math.random() * anySeen < 1) any = p;
          if (d2 < 2116) {
            nearSeen++;
            if (Math.random() * nearSeen < 1) near = p;
          }
        }
      }
      // one spawn in five still comes from anywhere on the perimeter for long-range variety
      const p = (near && (!any || Math.random() < 0.8) ? near : any) || far;
      out.set(p.x + rnd(-1.2, 1.2), 0, p.z + rnd(-1.2, 1.2));
    } else {
      const a = Math.random() * Math.PI * 2;
      out.set(px + Math.cos(a) * 26, 0, pz + Math.sin(a) * 26);
      if (!(env && env.resolveCollision)) { // no environment to keep it in bounds
        out.x = clamp(out.x, -ARENA_LIMIT, ARENA_LIMIT);
        out.z = clamp(out.z, -ARENA_LIMIT, ARENA_LIMIT);
      }
    }
    return out;
  }

  /** Slow-wandering, non-hostile zombies for the live title-screen background. */
  spawnAmbientShowcase(count = 8) {
    const bag = ['shambler', 'shambler', 'runner', 'shambler', 'spitter', 'shambler', 'brute', 'shambler', 'runner'];
    for (let i = 0; i < count; i++) {
      const type = bag[i % bag.length];
      const a = (i / Math.max(1, count)) * Math.PI * 2 + rnd(-0.4, 0.4);
      const r = rnd(6, 20);
      const z = this._spawn(type, Math.cos(a) * r, Math.sin(a) * r, true);
      z.wanderT = 0;
    }
  }

  // -------------------------------------------------------------------------------------------
  // Wave Director
  // -------------------------------------------------------------------------------------------

  /** Build / prep countdown before `nextWave`. The director starts the wave when it expires. */
  startPrepPhase(duration = 15, nextWave = 1) {
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      if (this.zombies[i].showcase) this._removeAt(i);
    }
    this.wave = Math.max(0, (nextWave | 0) - 1);
    this.betweenWaves = true;
    this.nextWaveTimer = Math.max(1, Number(duration) || 15);
    this.isPrepPhase = true;
    this.spawnQueue.length = 0;
  }

  /** Skip the prep phase / between-wave breather. @returns {boolean} true if a wave was started */
  skipPrepPhase() {
    if (!this.betweenWaves) return false;
    this.startWave(this.wave + 1);
    return true;
  }

  startWave(waveNum) {
    const n = Math.max(1, waveNum | 0);

    // clear any title-screen showcase zombies
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      if (this.zombies[i].showcase) this._removeAt(i);
    }

    this.wave = n;
    this.isPrepPhase = false;
    this.betweenWaves = false;
    this.nextWaveTimer = 0;

    const total = Math.min(8 + Math.floor(n * 3.5 + n * n * 0.15), 90);
    // Every model + voice set is on show from the start: wave 1 = walkers + 2 runners + 1 spitter,
    // the first brute lumbers in on wave 2.
    const brutes = n >= 4 ? Math.min(1 + Math.floor((n - 4) / 3), 5) : n >= 2 ? 1 : 0;
    const runners = n >= 2 ? Math.max(2, Math.round(total * Math.min(0.12 + 0.035 * (n - 2), 0.4))) : 2;
    const spitters = n >= 3 ? Math.round(total * Math.min(0.08 + 0.02 * (n - 3), 0.2)) : 1;
    const shamblers = Math.max(3, total - runners - spitters - brutes);

    const q = this.spawnQueue;
    q.length = 0;
    for (let i = 0; i < shamblers; i++) q.push('shambler');
    for (let i = 0; i < runners; i++) q.push('runner');
    for (let i = 0; i < spitters; i++) q.push('spitter');
    for (let i = q.length - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      const t = q[i]; q[i] = q[j]; q[j] = t;
    }
    // queue is consumed from the end: brutes go in the first 60% so they arrive mid/late wave
    for (let i = 0; i < brutes; i++) q.splice((Math.random() * q.length * 0.6) | 0, 0, 'brute');
    // opening waves: guarantee the first three arrivals are walker -> runner -> spitter
    if (n <= 2) {
      const lead = ['spitter', 'runner', 'shambler']; // popped right-to-left
      for (let i = 0; i < lead.length; i++) {
        const at = q.lastIndexOf(lead[i]);
        if (at >= 0) q.splice(at, 1);
      }
      for (let i = 0; i < lead.length; i++) q.push(lead[i]);
    }
    // Boss wave (5, 10, 15, ...): the Alpha Juggernaut strides in right behind two lead walkers
    if (n % 5 === 0) {
      let lead = 0;
      for (let i = 0; i < 2; i++) {
        const at = q.lastIndexOf('shambler');
        if (at >= 0) { q.splice(at, 1); lead++; }
      }
      q.push('alpha');
      for (let i = 0; i < lead; i++) q.push('shambler');
    }

    this.maxAlive = Math.min(10 + n * 3, 40);
    this.spawnInterval = Math.max(0.3, 1.5 - 0.09 * n);
    this.spawnTimer = 1.2;
  }

  _director(dt, px, pz, env) {
    if (this.wave <= 0 && !this.betweenWaves) return; // idle (a prep phase before wave 1 still counts down)

    if (this.betweenWaves) {
      this.nextWaveTimer -= dt;
      if (this.nextWaveTimer <= 0) this.startWave(this.wave + 1);
      return;
    }

    if (this.spawnQueue.length > 0) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0 && this.aliveCount < this.maxAlive) {
        const type = this.spawnQueue.pop();
        this._pickSpawn(env, px, pz, _v);
        if (env && env.resolveCollision) env.resolveCollision(_v, (type === 'alpha' ? ARCHETYPES.brute : ARCHETYPES[type]).radius);
        this._spawn(type, _v.x, _v.z, false);
        this.aliveCount++;
        // occasional surge: a tight cluster pours out together
        this.spawnTimer = Math.random() < 0.18 ? 0.12 : this.spawnInterval * rnd(0.6, 1.4);
      }
    } else if (this.aliveCount === 0) {
      // wave cleared -> breather + guaranteed resupply
      this.betweenWaves = true;
      this.nextWaveTimer = this.wave % 5 === 0 ? 25 : 20; // tactical build time between rounds
      this._queueDrop('ammo');
      if (this.wave % 2 === 0) this._queueDrop('medkit');
      if (this.wave % 3 === 0) this._queueDrop('grenade');
    }
  }

  // -------------------------------------------------------------------------------------------
  // Combat API
  // -------------------------------------------------------------------------------------------

  /** Cached list of live hit meshes; rebuilt only when the horde changes. */
  getRaycastTargets() {
    if (this._targetsDirty) {
      const t = this._targets;
      t.length = 0;
      for (let i = 0; i < this.zombies.length; i++) {
        const z = this.zombies[i];
        if (!z.alive) continue;
        const hit = z.rig.hit;
        for (let j = 0; j < hit.length; j++) t.push(hit[j]);
      }
      this._targetsDirty = false;
    }
    return this._targets;
  }

  damageZombie(zombieId, damage, hitZone, hitPoint, hitDir, opts = null) {
    const z = this.byId.get(zombieId);
    if (!z || !z.alive) return { killed: false, isHeadshot: false, score: 0, zombie: null, credits: 0 };
    // the player shooting a zombie pulls its aggro off the defenses / Power Core
    if (!opts || opts.source !== 'turret') z.playerAggroT = PLAYER_AGGRO_TIME;

    const isHeadshot = hitZone === 'head';
    let dmg = damage;
    if (isHeadshot) dmg *= HEADSHOT_MULT;
    else if (hitZone === 'limb') dmg *= LIMB_MULT;
    else if (z.type === 'brute') dmg *= 0.7; // kevlar soaks body shots

    const killed = this._applyDamage(z, dmg, hitZone, hitDir, isHeadshot);
    let score;
    if (killed) score = this._scoreFor(z, isHeadshot);
    else score = isHeadshot ? 25 : 10;
    if (!z.showcase) this.score += score;

    if (!killed && this.vfx && Math.random() < 0.22) {
      _v2.set(z.position.x + (hitDir ? hitDir.x : 0) * 0.8, 0, z.position.z + (hitDir ? hitDir.z : 0) * 0.8);
      this.vfx.spawnBloodDecal(_v2);
    }
    const credits = killed && !z.showcase ? this._creditsFor(z, isHeadshot) : 0;
    return { killed, isHeadshot, score, zombie: z, credits };
  }

  _creditsFor(z, isHead) {
    if (z.isBoss) return BOSS_CREDITS;
    return (KILL_CREDITS[VARIANT[z.type]] || 100) + (isHead ? HEADSHOT_CREDITS : 0);
  }

  _scoreFor(z, isHead) {
    if (z.isBoss) return BOSS_SCORE;
    return Math.round(z.cfg.score * (isHead ? 1.5 : 1));
  }

  /** Kill from a non-bullet source (burn DoT, shock barricade): plays the normal death, banks the score. */
  _killByEffect(z) {
    z.hp = 0;
    this._kill(z, false, -1);
    if (!z.showcase) this.score += this._scoreFor(z, false);
  }

  // -------------------------------------------------------------------------------------------
  // Turret / defense integration
  // -------------------------------------------------------------------------------------------

  /**
   * Live hostile zombies for turret targeting. The returned array is reused between calls
   * (entries are fresh); `position` is the zombie's live ground-level Vector3 — do not mutate it.
   */
  getAliveZombies() {
    const out = this._aliveCache;
    out.length = 0;
    for (let i = 0; i < this.zombies.length; i++) {
      const z = this.zombies[i];
      if (!z.alive || z.showcase) continue;
      out.push({
        id: z.id, position: z.position, scale: z.scale, radius: z.radius,
        hp: z.hp, maxHp: z.maxHp, type: z.type, isBoss: !!z.isBoss,
      });
    }
    return out;
  }

  applySlow(zombieId, dur = 2.0) {
    const z = this.byId.get(zombieId);
    if (!z || !z.alive) return false;
    z.slowT = Math.max(z.slowT, dur);
    return true;
  }

  applyBurn(zombieId, dps = 16, dur = 3.0) {
    const z = this.byId.get(zombieId);
    if (!z || !z.alive) return false;
    z.burnT = Math.max(z.burnT, dur);
    z.burnDps = Math.max(z.burnDps, dps);
    return true;
  }

  damageRadius(center, radius, maxDamage) {
    let kills = 0, hits = 0, score = 0, gore = 0;
    if (!center || radius <= 0) return { kills, hits, score };

    for (let i = 0; i < this.zombies.length; i++) {
      const z = this.zombies[i];
      if (!z.alive) continue;
      const dx = z.position.x - center.x;
      const dz = z.position.z - center.z;
      const dy = z.scale * 1.0 - center.y;
      const d = Math.sqrt(dx * dx + dy * dy * 0.25 + dz * dz);
      if (d > radius + z.radius) continue;

      const fall = Math.max(0.12, 1 - d / radius);
      const h = Math.hypot(dx, dz) || 1;
      _outDir.set(dx / h, 0.2, dz / h);
      // blast knockback is much stronger than a bullet's
      z.kx += (_outDir.x * 9 * fall) / z.cfg.mass;
      z.kz += (_outDir.z * 9 * fall) / z.cfg.mass;

      hits++;
      const killed = this._applyDamage(z, maxDamage * fall, 'torso', _outDir, false);
      if (killed) {
        kills++;
        const s = z.cfg.score;
        score += s;
        if (!z.showcase) this.score += s;
        if (this.vfx && gore < 6) {
          gore++;
          _v2.set(z.position.x, z.scale * 1.1, z.position.z);
          this.vfx.spawnBloodSpray(_v2, _outDir, true);
        }
      } else {
        score += 10;
        if (!z.showcase) this.score += 10;
      }
    }
    return { kills, hits, score };
  }

  _applyDamage(z, dmg, hitZone, hitDir, isHead) {
    z.hp -= dmg;
    const cfg = z.cfg;

    // directional stagger: project the impact direction into the zombie's local frame
    const sy = Math.sin(z.yaw), cy = Math.cos(z.yaw);
    let lz = -1, lx = 0, hx = -sy, hz = -cy;
    if (hitDir) {
      const l = Math.hypot(hitDir.x, hitDir.z) || 1;
      hx = hitDir.x / l; hz = hitDir.z / l;
      lz = hx * sy + hz * cy;   // along facing (negative = shot from the front)
      lx = hx * cy - hz * sy;   // along local +X
    }
    const k = cfg.stagger * Math.min(1, dmg / 45) * (isHead ? 1.5 : 1);
    z.stagX = clamp(z.stagX + lz * 0.6 * k, -0.95, 0.95);
    z.stagZ = clamp(z.stagZ - lx * 0.55 * k, -0.8, 0.8);
    z.staggerT = Math.max(z.staggerT, 0.24 * cfg.stagger * (isHead ? 1.6 : 1));
    if (hitZone === 'limb') z.slowT = Math.max(z.slowT, 0.6);
    z.kx += (hx * 2.4 * k) / cfg.mass;
    z.kz += (hz * 2.4 * k) / cfg.mass;

    if (z.hp <= 0) {
      this._kill(z, isHead, lz);
      return true;
    }
    if (this._hurtCd <= 0) {
      this._hurtCd = 0.14;
      this._zsound('hurt', z._dist || 8, z.voiceId);
    }
    return false;
  }

  _kill(z, isHead, lz) {
    z.alive = false;
    z.state = ST_DYING;
    z.actT = 0;
    z.decalDone = false;
    z.fallDir = lz < 0 ? -1 : 1;
    if (z.type === 'runner' && z.moveBlend > 0.5 && Math.random() < 0.6) z.fallDir = 1; // sprint tumble
    z.deathRoll = rnd(-1, 1);
    this.byId.delete(z.id);
    this._targetsDirty = true;

    const rig = z.rig;
    for (let i = 0; i < rig.eyes.length; i++) rig.eyes[i].visible = false;
    // Soldier rigs: the mixer is simply no longer advanced, freezing the last pose for the collapse
    if (rig.soldier && rig.visorMat && rig.visorMat.emissive) rig.visorMat.emissiveIntensity = rig.visorGlow * 0.2;
    if (rig.glowMats) { // pustules / visor gutter out with the host
      for (let i = 0; i < rig.glowMats.length; i++) rig.glowMats[i].mat.emissiveIntensity = rig.glowMats[i].base * 0.25;
    }

    if (isHead && z.type !== 'brute') {
      // decapitation: skull bursts, neck stump fountains
      if (rig.soldier) {
        rig.sk.head.scale.multiplyScalar(0.001); // collapse the skinned head into the neck
        if (rig.sk.stump) rig.sk.stump.visible = true;
      } else {
        rig.joints.head.visible = false;
      }
      if (this.vfx) {
        _v2.set(z.position.x, z.scale * 1.55, z.position.z);
        this.vfx.spawnBloodSpray(_v2, _upVec, true);
      }
    }

    const dist = z._dist || 8;
    if (isHead) this._zsound('headshot_crunch', dist, z.voiceId); // skull crack + splatter
    this._zsound('death_rattle', dist, z.voiceId);

    if (!z.showcase) {
      this.kills++;
      if (isHead) this.headshots++;
      this.aliveCount = Math.max(0, this.aliveCount - 1);
      if (typeof this.onKill === 'function') {
        this.onKill({
          type: VARIANT[z.type],            // 'walker' | 'runner' | 'spitter' | 'brute'
          headshot: !!isHead,
          position: z.position.clone(),
          credits: this._creditsFor(z, isHead),
          archetype: z.type,                // internal id (matches getState().nearestThreats[].type)
          id: z.id,
          score: this._scoreFor(z, isHead),
          wave: this.wave,
          isBoss: !!z.isBoss,
        });
      }
      if (z.isBoss) {
        // guaranteed Boss spoils, dropped either side of the corpse
        this._queueDrop('medkit', z.position.x + 0.9, z.position.z);
        this._queueDrop('ammo', z.position.x - 0.9, z.position.z);
      } else if (z.type === 'brute') {
        this._queueDrop(Math.random() < 0.5 ? 'medkit' : 'grenade', z.position.x, z.position.z);
      } else if (Math.random() < 0.07) {
        const r = Math.random();
        this._queueDrop(r < 0.55 ? 'ammo' : r < 0.82 ? 'medkit' : 'grenade', z.position.x, z.position.z);
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // Frame update
  // -------------------------------------------------------------------------------------------

  update(dt, elapsed, playerPos, env, onPlayerHit, onPickup, defenseSys = null) {
    if (!(dt > 0)) return;
    if (dt > 0.1) dt = 0.1;
    this._dt = dt;
    this._defenseSys = defenseSys || null;
    this._elapsed = elapsed;
    const px = playerPos ? playerPos.x : 0;
    const py = playerPos ? playerPos.y : 1.7;
    const pz = playerPos ? playerPos.z : 0;

    this._groanCd -= dt;
    this._hurtCd -= dt;
    this._aggroCd -= dt;
    this._stepCd -= dt;

    // distant echoing horde moans rolling down the boulevard while a wave is live
    if (this.wave > 0 && !this.betweenWaves && this.aliveCount >= 4) {
      this._hordeT -= dt;
      if (this._hordeT <= 0) {
        this._hordeT = rnd(7, 12);
        this._zsound('horde_ambient', 22);
      }
    }

    this._director(dt, px, pz, env);
    this._separation();

    const list = this.zombies;
    for (let i = list.length - 1; i >= 0; i--) {
      if (this._updateZombie(list[i], dt, elapsed, px, pz, py, env, onPlayerHit, defenseSys)) this._removeAt(i);
    }

    this._updateProjectiles(dt, px, py, pz, env, onPlayerHit, defenseSys);
    this._updateDrops(dt, elapsed, px, pz, env, onPickup);
    this._updateThreats(px, pz);

    // shared glow pulses
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3);
    for (const type in this.dropMats) {
      this.dropMats[type].pillar.opacity = 0.15 + 0.09 * pulse;
      this.dropMats[type].ring.opacity = 0.35 + 0.3 * pulse;
    }
  }

  _removeAt(i) {
    const z = this.zombies[i];
    const last = this.zombies.pop();
    if (last !== z) this.zombies[i] = last;
    if (z.alive) {
      z.alive = false;
      this.byId.delete(z.id);
      this._targetsDirty = true;
    }
    this._releaseRig(z.rig);
  }

  _separation() {
    const list = this.zombies;
    const n = list.length;
    for (let i = 0; i < n; i++) { list[i].sepX = 0; list[i].sepZ = 0; }
    for (let i = 0; i < n; i++) {
      const a = list[i];
      if (!a.alive) continue;
      const ax = a.position.x, az = a.position.z;
      for (let j = i + 1; j < n; j++) {
        const b = list[j];
        if (!b.alive) continue;
        let dx = b.position.x - ax;
        let dz = b.position.z - az;
        const rr = a.radius + b.radius;
        let d2 = dx * dx + dz * dz;
        if (d2 >= rr * rr) continue;
        if (d2 < 1e-6) { dx = Math.random() - 0.5; dz = Math.random() - 0.5; d2 = dx * dx + dz * dz + 1e-6; }
        const d = Math.sqrt(d2);
        const ov = (rr - d) * 0.5;
        const nx = dx / d, nz = dz / d;
        const wa = b.cfg.mass / (a.cfg.mass + b.cfg.mass);
        a.sepX -= nx * ov * wa; a.sepZ -= nz * ov * wa;
        b.sepX += nx * ov * (1 - wa); b.sepZ += nz * ov * (1 - wa);
      }
    }
  }

  /** @returns {boolean} true when the zombie is finished and should be recycled */
  _updateZombie(z, dt, elapsed, px, pz, py, env, onPlayerHit, defenseSys = null) {
    const cfg = z.cfg;
    const rig = z.rig;
    const pos = z.position;

    // ---------------- dead states ----------------
    if (z.state >= ST_DYING) {
      if (z.state === ST_DYING) {
        z.actT += dt / cfg.deathDur;
        // carry residual knockback while collapsing
        pos.x += z.kx * dt; pos.z += z.kz * dt;
        const kd = Math.exp(-5 * dt);
        z.kx *= kd; z.kz *= kd;
        if (!z.decalDone && z.actT > 0.7) {
          z.decalDone = true;
          if (this.vfx) {
            const back = z.fallDir * 0.9 * z.scale;
            _v2.set(pos.x + Math.sin(z.yaw) * back, 0, pos.z + Math.cos(z.yaw) * back);
            this.vfx.spawnBloodDecal(_v2);
          }
        }
        if (z.actT >= 1) {
          z.actT = 1;
          z.state = ST_CORPSE;
          z.corpseT = this.zombies.length > 45 ? 1.5 : rnd(5, 8);
        }
        this._poseDeath(z, z.actT);
      } else if (z.state === ST_CORPSE) {
        z.corpseT -= dt;
        if (rig.sacMat && rig.sacMat.emissiveIntensity > 0.04) rig.sacMat.emissiveIntensity -= dt * 0.15;
        if (z.corpseT <= 0) {
          z.state = ST_FADING;
          z.actT = 0;
          rig.transparent = true;
          for (let i = 0; i < rig.mats.length; i++) {
            rig.mats[i].transparent = true;
            rig.mats[i].needsUpdate = true;
          }
        }
      } else {
        z.actT += dt / 1.4;
        const o = Math.max(0, 1 - z.actT);
        for (let i = 0; i < rig.mats.length; i++) rig.mats[i].opacity = o;
        if (rig.shadowMat) rig.shadowMat.opacity = SHADOW_OPACITY * o;
        rig.tilt.position.y -= dt * 0.06;
        if (z.actT >= 1) return true;
      }
      return false;
    }

    // ---------------- timers ----------------
    if (z.staggerT > 0) z.staggerT -= dt;
    if (z.slowT > 0) z.slowT -= dt;
    if (z.attackCd > 0) z.attackCd -= dt;
    if (z.playerAggroT > 0) z.playerAggroT -= dt;
    const sd = Math.exp(-9 * dt);
    z.stagX *= sd; z.stagZ *= sd;

    // ---------------- burning DoT (incendiary turrets) ----------------
    if (z.burnT > 0) {
      z.burnT -= dt;
      z.hp -= z.burnDps * dt;
      z.burnFxT -= dt;
      if (z.burnFxT <= 0) {
        z.burnFxT = BURN_FX_INTERVAL;
        if (this.vfx) {
          // small orange flame licking up off the chest
          this.vfx.glow?.spawn(
            pos.x + rnd(-0.16, 0.16) * z.scale, 1.15 * z.scale + rnd(-0.14, 0.14), pos.z + rnd(-0.16, 0.16) * z.scale,
            0, rnd(0.5, 1.0), 0,
            0.42, 0.34 * z.scale, 0.08,
            1.6, 0.58, 0.12, 0.8, 1.2, 0.6,
          );
        }
      }
      if (z.burnT <= 0) { z.burnT = 0; z.burnDps = 0; }
      if (z.hp <= 0) {
        this._killByEffect(z); // death animation plays from the next frame
        return false;
      }
    }

    // ---------------- target selection ----------------
    // Player distance always drives vocals / audio; `dist` + dxp/dzp track the ACTIVE target.
    const distPlayer = Math.hypot(px - pos.x, pz - pos.z);
    z._dist = distPlayer;
    let targetKind = 'player';
    let targetDef = null;
    let targetX = px, targetZ = pz;
    let hitRange = cfg.attackRange;
    if (!z.showcase && defenseSys && defenseSys.corePos && !(distPlayer < PLAYER_AGGRO_RANGE || z.playerAggroT > 0)) {
      const def = defenseSys.getNearestDefenseTarget?.(pos.x, pos.z, DEFENSE_SCAN_RANGE);
      if (def) {
        targetKind = 'defense';
        targetDef = def;
        targetX = def.x; targetZ = def.z;
        hitRange = cfg.attackRange + (def.radius || 0.9);
      } else {
        targetKind = 'core';
        targetX = defenseSys.corePos.x; targetZ = defenseSys.corePos.z;
        hitRange = cfg.attackRange + CORE_HIT_PAD;
      }
    }
    const dxp = targetX - pos.x, dzp = targetZ - pos.z;
    let dist = targetKind === 'player' ? distPlayer : Math.hypot(dxp, dzp);
    let tx, tz;
    if (z.showcase) {
      z.wanderT -= dt;
      const wd = Math.hypot(z.wx - pos.x, z.wz - pos.z);
      if (wd < 1.2 || z.wanderT <= 0) {
        const a = Math.random() * Math.PI * 2;
        const r = rnd(4, 20);
        z.wx = Math.cos(a) * r; z.wz = Math.sin(a) * r;
        z.wanderT = rnd(7, 16);
      }
      tx = z.wx; tz = z.wz;
      dist = Infinity; // never engage on the title screen
    } else {
      // flanking offset shrinks as the zombie closes in, so hordes fan out then converge
      const fr = Math.min(z.flankR, Math.max(0, (dist - (targetKind === 'player' ? 3 : hitRange + 1.2)) * 0.5));
      tx = targetX + Math.cos(z.flankA) * fr;
      tz = targetZ + Math.sin(z.flankA) * fr;
    }

    let dirX = tx - pos.x, dirZ = tz - pos.z;
    const dl = Math.hypot(dirX, dirZ) || 1;
    dirX /= dl; dirZ /= dl;
    let faceX = dirX, faceZ = dirZ;
    let speed = 0;

    // ---------------- state machine ----------------
    if (z.state === ST_ATTACK) {
      faceX = dxp; faceZ = dzp;
      z.actT += dt / cfg.attackDur;
      if (!z.fired && z.actT >= 0.52) {
        z.fired = true;
        this._zsound('attack', distPlayer, z.voiceId);
        if (z.type === 'brute' && this.vfx) {
          // ground-pound debris where the fists land
          _v2.set(pos.x + Math.sin(z.yaw) * 1.5, 0.05, pos.z + Math.cos(z.yaw) * 1.5);
          this.vfx.spawnImpactSparks(_v2, _upVec);
        }
        if (dist < hitRange + 0.7) {
          if (targetKind === 'player') {
            if (onPlayerHit) {
              _src.set(pos.x, 1.2 * z.scale, pos.z);
              onPlayerHit(z.damage, _src);
            }
          } else if (targetKind === 'defense') {
            const res = defenseSys.damageDefense?.(targetDef.padIndex, z.damage, z);
            if (res?.shockDamage) {
              // electrified barricade bites back
              z.hp -= res.shockDamage;
              z.slowT = Math.max(z.slowT, res.slowDur || 1.2);
              z.staggerT = Math.max(z.staggerT, 0.25);
              if (z.hp <= 0) {
                this._killByEffect(z);
                return false;
              }
            }
          } else {
            defenseSys.damageCore?.(z.damage);
          }
        }
      }
      if (z.actT >= 1) {
        z.state = ST_CHASE;
        z.attackCd = cfg.attackCooldown;
      }
    } else if (z.state === ST_SPIT) {
      faceX = dxp; faceZ = dzp;
      z.actT += dt / cfg.spitDur;
      if (!z.fired && z.actT >= 0.6) {
        z.fired = true;
        this._fireSpit(z, targetX, py, targetZ, dist, targetKind, targetDef, distPlayer);
      }
      if (z.actT >= 1) {
        z.state = ST_CHASE;
        z.spitCd = cfg.spitCooldown * rnd(0.8, 1.3);
        z.strafeSide = Math.random() < 0.5 ? 1 : -1;
      }
    } else {
      speed = z.speed;
      if (z.showcase) speed *= z.type === 'runner' ? 0.35 : 0.6;

      if (dist < hitRange) {
        faceX = dxp; faceZ = dzp;
        if (dist < hitRange * 0.8) speed = 0;
        if (z.attackCd <= 0 && z.staggerT <= 0) {
          z.state = ST_ATTACK;
          z.actT = 0;
          z.fired = false;
          speed = 0;
        }
      } else if (z.type === 'spitter' && !z.showcase) {
        z.spitCd -= dt;
        if (dist < cfg.spitRange) {
          if (z.spitCd <= 0 && dist > 2.4 && z.staggerT <= 0) {
            z.state = ST_SPIT;
            z.actT = 0;
            z.fired = false;
            speed = 0;
            faceX = dxp; faceZ = dzp;
          } else if (dist < 10) {
            // hold mid-range: back off if crowded, otherwise circle-strafe
            faceX = dxp; faceZ = dzp;
            const ux = dxp / (dist || 1), uz = dzp / (dist || 1);
            if (dist < 5.5) {
              dirX = -ux; dirZ = -uz;
              speed *= 0.7;
            } else {
              dirX = -uz * z.strafeSide; dirZ = ux * z.strafeSide;
              speed *= 0.45;
            }
          }
        }
      }

      // obstacle sidestep when recently blocked
      if (z.avoidT > 0 && speed > 0) {
        z.avoidT -= dt;
        const a = 1.25 * z.avoidSide;
        const ca = Math.cos(a), sa = Math.sin(a);
        const rx = dirX * ca + dirZ * sa;
        const rz = -dirX * sa + dirZ * ca;
        dirX = rx; dirZ = rz;
        if (z.state === ST_CHASE && dist >= hitRange) { faceX = dirX; faceZ = dirZ; }
      }

      if (z.staggerT > 0) speed *= 0.2;
      else if (z.slowT > 0) speed *= 0.55;
    }

    // ---------------- integrate + collide ----------------
    const step = speed * dt;
    const ox = pos.x, oz = pos.z;
    _v.set(ox + dirX * step + z.kx * dt + z.sepX, 0, oz + dirZ * step + z.kz * dt + z.sepZ);
    const kd = Math.exp(-6 * dt);
    z.kx *= kd; z.kz *= kd;

    if (env && env.resolveCollision) {
      env.resolveCollision(_v, z.radius);
    } else {
      _v.x = clamp(_v.x, -ARENA_LIMIT, ARENA_LIMIT);
      _v.z = clamp(_v.z, -ARENA_LIMIT, ARENA_LIMIT);
    }
    const moved = Math.hypot(_v.x - ox, _v.z - oz);
    pos.x = _v.x; pos.z = _v.z;
    z.curSpeed = moved / dt;

    if (step > 1e-4) {
      if (moved < step * 0.35) z.stuckT += dt;
      else z.stuckT = Math.max(0, z.stuckT - dt * 2);
      if (z.stuckT > 0.3) {
        z.stuckT = 0;
        z.avoidSide = z.avoidT > 0 ? -z.avoidSide : (Math.random() < 0.5 ? 1 : -1);
        z.avoidT = rnd(0.8, 1.5);
        z.flankA = Math.random() * Math.PI * 2;
      }
    }

    z.phase += (moved * cfg.stride) / z.scale;
    const movingNow = step > 1e-4 && moved > step * 0.3 ? 1 : 0;
    z.moveBlend += (movingNow - z.moveBlend) * Math.min(1, dt * 7);

    // ---------------- facing ----------------
    if (faceX * faceX + faceZ * faceZ > 1e-6) {
      let dyaw = Math.atan2(faceX, faceZ) - z.yaw;
      dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
      z.yaw += dyaw * Math.min(1, cfg.turn * dt);
      rig.root.rotation.y = z.yaw;
    }

    // ---------------- vocals (always relative to the listener, whatever the active target) ----------------
    if (!z.showcase) {
      dist = distPlayer;
      // first sighting (once per zombie): each archetype announces itself in its own voice
      if (!z.aggro && dist < AGGRO_RANGE) {
        z.aggroT -= dt;
        if (z.aggroT <= 0 && this._aggroCd <= 0) {
          z.aggro = true;
          this._aggroCd = 0.3;
          this._groanCd = Math.max(this._groanCd, 0.6);
          z.groanT = Math.max(z.groanT, rnd(3, 6));
          this._zsound(AGGRO_SOUND[z.type], dist, z.voiceId);
        }
      }

      // periodic idle / stalking vocal
      z.groanT -= dt;
      if (z.groanT <= 0) {
        const isBrute = z.type === 'brute';
        z.groanT = isBrute ? rnd(8, 14) : rnd(3.5, 10);
        if (this._groanCd <= 0 && dist < (isBrute ? 42 : 30)) {
          this._groanCd = 0.45;
          let kind = 'groan';
          if (isBrute) kind = 'brute_roar';
          else if (z.type === 'spitter') kind = 'spitter_gurgle';
          else if (z.type === 'runner' && Math.random() < 0.2) kind = 'runner_shriek';
          this._zsound(kind, dist, z.voiceId);
        }
      }

      // wet footfalls of nearby sprinting runners / stomping brutes (rate-limited)
      if ((z.type === 'runner' || z.type === 'brute') && dist < 14 && z.moveBlend > 0.5) {
        z.stepT -= dt;
        if (z.stepT <= 0) {
          z.stepT = z.type === 'runner' ? rnd(0.24, 0.32) : rnd(0.44, 0.54);
          if (this._stepCd <= 0) {
            this._stepCd = 0.1;
            this._zsound('footstep_wet', dist, z.voiceId);
          }
        }
      }
    }

    this._animate(z, elapsed);
    return false;
  }

  // -------------------------------------------------------------------------------------------
  // Procedural animation
  // -------------------------------------------------------------------------------------------

  /** Skinned rigs: blend Idle/Walk/Run clips, then layer zombie pose overrides on the bones. */
  _animateSoldier(z, elapsed) {
    const rig = z.rig;
    const S = rig.sk;
    const dt = this._dt;
    const mv = z.moveBlend;
    const e = elapsed + z.seed;

    // ---- locomotion blend: Run for runners / charging brutes, Walk for everything else ----
    const wantRun = !z.showcase && (z.type === 'runner' || (z.type === 'brute' && z._dist < 10)) ? 1 : 0;
    S.runW += (wantRun - S.runW) * Math.min(1, dt * 4);
    const rw = S.run ? (S.walk ? S.runW : 1) : 0;
    const hk = (z.scale * rig.unitH) / 1.8; // stride length scales with body height
    const spd = z.curSpeed || 0;
    if (S.idle) S.idle.setEffectiveWeight(S.walk || S.run ? Math.max(0.001, 1 - mv) : 1);
    if (S.walk) {
      S.walk.setEffectiveWeight(mv * (1 - rw));
      S.walk.timeScale = clamp(spd / (WALK_REF_SPEED * hk), 0.55, 2.0);
    }
    if (S.run) {
      S.run.setEffectiveWeight(mv * rw);
      S.run.timeScale = clamp(spd / (RUN_REF_SPEED * hk), 0.6, 1.7);
    }

    // overrides are additive on top of the clip pose: restore bind first so they can never accumulate
    for (let i = 0; i < S.binds.length; i++) S.binds[i].bone.quaternion.copy(S.binds[i].q);
    S.mixer.update(dt);

    // ---- attack / spit envelopes ----
    let raise = 0, slam = 0, armW = SOLDIER_REACH[z.type], elev = -0.4, glowK = 1;
    let hunch = SOLDIER_HUNCH[z.type] + Math.sin(e * 1.3) * 0.03 + (z.type === 'runner' ? 0.1 * mv : 0);
    if (z.state === ST_ATTACK) {
      const a = z.actT;
      raise = a < 0.42 ? smooth(a / 0.42) : a < 0.6 ? 1 - (a - 0.42) / 0.18 : 0;
      slam = a >= 0.42 && a < 0.88 ? Math.sin(((a - 0.42) / 0.46) * Math.PI) : 0;
      const w = Math.max(raise, slam);
      const top = z.type === 'brute' ? 1.35 : 1.05; // overhead wind-up, then lunge forward
      elev = lerp(elev, lerp(top, -0.12, a >= 0.42 ? smooth((a - 0.42) / 0.18) : 0), w);
      armW = Math.max(armW, w);
      hunch += -0.22 * raise + 0.34 * slam;
    } else if (z.state === ST_SPIT) {
      const a = z.actT;
      const wind = a < 0.6 ? smooth(a / 0.6) : 0;
      const lunge = a >= 0.6 ? Math.sin(((a - 0.6) / 0.4) * Math.PI) : 0;
      hunch += -0.42 * wind + 0.32 * lunge;
      glowK = 1 + 0.6 * wind; // pustules flare as the bile builds
    }

    // ---- authored emissive (toxic pustules / visor): slow sickly pulse around its painted level ----
    if (rig.glowMats.length && z.type === 'spitter') {
      const pulse = (0.85 + 0.2 * Math.sin(e * 4.2)) * glowK;
      for (let i = 0; i < rig.glowMats.length; i++) rig.glowMats[i].mat.emissiveIntensity = rig.glowMats[i].base * pulse;
    }

    // world-space character axes (root only ever yaws): R = zombie's left, F = facing
    const sy = Math.sin(z.yaw), cy = Math.cos(z.yaw);
    _axR.set(cy, 0, -sy);
    _axF.set(sy, 0, cy);

    // ---- hunched spine + directional hit stagger ----
    if (S.spine) {
      _qb.setFromAxisAngle(_axR, hunch + z.stagX);
      _qc.setFromAxisAngle(_axF, z.stagZ + S.lean + Math.sin(e * 0.6) * 0.025);
      applyWorldRotation(S.spine, _qb.multiply(_qc));
    }

    // ---- eerie twisted head: lolls sideways, cranes back up out of the hunch to stare ----
    const jit = z.type === 'runner' ? Math.sin(e * 9) * 0.05 : 0;
    _qb.setFromAxisAngle(_upVec, S.headTwist + Math.sin(e * 0.9) * 0.1 + jit);
    _qc.setFromAxisAngle(_axF, S.headTilt + Math.sin(e * 0.7) * 0.08 + z.stagZ * 0.6);
    _qb.multiply(_qc);
    _qc.setFromAxisAngle(_axR, -hunch * 0.55 + z.stagX * 0.7);
    applyWorldRotation(S.head, _qb.multiply(_qc));

    // ---- clawing arms: raised forward for the melee lunge ----
    if (armW > 0.01) {
      // uneven grasp: one arm claws higher, the other trails lower, with a slow restless twitch
      const grope = Math.sin(e * 1.7) * 0.06;
      if (S.lArm) {
        const el = elev + S.armSkew + grope;
        const ce = Math.cos(el), se = Math.sin(el);
        _v.set(sy * ce + cy * 0.16, se, cy * ce - sy * 0.16).normalize();
        aimBone(S.lArm, S.lAxis, _v, Math.min(1, armW * (S.armSkew > 0 ? 1 : 0.82)));
      }
      if (S.rArm) {
        const er = elev - S.armSkew - grope;
        const ce = Math.cos(er), se = Math.sin(er);
        _v.set(sy * ce - cy * 0.16, se, cy * ce + sy * 0.16).normalize();
        aimBone(S.rArm, S.rAxis, _v, Math.min(1, armW * (S.armSkew > 0 ? 0.82 : 1)));
      }
    }
  }

  /** Skinned rigs: frozen last pose, whole body topples onto the asphalt. */
  _poseDeathSoldier(z, t) {
    const rig = z.rig;
    const f = z.fallDir;
    const crumple = smooth(t / 0.4);
    const tip = easeOutBounce(clamp((t - 0.22) / 0.78, 0, 1));
    rig.tilt.rotation.x = f * ((Math.PI / 2) * tip + 0.1 * crumple * (1 - tip));
    rig.tilt.rotation.z = z.deathRoll * 0.14 * tip;
    rig.tilt.rotation.y = z.deathRoll * 0.35 * tip;
    rig.tilt.position.y = rig.lieY * tip;
    if (rig.shadow) {
      rig.shadow.position.z = f * 0.75 * tip;
      rig.shadow.scale.z = rig.shadowBase * (1 + 0.85 * tip);
    }
  }

  _animate(z, elapsed) {
    if (z.rig.soldier) return this._animateSoldier(z, elapsed);
    const rig = z.rig;
    const J = rig.joints;
    const list = rig.jointList;
    for (let i = 0; i < list.length; i++) list[i].rotation.set(0, 0, 0);

    const e = elapsed + z.seed;
    const mv = z.moveBlend;
    const s = Math.sin(z.phase), c = Math.cos(z.phase);
    const cu = Math.max(0, c), cd = Math.max(0, -c);
    let pelvisY = HIP_Y;

    switch (z.type) {
      case 'shambler': {
        // hunched, lolling head, stiff dragged right leg, both arms reaching
        pelvisY = HIP_Y - 0.04 - Math.abs(s) * 0.025 * mv - Math.max(0, s) * 0.05 * mv;
        J.pelvis.rotation.z = s * 0.07 * mv + 0.04;
        J.spine.rotation.x = 0.28 + Math.sin(e * 1.3) * 0.04;
        J.spine.rotation.y = s * 0.12 * mv;
        J.chest.rotation.x = 0.22;
        J.chest.rotation.z = s * 0.06 * mv + 0.08;
        J.neck.rotation.x = -0.25 + Math.sin(e * 0.9) * 0.1;
        J.head.rotation.z = 0.28 + Math.sin(e * 0.7) * 0.08;
        J.jaw.rotation.x = 0.35 + Math.sin(e * 2.1) * 0.15;
        J.hipL.rotation.x = -s * 0.55 * mv - 0.05;
        J.knL.rotation.x = cu * 0.7 * mv + 0.1;
        J.hipR.rotation.x = s * 0.22 * mv + 0.08;
        J.hipR.rotation.z = -0.12;
        J.knR.rotation.x = 0.06;
        J.shL.rotation.x = -1.35 + Math.sin(e * 1.7) * 0.12 + s * 0.08 * mv;
        J.shL.rotation.z = 0.08;
        J.elL.rotation.x = -0.25 + Math.sin(e * 2.3) * 0.1;
        J.shR.rotation.x = -0.95 + Math.sin(e * 1.4 + 2) * 0.14 - s * 0.08 * mv;
        J.shR.rotation.z = -0.16;
        J.elR.rotation.x = -0.55 + Math.sin(e * 1.9) * 0.12;
        break;
      }
      case 'runner': {
        // aggressive forward lean, frantic sprint stride, clawing arms, twitching head
        pelvisY = HIP_Y - 0.07 + Math.abs(c) * 0.05 * mv;
        J.spine.rotation.x = 0.3 + 0.22 * mv;
        J.spine.rotation.y = s * 0.2 * mv;
        J.chest.rotation.x = 0.2 + 0.12 * mv;
        J.neck.rotation.x = -0.35 - 0.3 * mv;
        J.head.rotation.z = Math.sin(e * 9) * 0.06;
        J.head.rotation.y = Math.sin(e * 5.3) * 0.08;
        J.jaw.rotation.x = 0.5 + Math.sin(e * 6) * 0.2;
        J.hipL.rotation.x = -s * 1.05 * mv - 0.25;
        J.knL.rotation.x = (0.35 + cu * 1.3) * mv + 0.15;
        J.hipR.rotation.x = s * 1.05 * mv - 0.25;
        J.knR.rotation.x = (0.35 + cd * 1.3) * mv + 0.15;
        J.shL.rotation.x = -1.0 + s * 0.85 * mv + Math.sin(e * 7) * 0.05;
        J.shL.rotation.z = 0.12;
        J.elL.rotation.x = -1.1 - s * 0.3 * mv;
        J.shR.rotation.x = -1.0 - s * 0.85 * mv + Math.sin(e * 7 + 1) * 0.05;
        J.shR.rotation.z = -0.12;
        J.elR.rotation.x = -1.1 + s * 0.3 * mv;
        break;
      }
      case 'brute': {
        // heavy stomping gait, wide gorilla arms, head lowered
        pelvisY = HIP_Y - 0.02 - Math.abs(s) * 0.06 * mv;
        J.pelvis.rotation.z = s * 0.07 * mv;
        J.spine.rotation.x = 0.12 + Math.sin(e * 1.1) * 0.02;
        J.spine.rotation.y = s * 0.16 * mv;
        J.chest.rotation.x = 0.1 + Math.sin(e * 1.1) * 0.03;
        J.neck.rotation.x = 0.12;
        J.head.rotation.y = Math.sin(e * 0.6) * 0.12;
        J.jaw.rotation.x = 0.2;
        J.hipL.rotation.x = -s * 0.5 * mv;
        J.hipL.rotation.z = 0.08;
        J.knL.rotation.x = cu * 0.6 * mv + 0.08;
        J.hipR.rotation.x = s * 0.5 * mv;
        J.hipR.rotation.z = -0.08;
        J.knR.rotation.x = cd * 0.6 * mv + 0.08;
        J.shL.rotation.z = 0.34;
        J.shR.rotation.z = -0.34;
        J.shL.rotation.x = s * 0.4 * mv - 0.12;
        J.shR.rotation.x = -s * 0.4 * mv - 0.12;
        J.elL.rotation.x = -0.5;
        J.elR.rotation.x = -0.5;
        break;
      }
      default: {
        // spitter: deep skeletal hunch, craned neck, mantis arms, crouched scuttle
        pelvisY = HIP_Y - 0.08 - Math.abs(s) * 0.02 * mv;
        J.spine.rotation.x = 0.55 + Math.sin(e * 1.6) * 0.04;
        J.spine.rotation.y = s * 0.1 * mv;
        J.chest.rotation.x = 0.45;
        J.neck.rotation.x = -0.7 + Math.sin(e * 1.2) * 0.08;
        J.head.rotation.z = Math.sin(e * 0.8) * 0.15;
        J.jaw.rotation.x = 0.4 + Math.sin(e * 3) * 0.1;
        J.hipL.rotation.x = -s * 0.6 * mv - 0.35;
        J.knL.rotation.x = 0.7 + cu * 0.6 * mv;
        J.hipR.rotation.x = s * 0.6 * mv - 0.35;
        J.knR.rotation.x = 0.7 + cd * 0.6 * mv;
        J.shL.rotation.x = -0.5 + Math.sin(e * 2) * 0.1;
        J.shL.rotation.z = 0.15;
        J.elL.rotation.x = -1.5 + Math.sin(e * 2.6) * 0.12;
        J.shR.rotation.x = -0.5 + Math.sin(e * 2 + 1.5) * 0.1;
        J.shR.rotation.z = -0.15;
        J.elR.rotation.x = -1.5 + Math.sin(e * 2.6 + 1) * 0.12;
        break;
      }
    }

    // ---- melee overlay: overhead wind-up then slam ----
    let sacSwell = 1;
    if (z.state === ST_ATTACK) {
      const a = z.actT;
      const raise = a < 0.42 ? smooth(a / 0.42) : a < 0.6 ? 1 - (a - 0.42) / 0.18 : 0;
      const slam = a >= 0.42 && a < 0.88 ? Math.sin(((a - 0.42) / 0.46) * Math.PI) : 0;
      const top = z.type === 'brute' ? -2.9 : -2.35;
      const w = Math.max(raise, slam);
      const armX = lerp(top, -1.05, a >= 0.42 ? smooth((a - 0.42) / 0.18) : 0);
      J.shL.rotation.x = lerp(J.shL.rotation.x, armX, w);
      J.shR.rotation.x = lerp(J.shR.rotation.x, armX, w);
      J.elL.rotation.x = lerp(J.elL.rotation.x, -0.35, w);
      J.elR.rotation.x = lerp(J.elR.rotation.x, -0.35, w);
      J.spine.rotation.x += -0.25 * raise + 0.38 * slam;
      J.jaw.rotation.x = Math.max(J.jaw.rotation.x, 0.9 * w);
    } else if (z.state === ST_SPIT) {
      // rear back, sacs swell, then whip forward and vomit
      const a = z.actT;
      const wind = a < 0.6 ? smooth(a / 0.6) : 0;
      const lunge = a >= 0.6 ? Math.sin(((a - 0.6) / 0.4) * Math.PI) : 0;
      J.chest.rotation.x += -0.55 * wind + 0.35 * lunge;
      J.neck.rotation.x += -0.3 * wind + 0.25 * lunge;
      J.jaw.rotation.x = 0.4 + 0.75 * Math.max(wind, lunge);
      J.shL.rotation.z += 0.4 * wind;
      J.shR.rotation.z -= 0.4 * wind;
      sacSwell = 1 + 0.38 * wind;
    }

    // ---- directional hit stagger ----
    J.spine.rotation.x += z.stagX;
    J.spine.rotation.z += z.stagZ;
    J.neck.rotation.x += z.stagX * 0.7;
    J.neck.rotation.z += z.stagZ * 0.6;

    // ---- bile sacs ----
    if (rig.sacs.length) {
      for (let i = 0; i < rig.sacs.length; i++) {
        const sc = rig.sacs[i];
        const k = sc.base * sacSwell * (1 + Math.sin(e * 4.2 + sc.phase) * 0.12);
        sc.mesh.scale.set(k, k, k);
      }
      rig.sacMat.emissiveIntensity = SAC_GLOW * (1 + Math.sin(e * 4.2) * 0.35) * (sacSwell * sacSwell);
    }

    J.pelvis.position.y = pelvisY;
  }

  _poseDeath(z, t) {
    if (z.rig.soldier) return this._poseDeathSoldier(z, t);
    const rig = z.rig;
    const J = rig.joints;
    const list = rig.jointList;
    for (let i = 0; i < list.length; i++) list[i].rotation.set(0, 0, 0);

    const f = z.fallDir;
    const crumple = smooth(t / 0.4);
    const tip = easeOutBounce(clamp((t - 0.22) / 0.78, 0, 1));
    const kb = crumple * (1 - tip); // knees buckle first, then straighten as the body lands

    rig.tilt.rotation.x = f * (Math.PI / 2) * tip;
    rig.tilt.rotation.z = z.deathRoll * 0.14 * tip;
    rig.tilt.rotation.y = z.deathRoll * 0.35 * tip;
    rig.tilt.position.y = rig.body.chestD * 0.55 * tip;
    if (rig.shadow) {
      // contact shadow stretches out under the sprawled corpse
      rig.shadow.position.z = f * 0.75 * tip;
      rig.shadow.scale.z = rig.shadowBase * (1 + 0.85 * tip);
    }

    J.pelvis.position.y = HIP_Y - 0.3 * kb;
    J.spine.rotation.x = f * 0.45 * kb + z.stagX * (1 - tip);
    J.spine.rotation.z = z.deathRoll * 0.2 * tip;
    J.neck.rotation.z = z.deathRoll * 0.6 * tip;
    J.neck.rotation.x = -f * 0.3 * tip;
    J.jaw.rotation.x = 0.7;

    // limp sprawl
    const faceUp = f < 0;
    const lkL = faceUp ? 0.55 : 0.1, lkR = faceUp ? 0.1 : 0.45;
    J.hipL.rotation.x = -0.75 * kb - (faceUp ? lkL : 0) * tip;
    J.knL.rotation.x = 1.5 * kb + (faceUp ? lkL * 2 : lkL * 4) * tip;
    J.hipR.rotation.x = -0.75 * kb - (faceUp ? lkR : 0) * tip;
    J.knR.rotation.x = 1.5 * kb + (faceUp ? lkR * 2 : lkR) * tip;
    J.hipL.rotation.z = 0.16 * tip;
    J.hipR.rotation.z = -0.2 * tip;

    J.shL.rotation.z = (0.9 + z.deathRoll * 0.3) * tip;
    J.shR.rotation.z = -(1.15 - z.deathRoll * 0.3) * tip;
    J.shL.rotation.x = -0.6 * kb + f * 0.2 * tip;
    J.shR.rotation.x = -0.4 * kb + f * 0.2 * tip;
    J.elL.rotation.x = -0.5 * tip - 0.3 * kb;
    J.elR.rotation.x = -0.25 * tip - 0.3 * kb;
  }

  // -------------------------------------------------------------------------------------------
  // Acid projectiles
  // -------------------------------------------------------------------------------------------

  /**
   * (px, pz) is the active target; `kind` 'core' / 'defense' lobs at a fixed 1.3 m height instead
   * of the player's chest. `soundDist` is the listener distance for the spit cue.
   */
  _fireSpit(z, px, py, pz, dist, kind = 'player', def = null, soundDist = dist) {
    let p = null;
    for (let i = 0; i < this.projectiles.length; i++) {
      if (!this.projectiles[i].active) { p = this.projectiles[i]; break; }
    }
    if (!p) return;

    const fx = Math.sin(z.yaw), fz = Math.cos(z.yaw);
    const ox = z.position.x + fx * 0.45;
    const oy = 1.4 * z.scale;
    const oz = z.position.z + fz * 0.45;
    const ty = kind === 'player' ? Math.max(0.3, py - 0.45) : 1.3;
    const T = clamp(dist / 12, 0.55, 1.4);

    p.kind = kind;
    p.tx = px; p.tz = pz;
    p.tr = kind === 'defense' ? ((def && def.radius) || 0.9) : CORE_HIT_PAD;
    p.padIndex = def ? def.padIndex : -1;
    p.active = true;
    p.age = 0;
    p.vx = (px - ox) / T;
    p.vz = (pz - oz) / T;
    p.vy = (ty - oy + 0.5 * PROJECTILE_GRAVITY * T * T) / T;
    p.damage = z.cfg.spitDamage * (1 + 0.04 * Math.max(0, this.wave - 1));
    p.sx = z.position.x; p.sz = z.position.z;
    p.mesh.position.set(ox, oy, oz);
    p.mesh.scale.setScalar(0.22);
    p.mesh.visible = true;

    this._zsound('spit', soundDist, z.voiceId);
  }

  _updateProjectiles(dt, px, py, pz, env, onPlayerHit, defenseSys = null) {
    const colliders = env && env.colliders;
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (!p.active) continue;
      p.age += dt;
      p.vy -= PROJECTILE_GRAVITY * dt;
      const m = p.mesh.position;
      m.x += p.vx * dt; m.y += p.vy * dt; m.z += p.vz * dt;
      const wob = 0.22 + Math.sin(p.age * 30) * 0.035;
      p.mesh.scale.set(wob, 0.44 - wob, wob);

      const ddx = m.x - px, ddy = m.y - (py - 0.5), ddz = m.z - pz;
      const direct = ddx * ddx + ddy * ddy + ddz * ddz < 0.72;
      // siege shot: bursts on the Power Core / defense it was lobbed at
      const siege = defenseSys && (p.kind === 'core' || p.kind === 'defense');
      const sdx = siege ? m.x - p.tx : 0, sdz = siege ? m.z - p.tz : 0;
      const structHit = siege && sdx * sdx + sdz * sdz < p.tr * p.tr && m.y < 2.6;
      let splash = direct || structHit || m.y <= 0.06 || p.age > 5;

      if (!splash && colliders) {
        for (let c = 0; c < colliders.length; c++) {
          const b = colliders[c];
          if (m.x > b.minX && m.x < b.maxX && m.z > b.minZ && m.z < b.maxZ && m.y < (b.maxY ?? 99)) {
            splash = true;
            break;
          }
        }
      }
      if (!splash) continue;

      p.active = false;
      p.mesh.visible = false;
      if (m.y < 0.06) m.y = 0.06;
      if (this.vfx) this.vfx.spawnAcidSplash(m);

      // direct hit, or it burst on the structure's own collider / the ground right beside it
      if (siege && (structHit || Math.hypot(sdx, sdz) < p.tr + 0.9)) {
        const dmg = structHit ? p.damage : p.damage * 0.5;
        if (p.kind === 'core') defenseSys.damageCore?.(dmg);
        else if (p.padIndex >= 0) defenseSys.damageDefense?.(p.padIndex, dmg, null);
      }

      if (onPlayerHit) {
        _src.set(p.sx, 1.2, p.sz);
        if (direct) {
          onPlayerHit(p.damage, _src);
        } else {
          const hd = Math.hypot(ddx, ddz);
          if (hd < 2.1 && Math.abs(ddy) < 2.2) onPlayerHit(p.damage * 0.5 * (1 - hd / 2.6), _src);
        }
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // Supply drops
  // -------------------------------------------------------------------------------------------

  /** Queue a drop. Without coordinates it is air-dropped near the player on the next update. */
  _queueDrop(type, x, z) {
    this.pendingDrops.push({ type, x, z, atPos: x !== undefined });
  }

  _createDrop(type, x, z, fromSky) {
    if (this.drops.length >= MAX_DROPS) {
      const old = this.drops.shift();
      this.scene.remove(old.group);
    }
    const G = this.geo;
    const M = this.dropMats[type];
    const group = new THREE.Group();

    // real 3D supply props when loaded; procedural crate otherwise
    let prop = null;
    if (this.assets && typeof this.assets.cloneProp === 'function') {
      try {
        if (type === 'ammo') prop = this.assets.cloneProp('ammoBox', { maxDim: 0.56 });
        else if (type === 'medkit') prop = this.assets.cloneProp('medicalBox', { maxDim: 0.52 });
      } catch (err) { prop = null; }
    }
    if (prop) {
      prop.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      group.add(prop);
    } else {
      const crate = new THREE.Mesh(G.box, this.crateMat);
      crate.scale.set(0.72, 0.44, 0.5);
      crate.position.y = 0.22;
      crate.castShadow = true;
      crate.receiveShadow = true;
      const lid = new THREE.Mesh(G.box, this.crateMat);
      lid.scale.set(0.76, 0.07, 0.54);
      lid.position.y = 0.455;
      const band = new THREE.Mesh(G.box, M.band);
      band.scale.set(0.735, 0.05, 0.515);
      band.position.y = 0.3;
      const strap = new THREE.Mesh(G.box, M.band);
      strap.scale.set(0.08, 0.46, 0.515);
      strap.position.y = 0.225;
      group.add(crate, lid, band, strap);
    }

    const pillar = new THREE.Mesh(G.pillar, M.pillar);
    pillar.scale.set(1, 15, 1);
    pillar.position.y = 7.9;
    pillar.renderOrder = 3;

    const ring = new THREE.Mesh(G.ring, M.ring);
    ring.position.y = 0.04;
    ring.scale.setScalar(0.95);
    ring.renderOrder = 2;

    const icon = new THREE.Sprite(M.icon);
    icon.scale.set(0.55, 0.55, 1);
    icon.position.y = 1.25;
    icon.renderOrder = 4;

    group.add(pillar, ring, icon);
    group.traverse((o) => { o.raycast = () => {}; });
    group.position.set(x, fromSky ? 17 : 0.7, z);
    group.rotation.y = Math.random() * Math.PI * 2;
    this.scene.add(group);

    this.drops.push({
      type, group, icon, ring, pillar,
      y: fromSky ? 17 : 0.7, vy: fromSky ? -3 : 2.5, landed: false,
      age: 0, seed: Math.random() * 10,
    });
  }

  _updateDrops(dt, elapsed, px, pz, env, onPickup) {
    // materialise queued drops now that player position + collision are known
    if (this.pendingDrops.length) {
      for (let i = 0; i < this.pendingDrops.length; i++) {
        const pd = this.pendingDrops[i];
        if (pd.atPos) {
          _v.set(pd.x, 0, pd.z);
        } else {
          const a = Math.random() * Math.PI * 2;
          const r = rnd(5, 11);
          _v.set(px + Math.cos(a) * r, 0, pz + Math.sin(a) * r);
          if (!(env && env.resolveCollision)) { // the environment keeps it inside the expanded arena
            _v.x = clamp(_v.x, -ARENA_LIMIT + 3, ARENA_LIMIT - 3);
            _v.z = clamp(_v.z, -ARENA_LIMIT + 3, ARENA_LIMIT - 3);
          }
        }
        if (env && env.resolveCollision) env.resolveCollision(_v, 0.7);
        this._createDrop(pd.type, _v.x, _v.z, !pd.atPos);
      }
      this.pendingDrops.length = 0;
    }

    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.age += dt;
      const g = d.group;

      if (!d.landed) {
        d.vy -= 26 * dt;
        d.y += d.vy * dt;
        if (d.y <= 0) {
          d.y = 0;
          d.landed = true;
          if (this.vfx) {
            _v2.set(g.position.x, 0.05, g.position.z);
            this.vfx.spawnImpactSparks(_v2, _upVec);
          }
        }
        g.position.y = d.y;
      }

      d.icon.position.y = 1.25 + Math.sin(elapsed * 2.4 + d.seed) * 0.12;
      d.ring.rotation.y = elapsed * 0.9 + d.seed;
      const rp = 0.95 + Math.sin(elapsed * 3 + d.seed) * 0.12;
      d.ring.scale.set(rp, 1, rp);
      // keep the light pillar anchored to the ground while the crate is still falling
      d.pillar.position.y = 7.9 - d.y;
      d.ring.position.y = 0.04 - d.y;

      const left = DROP_LIFETIME - d.age;
      g.visible = left > 6 || Math.sin(d.age * (left < 2.5 ? 26 : 13)) > -0.2;

      let remove = left <= 0;
      if (!remove && d.landed) {
        const dx = g.position.x - px, dz = g.position.z - pz;
        if (dx * dx + dz * dz < 1.7 * 1.7) {
          remove = true;
          if (onPickup) onPickup(d.type);
        }
      }
      if (remove) {
        this.scene.remove(g);
        this.drops.splice(i, 1);
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // State / misc
  // -------------------------------------------------------------------------------------------

  _updateThreats(px, pz) {
    const th = this._threats;
    let n = 0;
    for (let i = 0; i < this.zombies.length; i++) {
      const z = this.zombies[i];
      if (!z.alive || z.showcase) continue;
      const dx = z.position.x - px, dz = z.position.z - pz;
      const dist = Math.hypot(dx, dz);
      if (n === MAX_THREATS && dist >= th[n - 1].dist) continue;
      // insertion sort into the fixed-size nearest list
      let j = n < MAX_THREATS ? n : MAX_THREATS - 1;
      const slot = th[j];
      while (j > 0 && th[j - 1].dist > dist) { th[j] = th[j - 1]; j--; }
      th[j] = slot;
      slot.dist = dist;
      slot.angle = Math.atan2(dx, dz); // world-space yaw bearing, see file header
      slot.type = z.type;
      if (n < MAX_THREATS) n++;
    }
    this._threatCount = n;
  }

  /** variant = the zombie's stable voiceId (0 / omitted -> anonymous random throat). */
  _zsound(kind, dist, variant = 0) {
    if (this.sound && this.sound.playZombieSound) this.sound.playZombieSound(kind, dist, variant);
  }

  getState() {
    const nearestThreats = new Array(this._threatCount);
    for (let i = 0; i < this._threatCount; i++) {
      const t = this._threats[i];
      nearestThreats[i] = { angle: t.angle, dist: t.dist, type: t.type };
    }
    const radarZombies = [];
    let aliveBoss = null;
    for (let i = 0; i < this.zombies.length; i++) {
      const z = this.zombies[i];
      if (!z.alive || z.showcase) continue;
      radarZombies.push({ x: z.position.x, z: z.position.z, isBoss: !!z.isBoss, type: z.type });
      if (z.isBoss && !aliveBoss) aliveBoss = z;
    }
    return {
      radarZombies,
      isPrepPhase: !!this.isPrepPhase,
      boss: aliveBoss ? { name: aliveBoss.bossName, hp: Math.max(0, aliveBoss.hp), maxHp: aliveBoss.maxHp } : null,
      wave: this.wave,
      remaining: this.spawnQueue.length + this.aliveCount,
      aliveCount: this.aliveCount,
      betweenWaves: this.betweenWaves,
      nextWaveTimer: Math.max(0, this.nextWaveTimer),
      kills: this.kills,
      headshots: this.headshots,
      score: this.score,
      nearestThreats,
    };
  }

  reset() {
    for (let i = this.zombies.length - 1; i >= 0; i--) this._removeAt(i);
    this.zombies.length = 0;
    this.byId.clear();
    this._targets.length = 0;
    this._targetsDirty = false;

    for (let i = 0; i < this.projectiles.length; i++) {
      this.projectiles[i].active = false;
      this.projectiles[i].mesh.visible = false;
    }
    for (let i = 0; i < this.drops.length; i++) this.scene.remove(this.drops[i].group);
    this.drops.length = 0;
    this.pendingDrops.length = 0;

    this.wave = 0;
    this.isPrepPhase = false;
    this.betweenWaves = false;
    this.nextWaveTimer = 0;
    this.spawnQueue.length = 0;
    this.spawnTimer = 0;
    this.aliveCount = 0;
    this._aliveCache.length = 0;
    this.kills = 0;
    this.headshots = 0;
    this.score = 0;
    this._threatCount = 0;
    this._aggroCd = 0;
    this._stepCd = 0;
    this._hordeT = rnd(5, 9);
  }
}
