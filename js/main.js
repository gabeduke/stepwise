// Glue: keys in, events out to the view, the synth and the HUD.

import { Game, tokenSemis } from './game.js';
import { LEVELS, WORLDS, makeWell } from './levels.js';
import { INTERVALS, isNatural, mod12, noteName, pcName, scaleOffsets } from './theory.js';
import { View } from './scene.js';
import { Synth } from './audio.js';
import { Drill } from './drills.js';
import { Piano, noteLabels } from './piano.js';
import { REGIONS, activityById, isCleared, isOpen, regionById, regionByPc } from './regions.js';
import { Village } from './village.js';
import { keyOfPlace } from './ldtk.js';
import { SPELLS } from './progression.js';
import { MidiControls, MidiNotes, listensTo } from './midi.js';
import { Metronome, Recorder, guessBpm, songOf, songText, takeLength } from './tune.js';
import { Pond } from './pond.js';
import { EXERCISES, MODES, Practice, exerciseById, isOpenEx, totalPoints } from './practice.js';
import { installButton, keepSaves, registerServiceWorker } from './pwa.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
// ?all, or #all where a host drops query strings, unlocks every spire.
const ALL = params.has('all') || location.hash === '#all';
// Find the Note is played across a 2D pond (issue #8: the mini-games go 2D).
// ?scene=spire brings back the 3D spire behind it.
const POND = params.get('scene') !== 'spire';
const pond = POND ? new Pond(document.getElementById('pond')) : null;
const inPond = () => !!pond && (mode === 'practice' || (mode === 'drill' && activity?.kind === 'find'));
const STORE = 'stepwise.progress.v1';

const synth = new Synth();
const view = new View($('stage'));
let game = null;
let level = null;
let index = 0;
let playing = false; // false while a card is up
let echoTimer = 0;
let winTimer = 0;
let sayTimer = 0;
let promptTimer = 0;
let gripTimer = 0; // a wrong chord grip, waiting to see if the hand settles on it
let promptPending = false; // the ear game's next question has not sounded yet
let mode = 'spire'; // 'spire', 'drill' for a keyboard mini-game, 'world' for the village, or 'practice'
let practice = null; // the Practice in the practice room
let levelFirst = false; // this spire is met for the first time: its intro and tips show
let drillWordy = false; // this game is met for the first time: its prompts say more
let viaDoor = false; // the game in play was entered through a village door
let drill = null;
let activity = null; // the map activity in play, if any
let region = null; // its key; null in the old spires
let place = null; // where in the world the player walks: a key's village ('C') or an area ('C:Meadow')
let mapRegion = null; // the key whose activities the map is showing
let mapMsg = '';
let revealed = []; // keys the last win lifted the fog from
let cardAt = 0;
const held = new Set(); // notes held down on a controller or the key row
const latched = new Set(); // notes tapped on in a chord game

// The computer keyboard as one octave of piano, from middle C. `z` and `x`
// move it an octave down or up (C3 to C5 and one above), as in most music apps.
const KEY_ROW_BASE = { KeyA: 60, KeyW: 61, KeyS: 62, KeyE: 63, KeyD: 64, KeyF: 65, KeyT: 66, KeyG: 67, KeyY: 68, KeyH: 69, KeyU: 70, KeyJ: 71, KeyK: 72 };
let rowShift = 0;
const KEY_ROW = new Proxy(KEY_ROW_BASE, { get: (t, code) => (t[code] === undefined ? undefined : t[code] + rowShift) });
const markRow = () => piano.markRow(60 + rowShift, 72 + rowShift);
let fromRow = false; // the last note came from the A row
function rowNote(midi) {
  fromRow = true;
  noteOn(midi);
}
// The key an A row note means in the village, when it is the right note an
// octave off and the row can move there; otherwise null.
function rowMeant(midi) {
  const w = village.world;
  if (!w || w.hand == null) return null;
  const o = w.options().find((x) => !x.shut && x.real && mod12(x.node.pc) === mod12(midi) && x.midi !== midi);
  if (!o || Math.abs(o.midi - midi) !== 12) return null;
  const shift = rowShift + o.midi - midi;
  return shift >= -12 && shift <= 12 ? o.midi : null;
}
// In the village, the A row follows the hand: when every way on lies in the
// octave above or below the row, the row moves there. Letters keep their notes.
function followHand(midis) {
  if (!fromRow || !midis.length) return;
  const count = (shift) => midis.filter((m) => m >= 60 + shift && m <= 72 + shift).length;
  let best = rowShift;
  for (const shift of [-12, 0, 12]) if (count(shift) > count(best)) best = shift;
  if (best === rowShift) return;
  for (const m of [...held]) noteOff(m);
  rowShift = best;
  markRow();
  if (labelKind === 'laptop') labelPiano();
}
function shiftRow(by) {
  const next = Math.max(-12, Math.min(12, rowShift + by));
  if (next === rowShift) return;
  for (const m of [...held]) noteOff(m); // let go of anything held under the old octave
  rowShift = next;
  markRow();
  if (labelKind === 'laptop') labelPiano();
  say(once('say:row') ? `The <kbd>A</kbd> row now plays ${['C3 to C4', 'C4 to C5', 'C5 to C6'][rowShift / 12 + 1]}, marked under the piano. <kbd>z</kbd> and <kbd>x</kbd> move it.` : ['C3', 'C4', 'C5'][rowShift / 12 + 1]);
}
const piano = new Piano($('piano'), {
  onDown: tapDown,
  onUp: tapUp,
});

// The piano's keys show the notes' names in the key being played, or which
// laptop key plays each one. `n` or the Labels button swaps them; the choice is kept.
const LABELS = 'stepwise.labels';
const laptopLabels = () => Object.fromEntries(Object.entries(KEY_ROW_BASE).map(([code, midi]) => [midi + rowShift, { lines: [code.slice(3)] }]));
let labelKind = 'notes';
try {
  if (localStorage.getItem(LABELS) === 'laptop') labelKind = 'laptop';
} catch {}

// The keys of the scale you are in are tinted green, and the note you stand
// on in the village is marked, until the player turns it off (`b` or the
// Scale button) once the scale is learned. Kept everywhere after that.
const SCALE = 'stepwise.scale';
let scaleShown = true;
try {
  scaleShown = localStorage.getItem(SCALE) !== 'off';
} catch {}

function markScale() {
  piano.markScale(scaleShown && region ? region.scale.map((n) => n.pc) : []);
  if (!scaleShown || mode !== 'world') piano.markHere();
  $('btn-scale').textContent = scaleShown ? 'Scale: lit' : 'Scale: off';
  $('btn-scale').setAttribute('aria-pressed', String(scaleShown));
}

function toggleScale() {
  scaleShown = !scaleShown;
  try {
    localStorage.setItem(SCALE, scaleShown ? 'on' : 'off');
  } catch {}
  markScale();
  if (mode === 'world') worldMoved();
}

function labelPiano() {
  markScale();
  const laptop = labelKind === 'laptop';
  piano.setLabels(laptop ? laptopLabels() : noteLabels(piano.low, piano.high, region?.scale), labelKind);
  $('btn-labels').textContent = laptop ? 'Labels: A S D' : 'Labels: notes';
}

function toggleLabels() {
  labelKind = labelKind === 'laptop' ? 'notes' : 'laptop';
  try {
    localStorage.setItem(LABELS, labelKind);
  } catch {}
  labelPiano();
}

// In the village the ways on show their notes only where the place says so
// (the Meadow, where walking is taught): elsewhere you stand on a named note
// and work out, or hear, the rest. `v` or the Notes button makes it the
// player's own choice, kept everywhere after that.
const NAMES = 'stepwise.names';
let namesChoice = null; // true, false, or null to leave it to the place
try {
  const v = localStorage.getItem(NAMES);
  if (v === 'on' || v === 'off') namesChoice = v === 'on';
} catch {}

function namesButton() {
  const shown = village.namesShown();
  $('btn-names').textContent = shown ? 'Notes: shown' : 'Notes: hidden';
  $('btn-names').setAttribute('aria-pressed', String(shown));
}

// ── tunes: record what you play in the village, hear it back ──
// `c` starts and stops a recording, `p` plays the last one back, `m` turns the
// metronome on or off and `[` `]` set its tempo. With the metronome on, a
// recording waits out one bar first, and its notes are timed to the beat; the
// take is also written as a song (js/tune.js), ready for the world file.
// Everything runs on the audio clock, so the clicks and the notes agree.
const TAKES = 'stepwise.takes';
const BPM = 'stepwise.bpm';
const TAKES_KEPT = 5;
let takes = [];
let bpm = 90;
try {
  takes = JSON.parse(localStorage.getItem(TAKES)) || [];
  bpm = Number(localStorage.getItem(BPM)) || 90;
} catch {}
let rec = null; // the Recorder while recording, and what it was started with
let recInfo = null;
let metro = null; // the Metronome while it ticks
let metroTimer = 0;
let replay = null; // { timer, notes, i, t0, lit } while a take plays back
const clock = () => synth.now() * 1000;

function tuneButtons() {
  $('btn-rec').textContent = rec ? 'Stop ■' : 'Record ●';
  $('btn-rec').classList.toggle('on', !!rec);
  $('btn-replay').textContent = replay ? 'Stop ■' : 'Replay';
  $('btn-replay').disabled = !takes.length && !replay;
  $('btn-beat').textContent = metro ? `Beat: ${bpm}` : 'Beat: off';
  $('btn-beat').setAttribute('aria-pressed', String(!!metro));
}

function metroTick() {
  if (!metro) return;
  for (const b of metro.due(synth.now() + 0.15)) synth.click(b.at, b.accent);
}

function toggleBeat(on = !metro) {
  clearInterval(metroTimer);
  metro = null;
  if (on) {
    synth.unlock();
    metro = new Metronome({ bpm });
    metro.start(synth.now() + 0.1);
    metroTimer = setInterval(metroTick, 40);
    metroTick();
  }
  tuneButtons();
}

function setBpm(to) {
  bpm = Math.max(40, Math.min(200, to));
  try {
    localStorage.setItem(BPM, String(bpm));
  } catch {}
  if (metro) toggleBeat(true);
  else tuneButtons();
}

function toggleRecord() {
  if (rec) return stopRecording();
  stopReplay();
  synth.unlock();
  rec = new Recorder();
  recInfo = { ...village.recordFrom(), bpm: metro ? bpm : null, beat0: null };
  if (metro) {
    // Start on the next bar after this one, so there is a bar to count in.
    const t = metro.nextBar(synth.now() + 60 / bpm);
    rec.start(t * 1000);
    recInfo.beat0 = 0;
    say(`Recording at ${bpm} beats a minute. Start on the high click. <kbd>c</kbd> stops.`);
  } else say('Recording. Walk, play, wander: <kbd>c</kbd> stops.');
  tuneButtons();
}

function stopRecording() {
  if (!rec) return;
  const take = { ...rec.stop(clock()), ...recInfo, made: Date.now() };
  rec = null;
  tuneButtons();
  if (!take.notes.length) return say('Nothing was played, so nothing was kept.');
  const home = regionById(take.key);
  const song = home ? songOf(take, home.scale, { bpm: take.bpm ?? guessBpm(take), beat0: take.beat0 }) : [];
  take.song = song.length ? songText(song) : null;
  takes = [take, ...takes].slice(0, TAKES_KEPT);
  try {
    localStorage.setItem(TAKES, JSON.stringify(takes));
  } catch {}
  tuneButtons();
  worldTips();
  say(`Kept: ${take.notes.length} notes, ${(takeLength(take) / 1000).toFixed(1)} seconds. <kbd>p</kbd> plays it back.`, 'good');
}

function toggleReplay() {
  if (replay) return stopReplay();
  const take = takes[0];
  if (!take) return;
  if (rec) stopRecording();
  synth.unlock();
  const notes = take.notes.filter((n) => n.at >= 0).sort((a, b) => a.at - b.at);
  replay = { notes, i: 0, t0: clock() + 150, lit: new Set(), timers: [] };
  replayTick();
  replay.timer = setInterval(replayTick, 100);
  tuneButtons();
  // The ghost of you walks it, if it was played here.
  const walks = village.ghost(take, performance.now() + 150);
  say(walks ? 'Playing back your last tune: your ghost walks it.' : `Playing back your last tune, played in ${placeTitle(take.place ?? take.key)}.`);
}

// Schedule the notes due in the next half second: a long take never asks the
// synth for more voices than it keeps.
function replayTick() {
  const r = replay;
  if (!r) return;
  const now = clock();
  while (r.i < r.notes.length && r.t0 + r.notes[r.i].at < now + 500) {
    const n = r.notes[r.i++];
    const delay = Math.max(0, r.t0 + n.at - now);
    const dur = Math.max(0.15, n.dur / 1000);
    synth.note(n.midi, { delay: delay / 1000, dur: dur + 0.4 });
    r.timers.push(setTimeout(() => (r.lit.add(n.midi), piano.setDown(n.midi, true)), delay));
    r.timers.push(setTimeout(() => (r.lit.delete(n.midi), piano.setDown(n.midi, held.has(n.midi))), delay + dur * 1000));
  }
  const last = r.notes[r.notes.length - 1];
  if (r.i >= r.notes.length && now > r.t0 + last.at + last.dur + 300) stopReplay();
}

function stopReplay() {
  if (!replay) return;
  clearInterval(replay.timer);
  replay.timers.forEach(clearTimeout);
  for (const m of replay.lit) piano.setDown(m, held.has(m));
  village.stopGhost();
  replay = null;
  tuneButtons();
}

// Leaving the village stops all three.
function stopTunes() {
  if (rec) stopRecording();
  stopReplay();
  if (metro) toggleBeat(false);
}

function toggleNames() {
  namesChoice = !village.namesShown();
  try {
    localStorage.setItem(NAMES, namesChoice ? 'on' : 'off');
  } catch {}
  village.refreshNames();
  worldMoved();
  say(namesChoice ? 'The stones you can step to show their notes.' : 'Only the note you stand on is named. Work out the rest from it, or press <kbd>r</kbd> to hear it.');
}

// ── progress ──
// A new game knows steps alone. A save without `moves` is from before moves
// were locked (see the village's moves hook).
const fresh = () => ({ stars: {}, moves: ['step'] });
function loadProgress() {
  try {
    return JSON.parse(localStorage.getItem(STORE)) || fresh();
  } catch {
    return fresh();
  }
}
const progress = loadProgress();
// Help is said once, and after that lives only behind `?`. once(id) is true
// the first time ever. firstTime(id) is for the Remember panel: true the
// first time, and for the rest of that visit, so the panel does not empty
// itself while it is being read.
//
// A save from before this (stars or a world, no `seen`) has read the intros,
// signs and long messages already; only tips new since then are shown to it.
const NEW_TIPS = new Set(['tip:walk', 'tip:practice', 'say:leap']);
if (!progress.seen && (Object.keys(progress.stars).length || progress.world)) progress.seen = { veteran: 1 };
const shownNow = new Set();
function seenBefore(id) {
  if (progress.seen?.[id]) return true;
  if (!progress.seen?.veteran || NEW_TIPS.has(id)) return false;
  // A game's intro was read if the game has been won; a spire's id is its level's.
  if (id.startsWith('intro:')) return progress.stars[id.slice(6)] > 0;
  return /^(talk|say|tip):/.test(id);
}
function once(id) {
  if (seenBefore(id)) return false;
  (progress.seen ??= {})[id] = 1;
  saveProgress();
  return true;
}
function firstTime(id) {
  if (shownNow.has(id)) return true;
  if (!once(id)) return false;
  shownNow.add(id);
  return true;
}
const freshList = (items) => items.filter(([id]) => firstTime(id)).map(([, text]) => text);
// Where the player is, so a reload picks up there: the village of a key, a
// mini-game (with its rounds so far), a spire, or the map after a win.
function saveWhere(where) {
  progress.where = where;
  saveProgress();
}
const afterWin = () => (viaDoor ? { mode: 'world', key: place ?? region.id } : { mode: 'map', key: region?.id ?? null });

function saveProgress() {
  try {
    localStorage.setItem(STORE, JSON.stringify(progress));
    keepSaves();
  } catch {
    /* private mode: progress lasts for this visit only */
  }
}
const winsIn = (r) => r.activities.filter((a) => progress.stars[a.id] > 0).length;
// Save an activity's stars. Returns the keys this lifted the fog from.
function award(id, stars) {
  const before = REGIONS.filter((r) => isOpen(r, progress.stars, ALL));
  progress.stars[id] = Math.max(progress.stars[id] || 0, stars);
  saveProgress();
  return REGIONS.filter((r) => isOpen(r, progress.stars, ALL) && !before.includes(r));
}
const unlocked = (i) => ALL || i === 0 || progress.stars[LEVELS[i - 1].id] > 0;
const firstOpen = () => {
  const i = LEVELS.findIndex((l) => !progress.stars[l.id]);
  return i < 0 ? 0 : i;
};

// ── words ──
const kbd = (keys) => keys.map((k) => `<kbd>${k}</kbd>`).join('');
const semisText = (n) => `${n} semitone${n === 1 ? '' : 's'}`;
const nameAt = (i) => level.names?.[mod12(level.base + i)] ?? pcName(level.base + i, level.flats);
const isWell = () => level.id === 'well';
const tag = () => (region ? region.name : isWell() ? 'Ear practice' : `${WORLDS.find((w) => w.id === level.world).name} · ${level.id}`);
const regionAccent = (r) => `hsl(${(42 + r.slot * 30) % 360} 88% 74%)`;
// Where a key's keynote is played from: the octave around middle C.
const homeNote = (pc) => (pc >= 7 ? 48 : 60) + pc;
const wellOpen = () => ALL || progress.stars['2-4'] > 0;

function say(html, tone = '') {
  const el = $('say');
  el.innerHTML = html;
  el.className = tone;
  clearTimeout(sayTimer);
  if (html) sayTimer = setTimeout(() => (el.innerHTML = ''), 6000);
}

// ── HUD ──
function buildHud() {
  const world = WORLDS.find((w) => w.id === level.world);
  document.documentElement.style.setProperty('--accent', region ? regionAccent(region) : world.accent);
  $('lvl-id').textContent = tag();
  $('lvl-title').textContent = level.title;
  $('lvl-concept').textContent = level.concept;
  $('par').textContent = ` / par ${level.par}`;
  $('tips').innerHTML = levelFirst ? level.tips.map((t) => `<li>${t}</li>`).join('') : '';

  const verbs = [...level.verbs].sort((a, b) => a - b);
  $('palette').classList.toggle('many', verbs.length > 7);
  $('palette').innerHTML =
    verbs
      .map((s) => {
        const iv = INTERVALS[s];
        const fresh = level.fresh.includes(s) ? ' fresh' : '';
        return `<button class="verb${fresh}" data-semis="${s}" title="${iv.name}: ${semisText(s)}. Click to climb, Shift-click to descend.">
          <span class="keys">${kbd(iv.keys)}</span><span class="nm">${iv.aka || iv.name}</span><span class="st">${semisText(s)}</span></button>`;
      })
      .join('') +
    `<button class="verb dir" id="dir" title="Descend with the next interval (Shift, or -)"><span class="keys"><kbd>Shift</kbd></span><span class="nm">go down</span><span class="st">or tap <kbd>-</kbd> first</span></button>`;

  // The ruler: every slot of the spire laid out flat, lowest on the left.
  const cells = level.tiles.map((t, i) => {
    const gate = level.gates.findIndex((g) => g.before === i);
    const bar = gate >= 0 ? `<i class="gate" data-gate="${gate}" title="${level.gates[gate].label} gate">${level.gates[gate].label}</i>` : '';
    const oct = i % 12 === 0 ? ' oct' : '';
    return `${bar}<span class="slot${oct}" data-i="${i}"><b></b></span>`;
  });
  $('ruler').innerHTML = cells.join('');
  updateHud();
}

function updateHud() {
  $('moves').textContent = game.moves;
  $('falls').textContent = game.falls;
  const p = game.pending;
  $('cmd-pending').innerHTML = (p.down ? '<kbd>-</kbd>' : '') + (p.minor ? '<kbd>m</kbd>' : '') || '';
  $('cmd-pending').classList.toggle('on', p.down || p.minor);
  $('dir').classList.toggle('on', p.down);
  const l = game.last;
  if (l) {
    const iv = INTERVALS[l.semis];
    const inRange = l.to >= 0 && l.to < level.tiles.length;
    $('cmd-last').innerHTML = `<b>${iv.short}</b> ${l.dir > 0 ? '↑' : '↓'} ${iv.name} · ${semisText(l.semis)}${inRange ? ` · ${nameAt(l.from)} → ${nameAt(l.to)}` : ''}`;
  } else {
    $('cmd-last').innerHTML = 'Press an interval key to leap.';
  }
  for (const el of $('ruler').querySelectorAll('.slot')) {
    const i = Number(el.dataset.i);
    const look = game.look(i);
    const t = level.tiles[i];
    const midi = level.base + i;
    el.className = `slot ${look}${look === 'stone' ? (isNatural(midi) ? ' nat' : ' acc') : ''}${i % 12 === 0 ? ' oct' : ''}${i === game.pos ? ' here' : ''}${i === level.goal ? ' goal' : ''}${t.echo ? ' echo' : ''}`;
    el.firstElementChild.textContent = look === 'stone' || (look === 'veiled' && t.labels) ? nameAt(i) : '';
  }
  for (const el of $('ruler').querySelectorAll('.gate')) el.classList.toggle('open', game.open.has(Number(el.dataset.gate)));
  const here = $('ruler').querySelector('.here');
  const wrap = $('ruler-wrap');
  if (here && wrap.scrollWidth > wrap.clientWidth) wrap.scrollLeft = here.offsetLeft - wrap.clientWidth / 2;
}

// ── events ──
function chordMidis(pcs) {
  const out = [48 + pcs[0]];
  for (const pc of pcs.slice(1)) out.push(out[out.length - 1] + (mod12(pc - out[out.length - 1]) || 12));
  return out;
}

function apply(events) {
  if (!events.length) return;
  view.handle(events, game);
  const landed = events.some((e) => e.type === 'move');
  for (const e of events) {
    if (e.type === 'move') {
      synth.interval(e.midiFrom, e.midiTo);
      clearTimeout(echoTimer);
      say('');
    } else if (e.type === 'fall') {
      synth.fall(level.base + e.to);
      const what = `A ${INTERVALS[e.semis].name} ${e.signed > 0 ? 'up' : 'down'} from ${nameAt(e.from)} is ${nameAt(e.to)}`;
      say(level.tiles[e.to].veiled ? `${what}. That stone was only mist.` : `${what}, and there is no stone there.`, 'bad');
    } else if (e.type === 'blocked') {
      synth.bump();
      say(e.text, 'bad');
    } else if (e.type === 'gate') {
      const g = level.gates[e.gate];
      setTimeout(() => synth.chord(chordMidis(g.pcs)), 280);
      say(`The <b>${g.label}</b> gate opens: ${g.spell}.`, 'good');
    } else if (e.type === 'echo') {
      const from = level.base + e.index;
      clearTimeout(echoTimer);
      echoTimer = setTimeout(() => synth.echo(from, from + e.semis), landed ? 700 : 0);
      say(once('say:echo') ? 'The echo stone sings. Leap the interval you hear. <kbd>r</kbd> to hear it again.' : '♪ <kbd>r</kbd>');
    } else if (e.type === 'listen') {
      if (e.notes.length > 1) synth.scale(e.notes);
      else synth.note(e.notes[0]);
    } else if (e.type === 'win') {
      const root = level.dronePc !== null ? 60 + level.dronePc : level.base + level.goal;
      setTimeout(() => synth.win(root, !!level.minor), 380);
      if (isWell()) {
        const w = (progress.well ||= { streak: 0, best: 0 });
        w.streak = e.falls === 0 ? w.streak + 1 : 0;
        w.best = Math.max(w.best, w.streak);
      } else {
        revealed = award(level.id, e.stars);
      }
      progress.where = afterWin();
      saveProgress();
      playing = false;
      winTimer = setTimeout(() => showWin(e), 1500);
    }
  }
  updateHud();
}

// ── cards ──
function showCard(html, onGo) {
  $('card-panel').innerHTML = html;
  $('card').hidden = false;
  cardAt = performance.now();
  const go = $('card-panel').querySelector('[data-go]');
  go.onclick = () => {
    $('card').hidden = true;
    onGo();
  };
  for (const b of $('card-panel').querySelectorAll('[data-do]')) b.onclick = () => actions[b.dataset.do]();
  go.focus();
}

function showTitle() {
  const back = Object.keys(progress.stars).length > 0 || !!progress.where || !!progress.world;
  const welcome = back
    ? `<p>Welcome back. ${whereWords()}</p>`
    : `<p>Every town used to sing in its own key. Then the music went quiet. You are an apprentice tuner from <b>C</b>, the plainest town: every note a white key.</p>
     <p>Walk with the arrow keys. Every stone is a note: play them, and your hands learn the way.</p>`;
  showCard(
    `<p class="eyebrow">A music theory adventure</p>
     <h2 class="logo">Stepwise</h2>
     ${welcome}
     ${back ? '' : '<p class="fine">Best with sound on. Play with a MIDI keyboard, the piano on screen, or the <kbd>A</kbd> row of your keyboard. With a MIDI keyboard, click or press a key here once first: browsers will not start sound from a MIDI note.</p>'}
     <div class="row"><button data-go class="primary">${back ? 'Continue' : 'Begin'} <kbd>Enter</kbd></button>${back ? '<button data-do="startOver">Start over</button>' : ''}</div>`,
    () => {
      synth.unlock();
      const want = params.get('level');
      const a = want && activityById(want);
      if (a) return startActivity(a);
      const i = LEVELS.findIndex((l) => l.id === want);
      if (i >= 0) return start(i);
      resume();
    },
  );
}

// Starting over forgets every star and where you were; the piano's labels stay.
// It asks first, with keeping the game as the main button, so a stray note or
// Enter never wipes it.
function askStartOver() {
  showCard(
    `<h2>Start over?</h2>
     <p>This forgets every star you have won and where you were, and starts you again in the meadow above C. It cannot be undone.</p>
     <div class="row"><button data-go class="primary">Keep my game <kbd>Enter</kbd></button><button data-do="wipe">Start over</button></div>`,
    showTitle,
  );
}
function startOver() {
  try {
    localStorage.removeItem(STORE);
  } catch {}
  // Reload without ?level, so the new game opens at the title.
  location.replace(location.pathname + (ALL ? (params.has('all') ? '?all' : '#all') : ''));
}

// Back to where the last visit left off.
function resume() {
  const w = progress.where;
  if (w?.mode === 'drill') {
    const a = activityById(w.id);
    if (a && a.drill) {
      viaDoor = !!w.door;
      return beginDrill(a, true, w.drill);
    }
  }
  if (w?.mode === 'spire') {
    const L = activityById(w.id)?.level ?? LEVELS.find((l) => l.id === w.id);
    if (L) return begin(L);
  }
  if (w?.mode === 'map') return showMap(w.key ? regionById(w.key) : null);
  if (w?.mode === 'practice' && exerciseById(w.id)) return beginPractice(exerciseById(w.id), w.from);
  village.ready.then(() => showWorld(w?.mode === 'world' ? w.key : undefined));
}

// Where the last visit left off, in words, for the title card.
function whereWords() {
  const w = progress.where;
  const a = w?.id && activityById(w.id);
  if (w?.mode === 'drill' && a) {
    const done = w.drill?.index ?? 0;
    return `You were playing <b>${a.title}</b> in ${regionById(w.id.split(':')[0]).name}${done ? `, ${done} done` : ''}.`;
  }
  if (w?.mode === 'spire') return `You were climbing <b>${a?.title ?? LEVELS.find((l) => l.id === w.id)?.title ?? 'a spire'}</b>. It starts again from the bottom.`;
  const at = w?.mode === 'world' ? w.key : progress.village;
  if (!at) return '';
  const r = regionById(keyOfPlace(at));
  return at.includes(':') ? `You were in <b>${placeTitle(at)}</b>, outside ${r.name}.` : `You were in the village of <b>${r.name}</b>.`;
}

function showIntro() {
  const fresh = level.fresh.length
    ? `<div class="fresh-keys">${level.fresh.map((s) => `<span>${kbd(INTERVALS[s].keys)} ${INTERVALS[s].name}</span>`).join('')}</div>`
    : '';
  showCard(
    `<p class="eyebrow">${tag()}</p>
     <h2>${level.title}</h2>
     ${level.intro.map((p) => `<p>${p}</p>`).join('')}
     ${fresh}
     <div class="row"><button data-go class="primary">Climb <kbd>Enter</kbd></button><button data-do="map">Map</button></div>`,
    () => {
      synth.unlock();
      playing = true;
      synth.drone(level.dronePc, !!level.minor);
      if (level.tiles[game.pos].echo) apply(game.listen());
    },
  );
}

function showWin(e) {
  if (region) return showRegionWin(e);
  if (isWell()) {
    const w = progress.well;
    return showCard(
      `<p class="eyebrow">The Echo Well · round ${level.round}</p>
       <h2>${e.falls ? 'Through, with a slip' : 'Clean'}</h2>
       <p class="tally">${e.falls ? `You fell ${e.falls === 1 ? 'once' : `${e.falls} times`}, so the streak starts again.` : 'Three echoes, three right answers.'}</p>
       <p class="learned">Streak: <b>${w.streak}</b> clean round${w.streak === 1 ? '' : 's'} · best ${w.best}</p>
       <div class="row"><button data-go class="primary">Next round <kbd>Enter</kbd></button><button data-do="levels">Spires</button></div>`,
      () => begin(makeWell(e.falls ? Math.max(1, level.round - 1) : level.round + 1), true),
    );
  }
  const last = index === LEVELS.length - 1;
  const stars = '★'.repeat(e.stars) + '☆'.repeat(3 - e.stars);
  const verdict =
    e.stars === 3 ? 'A clean climb.' : e.falls ? `You fell ${e.falls === 1 ? 'once' : `${e.falls} times`}. Three stars need a clean climb in ${level.par} moves.` : `Three stars need ${level.par} moves or fewer.`;
  showCard(
    `<p class="eyebrow">${level.id} · ${level.title}</p>
     <h2 class="stars" aria-label="${e.stars} of 3 stars">${stars}</h2>
     <p class="tally">${e.moves} moves (par ${level.par}) · ${e.falls} falls. ${verdict}</p>
     <p class="learned">${level.outro}</p>
     ${last ? '<p>Every bell in every spire is ringing. You know your intervals, your scales and your chords, and you can hear them. That is the whole foundation.</p>' : ''}
     <div class="row"><button data-go class="primary">${last ? 'Back to the spires' : 'Next spire'} <kbd>Enter</kbd></button><button data-do="replay">Climb again</button><button data-do="map">Map</button></div>`,
    () => (last ? actions.levels() : start(index + 1)),
  );
}

function showLevels() {
  const html = WORLDS.map((w) => {
    const items = LEVELS.map((l, i) => ({ l, i }))
      .filter(({ l }) => l.world === w.id)
      .map(({ l, i }) => {
        const s = progress.stars[l.id] || 0;
        const open = unlocked(i);
        return `<button class="lvl" data-i="${i}" ${open ? '' : 'disabled'}><span class="id">${l.id}</span><span class="t">${l.title}</span><span class="c">${l.concept}</span><span class="s">${open ? '★'.repeat(s) + '☆'.repeat(3 - s) : 'locked'}</span></button>`;
      })
      .join('');
    return `<section style="--accent:${w.accent}"><h3>${w.name}</h3><p>${w.about}</p><div class="lvls">${items}</div></section>`;
  }).join('');
  const best = progress.well?.best || 0;
  const well = `<section style="--accent:#7ff0d0"><h3>The Echo Well</h3><p>Endless ear practice: fresh echo stones every round. ${wellOpen() ? '' : 'Opens when you finish 2-4, Echo Stones.'}</p>
    <div class="lvls"><button class="lvl" id="well" ${wellOpen() ? '' : 'disabled'}><span class="id">∞</span><span class="t">Enter the Well</span><span class="c">Hear an interval, leap it</span><span class="s">${wellOpen() ? `best streak ${best}` : 'locked'}</span></button></div></section>`;
  $('levels-panel').innerHTML = `<h2>The Spires</h2>${html}${well}<div class="row"><button id="levels-close">Close <kbd>Esc</kbd></button></div>`;
  $('levels').hidden = false;
  $('card').hidden = true;
  $('map').hidden = true;
  for (const b of $('levels-panel').querySelectorAll('.lvl[data-i]')) {
    b.onclick = () => {
      $('levels').hidden = true;
      synth.unlock();
      start(Number(b.dataset.i));
    };
  }
  $('well').onclick = () => {
    $('levels').hidden = true;
    synth.unlock();
    begin(makeWell(1));
  };
  $('levels-close').onclick = closeLevels;
}
function closeLevels() {
  $('levels').hidden = true;
  if (!playing) showMap();
}

function showHelp() {
  $('help-panel').innerHTML = `<h2>How to play</h2>
    <p><b>Practice</b> (<kbd>o</kbd>): runs to repeat until your hands know them. <kbd>1</kbd> Follow lights the next key; <kbd>2</kbd> Loop is from memory, and a slip starts the rep again; <kbd>3</kbd> Echo plays four notes for you to play back; <kbd>4</kbd> In time is one note a beat with the metronome (<kbd>[</kbd> <kbd>]</kbd> its speed). Clean reps earn points, and twenty open the next run. <kbd>r</kbd> hears the run, <kbd>Backspace</kbd> starts the rep again.</p>
    <p><b>In the village</b> the arrow keys walk, and every stone is a note. Play the note of a stone beside you to step onto it: east is a step up the scale, west a step down, north a third up, south a third down. Two stones north or south with water between is a leap: a 5th up or down. Hold a chord to open a chord gate. Doors lead to the games.</p>
    <p>You stand on the key you last played, and every move goes the way the map goes: <b>east and north are up the keyboard, west and south are down</b>. (Before you learn the 3rd, a step may go in any octave.) Out of keys? Play the note you stand on in another octave: your hand moves there and you stay put.</p>
    <p>Past the Meadow the stones you can step to are not named: only the note you stand on is. Work out the next one from it, by the rule above. <kbd>r</kbd> plays the note you stand on, and <kbd>v</kbd> (the Notes button) names the ways on again, or hides them, wherever you are.</p>
    <p><b>In a key's games</b> you play notes: on a MIDI keyboard, on the piano on screen, or on the <kbd>A</kbd> row (<kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> <kbd>F</kbd> <kbd>G</kbd> <kbd>H</kbd> <kbd>J</kbd> <kbd>K</kbd> are the white keys from middle C, <kbd>W</kbd> <kbd>E</kbd> <kbd>T</kbd> <kbd>Y</kbd> <kbd>U</kbd> the black; <kbd>z</kbd> and <kbd>x</kbd> move the row an octave down or up). <kbd>r</kbd> hears the clue again, <kbd>n</kbd> switches the piano's labels between note names and laptop keys, <kbd>Esc</kbd> opens the map.</p>
    <p>A MIDI keyboard also drives the map and the cards: play the note shown beside a choice, or any note to press the main button.</p>
    <p><b>Your own tunes.</b> In the village <kbd>c</kbd> records what you play and <kbd>p</kbd> plays it back, with your ghost walking it. From a MIDI keyboard: its transport buttons (record, play, stop), its first three pads (record, play, metronome), or the mod wheel pushed up to start or stop recording. <kbd>m</kbd> starts a metronome (<kbd>[</kbd> <kbd>]</kbd> slower or faster): a recording made to it starts on the high click, and is written out as a song too, in numbers of the scale.</p>
    <p><b>On a spire</b> each stone is one semitone and you move by interval, named the way musicians name it. Playing a note leaps to it.</p>
    <table>
      <tr><td><kbd>2</kbd> <kbd>3</kbd> <kbd>6</kbd> <kbd>7</kbd></td><td>major 2nd, 3rd, 6th, 7th</td></tr>
      <tr><td><kbd>m</kbd> then a number</td><td>the minor version, one semitone smaller</td></tr>
      <tr><td><kbd>4</kbd> <kbd>5</kbd> <kbd>8</kbd></td><td>perfect 4th, perfect 5th, octave</td></tr>
      <tr><td><kbd>Shift</kbd> + number, or <kbd>-</kbd> first</td><td>go down instead of up</td></tr>
      <tr><td><kbd>r</kbd></td><td>listen to the clue again</td></tr>
      <tr><td><kbd>←</kbd> <kbd>→</kbd> <kbd>↑</kbd> <kbd>↓</kbd></td><td>look around the spire</td></tr>
      <tr><td><kbd>Backspace</kbd></td><td>start the spire again</td></tr>
      <tr><td><kbd>l</kbd></td><td>open the map</td></tr>
    </table>
    <p>Intervals only work once a spire has taught them. The strip at the bottom is the stair laid out flat: one cell per semitone, lowest on the left.</p>
    <h3>Sound check</h3>
    <p>No sound? Press <b>Play a test note</b>. If the status says <i>running</i> but nothing is heard:</p>
    <ul>
      <li>Check the device's media volume.</li>
      <li>On Android with a USB keyboard plugged in, the sound may be going to the keyboard: some keyboards also act as a USB sound card. Choose the tablet's speaker in the media output panel (in quick settings), or turn on <i>Developer options → Disable USB audio routing</i>.</li>
    </ul>
    <pre id="sound-status" class="status"></pre>
    <div class="row"><button id="sound-test">Play a test note</button><button id="help-close" class="primary">Got it <kbd>Esc</kbd></button></div>
    <h3>Saved game</h3>
    <p>Your stars and where you are are kept in this browser. To play from the beginning: <button id="help-start-over">Start over…</button></p>`;
  $('help').hidden = false;
  $('sound-status').textContent = soundReport();
  $('sound-test').onclick = () =>
    synth.unlock().then(() => {
      synth.note(69, { dur: 1.5, vel: 0.9 });
      setTimeout(soundCheck, 300);
    });
  $('help-close').onclick = () => ($('help').hidden = true);
  $('help-start-over').onclick = () => {
    $('help').hidden = true;
    askStartOver();
  };
  $('help-close').focus();
}

// ── flow ──
const start = (i) => begin(LEVELS[i]);

function begin(L, skipIntro = false) {
  index = LEVELS.indexOf(L);
  level = L;
  game = new Game(level);
  mode = 'spire';
  region = L.region ? regionById(L.region) : null;
  activity = region ? activityById(L.id) : null;
  clearTimeout(echoTimer);
  clearTimeout(winTimer);
  clearTimeout(promptTimer);
  promptPending = false;
  playing = false;
  levelFirst = !skipIntro && once(`intro:${L.id}`);
  chrome();
  view.setLevel(level, game);
  buildHud();
  say('');
  synth.drone(null);
  if (index >= 0 || region) saveWhere({ mode: 'spire', id: L.id });
  if (!skipIntro && levelFirst) return showIntro();
  playing = true;
  if (!skipIntro) synth.drone(level.dronePc, !!level.minor);
  if (level.tiles[game.pos].echo) apply(game.listen());
}

function restart() {
  if (mode === 'practice') {
    practice.reset();
    return presentPractice();
  }
  if (!level) return;
  if (mode === 'drill') return restartDrill();
  clearTimeout(echoTimer);
  clearTimeout(winTimer);
  $('card').hidden = true;
  apply(game.reset());
  playing = true;
  say('');
  if (level.tiles[game.pos].echo) apply(game.listen());
  updateHud();
}

const actions = {
  levels: showLevels,
  map: () => showMap(),
  stay: () => ($('card').hidden = true),
  startOver: askStartOver,
  wipe: startOver,
  replay: () => {
    restart();
    if (mode === 'spire') synth.drone(level.dronePc, !!level.minor);
  },
};

// ── the village ──
const village = new Village($('world'), {
  synth,
  scaleOf: (key) => regionById(key).scale,
  doorInfo: (key, game) => {
    const a = activityById(`${key}:${game}`);
    return a ? { title: a.title, won: progress.stars[a.id] > 0 } : null;
  },
  wins: (key) => winsIn(regionById(key)),
  saved: (at) => progress.world?.[at] ?? null,
  // A new game starts with steps alone. A save from before moves were learned
  // walks with steps and 3rds; the village adds the leap if it has been past the jetty.
  moves: () => progress.moves ?? (progress.world || Object.keys(progress.stars).length ? ['step', '3rd'] : ['step']),
  learn: (moves) => {
    progress.moves = moves;
    saveProgress();
  },
  names: () => namesChoice,
  save: (key, snapshot) => {
    (progress.world ??= {})[key] = snapshot; // key: the place
    progress.village = key;
    saveProgress();
  },
  moved: (events) => worldMoved(events),
  enter: (key, game) => {
    startActivity(activityById(`${key}:${game}`));
    viaDoor = true;
  },
  exit: (to) => (village.has(to) ? arrive(to) : showRoad(to)),
});

// What signs and villagers say is said once: on a later visit they show a
// small mark instead.
village.view.isRead = (id) => !shownNow.has(`talk:${id}`) && seenBefore(`talk:${id}`);
village.view.onRead = (id) => firstTime(`talk:${id}`);

// Speech bubbles in the village keep clear of the Remember panel.
village.view.cover = () => {
  const r = $('tutor').getBoundingClientRect();
  return { left: r.width && r.left < 40 && getComputedStyle($('tutor')).display !== 'none' ? r.right : 0 };
};

// A new game starts in the opening area before C, if the world has one.
const FIRST_PLACE = 'C:Meadow';
const homePlace = () => progress.village ?? (village.has(FIRST_PLACE) ? FIRST_PLACE : 'C');
const AREA_TITLES = { Meadow: 'The Meadow' };
const placeTitle = (p) => {
  const area = String(p).split(':')[1];
  return area ? AREA_TITLES[area] ?? area : 'The Village';
};

// Which gates games won elsewhere have opened, and which way they lie.
function gatesOpened(events) {
  const w = village.world;
  const where = (g) => {
    const dx = g.cx - w.here.cx;
    const dy = g.cy - w.here.cy;
    const dir = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'east' : 'west') : dy > 0 ? 'south' : 'north';
    const far = Math.abs(dx) + Math.abs(dy);
    return `the ★ ${g.needs} gate ${far <= 3 ? 'just ' : ''}${dir} of here`;
  };
  const gates = events.map((e) => w.map.nodes.get(e.gate)).filter(Boolean);
  const list = gates.map(where);
  const text = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0];
  return `${text[0].toUpperCase()}${text.slice(1)} ${gates.length > 1 ? 'have' : 'has'} opened.`;
}

// Walking off one place's road into the next.
function arrive(to) {
  const notice = showWorld(to);
  say(`${to.includes(':') ? `${placeTitle(to)}, outside ${region.name}.` : `Down into the village of ${region.name}.`}${notice ? ` ${notice}` : ''}`, 'good');
}

// Walk a place: a key's village or an area beside it. Falls back to the map
// if the world is missing.
function showWorld(to = place ?? homePlace()) {
  if (!village.has(to)) to = 'C';
  if (!village.has(to)) return showMap();
  const key = keyOfPlace(to);
  place = to;
  mode = 'world';
  region = regionById(key);
  activity = null;
  viaDoor = false;
  clearTimeout(echoTimer);
  clearTimeout(winTimer);
  clearTimeout(promptTimer);
  promptPending = false;
  playing = true;
  $('card').hidden = true;
  chrome();
  synth.drone(null);
  say('');
  document.documentElement.style.setProperty('--accent', regionAccent(region));
  $('lvl-id').textContent = region.name;
  $('lvl-title').textContent = placeTitle(to);
  saveWhere({ mode: 'world', key: to });
  const opened = village.open(to);
  tuneButtons();
  worldTips();
  worldMoved();
  if (opened.length) say(gatesOpened(opened), 'good');
  // The first place whose ways on are not named says so, once. Returned too,
  // so a greeting said after this one can carry it.
  else if (!village.namesShown() && !progress.namesSaid && once('say:names')) {
    progress.namesSaid = true;
    saveProgress();
    const text = 'From here on, only the note you stand on is named. Work out the rest from it, or press <kbd>r</kbd> to hear it. <kbd>v</kbd> names them all again.';
    say(text);
    return text;
  }
  return '';
}

// The Remember panel lists only the moves learned so far.
function worldTips() {
  const moves = village.moves;
  const tips = [
    ['tip:walk', 'Walk with the arrow keys, or play a stone\'s note to step onto it. East is a step up the scale, west a step down.'],
    moves.has('3rd') && ['tip:3rd', 'North: a third up the keyboard. South: a third down.'],
    progress.resetSeen && ['tip:reset', 'Out of keys? Play the note you stand on in another octave.'],
    moves.has('5th') && ['tip:5th', 'Two north, over water: a 5th up. A leap is always played.'],
    ['tip:practice', '<kbd>o</kbd> opens the practice room: runs to repeat, for points.'],
    !village.namesShown() && ['tip:names', 'Only the note you stand on is named. <kbd>r</kbd> plays it; <kbd>v</kbd> names the rest.'],
    Object.keys(progress.stars).some((id) => id.endsWith(':chord')) && ['tip:chord', 'Hold a chord to open a chord gate.'],
    ['tip:record', '<kbd>c</kbd> records, <kbd>p</kbd> plays it back, <kbd>m</kbd> is a metronome. More behind <kbd>?</kbd>.'],
  ].filter(Boolean);
  $('tips').innerHTML = freshList(tips).map((t) => `<li>${t}</li>`).join('');
}

// After every note: fresh hints on the piano, where you stand in the corner,
// and a word on anything that needs one.
const DIR_WORD = { n: 'North', s: 'South', e: 'East', w: 'West' };
const MOVE_LEARNED = {
  '3rd': 'You can move by 3rds now: <b>north is a 3rd up</b>, south a 3rd down. From here on every move keeps to the keyboard: east and north go up, west and south go down.',
  '5th': 'You can leap now: <b>two stones north is a 5th up</b>, two south a 5th down, over water or a gap.',
};
const keyName = (midi) => `${nameIn(midi)}${Math.floor(midi / 12) - 1}`;
function worldMoved(events = []) {
  // A step or an opened gate lets go of keys latched on the piano on screen.
  const stepped = events.some((e) => e.type === 'step' || e.type === 'open');
  if (stepped || !events.length) {
    for (const m of latched) piano.setDown(m, held.has(m));
    latched.clear();
  }
  piano.clearHints();
  const h = village.hints();
  // A way on that is off the keys on screen: light the note you stand on, in
  // another octave, to move the hand there.
  followHand(h.midis);
  const off = h.midis.filter((m) => m < piano.low || m > piano.high);
  const otherOctaves = off.length ? [-24, -12, 12, 24].map((o) => h.hand + o) : [];
  if (h.names) piano.hint(off.length ? { midis: [...h.midis, ...otherOctaves] } : h);
  // With the names off, the piano lights only the note you stand on: every
  // octave of it until the hand is known, then the key under the hand (and,
  // when a way on is off the keys, the same note in the other octaves).
  else piano.hint(h.hand == null ? { pcs: [h.here] } : { midis: [h.hand, ...otherOctaves] });
  // The note you stand on, marked on the scale: the key under the hand, or
  // every octave of it until the hand is known.
  piano.markHere(scaleShown ? (h.hand == null ? { pcs: [h.here] } : { midis: [h.hand] }) : {});
  namesButton();
  const s = village.state();
  $('lvl-concept').textContent = `Standing on ${s.at.note}${s.hand != null ? ` (${keyName(s.hand)})` : ''} · ${s.wins} of 5 games won`;
  for (const e of events) {
    if (e.type === 'wrong-way' && !once('say:wrong-way')) {
      if (e.want >= piano.low && e.want <= piano.high) piano.flash(e.want, 'hit');
      say('');
    } else if (e.type === 'wrong-way') {
      const move = { step: 'a step', '3rd': 'a 3rd', '5th': 'a 5th' }[e.move];
      const head = `${DIR_WORD[e.dir]} is ${move} <b>${e.up ? 'up' : 'down'}</b> the keyboard`;
      if (e.want >= piano.low && e.want <= piano.high) {
        say(`${head}: play the ${nameIn(e.want)} ${e.up ? 'above' : 'below'}, <b>${keyName(e.want)}</b>.`, 'bad');
      } else {
        // The key it takes is off the keys: say which key moves the hand first.
        const to = s.hand + (e.want < piano.low ? 12 : -12);
        say(`${head}, and that ${nameIn(e.want)} is off the keys. Move your hand first: play <b>${keyName(to)}</b>, the note you stand on, an octave ${to > s.hand ? 'up' : 'down'}.`, 'bad');
      }
    } else if (e.type === 'reset') {
      say(once('say:reset') ? `Your hand moves to ${keyName(e.midi)}. You stay where you are.` : keyName(e.midi));
      if (!progress.resetSeen) {
        progress.resetSeen = true;
        saveProgress();
        worldTips();
      }
    } else if (e.type === 'play-to-leap') {
      if (e.midi != null) piano.flash(e.midi, 'hit');
      if (!once('say:leap')) say(e.midi != null ? `♪ <b>${keyName(e.midi)}</b>` : '♪');
      else say(`${DIR_WORD[e.dir]} is a leap: play it. ${e.midi != null ? `<b>${keyName(e.midi)}</b>, a 5th ${e.up ? 'up' : 'down'}.` : `Play the stone you stand on, then a 5th ${e.up ? 'up' : 'down'}.`}`);
    } else if (e.type === 'unlearned') {
      say(e.move === '5th' ? 'That stone is a leap away, and you have not learned to leap yet.' : 'You have not learned that move yet.', 'bad');
    } else if (e.type === 'learn') {
      say(MOVE_LEARNED[e.move] ?? 'You learned a new move.', 'good');
      worldTips();
    } else if (e.type === 'step') {
      say('');
    } else if (e.type === 'cast') {
      // What the thing says now is in its bubble; here, the spell that did it.
      const spell = SPELLS.find((x) => x.id === e.spell);
      say(`${spell ? `<b>${spell.name}</b>: ` : ''}${e.chords.join(' → ')}.`, 'good');
    } else if (e.type === 'open' && e.by === 'chord') {
      const g = village.world.map.nodes.get(e.gate);
      say(`The <b>${g.numeral}</b> gate opens: ${g.chordNames.join(', ')}.`, 'good');
    }
  }
}

// The end of a road out of the village.
function showRoad(to) {
  const r = regionById(to);
  showCard(
    `<p class="eyebrow">The road out of ${region.name}</p>
     <h2>${r.name}</h2>
     <p>${r.about}. ${r.names.join(' ')}</p>
     ${r.names.some((n) => !region.names.includes(n)) ? `<p>The town has gone quiet: it has lost its <b>${r.names.find((n) => !region.names.includes(n))}</b>, the one note it has that ${region.id} does not.</p>` : ''}
     <p>Its village is still being built. Its five games are ready on the map.</p>
     <div class="row"><button data-go class="primary">Open the map at ${r.name} <kbd>Enter</kbd></button><button data-do="stay">Stay in the village</button></div>`,
    () => showMap(r),
  );
}

// ── mini-games ──
// Show the parts of the screen this kind of play uses.
function chrome() {
  $('map').hidden = true;
  $('levels').hidden = true;
  document.body.classList.toggle('world-on', mode === 'world');
  document.body.classList.toggle('pond-on', inPond());
  view.paused = mode === 'world' || inPond();
  if (pond && !inPond()) pond.stop();
  if (mode !== 'world') {
    village.close();
    stopTunes();
  }
  document.body.classList.toggle('keys-on', !!region);
  document.body.classList.toggle('drill-on', mode === 'drill' || mode === 'practice');
  document.body.classList.toggle('practice-on', mode === 'practice');
  $('piano').hidden = !region;
  if (region) labelPiano();
  $('prompt').hidden = mode !== 'drill' && mode !== 'practice';
  $('lbl-moves').textContent = mode === 'practice' ? 'clean reps' : mode === 'drill' ? 'done' : 'moves';
  $('lbl-falls').textContent = mode === 'practice' ? 'points' : mode === 'drill' ? 'misses' : 'falls';
  piano.clear();
  held.clear();
  latched.clear();
}

const nameIn = (midi) => region.scale.find((n) => n.pc === mod12(midi))?.name ?? pcName(midi, region.flats);
const allHeld = () => [...new Set([...held, ...latched])];

function startActivity(a, skipIntro = false) {
  $('map').hidden = true;
  viaDoor = false;
  if (a.kind === 'spire') begin(a.level, skipIntro);
  else beginDrill(a, skipIntro);
}

function beginDrill(a, skipIntro = false, snap = null) {
  mode = 'drill';
  activity = a;
  region = regionById(a.id.split(':')[0]);
  drill = new Drill(a.drill);
  if (snap) drill.restore(snap);
  // The key's spire stands behind the game.
  level = region.activities.find((x) => x.kind === 'spire').level;
  game = new Game(level);
  index = -1;
  clearTimeout(echoTimer);
  clearTimeout(winTimer);
  clearTimeout(promptTimer);
  clearTimeout(gripTimer);
  promptPending = false;
  playing = false;
  view.setLevel(level, game);
  chrome();
  document.documentElement.style.setProperty('--accent', regionAccent(region));
  $('lvl-id').textContent = region.name;
  $('lvl-title').textContent = a.title;
  $('lvl-concept').textContent = a.concept;
  $('par').textContent = '';
  const first = snap ? false : once(`intro:${a.id}`);
  drillWordy = first;
  $('tips').innerHTML = first ? a.tips.map((t) => `<li>${t}</li>`).join('') : '';
  $('palette').innerHTML = '';
  $('ruler').innerHTML = '';
  updateDrillHud();
  if (inPond()) {
    pond.setup(drill.total, drill.index);
    pond.start();
  }
  climbDrill();
  say('');
  synth.drone(null);
  if (!skipIntro && first) return showDrillIntro();
  goDrill();
}

const saveDrill = () => saveWhere(drill.won ? afterWin() : { mode: 'drill', id: activity.id, door: viaDoor, drill: drill.snapshot() });

function goDrill() {
  playing = true;
  saveDrill();
  // The ear game sounds the keynote itself, so it gets no drone under it.
  synth.drone(drill.spec.kind === 'ear' ? null : region.tonic, false);
  present(drill.promptEvent());
}

function restartDrill() {
  clearTimeout(winTimer);
  clearTimeout(promptTimer);
  clearTimeout(gripTimer);
  promptPending = false;
  $('card').hidden = true;
  drill.reset();
  view.handle(game.reset(), game);
  if (inPond()) pond.setup(drill.total);
  climbDrill();
  piano.clear();
  latched.clear();
  say('');
  goDrill();
}

function updateDrillHud() {
  $('moves').textContent = `${drill.index}/${drill.total}`;
  $('falls').textContent = drill.misses;
  $('pips').innerHTML = Array.from({ length: drill.total }, (_, i) => `<i class="${i < drill.index ? 'on' : i === drill.index ? 'now' : ''}"></i>`).join('');
}

// Put the current step on screen (or, for the ear game, in the air).
function present(p) {
  promptPending = false;
  const big = $('prompt-big');
  const sub = $('prompt-sub');
  piano.clearHints();
  // The words under the prompt are for the visit the game is met; after that, the prompt alone.
  const wordy = drillWordy;
  if (p.kind === 'find') {
    big.textContent = p.name;
    sub.textContent = wordy ? 'Play this note, in any octave' : '';
  } else if (p.kind === 'run') {
    big.textContent = p.down ? '↓' : '↑';
    sub.textContent = p.index === 0 ? `Start on ${region.id}` : wordy ? `Note ${p.degree} of the scale, going ${p.down ? 'down' : 'up'}` : `${p.degree}`;
  } else if (p.kind === 'chord') {
    big.textContent = p.label;
    sub.textContent = wordy ? `The ${p.numeral} chord: hold its three notes together` : p.numeral;
  } else {
    big.textContent = '♪';
    sub.innerHTML = wordy ? `${region.id}, then another note. Play the second one. <kbd>r</kbd> hears it again.` : '<kbd>r</kbd>';
    const root = homeNote(p.tonic);
    synth.note(root, { dur: 1.0, vel: 0.7 });
    synth.note(root + mod12(p.pc - p.tonic), { delay: 0.75, dur: 1.4, vel: 0.8 });
  }
  updateDrillHud();
}

function applyDrill(events) {
  for (const e of events) {
    const notes = e.midis ?? (e.midi !== undefined ? [e.midi] : []);
    if (e.type === 'hit') {
      for (const m of notes) piano.flash(m, 'hit');
      // Right note, another octave: it counts, and the next key along is named.
      if (e.jump != null) piano.flash(e.jump, 'hit');
      say(e.jump != null && once('say:run-jump') ? `Right note, but the scale goes along the keyboard: <b>${keyName(e.jump)}</b> was the next key ${e.index <= 7 ? 'up' : 'down'}.` : '');
      for (const m of latched) piano.setDown(m, held.has(m));
      latched.clear();
    } else if (e.type === 'miss') {
      for (const m of notes) piano.flash(m, 'miss');
      synth.bump();
      const kind = drill.spec.kind;
      const tell =
        kind === 'find' ? `That was ${nameIn(e.midi)}.`
        : kind === 'run' ? (e.index === 0 ? `The scale starts on ${region.id}.` : `${nameIn(e.midi)} is not the next note.`)
        : kind === 'chord' ? `Those notes are not ${drill.targets[e.index].label}.`
        : 'Not that one. <kbd>r</kbd> hears it again.';
      const hint = e.tries >= (kind === 'ear' ? 3 : 2);
      const back = events.some((x) => x.type === 'back') ? ' Down a step.' : '';
      say(`${tell}${back}`, 'bad');
      if (hint) piano.hint(drill.answer());
    } else if (e.type === 'prompt') {
      clearTimeout(promptTimer);
      if (e.kind === 'ear') {
        // Let the right answer ring before the next question sounds.
        $('prompt-big').textContent = '✓';
        $('prompt-sub').textContent = 'Right. Listen for the next one…';
        promptPending = true;
        promptTimer = setTimeout(() => playing && present(e), 900);
      } else present(e);
    } else if (e.type === 'win') {
      revealed = award(activity.id, e.stars);
      playing = false;
      // The last question is answered: nothing is asked behind the results.
      $('prompt-big').textContent = '✓';
      $('prompt-sub').textContent = `${drill.total} of ${drill.total}.`;
      if (drill.tune) {
        // The notes found were a tune: it plays back, then the win.
        const home = homeNote(region.tonic);
        const tune = drill.tune.map((d) => home + STAIR[d % 7] + 12 * Math.floor(d / 7));
        setTimeout(() => synth.scale(tune, { gap: 0.32 }), 450);
        winTimer = setTimeout(() => showRegionWin(e), 450 + tune.length * 320 + 700);
      } else {
        setTimeout(() => synth.win(homeNote(region.tonic)), 380);
        winTimer = setTimeout(() => showRegionWin(e), 1300);
      }
    }
  }
  climbDrill(events.some((e) => e.type === 'win'), events.some((e) => e.type === 'miss'));
  updateDrillHud();
  if (events.length) saveDrill();
}

// In a mini-game the figure climbs the key's stair as rounds are won, and
// slips back down when one is lost: a stone of the scale for each share of
// the game, from the keynote at the bottom to the keynote at the top. In the
// scale run it stands on the note just played, up the stair and back down.
const STAIR = scaleOffsets('major');
function climbDrill(won = false, missed = false) {
  if (inPond()) {
    pond.ask(drill.won ? '' : drill.targets[drill.index]?.name);
    return pond.go(drill.index, { won, missed });
  }
  const { index, total, targets } = drill;
  const to =
    drill.spec.kind === 'run'
      ? level.start + (index === 0 ? 0 : targets[index - 1])
      : level.start + STAIR[index === 0 ? 0 : Math.max(1, Math.round((index * 7) / total))];
  const from = game.pos;
  const events = [];
  if (to !== from) {
    game.pos = to;
    if (level.tiles[to]?.veiled && !game.revealed.has(to)) {
      game.revealed.set(to, true);
      events.push({ type: 'reveal', index: to, real: true });
    }
    events.push({ type: 'move', from, to, semis: Math.abs(to - from), signed: to - from });
  }
  if (won) events.push({ type: 'win', at: to }); // the scale run wins at the bottom
  if (events.length) view.handle(events, game);
}

function showDrillIntro() {
  showCard(
    `<p class="eyebrow">${region.name}</p>
     <h2>${activity.title}</h2>
     ${activity.intro.map((p) => `<p>${p}</p>`).join('')}
     <div class="row"><button data-go class="primary">Play <kbd>Enter</kbd></button><button data-do="map">Map</button></div>`,
    () => {
      synth.unlock();
      goDrill();
    },
  );
}

// The win card for anything on the map: a mini-game or a key's spire.
function showRegionWin(e) {
  const spire = activity.kind === 'spire';
  const stars = '★'.repeat(e.stars) + '☆'.repeat(3 - e.stars);
  const next = region.activities.find((a) => !progress.stars[a.id]);
  const tally = spire
    ? `${e.moves} moves (par ${level.par}) · ${e.falls} falls.`
    : e.misses ? `${e.misses} miss${e.misses === 1 ? '' : 'es'}. Three stars need a clean run.` : 'Not one wrong note.';
  // The story (#9): a cleared town sings again, and each town a 5th away has
  // lost the one note its key adds.
  const lost = (r) => r.names.find((n) => !region.names.includes(n));
  const news = revealed.length
    ? `<p><b>${region.name} sings again.</b> Every game in its houses is won, and its roads are open. The fog lifts from ${revealed.map((r) => `<b>${r.name}</b>`).join(' and ')}, a 5th away${revealed.length > 1 ? ' on either side' : ''}: ${revealed.map((r) => `${r.id} has lost its ${lost(r)}`).join(', and ')}.</p>`
    : '';
  showCard(
    `<p class="eyebrow">${region.name} · ${activity.title}</p>
     <h2 class="stars" aria-label="${e.stars} of 3 stars">${stars}</h2>
     <p class="tally">${tally}</p>
     <p class="learned">${spire ? level.outro : activity.outro}</p>
     ${news}
     <div class="row"><button data-go class="primary">${viaDoor ? 'Back to the village' : next ? `Next: ${next.title}` : 'Back to the map'} <kbd>Enter</kbd></button><button data-do="replay">Play again</button><button data-do="map">Map</button></div>`,
    () => (viaDoor ? showWorld(place ?? region.id) : next ? startActivity(next) : showMap(null)),
  );
}

// ── the practice room ──
// Runs to repeat until the hands know them (js/practice.js), each in four
// modes: follow the lit keys, loop from memory, echo by ear, in time with
// the beat. Clean reps earn points, and enough of them open the next run.
// Played in C for now, over the pond: a crossing for every rep.
let practiceFrom = null; // where to go back to: { mode: 'world', key } or null for the map
let practiceMisses = 0; // wrong notes on the note asked for now
let listenTimer = 0;
const practiceStats = () => (progress.practice ??= {});
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
// A run starts in Follow until it has been played once through.
const modeFor = (ex) => progress.practiceMode?.[ex.id] ?? (practiceStats()[ex.id]?.followed ? 'loop' : 'follow');

function showPractice() {
  if (mode !== 'practice') practiceFrom = mode === 'world' ? { mode: 'world', key: place } : null;
  const stats = practiceStats();
  const rows = EXERCISES.map((ex) => {
    const st = stats[ex.id] ?? { reps: 0, points: 0, best: null };
    const open = ALL || isOpenEx(ex, stats);
    const tally = open ? `${st.reps} reps · ${st.points} pts${st.best ? ` · best ${secs(st.best)}` : ''}` : `🔒 ${stats[ex.needs.id]?.reps ?? 0}/${ex.needs.reps} reps of ${exerciseById(ex.needs.id).title}`;
    return `<button class="lvl" data-ex="${ex.id}" ${open ? '' : 'disabled'}><span class="t">${ex.title}</span><span class="c">${ex.about}<br><small>${tally}</small></span></button>`;
  }).join('');
  const first = [...EXERCISES].reverse().find((ex) => ALL || isOpenEx(ex, stats));
  showCard(
    `<p class="eyebrow">Practice · ${totalPoints(stats)} points</p>
     <div class="acts">${rows}</div>
     <div class="row"><button data-go class="primary">${first.title} <kbd>Enter</kbd></button><button data-back>Back</button></div>`,
    () => beginPractice(first),
  );
  for (const b of $('card-panel').querySelectorAll('[data-ex]')) {
    b.onclick = () => {
      $('card').hidden = true;
      beginPractice(exerciseById(b.dataset.ex));
    };
  }
  $('card-panel').querySelector('[data-back]').onclick = () => {
    $('card').hidden = true;
    if (mode === 'practice') presentPractice();
  };
}

function beginPractice(ex, from = practiceFrom, how = modeFor(ex)) {
  practiceFrom = from;
  mode = 'practice';
  region = regionById('C');
  activity = null;
  viaDoor = false;
  clearTimeout(winTimer);
  clearTimeout(promptTimer);
  clearTimeout(listenTimer);
  practice = new Practice(ex, { tonic: region.tonic, names: region.names, stats: practiceStats(), mode: how, base: 60 });
  (progress.practiceMode ??= {})[ex.id] = how;
  practiceMisses = 0;
  playing = true;
  $('card').hidden = true;
  chrome();
  document.documentElement.style.setProperty('--accent', regionAccent(region));
  $('lvl-id').textContent = 'Practice';
  $('lvl-title').textContent = ex.title;
  $('lvl-concept').textContent = '';
  $('par').textContent = '';
  $('palette').innerHTML = '';
  $('ruler').innerHTML = '';
  $('tips').innerHTML = '';
  synth.drone(region.tonic, false);
  if (how === 'time') toggleBeat(true);
  if (pond) {
    pond.setup(practice.total, 0);
    pond.start();
  }
  say('');
  saveWhere({ mode: 'practice', id: ex.id, from });
  presentPractice();
  if (how === 'echo') hearChunk(practice.chunk().midis, 500);
}

function setPracticeMode(how) {
  if (!practice || practice.mode === how) return;
  if (practice.mode === 'time') toggleBeat(false);
  beginPractice(practice.ex, practiceFrom, how);
}

function leavePractice() {
  clearTimeout(listenTimer);
  toggleBeat(false);
  if (practiceFrom?.mode === 'world') return village.ready.then(() => showWorld(practiceFrom.key ?? undefined));
  return showMap();
}

// Echo: play four notes, a beat apart, after a breath.
function hearChunk(midis, delay = 350) {
  clearTimeout(listenTimer);
  listenTimer = setTimeout(() => mode === 'practice' && synth.scale(midis, { gap: 0.36 }), delay);
}

// `r`: Echo hears its four again; the other modes hear the whole run.
function hearPractice() {
  const p = practice;
  if (p.mode === 'echo') return hearChunk(p.chunk().midis, 0);
  synth.scale(p.offsets.map((o) => p.root + o), { gap: 0.28 });
}

function presentPractice() {
  const p = practice;
  const w = p.want();
  const ear = p.mode === 'echo';
  const names = p.degrees.map((d, i) => {
    const n = p.nameOf(d);
    return i === p.index ? `<b>${n}</b>` : i < p.index ? `<span class="done">${n}</span>` : n;
  });
  // Broken runs read in pairs.
  const parts = p.ex.shape === 'broken' ? names.reduce((out, n, i) => (i % 2 ? out.push(`${out.pop()}-${n}`) : out.push(n), out), []) : [names.join('-')];
  const tabs = MODES.map((m, i) => `<button class="mode${m.id === p.mode ? ' on' : ''}" data-mode="${m.id}" title="${m.about}"><kbd>${i + 1}</kbd> ${m.title}</button>`).join('');
  $('prompt-big').textContent = ear ? '♪' : w.name;
  $('prompt-sub').innerHTML = `<span class="modes">${tabs}</span>${ear ? '' : `<span class="run">${parts.join('  ')}</span>`}`;
  for (const b of $('prompt-sub').querySelectorAll('[data-mode]')) b.onclick = () => setPracticeMode(b.dataset.mode);
  $('moves').textContent = p.mine.reps;
  $('falls').textContent = p.mine.points;
  $('pips').innerHTML = Array.from({ length: p.total }, (_, i) => `<i class="${i < p.index ? 'on' : i === p.index ? 'now' : ''}"></i>`).join('');
  piano.clearHints();
  const target = w.midi == null ? { pcs: [w.pc] } : { midis: [w.midi] };
  if (p.mode === 'follow' || (!ear && practiceMisses >= 2)) piano.hint(target);
  if (pond) pond.ask(ear ? '♪' : w.name);
}

function practiceNote(midi) {
  synth.note(midi, { dur: 0.9 });
  practice.beat = metro ? { t0: metro.t0 * 1000, ms: metro.beat * 1000 } : null;
  applyPractice(practice.noteOn(midi, clock()));
}

function applyPractice(events) {
  const p = practice;
  for (const e of events) {
    if (e.type === 'hit') {
      piano.flash(e.midi, 'hit');
      practiceMisses = 0;
      if (pond) {
        // A new rep begun before the last crossing has faded starts on the near bank.
        if (e.index === 0 && pond.index !== 0) pond.setup(p.total, 0);
        pond.go(e.index + 1);
      }
      if (e.timing && e.timing !== 'on') say(e.timing === 'early' ? 'early' : 'late');
      else if (e.timing) say('');
    } else if (e.type === 'miss') {
      piano.flash(e.midi, 'miss');
      // The key that was wanted lights, instead of a sentence.
      if (e.want != null) setTimeout(() => piano.flash(e.want, 'hit'), 120);
      synth.bump();
      practiceMisses++;
      say(e.octave ? 'other octave' : '', 'bad');
    } else if (e.type === 'broken' || e.type === 'again') {
      if (pond) pond.go(e.from ?? 0, { missed: true });
    } else if (e.type === 'listen') {
      hearChunk(e.midis, events.some((x) => x.type === 'rep') ? 1100 : 450);
    } else if (e.type === 'rep') {
      if (p.mode === 'follow') (practiceStats()[p.ex.id] ??= { reps: 0, points: 0, best: null }).followed = true;
      const beat = e.onBeat != null ? ` · ${e.onBeat}/${e.of} on the beat` : '';
      say(e.counted ? `<b>+${e.points}</b>${e.steady && p.mode === 'loop' ? ' steady' : ''}${beat} · ${secs(e.ms)}` : p.mode === 'follow' ? 'Through! Press <kbd>2</kbd> to try it from memory.' : 'Through, with a slip: no points.', e.counted ? 'good' : '');
      if (pond) {
        pond.go(pond.total, { won: true });
        clearTimeout(winTimer);
        winTimer = setTimeout(() => mode === 'practice' && practice.index === 0 && pond.setup(practice.total, 0), 900);
      }
    } else if (e.type === 'open') {
      const ex = exerciseById(e.id);
      setTimeout(() => synth.win(homeNote(region.tonic)), 300);
      say(`<b>${ex.title}</b> is open: <kbd>o</kbd>`, 'good');
    }
  }
  if (events.some((e) => e.type === 'rep')) saveProgress();
  presentPractice();
}

// ── the map ──
// Pass a key to open on its games, or null for the whole circle.
function showMap(sel = region ?? mapRegion ?? REGIONS[0]) {
  mapRegion = sel && isOpen(sel, progress.stars, ALL) ? sel : null;
  mapMsg = '';
  renderMap();
  $('map').hidden = false;
  $('card').hidden = true;
  $('levels').hidden = true;
}

function renderMap() {
  const S = progress.stars;
  const open = (r) => isOpen(r, S, ALL);
  const at = (slot) => {
    const a = ((slot * 30 - 90) * Math.PI) / 180;
    return [200 + 150 * Math.cos(a), 200 + 150 * Math.sin(a)].map((n) => n.toFixed(1));
  };
  const roads = REGIONS.map((r) => {
    const n = REGIONS[(r.slot + 1) % 12];
    const [x1, y1] = at(r.slot);
    const [x2, y2] = at(n.slot);
    return `<line class="road${open(r) && open(n) ? ' known' : ''}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
  }).join('');
  const nodes = REGIONS.map((r) => {
    const [x, y] = at(r.slot);
    const o = open(r);
    const got = r.activities.reduce((n, a) => n + (S[a.id] || 0), 0);
    const cls = `node${o ? ' open' : ' fog'}${isCleared(r, S) ? ' cleared' : ''}${mapRegion === r ? ' sel' : ''}`;
    return `<g class="${cls}" data-region="${r.id}" style="--accent:${regionAccent(r)}" tabindex="0" role="button" aria-label="${o ? `${r.name}, ${got} of 15 stars` : 'A key still in the fog'}">
      <circle cx="${x}" cy="${y}" r="31"/>
      <text x="${x}" y="${o ? y - 5 : y}">${o ? r.id : '?'}</text>${o ? `<text class="st" x="${x}" y="${Number(y) + 14}">${got}/15 ★</text>` : ''}</g>`;
  }).join('');
  const r = mapRegion;
  const side = r
    ? `<h3>${r.name}</h3><p>${r.about}. ${r.names.join(' ')}</p>
       <div class="acts">${r.activities
         .map((a, i) => {
           const s = S[a.id] || 0;
           return `<button class="lvl" data-act="${a.id}"><span class="id"><kbd>${r.names[i]}</kbd></span><span class="t">${a.title}</span><span class="s">${'★'.repeat(s) + '☆'.repeat(3 - s)}</span><span class="c">${a.concept}</span></button>`;
         })
         .join('')}</div>
       ${firstTime('tip:map-games') ? `<p class="fine">Tap a game, or play its note: ${r.names.slice(0, 5).join(', ')}. Play ${r.names[5]} for the village, ${r.names[6]} for the whole map.</p>` : ''}`
    : `<h3>The circle of fifths</h3>
       <p>Every road on this map is a 5th. Clear a key, and the fog lifts from the keys on either side of it.</p>
       ${firstTime('tip:map-keys') ? '<p class="fine">Tap a key, or play its keynote.</p>' : ''}`;
  $('map-panel').innerHTML = `<h2>The Map</h2>
    <div class="map-grid"><svg class="circle" viewBox="0 0 400 400" role="group" aria-label="The circle of fifths">${roads}${nodes}
      <text class="hub" x="200" y="194">circle of</text><text class="hub" x="200" y="214">fifths</text></svg>
      <div class="map-side">${side}<p id="map-msg">${mapMsg}</p></div></div>
    <div class="row">${r ? '<button id="map-all">Whole map</button>' : ''}<button id="map-village">The village</button><button id="map-spires">The old spires</button>${playing ? '<button id="map-close">Back to the game <kbd>Esc</kbd></button>' : ''}</div>`;
  for (const g of $('map-panel').querySelectorAll('.node')) {
    const pick = () => pickRegion(regionById(g.dataset.region));
    g.onclick = pick;
    g.onkeydown = (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), e.stopPropagation(), pick());
  }
  for (const b of $('map-panel').querySelectorAll('[data-act]')) {
    b.onclick = () => {
      synth.unlock();
      startActivity(activityById(b.dataset.act));
    };
  }
  $('map-spires').onclick = showLevels;
  $('map-village').onclick = () => village.ready.then(() => showWorld());
  if ($('map-all')) $('map-all').onclick = () => showMap(null);
  if ($('map-close')) $('map-close').onclick = () => ($('map').hidden = true);
}

function pickRegion(r) {
  if (isOpen(r, progress.stars, ALL)) return showMap(r);
  mapMsg = 'That key is still in the fog. Clear a key next to it first.';
  renderMap();
}

// A note played while the map is up: a keynote picks a key, then the first
// five notes of that key pick its games and the seventh steps back out.
function mapNoteOn(midi) {
  const pc = mod12(midi);
  if (!mapRegion) return pickRegion(regionByPc(pc));
  const degree = mapRegion.scale.findIndex((n) => n.pc === pc);
  if (degree >= 0 && degree < 5) return startActivity(mapRegion.activities[degree]);
  if (degree === 5) return showWorld();
  if (degree === 6) showMap(null);
}

// ── notes in: from a MIDI keyboard, the key row or the piano on screen ──
function noteOn(midi) {
  synth.unlock();
  held.add(midi);
  piano.setDown(midi, true);
  if (!$('help').hidden || !$('levels').hidden) return;
  if (!$('map').hidden) return mapNoteOn(midi);
  if (!$('card').hidden) {
    // Any note presses the card's main button, once the card has had a moment.
    if (performance.now() - cardAt > 500) $('card-panel').querySelector('[data-go]').click();
    return;
  }
  if (!playing) return;
  if (mode === 'world') {
    // The A row's letters cannot say which octave. A row note that is the
    // right note an octave off moves the row there and is played as meant.
    const meant = fromRow ? rowMeant(midi) : null;
    if (meant != null) {
      held.delete(midi);
      piano.setDown(midi, false);
      held.add(meant);
      piano.setDown(meant, true);
      rowShift += meant - midi;
      markRow();
      if (labelKind === 'laptop') labelPiano();
      village.noteOn(meant);
      rec?.on(meant, clock());
      say(`The <kbd>A</kbd> row moves ${meant < midi ? 'down' : 'up'} an octave: ${meant < midi ? 'down' : 'up'} the keyboard is the way the map goes.`);
    } else {
      village.noteOn(midi);
      rec?.on(midi, clock());
    }
    village.held(allHeld());
    return;
  }
  if (mode === 'practice') return practiceNote(midi);
  if (mode === 'drill') {
    synth.note(midi, { dur: 0.9 });
    if (promptPending) return; // nothing to answer until the next question has sounded
    return drill.spec.kind === 'chord' ? chordHeld() : applyDrill(drill.noteOn(midi));
  }
  // On a key's spire a note means its nearest stone, so any octave and the
  // one-octave key row both work. The old spires leap to the exact note.
  apply(region ? game.toNearest(midi) : game.toMidi(midi));
}

function noteOff(midi) {
  held.delete(midi);
  piano.setDown(midi, latched.has(midi));
  if (mode === 'drill' && playing && drill.spec.kind === 'chord') chordHeld();
  if (mode === 'world' && playing) village.held(allHeld());
  rec?.off(midi, clock());
}

// The piano on screen. In a chord game a tap latches the key, because one
// mouse pointer cannot hold three.
function tapDown(midi) {
  fromRow = false;
  const clear = playing && $('card').hidden && $('map').hidden;
  const chordGame = clear && mode === 'drill' && drill.spec.kind === 'chord';
  const chordGate = clear && mode === 'world' && village.nearChordGate();
  if (!chordGame && !chordGate) return noteOn(midi);
  synth.unlock();
  if (latched.delete(midi)) {
    piano.setDown(midi, held.has(midi));
  } else {
    latched.add(midi);
    piano.setDown(midi, true);
    // Beside a gate a tap is still a note: it may be a step away instead.
    if (chordGate) village.noteOn(midi);
    else synth.note(midi, { dur: 0.9 });
  }
  if (chordGate) village.held(allHeld());
  else chordHeld();
}

// A chord game hears every change in the notes held. A wrong grip only counts
// once the hand has stayed on it for a moment, so brushing a key on the way to
// the chord is not a miss.
const GRIP_SETTLE = 250;
function chordHeld() {
  clearTimeout(gripTimer);
  applyDrill(drill.held(allHeld()));
  if (drill.waiting) gripTimer = setTimeout(() => mode === 'drill' && playing && applyDrill(drill.judge()), GRIP_SETTLE);
}

function tapUp(midi) {
  if (held.has(midi)) noteOff(midi);
}

let midiAccess = null;
let midiHeard = 0; // MIDI notes received, for the sound check
async function connectMidi(quiet = false) {
  if (!navigator.requestMIDIAccess) return quiet || say('This browser has no Web MIDI. Chrome and Edge do.', 'bad');
  try {
    const access = await navigator.requestMIDIAccess();
    midiAccess = access;
    const hook = () => {
      let n = 0;
      for (const input of access.inputs.values()) {
        // A DAW control port is heard for its transport buttons only.
        if (!listensTo(input)) {
          input.onmidimessage = onMidiControl;
          continue;
        }
        n++;
        input.onmidimessage = onMidi;
      }
      $('btn-midi').textContent = n ? `MIDI: ${n}` : 'MIDI: none';
      return n;
    };
    access.onstatechange = hook;
    const n = hook();
    if (!quiet) say(n ? 'MIDI keyboard connected. Everything here can be played from it.' : 'No MIDI keyboard found. Plug one in and it will connect.', 'good');
  } catch {
    if (!quiet) say('MIDI access was refused.', 'bad');
  }
}

const midiNotes = new MidiNotes();
const midiControls = new MidiControls();

// A transport button, a pad or the mod wheel (js/midi.js): in the village,
// record, play back, stop, or the metronome.
function onMidiControl(m) {
  const act = midiControls.read(m.data, m.target?.name, performance.now());
  if (!act || mode !== 'world' || !playing) return !!act;
  if (act === 'record') toggleRecord();
  if (act === 'play') toggleReplay();
  if (act === 'beat') toggleBeat();
  if (act === 'stop') {
    if (rec) stopRecording();
    stopReplay();
  }
  return true;
}

function onMidi(m) {
  if (onMidiControl(m)) return;
  fromRow = false;
  const n = midiNotes.read(m.data, m.target?.name);
  if (!n) return;
  if (n.on) midiHeard++;
  if (n.on) {
    noteOn(n.note);
    // A MIDI note is not a tap, so it cannot start the sound by itself: until
    // the screen has been touched once, a button asks for that, on every screen.
    setTimeout(soundCheck, 400);
  } else {
    noteOff(n.note);
  }
}

// ── input ──
const anyOverlay = () => !$('card').hidden || !$('levels').hidden || !$('help').hidden || !$('map').hidden;

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (!$('help').hidden) {
    if (key === 'Escape' || key === 'Enter' || key === '?') $('help').hidden = true;
    e.preventDefault();
    return;
  }
  if (!$('levels').hidden) {
    if (key === 'Escape') closeLevels();
    return;
  }
  if (!$('map').hidden) {
    if (key === 'Escape') {
      e.preventDefault();
      if (playing) $('map').hidden = true;
      else showMap(null);
    } else if (KEY_ROW[e.code] !== undefined && !e.repeat) {
      e.preventDefault();
      rowNote(KEY_ROW[e.code]);
    }
    return;
  }
  if (!$('card').hidden) {
    if (key === 'Enter' || key === ' ') {
      e.preventDefault();
      $('card-panel').querySelector('[data-go]').click();
    }
    return;
  }
  if (region && key === 'n') return toggleLabels();
  if (region && key === 'b') return toggleScale();
  if (region && (key === 'z' || key === 'x')) return shiftRow(key === 'z' ? -12 : 12);
  if (mode === 'world') {
    if (key === '?') return showHelp();
    if (key === 'r') return village.listen();
    if (key === 'c') return toggleRecord();
    if (key === 'p') return toggleReplay();
    if (key === 'm') return toggleBeat();
    if (key === '[' || key === ']') return setBpm(bpm + (key === ']' ? 5 : -5));
    if (key === 'v') {
      toggleNames();
      return worldTips();
    }
    if (key === 'Escape' || key === 'l') return showMap();
    if (key === 'o') return showPractice();
    if (key === 'Enter' || key === ' ') {
      e.preventDefault();
      return village.view.rereadHere();
    }
    const walk = { ArrowUp: 'n', ArrowDown: 's', ArrowLeft: 'w', ArrowRight: 'e' }[key];
    if (walk) {
      e.preventDefault();
      return playing && village.walk(walk);
    }
    if (KEY_ROW[e.code] !== undefined) {
      e.preventDefault();
      if (!e.repeat) rowNote(KEY_ROW[e.code]);
    }
    return;
  }
  if (mode === 'practice') {
    if (key === '?') return showHelp();
    if (key === 'r') return hearPractice();
    const m = /^(?:Digit|Numpad)([1-4])$/.exec(e.code);
    if (m) return setPracticeMode(MODES[Number(m[1]) - 1].id);
    if (key === 'm') return toggleBeat();
    if (key === '[' || key === ']') return setBpm(bpm + (key === ']' ? 5 : -5));
    if (key === 'Escape') return leavePractice();
    if (key === 'o') return showPractice();
    if (key === 'Backspace') {
      e.preventDefault();
      practice.reset();
      return presentPractice();
    }
    if (KEY_ROW[e.code] !== undefined) {
      e.preventDefault();
      if (!e.repeat) rowNote(KEY_ROW[e.code]);
    }
    return;
  }
  if (mode === 'drill') {
    if (key === '?') return showHelp();
    if (key === 'Escape') return viaDoor ? showWorld(place ?? region.id) : showMap();
    if (key === 'Backspace') {
      e.preventDefault();
      return restart();
    }
    if (!playing) return;
    if (key === 'r') return present(drill.promptEvent());
    if (KEY_ROW[e.code] !== undefined) {
      e.preventDefault();
      if (!e.repeat) rowNote(KEY_ROW[e.code]);
    }
    return;
  }
  // On a key's spire the A row plays notes too (so `h` is the note A there).
  if (region && playing && KEY_ROW[e.code] !== undefined) {
    e.preventDefault();
    if (!e.repeat) rowNote(KEY_ROW[e.code]);
    return;
  }
  if (key === '?' || key === 'h') return showHelp();
  if (key === 'l') return showMap();
  if (key === 'Backspace') {
    e.preventDefault();
    return restart();
  }
  if (key.startsWith('Arrow')) {
    e.preventDefault();
    if (key === 'ArrowLeft') view.orbit -= 0.35;
    if (key === 'ArrowRight') view.orbit += 0.35;
    if (key === 'ArrowUp') view.tilt = Math.min(1.2, view.tilt + 0.2);
    if (key === 'ArrowDown') view.tilt = Math.max(-0.8, view.tilt - 0.2);
    return;
  }
  if (!playing) return;
  synth.unlock();
  const digit = /^(?:Digit|Numpad)([2-8])$/.exec(e.code);
  if (digit) {
    e.preventDefault();
    return apply(game.key(digit[1], e.shiftKey));
  }
  if (['m', 't', 'r', '-', 'Escape'].includes(key)) {
    e.preventDefault();
    return apply(game.key(key, e.shiftKey && key === 't'));
  }
  if (key === '_') return apply(game.key('-')); // Shift+- on some layouts
});

window.addEventListener('keyup', (e) => {
  if (KEY_ROW[e.code] !== undefined) noteOff(KEY_ROW[e.code]);
});

$('palette').addEventListener('click', (e) => {
  const b = e.target.closest('.verb');
  if (!b || !playing) return;
  synth.unlock();
  if (b.id === 'dir') return apply(game.key('-'));
  const dir = e.shiftKey || game.pending.down ? -1 : 1;
  game.pending = { minor: false, down: false };
  apply(game.move(Number(b.dataset.semis) * dir));
});

$('btn-listen').onclick = () => playing && (mode === 'practice' ? hearPractice() : mode === 'world' ? village.listen() : mode === 'drill' ? present(drill.promptEvent()) : apply(game.listen()));
$('btn-rec').onclick = () => playing && mode === 'world' && toggleRecord();
$('btn-replay').onclick = () => playing && mode === 'world' && toggleReplay();
$('btn-beat').onclick = () => playing && (mode === 'world' || mode === 'practice') && toggleBeat();
$('btn-names').onclick = () => {
  toggleNames();
  worldTips();
};
$('btn-restart').onclick = restart;
$('btn-levels').onclick = () => showMap();
$('btn-world').onclick = () => village.ready.then(() => showWorld());
$('btn-practice').onclick = () => showPractice();
$('btn-help').onclick = showHelp;
// Browsers only start sound from a tap, click or key press on the page. Any
// one of them anywhere does it, so a player on a MIDI keyboard needs only one.
for (const type of ['pointerdown', 'touchend', 'keydown', 'click']) {
  window.addEventListener(type, () => synth.state !== 'running' && synth.unlock().then(soundCheck), { capture: true });
}
function soundCheck() {
  $('sound-hint').hidden = synth.state === 'running' || synth.muted || !synth.ctx;
  // A tablet may pause the sound later (another app, a device plugged in): ask again.
  if (synth.ctx && !synth.ctx.onstatechange) synth.ctx.onstatechange = soundCheck;
  if (!$('help').hidden && $('sound-status')) $('sound-status').textContent = soundReport();
}
$('sound-hint').onclick = () => synth.unlock().then(soundCheck);

// What the help panel's sound check shows: enough to tell from a screenshot
// why a device is silent.
function soundReport() {
  const c = synth.ctx;
  const inputs = midiAccess ? [...midiAccess.inputs.values()].map((i) => i.name).join(', ') || 'none' : 'not connected';
  return [
    `Sound: ${c ? c.state : 'not started'}${synth.muted ? ' (muted)' : ''}`,
    c ? `Rate ${c.sampleRate} Hz, latency ${Math.round((c.baseLatency ?? 0) * 1000)} ms, clock ${c.currentTime.toFixed(1)} s` : '',
    `Notes played: ${synth.log.length}`,
    `MIDI inputs: ${inputs}; notes heard: ${midiHeard}`,
    synth.lastError ? `Last error: ${synth.lastError.name ?? ''} ${synth.lastError.message ?? synth.lastError}` : 'No errors',
    navigator.userAgent,
  ]
    .filter(Boolean)
    .join('\n');
}

$('btn-sound').onclick = () => {
  synth.unlock();
  synth.setMuted(!synth.muted);
  $('btn-sound').textContent = synth.muted ? 'Sound off' : 'Sound on';
  $('btn-sound').setAttribute('aria-pressed', String(!synth.muted));
};
$('btn-midi').onclick = () => connectMidi();
$('btn-labels').onclick = toggleLabels;
$('btn-scale').onclick = toggleScale;
// Reconnect without the button where this browser has already allowed MIDI.
navigator.permissions
  ?.query({ name: 'midi' })
  .then((p) => p.state === 'granted' && connectMidi(true))
  .catch(() => {});

// Drag to look around.
let drag = null;
$('stage').addEventListener('pointerdown', (e) => (drag = { x: e.clientX, y: e.clientY, o: view.orbit, t: view.tilt }));
window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  view.orbit = drag.o - (e.clientX - drag.x) * 0.006;
  view.tilt = Math.max(-0.8, Math.min(1.2, drag.t + (e.clientY - drag.y) * 0.004));
});
window.addEventListener('pointerup', () => (drag = null));

// ── a hook for tests and the curious ──
window.__stepwise = {
  LEVELS,
  get game() {
    return game;
  },
  get level() {
    return level;
  },
  view,
  synth,
  goto: (id) => (id === 'well' ? begin(makeWell(1)) : start(LEVELS.findIndex((l) => l.id === id))),
  dismiss: () => $('card-panel').querySelector('[data-go]')?.click(),
  REGIONS,
  play: (id, skipIntro = false) => startActivity(activityById(id), skipIntro),
  map: (id) => showMap(id === undefined ? undefined : id && regionById(id)),
  noteOn,
  noteOff,
  onMidi,
  village,
  world: (key) => village.ready.then(() => showWorld(key)),
  get drill() {
    return drill;
  },
  // press('3 m3 -2'): the same path a keyboard takes
  press(tokens) {
    for (const t of tokens.split(' ').filter(Boolean)) apply(game.move(tokenSemis(t)));
    return this.state();
  },
  state: () => ({
    level: level?.id,
    mode,
    activity: activity?.id ?? null,
    world: mode === 'world' ? village.state() : null,
    tune: { recording: !!rec, replaying: !!replay, beat: metro ? bpm : null, takes: takes.length, last: takes[0] ? { notes: takes[0].notes.length, song: takes[0].song } : null },
    drill: mode === 'drill' ? { index: drill.index, total: drill.total, misses: drill.misses, won: drill.won, prompt: $('prompt-big').textContent } : null,
    map: $('map').hidden ? null : { region: mapRegion?.id ?? null, open: REGIONS.filter((r) => isOpen(r, progress.stars, ALL)).map((r) => r.id) },
    card: $('card').hidden ? null : $('card-panel').querySelector('h2')?.textContent,
    playing,
    pos: game?.pos,
    note: game ? noteName(level.base + game.pos, level.flats) : null,
    moves: game?.moves,
    falls: game?.falls,
    won: game?.won,
    open: game ? [...game.open] : [],
    overlay: anyOverlay(),
    audio: synth.state,
    lastNotes: synth.log.slice(-6),
  }),
};

// Put the village behind the title card once it has loaded (a spire until then).
village.ready.then(() => {
  const key = homePlace();
  if (mode !== 'spire' || playing || $('card').hidden || !village.has(key)) return;
  document.body.classList.add('world-on');
  view.paused = true;
  $('lvl-id').textContent = regionById(keyOfPlace(key)).name;
  $('lvl-title').textContent = placeTitle(key);
  $('lvl-concept').textContent = '';
  $('tips').innerHTML = '';
  village.open(key);
});

// Put a spire behind the title card.
index = firstOpen();
level = LEVELS[index];
game = new Game(level);
view.setLevel(level, game);
chrome();
buildHud();
markRow();
registerServiceWorker();
installButton($('btn-install'));
showTitle();
