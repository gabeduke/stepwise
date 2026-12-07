// Stepwise synth: every sound in the game, made with the Web Audio API.
//
// Signal path:
//   voices ─┬─> bus ───────────────────────────┬─> master ─> compressor ─> out
//           └─> reverbIn ─> convolver ─> wet ──┘
//
// Nothing here touches the Web Audio API until unlock() is called from a user
// gesture, so the module loads (and logs what it would play) in node too.

import { midiToFreq, mod12 } from './theory.js';

const LOG_CAP = 400;
const MASTER_LEVEL = 0.75; // the compressor below adds about 4 dB of make-up gain
const REVERB_SECONDS = 1.8;
const REVERB_WET = 0.35;
const DRONE_LEVEL = 0.028; // estimated at roughly 8 dB under a single stone note
const DRONE_FADE = 0.5; // time constant; about 95% of the way after 1.5 s
const LOOKAHEAD = 0.012; // schedule a hair ahead so attacks are never cut
const MAX_VOICES = 40; // sounding at the same moment
const MAX_SCHEDULED = 200; // started or waiting to start
const SILENT = 0.0001; // exponential ramps cannot reach 0

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const num = (x, fallback) => (Number.isFinite(x) ? x : fallback);

// 0 in the middle of the range, rising to 1 at the top (midi 105): used to
// soften and darken high notes so they are not shrill.
const highness = (midi) => clamp((midi - 72) / 33, 0, 1);
// 0 above middle C, rising to 1 at the bottom (midi 45): used to push energy
// into the octave partial, which is what small speakers can reproduce.
const lowness = (midi) => clamp((60 - midi) / 15, 0, 1);

// A timbre is a function of pitch returning:
//   level    peak amplitude of the whole voice at vel 1
//   attack   seconds
//   send     how much goes to the reverb
//   cutoff   null, or [startHz, endHz, seconds] for a falling lowpass
//   partials [{ ratio, type, gain, decay (fraction of dur), offsetHz }]
const TIMBRES = {
  // Soft mallet / kalimba pluck.
  stone(midi) {
    const f = midiToFreq(midi);
    const hi = highness(midi);
    const low = lowness(midi);
    return {
      level: 0.24 * (1 - 0.45 * hi),
      attack: 0.004,
      send: 0.22,
      cutoff: [clamp(f * (6 - 3 * hi), 900, 6500), clamp(f * 2.2, 600, 4200), 0.25],
      partials: [
        { ratio: 1, type: 'sine', gain: 1, decay: 1 },
        { ratio: 2, type: 'triangle', gain: 0.16 + 0.34 * low, decay: 0.55 },
        { ratio: 4, type: 'sine', gain: 0.08 * (1 - hi), decay: 0.1 },
      ],
    };
  },

  // Bell / glass: slower attack, a beating pair on the fundamental, bright
  // bell partials, a long ring and a lot of reverb. No lowpass.
  glass(midi) {
    const hi = highness(midi);
    return {
      level: 0.2 * (1 - 0.4 * hi),
      attack: 0.016,
      send: 0.55,
      cutoff: null,
      partials: [
        { ratio: 1, type: 'sine', gain: 1, decay: 1 },
        { ratio: 1, type: 'sine', gain: 0.7, decay: 1, offsetHz: 2.2 },
        { ratio: 2, type: 'sine', gain: 0.45, decay: 0.7, offsetHz: -1.5 },
        { ratio: 4, type: 'sine', gain: 0.14 * (1 - hi), decay: 0.35 },
        { ratio: 5.4, type: 'sine', gain: 0.06 * (1 - hi), decay: 0.15 },
      ],
    };
  },

  // Warm, rounded tone for chords.
  warm(midi) {
    const f = midiToFreq(midi);
    const hi = highness(midi);
    const low = lowness(midi);
    return {
      level: 0.22 * (1 - 0.4 * hi),
      attack: 0.03,
      send: 0.4,
      cutoff: [clamp(f * 4, 700, 3200), clamp(f * 2, 500, 2000), 0.8],
      partials: [
        { ratio: 1, type: 'triangle', gain: 1, decay: 1 },
        { ratio: 1, type: 'sine', gain: 0.6, decay: 1, offsetHz: 1.2 },
        { ratio: 2, type: 'sine', gain: 0.2 + 0.25 * low, decay: 0.6 },
      ],
    };
  },
};

TIMBRES.click = (midi) => ({
  level: 0.16,
  attack: 0.001,
  send: 0.04,
  cutoff: null,
  partials: [
    { ratio: 1, type: 'sine', gain: 1, decay: 1 },
    { ratio: 2.76, type: 'sine', gain: 0.35, decay: 0.5 },
  ],
});

const KIND_TIMBRE = { stone: 'stone', leap: 'stone', scale: 'stone', fall: 'stone', echo: 'glass', chord: 'warm', win: 'stone' };

export class Synth {
  constructor() {
    this.ctx = null;
    this.log = [];
    this.lastError = null; // the last Web Audio error swallowed, for debugging
    this._muted = false;
    this._droneWant = null; // what the caller asked for (kept until unlock)
    this._droneKey = null; // what is sounding
    this._drone = null;
    this._active = 0;
    this._spans = []; // [start, end] of every voice not yet finished
    this._warned = false;
  }

  // ---- lifecycle -----------------------------------------------------------

  unlock() {
    try {
      if (!this.ctx) {
        const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
        if (!AC) return Promise.resolve(false);
        this._build(new AC());
      }
      const ctx = this.ctx;
      if (ctx.state !== 'running' && ctx.state !== 'closed' && typeof ctx.resume === 'function') {
        const p = ctx.resume();
        if (p && typeof p.then === 'function') return p.then(() => true, () => false);
      }
    } catch (err) {
      this._fail(err);
    }
    return Promise.resolve(!!this.ctx);
  }

  get state() {
    return this.ctx ? this.ctx.state : 'none';
  }

  get muted() {
    return this._muted;
  }

  setMuted(b) {
    this._muted = !!b;
    if (!this.ctx) return;
    this._try(() => {
      const now = this.ctx.currentTime;
      const g = this._master.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.setTargetAtTime(this._muted ? 0 : MASTER_LEVEL, now, 0.03);
    });
  }

  // ---- the public sounds ---------------------------------------------------

  note(midi, { delay = 0, dur = 1.2, vel = 0.8, kind = 'stone' } = {}) {
    this._play(midi, { delay, dur, vel, kind });
  }

  interval(fromMidi, toMidi) {
    this._play(fromMidi, { dur: 0.6, vel: 0.45, kind: 'leap' });
    this._play(toMidi, { delay: 0.13, dur: 1.2, vel: 0.8, kind: 'leap' });
  }

  echo(fromMidi, toMidi) {
    this._play(fromMidi, { dur: 1.5, vel: 0.75, kind: 'echo' });
    this._play(toMidi, { delay: 0.6, dur: 1.5, vel: 0.75, kind: 'echo' });
    this._play(fromMidi, { delay: 1.3, dur: 2.6, vel: 0.55, kind: 'echo' });
    this._play(toMidi, { delay: 1.3, dur: 2.6, vel: 0.55, kind: 'echo' });
  }

  chord(midis, { strum = 0.06 } = {}) {
    const notes = Array.from(midis ?? []);
    if (!notes.length) return;
    const gap = Math.max(0, num(strum, 0.06));
    const vel = 0.75 / Math.sqrt(notes.length);
    notes.forEach((m, i) => this._play(m, { delay: i * gap, dur: 2.6, vel, kind: 'chord' }));
  }

  scale(midis, { gap = 0.22 } = {}) {
    const notes = Array.from(midis ?? []);
    const step = Math.max(0.02, num(gap, 0.22));
    const dur = clamp(step * 3, 0.5, 1.2);
    notes.forEach((m, i) => this._play(m, { delay: i * step, dur, vel: 0.7, kind: 'scale' }));
  }

  fall(midi) {
    if (!Number.isFinite(midi)) return;
    this._play(midi, { dur: 0.8, vel: 0.7, kind: 'fall', glide: { ratio: 0.42, hold: 0.05, time: 0.5 } });
    if (this._live()) this._try(() => this._whoosh(this.ctx.currentTime + LOOKAHEAD, 0.6));
  }

  bump() {
    if (this._live()) this._try(() => this._thud(this.ctx.currentTime + LOOKAHEAD));
  }

  win(rootMidi, minor = false) {
    if (!Number.isFinite(rootMidi)) return;
    const notes = [0, minor ? 3 : 4, 7, 12].map((s) => rootMidi + s);
    const step = 0.12;
    notes.forEach((m, i) => this._play(m, { delay: i * step, dur: 0.7, vel: 0.7, kind: 'win' }));
    const at = notes.length * step + 0.08;
    notes.forEach((m, i) => this._play(m, { delay: at + i * 0.02, dur: 2.8, vel: 0.4, kind: 'win', timbre: 'warm' }));
  }

  // The audio clock, in seconds: what a metronome and a recording share, so
  // they never drift apart. Before sound is unlocked, the page's clock.
  now() {
    return this.ctx ? this.ctx.currentTime : performance.now() / 1000;
  }

  // One tick of the metronome at `at` seconds on the audio clock; the first
  // beat of a bar is higher.
  click(at, accent = false) {
    const delay = this.ctx ? at - this.ctx.currentTime - LOOKAHEAD : 0;
    this._play(accent ? 96 : 89, { delay, dur: 0.06, vel: accent ? 0.9 : 0.6, kind: 'click', timbre: 'click' });
  }

  drone(pc, minor = false) {
    const want = pc == null || !Number.isFinite(pc) ? null : { pc: mod12(Math.round(pc)), minor: !!minor };
    this._droneWant = want;
    if (!this._live()) return;
    this._try(() => this._syncDrone());
  }

  // ---- internals -----------------------------------------------------------

  _live() {
    return !!this.ctx && this.ctx.state !== 'closed';
  }

  _fail(err) {
    this.lastError = err;
    if (!this._warned && typeof console !== 'undefined') {
      this._warned = true;
      console.warn('[synth] audio error (further ones are kept in synth.lastError):', err);
    }
  }

  // Sound is decoration: a Web Audio failure must never break the game.
  _try(fn) {
    try {
      fn();
    } catch (err) {
      this._fail(err);
    }
  }

  _record(t, midi, kind) {
    this.log.push({ t, midi, kind });
    while (this.log.length > LOG_CAP) this.log.shift();
  }

  // The one path every pitched note takes: log first, then sound if we can.
  _play(midi, { delay = 0, dur = 1.2, vel = 0.8, kind = 'stone', timbre, glide } = {}) {
    if (!Number.isFinite(midi)) return;
    delay = Math.max(0, num(delay, 0));
    dur = clamp(num(dur, 1.2), 0.05, 12);
    vel = clamp(num(vel, 0.8), 0, 1);
    const ctx = this.ctx;
    const t = ctx ? ctx.currentTime + LOOKAHEAD + delay : 0;
    this._record(t, midi, kind);
    if (!this._live() || vel <= 0) return;
    const make = TIMBRES[timbre] ?? TIMBRES[KIND_TIMBRE[kind]] ?? TIMBRES.stone;
    this._try(() => this._voice(midi, t, dur, vel, make(midi), glide));
  }

  _build(ctx) {
    const master = ctx.createGain();
    master.gain.value = this._muted ? 0 : MASTER_LEVEL;
    const comp = ctx.createDynamicsCompressor();
    // Set up as a safety limiter: transparent for ordinary playing (peaks sit
    // near -16 dB), but measured in Chrome it holds even a pile-up of 40 notes
    // struck in the same instant under full scale.
    comp.threshold.value = -14;
    comp.knee.value = 8;
    comp.ratio.value = 12;
    comp.attack.value = 0.003;
    comp.release.value = 0.25;
    master.connect(comp);
    comp.connect(ctx.destination);

    const bus = ctx.createGain();
    bus.connect(master);

    const reverbIn = ctx.createGain();
    const convolver = ctx.createConvolver();
    convolver.buffer = makeImpulse(ctx, REVERB_SECONDS);
    const wet = ctx.createGain();
    wet.gain.value = REVERB_WET;
    reverbIn.connect(convolver);
    convolver.connect(wet);
    wet.connect(master);

    const noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate), ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    // Only now is the synth usable: a half-built graph is never exposed.
    this._master = master;
    this._bus = bus;
    this._reverbIn = reverbIn;
    this._noise = noise;
    this.ctx = ctx;

    if (this._droneWant) this._try(() => this._syncDrone());
  }

  // May another voice sound from t0 to tEnd? The limit is on voices that
  // overlap in time, so a long scale queued ahead never silences the player's
  // next step; only a genuine pile-up at one moment is thinned out.
  _admit(t0, tEnd) {
    if (this._active >= MAX_SCHEDULED) return false;
    const now = this.ctx.currentTime;
    this._spans = this._spans.filter((span) => span[1] > now);
    let together = 0;
    for (const [start, end] of this._spans) if (start <= t0 + 0.03 && end > t0) together++;
    if (together >= MAX_VOICES) return false;
    this._spans.push([t0, tEnd]);
    return true;
  }

  // Connect a finished voice to the dry bus and (optionally) the reverb.
  _route(out, send, nodes) {
    out.connect(this._bus);
    if (send > 0) {
      const s = this.ctx.createGain();
      s.gain.value = send;
      out.connect(s);
      s.connect(this._reverbIn);
      nodes.push(s);
    }
  }

  // Free a voice's nodes once its last source has finished.
  _release(lastSource, nodes) {
    this._active++;
    lastSource.onended = () => {
      this._active = Math.max(0, this._active - 1);
      for (const n of nodes) {
        try {
          n.disconnect();
        } catch {
          /* already gone */
        }
      }
    };
  }

  _voice(midi, t0, dur, vel, spec, glide) {
    const ctx = this.ctx;
    const f0 = midiToFreq(midi);
    const tEnd = t0 + dur + 0.03;

    const partials = spec.partials.filter((p) => p.gain > 0.001 && f0 * p.ratio < 11000);
    const total = partials.reduce((sum, p) => sum + p.gain, 0);
    const unit = (spec.level * vel) / total; // partial peaks sum to level * vel
    const audible = partials.filter((p) => unit * p.gain > SILENT * 5);
    if (!audible.length || !this._admit(t0, tEnd)) return;

    const out = ctx.createGain();
    const nodes = [out];
    let head = out;
    if (spec.cutoff) {
      const [from, to, time] = spec.cutoff;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.5;
      lp.frequency.setValueAtTime(from, t0);
      lp.frequency.exponentialRampToValueAtTime(to, t0 + time);
      lp.connect(out);
      nodes.push(lp);
      head = lp;
    }

    let last = null;
    for (const p of audible) {
      const f = Math.max(20, f0 * p.ratio + (p.offsetHz ?? 0));
      const osc = ctx.createOscillator();
      osc.type = p.type ?? 'sine';
      osc.frequency.setValueAtTime(f, t0);
      if (glide) {
        osc.frequency.setValueAtTime(f, t0 + glide.hold);
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, f * glide.ratio), t0 + glide.hold + glide.time);
      }
      const g = ctx.createGain();
      const tPeak = t0 + spec.attack;
      const tDecay = Math.min(tEnd - 0.005, Math.max(tPeak + 0.03, t0 + dur * (p.decay ?? 1)));
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(unit * p.gain, tPeak);
      g.gain.exponentialRampToValueAtTime(SILENT, tDecay);
      g.gain.linearRampToValueAtTime(0, tEnd);
      osc.connect(g);
      g.connect(head);
      osc.start(t0);
      osc.stop(tEnd + 0.01);
      nodes.push(osc, g);
      last = osc;
    }

    this._route(out, spec.send, nodes);
    this._release(last, nodes);
  }

  // Soft filtered-noise whoosh that sinks in pitch (used by fall).
  _whoosh(t0, dur) {
    if (!this._admit(t0, t0 + dur)) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this._noise;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(1600, t0);
    bp.frequency.exponentialRampToValueAtTime(220, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(0.09, t0 + 0.07);
    g.gain.exponentialRampToValueAtTime(SILENT, t0 + dur);
    g.gain.linearRampToValueAtTime(0, t0 + dur + 0.03);
    src.connect(bp);
    bp.connect(g);
    src.start(t0);
    src.stop(t0 + dur + 0.04);
    const nodes = [src, bp, g];
    this._route(g, 0.3, nodes);
    this._release(src, nodes);
  }

  // Short dull low thud (used by bump). Unpitched: two falling tones and a
  // tick of lowpassed noise, all under a 600 Hz lowpass.
  _thud(t0) {
    const ctx = this.ctx;
    const tEnd = t0 + 0.2;
    if (!this._admit(t0, tEnd)) return;
    const out = ctx.createBiquadFilter();
    out.type = 'lowpass';
    out.frequency.value = 600;
    out.Q.value = 0.5;
    const nodes = [out];
    let last = null;

    // The triangle an octave-ish up is what a laptop speaker actually plays.
    for (const [type, from, to, peak] of [['sine', 150, 60, 0.26], ['triangle', 220, 90, 0.1]]) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(from, t0);
      osc.frequency.exponentialRampToValueAtTime(to, t0 + 0.09);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + 0.003);
      g.gain.exponentialRampToValueAtTime(SILENT, t0 + 0.16);
      g.gain.linearRampToValueAtTime(0, tEnd);
      osc.connect(g);
      g.connect(out);
      osc.start(t0);
      osc.stop(tEnd + 0.01);
      nodes.push(osc, g);
      last = osc;
    }

    const src = ctx.createBufferSource();
    src.buffer = this._noise;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0, t0);
    ng.gain.linearRampToValueAtTime(0.12, t0 + 0.002);
    ng.gain.exponentialRampToValueAtTime(SILENT, t0 + 0.05);
    ng.gain.linearRampToValueAtTime(0, t0 + 0.06);
    src.connect(ng);
    ng.connect(out);
    src.start(t0);
    src.stop(t0 + 0.07);
    nodes.push(src, ng);

    this._route(out, 0.08, nodes);
    this._release(last, nodes);
  }

  // Make what is sounding match what was asked for.
  _syncDrone() {
    const want = this._droneWant;
    const key = want ? `${want.pc}${want.minor ? 'm' : 'M'}` : null;
    if (key === this._droneKey) return;
    const now = this.ctx.currentTime;
    if (this._drone) this._stopDrone(this._drone, now);
    this._drone = want ? this._startDrone(want, now) : null;
    this._droneKey = key;
  }

  _startDrone({ pc, minor }, now) {
    const ctx = this.ctx;
    const root = 36 + pc; // 36-47; the fifth lands on 43-54
    const nodes = [];
    const sources = [];

    const out = ctx.createGain();
    // Start from a true 0, not a scheduled one: _stopDrone reads gain.value,
    // which is still the default 1 until the first audio block is rendered.
    out.gain.value = 0;
    out.gain.setTargetAtTime(DRONE_LEVEL, now, DRONE_FADE);
    const trem = ctx.createGain(); // slow swell, kept apart from the fade gain
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 430;
    lp.Q.value = 0.4;
    lp.connect(trem);
    trem.connect(out);
    nodes.push(out, trem, lp);

    const source = (freq, type) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      osc.start(now);
      sources.push(osc);
      nodes.push(osc);
      return osc;
    };
    const through = (osc, amount, dest) => {
      const g = ctx.createGain();
      g.gain.value = amount;
      osc.connect(g);
      g.connect(dest);
      nodes.push(g);
      return osc;
    };

    // Two saws a few cents apart beat slowly against each other; the lowpass
    // leaves just the first few harmonics, which is what small speakers carry.
    through(source(midiToFreq(root), 'sawtooth'), 0.5, lp).detune.value = -5;
    through(source(midiToFreq(root), 'sawtooth'), 0.5, lp).detune.value = 5;
    through(source(midiToFreq(root + 7), 'sawtooth'), 0.3, lp).detune.value = 3;
    through(source(midiToFreq(root + 12), 'sine'), 0.2, lp);
    // A faint tenth is the only thing that tells major from minor.
    through(source(midiToFreq(root + 12 + (minor ? 3 : 4)), 'sine'), 0.07, lp);

    // Slow gentle movement: the filter breathes and the level swells a little.
    through(source(0.07, 'sine'), 110, lp.frequency);
    through(source(0.11, 'sine'), 0.12, trem.gain);

    this._route(out, 0.3, nodes);
    return { out, sources, nodes };
  }

  _stopDrone(drone, now) {
    const g = drone.out.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.setTargetAtTime(0, now, DRONE_FADE);
    const tEnd = now + DRONE_FADE * 6; // -52 dB by then: inaudible, no click
    for (const s of drone.sources) s.stop(tEnd);
    drone.sources[0].onended = () => {
      for (const n of drone.nodes) {
        try {
          n.disconnect();
        } catch {
          /* already gone */
        }
      }
    };
  }
}

// A stereo burst of noise that decays by 60 dB over `seconds` and gets darker
// as it goes: a small, soft room.
function makeImpulse(ctx, seconds) {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * seconds);
  const buffer = ctx.createBuffer(2, length, rate);
  const predelay = Math.floor(rate * 0.012);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let smooth = 0;
    for (let i = predelay; i < length; i++) {
      const x = (i - predelay) / (length - predelay);
      const k = 0.55 - 0.45 * x; // one-pole lowpass that closes over time
      smooth += k * (Math.random() * 2 - 1 - smooth);
      data[i] = smooth * Math.exp(-6.9 * x);
    }
  }
  return buffer;
}
