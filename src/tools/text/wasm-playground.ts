import { ToolError } from '../../lib/errors';
import { ALL_FEATURES, loadWabt, wabtError } from '../../lib/wabt';
import { readWasmInfo } from '../../lib/wasm-info';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `(module
  ;; Imports the playground offers: env.log_i32, env.log_f64, env.print (pointer, length)
  (import "env" "print" (func $print (param i32 i32)))
  (memory (export "memory") 1)
  (data (i32.const 0) "Counting down from the argument")

  (func $fib (export "fib") (param $n i32) (result i32)
    (if (result i32) (i32.lt_u (local.get $n) (i32.const 2))
      (then (local.get $n))
      (else
        (i32.add
          (call $fib (i32.sub (local.get $n) (i32.const 1)))
          (call $fib (i32.sub (local.get $n) (i32.const 2)))))))

  (func (export "main") (param $n i32) (result i32)
    (call $print (i32.const 0) (i32.const 31))
    (call $fib (local.get $n)))
)`;

/** Runs inside a throw-away worker so a runaway loop can be stopped. */
const RUNNER = String.raw`
self.onmessage = async (event) => {
  const { bytes, fn, args } = event.data;
  const log = [];
  let memory = null;
  const text = (ptr, len) => new TextDecoder().decode(new Uint8Array(memory.buffer, ptr, len));
  const env = {
    log_i32: (v) => log.push(String(v)),
    log_i64: (v) => log.push(String(v)),
    log_f32: (v) => log.push(String(v)),
    log_f64: (v) => log.push(String(v)),
    print: (ptr, len) => log.push(text(ptr, len)),
    abort: (msg, file, line, col) => { throw new Error('abort() called at line ' + line + ':' + col); },
  };
  const view = () => new DataView(memory.buffer);
  let exitCode = null;
  const wasi = {
    fd_write: (fd, iovs, count, written) => {
      let total = 0; let out = '';
      for (let i = 0; i < count; i++) {
        const ptr = view().getUint32(iovs + i * 8, true);
        const len = view().getUint32(iovs + i * 8 + 4, true);
        out += text(ptr, len); total += len;
      }
      log.push((fd === 2 ? '[stderr] ' : '') + out.replace(/\n$/, ''));
      view().setUint32(written, total, true);
      return 0;
    },
    proc_exit: (code) => { exitCode = code; throw new Error('__exit__'); },
    args_sizes_get: (c, s) => { view().setUint32(c, 0, true); view().setUint32(s, 0, true); return 0; },
    args_get: () => 0,
    environ_sizes_get: (c, s) => { view().setUint32(c, 0, true); view().setUint32(s, 0, true); return 0; },
    environ_get: () => 0,
    clock_time_get: (id, precision, out) => { view().setBigUint64(out, BigInt(Math.round(performance.now() * 1e6)), true); return 0; },
    random_get: (ptr, len) => { crypto.getRandomValues(new Uint8Array(memory.buffer, ptr, len)); return 0; },
    fd_close: () => 0, fd_seek: () => 70, fd_fdstat_get: () => 0, fd_read: () => 52, fd_prestat_get: () => 8, fd_prestat_dir_name: () => 28, path_open: () => 76,
  };
  try {
    const module = await WebAssembly.compile(bytes);
    const imports = {};
    for (const item of WebAssembly.Module.imports(module)) {
      const source = item.module === 'wasi_snapshot_preview1' || item.module === 'wasi_unstable' ? wasi : env;
      imports[item.module] ??= {};
      if (item.kind === 'function') imports[item.module][item.name] = source[item.name] ?? ((...a) => { log.push('[called missing import ' + item.module + '.' + item.name + '(' + a.join(', ') + ')]'); return 0; });
      else if (item.kind === 'memory') imports[item.module][item.name] = new WebAssembly.Memory({ initial: 1, maximum: 1024 });
      else if (item.kind === 'table') imports[item.module][item.name] = new WebAssembly.Table({ initial: 16, element: 'anyfunc' });
      else if (item.kind === 'global') imports[item.module][item.name] = new WebAssembly.Global({ value: 'i32', mutable: false }, 0);
    }
    const instance = await WebAssembly.instantiate(module, imports);
    memory = instance.exports.memory ?? Object.values(imports.env ?? {}).find((v) => v instanceof WebAssembly.Memory) ?? null;
    const target = instance.exports[fn];
    if (typeof target !== 'function') throw new Error('The module has no exported function called "' + fn + '".');
    const started = performance.now();
    let result;
    try {
      result = target(...args);
    } catch (error) {
      if (!(error instanceof Error && error.message === '__exit__')) throw error;
    }
    const ms = performance.now() - started;
    const shown = Array.isArray(result) ? result.map(String) : result === undefined ? [] : [String(result)];
    self.postMessage({ ok: true, result: shown, log, ms, exitCode, pages: memory ? memory.buffer.byteLength / 65536 : 0 });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error), log });
  }
};`;

interface RunReply {
  readonly ok: boolean;
  readonly result?: string[];
  readonly log: string[];
  readonly ms?: number;
  readonly exitCode?: number | null;
  readonly pages?: number;
  readonly error?: string;
}

function runIsolated(bytes: Uint8Array, fn: string, args: (number | bigint)[], timeoutMs: number): Promise<RunReply> {
  const url = URL.createObjectURL(new Blob([RUNNER], { type: 'text/javascript' }));
  const worker = new Worker(url);
  return new Promise<RunReply>((resolve) => {
    const timer = setTimeout(() => {
      worker.terminate();
      resolve({ ok: false, error: `Stopped after ${timeoutMs} ms (an endless loop, or raise the time limit).`, log: [] });
    }, timeoutMs);
    worker.onmessage = (event: MessageEvent<RunReply>) => {
      clearTimeout(timer);
      worker.terminate();
      resolve(event.data);
    };
    worker.onerror = (event) => {
      clearTimeout(timer);
      worker.terminate();
      resolve({ ok: false, error: event.message || 'The worker failed to start.', log: [] });
    };
    worker.postMessage({ bytes, fn, args });
  }).finally(() => URL.revokeObjectURL(url));
}

export default defineTextTool({
  input: { label: 'WebAssembly text (WAT) or a .wasm file', binary: true, accept: '.wat,.wast,.wasm', sample: SAMPLE },
  output: { label: 'Output' },
  options: [
    { key: 'fn', label: 'Function to call', type: 'text', default: 'main', mono: true },
    { key: 'args', label: 'Arguments', type: 'text', default: '20', placeholder: 'Comma-separated numbers', mono: true },
    { key: 'timeout', label: 'Time limit', type: 'number', default: 3000, min: 100, max: 60000, step: 100, unit: 'ms' },
    {
      key: 'show',
      label: 'Also show',
      type: 'segmented',
      choices: [
        { value: 'none', label: 'Nothing else' },
        { value: 'hex', label: 'Compiled bytes' },
        { value: 'log', label: 'Assembler log' },
      ],
      default: 'none',
    },
  ],
  mainThread: true,
  async run(input, o, ctx) {
    let bytes: Uint8Array;
    let assemblerLog = '';
    if (ctx.file && ctx.file.bytes[0] === 0 && ctx.file.bytes[1] === 0x61) bytes = ctx.file.bytes;
    else {
      const source = ctx.file ? new TextDecoder().decode(ctx.file.bytes) : input;
      if (!source.trim()) return '';
      const wabt = await loadWabt();
      let module: ReturnType<typeof wabt.parseWat> | null = null;
      try {
        module = wabt.parseWat('input.wat', source, ALL_FEATURES);
        module.resolveNames();
        module.validate();
        const binary = module.toBinary({ log: o.show === 'log', write_debug_names: true });
        bytes = binary.buffer;
        assemblerLog = binary.log;
      } catch (error) {
        throw new ToolError(wabtError(error));
      } finally {
        module?.destroy();
      }
    }
    const info = readWasmInfo(bytes);
    const exported = info.exports.filter((item) => item.kind === 'func').map((item) => item.name);
    const fn = o.fn.trim() || exported[0] || '';
    const args = o.args
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean)
      .map((a) => {
        if (/^-?\d+n$/.test(a)) return BigInt(a.slice(0, -1));
        const value = Number(a);
        if (!Number.isFinite(value)) throw new ToolError(`"${a}" is not a number. Arguments are comma-separated numbers (add n for an i64, such as 10n).`);
        return value;
      });
    const reply = await runIsolated(bytes, fn, args, o.timeout);
    const fields: Field[] = [
      { label: 'Module size', value: `${bytes.length.toLocaleString('en')} bytes` },
      { label: 'Exported functions', value: exported.join(', ') || 'none' },
    ];
    const lines = reply.log.length ? ['Printed:', ...reply.log.map((line) => `  ${line}`), ''] : [];
    if (!reply.ok) throw new ToolError(`${reply.error ?? 'The run failed.'}${lines.length ? `\n\n${lines.join('\n')}` : ''}`);
    fields.push({ label: 'Run time', value: `${(reply.ms ?? 0).toFixed(3)} ms` }, { label: 'Memory', value: `${reply.pages ?? 0} pages (64 KiB each)` });
    if (reply.exitCode !== null && reply.exitCode !== undefined) fields.push({ label: 'Exit code', value: String(reply.exitCode) });
    lines.push(`${fn}(${args.join(', ')}) → ${reply.result?.length ? reply.result.join(', ') : '(no result)'}`);
    if (o.show === 'hex')
      lines.push(
        '',
        Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
          .join(' ')
          .replace(/((?:\S+ ){16})/g, '$1\n'),
      );
    if (o.show === 'log' && assemblerLog) lines.push('', assemblerLog);
    return { output: lines.join('\n'), fields, binary: { name: 'module.wasm', mime: 'application/wasm', bytes } };
  },
});
