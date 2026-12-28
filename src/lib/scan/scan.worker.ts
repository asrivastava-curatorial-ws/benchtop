/** The heavy steps, away from the window: finding the page, measuring it, and making it flat and clean. */
import { isEmpty, type Look, looked } from './clean';
import { findPage } from './find';
import { encodeG4 } from './g4';
import { bending, gutter, leaning } from './level';
import type { Wipe } from './model';
import { type Colour, greyOf, type Quad } from './pix';
import { type Bend, flatten, type Pose } from './warp';

export type Ask =
  | { readonly do: 'open'; readonly key: string; readonly w: number; readonly h: number; readonly data: ArrayBuffer }
  | { readonly do: 'forget'; readonly key: string }
  | { readonly do: 'find'; readonly key: string }
  | { readonly do: 'measure'; readonly key: string; readonly pose: Pose }
  | { readonly do: 'gutter'; readonly key: string; readonly pose: Pose }
  | { readonly do: 'make'; readonly key: string; readonly pose: Pose; readonly look: Look; readonly wipes: readonly Wipe[]; readonly most: number; readonly fax: boolean };
export interface Measured {
  readonly fine: number;
  readonly sure: number;
  readonly bend: Bend | null;
  readonly empty: boolean;
}
export interface Made {
  readonly w: number;
  readonly h: number;
  readonly data: ArrayBuffer;
  /** Black and white, packed as a fax; and one byte for every place. */
  readonly fax: ArrayBuffer | null;
  readonly ink: ArrayBuffer | null;
}
export type Answer = { readonly id: number; readonly ok: unknown } | { readonly id: number; readonly error: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<{ id: number; ask: Ask }>) => void) | null; postMessage(message: Answer, transfer?: Transferable[]): void };
/** The pictures looked at lately; each takes 40 MB and more. */
const open = new Map<string, Colour>();
const KEEP = 3;

function answer(ask: Ask): [unknown, Transferable[]] {
  if (ask.do === 'open') {
    open.delete(ask.key);
    open.set(ask.key, { w: ask.w, h: ask.h, data: new Uint8ClampedArray(ask.data) });
    while (open.size > KEEP) open.delete(open.keys().next().value as string);
    return [true, []];
  }
  if (ask.do === 'forget') {
    open.delete(ask.key);
    return [true, []];
  }
  const p = open.get(ask.key);
  if (!p) return [null, []];
  // Used again: it goes to the end of the line.
  open.delete(ask.key);
  open.set(ask.key, p);
  if (ask.do === 'find') {
    const found = findPage(p);
    return [found satisfies { quad: Quad; sure: number } | null, []];
  }
  if (ask.do === 'gutter') return [gutter(greyOf(flatten(p, { ...ask.pose, bend: null }, 900))), []];
  if (ask.do === 'measure') {
    // Straight first, then the bend of what is left; quarter turns come last, so they are left out here.
    const plain: Pose = { ...ask.pose, turn: 0, fine: 0, bend: null };
    const first = greyOf(flatten(p, plain, 1100));
    const lean = leaning(first);
    // Sideways pages have their lines from top to bottom.
    const fine = lean.sure > 0.15 ? Math.round(lean.degrees * 100) / 100 : 0;
    const level = fine ? greyOf(flatten(p, { ...plain, fine }, 1400)) : greyOf(flatten(p, plain, 1400));
    const bent = lean.sure > 0.05 ? bending(level) : null;
    return [{ fine, sure: lean.sure, bend: bent?.bend ?? null, empty: isEmpty(first) } satisfies Measured, []];
  }
  const flat = flatten(p, ask.pose, ask.most);
  const made = looked(flat, ask.look);
  for (const b of ask.wipes) {
    const [x0, y0, x1, y1] = [Math.floor(b.x * flat.w), Math.floor(b.y * flat.h), Math.ceil((b.x + b.w) * flat.w), Math.ceil((b.y + b.h) * flat.h)];
    for (let y = Math.max(0, y0); y < Math.min(flat.h, y1); y++)
      for (let x = Math.max(0, x0); x < Math.min(flat.w, x1); x++) {
        const i = y * flat.w + x;
        made.picture.data[i * 4] = made.picture.data[i * 4 + 1] = made.picture.data[i * 4 + 2] = 255;
        if (made.ink) made.ink[i] = 0;
      }
  }
  const data = made.picture.data.buffer as ArrayBuffer;
  const fax = ask.fax && made.ink ? (encodeG4(made.ink, flat.w, flat.h).buffer as ArrayBuffer) : null;
  const ink = (made.ink?.buffer as ArrayBuffer | undefined) ?? null;
  return [{ w: flat.w, h: flat.h, data, fax, ink } satisfies Made, [data, ...(fax ? [fax] : []), ...(ink ? [ink] : [])]];
}
scope.onmessage = (e) => {
  const { id, ask } = e.data;
  try {
    const [ok, move] = answer(ask);
    scope.postMessage({ id, ok }, move);
  } catch (error) {
    scope.postMessage({ id, error: (error as Error)?.message ?? String(error) });
  }
};
