/** The Details view: what shops and apps show about the book or the show, each episode's own page, and the cover. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { newId } from '../../lib/audio/timeline';
import { LANGUAGES } from '../../lib/dubbing';
import { CATEGORIES } from '../../lib/podcast/categories';
import { drawCover, LAYOUTS, PALETTES } from '../../lib/podcast/cover';
import type { CoverDesign, Item, Project } from '../../lib/podcast/model';
import { notesHtml } from '../../lib/podcast/notes';
import { pickFile, readBinaryFile } from '../../platform';
import { Icon } from '../../ui/icons';
import { attempt } from '../../ui/toast';
import { useStudio } from './_aps-state';
import { PreviewFrame, Segmented } from './_shared';

/** The project's cover as a picture on the page, with its size. */
export function useCover(): { url: string | null; info: { width: number; height: number; bytes: number; type: string } | null } {
  const s = useStudio();
  const name = s.project.cover;
  const [state, setState] = useState<{ name: string; url: string; info: { width: number; height: number; bytes: number; type: string } } | null>(null);
  useEffect(() => {
    if (!name) {
      setState(null);
      return;
    }
    let on = true;
    let made = '';
    void s.store
      .get(name)
      .then(async (bytes) => {
        if (!bytes || !on) return;
        const type = name.endsWith('.png') ? 'image/png' : 'image/jpeg';
        const blob = new Blob([bytes as BlobPart], { type });
        const map = await createImageBitmap(blob);
        const info = { width: map.width, height: map.height, bytes: bytes.length, type };
        map.close();
        if (!on) return;
        made = URL.createObjectURL(blob);
        setState({ name, url: made, info });
      })
      .catch(() => {});
    return () => {
      on = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [name, s]);
  return state && state.name === name ? state : { url: null, info: null };
}

function Field({
  label,
  value,
  onInput,
  hint,
  wide,
  placeholder,
  type = 'text',
}: {
  label: string;
  value: string;
  onInput: (v: string) => void;
  hint?: string;
  wide?: boolean;
  placeholder?: string;
  type?: 'text' | 'email' | 'number' | 'datetime-local';
}) {
  return (
    <label class={`control${wide ? ' is-wide' : ''}`}>
      <span class="control-label">{label}</span>
      <input class="input" type={type as 'text'} value={value} placeholder={placeholder} onInput={(e) => onInput(e.currentTarget.value)} />
      {hint && <span class="control-help">{hint}</span>}
    </label>
  );
}
function Area({ label, value, onInput, rows = 6, hint }: { label: string; value: string; onInput: (v: string) => void; rows?: number; hint?: string }) {
  return (
    <label class="control is-wide">
      <span class="control-label">{label}</span>
      <textarea class="input" rows={rows} value={value} onInput={(e) => onInput(e.currentTarget.value)} />
      {hint && <span class="control-help">{hint}</span>}
    </label>
  );
}

export function DetailsView() {
  const s = useStudio();
  const [part, setPart] = useState<'project' | 'item' | 'cover'>('project');
  const kind = s.project.kind;
  return (
    <div class="aps-details">
      <Segmented
        label="Details"
        value={part}
        onChange={setPart}
        choices={[
          { value: 'project', label: kind === 'audiobook' ? 'The book' : kind === 'guide' ? 'The guide' : 'The show' },
          ...(kind === 'audiobook' ? [] : [{ value: 'item' as const, label: kind === 'guide' ? 'This stop' : 'This episode' }]),
          { value: 'cover', label: 'Cover' },
        ]}
      />
      {part === 'project' && <ProjectForm />}
      {part === 'item' && <ItemForm />}
      {part === 'cover' && <CoverForm />}
    </div>
  );
}

function ProjectForm() {
  const s = useStudio();
  const p = s.project;
  const set = (change: Partial<Project>) => s.change((q) => ({ ...q, ...change }));
  const text = (
    key: 'title' | 'subtitle' | 'author' | 'narrator' | 'publisher' | 'year' | 'copyright' | 'genre' | 'series' | 'seriesNumber' | 'isbn' | 'email' | 'link' | 'address' | 'funding' | 'guid',
  ) => ({ value: p[key], onInput: (v: string) => set({ [key]: v }) });
  const code = p.language.split('-')[0];
  const language = (
    <label class="control">
      <span class="control-label">Language</span>
      <select class="input" value={code} onChange={(e) => set({ language: e.currentTarget.value })}>
        {!LANGUAGES.some((l) => l.code === code) && <option value={code}>{p.language}</option>}
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.name}
          </option>
        ))}
      </select>
    </label>
  );
  if (p.kind === 'audiobook')
    return (
      <div class="aps-form" data-testid="aps-form">
        <Field label="Title" {...text('title')} />
        <Field label="Subtitle" {...text('subtitle')} />
        <Field label="Author" {...text('author')} />
        <Field label="Narrator" {...text('narrator')} />
        <Field label="Publisher" {...text('publisher')} />
        {language}
        <Field label="Year" {...text('year')} />
        <Field label="Genre" {...text('genre')} />
        <Field label="Series" {...text('series')} />
        <Field label="Number in the series" {...text('seriesNumber')} />
        <Field label="ISBN" {...text('isbn')} hint="Of the audiobook, if it has one" />
        <Field label="Copyright" {...text('copyright')} placeholder={`© ${p.year} ${p.author || 'Author'}`} />
        <Area label="Description" value={p.description} onInput={(description) => set({ description })} />
      </div>
    );
  return (
    <div class="aps-form" data-testid="aps-form">
      <Field label="Name" {...text('title')} />
      <Field label={p.kind === 'guide' ? 'Made by' : 'Host or author'} {...text('author')} />
      <Area label="Description" value={p.description} onInput={(description) => set({ description })} hint="What it is about, in a paragraph or two. Markdown works: links, lists, bold." />
      {language}
      {p.kind === 'podcast' && (
        <>
          <label class="control">
            <span class="control-label">Category</span>
            <select class="input" value={p.category} onChange={(e) => set({ category: e.currentTarget.value, subcategory: '' })} data-testid="aps-category">
              <option value="">Choose one</option>
              {Object.keys(CATEGORIES).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          {(CATEGORIES[p.category]?.length ?? 0) > 0 && (
            <label class="control">
              <span class="control-label">Within {p.category}</span>
              <select class="input" value={p.subcategory} onChange={(e) => set({ subcategory: e.currentTarget.value })}>
                <option value="">Nothing closer</option>
                {CATEGORIES[p.category].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Field label="E-mail for directories" {...text('email')} type="email" hint="Public: directories use it to prove that the show is yours" />
          <label class="control">
            <span class="control-label">Order</span>
            <select class="input" value={p.order} onChange={(e) => set({ order: e.currentTarget.value as Project['order'] })}>
              <option value="episodic">Newest first</option>
              <option value="serial">From the first episode on, like a story</option>
            </select>
          </label>
        </>
      )}
      <Field label="Address of the finished folder" {...text('address')} placeholder="https://example.org/show/" hint="Where you will upload it. The feed is feed.xml there." wide />
      <Field label="Website" {...text('link')} placeholder="https://" />
      <Field label="Copyright" {...text('copyright')} placeholder={`© ${p.year} ${p.author || 'You'}`} />
      {p.kind === 'podcast' && (
        <>
          <Field label="Support link" {...text('funding')} placeholder="https://" />
          <label class="aps-check">
            <input type="checkbox" checked={p.explicit} onChange={(e) => set({ explicit: e.currentTarget.checked })} /> Not for children
          </label>
          <label class="aps-check">
            <input type="checkbox" checked={p.locked} onChange={(e) => set({ locked: e.currentTarget.checked })} /> Ask other hosts not to take over this feed
          </label>
        </>
      )}
    </div>
  );
}

/** A date for an input box, in the reader's own time. */
const localDate = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

function ItemForm() {
  const s = useStudio();
  const i = s.item;
  const set = (change: Partial<Item>) => s.changeItem(change);
  const guide = s.project.kind === 'guide';
  const html = useMemo(() => notesHtml(i.notes), [i.notes]);
  return (
    <div class="aps-form">
      <Field label="Title" value={i.title} onInput={(title) => set({ title })} />
      <Field
        label={guide ? 'Number to type' : 'Episode number'}
        type="number"
        value={i.number === null ? '' : String(i.number)}
        onInput={(v) => set({ number: Number.parseInt(v, 10) > 0 ? Number.parseInt(v, 10) : null })}
      />
      <Field label="In one line" value={i.subtitle} onInput={(subtitle) => set({ subtitle })} wide />
      {!guide && (
        <>
          <Field label="Season" type="number" value={i.season === null ? '' : String(i.season)} onInput={(v) => set({ season: Number.parseInt(v, 10) > 0 ? Number.parseInt(v, 10) : null })} />
          <label class="control">
            <span class="control-label">Kind</span>
            <select class="input" value={i.type} onChange={(e) => set({ type: e.currentTarget.value as Item['type'] })}>
              <option value="full">Episode</option>
              <option value="trailer">Trailer</option>
              <option value="bonus">Bonus</option>
            </select>
          </label>
          <Field label="Published" type="datetime-local" value={localDate(i.date)} onInput={(v) => v && set({ date: new Date(v).toISOString() })} />
          <label class="aps-check">
            <input type="checkbox" checked={i.explicit} onChange={(e) => set({ explicit: e.currentTarget.checked })} /> Not for children
          </label>
          <Area label="Show notes" value={i.notes} rows={9} onInput={(notes) => set({ notes })} hint="Markdown: **bold**, [a link](https://…), and lists starting with -" />
          {i.notes && (
            <div class="control is-wide">
              <span class="control-label">As apps show them</span>
              <PreviewFrame title="Show notes" html={`<!DOCTYPE html><style>body{font:15px/1.5 system-ui;margin:12px;color:#111;background:#fff}a{color:#0b5aa6}</style>${html}`} testId="aps-notes" />
            </div>
          )}
          <div class="control is-wide">
            <span class="control-label">People</span>
            {i.people.map((q, n) => (
              <div key={n} class="aps-row aps-person">
                <input
                  class="input"
                  placeholder="Name"
                  aria-label={`Person ${n + 1}`}
                  value={q.name}
                  onInput={(e) => set({ people: i.people.map((x, k) => (k === n ? { ...x, name: e.currentTarget.value } : x)) })}
                />
                <select
                  class="input"
                  aria-label={`Role of person ${n + 1}`}
                  value={q.role}
                  onChange={(e) => set({ people: i.people.map((x, k) => (k === n ? { ...x, role: e.currentTarget.value } : x)) })}
                >
                  {['host', 'co-host', 'guest', 'reporter', 'producer', 'editor', 'narrator', 'researcher', 'composer'].map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <input
                  class="input"
                  placeholder="https://"
                  aria-label={`Link of person ${n + 1}`}
                  value={q.link ?? ''}
                  onInput={(e) => set({ people: i.people.map((x, k) => (k === n ? { ...x, link: e.currentTarget.value || undefined } : x)) })}
                />
                <button type="button" class="button button-small button-quiet" aria-label={`Remove person ${n + 1}`} onClick={() => set({ people: i.people.filter((_, k) => k !== n) })}>
                  <Icon name="close" size={13} />
                </button>
              </div>
            ))}
            <button type="button" class="button button-small" onClick={() => set({ people: [...i.people, { name: '', role: 'guest' }] })}>
              Add a person
            </button>
          </div>
        </>
      )}
      <label class="aps-check">
        <input type="checkbox" checked={i.draft} onChange={(e) => set({ draft: e.currentTarget.checked })} /> Not ready: leave it out when publishing
      </label>
    </div>
  );
}

/* ---------------------------------------------------------------------- the cover -- */

const freshDesign = (p: Project): CoverDesign => {
  // Every project starts from another palette, always the same one for the same project.
  const n = [...p.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const { paper, ink, accent } = PALETTES[n % PALETTES.length];
  return {
    layout: ['type', 'wave', 'rings'][n % 3],
    paper,
    ink,
    accent,
    picture: null,
    title: p.title,
    subtitle: p.subtitle,
    line: p.kind === 'audiobook' ? [p.author, p.narrator ? `Read by ${p.narrator}` : ''].filter(Boolean).join('. ') : p.author,
  };
};

function CoverForm() {
  const s = useStudio();
  const p = s.project;
  const cover = useCover();
  const canvas = useRef<HTMLCanvasElement>(null);
  const d = p.design ?? freshDesign(p);
  const [picture, setPicture] = useState<{ image: ImageBitmap; width: number; height: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const designing = !!p.design || !p.cover;

  useEffect(() => {
    let on = true;
    if (!d.picture) {
      setPicture(null);
      return;
    }
    void s.store.get(d.picture).then(async (bytes) => {
      if (!bytes) return;
      const image = await createImageBitmap(new Blob([bytes as BlobPart]));
      if (on) setPicture({ image, width: image.width, height: image.height });
    });
    return () => {
      on = false;
    };
  }, [d.picture, s]);

  /** The real sound of the project, for the wave. */
  const levels = useMemo(() => {
    const out: number[] = [];
    for (const i of p.items)
      for (const t of i.timeline.tracks)
        for (const c of t.clips) {
          const l = s.peaksOf(c.sound)?.levels.at(-1);
          if (l) for (let k = 0; k < l.rms.length; k++) out.push(l.rms[k] === 0 ? 0 : Math.max(0, ((l.rms[k] - 255) / 2 + 48) / 34));
        }
    return out;
  }, [p.items, s.peaks.size]);

  const paint = (target: HTMLCanvasElement, size: number) => {
    target.width = size;
    target.height = size;
    const ctx = target.getContext('2d');
    if (ctx) drawCover(ctx, size, d, { picture, levels });
  };
  // Drawn again whenever anything of the design changes.
  useEffect(() => {
    let on = true;
    void document.fonts?.load('800 40px "Barlow Semi Condensed"').finally(() => on && canvas.current && paint(canvas.current, 640));
    return () => {
      on = false;
    };
  }, [d, picture, levels, designing]);

  /** Keeps the finished cover a moment after the last change. */
  const change = (part: Partial<CoverDesign>) => {
    const design = { ...d, ...part };
    s.change((q) => ({ ...q, design }));
  };
  // Only a changed design makes a new picture.
  useEffect(() => {
    if (!p.design) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void attempt(async () => {
        const full = document.createElement('canvas');
        paint(full, 3000);
        // Under 500 kB where that is possible: some directories refuse more.
        let bytes = new Uint8Array(0);
        for (const quality of [0.9, 0.8, 0.7, 0.6]) {
          const blob = await new Promise<Blob | null>((r) => full.toBlob(r, 'image/jpeg', quality));
          if (!blob) throw new Error('The cover could not be drawn.');
          bytes = new Uint8Array(await blob.arrayBuffer());
          if (bytes.length < 500_000) break;
        }
        const name = `cover-${newId()}.jpg`;
        await s.store.put(name, bytes);
        s.change((q) => ({ ...q, cover: name }));
      });
    }, 900);
    return () => clearTimeout(timer.current);
  }, [p.design, picture]);

  const choose = (use: 'cover' | 'picture') =>
    attempt(async () => {
      const f = await pickFile('image/*');
      if (!f) return;
      const { bytes, mime } = await readBinaryFile(f);
      const map = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
      if (use === 'picture') {
        const name = `picture-${newId()}.${mime === 'image/png' ? 'png' : 'jpg'}`;
        await s.store.put(name, bytes);
        change({ picture: name, layout: LAYOUTS.find((l) => l.id === d.layout)?.picture ? d.layout : 'photo' });
        return;
      }
      // A cover made elsewhere: cut square and brought to 3000 pixels at most.
      const side = Math.min(map.width, map.height);
      const size = Math.min(3000, side);
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      c.getContext('2d')?.drawImage(map, (map.width - side) / 2, (map.height - side) / 2, side, side, 0, 0, size, size);
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.88));
      if (!blob) throw new Error('This picture could not be read.');
      const name = `cover-${newId()}.jpg`;
      await s.store.put(name, new Uint8Array(await blob.arrayBuffer()));
      s.change((q) => ({ ...q, cover: name, design: null }));
    });

  return (
    <div class="aps-cover">
      <div>
        {designing ? <canvas ref={canvas} role="img" aria-label={`Cover: ${d.title}`} data-testid="aps-cover" /> : cover.url && <img src={cover.url} alt={`Cover of ${p.title}`} />}
        <p class="aps-hint">
          {cover.info ? `${cover.info.width} × ${cover.info.height} pixels, ${Math.round(cover.info.bytes / 1024)} kB` : designing ? 'Change anything to make this the cover.' : ''}
        </p>
      </div>
      <div class="aps-form">
        <div class="aps-row is-wide">
          <button type="button" class="button" onClick={() => choose('cover')}>
            <Icon name="image" size={14} /> Use a finished cover…
          </button>
          {!designing && (
            <button type="button" class="button" onClick={() => s.change((q) => ({ ...q, design: freshDesign(q) }))}>
              Design one here
            </button>
          )}
          {designing && !p.design && (
            <button type="button" class="button button-primary" onClick={() => change({})} data-testid="aps-cover-use">
              Use this one
            </button>
          )}
        </div>
        {designing && (
          <>
            <div class="control is-wide">
              <span class="control-label">Layout</span>
              <Segmented label="Layout" value={d.layout} onChange={(layout) => change({ layout })} choices={LAYOUTS.map((l) => ({ value: l.id, label: l.name }))} />
            </div>
            <Field label="Title" value={d.title} onInput={(title) => change({ title })} />
            <Field label="Below it" value={d.subtitle} onInput={(subtitle) => change({ subtitle })} />
            <Field label="At the foot" value={d.line} onInput={(line) => change({ line })} wide />
            <div class="control is-wide">
              <span class="control-label">Colours</span>
              <div class="aps-row">
                {PALETTES.map((q) => (
                  <button
                    key={q.name}
                    type="button"
                    class="aps-swatch"
                    style={{ background: q.paper }}
                    aria-label={q.name}
                    title={q.name}
                    onClick={() => change({ paper: q.paper, ink: q.ink, accent: q.accent })}
                  >
                    <i style={{ background: q.ink }} />
                    <i style={{ background: q.accent }} />
                  </button>
                ))}
              </div>
            </div>
            {(['paper', 'ink', 'accent'] as const).map((c) => (
              <label key={c} class="control">
                <span class="control-label">{{ paper: 'Background', ink: 'Words', accent: 'Accent' }[c]}</span>
                <input type="color" class="aps-colour" value={d[c]} onInput={(e) => change({ [c]: e.currentTarget.value })} />
              </label>
            ))}
            <div class="aps-row is-wide">
              <button type="button" class="button button-small" onClick={() => choose('picture')}>
                Put a picture in it…
              </button>
              {d.picture && (
                <button type="button" class="button button-small button-quiet" onClick={() => change({ picture: null })}>
                  Without the picture
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
