# Stepwise

A music theory adventure for the piano keyboard. You walk a small top-down village by playing notes: every stepping stone is a note, and playing a neighbouring stone's note steps you onto it. The houses hold short games, gates open to chords, and fog lifts as you explore. You start in C major, where every note is a white key.

Behind the village is a map of the circle of fifths. Clearing C lifts the fog from G and F, a 5th either side of it; from there each key you clear opens the next one on, away from C, until the two roads meet at F♯ and D♭. Every key holds five short games. So far only C major has a village; the other keys are played from the map.

It began as one game, the spires: spiral stairs where every stone is one semitone and the only way to move is by interval (`2` is a major 2nd, `m` `3` a minor 3rd, `5` a perfect 5th). Those 18 levels are still here, under "The old spires" on the map.

**Play it: https://gabeduke.github.io/stepwise/** (GitHub Pages, served from `main`.)

Static site, no build step. Three.js is vendored in [`vendor/three/`](vendor/three/).

It installs as an app (the Install button in Chrome and Edge, or Share → Add to Home Screen / Add to Dock in Safari) and plays offline once it has been opened.

- **Offline play:** [`sw.js`](sw.js) fetches every file from the network first, so a deploy shows up at once, and only falls back to its saved copy offline. Its `SHELL` list names the files kept for offline play; `npm test` says if one is missing.
- **Saved games:** they live in the browser's `localStorage`, and the game asks the browser to keep them.
- **Icons:** `node tools/make_icons.mjs` redraws [`icons/`](icons/) from the village sprite.

## Running it

```sh
npm run serve
```

Then open http://localhost:8137. It has to be served over HTTP, not opened as a file, because it uses ES modules.

Add `?all` (or `#all`) to the address to open every key and spire, or `?level=2-3` or `?level=G:run` to start on one.

`index.web.html` is the same page for hosts that take only the game's own files and will not serve `.glb`: Three.js comes from a CDN instead of `vendor/`, and the props load from `assets/*.gltf.json` (made by `node tools/glb_to_json.mjs`).

## The village

The notes are not written on the map. They follow from where a stone lies, counted from the keynote under the start:

| Direction | Note |
| --- | --- |
| East | one step up the scale |
| West | one step down |
| North | a third up |
| South | a third down |
| Two north, nothing between | a 5th up (a leap) |
| Two south, nothing between | a 5th down (a leap) |

So the four stones around you always carry four different notes, three stones in a line north to south spell a chord, and the same village plays in any key.

- **Leaps** cross water. Two thirds make a 5th, so a stone two north, with nothing between, is a 5th up, and playing that note leaps there. In C the Scale Run house stands across a pond: the way there needs steps and leaps, through mist you can only leap in and out of, and a hidden stone leaps back up to the road.
- **Doors** stand at dead ends, counting leaps. Step onto one and its game opens; when it ends you are back on the doorstep.
- **Chord gates** open when you stand beside them and hold the chord (I, IV or V), all notes together. On the piano on screen, taps latch there.
- **Star gates** open once enough of the village's games are won. The roads out need all five.
- **Mist** hides a stone's note until you have stood on it. The rule still holds.
- **Signs and villagers** speak while you stand beside them.

**Real keys.** You stand on the key you last played, and a move is the interval from it: north is up the keyboard, south is down. Until the Meadow teaches the 3rd, a step may be played in any octave (the hand follows it); after that every move goes the way the map goes (east and north up, west and south down), and the right note in the wrong octave says which way to go instead. Out of keys? Play the note you stand on in another octave: that moves your hand, not you. Until a first note is played, any octave will do. On the computer's `A` row, `z` and `x` move it an octave down or up (its keys are marked under the piano). In the village the row's letters cannot say which octave, so the row follows: a row note that is the right note an octave off moves the row there and is played as meant, and the row moves when every way on is in the next octave.

**Moves are learned.** A new game has steps only. The Meadow above C teaches the 3rd, and the villager on C's jetty teaches the leap; until then a stone that far is not a way out.

**The Meadow** is where a new game starts: a lane walked east by steps, a path down the hill by 3rds, a hillside walked back west, a long stair of 3rds down that runs off a two-octave keyboard (so it needs the octave reset), and two 3rds north to the road into the village.

**Names.** In the Meadow the stones you can step to show their notes. Everywhere after it they do not: each way on is a plain ring, only the note you stand on is named (at your feet, and lit on the piano), and the rest is worked out from it by the rule, or by ear. `r` (Listen) plays the note you stand on. `v` (the Notes button) names the ways on again, or hides them, anywhere; the choice is kept. A level says which it is with its `notes` field.

A wrong note costs nothing: you stay where you are. `Esc` or `l` opens the map; the Village button comes back.

### Editing the world

The village is [`world/stepwise.ldtk`](world/stepwise.ldtk), an [LDtk](https://ldtk.io) project (made for 1.5.3). Open it in LDtk and edit it there: paint tiles on `Ground` and `Props`, and place `Stone`, `Door`, `Gate`, `Exit`, `Sign` and `Villager` on `Entities`. Each entity's fields are described in the editor. In texts, `{1}` to `{7}` become the notes of the key and `{key}` its name. A level's `key` field says which key it is. A key has one village (its level with `area` empty) and may have areas beside it (`area` set, e.g. `Meadow`): an `Exit`'s `to` names a key's village (`C`) or an area (`C:Meadow`). A `Villager` with `teaches` set (`3rd` or `5th`) teaches that move to whoever stands beside them.

Script edits go through `tools/world/ldtk_edit.mjs`, which writes the file in LDtk's own layout (`tools/world/ldtk_json.mjs`), so a later save in the editor changes nothing. `node tools/world/build_meadow.mjs` writes the Meadow and refuses once it has been edited in LDtk.

**Open ground.** Paint cells on the `Field` layer (IntGrid) and every one is a stone, by the same rule, so an area can be roamed rather than walked along a path: a meadow, a pond. `Land` is walked; `Water` is rowed (the player is in a boat there, and it is drawn as water). Open ground has no gaps, so no leaps. Doors, gates and exits still want dead ends and paths, so keep them off it or at its edge.

**Things and spells.** A `Thing` stands on a cell of its own and answers a spell: chords of the key held one after another, any octaves, each within three seconds of the last (I to vi may keep C and E held). Its `spell` is a spell's name from [`js/progression.js`](js/progression.js) (`Sleep`, `Lightning`, `Fog`) or numerals in order (`vii°`, `V I`); `is` may name the tile it stands for there (`sleeper`), and the tests check it answers that tile's spell. Cast it while standing beside it and it is done for good: it goes (`gone`, a cricket caught) or stays changed (`doneTile`, or a mote that glows, a torch lit). It says `text` until then and `doneText` after. Beside one, the notes of its spell build the spell and do not move you, so the tests make sure every stone beside a thing has another way on. Nothing in the world uses these yet; [`tests/spells.test.js`](tests/spells.test.js) plays them on small made-up levels. `node tools/world/add_open_ground.mjs` added the layer and the entity to the world file.

**Tunes.** In the village `c` records what you play and `p` plays it back; the last five are kept. A take keeps where it began (the stone, the hand, the gates, the moves known), so played back in the same place a ghost of the player walks it again (`retrace` in `js/tune.js`, on a copy of the world). From a MIDI keyboard ([`js/midi.js`](js/midi.js) `MidiControls`): transport buttons (MIDI Start/Stop, MMC, or a Mackie port's PLAY/STOP/REC), the first three pads of a bank (record, play, metronome: notes 36–38 on channel 10, or 111–113 on the stock SMK-37's channel 2), or the mod wheel pushed up to start or stop recording. `m` starts a metronome on the audio clock (`[` `]` set the tempo). A recording made to it starts on the next bar and is also written out as a *song*: degrees of the scale with lengths in beats, so it plays in any key, such as `1 1 5' 5 6 6 5:2 4 4 3 3 2 2 1:2` (`:2` two beats, `:1/2` half a beat, `r` a rest, each note the nearest of its degree to the one before, `'` and `,` an octave up or down). The lengths belong to the song, not to the stones, since a tune can stand on one stone twice for different times. [`js/tune.js`](js/tune.js) also says whether a song can be walked from a stone with the moves learned so far (a 4th, say, is not a move yet), which is what learning a song on the map will build on. Nothing in the world holds a song yet.

Water is painted on the `Water` layer (IntGrid). It is only for looks: any two stones two apart north–south with no stone between are a leap, water or not, so leave a stone in the middle where no leap is wanted.

Then run `npm test`. The tests read the saved file and say, in words, if a door is not at a dead end, a stone cannot be reached (counting leaps), a gate can be leapt to, a gate could trap someone holding its chord, or a game is missing.

`node tools/world/build_world.mjs` wrote the first draft of that file. It refuses to overwrite the file once it has been edited (`--force` overrides).

The tiles are Kenney's Tiny Town and Tiny Dungeon (CC0, [kenney.nl](https://kenney.nl)), in [`assets/world/`](assets/world/).

## The map and its games

Each of the twelve major keys has the same five games, built from the key alone:

| Game | What you do |
| --- | --- |
| Find the Note | A note of the key is named. Play it, in any octave. |
| Scale Run | Play the scale up an octave and back down. Nothing is named. |
| Three Chords | Hold the I, IV and V chords, all three notes together. |
| Play It Back | Hear the keynote, then another note of the key. Play the second. |
| The Stair in the Mist | Climb the key's spire: only the notes of the key are stone. |

Three ways to play notes, all the same to the game:

- **A MIDI keyboard** (the MIDI button, in Chrome or Edge; it reconnects by itself after the first time). It walks the village, and it also drives the map and the cards: play the note shown beside a choice, or any note to press a card's main button. Browsers will not start sound from a MIDI note, so click or press a key on the page once first.
- **The piano on screen**, two octaves from C3. In the chord game a tap latches a key, since one pointer cannot hold three.
- **The `A` row of the computer keyboard**: `A S D F G H J K` are the white keys from middle C, `W E T Y U` the black.

Everything sits between C3 and C5, so a 25-key controller reaches all of it. `r` hears a clue again, `Esc` opens the map.

## How the spires play

| Key | What it does |
| --- | --- |
| `2` `3` `6` `7` | major 2nd, 3rd, 6th, 7th |
| `m` then a number | the minor version, one semitone smaller |
| `4` `5` `8` | perfect 4th, perfect 5th, octave |
| `Shift` + number, or `-` first | go down |
| `r` | hear the clue again |
| arrows, or drag | look around |
| `Backspace` | restart the spire |
| `l` | open the map |

The spire is a helix with twelve stones to a turn, so a note always stands directly above itself an octave lower. Things in the way:

- **Gaps.** Land on an empty slot and you fall. Count semitones.
- **Mist.** Every slot shimmers and only some are stone. The level tells you the scale; you have to know its pattern.
- **Chord gates.** Shut until you land on the chord's notes in order: root, 3rd, 5th (and 7th).
- **Echo stones.** They sing an interval. A hidden stone waits at each possible answer and only the sung one is real. Re-rolled every attempt, so it can't be memorised.

After level 2-4 the **Echo Well** opens in the level menu: endless ear practice, three fresh echo stones a round, getting harder as your streak grows.

A MIDI keyboard works too (the MIDI button, in Chrome or Edge): play a note and you leap to it.

## The spires

| | Teaches |
| --- | --- |
| 1 Steps | whole and half steps, the major scale, natural minor |
| 2 Thirds | major and minor 3rds, triads, hearing 2nds and 3rds |
| 3 Perfect Leaps | 4ths, 5ths, octaves, the circle of fifths, seventh chords, ii–V–I |
| 4 Keys | 6ths and 7ths, I–IV–V by number, a finale in A minor |

## Code map

| File | Job |
| --- | --- |
| `js/theory.js` | Notes, intervals, scales, chords. Pure. |
| `js/game.js` | The rules: a `Game` takes keys and returns events. Pure. Also a breadth-first solver. |
| `js/levels.js` | The 18 levels as data, with their words, and the Echo Well generator. |
| `js/drills.js` | Rules for the keyboard games: notes in, events out. Pure. |
| `js/regions.js` | The twelve keys of the map and each one's five games, generated from the key. |
| `js/piano.js` | The piano on screen. |
| `js/ldtk.js` | Reads the LDtk project into tiles and entities. Pure. |
| `js/world.js` | Rules for the village: stones, gates, doors, fog, and the checks a map must pass. Pure. |
| `js/progression.js` | The game as data: moves, spells, the tiles that answer them, and every challenge with what it needs and grants, out to all twelve keys. The chain was agreed on #14; anything proposed later is marked `proposed`. Pure. |
| `js/spells.js` | Chords of the key held one after another, heard as spells. Pure. |
| `js/tune.js` | Takes recorded as played, songs as degrees and beats, the metronome's beats, and whether a song can be walked. Pure. |
| `js/overworld.js` | The 2D canvas view of the village. Animates events; decides nothing. |
| `js/village.js` | Loads the world and turns notes into steps. |
| `js/scene.js` | The Three.js view. Draws the game and animates events; decides nothing. |
| `js/audio.js` | Web Audio synth: stones, echoes, chords, drone. |
| `js/main.js` | Keys, notes, HUD, cards, the map, progress, MIDI. |
| `tools/blender/` | Scripts that build the `.glb` props in `assets/` with Blender, headless. The game falls back to plain shapes if a prop is missing. |

## Tests

```sh
npm test
```

Every level's intended route is played to a win at par, and the solver checks that each level is winnable and that par is the best possible for every roll of the echo stones. The keyboard games are played to a win in all twelve keys, and each key's spire is proved winnable by note and by interval. The village file is checked as saved, in all twelve keys, and walked end to end by note.

The progression model (`js/progression.js`) is checked too:
- the challenges can be beaten in the order listed, with no cycles;
- every key is a starting key or granted once, and every key is needed;
- the frontier, the first challenge with no place in the world file, has nothing built after it;
- each challenge in the C village can be reached with exactly the keys it lists, and not without any one of them;
- every move can be played up and down between C3 and C5 with at most one octave reset.

To build the next part of the world, place the frontier challenge in LDtk with an `at` in the model, and run `npm test`.

`window.__stepwise` in the browser console exposes the game, the view and the synth's note log. `__stepwise.press('3 m3 -2')` plays moves, `__stepwise.play('G:run')` starts a game, `__stepwise.world('C')` opens a village (`__stepwise.state().world` says where you stand and which notes lead on), and `__stepwise.onMidi({ data: [0x90, 60, 100] })` is a MIDI note-on without a controller.

## Adding a level

Add a spec to `SPECS` in `js/levels.js`. Index `n` is `n` semitones above `base`. Give it a `solution` and run `npm test`: the test will tell you if it can't be won, or if there is a shorter way than you meant.
