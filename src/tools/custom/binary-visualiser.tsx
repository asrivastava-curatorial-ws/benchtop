/** Binary structure visualiser: a Kaitai Struct description laid over the hex of a file, with every field coloured and clickable. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { interpretKsy, type KsyNode } from '../../lib/kaitai';
import { pickFile } from '../../platform';
import { KSY, SAMPLE_HEX } from '../text/binary-format';
import { defineWorkspaceTool } from '../types';

const COLOURS = ['#1f6feb', '#2da44e', '#bf8700', '#cf222e', '#8250df', '#1b7c83', '#bc4c00', '#d4387d'];

interface Leaf {
  readonly path: string;
  readonly node: KsyNode;
  readonly colour: string;
}

export function leaves(node: KsyNode, path = ''): Leaf[] {
  const out: Leaf[] = [];
  const walk = (n: KsyNode, p: string) => {
    const here = p ? `${p}.${n.name}` : n.name;
    if (n.children?.length) for (const c of n.children) walk(c, here);
    else if (n.size > 0) out.push({ path: here, node: n, colour: COLOURS[out.length % COLOURS.length] as string });
  };
  walk(node, path);
  return out;
}

const show = (v: unknown): string => {
  if (v instanceof Uint8Array) return Array.from(v.subarray(0, 12), (b) => b.toString(16).padStart(2, '0')).join(' ') + (v.length > 12 ? ' …' : '');
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'string') return JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}…` : v);
  if (v === null || v === undefined || typeof v === 'object') return '';
  return String(v);
};

function Tree({ node, path, selected, onSelect }: { node: KsyNode; path: string; selected: string; onSelect: (p: string) => void }) {
  const here = path ? `${path}.${node.name}` : node.name;
  return (
    <li>
      <button type="button" class={selected === here ? 'is-active' : ''} onClick={() => onSelect(here)}>
        <span class="mono">{node.name}</span> <span class="ws-muted">{node.type}</span> {node.children?.length ? '' : <span class="mono">{show(node.value)}</span>}
        {node.enumName ? <span class="ws-muted"> ({node.enumName})</span> : null}
        <span class="ws-muted">
          {' '}
          @{node.offset}+{node.size}
        </span>
      </button>
      {node.children?.length ? (
        <ul>
          {node.children.map((c, i) => (
            <Tree key={`${c.name}${i}`} node={c} path={here} selected={selected} onSelect={onSelect} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function BinaryVisualiser() {
  const [bytes, setBytes] = useState(() => Uint8Array.from(SAMPLE_HEX.split(' ').map((h) => Number.parseInt(h, 16))));
  const [ksy, setKsy] = useState(KSY);
  const [selected, setSelected] = useState('');
  const [hover, setHover] = useState('');
  const [result, setResult] = useState<{ root: KsyNode; consumed: number } | { error: string } | null>(null);
  useEffect(() => {
    let live = true;
    void import('yaml').then(({ parse }) => {
      if (!live) return;
      try {
        const r = interpretKsy(parse(ksy), bytes, { maxRepeat: 20000 });
        setResult({ root: r.root, consumed: r.consumed });
      } catch (e) {
        setResult({ error: e instanceof Error ? e.message : String(e) });
      }
    });
    return () => {
      live = false;
    };
  }, [ksy, bytes]);
  const list = useMemo(() => (result && 'root' in result ? leaves(result.root) : []), [result]);
  const owner = useMemo(() => {
    const map = new Int32Array(Math.min(bytes.length, 65536)).fill(-1);
    list.forEach((l, i) => {
      for (let k = l.node.offset; k < Math.min(map.length, l.node.offset + l.node.size); k++) map[k] = i;
    });
    return map;
  }, [list, bytes]);
  const shown = Math.min(bytes.length, 65536);
  const rows = Math.ceil(shown / 16);
  const chosen = list.find((l) => l.path === selected || l.path.startsWith(`${selected}.`));
  const inSelection = (k: number): boolean => {
    if (!selected) return false;
    const i = owner[k] ?? -1;
    const p = i >= 0 ? list[i]?.path : undefined;
    return !!p && (p === selected || p.startsWith(`${selected}.`));
  };
  return (
    <section class="ws-main" data-testid="binary-visualiser">
      <div class="ws-toolbar">
        <button
          type="button"
          class="button button-small"
          onClick={() =>
            void pickFile('').then(async (f) => {
              if (f) setBytes(new Uint8Array(await f.arrayBuffer()));
            })
          }
        >
          Open file…
        </button>
        <button
          type="button"
          class="button button-small button-quiet"
          onClick={() =>
            void pickFile('.ksy,.yaml,.yml').then(async (f) => {
              if (f) setKsy(await f.text());
            })
          }
        >
          Open .ksy…
        </button>
        <span class="grow ws-muted" data-testid="bv-status">
          {bytes.length} bytes
          {result && 'root' in result ? ` · ${list.length} fields cover ${result.consumed} bytes` : ''}
          {bytes.length > 65536 ? ' · hex view shows the first 64 KB' : ''}
        </span>
        <span class="mono">{hover}</span>
      </div>
      {result && 'error' in result && <p class="tool-note is-warning">{result.error}</p>}
      <div class="ws-grid2">
        <div class="bv-hex mono" data-testid="bv-hex">
          {Array.from({ length: rows }, (_, r) => (
            <div key={r} class="ee-row">
              <span class="ws-muted">{(r * 16).toString(16).padStart(6, '0')}</span>
              {Array.from(bytes.subarray(r * 16, Math.min(shown, r * 16 + 16)), (b, i) => {
                const k = r * 16 + i;
                const leaf = list[owner[k] ?? -1];
                return (
                  <button
                    key={k}
                    type="button"
                    class={`ee-cell${inSelection(k) ? ' is-active' : ''}`}
                    style={leaf ? { background: `${leaf.colour}33`, borderBottom: `2px solid ${leaf.colour}` } : undefined}
                    title={leaf ? `${leaf.path} = ${show(leaf.node.value)}` : 'not described'}
                    onMouseEnter={() => setHover(leaf ? `${leaf.path} = ${show(leaf.node.value)}` : `0x${k.toString(16)}: not described`)}
                    onClick={() => leaf && setSelected(leaf.path)}
                  >
                    {b.toString(16).padStart(2, '0')}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div class="ws-col">
          {result && 'root' in result && (
            <ul class="ws-tree bv-tree" data-testid="bv-tree">
              <Tree node={result.root} path="" selected={selected} onSelect={setSelected} />
            </ul>
          )}
          {chosen && (
            <p class="tool-note">
              <span class="mono">{chosen.path}</span> — {chosen.node.type}, offset {chosen.node.offset}, {chosen.node.size} byte{chosen.node.size === 1 ? '' : 's'}:{' '}
              <span class="mono">{show(chosen.node.value)}</span>
            </p>
          )}
          <label>
            Format description (Kaitai Struct YAML)
            <textarea class="mono" rows={14} value={ksy} onInput={(e) => setKsy(e.currentTarget.value)} spellcheck={false} data-testid="bv-ksy" />
          </label>
        </div>
      </div>
    </section>
  );
}

export default defineWorkspaceTool(BinaryVisualiser);
