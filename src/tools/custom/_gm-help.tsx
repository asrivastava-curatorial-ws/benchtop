/** Pieces of games to take over: each stands in create() of a scene unless it says otherwise. */
import { PHASER } from '../../lib/game/project';
import { copyText, openLink } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { Dialog } from './_studio';

const PIECES: readonly (readonly [title: string, what: string, code: string])[] = [
  ['Load a picture and show it', 'The first line belongs into preload(), the second into create().', 'this.load.image("robot", "assets/robot.png");\nconst robot = this.add.image(400, 240, "robot");'],
  ['Something one can touch', 'Fingers and the mouse alike.', 'robot.setInteractive({ useHandCursor: true });\nrobot.on("pointerdown", () => {\n  robot.setTint(0xffd27a);\n});'],
  ['Pull something about', '', 'robot.setInteractive({ draggable: true });\nthis.input.on("drag", (pointer, thing, x, y) => thing.setPosition(x, y));'],
  [
    'Falling, and a floor',
    'physics: { default: "arcade", arcade: { gravity: { y: 600 } } } has to stand in main.js.',
    'const ball = this.physics.add.image(400, 60, "ball").setBounce(0.6);\nconst floor = this.add.rectangle(400, 460, 800, 40, 0x44606f);\nthis.physics.add.existing(floor, true);\nthis.physics.add.collider(ball, floor);',
  ],
  [
    'The arrow keys',
    'The first line into create(), the others into update().',
    'this.keys = this.input.keyboard.createCursorKeys();\n\nif (this.keys.left.isDown) robot.x -= 4;\nif (this.keys.right.isDown) robot.x += 4;',
  ],
  ['Move by itself', '', 'this.tweens.add({ targets: robot, x: 700, duration: 1500, ease: "sine.inout", yoyo: true, repeat: -1 });'],
  [
    'Pictures one after the other',
    'The sheet has all pictures of a movement in a row, each 48 × 64 points large.',
    'this.load.spritesheet("walk", "assets/walk.png", { frameWidth: 48, frameHeight: 64 });\n\nthis.anims.create({ key: "go", frames: "walk", frameRate: 10, repeat: -1 });\nthis.add.sprite(400, 240, "walk").play("go");',
  ],
  ['A sound', 'Browsers play sounds after the first touch.', 'this.load.audio("beep", "assets/beep.mp3");\n\nthis.sound.play("beep");'],
  ['Every second', '', 'this.time.addEvent({ delay: 1000, loop: true, callback: () => {\n  this.seconds = (this.seconds ?? 0) + 1;\n} });'],
  [
    'Back to the beginning when nobody plays',
    'For an exhibit: a minute without a touch.',
    'this.still = this.time.delayedCall(60000, () => this.scene.start("Welcome"));\nthis.input.on("pointerdown", () => this.still.reset({ delay: 60000, callback: () => this.scene.start("Welcome") }));',
  ],
  ['Remember the best result', 'It is kept on this computer.', 'const best = Math.max(points, Number(localStorage.getItem("best") ?? 0));\nlocalStorage.setItem("best", String(best));'],
  ['The full screen', 'It has to follow a touch.', 'this.input.once("pointerup", () => this.scale.startFullscreen());'],
];

const link = (url: string, name: string) => (
  <button type="button" class="cl-link" onClick={() => void attempt(() => openLink(url))}>
    {name}
  </button>
);
/** Whose work it is. */
export function About({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Phaser and its editor" onClose={onClose}>
      <p>
        <strong>
          Phaser {PHASER['4'].version} and {PHASER['3'].version}
        </strong>{' '}
        by Phaser Studio Inc. (MIT licence): {link('https://phaser.io', 'phaser.io')}. Games made with it are yours, to give away or to sell.
      </p>
      <p>
        <strong>Phaser Editor 2D v3</strong> by Arian Fornaris (MIT licence): {link('https://github.com/PhaserEditor2D/PhaserEditor2D-v3', 'the open-source editor')}. Its scenes are for Phaser 3. The
        part that serves its files is Benchtop’s own; support for Spine is left out, as Spine’s runtime is not free software. There is a newer, commercial Phaser Editor at{' '}
        {link('https://phaser.io/editor', 'phaser.io/editor')}.
      </p>
    </Dialog>
  );
}

export function Help({ onClose, onPut }: { onClose: () => void; onPut: ((code: string) => void) | null }) {
  return (
    <Dialog title="Pieces to take over" wide onClose={onClose}>
      <div class="gm-pieces">
        {PIECES.map(([title, what, code]) => (
          <section key={title}>
            <h3>{title}</h3>
            {what && <p>{what}</p>}
            <pre>{code}</pre>
            <div class="dw-row">
              {onPut && (
                <button
                  type="button"
                  class="button button-small"
                  onClick={() => {
                    onClose();
                    onPut(code);
                  }}
                >
                  Write it into the code
                </button>
              )}
              <button
                type="button"
                class="button button-small"
                onClick={() =>
                  void attempt(async () => {
                    await copyText(code);
                    notify('Copied.');
                  })
                }
              >
                Copy
              </button>
            </div>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
