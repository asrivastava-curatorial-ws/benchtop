/**
 * What Phaser Editor 3 asks its server for, answered from files that Benchtop sends into this page:
 * the list of files, reading, writing, moving and the sizes of pictures.  The editor's own server
 * is a program of its own that is not open; this one is written for Benchtop (MIT).
 */
(() => {
  /** path → { bytes, time, url } ; folders are kept by themselves, for the empty ones. */
  const files = new Map();
  const folders = new Set();
  let port = null;
  let clock = 1;
  let name = 'Game';
  const tell = (event, more) => port?.postMessage({ event, ...more });
  const enc = new TextEncoder();
  const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm', json: 'application/json', js: 'text/javascript', xml: 'text/xml', css: 'text/css', html: 'text/html' };
  const typeOf = (path) => TYPES[path.split('.').pop().toLowerCase()] ?? 'application/octet-stream';
  const clean = (path) => decodeURIComponent(path.split(/[?#]/)[0]).split('/').filter((p) => p && p !== '.').join('/');
  const above = (path) => path.split('/').slice(0, -1).join('/');

  function put(path, bytes) {
    const old = files.get(path);
    if (old) URL.revokeObjectURL(old.url);
    const f = { bytes, time: ++clock, url: URL.createObjectURL(new Blob([bytes], { type: typeOf(path) })) };
    files.set(path, f);
    for (let d = above(path); d; d = above(d)) folders.add(d);
    return f;
  }
  function drop(path) {
    const f = files.get(path);
    if (!f) return;
    URL.revokeObjectURL(f.url);
    files.delete(path);
  }
  const inside = (path, folder) => path === folder || path.startsWith(`${folder}/`);
  const leaf = (path) => {
    const f = files.get(path);
    return { name: path.split('/').pop(), isFile: true, modTime: f.time, size: f.bytes.length, children: [] };
  };
  function tree() {
    const root = { name, isFile: false, modTime: 0, size: 0, children: [] };
    const at = new Map([['', root]]);
    for (const d of [...folders].sort((a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : 1))) {
      const node = { name: d.split('/').pop(), isFile: false, modTime: 0, size: 0, children: [] };
      (at.get(above(d)) ?? root).children.push(node);
      at.set(d, node);
    }
    for (const p of [...files.keys()].sort()) (at.get(above(p)) ?? root).children.push(leaf(p));
    return root;
  }
  const hash = () => `${files.size}-${folders.size}-${clock}`;
  /** The project's own name stands in front of every path the editor names. */
  const own = (path) => {
    const parts = clean(path).split('/');
    return (parts[0] === name ? parts.slice(1) : parts).join('/');
  };

  const METHODS = {
    GetServerMode: () => ({ desktop: false, unlocked: true, externalEditorName: 'Benchtop' }),
    GetProjectConfig: () => ({ playUrl: '' }),
    GetNewVersionAvailable: () => ({ available: false }),
    GetProjectFilesHash: () => ({ hash: hash() }),
    GetProjectFiles: () => ({ hash: hash(), maxNumberOfFiles: 1e9, projectNumberOfFiles: files.size, rootFile: tree() }),
    CreateFolder: ({ path }) => {
      folders.add(own(path));
      return { modTime: ++clock };
    },
    SetFileString: ({ path, content }) => {
      const p = own(path);
      const f = put(p, enc.encode(content));
      tell('write', { path: p, contents: f.bytes });
      return { modTime: f.time, size: f.bytes.length };
    },
    DeleteFiles: ({ paths }) => {
      for (const path of paths.map(own)) {
        for (const p of [...files.keys()])
          if (inside(p, path)) {
            drop(p);
            tell('remove', { path: p });
          }
        for (const d of [...folders]) if (inside(d, path)) folders.delete(d);
      }
      clock++;
      return {};
    },
    RenameFile: ({ oldPath, newPath }) => move(own(oldPath), own(newPath)),
    MoveFiles: ({ movingPaths, movingToPath }) => {
      for (const p of movingPaths.map(own)) move(p, [own(movingToPath), p.split('/').pop()].filter(Boolean).join('/'));
      return {};
    },
    CopyFile: ({ fromPath, toPath }) => {
      const [from, to] = [own(fromPath), own(toPath)];
      for (const p of [...files.keys()])
        if (inside(p, from)) {
          const next = to + p.slice(from.length);
          tell('write', { path: next, contents: put(next, files.get(p).bytes.slice()).bytes });
        }
      if (files.has(to)) return { file: leaf(to) };
      folders.add(to);
      const find = (node, parts) => (parts.length ? find(node.children.find((c) => c.name === parts[0]), parts.slice(1)) : node);
      return { file: find(tree(), to.split('/')) };
    },
    GetImageSize: async ({ path }) => {
      const f = files.get(own(path));
      if (!f) return { error: 'There is no such picture.' };
      const image = new Image();
      image.src = f.url;
      await image.decode();
      return { width: image.naturalWidth, height: image.naturalHeight };
    },
    OpenBrowser: () => ({}),
    OpenFileManager: () => ({}),
    OpenVSCode: () => ({}),
  };
  function move(from, to) {
    for (const p of [...files.keys()])
      if (inside(p, from)) {
        const next = to + p.slice(from.length);
        const { bytes } = files.get(p);
        drop(p);
        put(next, bytes);
        tell('move', { path: p, to: next });
      }
    for (const d of [...folders])
      if (inside(d, from)) {
        folders.delete(d);
        folders.add(to + d.slice(from.length));
      }
    clock++;
    return {};
  }
  const answer = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

  const network = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url === 'api') {
      const { method, body } = JSON.parse(init.body);
      const known = METHODS[method];
      // The editor begins at once; its project comes a moment later.
      if (method.startsWith('GetProject')) await window.benchtopReady;
      try {
        return answer(known ? await known(body ?? {}) : { error: `${method} is not known here.` });
      } catch (e) {
        return answer({ error: String(e?.message ?? e) });
      }
    }
    if (url === 'upload') {
      const file = init.body.get('file');
      const path = [own(init.body.get('uploadTo')), file.name].filter(Boolean).join('/');
      const f = put(path, new Uint8Array(await file.arrayBuffer()));
      tell('write', { path, contents: f.bytes });
      return answer({ file: leaf(path) });
    }
    if (url.startsWith('/editor/product.json')) return network('product.json');
    const local = /^(?:\.\/)?(?:project|external)\/(.+)$/.exec(url);
    if (local) {
      const f = files.get(clean(local[1]));
      return f ? new Response(f.bytes, { headers: { 'Content-Type': typeOf(local[1]) } }) : new Response('', { status: 404 });
    }
    return network(input, init);
  };

  /* Files are named by addresses of the page itself. */
  const FilePath = colibri.core.io.FilePath;
  const address = function () {
    const path = clean(this.getProjectRelativeName());
    return files.get(path)?.url ?? `./project/${path}`;
  };
  FilePath.prototype.getUrl = address;
  FilePath.prototype.getExternalUrl = address;

  /* Playing happens in Benchtop's window, with its console, and pages open in the browser. */
  window.benchtopPlay = (scene) => tell('play', { scene: scene ?? '' });
  colibri.ui.controls.Controls.openUrlInNewPage = (url) => tell('link', { url });
  addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'F9') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      window.benchtopPlay('');
    },
    true,
  );

  let start = () => {};
  /** The editor begins when the files are here. */
  window.benchtopReady = new Promise((ok) => {
    start = ok;
  });
  addEventListener('message', (e) => {
    if (e.source !== parent || e.data !== 'phaser-editor-port' || port) return;
    clearInterval(calling);
    port = e.ports[0];
    port.onmessage = ({ data }) => {
      if (data.do === 'open') {
        name = data.name.replace(/[/\\]/g, ' ') || 'Game';
        for (const f of data.files) put(f.path, f.contents);
        start();
      } else if (data.do === 'write') {
        put(data.path, data.contents);
        refresh();
      } else if (data.do === 'remove') {
        drop(data.path);
        clock++;
        refresh();
      } else if (data.do === 'save') {
        const editors = colibri.Platform.getWorkbench().getEditors?.() ?? [];
        Promise.all(editors.filter((x) => x.isDirty()).map((x) => x.save())).then(() => tell('saved', {}));
      }
    };
    port.start();
  });
  let soon = 0;
  /** What changed outside is read again, as after a change of windows. */
  function refresh() {
    clearTimeout(soon);
    soon = setTimeout(() => colibri.Platform.getWorkbench().eventWindowFocused.fire(), 150);
  }
  // Until somebody answers.
  const calling = setInterval(() => parent.postMessage('phaser-editor-ready', '*'), 250);
  parent.postMessage('phaser-editor-ready', '*');
})();
