/** Network topology editor: devices and links on a canvas, an address plan check, and inventory, Mermaid, DOT and SVG exports. */
import { useMemo, useState } from 'preact/hooks';
import { type GraphEdge, type GraphNode, graphSvg } from '../../lib/graph-svg';
import { useDocument } from '../../lib/kv-store';
import { svgDataUrl } from '../../lib/markdown-doc';
import { pickFile, saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { type GEdge, type GNode, type GraphDoc, NodeEditor, type NodeKind, newId } from './_nodes';
import { Sure } from './_shared';

export interface Device {
  name: string;
  ip: string;
  vlan: string;
  notes: string;
}

const DEVICE_KINDS: Record<string, { title: string; icon: string; color: string; layer3: boolean }> = {
  internet: { title: 'Internet / WAN', icon: '☁', color: '#6e7781', layer3: true },
  router: { title: 'Router', icon: '⇄', color: '#0969da', layer3: true },
  firewall: { title: 'Firewall', icon: '🛡', color: '#cf222e', layer3: true },
  switch: { title: 'Switch', icon: '⇋', color: '#1a7f37', layer3: false },
  ap: { title: 'Wi-Fi access point', icon: '📶', color: '#8250df', layer3: false },
  server: { title: 'Server', icon: '🗄', color: '#9a6700', layer3: false },
  nas: { title: 'NAS / storage', icon: '💾', color: '#9a6700', layer3: false },
  pc: { title: 'Computer', icon: '🖥', color: '#57606a', layer3: false },
  phone: { title: 'Phone / tablet', icon: '📱', color: '#57606a', layer3: false },
  printer: { title: 'Printer', icon: '🖨', color: '#57606a', layer3: false },
  camera: { title: 'IP camera', icon: '📷', color: '#57606a', layer3: false },
  plc: { title: 'PLC / controller', icon: '⚙', color: '#bc4c00', layer3: false },
  iot: { title: 'Sensor / IoT', icon: '◉', color: '#bc4c00', layer3: false },
  display: { title: 'Display / kiosk', icon: '▭', color: '#57606a', layer3: false },
};

const KINDS: Record<string, NodeKind<Device>> = Object.fromEntries(
  Object.entries(DEVICE_KINDS).map(([k, v]) => [k, { title: `${v.icon} ${v.title}`, inputs: [], outputs: ['net'], color: v.color, width: 170 }]),
);

const dev = (id: string, type: string, x: number, y: number, name: string, ip: string): GNode<Device> => ({ id, type, x, y, data: { name, ip, vlan: '', notes: '' } });
const link = (id: string, a: string, b: string, label = ''): GEdge => ({ id, from: { node: a, port: 'net' }, to: { node: b, port: 'net' }, label });

function starter(): GraphDoc<Device> {
  return {
    nodes: [
      dev('wan', 'internet', 40, 160, 'ISP uplink', ''),
      dev('fw', 'firewall', 250, 160, 'Gateway', '192.168.10.1/24'),
      dev('sw', 'switch', 470, 160, 'Core switch', '192.168.10.2/24'),
      dev('srv', 'server', 700, 40, 'Collection server', '192.168.10.20/24'),
      dev('ap', 'ap', 700, 160, 'Gallery Wi-Fi', '192.168.10.30/24'),
      dev('k1', 'display', 700, 280, 'Kiosk 1', '192.168.10.51/24'),
      dev('plc', 'plc', 470, 330, 'Exhibit PLC', '192.168.20.5/24'),
    ],
    edges: [link('e1', 'wan', 'fw', 'fibre'), link('e2', 'fw', 'sw', '1 Gb/s'), link('e3', 'sw', 'srv', '1 Gb/s'), link('e4', 'sw', 'ap', 'PoE'), link('e5', 'sw', 'k1'), link('e6', 'sw', 'plc')],
  };
}

/** Parses "a.b.c.d" or "a.b.c.d/n" into a number and prefix length. */
export function parseIp(text: string): { ip: number; prefix: number | null } | null {
  const m = /^\s*(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?\s*$/.exec(text);
  if (!m) return null;
  const parts = m.slice(1, 5).map(Number);
  if (parts.some((p) => p > 255)) return null;
  const prefix = m[5] === undefined ? null : Number(m[5]);
  if (prefix !== null && prefix > 32) return null;
  return { ip: parts.reduce((a, p) => a * 256 + p, 0), prefix };
}

const networkOf = (ip: number, prefix: number): number => (prefix === 0 ? 0 : Math.floor(ip / 2 ** (32 - prefix)) * 2 ** (32 - prefix));
export const formatIp = (n: number): string => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join('.');

/** Problems with the address plan: duplicates, devices on the wrong subnet for their segment, loose devices. */
export function checkNetwork(doc: GraphDoc<Device>): string[] {
  const problems: string[] = [];
  const byIp = new Map<number, string[]>();
  const names = new Map<string, number>();
  for (const n of doc.nodes) {
    names.set(n.data.name.toLowerCase(), (names.get(n.data.name.toLowerCase()) ?? 0) + 1);
    if (!n.data.ip.trim()) continue;
    const p = parseIp(n.data.ip);
    if (!p) {
      problems.push(`${n.data.name}: "${n.data.ip}" is not an IPv4 address.`);
      continue;
    }
    byIp.set(p.ip, [...(byIp.get(p.ip) ?? []), n.data.name]);
    if (p.prefix !== null && p.prefix < 31) {
      const net = networkOf(p.ip, p.prefix);
      if (p.ip === net) problems.push(`${n.data.name} uses the network address ${formatIp(net)}.`);
      if (p.ip === net + 2 ** (32 - p.prefix) - 1) problems.push(`${n.data.name} uses the broadcast address ${formatIp(p.ip)}.`);
    }
  }
  for (const [ip, who] of byIp) if (who.length > 1) problems.push(`${formatIp(ip)} is used by ${who.join(' and ')}.`);
  for (const [name, count] of names) if (count > 1) problems.push(`${count} devices are called "${name}".`);
  const linked = new Set(doc.edges.flatMap((e) => [e.from.node, e.to.node]));
  for (const n of doc.nodes) if (!linked.has(n.id) && doc.nodes.length > 1) problems.push(`${n.data.name} is not connected to anything.`);
  // Layer-2 segments: what is reachable without passing a router, firewall or the WAN.
  const isL3 = (id: string) => DEVICE_KINDS[doc.nodes.find((n) => n.id === id)?.type ?? '']?.layer3 ?? false;
  const seen = new Set<string>();
  for (const start of doc.nodes) {
    if (seen.has(start.id) || isL3(start.id)) continue;
    const segment: GNode<Device>[] = [];
    const stack = [start.id];
    const gateways = new Set<string>();
    while (stack.length) {
      const id = stack.pop() as string;
      if (seen.has(id)) continue;
      seen.add(id);
      const node = doc.nodes.find((n) => n.id === id);
      if (node) segment.push(node);
      for (const e of doc.edges) {
        const other = e.from.node === id ? e.to.node : e.to.node === id ? e.from.node : null;
        if (!other) continue;
        if (isL3(other)) gateways.add(other);
        else if (!seen.has(other)) stack.push(other);
      }
    }
    const nets = new Map<string, string[]>();
    for (const n of segment) {
      const p = parseIp(n.data.ip);
      if (!p || p.prefix === null) continue;
      const key = `${formatIp(networkOf(p.ip, p.prefix))}/${p.prefix}`;
      nets.set(key, [...(nets.get(key) ?? []), `${n.data.name} (${formatIp(p.ip)})`]);
    }
    // A gateway interface in this segment's subnet is fine; the most common subnet wins.
    if (nets.size > 1) {
      const [main] = [...nets.entries()].sort((a, b) => b[1].length - a[1].length);
      for (const [net, who] of nets)
        if (net !== main?.[0])
          problems.push(
            `${who.join(', ')} ${who.length > 1 ? 'are' : 'is'} on ${net} but ${who.length > 1 ? 'share' : 'shares'} a segment with ${main?.[0]}; without a router the two subnets cannot reach each other.`,
          );
    }
    if (segment.length > 1 && gateways.size === 0 && nets.size > 0) problems.push(`The segment with ${segment[0]?.data.name} has no router or firewall, so it cannot reach other networks.`);
  }
  return problems;
}

export function inventoryCsv(doc: GraphDoc<Device>): string {
  const cell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const rows = [['Name', 'Type', 'IP address', 'VLAN', 'Links', 'Notes']];
  for (const n of doc.nodes) {
    const peers = doc.edges.filter((e) => e.from.node === n.id || e.to.node === n.id).map((e) => doc.nodes.find((m) => m.id === (e.from.node === n.id ? e.to.node : e.from.node))?.data.name ?? '?');
    rows.push([n.data.name, DEVICE_KINDS[n.type]?.title ?? n.type, n.data.ip, n.data.vlan, peers.join('; '), n.data.notes]);
  }
  return rows.map((r) => r.map(cell).join(',')).join('\n');
}

export function toMermaid(doc: GraphDoc<Device>): string {
  const id = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '_');
  const lines = ['graph LR'];
  for (const n of doc.nodes) lines.push(`  ${id(n.id)}["${DEVICE_KINDS[n.type]?.icon ?? ''} ${n.data.name.replace(/"/g, "'")}${n.data.ip ? `<br/>${n.data.ip}` : ''}"]`);
  for (const e of doc.edges) lines.push(`  ${id(e.from.node)} ---${e.label ? `|${e.label.replace(/\|/g, '/')}|` : ''} ${id(e.to.node)}`);
  return lines.join('\n');
}

function NetworkTopology() {
  const [doc, setDoc, ready] = useDocument<GraphDoc<Device>>('network-topology', starter, (v) => (v && Array.isArray((v as GraphDoc<Device>).nodes) ? (v as GraphDoc<Device>) : null));
  const [selected, setSelected] = useState('');
  const [edge, setEdge] = useState('');
  const [kind, setKind] = useState('pc');
  const problems = useMemo(() => checkNetwork(doc), [doc]);
  const node = doc.nodes.find((n) => n.id === selected);
  const chosenEdge = doc.edges.find((e) => e.id === edge);
  if (!ready) return <p class="ws-muted">Opening…</p>;
  const update = (patch: Partial<Device>): void => setDoc({ ...doc, nodes: doc.nodes.map((n) => (n.id === selected ? { ...n, data: { ...n.data, ...patch } } : n)) });
  const exportSvg = (): string => {
    const nodes: GraphNode[] = doc.nodes.map((n) => ({
      id: n.id,
      label: `${DEVICE_KINDS[n.type]?.icon ?? ''} ${n.data.name}`,
      sub: n.data.ip || undefined,
      shape: n.type === 'internet' ? 'ellipse' : DEVICE_KINDS[n.type]?.layer3 ? 'round' : 'box',
      group: DEVICE_KINDS[n.type]?.layer3 ? 1 : 0,
    }));
    const edges: GraphEdge[] = doc.edges.map((e) => ({ from: e.from.node, to: e.to.node, label: e.label || undefined }));
    return graphSvg(nodes, edges, { title: 'Network topology', direction: 'right' });
  };
  return (
    <section class="ws-main" data-testid="network-topology">
      <div class="ws-toolbar">
        <select value={kind} aria-label="Device type" onChange={(e) => setKind(e.currentTarget.value)}>
          {Object.entries(DEVICE_KINDS).map(([k, v]) => (
            <option key={k} value={k}>
              {v.icon} {v.title}
            </option>
          ))}
        </select>
        <button
          type="button"
          class="button button-small"
          data-testid="nt-add"
          onClick={() => {
            const id = newId('d');
            setDoc({
              ...doc,
              nodes: [
                ...doc.nodes,
                dev(id, kind, 60 + (doc.nodes.length % 5) * 40, 60 + (doc.nodes.length % 7) * 30, `${DEVICE_KINDS[kind]?.title ?? kind} ${doc.nodes.filter((n) => n.type === kind).length + 1}`, ''),
              ],
            });
            setSelected(id);
          }}
        >
          Add device
        </button>
        <span class="ws-muted grow">Drag from one device's dot to another's to link them.</span>
        <button
          type="button"
          class="button button-small button-quiet"
          onClick={() =>
            void pickFile('.json').then(async (f) => {
              if (!f) return;
              const next = JSON.parse(await f.text()) as GraphDoc<Device>;
              if (Array.isArray(next.nodes) && Array.isArray(next.edges)) setDoc(next);
            })
          }
        >
          Open
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('network.json', JSON.stringify(doc, null, 2), 'application/json')}>
          Save
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('inventory.csv', inventoryCsv(doc), 'text/csv')}>
          Inventory CSV
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('network.mmd', toMermaid(doc), 'text/plain')}>
          Mermaid
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('network.svg', exportSvg(), 'image/svg+xml')}>
          SVG
        </button>
      </div>
      <NodeEditor<Device>
        doc={doc}
        kinds={KINDS}
        onChange={setDoc}
        selected={selected}
        onSelect={(id) => {
          setSelected(id);
          setEdge('');
        }}
        onEdgeClick={(e) => {
          setEdge(e.id);
          setSelected('');
        }}
        undirected
        testId="nt-graph"
        height={460}
        body={(n) => (
          <div class="ne-body-text">
            <strong>{n.data.name}</strong>
            {n.data.ip && <div class="mono">{n.data.ip}</div>}
            {n.data.vlan && <div class="ws-muted">VLAN {n.data.vlan}</div>}
          </div>
        )}
      />
      <div class="ws-grid2">
        <div class="ws-col">
          {node && (
            <>
              <strong>{DEVICE_KINDS[node.type]?.title}</strong>
              <label>
                Name
                <input value={node.data.name} onInput={(e) => update({ name: e.currentTarget.value })} />
              </label>
              <label>
                IPv4 address (with /prefix for the subnet)
                <input class="mono" value={node.data.ip} placeholder="192.168.1.10/24" onInput={(e) => update({ ip: e.currentTarget.value })} data-testid="nt-ip" />
              </label>
              <label>
                VLAN
                <input class="mono" value={node.data.vlan} onInput={(e) => update({ vlan: e.currentTarget.value })} />
              </label>
              <label>
                Notes
                <textarea rows={2} value={node.data.notes} onInput={(e) => update({ notes: e.currentTarget.value })} />
              </label>
              <Sure
                class="button button-small button-quiet"
                sure={`Remove ${node.data.name}?`}
                onConfirm={() => {
                  setDoc({ nodes: doc.nodes.filter((n) => n.id !== node.id), edges: doc.edges.filter((e) => e.from.node !== node.id && e.to.node !== node.id) });
                  setSelected('');
                }}
              >
                Remove device
              </Sure>
            </>
          )}
          {chosenEdge && (
            <>
              <label>
                Link label (speed, cable, VLANs)
                <input value={chosenEdge.label ?? ''} onInput={(e) => setDoc({ ...doc, edges: doc.edges.map((x) => (x.id === edge ? { ...x, label: e.currentTarget.value } : x)) })} />
              </label>
              <button
                type="button"
                class="button button-small button-quiet"
                onClick={() => {
                  setDoc({ ...doc, edges: doc.edges.filter((x) => x.id !== edge) });
                  setEdge('');
                }}
              >
                Remove link
              </button>
            </>
          )}
          {!node && !chosenEdge && <p class="ws-muted">Select a device or a link to edit it.</p>}
        </div>
        <div class="ws-col" data-testid="nt-checks">
          <strong>Address plan</strong>
          {problems.length === 0 ? (
            <p class="tool-note">No problems found.</p>
          ) : (
            problems.map((p) => (
              <p key={p} class="tool-note is-warning">
                {p}
              </p>
            ))
          )}
          <img src={svgDataUrl(exportSvg())} alt="Layered drawing of the network" style={{ maxWidth: '100%', background: '#fff', borderRadius: '6px' }} />
        </div>
      </div>
    </section>
  );
}

export default defineWorkspaceTool(NetworkTopology);
