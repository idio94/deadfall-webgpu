// DEADFALL — procedural Web Audio SFX engine.
// Everything is synthesised at runtime: no audio assets are loaded.
//
// Signal flow:
//   voices ─┬─> sfxBus ───────────────┐
//           └─> reverb (alley IR) ────┼─> compressor ─> master ─> destination
//   ambience (rain / wind / drone) ───────────────────> master

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const rand = (lo, hi) => lo + Math.random() * (hi - lo);
/** Safe audible frequency for AudioParam ramps (never <= 0, never above Nyquist-ish). */
const hz = (f) => clamp(Number.isFinite(f) ? f : 440, 16, 20000);
/** Safe strictly-positive gain for exponential ramps. */
const amp = (g) => Math.max(0.0002, Number.isFinite(g) ? g : 0.0002);

const WEAPON_ALIASES = {
  m9: 'm9', pistol: 'm9',
  m4: 'm4', m4a1: 'm4', rifle: 'm4',
  m870: 'm870', shotgun: 'm870',
  mp7: 'mp7', smg: 'mp7', pdw: 'mp7',
  lmg: 'lmg', m249: 'lmg', saw: 'lmg',
  dmr: 'dmr', m14: 'dmr', mk14: 'dmr', sniper: 'dmr',
};

const ZOMBIE_PRIORITY = new Set(['brute', 'brute_roar', 'death', 'death_rattle', 'attack', 'aggro', 'runner_shriek']);

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterVolume = 0.85;
    this.muted = false;

    this._wantAmbience = false;
    this._ambience = null;
    this._driveCurves = new Map();
    this._zombieVoices = [];
    this._lastPumpAt = -10;
    this._stepSide = 1;
    this._lastHordeAt = -10;
    this._lastZombieStepAt = -10;
    this._lastCrunchAt = -10;
    // tower-defense rate limiters (AudioContext seconds)
    this._lastSentryAt = -10;
    this._lastTeslaAt = -10;
    this._lastFlamerAt = -10;
    this._lastCoreAlertAt = -10;
  }

  // ───────────────────────────────────────────────────────────── lifecycle

  /** Must be called from a user gesture (click / key) to start audio. */
  unlock() {
    if (!this._init()) return;
    const start = () => {
      if (this._wantAmbience && !this._ambience) this._buildAmbience();
    };
    if (this.ctx.state !== 'running') {
      const p = this.ctx.resume();
      if (p && p.then) p.then(start).catch(() => {});
    } else {
      start();
    }
  }

  setMasterVolume(v) {
    this.masterVolume = clamp(Number.isFinite(v) ? v : 0.85, 0, 1);
    this._applyMaster();
  }

  setMuted(muted) {
    this.muted = !!muted;
    this._applyMaster();
  }

  startAmbience() {
    this._wantAmbience = true;
    if (!this.ctx || this._ambience) return;
    this._buildAmbience();
  }

  stopAmbience() {
    this._wantAmbience = false;
    const amb = this._ambience;
    if (!amb || !this.ctx) return;
    this._ambience = null;
    const t = this.ctx.currentTime;
    amb.bus.gain.cancelScheduledValues(t);
    amb.bus.gain.setTargetAtTime(0, t, 0.35);
    for (const s of amb.sources) {
      try { s.stop(t + 2); } catch { /* already stopped */ }
    }
    setTimeout(() => {
      try { amb.bus.disconnect(); } catch { /* noop */ }
    }, 2400);
  }

  dispose() {
    this.stopAmbience();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }

  // ───────────────────────────────────────────────────────────── internals

  _init() {
    if (this.ctx) return true;
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return false;
    try {
      this.ctx = new AC({ latencyHint: 'interactive' });
    } catch {
      return false;
    }
    const ctx = this.ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.masterVolume;
    this.master.connect(ctx.destination);

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -17;
    this.compressor.knee.value = 9;
    this.compressor.ratio.value = 5;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.17;
    this.compressor.connect(this.master);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 0.9;
    this.sfxBus.connect(this.compressor);

    this._white = this._makeNoise(2.5, false);
    this._brown = this._makeNoise(5, true);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._makeAlleyImpulse();
    this.reverbReturn = ctx.createGain();
    this.reverbReturn.gain.value = 0.85;
    this.reverb.connect(this.reverbReturn);
    this.reverbReturn.connect(this.compressor);
    return true;
  }

  _ready() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  _applyMaster() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.masterVolume, t, 0.03);
  }

  _makeNoise(seconds, brown) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (brown) {
          last = (last + 0.02 * w) / 1.02;
          d[i] = last * 3.5;
        } else {
          d[i] = w;
        }
      }
    }
    return buf;
  }

  /** Wet urban alley: hard slapback reflections off brick + a dark diffuse tail. */
  _makeAlleyImpulse() {
    const ctx = this.ctx;
    const sr = ctx.sampleRate;
    const seconds = 1.9;
    const len = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(2, len, sr);
    const tapSets = [
      [0.031, 0.067, 0.113, 0.171, 0.262],
      [0.037, 0.059, 0.127, 0.189, 0.241],
    ];
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const tt = i / sr;
        const a = 0.25 + 0.67 * Math.min(1, tt / 1.2); // tail gets darker over time
        lp = lp * a + (Math.random() * 2 - 1) * (1 - a);
        const decay = Math.pow(1 - tt / seconds, 2) * Math.exp(-tt * 2.6);
        d[i] = lp * (1 + a * 2.2) * decay * Math.min(1, tt / 0.02) * 0.55;
      }
      const burst = Math.floor(sr * 0.004);
      for (const tap of tapSets[ch]) {
        const start = Math.floor(tap * sr);
        const amp = 0.75 * Math.exp(-tap * 5);
        for (let j = 0; j < burst && start + j < len; j++) {
          d[start + j] += (Math.random() * 2 - 1) * amp * (1 - j / burst);
        }
      }
    }
    return buf;
  }

  _driveCurve(k) {
    let curve = this._driveCurves.get(k);
    if (!curve) {
      const n = 1024;
      curve = new Float32Array(n);
      const norm = Math.tanh(k);
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1;
        curve[i] = Math.tanh(k * x) / norm;
      }
      this._driveCurves.set(k, curve);
    }
    return curve;
  }

  /**
   * Creates an output chain for one sound event and returns its input node.
   * [drive] -> gain -> [lowpass] -> [pan] -> sfxBus (+ reverb send)
   */
  _voice({ gain = 1, pan = 0, send = 0, drive = 0, lowpass = 0, panTo, t = 0, dur = 0, echo = null } = {}) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.value = Math.max(0, Number.isFinite(gain) ? gain : 0);
    let tail = g;
    if (lowpass > 0) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = hz(lowpass);
      lp.Q.value = 0.5;
      tail.connect(lp);
      tail = lp;
    }
    const sweep = panTo !== undefined && dur > 0;
    if ((pan || sweep) && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      const from = clamp(pan || 0, -1, 1);
      p.pan.value = from;
      if (sweep) {
        // source drifting across the stereo field over its lifetime
        const t0 = Math.max(t, ctx.currentTime);
        p.pan.setValueAtTime(from, t0);
        p.pan.linearRampToValueAtTime(clamp(panTo, -1, 1), t0 + dur);
      }
      tail.connect(p);
      tail = p;
    }
    tail.connect(this.sfxBus);
    if (send > 0) {
      const s = ctx.createGain();
      s.gain.value = send;
      tail.connect(s);
      s.connect(this.reverb);
    }
    if (echo && echo.taps && echo.taps.length) {
      // discrete darkening slapbacks off far walls (no feedback loop -> nothing lingers)
      echo.taps.forEach((time, i) => {
        const dt = clamp(time, 0.01, 4);
        const dl = ctx.createDelay(dt + 0.1);
        dl.delayTime.value = dt;
        const elp = ctx.createBiquadFilter();
        elp.type = 'lowpass';
        elp.frequency.value = hz(Math.max(260, (echo.lowpass || 2400) * Math.pow(0.72, i)));
        const eg = ctx.createGain();
        eg.gain.value = (echo.gain ?? 0.3) * Math.pow(echo.decay ?? 0.62, i);
        tail.connect(dl);
        dl.connect(elp);
        elp.connect(eg);
        let out = eg;
        if (ctx.createStereoPanner) {
          const ep = ctx.createStereoPanner();
          ep.pan.value = clamp((i % 2 ? -1 : 1) * (echo.spread ?? 0.6), -1, 1);
          eg.connect(ep);
          out = ep;
        }
        out.connect(this.sfxBus);
        const es = ctx.createGain();
        es.gain.value = 0.5;
        out.connect(es);
        es.connect(this.reverb);
      });
    }
    if (drive > 0) {
      const ws = ctx.createWaveShaper();
      ws.curve = this._driveCurve(drive);
      ws.oversample = '2x';
      ws.connect(g);
      return ws;
    }
    return g;
  }

  /** Percussive envelope: fast attack, exponential decay. */
  _env(param, t, peak, attack, dur) {
    attack = Math.max(0.0003, attack);
    param.setValueAtTime(0.0001, t);
    param.linearRampToValueAtTime(amp(peak), t + attack);
    param.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, attack + 0.01));
  }

  /** Sustained envelope: swell, hold, release. */
  _envHold(param, t, peak, attack, dur) {
    peak = Math.max(0, Number.isFinite(peak) ? peak : 0);
    dur = Math.max(0.02, dur);
    attack = clamp(attack, 0.001, dur * 0.6);
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(peak, t + attack);
    param.linearRampToValueAtTime(peak * 0.8, t + Math.max(attack + 0.01, dur * 0.62));
    param.linearRampToValueAtTime(0, t + dur);
  }

  _noise(out, { t, dur, gain = 1, attack = 0.002, type = 'lowpass', freq = 1000, freqEnd = 0, q = 0.7, rate = 1, brown = false, hold = false }) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = brown ? this._brown : this._white;
    src.loop = true;
    src.playbackRate.value = rate;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(hz(Math.max(20, freq)), t);
    if (freqEnd > 0) f.frequency.exponentialRampToValueAtTime(hz(Math.max(20, freqEnd)), t + dur);
    const g = ctx.createGain();
    if (hold) this._envHold(g.gain, t, gain, attack, dur);
    else this._env(g.gain, t, gain, attack, dur);
    src.connect(f);
    f.connect(g);
    g.connect(out);
    src.start(t, Math.random() * (src.buffer.duration - 0.3));
    src.stop(t + dur + 0.06);
    return { src, filter: f, gain: g };
  }

  _tone(out, { t, dur, gain = 1, attack = 0.002, type = 'sine', freq = 440, freqEnd = 0, hold = false }) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(hz(freq), t);
    if (freqEnd > 0) osc.frequency.exponentialRampToValueAtTime(hz(freqEnd), t + dur);
    const g = ctx.createGain();
    if (hold) this._envHold(g.gain, t, gain, attack, dur);
    else this._env(g.gain, t, gain, attack, dur);
    osc.connect(g);
    g.connect(out);
    osc.start(t);
    osc.stop(t + dur + 0.06);
    return { osc, gain: g };
  }

  /** Short inharmonic metallic transient (slides, bolts, mags, casings). */
  _metal(out, t, freqs, dur, gain, click = 0.6) {
    for (let i = 0; i < freqs.length; i++) {
      this._tone(out, {
        t, dur: dur * (1 - i * 0.12), gain: gain / (1 + i * 0.5), attack: 0.0006,
        type: i === 0 ? 'square' : 'triangle', freq: freqs[i] * rand(0.985, 1.015),
      });
    }
    if (click > 0) {
      this._noise(out, { t, dur: Math.min(dur, 0.03), gain: gain * click * 2.2, attack: 0.0005, type: 'bandpass', freq: freqs[0] * 1.3, q: 1.2 });
    }
  }

  _pump(t, pan = 0) {
    const v = this._voice({ gain: 0.8, pan, send: 0.18 });
    // rack back
    this._noise(v, { t, dur: 0.075, gain: 0.55, type: 'bandpass', freq: 1050, freqEnd: 700, q: 1.6 });
    this._metal(v, t, [1380, 2290], 0.05, 0.1);
    this._tone(v, { t, dur: 0.07, gain: 0.3, type: 'triangle', freq: 170, freqEnd: 95 });
    // slam forward
    const t2 = t + 0.17;
    this._noise(v, { t: t2, dur: 0.065, gain: 0.7, type: 'bandpass', freq: 1500, freqEnd: 950, q: 1.4 });
    this._metal(v, t2, [1720, 2890, 4130], 0.055, 0.13);
    this._tone(v, { t: t2, dur: 0.08, gain: 0.4, type: 'triangle', freq: 210, freqEnd: 90 });
  }

  /**
   * Distance cue for world-placed emitters (turrets): quieter, duller, wetter and wider
   * the further away. `ref` is the distance at which the level has halved.
   */
  _distGain(dist, ref = 14) {
    const d = Math.max(0, Number.isFinite(dist) ? dist : 0);
    return {
      d,
      att: 1 / (1 + Math.pow(d / ref, 1.6)),
      lowpass: 900 + 9000 / (1 + d / 10),
      send: Math.min(0.7, 0.16 + d / 60),
      pan: rand(-1, 1) * Math.min(0.6, 0.1 + d / 40),
    };
  }

  // ─────────────────────────────────────────────────────────────── weapons

  /** Accepts a weapon id string or a config object ({ id } / { weaponId }). */
  _weaponId(weapon) {
    let id = weapon;
    if (weapon && typeof weapon === 'object') id = weapon.id ?? weapon.weaponId ?? weapon.key ?? 'm9';
    id = String(id ?? 'm9').toLowerCase();
    return WEAPON_ALIASES[id] || id;
  }

  playGunshot(weaponId = 'm9') {
    if (!this._ready()) return;
    weaponId = this._weaponId(weaponId);
    const t = this.ctx.currentTime + 0.001;
    const r = rand(0.96, 1.04);
    const pan = rand(-0.06, 0.06);

    if (weaponId === 'mp7') {
      // suppressed 4.6mm PDW: muted gas puff + tight thump, no supersonic tail, fast bolt clack
      const v = this._voice({ gain: 0.8, pan, send: 0.16, drive: 5, lowpass: 5200 });
      this._noise(v, { t, dur: 0.02, gain: 0.7, attack: 0.0005, type: 'highpass', freq: 3200 * r, q: 0.5 });
      this._noise(v, { t, dur: 0.075, gain: 1.0, attack: 0.001, type: 'bandpass', freq: 1500 * r, freqEnd: 480, q: 0.9 });
      this._noise(v, { t: t + 0.004, dur: 0.11, gain: 0.45, attack: 0.004, type: 'lowpass', freq: 900, freqEnd: 260 });
      this._tone(v, { t, dur: 0.065, gain: 0.85, type: 'triangle', freq: 205 * r, freqEnd: 68 });
      const tail = this._voice({ gain: 0.2, pan, send: 0.5, lowpass: 2600 });
      this._noise(tail, { t: t + 0.008, dur: 0.2, gain: 0.5, attack: 0.005, type: 'lowpass', freq: 1800, freqEnd: 420 });
      const bolt = this._voice({ gain: 0.6, pan, send: 0.06 });
      this._metal(bolt, t + 0.024, [2350, 3980, 6150], 0.03, 0.11, 0.7);
      this._tone(bolt, { t: t + 0.024, dur: 0.03, gain: 0.18, type: 'triangle', freq: 310, freqEnd: 170 });
      return;
    }

    if (weaponId === 'lmg') {
      // M249 SAW: open-bolt cannon roar, heavy low-mid punch, belt-link rattle, ringing barrel
      const sub = this._voice({ gain: 0.9, send: 0.08 });
      this._tone(sub, { t, dur: 0.3, gain: 1.0, attack: 0.002, freq: 108 * r, freqEnd: 33 });
      const v = this._voice({ gain: 1.0, pan, send: 0.36, drive: 12 });
      this._noise(v, { t, dur: 0.07, gain: 1.0, attack: 0.0006, type: 'highpass', freq: 2000 * r, q: 0.5 });
      this._noise(v, { t, dur: 0.24, gain: 1.1, type: 'bandpass', freq: 780 * r, freqEnd: 230, q: 0.7 });
      this._noise(v, { t, dur: 0.3, gain: 0.8, attack: 0.001, type: 'lowpass', freq: 2200 * r, freqEnd: 190 });
      this._tone(v, { t, dur: 0.2, gain: 1.0, type: 'triangle', freq: 150 * r, freqEnd: 44 });
      this._tone(v, { t, dur: 0.09, gain: 0.45, type: 'square', freq: 82 * r, freqEnd: 38 });
      const tail = this._voice({ gain: 0.48, pan, send: 0.88 });
      this._noise(tail, { t: t + 0.01, dur: 0.8, gain: 0.55, attack: 0.008, type: 'lowpass', freq: 2800, freqEnd: 300 });
      // barrel ring
      this._tone(tail, { t: t + 0.004, dur: 0.34, gain: 0.07, attack: 0.001, freq: 640 * r });
      this._tone(tail, { t: t + 0.004, dur: 0.26, gain: 0.045, attack: 0.001, freq: 1013 * r });
      // open bolt slamming home + disintegrating links
      const belt = this._voice({ gain: 0.6, pan: pan + 0.12, send: 0.14 });
      this._metal(belt, t + 0.03, [1320, 2210, 3650], 0.045, 0.12, 0.7);
      this._metal(belt, t + 0.062, [3100, 4720, 7050], 0.03, 0.07, 0.5);
      this._tone(belt, { t: t + rand(0.1, 0.15), dur: 0.05, gain: 0.05, attack: 0.0005, freq: rand(4800, 6200) });
      return;
    }

    if (weaponId === 'dmr') {
      // suppressed 7.62 NATO: supersonic whip, deep sub thump, long urban canyon tail
      const sub = this._voice({ gain: 1.0, send: 0.12 });
      this._tone(sub, { t, dur: 0.62, gain: 1.0, attack: 0.003, freq: 88 * r, freqEnd: 27 });
      const v = this._voice({ gain: 1.0, pan, send: 0.38, drive: 10 });
      this._noise(v, { t, dur: 0.045, gain: 1.0, attack: 0.0005, type: 'highpass', freq: 3200 * r, q: 0.5 });
      this._noise(v, { t, dur: 0.1, gain: 0.8, attack: 0.0008, type: 'bandpass', freq: 5200 * r, freqEnd: 1100, q: 1.6 }); // whip
      this._noise(v, { t, dur: 0.2, gain: 0.95, type: 'bandpass', freq: 900 * r, freqEnd: 250, q: 0.7 });
      this._tone(v, { t, dur: 0.22, gain: 1.0, type: 'triangle', freq: 140 * r, freqEnd: 42 });
      const tail = this._voice({
        gain: 0.5, pan, send: 1.0,
        echo: { taps: [0.21, 0.43, 0.71, 1.02], gain: 0.34, decay: 0.66, lowpass: 2200 },
      });
      this._noise(tail, { t: t + 0.012, dur: 1.7, gain: 0.55, attack: 0.012, type: 'lowpass', freq: 2600, freqEnd: 200 });
      this._noise(tail, { t: t + 0.3, dur: 0.6, gain: 0.2, attack: 0.05, type: 'bandpass', freq: 700, freqEnd: 300, q: 0.8, brown: true });
      const bolt = this._voice({ gain: 0.6, pan, send: 0.1 });
      this._metal(bolt, t + 0.07, [1500, 2620, 4300], 0.06, 0.11);
      return;
    }

    if (weaponId === 'm870') {
      // 12-gauge: clean sub boom + driven body + crack + long alley tail + pump rack
      const sub = this._voice({ gain: 1.0, send: 0.1 });
      this._tone(sub, { t, dur: 0.55, gain: 1.0, attack: 0.003, freq: 96 * r, freqEnd: 29 });
      const v = this._voice({ gain: 1.0, pan, send: 0.34, drive: 12 });
      this._noise(v, { t, dur: 0.42, gain: 1.1, attack: 0.001, type: 'lowpass', freq: 1900 * r, freqEnd: 150 });
      this._noise(v, { t, dur: 0.06, gain: 0.95, attack: 0.0006, type: 'highpass', freq: 2000, q: 0.5 });
      this._noise(v, { t, dur: 0.3, gain: 0.8, type: 'bandpass', freq: 620 * r, freqEnd: 170, q: 0.8 });
      this._tone(v, { t, dur: 0.2, gain: 0.9, type: 'triangle', freq: 150 * r, freqEnd: 40 });
      const tail = this._voice({ gain: 0.55, pan, send: 0.9 });
      this._noise(tail, { t: t + 0.012, dur: 1.15, gain: 0.6, attack: 0.01, type: 'lowpass', freq: 2400, freqEnd: 240 });
      this._pump(t + 0.42, pan);
      this._lastPumpAt = t + 0.42;
      return;
    }

    if (weaponId === 'm4') {
      // 5.56: supersonic crack + punchy mid bark + bolt carrier clack
      const v = this._voice({ gain: 0.95, pan, send: 0.3, drive: 9 });
      this._noise(v, { t, dur: 0.07, gain: 1.0, attack: 0.0006, type: 'highpass', freq: 2400 * r, q: 0.5 });
      this._noise(v, { t, dur: 0.16, gain: 0.95, type: 'bandpass', freq: 1300 * r, freqEnd: 380, q: 0.7 });
      this._tone(v, { t, dur: 0.14, gain: 1.0, type: 'triangle', freq: 172 * r, freqEnd: 48 });
      this._tone(v, { t, dur: 0.06, gain: 0.35, type: 'square', freq: 96 * r, freqEnd: 40 });
      const tail = this._voice({ gain: 0.4, pan, send: 0.78 });
      this._noise(tail, { t: t + 0.01, dur: 0.55, gain: 0.55, attack: 0.008, type: 'lowpass', freq: 3200, freqEnd: 400 });
      const bolt = this._voice({ gain: 0.6, pan, send: 0.1 });
      this._metal(bolt, t + 0.055, [1850, 3120, 5200], 0.05, 0.1);
      return;
    }

    // m9 (default): sharp 9mm crack + metallic slide cycle
    const v = this._voice({ gain: 0.88, pan, send: 0.28, drive: 6 });
    this._noise(v, { t, dur: 0.085, gain: 0.9, attack: 0.0006, type: 'highpass', freq: 1800 * r, q: 0.5 });
    this._noise(v, { t, dur: 0.13, gain: 0.7, type: 'bandpass', freq: 950 * r, freqEnd: 420, q: 0.8 });
    this._tone(v, { t, dur: 0.1, gain: 0.8, type: 'triangle', freq: 240 * r, freqEnd: 62 });
    const tail = this._voice({ gain: 0.32, pan, send: 0.7 });
    this._noise(tail, { t: t + 0.01, dur: 0.4, gain: 0.5, attack: 0.006, type: 'lowpass', freq: 2600, freqEnd: 500 });
    const slide = this._voice({ gain: 0.6, pan, send: 0.1 });
    this._metal(slide, t + 0.048, [2950, 4410, 6230], 0.045, 0.1);
  }

  playEmptyClick() {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    const v = this._voice({ gain: 0.55, send: 0.08 });
    this._metal(v, t, [1900, 3300], 0.03, 0.12, 0.9);
    this._tone(v, { t, dur: 0.04, gain: 0.2, type: 'triangle', freq: 320, freqEnd: 180 });
  }

  playReload(weaponId = 'm9') {
    if (!this._ready()) return;
    weaponId = this._weaponId(weaponId);
    const t = this.ctx.currentTime + 0.01;
    const v = this._voice({ gain: 0.7, send: 0.14 });

    if (weaponId === 'm870') {
      // thumb shells into the tube
      for (let i = 0; i < 3; i++) {
        const ts = t + 0.08 + i * 0.42 + rand(-0.02, 0.02);
        this._noise(v, { t: ts, dur: 0.05, gain: 0.4, type: 'bandpass', freq: 900, q: 1.5 });
        this._tone(v, { t: ts, dur: 0.06, gain: 0.3, type: 'triangle', freq: 260, freqEnd: 140 });
        this._metal(v, ts + 0.07, [1500, 2600], 0.035, 0.08);
      }
      return;
    }

    if (weaponId === 'lmg') {
      // belt-fed: feed cover up, empty box off, fresh box on, belt laid, cover slammed, charge
      const clunk = (tc, f, g) => {
        this._metal(v, tc, [f, f * 1.68, f * 2.74], 0.06, g);
        this._tone(v, { t: tc, dur: 0.09, gain: g * 3, type: 'triangle', freq: f * 0.17, freqEnd: f * 0.08 });
        this._noise(v, { t: tc, dur: 0.07, gain: g * 3.5, type: 'bandpass', freq: f * 1.1, q: 1.2 });
      };
      clunk(t + 0.15, 1500, 0.09); // cover latch
      this._noise(v, { t: t + 0.2, dur: 0.18, gain: 0.16, attack: 0.04, type: 'bandpass', freq: 1300, freqEnd: 2100, q: 1 });
      clunk(t + 0.6, 820, 0.11); // ammo box off
      for (let i = 0; i < 4; i++) this._metal(v, t + 0.66 + i * rand(0.035, 0.06), [rand(3200, 4800), rand(5200, 7000)], 0.025, 0.035, 0.4);
      clunk(t + 1.45, 700, 0.14); // fresh box seated
      for (let i = 0; i < 7; i++) { // belt links dragged across the feed tray
        this._metal(v, t + 1.85 + i * rand(0.04, 0.07), [rand(2900, 4600), rand(5000, 7200)], 0.028, 0.045, 0.5);
      }
      clunk(t + 2.5, 1050, 0.16); // cover slammed shut
      this._noise(v, { t: t + 2.95, dur: 0.11, gain: 0.4, attack: 0.02, type: 'bandpass', freq: 1100, freqEnd: 720, q: 1.5 });
      clunk(t + 3.0, 1300, 0.1); // charging handle back
      clunk(t + 3.2, 1750, 0.14); // and home
      return;
    }

    // [magOut, magIn, boltRelease, pitch]
    const profile = {
      m4: [0.15, 1.0, 1.6, 0.8],
      mp7: [0.12, 0.82, 1.25, 0.93],
      dmr: [0.18, 1.2, 1.9, 0.66],
    }[weaponId] || [0.1, 0.75, 1.15, 1];
    const tOut = t + profile[0];
    const tIn = t + profile[1];
    const tRelease = t + profile[2];
    const pitch = profile[3];

    // stage 1: mag release + slide out
    this._metal(v, tOut, [1450 * pitch, 2400 * pitch], 0.04, 0.1);
    this._noise(v, { t: tOut + 0.03, dur: 0.16, gain: 0.22, attack: 0.02, type: 'bandpass', freq: 2200 * pitch, freqEnd: 900, q: 1.0 });
    // stage 2: fresh mag seated
    this._noise(v, { t: tIn - 0.09, dur: 0.1, gain: 0.18, attack: 0.03, type: 'bandpass', freq: 1200, freqEnd: 2200, q: 1.0 });
    this._metal(v, tIn, [1150 * pitch, 2050 * pitch, 3300 * pitch], 0.055, 0.14);
    this._tone(v, { t: tIn, dur: 0.07, gain: 0.4, type: 'triangle', freq: 230 * pitch, freqEnd: 110 });
    // stage 3: slide / bolt release
    this._metal(v, tRelease, [2100 * pitch, 3500 * pitch, 5400 * pitch], 0.05, 0.14);
    this._noise(v, { t: tRelease, dur: 0.06, gain: 0.5, type: 'bandpass', freq: 1600 * pitch, q: 1.3 });
    this._tone(v, { t: tRelease, dur: 0.06, gain: 0.3, type: 'triangle', freq: 190, freqEnd: 100 });
  }

  playPumpAction() {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    if (t < this._lastPumpAt + 0.6) return; // already racked as part of the gunshot
    this._lastPumpAt = t;
    this._pump(t);
  }

  /** Delayed brass casing bouncing on wet asphalt. */
  playShellClink() {
    if (!this._ready()) return;
    let t = this.ctx.currentTime + rand(0.32, 0.56);
    const base = rand(3100, 4600);
    const v = this._voice({ gain: 0.5, pan: rand(0.1, 0.5), send: 0.3 });
    const bounces = 2 + (Math.random() < 0.6 ? 1 : 0);
    for (let i = 0; i < bounces; i++) {
      const amp = 0.085 * Math.pow(0.55, i);
      const f = base * rand(0.94, 1.08);
      this._tone(v, { t, dur: 0.07, gain: amp, attack: 0.0005, freq: f });
      this._tone(v, { t, dur: 0.05, gain: amp * 0.6, attack: 0.0005, freq: f * 1.47 });
      this._tone(v, { t, dur: 0.035, gain: amp * 0.4, attack: 0.0005, freq: f * 2.09 });
      t += rand(0.07, 0.13) * (1 - i * 0.25);
    }
  }

  // ────────────────────────────────────────────────────────────── feedback

  playHitmarker(isHeadshot = false, isKill = false) {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    const v = this._voice({ gain: 0.55 });
    // crisp double tick
    this._tone(v, { t, dur: 0.035, gain: 0.3, attack: 0.0005, type: 'triangle', freq: isHeadshot ? 2500 : 1900 });
    this._tone(v, { t: t + 0.022, dur: 0.03, gain: 0.2, attack: 0.0005, type: 'triangle', freq: isHeadshot ? 3300 : 2500 });
    this._noise(v, { t, dur: 0.015, gain: 0.25, attack: 0.0005, type: 'highpass', freq: 5000 });

    if (isHeadshot) {
      // visceral skull crunch
      const c = this._voice({ gain: 0.8, send: 0.15, drive: 10 });
      this._noise(c, { t, dur: 0.11, gain: 0.8, attack: 0.001, type: 'lowpass', freq: 2400, freqEnd: 380 });
      this._tone(c, { t, dur: 0.12, gain: 0.8, type: 'sine', freq: 150, freqEnd: 55 });
      for (let i = 0; i < 4; i++) {
        this._noise(c, { t: t + 0.012 + i * rand(0.012, 0.022), dur: 0.018, gain: 0.5, attack: 0.0005, type: 'bandpass', freq: rand(900, 2600), q: 3 });
      }
      this._noise(v, { t: t + 0.03, dur: 0.16, gain: 0.2, attack: 0.01, type: 'bandpass', freq: 1400, freqEnd: 500, q: 1.2 });
    }

    if (isKill) {
      const k = this._voice({ gain: 0.5, send: 0.2 });
      this._tone(k, { t: t + 0.05, dur: 0.09, gain: 0.26, type: 'triangle', freq: 1320 });
      this._tone(k, { t: t + 0.12, dur: 0.16, gain: 0.26, type: 'triangle', freq: 880, freqEnd: 780 });
      this._tone(k, { t: t + 0.05, dur: 0.14, gain: 0.35, type: 'sine', freq: 110, freqEnd: 60 });
    }
  }

  playPlayerHurt(healthRatio = 1) {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    const hr = clamp(healthRatio, 0, 1);
    // body impact
    const v = this._voice({ gain: 0.9, send: 0.12, drive: 5 });
    this._tone(v, { t, dur: 0.16, gain: 0.9, freq: 125, freqEnd: 46 });
    this._noise(v, { t, dur: 0.09, gain: 0.6, type: 'lowpass', freq: 1500, freqEnd: 300 });
    // strained grunt
    const g = this._voice({ gain: 0.5, send: 0.1 });
    this._vocal(g, { t: t + 0.02, dur: 0.24, f0: 165 + (1 - hr) * 30, f1: 108, gain: 0.8, formants: [680, 1180, 2500], growlRate: 38, growlDepth: 0.25, breath: 0.35, attack: 0.012 });
    // cloth / flesh tear
    this._noise(g, { t, dur: 0.12, gain: 0.3, type: 'bandpass', freq: 2600, freqEnd: 1100, q: 1 });

    if (hr < 0.35) {
      // heartbeat in the ears when critical
      const h = this._voice({ gain: 0.9 });
      for (let i = 0; i < 2; i++) {
        const tb = t + 0.28 + i * 0.62;
        this._tone(h, { t: tb, dur: 0.13, gain: 0.7, attack: 0.008, freq: 62, freqEnd: 38 });
        this._tone(h, { t: tb + 0.17, dur: 0.11, gain: 0.5, attack: 0.008, freq: 54, freqEnd: 34 });
      }
    }
  }

  playFootstep(sprinting = false) {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    this._stepSide = -this._stepSide;
    const amp = sprinting ? 1.0 : 0.62;
    const v = this._voice({ gain: 0.42 * amp, pan: this._stepSide * 0.14, send: 0.16 });
    // boot heel thump
    this._noise(v, { t, dur: 0.07, gain: 0.9, type: 'lowpass', freq: rand(170, 230), q: 1.2, brown: true });
    this._tone(v, { t, dur: 0.06, gain: 0.5, freq: rand(85, 105), freqEnd: 48 });
    // wet slap on asphalt
    this._noise(v, { t: t + 0.006, dur: rand(0.08, 0.12), gain: 0.42, attack: 0.004, type: 'bandpass', freq: rand(1900, 2700), freqEnd: 850, q: 0.9 });
    // water spray tail
    this._noise(v, { t: t + 0.03, dur: 0.14, gain: 0.13, attack: 0.02, type: 'highpass', freq: 4200 });
  }

  playFlashlightClick() {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    const v = this._voice({ gain: 0.5 });
    this._metal(v, t, [2400, 3900], 0.014, 0.12, 0.9);
    this._metal(v, t + 0.045, [3000, 4700], 0.012, 0.08, 0.9);
  }

  playPickup() {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    const v = this._voice({ gain: 0.5, send: 0.3 });
    this._noise(v, { t, dur: 0.07, gain: 0.3, type: 'bandpass', freq: 1400, q: 1 }); // gear rustle
    this._metal(v, t, [2100, 3400], 0.02, 0.06);
    this._tone(v, { t: t + 0.03, dur: 0.16, gain: 0.26, type: 'triangle', freq: 880 });
    this._tone(v, { t: t + 0.11, dur: 0.28, gain: 0.28, type: 'triangle', freq: 1318.5 });
    this._tone(v, { t: t + 0.11, dur: 0.22, gain: 0.08, type: 'sine', freq: 2637 });
  }

  // ─────────────────────────────────────────────────────── armory / armor

  /** Weapon-rack lock engaging + a restrained supply-credit chime. */
  playBuySuccess() {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    const v = this._voice({ gain: 0.62, send: 0.16 });
    // rack bolt thrown
    this._metal(v, t, [1250, 2110, 3420], 0.05, 0.13, 0.8);
    this._tone(v, { t, dur: 0.09, gain: 0.45, type: 'triangle', freq: 185, freqEnd: 88 });
    this._noise(v, { t, dur: 0.06, gain: 0.4, type: 'bandpass', freq: 1400, freqEnd: 900, q: 1.3 });
    // latch seats
    this._metal(v, t + 0.085, [1920, 3230, 5120], 0.04, 0.11, 0.8);
    this._tone(v, { t: t + 0.085, dur: 0.05, gain: 0.25, type: 'triangle', freq: 260, freqEnd: 140 });
    // credit chime (D6 -> A6), kept low in the mix
    const c = this._voice({ gain: 0.4, send: 0.32 });
    this._tone(c, { t: t + 0.17, dur: 0.16, gain: 0.2, attack: 0.003, type: 'triangle', freq: 1174.66 });
    this._tone(c, { t: t + 0.26, dur: 0.34, gain: 0.22, attack: 0.003, type: 'triangle', freq: 1760 });
    this._tone(c, { t: t + 0.26, dur: 0.26, gain: 0.06, attack: 0.003, type: 'sine', freq: 3520 });
  }

  /** Low, muted double buzzer: insufficient credits / locked item. */
  playBuyDenied() {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    const v = this._voice({ gain: 0.5, send: 0.08, lowpass: 520 });
    for (let i = 0; i < 2; i++) {
      const tb = t + i * 0.17;
      this._tone(v, { t: tb, dur: 0.12, gain: 0.5, attack: 0.006, type: 'square', freq: 92, hold: true });
      this._tone(v, { t: tb, dur: 0.12, gain: 0.35, attack: 0.006, type: 'sawtooth', freq: 97.5, hold: true });
      this._tone(v, { t: tb, dur: 0.12, gain: 0.3, attack: 0.006, type: 'sine', freq: 46, hold: true });
    }
    const k = this._voice({ gain: 0.3 });
    this._noise(k, { t, dur: 0.02, gain: 0.4, attack: 0.0006, type: 'bandpass', freq: 800, q: 1.5 });
  }

  /** Ceramic strike plate cracking + Kevlar backing absorbing the hit. */
  playArmorBreak() {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    // plate fracture
    const c = this._voice({ gain: 0.8, send: 0.25, drive: 7 });
    this._noise(c, { t, dur: 0.04, gain: 1.0, attack: 0.0005, type: 'highpass', freq: 3000, q: 0.5 });
    this._noise(c, { t, dur: 0.1, gain: 0.8, attack: 0.0008, type: 'bandpass', freq: 2300, freqEnd: 1100, q: 2 });
    this._metal(c, t, [1730, 2870, 4310, 6120], 0.1, 0.09, 0.3);
    this._metal(c, t + 0.028, [2240, 3610, 5480], 0.07, 0.06, 0.4);
    // heavy fabric / body thud
    const b = this._voice({ gain: 0.9, send: 0.12, drive: 8 });
    this._tone(b, { t, dur: 0.19, gain: 0.9, freq: 165, freqEnd: 52 });
    this._noise(b, { t, dur: 0.16, gain: 0.7, type: 'lowpass', freq: 950, freqEnd: 190, brown: true });
    this._noise(b, { t: t + 0.01, dur: 0.12, gain: 0.3, attack: 0.01, type: 'bandpass', freq: 1500, freqEnd: 600, q: 0.9 });
    // ceramic shards falling away
    const s = this._voice({ gain: 0.45, send: 0.3, pan: rand(-0.3, 0.3) });
    for (let i = 0; i < 7; i++) {
      const ts = t + 0.05 + Math.pow(Math.random(), 0.8) * 0.34;
      const f = rand(2600, 6400);
      this._tone(s, { t: ts, dur: rand(0.025, 0.06), gain: rand(0.04, 0.1), attack: 0.0005, freq: f });
      this._noise(s, { t: ts, dur: 0.014, gain: rand(0.1, 0.25), attack: 0.0005, type: 'bandpass', freq: f * 0.8, q: 3 });
    }
  }

  // ───────────────────────────────────────────────────────────── throwables

  playGrenadeThrow() {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    const v = this._voice({ gain: 0.6, send: 0.15 });
    // pin pull + spoon ping
    this._metal(v, t, [4200, 6100], 0.06, 0.07, 0.5);
    this._tone(v, { t: t + 0.09, dur: 0.2, gain: 0.08, freq: 5300, freqEnd: 4900 });
    // arm whoosh
    const w = this._noise(v, { t: t + 0.05, dur: 0.34, gain: 0.5, attack: 0.12, type: 'bandpass', freq: 380, q: 1.4 });
    w.filter.frequency.exponentialRampToValueAtTime(1700, t + 0.2);
    w.filter.frequency.exponentialRampToValueAtTime(500, t + 0.39);
  }

  playExplosion(distance = 0) {
    if (!this._ready()) return;
    const d = Math.max(0, distance || 0);
    const att = clamp(1 / (1 + Math.pow(d / 16, 1.5)), 0.08, 1);
    const t = this.ctx.currentTime + 0.001 + Math.min(d / 343, 0.25);
    const cutoff = 900 + 9000 / (1 + d / 10);

    const sub = this._voice({ gain: 1.15 * att, send: 0.15 });
    this._tone(sub, { t, dur: 1.3, gain: 1.0, attack: 0.004, freq: 72, freqEnd: 23 });
    this._tone(sub, { t, dur: 0.5, gain: 0.6, attack: 0.002, type: 'triangle', freq: 130, freqEnd: 34 });

    const v = this._voice({ gain: 1.1 * att, send: 0.45, drive: 14, lowpass: cutoff });
    this._noise(v, { t, dur: 0.09, gain: 1.0, attack: 0.0005, type: 'highpass', freq: 1500, q: 0.5 }); // det crack
    this._noise(v, { t, dur: 1.4, gain: 1.1, attack: 0.002, type: 'lowpass', freq: 3200, freqEnd: 110 });
    this._noise(v, { t, dur: 0.7, gain: 0.8, type: 'bandpass', freq: 520, freqEnd: 130, q: 0.7, brown: true });

    const tail = this._voice({ gain: 0.7 * att, send: 1.0, lowpass: cutoff });
    this._noise(tail, { t: t + 0.03, dur: 2.2, gain: 0.5, attack: 0.03, type: 'lowpass', freq: 1800, freqEnd: 160 });

    // raining debris / shrapnel ticks
    const deb = this._voice({ gain: 0.45 * att, send: 0.4, lowpass: cutoff });
    for (let i = 0; i < 14; i++) {
      this._noise(deb, {
        t: t + 0.18 + Math.pow(Math.random(), 0.7) * 1.3, dur: rand(0.015, 0.05), gain: rand(0.1, 0.4),
        attack: 0.0006, type: 'bandpass', freq: rand(1200, 5200), q: 2.5,
      });
    }
  }

  playFlareIgnite() {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.001;
    const v = this._voice({ gain: 0.6, send: 0.22 });
    // striker pop
    this._noise(v, { t, dur: 0.12, gain: 0.8, attack: 0.001, type: 'bandpass', freq: 1300, freqEnd: 500, q: 0.8 });
    this._tone(v, { t, dur: 0.1, gain: 0.4, type: 'triangle', freq: 520, freqEnd: 170 });

    // fluttering magnesium sizzle
    const dur = 2.8;
    const flutter = ctx.createGain();
    flutter.gain.value = 0.62;
    flutter.connect(v);
    const lfoA = ctx.createOscillator();
    lfoA.type = 'square';
    lfoA.frequency.value = rand(41, 53);
    const lfoB = ctx.createOscillator();
    lfoB.type = 'sawtooth';
    lfoB.frequency.value = rand(11, 17);
    const depthA = ctx.createGain();
    depthA.gain.value = 0.22;
    const depthB = ctx.createGain();
    depthB.gain.value = 0.16;
    lfoA.connect(depthA).connect(flutter.gain);
    lfoB.connect(depthB).connect(flutter.gain);
    lfoA.start(t); lfoB.start(t);
    lfoA.stop(t + dur + 0.1); lfoB.stop(t + dur + 0.1);

    this._noise(flutter, { t: t + 0.02, dur, gain: 0.5, attack: 0.05, type: 'highpass', freq: 3400, q: 0.8, hold: true });
    this._noise(flutter, { t: t + 0.02, dur: dur * 0.8, gain: 0.3, attack: 0.08, type: 'bandpass', freq: 1900, q: 2.2, hold: true });
  }

  // ─────────────────────────────────────────────────────────────── zombies

  /** Formant-filtered growling throat synth. */
  _vocal(out, { t, dur, f0, f1, fMid = 0, midAt = 0.4, gain = 1, formants = [600, 1100, 2400], q = 4.5, growlRate = 24, growlDepth = 0.5, breath = 0.25, attack = 0.06, hold = true }) {
    const ctx = this.ctx;
    dur = Math.max(0.04, dur);
    growlRate = clamp(growlRate, 2, 200);
    growlDepth = clamp(growlDepth, 0, 1);
    const env = ctx.createGain();
    if (hold) this._envHold(env.gain, t, gain, attack, dur);
    else this._env(env.gain, t, gain, attack, dur);
    env.connect(out);

    const am = ctx.createGain();
    am.gain.value = 1 - growlDepth * 0.5;
    const lfo = ctx.createOscillator();
    lfo.type = 'sawtooth';
    lfo.frequency.setValueAtTime(growlRate * rand(0.9, 1.1), t);
    lfo.frequency.linearRampToValueAtTime(growlRate * rand(0.6, 0.85), t + dur);
    const depth = ctx.createGain();
    depth.gain.value = growlDepth * 0.5;
    lfo.connect(depth).connect(am.gain);

    const oscs = [];
    for (const detune of [1, 1.013, 0.502]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(hz(f0 * detune), t);
      // optional pitch apex / dip part-way through (shrieks, barks, chokes)
      if (fMid > 0) o.frequency.exponentialRampToValueAtTime(hz(fMid * detune), t + dur * clamp(midAt, 0.05, 0.9));
      o.frequency.exponentialRampToValueAtTime(hz(Math.max(20, f1 * detune)), t + dur);
      o.connect(am);
      oscs.push(o);
    }
    formants.forEach((f, i) => {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(hz(f * rand(0.92, 1.08)), t);
      bp.frequency.linearRampToValueAtTime(hz(f * rand(0.75, 0.95)), t + dur);
      bp.Q.value = q;
      const fg = ctx.createGain();
      fg.gain.value = 2.6 / (1 + i * 0.9);
      am.connect(bp).connect(fg).connect(env);
    });
    for (const n of [...oscs, lfo]) {
      n.start(t);
      n.stop(t + dur + 0.06);
    }
    if (breath > 0) {
      this._noise(env, { t, dur, gain: breath, attack, type: 'bandpass', freq: formants[1] * 1.2, freqEnd: formants[0], q: 1.1, hold: true });
    }
  }

  /**
   * Per-zombie voice identity. A non-zero `variant` (zombie id, index, or string) always
   * maps to the same throat; 0 / undefined rolls a fresh random one per call.
   */
  _timbre(variant = 0) {
    let seed;
    if (typeof variant === 'string' && variant.length) {
      let h = 7;
      for (let i = 0; i < variant.length; i++) h = (h * 31 + variant.charCodeAt(i)) % 100003;
      seed = h + 1;
    } else if (Number.isFinite(variant) && variant !== 0) {
      seed = variant;
    }
    const h = (n) => {
      if (seed === undefined) return Math.random();
      const x = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453;
      return x - Math.floor(x);
    };
    return {
      pitch: 0.82 + h(1) * 0.38, // vocal-fold size
      formant: 0.88 + h(2) * 0.26, // throat / skull size
      growl: 0.78 + h(3) * 0.5, // how fast the throat rattles
      breath: 0.75 + h(4) * 0.6, // how much air leaks through
    };
  }

  /** Wet bubble blips (fluid in the throat / acid / blood). */
  _gurgle(out, t, span, count, { lo = 240, hi = 520, gain = 0.16, rise = false } = {}) {
    for (let i = 0; i < count; i++) {
      const f = rand(lo, hi);
      this._tone(out, {
        t: t + Math.random() * span, dur: rand(0.03, 0.06), gain: gain * rand(0.6, 1), attack: 0.004,
        freq: f, freqEnd: f * (rise ? rand(1.4, 2.1) : rand(0.4, 0.65)),
      });
    }
  }

  /** Train of dry/wet glottal clicks at roughly `rate` Hz. */
  _rattle(out, t, span, rate, { gain = 0.3, lo = 700, hi = 1800, q = 4 } = {}) {
    const n = clamp(Math.round(span * rate), 1, 36);
    for (let i = 0; i < n; i++) {
      this._noise(out, {
        t: Math.max(t, t + (i + rand(-0.3, 0.3)) / rate), dur: rand(0.012, 0.024), gain: gain * rand(0.5, 1),
        attack: 0.001, type: 'bandpass', freq: rand(lo, hi), q,
      });
    }
  }

  /** Voiceless air through a ruined airway. */
  _breath(out, t, dur, { gain = 0.3, from = 1000, to = 1800, q = 1.4 } = {}) {
    this._noise(out, { t, dur, gain, attack: dur * 0.35, type: 'bandpass', freq: from, freqEnd: to, q, hold: true });
  }

  /** Dead weight hitting rain-soaked asphalt. */
  _bodyDrop(out, t, weight = 1) {
    this._tone(out, { t, dur: 0.14 + 0.08 * weight, gain: 0.5 * weight, freq: 88, freqEnd: 38 });
    this._noise(out, { t, dur: 0.12, gain: 0.35 * weight, type: 'lowpass', freq: 600, freqEnd: 180, brown: true });
    this._noise(out, { t: t + 0.008, dur: 0.11, gain: 0.3 * weight, attack: 0.004, type: 'bandpass', freq: 1900, freqEnd: 700, q: 0.9 });
    this._noise(out, { t: t + 0.03, dur: 0.16, gain: 0.1 * weight, attack: 0.02, type: 'highpass', freq: 3800 });
  }

  /** Distant moans drifting across the overpass in stereo. */
  _hordeAmbient(t, d) {
    if (t < this._lastHordeAt + 1.5) return;
    this._lastHordeAt = t;
    const level = clamp(1.15 - d / 70, 0.4, 1.1);
    const count = 3 + ((Math.random() * 3) | 0);
    let ts = t;
    for (let i = 0; i < count; i++) {
      const dur = rand(1.8, 3.2);
      const side = Math.random() < 0.5 ? -1 : 1;
      const tm = this._timbre(0);
      const v = this._voice({
        gain: rand(0.14, 0.24) * level, pan: side * rand(0.5, 0.95), panTo: -side * rand(0.2, 0.95), t: ts, dur,
        send: 0.95, drive: 2, lowpass: rand(520, 950),
        echo: { taps: [rand(0.27, 0.36), rand(0.58, 0.74)], gain: 0.45, lowpass: 700, spread: 0.8 },
      });
      const f0 = rand(72, 128) * tm.pitch;
      this._vocal(v, {
        t: ts, dur, f0, fMid: f0 * rand(1.04, 1.18), midAt: rand(0.25, 0.5), f1: f0 * rand(0.62, 0.8), gain: 0.7,
        formants: [450 * tm.formant, 900 * tm.formant, 2100 * tm.formant], q: 3.5,
        growlRate: rand(11, 19) * tm.growl, growlDepth: 0.5, breath: 0.22 * tm.breath, attack: dur * 0.35,
      });
      ts += rand(0.5, 1.1);
    }
    if (Math.random() < 0.3) {
      // one far-off feral shriek cutting through the rain
      const side = Math.random() < 0.5 ? -1 : 1;
      const tsx = t + rand(0.8, 2.6);
      const v = this._voice({
        gain: 0.09 * level, pan: side * 0.8, panTo: side * 0.3, t: tsx, dur: 0.9, send: 1.0, lowpass: 1500,
        echo: { taps: [0.33, 0.69], gain: 0.5, lowpass: 1100, spread: 0.8 },
      });
      this._vocal(v, { t: tsx, dur: 0.8, f0: 290, fMid: 410, midAt: 0.3, f1: 270, gain: 0.7, formants: [1000, 1900, 3000], growlRate: 55, growlDepth: 0.7, breath: 0.3, attack: 0.05 });
    }
  }

  /** Skull crack + bone snap + splatter. Player feedback: bypasses the vocal voice cap. */
  _headshotCrunch(t, d) {
    if (t < this._lastCrunchAt + 0.03) return;
    this._lastCrunchAt = t;
    const att = clamp(1 / (1 + Math.pow(d / 22, 1.5)), 0.22, 1);
    const lowpass = 1400 + 9000 / (1 + d / 14);
    const pan = rand(-0.25, 0.25);
    const c = this._voice({ gain: 0.85 * att, pan, send: 0.16, drive: 11, lowpass });
    // skull crack
    this._noise(c, { t, dur: 0.03, gain: 1.0, attack: 0.0004, type: 'highpass', freq: 2500, q: 0.5 });
    this._noise(c, { t, dur: 0.07, gain: 0.8, attack: 0.0006, type: 'bandpass', freq: 1800, freqEnd: 700, q: 2 });
    this._tone(c, { t, dur: 0.13, gain: 0.9, freq: 145, freqEnd: 50 });
    // bone snaps
    const snaps = 3 + ((Math.random() * 3) | 0);
    let ts = t + 0.008;
    for (let i = 0; i < snaps; i++) {
      const f = rand(900, 3200);
      this._noise(c, { t: ts, dur: rand(0.012, 0.02), gain: 0.6, attack: 0.0004, type: 'bandpass', freq: f, q: 5 });
      this._tone(c, { t: ts, dur: 0.022, gain: 0.22, attack: 0.0004, type: 'triangle', freq: f * 0.6, freqEnd: f * 0.3 });
      ts += rand(0.01, 0.024);
    }
    // wet matter
    this._noise(c, { t: t + 0.015, dur: 0.17, gain: 0.75, attack: 0.003, type: 'lowpass', freq: 2400, freqEnd: 340 });
    // splatter burst raining onto the asphalt
    const s = this._voice({ gain: 0.5 * att, pan: clamp(pan + rand(-0.4, 0.4), -1, 1), send: 0.3, lowpass });
    const drops = 6 + ((Math.random() * 4) | 0);
    for (let i = 0; i < drops; i++) {
      this._noise(s, {
        t: t + 0.05 + Math.pow(Math.random(), 0.8) * 0.3, dur: rand(0.018, 0.045), gain: rand(0.15, 0.45),
        attack: 0.001, type: 'bandpass', freq: rand(1200, 4000), freqEnd: rand(500, 1000), q: 2,
      });
    }
    this._gurgle(s, t + 0.03, 0.14, 4, { lo: 300, hi: 700, gain: 0.14 });
  }

  /** Subtle shuffle / stomp on wet asphalt. Heavily throttled; never steals vocal voices. */
  _zombieStep(t, d, variant) {
    if (t < this._lastZombieStepAt + 0.055) return;
    const att = 1 / (1 + Math.pow(d / 6, 1.8));
    if (att < 0.03) return;
    this._lastZombieStepAt = t;
    const tm = this._timbre(variant);
    const w = 2 - tm.pitch; // lower voices are heavier bodies
    const v = this._voice({
      gain: 0.3 * att, pan: rand(-1, 1) * Math.min(0.7, 0.15 + d / 25), send: Math.min(0.5, 0.14 + d / 50),
      lowpass: 700 + 6000 / (1 + d / 6),
    });
    if (Math.random() < 0.45) {
      // dragging shuffle
      this._noise(v, { t, dur: rand(0.16, 0.24), gain: 0.5, attack: 0.05, type: 'bandpass', freq: rand(600, 850), freqEnd: 380, q: 0.8 });
      this._noise(v, { t: t + 0.03, dur: 0.16, gain: 0.14, attack: 0.04, type: 'highpass', freq: 3600 });
    } else {
      // flat-footed stomp + slap
      this._noise(v, { t, dur: 0.075, gain: 0.8 * w, type: 'lowpass', freq: rand(140, 190), q: 1.1, brown: true });
      this._tone(v, { t, dur: 0.06, gain: 0.4 * w, freq: 78 * tm.pitch, freqEnd: 42 });
      this._noise(v, { t: t + 0.006, dur: rand(0.08, 0.12), gain: 0.36, attack: 0.004, type: 'bandpass', freq: rand(1600, 2300), freqEnd: 700, q: 0.9 });
      this._noise(v, { t: t + 0.03, dur: 0.13, gain: 0.1, attack: 0.02, type: 'highpass', freq: 3800 });
    }
  }

  /**
   * type: 'groan' | 'attack' | 'hurt' | 'death' | 'death_rattle' | 'spit' | 'spitter_gurgle' |
   *       'brute' | 'brute_roar' | 'runner_shriek' | 'aggro' | 'headshot_crunch' |
   *       'horde_ambient' | 'footstep_wet'
   * variant: optional per-zombie id; the same id always produces the same voice.
   */
  playZombieSound(type = 'groan', distance = 10, variant = 0) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const t = now + 0.004;
    const d = Math.max(0, Number.isFinite(distance) ? distance : 0);

    // non-vocal / ambient layers manage their own throttling
    if (type === 'horde_ambient') return void this._hordeAmbient(t, d);
    if (type === 'headshot_crunch') return void this._headshotCrunch(t, d);
    if (type === 'footstep_wet') return void this._zombieStep(t, d, variant);

    this._zombieVoices = this._zombieVoices.filter((end) => end > now);
    if (this._zombieVoices.length >= (ZOMBIE_PRIORITY.has(type) ? 10 : 6)) return;

    // distance cue: quieter, duller, wetter, and wider placement the further away
    const att = 1 / (1 + Math.pow(d / 8, 1.7));
    if (att < 0.012) return;
    const lowpass = 600 + 7000 / (1 + d / 7);
    const send = Math.min(0.8, 0.18 + d / 45);
    const pan = rand(-1, 1) * Math.min(0.8, 0.2 + d / 30);

    // who is making the noise: stable identity + a little per-utterance drift
    const tm = this._timbre(variant);
    const p = tm.pitch * rand(0.96, 1.05);
    const gr = tm.growl;
    const br = tm.breath;
    const F = (list) => list.map((f) => f * tm.formant);
    let dur = 1;

    switch (type) {
      case 'attack': {
        dur = rand(0.42, 0.58);
        const v = this._voice({ gain: 0.7 * att, pan, send, drive: 6, lowpass });
        // lunge inhale -> snarl -> jaw snap
        this._breath(v, t, 0.08, { gain: 0.3 * br, from: 900, to: 2400 });
        this._vocal(v, { t: t + 0.04, dur, f0: 150 * p, fMid: 178 * p, midAt: 0.2, f1: 92 * p, gain: 0.7, formants: F([760, 1350, 2700]), growlRate: 34 * gr, growlDepth: 0.78, breath: 0.5 * br, attack: 0.02 });
        this._noise(v, { t: t + 0.04, dur: dur * 0.7, gain: 0.3, attack: 0.02, type: 'bandpass', freq: 2300, freqEnd: 1100, q: 1 });
        this._rattle(v, t + dur * 0.75, 0.06, 40, { gain: 0.4, lo: 1500, hi: 3200, q: 5 });
        dur += 0.04;
        break;
      }

      case 'aggro': {
        // startled alert: sharp gasp, explosive bark, trailing snarl
        dur = rand(0.5, 0.62);
        const v = this._voice({ gain: 0.78 * att, pan, send: Math.min(0.9, send + 0.1), drive: 7, lowpass: lowpass * 1.15 });
        this._breath(v, t, 0.07, { gain: 0.45 * br, from: 800, to: 2600, q: 1.2 });
        const tb = t + 0.06;
        this._noise(v, { t: tb, dur: 0.05, gain: 0.5, attack: 0.001, type: 'bandpass', freq: 1900, freqEnd: 900, q: 0.9 });
        this._vocal(v, { t: tb, dur: 0.2, f0: 205 * p, fMid: 262 * p, midAt: 0.18, f1: 122 * p, gain: 0.85, formants: F([850, 1500, 2800]), growlRate: 46 * gr, growlDepth: 0.85, breath: 0.45 * br, attack: 0.008 });
        this._vocal(v, { t: tb + 0.17, dur: dur - 0.23, f0: 118 * p, f1: 82 * p, gain: 0.45, formants: F([640, 1200, 2500]), growlRate: 29 * gr, growlDepth: 0.9, breath: 0.35 * br, attack: 0.04 });
        break;
      }

      case 'hurt': {
        dur = rand(0.22, 0.32);
        const v = this._voice({ gain: 0.6 * att, pan, send, drive: 4, lowpass });
        this._vocal(v, { t, dur, f0: 205 * p, fMid: 232 * p, midAt: 0.15, f1: 118 * p, gain: 0.7, formants: F([820, 1500, 2800]), growlRate: 42 * gr, growlDepth: 0.55, breath: 0.4 * br, attack: 0.008 });
        // air punched out of a wet chest
        this._noise(v, { t, dur: 0.07, gain: 0.35, attack: 0.002, type: 'lowpass', freq: 1700, freqEnd: 420 });
        if (Math.random() < 0.5) this._gurgle(v, t + 0.05, dur * 0.6, 3, { gain: 0.1 });
        break;
      }

      case 'death':
      case 'death_rattle': {
        const style = (Math.random() * 3) | 0;
        const v = this._voice({ gain: 0.7 * att, pan, send, drive: 4, lowpass });
        if (style === 0) {
          // wet gurgling collapse
          dur = rand(1.1, 1.5);
          this._vocal(v, { t, dur, f0: 135 * p, f1: 44 * p, gain: 0.7, formants: F([560, 980, 2200]), growlRate: 17 * gr, growlDepth: 0.9, breath: 0.45 * br, attack: 0.03 });
          this._gurgle(v, t + 0.2, dur * 0.6, 10, { lo: 220, hi: 560, gain: 0.17 });
          this._rattle(v, t + dur * 0.35, dur * 0.4, 14, { gain: 0.16, lo: 500, hi: 1300 });
          this._bodyDrop(v, t + dur * 0.8, 1);
        } else if (style === 1) {
          // long wheezing exhale, then dead weight slapping the asphalt
          dur = rand(1.25, 1.6);
          const ex = dur * 0.74;
          this._breath(v, t, ex, { gain: 0.55 * br, from: 1700, to: 520, q: 2.2 });
          this._tone(v, { t: t + 0.05, dur: ex * 0.85, gain: 0.035, attack: 0.1, freq: rand(950, 1300), freqEnd: rand(560, 720), hold: true });
          this._vocal(v, { t, dur: ex, f0: 122 * p, f1: 58 * p, gain: 0.26, formants: F([520, 1000, 2300]), growlRate: 13 * gr, growlDepth: 0.95, breath: 0.2, attack: 0.08 });
          this._bodyDrop(v, t + dur * 0.78, 1.5);
        } else {
          // guttural choke: strangled stutters, then one last collapse of the airway
          let tc = t;
          const chokes = 3 + ((Math.random() * 2) | 0);
          for (let i = 0; i < chokes; i++) {
            const cd = rand(0.08, 0.14);
            this._noise(v, { t: tc, dur: 0.02, gain: 0.4, attack: 0.0008, type: 'bandpass', freq: rand(700, 1300), q: 3 });
            this._vocal(v, { t: tc, dur: cd, f0: rand(140, 165) * p, f1: rand(100, 118) * p, gain: 0.65, formants: F([700, 1250, 2500]), growlRate: 40 * gr, growlDepth: 0.9, breath: 0.3 * br, attack: 0.006 });
            tc += cd + rand(0.05, 0.1);
          }
          const fin = rand(0.5, 0.65);
          this._vocal(v, { t: tc, dur: fin, f0: 128 * p, f1: 46 * p, gain: 0.6, formants: F([540, 960, 2100]), growlRate: 15 * gr, growlDepth: 0.95, breath: 0.4 * br, attack: 0.02 });
          this._gurgle(v, tc + 0.1, fin * 0.6, 4, { gain: 0.13 });
          dur = tc - t + fin + 0.2;
          this._bodyDrop(v, t + dur - 0.2, 0.9);
        }
        dur += 0.2;
        break;
      }

      case 'spit': {
        dur = 0.6;
        const v = this._voice({ gain: 0.65 * att, pan, send, lowpass: lowpass * 1.3 });
        // phlegm hock -> retch -> projectile hiss
        this._gurgle(v, t, 0.1, 4, { lo: 260, hi: 600, gain: 0.12, rise: true });
        this._vocal(v, { t: t + 0.05, dur: 0.2, f0: 170 * p, f1: 120 * p, gain: 0.5, formants: F([900, 1700, 2900]), growlRate: 48 * gr, growlDepth: 0.8, breath: 0.6 * br, attack: 0.01 });
        this._noise(v, { t: t + 0.19, dur: 0.24, gain: 0.7, attack: 0.006, type: 'bandpass', freq: 2700, freqEnd: 700, q: 1.3 });
        this._noise(v, { t: t + 0.2, dur: 0.3, gain: 0.16, attack: 0.02, type: 'highpass', freq: 5200 });
        this._gurgle(v, t + 0.2, 0.2, 5, { lo: 320, hi: 760, gain: 0.14, rise: true });
        break;
      }

      case 'spitter_gurgle': {
        // idle spitter: acid bubbling up a rattling throat + chemical hiss
        dur = rand(1.0, 1.4);
        const v = this._voice({ gain: 0.6 * att, pan, send, drive: 3, lowpass: lowpass * 1.4 });
        this._vocal(v, { t, dur, f0: 96 * p, f1: 70 * p, gain: 0.4, formants: F([500, 1200, 2600]), growlRate: 13 * gr, growlDepth: 0.95, breath: 0.3 * br, attack: dur * 0.2 });
        this._gurgle(v, t + 0.05, dur * 0.85, 14 + ((Math.random() * 6) | 0), { lo: 250, hi: 720, gain: 0.17, rise: true });
        this._rattle(v, t + 0.1, dur * 0.7, 16 * gr, { gain: 0.14, lo: 600, hi: 1500 });
        this._noise(v, { t: t + 0.1, dur: dur - 0.1, gain: 0.2, attack: 0.15, type: 'highpass', freq: 4600, hold: true });
        this._noise(v, { t: t + 0.1, dur: dur - 0.15, gain: 0.16, attack: 0.2, type: 'bandpass', freq: 6600, freqEnd: 5200, q: 2.5, hold: true });
        for (let i = 0; i < 8; i++) { // sizzling droplets
          this._noise(v, { t: t + 0.15 + Math.random() * (dur - 0.25), dur: 0.012, gain: rand(0.1, 0.25), attack: 0.0006, type: 'highpass', freq: rand(5000, 8000) });
        }
        break;
      }

      case 'runner_shriek': {
        // feral sprinter: 260-440Hz gliding screech + vocal fry, then frantic panting
        const sd = rand(0.5, 0.75);
        const fLo = clamp(285 * p, 260, 330);
        const fHi = clamp(405 * p, 370, 440);
        const v = this._voice({ gain: 0.75 * att, pan, send: Math.min(0.9, send + 0.12), drive: 8, lowpass: lowpass * 1.5 });
        this._vocal(v, {
          t, dur: sd, f0: fLo, fMid: fHi, midAt: rand(0.28, 0.45), f1: clamp(fLo * rand(0.95, 1.1), 260, 440), gain: 0.8,
          formants: F([1100, 2100, 3400]), q: 5.5, growlRate: 62 * gr, growlDepth: 0.85, breath: 0.4 * br, attack: 0.025,
        });
        // fry / rasp riding on top
        this._noise(v, { t, dur: sd, gain: 0.3 * br, attack: 0.03, type: 'bandpass', freq: 3100, freqEnd: 2200, q: 1.2, hold: true });
        this._tone(v, { t, dur: sd, gain: 0.05, attack: 0.03, type: 'square', freq: fLo * 2.02, freqEnd: fHi * 1.9, hold: true });
        // hyperventilating: in-out-in-out
        const pants = 4;
        for (let i = 0; i < pants; i++) {
          const tp = t + sd + 0.03 + i * 0.112;
          const inhale = i % 2 === 0;
          this._breath(v, tp, 0.085, { gain: (inhale ? 0.34 : 0.44) * br, from: inhale ? 900 : 1900, to: inhale ? 2200 : 800, q: 1.3 });
          if (!inhale) this._tone(v, { t: tp, dur: 0.07, gain: 0.05, attack: 0.01, type: 'sawtooth', freq: fLo * 0.8, freqEnd: fLo * 0.62 });
        }
        dur = sd + 0.05 + pants * 0.112;
        break;
      }

      case 'brute':
      case 'brute_roar': {
        const big = type === 'brute_roar';
        const bp = clamp(p, 0.85, 1.1);
        dur = big ? rand(2.2, 2.8) : rand(1.6, 2.0);
        const v = this._voice({
          gain: 1.0 * att, pan: pan * 0.5, send: Math.min(0.95, send + (big ? 0.35 : 0.25)), drive: big ? 11 : 9, lowpass,
          echo: big
            ? { taps: [0.29, 0.55, 0.86], gain: 0.38, lowpass: 1500, spread: 0.7 }
            : { taps: [0.31], gain: 0.25, lowpass: 1200 },
        });
        // chest
        this._vocal(v, { t, dur, f0: 58 * bp, f1: 37 * bp, gain: 0.8, formants: F([380, 760, 1700]), growlRate: 19 * gr, growlDepth: 0.85, breath: 0.4, attack: 0.14 });
        // throat
        this._vocal(v, { t: t + 0.05, dur: dur * 0.85, f0: 116 * bp, f1: 70 * bp, gain: 0.35, formants: F([520, 1050, 2300]), growlRate: 27 * gr, growlDepth: 0.7, breath: 0.2, attack: 0.2 });
        // torn-air roar bed
        this._noise(v, { t, dur: dur * 0.9, gain: 0.3, attack: 0.2, type: 'bandpass', freq: 330, freqEnd: 150, q: 0.8, brown: true, hold: true });
        if (big) {
          // bellowing top layer that swells then sags
          this._vocal(v, { t: t + 0.12, dur: dur * 0.7, f0: 150 * bp, fMid: 176 * bp, midAt: 0.3, f1: 96 * bp, gain: 0.28, formants: F([620, 1200, 2500]), growlRate: 33 * gr, growlDepth: 0.8, breath: 0.25, attack: 0.25 });
        }
        // sub-bass chest rumble, all below 55Hz, two sines beating against each other
        const sub = this._voice({ gain: (big ? 0.85 : 0.7) * att, send: 0.1 });
        this._tone(sub, { t, dur, gain: 0.6, attack: 0.15, freq: 46 * bp, freqEnd: 30, hold: true });
        if (big) {
          this._tone(sub, { t, dur, gain: 0.45, attack: 0.2, freq: 49.5 * bp, freqEnd: 33, hold: true });
          this._tone(sub, { t, dur: 0.55, gain: 0.6, attack: 0.02, freq: 54, freqEnd: 26 }); // ground shock
        }
        break;
      }

      case 'groan':
      default: {
        const style = (Math.random() * 3) | 0;
        if (style === 0) {
          // deep guttural hollow moan
          dur = rand(1.1, 1.8);
          const v = this._voice({ gain: 0.5 * att, pan, send, drive: 3, lowpass });
          const f0 = rand(70, 88) * p;
          this._vocal(v, { t, dur, f0, fMid: f0 * rand(1.03, 1.1), midAt: 0.35, f1: rand(52, 64) * p, gain: 0.6, formants: F([420, 860, 2200]), q: 6, growlRate: rand(15, 21) * gr, growlDepth: 0.6, breath: 0.2 * br, attack: dur * 0.28 });
          this._tone(v, { t, dur, gain: 0.12, attack: dur * 0.3, type: 'triangle', freq: f0, freqEnd: f0 * 0.74, hold: true });
        } else if (style === 1) {
          // raspy broken-lung wheeze: mostly air, a whistle, barely any voice
          dur = rand(1.0, 1.5);
          const v = this._voice({ gain: 0.48 * att, pan, send, drive: 2, lowpass: lowpass * 1.2 });
          const inh = dur * 0.36;
          this._breath(v, t, inh, { gain: 0.45 * br, from: 900, to: 1900, q: 2.6 });
          this._breath(v, t + inh, dur - inh, { gain: 0.6 * br, from: 1700, to: 780, q: 3 });
          this._tone(v, { t: t + inh, dur: (dur - inh) * 0.8, gain: 0.03, attack: 0.08, freq: rand(1000, 1400), freqEnd: rand(700, 900), hold: true });
          this._vocal(v, { t: t + inh, dur: dur - inh, f0: rand(165, 195) * p, f1: rand(125, 145) * p, gain: 0.2, formants: F([700, 1300, 2600]), growlRate: rand(30, 38) * gr, growlDepth: 0.9, breath: 0.15, attack: 0.1 });
          this._rattle(v, t + inh + 0.1, (dur - inh) * 0.6, 22 * gr, { gain: 0.1, lo: 900, hi: 2000 });
        } else {
          // wet rattling throat rasp
          dur = rand(0.9, 1.5);
          const v = this._voice({ gain: 0.52 * att, pan, send, drive: 4, lowpass });
          this._vocal(v, { t, dur, f0: rand(60, 74) * p, f1: rand(44, 54) * p, gain: 0.6, formants: F([560, 1150, 2500]), growlRate: rand(11, 15) * gr, growlDepth: 0.95, breath: 0.35 * br, attack: dur * 0.2 });
          this._rattle(v, t + 0.08, dur * 0.8, rand(13, 19) * gr, { gain: 0.22, lo: 600, hi: 1500 });
          this._gurgle(v, t + 0.1, dur * 0.7, 6, { lo: 220, hi: 480, gain: 0.12 });
        }
        break;
      }
    }
    this._zombieVoices.push(t + dur);
  }

  // ──────────────────────────────────────────────────────── tower defense

  /** Dual-barrel 7.62mm sentry: two tight snaps a few ms apart + feed-mechanism clack. */
  playSentryShot(dist = 10) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    if (now < this._lastSentryAt + 0.055) return;
    const { att, lowpass, send, pan } = this._distGain(dist, 16);
    if (att < 0.02) return;
    this._lastSentryAt = now;
    const t = now + 0.001;
    const v = this._voice({ gain: 0.5 * att, pan, send, drive: 6, lowpass });
    for (let i = 0; i < 2; i++) {
      const tb = t + i * 0.021;
      const r = rand(0.95, 1.05) * (i ? 1.07 : 1);
      const g = i ? 0.72 : 1;
      this._noise(v, { t: tb, dur: 0.035, gain: 0.9 * g, attack: 0.0005, type: 'highpass', freq: 2600 * r, q: 0.5 });
      this._noise(v, { t: tb, dur: 0.09, gain: 0.8 * g, type: 'bandpass', freq: 1500 * r, freqEnd: 520, q: 0.8 });
      this._tone(v, { t: tb, dur: 0.08, gain: 0.8 * g, type: 'triangle', freq: 190 * r, freqEnd: 60 });
    }
    // servo-driven bolt / link ejection
    this._metal(v, t + 0.034, [2100, 3550, 5600], 0.028, 0.07, 0.6);
    const tail = this._voice({ gain: 0.16 * att, pan, send: Math.min(0.9, send + 0.4), lowpass });
    this._noise(tail, { t: t + 0.008, dur: 0.26, gain: 0.5, attack: 0.006, type: 'lowpass', freq: 2600, freqEnd: 480 });
  }

  /** High-voltage arc whip: bright noise crack + FM snap diving in pitch + crackle tail. */
  playTeslaZap(dist = 10) {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (now < this._lastTeslaAt + 0.09) return;
    const { att, lowpass, send, pan } = this._distGain(dist, 16);
    if (att < 0.02) return;
    this._lastTeslaAt = now;
    const t = now + 0.001;
    const r = rand(0.9, 1.12);
    const v = this._voice({ gain: 0.5 * att, pan, send: Math.min(0.8, send + 0.1), drive: 4, lowpass: lowpass * 1.4 });
    // arc strike
    this._noise(v, { t, dur: 0.05, gain: 0.9, attack: 0.0004, type: 'highpass', freq: 4200, q: 0.5 });
    this._noise(v, { t, dur: 0.16, gain: 0.7, attack: 0.0008, type: 'bandpass', freq: 6500 * r, freqEnd: 1800, q: 2.2 });
    // FM electric snap: carrier and modulator both plunge
    const snap = 0.14;
    const car = this._tone(v, { t, dur: snap, gain: 0.5, attack: 0.0006, type: 'sawtooth', freq: 2400 * r, freqEnd: 140 });
    const mod = ctx.createOscillator();
    mod.type = 'square';
    mod.frequency.setValueAtTime(hz(1650 * r), t);
    mod.frequency.exponentialRampToValueAtTime(90, t + snap);
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(1800, t);
    depth.gain.exponentialRampToValueAtTime(40, t + snap);
    mod.connect(depth).connect(car.osc.frequency);
    mod.start(t);
    mod.stop(t + snap + 0.06);
    // ionised-air crackle
    for (let i = 0; i < 5; i++) {
      this._noise(v, {
        t: t + 0.03 + Math.random() * 0.16, dur: rand(0.006, 0.014), gain: rand(0.2, 0.5),
        attack: 0.0004, type: 'highpass', freq: rand(3000, 7000),
      });
    }
    // transformer hum bleeding through
    this._tone(v, { t, dur: 0.18, gain: 0.12, attack: 0.004, type: 'square', freq: 118, freqEnd: 96, hold: true });
  }

  /** Pressurised napalm: gas whoosh + low-mid roar + crackle. Bursts overlap into a stream. */
  playFlamerBurst(dist = 10) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    if (now < this._lastFlamerAt + 0.16) return;
    const { att, lowpass, send, pan } = this._distGain(dist, 14);
    if (att < 0.02) return;
    this._lastFlamerAt = now;
    const t = now + 0.001;
    const v = this._voice({ gain: 0.5 * att, pan, send, drive: 3, lowpass });
    // gas jet
    this._noise(v, { t, dur: 0.4, gain: 0.55, attack: 0.03, type: 'bandpass', freq: rand(850, 1000), freqEnd: 2600, q: 0.8, hold: true });
    this._noise(v, { t, dur: 0.3, gain: 0.14, attack: 0.02, type: 'highpass', freq: 4800, hold: true });
    // rolling flame body
    this._noise(v, { t, dur: 0.46, gain: 0.9, attack: 0.05, type: 'lowpass', freq: 520, freqEnd: 300, brown: true, hold: true });
    this._noise(v, { t, dur: 0.44, gain: 0.5, attack: 0.06, type: 'bandpass', freq: rand(230, 290), q: 1.1, brown: true, hold: true });
    this._tone(v, { t, dur: 0.42, gain: 0.22, attack: 0.05, freq: 62, freqEnd: 48, hold: true });
    // fuel crackle
    for (let i = 0; i < 5; i++) {
      this._noise(v, {
        t: t + rand(0.03, 0.4), dur: rand(0.012, 0.03), gain: rand(0.15, 0.4),
        attack: 0.0008, type: 'bandpass', freq: rand(500, 1600), q: 3,
      });
    }
  }

  /** Hydraulic base slamming into the asphalt, lock engaging, rising confirmation chime. */
  playBuildPlace() {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    const v = this._voice({ gain: 0.75, send: 0.2, drive: 5 });
    // heavy thud
    this._tone(v, { t, dur: 0.22, gain: 0.9, freq: 120, freqEnd: 40 });
    this._noise(v, { t, dur: 0.16, gain: 0.7, type: 'lowpass', freq: 800, freqEnd: 170, brown: true });
    this._metal(v, t, [420, 705, 1130], 0.12, 0.14, 0.4);
    // hydraulic ram bleeding off
    this._noise(v, { t: t + 0.02, dur: 0.22, gain: 0.3, attack: 0.02, type: 'bandpass', freq: 2400, freqEnd: 900, q: 1.1 });
    // lock pins
    this._metal(v, t + 0.12, [1650, 2780, 4400], 0.045, 0.12, 0.8);
    this._tone(v, { t: t + 0.12, dur: 0.05, gain: 0.25, type: 'triangle', freq: 250, freqEnd: 130 });
    // rising confirmation chime (E5 -> B5 -> E6)
    const c = this._voice({ gain: 0.4, send: 0.32 });
    this._tone(c, { t: t + 0.2, dur: 0.14, gain: 0.2, attack: 0.003, type: 'triangle', freq: 659.25 });
    this._tone(c, { t: t + 0.29, dur: 0.16, gain: 0.21, attack: 0.003, type: 'triangle', freq: 987.77 });
    this._tone(c, { t: t + 0.38, dur: 0.36, gain: 0.23, attack: 0.003, type: 'triangle', freq: 1318.5 });
    this._tone(c, { t: t + 0.38, dur: 0.28, gain: 0.06, attack: 0.003, type: 'sine', freq: 2637 });
  }

  /** Accelerating pneumatic ratchet, air release, then a bright stepped power-up chord. */
  playBuildUpgrade() {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    const v = this._voice({ gain: 0.6, send: 0.16 });
    // ratchet teeth, speeding up and rising
    let tc = t;
    for (let i = 0; i < 7; i++) {
      const f = 1500 + i * 190;
      this._metal(v, tc, [f, f * 1.66], 0.02, 0.09, 0.9);
      tc += 0.05 - i * 0.004;
    }
    // pneumatic drive under the ratchet + exhaust puff
    this._noise(v, { t, dur: 0.3, gain: 0.22, attack: 0.04, type: 'bandpass', freq: 1400, freqEnd: 3200, q: 1.2, hold: true });
    this._noise(v, { t: tc, dur: 0.14, gain: 0.4, attack: 0.002, type: 'highpass', freq: 3400, q: 0.5 });
    this._tone(v, { t: tc, dur: 0.08, gain: 0.35, type: 'triangle', freq: 210, freqEnd: 100 });
    // charge sweep into the chord
    const c = this._voice({ gain: 0.42, send: 0.35 });
    this._tone(c, { t: t + 0.05, dur: 0.34, gain: 0.07, attack: 0.2, type: 'sine', freq: 330, freqEnd: 1320, hold: true });
    // two-tone harmonic chord: A5+E6, then C#6+A6
    const t1 = t + 0.36;
    const t2 = t + 0.48;
    this._tone(c, { t: t1, dur: 0.22, gain: 0.18, attack: 0.003, type: 'triangle', freq: 880 });
    this._tone(c, { t: t1, dur: 0.22, gain: 0.14, attack: 0.003, type: 'triangle', freq: 1318.5 });
    this._tone(c, { t: t2, dur: 0.5, gain: 0.2, attack: 0.003, type: 'triangle', freq: 1108.73 });
    this._tone(c, { t: t2, dur: 0.5, gain: 0.17, attack: 0.003, type: 'triangle', freq: 1760 });
    this._tone(c, { t: t2, dur: 0.36, gain: 0.05, attack: 0.003, type: 'sine', freq: 3520 });
  }

  /** Mount disengaging + pressure dump, then a crisp credit-register chime. */
  playBuildSell() {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    const v = this._voice({ gain: 0.6, send: 0.14 });
    // disengage click
    this._metal(v, t, [1500, 2500, 3900], 0.035, 0.13, 0.9);
    this._tone(v, { t, dur: 0.07, gain: 0.35, type: 'triangle', freq: 240, freqEnd: 110 });
    // pressure dump, falling
    this._noise(v, { t: t + 0.02, dur: 0.16, gain: 0.28, attack: 0.008, type: 'bandpass', freq: 2600, freqEnd: 800, q: 1.1 });
    this._metal(v, t + 0.07, [1100, 1900], 0.03, 0.08, 0.7);
    // register: two bright bell strikes (G6 -> C7) with inharmonic partials
    const c = this._voice({ gain: 0.4, send: 0.3 });
    const bell = (tb, f, g, dur) => {
      this._tone(c, { t: tb, dur, gain: g, attack: 0.001, type: 'triangle', freq: f });
      this._tone(c, { t: tb, dur: dur * 0.7, gain: g * 0.35, attack: 0.001, type: 'sine', freq: f * 2.76 });
      this._tone(c, { t: tb, dur: dur * 0.45, gain: g * 0.2, attack: 0.001, type: 'sine', freq: f * 5.4 });
    };
    bell(t + 0.15, 1567.98, 0.2, 0.12);
    bell(t + 0.225, 2093, 0.22, 0.42);
    this._noise(c, { t: t + 0.15, dur: 0.02, gain: 0.12, attack: 0.0005, type: 'highpass', freq: 6000 });
  }

  /** Urgent double-beep klaxon. Self-limited to once every 2.2s. */
  playCoreAlert() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    if (now < this._lastCoreAlertAt + 2.2) return;
    this._lastCoreAlertAt = now;
    const t = now + 0.001;
    const v = this._voice({ gain: 0.42, send: 0.3, drive: 3, lowpass: 3400 });
    for (let i = 0; i < 2; i++) {
      const tb = t + i * 0.23;
      this._tone(v, { t: tb, dur: 0.16, gain: 0.4, attack: 0.004, type: 'square', freq: 932.33, hold: true });
      this._tone(v, { t: tb, dur: 0.16, gain: 0.3, attack: 0.004, type: 'sawtooth', freq: 698.46, hold: true });
      this._tone(v, { t: tb, dur: 0.16, gain: 0.3, attack: 0.004, type: 'sine', freq: 116.5, hold: true });
      this._noise(v, { t: tb, dur: 0.012, gain: 0.25, attack: 0.0005, type: 'bandpass', freq: 1800, q: 1.5 });
    }
  }

  /** Wave 5 Alpha Juggernaut: sub-bass war-horn cluster under a dissonant metal screech. */
  playBossHorn() {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.02;
    const dur = 3.6;
    const root = 38.89; // Eb1

    const v = this._voice({
      gain: 0.6, send: 0.75, drive: 5,
      echo: { taps: [0.42, 0.85], gain: 0.3, lowpass: 900, spread: 0.7 },
    });
    this._horn(v, t, dur, root, true);
    // second horn a semitone above: the beating cluster is what makes it feel wrong
    const v2 = this._voice({ gain: 0.3, send: 0.8, drive: 4, pan: rand(-0.3, 0.3) });
    this._horn(v2, t + 0.09, dur - 0.2, root * 1.0595, true);

    const sub = this._voice({ gain: 0.8, send: 0.1 });
    this._tone(sub, { t, dur, gain: 0.6, attack: 0.5, freq: root, freqEnd: root * 0.94, hold: true });
    this._tone(sub, { t, dur, gain: 0.45, attack: 0.6, freq: root * 1.06, freqEnd: root, hold: true });
    this._tone(sub, { t, dur: 0.7, gain: 0.6, attack: 0.02, freq: 60, freqEnd: 24 }); // ground shock

    // dissonant metallic screech: minor-second saw pair with accelerating vibrato + scraped steel
    const ts = t + 0.7;
    const sd = 2.4;
    const side = Math.random() < 0.5 ? -1 : 1;
    const s = this._voice({ gain: 0.3, pan: side * 0.5, panTo: -side * 0.4, t: ts, dur: sd, send: 0.9, drive: 6, lowpass: 5200 });
    const vib = ctx.createOscillator();
    vib.frequency.setValueAtTime(5, ts);
    vib.frequency.linearRampToValueAtTime(13, ts + sd);
    const vibDepth = ctx.createGain();
    vibDepth.gain.setValueAtTime(6, ts);
    vibDepth.gain.linearRampToValueAtTime(38, ts + sd);
    vib.connect(vibDepth);
    for (const [f0, f1, g] of [[1244.5, 1090, 0.2], [1318.5, 1172, 0.17], [1865, 1640, 0.07]]) {
      const o = this._tone(s, { t: ts, dur: sd, gain: g, attack: 0.5, type: 'sawtooth', freq: f0, freqEnd: f1, hold: true });
      vibDepth.connect(o.osc.frequency);
    }
    vib.start(ts);
    vib.stop(ts + sd + 0.1);
    this._noise(s, { t: ts, dur: sd, gain: 0.5, attack: 0.6, type: 'bandpass', freq: 3100, freqEnd: 1900, q: 6, hold: true });
    this._noise(s, { t: ts + 0.2, dur: sd - 0.4, gain: 0.3, attack: 0.5, type: 'bandpass', freq: 2210, freqEnd: 2650, q: 9, hold: true });
    // struck hull plate ringing underneath
    const m = this._voice({ gain: 0.4, send: 0.9, pan: -side * 0.3 });
    this._metal(m, t + 0.02, [311, 523, 829, 1320], 1.2, 0.1, 0.3);
  }

  // ──────────────────────────────────────────────────────────────── world

  playThunder() {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + rand(0.15, 0.7); // light arrives before sound
    const dur = rand(4.5, 6.5);
    const pan = rand(-0.5, 0.5);

    if (Math.random() < 0.55) {
      // close strike: tearing crack
      const c = this._voice({ gain: 0.5, pan, send: 0.7, drive: 6 });
      this._noise(c, { t, dur: 0.22, gain: 0.8, attack: 0.001, type: 'highpass', freq: 900, q: 0.5 });
      this._noise(c, { t: t + 0.07, dur: 0.3, gain: 0.5, attack: 0.002, type: 'bandpass', freq: 1500, freqEnd: 400, q: 0.7 });
    }

    // rolling rumble with random swells
    const v = this._voice({ gain: 0.9, pan, send: 0.6 });
    const src = ctx.createBufferSource();
    src.buffer = this._brown;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(320, t);
    lp.frequency.exponentialRampToValueAtTime(60, t + dur);
    const g = ctx.createGain();
    const steps = 48;
    const curve = new Float32Array(steps);
    for (let i = 0; i < steps; i++) {
      const x = i / (steps - 1);
      const swell = 0.45 + 0.55 * Math.random();
      curve[i] = Math.min(1, i / 2) * Math.exp(-x * 3.1) * swell * 1.5;
    }
    curve[steps - 1] = 0;
    g.gain.setValueAtTime(0, t);
    g.gain.setValueCurveAtTime(curve, t + 0.001, dur);
    src.connect(lp).connect(g).connect(v);
    src.start(t, Math.random() * 3);
    src.stop(t + dur + 0.1);

    this._tone(v, { t, dur: dur * 0.6, gain: 0.55, attack: 0.05, freq: 40, freqEnd: 25 });
  }

  _horn(out, t, dur, root, dissonant) {
    const ctx = this.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 1.4;
    lp.frequency.setValueAtTime(170, t);
    lp.frequency.exponentialRampToValueAtTime(1000, t + dur * 0.4);
    lp.frequency.exponentialRampToValueAtTime(230, t + dur);
    const env = ctx.createGain();
    this._envHold(env.gain, t, 0.5, dur * 0.22, dur);
    lp.connect(env).connect(out);

    const partials = [
      ['sawtooth', 1, 0.5], ['sawtooth', 1.007, 0.4], ['sawtooth', 1.498, 0.28],
      ['square', 0.5, 0.3], ['sawtooth', 2.003, 0.14],
    ];
    if (dissonant) partials.push(['sawtooth', 1.414, 0.2]);
    for (const [type, ratio, amp] of partials) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(root * ratio * 0.94, t);
      o.frequency.exponentialRampToValueAtTime(root * ratio, t + dur * 0.25);
      o.frequency.setValueAtTime(root * ratio, t + dur * 0.75);
      o.frequency.exponentialRampToValueAtTime(root * ratio * 0.965, t + dur);
      const g = ctx.createGain();
      g.gain.value = amp;
      o.connect(g).connect(lp);
      o.start(t);
      o.stop(t + dur + 0.1);
    }
  }

  /** Ominous two-blast quarantine horn. */
  playWaveStart(wave = 1) {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.02;
    const w = Math.max(1, wave | 0);
    const boss = w % 5 === 0;
    const root = 58.27 * (boss ? 0.841 : 1) * Math.pow(0.985, Math.min(w, 12));
    const v = this._voice({ gain: 0.5, send: 0.65, drive: 3 });
    this._horn(v, t, 1.25, root, boss);
    this._horn(v, t + 1.45, 2.3, root, boss || w >= 6);
    const sub = this._voice({ gain: 0.5, send: 0.1 });
    this._tone(sub, { t, dur: 1.25, gain: 0.45, attack: 0.25, freq: root / 2, hold: true });
    this._tone(sub, { t: t + 1.45, dur: 2.3, gain: 0.5, attack: 0.4, freq: root / 2, hold: true });
    // distant metallic gate slam under the horn
    const m = this._voice({ gain: 0.35, send: 0.9, pan: rand(-0.4, 0.4) });
    this._metal(m, t + 0.02, [310, 523, 811], 0.3, 0.12, 0.4);
  }

  // ───────────────────────────────────────────────────────────── ambience

  _buildAmbience() {
    const ctx = this.ctx;
    if (!ctx || this._ambience) return;
    const t = ctx.currentTime;
    const sources = [];

    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0, t);
    bus.gain.linearRampToValueAtTime(1, t + 2.5);
    bus.connect(this.master);

    const lfo = (freq, depth, target) => {
      const o = ctx.createOscillator();
      o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = depth;
      o.connect(g).connect(target);
      o.start(t);
      sources.push(o);
    };
    const loop = (buffer, rate = 1) => {
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      s.loop = true;
      s.playbackRate.value = rate;
      s.start(t, Math.random() * (buffer.duration - 0.5));
      sources.push(s);
      return s;
    };
    const filter = (type, freq, q = 0.7) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      return f;
    };
    const gain = (value) => {
      const g = ctx.createGain();
      g.gain.value = value;
      return g;
    };

    // rain: airy hiss + mid patter on asphalt + low roof drumming, gusting slowly
    const rain = loop(this._white);
    const hiss = gain(0.085);
    rain.connect(filter('highpass', 1300)).connect(filter('lowpass', 8500)).connect(hiss).connect(bus);
    lfo(0.11, 0.025, hiss.gain);
    const patter = gain(0.075);
    rain.connect(filter('bandpass', 430, 0.6)).connect(patter).connect(bus);
    lfo(0.07, 0.02, patter.gain);
    const drum = gain(0.2);
    loop(this._brown, 1.3).connect(filter('bandpass', 140, 0.8)).connect(drum).connect(bus);

    // wind: breathing low drone + thin whistle through the overpass
    const wind = loop(this._brown, 0.8);
    const windBand = filter('bandpass', 260, 1.4);
    const windGain = gain(0.34);
    wind.connect(windBand).connect(windGain).connect(bus);
    lfo(0.06, 120, windBand.frequency);
    lfo(0.043, 0.16, windGain.gain);
    const whistleBand = filter('bandpass', 780, 7);
    const whistleGain = gain(0.05);
    wind.connect(whistleBand).connect(whistleGain).connect(bus);
    lfo(0.09, 220, whistleBand.frequency);
    lfo(0.031, 0.035, whistleGain.gain);

    // sub drone: two beating sines for unease
    for (const f of [46.2, 46.9, 69.4]) {
      const o = ctx.createOscillator();
      o.frequency.value = f;
      o.connect(gain(f > 60 ? 0.012 : 0.03)).connect(bus);
      o.start(t);
      sources.push(o);
    }

    this._ambience = { bus, sources };
  }
}
