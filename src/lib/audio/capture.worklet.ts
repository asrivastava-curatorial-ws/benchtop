/** Runs on the sound card's own thread: hands the microphone's samples to the page in small pieces. */
declare const currentFrame: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const PIECE = 2048;

class Capture extends AudioWorkletProcessor {
  private parts: Float32Array[] = [];
  private filled = 0;
  private first = 0;
  private live = true;

  constructor() {
    super();
    this.port.onmessage = () => {
      this.live = false;
      this.send();
      this.port.postMessage({ end: true });
    };
  }

  private send(): void {
    if (!this.filled) return;
    const sound = this.parts.map((x) => x.slice(0, this.filled));
    this.port.postMessage(
      { at: this.first, sound },
      sound.map((x) => x.buffer),
    );
    this.filled = 0;
  }

  process(inputs: Float32Array[][]): boolean {
    const input = inputs[0];
    if (!this.live) return false;
    if (!input?.length) return true;
    if (this.parts.length !== input.length) {
      this.send();
      this.parts = input.map(() => new Float32Array(PIECE));
    }
    if (!this.filled) this.first = currentFrame;
    for (let c = 0; c < input.length; c++) this.parts[c].set(input[c], this.filled);
    this.filled += input[0].length;
    if (this.filled + 128 > PIECE) this.send();
    return true;
  }
}

registerProcessor('studio-capture', Capture);
