/** Flash player: plays SWF files with the bundled Ruffle emulator, offline and with networking turned off. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { pickFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { BundledFrame, type Hosted, MissingApp, useBundledApp } from './bundled-app';

const HOSTED: Hosted = { app: 'ruffle', entry: 'player.html', title: 'Ruffle', hint: '' };

function FlashPlayer() {
  const meta = useBundledApp('ruffle');
  const frame = useRef<HTMLIFrameElement | null>(null);
  const target = useRef<Window | null>(null);
  const [state, setState] = useState('Open a .swf file to play it.');
  const [ready, setReady] = useState(false);
  const pending = useRef<{ bytes: ArrayBuffer; name: string } | null>(null);
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      const m = event.data as { source?: string; state?: string; detail?: string } | null;
      if (m?.source !== 'benchtop-ruffle') return;
      if (m.state === 'ready') {
        // The player says hello before the frame's load event, so answer the window that spoke.
        target.current = event.source as Window;
        setReady(true);
        const job = pending.current;
        if (job) target.current.postMessage({ type: 'play', bytes: job.bytes, name: job.name }, '*');
      } else if (m.state === 'playing') setState(`Playing ${pending.current?.name ?? ''}`);
      else if (m.state === 'error') setState(`Ruffle could not play it: ${m.detail ?? ''}`);
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, []);
  if (meta === undefined) return <p class="tool-loading">Loading…</p>;
  if (meta === null) return <MissingApp name="Ruffle" />;
  const open = async () => {
    const file = await pickFile('.swf,application/x-shockwave-flash');
    if (!file) return;
    const bytes = await file.arrayBuffer();
    pending.current = { bytes, name: file.name };
    setState(`Loading ${file.name}…`);
    if (ready) (target.current ?? frame.current?.contentWindow)?.postMessage({ type: 'play', bytes, name: file.name }, '*');
  };
  return (
    <div class="tool bundled-app" data-testid="flash-player">
      <div class="bundled-bar">
        <button type="button" class="button button-small button-primary" onClick={() => void open()} data-testid="fp-open">
          Open SWF…
        </button>
        <p class="bundled-hint" data-testid="fp-state">
          {state}
        </p>
        <span class="bundled-meta">
          {meta.name} {meta.version} · {meta.licence}
        </span>
      </div>
      <BundledFrame
        hosted={HOSTED}
        meta={meta}
        onLoad={(f) => {
          frame.current = f;
        }}
      />
      <p class="ws-muted">
        Ruffle runs most ActionScript 1/2 content and a growing share of ActionScript 3. Networking and links are switched off. Use the SWF Inspector to list tags and pull out pictures and sounds.
      </p>
    </div>
  );
}

export default defineWorkspaceTool(FlashPlayer);
