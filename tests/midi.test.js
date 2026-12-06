import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MidiNotes, listensTo } from '../js/midi.js';

// Captured from an SMK-37 Elite on M-VAVE's V016 firmware: keys on channel 1,
// pads on channel 2, and every message on both the Private and Master ports.
const SMK = 'SMK-37 Elite -Master';

test('a key goes down and up', () => {
  const m = new MidiNotes();
  assert.deepEqual(m.read([0x90, 60, 73], SMK), { on: true, note: 60 });
  assert.deepEqual(m.read([0x80, 60, 64], SMK), { on: false, note: 60 });
});

test('a note-on with velocity 0 is a release', () => {
  const m = new MidiNotes();
  m.read([0x90, 62, 80]);
  assert.deepEqual(m.read([0x90, 62, 0]), { on: false, note: 62 });
});

test("the SMK-37's pads play nothing", () => {
  const m = new MidiNotes();
  assert.equal(m.read([0x91, 115, 107], SMK), null);
  assert.equal(m.read([0x81, 115, 64], SMK), null);
  assert.equal(m.read([0x91, 16, 0], SMK), null);
});

test('channel 2 is only a pad channel on the SMK-37', () => {
  const m = new MidiNotes();
  assert.deepEqual(m.read([0x91, 60, 90], 'Some Keyboard'), { on: true, note: 60 });
});

test('channel 10 drum pads play nothing on any keyboard', () => {
  const m = new MidiNotes();
  assert.equal(m.read([0x99, 36, 100], 'MPK mini Play mk3'), null);
  assert.equal(m.read([0x89, 36, 0], 'MPK mini Play mk3'), null);
});

test('a note sent on two ports is pressed and released once', () => {
  const m = new MidiNotes();
  assert.deepEqual(m.read([0x90, 64, 96], 'SMK-37 Elite -Private'), { on: true, note: 64 });
  assert.equal(m.read([0x90, 64, 96], SMK), null);
  assert.deepEqual(m.read([0x80, 64, 64], 'SMK-37 Elite -Private'), { on: false, note: 64 });
  assert.equal(m.read([0x80, 64, 64], SMK), null);
  assert.deepEqual(m.read([0x90, 64, 96], SMK), { on: true, note: 64 }, 'and can be played again');
});

test('other messages are not notes', () => {
  const m = new MidiNotes();
  assert.equal(m.read([0xb0, 1, 64]), null); // mod wheel
  assert.equal(m.read([0xe0, 0, 64]), null); // pitch bend
  assert.equal(m.read([0xf8]), null); // clock
});

test('DAW control ports are not listened to', () => {
  assert.equal(listensTo({ name: 'SMK-37 Elite -MCP' }), false);
  assert.equal(listensTo({ name: 'Mackie Control' }), false);
  assert.equal(listensTo({ name: SMK }), true);
  assert.equal(listensTo({ name: 'KeyStep 37 mk2' }), true);
});
