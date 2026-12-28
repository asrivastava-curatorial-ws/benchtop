// You can write more code here

/* START OF COMPILED CODE */

import Phaser from "phaser";
/* START-USER-IMPORTS */
/* END-USER-IMPORTS */

export default class Level extends Phaser.Scene {

  constructor() {
    super("Level");

    /* START-USER-CTR-CODE */
    // Write your code here.
    /* END-USER-CTR-CODE */
  }

  /** @returns {void} */
  editorCreate() {

    // hall
    this.add.image(400, 240, "hall");

    // ground
    const ground = this.add.tileSprite(400, 464, 800, 32, "floor");

    // shelf_left
    const shelf_left = this.add.tileSprite(150, 344, 224, 32, "floor");

    // shelf_middle
    const shelf_middle = this.add.tileSprite(410, 250, 192, 32, "floor");

    // shelf_right
    const shelf_right = this.add.tileSprite(670, 330, 224, 32, "floor");

    // shelf_top
    const shelf_top = this.add.tileSprite(190, 170, 160, 32, "floor");

    // gear
    const gear = this.add.image(60, 300, "gear");

    // gear_1
    const gear_1 = this.add.image(150, 300, "gear");

    // gear_2
    const gear_2 = this.add.image(240, 300, "gear");

    // gear_3
    const gear_3 = this.add.image(350, 206, "gear");

    // gear_4
    const gear_4 = this.add.image(470, 206, "gear");

    // gear_5
    const gear_5 = this.add.image(600, 286, "gear");

    // gear_6
    const gear_6 = this.add.image(740, 286, "gear");

    // gear_7
    const gear_7 = this.add.image(130, 126, "gear");

    // gear_8
    const gear_8 = this.add.image(250, 126, "gear");

    // gear_9
    const gear_9 = this.add.image(700, 410, "gear");

    // robot
    const robot = this.physics.add.sprite(400, 400, "robot");
    robot.body.collideWorldBounds = true;
    robot.body.setSize(48, 60, false);

    // points
    const points = this.add.text(16, 12, "", {});
    points.text = "Gears: 0";
    points.setStyle({ "color": "#ffd27a", "fontFamily": "Arial", "fontSize": "24px" });

    // lists
    const floors = [ground, shelf_left, shelf_middle, shelf_right, shelf_top];
    const gears = [gear, gear_1, gear_2, gear_3, gear_4, gear_5, gear_6, gear_7, gear_8, gear_9];

    this.robot = robot;
    this.points = points;
    this.floors = floors;
    this.gears = gears;

    this.events.emit("scene-awake");
  }

  /** @type {Phaser.Physics.Arcade.Sprite} */
  robot;
  /** @type {Phaser.GameObjects.Text} */
  points;
  /** @type {Phaser.GameObjects.TileSprite[]} */
  floors;
  /** @type {Phaser.GameObjects.Image[]} */
  gears;

  /* START-USER-CODE */

  // The scene editor writes everything above and leaves this part alone.

  create() {

    this.editorCreate();

    // Every floor becomes solid; from below one can jump through it.
    for (const floor of this.floors) {
      this.physics.add.existing(floor, true);
      floor.body.checkCollision.down = false;
    }
    this.physics.add.collider(this.robot, this.floors);

    // The gears turn, and are taken by touching them.
    this.taken = 0;
    for (const gear of this.gears) this.physics.add.existing(gear, true);
    this.tweens.add({ targets: this.gears, angle: 360, duration: 4000, repeat: -1 });
    this.physics.add.overlap(this.robot, this.gears, (robot, gear) => this.take(gear));

    this.keys = this.input.keyboard.createCursorKeys();
  }

  take(gear) {
    gear.destroy();
    this.taken++;
    this.points.text = "Gears: " + this.taken;
    if (this.taken < this.gears.length) return;
    this.points.text = "The machine runs again! Press Space.";
    this.input.keyboard.once("keydown-SPACE", () => this.scene.restart());
  }

  update() {
    const robot = this.robot;
    const keys = this.keys;
    const way = (keys.right.isDown ? 1 : 0) - (keys.left.isDown ? 1 : 0);
    robot.setVelocityX(way * 220);
    robot.angle = way * 6;
    if (keys.up.isDown && robot.body.blocked.down) robot.setVelocityY(-520);
  }

  /* END-USER-CODE */
}

/* END OF COMPILED CODE */

// You can write more code here
