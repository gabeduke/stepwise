# Stepwise

A music theory adventure. You climb spiral spires where every stone is one semitone, and the only way to move is by interval: `2` is a major 2nd, `m` `3` a minor 3rd, `5` a perfect 5th, `8` an octave. The keys you learn are the theory.

**Play it: https://gabeduke.github.io/stepwise/** (GitHub Pages, served from `main`.)

Static site, no build step. Three.js is vendored in [`vendor/three/`](vendor/three/).

## Running it

```sh
npm run serve
```

Then open http://localhost:8137. It has to be served over HTTP, not opened as a file, because it uses ES modules.

Add `?all` (or `#all`) to the address to unlock every spire, or `?level=2-3` to start on one.

`index.web.html` is the same page for hosts that take only the game's own files and will not serve `.glb`: Three.js comes from a CDN instead of `vendor/`, and the props load from `assets/*.gltf.json` (made by `node tools/glb_to_json.mjs`).

## How it plays

| Key | What it does |
| --- | --- |
| `2` `3` `6` `7` | major 2nd, 3rd, 6th, 7th |
| `m` then a number | the minor version, one semitone smaller |
| `4` `5` `8` | perfect 4th, perfect 5th, octave |
| `Shift` + number, or `-` first | go down |
| `r` | hear the clue again |
| arrows, or drag | look around |
| `Backspace` | restart the spire |
| `l` | choose a spire |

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
| `js/scene.js` | The Three.js view. Draws the game and animates events; decides nothing. |
| `js/audio.js` | Web Audio synth: stones, echoes, chords, drone. |
| `js/main.js` | Keys, HUD, cards, progress, MIDI. |
| `tools/blender/` | Scripts that build the `.glb` props in `assets/` with Blender, headless. The game falls back to plain shapes if a prop is missing. |

## Tests

```sh
npm test
```

Every level's intended route is played to a win at par, and the solver checks that each level is winnable and that par is the best possible for every roll of the echo stones.

`window.__stepwise` in the browser console exposes the game, the view and the synth's note log, and `__stepwise.press('3 m3 -2')` plays moves.

## Adding a level

Add a spec to `SPECS` in `js/levels.js`. Index `n` is `n` semitones above `base`. Give it a `solution` and run `npm test`: the test will tell you if it can't be won, or if there is a shorter way than you meant.
