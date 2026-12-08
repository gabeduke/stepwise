// The walking world: rules only. A village is a set of stepping stones; you
// stand on one and play the note of a neighbouring stone to step onto it.
//
// The notes are not written on the map. They follow from where a stone lies:
// east is one step up the scale, west one step down, north a third up, south a
// third down, counted from the keynote under the Start. So a stone's four
// neighbours always carry four different notes, and a village drawn for one key
// plays in any other.
//
// The leap: a stone two north, with nothing between (water, or just a gap), is
// two thirds up, a 5th; two south is a 5th down. Playing that note leaps there.
// A stone's six ways out (four steps, two leaps) still carry six different
// notes, none of them its own.
//
// Octaves: a move is its note, in any octave (REAL is all off). The stricter
// rule is kept for later: you stand on the key you last played, a move is the
// interval from it, so north is up the keyboard; play the note you stand on in
// another octave to move your hand, not you.
//
// Open ground: cells painted on a level's Field layer are stones too, one to
// a cell, by the same rule, so an area can be roamed freely rather than
// walked along a path. A cell painted Water is crossed by boat.
//
// Things: a Thing in the world file stands on a cell of its own (never a
// stone) and answers a spell: chords of the key held one after another
// (js/spells.js). Cast it beside the thing and the thing is done (a cricket
// caught, a torch lit), and stays done. While you stand beside a thing not
// yet done, the notes of its spell build the spell and do not move you.
//
// Pure: notes in, events out. The view animates them and decides nothing.

import { CHORDS, TILES } from './progression.js';
import { Caster, endsWith, parseSpell } from './spells.js';

const mod = (n, m) => ((n % m) + m) % m;

export const GAMES = ['find', 'run', 'chord', 'ear', 'spire'];
export const DIRS = [
  { dir: 'e', dx: 1, dy: 0 },
  { dir: 'w', dx: -1, dy: 0 },
  { dir: 'n', dx: 0, dy: -1 },
  { dir: 's', dx: 0, dy: 1 },
];
// The three chords a gate can ask for, by its `chord` field.
const NUMERAL = { 1: 'I', 4: 'IV', 5: 'V' };
const NODE_KINDS = { Start: 'stone', Stone: 'stone', Door: 'door', Gate: 'gate', Exit: 'exit' };
const TALKERS = new Set(['Sign', 'Villager']);
// Leaps go two north or two south, over a cell that holds no stone.
const LEAPS = [
  { dir: 'n', dx: 0, dy: -2 },
  { dir: 's', dx: 0, dy: 2 },
];
const cell = (x, y) => `${x},${y}`;

// The moves the village knows, as js/progression.js names them (move:step …): a step
// is east or west, a third north or south, a 5th the leap.
export const WORLD_MOVES = ['step', '3rd', '5th'];
// Which moves must be played on the real key, in the map's direction. For now
// none: a move is its note in any octave, so a 7th up is a step down and a 6th
// up a 3rd down, and the hand never has to be moved. KEYBOARD_REAL is the
// stricter rule (steps free until the 3rd, then everything on the real key),
// kept for when 7ths matter on the map.
export const REAL = { step: false, '3rd': false, '5th': false };
export const KEYBOARD_REAL = { step: 'after:3rd', '3rd': true, '5th': true };
const SPAN = { step: 1, '3rd': 2, '5th': 4 }; // scale steps per move

// level: one level from ldtk.js. scale: the key's seven notes, [{ pc, name }].
// moves: the moves unlocked, so the tests can ask what can be reached without one.
export function buildMap(level, scale, key = level.fields.key, { moves = WORLD_MOVES } = {}) {
  const can = new Set(moves);
  const start = level.entities.find((e) => e.kind === 'Start');
  const sx = start?.cx ?? 0;
  const sy = start?.cy ?? 0;
  const fill = (text) =>
    String(text ?? '')
      .replace(/\{key\}/g, key)
      .replace(/\{([1-7])\}/g, (_, d) => scale[d - 1].name);

  const nodes = new Map();
  const byCell = new Map();
  const talkers = [];
  const things = [];
  const clashes = [];
  const field = level.field ?? new Map();
  const noteAt = (cx, cy) => {
    const degree = mod(cx - sx + 2 * (sy - cy), 7);
    return { degree, pc: scale[degree].pc, name: scale[degree].name };
  };
  for (const e of level.entities) {
    const f = e.fields;
    if (e.kind === 'Thing') {
      const spell = parseSpell(f.spell);
      const pcs = spell ? [...new Set(spell.chords.flatMap((c) => CHORDS[c].map((d) => scale[d].pc)))] : [];
      things.push({
        id: e.id, cx: e.cx, cy: e.cy, spell, spellText: f.spell ?? '', is: f.is || null,
        tile: f.tile ?? null, doneTile: f.doneTile ?? null, gone: !!f.gone,
        text: fill(f.text) || null, doneText: fill(f.doneText) || null, pcs,
      });
      continue;
    }
    if (TALKERS.has(e.kind)) {
      talkers.push({ id: e.id, kind: e.kind.toLowerCase(), cx: e.cx, cy: e.cy, tile: f.tile ?? null, text: fill(f.text), teaches: f.teaches || null });
      continue;
    }
    const kind = NODE_KINDS[e.kind];
    if (!kind) continue;
    const node = {
      id: e.id,
      kind,
      cx: e.cx,
      cy: e.cy,
      ...noteAt(e.cx, e.cy),
      hidden: kind === 'stone' && !!f.hidden,
      start: e.kind === 'Start',
      ground: field.get(cell(e.cx, e.cy)) ?? null,
    };
    if (kind === 'door') node.game = String(f.game ?? '').toLowerCase();
    if (kind === 'exit') node.to = f.to ?? '';
    if (kind === 'gate') {
      node.opens = String(f.opens ?? 'Wins').toLowerCase() === 'chord' ? 'chord' : 'wins';
      node.needs = f.needs ?? 1;
      node.chord = f.chord ?? 1;
      const degs = CHORDS[NUMERAL[node.chord]];
      if (node.opens === 'chord' && degs) {
        node.chordPcs = degs.map((d) => scale[d].pc);
        node.chordNames = degs.map((d) => scale[d].name);
        node.numeral = NUMERAL[node.chord];
      }
      node.text = fill(f.text);
    }
    const at = cell(e.cx, e.cy);
    if (byCell.has(at)) clashes.push(at);
    nodes.set(node.id, node);
    byCell.set(at, node);
  }
  // Open ground: every painted cell not already a stone, and not a thing's.
  const thingCells = new Set(things.map((t) => cell(t.cx, t.cy)));
  for (const [at, ground] of field) {
    if (byCell.has(at) || thingCells.has(at)) continue;
    const [cx, cy] = at.split(',').map(Number);
    const node = { id: `cell:${at}`, kind: 'stone', cx, cy, ...noteAt(cx, cy), hidden: false, start: false, ground };
    nodes.set(node.id, node);
    byCell.set(at, node);
  }
  for (const t of things) if (byCell.has(cell(t.cx, t.cy))) clashes.push(cell(t.cx, t.cy));
  for (const n of nodes.values()) {
    n.next = [];
    for (const d of DIRS) {
      if (!can.has(d.dx ? 'step' : '3rd')) continue;
      const other = byCell.get(cell(n.cx + d.dx, n.cy + d.dy));
      const move = d.dx ? 'step' : '3rd';
      const up = d.dx > 0 || d.dy < 0;
      if (other) n.next.push({ dir: d.dir, id: other.id, move, semis: span(scale, n.degree, SPAN[move], up) });
    }
    if (!can.has('5th')) continue;
    for (const d of LEAPS) {
      const over = cell(n.cx + d.dx / 2, n.cy + d.dy / 2);
      const other = byCell.get(cell(n.cx + d.dx, n.cy + d.dy));
      if (other && !byCell.has(over)) n.next.push({ dir: d.dir, id: other.id, leap: true, move: '5th', semis: span(scale, n.degree, 4, d.dy < 0) });
    }
  }
  return { key, id: level.id, w: level.w, h: level.h, nodes, byCell, talkers, things, start: start?.id ?? null, clashes, scale };
}

// Semitones from scale degree d, n scale steps up (or down).
function span(scale, d, n, up) {
  const from = scale[d].pc;
  if (up) return mod(scale[(d + n) % 7].pc - from, 12) || 12;
  return -(mod(from - scale[mod(d - n, 7)].pc, 12) || 12);
}

// The stones you could reach from the start. `passable(gate)` says whether a
// gate can be walked through.
export function reach(map, passable) {
  const seen = new Set();
  if (!map.start) return seen;
  const queue = [map.start];
  seen.add(map.start);
  while (queue.length) {
    const n = map.nodes.get(queue.shift());
    for (const { id } of n.next) {
      if (seen.has(id)) continue;
      const o = map.nodes.get(id);
      if (o.kind === 'gate' && !passable(o)) continue;
      seen.add(id);
      queue.push(id);
    }
  }
  return seen;
}

// What is wrong with a map, as sentences. Empty means it can be played
// through, from a controller alone, without getting stuck.
export function validate(map, { keys = null, games = GAMES } = {}) {
  const out = [];
  const where = (n) => `${n.kind} at ${n.cx},${n.cy}`;
  if (!map.start) return ['There is no Start.'];
  for (const c of map.clashes) out.push(`Two stones share the cell ${c}.`);

  for (const n of map.nodes.values()) {
    const notes = n.next.map((x) => map.nodes.get(x.id).pc);
    if (new Set(notes).size !== notes.length || notes.includes(n.pc)) {
      out.push(`The ${where(n)} has two ways out with the same note.`);
    }
    if (n.kind === 'door') {
      if (!games.includes(n.game)) out.push(`The ${where(n)} opens no known game ("${n.game}").`);
      if (n.next.length !== 1) out.push(`The ${where(n)} must be a dead end, so walking past never opens it.`);
    }
    if (n.kind === 'exit') {
      if (keys && !keys.includes(n.to)) out.push(`The ${where(n)} leads to no known key ("${n.to}").`);
      if (n.next.length !== 1) out.push(`The ${where(n)} must be a dead end.`);
    }
    if (n.kind === 'gate') {
      if (n.next.some((x) => x.leap)) out.push(`The ${where(n)} can be leapt to: a gate is only walked through.`);
      if (n.next.length !== 2) out.push(`The ${where(n)} must stand between exactly two stones.`);
      if (n.opens === 'chord' && !n.chordPcs) out.push(`The ${where(n)} asks for a chord that is not I, IV or V.`);
      if (n.opens === 'chord' && n.chordPcs) {
        // Holding the chord a note at a time must never walk you away from it.
        const before = reach(map, (g) => g.id !== n.id);
        for (const { id } of n.next) {
          if (!before.has(id)) continue;
          const side = map.nodes.get(id);
          for (const x of side.next) {
            const o = map.nodes.get(x.id);
            if (o.id !== n.id && n.chordPcs.includes(o.pc)) {
              out.push(`Beside the ${where(n)}, the stone at ${side.cx},${side.cy} leads to ${o.name}, a note of the gate's own chord.`);
            }
          }
        }
      }
    }
  }

  // Things: a spell the key can play, a tile the model knows, and no stone
  // beside one where every way on is a note of its spell (that would trap you).
  const tiles = new Map(TILES.map((t) => [t.id, t]));
  for (const t of map.things ?? []) {
    const at = `thing at ${t.cx},${t.cy}`;
    if (!t.spell) out.push(`The ${at} answers "${t.spellText}", which is not a spell or chords of the key.`);
    if (t.is && !tiles.has(t.is)) out.push(`The ${at} is a ${t.is}, which js/progression.js does not list among its tiles.`);
    else if (t.is && t.spell?.id && !tiles.get(t.is).answers.includes(t.spell.id)) out.push(`The ${at} is a ${t.is}, which does not answer ${t.spell.id}.`);
    if (!t.spell) continue;
    for (const n of map.nodes.values()) {
      if (Math.abs(n.cx - t.cx) > 1 || Math.abs(n.cy - t.cy) > 1 || !n.next.length) continue;
      if (n.next.every((x) => t.pcs.includes(map.nodes.get(x.id).pc))) out.push(`Beside the ${at}, the ${where(n)} has no way on that is not a note of its spell.`);
    }
  }

  // Play it in order: a gate that counts wins opens once enough games are in reach.
  let wins = 0;
  let seen = new Set();
  for (let round = 0; round <= map.nodes.size; round++) {
    seen = reach(map, (g) => g.opens === 'chord' || g.needs <= wins);
    const found = new Set([...seen].map((id) => map.nodes.get(id)).filter((n) => n.kind === 'door').map((n) => n.game));
    if (found.size === wins) break;
    wins = found.size;
  }
  for (const n of map.nodes.values()) {
    if (!seen.has(n.id)) out.push(`The ${where(n)} can never be reached.`);
  }
  return out;
}

export class World {
  // saved: { at, visited: [ids], open: [ids] } from an earlier visit. wins:
  // how many of this key's games have been won. moves: the moves learned so
  // far (a Set, shared between villages, so a move learned in one is known in
  // all). real: which moves ask for the real key (REAL).
  constructor(map, { saved = null, wins = 0, moves = new Set(WORLD_MOVES), real = REAL } = {}) {
    this.map = map;
    this.wins = wins;
    this.moves = moves;
    this.real = real;
    this.hand = null; // the real key stood on, once one has been played
    const has = (id) => map.nodes.has(id);
    this.at = saved && has(saved.at) ? saved.at : map.start;
    this.visited = new Set((saved?.visited ?? []).filter(has));
    this.open = new Set((saved?.open ?? []).filter(has));
    const things = new Set((map.things ?? []).map((t) => t.id));
    this.done = new Set((saved?.done ?? []).filter((id) => things.has(id)));
    this.caster = new Caster(map.scale);
    this.visited.add(this.at);
    this.setWins(wins);
  }

  get here() {
    return this.map.nodes.get(this.at);
  }

  snapshot() {
    return { at: this.at, visited: [...this.visited], open: [...this.open], done: [...this.done] };
  }

  // The things beside the player that a spell has not done yet.
  thingsHere() {
    const here = this.here;
    return (this.map.things ?? []).filter((t) => t.spell && !this.done.has(t.id) && Math.abs(t.cx - here.cx) <= 1 && Math.abs(t.cy - here.cy) <= 1);
  }

  // The notes that build a spell where you stand, rather than move you: a shut
  // chord gate's, and the spell of every thing beside you not yet done. With
  // the id of what they are for.
  _building(pc) {
    const gate = this.gateHere();
    if (gate?.chordPcs?.includes(pc)) return { gate: gate.id };
    const t = this.thingsHere().find((x) => x.pcs.includes(pc));
    return t ? { thing: t.id } : null;
  }

  isOpen(node) {
    return node.kind !== 'gate' || this.open.has(node.id);
  }

  // Does this move ask for the real key, given what has been learned?
  isReal(move) {
    const r = this.real[move];
    return typeof r === 'string' && r.startsWith('after:') ? this.moves.has(r.slice(6)) : !!r;
  }

  // Free the hand: the next note anchors it again, in any octave. For coming
  // back into the village from somewhere the hand has been elsewhere.
  release() {
    this.hand = null;
  }

  // The stones one step or one leap away, by the moves learned so far, with
  // what the player may know of them. `midi` is the key that moves there from
  // the hand, once the hand is known.
  options(all = false) {
    return this.here.next
      .filter((x) => all || this.moves.has(x.move))
      .map(({ dir, id, leap, move, semis }) => {
        const node = this.map.nodes.get(id);
        return {
          dir, leap: !!leap, move, semis, node,
          midi: this.hand == null ? null : this.hand + semis,
          real: this.isReal(move),
          shut: !this.isOpen(node),
          known: !node.hidden || this.visited.has(id),
        };
      });
  }

  // A shut gate beside the player, if any. A chord gate comes first: it can be
  // opened where you stand, a gate counting wins cannot.
  gateHere() {
    const shut = this.options().filter((o) => o.shut).map((o) => o.node);
    return shut.find((g) => g.opens === 'chord') ?? shut[0] ?? null;
  }

  // Games won elsewhere open the gates that were counting them.
  setWins(wins) {
    this.wins = wins;
    const events = [];
    for (const n of this.map.nodes.values()) {
      if (n.kind === 'gate' && n.opens === 'wins' && n.needs <= wins && !this.open.has(n.id)) {
        this.open.add(n.id);
        events.push({ type: 'open', gate: n.id, by: 'wins' });
      }
    }
    return events;
  }

  // One note played. The note you stand on rings, or, in another octave,
  // moves your hand there. A neighbour's note moves you, on the real key where
  // the move asks for it.
  noteOn(midi) {
    const pc = mod(midi, 12);
    const here = this.here;
    if (pc === here.pc) {
      // Beside a shut chord gate or a thing whose spell has this note, it is
      // the spell being built: the hand moves, quietly.
      const building = this._building(pc);
      if (building) {
        this.hand = midi;
        return [{ type: 'tone', midi, ...building }];
      }
      // Another octave moves the hand, which only matters when some move asks
      // for the real key.
      const moved = this.hand != null && midi !== this.hand && WORLD_MOVES.some((m) => this.isReal(m));
      const event = moved ? { type: 'reset', midi, from: this.hand } : { type: 'ring', midi };
      this.hand = midi;
      return [event];
    }
    const o = this.options().find((x) => x.node.pc === pc);
    // Beside a shut chord gate, a note of its chord is the chord being built.
    const gate = this.gateHere();
    if (gate?.chordPcs?.includes(pc) && (!o || o.shut)) return [{ type: 'tone', midi, gate: gate.id }];
    // Beside a thing, a note of its spell builds the spell, even where it
    // would be a way on: step away by another note first.
    const thing = this.thingsHere().find((t) => t.pcs.includes(pc));
    if (thing) return [{ type: 'tone', midi, thing: thing.id }];
    if (!o) {
      // A way out you have not learned yet.
      const later = this.options(true).find((x) => x.node.pc === pc && !this.moves.has(x.move));
      return [later ? { type: 'unlearned', midi, move: later.move, dir: later.dir } : { type: 'bump', midi }];
    }
    if (o.shut) return [{ type: 'blocked', midi, gate: o.node.id, dir: o.dir }];
    if (o.real && o.midi != null && midi !== o.midi) {
      return [{ type: 'wrong-way', midi, want: o.midi, dir: o.dir, move: o.move, up: o.semis > 0, node: o.node.id }];
    }
    const first = !this.visited.has(o.node.id);
    this.at = o.node.id;
    this.hand = midi;
    this.visited.add(this.at);
    const events = [{ type: 'step', from: here.id, to: o.node.id, dir: o.dir, leap: o.leap, move: o.move, midi, first }];
    if (o.node.kind === 'door') events.push({ type: 'enter', door: o.node.id, game: o.node.game });
    if (o.node.kind === 'exit') events.push({ type: 'exit', to: o.node.to });
    events.push(...this.lessons());
    return events;
  }

  // Walk one stone by arrow key or click, without playing. Land paths walk
  // freely, by the moves learned so far; a leap over water or a gap still
  // asks for its note. The hand lets go: the next note anchors it again.
  walk(dir) {
    const here = this.here;
    const ways = this.options(true).filter((x) => x.dir === dir);
    const o = ways.find((x) => !x.leap) ?? ways[0];
    if (!o) return [{ type: 'bump', midi: null, dir }];
    if (!this.moves.has(o.move)) return [{ type: 'unlearned', midi: null, move: o.move, dir }];
    if (o.shut) return [{ type: 'blocked', midi: null, gate: o.node.id, dir }];
    if (o.leap) return [{ type: 'play-to-leap', midi: o.midi, dir, move: o.move, node: o.node.id, up: o.semis > 0 }];
    const first = !this.visited.has(o.node.id);
    this.at = o.node.id;
    this.hand = null;
    this.visited.add(this.at);
    const events = [{ type: 'step', from: here.id, to: o.node.id, dir, leap: false, move: o.move, midi: null, walked: true, first }];
    if (o.node.kind === 'door') events.push({ type: 'enter', door: o.node.id, game: o.node.game });
    if (o.node.kind === 'exit') events.push({ type: 'exit', to: o.node.to });
    events.push(...this.lessons());
    return events;
  }

  // A talker beside you who teaches a move you do not know yet teaches it now.
  lessons() {
    const here = this.here;
    const out = [];
    for (const t of this.map.talkers) {
      if (!t.teaches || this.moves.has(t.teaches)) continue;
      if (Math.abs(t.cx - here.cx) > 1 || Math.abs(t.cy - here.cy) > 1) continue;
      this.moves.add(t.teaches);
      out.push({ type: 'learn', move: t.teaches, from: t.id });
    }
    return out;
  }

  // The notes held down right now, and when (ms). Opens a chord gate beside
  // the player, and casts a spell at a thing beside them: there, a chord that
  // lands is said (`chord`), and a run of them that ends with a thing's spell
  // does it.
  held(midis, now = 0) {
    const events = [];
    const landed = this.caster.held(midis, now);
    const near = this.thingsHere();
    if (landed && near.length) {
      events.push({ type: 'chord', chord: landed });
      const cast = near.filter((t) => endsWith(this.caster.seq, t.spell.chords));
      for (const t of cast) {
        this.done.add(t.id);
        events.push({ type: 'cast', thing: t.id, chords: [...t.spell.chords], spell: t.spell.id });
      }
      if (cast.length) this.caster.clear();
    }
    const pcs = new Set(midis.map((m) => mod(m, 12)));
    if (pcs.size < 3) return events;
    for (const o of this.options()) {
      const g = o.node;
      if (!o.shut || g.opens !== 'chord' || !g.chordPcs) continue;
      if (pcs.size === g.chordPcs.length && g.chordPcs.every((p) => pcs.has(p))) {
        this.open.add(g.id);
        events.push({ type: 'open', gate: g.id, by: 'chord', midis: [...midis] });
      }
    }
    return events;
  }

  // What the player is being told where they stand: a shut gate first, then
  // the nearest sign or villager within a step.
  talk() {
    const here = this.here;
    const g = this.gateHere();
    if (g) return { from: g.id, kind: 'gate', text: g.text || gateText(g, this) };
    let best = null;
    const speakers = [
      ...this.map.talkers,
      ...(this.map.things ?? []).map((t) => ({ id: t.id, kind: 'thing', cx: t.cx, cy: t.cy, text: this.done.has(t.id) ? t.doneText : t.text })).filter((t) => t.text),
    ];
    for (const t of speakers) {
      const dx = Math.abs(t.cx - here.cx);
      const dy = Math.abs(t.cy - here.cy);
      if (dx > 1 || dy > 1) continue;
      const d = dx + dy;
      if (!best || d < best.d) best = { d, t };
    }
    return best ? { from: best.t.id, kind: best.t.kind, text: best.t.text } : null;
  }

  // The cells the fog has lifted from: everything near a stone stood on.
  seen(radius = 4) {
    const out = new Set();
    for (const id of this.visited) {
      const n = this.map.nodes.get(id);
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx * dx + dy * dy <= radius * radius + 1) out.add(cell(n.cx + dx, n.cy + dy));
        }
      }
    }
    return out;
  }
}

function gateText(g, world) {
  if (g.opens === 'chord') return `Hold the ${g.numeral} chord: ${g.chordNames.join(', ')} together.`;
  const left = g.needs - world.wins;
  return left === 1 ? 'Win one more game in this village to open the gate.' : `Win ${left} more games in this village to open the gate.`;
}
