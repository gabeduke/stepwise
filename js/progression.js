// The game as data: the moves you walk with, the spells you cast, the tiles
// in the world that answer them, and the challenges that need some of these
// and grant others. Pure: no DOM, no world file. tests/progression.test.js
// checks that the whole chain can be played in order and that the C village
// agrees with it.
//
// Words used here:
// - A key is anything a challenge can need: a move, a spell, a star (one
//   game won in one key) or a way (a road into a key). Every key is a
//   starting key or is granted by exactly one challenge, and every key is
//   needed by at least one.
// - A challenge's `needs` are the fewest keys that get you to it and through
//   it, and the test proves that against the world file for every challenge
//   that has a place there (`at`).
// - `status: 'proposed'` marks an entry not agreed yet. On an entry that has
//   shipped, `proposed` names the part of it that is not agreed. `note` says
//   more. isProposed() finds both. The chain as drafted was agreed on #14;
//   what is still open is marked.
// - The world is built only up to the frontier: the first challenge, in this
//   list's order, with no place in the world file.

import { SCALE_STEPS, mod12 } from './theory.js';
import { REGIONS } from './regions.js';

// ── moves ──
// A move is how far you go along the scale, counted in scale steps: a 3rd
// skips one note, a 5th skips three. On the village map a step is east or
// west, a 3rd north or south, a 5th two north or south over a gap.
export const MOVES = [
  { id: 'move:step', world: 'step', degrees: 1, name: 'a step', map: 'east or west' },
  { id: 'move:3rd', world: '3rd', degrees: 2, name: 'a 3rd', map: 'north or south' },
  { id: 'move:5th', world: '5th', degrees: 4, name: 'a 5th (the leap)', map: 'two north or south, over water or a gap' },
  {
    id: 'move:7th', degrees: 6, name: 'a 7th', map: null,
    note: 'Granted in A, at a ledge. Where a 7th lies on the map is still open: a 7th up is a step down in another octave, so it waits for moving by real keys.',
  },
];

// ── spells ──
// A spell is chords played in order. One chord is the simplest spell, and
// today's chord gates ask for one. Numerals are counted in the key you are in,
// and every chord here is built from that key's own scale: a spell never asks
// for a black key the player has not met in that key's village. (So ii and vi
// add none: D-F-A and A-C-E in C, A-C-E and E-G-B in G.)
//
// vii° is here for the world's things (js/spells.js): the diminished chord,
// B-D-F in C, white keys like the rest. No spell in the chain asks for it yet.
export const CHORDS = { I: [0, 2, 4], ii: [1, 3, 5], iii: [2, 4, 6], IV: [3, 5, 0], V: [4, 6, 1], vi: [5, 0, 2], 'vii°': [6, 1, 3] };
export const SPELLS = [
  { id: 'spell:I', chords: ['I'], name: 'the I chord' },
  { id: 'spell:IV', chords: ['IV'], name: 'the IV chord' },
  { id: 'spell:V', chords: ['V'], name: 'the V chord' },
  { id: 'spell:ii', chords: ['ii'], name: 'the ii chord' },
  { id: 'spell:vi', chords: ['vi'], name: 'the vi chord' },
  { id: 'spell:sleep', chords: ['I', 'vi'], name: 'Sleep', mood: 'moody', note: 'I falling to vi: home turns dim.' },
  { id: 'spell:fog', chords: ['vi', 'ii'], name: 'Fog', mood: 'moody', note: 'vi sinking to ii: one minor chord into another, and the gloom deepens.' },
  { id: 'spell:lightning', chords: ['V', 'I'], name: 'Lightning', mood: 'tense, resolving', note: 'V resolving to I: the tension breaks.' },
];

// ── world tiles that answer a move or a spell ──
export const TILES = [
  { id: 'chord-gate', answers: ['spell:I', 'spell:IV', 'spell:V', 'spell:ii', 'spell:vi'], name: 'a gate that opens to a chord held beside it', note: 'Only I, IV and V gates are built; the ii gate comes with G.' },
  { id: 'star-gate', answers: ['star'], name: 'a gate that opens once enough games in the village are won' },
  { id: 'water', answers: ['move:5th'], name: 'water, crossed by leaping' },
  { id: 'sleeper', answers: ['spell:sleep'], name: 'a watchman who turns you back until he sleeps' },
  { id: 'thicket', answers: ['spell:lightning'], name: 'a thicket that lightning burns away' },
  { id: 'lookout', answers: ['spell:fog'], name: 'a lookout whose guard turns you back until fog hides you' },
  { id: 'ledge', answers: ['move:7th'], name: 'a ledge only a 7th reaches' },
];

// You start with steps alone. The Meadow, the opening area before C, teaches
// the 3rd, and the first door in C (Find the Note, a 3rd north of the road)
// needs both.
export const STARTING = {
  keys: ['move:step'],
  status: 'proposed',
  note: 'Agreed on #14 was steps and 3rds. With the Meadow built, the 3rd is taught there instead, so only steps are given.',
};
export const START = STARTING.keys;

// The keyboard range every move must fit, with one octave reset: two octaves.
// A MIDI keyboard may have 4, the piano on screen has 2, the computer's A row
// about 1, where the reset cannot help.
export const RANGE = { lo: 48, hi: 72, name: 'two octaves, C3 to C5' };

export const isProposed = (x) => x.status === 'proposed' || !!x.proposed;

// ── challenges ──
const GAMES = [
  ['find', 'Find the Note'],
  ['run', 'Scale Run'],
  ['chord', 'Three Chords'],
  ['ear', 'Play It Back'],
  ['spire', 'The Stair in the Mist'],
];
export const star = (key, game) => `star:${key}:${game}`;
export const stars = (key) => GAMES.map(([g]) => star(key, g));
export const way = (key) => `way:${key}`;

// Out from C both ways round the circle of fifths: G, D, A … and F, B♭, E♭ ….
const KEYS = REGIONS.map((r) => r.id);
const CLOCKWISE = KEYS.slice(1, 7); // G D A E B F♯
const ANTICLOCKWISE = KEYS.slice(7).reverse(); // F B♭ E♭ A♭ D♭

// The C village, as built in world/stepwise.ldtk. `at` picks out its place
// there: a door by its game, a gate by its chord or its count of stars, an
// exit by where it leads, a villager by what they say.
// The Meadow, the opening area before the village (place C:Meadow). East is a
// step up; a villager teaches the 3rd and the path drops down the hill by
// them; a long stair of 3rds down needs the octave reset on a small keyboard;
// two 3rds north lead out to the road into the village.
const MEADOW = [
  {
    id: 'C:meadow-3rd', kind: 'lesson', title: 'The hill path', needs: ['move:step'], grants: ['move:3rd'], at: { says: 'drops down the hill by 3rds' },
    status: 'proposed', note: 'The first lesson of the game, at the end of a lane walked by steps alone.',
  },
  {
    id: 'C:meadow-road', kind: 'path', title: 'The road into C', needs: ['move:step', 'move:3rd'], grants: [], at: { exit: 'C' },
    status: 'proposed', note: 'Down the hill by 3rds, back along it by steps, and up by 3rds to the road.',
  },
].map((c) => ({ ...c, village: 'C', place: 'C:Meadow' }));

const C = [
  { id: 'C:find', kind: 'game', title: 'Find the Note', needs: ['move:step', 'move:3rd'], grants: [star('C', 'find')], at: { door: 'find' } },
  {
    id: 'C:jetty', kind: 'lesson', title: 'The jetty', needs: ['move:step', 'move:3rd'], grants: ['move:5th'], at: { says: 'you can leap it' },
    note: 'The villager on the jetty teaches it: until then a stone a leap away is not a way out.',
  },
  { id: 'C:run', kind: 'game', title: 'Scale Run', needs: ['move:step', 'move:3rd', 'move:5th'], grants: [star('C', 'run')], at: { door: 'run' }, tile: 'water' },
  {
    id: 'C:gate', kind: 'gate', title: 'The first star gate', needs: ['move:step', { count: 1, of: stars('C') }], grants: [], at: { gate: 'stars', needs: 1 }, tile: 'star-gate',
    note: 'On the road east of the start. Any one of the five C stars opens it; taking it away means holding none. The chord house and every chord gate are behind it.',
  },
  {
    id: 'C:chord', kind: 'game', title: 'Three Chords', needs: ['move:step', 'move:3rd', { count: 1, of: stars('C') }], grants: [star('C', 'chord'), 'spell:I', 'spell:IV', 'spell:V'], at: { door: 'chord' },
    note: 'Every chord gate is behind the first star gate with it, so none is met before the house that teaches its chord. Nothing yet stops a player who knows a chord opening a gate before winning here: that waits for spells locked until taught, as moves are.',
  },
  { id: 'C:gate-IV', kind: 'gate', title: 'The IV gate', needs: ['move:step', 'move:3rd', { count: 1, of: stars('C') }, 'spell:IV'], grants: [], at: { gate: 'IV' }, tile: 'chord-gate' },
  { id: 'C:ear', kind: 'game', title: 'Play It Back', needs: ['move:step', 'move:3rd', { count: 1, of: stars('C') }, 'spell:IV'], grants: [star('C', 'ear')], at: { door: 'ear' } },
  { id: 'C:gate-I', kind: 'gate', title: 'The I gate', needs: ['move:step', 'move:3rd', { count: 1, of: stars('C') }, 'spell:I'], grants: [], at: { gate: 'I' }, tile: 'chord-gate' },
  { id: 'C:gate-V', kind: 'gate', title: 'The V gate', needs: ['move:step', 'move:3rd', { count: 1, of: stars('C') }, 'spell:I', 'spell:V'], grants: [], at: { gate: 'V' }, tile: 'chord-gate' },
  { id: 'C:spire', kind: 'game', title: 'The Stair in the Mist', needs: ['move:step', 'move:3rd', { count: 1, of: stars('C') }, 'spell:I', 'spell:V'], grants: [star('C', 'spire')], at: { door: 'spire' } },
  { id: 'C:road-G', kind: 'road', title: 'The road to G', needs: ['move:step', ...stars('C')], grants: [way('G')], at: [{ gate: 'stars', needs: 5, beside: { exit: 'G' } }, { exit: 'G' }], tile: 'star-gate' },
  { id: 'C:road-F', kind: 'road', title: 'The road to F', needs: ['move:step', ...stars('C')], grants: [way('F')], at: [{ gate: 'stars', needs: 5, beside: { exit: 'F' } }, { exit: 'F' }], tile: 'star-gate' },
].map((c) => ({ ...c, village: 'C' }));

// Each other key: its five games, played from the map today, and the road on
// to the next key round the circle.
function keyGames(key) {
  return GAMES.map(([game, title]) => ({ id: `${key}:${game}`, kind: 'game', title, village: key, needs: [way(key)], grants: [star(key, game)] }));
}
function road(from, to, extra = [], more = {}) {
  return {
    id: `${from}:road-${to}`, kind: 'road', title: `The road to ${to}`, village: from, needs: [...stars(from), ...extra], grants: [way(to)],
    note: 'One road into each key, from the side nearer C: regions.js opens the map the same way.',
    ...more,
  };
}

// What each village adds on top of its games: one new idea each, as on #11.
const NEW = {
  G: [
    { id: 'G:two-chords', kind: 'game', title: 'Two Minor Chords', village: 'G', needs: [way('G')], grants: ['spell:ii', 'spell:vi'] },
    { id: 'G:gate-ii', kind: 'gate', title: 'The ii gate', village: 'G', needs: [way('G'), 'spell:ii'], grants: [], tile: 'chord-gate' },
    { id: 'G:sleep', kind: 'lesson', title: 'The lullaby', village: 'G', needs: [way('G'), 'spell:ii', 'spell:I', 'spell:vi'], grants: ['spell:sleep'], note: 'Taught behind the ii gate.' },
  ],
  D: [{ id: 'D:lightning', kind: 'lesson', title: 'The storm', village: 'D', needs: [way('D'), 'spell:V', 'spell:I'], grants: ['spell:lightning'] }],
  A: [{ id: 'A:ledge', kind: 'lesson', title: 'The ledge', village: 'A', needs: [way('A')], grants: ['move:7th'] }],
  E: [{ id: 'E:fog', kind: 'lesson', title: 'The fog', village: 'E', needs: [way('E'), 'spell:vi', 'spell:ii'], grants: ['spell:fog'] }],
};
// The lock on each road out, if it has more than five stars.
const LOCK = {
  G: { extra: ['spell:sleep'], tile: 'sleeper' },
  D: { extra: ['spell:lightning'], tile: 'thicket' },
  A: { extra: ['move:7th'], tile: 'ledge' },
  E: { extra: ['spell:fog'], tile: 'lookout' },
};

function side(keys) {
  const out = [];
  keys.forEach((key, i) => {
    out.push(...keyGames(key), ...(NEW[key] ?? []));
    const next = keys[i + 1];
    if (!next) return;
    const lock = LOCK[key];
    out.push(lock ? road(key, next, lock.extra, { tile: lock.tile }) : road(key, next));
  });
  return out;
}

export const CHALLENGES = [
  ...MEADOW,
  ...C,
  ...side(CLOCKWISE),
  ...side(ANTICLOCKWISE),
  {
    id: 'circle', kind: 'finale', title: 'The circle closes', village: null, needs: [...stars(CLOCKWISE.at(-1)), ...stars(ANTICLOCKWISE.at(-1))], grants: [],
    note: 'F♯ and D♭ are the same notes: the two roads meet.',
  },
];

export const MODEL = { start: START, range: RANGE, moves: MOVES, spells: SPELLS, tiles: TILES, challenges: CHALLENGES };

// ── reading needs ──
// A need is a key, or { count, of: [keys] }: any `count` of them.
export const needKeys = (need) => (typeof need === 'string' ? [need] : need.of);
export const describeNeed = (need) => (typeof need === 'string' ? need : `${need.count} of ${need.of.join(', ')}`);
export const meets = (held, need) => (typeof need === 'string' ? held.has(need) : need.of.filter((k) => held.has(k)).length >= need.count);
// The fewest keys that satisfy these needs: a count takes the first of its list.
export const fewest = (needs) => new Set(needs.flatMap((n) => (typeof n === 'string' ? [n] : n.of.slice(0, n.count))));
// The keys held just before each challenge, playing the list in order.
export function heldBefore(model = MODEL) {
  const held = new Set(model.start);
  return model.challenges.map((c) => {
    const before = new Set(held);
    for (const k of c.grants) held.add(k);
    return before;
  });
}

// ── checks ──
// What is wrong with the model, as sentences. Empty means it can be played
// through in the order listed.
export function check(model = MODEL) {
  const out = [];
  const { challenges } = model;
  const ids = new Set();
  for (const c of challenges) {
    if (ids.has(c.id)) out.push(`Two challenges are called ${c.id}.`);
    ids.add(c.id);
  }

  // Every key is a starting key or is granted exactly once.
  const grantedBy = new Map();
  for (const c of challenges) {
    for (const k of c.grants) {
      if (model.start.includes(k)) out.push(`${c.id} grants ${k}, which the player starts with.`);
      else if (grantedBy.has(k)) out.push(`${k} is granted twice, by ${grantedBy.get(k)} and ${c.id}.`);
      else grantedBy.set(k, c.id);
    }
  }
  const keys = new Set([...model.start, ...grantedBy.keys()]);
  const needed = new Set(challenges.flatMap((c) => c.needs.flatMap(needKeys)));
  for (const c of challenges) {
    for (const k of c.needs.flatMap(needKeys)) if (!keys.has(k)) out.push(`${c.id} needs ${k}, which nothing grants.`);
  }
  for (const k of keys) if (!needed.has(k)) out.push(`${k} is never needed.`);
  for (const m of model.moves) if (!keys.has(m.id)) out.push(`The move ${m.id} is never granted.`);
  for (const s of model.spells) {
    if (!keys.has(s.id)) out.push(`The spell ${s.id} is never granted.`);
    for (const ch of s.chords) if (!CHORDS[ch]) out.push(`The spell ${s.id} uses ${ch}, which is not a chord of the key.`);
  }
  for (const k of keys) {
    const known = k.startsWith('star:') || k.startsWith('way:') || model.moves.some((m) => m.id === k) || model.spells.some((s) => s.id === k);
    if (!known) out.push(`${k} is not a move, a spell, a star or a way.`);
  }

  // Tiles answer known keys, and every spell has a tile that answers it.
  const tiles = new Map(model.tiles.map((t) => [t.id, t]));
  for (const t of model.tiles) {
    for (const k of t.answers) if (k !== 'star' && !keys.has(k)) out.push(`The ${t.id} tile answers ${k}, which nothing grants.`);
  }
  for (const s of model.spells) if (!model.tiles.some((t) => t.answers.includes(s.id))) out.push(`No tile in the world answers ${s.id}.`);
  for (const c of challenges) {
    if (!c.tile) continue;
    const t = tiles.get(c.tile);
    if (!t) out.push(`${c.id} stands on an unknown tile, ${c.tile}.`);
    else {
      const wants = c.needs.flatMap(needKeys);
      const answered = t.answers.some((k) => (k === 'star' ? wants.some((x) => x.startsWith('star:')) : wants.includes(k)));
      if (!answered) out.push(`${c.id} stands on a ${c.tile}, but needs nothing it answers.`);
    }
  }

  // Played in the order listed, each challenge's needs are already held.
  const before = heldBefore(model);
  challenges.forEach((c, i) => {
    const missing = c.needs.filter((n) => !meets(before[i], n));
    if (missing.length) out.push(`${c.id} comes before ${missing.map(describeNeed).join(' and ')}.`);
  });

  // And in no order at all can these be beaten: a cycle, or a need never met.
  const held = new Set(model.start);
  const left = new Set(challenges);
  for (let moved = true; moved; ) {
    moved = false;
    for (const c of left) {
      if (!c.needs.every((n) => meets(held, n))) continue;
      for (const k of c.grants) held.add(k);
      left.delete(c);
      moved = true;
    }
  }
  for (const c of left) out.push(`${c.id} can never be beaten: it waits on ${c.needs.filter((n) => !meets(held, n)).map(describeNeed).join(' and ')}.`);
  return out;
}

// The first challenge with no place in the world, and what is wrong with the
// order around it: everything before it is placed, nothing after it is.
// placed(c): whether the world file holds c.
export function frontier(model, placed) {
  const i = model.challenges.findIndex((c) => !placed(c));
  const problems = [];
  if (i < 0) return { next: null, problems };
  model.challenges.forEach((c, j) => {
    if (j > i && placed(c)) problems.push(`${c.id} is in the world, but ${model.challenges[i].id} comes before it and is not.`);
  });
  return { next: model.challenges[i], index: i, problems };
}

// ── range ──
// Every move, up and down from every note of every key in [lo, hi], can be
// played there, or after one octave reset: the note you stand on, played in
// another octave, moves your hand and not you.
export function rangeProblems(moves, { lo, hi }) {
  const offsets = [0];
  for (const s of SCALE_STEPS.major) offsets.push(offsets.at(-1) + s);
  // Semitones from scale degree d, n scale steps up.
  const up = (d, n) => offsets[(d + n) % 7] + 12 * Math.floor((d + n) / 7) - offsets[d];
  const fits = (m) => m >= lo && m <= hi;
  const out = [];
  for (const move of moves) {
    let bad = null;
    for (const r of REGIONS) {
      for (let m = lo; m <= hi && !bad; m++) {
        const d = offsets.indexOf(mod12(m - r.tonic));
        if (d < 0 || d > 6) continue;
        for (const [dir, semis] of [['up', up(d, move.degrees)], ['down', -up((d - move.degrees + 7 * 4) % 7, move.degrees)]]) {
          if (fits(m + semis)) continue;
          const reset = [];
          for (let o = m - 48; o <= m + 48; o += 12) if (o !== m && fits(o) && fits(o + semis)) reset.push(o);
          if (!reset.length) {
            bad = `${move.name} ${dir} from MIDI ${m} (in ${r.id}) cannot be played between ${lo} and ${hi}, even after an octave reset.`;
            break;
          }
        }
      }
    }
    if (bad) out.push(bad);
  }
  return out;
}
