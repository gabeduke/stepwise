// The groundwork for open ground and spells cast at things, on small made-up
// levels: nothing here is in the world file yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Caster, chordOf, endsWith, parseSpell } from '../js/spells.js';
import { World, buildMap, reach, validate } from '../js/world.js';
import { regionById } from '../js/regions.js';
import { parseProject } from '../js/ldtk.js';

const C = regionById('C').scale;
const midi = (names, octave = 4) => names.split(' ').map((n) => 12 * (octave + 1) + { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[n]);

// A level as ldtk.js gives it.
function level({ w = 9, h = 7, entities = [], field = new Map() } = {}) {
  let n = 0;
  const ents = entities.map(([kind, cx, cy, fields = {}]) => ({ id: `${kind}-${n++}`, kind, cx, cy, fields }));
  return { id: 'test', fields: { key: 'C' }, w, h, entities: ents, field, water: new Set(), layers: [] };
}
const meadow = (x0, y0, x1, y1, ground = 'land') => {
  const m = new Map();
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m.set(`${x},${y}`, ground);
  return m;
};

test('a chord is its three notes in any octaves, and only a chord of the key', () => {
  assert.equal(chordOf(midi('C E G'), C), 'I');
  assert.equal(chordOf([...midi('E', 3), ...midi('G C')], C), 'I');
  assert.equal(chordOf(midi('B D F'), C), 'vii°');
  assert.equal(chordOf(midi('A C E'), C), 'vi');
  assert.equal(chordOf(midi('C E'), C), null);
  assert.equal(chordOf(midi('C D E'), C), null);
  assert.equal(chordOf([60, 63, 67], C), null); // C minor is not a chord of C major
});

test('a spell is named as in the model, or written as chords', () => {
  assert.deepEqual(parseSpell('Sleep'), { chords: ['I', 'vi'], id: 'spell:sleep' });
  assert.deepEqual(parseSpell('lightning'), { chords: ['V', 'I'], id: 'spell:lightning' });
  assert.deepEqual(parseSpell('vii°'), { chords: ['vii°'], id: null });
  assert.deepEqual(parseSpell('viio'), { chords: ['vii°'], id: null });
  assert.deepEqual(parseSpell('V → I'), { chords: ['V', 'I'], id: null });
  assert.equal(parseSpell('VIII'), null);
  assert.equal(parseSpell(''), null);
});

test('chords land once each, in a run that a long pause starts again', () => {
  const c = new Caster(C, { gap: 1000 });
  assert.equal(c.held(midi('C E G'), 0), 'I');
  assert.equal(c.held(midi('C E G'), 100), null, 'holding a chord longer lands it once');
  assert.equal(c.held(midi('C E'), 200), null);
  assert.equal(c.held(midi('C E A'), 300), 'vi', 'I to vi keeps C and E held');
  assert.deepEqual(c.seq, ['I', 'vi']);
  assert.ok(endsWith(c.seq, ['I', 'vi']) && endsWith(c.seq, ['vi']) && !endsWith(c.seq, ['V', 'I']));
  c.held([], 400);
  c.held(midi('G B D'), 5000);
  assert.deepEqual(c.seq, ['V'], 'after a pause the run starts again');
});

test('painted ground is a stone on every cell, by the same rule, and water is crossed by boat', () => {
  const field = meadow(1, 1, 6, 4);
  for (const [k] of meadow(4, 3, 6, 4)) field.set(k, 'water');
  const map = buildMap(level({ entities: [['Start', 1, 4]], field }), C, 'C');
  assert.deepEqual(validate(map, { games: [] }), []);
  assert.equal(map.nodes.size, 24, 'the Start, and a stone on each of the other 23 cells');
  const at = (x, y) => map.byCell.get(`${x},${y}`);
  assert.equal(at(2, 4).name, 'D', 'east a step up');
  assert.equal(at(1, 3).name, 'E', 'north a 3rd up');
  assert.equal(at(1, 4).ground, 'land', 'an entity on painted ground takes the ground');
  assert.equal(at(5, 4).ground, 'water');
  assert.equal(at(5, 4).id, 'cell:5,4', 'a painted stone is named by its cell, so a save keeps it');
  assert.equal(reach(map, () => true).size, 24);
  // Open ground has no gaps, so no leaps: every move is a step or a 3rd.
  assert.ok([...map.nodes.values()].every((n) => n.next.every((x) => !x.leap)));

  const world = new World(map);
  for (const n of midi('D E F G')) world.noteOn(n);
  assert.equal(world.here.cx, 5);
  assert.equal(world.here.ground, 'water', 'walked east off the land into the boat');
  const saved = world.snapshot();
  assert.equal(new World(map, { saved }).here.id, 'cell:5,4');
});

test('a thing answers its spell, cast beside it, and stays done', () => {
  const field = meadow(1, 1, 7, 5);
  const map = buildMap(
    level({
      entities: [
        ['Start', 1, 3],
        ['Thing', 3, 2, { spell: 'vii°', text: 'A cricket, chirping.', doneText: 'Caught.', gone: true }],
        ['Thing', 7, 4, { spell: 'Sleep', is: 'sleeper' }],
      ],
      field,
    }),
    C,
    'C',
  );
  assert.deepEqual(validate(map, { games: [] }), []);
  assert.ok(!map.byCell.has('3,2'), 'a thing stands on a cell of its own, not a stone');
  const world = new World(map);
  // Far from the cricket a chord is only notes.
  assert.deepEqual(world.held(midi('B D F'), 0), []);
  world.noteOn(midi('D')[0]); // east, to 2,3: beside the cricket
  assert.equal(world.talk().text, 'A cricket, chirping.');
  const tone = world.noteOn(midi('F')[0]);
  assert.equal(tone[0].type, 'tone', 'beside it a note of its spell builds the spell and moves nobody');
  assert.equal(world.here.cx, 2);
  assert.deepEqual(world.held(midi('C E G'), 100).map((e) => e.type), ['chord']);
  world.held([], 150);
  const cast = world.held(midi('B D F'), 200);
  assert.deepEqual(cast.map((e) => e.type), ['chord', 'cast']);
  assert.equal(cast[1].thing, map.things[0].id);
  assert.equal(world.talk().text, 'Caught.');
  assert.deepEqual(world.snapshot().done, [map.things[0].id]);
  assert.ok(new World(map, { saved: world.snapshot() }).done.has(map.things[0].id), 'done is kept');
  // Done, it no longer holds the notes of its spell.
  world.held([], 300);
  assert.equal(world.noteOn(midi('E')[0])[0].type, 'step');
});

test('a two-chord spell is cast by its chords in order, not the other way round', () => {
  const map = buildMap(level({ entities: [['Start', 2, 3], ['Thing', 3, 3, { spell: 'Sleep' }]], field: meadow(1, 2, 2, 4) }), C, 'C');
  const world = new World(map);
  world.held(midi('A C E'), 0);
  world.held([], 50);
  assert.ok(!world.held(midi('C E G'), 100).some((e) => e.type === 'cast'), 'vi then I is not Sleep');
  world.held(midi('C E'), 150);
  assert.ok(world.held(midi('C E A'), 200).some((e) => e.type === 'cast'), 'I then vi is');
});

test('the checks catch a thing with no spell, an unknown tile, the wrong spell for its tile, and a trap', () => {
  const say = (entities, field = meadow(1, 1, 6, 5)) => validate(buildMap(level({ entities: [['Start', 1, 3], ...entities], field }), C, 'C'), { games: [] });
  assert.match(say([['Thing', 4, 2, { spell: 'Gloom' }]]).join(' '), /not a spell or chords of the key/);
  assert.match(say([['Thing', 4, 2, { spell: 'vii°', is: 'cricket' }]]).join(' '), /does not list among its tiles/);
  assert.match(say([['Thing', 4, 2, { spell: 'Fog', is: 'sleeper' }]]).join(' '), /does not answer spell:fog/);
  // A stone whose only ways on are notes of the spell beside it.
  const lane = new Map([['1,3', 'land'], ['2,3', 'land']]);
  assert.match(say([['Thing', 2, 2, { spell: 'I' }]], lane).join(' '), /no way on that is not a note of its spell/);
});

test('the world file can paint open ground: Land and Water on a Field layer', () => {
  const json = {
    defs: { tilesets: [], entities: [], layers: [{ identifier: 'Field', type: 'IntGrid', intGridValues: [{ value: 1, identifier: 'Land' }, { value: 2, identifier: 'Water' }] }] },
    levels: [{ identifier: 'L', iid: 'l', pxWid: 48, pxHei: 16, fieldInstances: [], layerInstances: [{ __identifier: 'Field', __type: 'IntGrid', __cWid: 3, __gridSize: 16, intGridCsv: [1, 2, 0] }] }],
  };
  const [lv] = parseProject(json).levels;
  assert.deepEqual([...lv.field], [['0,0', 'land'], ['1,0', 'water']]);
  assert.ok(lv.water.has('1,0'), 'painted water is drawn as water');
});
