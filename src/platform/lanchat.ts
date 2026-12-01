/** LAN Chat's bridge to the desktop app (see src-tauri/src/lanchat.rs). */
import { Channel, invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isDesktop } from './index';

export interface Peer {
  readonly key: string;
  readonly name: string;
  readonly address: string;
  readonly port: number;
  readonly known: boolean;
}

export interface ChatInfo {
  readonly key: string;
  readonly name: string;
  readonly port: number;
  readonly address: string | null;
  readonly peers: readonly Peer[];
  readonly contacts: readonly (readonly [string, string])[];
  readonly discovery: boolean;
  readonly folder: string;
}

/** Everything the desktop side reports, as one event stream. */
export type ChatEvent =
  | { type: 'peers'; peers: Peer[] }
  | { type: 'session'; key: string; name: string; safety: string; accepted: boolean; known: boolean; initiator: boolean }
  | { type: 'hello'; key: string; name: string; accepted: boolean }
  | { type: 'closed'; key: string; reason: string }
  | { type: 'message'; key: string; message: Record<string, unknown> }
  | { type: 'file-offer'; key: string; id: string; name: string; size: number }
  | { type: 'file-offered'; key: string; id: string; name: string; size: number }
  | { type: 'file-progress'; key: string; id: string; done: number; size: number; incoming: boolean }
  | { type: 'file-received'; key: string; id: string; name: string; path: string; size: number }
  | { type: 'file-sent'; key: string; id: string; size: number }
  | { type: 'file-declined'; key: string; id: string }
  | { type: 'file-failed'; key: string; id: string; message: string }
  | { type: 'error'; message: string };

export const available = isDesktop;

/** A slice of a call's recording from a peer. */
export interface MediaPacket {
  readonly key: string;
  readonly stream: number;
  readonly bytes: Uint8Array;
}

export function parseMedia(buffer: ArrayBuffer): MediaPacket | null {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 2) return null;
  const keyLength = bytes[0] as number;
  if (bytes.length < keyLength + 2) return null;
  const key = new TextDecoder().decode(bytes.subarray(1, 1 + keyLength));
  return { key, stream: bytes[1 + keyLength] as number, bytes: bytes.subarray(2 + keyLength) };
}

export async function start(name: string, onMedia: (packet: MediaPacket) => void): Promise<ChatInfo> {
  const channel = new Channel<ArrayBuffer>();
  channel.onmessage = (message) => {
    const packet = message instanceof ArrayBuffer ? parseMedia(message) : null;
    if (packet) onMedia(packet);
  };
  return invoke<ChatInfo>('lanchat_start', { name, port: null, media: channel });
}

export const stop = (): Promise<void> => invoke('lanchat_stop');
export const connect = (target: string): Promise<void> => invoke('lanchat_connect', { target });
export const accept = (key: string, yes: boolean): Promise<void> => invoke('lanchat_accept', { key, accept: yes });
export const send = (key: string, message: Record<string, unknown>): Promise<void> => invoke('lanchat_send', { key, message });
export const sendFile = (key: string, token: string): Promise<string> => invoke('lanchat_send_file', { key, token });
export const answerFile = (key: string, id: string, yes: boolean): Promise<void> => invoke('lanchat_file_answer', { key, id, accept: yes });
export const disconnect = (key: string): Promise<void> => invoke('lanchat_disconnect', { key });
export const forget = (key: string): Promise<void> => invoke('lanchat_forget', { key });

export async function sendMedia(key: string, stream: number, bytes: Uint8Array): Promise<void> {
  await invoke('lanchat_media', bytes, { headers: { 'x-key': encodeURIComponent(key), 'x-stream': String(stream) } });
}

export function onEvent(handler: (event: ChatEvent) => void): Promise<UnlistenFn> {
  return listen<ChatEvent>('lanchat', (event) => handler(event.payload));
}
