/**
 * A QR coder small enough to travel inside a published page: byte mode, level M, versions 1 to 20.
 * Written from ISO/IEC 18004.
 */

/** Everything is inside this one function, so its own text can be put into a page (see qrSource). */
function coder(text: string): { modules: boolean[][]; svg: string } {
  // Level M: error correction words for each block, and blocks as [count, data words] pairs.
  const EC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26];
  const BLOCKS = [
    '',
    '1x16',
    '1x28',
    '1x44',
    '2x32',
    '2x43',
    '4x27',
    '4x31',
    '2x38,2x39',
    '3x36,2x37',
    '4x43,1x44',
    '1x50,4x51',
    '6x36,2x37',
    '8x37,1x38',
    '4x40,5x41',
    '5x41,5x42',
    '7x45,3x46',
    '10x46,1x47',
    '9x43,4x44',
    '3x44,11x45',
    '3x41,13x42',
  ];
  const data = Array.from(new TextEncoder().encode(text));
  let version = 0;
  let sizes: number[] = [];
  for (let v = 1; v <= 20; v++) {
    sizes = [];
    for (const part of BLOCKS[v].split(',')) {
      const [n, words] = part.split('x').map(Number);
      for (let i = 0; i < n; i++) sizes.push(words);
    }
    const room = sizes.reduce((a, b) => a + b, 0);
    if (data.length + (v < 10 ? 2 : 3) <= room) {
      version = v;
      break;
    }
  }
  if (!version) throw new Error('This is too long for a code.');
  // The bits: mode, length, data, end, padding.
  const bits: number[] = [];
  const put = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  put(4, 4);
  put(data.length, version < 10 ? 8 : 16);
  for (const b of data) put(b, 8);
  const room = sizes.reduce((a, b) => a + b, 0) * 8;
  put(0, Math.min(4, room - bits.length));
  while (bits.length % 8) bits.push(0);
  for (let pad = 0xec; bits.length < room; pad = pad === 0xec ? 0x11 : 0xec) put(pad, 8);
  const words: number[] = [];
  for (let i = 0; i < bits.length; i += 8) words.push(Number.parseInt(bits.slice(i, i + 8).join(''), 2));
  // Reed–Solomon over GF(256).
  const exp: number[] = [];
  const log: number[] = [];
  for (let i = 0, x = 1; i < 255; i++) {
    exp[i] = x;
    log[x] = i;
    x <<= 1;
    if (x & 256) x ^= 0x11d;
  }
  const times = (a: number, b: number) => (a && b ? exp[(log[a] + log[b]) % 255] : 0);
  const ec = EC[version];
  let poly = [1];
  for (let i = 0; i < ec; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= times(poly[j], exp[i]);
    }
    poly = next;
  }
  const blocks: number[][] = [];
  const checks: number[][] = [];
  let from = 0;
  for (const size of sizes) {
    const block = words.slice(from, from + size);
    from += size;
    const rest = block.concat(new Array<number>(ec).fill(0));
    for (let i = 0; i < block.length; i++) {
      const lead = rest[i];
      if (lead) for (let j = 0; j < poly.length; j++) rest[i + j] ^= times(poly[j], lead);
    }
    blocks.push(block);
    checks.push(rest.slice(block.length));
  }
  const stream: number[] = [];
  const longest = Math.max(...sizes);
  for (let i = 0; i < longest; i++) for (const b of blocks) if (i < b.length) stream.push(b[i]);
  for (let i = 0; i < ec; i++) for (const c of checks) stream.push(c[i]);
  // The picture: finders, timing, alignment, version, then the data around them.
  const n = version * 4 + 17;
  const dark: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const fixed: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const set = (r: number, c: number, on: boolean) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    dark[r][c] = on;
    fixed[r][c] = true;
  };
  for (const [r0, c0] of [
    [3, 3],
    [3, n - 4],
    [n - 4, 3],
  ])
    for (let r = -4; r <= 4; r++)
      for (let c = -4; c <= 4; c++) {
        const d = Math.max(Math.abs(r), Math.abs(c));
        set(r0 + r, c0 + c, d !== 2 && d !== 4);
      }
  for (let i = 8; i < n - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  if (version > 1) {
    const count = Math.floor(version / 7) + 2;
    const gap = Math.ceil((n - 13) / (2 * count - 2)) * 2;
    const at = [6];
    for (let p = n - 7; at.length < count; p -= gap) at.splice(1, 0, p);
    for (const r0 of at)
      for (const c0 of at) {
        if ((r0 === 6 && c0 === 6) || (r0 === 6 && c0 === n - 7) || (r0 === n - 7 && c0 === 6)) continue;
        for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(r0 + r, c0 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
      }
  }
  if (version > 6) {
    let rest = version << 12;
    for (let i = 17; i >= 12; i--) if ((rest >> i) & 1) rest ^= 0x1f25 << (i - 12);
    const code = (version << 12) | rest;
    for (let i = 0; i < 18; i++) {
      const on = ((code >> i) & 1) === 1;
      set(Math.floor(i / 3), (i % 3) + n - 11, on);
      set((i % 3) + n - 11, Math.floor(i / 3), on);
    }
  }
  const format = (mask: number, draw: (r: number, c: number, on: boolean) => void) => {
    // Level M is 00.
    let rest = mask << 10;
    for (let i = 14; i >= 10; i--) if ((rest >> i) & 1) rest ^= 0x537 << (i - 10);
    const code = ((mask << 10) | rest) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const on = ((code >> i) & 1) === 1;
      if (i < 6) draw(i, 8, on);
      else if (i < 8) draw(i + 1, 8, on);
      else draw(n - 15 + i, 8, on);
      if (i < 8) draw(8, n - 1 - i, on);
      else if (i < 9) draw(8, 7, on);
      else draw(8, 14 - i, on);
    }
    draw(n - 8, 8, true);
  };
  format(0, set);
  const free: [number, number][] = [];
  for (let right = n - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    const up = ((right + 1) & 2) === 0;
    for (let i = 0; i < n; i++) for (const c of [right, right - 1]) free.push([up ? n - 1 - i : i, c]);
  }
  let k = 0;
  for (const [r, c] of free) {
    if (fixed[r][c]) continue;
    dark[r][c] = k < stream.length * 8 && ((stream[k >> 3] >> (7 - (k & 7))) & 1) === 1;
    k++;
  }
  const masks = [
    (r: number, c: number) => (r + c) % 2 === 0,
    (r: number) => r % 2 === 0,
    (_: number, c: number) => c % 3 === 0,
    (r: number, c: number) => (r + c) % 3 === 0,
    (r: number, c: number) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r: number, c: number) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r: number, c: number) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r: number, c: number) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];
  let best: boolean[][] = dark;
  let least = Number.POSITIVE_INFINITY;
  for (let m = 0; m < 8; m++) {
    const own = dark.map((row, r) => row.map((on, c) => (fixed[r][c] ? on : on !== masks[m](r, c))));
    format(m, (r, c, on) => {
      own[r][c] = on;
    });
    // The penalties of the standard: long runs, blocks, finder look-alikes, imbalance.
    let cost = 0;
    let black = 0;
    for (let a = 0; a < n; a++)
      for (const turned of [false, true]) {
        let run = 0;
        let row = '';
        for (let b = 0; b < n; b++) {
          const on = turned ? own[b][a] : own[a][b];
          row += on ? '1' : '0';
          run = b && row[b] === row[b - 1] ? run + 1 : 1;
          if (run === 5) cost += 3;
          else if (run > 5) cost++;
          if (!turned && on) black++;
          if (!turned && a && b && own[a - 1][b] === on && own[a][b - 1] === on && own[a - 1][b - 1] === on) cost += 3;
        }
        for (const look of ['10111010000', '00001011101']) for (let p = row.indexOf(look); p >= 0; p = row.indexOf(look, p + 1)) cost += 40;
      }
    cost += Math.floor(Math.abs((black * 20) / (n * n) - 10)) * 10;
    if (cost < least) [best, least] = [own, cost];
  }
  // As an SVG, with the quiet border a code needs.
  let d = '';
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      if (!best[r][c]) continue;
      let e = c;
      while (e < n && best[r][e]) e++;
      d += `M${c + 4} ${r + 4}h${e - c}v1h-${e - c}z`;
      c = e;
    }
  const s = n + 8;
  return {
    modules: best,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${s}v${s}H0z"/><path fill="#000" d="${d}"/></svg>`,
  };
}

/** The modules of a code, row by row. Throws when the text is too long (over 666 bytes). */
export const qrModules = (text: string): boolean[][] => coder(text).modules;
export const qrSvg = (text: string): string => coder(text).svg;

/** `qrSvg` as plain script, for a page that makes codes without this app. */
export const qrSource = (): string => `var qrSvg=function(t){return (${coder.toString()})(t).svg};`;
