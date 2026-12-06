// A tap piano, C3 to C5: the same two octaves a 25-key controller has.
// It reports presses and shows state; it decides nothing.

const BLACK = [1, 3, 6, 8, 10];
const isBlack = (midi) => BLACK.includes(((midi % 12) + 12) % 12);

export class Piano {
  constructor(el, { low = 48, high = 72, onDown = () => {}, onUp = () => {}, keyHints = {} } = {}) {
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
      if (keyHints[m]) key.innerHTML = `<i>${keyHints[m]}</i>`;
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

  // Every key with one of these pitch classes.
  keysFor({ pcs = [] }) {
    return [...this.keys].filter(([m]) => pcs.includes(((m % 12) + 12) % 12)).map(([, k]) => k);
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
