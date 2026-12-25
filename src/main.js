// DEADFALL — Quarantine Sector 07
// Bootstrap + game loop. Wires renderer, world, audio, player, weapons, zombies, VFX and HUD.

import * as THREE from 'three/webgpu';
import { createRenderer, createEnvironmentLighting } from './engine/renderer.js';
import { createTextureLibrary } from './engine/textures.js';
import { loadModelLibrary } from './engine/assets.js';
import { createEnvironment } from './world/environment.js';
import { SoundEngine } from './audio/soundEngine.js';
import { VFXManager } from './vfx/effects.js';
import { WeaponSystem, WEAPON_CONFIGS, WEAPON_ORDER } from './player/weapons.js';
import { PlayerController } from './player/controller.js';
import { ZombieManager } from './entities/zombies.js';
import { HUD } from './ui/hud.js';

// ----------------------------------------------------------------------------
// Tunables
// ----------------------------------------------------------------------------

const SETTINGS_KEY = 'deadfall.settings.v2';
const QUALITY_LEVELS = ['ultra', 'high', 'medium'];
const DEFAULT_HEADSHOT_MULT = 2.8;
const LIMB_DAMAGE_MULT = 0.7;
const DEFAULT_RANGE = 140;
const SHOWCASE_ZOMBIES_GPU = 7;
const SHOWCASE_ZOMBIES_FALLBACK = 4;
const TITLE_FOV = 46;
// South end of the 80 m boulevard, facing north (-Z) toward the gantry, cruiser, MRAP and viaduct.
const SPAWN_POS = new THREE.Vector3(0, 1.7, 22.0);
const MEDKIT_HEAL = 35;
const START_CREDITS = 650;
const WAVE_CLEAR_BASE = 350;
const WAVE_CLEAR_PER_WAVE = 100;
const ARMORY_POS = new THREE.Vector3(14.5, 0, 2.5); // fallback when env.armoryPos is absent
const ARMORY_RANGE = 4.5;
const ARMOR_PACK = 100;
const SUPPLIES = [
  { id: 'ammo', name: 'REFILL ALL AMMO', detail: 'MAGS + RESERVE · ALL OWNED', price: 250 },
  { id: 'armor', name: 'KEVLAR ARMOR +100', detail: 'ABSORBS 65% OF DAMAGE', price: 400 },
  { id: 'medkit', name: 'FIELD MEDKIT', detail: 'FULL HEAL', price: 300 },
  { id: 'throwables', name: 'FRAGS & FLARES', detail: 'RESTOCK TO MAXIMUM', price: 200 },
];
const SELF_FRAG_DAMAGE_SCALE = 0.4;
// The controller owns the SoundEngine reference too; flip this on if hurt grunts are not played by takeDamage().
const MAIN_PLAYS_HURT_SOUND = false;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

function loadSettings() {
  const defaults = { quality: null, sensitivity: 1, muted: false, optics: 'cinema' };
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    const out = { ...defaults, ...saved };
    if (out.quality && !QUALITY_LEVELS.includes(out.quality)) out.quality = null;
    out.sensitivity = clamp(Number(out.sensitivity) || 1, 0.2, 3);
    out.muted = !!out.muted;
    out.optics = out.optics === 'bodycam' ? 'bodycam' : 'cinema';
    return out;
  } catch {
    return defaults;
  }
}

function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* storage unavailable — settings just won't persist */
  }
}

// ----------------------------------------------------------------------------
// Boot
// ----------------------------------------------------------------------------

async function boot() {
  const hud = new HUD();
  const settings = loadSettings();
  hud.setQuality(settings.quality || 'high');
  hud.setSensitivity(settings.sensitivity);
  hud.setMuted(settings.muted);
  hud.showTitle();

  const container = document.getElementById('game-root');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 420);
  camera.position.set(18, 4, 18);
  scene.add(camera); // camera children (viewmodel, flashlight) must be part of the graph

  // ---- renderer -----------------------------------------------------------
  hud.setBootStatus('INITIALIZING GPU BACKEND');
  await nextFrame();
  const gfx = await createRenderer(container, scene, camera);
  const { renderer, uniforms = {} } = gfx;
  if (!settings.quality) {
    settings.quality = gfx.backendName === 'WebGPU' ? 'high' : 'medium';
  }
  const showcaseCount = gfx.backendName === 'WebGPU' ? SHOWCASE_ZOMBIES_GPU : SHOWCASE_ZOMBIES_FALLBACK;
  hud.setBackend(gfx.backendName);
  hud.setQuality(settings.quality);
  gfx.setQuality(settings.quality);
  gfx.setOptics?.(settings.optics);

  // ---- lighting / textures / world ---------------------------------------
  hud.setBootStatus('BAKING STORM ENVIRONMENT');
  await nextFrame();
  const envLighting = createEnvironmentLighting(renderer, scene);

  hud.setBootStatus('SYNTHESIZING PBR SURFACES');
  await nextFrame();
  let maxAniso = 8;
  try {
    maxAniso = clamp(renderer.getMaxAnisotropy?.() ?? 8, 1, 16);
  } catch {
    /* keep default */
  }
  const textures = createTextureLibrary(maxAniso);

  hud.setBootStatus('LOADING 3D ASSETS');
  await nextFrame();
  const assets = await loadModelLibrary((done, total) => {
    hud.setBootStatus(`LOADING 3D ASSETS (${done}/${total})`);
  });

  hud.setBootStatus('CONSTRUCTING QUARANTINE SECTOR 07');
  await nextFrame();
  const env = createEnvironment(scene, textures, assets);

  // ---- systems ------------------------------------------------------------
  hud.setBootStatus('ARMING SYSTEMS');
  await nextFrame();
  const sound = new SoundEngine();
  sound.setMuted(settings.muted);
  const vfx = new VFXManager(scene, textures);
  const weapons = new WeaponSystem(camera, scene, textures, sound, assets);
  weapons.manageFov = false;
  const controller = new PlayerController(camera, renderer.domElement, scene, textures, sound);
  const zombies = new ZombieManager(scene, textures, sound, vfx, assets);

  const baseSensitivity = Number(controller.sensitivity) || 1;
  controller.setSensitivity(baseSensitivity * settings.sensitivity);

  hud.setWeaponNames(WEAPON_ORDER.map((id) => WEAPON_CONFIGS?.[id]?.name || id));
  hud.setArmoryCatalog(
    WEAPON_ORDER.map((id, i) => {
      const c = WEAPON_CONFIGS[id] || {};
      return {
        id,
        slot: c.slot ?? i + 1,
        name: c.name || id,
        category: c.category || '',
        price: c.price || 0,
        description: c.description || '',
        damage: (c.damage || 0) * (c.pellets || 1),
        rpm: c.rpm || 0,
        magSize: c.magSize || 0,
      };
    }),
    SUPPLIES,
  );

  // ---- shared state -------------------------------------------------------
  /** @type {'title'|'playing'|'paused'|'armory'|'gameover'} */
  let state = 'title';
  let credits = START_CREDITS;
  let nearArmory = false;
  let armoryEquipId = null; // weapon the armory shows as EQUIPPED (the swap animates after resume)
  const armoryPos = env.armoryPos || ARMORY_POS;
  const weaponSlots = WEAPON_ORDER.map((id, i) => ({ id, slot: i + 1, name: WEAPON_CONFIGS[id]?.name || id, owned: false }));
  const ownedWeapons = [];
  let elapsed = 0;
  let lastTime = performance.now();
  let fps = 60;
  let fpsFrames = 0;
  let fpsTimer = 0;
  let lastPauseToggle = 0;
  let lastWave = 0;
  let wasBetweenWaves = false;
  let debugCam = null; // { pos: Vector3, target: Vector3 }
  let gameOverTimer = null;
  let fxDamage = 0;
  let fxFlash = 0;
  const baseVignette = Number(uniforms.uVignette?.value) || 0;
  const thunderQueue = [];
  const stats = { shotsFired: 0, shotsHit: 0 };

  const raycaster = new THREE.Raycaster();
  raycaster.camera = camera;
  const _dir = new THREE.Vector3();
  const _origin = new THREE.Vector3();
  const _end = new THREE.Vector3();
  const _normal = new THREE.Vector3();
  const _titleFocus = new THREE.Vector3(0, 1.7, 0);
  const _titleTarget = new THREE.Vector3();
  const _titlePos = new THREE.Vector3();
  let titleLift = 0;

  const setUniform = (u, v) => {
    if (u && 'value' in u) u.value = v;
  };

  // ---- camera children visibility (hide viewmodel/flashlight on title) -----
  const hiddenCameraChildren = new Map();
  function hideCameraChildren() {
    for (const child of camera.children) {
      if (!hiddenCameraChildren.has(child)) hiddenCameraChildren.set(child, child.visible);
      child.visible = false;
    }
  }
  function restoreCameraChildren() {
    for (const [child, visible] of hiddenCameraChildren) child.visible = visible;
    hiddenCameraChildren.clear();
  }

  // --------------------------------------------------------------------------
  // Combat
  // --------------------------------------------------------------------------

  function findZombieData(object) {
    let o = object;
    while (o) {
      if (o.userData && o.userData.zombieId !== undefined) return o.userData;
      o = o.parent;
    }
    return null;
  }

  function announceKill(result, kind) {
    const type = result?.zombie?.type ? String(result.zombie.type).toUpperCase() : 'INFECTED';
    if (kind === 'headshot') hud.addKillFeed(`HEADSHOT // ${type}`, result.score, 'headshot');
    else hud.addKillFeed(`${type} DOWN`, result?.score || 0, kind || '');
  }

  /** Resolve a tryFire() result against zombies AND world geometry. */
  function handleShot(shot) {
    const cfg = (typeof shot.weapon === 'string' ? WEAPON_CONFIGS[shot.weapon] : shot.weapon) || {};
    const baseDamage = cfg.damage ?? 30;
    const headMult = cfg.headshotMult ?? DEFAULT_HEADSHOT_MULT;
    const limbMult = cfg.limbMult ?? LIMB_DAMAGE_MULT;
    const range = cfg.range ?? DEFAULT_RANGE;
    const rays = shot.rays || [];
    const summary = { fired: true, rays: rays.length, zombieHits: 0, worldHits: 0, kills: 0, headshots: 0 };

    stats.shotsFired += 1;
    controller.applyRecoil(shot.recoilPitch || 0, shot.recoilYaw || 0);
    controller.addShake(rays.length > 1 ? 0.35 : 0.12);

    const zombieTargets = zombies.getRaycastTargets();
    const worldTargets = env.shootableMeshes || [];
    let anyHit = false;
    let anyHead = false;
    let anyKill = false;
    let tracers = 0;

    for (const ray of rays) {
      raycaster.set(ray.origin, ray.dir);
      raycaster.near = 0;
      raycaster.far = range;

      const zHit = zombieTargets.length ? raycaster.intersectObjects(zombieTargets, false)[0] : undefined;
      const wHit = worldTargets.length ? raycaster.intersectObjects(worldTargets, true)[0] : undefined;

      // Walls / vehicles block bullets: the zombie only takes the hit if it is closer than the world.
      const zData = zHit ? findZombieData(zHit.object) : null;
      const zombieFirst = zHit && zData && (!wHit || zHit.distance <= wHit.distance);

      if (zombieFirst) {
        const zone = zData.hitZone || 'torso';
        const res = zombies.damageZombie(zData.zombieId, baseDamage, zone, zHit.point, ray.dir) || {};
        vfx.spawnBloodSpray(zHit.point, ray.dir, zone === 'head');
        anyHit = true;
        summary.zombieHits += 1;
        if (res.isHeadshot || zone === 'head') {
          anyHead = true;
          summary.headshots += 1;
        }
        if (res.killed) {
          anyKill = true;
          summary.kills += 1;
          announceKill(res, res.isHeadshot ? 'headshot' : '');
          if (Math.random() < 0.6) vfx.spawnBloodDecal(_end.set(zHit.point.x, 0.02, zHit.point.z));
        }
        _end.copy(zHit.point);
      } else if (wHit) {
        summary.worldHits += 1;
        if (wHit.face) {
          _normal.copy(wHit.face.normal).transformDirection(wHit.object.matrixWorld);
          if (_normal.dot(ray.dir) > 0) _normal.negate();
        } else {
          _normal.copy(ray.dir).negate();
        }
        vfx.spawnImpactSparks(wHit.point, _normal);
        _end.copy(wHit.point);
      } else {
        _end.copy(ray.origin).addScaledVector(ray.dir, range);
      }

      // Cap tracer count for multi-pellet weapons.
      if (tracers < 4 && shot.muzzlePos) {
        vfx.spawnBulletTracer(shot.muzzlePos, _end);
        tracers += 1;
      }
    }

    if (anyHit) {
      stats.shotsHit += 1;
      hud.showHitmarker(anyHead, anyKill);
      sound.playHitmarker(anyHead, anyKill);
    }
    return summary;
  }

  function hurtPlayer(damage, sourcePos) {
    if (state !== 'playing' || controller.isDead) return;
    const res = controller.takeDamage(damage, sourcePos) || {};
    hud.showDamage(res.damageAngle || 0);
    fxDamage = clamp(fxDamage + 0.35 + damage / 60, 0, 1);
    controller.addShake(clamp(damage / 40, 0.15, 0.8));
    if (MAIN_PLAYS_HURT_SOUND) sound.playPlayerHurt(clamp(controller.health / (controller.maxHealth || 100), 0, 1));
    if (res.dead || controller.isDead) gameOver();
  }

  function handleExplosion(ex) {
    const dist = ex.pos.distanceTo(controller.position);
    vfx.spawnExplosion(ex.pos);
    sound.playExplosion(dist);
    controller.addShake(clamp(1.6 - dist / 14, 0, 1.4));
    fxFlash = Math.max(fxFlash, clamp(0.85 - dist / 28, 0, 0.8));

    const res = zombies.damageRadius(ex.pos, ex.radius, ex.damage) || {};
    if (res.hits > 0) {
      hud.showHitmarker(false, res.kills > 0);
      sound.playHitmarker(false, res.kills > 0);
    }
    if (res.kills > 0) {
      hud.addKillFeed(res.kills > 1 ? `FRAG // ${res.kills} INFECTED` : 'FRAG // INFECTED DOWN', res.score || 0, 'frag');
    }
    if (dist < ex.radius) {
      hurtPlayer(ex.damage * (1 - dist / ex.radius) * SELF_FRAG_DAMAGE_SCALE, ex.pos);
    }
  }

  function handlePickup(type) {
    if (state !== 'playing') return;
    if (type === 'ammo') weapons.addAmmo(0.5);
    else if (type === 'medkit') controller.heal(MEDKIT_HEAL);
    else if (type === 'grenade') weapons.addThrowables(1, 1);
    sound.playPickup();
    hud.showPickup(type);
  }

  const noop = () => {};

  // --------------------------------------------------------------------------
  // Economy + Tactical Armory
  // --------------------------------------------------------------------------

  function refreshOwned() {
    ownedWeapons.length = 0;
    for (const slot of weaponSlots) {
      slot.owned = typeof weapons.isOwned === 'function' ? !!weapons.isOwned(slot.id) : true;
      if (slot.owned) ownedWeapons.push(slot.id);
    }
    return ownedWeapons;
  }

  function addCredits(amount, popup = true) {
    amount = Math.round(Number(amount) || 0);
    if (amount <= 0) return credits;
    credits += amount;
    hud.setCredits(credits);
    if (popup) hud.showCreditGain(amount);
    return credits;
  }

  function armorySnapshot() {
    return {
      credits,
      owned: refreshOwned(),
      equippedId: armoryEquipId,
      health: controller.health,
      maxHealth: controller.maxHealth || 100,
      armor: controller.armor || 0,
      maxArmor: controller.maxArmor || ARMOR_PACK,
    };
  }

  function openArmory() {
    if (state !== 'playing' || controller.isDead) return false;
    state = 'armory';
    lastPauseToggle = performance.now();
    armoryEquipId = weapons.getState().weaponId ?? null;
    controller.unlock(); // exitPointerLock() so the buy buttons are clickable
    hud.showArmory(armorySnapshot());
    return true;
  }

  function closeArmory() {
    if (state !== 'armory') return false;
    state = 'playing';
    lastPauseToggle = performance.now();
    lastTime = performance.now();
    hud.hideArmory();
    tryLock();
    return true;
  }

  function toggleArmory() {
    return state === 'armory' ? closeArmory() : openArmory();
  }

  function buyResult(ok, message) {
    if (ok) (sound.playBuySuccess || sound.playPickup)?.call(sound);
    else (sound.playBuyDenied || sound.playEmptyClick)?.call(sound);
    hud.setCredits(credits);
    hud.setArmoryMessage(message, ok ? 'ok' : 'denied');
    if (state === 'armory') hud.updateArmory(armorySnapshot());
    return ok;
  }

  function buyWeapon(id) {
    const cfg = WEAPON_CONFIGS[id];
    if (!cfg || !WEAPON_ORDER.includes(id)) return buyResult(false, 'ITEM UNAVAILABLE');
    if (weapons.isOwned(id)) {
      // Already owned: equip for free.
      weapons.switchWeapon(id);
      armoryEquipId = id;
      sound.playFlashlightClick?.();
      hud.setArmoryMessage(`${cfg.name} EQUIPPED`, 'ok');
      hud.updateArmory(armorySnapshot());
      return true;
    }
    const price = cfg.price || 0;
    if (credits < price) return buyResult(false, `INSUFFICIENT CREDITS — NEED $${price - credits} MORE`);
    if (!weapons.unlockWeapon(id, true)) return buyResult(false, 'ITEM UNAVAILABLE');
    credits -= price;
    armoryEquipId = id;
    return buyResult(true, `${cfg.name} ACQUIRED  ·  -$${price}`);
  }

  function buySupply(id) {
    const item = SUPPLIES.find((s) => s.id === id);
    if (!item) return buyResult(false, 'ITEM UNAVAILABLE');
    // Never charge for something that would do nothing.
    if (id === 'armor' && (controller.armor || 0) >= (controller.maxArmor || ARMOR_PACK)) return buyResult(false, 'KEVLAR ALREADY AT MAXIMUM');
    if (id === 'medkit' && controller.health >= (controller.maxHealth || 100)) return buyResult(false, 'HEALTH ALREADY FULL');
    if (credits < item.price) return buyResult(false, `INSUFFICIENT CREDITS — NEED $${item.price - credits} MORE`);

    if (id === 'ammo') weapons.refillAllAmmo();
    else if (id === 'armor') controller.addArmor(ARMOR_PACK);
    else if (id === 'medkit') controller.healFull();
    else if (id === 'throwables') weapons.restockThrowables();
    credits -= item.price;
    return buyResult(true, `${item.name}  ·  -$${item.price}`);
  }

  /** kind: 'weapon' | 'supply'. Only valid mid-run (armory open, or via the diagnostics API while playing). */
  function handleArmoryBuy(kind, id) {
    if ((state !== 'armory' && state !== 'playing') || controller.isDead) return false;
    return kind === 'weapon' ? buyWeapon(id) : buySupply(id);
  }

  // --------------------------------------------------------------------------
  // State transitions
  // --------------------------------------------------------------------------

  function resetFx() {
    fxDamage = 0;
    fxFlash = 0;
    setUniform(uniforms.uDamage, 0);
    setUniform(uniforms.uFlash, 0);
    setUniform(uniforms.uVignette, baseVignette);
  }

  function tryLock() {
    try {
      const p = controller.lock();
      if (p && typeof p.catch === 'function') p.catch(noop);
    } catch {
      /* pointer lock unavailable (cooldown / headless) — click on canvas re-locks */
    }
  }

  function startGame() {
    clearTimeout(gameOverTimer);
    sound.unlock();
    sound.startAmbience();

    restoreCameraChildren();
    debugCam = null;
    zombies.reset();
    vfx.reset();
    weapons.reset();

    const spawn = SPAWN_POS.clone();
    env.resolveCollision(spawn, 0.6);
    controller.reset(spawn);

    stats.shotsFired = 0;
    stats.shotsHit = 0;
    lastWave = 0;
    wasBetweenWaves = false;
    thunderQueue.length = 0;
    resetFx();

    credits = START_CREDITS;
    nearArmory = false;
    armoryEquipId = null;

    hud.reset();
    hud.setCredits(credits);
    hud.showGameplay();
    state = 'playing';
    lastPauseToggle = performance.now();
    tryLock();
    zombies.startWave(1);
  }

  function goToTitle() {
    clearTimeout(gameOverTimer);
    state = 'title';
    controller.unlock();
    zombies.reset();
    vfx.reset();
    zombies.spawnAmbientShowcase(showcaseCount);
    hideCameraChildren();
    resetFx();
    hud.reset();
    hud.showTitle();
  }

  function pauseGame() {
    if (state !== 'playing') return;
    state = 'paused';
    lastPauseToggle = performance.now();
    controller.unlock();
    hud.showPause();
  }

  function resumeGame() {
    if (state !== 'paused') return;
    state = 'playing';
    lastPauseToggle = performance.now();
    lastTime = performance.now();
    hud.hidePause();
    tryLock();
  }

  function togglePause() {
    // Escape closes the armory first; it never stacks a pause menu on top of it.
    if (state === 'armory') {
      closeArmory();
      return;
    }
    // Pointer-lock loss and the ESC key can both report within the same instant.
    if (performance.now() - lastPauseToggle < 300) return;
    if (state === 'playing') pauseGame();
    else if (state === 'paused') resumeGame();
  }

  function collectRunStats() {
    const z = zombies.getState();
    return {
      wave: z.wave,
      kills: z.kills,
      headshots: z.headshots,
      score: z.score,
      accuracy: stats.shotsFired > 0 ? stats.shotsHit / stats.shotsFired : 0,
    };
  }

  function gameOver() {
    if (state === 'gameover') return;
    state = 'gameover';
    controller.unlock();
    fxDamage = 1;
    const report = collectRunStats();
    clearTimeout(gameOverTimer);
    gameOverTimer = setTimeout(() => {
      if (state === 'gameover') hud.showGameOver(report);
    }, 1400);
  }

  function setQuality(level) {
    if (!QUALITY_LEVELS.includes(level)) return false;
    settings.quality = level;
    gfx.setQuality(level);
    hud.setQuality(level);
    saveSettings(settings);
    return true;
  }

  function setOptics(mode) {
    const next = mode === 'bodycam' ? 'bodycam' : 'cinema';
    settings.optics = next;
    gfx.setOptics?.(next);
    saveSettings(settings);
    return next;
  }

  // --------------------------------------------------------------------------
  // Wiring: controller hooks, HUD callbacks, DOM events
  // --------------------------------------------------------------------------

  controller.onWeaponSwitch = (index) => {
    if (state !== 'playing') return;
    if (weapons.switchWeapon(index) === false && WEAPON_ORDER[index]) {
      const cfg = WEAPON_CONFIGS[WEAPON_ORDER[index]];
      hud.showToast(`${cfg?.name || 'SLOT ' + (index + 1)} LOCKED  ·  [TAB] ARMORY`);
      sound.playEmptyClick?.();
    }
  };
  controller.onWeaponCycle = (dir) => {
    if (state === 'playing') weapons.cycleWeapon(dir);
  };
  zombies.onKill = (info) => {
    if (state !== 'playing') return;
    addCredits(info?.credits);
  };
  hud.onArmoryBuy = handleArmoryBuy;
  hud.onArmoryClose = closeArmory;
  controller.onReload = () => {
    if (state === 'playing') weapons.startReload();
  };
  controller.onThrowFrag = () => {
    if (state !== 'playing') return;
    camera.getWorldPosition(_origin);
    camera.getWorldDirection(_dir);
    weapons.throwFrag(_origin.clone(), _dir.clone());
  };
  controller.onThrowFlare = () => {
    if (state !== 'playing') return;
    camera.getWorldPosition(_origin);
    camera.getWorldDirection(_dir);
    weapons.throwFlare(_origin.clone(), _dir.clone());
  };
  controller.onPauseToggle = togglePause;

  hud.onDeploy = startGame;
  hud.onRedeploy = startGame;
  hud.onResume = resumeGame;
  hud.onAbort = goToTitle;
  hud.onQuality = setQuality;
  hud.onSensitivity = (mult) => {
    settings.sensitivity = mult;
    controller.setSensitivity(baseSensitivity * mult);
    saveSettings(settings);
  };
  hud.onMute = (muted) => {
    settings.muted = muted;
    sound.setMuted(muted);
    saveSettings(settings);
  };

  let frameFrozen = false;
  window.addEventListener('keydown', (ev) => {
    if (state === 'paused' && (ev.code === 'Escape' || ev.code === 'KeyP')) togglePause();
    if (ev.code === 'Tab' && (state === 'playing' || state === 'armory')) {
      ev.preventDefault(); // keep focus off the browser chrome
      if (!ev.repeat) toggleArmory();
    } else if (ev.code === 'KeyE' && !ev.repeat && state === 'playing' && nearArmory) {
      openArmory();
    }
    if (ev.code === 'F9' && !ev.repeat) {
      frameFrozen = !frameFrozen;
    }
    if (ev.code === 'KeyB' && !ev.repeat) {
      const next = setOptics(settings.optics === 'bodycam' ? 'cinema' : 'bodycam');
      hud.showBanner?.(`OPTICS // ${next.toUpperCase()}`, next === 'bodycam' ? 'AXON-STYLE WIDE BODYCAM GRADE' : '35MM AGX CINEMA GRADE', '');
    }
  });

  // If a re-lock was refused (browser ESC cooldown), a click on the canvas grabs it again.
  renderer.domElement.addEventListener('mousedown', () => {
    if (state === 'playing' && !controller.isLocked) tryLock();
  });
  renderer.domElement.addEventListener('contextmenu', (ev) => ev.preventDefault());

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state === 'playing') pauseGame();
  });

  function onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
    gfx.resize(w, h);
  }
  window.addEventListener('resize', onResize);
  onResize();

  // --------------------------------------------------------------------------
  // Per-state updates
  // --------------------------------------------------------------------------

  function applyDebugCamera() {
    if (!debugCam) return false;
    camera.position.copy(debugCam.pos);
    camera.lookAt(debugCam.target);
    return true;
  }

  function handleLightning(result) {
    if (!result || !result.lightningTriggered) return;
    fxFlash = Math.max(fxFlash, 0.14);
    thunderQueue.push(0.35 + Math.random() * 1.3); // sound trails the flash
  }

  function updateThunder(dt) {
    for (let i = thunderQueue.length - 1; i >= 0; i--) {
      thunderQueue[i] -= dt;
      if (thunderQueue[i] <= 0) {
        thunderQueue.splice(i, 1);
        sound.playThunder();
      }
    }
  }

  /** Slow orbit + dolly inside the Cycles-baked urban canyon, framing the overpass & wet street. */
  function updateTitle(dt) {
    if (camera.fov !== TITLE_FOV) {
      camera.fov = TITLE_FOV;
      camera.updateProjectionMatrix();
    }
    hideCameraChildren();

    if (!applyDebugCamera()) {
      const t = elapsed;
      const angle = t * 0.055 + 1.05;
      const radius = 11.2 + Math.sin(t * 0.09) * 2.8;
      const baseY = 2.4 + Math.sin(t * 0.063 + 1.2) * 0.9;
      _titlePos.set(Math.cos(angle) * radius, baseY, Math.sin(angle) * radius + 1.5);

      // Float over low obstacles (cars, barriers) instead of clipping through them.
      let lift = 0;
      for (const c of env.colliders || []) {
        if (c.maxY > 6.5) continue;
        if (_titlePos.x > c.minX - 0.9 && _titlePos.x < c.maxX + 0.9 && _titlePos.z > c.minZ - 0.9 && _titlePos.z < c.maxZ + 0.9) {
          lift = Math.max(lift, c.maxY + 0.9 - baseY);
        }
      }
      titleLift += (Math.max(0, lift) - titleLift) * Math.min(1, dt * 1.6);
      _titlePos.y += titleLift;

      _titleTarget.set(Math.sin(t * 0.041) * 3.5, 1.9 + Math.sin(t * 0.05) * 0.3, -6.5 + Math.cos(t * 0.033) * 3.0);
      camera.position.copy(_titlePos);
      camera.lookAt(_titleTarget);
      camera.rotateZ(Math.sin(t * 0.12) * 0.012); // faint handheld roll
    }

    zombies.update(dt, elapsed, _titleFocus, env, noop, noop);
    handleLightning(env.update(dt, elapsed, camera.position, settings.quality));
    vfx.update(dt);

    fxFlash = Math.max(0, fxFlash - dt * 1.4);
    setUniform(uniforms.uFlash, fxFlash);
  }

  function updatePlaying(dt) {
    const move = controller.update(dt, elapsed, env) || {};

    const shot = weapons.tryFire(controller.isFiring, controller.isAds, camera);
    if (shot) handleShot(shot);

    const wResult = weapons.update(dt, elapsed, {
      isMoving: !!move.isMoving,
      isSprinting: !!move.isSprinting,
      isAds: !!move.isAds,
      moveSpeed: move.moveSpeed || 0,
      lookDeltaX: move.lookDeltaX || 0,
      lookDeltaY: move.lookDeltaY || 0,
      env,
    });
    if (wResult && wResult.explosions) {
      for (const ex of wResult.explosions) handleExplosion(ex);
    }

    zombies.update(dt, elapsed, controller.position, env, hurtPlayer, handlePickup);
    handleLightning(env.update(dt, elapsed, controller.position, settings.quality));
    vfx.update(dt);

    // Wave banners & horn cue
    const z = zombies.getState();
    if (z.wave !== lastWave) {
      if (z.wave > 0) {
        hud.showWaveBanner(z.wave);
        sound.playWaveStart(z.wave);
      }
      lastWave = z.wave;
    }
    if (z.betweenWaves && !wasBetweenWaves && z.wave > 0) {
      const bonus = WAVE_CLEAR_BASE + z.wave * WAVE_CLEAR_PER_WAVE;
      addCredits(bonus);
      hud.showBanner('SECTOR CLEAR', `+$${bonus} WAVE BONUS — [TAB] ARMORY`, 'clear');
    }
    wasBetweenWaves = !!z.betweenWaves;

    // Armory station proximity (feet on the ground plane).
    const adx = controller.position.x - armoryPos.x;
    const adz = controller.position.z - armoryPos.z;
    nearArmory = !controller.isDead && adx * adx + adz * adz <= ARMORY_RANGE * ARMORY_RANGE;

    // Post FX uniforms
    const healthRatio = clamp(controller.health / (controller.maxHealth || 100), 0, 1);
    fxDamage = Math.max(0, fxDamage - dt * 1.1);
    fxFlash = Math.max(0, fxFlash - dt * 2.2);
    const lowPulse = healthRatio < 0.35 ? (0.35 - healthRatio) * (0.55 + 0.45 * Math.sin(elapsed * 6)) : 0;
    setUniform(uniforms.uDamage, clamp(fxDamage + lowPulse, 0, 1));
    setUniform(uniforms.uFlash, fxFlash);
    setUniform(uniforms.uVignette, baseVignette + (1 - healthRatio) * 0.3 + (controller.isAds ? 0.12 : 0));

    applyDebugCamera();

    camera.getWorldDirection(_dir);
    const viewBearing = Math.atan2(_dir.x, _dir.z);
    const relThreats = (z.nearestThreats || []).map((t) => ({
      angle: viewBearing - t.angle,
      dist: t.dist,
      type: t.type,
    }));
    hud.update(dt, {
      player: controller.getState(),
      weapon: weapons.getState(),
      zombies: { ...z, nearestThreats: relThreats },
      heading: Math.atan2(_dir.x, -_dir.z),
      credits,
      armor: controller.armor || 0,
      ownedWeapons: refreshOwned(),
      nearArmory,
      weaponSlots,
    });
  }

  /** Dead: the world keeps moving behind the after-action report. */
  function updateGameOver(dt) {
    controller.update(dt, elapsed, env);
    weapons.update(dt, elapsed, {
      isMoving: false, isSprinting: false, isAds: false, moveSpeed: 0, lookDeltaX: 0, lookDeltaY: 0, env,
    });
    zombies.update(dt, elapsed, controller.position, env, noop, noop);
    handleLightning(env.update(dt, elapsed, controller.position, settings.quality));
    vfx.update(dt);
    fxDamage = Math.max(0.55, fxDamage - dt * 0.4);
    fxFlash = Math.max(0, fxFlash - dt * 2.2);
    setUniform(uniforms.uDamage, fxDamage);
    setUniform(uniforms.uFlash, fxFlash);
    applyDebugCamera();
  }

  // --------------------------------------------------------------------------
  // Main loop
  // --------------------------------------------------------------------------

  // Static world shadows only need to be rendered once (saves full shadow pass every frame!).
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  let loopHandle = 0;
  let pausedRendered = false;
  function frame() {
    const t0 = performance.now();
    const rawDt = (t0 - lastTime) / 1000;
    lastTime = t0;
    const dt = clamp(rawDt, 0, 0.05);

    fpsFrames += 1;
    fpsTimer += rawDt;
    if (fpsTimer >= 0.5) {
      fps = fpsFrames / fpsTimer;
      fpsFrames = 0;
      fpsTimer = 0;
      hud.setFps(fps);
    }

    if (frameFrozen) {
      loopHandle = setTimeout(() => {
        loopHandle = requestAnimationFrame(frame);
      }, 150);
      return;
    }

    // Pause menu and armory both freeze the simulation on one last rendered frame.
    const frozen = state === 'paused' || state === 'armory';
    if (!frozen) {
      pausedRendered = false;
      elapsed += dt;
      updateThunder(dt);
      if (state === 'title') updateTitle(dt);
      else if (state === 'playing') updatePlaying(dt);
      else updateGameOver(dt);
      gfx.render();
    } else if (!pausedRendered) {
      pausedRendered = true;
      gfx.render();
    }

    // On slow CPU software WebGL2 (>100ms/frame), yield breathing room so Chromium's compositor
    // and UI stay responsive; on real hardware GPUs (<100ms), stay locked to uncapped rAF.
    const renderMs = performance.now() - t0;
    if (frozen) {
      loopHandle = setTimeout(() => {
        loopHandle = requestAnimationFrame(frame);
      }, 120);
    } else if (gfx.backendName !== 'WebGPU' && renderMs > 100) {
      const idleMs = Math.min(360, Math.max(80, Math.round(renderMs * 0.55)));
      loopHandle = setTimeout(() => {
        loopHandle = requestAnimationFrame(frame);
      }, idleMs);
    } else {
      loopHandle = requestAnimationFrame(frame);
    }
  }

  // --------------------------------------------------------------------------
  // Diagnostics API
  // --------------------------------------------------------------------------

  window.__DEADFALL__ = {
    startGame,
    pause: pauseGame,
    resume: resumeGame,
    setOptics,
    openArmory,
    closeArmory,
    /** kind: 'weapon' | 'supply'; id: weapon id or 'ammo' | 'armor' | 'medkit' | 'throwables'. */
    buy: handleArmoryBuy,
    addCredits(amount) {
      return addCredits(amount, false);
    },
    switchWeapon(idx) {
      weapons.switchWeapon(idx);
      return weapons.getState();
    },
    getStats() {
      return {
        state,
        fps: Math.round(fps * 10) / 10,
        backend: gfx.backendName,
        quality: settings.quality,
        optics: settings.optics,
        usingHDR: !!envLighting.usingHDR,
        usingBakedShell: !!assets.sectorShell,
        heroSlots: assets.heroSlots || {},
        elapsed,
        shotsFired: stats.shotsFired,
        shotsHit: stats.shotsHit,
        accuracy: stats.shotsFired > 0 ? stats.shotsHit / stats.shotsFired : 0,
        credits,
        armor: controller.armor || 0,
        ownedWeapons: [...refreshOwned()],
        nearArmory,
        armoryOpen: state === 'armory',
        player: controller.getState(),
        weapon: weapons.getState(),
        zombies: zombies.getState(),
        camera: { position: camera.position.toArray(), fov: camera.fov },
        colliders: env.colliders?.length ?? 0,
        shootableMeshes: env.shootableMeshes?.length ?? 0,
        render: renderer.info?.render ? { ...renderer.info.render } : null,
      };
    },
    spawnTestWave(waveNum) {
      const wave = waveNum ?? (zombies.getState().wave || 0) + 1;
      zombies.startWave(wave);
      return zombies.getState();
    },
    setQuality,
    /** Force a trigger pull from the current camera; returns a hit summary. */
    fireTestShot() {
      scene.updateMatrixWorld(true);
      const shot = weapons.tryFire(true, false, camera);
      if (!shot) return { fired: false, weapon: weapons.getState() };
      return handleShot(shot);
    },
    /** Pin the camera for inspection. Call with no arguments to release it. */
    setCamera(x, y, z, tx = 0, ty = 1.5, tz = 0) {
      if (x === undefined || x === null) {
        debugCam = null;
        return false;
      }
      debugCam = { pos: new THREE.Vector3(x, y, z), target: new THREE.Vector3(tx, ty, tz) };
      applyDebugCamera();
      return true;
    },
    scene,
    camera,
    renderer,
  };

  // --------------------------------------------------------------------------
  // Go live: title screen runs over the real scene.
  // --------------------------------------------------------------------------

  // Hold the first frame until the 32-bit HDRI sky and PBR texture sets have decoded.
  hud.setBootStatus('LOADING 32-BIT HDRI & GI');
  await Promise.all([textures?.ready, envLighting?.ready]);

  zombies.spawnAmbientShowcase(showcaseCount);
  hideCameraChildren();
  lastTime = performance.now();
  loopHandle = requestAnimationFrame(frame);
  hud.setReady();
  void loopHandle;
}

boot().catch((err) => {
  console.error('[DEADFALL] boot failed:', err);
  const status = document.getElementById('boot-status');
  if (status) {
    status.textContent = `BOOT FAILURE — ${err?.message || err}`;
    status.classList.add('error');
  }
  const badge = document.getElementById('backend-badge');
  const name = document.getElementById('backend-name');
  if (badge) badge.classList.add('error');
  if (name) name.textContent = 'OFFLINE';
});
