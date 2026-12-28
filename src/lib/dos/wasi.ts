/** Runs a command-line program that was compiled to WebAssembly (WASI) with files that are kept in memory. */

/** Files by path, without a slash in front: "MAIN.C", "include/stdio.h". */
export type Files = Map<string, Uint8Array>;
export interface Ran {
  code: number;
  out: string;
  err: string;
}
const OK = 0;
const BADF = 8;
const EXIST = 20;
const NOENT = 44;
const SPIPE = 70;

class Exit extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}
interface Open {
  path: string;
  at: number;
  append: boolean;
  /** What is written, with room to grow. */
  data: Uint8Array;
  size: number;
  changed: boolean;
}

export async function runWasi(module: WebAssembly.Module, args: readonly string[], files: Files, input = ''): Promise<Ran> {
  let memory: WebAssembly.Memory;
  const view = () => new DataView(memory.buffer);
  const bytes = () => new Uint8Array(memory.buffer);
  const enc = new TextEncoder();
  const said: Record<number, Uint8Array[]> = { 1: [], 2: [] };
  const stdin = enc.encode(input);
  let read = 0;
  const open = new Map<number, Open>();
  let next = 4;
  const clean = (p: string) => p.replace(/^(?:\.?\/)+/, '');
  const text = (at: number, length: number) => new TextDecoder().decode(bytes().slice(at, at + length));
  const strings = (list: readonly string[]) => {
    const all = list.map((s) => enc.encode(`${s}\0`));
    return {
      sizes: (count: number, size: number) => {
        view().setUint32(count, all.length, true);
        view().setUint32(
          size,
          all.reduce((n, b) => n + b.length, 0),
          true,
        );
        return OK;
      },
      get: (pointers: number, buffer: number) => {
        let at = buffer;
        all.forEach((b, i) => {
          view().setUint32(pointers + i * 4, at, true);
          bytes().set(b, at);
          at += b.length;
        });
        return OK;
      },
    };
  };
  const argv = strings(args);
  const env = strings([]);
  const pieces = (at: number, count: number) => Array.from({ length: count }, (_, i) => [view().getUint32(at + i * 8, true), view().getUint32(at + i * 8 + 4, true)] as const);
  const close = (fd: number) => {
    const f = open.get(fd);
    if (!f) return fd <= 3 ? OK : BADF;
    if (f.changed) files.set(f.path, f.data.slice(0, f.size));
    open.delete(fd);
    return OK;
  };
  const stat = (at: number, kind: number, size: number) => {
    bytes().fill(0, at, at + 64);
    view().setUint8(at + 16, kind);
    view().setBigUint64(at + 24, 1n, true);
    view().setBigUint64(at + 32, BigInt(size), true);
    return OK;
  };
  const calls: Record<string, (...a: never[]) => number> = {
    args_sizes_get: argv.sizes,
    args_get: argv.get,
    environ_sizes_get: env.sizes,
    environ_get: env.get,
    proc_exit: (code: number) => {
      throw new Exit(code);
    },
    clock_time_get: (_id: number, _p: bigint, at: number) => {
      view().setBigUint64(at, BigInt(Date.now()) * 1000000n, true);
      return OK;
    },
    clock_res_get: (_id: number, at: number) => {
      view().setBigUint64(at, 1000000n, true);
      return OK;
    },
    random_get: (at: number, length: number) => {
      bytes().fill(7, at, at + length);
      return OK;
    },
    fd_prestat_get: (fd: number, at: number) => {
      if (fd !== 3) return BADF;
      view().setUint32(at, 0, true);
      view().setUint32(at + 4, 1, true);
      return OK;
    },
    fd_prestat_dir_name: (_fd: number, at: number) => {
      bytes()[at] = 0x2f;
      return OK;
    },
    fd_fdstat_get: (fd: number, at: number) => {
      if (fd > 3 && !open.has(fd)) return BADF;
      bytes().fill(0, at, at + 24);
      view().setUint8(at, fd < 3 ? 2 : fd === 3 ? 3 : 4);
      view().setBigUint64(at + 8, 0x1fffffffn, true);
      view().setBigUint64(at + 16, 0x1fffffffn, true);
      return OK;
    },
    fd_fdstat_set_flags: () => OK,
    fd_filestat_get: (fd: number, at: number) => {
      const f = open.get(fd);
      return f ? stat(at, 4, f.size) : fd <= 3 ? stat(at, fd === 3 ? 3 : 2, 0) : BADF;
    },
    fd_filestat_set_size: (fd: number, size: bigint) => {
      const f = open.get(fd);
      if (!f) return BADF;
      grow(f, Number(size));
      f.data.fill(0, Number(size));
      f.size = Number(size);
      f.changed = true;
      return OK;
    },
    path_filestat_get: (_fd: number, _flags: number, p: number, n: number, at: number) => {
      const path = clean(text(p, n));
      const f = files.get(path);
      if (f) return stat(at, 4, f.length);
      return !path || [...files.keys()].some((k) => k.startsWith(`${path}/`)) ? stat(at, 3, 0) : NOENT;
    },
    path_open: (_fd: number, _look: number, p: number, n: number, how: number, rights: bigint, _inherit: bigint, flags: number, at: number) => {
      const path = clean(text(p, n));
      const old = files.get(path);
      if (!old && !(how & 1)) return NOENT;
      if (old && how & 4) return EXIST;
      const fresh = !old || (how & 8) !== 0;
      const write = (rights & 64n) !== 0n;
      const data = fresh ? new Uint8Array(4096) : write ? old.slice() : old;
      const f: Open = { path, at: 0, append: (flags & 1) !== 0, data, size: fresh ? 0 : old.length, changed: fresh };
      if (fresh) files.set(path, new Uint8Array());
      open.set(next, f);
      view().setUint32(at, next++, true);
      return OK;
    },
    path_unlink_file: (_fd: number, p: number, n: number) => (files.delete(clean(text(p, n))) ? OK : NOENT),
    path_create_directory: () => OK,
    path_remove_directory: () => OK,
    path_rename: (_a: number, p: number, n: number, _b: number, q: number, m: number) => {
      const f = files.get(clean(text(p, n)));
      if (!f) return NOENT;
      files.set(clean(text(q, m)), f);
      files.delete(clean(text(p, n)));
      return OK;
    },
    path_readlink: () => 28,
    fd_readdir: (_fd: number, _b: number, _n: number, _c: bigint, at: number) => {
      view().setUint32(at, 0, true);
      return OK;
    },
    fd_close: close,
    fd_sync: () => OK,
    fd_seek: (fd: number, by: bigint, from: number, at: number) => {
      const f = open.get(fd);
      if (!f) return fd < 3 ? SPIPE : BADF;
      const to = Number(by) + (from === 0 ? 0 : from === 1 ? f.at : f.size);
      if (to < 0) return 28;
      f.at = to;
      view().setBigUint64(at, BigInt(to), true);
      return OK;
    },
    fd_tell: (fd: number, at: number) => {
      const f = open.get(fd);
      if (!f) return BADF;
      view().setBigUint64(at, BigInt(f.at), true);
      return OK;
    },
    fd_read: (fd: number, at: number, count: number, done: number) => {
      const f = open.get(fd);
      if (!f && fd !== 0) return BADF;
      let n = 0;
      for (const [to, length] of pieces(at, count)) {
        const part = f ? f.data.subarray(f.at, Math.min(f.size, f.at + length)) : stdin.subarray(read, read + length);
        bytes().set(part, to);
        if (f) f.at += part.length;
        else read += part.length;
        n += part.length;
        if (part.length < length) break;
      }
      view().setUint32(done, n, true);
      return OK;
    },
    fd_write: (fd: number, at: number, count: number, done: number) => {
      const f = open.get(fd);
      if (!f && !said[fd]) return BADF;
      let n = 0;
      for (const [from, length] of pieces(at, count)) {
        const part = bytes().slice(from, from + length);
        if (f) {
          if (f.append) f.at = f.size;
          grow(f, f.at + length);
          f.data.set(part, f.at);
          f.at += length;
          f.size = Math.max(f.size, f.at);
          f.changed = true;
        } else said[fd].push(part);
        n += length;
      }
      view().setUint32(done, n, true);
      return OK;
    },
    poll_oneoff: () => 52,
    sched_yield: () => OK,
  };
  const known = new Proxy(calls, { get: (o, k) => o[k as string] ?? (() => 52) });
  const wants = Object.fromEntries(WebAssembly.Module.imports(module).map((i) => [i.name, known[i.name]]));
  const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wants });
  memory = instance.exports.memory as WebAssembly.Memory;
  let code = 0;
  try {
    (instance.exports._start as () => void)();
  } catch (e) {
    if (!(e instanceof Exit)) throw e;
    code = e.code;
  }
  for (const fd of [...open.keys()]) close(fd);
  const whole = (parts: Uint8Array[]) => new TextDecoder().decode(joined(parts));
  return { code, out: whole(said[1]), err: whole(said[2]) };
}
function grow(f: Open, size: number): void {
  if (size <= f.data.length) return;
  const more = new Uint8Array(Math.max(size, f.data.length * 2));
  more.set(f.data.subarray(0, f.size));
  f.data = more;
}
function joined(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
