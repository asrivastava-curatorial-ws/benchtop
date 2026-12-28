/** The form as a page of its own: for the Benchtop server, or as one file that works without any network. */
import type { Form } from './model';
import source from './runtime.js?raw';

/** Black or white, whichever is read better on this colour. */
export function onColour(hex: string): '#000' | '#fff' {
  const v = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const l = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? '#fff' : '#000';
}
const escaped = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function formPage(form: Form, how: { server: boolean }): string {
  // Comments and the word export are for the studio; the rest runs as it stands.
  const script = source.replace(/^export (const|function)/gm, '$1');
  const data = JSON.stringify(form)
    .replace(/</g, '\\u003c')
    .replace(/\u2028|\u2029/g, '');
  return `<!doctype html>
<html lang="${escaped(form.languages[0])}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Benchtop Form &amp; Survey Studio">
<title>${escaped(form.title)}</title>
<style>html, body { margin: 0; height: 100%; }</style>
</head>
<body>
<div id="form"></div>
<noscript><p>This form needs JavaScript.</p></noscript>
<script>
(function () {
'use strict';
${script}
var style = document.createElement('style');
style.textContent = STYLE;
document.head.append(style);
standalone(${data}, ${JSON.stringify({ server: how.server, on: onColour(form.look.colour) })});
})();
</script>
</body>
</html>
`;
}
