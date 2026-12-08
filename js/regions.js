// The map: one region per major key, laid out as the circle of fifths.
// C is open from the start; clearing a key lifts the fog from the next key on
// round the circle, away from C.
// Every region holds the same five activities, built here from the key alone.

import { compile } from './levels.js';
import { midiOf, mod12, pcOf, spellMajor } from './theory.js';

// Clockwise from the top: each key is a 5th above the one before it.
const KEYS = ['C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'D♭', 'A♭', 'E♭', 'B♭', 'F'];
const SIGNATURE = ['no sharps or flats', '1 sharp', '2 sharps', '3 sharps', '4 sharps', '5 sharps', '6 sharps', '5 flats', '4 flats', '3 flats', '2 flats', '1 flat'];
const MISSING = [1, 3, 6, 8, 10]; // semitones above the keynote that are not in a major scale

function build(key, slot) {
  const names = spellMajor(key);
  const tonic = pcOf(key);
  const scale = names.map((name) => ({ name, pc: pcOf(name) }));
  const accidentals = names.filter((n) => n.length > 1);
  const triad = (degree) => [0, 2, 4].map((k) => scale[(degree + k) % 7]);
  const chords = [
    [0, 'I'],
    [3, 'IV'],
    [4, 'V'],
    [0, 'I'],
  ].map(([degree, numeral]) => {
    const notes = triad(degree);
    return { label: notes[0].name, numeral, pcs: notes.map((n) => n.pc), spell: notes.map((n) => n.name).join(' ') };
  });
  const id = key;
  const name = `${key} major`;
  const spelled = [...names, names[0]].join(' ');
  const black = accidentals.length ? `${accidentals.join(', ')}` : '';
  const drill = (kind, rounds) => ({ kind, tonic, scale, chords, rounds });

  const region = {
    id,
    name,
    slot,
    tonic,
    names,
    scale,
    chords,
    flats: names.some((n) => n.includes('♭')),
    signature: SIGNATURE[slot],
    accidentals,
    about: accidentals.length ? `${SIGNATURE[slot]}: ${black}` : 'All white keys',
  };

  // Keep everything between C3 and C5 so a 25-key controller reaches it.
  const base = `${key}3`;
  const spire = compile({
    id: `${id}:spire`, world: 1, region: id, title: 'The Stair in the Mist', concept: `${name} from memory`,
    base, flats: region.flats, stones: [0, 12], mist: { real: [2, 4, 5, 7, 9, 11], fake: MISSING }, verbs: [1, 2],
    solution: '2 2 m2 2 2 2 m2', drone: key, listen: true,
    intro: [
      `Mist hides the stair. Only the notes of <b>${name}</b> are stone: ${spelled}.`,
      'Play each note to leap to it, in any octave, or climb with <kbd>2</kbd> (whole step) and <kbd>m</kbd><kbd>2</kbd> (half step).',
      'Press <kbd>r</kbd> to hear the scale.',
    ],
    tips: [`${name}: ${spelled}.`, 'Whole, whole, half, whole, whole, whole, half.'],
    outro: `${spelled}. ${accidentals.length ? `${SIGNATURE[slot][0].toUpperCase()}${SIGNATURE[slot].slice(1)}: ${black}.` : 'No black keys at all.'}`,
  });
  // Names for every semitone above the keynote, so messages spell the key correctly.
  spire.names = Object.fromEntries(scale.map((n) => [n.pc, n.name]));

  region.activities = [
    {
      id: `${id}:find`, kind: 'find', title: 'Find the Note', concept: `Where each note of ${name} lives`, drill: drill('find', 8),
      intro: [`A note of <b>${name}</b> is named. Play it, in any octave. The notes you find make a tune: listen for it at the end.`, accidentals.length ? `This key has ${SIGNATURE[slot]}: ${black}.` : 'C major is the white keys, and nothing else.'],
      tips: [`${name}: ${spelled}.`, 'Any octave counts.'],
      outro: `That tune used all seven notes of ${name}, and came home to ${key}: ${names.join(' ')}.`,
    },
    {
      id: `${id}:run`, kind: 'run', title: 'Scale Run', concept: `${name}, up and back down`, drill: drill('run', 15),
      intro: [`Play the <b>${name}</b> scale from ${key} up to the next ${key}, then back down.`, 'Nothing is named this time. A wrong note costs a miss, and a step: play the note before it again.'],
      tips: ['Whole, whole, half, whole, whole, whole, half.', `Start on any ${key}. The notes count in any octave.`],
      outro: `${spelled}, and home again. The half steps sit between notes 3 and 4, and between 7 and 8.`,
    },
    {
      id: `${id}:chord`, kind: 'chord', title: 'Three Chords', concept: `The I, IV and V chords of ${name}`, drill: drill('chord', 4),
      intro: [
        `Every key has three main chords, built on its 1st, 4th and 5th notes. In ${name} they are <b>${chords[0].label}</b>, <b>${chords[1].label}</b> and <b>${chords[2].label}</b>.`,
        'Hold all three notes of the chord together. Any octave, any order.',
      ],
      tips: chords.slice(0, 3).map((c) => `${c.numeral} = ${c.label}: ${c.spell}`),
      outro: `${chords[0].label}, ${chords[1].label}, ${chords[2].label}, ${chords[0].label}: one, four, five, one. Thousands of songs are only this.`,
    },
    {
      id: `${id}:ear`, kind: 'ear', title: 'Play It Back', concept: `Hearing the notes of ${name}`, drill: drill('ear', 6),
      intro: [`You hear ${key}, then another note of ${name}. Play the second note.`, 'Press <kbd>r</kbd> to hear it again. Sing it first if that helps.'],
      tips: [`The first note is always ${key}.`, '<kbd>r</kbd> plays it again.'],
      outro: 'Hearing a note against its keynote is how you start to play by ear.',
    },
    { id: `${id}:spire`, kind: 'spire', title: spire.title, concept: spire.concept, level: spire },
  ];
  return region;
}

export const REGIONS = KEYS.map(build);
export const regionById = (id) => REGIONS.find((r) => r.id === id);
export const regionByPc = (pc) => REGIONS.find((r) => r.tonic === mod12(pc));
export const activityById = (id) => REGIONS.flatMap((r) => r.activities).find((a) => a.id === id);
export const neighbours = (region) => [REGIONS[(region.slot + 1) % 12], REGIONS[(region.slot + 11) % 12]];

export const isCleared = (region, stars) => region.activities.every((a) => stars[a.id] > 0);
// One road into each key, from its neighbour nearer C: G, D … F♯ from the
// sharp side, F, B♭ … D♭ from the flat side. The two roads meet between F♯
// and D♭. C has none. js/progression.js lists the same roads.
export const roadInto = (region) => (region.slot === 0 ? null : REGIONS[region.slot <= 6 ? region.slot - 1 : (region.slot + 1) % 12]);
// C is always open; any other key opens once the key its road comes from is cleared.
export const isOpen = (region, stars, all = false) => all || region.id === 'C' || isCleared(roadInto(region), stars);
// The lowest keynote at or above C3: where a region's spire and scale run sit.
export const homeMidi = (region) => midiOf('C3') + region.tonic;
