// Tunes: a take recorded as played, songs written as degrees and lengths, and
// whether a song can be walked on the map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Metronome, Recorder, guessBpm, parseSong, retrace, songOf, songText, takeLength, walk } from '../js/tune.js';
import { buildMap } from '../js/world.js';
import { regionById } from '../js/regions.js';

const C = regionById('C').scale;

test('a take keeps when each note started and how long it was held, so the rests are kept too', () => {
  const r = new Recorder();
  r.on(60, 1000);
  r.off(60, 1400);
  r.on(64, 2000); // a rest of 600 ms before it
  r.on(67, 2100); // held with it
  r.off(64, 2500);
  const take = r.stop(3000); // 67 is still down: it ends with the take
  assert.deepEqual(take.notes, [
    { midi: 60, at: 0, dur: 400 },
    { midi: 64, at: 1000, dur: 500 },
    { midi: 67, at: 1100, dur: 900 },
  ]);
  assert.equal(takeLength(take), 2000);
});

test('a take begun on the metronome counts from the bar, not the first note', () => {
  const r = new Recorder();
  r.start(5000);
  r.on(60, 5500);
  assert.equal(r.stop(6000).notes[0].at, 500);
});

test('the metronome hands out each beat once, the first of a bar accented', () => {
  const m = new Metronome({ bpm: 120 });
  m.start(10);
  assert.deepEqual(m.due(11.2).map((b) => [b.at, b.accent]), [[10, true], [10.5, false], [11, false]]);
  assert.deepEqual(m.due(11.2), [], 'nothing twice');
  assert.deepEqual(m.due(12.1).map((b) => [b.at, b.accent]), [[11.5, false], [12, true]]);
  assert.equal(m.nextBar(10.1), 12);
  assert.equal(m.nextBar(12), 12);
});

test('a song is degrees with lengths in beats, each note the nearest of its degree to the one before', () => {
  assert.deepEqual(parseSong('1 5').map((n) => n.step), [0, -3], 'a 5 is nearer below a 1 (a 4th down) than above it');
  const twinkle = parseSong("1 1 5' 5 6 6 5:2 4 4 3 3 2 2 1:2");
  assert.deepEqual(twinkle.slice(0, 7).map((n) => n.step), [0, 0, 4, 4, 5, 5, 4], "5' is up a 5th");
  assert.equal(twinkle[6].beats, 2);
  assert.equal(twinkle.at(-1).step, 0);
  const up = parseSong("1 5' 6 5:1/2 r:1/2 1,");
  assert.deepEqual(up.map((n) => n.step ?? 'r'), [0, 4, 5, 4, 'r', 0]);
  assert.deepEqual(up.map((n) => n.beats), [1, 1, 1, 0.5, 0.5, 1]);
  assert.equal(parseSong('1 9'), null);
  assert.equal(parseSong(''), null);
  for (const text of ["1 1 5' 5 6 6 5:2", "1 5' 6 5:1/2 r:1/2 1,", '3 2 1 2 3 3 3:2 r 1,']) assert.equal(songText(parseSong(text)), text);
});

// A row of stones east of the Start, and one north of the Start's east
// neighbour, with water between them and a stone two north: C D E F G A B C.
function lane() {
  const entities = [['Start', 1, 4]];
  for (let x = 2; x <= 8; x++) entities.push(['Stone', x, 4]);
  entities.push(['Stone', 2, 3]); // north of D: F
  entities.push(['Stone', 1, 2]); // two north of the Start, over a gap: G
  let n = 0;
  const level = { id: 't', fields: { key: 'C' }, w: 10, h: 6, entities: entities.map(([kind, cx, cy]) => ({ id: `${kind}-${n++}`, kind, cx, cy, fields: {} })), field: new Map(), water: new Set(), layers: [] };
  return buildMap(level, C, 'C');
}

test('a song can be walked only with the moves it needs, and the map must have the way', () => {
  const map = lane();
  const all = ['step', '3rd', '5th'];
  const scale = walk(parseSong('1 2 3 4 5 4 3 2 1'), map, map.start, ['step']);
  assert.equal(scale.at, null);
  assert.deepEqual(scale.path.map((id) => map.nodes.get(id).name), ['C', 'D', 'E', 'F', 'G', 'F', 'E', 'D', 'C']);
  // Repeated notes and rests stand still.
  const still = walk(parseSong('1 1 r 2'), map, map.start, ['step']);
  assert.deepEqual(still.path.map((id) => map.nodes.get(id).name), ['C', 'C', 'C', 'D']);
  // Twinkle leaps up a 5th, over the gap north of the Start, then climbs to 6:
  // north of G there is no stone, so it breaks there.
  assert.deepEqual(walk(parseSong("1 1 5' 5 6"), map, map.start, all), { path: [map.start, map.start, map.byCell.get('1,2').id, map.byCell.get('1,2').id], at: 4, need: 'way' });
  // A step down from the Start: no stone west of it.
  assert.equal(walk(parseSong('1 7'), map, map.start, all).need, 'way');
  // Up a 5th, over the gap: only once the leap is learned.
  assert.equal(walk(parseSong("1 5'"), map, map.start, ['step', '3rd']).need, '5th');
  assert.equal(walk(parseSong("1 5'"), map, map.start, all).at, null);
  // A 4th is not a move at all yet.
  assert.equal(walk(parseSong('1 4'), map, map.start, all).need, '4th');
});

test('a take timed to the metronome becomes a song, rests and all', () => {
  const beat = 500; // 120 a minute
  const r = new Recorder();
  r.start(0);
  const play = (midi, at, beats) => (r.on(midi, at * beat + 20), r.off(midi, (at + beats) * beat - 60));
  play(60, 0, 1);
  play(60, 1, 1);
  play(67, 2, 1);
  play(67, 3, 1);
  play(69, 4, 1);
  play(69, 5, 1);
  play(67, 6, 2);
  // a beat's rest
  play(65, 9, 0.5);
  play(61, 9.5, 0.5); // C sharp: not in C, left out; the lift after 4 is no rest
  play(64, 10, 1);
  const take = r.stop(6000);
  assert.equal(songText(songOf(take, C, { bpm: 120, beat0: 0 })), "1 1 5' 5 6 6 5:2 r 4 3");
  // Played a little late throughout, lifting between notes: no rests, and none to start.
  const late = { notes: [0, 1, 2, 3].map((b, i) => ({ midi: [60, 62, 64, 60][i], at: 182 + b * 667, dur: 499 })) };
  assert.equal(songText(songOf(late, C, { bpm: 90, beat0: 0 })), '1 2 3 1');
  // Without a metronome it counts from the first note.
  assert.equal(songText(songOf({ notes: [{ midi: 64, at: 3000, dur: 400 }, { midi: 62, at: 3500, dur: 900 }] }, C, { bpm: 120 })), '3 2:2');
});

test('a take is walked again from where it began, on a copy of the world', () => {
  const map = lane();
  // Recorded standing on D (2,4) with the hand on 62, knowing steps and 3rds.
  const d = map.byCell.get('2,4').id;
  const take = {
    snap: { at: d, visited: [map.start, d], open: [], done: [] },
    hand: 62,
    moves: ['step', '3rd'],
    notes: [
      { midi: 64, at: 0, dur: 300 }, // east to E
      { midi: 64, at: 400, dur: 300 }, // E again: rings, stays
      { midi: 62, at: 800, dur: 300 }, // west to D
      { midi: 65, at: 1200, dur: 300 }, // north to F
      { midi: 61, at: 1600, dur: 300 }, // nothing there
    ],
  };
  const trace = retrace(map, take);
  assert.equal(trace.from, d);
  assert.deepEqual(trace.steps.map((s) => [s.at, map.nodes.get(s.to).name]), [[0, 'E'], [800, 'D'], [1200, 'F']]);
  assert.equal(retrace(map, { ...take, snap: { at: 'elsewhere' } }), null, 'a take from another map');
  assert.equal(retrace(map, { notes: [] }), null, 'a take from before takes kept where they began');
});

test('without the metronome the beat is the commonest gap between notes', () => {
  // Steady at 600 ms, one note held twice as long.
  const at = [0, 600, 1200, 1800, 3000, 3600];
  const take = { notes: at.map((t, i) => ({ midi: [65, 64, 65, 64, 62, 60][i], at: t, dur: i === 3 ? 1100 : 450 })) };
  assert.equal(guessBpm(take), 100);
  assert.equal(songText(songOf(take, C, { bpm: guessBpm(take) })), '4 3 4 3:2 2 1');
  assert.equal(guessBpm({ notes: [{ midi: 60, at: 0, dur: 100 }] }), 90);
});
