// Tunes: notes with lengths. Two uses so far:
//
// A take: what was played freely, as it was played. Each note has the time it
// started and how long it was held, in milliseconds, so the silences between
// them (the rests) are kept too. A take can be played back, and written out as
// a song.
//
// A song: notes of the scale with lengths in beats, written as text so the
// world file can hold one: `1 1 5 5 6 6 5:2 4 4 3 3 2 2 1:2`. Degrees, not
// note names, so a song plays in any key. `:2` is two beats (no length is one),
// `:1/2` half a beat, `r` a rest. Each note is the nearest of its degree to
// the one before; `'` after it goes an octave higher, `,` an octave lower.
//
// The lengths belong to the song, not to the stones: a tune that goes up and
// comes back stands on the same stone twice, held for different times. The
// map only shows the way; `walk` says whether the moves learned can walk it.
//
// Pure: times are passed in, so the tests can play.

import { World, WORLD_MOVES } from './world.js';

const mod = (n, m) => ((n % m) + m) % m;

// Hears note-ons and note-offs and keeps them as a take.
export class Recorder {
  constructor() {
    this.notes = [];
    this.down = new Map(); // midi -> the note still held
    this.t0 = null;
  }

  get empty() {
    return !this.notes.length;
  }

  // `t` in ms. The take's clock starts at its first note, unless `start` says
  // when it began (a count-in on the metronome).
  on(midi, t) {
    if (this.t0 == null) this.t0 = t;
    this.off(midi, t);
    const n = { midi, at: Math.round(t - this.t0), dur: 0 };
    this.notes.push(n);
    this.down.set(midi, n);
  }

  off(midi, t) {
    const n = this.down.get(midi);
    if (!n) return;
    n.dur = Math.max(0, Math.round(t - this.t0 - n.at));
    this.down.delete(midi);
  }

  start(t) {
    if (this.t0 == null) this.t0 = t;
  }

  // Let go of anything still held, and give the take.
  stop(t) {
    for (const m of [...this.down.keys()]) this.off(m, t);
    return { notes: this.notes.map((n) => ({ ...n })) };
  }
}

// Where a take walked: played again on a copy of the world as it was when
// recording began (`take.snap`, `take.hand`, `take.moves`), so a replay can
// walk a ghost along the same stones. Gives { from, steps: [{ at, from, to,
// leap }] } with `at` in ms into the take, or null if the take was not
// recorded on this map. The real world is not touched.
export function retrace(map, take) {
  const snap = take.snap;
  if (!snap || !map.nodes.has(snap.at)) return null;
  const w = new World(map, { saved: snap, moves: new Set(take.moves ?? WORLD_MOVES) });
  w.hand = take.hand ?? null;
  const events = take.notes
    .flatMap((n) => [{ t: n.at, on: true, midi: n.midi }, { t: n.at + n.dur, on: false, midi: n.midi }])
    .sort((a, b) => a.t - b.t || a.on - b.on);
  const down = new Set();
  const steps = [];
  for (const e of events) {
    if (e.on) {
      down.add(e.midi);
      for (const s of w.noteOn(e.midi)) if (s.type === 'step') steps.push({ at: e.t, from: s.from, to: s.to, leap: !!s.leap });
    } else down.delete(e.midi);
    w.held([...down], e.t);
  }
  return { from: snap.at, steps };
}

// How long a take lasts, in ms: to the end of its last note.
export const takeLength = (take) => take.notes.reduce((end, n) => Math.max(end, n.at + n.dur), 0);

// Beats at a tempo, on a clock in seconds. Says which beats fall before a
// moment, each once, so a timer can hand them to the synth a little ahead.
export class Metronome {
  constructor({ bpm = 90, beats = 4 } = {}) {
    this.bpm = bpm;
    this.beats = beats; // to a bar: the first is accented
    this.t0 = 0;
    this.n = 0;
  }

  get beat() {
    return 60 / this.bpm;
  }

  start(t) {
    this.t0 = t;
    this.n = 0;
  }

  // The beats not handed out yet that fall before `until`.
  due(until) {
    const out = [];
    while (this.t0 + this.n * this.beat < until) {
      out.push({ at: this.t0 + this.n * this.beat, n: this.n, accent: this.n % this.beats === 0 });
      this.n++;
    }
    return out;
  }

  // The first bar line at or after `t`.
  nextBar(t) {
    const bar = this.beat * this.beats;
    return this.t0 + Math.max(0, Math.ceil((t - this.t0 - 1e-6) / bar)) * bar;
  }
}

// ---- songs ------------------------------------------------------------------

// A note's place in the scale, counted in scale steps from the keynote of the
// octave of middle C (0 is the keynote, 7 the keynote an octave up).
export function parseSong(text) {
  const out = [];
  let prev = null;
  for (const word of String(text ?? '').trim().split(/\s+/).filter(Boolean)) {
    const m = /^(r|[1-7])([',]*)(?::(\d+)(?:\/(\d+))?)?$/.exec(word);
    if (!m) return null;
    const beats = (m[3] ? Number(m[3]) : 1) / (m[4] ? Number(m[4]) : 1);
    if (!(beats > 0)) return null;
    if (m[1] === 'r') {
      out.push({ rest: true, beats });
      continue;
    }
    const deg = Number(m[1]) - 1;
    // The nearest of this degree to the note before, ties going up.
    let step = deg;
    if (prev != null) {
      step = prev - mod(prev, 7) + deg;
      if (step - prev > 3) step -= 7;
      else if (prev - step > 3) step += 7;
    }
    for (const c of m[2]) step += c === "'" ? 7 : -7;
    out.push({ step, beats });
    prev = step;
  }
  return out.length ? out : null;
}

// Write a song back as text: the inverse of parseSong.
export function songText(song) {
  let prev = null;
  return song
    .map((n) => {
      const len = n.beats === 1 ? '' : Number.isInteger(n.beats) ? `:${n.beats}` : `:${Math.round(n.beats * 2)}/2`;
      if (n.rest) return `r${len}`;
      let near = n.step;
      if (prev != null) {
        near = prev - mod(prev, 7) + mod(n.step, 7);
        if (near - prev > 3) near -= 7;
        else if (prev - near > 3) near += 7;
      }
      const marks = n.step > near ? "'".repeat((n.step - near) / 7) : ','.repeat((near - n.step) / 7);
      prev = n.step;
      return `${mod(n.step, 7) + 1}${marks}${len}`;
    })
    .join(' ');
}

const MOVE_OF = { 1: 'step', 2: '3rd', 4: '5th' }; // scale steps -> move
const UP = { e: true, n: true, w: false, s: false };

// Can this song be walked on the map from `startId` with these moves? Gives
// the stones it stands on, one per note (a rest stays put), or where it
// breaks: { path, at } with `at` the index of the first note it cannot reach,
// and why (`need`: the move it would take, or 'way' if the map has none there).
export function walk(song, map, startId, moves) {
  const can = new Set(moves);
  let here = map.nodes.get(startId);
  let prev = null;
  const path = [];
  for (let i = 0; i < song.length; i++) {
    const n = song[i];
    if (n.rest || prev == null || n.step === prev) {
      path.push(here.id);
      if (!n.rest) prev = n.step;
      continue;
    }
    const d = n.step - prev;
    const move = MOVE_OF[Math.abs(d)];
    if (!move) return { path, at: i, need: Math.abs(d) === 7 ? 'octave' : `${Math.abs(d) + 1}th` };
    if (!can.has(move)) return { path, at: i, need: move };
    const way = here.next.find((x) => x.move === move && UP[x.dir] === d > 0);
    if (!way) return { path, at: i, need: 'way' };
    here = map.nodes.get(way.id);
    path.push(here.id);
    prev = n.step;
  }
  return { path, at: null };
}

// The tempo of a take played without the metronome: its commonest gap
// between notes (the median) taken as one beat, kept between 40 and 200.
export function guessBpm(take) {
  const gaps = take.notes.slice(1).map((n, i) => n.at - take.notes[i].at).filter((g) => g > 60).sort((a, b) => a - b);
  if (!gaps.length) return 90;
  const beat = gaps[Math.floor(gaps.length / 2)];
  return Math.round(Math.max(40, Math.min(200, 60000 / beat)));
}

// The song a take makes: its notes of the scale, timed to the beat and rounded
// to half beats. Notes off the scale, or played together, are left out.
// `bpm` the tempo it was played at; `beat0` (ms) when the first beat fell.
export function songOf(take, scale, { bpm = 90, beat0 = null } = {}) {
  const beat = 60000 / bpm;
  const keynote = 60 + scale[0].pc;
  const deg = new Map(scale.map((s, i) => [s.pc, i]));
  const zero = beat0 ?? take.notes[0]?.at ?? 0;
  // Off the scale, before the first beat (a count-in) or struck with the note
  // before (a chord): left out.
  const notes = take.notes.filter((n, i, all) => deg.has(mod(n.midi, 12)) && n.at - zero > -beat / 4 && !(i > 0 && n.at - all[i - 1].at < beat / 8));
  if (!notes.length) return [];
  const half = (ms) => Math.round((ms / beat) * 2) / 2;
  const out = [];
  let t = null; // in beats, where the song has got to: it starts on its first note
  notes.forEach((n, i) => {
    const start = t == null ? half(n.at - zero) : Math.max(t, half(n.at - zero));
    if (t != null && start > t) out.push({ rest: true, beats: start - t });
    // A note lasts to the next one. Only a silence of most of a beat after it
    // is a rest: a hand lifting between notes is not.
    const after = notes[i + 1];
    const silence = after ? (after.at - n.at - n.dur) / beat : 0;
    // Notes are let go a little early: how long one was held is rounded up.
    const held = Math.max(0.5, Math.ceil((n.dur / beat) * 2 - 0.25) / 2);
    const next = after ? Math.max(start + 0.5, half(after.at - zero)) : start + held;
    const beats = silence >= 0.75 ? Math.min(held, next - start - 0.5) || 0.5 : next - start;
    out.push({ step: deg.get(mod(n.midi, 12)) + 7 * Math.floor((n.midi - keynote) / 12), beats });
    t = start + beats;
  });
  return out;
}
