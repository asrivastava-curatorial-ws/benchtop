/** The Storyboard Studio's windows: new boards, the list of boards, exporting, showing it on the network. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { ASPECTS, type Board, placesOf, reshaped } from '../../lib/storyboard/model';
import { captionsOf } from '../../lib/storyboard/out';
import { minutes } from '../../lib/storyboard/time';
import { isDesktop, pickFiles, saveFile } from '../../platform';
import { hubAddresses, hubAvailable, hubInbox, hubInboxRemove, hubPublish, hubUnpublish, newSite } from '../../platform/hub';
import { attempt, notify } from '../../ui/toast';
import { safe } from './_as-export';
import { CopyAddress, HubPanel, QrCode, useHub } from './_hub';
import { cuttingZip, gifOf, packBoard, pageOf, picturesOf, siteOf, slidesOf, toFilm } from './_sb-out';
import { saveList } from './_sb-shots';
import { IMAGES } from './_sb-side';
import { Desk, type Listed, listBoards } from './_sb-state';
import { Sure } from './_shared';
import { Check, Dialog, Num, Pick } from './_studio';
import { ExportDialog as FilmDialog } from './_vd-dialogs';
import type { Desk as FilmDesk } from './_vd-state';

const RATES = [24, 25, 30, 50, 60] as const;
const shapeOf = (a: readonly [number, number]): string => ASPECTS.find(([, v]) => Math.abs(v[0] / v[1] - a[0] / a[1]) < 0.002)?.[0] ?? 'own';

/** What a board is called and how its frame looks: for a new one, and to change it later. */
export function BoardDialog({ desk, onClose, onMade }: { desk: Desk | null; onClose: () => void; onMade: (d: Desk) => void }) {
  const b = desk?.board;
  const [name, setName] = useState(b?.name ?? '');
  const [author, setAuthor] = useState(b?.author ?? '');
  const [version, setVersion] = useState(b?.version ?? '1');
  const [aspect, setAspect] = useState<readonly [number, number]>(b?.aspect ?? [16, 9]);
  const [fps, setFps] = useState(b?.fps ?? 25);
  const [counting, setCounting] = useState<Board['counting']>(b?.counting ?? 'letters');
  const [logo, setLogo] = useState<File | null>(null);
  const [own, setOwn] = useState(shapeOf(b?.aspect ?? [16, 9]) === 'own');
  const save = () =>
    attempt(async () => {
      const more = { author: author.trim(), version: version.trim(), fps, counting };
      if (!desk) {
        const d = await Desk.start(name.trim() || 'Storyboard', { ...more, aspect });
        if (logo) {
          const file = await d.bring(logo);
          d.edit('Logo', (x) => ({ ...x, logo: file }));
        }
        onMade(d);
        return;
      }
      const file = logo ? await desk.bring(logo) : desk.board.logo;
      desk.edit('About the board', (x) => ({ ...reshaped(x, aspect), ...more, name: name.trim() || x.name, logo: file }));
      onClose();
    });
  return (
    <Dialog
      title={desk ? 'About this board' : 'New storyboard'}
      testId="sb-new"
      onClose={onClose}
      actions={
        <>
          <button type="button" class="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" class="button button-primary" onClick={save}>
            {desk ? 'Change' : 'Begin'}
          </button>
        </>
      }
    >
      <label class="sb-field">
        <span>Name</span>
        <input class="input" value={name} placeholder="Storyboard" onInput={(e) => setName(e.currentTarget.value)} />
      </label>
      <div class="sb-row">
        <label class="sb-field">
          <span>By</span>
          <input class="input" value={author} onInput={(e) => setAuthor(e.currentTarget.value)} />
        </label>
        <label class="sb-field">
          <span>Version</span>
          <input class="input" value={version} onInput={(e) => setVersion(e.currentTarget.value)} />
        </label>
      </div>
      <Pick
        label="Shape of the frame"
        value={own ? 'own' : shapeOf(aspect)}
        options={[...ASPECTS.map(([n]) => [n, n] as const), ['own', 'Another']]}
        onChange={(v) => {
          const a = ASPECTS.find(([n]) => n === v)?.[1];
          setOwn(!a);
          if (a) setAspect(a);
        }}
      />
      {own && (
        <div class="sb-row">
          <Num label="Width" value={aspect[0]} min={0.1} max={10000} step={0.01} onChange={(v) => setAspect([v, aspect[1]])} />
          <Num label="Height" value={aspect[1]} min={0.1} max={10000} step={0.01} onChange={(v) => setAspect([aspect[0], v])} />
        </div>
      )}
      <div class="sb-row">
        <Pick
          label="Frames a second"
          value={String(fps)}
          options={[...RATES.map((r) => [String(r), String(r)] as const), ...(RATES.some((r) => r === fps) ? [] : [[String(fps), String(fps)] as const])]}
          onChange={(v) => setFps(Number(v))}
        />
        <Pick
          label="Shots are called"
          value={counting}
          options={[
            ['letters', '1A, 1B, 1C'],
            ['numbers', '1.1, 1.2, 1.3'],
          ]}
          onChange={setCounting}
        />
      </div>
      <div class="sb-row">
        <button type="button" class="button button-small" onClick={() => attempt(async () => setLogo((await pickFiles(IMAGES))[0] ?? null))}>
          Logo for the sheets…
        </button>
        <span class="is-muted">{logo ? logo.name : b?.logo ? 'There is one' : 'None'}</span>
        {(logo || b?.logo) && (
          <button
            type="button"
            class="button button-small button-quiet"
            onClick={() => {
              setLogo(null);
              if (b?.logo) desk?.edit('Remove the logo', (x) => ({ ...x, logo: '' }));
            }}
          >
            Remove
          </button>
        )}
      </div>
    </Dialog>
  );
}

export function OpenDialog({ current, onClose, onOpen, onNew, onFile }: { current: string; onClose: () => void; onOpen: (id: string) => void; onNew: () => void; onFile: () => void }) {
  const [list, setList] = useState<Listed[] | null>(null);
  const read = () => void listBoards().then(setList);
  useEffect(read, []);
  return (
    <Dialog
      title="Storyboards"
      wide
      testId="sb-open"
      onClose={onClose}
      actions={
        <>
          <button type="button" class="button" onClick={onFile}>
            Open a file…
          </button>
          <button type="button" class="button button-primary" onClick={onNew}>
            New…
          </button>
        </>
      }
    >
      {list?.length === 0 && <p class="is-muted">There is no board yet.</p>}
      <ul class="sb-list">
        {list?.map((x) => (
          <li key={x.id} class={x.id === current ? 'is-on' : ''}>
            <button type="button" onClick={() => onOpen(x.id)}>
              {x.cover ? <img src={x.cover} alt="" /> : <span class="sb-nothing" />}
              <b>{x.name}</b>
              <span class="is-muted">
                {x.panels} {x.panels === 1 ? 'panel' : 'panels'}, {minutes(x.seconds)}, {new Date(x.changed).toLocaleDateString(undefined, { dateStyle: 'medium' })}
              </span>
            </button>
            <div class="sb-row">
              <button
                type="button"
                class="button button-small button-quiet"
                onClick={() =>
                  attempt(async () => {
                    await Desk.copy(x.id);
                    read();
                  })
                }
              >
                Copy
              </button>
              {x.id !== current && (
                <Sure
                  sure="Really delete?"
                  class="button button-small button-quiet"
                  onConfirm={() =>
                    attempt(async () => {
                      await Desk.remove(x.id);
                      read();
                    })
                  }
                >
                  Delete
                </Sure>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- exporting -- */

type Kind = 'film' | 'studio' | 'gif' | 'pictures' | 'cutting' | 'page' | 'slides' | 'list' | 'captions' | 'board';
const WAYS: readonly (readonly [Kind, string, string])[] = [
  ['film', 'A film', 'The animatic with its sounds, as MP4, WebM, MOV and others.'],
  ['studio', 'On to the Video Studio', 'Every panel as a clip with its camera, sounds on their tracks, words as captions.'],
  ['gif', 'Animated GIF', 'Without sound, for a message or a page.'],
  ['pictures', 'Pictures', 'Every panel as a file, in one archive.'],
  ['cutting', 'For other cutting programs', 'Pictures and sounds with a time line for Resolve, Premiere, Kdenlive and others.'],
  ['page', 'A web page', 'One file that plays in every browser, without any network.'],
  ['slides', 'Slides', 'PowerPoint: a panel on every slide, notes below.'],
  ['list', 'Shot list', 'As an Excel table.'],
  ['captions', 'Captions', 'What is said, as SRT.'],
  ['board', 'The whole board', 'One file with everything, to go on elsewhere or to keep.'],
];
export function ExportDialog({ desk, first, onClose, onStudio }: { desk: Desk; first: Kind; onClose: () => void; onStudio: () => void }) {
  const [kind, setKind] = useState<Kind>(first === 'film' && !isDesktop ? 'page' : first);
  const [height, setHeight] = useState(1080);
  const [wide, setWide] = useState(480);
  const [png, setPng] = useState(true);
  const [captions, setCaptions] = useState(false);
  const [numbers, setNumbers] = useState(false);
  const [part, setPart] = useState<number | null>(null);
  const [film, setFilm] = useState<FilmDesk | null>(null);
  const [, again] = useState(0);
  const stopped = useRef(false);
  const name = safe(desk.board.name);
  useEffect(() => {
    if (!film) return;
    return film.listen(() => again((n) => n + 1));
  }, [film]);
  const save = async (file: string, data: Uint8Array | string, type: string) => {
    const s = await saveFile(file, new Blob([data as BlobPart], { type }), '');
    if (s.saved) notify(`Saved as ${s.location}.`);
  };
  const run = () =>
    attempt(async () => {
      stopped.current = false;
      desk.stop();
      setPart(0);
      const zip = 'application/zip';
      try {
        if (kind === 'film') setFilm(await toFilm(desk, { captions, numbers, height }, setPart));
        else if (kind === 'studio') {
          const f = await toFilm(desk, { captions, numbers, height }, setPart);
          await f.close();
          const { saveDocument } = await import('../../lib/kv-store');
          await saveDocument('video-studio:last', f.project.id);
          onClose();
          onStudio();
        } else if (kind === 'gif') await save(`${name}.gif`, await gifOf(desk, wide, setPart, () => stopped.current), 'image/gif');
        else if (kind === 'pictures') {
          const { zipSync } = await import('fflate');
          const list = await picturesOf(desk, height, png ? 'image/png' : 'image/jpeg', setPart);
          await save(`${name} panels.zip`, zipSync(Object.fromEntries(list.map((p) => [p.name, p.data])), { level: 0 }), zip);
        } else if (kind === 'cutting') await save(`${name} for cutting.zip`, await cuttingZip(desk, height, setPart), zip);
        else if (kind === 'page') await save(`${name}.html`, await pageOf(desk, setPart), 'text/html');
        else if (kind === 'slides') await save(`${name}.pptx`, await slidesOf(desk, setPart), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
        else if (kind === 'list') await saveList(desk, 'xlsx');
        else if (kind === 'captions') {
          const text = captionsOf(desk.board);
          if (!text.trim()) throw new Error('Nothing is said in this board yet.');
          await save(`${name}.srt`, text, 'application/x-subrip');
        } else await save(`${name}.benchtop-board`, await packBoard(desk), zip);
      } finally {
        setPart(null);
      }
    });
  if (film)
    return (
      <FilmDialog
        desk={film}
        onClose={() => {
          setFilm(null);
          // It was made for this film alone.
          void film.close().then(async () => {
            const { Desk: Film } = await import('./_vd-state');
            await Film.remove(film.project.id);
          });
        }}
      />
    );
  const sizes: readonly (readonly [string, string])[] = [
    ['720', '720p'],
    ['1080', '1080p, Full HD'],
    ['1440', '1440p'],
    ['2160', '2160p, 4K'],
  ];
  const off = kind === 'film' && !isDesktop;
  return (
    <Dialog
      title="Export"
      wide
      testId="sb-export"
      onClose={() => part === null && onClose()}
      actions={
        <>
          {part !== null && <progress max={1} value={part} aria-label="How far it is" />}
          {part !== null && kind === 'gif' && (
            <button
              type="button"
              class="button"
              onClick={() => {
                stopped.current = true;
              }}
            >
              Stop
            </button>
          )}
          <button type="button" class="button button-primary" disabled={part !== null || off} onClick={run}>
            {kind === 'film' || kind === 'studio' ? 'Go on' : 'Save'}
          </button>
        </>
      }
    >
      <fieldset class="sb-layouts sb-ways">
        <legend class="visually-hidden">What it becomes</legend>
        {WAYS.map(([k, title, what]) => (
          <label key={k} class={kind === k ? 'is-on' : ''}>
            <input type="radio" name="sb-way" checked={kind === k} disabled={part !== null} onChange={() => setKind(k)} />
            <b>{title}</b>
            <span>{what}</span>
          </label>
        ))}
      </fieldset>
      <div class="sb-row">
        {['film', 'studio', 'pictures', 'cutting'].includes(kind) && <Pick label="Size" value={String(height)} options={sizes} onChange={(v) => setHeight(Number(v))} />}
        {(kind === 'film' || kind === 'studio') && (
          <>
            <Check label="Words as captions" on={captions} onChange={setCaptions} />
            <Check label="Numbers of the shots in the corner" on={numbers} onChange={setNumbers} />
          </>
        )}
        {kind === 'gif' && <Num label="Width" unit="px" value={wide} min={120} max={1920} step={20} onChange={setWide} />}
        {kind === 'pictures' && (
          <Pick
            label="As"
            value={png ? 'png' : 'jpg'}
            options={[
              ['png', 'PNG'],
              ['jpg', 'JPEG'],
            ]}
            onChange={(v) => setPng(v === 'png')}
          />
        )}
      </div>
      {off && <p>Films are written by the desktop app. Here the GIF, the web page and the way to the Video Studio work.</p>}
      {kind === 'cutting' && <p class="is-muted">Camera movements are not in these lists: the film and the Video Studio have them.</p>}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- shown on the network -- */

const slugOf = (b: Board): string =>
  `board-${
    b.name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'x'
  }-${b.id.slice(-4)}`.replace(/--+/g, '-');
/** Takes the remarks that came to the server into the board; those that the board has are not taken twice. */
export async function fetchRemarks(desk: Desk): Promise<number> {
  const slug = slugOf(desk.board);
  const came = await hubInbox(slug);
  const known = new Set(desk.board.remarks.map((r) => r.id));
  const fresh = came.filter((e) => !known.has(e.id) && typeof e.data.text === 'string' && e.data.text);
  if (fresh.length)
    desk.edit('Remarks', (b) => ({
      ...b,
      remarks: [
        ...b.remarks,
        ...fresh.map((e) => ({ id: e.id, panel: String(e.data.panel ?? ''), who: String(e.data.who ?? '').slice(0, 80), text: String(e.data.text).slice(0, 4000), at: e.received, done: false })),
      ],
    }));
  await desk.keep();
  if (came.length)
    await hubInboxRemove(
      slug,
      came.map((e) => e.id),
    );
  return fresh.length;
}
export function ShareDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [status, setStatus, read] = useHub();
  const [ask, setAsk] = useState(true);
  const [code, setCode] = useState('');
  const [part, setPart] = useState<number | null>(null);
  const slug = slugOf(desk.board);
  const site = status?.sites.find((s) => s.slug === slug);
  const url = status ? `${hubAddresses(status)[0]}/s/${slug}/` : '';
  useEffect(() => {
    if (site) {
      setAsk(site.inbox);
      setCode(site.code);
    }
  }, [!!site]);
  const publish = () =>
    attempt(async () => {
      setPart(0);
      try {
        const files = await siteOf(desk, ask, (p) => setPart(p * 0.8));
        let n = 0;
        setStatus(
          await hubPublish(
            newSite({ slug, kind: ask ? 'form' : 'files', title: desk.board.name, description: `Storyboard, ${placesOf(desk.board).length} panels`, inbox: ask, code: code.trim() }),
            files,
            () => {
              n++;
              setPart(0.8 + (0.2 * n) / files.length);
            },
          ),
        );
        notify(site ? 'The page shows the board as it is now.' : 'The board can be seen now.');
      } finally {
        setPart(null);
      }
    });
  return (
    <Dialog title="Show it on the network" wide testId="sb-share" onClose={onClose}>
      <HubPanel status={status} onStatus={setStatus} about="People open the board in a browser, play it, and leave remarks on single panels. Everything stays on this computer." />
      {hubAvailable() && status && (
        <>
          <div class="sb-row">
            <Check label="People can leave remarks" on={ask} onChange={setAsk} />
            <label class="st-pick">
              <span>Code to open it</span>
              <input class="input" value={code} placeholder="None" onInput={(e) => setCode(e.currentTarget.value)} />
            </label>
            <button type="button" class="button button-primary" disabled={part !== null} onClick={publish}>
              {site ? 'Show it as it is now' : 'Show it'}
            </button>
            {part !== null && <progress max={1} value={part} aria-label="How far it is" />}
            {site && (
              <button
                type="button"
                class="button"
                onClick={() =>
                  attempt(async () => {
                    await fetchRemarks(desk);
                    setStatus(await hubUnpublish(slug, true));
                  })
                }
              >
                Take it down
              </button>
            )}
          </div>
          {site && (
            <div class="sb-row">
              <CopyAddress url={url} />
              {status.server?.lan && <QrCode text={url} label={`QR code of ${url}`} size={120} />}
              {site.inbox && (
                <button
                  type="button"
                  class="button"
                  onClick={() =>
                    attempt(async () => {
                      const n = await fetchRemarks(desk);
                      read();
                      notify(n ? `${n} new ${n === 1 ? 'remark' : 'remarks'}: they stand beside the paper, under Remarks.` : 'There are no new remarks.');
                    })
                  }
                >
                  Fetch remarks{site.entries ? ` (${site.entries})` : ''}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </Dialog>
  );
}
