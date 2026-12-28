/*
 * The page in which DOS programs run.  It holds js-dos's emulators (DOSBox and DOSBox-X as WebAssembly, GPL-2.0) and
 * nothing of Benchtop: the app starts it in a frame and speaks to it with messages, as with any other program.
 * This file may be used under the MIT licence or under the GPL, version 2 or later, as you like.
 */

(() => {
  const screen = document.getElementById('screen');
  const stage = document.getElementById('stage');
  const paint = screen.getContext('2d', { alpha: false });
  let port = null;
  let ci = null;
  let image = null;
  let look = { smooth: false, aspect: true, lock: false };
  let sound = null;
  let muted = false;
  let paused = false;

  /* The keys, as the emulators number them. */
  const KEYS = {
    Space: 32,
    Quote: 39,
    Comma: 44,
    Minus: 45,
    Period: 46,
    Slash: 47,
    Semicolon: 59,
    Equal: 61,
    BracketLeft: 91,
    Backslash: 92,
    IntlBackslash: 92,
    BracketRight: 93,
    Backquote: 96,
    Escape: 256,
    Enter: 257,
    Tab: 258,
    Backspace: 259,
    Insert: 260,
    Delete: 261,
    ArrowRight: 262,
    ArrowLeft: 263,
    ArrowDown: 264,
    ArrowUp: 265,
    PageUp: 266,
    PageDown: 267,
    Home: 268,
    End: 269,
    CapsLock: 280,
    ScrollLock: 281,
    NumLock: 282,
    PrintScreen: 283,
    Pause: 284,
    NumpadDecimal: 330,
    NumpadDivide: 331,
    NumpadMultiply: 332,
    NumpadSubtract: 333,
    NumpadAdd: 334,
    NumpadEnter: 335,
    ShiftLeft: 340,
    ControlLeft: 341,
    AltLeft: 342,
    ShiftRight: 344,
    ControlRight: 345,
    AltRight: 346,
  };
  for (let i = 0; i < 10; i++) {
    KEYS[`Digit${i}`] = 48 + i;
    KEYS[`Numpad${i}`] = 320 + i;
  }
  for (let i = 0; i < 26; i++) KEYS[`Key${String.fromCharCode(65 + i)}`] = 65 + i;
  for (let i = 1; i <= 12; i++) KEYS[`F${i}`] = 289 + i;
  /* Characters on an American keyboard, for text that is typed in from the clipboard. */
  const PLAIN = "`1234567890-=[]\\;',./ ";
  const PLAIN_KEYS = [
    'Backquote',
    'Digit1',
    'Digit2',
    'Digit3',
    'Digit4',
    'Digit5',
    'Digit6',
    'Digit7',
    'Digit8',
    'Digit9',
    'Digit0',
    'Minus',
    'Equal',
    'BracketLeft',
    'BracketRight',
    'Backslash',
    'Semicolon',
    'Quote',
    'Comma',
    'Period',
    'Slash',
    'Space',
  ];
  const SHIFTED = '~!@#$%^&*()_+{}|:"<>?';

  const tell = (event, more) => port?.postMessage({ event, ...more });

  function place() {
    const [w, h] = [stage.clientWidth, stage.clientHeight];
    const ratio = look.aspect ? 4 / 3 : screen.width / Math.max(1, screen.height);
    const wide = Math.min(w, h * ratio);
    screen.style.width = `${wide}px`;
    screen.style.height = `${wide / ratio}px`;
    // In a small window whole rows of dots would be left out: there it is softened anyway.
    screen.classList.toggle('smooth', look.smooth || wide * devicePixelRatio < screen.width * 1.5);
  }
  new ResizeObserver(place).observe(stage);

  function sized(w, h) {
    if (!w || !h || (screen.width === w && screen.height === h && image)) return;
    screen.width = w;
    screen.height = h;
    image = new ImageData(w, h);
    place();
    tell('size', { width: w, height: h });
  }
  function drawn(rgb, rgba) {
    const from = rgb ?? rgba;
    if (!from || !image) return;
    const to = image.data;
    const step = from.length >= to.length ? 4 : 3;
    for (let i = 0, j = 0; i < to.length; i += 4, j += step) {
      to[i] = from[j];
      to[i + 1] = from[j + 1];
      to[i + 2] = from[j + 2];
      to[i + 3] = 255;
    }
    paint.putImageData(image, 0, 0);
  }

  async function startSound(frequency) {
    if (!frequency) return;
    const context = new AudioContext({ latencyHint: 'interactive' });
    const gain = context.createGain();
    gain.gain.value = muted ? 0 : 1;
    gain.connect(context.destination);
    let push;
    try {
      await context.audioWorklet.addModule('sound.js');
      const node = new AudioWorkletNode(context, 'dos-sound', { numberOfInputs: 0, outputChannelCount: [1] });
      node.port.postMessage(frequency);
      node.connect(gain);
      push = (s) => node.port.postMessage(s);
    } catch {
      /* Web views without worklets: pieces are played one after another. */
      let next = 0;
      push = (s) => {
        const b = context.createBuffer(1, s.length, frequency);
        b.getChannelData(0).set(s);
        const node = context.createBufferSource();
        node.buffer = b;
        node.connect(gain);
        next = Math.max(next, context.currentTime + 0.05);
        if (next > context.currentTime + 0.4) return;
        node.start(next);
        next += b.duration;
      };
    }
    sound = { context, gain, push };
    wake();
  }
  const wake = () => sound?.context.state === 'suspended' && sound.context.resume().catch(() => undefined);

  const doing = {
    async start({ engine, conf, files, bundle }, again = 0) {
      if (ci) await doing.stop({});
      const { emulators } = window;
      emulators.pathPrefix = './';
      emulators.pathSuffix = '';
      const given = [];
      // What is given is gone afterwards; for a second try there has to be a copy, unless it is very large.
      const size = (bundle?.length ?? 0) + (files ?? []).reduce((n, f) => n + f.contents.length, 0);
      const twice = engine === 'dosbox-x' && again < 3 && size < 3e8;
      const keep = (b) => (twice ? b.slice() : b);
      if (bundle) given.push(keep(bundle));
      if (conf) given.push({ dosboxConf: conf, jsdosConf: { version: 'js-dos-v8' } });
      for (const f of files ?? []) given.push({ path: f.path, contents: keep(f.contents) });
      const options = { onExtractProgress: (_i, file, done, total) => tell('unpack', { file, done, total }) };
      ci = await (engine === 'dosbox-x' ? emulators.dosboxXWorker(given, options) : emulators.dosboxWorker(given, options));
      const own = ci;
      const ev = own.events();
      image = null;
      sized(own.width(), own.height());
      ev.onFrameSize(sized);
      ev.onFrame(drawn);
      ev.onStdout((text) => tell('out', { text }));
      const began = performance.now();
      ev.onMessage((kind, ...rest) => {
        if (kind !== 'error' && kind !== 'warn') return;
        const text = rest.map(String).join(' ').slice(0, 600);
        if (ci !== own || !/RuntimeError|\bunreachable\b|out of bounds/.test(text)) return tell('said', { kind, text });
        // The emulator itself has broken down. DOSBox-X sometimes does while it starts: then a second try helps.
        ci = null;
        if (twice && performance.now() - began < 8000) {
          void sound?.context.close().catch(() => undefined);
          sound = null;
          doing.start({ engine, conf, files, bundle }, again + 1).catch((e) => tell('said', { kind, text: String(e?.message ?? e) }));
          return;
        }
        tell('said', { kind, text: `The emulator has broken down: ${text}` });
        tell('exit', {});
      });
      ev.onSoundPush((samples) => sound?.push(samples));
      ev.onExit(() => {
        if (ci === own) ci = null;
        tell('exit', {});
      });
      paused = false;
      startSound(own.soundFrequency()).catch(() => undefined);
      return { width: own.width(), height: own.height() };
    },
    async stop() {
      const own = ci;
      ci = null;
      release();
      await sound?.context.close().catch(() => undefined);
      sound = null;
      if (own) await Promise.race([own.exit(), new Promise((ok) => setTimeout(ok, 1500))]);
    },
    pause: () => {
      paused = true;
      ci?.pause();
    },
    resume: () => {
      paused = false;
      ci?.resume();
    },
    mute: ({ on }) => {
      muted = on;
      if (sound) sound.gain.gain.value = on ? 0 : 1;
    },
    look: ({ to }) => {
      look = { ...look, ...to };
      if (!look.lock && document.pointerLockElement) document.exitPointerLock();
      place();
    },
    tree: () => ci?.fsTree() ?? null,
    read: ({ path }) => ci.fsReadFile(path),
    write: ({ path, contents }) => ci.fsWriteFile(path, contents),
    remove: ({ path }) => ci.fsDeleteFile(path),
    changes: () => ci?.persist(true) ?? null,
    program: () => ci?.getRunningProgram() ?? '',
    signal: ({ name }) => ci?.sendBackendEvent({ type: 'wc-trigger-event', event: name }),
    key: ({ code, down }) => KEYS[code] && ci?.sendKeyEvent(KEYS[code], down),
    async type({ text }) {
      for (const c of text.replace(/\r\n?/g, '\n')) {
        if (!ci) return;
        const at = PLAIN.indexOf(c);
        const over = SHIFTED.indexOf(c);
        const code = c === '\n' ? 'Enter' : c === '\t' ? 'Tab' : /[a-z]/i.test(c) ? `Key${c.toUpperCase()}` : at >= 0 ? PLAIN_KEYS[at] : over >= 0 ? PLAIN_KEYS[over] : '';
        if (!code) continue;
        const shift = over >= 0 || /[A-Z]/.test(c);
        if (shift) ci.sendKeyEvent(340, true);
        ci.sendKeyEvent(KEYS[code], true);
        await new Promise((ok) => setTimeout(ok, 12));
        ci.sendKeyEvent(KEYS[code], false);
        if (shift) ci.sendKeyEvent(340, false);
        await new Promise((ok) => setTimeout(ok, 12));
      }
    },
    picture: () => new Promise((ok, no) => screen.toBlob((b) => (b ? b.arrayBuffer().then((a) => ok(new Uint8Array(a)), no) : no(new Error('There is no picture yet.'))), 'image/png')),
    focus: () => screen.focus(),
  };

  /* -------------------------------------------------------------- keys and mouse -- */

  const held = new Set();
  function release() {
    for (const k of held) ci?.sendKeyEvent(k, false);
    held.clear();
  }
  addEventListener('keydown', (e) => {
    wake();
    if (e.code === 'F10' && e.ctrlKey) {
      e.preventDefault();
      release();
      if (document.pointerLockElement) document.exitPointerLock();
      tell('leave', {});
      return;
    }
    const k = KEYS[e.code];
    if (!k || !ci) return;
    e.preventDefault();
    if (e.repeat) return;
    held.add(k);
    ci.sendKeyEvent(k, true);
  });
  addEventListener('keyup', (e) => {
    const k = KEYS[e.code];
    if (!k || !ci) return;
    e.preventDefault();
    held.delete(k);
    ci.sendKeyEvent(k, false);
  });
  addEventListener('blur', release);

  const at = (e) => {
    const r = screen.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const button = (e) => (e.button === 2 ? 1 : e.button === 1 ? 2 : 0);
  screen.addEventListener('pointerdown', (e) => {
    wake();
    screen.focus();
    if (!ci || paused) return;
    if (look.lock && document.pointerLockElement !== screen) screen.requestPointerLock?.();
    if (document.pointerLockElement !== screen) ci.sendMouseMotion(...at(e));
    ci.sendMouseButton(button(e), true);
    if (document.pointerLockElement !== screen) screen.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  screen.addEventListener('pointerup', (e) => ci?.sendMouseButton(button(e), false));
  screen.addEventListener('pointermove', (e) => {
    if (!ci || paused) return;
    if (document.pointerLockElement === screen) ci.sendMouseRelativeMotion(e.movementX, e.movementY);
    else ci.sendMouseMotion(...at(e));
  });
  screen.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('pointerlockchange', () => {
    const on = document.pointerLockElement === screen;
    screen.classList.toggle('locked', on);
    tell('lock', { on });
  });

  /* -------------------------------------------------------------------- messages -- */

  addEventListener('message', (e) => {
    if (e.source !== parent || e.data !== 'dos-port' || !e.ports[0]) return;
    port = e.ports[0];
    port.onmessage = async ({ data }) => {
      try {
        const f = doing[data.do];
        if (!f) throw new Error('unknown');
        const value = await f(data);
        port.postMessage({ n: data.n, value }, value instanceof Uint8Array && value.byteLength === value.buffer.byteLength ? [value.buffer] : []);
      } catch (error) {
        port.postMessage({ n: data.n, error: String(error?.message ?? error) });
      }
    };
    tell('ready', {});
  });
  parent.postMessage('dos-ready', '*');
})();
