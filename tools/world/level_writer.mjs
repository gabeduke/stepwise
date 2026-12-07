// Writes one level of world/stepwise.ldtk from a script, leaving every other
// level as it is. Shared by the builders of areas and villages
// (build_meadow.mjs, build_g.mjs). A level is rewritten only while it is as
// its builder last wrote it: once it has been edited in LDtk, the builder
// refuses unless given --force.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { G, iid, open, fieldInstance } from './ldtk_edit.mjs';

const SHEET_COLS = 12;
const DUNGEON = 2;

// A small seeded random, so a rerun draws the same trees.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Entities and props for a level, with helpers to lay them out.
export function draft(W, H) {
  const entities = [];
  const props = new Map();
  const at = (x, y) => `${x},${y}`;
  const d = {
    W, H, entities, props, at,
    put: (kind, x, y, fields = {}) => entities.push({ kind, x, y, fields }),
    row: (y, a, b, fields) => { for (let x = a; x <= b; x++) d.put('Stone', x, y, fields); },
    col: (x, a, b, fields) => { for (let y = a; y <= b; y++) d.put('Stone', x, y, fields); },
    prop: (x, y, t) => props.set(at(x, y), t),
    stamp: (x, y, rows) => rows.forEach((r, j) => r.forEach((t, i) => t != null && d.prop(x + i, y + j, t))),
    // Trees thick at the edge and thinning inward, kept off the stones and
    // the cells beside them; then a few ferns and mushrooms.
    woods(rand, { edge1 = 0.7, inner = 0.12, plants = 30 } = {}) {
      const taken = new Set(props.keys());
      const near = new Set();
      for (const e of entities) {
        taken.add(at(e.x, e.y));
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) near.add(at(e.x + dx, e.y + dy));
      }
      const free = (x, y) => x >= 0 && y >= 0 && x < W && y < H && !taken.has(at(x, y)) && !near.has(at(x, y));
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const edge = Math.min(x, y, W - 1 - x, H - 1 - y);
          if (!free(x, y)) continue;
          const chance = edge === 0 ? 1 : edge === 1 ? edge1 : inner;
          if (rand() >= chance) continue;
          const yellow = rand() < 0.3;
          const tall = edge > 0 && rand() < 0.5 && free(x, y - 1) && y > 0;
          if (tall) {
            d.prop(x, y - 1, yellow ? 3 : 4);
            d.prop(x, y, yellow ? 15 : 16);
            taken.add(at(x, y - 1));
          } else {
            d.prop(x, y, rand() < 0.15 ? 5 : yellow ? 27 : 28);
          }
          taken.add(at(x, y));
        }
      }
      for (let i = 0; i < plants; i++) {
        const x = 1 + Math.floor(rand() * (W - 2));
        const y = 1 + Math.floor(rand() * (H - 2));
        if (free(x, y) && rand() < 0.5) {
          d.prop(x, y, rand() < 0.6 ? 17 : 29);
          taken.add(at(x, y));
        }
      }
    },
    // Grass: tile 0 below `plain`, tile 1 below `mixed`, else tile 2, which has flowers.
    grass(rand, plain = 0.45, mixed = 0.75) {
      const ground = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const r = rand();
        ground.push([x, y, r < plain ? 0 : r < mixed ? 1 : 2]);
      }
      return ground;
    },
  };
  return d;
}

export const stampOf = (level) =>
  createHash('sha256')
    .update(JSON.stringify(level.layerInstances.map((l) => [l.entityInstances.map((e) => [e.__identifier, e.__grid, e.fieldInstances.map((f) => f.__value)]), l.gridTiles.length])))
    .digest('hex');

// Put a level into the project. id: its identifier; key and area: its level
// fields; d: from draft(); ground: from d.grass(); where(json): its place in
// LDtk's world view, { worldX, worldY }; stampFile: where the builder notes
// what it last wrote. fields: its other level fields, by name. Runs the
// project's own edits first, if any (prepare(p)).
export function writeLevel({ id, key, area = null, fields = {}, d, ground, where, stampFile, prepare = () => {}, force = process.argv.includes('--force') }) {
  const { W, H, entities, props } = d;
  const p = open();
  const json = p.json;
  p.levelField('area', 'String', { canBeNull: true, editorAlwaysShow: true, doc: 'Empty for a key\'s village. Otherwise the name of an area beside it, such as Meadow: a place of its own, reached by an Exit whose `to` is KEY:Area.' });
  p.levelField('notes', 'Bool', { defaultOverride: { id: 'V_Bool', params: [false] }, editorAlwaysShow: true, doc: 'Whether the stones you can step to show their notes here. On in the Meadow, where walking is taught; off everywhere else, so the way on is worked out (or heard) from the note you stand on. The player can turn names on or off for themselves.' });
  p.entityField('Villager', 'teaches', 'String', { canBeNull: true, doc: 'A move this villager teaches whoever stands beside them: 3rd or 5th. Empty for none.' });
  prepare(p);

  const old = json.levels.find((l) => l.identifier === id);
  if (old && !force) {
    const last = existsSync(stampFile) ? readFileSync(stampFile, 'utf8').trim() : '';
    if (stampOf(old) !== last) {
      console.error(`${id} has been edited since it was generated. Not overwriting it. Pass --force to replace it.`);
      process.exit(1);
    }
  }

  const rect = (ts, t) => ({ tilesetUid: ts, x: (t % SHEET_COLS) * G, y: Math.floor(t / SHEET_COLS) * G, w: G, h: G });
  const levelUid = old?.uid ?? p.uid();
  const { worldX, worldY } = where(json);
  const entityInstances = entities.map((e) => {
    const def = p.entityDef(e.kind);
    const tile = e.kind === 'Villager' && e.fields.tile != null ? rect(DUNGEON, e.fields.tile) : def.tileRect;
    return {
      __identifier: e.kind,
      __grid: [e.x, e.y],
      __pivot: [0, 0],
      __tags: [],
      __tile: tile,
      __smartColor: def.color,
      iid: iid('entity', id, e.kind, e.x, e.y),
      width: G,
      height: G,
      defUid: def.uid,
      px: [e.x * G, e.y * G],
      fieldInstances: def.fieldDefs.map((f) => fieldInstance(f, e.fields[f.identifier] ?? f.defaultOverride?.params?.[0] ?? null)),
      __worldX: worldX + e.x * G,
      __worldY: worldY + e.y * G,
    };
  });
  const gridTile = (x, y, t) => ({ px: [x * G, y * G], src: [(t % SHEET_COLS) * G, Math.floor(t / SHEET_COLS) * G], f: 0, t, d: [x + y * W], a: 1 });
  const propTiles = [...props.entries()].map(([k, t]) => [...k.split(',').map(Number), t]).sort((a, b) => a[2] - b[2] || a[0] - b[0] || a[1] - b[1]).map(([x, y, t]) => gridTile(x, y, t));
  const layerInstance = (def) => {
    const ts = def.tilesetDefUid;
    return {
      __identifier: def.identifier,
      __type: def.type,
      __cWid: W,
      __cHei: H,
      __gridSize: G,
      __opacity: 1,
      __pxTotalOffsetX: 0,
      __pxTotalOffsetY: 0,
      __tilesetDefUid: ts,
      __tilesetRelPath: ts ? json.defs.tilesets.find((t) => t.uid === ts).relPath : null,
      iid: iid('layer', id, def.identifier),
      levelId: levelUid,
      layerDefUid: def.uid,
      pxOffsetX: 0,
      pxOffsetY: 0,
      visible: true,
      optionalRules: [],
      intGridCsv: def.type === 'IntGrid' ? new Array(W * H).fill(0) : [],
      autoLayerTiles: [],
      seed: 2000 + def.uid,
      overrideTilesetUid: null,
      gridTiles: def.identifier === 'Props' ? propTiles : def.identifier === 'Ground' ? ground.map(([x, y, t]) => gridTile(x, y, t)) : [],
      entityInstances: def.type === 'Entities' ? entityInstances : [],
    };
  };
  const village = json.levels.find((l) => l.identifier === 'C_major');
  const level = {
    identifier: id,
    iid: iid('level', id),
    uid: levelUid,
    worldX,
    worldY,
    worldDepth: 0,
    pxWid: W * G,
    pxHei: H * G,
    __bgColor: village.__bgColor,
    bgColor: null,
    useAutoIdentifier: false,
    bgRelPath: null,
    bgPos: null,
    bgPivotX: 0.5,
    bgPivotY: 0.5,
    __smartColor: village.__smartColor,
    __bgPos: null,
    externalRelPath: null,
    fieldInstances: json.defs.levelFields.map((f) => fieldInstance(f, { key, area, ...fields }[f.identifier] ?? f.defaultOverride?.params?.[0] ?? null)),
    layerInstances: json.defs.layers.map(layerInstance),
    __neighbours: [],
  };
  if (old) json.levels[json.levels.indexOf(old)] = level;
  else json.levels.push(level);
  p.save();
  writeFileSync(stampFile, stampOf(level) + '\n');
  console.log(`Wrote ${id}: ${entityInstances.length} entities, ${propTiles.length} props, ${W}x${H} cells.`);
}
