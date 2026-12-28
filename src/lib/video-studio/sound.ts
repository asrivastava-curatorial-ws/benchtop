/** The sound of a film, told to the engine of the Audio Studio: the same one plays it and writes it. */
import {
  type Clip as AudioClip,
  type Project as AudioProject,
  type Track as AudioTrack,
  newProject as audioProject,
  newTrack as audioTrack,
  type Lane,
  RATE,
  type SoundClip,
  soundClip,
} from '../audio-studio/model';
import { moving, valueAt } from './keys';
import { type Clip, endOf, fpsOf, type Project, spanOf, type Track } from './model';

/** A part of a sound that was made for another speed. */
export interface Changed {
  sound: string;
  frames: number;
}
/** Names what has to be made for a clip whose speed is not 1. */
export function changedKey(p: Project, c: Clip): string {
  const m = p.media[c.media];
  if (!m?.sound || c.speed === 1 || c.still) return '';
  const [a, b] = partFor(p, c);
  return `${m.sound}:${a}:${b}:${c.speed}:${c.keepPitch ? 1 : 0}`;
}
/** Which part of the sound is worked on, with a little room for transitions at both ends. */
export function partFor(p: Project, c: Clip): [number, number] {
  const m = p.media[c.media];
  const all = Math.round((m?.seconds ?? 0) * RATE);
  const room = c.speed * 1.5;
  const span = (c.length / fpsOf(p)) * c.speed;
  // Rounded to whole seconds, so that a small trim needs nothing new.
  const a = Math.max(0, Math.floor(c.from - room));
  const b = Math.min(all / RATE, Math.ceil(c.from + span + room));
  return [a * RATE, Math.round(b * RATE)];
}
const heard = (p: Project, t: Track): Clip[] => t.clips.filter((c) => (c.kind === 'film' || c.kind === 'sound') && !c.off && !c.mute && !c.still && !!p.media[c.media]?.sound);

export function audioOf(p: Project, made: (key: string) => Changed | undefined): AudioProject {
  const fps = fpsOf(p);
  const at = (frame: number) => Math.round((frame / fps) * RATE);
  const out: AudioProject = { ...audioProject(p.name), id: p.id, tracks: [], master: { gain: p.master.gain, fx: p.master.fx } };
  const solo = p.tracks.some((t) => t.solo && t.kind === 'sound');
  for (const t of p.tracks) {
    const list = heard(p, t);
    if (!list.length) continue;
    const bus: AudioTrack = { ...audioTrack('bus', t.name, { gain: t.gain, pan: t.pan, fx: t.fx, mute: t.kind === 'sound' ? t.off || (solo && !t.solo) : solo }), id: t.id };
    const plain: AudioClip[] = [];
    const lanes: { clips: AudioClip[]; lane: Lane }[] = [];
    for (const c of list) {
      const m = p.media[c.media];
      const cutL = t.cuts.find((x) => x.right === c.id);
      const cutR = t.cuts.find((x) => x.left === c.id);
      // Where two clips flow into each other, both are heard a little longer.
      const before = cutL?.left ? Math.ceil(cutL.length / 2) : 0;
      const after = cutR?.right ? Math.floor(cutR.length / 2) : 0;
      const all = Math.round(m.seconds * RATE);
      const key = changedKey(p, c);
      const change = key ? made(key) : undefined;
      if (key && !change) continue;
      const [base, speed] = change ? [partFor(p, c)[0], c.speed] : [0, 1];
      const limit = change ? change.frames : all;
      // Frames of the (changed) sound where the clip's part begins and ends.
      const from = (c.from * RATE - base) / speed;
      const long = at(endOf(c)) - at(c.at);
      const span = change ? long : Math.round(spanOf(p, c) * RATE);
      let [a, b] = [Math.round(from), Math.round(from) + span];
      let place = at(c.at);
      const [xl, xr] = [at(before), at(after)];
      const [roomA, roomB] = [Math.max(0, a), Math.max(0, limit - b)];
      const [early, late] = c.reverse ? [Math.min(xl, roomB), Math.min(xr, roomA)] : [Math.min(xl, roomA), Math.min(xr, roomB)];
      if (c.reverse) [a, b] = [a - late, b + early];
      else [a, b] = [a - early, b + late];
      place -= early;
      a = Math.max(0, a);
      b = Math.min(limit, b);
      if (b - a < 8) continue;
      const clip: SoundClip = soundClip(change?.sound ?? m.sound, b - a, {
        id: c.id,
        name: c.name,
        from: a,
        at: Math.max(0, place),
        gain: moving(c.gain) ? 0 : c.gain,
        reverse: c.reverse,
        fadeIn: before ? Math.min(b - a, early + xl) : at(c.fadeIn),
        fadeOut: after ? Math.min(b - a, late + xr) : at(c.fadeOut),
      });
      if (moving(c.gain)) {
        const points = c.gain.map((k) => ({ at: at(c.at + k.at), value: k.v }));
        // Curves become short straight pieces.
        const fine = c.gain.flatMap((k, i) => {
          const next = (c.gain as readonly { at: number }[])[i + 1];
          if (!next || k.ease === 'line') return [];
          return Array.from({ length: 7 }, (_, j) => k.at + ((next.at - k.at) * (j + 1)) / 8).map((f) => ({ at: at(c.at + f), value: valueAt(c.gain, f) }));
        });
        lanes.push({ clips: [clip], lane: { id: `${c.id}-gain`, param: 'gain', on: true, points: [...points, ...fine].sort((x, y) => x.at - y.at) } });
      } else plain.push(clip);
    }
    if (plain.length) out.tracks.push(audioTrack('sound', t.name, { id: `${t.id}-0`, clips: plain, out: t.id }));
    lanes.forEach((l, i) => {
      out.tracks.push(audioTrack('sound', t.name, { id: `${t.id}-${i + 1}`, clips: l.clips, lanes: [l.lane], out: t.id }));
    });
    out.tracks.push(bus);
  }
  return out;
}
