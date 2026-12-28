/** Font Studio's page for the font as a whole: what it says about itself, its lines, what is wrong with it, and its files. */
import { zipSync } from 'fflate';
import { useMemo, useState } from 'preact/hooks';
import { checked, type Finding } from '../../lib/font/check';
import { toUfo, toWoff2 } from '../../lib/font/engine';
import { addGlyphs, changeGlyphs, type Font, type Info, nameOf, newGlyph, removeGlyphs, resized } from '../../lib/font/model';
import { partsOf, webKit } from '../../lib/font/web';
import { saveFile } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { mend } from './_ft-ops';
import { type Desk, slugOf } from './_ft-state';
import { CommitInput } from './_shared';
import { Check, Num, Pick } from './_studio';

const WEIGHTS = [
  [100, 'Thin'],
  [200, 'Extra Light'],
  [300, 'Light'],
  [400, 'Regular'],
  [500, 'Medium'],
  [600, 'Semi Bold'],
  [700, 'Bold'],
  [800, 'Extra Bold'],
  [900, 'Black'],
] as const;
const OFL = 'This Font Software is licensed under the SIL Open Font License, Version 1.1. This license is available with a FAQ at: https://openfontlicense.org';

export function FontView({ desk, onShow }: { desk: Desk; onShow: (names: readonly string[]) => void }) {
  const f = desk.font;
  const set = (change: Partial<Info>, key = '') => desk.edit('About the font', (x) => ({ ...x, info: { ...x.info, ...change }, infoChanged: true }), key);
  const line = (key: keyof Font['lines'], v: number) => desk.edit('Lines', (x) => ({ ...x, lines: { ...x.lines, [key]: Math.round(v) }, infoChanged: true }), key);
  const text = (key: keyof Info, label: string, area = false) => (
    <div class="ft-row">
      <span>{label}</span>
      {area ? (
        <textarea class="textarea" rows={3} aria-label={label} value={String(f.info[key])} onChange={(e) => set({ [key]: e.currentTarget.value })} />
      ) : (
        <CommitInput class="input" type="text" aria-label={label} value={String(f.info[key])} onCommit={(t) => t !== f.info[key] && set({ [key]: t })} />
      )}
    </div>
  );
  return (
    <div class="ft-font">
      <section class="ft-card">
        <h2>Names</h2>
        {text('family', 'Family')}
        <label class="ft-row">
          <span>Style</span>
          <CommitInput
            class="input"
            type="text"
            aria-label="Style"
            value={f.info.style}
            onCommit={(t) => {
              // The name of a style says most of the rest.
              const plain = t.toLowerCase().replace(/[^a-z]/g, '');
              const italic = /italic|oblique/.test(plain);
              const w = [...WEIGHTS].sort((a, b) => b[1].length - a[1].length).find(([, n]) => plain.includes(n.toLowerCase().replace(' ', '')));
              set({ style: t, italic, ...(w || /^(italic|oblique)?$/.test(plain) ? { weight: w?.[0] ?? 400 } : {}) });
            }}
          />
        </label>
        <div class="ft-nums">
          <Pick
            label="Weight"
            value={String(f.info.weight)}
            options={[...WEIGHTS.map(([w, n]) => [String(w), `${n} ${w}`] as const), ...(WEIGHTS.some(([w]) => w === f.info.weight) ? [] : [[String(f.info.weight), String(f.info.weight)] as const])]}
            onChange={(v) => set({ weight: Number(v) })}
          />
          <Check label="Italic" on={f.info.italic} onChange={(italic) => set({ italic })} />
          <Check label="All letters of one width" on={f.info.mono} onChange={(mono) => set({ mono })} />
        </div>
        <Num label="Slant, in degrees (below zero: to the right)" value={f.info.angle} min={-45} max={45} step={0.5} onChange={(angle) => set({ angle }, 'angle')} />
        {text('version', 'Version')}
        {text('designer', 'Designer')}
        {text('maker', 'Publisher')}
        {text('copyright', 'Copyright')}
        <div class="ft-row">
          <span>Licence</span>
          <div class="ft-stack">
            <textarea class="textarea" rows={3} aria-label="Licence" value={f.info.licence} onChange={(e) => set({ licence: e.currentTarget.value })} />
            <button
              type="button"
              class="button button-small button-quiet"
              title="Everybody may use, change and share it, but not sell it alone"
              onClick={() => set({ licence: OFL, licenceUrl: 'https://openfontlicense.org', embedding: 0 })}
            >
              Take the Open Font License
            </button>
          </div>
        </div>
        <details>
          <summary>More</summary>
          {text('licenceUrl', 'Licence on the web')}
          {text('makerUrl', 'Publisher on the web')}
          {text('designerUrl', 'Designer on the web')}
          {text('about', 'Description', true)}
          {text('trademark', 'Trademark')}
          {text('vendor', 'Four letters of the publisher')}
          <Pick
            label="In documents"
            value={String(f.info.embedding)}
            options={[
              ['0', 'Everybody may put it into documents'],
              ['4', 'For viewing and printing'],
              ['8', 'For documents that can be changed'],
              ['2', 'It may not be put into documents'],
            ]}
            onChange={(v) => set({ embedding: Number(v) })}
          />
        </details>
      </section>

      <div class="ft-column">
        <Checks desk={desk} onShow={onShow} />
        <section class="ft-card">
          <h2>Lines</h2>
          <div class="ft-nums">
            <Num label="Ascender" value={f.lines.ascender} onChange={(v) => line('ascender', v)} />
            <Num label="Capitals" value={f.lines.caps} onChange={(v) => line('caps', v)} />
            <Num label="Small letters" value={f.lines.small} onChange={(v) => line('small', v)} />
            <Num label="Descender" value={f.lines.descender} onChange={(v) => line('descender', v)} />
            <Num label="Gap between lines" value={f.lines.gap} min={0} onChange={(v) => line('gap', v)} />
          </div>
          <Pick
            label="Units in the size"
            value={String(f.upm)}
            options={[...new Set([1000, 2048, 1024, 2000, f.upm])].sort((a, b) => a - b).map((v) => [String(v), String(v)] as const)}
            onChange={(v) =>
              attempt(async () => {
                if (f.base) throw new Error('An opened font keeps its units: its rules and its other tables are made in them.');
                desk.edit('Units', (x) => resized(x, Number(v)));
              })
            }
          />
        </section>
        <Files desk={desk} />
      </div>
    </div>
  );
}

function Checks({ desk, onShow }: { desk: Desk; onShow: (names: readonly string[]) => void }) {
  const f = desk.font;
  const list = useMemo(() => checked(f), [f]);
  const put = (x: Finding) => {
    switch (x.mend) {
      case 'direction':
      case 'extremes':
      case 'round':
        mend(desk, x.glyphs ?? [], x.mend);
        break;
      case 'open':
        mend(desk, x.glyphs ?? [], 'close');
        break;
      case 'empty':
        desk.edit('Take empty letters out', (y) => removeGlyphs(y, new Set(x.glyphs)));
        break;
      case 'space':
        desk.edit('Space', (y) => {
          const width = Math.round(y.upm * 0.25);
          const old = y.glyphs.space?.width || width;
          const made = addGlyphs(
            y,
            [0x20, 0xa0].filter((c) => !Object.values(y.glyphs).some((g) => g.codes.includes(c))).map((c) => newGlyph(nameOf(c), { codes: [c], width: old })),
          );
          return changeGlyphs(made, ['space'], (g) => (g.width > 0 ? g : { ...g, width }));
        });
        break;
      default:
        return;
    }
    notify('Put right. Undo takes it back.');
  };
  const LABEL: Partial<Record<NonNullable<Finding['mend']>, string>> = { empty: 'Take them out', clip: '' };
  return (
    <section class="ft-card" aria-label="Checks">
      <h2>{list.length ? `To look at: ${list.length}` : 'Nothing is wrong'}</h2>
      {!list.length && <p class="ft-hint">Lines, directions, names, spaces and the rest are as programs want them.</p>}
      <ul class="ft-checks">
        {list.map((x) => (
          <li key={x.text} class={x.level === 'bad' ? 'is-bad' : ''}>
            <p>{x.text}</p>
            {x.glyphs && (
              <small>
                {x.glyphs.slice(0, 14).join(' ')}
                {x.glyphs.length > 14 ? ` and ${x.glyphs.length - 14} more` : ''}
              </small>
            )}
            <div class="ft-buttons">
              {x.mend && LABEL[x.mend] !== '' && (
                <button type="button" class="button button-small" onClick={() => put(x)}>
                  {LABEL[x.mend] ?? 'Put it right'}
                </button>
              )}
              {x.glyphs && x.glyphs.length > 0 && (
                <button type="button" class="button button-small button-quiet" onClick={() => onShow(x.glyphs as readonly string[])}>
                  Show
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Files({ desk }: { desk: Desk }) {
  const f = desk.font;
  const [busy, setBusy] = useState('');
  const parts = useMemo(() => partsOf(f), [f.glyphs]);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const work = (what: string, run: () => Promise<void>) =>
    attempt(async () => {
      setBusy(what);
      try {
        await run();
      } finally {
        setBusy('');
      }
    });
  const slug = slugOf(f);
  const save = (kind: 'ttf' | 'otf') => work(kind, async () => void (await saveFile(`${slug}.${kind}`, await desk.file(kind), `font/${kind}`)));
  return (
    <section class="ft-card" aria-label="Files">
      <h2>Files</h2>
      <div class="ft-file">
        <button type="button" class="button button-primary" disabled={!!busy} onClick={() => save('ttf')}>
          {busy === 'ttf' ? 'Making…' : 'TrueType (.ttf)'}
        </button>
        <p>For every computer and program. Double-click the file to install it.</p>
      </div>
      <div class="ft-file">
        <button type="button" class="button" disabled={!!busy} onClick={() => save('otf')}>
          {busy === 'otf' ? 'Making…' : 'OpenType (.otf)'}
        </button>
        <p>Keeps the curves exactly as they were drawn; for design and print.</p>
      </div>
      <div class="ft-file">
        <button type="button" class="button" disabled={!!busy} onClick={() => work('woff2', async () => void (await saveFile(`${slug}.woff2`, await toWoff2(await desk.file()), 'font/woff2')))}>
          {busy === 'woff2' ? 'Making…' : 'Web font (.woff2)'}
        </button>
        <p>The whole font, packed small.</p>
      </div>
      <div class="ft-file">
        <button
          type="button"
          class="button"
          disabled={!!busy || parts.every((p) => off.has(p.part.id))}
          onClick={() =>
            work('web', async () => {
              const files = await webKit(f, await desk.file(), new Set(parts.map((p) => p.part.id).filter((p) => !off.has(p))), slug.toLowerCase());
              const zip = zipSync(Object.fromEntries(files.map((x) => [`${slug.toLowerCase()}/${x.name}`, typeof x.data === 'string' ? new TextEncoder().encode(x.data) : x.data])), { level: 6 });
              await saveFile(`${slug.toLowerCase()}-web.zip`, zip, 'application/zip');
            })
          }
        >
          {busy === 'web' ? 'Making…' : 'Kit for a website (.zip)'}
        </button>
        <div>
          <p>A file for each script, so that a page loads only what it uses, with the style sheet and a page to try it.</p>
          {parts.map((p) => (
            <Check
              key={p.part.id}
              label={`${p.part.name}: ${p.codes.length}`}
              on={!off.has(p.part.id)}
              onChange={(on) => {
                const next = new Set(off);
                if (on) next.delete(p.part.id);
                else next.add(p.part.id);
                setOff(next);
              }}
            />
          ))}
        </div>
      </div>
      <div class="ft-file">
        <button type="button" class="button" disabled={!!busy} onClick={() => work('ufo', async () => void (await saveFile(`${slug}.ufo.zip`, await toUfo(f), 'application/zip')))}>
          {busy === 'ufo' ? 'Making…' : 'UFO (.zip)'}
        </button>
        <p>For FontForge, Glyphs, RoboFont and FontLab: outlines, parts, anchors, groups, distances and rules.</p>
      </div>
      {f.base && <p class="ft-hint">Letters you did not touch keep the outlines and the hints of the opened font.</p>}
    </section>
  );
}
