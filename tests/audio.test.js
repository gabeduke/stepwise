import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Synth } from '../js/audio.js';

const pairs = (log) => log.map((e) => [e.midi, e.kind]);

// ---------------------------------------------------------------------------
// Headless: node has no AudioContext, so the synth only logs.
// ---------------------------------------------------------------------------

test('constructing needs no AudioContext', () => {
  assert.equal(globalThis.AudioContext, undefined);
  const s = new Synth();
  assert.equal(s.state, 'none');
  assert.equal(s.muted, false);
  assert.deepEqual(s.log, []);
});

test('unlock resolves and changes nothing when there is no AudioContext', async () => {
  const s = new Synth();
  const p = s.unlock();
  assert.ok(p instanceof Promise);
  await p;
  await s.unlock();
  assert.equal(s.state, 'none');
  assert.equal(s.lastError, null);
});

test('note logs midi and kind, with t = 0 when there is no context', () => {
  const s = new Synth();
  s.note(60);
  s.note(64, { delay: 0.5, dur: 2, vel: 0.3, kind: 'echo' });
  s.note(67, {});
  assert.deepEqual(s.log, [
    { t: 0, midi: 60, kind: 'stone' },
    { t: 0, midi: 64, kind: 'echo' },
    { t: 0, midi: 67, kind: 'stone' },
  ]);
});

test('interval logs from then to as leaps', () => {
  const s = new Synth();
  s.interval(60, 67);
  assert.deepEqual(pairs(s.log), [[60, 'leap'], [67, 'leap']]);
});

test('echo logs from, to, then both together', () => {
  const s = new Synth();
  s.echo(62, 69);
  assert.deepEqual(pairs(s.log), [[62, 'echo'], [69, 'echo'], [62, 'echo'], [69, 'echo']]);
});

test('chord and scale log their notes in the order given', () => {
  const s = new Synth();
  s.chord([60, 64, 67]);
  s.chord([72, 65], { strum: 0 });
  s.scale([60, 62, 64, 65]);
  s.scale([67, 65], { gap: 0.1 });
  assert.deepEqual(pairs(s.log), [
    [60, 'chord'], [64, 'chord'], [67, 'chord'],
    [72, 'chord'], [65, 'chord'],
    [60, 'scale'], [62, 'scale'], [64, 'scale'], [65, 'scale'],
    [67, 'scale'], [65, 'scale'],
  ]);
});

test('empty chord and scale are harmless', () => {
  const s = new Synth();
  s.chord([]);
  s.scale([]);
  s.chord();
  s.scale();
  assert.deepEqual(s.log, []);
});

test('fall logs the one note that fell', () => {
  const s = new Synth();
  s.fall(71);
  assert.deepEqual(pairs(s.log), [[71, 'fall']]);
});

test('win logs the arpeggio and then the full chord', () => {
  const major = new Synth();
  major.win(60);
  assert.deepEqual(major.log.map((e) => e.midi), [60, 64, 67, 72, 60, 64, 67, 72]);
  assert.ok(major.log.every((e) => e.kind === 'win'));

  const minor = new Synth();
  minor.win(57, true);
  assert.deepEqual(minor.log.map((e) => e.midi), [57, 60, 64, 69, 57, 60, 64, 69]);
});

test('bump and drone are not logged and never throw before unlock', () => {
  const s = new Synth();
  s.bump();
  s.drone(0);
  s.drone(9, true);
  s.drone(null);
  assert.deepEqual(s.log, []);
});

test('mute works before unlock and muted notes are still logged', () => {
  const s = new Synth();
  s.setMuted(true);
  assert.equal(s.muted, true);
  s.note(60);
  s.interval(60, 62);
  assert.equal(s.log.length, 3);
  s.setMuted(false);
  assert.equal(s.muted, false);
});

test('the log is capped at 400 entries and drops the oldest', () => {
  const s = new Synth();
  const log = s.log;
  for (let i = 0; i < 450; i++) s.note(i);
  assert.equal(s.log, log, 'the same array is kept, so references stay live');
  assert.equal(s.log.length, 400);
  assert.equal(s.log[0].midi, 50);
  assert.equal(s.log[399].midi, 449);
  s.chord([1, 2, 3]);
  assert.equal(s.log.length, 400);
  assert.equal(s.log[0].midi, 53);
});

test('nonsense arguments are ignored rather than thrown', () => {
  const s = new Synth();
  s.note(undefined);
  s.note(NaN);
  s.fall(undefined);
  s.win(undefined);
  s.note(60, { delay: -1, dur: NaN, vel: 99 });
  assert.deepEqual(pairs(s.log), [[60, 'stone']]);
});

// ---------------------------------------------------------------------------
// A strict stand-in for the Web Audio API. It has only the real member names
// (objects are sealed, so a misspelt property throws) and its AudioParams
// reject the values a browser would reject or silently mishandle.
// ---------------------------------------------------------------------------

class FakeParam {
  #value;
  constructor(value) {
    this.#value = value;
    this.last = value; // value at the end of the automation timeline
    this.lastTime = 0;
    this.events = [];
    Object.seal(this);
  }
  get value() {
    return this.#value;
  }
  set value(v) {
    assert.ok(Number.isFinite(v), `param.value = ${v}`);
    this.#value = v;
    this.last = v;
  }
  #event(name, v, t) {
    assert.ok(Number.isFinite(v), `${name}: value ${v}`);
    assert.ok(Number.isFinite(t) && t >= 0, `${name}: time ${t}`);
    assert.ok(t >= this.lastTime, `${name}: time ${t} is before the previous event at ${this.lastTime}`);
    this.events.push([name, v, t]);
    this.last = v;
    this.lastTime = t;
    return this;
  }
  setValueAtTime(v, t) {
    return this.#event('set', v, t);
  }
  linearRampToValueAtTime(v, t) {
    return this.#event('linear', v, t);
  }
  exponentialRampToValueAtTime(v, t) {
    assert.ok(v > 0, `exponential ramp to ${v}`);
    assert.ok(this.last > 0, `exponential ramp from ${this.last}`);
    return this.#event('exponential', v, t);
  }
  setTargetAtTime(v, t, timeConstant) {
    assert.ok(Number.isFinite(timeConstant) && timeConstant >= 0, `time constant ${timeConstant}`);
    return this.#event('target', v, t);
  }
  cancelScheduledValues(t) {
    assert.ok(Number.isFinite(t) && t >= 0, `cancel: time ${t}`);
    this.events.length = 0;
    this.lastTime = 0;
    return this;
  }
}

class FakeNode {
  constructor() {
    this.outputs = [];
    this.disconnected = false;
  }
  connect(dest) {
    assert.ok(dest instanceof FakeNode || dest instanceof FakeParam, 'connect() needs a node or a param');
    this.outputs.push(dest);
    return dest;
  }
  disconnect() {
    this.outputs.length = 0;
    this.disconnected = true;
  }
}

class FakeGain extends FakeNode {
  constructor() {
    super();
    this.gain = new FakeParam(1);
    Object.seal(this);
  }
}

const enumerated = (allowed, initial) => {
  let current = initial;
  return {
    enumerable: true,
    get: () => current,
    set: (v) => {
      assert.ok(allowed.includes(v), `bad type "${v}"`);
      current = v;
    },
  };
};

class FakeSource extends FakeNode {
  constructor(ctx) {
    super();
    this.ctx = ctx;
    this.startedAt = null;
    this.stoppedAt = null;
    this.onended = null;
  }
  start(t = 0) {
    assert.equal(this.startedAt, null, 'start() called twice');
    assert.ok(Number.isFinite(t) && t >= 0, `start: time ${t}`);
    this.startedAt = t;
  }
  stop(t = 0) {
    assert.notEqual(this.startedAt, null, 'stop() before start()');
    assert.ok(Number.isFinite(t) && t >= this.startedAt, `stop: time ${t}`);
    this.stoppedAt = t;
  }
}

class FakeOscillator extends FakeSource {
  constructor(ctx) {
    super(ctx);
    this.frequency = new FakeParam(440);
    this.detune = new FakeParam(0);
    Object.defineProperty(this, 'type', enumerated(['sine', 'square', 'sawtooth', 'triangle'], 'sine'));
    Object.seal(this);
  }
}

class FakeBufferSource extends FakeSource {
  constructor(ctx) {
    super(ctx);
    this.buffer = null;
    this.loop = false;
    this.playbackRate = new FakeParam(1);
    this.detune = new FakeParam(0);
    Object.seal(this);
  }
}

class FakeBiquad extends FakeNode {
  constructor() {
    super();
    this.frequency = new FakeParam(350);
    this.Q = new FakeParam(1);
    this.gain = new FakeParam(0);
    this.detune = new FakeParam(0);
    const types = ['lowpass', 'highpass', 'bandpass', 'lowshelf', 'highshelf', 'peaking', 'notch', 'allpass'];
    Object.defineProperty(this, 'type', enumerated(types, 'lowpass'));
    Object.seal(this);
  }
}

class FakeConvolver extends FakeNode {
  constructor() {
    super();
    this.buffer = null;
    this.normalize = true;
    Object.seal(this);
  }
}

class FakeCompressor extends FakeNode {
  constructor() {
    super();
    this.threshold = new FakeParam(-24);
    this.knee = new FakeParam(30);
    this.ratio = new FakeParam(12);
    this.attack = new FakeParam(0.003);
    this.release = new FakeParam(0.25);
    Object.seal(this);
  }
}

class FakeBuffer {
  constructor(channels, length, sampleRate) {
    assert.ok(Number.isInteger(channels) && channels >= 1);
    assert.ok(Number.isInteger(length) && length >= 1, `buffer length ${length}`);
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.duration = length / sampleRate;
    this.channels = Array.from({ length: channels }, () => new Float32Array(length));
    Object.seal(this);
  }
  getChannelData(ch) {
    assert.ok(ch >= 0 && ch < this.numberOfChannels);
    return this.channels[ch];
  }
}

class FakeAudioContext {
  static made = [];
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 44100;
    this.state = 'suspended';
    this.destination = new FakeNode();
    this.resumes = 0;
    this.nodes = [];
    FakeAudioContext.made.push(this);
    Object.seal(this);
  }
  #add(node) {
    this.nodes.push(node);
    return node;
  }
  resume() {
    this.resumes++;
    this.state = 'running';
    return Promise.resolve();
  }
  createGain() {
    return this.#add(new FakeGain());
  }
  createOscillator() {
    return this.#add(new FakeOscillator(this));
  }
  createBufferSource() {
    return this.#add(new FakeBufferSource(this));
  }
  createBiquadFilter() {
    return this.#add(new FakeBiquad());
  }
  createConvolver() {
    return this.#add(new FakeConvolver());
  }
  createDynamicsCompressor() {
    return this.#add(new FakeCompressor());
  }
  createBuffer(channels, length, sampleRate) {
    return new FakeBuffer(channels, length, sampleRate);
  }
  // Test helpers -----------------------------------------------------------
  get sources() {
    return this.nodes.filter((n) => n instanceof FakeSource);
  }
  // Pretend time has passed: every source with a stop time ends.
  finish() {
    for (const s of this.sources) {
      if (s.stoppedAt !== null && s.onended) {
        const fn = s.onended;
        s.onended = null;
        fn();
      }
    }
  }
}

async function withFakeAudio(fn) {
  const warn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args);
  FakeAudioContext.made.length = 0;
  globalThis.AudioContext = FakeAudioContext;
  try {
    await fn();
  } finally {
    delete globalThis.AudioContext;
    console.warn = warn;
  }
  assert.deepEqual(warnings, [], 'the synth warned about an audio error');
}

const ok = (s) => assert.equal(s.lastError, null, s.lastError?.stack);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

// The value of an enveloped gain at time t, following its scheduled events.
function envelopeAt(events, t) {
  if (!events.length || t < events[0][2]) return 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const [, v0, t0] = events[i];
    if (t < t0) continue;
    const next = events[i + 1];
    if (!next || next[0] === 'set' || next[0] === 'target') return v0;
    const x = (t - t0) / (next[2] - t0);
    return next[0] === 'linear' ? v0 + (next[1] - v0) * x : v0 * (next[1] / v0) ** x;
  }
  return 0;
}

// The loudest the voices created by `fn` could get if every partial lined up
// in phase: the envelopes of every gain fed directly by a source, summed and
// followed through time.
function worstCasePeak(ctx, fn) {
  const before = ctx.nodes.length;
  fn();
  const envelopes = [];
  for (const node of ctx.nodes.slice(before)) {
    if (!(node instanceof FakeSource)) continue;
    for (const out of node.outputs) if (out instanceof FakeGain) envelopes.push(out.gain.events);
  }
  const times = envelopes.flatMap((ev) => ev.map((e) => e[2]));
  if (!times.length) return 0;
  const start = Math.min(...times);
  const end = Math.max(...times);
  let peak = 0;
  for (let t = start; t <= end; t += 0.002) {
    let sum = 0;
    for (const ev of envelopes) sum += envelopeAt(ev, t);
    peak = Math.max(peak, sum);
  }
  return peak;
}

test('unlock builds one context, resumes it, and is idempotent', async () => {
  await withFakeAudio(async () => {
    const s = new Synth();
    assert.equal(FakeAudioContext.made.length, 0, 'no context before a gesture');
    assert.equal(s.state, 'none');
    await s.unlock();
    await s.unlock();
    assert.equal(FakeAudioContext.made.length, 1);
    const ctx = FakeAudioContext.made[0];
    assert.equal(s.state, 'running');
    assert.equal(ctx.resumes, 1);
    ok(s);

    // master gain -> compressor -> destination, with a reverb beside it.
    const comp = ctx.nodes.find((n) => n instanceof FakeCompressor);
    assert.deepEqual(comp.outputs, [ctx.destination]);
    const master = ctx.nodes.find((n) => n.outputs.includes(comp));
    assert.ok(master instanceof FakeGain);
    assert.ok(master.gain.value > 0 && master.gain.value <= 1);
    const conv = ctx.nodes.find((n) => n instanceof FakeConvolver);
    near(conv.buffer.duration, 1.8);
    assert.ok(conv.buffer.channels[0].some((x) => x !== 0));
    assert.ok(conv.buffer.channels.every((c) => c.every((x) => Math.abs(x) <= 1)));
    assert.equal(ctx.destination.outputs.length, 0);
    assert.ok(ctx.nodes.filter((n) => n !== comp).every((n) => !n.outputs.includes(ctx.destination)),
      'only the compressor reaches the destination');
  });
});

test('a note sounds in the same gesture as unlock, before the context is running', async () => {
  await withFakeAudio(async () => {
    const s = new Synth();
    const p = s.unlock();
    FakeAudioContext.made[0].state = 'suspended';
    s.note(60);
    assert.ok(FakeAudioContext.made[0].sources.length > 0);
    await p;
    ok(s);
  });
});

test('every sound schedules cleanly against a strict Web Audio stand-in', async () => {
  await withFakeAudio(async () => {
    const s = new Synth();
    await s.unlock();
    const ctx = FakeAudioContext.made[0];
    ctx.currentTime = 10;

    for (const muted of [false, true]) {
      s.setMuted(muted);
      for (const midi of [45, 50, 60, 72, 90, 105]) {
        for (const kind of ['stone', 'leap', 'echo', 'chord', 'scale', 'fall', 'win', 'mystery']) {
          s.note(midi, { kind });
        }
        s.note(midi, { delay: 0.3, dur: 0.01, vel: 0.01 });
        s.note(midi, { dur: 30, vel: 5 });
        s.note(midi, { vel: 0 });
        s.fall(midi);
        ctx.finish();
      }
      s.interval(45, 105);
      s.echo(105, 45);
      s.chord([48, 52, 55, 60, 64, 67]);
      s.chord([60], { strum: 0 });
      s.scale([60, 62, 64, 65, 67, 69, 71, 72]);
      s.win(45);
      s.win(93, true);
      s.bump();
      for (let pc = 0; pc < 12; pc++) s.drone(pc, pc % 2 === 1);
      s.drone(3.2, true);
      s.drone(-1);
      s.drone(null);
      s.drone(null);
      ok(s);
      ctx.currentTime += 5;
    }

    // Nothing is left running: every source that started has a stop time.
    for (const src of ctx.sources) {
      assert.notEqual(src.startedAt, null, 'a source was created but never started');
      assert.notEqual(src.stoppedAt, null, 'a source was started but never stopped');
    }
    // ...and once they end, every voice is disconnected and forgotten.
    ctx.finish();
    assert.equal(s._active, 0);
    for (const src of ctx.sources) assert.ok(src.disconnected, 'a finished source is still connected');
    ok(s);
  });
});

test('with a context, log times are when each note will sound', async () => {
  await withFakeAudio(async () => {
    const s = new Synth();
    await s.unlock();
    const ctx = FakeAudioContext.made[0];
    ctx.currentTime = 4;

    s.note(60);
    const t0 = s.log[0].t;
    assert.ok(t0 >= 4 && t0 < 4.05);
    assert.equal(ctx.sources[0].startedAt, t0);

    s.note(62, { delay: 0.5 });
    near(s.log[1].t - t0, 0.5);

    s.interval(60, 67);
    near(s.log[3].t - s.log[2].t, 0.13);

    s.echo(60, 67);
    const e = s.log.slice(4, 8).map((x) => x.t - s.log[4].t);
    near(e[1], 0.6);
    near(e[2], 1.3);
    near(e[3], 1.3);

    s.chord([60, 64, 67], { strum: 0.05 });
    const c = s.log.slice(8, 11).map((x) => x.t - s.log[8].t);
    near(c[1], 0.05);
    near(c[2], 0.1);

    s.scale([60, 62, 64], { gap: 0.2 });
    const sc = s.log.slice(11, 14).map((x) => x.t - s.log[11].t);
    near(sc[1], 0.2);
    near(sc[2], 0.4);

    s.win(60);
    const w = s.log.slice(14, 22).map((x) => x.t);
    for (let i = 1; i < 4; i++) assert.ok(w[i] > w[i - 1], 'the arpeggio rises in time');
    assert.ok(w[4] > w[3], 'the chord comes after the arpeggio');
    assert.ok(w[7] - w[4] < 0.1, 'the last chord is struck together');
    ok(s);
  });
});

test('mute ramps the master gain and is remembered across unlock', async () => {
  await withFakeAudio(async () => {
    const early = new Synth();
    early.setMuted(true);
    await early.unlock();
    const ctxA = FakeAudioContext.made[0];
    const masterOf = (ctx) => ctx.nodes.find((n) => n.outputs.some((o) => o instanceof FakeCompressor));
    assert.equal(masterOf(ctxA).gain.value, 0, 'a synth muted before unlock starts silent');
    early.setMuted(false);
    const up = masterOf(ctxA).gain.events.at(-1);
    assert.equal(up[0], 'target');
    assert.ok(up[1] > 0);

    FakeAudioContext.made.length = 0;
    const s = new Synth();
    await s.unlock();
    const master = masterOf(FakeAudioContext.made[0]);
    s.setMuted(true);
    assert.equal(s.muted, true);
    assert.deepEqual(master.gain.events.at(-1).slice(0, 2), ['target', 0], 'ramped, not stepped');
    s.note(60);
    assert.equal(s.log.length, 1);
    ok(early);
    ok(s);
  });
});

test('the drone is remembered across unlock, crossfades, and stays low and quiet', async () => {
  await withFakeAudio(async () => {
    const s = new Synth();
    s.drone(0);
    s.drone(7, true); // G minor, asked for before the first gesture
    await s.unlock();
    const ctx = FakeAudioContext.made[0];
    const first = ctx.sources.slice();
    assert.ok(first.length > 0, 'the drone starts as soon as there is a context');

    const pitched = first.filter((o) => o.frequency.value > 20).map((o) => o.frequency.value);
    const midi = (f) => Math.round(69 + 12 * Math.log2(f / 440));
    const notes = pitched.map(midi);
    assert.ok(notes.includes(43), 'root G2');
    assert.ok(notes.includes(50), 'fifth D3');
    assert.ok(notes.includes(58), 'a minor third above, B flat');
    assert.ok(notes.every((m) => m >= 36 && m <= 63), `drone notes ${notes}`);
    assert.ok(first.some((o) => o.frequency.value < 1), 'something moves slowly');

    const before = ctx.sources.length;
    s.drone(7, true);
    assert.equal(ctx.sources.length, before, 'asking for the same drone changes nothing');

    ctx.currentTime = 20;
    s.drone(2);
    assert.ok(ctx.sources.length > before, 'a new drone starts');
    for (const o of first) assert.ok(o.stoppedAt >= 21.5, 'the old one lasts through the crossfade');
    const fresh = ctx.sources.slice(before);
    assert.ok(fresh.every((o) => o.stoppedAt === null));

    // The fade gain of the new drone: starts at 0, heads for a small level.
    const fades = () => ctx.nodes.filter((n) => n instanceof FakeGain && n.gain.events.some((e) => e[0] === 'target'));
    const fade = fades().at(-1);
    assert.equal(fade.gain.value, 0);
    assert.deepEqual(fade.gain.events.map((e) => e[0]), ['target']);
    assert.ok(fade.gain.events[0][1] > 0 && fade.gain.events[0][1] <= 0.1, 'very quiet');

    // Changing it again before any audio has been rendered must not make a
    // burst: a fade never starts from, or heads to, more than the quiet level.
    s.drone(5);
    s.drone(null);
    assert.ok(fresh.every((o) => o.stoppedAt >= 21.5));
    assert.ok(fades().length >= 3);
    for (const f of fades()) {
      for (const [name, v] of f.gain.events) assert.ok(v >= 0 && v <= 0.1, `drone gain ${name} ${v}`);
    }
    ctx.finish();
    assert.ok(ctx.sources.every((o) => o.disconnected));
    assert.deepEqual(s.log, [], 'the drone is never logged');
    ok(s);
  });
});

test('levels stay safe: stacked notes cannot reach full scale', async () => {
  await withFakeAudio(async () => {
    const s = new Synth();
    await s.unlock();
    const ctx = FakeAudioContext.made[0];

    for (const midi of [45, 60, 81, 105]) {
      const one = worstCasePeak(ctx, () => s.note(midi, { vel: 1 }));
      assert.ok(one > 0.05 && one <= 0.25, `one note at ${midi} peaks at ${one}`);
    }
    assert.ok(
      worstCasePeak(ctx, () => s.note(105)) < worstCasePeak(ctx, () => s.note(60)),
      'high notes are turned down',
    );
    const settle = () => {
      ctx.finish();
      ctx.currentTime += 20;
    };
    settle();
    assert.ok(worstCasePeak(ctx, () => s.chord([48, 52, 55, 60, 64, 67, 72, 76])) < 0.6);
    settle();
    assert.ok(worstCasePeak(ctx, () => s.echo(60, 67)) < 0.5);
    settle();
    assert.ok(worstCasePeak(ctx, () => s.win(60)) < 0.5);
    settle();
    assert.ok(worstCasePeak(ctx, () => s.interval(60, 67)) < 0.4);
    settle();
    assert.ok(worstCasePeak(ctx, () => s.bump()) < 0.5);
    settle();
    // Holding a key down (30 notes a second) stays under full scale...
    const held = worstCasePeak(ctx, () => {
      for (let i = 0; i < 30; i++) s.note(60 + (i % 5), { delay: i / 30 });
    });
    assert.ok(held < 1, `a held key peaks at ${held}`);
    settle();
    // ...and even 500 notes in the same instant cannot pile up without limit.
    const flood = worstCasePeak(ctx, () => {
      for (let i = 0; i < 500; i++) s.note(60, { vel: 1 });
    });
    assert.ok(flood < 10, `500 notes at once peak at ${flood}`);
    assert.equal(s.log.length, 400);
    ok(s);
  });
});

test('notes queued ahead never silence the next step', async () => {
  await withFakeAudio(async () => {
    const s = new Synth();
    await s.unlock();
    const ctx = FakeAudioContext.made[0];
    const twoOctaves = Array.from({ length: 15 }, (_, i) => 60 + i);
    // Asking to hear a long scale several times over, then stepping.
    for (let i = 0; i < 4; i++) s.scale(twoOctaves);
    s.win(60);
    s.chord([48, 52, 55, 60, 64, 67]);
    const before = ctx.sources.length;
    s.interval(60, 67);
    const leap = ctx.sources.slice(before);
    assert.ok(leap.some((o) => o.startedAt === s.log.at(-2).t), 'the first note of the leap sounds');
    assert.ok(leap.some((o) => o.startedAt === s.log.at(-1).t), 'the second note of the leap sounds');
    s.bump();
    s.fall(64);
    assert.ok(ctx.sources.slice(before).some((o) => o instanceof FakeBufferSource), 'bump and whoosh sound too');
    // Old voices are forgotten once their time has passed.
    ctx.finish();
    ctx.currentTime += 30;
    s.note(60);
    assert.equal(s._spans.length, 1);
    ok(s);
  });
});

test('a context that cannot be built leaves the synth silent but working', async () => {
  const warn = console.warn;
  console.warn = () => {};
  globalThis.AudioContext = class {
    constructor() {
      throw new Error('no audio device');
    }
  };
  try {
    const s = new Synth();
    assert.equal(await s.unlock(), false);
    assert.equal(s.state, 'none');
    s.note(60);
    s.bump();
    s.drone(0);
    assert.deepEqual(pairs(s.log), [[60, 'stone']]);
    assert.match(String(s.lastError), /no audio device/);
  } finally {
    delete globalThis.AudioContext;
    console.warn = warn;
  }
});
