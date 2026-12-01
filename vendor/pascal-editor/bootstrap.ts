/**
 * What the standalone app's lib/bootstrap.ts does, for the built-in node kinds only: the
 * plugins it adds are installed from GitHub and are not part of Benchtop's build.  Assets,
 * sounds, icons and the Draco and Basis decoders are read from the app's own folder.
 */
import { type AnyNodeDefinition, nodeRegistry, registerNode } from '@pascal-app/core';
import { builtinPlugin } from '@pascal-app/nodes';
import { configureViewer } from '@pascal-app/viewer';
import { useGLTF } from '@react-three/drei';

const base = new URL('./', location.href).href.replace(/\/$/, '');

configureViewer({
  assetsBaseUrl: base,
  sfxBaseUrl: `${base}/audios/sfx`,
  iconsBaseUrl: `${base}/icons`,
  decoders: { dracoPath: `${base}/decoders/draco/`, basisPath: `${base}/decoders/basis/` },
});

// drei's own loader would fetch its Draco decoder from Google's servers.
useGLTF.setDecoderPath(`${base}/decoders/draco/`);

for (const definition of builtinPlugin.nodes ?? []) {
  const node = definition as AnyNodeDefinition;
  if (!nodeRegistry.has(node.kind)) registerNode(node);
}
