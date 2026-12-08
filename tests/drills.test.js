import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drill, FIND_TUNES } from '../js/drills.js';
import { Game, solve, tokenSemis } from '../js/game.js';
import { REGIONS, activityById, homeMidi, isCleared, isOpen, neighbours, regionById, regionByPc } from '../js/regions.js';
import { mod12, spellMajor } from '../js/theory.js';

const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const types = (events) => events.map((e) => e.type);
const drillOf = (id, seed = 1) => new Drill(activityById(id).drill, { rng: seeded(seed) });
// A midi note with this pitch class, in the octave from C4.
const at = (pc) => 60 + mod12(pc);

test('major keys are spelled with every letter once', () => {
  assert.deepEqual(spellMajor('C'), ['C', 'D', 'E', 'F', 'G', 'A', 'B']);
  assert.deepEqual(spellMajor('F'), ['F', 'G', 'A', 'B♭', 'C', 'D', 'E']);
  assert.deepEqual(spellMajor('B'), ['B', 'C♯', 'D♯', 'E', 'F♯', 'G♯', 'A♯']);
  assert.deepEqual(spellMajor('F♯'), ['F♯', 'G♯', 'A♯', 'B', 'C♯', 'D♯', 'E♯']);
  assert.deepEqual(spellMajor('D♭'), ['D♭', 'E♭', 'F', 'G♭', 'A♭', 'B♭', 'C']);
  for (const r of REGIONS) assert.equal(new Set(r.names.map((n) => n[0])).size, 7, r.id);
});

test('the map is the circle of fifths, opening outward from C', () => {
  assert.equal(REGIONS.length, 12);
  assert.equal(new Set(REGIONS.map((r) => r.tonic)).size, 12);
  REGIONS.forEach((r, i) => assert.equal(mod12(REGIONS[(i + 1) % 12].tonic - r.tonic), 7, `${r.id} to the next key`));
  assert.deepEqual(neighbours(regionById('C')).map((r) => r.id), ['G', 'F']);
  assert.equal(regionByPc(67).id, 'G');

  const stars = {};
  assert.deepEqual(REGIONS.filter((r) => isOpen(r, stars)).map((r) => r.id), ['C']);
  for (const a of regionById('C').activities.slice(0, 4)) stars[a.id] = 1;
  assert.equal(isCleared(regionById('C'), stars), false, 'four of five is not cleared');
  assert.equal(isOpen(regionById('G'), stars), false);
  stars['C:spire'] = 2;
  assert.equal(isCleared(regionById('C'), stars), true);
  assert.deepEqual(REGIONS.filter((r) => isOpen(r, stars)).map((r) => r.id), ['C', 'G', 'F']);
  assert.equal(REGIONS.every((r) => isOpen(r, {}, true)), true, '?all opens everything');
});

test('one road into each key, from the side nearer C', () => {
  const clear = (...keys) => Object.fromEntries(keys.flatMap((k) => regionById(k).activities.map((a) => [a.id, 1])));
  const opened = (stars) => REGIONS.filter((r) => isOpen(r, stars)).map((r) => r.id);
  assert.deepEqual(opened(clear('D')), ['C', 'A'], 'D cleared opens A, the key past it, and not G: G is reached from C');
  assert.deepEqual(opened(clear('C', 'G')), ['C', 'G', 'D', 'F']);
  assert.ok(!isOpen(regionById('D♭'), clear('F♯')), 'F♯ cleared does not open D♭');
  assert.ok(isOpen(regionById('D♭'), clear('A♭')));
  assert.ok(isOpen(regionById('F♯'), clear('B')));
});

test('every region has five activities that fit a 25-key controller', () => {
  for (const r of REGIONS) {
    assert.deepEqual(r.activities.map((a) => a.kind), ['find', 'run', 'chord', 'ear', 'spire'], r.id);
    for (const a of r.activities) assert.equal(activityById(a.id), a);
    const top = homeMidi(r) + 12;
    assert.ok(homeMidi(r) >= 48 && top <= 72, `${r.id} sits inside C3 to C5`);
    const spire = r.activities[4].level;
    assert.equal(spire.base, homeMidi(r));
    assert.equal(spire.base + spire.goal, top);
  }
});

test('find: the named note wins in any octave, a wrong note is a miss', () => {
  for (const r of REGIONS) {
    const d = drillOf(`${r.id}:find`, r.slot + 3);
    assert.equal(d.total, 8);
    let prompt = d.promptEvent();
    const names = [];
    for (let i = 0; i < d.total; i++) {
      assert.ok(r.names.includes(prompt.name), `${prompt.name} is in ${r.id}`);
      if (i) assert.notEqual(prompt.name, names[i - 1], 'never the same note twice running');
      names.push(prompt.name);
      const pc = r.scale.find((n) => n.name === prompt.name).pc;
      const events = d.noteOn(at(pc) + (i % 2 ? 12 : -12));
      assert.equal(events[0].type, 'hit');
      prompt = events[1];
    }
    assert.equal(prompt.type, 'win');
    assert.equal(prompt.stars, 3);
  }
  const d = drillOf('C:find');
  const want = regionById('C').scale.find((n) => n.name === d.promptEvent().name).pc;
  const miss = d.noteOn(at(want + 1));
  assert.deepEqual(types(miss), ['miss']);
  assert.equal(miss[0].tries, 1);
  assert.equal(d.noteOn(at(want + 1))[0].tries, 2);
  assert.deepEqual(d.answer().pcs, [want]);
  assert.equal(d.index, 0, 'a miss on the first round loses nothing');
});

test('find: a miss loses a round and the note before is asked again, so the tune keeps its order', () => {
  const d = drillOf('C:find', 7);
  const pcOf = (name) => regionById('C').scale.find((n) => n.name === name).pc;
  for (let i = 0; i < 3; i++) d.noteOn(at(pcOf(d.promptEvent().name)));
  const asked = d.promptEvent().name;
  const events = d.noteOn(at(pcOf(asked) + 1));
  assert.deepEqual(types(events), ['miss', 'back', 'prompt']);
  assert.equal(d.index, 2);
  assert.equal(d.total, 8);
  // The notes make a tune, so it keeps its order: the note before is asked again.
  assert.equal(d.promptEvent().name, d.tune.map((x) => 'CDEFGAB'[x % 7])[2]);
  assert.equal(d.targets[7].name, 'CDEFGAB'[d.tune[7] % 7], 'the tune still ends where it did');
  void asked;
  assert.equal(d.misses, 1);
  for (let i = 0; i < 20 && !d.won; i++) d.noteOn(at(pcOf(d.promptEvent().name)));
  assert.equal(d.won, true);
  assert.equal(d.stars(), 2);
});

test('run: the scale up and down by note name, in order, in any octave', () => {
  const up = [0, 2, 4, 5, 7, 9, 11, 12];
  const route = [...up, ...up.slice(0, -1).reverse()];
  for (const r of REGIONS) {
    // Once from the low keynote, and once squeezed into the one octave the
    // computer keyboard's A row has (C4 to C5), wrapping where it must.
    for (const place of [(off) => homeMidi(r) + off, (off) => at(r.tonic + off)]) {
      const d = drillOf(`${r.id}:run`);
      assert.equal(d.total, 15);
      let last;
      for (const off of route) {
        const note = place(off);
        assert.ok(note >= 48 && note <= 72, 'stays on a 25-key keyboard');
        last = d.noteOn(note);
      }
      assert.deepEqual(types(last), ['hit', 'win'], r.id);
      assert.equal(d.stars(), 3);
    }
  }
  const d = drillOf('G:run');
  assert.deepEqual(types(d.noteOn(60)), ['miss'], 'C does not start G major');
  assert.deepEqual(d.answer(), { pcs: [7] });
  assert.deepEqual(types(d.noteOn(67)), ['hit', 'prompt']);
  assert.deepEqual(types(d.noteOn(71)), ['miss', 'back', 'prompt'], 'B is in the key, but A comes first: back to G');
  assert.equal(d.promptEvent().degree, 1);
  assert.deepEqual(types(d.noteOn(67)), ['hit', 'prompt']);
  assert.deepEqual(types(d.noteOn(69 + 12)), ['hit', 'prompt'], 'any octave of the next note');
  for (const n of [71, 72, 74, 76]) assert.deepEqual(types(d.noteOn(n)), ['hit', 'prompt']);
  const tries = d.noteOn(77);
  assert.deepEqual(types(tries), ['miss', 'back', 'prompt'], 'F natural is not in G major');
  assert.equal(tries[0].index, 6);
  assert.equal(d.index, 5, 'and E has to be played again');
  assert.deepEqual(types(d.noteOn(76)), ['hit', 'prompt']);
  assert.deepEqual(types(d.noteOn(78)), ['hit', 'prompt']);
  const p = d.promptEvent();
  assert.equal(p.degree, 8);
  assert.equal(p.name, undefined, 'a run never names the next note');
  assert.equal(d.stars(), 1);
});

test('chord: held together, any inversion; one wrong grip is one miss', () => {
  for (const r of REGIONS) {
    const d = drillOf(`${r.id}:chord`);
    assert.deepEqual(d.targets.map((c) => c.numeral), ['I', 'IV', 'V', 'I']);
    assert.deepEqual(d.targets[0].pcs.map((pc) => mod12(pc - r.tonic)), [0, 4, 7]);
    assert.deepEqual(d.targets[1].pcs.map((pc) => mod12(pc - r.tonic)), [5, 9, 0]);
    assert.deepEqual(d.targets[2].pcs.map((pc) => mod12(pc - r.tonic)), [7, 11, 2]);
    let last;
    for (const c of d.targets) {
      d.held([]);
      last = d.held(c.pcs.map((pc) => at(pc)).reverse());
    }
    assert.deepEqual(types(last), ['hit', 'win'], r.id);
  }
  const d = drillOf('C:chord');
  assert.equal(d.promptEvent().label, 'C');
  assert.deepEqual(d.noteOn(60), [], 'single notes are not how chords are played');
  assert.deepEqual(d.held([60]), []);
  assert.deepEqual(d.held([60, 64]), []);
  assert.deepEqual(d.held([60, 64, 69]), [], 'a wrong grip waits to see if the hand settles');
  assert.equal(d.waiting, true);
  assert.deepEqual(types(d.judge()), ['miss'], 'C E A is not C major');
  assert.deepEqual(d.judge(), [], 'judged once');
  assert.deepEqual(d.held([60, 64, 69, 72]), [], 'still the same wrong grip');
  assert.deepEqual(types(d.held([60, 64, 67, 69])), [], 'an extra wrong note is not the chord, and not a second miss');
  assert.equal(d.waiting, false);
  assert.deepEqual(types(d.held([64, 67, 72])), ['hit', 'prompt'], 'first inversion counts');
  assert.equal(d.promptEvent().label, 'F');
  assert.deepEqual(d.held([64, 67, 72, 65]), [], 'moving off the last chord through a wrong shape is not a miss');
  assert.deepEqual(d.held([72, 65]), []);
  assert.deepEqual(types(d.held([53, 57, 60, 65])), ['hit', 'prompt'], 'doubled notes are fine');
  assert.equal(d.promptEvent().label, 'G');
  d.held([]);
  d.held([55, 59, 60]);
  assert.deepEqual(types(d.judge()), ['miss', 'back', 'prompt'], 'a fresh wrong grip is a miss, and F again');
  assert.equal(d.promptEvent().label, 'F');
  assert.deepEqual(d.held([55, 59]), []);
  d.held([55, 59, 61]);
  assert.deepEqual(types(d.judge()), ['miss', 'back', 'prompt'], 'lifting a finger and trying again is a new try');
  assert.equal(d.promptEvent().label, 'C');
  assert.equal(d.misses, 3);
  assert.equal(d.stars(), 1);
});

test('chord: brushing a wrong key on the way to the chord is not a miss', () => {
  const d = drillOf('C:chord');
  d.held([60, 64, 67]);
  d.held([]);
  assert.equal(d.promptEvent().label, 'F');
  assert.deepEqual(d.held([65, 69]), []);
  assert.deepEqual(d.held([65, 69, 67]), [], 'G brushed while reaching for C');
  assert.equal(d.waiting, true);
  assert.deepEqual(d.held([65, 69]), [], 'and let go');
  assert.equal(d.waiting, false);
  assert.deepEqual(d.judge(), []);
  assert.deepEqual(types(d.held([65, 69, 72])), ['hit', 'prompt']);
  assert.equal(d.misses, 0);
  // A slip straight onto the right grip, without letting go first.
  assert.deepEqual(d.held([67, 71, 74, 60]), [], 'still on the way: the F grip is being left');
  d.held([]);
  d.held([67, 71, 72]);
  assert.deepEqual(types(d.held([67, 71, 74])), ['hit', 'prompt'], 'the wrong grip became the right one before it was judged');
  assert.equal(d.misses, 0);
});

test('ear: never asks for the keynote, and can be heard again', () => {
  for (let seed = 0; seed < 40; seed++) {
    const r = REGIONS[seed % 12];
    const d = drillOf(`${r.id}:ear`, seed);
    assert.equal(d.total, 6);
    for (let i = 0; i < d.total; i++) {
      const p = d.promptEvent();
      assert.equal(p.tonic, r.tonic);
      assert.notEqual(p.pc, r.tonic);
      assert.ok(r.scale.some((n) => n.pc === p.pc));
      assert.deepEqual(d.listen(), [p]);
      d.noteOn(at(p.pc));
    }
    assert.equal(d.won, true);
    assert.deepEqual(d.listen(), []);
  }
});

test('stars: three for clean, two for a couple of slips, one otherwise; reset starts over', () => {
  const d = drillOf('C:find', 9);
  const wrong = () => d.noteOn(at(d.answer().pcs[0] + 1));
  const right = () => d.noteOn(at(d.answer().pcs[0]));
  wrong();
  wrong();
  assert.equal(d.stars(), 2);
  wrong();
  assert.equal(d.stars(), 1);
  for (let i = 0; i < 8; i++) right();
  assert.equal(d.won, true);
  assert.deepEqual(d.noteOn(60), [], 'nothing happens after the win');
  assert.deepEqual(types(d.reset()), ['prompt']);
  assert.deepEqual([d.index, d.misses, d.won], [0, 0, false]);
});

test('each key has a mist spire that is winnable, at par, by note or by interval', () => {
  for (const r of REGIONS) {
    const level = r.activities[4].level;
    const byInterval = new Game(level);
    for (const t of level.solution) byInterval.move(tokenSemis(t));
    assert.equal(byInterval.won, true, `${r.id} by interval`);
    assert.equal(byInterval.stars(), 3);
    assert.equal(solve(new Game(level)).length, level.par, `${r.id} par is the shortest way`);

    const byNote = new Game(level);
    for (const off of [2, 4, 5, 7, 9, 11, 12]) byNote.toMidi(level.base + off);
    assert.equal(byNote.won, true, `${r.id} by playing the scale`);
    assert.equal(byNote.falls, 0);

    // By note name: from a controller set two octaves low, and from the one
    // octave of the computer keyboard's A row.
    for (const shift of [(n) => n - 24, (n) => at(n)]) {
      const byName = new Game(level);
      for (const off of [2, 4, 5, 7, 9, 11, 12]) byName.toNearest(shift(level.base + off));
      assert.equal(byName.won, true, `${r.id} by note name`);
      assert.equal(byName.falls, 0);
      assert.equal(byName.stars(), 3);
    }
    const leap = new Game(level);
    assert.equal(leap.toNearest(level.base + 4)[0].type, 'blocked', 'a 3rd is not a step, so it is refused, not a fall');
    assert.deepEqual([leap.pos, leap.falls], [0, 0]);

    const slip = new Game(level);
    slip.toNearest(level.base + 1 + 12);
    assert.equal(slip.falls, 1, 'a note outside the key falls through the mist');
    assert.equal(level.names[mod12(level.base)], r.id);
  }
});

test('a game half played is kept and picked up again', () => {
  for (const kind of ['find', 'run', 'chord', 'ear']) {
    const d = drillOf(`D:${kind}`, 5);
    for (let i = 0; i < 2; i++) {
      const a = d.answer().pcs.map((pc) => at(pc));
      if (kind === 'chord') {
        d.held([]);
        d.held(a);
      } else d.noteOn(a[0]);
    }
    if (kind !== 'chord') d.noteOn(at(mod12(d.answer().pcs[0] + 1)));
    const snap = JSON.parse(JSON.stringify(d.snapshot()));
    const e = drillOf(`D:${kind}`, 99);
    assert.equal(e.restore(snap), true, kind);
    assert.deepEqual([e.index, e.misses, e.stepMisses], [d.index, d.misses, d.stepMisses], kind);
    assert.deepEqual(e.promptEvent(), d.promptEvent(), kind);
    assert.deepEqual(e.targets, d.targets, kind);
  }
});

test('a snapshot that does not fit is refused and changes nothing', () => {
  const d = drillOf('C:find');
  const before = d.snapshot();
  assert.equal(d.restore(null), false);
  assert.equal(d.restore({ index: 99, asks: before.asks }), false);
  assert.equal(d.restore({ index: 1, asks: [1, 3] }), false, 'wrong length');
  assert.equal(d.restore({ index: 1, asks: before.asks.map(() => 1) }), false, 'C♯ is not in C major');
  assert.deepEqual(d.snapshot(), before);
});

test('find: every note of the key is asked for once before any comes round again', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const d = drillOf('C:find', seed);
    const first = d.targets.slice(0, 7).map((t) => t.name);
    assert.deepEqual([...first].sort(), ['A', 'B', 'C', 'D', 'E', 'F', 'G'], `seed ${seed}`);
    assert.equal(d.total, 8);
    assert.notEqual(d.targets[7].name, d.targets[6].name);
  }
});

test('run: a note in another octave counts, but says which key goes along the keyboard', () => {
  const d = drillOf('C:run');
  assert.deepEqual(types(d.noteOn(60)), ['hit', 'prompt']);
  const [along] = d.noteOn(62);
  assert.equal(along.jump, undefined);
  const [jumped] = d.noteOn(76); // E5, not the E4 just above D4
  assert.equal(jumped.type, 'hit');
  assert.equal(jumped.jump, 64);
  assert.equal(d.noteOn(77)[0].jump, undefined, 'and from E5 the F above it goes along');
});

test('find: the notes found make a tune that ends at home, and a saved game keeps it', () => {
  for (const t of FIND_TUNES) {
    assert.equal(t.length, 8);
    assert.deepEqual(t.slice(0, 7).map((d) => d % 7).sort(), [0, 1, 2, 3, 4, 5, 6]);
    assert.equal(t[7] % 7, 0, 'it ends at home');
  }
  const d = drillOf('C:find', 4);
  assert.ok(FIND_TUNES.includes(d.tune));
  assert.deepEqual(d.targets.map((x) => x.name), d.tune.map((x) => 'CDEFGAB'[x % 7]));
  const again = drillOf('C:find', 99);
  assert.equal(again.restore(d.snapshot()), true);
  assert.deepEqual(again.tune, d.tune);
});
