// Starting points for each library. Code runs in the output frame with the library ready.
export const LIBRARIES = {
  p5: {
    name: 'p5.js — creative coding',
    exports: ['png'],
    examples: {
      'Bouncing balls': `// p5.js global mode: setup() runs once, draw() every frame.
let balls = [];
function setup() {
  createCanvas(windowWidth, windowHeight);
  for (let i = 0; i < 30; i++) balls.push({ x: random(width), y: random(height), vx: random(-3, 3), vy: random(-3, 3), r: random(8, 24), c: color(random(255), random(255), random(255)) });
}
function draw() {
  background(250);
  noStroke();
  for (const b of balls) {
    b.x += b.vx; b.y += b.vy;
    if (b.x < b.r || b.x > width - b.r) b.vx *= -1;
    if (b.y < b.r || b.y > height - b.r) b.vy *= -1;
    fill(b.c);
    circle(b.x, b.y, b.r * 2);
  }
}`,
      'Spirograph': `let t = 0;
function setup() { createCanvas(windowWidth, windowHeight); background(255); }
function draw() {
  translate(width / 2, height / 2);
  stroke(t % 360, 80, 200, 120);
  const R = 150, r = 52, d = 90;
  const x = (R - r) * cos(t) + d * cos(((R - r) / r) * t);
  const y = (R - r) * sin(t) - d * sin(((R - r) / r) * t);
  point(x, y);
  t += 0.02;
}`,
    },
  },
  paper: {
    name: 'Paper.js — vector graphics',
    exports: ['svg', 'png'],
    examples: {
      'Star and gradient': `// Paper.js: everything in paper (Path, Point, view…) is in scope.
const star = new Path.Star({ center: view.center, points: 9, radius1: 60, radius2: 140, fillColor: { gradient: { stops: ['#f0883e', '#db61a2'] }, origin: view.center.subtract([0, 140]), destination: view.center.add([0, 140]) } });
const ring = new Path.Circle({ center: view.center, radius: 170, strokeColor: '#2f81f7', strokeWidth: 6, dashArray: [12, 8] });
view.onFrame = (e) => { star.rotate(0.4); };`,
      'Connected dots': `for (let i = 0; i < 40; i++) {
  const p = Point.random().multiply(view.size);
  new Path.Circle({ center: p, radius: 4, fillColor: '#1f2328' });
}
const pts = project.activeLayer.children.map((c) => c.position);
for (const a of pts) for (const b of pts) if (a !== b && a.getDistance(b) < 90) new Path.Line({ from: a, to: b, strokeColor: '#8c959f', strokeWidth: 0.6 });`,
    },
  },
  makerjs: {
    name: 'Maker.js — 2D drawings for laser and CNC',
    exports: ['svg', 'dxf'],
    examples: {
      'Mounting plate': `// Maker.js: return a model. Units: millimetres.
const plate = new makerjs.models.RoundRectangle(100, 60, 6);
const holes = new makerjs.models.BoltRectangle(84, 44, 2);
makerjs.model.move(holes, [8, 8]);
const slot = new makerjs.models.Slot([30, 30], [70, 30], 4);
return { models: { plate, holes, slot }, units: makerjs.unitType.Millimeter };`,
      'Gear-like wheel': `const teeth = 24, r = 40, depth = 4;
const points = [];
for (let i = 0; i < teeth * 2; i++) {
  const a = (Math.PI * i) / teeth, rr = i % 2 ? r : r + depth;
  points.push([rr * Math.cos(a), rr * Math.sin(a)]);
}
const wheel = new makerjs.models.ConnectTheDots(true, points);
return { models: { wheel, bore: { paths: { c: new makerjs.paths.Circle([0, 0], 6) } } }, units: makerjs.unitType.Millimeter };`,
    },
  },
  jscad: {
    name: 'JSCAD — script CAD (CascadeStudio-style)',
    exports: ['stl'],
    examples: {
      'Box with holes': `// JSCAD: return one geometry or a list. Units: millimetres. Everything in @jscad/modeling is in scope.
const { cuboid, cylinder, roundedCuboid } = primitives;
const { subtract, union } = booleans;
const { translate } = transforms;
const body = roundedCuboid({ size: [60, 40, 20], roundRadius: 3 });
const hollow = translate([0, 0, 3], cuboid({ size: [54, 34, 20] }));
const holes = [-20, 20].map((x) => translate([x, 0, -10], cylinder({ radius: 3, height: 10 })));
return subtract(body, hollow, ...holes);`,
      'Vase': `const { extrudeRotate } = extrusions;
const { polygon } = primitives;
const pts = [[0, 0]];
for (let z = 0; z <= 80; z += 4) pts.push([18 + 8 * Math.sin(z / 12), z]);
pts.push([0, 80]);
return extrudeRotate({ segments: 64 }, polygon({ points: pts }));`,
    },
  },
  jsxgraph: {
    name: 'JSXGraph — interactive geometry and functions',
    exports: ['svg'],
    examples: {
      'Triangle and circumcircle': `// JSXGraph: "board" is ready. Drag the points.
const A = board.create('point', [-3, -2], { name: 'A' });
const B = board.create('point', [4, -1], { name: 'B' });
const C = board.create('point', [0, 4], { name: 'C' });
const triangle = board.create('polygon', [A, B, C], { fillColor: '#ddf4ff' });
board.create('circumcircle', [A, B, C], { strokeColor: '#cf222e' });
board.create('text', [-5, 5, () => 'Area = ' + triangle.Area().toFixed(2)]);`,
      'Function with slider': `const a = board.create('slider', [[-5, 4], [0, 4], [-3, 1, 3]], { name: 'a' });
board.create('functiongraph', [(x) => a.Value() * Math.sin(x)], { strokeColor: '#2f81f7', strokeWidth: 2 });
board.create('functiongraph', [(x) => a.Value() * Math.cos(x)], { strokeColor: '#f0883e', dash: 2 });`,
    },
  },
  blockly: {
    name: 'Blockly — programming with blocks',
    exports: [],
    blocks: true,
    examples: {
      'Count to ten': '<xml xmlns="https://developers.google.com/blockly/xml"><block type="controls_for" x="20" y="20"><field name="VAR">i</field><value name="FROM"><shadow type="math_number"><field name="NUM">1</field></shadow></value><value name="TO"><shadow type="math_number"><field name="NUM">10</field></shadow></value><value name="BY"><shadow type="math_number"><field name="NUM">1</field></shadow></value><statement name="DO"><block type="text_print"><value name="TEXT"><block type="variables_get"><field name="VAR">i</field></block></value></block></statement></block></xml>',
      'Times table': '<xml xmlns="https://developers.google.com/blockly/xml"><block type="controls_for" x="20" y="20"><field name="VAR">i</field><value name="FROM"><shadow type="math_number"><field name="NUM">1</field></shadow></value><value name="TO"><shadow type="math_number"><field name="NUM">10</field></shadow></value><value name="BY"><shadow type="math_number"><field name="NUM">1</field></shadow></value><statement name="DO"><block type="text_print"><value name="TEXT"><block type="text_join"><mutation items="3"></mutation><value name="ADD0"><block type="variables_get"><field name="VAR">i</field></block></value><value name="ADD1"><block type="text"><field name="TEXT"> × 7 = </field></block></value><value name="ADD2"><block type="math_arithmetic"><field name="OP">MULTIPLY</field><value name="A"><block type="variables_get"><field name="VAR">i</field></block></value><value name="B"><block type="math_number"><field name="NUM">7</field></block></value></block></value></block></value></block></statement></block></xml>',
    },
  },
};
