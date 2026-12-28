/** Scanners (src-tauri/src/scanner.rs): SANE, Windows (WIA) and eSCL on the network.  Desktop app only. */
import { invoke } from '@tauri-apps/api/core';
import { isDesktop } from './index';

export type ScannerKind = 'sane' | 'wia' | 'escl';
export interface Scanner {
  id: string;
  name: string;
  kind: ScannerKind;
}
export interface ScannerSource {
  id: string;
  name: string;
  feeder: boolean;
  duplex: boolean;
  width: number;
  height: number;
}
export interface ScannerOffer {
  sources: ScannerSource[];
  modes: ['colour' | 'grey' | 'ink', string][];
  dpis: number[];
}
export interface ScanWish {
  source: string;
  mode: string;
  dpi: number;
  width: number;
  height: number;
}
type Call = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
declare global {
  /** Tests put a stand-in here, as there is no desktop app in a browser. */
  var __benchtopScanner: Call | undefined;
}
const call: Call = (command, args) => (globalThis.__benchtopScanner ? globalThis.__benchtopScanner(command, args) : invoke(command, args));
export const scannersAvailable = (): boolean => isDesktop || !!globalThis.__benchtopScanner;
export const findScanners = (): Promise<Scanner[]> => call('scanner_find');
export const lookAtScanner = (id: string, kind: ScannerKind): Promise<[string, ScannerOffer]> => call('scanner_look', { id, kind });
/** Gives the pages as they come; `stop` ends the scan. */
export async function scanPages(id: string, kind: ScannerKind, wish: ScanWish, page: (bytes: Uint8Array) => Promise<void>, onStop: (stop: () => void) => void): Promise<number> {
  const job = await call<string>('scanner_start', { id, kind, wish });
  onStop(() => void call('scanner_stop', { job }));
  let n = 0;
  for (;;) {
    const bytes = new Uint8Array(await call<ArrayBuffer>('scanner_next', { job }));
    if (!bytes.length) return n;
    n++;
    await page(bytes);
  }
}
