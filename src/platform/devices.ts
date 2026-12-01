/** Desktop-only measurements for the device tests: storage speed, mail/FTP/SSH servers and time servers. */
import { invoke } from '@tauri-apps/api/core';
import { ToolError } from '../lib/errors';
import { isDesktop } from './index';
import { isLoopback, networkStatus } from './net';

export class DesktopOnly extends Error {
  constructor(what: string) {
    super(`${what} needs the Benchtop desktop app.`);
  }
}

export interface DiskResult {
  readonly folder: string;
  readonly sizeMb: number;
  readonly writeMbS: number;
  readonly readMbS: number;
  readonly randomReadIops: number;
  readonly randomWriteIops: number;
  readonly cached: boolean;
  readonly notes: readonly string[];
}

export async function diskSpeed(folder: string, sizeMb: number): Promise<DiskResult> {
  if (!isDesktop) throw new DesktopOnly('The storage speed test');
  return invoke<DiskResult>('disk_speed', { request: { folder: folder || null, sizeMb } });
}

export async function pickTestFolder(): Promise<string | null> {
  if (!isDesktop) throw new DesktopOnly('Choosing a folder');
  return invoke<string | null>('disk_pick_folder');
}

export interface BannerLine {
  readonly from: 'server' | 'client';
  readonly text: string;
  readonly atMs: number;
}

export interface BannerResult {
  readonly address: string;
  readonly proxy: string | null;
  readonly protocol: string;
  readonly banner: string;
  readonly transcript: readonly BannerLine[];
  readonly tls: { protocol: string; cipher: string; chain: string[]; trusted: boolean; trustError: string | null; upgraded: boolean } | null;
  readonly ssh: { kex: string[]; hostKey: string[]; ciphers: string[]; macs: string[]; compression: string[] } | null;
  readonly elapsedMs: number;
}

export interface BannerRequest {
  host: string;
  port: number;
  protocol?: string;
  starttls?: boolean;
  implicitTls?: boolean | null;
  timeoutMs?: number;
}

export async function serverBanner(request: BannerRequest): Promise<BannerResult> {
  if (!isDesktop) throw new DesktopOnly('Server checks');
  // A server on this computer is not an online check; any other obeys "Allow online checks".
  const host = request.host.includes(':') && !request.host.startsWith('[') ? `[${request.host}]` : request.host;
  if (!isLoopback(`http://${host}/`)) {
    const status = networkStatus();
    if (!status.ok) throw new ToolError(status.reason);
  }
  return invoke<BannerResult>('net_banner', { request: { ...request, implicitTls: request.implicitTls ?? null } });
}

export interface NtpResult {
  readonly server: string;
  readonly address: string;
  readonly offsetMs: number;
  readonly delayMs: number;
  readonly stratum: number;
  readonly reference: string;
  readonly leap: number;
  readonly version: number;
  readonly serverTimeMs: number;
}

export async function timeServer(server: string): Promise<NtpResult> {
  if (!isDesktop) throw new DesktopOnly('Asking a time server');
  // A time server is on the internet, so it obeys "Allow online checks" like the other online checks.
  const status = networkStatus();
  if (!status.ok) throw new ToolError(status.reason);
  return invoke<NtpResult>('net_ntp', { request: { server: server || null } });
}
