// A tap piano, C3 to C5: the same two octaves a 25-key controller has.
// It reports presses and shows state; it decides nothing.

import { FLATS, SHARPS, mod12 } from './theory.js';

const BLACK = [1, 3, 6, 8, 10];
const isBlack = (midi) => BLACK.includes(mod12(midi));

// What each key says when the piano shows note names, for a key's scale
// ([{ name, pc }], spelled as the key spells it). A scale note gets its name
// in the key: F♯ in G major, B♭ in F major. A black key outside the scale
// shows both its names, sharp over flat. Every C also carries its octave,
// so middle C reads C4.
export function noteLabels(low, high, scale = []) {
  const out = {};
  for (let m = low; m <= high; m++) {
    const pc = mod12(m);
    const own = scale.find((n) => n.pc === pc)?.name;
    const lines = own ? [own] : isBlack(m) ? [SHARPS[pc], FLATS[pc]] : [SHARPS[pc]];
    if (lines[0] === 'C') lines[0] = `C${Math.floor(m / 12) - 1}`;
    out[m] = { lines, inScale: !!own };
  }
  return out;
}

export class Piano {
  constructor(el, { low = 48, high = 72, onDown = () => {}, onUp = () => {} } = {}) {
    this.el = el;
    this.low = low;
    this.high = high;
    this.keys = new Map();
    const whites = [];
    for (let m = low; m <= high; m++) if (!isBlack(m)) whites.push(m);
    const w = 100 / whites.length;
    for (let m = low; m <= high; m++) {
      const key = document.createElement('div');
      key.dataset.midi = m;
      key.className = `key ${isBlack(m) ? 'black' : 'white'}`;
      const before = whites.filter((x) => x < m).length;
      if (isBlack(m)) {
        key.style.left = `${before * w - w * 0.3}%`;
        key.style.width = `${w * 0.6}%`;
      } else {
        key.style.left = `${before * w}%`;
        key.style.width = `${w}%`;
        if (m === 60) key.classList.add('middle');
      }
      el.appendChild(key);
      this.keys.set(m, key);
    }
    const midiOf = (e) => Number(e.target.closest('.key')?.dataset.midi);
    const pressed = new Map(); // pointer id -> midi
    el.addEventListener('pointerdown', (e) => {
      const m = midiOf(e);
      if (!Number.isFinite(m)) return;
      e.preventDefault();
      pressed.set(e.pointerId, m);
      onDown(m);
    });
    const lift = (e) => {
      if (!pressed.has(e.pointerId)) return;
      const m = pressed.get(e.pointerId);
      pressed.delete(e.pointerId);
      onUp(m);
    };
    window.addEventListener('pointerup', lift);
    window.addEventListener('pointercancel', lift);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // Write on the keys: { midi: { lines: [...], inScale } }, with 'notes' or
  // 'laptop' saying which kind of label it is. Keys not named are left blank.
  setLabels(labels, kind) {
    for (const [m, key] of this.keys) {
      key.querySelector('i')?.remove();
      const label = labels[m];
      if (!label) continue;
      const i = document.createElement('i');
      i.className = `${kind}${label.inScale === false ? ' off' : ''}`;
      for (const line of label.lines) i.appendChild(document.createElement('span')).textContent = line;
      key.appendChild(i);
    }
  }

  // Every key with one of these pitch classes, and these exact keys.
  keysFor({ pcs = [], midis = [] }) {
    return [...this.keys].filter(([m]) => midis.includes(m) || pcs.includes(((m % 12) + 12) % 12)).map(([, k]) => k);
  }

  // Tint the keys of a scale (pitch classes); none for an empty list.
  markScale(pcs) {
    for (const [m, key] of this.keys) key.classList.toggle('in-scale', pcs.includes(mod12(m)));
  }

  // Mark the note you stand on: these exact keys, or every key of these
  // pitch classes.
  markHere({ pcs = [], midis = [] } = {}) {
    for (const [m, key] of this.keys) key.classList.toggle('here', midis.includes(m) || pcs.includes(mod12(m)));
  }

  // Mark the keys the computer's A row plays, lo to hi.
  markRow(lo, hi) {
    for (const [m, key] of this.keys) key.classList.toggle('in-row', m >= lo && m <= hi);
  }

  setDown(midi, on) {
    this.keys.get(midi)?.classList.toggle('down', on);
  }

  // Flash a key: 'hit' or 'miss'.
  flash(midi, cls) {
    const key = this.keys.get(midi);
    if (!key) return;
    key.classList.remove('hit', 'miss');
    void key.offsetWidth; // restart the animation
    key.classList.add(cls);
    setTimeout(() => key.classList.remove(cls), 600);
  }

  hint(target) {
    this.clearHints();
    for (const key of this.keysFor(target)) key.classList.add('hint');
  }

  clearHints() {
    for (const key of this.keys.values()) key.classList.remove('hint');
  }

  clear() {
    for (const key of this.keys.values()) key.classList.remove('down', 'hit', 'miss', 'hint');
  }
}
