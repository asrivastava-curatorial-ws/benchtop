/** Looking into a finished DOS program: its texts, bytes and machine code, changed in place and tried at once. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { dosBytes, fromDos } from '../../lib/dos/ctext';
import { applied, type Change, codeChange, ENDS, type Facts, factsOf, findTexts, hexOf, type Line, notesOf, readListing, type Text, target, textChange, unpackLzexe } from '../../lib/dos/exe';
import type { DosFile } from '../../lib/dos/machine';
import type { Setup } from '../../lib/dos/setup';
import { assembleAt, disassemble } from '../../lib/dos/tools';
import { attempt, notify } from '../../ui/toast';
import { Pick, Tabs } from './_studio';

export interface Inside {
  readonly name: string;
  /** The program among its files. */
  readonly path: string;
  readonly files: readonly DosFile[];
  readonly setup: Setup | null;
  /** Its place on the DOS Player's shelf. */
  readonly shelf?: string;
  readonly bytes: Uint8Array;
  readonly changes: readonly Change[];
  readonly undone: readonly Change[];
}
type View = 'texts' | 'bytes' | 'code' | 'changes';
const PIECE = 200;

/* ------------------------------------------------------------------------------ texts -- */

function Texts({ bytes, onChange }: { bytes: Uint8Array; onChange: (c: Change) => void }) {
  const [least, setLeast] = useState('5');
  const [find, setFind] = useState('');
  const [most, setMost] = useState(PIECE);
  const all = useMemo(() => findTexts(bytes, Number(least)), [bytes, least]);
  const list = useMemo(() => (find ? all.filter((t) => t.text.toLowerCase().includes(find.toLowerCase())) : all), [all, find]);
  useEffect(() => setMost(PIECE), [find, least]);
  const put = (t: Text, text: string) => attempt(() => (text === t.text.replace(/\r\n/g, '\n') ? undefined : onChange(textChange(bytes, t, text))));
  return (
    <div class="dw-texts">
      <div class="dw-row">
        <input class="input" type="search" placeholder="Find a text" aria-label="Find a text" value={find} onInput={(e) => setFind(e.currentTarget.value)} />
        <Pick
          label="From"
          value={least}
          options={[
            ['3', '3 letters'],
            ['5', '5 letters'],
            ['8', '8 letters'],
            ['12', '12 letters'],
          ]}
          onChange={setLeast}
        />
        <small>{list.length === 1 ? 'One text' : `${list.length.toLocaleString('en-IN')} texts`}</small>
      </div>
      <ul>
        {list.slice(0, most).map((t) => {
          const shown = t.text.replace(/\r\n/g, '\n');
          const lines = shown.split('\n').length;
          const props = {
            class: 'input input-mono',
            'aria-label': `Text at ${hexOf(t.at)}`,
            spellcheck: false,
            title: `It ${ENDS[t.end]}: room for ${t.room} letters.`,
            maxLength: t.room,
          };
          return (
            <li key={`${t.at}-${t.text}`}>
              <code>{hexOf(t.at, 5)}</code>
              {lines > 1 ? (
                <textarea {...props} rows={Math.min(lines, 8)} defaultValue={shown} onChange={(e) => void put(t, e.currentTarget.value)} />
              ) : (
                <input {...props} type="text" defaultValue={shown} onChange={(e) => void put(t, e.currentTarget.value)} />
              )}
              <small title={ENDS[t.end]}>{t.room}</small>
            </li>
          );
        })}
      </ul>
      {list.length > most && (
        <button type="button" class="button" onClick={() => setMost(most + PIECE * 2)}>
          Show more
        </button>
      )}
      {!list.length && <p class="tool-note">{find ? 'No text holds this.' : 'No texts were found.'}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------------------ bytes -- */

const ROW = 21;
const isHex = /^[0-9a-f]$/i;
function Bytes({ bytes, before, at, onAt, onChange }: { bytes: Uint8Array; before: Uint8Array; at: number; onAt: (n: number) => void; onChange: (at: number, now: Uint8Array) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(400);
  const [letters, setLetters] = useState(false);
  const [find, setFind] = useState('');
  const [go, setGo] = useState('');
  const half = useRef(false);
  const rows = Math.ceil(bytes.length / 16);
  const show = (n: number) => {
    const el = box.current;
    if (!el) return;
    const y = Math.floor(n / 16) * ROW;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW - el.clientHeight;
  };
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const seen = new ResizeObserver(() => setHeight(el.clientHeight));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  useLayoutEffect(() => show(at), [at]);
  const move = (n: number) => {
    half.current = false;
    onAt(Math.max(0, Math.min(bytes.length - 1, n)));
  };
  const search = () => {
    const t = find.trim();
    if (!t) return;
    const want = /^(?:[0-9a-f]{2}(?:\s+|$))+$/i.test(t) && t.includes(' ') ? t.split(/\s+/).map((x) => Number.parseInt(x, 16)) : dosBytes(find);
    for (let k = 1; k <= bytes.length; k++) {
      const i = (at + k) % bytes.length;
      if (bytes[i] === want[0] && want.every((b, n) => bytes[i + n] === b)) return move(i);
    }
    notify('This is not in the program.');
  };
  const key = (e: KeyboardEvent) => {
    const page = Math.max(1, Math.floor(height / ROW) - 1) * 16;
    const to = {
      ArrowLeft: at - 1,
      ArrowRight: at + 1,
      ArrowUp: at - 16,
      ArrowDown: at + 16,
      PageUp: at - page,
      PageDown: at + page,
      Home: e.ctrlKey ? 0 : at - (at % 16),
      End: e.ctrlKey ? bytes.length - 1 : at - (at % 16) + 15,
    }[e.key];
    if (to !== undefined) {
      if (to >= 0 && to < bytes.length) move(to);
    } else if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
    else if (letters) {
      const b = dosBytes(e.key);
      onChange(at, Uint8Array.of(b[0]));
      move(at + 1);
    } else if (isHex.test(e.key)) {
      const d = Number.parseInt(e.key, 16);
      if (!half.current) {
        onChange(at, Uint8Array.of((d << 4) | (bytes[at] & 15)));
        half.current = true;
      } else {
        onChange(at, Uint8Array.of((bytes[at] & 0xf0) | d));
        move(at + 1);
      }
    } else return;
    e.preventDefault();
  };
  const first = Math.max(0, Math.floor(top / ROW) - 4);
  const last = Math.min(rows, Math.ceil((top + height) / ROW) + 4);
  return (
    <div class="dw-bytes">
      <div class="dw-row">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            search();
          }}
        >
          <input class="input" type="search" placeholder="Text, or bytes: B8 13 00" aria-label="Find a text or bytes" value={find} onInput={(e) => setFind(e.currentTarget.value)} />
          <button type="submit" class="button button-small">
            Find
          </button>
        </form>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number.parseInt(go, 16);
            if (n >= 0 && n < bytes.length) move(n);
            else notify(`The last byte is at ${hexOf(bytes.length - 1)}.`);
          }}
        >
          <input class="input input-mono dw-short" placeholder="1F0" aria-label="Go to this place" value={go} onInput={(e) => setGo(e.currentTarget.value)} />
          <button type="submit" class="button button-small">
            Go
          </button>
        </form>
        <button type="button" class="button button-small" aria-pressed={letters} onClick={() => setLetters(!letters)}>
          Type letters
        </button>
        <small>
          {hexOf(at, 5)}: {hexOf(bytes[at] ?? 0, 2)} = {bytes[at] ?? 0}
        </small>
      </div>
      <div
        class="dw-hex"
        role="grid"
        tabIndex={0}
        aria-label="The bytes of the program: arrow keys move, digits and letters from 0 to F change"
        aria-rowcount={rows}
        ref={box}
        onKeyDown={key}
        onScroll={(e) => setTop(e.currentTarget.scrollTop)}
        onClick={(e) => {
          const n = (e.target as HTMLElement).dataset.at;
          if (n) {
            setLetters((e.target as HTMLElement).dataset.letter === '1');
            move(Number(n));
          }
        }}
      >
        <div role="presentation" style={{ height: `${rows * ROW}px` }}>
          {Array.from({ length: Math.max(0, last - first) }, (_, k) => {
            const r = first + k;
            const from = r * 16;
            const cells = [...bytes.subarray(from, from + 16)];
            const mark = (i: number) => `${from + i === at ? 'is-at' : ''}${bytes[from + i] !== before[from + i] ? ' is-new' : ''}` || undefined;
            return (
              <div key={r} role="row" tabIndex={-1} aria-rowindex={r + 1} style={{ transform: `translateY(${r * ROW}px)` }}>
                <span role="rowheader" tabIndex={-1}>
                  {hexOf(from, 5)}
                </span>
                <span role="gridcell" tabIndex={-1} class="dw-hex-cells">
                  {cells.map((b, i) => (
                    <i key={i} data-at={from + i} class={mark(i)}>
                      {hexOf(b, 2)}
                    </i>
                  ))}
                </span>
                <span role="gridcell" tabIndex={-1} class="dw-hex-letters">
                  {cells.map((b, i) => (
                    <i key={i} data-at={from + i} data-letter="1" class={mark(i)}>
                      {b < 32 || b === 127 ? '·' : fromDos([b])}
                    </i>
                  ))}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------- code -- */

interface Place {
  readonly seg: number;
  readonly ip: number;
}
const PART = 6000;
function Code({ bytes, facts, onChange, onByte }: { bytes: Uint8Array; facts: Facts; onChange: (c: Change) => void; onByte: (at: number) => void }) {
  const [trail, setTrail] = useState<readonly Place[]>([{ seg: facts.cs, ip: facts.ip }]);
  const [lines, setLines] = useState<readonly Line[]>([]);
  const [at, setAt] = useState(-1);
  const [text, setText] = useState('');
  const [bits, setBits] = useState<'16' | '32'>('16');
  const [go, setGo] = useState('');
  const here = trail[trail.length - 1];
  const start = facts.image + here.seg * 16 + here.ip;
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    const end = Math.min(bytes.length, start + Math.min(PART, 0x10000 - here.ip));
    if (start < 0 || start >= bytes.length) {
      setLines([]);
      return;
    }
    void attempt(async () => {
      const text = await disassemble(bytes.slice(start, end), here.ip, bits === '32' ? 32 : 16);
      if (live) setLines(readListing(text, bytes, here.ip, start));
    });
    return () => {
      live = false;
    };
  }, [bytes, start, bits]);
  useEffect(() => {
    setAt(-1);
    if (list.current) list.current.scrollTop = 0;
  }, [start]);
  const notes = useMemo(() => notesOf(lines), [lines]);
  const fixed = useMemo(() => new Set(facts.fixes), [facts]);
  const jump = (p: Place) => setTrail([...trail.slice(-60), p]);
  const name = (p: Place) => `${facts.kind === 'com' ? '' : `${hexOf(p.seg & 0xffff)}:`}${hexOf(p.ip)}`;
  const chosen = lines[at];
  const put = () =>
    attempt(async () => {
      if (!chosen) return;
      const code = await assembleAt(text, chosen.ip, bits === '32' ? 32 : 16);
      const { change, over } = codeChange(bytes, lines, at, code, text.trim());
      const loose = [...fixed].some((f) => f >= change.at && f < change.at + change.now.length);
      onChange(change);
      if (loose) notify('DOS sets an address here while loading: these bytes will change when the program starts.', 'error');
      else if (over > 1) notify(`It is longer: the ${over === 2 ? 'line' : `${over - 1} lines`} after it went as well.`);
    });
  return (
    <div class="dw-code">
      <div class="dw-row">
        <button type="button" class="button button-small" disabled={trail.length < 2} onClick={() => setTrail(trail.slice(0, -1))}>
          Back
        </button>
        <button type="button" class="button button-small" onClick={() => jump({ seg: facts.cs, ip: facts.ip })}>
          Start of the program
        </button>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const m = /^\s*(?:([0-9a-f]{1,4})\s*:\s*)?([0-9a-f]{1,4})\s*$/i.exec(go);
            if (!m) return notify('Write a place as 0123 or 0010:0123.');
            jump({ seg: m[1] ? (Number.parseInt(m[1], 16) << 16) >> 16 : here.seg, ip: Number.parseInt(m[2], 16) });
          }}
        >
          <input
            class="input input-mono dw-short"
            placeholder={facts.kind === 'com' ? '0100' : '0000:0100'}
            aria-label="Go to this place in the code"
            value={go}
            onInput={(e) => setGo(e.currentTarget.value)}
          />
          <button type="submit" class="button button-small">
            Go
          </button>
        </form>
        <Pick
          label="Bits"
          hideLabel
          value={bits}
          options={[
            ['16', '16 bits'],
            ['32', '32 bits'],
          ]}
          onChange={setBits}
        />
        <small>from {name(here)}</small>
      </div>
      <div class="dw-lines" ref={list}>
        <table>
          <thead>
            <tr>
              <th scope="col">Place</th>
              <th scope="col">Bytes</th>
              <th scope="col">Instruction</th>
              <th scope="col">What it does</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const to = target(l.text);
              return (
                <tr key={l.at} class={i === at ? 'is-at' : undefined}>
                  <td>{hexOf(l.ip)}</td>
                  <td>
                    <button type="button" class="cl-link" title="Show these bytes" onClick={() => onByte(l.at)}>
                      {[...l.bytes.subarray(0, 7)].map((b) => hexOf(b, 2)).join(' ')}
                      {l.bytes.length > 7 ? '…' : ''}
                    </button>
                  </td>
                  <td>
                    <button
                      type="button"
                      class="cl-link"
                      aria-pressed={i === at}
                      onClick={() => {
                        setAt(i);
                        setText(l.text);
                      }}
                    >
                      {l.text}
                    </button>
                  </td>
                  <td>
                    {notes[i]}
                    {to && (
                      <button type="button" class="button button-small button-quiet" onClick={() => jump({ seg: to.seg ?? here.seg, ip: to.ip })}>
                        go there
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {lines.length > 0 && start + PART < bytes.length && (
          <button
            type="button"
            class="button"
            onClick={() => {
              const l = lines[lines.length - 3] ?? lines[lines.length - 1];
              jump({ seg: here.seg, ip: l.ip });
            }}
          >
            Further on
          </button>
        )}
        {!lines.length && <p class="tool-note">There is no code at this place.</p>}
      </div>
      <form
        class="dw-row dw-put"
        onSubmit={(e) => {
          e.preventDefault();
          void put();
        }}
      >
        <label>
          <span>{chosen ? `Instead of the line at ${hexOf(chosen.ip)}` : 'Choose an instruction to change it'}</span>
          <input class="input input-mono" disabled={!chosen} value={text} spellcheck={false} onInput={(e) => setText(e.currentTarget.value)} />
        </label>
        <button type="submit" class="button button-primary" disabled={!chosen || !text.trim()}>
          Put it in
        </button>
        <button
          type="button"
          class="button"
          disabled={!chosen}
          title="The instruction does nothing any more"
          onClick={() =>
            chosen &&
            onChange({
              at: chosen.at,
              was: bytes.slice(chosen.at, chosen.at + chosen.bytes.length),
              now: new Uint8Array(chosen.bytes.length).fill(0x90),
              what: `Code at ${hexOf(chosen.ip)}: taken out`,
            })
          }
        >
          Take it out
        </button>
      </form>
    </div>
  );
}

/* --------------------------------------------------------------------------- together -- */

export function InsideView({ it, onChange }: { it: Inside; onChange: (next: Inside) => void }) {
  const [view, setView] = useState<View>('texts');
  const [at, setAt] = useState(0);
  const now = useMemo(() => applied(it.bytes, it.changes), [it.bytes, it.changes]);
  const facts = useMemo(() => factsOf(now), [now]);
  const add = (c: Change) => onChange({ ...it, changes: [...it.changes, c], undone: [] });
  const typed = (place: number, b: Uint8Array) => {
    const last = it.changes[it.changes.length - 1];
    // Bytes typed one after another are one change.
    if (last?.what.startsWith('Bytes') && place >= last.at && place <= last.at + last.now.length && last.now.length < 64) {
      const size = Math.max(last.now.length, place - last.at + b.length);
      const next = applied(it.bytes, it.changes).slice(last.at, last.at + size);
      next.set(b, place - last.at);
      const was = applied(it.bytes, it.changes.slice(0, -1)).slice(last.at, last.at + size);
      onChange({ ...it, changes: [...it.changes.slice(0, -1), { ...last, was, now: next }], undone: [] });
    } else add({ at: place, was: now.slice(place, place + b.length), now: b, what: `Bytes at ${hexOf(place)}` });
  };
  useEffect(() => setAt(0), [it.path, it.name]);
  return (
    <div class="dw-inside">
      <dl class="dw-facts">
        <div>
          <dt>{it.path.split('/').at(-1)}</dt>
          <dd>{facts.name}</dd>
        </div>
        {facts.rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {facts.packer && (
        <p class="dw-packed" role="status">
          {facts.packer === 'LZEXE' ? (
            <>
              This program is packed with LZEXE: its texts and its code show only when it is unpacked.
              <button
                type="button"
                class="button button-small"
                onClick={() =>
                  attempt(() => {
                    onChange({ ...it, bytes: unpackLzexe(now), changes: [], undone: [] });
                    notify('Unpacked. It runs as before, and is longer.');
                  })
                }
              >
                Unpack it
              </button>
            </>
          ) : (
            `This program is packed with ${facts.packer}: its texts and its code show only after unpacking, which its own packer can do${facts.packer === 'PKLITE' ? ' (PKLITE -X)' : facts.packer === 'UPX' ? ' (upx -d)' : ''}.`
          )}
        </p>
      )}
      <Tabs
        label="What to see of the program"
        value={view}
        onChange={setView}
        items={[
          ['texts', 'Texts'],
          ['bytes', 'Bytes'],
          ['code', 'Machine code'],
          ['changes', `Changes (${it.changes.length})`],
        ]}
      />
      {view === 'texts' && <Texts bytes={now} onChange={add} />}
      {view === 'bytes' && <Bytes bytes={now} before={it.bytes} at={Math.min(at, now.length - 1)} onAt={setAt} onChange={typed} />}
      {view === 'code' && (
        <Code
          key={`${it.name}-${it.bytes.length}`}
          bytes={now}
          facts={facts}
          onChange={add}
          onByte={(n) => {
            setAt(n);
            setView('bytes');
          }}
        />
      )}
      {view === 'changes' && (
        <ul class="dw-changes">
          {it.changes.map((c, i) => (
            <li key={i}>
              <span>
                {c.what}
                <small>
                  {[...c.was.subarray(0, 10)].map((b) => hexOf(b, 2)).join(' ')} → {[...c.now.subarray(0, 10)].map((b) => hexOf(b, 2)).join(' ')}
                  {c.now.length > 10 ? ' …' : ''}
                </small>
              </span>
              <button type="button" class="button button-small" onClick={() => onChange({ ...it, changes: it.changes.filter((_, n) => n !== i), undone: [] })}>
                Take back
              </button>
            </li>
          ))}
          {!it.changes.length && <li class="is-muted">Nothing is changed yet.</li>}
        </ul>
      )}
    </div>
  );
}
