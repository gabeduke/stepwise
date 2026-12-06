// Mini-games played on a keyboard by absolute note. Pure: notes in, events out.
//
//   find   a note is named; play it, in any octave
//   run    play the scale up and back down, in order (any octave, so it fits
//          a one-octave key row as well as a real keyboard)
//   chord  a chord is named; hold its notes together, any octave, any inversion
//   ear    the keynote sounds, then another note of the key; play that note
//
// Events: prompt, hit, miss, win. A prompt carries what the screen (or the
// synth, for `ear`) should present; it never carries the answer for `run`.

import { mod12 } from './theory.js';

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
    if (kind === 'find' || kind === 'ear') {
      // ear never asks for the keynote itself: it has just been played.
      const pool = kind === 'ear' ? scale.slice(1) : scale;
      this.targets = [];
      for (let i = 0; i < rounds; i++) {
        let next = pick(pool, this.rng);
        while (i > 0 && next === this.targets[i - 1]) next = pick(pool, this.rng);
        this.targets.push(next);
      }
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
    return mod12(midi) === want ? this.hit({ midi }) : this.miss({ midi });
  }

  // chord drills: call with every note now held, each time that changes.
  held(midis) {
    if (this.won || this.spec.kind !== 'chord') return [];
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
    this.settling = true;
    return this.miss({ midis: [...midis] });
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
    return [{ type: 'miss', index: this.index, tries: this.stepMisses, ...extra }];
  }

  stars() {
    return this.misses === 0 ? 3 : this.misses <= 2 ? 2 : 1;
  }
}
