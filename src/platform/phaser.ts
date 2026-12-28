/** Phaser's own files, from the bundled app "phaser": a page there reads them, since Benchtop's page cannot. */
import { appUrl, bundledApps } from './apps';

export async function phaserParts(names: readonly string[]): Promise<Record<string, Uint8Array>> {
  if (!(await bundledApps()).some((a) => a.id === 'phaser')) throw new Error('Phaser is not part of this build of Benchtop.');
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.title = 'Phaser’s files';
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  frame.src = appUrl('phaser', 'files.html');
  let late = 0;
  let hear: (e: MessageEvent) => void = () => undefined;
  try {
    return await new Promise((ok, no) => {
      late = window.setTimeout(() => no(new Error('Phaser’s files did not come in time.')), 30_000);
      hear = (e) => {
        if (e.source !== frame.contentWindow || e.data !== 'phaser-files-ready') return;
        const c = new MessageChannel();
        c.port1.onmessage = ({ data }) => (data.files ? ok(data.files) : no(new Error(String(data.error))));
        frame.contentWindow?.postMessage({ get: [...names] }, '*', [c.port2]);
      };
      addEventListener('message', hear);
      document.body.append(frame);
    });
  } finally {
    clearTimeout(late);
    removeEventListener('message', hear);
    frame.remove();
  }
}
