// The walking world, wired up: loads the LDtk file, keeps one World per key,
// turns notes into steps and tells main.js when a door or a road is reached.

import { keyOfPlace, levelByPlace, parseProject } from './ldtk.js';
import { World, WORLD_MOVES, buildMap, reach, validate } from './world.js';
import { Overworld } from './overworld.js';
import { retrace } from './tune.js';

const FILE = 'world/stepwise.ldtk';

export class Village {
  // hooks: scaleOf(key), doorInfo(key, game), wins(key), saved(key),
  // save(key, snapshot), moved(events), enter(key, game), exit(to),
  // moves() the moves learned so far, learn(moves) to keep them, names() the
  // player's own choice about note names on the ways on (true, false, or null
  // to leave it to the place).
  constructor(canvas, { synth, ...hooks }) {
    this.synth = synth;
    this.hooks = hooks;
    // One set of moves for every village: a move learned in one is known in all.
    this.moves = new Set(hooks.moves?.() ?? WORLD_MOVES);
    this.view = new Overworld(canvas);
    this.worlds = {};
    this.key = null;
    this.world = null;
    this.busy = false;
    this.project = null;
    this.ready = this._load().catch((err) => {
      console.warn('The village could not be loaded.', err);
      this.project = null;
    });
  }

  async _load() {
    const url = new URL(FILE, document.baseURI);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${FILE}: ${res.status}`);
    const project = parseProject(await res.json());
    await this.view.load(project, url);
    this.project = project;
  }

  // place: a key's village ('C') or an area beside it ('C:Meadow').
  has(place) {
    return !!this.project && !!levelByPlace(this.project, place);
  }

  get isOpen() {
    return this.view.running;
  }

  // Show a place. Returns what changed while the player was away (gates that
  // games won elsewhere have opened). Saves are kept by place; games and wins
  // belong to the key.
  open(place) {
    const level = levelByPlace(this.project, place);
    const key = keyOfPlace(place);
    let world = this.worlds[place];
    let events = [];
    if (!world) {
      const map = buildMap(level, this.hooks.scaleOf(key), key);
      const problems = validate(map);
      if (problems.length) console.warn(`${place} has problems:`, problems);
      const saved = this.hooks.saved(place);
      this._learnFrom(level, map, saved);
      // A gate saved as open stays open; one newly earned opens where it can be seen.
      world = this.worlds[place] = new World(map, { saved, wins: saved ? 0 : this.hooks.wins(key), moves: this.moves });
    }
    const fresh = this.world !== world;
    this.place = place;
    this.key = key;
    this.world = world;
    this.busy = false;
    if (fresh) this.view.setWorld(world, level);
    this.view.doorInfo = (n) => this.hooks.doorInfo(key, n.game);
    this.level = level;
    this.refreshNames();
    // Back from a game, a road or the map, the hand is somewhere else: the
    // next note anchors it again, in any octave.
    world.release();
    events = world.setWins(this.hooks.wins(key));
    this.view.play(events);
    this.view.start();
    if (events.length) this.hooks.save(place, world.snapshot());
    return events;
  }

  // A save from before moves were locked has stood where only a move it does
  // not know reaches: it learned that move there. Moves are added in the
  // order they are taught until everything it has stood on can be reached.
  _learnFrom(level, map, saved) {
    const visited = (saved?.visited ?? []).filter((id) => map.nodes.has(id));
    if (!visited.length) return;
    const before = this.moves.size;
    for (const move of WORLD_MOVES) {
      const known = WORLD_MOVES.filter((m) => this.moves.has(m));
      const seen = reach(buildMap(level, map.scale, map.key, { moves: known }), () => true);
      if (visited.every((id) => seen.has(id))) break;
      this.moves.add(move);
    }
    if (this.moves.size !== before) this.hooks.learn?.([...this.moves]);
  }

  close() {
    this.view.stop();
  }

  // Do the ways on show their notes? The player's choice if they made one,
  // otherwise the place's: its `notes` field, on only where walking is taught.
  namesShown() {
    const mine = this.hooks.names?.();
    return mine ?? !!this.level?.fields.notes;
  }

  refreshNames() {
    this.view.names = this.namesShown();
  }

  // The note you stand on, to hear it: on the hand, or near middle C until a
  // note has been played.
  hereMidi() {
    const w = this.world;
    if (!w) return null;
    return w.hand ?? 60 + ((w.here.pc + 12) % 12);
  }

  // Play the note you stand on. It moves nothing.
  listen() {
    const m = this.hereMidi();
    if (m == null || this.busy) return null;
    this.synth.note(m, { dur: 1.1 });
    this.view.play([{ type: 'ring', midi: m }]);
    return m;
  }

  // Where a recording begins: enough to walk it again later.
  recordFrom() {
    const w = this.world;
    return w ? { place: this.place, key: this.key, snap: w.snapshot(), hand: w.hand, moves: [...this.moves] } : {};
  }

  // Walk a ghost along a take recorded here, starting at page time `t0`.
  // False if it was recorded somewhere else.
  ghost(take, t0) {
    if (!this.world || take.place !== this.place) return false;
    const trace = retrace(this.world.map, take);
    if (!trace) return false;
    this.view.walkGhost(trace, t0);
    return true;
  }

  stopGhost() {
    this.view.stopGhost();
  }

  noteOn(midi) {
    if (!this.world || this.busy) return [];
    this.synth.note(midi, { dur: 0.9 });
    return this._after(this.world.noteOn(midi));
  }

  // Walk a stone by arrow key or click. The stone walked onto sounds softly,
  // so the ear keeps up with the feet.
  walk(dir) {
    if (!this.world || this.busy) return [];
    const events = this.world.walk(dir);
    if (events.some((e) => e.type === 'step')) this.synth.note(60 + this.world.here.pc, { dur: 0.6, vel: 0.45 });
    return this._after(events);
  }

  _after(events) {
    const kinds = events.map((e) => e.type);
    if (['bump', 'blocked', 'wrong-way', 'unlearned'].some((k) => kinds.includes(k))) this.synth.bump();
    this.view.play(events);
    if (kinds.includes('learn')) this.hooks.learn?.([...this.moves]);
    if (kinds.includes('step')) this.hooks.save(this.place, this.world.snapshot());
    this.hooks.moved(events);
    const enter = events.find((e) => e.type === 'enter');
    const exit = events.find((e) => e.type === 'exit');
    if (enter || exit) {
      // Let the hop land before the screen changes.
      this.busy = true;
      setTimeout(() => {
        this.busy = false;
        if (enter) this.hooks.enter(this.key, enter.game);
        else this.hooks.exit(exit.to);
      }, 420);
    }
    return events;
  }

  // The notes held down now: a chord gate beside the player may open, and a
  // thing beside them may answer a spell.
  held(midis) {
    if (!this.world || this.busy) return [];
    const events = this.world.held(midis, performance.now());
    if (!events.length) return events;
    const done = events.some((e) => e.type === 'open' || e.type === 'cast');
    if (done) {
      this.synth.chord([...midis].sort((a, b) => a - b));
      this.hooks.save(this.place, this.world.snapshot());
    }
    this.view.play(events);
    this.hooks.moved(events);
    return events;
  }

  // Beside a shut chord gate, or a thing a spell has not done yet: where taps
  // on the piano on screen latch, so one pointer can hold a chord.
  nearChordGate() {
    return this.world?.gateHere()?.opens === 'chord' || !!this.world?.thingsHere().length;
  }

  // The notes that lead somewhere from here, for the piano to light: the
  // real keys once the hand is known, every octave until then.
  // `names` says whether the ways on may be lit; when not, the caller lights
  // only the note you stand on (`here`, and `hand` once it is known). `midis`
  // always lists the ways on, for the A row to follow the hand.
  hints() {
    if (!this.world) return { pcs: [], midis: [], names: true };
    const ways = this.world.options().filter((o) => !o.shut && o.known);
    const names = this.namesShown();
    const here = this.world.here.pc;
    if (this.world.hand == null || !ways.some((o) => o.real)) return { pcs: ways.map((o) => o.node.pc), midis: [], here, names };
    return { pcs: [], midis: ways.map((o) => o.midi), hand: this.world.hand, here, names };
  }

  state() {
    const w = this.world;
    if (!w) return null;
    return {
      key: this.key,
      place: this.place,
      at: { x: w.here.cx, y: w.here.cy, note: w.here.name, kind: w.here.kind },
      hand: w.hand,
      moves: [...this.moves],
      names: this.namesShown(),
      options: w.options().map((o) => ({ dir: o.dir, note: o.known ? o.node.name : '?', kind: o.node.kind, shut: o.shut, midi: o.midi, move: o.move })),
      says: w.talk()?.text ?? null,
      wins: w.wins,
      visited: w.visited.size,
      stones: w.map.nodes.size,
      open: w.open.size,
    };
  }
}
