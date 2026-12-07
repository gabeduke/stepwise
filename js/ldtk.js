// Reads an LDtk project (https://ldtk.io) into the little the game needs.
// Pure: JSON in, plain objects out. Only fields LDtk documents as stable are
// read, so a file saved again by the editor loads the same way.

const fieldsOf = (list) => Object.fromEntries((list ?? []).map((f) => [f.__identifier, f.__value]));

export function parseProject(json) {
  const tilesets = {};
  for (const t of json.defs?.tilesets ?? []) {
    if (!t.relPath) continue;
    tilesets[t.uid] = { uid: t.uid, name: t.identifier, rel: t.relPath, grid: t.tileGridSize, cols: t.__cWid };
  }
  const entityTiles = {};
  for (const e of json.defs?.entities ?? []) {
    if (e.tileRect) entityTiles[e.identifier] = { ts: e.tileRect.tilesetUid, sx: e.tileRect.x, sy: e.tileRect.y };
  }
  // The names of each IntGrid layer's values, by layer and value.
  const gridNames = {};
  for (const l of json.defs?.layers ?? []) {
    if (l.type === 'IntGrid') gridNames[l.identifier] = Object.fromEntries((l.intGridValues ?? []).map((v) => [v.value, String(v.identifier ?? '').toLowerCase()]));
  }
  const levels = (json.levels ?? []).map((lv) => {
    const layers = [];
    const entities = [];
    const water = new Set(); // "x,y" cells painted on an IntGrid layer named Water
    // "x,y" -> 'land' or 'water': cells painted on an IntGrid layer named
    // Field. Every one is a stone of its own, for open ground to roam.
    const field = new Map();

    let grid = json.defaultGridSize ?? 16;
    // LDtk lists the top layer first; draw order is the reverse.
    for (const li of [...(lv.layerInstances ?? [])].reverse()) {
      grid = li.__gridSize ?? grid;
      if (li.__type === 'Entities') {
        for (const e of li.entityInstances) {
          entities.push({
            id: e.iid,
            kind: e.__identifier,
            cx: e.__grid[0],
            cy: e.__grid[1],
            fields: fieldsOf(e.fieldInstances),
          });
        }
        continue;
      }
      if (li.__type === 'IntGrid' && li.__identifier === 'Water') {
        const w = li.__cWid;
        (li.intGridCsv ?? []).forEach((v, i) => v && water.add(`${i % w},${Math.floor(i / w)}`));
      }
      if (li.__type === 'IntGrid' && li.__identifier === 'Field') {
        const w = li.__cWid;
        const names = gridNames.Field ?? {};
        (li.intGridCsv ?? []).forEach((v, i) => {
          if (!v) return;
          const at = `${i % w},${Math.floor(i / w)}`;
          const ground = names[v] === 'water' ? 'water' : 'land';
          field.set(at, ground);
          if (ground === 'water') water.add(at); // drawn as water too
        });
      }
      const tiles = [...(li.gridTiles ?? []), ...(li.autoLayerTiles ?? [])];
      if (!tiles.length) continue;
      layers.push({
        name: li.__identifier,
        ts: li.overrideTilesetUid ?? li.__tilesetDefUid,
        tiles: tiles.map((t) => ({ x: t.px[0], y: t.px[1], sx: t.src[0], sy: t.src[1] })),
      });
    }
    return {
      id: lv.identifier,
      iid: lv.iid,
      fields: fieldsOf(lv.fieldInstances),
      grid,
      w: Math.round(lv.pxWid / grid),
      h: Math.round(lv.pxHei / grid),
      bg: lv.__bgColor ?? json.defaultLevelBgColor ?? '#000',
      layers,
      entities,
      water,
      field,
    };
  });
  return { tilesets, entityTiles, levels };
}

// A place is a key's village ('C') or an area beside it ('C:Meadow'): a
// level whose `area` field is set. Saves and exits name places.
export const placeOf = (level) => (level.fields.area ? `${level.fields.key}:${level.fields.area}` : level.fields.key);
export const keyOfPlace = (place) => String(place).split(':')[0];
export const levelByPlace = (project, place) => project.levels.find((l) => placeOf(l) === place) ?? null;
// The village of a key: its level with no area.
export const levelByKey = (project, key) => levelByPlace(project, key);
