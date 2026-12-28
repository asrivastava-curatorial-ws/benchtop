import Phaser from "phaser";

export default class Preload extends Phaser.Scene {

  constructor() {
    super("Preload");
  }

  preload() {
    // All pictures and sounds of the game are listed in this file; the scene editor adds to it.
    this.load.pack("asset-pack", "assets/asset-pack.json");
  }

  create() {
    // "Play" in the scene editor names the scene to begin with.
    const start = new URLSearchParams(location.search).get("start");
    this.scene.start(start && start !== "Preload" ? start : "Level");
  }
}
