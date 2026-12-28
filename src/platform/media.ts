/**
 * Sound and film from the internet or from a large file, played by the page through the app's own
 * loopback server (src-tauri/src/media.rs): the page itself may load nothing from other sites.
 */
import { invoke } from '@tauri-apps/api/core';
import { isDesktop } from './index';

/** An address on this computer that plays what is at `url`. */
export function mediaAddress(url: string): Promise<string> {
  if (!isDesktop) return Promise.reject(new Error('Only the desktop app can play what lies on other sites. Open it in a browser instead.'));
  return invoke<string>('media_open', { url });
}

/** The same for a chosen file, by its token: read piece by piece, however large. */
export const mediaFile = (token: string): Promise<string> => invoke<string>('media_file', { token });
