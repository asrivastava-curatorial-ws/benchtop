/** URDF editor: links and joints as a tree with forms, a 3D preview with joint sliders, and URDF XML in and out. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useDocument } from '../../lib/kv-store';
import { pickFile, saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';

export type Shape = 'box' | 'cylinder' | 'sphere' | 'none';
export interface Link {
  name: string;
  shape: Shape;
  /** box: x y z; cylinder: radius length; sphere: radius */
  size: number[];
  colour: string;
  xyz: number[];
  rpy: number[];
  mass: number;
}
export type JointType = 'fixed' | 'revolute' | 'continuous' | 'prismatic';
export interface Joint {
  name: string;
  type: JointType;
  parent: string;
  child: string;
  xyz: number[];
  rpy: number[];
  axis: number[];
  lower: number;
  upper: number;
}
export interface Robot {
  name: string;
  links: Link[];
  joints: Joint[];
}

const link = (name: string, shape: Shape, size: number[], colour: string, xyz = [0, 0, 0]): Link => ({ name, shape, size, colour, xyz, rpy: [0, 0, 0], mass: 1 });
const joint = (name: string, type: JointType, parent: string, child: string, xyz: number[], axis = [0, 0, 1], lower = -1.57, upper = 1.57): Joint => ({
  name,
  type,
  parent,
  child,
  xyz,
  rpy: [0, 0, 0],
  axis,
  lower,
  upper,
});

const STARTER: Robot = {
  name: 'demo_arm',
  links: [
    link('base_link', 'cylinder', [0.12, 0.05], '#6e7781', [0, 0, 0.025]),
    link('shoulder', 'cylinder', [0.05, 0.3], '#f0883e', [0, 0, 0.15]),
    link('upper_arm', 'box', [0.05, 0.05, 0.25], '#2f81f7', [0, 0, 0.125]),
    link('forearm', 'box', [0.04, 0.04, 0.2], '#2f81f7', [0, 0, 0.1]),
    link('gripper', 'sphere', [0.035], '#3fb950'),
  ],
  joints: [
    joint('base_yaw', 'revolute', 'base_link', 'shoulder', [0, 0, 0.05], [0, 0, 1], -3.14, 3.14),
    joint('shoulder_pitch', 'revolute', 'shoulder', 'upper_arm', [0, 0, 0.3], [0, 1, 0]),
    joint('elbow', 'revolute', 'upper_arm', 'forearm', [0, 0, 0.25], [0, 1, 0], -2.4, 2.4),
    joint('wrist', 'fixed', 'forearm', 'gripper', [0, 0, 0.22]),
  ],
};

const nums = (s: string | null | undefined, n: number, fallback = 0): number[] => {
  const v = (s ?? '').trim().split(/\s+/).map(Number);
  return Array.from({ length: n }, (_, i) => (Number.isFinite(v[i]) ? (v[i] as number) : fallback));
};
const fmt = (a: number[]): string => a.map((x) => Number(x.toFixed(6))).join(' ');

export function parseUrdf(xml: string): Robot {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('This is not well-formed XML.');
  const robot = doc.querySelector('robot');
  if (!robot) throw new Error('There is no <robot> element.');
  const materials = new Map<string, string>();
  for (const m of robot.querySelectorAll(':scope > material')) {
    const rgba = nums(m.querySelector('color')?.getAttribute('rgba'), 4, 1);
    materials.set(m.getAttribute('name') ?? '', toHex(rgba));
  }
  const links = [...robot.querySelectorAll(':scope > link')].map((l): Link => {
    const v = l.querySelector('visual');
    const g = v?.querySelector('geometry');
    const box = g?.querySelector('box');
    const cyl = g?.querySelector('cylinder');
    const sph = g?.querySelector('sphere');
    const mat = v?.querySelector('material');
    const rgba = mat?.querySelector('color')?.getAttribute('rgba');
    return {
      name: l.getAttribute('name') ?? 'link',
      shape: box ? 'box' : cyl ? 'cylinder' : sph ? 'sphere' : 'none',
      size: box
        ? nums(box.getAttribute('size'), 3, 0.1)
        : cyl
          ? [Number(cyl.getAttribute('radius') ?? 0.05), Number(cyl.getAttribute('length') ?? 0.1)]
          : sph
            ? [Number(sph.getAttribute('radius') ?? 0.05)]
            : [],
      colour: rgba ? toHex(nums(rgba, 4, 1)) : (materials.get(mat?.getAttribute('name') ?? '') ?? '#8c959f'),
      xyz: nums(v?.querySelector('origin')?.getAttribute('xyz'), 3),
      rpy: nums(v?.querySelector('origin')?.getAttribute('rpy'), 3),
      mass: Number(l.querySelector('inertial > mass')?.getAttribute('value') ?? 1),
    };
  });
  const joints = [...robot.querySelectorAll(':scope > joint')].map(
    (j): Joint => ({
      name: j.getAttribute('name') ?? 'joint',
      type: (['fixed', 'revolute', 'continuous', 'prismatic'].includes(j.getAttribute('type') ?? '') ? j.getAttribute('type') : 'fixed') as JointType,
      parent: j.querySelector('parent')?.getAttribute('link') ?? '',
      child: j.querySelector('child')?.getAttribute('link') ?? '',
      xyz: nums(j.querySelector('origin')?.getAttribute('xyz'), 3),
      rpy: nums(j.querySelector('origin')?.getAttribute('rpy'), 3),
      axis: nums(j.querySelector('axis')?.getAttribute('xyz'), 3, 0).some((x) => x !== 0) ? nums(j.querySelector('axis')?.getAttribute('xyz'), 3, 0) : [1, 0, 0],
      lower: Number(j.querySelector('limit')?.getAttribute('lower') ?? -1.57),
      upper: Number(j.querySelector('limit')?.getAttribute('upper') ?? 1.57),
    }),
  );
  return { name: robot.getAttribute('name') ?? 'robot', links, joints };
}

const toHex = (rgba: number[]): string =>
  `#${rgba
    .slice(0, 3)
    .map((x) =>
      Math.round(Math.max(0, Math.min(1, x)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
const toRgba = (hex: string): string => {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  return fmt([((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1]);
};
const attr = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function toUrdf(r: Robot): string {
  const out = ['<?xml version="1.0"?>', `<robot name="${attr(r.name)}">`];
  for (const l of r.links) {
    out.push(`  <link name="${attr(l.name)}">`);
    if (l.shape !== 'none') {
      const geom =
        l.shape === 'box'
          ? `<box size="${fmt(l.size)}"/>`
          : l.shape === 'cylinder'
            ? `<cylinder radius="${l.size[0] ?? 0.05}" length="${l.size[1] ?? 0.1}"/>`
            : `<sphere radius="${l.size[0] ?? 0.05}"/>`;
      const origin = `<origin xyz="${fmt(l.xyz)}" rpy="${fmt(l.rpy)}"/>`;
      out.push(`    <visual>\n      ${origin}\n      <geometry>${geom}</geometry>\n      <material name="${attr(l.name)}_colour"><color rgba="${toRgba(l.colour)}"/></material>\n    </visual>`);
      out.push(`    <collision>\n      ${origin}\n      <geometry>${geom}</geometry>\n    </collision>`);
    }
    out.push(`    <inertial>\n      <mass value="${l.mass}"/>\n      <inertia ixx="0.001" ixy="0" ixz="0" iyy="0.001" iyz="0" izz="0.001"/>\n    </inertial>`);
    out.push('  </link>');
  }
  for (const j of r.joints) {
    out.push(`  <joint name="${attr(j.name)}" type="${j.type}">`);
    out.push(`    <parent link="${attr(j.parent)}"/>\n    <child link="${attr(j.child)}"/>\n    <origin xyz="${fmt(j.xyz)}" rpy="${fmt(j.rpy)}"/>`);
    if (j.type !== 'fixed') out.push(`    <axis xyz="${fmt(j.axis)}"/>`);
    if (j.type === 'revolute' || j.type === 'prismatic') out.push(`    <limit lower="${j.lower}" upper="${j.upper}" effort="10" velocity="1"/>`);
    out.push('  </joint>');
  }
  out.push('</robot>');
  return `${out.join('\n')}\n`;
}

export function checkRobot(r: Robot): string[] {
  const problems: string[] = [];
  const names = new Set(r.links.map((l) => l.name));
  const children = new Map<string, number>();
  for (const j of r.joints) {
    if (!names.has(j.parent)) problems.push(`${j.name}: parent link "${j.parent}" does not exist.`);
    if (!names.has(j.child)) problems.push(`${j.name}: child link "${j.child}" does not exist.`);
    children.set(j.child, (children.get(j.child) ?? 0) + 1);
    if (j.type !== 'fixed' && Math.hypot(...j.axis) < 1e-9) problems.push(`${j.name} has a zero axis.`);
    if ((j.type === 'revolute' || j.type === 'prismatic') && j.lower > j.upper) problems.push(`${j.name}: lower limit is above the upper limit.`);
  }
  for (const [c, n] of children) if (n > 1) problems.push(`${c} is the child of ${n} joints; a URDF must be a tree.`);
  const roots = r.links.filter((l) => !children.has(l.name));
  if (roots.length !== 1)
    problems.push(roots.length ? `There are ${roots.length} root links (${roots.map((l) => l.name).join(', ')}); a URDF has one.` : 'Every link has a parent, so the joints form a loop.');
  if (new Set(r.links.map((l) => l.name)).size !== r.links.length) problems.push('Two links have the same name.');
  return problems;
}

function Preview({ robot, q }: { robot: Robot; q: Record<string, number> }) {
  const host = useRef<HTMLDivElement>(null);
  const state = useRef<{ render: (robot: Robot, q: Record<string, number>) => void; dispose: () => void } | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([import('three'), import('three/examples/jsm/controls/OrbitControls.js')]).then(([THREE, { OrbitControls }]) => {
      const el = host.current;
      if (!live || !el) return;
      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true });
      } catch {
        el.textContent = 'The 3D preview needs WebGL, which this system web view does not offer. Editing and URDF export still work.';
        return;
      }
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
      renderer.setSize(el.clientWidth || 480, 380);
      el.append(renderer.domElement);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#0d1117');
      const camera = new THREE.PerspectiveCamera(45, (el.clientWidth || 480) / 380, 0.01, 50);
      camera.position.set(0.9, 0.7, 0.9);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(0, 0.25, 0);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 2.2));
      const sun = new THREE.DirectionalLight(0xffffff, 1.6);
      sun.position.set(2, 3, 1);
      scene.add(sun);
      scene.add(new THREE.GridHelper(2, 20, 0x30363d, 0x21262d));
      const world = new THREE.Group();
      world.rotation.x = -Math.PI / 2; // ROS is Z-up
      scene.add(world);
      const render = (r: Robot, angles: Record<string, number>) => {
        world.clear();
        world.add(new THREE.AxesHelper(0.15));
        const groups = new Map<string, InstanceType<typeof THREE.Group>>();
        for (const l of r.links) {
          const g = new THREE.Group();
          groups.set(l.name, g);
          if (l.shape === 'none') continue;
          const geom =
            l.shape === 'box'
              ? new THREE.BoxGeometry(l.size[0] ?? 0.1, l.size[1] ?? 0.1, l.size[2] ?? 0.1)
              : l.shape === 'cylinder'
                ? new THREE.CylinderGeometry(l.size[0] ?? 0.05, l.size[0] ?? 0.05, l.size[1] ?? 0.1, 32)
                : new THREE.SphereGeometry(l.size[0] ?? 0.05, 32, 16);
          if (l.shape === 'cylinder') geom.rotateX(Math.PI / 2); // URDF cylinders run along Z
          const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: l.colour, roughness: 0.55, metalness: 0.1 }));
          mesh.position.set(l.xyz[0] ?? 0, l.xyz[1] ?? 0, l.xyz[2] ?? 0);
          mesh.rotation.set(l.rpy[0] ?? 0, l.rpy[1] ?? 0, l.rpy[2] ?? 0, 'ZYX');
          g.add(mesh);
        }
        const hasParent = new Set(r.joints.map((j) => j.child));
        for (const l of r.links) if (!hasParent.has(l.name)) world.add(groups.get(l.name) as InstanceType<typeof THREE.Group>);
        for (const j of r.joints) {
          const parent = groups.get(j.parent);
          const child = groups.get(j.child);
          if (!parent || !child || child.parent) continue;
          const frame = new THREE.Group();
          frame.position.set(j.xyz[0] ?? 0, j.xyz[1] ?? 0, j.xyz[2] ?? 0);
          frame.rotation.set(j.rpy[0] ?? 0, j.rpy[1] ?? 0, j.rpy[2] ?? 0, 'ZYX');
          const motion = new THREE.Group();
          const axis = new THREE.Vector3(j.axis[0] ?? 0, j.axis[1] ?? 0, j.axis[2] ?? 1).normalize();
          const value = angles[j.name] ?? 0;
          if (j.type === 'revolute' || j.type === 'continuous') motion.quaternion.setFromAxisAngle(axis, value);
          if (j.type === 'prismatic') motion.position.copy(axis.multiplyScalar(value));
          frame.add(motion);
          motion.add(child);
          parent.add(frame);
        }
      };
      let raf = 0;
      const loop = () => {
        controls.update();
        renderer.render(scene, camera);
        raf = requestAnimationFrame(loop);
      };
      loop();
      state.current = {
        render,
        dispose: () => {
          cancelAnimationFrame(raf);
          controls.dispose();
          renderer.dispose();
          renderer.domElement.remove();
        },
      };
      render(robot, q);
    });
    return () => {
      live = false;
      state.current?.dispose();
    };
  }, []);
  useEffect(() => state.current?.render(robot, q), [robot, q]);
  return <div ref={host} class="urdf-view" data-testid="urdf-view" />;
}

function UrdfEditor() {
  const [robot, setRobot, ready] = useDocument<Robot>(
    'urdf-editor',
    () => STARTER,
    (v) => (v && Array.isArray((v as Robot).links) ? (v as Robot) : null),
  );
  const [q, setQ] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<{ kind: 'link' | 'joint'; index: number }>({ kind: 'link', index: 0 });
  const [error, setError] = useState('');
  const problems = useMemo(() => checkRobot(robot), [robot]);
  if (!ready) return <p class="ws-muted">Opening…</p>;
  const l = selected.kind === 'link' ? robot.links[selected.index] : undefined;
  const j = selected.kind === 'joint' ? robot.joints[selected.index] : undefined;
  const setLink = (patch: Partial<Link>) => setRobot({ ...robot, links: robot.links.map((x, i) => (i === selected.index ? { ...x, ...patch } : x)) });
  const setJoint = (patch: Partial<Joint>) => setRobot({ ...robot, joints: robot.joints.map((x, i) => (i === selected.index ? { ...x, ...patch } : x)) });
  const vec = (label: string, value: number[], onChange: (v: number[]) => void) => (
    <label>
      {label}
      <input class="mono" value={fmt(value)} onChange={(e) => onChange(nums(e.currentTarget.value, value.length))} />
    </label>
  );
  // The tree: links nested under the joints that hold them.
  const children = (name: string) => robot.joints.map((x, i) => [x, i] as const).filter(([x]) => x.parent === name);
  // One flat list of links and joints, indented by depth, so the tree is a proper list.
  const tree = (name: string, depth: number): preact.ComponentChildren[] => {
    const li = robot.links.findIndex((x) => x.name === name);
    const items: preact.ComponentChildren[] = [
      <li key={`link:${name}:${depth}`} style={{ paddingLeft: `${depth * 14}px` }}>
        <button type="button" class={selected.kind === 'link' && selected.index === li ? 'is-active' : ''} onClick={() => setSelected({ kind: 'link', index: li })}>
          ▭ {name}
        </button>
      </li>,
    ];
    for (const [x, i] of children(name)) {
      items.push(
        <li key={`joint:${x.name}:${i}`} style={{ paddingLeft: `${depth * 14 + 7}px` }}>
          <button type="button" class={selected.kind === 'joint' && selected.index === i ? 'is-active' : ''} onClick={() => setSelected({ kind: 'joint', index: i })}>
            ⟳ {x.name} <span class="ws-muted">{x.type}</span>
          </button>
        </li>,
      );
      if (depth < 30) items.push(...tree(x.child, depth + 1));
    }
    return items;
  };
  const roots = robot.links.filter((x) => !robot.joints.some((y) => y.child === x.name));
  return (
    <section class="ws-main" data-testid="urdf-editor">
      <div class="ws-toolbar">
        <input class="mono" value={robot.name} aria-label="Robot name" onInput={(e) => setRobot({ ...robot, name: e.currentTarget.value })} />
        <button
          type="button"
          class="button button-small"
          data-testid="urdf-add"
          onClick={() => {
            const parent = l?.name ?? j?.child ?? robot.links[0]?.name ?? 'base_link';
            const name = `link${robot.links.length + 1}`;
            setRobot({
              ...robot,
              links: [...robot.links, link(name, 'box', [0.05, 0.05, 0.1], '#8c959f', [0, 0, 0.05])],
              joints: [...robot.joints, joint(`${name}_joint`, 'revolute', parent, name, [0, 0, 0.1])],
            });
            setSelected({ kind: 'link', index: robot.links.length });
          }}
        >
          Add link with joint
        </button>
        <span class="grow" />
        <button
          type="button"
          class="button button-small button-quiet"
          onClick={() =>
            void pickFile('.urdf,.xml').then(async (f) => {
              if (!f) return;
              try {
                setRobot(parseUrdf(await f.text()));
                setQ({});
                setError('');
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              }
            })
          }
        >
          Open URDF
        </button>
        <button type="button" class="button button-small" onClick={() => void saveFile(`${robot.name}.urdf`, toUrdf(robot), 'application/xml')}>
          Save URDF
        </button>
      </div>
      {error && <p class="tool-note is-warning">{error}</p>}
      {problems.map((p) => (
        <p key={p} class="tool-note is-warning">
          {p}
        </p>
      ))}
      <div class="ws-grid2">
        <div class="ws-col">
          <Preview robot={robot} q={q} />
          {robot.joints
            .filter((x) => x.type !== 'fixed')
            .map((x) => {
              const lo = x.type === 'continuous' ? -Math.PI : x.lower;
              const hi = x.type === 'continuous' ? Math.PI : x.upper;
              return (
                <label key={x.name} class="ws-toolbar">
                  <span style={{ minWidth: '9em' }}>{x.name}</span>
                  <input type="range" class="grow" min={lo} max={hi} step={(hi - lo) / 200 || 0.01} value={q[x.name] ?? 0} onInput={(e) => setQ({ ...q, [x.name]: Number(e.currentTarget.value) })} />
                  <span class="mono">{x.type === 'prismatic' ? `${(q[x.name] ?? 0).toFixed(3)} m` : `${(((q[x.name] ?? 0) * 180) / Math.PI).toFixed(0)}°`}</span>
                </label>
              );
            })}
        </div>
        <div class="ws-col">
          <ul class="ws-tree" data-testid="urdf-tree">
            {roots.flatMap((r) => tree(r.name, 0))}
          </ul>
          {l && (
            <>
              <label>
                Link name
                <input
                  class="mono"
                  value={l.name}
                  onChange={(e) => {
                    const name = e.currentTarget.value.trim() || l.name;
                    setRobot({
                      ...robot,
                      links: robot.links.map((x, i) => (i === selected.index ? { ...x, name } : x)),
                      joints: robot.joints.map((x) => ({ ...x, parent: x.parent === l.name ? name : x.parent, child: x.child === l.name ? name : x.child })),
                    });
                  }}
                />
              </label>
              <div class="ws-toolbar">
                <select
                  value={l.shape}
                  aria-label="Shape"
                  onChange={(e) => {
                    const shape = e.currentTarget.value as Shape;
                    setLink({ shape, size: shape === 'box' ? [0.05, 0.05, 0.1] : shape === 'cylinder' ? [0.03, 0.1] : shape === 'sphere' ? [0.04] : [] });
                  }}
                >
                  <option value="box">box</option>
                  <option value="cylinder">cylinder</option>
                  <option value="sphere">sphere</option>
                  <option value="none">no visual</option>
                </select>
                <input type="color" value={l.colour} aria-label="Colour" onInput={(e) => setLink({ colour: e.currentTarget.value })} />
              </div>
              {l.shape !== 'none' && vec(l.shape === 'box' ? 'Size x y z (m)' : l.shape === 'cylinder' ? 'Radius, length (m)' : 'Radius (m)', l.size, (size) => setLink({ size }))}
              {vec('Visual origin xyz (m)', l.xyz, (xyz) => setLink({ xyz }))}
              {vec('Visual origin rpy (rad)', l.rpy, (rpy) => setLink({ rpy }))}
              <label>
                Mass (kg)
                <input class="mono" type="number" step="0.01" value={l.mass} onInput={(e) => setLink({ mass: Number(e.currentTarget.value) || 0 })} />
              </label>
            </>
          )}
          {j && (
            <>
              <label>
                Joint name
                <input class="mono" value={j.name} onInput={(e) => setJoint({ name: e.currentTarget.value })} />
              </label>
              <div class="ws-toolbar">
                <select value={j.type} aria-label="Joint type" onChange={(e) => setJoint({ type: e.currentTarget.value as JointType })}>
                  {['fixed', 'revolute', 'continuous', 'prismatic'].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                <select value={j.parent} aria-label="Parent link" onChange={(e) => setJoint({ parent: e.currentTarget.value })}>
                  {robot.links.map((x) => (
                    <option key={x.name}>{x.name}</option>
                  ))}
                </select>
                →
                <select value={j.child} aria-label="Child link" onChange={(e) => setJoint({ child: e.currentTarget.value })}>
                  {robot.links.map((x) => (
                    <option key={x.name}>{x.name}</option>
                  ))}
                </select>
              </div>
              {vec('Origin xyz (m)', j.xyz, (xyz) => setJoint({ xyz }))}
              {vec('Origin rpy (rad)', j.rpy, (rpy) => setJoint({ rpy }))}
              {j.type !== 'fixed' && vec('Axis', j.axis, (axis) => setJoint({ axis }))}
              {(j.type === 'revolute' || j.type === 'prismatic') &&
                vec(j.type === 'revolute' ? 'Limits lower upper (rad)' : 'Limits lower upper (m)', [j.lower, j.upper], ([lower, upper]) => setJoint({ lower: lower ?? 0, upper: upper ?? 0 }))}
            </>
          )}
          <button
            type="button"
            class="button button-small button-quiet"
            disabled={selected.kind === 'link' && roots.length === 1 && roots[0]?.name === l?.name}
            onClick={() => {
              if (l) setRobot({ ...robot, links: robot.links.filter((_, i) => i !== selected.index), joints: robot.joints.filter((x) => x.child !== l.name && x.parent !== l.name) });
              if (j) setRobot({ ...robot, joints: robot.joints.filter((_, i) => i !== selected.index) });
              setSelected({ kind: 'link', index: 0 });
            }}
          >
            Remove {selected.kind}
          </button>
        </div>
      </div>
    </section>
  );
}

export default defineWorkspaceTool(UrdfEditor);
