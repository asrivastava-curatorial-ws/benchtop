/** Smoke checks for the tools added in Benchtop 5.8 (merged into CUSTOM_CHECKS in smoke.spec.ts). */

import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { decompressLz4 } from '../../src/lib/lz4';
import * as mc from '../../src/lib/mocap';
import { decrypt7z, inspect7z } from '../../src/lib/sevenzip';

type Check = (page: Page, tool: Locator) => Promise<void>;

async function choose(page: Page, click: () => Promise<unknown>, files: Parameters<Locator['setInputFiles']>[0]) {
  const chooser = page.waitForEvent('filechooser');
  await click();
  await (await chooser).setFiles(files);
}

async function download(page: Page, click: () => Promise<unknown>): Promise<{ name: string; bytes: Buffer }> {
  const waiting = page.waitForEvent('download');
  await click();
  const file = await waiting;
  const path = await file.path();
  const { readFileSync } = await import('node:fs');
  return { name: file.suggestedFilename(), bytes: readFileSync(path) };
}

/** Notes holds a database, a spreadsheet with formulas, and slides that save as PowerPoint; all kept after a reload. */
export const notesRich: Check = async (page) => {
  await expect(page.getByTestId('nt-saved')).toHaveText('Saved', { timeout: 15_000 });
  await page.getByTestId('nt-title').fill('Gallery plan');
  await page.getByTestId('nt-add-database').click();
  const db = page.getByTestId('nr-database');
  await db.getByLabel('Name, row 1').fill('Pendulum');
  await db.getByLabel('Name, row 1').press('Tab');
  await db.getByTestId('nr-view-board').click();
  await expect(db).toContainText('Pendulum');
  await db.getByTestId('nr-view-table').click();
  await page.getByTestId('nt-add-sheet').click();
  const grid = page.getByTestId('nr-sheet').getByRole('grid');
  await grid.click({ position: { x: 60, y: 40 } });
  for (const v of ['10', '32', '=SUM(A1:A2)*2']) {
    await page.keyboard.type(v);
    await page.keyboard.press('Enter');
  }
  await expect(grid.locator('tbody tr').nth(2)).toContainText('84');
  await page.getByTestId('nt-add-slides').click();
  const slides = page.getByTestId('nr-slides');
  await slides.getByTestId('nr-add-slide').click();
  await slides.getByTestId('nr-slide-title').fill('Results');
  const pptx = await download(page, () => slides.getByTestId('nr-pptx').click());
  expect(pptx.name).toMatch(/\.pptx$/);
  expect(Object.keys(unzipSync(new Uint8Array(pptx.bytes)))).toContain('ppt/presentation.xml');
  await expect(page.getByTestId('nt-saved')).toHaveText('Saved', { timeout: 15_000 });
  await page.reload();
  await expect(page.getByTestId('nr-sheet').getByRole('grid').locator('tbody tr').nth(2)).toContainText('84', { timeout: 15_000 });
  await expect(page.getByTestId('nr-database').getByLabel('Name, row 1')).toHaveValue('Pendulum');
};

/** A new message gets a subject and an attachment, and saves as .eml with both. */
const emailStudio: Check = async (page) => {
  await page.getByTestId('em-new').click();
  await page.getByTestId('em-tab-edit').click();
  await page.getByTestId('em-subject').fill('Gallery opening — ಉದ್ಘಾಟನೆ');
  await page.getByTestId('em-to').fill('curator@example.org');
  await choose(page, () => page.getByTestId('em-attach').click(), [{ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('Opening at ten.') }]);
  const eml = await download(page, () => page.getByTestId('em-save-eml').click());
  const text = eml.bytes.toString('latin1');
  expect(text).toMatch(/^Subject:\s+=\?utf-8\?B\?/im);
  expect(text).toContain('curator@example.org');
  expect(text).toContain('filename="plan.txt"');
};

/** A binder gets two sections, prints as one PDF and saves as .bbinder. */
const binder: Check = async (page) => {
  await page.getByTestId('bd-new').click();
  await page.getByRole('button', { name: 'Binder properties, header and footer' }).click();
  await page.getByTestId('bd-title').fill('Annual report');
  await choose(page, () => page.getByTestId('bd-add').click(), [
    { name: 'intro.txt', mimeType: 'text/plain', buffer: Buffer.from('Introduction\n\nThe year in short.') },
    { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Notes\n\nMore to come.') },
  ]);
  await expect(page.getByTestId('bd-sections').getByRole('listitem')).toHaveCount(2);
  const saved = await download(page, () => page.getByTestId('bd-save').click());
  const zip = unzipSync(new Uint8Array(saved.bytes));
  expect(strFromU8(zip.mimetype as Uint8Array)).toBe('application/vnd.benchtop.binder+zip');
  expect(JSON.parse(strFromU8(zip['binder.json'] as Uint8Array)).title).toBe('Annual report');
};

/** The sample dashboard draws; clicking a column filters the cards; it saves with its data. */
const dataDashboards: Check = async (page) => {
  await page.getByTestId('dd-sample').click();
  const cards = page.locator('.dd-big');
  await expect(cards.first()).toContainText('₹', { timeout: 60_000 });
  const before = await cards.first().textContent();
  await page.locator('[data-visual] rect[data-x="Workshops"]').first().click();
  await expect.poll(() => cards.first().textContent(), { timeout: 20_000 }).not.toBe(before);
  const saved = await download(page, () => page.getByTestId('dd-save').selectOption('bdash'));
  const zip = unzipSync(new Uint8Array(saved.bytes));
  expect(Object.keys(zip).sort()).toEqual(['dashboard.json', 'data/museum_sales.csv']);
  const dash = await download(page, () => page.getByTestId('dd-save').selectOption('dash'));
  expect(dash.bytes.toString('utf8')).toContain('source "museum_sales"');
};

/** A session of two calibrated-by-motion cameras is opened; the cameras are worked out in the worker and the motion exports as BVH. */
const motionCapture: Check = async (page) => {
  await expect(page.getByTestId('mc-add')).toBeVisible();
  const frames = 40;
  const points = new Float32Array(frames * mc.N * 3);
  // A figure that turns and swings its arms: enough depth for the cameras to be found.
  const rest: [number, number, number][] = Array.from({ length: mc.N }, (_, j) => [((j % 5) - 2) * 0.09, 0.05 + (j / mc.N) * 1.6, ((j % 3) - 1) * 0.08]);
  for (let f = 0; f < frames; f++) {
    const yaw = 0.8 * Math.sin(f / 9);
    for (let j = 0; j < mc.N; j++) {
      const p = rest[j] as [number, number, number];
      const swing = j > 12 && j < 23 ? 0.25 * Math.sin(f / 4 + j) : 0;
      const x = p[0] * Math.cos(yaw) + (p[2] + swing) * Math.sin(yaw);
      const z = -p[0] * Math.sin(yaw) + (p[2] + swing) * Math.cos(yaw);
      points.set([x + 0.2 * Math.sin(f / 13), p[1], z], (f * mc.N + j) * 3);
    }
  }
  const cam = (deg: number): mc.Camera => {
    const c: mc.Vec3 = [3.2 * Math.sin((deg * Math.PI) / 180), 1.2, 3.2 * Math.cos((deg * Math.PI) / 180)];
    const fw = mc.unit(mc.sub([0, 0.9, 0], c));
    const right = mc.unit(mc.cross(fw, [0, 1, 0]));
    const R = [...right, ...mc.cross(fw, right), ...fw];
    return { name: `cam${deg}`, width: 640, height: 480, fx: 520, fy: 520, cx: 320, cy: 240, dist: [0, 0, 0, 0, 0], R, t: mc.scale(mc.apply3(R, c), -1) };
  };
  const entries: Record<string, Uint8Array> = {};
  const meta = { format: 'benchtop-mocap', version: 1, sources: [] as unknown[], tracked: { fps: 20, start: 0, tracks: [] as unknown[] }, calibration: null };
  [cam(0), cam(80)].forEach((c, i) => {
    const image = new Float32Array(frames * mc.N * 3);
    const world = new Float32Array(frames * mc.N * 3);
    for (let f = 0; f < frames; f++) {
      const hip = mc.scale(mc.add(mc.pointAt(points, f, 23), mc.pointAt(points, f, 24)), 0.5);
      for (let j = 0; j < mc.N; j++) {
        const X = mc.pointAt(points, f, j);
        const q = mc.project(c, X) as [number, number];
        image.set([q[0], q[1], 0.95], (f * mc.N + j) * 3);
        world.set(mc.apply3(c.R, mc.sub(X, hip)), (f * mc.N + j) * 3);
      }
    }
    entries[`tracks/${i}-image.f32`] = new Uint8Array(image.buffer);
    entries[`tracks/${i}-world.f32`] = new Uint8Array(world.buffer);
    meta.tracked.tracks.push({ name: `view-${i + 1}`, width: 640, height: 480, frames });
  });
  entries['session.json'] = strToU8(JSON.stringify(meta));
  await choose(page, () => page.getByTestId('mc-open').click(), { name: 'synthetic.bmocap', mimeType: 'application/zip', buffer: Buffer.from(zipSync(entries)) });
  await page.getByTestId('mc-calibrate').click();
  await expect(page.getByTestId('mc-cameras')).toContainText('px', { timeout: 120_000 });
  await expect(page.getByTestId('mc-viewer')).toBeVisible();
  const bvh = await download(page, () => page.getByTestId('mc-export').selectOption('bvh'));
  expect(bvh.bytes.toString('utf8')).toMatch(/^HIERARCHY\nROOT Hips[\s\S]*Frames: 40/);
};

/**
 * Archive Studio opens a 7z whose names are encrypted (after a wrong password),
 * then saves it as 7z with a password and hidden names, TAR + Zstandard,
 * TAR + LZ4, ISO, CAB and stored RAR 5.
 */
export const archiveFormats: Check = async (page) => {
  const fixture = (name: string) => readFileSync(new URL(`../fixtures/archives/${name}`, import.meta.url));
  await choose(page, () => page.getByTestId('zip-drop').click(), [{ name: 'gallery.7z', mimeType: 'application/x-7z-compressed', buffer: fixture('enc-hidden.7z') }]);
  const password = page.getByTestId('az-password');
  await password.fill('not this one');
  await password.press('Enter');
  await expect(page.getByText('That password does not open this archive.')).toBeVisible();
  await password.fill('Benchtop1');
  await password.press('Enter');
  const rows = page.getByTestId('zip-list').locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId('zip-list')).toContainText('readme.txt');

  const save = async (format: string) => {
    await page.getByTestId('az-save').click();
    await page.getByTestId('az-format').selectOption(format);
    return download(page, () => page.getByTestId('az-save-go').click());
  };

  await page.getByTestId('az-save').click();
  await page.getByTestId('az-format').selectOption('7z');
  await expect(page.getByTestId('az-save-password')).toHaveValue('Benchtop1');
  await expect(page.getByTestId('az-hide-names')).toBeChecked();
  await page.getByTestId('az-save-password').fill('Curator B');
  const sealed = await download(page, () => page.getByTestId('az-save-go').click());
  expect(sealed.name).toBe('gallery.7z');
  const bytes = new Uint8Array(sealed.bytes);
  expect(await inspect7z(bytes)).toEqual({ encrypted: true, encryptedNames: true });
  expect(await decrypt7z(bytes, 'Curator B')).not.toBe(null);

  const plain = await save('tar');
  expect(plain.bytes.subarray(257, 262).toString('latin1')).toBe('ustar');
  expect(plain.bytes.includes(Buffer.from('Archive Studio keeps it all on this computer.'))).toBe(true);
  const { gunzipSync } = await import('fflate');
  expect(strFromU8(gunzipSync(new Uint8Array((await save('tar.gz')).bytes)), true)).toContain('Archive Studio keeps it all on this computer.');

  const tarZst = await save('tar.zst');
  expect(tarZst.name).toBe('gallery.tar.zst');
  const { decompress } = await import('fzstd');
  const tar = strFromU8(decompress(new Uint8Array(tarZst.bytes)), true);
  expect(tar.slice(257, 262)).toBe('ustar');
  expect(tar).toContain('readme.txt');
  expect(tar).toContain('Archive Studio keeps it all on this computer.');

  const tarLz4 = await save('tar.lz4');
  expect(strFromU8(decompressLz4(new Uint8Array(tarLz4.bytes)), true)).toContain('Archive Studio keeps it all on this computer.');

  const iso = await save('iso');
  expect(iso.name).toBe('gallery.iso');
  expect(iso.bytes.subarray(32769, 32774).toString('latin1')).toBe('CD001');
  const cab = await save('cab');
  expect(cab.bytes.subarray(0, 4).toString('latin1')).toBe('MSCF');
  const rar = await save('rar');
  expect([...rar.bytes.subarray(0, 8)]).toEqual([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
  expect(rar.bytes.includes(Buffer.from('Archive Studio keeps it all on this computer.'))).toBe(true);
};

/**
 * Motion Capture finds two cameras from a ChArUco board turning in front of
 * them (tests/fixtures/mocap, made by scripts/charuco-fixtures.mjs: 0.65 m
 * apart, 70° lenses), then triangulates a person they both see; and prints the board.
 */
export const motionCaptureBoard: Check = async (page) => {
  await expect(page.getByTestId('mc-add')).toBeVisible();
  const deg = Math.PI / 180;
  const f = 320 / Math.tan(35 * deg);
  const lens = { width: 640, height: 360, fx: f, fy: f, cx: 320, cy: 180, dist: [0, 0, 0, 0, 0] };
  const cams: mc.Camera[] = [
    { name: 'left', ...lens, R: mc.identity3(), t: [0, 0, 0] },
    { name: 'right', ...lens, R: [Math.cos(35 * deg), 0, -Math.sin(35 * deg), 0, 1, 0, Math.sin(35 * deg), 0, Math.cos(35 * deg)], t: [0.6, 0.05, 0.25] },
  ];
  // A figure 2.4 m in front of the left camera (y down, as the cameras see it), turning as it walks.
  const frames = 20;
  const entries: Record<string, Uint8Array> = {};
  const meta = { format: 'benchtop-mocap', version: 1, sources: [] as unknown[], tracked: { fps: 10, start: 0, tracks: [] as unknown[] }, calibration: null };
  const rest: mc.Vec3[] = Array.from({ length: mc.N }, (_, j) => [((j % 5) - 2) * 0.08, 0.6 - (j / mc.N) * 1.2, ((j % 3) - 1) * 0.08]);
  const at = (fr: number, j: number): mc.Vec3 => {
    const p = rest[j] as mc.Vec3;
    const yaw = 0.6 * Math.sin(fr / 6);
    return [-0.25 + 0.1 * Math.sin(fr / 7) + p[0] * Math.cos(yaw) + p[2] * Math.sin(yaw), p[1], 2.4 - p[0] * Math.sin(yaw) + p[2] * Math.cos(yaw)];
  };
  cams.forEach((c, i) => {
    const image = new Float32Array(frames * mc.N * 3);
    const world = new Float32Array(frames * mc.N * 3);
    for (let fr = 0; fr < frames; fr++)
      for (let j = 0; j < mc.N; j++) {
        const q = mc.project(c, at(fr, j)) as [number, number];
        image.set([q[0], q[1], 0.95], (fr * mc.N + j) * 3);
        world.set(mc.sub(at(fr, j), at(fr, 23)), (fr * mc.N + j) * 3);
      }
    entries[`tracks/${i}-image.f32`] = new Uint8Array(image.buffer);
    entries[`tracks/${i}-world.f32`] = new Uint8Array(world.buffer);
    meta.tracked.tracks.push({ name: c.name, width: 640, height: 360, frames });
    entries[`videos/${i}-${c.name}.webm`] = readFileSync(new URL(`../fixtures/mocap/board-${i + 1}.webm`, import.meta.url));
    meta.sources.push({ name: `${c.name}.webm`, file: `videos/${i}-${c.name}.webm`, type: 'video/webm', offset: 0 });
  });
  entries['session.json'] = strToU8(JSON.stringify(meta));
  await choose(page, () => page.getByTestId('mc-open').click(), { name: 'board.bmocap', mimeType: 'application/zip', buffer: Buffer.from(zipSync(entries)) });
  await page.getByRole('radio', { name: 'From a ChArUco board' }).click();
  await expect(page.getByTestId('mc-board-from')).toHaveValue('0.0');
  await expect(page.getByTestId('mc-board-to')).toHaveValue('4.0');
  await page.getByTestId('mc-board-go').click();
  await expect(page.getByTestId('mc-board-report')).toBeVisible({ timeout: 180_000 });
  const table = page.getByTestId('mc-cameras');
  await expect(table).toContainText(/0\.6[3-7] m/);
  await expect(table).toContainText('17 of 17 frames');
  await expect(page.getByTestId('mc-viewer')).toBeVisible();
  // The board to print, at actual size.
  const pdf = await download(page, () => page.getByTestId('mc-board-print').click());
  expect(pdf.name).toBe('charuco-7x5-35mm.pdf');
  expect(pdf.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  const { PDFDocument } = await import('pdf-lib');
  const size = (await PDFDocument.load(pdf.bytes)).getPage(0).getSize();
  // A4 across: 297 by 210 mm.
  expect([Math.round(size.width), Math.round(size.height)]).toEqual([842, 595]);
};

/** In a browser, Briefcase says it needs the desktop app. */
const briefcase: Check = async (page) => {
  await expect(page.getByTestId('briefcase')).toContainText('desktop app');
};

export const CHECKS_58: Record<string, Check> = {
  'email-studio': emailStudio,
  binder,
  'data-dashboards': dataDashboards,
  'motion-capture': motionCapture,
  briefcase,
};

/**
 * Stands in for the Linux web view's cameras (run with page.addInitScript). WebKitGTK lists a camera
 * through the PipeWire camera portal and, when the portal is slow, opens it through Video4Linux under
 * another id, so the id from the list is unknown by the time the camera is opened. No microphone.
 */
export function flippingCameras(): void {
  let lists = 0;
  const camera = (cam: { id: string; label: string }) => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 240;
    const g = canvas.getContext('2d');
    let n = 0;
    const draw = () => {
      if (!g) return;
      n += 40;
      g.fillStyle = `hsl(${n % 360} 60% 50%)`;
      g.fillRect(0, 0, 320, 240);
    };
    draw();
    const timer = setInterval(draw, 100);
    const stream = canvas.captureStream(10);
    const track = stream.getVideoTracks()[0];
    const settings = track.getSettings.bind(track);
    const stop = track.stop.bind(track);
    Object.defineProperty(track, 'label', { value: cam.label });
    track.getSettings = () => ({ ...settings(), deviceId: cam.id });
    track.stop = () => {
      clearInterval(timer);
      stop();
    };
    return stream;
  };
  const media = {
    enumerateDevices: async () => {
      const cam = lists++ === 0 ? { id: 'pw-cam', label: 'Test Webcam (V4L2)' } : { id: 'v4l-cam', label: 'default: Test Webcam' };
      return [{ kind: 'videoinput', deviceId: cam.id, label: cam.label, groupId: 'g', toJSON: () => ({}) }];
    },
    getUserMedia: async (wanted: MediaStreamConstraints) => {
      if (!wanted.video) throw new DOMException('No microphone here.', 'NotFoundError');
      const id = typeof wanted.video === 'object' ? (wanted.video.deviceId as ConstrainDOMStringParameters | undefined) : undefined;
      // WebKit rejects with an OverconstrainedError that is not an Error.
      if (id?.exact && id.exact !== 'v4l-cam') throw { name: 'OverconstrainedError', message: 'Invalid constraint', constraint: 'deviceId' };
      return camera({ id: 'v4l-cam', label: 'default: Test Webcam' });
    },
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(navigator, 'mediaDevices', { value: media, configurable: true });
}

/** Motion Capture's recorder and the camera test open a camera whose id changed after it was listed. */
export const camerasWithChangingIds: Check = async (page, tool) => {
  await tool.getByTestId('mc-open-recorder').click();
  const rec = tool.getByTestId('mc-recorder');
  await expect(rec.getByRole('checkbox', { name: 'Test Webcam (V4L2)' })).toBeChecked();
  await rec.getByTestId('mc-start-cams').click();
  const video = rec.locator('.mc-live video');
  await expect(video).toHaveCount(1);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 10_000 }).toBe(320);
  await expect(rec.getByTestId('mc-record')).toBeEnabled();
  await expect(page.locator('.toast-error')).toHaveCount(0);
  // Listed again, the camera has its new id and is still the one ticked.
  await rec.getByTestId('mc-list-cams').click();
  await expect(rec.getByRole('checkbox', { name: 'default: Test Webcam' })).toBeChecked();

  await page.goto('./#/tool/camera-test');
  const test = page.getByTestId('camera-test');
  await test.getByTestId('cam-start').click();
  await expect(test).toContainText('320 × 240');
  await expect(test).toContainText('Microphone: No microphone here.');
  // Choose the camera by the id the list gave, which no longer opens it.
  await test.getByLabel('Camera').selectOption({ label: 'default: Test Webcam' });
  await test.getByTestId('cam-start').click();
  await expect(test).toContainText('320 × 240 at');
  await expect(test).not.toContainText('Invalid constraint');
};
