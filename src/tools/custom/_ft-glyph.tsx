/** Font Studio's page for one letter: the drawing board with its tools, and everything about the letter beside it. */
import { useEffect, useState } from 'preact/hooks';
import { madeOf, partsFor } from '../../lib/font/accents';
import { boxOf, fromSvg, joined, kinded, lined, openedAt, placeOf, startingAt, toSvg, transformed } from '../../lib/font/edit';
import { byCode, drawn, goodName, nameOf, outlineOf, renameGlyph, sidesOf, usersOf, withLeft, withRight } from '../../lib/font/model';
import { directed } from '../../lib/font/shape';
import { copyText, pickFile, readClipboardText } from '../../platform';
import { fontFamilies } from '../../platform/fonts';
import { attempt, notify } from '../../ui/toast';
import { Board, type BoardChoice, boardClipboard, TOOLS } from './_ft-draw';
import { MENDINGS, type Mending, mend, NO_CHANGE, reshape, traced, unite } from './_ft-ops';
import { charOf, type Desk } from './_ft-state';
import { CommitInput } from './_shared';
import { Check, Num, Pick, Slide, Splitter } from './_studio';

const hex = (c: number) => `U+${c.toString(16).toUpperCase().padStart(4, '0')}`;
/** "A", "U+0041 U+0391" or "a b": the characters that a letter stands for. */
export function codesIn(text: string): number[] {
  const out: number[] = [];
  for (const t of text
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)) {
    const m = /^(?:U\+|0x)([0-9a-f]{1,6})$/i.exec(t);
    if (m) out.push(Number.parseInt(m[1], 16));
    else out.push(...[...t].map((c) => c.codePointAt(0) as number));
  }
  return [...new Set(out)].filter((c) => c > 0 && c <= 0x10ffff && !(c >= 0xd800 && c <= 0xdfff));
}

/** Copies the chosen lines (or all) for this and other programs. */
export async function copyLines(desk: Desk): Promise<void> {
  const g = desk.glyph;
  const of = new Set([...desk.nodes].map((k) => placeOf(k)[0]));
  const paths = of.size ? g.paths.filter((_, i) => of.has(i)) : g.paths.length ? g.paths : outlineOf(desk.font, g);
  if (!paths.length) throw new Error('This letter has no outline to copy.');
  boardClipboard.paths = paths;
  await copyText(toSvg(paths));
}
/** Outlines from the clipboard: from another letter, or from a drawing program. */
export async function pasteLines(desk: Desk): Promise<void> {
  const text = await readClipboardText().catch(() => '');
  const paths = text.trim() ? fromSvg(text, desk.font.lines.caps) : boardClipboard.paths;
  const put = paths.length ? paths : boardClipboard.paths;
  if (!put.length) throw new Error('There is no outline in the clipboard: copy a letter here, or a drawing as SVG.');
  desk.drawPaths('Paste', (all) => [...all, ...put]);
  const from = desk.glyph.paths.length - put.length;
  desk.pickNodes(put.flatMap((p, i) => p.nodes.map((_, n) => `${from + i}:${n}`)));
}

export function GlyphView({ desk, choice, onChoice }: { desk: Desk; choice: BoardChoice; onChoice: (c: BoardChoice) => void }) {
  const [side, setSide] = useState(300);
  const tool = TOOLS.find((t) => t.id === choice.tool);
  return (
    <div class="ft-glyph" style={{ '--side': `${side}px` }}>
      <div class="ft-tools" role="toolbar" aria-label="Tools" aria-orientation="vertical">
        {TOOLS.map((t) => (
          <button key={t.id} type="button" class="ft-tool" aria-pressed={choice.tool === t.id} title={`${t.name} (${t.key})\n${t.about}`} onClick={() => onChoice({ ...choice, tool: t.id })}>
            <ToolSign id={t.id} />
            <span>{t.name}</span>
          </button>
        ))}
      </div>
      <div class="ft-middle">
        <div class="ft-bar">
          <button type="button" class="button button-small button-quiet" aria-label="The letter before" title="The letter before (Page Up)" onClick={() => desk.go(-1)}>
            ‹
          </button>
          <strong class="ft-open">{charOf(desk.glyph) || desk.at}</strong>
          <button type="button" class="button button-small button-quiet" aria-label="The next letter" title="The next letter (Page Down)" onClick={() => desk.go(1)}>
            ›
          </button>
          {choice.tool === 'brush' && (
            <>
              <Num label="Width" value={choice.brush} min={5} max={400} unit="units" onChange={(brush) => onChoice({ ...choice, brush })} />
              <Check label="Pressure" on={choice.pressure} onChange={(pressure) => onChoice({ ...choice, pressure })} />
            </>
          )}
          <span class="is-gap" />
          <Check label="Filled" on={choice.solid} onChange={(solid) => onChoice({ ...choice, solid })} />
          <Check label="Neighbours" on={choice.beside} onChange={(beside) => onChoice({ ...choice, beside })} />
          <Check label="Catch lines" title="Points stop at the font’s lines and at other points" on={choice.snap} onChange={(snap) => onChoice({ ...choice, snap })} />
        </div>
        <Board desk={desk} choice={choice} onChoice={onChoice} />
        <p class="ft-about">{tool?.about}</p>
      </div>
      <Splitter label="Width of the settings" value={side} min={250} max={460} onChange={setSide} side="after" />
      <div class="ft-side">
        <GlyphPanel key={desk.at} desk={desk} choice={choice} onChoice={onChoice} />
      </div>
    </div>
  );
}

function ToolSign({ id }: { id: string }) {
  const d: Record<string, string> = {
    select: 'M5 3l12 9-6 1 3 6-2 1-3-6-4 4z',
    pen: 'M12 3l5 9-3 6H10l-3-6zM12 3v8M10 18h4v3h-4z',
    brush: 'M20 3c-6 2-10 6-12 10 2 0 3 1 3 3 4-2 8-7 9-13zM7 14c-3 0-2 4-5 5 3 2 8 1 8-2 0-2-1-3-3-3z',
    rect: 'M4 6h16v12H4z',
    oval: 'M12 5c5 0 8 3 8 7s-3 7-8 7-8-3-8-7 3-7 8-7z',
    anchor: 'M12 3v18M3 12h18M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
    measure: 'M3 15L15 3l6 6L9 21zM7 11l2 2M10 8l3 3M13 5l2 2',
    hand: 'M8 12V6a1.5 1.5 0 0 1 3 0v5V4.5a1.5 1.5 0 0 1 3 0V11V6a1.5 1.5 0 0 1 3 0v8c0 4-2 7-6 7-3 0-5-2-7-6-1-2 1-3 2-2z',
  };
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d={d[id]} />
    </svg>
  );
}

function GlyphPanel({ desk, choice, onChoice }: { desk: Desk; choice: BoardChoice; onChoice: (c: BoardChoice) => void }) {
  const f = desk.font;
  const g = desk.glyph;
  const sides = sidesOf(f, g.name);
  const box = desk.nodes.size ? boxOf(g.paths, desk.nodes) : null;
  const users = usersOf(f, g.name);
  const code = g.codes.find((c) => madeOf(c));
  const [amount, setAmount] = useState(10);
  const [families, setFamilies] = useState<string[]>([]);
  const [add, setAdd] = useState('');
  const [trace, setTrace] = useState({ level: 0.5, smooth: 0.4 });
  useEffect(() => void fontFamilies().then(setFamilies), []);
  const behind = desk.behind.get(g.name);
  const at = (m: [number, number, number, number, number, number], name: string) => desk.drawPaths(name, (p) => transformed(p, desk.nodes, m), name);
  const mid = box ?? drawn(f, g.name).box ?? { x: 0, y: 0, w: 0, h: 0 };
  const [cx, cy] = [mid.x + mid.w / 2, mid.y + mid.h / 2];
  const one = desk.nodes.size === 1 ? placeOf([...desk.nodes][0]) : null;
  const openPicture = () =>
    attempt(async () => {
      const file = await pickFile('image/*');
      if (!file) return;
      const image = await createImageBitmap(file);
      const k = (f.lines.caps * 1.1) / image.height;
      desk.behind.set(g.name, { image, x: 0, y: 0, k, seen: 0.45 });
      desk.tell();
    });
  const change = (c: Partial<typeof NO_CHANGE>, name: string) => desk.edit(name, (x) => reshape(x, [g.name], { ...NO_CHANGE, ...c }));
  return (
    <>
      <section class="ft-sec">
        <h2>Letter</h2>
        <label class="ft-row">
          <span>Name</span>
          <CommitInput
            class="input"
            type="text"
            aria-label="Name of the letter"
            value={g.name}
            onCommit={(t) => {
              const to = goodName(t);
              if (!to || to === g.name) return;
              if (f.glyphs[to]) return notify(`There is a letter named ${to} already.`, 'error');
              desk.edit('Rename a letter', (x) => renameGlyph(x, g.name, to));
              desk.choose(to);
            }}
          />
        </label>
        <label class="ft-row">
          <span>Characters</span>
          <CommitInput
            class="input"
            type="text"
            aria-label="Characters"
            value={g.codes.map((c) => (c > 0x20 && c < 0x300 ? String.fromCodePoint(c) : hex(c))).join(' ')}
            onCommit={(t) => {
              const codes = codesIn(t);
              const taken = codes.map((c) => byCode(f).get(c)).find((n) => n && n !== g.name);
              desk.draw('Characters', (x) => ({ ...x, codes }));
              if (taken) notify(`${taken} stands for one of these too. A character can have one letter only.`, 'info');
            }}
          />
        </label>
        <div class="ft-nums">
          <Num label="Left" value={sides.left} step={1} onChange={(v) => desk.edit('White at the left', (x) => withLeft(x, g.name, Math.round(v)), 'left')} />
          <Num label="Width" value={g.width} min={0} max={f.upm * 8} onChange={(v) => desk.draw('Width', (x) => ({ ...x, width: Math.round(v) }), 'width')} />
          <Num label="Right" value={sides.right} onChange={(v) => desk.edit('White at the right', (x) => withRight(x, g.name, Math.round(v)), 'right')} />
        </div>
        {users.length > 0 && (
          <p class="ft-hint">
            Used in {users.slice(0, 6).join(', ')}
            {users.length > 6 ? ` and ${users.length - 6} more` : ''}: they change with it.
          </p>
        )}
      </section>

      <section class="ft-sec">
        <h2>{desk.nodes.size ? (desk.nodes.size === 1 ? 'One point' : `${desk.nodes.size} points`) : 'Points'}</h2>
        {box ? (
          <>
            <div class="ft-nums">
              <Num label="X" value={box.x} onChange={(v) => at([1, 0, 0, 1, Math.round(v) - box.x, 0], 'Move points')} />
              <Num label="Y" value={box.y} onChange={(v) => at([1, 0, 0, 1, 0, Math.round(v) - box.y], 'Move points')} />
              {desk.nodes.size > 1 && (
                <>
                  <Num label="W" value={box.w} min={0} onChange={(v) => box.w > 0 && at([v / box.w, 0, 0, 1, box.x - (box.x * v) / box.w, 0], 'Stretch')} />
                  <Num label="H" value={box.h} min={0} onChange={(v) => box.h > 0 && at([1, 0, 0, v / box.h, 0, box.y - (box.y * v) / box.h], 'Stretch')} />
                </>
              )}
            </div>
            <div class="ft-buttons">
              <button type="button" class="button button-small" onClick={() => desk.drawPaths('Corner', (p) => kinded(p, desk.nodes, 'corner'))}>
                Corner
              </button>
              <button type="button" class="button button-small" onClick={() => desk.drawPaths('Smooth point', (p) => kinded(p, desk.nodes, 'smooth'))}>
                Smooth
              </button>
              <button type="button" class="button button-small" onClick={() => desk.drawPaths('No handles', (p) => kinded(p, desk.nodes, 'plain'))}>
                No handles
              </button>
              {one && g.paths[one[0]]?.closed && (
                <>
                  <button type="button" class="button button-small" title="The line begins at this point" onClick={() => desk.drawPaths('First point', (p) => startingAt(p, [...desk.nodes][0]))}>
                    Begin here
                  </button>
                  <button type="button" class="button button-small" onClick={() => desk.drawPaths('Open the line', (p) => openedAt(p, [...desk.nodes][0]))}>
                    Open here
                  </button>
                </>
              )}
              {[...desk.nodes].some((k) => g.paths[placeOf(k)[0]] && !g.paths[placeOf(k)[0]].closed) && (
                <button type="button" class="button button-small" title="Ctrl+J" onClick={() => desk.drawPaths('Join lines', (p) => directed(joined(p, desk.nodes)))}>
                  Join
                </button>
              )}
            </div>
            {desk.nodes.size > 1 && (
              <div class="ft-buttons" role="group" aria-label="Line up">
                {(
                  [
                    ['x', 'low', 'Left'],
                    ['x', 'middle', 'Middle'],
                    ['x', 'high', 'Right'],
                    ['y', 'high', 'Top'],
                    ['y', 'middle', 'Level'],
                    ['y', 'low', 'Foot'],
                  ] as const
                ).map(([axis, where, name]) => (
                  <button key={name} type="button" class="button button-small button-quiet" onClick={() => desk.drawPaths('Line up', (p) => lined(p, desk.nodes, axis, where))}>
                    {name}
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <p class="ft-hint">
            {g.paths.length
              ? `${g.paths.length === 1 ? 'One line' : `${g.paths.length} lines`} with ${g.paths.reduce((s, p) => s + p.nodes.length, 0)} points. Click a point, or drag a box around several.`
              : 'No line yet. Draw with the points, the brush or the shapes at the left.'}
          </p>
        )}
      </section>

      <section class="ft-sec">
        <h2>{desk.nodes.size ? 'Turn and stretch the chosen points' : 'Shape'}</h2>
        <div class="ft-buttons">
          <button type="button" class="button button-small button-quiet" onClick={() => at([-1, 0, 0, 1, 2 * cx, 0], 'Mirror')}>
            Mirror ↔
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => at([1, 0, 0, -1, 0, 2 * cy], 'Mirror')}>
            Mirror ↕
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => at([-1, 0, 0, -1, 2 * cx, 2 * cy], 'Half a turn')}>
            Half a turn
          </button>
        </div>
        {!desk.nodes.size && (
          <>
            <div class="ft-nums">
              <Num label="By" value={amount} min={1} max={100} onChange={setAmount} />
              <button type="button" class="button button-small" onClick={() => change({ weight: amount }, 'Thicker')}>
                Thicker
              </button>
              <button type="button" class="button button-small" onClick={() => change({ weight: -amount }, 'Thinner')}>
                Thinner
              </button>
              <button type="button" class="button button-small" onClick={() => change({ lean: Math.min(45, amount) }, 'Slant')}>
                Slant
              </button>
            </div>
            <div class="ft-buttons">
              <button
                type="button"
                class="button button-small"
                title="Lines that overlap become one outline"
                onClick={() => attempt(async () => notify((await unite(desk, [g.name])) ? 'Merged.' : 'There is nothing to merge.'))}
              >
                Merge lines
              </button>
              {(Object.keys(MENDINGS) as Mending[]).map((m) => (
                <button key={m} type="button" class="button button-small" title={MENDINGS[m].about} onClick={() => notify(mend(desk, [g.name], m) ? 'Done.' : 'It is so already.')}>
                  {MENDINGS[m].name}
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      <section class="ft-sec">
        <h2>Parts</h2>
        {g.parts.map((p, i) => (
          <div key={`${p.glyph}-${i}`} class="ft-part">
            <button type="button" class="button button-small button-quiet" title="Open this letter" onClick={() => desk.choose(p.glyph)}>
              {p.glyph}
            </button>
            <Num
              label="X"
              value={p.m[4]}
              onChange={(v) => desk.draw('Move a part', (x) => ({ ...x, parts: x.parts.map((q, k) => (k === i ? { ...q, m: [q.m[0], q.m[1], q.m[2], q.m[3], Math.round(v), q.m[5]] } : q)) }), 'part')}
            />
            <Num
              label="Y"
              value={p.m[5]}
              onChange={(v) => desk.draw('Move a part', (x) => ({ ...x, parts: x.parts.map((q, k) => (k === i ? { ...q, m: [q.m[0], q.m[1], q.m[2], q.m[3], q.m[4], Math.round(v)] } : q)) }), 'part')}
            />
            <button type="button" class="icon-button" aria-label={`Take ${p.glyph} out`} onClick={() => desk.draw('Take a part out', (x) => ({ ...x, parts: x.parts.filter((_, k) => k !== i) }))}>
              ×
            </button>
          </div>
        ))}
        <form
          class="ft-row"
          onSubmit={(e) => {
            e.preventDefault();
            const c = [...add.trim()];
            const name = f.glyphs[add.trim()] ? add.trim() : c.length === 1 ? (byCode(f).get(c[0].codePointAt(0) as number) ?? '') : '';
            if (!name) return notify('There is no such letter in this font.', 'error');
            if (name === g.name || usersOf(f, g.name).includes(name)) return notify('A letter cannot be a part of itself.', 'error');
            desk.draw('Add a part', (x) => ({ ...x, parts: [...x.parts, { glyph: name, m: [1, 0, 0, 1, 0, 0] }], width: x.width || f.glyphs[name].width }));
            setAdd('');
          }}
        >
          <input class="input" aria-label="Letter to use as a part" placeholder="A letter or its name" value={add} onInput={(e) => setAdd(e.currentTarget.value)} />
          <button type="submit" class="button button-small">
            Add
          </button>
        </form>
        <div class="ft-buttons">
          {code !== undefined && (
            <button
              type="button"
              class="button button-small"
              onClick={() => {
                const p = partsFor(f, code);
                if (p && 'parts' in p) desk.draw('Set the accent', (x) => ({ ...x, parts: p.parts, paths: [], width: p.width }));
                else notify(`Missing in this font: ${(p?.lacks ?? []).map((c) => f.glyphs[nameOf(c)]?.name ?? `${hex(c)} ${String.fromCodePoint(c)}`).join(', ')}.`, 'error');
              }}
            >
              Make it from{' '}
              {madeOf(code)
                ?.map((c) => (/^\p{M}/u.test(String.fromCodePoint(c)) ? `◌${String.fromCodePoint(c)}` : String.fromCodePoint(c)))
                .join(' and ')}
            </button>
          )}
          {g.parts.length > 0 && (
            <button type="button" class="button button-small" onClick={() => desk.draw('Parts into outlines', (x) => ({ ...x, paths: outlineOf(f, x), parts: [] }))}>
              Into outlines
            </button>
          )}
        </div>
      </section>

      <section class="ft-sec">
        <h2>Anchors</h2>
        {g.anchors.map((a, i) => (
          <div key={i} class="ft-part">
            <CommitInput
              class="input"
              type="text"
              aria-label="Name of the anchor"
              value={a.name}
              onCommit={(t) => desk.draw('Rename an anchor', (x) => ({ ...x, anchors: x.anchors.map((q, k) => (k === i ? { ...q, name: t.replace(/[^A-Za-z0-9_]/g, '') || q.name } : q)) }))}
            />
            <Num label="X" value={a.x} onChange={(v) => desk.draw('Move an anchor', (x) => ({ ...x, anchors: x.anchors.map((q, k) => (k === i ? { ...q, x: Math.round(v) } : q)) }), 'anchor')} />
            <Num label="Y" value={a.y} onChange={(v) => desk.draw('Move an anchor', (x) => ({ ...x, anchors: x.anchors.map((q, k) => (k === i ? { ...q, y: Math.round(v) } : q)) }), 'anchor')} />
            <button
              type="button"
              class="icon-button"
              aria-label={`Delete the anchor ${a.name}`}
              onClick={() => desk.draw('Delete an anchor', (x) => ({ ...x, anchors: x.anchors.filter((_, k) => k !== i) }))}
            >
              ×
            </button>
          </div>
        ))}
        {!g.anchors.length && <p class="ft-hint">None. Accents and signs find their place by them: “top” on a letter, “_top” on the accent.</p>}
      </section>

      <section class="ft-sec">
        <h2>To draw after</h2>
        <Pick label="A letter of" value={choice.ghost} options={[['', 'none'], ...families.map((n) => [n, n] as const)]} onChange={(ghost) => onChoice({ ...choice, ghost })} />
        {behind ? (
          <>
            <Slide label="Seen" value={Math.round(behind.seen * 100)} min={5} max={100} unit="%" onChange={(v) => put({ seen: v / 100 })} />
            <div class="ft-nums">
              <Num label="X" value={behind.x} onChange={(x) => put({ x })} />
              <Num label="Y" value={behind.y} onChange={(y) => put({ y })} />
              <Num label="Height" value={behind.k * behind.image.height} min={10} max={f.upm * 6} onChange={(h) => put({ k: h / behind.image.height })} />
            </div>
            <Slide label="Dark from" value={Math.round(trace.level * 100)} min={10} max={90} unit="%" onChange={(v) => setTrace({ ...trace, level: v / 100 })} />
            <Slide label="Evenness" value={Math.round(trace.smooth * 100)} min={0} max={100} unit="%" onChange={(v) => setTrace({ ...trace, smooth: v / 100 })} />
            <div class="ft-buttons">
              <button
                type="button"
                class="button button-small button-primary"
                onClick={() => {
                  const paths = traced(behind, trace.level, trace.smooth);
                  if (!paths.length) return notify('Nothing dark was found in the picture.', 'error');
                  desk.drawPaths('Trace the picture', () => paths);
                }}
              >
                Trace it
              </button>
              <button
                type="button"
                class="button button-small"
                onClick={() => {
                  desk.behind.delete(g.name);
                  desk.tell();
                }}
              >
                Take it away
              </button>
            </div>
          </>
        ) : (
          <button type="button" class="button button-small" onClick={openPicture}>
            Put a picture behind it…
          </button>
        )}
      </section>
    </>
  );
  function put(c: Partial<NonNullable<typeof behind>>) {
    if (behind) desk.behind.set(g.name, { ...behind, ...c });
    desk.tell();
  }
}
