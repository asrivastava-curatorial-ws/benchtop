/**
 * Runs a Phaser game from files that Benchtop sends into this frame (MIT, Benchtop).  Nothing is
 * fetched: every address the game names is looked up among those files.  The same program, with the
 * files inside it, is what a game exported as one page consists of.
 */
(() => {
  let tell = () => {};
  const urls = new Map();
  const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm', json: 'application/json', js: 'text/javascript', xml: 'text/xml', css: 'text/css', html: 'text/html', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf' };
  const typeOf = (path) => TYPES[path.split('.').pop().toLowerCase()] ?? 'application/octet-stream';
  /** a/./b/../c?x=1 → a/c */
  function tidy(path) {
    const out = [];
    for (const p of path.split(/[?#]/)[0].split('/')) {
      if (p === '..') out.pop();
      else if (p && p !== '.') out.push(p);
    }
    return decodeURIComponent(out.join('/'));
  }
  function local(url) {
    if (typeof url !== 'string' || /^(?:blob|data):/i.test(url)) return url;
    const here = location.href.replace(/[^/]*(?:[?#].*)?$/, '');
    const path = url.startsWith(here) ? url.slice(here.length) : url;
    if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(path)) return url;
    return urls.get(tidy(path)) ?? url;
  }

  /* ------------------------------------------------------- what a page asks for by address -- */
  const fetching = window.fetch;
  window.fetch = (input, init) => fetching(typeof input === 'string' ? local(input) : input, init);
  const opening = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    return opening.call(this, method, local(String(url)), ...rest);
  };
  for (const [kind, name] of [
    [HTMLImageElement, 'src'],
    [HTMLMediaElement, 'src'],
    [HTMLScriptElement, 'src'],
    [HTMLSourceElement, 'src'],
    [HTMLLinkElement, 'href'],
  ]) {
    const was = Object.getOwnPropertyDescriptor(kind.prototype, name);
    Object.defineProperty(kind.prototype, name, {
      ...was,
      set(v) {
        was.set.call(this, local(String(v)));
      },
    });
  }

  /* ------------------------------------------------------------------------- the console -- */
  const names = new Map();
  /** Addresses of modules as the names of their files. */
  const named = (text) => String(text).replace(/blob:[^\s)'"]+?(?=:\d|[\s)'"]|$)/g, (u) => names.get(u) ?? u);
  function shown(v, depth = 0) {
    if (typeof v === 'string') return depth ? JSON.stringify(v) : v;
    if (v instanceof Error) {
      // The way through Phaser's own code leads nobody to the mistake.
      const way = named((v.stack ?? '').replace(`${v.name}: ${v.message}`, '')).split('\n').filter((l) => l.trim() && !/phaser\.min\.js|player\.(?:js|html)/.test(l));
      return [`${v.name}: ${v.message}`, ...way.slice(0, 8)].join('\n');
    }
    if (typeof v === 'function') return `function ${v.name || ''}`;
    if (v === null || typeof v !== 'object') return String(v);
    if (depth > 1) return Array.isArray(v) ? `[${v.length}]` : `{${v.constructor?.name ?? 'Object'}}`;
    try {
      if (Array.isArray(v)) return `[${v.slice(0, 50).map((x) => shown(x, depth + 1)).join(', ')}${v.length > 50 ? ', …' : ''}]`;
      const own = Object.entries(v).slice(0, 30);
      const kind = v.constructor?.name;
      return `${kind && kind !== 'Object' ? `${kind} ` : ''}{ ${own.map(([k, x]) => `${k}: ${shown(x, depth + 1)}`).join(', ')} }`;
    } catch {
      return '{…}';
    }
  }
  const place = (text) => {
    const m = /(?:^|[\s(@])([^\s()@]+\.(?:[cm]?[jt]sx?)):(\d+)(?::(\d+))?/.exec(text);
    return m && !m[1].includes('phaser') ? { file: m[1], line: Number(m[2]), col: Number(m[3] ?? 1) } : {};
  };
  function listen() {
    for (const kind of ['log', 'info', 'warn', 'error', 'debug']) {
      const was = console[kind].bind(console);
      console[kind] = (...all) => {
        was(...all);
        // Phaser greets each time; which version it is stands in the studio already.
        if (/^(?:\s*%c\s*)+Phaser v\d/.test(String(all[0]))) return;
        // Of texts with colours only the text is taken.
        const said = typeof all[0] === 'string' && all[0].includes('%c') ? [all[0].replace(/%c/g, '').trim()] : all;
        tell({ event: 'console', kind, text: said.map((v) => shown(v)).join(' ').slice(0, 20000) });
      };
    }
    addEventListener('error', (e) => {
      if (!e.message && !e.error) return;
      const text = e.error ? shown(e.error) : named(e.message);
      const at = e.filename && names.has(e.filename) ? { file: names.get(e.filename), line: e.lineno, col: e.colno } : place(text);
      tell({ event: 'console', kind: 'error', text, ...at });
    });
    addEventListener('unhandledrejection', (e) => {
      const text = shown(e.reason);
      tell({ event: 'console', kind: 'error', text, ...place(text) });
    });
  }

  /** The page of a game has no storage of its own: Benchtop keeps what it writes. */
  function storage(kept, tellIt) {
    const m = new Map(Object.entries(kept ?? {}));
    let soon = 0;
    const changed = () => {
      clearTimeout(soon);
      soon = setTimeout(() => tellIt(Object.fromEntries(m)), 200);
    };
    const own = {
      getItem: (k) => m.get(String(k)) ?? null,
      setItem(k, v) {
        m.set(String(k), String(v));
        changed();
      },
      removeItem(k) {
        m.delete(String(k));
        changed();
      },
      clear() {
        m.clear();
        changed();
      },
      key: (i) => [...m.keys()][i] ?? null,
      get length() {
        return m.size;
      },
    };
    return new Proxy(own, {
      get: (t, k) => (k in t ? t[k] : m.get(String(k))),
      set(_, k, v) {
        own.setItem(k, v);
        return true;
      },
      deleteProperty(_, k) {
        own.removeItem(k);
        return true;
      },
    });
  }

  const script = (fill) =>
    new Promise((ok, no) => {
      const s = document.createElement('script');
      fill(s);
      s.onload = ok;
      s.onerror = () => no(new Error('A script of the game cannot be loaded.'));
      document.head.append(s);
      if (!s.src) ok();
    });
  const blob = (contents, type) => URL.createObjectURL(new Blob([contents], { type }));

  async function start(game) {
    for (const f of game.files) urls.set(f.path, blob(f.contents, typeOf(f.path)));
    if (game.storage) for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { configurable: true, value: storage(name === 'localStorage' ? game.storage : {}, (data) => name === 'localStorage' && tell({ event: 'storage', data })) });
    if (game.css) {
      const style = document.createElement('style');
      style.textContent = game.css.replace(/url\((['"]?)([^)'"]+)\1\)/g, (_, q, u) => `url(${q}${local(u)}${q})`);
      document.head.append(style);
    }
    if (game.body) document.body.innerHTML = game.body;
    const imports = {};
    for (const m of game.modules) {
      const url = blob(m.code, 'text/javascript');
      names.set(url, m.path);
      imports[`game/${m.path}`] = url;
    }
    const map = document.createElement('script');
    map.type = 'importmap';
    map.textContent = JSON.stringify({ imports });
    document.head.append(map);
    if (game.phaser) {
      const url = blob(game.phaser, 'text/javascript');
      names.set(url, 'phaser.min.js');
      await script((s) => {
        s.src = url;
      });
    }
    if (window.Phaser?.Loader) {
      // Phaser asks for its files in ways of its own, so their addresses are changed before it does.
      const loader = Phaser.Loader.LoaderPlugin.prototype;
      const add = loader.addFile;
      const asked = (base, url) => {
        if (/^(?:blob:|data:)/i.test(url)) return url;
        const found = local(base + url);
        if (found !== base + url) return found;
        console.error(/^(?:[a-z][a-z\d+.-]*:)?\/\//i.test(base + url) ? `${base}${url} is on the network, and a game runs without it here: add the file to the game.` : `There is no file ${tidy(base + url)} in the game.`);
        return url;
      };
      loader.addFile = function (file) {
        for (const f of Array.isArray(file) ? file : [file]) {
          if (typeof f?.url === 'string') f.url = asked(this.baseURL ?? '', f.url);
          else if (typeof f?.url?.url === 'string') f.url.url = asked(this.baseURL ?? '', f.url.url);
        }
        return add.call(this, file);
      };
    }
    // The outlines physics works with, for finding out why things do not meet.
    if (game.shapes)
      for (const kind of [window.Phaser?.Physics?.Arcade?.ArcadePhysics, window.Phaser?.Physics?.Matter?.MatterPhysics]) {
        const was = kind?.prototype.getConfig;
        if (was)
          kind.prototype.getConfig = function () {
            return { ...was.call(this), debug: true };
          };
      }
    for (const s of game.scripts) {
      if (s.module) await import(`game/${s.path}`);
      else {
        const url = blob(s.code, 'text/javascript');
        names.set(url, s.path);
        await script((e) => {
          e.src = url;
        });
      }
    }
    tell({ event: 'started' });
  }

  if (window.GAME) {
    // One page with everything in it.
    const bytes = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
    addEventListener('DOMContentLoaded', () => start({ ...window.GAME, storage: null, files: window.GAME.files.map((f) => ({ path: f.path, contents: bytes(f.contents) })) }));
    return;
  }
  addEventListener('message', function hello(e) {
    if (e.source !== parent || e.data !== 'game-port') return;
    removeEventListener('message', hello);
    clearInterval(calling);
    const port = e.ports[0];
    tell = (m) => port.postMessage(m);
    listen();
    port.onmessage = ({ data }) => {
      if (data.do === 'start')
        start(data.game).catch((error) => {
          const text = shown(error);
          tell({ event: 'console', kind: 'error', text, ...place(text) });
        });
    };
  });
  // The keys of the studio work while the game has the focus.
  addEventListener('keydown', (e) => {
    if (e.key === 'F9') {
      e.preventDefault();
      tell({ event: 'again' });
    }
  });
  // Until somebody answers.
  const calling = setInterval(() => parent.postMessage('game-ready', '*'), 250);
  parent.postMessage('game-ready', '*');
})();
