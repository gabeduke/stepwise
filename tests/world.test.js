import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { levelByKey, parseProject } from '../js/ldtk.js';
import { GAMES, World, buildMap, validate } from '../js/world.js';
import { REGIONS, activityById, regionById } from '../js/regions.js';
const KEYS = REGIONS.map((r) => r.id);

// The tests read the file LDtk saves, so a hand edit that breaks the village
// fails here.
const raw = readFileSync(new URL('../world/stepwise.ldtk', import.meta.url), 'utf8');
const project = parseProject(JSON.parse(raw));
const mapFor = (key, level = project.levels[0]) => buildMap(level, regionById(key).scale, key);
const C = () => mapFor('C');
const at = (map, x, y) => map.byCell.get(`${x},${y}`);
const pcOf = (name) => ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 })[name];
const play = (world, names) => names.split(' ').flatMap((n) => world.noteOn(60 + pcOf(n)));

test('the world file keeps machine paths out', () => {
  assert.ok(!/\/Users\/|[A-Z]:\\\\/.test(raw));
  for (const t of Object.values(project.tilesets)) assert.match(t.rel, /^\.\.\/assets\/world\//);
});

test('every level names a key and passes the map checks', () => {
  assert.ok(project.levels.length >= 1);
  for (const level of project.levels) {
    assert.ok(KEYS.includes(level.fields.key), `${level.id} has no key`);
    const map = buildMap(level, regionById(level.fields.key).scale);
    assert.deepEqual(validate(map, { keys: KEYS }), []);
    for (const n of map.nodes.values()) {
      if (n.kind === 'door') assert.ok(activityById(`${map.key}:${n.game}`), `no activity ${map.key}:${n.game}`);
    }
    assert.deepEqual([...new Set([...map.nodes.values()].filter((n) => n.kind === 'door').map((n) => n.game))].sort(), [...GAMES].sort());
  }
});

test('a village drawn for one key plays in all twelve', () => {
  for (const r of REGIONS) {
    for (const level of project.levels) assert.deepEqual(validate(buildMap(level, r.scale, r.id), { keys: KEYS }), []);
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

test('playing a neighbour steps onto it, in any octave; anything else stays put', () => {
  const w = new World(C());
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
  play(w, 'D E');
  const gate = w.gateHere();
  assert.equal(gate.opens, 'wins');
  assert.match(w.talk().text, /one more game/);
  assert.deepEqual(play(w, gate.name).map((e) => e.type), ['blocked']);
  assert.deepEqual(w.setWins(1).map((e) => e.type), ['open']);
  assert.deepEqual(play(w, gate.name).map((e) => e.type), ['step']);
  assert.deepEqual(w.setWins(1), []);
});

test('a chord gate opens to its chord held together, and to nothing else', () => {
  const w = new World(C());
  play(w, 'A F');
  const gate = w.gateHere();
  assert.equal(gate.numeral, 'I');
  assert.match(w.talk().text, /C, E and G/);
  const here = w.at;
  // The chord a note at a time, or a wrong grip, changes nothing and moves nobody.
  for (const m of [60, 64, 67]) assert.deepEqual(w.noteOn(m).map((e) => e.type), ['tone']);
  assert.deepEqual(w.held([60, 64]), []);
  assert.deepEqual(w.held([60, 64, 69]), []);
  assert.deepEqual(w.held([60, 64, 67, 71]), []);
  assert.equal(w.at, here);
  assert.deepEqual(w.held([48, 64, 67, 72]).map((e) => e.type), ['open']);
  assert.equal(w.gateHere(), null);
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

test('the whole village can be walked from a keyboard alone', () => {
  const map = C();
  const w = new World(map);
  const won = new Set();
  const walk = (names) => {
    for (const e of play(w, names)) {
      assert.notEqual(e.type, 'bump', `bumped walking ${names}`);
      assert.notEqual(e.type, 'blocked', `blocked walking ${names}`);
      if (e.type === 'enter') {
        won.add(e.game);
        w.setWins(won.size);
      }
    }
  };
  walk('B A C A'); // Find the Note, and back to the road
  walk('G F E D F D'); // Scale Run
  walk('E F G A B C D E G'); // back east, through the first gate
  walk('B D F A G F E D F D E F G A B C D E'); // up to the lane, the chord house, then east to the IV gate
  assert.equal(w.gateHere().numeral, 'IV');
  w.held([65, 69, 72]);
  walk('F G A C A G F E D C B A F D B G'); // Play It Back, then all the way down to the road
  walk('E D C A F'); // home, and south to the I gate
  w.held([60, 64, 67]);
  walk('D B G E F');
  assert.equal(w.gateHere().numeral, 'V');
  w.held([67, 71, 74]);
  walk('G A B C E'); // the tower
  assert.deepEqual([...won].sort(), [...GAMES].sort());
  walk('C B A G F E G B D F A C'); // home again
  walk('D E F G A B C D E F G'); // east through the mist to the road out
  assert.equal(w.here.kind, 'exit');
  assert.equal(w.here.to, 'G');
  walk('F E D C B A G F E D C B A G F E D C B A G F');
  assert.equal(w.here.to, 'F');
  assert.equal(w.visited.size, map.nodes.size);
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
  assert.match(f.talk().text, /Every stone is a note/);
  // South of the start a sign names notes: in F major they are F and D.
  f.noteOn(60 + 2);
  assert.equal(f.here.name, 'D');
  assert.match(f.talk().text, /South of F lies D/);
  assert.ok(mapFor('G').talkers.some((t) => /G major/.test(t.text)));
});
