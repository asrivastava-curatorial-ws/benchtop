// Benchtop: Graphite reads its list of fonts from api.graphite.art and the fonts themselves, and
// their previews in the font menu, from Google Fonts.  Offline, the fonts bundled beside the
// editor are used instead: fonts/font-list.json lists them, each at an address on a host that
// cannot exist (.invalid; the editor takes only absolute addresses for font files and turns
// http:// into https://), and this maps those addresses back to this folder.
(() => {
  const network = window.fetch.bind(window);
  const FONT_LIST = 'https://api.graphite.art/font-list';
  const FONTS = 'https://fonts.benchtop.invalid/'; // as in vendor/graphite/build.mjs
  const local = (path) => new URL(path, document.baseURI);
  let catalog = [];

  // Graphite keeps its documents and resources in the origin-private file system.  WebKitGTK
  // (Benchtop on Linux) can list and read such files but has no way to write them, and older
  // web views have none at all; there, the same calls are answered from IndexedDB instead.
  const native = navigator.storage?.getDirectory && typeof globalThis.FileSystemFileHandle?.prototype?.createWritable === 'function';
  if (!native) installFileSystem();
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
    if (url === FONT_LIST) {
      // The real file's response, so the editor sees a real address for it.
      const response = await network(local('fonts/font-list.json'));
      catalog = (await response.clone().json()).items;
      return response;
    }
    if (url?.startsWith(FONTS)) return network(local(url.slice(FONTS.length)));
    return network(input, init);
  };

  // The font menu shows each family in its own face from a Google Fonts stylesheet; this gives
  // it a stylesheet for the bundled file instead (an empty one for a family not bundled).
  window.benchtopFontPreview = (href) => {
    const spec = /[?&]family=([^&:]+):(ital,)?wght@(\d+)/.exec(href ?? '');
    const family = spec && catalog.find((item) => item.family === decodeURIComponent(spec[1].replace(/\+/g, ' ')));
    if (!family) return 'data:text/css,';
    const italic = Boolean(spec[2]);
    const weight = Number(spec[3]);
    const variant = weight === 400 ? (italic ? 'italic' : 'regular') : `${weight}${italic ? 'italic' : ''}`;
    const address = family.files[variant] ?? family.files.regular ?? Object.values(family.files)[0];
    const css = `@font-face{font-family:${JSON.stringify(family.family)};font-style:${italic ? 'italic' : 'normal'};font-weight:${weight};src:url(${JSON.stringify(local(address.slice(FONTS.length)).href)})}`;
    return `data:text/css,${encodeURIComponent(css)}`;
  };

  /** A small origin-private file system kept in IndexedDB: the calls Graphite makes. */
  function installFileSystem() {
    const DB = 'benchtop-graphite-files';
    let opening = null;
    const db = () => {
      opening ??= new Promise((resolve, reject) => {
        const request = indexedDB.open(DB, 1);
        request.onupgradeneeded = () => request.result.createObjectStore('entries');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return opening;
    };
    const run = async (mode, work) => {
      const store = (await db()).transaction('entries', mode).objectStore('entries');
      return new Promise((resolve, reject) => {
        const request = work(store);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    };
    const read = (path) => run('readonly', (store) => store.get(path));
    const write = (path, entry) => run('readwrite', (store) => store.put(entry, path));
    const under = (path) => IDBKeyRange.bound(`${path === '/' ? '' : path}/`, `${path === '/' ? '' : path}/￿`);
    const fail = (name, message) => new DOMException(message, name);
    const join = (dir, name) => {
      if (!name || name === '.' || name === '..' || name.includes('/')) throw new TypeError(`"${name}" is not a valid name.`);
      return `${dir === '/' ? '' : dir}/${name}`;
    };
    // Each handle is an instance of the web view's own class where it has one, so code that
    // checks the kind of object it got back still works.
    const ensure = (name) => {
      if (typeof globalThis[name] !== 'function') globalThis[name] = class {};
      return globalThis[name].prototype;
    };
    const DirectoryProto = ensure('FileSystemDirectoryHandle');
    const FileProto = ensure('FileSystemFileHandle');
    const WritableProto = ensure('FileSystemWritableFileStream');
    const bytesOf = async (data) => {
      if (typeof data === 'string') return new TextEncoder().encode(data);
      if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
      if (data instanceof ArrayBuffer) return new Uint8Array(data);
      if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      throw new TypeError('Cannot write that kind of data.');
    };
    const own = (proto, fields) => {
      const object = Object.create(proto);
      for (const [key, value] of Object.entries(fields)) Object.defineProperty(object, key, { value, enumerable: true, configurable: true, writable: true });
      return object;
    };
    const common = (path, kind) => ({
      kind,
      name: path === '/' ? '' : path.slice(path.lastIndexOf('/') + 1),
      isSameEntry: async (other) => other?.__path === path,
      queryPermission: async () => 'granted',
      requestPermission: async () => 'granted',
      __path: path,
    });
    const fileHandle = (path) =>
      own(FileProto, {
        ...common(path, 'file'),
        getFile: async () => {
          const entry = await read(path);
          if (!entry || entry.kind !== 'file') throw fail('NotFoundError', 'The file is gone.');
          return new File([entry.data], path.slice(path.lastIndexOf('/') + 1), { lastModified: entry.modified });
        },
        createWritable: async (options) => {
          const entry = await read(path);
          if (!entry || entry.kind !== 'file') throw fail('NotFoundError', 'The file is gone.');
          let data = options?.keepExistingData ? new Uint8Array(entry.data) : new Uint8Array(0);
          let position = 0;
          let closed = false;
          const put = async (chunk, at) => {
            const bytes = await bytesOf(chunk);
            const start = at ?? position;
            if (start + bytes.length > data.length) {
              const grown = new Uint8Array(start + bytes.length);
              grown.set(data);
              data = grown;
            }
            data.set(bytes, start);
            position = start + bytes.length;
          };
          const truncate = (size) => {
            const next = new Uint8Array(size);
            next.set(data.subarray(0, Math.min(size, data.length)));
            data = next;
            position = Math.min(position, size);
          };
          const isParams = (chunk) => chunk !== null && typeof chunk === 'object' && 'type' in chunk && !(chunk instanceof Blob) && !ArrayBuffer.isView(chunk) && !(chunk instanceof ArrayBuffer);
          return own(WritableProto, {
            write: async (chunk) => {
              if (closed) throw new TypeError('The file is already closed.');
              if (!isParams(chunk)) return put(chunk);
              if (chunk.type === 'seek') position = chunk.position;
              else if (chunk.type === 'truncate') truncate(chunk.size);
              else await put(chunk.data, chunk.position ?? undefined);
            },
            seek: async (to) => {
              position = to;
            },
            truncate: async (size) => truncate(size),
            close: async () => {
              if (closed) return;
              closed = true;
              await write(path, { kind: 'file', data: data.slice().buffer, modified: Date.now() });
            },
            abort: async () => {
              closed = true;
            },
          });
        },
      });
    const directoryHandle = (path) => {
      const child = async (name, options, kind) => {
        const target = join(path, name);
        const entry = await read(target);
        if (entry) {
          if (entry.kind !== kind) throw fail('TypeMismatchError', `"${name}" is a ${entry.kind}.`);
        } else {
          if (!options?.create) throw fail('NotFoundError', `"${name}" was not found.`);
          await write(target, kind === 'file' ? { kind, data: new ArrayBuffer(0), modified: Date.now() } : { kind, modified: Date.now() });
        }
        return kind === 'file' ? fileHandle(target) : directoryHandle(target);
      };
      const children = async () => {
        const keys = await run('readonly', (store) => store.getAllKeys(under(path)));
        const prefix = `${path === '/' ? '' : path}/`;
        const direct = keys.filter((key) => !key.slice(prefix.length).includes('/'));
        const out = [];
        for (const key of direct) {
          const entry = await read(key);
          if (entry) out.push([key.slice(prefix.length), entry.kind === 'file' ? fileHandle(key) : directoryHandle(key)]);
        }
        return out;
      };
      async function* iterate(map) {
        for (const pair of await children()) yield map(pair);
      }
      return own(DirectoryProto, {
        ...common(path, 'directory'),
        getDirectoryHandle: (name, options) => child(name, options, 'directory'),
        getFileHandle: (name, options) => child(name, options, 'file'),
        removeEntry: async (name, options) => {
          const target = join(path, name);
          const entry = await read(target);
          if (!entry) throw fail('NotFoundError', `"${name}" was not found.`);
          const inside = entry.kind === 'directory' ? await run('readonly', (store) => store.getAllKeys(under(target))) : [];
          if (inside.length && !options?.recursive) throw fail('InvalidModificationError', `"${name}" is not empty.`);
          await run('readwrite', (store) => store.delete(under(target)));
          await run('readwrite', (store) => store.delete(target));
        },
        resolve: async (other) => {
          const target = other?.__path;
          if (typeof target !== 'string' || !(target === path || target.startsWith(`${path === '/' ? '' : path}/`))) return null;
          return target.slice(path === '/' ? 1 : path.length + 1).split('/').filter(Boolean);
        },
        entries: () => iterate((pair) => pair),
        keys: () => iterate((pair) => pair[0]),
        values: () => iterate((pair) => pair[1]),
        [Symbol.asyncIterator]: () => iterate((pair) => pair),
      });
    };
    const root = () => directoryHandle('/');
    // On the prototypes, not on navigator.storage itself: WebKit can drop the script object behind
    // navigator.storage when it is collected, and with it anything set on that object.
    try {
      const getDirectory = async () => root();
      if (navigator.storage && typeof StorageManager === 'function') {
        Object.defineProperty(StorageManager.prototype, 'getDirectory', { configurable: true, writable: true, value: getDirectory });
      } else {
        const storage = { getDirectory, persisted: async () => true, persist: async () => true, estimate: async () => ({ usage: 0, quota: 0 }) };
        Object.defineProperty(Navigator.prototype, 'storage', { configurable: true, get: () => storage });
      }
    } catch {
      // Left as it is.
    }
  }
})();
