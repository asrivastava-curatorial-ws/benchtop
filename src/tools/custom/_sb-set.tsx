/** Figures and a set in space: place people and things, choose a lens, and put what the camera sees on the panel. */

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type * as ThreeNS from 'three';
import { FRAME, newLayer, wideOf } from '../../lib/storyboard/model';
import { angleOf, type Built, build, type Figure, JOINTS, type Joint, newFigure, newSet, newThing, POSES, type SetScene, SHAPES, type Shape, type Thing } from '../../lib/storyboard/set';
import { attempt, notify } from '../../ui/toast';
import { blobOf, type Desk } from './_sb-state';
import { Segmented } from './_shared';
import { Check, Dialog, Num, Pick, Slide } from './_studio';

type Three = typeof ThreeNS;
const LENSES = [18, 24, 28, 35, 50, 85, 135];
const wrap = (a: number): number => ((((a + 180) % 360) + 360) % 360) - 180;

export function SetDialog({ desk, layer, onClose }: { desk: Desk; layer: string; onClose: () => void }) {
  const old = desk.panel.layers.find((l) => l.id === layer);
  const [set, setSet] = useState<SetScene>(() => old?.set ?? newSet());
  const [chosen, setChosen] = useState('');
  const [joint, setJoint] = useState<Joint | ''>('');
  const [three, setThree] = useState<Three | null>(null);
  const [trouble, setTrouble] = useState('');
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<ThreeNS.WebGLRenderer | null>(null);
  const built = useRef<Built | null>(null);
  const aspect = desk.board.aspect[0] / desk.board.aspect[1];
  const latest = useRef(set);
  latest.current = set;

  useEffect(() => {
    let live = true;
    void import('three').then((T) => {
      if (!live || !canvas.current) return;
      try {
        renderer.current = new T.WebGLRenderer({ canvas: canvas.current, antialias: true, alpha: true, preserveDrawingBuffer: true });
        setThree(T);
      } catch {
        setTrouble('The view in space needs WebGL, which this system web view does not offer.');
      }
    });
    return () => {
      live = false;
      built.current?.dispose();
      renderer.current?.dispose();
      renderer.current?.forceContextLoss();
    };
  }, []);
  const draw = () => {
    const [r, c, b] = [renderer.current, canvas.current, built.current];
    if (!r || !c || !b) return;
    const dots = Math.min(2, devicePixelRatio || 1);
    const w = c.clientWidth || 640;
    r.setPixelRatio(dots);
    r.setSize(w, Math.round(w / aspect), false);
    r.setClearColor(0xffffff, 1);
    r.render(b.scene, b.camera);
  };
  useLayoutEffect(() => {
    if (!three) return;
    built.current?.dispose();
    built.current = build(three, set, aspect, chosen, joint);
    draw();
  }, [three, set, chosen, joint]);
  useEffect(() => {
    if (!canvas.current) return;
    const o = new ResizeObserver(draw);
    o.observe(canvas.current);
    return () => o.disconnect();
  }, []);

  const figure = set.figures.find((f) => f.id === chosen);
  const thing = set.things.find((t) => t.id === chosen);
  const setFigure = (c: Partial<Figure>) => setSet({ ...set, figures: set.figures.map((f) => (f.id === chosen ? { ...f, ...c } : f)) });
  const setThing = (c: Partial<Thing>) => setSet({ ...set, things: set.things.map((t) => (t.id === chosen ? { ...t, ...c } : t)) });
  const setCamera = (c: Partial<SetScene['camera']>) => setSet({ ...set, camera: { ...set.camera, ...c } });
  const add = (kind: string) => {
    const x = (set.figures.length + set.things.length) * 0.35 - 0.5;
    if (kind === 'woman' || kind === 'man' || kind === 'child') {
      const f = newFigure(kind, { x, z: 0.4 });
      setSet({ ...set, figures: [...set.figures, f] });
      setChosen(f.id);
    } else {
      const t = newThing(kind as Shape, { x, z: -0.6 });
      setSet({ ...set, things: [...set.things, t] });
      setChosen(t.id);
    }
    setJoint('');
  };
  const remove = () => {
    setSet({ ...set, figures: set.figures.filter((f) => f.id !== chosen), things: set.things.filter((t) => t.id !== chosen) });
    setChosen('');
    setJoint('');
  };
  const twice = () => {
    if (figure) {
      const f = newFigure(figure.kind, { ...figure, id: newFigure('man').id, x: figure.x + 0.6 });
      setSet({ ...set, figures: [...set.figures, f] });
      setChosen(f.id);
    } else if (thing) {
      const t = newThing(thing.shape, { ...thing, id: newThing('box').id, x: thing.x + thing.w + 0.1 });
      setSet({ ...set, things: [...set.things, t] });
      setChosen(t.id);
    }
  };

  /** What lies under the pointer, and where a ray meets the height of a thing. */
  const ray = (e: PointerEvent | WheelEvent) => {
    const [T, c, b] = [three, canvas.current, built.current];
    if (!T || !c || !b) return null;
    const r = c.getBoundingClientRect();
    const caster = new T.Raycaster();
    caster.setFromCamera(new T.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), b.camera);
    return { T, caster, b };
  };
  const down = (e: PointerEvent) => {
    const hit = ray(e);
    const el = canvas.current;
    if (!hit || !el) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const from = [e.clientX, e.clientY];
    const got = hit.caster.intersectObjects(hit.b.scene.children, true).find((h) => h.object.userData.id);
    const id = String(got?.object.userData.id ?? '');
    const was = latest.current;
    let move: (m: PointerEvent) => void;
    let went = false;
    if (id && got && e.button === 0) {
      const own = was.figures.find((f) => f.id === id) ?? was.things.find((t) => t.id === id);
      const height = got.point.y;
      const plane = new hit.T.Plane(new hit.T.Vector3(0, 1, 0), -height);
      const start = got.point.clone();
      move = (m) => {
        const now = ray(m);
        if (!now || !own) return;
        const s = latest.current;
        const put = (c: { x?: number; y?: number; z?: number }) =>
          setSet({ ...s, figures: s.figures.map((f) => (f.id === id ? { ...f, ...c } : f)), things: s.things.map((t) => (t.id === id ? { ...t, ...c } : t)) });
        if (m.shiftKey) {
          const far = Math.hypot(s.camera.x - own.x, s.camera.z - own.z);
          put({ y: Math.max(0, Math.round((own.y + ((from[1] - m.clientY) / el.clientHeight) * far) * 100) / 100) });
          return;
        }
        const at = new hit.T.Vector3();
        if (!now.caster.ray.intersectPlane(plane, at) || at.distanceTo(start) > 60) return;
        put({ x: Math.round((own.x + at.x - start.x) * 100) / 100, z: Math.round((own.z + at.z - start.z) * 100) / 100 });
      };
      if (id !== chosen) {
        setChosen(id);
        setJoint('');
      }
    } else {
      const c = was.camera;
      const [dx, dy, dz] = [c.x - c.tx, c.y - c.ty, c.z - c.tz];
      const far = Math.hypot(dx, dy, dz);
      const [round, high] = [Math.atan2(dx, dz), Math.asin(dy / far)];
      move = (m) => {
        const [px, py] = [(m.clientX - from[0]) / el.clientHeight, (m.clientY - from[1]) / el.clientHeight];
        const s = latest.current;
        if (e.button === 1 || e.button === 2 || m.shiftKey) {
          // Moves the camera sideways and up, with what it looks at.
          const k = far * 0.9;
          const [rx, rz] = [Math.cos(round), -Math.sin(round)];
          setSet({ ...s, camera: { ...c, x: c.x - rx * px * k, z: c.z - rz * px * k, tx: c.tx - rx * px * k, tz: c.tz - rz * px * k, y: Math.max(0.05, c.y + py * k), ty: c.ty + py * k } });
          return;
        }
        const a = round - px * 3;
        const h = Math.min(1.5, Math.max(-0.45, high + py * 2));
        setSet({ ...s, camera: { ...c, x: c.tx + Math.sin(a) * Math.cos(h) * far, y: Math.max(0.05, c.ty + Math.sin(h) * far), z: c.tz + Math.cos(a) * Math.cos(h) * far } });
      };
    }
    const on = (m: PointerEvent) => {
      if (!went && Math.hypot(m.clientX - from[0], m.clientY - from[1]) < 3) return;
      went = true;
      move(m);
    };
    const up = () => {
      el.removeEventListener('pointermove', on);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (went) return;
      // A click chooses: the figure first, then its limb.
      const j = got?.object.userData.joint as Joint | undefined;
      if (!id) setChosen('');
      setJoint(id && id === chosen && j ? j : '');
    };
    el.addEventListener('pointermove', on);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const c = latest.current.camera;
    const k = Math.exp(e.deltaY * (e.deltaMode === 1 ? 0.04 : 0.0012));
    const far = Math.hypot(c.x - c.tx, c.y - c.ty, c.z - c.tz) * k;
    if (far < 0.3 || far > 60) return;
    setCamera({ x: c.tx + (c.x - c.tx) * k, y: Math.max(0.05, c.ty + (c.y - c.ty) * k), z: c.tz + (c.z - c.tz) * k });
  };
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const use = () =>
    attempt(async () => {
      const [r, T] = [renderer.current, three];
      if (!r || !T) return;
      setBusy(true);
      const b = build(T, { ...set, ground: false }, aspect);
      try {
        const h = Math.min(2160, Math.max(1080, Math.round(1920 / aspect)));
        r.setPixelRatio(1);
        r.setSize(Math.round(h * aspect), h, false);
        r.setClearColor(0xffffff, 0);
        r.render(b.scene, b.camera);
        const file = await desk.bring(await blobOf(r.domElement));
        const { from } = desk.panel;
        const place = { x: from.x, y: from.y, w: wideOf(desk.board) * from.scale, h: FRAME * from.scale, turn: from.turn };
        if (old) desk.setLayer('Change the figures', { file, set }, '', old.id);
        else {
          const l = newLayer({ name: 'Figures', kind: 'set', file, set, ...place });
          desk.setPanel('Figures and set', (p) => {
            const at = Math.max(
              0,
              p.layers.findIndex((x) => x.id === desk.layer),
            );
            return { ...p, layers: [...p.layers.slice(0, at), l, ...p.layers.slice(at)] };
          });
        }
        onClose();
      } finally {
        b.dispose();
        setBusy(false);
      }
    });
  const turn = figure && joint ? (figure.pose[joint] ?? [0, 0, 0]) : null;
  const bend = (i: number, v: number) => figure && joint && turn && setFigure({ pose: { ...figure.pose, [joint]: turn.map((x, k) => (k === i ? v : x)) as unknown as [number, number, number] } });
  const c = set.camera;
  const far = Math.hypot(c.x - c.tx, c.y - c.ty, c.z - c.tz);
  return (
    <Dialog
      title="Figures and set"
      wide
      testId="sb-set"
      onClose={onClose}
      actions={
        <>
          <button type="button" class="button" onClick={onClose}>
            Close
          </button>
          <button type="button" class="button button-primary" disabled={!three || busy} onClick={use}>
            {old ? 'Change the panel' : 'Put it on the panel'}
          </button>
        </>
      }
    >
      <div class="sb-set">
        <div>
          {trouble ? (
            <p>{trouble}</p>
          ) : (
            <canvas
              ref={canvas}
              class="sb-set-view"
              data-testid="sb-set-view"
              role="img"
              aria-label="What the camera sees"
              style={{ aspectRatio: String(aspect) }}
              onPointerDown={down}
              onContextMenu={(e) => e.preventDefault()}
            />
          )}
          <p class="is-muted">
            Drag a figure to move it, with Shift to lift it. Drag beside them to go round, with Shift to move the camera; the wheel goes nearer. Click a chosen figure again to choose a limb.
          </p>
        </div>
        <div class="sb-set-side">
          <label class="st-pick">
            <span>Add</span>
            <select
              class="select"
              value=""
              onChange={(e) => {
                const v = e.currentTarget.value;
                e.currentTarget.value = '';
                if (v) add(v);
              }}
            >
              <option value="">…</option>
              <option value="woman">Woman</option>
              <option value="man">Man</option>
              <option value="child">Child</option>
              {SHAPES.map(([k, n]) => (
                <option key={k} value={k}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <Pick
            label="Chosen"
            value={chosen}
            options={[
              ['', 'The camera'],
              ...set.figures.map((f, i) => [f.id, f.name || `${{ woman: 'Woman', man: 'Man', child: 'Child' }[f.kind]} ${i + 1}`] as const),
              ...set.things.map((t, i) => [t.id, `${SHAPES.find(([k]) => k === t.shape)?.[1]} ${i + 1}`] as const),
            ]}
            onChange={(v) => {
              setChosen(v);
              setJoint('');
            }}
          />
          {!figure && !thing && (
            <>
              <Slide label="Lens" unit="mm" min={12} max={200} curve value={c.lens} onChange={(lens) => setCamera({ lens })} />
              <div class="sb-row">
                {LENSES.map((l) => (
                  <button key={l} type="button" class={`button button-small${c.lens === l ? ' button-primary' : ''}`} aria-label={`${l} millimetres`} onClick={() => setCamera({ lens: l })}>
                    {l}
                  </button>
                ))}
              </div>
              <Slide label="Height" unit="m" min={0.05} max={12} step={0.05} curve value={Math.round(c.y * 100) / 100} onChange={(y) => setCamera({ y })} />
              <Slide
                label="Distance"
                unit="m"
                min={0.4}
                max={40}
                step={0.1}
                curve
                value={Math.round(far * 10) / 10}
                onChange={(d) => setCamera({ x: c.tx + ((c.x - c.tx) * d) / far, y: Math.max(0.05, c.ty + ((c.y - c.ty) * d) / far), z: c.tz + ((c.z - c.tz) * d) / far })}
              />
              <Slide label="Looks at height" unit="m" min={0} max={4} step={0.05} value={Math.round(c.ty * 100) / 100} onChange={(ty) => setCamera({ ty })} />
              <Slide label="Tilted" unit="°" min={-45} max={45} value={c.roll} onChange={(roll) => setCamera({ roll })} />
              <p class="is-muted">It sees {Math.round(angleOf(c.lens, aspect))}° from top to bottom, on a full-size sensor.</p>
              <Segmented
                label="Drawn as"
                value={set.look}
                choices={[
                  { value: 'toned', label: 'Tones' },
                  { value: 'lines', label: 'Lines' },
                  { value: 'plain', label: 'Soft' },
                ]}
                onChange={(look) => setSet({ ...set, look })}
              />
              <Slide label="Light from" unit="°" min={-180} max={180} value={set.sun.turn} onChange={(t) => setSet({ ...set, sun: { ...set.sun, turn: t } })} />
              <Slide label="Light height" unit="°" min={0} max={90} value={set.sun.high} onChange={(high) => setSet({ ...set, sun: { ...set.sun, high } })} />
              <Check label="Grid on the floor (only here)" on={set.ground} onChange={(ground) => setSet({ ...set, ground })} />
            </>
          )}
          {figure && (
            <>
              <label class="sb-field">
                <span>Name</span>
                <input class="input" value={figure.name} onInput={(e) => setFigure({ name: e.currentTarget.value })} />
              </label>
              <label class="st-pick">
                <span>Pose</span>
                <select
                  class="select"
                  value={POSES.find(([, p]) => p === figure.pose)?.[0] ?? ''}
                  onChange={(e) => {
                    const p = POSES.find(([n]) => n === e.currentTarget.value)?.[1];
                    if (p) setFigure({ pose: p });
                  }}
                >
                  <option value="">Its own</option>
                  {POSES.map(([n]) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <Slide label="Turned" unit="°" min={-180} max={180} value={wrap(figure.turn)} onChange={(t) => setFigure({ turn: t })} />
              <Slide label="Tall" unit="m" min={0.5} max={2.3} step={0.01} value={figure.tall} onChange={(tall) => setFigure({ tall })} />
              <Pick label="Limb" value={joint} options={[['', '–'], ...JOINTS]} onChange={setJoint} />
              {turn && joint && (
                <>
                  <Slide label="Forward" unit="°" min={-180} max={180} value={-turn[0]} onChange={(v) => bend(0, -v)} />
                  <Slide label="Round" unit="°" min={-180} max={180} value={turn[1]} onChange={(v) => bend(1, v)} />
                  <Slide label="Sideways" unit="°" min={-180} max={180} value={turn[2]} onChange={(v) => bend(2, v)} />
                </>
              )}
            </>
          )}
          {thing && (
            <>
              <Slide label="Turned" unit="°" min={-180} max={180} value={wrap(thing.turn)} onChange={(t) => setThing({ turn: t })} />
              <div class="sb-row">
                <Num label="Wide" unit="m" value={thing.w} min={0.02} max={60} step={0.05} onChange={(w) => setThing({ w })} />
                <Num label="High" unit="m" value={thing.h} min={0.02} max={60} step={0.05} onChange={(h) => setThing({ h })} />
                <Num label="Deep" unit="m" value={thing.d} min={0.02} max={60} step={0.05} onChange={(d) => setThing({ d })} />
              </div>
            </>
          )}
          {(figure || thing) && (
            <>
              <Num label="Above the floor" unit="m" value={(figure ?? thing)?.y ?? 0} min={0} max={30} step={0.05} onChange={(y) => (figure ? setFigure({ y }) : setThing({ y }))} />
              <label class="st-pick">
                <span>Colour</span>
                <input type="color" value={(figure ?? thing)?.colour} onInput={(e) => (figure ? setFigure({ colour: e.currentTarget.value }) : setThing({ colour: e.currentTarget.value }))} />
              </label>
              <div class="sb-row">
                <button type="button" class="button button-small" onClick={twice}>
                  Duplicate
                </button>
                <button
                  type="button"
                  class="button button-small"
                  onClick={() => {
                    const o = figure ?? thing;
                    if (o) setCamera({ tx: o.x, tz: o.z, ty: o.y + (figure ? figure.tall * 0.86 : (thing?.h ?? 1) / 2) });
                  }}
                >
                  Look at it
                </button>
                <button type="button" class="button button-small" onClick={remove}>
                  Remove
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
export { notify };
