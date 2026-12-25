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

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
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

    this.armoryOpen = false;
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
    };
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

    this._buildGameplayExtras();
    this._buildArmory();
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

    // Centre-bottom: interact badge, shown only next to the armory station.
    e.interact = h('div', '', [h('kbd', '', 'E'), h('span', '', 'QUARANTINE ARMORY'), h('em', '', '· [TAB] ANYTIME')]);
    e.interact.id = 'interact-badge';
    e.hud?.appendChild(e.interact);

    // The pause panel's key legend predates the 6-slot arsenal and the armory.
    for (const kbd of document.querySelectorAll('.controls-grid kbd')) {
      if (kbd.textContent.trim() !== '1 2 3') continue;
      kbd.textContent = '1-6';
      const hint = h('span', '', [h('kbd', '', 'TAB'), document.createTextNode('Armory')]);
      kbd.closest('.controls-grid')?.appendChild(hint);
      break;
    }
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
      h('div', 'armory-title', [h('span', 'armory-kicker', 'SECTOR 07 //'), h('h2', '', 'TACTICAL ARMORY')]),
      h('div', 'armory-head-right', [
        h('div', 'armory-wallet', [h('span', 'armory-wallet-label', 'SUPPLY CREDITS'), e.armoryCredits]),
        e.armoryResume,
      ]),
    ]);
    const frame = h('div', 'armory-frame', [
      header,
      h('div', 'armory-section', 'WEAPONS'),
      e.armoryGrid,
      h('div', 'armory-section', 'TACTICAL SUPPLIES'),
      e.armorySupplies,
      e.armoryMsg,
    ]);

    e.armory = h('section', 'hidden', [frame]);
    e.armory.id = 'armory-overlay';
    e.armory.setAttribute('aria-hidden', 'true');
    document.body.appendChild(e.armory);

    e.armoryResume.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.currentTarget.blur?.();
      this.onArmoryClose?.();
    });
    // One delegated listener covers every buy / equip button.
    e.armory.addEventListener('click', (ev) => {
      const btn = ev.target instanceof Element ? ev.target.closest('[data-buy]') : null;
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

  /** state = { credits, owned: string[], equippedId, health, maxHealth, armor, maxArmor } */
  showArmory(state) {
    const e = this.el;
    if (!e.armory) return;
    this.armoryOpen = true;
    this.setArmoryMessage('');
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

  updateArmory({ credits = 0, owned = [], equippedId = null, health = 0, maxHealth = 100, armor = 0, maxArmor = 100 } = {}) {
    const e = this.el;
    if (!e.armory) return;
    setText(e.armoryCredits, money(credits));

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

  showGameOver({ wave = 0, kills = 0, headshots = 0, accuracy = 0, score = 0 } = {}) {
    const e = this.el;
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
   */
  update(dt, data = {}) {
    const { player, weapon, zombies, heading = 0, fps, credits, armor, ownedWeapons, nearArmory, weaponSlots } = data;
    if (player) this._updateVitals(player, armor);
    if (weapon) this._updateWeapon(weapon, player);
    this._updateSlots(weaponSlots, ownedWeapons);
    this._updateCompass(heading, zombies);
    if (zombies) this._updateWave(zombies);
    if (credits !== undefined) this.setCredits(credits);
    if (this.el.interact) setClass(this.el.interact, 'show', !!nearArmory && !player?.isDead);
    if (fps !== undefined) this.setFps(fps);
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
