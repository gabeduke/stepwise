// Mini-games played on a keyboard by absolute note. Pure: notes in, events out.
//
//   find   a note is named; play it, in any octave
//   run    play the scale up and back down, in order (any octave, so it fits
//          a one-octave key row as well as a real keyboard)
//   chord  a chord is named; hold its notes together, any octave, any inversion
//   ear    the keynote sounds, then another note of the key; play that note
//
// Events: prompt, hit, miss, back, win. A prompt carries what the screen (or
// the synth, for `ear`) should present; it never carries the answer for `run`.
//
// A wrong note costs a round: after a miss the player is one step further
// from the end (`back`), unless they are still on the first. In `find` and
// `ear` the question stands and the round lost is played again at the end; in
// `run` and `chord` the previous note or chord has to be played again.

import { mod12 } from './theory.js';

// Tunes for Find the Note, as scale degrees (7 is the keynote above): the
// first seven are every note of the key once, the last is home.
export const FIND_TUNES = [
  [4, 5, 6, 7, 3, 2, 1, 0],
  [0, 2, 4, 6, 5, 3, 1, 0],
  [7, 6, 5, 4, 2, 3, 1, 0],
  [4, 2, 0, 1, 3, 5, 6, 7],
  [0, 4, 3, 5, 6, 1, 2, 0],
];

const pick = (list, rng) => list[Math.min(list.length - 1, Math.floor(rng() * list.length))];

export class Drill {
  // spec: { kind, tonic (pitch class), scale: [{ pc, name }] x7, chords: [{ label, pcs }], rounds }
  constructor(spec, { rng = Math.random } = {}) {
    this.spec = spec;
    this.rng = rng;
    this.reset();
  }

  reset() {
    const { kind, scale, chords, rounds } = this.spec;
    this.index = 0;
    this.misses = 0;
    this.stepMisses = 0; // wrong tries on the current step
    this.won = false;
    this.settling = false; // chord: three or more notes are down and already judged
    this.wrong = null; // chord: a wrong grip waiting to see if the hand settles on it
    this.last = null; // run: the key last played right, to see if the next goes along
    this.tune = null; // find: the tune's scale degrees, when the notes make one
    if (kind === 'find' || kind === 'ear') {
      this.targets = [];
      // Find the Note asks for every note of the key once before any comes
      // round again, and the notes found make a tune that ends at home. With
      // another number of rounds, a shuffle.
      if (kind === 'find' && rounds === 8) {
        this.tune = pick(FIND_TUNES, this.rng);
        this.targets.push(...this.tune.map((d) => scale[d % 7]));
      } else if (kind === 'find') {
        const all = [...scale];
        for (let i = all.length - 1; i > 0; i--) {
          const j = Math.floor(this.rng() * (i + 1));
          [all[i], all[j]] = [all[j], all[i]];
        }
        this.targets.push(...all.slice(0, rounds));
      }
      for (let i = this.targets.length; i < rounds; i++) this.targets.push(this._fresh(this.targets[i - 1]));
    } else if (kind === 'run') {
      const up = [0, 2, 4, 5, 7, 9, 11, 12];
      this.targets = [...up, ...up.slice(0, -1).reverse()];
    } else if (kind === 'chord') {
      this.targets = chords;
    } else {
      throw new Error(`unknown drill: ${kind}`);
    }
    return [this.promptEvent()];
  }

  // A note to ask for, not the same as the one before it. The ear game never
  // asks for the keynote itself: it has just been played.
  _fresh(after) {
    const { kind, scale } = this.spec;
    const pool = kind === 'ear' ? scale.slice(1) : scale;
    let next = pick(pool, this.rng);
    while (next === after) next = pick(pool, this.rng);
    return next;
  }

  get total() {
    return this.targets.length;
  }

  // What to show for the current step.
  promptEvent() {
    const { kind, tonic } = this.spec;
    const e = { type: 'prompt', kind, index: this.index, total: this.total };
    const t = this.targets[this.index];
    if (kind === 'find') return { ...e, name: t.name };
    if (kind === 'chord') return { ...e, label: t.label, numeral: t.numeral };
    if (kind === 'ear') return { ...e, tonic, pc: t.pc }; // for the synth only: never shown
    return { ...e, degree: this.index < 8 ? this.index + 1 : 15 - this.index, down: this.index >= 8 };
  }

  // The answer to the current step, for a hint after repeated misses.
  answer() {
    const { kind, tonic } = this.spec;
    const t = this.targets[this.index];
    if (kind === 'run') return { pcs: [mod12(tonic + t)] };
    if (kind === 'chord') return { pcs: t.pcs };
    return { pcs: [t.pc] };
  }

  listen() {
    return this.won ? [] : [this.promptEvent()];
  }

  noteOn(midi) {
    if (this.won || this.spec.kind === 'chord') return [];
    const { kind, tonic } = this.spec;
    const want = kind === 'run' ? mod12(tonic + this.targets[this.index]) : this.targets[this.index].pc;
    if (mod12(midi) !== want) {
      this.last = null;
      return this.miss({ midi });
    }
    // A run counts the right note in any octave, but says so when it jumped
    // instead of going to the next key along: `jump` is the key it meant.
    let jump = null;
    if (kind === 'run' && this.last != null && this.index > 0) {
      const meant = this.last + this.targets[this.index] - this.targets[this.index - 1];
      if (midi !== meant) jump = meant;
    }
    this.last = midi;
    return this.hit(jump == null ? { midi } : { midi, jump });
  }

  // chord drills: call with every note now held, each time that changes.
  // A right grip counts at once. A wrong one is only held as `waiting`: a
  // hand brushing a key on its way to the chord is not a miss. Call judge()
  // once the notes have stayed the same for a moment.
  held(midis) {
    if (this.won || this.spec.kind !== 'chord') return [];
    this.wrong = null;
    const pcs = [...new Set(midis.map(mod12))];
    // Fewer than three notes is a hand on its way somewhere: never a miss, and
    // it ends whatever grip came before.
    if (pcs.length < 3) {
      this.settling = false;
      return [];
    }
    const want = this.targets[this.index].pcs;
    const ok = pcs.length === want.length && want.every((pc) => pcs.includes(pc));
    if (ok) return this.hit({ midis: [...midis] });
    // One wrong grip is one miss, and the chord just played is not a wrong
    // grip for the next one while the hand is still moving off it.
    if (this.settling) return [];
    this.wrong = [...midis];
    return [];
  }

  // Is a wrong grip waiting to be judged?
  get waiting() {
    return !!this.wrong;
  }

  // The hand has stayed on a wrong grip: that is a miss.
  judge() {
    if (this.won || !this.wrong) return [];
    const midis = this.wrong;
    this.wrong = null;
    this.settling = true;
    return this.miss({ midis });
  }

  hit(extra) {
    const events = [{ type: 'hit', index: this.index, ...extra }];
    this.index++;
    this.stepMisses = 0;
    this.settling = this.spec.kind === 'chord';
    if (this.index >= this.total) {
      this.won = true;
      events.push({ type: 'win', misses: this.misses, stars: this.stars() });
    } else {
      events.push(this.promptEvent());
    }
    return events;
  }

  miss(extra) {
    this.misses++;
    this.stepMisses++;
    const events = [{ type: 'miss', index: this.index, tries: this.stepMisses, ...extra }];
    if (this.index === 0) return events;
    const { kind } = this.spec;
    this.index--;
    events.push({ type: 'back', index: this.index });
    if ((kind === 'find' && !this.tune) || kind === 'ear') {
      // The question stands: the round just won is dropped, and a new one
      // waits at the end, so the game is as long as before. (A tune keeps its
      // order: like the run, the note before is played again.)
      this.targets.splice(this.index, 1);
      this.targets.push(this._fresh(this.targets[this.targets.length - 1]));
    } else {
      events.push(this.promptEvent());
    }
    return events;
  }

  // Where the game stands, as plain data that can be kept between visits.
  snapshot() {
    const { kind } = this.spec;
    const asks = kind === 'find' || kind === 'ear';
    return { index: this.index, misses: this.misses, stepMisses: this.stepMisses, ...(asks ? { asks: this.targets.map((t) => t.pc) } : {}), ...(this.tune ? { tune: this.tune } : {}) };
  }

  // Pick up a snapshot again. Returns false, changing nothing, if it does not fit this game.
  restore(snap) {
    const { kind, scale } = this.spec;
    if (!snap || !Number.isInteger(snap.index) || snap.index < 0) return false;
    let targets = this.targets;
    if (kind === 'find' || kind === 'ear') {
      if (!Array.isArray(snap.asks) || snap.asks.length !== this.total) return false;
      targets = snap.asks.map((pc) => scale.find((n) => n.pc === pc));
      if (targets.some((t) => !t)) return false;
    }
    if (snap.index >= targets.length) return false;
    this.targets = targets;
    this.tune = Array.isArray(snap.tune) && snap.tune.length === targets.length && snap.tune.every((d, i) => scale[d % 7] === targets[i]) ? snap.tune : null;
    this.index = snap.index;
    this.misses = snap.misses | 0;
    this.stepMisses = snap.stepMisses | 0;
    this.won = false;
    this.settling = false;
    this.wrong = null;
    return true;
  }

  stars() {
    return this.misses === 0 ? 3 : this.misses <= 2 ? 2 : 1;
  }
}
