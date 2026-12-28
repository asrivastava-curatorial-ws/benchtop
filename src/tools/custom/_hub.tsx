/** The Benchtop server's panel, shared by the studios that publish through it. */
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { copyText, isDesktop } from '../../platform';
import { type HubConfig, type HubStatus, hubAddresses, hubAutostart, hubAvailable, hubConfigure, hubStart, hubStatus, hubStop } from '../../platform/hub';
import { attempt, notify } from '../../ui/toast';

/** The server's state, read again every few seconds while the tool is open. */
export function useHub(): [HubStatus | null, (s: HubStatus) => void, () => void] {
  const [status, setStatus] = useState<HubStatus | null>(null);
  const read = () => {
    if (hubAvailable())
      hubStatus().then(setStatus, () => {
        /* Asked again in a moment. */
      });
  };
  useEffect(() => {
    read();
    if (!hubAvailable()) return;
    const timer = setInterval(read, 5000);
    return () => clearInterval(timer);
  }, []);
  return [status, setStatus, read];
}

export function QrCode({ text, size = 148, label }: { text: string; size?: number; label: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    let live = true;
    void import('bwip-js/generic').then(({ toSVG }) => {
      if (live) setSvg(toSVG({ bcid: 'qrcode', text, eclevel: 'M', padding: 2, backgroundcolor: 'FFFFFF' } as Parameters<typeof toSVG>[0]));
    });
    return () => {
      live = false;
    };
  }, [text]);
  return <div class="hub-qr" role="img" aria-label={label} style={{ width: `${size}px`, height: `${size}px` }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function CopyAddress({ url, children }: { url: string; children?: ComponentChildren }) {
  return (
    <span class="hub-address">
      <code>{url}</code>
      <button
        type="button"
        class="button button-small"
        aria-label={`Copy ${url}`}
        onClick={() =>
          void attempt(async () => {
            await copyText(url);
            notify('Copied.');
          })
        }
      >
        Copy
      </button>
      {children}
    </span>
  );
}

const WANTED = 'This needs the desktop app: a web page cannot run a server.';

export function HubPanel({ status, onStatus, about }: { status: HubStatus | null; onStatus: (s: HubStatus) => void; about: string }) {
  const [busy, setBusy] = useState(false);
  const run = (job: () => Promise<HubStatus>) =>
    void attempt(async () => {
      setBusy(true);
      try {
        onStatus(await job());
      } finally {
        setBusy(false);
      }
    });
  if (!hubAvailable()) return <p class="tool-note">{WANTED}</p>;
  if (!status) return <p class="is-muted">Looking for the server…</p>;
  const { server, config } = status;
  const set = (patch: Partial<HubConfig>) => run(() => hubConfigure({ ...config, ...patch }));
  const addresses = hubAddresses(status);
  return (
    <div class="hub">
      <p class="hub-state" role="status">
        <span class={`hub-dot${server ? ' is-on' : ''}`} aria-hidden="true" />
        {server ? (server.ready ? `The server is running${server.lan ? ' for this computer and your network' : ' for this computer'}.` : 'The server is starting…') : 'The server is stopped.'}
      </p>
      <p class="is-muted">{about}</p>
      <div class="hub-row">
        {server ? (
          <button type="button" class="button" disabled={busy} onClick={() => run(hubStop)}>
            Stop the server
          </button>
        ) : (
          <button type="button" class="button button-primary" disabled={busy} onClick={() => run(hubStart)}>
            Start the server
          </button>
        )}
        <label class="check">
          <input type="checkbox" checked={config.lan} disabled={busy} onChange={(e) => set({ lan: e.currentTarget.checked })} />
          Other computers and phones on the network may use it
        </label>
        <label class="check">
          <input type="checkbox" checked={status.autostart} disabled={busy} onChange={(e) => run(() => hubAutostart(e.currentTarget.checked))} />
          Start it when I log in
        </label>
        <label class="check">
          <input type="checkbox" checked={config.stopOnExit} disabled={busy} onChange={(e) => set({ stopOnExit: e.currentTarget.checked })} />
          Stop it when Benchtop closes
        </label>
      </div>
      <div class="hub-row">
        <label class="hub-field">
          Name on its front page
          <input class="input" value={config.title} disabled={busy} onChange={(e) => set({ title: e.currentTarget.value })} />
        </label>
        <label class="hub-field">
          Port
          <input class="input" type="number" min={1024} max={65535} value={config.port} disabled={busy} onChange={(e) => set({ port: Number(e.currentTarget.value) })} />
        </label>
      </div>
      {server?.ready && (
        <div class="hub-where">
          <div>
            {addresses.map((a) => (
              <CopyAddress key={a} url={`${a}/`} />
            ))}
            {config.lan && !status.lanAddress && <p class="is-muted">This computer is on no network now.</p>}
            {config.lan && isDesktop && <p class="is-muted">If other devices cannot reach it, allow port {server.port} in this computer’s firewall.</p>}
          </div>
          {config.lan && status.lanAddress && <QrCode text={`${addresses[0]}/`} label={`QR code of ${addresses[0]}`} size={120} />}
        </div>
      )}
      {status.log && (
        <details>
          <summary>What it said last</summary>
          <pre class="hub-log">{status.log}</pre>
        </details>
      )}
    </div>
  );
}
