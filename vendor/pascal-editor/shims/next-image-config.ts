/** next/dist/shared/lib/image-config: no remote hosts to check without Next's image server. */
export interface ImageConfigComplete {
  domains?: string[];
  remotePatterns?: unknown[];
}
export const imageConfigDefault: ImageConfigComplete = {};
