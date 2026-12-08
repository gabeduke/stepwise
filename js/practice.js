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
//   scale    up an octave a step at a time and back
//   phrase   a short tune, given as scale degrees; reps take turns over them
//
// Every rep fits between middle C and the C above, so the computer's key row
// can play it as heard. The first note may be in any octave; every note after it
// is judged on the real key, because a 3rd up and a 6th down are different
// moves for the hand.
//
// Only clean reps count, and idle time earns nothing. Enough clean reps of
// one exercise open the next. How a rep is played and scored is its mode
// (below). A rep is steady when no gap between notes is much longer or
// shorter than the rest.
//
// Events: hit, miss, broken (loop, time), again and listen (echo), rep, open.

import { mod12, scaleOffsets } from './theory.js';

const MAJOR = scaleOffsets('major').slice(0, 7);
const mod7 = (n) => ((n % 7) + 7) % 7;
const semisOf = (deg) => 12 * Math.floor(deg / 7) + MAJOR[mod7(deg)];

export const EXERCISES = [
  {
    id: 'scale', title: 'The scale', shape: 'scale', starts: [0], needs: null,
    about: 'C up to C and back down, a step at a time.',
  },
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
  {
    id: 'triads', title: 'I, IV and V broken', shape: 'phrase', needs: { id: 'fifths-broken', reps: 20 },
    // Close together, as a hand plays them without moving: I, IV over the
    // same C, V a step up.
    phrases: [
      [0, 2, 4, 7, 4, 2, 0],
      [0, 3, 5, 7, 5, 3, 0],
      [1, 4, 6, 4, 1],
    ],
    about: 'The three chords of C a note at a time, the hand kept still: C-E-G-C, C-F-A-C, D-G-B.',
  },
  {
    id: 'tunes', title: 'Little tunes', shape: 'phrase', needs: { id: 'scale', reps: 10 },
    // Scale degrees from C. Each ends at home.
    phrases: [
      [0, 1, 2, 3, 4, 4, 2, 0],
      [4, 3, 2, 1, 2, 3, 1, 0],
      [0, 2, 4, 5, 4, 2, 1, 0],
      [4, 5, 4, 3, 2, 1, 2, 0],
      [2, 2, 3, 4, 4, 3, 2, 1, 0],
      [7, 4, 5, 2, 3, 1, 0],
    ],
    about: 'Short tunes in C that end at home. Best by ear: hear them in Echo and play them back.',
  },
];
for (const e of EXERCISES) if (e.phrases) e.starts = e.phrases.map((_, i) => i);
export const exerciseById = (id) => EXERCISES.find((e) => e.id === id);

// The scale degrees of one rep, counted from the keynote (7 is the keynote an
// octave up).
export function degreesOf(ex, start = ex.starts[0]) {
  const k = ex.interval;
  const out = [];
  if (ex.shape === 'broken') {
    for (let d = 0; d + k <= 7; d++) out.push(start + d, start + d + k);
    for (let d = 7; d - k >= 0; d--) out.push(start + d, start + d - k);
  } else if (ex.shape === 'scale') {
    for (let d = 0; d <= 7; d++) out.push(start + d);
    for (let d = 6; d >= 0; d--) out.push(start + d);
  } else if (ex.shape === 'phrase') {
    out.push(...ex.phrases[start]);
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

// Four ways to play the same run, from easiest in:
//
//   follow   the next key is lit; a wrong note waits for the right one. No
//            points: this is how a run is first learned, without words.
//   loop     nothing is lit; a wrong note starts the rep again. 1 point a
//            clean rep, 2 if steady.
//   echo     the run is heard four notes at a time and played back by ear;
//            a wrong note plays the four again. 2 points a clean rep.
//   time     against the metronome, one note a beat. A wrong note starts the
//            rep again; 1 point a clean rep, 2 if most notes land on the beat,
//            3 if all do.
//
// Clean reps in loop, echo and time count towards opening the next run.
export const MODES = [
  { id: 'follow', title: 'Follow', about: 'The next key is lit.' },
  { id: 'loop', title: 'Loop', about: 'From memory. A slip starts again.' },
  { id: 'echo', title: 'Echo', about: 'Hear four notes, play them back.' },
  { id: 'time', title: 'In time', about: 'One note a beat, with the metronome.' },
];
export const CHUNK = 4; // notes heard at a time in echo

export class Practice {
  // stats: the store for every exercise, { [id]: { reps, points, best } },
  // updated in place so the caller can save it. base: the key a run is heard
  // from before the player has played (echo).
  constructor(ex, { tonic = 0, names = null, stats = {}, mode = 'loop', base = 60 } = {}) {
    this.ex = ex;
    this.tonic = tonic;
    this.names = names; // the key's seven note names, for prompts
    this.stats = stats;
    this.mode = mode;
    this.base = base;
    this.beat = null; // { t0, ms } in time mode: the metronome's grid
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
    this.clean = true;
    this.onBeat = 0;
    this.lastBeat = null;
  }

  get total() {
    return this.degrees.length;
  }

  nameOf(deg) {
    return this.names ? this.names[mod7(deg)] : null;
  }

  // The first key of the rep: where the player started it, or else the key
  // that puts the whole rep in the octave from `base` (middle C).
  get root() {
    if (this.anchor != null) return this.anchor;
    let r = this.base + mod12(this.tonic + semisOf(this.degrees[0]) - this.base);
    while (r + Math.min(...this.offsets) < this.base) r += 12;
    while (r + Math.max(...this.offsets) > this.base + 12 && r + Math.min(...this.offsets) - 12 >= this.base) r -= 12;
    return r;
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

  // Echo: the notes to hear now, from the start of the current four.
  chunk() {
    const from = this.index - (this.index % CHUNK);
    return { from, midis: this.offsets.slice(from, from + CHUNK).map((o) => this.root + o) };
  }

  _listen() {
    return { type: 'listen', ...this.chunk() };
  }

  // Where a note falls against the metronome: on the beat, early or late, and
  // whether it took the beat after the last note's.
  _timing(t) {
    if (!this.beat) return null;
    const { t0, ms } = this.beat;
    const n = Math.round((t - t0) / ms);
    const err = t - (t0 + n * ms);
    const next = this.lastBeat == null || n === this.lastBeat + 1;
    this.lastBeat = n;
    if (Math.abs(err) <= ms * 0.22 && next) return 'on';
    return err < 0 ? 'early' : 'late';
  }

  noteOn(midi, t = 0) {
    const want = this.want();
    const right = this.index === 0 ? mod12(midi) === want.pc : midi === want.midi;
    if (!right) {
      const octave = this.index > 0 && mod12(midi) === want.pc;
      const events = [{ type: 'miss', midi, index: this.index, want: want.midi, name: want.name, octave }];
      if (this.mode === 'follow') return events;
      if (this.mode === 'echo') {
        this.clean = false;
        const from = this.chunk().from;
        if (from === 0) this.anchor = null;
        this.index = from;
        this.times = this.times.slice(0, from);
        events.push({ type: 'again', from }, this._listen());
        return events;
      }
      if (this.index > 0) {
        this.reset();
        events.push({ type: 'broken' });
      }
      return events;
    }
    if (this.index === 0) this.anchor = midi;
    this.times.push(t);
    const timing = this.mode === 'time' ? this._timing(t) : null;
    if (timing === 'on') this.onBeat++;
    this.index++;
    const events = [{ type: 'hit', midi, index: this.index - 1, timing }];
    if (this.index < this.total) {
      if (this.mode === 'echo' && this.index % CHUNK === 0) events.push(this._listen());
      return events;
    }
    return [...events, ...this._done()];
  }

  // The last note of a rep.
  _done() {
    const before = EXERCISES.filter((e) => isOpenEx(e, this.stats));
    const ms = this.times.at(-1) - this.times[0];
    const even = steady(this.times);
    const counted = this.mode !== 'follow' && this.clean;
    let points = 0;
    if (counted) {
      if (this.mode === 'loop') points = even ? 2 : 1;
      else if (this.mode === 'echo') points = 2;
      else if (this.mode === 'time') points = this.onBeat === this.total ? 3 : this.onBeat >= this.total * 0.75 ? 2 : 1;
    }
    const mine = this.mine;
    if (counted) {
      mine.reps++;
      mine.points += points;
      if (ms > 0 && (mine.best == null || ms < mine.best)) mine.best = ms;
    }
    const events = [{ type: 'rep', counted, steady: even, points, reps: mine.reps, ms, onBeat: this.mode === 'time' ? this.onBeat : null, of: this.total }];
    for (const e of EXERCISES.filter((x) => isOpenEx(x, this.stats) && !before.includes(x))) events.push({ type: 'open', id: e.id });
    this.turn++;
    this.reset();
    if (this.mode === 'echo') events.push(this._listen());
    return events;
  }
}

// Everything earned in the practice room, across exercises.
export const totalPoints = (stats) => Object.values(stats).reduce((n, s) => n + (s.points || 0), 0);
