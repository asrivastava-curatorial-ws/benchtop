/** RSS Studio: headlines on a big screen, here or on any screen of the network. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { useDocument } from '../../lib/kv-store';
import { qrSource, qrSvg } from '../../lib/qr-mini';
import { type Choice, choose, nameOf } from '../../lib/rss/reader';
import { WALL, type WallLook, wallPage } from '../../lib/rss/wall';
import { hubAddresses, hubAvailable, hubPublish, newSite } from '../../platform/hub';
import { attempt, notify } from '../../ui/toast';
import { CopyAddress, QrCode } from './_hub';
import { pictureOf } from './_rs-read';
import { ago, type Rss } from './_rs-state';

export function WallView({ rss }: { rss: Rss }) {
  const [look, setLook] = useDocument<WallLook>(
    'rss-wall',
    () => WALL,
    (v) => ({ ...WALL, ...(v as Partial<WallLook>) }),
  );
  const [from, setFrom] = useState('all:');
  const [feed, setFeed] = useState('');
  const [on, setOn] = useState(false);
  const { library, heads, made, hub } = rss;
  const choice: Choice = { kind: from.split(':')[0] as Choice['kind'], id: from.slice(from.indexOf(':') + 1) };
  const list = useMemo(() => choose(library, heads, choice).slice(0, look.most), [library, heads, from, look.most]);
  const folders = [...new Set(library.feeds.map((f) => f.folder))].filter(Boolean);
  const set = (patch: Partial<WallLook>) => setLook((l) => ({ ...l, ...patch }));
  const slug = feed || made[0]?.recipe.slug || '';
  const site = hub?.sites.find((s) => s.slug === `wall-${slug}`.slice(0, 48));
  const publish = () =>
    void attempt(async () => {
      const own = `wall-${slug}`.slice(0, 48);
      const status = await hubPublish(newSite({ slug: own, kind: 'files', title: look.title, description: 'A news wall for a screen' }), [
        { path: 'index.html', data: wallPage(look, slug, qrSource()) },
      ]);
      rss.setHub(status);
      notify('The wall is on the server.');
    });
  return (
    <div class="rs-page">
      <h2 class="rs-h">A news wall</h2>
      <p>Headlines take turns on a big screen, each with a code that visitors can scan.</p>
      <div class="rs-fields">
        <label>
          Heading
          <input class="input" value={look.title} onInput={(e) => set({ title: e.currentTarget.value })} />
        </label>
        <label>
          Seconds for each
          <input class="input" type="number" min={3} max={120} value={look.seconds} onChange={(e) => set({ seconds: Math.max(3, Math.min(120, Number(e.currentTarget.value) || 12)) })} />
        </label>
        <label>
          At most
          <input class="input" type="number" min={1} max={100} value={look.most} onChange={(e) => set({ most: Math.max(1, Math.min(100, Number(e.currentTarget.value) || 20)) })} />
        </label>
        <label>
          Colour
          <input class="input" type="color" value={look.accent} onInput={(e) => set({ accent: e.currentTarget.value })} />
        </label>
        <label class="check">
          <input type="checkbox" checked={look.dark} onChange={(e) => set({ dark: e.currentTarget.checked })} />
          Dark
        </label>
        <label class="check">
          <input type="checkbox" checked={look.code} onChange={(e) => set({ code: e.currentTarget.checked })} />
          Code to scan
        </label>
        <label class="check">
          <input type="checkbox" checked={look.clock} onChange={(e) => set({ clock: e.currentTarget.checked })} />
          Clock
        </label>
      </div>
      <h2 class="rs-h">On this screen</h2>
      <div class="rs-row">
        <label>
          Articles from
          <select class="input" value={from} onChange={(e) => setFrom(e.currentTarget.value)}>
            <option value="all:">everything</option>
            <option value="star:">starred articles</option>
            {folders.map((f) => (
              <option key={f} value={`folder:${f}`}>
                {f}
              </option>
            ))}
            {library.feeds.map((f) => (
              <option key={f.id} value={`feed:${f.id}`}>
                {nameOf(f)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" class="button button-primary" disabled={!list.length} onClick={() => setOn(true)}>
          Show it
        </button>
        <span class="is-muted">{list.length ? `${list.length} articles. Escape ends it.` : 'There are no articles yet.'}</span>
      </div>
      <h2 class="rs-h">On other screens</h2>
      {!hubAvailable() ? (
        <p class="tool-note">The desktop app can put the wall on your network, for any TV or computer with a browser.</p>
      ) : made.length ? (
        <>
          <div class="rs-row">
            <label>
              Feed
              <select class="input" value={slug} onChange={(e) => setFeed(e.currentTarget.value)}>
                {made.map((m) => (
                  <option key={m.recipe.slug} value={m.recipe.slug}>
                    {m.recipe.title}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" class="button" onClick={publish}>
              {site ? 'Put it on the server again' : 'Put it on the server'}
            </button>
          </div>
          {site && hub?.server?.ready && (
            <div class="hub-where">
              <div>
                {hubAddresses(hub).map((a) => (
                  <CopyAddress key={a} url={`${a}/s/${site.slug}/`} />
                ))}
                <p class="is-muted">Open it in the screen’s browser. It fetches the news again every five minutes.</p>
              </div>
              {hub.server.lan && <QrCode text={`${hubAddresses(hub)[0]}/s/${site.slug}/`} label="QR code of the wall's address" size={120} />}
            </div>
          )}
          {site && !hub?.server && (
            <p class="tool-note">
              The server is stopped.{' '}
              <button type="button" class="button button-small" onClick={() => rss.go('server')}>
                Go to the server
              </button>
            </p>
          )}
        </>
      ) : (
        <p class="tool-note">
          Other screens show a feed made here.{' '}
          <button type="button" class="button button-small" onClick={() => rss.go('make')}>
            Make one
          </button>
        </p>
      )}
      {on && <Wall look={look} rss={rss} list={list} close={() => setOn(false)} />}
    </div>
  );
}

function Wall({ look, rss, list, close }: { look: WallLook; rss: Rss; list: ReturnType<typeof choose>; close: () => void }) {
  const [at, setAt] = useState(0);
  const [now, setNow] = useState(new Date());
  const [picture, setPicture] = useState('');
  const h = list[at % list.length];
  useEffect(() => {
    const full = document.documentElement;
    void full.requestFullscreen?.().catch(() => {});
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight' || e.key === ' ') setAt((n) => n + 1);
      else if (e.key === 'ArrowLeft') setAt((n) => Math.max(0, n - 1));
      else return;
      e.preventDefault();
    };
    // Leaving full screen with the system's own key ends the show too.
    const left = () => !document.fullscreenElement && close();
    document.addEventListener('keydown', keys, true);
    document.addEventListener('fullscreenchange', left);
    const clock = setInterval(() => setNow(new Date()), 5000);
    return () => {
      document.removeEventListener('keydown', keys, true);
      document.removeEventListener('fullscreenchange', left);
      clearInterval(clock);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => setAt((n) => n + 1), look.seconds * 1000);
    let live = true;
    setPicture('');
    if (h?.image && rss.library.pictures && hubAvailable())
      pictureOf(h.image).then(
        (url) => live && setPicture(url),
        () => {
          /* Shown without it. */
        },
      );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [at]);
  let code = '';
  try {
    code = look.code && h?.link ? qrSvg(h.link) : '';
  } catch {
    /* An address too long for a code. */
  }
  if (!h) return null;
  return (
    <div class={`rs-wall${look.dark ? ' is-dark' : ''}`} role="dialog" aria-modal="true" aria-label={look.title} style={{ '--rs-accent': look.accent }}>
      <header>
        <strong>{look.title}</strong>
        <span>{look.clock && now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
      </header>
      <div class="rs-wall-item" key={at}>
        <div>
          <h2>{h.title}</h2>
          <p>{h.lead}</p>
        </div>
        <div class="rs-wall-side">
          {picture && <img src={picture} alt="" />}
          {code && <div class="rs-wall-code" role="img" aria-label="Code with the address of the article" dangerouslySetInnerHTML={{ __html: code }} />}
        </div>
      </div>
      <footer>
        <span>
          {nameOf(rss.library.feeds.find((f) => f.id === h.feed))}, {ago(h.date)}
        </span>
        <button type="button" onClick={close}>
          End
        </button>
      </footer>
    </div>
  );
}
