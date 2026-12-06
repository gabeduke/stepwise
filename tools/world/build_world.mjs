// Writes the first draft of world/stepwise.ldtk: the village of C major.
//
//   node tools/world/build_world.mjs           (refuses if the file was edited since)
//   node tools/world/build_world.mjs --force   (overwrites it anyway)
//
// The .ldtk file is the source of truth and is meant to be edited in LDtk
// (https://ldtk.io). This script only gives it a starting point, and the same
// ids every run, so saved progress survives a rebuild.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(root, 'world', 'stepwise.ldtk');
const STAMP = join(root, 'world', '.generated');
const G = 16;
const W = 41;
const H = 24;
const TOWN = 1;
const DUNGEON = 2;
const SHEET_COLS = 12;

const sha = (s, algo = 'sha256') => createHash(algo).update(s).digest('hex');
const iid = (...parts) => {
  const h = sha(parts.join('|'), 'sha1');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};
const rect = (ts, t) => ({ tilesetUid: ts, x: (t % SHEET_COLS) * G, y: Math.floor(t / SHEET_COLS) * G, w: G, h: G });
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

// ---------------------------------------------------------------- the village

const KEY = 'C';
const START = [20, 13];
const entities = []; // { kind, x, y, fields }
const put = (kind, x, y, fields = {}) => entities.push({ kind, x, y, fields });
const stones = (cells, fields = {}) => cells.forEach(([x, y]) => put('Stone', x, y, fields));
const row = (y, from, to) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, y]);
const col = (x, from, to) => Array.from({ length: to - from + 1 }, (_, i) => [x, from + i]);

// The main road. East climbs the scale, west walks down it.
put('Start', ...START);
put('Exit', 9, 13, { to: 'F' });
put('Gate', 10, 13, { opens: 'Wins', needs: 5 });
stones(row(13, 11, 19));
stones(row(13, 21, 24));
stones(row(13, 25, 28), { hidden: true });
stones(row(13, 29, 29));
put('Gate', 30, 13, { opens: 'Wins', needs: 5 });
put('Exit', 31, 13, { to: 'G' });
put('Door', 18, 12, { game: 'Find' });
put('Door', 14, 12, { game: 'Run' });

// North, behind the first gate: a stair of thirds up to the lane.
put('Gate', 22, 12, { opens: 'Wins', needs: 1 });
stones(col(22, 8, 11));
stones(row(8, 18, 21));
stones(row(8, 23, 26));
put('Gate', 27, 8, { opens: 'Chord', chord: 4 });
stones(row(8, 28, 29));
put('Door', 18, 7, { game: 'Chord' });
put('Door', 29, 7, { game: 'Ear' });

// South: a chord gate, a misty stair, another gate, and the tower.
stones(col(20, 14, 15));
put('Gate', 20, 16, { opens: 'Chord', chord: 1, text: 'A chord gate. Hold {1}, {3} and {5} together.' });
stones(col(20, 17, 18), { hidden: true });
stones([[20, 19], [21, 19]]);
put('Gate', 22, 19, { opens: 'Chord', chord: 5, text: 'This gate wants the V chord. It is built on {5}.' });
stones(row(19, 23, 24), { hidden: true });
stones([[25, 19]]);
put('Door', 25, 18, { game: 'Spire' });

put('Villager', 20, 12, { tile: 85, text: 'Every stone is a note. Play the note of a stone beside you and you step onto it. Any octave will do.' });
put('Sign', 16, 12, { text: 'East climbs the scale a step at a time. West walks back down.' });
put('Sign', 21, 14, { text: 'North and south move by thirds: one note of the scale is skipped. South of {1} lies {6}.' });
put('Sign', 23, 11, { text: 'Three stones north in a row: {5}, {7}, {2}. Held together they are the V chord.' });
put('Villager', 20, 7, { tile: 86, text: 'In that house they practise the three chords most songs lean on: I, IV and V.' });
put('Villager', 27, 7, { tile: 99, text: 'They play a note and you play it back. Listen for how far it sits from {1}.' });
put('Sign', 19, 17, { text: 'Mist. The stones keep the rule all the same: south is a third down.' });
put('Sign', 24, 12, { text: 'Mist on the road east. It still climbs the scale: after {5} comes {6}, then {7}, then {1}.' });
put('Villager', 26, 18, { tile: 100, text: 'The Stair in the Mist. Only the notes of {key} major are stone.' });
put('Sign', 12, 12, { text: 'West, past the gate: the road to F major.' });
put('Sign', 28, 12, { text: 'East, past the gate: the road to G major.' });

// ------------------------------------------------------------------ the tiles

const props = new Map(); // "x,y" -> tile id
const at = (x, y) => `${x},${y}`;
const prop = (x, y, t) => props.set(at(x, y), t);
const stamp = (x, y, rows) => rows.forEach((r, j) => r.forEach((t, i) => t != null && prop(x + i, y + j, t)));

const HOUSE = {
  redWood: [[52, 53, 54], [64, 67, 66], [84, 85, 75]],
  greyWood: [[48, 49, 50], [60, 63, 62], [72, 85, 84]],
  redStone: [[52, 53, 54], [64, 67, 66], [88, 89, 79]],
  greyStone: [[48, 49, 50], [60, 63, 62], [76, 89, 88]],
};
stamp(17, 9, HOUSE.redWood); // Find the Note
stamp(13, 9, HOUSE.greyWood); // Scale Run
stamp(17, 4, HOUSE.greyStone); // Three Chords
stamp(28, 4, HOUSE.redStone); // Play It Back
stamp(24, 14, [
  [99, 100, 100, 101],
  [126, 125, 125, 126],
  [126, 113, 114, 126],
  [126, 123, 124, 126],
]); // the tower

stamp(17, 15, [[92], [104]]); // a well
stamp(13, 15, [[44, 45, 46], [56, 94, 58], [68, 69, 70]]); // a fenced beehive
stamp(30, 15, [[95]]);
stamp(31, 16, [[95]]);
stamp(24, 6, [[80, 81, 82]]);
stamp(11, 6, [[106]]);
stamp(32, 9, [[107]]);
// The roads out of the village, beyond the exits.
for (let x = 0; x <= 8; x++) prop(x, 13, 39 + (x % 4));
for (let x = 32; x < W; x++) prop(x, 13, 39 + (x % 4));

const taken = new Set(props.keys());
const near = new Set();
for (const e of entities) {
  taken.add(at(e.x, e.y));
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) near.add(at(e.x + dx, e.y + dy));
}
const free = (x, y) => x >= 0 && y >= 0 && x < W && y < H && !taken.has(at(x, y)) && !near.has(at(x, y));

// A wood all round, thick at the edge and thinning inward.
const rand = rng(20261206);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const edge = Math.min(x, y, W - 1 - x, H - 1 - y);
    if (!free(x, y)) continue;
    const chance = edge === 0 ? 1 : edge === 1 ? 0.8 : edge === 2 ? 0.35 : 0.045;
    if (rand() >= chance) continue;
    const yellow = rand() < 0.22;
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
for (let i = 0; i < 26; i++) {
  const x = 2 + Math.floor(rand() * (W - 4));
  const y = 2 + Math.floor(rand() * (H - 4));
  if (free(x, y)) {
    prop(x, y, rand() < 0.5 ? 29 : 17);
    taken.add(at(x, y));
  }
}

const ground = [];
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const r = rand();
    ground.push({ x, y, t: r < 0.7 ? 0 : r < 0.93 ? 1 : 2 });
  }
}

// ------------------------------------------------------------- the LDtk file

const fieldDef = (uid, identifier, kind, extra = {}) => {
  const types = {
    Bool: ['Bool', 'F_Bool'],
    Int: ['Int', 'F_Int'],
    String: ['String', 'F_String'],
    Game: ['LocalEnum.Game', 'F_Enum(3)'],
    Opens: ['LocalEnum.Opens', 'F_Enum(4)'],
  };
  return {
    identifier,
    doc: null,
    __type: types[kind][0],
    uid,
    type: types[kind][1],
    isArray: false,
    canBeNull: false,
    arrayMinLength: null,
    arrayMaxLength: null,
    editorDisplayMode: 'NameAndValue',
    editorDisplayScale: 1,
    editorDisplayPos: 'Above',
    editorLinkStyle: 'StraightArrow',
    editorDisplayColor: null,
    editorAlwaysShow: false,
    editorShowInWorld: true,
    editorCutLongValues: true,
    editorTextSuffix: null,
    editorTextPrefix: null,
    useForSmartColor: false,
    exportToToc: false,
    searchable: false,
    min: null,
    max: null,
    regex: null,
    acceptFileTypes: null,
    defaultOverride: null,
    textLanguageMode: null,
    symmetricalRef: false,
    autoChainRef: false,
    allowOutOfLevelRef: true,
    allowedRefs: 'OnlySame',
    allowedRefsEntityUid: null,
    allowedRefTags: [],
    tilesetUid: null,
    ...extra,
  };
};
const dflt = (id, v) => ({ defaultOverride: { id, params: [v] } });

const entityDef = (uid, identifier, color, tile, doc, fieldDefs = [], extra = {}) => ({
  identifier,
  uid,
  tags: [],
  exportToToc: false,
  allowOutOfBounds: false,
  doc,
  width: G,
  height: G,
  resizableX: false,
  resizableY: false,
  minWidth: null,
  maxWidth: null,
  minHeight: null,
  maxHeight: null,
  keepAspectRatio: false,
  tileOpacity: 1,
  fillOpacity: 0.08,
  lineOpacity: 0,
  hollow: false,
  color,
  renderMode: 'Tile',
  showName: false,
  tilesetId: tile.tilesetUid,
  tileRenderMode: 'FitInside',
  tileRect: tile,
  uiTileRect: null,
  nineSliceBorders: [],
  maxCount: 0,
  limitScope: 'PerLevel',
  limitBehavior: 'MoveLastOne',
  pivotX: 0,
  pivotY: 0,
  fieldDefs,
  ...extra,
});

const ENTITY_DEFS = [
  entityDef(10, 'Start', '#FFD86B', rect(DUNGEON, 84), 'Where the player begins. It is a stone too, and its note is the keynote: every other stone counts from here.', [], { maxCount: 1 }),
  entityDef(11, 'Stone', '#C8D0D8', rect(TOWN, 43), 'A stepping stone. Its note follows from where it lies: east of the Start is a step up the scale, north is a third up.', [
    fieldDef(20, 'hidden', 'Bool', { ...dflt('V_Bool', false), editorDisplayMode: 'NameAndValue', doc: 'Mist: the note is not shown until the stone has been stood on.' }),
  ]),
  entityDef(12, 'Door', '#FFB04A', rect(TOWN, 85), 'A stone that opens a game when stepped on. Put it at a dead end.', [
    fieldDef(21, 'game', 'Game', { ...dflt('V_String', 'Find'), editorAlwaysShow: true }),
  ]),
  entityDef(13, 'Gate', '#E4573D', rect(TOWN, 69), 'A stone that is shut. It opens to a held chord, or once enough games are won. It must stand between two stones.', [
    fieldDef(22, 'opens', 'Opens', { ...dflt('V_String', 'Wins'), editorAlwaysShow: true }),
    fieldDef(23, 'needs', 'Int', { ...dflt('V_Int', 1), min: 1, max: 5, doc: 'For Wins: how many of this village\'s games must be won.' }),
    fieldDef(24, 'chord', 'Int', { ...dflt('V_Int', 1), min: 1, max: 5, doc: 'For Chord: 1, 4 or 5 (the I, IV or V chord).' }),
    fieldDef(25, 'text', 'String', { canBeNull: true, editorDisplayMode: 'Hidden', doc: 'What the gate says while shut. {1} to {7} become the notes of the key.' }),
  ]),
  entityDef(14, 'Exit', '#7FD0FF', rect(TOWN, 83), 'A stone that leads to another key. Put it at a dead end.', [
    fieldDef(26, 'to', 'String', { ...dflt('V_String', 'G'), editorAlwaysShow: true }),
  ]),
  entityDef(15, 'Sign', '#B98A5A', rect(TOWN, 83), 'Says its text while the player stands beside it. Not a stone.', [
    fieldDef(27, 'text', 'String', { editorDisplayMode: 'Hidden', doc: '{1} to {7} become the notes of the key, {key} its name.' }),
  ]),
  entityDef(16, 'Villager', '#B98A5A', rect(DUNGEON, 85), 'Says its text while the player stands beside them. Not a stone.', [
    fieldDef(28, 'text', 'String', { editorDisplayMode: 'Hidden' }),
    fieldDef(29, 'tile', 'Int', { ...dflt('V_Int', 85), min: 0, max: 131, doc: 'Which character from the dungeon sheet.' }),
  ]),
];
const FIELD_VALUE_ID = { Bool: 'V_Bool', Int: 'V_Int', String: 'V_String' };

const layerDef = (uid, identifier, type, tilesetDefUid, uiColor, doc) => ({
  __type: type,
  identifier,
  type,
  uid,
  doc,
  uiColor,
  gridSize: G,
  guideGridWid: 0,
  guideGridHei: 0,
  displayOpacity: 1,
  inactiveOpacity: 1,
  hideInList: false,
  hideFieldsWhenInactive: false,
  canSelectWhenInactive: true,
  renderInWorldView: true,
  pxOffsetX: 0,
  pxOffsetY: 0,
  parallaxFactorX: 0,
  parallaxFactorY: 0,
  parallaxScaling: true,
  requiredTags: [],
  excludedTags: [],
  autoTilesKilledByOtherLayerUid: null,
  uiFilterTags: [],
  useAsyncRender: false,
  intGridValues: [],
  intGridValuesGroups: [],
  autoRuleGroups: [],
  autoSourceLayerDefUid: null,
  tilesetDefUid,
  tilePivotX: 0,
  tilePivotY: 0,
  biomeFieldUid: null,
});
const LAYER_DEFS = [
  layerDef(5, 'Entities', 'Entities', null, '#FFD86B', 'Stones, doors, gates and the people who talk.'),
  layerDef(6, 'Props', 'Tiles', TOWN, '#7FB86A', 'Trees, houses and fences, drawn over the ground.'),
  layerDef(7, 'Ground', 'Tiles', TOWN, '#5A8F4A', 'Grass.'),
];

const tilesetDef = (uid, identifier, relPath) => ({
  __cWid: 12,
  __cHei: 11,
  identifier,
  uid,
  relPath,
  embedAtlas: null,
  pxWid: 192,
  pxHei: 176,
  tileGridSize: G,
  spacing: 0,
  padding: 0,
  tags: [],
  tagsSourceEnumUid: null,
  enumTags: [],
  customData: [],
  savedSelections: [],
  cachedPixelData: null,
});
const TILESETS = [tilesetDef(TOWN, 'Town', '../assets/world/town.png'), tilesetDef(DUNGEON, 'Dungeon', '../assets/world/dungeon.png')];

const enumDef = (uid, identifier, ids) => ({
  identifier,
  uid,
  values: ids.map((id) => ({ id, tileRect: null, color: 0xc8d0d8 })),
  iconTilesetUid: null,
  externalRelPath: null,
  externalFileChecksum: null,
  tags: [],
});
const ENUMS = [enumDef(3, 'Game', ['Find', 'Run', 'Chord', 'Ear', 'Spire']), enumDef(4, 'Opens', ['Wins', 'Chord'])];

const LEVEL_FIELD = fieldDef(30, 'key', 'String', { ...dflt('V_String', 'C'), editorAlwaysShow: true, doc: 'The major key this village is in.' });

const levelIid = iid('level', KEY);
const worldIid = iid('world');
const layerIid = (name) => iid('layer', KEY, name);

const fieldInstance = (def, value) => {
  const kind = def.__type.startsWith('LocalEnum') ? 'String' : def.__type;
  return {
    __identifier: def.identifier,
    __type: def.__type,
    __value: value,
    __tile: null,
    defUid: def.uid,
    realEditorValues: value == null ? [] : [{ id: FIELD_VALUE_ID[kind], params: [value] }],
  };
};

const entityInstances = entities.map((e) => {
  const def = ENTITY_DEFS.find((d) => d.identifier === e.kind);
  return {
    __identifier: e.kind,
    __grid: [e.x, e.y],
    __pivot: [0, 0],
    __tags: [],
    __tile: e.kind === 'Villager' && e.fields.tile != null ? rect(DUNGEON, e.fields.tile) : def.tileRect,
    __smartColor: def.color,
    iid: iid('entity', KEY, e.kind, e.x, e.y),
    width: G,
    height: G,
    defUid: def.uid,
    px: [e.x * G, e.y * G],
    fieldInstances: def.fieldDefs.map((f) => fieldInstance(f, e.fields[f.identifier] ?? f.defaultOverride?.params[0] ?? null)),
  };
});

const gridTile = (x, y, t) => ({ px: [x * G, y * G], src: [(t % SHEET_COLS) * G, Math.floor(t / SHEET_COLS) * G], f: 0, t, d: [x + y * W], a: 1 });
const layerInstance = (def, extra) => ({
  __identifier: def.identifier,
  __type: def.type,
  __cWid: W,
  __cHei: H,
  __gridSize: G,
  __opacity: 1,
  __pxTotalOffsetX: 0,
  __pxTotalOffsetY: 0,
  __tilesetDefUid: def.tilesetDefUid,
  __tilesetRelPath: def.tilesetDefUid ? TILESETS.find((t) => t.uid === def.tilesetDefUid).relPath : null,
  iid: layerIid(def.identifier),
  levelId: 100,
  layerDefUid: def.uid,
  pxOffsetX: 0,
  pxOffsetY: 0,
  visible: true,
  optionalRules: [],
  intGridCsv: [],
  autoLayerTiles: [],
  seed: 1000 + def.uid,
  overrideTilesetUid: null,
  gridTiles: [],
  entityInstances: [],
  ...extra,
});

const propTiles = [...props.entries()]
  .map(([k, t]) => [...k.split(',').map(Number), t])
  .sort((a, b) => a[1] - b[1] || a[0] - b[0])
  .map(([x, y, t]) => gridTile(x, y, t));

const project = {
  __header__: {
    fileType: 'LDtk Project JSON',
    app: 'LDtk',
    doc: 'https://ldtk.io/json',
    schema: 'https://ldtk.io/files/JSON_SCHEMA.json',
    appAuthor: "Sebastien 'deepnight' Benard",
    appVersion: '1.5.3',
    url: 'https://ldtk.io',
  },
  iid: iid('project'),
  jsonVersion: '1.5.3',
  appBuildId: 473702,
  nextUid: 200,
  identifierStyle: 'Capitalize',
  toc: [],
  worldLayout: 'Free',
  worldGridWidth: 256,
  worldGridHeight: 256,
  defaultLevelWidth: W * G,
  defaultLevelHeight: H * G,
  defaultPivotX: 0,
  defaultPivotY: 0,
  defaultGridSize: G,
  defaultEntityWidth: G,
  defaultEntityHeight: G,
  bgColor: '#1B2A23',
  defaultLevelBgColor: '#2B4A33',
  minifyJson: false,
  externalLevels: false,
  exportTiled: false,
  simplifiedExport: false,
  imageExportMode: 'None',
  exportLevelBg: true,
  pngFilePattern: null,
  backupOnSave: false,
  backupLimit: 10,
  backupRelPath: null,
  levelNamePattern: 'Level_%idx',
  tutorialDesc: null,
  customCommands: [],
  flags: ['UseMultilinesType'],
  defs: {
    layers: LAYER_DEFS,
    entities: ENTITY_DEFS,
    tilesets: TILESETS,
    enums: ENUMS,
    externalEnums: [],
    levelFields: [LEVEL_FIELD],
  },
  levels: [
    {
      identifier: `${KEY}_major`,
      iid: levelIid,
      uid: 100,
      worldX: 0,
      worldY: 0,
      worldDepth: 0,
      pxWid: W * G,
      pxHei: H * G,
      __bgColor: '#2B4A33',
      bgColor: null,
      useAutoIdentifier: false,
      bgRelPath: null,
      bgPos: null,
      bgPivotX: 0.5,
      bgPivotY: 0.5,
      __smartColor: '#8DA693',
      __bgPos: null,
      externalRelPath: null,
      fieldInstances: [fieldInstance(LEVEL_FIELD, KEY)],
      layerInstances: [
        layerInstance(LAYER_DEFS[0], { entityInstances }),
        layerInstance(LAYER_DEFS[1], { gridTiles: propTiles }),
        layerInstance(LAYER_DEFS[2], { gridTiles: ground.map((g) => gridTile(g.x, g.y, g.t)) }),
      ],
      __neighbours: [],
    },
  ],
  worlds: [],
  dummyWorldIid: worldIid,
};

const text = JSON.stringify(project, null, '\t') + '\n';
const force = process.argv.includes('--force');
if (existsSync(OUT) && !force) {
  const last = existsSync(STAMP) ? readFileSync(STAMP, 'utf8').trim() : '';
  if (sha(readFileSync(OUT, 'utf8')) !== last) {
    console.error('world/stepwise.ldtk has been edited since it was generated. Not overwriting it. Pass --force to replace it.');
    process.exit(1);
  }
}
writeFileSync(OUT, text);
writeFileSync(STAMP, sha(text) + '\n');
console.log(`Wrote world/stepwise.ldtk: ${entityInstances.length} entities, ${propTiles.length} props, ${W}x${H} cells.`);
