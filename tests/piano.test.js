import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteLabels } from '../js/piano.js';
import { regionById } from '../js/regions.js';

const lines = (labels, m) => labels[m].lines.join('/');

test('in C major the white keys are the scale and every black key shows both names', () => {
  const l = noteLabels(48, 72, regionById('C').scale);
  assert.equal(lines(l, 60), 'C4');
  assert.equal(lines(l, 48), 'C3');
  assert.equal(lines(l, 72), 'C5');
  assert.equal(lines(l, 64), 'E');
  assert.equal(l[64].inScale, true);
  assert.equal(lines(l, 61), 'C♯/D♭');
  assert.equal(lines(l, 70), 'A♯/B♭');
  assert.equal(l[61].inScale, false);
});

test('a key spells its own notes: F♯ in G major, B♭ in F major', () => {
  const g = noteLabels(48, 72, regionById('G').scale);
  assert.equal(lines(g, 66), 'F♯');
  assert.equal(g[66].inScale, true);
  assert.equal(lines(g, 65), 'F');
  assert.equal(g[65].inScale, false, 'F natural is not in G major');

  const f = noteLabels(48, 72, regionById('F').scale);
  assert.equal(lines(f, 70), 'B♭');
  assert.equal(f[70].inScale, true);
  assert.equal(lines(f, 71), 'B');
  assert.equal(f[71].inScale, false);
});

test('every key of the piano is labelled, seven of each octave in the scale', () => {
  const l = noteLabels(48, 72, regionById('D').scale);
  assert.equal(Object.keys(l).length, 25);
  assert.equal(Object.values(l).filter((x) => x.inScale).length, 14); // the top C is not in D major
});

test('with no key, white keys show their letter and black keys both names', () => {
  const l = noteLabels(60, 72);
  assert.equal(lines(l, 60), 'C4');
  assert.equal(lines(l, 63), 'D♯/E♭');
  assert.ok(Object.values(l).every((x) => !x.inScale));
});

test('F♯ major names the white key F as E♯', () => {
  const l = noteLabels(48, 72, regionById('F♯').scale);
  assert.equal(lines(l, 65), 'E♯');
  assert.equal(l[65].inScale, true);
  assert.equal(lines(l, 60), 'C4', 'C is not in F♯ major, but still says which C it is');
  assert.equal(l[60].inScale, false);
});
