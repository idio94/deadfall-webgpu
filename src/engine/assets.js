import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const BASE_MODEL_PATHS = {
  soldier: './models/Soldier.glb',
  sectorShell: './models/sector07_shell.glb',
  barrier: './models/concrete_road_barrier/concrete_road_barrier_1k.gltf',
  barrier02: './models/concrete_road_barrier_02/concrete_road_barrier_02_1k.gltf',
  barrel: './models/Barrel_01/Barrel_01_1k.gltf',
  barrel03: './models/barrel_03/barrel_03_1k.gltf',
  airconUnit: './models/exterior_aircon_unit/exterior_aircon_unit_1k.gltf',
  militaryCompressor: './models/old_military_compressor/old_military_compressor_1k.gltf',
  cementBag: './models/cement_bag/cement_bag_1k.gltf',
  coveredCar: './models/covered_car/covered_car_1k.gltf',
  streetLamp: './models/street_lamp_01/street_lamp_01_1k.gltf',
  floodLights: './models/flood_lights/flood_lights_1k.gltf',
  fireHydrant: './models/fire_hydrant/fire_hydrant_1k.gltf',
  oldTyre: './models/old_tyre/old_tyre_1k.gltf',
  ammoBox: './models/ammo_box/ammo_box_1k.gltf',
  medicalBox: './models/medical_box/medical_box_1k.gltf',
  militaryCrate: './models/wooden_military_crate/wooden_military_crate_1k.gltf',
  trashCan: './models/metal_trash_can/metal_trash_can_1k.gltf',
  cardboardBox: './models/cardboard_box_01/cardboard_box_01_1k.gltf',
  rubbleRocks: './models/coast_land_rocks_02/coast_land_rocks_02_1k.gltf',
  deadTree: './models/dead_tree_trunk/dead_tree_trunk_1k.gltf',
  chainlinkFence: './models/modular_chainlink_fence/modular_chainlink_fence_1k.gltf',
  jerrycan: './models/metal_jerrycan/metal_jerrycan_1k.gltf',
  servicePistol: './models/service_pistol/service_pistol_1k.gltf',
  rifle762: './models/bolt_action_rifle_7_62/bolt_action_rifle_7_62_1k.gltf',
  fpsPistol: './models/fps_pistol.glb',
  fpsMp7: './models/fps_mp7.glb',
  fpsRifle: './models/fps_rifle.glb',
  fpsShotgun: './models/fps_shotgun.glb',
  fpsLmg: './models/fps_lmg.glb',
  fpsDmr: './models/fps_dmr.glb',
  zombieWalker: './models/zombie_walker.glb',
  zombieRunner: './models/zombie_runner.glb',
  zombieBrute: './models/zombie_brute.glb',
  zombieSpitter: './models/zombie_spitter.glb',
  heroPoliceCruiser: './models/hero_props/hero_police_cruiser.glb',
  heroMrapConvoy: './models/hero_props/hero_mrap_convoy.glb',
  heroBurntSedan: './models/hero_props/hero_burnt_sedan.glb',
  heroArmoryStation: './models/hero_props/hero_armory_station.glb',
  heroTrafficGantry: './models/hero_props/hero_traffic_gantry.glb',
  heroPowerCore: './models/defenses/hero_power_core.glb',
  turretSentry: './models/defenses/turret_sentry.glb',
  turretTesla: './models/defenses/turret_tesla.glb',
  turretFlamer: './models/defenses/turret_flamer.glb',
  defenseBarricade: './models/defenses/defense_barricade.glb',
};

const LIGHTMAP_URLS = {
  shellGI: { url: './textures/sector07_lightmap.jpg', flipY: false, srgb: true },
  shellAO: { url: './textures/sector07_ao.jpg', flipY: false, srgb: false },
  groundGI: { url: './textures/sector07_ground_gi.jpg', flipY: true, srgb: true },
  groundAO: { url: './textures/sector07_ground_ao.jpg', flipY: true, srgb: false },
};

const NO_CAST_SHADOW = new Set([
  'barrier',
  'barrier02',
  'barrel',
  'barrel03',
  'airconUnit',
  'militaryCompressor',
  'cementBag',
  'coveredCar',
  'streetLamp',
  'fireHydrant',
  'oldTyre',
  'servicePistol',
  'rifle762',
  'fpsPistol',
  'fpsMp7',
  'fpsRifle',
  'fpsShotgun',
  'fpsLmg',
  'fpsDmr',
  'heroShotgun',
  'heroPoliceCruiser',
  'heroMrapConvoy',
  'heroBurntSedan',
  'heroArmoryStation',
  'heroTrafficGantry',
  'heroPowerCore',
  'turretSentry',
  'turretTesla',
  'turretFlamer',
  'defenseBarricade',
  'ammoBox',
  'medicalBox',
  'militaryCrate',
  'floodLights',
  'cardboardBox',
  'jerrycan',
  'rubbleRocks',
  'trashCan',
  'deadTree',
  'chainlinkFence',
]);

const PISTOL_KEEP = new Set([
  'service_pistol_pistol_a',
  'service_pistol_slide_a',
  'service_pistol_hammer_a',
  'service_pistol_trigger_a',
]);

const RIFLE_EXCLUDE = new Set([
  'bolt_action_rifle_7_62_bullet_54mm',
]);

// Emissive tower-defense materials that must reach the renderer exactly as authored in Blender.
const TD_EMISSIVE_MATERIAL = /^TD_.*Glow|^TD_PilotBlue/;

function prepareStaticModel(scene, key) {
  if (key === 'servicePistol') {
    const toRemove = [];
    scene.traverse((obj) => {
      if (obj !== scene && obj.isMesh && obj.name && !PISTOL_KEEP.has(obj.name)) {
        toRemove.push(obj);
      }
    });
    for (const obj of toRemove) obj.removeFromParent();
  } else if (key === 'rifle762') {
    const toRemove = [];
    scene.traverse((obj) => {
      if (obj !== scene && obj.isMesh && obj.name && RIFLE_EXCLUDE.has(obj.name)) {
        toRemove.push(obj);
      }
    });
    for (const obj of toRemove) obj.removeFromParent();
  }

  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const shouldCast = !NO_CAST_SHADOW.has(key);
  const muteBright = key === 'barrel' || key === 'jerrycan';
  // Tower-defense GLBs: child node names (CoreRotor, CoreBeacon, Head, Base) are never renamed,
  // flattened or removed here, and their emissive materials (TD_*Glow, TD_PilotBlue) are left
  // exactly as authored (emissive colour + emissiveIntensity untouched) so they stay vivid.
  scene.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = shouldCast;
    obj.receiveShadow = true;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      if (TD_EMISSIVE_MATERIAL.test(m.name || '')) continue;
      if ('envMapIntensity' in m) m.envMapIntensity = 0.92;
      if (muteBright && m.color) {
        m.color.multiplyScalar(0.68);
      }
    }
  });

  return { scene, box, size, center, minY: box.min.y };
}

async function fetchHeroManifest() {
  try {
    const res = await fetch('./models/hero/manifest.json', { cache: 'no-cache' });
    if (!res.ok) return {};
    const json = await res.json();
    return json && typeof json === 'object' ? json : {};
  } catch {
    return {};
  }
}

function loadLightmapTexture(loader, { url, flipY, srgb }) {
  return new Promise((resolve) => {
    loader.load(
      url,
      (tex) => {
        tex.flipY = flipY;
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;
        resolve(tex);
      },
      undefined,
      () => resolve(null),
    );
  });
}

/**
 * Loads all CC0 Poly Haven photogrammetry models, the Cycles-baked Sector 07 architectural shell
 * + GI/AO lightmaps, rigged Soldier.glb, and any optional drop-in overrides in public/models/hero/.
 */
export async function loadModelLibrary(onProgress) {
  const gltfLoader = new GLTFLoader();
  const texLoader = new THREE.TextureLoader();

  const heroManifest = await fetchHeroManifest();
  const modelPaths = { ...BASE_MODEL_PATHS };
  const heroSlots = {};
  const heroMap = {
    zombie: 'soldier',
    pistol: 'servicePistol',
    rifle: 'rifle762',
    shotgun: 'heroShotgun',
    vehicle: 'heroVehicle',
  };
  for (const [slot, targetKey] of Object.entries(heroMap)) {
    const fname = heroManifest[slot];
    if (typeof fname === 'string' && fname.trim().length > 0) {
      const clean = fname.trim().replace(/^\/+/, '');
      modelPaths[targetKey] = `./models/hero/${clean}`;
      heroSlots[slot] = modelPaths[targetKey];
    }
  }

  const entries = Object.entries(modelPaths);
  const models = {};
  const lightmaps = {};
  let done = 0;

const RIGGED_KEYS = new Set(['soldier', 'zombieWalker', 'zombieRunner', 'zombieBrute', 'zombieSpitter']);

  const modelPromise = Promise.all(
    entries.map(async ([key, url]) => {
      try {
        const gltf = await gltfLoader.loadAsync(url);
        if (RIGGED_KEYS.has(key)) {
          gltf.scene.updateMatrixWorld(true);
          gltf.scene.traverse((obj) => {
            if (!obj.isMesh) return;
            obj.castShadow = false;
            obj.receiveShadow = true;
            obj.frustumCulled = false;
          });
          models[key] = {
            scene: gltf.scene,
            animations: gltf.animations || [],
            isHeroOverride: key === 'soldier' && Boolean(heroSlots.zombie),
          };
        } else if (key === 'sectorShell') {
          gltf.scene.updateMatrixWorld(true);
          models.sectorShell = { scene: gltf.scene };
        } else {
          models[key] = prepareStaticModel(gltf.scene, key);
        }
      } catch (err) {
        console.warn(`[DEADFALL] Optional model "${key}" failed to load (${url}):`, err);
        models[key] = null;
      } finally {
        done += 1;
        onProgress?.(done, entries.length, key);
      }
    }),
  );

  const lmPromise = Promise.all(
    Object.entries(LIGHTMAP_URLS).map(async ([key, cfg]) => {
      lightmaps[key] = await loadLightmapTexture(texLoader, cfg);
    }),
  );

  await Promise.all([modelPromise, lmPromise]);

  function cloneProp(key, opts = {}) {
    const entry = models[key];
    if (!entry || !entry.scene) return null;
    const wrapper = new THREE.Group();
    const clone = entry.scene.clone(true);

    let s = opts.scale ?? 1;
    if (opts.height && entry.size && entry.size.y > 1e-4) {
      s = opts.height / entry.size.y;
    } else if (opts.maxDim && entry.size) {
      const m = Math.max(entry.size.x, entry.size.y, entry.size.z);
      if (m > 1e-4) s = opts.maxDim / m;
    }

    clone.scale.setScalar(s);
    if (entry.center) {
      clone.position.set(-entry.center.x * s, -entry.minY * s, -entry.center.z * s);
    }

    if (opts.castShadow === false || opts.receiveShadow === false || opts.desaturate) {
      clone.traverse((obj) => {
        if (!obj.isMesh) return;
        if (opts.castShadow === false) obj.castShadow = false;
        if (opts.receiveShadow === false) obj.receiveShadow = false;
      });
    }

    wrapper.add(clone);
    wrapper.userData.modelKey = key;
    return wrapper;
  }

  function cloneViewmodel(key) {
    const entry = models[key];
    if (!entry || !entry.scene) return null;
    const root = entry.scene.clone(true);
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.frustumCulled = false;
      obj.castShadow = false;
      obj.receiveShadow = false;
      const tune = (mat) => {
        if (!mat || !('envMapIntensity' in mat)) return mat;
        const c = mat.clone();
        const name = c.name || '';
        const isHandOrSleeve = /VanguardBodyMat|FPS_SleeveMat|FPS_CuffMat/i.test(name);
        const isPolymer = /Polymer|Rubber|FDE|ShellRed/i.test(name);
        if (isHandOrSleeve) {
          c.side = THREE.DoubleSide;
          c.envMapIntensity = 0.42;
          if (/VanguardBodyMat/i.test(name)) {
            c.roughness = 0.86;
            c.metalness = 0.05;
          }
        } else if (isPolymer) {
          c.envMapIntensity = 0.45;
        } else if (/Gun_Anodized|Gun_Parkerized/i.test(name)) {
          // Deep matte anodized tactical steel: restrained HDRI reflection so bevels gleam without turning chrome
          c.envMapIntensity = 0.54;
          if (c.color) c.color.multiplyScalar(0.66);
          c.roughness = Math.max(c.roughness ?? 0.36, 0.42);
        } else if (/Gun_Steel|Gun_Bolt|Gun_Brass/i.test(name)) {
          c.envMapIntensity = 0.82;
        } else {
          c.envMapIntensity = 0.68;
        }
        if (/Gun_Lens/i.test(name)) {
          c.transparent = true;
          c.depthWrite = false;
          c.opacity = 0.14;
        }
        return c;
      };
      obj.material = Array.isArray(obj.material) ? obj.material.map(tune) : tune(obj.material);
    });
    return root;
  }

  const ZOMBIE_KEY_MAP = {
    walker: 'zombieWalker',
    runner: 'zombieRunner',
    brute: 'zombieBrute',
    spitter: 'zombieSpitter',
  };

  function cloneZombie(type = 'walker') {
    const key = ZOMBIE_KEY_MAP[type] || 'soldier';
    const entry = models[key] || models.soldier;
    if (!entry || !entry.scene) return null;
    const root = SkeletonUtils.clone(entry.scene);
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.castShadow = false;
      obj.receiveShadow = true;
      obj.frustumCulled = false;
    });
    return { root, animations: entry.animations || [], variantKey: models[key] ? key : 'soldier' };
  }

  function cloneSoldier() {
    return cloneZombie('walker');
  }

  return {
    models,
    lightmaps,
    heroSlots,
    soldier: models.soldier || null,
    sectorShell: models.sectorShell || null,
    cloneProp,
    cloneViewmodel,
    cloneZombie,
    cloneSoldier,
    loadedCount: Object.values(models).filter(Boolean).length,
    totalCount: entries.length,
  };
}
