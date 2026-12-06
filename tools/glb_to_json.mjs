// Turns each assets/*.glb into assets/*.gltf.json: the same model as glTF JSON
// with its one buffer inline as base64. For hosts that will not serve .glb.
//   node tools/glb_to_json.mjs
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const dir = new URL('../assets/', import.meta.url);
for (const file of readdirSync(dir).filter((f) => f.endsWith('.glb'))) {
  const glb = readFileSync(new URL(file, dir));
  if (glb.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file} is not a GLB`);
  let at = 12;
  let json = null;
  let bin = null;
  while (at < glb.length) {
    const len = glb.readUInt32LE(at);
    const type = glb.readUInt32LE(at + 4);
    const body = glb.subarray(at + 8, at + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(body.toString('utf8'));
    else if (type === 0x004e4942) bin = body;
    at += 8 + len;
  }
  if (!json || !bin || json.buffers?.length !== 1) throw new Error(`${file}: expected one JSON chunk and one buffer`);
  if (json.images?.length) throw new Error(`${file}: has images, which this does not handle`);
  json.buffers[0].uri = `data:application/octet-stream;base64,${bin.subarray(0, json.buffers[0].byteLength).toString('base64')}`;
  const out = file.replace(/\.glb$/, '.gltf.json');
  writeFileSync(new URL(out, dir), JSON.stringify(json));
  console.log(out, JSON.stringify(json).length);
}
