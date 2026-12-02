/** Smoke checks for the custom tools added in Benchtop 5.4 (merged into CUSTOM_CHECKS in smoke.spec.ts). */
import { expect, type Locator, type Page } from '@playwright/test';

type Check = (page: Page, tool: Locator) => Promise<void>;

/** A bundled editor: its frame, or the note that this build does not include it. */
const bundled: Check = async (page) => {
  await expect(page.getByTestId('bundled-frame').or(page.getByText('is not part of this build'))).toBeVisible({ timeout: 30_000 });
};

const visible =
  (id: string): Check =>
  async (page) => {
    await expect(page.getByTestId(id)).toBeVisible({ timeout: 30_000 });
  };

const needsDesktop: Check = async (_page, tool) => {
  await expect(tool).toContainText('desktop app');
};

/** The three.js editor starts: its whole module graph loads, offline, with menus and a viewport. */
const threejsEditor: Check = async (page) => {
  const editor = page.frameLocator('[data-testid=bundled-frame]');
  await expect(editor.locator('#menubar')).toBeVisible({ timeout: 30_000 });
  await expect(editor.locator('#viewport canvas')).toBeVisible();
};

/** The office editor starts, makes a document, and saves it as a PDF through Benchtop. */
const officeEditor: Check = async (page) => {
  await expect(page.getByTestId('office-status')).toContainText('Start a document', { timeout: 90_000 });
  await page.getByTestId('office-new-word').click();
  await expect(page.getByTestId('office-status')).toContainText('Untitled.docx', { timeout: 90_000 });
  await expect(page.getByTestId('office-empty')).toHaveCount(0);
  const download = page.waitForEvent('download', { timeout: 90_000 });
  await page.getByTestId('office-save-as').selectOption('PDF');
  expect((await download).suggestedFilename()).toBe('Untitled.pdf');
};

export const CHECKS_54: Record<string, Check> = {
  ...Object.fromEntries(
    [
      'audiomass',
      'motionity',
      'svg-edit',
      'grapesjs',
      'sculptgl',
      'tsl-node-editor',
      'graphite',
      'pascal-editor',
      'opencut',
      'excalidraw',
      'swagger-editor',
      'p5-playground',
      'paperjs-playground',
      'makerjs-playground',
      'jscad-playground',
      'jsxgraph-playground',
      'blockly-playground',
    ].map((id) => [id, bundled]),
  ),
  'threejs-editor': threejsEditor,
  'office-editor': officeEditor,
  adminer: needsDesktop,
  'vi-lab': async (page) => {
    await expect(page.getByTestId('vi-panel')).toBeVisible();
    await expect(page.getByTestId('vi-node').first()).toBeVisible();
  },
  'api-client': async (page) => {
    await expect(page.getByTestId('ac-tree')).toContainText('Getting started');
  },
  'lan-chat': needsDesktop,
  notebooks: async (page) => {
    await page.getByTestId('nb-new-page').click();
    await expect(page.getByTestId('nb-tree')).toBeVisible();
  },
  kanban: async (page) => {
    await expect(page.getByTestId('kanban-column').first()).toBeVisible();
    await page.getByTestId('kanban-add-card').first().click();
  },
  'image-pipeline': async (page) => {
    await expect(page.getByTestId('ip-graph')).toBeVisible();
  },
  'material-maker': visible('mm-sphere'),
  'git-simulator': async (page) => {
    await page.locator('[data-testid="git-simulator"] input').first().fill('git commit -m test');
    await page.getByTestId('git-run').click();
    await expect(page.getByTestId('git-graph')).toBeVisible();
  },
  'compose-editor': async (page) => {
    await expect(page.getByTestId('compose-yaml')).toContainText('services:');
    await page.getByTestId('compose-add').click();
    await expect(page.getByTestId('compose-yaml')).toContainText('service4');
  },
  'erd-studio': async (page) => {
    await expect(page.getByTestId('erd-output')).toContainText('CREATE TABLE');
    await page.getByTestId('erd-add').click();
    await expect(page.getByTestId('erd-output')).toContainText('table4');
  },
  'network-topology': async (page) => {
    await expect(page.getByTestId('nt-graph')).toBeVisible();
    await expect(page.getByTestId('nt-checks')).toContainText('192.168.20.5');
  },
  'digital-twin': async (page) => {
    await expect(page.getByTestId('dt-dashboard')).toContainText('Gallery temperature');
    await page.getByTestId('dt-run').click();
  },
  fmea: async (page) => {
    await expect(page.getByTestId('fmea-summary')).toContainText('3 failure modes');
    await page.getByTestId('fmea-add').click();
    await expect(page.getByTestId('fmea-summary')).toContainText('4 failure modes');
  },
  'fluid-sandbox': visible('fs-canvas'),
  'eeprom-editor': async (page) => {
    await expect(page.getByTestId('ee-checksums')).toContainText('CRC-32');
    await expect(page.getByTestId('ee-inspector')).toContainText('uint8');
  },
  'binary-visualiser': async (page) => {
    await expect(page.getByTestId('bv-tree')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('bv-status')).toContainText('fields');
  },
  'schema-designer': async (page) => {
    await expect(page.getByTestId('sd-output')).toContainText('"$schema"');
    await page.getByTestId('sd-add').click();
  },
  'query-builder': async (page) => {
    await expect(page.getByTestId('qb-sql')).toContainText('GROUP BY');
    await expect(page.getByTestId('qb-result')).toContainText('Space', { timeout: 30_000 });
  },
  'servo-choreo': async (page) => {
    await expect(page.getByTestId('sc-timeline')).toBeVisible();
    await page.getByTestId('sc-play').click();
  },
  breadboard: async (page) => {
    await expect(page.getByTestId('bb-board')).toBeVisible();
    await expect(page.getByTestId('bb-nets')).toContainText('VCC');
  },
  'urdf-editor': async (page) => {
    await expect(page.getByTestId('urdf-tree')).toContainText('base_link');
  },
  paint3d: visible('paint3d'),
  'floor-planner': async (page) => {
    await expect(page.getByTestId('fp-area')).toContainText('m²');
  },
  'sketch-cad': visible('scad-sketch'),
  'datasheet-library': async (page) => {
    await expect(page.getByTestId('ds-add')).toBeVisible();
  },
  'thinking-tools': async (page) => {
    await page.getByTestId('tt-template').selectOption('ishikawa');
    await page.getByTestId('tt-new').click();
    await expect(page.getByTestId('tt-drawing')).toBeVisible();
  },
  'json-graph': async (page) => {
    await expect(page.getByTestId('jg-count')).toContainText('cards');
  },
  'flash-player': async (page) => {
    await expect(page.getByTestId('bundled-frame').or(page.getByText('is not part of this build'))).toBeVisible({ timeout: 30_000 });
  },
  'keyboard-test': async (page) => {
    // The tester starts listening just after it appears, so a key pressed too early is missed: press until it counts.
    const stats = page.getByTestId('kt-stats');
    await expect(async () => {
      await page.keyboard.press('KeyA');
      await expect(stats).toContainText('1 keys work', { timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
  },
  'mouse-test': visible('mt-stats'),
  'gamepad-test': visible('gamepad-test'),
  'monitor-test': visible('mon-start'),
  'speaker-test': visible('sp-state'),
  'camera-test': visible('cam-start'),
  'touch-test': visible('touch-test'),
  'storage-speed': needsDesktop,
  'clock-check': visible('clock-check'),
  'webrtc-check': visible('rtc-run'),
  'cpu-gpu': visible('cpu-run'),
  'ip-geolocate': visible('geo-import'),
  flashcards: async (page) => {
    await page.getByTestId('fc-study').click();
    await page.getByTestId('fc-show').click();
    await page.getByTestId('fc-good').click();
  },
  'study-planner': async (page) => {
    await expect(page.getByTestId('sp-days')).toBeVisible();
  },
  'time-tracker': async (page) => {
    await page.getByTestId('tt-start').click();
    await expect(page.getByTestId('tt-running')).toBeVisible();
    await page.getByTestId('tt-stop').click();
  },
  'gst-invoice': async (page) => {
    await expect(page.getByTestId('gi-totals')).toContainText('Rupees');
  },
  'table-ocr': visible('to-open'),
};
