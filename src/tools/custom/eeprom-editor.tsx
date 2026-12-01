/** EEPROM image editor: a hex grid sized for common parts, typed-value inspector, fills, checksums, and Intel HEX, S-record, binary and C array in and out. */
import { useMemo, useState } from 'preact/hooks';
import { crc16Ccitt, crc16Modbus, crc32, parseIntelHex, parseSrec, sum8, toCArray, toIntelHex, toSrec, twosComplement8, xor8 } from '../../lib/romfile';
import { pickFile, saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';

const PARTS: readonly [string, number][] = [
  ['24C01 (128 B)', 128],
  ['24C02 / 93C56 (256 B)', 256],
  ['24C04 (512 B)', 512],
  ['ATmega328P EEPROM (1 KB)', 1024],
  ['24C16 (2 KB)', 2048],
  ['24C32 (4 KB)', 4096],
  ['24C64 (8 KB)', 8192],
  ['24C256 (32 KB)', 32768],
  ['24C512 (64 KB)', 65536],
];

const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, '0');
const PER_ROW = 16;
const PAGE_ROWS = 32;

function EepromEditor() {
  const [bytes, setBytes] = useState<Uint8Array>(() => {
    const b = new Uint8Array(256).fill(0xff);
    b.set(new TextEncoder().encode('VITM exhibit 07'), 0);
    b.set([0x01, 0x04, 0x00, 0x2a], 16);
    return b;
  });
  const [cursor, setCursor] = useState(0);
  const [nibble, setNibble] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [base, setBase] = useState(0);
  const [fillFrom, setFillFrom] = useState('0');
  const [fillTo, setFillTo] = useState('FF');
  const [fillValue, setFillValue] = useState('FF');
  const [find, setFind] = useState('');
  const [note, setNote] = useState('');
  const [sumFrom, setSumFrom] = useState('0');
  const [sumTo, setSumTo] = useState('');

  const setByte = (at: number, value: number): void => {
    const next = bytes.slice();
    next[at] = value & 255;
    setBytes(next);
  };
  const range = useMemo(() => {
    const a = Math.max(0, Number.parseInt(sumFrom || '0', 16) || 0);
    const b = sumTo ? Math.min(bytes.length - 1, Number.parseInt(sumTo, 16)) : bytes.length - 1;
    return bytes.subarray(a, Math.max(a, b + 1));
  }, [bytes, sumFrom, sumTo]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const read = (size: number, fn: (o: number) => string): string => (cursor + size <= bytes.length ? fn(cursor) : '—');
  const pages = Math.ceil(bytes.length / (PER_ROW * PAGE_ROWS));
  const start = page * PER_ROW * PAGE_ROWS;

  const onKey = (e: KeyboardEvent): void => {
    const move = (to: number) => {
      const c = Math.max(0, Math.min(bytes.length - 1, to));
      setCursor(c);
      setNibble(null);
      setPage(Math.floor(c / (PER_ROW * PAGE_ROWS)));
    };
    if (e.key === 'ArrowRight') move(cursor + 1);
    else if (e.key === 'ArrowLeft') move(cursor - 1);
    else if (e.key === 'ArrowDown') move(cursor + PER_ROW);
    else if (e.key === 'ArrowUp') move(cursor - PER_ROW);
    else if (/^[0-9a-fA-F]$/.test(e.key)) {
      const d = Number.parseInt(e.key, 16);
      if (nibble === null) {
        setNibble(d);
        setByte(cursor, (d << 4) | ((bytes[cursor] ?? 0) & 15));
      } else {
        setByte(cursor, (nibble << 4) | d);
        move(cursor + 1);
      }
    } else return;
    e.preventDefault();
  };

  const load = async (): Promise<void> => {
    const f = await pickFile('.hex,.ihx,.eep,.srec,.s19,.s28,.s37,.mot,.bin,.rom');
    if (!f) return;
    const name = f.name.toLowerCase();
    try {
      if (/\.(hex|ihx|eep)$/.test(name)) {
        const r = parseIntelHex(await f.text());
        setBytes(r.bytes);
        setBase(r.base);
        setNote(`${f.name}: ${r.used} bytes of data from 0x${r.base.toString(16).toUpperCase()}; gaps are FF.`);
      } else if (/\.(srec|s19|s28|s37|mot)$/.test(name)) {
        const r = parseSrec(await f.text());
        setBytes(r.bytes);
        setBase(r.base);
        setNote(`${f.name}: ${r.used} bytes from 0x${r.base.toString(16).toUpperCase()}.`);
      } else {
        setBytes(new Uint8Array(await f.arrayBuffer()));
        setBase(0);
        setNote(`${f.name}: ${f.size} bytes.`);
      }
      setCursor(0);
      setPage(0);
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section class="ws-main" data-testid="eeprom-editor">
      <div class="ws-toolbar">
        <select
          aria-label="Image size"
          value={PARTS.some(([, n]) => n === bytes.length) ? String(bytes.length) : ''}
          onChange={(e) => {
            const n = Number(e.currentTarget.value);
            const next = new Uint8Array(n).fill(0xff);
            next.set(bytes.subarray(0, n));
            setBytes(next);
            setCursor(Math.min(cursor, n - 1));
            setPage(0);
          }}
        >
          <option value="" disabled>
            {bytes.length} bytes
          </option>
          {PARTS.map(([label, n]) => (
            <option key={n} value={n}>
              {label}
            </option>
          ))}
        </select>
        <button type="button" class="button button-small" onClick={() => void load()}>
          Open…
        </button>
        <span class="grow ws-muted">{note}</span>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('eeprom.bin', bytes, 'application/octet-stream')}>
          Save .bin
        </button>
        <button type="button" class="button button-small button-quiet" data-testid="ee-save-hex" onClick={() => void saveFile('eeprom.hex', toIntelHex(bytes, base), 'text/plain')}>
          Intel HEX
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('eeprom.srec', toSrec(bytes, base), 'text/plain')}>
          S-record
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('eeprom.h', toCArray(bytes), 'text/x-c')}>
          C array
        </button>
      </div>
      <div class="ws-grid2">
        <div>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the grid takes hex digits and arrow keys */}
          <div class="ee-grid mono" role="group" tabIndex={0} onKeyDown={onKey} data-testid="ee-grid" aria-label="Memory bytes; type hex digits to edit, arrows to move">
            {Array.from({ length: PAGE_ROWS }, (_, r) => {
              const rowAt = start + r * PER_ROW;
              if (rowAt >= bytes.length) return null;
              const row = bytes.subarray(rowAt, rowAt + PER_ROW);
              return (
                <div key={rowAt} class="ee-row">
                  <span class="ws-muted">{(base + rowAt).toString(16).toUpperCase().padStart(4, '0')}</span>
                  {Array.from(row, (b, i) => (
                    <button key={i} type="button" tabIndex={-1} class={`ee-cell${rowAt + i === cursor ? ' is-active' : ''}${b === 0xff ? ' is-blank' : ''}`} onClick={() => setCursor(rowAt + i)}>
                      {hex2(b)}
                    </button>
                  ))}
                  <span class="ee-ascii">{Array.from(row, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '·')).join('')}</span>
                </div>
              );
            })}
          </div>
          {pages > 1 && (
            <div class="ws-toolbar">
              <button type="button" class="button button-small" disabled={page === 0} onClick={() => setPage(page - 1)}>
                ◀
              </button>
              <span>
                Page {page + 1} of {pages}
              </span>
              <button type="button" class="button button-small" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
                ▶
              </button>
            </div>
          )}
        </div>
        <div class="ws-col">
          <strong>
            At 0x{(base + cursor).toString(16).toUpperCase()} ({cursor})
          </strong>
          <table class="ws-table" data-testid="ee-inspector">
            <tbody>
              {(
                [
                  ['uint8', read(1, (o) => String(view.getUint8(o)))],
                  ['int8', read(1, (o) => String(view.getInt8(o)))],
                  ['uint16 LE / BE', read(2, (o) => `${view.getUint16(o, true)} / ${view.getUint16(o, false)}`)],
                  ['int16 LE', read(2, (o) => String(view.getInt16(o, true)))],
                  ['uint32 LE / BE', read(4, (o) => `${view.getUint32(o, true)} / ${view.getUint32(o, false)}`)],
                  ['float32 LE', read(4, (o) => String(Number(view.getFloat32(o, true).toPrecision(7))))],
                  ['binary', read(1, (o) => view.getUint8(o).toString(2).padStart(8, '0'))],
                  ['text', read(1, (o) => new TextDecoder().decode(bytes.subarray(o, Math.min(bytes.length, o + 16))).replace(/[^\x20-\x7e]/g, '·'))],
                ] as const
              ).map(([k, v]) => (
                <tr key={k}>
                  <th>{k}</th>
                  <td class="mono">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <strong>Fill</strong>
          <div class="ws-toolbar">
            <input class="mono" size={6} value={fillFrom} aria-label="Fill from (hex)" onInput={(e) => setFillFrom(e.currentTarget.value)} />
            to
            <input class="mono" size={6} value={fillTo} aria-label="Fill to (hex)" onInput={(e) => setFillTo(e.currentTarget.value)} />
            with
            <input class="mono" size={3} value={fillValue} aria-label="Fill value (hex byte)" onInput={(e) => setFillValue(e.currentTarget.value)} />
            <button
              type="button"
              class="button button-small"
              onClick={() => {
                const a = Number.parseInt(fillFrom, 16);
                const b = Number.parseInt(fillTo, 16);
                const v = Number.parseInt(fillValue, 16);
                if ([a, b, v].some(Number.isNaN)) return setNote('Fill takes hex numbers.');
                const next = bytes.slice();
                next.fill(v & 255, Math.max(0, a), Math.min(bytes.length, b + 1));
                setBytes(next);
              }}
            >
              Fill
            </button>
          </div>
          <strong>Find</strong>
          <form
            class="ws-toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              const needle =
                /^[0-9a-f\s]+$/i.test(find) && find.replace(/\s/g, '').length % 2 === 0
                  ? Uint8Array.from((find.replace(/\s/g, '').match(/../g) ?? []).map((h) => Number.parseInt(h, 16)))
                  : new TextEncoder().encode(find);
              if (!needle.length) return;
              for (let k = 1; k <= bytes.length; k++) {
                const at = (cursor + k) % bytes.length;
                if (needle.every((b, j) => bytes[at + j] === b)) {
                  setCursor(at);
                  setPage(Math.floor(at / (PER_ROW * PAGE_ROWS)));
                  return setNote(`Found at 0x${(base + at).toString(16).toUpperCase()}.`);
                }
              }
              setNote('Not found.');
            }}
          >
            <input class="mono grow" value={find} placeholder="hex bytes (DE AD) or text" aria-label="Find" onInput={(e) => setFind(e.currentTarget.value)} />
            <button type="submit" class="button button-small">
              Next
            </button>
          </form>
          <strong>Checksums</strong>
          <div class="ws-toolbar">
            from
            <input class="mono" size={6} value={sumFrom} aria-label="Checksum from (hex)" onInput={(e) => setSumFrom(e.currentTarget.value)} />
            to
            <input class="mono" size={6} value={sumTo} placeholder="end" aria-label="Checksum to (hex)" onInput={(e) => setSumTo(e.currentTarget.value)} />
          </div>
          <table class="ws-table" data-testid="ee-checksums">
            <tbody>
              {(
                [
                  ['8-bit sum', `0x${hex2(sum8(range))}`],
                  ["Two's-complement byte", `0x${hex2(twosComplement8(range))}`],
                  ['XOR', `0x${hex2(xor8(range))}`],
                  ['CRC-16/CCITT-FALSE', `0x${crc16Ccitt(range).toString(16).toUpperCase().padStart(4, '0')}`],
                  ['CRC-16/MODBUS', `0x${crc16Modbus(range).toString(16).toUpperCase().padStart(4, '0')}`],
                  ['CRC-32', `0x${crc32(range).toString(16).toUpperCase().padStart(8, '0')}`],
                ] as const
              ).map(([k, v]) => (
                <tr key={k}>
                  <th>{k}</th>
                  <td class="mono">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

export default defineWorkspaceTool(EepromEditor);
