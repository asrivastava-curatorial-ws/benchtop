# Plugins

A plugin is one JavaScript file that adds a text tool to Benchtop. Add it in **Reference and extras → Plugins** (write it under Code, or choose **Add from file…**). Once added, it is one of **Your tools**: it has a place of its own in the sidebar, in search and in the command palette, and opens like any built-in text tool (Open, Paste, Sample, Copy, Save, Send to, and its options remembered). **Edit code** at the top of the tool brings you back to it in Plugins. It can also be a step in the **File Pipeline**.

```js
benchtop.register({
  name: 'Accession numbers',
  description: 'Pad accession numbers such as VITM/2024/7 to VITM/2024/0007 and sort them.',
  options: [
    { key: 'digits', label: 'Digits', type: 'number', default: 4, min: 1, max: 8 },
    { key: 'sort', label: 'Sort', type: 'toggle', default: true },
  ],
  sample: 'VITM/2024/12\nVITM/2023/7',
  run(input, options) {
    const lines = input
      .split('\n')
      .filter(Boolean)
      .map((line) => line.replace(/(\d+)$/, (n) => n.padStart(options.digits, '0')));
    if (options.sort) lines.sort();
    return { output: lines.join('\n'), info: `${lines.length} numbers` };
  },
});
```

`export default { … }` works instead of `benchtop.register({ … })`.

## What a plugin can define

| Field                 | Meaning                                                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                | Shown in the Plugins list and as a pipeline step. Required.                                                                                         |
| `run(input, options)` | Returns the output text, or `{ output, info, language }`. May be `async`. Required.                                                                 |
| `description`         | One sentence shown above the tool.                                                                                                                  |
| `sample`              | Example input for the Sample button.                                                                                                                |
| `language`            | Highlighting for the output: `text`, `json`, `javascript`, `typescript`, `jsx`, `html`, `css`, `xml`, `markdown`, `yaml`, `sql`, `cpp` or `python`. |
| `options`             | Controls shown above the input; their values arrive in `options`.                                                                                   |
| `live`                | `false` runs the tool only when its button is pressed (for slow work); otherwise it runs as you type.                                               |
| `input`               | `false` makes a generator with no input pane, run by its button.                                                                                    |
| `action`              | The button's label, such as `Generate`.                                                                                                             |

Each option has a `key`, a `label` and a `type`, with a `default`:

- `toggle` (true or false), `number` and `range` (with `min`, `max`, `step`), `text` (with `multiline` and `mono`), `color` (`#rrggbb`)
- `select` and `segmented`, with `choices`: strings, or `{ value, label }` objects
- `heading`, a label that groups the controls after it

## Tool packs

**Save all as a pack** in Plugins writes every plugin into one JSON file, to keep or to give to someone else; **Add from file…** takes packs as well as `.js` files, several at once:

```json
{
  "app": "benchtop",
  "type": "benchtop-tools",
  "version": 1,
  "name": "Museum tools",
  "tools": [{ "name": "Accession numbers", "description": "Pad accession numbers.", "source": "benchtop.register({ … })" }]
}
```

Each tool in a pack is checked (it must register a tool) before it is kept. A tool whose code is already installed is left alone; one with the name of an installed tool replaces it, keeping its place in Your tools, its favourite and its saved options; the rest are added. A report under the buttons says what happened to each.

## WebAssembly

Put the compiled module in the file as Base64 and instantiate it inside `run` (or once, outside it):

```js
const bytes = Uint8Array.from(atob('AGFzbQEAAAA…'), (c) => c.charCodeAt(0));
const ready = WebAssembly.instantiate(bytes);

benchtop.register({
  name: 'My WebAssembly tool',
  async run(input) {
    const { instance } = await ready;
    return String(instance.exports.answer());
  },
});
```

## The sandbox

Every run starts a fresh worker that holds only the plugin. Before the plugin's code runs, Benchtop removes `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `indexedDB`, `caches`, `navigator.storage`, `BroadcastChannel`, `importScripts` and the worker constructors, and the app's content security policy blocks network requests besides. A plugin sees only the text and options it is given, and is stopped after 30 seconds. Plugins are kept in the app's local storage.

The sandbox limits what a plugin can reach, not what it computes from your text: add only plugins you have read or trust.
