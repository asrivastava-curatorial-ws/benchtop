// Pull anywhere and let go: a planet flies off and the star bends its way.
// The whole of the physics is in orbit.js, what one sees and touches is in Sky.js.
import Phaser from "phaser";
import Sky from "./Sky.js";

new Phaser.Game({
  type: Phaser.AUTO,
  width: 1280,
  height: 720,
  backgroundColor: "#0b1020",
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [Sky],
});
