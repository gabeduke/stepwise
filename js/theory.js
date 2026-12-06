// Notes, intervals, scales and chords. Pure: no DOM, no audio.

export const SHARPS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const FLATS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export const mod12 = (n) => ((n % 12) + 12) % 12;

// 'C4' -> 60, 'F#3' -> 54, 'Bb2' -> 46
export function midiOf(name) {
  const m = /^([A-G])([#b♯♭]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`bad note name: ${name}`);
  const acc = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
  return LETTER_PC[m[1]] + acc + (Number(m[3]) + 1) * 12;
}

// 'C' -> 0, 'Bb' -> 10
export function pcOf(name) {
  const m = /^([A-G])([#b♯♭]?)$/.exec(name);
  if (!m) throw new Error(`bad pitch class: ${name}`);
  const acc = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
  return mod12(LETTER_PC[m[1]] + acc);
}

export const pcName = (pc, flats = false) => (flats ? FLATS : SHARPS)[mod12(pc)];
export const noteName = (midi, flats = false) => `${pcName(midi, flats)}${Math.floor(midi / 12) - 1}`;
export const isNatural = (midi) => [0, 2, 4, 5, 7, 9, 11].includes(mod12(midi));
export const midiToFreq = (midi) => 440 * 2 ** ((midi - 69) / 12);

// Semitones -> how the interval is named, and the keys that play it.
export const INTERVALS = {
  1: { short: 'm2', name: 'minor 2nd', aka: 'half step', keys: ['m', '2'] },
  2: { short: 'M2', name: 'major 2nd', aka: 'whole step', keys: ['2'] },
  3: { short: 'm3', name: 'minor 3rd', keys: ['m', '3'] },
  4: { short: 'M3', name: 'major 3rd', keys: ['3'] },
  5: { short: 'P4', name: 'perfect 4th', keys: ['4'] },
  6: { short: 'TT', name: 'tritone', keys: ['t'] },
  7: { short: 'P5', name: 'perfect 5th', keys: ['5'] },
  8: { short: 'm6', name: 'minor 6th', keys: ['m', '6'] },
  9: { short: 'M6', name: 'major 6th', keys: ['6'] },
  10: { short: 'm7', name: 'minor 7th', keys: ['m', '7'] },
  11: { short: 'M7', name: 'major 7th', keys: ['7'] },
  12: { short: 'P8', name: 'octave', keys: ['8'] },
};

// The interval number keys: the major (or perfect) size of each.
export const DIGIT_SEMIS = { 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 11, 8: 12 };
export const PERFECT_DIGITS = [4, 5, 8];

export const SCALE_STEPS = {
  major: [2, 2, 1, 2, 2, 2, 1],
  minor: [2, 1, 2, 2, 1, 2, 2],
  wholetone: [2, 2, 2, 2, 2, 2],
};

// Offsets from the root of each scale note, root to root inclusive.
export function scaleOffsets(scale, octaves = 1) {
  const steps = SCALE_STEPS[scale];
  const out = [0];
  for (let o = 0; o < octaves; o++) for (const s of steps) out.push(out[out.length - 1] + s);
  return out;
}

export const CHORD_TYPES = {
  '': { name: 'major', tones: [0, 4, 7] },
  m: { name: 'minor', tones: [0, 3, 7] },
  dim: { name: 'diminished', tones: [0, 3, 6] },
  7: { name: 'dominant 7th', tones: [0, 4, 7, 10] },
  maj7: { name: 'major 7th', tones: [0, 4, 7, 11] },
  m7: { name: 'minor 7th', tones: [0, 3, 7, 10] },
};

// 'Am' -> { symbol, root, type, pcs:[9,0,4] }, in root-third-fifth order.
export function parseChord(symbol) {
  const m = /^([A-G][#b♯♭]?)(maj7|m7|dim|m|7)?$/.exec(symbol);
  if (!m) throw new Error(`bad chord: ${symbol}`);
  const root = pcOf(m[1]);
  const type = CHORD_TYPES[m[2] || ''];
  return { symbol, root, type: type.name, tones: type.tones, pcs: type.tones.map((t) => mod12(root + t)) };
}

// The seven note names of a major key, spelled so every letter appears once:
// 'F' -> F G A B♭ C D E, 'F♯' -> F♯ G♯ A♯ B C♯ D♯ E♯.
export function spellMajor(tonic) {
  const m = /^([A-G])([#b♯♭]?)$/.exec(tonic);
  if (!m) throw new Error(`bad key: ${tonic}`);
  const letters = 'CDEFGAB';
  const start = letters.indexOf(m[1]);
  const root = pcOf(tonic);
  return scaleOffsets('major').slice(0, 7).map((off, i) => {
    const letter = letters[(start + i) % 7];
    let diff = mod12(root + off - LETTER_PC[letter]);
    if (diff > 6) diff -= 12;
    return letter + (diff > 0 ? '♯'.repeat(diff) : '♭'.repeat(-diff));
  });
}
