// DEADFALL — procedural Web Audio SFX engine.
// Everything is synthesised at runtime: no audio assets are loaded.
//
// Signal flow:
//   voices ─┬─> sfxBus ───────────────┐
//           └─> reverb (alley IR) ────┼─> compressor ─> master ─> destination
//   ambience (rain / wind / drone) ───────────────────> master

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const rand = (lo, hi) => lo + Math.random() * (hi - lo);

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
  _voice({ gain = 1, pan = 0, send = 0, drive = 0, lowpass = 0 } = {}) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.value = gain;
    let tail = g;
    if (lowpass > 0) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = lowpass;
      lp.Q.value = 0.5;
      tail.connect(lp);
      tail = lp;
    }
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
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
    param.setValueAtTime(0.0001, t);
    param.linearRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    param.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, attack + 0.01));
  }

  /** Sustained envelope: swell, hold, release. */
  _envHold(param, t, peak, attack, dur) {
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
    f.frequency.setValueAtTime(Math.max(20, freq), t);
    if (freqEnd > 0) f.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + dur);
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
    osc.frequency.setValueAtTime(Math.max(1, freq), t);
    if (freqEnd > 0) osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), t + dur);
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

  // ─────────────────────────────────────────────────────────────── weapons

  playGunshot(weaponId = 'm9') {
    if (!this._ready()) return;
    const t = this.ctx.currentTime + 0.001;
    const r = rand(0.96, 1.04);
    const pan = rand(-0.06, 0.06);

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

    const rifle = weaponId === 'm4';
    const tOut = t + (rifle ? 0.15 : 0.1);
    const tIn = t + (rifle ? 1.0 : 0.75);
    const tRelease = t + (rifle ? 1.6 : 1.15);
    const pitch = rifle ? 0.8 : 1;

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
  _vocal(out, { t, dur, f0, f1, gain = 1, formants = [600, 1100, 2400], growlRate = 24, growlDepth = 0.5, breath = 0.25, attack = 0.06, hold = true }) {
    const ctx = this.ctx;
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
      o.frequency.setValueAtTime(f0 * detune, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, f1 * detune), t + dur);
      o.connect(am);
      oscs.push(o);
    }
    formants.forEach((f, i) => {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(f * rand(0.92, 1.08), t);
      bp.frequency.linearRampToValueAtTime(f * rand(0.75, 0.95), t + dur);
      bp.Q.value = 4.5;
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

  playZombieSound(type = 'groan', distance = 10) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    this._zombieVoices = this._zombieVoices.filter((end) => end > now);
    const priority = type === 'brute' || type === 'death' || type === 'attack';
    if (this._zombieVoices.length >= (priority ? 10 : 6)) return;

    // distance cue: quieter, duller, wetter, and wider placement the further away
    const d = Math.max(0, distance || 0);
    const att = 1 / (1 + Math.pow(d / 8, 1.7));
    if (att < 0.012) return;
    const lowpass = 600 + 7000 / (1 + d / 7);
    const send = Math.min(0.8, 0.18 + d / 45);
    const pan = rand(-1, 1) * Math.min(0.8, 0.2 + d / 30);
    const t = now + 0.004;
    const p = rand(0.9, 1.12);
    let dur = 1;

    switch (type) {
      case 'attack': {
        dur = rand(0.4, 0.55);
        const v = this._voice({ gain: 0.7 * att, pan, send, drive: 5, lowpass });
        this._vocal(v, { t, dur, f0: 150 * p, f1: 92 * p, gain: 0.7, formants: [760, 1350, 2700], growlRate: 34, growlDepth: 0.75, breath: 0.5, attack: 0.02 });
        this._noise(v, { t, dur: dur * 0.7, gain: 0.3, attack: 0.02, type: 'bandpass', freq: 2300, freqEnd: 1100, q: 1 });
        break;
      }
      case 'hurt': {
        dur = rand(0.2, 0.3);
        const v = this._voice({ gain: 0.6 * att, pan, send, drive: 4, lowpass });
        this._vocal(v, { t, dur, f0: 205 * p, f1: 118 * p, gain: 0.7, formants: [820, 1500, 2800], growlRate: 42, growlDepth: 0.5, breath: 0.4, attack: 0.008 });
        break;
      }
      case 'death': {
        dur = rand(1.1, 1.5);
        const v = this._voice({ gain: 0.7 * att, pan, send, drive: 4, lowpass });
        this._vocal(v, { t, dur, f0: 135 * p, f1: 44 * p, gain: 0.7, formants: [560, 980, 2200], growlRate: 17, growlDepth: 0.9, breath: 0.45, attack: 0.03 });
        // wet gurgle
        for (let i = 0; i < 6; i++) {
          this._tone(v, { t: t + 0.25 + i * rand(0.08, 0.15), dur: 0.05, gain: 0.16, freq: rand(240, 520), freqEnd: rand(120, 200) });
        }
        // body drop
        this._tone(v, { t: t + dur * 0.8, dur: 0.14, gain: 0.5, freq: 85, freqEnd: 40 });
        this._noise(v, { t: t + dur * 0.8, dur: 0.1, gain: 0.3, type: 'lowpass', freq: 600, brown: true });
        break;
      }
      case 'spit': {
        dur = 0.5;
        const v = this._voice({ gain: 0.65 * att, pan, send, lowpass: lowpass * 1.3 });
        this._vocal(v, { t, dur: 0.2, f0: 170 * p, f1: 120 * p, gain: 0.5, formants: [900, 1700, 2900], growlRate: 48, growlDepth: 0.8, breath: 0.6, attack: 0.01 });
        this._noise(v, { t: t + 0.14, dur: 0.24, gain: 0.7, attack: 0.006, type: 'bandpass', freq: 2700, freqEnd: 700, q: 1.3 });
        for (let i = 0; i < 5; i++) {
          this._tone(v, { t: t + 0.16 + i * rand(0.03, 0.06), dur: 0.035, gain: 0.14, freq: rand(320, 760), freqEnd: rand(900, 1300) });
        }
        break;
      }
      case 'brute': {
        dur = rand(1.6, 2.0);
        const v = this._voice({ gain: 1.0 * att, pan: pan * 0.5, send: Math.min(0.9, send + 0.25), drive: 9, lowpass });
        this._vocal(v, { t, dur, f0: 58 * p, f1: 37 * p, gain: 0.8, formants: [380, 760, 1700], growlRate: 19, growlDepth: 0.85, breath: 0.4, attack: 0.14 });
        this._vocal(v, { t: t + 0.05, dur: dur * 0.85, f0: 116 * p, f1: 70 * p, gain: 0.35, formants: [520, 1050, 2300], growlRate: 27, growlDepth: 0.7, breath: 0.2, attack: 0.2 });
        const sub = this._voice({ gain: 0.7 * att, send: 0.1 });
        this._tone(sub, { t, dur, gain: 0.6, attack: 0.15, freq: 44 * p, freqEnd: 30, hold: true });
        break;
      }
      case 'groan':
      default: {
        dur = rand(0.9, 1.6);
        const v = this._voice({ gain: 0.5 * att, pan, send, drive: 3, lowpass });
        this._vocal(v, { t, dur, f0: rand(78, 98) * p, f1: rand(58, 70) * p, gain: 0.6, formants: [600, 1080, 2400], growlRate: rand(19, 27), growlDepth: 0.65, breath: 0.3, attack: dur * 0.25 });
        break;
      }
    }
    this._zombieVoices.push(t + dur);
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
