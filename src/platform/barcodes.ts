/** Reads barcodes and QR codes in pictures (ZXing-C++ as WebAssembly, on this computer). */
type Reader = typeof import('zxing-wasm/reader');
let ready: Promise<Reader> | null = null;
const reader = (): Promise<Reader> => {
  ready ??= (async () => {
    const [m, { default: url }] = await Promise.all([import('zxing-wasm/reader'), import('zxing-wasm/reader/zxing_reader.wasm?url')]);
    m.prepareZXingModule({ overrides: { locateFile: () => url } });
    return m;
  })();
  return ready;
};
export interface ReadCode {
  text: string;
  /** EAN13, Code128, QRCode … */
  format: string;
  corners: { x: number; y: number }[];
}
/** Every code in a picture; `hard` looks longer, for photographs. */
export async function readCodes(image: ImageData, hard = true): Promise<ReadCode[]> {
  const { readBarcodes } = await reader();
  const found = await readBarcodes(image, { tryHarder: hard, tryRotate: true, tryInvert: hard, maxNumberOfSymbols: hard ? 20 : 2 });
  return found
    .filter((f) => f.isValid && f.text)
    .map((f) => ({ text: f.text, format: String(f.format), corners: [f.position.topLeft, f.position.topRight, f.position.bottomRight, f.position.bottomLeft].map((p) => ({ x: p.x, y: p.y })) }));
}
