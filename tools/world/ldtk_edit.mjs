// Small, careful edits to world/stepwise.ldtk from a script, in the shapes
// LDtk 1.5.3 itself saves, so the file still opens in the editor. New uids
// come from the project's nextUid. Nothing here rewrites what is already
// there unless asked to by name.
//
//   import { open } from './ldtk_edit.mjs';
//   const p = open();
//   p.entityField('Villager', 'teaches', 'String', { canBeNull: true });
//   p.save();

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from './ldtk_json.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const FILE = join(root, 'world', 'stepwise.ldtk');
const G = 16;

// A stable iid from its parts, so a rerun writes the same ids.
export const iid = (...parts) => {
  const h = createHash('sha1').update(parts.join('|')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

const FIELD_TYPES = { Bool: ['Bool', 'F_Bool', 'V_Bool'], Int: ['Int', 'F_Int', 'V_Int'], String: ['String', 'F_String', 'V_String'] };

function fieldDef(uid, identifier, kind, extra = {}) {
  const [__type, type] = FIELD_TYPES[kind] ?? [kind, kind];
  return {
    identifier, doc: null, __type, uid, type, isArray: false, canBeNull: false, arrayMinLength: null, arrayMaxLength: null,
    editorDisplayMode: 'NameAndValue', editorDisplayScale: 1, editorDisplayPos: 'Above', editorLinkStyle: 'StraightArrow',
    editorDisplayColor: null, editorAlwaysShow: false, editorShowInWorld: true, editorCutLongValues: true, editorTextSuffix: null,
    editorTextPrefix: null, useForSmartColor: false, exportToToc: false, searchable: false, min: null, max: null, regex: null,
    acceptFileTypes: null, defaultOverride: null, textLanguageMode: null, symmetricalRef: false, autoChainRef: false,
    allowOutOfLevelRef: true, allowedRefs: 'OnlySame', allowedRefsEntityUid: null, allowedRefTags: [], tilesetUid: null,
    ...extra,
  };
}

export function fieldInstance(def, value) {
  const kind = def.__type.startsWith('LocalEnum') ? 'String' : def.__type;
  return {
    __identifier: def.identifier,
    __type: def.__type,
    __value: value,
    __tile: null,
    defUid: def.uid,
    realEditorValues: value == null ? [] : [{ id: FIELD_TYPES[kind][2], params: [value] }],
  };
}

export function open(file = FILE) {
  const text = readFileSync(file, 'utf8');
  const json = JSON.parse(text);
  const uid = () => json.nextUid++;
  const entityDef = (kind) => {
    const d = json.defs.entities.find((e) => e.identifier === kind);
    if (!d) throw new Error(`No entity ${kind}`);
    return d;
  };
  const levelOf = (id) => {
    const l = json.levels.find((x) => x.identifier === id);
    if (!l) throw new Error(`No level ${id}`);
    return l;
  };
  const entitiesLayer = (level) => level.layerInstances.find((l) => l.__type === 'Entities');

  const api = {
    json,
    // Add a field to an entity kind, and to every instance of it (as its default).
    entityField(kind, identifier, type, extra = {}) {
      const def = entityDef(kind);
      let f = def.fieldDefs.find((x) => x.identifier === identifier);
      if (!f) {
        f = fieldDef(uid(), identifier, type, extra);
        def.fieldDefs.push(f);
      }
      for (const level of json.levels) {
        for (const e of entitiesLayer(level).entityInstances) {
          if (e.__identifier !== kind || e.fieldInstances.some((x) => x.defUid === f.uid)) continue;
          e.fieldInstances.push(fieldInstance(f, f.defaultOverride?.params?.[0] ?? null));
        }
      }
      return f;
    },
    // Add a level field, and its default to every level.
    levelField(identifier, type, extra = {}) {
      let f = json.defs.levelFields.find((x) => x.identifier === identifier);
      if (!f) {
        f = fieldDef(uid(), identifier, type, extra);
        json.defs.levelFields.push(f);
      }
      for (const level of json.levels) {
        if (!level.fieldInstances.some((x) => x.defUid === f.uid)) level.fieldInstances.push(fieldInstance(f, f.defaultOverride?.params?.[0] ?? null));
      }
      return f;
    },
    // Set a level field on one level.
    setLevelField(levelId, identifier, value) {
      const level = levelOf(levelId);
      const def = json.defs.levelFields.find((x) => x.identifier === identifier);
      if (!def) throw new Error(`No level field ${identifier}`);
      const fi = level.fieldInstances.find((x) => x.defUid === def.uid);
      if (fi) Object.assign(fi, fieldInstance(def, value));
      else level.fieldInstances.push(fieldInstance(def, value));
    },
    // Set a field on the entities a test picks out. Returns how many changed.
    setField(levelId, pick, identifier, value) {
      let n = 0;
      for (const e of entitiesLayer(levelOf(levelId)).entityInstances) {
        if (!pick(e)) continue;
        const fi = e.fieldInstances.find((x) => x.__identifier === identifier);
        if (!fi) throw new Error(`${e.__identifier} has no field ${identifier}`);
        const def = entityDef(e.__identifier).fieldDefs.find((x) => x.uid === fi.defUid);
        Object.assign(fi, fieldInstance(def, value));
        n++;
      }
      return n;
    },
    field: (e, identifier) => e.fieldInstances.find((x) => x.__identifier === identifier)?.__value,
    entities: (levelId) => entitiesLayer(levelOf(levelId)).entityInstances,
    level: levelOf,
    entityDef,
    uid,
    save(to = file) {
      writeFileSync(to, stringify(json)); // LDtk's own layout, so a save in the editor changes nothing
    },
  };
  return api;
}

export { G };
