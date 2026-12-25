import * as THREE from 'three/webgpu';
import { normalView, positionViewDirection, dot, abs, pow, uv, smoothstep, float, color, uniform } from 'three/tsl';

// ── tuning ────────────────────────────────────────────────────────────────
const STAND_EYE = 1.68;
const CROUCH_EYE = 1.05;
const DEAD_EYE = 0.32;
const PLAYER_RADIUS = 0.42;
const ARENA_LIMIT = 35.0; // fallback half-extent when env.arenaLimit is not provided (80 m sector)
const SPAWN_X = 0;
const SPAWN_Z = 24.5; // south end of the boulevard, looking north (-Z) across the Power Core (0, 0, 14) to the gantry / viaduct
const ARMOR_MAX = 100;
const ARMOR_ABSORB = 0.65; // share of incoming damage soaked by kevlar while any armor remains
const WEAPON_SLOT_KEYS = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3, Digit5: 4, Digit6: 5 };

const WALK_SPEED = 4.6;
const SPRINT_SPEED = 7.4;
const CROUCH_SPEED = 2.3;
const ADS_SPEED = 2.8;
const GROUND_ACCEL = 11;
const GROUND_FRICTION = 9;
const AIR_ACCEL = 2.2;
const JUMP_SPEED = 5.8;
const GRAVITY = 18.5;

const STAMINA_MAX = 100;
const STAMINA_DRAIN = 17;
const STAMINA_REGEN = 15;
const STAMINA_REGEN_DELAY = 0.8;
const STAMINA_JUMP_COST = 7;

const LOOK_BASE = 0.0022; // radians per mouse pixel at sensitivity 1.0
const PITCH_LIMIT = 1.5;

const FLASH_INTENSITY = 88; // ~48% lower peak: close targets keep albedo/normal detail
const FLASH_DISTANCE = 58;
const FLASH_ANGLE = 0.46;
const FLASH_PENUMBRA = 0.6;
const FLASH_COLOR = 0xfff1dc; // warm-white tactical LED
const FLASH_CONE_LENGTH = 11;
const FLASH_CONE_OPACITY = 0.09;

const _offset = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _down = new THREE.Vector3(0, -1, 0);

const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const noise1 = (x) => (Math.sin(x) + Math.sin(x * 2.17 + 1.7) * 0.5 + Math.sin(x * 4.31 + 0.4) * 0.25) / 1.75;

export class PlayerController {
  constructor(camera, domElement, scene, textures, sound) {
    this.camera = camera;
    this.domElement = domElement;
    this.scene = scene;
    this.sound = sound || null;

    // public state
    this.position = new THREE.Vector3(SPAWN_X, STAND_EYE, SPAWN_Z); // eye position (no bob / shake)
    this.velocity = new THREE.Vector3();
    this.yaw = 0; // 0 = facing north (-Z)
    this.pitch = 0;
    this.maxHealth = 100;
    this.health = this.maxHealth;
    this.maxArmor = ARMOR_MAX;
    this.armor = 0;
    this.stamina = STAMINA_MAX;
    this.isDead = false;
    this.isLocked = false;
    this.isAds = false;
    this.isFiring = false;
    this.isSprinting = false;
    this.isCrouching = false;
    this.isGrounded = true;
    this.flashlightOn = false;
    this.sensitivity = 1;
    this.weaponIndex = 0;
    this.flashlightIntensity = FLASH_INTENSITY;

    // callback hooks (set by main.js)
    this.onWeaponSwitch = null; // (index: 0..5)
    this.onWeaponCycle = null; // (dir: +1 next | -1 previous) — mouse wheel
    this.weapons = null; // optional WeaponSystem; wheel falls back to weapons.cycleWeapon(dir)
    this.onReload = null;
    this.onThrowFrag = null;
    this.onThrowFlare = null;
    this.onPauseToggle = null;

    // internals
    this._keys = new Set();
    this._feet = new THREE.Vector3(SPAWN_X, 0, SPAWN_Z);
    this._velY = 0;
    this._eye = STAND_EYE;
    this._jumpBuffer = 0;
    this._exhausted = false;
    this._staminaDelay = 0;
    this._lookAccX = 0;
    this._lookAccY = 0;
    this._bobPhase = 0;
    this._bobAmp = 0;
    this._dip = 0;
    this._dipVel = 0;
    this._lean = 0;
    this._deathRoll = 0;
    this._recoilP = 0;
    this._recoilY = 0;
    this._recoilTargetP = 0;
    this._recoilTargetY = 0;
    this._trauma = 0;
    this._shakeSeed = Math.random() * 100;
    this._baseFov = camera.fov;
    this._fov = camera.fov;
    this._expectUnlock = false;
    this._lastPauseAt = -1e9;
    this._lastWheelAt = -1e9;

    camera.rotation.order = 'YXZ';
    if (!camera.parent) scene.add(camera); // so camera-attached viewmodels render

    this._buildFlashlight(textures);
    this._bindEvents();
    this._applyCamera(0);
    this._updateFlashlight(1 / 60, true);
  }

  // ───────────────────────────────────────────────────────────── flashlight

  _buildFlashlight(textures) {
    const light = new THREE.SpotLight(FLASH_COLOR, this.flashlightIntensity, FLASH_DISTANCE, FLASH_ANGLE, FLASH_PENUMBRA, 2);
    light.castShadow = false; // keeps the scene inside the 3-shadow-light budget
    if (textures && textures.flashlightCookie) light.map = textures.flashlightCookie;
    this.scene.add(light);
    this.scene.add(light.target);
    this.flashlight = light;

    // Subtle additive volumetric beam: open cone, apex at the lens, fading with length.
    const radius = Math.tan(FLASH_ANGLE * 0.8) * FLASH_CONE_LENGTH;
    const geo = new THREE.ConeGeometry(radius, FLASH_CONE_LENGTH, 40, 1, true);
    geo.translate(0, -FLASH_CONE_LENGTH / 2, 0); // apex at origin, beam along -Y
    // Soft Fresnel shaft: no hard silhouette, fades in past the lens and out along its length.
    // The beam is always seen from just behind its apex, where N·V tops out near sin(half-angle),
    // so it is renormalised to 0..1 before the edge-fade power.
    const ndotv = abs(dot(normalView, positionViewDirection)).mul(float(2.6)).min(float(1.0));
    const edgeFade = pow(ndotv, float(2.4));
    const vFade = smoothstep(float(0.0), float(0.45), uv().y).mul(
      smoothstep(float(0.82), float(1.0), uv().y).oneMinus(),
    );
    this._coneOpacity = uniform(FLASH_CONE_OPACITY);
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.colorNode = color(0xf3ecdf);
    mat.opacityNode = edgeFade.mul(vFade).mul(this._coneOpacity);
    mat.transparent = true;
    mat.depthWrite = false;
    mat.blending = THREE.AdditiveBlending;
    mat.side = THREE.FrontSide;
    mat.fog = false;
    const cone = new THREE.Mesh(geo, mat);
    cone.frustumCulled = false;
    cone.renderOrder = 20;
    cone.raycast = () => {};
    this.scene.add(cone);
    this.flashlightCone = cone;

    this._aimYaw = this.yaw;
    this._aimPitch = this.pitch;
    this._aimYawVel = 0;
    this._aimPitchVel = 0;
    this._flashLevel = this.flashlightOn ? 1 : 0;
    this._flicker = 0;
    this._flickerTick = 0;
    this._flickerMul = 1;
  }

  setFlashlight(on) {
    on = !!on;
    if (on === this.flashlightOn) return;
    this.flashlightOn = on;
    this.sound?.playFlashlightClick?.();
  }

  toggleFlashlight() {
    this.setFlashlight(!this.flashlightOn);
  }

  _updateFlashlight(dt, snap = false) {
    const cam = this.camera;
    const camYaw = cam.rotation.y;
    const camPitch = cam.rotation.x;

    if (snap) {
      this._aimYaw = camYaw;
      this._aimPitch = camPitch;
      this._aimYawVel = 0;
      this._aimPitchVel = 0;
      this._flashLevel = this.flashlightOn ? 1 : 0;
    } else {
      // slightly under-damped spring: the beam trails the view and settles with a small overshoot
      const K = 190;
      const C = 21;
      this._aimYawVel += ((camYaw - this._aimYaw) * K - this._aimYawVel * C) * dt;
      this._aimPitchVel += ((camPitch - this._aimPitch) * K - this._aimPitchVel * C) * dt;
      this._aimYaw += this._aimYawVel * dt;
      this._aimPitch += this._aimPitchVel * dt;
      this._flashLevel += ((this.flashlightOn ? 1 : 0) - this._flashLevel) * damp(28, dt);
    }

    // damage flicker: stuttering dropouts that fade as the hit wears off
    let mul = 1;
    if (this._flicker > 0) {
      this._flicker -= dt;
      this._flickerTick -= dt;
      if (this._flickerTick <= 0) {
        this._flickerMul = Math.random() < 0.38 ? rand01(0.04, 0.2) : rand01(0.55, 1);
        this._flickerTick = 0.02 + Math.random() * 0.05;
      }
      mul = this._flickerMul;
    }

    const cp = Math.cos(this._aimPitch);
    _dir.set(-Math.sin(this._aimYaw) * cp, Math.sin(this._aimPitch), -Math.cos(this._aimYaw) * cp).normalize();

    // weapon-mounted, but emitted well ahead of the viewmodel so the beam never
    // lights the player's own support hand or rifle rail at point-blank range
    _offset.set(0.2, -0.15, -0.75).applyQuaternion(cam.quaternion);
    const light = this.flashlight;
    light.position.copy(cam.position).add(_offset);
    light.target.position.copy(light.position).addScaledVector(_dir, 20);
    light.target.updateMatrixWorld();

    const level = this._flashLevel * mul;
    light.intensity = this.flashlightIntensity * level;
    light.visible = this._flashLevel > 0.01;

    const cone = this.flashlightCone;
    cone.visible = light.visible;
    cone.position.copy(light.position);
    cone.quaternion.setFromUnitVectors(_down, _dir);
    this._coneOpacity.value = FLASH_CONE_OPACITY * level;
  }

  // ───────────────────────────────────────────────────────────────── input

  _bindEvents() {
    const gameplay = () => this.isLocked && !this.isDead;

    this._onKeyDown = (e) => {
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (!e.repeat) this._firePause();
        return;
      }
      if (!this.isLocked) return;
      if (e.code === 'Space' || e.code === 'Tab' || e.code.startsWith('Arrow')) e.preventDefault();
      this._keys.add(e.code);
      if (e.repeat || this.isDead) return;
      const slot = WEAPON_SLOT_KEYS[e.code];
      if (slot !== undefined) {
        this._switchWeapon(slot);
        return;
      }
      switch (e.code) {
        case 'Space': this._jumpBuffer = 0.14; break;
        case 'KeyR': this.onReload?.(); break;
        case 'KeyF': this.toggleFlashlight(); break;
        case 'KeyG': this.onThrowFrag?.(); break;
        case 'KeyQ': this.onThrowFlare?.(); break;
        default: break;
      }
    };
    this._onKeyUp = (e) => this._keys.delete(e.code);

    this._onMouseMove = (e) => {
      if (!gameplay()) return;
      const mx = e.movementX || 0;
      const my = e.movementY || 0;
      if (Math.abs(mx) > 500 || Math.abs(my) > 500) return; // discard pointer-lock warp spikes
      const s = LOOK_BASE * this.sensitivity * (this.isAds ? 0.6 : 1);
      const dYaw = -mx * s;
      const dPitch = -my * s;
      this.yaw += dYaw;
      this.pitch = THREE.MathUtils.clamp(this.pitch + dPitch, -PITCH_LIMIT, PITCH_LIMIT);
      this._lookAccX += dYaw;
      this._lookAccY += dPitch;
    };

    this._onMouseDown = (e) => {
      if (!gameplay()) return;
      if (e.button === 0) this.isFiring = true;
      else if (e.button === 2) this.isAds = true;
    };
    this._onMouseUp = (e) => {
      if (e.button === 0) this.isFiring = false;
      else if (e.button === 2) this.isAds = false;
    };

    this._onWheel = (e) => {
      if (!gameplay()) return;
      e.preventDefault();
      const now = performance.now();
      if (now - this._lastWheelAt < 140 || e.deltaY === 0) return;
      this._lastWheelAt = now;
      // Cycling skips locked slots, so ownership lives in the WeaponSystem.
      const dir = e.deltaY > 0 ? 1 : -1;
      if (this.onWeaponCycle) this.onWeaponCycle(dir);
      else this.weapons?.cycleWeapon?.(dir);
    };

    this._onContextMenu = (e) => e.preventDefault();

    this._onLockChange = () => {
      const wasLocked = this.isLocked;
      this.isLocked = document.pointerLockElement === this.domElement;
      if (this.isLocked) return;
      this._clearInput();
      // Browser swallowed Esc (or focus was lost): treat it as a pause request.
      if (wasLocked && !this._expectUnlock && !this.isDead) this._firePause();
      this._expectUnlock = false;
    };
    this._onLockError = () => { this._expectUnlock = false; };
    this._onBlur = () => this._clearInput();

    document.addEventListener('keydown', this._onKeyDown);
    document.addEventListener('keyup', this._onKeyUp);
    document.addEventListener('mousemove', this._onMouseMove);
    document.addEventListener('mousedown', this._onMouseDown);
    document.addEventListener('mouseup', this._onMouseUp);
    document.addEventListener('wheel', this._onWheel, { passive: false });
    document.addEventListener('pointerlockchange', this._onLockChange);
    document.addEventListener('pointerlockerror', this._onLockError);
    this.domElement.addEventListener('contextmenu', this._onContextMenu);
    window.addEventListener('blur', this._onBlur);
  }

  dispose() {
    document.removeEventListener('keydown', this._onKeyDown);
    document.removeEventListener('keyup', this._onKeyUp);
    document.removeEventListener('mousemove', this._onMouseMove);
    document.removeEventListener('mousedown', this._onMouseDown);
    document.removeEventListener('mouseup', this._onMouseUp);
    document.removeEventListener('wheel', this._onWheel);
    document.removeEventListener('pointerlockchange', this._onLockChange);
    document.removeEventListener('pointerlockerror', this._onLockError);
    this.domElement.removeEventListener('contextmenu', this._onContextMenu);
    window.removeEventListener('blur', this._onBlur);

    this.scene.remove(this.flashlight, this.flashlight.target, this.flashlightCone);
    this.flashlightCone.geometry.dispose();
    this.flashlightCone.material.map?.dispose();
    this.flashlightCone.material.dispose();
    this.flashlight.dispose();
  }

  _clearInput() {
    this._keys.clear();
    this.isFiring = false;
    this.isAds = false;
    this._jumpBuffer = 0;
  }

  _firePause() {
    const now = performance.now();
    if (now - this._lastPauseAt < 250) return; // Esc keydown + pointerlockchange arrive as a pair
    this._lastPauseAt = now;
    this.onPauseToggle?.();
  }

  _switchWeapon(index) {
    this.weaponIndex = index;
    this.onWeaponSwitch?.(index);
  }

  lock() {
    if (document.pointerLockElement === this.domElement) return;
    try {
      const p = this.domElement.requestPointerLock?.();
      if (p && p.catch) p.catch(() => {});
    } catch { /* lock denied (no user gesture / cooldown) */ }
  }

  unlock() {
    if (document.pointerLockElement === this.domElement) {
      this._expectUnlock = true;
      document.exitPointerLock();
    }
    this._clearInput();
  }

  setSensitivity(v) {
    this.sensitivity = THREE.MathUtils.clamp(Number.isFinite(v) ? v : 1, 0.05, 10);
  }

  // ──────────────────────────────────────────────────────────── combat API

  /** Kick the view; radians. Positive pitch looks up, positive yaw turns left. Recovers automatically. */
  applyRecoil(pitch, yaw) {
    this._recoilTargetP = Math.min(this._recoilTargetP + (pitch || 0), 0.4);
    this._recoilTargetY = THREE.MathUtils.clamp(this._recoilTargetY + (yaw || 0), -0.25, 0.25);
  }

  /** Adds camera trauma (0..1); shake scales with trauma squared. */
  addShake(amount) {
    this._trauma = Math.min(1, this._trauma + Math.max(0, amount || 0));
  }

  /**
   * @returns {{dead: boolean, damageAngle: number}} damageAngle is radians relative to the
   * view direction: 0 = front, +PI/2 = right, -PI/2 = left, ±PI = behind.
   */
  takeDamage(amount, sourcePos) {
    if (this.isDead) return { dead: true, damageAngle: 0 };

    let damageAngle = 0;
    if (sourcePos) {
      const dx = sourcePos.x - this.position.x;
      const dz = sourcePos.z - this.position.z;
      const sin = Math.sin(this.yaw);
      const cos = Math.cos(this.yaw);
      const forward = dx * -sin + dz * -cos;
      const right = dx * cos + dz * -sin;
      damageAngle = Math.atan2(right, forward);
    }

    amount = Math.max(0, Number(amount) || 0);
    let absorbed = 0;
    if (this.armor > 0 && amount > 0) {
      absorbed = Math.min(this.armor, amount * ARMOR_ABSORB);
      this.armor -= absorbed;
      if (this.armor <= 0.01) {
        this.armor = 0;
        this.sound?.playArmorBreak?.();
      }
    }

    this.health = Math.max(0, this.health - (amount - absorbed));
    this.addShake(0.25 + amount / 45);
    this._flicker = Math.max(this._flicker, 0.5);
    this._recoilTargetP += (Math.random() - 0.3) * 0.035; // flinch
    this._recoilTargetY += -Math.sin(damageAngle) * 0.03;
    this.sound?.playPlayerHurt?.(this.health / this.maxHealth);

    if (this.health <= 0) {
      this.isDead = true;
      this.isSprinting = false;
      this._clearInput();
      this._flicker = 1.6;
    }
    return { dead: this.isDead, damageAngle, absorbed };
  }

  heal(amount) {
    if (this.isDead) return;
    this.health = Math.min(this.maxHealth, this.health + Math.max(0, amount || 0));
  }

  healFull() {
    if (this.isDead) return;
    this.health = this.maxHealth;
  }

  /** Adds kevlar (clamped to maxArmor). Returns the new armor value. */
  addArmor(amount) {
    if (this.isDead) return this.armor;
    this.armor = THREE.MathUtils.clamp(this.armor + Math.max(0, Number(amount) || 0), 0, this.maxArmor);
    return this.armor;
  }

  reset(spawnPos) {
    const x = spawnPos ? spawnPos.x : SPAWN_X;
    const z = spawnPos ? spawnPos.z : SPAWN_Z;
    this._feet.set(x, 0, z);
    this.velocity.set(0, 0, 0);
    this._velY = 0;
    this._eye = STAND_EYE;
    this.position.set(x, STAND_EYE, z);
    // On the boulevard centreline look due north (-Z); spawned off to a side, face the arena centre.
    this.yaw = Math.abs(x) > 3 ? Math.atan2(x, z) : z >= 0 ? 0 : Math.PI;
    this.pitch = 0;

    this.health = this.maxHealth;
    this.armor = 0;
    this.stamina = STAMINA_MAX;
    this.isDead = false;
    this.isSprinting = false;
    this.isCrouching = false;
    this.isGrounded = true;
    this.flashlightOn = false; // off by default; F toggles it for dark interiors
    this.weaponIndex = 0;
    this._exhausted = false;
    this._staminaDelay = 0;
    this._clearInput();
    this._lookAccX = this._lookAccY = 0;
    this._bobPhase = this._bobAmp = 0;
    this._dip = this._dipVel = 0;
    this._lean = this._deathRoll = 0;
    this._recoilP = this._recoilY = this._recoilTargetP = this._recoilTargetY = 0;
    this._trauma = 0;
    this._flicker = 0;
    this._setFov(this._baseFov);

    this._applyCamera(0);
    this._updateFlashlight(1 / 60, true);
  }

  // ──────────────────────────────────────────────────────────────── update

  /**
   * @returns {{isMoving, isSprinting, isAds, moveSpeed, lookDeltaX, lookDeltaY}}
   * lookDeltaX / lookDeltaY are this frame's yaw / pitch change in radians.
   */
  update(dt, elapsed, env) {
    dt = Math.min(Math.max(dt || 0, 0), 0.05);
    const lookDeltaX = this._lookAccX;
    const lookDeltaY = this._lookAccY;
    this._lookAccX = 0;
    this._lookAccY = 0;

    if (this.isDead) {
      this._updateDead(dt, env);
      this._applyCamera(elapsed);
      this._updateFlashlight(dt);
      return { isMoving: false, isSprinting: false, isAds: false, moveSpeed: 0, lookDeltaX: 0, lookDeltaY: 0 };
    }

    const k = this._keys;
    const active = this.isLocked;
    const fwdIn = active ? (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) : 0;
    const sideIn = active ? (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) : 0;
    const hasInput = fwdIn !== 0 || sideIn !== 0;
    const inputLen = hasInput ? 1 / Math.hypot(fwdIn, sideIn) : 0;

    this.isCrouching = active && (k.has('KeyC') || k.has('ControlLeft') || k.has('ControlRight'));

    // sprint + stamina
    const wantsSprint = active && (k.has('ShiftLeft') || k.has('ShiftRight')) && fwdIn > 0 &&
      !this.isCrouching && !this.isAds && !this.isFiring && !this._exhausted;
    this.isSprinting = wantsSprint && this.stamina > 0;
    if (this.isSprinting) {
      this.stamina = Math.max(0, this.stamina - STAMINA_DRAIN * dt);
      this._staminaDelay = STAMINA_REGEN_DELAY;
      if (this.stamina <= 0) {
        this._exhausted = true;
        this.isSprinting = false;
      }
    } else {
      this._staminaDelay -= dt;
      if (this._staminaDelay <= 0) this.stamina = Math.min(STAMINA_MAX, this.stamina + STAMINA_REGEN * dt);
      if (this._exhausted && this.stamina >= 25) this._exhausted = false;
    }

    // desired horizontal velocity in world space
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    let speed = WALK_SPEED;
    if (this.isSprinting) speed = SPRINT_SPEED;
    else if (this.isCrouching) speed = CROUCH_SPEED;
    else if (this.isAds) speed = ADS_SPEED;
    if (fwdIn < 0) speed *= 0.82;
    const wishX = (-sin * fwdIn + cos * sideIn) * inputLen * speed;
    const wishZ = (-cos * fwdIn - sin * sideIn) * inputLen * speed;

    const accel = this.isGrounded ? (hasInput ? GROUND_ACCEL : GROUND_FRICTION) : AIR_ACCEL;
    const a = damp(accel, dt);
    this.velocity.x += (wishX - this.velocity.x) * a;
    this.velocity.z += (wishZ - this.velocity.z) * a;

    // jump (buffered) + gravity
    this._jumpBuffer -= dt;
    if (this._jumpBuffer > 0 && this.isGrounded && !this.isCrouching) {
      this._velY = JUMP_SPEED;
      this.isGrounded = false;
      this._jumpBuffer = 0;
      this.stamina = Math.max(0, this.stamina - STAMINA_JUMP_COST);
      this._staminaDelay = STAMINA_REGEN_DELAY;
      this.sound?.playFootstep?.(true);
    }
    if (!this.isGrounded) {
      this._velY -= GRAVITY * dt;
      this._feet.y += this._velY * dt;
      if (this._feet.y <= 0) {
        const impact = -this._velY;
        this._feet.y = 0;
        this._velY = 0;
        this.isGrounded = true;
        this._dipVel -= Math.min(impact * 0.24, 2.4); // landing dip
        this.addShake(Math.min(impact * 0.018, 0.2));
        this.sound?.playFootstep?.(true);
        this._bobPhase = 0;
      }
    }

    this._moveAndCollide(dt, env);

    const moveSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    const isMoving = moveSpeed > 0.35;

    // head bob + footsteps (one step per PI of phase)
    const bobTarget = this.isGrounded && isMoving
      ? Math.min(moveSpeed / WALK_SPEED, 1.5) * 0.034 * (this.isAds ? 0.3 : 1) * (this.isCrouching ? 0.7 : 1)
      : 0;
    this._bobAmp += (bobTarget - this._bobAmp) * damp(9, dt);
    if (this.isGrounded && isMoving) {
      const prevStep = Math.floor(this._bobPhase / Math.PI);
      this._bobPhase += dt * (2.6 + moveSpeed * 0.95);
      if (Math.floor(this._bobPhase / Math.PI) !== prevStep && !this.isCrouching) {
        this.sound?.playFootstep?.(this.isSprinting);
      }
    }

    // landing dip spring
    this._dipVel += (-this._dip * 170 - this._dipVel * 19) * dt;
    this._dip += this._dipVel * dt;

    // stance, strafe lean
    this._eye += ((this.isCrouching ? CROUCH_EYE : STAND_EYE) - this._eye) * damp(12, dt);
    const lateral = this.velocity.x * cos - this.velocity.z * sin;
    this._lean += (-lateral * 0.0055 - this._lean) * damp(8, dt);

    this._updateViewKick(dt);

    // FOV: ADS zoom, sprint widen
    const fovTarget = this._baseFov * (this.isAds ? 0.72 : 1) + (this.isSprinting ? 5 : 0);
    const fov = this._fov + (fovTarget - this._fov) * damp(this.isAds ? 16 : 9, dt);
    if (Math.abs(fov - this._fov) > 0.005) this._setFov(fov);

    this.position.set(this._feet.x, this._feet.y + this._eye, this._feet.z);
    this._applyCamera(elapsed);
    this._updateFlashlight(dt);

    return { isMoving, isSprinting: this.isSprinting, isAds: this.isAds, moveSpeed, lookDeltaX, lookDeltaY };
  }

  _moveAndCollide(dt, env) {
    const feet = this._feet;
    const startX = feet.x;
    const startZ = feet.z;
    feet.x += this.velocity.x * dt;
    feet.z += this.velocity.z * dt;
    const wantX = feet.x;
    const wantZ = feet.z;

    if (env && typeof env.resolveCollision === 'function') env.resolveCollision(feet, PLAYER_RADIUS);
    const limit = Number.isFinite(env?.arenaLimit) && env.arenaLimit > 0 ? env.arenaLimit : ARENA_LIMIT;
    feet.x = THREE.MathUtils.clamp(feet.x, -limit, limit);
    feet.z = THREE.MathUtils.clamp(feet.z, -limit, limit);

    // Kill the velocity component that was pushed back out of geometry so we slide, not stick.
    if (dt > 1e-5 && (Math.abs(feet.x - wantX) > 1e-5 || Math.abs(feet.z - wantZ) > 1e-5)) {
      const vx = (feet.x - startX) / dt;
      const vz = (feet.z - startZ) / dt;
      const before = Math.hypot(this.velocity.x, this.velocity.z);
      const after = Math.hypot(vx, vz);
      const scale = after > before && after > 0 ? before / after : 1;
      this.velocity.x = vx * scale;
      this.velocity.z = vz * scale;
    }
  }

  _updateViewKick(dt) {
    // recoil: snap toward the kick target while the target itself recovers to rest
    this._recoilP += (this._recoilTargetP - this._recoilP) * damp(42, dt);
    this._recoilY += (this._recoilTargetY - this._recoilY) * damp(42, dt);
    const recover = Math.exp(-7.5 * dt);
    this._recoilTargetP *= recover;
    this._recoilTargetY *= recover;
    this._trauma = Math.max(0, this._trauma - 1.5 * dt);
  }

  _updateDead(dt, env) {
    // collapse: drop to the asphalt and roll onto one side
    const f = Math.exp(-5 * dt);
    this.velocity.x *= f;
    this.velocity.z *= f;
    if (this._feet.y > 0) {
      this._velY -= GRAVITY * dt;
      this._feet.y = Math.max(0, this._feet.y + this._velY * dt);
    }
    this._moveAndCollide(dt, env);
    this._eye += (DEAD_EYE - this._eye) * damp(3.2, dt);
    this._deathRoll += (1.05 - this._deathRoll) * damp(2.6, dt);
    this.pitch += (0.22 - this.pitch) * damp(2, dt);
    this._bobAmp *= f;
    this._dip *= f;
    this._lean *= f;
    this._updateViewKick(dt);
    if (Math.abs(this._fov - this._baseFov) > 0.01) this._setFov(this._fov + (this._baseFov - this._fov) * damp(6, dt));
    this.position.set(this._feet.x, this._feet.y + this._eye, this._feet.z);
  }

  _setFov(fov) {
    this._fov = fov;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  _applyCamera(elapsed) {
    const cam = this.camera;
    const shake = this._trauma * this._trauma;
    const st = (elapsed || 0) * 34 + this._shakeSeed;
    const shakeP = shake * 0.05 * noise1(st);
    const shakeY = shake * 0.05 * noise1(st * 1.13 + 41.7);
    const shakeR = shake * 0.07 * noise1(st * 0.91 + 87.3);

    const bobY = -Math.cos(this._bobPhase * 2) * this._bobAmp;
    const bobX = Math.sin(this._bobPhase) * this._bobAmp * 0.6;
    const bobRoll = Math.sin(this._bobPhase) * this._bobAmp * 0.22;

    const pitch = THREE.MathUtils.clamp(this.pitch + this._recoilP + shakeP, -PITCH_LIMIT, PITCH_LIMIT);
    const yaw = this.yaw + this._recoilY + shakeY;
    cam.rotation.set(pitch, yaw, this._lean + bobRoll + shakeR + this._deathRoll, 'YXZ');

    const cos = Math.cos(this.yaw);
    const sin = Math.sin(this.yaw);
    cam.position.set(
      this.position.x + cos * bobX,
      Math.max(0.12, this.position.y + bobY + this._dip),
      this.position.z - sin * bobX,
    );
    cam.updateMatrixWorld();
  }

  getState() {
    return {
      health: this.health,
      maxHealth: this.maxHealth,
      armor: this.armor,
      maxArmor: this.maxArmor,
      stamina: this.stamina,
      flashlightOn: this.flashlightOn,
      isAds: this.isAds,
      isSprinting: this.isSprinting,
      isCrouching: this.isCrouching,
      isDead: this.isDead,
      yaw: this.yaw,
    };
  }
}

function rand01(lo, hi) {
  return lo + Math.random() * (hi - lo);
}
