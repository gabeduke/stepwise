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

test('transport buttons, MMC and a Mackie port start and stop', async () => {
  const { MidiControls } = await import('../js/midi.js');
  const c = new MidiControls();
  assert.equal(c.read([0xfa], 'Keys', 0), 'play');
  assert.equal(c.read([0xfc], 'Keys', 1000), 'stop');
  assert.equal(c.read([0xf0, 0x7f, 0x7f, 0x06, 0x06, 0xf7], 'Keys', 2000), 'record');
  assert.equal(c.read([0x90, 94, 127], 'SMK-37 Elite -MCP', 3000), 'play');
  assert.equal(c.read([0x90, 60, 100], 'SMK-37 Elite -MCP', 4000), null);
  assert.equal(c.read([0xf8], 'Keys', 5000), null, 'clock ticks are nothing');
});

test('the first three pads record, play and tick; a key is not a control', async () => {
  const { MidiControls } = await import('../js/midi.js');
  const c = new MidiControls();
  assert.equal(c.read([0x99, 36, 90], 'MPK mini', 0), 'record');
  assert.equal(c.read([0x99, 37, 90], 'MPK mini', 1000), 'play');
  assert.equal(c.read([0x99, 38, 90], 'MPK mini', 2000), 'beat');
  assert.equal(c.read([0x99, 40, 90], 'MPK mini', 3000), null);
  assert.equal(c.read([0x91, 111, 90], SMK, 4000), 'record');
  assert.equal(c.read([0x91, 111, 90], 'Some Keyboard', 5000), null, 'channel 2 pads only on the SMK-37');
  assert.equal(c.read([0x90, 36, 90], 'MPK mini', 6000), null, 'a key on channel 1');
});

test('one press on two ports is heard once', async () => {
  const { MidiControls } = await import('../js/midi.js');
  const c = new MidiControls();
  assert.equal(c.read([0x91, 111, 90], 'SMK-37 Elite -Private', 0), 'record');
  assert.equal(c.read([0x91, 111, 90], 'SMK-37 Elite -Master', 3), null);
  assert.equal(c.read([0x91, 111, 90], SMK, 800), 'record', 'pressed again later');
});

test('the mod wheel pushed up records, once until it comes back down', async () => {
  const { MidiControls } = await import('../js/midi.js');
  const c = new MidiControls();
  const wheel = (v, t) => c.read([0xb0, 1, v], 'Keys', t);
  assert.equal(wheel(60, 0), null);
  assert.equal(wheel(110, 300), 'record');
  assert.equal(wheel(127, 600), null);
  assert.equal(wheel(50, 900), null);
  assert.equal(wheel(120, 1200), null, 'not back under 20 yet');
  assert.equal(wheel(5, 1500), null);
  assert.equal(wheel(115, 1800), 'record');
});
