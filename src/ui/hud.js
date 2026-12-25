// DEADFALL — HUD controller.
// Owns every DOM overlay: tactical HUD, title screen, pause/settings, after-action report.

const COMPASS_PX_PER_DEG = 3;
const COMPASS_HALF_FOV_DEG = 62;
const MAX_THREAT_TICKS = 8;
const MAX_KILLFEED = 5;
const COMPASS_LABELS = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
const PICKUP_TEXT = {
  ammo: 'AMMUNITION RESUPPLIED',
  medkit: 'MEDKIT APPLIED',
  grenade: 'ORDNANCE ACQUIRED',
};

const WEAPON_SLOTS = 6;
const CATEGORY_LABELS = {
  sidearm: 'SIDEARM',
  smg: 'SMG',
  rifle: 'CARBINE',
  shotgun: 'SHOTGUN',
  lmg: 'LMG',
  sniper: 'MARKSMAN',
};

// ---- v7 tower defense ----
const RADAR_SIZE = 108; // CSS px
const RADAR_RANGE = 38; // world metres mapped to the radar radius
const RADAR_INTERVAL = 0.05; // ~20Hz redraw
const TAU = Math.PI * 2;
const DEFAULT_CORE_POS = { x: 0, z: 14 };
const DEFAULT_BOSS_NAME = 'ALPHA JUGGERNAUT';
const PAD_ACTIONS = new Set(['place', 'upgrade', 'repair', 'sell']);
const TD_KEY_HINTS = [['E', 'Build/Up'], ['X', 'Turret'], ['H', 'Repair'], ['V', 'Sell'], ['ENTER', 'Start']];
const COL_CORE = '#38d8ff';
const COL_TURRET = '#4cff88';
const COL_ALERT = '#d9433c';
const COL_BONE = '#ece9de';
const COL_AMBER = '#d6a13c';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const _cssColors = new Map();
/** 0xRRGGBB number (or CSS string) -> CSS colour string, cached. */
function cssColor(c, fallback = COL_TURRET) {
  if (typeof c === 'string') return c;
  if (!Number.isFinite(c)) return fallback;
  let s = _cssColors.get(c);
  if (!s) {
    s = `#${(c & 0xffffff).toString(16).padStart(6, '0')}`;
    _cssColors.set(c, s);
  }
  return s;
}

/** Integer percent; anything still alive never reads 0%. */
function pct(hp, max) {
  if (!(max > 0) || !(hp > 0)) return 0;
  return Math.max(1, Math.round(clamp(hp / max, 0, 1) * 100));
}

function bossRatio(b) {
  if (Number.isFinite(b.hpRatio)) return clamp(b.hpRatio, 0, 1);
  const hp = b.hp ?? b.health;
  const max = b.maxHp ?? b.maxHealth;
  return max > 0 ? clamp(hp / max, 0, 1) : 1;
}

function diamondPath(ctx, x, y, r) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
}
const pad = (n, len = 2) => String(Math.max(0, Math.floor(n))).padStart(len, '0');
const money = (n) => `$${Math.max(0, Math.round(Number(n) || 0)).toLocaleString('en-US')}`;

/** Tiny DOM builder: h('div', 'cls', 'text') or h('div', 'cls', [children]). */
function h(tag, className = '', content = null) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (Array.isArray(content)) el.append(...content.filter(Boolean));
  else if (content !== null && content !== undefined) el.textContent = String(content);
  return el;
}

function wrapPi(a) {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

/** Write textContent only when it actually changed. */
function setText(el, value) {
  if (el.__v !== value) {
    el.__v = value;
    el.textContent = value;
  }
}

function setClass(el, name, on) {
  const key = `__c_${name}`;
  on = !!on;
  if (el[key] !== on) {
    el[key] = on;
    el.classList.toggle(name, on);
  }
}

function setDisabled(el, on) {
  on = !!on;
  if (el.__d !== on) {
    el.__d = on;
    el.disabled = on;
  }
}

function setScaleX(el, ratio) {
  const q = Math.round(clamp(ratio, 0, 1) * 500);
  if (el.__sx !== q) {
    el.__sx = q;
    el.style.transform = `scaleX(${(q / 500).toFixed(3)})`;
  }
}

/** Cached CSS custom property write (used for per-defense accent colours). */
function setAccent(el, color) {
  if (el.__acc !== color) {
    el.__acc = color;
    el.style.setProperty('--c', color);
  }
}

/** Restart a CSS animation driven by a class. */
function retrigger(el, cls = 'show') {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

export class HUD {
  constructor() {
    // ---- callback hooks (assigned by main.js) ----
    this.onDeploy = null;
    this.onResume = null;
    this.onRedeploy = null;
    this.onAbort = null;
    this.onQuality = null; // (level: 'ultra'|'high'|'medium')
    this.onSensitivity = null; // (multiplier: number)
    this.onMute = null; // (muted: boolean)
    this.onArmoryBuy = null; // (kind: 'weapon'|'supply', id: string)
    this.onArmoryClose = null;
    // (action, arg): 'select' (type id) | 'place' | 'upgrade' | 'repair' | 'sell' (pad index) | 'repairCore' | 'upgradeCore'
    this.onDefenseAction = null;

    this.armoryOpen = false;
    this.armoryTab = 'weapons';
    this.quality = 'high';
    this.muted = false;
    this.ready = false;

    // ---- element bindings ----
    this.el = {
      hud: $('hud'),
      title: $('screen-title'),
      pause: $('screen-pause'),
      gameover: $('screen-gameover'),

      backendBadge: $('backend-badge'),
      backendName: $('backend-name'),
      bootStatus: $('boot-status'),
      btnDeploy: $('btn-deploy'),
      btnResume: $('btn-resume'),
      btnRedeploy: $('btn-redeploy'),
      btnAbort: $('btn-abort'),
      btnMute: $('btn-mute'),
      btnSettings: $('btn-settings'),
      pauseTitle: $('pause-title'),
      pauseKicker: $('pause-kicker'),
      weaponStrip: $('weapon-strip'),
      sensSlider: $('sens-slider'),
      sensValue: $('sens-value'),

      compass: $('compass'),
      compassStrip: $('compass-strip'),
      compassThreats: $('compass-threats'),
      compassHeading: $('compass-heading'),
      waveLabel: $('wave-label'),
      infectedLabel: $('infected-label'),

      fps: $('fps-value'),
      perfBackend: $('perf-backend'),
      killfeed: $('killfeed'),

      crosshair: $('crosshair'),
      hitmarker: $('hitmarker'),
      hitmarkerHead: $('hitmarker-head'),
      damageLayer: $('damage-layer'),
      banner: $('banner'),
      bannerTitle: $('banner-title'),
      bannerSub: $('banner-sub'),
      toast: $('toast'),

      healthFill: $('health-fill'),
      healthValue: $('health-value'),
      staminaFill: $('stamina-fill'),
      flashlight: $('flashlight-ind'),

      weaponName: $('weapon-name'),
      ammoCurrent: $('ammo-current'),
      ammoReserve: $('ammo-reserve'),
      reloadFill: $('reload-fill'),
      fragCount: $('frag-count'),
      flareCount: $('flare-count'),

      aarWave: $('aar-wave'),
      aarKills: $('aar-kills'),
      aarHeadshots: $('aar-headshots'),
      aarAccuracy: $('aar-accuracy'),
      aarScore: $('aar-score'),
      aarKicker: document.querySelector('#screen-gameover .panel-kicker'),
    };
    this._aarKickerDefault = this.el.aarKicker?.textContent || 'OPERATOR KIA // SIGNAL LOST';
    this.qualityButtons = Array.from(document.querySelectorAll('[data-quality]'));

    this._gap = -1;
    this._activeSlot = -1;
    this._compassX = null;
    this._reload = -1;
    this._health = -1;
    this._stamina = -1;
    this._armor = -1;
    this._credits = null;
    this._popSum = 0;
    this._popAt = 0;
    this._weaponCards = new Map(); // id -> { root, btn, item }
    this._supplyCards = new Map(); // id -> { root, btn, item }
    this._defenseCards = new Map(); // id -> { root, btn, item }
    this._padCards = []; // [{ root, status, deploy, up, rep, sell }]
    this._armoryCredits = 0;
    this._interactSig = '';
    this._radarT = RADAR_INTERVAL; // draw on the first frame
    this._radarClock = 0;
    this._radarCtx = null;
    this._radarDpr = 1;

    this._buildGameplayExtras();
    this._buildTacticalHud();
    this._buildArmory();
    this.setArmoryTab('weapons');
    this._buildCompass();
    this._bindEvents();
    this.setQuality(this.quality);
  }

  // ------------------------------------------------------------------ setup

  /** Credits line, kevlar bar, 6-slot strip, armory interact badge (index.html only ships the base HUD). */
  _buildGameplayExtras() {
    const e = this.el;

    // Top-left: $credits + [TAB] ARMORY under the wave readout.
    e.creditsValue = h('span', 'credits-value', '$0');
    e.creditPop = h('span', 'credit-pop');
    e.creditsRow = h('div', '', [e.creditsValue, h('span', 'credits-tag', '[TAB] ARMORY'), e.creditPop]);
    e.creditsRow.id = 'credits-row';
    $('hud-top')?.appendChild(e.creditsRow);

    // Bottom-left: kevlar bar between health and stamina, only visible while armor > 0.
    e.armorFill = h('div', 'bar-fill');
    e.armorFill.id = 'armor-fill';
    e.armorBar = h('div', 'bar bar-armor', [e.armorFill]);
    const healthBar = e.healthFill?.parentElement;
    if (healthBar) healthBar.after(e.armorBar);
    else $('vitals')?.appendChild(e.armorBar);

    // Bottom-right: compact numeric strip, one chip per weapon slot.
    this.slots = [];
    if (e.weaponStrip) {
      e.weaponStrip.replaceChildren();
      for (let i = 0; i < WEAPON_SLOTS; i++) {
        const slot = h('div', 'slot locked', [h('b', '', i + 1)]);
        slot.dataset.slot = String(i);
        e.weaponStrip.appendChild(slot);
        this.slots.push(slot);
      }
    }

    // Centre-bottom: contextual interact badge (build pad / defense / core / armory station).
    // Its children are rebuilt by _updateInteract only when the prompt actually changes.
    e.interact = h('div');
    e.interact.id = 'interact-badge';
    e.hud?.appendChild(e.interact);

    // The pause panel's key legend predates the 6-slot arsenal, the armory and tower defense.
    for (const kbd of document.querySelectorAll('.controls-grid kbd')) {
      if (kbd.textContent.trim() !== '1 2 3') continue;
      kbd.textContent = '1-6';
      const hint = h('span', '', [h('kbd', '', 'TAB'), document.createTextNode('Armory')]);
      kbd.closest('.controls-grid')?.appendChild(hint);
      break;
    }
    const legend = document.querySelector('.controls-grid');
    if (legend) {
      for (const [key, label] of TD_KEY_HINTS) {
        legend.appendChild(h('span', 'td-hint', [h('kbd', '', key), document.createTextNode(label)]));
      }
    }
  }

  /** v7 tower-defense overlays: core integrity, prep pill, boss bar, blueprint chip, radar. */
  _buildTacticalHud() {
    const e = this.el;

    // Top-centre stack. Everything below the core bar is display:none until needed.
    e.corePct = h('b', 'core-pct', '100%');
    e.coreFill = h('i');
    e.corePanel = h('div', 'hidden', [
      h('div', 'td-head', [h('span', '', 'CORE INTEGRITY'), e.corePct]),
      h('div', 'td-bar', [e.coreFill]),
    ]);
    e.corePanel.id = 'core-panel';

    e.coreAlert = h('div', '', 'CORE UNDER ATTACK');
    e.coreAlert.id = 'core-alert';

    e.prepTimer = h('b', '', '--');
    e.prepPill = h('div', '', [
      h('span', 'prep-tag', 'PREP PHASE'),
      h('i', '', '·'),
      e.prepTimer,
      h('span', 'prep-keys', '· [E] BUILD · [X] SWITCH · [ENTER] START'),
    ]);
    e.prepPill.id = 'prep-pill';

    e.bossName = h('span', '', DEFAULT_BOSS_NAME);
    e.bossPct = h('b', '', '100%');
    e.bossFill = h('i');
    e.bossPanel = h('div', '', [h('div', 'td-head', [e.bossName, e.bossPct]), h('div', 'td-bar', [e.bossFill])]);
    e.bossPanel.id = 'boss-panel';

    e.tdTop = h('div', '', [e.corePanel, e.coreAlert, e.prepPill, e.bossPanel]);
    e.tdTop.id = 'td-top';
    e.hud?.appendChild(e.tdTop);

    // Bottom-right: active blueprint chip, floating just above the weapon strip.
    e.bpDot = h('i', 'bp-dot');
    e.bpName = h('span', 'bp-name', 'SENTRY');
    e.bpPrice = h('span', 'bp-price', '$0');
    e.blueprint = h('div', '', [e.bpDot, h('span', 'bp-key', '[X]'), e.bpName, h('span', 'bp-sep', '·'), e.bpPrice]);
    e.blueprint.id = 'blueprint-chip';
    $('weapon-panel')?.appendChild(e.blueprint);

    // Top-right: tactical radar canvas.
    const canvas = document.createElement('canvas');
    canvas.id = 'radar';
    this._radarDpr = clamp(Math.round(window.devicePixelRatio || 1), 1, 2);
    canvas.width = RADAR_SIZE * this._radarDpr;
    canvas.height = RADAR_SIZE * this._radarDpr;
    e.radar = canvas;
    try {
      this._radarCtx = canvas.getContext('2d');
    } catch {
      this._radarCtx = null;
    }
    e.hud?.appendChild(canvas);
  }

  _buildArmory() {
    const e = this.el;
    e.armoryCredits = h('span', 'armory-credits', '$0');
    e.armoryResume = h('button', 'armory-resume', '[TAB / ESC] RESUME');
    e.armoryResume.type = 'button';
    e.armoryGrid = h('div', 'armory-grid');
    e.armorySupplies = h('div', 'armory-supplies');
    e.armoryMsg = h('div', 'armory-msg');

    const header = h('header', 'armory-head', [
      h('div', 'armory-title', [h('span', 'armory-kicker', 'SECTOR 07 //'), h('h2', '', 'TACTICAL COMMAND')]),
      h('div', 'armory-head-right', [
        h('div', 'armory-wallet', [h('span', 'armory-wallet-label', 'SUPPLY CREDITS'), e.armoryCredits]),
        e.armoryResume,
      ]),
    ]);

    // ---- tabs ----
    e.armoryTabs = {};
    const tabBtn = (id, label) => {
      const btn = h('button', 'armory-tab', label);
      btn.type = 'button';
      btn.dataset.tab = id;
      btn.setAttribute('role', 'tab');
      e.armoryTabs[id] = btn;
      return btn;
    };
    const tabs = h('nav', 'armory-tabs', [tabBtn('weapons', 'WEAPONS & GEAR'), tabBtn('defenses', 'DEFENSES & CORE')]);
    tabs.setAttribute('role', 'tablist');

    // ---- tab 2: core control strip + blueprint cards + pad command grid ----
    const cmdBtn = (action, text, cls = '') => {
      const btn = h('button', cls ? `cmd-btn ${cls}` : 'cmd-btn', text);
      btn.type = 'button';
      btn.dataset.defAction = action;
      return btn;
    };
    e.coreLv = h('span', 'core-lv', 'LV.1');
    e.armoryCoreFill = h('i');
    e.armoryCoreHp = h('span', 'core-hp', '1000 / 1000');
    e.btnCoreRepair = cmdBtn('repairCore', 'REPAIR +250 ($200)', 'core');
    e.btnCoreUpgrade = cmdBtn('upgradeCore', 'OVERCHARGE SHIELD +250 MAX ($500)', 'core');
    e.coreStrip = h('div', 'core-strip', [
      h('span', 'core-strip-name', 'POWER CORE'),
      e.coreLv,
      h('span', 'core-strip-bar', [e.armoryCoreFill]),
      e.armoryCoreHp,
      e.btnCoreRepair,
      e.btnCoreUpgrade,
    ]);
    e.armoryDefGrid = h('div', 'armory-def-grid');
    e.armoryPadsGrid = h('div', 'armory-pads-grid');

    e.armoryPanes = {
      weapons: h('div', 'armory-pane', [
        h('div', 'armory-section', 'WEAPONS'),
        e.armoryGrid,
        h('div', 'armory-section', 'TACTICAL SUPPLIES'),
        e.armorySupplies,
      ]),
      defenses: h('div', 'armory-pane', [
        e.coreStrip,
        h('div', 'armory-section', 'DEFENSE BLUEPRINTS'),
        e.armoryDefGrid,
        h('div', 'armory-section', 'TACTICAL BUILD PADS'),
        e.armoryPadsGrid,
      ]),
    };

    const frame = h('div', 'armory-frame', [header, tabs, e.armoryPanes.weapons, e.armoryPanes.defenses, e.armoryMsg]);

    e.armory = h('section', 'hidden', [frame]);
    e.armory.id = 'armory-overlay';
    e.armory.setAttribute('aria-hidden', 'true');
    document.body.appendChild(e.armory);

    e.armoryResume.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.currentTarget.blur?.();
      this.onArmoryClose?.();
    });
    // One delegated listener covers tabs, defense commands and every buy / equip button.
    e.armory.addEventListener('click', (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target) return;

      const tab = target.closest('.armory-tab[data-tab]');
      if (tab) {
        ev.preventDefault();
        tab.blur?.();
        this.setArmoryTab(tab.dataset.tab);
        return;
      }

      const cmd = target.closest('[data-def-action]');
      if (cmd) {
        ev.preventDefault();
        cmd.blur?.();
        const action = cmd.dataset.defAction;
        const raw = cmd.dataset.arg;
        const arg = raw === undefined ? undefined : PAD_ACTIONS.has(action) ? Number(raw) : raw;
        this.onDefenseAction?.(action, arg);
        // Reflect a blueprint pick at once, even if the host refreshes the menu a frame later.
        if (action === 'select') this._applySelectedBlueprint(arg, this._armoryCredits);
        return;
      }

      const btn = target.closest('[data-buy]');
      if (!btn) return;
      ev.preventDefault();
      btn.blur?.();
      this.onArmoryBuy?.(btn.dataset.kind, btn.dataset.buy);
    });
    e.armory.addEventListener('contextmenu', (ev) => ev.preventDefault());
  }

  /**
   * Build the armory cards once.
   * weapons: [{ id, slot, name, category, price, description, damage, rpm, magSize }]
   * supplies: [{ id, name, detail, price }]
   */
  setArmoryCatalog(weapons = [], supplies = []) {
    const e = this.el;
    if (!e.armoryGrid) return;
    const stat = (label, ratio, value) => {
      const fill = h('i');
      fill.style.transform = `scaleX(${clamp(ratio, 0.04, 1).toFixed(3)})`;
      return h('div', 'stat', [h('span', 'stat-label', label), h('span', 'stat-bar', [fill]), h('span', 'stat-value', value)]);
    };
    const buyButton = (kind, id) => {
      const btn = h('button', 'card-btn');
      btn.type = 'button';
      btn.dataset.kind = kind;
      btn.dataset.buy = id;
      return btn;
    };

    this._weaponCards.clear();
    e.armoryGrid.replaceChildren();
    for (const w of weapons) {
      const btn = buyButton('weapon', w.id);
      const root = h('article', 'wcard', [
        h('div', 'wcard-top', [
          h('span', 'wcard-slot', pad(w.slot)),
          h('span', 'wcard-cat', CATEGORY_LABELS[w.category] || String(w.category || '').toUpperCase()),
        ]),
        h('h3', 'wcard-name', String(w.name || w.id).toUpperCase()),
        h('p', 'wcard-desc', w.description || ''),
        h('div', 'wcard-stats', [
          stat('DMG', Math.sqrt((w.damage || 0) / 200), String(Math.round(w.damage || 0))),
          stat('RPM', (w.rpm || 0) / 950, String(Math.round(w.rpm || 0))),
          stat('MAG', Math.sqrt((w.magSize || 0) / 100), String(w.magSize || 0)),
        ]),
        btn,
      ]);
      e.armoryGrid.appendChild(root);
      this._weaponCards.set(w.id, { root, btn, item: w });
    }

    this._supplyCards.clear();
    e.armorySupplies.replaceChildren();
    for (const s of supplies) {
      const btn = buyButton('supply', s.id);
      const root = h('article', 'scard', [
        h('div', 'scard-text', [h('h3', 'scard-name', s.name), h('p', 'scard-detail', s.detail || '')]),
        btn,
      ]);
      e.armorySupplies.appendChild(root);
      this._supplyCards.set(s.id, { root, btn, item: s });
    }
  }

  /**
   * Build the DEFENSES & CORE blueprint cards once.
   * configs: [{ id, name, short, price, maxHp, damage, range, color, desc }] (array or id-keyed object)
   */
  setDefenseCatalog(configs = []) {
    const e = this.el;
    if (!e.armoryDefGrid) return;
    const list = Array.isArray(configs) ? configs : Object.values(configs || {});
    const stat = (label, ratio, value) => {
      const fill = h('i');
      fill.style.transform = `scaleX(${clamp(ratio, 0.04, 1).toFixed(3)})`;
      return h('div', 'stat', [h('span', 'stat-label', label), h('span', 'stat-bar', [fill]), h('span', 'stat-value', value)]);
    };

    this._defenseCards.clear();
    e.armoryDefGrid.replaceChildren();
    for (const c of list) {
      if (!c || !c.id) continue;
      const btn = h('button', 'cmd-btn primary', `SELECT (${money(c.price)})`);
      btn.type = 'button';
      btn.dataset.defAction = 'select';
      btn.dataset.arg = c.id;
      const root = h('article', 'dcard', [
        h('div', 'dcard-top', [h('i', 'dcard-pip'), h('h3', 'dcard-name', String(c.name || c.id).toUpperCase())]),
        h('p', 'dcard-desc', c.desc || c.description || ''),
        h('div', 'wcard-stats', [
          stat('DMG', (c.damage || 0) / 60, String(Math.round(c.damage || 0))),
          stat('RNG', (c.range || 0) / 24, `${Math.round(c.range || 0)}M`),
          stat('HP', (c.maxHp || 0) / 700, String(Math.round(c.maxHp || 0))),
        ]),
        btn,
      ]);
      root.style.setProperty('--c', cssColor(c.color));
      e.armoryDefGrid.appendChild(root);
      this._defenseCards.set(c.id, { root, btn, item: c });
    }
  }

  /** tabName: 'weapons' | 'defenses'. Returns the tab that is now active. */
  setArmoryTab(tabName) {
    const e = this.el;
    const tab = tabName === 'defenses' ? 'defenses' : 'weapons';
    this.armoryTab = tab;
    for (const id of Object.keys(e.armoryTabs || {})) {
      const on = id === tab;
      e.armoryTabs[id].classList.toggle('active', on);
      e.armoryTabs[id].setAttribute('aria-selected', on ? 'true' : 'false');
      e.armoryPanes[id]?.classList.toggle('hidden', !on);
    }
    e.armory?.setAttribute('data-tab', tab);
    return tab;
  }

  /** One compact command card per build pad; rebuilt only if the pad count changes. */
  _ensurePadCards(pads) {
    if (this._padCards.length === pads.length) return;
    const grid = this.el.armoryPadsGrid;
    const btn = (action, index, cls) => {
      const b = h('button', cls ? `cmd-btn ${cls}` : 'cmd-btn');
      b.type = 'button';
      b.dataset.defAction = action;
      b.dataset.arg = String(index);
      return b;
    };
    this._padCards = [];
    grid.replaceChildren();
    pads.forEach((p, i) => {
      const index = Number.isInteger(p?.id) ? p.id : i;
      const status = h('div', 'pcard-status', 'EMPTY');
      const deploy = btn('place', index, 'primary');
      const up = btn('upgrade', index, '');
      const rep = btn('repair', index, '');
      const sell = btn('sell', index, 'sell');
      const label = h('div', 'pcard-label', [h('b', '', pad(i + 1)), String(p?.label || `PAD ${i + 1}`).toUpperCase()]);
      const root = h('article', 'pcard', [label, status, h('div', 'pcard-actions', [deploy, up, rep, sell])]);
      grid.appendChild(root);
      this._padCards.push({ root, status, deploy, up, rep, sell });
    });
  }

  /** Mark the active blueprint on the cards, the pad DEPLOY buttons and the HUD chip. */
  _applySelectedBlueprint(id, credits = 0, fallbackConfig = null) {
    const cfg = this._defenseCards.get(id)?.item || fallbackConfig;
    for (const [cid, card] of this._defenseCards) {
      const selected = cid === id;
      const price = card.item.price || 0;
      setText(card.btn, selected ? 'SELECTED' : `SELECT (${money(price)})`);
      setClass(card.root, 'selected', selected);
      setClass(card.root, 'unaffordable', credits < price);
      setDisabled(card.btn, selected);
    }
    if (!cfg) return;
    const price = cfg.price || 0;
    const text = `DEPLOY ${String(cfg.short || cfg.name || cfg.id || '').toUpperCase()} (${money(price)})`;
    for (const pc of this._padCards) {
      setText(pc.deploy, text);
      setClass(pc.deploy, 'denied', credits < price);
    }
    this._updateBlueprint(cfg, credits);
  }

  /** d = DefenseSystem.getState() */
  _updateDefensePane(d, credits = 0) {
    const e = this.el;
    if (!d || !e.coreStrip) return;

    // ---- core control strip ----
    const maxHp = d.coreMaxHp || 0;
    const hp = Math.max(0, d.coreHp || 0);
    const ratio = maxHp > 0 ? clamp(hp / maxHp, 0, 1) : 0;
    setScaleX(e.armoryCoreFill, ratio);
    setText(e.coreLv, `LV.${d.coreLevel || 1}`);
    setText(e.armoryCoreHp, `${Math.ceil(hp)} / ${Math.round(maxHp)}`);
    setClass(e.coreStrip, 'warn', ratio <= 0.55 && ratio > 0.3);
    setClass(e.coreStrip, 'crit', ratio <= 0.3);

    const full = hp >= maxHp;
    const repairCost = d.coreRepairCost ?? 200;
    setText(e.btnCoreRepair, full ? 'CORE AT FULL INTEGRITY' : `REPAIR +250 (${money(repairCost)})`);
    setDisabled(e.btnCoreRepair, full);
    setClass(e.btnCoreRepair, 'denied', !full && credits < repairCost);

    const maxed = (d.coreLevel || 1) >= (d.maxCoreLevel ?? 3);
    const upgradeCost = d.coreUpgradeCost ?? 500;
    setText(e.btnCoreUpgrade, maxed ? 'SHIELD AT MAX LEVEL' : `OVERCHARGE SHIELD +250 MAX (${money(upgradeCost)})`);
    setDisabled(e.btnCoreUpgrade, maxed);
    setClass(e.btnCoreUpgrade, 'denied', !maxed && credits < upgradeCost);

    // ---- pad command grid ----
    const pads = Array.isArray(d.pads) ? d.pads : [];
    this._ensurePadCards(pads);
    const repairPrice = d.repairCost ?? 100;
    for (let i = 0; i < this._padCards.length; i++) {
      const pc = this._padCards[i];
      const s = pads[i]?.defense || null;
      setClass(pc.root, 'occupied', !!s);
      setClass(pc.deploy, 'hidden', !!s);
      setClass(pc.up, 'hidden', !s);
      setClass(pc.sell, 'hidden', !s);
      if (!s) {
        setText(pc.status, 'EMPTY');
        setClass(pc.rep, 'hidden', true);
        setClass(pc.status, 'warn', false);
        setClass(pc.status, 'crit', false);
        continue;
      }
      const hpPct = pct(s.hp, s.maxHp);
      setAccent(pc.root, cssColor(s.color));
      setText(pc.status, `${String(s.short || s.type || '').toUpperCase()} LV.${s.level || 1} · ${hpPct}%`);
      setClass(pc.status, 'warn', hpPct <= 60 && hpPct > 30);
      setClass(pc.status, 'crit', hpPct <= 30);

      const canLevel = s.upgradeCost !== null && s.upgradeCost !== undefined;
      setText(pc.up, canLevel ? `UP ${money(s.upgradeCost)}` : 'MAX');
      setDisabled(pc.up, !canLevel);
      setClass(pc.up, 'denied', canLevel && credits < s.upgradeCost);

      const damaged = s.hp < s.maxHp * 0.99;
      setClass(pc.rep, 'hidden', !damaged);
      setText(pc.rep, `REP ${money(repairPrice)}`);
      setClass(pc.rep, 'denied', credits < repairPrice);
      setText(pc.sell, `SELL ${money(s.sellRefund)}`);
    }

    this._applySelectedBlueprint(d.selectedType, credits, d.selectedConfig || null);
  }

  _buildCompass() {
    const strip = this.el.compassStrip;
    const frag = document.createDocumentFragment();
    // Three full turns so the strip can scroll seamlessly in either direction.
    for (let deg = -360; deg <= 720; deg += 15) {
      const x = (deg + 360) * COMPASS_PX_PER_DEG;
      const norm = ((deg % 360) + 360) % 360;
      const label = COMPASS_LABELS[norm];
      const tick = document.createElement('i');
      tick.className = label ? 'c-tick major' : 'c-tick';
      tick.style.left = `${x}px`;
      frag.appendChild(tick);
      if (label) {
        const l = document.createElement('span');
        l.className = norm % 90 === 0 ? 'c-label cardinal' : 'c-label';
        l.style.left = `${x}px`;
        l.textContent = label;
        frag.appendChild(l);
      }
    }
    strip.appendChild(frag);

    this.threatTicks = [];
    for (let i = 0; i < MAX_THREAT_TICKS; i++) {
      const t = document.createElement('i');
      t.className = 'threat';
      t.style.opacity = '0';
      this.el.compassThreats.appendChild(t);
      this.threatTicks.push(t);
    }
  }

  _bindEvents() {
    const e = this.el;
    const stop = (fn) => (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      ev.currentTarget.blur?.();
      fn(ev);
    };

    e.btnDeploy.addEventListener('click', stop(() => this.ready && this.onDeploy?.()));
    // The pause panel doubles as the title-screen settings panel.
    e.btnResume.addEventListener('click', stop(() => (this._settingsOpen ? this.closeSettings() : this.onResume?.())));
    e.btnSettings?.addEventListener('click', stop(() => this.openSettings()));
    document.addEventListener('keydown', (ev) => {
      if (this._settingsOpen && ev.code === 'Escape') this.closeSettings();
    });
    e.btnRedeploy.addEventListener('click', stop(() => this.onRedeploy?.()));
    e.btnAbort.addEventListener('click', stop(() => this.onAbort?.()));

    e.btnMute.addEventListener('click', stop(() => {
      this.setMuted(!this.muted);
      this.onMute?.(this.muted);
    }));

    e.sensSlider.addEventListener('input', () => {
      const v = parseFloat(e.sensSlider.value) || 1;
      setText(e.sensValue, v.toFixed(2));
      this.onSensitivity?.(v);
    });

    for (const btn of this.qualityButtons) {
      btn.addEventListener('click', stop(() => {
        const q = btn.dataset.quality;
        this.setQuality(q);
        this.onQuality?.(q);
      }));
    }
  }

  // ------------------------------------------------------------------ boot / settings sync

  setBootStatus(text, isError = false) {
    const el = this.el.bootStatus;
    el.textContent = text;
    el.classList.toggle('error', isError);
    el.classList.remove('ready');
    if (isError) {
      this.el.backendBadge.classList.add('error');
      this.el.backendName.textContent = 'OFFLINE';
    }
  }

  setReady() {
    this.ready = true;
    this.el.btnDeploy.disabled = false;
    this.el.bootStatus.textContent = 'SECTOR FEED LIVE — AWAITING OPERATOR';
    this.el.bootStatus.classList.add('ready');
  }

  setBackend(name) {
    const label = String(name || 'UNKNOWN').toUpperCase();
    this.el.backendName.textContent = `${label} LIVE`;
    this.el.backendBadge.classList.toggle('fallback', !/webgpu/i.test(label));
    this.el.perfBackend.textContent = label;
  }

  setQuality(level) {
    this.quality = level;
    for (const btn of this.qualityButtons) {
      btn.classList.toggle('active', btn.dataset.quality === level);
    }
  }

  setSensitivity(mult) {
    this.el.sensSlider.value = String(mult);
    setText(this.el.sensValue, Number(mult).toFixed(2));
  }

  setMuted(muted) {
    this.muted = !!muted;
    this.el.btnMute.textContent = this.muted ? 'SOUND OFF' : 'SOUND ON';
    this.el.btnMute.classList.toggle('muted', this.muted);
  }

  /** names: display names in slot order (index 0..5). The strip shows numbers; names become tooltips. */
  setWeaponNames(names = []) {
    this.slots.forEach((slot, i) => {
      if (names[i]) slot.title = String(names[i]).toUpperCase();
    });
  }

  // ------------------------------------------------------------------ armory

  /**
   * state = { credits, owned: string[], equippedId, health, maxHealth, armor, maxArmor,
   *           defenses?: DefenseSystem.getState(), tab?: 'weapons' | 'defenses' }
   */
  showArmory(state) {
    const e = this.el;
    if (!e.armory) return;
    this.armoryOpen = true;
    this.setArmoryMessage('');
    if (state?.tab) this.setArmoryTab(state.tab);
    if (state) this.updateArmory(state);
    e.armory.classList.remove('hidden');
    e.hud.classList.add('armory-open');
  }

  hideArmory() {
    const e = this.el;
    this.armoryOpen = false;
    e.armory?.classList.add('hidden');
    e.hud?.classList.remove('armory-open');
  }

  updateArmory({ credits = 0, owned = [], equippedId = null, health = 0, maxHealth = 100, armor = 0, maxArmor = 100, defenses = null } = {}) {
    const e = this.el;
    if (!e.armory) return;
    this._armoryCredits = credits;
    setText(e.armoryCredits, money(credits));
    if (defenses) this._updateDefensePane(defenses, credits);

    for (const [id, card] of this._weaponCards) {
      const isOwned = owned.includes(id);
      const isEquipped = isOwned && id === equippedId;
      const price = card.item.price || 0;
      const afford = credits >= price;
      setText(card.btn, isEquipped ? 'EQUIPPED' : isOwned ? 'EQUIP' : `BUY ${money(price)}`);
      setClass(card.root, 'owned', isOwned);
      setClass(card.root, 'equipped', isEquipped);
      setClass(card.root, 'unaffordable', !isOwned && !afford);
      // Unaffordable buttons stay clickable so the click can answer with the "denied" cue.
      card.btn.disabled = isEquipped;
    }

    const full = { armor: armor >= maxArmor, medkit: health >= maxHealth };
    for (const [id, card] of this._supplyCards) {
      const price = card.item.price || 0;
      const maxed = !!full[id];
      setText(card.btn, maxed ? 'FULL' : money(price));
      setClass(card.root, 'maxed', maxed);
      setClass(card.root, 'unaffordable', !maxed && credits < price);
    }
  }

  /** One-line purchase feedback at the foot of the armory. variant: 'ok' | 'denied' | '' */
  setArmoryMessage(text, variant = '') {
    const el = this.el.armoryMsg;
    if (!el) return;
    el.textContent = text || '';
    el.className = variant ? `armory-msg ${variant}` : 'armory-msg';
    if (text) retrigger(el);
    else el.classList.remove('show');
  }

  /** Brief +$XXX tick beside the credits counter; rapid kills merge into one total. */
  showCreditGain(amount) {
    const el = this.el.creditPop;
    amount = Math.round(Number(amount) || 0);
    if (!el || amount <= 0) return;
    const now = performance.now();
    this._popSum = now - this._popAt < 1100 ? this._popSum + amount : amount;
    this._popAt = now;
    el.textContent = `+${money(this._popSum)}`;
    retrigger(el);
  }

  /** Free-text toast (locked slot, purchase confirmation). */
  showToast(text, variant = '') {
    const toast = this.el.toast;
    toast.textContent = String(text || '');
    toast.className = variant;
    retrigger(toast);
  }

  // ------------------------------------------------------------------ screens

  showTitle() {
    this.hideArmory();
    this.el.title.classList.remove('hidden');
    this.el.pause.classList.add('hidden');
    this.el.gameover.classList.add('hidden');
    this.el.hud.classList.add('hidden');
    document.body.classList.remove('low-health');
    document.body.__c_low = undefined;
  }

  showGameplay() {
    this._setPauseMode(false);
    this.el.title.classList.add('hidden');
    this.el.pause.classList.add('hidden');
    this.el.gameover.classList.add('hidden');
    this.el.hud.classList.remove('hidden');
  }

  showPause() {
    this._setPauseMode(false);
    this.el.pause.classList.remove('hidden');
  }

  /** Title-screen SETTINGS: reuse the pause panel without the mission controls. */
  openSettings() {
    this._setPauseMode(true);
    this.el.pause.classList.remove('hidden');
  }

  closeSettings() {
    this._setPauseMode(false);
    this.el.pause.classList.add('hidden');
  }

  _setPauseMode(settings) {
    settings = !!settings;
    if (this._settingsOpen === settings) return;
    this._settingsOpen = settings;
    const e = this.el;
    e.pause.classList.toggle('settings-mode', settings);
    if (e.pauseTitle) e.pauseTitle.textContent = settings ? 'SETTINGS' : 'PAUSED';
    if (e.pauseKicker) e.pauseKicker.textContent = settings ? 'SECTOR 07' : 'OPERATION SUSPENDED';
    const label = e.btnResume.querySelector('.btn-text');
    if (label) label.textContent = settings ? 'BACK' : 'RESUME';
  }

  hidePause() {
    this.el.pause.classList.add('hidden');
  }

  /** reason (optional): e.g. 'POWER CORE BREACHED' — shown in the AAR kicker instead of the KIA line. */
  showGameOver({ wave = 0, kills = 0, headshots = 0, accuracy = 0, score = 0, reason = '' } = {}) {
    const e = this.el;
    if (e.aarKicker) {
      e.aarKicker.textContent = reason ? `${String(reason).toUpperCase()} // SIGNAL LOST` : this._aarKickerDefault;
    }
    e.aarWave.textContent = pad(wave);
    e.aarKills.textContent = String(kills);
    e.aarHeadshots.textContent = String(headshots);
    e.aarAccuracy.textContent = `${Math.round(clamp(accuracy, 0, 1) * 100)}%`;
    e.aarScore.textContent = Math.round(score).toLocaleString('en-US');
    this.hideArmory();
    e.pause.classList.add('hidden');
    e.hud.classList.add('hidden');
    e.gameover.classList.remove('hidden');
    document.body.classList.remove('low-health');
    document.body.__c_low = undefined;
  }

  /** Clear transient HUD state for a fresh run. */
  reset() {
    const e = this.el;
    e.killfeed.replaceChildren();
    e.damageLayer.replaceChildren();
    e.banner.classList.remove('show');
    e.toast.classList.remove('show');
    e.hitmarker.classList.remove('show', 'kill');
    e.hitmarkerHead.classList.remove('show', 'kill');
    for (const t of this.threatTicks) t.style.opacity = '0';
    clearTimeout(this._stripTimer);
    e.weaponStrip?.classList.remove('show');
    this.hideArmory();
    e.creditPop?.classList.remove('show');
    this._popSum = 0;
    this._popAt = 0;
    if (e.interact) setClass(e.interact, 'show', false);
    if (e.coreAlert) setClass(e.coreAlert, 'show', false);
    if (e.prepPill) setClass(e.prepPill, 'show', false);
    if (e.bossPanel) setClass(e.bossPanel, 'show', false);
    this._radarT = RADAR_INTERVAL;
    document.body.classList.remove('low-health');
    document.body.__c_low = undefined;
  }

  // ------------------------------------------------------------------ events

  showHitmarker(isHeadshot = false, isKill = false) {
    const { hitmarker, hitmarkerHead } = this.el;
    hitmarker.classList.toggle('kill', isKill);
    retrigger(hitmarker);
    if (isHeadshot) {
      hitmarkerHead.classList.toggle('kill', isKill);
      retrigger(hitmarkerHead);
    }
  }

  /** angle: radians relative to the player's view (0 = front, +PI/2 = right, ±PI = behind). */
  showDamage(angle = 0) {
    const layer = this.el.damageLayer;
    while (layer.childElementCount >= 4) layer.firstElementChild.remove();
    const wrap = document.createElement('div');
    wrap.className = 'dmg-arc';
    wrap.style.transform = `rotate(${(Number.isFinite(angle) ? angle : 0).toFixed(4)}rad)`;
    wrap.innerHTML =
      '<svg viewBox="-200 -200 400 400">' +
      '<path d="M -86 -152 A 175 175 0 0 1 86 -152"/>' +
      '<path class="inner" d="M -70 -150 A 166 166 0 0 1 70 -150"/>' +
      '</svg>';
    layer.appendChild(wrap);
    setTimeout(() => wrap.remove(), 1300);
  }

  showBanner(title, sub = '', variant = '') {
    const e = this.el;
    e.bannerTitle.textContent = title;
    e.bannerSub.textContent = sub;
    e.banner.classList.toggle('clear', variant === 'clear');
    retrigger(e.banner);
  }

  showWaveBanner(wave) {
    this.showBanner(`WAVE ${pad(wave)}`, wave <= 1 ? 'CONTAIN THE BREACH' : 'INFECTED INBOUND');
  }

  /** kind: '' | 'headshot' | 'frag' */
  addKillFeed(text, points = 0, kind = '') {
    const feed = this.el.killfeed;
    while (feed.childElementCount >= MAX_KILLFEED) feed.firstElementChild.remove();
    const row = document.createElement('div');
    row.className = kind ? `kf ${kind}` : 'kf';
    row.textContent = text;
    if (points > 0) {
      const pts = document.createElement('span');
      pts.className = 'pts';
      pts.textContent = `+${Math.round(points)}`;
      row.appendChild(pts);
    }
    feed.appendChild(row);
    setTimeout(() => row.remove(), 3500);
  }

  showPickup(type) {
    const toast = this.el.toast;
    toast.textContent = PICKUP_TEXT[type] || String(type || 'SUPPLIES').toUpperCase();
    toast.className = type || '';
    retrigger(toast);
  }

  // ------------------------------------------------------------------ per-frame

  /**
   * data = { player, weapon, zombies, heading (radians, 0 = north/-Z, clockwise), fps,
   *          credits, armor, ownedWeapons: string[], nearArmory, weaponSlots: [{ id, owned }] }
   * player / weapon / zombies are the respective getState() snapshots.
   *
   * Optional (v7 tower defense, all backwards-compatible when omitted):
   *   defenses  — DefenseSystem.getState() (core, pads, selected blueprint, hoveredTarget, radarDefenses)
   *   playerPos — { x, z } world position, needed for world-space radar blips
   *   zombies.boss — null | { name?, hp, maxHp, x?, z? }
   *   zombies.radar (or data.radarZombies) — [{ x, z, type?, isBoss? }]; falls back to nearestThreats
   */
  update(dt, data = {}) {
    const { player, weapon, zombies, heading = 0, fps, credits, armor, ownedWeapons, nearArmory, weaponSlots, defenses } = data;
    if (player) this._updateVitals(player, armor);
    if (weapon) this._updateWeapon(weapon, player);
    this._updateSlots(weaponSlots, ownedWeapons);
    this._updateCompass(heading, zombies);
    if (zombies) this._updateWave(zombies);
    if (credits !== undefined) this.setCredits(credits);
    this._updateTactical(defenses, zombies, player, credits);
    this._updateInteract(defenses, nearArmory, player);
    if (this.armoryOpen && defenses) this._updateDefensePane(defenses, credits ?? this._armoryCredits);
    if (fps !== undefined) this.setFps(fps);

    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0.016;
    this._radarClock += step;
    this._radarT += step;
    if (this._radarT >= RADAR_INTERVAL) {
      this._radarT = 0;
      this._drawRadar(data);
    }
  }

  // ------------------------------------------------------------------ tower defense

  /** Core integrity bar, CORE UNDER ATTACK badge, prep pill, boss bar, blueprint chip. */
  _updateTactical(d, zombies, player, credits) {
    const e = this.el;
    if (!e.corePanel) return;

    setClass(e.corePanel, 'hidden', !d);
    if (d) {
      const ratio = d.coreMaxHp > 0 ? clamp(d.coreHp / d.coreMaxHp, 0, 1) : 0;
      setText(e.corePct, `${pct(d.coreHp, d.coreMaxHp)}%`);
      setScaleX(e.coreFill, ratio);
      setClass(e.corePanel, 'warn', ratio <= 0.55 && ratio > 0.3);
      setClass(e.corePanel, 'crit', ratio <= 0.3);
      setClass(e.coreAlert, 'show', !!d.coreUnderAttack);
      const cfg = d.selectedConfig || this._defenseCards.get(d.selectedType)?.item;
      if (cfg) this._updateBlueprint(cfg, credits);
    } else {
      setClass(e.coreAlert, 'show', false);
    }

    const prep = !!zombies?.betweenWaves && !player?.isDead;
    setClass(e.prepPill, 'show', prep);
    if (prep) {
      const t = zombies.nextWaveTimer;
      setText(e.prepTimer, Number.isFinite(t) && t > 0 ? `${Math.ceil(t)}s` : 'READY');
    }

    const boss = zombies?.boss || null;
    setClass(e.bossPanel, 'show', !!boss);
    if (boss) {
      const ratio = bossRatio(boss);
      setText(e.bossName, String(boss.name || DEFAULT_BOSS_NAME).toUpperCase());
      setText(e.bossPct, `${ratio > 0 ? Math.max(1, Math.round(ratio * 100)) : 0}%`);
      setScaleX(e.bossFill, ratio);
    }
  }

  _updateBlueprint(cfg, credits) {
    const e = this.el;
    if (!e.blueprint || !cfg) return;
    setText(e.bpName, String(cfg.short || cfg.name || cfg.id || '').toUpperCase());
    setText(e.bpPrice, money(cfg.price));
    setAccent(e.bpDot, cssColor(cfg.color));
    if (credits !== undefined) setClass(e.bpPrice, 'denied', credits < (cfg.price || 0));
    setClass(e.blueprint, 'show', true);
  }

  /** Centre-bottom prompt: looked-at pad / defense / core first, armory station as fallback. */
  _updateInteract(d, nearArmory, player) {
    const el = this.el.interact;
    if (!el) return;
    const t = player?.isDead ? null : d?.hoveredTarget;
    const chip = (key, text, cls = '') => h('span', cls ? `ib-chip ${cls}` : 'ib-chip', [h('kbd', '', key), text]);
    let sig = '';
    let kind = '';
    let build = null;

    if (t && t.kind === 'empty_pad') {
      const cfg = t.config || d.selectedConfig || {};
      const short = String(cfg.short || cfg.name || 'DEFENSE').toUpperCase();
      const price = t.cost ?? cfg.price ?? 0;
      const afford = t.canAfford !== false;
      kind = 'build';
      sig = `b|${short}|${price}|${afford}`;
      build = () => [
        h('kbd', '', 'E'),
        h('span', 'ib-main', `BUILD ${short}`),
        h('span', afford ? 'ib-cost' : 'ib-cost denied', `(${money(price)})`),
        h('em', '', '· [X] SWITCH'),
      ];
    } else if (t && t.kind === 'defense' && t.defense) {
      const s = t.defense;
      const short = String(s.short || t.config?.short || s.type || 'DEFENSE').toUpperCase();
      const hpPct = pct(s.hp, s.maxHp);
      const upCost = t.upgradeCost ?? null;
      kind = 'defense';
      sig = `d|${short}|${s.level}|${hpPct}|${upCost}|${!!t.canUpgrade}|${!!t.needsRepair}|${t.repairCost}|${t.sellRefund}`;
      build = () => [
        h('span', 'ib-main', `${short} LV.${s.level || 1} · ${hpPct}%`),
        // Unaffordable upgrades stay visible (tinted red) so the price is always readable.
        upCost !== null ? chip('E', `UPGRADE (${money(upCost)})`, t.canUpgrade ? '' : 'denied') : h('em', '', 'MAX LEVEL'),
        t.needsRepair ? chip('H', `REPAIR (${money(t.repairCost)})`) : null,
        chip('V', `SELL (+${money(t.sellRefund)})`),
      ];
    } else if (t && t.kind === 'core' && (t.needsRepair || (t.upgradeCoreCost ?? null) !== null)) {
      const hpPct = pct(t.coreHp, t.coreMaxHp);
      const canShield = (t.upgradeCoreCost ?? null) !== null;
      const repairCost = t.repairCoreCost ?? 200;
      kind = 'core';
      sig = `c|${t.coreLevel}|${hpPct}|${!!t.needsRepair}|${repairCost}|${canShield}`;
      build = () => [
        h('span', 'ib-main', `POWER CORE LV.${t.coreLevel || 1} · ${hpPct}%`),
        t.needsRepair ? chip('H', `REPAIR (${money(repairCost)})`) : null,
        canShield ? chip('TAB', 'SHIELD') : null,
      ];
    } else if (nearArmory && !player?.isDead) {
      kind = 'armory';
      sig = 'armory';
      build = () => [h('kbd', '', 'E'), h('span', 'ib-main', 'QUARANTINE ARMORY'), h('em', '', '· [TAB] ANYTIME')];
    }

    // Keep the old content while fading out; rebuild only when the prompt changes.
    if (sig && sig !== this._interactSig) {
      this._interactSig = sig;
      el.dataset.kind = kind;
      el.replaceChildren(...build().filter(Boolean));
    }
    setClass(el, 'show', !!sig);
  }

  /** Canvas radar: forward = up, RADAR_RANGE metres to the rim. Called at ~20Hz. */
  _drawRadar(data) {
    const ctx = this._radarCtx;
    if (!ctx) return;
    const { defenses, zombies, playerPos } = data;
    const heading = Number.isFinite(data.heading) ? data.heading : 0;
    const S = RADAR_SIZE;
    const c = S / 2;
    const R = c - 2;
    const k = R / RADAR_RANGE;
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    const hasPos = !!playerPos && Number.isFinite(playerPos.x) && Number.isFinite(playerPos.z);
    const px = hasPos ? playerPos.x : 0;
    const pz = hasPos ? playerPos.z : 0;
    const pulse = 0.5 + 0.5 * Math.sin(this._radarClock * 8);

    // World (x, z) -> radar pixels. `pin` clamps out-of-range blips to the rim.
    let bx = 0;
    let by = 0;
    const place = (right, fwd, pin) => {
      const dist = Math.hypot(right, fwd);
      const lim = pin ? R - 5 : R - 2;
      if (dist > lim) {
        if (!pin) return false;
        right *= lim / dist;
        fwd *= lim / dist;
      }
      bx = c + right;
      by = c - fwd;
      return true;
    };
    const project = (wx, wz, pin) => {
      const dx = wx - px;
      const dz = wz - pz;
      return place((dx * cos + dz * sin) * k, (dx * sin - dz * cos) * k, pin);
    };

    ctx.setTransform(this._radarDpr, 0, 0, this._radarDpr, 0, 0);
    ctx.clearRect(0, 0, S, S);
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;

    // ---- range rings + crosshair axes ----
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(236,233,222,0.11)';
    for (let i = 1; i <= 3; i++) {
      ctx.beginPath();
      ctx.arc(c, c, (R * i) / 3 - 0.5, 0, TAU);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(236,233,222,0.07)';
    ctx.beginPath();
    ctx.moveTo(c + 0.5, c - R);
    ctx.lineTo(c + 0.5, c + R);
    ctx.moveTo(c - R, c + 0.5);
    ctx.lineTo(c + R, c + 0.5);
    ctx.stroke();

    // ---- north marker rides the rim ----
    ctx.font = '700 7px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = COL_AMBER;
    ctx.fillText('N', c - sin * (R - 6), c - cos * (R - 6) + 0.5);

    if (defenses && hasPos) {
      // ---- empty build pads: dim hollow cyan rings ----
      const pads = Array.isArray(defenses.pads) ? defenses.pads : [];
      ctx.strokeStyle = 'rgba(56,216,255,0.42)';
      for (let i = 0; i < pads.length; i++) {
        const p = pads[i];
        if (!p || p.defense || !project(p.x, p.z, false)) continue;
        ctx.beginPath();
        ctx.arc(bx, by, 2.4, 0, TAU);
        ctx.stroke();
      }

      // ---- deployed defenses: bright dots in their own colour ----
      const defs = Array.isArray(defenses.radarDefenses) ? defenses.radarDefenses : null;
      const count = defs ? defs.length : pads.length;
      ctx.shadowBlur = 5;
      for (let i = 0; i < count; i++) {
        const dfn = defs ? defs[i] : pads[i]?.defense;
        if (!dfn || !project(dfn.x, dfn.z, false)) continue;
        const col = cssColor(dfn.color);
        const hpRatio = dfn.hpRatio ?? (dfn.maxHp > 0 ? dfn.hp / dfn.maxHp : 1);
        ctx.globalAlpha = hpRatio < 0.3 ? 0.45 + 0.55 * pulse : 1;
        ctx.fillStyle = col;
        ctx.shadowColor = col;
        ctx.beginPath();
        ctx.arc(bx, by, 2.6, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // ---- power core: glowing diamond, pinned to the rim when out of range ----
      const core = defenses.corePos || data.corePos || DEFAULT_CORE_POS;
      project(core.x, core.z, true);
      const hit = !!defenses.coreUnderAttack;
      const coreCol = hit && pulse > 0.5 ? COL_ALERT : COL_CORE;
      ctx.fillStyle = coreCol;
      ctx.shadowColor = coreCol;
      ctx.shadowBlur = 8;
      diamondPath(ctx, bx, by, 4.2 + (hit ? pulse * 1.4 : 0));
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(236,233,222,0.85)';
      ctx.stroke();
    }
    ctx.shadowBlur = 0;

    // ---- infected: sharp red dots ----
    const list = data.radarZombies || zombies?.radarZombies || zombies?.radar || zombies?.radarBlips || zombies?.positions;
    const bosses = this._radarBosses || (this._radarBosses = []);
    bosses.length = 0;
    const isBoss = (z) => !!(z.isBoss || z.boss === true || z.type === 'boss' || z.type === 'juggernaut');
    ctx.fillStyle = '#ff3a33';
    if (Array.isArray(list) && hasPos) {
      for (let i = 0; i < list.length; i++) {
        const z = list[i];
        if (!z) continue;
        const zx = z.x ?? z.position?.x ?? z.pos?.x;
        const zz = z.z ?? z.position?.z ?? z.pos?.z;
        if (!Number.isFinite(zx) || !Number.isFinite(zz)) continue;
        const boss = isBoss(z);
        if (!project(zx, zz, boss)) continue;
        if (boss) {
          bosses.push(bx, by);
          continue;
        }
        ctx.beginPath();
        ctx.arc(bx, by, 1.7, 0, TAU);
        ctx.fill();
      }
    } else if (Array.isArray(zombies?.nearestThreats)) {
      // Legacy fallback: view-relative bearings (0 = dead ahead, clockwise).
      const threats = zombies.nearestThreats;
      for (let i = 0; i < threats.length; i++) {
        const t = threats[i];
        if (!t || !Number.isFinite(t.angle) || !Number.isFinite(t.dist)) continue;
        const boss = isBoss(t);
        if (!place(Math.sin(t.angle) * t.dist * k, Math.cos(t.angle) * t.dist * k, boss)) continue;
        if (boss) {
          bosses.push(bx, by);
          continue;
        }
        ctx.beginPath();
        ctx.arc(bx, by, 1.7, 0, TAU);
        ctx.fill();
      }
    }

    // ---- boss: larger pulsing crimson diamond (also from zombies.boss when it carries a position) ----
    const bossState = zombies?.boss;
    if (bossState && hasPos && bosses.length === 0) {
      const bp = bossState.position || bossState.pos || bossState;
      if (Number.isFinite(bp.x) && Number.isFinite(bp.z) && project(bp.x, bp.z, true)) bosses.push(bx, by);
    }
    if (bosses.length) {
      ctx.fillStyle = COL_ALERT;
      ctx.shadowColor = COL_ALERT;
      ctx.strokeStyle = '#ffd9d6';
      for (let i = 0; i < bosses.length; i += 2) {
        ctx.shadowBlur = 8;
        diamondPath(ctx, bosses[i], bosses[i + 1], 4 + pulse * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.stroke();
      }
    }

    // ---- player: directional arrow, always pointing up ----
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.moveTo(c, c - 5.5);
    ctx.lineTo(c + 4, c + 4.5);
    ctx.lineTo(c, c + 2.2);
    ctx.lineTo(c - 4, c + 4.5);
    ctx.closePath();
    ctx.fillStyle = COL_BONE;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.stroke();
  }

  setCredits(credits) {
    const el = this.el.creditsValue;
    const value = Math.max(0, Math.round(Number(credits) || 0));
    if (!el || value === this._credits) return;
    this._credits = value;
    el.textContent = money(value);
  }

  /** Dim the slots the operator has not bought yet. */
  _updateSlots(weaponSlots, ownedWeapons) {
    if (!weaponSlots) return;
    for (let i = 0; i < this.slots.length; i++) {
      const info = weaponSlots[i];
      const owned = info ? info.owned ?? !!ownedWeapons?.includes(info.id) : false;
      setClass(this.slots[i], 'locked', !owned);
    }
  }

  setFps(fps) {
    const el = this.el.fps;
    setText(el, String(Math.round(fps)));
    setClass(el, 'warn', fps < 50 && fps >= 30);
    setClass(el, 'bad', fps < 30);
  }

  _updateVitals(p, armorOverride) {
    const e = this.el;
    if (e.armorBar) {
      const armor = Math.max(0, Number(armorOverride ?? p.armor) || 0);
      const aq = Math.round(clamp(armor / (p.maxArmor || 100), 0, 1) * 200);
      if (aq !== this._armor) {
        this._armor = aq;
        e.armorFill.style.transform = `scaleX(${(aq / 200).toFixed(3)})`;
        e.armorBar.classList.toggle('active', aq > 0);
      }
    }
    const maxHealth = p.maxHealth || 100;
    const ratio = clamp(p.health / maxHealth, 0, 1);
    const hp = Math.ceil(Math.max(0, p.health));
    if (hp !== this._health) {
      this._health = hp;
      e.healthFill.style.transform = `scaleX(${ratio.toFixed(3)})`;
      setText(e.healthValue, String(hp));
    }
    setClass(e.healthFill, 'warn', ratio <= 0.6 && ratio > 0.3);
    setClass(e.healthFill, 'crit', ratio <= 0.3);
    setClass(e.healthValue, 'crit', ratio <= 0.3);

    // Stamina may be reported as 0..1 or 0..100.
    const st = clamp(p.stamina > 1.5 ? p.stamina / 100 : p.stamina ?? 1, 0, 1);
    const stQ = Math.round(st * 200);
    if (stQ !== this._stamina) {
      this._stamina = stQ;
      e.staminaFill.style.transform = `scaleX(${st.toFixed(3)})`;
    }
    setClass(e.staminaFill, 'low', st < 0.25);
    setClass(e.flashlight, 'on', p.flashlightOn);

    const low = !p.isDead && ratio > 0 && ratio <= 0.35;
    if (document.body.__c_low !== low) {
      document.body.__c_low = low;
      document.body.classList.toggle('low-health', low);
    }
  }

  _updateWeapon(w, player) {
    const e = this.el;
    setText(e.weaponName, String(w.name || w.weaponId || '').toUpperCase());
    setText(e.ammoCurrent, pad(w.ammo));
    setText(e.ammoReserve, String(Math.max(0, Math.floor(w.reserve || 0))));
    const magSize = w.magSize || 1;
    setClass(e.ammoCurrent, 'empty', w.ammo <= 0);
    setClass(e.ammoCurrent, 'low', w.ammo > 0 && w.ammo / magSize <= 0.25);

    const reload = w.isReloading ? clamp(w.reloadProgress || 0, 0, 1) : 0;
    const rq = Math.round(reload * 100);
    if (rq !== this._reload) {
      this._reload = rq;
      e.reloadFill.style.transform = `scaleX(${reload.toFixed(2)})`;
    }

    if (w.weaponIndex !== this._activeSlot) {
      const isSwitch = this._activeSlot !== -1;
      this._activeSlot = w.weaponIndex;
      this.slots.forEach((slot, i) => slot.classList.toggle('active', i === w.weaponIndex));
      // The strip idles at a low opacity and brightens for 1.6s on a weapon switch (CSS handles the fade).
      if (isSwitch && e.weaponStrip) {
        e.weaponStrip.classList.add('show');
        clearTimeout(this._stripTimer);
        this._stripTimer = setTimeout(() => e.weaponStrip.classList.remove('show'), 1600);
      }
    }

    setText(e.fragCount, String(w.frags ?? 0));
    setText(e.flareCount, String(w.flares ?? 0));
    setClass(e.fragCount.parentElement, 'none', !w.frags);
    setClass(e.flareCount.parentElement, 'none', !w.flares);

    // Dynamic crosshair: spread (radians) projected to screen pixels.
    const pxPerRad = window.innerHeight * 0.65;
    const gap = Math.round(clamp(4 + (w.spread || 0) * pxPerRad, 4, 90));
    if (gap !== this._gap) {
      this._gap = gap;
      e.crosshair.style.setProperty('--gap', `${gap}px`);
    }
    setClass(e.crosshair, 'ads', player ? player.isAds && !w.isReloading : false);
    setClass(e.crosshair, 'reloading', w.isReloading);
  }

  _updateCompass(heading, zombies) {
    const e = this.el;
    let deg = (heading * 180) / Math.PI;
    deg = ((deg % 360) + 360) % 360;
    const width = e.compass.clientWidth || 420;
    const x = Math.round((width / 2 - (deg + 360) * COMPASS_PX_PER_DEG) * 2) / 2;
    if (x !== this._compassX) {
      this._compassX = x;
      e.compassStrip.style.transform = `translate3d(${x}px,0,0)`;
    }
    setText(e.compassHeading, pad(Math.round(deg) % 360, 3));

    const threats = zombies?.nearestThreats || [];
    const maxOffset = Math.min(COMPASS_HALF_FOV_DEG * COMPASS_PX_PER_DEG, width / 2 - 14);
    for (let i = 0; i < this.threatTicks.length; i++) {
      const tick = this.threatTicks[i];
      const t = threats[i];
      if (!t) {
        if (tick.__on) {
          tick.__on = false;
          tick.style.opacity = '0';
        }
        continue;
      }
      const rel = (wrapPi(t.angle || 0) * 180) / Math.PI;
      const rear = Math.abs(rel) > COMPASS_HALF_FOV_DEG;
      const px = clamp(rel * COMPASS_PX_PER_DEG, -maxOffset, maxOffset);
      const near = 1 - clamp((t.dist ?? 20) / 40, 0, 1);
      tick.__on = true;
      tick.style.transform = `translate3d(${px.toFixed(1)}px,0,0)`;
      tick.style.opacity = (0.45 + near * 0.55).toFixed(2);
      setClass(tick, 'rear', rear);
    }
  }

  _updateWave(z) {
    const e = this.el;
    setText(e.waveLabel, `WAVE ${pad(z.wave)}`);
    if (z.betweenWaves) {
      const s = Math.max(0, Math.ceil(z.nextWaveTimer || 0));
      setText(e.infectedLabel, `NEXT 0:${pad(s)}`);
    } else {
      setText(e.infectedLabel, pad(z.remaining ?? z.aliveCount ?? 0));
    }
    setClass(e.infectedLabel, 'intermission', z.betweenWaves);
  }
}
