import Phaser from "phaser";
import { PULL, period, step } from "./orbit.js";

const STAR = { x: 640, y: 360, size: 34 };
const COLOURS = [0x7fd1ff, 0xffb86b, 0x9be37a, 0xff8fa3, 0xd7b3ff, 0xffe57a];
/** Seconds without a touch after which the sky begins anew by itself, for an exhibit. */
const IDLE = 60;

export default class Sky extends Phaser.Scene {
  constructor() {
    super("Sky");
  }

  create() {
    this.planets = [];
    this.count = 0;
    this.still = 0;

    const dots = this.add.graphics();
    for (let i = 0; i < 260; i++) dots.fillStyle(0xffffff, Math.random() * 0.6 + 0.1).fillCircle(Math.random() * 1280, Math.random() * 720, Math.random() * 1.6 + 0.3);
    this.trails = this.add.graphics();
    const glow = this.add.graphics();
    for (let i = 6; i > 0; i--) glow.fillStyle(0xffc14d, 0.07).fillCircle(STAR.x, STAR.y, STAR.size + i * 9);
    glow.fillStyle(0xffe9a8).fillCircle(STAR.x, STAR.y, STAR.size);
    this.arrow = this.add.graphics();

    const style = { fontFamily: "Arial", fontSize: "26px", color: "#cfe3f1" };
    this.help = this.add.text(640, 672, "Pull anywhere and let go", style).setOrigin(0.5);
    this.told = this.add.text(24, 20, "", style);
    const clear = this.add.text(1256, 20, "Clear", { ...style, backgroundColor: "#23405a", padding: { x: 22, y: 14 } }).setOrigin(1, 0);
    clear.setInteractive({ useHandCursor: true });
    clear.on("pointerdown", (pointer, x, y, event) => {
      event.stopPropagation();
      this.clear();
    });

    this.input.on("pointerdown", (p) => {
      this.from = { x: p.x, y: p.y };
      this.still = 0;
    });
    this.input.on("pointermove", (p) => this.aim(p));
    this.input.on("pointerup", (p) => this.letGo(p));

    this.show();
  }

  /** Three planets that go round, so that there is something to see. */
  show() {
    for (const far of [130, 210, 300]) this.launch(STAR.x + far, STAR.y, 0, -Math.sqrt(PULL / far));
  }

  clear() {
    for (const planet of this.planets) planet.dot.destroy();
    this.planets = [];
    this.told.setText("");
  }

  launch(x, y, vx, vy) {
    const colour = COLOURS[this.count++ % COLOURS.length];
    const dot = this.add.circle(x, y, 9, colour);
    this.planets.push({ x: x - STAR.x, y: y - STAR.y, vx, vy, colour, dot, trail: [] });
    // The oldest one makes room.
    if (this.planets.length > 12) this.planets.shift().dot.destroy();
  }

  aim(p) {
    this.arrow.clear();
    if (!this.from || !p.isDown) return;
    this.arrow.lineStyle(3, 0xffffff, 0.8).lineBetween(this.from.x, this.from.y, 2 * this.from.x - p.x, 2 * this.from.y - p.y);
    this.arrow.fillStyle(0xffffff).fillCircle(this.from.x, this.from.y, 9);
  }

  letGo(p) {
    if (!this.from) return;
    const { x, y } = this.from;
    this.from = null;
    this.arrow.clear();
    this.launch(x, y, (x - p.x) * 2, (y - p.y) * 2);
    const round = period(this.planets[this.planets.length - 1]);
    this.told.setText(round ? "Once round in " + round.toFixed(1) + " s" : "Too fast: it never comes back");
  }

  update(time, delta) {
    this.still += delta / 1000;
    if (this.still > IDLE) {
      this.still = 0;
      this.clear();
      this.show();
    }
    this.trails.clear();
    // Several small steps for each picture keep fast planets on their way.
    const seconds = Math.min(delta, 50) / 1000;
    for (const planet of [...this.planets]) {
      for (let i = 0; i < 8; i++) step(planet, seconds / 8);
      const far = Math.hypot(planet.x, planet.y);
      if (far < STAR.size || far > 3000) {
        planet.dot.destroy();
        this.planets.splice(this.planets.indexOf(planet), 1);
        continue;
      }
      const at = { x: STAR.x + planet.x, y: STAR.y + planet.y };
      planet.dot.setPosition(at.x, at.y);
      planet.trail.push(at);
      if (planet.trail.length > 160) planet.trail.shift();
      for (let i = 1; i < planet.trail.length; i++) {
        const [a, b] = [planet.trail[i - 1], planet.trail[i]];
        this.trails.lineStyle(3, planet.colour, (i / planet.trail.length) * 0.7).lineBetween(a.x, a.y, b.x, b.y);
      }
    }
  }
}
