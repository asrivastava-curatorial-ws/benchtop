import { ToolError } from '../../lib/errors';
import { defineTextTool } from '../types';

/** Specificity of one simple selector list item, as [ids, classes/attributes/pseudo-classes, types]. */
export function specificity(selector: string): [number, number, number] {
  const s = selector.replace(/::?[\w-]+\(.*?\)/g, (m) => (m.startsWith('::') ? ' x' : ' .x')).replace(/"[^"]*"|'[^']*'/g, '');
  const ids = (s.match(/#[\w-]+/g) ?? []).length;
  const classes = (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) ?? []).length;
  const types = (s.replace(/#[\w-]+|\.[\w-]+|\[[^\]]*\]|::?[\w-]+/g, ' ').match(/[a-zA-Z][\w-]*/g) ?? []).length + (s.match(/::[\w-]+/g) ?? []).length;
  return [ids, classes, types];
}

const SAMPLE = `<!doctype html>
<html><head><style>
  body { font-family: Arial, sans-serif; color: #1f2328; }
  .card { border: 1px solid #d0d7de; border-radius: 8px; padding: 16px; }
  h1 { font-size: 22px; margin: 0 0 8px; }
  .card h1 { color: #0969da; }
  a.button { background: #1f883d; color: #fff; padding: 8px 14px; text-decoration: none; border-radius: 6px; }
  @media (max-width: 600px) { .card { padding: 8px; } }
</style></head>
<body><div class="card"><h1>Museum newsletter</h1><p>New gallery opens on Saturday.</p><a class="button" href="https://example.org">Plan your visit</a></div></body></html>`;

export default defineTextTool({
  input: { label: 'HTML with <style> blocks (e-mail templates, newsletters)', sample: SAMPLE, language: 'html' },
  output: { label: 'HTML with inline styles' },
  options: [
    { key: 'keepStyle', label: 'Keep the <style> block (for @media rules)', type: 'toggle', default: true },
    { key: 'removeClasses', label: 'Remove class attributes', type: 'toggle', default: false },
  ],
  mainThread: true,
  run(input, o) {
    const doc = new DOMParser().parseFromString(input, 'text/html');
    const rules: { selector: string; spec: [number, number, number]; order: number; decls: [string, string, boolean][] }[] = [];
    const kept: string[] = [];
    let order = 0;
    for (const style of [...doc.querySelectorAll('style')]) {
      const sheet = new CSSStyleSheet();
      try {
        sheet.replaceSync(style.textContent ?? '');
      } catch (e) {
        throw new ToolError(`A <style> block could not be read: ${e instanceof Error ? e.message : String(e)}`);
      }
      for (const rule of [...sheet.cssRules]) {
        if (rule instanceof CSSStyleRule) {
          const decls: [string, string, boolean][] = [];
          for (let i = 0; i < rule.style.length; i++) {
            const name = rule.style.item(i);
            decls.push([name, rule.style.getPropertyValue(name), rule.style.getPropertyPriority(name) === 'important']);
          }
          for (const sel of rule.selectorText.split(',')) {
            const selector = sel.trim();
            if (/:(hover|focus|active|visited)|::/.test(selector)) {
              kept.push(`${selector} { ${decls.map(([n, v, imp]) => `${n}: ${v}${imp ? ' !important' : ''}`).join('; ')} }`);
              continue;
            }
            rules.push({ selector, spec: specificity(selector), order: order++, decls });
          }
        } else kept.push(rule.cssText);
      }
      style.remove();
    }
    rules.sort((a, b) => a.spec[0] - b.spec[0] || a.spec[1] - b.spec[1] || a.spec[2] - b.spec[2] || a.order - b.order);
    const computed = new Map<Element, Map<string, [string, boolean]>>();
    let applied = 0;
    for (const rule of rules) {
      let matches: Element[] = [];
      try {
        matches = [...doc.querySelectorAll(rule.selector)];
      } catch {
        continue;
      }
      for (const el of matches) {
        const props = computed.get(el) ?? new Map<string, [string, boolean]>();
        for (const [n, v, imp] of rule.decls) if (!props.get(n)?.[1] || imp) props.set(n, [v, imp]);
        computed.set(el, props);
        applied += 1;
      }
    }
    for (const [el, props] of computed) {
      // The element's own style attribute wins over the stylesheet.
      const own = el.getAttribute('style') ?? '';
      const merged = [...props].map(([n, [v, imp]]) => `${n}: ${v}${imp ? ' !important' : ''}`).join('; ');
      el.setAttribute('style', own ? `${merged}; ${own}` : merged);
    }
    if (o.removeClasses) for (const el of doc.querySelectorAll('[class]')) el.removeAttribute('class');
    if (o.keepStyle && kept.length) {
      const style = doc.createElement('style');
      style.textContent = `\n${kept.join('\n')}\n`;
      doc.head.append(style);
    }
    const html = `<!doctype html>\n${doc.documentElement.outerHTML}`;
    return {
      output: html,
      language: 'html',
      preview: { kind: 'html', html },
      fields: [
        { label: 'Rules inlined', value: String(rules.length) },
        { label: 'Elements styled', value: String(computed.size) },
        { label: 'Rule matches', value: String(applied) },
      ],
      info: kept.length ? `${kept.length} rules (media queries, :hover and the like) cannot be inlined and ${o.keepStyle ? 'stay in a <style> block' : 'were dropped'}.` : undefined,
    };
  },
});
