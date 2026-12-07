// Turns what MIDI inputs send into piano notes going down and up.
//
// Pads are not piano keys, so their notes are dropped: channel 10 is the
// General MIDI drum channel most controllers use for pads, and the M-VAVE
// SMK-37 sends its pads on channel 2 (its keys are on channel 1).
//
// Some keyboards send everything on two ports at once (the SMK-37 on both
// "Private" and "Master"), so a note already down is not pressed again, and
// a note already up is not released again.

const DRUM_CHANNEL = 9; // channel 10, counted from 0

// Ports that carry DAW control (Mackie Control), not playing.
const CONTROL_PORT = /\bMCP\b|mackie/i;

// Pad channels by device, counted from 0, beyond the drum channel.
const PAD_CHANNELS = [{ name: /SMK-?37/i, channels: [1] }];

export function listensTo(input) {
  return !CONTROL_PORT.test(input?.name ?? '');
}

function padChannels(inputName) {
  const out = new Set([DRUM_CHANNEL]);
  for (const p of PAD_CHANNELS) if (p.name.test(inputName)) p.channels.forEach((c) => out.add(c));
  return out;
}

export class MidiNotes {
  constructor() {
    this.down = new Set();
  }

  // data: a MIDI message's bytes; inputName: the port it came from.
  // Returns { on: true|false, note } for a piano note, or null for anything else.
  read(data, inputName = '') {
    const [status, note, vel] = data;
    const kind = status & 0xf0;
    if (kind !== 0x90 && kind !== 0x80) return null;
    if (padChannels(inputName).has(status & 0x0f)) return null;
    const on = kind === 0x90 && vel > 0;
    if (on === this.down.has(note)) return null;
    if (on) this.down.add(note);
    else this.down.delete(note);
    return { on, note };
  }
}

// ---- controls -----------------------------------------------------------------
//
// What a MIDI keyboard can do besides play: start and stop a recording, play
// it back, and turn the metronome on and off. Keyboards differ, so several
// ways are heard, any of which works:
//
// - Transport buttons: MIDI Start/Continue (play) and Stop, MMC (play, stop,
//   record), or a Mackie Control port's PLAY, STOP and REC.
// - Pads: the first three of a bank are record, play and metronome. A
//   channel-10 bank starts at note 36 (General MIDI, and most pad
//   controllers); the SMK-37's stock pads, on channel 2, at 111.
// - The mod wheel (or a touch strip sending CC 1): pushed up past halfway,
//   record or stop.
//
// The same press often arrives on two ports at once, so an action repeated
// within DOUBLE ms is heard once.

const DOUBLE = 150;
const PAD_ACTIONS = ['record', 'play', 'beat'];
const PAD_BANKS = [
  { name: /SMK-?37/i, channel: 1, first: 111 },
  { name: /./, channel: DRUM_CHANNEL, first: 36 },
];
const MMC = { 1: 'stop', 2: 'play', 6: 'record', 7: 'record' };
const MACKIE = { 93: 'stop', 94: 'play', 95: 'record' };

export class MidiControls {
  constructor() {
    this.wheelUp = false;
    this.last = { action: null, t: -Infinity };
  }

  // A message's bytes, its port and when (ms). Returns 'record', 'play',
  // 'stop' or 'beat', or null.
  read(data, inputName = '', t = 0) {
    const action = this._action(data, inputName);
    if (!action) return null;
    if (action === this.last.action && t - this.last.t < DOUBLE) return null;
    this.last = { action, t };
    return action;
  }

  _action(data, inputName) {
    const [status, a, b] = data;
    if (status === 0xfa || status === 0xfb) return 'play';
    if (status === 0xfc) return 'stop';
    if (status === 0xf0) return data[1] === 0x7f && data[3] === 0x06 ? MMC[data[4]] ?? null : null;
    const kind = status & 0xf0;
    const channel = status & 0x0f;
    if (kind === 0x90 && b > 0) {
      if (CONTROL_PORT.test(inputName)) return MACKIE[a] ?? null;
      const bank = PAD_BANKS.find((p) => p.name.test(inputName) && p.channel === channel);
      return bank ? PAD_ACTIONS[a - bank.first] ?? null : null;
    }
    if (kind === 0xb0 && a === 1 && !CONTROL_PORT.test(inputName)) {
      // Up past 100 once, then it must come back under 20 to count again.
      if (!this.wheelUp && b >= 100) {
        this.wheelUp = true;
        return 'record';
      }
      if (b < 20) this.wheelUp = false;
    }
    return null;
  }
}
