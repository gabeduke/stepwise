// The rules of Stepwise. Pure: no DOM, no audio, no three.js.
//
// A level is a line of stones, one per semitone, wound round a spire.
// The player never "walks": every move is an interval, named the way
// musicians name it. Inputs return a list of events for the view and the
// synth to act on; all state changes are immediate.

import { DIGIT_SEMIS, PERFECT_DIGITS, INTERVALS, mod12 } from './theory.js';

const ORDINAL = { 4: '4th', 5: '5th', 8: 'octave' };

export class Game {
  constructor(level, { rng = Math.random } = {}) {
    this.level = level;
    this.rng = rng;
    this.reset();
  }

  reset() {
    const L = this.level;
    this.pos = L.start;
    this.moves = 0;
    this.falls = 0;
    this.won = false;
    this.pending = { minor: false, down: false };
    this.hist = [mod12(L.base + L.start)];
    this.open = new Set();
    this.revealed = new Map(); // tile index -> true (held) | false (dissolved)
    this.echo = new Map(); // echo stone index -> the interval it sings
    for (const [i, t] of L.tiles.entries()) {
      if (t.echo) this.echo.set(i, t.echo.options[Math.floor(this.rng() * t.echo.options.length)]);
    }
    this.last = null; // the last move made, for the command line
    return [{ type: 'reset' }];
  }

  clone() {
    const g = Object.create(Game.prototype);
    Object.assign(g, this, {
      pending: { ...this.pending },
      hist: [...this.hist],
      open: new Set(this.open),
      revealed: new Map(this.revealed),
      echo: new Map(this.echo),
    });
    return g;
  }

  midiAt(i) {
    return this.level.base + i;
  }

  // Will this stone hold your weight?
  isReal(i) {
    const t = this.level.tiles[i];
    if (!t) return false;
    if (t.optionOf) return this.echo.get(t.optionOf.stone) === t.optionOf.semis;
    return t.solid;
  }

  // How a tile should look right now.
  look(i) {
    const t = this.level.tiles[i];
    if (t.veiled) {
      if (!this.revealed.has(i)) return 'veiled';
      return this.revealed.get(i) ? 'stone' : 'gap';
    }
    return t.solid ? 'stone' : 'gap';
  }

  gateBetween(a, b) {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    return this.level.gates.findIndex((g, gi) => !this.open.has(gi) && lo < g.before && g.before <= hi);
  }

  // One key. `key` is 'm', '-', '2'..'8', 't', 'r' or 'Escape'.
  key(key, shift = false) {
    if (this.won) return [];
    if (key === 'Escape') {
      this.pending = { minor: false, down: false };
      return [{ type: 'pending', ...this.pending }];
    }
    if (key === 'm') {
      this.pending.minor = !this.pending.minor;
      return [{ type: 'pending', ...this.pending }];
    }
    if (key === '-') {
      this.pending.down = !this.pending.down;
      return [{ type: 'pending', ...this.pending }];
    }
    if (key === 'r') return this.listen();
    let semis;
    if (key === 't') {
      semis = 6;
    } else if (DIGIT_SEMIS[key]) {
      const digit = Number(key);
      if (this.pending.minor && PERFECT_DIGITS.includes(digit)) {
        this.pending = { minor: false, down: false };
        return [
          { type: 'pending', ...this.pending },
          {
            type: 'blocked',
            why: 'noMinor',
            text: `There is no minor ${ORDINAL[digit]}. 4ths, 5ths and octaves are "perfect": press ${digit} on its own.`,
          },
        ];
      }
      semis = DIGIT_SEMIS[digit] - (this.pending.minor ? 1 : 0);
    } else {
      return [];
    }
    const dir = shift || this.pending.down ? -1 : 1;
    this.pending = { minor: false, down: false };
    return [{ type: 'pending', ...this.pending }, ...this.move(semis * dir)];
  }

  // A note played on a MIDI keyboard: leap straight to it.
  toMidi(midi) {
    let d = midi - this.midiAt(this.pos);
    while (d > 12) d -= 12;
    while (d < -12) d += 12;
    if (d === 0) return this.listen();
    return this.move(d);
  }

  // Leap to the nearest stone with this note's name, whatever octave was played.
  toNearest(midi) {
    let d = mod12(midi - this.midiAt(this.pos));
    if (d > 6) d -= 12;
    return d === 0 ? this.listen() : this.move(d);
  }

  move(signed) {
    if (this.won) return [];
    const L = this.level;
    const semis = Math.abs(signed);
    const iv = INTERVALS[semis];
    if (!iv) return [];
    if (!L.verbs.includes(semis)) {
      return [{ type: 'blocked', why: 'locked', semis, text: `The ${iv.name} doesn't work in this spire.` }];
    }
    const from = this.pos;
    const to = from + signed;
    this.last = { semis, dir: Math.sign(signed), from, to };
    if (to < 0 || to >= L.tiles.length) {
      return [{ type: 'blocked', why: 'edge', semis, text: `A ${iv.name} ${signed > 0 ? 'up' : 'down'} would leave the spire.` }];
    }
    const gate = this.gateBetween(from, to);
    if (gate >= 0) {
      const g = L.gates[gate];
      return [{ type: 'blocked', why: 'gate', gate, semis, text: `The ${g.label} gate is shut. Step its notes in order: ${g.spell}.` }];
    }
    this.moves++;
    const events = [];
    const tile = L.tiles[to];
    const real = this.isReal(to);
    if (tile.veiled && !this.revealed.has(to)) {
      this.revealed.set(to, real);
      events.push({ type: 'reveal', index: to, real });
    }
    if (!real) {
      this.falls++;
      events.push({ type: 'fall', from, to, semis, signed });
      return events;
    }
    this.pos = to;
    this.hist.push(mod12(this.midiAt(to)));
    if (this.hist.length > 8) this.hist.shift();
    events.push({ type: 'move', from, to, semis, signed, midiFrom: this.midiAt(from), midiTo: this.midiAt(to) });
    for (const [gi, g] of L.gates.entries()) {
      if (this.open.has(gi)) continue;
      const tail = this.hist.slice(-g.pcs.length);
      if (tail.length === g.pcs.length && tail.every((pc, k) => pc === g.pcs[k])) {
        this.open.add(gi);
        events.push({ type: 'gate', gate: gi });
      }
    }
    if (to === L.goal) {
      this.won = true;
      events.push({ type: 'win', moves: this.moves, falls: this.falls, stars: this.stars() });
    } else if (tile.echo) {
      events.push({ type: 'echo', index: to, semis: this.echo.get(to) });
    }
    return events;
  }

  // 'r': hear the clue again.
  listen() {
    const L = this.level;
    if (L.tiles[this.pos].echo) return [{ type: 'echo', index: this.pos, semis: this.echo.get(this.pos) }];
    if (L.listen) return [{ type: 'listen', notes: L.listen }];
    return [{ type: 'listen', notes: [this.midiAt(this.pos)] }];
  }

  stars() {
    const par = this.level.par;
    if (this.falls === 0 && this.moves <= par) return 3;
    if (this.falls <= 1 && this.moves <= par + 3) return 2;
    return 1;
  }
}

// Turn 'm3', '-2', '8' into signed semitones. Used by tests and the debug hook.
export function tokenSemis(token) {
  const m = /^(-?)(m?)([2-8]|t)$/.exec(token);
  if (!m) throw new Error(`bad move: ${token}`);
  const semis = m[3] === 't' ? 6 : DIGIT_SEMIS[m[3]] - (m[2] ? 1 : 0);
  return m[1] ? -semis : semis;
}

// Breadth-first search for the fewest moves that win, never stepping on a
// stone that won't hold. Returns the list of signed semitones, or null.
export function solve(game, limit = 200000) {
  const keyOf = (g) => `${g.pos}|${[...g.open].sort().join(',')}|${g.hist.slice(-4).join(',')}`;
  const start = game.clone();
  const seen = new Set([keyOf(start)]);
  let frontier = [{ g: start, path: [] }];
  while (frontier.length && seen.size < limit) {
    const next = [];
    for (const { g, path } of frontier) {
      for (const semis of g.level.verbs) {
        for (const signed of [semis, -semis]) {
          const to = g.pos + signed;
          if (to < 0 || to >= g.level.tiles.length || !g.isReal(to)) continue;
          const c = g.clone();
          const ev = c.move(signed);
          if (!ev.some((e) => e.type === 'move')) continue;
          const p = [...path, signed];
          if (c.won) return p;
          const k = keyOf(c);
          if (seen.has(k)) continue;
          seen.add(k);
          next.push({ g: c, path: p });
        }
      }
    }
    frontier = next;
  }
  return null;
}
