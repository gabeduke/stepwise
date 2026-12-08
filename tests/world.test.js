import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { levelByKey, parseProject, placeOf } from '../js/ldtk.js';
import { GAMES, KEYBOARD_REAL, World, buildMap, reach, validate } from '../js/world.js';
import { REGIONS, activityById, regionById } from '../js/regions.js';
import { RANGE } from '../js/progression.js';
const KEYS = REGIONS.map((r) => r.id);

// The tests read the file LDtk saves, so a hand edit that breaks the village
// fails here.
const raw = readFileSync(new URL('../world/stepwise.ldtk', import.meta.url), 'utf8');
const project = parseProject(JSON.parse(raw));
// Exits lead to a key's village or to an area by its place, 'C:Meadow'.
const PLACES = [...KEYS, ...project.levels.map(placeOf)];
const village = levelByKey(project, 'C');
const mapFor = (key, level = village) => buildMap(level, regionById(key).scale, key);
const C = () => mapFor('C');
const at = (map, x, y) => map.byCell.get(`${x},${y}`);
const pcOf = (name) => ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 })[name];
// Play notes by name as a player would: on the real key from where the hand
// is, within the two octaves C3 to C5. A step may go in any octave, so it is
// played in range; a jump that would run off the keys resets the octave first.
const inRange = (m) => m >= RANGE.lo && m <= RANGE.hi;
const into = (m) => (m < RANGE.lo ? m + 12 * Math.ceil((RANGE.lo - m) / 12) : m > RANGE.hi ? m - 12 * Math.ceil((m - RANGE.hi) / 12) : m);
const played = [];
function key(world, midi) {
  played.push(midi);
  return world.noteOn(midi);
}
function play(world, names) {
  return names.split(' ').flatMap((n) => {
    const pc = pcOf(n);
    if (pc === world.here.pc) return key(world, world.hand ?? 60 + pc);
    const o = world.options().find((x) => x.node.pc === pc);
    if (!o || o.midi == null) return key(world, 60 + pc);
    if (!o.real || inRange(o.midi)) return key(world, into(o.midi));
    const reset = key(world, world.hand + (o.midi < RANGE.lo ? 12 : -12));
    return [...reset, ...key(world, world.hand + o.semis)];
  });
}

test('the world file keeps machine paths out', () => {
  assert.ok(!/\/Users\/|[A-Z]:\\\\/.test(raw));
  for (const t of Object.values(project.tilesets)) assert.match(t.rel, /^\.\.\/assets\/world\//);
});

test('every level names a key and passes the map checks', () => {
  assert.ok(project.levels.length >= 1);
  for (const level of project.levels) {
    assert.ok(KEYS.includes(level.fields.key), `${level.id} has no key`);
    const map = buildMap(level, regionById(level.fields.key).scale);
    assert.deepEqual(validate(map, { keys: PLACES }), []);
    for (const n of map.nodes.values()) {
      if (n.kind === 'door') assert.ok(activityById(`${map.key}:${n.game}`), `no activity ${map.key}:${n.game}`);
    }
    // A key's village holds all five of its games; an area beside it need not.
    if (!level.fields.area) assert.deepEqual([...new Set([...map.nodes.values()].filter((n) => n.kind === 'door').map((n) => n.game))].sort(), [...GAMES].sort());
  }
});

test('a village drawn for one key plays in all twelve', () => {
  for (const r of REGIONS) {
    for (const level of project.levels) assert.deepEqual(validate(buildMap(level, r.scale, r.id), { keys: PLACES }), []);
  }
});

test('notes follow from position: east a step up, north a third up', () => {
  const map = C();
  const start = map.nodes.get(map.start);
  assert.equal(start.name, 'C');
  assert.equal(at(map, start.cx + 1, start.cy).name, 'D');
  assert.equal(at(map, start.cx - 1, start.cy).name, 'B');
  assert.equal(at(map, start.cx, start.cy + 1).name, 'A');
  const g = mapFor('G');
  assert.equal(g.nodes.get(g.start).name, 'G');
  assert.equal(at(g, start.cx - 1, start.cy).name, 'F♯');
});

test('playing a neighbour steps onto it, in any octave while only steps are known; anything else stays put', () => {
  const w = new World(C(), { moves: new Set(['step']) });
  const home = w.at;
  assert.deepEqual(w.noteOn(61).map((e) => e.type), ['bump']);
  assert.deepEqual(w.noteOn(48).map((e) => e.type), ['ring']);
  assert.equal(w.at, home);
  const [step] = w.noteOn(38); // a low D
  assert.equal(step.type, 'step');
  assert.equal(step.dir, 'e');
  assert.equal(w.here.name, 'D');
  assert.deepEqual(play(w, 'C').map((e) => e.type), ['step']);
  assert.equal(w.at, home);
});

test('a door opens its game and can be walked off again', () => {
  const w = new World(C());
  const events = play(w, 'B A C');
  assert.deepEqual(events.map((e) => e.type), ['step', 'step', 'step', 'enter']);
  assert.equal(events.at(-1).game, 'find');
  assert.equal(w.options().length, 1);
  assert.deepEqual(play(w, 'A').map((e) => e.type), ['step']);
});

test('a gate that counts wins stays shut until they are won', () => {
  const map = C();
  const w = new World(map);
  play(w, 'D E F');
  const gate = w.gateHere();
  assert.equal(gate.opens, 'wins');
  assert.match(w.talk().text, /one more game/);
  assert.deepEqual(play(w, gate.name).map((e) => e.type), ['blocked']);
  assert.deepEqual(w.setWins(1).map((e) => e.type), ['open']);
  assert.deepEqual(play(w, gate.name).map((e) => e.type), ['step']);
  assert.deepEqual(w.setWins(1), []);
});

test('a chord gate opens to its chord held together, and to nothing else', () => {
  // Past the first gate, at the east end of the road: the I gate is south,
  // and the shut road out east counts wins. The chord gate is the one that speaks.
  const w = new World(C(), { wins: 1 });
  play(w, 'D E F G A B C D E');
  assert.ok(w.options().some((o) => o.shut && o.node.opens === 'wins'));
  const gate = w.gateHere();
  assert.equal(gate.numeral, 'I');
  assert.match(w.talk().text, /C, E and G/);
  const here = w.at;
  // The chord a note at a time, or a wrong grip, changes nothing and moves nobody.
  for (const m of [60, 64, 67, 76]) assert.deepEqual(w.noteOn(m).map((e) => e.type), ['tone'], 'the E you stand on, in any octave, is part of the chord');
  assert.deepEqual(w.held([60, 64]), []);
  assert.deepEqual(w.held([60, 64, 69]), []);
  assert.deepEqual(w.held([60, 64, 67, 71]), []);
  assert.equal(w.at, here);
  assert.deepEqual(w.held([48, 64, 67, 72]).map((e) => e.type), ['open']);
  assert.equal(w.gateHere().opens, 'wins', 'only the road out is still shut');
  assert.deepEqual(play(w, gate.name).map((e) => e.type), ['step']);
});

test('mist hides a stone until it has been stood on', () => {
  const w = new World(C(), { wins: 5 });
  play(w, 'D E F G');
  const east = w.options().find((o) => o.dir === 'e');
  assert.equal(east.known, false);
  play(w, 'A G');
  assert.equal(w.options().find((o) => o.dir === 'e').known, true);
});

test('the whole village can be walked from a keyboard alone, within two octaves', (t) => {
  played.length = 0;
  let resets = 0;
  const map = C();
  const w = new World(map);
  const won = new Set();
  const walk = (names) => {
    for (const e of play(w, names)) {
      assert.notEqual(e.type, 'bump', `bumped walking ${names}`);
      assert.notEqual(e.type, 'blocked', `blocked walking ${names}`);
      assert.notEqual(e.type, 'wrong-way', `went the wrong way walking ${names}`);
      if (e.type === 'reset') resets++;
      if (e.type === 'enter') {
        won.add(e.game);
        w.setWins(won.size);
      }
    }
  };
  walk('A C'); // a third south of the start, and back
  walk('B A C A'); // Find the Note, and back to the road
  walk('G F D G F E A G F E A G F E D C G F E G'); // the jetty, leaps across the pond and through the mist, to Scale Run
  walk('E F G C D E F G A E B D A'); // back round the south bank, then the shortcut: leap, leap, a third, leap to the road
  walk('B C D E F G A B C D E F G A C'); // back east, through the first gate, and north to the stair
  walk('E G B D C B A G F E D F D E F G A B C D E'); // up to the lane, the chord house, then east to the IV gate
  assert.equal(w.gateHere().numeral, 'IV');
  w.held([65, 69, 72]);
  walk('F G A C A G F E D B G E C A'); // Play It Back, then all the way down to the road
  walk('B C D E'); // east through the mist, to the I gate
  w.held([60, 64, 67]);
  walk('C A F D B G F E');
  assert.equal(w.gateHere().numeral, 'V');
  w.held([67, 71, 74]);
  walk('D C E'); // the tower
  assert.deepEqual([...won].sort(), [...GAMES].sort());
  walk('C D E F G B D F A C E'); // back up to the road
  walk('F G'); // and east through the gate to the road out
  assert.equal(w.here.kind, 'exit');
  assert.equal(w.here.to, 'G');
  walk('F E D C B A G F E D C B A G F E D C B A G F');
  assert.equal(w.here.to, 'F');
  assert.equal(w.visited.size, map.nodes.size);
  assert.deepEqual(played.filter((m) => !inRange(m)), [], 'every key played is between C3 and C5');
  t.diagnostic(`octave resets on two octaves: ${resets}`);
});

test('a saved visit is restored, and survives stones that no longer exist', () => {
  const map = C();
  const w = new World(map);
  play(w, 'D E');
  const again = new World(map, { saved: { ...w.snapshot(), visited: [...w.visited, 'gone'] } });
  assert.equal(again.at, w.at);
  assert.equal(again.visited.size, w.visited.size);
  assert.equal(new World(map, { saved: { at: 'gone', visited: [], open: [] } }).at, map.start);
});

test('signs speak in the key of the village', () => {
  const f = new World(mapFor('F'));
  assert.match(f.talk().text, /The town has gone quiet/);
  // South of the start a sign names notes: in F major they are F and D.
  f.noteOn(60 + 2);
  assert.equal(f.here.name, 'D');
  assert.match(f.talk().text, /South of F lies the D below/);
  assert.ok(mapFor('G').talkers.some((t) => /G major/.test(t.text)));
});

// A tiny village drawn in code: Start at the origin, then stones at (x, y).
const tiny = (cells) => ({
  id: 't',
  w: 9,
  h: 9,
  fields: { key: 'C' },
  entities: [{ id: 'start', kind: 'Start', cx: 4, cy: 4, fields: {} }, ...cells.map(([cx, cy], i) => ({ id: `s${i}`, kind: 'Stone', cx, cy, fields: {} }))],
});

test('two stones north with nothing between is a leap a 5th up; two south a 5th down', () => {
  const map = buildMap(tiny([[4, 2], [4, 6]]), regionById('C').scale, 'C');
  const w = new World(map);
  assert.deepEqual(w.options().map((o) => [o.dir, o.leap, o.node.name]), [['n', true, 'G'], ['s', true, 'F']]);
  const [step] = w.noteOn(67);
  assert.equal(step.type, 'step');
  assert.equal(step.leap, true);
  assert.equal(w.here.name, 'G');
  assert.equal(play(w, 'C')[0].leap, true); // and back down
  const g = new World(buildMap(tiny([[4, 2], [4, 6]]), regionById('G').scale, 'G'));
  assert.deepEqual(g.options().map((o) => o.node.name), ['D', 'C']);
});

test('a stone between is stepped on, never leapt over', () => {
  const map = buildMap(tiny([[4, 3], [4, 2]]), regionById('C').scale, 'C');
  assert.deepEqual(map.nodes.get('start').next.map((x) => [x.dir, !!x.leap]), [['n', false]]);
  assert.deepEqual(new World(map).noteOn(67).map((e) => e.type), ['bump']);
});

test('a gate cannot be leapt to', () => {
  const level = tiny([[4, 5], [3, 2], [5, 2]]);
  level.entities.push({ id: 'g', kind: 'Gate', cx: 4, cy: 2, fields: { opens: 'Wins', needs: 1 } });
  assert.ok(validate(buildMap(level, regionById('C').scale, 'C')).some((s) => /leapt to/.test(s)));
});

test('in C, every leap is a perfect 5th, in every key', () => {
  for (const r of REGIONS) {
    const map = buildMap(village, r.scale, r.id);
    for (const n of map.nodes.values()) {
      for (const x of n.next.filter((x) => x.leap)) {
        const o = map.nodes.get(x.id);
        const up = x.dir === 'n' ? o.pc - n.pc : n.pc - o.pc;
        assert.equal(((up % 12) + 12) % 12, 7, `${r.id}: ${n.name} to ${o.name} at ${n.cx},${n.cy}`);
      }
    }
  }
});

test('the village needs leaps: without them the pond and the Scale Run door are out of reach', () => {
  const level = village;
  const off = buildMap(level, regionById('C').scale, 'C', { moves: ['step', '3rd'] });
  const all = reach(off, () => true);
  const lost = [...off.nodes.values()].filter((n) => !all.has(n.id));
  assert.ok(lost.some((n) => n.kind === 'door' && n.game === 'run'));
  assert.ok(lost.filter((n) => n.hidden).length >= 4, 'the mist is crossed by leaping');
  assert.equal(validate(C(), { keys: PLACES }).length, 0);
});

test('leaps never get round a gate: the roads out stay shut until all five games are won', () => {
  const map = C();
  for (let wins = 0; wins < 5; wins++) {
    const seen = reach(map, (g) => g.opens === 'chord' || g.needs <= wins);
    const exits = [...map.nodes.values()].filter((n) => n.kind === 'exit' && seen.has(n.id));
    assert.deepEqual(exits, [], `with ${wins} wins`);
  }
  const north = reach(map, (g) => g.opens === 'chord');
  assert.ok(![...map.nodes.values()].some((n) => n.kind === 'door' && n.game === 'chord' && north.has(n.id)));
});

test('the jetty explains the leap, and the shortcut back to the road opens from inside', () => {
  const w = new World(C());
  play(w, 'B A G F D');
  assert.equal(w.here.cy, 14);
  assert.match(w.talk().text, /From D, play the G below/);
  assert.deepEqual(w.options().map((o) => [o.leap, o.node.name]), [[false, 'F'], [true, 'G']]);
  // From the road, the shortcut's far end is hidden in mist: no note is shown.
  const road = new World(C());
  play(road, 'B A G F E D C B A');
  const s = road.options().find((o) => o.leap);
  assert.equal(s.known, false);
});

// ── octaves ──

test('for now a move is its note in any octave: a 7th up is a step down, a 6th up a 3rd down, and no hand to move', () => {
  const w = new World(C());
  w.noteOn(60);
  const [west] = w.noteOn(71); // B, a 7th up from C
  assert.deepEqual([west.type, west.dir], ['step', 'w']);
  assert.equal(w.noteOn(48)[0].type, 'step', 'back east to C, two octaves down');
  const [south] = w.noteOn(69); // A, a 6th up from C
  assert.deepEqual([south.type, south.dir], ['step', 's']);
  assert.deepEqual(w.noteOn(45).map((e) => e.type), ['ring'], 'the note stood on, in another octave, only rings');
});

// ── real keys, the stricter rule kept for when 7ths matter on the map ──

test('north is up the keyboard and south is down: a 3rd must go the way the map goes', () => {
  const w = new World(C(), { real: KEYBOARD_REAL });
  assert.deepEqual(w.noteOn(60).map((e) => e.type), ['ring']); // the hand lands on middle C
  const [up] = w.noteOn(69); // the A above is a 6th up, not south
  assert.deepEqual([up.type, up.want, up.up, up.dir], ['wrong-way', 57, false, 's']);
  assert.equal(w.here.start, true, 'the wrong way moves nobody');
  assert.equal(w.hand, 60, 'nor the hand');
  assert.equal(w.noteOn(57)[0].type, 'step'); // the A below
  assert.equal(w.here.name, 'A');
  const [down] = w.noteOn(48); // north again, but to the C below
  assert.deepEqual([down.type, down.want, down.up], ['wrong-way', 60, true]);
  assert.equal(w.noteOn(60)[0].type, 'step');
  assert.equal(w.here.start, true);
});

test('a step goes in any octave until the 3rd is learned, and then keeps to the keyboard too', () => {
  const moves = new Set(['step']);
  const w = new World(C(), { moves, real: KEYBOARD_REAL });
  w.noteOn(60);
  assert.equal(w.noteOn(74)[0].type, 'step'); // D, an octave and a step up
  assert.equal(w.hand, 74);
  assert.equal(w.noteOn(48)[0].type, 'step'); // C, back down two octaves
  assert.equal(w.hand, 48);
  moves.add('3rd');
  const [wrong] = w.noteOn(62); // D an octave up is not east of C3
  assert.deepEqual([wrong.type, wrong.want, wrong.up], ['wrong-way', 50, true]);
  assert.equal(w.noteOn(50)[0].type, 'step');
  assert.equal(w.noteOn(36 + 12)[0].type, 'step', 'west, a step down');
});

test('out of keys: the note you stand on, in another octave, moves the hand and not you', () => {
  const w = new World(C(), { real: KEYBOARD_REAL });
  w.noteOn(48); // C3, the bottom of the keys
  const south = w.options().find((o) => o.dir === 's');
  assert.equal(south.midi, 45, 'the A below C3 is off the bottom');
  const [reset] = w.noteOn(60);
  assert.deepEqual(reset, { type: 'reset', midi: 60, from: 48 });
  assert.equal(w.here.start, true);
  assert.equal(w.options().find((o) => o.dir === 's').midi, 57);
  assert.equal(w.noteOn(57)[0].type, 'step');
});

test('until a note is played the hand is free, and released again on coming back', () => {
  const w = new World(C());
  assert.equal(w.options().find((o) => o.dir === 's').midi, null);
  assert.equal(w.noteOn(81)[0].type, 'step'); // A5, a 3rd "south" anywhere: the first note anchors the hand
  assert.equal(w.hand, 81);
  w.release();
  assert.equal(w.hand, null);
  assert.equal(w.noteOn(36)[0].type, 'step'); // C2, north again, from wherever
});

test('chord tones, bumps and blocked moves leave the hand where it is', () => {
  const w = new World(C());
  w.noteOn(62);
  w.noteOn(61);
  assert.equal(w.hand, 62);
});

test('a move not learned yet is not a way out: playing it says so and moves nobody', () => {
  const moves = new Set(['step', '3rd']);
  const map = buildMap(tiny([[4, 2], [5, 4]]), regionById('C').scale, 'C');
  const w = new World(map, { moves });
  assert.deepEqual(w.options().map((o) => o.dir), ['e']);
  assert.deepEqual(w.noteOn(67).map((e) => [e.type, e.move]), [['unlearned', '5th']]);
  assert.equal(w.here.start, true);
  moves.add('5th');
  assert.equal(w.noteOn(67)[0].leap, true);
});

test('a talker who teaches a move teaches it once, to whoever stands beside them', () => {
  const level = tiny([[5, 4], [6, 4], [6, 2]]);
  level.entities.push({ id: 'teacher', kind: 'Villager', cx: 7, cy: 5, fields: { text: 'Leap!', teaches: '5th' } });
  const moves = new Set(['step', '3rd']);
  const w = new World(buildMap(level, regionById('C').scale, 'C'), { moves });
  assert.deepEqual(w.noteOn(62).map((e) => e.type), ['step']);
  assert.deepEqual(w.noteOn(64).map((e) => e.type), ['step', 'learn']);
  assert.ok(moves.has('5th'));
  assert.equal(w.options().find((o) => o.leap).node.name, 'B');
  assert.deepEqual(w.noteOn(62).map((e) => e.type), ['step']);
});

// ── the Meadow, before the village ──

test('the Meadow is walked with steps alone until the villager teaches the 3rd, and ends on the road into C', () => {
  played.length = 0;
  const level = project.levels.find((l) => placeOf(l) === 'C:Meadow');
  assert.ok(level, 'there is a Meadow');
  const moves = new Set(['step']);
  const w = new World(buildMap(level, regionById('C').scale, 'C'), { moves });
  assert.match(w.talk().text, /Play D, the stone east of you/);
  assert.deepEqual(w.options().map((o) => o.dir), ['e']);
  const events = [];
  const walk = (names) => events.push(...play(w, names));
  walk('D E F G');
  assert.ok(!moves.has('3rd'));
  walk('A');
  assert.equal(events.at(-1).type, 'learn');
  assert.ok(moves.has('3rd'));
  assert.match(w.talk().text, /South is a 3rd down/);
  walk('F D B'); // down the hill by 3rds
  walk('A G F E D C'); // west along it
  walk('A F D B G E'); // the long stair down
  walk('F G A B C'); // east along the foot of the hill
  walk('E G A'); // up by 3rds, and out
  assert.equal(w.here.kind, 'exit');
  assert.equal(w.here.to, 'C');
  for (const e of events) assert.ok(!['bump', 'blocked', 'wrong-way', 'unlearned'].includes(e.type), `${e.type} at ${JSON.stringify(e)}`);
  assert.deepEqual(played.filter((m) => !inRange(m)), []);
  assert.equal(w.visited.size, w.map.nodes.size);
});

test('in C, the leap is learned on the jetty, and the village is walked with what the Meadow taught', () => {
  const moves = new Set(['step', '3rd']);
  const w = new World(C(), { moves });
  const events = play(w, 'B A G F D');
  assert.deepEqual(events.map((e) => e.type), ['step', 'step', 'step', 'step', 'step', 'learn']);
  assert.equal(events.at(-1).move, '5th');
  assert.match(w.talk().text, /you can leap it/);
  // Before the jetty there is no leap to take; from it, G across the water.
  assert.ok(w.options().some((o) => o.leap && o.node.name === 'G'));
  const more = play(w, 'G F E A G F E A G F E D C G F E G');
  for (const e of more) assert.ok(!['bump', 'blocked', 'wrong-way', 'unlearned'].includes(e.type), JSON.stringify(e));
  assert.ok(more.some((e) => e.type === 'enter' && e.game === 'run'));
});

test('without the leap, the jetty is as far as the pond goes', () => {
  const map = C();
  const w = new World(map, { moves: new Set(['step', '3rd']) });
  const seen = reach(buildMap(village, regionById('C').scale, 'C', { moves: ['step', '3rd'] }), () => true);
  assert.ok(![...map.nodes.values()].some((n) => n.kind === 'door' && n.game === 'run' && seen.has(n.id)));
  assert.equal(w.moves.has('5th'), false);
});

test('only the Meadow names the notes of the ways on; a level without the field names none', () => {
  const named = project.levels.filter((l) => l.fields.notes === true).map(placeOf);
  assert.deepEqual(named, ['C:Meadow']);
  for (const l of project.levels) assert.equal(!!l.fields.notes, placeOf(l) === 'C:Meadow');
});

test('arrow keys walk the land without a note, and let go of the hand; a leap still has to be played', () => {
  const w = new World(C(), { moves: new Set(['step']) });
  w.noteOn(60);
  assert.equal(w.hand, 60);
  const [step] = w.walk('e');
  assert.equal(step.type, 'step');
  assert.equal(step.walked, true);
  assert.equal(w.here.name, 'D');
  assert.equal(w.hand, null);
  assert.deepEqual(w.walk('w').map((e) => e.type), ['step']);
  // North is a 3rd, not learned yet.
  const north = w.options(true).find((x) => x.dir === 'n' && !x.leap);
  if (north) assert.equal(w.walk('n')[0].type, 'unlearned');

  // Somewhere on the map a leap is the only way in some direction: walking it asks for the note.
  const map = C();
  const all = new World(map, { moves: new Set(['step', '3rd', '5th']) });
  const spot = [...map.nodes.values()].find((n) => {
    const dirs = n.next.filter((x) => x.leap).map((x) => x.dir);
    return dirs.some((d) => !n.next.some((x) => x.dir === d && !x.leap));
  });
  assert.ok(spot, 'the village has a leap');
  all.at = spot.id;
  const dir = spot.next.find((x) => x.leap).dir;
  const [e] = all.walk(dir);
  assert.equal(e.type, 'play-to-leap');
  assert.equal(all.at, spot.id);
});
