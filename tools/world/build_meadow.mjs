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

import { G } from './ldtk_edit.mjs';
import { draft, rng, writeLevel } from './level_writer.mjs';

const d = draft(18, 17);
const { put, row, col } = d;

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

d.stamp(4, 1, [[52, 53, 54], [64, 67, 66], [84, 85, 75]]); // the old tuner's cottage, its door above him
d.stamp(1, 4, [[44, 45, 46], [56, 94, 58], [68, 69, 70]]); // his beehive
d.stamp(14, 7, [[92], [104]]); // a well
for (let x = 12; x < d.W; x++) d.prop(x, 11, 39 + (x % 4)); // the road to the village

const rand = rng(20261207);
d.woods(rand);
const ground = d.grass(rand); // a meadow: plenty of flowers

writeLevel({
  id: 'C_Meadow',
  key: 'C',
  area: 'Meadow',
  fields: { notes: true }, // walking is taught here, so the ways on show their notes
  d,
  ground,
  // West of the village in LDtk's world view, as the walk comes in from the west.
  where: (json) => {
    const village = json.levels.find((l) => l.identifier === 'C_major');
    return { worldX: village.worldX - d.W * G - 64, worldY: village.worldY + 32 };
  },
  stampFile: new URL('../../world/.meadow-generated', import.meta.url),
});
