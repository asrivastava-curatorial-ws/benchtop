/** Standard MIDI files, in and out. */
import { ToolError } from '../errors';
import type { Note } from './model';

export interface MidiTrack {
  name: string;
  /** 0 to 15; 9 is for drums. */
  channel: number;
  program: number;
  notes: Note[];
}
export interface MidiFile {
  tempo: number;
  beats: number;
  unit: number;
  tracks: MidiTrack[];
}

export function readMidi(b: Uint8Array): MidiFile {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (i: number) => String.fromCharCode(...b.subarray(i, i + 4));
  if (b.length < 14 || tag(0) !== 'MThd') throw new ToolError('This is not a MIDI file.');
  const count = v.getUint16(10);
  const division = v.getUint16(12);
  if (division & 0x8000) throw new ToolError('This MIDI file counts in film frames, which is not supported.');
  const out: MidiFile = { tempo: 120, beats: 4, unit: 4, tracks: [] };
  let seenTempo = false;
  let at = 8 + v.getUint32(4);
  for (let n = 0; n < count && at + 8 <= b.length; n++) {
    const size = v.getUint32(at + 4);
    const known = tag(at) === 'MTrk';
    let i = at + 8;
    const end = Math.min(b.length, i + size);
    at = end;
    if (!known) continue;
    let time = 0;
    let status = 0;
    let name = '';
    const byChannel = new Map<number, MidiTrack>();
    const open = new Map<number, { at: number; force: number }[]>();
    const track = (c: number): MidiTrack => {
      let t = byChannel.get(c);
      if (!t) {
        t = { name: '', channel: c, program: 0, notes: [] };
        byChannel.set(c, t);
      }
      return t;
    };
    const number = (): number => {
      let x = 0;
      for (let k = 0; k < 4 && i < end; k++) {
        const y = b[i++];
        x = (x << 7) | (y & 127);
        if (!(y & 128)) break;
      }
      return x;
    };
    while (i < end) {
      time += number();
      if (b[i] & 128) status = b[i++];
      const kind = status >> 4;
      const c = status & 15;
      const beat = time / division;
      if (status === 0xff) {
        const what = b[i++];
        const n2 = number();
        const data = b.subarray(i, i + n2);
        i += n2;
        if (what === 3) name = new TextDecoder().decode(data).split('\0')[0].trim();
        else if (what === 0x51 && !seenTempo) {
          out.tempo = Math.round((60_000_000 / ((data[0] << 16) | (data[1] << 8) | data[2])) * 1000) / 1000;
          seenTempo = true;
        } else if (what === 0x58 && beat === 0) {
          out.beats = data[0];
          out.unit = 2 ** data[1];
        } else if (what === 0x2f) break;
      } else if (status === 0xf0 || status === 0xf7) i += number();
      else if (kind === 9 || kind === 8) {
        const [pitch, force] = [b[i], b[i + 1]];
        i += 2;
        const key = c * 128 + pitch;
        if (kind === 9 && force > 0) open.set(key, [...(open.get(key) ?? []), { at: beat, force: force / 127 }]);
        else {
          const s = open.get(key)?.shift();
          if (s) track(c).notes.push({ at: s.at, length: Math.max(1 / 64, beat - s.at), pitch, force: s.force });
        }
      } else if (kind === 12) track(c).program = b[i++];
      else if (kind === 13) i += 1;
      else if (kind >= 10 && kind <= 14) i += 2;
      else break;
    }
    for (const t of byChannel.values())
      if (t.notes.length) out.tracks.push({ ...t, name: name || (t.channel === 9 ? 'Drums' : `Channel ${t.channel + 1}`), notes: t.notes.sort((x, y) => x.at - y.at || x.pitch - y.pitch) });
  }
  return out;
}

export function writeMidi(f: MidiFile): Uint8Array {
  const DIV = 480;
  const vary = (n: number): number[] => {
    const out = [n & 127];
    for (let x = n >> 7; x > 0; x >>= 7) out.unshift((x & 127) | 128);
    return out;
  };
  const chunk = (events: { at: number; data: number[]; rank: number }[]): number[] => {
    const list = [...events].sort((a, b) => a.at - b.at || a.rank - b.rank);
    const body: number[] = [];
    let now = 0;
    for (const e of list) {
      body.push(...vary(e.at - now), ...e.data);
      now = e.at;
    }
    body.push(0, 0xff, 0x2f, 0);
    const n = body.length;
    return [0x4d, 0x54, 0x72, 0x6b, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255, ...body];
  };
  const text = (kind: number, s: string) => {
    const t = [...new TextEncoder().encode(s)];
    return [0xff, kind, ...vary(t.length), ...t];
  };
  const us = Math.round(60_000_000 / f.tempo);
  const bytes = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, f.tracks.length + 1, DIV >> 8, DIV & 255];
  bytes.push(
    ...chunk([
      { at: 0, rank: 0, data: [0xff, 0x51, 3, us >> 16, (us >> 8) & 255, us & 255] },
      { at: 0, rank: 0, data: [0xff, 0x58, 4, f.beats, Math.round(Math.log2(f.unit)), 24, 8] },
    ]),
  );
  for (const t of f.tracks) {
    const events: { at: number; data: number[]; rank: number }[] = [
      { at: 0, rank: 0, data: text(3, t.name) },
      { at: 0, rank: 0, data: [0xc0 | t.channel, t.program] },
    ];
    for (const n of t.notes) {
      const a = Math.round(n.at * DIV);
      const b = Math.max(a + 1, Math.round((n.at + n.length) * DIV));
      const p = Math.max(0, Math.min(127, Math.round(n.pitch)));
      events.push({ at: a, rank: 2, data: [0x90 | t.channel, p, Math.max(1, Math.min(127, Math.round(n.force * 127)))] }, { at: b, rank: 1, data: [0x80 | t.channel, p, 0] });
    }
    const c = chunk(events);
    for (let i = 0; i < c.length; i += 10_000) bytes.push(...c.slice(i, i + 10_000));
  }
  return Uint8Array.from(bytes);
}
