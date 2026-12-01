// The playground shell: library and example pickers, the editor (or Blockly), and the output frame.
import { LIBRARIES } from './examples.js';

const $ = (id) => document.getElementById(id);
const libSelect = $('lib');
const exampleSelect = $('example');
const code = $('code');
const stage = $('stage');
const log = $('log');
const status = $('status');
const exportsBox = $('exports');
let workspace = null;
let Blockly = null;
let javascriptGenerator = null;

const store = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* storage may be unavailable */
    }
  },
};

const initial = new URLSearchParams(location.search).get('lib') || store.get('playground:lib') || 'p5';
for (const [id, lib] of Object.entries(LIBRARIES)) libSelect.append(new Option(lib.name, id));
libSelect.value = LIBRARIES[initial] ? initial : 'p5';

function write(text, error = false) {
  const line = document.createElement('div');
  line.textContent = text;
  if (error) line.className = 'error';
  log.append(line);
  log.scrollTop = log.scrollHeight;
}

async function ensureBlockly() {
  if (workspace) return;
  Blockly = await import('blockly');
  ({ javascriptGenerator } = await import('blockly/javascript'));
  const category = (name, colour, types) => ({ kind: 'category', name, colour, contents: types.map((type) => ({ kind: 'block', type })) });
  workspace = Blockly.inject($('blockly'), {
    // Icons and cursors from the bundled copy, not static.blockly.com; no sounds.
    media: './media/',
    sounds: false,
    theme: Blockly.Themes.Classic,
    toolbox: {
      kind: 'categoryToolbox',
      contents: [
        category('Logic', '210', ['controls_if', 'logic_compare', 'logic_operation', 'logic_negate', 'logic_boolean']),
        category('Loops', '120', ['controls_repeat_ext', 'controls_whileUntil', 'controls_for', 'controls_forEach', 'controls_flow_statements']),
        category('Math', '230', ['math_number', 'math_arithmetic', 'math_single', 'math_round', 'math_modulo', 'math_random_int']),
        category('Text', '160', ['text', 'text_join', 'text_length', 'text_print', 'text_prompt_ext']),
        category('Lists', '260', ['lists_create_with', 'lists_length', 'lists_getIndex', 'lists_setIndex']),
        { kind: 'category', name: 'Variables', colour: '330', custom: 'VARIABLE' },
        { kind: 'category', name: 'Functions', colour: '290', custom: 'PROCEDURE' },
      ],
    },
  });
  workspace.addChangeListener(() => store.set('playground:blockly', Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(workspace))));
}

function loadExample(name) {
  const lib = LIBRARIES[libSelect.value];
  const text = lib.examples[name];
  if (lib.blocks) {
    workspace.clear();
    Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(text), workspace);
  } else code.value = text;
}

async function chooseLibrary() {
  const id = libSelect.value;
  const lib = LIBRARIES[id];
  store.set('playground:lib', id);
  exampleSelect.replaceChildren(...Object.keys(lib.examples).map((name) => new Option(name, name)));
  $('blockly').hidden = !lib.blocks;
  code.hidden = !!lib.blocks;
  exportsBox.replaceChildren(
    ...lib.exports.map((kind) => {
      const b = document.createElement('button');
      b.textContent = `Save ${kind.toUpperCase()}`;
      b.onclick = () => stage.contentWindow.postMessage({ type: 'export', kind }, '*');
      return b;
    }),
  );
  if (lib.blocks) {
    await ensureBlockly();
    Blockly.svgResize(workspace);
    const saved = store.get('playground:blockly');
    if (saved) {
      workspace.clear();
      Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(saved), workspace);
    } else loadExample(exampleSelect.value);
  } else code.value = store.get(`playground:code:${id}`) || lib.examples[exampleSelect.value];
  run();
}

function source() {
  const lib = LIBRARIES[libSelect.value];
  if (lib.blocks) return javascriptGenerator.workspaceToCode(workspace);
  store.set(`playground:code:${libSelect.value}`, code.value);
  return code.value;
}

// The run waiting for its output frame.  The frame says when it is listening (WebKit fires the
// frame's load event before a module script has run, so load is too early), naming the run it
// was opened for, so an old frame's answer cannot take it.
let pending = null;

function run() {
  log.replaceChildren();
  status.textContent = 'Running…';
  const token = String(Date.now()) + Math.random().toString(36).slice(2);
  pending = { token, message: { type: 'run', lib: libSelect.value, code: source() } };
  stage.src = `./run.html?${token}`;
}

window.addEventListener('message', (event) => {
  if (event.source !== stage.contentWindow) return;
  const m = event.data || {};
  if (m.type === 'ready') {
    if (pending && m.token === pending.token) {
      stage.contentWindow.postMessage(pending.message, '*');
      pending = null;
    }
    return;
  }
  if (m.type === 'log') write(String(m.text), !!m.error);
  if (m.type === 'status') status.textContent = String(m.text);
  if (m.type === 'file') {
    const url = URL.createObjectURL(new Blob([m.data], { type: m.mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = m.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
});

libSelect.onchange = () => void chooseLibrary();
exampleSelect.onchange = () => {
  loadExample(exampleSelect.value);
  run();
};
$('run').onclick = run;
code.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    run();
  } else if (e.key === 'Tab') {
    e.preventDefault();
    const { selectionStart: a, selectionEnd: b } = code;
    code.setRangeText('  ', a, b, 'end');
  }
});
void chooseLibrary();
