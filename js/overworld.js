// Draws the walking world on a 2D canvas. It animates what world.js decided
// and decides nothing itself: the rules have already moved the player by the
// time a hop is shown.

const TILE = 16;
const PLAYER_TILE = 84;
const STONE_TILE = 43;
const SIGN_TILE = 83;
const FENCE_ACROSS = 81; // bars a path running north-south
const FENCE_ALONG = 59; // bars a path running east-west
const FOG = [13, 24, 20];
const HUES = [48, 22, 340, 285, 205, 165, 110]; // one per scale degree
// The pond's colours, as in pond.js.
const WATER = '#2b6f9e';
const SAND = '#d9c38c';
const LIP = '#1d4a6b';
const RIPPLE = 'rgba(190,230,255,0.35)';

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

export class Overworld {
  constructor(canvas) {
    this.canvas = canvas;
    this.reread = new Set(); // speakers asked to say it again (Enter), until the next step
    this.ctx = canvas.getContext('2d');
    this.images = {};
    this.world = null;
    this.level = null;
    this.running = false;
    this.hops = [];
    this.ghost = null; // a replay walking: { from, steps, t0 } (see walkGhost)
    this.fx = [];
    this.fading = new Map(); // gate id -> when it began to open
    this.doorInfo = () => null;
    // Whether the ways on show their notes. Off, each way on is a plain marker
    // and only the note you stand on is named: the rest is worked out, or
    // heard, from it. Set by whoever knows the place and the player's choice.
    this.names = true;
    // Screen space taken by panels over the canvas, in CSS pixels: speech
    // bubbles keep clear of it. Set by whoever lays out the page.
    this.cover = () => ({ left: 0 });
    this.last = 0;
    this.now = 0;
    this._loop = (ms) => {
      if (!this.running) return;
      this.frame(ms);
      requestAnimationFrame(this._loop);
    };
  }

  // project: from ldtk.js. base: the URL the tileset paths are relative to.
  async load(project, base) {
    this.project = project;
    const sets = Object.values(project.tilesets);
    const imgs = await Promise.all(sets.map((t) => loadImage(new URL(t.rel, base).href)));
    sets.forEach((t, i) => (this.images[t.uid] = { img: imgs[i], cols: t.cols, name: t.name }));
    this.town = sets.find((t) => t.name === 'Town')?.uid ?? sets[0].uid;
    this.dungeon = sets.find((t) => t.name === 'Dungeon')?.uid ?? this.town;
  }

  setWorld(world, level) {
    this.world = world;
    this.level = level;
    this.ghost = null;
    this.hops = [];
    this.fx = [];
    this.fading.clear();
    const here = world.here;
    this.pos = { x: here.cx, y: here.cy };
    this.cam = { x: here.cx, y: here.cy };
    this.face = 1;
    this.fog = new Float32Array(level.w * level.h).fill(1);
    this._fogTarget();
    this.fog.set(this.target);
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

  // Finish every animation at once. For tests, and for a tab in the background.
  settle() {
    const here = this.world.here;
    this.hops = [];
    this.fx = [];
    this.fading.clear();
    this.pos = { x: here.cx, y: here.cy };
    this.cam = { x: here.cx, y: here.cy };
    this.fog.set(this.target);
    this.frame(this.now + 16);
  }

  // Say again what the speaker beside the player said before.
  rereadHere() {
    const talk = this.world?.talk();
    if (!talk) return false;
    this.reread.add(talk.kind === 'thing' && this.world.done.has(talk.from) ? `${talk.from}:done` : talk.from);
    return true;
  }

  play(events) {
    const nodes = this.world.map.nodes;
    for (const e of events) {
      if (e.type === 'step') {
        this.reread.clear();
        this.hops.push({ from: nodes.get(e.from), to: nodes.get(e.to), leap: !!e.leap, t0: null });
        this._fogTarget();
      } else if (e.type === 'bump') {
        this.fx.push({ kind: 'shake', t0: this.now, dur: 260 });
        this.fx.push({ kind: 'emote', text: '?', t0: this.now, dur: 620 });
      } else if (e.type === 'blocked') {
        const g = nodes.get(e.gate);
        this.fx.push({ kind: 'lunge', dx: g.cx - this.world.here.cx, dy: g.cy - this.world.here.cy, t0: this.now, dur: 240 });
        this.fx.push({ kind: 'rattle', gate: g.id, t0: this.now, dur: 320 });
      } else if (e.type === 'wrong-way') {
        // The right note in the wrong octave: a nudge the way the key lies.
        const n = nodes.get(e.node);
        this.fx.push({ kind: 'lunge', dx: (n.cx - this.world.here.cx) * 0.4, dy: (n.cy - this.world.here.cy) * 0.4, t0: this.now, dur: 240 });
        this.fx.push({ kind: 'emote', text: e.up ? '↑ higher' : '↓ lower', t0: this.now, dur: 900 });
      } else if (e.type === 'play-to-leap') {
        // Arrows walk the land; a leap is played: the stone's name over the player.
        this.fx.push({ kind: 'emote', text: `♪ ${nodes.get(e.node).name}`, t0: this.now, dur: 1100 });
      } else if (e.type === 'unlearned') {
        this.fx.push({ kind: 'shake', t0: this.now, dur: 260 });
        this.fx.push({ kind: 'emote', text: '…', t0: this.now, dur: 700 });
      } else if (e.type === 'reset') {
        this.fx.push({ kind: 'ring', x: this.world.here.cx, y: this.world.here.cy, hue: HUES[this.world.here.degree], t0: this.now, dur: 520 });
        this.fx.push({ kind: 'emote', text: e.midi > e.from ? '8va ↑' : '8va ↓', t0: this.now, dur: 700 });
      } else if (e.type === 'learn') {
        for (let i = 0; i < 16; i++) this.fx.push({ kind: 'spark', x: this.world.here.cx, y: this.world.here.cy, a: (i / 16) * Math.PI * 2, t0: this.now, dur: 900 });
      } else if (e.type === 'ring') {
        this.fx.push({ kind: 'ring', x: this.world.here.cx, y: this.world.here.cy, hue: HUES[this.world.here.degree], t0: this.now, dur: 520 });
      } else if (e.type === 'chord') {
        // A chord heard beside a thing: its numeral over the player.
        this.fx.push({ kind: 'emote', text: e.chord, t0: this.now, dur: 900 });
      } else if (e.type === 'cast') {
        const t = this.world.map.things.find((x) => x.id === e.thing);
        this.fading.set(t.id, this.now);
        this.fx.push({ kind: 'ring', x: t.cx, y: t.cy, hue: 48, t0: this.now, dur: 700 });
        for (let i = 0; i < 14; i++) this.fx.push({ kind: 'spark', x: t.cx, y: t.cy, a: (i / 14) * Math.PI * 2, t0: this.now, dur: 800 });
      } else if (e.type === 'open') {
        const g = nodes.get(e.gate);
        this.fading.set(g.id, this.now);
        for (let i = 0; i < 12; i++) this.fx.push({ kind: 'spark', x: g.cx, y: g.cy, a: (i / 12) * Math.PI * 2, t0: this.now, dur: 700 });
      }
    }
  }

  _fogTarget() {
    const { w, h } = this.level;
    const seen = this.world.seen();
    const t = new Float32Array(w * h).fill(1);
    for (const key of seen) {
      const [x, y] = key.split(',').map(Number);
      if (x >= 0 && y >= 0 && x < w && y < h) t[x + y * w] = 0;
    }
    // A soft edge: one ring of half fog round what has been seen.
    const soft = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (t[x + y * w] === 0) continue;
        let near = false;
        for (let dy = -1; dy <= 1 && !near; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx >= 0 && ny >= 0 && nx < w && ny < h && t[nx + ny * w] === 0) near = true;
          }
        }
        if (near) soft.push(x + y * w);
      }
    }
    for (const i of soft) t[i] = 0.55;
    this.target = t;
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
    const zoom = clamp(Math.floor(Math.min(cw / dpr / (TILE * 16), ch / dpr / (TILE * 10.5))), 2, 5);
    this.S = Math.max(2, Math.round(zoom * dpr));
    this.dpr = dpr;
  }

  // Where a cell's top-left corner falls on the canvas.
  _at(cx, cy) {
    const T = TILE * this.S;
    return [Math.round((cx - this.cam.x - 0.5) * T + this.canvas.width / 2), Math.round((cy - this.cam.y - 0.5) * T + this.canvas.height * 0.44)];
  }

  _tile(ts, t, cx, cy, { ox = 0, oy = 0, flip = false, alpha = 1, sx = 1, sy = 1 } = {}) {
    const { img, cols } = this.images[ts];
    const T = TILE * this.S;
    const [x, y] = this._at(cx, cy);
    const ctx = this.ctx;
    ctx.globalAlpha = alpha;
    if (flip || sx !== 1 || sy !== 1) {
      ctx.save();
      ctx.translate(x + ox + T / 2, y + oy + T);
      ctx.scale(flip ? -sx : sx, sy);
      ctx.drawImage(img, (t % cols) * TILE, Math.floor(t / cols) * TILE, TILE, TILE, -T / 2, -T, T, T);
      ctx.restore();
    } else {
      ctx.drawImage(img, (t % cols) * TILE, Math.floor(t / cols) * TILE, TILE, TILE, x + ox, y + oy, T, T);
    }
    ctx.globalAlpha = 1;
  }

  _pill(text, cx, cy, { bg = '#fffdf6', fg = '#1d2a24', scale = 1, oy = 0, border = null } = {}) {
    const ctx = this.ctx;
    const T = TILE * this.S;
    const [x, y] = this._at(cx, cy);
    const size = Math.round(T * 0.4 * scale);
    ctx.font = `700 ${size}px system-ui, sans-serif`;
    const w = Math.max(ctx.measureText(text).width + size * 0.8, size * 1.5);
    const h = size * 1.45;
    const px = x + T / 2 - w / 2;
    const py = y + T / 2 - h / 2 + oy;
    ctx.beginPath();
    ctx.roundRect(px, py, w, h, h / 2);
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
    ctx.fillText(text, x + T / 2, py + h / 2 + size * 0.04);
  }

  // A speech bubble over a cell, kept inside the canvas. `avoid` lists cells
  // it should not cover (the player and the stones to play next): of the
  // places it could go, above or below the speaker, centred or to one side,
  // it takes the one that covers least of them.
  _bubble(text, cx, cy, below = false, avoid = []) {
    const ctx = this.ctx;
    const T = TILE * this.S;
    const [x, y] = this._at(cx, cy);
    const size = Math.round(clamp(T * 0.24, 13 * this.dpr, 17 * this.dpr));
    ctx.font = `500 ${size}px system-ui, sans-serif`;
    const maxW = Math.min(this.canvas.width - 24 * this.dpr, size * 19);
    const lines = [];
    let line = '';
    for (const word of text.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width > maxW && line) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
    const pad = size * 0.7;
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + pad * 2;
    const h = lines.length * size * 1.32 + pad * 1.6;
    const tipX = x + T / 2;
    const tail = size * 0.6;
    const cells = avoid.map((c) => this._at(c.cx, c.cy));
    const covered = (bx, by) =>
      cells.reduce((sum, [ax, ay]) => sum + Math.max(0, Math.min(bx + w, ax + T) - Math.max(bx, ax)) * Math.max(0, Math.min(by + h, ay + T) - Math.max(by, ay)), 0);
    // Keep clear of a panel on the left, unless that leaves no room.
    const panel = this.cover().left * this.dpr;
    const minX = this.canvas.width - panel - 16 * this.dpr >= w ? panel + 8 * this.dpr : 8 * this.dpr;
    let best = null;
    for (const side of [below, !below]) {
      const tipY = side ? y + T * 1.08 : y - T * 0.08;
      // Keep clear of the top bar and of the piano along the bottom.
      const by = clamp(side ? tipY + tail : tipY - tail - h, 8 * this.dpr, this.canvas.height - h - 150 * this.dpr);
      for (const left of [tipX - w / 2, tipX - size * 1.2, tipX - w + size * 1.2]) {
        const bx = clamp(left, minX, this.canvas.width - w - 8 * this.dpr);
        const cost = covered(bx, by);
        if (!best || cost < best.cost - 1) best = { bx, by, side, tipY, cost };
      }
    }
    const { bx, by } = best;
    below = best.side;
    const edge = below ? by : by + h; // the side the tail hangs from
    const out = below ? -1 : 1;
    ctx.fillStyle = '#fffdf6';
    ctx.strokeStyle = '#1d2a24';
    ctx.lineWidth = Math.max(2, this.S * 0.5);
    ctx.beginPath();
    ctx.roundRect(bx, by, w, h, size * 0.6);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(tipX - size * 0.5, edge - out);
    ctx.lineTo(tipX, edge + out * tail);
    ctx.lineTo(tipX + size * 0.5, edge - out);
    ctx.fill();
    ctx.stroke();
    ctx.fillRect(tipX - size * 0.5 + ctx.lineWidth / 2, edge - ctx.lineWidth * (below ? 0.5 : 1), size - ctx.lineWidth, ctx.lineWidth * 1.5);
    ctx.fillStyle = '#1d2a24';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    lines.forEach((l, i) => ctx.fillText(l, bx + pad, by + pad * 0.8 + i * size * 1.32));
  }

  // Walk a ghost along a replayed take: steps from tune.js's retrace, `t0`
  // the page time (ms) the take's start falls on.
  walkGhost(trace, t0) {
    const nodes = this.world.map.nodes;
    this.ghost = {
      from: nodes.get(trace.from),
      steps: trace.steps.map((s) => ({ ...s, a: nodes.get(s.from), b: nodes.get(s.to) })),
      t0,
      face: 1,
      landed: -1,
    };
  }

  stopGhost() {
    this.ghost = null;
  }

  // Where the ghost is at page time `ms`: hopping for the first moments of
  // each step, as the player does.
  _ghostAt(ms) {
    const g = this.ghost;
    const t = ms - g.t0;
    let i = -1;
    while (i + 1 < g.steps.length && g.steps[i + 1].at <= t) i++;
    if (i < 0) return { x: g.from.cx, y: g.from.cy, lift: 0, face: g.face };
    const s = g.steps[i];
    const dur = s.leap ? 340 : 170;
    const p = clamp((t - s.at) / dur, 0, 1);
    const q = ease(p);
    if (s.b.cx !== s.a.cx) g.face = s.b.cx > s.a.cx ? 1 : -1;
    let landed = null;
    if (p >= 1 && g.landed < i) {
      g.landed = i;
      landed = s.b;
    }
    const water = s.a.ground === 'water' && s.b.ground === 'water';
    return {
      x: s.a.cx + (s.b.cx - s.a.cx) * q,
      y: s.a.cy + (s.b.cy - s.a.cy) * q,
      lift: water ? 0 : Math.sin(Math.PI * p) * (s.leap ? 0.85 : 0.34),
      face: g.face,
      landed,
    };
  }

  frame(ms) {
    if (!this.world || !this.level) return;
    const dt = this.last ? Math.min(100, ms - this.last) : 16;
    this.last = ms;
    this.now = ms;
    this._size();
    const { ctx, canvas, world, level } = this;
    const T = TILE * this.S;
    const map = world.map;
    ctx.imageSmoothingEnabled = false;

    // ── move things along ──
    let squash = 0;
    let lift = 0;
    const hop = this.hops[0];
    if (hop) {
      if (hop.t0 === null) hop.t0 = ms;
      // A leap takes twice as long and rises about a tile.
      const dur = (this.hops.length > 2 ? 90 : 170) * (hop.leap ? 2 : 1);
      const p = clamp((ms - hop.t0) / dur, 0, 1);
      const q = ease(p);
      this.pos = { x: hop.from.cx + (hop.to.cx - hop.from.cx) * q, y: hop.from.cy + (hop.to.cy - hop.from.cy) * q };
      // Afloat from one water stone to the next, the boat glides: no hop.
      const rowing = hop.from.ground === 'water' && hop.to.ground === 'water';
      lift = rowing ? 0 : Math.sin(Math.PI * p) * (hop.leap ? 0.85 : 0.34);
      if (hop.to.cx !== hop.from.cx) this.face = hop.to.cx > hop.from.cx ? 1 : -1;
      // Passing over water, the leap's shadow stirs it.
      if (hop.leap && p >= 0.5 && !hop.splashed) {
        hop.splashed = true;
        const mx = (hop.from.cx + hop.to.cx) / 2;
        const my = (hop.from.cy + hop.to.cy) / 2;
        if (level.water?.has(`${mx},${my}`)) {
          this.fx.push({ kind: 'ripple', x: mx, y: my, t0: ms, dur: 700 });
          this.fx.push({ kind: 'ripple', x: mx, y: my, t0: ms + 160, dur: 700 });
        }
      }
      if (p >= 1) {
        this.hops.shift();
        this.pos = { x: hop.to.cx, y: hop.to.cy };
        this.fx.push({ kind: 'ring', x: hop.to.cx, y: hop.to.cy, hue: HUES[hop.to.degree], t0: ms, dur: 520 });
        this.fx.push({ kind: 'land', t0: ms, dur: hop.leap ? 200 : 150, amt: hop.leap ? 0.24 : 0.16 });
      }
    }
    this.fx = this.fx.filter((f) => ms - f.t0 < f.dur);
    let ox = 0;
    let oy = 0;
    for (const f of this.fx) {
      const p = (ms - f.t0) / f.dur;
      if (f.kind === 'shake') ox += Math.sin(p * Math.PI * 6) * (1 - p) * T * 0.09;
      if (f.kind === 'lunge') {
        ox += f.dx * Math.sin(p * Math.PI) * T * 0.3;
        oy += f.dy * Math.sin(p * Math.PI) * T * 0.3;
      }
      if (f.kind === 'land') squash = Math.sin(p * Math.PI) * f.amt;
    }
    const ghost = this.ghost ? this._ghostAt(ms) : null;
    // While a replay walks, the camera follows the ghost; the player's own
    // steps bring it back.
    const focus = ghost && !this.hops.length ? ghost : this.pos;
    const k = 1 - Math.exp(-dt / 140);
    this.cam.x += (focus.x - this.cam.x) * k;
    this.cam.y += (focus.y - this.cam.y) * k;
    const fk = Math.min(1, dt / 520);
    for (let i = 0; i < this.fog.length; i++) {
      const d = this.target[i] - this.fog[i];
      if (d) this.fog[i] += Math.abs(d) <= fk ? d : Math.sign(d) * fk;
    }

    // ── draw ──
    ctx.fillStyle = `rgb(${FOG})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const [x0, y0] = this._at(0, 0);
    const first = { x: Math.max(0, Math.floor(-x0 / T)), y: Math.max(0, Math.floor(-y0 / T)) };
    const lastCell = { x: Math.min(level.w - 1, Math.floor((canvas.width - x0) / T)), y: Math.min(level.h - 1, Math.floor((canvas.height - y0) / T)) };
    const inView = (cx, cy) => cx >= first.x && cy >= first.y && cx <= lastCell.x && cy <= lastCell.y;
    // The water lies on the ground and under the props.
    const under = Math.max(0, level.layers.findIndex((l) => l.name === 'Ground'));
    if (!level.layers.length) this._water(ms, x0, y0, first, lastCell);
    level.layers.forEach((layer, i) => {
      const set = this.images[layer.ts];
      if (set) {
        for (const t of layer.tiles) {
          const cx = t.x / TILE;
          const cy = t.y / TILE;
          if (!inView(Math.floor(cx), Math.floor(cy))) continue;
          ctx.drawImage(set.img, t.sx, t.sy, TILE, TILE, x0 + Math.round(cx * T), y0 + Math.round(cy * T), T, T);
        }
      }
      if (i === under) this._water(ms, x0, y0, first, lastCell);
    });

    const fogAt = (n) => this.fog[n.cx + n.cy * level.w] ?? 1;
    for (const n of map.nodes.values()) {
      if (!inView(n.cx, n.cy)) continue;
      // Open ground is its own stone: grass or water is drawn already.
      if (!n.id.startsWith('cell:')) this._tile(this.town, STONE_TILE, n.cx, n.cy);
      if (n.hidden && !world.visited.has(n.id)) this._mist(n, ms);
      if (n.kind === 'gate') {
        const began = this.fading.get(n.id);
        const shut = !world.isOpen(n);
        const alpha = shut ? 1 : began !== undefined ? 1 - clamp((ms - began) / 450, 0, 1) : 0;
        if (alpha > 0) {
          const along = n.next.every((x) => x.dir === 'e' || x.dir === 'w');
          const rattle = this.fx.find((f) => f.kind === 'rattle' && f.gate === n.id);
          const rx = rattle ? Math.sin(((ms - rattle.t0) / rattle.dur) * Math.PI * 8) * T * 0.05 : 0;
          this._tile(this.town, along ? FENCE_ALONG : FENCE_ACROSS, n.cx, n.cy, { ox: rx, alpha });
        } else if (began !== undefined) {
          this.fading.delete(n.id);
        }
      }
    }
    for (const t of map.talkers) {
      if (!inView(t.cx, t.cy)) continue;
      if (t.kind === 'sign') this._tile(this.town, SIGN_TILE, t.cx, t.cy);
      else this._tile(this.dungeon, t.tile ?? 85, t.cx, t.cy, { oy: Math.round(Math.sin(ms / 420 + t.cx) * 0.5 + 0.5) * -this.S });
    }
    for (const t of map.things ?? []) if (inView(t.cx, t.cy)) this._thing(t, ms);

    // Fog over everything not yet seen.
    for (let cy = first.y; cy <= lastCell.y; cy++) {
      for (let cx = first.x; cx <= lastCell.x; cx++) {
        const a = this.fog[cx + cy * level.w];
        if (a <= 0.01) continue;
        ctx.fillStyle = `rgba(${FOG},${(a * 0.94).toFixed(3)})`;
        ctx.fillRect(x0 + cx * T, y0 + cy * T, T, T);
      }
    }

    // Names over the doors that have been seen, and what each gate wants.
    for (const n of map.nodes.values()) {
      if (!inView(n.cx, n.cy) || fogAt(n) > 0.3) continue;
      if (n.kind === 'door') {
        const info = this.doorInfo(n);
        // Just above the door's stone, so it is plain which stone opens the game.
        if (info) this._pill(info.won ? `${info.title} ★` : `▾ ${info.title}`, n.cx, n.cy, { scale: 0.62, bg: 'rgba(24,36,30,0.86)', fg: info.won ? '#ffd86b' : '#fffdf6', oy: -T * 0.95 });
      }
      if (n.kind === 'gate' && !world.isOpen(n)) {
        const text = n.opens === 'chord' ? n.numeral : `★ ${n.needs}`;
        this._pill(text, n.cx, n.cy, { scale: 0.8, bg: '#b3402e', fg: '#fff', oy: -T * 0.62 });
      }
      // On the exit stone itself; below it while its note is shown as a way on.
      if (n.kind === 'exit') {
        const next = world.options().some((o) => o.node.id === n.id) && !this.hops.length;
        this._pill(`to ${n.to.split(':')[0]}`, n.cx, n.cy, { scale: 0.6, bg: 'rgba(24,36,30,0.86)', fg: '#9fdcff', oy: next ? T * 0.72 : 0 });
      }
    }

    // The ways on from here, each named by the note that takes you there.
    // A leap gets a faint dotted arc to show it is a jump, not a walk.
    if (!this.hops.length) {
      for (const o of world.options()) if (o.leap && !o.shut) this._leapArc(world.here, o.node, ms);
      for (const o of world.options()) {
        if (o.shut) continue;
        const bob = Math.round(Math.sin(ms / 300 + o.node.cx + o.node.cy) * this.S * 0.6);
        if (!this.names) this._marker(o.node, bob);
        else if (o.known) this._pill(o.node.name, o.node.cx, o.node.cy, { oy: bob, border: `hsl(${HUES[o.node.degree]} 80% 55%)` });
        else this._pill('?', o.node.cx, o.node.cy, { oy: bob, bg: '#dfe6ea', fg: '#5b6b72' });
      }
    }

    for (const f of this.fx) {
      const p = (ms - f.t0) / f.dur;
      if (p < 0) continue;
      if (f.kind === 'ripple') {
        const [x, y] = this._at(f.x, f.y);
        ctx.strokeStyle = `rgba(200,240,255,${(0.9 * (1 - p)).toFixed(3)})`;
        ctx.lineWidth = this.S * (1.4 - p * 0.6);
        ctx.beginPath();
        ctx.ellipse(x + T / 2, y + T / 2, T * (0.12 + p * 0.38), T * (0.06 + p * 0.22), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (f.kind === 'ring') {
        const [x, y] = this._at(f.x, f.y);
        ctx.strokeStyle = `hsla(${f.hue} 90% 68% / ${(1 - p).toFixed(3)})`;
        ctx.lineWidth = this.S * (1.6 - p);
        ctx.beginPath();
        ctx.ellipse(x + T / 2, y + T * 0.62, T * (0.3 + p * 0.55), T * (0.2 + p * 0.36), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (f.kind === 'spark') {
        const [x, y] = this._at(f.x, f.y);
        const r = T * (0.2 + p * 0.9);
        ctx.fillStyle = `rgba(255,226,130,${(1 - p).toFixed(3)})`;
        const s = this.S * 1.5;
        ctx.fillRect(Math.round(x + T / 2 + Math.cos(f.a) * r - s / 2), Math.round(y + T / 2 + Math.sin(f.a) * r - s / 2), s, s);
      }
    }

    // A replay's ghost: the player as they were, faint, walking the take.
    if (ghost) {
      this._tile(this.dungeon, PLAYER_TILE, ghost.x, ghost.y, { ox, oy: oy - ghost.lift * T - T * 0.12, flip: ghost.face < 0, alpha: 0.45 });
      if (ghost.landed) this.fx.push({ kind: 'ring', x: ghost.x, y: ghost.y, hue: HUES[ghost.landed.degree], t0: ms, dur: 520 });
    }

    // The player: a shadow that shrinks as they leave the ground, or a boat
    // under them on the water.
    const [px, py] = this._at(this.pos.x, this.pos.y);
    const afloat = (hop ? (hop.from.ground === 'water' && hop.to.ground === 'water') || (lift < 0.05 && hop.to.ground === 'water') : world.here.ground === 'water');
    if (!afloat) {
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath();
      const high = Math.min(lift, 0.6); // a leap's shadow stops shrinking at a hop's height and a half
      ctx.ellipse(px + T / 2 + ox, py + T * 0.9 + oy, T * (0.3 - high * 0.3), T * (0.11 - high * 0.1), 0, 0, Math.PI * 2);
      ctx.fill();
    }
    const idle = this.hops.length ? 0 : Math.round(Math.sin(ms / 380) * 0.5 + 0.5) * -this.S;
    this._tile(this.dungeon, PLAYER_TILE, this.pos.x, this.pos.y, { ox, oy: oy + idle - lift * T - T * 0.12, flip: this.face < 0, sx: 1 + squash, sy: 1 - squash });
    // With the names off, the one note named is the one you stand on, at your feet.
    if (!this.names && !this.hops.length) {
      const here = world.here;
      this._pill(here.name, this.pos.x, this.pos.y, { scale: 0.62, oy: T * 0.62, bg: '#1d2a24', fg: '#fff', border: `hsl(${HUES[here.degree]} 80% 55%)` });
    }
    // The boat's hull goes over the player's legs, so they sit in it.
    if (afloat) this._boat(px + ox, py + oy, ms);
    const emote = this.fx.findLast((f) => f.kind === 'emote');
    // Up and to the right, on a diagonal, where no way on is ever named.
    if (emote) this._pill(emote.text, this.pos.x + 0.95, this.pos.y, { scale: 0.75, oy: -T * (0.9 + ((ms - emote.t0) / emote.dur) * 0.15), bg: '#1d2a24', fg: '#fff' });

    // Whoever is speaking.
    if (!this.hops.length) {
      const talk = world.talk();
      if (talk) {
        const from = map.nodes.get(talk.from) ?? [...map.talkers, ...(map.things ?? [])].find((t) => t.id === talk.from);
        // A speaker to the south talks from below, so the bubble never covers the player.
        const below = from.cy > world.here.cy;
        // Keep clear of the player, the ways on, and the names over doors.
        const doors = [...map.nodes.values()].filter((n) => n.kind === 'door' && inView(n.cx, n.cy)).map((n) => ({ cx: n.cx, cy: n.cy - 1 }));
        const avoid = [world.here, ...world.options().map((o) => o.node), ...doors];
        // Words read on an earlier visit are not said again: a small mark stays.
        // Enter or Space reads them again, until the player moves on.
        const key = talk.kind === 'thing' && world.done.has(talk.from) ? `${talk.from}:done` : talk.from;
        if (talk.kind !== 'gate' && this.isRead?.(key) && !this.reread.has(key)) this._pill('… ⏎', from.cx, from.cy, { scale: 0.6, oy: -T * 0.7, bg: '#fffdf6', fg: '#1d2a24' });
        else {
          this._bubble(talk.text, from.cx, from.cy - (talk.kind === 'gate' && !below ? 0.75 : 0), below, avoid);
          this.onRead?.(key);
        }
      }
    }
  }

  // The pond: water on the cells of level.water, a sandy bank and a dark lip
  // where it meets the land, ripples drifting across and the odd glint. All
  // on the art's pixel grid, as pond.js draws its water.
  _water(ms, x0, y0, first, last) {
    const water = this.level.water;
    if (!water?.size) return;
    const ctx = this.ctx;
    const S = this.S;
    const T = TILE * S;
    const wet = (x, y) => water.has(`${x},${y}`);
    const cells = [];
    for (const key of water) {
      const [cx, cy] = key.split(',').map(Number);
      if (cx >= first.x - 1 && cy >= first.y - 1 && cx <= last.x + 1 && cy <= last.y + 1) cells.push([cx, cy]);
    }
    if (!cells.length) return;
    const sand = 2 * S;
    const at = (cx, cy) => [x0 + cx * T, y0 + cy * T];

    ctx.fillStyle = WATER;
    for (const [cx, cy] of cells) ctx.fillRect(...at(cx, cy), T, T);

    // Ripples and glints, kept off the banks.
    ctx.save();
    ctx.beginPath();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [cx, cy] of cells) {
      const [x, y] = at(cx, cy);
      const l = wet(cx - 1, cy) ? 0 : sand + S;
      const r = wet(cx + 1, cy) ? 0 : sand + S;
      const t = wet(cx, cy - 1) ? 0 : sand + S;
      const b = wet(cx, cy + 1) ? 0 : sand + S;
      ctx.rect(x + l, y + t, T - l - r, T - t - b);
      minX = Math.min(minX, cx);
      minY = Math.min(minY, cy);
      maxX = Math.max(maxX, cx);
      maxY = Math.max(maxY, cy);
    }
    ctx.clip();
    const [bx, by] = at(minX, minY);
    const bw = (maxX - minX + 1) * TILE; // in art pixels
    const bh = (maxY - minY + 1) * TILE;
    ctx.fillStyle = RIPPLE;
    const count = Math.ceil(bw * bh / 90);
    for (let i = 0; i < count; i++) {
      const u = Math.floor(((i * 37 + ms * 0.006 * (1 + (i % 3))) % (bw + 8)) - 4);
      const v = (i * 53 + 3) % bh;
      ctx.fillRect(bx + u * S, by + v * S, S * (3 + (i % 3)), S);
    }
    for (const [cx, cy] of cells) {
      const h = ((cx * 73856093) ^ (cy * 19349663)) >>> 0;
      if (Math.sin(ms / 650 + (h % 628) / 100) < 0.93) continue;
      const [x, y] = at(cx, cy);
      ctx.fillStyle = '#e8f8ff';
      ctx.fillRect(x + (4 + (h % 8)) * S, y + (4 + ((h >> 5) % 8)) * S, S, S);
    }
    ctx.restore();

    // The banks: lips first, then sand over them, so corners come out clean.
    for (const pass of [0, 1]) {
      ctx.fillStyle = pass ? SAND : LIP;
      const d = pass ? sand : sand + S;
      for (const [cx, cy] of cells) {
        const [x, y] = at(cx, cy);
        const n = !wet(cx, cy - 1);
        const s = !wet(cx, cy + 1);
        const w = !wet(cx - 1, cy);
        const e = !wet(cx + 1, cy);
        if (n) ctx.fillRect(x, y, T, d);
        if (s) ctx.fillRect(x, y + T - d, T, d);
        if (w) ctx.fillRect(x, y, d, T);
        if (e) ctx.fillRect(x + T - d, y, d, T);
        // Inside corners, where land touches only diagonally.
        if (!n && !w && !wet(cx - 1, cy - 1)) ctx.fillRect(x, y, d, d);
        if (!n && !e && !wet(cx + 1, cy - 1)) ctx.fillRect(x + T - d, y, d, d);
        if (!s && !w && !wet(cx - 1, cy + 1)) ctx.fillRect(x, y + T - d, d, d);
        if (!s && !e && !wet(cx + 1, cy + 1)) ctx.fillRect(x + T - d, y + T - d, d, d);
      }
    }
  }

  // A quiet dotted arc from the player to a stone a leap away, bowed to one
  // side, its dots drifting toward the stone.
  _leapArc(from, to, ms) {
    const ctx = this.ctx;
    const S = this.S;
    const T = TILE * S;
    const [ax, ay] = this._at(from.cx, from.cy);
    const [bx, by] = this._at(to.cx, to.cy);
    const x1 = ax + T / 2;
    const y1 = ay + T / 2;
    const x2 = bx + T / 2;
    const y2 = by + T / 2;
    // Bowed sideways, as a leap north or south would be a straight line.
    const bow = T * 0.6;
    const dots = 9;
    const drift = (ms / 1400) % 1;
    const s = Math.max(2, Math.round(S * 1.5));
    for (let i = 0; i < dots; i++) {
      const t = 0.08 + ((i + drift) / dots) * 0.84;
      const x = x1 + (x2 - x1) * t + Math.sin(Math.PI * t) * bow;
      const y = y1 + (y2 - y1) * t;
      const fade = Math.min(1, 2.5 * Math.sin(Math.PI * ((t - 0.08) / 0.84)));
      ctx.fillStyle = `rgba(13,24,20,${(0.3 * fade).toFixed(3)})`;
      ctx.fillRect(Math.round(x - s / 2), Math.round(y - s / 2) + S, s, s);
      ctx.fillStyle = `rgba(255,253,246,${(0.9 * fade).toFixed(3)})`;
      ctx.fillRect(Math.round(x - s / 2), Math.round(y - s / 2), s, s);
    }
  }

  // A thing a spell answers: its tile from the dungeon sheet if it has one,
  // otherwise a small glowing mote. Done, it fades away (gone), takes its
  // done tile, or glows bright.
  _thing(t, ms) {
    const done = this.world.done.has(t.id);
    const began = this.fading.get(t.id);
    const p = began !== undefined ? clamp((ms - began) / 600, 0, 1) : 1;
    if (began !== undefined && p >= 1) this.fading.delete(t.id);
    const alpha = done && t.gone ? 1 - p : 1;
    if (alpha <= 0) return;
    const tile = done && !t.gone ? t.doneTile ?? t.tile : t.tile;
    if (tile != null) {
      this._tile(this.dungeon, tile, t.cx, t.cy, { alpha, oy: Math.round(Math.sin(ms / 300 + t.cy) * 0.5 + 0.5) * -this.S });
      return;
    }
    const ctx = this.ctx;
    const T = TILE * this.S;
    const [x, y] = this._at(t.cx, t.cy);
    const lit = done && !t.gone;
    // A mote that drifts and pulses; lit, it is warm and bright.
    const dx = Math.sin(ms / 520 + t.cx) * T * 0.12;
    const dy = Math.cos(ms / 410 + t.cy) * T * 0.08;
    const glow = lit ? 0.6 : 0.4 + 0.08 * Math.sin(ms / 260 + t.cx);
    const g = ctx.createRadialGradient(x + T / 2 + dx, y + T / 2 + dy, 0, x + T / 2 + dx, y + T / 2 + dy, T * glow);
    g.addColorStop(0, `rgba(255,236,150,${(0.95 * alpha).toFixed(3)})`);
    g.addColorStop(1, 'rgba(255,200,90,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - T / 2, y - T / 2, T * 2, T * 2);
    const s = Math.max(3, Math.round(this.S * (lit ? 2.6 : 2.2)));
    ctx.globalAlpha = alpha;
    ctx.fillStyle = lit ? '#fff6c8' : '#3b2a12';
    ctx.fillRect(Math.round(x + T / 2 + dx - s / 2), Math.round(y + T / 2 + dy - s / 2), s, s);
    ctx.globalAlpha = 1;
  }

  // A little rowing boat, at the top-left corner of the player's cell.
  _boat(x, y, ms) {
    const ctx = this.ctx;
    const S = this.S;
    const T = TILE * S;
    const rock = Math.round(Math.sin(ms / 500) * S * 0.5);
    const top = y + T * 0.58 + rock;
    const l = x - S * 3;
    const r = x + T + S * 3;
    ctx.fillStyle = RIPPLE;
    ctx.fillRect(l - S * 2, top + S * 6, r - l + S * 4, S);
    ctx.fillStyle = '#5a3a22';
    ctx.beginPath();
    ctx.moveTo(l, top);
    ctx.lineTo(r, top);
    ctx.lineTo(r - S * 3, top + S * 6);
    ctx.lineTo(l + S * 3, top + S * 6);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#a8703f';
    ctx.fillRect(l, top, r - l, S * 2);
    ctx.fillStyle = '#3c2616';
    ctx.fillRect(l + S, top + S * 3, r - l - S * 2, S);
  }

  // A way on without its note: a small ring on the stone, the same for every
  // stone, so it says where you can go and nothing of what to play.
  _marker(n, bob) {
    const ctx = this.ctx;
    const T = TILE * this.S;
    const [x, y] = this._at(n.cx, n.cy);
    const r = T * 0.17;
    ctx.beginPath();
    ctx.arc(x + T / 2, y + T / 2 + bob, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(29,42,36,0.55)';
    ctx.fill();
    ctx.lineWidth = Math.max(2, this.S * 0.7);
    ctx.strokeStyle = '#fffdf6';
    ctx.stroke();
  }

  _mist(n, ms) {
    const ctx = this.ctx;
    const T = TILE * this.S;
    const [x, y] = this._at(n.cx, n.cy);
    for (let i = 0; i < 3; i++) {
      const a = ms / 900 + i * 2.1 + n.cx;
      ctx.fillStyle = 'rgba(236,244,248,0.42)';
      ctx.beginPath();
      ctx.ellipse(x + T / 2 + Math.cos(a) * T * 0.16, y + T / 2 + Math.sin(a * 1.3) * T * 0.1, T * 0.36, T * 0.24, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
