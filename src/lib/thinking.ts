/** Thinking tools (the untools.co set): outlines, causal links, matrices and their drawings. */
import { type GraphEdge, type GraphNode, graphSvg } from './graph-svg';

export interface Outline {
  text: string;
  children: Outline[];
}

/** Reads an indented list ("- item" or plain lines, two spaces or a tab per level) into a tree under `rootText`. */
export function parseOutline(text: string, rootText = ''): Outline {
  const root: Outline = { text: rootText, children: [] };
  const stack: { depth: number; node: Outline }[] = [{ depth: -1, node: root }];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const indent = (/^[ \t]*/.exec(raw)?.[0] ?? '').replace(/\t/g, '  ').length;
    const depth = Math.floor(indent / 2);
    const node: Outline = { text: raw.trim().replace(/^[-*•]\s*/, ''), children: [] };
    while ((stack[stack.length - 1] as { depth: number }).depth >= depth) stack.pop();
    (stack[stack.length - 1] as { node: Outline }).node.children.push(node);
    stack.push({ depth, node });
  }
  return root;
}

export function outlineToMarkdown(node: Outline, depth = 0): string {
  const lines: string[] = [];
  if (node.text) lines.push(`${'  '.repeat(depth)}- ${node.text}`);
  for (const c of node.children) lines.push(outlineToMarkdown(c, node.text ? depth + 1 : depth));
  return lines.filter(Boolean).join('\n');
}

export function treeSvg(root: Outline, title: string, direction: 'down' | 'right' = 'right'): string {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  let n = 0;
  const walk = (o: Outline, parent: string | null, depth: number) => {
    const id = `n${n++}`;
    nodes.push({ id, label: o.text.length > 48 ? `${o.text.slice(0, 46)}…` : o.text || '(untitled)', group: Math.min(depth, 5), shape: depth === 0 ? 'round' : 'box' });
    if (parent) edges.push({ from: parent, to: id });
    for (const c of o.children) walk(c, id, depth + 1);
  };
  walk(root, null, 0);
  return graphSvg(nodes, edges, { title, direction });
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const clip = (s: string, n = 28): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** An Ishikawa (fishbone) diagram: the effect at the head, categories as bones, causes along them. */
export function fishboneSvg(effect: string, bones: Outline[]): string {
  const top = bones.filter((_, i) => i % 2 === 0);
  const bottom = bones.filter((_, i) => i % 2 === 1);
  const cols = Math.max(1, top.length, bottom.length);
  const colW = 230;
  const W = 60 + cols * colW + 220;
  const most = Math.max(1, ...bones.map((b) => b.children.length));
  const half = 50 + most * 20;
  const H = half * 2 + 40;
  const spineY = H / 2;
  const parts: string[] = [`<line x1="30" y1="${spineY}" x2="${W - 200}" y2="${spineY}" stroke="#1f2328" stroke-width="3"/>`];
  parts.push(`<polygon points="${W - 200},${spineY - 10} ${W - 186},${spineY} ${W - 200},${spineY + 10}" fill="#1f2328"/>`);
  parts.push(`<rect x="${W - 182}" y="${spineY - 34}" width="170" height="68" rx="8" fill="#ffebe9" stroke="#cf222e"/>`);
  parts.push(
    `<foreignObject x="${W - 178}" y="${spineY - 30}" width="162" height="60"><div xmlns="http://www.w3.org/1999/xhtml" style="font:600 13px sans-serif;color:#1f2328;display:flex;align-items:center;justify-content:center;height:60px;text-align:center">${esc(effect || 'Problem')}</div></foreignObject>`,
  );
  const bone = (b: Outline, i: number, up: boolean) => {
    const x = 60 + i * colW + colW;
    const tipY = up ? spineY - half + 16 : spineY + half - 16;
    const tipX = x - 120;
    parts.push(`<line x1="${tipX}" y1="${tipY}" x2="${x}" y2="${spineY}" stroke="#57606a" stroke-width="2"/>`);
    parts.push(`<text x="${tipX}" y="${up ? tipY - 6 : tipY + 16}" font-size="13" font-weight="700" fill="#0969da" text-anchor="middle">${esc(clip(b.text, 26))}</text>`);
    b.children.forEach((c, k) => {
      const f = (k + 1) / (b.children.length + 1);
      const px = tipX + (x - tipX) * f;
      const py = tipY + (spineY - tipY) * f;
      parts.push(`<line x1="${px - 70}" y1="${py}" x2="${px}" y2="${py}" stroke="#8c959f"/>`);
      parts.push(`<text x="${px - 72}" y="${py + 4}" font-size="11" text-anchor="end" fill="#1f2328">${esc(clip(c.text, 30))}</text>`);
    });
  };
  top.forEach((b, i) => {
    bone(b, i, true);
  });
  bottom.forEach((b, i) => {
    bone(b, i, false);
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="sans-serif"><rect width="100%" height="100%" fill="#fff"/>${parts.join('')}</svg>`;
}

export interface Link {
  from: string;
  to: string;
  sign: '+' | '-' | '';
  label: string;
}

/** Reads "A -> B", "A -> B (+)", "A -> B (-)", "A -> B : label" lines. */
export function parseLinks(text: string): { nodes: string[]; links: Link[] } {
  const nodes: string[] = [];
  const links: Link[] = [];
  const add = (n: string) => {
    if (!nodes.includes(n)) nodes.push(n);
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(.+?)\s*(?:->|→|—>|=>)\s*(.+?)\s*(?:\((\+|-|−|same|opposite|s|o)\))?\s*(?::\s*(.+))?$/.exec(line);
    if (!m) {
      add(line);
      continue;
    }
    const from = (m[1] ?? '').trim();
    const to = (m[2] ?? '').trim();
    const raw3 = m[3] ?? '';
    const sign = raw3 === '+' || raw3 === 'same' || raw3 === 's' ? '+' : raw3 === '-' || raw3 === '−' || raw3 === 'opposite' || raw3 === 'o' ? '-' : '';
    add(from);
    add(to);
    links.push({ from, to, sign, label: (m[4] ?? '').trim() });
  }
  return { nodes, links };
}

/** Every simple loop (up to `limit`), each with whether it reinforces or balances: an odd number of "−" links balances. */
export function loops(nodes: string[], links: Link[], limit = 40): { path: string[]; kind: 'reinforcing' | 'balancing' | 'unsigned' }[] {
  const out: { path: string[]; kind: 'reinforcing' | 'balancing' | 'unsigned' }[] = [];
  const seen = new Set<string>();
  const next = (n: string) => links.filter((l) => l.from === n);
  for (const start of nodes) {
    const walk = (at: string, path: string[], used: Link[]) => {
      if (out.length >= limit) return;
      for (const l of next(at)) {
        if (l.to === start) {
          const ring = [...used, l];
          // Each loop starts at its earliest node, so it is found once; the id guards anyway.
          const canonical = path.reduce((best, n, i) => (n < (path[best] as string) ? i : best), 0);
          const id = [...path.slice(canonical), ...path.slice(0, canonical)].join('>');
          if (!seen.has(id)) {
            seen.add(id);
            const unsigned = ring.some((x) => !x.sign);
            const minus = ring.filter((x) => x.sign === '-').length;
            out.push({ path: [...path], kind: unsigned ? 'unsigned' : minus % 2 ? 'balancing' : 'reinforcing' });
          }
        } else if (!path.includes(l.to) && nodes.indexOf(l.to) > nodes.indexOf(start)) walk(l.to, [...path, l.to], [...used, l]);
      }
    };
    walk(start, [start], []);
  }
  return out;
}

/** Elements around a circle with curved arrows between them (connection circles, causal loops). */
export function circleSvg(nodes: string[], links: Link[], title: string): string {
  const n = Math.max(1, nodes.length);
  const R = Math.max(150, n * 22);
  const W = R * 2 + 320;
  const H = R * 2 + 140;
  const cx = W / 2;
  const cy = H / 2 + 10;
  const pos = new Map(nodes.map((name, i) => [name, [cx + R * Math.cos((2 * Math.PI * i) / n - Math.PI / 2), cy + R * Math.sin((2 * Math.PI * i) / n - Math.PI / 2)] as const]));
  const parts: string[] = [`<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="#d0d7de" stroke-dasharray="4 4"/>`];
  parts.push('<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#57606a"/></marker></defs>');
  for (const l of links) {
    const a = pos.get(l.from);
    const b = pos.get(l.to);
    if (!a || !b) continue;
    // Curve towards the centre, stopping short of the labels.
    const ax = a[0] + (cx - a[0]) * 0.06;
    const ay = a[1] + (cy - a[1]) * 0.06;
    const bx = b[0] + (cx - b[0]) * 0.06;
    const by = b[1] + (cy - b[1]) * 0.06;
    const mx = (ax + bx) / 2 + (cx - (ax + bx) / 2) * 0.35;
    const my = (ay + by) / 2 + (cy - (ay + by) / 2) * 0.35;
    const colour = l.sign === '-' ? '#cf222e' : l.sign === '+' ? '#1a7f37' : '#57606a';
    parts.push(
      `<path d="M${ax.toFixed(1)} ${ay.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}" fill="none" stroke="${colour}" stroke-width="1.6" marker-end="url(#arr)"/>`,
    );
    const tag = l.sign || l.label;
    if (tag)
      parts.push(
        `<text x="${((ax + 2 * mx + bx) / 4).toFixed(1)}" y="${((ay + 2 * my + by) / 4).toFixed(1)}" font-size="12" font-weight="700" fill="${colour}" text-anchor="middle">${esc(clip(tag, 18))}</text>`,
      );
  }
  for (const [name, [x, y]] of pos) {
    const left = x < cx - 4;
    parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="#0969da"/>`);
    parts.push(`<text x="${(x + (left ? -10 : 10)).toFixed(1)}" y="${(y + 4).toFixed(1)}" font-size="13" fill="#1f2328" text-anchor="${left ? 'end' : 'start'}">${esc(clip(name, 32))}</text>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="sans-serif"><rect width="100%" height="100%" fill="#fff"/><text x="16" y="24" font-size="15" font-weight="700" fill="#1f2328">${esc(title)}</text>${parts.join('')}</svg>`;
}

/** A labelled concept map: boxes and named relationships, laid out in layers. */
export function conceptSvg(nodes: string[], links: Link[], title: string): string {
  const ids = new Map(nodes.map((n, i) => [n, `c${i}`]));
  return graphSvg(
    nodes.map((n) => ({ id: ids.get(n) as string, label: n, shape: 'round' as const })),
    links.map((l) => ({ from: ids.get(l.from) as string, to: ids.get(l.to) as string, label: l.label || l.sign || undefined })),
    { title, direction: 'down' },
  );
}

export interface QuadItem {
  text: string;
  /** 0 top-left, 1 top-right, 2 bottom-left, 3 bottom-right. */
  q: number;
}

export function matrixSvg(title: string, axes: [string, string], names: [string, string, string, string], items: QuadItem[]): string {
  const W = 720;
  const H = 560;
  const fills = ['#dafbe1', '#ddf4ff', '#fff8c5', '#ffebe9'];
  const cells = [0, 1, 2, 3].map((q) => {
    const x = 70 + (q % 2) * 320;
    const y = 50 + Math.floor(q / 2) * 240;
    const list = items.filter((i) => i.q === q);
    const lines = list.slice(0, 9).map((i, k) => `<text x="${x + 14}" y="${y + 52 + k * 19}" font-size="13" fill="#1f2328">• ${esc(clip(i.text, 40))}</text>`);
    if (list.length > 9) lines.push(`<text x="${x + 14}" y="${y + 52 + 9 * 19}" font-size="12" fill="#57606a">and ${list.length - 9} more</text>`);
    return `<rect x="${x}" y="${y}" width="310" height="230" rx="8" fill="${fills[q]}"/><text x="${x + 14}" y="${y + 26}" font-size="14" font-weight="700" fill="#1f2328">${esc(names[q] ?? '')}</text>${lines.join('')}`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="sans-serif"><rect width="100%" height="100%" fill="#fff"/><text x="70" y="32" font-size="16" font-weight="700" fill="#1f2328">${esc(title)}</text>${cells.join('')}
<text x="${70 + 315}" y="${H - 8}" font-size="13" fill="#57606a" text-anchor="middle">${esc(axes[0])} →</text>
<text x="30" y="${50 + 235}" font-size="13" fill="#57606a" text-anchor="middle" transform="rotate(-90 30 ${50 + 235})">${esc(axes[1])} →</text></svg>`;
}

export interface Criterion {
  name: string;
  weight: number;
}

/** Weighted totals for a decision matrix: scores[option][criterion]. */
export function weighted(criteria: Criterion[], scores: number[][]): number[] {
  return scores.map((row) => criteria.reduce((a, c, j) => a + c.weight * (row[j] ?? 0), 0));
}

/** Zwicky box: "Parameter: option, option, …" lines into rows. */
export function parseZwicky(text: string): { name: string; options: string[] }[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const at = l.indexOf(':');
      return at < 0
        ? { name: l, options: [] }
        : {
            name: l.slice(0, at).trim(),
            options: l
              .slice(at + 1)
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          };
    });
}

export function combinations(rows: { options: string[] }[]): number {
  return rows.reduce((a, r) => a * Math.max(1, r.options.length), 1);
}
