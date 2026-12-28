/** How people get the form: through the Benchtop server, as one file, or on paper; and reading filled sheets back. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { type Form, type Question, troubles } from '../../lib/form/model';
import { formPage } from '../../lib/form/page';
import type { Sheet } from '../../lib/form/paper';
import type { Poster } from '../../lib/form/print';
import { type Answer, choiceText, nameOf } from '../../lib/form/results';
import { LANGUAGE_NAMES } from '../../lib/form/runtime';
import type { Colour } from '../../lib/scan/pix';
import { pickFiles, saveFile } from '../../platform';
import { type HubStatus, hubAddresses, hubAvailable } from '../../platform/hub';
import { attempt, notify } from '../../ui/toast';
import type { Desk } from './_fs-state';
import { CopyAddress, HubPanel, QrCode } from './_hub';
import { Sure } from './_shared';
import { Check, Dialog, Num, Pick } from './_studio';

const local = (at: number): string => {
  if (!at) return '';
  const d = new Date(at);
  return new Date(at - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fileName = (f: Form): string =>
  f.title
    .replace(/[^\p{L}\p{M}\p{N} ._-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'Form';

export function Troubles({ desk, onGo }: { desk: Desk; onGo: () => void }) {
  const list = troubles(desk.form);
  if (!list.length) return null;
  return (
    <section class="fs-troubles" aria-label="To look at">
      <strong>{list.length === 1 ? 'One thing to look at' : `${list.length} things to look at`}</strong>
      <ul>
        {list.slice(0, 12).map((t, i) => (
          <li key={i}>
            {t.q ? (
              <button
                type="button"
                class="link-button"
                onClick={() => {
                  desk.choose(t.q);
                  onGo();
                }}
              >
                {desk.form.items.find((q) => q.id === t.q)?.title || 'A question without words'}
              </button>
            ) : null}{' '}
            {t.text}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ShareView({ desk, status, onStatus, onBuild, onPaper }: { desk: Desk; status: HubStatus | null; onStatus: (s: HubStatus) => void; onBuild: () => void; onPaper: () => void }) {
  const f = desk.form;
  const site = desk.site(status);
  const [busy, setBusy] = useState(false);
  const [poster, setPoster] = useState(false);
  const [lang, setLang] = useState(f.languages[0]);
  const paperLang = f.languages.includes(lang) ? lang : f.languages[0];
  const [sheets, setSheets] = useState<Sheet[]>([]);
  useEffect(() => {
    let live = true;
    void import('../../lib/form/print').then(async ({ sheetsFor }) => {
      const s = await sheetsFor(f, paperLang);
      if (live) setSheets(s);
    });
    return () => {
      live = false;
    };
  }, [f, paperLang]);
  const run = (job: () => Promise<HubStatus>, said = '') =>
    void attempt(async () => {
      setBusy(true);
      try {
        onStatus(await job());
        if (said) notify(said);
      } finally {
        setBusy(false);
      }
    });
  const takeDown = async () => {
    await desk.fetchInbox();
    return desk.unpublish();
  };
  const running = !!status?.server?.ready;
  const url = status ? `${hubAddresses(status)[0]}/s/${desk.slug}/` : '';
  // What the server has is older than the form here.
  const stale = !!site && f.changed > site.at + 1500;
  const left = f.items.filter((q) => ['file', 'sign', 'hidden'].includes(q.kind));
  const paper = async () => (await import('../../lib/form/print')).sheetsPdf(f, sheets);
  return (
    <div class="fs-share">
      <Troubles desk={desk} onGo={onBuild} />
      <section class="fs-way" aria-labelledby="fs-way-net">
        <h2 id="fs-way-net">On your network</h2>
        <p>Phones and computers open an address or scan a code, and the answers come here by themselves.</p>
        <HubPanel status={status} onStatus={onStatus} about="It answers this computer, and others when you allow it. Answers stay on this computer." />
        {hubAvailable() && status && (
          <>
            <div class="fs-fields">
              <label class="fs-words">
                Address
                <span class="fs-slug">
                  <span class="tone-muted">/s/</span>
                  <input
                    class="input input-mono"
                    value={desk.slug}
                    disabled={!!site}
                    title={site ? 'Take the form down first to give it another address' : undefined}
                    onChange={(e) =>
                      desk.set('Address', {
                        slug: e.currentTarget.value
                          .toLowerCase()
                          .replace(/[^a-z0-9-]+/g, '-')
                          .replace(/^-+|-+$/g, '')
                          .slice(0, 40),
                      })
                    }
                  />
                </span>
              </label>
              <label class="fs-words">
                Opens
                <input
                  class="input"
                  type="datetime-local"
                  value={local(f.opens)}
                  onChange={(e) => desk.set('Opens', { opens: e.currentTarget.value ? new Date(e.currentTarget.value).getTime() : 0 })}
                />
              </label>
              <label class="fs-words">
                Closes
                <input
                  class="input"
                  type="datetime-local"
                  value={local(f.closes)}
                  onChange={(e) => desk.set('Closes', { closes: e.currentTarget.value ? new Date(e.currentTarget.value).getTime() : 0 })}
                />
              </label>
              <Num label="Most answers (0: no limit)" value={f.limit} min={0} max={1000000} onChange={(limit) => desk.set('Most answers', { limit }, 'limit')} />
              <label class="fs-words">
                Code that is needed
                <input class="input input-mono" value={f.code} placeholder="none" onChange={(e) => desk.set('Code', { code: e.currentTarget.value.trim() })} />
              </label>
            </div>
            <div class="is-row">
              <button
                type="button"
                class="button button-primary"
                disabled={busy || !f.items.length}
                onClick={() => run(() => desk.publish(), site ? 'The form is up to date on the server.' : 'The form is on the server.')}
              >
                {site ? 'Update it on the server' : 'Put it on the server'}
              </button>
              {site && (
                <Sure sure="People cannot open it any more?" class="button" disabled={busy} onConfirm={() => run(takeDown, 'The form is off the server. All answers are here.')}>
                  Take it down
                </Sure>
              )}
              {stale && <span class="tone-warn">The form has changed since it was put there.</span>}
            </div>
            {site && (
              <div class="fs-live" data-testid="fs-live">
                <div>
                  <CopyAddress url={f.code ? `${url}?code=${encodeURIComponent(f.code)}` : url} />
                  <p class="tone-muted">
                    {running ? (site.entries === 1 ? 'One answer has' : `${site.entries} answers have`) : 'The server is stopped, so nobody can open it now.'}
                    {running ? ' come in.' : ''}
                  </p>
                  <button type="button" class="button button-small" onClick={() => setPoster(true)}>
                    Poster with the code…
                  </button>
                </div>
                {status.config.lan && status.lanAddress ? (
                  <QrCode text={f.code ? `${url}?code=${encodeURIComponent(f.code)}` : url} label={`QR code of ${url}`} />
                ) : (
                  <p class="tone-muted">Only this computer can open it now. Allow others above to get a code for phones.</p>
                )}
              </div>
            )}
          </>
        )}
      </section>
      <section class="fs-way" aria-labelledby="fs-way-file">
        <h2 id="fs-way-file">As one file</h2>
        <p>
          A web page that needs no network: for a tablet at the exit, or a stick. The answers stay in that browser; open the file with <code>#answers</code> at the end of its address to save them, and
          open what you saved under Answers.
        </p>
        <div class="is-row">
          <button
            type="button"
            class="button"
            disabled={!f.items.length}
            onClick={() => attempt(async () => void (await saveFile(`${fileName(f)}.html`, formPage(f, { server: false }), 'text/html')))}
          >
            Save the page
          </button>
        </div>
      </section>
      <section class="fs-way" aria-labelledby="fs-way-paper">
        <h2 id="fs-way-paper">On paper</h2>
        <p>Sheets with circles to fill in. Scan or photograph them afterwards, in any order of forms, and they are read here.</p>
        {left.length > 0 && <p class="tone-muted">Not on the sheets: {left.map((q) => `${q.title || nameOf(q)}`).join(', ')}.</p>}
        <div class="is-row">
          {f.languages.length > 1 && <Pick label="Language" value={paperLang} options={f.languages.map((l) => [l, LANGUAGE_NAMES[l] ?? l] as const)} onChange={setLang} />}
          <button
            type="button"
            class="button"
            disabled={!sheets.length || !f.items.length}
            onClick={() => attempt(async () => void (await saveFile(`${fileName(f)}, sheets.pdf`, await paper(), 'application/pdf')))}
          >
            Save {sheets.length === 1 ? 'the sheet' : `${sheets.length} sheets`} as PDF
          </button>
          <button type="button" class="button" disabled={!sheets.length || !f.items.length} onClick={onPaper}>
            Read filled sheets…
          </button>
        </div>
        <div class="fs-sheets">{f.items.length > 0 && sheets.map((s) => <SheetView key={s.page} sheet={s} />)}</div>
      </section>
      {poster && <PosterDialog form={f} url={f.code ? `${url}?code=${encodeURIComponent(f.code)}` : url} onClose={() => setPoster(false)} />}
    </div>
  );
}
function SheetView({ sheet }: { sheet: Sheet }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void import('../../lib/form/print').then(({ sheetPicture }) => {
      const c = sheetPicture(sheet, 3);
      c.setAttribute('role', 'img');
      c.setAttribute('aria-label', `Sheet ${sheet.page + 1}`);
      box.current?.replaceChildren(c);
    });
  }, [sheet]);
  return <div ref={box} class="fs-sheet" />;
}
function PosterDialog({ form: f, url, onClose }: { form: Form; url: string; onClose: () => void }) {
  const [title, setTitle] = useState(f.title);
  const [text, setText] = useState('Point the camera of your phone at the code.');
  const [wifi, setWifi] = useState(false);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const poster: Poster = { title, text, url, wifi: wifi && name ? { name, password } : null };
  useEffect(() => {
    let live = true;
    void import('../../lib/form/print').then(async ({ posterPicture }) => {
      const c = await posterPicture(poster, 3);
      c.setAttribute('role', 'img');
      c.setAttribute('aria-label', 'The poster');
      if (live) box.current?.replaceChildren(c);
    });
    return () => {
      live = false;
    };
  }, [title, text, wifi, name, password, url]);
  return (
    <Dialog
      title="Poster"
      onClose={onClose}
      wide
      testId="fs-poster"
      actions={
        <button
          type="button"
          class="button button-primary"
          onClick={() => attempt(async () => void (await saveFile(`${fileName(f)}, poster.pdf`, await (await import('../../lib/form/print')).posterPdf(poster), 'application/pdf')))}
        >
          Save as PDF
        </button>
      }
    >
      <div class="fs-poster">
        <div>
          <label class="fs-words">
            Title
            <input class="input" value={title} onInput={(e) => setTitle(e.currentTarget.value)} />
          </label>
          <label class="fs-words">
            Text
            <textarea class="input" rows={2} value={text} onInput={(e) => setText(e.currentTarget.value)} />
          </label>
          <Check label="With a second code that joins the Wi-Fi" on={wifi} onChange={setWifi} />
          {wifi && (
            <>
              <label class="fs-words">
                Name of the Wi-Fi
                <input class="input" value={name} onInput={(e) => setName(e.currentTarget.value)} />
              </label>
              <label class="fs-words">
                Its password
                <input class="input input-mono" autocomplete="off" value={password} onInput={(e) => setPassword(e.currentTarget.value)} />
              </label>
              <p class="tone-muted">It is only put into the code, and not kept here. Everybody who scans the poster can read it.</p>
            </>
          )}
        </div>
        <div ref={box} class="fs-sheet" />
      </div>
    </Dialog>
  );
}

/* ----------------------------------------------------------------- filled sheets -- */

interface Came {
  key: string;
  name: string;
  page: number;
  data: Record<string, unknown>;
  unsure: readonly string[];
  areas: { q: string; url: string; text: string; used: boolean }[];
  url: string;
}
const urlOf = async (c: Colour, most: number): Promise<string> => {
  const { canvasOf } = await import('../../lib/scan/engine');
  const { smaller } = await import('../../lib/scan/pix');
  const s = smaller(c, most);
  return canvasOf(s.w, s.h, s.data).toDataURL('image/jpeg', 0.8);
};
/** One answer is as many sheets as the form has: a new one begins when a sheet comes that is there already. */
function grouped(list: readonly Came[]): Came[][] {
  const out: Came[][] = [];
  for (const c of list) {
    const last = out[out.length - 1];
    if (!last || last.some((x) => x.page === c.page)) out.push([c]);
    else last.push(c);
  }
  return out;
}
export function PaperDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const f = desk.form;
  const [came, setCame] = useState<Came[]>([]);
  const [busy, setBusy] = useState('');
  const [missed, setMissed] = useState<string[]>([]);
  const [at, setAt] = useState(0);
  const stop = useRef(false);
  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );
  const bring = (files: readonly File[]) =>
    attempt(async () => {
      if (!files.length) return;
      setBusy('Opening');
      const [{ picturesOf, pixels }, { readSheet }, { sheetsFor }] = await Promise.all([import('../../lib/scan/engine'), import('../../lib/form/paper'), import('../../lib/form/print')]);
      // The circles lie where they were printed: in the language of the sheet.
      const plans = await Promise.all(f.languages.map((l) => sheetsFor(f, l)));
      try {
        for (const file of files) {
          const pictures = await picturesOf(file.name, new Uint8Array(await file.arrayBuffer()), file.type);
          for (const [i, p] of pictures.entries()) {
            if (stop.current) return;
            setBusy(`Reading ${p.name}${pictures.length > 1 ? ` (${i + 1} of ${pictures.length})` : ''}`);
            await new Promise((ok) => setTimeout(ok));
            const px = await pixels(p.blob);
            const colour: Colour = { w: px.width, h: px.height, data: px.data };
            // The plan that fits best is the one that leaves the fewest questions open.
            let best: ReturnType<typeof readSheet> = null;
            for (const plan of plans) {
              const r = readSheet(colour, f, plan);
              if (r && (!best || r.unsure.length - Object.keys(r.data).length < best.unsure.length - Object.keys(best.data).length)) best = r;
            }
            if (!best) {
              setMissed((m) => [...m, p.name]);
              continue;
            }
            const areas = [];
            for (const a of best.areas) areas.push({ q: a.q, used: a.used, text: '', url: a.used ? await urlOf(a.picture, 1200) : '' });
            const own: Came = { key: `${p.name} ${Math.random()}`, name: p.name, page: best.page, data: best.data, unsure: best.unsure, areas, url: await urlOf(colour, 1100) };
            setCame((c) => [...c, own]);
          }
        }
      } finally {
        setBusy('');
      }
    });
  const groups = grouped(came);
  const now = groups[Math.min(at, groups.length - 1)];
  const patch = (key: string, change: (c: Came) => Came) => setCame((l) => l.map((c) => (c.key === key ? change(c) : c)));
  const doubts = groups.reduce((n, g) => n + (g.some((c) => c.unsure.length || c.areas.some((a) => a.used && !a.text)) ? 1 : 0), 0);
  const take = () =>
    attempt(async () => {
      const list = groups.map((g): Answer => {
        const areas = g.flatMap((c) => c.areas).filter((a) => a.used);
        const data: Record<string, unknown> = Object.assign({}, ...g.map((c) => c.data));
        for (const a of areas) {
          const [id, other] = a.q.split(':');
          if (other) {
            // What stands beside "Other" belongs to that choice.
            const v = data[id];
            const text = `other:${a.text}`;
            data[id] = Array.isArray(v) ? [...v.filter((x) => x !== 'other:'), text] : text;
          } else if (a.text) data[id] = a.text;
          else if (f.items.find((q) => q.id === id)?.kind === 'sign') data[id] = 'signature.jpg';
        }
        return {
          id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
          at: Date.now(),
          source: 'paper',
          data,
          files: areas.map((a) => ({ field: a.q, name: 'written.jpg', type: 'image/jpeg', data: a.url })),
          lang: '',
          seconds: 0,
          score: null,
        };
      });
      const n = await desk.takeIn(list);
      notify(n === 1 ? 'One answer has been taken in.' : `${n} answers have been taken in.`);
      onClose();
    });
  const questions = now ? f.items.filter((q) => now.some((c) => q.id in c.data || c.unsure.includes(q.id) || c.areas.some((a) => a.q.split(':')[0] === q.id && a.used))) : [];
  return (
    <Dialog
      title="Read filled sheets"
      onClose={onClose}
      wide
      testId="fs-read"
      actions={
        <>
          {busy && (
            <span class="tone-muted" role="status">
              {busy}
            </span>
          )}
          <button type="button" class="button" disabled={!!busy} onClick={() => attempt(async () => bring(await pickFiles('image/*,.pdf,.tif,.tiff,.heic,.heif')))}>
            {came.length ? 'More sheets…' : 'Choose pictures or a PDF…'}
          </button>
          <button type="button" class="button button-primary" disabled={!!busy || !groups.length} onClick={take}>
            Take in {groups.length === 1 ? 'one answer' : `${groups.length} answers`}
          </button>
        </>
      }
    >
      {!came.length && !busy && (
        <p>Photographs or scans of the sheets, also several pages in one PDF or TIFF, and lying any way round. All four black squares in the corners have to be on the picture.</p>
      )}
      {missed.length > 0 && <p class="tone-bad">No sheet of this form was found on: {missed.join(', ')}. Are all four corner squares on the picture, and is it the form as it was printed?</p>}
      {now && (
        <>
          <div class="is-row">
            <button type="button" class="button button-small" disabled={at <= 0} onClick={() => setAt(at - 1)}>
              Before
            </button>
            <span role="status">
              Answer {Math.min(at, groups.length - 1) + 1} of {groups.length}
            </span>
            <button type="button" class="button button-small" disabled={at >= groups.length - 1} onClick={() => setAt(at + 1)}>
              Next
            </button>
            <span class="is-gap" />
            {doubts > 0 && <span class="tone-warn">{doubts === 1 ? 'One answer needs a look' : `${doubts} answers need a look`}</span>}
            <button
              type="button"
              class="button button-small button-quiet"
              onClick={() => {
                const gone = new Set(now.map((c) => c.key));
                setCame(came.filter((c) => !gone.has(c.key)));
              }}
            >
              Leave this one out
            </button>
          </div>
          <div class="fs-read">
            <div class="fs-read-pages">
              {now.map((c) => (
                <img key={c.key} src={c.url} alt={`Sheet ${c.page + 1}, ${c.name}`} />
              ))}
            </div>
            <div class="fs-read-answers">
              {questions.map((q) => {
                const c = now.find((x) => q.id in x.data || x.unsure.includes(q.id) || x.areas.some((a) => a.q.split(':')[0] === q.id)) as Came;
                return (
                  <ReadAnswer
                    key={q.id}
                    q={q}
                    came={c}
                    onData={(v) => patch(c.key, (x) => ({ ...x, data: { ...x.data, [q.id]: v }, unsure: x.unsure.filter((u) => u !== q.id) }))}
                    onText={(id, text) => patch(c.key, (x) => ({ ...x, areas: x.areas.map((a) => (a.q === id ? { ...a, text } : a)) }))}
                  />
                );
              })}
            </div>
          </div>
        </>
      )}
    </Dialog>
  );
}
function ReadAnswer({ q, came, onData, onText }: { q: Question; came: Came; onData: (v: unknown) => void; onText: (id: string, text: string) => void }) {
  const v = came.data[q.id];
  const unsure = came.unsure.includes(q.id);
  const areas = came.areas.filter((a) => a.q.split(':')[0] === q.id && a.used);
  const ids =
    q.kind === 'yesno'
      ? ['yes', 'no']
      : q.kind === 'stars'
        ? ['1', '2', '3', '4', '5']
        : q.kind === 'scale'
          ? Array.from({ length: Number(q.max || 10) - Number(q.min || 0) + 1 }, (_, i) => String(Number(q.min || 0) + i))
          : [...q.choices.map((c) => c.id), ...(q.other ? ['other:'] : [])];
  const name = (id: string) => (id === 'other:' ? 'Other' : choiceText(q, id));
  const list = Array.isArray(v) ? v.map(String) : [];
  return (
    <div class={`fs-read-one${unsure ? ' is-unsure' : ''}`} role="group" aria-label={q.title}>
      <strong>{q.title}</strong>
      {unsure && <span class="tone-warn">Please look: two marks, or a faint one.</span>}
      {['one', 'yesno', 'stars', 'scale'].includes(q.kind) && (
        <Pick label={q.title} hideLabel value={typeof v === 'string' ? v : ''} options={[['', '–'], ...ids.map((id) => [id, name(id)] as const)]} onChange={(x) => onData(x || undefined)} />
      )}
      {q.kind === 'many' && (
        <div class="fs-read-many">
          {ids.map((id) => (
            <Check key={id} label={name(id)} on={list.includes(id)} onChange={(on) => onData(on ? [...list, id] : list.filter((x) => x !== id))} />
          ))}
        </div>
      )}
      {q.kind === 'agree' && <Check label="Ticked" on={v === 'yes'} onChange={(on) => onData(on ? 'yes' : undefined)} />}
      {q.kind === 'grid' &&
        q.rows.map((r) => {
          const g = (v ?? {}) as Record<string, unknown>;
          const own = g[r.id];
          return q.several ? (
            <span key={r.id}>
              {r.text}: {(Array.isArray(own) ? own : []).map((x) => name(String(x))).join(', ') || '–'}
            </span>
          ) : (
            <Pick
              key={r.id}
              label={r.text}
              value={typeof own === 'string' ? own : ''}
              options={[['', '–'], ...q.choices.map((c) => [c.id, c.text] as const)]}
              onChange={(x) => onData({ ...g, [r.id]: x || undefined })}
            />
          );
        })}
      {q.kind === 'order' && <span>{list.map(name).join(' > ')}</span>}
      {areas.map((a) => (
        <div key={a.q} class="fs-written">
          <img src={a.url} alt={`Written beside ${q.title}`} />
          {q.kind !== 'sign' && (
            <input
              class="input"
              aria-label={`${q.title}, as it is written`}
              placeholder="Type what is written; the cut-out is kept as well"
              value={a.text}
              onInput={(e) => onText(a.q, e.currentTarget.value)}
            />
          )}
        </div>
      ))}
    </div>
  );
}
