/** Records microphones into the project: every armed track from its own input, straight to the store, as the sound comes in. */
import { cameraName } from '../camera';
import workletUrl from './capture.worklet.ts?worker&url';
import { audio } from './engine';
import { Mender } from './mend';
import { PeakBuilder } from './peaks';
import { Resampler } from './resample';
import type { SoundStore } from './store';
import { RATE } from './timeline';

export interface MicChoice {
  /** deviceId, or '' for the system's own choice. */
  device: string;
  label: string;
  /** 0 takes the first input as mono, 1 the second, 2 both as stereo. */
  channel: number;
}

export const micError = (error: unknown, label = ''): Error => {
  const name = error && typeof error === 'object' && 'name' in error ? String((error as { name: unknown }).name) : '';
  const which = label ? `“${label}”` : 'The microphone';
  if (name === 'NotAllowedError' || name === 'SecurityError') return new Error('Microphone use was refused. Allow Benchtop to use the microphone in the system’s privacy settings, then try again.');
  if (name === 'NotReadableError' || name === 'AbortError') return new Error(`${which} could not be started. Close any other app that is using it, then try again.`);
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return new Error(`${which} was not found. Check that it is plugged in, then list the microphones again.`);
  return error instanceof Error ? error : new Error(`${which} could not be opened.`);
};

const devices = (): MediaDevices => {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This system web view cannot use microphones.');
  return navigator.mediaDevices;
};

export async function listMicrophones(ask = false): Promise<MediaDeviceInfo[]> {
  const media = devices();
  let list = (await media.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  if (ask && list.every((d) => !d.label)) {
    // Names are only given once a microphone has been allowed.
    const probe = await media.getUserMedia({ audio: true }).catch((error: unknown) => {
      throw micError(error);
    });
    for (const t of probe.getTracks()) t.stop();
    list = (await media.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  }
  return list;
}

/** Opens a microphone without the telephone's echo and noise tricks. Ids can change between sessions; the name finds it again. */
export async function openMicrophone(choice: MicChoice): Promise<MediaStream> {
  const media = devices();
  const shape: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: choice.channel ? 2 : 1 }, sampleRate: { ideal: RATE } };
  const get = (device?: string) => media.getUserMedia({ audio: device ? { ...shape, deviceId: { exact: device } } : shape });
  if (!choice.device)
    return get().catch((error: unknown) => {
      throw micError(error, choice.label);
    });
  try {
    return await get(choice.device);
  } catch (error) {
    const name = error && typeof error === 'object' && 'name' in error ? String((error as { name: unknown }).name) : '';
    if (name !== 'OverconstrainedError' && name !== 'NotFoundError') throw micError(error, choice.label);
    const again = (await listMicrophones()).filter((d) => choice.label && cameraName(d.label) === cameraName(choice.label));
    if (again.length === 1)
      return get(again[0].deviceId).catch((second: unknown) => {
        throw micError(second, choice.label);
      });
    throw micError(error, choice.label);
  }
}

export interface Level {
  peak: number;
  rms: number;
  /** Reached full scale since the meter was reset. */
  clipped: boolean;
}

/** One microphone's sound, listened to for its level, and written down while recording. */
export class Input {
  private node: AudioNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private own: AudioContext | null = null;
  private resamplers: Resampler[] | null = null;
  level: Level = { peak: 0, rms: 0, clipped: false };
  /** Called with every piece, one array per channel at 44.1 kHz, and the time of its first sample on the page's sound clock. */
  onSound: ((sound: Float32Array[], at: number) => void) | null = null;
  private ended: (() => void) | null = null;

  private constructor(
    readonly choice: MicChoice,
    private readonly stream: MediaStream,
  ) {}

  static async open(choice: MicChoice): Promise<Input> {
    const stream = await openMicrophone(choice);
    const input = new Input(choice, stream);
    try {
      await input.connect(audio());
    } catch (error) {
      if (error && typeof error === 'object' && 'name' in error && (error as { name: string }).name !== 'NotSupportedError') {
        input.close();
        throw error;
      }
      // Firefox: a microphone must be read at its own rate; the sound is converted here.
      input.own = new AudioContext();
      input.resamplers = [new Resampler(input.own.sampleRate, RATE), new Resampler(input.own.sampleRate, RATE)];
      await input.connect(input.own);
    }
    return input;
  }

  get label(): string {
    return this.stream.getAudioTracks()[0]?.label ?? '';
  }
  /** How late the microphone's sound arrives, in seconds, as far as the system says. */
  get latency(): number {
    const said = (this.stream.getAudioTracks()[0]?.getSettings() as { latency?: number } | undefined)?.latency;
    return typeof said === 'number' && said > 0 && said < 0.5 ? said : 0.01;
  }
  /** Called when the microphone is unplugged. */
  onLost(run: () => void): void {
    this.stream.getAudioTracks()[0]?.addEventListener('ended', run);
  }

  private async connect(ctx: AudioContext): Promise<void> {
    const source = ctx.createMediaStreamSource(this.stream);
    this.source = source;
    const count = this.choice.channel ? 2 : 1;
    let node: AudioNode;
    try {
      await ctx.audioWorklet.addModule(workletUrl);
      const worklet = new AudioWorkletNode(ctx, 'studio-capture', { numberOfOutputs: 1, channelCount: count, channelCountMode: 'explicit', channelInterpretation: 'discrete' });
      worklet.port.onmessage = ({ data }: MessageEvent<{ at: number; sound: Float32Array[]; end?: boolean }>) => {
        if (data.end) this.ended?.();
        else this.take(data.sound, data.at / ctx.sampleRate);
      };
      node = worklet;
    } catch {
      // Older web views: the page's own thread does it.
      const script = ctx.createScriptProcessor(4096, count, 1);
      script.onaudioprocess = (event) => {
        const x = event.inputBuffer;
        this.take(
          Array.from({ length: x.numberOfChannels }, (_, c) => x.getChannelData(c).slice()),
          event.playbackTime - x.duration * 2,
        );
      };
      node = script;
    }
    source.connect(node);
    // Nodes only run when they lead somewhere; nothing is heard.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    node.connect(mute).connect(ctx.destination);
    this.node = node;
  }

  private take(raw: Float32Array[], at: number): void {
    let sound = this.choice.channel === 1 ? [raw[1] ?? raw[0]] : this.choice.channel === 2 ? [raw[0], raw[1] ?? raw[0].slice()] : [raw[0]];
    if (this.resamplers) sound = sound.map((x, i) => (this.resamplers as Resampler[])[i].push(x));
    let peak = 0;
    let sum = 0;
    let n = 0;
    for (const x of sound)
      for (let i = 0; i < x.length; i++) {
        const v = x[i] < 0 ? -x[i] : x[i];
        if (v > peak) peak = v;
        sum += v * v;
        n++;
      }
    this.level = { peak: Math.max(peak, this.level.peak * 0.85), rms: Math.sqrt(sum / Math.max(1, n)), clipped: this.level.clipped || peak >= 0.997 };
    this.onSound?.(sound, this.own ? audio().currentTime - (sound[0].length / RATE) * 1.5 : at);
  }
  resetClip(): void {
    this.level = { ...this.level, clipped: false };
  }

  /** The last samples still on their way. */
  async flush(): Promise<void> {
    if (!(this.node instanceof AudioWorkletNode)) return;
    const port = this.node.port;
    await Promise.race([
      new Promise<void>((resolve) => {
        this.ended = resolve;
        port.postMessage('end');
      }),
      new Promise<void>((resolve) => setTimeout(resolve, 300)),
    ]);
  }

  close(): void {
    this.onSound = null;
    this.source?.disconnect();
    this.node?.disconnect();
    for (const t of this.stream.getTracks()) t.stop();
    void this.own?.close();
  }
}

export interface Take {
  track: string;
  sound: string;
  channels: number;
  frames: number;
  /** When its first sample was heard, on the page's sound clock. */
  startedAt: number;
  /** The sample that was heard this many samples after the first, by the clock. */
  place: (at: number) => number;
  peaks: Uint8Array;
}

/** Writes what comes from an input into a sound, until stopped. */
export class TakeWriter {
  readonly peaks = new PeakBuilder();
  private readonly mender = new Mender();
  private chain: Promise<void>;
  private startedAt = -1;
  private failed: Error | null = null;
  onError: ((error: Error) => void) | null = null;

  constructor(
    private readonly store: SoundStore,
    readonly track: string,
    readonly sound: string,
    private readonly input: Input,
  ) {
    const channels = input.choice.channel === 2 ? 2 : 1;
    this.chain = store.create(sound, channels);
    this.chain.catch(() => {});
    input.onSound = (piece, at) => {
      if (this.failed) return;
      if (this.startedAt < 0) this.startedAt = at;
      this.keep(this.mender.push(piece));
    };
  }
  private keep(piece: Float32Array[]): void {
    if (!piece[0]?.length) return;
    this.peaks.push(piece);
    this.chain = this.chain.then(() => this.store.append(this.sound, piece));
    this.chain.catch((error: unknown) => {
      if (this.failed) return;
      this.failed = error instanceof Error ? error : new Error(String(error));
      this.onError?.(this.failed);
    });
  }
  get frames(): number {
    return this.peaks.frames;
  }
  get started(): number {
    return this.startedAt;
  }

  async stop(): Promise<Take> {
    await this.input.flush();
    this.input.onSound = null;
    this.keep(this.mender.finish());
    await this.chain.catch(() => {});
    const shape = await this.store.finish(this.sound);
    const { packPeaks } = await import('./peaks');
    const peaks = packPeaks(this.peaks.finish(shape.channels));
    await this.store.put(`${this.sound}.peaks`, peaks);
    return { track: this.track, sound: this.sound, channels: shape.channels, frames: shape.frames, startedAt: this.startedAt, place: (at) => this.mender.place(at), peaks };
  }
}
