// The walking world, wired up: loads the LDtk file, keeps one World per key,
// turns notes into steps and tells main.js when a door or a road is reached.

import { parseProject, levelByKey } from './ldtk.js';
import { World, buildMap, validate } from './world.js';
import { Overworld } from './overworld.js';

const FILE = 'world/stepwise.ldtk';

export class Village {
  // hooks: scaleOf(key), doorInfo(key, game), wins(key), saved(key),
  // save(key, snapshot), moved(events), enter(key, game), exit(to)
  constructor(canvas, { synth, ...hooks }) {
    this.synth = synth;
    this.hooks = hooks;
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

  has(key) {
    return !!this.project && !!levelByKey(this.project, key);
  }

  get isOpen() {
    return this.view.running;
  }

  // Show a key's village. Returns what changed while the player was away
  // (gates that games won elsewhere have opened).
  open(key) {
    const level = levelByKey(this.project, key);
    let world = this.worlds[key];
    let events = [];
    if (!world) {
      const map = buildMap(level, this.hooks.scaleOf(key), key);
      const problems = validate(map);
      if (problems.length) console.warn(`The village of ${key} has problems:`, problems);
      const saved = this.hooks.saved(key);
      // A gate saved as open stays open; one newly earned opens where it can be seen.
      world = this.worlds[key] = new World(map, { saved, wins: saved ? 0 : this.hooks.wins(key) });
    }
    const fresh = this.world !== world;
    this.key = key;
    this.world = world;
    this.busy = false;
    if (fresh) this.view.setWorld(world, level);
    this.view.doorInfo = (n) => this.hooks.doorInfo(key, n.game);
    events = world.setWins(this.hooks.wins(key));
    this.view.play(events);
    this.view.start();
    if (events.length) this.hooks.save(key, world.snapshot());
    return events;
  }

  close() {
    this.view.stop();
  }

  noteOn(midi) {
    if (!this.world || this.busy) return [];
    const events = this.world.noteOn(midi);
    const kinds = events.map((e) => e.type);
    this.synth.note(midi, { dur: 0.9 });
    if (kinds.includes('bump') || kinds.includes('blocked')) this.synth.bump();
    this.view.play(events);
    if (kinds.includes('step')) {
      this.hooks.save(this.key, this.world.snapshot());
      this.hooks.moved(events);
    }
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

  // The notes held down now: a chord gate beside the player may open.
  held(midis) {
    if (!this.world || this.busy) return [];
    const events = this.world.held(midis);
    if (events.length) {
      this.synth.chord([...midis].sort((a, b) => a - b));
      this.view.play(events);
      this.hooks.save(this.key, this.world.snapshot());
      this.hooks.moved(events);
    }
    return events;
  }

  nearChordGate() {
    return this.world?.gateHere()?.opens === 'chord';
  }

  // The notes that lead somewhere from here, for the piano to light.
  hints() {
    if (!this.world) return { pcs: [] };
    return { pcs: this.world.options().filter((o) => !o.shut && o.known).map((o) => o.node.pc) };
  }

  state() {
    const w = this.world;
    if (!w) return null;
    return {
      key: this.key,
      at: { x: w.here.cx, y: w.here.cy, note: w.here.name, kind: w.here.kind },
      options: w.options().map((o) => ({ dir: o.dir, note: o.known ? o.node.name : '?', kind: o.node.kind, shut: o.shut })),
      says: w.talk()?.text ?? null,
      wins: w.wins,
      visited: w.visited.size,
      stones: w.map.nodes.size,
      open: w.open.size,
    };
  }
}
