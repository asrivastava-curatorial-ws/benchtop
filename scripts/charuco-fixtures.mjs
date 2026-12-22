#!/usr/bin/env node
/**
 * Makes the two short videos the Motion Capture end-to-end test calibrates
 * from: a ChArUco board (7 by 5, 35 mm squares, DICT_4X4_250) turning in front
 * of two 640 × 360 cameras with 70° lenses, 0.65 m apart, the second turned
 * 35° towards the first's view.  Needs OpenCV.js (a dependency) and FFmpeg.
 *
 *   node scripts/charuco-fixtures.mjs [ffmpeg]
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ffmpeg = process.argv[2] ?? 'ffmpeg';
const out = (name) => fileURLToPath(new URL(`../tests/fixtures/mocap/${name}`, import.meta.url));
const cv = await createRequire(import.meta.url)('@techstark/opencv-js');

const deg = Math.PI / 180;
const mul = (a, b) => Array.from({ length: 9 }, (_, k) => a[Math.floor(k / 3) * 3] * b[k % 3] + a[Math.floor(k / 3) * 3 + 1] * b[3 + (k % 3)] + a[Math.floor(k / 3) * 3 + 2] * b[6 + (k % 3)]);
const apply = (m, v) => [0, 1, 2].map((i) => m[i * 3] * v[0] + m[i * 3 + 1] * v[1] + m[i * 3 + 2] * v[2]);
const rotX = (a) => [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)];
const rotY = (a) => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];

export const WIDTH = 640;
export const HEIGHT = 360;
const f = WIDTH / 2 / Math.tan(35 * deg);
const K = [f, 0, WIDTH / 2, 0, f, HEIGHT / 2, 0, 0, 1];
const cameras = [
  { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] },
  { R: rotY(-35 * deg), t: [0.6, 0.05, 0.25] },
];
const SQUARE = 0.035;
const PX = 100;
const MARGIN = 40;
const dictionary = cv.getPredefinedDictionary(cv.DICT_4X4_250);
const board = new cv.aruco_CharucoBoard(new cv.Size(7, 5), SQUARE, 0.028, dictionary, new cv.Mat());
const picture = new cv.Mat();
board.generateImage(new cv.Size(7 * PX + 2 * MARGIN, 5 * PX + 2 * MARGIN), picture, MARGIN, 1);
const s = SQUARE / PX;
const toBoard = [s, 0, -(MARGIN - 0.5) * s, 0, s, -(MARGIN - 0.5) * s, 0, 0, 1];

const FRAMES = 40;
for (const [c, cam] of cameras.entries()) {
  const encoder = spawn(
    ffmpeg,
    [
      '-v',
      'error',
      '-y',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'gray',
      '-s',
      `${WIDTH}x${HEIGHT}`,
      '-r',
      '10',
      '-i',
      '-',
      '-c:v',
      'libvpx',
      '-b:v',
      '1500k',
      '-crf',
      '8',
      '-pix_fmt',
      'yuv420p',
      out(`board-${c + 1}.webm`),
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  );
  for (let k = 0; k < FRAMES; k++) {
    const w = (2 * Math.PI * k) / FRAMES;
    const R = mul(rotY(10 * deg + 25 * deg * Math.sin(w)), rotX(28 * deg * Math.sin(2 * w)));
    const t = [-0.3 + 0.08 * Math.sin(w), -0.08 + 0.04 * Math.cos(1.5 * w), 0.75 + 0.1 * Math.sin(w)];
    const Rc = mul(cam.R, R);
    const tc = apply(cam.R, t).map((v, i) => v + cam.t[i]);
    const H = mul(mul(K, [Rc[0], Rc[1], tc[0], Rc[3], Rc[4], tc[1], Rc[6], Rc[7], tc[2]]), toBoard);
    const h = cv.matFromArray(3, 3, cv.CV_64F, H);
    const view = new cv.Mat();
    cv.warpPerspective(picture, view, h, new cv.Size(WIDTH, HEIGHT), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(140, 140, 140, 255));
    encoder.stdin.write(Buffer.from(view.data));
    h.delete();
    view.delete();
  }
  encoder.stdin.end();
  await new Promise((resolve, reject) => encoder.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`FFmpeg stopped with ${code}`)))));
}
process.exit(0);
