/** Loads WABT (the WebAssembly Binary Toolkit, compiled to WebAssembly) on first use. */
type Wabt = Awaited<ReturnType<typeof import('wabt')>>;
let loading: Promise<Wabt> | null = null;

export function loadWabt(): Promise<Wabt> {
  loading ??= import('wabt').then((module) => {
    const factory = (module as unknown as { default?: () => Promise<Wabt> }).default ?? (module as unknown as () => Promise<Wabt>);
    return factory();
  });
  return loading;
}

export const ALL_FEATURES: Record<string, boolean> = {
  exceptions: true,
  mutable_globals: true,
  sat_float_to_int: true,
  sign_extension: true,
  simd: true,
  threads: true,
  multi_value: true,
  tail_call: true,
  bulk_memory: true,
  reference_types: true,
  extended_const: true,
};

/** Runs `fn`, turning WABT's thrown text into a readable message. */
export function wabtError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text
    .replace(/^parseWat failed:\s*/i, '')
    .replace(/^readWasm failed:\s*/i, '')
    .trim();
}
