# DEADFALL — Photorealistic WebGPU Three.js Zombie Survival Shooter

## Verified Environment & Dependencies
- `three@0.188.0` (WebGPU + TSL + auto WebGL2 fallback)
- `vite@8.4.5` (ESNext module bundling)
- **Verified r188 Imports (DO NOT use legacy EffectComposer or old PostProcessing name):**
  - `import * as THREE from 'three/webgpu';`
  - `import { pass, uniform, float, vec2, vec3, vec4, uv, screenUV, length, smoothstep, mix, mul, sub, add } from 'three/tsl';`
  - `import { bloom } from 'three/addons/tsl/display/BloomNode.js';` -> `bloom(node, strength, radius, threshold)`
  - `import { chromaticAberration } from 'three/addons/tsl/display/ChromaticAberrationNode.js';` -> `chromaticAberration(node, strength, center, scale)`
  - `import { film } from 'three/addons/tsl/display/FilmNode.js';`
  - `THREE.WebGPURenderer` (call `await renderer.init()` before first render)
  - `THREE.PMREMGenerator(renderer)` supports `fromScene(envScene, 0.04)` and `fromEquirectangular(tex)` (call `pmrem.dispose()` after extracting `.texture`).
  - `THREE.RenderPipeline` (`new THREE.RenderPipeline(renderer)`, assign `renderPipeline.outputNode = ...`, render with `renderPipeline.render()`)
  - Use `THREE.MeshStandardMaterial`, `THREE.MeshPhysicalMaterial`, `THREE.MeshBasicMaterial`, `THREE.PointsMaterial`, `THREE.SpriteMaterial` (all supported natively by `WebGPURenderer`). Avoid custom GLSL `ShaderMaterial` / `onBeforeCompile` because they break on WebGPU! Use TSL node materials or standard/physical materials + procedural PBR textures instead.
  - Note: For `WebGPURenderer` shadows, use `THREE.PCFShadowMap` (keep shadow-casting lights <= 3 for 60fps performance). Do NOT inspect `node_modules`—all imports above are already verified against installed `three@0.188.0`.

## Aesthetic & Photorealism Direction
- **Setting**: "Quarantine Sector 07" — rain-drenched nocturnal urban intersection under a crumbling highway overpass during a zombie outbreak.
- **Lighting**: Moody blue-slate moonlight + warm flickering orange barrel/wreck fires + rotating red/blue police cruiser emergency beacons + warm sodium streetlights (one flickering) + high-intensity tactical weapon flashlight with volumetric cone + bright muzzle flash dynamic point light.
- **Materials**: NEVER use flat untextured colors. Every major surface uses procedural high-res PBR maps (albedo + normal + roughness + metalness/clearcoat where appropriate), especially wet cracked asphalt with glossy specular puddles (roughness ~0.06 in puddles vs ~0.85 dry).
- **UI**: Gritty tactical military HUD (charcoal, muted amber/olive/crimson, Oswald/Rajdhani/JetBrains Mono). NO purple/violet neon clichés.

## Exact Module Contracts (Strict Interfaces)

### 1. `src/engine/renderer.js`
- `export async function createRenderer(container, scene, camera)`
  - Returns `{ renderer, renderPipeline, backendName, uniforms: { uDamage, uVignette, uFlash }, setQuality(level), render(), resize(w, h), dispose() }`
  - `level` is `'ultra' | 'high' | 'medium'`.
  - Must gracefully fall back to `renderer.render(scene, camera)` if `renderPipeline.render()` throws on any restricted GPU.
- `export function createEnvironmentLighting(renderer, scene)`
  - Builds a moody nocturnal storm PMREM environment map (dark blue sky zenith, distant fire-orange horizon glow, wet dark ground bounce) and assigns `scene.environment`, `scene.environmentIntensity`, `scene.background`, and `scene.fog = new THREE.FogExp2(0x090d14, 0.021)`.

### 2. `src/engine/textures.js`
- `export function createTextureLibrary(maxAnisotropy = 8)`
  - Returns `{ asphalt, concrete, brick, rustMetal, zombieSkin, zombieCloth, gunmetal, polymer, flashlightCookie, bloodDecal, smokePuff, rainDrop }`
  - PBR sets (`asphalt`, `concrete`, `brick`, `rustMetal`, `zombieSkin`, `zombieCloth`, `gunmetal`, `polymer`) each provide `{ map, normalMap, roughnessMap }` (and optional `metalnessMap`). Albedo `map.colorSpace = THREE.SRGBColorSpace`; normal/roughness/metalness linear.
  - Single-map assets (`flashlightCookie`, `bloodDecal`, `smokePuff`, `rainDrop`) are `THREE.CanvasTexture`.

### 3. `src/world/environment.js`
- `export function createEnvironment(scene, textures)`
  - Playable arena: roughly `x ∈ [-34, 34]`, `z ∈ [-34, 34]` surrounded by barricades, storefronts, wrecked vehicles, and highway overpass.
  - Returns:
    - `group`: `THREE.Group`
    - `colliders`: `Array<{ minX, maxX, minZ, maxZ, maxY, tag }>`
    - `spawnPoints`: `THREE.Vector3[]` (at least 12 perimeter shadow spawn points)
    - `shootableMeshes`: `THREE.Object3D[]` (for bullet raycasts)
    - `resolveCollision(pos, radius)`: mutates `pos.x` and `pos.z` in place to slide smoothly around colliders and stay inside arena bounds
    - `update(dt, elapsed, playerPos, quality)`: animates rain around player, police strobe lights, fire flicker/embers, sparking streetlight, drifting ground mist, distant storm lightning; returns `{ lightningTriggered: boolean }`

### 4. `src/audio/soundEngine.js`
- `export class SoundEngine`
  - `unlock()`, `setMasterVolume(v)`, `setMuted(bool)`, `startAmbience()`, `stopAmbience()`
  - `playThunder()`, `playGunshot(weaponId)`, `playEmptyClick()`, `playReload(weaponId)`, `playPumpAction()`, `playShellClink()`
  - `playHitmarker(isHeadshot, isKill)`, `playZombieSound(type, distance)` (`'groan'|'attack'|'hurt'|'death'|'spit'|'brute'`)
  - `playPlayerHurt(healthRatio)`, `playFootstep(sprinting)`, `playFlashlightClick()`
  - `playGrenadeThrow()`, `playExplosion(distance)`, `playFlareIgnite()`, `playPickup()`, `playWaveStart(wave)`

### 5. `src/player/weapons.js`
- `export const WEAPON_CONFIGS` (`m9`, `m4`, `m870`)
- `export class WeaponSystem`
  - `constructor(camera, scene, textures, sound)`
  - `switchWeapon(index)` (`0 | 1 | 2`), `startReload()`, `addAmmo(fraction = 0.5)`, `addThrowables(frags, flares)`, `reset()`
  - `throwFrag(origin, dir)` -> boolean, `throwFlare(origin, dir)` -> boolean
  - `tryFire(isHoldingTrigger, isAds, camera)` -> `null | { weapon, rays: Array<{origin: THREE.Vector3, dir: THREE.Vector3}>, muzzlePos: THREE.Vector3, recoilPitch: number, recoilYaw: number }`
  - `update(dt, elapsed, state)` where `state = { isMoving, isSprinting, isAds, moveSpeed, lookDeltaX, lookDeltaY, env }`; returns `{ explosions: Array<{ pos: THREE.Vector3, radius: number, damage: number }> }`
  - `getState()` -> `{ weaponId, weaponIndex, name, ammo, magSize, reserve, isReloading, reloadProgress, frags, flares, spread, muzzleFlashActive }`

### 6. `src/player/controller.js`
- `export class PlayerController`
  - `constructor(camera, domElement, scene, textures, sound)`
  - Properties/methods:
    - `position` (`THREE.Vector3`, synced with camera eye height), `yaw`, `pitch`, `health`, `maxHealth`, `stamina`, `isDead`, `isLocked`, `isAds`, `isFiring`, `isSprinting`, `flashlightOn`, `sensitivity`
    - `lock()`, `unlock()`, `setSensitivity(v)`, `setFlashlight(on)`, `toggleFlashlight()`
    - `applyRecoil(pitch, yaw)`, `addShake(amount)`
    - `takeDamage(amount, sourcePos)` -> `{ dead: boolean, damageAngle: number }`
    - `heal(amount)`, `reset(spawnPos)`
    - `onWeaponSwitch`, `onReload`, `onThrowFrag`, `onThrowFlare`, `onPauseToggle` (callback hooks set by `main.js`)
    - `update(dt, elapsed, env)` -> `{ isMoving, isSprinting, isAds, moveSpeed, lookDeltaX, lookDeltaY }`
    - `getState()` -> `{ health, maxHealth, stamina, flashlightOn, isAds, isSprinting, isCrouching, isDead, yaw }`

### 7. `src/vfx/effects.js`
- `export class VFXManager`
  - `constructor(scene, textures)`
  - `spawnBloodSpray(pos, dir, isHeadshot)`
  - `spawnImpactSparks(pos, normal)`
  - `spawnBulletTracer(start, end)`
  - `spawnBloodDecal(pos)`
  - `spawnExplosion(pos)`
  - `spawnAcidSplash(pos)`
  - `update(dt)`
  - `reset()`

### 8. `src/entities/zombies.js`
- `export class ZombieManager`
  - `constructor(scene, textures, sound, vfx)`
  - `startWave(waveNum)`, `reset()`, `spawnAmbientShowcase(count)` (for live menu background!)
  - `getRaycastTargets()` -> `THREE.Mesh[]` (each mesh has `userData: { zombieId, hitZone: 'head'|'torso'|'limb' }`)
  - `damageZombie(zombieId, damage, hitZone, hitPoint, hitDir)` -> `{ killed, isHeadshot, score, zombie }`
  - `damageRadius(center, radius, maxDamage)` -> `{ kills, hits, score }`
  - `update(dt, elapsed, playerPos, env, onPlayerHit, onPickup)`
    - `onPlayerHit(damage, sourcePos)`
    - `onPickup(type)` (`'ammo' | 'medkit' | 'grenade'`)
  - `getState()` -> `{ wave, remaining, aliveCount, betweenWaves, nextWaveTimer, kills, headshots, score, nearestThreats: Array<{ angle: number, dist: number, type: string }> }`

### 9. `src/ui/hud.js`, `src/styles/main.css`, `index.html`, `src/main.js`
- `HUD` class manages all DOM overlays, dynamic crosshair, hitmarker, directional damage indicator, wave banners, weapon strip, radar threat ticks, pickup toasts, quality/sensitivity/mute settings, title screen (`DEPLOY`), pause screen, game-over debrief.
- `main.js` wires everything together, runs the live cinematic camera on title screen, exposes `window.__DEADFALL__` for diagnostics/inspection (`.startGame()`, `.getStats()`, `.spawnTestWave()`, `.setQuality(q)`).
