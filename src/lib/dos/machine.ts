/** A DOS computer in a frame: starts programs in public/dos/player.html and speaks to it. */

export interface DosFile {
  readonly path: string;
  readonly contents: Uint8Array;
}
export type Engine = 'dosbox' | 'dosbox-x';
export interface Tree {
  readonly name: string;
  readonly size: number | null;
  readonly nodes: readonly Tree[] | null;
}
export interface Look {
  smooth: boolean;
  /** The picture as wide as on a monitor of that time, 4 to 3. */
  aspect: boolean;
  /** The mouse belongs to the program until Ctrl+F10. */
  lock: boolean;
}
export interface MachineEvents {
  size?: (width: number, height: number) => void;
  out?: (text: string) => void;
  said?: (kind: string, text: string) => void;
  exit?: () => void;
  leave?: () => void;
  lock?: (on: boolean) => void;
}
type Message = { n?: number; value?: unknown; error?: string; event?: string; [k: string]: unknown };

export class Machine {
  private port: MessagePort | null = null;
  private readonly waiting = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>();
  private n = 0;
  private readonly ready: Promise<void>;
  private readonly off: () => void;
  running = false;

  constructor(
    readonly frame: HTMLIFrameElement,
    public on: MachineEvents = {},
  ) {
    let done = () => {};
    this.ready = new Promise((ok) => {
      done = ok;
    });
    const hello = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || e.data !== 'dos-ready') return;
      const channel = new MessageChannel();
      this.port = channel.port1;
      this.port.onmessage = (m) => this.heard(m.data as Message, done);
      frame.contentWindow?.postMessage('dos-port', '*', [channel.port2]);
    };
    addEventListener('message', hello);
    this.off = () => removeEventListener('message', hello);
    frame.src = `${import.meta.env.BASE_URL}dos/player.html`;
  }
  private heard(m: Message, ready: () => void): void {
    if (m.n !== undefined) {
      const w = this.waiting.get(m.n);
      this.waiting.delete(m.n);
      if (m.error !== undefined) w?.no(new Error(m.error));
      else w?.ok(m.value as never);
      return;
    }
    if (m.event === 'ready') ready();
    else if (m.event === 'size') this.on.size?.(m.width as number, m.height as number);
    else if (m.event === 'out') this.on.out?.(m.text as string);
    else if (m.event === 'said') this.on.said?.(m.kind as string, m.text as string);
    else if (m.event === 'leave') this.on.leave?.();
    else if (m.event === 'lock') this.on.lock?.(m.on as boolean);
    else if (m.event === 'exit') {
      this.running = false;
      this.on.exit?.();
    }
  }
  async ask<T>(what: string, more: Record<string, unknown> = {}): Promise<T> {
    await this.ready;
    const n = ++this.n;
    return new Promise<T>((ok, no) => {
      this.waiting.set(n, { ok, no });
      this.port?.postMessage({ n, do: what, ...more });
    });
  }
  async start(engine: Engine, conf: string | null, files: readonly DosFile[], bundle: Uint8Array | null = null): Promise<{ width: number; height: number }> {
    const size = await this.ask<{ width: number; height: number }>('start', { engine, conf, files, bundle });
    this.running = true;
    this.on.size?.(size.width, size.height);
    return size;
  }
  async stop(): Promise<void> {
    this.running = false;
    await this.ask('stop');
  }
  look = (to: Partial<Look>): Promise<void> => this.ask('look', { to });
  /** A name such as cycles:3000, speed:2 or fast_forward:1. */
  signal = (name: string): Promise<void> => this.ask('signal', { name });
  key = (code: string, down: boolean): Promise<void> => this.ask('key', { code, down });
  type = (text: string): Promise<void> => this.ask('type', { text });
  tree = (): Promise<Tree | null> => this.ask('tree');
  read = (path: string): Promise<Uint8Array> => this.ask('read', { path });
  write = (path: string, contents: Uint8Array): Promise<void> => this.ask('write', { path, contents });
  remove = (path: string): Promise<boolean> => this.ask('remove', { path });
  picture = (): Promise<Uint8Array> => this.ask('picture');
  program = (): Promise<string> => this.ask('program');
  focus(): void {
    this.frame.focus();
    this.frame.contentWindow?.focus();
    void this.ask('focus');
  }
  dispose(): void {
    this.off();
    this.port?.close();
    for (const w of this.waiting.values()) w.no(new Error('The DOS window was closed.'));
    this.waiting.clear();
    this.frame.removeAttribute('src');
  }
}
/** Files of a tree as paths, without js-dos's own settings. */
export function filesOf(t: Tree | null, before = ''): { path: string; size: number }[] {
  return (t?.nodes ?? []).flatMap((n) => (n.name === '.jsdos' && !before ? [] : n.nodes ? filesOf(n, `${before}${n.name}/`) : [{ path: before + n.name, size: n.size ?? 0 }]));
}
