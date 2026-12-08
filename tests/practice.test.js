import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHUNK, EXERCISES, Practice, degreesOf, exerciseById, isOpenEx, steady, totalPoints } from '../js/practice.js';

const C = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const names = (ex, start) => degreesOf(ex, start).map((d) => C[((d % 7) + 7) % 7]).join(' ');
// Play a whole rep from a starting key, a note every `gap` ms.
function playRep(p, from = 60, gap = 300, t0 = 0) {
  const offs = p.offsets;
  return offs.flatMap((o, i) => p.noteOn(from + o, t0 + i * gap));
}

test('the exercises are the runs asked for', () => {
  assert.equal(names(exerciseById('thirds-broken')), 'C E D F E G F A G B A C C A B G A F G E F D E C');
  const stacked = exerciseById('thirds-stacked');
  assert.equal(names(stacked, 0), 'C E G B G E C');
  assert.equal(names(stacked, 1), 'D F A C A F D');
  assert.equal(names(exerciseById('fifths-broken')), 'C G D A E B F C C F B E A D G C');
});

test('every rep is heard between middle C and the C above, where the key row plays', () => {
  for (const ex of EXERCISES) {
    for (const s of ex.starts) {
      const p = new Practice(ex);
      p.turn = ex.starts.indexOf(s);
      p.reset();
      const keys = p.offsets.map((o) => p.root + o);
      assert.ok(Math.min(...keys) >= 60 && Math.max(...keys) <= 72, `${ex.id} from ${s}: ${keys}`);
    }
  }
});

test('each exercise is opened by the one before it, and the first is open from the start', () => {
  for (const ex of EXERCISES.filter((e) => e.needs)) assert.ok(exerciseById(ex.needs.id), ex.id);
  assert.deepEqual(EXERCISES.filter((e) => isOpenEx(e, {})).map((e) => e.id), ['scale', 'thirds-broken']);
});

test('a clean rep scores, a steady one scores double, and the starts take turns', () => {
  const p = new Practice(exerciseById('thirds-stacked'), { stats: { 'thirds-broken': { reps: 20, points: 20 } } });
  const rep = playRep(p, 48).at(-1);
  assert.equal(rep.type, 'rep');
  assert.equal(rep.steady, true);
  assert.equal(rep.points, 2);
  // Now from D, and the first note may be in any octave.
  assert.equal(p.want().name, null);
  assert.equal(p.want().pc, 2);
  const uneven = p.offsets.flatMap((o, i) => p.noteOn(74 + o, i * 300 + (i === 3 ? 900 : 0)));
  assert.equal(uneven.at(-1).steady, false);
  assert.equal(p.mine.reps, 2);
  assert.equal(p.mine.points, 3);
  assert.equal(totalPoints(p.stats), 23);
});

test('a wrong note breaks the rep, and the right note in the wrong octave is wrong', () => {
  const p = new Practice(exerciseById('thirds-broken'), { names: C });
  assert.deepEqual(p.noteOn(61).map((e) => e.type), ['miss'], 'nothing to break before the first note');
  assert.equal(p.index, 0);
  p.noteOn(60);
  const [miss, broken] = p.noteOn(52); // E, but below
  assert.equal(miss.type, 'miss');
  assert.equal(miss.octave, true);
  assert.equal(miss.want, 64);
  assert.equal(miss.name, 'E');
  assert.equal(broken.type, 'broken');
  assert.equal(p.index, 0);
  assert.equal(p.mine.reps, 0);
});

test('twenty clean reps open the next exercise', () => {
  const stats = {};
  const p = new Practice(exerciseById('thirds-broken'), { stats });
  let opened = [];
  for (let i = 0; i < 20; i++) opened.push(...playRep(p, 60, 250, i * 10000).filter((e) => e.type === 'open'));
  assert.deepEqual(opened.map((e) => e.id), ['thirds-stacked']);
  assert.equal(stats['thirds-broken'].reps, 20);
});

test('a steady rep has no gap far from the rest', () => {
  assert.equal(steady([0, 300, 600, 900, 1200, 1500]), true);
  assert.equal(steady([0, 300, 600, 1500, 1800, 2100]), false);
  assert.equal(steady([0, 300, 600]), false, 'too short to say');
});

const broken3 = () => exerciseById('thirds-broken');

test('follow waits for the right note and scores nothing', () => {
  const p = new Practice(broken3(), { mode: 'follow' });
  p.noteOn(60);
  assert.deepEqual(p.noteOn(62).map((e) => e.type), ['miss']);
  assert.equal(p.index, 1, 'a slip does not start again');
  const rest = p.offsets.slice(1).flatMap((o, i) => p.noteOn(60 + o, (i + 1) * 300));
  const rep = rest.find((e) => e.type === 'rep');
  assert.equal(rep.counted, false);
  assert.equal(rep.points, 0);
  assert.equal(p.mine.reps, 0);
});

test('echo plays four notes at a time; a slip plays the same four again', () => {
  const p = new Practice(broken3(), { mode: 'echo', base: 60 });
  assert.deepEqual(p.chunk().midis, [60, 64, 62, 65]);
  const first = p.offsets.slice(0, CHUNK).flatMap((o, i) => p.noteOn(60 + o, i * 300));
  assert.deepEqual(first.at(-1), { type: 'listen', from: 4, midis: [64, 67, 65, 69] });
  p.noteOn(64);
  const slip = p.noteOn(66);
  assert.deepEqual(slip.map((e) => e.type), ['miss', 'again', 'listen']);
  assert.equal(p.index, 4, 'back to the start of the four, not the rep');
  const rest = p.offsets.slice(4).flatMap((o) => p.noteOn(60 + o));
  const rep = rest.find((e) => e.type === 'rep');
  assert.equal(rep.counted, false, 'a slip anywhere leaves the rep unclean');
  assert.equal(rest.at(-1).type, 'listen', 'the next rep is heard at once');
  const clean = p.offsets.flatMap((o) => p.noteOn(60 + o)).find((e) => e.type === 'rep');
  assert.equal(clean.points, 2);
});

test('echo is heard from the base until the player starts somewhere else', () => {
  const p = new Practice(exerciseById('thirds-stacked'), { mode: 'echo', base: 48, stats: { 'thirds-broken': { reps: 20 } } });
  assert.deepEqual(p.chunk().midis, [48, 52, 55, 59]);
  p.noteOn(72);
  assert.deepEqual(p.chunk().midis, [72, 76, 79, 83]);
});

test('in time: one note a beat scores up to three', () => {
  const ms = 500;
  const play = (p, jitter = () => 0) => p.offsets.flatMap((o, i) => p.noteOn(60 + o, 1000 + i * ms + jitter(i))).find((e) => e.type === 'rep');
  const p = new Practice(broken3(), { mode: 'time' });
  p.beat = { t0: 0, ms };
  assert.equal(play(p).points, 3);
  // One note in five a quarter beat late: most on the beat.
  p.beat = { t0: 0, ms };
  const most = play(p, (i) => (i % 5 === 0 ? 160 : 0));
  assert.equal(most.points, 2);
  // Two notes to a beat is not in time, however clean.
  const rushed = p.offsets.flatMap((o, i) => p.noteOn(60 + o, 20000 + i * 250)).find((e) => e.type === 'rep');
  assert.equal(rushed.points, 1);
});

test('the scale, the three chords and the tunes', () => {
  assert.equal(names(exerciseById('scale')), 'C D E F G A B C B A G F E D C');
  const triads = exerciseById('triads');
  assert.equal(names(triads, 1), 'C F A C A F C');
  assert.equal(names(triads, 2), 'D G B G D');
  for (const [i, ph] of exerciseById('tunes').phrases.entries()) assert.equal(ph.at(-1) % 7, 0, `tune ${i} ends at home`);
});
