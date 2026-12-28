/** The windows of the Image Studio: new picture, sizes, export, all filters at a glance, many pictures, AI. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { formatBytes } from '../../lib/bytes';
import { ADJUSTMENTS } from '../../lib/image-studio/adjust';
import type { StackHow } from '../../lib/image-studio/combine';
import { newDoc, openPicture } from '../../lib/image-studio/files';
import { FILTERS } from '../../lib/image-studio/filters';
import { pixelJob, type Running } from '../../lib/image-studio/jobs';
import { type Doc, rasterLayer } from '../../lib/image-studio/model';
import { defaults, hex, rgb } from '../../lib/image-studio/params';
import { bitmap, newBitmap, putBitmap } from '../../lib/image-studio/pixels';
import type { Method } from '../../lib/image-studio/resample';
import { resize } from '../../lib/image-studio/resample';
import { encodePicture, FORMATS, type Format, SAVE, type SaveOptions } from '../../lib/image-studio/save';
import { Studio } from '../../lib/image-studio/studio';
import { isDesktop, pickFiles, saveFile } from '../../platform';
import { runJob } from '../../platform/ai';
import { pickOut, revealOut, writeOut } from '../../platform/sounds';
import { notify } from '../../ui/toast';
import { chosenModel, JobStatus, ModelGate, ModelPicker, useJob, useModels } from './_ai';
import { Desk, type Script, SETTINGS } from './_is-desk';
import { sayAct } from './_is-panels';
import { ColourField } from './_is-parts';
import { Check, Dialog, Num, Pick, Slide, shown } from './_studio';

/* ----------------------------------------------------------------------- lengths -- */

type Unit = 'px' | 'mm' | 'cm' | 'in';
const toPx = (v: number, u: Unit, dpi: number) => (u === 'px' ? v : u === 'in' ? v * dpi : u === 'cm' ? (v / 2.54) * dpi : (v / 25.4) * dpi);
const fromPx = (v: number, u: Unit, dpi: number) => (u === 'px' ? v : u === 'in' ? v / dpi : u === 'cm' ? (v / dpi) * 2.54 : (v / dpi) * 25.4);
const UNITS = [
  ['px', 'pixels'],
  ['mm', 'mm'],
  ['cm', 'cm'],
  ['in', 'inches'],
] as const;
const LARGEST = 16_384;

const PRESETS: readonly { group: string; items: readonly (readonly [string, number, number, Unit, number])[] }[] = [
  {
    group: 'Screens',
    items: [
      ['Full HD', 1920, 1080, 'px', 96],
      ['4K', 3840, 2160, 'px', 96],
      ['Phone', 1080, 2340, 'px', 96],
      ['Kiosk, upright', 1080, 1920, 'px', 96],
    ],
  },
  {
    group: 'Paper',
    items: [
      ['A4', 210, 297, 'mm', 300],
      ['A3', 297, 420, 'mm', 300],
      ['A5', 148, 210, 'mm', 300],
      ['Letter', 8.5, 11, 'in', 300],
      ['Business card', 90, 54, 'mm', 300],
      ['Panel 60 × 90 cm', 60, 90, 'cm', 150],
    ],
  },
  {
    group: 'Photos and posts',
    items: [
      ['Photo 10 × 15 cm', 15, 10, 'cm', 300],
      ['Passport photo 35 × 45 mm', 35, 45, 'mm', 300],
      ['Square post', 1080, 1080, 'px', 96],
      ['Story', 1080, 1920, 'px', 96],
      ['Video picture', 1280, 720, 'px', 96],
      ['Icon', 512, 512, 'px', 96],
    ],
  },
];
export function NewDialog({ onClose, onMake }: { onClose: () => void; onMake: (doc: Doc) => void }) {
  const [name, setName] = useState('Untitled');
  const [w, setW] = useState(1920);
  const [h, setH] = useState(1080);
  const [unit, setUnit] = useState<Unit>('px');
  const [dpi, setDpi] = useState(96);
  const [under, setUnder] = useState<'white' | 'clear' | 'colour'>('white');
  const [colour, setColour] = useState('#2f81f7');
  const [pw, ph] = [Math.round(toPx(w, unit, dpi)), Math.round(toPx(h, unit, dpi))];
  const bad = pw < 1 || ph < 1 || pw > LARGEST || ph > LARGEST;
  const make = () => {
    if (bad) return;
    const b = newBitmap(pw, ph);
    if (under !== 'clear') {
      const [r, g, bl] = under === 'white' ? [1, 1, 1] : rgb(colour);
      const word = new Uint32Array(b.data.buffer);
      word.fill(((255 << 24) | (Math.round(bl * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(r * 255)) >>> 0);
    }
    onMake(newDoc(name.trim() || 'Untitled', pw, ph, [rasterLayer(under === 'clear' ? 'Layer 1' : 'Background', b.id)], dpi));
  };
  return (
    <Dialog
      title="New picture"
      onClose={onClose}
      testId="is-new"
      actions={
        <button type="button" class="button button-primary" disabled={bad} onClick={make}>
          Make it
        </button>
      }
    >
      <div class="is-form">
        <label class="is-wide">
          Name
          <input class="input" value={name} onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        {PRESETS.map((g) => (
          <fieldset key={g.group} class="is-preset-group">
            <legend>{g.group}</legend>
            {g.items.map(([label, a, b, u, d]) => (
              <button
                key={label}
                type="button"
                class="chip"
                aria-pressed={w === a && h === b && unit === u}
                onClick={() => {
                  setW(a);
                  setH(b);
                  setUnit(u);
                  setDpi(d);
                }}
              >
                {label}
              </button>
            ))}
          </fieldset>
        ))}
        <div class="is-row">
          <Num label="Width" value={w} min={0} step={unit === 'px' ? 1 : 0.1} onChange={setW} width={64} />
          <Num label="Height" value={h} min={0} step={unit === 'px' ? 1 : 0.1} onChange={setH} width={64} />
          <Pick
            label="Unit"
            hideLabel
            value={unit}
            options={UNITS}
            onChange={(u) => {
              setW(Number(fromPx(pw, u, dpi).toFixed(2)));
              setH(Number(fromPx(ph, u, dpi).toFixed(2)));
              setUnit(u);
            }}
          />
          <button
            type="button"
            class="button button-small button-quiet"
            onClick={() => {
              setW(h);
              setH(w);
            }}
          >
            Turn
          </button>
          <Num label="Resolution" value={dpi} min={1} max={2400} unit="dpi" onChange={setDpi} width={52} />
        </div>
        <div class="is-row">
          <Pick
            label="Background"
            value={under}
            options={[
              ['white', 'White'],
              ['clear', 'Transparent'],
              ['colour', 'A colour'],
            ]}
            onChange={setUnder}
          />
          {under === 'colour' && <ColourField label="Colour" hideLabel value={colour} onChange={setColour} />}
        </div>
        <p class={bad ? 'tone-bad' : 'tone-muted'}>{bad ? `At most ${LARGEST} pixels on a side.` : `${pw} × ${ph} pixels, ${formatBytes(pw * ph * 4)} for each layer`}</p>
      </div>
    </Dialog>
  );
}

export function SizeDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const d = desk.studio.doc;
  const [how, setHow] = useState<'exact' | 'percent' | 'fit' | 'width' | 'height'>('exact');
  const [w, setW] = useState(d.width);
  const [h, setH] = useState(d.height);
  const [percent, setPercent] = useState(100);
  const [dpi, setDpi] = useState(d.dpi);
  const [unit, setUnit] = useState<Unit>('px');
  const [tied, setTied] = useState(true);
  const [method, setMethod] = useState<Method>('smooth');
  const put = (nw: number, nh: number, by: 'w' | 'h') => {
    setW(Math.max(1, Math.round(nw)));
    setH(Math.max(1, Math.round(nh)));
    if (tied && how === 'exact') {
      if (by === 'w') setH(Math.max(1, Math.round((nw * d.height) / d.width)));
      else setW(Math.max(1, Math.round((nh * d.width) / d.height)));
    }
  };
  const step = unit === 'px' ? 1 : 0.1;
  return (
    <Dialog
      title="Image size"
      onClose={onClose}
      testId="is-size"
      actions={
        <button
          type="button"
          class="button button-primary"
          disabled={w > LARGEST || h > LARGEST}
          onClick={() => {
            desk.act('size', how === 'percent' ? { how, percent, method, dpi } : { how, width: w, height: h, method, dpi });
            onClose();
          }}
        >
          Change the size
        </button>
      }
    >
      <div class="is-form">
        <p class="tone-muted">
          Now {d.width} × {d.height} pixels, {shown(fromPx(d.width, 'cm', d.dpi), 0.1)} × {shown(fromPx(d.height, 'cm', d.dpi), 0.1)} cm at {d.dpi} dpi
        </p>
        <Pick
          label="Make it"
          value={how}
          options={[
            ['exact', 'this size'],
            ['percent', 'so many percent'],
            ['fit', 'fit into a box'],
            ['width', 'this wide'],
            ['height', 'this high'],
          ]}
          onChange={setHow}
        />
        {how === 'percent' ? (
          <Num label="Size" value={percent} min={1} max={1600} unit="%" onChange={setPercent} width={60} />
        ) : (
          <div class="is-row">
            {how !== 'height' && <Num label="Width" value={Number(fromPx(w, unit, dpi).toFixed(2))} min={0} step={step} onChange={(v) => put(toPx(v, unit, dpi), h, 'w')} width={70} />}
            {how !== 'width' && <Num label="Height" value={Number(fromPx(h, unit, dpi).toFixed(2))} min={0} step={step} onChange={(v) => put(w, toPx(v, unit, dpi), 'h')} width={70} />}
            <Pick label="Unit" hideLabel value={unit} options={UNITS} onChange={setUnit} />
            {how === 'exact' && <Check label="Keep the proportions" on={tied} onChange={setTied} />}
          </div>
        )}
        <Num label="Resolution" value={dpi} min={1} max={2400} unit="dpi" onChange={setDpi} width={56} />
        <Pick
          label="Pixels"
          value={method}
          options={[
            ['smooth', 'Smooth (photos)'],
            ['sharp', 'Sharp (smaller photos)'],
            ['nearest', 'Hard edges (pixel art)'],
          ]}
          onChange={setMethod}
        />
      </div>
    </Dialog>
  );
}

export function CanvasDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const d = desk.studio.doc;
  const [w, setW] = useState(d.width);
  const [h, setH] = useState(d.height);
  const [at, setAt] = useState<[number, number]>([0.5, 0.5]);
  const [filled, setFilled] = useState(false);
  const [colour, setColour] = useState('#ffffff');
  return (
    <Dialog
      title="Canvas size"
      onClose={onClose}
      testId="is-canvas-size"
      actions={
        <button
          type="button"
          class="button button-primary"
          disabled={w > LARGEST || h > LARGEST}
          onClick={() => {
            desk.act('canvas', { width: w, height: h, ax: at[0], ay: at[1], ...(filled ? { colour } : {}) });
            onClose();
          }}
        >
          Change the canvas
        </button>
      }
    >
      <div class="is-form">
        <div class="is-row">
          <Num label="Width" value={w} min={1} max={LARGEST} unit="px" onChange={setW} width={70} />
          <Num label="Height" value={h} min={1} max={LARGEST} unit="px" onChange={setH} width={70} />
        </div>
        <fieldset class="is-anchor">
          <legend>The picture stays at</legend>
          {[0, 0.5, 1].map((y) =>
            [0, 0.5, 1].map((x) => (
              <button
                key={`${x}${y}`}
                type="button"
                aria-pressed={at[0] === x && at[1] === y}
                aria-label={`${['top', 'middle', 'bottom'][y * 2]} ${['left', 'centre', 'right'][x * 2]}`}
                onClick={() => setAt([x, y])}
              />
            )),
          )}
        </fieldset>
        <div class="is-row">
          <Check label="Fill the new space" on={filled} onChange={setFilled} />
          {filled && <ColourField label="Colour" hideLabel value={colour} onChange={setColour} />}
        </div>
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------------ export -- */

export function ExportFields({ options, onChange, film, size }: { options: SaveOptions; onChange: (o: SaveOptions) => void; film: boolean; size: { width: number; height: number } | null }) {
  const f = FORMATS.find((x) => x.id === options.format) ?? FORMATS[0];
  const put = (change: Partial<SaveOptions>) => onChange({ ...options, ...change });
  const side = size ? Math.max(size.width, size.height) : 0;
  const now = options.longest || side;
  return (
    <div class="is-form">
      <Pick label="Format" value={options.format} options={FORMATS.filter((x) => film || x.id !== 'apng').map((x) => [x.id, x.name] as const)} onChange={(format: Format) => put({ format })} />
      <p class="tone-muted">{f.what}</p>
      {f.quality && <Slide label="Quality" value={options.quality} min={1} max={100} unit={options.quality === 100 && f.id !== 'jpg' ? 'lossless' : ''} onChange={(quality) => put({ quality })} />}
      {!f.layers && (
        <>
          <div class="is-row">
            <Num label="Longest side" value={now} min={1} max={LARGEST} unit="px" onChange={(v) => put({ longest: v === side ? 0 : v })} width={70} />
            {side > 0 && (
              <span class="tone-muted">
                {Math.round(((size?.width ?? 0) * now) / side)} × {Math.round(((size?.height ?? 0) * now) / side)}
              </span>
            )}
          </div>
          <div class="is-row">
            <Check label="Fill transparent places" on={!!options.behind || f.id === 'jpg'} disabled={f.id === 'jpg'} onChange={(on) => put({ behind: on ? '#ffffff' : '' })} />
            {(options.behind || f.id === 'jpg') && <ColourField label="with" value={options.behind || '#ffffff'} onChange={(behind) => put({ behind })} />}
          </div>
        </>
      )}
      {f.film && film && <Check label="Play it again and again" on={options.loop} onChange={(loop) => put({ loop })} />}
    </div>
  );
}
export function ExportDialog({ desk, onClose, first }: { desk: Desk; onClose: () => void; first?: Format }) {
  const d = desk.studio.doc;
  const [options, setOptions] = useState<SaveOptions>({ ...lastExport, ...(first ? { format: first } : {}) });
  const [made, setMade] = useState<{ bytes: Uint8Array; notes: string[]; url: string | null } | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const f = FORMATS.find((x) => x.id === options.format) ?? FORMATS[0];
  useEffect(() => {
    lastExport = options;
    let live = true;
    let url: string | null = null;
    setBusy(true);
    const timer = setTimeout(() => {
      encodePicture(desk.studio, options).then(
        (r) => {
          if (!live) return;
          url = ['png', 'jpg', 'webp', 'gif', 'apng', 'avif', 'ico'].includes(options.format) ? URL.createObjectURL(new Blob([r.bytes as BlobPart], { type: f.mime })) : null;
          setMade({ ...r, url });
          setError('');
          setBusy(false);
        },
        (e: Error) => {
          if (!live) return;
          setError(e.message);
          setBusy(false);
        },
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [options]);
  return (
    <Dialog
      title="Export"
      onClose={onClose}
      wide
      testId="is-export"
      actions={
        <>
          <span class="tone-muted" aria-live="polite">
            {busy ? 'Packing…' : made ? formatBytes(made.bytes.length) : ''}
          </span>
          <button
            type="button"
            class="button button-primary"
            disabled={busy || !made}
            onClick={async () => {
              if (!made) return;
              const name = `${d.name}.${f.id === 'apng' ? 'png' : f.id}`;
              const out = await saveFile(name, made.bytes, f.mime);
              if (!out.saved) return;
              notify(`Saved to ${out.location}`);
              if (f.id === 'bimg' && desk.studio.now) {
                desk.studio.now.saved = desk.studio.now.at;
                desk.tell();
              }
              onClose();
            }}
          >
            Save
          </button>
        </>
      }
    >
      <div class="is-export">
        <ExportFields options={options} onChange={setOptions} film={d.frames.length > 1} size={d} />
        <div class="is-export-view">
          {error ? (
            <p class="tone-bad">{error}</p>
          ) : made?.url ? (
            <img src={made.url} alt="Preview of the saved file" />
          ) : (
            <p class="tone-muted">{busy ? 'Packing…' : 'This format has no preview here; it is ready to save.'}</p>
          )}
          {!!made?.notes.length && (
            <ul class="is-notes">
              {made.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
  );
}
let lastExport: SaveOptions = SAVE;

/* ------------------------------------------------------------------- all effects -- */

export function GalleryDialog({ desk, onClose, onPick }: { desk: Desk; onClose: () => void; onPick: (effect: string) => void }) {
  const [find, setFind] = useState('');
  const [pictures, setPictures] = useState<Record<string, string>>({});
  const list = useMemo(
    () => [
      ...ADJUSTMENTS.map((a) => ({ id: a.id, name: a.name, group: 'Light and colour', also: a.also })),
      ...FILTERS.map((f) => ({ id: f.id, name: f.name, group: f.group as string, also: f.also })),
    ],
    [],
  );
  useEffect(() => {
    let live = true;
    void (async () => {
      const d = desk.studio.doc;
      const k = Math.min(1, 168 / Math.max(d.width, d.height));
      const flat = putBitmap({ width: d.width, height: d.height, channels: 4, data: desk.studio.flat() });
      const small = k < 1 ? resize(flat, Math.max(1, Math.round(d.width * k)), Math.max(1, Math.round(d.height * k))) : flat;
      const canvas = document.createElement('canvas');
      canvas.width = small.width;
      canvas.height = small.height;
      const ctx = canvas.getContext('2d');
      for (const e of list) {
        if (!live) return;
        const params = (ADJUSTMENTS.find((a) => a.id === e.id) ?? FILTERS.find((f) => f.id === e.id))?.params ?? [];
        const layer = rasterLayer('', small.id, { filters: [{ id: 'x', effect: e.id, values: { ...defaults(params), ...SHOWN[e.id] }, on: true, mask: null }] });
        putBack(small);
        const data = desk.studio.render([layer], undefined, small);
        ctx?.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, small.width, small.height), 0, 0);
        const url = canvas.toDataURL('image/jpeg', 0.8);
        setPictures((p) => ({ ...p, [e.id]: url }));
        await new Promise((r) => setTimeout(r));
      }
    })();
    return () => {
      live = false;
    };
  }, []);
  const words = find.trim().toLowerCase();
  const seen = list.filter((e) => !words || `${e.name} ${e.also ?? ''} ${e.group}`.toLowerCase().includes(words));
  const groups = [...new Set(seen.map((e) => e.group))];
  return (
    <Dialog title="All adjustments and filters" onClose={onClose} wide testId="is-gallery">
      <input class="input" type="search" aria-label="Find an effect" placeholder="Find, for example blur, sepia, halftone" value={find} onInput={(e) => setFind(e.currentTarget.value)} />
      {groups.map((g) => (
        <section key={g}>
          <h3 class="is-title">{g}</h3>
          <div class="is-gallery">
            {seen
              .filter((e) => e.group === g)
              .map((e) => (
                <button key={e.id} type="button" onClick={() => onPick(e.id)}>
                  <span class="is-gallery-picture">{pictures[e.id] && <img src={pictures[e.id]} alt="" />}</span>
                  {e.name}
                </button>
              ))}
          </div>
        </section>
      ))}
      {!seen.length && <p class="tone-muted">Nothing is called that.</p>}
    </Dialog>
  );
}
const putBack = (b: { id: string; width: number; height: number; channels: 4 | 1; data: Uint8ClampedArray }) => {
  try {
    bitmap(b.id);
  } catch {
    putBitmap(b);
  }
};
/** Settings that show what an effect does when its own beginning is "no change". */
const SHOWN: Record<string, Record<string, number | string | boolean>> = {
  brightness: { brightness: 25, contrast: 30 },
  exposure: { exposure: 0.9 },
  'white-balance': { temperature: 45 },
  vibrance: { vibrance: 70, saturation: 20 },
  hue: { hue: 60 },
  'colour-balance': { cr1: 40, yb1: -30 },
};

/* ------------------------------------------------------------------ many pictures -- */

export function BatchDialog({ script, onClose }: { script: Script | null; onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [options, setOptions] = useState<SaveOptions>({ ...SAVE, format: 'jpg' });
  const [end, setEnd] = useState('');
  const [log, setLog] = useState<{ name: string; ok: boolean; text: string }[]>([]);
  const [at, setAt] = useState(-1);
  const stop = useRef(false);
  const run = async () => {
    const f = FORMATS.find((x) => x.id === options.format) ?? FORMATS[0];
    const place = isDesktop ? await pickOut('Edited pictures') : null;
    if (isDesktop && !place) return;
    stop.current = false;
    setLog([]);
    const zip: Record<string, Uint8Array> = {};
    const names = new Set<string>();
    // A studio of its own, so that the open pictures stay as they are.
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    const desk = new Desk(canvas, SETTINGS, () => {});
    try {
      for (let i = 0; i < files.length && !stop.current; i++) {
        setAt(i);
        const file = files[i];
        try {
          const { doc } = await openPicture(file.name, new Uint8Array(await file.arrayBuffer()), file.type);
          const s = desk.studio.open(doc, file.name);
          for (const a of script?.acts ?? []) desk.act(a.id, a.args);
          const { bytes } = await encodePicture(desk.studio, options);
          const stem = `${file.name.replace(/\.[^.]+$/, '')}${end}`;
          let name = `${stem}.${f.id === 'apng' ? 'png' : f.id}`;
          for (let n = 2; names.has(name.toLowerCase()); n++) name = `${stem} (${n}).${f.id}`;
          names.add(name.toLowerCase());
          if (place) await writeOut(place.token, name, bytes);
          else zip[name] = bytes;
          desk.studio.close(s);
          setLog((l) => [...l, { name, ok: true, text: formatBytes(bytes.length) }]);
        } catch (e) {
          setLog((l) => [...l, { name: file.name, ok: false, text: (e as Error).message }]);
        }
        await new Promise((r) => setTimeout(r));
      }
      if (place) await revealOut(place.token);
      else if (Object.keys(zip).length) {
        const { zipSync } = await import('fflate');
        const out = await saveFile('edited-pictures.zip', zipSync(zip, { level: 0 }), 'application/zip');
        if (out.saved) notify(`Saved to ${out.location}`);
      }
    } finally {
      setAt(-1);
      desk.studio.dispose();
    }
  };
  return (
    <Dialog
      title={script ? `${script.name} on many pictures` : 'Convert many pictures'}
      onClose={() => {
        stop.current = true;
        onClose();
      }}
      wide
      testId="is-batch"
      actions={
        at >= 0 ? (
          <button
            type="button"
            class="button"
            onClick={() => {
              stop.current = true;
            }}
          >
            Stop
          </button>
        ) : (
          <button type="button" class="button button-primary" disabled={!files.length} onClick={() => void run()}>
            {isDesktop ? 'Choose a folder and begin' : 'Begin'}
          </button>
        )
      }
    >
      <div class="is-export">
        <div class="is-form">
          <button
            type="button"
            class="button"
            onClick={async () => {
              const f = await pickFiles('image/*,.psd,.psb,.ora,.bimg,.tif,.tiff,.heic,.svg,.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2');
              if (f.length) setFiles((x) => [...x, ...f]);
            }}
          >
            Add pictures
          </button>
          <p class="tone-muted">{files.length ? `${files.length} picture${files.length > 1 ? 's' : ''}` : 'None chosen yet'}</p>
          {script && (
            <ol class="is-acts">
              {script.acts.map((a, i) => (
                <li key={i}>{sayAct(a)}</li>
              ))}
            </ol>
          )}
          <ExportFields options={options} onChange={setOptions} film={false} size={null} />
          <label class="is-wide">
            Add to the names
            <input class="input" value={end} placeholder="for example -small" onInput={(e) => setEnd(e.currentTarget.value.replace(/[\\/:*?"<>|]/g, ''))} />
          </label>
        </div>
        <div class="is-export-view">
          {at >= 0 && <progress max={files.length} value={at} aria-label="Pictures done" />}
          <ul class="is-notes">
            {log.map((l) => (
              <li key={l.name} class={l.ok ? '' : 'tone-bad'}>
                {l.name}: {l.text}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------- several into one -- */

export function CombineDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [how, setHow] = useState<StackHow | 'fuse'>('fuse');
  const [part, setPart] = useState(-1);
  const job = useRef<Running<Uint8ClampedArray> | null>(null);
  const WHAT: Record<StackHow | 'fuse', string> = {
    fuse: 'The best-lit parts of a dark, a normal and a light photo of the same view.',
    sharpest: 'Each part from the photo in which it is sharpest: for close-ups focused at different distances.',
    median: 'The middle of all: people and cars that moved are gone, and there is less noise.',
    mean: 'The average of all: less noise, moving water becomes soft.',
    lightest: 'The lightest of all: star trails, fireworks, lights of cars.',
    darkest: 'The darkest of all: reflections and flashes disappear.',
  };
  const run = async () => {
    setPart(0);
    try {
      const docs = [];
      for (const f of files) docs.push((await openPicture(f.name, new Uint8Array(await f.arrayBuffer()), f.type)).doc);
      const { width, height } = docs[0];
      if (docs.some((d) => d.width !== width || d.height !== height)) {
        notify('The pictures must all have the same size.', 'error');
        return;
      }
      const frames = docs.map((d) => {
        const l = d.layers[0];
        return { data: l.kind === 'raster' ? bitmap(l.bitmap).data : new Uint8ClampedArray(width * height * 4) };
      });
      job.current = pixelJob(how === 'fuse' ? { kind: 'fuse', frames, width, height } : { kind: 'stack', how, frames, width, height }, setPart);
      const data = await job.current.done;
      desk.studio.open(newDoc('Combined', width, height, [rasterLayer('Background', putBitmap({ width, height, channels: 4, data }).id)]), '');
      onClose();
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      job.current = null;
      setPart(-1);
    }
  };
  return (
    <Dialog
      title="Combine photos of the same view"
      onClose={() => {
        job.current?.stop();
        onClose();
      }}
      testId="is-combine"
      actions={
        <button type="button" class="button button-primary" disabled={files.length < 2 || part >= 0} onClick={() => void run()}>
          Combine
        </button>
      }
    >
      <div class="is-form">
        <button
          type="button"
          class="button"
          onClick={async () => {
            const f = await pickFiles('image/*,.tif,.tiff,.heic');
            if (f.length) setFiles((x) => [...x, ...f]);
          }}
        >
          Add photos
        </button>
        <ul class="is-notes">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              {f.name}{' '}
              <button type="button" class="button button-small button-quiet" onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
        <Pick
          label="How"
          value={how}
          options={[
            ['fuse', 'Best light (HDR look)'],
            ['sharpest', 'Sharpest (focus stacking)'],
            ['median', 'Middle'],
            ['mean', 'Average'],
            ['lightest', 'Lightest'],
            ['darkest', 'Darkest'],
          ]}
          onChange={setHow}
        />
        <p class="tone-muted">{WHAT[how]} The camera should have stood still; photos are not lined up here.</p>
        {part >= 0 && <progress max={1} value={part} aria-label="Progress" />}
      </div>
    </Dialog>
  );
}

/* ----------------------------------------------------------------------------- AI -- */

export type AiWork = 'background' | 'subject' | 'upscale' | 'erase';
const toPng = async (data: Uint8ClampedArray, width: number, height: number): Promise<Uint8Array> => (await import('../../lib/image-studio/files')).writePng(width, height, data);
export function AiDialog({ desk, work, onClose }: { desk: Desk; work: AiWork; onClose: () => void }) {
  const kind = work === 'upscale' ? 'upscale' : work === 'erase' ? 'eraser' : 'background';
  const { status } = useModels();
  const [model, setModel] = useState('');
  const [scale, setScale] = useState<'2' | '3' | '4'>('2');
  const [job, run, stop] = useJob();
  const st = desk.studio;
  const go = () =>
    void run(async () => {
      const { width, height } = st.doc;
      const look = work === 'background' || work === 'subject' ? desk.look().data : st.flat();
      const input = await toPng(look, width, height);
      const use = chosenModel(status, kind, model);
      const read = async (bytes: Uint8Array) => {
        const { doc } = await openPicture('x.png', bytes, 'image/png');
        const l = doc.layers[0];
        if (l.kind !== 'raster') throw new Error('The result could not be read.');
        return bitmap(l.bitmap);
      };
      if (work === 'background' || work === 'subject') {
        const out = await read((await runJob({ op: 'background', model: use, options: { mode: 'mask' } }, input)).bytes);
        const mask = new Uint8ClampedArray(width * height);
        for (let i = 0; i < mask.length; i++) mask[i] = out.data[i * 4];
        st.select(mask, 'new', 'Select subject');
        if (work === 'background') desk.act('mask', { how: 'selection' });
        desk.target = 'layer';
      } else if (work === 'upscale') {
        const out = await read((await runJob({ op: 'upscale', model: use, options: { scale: Number(scale) } }, input)).bytes);
        st.open(newDoc(`${st.doc.name} ${scale}x`, out.width, out.height, [rasterLayer('Background', out.id)], st.doc.dpi * Number(scale)));
      } else {
        const s = st.selection;
        if (!s) return;
        const m = new Uint8ClampedArray(width * height * 4);
        for (let i = 0; i < s.data.length; i++) {
          const v = s.data[i] > 8 ? 255 : 0;
          m.set([v, v, v, 255], i * 4);
        }
        const out = await read((await runJob({ op: 'erase' }, input, await toPng(m, width, height))).bytes);
        // Only what was selected is new.
        const data = out.data.slice();
        for (let i = 0; i < s.data.length; i++) data[i * 4 + 3] = s.data[i];
        desk.addPixels(st.fresh('Erased'), data, 0, 0, width, height, 'AI eraser');
        st.select(null);
      }
      onClose();
      return null;
    });
  const title = { background: 'Remove the background', subject: 'Select the subject', upscale: 'Enlarge with AI', erase: 'Erase with AI' }[work];
  return (
    <Dialog
      title={title}
      onClose={() => {
        if (job.running) stop();
        onClose();
      }}
      testId="is-ai"
    >
      <ModelGate kinds={[kind]} what={title}>
        <div class="is-form">
          {kind !== 'eraser' && <ModelPicker kind={kind} value={chosenModel(status, kind, model)} onChange={setModel} />}
          {work === 'upscale' && (
            <Pick
              label="Enlarge"
              value={scale}
              options={[
                ['2', '2 times'],
                ['3', '3 times'],
                ['4', '4 times'],
              ]}
              onChange={setScale}
            />
          )}
          <p class="tone-muted">
            {work === 'background' && 'The background is hidden with a mask on the layer, so you can paint parts of it back.'}
            {work === 'subject' && 'What stands out in the picture becomes the selection.'}
            {work === 'upscale' && 'The finished picture opens beside this one.'}
            {work === 'erase' && (st.selection ? 'The selected thing is replaced on a new layer.' : 'First select what should go, for example with the Lasso, and leave a little room around it.')}
          </p>
          <div class="is-row">
            <button type="button" class="button button-primary" disabled={job.running || (work === 'erase' && !st.selection)} onClick={go}>
              Begin
            </button>
            <JobStatus job={job} onStop={stop} />
          </div>
        </div>
      </ModelGate>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- keys -- */

export function KeysDialog({ keys, onClose }: { keys: readonly (readonly [string, string])[]; onClose: () => void }) {
  return (
    <Dialog title="Keys" onClose={onClose} wide>
      <dl class="is-keys">
        {keys.map(([k, what]) => (
          <div key={`${k}${what}`}>
            <dt>
              <kbd>{k}</kbd>
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
export { hex, Studio };
