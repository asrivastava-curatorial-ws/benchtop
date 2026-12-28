import Phaser from "phaser";
import game from "../sorting.json";

/** The first page: a title, the languages, and a touch begins the game. */
export default class Welcome extends Phaser.Scene {
  constructor() {
    super("Welcome");
  }

  preload() {
    for (const thing of game.things) this.load.svg(thing.picture, "assets/" + thing.picture + ".svg", { width: 170, height: 170 });
  }

  create() {
    const say = (word) => game.words[word][this.registry.get("language")];
    if (!this.registry.has("language")) this.registry.set("language", game.languages[0].id);

    const title = this.add.text(640, 210, say("title"), { fontFamily: "Arial", fontSize: "72px", color: "#2b3a42" }).setOrigin(0.5);
    const begin = this.add.text(640, 390, say("begin"), { fontFamily: "Arial", fontSize: "44px", color: "#ffffff", backgroundColor: "#d1542c", padding: { x: 44, y: 26 } }).setOrigin(0.5);
    this.tweens.add({ targets: begin, scale: 1.05, duration: 700, yoyo: true, repeat: -1, ease: "sine.inout" });
    game.things.forEach((thing, i) => this.add.image(150 + i * 140, 600, thing.picture).setScale(0.55));

    game.languages.forEach((language, i) => {
      const x = 640 + (i - (game.languages.length - 1) / 2) * 230;
      const button = this.add.text(x, 60, language.name, { fontFamily: "Arial", fontSize: "30px", color: "#2b3a42", backgroundColor: "#ddd5c3", padding: { x: 26, y: 14 } }).setOrigin(0.5);
      button.setInteractive({ useHandCursor: true }).on("pointerdown", (pointer, a, b, event) => {
        event.stopPropagation();
        this.registry.set("language", language.id);
        title.setText(say("title"));
        begin.setText(say("begin"));
      });
    });
    this.input.on("pointerdown", () => this.scene.start("Play"));
  }
}
