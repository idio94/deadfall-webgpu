// DEADFALL — pooled VFX manager (WebGPU-safe: standard/basic/sprite materials only, no custom GLSL).
//
// Everything is pre-allocated in the constructor. Spawning only writes into typed arrays or
// re-arms an already existing sprite/mesh, so firing a weapon never allocates.
//
// NOTE on InstancedMesh: `mesh.count` is intentionally left at full capacity for the whole
// lifetime of the pool. WebGPURenderer sizes its instance buffer from the count it sees at
// first compile, so inactive instances are parked as zero-scale matrices instead.

import * as THREE from 'three/webgpu';

const GROUND_Y = 0.025;
const UP = new THREE.Vector3(0, 1, 0);

const _mat = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scl = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _n = new THREE.Vector3();
const _white = new THREE.Color(1, 1, 1);
const _col = new THREE.Color();
const _perpA = new THREE.Vector3();
const _perpB = new THREE.Vector3();

const rnd = (a, b) => a + Math.random() * (b - a);

/** Writes a random unit vector into `out`, flipped into the hemisphere around (nx, ny, nz). */
function randomHemisphere(out, nx, ny, nz) {
  let x, y, z, l;
  do {
    x = Math.random() * 2 - 1;
    y = Math.random() * 2 - 1;
    z = Math.random() * 2 - 1;
    l = x * x + y * y + z * z;
  } while (l > 1 || l < 0.0001);
  l = 1 / Math.sqrt(l);
  x *= l; y *= l; z *= l;
  if (x * nx + y * ny + z * nz < 0) { x = -x; y = -y; z = -z; }
  return out.set(x, y, z);
}

// ---------------------------------------------------------------------------------------------
// Instanced ballistic particles (droplets, sparks)
// ---------------------------------------------------------------------------------------------

const STRIDE = 12; // px py pz vx vy vz age life size r g b

class InstancedParticles {
  constructor(scene, geometry, material, capacity, o = {}) {
    this.cap = capacity;
    this.count = 0;
    this.cursor = 0;
    this._drawn = 0;
    this.d = new Float32Array(capacity * STRIDE);

    this.gravity = o.gravity ?? 9.8;
    this.drag = o.drag ?? 0;
    this.bounce = o.bounce ?? 0;
    this.dieOnGround = !!o.dieOnGround;
    this.stretch = o.stretch ?? 0;
    this.useColor = !!o.useColor;
    this.colorPow = o.colorPow ?? 1;
    this.onGround = o.onGround || null;

    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceMatrix.array.fill(0);
    if (this.useColor) {
      for (let i = 0; i < capacity; i++) mesh.setColorAt(i, _white);
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.visible = false;
    mesh.renderOrder = o.renderOrder ?? 0;
    mesh.raycast = () => {};
    this.mesh = mesh;
    scene.add(mesh);
  }

  spawn(x, y, z, vx, vy, vz, life, size, r = 1, g = 1, b = 1) {
    let i;
    if (this.count < this.cap) {
      i = this.count++;
    } else {
      i = this.cursor;
      this.cursor = (this.cursor + 1) % this.cap;
    }
    const d = this.d;
    const o = i * STRIDE;
    d[o] = x; d[o + 1] = y; d[o + 2] = z;
    d[o + 3] = vx; d[o + 4] = vy; d[o + 5] = vz;
    d[o + 6] = 0; d[o + 7] = life; d[o + 8] = size;
    d[o + 9] = r; d[o + 10] = g; d[o + 11] = b;
  }

  update(dt) {
    let n = this.count;
    if (n === 0 && this._drawn === 0) return;

    const d = this.d;
    const mesh = this.mesh;
    const arr = mesh.instanceMatrix.array;
    const col = this.useColor ? mesh.instanceColor.array : null;
    const dragK = this.drag > 0 ? Math.exp(-this.drag * dt) : 1;
    const g = this.gravity;
    const stretch = this.stretch;

    let i = 0;
    while (i < n) {
      const o = i * STRIDE;
      const age = d[o + 6] + dt;
      const life = d[o + 7];
      let dead = age >= life;

      if (!dead) {
        let vx = d[o + 3] * dragK;
        let vy = (d[o + 4] - g * dt) * dragK;
        let vz = d[o + 5] * dragK;
        const x = d[o] + vx * dt;
        let y = d[o + 1] + vy * dt;
        const z = d[o + 2] + vz * dt;

        if (y < GROUND_Y) {
          if (this.dieOnGround) {
            if (this.onGround) this.onGround(x, z, d[o + 8]);
            dead = true;
          } else {
            y = GROUND_Y;
            if (this.bounce > 0 && vy < -0.8) {
              vy = -vy * this.bounce;
              vx *= 0.62; vz *= 0.62;
            } else {
              vy = 0;
              vx *= 0.5; vz *= 0.5;
            }
          }
        }

        if (!dead) {
          d[o] = x; d[o + 1] = y; d[o + 2] = z;
          d[o + 3] = vx; d[o + 4] = vy; d[o + 5] = vz;
          d[o + 6] = age;

          const k = 1 - age / life;
          const sz = d[o + 8] * Math.min(1, k * 3);
          _pos.set(x, y, z);
          if (stretch > 0) {
            const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
            if (sp > 0.001) {
              _dir.set(vx / sp, vy / sp, vz / sp);
              _quat.setFromUnitVectors(UP, _dir);
            } else {
              _quat.identity();
            }
            _scl.set(sz, sz * (1 + sp * stretch), sz);
          } else {
            _quat.identity();
            _scl.set(sz, sz, sz);
          }
          _mat.compose(_pos, _quat, _scl);
          _mat.toArray(arr, i * 16);

          if (col) {
            const f = this.colorPow === 1 ? k : Math.pow(k, this.colorPow);
            const c = i * 3;
            col[c] = d[o + 9] * f;
            col[c + 1] = d[o + 10] * f;
            col[c + 2] = d[o + 11] * f;
          }
          i++;
          continue;
        }
      }

      // swap-remove with the last live particle
      n--;
      if (i !== n) d.copyWithin(o, n * STRIDE, n * STRIDE + STRIDE);
    }

    if (n < this._drawn) arr.fill(0, n * 16, this._drawn * 16);
    this._drawn = n;
    this.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (col) mesh.instanceColor.needsUpdate = true;
    mesh.visible = n > 0;
  }

  clear() {
    this.count = 0;
    this.cursor = 0;
    this._drawn = 0;
    this.mesh.instanceMatrix.array.fill(0);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = false;
  }
}

// ---------------------------------------------------------------------------------------------
// Billboard sprite pool (smoke, mist, fireballs, flashes)
// ---------------------------------------------------------------------------------------------

class SpritePool {
  constructor(scene, texture, capacity, blending, renderOrder = 2) {
    this.items = new Array(capacity);
    this.cursor = 0;
    this.active = 0;
    for (let i = 0; i < capacity; i++) {
      const mat = new THREE.SpriteMaterial({
        map: texture || null,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = renderOrder;
      sprite.raycast = () => {};
      scene.add(sprite);
      this.items[i] = {
        sprite, mat, active: false, age: 0, life: 1,
        vx: 0, vy: 0, vz: 0, s0: 1, s1: 1, op: 1, spin: 0, drag: 0, rise: 0,
      };
    }
  }

  spawn(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, opacity, drag = 1.2, rise = 0) {
    const items = this.items;
    const n = items.length;
    let it = null;
    for (let t = 0; t < n; t++) {
      const cand = items[this.cursor];
      this.cursor = (this.cursor + 1) % n;
      if (!cand.active) { it = cand; break; }
    }
    if (!it) {
      it = items[this.cursor];
      this.cursor = (this.cursor + 1) % n;
    } else {
      this.active++;
    }
    it.active = true;
    it.age = 0; it.life = life;
    it.vx = vx; it.vy = vy; it.vz = vz;
    it.s0 = s0; it.s1 = s1; it.op = opacity;
    it.drag = drag; it.rise = rise;
    it.spin = rnd(-1.4, 1.4);
    it.mat.color.setRGB(r, g, b);
    it.mat.opacity = 0;
    it.mat.rotation = Math.random() * Math.PI * 2;
    it.sprite.position.set(x, y, z);
    it.sprite.scale.set(s0, s0, 1);
    it.sprite.visible = true;
  }

  update(dt) {
    if (this.active === 0) return;
    const items = this.items;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it.active) continue;
      it.age += dt;
      const t = it.age / it.life;
      if (t >= 1) {
        it.active = false;
        it.sprite.visible = false;
        this.active--;
        continue;
      }
      const k = Math.exp(-it.drag * dt);
      it.vx *= k; it.vz *= k;
      it.vy = it.vy * k + it.rise * dt;
      const p = it.sprite.position;
      p.x += it.vx * dt; p.y += it.vy * dt; p.z += it.vz * dt;
      const e = 1 - (1 - t) * (1 - t);
      const s = it.s0 + (it.s1 - it.s0) * e;
      it.sprite.scale.set(s, s, 1);
      it.mat.opacity = it.op * Math.min(1, t * 12) * (1 - t) * (1 - t * 0.5);
      it.mat.rotation += it.spin * dt;
    }
  }

  clear() {
    for (let i = 0; i < this.items.length; i++) {
      this.items[i].active = false;
      this.items[i].sprite.visible = false;
    }
    this.active = 0;
  }
}

// ---------------------------------------------------------------------------------------------
// VFX Manager
// ---------------------------------------------------------------------------------------------

const MAX_DECALS = 48;
const DECAL_STRIDE = 6; // x z rot size age life
const DECAL_GROW = 0.45;
const DECAL_FADE = 4.0;

const MAX_TRACERS = 32;
const TRACER_STRIDE = 8; // sx sy sz dx dy dz dist t
const TRACER_SPEED = 240;
const TRACER_LEN = 8;

const MAX_ARCS = 16;
const ARC_VERTS = 7;
const ARC_DUR = 0.16;
const ARC_REJITTER = 0.035;

// default shockwave tint (frag blast): warm HDR amber
const RING_R = 2.6, RING_G = 1.7, RING_B = 0.9;

export class VFXManager {
  constructor(scene, textures) {
    this.scene = scene;
    const tex = textures || {};
    const puff = tex.smokePuff || null;

    // ---- shared geometries ----
    const dropGeo = new THREE.IcosahedronGeometry(0.5, 1);
    const sparkGeo = new THREE.BoxGeometry(1, 1, 1);

    // ---- blood droplets: glossy wet PBR, stretched along velocity ----
    const bloodMat = new THREE.MeshStandardMaterial({
      color: 0x6a0707, emissive: 0x160000, roughness: 0.1, metalness: 0.0,
    });
    this.blood = new InstancedParticles(scene, dropGeo, bloodMat, 320, {
      gravity: 11.5, drag: 0.9, dieOnGround: true, stretch: 0.11,
      onGround: (x, z, size) => {
        if (Math.random() < 0.085) this._addDecal(x, z, rnd(0.22, 0.5) + size * 2);
      },
    });

    // ---- sparks: HDR additive streaks that bounce ----
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.sparks = new InstancedParticles(scene, sparkGeo, sparkMat, 320, {
      gravity: 13, drag: 1.1, bounce: 0.42, stretch: 0.16, useColor: true, colorPow: 1.6, renderOrder: 3,
    });

    // ---- acid droplets: glowing toxic green ----
    const acidMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.acid = new InstancedParticles(scene, dropGeo, acidMat, 128, {
      gravity: 10, drag: 0.6, dieOnGround: true, stretch: 0.09, useColor: true, colorPow: 0.6,
    });

    // ---- sprite pools ----
    // (sized so several flame turrets can run alongside a frag blast without stealing sprites)
    this.smoke = new SpritePool(scene, puff, 56, THREE.NormalBlending, 2);
    this.glow = new SpritePool(scene, puff, 72, THREE.AdditiveBlending, 4);

    // ---- tracers ----
    this.tracerData = new Float32Array(MAX_TRACERS * TRACER_STRIDE);
    this.tracerCount = 0;
    this.tracerCursor = 0;
    this._tracersDrawn = 0;
    const tracerMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.4, 2.3, 0.9),
      transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.tracerMesh = new THREE.InstancedMesh(sparkGeo, tracerMat, MAX_TRACERS);
    this.tracerMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tracerMesh.instanceMatrix.array.fill(0);
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.visible = false;
    this.tracerMesh.renderOrder = 3;
    this.tracerMesh.raycast = () => {};
    scene.add(this.tracerMesh);

    // ---- blood decals: glossy wet pools on the asphalt ----
    this.decalData = new Float32Array(MAX_DECALS * DECAL_STRIDE);
    this.decalCursor = 0;
    this.decalsLive = 0;
    const decalGeo = new THREE.PlaneGeometry(1, 1);
    decalGeo.rotateX(-Math.PI / 2);
    const decalMat = new THREE.MeshStandardMaterial({
      map: tex.bloodDecal || null,
      color: 0xa81414,
      roughness: 0.07,
      metalness: 0.0,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.decalMesh = new THREE.InstancedMesh(decalGeo, decalMat, MAX_DECALS);
    this.decalMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.decalMesh.instanceMatrix.array.fill(0);
    this.decalMesh.frustumCulled = false;
    this.decalMesh.receiveShadow = true;
    this.decalMesh.visible = false;
    this.decalMesh.renderOrder = 1;
    this.decalMesh.raycast = () => {};
    scene.add(this.decalMesh);

    // ---- shockwave rings ----
    const ringGeo = new THREE.RingGeometry(0.8, 1, 56);
    ringGeo.rotateX(-Math.PI / 2);
    this.rings = [];
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(RING_R, RING_G, RING_B),
        transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
        depthWrite: false, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 3;
      mesh.raycast = () => {};
      scene.add(mesh);
      this.rings.push({ mesh, mat, active: false, t: 0, dur: 0.5, radius: 9, op: 0.85 });
    }
    this.ringCursor = 0;

    // ---- flat ground glows (acid puddles, blast scorch flash) ----
    const glowGeo = new THREE.PlaneGeometry(1, 1);
    glowGeo.rotateX(-Math.PI / 2);
    this.groundGlows = [];
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: puff, color: 0xffffff, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const mesh = new THREE.Mesh(glowGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 2;
      mesh.raycast = () => {};
      scene.add(mesh);
      this.groundGlows.push({ mesh, mat, active: false, t: 0, dur: 1, op: 1, s0: 1, s1: 1, pulse: 0 });
    }
    this.glowCursor = 0;

    // ---- transient lights (kept permanently in the scene at 0 intensity: no recompiles) ----
    this.blastLight = new THREE.PointLight(0xffa24a, 0, 30, 2);
    this.blastLight.castShadow = false;
    this.blastLight.position.set(0, -50, 0);
    scene.add(this.blastLight);
    this.blast = { t: 1, dur: 0.4, peak: 0 };

    this.acidLight = new THREE.PointLight(0x7dff3a, 0, 8, 2);
    this.acidLight.castShadow = false;
    this.acidLight.position.set(0, -50, 0);
    scene.add(this.acidLight);
    this.acidFlash = { t: 1, dur: 1.4, peak: 0 };

    this.teslaLight = new THREE.PointLight(0x55eeff, 0, 16, 2);
    this.teslaLight.castShadow = false;
    this.teslaLight.position.set(0, -50, 0);
    scene.add(this.teslaLight);
    this.teslaFlash = { t: 1, dur: 0.14, peak: 0 };

    // ---- lightning arcs: jagged 7-vertex additive line bolts ----
    this.arcs = new Array(MAX_ARCS);
    this.arcCursor = 0;
    this.arcsLive = 0;
    for (let i = 0; i < MAX_ARCS; i++) {
      const arr = new Float32Array(ARC_VERTS * 3);
      const attr = new THREE.BufferAttribute(arr, 3);
      attr.setUsage(THREE.DynamicDrawUsage);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', attr);
      const mat = new THREE.LineBasicMaterial({
        color: 0x66f0ff, transparent: true, opacity: 1,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      line.visible = false;
      line.renderOrder = 4;
      line.raycast = () => {};
      scene.add(line);
      this.arcs[i] = {
        line, mat, arr, attr, active: false, t: 0, dur: ARC_DUR, rejit: 0,
        fx: 0, fy: 0, fz: 0, tx: 0, ty: 0, tz: 0,
      };
    }
  }

  // -------------------------------------------------------------------------------------------
  // Spawners
  // -------------------------------------------------------------------------------------------

  /** Arterial droplets + gore mist. `dir` is the bullet travel direction (exit spray). */
  spawnBloodSpray(pos, dir, isHeadshot) {
    if (!pos) return;
    let dx = 0, dy = 0.3, dz = 0;
    if (dir) {
      const l = Math.hypot(dir.x, dir.y, dir.z) || 1;
      dx = dir.x / l; dy = dir.y / l; dz = dir.z / l;
    }

    const count = isHeadshot ? 38 : 15;
    const spread = isHeadshot ? 3.4 : 2.0;
    for (let i = 0; i < count; i++) {
      // most droplets follow the exit direction, a few spatter back toward the shooter
      const back = i % 5 === 0 ? -0.45 : 1;
      const sp = rnd(1.6, isHeadshot ? 8.5 : 5.5) * back;
      this.blood.spawn(
        pos.x + rnd(-0.05, 0.05), pos.y + rnd(-0.05, 0.05), pos.z + rnd(-0.05, 0.05),
        dx * sp + rnd(-spread, spread) * 0.5,
        dy * sp + rnd(0.4, isHeadshot ? 4.6 : 2.6),
        dz * sp + rnd(-spread, spread) * 0.5,
        rnd(0.7, 1.5),
        rnd(0.022, isHeadshot ? 0.075 : 0.055),
      );
    }

    const mist = isHeadshot ? 5 : 2;
    for (let i = 0; i < mist; i++) {
      const sp = rnd(0.4, 1.8);
      this.smoke.spawn(
        pos.x + dx * 0.08, pos.y, pos.z + dz * 0.08,
        dx * sp + rnd(-0.5, 0.5), rnd(0.1, 0.8), dz * sp + rnd(-0.5, 0.5),
        rnd(0.4, isHeadshot ? 1.0 : 0.7),
        rnd(0.12, 0.25), isHeadshot ? rnd(1.0, 1.7) : rnd(0.5, 0.9),
        0.3, 0.012, 0.012,
        isHeadshot ? 0.75 : 0.55,
        2.2, -0.6,
      );
    }
  }

  /** Bouncing hot sparks + dust puff for world impacts. */
  spawnImpactSparks(pos, normal) {
    if (!pos) return;
    let nx = 0, ny = 1, nz = 0;
    if (normal) {
      const l = Math.hypot(normal.x, normal.y, normal.z) || 1;
      nx = normal.x / l; ny = normal.y / l; nz = normal.z / l;
    }
    const ox = pos.x + nx * 0.03, oy = pos.y + ny * 0.03, oz = pos.z + nz * 0.03;

    const count = 9 + ((Math.random() * 5) | 0);
    for (let i = 0; i < count; i++) {
      randomHemisphere(_n, nx, ny, nz);
      const sp = rnd(2, 8.5);
      const heat = Math.random();
      this.sparks.spawn(
        ox, oy, oz,
        (_n.x * 0.75 + nx * 0.5) * sp, (_n.y * 0.75 + ny * 0.5) * sp + 0.8, (_n.z * 0.75 + nz * 0.5) * sp,
        rnd(0.22, 0.75),
        rnd(0.008, 0.02),
        4.2, 1.6 + heat * 1.6, 0.25 + heat * 0.6,
      );
    }

    // concrete / metal dust
    for (let i = 0; i < 2; i++) {
      const sp = rnd(0.4, 1.3);
      this.smoke.spawn(
        ox, oy, oz,
        nx * sp + rnd(-0.25, 0.25), ny * sp + rnd(0, 0.35), nz * sp + rnd(-0.25, 0.25),
        rnd(0.5, 0.95), 0.12, rnd(0.55, 0.95),
        0.3, 0.285, 0.265, 0.34, 2.4, 0.25,
      );
    }

    // hot impact flash
    this.glow.spawn(ox, oy, oz, 0, 0, 0, 0.09, 0.22, 0.5, 2.6, 1.7, 0.6, 0.9, 0, 0);
  }

  /** Fast travelling tracer streak from `start` to `end`. */
  spawnBulletTracer(start, end) {
    if (!start || !end) return;
    const dx = end.x - start.x, dy = end.y - start.y, dz = end.z - start.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.4) return;

    let i;
    if (this.tracerCount < MAX_TRACERS) {
      i = this.tracerCount++;
    } else {
      i = this.tracerCursor;
      this.tracerCursor = (this.tracerCursor + 1) % MAX_TRACERS;
    }
    const d = this.tracerData;
    const o = i * TRACER_STRIDE;
    d[o] = start.x; d[o + 1] = start.y; d[o + 2] = start.z;
    d[o + 3] = dx / dist; d[o + 4] = dy / dist; d[o + 5] = dz / dist;
    d[o + 6] = dist; d[o + 7] = 0;
  }

  /** Glossy wet blood pool on the asphalt (ring-buffer recycled, max 48). */
  spawnBloodDecal(pos) {
    if (!pos) return;
    this._addDecal(pos.x + rnd(-0.15, 0.15), pos.z + rnd(-0.15, 0.15), rnd(0.75, 1.7));
  }

  /** Frag blast: light flash, shockwave, fireball, smoke column, sparks. */
  spawnExplosion(pos) {
    if (!pos) return;
    const x = pos.x, z = pos.z;
    const y = Math.max(pos.y, GROUND_Y);

    this.blastLight.position.set(x, y + 1.1, z);
    this.blast.t = 0; this.blast.dur = 0.42; this.blast.peak = 1400;

    // shockwave ring (explicitly re-tinted warm: the pool is shared with build / core pulses)
    this._ring(x, GROUND_Y + 0.06, z, 9.5, 0.48, RING_R, RING_G, RING_B);

    // scorch flash on the ground
    this._groundGlow(x, z, 3, 10, 0.55, 3.2, 1.5, 0.45, 0.9, 0);

    // white-hot core + rolling fireball
    this.glow.spawn(x, y + 0.5, z, 0, 0, 0, 0.2, 1.4, 5.5, 4.5, 3.8, 2.6, 1, 0, 0);
    for (let i = 0; i < 7; i++) {
      randomHemisphere(_n, 0, 1, 0);
      const sp = rnd(1.5, 5);
      this.glow.spawn(
        x + _n.x * 0.4, y + 0.4 + _n.y * 0.5, z + _n.z * 0.4,
        _n.x * sp, _n.y * sp + 1, _n.z * sp,
        rnd(0.32, 0.62), rnd(0.9, 1.6), rnd(3, 5),
        3.4, rnd(1.1, 1.8), 0.3, 0.95, 2.5, 1.5,
      );
    }

    // billowing smoke
    for (let i = 0; i < 10; i++) {
      randomHemisphere(_n, 0, 1, 0);
      const sp = rnd(1, 4.2);
      const shade = rnd(0.07, 0.16);
      this.smoke.spawn(
        x + _n.x * 0.5, y + 0.3 + _n.y * 0.6, z + _n.z * 0.5,
        _n.x * sp, _n.y * sp * 0.7 + 0.8, _n.z * sp,
        rnd(2.2, 3.8), rnd(1.1, 1.8), rnd(3.6, 5.6),
        shade, shade * 0.95, shade * 0.9, rnd(0.5, 0.72), 1.5, rnd(0.5, 1.2),
      );
    }

    // flying hot sparks / shrapnel
    for (let i = 0; i < 54; i++) {
      randomHemisphere(_n, 0, 1, 0);
      const sp = rnd(5, 19);
      const heat = Math.random();
      this.sparks.spawn(
        x, y + 0.25, z,
        _n.x * sp, _n.y * sp * 0.85 + 2, _n.z * sp,
        rnd(0.5, 1.5), rnd(0.014, 0.034),
        4.6, 1.5 + heat * 1.8, 0.2 + heat * 0.7,
      );
    }
  }

  /** Spitter bile impact: glowing droplets, fading puddle glow, brief green light. */
  spawnAcidSplash(pos) {
    if (!pos) return;
    const x = pos.x, z = pos.z;
    const y = Math.max(pos.y, GROUND_Y + 0.02);

    for (let i = 0; i < 18; i++) {
      randomHemisphere(_n, 0, 1, 0);
      const sp = rnd(1.5, 5.2);
      this.acid.spawn(
        x, y + 0.05, z,
        _n.x * sp, _n.y * sp + 1.2, _n.z * sp,
        rnd(0.5, 1.1), rnd(0.03, 0.085),
        rnd(0.5, 0.9), rnd(2.4, 3.4), rnd(0.15, 0.4),
      );
    }

    // toxic vapour
    for (let i = 0; i < 3; i++) {
      this.glow.spawn(
        x + rnd(-0.3, 0.3), y + 0.15, z + rnd(-0.3, 0.3),
        rnd(-0.4, 0.4), rnd(0.3, 0.9), rnd(-0.4, 0.4),
        rnd(0.7, 1.3), 0.4, rnd(1.3, 2.1),
        0.3, 1.5, 0.15, 0.5, 1.6, 0.4,
      );
    }

    // lingering puddle glow (only when the splash is near the ground)
    if (y < 1.2) this._groundGlow(x, z, 0.8, rnd(2.4, 3.1), 3.2, 0.35, 2.1, 0.18, 0.85, 1);

    this.acidLight.position.set(x, y + 0.45, z);
    this.acidFlash.t = 0; this.acidFlash.dur = 1.3; this.acidFlash.peak = 38;
  }

  // -------------------------------------------------------------------------------------------
  // Tower defense
  // -------------------------------------------------------------------------------------------

  /** Tesla bolt: jagged flickering arc, sparks at the target, brief cyan light. */
  spawnLightningArc(from, to, colorHex = 0x55eeff) {
    if (!from || !to) return;

    const arcs = this.arcs;
    let b = null;
    for (let k = 0; k < MAX_ARCS; k++) {
      const cand = arcs[this.arcCursor];
      this.arcCursor = (this.arcCursor + 1) % MAX_ARCS;
      if (!cand.active) { b = cand; break; }
    }
    if (!b) {
      b = arcs[this.arcCursor];
      this.arcCursor = (this.arcCursor + 1) % MAX_ARCS;
    } else {
      this.arcsLive++;
    }

    b.active = true;
    b.t = 0; b.dur = ARC_DUR; b.rejit = ARC_REJITTER;
    b.fx = from.x; b.fy = from.y; b.fz = from.z;
    b.tx = to.x; b.ty = to.y; b.tz = to.z;
    b.mat.color.set(colorHex).multiplyScalar(2.6);
    b.mat.opacity = 1;
    this._jitterArc(b);
    b.line.visible = true;

    // sparks thrown off the strike point
    _col.set(colorHex);
    for (let i = 0; i < 3; i++) {
      randomHemisphere(_n, 0, 1, 0);
      const sp = rnd(2, 6);
      this.sparks.spawn(
        to.x, to.y, to.z,
        _n.x * sp, _n.y * sp + 1, _n.z * sp,
        rnd(0.18, 0.45), rnd(0.01, 0.022),
        0.6 + _col.r * 4, 0.6 + _col.g * 4, 0.6 + _col.b * 4,
      );
    }

    // strike flash
    this.glow.spawn(to.x, to.y, to.z, 0, 0, 0, 0.1, 0.3, 0.9, _col.r * 3, _col.g * 3, _col.b * 3, 0.9, 0, 0);

    // light sits most of the way toward the target so it reads on the victim
    this.teslaLight.color.set(colorHex);
    this.teslaLight.position.set(
      from.x + (to.x - from.x) * 0.75,
      from.y + (to.y - from.y) * 0.75 + 0.2,
      from.z + (to.z - from.z) * 0.75,
    );
    this.teslaFlash.t = 0; this.teslaFlash.dur = 0.14; this.teslaFlash.peak = 32;
  }

  /** Flamethrower burst: a widening, rising cone of fire along `dir`, with smoke and embers. */
  spawnFlameJet(origin, dir, range = 10) {
    if (!origin || !dir) return;
    const l = Math.hypot(dir.x, dir.y, dir.z);
    if (l < 0.0001) return;
    const dx = dir.x / l, dy = dir.y / l, dz = dir.z / l;
    const R = range > 0 ? range : 10;

    // fire: starts tight and white-hot at the nozzle, billows out to deep orange at the tip
    for (let i = 0; i < 7; i++) {
      const f = (i + Math.random()) / 7;
      const start = R * f * 0.45;
      const sp = R * rnd(1.2, 1.9) * (1 - f * 0.4);
      const cone = (0.25 + f * 1.1) * R * 0.09;
      this.glow.spawn(
        origin.x + dx * start, origin.y + dy * start, origin.z + dz * start,
        dx * sp + rnd(-cone, cone), dy * sp + rnd(-cone, cone) * 0.6, dz * sp + rnd(-cone, cone),
        rnd(0.3, 0.5),
        0.22 + f * R * 0.05, 0.6 + f * R * 0.17,
        3.6, 2.1 - f * 1.1, 0.55 - f * 0.4,
        0.85, 2.2, 1.2 + f * 1.8,
      );
    }

    // dark smoke peeling off the far half of the jet
    for (let i = 0; i < 2; i++) {
      const d = R * rnd(0.55, 0.9);
      const shade = rnd(0.05, 0.11);
      this.smoke.spawn(
        origin.x + dx * d + rnd(-0.3, 0.3), origin.y + dy * d + rnd(0.1, 0.5), origin.z + dz * d + rnd(-0.3, 0.3),
        dx * rnd(0.5, 1.5), rnd(0.4, 1), dz * rnd(0.5, 1.5),
        rnd(1.1, 1.8), rnd(0.5, 0.8), rnd(1.6, 2.5),
        shade, shade * 0.95, shade * 0.9, rnd(0.3, 0.45), 1.4, rnd(0.9, 1.6),
      );
    }

    // embers
    for (let i = 0; i < 4; i++) {
      const sp = R * rnd(0.8, 1.6);
      const heat = Math.random();
      this.sparks.spawn(
        origin.x + dx * 0.3, origin.y + dy * 0.3, origin.z + dz * 0.3,
        dx * sp + rnd(-1.2, 1.2), dy * sp + rnd(1, 3.5), dz * sp + rnd(-1.2, 1.2),
        rnd(0.4, 0.9), rnd(0.01, 0.022),
        4.4, 1.4 + heat * 1.2, 0.2 + heat * 0.3,
      );
    }
  }

  /** Turret placed / upgraded: tinted ground ring, rising sparks, soft ground flash. */
  spawnBuildBurst(pos, colorHex = 0x3cff9a) {
    if (!pos) return;
    const x = pos.x, z = pos.z;
    const y = Math.max(pos.y, GROUND_Y);
    _col.set(colorHex);
    const r = _col.r, g = _col.g, b = _col.b;

    this._ring(x, y + 0.06, z, 3.4, 0.5, r * 2.4, g * 2.4, b * 2.4, 0.8);
    this._groundGlow(x, z, 0.8, 3.4, 0.45, r * 1.6, g * 1.6, b * 1.6, 0.45, 0);

    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + rnd(-0.2, 0.2);
      const rad = rnd(0.35, 0.8);
      const ca = Math.cos(a), sa = Math.sin(a);
      this.sparks.spawn(
        x + ca * rad, y + rnd(0.05, 0.3), z + sa * rad,
        ca * rnd(0.2, 1.1), rnd(4, 8), sa * rnd(0.2, 1.1),
        rnd(0.5, 1), rnd(0.012, 0.026),
        0.5 + r * 4, 0.5 + g * 4, 0.5 + b * 4,
      );
    }
  }

  /** Core shield pulse: double ground shockwave + radial sparks. Crimson when taking damage. */
  spawnCorePulse(pos, isDamage = false) {
    if (!pos) return;
    const x = pos.x, z = pos.z;
    const y = Math.max(pos.y, GROUND_Y);
    const cy = pos.y + 1.4;
    _col.set(isDamage ? 0xff3528 : 0x38d8ff);
    const r = _col.r, g = _col.g, b = _col.b;

    // two staggered rings read as a pulse rather than a single blast
    const radius = isDamage ? 5.5 : 7;
    this._ring(x, y + 0.06, z, radius, 0.6, r * 2.6, g * 2.6, b * 2.6, 0.85);
    this._ring(x, y + 0.07, z, radius * 0.72, 0.6, r * 2.6, g * 2.6, b * 2.6, 0.6, 0.14);
    this._groundGlow(x, z, 1.2, radius * 1.2, 0.6, r * 1.8, g * 1.8, b * 1.8, 0.55, 0);

    // core flash
    this.glow.spawn(x, cy, z, 0, 0, 0, 0.28, 0.8, isDamage ? 3.4 : 2.6, r * 3, g * 3, b * 3, 0.8, 0, 0);

    // radial spark burst around the core
    const count = isDamage ? 26 : 16;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rnd(-0.15, 0.15);
      const sp = isDamage ? rnd(4, 10) : rnd(3, 6.5);
      const ca = Math.cos(a), sa = Math.sin(a);
      this.sparks.spawn(
        x + ca * 0.5, cy + rnd(-0.3, 0.3), z + sa * 0.5,
        ca * sp, rnd(0.5, isDamage ? 4.5 : 3), sa * sp,
        rnd(0.4, 0.95), rnd(0.012, 0.028),
        0.5 + r * 4, 0.5 + g * 4, 0.5 + b * 4,
      );
    }
  }

  // -------------------------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------------------------

  /**
   * Arms the next pooled shockwave ring. Colour is always written, so a ring last used for a
   * tinted build / core pulse never leaks its tint into the next explosion.
   */
  _ring(x, y, z, radius, dur, r, g, b, opacity = 0.85, delay = 0) {
    const ring = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % this.rings.length;
    ring.active = true; ring.t = -delay; ring.dur = dur; ring.radius = radius; ring.op = opacity;
    ring.mat.color.setRGB(r, g, b);
    ring.mat.opacity = delay > 0 ? 0 : opacity;
    ring.mesh.position.set(x, y, z);
    ring.mesh.scale.setScalar(0.4);
    ring.mesh.visible = !(delay > 0);
  }

  /** Rewrites a bolt's 7 vertices: straight from->to with perpendicular jitter on the interior. */
  _jitterArc(b) {
    const arr = b.arr;
    const dx = b.tx - b.fx, dy = b.ty - b.fy, dz = b.tz - b.fz;
    const len = Math.hypot(dx, dy, dz);
    if (len > 0.0001) _dir.set(dx / len, dy / len, dz / len);
    else _dir.set(0, 1, 0);
    _perpA.crossVectors(_dir, UP);
    if (_perpA.lengthSq() < 0.0001) _perpA.set(1, 0, 0);
    else _perpA.normalize();
    _perpB.crossVectors(_dir, _perpA);

    const ampl = Math.min(0.85, 0.1 + len * 0.07);
    const last = ARC_VERTS - 1;
    for (let i = 0; i < ARC_VERTS; i++) {
      const t = i / last;
      let x = b.fx + dx * t, y = b.fy + dy * t, z = b.fz + dz * t;
      if (i > 0 && i < last) {
        const env = ampl * (0.45 + 0.55 * Math.sin(t * Math.PI));
        const ja = rnd(-1, 1) * env, jb = rnd(-1, 1) * env;
        x += _perpA.x * ja + _perpB.x * jb;
        y += _perpA.y * ja + _perpB.y * jb;
        z += _perpA.z * ja + _perpB.z * jb;
      }
      const o = i * 3;
      arr[o] = x; arr[o + 1] = y; arr[o + 2] = z;
    }
    b.attr.needsUpdate = true;
  }

  _updateArcs(dt) {
    if (this.arcsLive === 0) return;
    const arcs = this.arcs;
    for (let i = 0; i < MAX_ARCS; i++) {
      const b = arcs[i];
      if (!b.active) continue;
      b.t += dt;
      const t = b.t / b.dur;
      if (t >= 1) {
        b.active = false;
        b.line.visible = false;
        this.arcsLive--;
        continue;
      }
      // the bolt re-forks a few times over its life, with an unstable brightness
      b.rejit -= dt;
      if (b.rejit <= 0) {
        b.rejit = ARC_REJITTER;
        this._jitterArc(b);
      }
      b.mat.opacity = (1 - t * t) * (0.55 + 0.45 * Math.random());
    }
  }

  _addDecal(x, z, size) {
    const i = this.decalCursor;
    this.decalCursor = (this.decalCursor + 1) % MAX_DECALS;
    const d = this.decalData;
    const o = i * DECAL_STRIDE;
    if (d[o + 3] === 0) this.decalsLive++;
    d[o] = x; d[o + 1] = z;
    d[o + 2] = Math.random() * Math.PI * 2;
    d[o + 3] = size;
    d[o + 4] = 0;
    d[o + 5] = rnd(55, 80);
    this.decalMesh.visible = true;
  }

  _groundGlow(x, z, s0, s1, dur, r, g, b, opacity, pulse) {
    const it = this.groundGlows[this.glowCursor];
    this.glowCursor = (this.glowCursor + 1) % this.groundGlows.length;
    it.active = true; it.t = 0; it.dur = dur; it.op = opacity;
    it.s0 = s0; it.s1 = s1; it.pulse = pulse;
    it.mat.color.setRGB(r, g, b);
    it.mat.opacity = opacity;
    it.mesh.position.set(x, GROUND_Y + 0.03 + this.glowCursor * 0.002, z);
    it.mesh.rotation.y = Math.random() * Math.PI * 2;
    it.mesh.scale.set(s0, 1, s0);
    it.mesh.visible = true;
  }

  _updateTracers(dt) {
    let n = this.tracerCount;
    if (n === 0 && this._tracersDrawn === 0) return;
    const d = this.tracerData;
    const arr = this.tracerMesh.instanceMatrix.array;

    let i = 0;
    while (i < n) {
      const o = i * TRACER_STRIDE;
      const t = d[o + 7] + dt;
      const dist = d[o + 6];
      const travelled = t * TRACER_SPEED;
      const tail = Math.max(0, travelled - TRACER_LEN);
      if (tail >= dist) {
        n--;
        if (i !== n) d.copyWithin(o, n * TRACER_STRIDE, n * TRACER_STRIDE + TRACER_STRIDE);
        continue;
      }
      d[o + 7] = t;
      const head = Math.min(dist, Math.max(travelled, 0.6));
      const len = Math.max(0.05, head - tail);
      const mid = (head + tail) * 0.5;
      _dir.set(d[o + 3], d[o + 4], d[o + 5]);
      _pos.set(d[o] + _dir.x * mid, d[o + 1] + _dir.y * mid, d[o + 2] + _dir.z * mid);
      _quat.setFromUnitVectors(UP, _dir);
      const w = 0.026 * Math.max(0.35, 1 - tail / dist);
      _scl.set(w, len, w);
      _mat.compose(_pos, _quat, _scl);
      _mat.toArray(arr, i * 16);
      i++;
    }

    if (n < this._tracersDrawn) arr.fill(0, n * 16, this._tracersDrawn * 16);
    this._tracersDrawn = n;
    this.tracerCount = n;
    this.tracerMesh.instanceMatrix.needsUpdate = true;
    this.tracerMesh.visible = n > 0;
  }

  _updateDecals(dt) {
    if (this.decalsLive === 0) return;
    const d = this.decalData;
    const arr = this.decalMesh.instanceMatrix.array;
    let dirty = false;

    for (let i = 0; i < MAX_DECALS; i++) {
      const o = i * DECAL_STRIDE;
      const size = d[o + 3];
      if (size === 0) continue;
      const prev = d[o + 4];
      const age = prev + dt;
      const life = d[o + 5];
      d[o + 4] = age;

      if (age >= life) {
        d[o + 3] = 0;
        this.decalsLive--;
        arr.fill(0, i * 16, i * 16 + 16);
        dirty = true;
        continue;
      }
      // only rewrite while pooling outward or drying up
      if (prev > DECAL_GROW && age < life - DECAL_FADE) continue;

      let k = 1;
      if (age < DECAL_GROW) {
        const g = age / DECAL_GROW;
        k = 0.3 + 0.7 * (1 - (1 - g) * (1 - g));
      } else if (age > life - DECAL_FADE) {
        k = Math.max(0.001, (life - age) / DECAL_FADE);
      }
      const s = size * k;
      _pos.set(d[o], GROUND_Y + i * 0.0006, d[o + 1]);
      _quat.setFromAxisAngle(UP, d[o + 2]);
      _scl.set(s, 1, s);
      _mat.compose(_pos, _quat, _scl);
      _mat.toArray(arr, i * 16);
      dirty = true;
    }

    if (dirty) this.decalMesh.instanceMatrix.needsUpdate = true;
    if (this.decalsLive === 0) this.decalMesh.visible = false;
  }

  _updateLight(light, st, dt) {
    if (st.t >= st.dur) {
      if (light.intensity !== 0) light.intensity = 0;
      return;
    }
    st.t += dt;
    const k = Math.max(0, 1 - st.t / st.dur);
    light.intensity = st.peak * k * k;
  }

  // -------------------------------------------------------------------------------------------
  // Frame update / reset
  // -------------------------------------------------------------------------------------------

  update(dt) {
    if (!(dt > 0)) return;
    if (dt > 0.1) dt = 0.1;

    this.blood.update(dt);
    this.sparks.update(dt);
    this.acid.update(dt);
    this.smoke.update(dt);
    this.glow.update(dt);
    this._updateTracers(dt);
    this._updateDecals(dt);

    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (!r.active) continue;
      r.t += dt;
      if (r.t < 0) continue; // delayed second pulse, still hidden
      const t = r.t / r.dur;
      if (t >= 1) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      r.mesh.visible = true;
      const e = 1 - (1 - t) * (1 - t) * (1 - t);
      r.mesh.scale.setScalar(0.4 + (r.radius - 0.4) * e);
      r.mat.opacity = (1 - t) * (1 - t) * r.op;
    }

    this._updateArcs(dt);

    for (let i = 0; i < this.groundGlows.length; i++) {
      const g = this.groundGlows[i];
      if (!g.active) continue;
      g.t += dt;
      const t = g.t / g.dur;
      if (t >= 1) {
        g.active = false;
        g.mesh.visible = false;
        continue;
      }
      const e = 1 - (1 - t) * (1 - t);
      const s = g.s0 + (g.s1 - g.s0) * Math.min(1, e * 1.6);
      g.mesh.scale.set(s, 1, s);
      const pulse = g.pulse ? 0.82 + 0.18 * Math.sin(g.t * 9) : 1;
      g.mat.opacity = g.op * (1 - t) * (1 - t * 0.4) * pulse;
    }

    this._updateLight(this.blastLight, this.blast, dt);
    this._updateLight(this.acidLight, this.acidFlash, dt);
    this._updateLight(this.teslaLight, this.teslaFlash, dt);
  }

  reset() {
    this.blood.clear();
    this.sparks.clear();
    this.acid.clear();
    this.smoke.clear();
    this.glow.clear();

    this.tracerCount = 0;
    this.tracerCursor = 0;
    this._tracersDrawn = 0;
    this.tracerMesh.instanceMatrix.array.fill(0);
    this.tracerMesh.instanceMatrix.needsUpdate = true;
    this.tracerMesh.visible = false;

    this.decalData.fill(0);
    this.decalCursor = 0;
    this.decalsLive = 0;
    this.decalMesh.instanceMatrix.array.fill(0);
    this.decalMesh.instanceMatrix.needsUpdate = true;
    this.decalMesh.visible = false;

    for (let i = 0; i < this.rings.length; i++) {
      this.rings[i].active = false;
      this.rings[i].mesh.visible = false;
    }
    for (let i = 0; i < this.groundGlows.length; i++) {
      this.groundGlows[i].active = false;
      this.groundGlows[i].mesh.visible = false;
    }

    this.blast.t = this.blast.dur;
    this.acidFlash.t = this.acidFlash.dur;
    this.blastLight.intensity = 0;
    this.acidLight.intensity = 0;

    for (let i = 0; i < MAX_ARCS; i++) {
      this.arcs[i].active = false;
      this.arcs[i].line.visible = false;
    }
    this.arcCursor = 0;
    this.arcsLive = 0;
    this.teslaFlash.t = this.teslaFlash.dur;
    this.teslaLight.intensity = 0;
  }
}
