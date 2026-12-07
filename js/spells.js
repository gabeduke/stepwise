// Spells cast in the walking world: chords of the key, held one after another.
// Pure: notes and times in, chords out. world.js decides what a spell does.
//
// A chord lands when the keys held down are exactly its three notes, in any
// octaves. Moving from one chord to the next may keep the notes they share
// held (I to vi keeps C and E and moves G to A), or let go between. A spell is
// the last chords landed, each within `gap` milliseconds of the one before.

import { CHORDS, SPELLS } from './progression.js';

const mod = (n, m) => ((n % m) + m) % m;

// The pitch classes of a chord of the key, by numeral.
export function chordPcs(scale, numeral) {
  const degs = CHORDS[numeral];
  return degs ? degs.map((d) => scale[d].pc) : null;
}

// Which chord of the key these notes are, if exactly one: a numeral, or null.
export function chordOf(midis, scale) {
  const pcs = new Set(midis.map((m) => mod(m, 12)));
  if (pcs.size !== 3) return null;
  for (const numeral of Object.keys(CHORDS)) {
    const want = chordPcs(scale, numeral);
    if (want.every((p) => pcs.has(p))) return numeral;
  }
  return null;
}

// How a spell is written in the world file: a spell's name from
// progression.js ('Sleep'), or its chords as numerals ('vii°', 'V I').
// Returns { chords, id } (id null for bare chords), or null if it is neither.
const ALIAS = { viio: 'vii°', vii: 'vii°', 'vii0': 'vii°' };
export function parseSpell(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  const named = SPELLS.find((s) => s.name.toLowerCase() === t.toLowerCase() || s.id === t || s.id === `spell:${t}`);
  if (named) return { chords: [...named.chords], id: named.id };
  const chords = t.split(/[\s,→>-]+/).filter(Boolean).map((c) => ALIAS[c] ?? c);
  return chords.length && chords.every((c) => CHORDS[c]) ? { chords, id: null } : null;
}

// Does this run of chords end with the spell's?
export const endsWith = (seq, chords) => chords.length <= seq.length && chords.every((c, i) => seq[seq.length - chords.length + i] === c);

// Hears chords as they land and keeps the run of them.
export class Caster {
  constructor(scale, { gap = 3000, keep = 4 } = {}) {
    this.scale = scale;
    this.gap = gap;
    this.keep = keep;
    this.seq = [];
    this.last = -Infinity;
    this.holding = null; // the chord held now, so holding it longer lands it once
  }

  // The keys held down now. Returns the chord that just landed, or null.
  held(midis, now) {
    const chord = chordOf(midis, this.scale);
    if (chord === this.holding) return null;
    this.holding = chord;
    if (!chord) return null;
    if (now - this.last > this.gap) this.seq = [];
    this.seq.push(chord);
    if (this.seq.length > this.keep) this.seq.shift();
    this.last = now;
    return chord;
  }

  // A spell was cast: start the next one afresh.
  clear() {
    this.seq = [];
  }
}
