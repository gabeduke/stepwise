import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { levelByPlace, parseProject, placeOf } from '../js/ldtk.js';
import { buildMap, reach } from '../js/world.js';
import { regionById, roadInto } from '../js/regions.js';
import { CHALLENGES, CHORDS, MODEL, MOVES, RANGE, START, STARTING, check, describeNeed, fewest, frontier, heldBefore, isProposed, needKeys, rangeProblems } from '../js/progression.js';

const project = parseProject(JSON.parse(readFileSync(new URL('../world/stepwise.ldtk', import.meta.url), 'utf8')));
const NUMERAL = { 1: 'I', 4: 'IV', 5: 'V' };
// A challenge stands in its key's village, or in the area its `place` names.
const levelOf = (c) => (c.village ? levelByPlace(project, c.place ?? c.village) : null);

// The nodes (or the talker) a selector picks out in a village map.
function find(map, level, sel) {
  const nodes = [...map.nodes.values()];
  if (sel.says) return level.entities.filter((e) => typeof e.fields.text === 'string' && e.fields.text.includes(sel.says)).map((e) => ({ talker: true, cx: e.cx, cy: e.cy }));
  if (sel.door) return nodes.filter((n) => n.kind === 'door' && n.game === sel.door);
  if (sel.exit) return nodes.filter((n) => n.kind === 'exit' && n.to === sel.exit);
  if (sel.gate) {
    const beside = sel.beside ? find(map, level, sel.beside) : null;
    return nodes.filter(
      (n) =>
        n.kind === 'gate' &&
        (sel.gate === 'stars' ? n.opens === 'wins' && n.needs === sel.needs : n.opens === 'chord' && NUMERAL[n.chord] === sel.gate) &&
        (!beside || beside.some((b) => n.next.some((x) => map.nodes.get(x.id).next.some((y) => y.id === b.id)) || n.next.some((x) => x.id === b.id))),
    );
  }
  return [];
}
const places = (map, level, c) => [c.at].flat().map((sel) => find(map, level, sel));
// Whether the world file holds a challenge: every one of its selectors finds exactly one place.
const placed = (c) => {
  const level = levelOf(c);
  if (!c.at || !level) return false;
  const map = buildMap(level, regionById(c.village).scale, c.village);
  return places(map, level, c).every((p) => p.length === 1);
};

// The village as a player holding these keys finds it: the moves they know,
// the chord gates they can open, the stars they have won here.
function reachedWith(c, held) {
  const level = levelOf(c);
  const moves = MOVES.filter((m) => m.world && held.has(m.id)).map((m) => m.world);
  const map = buildMap(level, regionById(c.village).scale, c.village, { moves });
  const won = [...held].filter((k) => k.startsWith(`star:${c.village}:`)).length;
  const seen = reach(map, (g) => (g.opens === 'chord' ? held.has(`spell:${NUMERAL[g.chord]}`) : g.needs <= won));
  const at = (n) => (n.talker ? [...seen].some((id) => Math.abs(map.nodes.get(id).cx - n.cx) <= 1 && Math.abs(map.nodes.get(id).cy - n.cy) <= 1) : seen.has(n.id));
  return places(map, level, c).every((p) => p.length === 1 && at(p[0]));
}

test('the model can be played through in the order listed', () => {
  assert.deepEqual(check(MODEL), []);
});

test('the player starts with steps; the 3rd, the leap, chords and the rest are earned', () => {
  assert.deepEqual(START, ['move:step']);
  const grants = CHALLENGES.flatMap((c) => c.grants);
  assert.equal(CHALLENGES.find((c) => c.grants.includes('move:3rd')).id, 'C:meadow-3rd');
  for (const k of ['move:3rd', 'move:5th', 'move:7th', 'spell:I', 'spell:IV', 'spell:V', 'spell:ii', 'spell:vi', 'spell:sleep', 'spell:fog', 'spell:lightning']) assert.ok(grants.includes(k), k);
  assert.equal(CHALLENGES.find((c) => c.grants.includes('move:5th')).id, 'C:jetty');
});

test('what has shipped is in the model: five games in every key, the chord gates, the star gates, the leap', () => {
  for (const key of ['C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'D♭', 'A♭', 'E♭', 'B♭', 'F']) {
    for (const g of ['find', 'run', 'chord', 'ear', 'spire']) assert.ok(CHALLENGES.some((c) => c.id === `${key}:${g}` && c.grants.includes(`star:${key}:${g}`)), `${key}:${g}`);
  }
  for (const g of ['I', 'IV', 'V']) assert.ok(CHALLENGES.some((c) => c.at?.gate === g), `the ${g} gate`);
  assert.equal(CHALLENGES.filter((c) => c.tile === 'star-gate').length, 3);
});

test('the frontier: everything before it is in the world file, nothing after it', () => {
  const f = frontier(MODEL, placed);
  assert.deepEqual(f.problems, []);
  assert.ok(f.next, 'something is still to build');
  assert.equal(f.next.village, 'G', `the frontier is ${f.next.id}`);
  assert.ok(f.index >= 12);
});

test('every door, gate and road in every village belongs to exactly one challenge', () => {
  for (const level of project.levels) {
    const key = level.fields.key;
    const map = buildMap(level, regionById(key).scale, key);
    const owners = new Map();
    for (const c of CHALLENGES.filter((c) => (c.place ?? c.village) === placeOf(level) && c.at)) {
      for (const p of places(map, level, c)) {
        assert.equal(p.length, 1, `${c.id}: ${JSON.stringify(c.at)} finds ${p.length} places`);
        if (p[0].talker) continue;
        assert.ok(!owners.has(p[0].id), `${c.id} and ${owners.get(p[0].id)} share a place`);
        owners.set(p[0].id, c.id);
      }
    }
    for (const n of map.nodes.values()) {
      if (n.kind !== 'stone') assert.ok(owners.has(n.id), `${key}: the ${n.kind} at ${n.cx},${n.cy} is in no challenge`);
    }
  }
});

test('the world agrees with the model: each built challenge is reached with its keys, and not without any one', () => {
  const before = heldBefore(MODEL);
  CHALLENGES.forEach((c, i) => {
    if (!placed(c)) return;
    assert.ok(reachedWith(c, before[i]), `${c.id} cannot be reached with the keys granted before it`);
    assert.ok(reachedWith(c, fewest(c.needs)), `${c.id} cannot be reached with only what it needs`);
    for (const need of c.needs) {
      // Taken from the keys held before it: a count need keeps one too few.
      const held = new Set(before[i]);
      for (const k of needKeys(need)) held.delete(k);
      if (typeof need !== 'string') for (const k of need.of.filter((x) => before[i].has(x)).slice(0, need.count - 1)) held.add(k);
      assert.ok(!reachedWith(c, held), `${c.id} can be reached, from where it stands in the order, without ${describeNeed(need)}`);
      // And from only what it needs, so it lists nothing it can do without.
      const without = fewest(c.needs.filter((n) => n !== need));
      if (typeof need !== 'string') for (const k of need.of.slice(0, need.count - 1)) without.add(k);
      assert.ok(!reachedWith(c, without), `${c.id} can be reached without ${typeof need === 'string' ? need : `${need.count} of its stars`}`);
    }
  });
});

test('every move can be played up and down in the range, C3 to C5, with at most one octave reset', () => {
  assert.deepEqual([RANGE.lo, RANGE.hi], [48, 72]);
  assert.deepEqual(rangeProblems(MOVES, RANGE), []);
  // The computer's A row is about one octave: there the reset cannot help.
  const row = rangeProblems(MOVES, { lo: 60, hi: 72 });
  assert.ok(row.some((s) => /5th/.test(s)), row.join('\n'));
});

// A tiny model, to see each check catch what it is for.
const tiny = (challenges, start = ['way:0']) => ({ start, moves: [], spells: [], tiles: [], challenges });
const said = (model, re) => check(model).some((s) => re.test(s));
const k = (id, needs, grants) => ({ id, needs, grants });

test('the checks catch a cycle, a key granted twice, a key never needed, and a need nothing grants', () => {
  assert.ok(said(tiny([k('x', ['way:0', 'way:2'], ['way:1']), k('y', ['way:1'], ['way:2'])]), /x comes before way:2/));
  assert.ok(said(tiny([k('x', ['way:0', 'way:2'], ['way:1']), k('y', ['way:1'], ['way:2'])]), /can never be beaten/));
  assert.ok(said(tiny([k('x', ['way:0'], ['way:1']), k('y', ['way:1'], ['way:1'])]), /granted twice/));
  assert.ok(said(tiny([k('x', ['way:0'], ['way:1', 'way:2']), k('y', ['way:1'], [])]), /way:2 is never needed/));
  assert.ok(said(tiny([k('x', ['way:0', 'way:9'], [])]), /needs way:9, which nothing grants/));
  assert.ok(said(tiny([k('x', ['way:0'], ['way:0'])]), /which the player starts with/));
  assert.ok(said(tiny([k('x', ['way:0'], ['star:C:1']), k('y', [{ count: 2, of: ['star:C:1', 'star:C:2'] }], [])]), /y comes before 2 of/));
  assert.deepEqual(check(tiny([k('x', ['way:0'], ['way:1']), k('y', ['way:1'], [])])), []);
});

test('the frontier check catches something built after something that is not', () => {
  const model = tiny([k('x', ['way:0'], []), k('y', ['way:0'], []), k('z', ['way:0'], [])]);
  const f = frontier(model, (c) => c.id !== 'y');
  assert.equal(f.next.id, 'y');
  assert.deepEqual(f.problems, ['z is in the world, but y comes before it and is not.']);
});

test('the chain drafted on #14 is agreed: nothing in it is still marked proposed', () => {
  // A new proposal is marked with status: 'proposed', and named here until it is agreed.
  const open = ['steps alone', 'C:meadow-3rd', 'C:meadow-road'];
  assert.deepEqual([{ ...STARTING, id: 'steps alone' }, MODEL.range, ...MOVES, ...MODEL.spells, ...MODEL.tiles, ...CHALLENGES].filter(isProposed).map((x) => x.id ?? x.name), open);
  assert.ok(isProposed({ status: 'proposed' }) && isProposed({ proposed: 'the part not agreed' }) && !isProposed({}));
});

test('the map opens each key by the model\'s one road in, from the side nearer C', () => {
  for (const c of CHALLENGES.filter((c) => c.kind === 'road')) {
    const to = regionById(c.grants[0].slice('way:'.length));
    assert.equal(roadInto(to).id, c.village, `${c.id}`);
  }
  assert.equal(roadInto(regionById('C')), null);
  assert.equal(CHALLENGES.filter((c) => c.kind === 'road').length, 11);
});

test('the moody spells: Sleep is I to vi, Fog vi to ii, and Fog is learned in E and opens its road out', () => {
  const spell = (id) => MODEL.spells.find((s) => s.id === id);
  assert.deepEqual(spell('spell:sleep').chords, ['I', 'vi']);
  assert.deepEqual(spell('spell:fog').chords, ['vi', 'ii']);
  assert.equal(CHALLENGES.find((c) => c.grants.includes('spell:fog')).id, 'E:fog');
  const road = CHALLENGES.find((c) => c.id === 'E:road-B');
  assert.ok(road.needs.includes('spell:fog') && road.tile === 'lookout');
});

test('spells use only chords of the key: no black key the player has not met there', () => {
  // ii and vi are minor, but built from the key's own scale: D-F-A and A-C-E in C.
  for (const s of MODEL.spells) for (const ch of s.chords) assert.ok(CHORDS[ch], `${s.id}: ${ch}`);
  const c = regionById('C').scale.map((n) => n.name);
  for (const ch of ['ii', 'vi']) assert.ok(CHORDS[ch].every((d) => !c[d].includes('♯') && !c[d].includes('♭')), ch);
});

test('needs name only keys the model knows of', () => {
  for (const c of CHALLENGES) for (const n of c.needs) for (const key of needKeys(n)) assert.match(key, /^(move|spell|star|way):/, `${c.id}: ${key}`);
});

test('every lesson that grants a move has a villager who teaches it, where the lesson stands', () => {
  for (const c of CHALLENGES.filter((c) => c.at?.says && c.grants.some((k) => k.startsWith('move:')))) {
    const level = levelOf(c);
    if (!level) continue;
    const talker = level.entities.find((e) => typeof e.fields.text === 'string' && e.fields.text.includes(c.at.says));
    for (const k of c.grants.filter((k) => k.startsWith('move:'))) {
      const move = MOVES.find((m) => m.id === k);
      assert.equal(talker.fields.teaches, move.world, `${c.id}: the villager there should teach ${move.world}`);
    }
  }
});
