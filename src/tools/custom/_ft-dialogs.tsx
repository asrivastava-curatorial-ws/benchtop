/** Font Studio's windows: a new font, opening one, a font from handwriting, changes to many letters. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { withAccents } from '../../lib/font/accents';
import { type OpenChoice, type Opened, openFont } from '../../lib/font/engine';
import { type ReadHand, sheetsOfLetters, shownLetter } from '../../lib/font/hand';
import { addGlyphs, byCode, changeGlyphs, type Font, goodName, isEmpty, nameOf, newFont, newGlyph, removeGlyphs, SETS } from '../../lib/font/model';
import { spaced } from '../../lib/font/spacing';
import { pathData, type SubPath } from '../../lib/vector';
import { pickFiles, readBinaryFile, saveFile } from '../../platform';
import { fontFile, type InstalledFont, installedFonts } from '../../platform/fonts';
import { attempt, notify } from '../../ui/toast';
import { MENDINGS, type Mending, mend, NO_CHANGE, reshape, unite } from './_ft-ops';
import { Desk, type Listed, listFonts } from './_ft-state';
import { Sure } from './_shared';
import { Check, Dialog, Num, Pick, Slide } from './_studio';

export const ACCEPT = '.ttf,.otf,.ttc,.otc,.woff,.woff2,.zip,.ufoz,font/*';

/** What has to be chosen before a font can be opened. */
export interface Asked {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly choice: OpenChoice;
  readonly what: Exclude<Opened, { kind: 'font' }>;
}
/** Opens a font file; answers with a desk, or with what has to be asked first. */
export async function tryOpen(name: string, bytes: Uint8Array, choice: OpenChoice = {}): Promise<Desk | Asked> {
  const o = await openFont(bytes, choice);
  if (o.kind !== 'font') return { name, bytes, choice, what: o };
  return new Desk(o.font, o.base);
}

export function OpenDialog({ asked, onClose, onOpen }: { asked: Asked; onClose: () => void; onOpen: (choice: OpenChoice) => void }) {
  const { what } = asked;
  const [at, setAt] = useState<Record<string, number>>(what.kind === 'variable' ? Object.fromEntries(what.variable.axes.map((a) => [a.tag, a.normal])) : {});
  const [sets, setSets] = useState<ReadonlySet<string>>(new Set(['western']));
  if (what.kind === 'faces')
    return (
      <Dialog title="Which font of this collection?" onClose={onClose}>
        <ul class="ft-choices">
          {what.faces.map((n, i) => (
            <li key={`${n}${i}`}>
              <button type="button" class="button" onClick={() => onOpen({ ...asked.choice, number: i })}>
                {n}
              </button>
            </li>
          ))}
        </ul>
      </Dialog>
    );
  if (what.kind === 'variable')
    return (
      <Dialog
        title="Which style of this variable font?"
        onClose={onClose}
        actions={
          <button type="button" class="button button-primary" onClick={() => onOpen({ ...asked.choice, at })}>
            Open this style
          </button>
        }
      >
        <p class="ft-hint">It holds many styles between its limits. One of them is opened as a font of its own.</p>
        {what.variable.named.length > 0 && (
          <div class="ft-buttons">
            {what.variable.named.map((n) => (
              <button
                key={n.name}
                type="button"
                class="button button-small"
                aria-pressed={what.variable.axes.every((a) => (n.at[a.tag] ?? a.normal) === at[a.tag])}
                onClick={() => setAt({ ...at, ...n.at })}
              >
                {n.name}
              </button>
            ))}
          </div>
        )}
        {what.variable.axes.map((a) => (
          <Slide key={a.tag} label={a.name} value={at[a.tag]} min={a.min} max={a.max} step={a.max - a.min > 20 ? 1 : 0.1} onChange={(v) => setAt({ ...at, [a.tag]: v })} />
        ))}
      </Dialog>
    );
  const have = new Set(what.codes);
  const can = SETS.map((s) => ({ ...s, n: s.codes.filter((c) => have.has(c)).length })).filter((s) => s.n);
  const codes = [...new Set(can.filter((s) => sets.has(s.id)).flatMap((s) => s.codes.filter((c) => have.has(c))))];
  return (
    <Dialog
      title="This is a very large font"
      onClose={onClose}
      actions={
        <button type="button" class="button button-primary" disabled={!codes.length} onClick={() => onOpen({ ...asked.choice, codes: [0x20, 0xa0, ...codes] })}>
          Open {codes.length} characters
        </button>
      }
    >
      <p class="ft-hint">It has {what.count.toLocaleString('en-IN')} letters. Choose the ones to work with; they open as a font of their own, with the rules that concern them.</p>
      {can.map((s) => (
        <Check
          key={s.id}
          label={`${s.name}: ${s.n}`}
          on={sets.has(s.id)}
          onChange={(on) => {
            const next = new Set(sets);
            if (on) next.add(s.id);
            else next.delete(s.id);
            setSets(next);
          }}
        />
      ))}
    </Dialog>
  );
}

function SetPicker({ sets, onChange, title }: { sets: ReadonlySet<string>; onChange: (s: ReadonlySet<string>) => void; title: string }) {
  return (
    <fieldset class="ft-sets">
      <legend>{title}</legend>
      {SETS.map((s) => (
        <Check
          key={s.id}
          label={s.name}
          title={s.about}
          on={sets.has(s.id)}
          onChange={(on) => {
            const next = new Set(sets);
            if (on) next.add(s.id);
            else next.delete(s.id);
            onChange(next);
          }}
        />
      ))}
    </fieldset>
  );
}

/** All fonts here, a new one, one from a file or of this computer. */
export function FontsDialog({
  desk,
  onClose,
  onDesk,
  onFiles,
  onAsk,
  onHand,
}: {
  desk: Desk;
  onClose: () => void;
  onDesk: (d: Desk) => void;
  onFiles: () => void;
  onAsk: (a: Asked) => void;
  onHand: () => void;
}) {
  const [list, setList] = useState<Listed[]>([]);
  const [name, setName] = useState('My Font');
  const [sets, setSets] = useState<ReadonlySet<string>>(new Set(['basic']));
  const [installed, setInstalled] = useState<InstalledFont[]>([]);
  const [search, setSearch] = useState('');
  useEffect(() => {
    void desk.keep().then(listFonts).then(setList);
    void installedFonts().then(setInstalled, () => undefined);
  }, []);
  const found = search.trim() ? installed.filter((f) => `${f.family} ${f.style}`.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 60) : [];
  const codes = [...new Set(SETS.filter((s) => sets.has(s.id)).flatMap((s) => s.codes))].sort((a, b) => a - b);
  return (
    <Dialog title="Fonts" onClose={onClose} wide testId="ft-fonts">
      <div class="ft-fonts">
        <section>
          <h3>A new font</h3>
          <label class="ft-row">
            <span>Name</span>
            <input class="input" aria-label="Name of the font" value={name} onInput={(e) => setName(e.currentTarget.value)} />
          </label>
          <SetPicker title="Letters it will have" sets={sets} onChange={setSets} />
          <div class="ft-buttons">
            <button type="button" class="button button-primary" disabled={!codes.length || !name.trim()} onClick={() => onDesk(new Desk(newFont(name.trim(), codes), null, true))}>
              Begin with {codes.length} empty letters
            </button>
            <button type="button" class="button" onClick={onHand}>
              From handwriting…
            </button>
          </div>
        </section>
        <section>
          <h3>Open</h3>
          <button type="button" class="button" onClick={onFiles}>
            A font file…
          </button>
          <p class="ft-hint">TTF, OTF, TTC, WOFF, WOFF2, or UFO in a zip. The file itself is never changed.</p>
          {installed.length > 0 && (
            <>
              <input
                class="input"
                type="search"
                aria-label="Find a font of this computer"
                placeholder={`Find among ${installed.length} fonts of this computer`}
                value={search}
                onInput={(e) => setSearch(e.currentTarget.value)}
              />
              <ul class="ft-choices is-small">
                {found.map((f) => (
                  <li key={f.token}>
                    <button
                      type="button"
                      class="button button-small button-quiet"
                      onClick={() =>
                        attempt(async () => {
                          const r = await tryOpen(`${f.family} ${f.style}`, await fontFile(f.token));
                          if (r instanceof Desk) onDesk(r);
                          else onAsk(r);
                        })
                      }
                    >
                      {f.family} {f.style}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {list.length > 0 && (
            <>
              <h3>Fonts you have worked on</h3>
              <ul class="ft-choices">
                {list.map((l) => (
                  <li key={l.id}>
                    <button
                      type="button"
                      class="button"
                      aria-current={l.id === desk.font.id}
                      onClick={() =>
                        attempt(async () => {
                          if (l.id === desk.font.id) return onClose();
                          const d = await Desk.open(l.id);
                          if (!d) throw new Error('This font could not be read any more.');
                          onDesk(d);
                        })
                      }
                    >
                      <span>{l.name}</span>
                      <small>
                        {l.letters} letters, {new Date(l.changed).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
                      </small>
                    </button>
                    {l.id !== desk.font.id && (
                      <Sure
                        sure={`Delete ${l.name}?`}
                        onConfirm={() =>
                          attempt(async () => {
                            await Desk.remove(l.id);
                            setList(await listFonts());
                          })
                        }
                      >
                        Delete
                      </Sure>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
    </Dialog>
  );
}

/* --------------------------------------------------------------------------- many letters -- */

const COLOURS = ['', '#d97706', '#2563a8', '#17694e', '#b3261e', '#7c3aed'];
/** The same change for all chosen letters. */
export function ManyDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const names = desk.chosen;
  const [c, setC] = useState(NO_CHANGE);
  const [busy, setBusy] = useState('');
  const [end, setEnd] = useState('alt');
  const f = desk.font;
  const own = names.length;
  return (
    <Dialog title={own === 1 ? `Change ${names[0]}` : `Change ${own} letters`} onClose={onClose}>
      <div class="ft-many">
        <section>
          <h3>Shape</h3>
          <Slide label="Weight" value={c.weight} min={-60} max={80} onChange={(weight) => setC({ ...c, weight })} />
          <Slide label="Width" value={c.wide} min={40} max={200} unit="%" onChange={(wide) => setC({ ...c, wide })} />
          <Slide label="Height" value={c.high} min={40} max={200} unit="%" onChange={(high) => setC({ ...c, high })} />
          <Slide label="Slant" value={c.lean} min={-30} max={30} unit="°" onChange={(lean) => setC({ ...c, lean })} />
          <Slide label="Turn" value={c.turn} min={-180} max={180} unit="°" onChange={(turn) => setC({ ...c, turn })} />
          <Slide label="Air" value={c.air} min={-150} max={300} onChange={(air) => setC({ ...c, air })} />
          <button
            type="button"
            class="button button-primary"
            disabled={JSON.stringify(c) === JSON.stringify(NO_CHANGE)}
            onClick={() => {
              desk.edit('Change letters', (x) => {
                const y = reshape(x, names, c);
                // A font that leans as a whole says so.
                return c.lean && own > x.order.length * 0.8
                  ? { ...y, info: { ...y.info, angle: Math.round((y.info.angle - c.lean) * 10) / 10, italic: y.info.angle - c.lean < 0 }, infoChanged: true }
                  : y;
              });
              setC(NO_CHANGE);
              notify(own === 1 ? 'Changed.' : `${own} letters were changed.`);
            }}
          >
            Change {own === 1 ? 'it' : 'them'}
          </button>
        </section>
        <section>
          <h3>Mend</h3>
          <div class="ft-buttons">
            <button
              type="button"
              class="button button-small"
              disabled={!!busy}
              onClick={() =>
                attempt(async () => {
                  setBusy('…');
                  try {
                    const n = await unite(desk, names, (i, of) => i % 10 === 0 && setBusy(`${i} of ${of}`));
                    notify(n ? `${n} letters had lines to merge.` : 'There is nothing to merge.');
                  } finally {
                    setBusy('');
                  }
                })
              }
            >
              {busy ? `Merging ${busy}` : 'Merge lines'}
            </button>
            {(Object.keys(MENDINGS) as Mending[]).map((m) => (
              <button
                key={m}
                type="button"
                class="button button-small"
                title={MENDINGS[m].about}
                onClick={() => {
                  const n = mend(desk, names, m);
                  notify(n ? `${n} letters were changed.` : 'They are so already.');
                }}
              >
                {MENDINGS[m].name}
              </button>
            ))}
          </div>
          <h3>Second forms</h3>
          <div class="ft-row">
            <Pick
              label="Copies named"
              value={end}
              options={[
                ['alt', '.alt'],
                ['sc', '.sc, small capitals'],
                ['ss01', '.ss01, style set 1'],
                ['ss02', '.ss02, style set 2'],
                ['onum', '.onum, old-style figures'],
                ['tnum', '.tnum, figures of one width'],
                ['numr', '.numr, numerators'],
                ['dnom', '.dnom, denominators'],
                ['swsh', '.swsh, swashes'],
              ]}
              onChange={setEnd}
            />
            <button
              type="button"
              class="button button-small"
              onClick={() => {
                const made = names.filter((n) => n !== '.notdef' && !f.glyphs[`${n}.${end}`]);
                desk.edit('Second forms', (x) =>
                  addGlyphs(
                    x,
                    made.map((n) => ({ ...x.glyphs[n], name: goodName(`${n}.${end}`), codes: [], own: true, was: undefined })),
                  ),
                );
                desk.pick(made.map((n) => `${n}.${end}`));
                notify(`${made.length} letters were added. The page “Rules” can write what calls them up.`);
              }}
            >
              Make them
            </button>
          </div>
          <h3>Mark</h3>
          <div class="ft-buttons" role="group" aria-label="Colour of the mark">
            {COLOURS.map((x) => (
              <button
                key={x}
                type="button"
                class="ft-dot"
                style={{ '--mark': x || 'transparent' }}
                aria-label={x || 'No mark'}
                onClick={() => desk.edit('Mark', (y) => ({ ...y, glyphs: { ...y.glyphs, ...Object.fromEntries(names.map((n) => [n, { ...y.glyphs[n], mark: x }])) } }))}
              />
            ))}
          </div>
          <h3>Out of the font</h3>
          <div class="ft-buttons">
            <button type="button" class="button button-small" onClick={() => desk.edit('Empty letters', (x) => changeGlyphs(x, names, (g) => (isEmpty(g) ? g : { ...g, paths: [], parts: [] })))}>
              Empty {own === 1 ? 'it' : 'them'}
            </button>
            <button
              type="button"
              class="button button-small"
              onClick={() => {
                desk.edit('Delete letters', (x) => removeGlyphs(x, new Set(names)));
                desk.pick([]);
                onClose();
              }}
            >
              Delete {own === 1 ? 'it' : 'them'}
            </button>
          </div>
        </section>
      </div>
    </Dialog>
  );
}

/** New letters: by sets, by typing them, or by a name. */
export function AddDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const f = desk.font;
  const [sets, setSets] = useState<ReadonlySet<string>>(new Set());
  const [typed, setTyped] = useState('');
  const [make, setMake] = useState(true);
  const have = byCode(f);
  const names = typed.split(/\s+/).filter((t) => [...t].length > 1 && goodName(t) === t && /[._]|^[A-Za-z]{2,}/.test(t));
  const letters = typed
    .split(/\s+/)
    .filter((t) => !names.includes(t))
    .flatMap((t) => [...t]);
  const codes = [...new Set([...SETS.filter((s) => sets.has(s.id)).flatMap((s) => s.codes), ...letters.map((c) => c.codePointAt(0) as number)])].filter((c) => !have.has(c));
  const fresh = names.filter((n) => !f.glyphs[n]);
  const count = codes.length + fresh.length;
  return (
    <Dialog
      title="Add letters"
      onClose={onClose}
      actions={
        <button
          type="button"
          class="button button-primary"
          disabled={!count}
          onClick={() => {
            let made = 0;
            desk.edit('Add letters', (x) => {
              const w = Math.round(x.upm * 0.6);
              let y: Font = x;
              if (make) {
                const a = withAccents(y, codes);
                y = a.font;
                made = a.made.length;
              }
              return addGlyphs(y, [...codes.map((c) => newGlyph(nameOf(c), { codes: [c], width: w })), ...fresh.map((n) => newGlyph(n, { width: w }))]);
            });
            onClose();
            notify(`${count} letters were added${made ? `, ${made} of them made from others` : ''}.`);
          }}
        >
          Add {count || ''}
        </button>
      }
    >
      <SetPicker title="Sets" sets={sets} onChange={setSets} />
      <label class="ft-row">
        <span>Letters or names</span>
        <input class="input" aria-label="Letters or names" placeholder="ä ß क्ष f_i a.alt" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} />
      </label>
      <Check label="Make accented letters from their parts, where the font has them" on={make} onChange={setMake} />
    </Dialog>
  );
}
/** Fills in accented letters that are missing or empty. */
export function makeAccents(desk: Desk): void {
  const all = desk.font.order.flatMap((n) => (isEmpty(desk.font.glyphs[n]) || desk.font.glyphs[n].parts.length ? desk.font.glyphs[n].codes : []));
  let out: ReturnType<typeof withAccents> | null = null;
  desk.edit('Accented letters', (x) => {
    out = withAccents(x, all, true);
    return out.made.length ? out.font : x;
  });
  const r = out as ReturnType<typeof withAccents> | null;
  const lacks = r?.lacks.slice(0, 8).map((c) => shownLetter(String.fromCodePoint(c))) ?? [];
  notify(`${r?.made.length ? `${r.made.length} letters were made from others.` : 'No letter could be made from others.'}${lacks.length ? ` Not drawn yet: ${lacks.join(' ')}` : ''}`);
}

/* ---------------------------------------------------------------------------- handwriting -- */

const HAND_SETS = ['basic', 'western', 'central', 'indic-latin', 'devanagari', 'bengali', 'gurmukhi', 'gujarati', 'tamil', 'telugu', 'kannada', 'malayalam', 'greek', 'cyrillic'];
/** Letters to write by hand for a set: without those that are made from others. */
const writable = (id: string): string[] => {
  const set = SETS.find((s) => s.id === id);
  const accents = ['western', 'central', 'indic-latin'].includes(id);
  const list = (set?.codes ?? []).filter((c) => c > 0x20 && c !== 0xa0 && c !== 0xad && c !== 0x25cc);
  const own = accents ? list.filter((c) => String.fromCodePoint(c).normalize('NFD').length === 1) : list;
  const marks = accents ? [...new Set(list.flatMap((c) => [...String.fromCodePoint(c).normalize('NFD')].slice(1)))] : [];
  return [...own.map((c) => String.fromCodePoint(c)), ...marks];
};
export function HandDialog({ onClose, onDesk }: { onClose: () => void; onDesk: (d: Desk) => void }) {
  const [sets, setSets] = useState<ReadonlySet<string>>(new Set(['basic']));
  const [name, setName] = useState('My Hand');
  const [smooth, setSmooth] = useState(50);
  const [turns, setTurns] = useState(false);
  const [read, setRead] = useState<ReadHand[]>([]);
  const [missed, setMissed] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const pictures = useRef<{ name: string; data: ImageData }[]>([]);
  const letters = useMemo(() => [...new Set(HAND_SETS.filter((s) => sets.has(s)).flatMap(writable))], [sets]);
  const sheets = sheetsOfLetters(letters);
  const caps = 700;
  const written = useMemo(() => {
    // A sheet that comes twice counts as the second form.
    const out = new Map<string, SubPath[][]>();
    for (const r of read) for (const l of r.letters) if (l.paths) out.set(l.letter, [...(out.get(l.letter) ?? []), l.paths]);
    return out;
  }, [read]);
  const readAll = async (how: number) => {
    const { readHand } = await import('../../lib/font/hand');
    const [good, bad]: [ReadHand[], string[]] = [[], []];
    for (const [i, p] of pictures.current.entries()) {
      setBusy(`Reading ${i + 1} of ${pictures.current.length}`);
      await new Promise((r) => setTimeout(r, 20));
      const r = readHand({ w: p.data.width, h: p.data.height, data: p.data.data }, letters, caps, how / 50);
      if (r) good.push(r);
      else bad.push(p.name);
    }
    setRead(good);
    setMissed(bad);
    setBusy('');
  };
  const choose = () =>
    attempt(async () => {
      const files = await pickFiles('image/*,.pdf,.tif,.tiff');
      if (!files.length) return;
      const { picturesOf, pixels } = await import('../../lib/scan/engine');
      try {
        for (const file of files) {
          setBusy(`Opening ${file.name}`);
          const { bytes, mime } = await readBinaryFile(file);
          const all = await picturesOf(file.name, bytes, mime);
          for (const [i, p] of all.entries()) pictures.current.push({ name: all.length > 1 ? `${file.name}, page ${i + 1}` : file.name, data: await pixels(p.blob) });
        }
        await readAll(smooth);
      } finally {
        setBusy('');
      }
    });
  const print = () =>
    attempt(async () => {
      const [{ handSheets }, { drawnPdf }] = await Promise.all([import('../../lib/font/hand'), import('../../lib/form/print')]);
      await saveFile('Sheets for handwriting.pdf', await drawnPdf('Sheets for handwriting', handSheets(letters, name)), 'application/pdf');
    });
  const take = () => {
    let f = newFont(name.trim() || 'My Hand', []);
    const add: Parameters<typeof addGlyphs>[1][number][] = [];
    for (const [letter, forms] of written) {
      const c = letter.codePointAt(0) as number;
      forms.slice(0, turns ? 4 : 1).forEach((paths, i) => {
        add.push(newGlyph(i ? `${nameOf(c)}.${i === 1 ? 'alt' : `alt${i}`}` : nameOf(c), { codes: i ? [] : [c], paths, width: 600 }));
      });
    }
    f = addGlyphs({ ...f, lines: { ascender: 850, descender: -300, gap: 0, caps, small: 440 } }, add);
    // Handwriting stands a little closer than type.
    f = spaced(f, f.order, { small: 58, capital: 66 }, { joined: true });
    const wanted = [...new Set(SETS.filter((s) => sets.has(s.id)).flatMap((s) => s.codes))];
    f = withAccents(f, wanted).font;
    if (!byCode(f).has(0xa0)) f = addGlyphs(f, [newGlyph('uni00A0', { codes: [0xa0], width: f.glyphs.space.width })]);
    onDesk(new Desk(f, null, true));
    notify(`${add.length} letters came from the sheets. Look them over: click one to draw on it.`);
  };
  return (
    <Dialog
      title="A font from handwriting"
      onClose={onClose}
      wide
      testId="ft-hand"
      actions={
        <button type="button" class="button button-primary" disabled={!written.size || !!busy} onClick={take}>
          Make the font
        </button>
      }
    >
      <ol class="ft-steps">
        <li>
          <h3>Print the sheets</h3>
          <label class="ft-row">
            <span>Name</span>
            <input class="input" aria-label="Name of the font" value={name} onInput={(e) => setName(e.currentTarget.value)} />
          </label>
          <div class="ft-buttons">
            {HAND_SETS.map((id) => {
              const s = SETS.find((x) => x.id === id);
              return (
                <Check
                  key={id}
                  label={s?.name ?? id}
                  title={s?.about}
                  on={sets.has(id)}
                  onChange={(on) => {
                    const next = new Set(sets);
                    if (on) next.add(id);
                    else next.delete(id);
                    setSets(next);
                    setRead([]);
                  }}
                />
              );
            })}
          </div>
          <button type="button" class="button" disabled={!letters.length} onClick={print}>
            Save {sheets.length === 1 ? 'the sheet' : `${sheets.length} sheets`} as PDF
          </button>
          <p class="ft-hint">{letters.length} letters. Accented letters are put together by the studio from the letters and their signs.</p>
        </li>
        <li>
          <h3>Write, and photograph or scan them</h3>
          <p class="ft-hint">
            A dark pen, one letter in a box, its feet on the third line. In the picture all four black squares have to be seen; it may lie at an angle or upside down. Boxes may stay empty.
          </p>
          <div class="ft-buttons">
            <button type="button" class="button" disabled={!!busy || !letters.length} onClick={choose}>
              {busy || (read.length ? 'More pictures…' : 'Choose pictures or a PDF…')}
            </button>
            <Num label="Evenness" value={smooth} min={0} max={100} unit="%" onChange={setSmooth} />
            {read.length > 0 && (
              <button type="button" class="button button-small" disabled={!!busy} onClick={() => attempt(() => readAll(smooth))}>
                Read again
              </button>
            )}
          </div>
          {missed.length > 0 && <p class="tone-bad">No sheet was found on: {missed.join(', ')}. Are all four squares to be seen, and are the same letters chosen above as on the sheet?</p>}
          {read.length > 1 && <Check label="Sheets that come twice are second forms: the letters take turns" on={turns} onChange={setTurns} />}
        </li>
        <li>
          <h3>{written.size ? `${written.size} letters were found` : 'Look at what was found'}</h3>
          <div class="ft-found">
            {[...written].map(([letter, forms]) => (
              <figure key={letter} title={shownLetter(letter)}>
                <svg viewBox="0 -760 1300 1100" width="56" height="48" role="img" aria-label={shownLetter(letter)}>
                  <path d={pathData(forms[0], 0)} transform="scale(1,-1)" />
                </svg>
                <figcaption>{shownLetter(letter)}</figcaption>
              </figure>
            ))}
          </div>
          {written.size > 0 && letters.length > written.size && (
            <p class="ft-hint">
              Not written:{' '}
              {letters
                .filter((l) => !written.has(l))
                .slice(0, 40)
                .map(shownLetter)
                .join(' ')}
            </p>
          )}
        </li>
      </ol>
      <p class="visually-hidden" aria-live="polite">
        {busy}
      </p>
    </Dialog>
  );
}
