// The output frame: loads one library, runs the code it is sent, and hands back exports.
const out = document.getElementById('out');
const post = (message) => parent.postMessage(message, '*');
const say = (text, error = false) => post({ type: 'log', text, error });
const show = (value) => (typeof value === 'string' ? value : (() => { try { return JSON.stringify(value); } catch { return String(value); } })());
for (const level of ['log', 'info', 'warn', 'error']) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    original(...args);
    say(args.map(show).join(' '), level === 'error');
  };
}
window.addEventListener('error', (e) => say(e.message || String(e.error), true));
window.addEventListener('unhandledrejection', (e) => say(String(e.reason?.message ?? e.reason), true));

let exporter = () => say('Nothing to export yet.', true);
const file = (name, mime, data) => post({ type: 'file', name, mime, data });
const canvasPng = (canvas, name) =>
  canvas.toBlob((blob) => {
    if (blob) blob.arrayBuffer().then((buf) => file(name, 'image/png', buf));
  }, 'image/png');

function stl(triangles) {
  const view = new DataView(new ArrayBuffer(84 + triangles.length * 50));
  view.setUint32(80, triangles.length, true);
  triangles.forEach((t, i) => {
    const [a, b, c] = t;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n) || 1;
    const at = 84 + i * 50;
    [n.map((x) => x / l), a, b, c].forEach((p, k) => p.forEach((x, j) => view.setFloat32(at + k * 12 + j * 4, x, true)));
  });
  return view.buffer;
}

const RUNNERS = {
  async p5(code) {
    // p5's friendly errors fetch their wording next to the page, then from a CDN; answer from the bundled copy instead.
    const { default: wording } = await import('../../node_modules/p5/translations/en/extracted.json');
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) => (String(input).endsWith(`${navigator.language}.json`) || String(input).includes('/translations/') ? Promise.resolve(new Response(JSON.stringify(wording), { headers: { 'content-type': 'application/json' } })) : realFetch(input, init));
    const { default: p5 } = await import('p5');
    window.p5 = p5;
    out.style.display = 'none'; // p5 adds its canvas to the page itself
    const script = document.createElement('script');
    script.textContent = code;
    document.body.append(script);
    new p5();
    exporter = (kind) => {
      const canvas = document.querySelector('canvas');
      if (kind === 'png' && canvas) canvasPng(canvas, 'sketch.png');
    };
    return 'Sketch running';
  },
  async paper(code) {
    const paper = (await import('paper')).default;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('resize', 'true');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    out.replaceChildren(canvas);
    paper.setup(canvas);
    // Sloppy-mode function so `with` can put paper's classes in scope, as PaperScript does.
    new Function('paper', `with (paper) {\n${code}\n}`)(paper);
    paper.view.update();
    exporter = (kind) => {
      if (kind === 'svg') file('drawing.svg', 'image/svg+xml', paper.project.exportSVG({ asString: true }));
      if (kind === 'png') canvasPng(canvas, 'drawing.png');
    };
    return 'Drawn';
  },
  async makerjs(code) {
    const makerjs = (await import('makerjs')).default;
    const model = new Function('makerjs', code)(makerjs);
    if (!model) throw new Error('Return a model, e.g. "return { models: { … } };"');
    out.innerHTML = makerjs.exporter.toSVG(model, { strokeWidth: '0.5mm', useSvgPathOnly: false });
    const m = makerjs.measure.modelExtents(model);
    exporter = (kind) => {
      if (kind === 'svg') file('drawing.svg', 'image/svg+xml', makerjs.exporter.toSVG(model));
      if (kind === 'dxf') file('drawing.dxf', 'application/dxf', makerjs.exporter.toDXF(model));
    };
    return m ? `${(m.high[0] - m.low[0]).toFixed(1)} × ${(m.high[1] - m.low[1]).toFixed(1)} ${model.units || 'units'}` : '';
  },
  async jscad(code) {
    const mod = await import('@jscad/modeling');
    const modeling = mod.default ?? mod;
    const names = Object.keys(modeling);
    let result = new Function(...names, code)(...names.map((n) => modeling[n]));
    result = (Array.isArray(result) ? result : [result]).flat(Infinity).filter(Boolean);
    const solids = result.filter((g) => modeling.geometries.geom3.isA(g));
    if (!solids.length) throw new Error('Return a 3D geometry (geom3), or a list of them.');
    const triangles = [];
    for (const g of solids)
      for (const poly of modeling.geometries.geom3.toPolygons(g)) {
        const v = poly.vertices;
        for (let i = 1; i + 1 < v.length; i++) triangles.push([v[0], v[i], v[i + 1]]);
      }
    const [THREE, { OrbitControls }] = await Promise.all([import('three'), import('three/examples/jsm/controls/OrbitControls.js')]);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(innerWidth, innerHeight);
    out.replaceChildren(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#f6f8fa');
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(triangles.flat(2), 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#f0883e', flatShading: true }));
    mesh.rotation.x = -Math.PI / 2;
    scene.add(mesh, new THREE.HemisphereLight(0xffffff, 0x666666, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(80, 120, 60);
    scene.add(sun);
    const box = new THREE.Box3().setFromObject(mesh);
    const size = box.getSize(new THREE.Vector3()).length() || 50;
    const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, size / 100, size * 20);
    camera.position.set(size, size * 0.8, size);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(box.getCenter(new THREE.Vector3()));
    const loop = () => {
      controls.update();
      renderer.render(scene, camera);
      requestAnimationFrame(loop);
    };
    loop();
    exporter = (kind) => {
      if (kind === 'stl') file('model.stl', 'model/stl', stl(triangles));
    };
    return `${triangles.length} triangles`;
  },
  async jsxgraph(code) {
    const JXG = (await import('jsxgraph')).default;
    const box = document.createElement('div');
    box.id = 'box';
    out.replaceChildren(box);
    const board = JXG.JSXGraph.initBoard('box', { boundingbox: [-6, 6, 6, -6], axis: true, showCopyright: false, showNavigation: true, keepAspectRatio: true });
    new Function('board', 'JXG', code)(board, JXG);
    exporter = (kind) => {
      if (kind === 'svg') file('board.svg', 'image/svg+xml', new XMLSerializer().serializeToString(board.renderer.svgRoot));
    };
    return 'Board ready';
  },
  async blockly(code) {
    out.innerHTML = '<p style="color:#57606a;padding:16px">Printed text appears below.</p>';
    window.alert = (text) => say(String(text));
    new Function(code)();
    say('— done —');
    return 'Finished';
  },
};

window.addEventListener('message', async (event) => {
  if (event.source !== parent) return;
  const m = event.data || {};
  if (m.type === 'export') return exporter(m.kind);
  if (m.type !== 'run' || !RUNNERS[m.lib]) return;
  try {
    const text = await RUNNERS[m.lib](m.code);
    post({ type: 'status', text: text || 'Running' });
  } catch (error) {
    say(error?.message ?? String(error), true);
    post({ type: 'status', text: 'Stopped with an error' });
  }
});

// Listening now: ask for the code, naming the run this frame was opened for.
post({ type: 'ready', token: location.search.slice(1) });
