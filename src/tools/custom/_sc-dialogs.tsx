/** Where pages come from (scanner, camera, phone), and where they go (export); and the list of scans. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { sendToTool } from '../../app/handoff';
import { formatBytes } from '../../lib/bytes';
import { cameraError, listCameras, openCamera } from '../../lib/camera';
import { LOOKS, type LookId } from '../../lib/scan/clean';
import { jpegOf, type Picture, picturesOf } from '../../lib/scan/engine';
import { findPage } from '../../lib/scan/find';
import { documentsOf, millimetres, named, PAPER_MM, type Page, textOf } from '../../lib/scan/model';
import type { Ready } from '../../lib/scan/out';
import { phonePage } from '../../lib/scan/phone';
import type { Quad } from '../../lib/scan/pix';
import { PAPERS } from '../../lib/scan/warp';
import { isDesktop, saveFile } from '../../platform';
import { type HubStatus, hubAddresses, hubAvailable, hubConfigure, hubInbox, hubInboxFile, hubInboxRemove, hubPublish, hubStart, hubStatus, hubStop, hubUnpublish, newSite } from '../../platform/hub';
import { findScanners, lookAtScanner, type Scanner, type ScannerOffer, scannersAvailable, scanPages } from '../../platform/scanner';
import { pickOut, writeOut } from '../../platform/sounds';
import { attempt, notify } from '../../ui/toast';
import { CopyAddress, QrCode } from './_hub';
import { Desk, type Language, type Listed, listScans } from './_sc-state';
import { Sure, usePersistentState } from './_shared';
import { Check, Dialog, Num, Pick } from './_studio';

export const LANGUAGES: readonly (readonly [Language, string])[] = [
  ['eng', 'English'],
  ['hin', 'Hindi (and other Devanagari)'],
  ['eng+hin', 'English and Hindi'],
];

export function ScansDialog({ desk, onClose, onOpen, onNew }: { desk: Desk; onClose: () => void; onOpen: (id: string) => void; onNew: () => void }) {
  const [list, setList] = useState<Listed[] | null>(null);
  useEffect(() => {
    void desk.keep().then(listScans).then(setList);
  }, []);
  return (
    <Dialog
      title="Scans"
      testId="sc-scans"
      onClose={onClose}
      actions={
        <button type="button" class="button button-primary" onClick={onNew}>
          New scan
        </button>
      }
    >
      {list?.length === 0 && <p class="tone-muted">Nothing has been scanned yet.</p>}
      <ul class="is-list as-projects">
        {list?.map((s) => (
          <li key={s.id}>
            <button type="button" class="as-project" aria-current={s.id === desk.scan.id ? 'true' : undefined} onClick={() => (s.id === desk.scan.id ? onClose() : onOpen(s.id))}>
              <strong>{s.name}</strong>
              <span>
                {s.pages} {s.pages === 1 ? 'page' : 'pages'}, changed {new Date(s.changed).toLocaleString()}
              </span>
            </button>
            {s.id !== desk.scan.id && (
              <Sure
                sure="With its pictures?"
                onConfirm={() =>
                  attempt(async () => {
                    await Desk.remove(s.id);
                    setList(await listScans());
                  })
                }
              >
                Delete
              </Sure>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/* -------------------------------------------------------------------- scanner -- */

const MODES = { colour: 'Colour', grey: 'Grey', ink: 'Black and white' } as const;
export function ScannerDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [list, setList] = useState<Scanner[] | null>(null);
  const [address, setAddress] = useState('');
  const [now, setNow] = useState<{ scanner: Scanner; offer: ScannerOffer } | null>(null);
  const [busy, setBusy] = useState('');
  const [count, setCount] = useState(0);
  const stop = useRef<() => void>(() => {});
  const [c, setC] = usePersistentState<{ last: string; source: string; mode: string; dpi: number; paper: string }>(
    'scan-studio:scanner',
    (v) => ({ last: String(v?.last ?? ''), source: String(v?.source ?? ''), mode: String(v?.mode ?? 'colour'), dpi: Number(v?.dpi) || 300, paper: String(v?.paper ?? 'a4') }),
    (v) => ({ ...v }),
  );
  const look = (s: Scanner) =>
    attempt(async () => {
      setBusy(`Asking ${s.name}`);
      try {
        const [id, offer] = await lookAtScanner(s.id, s.kind);
        setNow({ scanner: { ...s, id }, offer });
        setC((v) => ({ ...v, last: id }));
      } finally {
        setBusy('');
      }
    });
  const find = () =>
    attempt(async () => {
      setBusy('Looking for scanners');
      try {
        const got = await findScanners();
        setList(got);
        const same = got.find((s) => s.id === c.last) ?? (got.length === 1 ? got[0] : null);
        if (same) void look(same);
      } finally {
        setBusy('');
      }
    });
  useEffect(() => {
    if (scannersAvailable()) void find();
    return () => stop.current();
  }, []);
  const offer = now?.offer;
  const source = offer?.sources.find((s) => s.id === c.source) ?? offer?.sources[0];
  const mode = offer?.modes.find(([m]) => m === c.mode)?.[0] ?? offer?.modes[0]?.[0] ?? 'colour';
  const dpi = offer?.dpis.includes(c.dpi) ? c.dpi : ([...(offer?.dpis ?? [])].sort((a, b) => Math.abs(a - c.dpi) - Math.abs(b - c.dpi))[0] ?? 300);
  const scan = () =>
    attempt(async () => {
      if (!now || !source) return;
      setBusy(source.feeder ? 'Scanning the stack' : 'Scanning');
      const [w, h] = PAPER_MM[c.paper] ?? [source.width, source.height];
      const come: Promise<unknown>[] = [];
      try {
        const n = await scanPages(
          now.scanner.id,
          now.scanner.kind,
          { source: source.id, mode, dpi, width: Math.min(w, source.width), height: Math.min(h, source.height) },
          async (bytes) => {
            const pictures = (await picturesOf(`Page ${desk.scan.pages.length + 1}`, bytes, '')).map((p) => ({ ...p, dpi: p.dpi || dpi }));
            setCount((k) => k + pictures.length);
            const id = mode === 'ink' ? 'ink' : mode === 'grey' ? 'grey' : 'colour';
            // The scanner goes on while the page is looked at.
            come.push(desk.add(pictures, { find: false, look: LOOKS.find((l) => l.id === (id as LookId))?.look, paper: c.paper in PAPER_MM ? c.paper : '' }));
          },
          (f) => {
            stop.current = f;
          },
        );
        await Promise.all(come);
        notify(n === 1 ? 'One page was scanned.' : `${n} pages were scanned.`);
      } finally {
        stop.current = () => {};
        setBusy('');
      }
    });
  return (
    <Dialog
      title="Scan with a scanner"
      testId="sc-scanner"
      onClose={onClose}
      actions={
        <>
          {busy && (
            <span class="tone-muted" role="status">
              {busy}
              {count ? `, ${count} so far` : ''}…
            </span>
          )}
          {busy.startsWith('Scanning') && (
            <button type="button" class="button" onClick={() => stop.current()}>
              Stop
            </button>
          )}
          <button type="button" class="button button-primary" disabled={!now || !!busy} onClick={scan}>
            {count ? 'Scan the next' : 'Scan'}
          </button>
        </>
      }
    >
      {!scannersAvailable() ? (
        <p>Scanners are reached by the desktop app. Pictures, a camera and PDFs work here.</p>
      ) : (
        <>
          <div class="is-row">
            <Pick
              label="Scanner"
              value={now ? now.scanner.id : ''}
              options={[
                ...(now ? [] : [['', list ? (list.length ? 'Choose one' : 'None was found') : 'Looking…'] as const]),
                ...[...(list ?? []), ...(now && !list?.some((s) => s.id === now.scanner.id) ? [now.scanner] : [])].map((s) => [s.id, s.name] as const),
              ]}
              onChange={(id) => {
                const s = list?.find((x) => x.id === id);
                if (s) void look(s);
              }}
            />
            <button type="button" class="button button-small" disabled={!!busy} onClick={find}>
              Look again
            </button>
          </div>
          <form
            class="is-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (address.trim()) void look({ id: address.trim(), name: address.trim(), kind: 'escl' });
            }}
          >
            <label class="as-time">
              <span>Or its address on the network</span>
              <input class="input" value={address} placeholder="192.168.1.40" onInput={(e) => setAddress(e.currentTarget.value)} />
            </label>
            <button type="submit" class="button button-small" disabled={!address.trim() || !!busy}>
              Use it
            </button>
          </form>
          {offer && source && (
            <>
              <div class="is-row">
                <Pick label="From" value={source.id} options={offer.sources.map((s) => [s.id, s.name] as const)} onChange={(v) => setC({ ...c, source: v })} />
                <Pick label="Colours" value={mode} options={offer.modes.map(([m]) => [m, MODES[m]] as const)} onChange={(v) => setC({ ...c, mode: v })} />
              </div>
              <div class="is-row">
                <Pick
                  label="Dots per inch"
                  value={String(dpi)}
                  options={offer.dpis.map((d) => [String(d), d === 300 ? '300, for writing' : String(d)] as const)}
                  onChange={(v) => setC({ ...c, dpi: Number(v) })}
                />
                <Pick
                  label="Paper"
                  value={c.paper}
                  options={[
                    ['', `All of it, ${Math.round(source.width)} × ${Math.round(source.height)} mm`],
                    ...PAPERS.filter((p) => Math.min(...p.mm) <= source.width + 1 && Math.max(...p.mm) <= source.height + 2).map((p) => [p.id, p.name] as const),
                  ]}
                  onChange={(v) => setC({ ...c, paper: v })}
                />
              </div>
            </>
          )}
          <p class="tone-muted">Finds scanners that SANE (Linux) or Windows know, and scanners and printers on your network that speak eSCL, as nearly all since 2015 do.</p>
        </>
      )}
    </Dialog>
  );
}

/* --------------------------------------------------------------------- camera -- */

export function CameraDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const overlay = useRef<SVGSVGElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [list, setList] = useState<MediaDeviceInfo[]>([]);
  const [id, setId] = useState('');
  const [auto, setAuto] = useState(true);
  const [trouble, setTrouble] = useState('');
  const [count, setCount] = useState(0);
  const [quad, setQuad] = useState<Quad | null>(null);
  const [flash, setFlash] = useState(0);
  const calm = useRef({ quad: null as Quad | null, since: 0, taken: null as Quad | null });
  const autoRef = useRef(auto);
  autoRef.current = auto;

  const open = async (choice: { id: string; label: string }) => {
    for (const t of stream.current?.getTracks() ?? []) t.stop();
    setTrouble('');
    try {
      const got = await openCamera(navigator.mediaDevices, choice, { width: { ideal: 3840 }, height: { ideal: 2160 }, facingMode: { ideal: 'environment' } });
      stream.current = got.stream;
      setId(got.id);
      setList(await listCameras(navigator.mediaDevices));
      const v = video.current;
      if (v) {
        v.srcObject = got.stream;
        await v.play().catch(() => {});
      }
    } catch (e) {
      setTrouble(cameraError(e).message);
    }
  };
  useEffect(() => {
    if (!navigator.mediaDevices) setTrouble('There is no camera here.');
    else void open({ id: '', label: '' });
    return () => {
      for (const t of stream.current?.getTracks() ?? []) t.stop();
    };
  }, []);
  const take = () =>
    attempt(async () => {
      const v = video.current;
      if (!v?.videoWidth) return;
      const c = document.createElement('canvas');
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      c.getContext('2d')?.drawImage(v, 0, 0);
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.95));
      if (!blob) return;
      setFlash((n) => n + 1);
      setCount((n) => n + 1);
      calm.current.taken = calm.current.quad;
      await desk.add([{ name: `Page ${desk.scan.pages.length + 1}`, blob, width: c.width, height: c.height, dpi: 0 }], { find: true });
    });
  // The page is looked for a few times a second; when it lies still for a moment, it is taken.
  useEffect(() => {
    const small = document.createElement('canvas');
    let live = true;
    const look = () => {
      if (!live) return;
      const v = video.current;
      if (v?.videoWidth && !v.paused) {
        const s = 420 / Math.max(v.videoWidth, v.videoHeight);
        small.width = Math.round(v.videoWidth * s);
        small.height = Math.round(v.videoHeight * s);
        const g = small.getContext('2d', { willReadFrequently: true });
        g?.drawImage(v, 0, 0, small.width, small.height);
        const d = g?.getImageData(0, 0, small.width, small.height);
        const got = d && findPage({ w: d.width, h: d.height, data: d.data });
        const q = got && got.sure > 0.35 ? got.quad : null;
        setQuad(q);
        const far = (a: Quad, b: Quad) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));
        const now = performance.now();
        const k = calm.current;
        if (!q || !k.quad || far(q, k.quad) > 0.02) {
          k.since = now;
          // Moved away, or another page: the next one may be taken.
          if (!q || (k.taken && far(q, k.taken) > 0.06)) k.taken = null;
        } else if (autoRef.current && now - k.since > 1100 && !k.taken) void take();
        k.quad = q;
      }
      setTimeout(look, 220);
    };
    look();
    return () => {
      live = false;
    };
  }, []);
  return (
    <Dialog
      title="Scan with a camera"
      testId="sc-camera"
      wide
      onClose={onClose}
      actions={
        <>
          <span class="tone-muted" role="status">
            {count ? `${count} ${count === 1 ? 'page' : 'pages'} taken` : quad ? 'Hold it still' : 'Show the whole page on a dark ground'}
          </span>
          <button type="button" class="button button-primary" disabled={!!trouble} onClick={take}>
            Take the page
          </button>
          <button type="button" class="button" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      {trouble && <p class="tone-bad">{trouble}</p>}
      <div class="sc-video">
        <video ref={video} playsInline muted aria-label="What the camera sees" />
        <svg ref={overlay} viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
          {quad && <path d={`M${quad.map((p) => p.join(' ')).join('L')}Z`} />}
        </svg>
        {flash > 0 && <span key={flash} class="sc-flash" />}
      </div>
      <div class="is-row">
        {list.length > 1 && (
          <Pick
            label="Camera"
            value={id}
            options={list.map((d, i) => [d.deviceId, d.label || `Camera ${i + 1}`] as const)}
            onChange={(v) => void open({ id: v, label: list.find((d) => d.deviceId === v)?.label ?? '' })}
          />
        )}
        <Check label="Take a page by itself when it lies still" on={auto} onChange={setAuto} />
      </div>
    </Dialog>
  );
}

/* ---------------------------------------------------------------------- phone -- */

export function PhoneDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [state, setState] = useState<{ status: HubStatus; slug: string; code: string } | null>(null);
  const [trouble, setTrouble] = useState('');
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!hubAvailable()) return;
    let live = true;
    let timer = 0;
    const slug = `scan-${Math.random().toString(36).slice(2, 8)}`;
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
    let before: HubStatus | null = null;
    const seen = new Set<string>();
    const run = async () => {
      before = await hubStatus();
      const site = newSite({ slug, kind: 'form', title: 'Scan Studio', listed: false, inbox: true, code, maxMb: 60 });
      await hubPublish(site, [{ path: 'index.html', data: phonePage('Send pages to Benchtop') }]);
      // A phone reaches it only when it is open to the network.
      if (!before.server?.lan) {
        if (before.server) await hubStop();
        await hubConfigure({ ...before.config, lan: true });
        await hubStart();
      }
      if (!live) return;
      setState({ status: await hubStatus(), slug, code });
      const look = async () => {
        if (!live) return;
        for (const e of await hubInbox(slug).catch(() => [])) {
          if (seen.has(e.id)) continue;
          seen.add(e.id);
          const pictures: Picture[] = [];
          for (const [n, f] of e.files.entries()) pictures.push(...(await picturesOf(f.name || 'Page', await hubInboxFile(slug, e.id, n), f.kind)));
          setCount((k) => k + pictures.length);
          await desk.add(pictures, { find: true });
          await hubInboxRemove(slug, [e.id]);
        }
        timer = window.setTimeout(() => void look().catch((x) => setTrouble((x as Error).message)), 1500);
      };
      await look();
    };
    void run().catch((e) => setTrouble((e as Error).message ?? String(e)));
    return () => {
      live = false;
      clearTimeout(timer);
      void (async () => {
        await hubUnpublish(slug, true).catch(() => {});
        // The server goes back to how it was.
        if (before && !before.server?.lan) {
          await hubStop().catch(() => {});
          await hubConfigure(before.config).catch(() => {});
          if (before.server) await hubStart().catch(() => {});
        }
      })();
    };
  }, []);
  const url = state && `${hubAddresses(state.status)[0]}/s/${state.slug}/#${state.code}`;
  return (
    <Dialog
      title="Scan with a phone"
      testId="sc-phone"
      onClose={onClose}
      actions={
        <>
          <span class="tone-muted" role="status">
            {count ? `${count} ${count === 1 ? 'picture has' : 'pictures have'} come` : state ? 'Waiting for pictures' : trouble ? '' : 'Starting'}
          </span>
          <button type="button" class="button button-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      {!hubAvailable() ? (
        <p>A phone sends its pictures through the server of the desktop app.</p>
      ) : (
        <>
          <p>Open this address with a phone on the same Wi-Fi, by pointing its camera at the code. The pictures it takes appear here, cut and cleaned.</p>
          {trouble && <p class="tone-bad">{trouble}</p>}
          {url && (
            <div class="sc-phone">
              <QrCode text={url} size={190} label="Code with the address for the phone" />
              <CopyAddress url={url} />
              <p class="tone-muted">Until this window is closed, computers on your network can reach this one page of Benchtop; only pictures with the code in the address are taken.</p>
            </div>
          )}
        </>
      )}
    </Dialog>
  );
}

/* --------------------------------------------------------------------- export -- */

type FormatId = 'pdf' | 'pdfa' | 'tiff' | 'jpeg' | 'png' | 'docx' | 'txt';
const FORMATS: readonly { id: FormatId; name: string; end: string; what: string; words?: boolean }[] = [
  { id: 'pdf', name: 'PDF', end: 'pdf', what: 'For sending and printing; the text can be found and copied.' },
  { id: 'pdfa', name: 'PDF/A, for keeping', end: 'pdf', what: 'As PDF, with all it needs inside, so that it opens the same in fifty years.' },
  { id: 'tiff', name: 'TIFF, all pages in one', end: 'tif', what: 'For archives; black and white pages take little room.' },
  { id: 'jpeg', name: 'JPEG pictures', end: 'jpg', what: 'A picture for every page.' },
  { id: 'png', name: 'PNG pictures', end: 'png', what: 'A picture for every page, without loss.' },
  { id: 'docx', name: 'Word document', end: 'docx', what: 'The text alone, to go on writing.', words: true },
  { id: 'txt', name: 'Plain text', end: 'txt', what: 'The text alone.', words: true },
];
export function ExportDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [c, setC] = usePersistentState<{
    format: FormatId;
    quality: number;
    text: boolean;
    language: Language;
    how: 'one' | 'empty' | 'every' | 'cards';
    every: number;
    empty: boolean;
    names: string;
    author: string;
    paper: string;
  }>(
    'scan-studio:export',
    (v) => ({
      format: FORMATS.find((f) => f.id === v?.format)?.id ?? 'pdf',
      quality: Number(v?.quality) || 80,
      text: v?.text !== false,
      language: LANGUAGES.find(([l]) => l === v?.language)?.[0] ?? 'eng',
      how: (['one', 'empty', 'every', 'cards'] as const).find((h) => h === v?.how) ?? 'one',
      every: Number(v?.every) || 2,
      empty: v?.empty !== false,
      names: String(v?.names ?? '{name}'),
      author: String(v?.author ?? ''),
      paper: String(v?.paper ?? 'a4'),
    }),
    (v) => ({ ...v }),
  );
  const [part, setPart] = useState<'all' | 'chosen'>('all');
  const [done, setDone] = useState<{ place: string; size: number; last: { name: string; bytes: Uint8Array } | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const f = FORMATS.find((x) => x.id === c.format) ?? FORMATS[0];
  const pdf = c.format === 'pdf' || c.format === 'pdfa';
  const chosen = part === 'chosen' ? desk.some : desk.scan.pages;
  const pages = c.empty && c.how !== 'empty' ? chosen.filter((p) => !desk.empty.has(p.id)) : chosen;
  const cards = pdf && c.how === 'cards';
  const documents = documentsOf(pages, cards || c.how === 'cards' ? 'one' : c.how, c.every, desk.empty);
  const run = () =>
    attempt(async () => {
      setBusy(true);
      setDone(null);
      try {
        const needs = f.words || (pdf && c.text);
        if (needs && !(await desk.read(pages, c.language))) return;
        // Reading put the words into the pages.
        const fresh = new Map(desk.scan.pages.map((p) => [p.id, p]));
        const files: { name: string; bytes: Uint8Array }[] = [];
        const out = await import('../../lib/scan/out');
        for (const [d, list] of documents.entries()) {
          const base = named(c.names, desk.scan.name, d + 1);
          const own = documents.length > 1 && !/\{n/.test(c.names) ? `${base} ${d + 1}` : base;
          const now = list.map((p) => fresh.get(p.id) ?? p);
          if (f.words) {
            const texts = now.map((p) => textOf(p.words ?? []));
            files.push({ name: `${own}.${f.end}`, bytes: f.id === 'txt' ? new TextEncoder().encode(texts.join('\n\n')) : await out.writeWord(own, texts) });
            continue;
          }
          if (pdf) {
            const ready: Ready[] = [];
            const whole = await desk.through(`Finishing ${own}`, now, async (p) => {
              const m = await desk.finished(p);
              const mm = millimetres(p, m.w, m.h, c.paper);
              ready.push({
                w: m.w,
                h: m.h,
                mm,
                jpeg: m.ink ? null : await jpegOf(m.w, m.h, new Uint8ClampedArray(m.data), c.quality / 100),
                ink: m.ink && new Uint8Array(m.ink),
                words: c.text ? p.words : null,
              });
            });
            if (!whole) return;
            files.push({
              name: `${own}.pdf`,
              bytes: await out.writePdf(ready, { title: own, author: c.author, text: c.text, archive: c.format === 'pdfa', language: c.language === 'hin' ? 'hi' : 'en', cards }),
            });
            continue;
          }
          const parts: Parameters<typeof out.writeTiffPages>[0][number][] = [];
          const whole = await desk.through(`Finishing ${own}`, now, async (p: Page, i) => {
            const m = await desk.finished(p);
            const data = new Uint8ClampedArray(m.data);
            const dpi = Math.round((m.w / millimetres(p, m.w, m.h, c.paper)[0]) * 25.4);
            if (f.id === 'tiff') {
              parts.push({ w: m.w, h: m.h, dpi, ink: m.ink && new Uint8Array(m.ink), rgba: data, grey: p.look.id === 'grey' });
              return;
            }
            const name = now.length > 1 || documents.length > 1 ? `${own} ${String(i + 1).padStart(String(now.length).length, '0')}` : own;
            if (f.id === 'jpeg') files.push({ name: `${name}.jpg`, bytes: await jpegOf(m.w, m.h, data, c.quality / 100) });
            else {
              const { writePng } = await import('../../lib/image-studio/files');
              files.push({ name: `${name}.png`, bytes: await writePng(m.w, m.h, data, dpi) });
            }
          });
          if (!whole) return;
          if (f.id === 'tiff') files.push({ name: `${own}.tif`, bytes: out.writeTiffPages(parts) });
        }
        if (!files.length) throw new Error('There are no pages to write.');
        const size = files.reduce((n, x) => n + x.bytes.length, 0);
        const last = files.length === 1 ? files[0] : null;
        if (files.length === 1 && !isDesktop) {
          const s = await saveFile(files[0].name, files[0].bytes, 'application/octet-stream');
          if (s.saved) setDone({ place: s.location, size, last });
        } else if (isDesktop) {
          const to = await pickOut(files.length === 1 ? files[0].name : named('{name}', desk.scan.name, 1), files.length === 1);
          if (!to) return;
          for (const x of files) await writeOut(to.token, files.length === 1 ? '' : x.name, x.bytes);
          setDone({ place: to.path, size, last });
        } else {
          const { zipSync } = await import('fflate');
          const s = await saveFile(`${named('{name}', desk.scan.name, 1)}.zip`, zipSync(Object.fromEntries(files.map((x) => [x.name, x.bytes])), { level: 0 }), 'application/zip');
          if (s.saved) setDone({ place: s.location, size, last: null });
        }
      } finally {
        setBusy(false);
      }
    });
  const empties = chosen.filter((p) => desk.empty.has(p.id)).length;
  return (
    <Dialog
      title="Export"
      testId="sc-export"
      onClose={() => !busy && onClose()}
      actions={
        <>
          {busy && desk.work && (
            <>
              <progress max={1} value={desk.work.part} aria-label={desk.work.text} />
              <span class="tone-muted">{desk.work.text}</span>
              <button type="button" class="button" onClick={() => desk.work?.stop()}>
                Stop
              </button>
            </>
          )}
          <button type="button" class="button button-primary" disabled={busy || !pages.length} onClick={run}>
            Export
          </button>
        </>
      }
    >
      <Pick label="As" value={f.id} options={FORMATS.map((x) => [x.id, x.name] as const)} onChange={(format) => setC({ ...c, format })} />
      <p class="tone-muted">{f.what}</p>
      <div class="is-row">
        <Pick
          label="Pages"
          value={part}
          options={[
            ['all', `All ${desk.scan.pages.length}`],
            ['chosen', `The ${desk.some.length} chosen`],
          ]}
          onChange={setPart}
        />
        <Pick
          label="Files"
          value={c.how === 'cards' && !pdf ? 'one' : c.how}
          options={[
            ['one', 'One document'],
            ['empty', 'A new one after each empty page'],
            ['every', 'A new one after so many pages'],
            ...(pdf ? ([['cards', 'Both sides of cards on one A4 sheet']] as const) : []),
          ]}
          onChange={(how) => setC({ ...c, how })}
        />
        {c.how === 'every' && <Num label="Pages in each" value={c.every} min={1} max={500} onChange={(every) => setC({ ...c, every })} width={40} />}
      </div>
      {empties > 0 && c.how !== 'empty' && (
        <Check label={empties === 1 ? 'Leave the empty page out' : `Leave the ${empties} empty pages out`} on={c.empty} onChange={(empty) => setC({ ...c, empty })} />
      )}
      {(pdf || f.words) && (
        <div class="is-row">
          {pdf && <Check label="Text can be found and copied" on={c.text} onChange={(text) => setC({ ...c, text })} />}
          {(c.text || f.words) && <Pick label="Language" value={c.language} options={LANGUAGES} onChange={(language) => setC({ ...c, language })} />}
        </div>
      )}
      {(pdf || f.id === 'jpeg') && <Num label="Quality of pictures" value={c.quality} min={20} max={100} unit="%" onChange={(quality) => setC({ ...c, quality })} width={44} />}
      {pdf && !cards && <Pick label="Photographs are as large as" value={c.paper} options={PAPERS.map((p) => [p.id, p.name] as const)} onChange={(paper) => setC({ ...c, paper })} />}
      <div class="is-row">
        <label class="as-time">
          <span>Name</span>
          <input class="input" value={c.names} title="{name} is the name of the scan, {date} today, {n} the number of the file" onInput={(e) => setC({ ...c, names: e.currentTarget.value })} />
        </label>
        {pdf && (
          <label class="as-time">
            <span>Author</span>
            <input class="input" value={c.author} onInput={(e) => setC({ ...c, author: e.currentTarget.value })} />
          </label>
        )}
      </div>
      <p class="tone-muted">
        {documents.length > 1 ? `${documents.length} files: ` : ''}
        {named(c.names, desk.scan.name, 1)}
        {documents.length > 1 && !/\{n/.test(c.names) ? ' 1' : ''}.{f.end}
        {documents.length > 1 ? ', …' : ''}
      </p>
      {done && (
        <p data-testid="sc-done">
          <strong>Written to {done.place}</strong>, {formatBytes(done.size)}.{' '}
          {done.last && pdf && (
            <button
              type="button"
              class="button button-small"
              onClick={() => {
                const { name, bytes } = done.last ?? { name: '', bytes: new Uint8Array() };
                onClose();
                sendToTool('pdf-studio', { files: [new File([bytes as BlobPart], name, { type: 'application/pdf' })] });
              }}
            >
              Open in PDF Studio
            </button>
          )}
        </p>
      )}
    </Dialog>
  );
}
