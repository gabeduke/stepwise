// Glue: keys in, events out to the view, the synth and the HUD.

import { Game, tokenSemis } from './game.js';
import { LEVELS, WORLDS, makeWell } from './levels.js';
import { INTERVALS, isNatural, mod12, noteName, pcName } from './theory.js';
import { View } from './scene.js';
import { Synth } from './audio.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
// ?all, or #all where a host drops query strings, unlocks every spire.
const ALL = params.has('all') || location.hash === '#all';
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

// ── progress ──
function loadProgress() {
  try {
    return JSON.parse(localStorage.getItem(STORE)) || { stars: {} };
  } catch {
    return { stars: {} };
  }
}
const progress = loadProgress();
function saveProgress() {
  try {
    localStorage.setItem(STORE, JSON.stringify(progress));
  } catch {
    /* private mode: progress lasts for this visit only */
  }
}
const unlocked = (i) => ALL || i === 0 || progress.stars[LEVELS[i - 1].id] > 0;
const firstOpen = () => {
  const i = LEVELS.findIndex((l) => !progress.stars[l.id]);
  return i < 0 ? 0 : i;
};

// ── words ──
const kbd = (keys) => keys.map((k) => `<kbd>${k}</kbd>`).join('');
const semisText = (n) => `${n} semitone${n === 1 ? '' : 's'}`;
const nameAt = (i) => pcName(level.base + i, level.flats);
const isWell = () => level.id === 'well';
const tag = () => (isWell() ? 'Ear practice' : `${WORLDS.find((w) => w.id === level.world).name} · ${level.id}`);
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
  document.documentElement.style.setProperty('--accent', world.accent);
  $('lvl-id').textContent = tag();
  $('lvl-title').textContent = level.title;
  $('lvl-concept').textContent = level.concept;
  $('par').textContent = ` / par ${level.par}`;
  $('tips').innerHTML = level.tips.map((t) => `<li>${t}</li>`).join('');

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
      say('The echo stone sings. Leap the interval you hear. <kbd>r</kbd> to hear it again.');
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
        progress.stars[level.id] = Math.max(progress.stars[level.id] || 0, e.stars);
      }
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
  const go = $('card-panel').querySelector('[data-go]');
  go.onclick = () => {
    $('card').hidden = true;
    onGo();
  };
  for (const b of $('card-panel').querySelectorAll('[data-do]')) b.onclick = () => actions[b.dataset.do]();
  go.focus();
}

function showTitle() {
  const done = LEVELS.filter((l) => progress.stars[l.id]).length;
  showCard(
    `<p class="eyebrow">A music theory adventure</p>
     <h2 class="logo">Stepwise</h2>
     <p>The spires have gone quiet. Climb them, and wake the bells.</p>
     <p>You cannot walk here. You can only move the way music does: <b>by interval</b>. Every key you learn is a piece of theory you keep.</p>
     <p class="fine">Best with sound on. A MIDI keyboard works too.</p>
     <div class="row"><button data-go class="primary">${done ? 'Continue' : 'Begin'} <kbd>Enter</kbd></button>${done ? '<button data-do="levels">Spires</button>' : ''}</div>`,
    () => {
      synth.unlock();
      const want = LEVELS.findIndex((l) => l.id === params.get('level'));
      start(want >= 0 ? want : firstOpen());
    },
  );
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
     <div class="row"><button data-go class="primary">Climb <kbd>Enter</kbd></button></div>`,
    () => {
      synth.unlock();
      playing = true;
      synth.drone(level.dronePc, !!level.minor);
      if (level.tiles[game.pos].echo) apply(game.listen());
    },
  );
}

function showWin(e) {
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
     <div class="row"><button data-go class="primary">${last ? 'Back to the spires' : 'Next spire'} <kbd>Enter</kbd></button><button data-do="replay">Climb again</button></div>`,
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
  if (!level) showTitle();
  else if (!playing && !game.won) showIntro();
  else if (game.won) begin(isWell() ? makeWell(level.round) : level);
}

function showHelp() {
  $('help-panel').innerHTML = `<h2>How to play</h2>
    <p>Each stone is one semitone. You move by interval, named the way musicians name it.</p>
    <table>
      <tr><td><kbd>2</kbd> <kbd>3</kbd> <kbd>6</kbd> <kbd>7</kbd></td><td>major 2nd, 3rd, 6th, 7th</td></tr>
      <tr><td><kbd>m</kbd> then a number</td><td>the minor version, one semitone smaller</td></tr>
      <tr><td><kbd>4</kbd> <kbd>5</kbd> <kbd>8</kbd></td><td>perfect 4th, perfect 5th, octave</td></tr>
      <tr><td><kbd>Shift</kbd> + number, or <kbd>-</kbd> first</td><td>go down instead of up</td></tr>
      <tr><td><kbd>r</kbd></td><td>listen to the clue again</td></tr>
      <tr><td><kbd>←</kbd> <kbd>→</kbd> <kbd>↑</kbd> <kbd>↓</kbd></td><td>look around the spire</td></tr>
      <tr><td><kbd>Backspace</kbd></td><td>start the spire again</td></tr>
      <tr><td><kbd>l</kbd></td><td>choose a spire</td></tr>
    </table>
    <p>Intervals only work once a spire has taught them. The strip at the bottom is the stair laid out flat: one cell per semitone, lowest on the left.</p>
    <div class="row"><button id="help-close" class="primary">Got it <kbd>Esc</kbd></button></div>`;
  $('help').hidden = false;
  $('help-close').onclick = () => ($('help').hidden = true);
  $('help-close').focus();
}

// ── flow ──
const start = (i) => begin(LEVELS[i]);

function begin(L, skipIntro = false) {
  index = LEVELS.indexOf(L);
  level = L;
  game = new Game(level);
  clearTimeout(echoTimer);
  clearTimeout(winTimer);
  playing = false;
  view.setLevel(level, game);
  buildHud();
  say('');
  synth.drone(null);
  if (!skipIntro) return showIntro();
  playing = true;
  if (level.tiles[game.pos].echo) apply(game.listen());
}

function restart() {
  if (!level) return;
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
  replay: () => {
    restart();
    synth.drone(level.dronePc, !!level.minor);
  },
};

// ── input ──
const anyOverlay = () => !$('card').hidden || !$('levels').hidden || !$('help').hidden;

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
  if (!$('card').hidden) {
    if (key === 'Enter' || key === ' ') {
      e.preventDefault();
      $('card-panel').querySelector('[data-go]').click();
    }
    return;
  }
  if (key === '?' || key === 'h') return showHelp();
  if (key === 'l') return showLevels();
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

$('palette').addEventListener('click', (e) => {
  const b = e.target.closest('.verb');
  if (!b || !playing) return;
  synth.unlock();
  if (b.id === 'dir') return apply(game.key('-'));
  const dir = e.shiftKey || game.pending.down ? -1 : 1;
  game.pending = { minor: false, down: false };
  apply(game.move(Number(b.dataset.semis) * dir));
});

$('btn-listen').onclick = () => playing && apply(game.listen());
$('btn-restart').onclick = restart;
$('btn-levels').onclick = showLevels;
$('btn-help').onclick = showHelp;
$('btn-sound').onclick = () => {
  synth.unlock();
  synth.setMuted(!synth.muted);
  $('btn-sound').textContent = synth.muted ? 'Sound off' : 'Sound on';
  $('btn-sound').setAttribute('aria-pressed', String(!synth.muted));
};
$('btn-midi').onclick = async () => {
  if (!navigator.requestMIDIAccess) return say('This browser has no Web MIDI. Chrome and Edge do.', 'bad');
  try {
    const access = await navigator.requestMIDIAccess();
    const hook = () => {
      let n = 0;
      for (const input of access.inputs.values()) {
        n++;
        input.onmidimessage = (m) => {
          const [status, note, vel] = m.data;
          if ((status & 0xf0) === 0x90 && vel > 0 && playing) apply(game.toMidi(note));
        };
      }
      $('btn-midi').textContent = n ? `MIDI: ${n}` : 'MIDI: none';
      return n;
    };
    access.onstatechange = hook;
    say(hook() ? 'MIDI keyboard connected. Play a note to leap to it.' : 'No MIDI keyboard found. Plug one in and it will connect.', 'good');
  } catch {
    say('MIDI access was refused.', 'bad');
  }
};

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
  // press('3 m3 -2'): the same path a keyboard takes
  press(tokens) {
    for (const t of tokens.split(' ').filter(Boolean)) apply(game.move(tokenSemis(t)));
    return this.state();
  },
  state: () => ({
    level: level?.id,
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

// Put a spire behind the title card.
index = firstOpen();
level = LEVELS[index];
game = new Game(level);
view.setLevel(level, game);
buildHud();
showTitle();
