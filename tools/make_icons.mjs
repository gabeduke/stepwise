// Draws the app icons from the village's player sprite, scaled up in whole
// pixels so it stays crisp: node tools/make_icons.mjs
//
// Writes icons/icon-192.png, icon-512.png, maskable-512.png and
// apple-touch-icon.png. Plain Node: a small PNG reader and writer, no packages.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { inflateSync, deflateSync } from 'node:zlib';

const root = new URL('../', import.meta.url);
const TILE = 16;
const PLAYER = 84; // dungeon.png, as drawn in the village

// ── PNG in (8-bit, palette or RGB(A), not interlaced) ──
function readPng(buf) {
  let pos = 8;
  let w, h, depth, type, palette, alpha;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const kind = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      depth = data[8];
      type = data[9];
      if (data[12]) throw new Error('interlaced PNGs are not read here');
    } else if (kind === 'PLTE') palette = data;
    else if (kind === 'tRNS') alpha = data;
    else if (kind === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  if (depth !== 8) throw new Error(`bit depth ${depth} is not read here`);
  const channels = { 3: 1, 2: 3, 6: 4, 0: 1, 4: 2 }[type];
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * channels;
  const px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= channels ? px[y * stride + x - channels] : 0;
      const b = y ? px[(y - 1) * stride + x] : 0;
      const c = x >= channels && y ? px[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c;
      const pr = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      px[y * stride + x] = (v + [0, a, b, (a + b) >> 1, pr][f]) & 255;
    }
  }
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    if (type === 3) {
      const k = px[i];
      rgba.set([palette[k * 3], palette[k * 3 + 1], palette[k * 3 + 2], alpha && k < alpha.length ? alpha[k] : 255], i * 4);
    } else if (type === 2 || type === 6) {
      rgba.set([px[i * channels], px[i * channels + 1], px[i * channels + 2], type === 6 ? px[i * channels + 3] : 255], i * 4);
    } else {
      const g = px[i * channels];
      rgba.set([g, g, g, type === 4 ? px[i * channels + 1] : 255], i * 4);
    }
  }
  return { w, h, rgba };
}

// ── PNG out (RGBA) ──
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(kind, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(kind, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function writePng(size, rgba) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ── the picture ──
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const SKY = [hex('#1b2a4a'), hex('#f0a868')]; // the first spire's sky
const STONE = [hex('#7d8a93'), hex('#a9b6bd'), hex('#c9d3d8')];
const GOLD = hex('#ffcf70');

const sheet = readPng(readFileSync(new URL('assets/world/dungeon.png', root)));
const cols = sheet.w / TILE;
const sprite = (x, y) => {
  const sx = (PLAYER % cols) * TILE + x;
  const sy = Math.floor(PLAYER / cols) * TILE + y;
  const i = (sy * sheet.w + sx) * 4;
  return [...sheet.rgba.subarray(i, i + 4)];
};

// The figure on a stepping stone, a sky behind. `pad` is the share of each
// side left clear (maskable icons are cropped to a circle by the system).
function draw(size, { pad = 0.14, round = true } = {}) {
  const img = Buffer.alloc(size * size * 4);
  const put = (x, y, [r, g, b], a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    const t = a / 255;
    img[i] = Math.round(r * t + img[i] * (1 - t));
    img[i + 1] = Math.round(g * t + img[i + 1] * (1 - t));
    img[i + 2] = Math.round(b * t + img[i + 2] * (1 - t));
    img[i + 3] = Math.max(img[i + 3], a);
  };
  const r = size * 0.2;
  for (let y = 0; y < size; y++) {
    const t = y / (size - 1);
    const sky = SKY[0].map((c, k) => Math.round(c + (SKY[1][k] - c) * t * t));
    for (let x = 0; x < size; x++) {
      if (round) {
        const dx = Math.max(0, r - x, x - (size - 1 - r));
        const dy = Math.max(0, r - y, y - (size - 1 - r));
        if (dx * dx + dy * dy > r * r) continue;
      }
      put(x, y, sky);
    }
  }
  // One art pixel is `u` screen pixels: the 16-pixel sprite fills the safe area.
  const inner = size * (1 - pad * 2);
  const u = Math.floor(inner / 22);
  const ox = Math.round((size - 16 * u) / 2);
  const stoneY = Math.round(size / 2 + 6 * u);
  // A glow behind the figure.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - size / 2, (y - size * 0.47) * 1.1) / (inner * 0.42);
      if (d < 1) put(x, y, GOLD, Math.round(70 * (1 - d) ** 1.5));
    }
  }
  // The stone, in the pond's chunky pixels.
  const sw = 16;
  const sh = 5;
  const sx0 = Math.round(size / 2 - (sw * u) / 2);
  const block = (gx, gy, gw, gh, c) => {
    for (let y = 0; y < gh * u; y++) for (let x = 0; x < gw * u; x++) put(sx0 + gx * u + x, stoneY + gy * u + y, c);
  };
  block(1, 4, sw - 1, 1, [20, 40, 60]);
  block(0, 1, sw, sh - 2, STONE[0]);
  block(1, 0, sw - 2, sh - 1, STONE[0]);
  block(1, 1, sw - 2, sh - 3, STONE[1]);
  block(2, 1, 5, 1, STONE[2]);
  // The figure, standing on it.
  const top = stoneY - 15 * u;
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const [pr, pg, pb, pa] = sprite(x, y);
      if (!pa) continue;
      for (let yy = 0; yy < u; yy++) for (let xx = 0; xx < u; xx++) put(ox + x * u + xx, top + y * u + yy, [pr, pg, pb], pa);
    }
  }
  return writePng(size, img);
}

mkdirSync(new URL('icons/', root), { recursive: true });
const out = {
  'icon-192.png': draw(192),
  'icon-512.png': draw(512),
  'maskable-512.png': draw(512, { pad: 0.22, round: false }),
  'apple-touch-icon.png': draw(180, { round: false }),
};
for (const [name, png] of Object.entries(out)) {
  writeFileSync(new URL(`icons/${name}`, root), png);
  console.log(`icons/${name}: ${png.length} bytes`);
}
