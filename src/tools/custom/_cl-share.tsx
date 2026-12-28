/** Collection Studio's catalogue for visitors, and its reports and registers. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { cataloguePage, type Look, newLook, publicData, publicItems } from '../../lib/collection/catalogue';
import { wishFor } from '../../lib/collection/lending';
import { addDays, findPerson, type Item, itemById, kindOf, today } from '../../lib/collection/model';
import { catalogue, figures, money, type Printed, register, report } from '../../lib/collection/print';
import { onColour } from '../../lib/form/page';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { slugify } from '../../lib/words';
import { saveFile } from '../../platform';
import { type HubFile, hubAddresses, hubAvailable, hubInbox, hubInboxRemove, hubPublish, hubUnpublish, newSite } from '../../platform/hub';
import { attempt, notify } from '../../ui/toast';
import { type Desk, loadPhoto, photoUrl } from './_cl-state';
import { CopyAddress, HubPanel, QrCode, useHub } from './_hub';
import { Sure } from './_shared';
import { Check, Pick } from './_studio';

interface Shared {
  look: Look;
  slug: string;
  /** Publish again by itself when something changed. */
  follow: boolean;
}
const key = (id: string) => `collection-studio:share:${id}`;
const photosOf = (items: readonly Item[]) => items.flatMap((i) => i.photos.filter((p) => !p.own));
const slugOf = (name: string) => slugify(name, { separator: '-', lowercase: true, maxLength: 40, keepUnicode: false }) || 'catalogue';

export async function publish(desk: Desk, s: Shared): Promise<ReturnType<typeof hubPublish>> {
  const data = publicData(desk.c, s.look);
  const files: HubFile[] = [
    { path: 'index.html', data: cataloguePage(data, { server: true }) },
    { path: 'data.json', data: JSON.stringify(data) },
  ];
  if (s.look.photos) for (const p of photosOf(publicItems(desk.c, s.look))) files.push({ path: `photos/${p.id}`, data: async () => (await loadPhoto(p.id))?.bytes ?? new Uint8Array(), same: true });
  return hubPublish(newSite({ slug: s.slug, kind: 'catalogue', title: s.look.title || desk.c.settings.name, description: desk.c.settings.owner, inbox: s.look.ask, maxMb: 1 }), files);
}
/** Requests that visitors sent through the catalogue become wishes here. */
export async function fetchWishes(desk: Desk, slug: string): Promise<number> {
  const entries = await hubInbox(slug);
  if (!entries.length) return 0;
  desk.edit('Requests from the catalogue', (c) =>
    [...entries]
      .sort((a, b) => a.received - b.received)
      .reduce((n, e) => {
        const d = e.data as { item?: unknown; name?: unknown; contact?: unknown; text?: unknown };
        const t = (v: unknown) => (typeof v === 'string' ? v.slice(0, 1500) : '');
        if (!itemById(n).has(t(d.item))) return n;
        const person = findPerson(n, t(d.contact));
        return wishFor(n, t(d.item), { ...(person ? { person: person.id } : { name: t(d.name), contact: t(d.contact) }), text: t(d.text) });
      }, c),
  );
  await hubInboxRemove(
    slug,
    entries.map((e) => e.id),
  );
  return entries.length;
}

/** Runs beside the studio: publishes what changed and brings in the requests. */
export function useFollow(desk: Desk | null): void {
  const c = desk?.c;
  const share = useRef<Shared | null>(null);
  const last = useRef<unknown>(null);
  useEffect(() => {
    share.current = null;
    last.current = null;
    if (!desk || !hubAvailable()) return;
    const look = () =>
      void loadDocument<Shared>(key(desk.c.id)).then(async (s) => {
        share.current = s ?? null;
        if (!s?.follow) return;
        try {
          const n = s.look.ask ? await fetchWishes(desk, s.slug) : 0;
          if (n) notify(n === 1 ? 'Someone asks for something in the catalogue: see Lending.' : `${n} new requests from the catalogue: see Lending.`);
          if (last.current && last.current !== desk.c) await publish(desk, s);
          last.current = desk.c;
        } catch {
          /* The server is stopped, or the page was taken off: tried again later. */
        }
      });
    look();
    const timer = setInterval(look, 45_000);
    return () => clearInterval(timer);
  }, [desk, c?.id]);
}

/** The page itself, in a frame of its own. */
function Preview({ desk, look, items }: { desk: Desk; look: Look; items: readonly Item[] }) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      const [{ openCatalogue, STYLE }, pictures] = await Promise.all([
        import('../../lib/collection/catalogue-runtime.js'),
        look.photos
          ? Promise.all(
              photosOf(items.slice(0, 300))
                .slice(0, 200)
                .map(async (p) => [p.id, await photoUrl(p.id)] as const),
            )
          : [],
      ]);
      const doc = frame.current?.contentDocument;
      if (!live || !doc) return;
      const style = doc.createElement('style');
      style.textContent = STYLE;
      const root = doc.createElement('div');
      doc.head.replaceChildren(style);
      doc.body.replaceChildren(root);
      openCatalogue(root, { data: publicData({ ...desk.c, items: items.slice(0, 300) }, look), pictures: Object.fromEntries(pictures), preview: true, server: true, on: onColour(look.colour) });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [desk.c, look, items]);
  return <iframe ref={frame} class="cl-preview" title="The catalogue as visitors see it" />;
}

export function ShareView({ desk }: { desk: Desk }) {
  const c = desk.c;
  const [s, setS] = useState<Shared>({ look: newLook(c), slug: slugOf(c.settings.name), follow: true });
  const [status, setStatus, read] = useHub();
  const [busy, setBusy] = useState('');
  const loaded = useRef(false);
  useEffect(() => {
    void loadDocument<Shared>(key(c.id)).then((x) => {
      if (x) setS(x);
      loaded.current = true;
    });
  }, [c.id]);
  const change = (patch: Partial<Shared>) => {
    const next = { ...s, ...patch };
    setS(next);
    if (loaded.current) void saveDocument(key(c.id), next);
  };
  const look = (patch: Partial<Look>) => change({ look: { ...s.look, ...patch } });
  const items = useMemo(() => publicItems(c, s.look), [c, s.look]);
  const site = status?.sites.find((x) => x.slug === s.slug && x.kind === 'catalogue');
  const kinds = c.kinds.filter((k) => c.items.some((i) => i.kind === k.id));
  const run = (what: string, job: () => Promise<unknown>) =>
    void attempt(async () => {
      setBusy(what);
      try {
        await job();
      } finally {
        setBusy('');
      }
    });
  const asFile = () =>
    run('The page is being written…', async () => {
      const data = publicData(c, { ...s.look, ask: false });
      const pictures: Record<string, string> = {};
      if (s.look.photos)
        for (const p of photosOf(items)) {
          const f = await loadPhoto(p.id);
          if (f) pictures[p.id] = await small(f.bytes, f.type);
        }
      const r = await saveFile(`${slugOf(s.look.title)}.html`, cataloguePage(data, { server: false, inside: true, pictures }), 'text/html');
      if (r.saved) notify('Saved. The file works without any network.');
    });
  const address = status && hubAddresses(status)[0];
  return (
    <div class="cl-share">
      <section class="cl-scroll" aria-label="Settings of the catalogue">
        <h2>The catalogue for visitors</h2>
        <p>
          {items.length} of {c.items.length} records are shown. Fields marked “staff” never are.
        </p>
        <div class="cl-grid">
          <label class="cl-under is-wide">
            <span>Title</span>
            <input class="input" value={s.look.title} onInput={(e) => look({ title: e.currentTarget.value })} />
          </label>
          <label class="cl-under">
            <span>Colour</span>
            <input class="input cl-colour" type="color" value={s.look.colour} onInput={(e) => look({ colour: e.currentTarget.value })} />
          </label>
          <Pick
            label="Places"
            value={s.look.places}
            options={[
              ['all', 'Down to the shelf'],
              ['room', 'Only house and room'],
              ['none', 'Not at all'],
            ]}
            onChange={(places) => look({ places })}
          />
        </div>
        <Check label="Show the pictures" on={s.look.photos} onChange={(photos) => look({ photos })} />
        <Check label="Visitors can ask for things (needs the server)" on={s.look.ask} onChange={(ask) => look({ ask })} />
        {kinds.length > 1 && (
          <fieldset class="cl-kinds">
            <legend>Which kinds</legend>
            {kinds.map((k) => (
              <Check
                key={k.id}
                label={k.many}
                on={!s.look.kinds.length || s.look.kinds.includes(k.id)}
                onChange={(on) => {
                  const now = s.look.kinds.length ? s.look.kinds : kinds.map((x) => x.id);
                  const next = on ? [...now, k.id] : now.filter((x) => x !== k.id);
                  if (next.length) look({ kinds: next.length === kinds.length ? [] : next });
                }}
              />
            ))}
          </fieldset>
        )}
        <h3>As a file</h3>
        <button type="button" class="button" disabled={!!busy || !items.length} onClick={asFile}>
          Save as one web page…
        </button>
        <h3>On your network</h3>
        {hubAvailable() && status && (
          <>
            <label class="cl-under">
              <span>Last part of the address</span>
              <input class="input" value={s.slug} disabled={!!site} onInput={(e) => change({ slug: e.currentTarget.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} />
            </label>
            <Check label="Keep it up to date while this studio is open" on={s.follow} onChange={(follow) => change({ follow })} />
            <div class="cl-buttons">
              <button
                type="button"
                class="button button-primary"
                disabled={!!busy || !s.slug || !items.length}
                onClick={() => run('It is being published…', async () => setStatus(await publish(desk, s)))}
              >
                {site ? 'Publish again' : 'Publish'}
              </button>
              {site && (
                <Sure sure="Take the catalogue off the network?" onConfirm={() => run('', async () => setStatus(await hubUnpublish(s.slug, true)))}>
                  Take it off
                </Sure>
              )}
              {site && s.look.ask && (
                <button
                  type="button"
                  class="button"
                  onClick={() =>
                    run('', async () => {
                      const n = await fetchWishes(desk, s.slug);
                      notify(n ? `${n} new requests: see Lending.` : 'There are no new requests.');
                      read();
                    })
                  }
                >
                  Bring in requests{site.entries ? `: ${site.entries}` : ''}
                </button>
              )}
            </div>
            {site && address && (
              <div class="hub-where">
                <CopyAddress url={`${address}/s/${s.slug}/`} />
                <QrCode text={`${address}/s/${s.slug}/`} label="QR code of the catalogue" size={120} />
              </div>
            )}
          </>
        )}
        <HubPanel status={status} onStatus={setStatus} about="It keeps answering when this window is closed." />
        {busy && <p role="status">{busy}</p>}
      </section>
      <Preview desk={desk} look={s.look} items={items} />
    </div>
  );
}
async function small(bytes: Uint8Array, type: string): Promise<string> {
  const image = await createImageBitmap(new Blob([bytes as BlobPart], { type }));
  const k = Math.min(1, 900 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * k);
  canvas.height = Math.round(image.height * k);
  (canvas.getContext('2d') as CanvasRenderingContext2D).drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.8);
}

export function ReportView({ desk, onPrint, pictures }: { desk: Desk; onPrint: (p: Printed) => void; pictures: (items: readonly Item[]) => Promise<Map<string, string>> }) {
  const c = desk.c;
  const [from, setFrom] = useState(addDays(today(), -365));
  const [to, setTo] = useState(today());
  const [by, setBy] = useState('#kind');
  const f = useMemo(() => figures(c, from, to), [c, from, to]);
  const copies = (side: 'library' | 'museum') =>
    c.items
      .filter((i) => kindOf(c, i.kind).side === side)
      .flatMap((item) => item.copies.map((copy) => ({ item, copy })))
      .sort((a, b) => a.copy.number.localeCompare(b.copy.number, undefined, { numeric: true }));
  const most = Math.max(1, ...f.months.flatMap((m) => [m.out, m.new]));
  const chosen = desk.picked.size ? desk.chosen : desk.list;
  return (
    <div class="cl-page">
      <div class="cl-scroll">
        <div class="cl-head">
          <h2>Figures</h2>
          <div class="cl-buttons">
            <label class="cl-under">
              <span>From</span>
              <input class="input" type="date" value={from} onInput={(e) => setFrom(e.currentTarget.value)} />
            </label>
            <label class="cl-under">
              <span>To</span>
              <input class="input" type="date" value={to} onInput={(e) => setTo(e.currentTarget.value)} />
            </label>
            <button type="button" class="button" onClick={() => onPrint(report(c, from, to))}>
              Print this report…
            </button>
          </div>
        </div>
        <dl class="cl-facts">
          {f.facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <h3>The last twelve months</h3>
        <table class="cl-bars">
          <thead>
            <tr>
              <th>Month</th>
              <th>Lent</th>
              <th>New records</th>
            </tr>
          </thead>
          <tbody>
            {f.months.map((m) => (
              <tr key={m.name}>
                <th scope="row">{m.name}</th>
                {[m.out, m.new].map((n, i) => (
                  <td key={i ? 'new' : 'out'}>
                    <span class={i ? 'is-second' : ''} style={{ width: `${(n / most) * 100}%` }} />
                    {n || ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div class="cl-tallies">
          {f.tables.map((t) => (
            <section key={t.title}>
              <h3>{t.title}</h3>
              <table class="cl-table">
                <tbody>
                  {t.rows.slice(0, 12).map((r) => (
                    <tr key={r.name}>
                      <td>{r.name}</td>
                      <td class="cl-n">{r.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
        <h2>Registers and catalogues</h2>
        <div class="cl-buttons">
          <button type="button" class="button" disabled={!copies('library').length} onClick={() => onPrint(register(c, copies('library'), 'library', 22))}>
            Accession register of the library…
          </button>
          <button type="button" class="button" disabled={!copies('museum').length} onClick={() => onPrint(register(c, copies('museum'), 'museum', 14))}>
            Register of the objects…
          </button>
        </div>
        <div class="cl-buttons">
          <Pick
            label="Headings"
            value={by}
            options={[
              ['#kind', 'Kind'],
              ['#place', 'Place'],
              ['subjects', 'Subject'],
              ['authors', 'Author or maker'],
              ['category', 'Group'],
              ['language', 'Language'],
            ]}
            onChange={setBy}
          />
          <button type="button" class="button" disabled={!chosen.length} onClick={() => attempt(async () => onPrint(catalogue(c, chosen, by, await pictures(chosen), c.settings.name)))}>
            Printed catalogue of the {desk.picked.size ? 'chosen' : 'listed'} {chosen.length}…
          </button>
        </div>
        <p class="is-muted">Value written down: {money(c, 0) === f.facts[3][1] ? 'nothing yet' : f.facts[3][1]}. Prices of copies count first, then values for insurance, then costs.</p>
      </div>
    </div>
  );
}
