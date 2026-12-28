// A game is made of scenes. This one shows a text that rocks to and fro.
import Phaser from "phaser";

class Main extends Phaser.Scene {
  private text!: Phaser.GameObjects.Text;

  constructor() {
    super("Main");
  }

  preload(): void {
    // Pictures and sounds are loaded here, for example:
    // this.load.image("robot", "assets/robot.png");
  }

  create(): void {
    // Everything that is there from the beginning.
    const style: Phaser.Types.GameObjects.Text.TextStyle = { fontFamily: "Arial", fontSize: "56px", color: "#ffffff" };
    this.text = this.add.text(400, 240, "Hello!", style).setOrigin(0.5);
  }

  update(time: number): void {
    // About sixty times a second; time is in milliseconds.
    this.text.angle = Math.sin(time / 500) * 6;
  }
}

new Phaser.Game({
  type: Phaser.AUTO,
  width: 800,
  height: 480,
  backgroundColor: "#1d4e5f",
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [Main],
});
