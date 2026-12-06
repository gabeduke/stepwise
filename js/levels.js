// Levels as data. Index n of a spire is n semitones above its base note.
//
//   stones   visible stones you can stand on
//   mist     hidden stones: `real` hold, `fake` dissolve; `labels` shows note names
//   echoes   an echo stone sings one of `options`; a hidden stone waits at each,
//            and only the sung one is real (re-rolled every attempt)
//   gates    shut until you land on the chord's notes in order; `before` is the
//            first index the gate blocks
//   verbs    interval sizes (in semitones) that work here
//   solution the intended route, as the keys you press ('-' means descend)

import { midiOf, mod12, parseChord, pcName, scaleOffsets } from './theory.js';

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k);
const without = (all, drop) => all.filter((n) => !drop.includes(n));

const STEPS = [1, 2];
const THIRDS = [1, 2, 3, 4];
const PERFECT = [1, 2, 3, 4, 5, 7];
const OCTAVE = [1, 2, 3, 4, 5, 7, 12];
const ALL = [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12];

export const WORLDS = [
  { id: 1, name: 'Spire of Steps', about: 'Half steps, whole steps and the scales they build', sky: ['#1b2a4a', '#f0a868'], accent: '#ffcf70' },
  { id: 2, name: 'Spire of Thirds', about: 'Major and minor thirds, triads, and your ear', sky: ['#14323a', '#7fd6c2'], accent: '#7ff0d0' },
  { id: 3, name: 'Spire of Perfect Leaps', about: 'Fourths, fifths, octaves and seventh chords', sky: ['#2a1b4a', '#e58fb8'], accent: '#ffa0d0' },
  { id: 4, name: 'Spire of Keys', about: 'Wide leaps, chords by number, and the finale', sky: ['#0d1024', '#6f8cff'], accent: '#9db4ff' },
];

const SPECS = [
  // ───────────────────────────── World 1: steps ─────────────────────────────
  {
    id: '1-1', world: 1, title: 'Whole Steps', concept: 'The major 2nd',
    base: 'C4', stones: [0, 2, 4, 6, 8, 10, 12], verbs: [2], fresh: [2],
    solution: '2 2 2 2 2 2', drone: 'C',
    intro: [
      'The spires have gone quiet. Each stone on the stair is one <b>semitone</b>, the smallest step in Western music, and it rings when you land on it.',
      'You cannot walk here. You move by <b>interval</b>. Press <kbd>2</kbd> to climb a <b>2nd</b>: a whole step, two semitones, so you clear one slot and land on the next.',
      'Reach the beacon at the top.',
    ],
    tips: ['<kbd>2</kbd> climbs a whole step (a major 2nd): two semitones.', 'Empty slots are drawn as outlines so you can count them.'],
    outro: 'A whole step is two semitones. Six of them in a row bring you back to the note you started on, one octave up.',
  },
  {
    id: '1-2', world: 1, title: 'Half Steps', concept: 'The minor 2nd, and C major',
    base: 'C4', stones: [0, 2, 4, 5, 7, 9, 11, 12], verbs: STEPS, fresh: [1],
    solution: '2 2 m2 2 2 2 m2', drone: 'C',
    intro: [
      'Some stones here sit right next to each other. A whole step would overshoot.',
      'Press <kbd>m</kbd> then <kbd>2</kbd> for a <b>minor 2nd</b>: a half step, one semitone. <kbd>m</kbd> means "minor", the smaller version of the interval that follows.',
      'These stones are C D E F G A B C. Watch the pattern your feet make.',
    ],
    tips: ['<kbd>2</kbd> whole step. <kbd>m</kbd><kbd>2</kbd> half step.', 'Count the slots to the next stone before you leap.'],
    outro: 'Whole, whole, half, whole, whole, whole, half. That pattern is the major scale. You just walked C major.',
  },
  {
    id: '1-3', world: 1, title: 'The Way Down', concept: 'Descending intervals',
    base: 'F4', flats: true, stones: [0, 2, 4, 5, 7, 9, 11, 12], start: 12, goal: 0, verbs: STEPS,
    solution: '-m2 -2 -2 -2 -m2 -2 -2', drone: 'F',
    intro: [
      'This time you start at the top. Hold <kbd>Shift</kbd> with any interval to go <b>down</b> instead of up. (Or tap <kbd>-</kbd> first.)',
      'The stones are F major: F G A B♭ C D E F. Going down, the pattern runs backwards.',
    ],
    tips: ['<kbd>Shift</kbd>+<kbd>2</kbd> down a whole step. <kbd>m</kbd> then <kbd>Shift</kbd>+<kbd>2</kbd> down a half step.', 'Or tap <kbd>-</kbd> first to flip any interval downwards.'],
    outro: 'An interval is a distance, so it works in both directions. F major needs B♭ to keep the whole-whole-half pattern.',
  },
  {
    id: '1-4', world: 1, title: 'Mist', concept: 'G major from the pattern alone',
    base: 'G3', stones: [0, 12], mist: { real: [2, 4, 5, 7, 9, 11], fake: [1, 3, 6, 8, 10] }, verbs: STEPS,
    solution: '2 2 m2 2 2 2 m2', drone: 'G', listen: true,
    intro: [
      'Mist hides the stair. Every slot shimmers, but only some are stone. Land on a false one and you fall.',
      'This spire is tuned to <b>G major</b>, and every major scale is built the same way: <b>whole, whole, half, whole, whole, whole, half</b>.',
      'Trust the pattern. Press <kbd>r</kbd> to hear the scale you are looking for.',
    ],
    tips: ['Major scale: W W H W W W H.', '<kbd>r</kbd> plays the scale.'],
    outro: 'The pattern, not the note names, is what makes a major scale. Start it on G and you get G A B C D E F♯ G.',
  },
  {
    id: '1-5', world: 1, title: 'The Minor Stair', concept: 'The natural minor scale',
    base: 'A3', stones: [0, 2, 3, 5, 7, 8, 10, 12], verbs: STEPS,
    solution: '2 m2 2 2 m2 2 2', drone: 'A', minor: true,
    intro: [
      'The same white notes as C major, but starting on A. Listen to how different it feels.',
      'This is the <b>natural minor</b> scale. Notice where the half steps fall now.',
    ],
    tips: ['Find the two half steps.', 'Natural minor: W H W W H W W.'],
    outro: 'Whole, half, whole, whole, half, whole, whole. The half steps moved, and the mood moved with them.',
  },
  {
    id: '1-6', world: 1, title: 'Two Moods', concept: 'Major, then minor, in the mist',
    base: 'E3', stones: [0, 12, 24],
    mist: { real: [2, 4, 5, 7, 9, 11, 14, 15, 17, 19, 20, 22], fake: [1, 3, 6, 8, 10, 13, 16, 18, 21, 23] },
    verbs: STEPS, solution: '2 2 m2 2 2 2 m2 2 m2 2 2 m2 2 2', drone: 'E',
    intro: [
      'Two turns of mist. The first octave is <b>E major</b>. At the landing halfway, the spire turns to <b>E minor</b>.',
      'Major: W W H W W W H. Natural minor: W H W W H W W.',
    ],
    tips: ['First turn E major: W W H W W W H.', 'Second turn E minor: W H W W H W W.'],
    outro: 'Same starting note, two different scales. Major and minor differ in their 3rd, 6th and 7th notes.',
  },

  // ───────────────────────────── World 2: thirds ────────────────────────────
  {
    id: '2-1', world: 2, title: 'Thirds', concept: 'Major and minor 3rds',
    base: 'C4', stones: [0, 4, 7, 11, 12], verbs: THIRDS, fresh: [4, 3],
    solution: '3 m3 3 m2', drone: 'C',
    intro: [
      'The stones are further apart now. Press <kbd>3</kbd> for a <b>major 3rd</b>: four semitones. Press <kbd>m</kbd><kbd>3</kbd> for a <b>minor 3rd</b>: three semitones.',
      'It is called a 3rd because it spans three letter names: C to E is C, D, E.',
    ],
    tips: ['<kbd>3</kbd> major 3rd, 4 semitones.', '<kbd>m</kbd><kbd>3</kbd> minor 3rd, 3 semitones.'],
    outro: 'C to E is a major 3rd, E to G a minor 3rd, G to B a major 3rd. Stacked 3rds are how chords are built.',
  },
  {
    id: '2-2', world: 2, title: 'The Chord Gate', concept: 'The major triad',
    base: 'C4', stones: [0, 4, 7, 9, 12], gates: [{ before: 8, chord: 'C' }], verbs: THIRDS,
    solution: '3 m3 2 m3', drone: 'C',
    intro: [
      'A gate carved with a chord name bars the stair. It opens when you land on the chord\'s notes in order: <b>root, 3rd, 5th</b>.',
      'A <b>major triad</b> is a major 3rd with a minor 3rd on top. The stone you start on counts.',
    ],
    tips: ['Major triad: root, up a major 3rd, up a minor 3rd.', 'C major is C, E, G.'],
    outro: 'Major 3rd, then minor 3rd: a major triad. C E G.',
  },
  {
    id: '2-3', world: 2, title: 'Minor Gates', concept: 'The minor triad',
    base: 'A3', stones: [0, 3, 7, 8, 12, 15, 19], gates: [{ before: 8, chord: 'Am' }, { before: 16, chord: 'F' }], verbs: THIRDS,
    solution: 'm3 3 m2 3 m3 3', drone: 'A', minor: true,
    intro: [
      'Two gates. The first is <b>A minor</b>. A minor triad flips the stack: the <b>minor 3rd goes on the bottom</b> and the major 3rd on top.',
      'The second is F major. You will need to find its root first.',
    ],
    tips: ['Minor triad: root, up a minor 3rd, up a major 3rd.', 'Major triad: major 3rd first, then minor 3rd.'],
    outro: 'Both triads span the same distance, root to 5th. Only the middle note moves, by one semitone, and it changes everything.',
  },
  {
    id: '2-4', world: 2, title: 'Echo Stones', concept: 'Hearing 2nds and 3rds',
    base: 'D4', stones: [0, 5, 11, 17, 23],
    echoes: [{ at: 0, options: [1, 2] }, { at: 5, options: [3, 4] }, { at: 11, options: [3, 4] }, { at: 17, options: [3, 4] }],
    verbs: THIRDS, par: 8, drone: null,
    intro: [
      'An <b>echo stone</b> sings two notes: the one you stand on, then the one you should leap to. Hidden stones wait at each possible answer, but only the sung one is real.',
      'Nothing here can be counted. You have to <b>hear</b> the interval. Press <kbd>r</kbd> to hear it again as often as you like.',
      'A minor 3rd sounds darker, a major 3rd brighter. The answers change every time you play.',
    ],
    tips: ['<kbd>r</kbd> replays the echo. It costs nothing.', 'Major 3rd: bright. Minor 3rd: dark. Half step: tight. Whole step: open.'],
    outro: 'You can now tell a major 3rd from a minor 3rd by ear. That one skill is most of hearing major from minor chords.',
  },

  // ───────────────────────── World 3: perfect intervals ─────────────────────
  {
    id: '3-1', world: 3, title: 'Fourths and Fifths', concept: 'The perfect 4th and 5th',
    base: 'C3', stones: [0, 7, 12, 19, 24], verbs: PERFECT, fresh: [7, 5],
    solution: '5 4 5 4', drone: 'C',
    intro: [
      'Press <kbd>5</kbd> for a <b>perfect 5th</b>: seven semitones. Press <kbd>4</kbd> for a <b>perfect 4th</b>: five semitones.',
      'They are called perfect because they have no major or minor version. <kbd>m</kbd> does nothing for them.',
    ],
    tips: ['<kbd>5</kbd> perfect 5th, 7 semitones.', '<kbd>4</kbd> perfect 4th, 5 semitones.'],
    outro: 'A 5th plus a 4th is exactly an octave: C up to G, G up to C. That is why you keep landing above where you began.',
  },
  {
    id: '3-2', world: 3, title: 'The Octave', concept: 'Same note, one turn higher',
    base: 'C3', stones: [0, 5, 9, 12, 24, 31], gates: [{ before: 13, chord: 'F' }], verbs: OCTAVE, fresh: [12],
    solution: '4 3 m3 8 5', drone: 'C',
    intro: [
      'Press <kbd>8</kbd> to leap an <b>octave</b>: twelve semitones, straight up to the same note one turn higher.',
      'The spire is a spiral for this reason. Every note stands directly above its lower self.',
      'The gate wants F major. Find F first.',
    ],
    tips: ['<kbd>8</kbd> octave: one full turn.', 'F major is F, A, C.'],
    outro: 'An octave doubles the frequency, and the ear hears it as the same note. Twelve semitones make one turn of the spire.',
  },
  {
    id: '3-3', world: 3, title: 'Circle of Fifths', concept: 'All twelve notes by 5ths',
    base: 'C3', flats: true, stones: [0, 7, 14, 9, 16, 11, 18, 13, 20, 15, 22, 17, 24], verbs: [5, 7],
    solution: '5 5 -4 5 -4 5 -4 5 -4 5 -4 5', drone: null,
    intro: [
      'The wind in this spire carries only perfect leaps: <kbd>4</kbd> and <kbd>5</kbd>.',
      'Keep rising by 5ths, and drop a 4th when you run out of room. <b>Down a 4th lands on the same note as up a 5th</b>, an octave lower.',
      'You will touch all twelve notes exactly once before you reach C again.',
    ],
    tips: ['Up a 5th: <kbd>5</kbd>. Down a 4th: <kbd>Shift</kbd>+<kbd>4</kbd>.', 'Each stone is the 5th of the one before.'],
    outro: 'C G D A E B G♭ D♭ A♭ E♭ B♭ F C. Twelve 5ths visit every note and come home: the circle of fifths.',
  },
  {
    id: '3-4', world: 3, title: 'Open Echoes', concept: 'Hearing 4ths, 5ths and octaves',
    base: 'G3', stones: [0, 9, 23, 32],
    echoes: [{ at: 0, options: [5, 7] }, { at: 9, options: [7, 12] }, { at: 23, options: [4, 7] }],
    verbs: OCTAVE, par: 6, drone: null,
    intro: [
      'More echo stones, with wider answers. A 4th, a 5th and an octave all sound open and hollow, but each has its own size.',
      'Press <kbd>r</kbd> to hear the echo again.',
    ],
    tips: ['<kbd>r</kbd> replays the echo.', 'Octave: the same note again. 5th: wide and steady. 4th: a little closer, leaning forward.'],
    outro: 'Fourths, fifths and octaves are the skeleton that harmony hangs on. Now you can hear them.',
  },
  {
    id: '3-5', world: 3, title: 'Two, Five, One', concept: 'Seventh chords',
    base: 'D3', stones: [0, 3, 7, 10, 17, 21, 24, 27, 34, 38, 41, 45, 46],
    gates: [{ before: 11, chord: 'Dm7' }, { before: 28, chord: 'G7' }, { before: 46, chord: 'Cmaj7' }],
    verbs: OCTAVE, solution: 'm3 3 m3 5 3 m3 m3 5 3 m3 3 m2', drone: null,
    intro: [
      'Stack one more 3rd on a triad and you get a <b>seventh chord</b>: four notes.',
      'Three gates: <b>Dm7</b>, <b>G7</b>, <b>Cmaj7</b>. Each is a different stack of major and minor 3rds. Each root is a 4th above the last: D, G, C. From the top note of one chord, the next root is a 5th up.',
    ],
    tips: ['Dm7: minor, major, minor 3rd.', 'G7: major, minor, minor 3rd.', 'Cmaj7: major, minor, major 3rd.'],
    outro: 'Dm7 to G7 to Cmaj7 is a ii–V–I, the most travelled road in jazz. Three chords, three different stacks of 3rds.',
  },

  // ───────────────────────────── World 4: keys ──────────────────────────────
  {
    id: '4-1', world: 4, title: 'Wide Leaps', concept: '6ths and 7ths',
    base: 'C3', flats: true, stones: [0, 9, 17, 27, 38], verbs: ALL, fresh: [9, 8, 11, 10],
    solution: '6 m6 m7 7', drone: 'C',
    intro: [
      'The last interval keys. <kbd>6</kbd> is a <b>major 6th</b> (9 semitones) and <kbd>7</kbd> a <b>major 7th</b> (11). Put <kbd>m</kbd> in front for the minor versions, one semitone smaller.',
      'Count carefully. These are big.',
    ],
    tips: ['<kbd>6</kbd> = 9 semitones, <kbd>m</kbd><kbd>6</kbd> = 8.', '<kbd>7</kbd> = 11 semitones, <kbd>m</kbd><kbd>7</kbd> = 10.'],
    outro: 'A 6th is a 3rd turned upside down: C up to A is a major 6th, C down to A is a minor 3rd. 7ths mirror 2nds the same way.',
  },
  {
    id: '4-2', world: 4, title: 'One, Four, Five', concept: 'Chords by number in G major',
    base: 'G3', stones: [0, 36],
    mist: { real: [4, 5, 7, 9, 12, 19, 23, 26], fake: without(range(1, 30), [4, 5, 7, 9, 12, 19, 23, 26]), labels: true },
    gates: [{ before: 8, chord: 'G', label: 'I' }, { before: 13, chord: 'C', label: 'IV' }, { before: 27, chord: 'D', label: 'V' }],
    verbs: ALL, solution: '3 m3 -2 3 m3 5 3 m3 m7', drone: 'G',
    intro: [
      'This spire is in <b>G major</b>, and its gates are numbered, not named. <b>I</b>, <b>IV</b> and <b>V</b> are the major triads built on the 1st, 4th and 5th notes of the scale.',
      'The mist shows every note name, true and false. Only the notes each chord really needs will hold you.',
    ],
    tips: ['G major: G A B C D E F♯ G.', 'I = G major, IV = C major, V = D major.', 'Major triad: major 3rd, then minor 3rd.'],
    outro: 'I, IV and V hold every note of the scale between them. Thousands of songs use nothing else.',
  },
  {
    id: '4-3', world: 4, title: 'The Carillon', concept: 'Everything at once',
    base: 'A2', stones: [0, 14, 24, 27, 31, 35, 38, 48],
    echoes: [{ at: 0, options: [5, 7, 12] }],
    mist: { real: [15, 17, 19, 20, 22], fake: [16, 18, 21, 23] },
    gates: [{ before: 32, chord: 'Am' }, { before: 39, chord: 'E' }],
    verbs: [...ALL, 6], par: 13, drone: 'A', minor: true,
    intro: [
      'The last spire is in <b>A minor</b>, and it uses everything.',
      'An echo to start. Then mist: you will land on <b>B, the 2nd note of A minor</b>, and must carry the scale on from there up to A. Then two gates: A minor, and E major, the chord that pulls hardest back home.',
      'If you know exactly where a note is, you may leap straight to it.',
    ],
    tips: ['A natural minor: A B C D E F G A.', 'From B the steps are H W W H W W.', 'Am = A C E. E = E G♯ B.'],
    outro: 'E major borrows a G♯ that A minor does not have. That one raised note, a half step below A, is what makes the ending feel like home.',
  },
];

export function compile(spec) {
  const base = midiOf(spec.base);
  const mist = spec.mist || { real: [], fake: [] };
  const echoes = spec.echoes || [];
  const optionIdx = echoes.flatMap((e) => e.options.map((o) => e.at + o));
  const top = Math.max(...spec.stones, ...mist.real, ...mist.fake, ...optionIdx);
  const tiles = Array.from({ length: top + 1 }, () => ({ solid: false, veiled: false, labels: false, echo: null, optionOf: null }));
  for (const i of spec.stones) tiles[i].solid = true;
  for (const i of mist.real) Object.assign(tiles[i], { solid: true, veiled: true, labels: !!mist.labels });
  for (const i of mist.fake) Object.assign(tiles[i], { solid: false, veiled: true, labels: !!mist.labels });
  for (const e of echoes) {
    tiles[e.at].echo = { options: e.options };
    for (const o of e.options) Object.assign(tiles[e.at + o], { solid: false, veiled: true, optionOf: { stone: e.at, semis: o } });
  }
  const flats = !!spec.flats;
  const gates = (spec.gates || []).map((g) => {
    const chord = parseChord(g.chord);
    return {
      before: g.before,
      chord: g.chord,
      label: g.label || g.chord,
      pcs: chord.pcs,
      spell: chord.pcs.map((pc) => pcName(pc, flats)).join(', '),
    };
  });
  const start = spec.start ?? 0;
  const goal = spec.goal ?? top;
  const solution = spec.solution ? spec.solution.split(' ') : null;
  const realIdx = tiles.map((t, i) => (t.solid ? i : -1)).filter((i) => i >= 0);
  const listen = spec.listen ? (start > goal ? realIdx.reverse() : realIdx).map((i) => base + i) : null;
  return {
    ...spec,
    base,
    flats,
    tiles,
    gates,
    start,
    goal,
    solution,
    listen,
    par: spec.par ?? solution.length,
    fresh: spec.fresh || [],
    dronePc: spec.drone ? mod12(midiOf(`${spec.drone}4`)) : null,
  };
}

export const LEVELS = SPECS.map(compile);

// The Echo Well: endless ear practice. Each round is a short spire of three
// echo stones, made fresh. Early rounds offer two answers that are far apart;
// later rounds offer three, and closer together.
export function makeWell(round = 1, rng = Math.random) {
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const stones = [0];
  const echoes = [];
  for (let c = 0; c < 3; c++) {
    const at = stones[stones.length - 1];
    for (;;) {
      const count = round > 4 ? 3 : 2;
      const spread = round <= 2 ? 3 : 1; // how far apart the answers must be
      const options = [];
      for (let tries = 0; options.length < count && tries < 60; tries++) {
        const o = pick(ALL);
        if (options.every((p) => Math.abs(p - o) >= spread)) options.push(o);
      }
      if (options.length < count) continue;
      // The next stone: more than an octave on, so the echo cannot be skipped,
      // and one clean leap from every possible answer.
      const next = [13, 14, 15].filter((d) => options.every((o) => ALL.includes(d - o)));
      if (!next.length) continue;
      options.sort((x, y) => x - y);
      echoes.push({ at, options });
      stones.push(at + pick(next));
      break;
    }
  }
  return compile({
    id: 'well', world: 2, title: 'The Echo Well', concept: `Ear practice · round ${round}`,
    base: 'A2', stones, echoes, verbs: ALL, par: 6, drone: null, round,
    intro: [
      'Endless practice for your ear. Three echo stones, new every round.',
      'Each sings an interval. Leap it. The answers start far apart and get closer, and from round 5 there are three to choose from.',
      'A clean round keeps your streak alive.',
    ],
    tips: ['<kbd>r</kbd> replays the echo.', 'Sing the two notes back before you leap.', 'Count the slots to see which intervals are on offer.'],
    outro: 'Hearing an interval and naming it is the skill everything else in ear training is built on.',
  });
}
export const levelById = (id) => LEVELS.find((l) => l.id === id);
export { scaleOffsets };
