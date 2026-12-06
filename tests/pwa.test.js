import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const exists = (path) => existsSync(new URL(path, root));

// The service worker's list of files to keep for offline play.
function shell() {
  const m = /const SHELL = \[([\s\S]*?)\];/.exec(read('sw.js'));
  assert.ok(m, 'sw.js lists its files in const SHELL = [ … ]');
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

test('the app can be installed: a manifest with its icons', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.display, 'standalone');
  assert.equal(m.start_url, './', 'relative, so it works under /stepwise/ on GitHub Pages');
  const sizes = m.icons.map((i) => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'), 'browsers want a 192 and a 512 icon');
  for (const icon of m.icons) {
    const png = readFileSync(new URL(icon.src, root));
    const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    assert.equal(`${w}x${h}`, icon.sizes, icon.src);
  }
  assert.match(read('index.html'), /<link rel="manifest" href="manifest.webmanifest">/);
});

test('every file the offline list names is there', () => {
  for (const path of shell().filter((p) => p !== './')) assert.ok(exists(path), `sw.js lists ${path}, which is missing`);
});

test('the offline list names every file the game loads', () => {
  const listed = new Set(shell());
  const wanted = [
    'index.html',
    'css/style.css',
    ...readdirSync(new URL('js/', root)).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`),
    ...readdirSync(new URL('assets/', root)).filter((f) => f.endsWith('.glb')).map((f) => `assets/${f}`),
    // The tilesets the village file points at.
    ...[...read('world/stepwise.ldtk').matchAll(/"relPath": *"([^"]+)"/g)].map((x) => new URL(x[1], new URL('world/', root)).pathname.slice(new URL(root).pathname.length)),
    // three.js, and every add-on it pulls in.
    'vendor/three/three.module.js',
    ...[...read('vendor/three/three.module.js').matchAll(/from '\.\/([^']+)'/g)].map((x) => `vendor/three/${x[1]}`),
  ];
  const addons = [...new Set([...read('js/scene.js').matchAll(/from 'three\/addons\/([^']+)'/g)].map((x) => `vendor/three/addons/${x[1]}`))];
  for (const a of [...addons]) {
    for (const x of read(a).matchAll(/from '\.\.\/([^']+)'/g)) addons.push(`vendor/three/addons/${x[1]}`);
  }
  for (const path of [...wanted, ...addons]) assert.ok(listed.has(path), `add ${path} to SHELL in sw.js`);
});
