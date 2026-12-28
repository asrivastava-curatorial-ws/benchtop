/** Image Studio: a picture editor with layers, in one window. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { formatBytes } from '../../lib/bytes';
import { ADJUSTMENTS } from '../../lib/image-studio/adjust';
import { newDoc, OPENS, type Opened, openPicture, writeOwn } from '../../lib/image-studio/files';
import { FILTERS } from '../../lib/image-studio/filters';
import { around } from '../../lib/image-studio/inpaint';
import { pixelJob, type Running } from '../../lib/image-studio/jobs';
import { type Doc, rasterLayer, walk } from '../../lib/image-studio/model';
import { defaults, rgb } from '../../lib/image-studio/params';
import { bitmap, contentBox, copyOut, putBitmap } from '../../lib/image-studio/pixels';
import { colourRange } from '../../lib/image-studio/select';
import type { Session } from '../../lib/image-studio/studio';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { pickFiles, saveFile } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { Desk, nameOf, type Script, type Settings, type ToolId, validSettings } from './_is-desk';
import { AiDialog, type AiWork, BatchDialog, CanvasDialog, CombineDialog, ExportDialog, GalleryDialog, KeysDialog, NewDialog, SizeDialog } from './_is-dialogs';
import { Sign } from './_is-icons';
import { OptionsBar } from './_is-options';
import { ActionsPanel, FramesPanel, HistogramBox, HistoryPanel, LayersPanel, PropertiesPanel, SelectionsPanel } from './_is-panels';
import { ColourPanel, type Counts } from './_is-parts';
import { Hands, hasTip, TOOLS } from './_is-tools';
import { Dialog, isTyping, keyOf, type Menu, MenuBar, type MenuItem, OwnWindow, Splitter, Tabs } from './_studio';

type Window = 'new' | 'size' | 'canvas' | 'export' | 'gallery' | 'batch' | 'combine' | 'keys' | 'range' | 'scripted-text' | `ai-${AiWork}` | null;
type PanelId = 'layers' | 'properties' | 'history' | 'selections' | 'frames' | 'actions';
const PANELS: readonly (readonly [PanelId, string])[] = [
  ['layers', 'Layers'],
  ['properties', 'Settings'],
  ['history', 'History'],
  ['selections', 'Kept'],
  ['frames', 'Frames'],
  ['actions', 'Actions'],
];
const KEEP = 'image-studio:open';
const GROUPS = ['Blur', 'Sharpen', 'Light', 'Noise', 'Pixels', 'Distort', 'Style', 'Draw', 'Other'] as const;

function ImageStudio() {
  const view = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [desk, setDesk] = useState<Desk | null>(null);
  const [hands, setHands] = useState<Hands | null>(null);
  const [failed, setFailed] = useState('');
  const [, again] = useState(0);
  const [panel, setPanel] = useState<PanelId>('layers');
  const [win, setWin] = useState<Window>(null);
  const [batch, setBatch] = useState<Script | null>(null);
  const [scripts, setScripts] = useState<Script[]>([]);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [at, setAt] = useState<{ x: number; y: number; colour: string | null } | null>(null);
  const [busy, setBusy] = useState<{ text: string; part: number; stop: () => void } | null>(null);
  const [wide, setWide] = useState(300);
  const [kept, setKept] = useState<{ name: string; bytes: Uint8Array }[] | null>(null);

  // The studio starts when the canvas is there.
  useLayoutEffect(() => {
    const c = view.current;
    const o = over.current;
    if (!c || !o) return;
    let live = true;
    let made: Desk | null = null;
    let h: Hands | null = null;
    void loadDocument<Settings>('image-studio:settings').then((stored) => {
      if (!live) return;
      try {
        made = new Desk(c, validSettings(stored), (s) => void saveDocument('image-studio:settings', s));
      } catch (e) {
        setFailed((e as Error).message);
        return;
      }
      h = new Hands(made, o);
      const dark = () => {
        const s = getComputedStyle(c);
        const p = rgb(s.getPropertyValue('--panel-2').trim() || '#888888');
        if (made) made.studio.look = { board: p, light: [1, 1, 1], dark: [0.82, 0.82, 0.82] };
      };
      dark();
      const m = made;
      m.studio.listen(() => again((n) => n + 1));
      const watch = new MutationObserver(() => {
        dark();
        m.studio.draw();
      });
      watch.observe(document.documentElement, { attributes: true });
      document.fonts?.addEventListener?.('loadingdone', () => {
        m.studio.cache.fonts++;
        m.studio.refresh();
      });
      const hook = globalThis as { __benchtopImage?: Desk };
      if ('__benchtopImage' in globalThis) hook.__benchtopImage = m;
      setDesk(m);
      setHands(h);
    });
    void loadDocument<Script[]>('image-studio:actions').then((s) => {
      if (live && Array.isArray(s)) setScripts(s);
    });
    void loadDocument<{ name: string; bytes: Uint8Array }[]>(KEEP).then((s) => {
      if (live && Array.isArray(s) && s.length) setKept(s);
    });
    return () => {
      live = false;
      h?.dispose();
      made?.studio.dispose();
    };
  }, []);

  // The canvas is as large as its place, in real pixels.
  useEffect(() => {
    const box = stage.current;
    if (!box || !desk) return;
    const fitCanvas = () => {
      const dpr = Math.min(3, devicePixelRatio || 1);
      for (const c of [view.current, over.current]) {
        if (!c) continue;
        c.width = Math.max(1, Math.round(box.clientWidth * dpr));
        c.height = Math.max(1, Math.round(box.clientHeight * dpr));
      }
      desk.studio.draw();
    };
    fitCanvas();
    if (desk.studio.now) desk.studio.fitView();
    const seen = new ResizeObserver(fitCanvas);
    seen.observe(box);
    return () => seen.disconnect();
  }, [desk, !!desk?.studio.now]);

  const st = desk?.studio;
  const session = st?.now ?? null;
  const doc = session?.doc ?? null;

  // A new text is typed at the side.
  const typing = desk?.typing;
  useEffect(() => {
    if (typing) setPanel('properties');
  }, [typing]);

  // Counting pixels waits until the hand rests.
  useEffect(() => {
    if (!st || !doc) {
      setCounts(null);
      return;
    }
    const timer = setTimeout(() => {
      if (st.now && !desk?.stroke) setCounts(st.histogram());
    }, 350);
    return () => clearTimeout(timer);
  }, [doc]);

  // Open pictures are kept, in case the window is closed.
  const changed = useRef(false);
  changed.current ||= !!st?.changed;
  useEffect(() => {
    if (!st) return;
    const keep = async () => {
      const list = st.sessions.filter((s) => s.saved !== s.at).slice(0, 6);
      await saveDocument(
        KEEP,
        list.map((s) => ({ name: s.doc.name, bytes: writeOwn(s.doc) })),
      );
    };
    const timer = setInterval(() => {
      if (!changed.current || desk?.stroke || desk?.placing) return;
      changed.current = false;
      void keep();
    }, 20_000);
    return () => {
      clearInterval(timer);
      if (st.sessions.some((s) => s.saved !== s.at)) void keep();
      else if (st.sessions.length) void saveDocument(KEEP, []);
    };
  }, [st]);

  const open = async (files: readonly { name: string; bytes: Uint8Array; type?: string }[], place = false) => {
    if (!desk || !st) return;
    for (const f of files) {
      const got: Opened = await openPicture(f.name, f.bytes, f.type);
      if (place && st.now) {
        const l = got.doc.layers.length === 1 && got.doc.layers[0].kind === 'raster' ? got.doc.layers[0] : null;
        if (l) st.add({ ...l, name: got.doc.name, x: Math.round((st.doc.width - got.doc.width) / 2), y: Math.round((st.doc.height - got.doc.height) / 2) }, 'Place picture');
        else st.open(got.doc, f.name);
      } else st.open(got.doc, f.name);
      if (got.notes.length) notify(got.notes.join(' '));
    }
  };
  const openFiles = async (files: readonly File[], place = false) => {
    const read = [];
    for (const f of files) read.push({ name: f.name, type: f.type, bytes: new Uint8Array(await f.arrayBuffer()) });
    await open(read, place);
  };
  const waiting = useRef<File[]>([]);
  useIncomingFiles((files) => {
    if (desk) void attempt(() => openFiles(files));
    else waiting.current.push(...files);
  });
  useEffect(() => {
    if (desk && waiting.current.length) void attempt(() => openFiles(waiting.current.splice(0)));
  }, [desk]);

  const saveOwn = () =>
    attempt(async () => {
      if (!st?.now) return;
      const s = st.now;
      const { thumbnail } = await import('../../lib/image-studio/files');
      const out = await saveFile(`${s.doc.name}.bimg`, writeOwn(s.doc, await thumbnail(s.doc, (l) => st.render(l), 256)), 'application/zip');
      if (!out.saved) return;
      s.saved = s.at;
      st.tell();
      notify(`Saved to ${out.location}`);
    });
  const close = (s: Session) => {
    if (s.saved !== s.at) {
      setClosing(s);
      return;
    }
    desk?.leave();
    st?.close(s);
  };
  const [closing, setClosing] = useState<Session | null>(null);

  const pasteOutside = async (items: DataTransferItemList | null) => {
    const file = [...(items ?? [])].find((i) => i.kind === 'file' && i.type.startsWith('image/'))?.getAsFile();
    if (!file) return false;
    await openFiles([new File([file], 'Pasted.png', { type: file.type })], !!st?.now);
    return true;
  };
  const toClipboard = async () => {
    if (!st?.clipboard) return;
    const b = bitmap(st.clipboard.bitmap);
    const { writePng } = await import('../../lib/image-studio/files');
    const png = await writePng(b.width, b.height, b.data);
    // Other programs can take it as well; not every system allows it.
    await navigator.clipboard?.write?.([new ClipboardItem({ 'image/png': new Blob([png as BlobPart], { type: 'image/png' }) })]).catch(() => {});
  };

  const job = useRef<Running<Uint8ClampedArray> | null>(null);
  /** Fills what is selected with what fits around it. */
  const fillAround = () =>
    attempt(async () => {
      if (!st?.now || !st.selection) {
        notify('First select what should go, with a little room around it.');
        return;
      }
      const s = st.selection;
      const box = contentBox(s);
      if (!box) return;
      const area = around(s, box);
      const rgba = st.flat(area);
      const mask = new Uint8ClampedArray(area.w * area.h);
      for (let y = 0; y < area.h; y++) for (let x = 0; x < area.w; x++) mask[y * area.w + x] = s.data[(area.y + y) * s.width + area.x + x] > 6 ? 255 : 0;
      const running = pixelJob({ kind: 'inpaint', rgba, mask, width: area.w, height: area.h, seed: Math.floor(Math.random() * 1e6) }, (part) => setBusy((b) => b && { ...b, part }));
      job.current = running;
      setBusy({ text: 'Filling from around', part: 0, stop: running.stop });
      try {
        const out = await running.done;
        const data = new Uint8ClampedArray(out.length);
        data.set(out);
        for (let y = 0; y < area.h; y++) for (let x = 0; x < area.w; x++) data[(y * area.w + x) * 4 + 3] = s.data[(area.y + y) * s.width + area.x + x];
        const all = putBitmap({ width: area.w, height: area.h, channels: 4, data });
        const cut = contentBox(all);
        if (!cut) return;
        desk?.addPixels(st.fresh('Filled'), copyOut(all, cut), area.x + cut.x, area.y + cut.y, cut.w, cut.h, 'Fill from around');
        st.select(null);
      } catch (e) {
        if ((e as Error).message !== 'Stopped.') throw e;
      } finally {
        job.current = null;
        setBusy(null);
      }
    });

  const effect = (id: string) => {
    if (!desk || !st?.now) return;
    setWin(null);
    if (!st.active) {
      notify('Choose a layer first.');
      return;
    }
    desk.tryEffect(id);
    setPanel('properties');
  };
  const layerEffect = (id: string) => {
    if (!desk) return;
    desk.act('effect-layer', { effect: id, values: defaults(ADJUSTMENTS.find((a) => a.id === id)?.params ?? FILTERS.find((f) => f.id === id)?.params ?? []) });
    setPanel('properties');
  };

  /* --------------------------------------------------------------------- menus -- */

  const has = !!doc;
  const l = st?.now ? st.active : null;
  const sel = !!st?.selection;
  const act = (id: string, args?: Record<string, unknown>) => () => desk?.act(id, args);
  const again2 = desk?.lastEffect;
  const MENUS: Menu[] = [
    {
      label: 'File',
      items: [
        { label: 'New…', keys: 'Ctrl+N', run: () => setWin('new') },
        { label: 'Open…', keys: 'Ctrl+O', run: () => attempt(async () => openFiles(await pickFiles(OPENS))) },
        { label: 'Place in this picture…', off: !has, run: () => attempt(async () => openFiles(await pickFiles(OPENS), true)) },
        { label: 'New from the clipboard', run: () => attempt(fromClipboard) },
        { label: 'Combine photos…', run: () => setWin('combine') },
        null,
        { label: 'Save to go on later', keys: 'Ctrl+S', off: !has, run: () => saveOwn() },
        { label: 'Export…', keys: 'Ctrl+Shift+E', off: !has, run: () => setWin('export') },
        {
          label: 'Convert many pictures…',
          run: () => {
            setBatch(null);
            setWin('batch');
          },
        },
        null,
        { label: 'Close', keys: 'Ctrl+W', off: !has, run: () => session && close(session) },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: `Undo${session && session.at > 0 ? ` ${session.steps[session.at].name.toLowerCase()}` : ''}`, keys: 'Ctrl+Z', off: !session || session.at < 1, run: () => st?.undo() },
        { label: 'Redo', keys: 'Ctrl+Shift+Z', off: !session || session.at >= session.steps.length - 1, run: () => st?.redo() },
        null,
        { label: 'Cut', keys: 'Ctrl+X', off: !sel, run: cut },
        { label: 'Copy', keys: 'Ctrl+C', off: !has, run: () => copy(false) },
        { label: 'Copy what is seen', keys: 'Ctrl+Shift+C', off: !has, run: () => copy(true) },
        { label: 'Paste', keys: 'Ctrl+V', off: !st?.clipboard, run: () => st?.paste() },
        { label: 'Clear', keys: 'Delete', off: !has, run: () => clear() },
        null,
        { label: 'Fill with the first colour', keys: 'Alt+Backspace', off: !has, run: () => desk && fillWith(desk.set.fore) },
        { label: 'Fill with the second colour', keys: 'Ctrl+Backspace', off: !has, run: () => desk && fillWith(desk.set.back) },
        { label: 'Fill from around it', keys: 'Shift+Backspace', off: !sel, run: fillAround },
        { label: 'Erase with AI…', off: !has, run: () => setWin('ai-erase') },
        null,
        { label: 'Free transform', keys: 'Ctrl+T', off: !has, run: () => transform() },
        {
          label: 'Transform the selection',
          off: !sel,
          run: () => {
            desk?.use('move');
            desk?.startPlacing(true);
          },
        },
      ],
    },
    {
      label: 'Image',
      items: [
        { label: 'Image size…', keys: 'Ctrl+Alt+I', off: !has, run: () => setWin('size') },
        { label: 'Canvas size…', keys: 'Ctrl+Alt+C', off: !has, run: () => setWin('canvas') },
        { label: 'Crop to the selection', off: !sel, run: () => cropToSelection() },
        { label: 'Trim empty borders', off: !has, run: act('trim') },
        { label: 'Enlarge with AI…', off: !has, run: () => setWin('ai-upscale') },
        null,
        { label: 'Turn right', off: !has, run: act('turn', { how: 'right' }) },
        { label: 'Turn left', off: !has, run: act('turn', { how: 'left' }) },
        { label: 'Turn half round', off: !has, run: act('turn', { how: 'half' }) },
        { label: 'Mirror left to right', off: !has, run: act('turn', { how: 'across' }) },
        { label: 'Mirror top to bottom', off: !has, run: act('turn', { how: 'down' }) },
        null,
        {
          label: 'Adjust',
          off: !has,
          items: ADJUSTMENTS.map((a) => ({
            label: `${a.name}…`,
            keys: { levels: 'Ctrl+L', curves: 'Ctrl+M', hue: 'Ctrl+U', 'colour-balance': 'Ctrl+B', invert: 'Ctrl+I' }[a.id],
            run: () => effect(a.id),
          })),
        },
        { label: 'Merged copy as a layer', keys: 'Ctrl+Shift+Alt+E', off: !has, run: act('stamp') },
        { label: 'Flatten', off: !has, run: act('flatten') },
      ],
    },
    {
      label: 'Layer',
      items: [
        { label: 'New layer', keys: 'Ctrl+Shift+N', off: !has, run: act('new-layer') },
        {
          label: 'Fill layer',
          off: !has,
          items: [
            { label: 'One colour', run: act('fill-layer', { colour: desk?.set.fore }) },
            { label: 'Gradient', run: act('fill-layer', { colour: desk?.set.fore, gradient: true }) },
          ],
        },
        { label: 'Adjustment layer', off: !has, items: ADJUSTMENTS.map((a) => ({ label: a.name, run: () => layerEffect(a.id) })) },
        { label: 'Filter layer', off: !has, items: FILTERS.map((f) => ({ label: f.name, run: () => layerEffect(f.id) })) },
        null,
        { label: 'Duplicate', keys: 'Ctrl+J', off: !l, run: () => desk?.act(sel ? 'copy-layer' : 'duplicate') },
        { label: 'New layer from cut', keys: 'Ctrl+Shift+J', off: !sel, run: act('copy-layer', { cut: true }) },
        { label: 'Delete', off: !l, run: act('delete') },
        null,
        { label: 'Group', keys: 'Ctrl+G', off: !l, run: act('group') },
        { label: 'Ungroup', keys: 'Ctrl+Shift+G', off: l?.kind !== 'group', run: act('ungroup') },
        { label: 'Merge down', keys: 'Ctrl+E', off: !l, run: act('merge') },
        null,
        { label: 'To pixels', off: !l || l.kind === 'adjust' || (l.kind === 'raster' && !l.matrix && !l.filters.length), run: act('rasterise') },
        { label: 'Smart layer', off: !l || l.kind === 'adjust' || (l.kind === 'raster' && !!l.matrix), run: act('smart') },
        null,
        {
          label: 'Mask',
          off: !l,
          items: [
            { label: 'Show everything', off: !!l?.mask, run: act('mask', { how: 'show' }) },
            { label: 'Hide everything', off: !!l?.mask, run: act('mask', { how: 'hide' }) },
            { label: 'From the selection', off: !!l?.mask || !sel, run: act('mask', { how: 'selection' }) },
            { label: 'Without the selection', off: !!l?.mask || !sel, run: act('mask', { how: 'selection-out' }) },
            null,
            { label: 'Invert', keys: 'Ctrl+Shift+I', off: !l?.mask, run: act('invert-mask') },
            { label: 'Apply', off: !l?.mask, run: act('unmask', { apply: true }) },
            { label: 'Remove', off: !l?.mask, run: act('unmask') },
          ],
        },
        { label: 'Remove the background…', off: !l, run: () => setWin('ai-background') },
        { label: 'Text at an edge…', off: !has, run: () => setWin('scripted-text') },
      ],
    },
    {
      label: 'Select',
      items: [
        { label: 'All', keys: 'Ctrl+A', off: !has, run: act('select-all') },
        { label: 'Nothing', keys: 'Ctrl+D', off: !sel, run: act('deselect') },
        { label: 'Invert', keys: 'Ctrl+Shift+A', off: !has, run: act('invert-selection') },
        null,
        { label: 'What the layer shows', off: !l, run: act('select-layer') },
        { label: 'By colour…', off: !has, run: () => setWin('range') },
        { label: 'The subject…', off: !has, run: () => setWin('ai-subject') },
        null,
        ...(['grow', 'shrink', 'feather', 'smooth', 'border'] as const).map(
          (how): MenuItem => ({
            label: { grow: 'Grow', shrink: 'Shrink', feather: 'Feather', smooth: 'Smooth', border: 'Border' }[how],
            off: !sel,
            items: [1, 2, 4, 8, 16, 32, 64].map((by) => ({ label: `${by} pixel${by > 1 ? 's' : ''}`, run: act('reshape', { how, by }) })),
          }),
        ),
        null,
        { label: 'Paint the selection', keys: 'Q', on: desk?.target === 'selection', off: !has, run: () => quickMask() },
        {
          label: 'Show it as a veil',
          on: !!st?.veil,
          off: !has,
          run: () => {
            if (st) {
              st.veil = !st.veil;
              st.draw();
              st.tell();
            }
          },
        },
      ],
    },
    {
      label: 'Filter',
      items: [
        { label: again2 ? `${nameOf(again2.effect)} again` : 'The last one again', keys: 'Ctrl+F', off: !again2 || !has, run: () => again2 && desk?.act('effect', { ...again2, keep: desk.set.keep }) },
        { label: 'All at a glance…', off: !has, run: () => setWin('gallery') },
        null,
        ...GROUPS.map((g): MenuItem => ({ label: g, off: !has, items: FILTERS.filter((f) => f.group === g).map((f) => ({ label: `${f.name}…`, run: () => effect(f.id) })) })),
      ],
    },
    {
      label: 'View',
      items: [
        { label: 'Nearer', keys: 'Ctrl++', off: !has, run: () => st?.zoomTo((session?.view.scale ?? 1) * 1.5) },
        { label: 'Farther', keys: 'Ctrl+-', off: !has, run: () => st?.zoomTo((session?.view.scale ?? 1) / 1.5) },
        { label: 'All of it', keys: 'Ctrl+0', off: !has, run: () => st?.fitView() },
        { label: '100 %', keys: 'Ctrl+1', off: !has, run: () => st?.zoomTo(1) },
        null,
        { label: 'Rulers', keys: 'Ctrl+R', on: !!desk?.set.rulers, run: () => desk?.put({ rulers: !desk.set.rulers }) },
        { label: 'Guides', keys: 'Ctrl+;', on: !!desk?.set.guides, run: () => desk?.put({ guides: !desk.set.guides }) },
        { label: 'Grid', on: !!desk?.set.grid, run: () => desk?.put({ grid: !desk.set.grid }) },
        { label: 'Snap', on: !!desk?.set.snap, run: () => desk?.put({ snap: !desk.set.snap }) },
        null,
        { label: 'Keys…', keys: 'F1', run: () => setWin('keys') },
      ],
    },
  ];

  /* ---------------------------------------------------------------------- acts -- */

  function copy(all: boolean) {
    if (st?.copy(all)) void toClipboard();
  }
  function cut() {
    if (!st?.copy()) return;
    void toClipboard();
    desk?.act('clear');
  }
  function clear() {
    if (!desk || !st?.now) return;
    if (st.selection) desk.act('clear');
    else desk.act('delete');
  }
  function fillWith(colour: string) {
    if (!desk || !st?.now) return;
    if (st.active?.kind === 'fill') {
      st.change(st.active.id, 'Fill', (x) => ({ ...x, colour, gradient: null }) as typeof x);
      return;
    }
    desk.act('fill', { colour });
  }
  function transform() {
    if (!desk) return;
    desk.use('move');
    desk.startPlacing();
  }
  function quickMask() {
    if (!desk || !st) return;
    const on = desk.target !== 'selection';
    desk.target = on ? 'selection' : 'layer';
    st.veil = on;
    if (on && !hasTip(desk.tool)) desk.use('brush');
    if (!on && st.now?.selection && !contentBox(st.now.selection)) st.now.selection = null;
    st.draw();
    st.tell();
  }
  function cropToSelection() {
    const b = st?.selection && contentBox(st.selection);
    if (b) st?.recanvas(b.x, b.y, b.w, b.h, 'Crop', desk?.set.cropDrop);
  }
  async function fromClipboard() {
    const items = await navigator.clipboard.read();
    for (const i of items) {
      const type = i.types.find((t) => t.startsWith('image/'));
      if (!type) continue;
      const blob = await i.getType(type);
      await open([{ name: 'Clipboard.png', type, bytes: new Uint8Array(await blob.arrayBuffer()) }]);
      return;
    }
    notify('There is no picture on the clipboard.');
  }

  /* ---------------------------------------------------------------------- keys -- */

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    if (!desk || !hands || !st || win || closing || isTyping(e)) return;
    if (root.current && !root.current.isConnected) return;
    const k = keyOf(e);
    if (e.key === ' ') {
      if ((e.target as HTMLElement).closest('button, a, summary')) return;
      e.preventDefault();
      if (!hands.space) {
        hands.space = true;
        hands.draw();
      }
      return;
    }
    if (hands.key(e)) {
      e.preventDefault();
      return;
    }
    const run: Record<string, () => void> = {
      'Ctrl+N': () => setWin('new'),
      'Ctrl+O': () => void attempt(async () => openFiles(await pickFiles(OPENS))),
      'Ctrl+S': () => void saveOwn(),
      'Ctrl+Shift+E': () => setWin('export'),
      'Ctrl+W': () => session && close(session),
      'Ctrl+Z': () => st.undo(),
      'Ctrl+Shift+Z': () => st.redo(),
      'Ctrl+Y': () => st.redo(),
      'Ctrl+X': cut,
      'Ctrl+C': () => copy(false),
      'Ctrl+Shift+C': () => copy(true),
      'Ctrl+T': transform,
      'Ctrl+Alt+I': () => setWin('size'),
      'Ctrl+Alt+C': () => setWin('canvas'),
      'Ctrl+L': () => effect('levels'),
      'Ctrl+M': () => effect('curves'),
      'Ctrl+U': () => effect('hue'),
      'Ctrl+B': () => effect('colour-balance'),
      'Ctrl+I': () => (desk.target === 'mask' && st.active?.mask ? desk.act('invert-mask') : desk.act('effect', { effect: 'invert', values: {}, keep: false })),
      'Ctrl+Shift+I': () => desk.act(st.active?.mask ? 'invert-mask' : 'invert-selection'),
      'Ctrl+Shift+N': () => desk.act('new-layer'),
      'Ctrl+J': () => desk.act(st.selection ? 'copy-layer' : 'duplicate'),
      'Ctrl+Shift+J': () => desk.act('copy-layer', { cut: true }),
      'Ctrl+G': () => desk.act('group'),
      'Ctrl+Shift+G': () => desk.act('ungroup'),
      'Ctrl+E': () => desk.act('merge'),
      'Ctrl+Alt+Shift+E': () => desk.act('stamp'),
      'Ctrl+A': () => desk.act('select-all'),
      'Ctrl+D': () => desk.act('deselect'),
      'Ctrl+Shift+A': () => desk.act('invert-selection'),
      'Ctrl+F': () => again2 && desk.act('effect', { ...again2, keep: desk.set.keep }),
      'Ctrl+0': () => st.fitView(),
      'Ctrl+1': () => st.zoomTo(1),
      'Ctrl++': () => st.zoomTo((session?.view.scale ?? 1) * 1.5),
      'Ctrl+=': () => st.zoomTo((session?.view.scale ?? 1) * 1.5),
      'Ctrl+-': () => st.zoomTo((session?.view.scale ?? 1) / 1.5),
      'Ctrl+R': () => desk.put({ rulers: !desk.set.rulers }),
      'Ctrl+;': () => desk.put({ guides: !desk.set.guides }),
      F1: () => setWin('keys'),
      Delete: clear,
      Backspace: clear,
      'Alt+Backspace': () => fillWith(desk.set.fore),
      'Ctrl+Backspace': () => fillWith(desk.set.back),
      'Shift+Backspace': () => void fillAround(),
      X: () => desk.put({ fore: desk.set.back, back: desk.set.fore }),
      D: () => desk.put({ fore: '#000000', back: '#ffffff' }),
      Q: quickMask,
      '[': () => desk.putTip({ size: Math.max(1, Math.round(desk.tip.size * (desk.tip.size > 12 ? 0.85 : 1)) - (desk.tip.size > 12 ? 0 : 1)) }),
      ']': () => desk.putTip({ size: Math.min(2000, Math.round(desk.tip.size * (desk.tip.size > 12 ? 1.18 : 1)) + (desk.tip.size > 12 ? 0 : 1)) }),
      '{': () => desk.putTip({ hardness: Math.max(0, desk.tip.hardness - 25) }),
      '}': () => desk.putTip({ hardness: Math.min(100, desk.tip.hardness + 25) }),
    };
    if (run[k]) {
      if (!has && !['Ctrl+N', 'Ctrl+O', 'F1', 'X', 'D'].includes(k)) return;
      e.preventDefault();
      run[k]();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^\d$/.test(e.key) && hasTip(desk.tool)) {
      desk.putTip({ opacity: e.key === '0' ? 100 : Number(e.key) * 10 });
      return;
    }
    const mine = TOOLS.filter((t) => t.key === e.key.toUpperCase());
    if (!mine.length) return;
    const now = mine.findIndex((t) => t.id === desk.tool);
    desk.use(now >= 0 ? (e.shiftKey ? mine[(now + 1) % mine.length].id : desk.tool) : (lastOf.current[mine[0].key] ?? mine[0].id));
  };
  const lastOf = useRef<Record<string, ToolId>>({});
  if (desk) lastOf.current[TOOLS.find((t) => t.id === desk.tool)?.key ?? ''] = desk.tool;
  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current(e);
    const up = (e: KeyboardEvent) => {
      if (e.key === ' ' && hands) {
        hands.space = false;
        hands.draw();
      }
    };
    const paste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement).closest?.('input, textarea, dialog')) return;
      e.preventDefault();
      void attempt(async () => {
        if (!(await pasteRef.current(e.clipboardData?.items ?? null))) desk?.studio.paste();
      });
    };
    addEventListener('keydown', down);
    addEventListener('keyup', up);
    addEventListener('paste', paste);
    return () => {
      removeEventListener('keydown', down);
      removeEventListener('keyup', up);
      removeEventListener('paste', paste);
    };
  }, [hands]);
  const pasteRef = useRef(pasteOutside);
  pasteRef.current = pasteOutside;

  // The pointer's place and the colour under it, not more often than the screen shows.
  useEffect(() => {
    if (!hands || !desk) return;
    let wait = 0;
    hands.onPointer = (p) => {
      if (wait) return;
      wait = requestAnimationFrame(() => {
        wait = 0;
        const q = desk.pointer;
        setAt(q && p && desk.studio.now ? { ...q, colour: desk.stroke ? null : desk.colourAt(q, 1) } : null);
      });
    };
    const el = over.current;
    if (!el) return;
    el.addEventListener('wheel', hands.onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(wait);
      el.removeEventListener('wheel', hands.onWheel);
    };
  }, [hands]);

  const chosenTool = TOOLS.find((t) => t.id === desk?.tool);
  const layerCount = useMemo(() => {
    let n = 0;
    if (doc) walk(doc.layers, () => n++);
    return n;
  }, [doc]);

  return (
    <div
      class="tool tool-frame is-studio"
      ref={root}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const files = [...(e.dataTransfer?.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        void attempt(() => openFiles(files, !!st?.now && files.every((f) => f.type.startsWith('image/')) && !!(e.target as HTMLElement).closest('.is-stage, .is-side')));
      }}
    >
      <header class="is-top">
        <MenuBar label="Image Studio" menus={MENUS} />
        <div class="is-tabs" role="group" aria-label="Open pictures">
          {st?.sessions.map((s) => (
            <span key={s.id} class={`is-tab${s === session ? ' is-on' : ''}`}>
              <button
                type="button"
                aria-pressed={s === session}
                onClick={() => {
                  desk?.settle();
                  st.show(s);
                }}
              >
                {s.doc.name}
                {s.saved !== s.at && <span title="Not saved yet"> •</span>}
              </button>
              <button type="button" class="is-tab-close" aria-label={`Close ${s.doc.name}`} onClick={() => close(s)}>
                ×
              </button>
            </span>
          ))}
        </div>
        <span class="is-gap" />
        <OwnWindow id="image-studio" title="Image Studio" />
        <button type="button" class="button button-small" disabled={!session || session.at < 1} onClick={() => st?.undo()}>
          Undo
        </button>
        <button type="button" class="button button-small" disabled={!session || session.at >= session.steps.length - 1} onClick={() => st?.redo()}>
          Redo
        </button>
        <button type="button" class="button button-small button-primary" disabled={!has} onClick={() => setWin('export')}>
          Export
        </button>
      </header>
      {desk && hands && has && (
        <div class="is-options" role="toolbar" aria-label={`Settings of ${chosenTool?.name ?? 'the tool'}`}>
          <strong class="is-tool-name">{desk.placing ? 'Transform' : chosenTool?.name}</strong>
          <OptionsBar desk={desk} hands={hands} />
        </div>
      )}
      <div class="is-body" style={{ '--side': `${wide}px` }}>
        <div class="is-tools" role="toolbar" aria-label="Tools" aria-orientation="vertical">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              class={`is-tool${desk?.tool === t.id ? ' is-on' : ''}`}
              aria-pressed={desk?.tool === t.id}
              aria-label={t.name}
              title={`${t.name} (${t.key})\n${t.help}`}
              disabled={!has}
              onClick={() => desk?.use(t.id)}
              data-tool={t.id}
            >
              <Sign name={t.id} />
            </button>
          ))}
        </div>
        <div class="is-middle">
          <div class="is-stage" ref={stage} data-testid="is-stage">
            <canvas ref={view} class="is-canvas" hidden={!has} />
            <div
              class="is-over"
              hidden={!has}
              role="application"
              aria-label={doc ? `${doc.name}: ${doc.width} by ${doc.height} pixels, ${layerCount} layers. ${chosenTool?.name}: ${chosenTool?.help}` : 'Picture'}
              tabIndex={has ? 0 : -1}
            >
              <canvas
                ref={over}
                onPointerDown={(e) => hands?.onDown(e)}
                onPointerMove={(e) => hands?.onMove(e)}
                onPointerUp={(e) => hands?.onUp(e)}
                onPointerCancel={(e) => hands?.onUp(e)}
                onPointerLeave={() => hands?.onLeave()}
                onDblClick={() => hands?.onDouble()}
                onContextMenu={(e) => e.preventDefault()}
                onAuxClick={(e) => e.preventDefault()}
              />
            </div>
            {!has && (
              <div class="is-start">
                {failed ? (
                  <p class="tone-bad">{failed}</p>
                ) : (
                  <>
                    <h2>Open a picture</h2>
                    <p>Photos, PSD, ORA, SVG, TIFF, HEIC, GIF and camera files (CR2, NEF, ARW, DNG and more). You can also drop them here or paste one.</p>
                    <div class="is-row">
                      <button type="button" class="button button-primary" onClick={() => attempt(async () => openFiles(await pickFiles(OPENS)))}>
                        Open
                      </button>
                      <button type="button" class="button" onClick={() => setWin('new')}>
                        New picture
                      </button>
                      <button
                        type="button"
                        class="button"
                        onClick={() =>
                          void attempt(async () => {
                            desk?.studio.open(await sample());
                          })
                        }
                      >
                        Try an example
                      </button>
                    </div>
                    {kept && (
                      <div class="is-kept">
                        <h3>Not saved last time</h3>
                        <ul>
                          {kept.map((k, i) => (
                            <li key={`${k.name}-${i}`}>
                              <button
                                type="button"
                                class="button button-small"
                                onClick={() =>
                                  attempt(async () => {
                                    await open([{ name: `${k.name}.bimg`, bytes: k.bytes }]);
                                    setKept(kept.filter((_, j) => j !== i));
                                  })
                                }
                              >
                                {k.name}, {formatBytes(k.bytes.length)}
                              </button>
                            </li>
                          ))}
                        </ul>
                        <button
                          type="button"
                          class="button button-small button-quiet"
                          onClick={() => {
                            setKept(null);
                            void saveDocument(KEEP, []);
                          }}
                        >
                          Forget them
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
            {busy && (
              <div class="is-busy" role="status">
                <span>{busy.text}</span>
                <progress max={1} value={busy.part} aria-label={busy.text} />
                <button type="button" class="button button-small" onClick={busy.stop}>
                  Stop
                </button>
              </div>
            )}
          </div>
          {doc && session && (
            <footer class="is-status">
              <label class="is-zoom">
                <span class="visually-hidden">Zoom</span>
                <input
                  type="range"
                  min={-4}
                  max={5}
                  step={0.05}
                  value={Math.log2(session.view.scale)}
                  aria-valuetext={`${Math.round(session.view.scale * 100)} %`}
                  onInput={(e) => st?.zoomTo(2 ** Number(e.currentTarget.value))}
                />
              </label>
              <button type="button" class="button button-small button-quiet" title="Show all of it" onClick={() => st?.fitView()} data-testid="is-zoom">
                {session.view.scale >= 0.1 ? Math.round(session.view.scale * 100) : (session.view.scale * 100).toFixed(1)} %
              </button>
              <span data-testid="is-size-text">
                {doc.width} × {doc.height}
              </span>
              <span>{doc.dpi} dpi</span>
              <span class="is-gap" />
              <span class="is-help">{chosenTool?.help}</span>
              <span title="Memory the open pictures use">{formatBytes(st?.memory() ?? 0)}</span>
            </footer>
          )}
        </div>
        {desk && hands && (
          <>
            <Splitter label="Width of the panels" side="after" value={wide} min={220} max={520} onChange={setWide} />
            <aside class="is-side" aria-label="Panels">
              <HistogramBox counts={counts} colour={at?.colour ?? null} position={at} />
              <ColourPanel
                open={desk.set.colours}
                onOpen={(colours) => desk.put({ colours })}
                fore={desk.set.fore}
                back={desk.set.back}
                swatches={desk.set.swatches}
                onFore={(fore) => desk.put({ fore })}
                onSwap={() => desk.put({ fore: desk.set.back, back: desk.set.fore })}
                onSwatches={(swatches) => desk.put({ swatches })}
              />
              <Tabs label="Panels" value={panel} items={PANELS} onChange={setPanel} />
              <div class="is-side-body">
                {panel === 'layers' && <LayersPanel desk={desk} hands={hands} onMenu={() => setWin('gallery')} />}
                {panel === 'properties' && <PropertiesPanel desk={desk} hands={hands} counts={counts} />}
                {panel === 'history' && <HistoryPanel desk={desk} hands={hands} />}
                {panel === 'selections' && <SelectionsPanel desk={desk} hands={hands} />}
                {panel === 'frames' && <FramesPanel desk={desk} hands={hands} onExport={() => setWin('export')} />}
                {panel === 'actions' && (
                  <ActionsPanel
                    desk={desk}
                    hands={hands}
                    scripts={scripts}
                    onScripts={(s) => {
                      setScripts(s);
                      void saveDocument('image-studio:actions', s);
                    }}
                    onBatch={(s) => {
                      setBatch(s);
                      setWin('batch');
                    }}
                  />
                )}
              </div>
            </aside>
          </>
        )}
      </div>
      {win === 'new' && desk && (
        <NewDialog
          onClose={() => setWin(null)}
          onMake={(d) => {
            setWin(null);
            desk.studio.open(d);
          }}
        />
      )}
      {win === 'size' && desk && <SizeDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'canvas' && desk && <CanvasDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'export' && desk && <ExportDialog desk={desk} onClose={() => setWin(null)} first={doc && doc.frames.length > 1 ? 'gif' : undefined} />}
      {win === 'gallery' && desk && <GalleryDialog desk={desk} onClose={() => setWin(null)} onPick={effect} />}
      {win === 'batch' && <BatchDialog script={batch} onClose={() => setWin(null)} />}
      {win === 'combine' && desk && <CombineDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'keys' && <KeysDialog keys={keyList(MENUS)} onClose={() => setWin(null)} />}
      {win === 'range' && desk && <RangeDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'scripted-text' && desk && <EdgeTextDialog desk={desk} onClose={() => setWin(null)} />}
      {win?.startsWith('ai-') && desk && <AiDialog desk={desk} work={win.slice(3) as AiWork} onClose={() => setWin(null)} />}
      {closing && (
        <Dialog
          title={`Close “${closing.doc.name}”?`}
          onClose={() => setClosing(null)}
          actions={
            <>
              <button
                type="button"
                class="button button-danger"
                onClick={() => {
                  const s = closing;
                  setClosing(null);
                  desk?.leave();
                  st?.close(s);
                }}
              >
                Close without saving
              </button>
              <button type="button" class="button button-primary" onClick={() => setClosing(null)}>
                Keep it open
              </button>
            </>
          }
        >
          <p>It has changes that are not saved.</p>
        </Dialog>
      )}
    </div>
  );
}

function RangeDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [colour, setColour] = useState(desk.set.fore);
  const [fuzz, setFuzz] = useState(40);
  const look = useMemo(() => desk.look(), []);
  const canvas = useRef<HTMLCanvasElement>(null);
  const mask = useMemo(() => colourRange(look, rgb(colour).map((v) => v * 255) as [number, number, number], fuzz), [colour, fuzz]);
  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const k = Math.min(1, 420 / Math.max(look.width, look.height));
    c.width = Math.max(1, Math.round(look.width * k));
    c.height = Math.max(1, Math.round(look.height * k));
    const image = ctx.createImageData(c.width, c.height);
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++) {
        const v = mask[Math.floor(y / k) * look.width + Math.floor(x / k)];
        image.data.set([v, v, v, 255], (y * c.width + x) * 4);
      }
    ctx.putImageData(image, 0, 0);
  }, [mask]);
  return (
    <Dialog
      title="Select by colour"
      onClose={onClose}
      actions={
        <button
          type="button"
          class="button button-primary"
          onClick={() => {
            desk.studio.select(mask, 'new', 'Select by colour');
            onClose();
          }}
        >
          Select
        </button>
      }
    >
      <div class="is-form">
        <div class="is-row">
          <label class="is-colour">
            Colour
            <input type="color" value={colour} onInput={(e) => setColour(e.currentTarget.value)} />
          </label>
          <label>
            How near <input type="range" min={1} max={200} value={fuzz} onInput={(e) => setFuzz(Number(e.currentTarget.value))} />
          </label>
        </div>
        <canvas
          ref={canvas}
          class="is-range"
          role="img"
          aria-label="White: what will be selected. Click to take the colour of a place."
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const i = (Math.floor(((e.clientY - r.top) / r.height) * look.height) * look.width + Math.floor(((e.clientX - r.left) / r.width) * look.width)) * 4;
            setColour(`#${[0, 1, 2].map((z) => look.data[i + z].toString(16).padStart(2, '0')).join('')}`);
          }}
        />
        <p class="tone-muted">White is what will be selected. Click in it to take the colour of a place.</p>
      </div>
    </Dialog>
  );
}
function EdgeTextDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [text, setText] = useState('© ');
  const [place, setPlace] = useState<[number, number]>([1, 1]);
  const [part, setPart] = useState(4);
  const [strength, setStrength] = useState(70);
  const [colour, setColour] = useState('#ffffff');
  return (
    <Dialog
      title="Text at an edge"
      onClose={onClose}
      actions={
        <button
          type="button"
          class="button button-primary"
          disabled={!text.trim()}
          onClick={() => {
            desk.act('text', { style: { text, colour, weight: 600, font: desk.set.text.font }, ax: place[0], ay: place[1], part, opacity: strength / 100 });
            onClose();
          }}
        >
          Add
        </button>
      }
    >
      <div class="is-form">
        <label class="is-wide">
          Text
          <input class="input" value={text} onInput={(e) => setText(e.currentTarget.value)} />
        </label>
        <fieldset class="is-anchor">
          <legend>Place</legend>
          {[0, 0.5, 1].map((y) =>
            [0, 0.5, 1].map((x) => (
              <button
                key={`${x}${y}`}
                type="button"
                aria-pressed={place[0] === x && place[1] === y}
                aria-label={`${['top', 'middle', 'bottom'][y * 2]} ${['left', 'centre', 'right'][x * 2]}`}
                onClick={() => setPlace([x, y])}
              />
            )),
          )}
        </fieldset>
        <label>
          Size <input type="range" min={1} max={30} step={0.5} value={part} onInput={(e) => setPart(Number(e.currentTarget.value))} /> {part} % of the picture
        </label>
        <label>
          Opacity <input type="range" min={5} max={100} value={strength} onInput={(e) => setStrength(Number(e.currentTarget.value))} /> {strength} %
        </label>
        <label class="is-colour">
          Colour
          <input type="color" value={colour} onInput={(e) => setColour(e.currentTarget.value)} />
        </label>
        <p class="tone-muted">Recorded in an action, it fits pictures of any size: good for signing many at once.</p>
      </div>
    </Dialog>
  );
}

const keyList = (menus: readonly Menu[]): (readonly [string, string])[] => {
  const out: (readonly [string, string])[] = TOOLS.map((t) => [t.key, t.name] as const);
  const see = (items: Menu['items']) => {
    for (const i of items) {
      if (i?.keys) out.push([i.keys, i.label.replace('…', '')]);
      if (i?.items) see(i.items);
    }
  };
  for (const m of menus) see(m.items);
  return [
    ...out,
    ['X', 'Swap the two colours'],
    ['D', 'Black and white'],
    ['[  ]', 'Smaller or larger brush'],
    ['{  }', 'Softer or harder brush'],
    ['1 … 0', 'Strength 10 % … 100 %'],
    ['Space', 'Drag the view'],
    ['Ctrl+wheel', 'Nearer or farther'],
    ['Shift+tool key', 'The next tool with that key'],
    ['Enter', 'Finish'],
    ['Escape', 'Cancel'],
  ];
};

/** A drawn landscape to try things on. */
async function sample(): Promise<Doc> {
  const [w, h] = [1200, 800];
  const paint = (draw: (c: CanvasRenderingContext2D) => void) => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext('2d', { willReadFrequently: true });
    if (!c) throw new Error('A drawing surface could not be made.');
    draw(c);
    return putBitmap({ width: w, height: h, channels: 4, data: c.getImageData(0, 0, w, h).data }).id;
  };
  const hill = (c: CanvasRenderingContext2D, base: number, tall: number, seed: number, colour: string) => {
    c.beginPath();
    c.moveTo(0, h);
    for (let x = 0; x <= w; x += 4) c.lineTo(x, base - tall * (0.5 + 0.5 * Math.sin(x / 210 + seed)) - tall * 0.35 * Math.sin(x / 71 + seed * 2.3) - tall * 0.08 * Math.sin(x / 17 + seed));
    c.lineTo(w, h);
    c.closePath();
    c.fillStyle = colour;
    c.fill();
  };
  const layers = [
    rasterLayer(
      'Sky',
      paint((c) => {
        const g = c.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, '#24407c');
        g.addColorStop(0.45, '#d9826b');
        g.addColorStop(0.62, '#f8d394');
        c.fillStyle = g;
        c.fillRect(0, 0, w, h);
        c.fillStyle = '#fff3cf';
        c.beginPath();
        c.arc(820, 400, 54, 0, Math.PI * 2);
        c.fill();
      }),
    ),
    rasterLayer(
      'Far hills',
      paint((c) => hill(c, 560, 120, 1.2, '#7a5a78')),
    ),
    rasterLayer(
      'Hills',
      paint((c) => hill(c, 660, 130, 3.4, '#41496b')),
    ),
    rasterLayer(
      'Trees',
      paint((c) => {
        hill(c, 760, 60, 5.1, '#1d2438');
        c.fillStyle = '#1d2438';
        for (let i = 0; i < 46; i++) {
          const x = (i * 263) % w;
          const t = 60 + ((i * 71) % 70);
          const y = 760 - 60 * (0.5 + 0.5 * Math.sin(x / 210 + 5.1));
          c.beginPath();
          c.moveTo(x - t * 0.2, y + 20);
          c.lineTo(x, y - t);
          c.lineTo(x + t * 0.2, y + 20);
          c.fill();
        }
      }),
    ),
  ];
  return newDoc('Evening hills', w, h, layers, 150);
}
export default defineWorkspaceTool(ImageStudio);
