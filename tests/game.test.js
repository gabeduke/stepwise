import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, solve, tokenSemis } from '../js/game.js';
import { LEVELS, levelById, makeWell } from '../js/levels.js';
import { INTERVALS, midiOf, noteName, parseChord } from '../js/theory.js';

// A small seeded generator so echo levels can be replayed.
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// Press the keys a player would press for a token like '-m3'.
function press(game, token) {
  const m = /^(-?)(m?)([2-8]|t)$/.exec(token);
  const events = [];
  if (m[2]) events.push(...game.key('m'));
  events.push(...game.key(m[3], !!m[1]));
  return events;
}

test('theory basics', () => {
  assert.equal(midiOf('C4'), 60);
  assert.equal(midiOf('Bb2'), 46);
  assert.equal(noteName(61), 'C♯4');
  assert.equal(noteName(61, true), 'D♭4');
  assert.deepEqual(parseChord('Am').pcs, [9, 0, 4]);
  assert.deepEqual(parseChord('G7').pcs, [7, 11, 2, 5]);
  assert.equal(tokenSemis('-m3'), -3);
  assert.equal(tokenSemis('8'), 12);
});

test('every interval a level uses has a name and keys', () => {
  for (const L of LEVELS) for (const v of L.verbs) assert.ok(INTERVALS[v], `${L.id} verb ${v}`);
});

test('level data is well formed', () => {
  const ids = new Set();
  for (const L of LEVELS) {
    assert.ok(!ids.has(L.id), `duplicate id ${L.id}`);
    ids.add(L.id);
    assert.ok(L.tiles[L.start].solid && !L.tiles[L.start].veiled, `${L.id} start is a visible stone`);
    assert.ok(L.tiles[L.goal].solid && !L.tiles[L.goal].veiled, `${L.id} goal is a visible stone`);
    assert.ok(L.intro.length && L.tips.length && L.outro, `${L.id} has its words`);
    for (const g of L.gates) assert.ok(g.before > 0 && g.before < L.tiles.length, `${L.id} gate in range`);
    for (const [i, t] of L.tiles.entries()) {
      if (t.echo) assert.ok(t.solid && !t.veiled, `${L.id} echo stone ${i} is a visible stone`);
    }
    assert.ok(L.base + L.tiles.length - 1 <= 105, `${L.id} top note is not shrill`);
  }
});

for (const L of LEVELS) {
  if (L.solution) {
    test(`${L.id} ${L.title}: the intended route wins at par`, () => {
      const g = new Game(L);
      let events = [];
      for (const token of L.solution) {
        assert.equal(g.won, false, `won early before ${token}`);
        events = press(g, token);
        assert.ok(events.some((e) => e.type === 'move'), `${token} from ${g.pos} did not land: ${JSON.stringify(events)}`);
      }
      assert.equal(g.won, true);
      assert.equal(g.moves, L.par);
      assert.equal(g.falls, 0);
      assert.equal(g.stars(), 3);
      assert.equal(g.open.size, L.gates.length, 'every gate was needed');
    });
  }

  test(`${L.id} ${L.title}: solvable, and par is fair, for every roll of the echoes`, () => {
    const lengths = new Set();
    for (let seed = 1; seed <= 24; seed++) {
      const g = new Game(L, { rng: seeded(seed) });
      const path = solve(g);
      assert.ok(path, `no route (seed ${seed})`);
      assert.ok(path.length <= L.par, `par ${L.par} is beaten by nothing shorter than ${path.length}`);
      lengths.add(path.length);
    }
    // Par should be the best possible, except the finale, which rewards a shortcut.
    if (L.id !== '4-3') assert.deepEqual([...lengths], [L.par], `best routes ${[...lengths]} vs par ${L.par}`);
  });
}

test('minor has no meaning for perfect intervals', () => {
  const g = new Game(levelById('3-1'));
  g.key('m');
  const ev = g.key('5');
  assert.equal(ev.find((e) => e.type === 'blocked').why, 'noMinor');
  assert.equal(g.pos, 0);
  assert.equal(g.moves, 0);
  assert.deepEqual(g.pending, { minor: false, down: false });
});

test('an interval not yet learned is refused without costing a move', () => {
  const g = new Game(levelById('1-1'));
  const ev = g.key('3');
  assert.equal(ev.find((e) => e.type === 'blocked').why, 'locked');
  assert.equal(g.moves, 0);
});

test('leaping onto an empty slot is a fall, and you stay put', () => {
  const g = new Game(levelById('1-2'));
  g.key('m');
  const ev = g.key('2'); // C up a half step: C♯ is not there
  assert.ok(ev.some((e) => e.type === 'fall'));
  assert.equal(g.pos, 0);
  assert.equal(g.falls, 1);
  assert.equal(g.moves, 1);
});

test('mist: a false stone dissolves and stays gone', () => {
  const g = new Game(levelById('1-4'));
  assert.equal(g.look(1), 'veiled');
  g.key('m');
  const ev = g.key('2');
  assert.ok(ev.some((e) => e.type === 'reveal' && e.real === false));
  assert.equal(g.look(1), 'gap');
  g.key('2');
  assert.equal(g.look(2), 'stone');
  assert.equal(g.pos, 2);
});

test('a shut gate blocks the leap and names its notes', () => {
  const g = new Game(levelById('2-2'));
  g.key('3'); // C -> E
  g.key('m');
  g.key('3'); // E -> G, gate opens
  assert.equal(g.open.size, 1);
  const h = new Game(levelById('3-2'));
  h.key('8'); // straight to C, without playing F major
  const ev = h.key('8');
  const blocked = ev.find((e) => e.type === 'blocked');
  assert.equal(blocked.why, 'gate');
  assert.match(blocked.text, /F, A, C/);
  assert.equal(h.pos, 12);
});

test('shift and the - prefix both descend', () => {
  const a = new Game(levelById('1-3'));
  a.key('m');
  a.key('2', true);
  assert.equal(a.pos, 11);
  const b = new Game(levelById('1-3'));
  b.key('-');
  b.key('m');
  b.key('2');
  assert.equal(b.pos, 11);
});

test('echo stones: only the sung interval holds, and it re-rolls', () => {
  const L = levelById('2-4');
  const seen = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const g = new Game(L, { rng: seeded(seed) });
    const ans = g.echo.get(0);
    seen.add(ans);
    assert.deepEqual(g.listen(), [{ type: 'echo', index: 0, semis: ans }]);
    const wrong = ans === 1 ? 2 : 1;
    assert.ok(g.move(wrong).some((e) => e.type === 'fall'));
    assert.equal(g.look(wrong), 'gap');
    assert.ok(g.move(ans).some((e) => e.type === 'move'));
  }
  assert.deepEqual([...seen].sort(), [1, 2]);
});

test('a MIDI note leaps straight to that pitch', () => {
  const g = new Game(levelById('2-1'));
  const ev = g.toMidi(64); // E4 from C4
  assert.equal(ev.find((e) => e.type === 'move').semis, 4);
  assert.equal(g.pos, 4);
  g.toMidi(79); // G5: folded into reach as G4
  assert.equal(g.pos, 7);
});

test('stars reward a clean run at par', () => {
  const g = new Game(levelById('1-1'));
  for (let k = 0; k < 6; k++) g.key('2');
  assert.equal(g.won, true);
  assert.equal(g.stars(), 3);
  const h = new Game(levelById('1-2'));
  h.key('m');
  h.key('2'); // a fall
  for (const t of levelById('1-2').solution) press(h, t);
  assert.equal(h.won, true);
  assert.equal(h.stars(), 2);
});

test('the Echo Well: every generated round is winnable and stays in range', () => {
  for (let seed = 1; seed <= 150; seed++) {
    const rng = seeded(seed);
    const round = 1 + (seed % 9);
    const L = makeWell(round, rng);
    assert.equal(L.tiles.filter((t) => t.echo).length, 3);
    assert.ok(L.base + L.tiles.length - 1 <= 96, `top note ${L.base + L.tiles.length - 1}`);
    for (const t of L.tiles) if (t.echo) assert.equal(t.echo.options.length, round > 4 ? 3 : 2);
    const g = new Game(L, { rng });
    const path = solve(g);
    assert.ok(path, `no route (seed ${seed})`);
    assert.ok(path.length <= L.par);
    // An echo can never be skipped: the next stone is out of reach from the last.
    const stones = L.tiles.map((t, i) => (t.solid && !t.veiled ? i : -1)).filter((i) => i >= 0);
    for (let k = 1; k < stones.length; k++) assert.ok(stones[k] - stones[k - 1] > 12);
  }
});
