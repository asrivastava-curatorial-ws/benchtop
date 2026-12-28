// The game begins here: one scene loads the pictures, the next one is the game.
// Both are drawn or written in the folder "scenes"; the tab "Scenes" opens them in Phaser Editor.
import Phaser from "phaser";
import Preload from "./scenes/Preload.js";
import Level from "./scenes/Level.js";

new Phaser.Game({
  type: Phaser.AUTO,
  width: 800,
  height: 480,
  backgroundColor: "#22313d",
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  physics: { default: "arcade", arcade: { gravity: { y: 900 } } },
  scene: [Preload, Level],
});
