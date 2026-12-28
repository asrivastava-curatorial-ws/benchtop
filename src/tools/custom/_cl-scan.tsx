/** A field for numbers that are typed, scanned with a hand scanner, or read by the camera. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { openCamera } from '../../lib/camera';
import { readCodes } from '../../platform/barcodes';
import { attempt } from '../../ui/toast';
import { Dialog } from './_studio';

let sound: AudioContext | null = null;
/** A short tone: high for a number that was taken, low for one that was not. */
export function beep(good: boolean): void {
  try {
    sound ??= new AudioContext();
    const [o, g] = [sound.createOscillator(), sound.createGain()];
    o.frequency.value = good ? 1175 : 220;
    g.gain.setValueAtTime(0.12, sound.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, sound.currentTime + (good ? 0.12 : 0.4));
    o.connect(g).connect(sound.destination);
    o.start();
    o.stop(sound.currentTime + 0.45);
  } catch {
    /* Without sound. */
  }
}

/** The camera, reading codes for as long as it is open. The same code counts again after a moment away. */
export function CameraDialog({ onCode, onClose, note }: { onCode: (text: string, format: string) => void; onClose: () => void; note?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [said, setSaid] = useState('The camera is starting…');
  const code = useRef(onCode);
  code.current = onCode;
  useEffect(() => {
    let live = true;
    let stream: MediaStream | null = null;
    let last = '';
    let lastAt = 0;
    void attempt(async () => {
      const opened = await openCamera(navigator.mediaDevices, { id: '' }, { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: { ideal: 'environment' } });
      if (!live || !video.current) {
        for (const t of opened.stream.getTracks()) t.stop();
        return;
      }
      stream = opened.stream;
      video.current.srcObject = stream;
      await video.current.play();
      setSaid('Hold a barcode or a QR code before the camera.');
      const canvas = document.createElement('canvas');
      while (live) {
        const v = video.current;
        if (!v?.videoWidth) {
          await new Promise((r) => setTimeout(r, 120));
          continue;
        }
        const k = Math.min(1, 1000 / v.videoWidth);
        canvas.width = Math.round(v.videoWidth * k);
        canvas.height = Math.round(v.videoHeight * k);
        const g = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
        g.drawImage(v, 0, 0, canvas.width, canvas.height);
        const [found] = await readCodes(g.getImageData(0, 0, canvas.width, canvas.height), false);
        if (!live) break;
        const now = Date.now();
        if (found && (found.text !== last || now - lastAt > 2500)) {
          setSaid(found.text);
          code.current(found.text, found.format);
        }
        if (found) [last, lastAt] = [found.text, now];
        await new Promise((r) => setTimeout(r, 90));
      }
    }).then((ok) => {
      if (ok === undefined && live && !stream) setSaid('There is no camera that can be used.');
    });
    return () => {
      live = false;
      for (const t of stream?.getTracks() ?? []) t.stop();
    };
  }, []);
  return (
    <Dialog title="Read with the camera" onClose={onClose}>
      <video ref={video} class="cl-camera" muted playsInline aria-label="Camera" />
      <p role="status">{said}</p>
      {note && <p class="is-muted">{note}</p>}
    </Dialog>
  );
}

export function ScanField({ label, onCode, button, note, keep }: { label: string; onCode: (text: string, format: string) => void; button: string; note?: string; keep?: boolean }) {
  const [camera, setCamera] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (keep) input.current?.focus();
  }, []);
  return (
    <form
      class="cl-scan"
      onSubmit={(e) => {
        e.preventDefault();
        const t = input.current?.value.trim() ?? '';
        if (input.current) input.current.value = '';
        if (t) onCode(t, '');
        input.current?.focus();
      }}
    >
      <label>
        <span>{label}</span>
        <input ref={input} class="input" type="text" autoComplete="off" spellcheck={false} />
      </label>
      <button type="submit" class="button button-primary">
        {button}
      </button>
      <button type="button" class="button" onClick={() => setCamera(true)}>
        Camera…
      </button>
      {camera && (
        <CameraDialog
          note={note}
          onCode={onCode}
          onClose={() => {
            setCamera(false);
            input.current?.focus();
          }}
        />
      )}
    </form>
  );
}
