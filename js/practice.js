// The practice room: short runs played over and over until the hands know
// them. Pure: notes and times in, events out.
//
// An exercise is data: an interval counted in scale steps (2 is a 3rd, 4 a
// 5th), a shape, and the scale degrees its reps start on. Reps take turns
// over those starts (C, then D, then C…).
//
//   broken   pairs a interval apart, walking up the scale and back down:
//            C-E, D-F, E-G … A-C, then C-A, B-G … E-C
//   stacked  one chain of the interval up from the start and back down:
//            C-E-G-B-G-E-C, then D-F-A-C-A-F-D
//
// Every rep stays inside one octave above its start, so the computer's key
// row can play it. The first note may be in any octave; every note after it
// is judged on the real key, because a 3rd up and a 6th down are different
// moves for the hand.
//
// Only clean reps count. A wrong note breaks the rep and it starts again from
// its first note. A clean rep scores a point, and one more if it was steady:
// no gap between notes much longer or shorter than the rest. Idle time earns
// nothing. Enough clean reps of one exercise open the next.
//
// Events: hit, miss, broken, rep, open.

import { mod12, scaleOffsets } from './theory.js';

const MAJOR = scaleOffsets('major').slice(0, 7);
const mod7 = (n) => ((n % 7) + 7) % 7;
const semisOf = (deg) => 12 * Math.floor(deg / 7) + MAJOR[mod7(deg)];

export const EXERCISES = [
  {
    id: 'thirds-broken', title: 'Broken 3rds', interval: 2, shape: 'broken', starts: [0], needs: null,
    about: 'Pairs a 3rd apart, up the scale and back down: C-E, D-F, E-G … then C-A, B-G … E-C.',
  },
  {
    id: 'thirds-stacked', title: 'Stacked 3rds from C and D', interval: 2, shape: 'stacked', starts: [0, 1], needs: { id: 'thirds-broken', reps: 20 },
    about: 'A chain of 3rds up and back: C-E-G-B and down, then D-F-A-C and down. The reps take turns.',
  },
  {
    id: 'fifths-broken', title: 'Broken 5ths', interval: 4, shape: 'broken', starts: [0], needs: { id: 'thirds-stacked', reps: 20 },
    about: 'Pairs a 5th apart, up and back: C-G, D-A, E-B, F-C, then C-F, B-E, A-D, G-C.',
  },
];
export const exerciseById = (id) => EXERCISES.find((e) => e.id === id);

// The scale degrees of one rep, counted from the keynote (7 is the keynote an
// octave up).
export function degreesOf(ex, start = ex.starts[0]) {
  const k = ex.interval;
  const out = [];
  if (ex.shape === 'broken') {
    for (let d = 0; d + k <= 7; d++) out.push(start + d, start + d + k);
    for (let d = 7; d - k >= 0; d--) out.push(start + d, start + d - k);
  } else if (ex.shape === 'stacked') {
    const up = [];
    for (let d = 0; d <= 7; d += k) up.push(start + d);
    out.push(...up, ...up.slice(0, -1).reverse());
  } else {
    throw new Error(`unknown shape: ${ex.shape}`);
  }
  return out;
}

export const isOpenEx = (ex, stats) => !ex.needs || (stats[ex.needs.id]?.reps ?? 0) >= ex.needs.reps;

// Is a rep's timing steady? Every gap between notes within a band around the
// middle gap. Needs a few gaps to say.
export function steady(times) {
  if (times.length < 5) return false;
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  const mid = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
  return mid > 0 && gaps.every((g) => g >= mid * 0.6 && g <= mid * 1.6);
}

export class Practice {
  // stats: the store for every exercise, { [id]: { reps, points, best } },
  // updated in place so the caller can save it.
  constructor(ex, { tonic = 0, names = null, stats = {} } = {}) {
    this.ex = ex;
    this.tonic = tonic;
    this.names = names; // the key's seven note names, for prompts
    this.stats = stats;
    this.turn = 0; // which of the exercise's starts this rep is on
    this.reset();
  }

  get mine() {
    return (this.stats[this.ex.id] ??= { reps: 0, points: 0, best: null });
  }

  get start() {
    return this.ex.starts[this.turn % this.ex.starts.length];
  }

  // Back to the first note of the current rep.
  reset() {
    this.degrees = degreesOf(this.ex, this.start);
    this.offsets = this.degrees.map((d) => semisOf(d) - semisOf(this.degrees[0]));
    this.index = 0;
    this.anchor = null;
    this.times = [];
  }

  get total() {
    return this.degrees.length;
  }

  nameOf(deg) {
    return this.names ? this.names[mod7(deg)] : null;
  }

  // What to play next: its name, and its key once the rep has started.
  want() {
    const deg = this.degrees[this.index];
    return {
      index: this.index,
      name: this.nameOf(deg),
      pc: mod12(this.tonic + semisOf(deg)),
      midi: this.anchor == null ? null : this.anchor + this.offsets[this.index],
      up: this.index > 0 ? this.offsets[this.index] > this.offsets[this.index - 1] : null,
    };
  }

  noteOn(midi, t = 0) {
    const want = this.want();
    const right = this.index === 0 ? mod12(midi) === want.pc : midi === want.midi;
    if (!right) {
      const octave = this.index > 0 && mod12(midi) === want.pc;
      const events = [{ type: 'miss', midi, index: this.index, want: want.midi, name: want.name, octave }];
      if (this.index > 0) {
        this.reset();
        events.push({ type: 'broken' });
      }
      return events;
    }
    if (this.index === 0) this.anchor = midi;
    this.times.push(t);
    this.index++;
    const events = [{ type: 'hit', midi, index: this.index - 1 }];
    if (this.index < this.total) return events;

    // A clean rep.
    const before = EXERCISES.filter((e) => isOpenEx(e, this.stats));
    const ms = this.times.at(-1) - this.times[0];
    const even = steady(this.times);
    const points = 1 + (even ? 1 : 0);
    const mine = this.mine;
    mine.reps++;
    mine.points += points;
    if (ms > 0 && (mine.best == null || ms < mine.best)) mine.best = ms;
    events.push({ type: 'rep', steady: even, points, reps: mine.reps, ms });
    for (const e of EXERCISES.filter((x) => isOpenEx(x, this.stats) && !before.includes(x))) events.push({ type: 'open', id: e.id });
    this.turn++;
    this.reset();
    return events;
  }
}

// Everything earned in the practice room, across exercises.
export const totalPoints = (stats) => Object.values(stats).reduce((n, s) => n + (s.points || 0), 0);
