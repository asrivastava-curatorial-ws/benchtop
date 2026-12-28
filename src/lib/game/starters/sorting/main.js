// A game for a touch screen: things are pulled into the box where they belong.
// What there is to sort, and all the words, are in sorting.json: change them there and the
// same game sorts leaves, instruments or centuries.
import Phaser from "phaser";
import Play from "./scenes/Play.js";
import Welcome from "./scenes/Welcome.js";

new Phaser.Game({
  type: Phaser.AUTO,
  width: 1280,
  height: 720,
  backgroundColor: "#f3efe6",
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [Welcome, Play],
});
