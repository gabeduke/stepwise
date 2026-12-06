// A 2D scene for a mini-game: a row of stepping stones across a pond, drawn
// in the village's tiles. It shows what the game decided and decides nothing:
// the figure stands on stone `index` (0 is the near bank, `total` the far one).
//
// The first of the mini-games' 2D scenes (issue #8). ?scene=spire turns it off.

const TILE = 16;
const PLAYER_TILE = 84; // dungeon
const GRASS = 0; // town: plain grass
const GAP = 1.5; // tiles between stones

const ease = (p) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${url}`));
    img.src = url;
  });
}

export class Pond {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.running = false;
    this.total = 1;
    this.index = 0;
    this.label = '';
    this.hops = [];
    this.fx = [];
    this.pos = 0;
    this.cam = 0;
    this.last = 0;
    this.now = 0;
    this.ready = Promise.all([
      loadImage(new URL('assets/world/town.png', document.baseURI).href),
      loadImage(new URL('assets/world/dungeon.png', document.baseURI).href),
    ])
      .then(([town, dungeon]) => (this.images = { town, dungeon }))
      .catch((err) => console.warn('The pond could not be drawn.', err));
    this._loop = (ms) => {
      if (!this.running) return;
      this.frame(ms);
      requestAnimationFrame(this._loop);
    };
  }

  // A new game: `total` rounds, so total - 1 stones between the banks.
  setup(total, index = 0) {
    this.total = total;
    this.index = index;
    this.pos = index;
    this.cam = index;
    this.hops = [];
    this.fx = [];
  }

  // What the next stone asks for, written on it.
  ask(label) {
    this.label = label ?? '';
  }

  // Where the game now stands. `missed`: a wrong note was played.
  go(index, { missed = false, won = false } = {}) {
    if (index !== this.index) {
      const back = index < this.index;
      this.hops.push({ from: this.index, to: index, back, t0: null });
      if (back) this.fx.push({ kind: 'splash', at: this.index, t0: this.now, dur: 650 });
      this.index = index;
    } else if (missed) {
      this.fx.push({ kind: 'shake', t0: this.now, dur: 260 });
    }
    if (won) this.fx.push({ kind: 'cheer', t0: this.now + 200, dur: 1400 });
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = 0;
    requestAnimationFrame(this._loop);
  }

  stop() {
    this.running = false;
  }

  _size() {
    const c = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const cw = Math.round((c.clientWidth || window.innerWidth) * dpr);
    const ch = Math.round((c.clientHeight || window.innerHeight) * dpr);
    if (c.width !== cw || c.height !== ch) {
      c.width = cw;
      c.height = ch;
    }
    const zoom = clamp(Math.floor(Math.min(cw / dpr / (TILE * 18), ch / dpr / (TILE * 13))), 2, 5);
    this.S = Math.max(2, Math.round(zoom * dpr));
    this.dpr = dpr;
  }

  // Canvas x of a place along the crossing (in stones), and the water line.
  _x(at) {
    return Math.round((at - this.cam) * GAP * TILE * this.S + this.canvas.width / 2);
  }

  get _y() {
    return Math.round(this.canvas.height * 0.6);
  }

  _tile(img, t, x, y, { flip = false, sx = 1, sy = 1, alpha = 1 } = {}) {
    const T = TILE * this.S;
    const cols = img.width / TILE;
    const ctx = this.ctx;
    ctx.globalAlpha = alpha;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(flip ? -sx : sx, sy);
    ctx.drawImage(img, (t % cols) * TILE, Math.floor(t / cols) * TILE, TILE, TILE, -T / 2, -T, T, T);
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  _pill(text, x, y, { bg = '#fffdf6', fg = '#1d2a24', border = null } = {}) {
    const ctx = this.ctx;
    const T = TILE * this.S;
    const size = Math.round(T * 0.42);
    ctx.font = `700 ${size}px system-ui, sans-serif`;
    const w = Math.max(ctx.measureText(text).width + size * 0.8, size * 1.5);
    const h = size * 1.45;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
    ctx.fillStyle = bg;
    ctx.fill();
    if (border) {
      ctx.lineWidth = Math.max(2, this.S * 0.6);
      ctx.strokeStyle = border;
      ctx.stroke();
    }
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + size * 0.04);
  }

  // A flat stepping stone in the water, in chunky pixels. The next one glows.
  _stone(x, y, next) {
    const ctx = this.ctx;
    const T = TILE * this.S;
    const px = (v) => Math.round(v / this.S) * this.S;
    const w = px(T * 0.9);
    const h = px(T * 0.42);
    const x0 = px(x - w / 2);
    const y0 = px(y - h / 2);
    const S = this.S;
    ctx.fillStyle = 'rgba(8,36,56,0.45)';
    ctx.fillRect(x0 + S, y0 + h - S, w - S, S * 2);
    if (next) {
      ctx.fillStyle = 'rgba(255,207,112,0.55)';
      ctx.fillRect(x0 - S, y0 - S, w + 2 * S, h + 2 * S);
    }
    ctx.fillStyle = '#7d8a93';
    ctx.fillRect(x0, y0 + S, w, h - S);
    ctx.fillRect(x0 + S, y0, w - 2 * S, h);
    ctx.fillStyle = '#a9b6bd';
    ctx.fillRect(x0 + S, y0 + S, w - 2 * S, h - 3 * S);
    ctx.fillStyle = '#c9d3d8';
    ctx.fillRect(x0 + 2 * S, y0 + S, px(w * 0.35), S);
  }

  frame(ms) {
    if (!this.images) return;
    const dt = this.last ? Math.min(100, ms - this.last) : 16;
    this.last = ms;
    this.now = ms;
    this._size();
    const { ctx, canvas, images } = this;
    const T = TILE * this.S;
    const S = this.S;
    ctx.imageSmoothingEnabled = false;

    // ── move things along ──
    let lift = 0;
    let squash = 0;
    let face = 1;
    const hop = this.hops[0];
    if (hop) {
      if (hop.t0 === null) hop.t0 = ms;
      const dur = this.hops.length > 1 ? 120 : 260;
      const p = clamp((ms - hop.t0) / dur, 0, 1);
      this.pos = hop.from + (hop.to - hop.from) * ease(p);
      lift = Math.sin(Math.PI * p) * (hop.back ? 0.3 : 0.6);
      face = hop.back ? -1 : 1;
      if (p >= 1) {
        this.hops.shift();
        this.pos = hop.to;
        if (hop.to > 0 && hop.to < this.total) this.fx.push({ kind: 'ring', at: hop.to, t0: ms, dur: 600 }); // ripples are for water
        this.fx.push({ kind: 'land', t0: ms, dur: 150 });
      }
    }
    this.fx = this.fx.filter((f) => ms - f.t0 < f.dur);
    let ox = 0;
    for (const f of this.fx) {
      const p = (ms - f.t0) / f.dur;
      if (p < 0) continue;
      if (f.kind === 'shake') ox += Math.sin(p * Math.PI * 6) * (1 - p) * T * 0.1;
      if (f.kind === 'land') squash = Math.sin(p * Math.PI) * 0.16;
    }
    // Keep the figure a little left of centre so the stones ahead show.
    const want = clamp(this.pos + 1.2, 0, Math.max(0, this.total));
    this.cam += (want - this.cam) * (1 - Math.exp(-dt / 220));

    // ── draw ──
    const y = this._y;
    // Sky-ish backdrop of far grass, then the water.
    ctx.fillStyle = '#1f3b2c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const top = y - T * 1.2;
    const shift = (((this.cam * GAP * T) % T) + T) % T;
    for (let gx = -T; gx < canvas.width + T; gx += T) {
      for (let gy = top - T; gy > -T; gy -= T) {
        ctx.drawImage(images.town, GRASS * TILE, 0, TILE, TILE, Math.round(gx - shift), Math.round(gy), T, T);
      }
    }
    const bottom = y + T * 1.6;
    ctx.fillStyle = '#2b6f9e';
    ctx.fillRect(0, top, canvas.width, bottom - top);
    ctx.fillStyle = '#21597f';
    ctx.fillRect(0, bottom, canvas.width, canvas.height - bottom);
    // Ripples drifting along.
    ctx.fillStyle = 'rgba(190,230,255,0.35)';
    for (let i = 0; i < 40; i++) {
      const rx = ((i * 97 + ms * 0.012 * (1 + (i % 3))) % (canvas.width + 60)) - 30;
      const ry = top + ((i * 53) % Math.max(1, bottom - top - S * 4)) + S * 2;
      ctx.fillRect(Math.round(rx), Math.round(ry), S * (3 + (i % 3)), S);
    }

    // The banks: land at each end of the crossing, wide enough to stand on.
    // The figure starts on the near bank (0) and ends on the far one (total).
    const sand = Math.max(S * 2, Math.round(T * 0.18));
    for (const [from, to, shore] of [[-12, 0.55, 1], [this.total - 0.55, this.total + 12, -1]]) {
      const x0 = this._x(from);
      const x1 = this._x(to);
      for (let gx = x0; gx < x1; gx += T) {
        for (let gy = top - T; gy < canvas.height + T; gy += T) {
          ctx.drawImage(images.town, GRASS * TILE, 0, TILE, TILE, Math.round(gx), Math.round(gy), Math.min(T, x1 - gx), T);
        }
      }
      // A sandy edge where the land meets the water, and a dark lip below it.
      const edge = shore > 0 ? x1 : x0;
      ctx.fillStyle = '#d9c38c';
      ctx.fillRect(shore > 0 ? edge - sand : edge, top, sand, canvas.height - top);
      ctx.fillStyle = '#1d4a6b';
      ctx.fillRect(shore > 0 ? edge : edge - S, top, S, canvas.height - top);
    }

    // The stones, each bobbing a little.
    for (let i = 1; i < this.total; i++) {
      const x = this._x(i);
      if (x < -T || x > canvas.width + T) continue;
      const bob = Math.round(Math.sin(ms / 500 + i) * S * 0.5);
      this._stone(x, y + bob, i === this.index + 1);
    }

    for (const f of this.fx) {
      const p = (ms - f.t0) / f.dur;
      if (p < 0) continue;
      if (f.kind === 'ring') {
        ctx.strokeStyle = `rgba(200,240,255,${(1 - p).toFixed(3)})`;
        ctx.lineWidth = S * (1.6 - p);
        ctx.beginPath();
        ctx.ellipse(this._x(f.at), y + T * 0.05, T * (0.4 + p * 0.7), T * (0.14 + p * 0.22), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (f.kind === 'splash') {
        ctx.fillStyle = `rgba(210,240,255,${(1 - p).toFixed(3)})`;
        for (let k = 0; k < 10; k++) {
          const a = Math.PI * (0.1 + (k / 9) * 0.8);
          const r = T * p * 1.1;
          const s = S * 1.5;
          ctx.fillRect(Math.round(this._x(f.at) + Math.cos(a) * r), Math.round(y - Math.sin(a) * r * 1.3 + p * p * T), s, s);
        }
      }
    }

    // What the next stone asks for, written in the water below it, until
    // the figure is on its way.
    const next = this.index + 1;
    if (this.label && !this.hops.length && next <= this.total) {
      const bob = Math.round(Math.sin(ms / 300) * S * 0.6);
      this._pill(this.label, this._x(next), y + T * 0.95 + bob, { border: '#ffcf70' });
    }

    // The figure, with a shadow that shrinks as it leaves the stone.
    const fx = this._x(this.pos) + ox;
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(fx, y + T * 0.04, T * (0.3 - lift * 0.15), T * (0.1 - lift * 0.05), 0, 0, Math.PI * 2);
    ctx.fill();
    const cheer = this.fx.find((f) => f.kind === 'cheer' && ms >= f.t0);
    const jump = cheer ? Math.abs(Math.sin(((ms - cheer.t0) / 300) * Math.PI)) * 0.35 : 0;
    const idle = this.hops.length ? 0 : Math.round(Math.sin(ms / 380) * 0.5 + 0.5) * -S;
    this._tile(images.dungeon, PLAYER_TILE, fx, y + idle - (lift + jump) * T, { flip: face < 0, sx: 1 + squash, sy: 1 - squash });
  }
}
