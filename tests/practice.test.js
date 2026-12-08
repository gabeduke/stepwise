import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXERCISES, Practice, degreesOf, exerciseById, isOpenEx, steady, totalPoints } from '../js/practice.js';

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

test('every rep stays inside one octave above its start, so the key row can play it', () => {
  for (const ex of EXERCISES) {
    for (const s of ex.starts) {
      const p = new Practice(ex);
      p.turn = ex.starts.indexOf(s);
      p.reset();
      assert.ok(Math.min(...p.offsets) >= 0 && Math.max(...p.offsets) <= 12, `${ex.id} from ${s}`);
    }
  }
});

test('each exercise is opened by the one before it, and the first is open from the start', () => {
  assert.equal(EXERCISES[0].needs, null);
  for (const ex of EXERCISES.slice(1)) assert.ok(exerciseById(ex.needs.id), ex.id);
  assert.deepEqual(EXERCISES.filter((e) => isOpenEx(e, {})).map((e) => e.id), ['thirds-broken']);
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
