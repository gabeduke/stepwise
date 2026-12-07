// Writes the Meadow, the opening area before the village of C, into
// world/stepwise.ldtk as its own level (key C, area Meadow), leaving every
// other level as it is.
//
//   node tools/world/build_meadow.mjs           (refuses once the level was edited in LDtk)
//   node tools/world/build_meadow.mjs --force   (replaces it anyway)
//
// It teaches walking, one idea at a time, each behind the one before:
//   1. East is a step up: a lane past the old tuner's cottage. Steps only.
//   2. South is a 3rd down: a villager teaches the 3rd at the lane's end, and
//      the path drops down the hill by three of them.
//   3. West is a step down: back along the hillside.
//   4. Out of keys: a long stair of 3rds down runs off a two-octave keyboard,
//      so the note you stand on, an octave up, moves the hand.
//   5. North is a 3rd up: two of them, to the road into the village.
// Steps alone reach only the lane (tests/progression.test.js checks it).

import { createHash } from 'node:crypto';
import { G, iid, open, fieldInstance } from './ldtk_edit.mjs';

const ID = 'C_Meadow';
const W = 18;
const H = 17;
const SHEET_COLS = 12;
const TOWN = 1;
const DUNGEON = 2;

// ── the stones ──
const entities = [];
const put = (kind, x, y, fields = {}) => entities.push({ kind, x, y, fields });
const row = (y, a, b) => { for (let x = a; x <= b; x++) put('Stone', x, y); };
const col = (x, a, b) => { for (let y = a; y <= b; y++) put('Stone', x, y); };

put('Start', 6, 4);
row(4, 7, 11); // the lane: east, a step up each time
col(11, 5, 7); // down the hill by 3rds
row(7, 5, 10); // the hillside, west
col(5, 8, 13); // the long stair down
row(13, 6, 10); // the foot of the hill, east
col(10, 11, 12); // up by 3rds
put('Exit', 11, 11, { to: 'C' });

put('Villager', 5, 4, { tile: 111, text: 'Wake up, apprentice. The town below has gone quiet, and only its stones still remember their notes. Play {2}, the stone east of you, to step onto it. Any octave will do.' });
put('Sign', 8, 3, { text: 'East is a step up the scale, and up the keyboard: {1}, {2}, {3}, {4}, {5}, {6}.' });
put('Villager', 12, 4, { tile: 98, teaches: '3rd', text: 'The path drops down the hill by 3rds. South is a 3rd down: skip a note, and go down the keyboard. From {6}, play the {4} below.' });
put('Sign', 8, 8, { text: 'West walks back down the scale, a step at a time: {7}, {6}, {5}, {4}, {3}, {2}, {1}.' });
put('Sign', 4, 8, { text: 'A long way down: every stone a 3rd lower. Out of keys? Play the note you stand on an octave higher. Your hand moves; you stay put.' });
put('Sign', 11, 13, { text: 'North is a 3rd up the keyboard: from {1}, play the {3} above. The village of {key} is over the rise.' });

// ── the tiles ──
const props = new Map();
const at = (x, y) => `${x},${y}`;
const prop = (x, y, t) => props.set(at(x, y), t);
const stamp = (x, y, rows) => rows.forEach((r, j) => r.forEach((t, i) => t != null && prop(x + i, y + j, t)));
stamp(4, 1, [[52, 53, 54], [64, 67, 66], [84, 85, 75]]); // the old tuner's cottage, its door above him
stamp(1, 4, [[44, 45, 46], [56, 94, 58], [68, 69, 70]]); // his beehive
stamp(14, 7, [[92], [104]]); // a well
for (let x = 12; x < W; x++) prop(x, 11, 39 + (x % 4)); // the road to the village

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const taken = new Set(props.keys());
const near = new Set();
for (const e of entities) {
  taken.add(at(e.x, e.y));
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) near.add(at(e.x + dx, e.y + dy));
}
const free = (x, y) => x >= 0 && y >= 0 && x < W && y < H && !taken.has(at(x, y)) && !near.has(at(x, y));
const rand = rng(20261207);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const edge = Math.min(x, y, W - 1 - x, H - 1 - y);
    if (!free(x, y)) continue;
    const chance = edge === 0 ? 1 : edge === 1 ? 0.7 : 0.12;
    if (rand() >= chance) continue;
    const yellow = rand() < 0.3;
    const tall = edge > 0 && rand() < 0.5 && free(x, y - 1) && y > 0;
    if (tall) {
      prop(x, y - 1, yellow ? 3 : 4);
      prop(x, y, yellow ? 15 : 16);
      taken.add(at(x, y - 1));
    } else {
      prop(x, y, rand() < 0.15 ? 5 : yellow ? 27 : 28);
    }
    taken.add(at(x, y));
  }
}
// A few ferns and mushrooms, kept off the path and its edges.
for (let i = 0; i < 30; i++) {
  const x = 1 + Math.floor(rand() * (W - 2));
  const y = 1 + Math.floor(rand() * (H - 2));
  if (free(x, y) && rand() < 0.5) {
    prop(x, y, rand() < 0.6 ? 17 : 29);
    taken.add(at(x, y));
  }
}
const ground = [];
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const r = rand();
  ground.push([x, y, r < 0.45 ? 0 : r < 0.75 ? 1 : 2]); // tile 2 has flowers: it is a meadow
}

// ── into the project ──
const p = open();
const json = p.json;
p.levelField('area', 'String', { canBeNull: true, editorAlwaysShow: true, doc: 'Empty for a key\'s village. Otherwise the name of an area beside it, such as Meadow: a place of its own, reached by an Exit whose `to` is KEY:Area.' });
p.entityField('Villager', 'teaches', 'String', { canBeNull: true, doc: 'A move this villager teaches whoever stands beside them: 3rd or 5th. Empty for none.' });

const old = json.levels.find((l) => l.identifier === ID);
const stampOf = (level) => createHash('sha256').update(JSON.stringify(level.layerInstances.map((l) => [l.entityInstances.map((e) => [e.__identifier, e.__grid, e.fieldInstances.map((f) => f.__value)]), l.gridTiles.length]))).digest('hex');
const force = process.argv.includes('--force');

const rect = (ts, t) => ({ tilesetUid: ts, x: (t % SHEET_COLS) * G, y: Math.floor(t / SHEET_COLS) * G, w: G, h: G });
const levelUid = old?.uid ?? p.uid();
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
    iid: iid('entity', ID, e.kind, e.x, e.y),
    width: G,
    height: G,
    defUid: def.uid,
    px: [e.x * G, e.y * G],
    fieldInstances: def.fieldDefs.map((f) => fieldInstance(f, e.fields[f.identifier] ?? f.defaultOverride?.params?.[0] ?? null)),
    __worldX: 0, // set below, once the level has its place
    __worldY: 0,
  };
});
const gridTile = (x, y, t) => ({ px: [x * G, y * G], src: [(t % SHEET_COLS) * G, Math.floor(t / SHEET_COLS) * G], f: 0, t, d: [x + y * W], a: 1 });
const propTiles = [...props.entries()].map(([k, t]) => [...k.split(',').map(Number), t]).sort((a, b) => a[2] - b[2] || a[0] - b[0] || a[1] - b[1]).map(([x, y, t]) => gridTile(x, y, t));

const layerDefs = json.defs.layers;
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
    iid: iid('layer', ID, def.identifier),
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

// West of the village, in LDtk's world view, as the walk comes in from the west.
const village = json.levels.find((l) => l.identifier === 'C_major');
const worldX = village.worldX - W * G - 64;
const worldY = village.worldY + 32;
for (const e of entityInstances) {
  e.__worldX = worldX + e.px[0];
  e.__worldY = worldY + e.px[1];
}
const keyDef = json.defs.levelFields.find((f) => f.identifier === 'key');
const areaDef = json.defs.levelFields.find((f) => f.identifier === 'area');
const level = {
  identifier: ID,
  iid: iid('level', ID),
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
  fieldInstances: [fieldInstance(keyDef, 'C'), fieldInstance(areaDef, 'Meadow')],
  layerInstances: layerDefs.map(layerInstance),
  __neighbours: [],
};

const STAMP_FILE = new URL('../../world/.meadow-generated', import.meta.url);
const { existsSync, readFileSync, writeFileSync } = await import('node:fs');
if (old && !force) {
  const last = existsSync(STAMP_FILE) ? readFileSync(STAMP_FILE, 'utf8').trim() : '';
  if (stampOf(old) !== last) {
    console.error(`${ID} has been edited since it was generated. Not overwriting it. Pass --force to replace it.`);
    process.exit(1);
  }
}
if (old) json.levels[json.levels.indexOf(old)] = level;
else json.levels.push(level);
p.save();
writeFileSync(STAMP_FILE, stampOf(level) + '\n');
console.log(`Wrote ${ID}: ${entityInstances.length} entities, ${propTiles.length} props, ${W}x${H} cells.`);
