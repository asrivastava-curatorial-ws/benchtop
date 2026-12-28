/**
 * Takes out what a web view puts into a recording when it falls behind. WebKit on Linux then hands over
 * the same 128 samples a second time, or 128 samples of nothing, and afterwards goes on where it was: no
 * sound is lost, but each of them clicks. Without the extra pieces the recording is whole again.
 */
const BLOCK = 128;
/** A longer silence is one (23 ms): a muted microphone, or a noise gate that closed. */
const SHORT = 8;

export class Mender {
  private last: Float32Array[] | null = null;
  private held: Float32Array[][] = [];
  private seen = 0;
  /** Where something was taken out, counted in samples as they came. */
  readonly cuts: { at: number; by: number }[] = [];

  /** Gives the sound without the extra pieces; some of it may come with the next call. */
  push(sound: readonly Float32Array[]): Float32Array[] {
    const out: Float32Array[][] = [];
    const length = sound[0]?.length ?? 0;
    for (let at = 0; at < length; at += BLOCK) {
      const block = sound.map((x) => x.subarray(at, at + BLOCK));
      const from = this.seen + at;
      if (block.every((x) => x.every((v) => v === 0))) {
        // After sound, it waits until it is known how long it lasts.
        if (this.last && this.held.length < SHORT) this.held.push(block.map((x) => x.slice()));
        else {
          out.push(...this.held, block);
          this.held = [];
          this.last = null;
        }
        continue;
      }
      if (this.held.length) {
        const by = this.held.reduce((n, b) => n + b[0].length, 0);
        this.cuts.push({ at: from - by, by });
        this.held = [];
      }
      const last = this.last;
      if (last && last.length === block.length && last[0].length === block[0].length && block.every((x, c) => x.every((v, i) => v === last[c][i]))) {
        this.cuts.push({ at: from, by: block[0].length });
        continue;
      }
      this.last = block.map((x) => x.slice());
      out.push(block);
    }
    this.seen += length;
    return join(out, sound.length);
  }

  /** What was still held back when the recording ended. */
  finish(): Float32Array[] {
    const rest = join(this.held, this.held[0]?.length ?? 1);
    this.held = [];
    return rest;
  }

  /** The place in the mended sound of a sample as it came. */
  place(at: number): number {
    let gone = 0;
    for (const c of this.cuts) if (c.at < at) gone += Math.min(c.by, at - c.at);
    return at - gone;
  }
}

const join = (blocks: readonly Float32Array[][], channels: number): Float32Array[] =>
  Array.from({ length: channels }, (_, c) => {
    const out = new Float32Array(blocks.reduce((n, b) => n + b[c].length, 0));
    let at = 0;
    for (const b of blocks) {
      out.set(b[c], at);
      at += b[c].length;
    }
    return out;
  });
