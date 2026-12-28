/** Reads QR codes and barcodes from screenshots and photos, and explains what they contain. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { errorMessage } from '../../lib/errors';
import { describeQrContent } from '../../lib/qr-content';
import { readCodes } from '../../platform/barcodes';
import { CodeOutput } from '../../ui/CodeOutput';
import { context2d, createCanvas, downscale } from '../../ui/canvas';
import { ImageDrop, type LoadedImage } from '../../ui/ImageDrop';
import { CanvasView } from '../../ui/ImageToolView';
import { Icon } from '../../ui/icons';
import { defineCustomTool } from '../types';

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Found {
  readonly text: string;
  /** QR code, EAN-13, Data Matrix … */
  readonly kind: string;
  readonly detail: string;
  readonly corners: readonly Point[];
}
const KINDS: Readonly<Record<string, string>> = {
  QRCode: 'QR code',
  MicroQRCode: 'Micro QR code',
  RMQRCode: 'rMQR code',
  EAN13: 'EAN-13',
  EAN8: 'EAN-8',
  UPCA: 'UPC-A',
  UPCE: 'UPC-E',
  Code128: 'Code 128',
  Code39: 'Code 39',
  Code93: 'Code 93',
  ITF: 'Interleaved 2 of 5',
  DataMatrix: 'Data Matrix',
  PDF417: 'PDF417',
  MaxiCode: 'MaxiCode',
  DataBar: 'GS1 DataBar',
  DataBarExpanded: 'GS1 DataBar Expanded',
};
const isQr = (kind: string): boolean => /QR/.test(kind);

/** Adds a white margin: codes cropped tight to their edge have no "quiet zone" and often fail to read. */
function withMargin(canvas: HTMLCanvasElement): { canvas: HTMLCanvasElement; offset: number } {
  const offset = Math.round(Math.max(canvas.width, canvas.height) * 0.1) + 8;
  const padded = createCanvas(canvas.width + offset * 2, canvas.height + offset * 2);
  const context = context2d(padded);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, padded.width, padded.height);
  context.drawImage(canvas, offset, offset);
  return { canvas: padded, offset };
}

/** Every code in the picture; only what is hard to see is looked for a second time, as a QR code. */
async function decode(source: HTMLCanvasElement): Promise<Found[]> {
  const { canvas, scale } = downscale(source, 2600);
  const all = await readCodes(context2d(canvas, true).getImageData(0, 0, canvas.width, canvas.height));
  if (all.length)
    return all.map((f) => ({
      text: f.text,
      kind: KINDS[f.format] ?? f.format,
      detail: `${new TextEncoder().encode(f.text).length} bytes`,
      corners: f.corners.map((p) => ({ x: p.x / scale, y: p.y / scale })),
    }));
  const one = await decodeQr(source);
  return one ? [one] : [];
}
async function decodeQr(source: HTMLCanvasElement): Promise<Found | null> {
  const { default: jsQR } = await import('jsqr');
  for (const padded of [false, true]) {
    const { canvas: base, offset } = padded ? withMargin(source) : { canvas: source, offset: 0 };
    const tried = new Set<number>();
    // Large photos read better scaled down; small screenshots need their full size.
    for (const edge of [1400, 900, 600, 360]) {
      const { canvas, scale } = downscale(base, edge);
      if (tried.has(canvas.width)) continue;
      tried.add(canvas.width);
      const image = context2d(canvas, true).getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(image.data, image.width, image.height, { inversionAttempts: 'attemptBoth' });
      if (code) {
        const { topLeftCorner, topRightCorner, bottomRightCorner, bottomLeftCorner } = code.location;
        return {
          text: code.data,
          kind: 'QR code',
          detail: `version ${code.version}, ${code.binaryData.length} bytes`,
          corners: [topLeftCorner, topRightCorner, bottomRightCorner, bottomLeftCorner].map((p) => ({ x: p.x / scale - offset, y: p.y / scale - offset })),
        };
      }
      // Yield so the window stays responsive between attempts.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return null;
}

function QrDecoder() {
  const [image, setImage] = useState<LoadedImage | null>(null);
  const [result, setResult] = useState<readonly Found[] | 'busy' | { error: string } | null>(null);
  const [at, setAt] = useState(0);
  const preview = useMemo(() => (image ? downscale(image.canvas, 1200).canvas : null), [image]);

  useEffect(() => {
    if (!image) {
      setResult(null);
      return;
    }
    let cancelled = false;
    setResult('busy');
    setAt(0);
    decode(image.canvas).then(
      (found) => !cancelled && setResult(found),
      (error: unknown) => !cancelled && setResult({ error: errorMessage(error) }),
    );
    return () => {
      cancelled = true;
    };
  }, [image]);

  const all = Array.isArray(result) ? (result as readonly Found[]) : [];
  const found = all[at] ?? null;
  const content = found ? describeQrContent(found.text) : null;
  // Decoding starts in an effect, so an image without a result yet is still busy.
  const state = !image ? 'idle' : result === null || result === 'busy' ? 'busy' : typeof result === 'object' && 'error' in result ? 'error' : 'done';

  return (
    <section class="tool tool-image tool-qr layout-form" data-testid="tool" data-state={state}>
      <aside class="tool-side">
        <div class="tool-options">
          {!image && <p class="control-help">Drop a screenshot or photo that contains a QR code or a barcode. Codes are read on this computer; links are shown, never opened.</p>}
          {result === 'busy' && <p class="control-help">Looking for codes…</p>}
          {Array.isArray(result) && !all.length && (
            <div class="qr-none" data-testid="qr-none">
              <div class="pane-title">No code found</div>
              <p class="control-help">Crop closer to the code, make sure it is in focus and fully visible, and avoid strong reflections.</p>
            </div>
          )}
          {result && typeof result === 'object' && 'error' in result && <p class="control-help tone-bad">{result.error}</p>}
          {all.length > 1 && (
            <label class="control">
              <span class="control-label">{all.length} codes</span>
              <select class="select" value={at} onChange={(e) => setAt(Number(e.currentTarget.value))}>
                {all.map((f, i) => (
                  <option key={i} value={i}>
                    {f.kind}: {f.text.slice(0, 40)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {found && content && (
            <div class="qr-summary" data-testid="qr-kind">
              <div class="pane-title">{isQr(found.kind) ? content.kind : /^97[89]\d{10}$/.test(found.text) ? 'ISBN of a book' : /^(?:EAN|UPC)/.test(found.kind) ? 'Product number' : content.kind}</div>
              <div class="pane-meta">
                {found.kind}, {found.detail}
              </div>
              {content.warnings.map((warning) => (
                <p key={warning} class="qr-warning">
                  <Icon name="alert" size={14} />
                  {warning}
                </p>
              ))}
              {content.fields.length > 0 && (
                <dl class="fields qr-fields">
                  {content.fields.map(([label, value]) => (
                    <div key={label} class="field">
                      <dt>{label}</dt>
                      <dd>
                        <span class="field-value">{value}</span>
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          )}
        </div>
      </aside>
      <div class="tool-main">
        <ImageDrop image={image} onImage={setImage} />
        {found && <CodeOutput baseName="qr-code" outputs={[{ label: 'Decoded text', language: 'text', code: found.text }]} />}
        {image && preview && (
          <div class="qr-stage">
            <div
              class="qr-frame"
              // Never enlarge small screenshots, and keep tall photos within the window.
              style={`aspect-ratio: ${image.canvas.width} / ${image.canvas.height}; width: min(100%, ${Math.min(640, image.canvas.width)}px, calc(62vh * ${(image.canvas.width / image.canvas.height).toFixed(4)}));`}
            >
              <CanvasView canvas={preview} checker />
              {all.length > 0 && (
                <svg class="qr-outline" viewBox={`0 0 ${image.canvas.width} ${image.canvas.height}`} preserveAspectRatio="none" aria-hidden="true">
                  {all.map((f, i) => (
                    <polygon key={i} class={i === at ? undefined : 'is-other'} points={f.corners.map((p) => `${p.x},${p.y}`).join(' ')} vector-effect="non-scaling-stroke" />
                  ))}
                </svg>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

export default defineCustomTool(QrDecoder);
