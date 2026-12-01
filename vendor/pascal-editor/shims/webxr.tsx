/**
 * The WebXR plugin is installed from GitHub and is not part of Benchtop's build; these stand-ins
 * keep the standalone app's VR button and wand bindings switched off.
 */
export const WEBXR_PLUGIN_ID = 'webxr';
export const webXRPlugin = null;
export const webXRHostPanel = null;

export function PascalWebXRButton(): null {
  return null;
}

const idle = { enter: async () => undefined, entering: false, error: null, exit: async () => undefined, immersive: false, ready: false, runtime: null, session: null };

export function usePascalWebXR(): typeof idle {
  return idle;
}
