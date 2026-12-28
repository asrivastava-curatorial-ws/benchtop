import Phaser from "phaser";
import game from "../sorting.json";

/** One round: things appear one after the other and are pulled into the boxes. */
export default class Play extends Phaser.Scene {
  constructor() {
    super("Play");
  }

  create() {
    this.language = this.registry.get("language") ?? game.languages[0].id;
    this.right = 0;
    this.left = game.seconds;
    this.over = false;
    this.order = [];

    const width = 1280 / game.boxes.length;
    this.boxes = game.boxes.map((box, i) => {
      const colour = Phaser.Display.Color.HexStringToColor(box.colour).color;
      const x = width * (i + 0.5);
      const shape = this.add.rectangle(x, 590, width - 36, 210, colour).setStrokeStyle(8, 0x2b3a42, 0.25);
      this.add.rectangle(x, 500, width - 80, 26, 0x2b3a42, 0.55);
      this.add.text(x, 610, box.name[this.language], { fontFamily: "Arial", fontSize: "42px", color: "#ffffff" }).setOrigin(0.5);
      return { id: box.id, shape };
    });

    const style = { fontFamily: "Arial", fontSize: "40px", color: "#2b3a42" };
    this.count = this.add.text(40, 30, "", style);
    this.clock = this.add.text(1240, 30, "", style).setOrigin(1, 0);
    this.write();

    this.input.on("drag", (pointer, thing, x, y) => thing.setPosition(x, y));
    this.input.on("dragend", (pointer, thing) => this.drop(thing));
    this.time.addEvent({ delay: 1000, loop: true, callback: () => this.second() });
    this.next();
  }

  write() {
    this.count.setText(game.words.right[this.language] + this.right);
    this.clock.setText(String(this.left));
  }

  next() {
    // Every thing comes once before any comes again.
    if (!this.order.length) this.order = Phaser.Utils.Array.Shuffle([...game.things]);
    const { picture, box } = this.order.pop();
    this.thing = this.add.image(640, 260, picture).setScale(0).setData("box", box);
    this.thing.setInteractive({ draggable: true, useHandCursor: true });
    this.tweens.add({ targets: this.thing, scale: 1, duration: 250, ease: "back.out" });
  }

  drop(thing) {
    const box = this.boxes.find((b) => b.shape.getBounds().contains(thing.x, thing.y));
    if (box && box.id === thing.getData("box")) {
      thing.disableInteractive();
      this.right++;
      this.write();
      this.tweens.add({ targets: thing, y: 600, scale: 0, duration: 250, onComplete: () => thing.destroy() });
      if (!this.over) this.next();
      return;
    }
    // Not here: it shakes its head and comes back.
    if (box) this.tweens.add({ targets: thing, angle: { from: -12, to: 12 }, duration: 70, yoyo: true, repeat: 3, onComplete: () => thing.setAngle(0) });
    this.tweens.add({ targets: thing, x: 640, y: 260, duration: 350, delay: box ? 300 : 0, ease: "cubic.out" });
  }

  second() {
    if (this.over) return;
    this.left--;
    this.write();
    if (this.left > 0) return;
    this.over = true;
    this.thing.destroy();
    this.add.text(640, 210, game.words.right[this.language] + this.right, { fontFamily: "Arial", fontSize: "88px", color: "#2b3a42" }).setOrigin(0.5);
    this.add.text(640, 340, game.words.again[this.language], { fontFamily: "Arial", fontSize: "40px", color: "#d1542c" }).setOrigin(0.5);
    // A moment's rest, so that the last pull does not begin a new game; then the next visitor.
    this.time.delayedCall(800, () => this.input.once("pointerdown", () => this.scene.start("Welcome")));
    this.time.delayedCall(20000, () => this.scene.start("Welcome"));
  }
}
