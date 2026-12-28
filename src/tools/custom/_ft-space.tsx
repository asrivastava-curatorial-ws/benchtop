/** Font Studio's page for the white between letters: sides, distances of pairs, groups. */
import { useMemo, useRef, useState } from 'preact/hooks';
import { drawn, type Font, isEmpty, kernOf, laidOut, setPair, sidesOf, withLeft, withRight } from '../../lib/font/model';
import { SPACING } from '../../lib/font/samples';
import { airOf, groupsFor, isJoined, kerned, setKern, sidesFor, spaced } from '../../lib/font/spacing';
import { pathData } from '../../lib/vector';
import { notify } from '../../ui/toast';
import type { Desk } from './_ft-state';
import { Check, Num, Slide, Splitter } from './_studio';

const signed = (v: number) => (v > 0 ? `+${Math.round(v)}` : String(Math.round(v)));

function Line({ desk, scale, kern }: { desk: Desk; scale: number; kern: boolean }) {
  const f = desk.font;
  const run = useMemo(() => laidOut(kern ? f : { ...f, pairs: [], baseKerning: null }, desk.text), [f, desk.text, kern]);
  const k = scale / f.upm;
  const { ascender, descender } = f.lines;
  const tall = (ascender - descender) * k;
  const base = 16 + ascender * k;
  const end = run.length ? run[run.length - 1].x + f.glyphs[run[run.length - 1].name].width : 0;
  const wide = Math.max(60, end * k + 60);
  const small = 9.5;
  return (
    <svg class="ft-line" width={wide} height={tall + 58} role="img" aria-label={`The text “${desk.text}” in this font`}>
      {[0, f.lines.small, f.lines.caps].map((y) => (
        <line key={y} x1={0} x2={wide} y1={base - y * k} y2={base - y * k} class="ft-rule" />
      ))}
      {run.map((r, i) => {
        const g = f.glyphs[r.name];
        const s = sidesOf(f, r.name);
        const x = 30 + r.x * k;
        const on = r.name === desk.at && desk.gap < 0;
        const w = g.width * k;
        return (
          <g key={i}>
            <rect
              class={`ft-room${on ? ' is-on' : ''}`}
              x={x}
              y={16}
              width={Math.max(1, w)}
              height={tall}
              data-letter={r.name}
              onClick={() => {
                desk.gap = -1;
                desk.choose(r.name);
              }}
            />
            <path d={pathData(drawn(f, r.name).paths, 1)} transform={`matrix(${k} 0 0 ${-k} ${x} ${base})`} />
            {w > 50 && !isEmpty(g) && (
              <>
                <text x={x + 2} y={tall + 30} font-size={small}>
                  {Math.round(s.left)}
                </text>
                <text x={x + w - 2} y={tall + 30} font-size={small} text-anchor="end">
                  {Math.round(s.right)}
                </text>
              </>
            )}
            {i > 0 && (
              <g
                class={`ft-gap${desk.gap === i ? ' is-on' : ''}${r.kern ? ' is-set' : ''}`}
                data-gap={i}
                onClick={() => {
                  desk.gap = i;
                  desk.tell();
                }}
              >
                <rect x={x - 6} y={16} width={12} height={tall + 34} />
                <line x1={x} x2={x} y1={16} y2={tall + 16} />
                <text x={x} y={tall + 46} font-size={small} text-anchor="middle">
                  {r.kern ? signed(r.kern) : desk.gap === i ? '0' : '·'}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function SpaceView({ desk, onOpen }: { desk: Desk; onOpen: (name: string) => void }) {
  const f = desk.font;
  const [scale, setScale] = useState(110);
  const [kern, setKerning] = useState(true);
  const [side, setSide] = useState(320);
  const box = useRef<HTMLDivElement>(null);
  const run = laidOut(f, desk.text);
  if (desk.gap >= run.length) desk.gap = -1;
  const pair = desk.gap > 0 ? ([run[desk.gap - 1].name, run[desk.gap].name] as const) : null;
  const keys = (e: KeyboardEvent) => {
    if ((e.target as Element).closest('input, select, button, [role="separator"]')) return;
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (by && !e.ctrlKey) {
      e.preventDefault();
      desk.gap = Math.max(1, Math.min(run.length - 1, desk.gap < 0 ? 1 : desk.gap + by));
      desk.settle();
      desk.tell();
    }
    const up = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    if (up && pair) {
      e.preventDefault();
      const to = kernOf(f, pair[0], pair[1]) + up * (e.shiftKey ? 1 : 5);
      desk.edit('Distance', (x) => setKern(x, pair[0], pair[1], to, x.groups.length > 0), 'kern');
    }
  };
  return (
    <div class="ft-space" style={{ '--side': `${side}px` }}>
      <div class="ft-middle">
        <div class="ft-bar">
          <input
            class="input ft-text"
            aria-label="Text to look at"
            value={desk.text}
            onInput={(e) => {
              desk.text = e.currentTarget.value;
              desk.gap = -1;
              desk.tell();
            }}
          />
          <select
            class="select"
            aria-label="Ready texts"
            value=""
            onChange={(e) => {
              desk.text = SPACING.find((s) => s.id === e.currentTarget.value)?.text ?? desk.text;
              desk.gap = -1;
              desk.tell();
            }}
          >
            <option value="">Ready texts</option>
            {SPACING.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <Num label="Size" value={scale} min={30} max={400} step={5} unit="px" onChange={setScale} />
          <Check label="Distances" on={kern} onChange={setKerning} />
        </div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys go from gap to gap and change it */}
        <div class="ft-lines" ref={box} role="application" aria-label="The text: arrow keys go from gap to gap, up and down change the distance" tabIndex={0} onKeyDown={keys} data-testid="ft-lines">
          <Line desk={desk} scale={scale} kern={kern} />
          <div class="ft-small">
            {[16, 24, 36, 54].map((s) => (
              <Plain key={s} font={f} text={desk.text} size={s} />
            ))}
          </div>
        </div>
      </div>
      <Splitter label="Width of the settings" value={side} min={260} max={480} onChange={setSide} side="after" />
      <div class="ft-side">
        {pair ? <PairPanel desk={desk} left={pair[0]} right={pair[1]} /> : <SidePanel desk={desk} onOpen={onOpen} />}
        <AllPanel desk={desk} />
        <PairList desk={desk} />
      </div>
    </div>
  );
}
/** The text small, as it will be read. */
function Plain({ font, text, size }: { font: Font; text: string; size: number }) {
  const run = laidOut(font, text);
  const k = size / font.upm;
  const last = run[run.length - 1];
  const w = last ? (last.x + font.glyphs[last.name].width) * k + 4 : 4;
  const h = (font.lines.ascender - font.lines.descender) * k + 4;
  return (
    <svg width={w} height={h} aria-hidden="true">
      <path
        d={run
          .map((r) =>
            isEmpty(font.glyphs[r.name])
              ? ''
              : pathData(
                  drawn(font, r.name).paths.map((p) => ({
                    ...p,
                    nodes: p.nodes.map((n) => ({
                      ...n,
                      x: n.x + r.x,
                      ...(n.hin ? { hin: [n.hin[0] + r.x, n.hin[1]] as const } : {}),
                      ...(n.hout ? { hout: [n.hout[0] + r.x, n.hout[1]] as const } : {}),
                    })),
                  })),
                  0,
                ),
          )
          .join('')}
        transform={`matrix(${k} 0 0 ${-k} 2 ${font.lines.ascender * k + 2})`}
      />
    </svg>
  );
}

function SidePanel({ desk, onOpen }: { desk: Desk; onOpen: (name: string) => void }) {
  const f = desk.font;
  const name = desk.at;
  const g = f.glyphs[name];
  const s = sidesOf(f, name);
  const best = isJoined(g) ? null : sidesFor(f, name, airOf(f));
  return (
    <section class="ft-sec">
      <h2>
        {name}{' '}
        <button type="button" class="button button-small button-quiet" onClick={() => onOpen(name)}>
          Draw
        </button>
      </h2>
      <div class="ft-nums">
        <Num label="Left" value={s.left} onChange={(v) => desk.edit('White at the left', (x) => withLeft(x, name, Math.round(v)), 'left')} />
        <Num label="Width" value={g.width} min={0} onChange={(v) => desk.draw('Width', (x) => ({ ...x, width: Math.round(v) }), 'width')} />
        <Num label="Right" value={s.right} onChange={(v) => desk.edit('White at the right', (x) => withRight(x, name, Math.round(v)), 'right')} />
      </div>
      {best && !isEmpty(g) && (best.left !== Math.round(s.left) || best.right !== Math.round(s.right)) && (
        <p class="ft-hint">
          By its shape: {best.left} and {best.right}.{' '}
          <button type="button" class="button button-small button-quiet" onClick={() => desk.edit('Space a letter', (x) => withRight(withLeft(x, name, best.left), name, best.right))}>
            Take these
          </button>
        </p>
      )}
    </section>
  );
}
function PairPanel({ desk, left, right }: { desk: Desk; left: string; right: string }) {
  const f = desk.font;
  const [l, r] = [f.groups.find((g) => g.side === 'left' && g.glyphs.includes(left)), f.groups.find((g) => g.side === 'right' && g.glyphs.includes(right))];
  const [groups, setGroups] = useState(true);
  const by = kernOf(f, left, right);
  const own = f.pairs.some((p) => p.left === left && p.right === right);
  const set = (v: number | null) => desk.edit('Distance', (x) => setKern(x, left, right, v, groups && !!(l || r)), v === null ? '' : 'kern');
  return (
    <section class="ft-sec">
      <h2>
        {left} and {right}
      </h2>
      <Slide label="Distance" value={by} min={-Math.round(f.upm * 0.25)} max={Math.round(f.upm * 0.15)} onChange={set} />
      {(l || r) && (
        <Check
          label={`For all letters like these: ${[l && `${l.glyphs.slice(0, 6).join(' ')}${l.glyphs.length > 6 ? '…' : ''}`, r && `${r.glyphs.slice(0, 6).join(' ')}${r.glyphs.length > 6 ? '…' : ''}`].filter(Boolean).join('  before  ')}`}
          on={groups}
          onChange={setGroups}
        />
      )}
      <div class="ft-buttons">
        {(own || by !== 0) && (
          <button type="button" class="button button-small" onClick={() => desk.edit('Distance', (x) => (own ? setPair(x, left, right, null) : setKern(x, left, right, 0, groups && !!(l || r))))}>
            {own ? 'Let go of this pair' : 'No distance of its own'}
          </button>
        )}
      </div>
      <p class="ft-hint">Arrow keys: left and right go to the next gap, up and down change it by 5, with Shift by 1.</p>
    </section>
  );
}
function AllPanel({ desk }: { desk: Desk }) {
  const f = desk.font;
  const [air, setAir] = useState(0);
  const [strength, setStrength] = useState(75);
  const [least, setLeast] = useState(12);
  const names = desk.picked.size > 1 ? desk.chosen : f.order.filter((n) => n !== '.notdef');
  const joined = names.filter((n) => isJoined(f.glyphs[n])).length;
  return (
    <section class="ft-sec">
      <h2>{desk.picked.size > 1 ? `The ${desk.picked.size} chosen letters` : 'All letters'}</h2>
      <Slide label="More air" value={air} min={-60} max={120} onChange={setAir} />
      <button
        type="button"
        class="button button-small"
        title="The white that n and o have, and H and O, is the measure for all others"
        onClick={() => {
          const a = airOf(f);
          desk.edit('Space the letters', (x) => spaced(x, names, { small: a.small + air, capital: a.capital + air }));
          notify(joined ? `Spaced. ${joined} letters that hang on a line together were left alone.` : 'Spaced.');
        }}
      >
        Space them by their shapes
      </button>
      <Slide label="Strength" value={strength} min={10} max={120} unit="%" onChange={setStrength} />
      <Num label="Leave out below" value={least} min={1} max={60} onChange={setLeast} />
      <div class="ft-buttons">
        <button
          type="button"
          class="button button-small"
          title="AV, To, L’ and others that would stand too far apart"
          onClick={() => {
            let made = 0;
            desk.edit('Work out distances', (x) => {
              const k = kerned(x, names, { strength: strength / 100, least });
              made = k.made;
              return made || k.font.groups !== x.groups ? k.font : x;
            });
            notify(made ? `${made} distances were set. Those you set yourself stayed.` : 'No pair needs one.');
          }}
        >
          Work out distances
        </button>
        <button
          type="button"
          class="button button-small"
          title="Letters that begin or end alike share their distances"
          onClick={() => desk.edit('Groups', (x) => ({ ...x, groups: groupsFor(x, names) }))}
        >
          Find groups
        </button>
      </div>
      {f.groups.length > 0 && (
        <details class="ft-groups">
          <summary>{f.groups.length} groups</summary>
          {f.groups.map((g) => (
            <label key={`${g.side} ${g.name}`} class="ft-group">
              <span>
                {g.name} <small>{g.side === 'left' ? 'before a gap' : 'after a gap'}</small>
              </span>
              <input
                class="input"
                value={g.glyphs.join(' ')}
                onChange={(e) => {
                  const list = e.currentTarget.value.split(/[\s,]+/).filter((n) => f.glyphs[n]);
                  // A letter is in one group of a side only.
                  desk.edit('Group', (x) => ({
                    ...x,
                    groups: x.groups
                      .map((q) => (q.side !== g.side ? q : q.name === g.name ? { ...q, glyphs: [...new Set(list)] } : { ...q, glyphs: q.glyphs.filter((n) => !list.includes(n)) }))
                      .filter((q) => q.glyphs.length),
                  }));
                }}
              />
            </label>
          ))}
        </details>
      )}
    </section>
  );
}
function PairList({ desk }: { desk: Desk }) {
  const f = desk.font;
  const [search, setSearch] = useState('');
  const list = f.pairs.filter((p) => !search || `${p.left} ${p.right}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => a.left.localeCompare(b.left) || a.right.localeCompare(b.right));
  const first = (n: string, side: 'left' | 'right') => (n.startsWith('@') ? f.groups.find((g) => g.side === side && g.name === n.slice(1))?.glyphs[0] : n) ?? '';
  return (
    <section class="ft-sec">
      <h2>Distances set here: {f.pairs.length}</h2>
      {f.baseKerning && <p class="ft-hint">The opened font has its own beside these.</p>}
      {f.pairs.length > 0 && (
        <>
          <div class="ft-row">
            <input class="input" type="search" aria-label="Find a pair" placeholder="Find" value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
            <button type="button" class="button button-small button-quiet" onClick={() => desk.edit('Delete all distances', (x) => ({ ...x, pairs: [] }))}>
              Delete all
            </button>
          </div>
          <ul class="ft-pairs">
            {list.slice(0, 300).map((p) => (
              <li key={`${p.left} ${p.right}`}>
                <button
                  type="button"
                  class="button button-small button-quiet"
                  title="Show it"
                  onClick={() => {
                    const [a, b] = [first(p.left, 'left'), first(p.right, 'right')];
                    const t = (n: string) => (f.glyphs[n]?.codes[0] ? String.fromCodePoint(f.glyphs[n].codes[0]) : `/${n} `);
                    desk.text = `${t(a)}${t(b)}`;
                    desk.gap = 1;
                    desk.tell();
                  }}
                >
                  {p.left} {p.right}
                </button>
                <span>{signed(p.by)}</span>
                <button type="button" class="icon-button" aria-label={`Delete ${p.left} ${p.right}`} onClick={() => desk.edit('Delete a distance', (x) => setPair(x, p.left, p.right, null))}>
                  ×
                </button>
              </li>
            ))}
          </ul>
          {list.length > 300 && <p class="ft-hint">{list.length - 300} more: search for them.</p>}
        </>
      )}
    </section>
  );
}
