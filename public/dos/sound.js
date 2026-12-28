/* Plays the sound of the emulator: a ring of samples that is read a little faster or slower, so that it neither runs dry nor falls behind. */
class DosSound extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ring = new Float32Array(65536);
    this.head = 0;
    this.count = 0;
    this.at = 0;
    this.rate = sampleRate;
    this.playing = false;
    this.last = 0;
    this.port.onmessage = (e) => {
      if (typeof e.data === 'number') {
        this.rate = e.data;
        return;
      }
      for (const s of e.data) {
        this.ring[(this.head + this.count) & 65535] = s;
        if (this.count < 65536) this.count++;
        else this.head = (this.head + 1) & 65535;
      }
    };
  }
  process(_in, out) {
    const want = this.rate * 0.06;
    if (!this.playing && this.count > want) this.playing = true;
    const drift = Math.max(-0.04, Math.min(0.04, ((this.count - want) / want) * 0.02));
    const step = (this.rate / sampleRate) * (1 + drift);
    const channel = out[0][0];
    for (let i = 0; i < channel.length; i++) {
      if (this.playing && this.count > 2) {
        const a = this.ring[this.head];
        const b = this.ring[(this.head + 1) & 65535];
        this.last = a + (b - a) * this.at;
        this.at += step;
        const whole = Math.floor(this.at);
        this.at -= whole;
        this.head = (this.head + whole) & 65535;
        this.count -= whole;
      } else {
        this.playing = false;
        this.last *= 0.995;
      }
      channel[i] = this.last;
    }
    for (let c = 1; c < out[0].length; c++) out[0][c].set(channel);
    return true;
  }
}
registerProcessor('dos-sound', DosSound);
