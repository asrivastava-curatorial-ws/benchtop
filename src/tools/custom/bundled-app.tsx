/**
 * A bundled editor or studio (built from its own source by scripts/vendor-apps.mjs) in a
 * frame of its own origin.  The frame may run scripts and keep its own storage, but it
 * cannot reach Benchtop's pages, and its page policy forbids the network.  What it saves
 * goes to the Downloads folder (desktop) or the browser's downloads.
 */
import { useEffect, useState } from 'preact/hooks';
import { isDesktop } from '../../platform';
import { appUrl, type BundledApp, bundledApps, onAppDownload, openToolWindow } from '../../platform/apps';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';

export interface Hosted {
  readonly app: string;
  readonly entry?: string;
  readonly title: string;
  /** One line on how files go in and out. */
  readonly hint: string;
  /** Permissions the frame may ask for (microphone for recording, and so on). */
  readonly allow?: string;
}

export const HOSTED: Readonly<Record<string, Hosted>> = {
  'p5-playground': {
    app: 'playgrounds',
    entry: 'index.html?lib=p5',
    title: 'p5.js playground',
    hint: 'Write code on the left and press Run (Ctrl+Enter); the examples menu has starting points, and the Save buttons put files in your Downloads folder.',
  },
  'paperjs-playground': {
    app: 'playgrounds',
    entry: 'index.html?lib=paper',
    title: 'Paper.js playground',
    hint: 'Write code on the left and press Run (Ctrl+Enter); the examples menu has starting points, and the Save buttons put files in your Downloads folder.',
  },
  'makerjs-playground': {
    app: 'playgrounds',
    entry: 'index.html?lib=makerjs',
    title: 'Maker.js playground',
    hint: 'Return a Maker.js model; Save SVG or DXF for laser cutters and CNC (millimetres).',
  },
  'jscad-playground': {
    app: 'playgrounds',
    entry: 'index.html?lib=jscad',
    title: 'JSCAD playground',
    hint: 'Return JSCAD geometry; drag to orbit the preview, and Save STL for printing (millimetres).',
  },
  'jsxgraph-playground': {
    app: 'playgrounds',
    entry: 'index.html?lib=jsxgraph',
    title: 'JSXGraph playground',
    hint: 'Build constructions on the board and drag their points; Save SVG keeps a picture of the board.',
  },
  'blockly-playground': {
    app: 'playgrounds',
    entry: 'index.html?lib=blockly',
    title: 'Blockly playground',
    hint: 'Drag blocks from the categories, press Run, and read what the program prints below the output.',
  },
  audiomass: {
    app: 'audiomass',
    title: 'AudioMass',
    hint: 'Open a recording with File → Load from computer, or drop it on the waveform; File → Export saves to your Downloads folder.',
    allow: 'microphone',
  },
  motionity: {
    app: 'motionity',
    title: 'Motionity',
    hint: 'Add text, shapes, pictures and videos, animate them on the timeline, and export a video or GIF (saved to your Downloads folder).',
    allow: 'microphone; camera',
  },
  'svg-edit': { app: 'svg-edit', title: 'SVG-Edit', hint: 'Open an SVG from the main menu; Save or Export writes the drawing to your Downloads folder.' },
  grapesjs: { app: 'grapesjs', title: 'GrapesJS', hint: 'Drag blocks onto the page and style them. The page is kept between visits; the export button gives you the HTML and CSS as a ZIP.' },
  'treegen-studio': {
    app: 'treegen',
    title: 'TreeGen Studio',
    hint: 'Pick a plant from the library, shape it, paint it and build scenes; Export saves GLB, FBX, OBJ, USDZ and more to your Downloads folder. Its library is also in the Tree Generator tool.',
  },
  'threejs-editor': {
    app: 'threejs-editor',
    entry: 'editor/index.html',
    title: 'three.js editor',
    hint: 'File → Import opens glTF, OBJ, FBX, STL and more; File → Export saves scenes and models to your Downloads folder.',
  },
  sculptgl: { app: 'sculptgl', title: 'SculptGL', hint: 'Sculpt with the brushes on the right; File (import/export) saves OBJ, PLY and STL to your Downloads folder.' },
  'tsl-node-editor': {
    app: 'tsl-node-editor',
    title: 'TSL Node Editor',
    hint: 'Connect nodes to build three.js shading-language materials. It needs WebGPU, which not every system web view has yet; the preview falls back to WebGL where it can.',
  },
  excalidraw: { app: 'excalidraw', title: 'Excalidraw', hint: 'Sketch diagrams by hand. The drawing is kept between visits; Menu → Save to… or Export image writes to your Downloads folder.' },
  graphite: {
    app: 'graphite',
    title: 'Graphite',
    hint: 'File → Open takes .graphite documents, SVG and pictures; File → Export saves PNG, JPG or SVG to your Downloads folder. Open documents are kept between visits.',
  },
  'pascal-editor': {
    app: 'pascal-editor',
    title: 'Pascal Editor',
    hint: 'Start a project and draw walls, slabs, roofs, doors and windows level by level. Projects are kept on this computer; exports go to your Downloads folder.',
  },
  opencut: {
    app: 'opencut',
    title: 'OpenCut',
    hint: 'Start a project, import videos, pictures and sound, and cut them on the timeline; Export renders an MP4 or WebM to your Downloads folder. Projects and media are kept on this computer.',
    allow: 'microphone; camera',
  },
  'swagger-editor': {
    app: 'swagger-editor',
    title: 'Swagger Editor',
    hint: 'Write an OpenAPI 2 or 3 document on the left and read the rendered reference on the right. “Try it out” is turned off: nothing is sent anywhere.',
  },
};

export function BundledFrame({ hosted, meta, onLoad }: { hosted: Hosted; meta: BundledApp; onLoad?: (frame: HTMLIFrameElement) => void }) {
  return (
    <iframe
      class="bundled-frame"
      title={hosted.title}
      src={appUrl(meta.id, hosted.entry ?? meta.entry)}
      // allow-same-origin keeps the app's own storage working; in the desktop app the
      // origin is the bundled apps' own, so this does not reach Benchtop's pages.
      sandbox="allow-scripts allow-same-origin allow-downloads allow-forms allow-modals allow-pointer-lock"
      allow={`fullscreen; clipboard-read; clipboard-write${hosted.allow ? `; ${hosted.allow}` : ''}`}
      referrerpolicy="no-referrer"
      data-testid="bundled-frame"
      onLoad={(event) => onLoad?.(event.currentTarget)}
    />
  );
}

/** Looks up a bundled app; null when this build does not have it. */
export function useBundledApp(id: string): BundledApp | null | undefined {
  const [meta, setMeta] = useState<BundledApp | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    bundledApps().then((apps) => {
      if (live) setMeta(apps.find((app) => app.id === id) ?? null);
    });
    return () => {
      live = false;
    };
  }, [id]);
  return meta;
}

export function MissingApp({ name }: { name: string }) {
  return (
    <div class="tool-failure" role="alert">
      <Icon name="alert" size={22} />
      <h2>{name} is not part of this build</h2>
      <p>
        Builds made from the source get the bundled editors with <code>pnpm vendor</code> (it downloads each app's pinned source once and builds it). The released installers and the web version
        include them.
      </p>
    </div>
  );
}

function BundledAppTool({ toolId }: { toolId: string }) {
  const hosted = HOSTED[toolId];
  const meta = useBundledApp(hosted?.app ?? toolId);
  const [reload, setReload] = useState(0);
  const standalone = location.hash.startsWith('#/window/');

  useEffect(() => {
    const stop = onAppDownload((path, success) => {
      if (success && path) notify(`Saved ${path}`);
      else if (!success) notify('The download did not finish.', 'error');
    });
    return () => void stop.then((unlisten) => unlisten());
  }, []);

  if (!hosted) return <MissingApp name={toolId} />;
  if (meta === undefined) return <p class="tool-loading">Loading…</p>;
  if (meta === null) return <MissingApp name={hosted.title} />;
  const version = meta.version ?? meta.commit?.slice(0, 7);
  return (
    <div class={`tool bundled-app${standalone ? ' is-standalone' : ''}`}>
      <div class="bundled-bar">
        <p class="bundled-hint">{hosted.hint}</p>
        <span class="bundled-meta" title={meta.homepage}>
          {meta.name} {version} · {meta.licence}
        </span>
        <button type="button" class="button button-small" onClick={() => setReload(reload + 1)} title="Start the app again (unsaved work is lost)">
          <Icon name="refresh" size={14} /> Reload
        </button>
        {!standalone && (
          <button type="button" class="button button-small" onClick={() => attempt(() => openToolWindow(toolId, hosted.title))}>
            <Icon name="open" size={14} /> {isDesktop ? 'Open in a window' : 'Open in a tab'}
          </button>
        )}
      </div>
      <BundledFrame key={reload} hosted={hosted} meta={meta} />
    </div>
  );
}

export default defineWorkspaceTool(BundledAppTool);
