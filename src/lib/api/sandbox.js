/*
 * The API Client's script sandbox: runs one pre-request or test script in a worker of its
 * own, with Postman's `pm` object (also as `insomnia`, as Insomnia's scripts call it), the
 * older `postman` and `tests` globals, and an `expect` in the style of Chai.  The worker has
 * no network: pm.sendRequest asks the page, which sends the request itself.
 *
 * The page appends the script, wrapped in a function, as:  __start(async function (…) { … });
 * then posts {type: 'context', …}.  The worker answers with {type: 'done', …}.
 */
/* eslint-disable */
var __post = self.postMessage.bind(self);
var __setTimeout = self.setTimeout.bind(self);
var __clearTimeout = self.clearTimeout.bind(self);
(function lockDown() {
  var blocked = [
    'fetch',
    'XMLHttpRequest',
    'WebSocket',
    'WebSocketStream',
    'EventSource',
    'importScripts',
    'indexedDB',
    'caches',
    'BroadcastChannel',
    'Worker',
    'SharedWorker',
    'WebTransport',
    'RTCPeerConnection',
  ];
  blocked.forEach((name) => {
    try {
      for (var o = self; o; o = Object.getPrototypeOf(o)) if (Object.hasOwn(o, name)) delete o[name];
    } catch (e) {}
  });
  if (self.navigator)
    ['storage', 'locks', 'serviceWorker', 'usb', 'serial', 'hid', 'bluetooth', 'sendBeacon'].forEach((name) => {
      try {
        for (var o = self.navigator; o; o = Object.getPrototypeOf(o)) if (Object.hasOwn(o, name)) delete o[name];
      } catch (e) {}
    });
})();

var __logs = [];
var __tests = [];
var __pending = 0;
var __mainDone = false;
var __finished = false;
var __state = null;
var __sends = {};
var __sendId = 0;

function __format(value, depth) {
  depth = depth || 0;
  if (typeof value === 'string') return depth ? JSON.stringify(value) : value;
  if (value === undefined) return 'undefined';
  if (typeof value === 'function') return '[Function ' + (value.name || 'anonymous') + ']';
  if (value instanceof Error) return value.name + ': ' + value.message;
  try {
    return JSON.stringify(value, null, depth ? 0 : 2);
  } catch (e) {
    return String(value);
  }
}
['log', 'info', 'debug', 'warn', 'error'].forEach((level) => {
  console[level] = function () {
    var parts = [];
    for (var i = 0; i < arguments.length; i++) parts.push(__format(arguments[i]));
    if (__logs.length < 500) __logs.push({ level: level === 'debug' ? 'log' : level, text: parts.join(' ').slice(0, 20000) });
  };
});

/* ----------------------------------------------------------------- expect -- */

function AssertionError(message) {
  this.name = 'AssertionError';
  this.message = message;
}
AssertionError.prototype = Object.create(Error.prototype);

function __show(v) {
  if (typeof v === 'string') return JSON.stringify(v);
  if (v === undefined) return 'undefined';
  try {
    var text = JSON.stringify(v);
    return text === undefined ? String(v) : text.length > 120 ? text.slice(0, 117) + '...' : text;
  } catch (e) {
    return String(v);
  }
}
function __typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (v instanceof Date) return 'date';
  if (v instanceof RegExp) return 'regexp';
  return typeof v;
}
function __deepEqual(a, b) {
  if (a === b) return a !== 0 || 1 / a === 1 / b;
  if (typeof a === 'number' && typeof b === 'number') return a !== a && b !== b;
  if (__typeOf(a) !== __typeOf(b) || typeof a !== 'object' || a === null) return false;
  if (a instanceof Date) return a.getTime() === b.getTime();
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (!__deepEqual(a[i], b[i])) return false;
    return true;
  }
  var ka = Object.keys(a),
    kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (var j = 0; j < ka.length; j++) if (!Object.hasOwn(b, ka[j]) || !__deepEqual(a[ka[j]], b[ka[j]])) return false;
  return true;
}
function __isResponse(v) {
  return v !== null && typeof v === 'object' && v.__isResponse === true;
}

function Assertion(obj) {
  this._obj = obj;
  this._not = false;
  this._deep = false;
  this._any = false;
}
Assertion.prototype._assert = function (ok, message, negated) {
  if (this._not ? ok : !ok) throw new AssertionError(this._not ? negated : message);
  return this;
};
['to', 'be', 'been', 'is', 'that', 'which', 'and', 'has', 'have', 'with', 'at', 'of', 'same', 'but', 'does', 'still', 'also', 'own', 'nested', 'all'].forEach((word) => {
  Object.defineProperty(Assertion.prototype, word, {
    get: function () {
      return this;
    },
  });
});
Object.defineProperty(Assertion.prototype, 'not', {
  get: function () {
    this._not = !this._not;
    return this;
  },
});
Object.defineProperty(Assertion.prototype, 'deep', {
  get: function () {
    this._deep = true;
    return this;
  },
});
Object.defineProperty(Assertion.prototype, 'any', {
  get: function () {
    this._any = true;
    return this;
  },
});
function __getter(name, check) {
  Object.defineProperty(Assertion.prototype, name, {
    get: function () {
      return check.call(this, this._obj);
    },
  });
}
__getter('ok', function (v) {
  if (__isResponse(v)) return this._assert(v.code === 200, 'expected response to have status code 200 but got ' + v.code, 'expected response not to have status code 200');
  return this._assert(!!v, 'expected ' + __show(v) + ' to be truthy', 'expected ' + __show(v) + ' to be falsy');
});
__getter('true', function (v) {
  return this._assert(v === true, 'expected ' + __show(v) + ' to be true', 'expected ' + __show(v) + ' not to be true');
});
__getter('false', function (v) {
  return this._assert(v === false, 'expected ' + __show(v) + ' to be false', 'expected ' + __show(v) + ' not to be false');
});
__getter('null', function (v) {
  return this._assert(v === null, 'expected ' + __show(v) + ' to be null', 'expected ' + __show(v) + ' not to be null');
});
__getter('undefined', function (v) {
  return this._assert(v === undefined, 'expected ' + __show(v) + ' to be undefined', 'expected ' + __show(v) + ' not to be undefined');
});
__getter('NaN', function (v) {
  return this._assert(typeof v === 'number' && v !== v, 'expected ' + __show(v) + ' to be NaN', 'expected ' + __show(v) + ' not to be NaN');
});
__getter('exist', function (v) {
  return this._assert(v !== null && v !== undefined, 'expected ' + __show(v) + ' to exist', 'expected ' + __show(v) + ' not to exist');
});
__getter('empty', function (v) {
  var size = typeof v === 'string' || Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : NaN;
  return this._assert(size === 0, 'expected ' + __show(v) + ' to be empty', 'expected ' + __show(v) + ' not to be empty');
});
__getter('success', function (v) {
  return this._assert(v.code >= 200 && v.code < 300, 'expected response to be successful (2xx) but got ' + v.code, 'expected response not to be successful');
});
__getter('error', function (v) {
  return this._assert(v.code >= 400, 'expected response to be an error (4xx or 5xx) but got ' + v.code, 'expected response not to be an error but got ' + v.code);
});
__getter('clientError', function (v) {
  return this._assert(v.code >= 400 && v.code < 500, 'expected a client error (4xx) but got ' + v.code, 'expected no client error but got ' + v.code);
});
__getter('serverError', function (v) {
  return this._assert(v.code >= 500, 'expected a server error (5xx) but got ' + v.code, 'expected no server error but got ' + v.code);
});
__getter('json', function (v) {
  var ok = false;
  try {
    JSON.parse(v.text());
    ok = true;
  } catch (e) {}
  return this._assert(ok, 'expected response body to be JSON', 'expected response body not to be JSON');
});
Assertion.prototype.equal =
  Assertion.prototype.equals =
  Assertion.prototype.eq =
    function (expected) {
      var ok = this._deep ? __deepEqual(this._obj, expected) : this._obj === expected;
      return this._assert(
        ok,
        'expected ' + __show(this._obj) + ' to ' + (this._deep ? 'deeply ' : '') + 'equal ' + __show(expected),
        'expected ' + __show(this._obj) + ' not to equal ' + __show(expected),
      );
    };
Assertion.prototype.eql = Assertion.prototype.eqls = function (expected) {
  return this._assert(
    __deepEqual(this._obj, expected),
    'expected ' + __show(this._obj) + ' to deeply equal ' + __show(expected),
    'expected ' + __show(this._obj) + ' not to deeply equal ' + __show(expected),
  );
};
Assertion.prototype.above =
  Assertion.prototype.gt =
  Assertion.prototype.greaterThan =
    function (n) {
      return this._assert(this._obj > n, 'expected ' + __show(this._obj) + ' to be above ' + n, 'expected ' + __show(this._obj) + ' to be at most ' + n);
    };
Assertion.prototype.least = Assertion.prototype.gte = function (n) {
  return this._assert(this._obj >= n, 'expected ' + __show(this._obj) + ' to be at least ' + n, 'expected ' + __show(this._obj) + ' to be below ' + n);
};
Assertion.prototype.below =
  Assertion.prototype.lt =
  Assertion.prototype.lessThan =
    function (n) {
      return this._assert(this._obj < n, 'expected ' + __show(this._obj) + ' to be below ' + n, 'expected ' + __show(this._obj) + ' to be at least ' + n);
    };
Assertion.prototype.most = Assertion.prototype.lte = function (n) {
  return this._assert(this._obj <= n, 'expected ' + __show(this._obj) + ' to be at most ' + n, 'expected ' + __show(this._obj) + ' to be above ' + n);
};
Assertion.prototype.within = function (low, high) {
  return this._assert(
    this._obj >= low && this._obj <= high,
    'expected ' + __show(this._obj) + ' to be within ' + low + '..' + high,
    'expected ' + __show(this._obj) + ' not to be within ' + low + '..' + high,
  );
};
Assertion.prototype.a = Assertion.prototype.an = function (type) {
  var actual = __typeOf(this._obj);
  return this._assert(actual === String(type).toLowerCase(), 'expected ' + __show(this._obj) + ' to be a ' + type + ' but it is a ' + actual, 'expected ' + __show(this._obj) + ' not to be a ' + type);
};
Assertion.prototype.instanceOf = Assertion.prototype.instanceof = function (ctor) {
  return this._assert(
    this._obj instanceof ctor,
    'expected ' + __show(this._obj) + ' to be an instance of ' + (ctor && ctor.name),
    'expected ' + __show(this._obj) + ' not to be an instance of ' + (ctor && ctor.name),
  );
};
Assertion.prototype.include =
  Assertion.prototype.includes =
  Assertion.prototype.contain =
  Assertion.prototype.contains =
    function (item) {
      var v = this._obj,
        ok = false,
        deep = this._deep;
      if (typeof v === 'string') ok = v.indexOf(item) >= 0;
      else if (Array.isArray(v)) ok = v.some((x) => (deep || (item && typeof item === 'object') ? __deepEqual(x, item) : x === item));
      else if (v && typeof v === 'object' && item && typeof item === 'object') ok = Object.keys(item).every((k) => __deepEqual(v[k], item[k]));
      return this._assert(ok, 'expected ' + __show(v) + ' to include ' + __show(item), 'expected ' + __show(v) + ' not to include ' + __show(item));
    };
Assertion.prototype.string = function (part) {
  return this._assert(
    typeof this._obj === 'string' && this._obj.indexOf(part) >= 0,
    'expected ' + __show(this._obj) + ' to contain ' + __show(part),
    'expected ' + __show(this._obj) + ' not to contain ' + __show(part),
  );
};
Assertion.prototype.match = Assertion.prototype.matches = function (re) {
  return this._assert(re.test(String(this._obj)), 'expected ' + __show(this._obj) + ' to match ' + re, 'expected ' + __show(this._obj) + ' not to match ' + re);
};
Assertion.prototype.property = function (name, value) {
  var v = this._obj;
  var has = v !== null && v !== undefined && name in Object(v);
  if (arguments.length < 2) {
    this._assert(has, 'expected ' + __show(v) + ' to have property ' + __show(name), 'expected ' + __show(v) + ' not to have property ' + __show(name));
    return has && !this._not ? new Assertion(v[name]) : this;
  }
  return this._assert(
    has && (this._deep ? __deepEqual(v[name], value) : v[name] === value),
    'expected ' + __show(v) + ' to have property ' + __show(name) + ' of ' + __show(value) + (has ? ', but got ' + __show(v[name]) : ''),
    'expected ' + __show(v) + ' not to have property ' + __show(name) + ' of ' + __show(value),
  );
};
Assertion.prototype.lengthOf = Assertion.prototype.length = function (n) {
  var size = this._obj === null || this._obj === undefined ? undefined : this._obj.length !== undefined ? this._obj.length : this._obj.size;
  return this._assert(size === n, 'expected ' + __show(this._obj) + ' to have a length of ' + n + ' but got ' + size, 'expected ' + __show(this._obj) + ' not to have a length of ' + n);
};
Assertion.prototype.keys = Assertion.prototype.key = function () {
  var wanted = Array.isArray(arguments[0]) ? arguments[0] : Array.prototype.slice.call(arguments);
  if (arguments.length === 1 && arguments[0] && typeof arguments[0] === 'object' && !Array.isArray(arguments[0])) wanted = Object.keys(arguments[0]);
  var keys = this._obj && typeof this._obj === 'object' ? Object.keys(this._obj) : [];
  var ok = this._any ? wanted.some((k) => keys.indexOf(k) >= 0) : wanted.every((k) => keys.indexOf(k) >= 0);
  return this._assert(
    ok,
    'expected ' + __show(this._obj) + ' to have ' + (this._any ? 'any of the' : 'the') + ' keys ' + __show(wanted),
    'expected ' + __show(this._obj) + ' not to have the keys ' + __show(wanted),
  );
};
Assertion.prototype.members = function (list) {
  var v = this._obj || [];
  var ok = Array.isArray(v) && v.length === list.length && list.every((m) => v.some((x) => __deepEqual(x, m)));
  return this._assert(ok, 'expected ' + __show(v) + ' to have the members ' + __show(list), 'expected ' + __show(v) + ' not to have the members ' + __show(list));
};
Assertion.prototype.oneOf = function (list) {
  var v = this._obj;
  return this._assert(
    list.some((x) => __deepEqual(x, v)),
    'expected ' + __show(v) + ' to be one of ' + __show(list),
    'expected ' + __show(v) + ' not to be one of ' + __show(list),
  );
};
Assertion.prototype.status = function (expected) {
  var v = this._obj;
  var ok = typeof expected === 'number' ? v.code === expected : String(v.status).toLowerCase() === String(expected).toLowerCase();
  return this._assert(ok, 'expected response to have status ' + __show(expected) + ' but got ' + v.code + ' ' + v.status, 'expected response not to have status ' + __show(expected));
};
Assertion.prototype.header = function (name, value) {
  var v = this._obj;
  var actual = v.headers.get(name);
  var ok = arguments.length < 2 ? actual !== undefined : actual === value;
  return this._assert(
    ok,
    'expected response to have header ' + __show(name) + (arguments.length < 2 ? '' : ' with value ' + __show(value) + (actual === undefined ? '' : ', but got ' + __show(actual))),
    'expected response not to have header ' + __show(name),
  );
};
Assertion.prototype.body = function (expected) {
  var text = this._obj.text();
  var ok = expected === undefined ? text.length > 0 : expected instanceof RegExp ? expected.test(text) : typeof expected === 'string' ? text === expected : __deepEqual(JSON.parse(text), expected);
  return this._assert(ok, 'expected response body to ' + (expected === undefined ? 'not be empty' : 'match ' + __show(expected)), 'expected response body not to match');
};
Assertion.prototype.jsonBody = function (path, value) {
  var data;
  try {
    data = this._obj.json();
  } catch (e) {
    return this._assert(false, 'expected response body to be JSON', 'expected response body not to be JSON');
  }
  if (path === undefined) return this._assert(true, '', 'expected response body not to be JSON');
  if (typeof path === 'object') return this._assert(__deepEqual(data, path), 'expected response body to deeply equal ' + __show(path), 'expected response body not to deeply equal ' + __show(path));
  var found = String(path)
    .split('.')
    .reduce((o, k) => (o === undefined || o === null ? undefined : o[k]), data);
  return this._assert(
    arguments.length < 2 ? found !== undefined : __deepEqual(found, value),
    'expected response JSON to have ' + __show(path) + (arguments.length < 2 ? '' : ' equal to ' + __show(value) + ', but got ' + __show(found)),
    'expected response JSON not to have ' + __show(path),
  );
};
Assertion.prototype.satisfy = Assertion.prototype.satisfies = function (fn) {
  return this._assert(!!fn(this._obj), 'expected ' + __show(this._obj) + ' to satisfy the given test', 'expected ' + __show(this._obj) + ' not to satisfy the given test');
};
Assertion.prototype.fail = (message) => {
  throw new AssertionError(message || 'expect.fail()');
};
function expect(value, message) {
  var a = new Assertion(value);
  if (message) a._message = message;
  return a;
}
expect.fail = (message) => {
  throw new AssertionError(message || 'expect.fail()');
};

/* --------------------------------------------------------------- pm object -- */

function __scope(name) {
  var record = __state.scopes[name];
  var api = {
    get: (key) => (Object.hasOwn(record, key) ? record[key] : undefined),
    set: (key, value) => {
      record[String(key)] = value === undefined || value === null ? '' : typeof value === 'string' ? value : typeof value === 'object' ? JSON.stringify(value) : String(value);
    },
    unset: (key) => {
      delete record[key];
    },
    has: (key) => Object.hasOwn(record, key),
    clear: () => {
      Object.keys(record).forEach((k) => {
        delete record[k];
      });
    },
    toObject: () => Object.assign({}, record),
    replaceIn: (text) => __replaceIn(text),
  };
  return api;
}
function __lookup(key) {
  var order = ['local', 'data', 'environment', 'collection', 'globals'];
  for (var i = 0; i < order.length; i++) {
    var record = __state.scopes[order[i]];
    if (Object.hasOwn(record, key)) return record[key];
  }
  return undefined;
}
function __replaceIn(text) {
  return String(text).replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (whole, name) => {
    var value = __lookup(name);
    return value === undefined ? whole : value;
  });
}

function __headerList(pairs) {
  var list = {
    _pairs: pairs,
    get: (name) => {
      var lower = String(name).toLowerCase();
      for (var i = 0; i < pairs.length; i++) if (pairs[i][0].toLowerCase() === lower) return pairs[i][1];
      return undefined;
    },
    has: function (name, value) {
      var found = list.get(name);
      return arguments.length < 2 ? found !== undefined : found === value;
    },
    add: (header) => {
      if (typeof header === 'string') {
        var at = header.indexOf(':');
        header = { key: header.slice(0, at).trim(), value: header.slice(at + 1).trim() };
      }
      pairs.push([String(header.key), String(header.value)]);
    },
    upsert: (header) => {
      list.remove(header.key);
      list.add(header);
    },
    remove: (name) => {
      var lower = String(name).toLowerCase();
      for (var i = pairs.length - 1; i >= 0; i--) if (pairs[i][0].toLowerCase() === lower) pairs.splice(i, 1);
    },
    each: (fn) => {
      pairs.forEach((p) => {
        fn({ key: p[0], value: p[1] });
      });
    },
    all: () => pairs.map((p) => ({ key: p[0], value: p[1] })),
    toObject: () => {
      var out = {};
      pairs.forEach((p) => {
        out[p[0]] = p[1];
      });
      return out;
    },
    count: () => pairs.length,
  };
  return list;
}

function __response(data) {
  if (!data) return undefined;
  var parsed;
  var r = {
    __isResponse: true,
    code: data.code,
    status: data.status,
    responseTime: data.responseTime,
    responseSize: data.responseSize,
    headers: __headerList(data.headers.slice()),
    text: () => data.body,
    json: () => {
      if (parsed === undefined) parsed = JSON.parse(data.body);
      return parsed;
    },
    reason: () => data.status,
  };
  Object.defineProperty(r, 'to', { get: () => new Assertion(r) });
  return r;
}

function __request(data) {
  var req = {
    id: data.id,
    name: data.name,
    method: data.method,
    headers: __headerList(data.headers),
    body: {
      mode: 'raw',
      raw: data.body,
      update: (text) => {
        req.body.raw = typeof text === 'string' ? text : JSON.stringify(text);
      },
      toString: () => req.body.raw,
    },
    url: {
      toString: () => data.url,
      update: (text) => {
        data.url = String(text);
      },
      getHost: () => {
        try {
          return new URL(data.url).host;
        } catch (e) {
          return '';
        }
      },
      getPath: () => {
        try {
          return new URL(data.url).pathname;
        } catch (e) {
          return '';
        }
      },
      getQueryString: () => {
        var at = data.url.indexOf('?');
        return at < 0 ? '' : data.url.slice(at + 1);
      },
      query: {
        get: (key) => {
          try {
            return new URL(data.url).searchParams.get(key) || undefined;
          } catch (e) {
            return undefined;
          }
        },
        add: (q) => {
          var u = new URL(data.url);
          u.searchParams.append(q.key, q.value);
          data.url = u.href;
        },
        upsert: (q) => {
          var u = new URL(data.url);
          u.searchParams.set(q.key, q.value);
          data.url = u.href;
        },
        remove: (key) => {
          var u = new URL(data.url);
          u.searchParams.delete(key);
          data.url = u.href;
        },
        toObject: () => {
          var out = {};
          try {
            new URL(data.url).searchParams.forEach((v, k) => {
              out[k] = v;
            });
          } catch (e) {}
          return out;
        },
      },
    },
    addHeader: (h) => {
      req.headers.add(h);
    },
    removeHeader: (name) => {
      req.headers.remove(name);
    },
    upsertHeader: (h) => {
      req.headers.upsert(h);
    },
  };
  Object.defineProperty(req, 'method', {
    get: () => data.method,
    set: (v) => {
      data.method = String(v).toUpperCase();
    },
  });
  return req;
}

function __normalizeSend(input) {
  if (typeof input === 'string') return { url: input, method: 'GET', headers: [], body: '' };
  var headers = [];
  var h = input.header || input.headers;
  if (Array.isArray(h))
    h.forEach((x) => {
      if (x && !x.disabled) headers.push([String(x.key), String(x.value)]);
    });
  else if (h && typeof h === 'object')
    Object.keys(h).forEach((k) => {
      headers.push([k, String(h[k])]);
    });
  var body = '';
  var b = input.body;
  if (typeof b === 'string') body = b;
  else if (b && b.mode === 'raw') body = typeof b.raw === 'string' ? b.raw : JSON.stringify(b.raw);
  else if (b && b.mode === 'urlencoded') {
    body = (b.urlencoded || [])
      .filter((x) => !x.disabled)
      .map((x) => encodeURIComponent(x.key) + '=' + encodeURIComponent(x.value))
      .join('&');
    if (!headers.some((p) => p[0].toLowerCase() === 'content-type')) headers.push(['Content-Type', 'application/x-www-form-urlencoded']);
  } else if (b && b.mode === 'formdata') {
    var params = (b.formdata || [])
      .filter((x) => !x.disabled)
      .map((x) => encodeURIComponent(x.key) + '=' + encodeURIComponent(x.value))
      .join('&');
    body = params;
    if (!headers.some((p) => p[0].toLowerCase() === 'content-type')) headers.push(['Content-Type', 'application/x-www-form-urlencoded']);
  }
  var url = typeof input.url === 'string' ? input.url : input.url && input.url.raw ? input.url.raw : String(input.url);
  return { url: __replaceIn(url), method: String(input.method || 'GET').toUpperCase(), headers: headers.map((p) => [__replaceIn(p[0]), __replaceIn(p[1])]), body: __replaceIn(body) };
}

function __sendRequest(input, callback) {
  var id = ++__sendId;
  __pending++;
  var promise = new Promise((resolve, reject) => {
    __sends[id] = (answer) => {
      __pending--;
      var error = answer.error ? new Error(answer.error) : null;
      var response = answer.error ? null : __response(answer.response);
      if (typeof callback === 'function') {
        try {
          callback(error, response);
        } catch (e) {
          __fail(e);
        }
      }
      if (error) reject(error);
      else resolve(response);
      __check();
    };
  });
  // A callback-style call does not need the promise; keep its rejection from going unhandled.
  if (typeof callback === 'function') promise.catch(() => {});
  __post({ type: 'send', id: id, request: __normalizeSend(input) });
  return promise;
}

function __test(name, fn) {
  var entry = { name: String(name), passed: true, skipped: false };
  __tests.push(entry);
  try {
    var result = typeof fn === 'function' ? fn() : undefined;
    if (result && typeof result.then === 'function') {
      __pending++;
      result.then(
        () => {
          __pending--;
          __check();
        },
        (e) => {
          entry.passed = false;
          entry.error = e && e.message ? e.message : String(e);
          __pending--;
          __check();
        },
      );
    }
  } catch (e) {
    entry.passed = false;
    entry.error = e && e.message ? e.message : String(e);
  }
}
__test.skip = (name) => {
  __tests.push({ name: String(name), passed: true, skipped: true });
};

function __require(name) {
  if (name === 'crypto-js') {
    if (self.CryptoJS) return self.CryptoJS;
    throw new Error('crypto-js did not load');
  }
  if (name === 'uuid') return { v4: () => crypto.randomUUID() };
  if (name === 'chai')
    return {
      expect: expect,
      assert: (v, m) => {
        if (!v) throw new AssertionError(m || 'assertion failed');
      },
    };
  throw new Error("require('" + name + "') is not available in Benchtop's script sandbox (crypto-js, uuid and chai are).");
}

function __build() {
  var s = __state;
  var info = s.info;
  var pm = {
    info: { eventName: info.eventName, iteration: info.iteration, iterationCount: info.iterationCount, requestName: info.requestName, requestId: info.requestId },
    environment: Object.assign(__scope('environment'), { name: info.environmentName || '' }),
    globals: __scope('globals'),
    collectionVariables: __scope('collection'),
    iterationData: __scope('data'),
    variables: Object.assign(__scope('local'), {
      get: (key) => __lookup(key),
      has: (key) => __lookup(key) !== undefined,
      toObject: () => Object.assign({}, s.scopes.globals, s.scopes.collection, s.scopes.environment, s.scopes.data, s.scopes.local),
    }),
    request: __request(s.request),
    response: __response(s.response),
    cookies: {
      get: (name) => {
        var c = s.cookies.filter((x) => x.name === name)[0];
        return c ? c.value : undefined;
      },
      has: (name) => s.cookies.some((x) => x.name === name),
      toObject: () => {
        var out = {};
        s.cookies.forEach((c) => {
          out[c.name] = c.value;
        });
        return out;
      },
    },
    test: __test,
    expect: expect,
    sendRequest: __sendRequest,
    setNextRequest: (name) => {
      s.nextRequest = name === null ? null : String(name);
    },
    execution: {
      setNextRequest: (name) => {
        s.nextRequest = name === null ? null : String(name);
      },
      skipRequest: () => {
        s.skip = true;
      },
      location: [info.requestName],
    },
    visualizer: {
      set: () => {
        console.info('pm.visualizer is not available in Benchtop.');
      },
      clear: () => {},
    },
    require: __require,
  };
  var postman = {
    setEnvironmentVariable: pm.environment.set,
    getEnvironmentVariable: pm.environment.get,
    clearEnvironmentVariable: pm.environment.unset,
    clearEnvironmentVariables: pm.environment.clear,
    setGlobalVariable: pm.globals.set,
    getGlobalVariable: pm.globals.get,
    clearGlobalVariable: pm.globals.unset,
    clearGlobalVariables: pm.globals.clear,
    getResponseHeader: (name) => (pm.response ? pm.response.headers.get(name) : undefined),
    getResponseCookie: (name) => {
      var v = pm.cookies.get(name);
      return v === undefined ? undefined : { name: name, value: v };
    },
    setNextRequest: pm.setNextRequest,
  };
  return { pm: pm, postman: postman };
}

function __fail(error) {
  if (__finished) return;
  var message = error && error.message ? error.message : String(error);
  var line = 0;
  var m = /blob:[^\s)]*:(\d+):\d+/.exec(String((error && error.stack) || ''));
  if (m) line = Math.max(0, Number(m[1]) - __state.offset);
  __finish({ name: (error && error.name) || 'Error', message: message, line: line });
}

function __check() {
  __setTimeout(() => {
    if (__mainDone && __pending === 0) __finish(null);
  }, 0);
}

function __finish(error) {
  if (__finished) return;
  __finished = true;
  var s = __state;
  if (s.legacyTests) {
    Object.keys(s.legacyTests).forEach((name) => {
      __tests.push({ name: name, passed: !!s.legacyTests[name], skipped: false, error: s.legacyTests[name] ? undefined : 'expected true' });
    });
  }
  __post({
    type: 'done',
    scopes: s.scopes,
    request: { method: s.request.method, url: s.request.url, headers: s.request.headers, body: s.built ? s.built.pm.request.body.raw : s.request.body },
    tests: __tests,
    logs: __logs,
    nextRequest: s.nextRequest,
    skip: !!s.skip,
    error: error,
  });
}

// Timers count as work still to do: the script is finished when none is waiting.
var __timers = {};
self.setTimeout = function (fn, ms) {
  var rest = Array.prototype.slice.call(arguments, 2);
  __pending++;
  var id = __setTimeout(
    () => {
      delete __timers[id];
      __pending--;
      try {
        fn.apply(null, rest);
      } catch (e) {
        __fail(e);
      }
      __check();
    },
    Math.min(Number(ms) || 0, 30000),
  );
  __timers[id] = true;
  return id;
};
self.clearTimeout = (id) => {
  if (__timers[id]) {
    delete __timers[id];
    __pending--;
    __check();
  }
  __clearTimeout(id);
};
self.setInterval = () => {
  throw new Error('setInterval is not available in scripts; use setTimeout.');
};

var __main = null;
function __start(fn) {
  __main = fn;
}

self.onmessage = (event) => {
  var m = event.data;
  if (m.type === 'sent') {
    var answer = __sends[m.id];
    delete __sends[m.id];
    if (answer) answer(m);
    return;
  }
  if (m.type !== 'context') return;
  __state = m;
  __state.nextRequest = undefined;
  var built = __build();
  __state.built = built;
  var pm = built.pm;
  var r = pm.response;
  var legacy = {};
  __state.legacyTests = legacy;
  var responseCode = r ? { code: r.code, name: r.status, detail: r.status } : undefined;
  var responseHeaders = r ? r.headers.toObject() : undefined;
  var responseBody = r ? r.text() : undefined;
  self.onerror = (message, source, line, column, error) => {
    __fail(error || new Error(String(message)));
    return true;
  };
  self.onunhandledrejection = (e) => {
    __fail(e.reason);
  };
  try {
    var result = __main(
      pm,
      pm,
      built.postman,
      legacy,
      __require,
      self.CryptoJS,
      responseBody,
      responseCode,
      r ? r.responseTime : undefined,
      responseHeaders,
      pm.request,
      pm.environment.toObject(),
      pm.globals.toObject(),
      pm.iterationData.toObject(),
      m.info.iteration,
      expect,
    );
    Promise.resolve(result).then(
      () => {
        __mainDone = true;
        __check();
      },
      (e) => {
        __fail(e);
      },
    );
  } catch (e) {
    __fail(e);
  }
};
