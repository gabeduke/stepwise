// Adds to world/stepwise.ldtk what open ground and spells need, and nothing
// else: a Field layer to paint ground that can be roamed (Land) or rowed
// (Water), and a Thing entity that answers a spell. Safe to run again.
//
//   node tools/world/add_open_ground.mjs

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { open } from './ldtk_edit.mjs';
import { stampOf } from './level_writer.mjs';

// The areas a builder wrote, and the stamp that says it may write them again.
// A new empty layer is not an edit: a stamp that matched still matches after.
const STAMPS = { C_Meadow: new URL('../../world/.meadow-generated', import.meta.url) };

const p = open();
const fresh = Object.entries(STAMPS).filter(([id, file]) => existsSync(file) && readFileSync(file, 'utf8').trim() === stampOf(p.level(id)));
p.intGridLayer('Field', [{ identifier: 'Land', color: '#8FCB6B' }, { identifier: 'Water', color: '#4B9FD0' }], {
  doc: 'Open ground. Every painted cell is a stone, by the same rule as the rest (east a step up, north a 3rd up), so an area can be roamed rather than walked along a path. Water is crossed by boat. A Stone, Door or other entity on a painted cell stays what it is; a Thing\'s cell is never a stone.',
});
p.entityKind('Thing', {
  color: '#FFE08A',
  doc: 'Something a spell answers: a cricket, a torch, a sleeping watchman. Stands on a cell of its own, not a stone. Cast its spell (chords held one after another) while standing beside it and it is done, for good.',
});
p.entityField('Thing', 'spell', 'String', { editorAlwaysShow: true, doc: 'What it answers: a spell\'s name from js/progression.js (Sleep, Lightning, Fog) or chords of the key as numerals, in order (vii°, or V I).' });
p.entityField('Thing', 'is', 'String', { canBeNull: true, doc: 'Optional: the tile in js/progression.js it stands for (sleeper, thicket, lookout). The tests check it answers that tile\'s spell.' });
p.entityField('Thing', 'tile', 'Int', { canBeNull: true, min: 0, max: 131, doc: 'Its picture from the dungeon sheet. Empty: a small glowing mote.' });
p.entityField('Thing', 'doneTile', 'Int', { canBeNull: true, min: 0, max: 131, doc: 'Its picture once done. Empty: the same picture (a mote glows bright).' });
p.entityField('Thing', 'gone', 'Bool', { defaultOverride: { id: 'V_Bool', params: [false] }, doc: 'Once done, it goes (a cricket caught) instead of staying (a torch lit).' });
p.entityField('Thing', 'text', 'String', { canBeNull: true, editorDisplayMode: 'Hidden', doc: 'What it says while you stand beside it. {1} to {7} become the notes of the key.' });
p.entityField('Thing', 'doneText', 'String', { canBeNull: true, editorDisplayMode: 'Hidden', doc: 'What it says once done.' });
p.save();
for (const [id, file] of fresh) writeFileSync(file, stampOf(p.level(id)) + '\n');
console.log('The world file has a Field layer and a Thing entity.');
