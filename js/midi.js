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
