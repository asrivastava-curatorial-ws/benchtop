/** The lower part of the Audio Studio: effects, mixer, measurements and the chosen clip. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { response } from '../../lib/audio/dsp';
import { BANDS, FX, type FxParam, fxDefaults, fxInfo, RACKS } from '../../lib/audio-studio/fx';
import {
  type BandSetting,
  type Clip,
  clock,
  type FadeCurve,
  type FxSlot,
  type FxValue,
  type FxValues,
  findClip,
  pitchName,
  RATE,
  readClock,
  type SoundClip,
  type Track,
} from '../../lib/audio-studio/model';
import { findPitch } from '../../lib/audio-studio/process';
import { INSTRUMENTS, instrumentDefaults, instrumentInfo } from '../../lib/audio-studio/synth';
import type { Desk } from './_as-state';
import { fromPart, toPart } from './_as-timeline';
import { clamp } from './_shared';
import { Check, Num, Pick, Slide } from './_studio';

/* ----------------------------------------------------------------------- numbers -- */

export function ParamList({ params, values, onChange, desk }: { params: readonly FxParam[]; values: FxValues; onChange: (v: Record<string, FxValue>, key: string) => void; desk: Desk }) {
  return (
    <div class="as-params">
      {params.map((p) => {
        const v = values[p.id] ?? p.value;
        if (p.kind === 'range')
          return <Slide key={p.id} label={p.name} value={Number(v)} min={p.min} max={p.max} step={p.step} unit={p.unit} curve={p.curve} onChange={(n) => onChange({ [p.id]: n }, p.id)} />;
        if (p.kind === 'pick') return <Pick key={p.id} label={p.name} value={String(v)} options={p.options} onChange={(s) => onChange({ [p.id]: s }, p.id)} />;
        if (p.kind === 'check') return <Check key={p.id} label={p.name} on={!!v} onChange={(b) => onChange({ [p.id]: b }, p.id)} />;
        if (p.kind === 'bands') return <Bands key={p.id} value={v as readonly BandSetting[]} onChange={(b) => onChange({ [p.id]: b }, p.id)} desk={desk} />;
        return (
          <div key={p.id} class="is-row">
            <button
              type="button"
              class="button button-small"
              onClick={async () => {
                const print = await desk.notePrint();
                if (print) onChange({ [p.id]: print }, p.id);
              }}
            >
              Take the noise’s print from the selection
            </button>
            <span class="tone-muted">{Array.isArray(v) ? 'A print is taken' : 'No print yet'}</span>
          </div>
        );
      })}
    </div>
  );
}

const KIND_NAMES: Record<BandSetting['kind'], string> = { highpass: 'Cut lows', lowshelf: 'Low shelf', peak: 'Bell', highshelf: 'High shelf', lowpass: 'Cut highs', notch: 'Notch' };
/** The equaliser's curve over the living spectrum; its points are dragged. */
function Bands({ value, onChange, desk }: { value: readonly BandSetting[]; onChange: (b: BandSetting[]) => void; desk: Desk }) {
  const [at, setAt] = useState(2);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(560);
  const H = 160;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const seen = new ResizeObserver(() => setW(Math.max(200, el.clientWidth)));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const x = (f: number) => (Math.log(f / 20) / Math.log(1000)) * W;
  const f = (px: number) => 20 * 1000 ** (px / W);
  const y = (g: number) => H / 2 - (g / 24) * (H / 2);
  const active = value.filter((b) => b.on);
  const path = Array.from({ length: 141 }, (_, i) => `${((i / 140) * W).toFixed(1)} ${y(clamp(response(active, f((i / 140) * W), RATE), -24, 24)).toFixed(1)}`).join('L');
  useEffect(() => {
    if (!desk.player.playing) return;
    let live = true;
    const step = () => {
      const ctx = canvas.current?.getContext('2d');
      const a = desk.player.analyser;
      if (!live) return;
      if (ctx && a) {
        const data = new Float32Array(a.frequencyBinCount);
        a.getFloatFrequencyData(data);
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = getComputedStyle(ctx.canvas).getPropertyValue('--accent');
        ctx.globalAlpha = 0.25;
        for (let i = 0; i < W; i += 2) {
          const [a0, a1] = [f(i), f(i + 2)].map((q) => (q / RATE) * a.fftSize);
          let v = -120;
          for (let k = Math.floor(a0); k <= Math.ceil(a1); k++) v = Math.max(v, data[k] ?? -120);
          const h = clamp((v + 95) / 80, 0, 1) * H;
          ctx.fillRect(i, H - h, 2, h);
        }
      }
      requestAnimationFrame(step);
    };
    step();
    return () => {
      live = false;
    };
  }, [desk.player.playing, W]);
  const b = value[at];
  const put = (change: Partial<BandSetting>) => onChange(value.map((q, i) => (i === at ? { ...q, ...change } : q)));
  return (
    <div class="as-eq">
      <div class="as-eq-view" ref={box}>
        <canvas ref={canvas} width={W} height={H} />
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Curve of the equaliser">
          {[50, 100, 200, 500, 1000, 2000, 5000, 10000].map((q) => (
            <g key={q}>
              <path d={`M${x(q)} 0V${H}`} class="as-eq-grid" />
              <text x={x(q) + 3} y={H - 5}>
                {q >= 1000 ? `${q / 1000}k` : q}
              </text>
            </g>
          ))}
          {[-12, 0, 12].map((g) => (
            <path key={g} d={`M0 ${y(g)}H${W}`} class="as-eq-grid" />
          ))}
          <path d={`M${path}`} class="as-eq-curve" />
          {value.map((q, i) => {
            const gain = q.kind === 'highpass' || q.kind === 'lowpass' || q.kind === 'notch' ? 0 : q.g;
            return (
              <circle
                key={`${q.kind}-${i}`}
                cx={x(q.f)}
                cy={y(gain)}
                r={i === at ? 8 : 6}
                class={`as-eq-point${q.on ? '' : ' is-off'}${i === at ? ' is-on' : ''}`}
                tabIndex={0}
                role="button"
                aria-label={`${KIND_NAMES[q.kind]} at ${Math.round(q.f)} hertz, ${q.g} decibels`}
                onFocus={() => setAt(i)}
                onKeyDown={(e) => {
                  const k: Record<string, Partial<BandSetting>> = {
                    ArrowLeft: { f: q.f / 1.03 },
                    ArrowRight: { f: Math.min(20000, q.f * 1.03) },
                    ArrowUp: { g: Math.min(24, q.g + 0.5) },
                    ArrowDown: { g: Math.max(-24, q.g - 0.5) },
                  };
                  if (!k[e.key]) return;
                  e.preventDefault();
                  e.stopPropagation();
                  onChange(value.map((z, j) => (j === i ? { ...z, ...k[e.key], on: true } : z)));
                }}
                onPointerDown={(e) => {
                  const svg = e.currentTarget.ownerSVGElement;
                  if (!svg) return;
                  e.preventDefault();
                  setAt(i);
                  svg.setPointerCapture(e.pointerId);
                  const go = (m: PointerEvent) => {
                    const r = svg.getBoundingClientRect();
                    const nf = clamp(f(((m.clientX - r.left) / r.width) * W), 20, 20000);
                    const ng = clamp(((H / 2 - ((m.clientY - r.top) / r.height) * H) / (H / 2)) * 24, -24, 24);
                    onChange(value.map((z, j) => (j === i ? { ...z, f: Math.round(nf), g: ['highpass', 'lowpass', 'notch'].includes(z.kind) ? z.g : Math.round(ng * 2) / 2, on: true } : z)));
                  };
                  const up = () => {
                    svg.removeEventListener('pointermove', go);
                    svg.removeEventListener('pointerup', up);
                  };
                  svg.addEventListener('pointermove', go);
                  svg.addEventListener('pointerup', up);
                }}
                onWheel={(e) => {
                  e.preventDefault();
                  onChange(value.map((z, j) => (j === i ? { ...z, q: clamp(z.q * (e.deltaY < 0 ? 1.12 : 0.89), 0.2, 20) } : z)));
                }}
              />
            );
          })}
        </svg>
      </div>
      {b && (
        <div class="is-row">
          <Check label="On" on={b.on} onChange={(on) => put({ on })} />
          <Pick label="Kind" value={b.kind} options={Object.entries(KIND_NAMES) as [BandSetting['kind'], string][]} onChange={(kind) => put({ kind })} />
          <Num label="At" value={Math.round(b.f)} min={20} max={20000} unit="Hz" onChange={(v) => put({ f: v })} width={58} />
          <Num label="By" value={b.g} min={-24} max={24} step={0.5} unit="dB" onChange={(g) => put({ g })} width={46} disabled={['highpass', 'lowpass', 'notch'].includes(b.kind)} />
          <Num label="Sharp" value={Number(b.q.toFixed(2))} min={0.2} max={20} step={0.05} onChange={(q) => put({ q })} width={46} />
          <button type="button" class="button button-small button-quiet" onClick={() => onChange([...value, { kind: 'peak', f: 1000, g: 0, q: 1, on: true }])}>
            Add a band
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => onChange([...BANDS])}>
            Flat
          </button>
        </div>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------------- effects -- */

export function EffectsPanel({ desk }: { desk: Desk }) {
  const [master, setMaster] = useState(false);
  const [open, setOpen] = useState('');
  const t = desk.current;
  const owner = master || !t ? '' : t.id;
  const list = desk.rack(owner);
  const slot = list.find((s) => s.id === open) ?? list[0];
  useEffect(() => {
    desk.player.watch(slot?.id ?? '');
  }, [slot?.id, desk.player.playing]);
  const info = slot && fxInfo(slot.fx);
  const move = (by: number) =>
    desk.setRack(owner, 'Move effect', (l) => {
      const i = l.findIndex((s) => s.id === slot?.id);
      const to = clamp(i + by, 0, l.length - 1);
      const next = [...l];
      next.splice(to, 0, ...next.splice(i, 1));
      return next;
    });
  return (
    <div class="as-fx">
      <div class="as-fx-list">
        <div class="is-row">
          <strong>{owner ? t?.name : 'Master'}</strong>
          {t && <Check label="Master" on={master} onChange={setMaster} />}
        </div>
        <ol>
          {list.map((s) => (
            <li key={s.id} class={slot?.id === s.id ? 'is-on' : ''}>
              <input
                type="checkbox"
                aria-label={`${fxInfo(s.fx)?.name} on`}
                checked={s.on}
                onChange={(e) => desk.setRack(owner, 'Effect on or off', (l) => l.map((x) => (x.id === s.id ? { ...x, on: e.currentTarget.checked } : x)))}
              />
              <button type="button" aria-current={slot?.id === s.id ? 'true' : undefined} onClick={() => setOpen(s.id)}>
                {fxInfo(s.fx)?.name}
              </button>
            </li>
          ))}
        </ol>
        <Pick
          label="Add an effect"
          hideLabel
          value=""
          options={[['', 'Add an effect…'], ...[...new Set(FX.map((f) => f.group))].flatMap((g, i) => [...(i ? [null] : []), ...FX.filter((f) => f.group === g).map((f) => [f.id, f.name] as const)])]}
          onChange={(id) => {
            if (!id) return;
            desk.addFx(owner, id);
            setOpen(desk.rack(owner)[desk.rack(owner).length - 1]?.id ?? '');
          }}
        />
        <Pick label="Add a set of effects" hideLabel value="" options={[['', 'Add a set…'], ...RACKS.map((r) => [r.name, r.name] as const)]} onChange={(n) => n && desk.useRack(owner, n)} />
      </div>
      {slot && info ? (
        <div class="as-fx-one">
          <div class="is-row">
            <h2 class="is-title">{info.name}</h2>
            <span class="tone-muted">{info.what}</span>
            <span class="is-gap" />
            {info.group === 'Level' && <Reduction desk={desk} />}
            <button type="button" class="button button-small button-quiet" disabled={list[0] === slot} onClick={() => move(-1)}>
              Earlier
            </button>
            <button type="button" class="button button-small button-quiet" disabled={list[list.length - 1] === slot} onClick={() => move(1)}>
              Later
            </button>
            <button
              type="button"
              class="button button-small button-quiet"
              onClick={() => desk.setRack(owner, 'Effect as it was', (l) => l.map((x) => (x.id === slot.id ? { ...x, values: fxDefaults(x.fx) } : x)))}
            >
              Reset
            </button>
            <button type="button" class="button button-small button-quiet" onClick={() => desk.setRack(owner, 'Remove effect', (l) => l.filter((x) => x.id !== slot.id))}>
              Remove
            </button>
          </div>
          <ParamList params={info.params} values={slot.values} onChange={(v, key) => desk.setFx(owner, slot.id, v, key)} desk={desk} />
        </div>
      ) : (
        <p class="tone-muted">No effects yet. Add one, or a whole set. They work while you listen and can be changed at any time.</p>
      )}
    </div>
  );
}
function Reduction({ desk }: { desk: Desk }) {
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!desk.player.playing) return;
    let live = true;
    const step = () => {
      if (!live) return;
      const v = desk.player.reduction;
      if (el.current) {
        el.current.style.setProperty('--level', String(clamp(v / 24, 0, 1)));
        el.current.textContent = v > 0.1 ? `-${v.toFixed(1)} dB` : '0 dB';
      }
      requestAnimationFrame(step);
    };
    step();
    return () => {
      live = false;
    };
  }, [desk.player.playing]);
  return (
    <span class="as-reduction" ref={el} title="How much it takes away now">
      0 dB
    </span>
  );
}

/* ------------------------------------------------------------------- instrument -- */

export function InstrumentPanel({ desk, track: t }: { desk: Desk; track: Track }) {
  const s = t.instrument;
  const info = s && instrumentInfo(s.kind);
  if (!s || !info) return null;
  const put = (values: FxValues, key = '') => desk.setTrack(t.id, 'Instrument', { instrument: { ...s, values: { ...s.values, ...values } } }, key && `instrument ${key}`);
  const own = Object.entries(desk.sounds);
  return (
    <div class="as-instrument">
      <div class="is-row">
        <Pick
          label="Instrument"
          value={s.kind}
          options={INSTRUMENTS.map((i) => [i.id, i.name] as const)}
          onChange={(kind) => desk.setTrack(t.id, 'Instrument', { instrument: { kind, values: { ...instrumentDefaults(kind), ...(kind === 'sampler' ? { sound: own[0]?.[0] ?? '' } : {}) } } })}
        />
        {info.presets.length > 0 && (
          <Pick
            label="Ready-made"
            hideLabel
            value=""
            options={[['', 'Ready-made…'], ...info.presets.map((p) => [p.name, p.name] as const)]}
            onChange={(n) => put({ ...instrumentDefaults(s.kind), ...(info.presets.find((p) => p.name === n)?.values ?? {}) })}
          />
        )}
        {s.kind === 'sampler' && (
          <Pick label="Sound" value={String(s.values.sound ?? '')} options={[['', 'Choose…'], ...own.map(([id, x]) => [id, x.name] as const)]} onChange={(sound) => put({ sound })} />
        )}
        <span class="tone-muted">{info.what}</span>
      </div>
      <ParamList params={info.params} values={s.values} onChange={put} desk={desk} />
    </div>
  );
}

/* ------------------------------------------------------------------------- mixer -- */

export function MixerPanel({ desk }: { desk: Desk }) {
  const p = desk.project;
  const buses = p.tracks.filter((t) => t.kind === 'bus');
  const strip = (t: Track | null, index: number) => {
    const gain = t?.gain ?? p.master.gain;
    const setGain = (g: number, key = 'gain') =>
      t ? desk.setTrack(t.id, 'Volume', { gain: g }, key) : desk.edit('Master volume', (q) => ({ ...q, master: { ...q.master, gain: g } }), key && 'master');
    return (
      <div
        role="group"
        key={t?.id ?? 'master'}
        class={`as-strip${t && t.id === desk.track ? ' is-on' : ''}`}
        aria-label={`${t?.name ?? 'Master'}, mixer`}
        style={{ '--track': t?.colour ?? 'var(--accent)' }}
      >
        <strong class="as-strip-name">{t?.name ?? 'Master'}</strong>
        <div class="as-strip-side">
          <div class="as-strip-fx">
            {(t ? t.fx : p.master.fx).map((f) => (
              <span key={f.id} class={f.on ? '' : 'is-off'}>
                {fxInfo(f.fx)?.name}
              </span>
            ))}
          </div>
          {t && buses.some((b) => b.id !== t.id) && (
            <>
              <Pick
                label={`Output of ${t.name}`}
                hideLabel
                value={t.out}
                options={[['', 'Master'], ...buses.filter((b) => b.id !== t.id && b.out !== t.id).map((b) => [b.id, b.name] as const)]}
                onChange={(out) => desk.setTrack(t.id, 'Output', { out })}
              />
              {buses
                .filter((b) => b.id !== t.id && b.id !== t.out && b.out !== t.id)
                .map((b) => {
                  const s = t.sends.find((x) => x.to === b.id);
                  const put = (g: number | null) =>
                    desk.setTrack(t.id, 'Send', { sends: [...t.sends.filter((x) => x.to !== b.id), ...(g === null ? [] : [{ to: b.id, gain: g }])] }, g === null ? '' : `send ${b.id}`);
                  return s ? (
                    <Num key={b.id} label={`To ${b.name}`} value={s.gain} min={-60} max={12} unit="dB" onChange={(g) => put(g <= -60 ? null : g)} width={36} />
                  ) : (
                    <button key={b.id} type="button" class="as-send" onClick={() => put(-12)}>
                      To {b.name}…
                    </button>
                  );
                })}
            </>
          )}
          {t && (
            <div class="as-strip-foot">
              <input
                type="range"
                class="as-pan"
                aria-label={`Left to right of ${t.name}`}
                min={-1}
                max={1}
                step={0.02}
                value={t.pan}
                onInput={(e) => desk.setTrack(t.id, 'Left to right', { pan: Number(e.currentTarget.value) }, 'pan')}
                onDblClick={() => desk.setTrack(t.id, 'Left to right', { pan: 0 })}
              />
              <button type="button" class="as-letter" aria-pressed={t.mute} aria-label={`Mute ${t.name}`} onClick={() => desk.setTrack(t.id, 'Mute', { mute: !t.mute })}>
                M
              </button>
              <button type="button" class="as-letter is-solo" aria-pressed={t.solo} aria-label={`Solo ${t.name}`} onClick={() => desk.setTrack(t.id, 'Solo', { solo: !t.solo })}>
                S
              </button>
            </div>
          )}
        </div>
        <div class="as-strip-side">
          <div class="as-fader">
            <StripMeter desk={desk} index={index} />
            <input
              type="range"
              aria-label={`Volume of ${t?.name ?? 'the master'}`}
              aria-orientation="vertical"
              aria-valuetext={`${gain.toFixed(1)} dB`}
              min={0}
              max={1}
              step={0.005}
              value={toPart(gain)}
              onInput={(e) => setGain(fromPart(Number(e.currentTarget.value)))}
              onDblClick={() => setGain(0, '')}
            />
          </div>
          <Num label={`Volume of ${t?.name ?? 'the master'}`} hideLabel value={Math.round(gain * 10) / 10} min={-120} max={12} step={0.1} onChange={(g) => setGain(g)} width={50} />
        </div>
      </div>
    );
  };
  return (
    <div class="as-mixer">
      {p.tracks.map((t, i) => strip(t, i + 1))}
      {strip(null, 0)}
    </div>
  );
}
function StripMeter({ desk, index }: { desk: Desk; index: number }) {
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!desk.player.playing) {
      el.current?.style.setProperty('--left', '0');
      el.current?.style.setProperty('--right', '0');
      return;
    }
    let live = true;
    const shown = [0, 0];
    const step = () => {
      if (!live) return;
      for (const c of [0, 1]) {
        const v = desk.player.meters[index * 2 + c] ?? 0;
        shown[c] = Math.max(clamp((20 * Math.log10(Math.max(1e-5, v)) + 60) / 66, 0, 1), shown[c] - 0.015);
        el.current?.style.setProperty(c ? '--right' : '--left', String(shown[c]));
        if (v >= 1) el.current?.classList.add('is-hot');
      }
      requestAnimationFrame(step);
    };
    step();
    return () => {
      live = false;
    };
  }, [desk.player.playing, index]);
  return <span class="as-strip-meter" ref={el} aria-hidden="true" onClick={(e) => e.currentTarget.classList.remove('is-hot')} />;
}

/* ------------------------------------------------------------------ measurements -- */

export function LookPanel({ desk }: { desk: Desk }) {
  const spectrum = useRef<HTMLCanvasElement>(null);
  const phase = useRef<HTMLCanvasElement>(null);
  const [said, setSaid] = useState({ peak: '-∞', rms: '-∞', note: '', together: 1 });
  useEffect(() => {
    if (!desk.player.playing) return;
    let live = true;
    let count = 0;
    let top = 0;
    const step = () => {
      if (!live) return;
      const a = desk.player.analyser;
      const two = desk.player.split;
      const s = spectrum.current?.getContext('2d');
      const g = phase.current?.getContext('2d');
      if (a && two && s && g) {
        const css = getComputedStyle(s.canvas);
        const [accent, line, muted] = ['--accent', '--line-strong', '--muted'].map((n) => css.getPropertyValue(n));
        const [w, h] = [s.canvas.width, s.canvas.height];
        const data = new Float32Array(a.frequencyBinCount);
        a.getFloatFrequencyData(data);
        s.clearRect(0, 0, w, h);
        s.font = '10px "JetBrains Mono Variable", monospace';
        s.strokeStyle = line;
        s.fillStyle = muted;
        for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
          const x = (Math.log(f / 20) / Math.log(1000)) * w;
          s.beginPath();
          s.moveTo(x, 0);
          s.lineTo(x, h);
          s.stroke();
          s.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x + 3, h - 4);
        }
        s.beginPath();
        s.moveTo(0, h);
        for (let x = 0; x < w; x++) {
          const [f0, f1] = [20 * 1000 ** (x / w), 20 * 1000 ** ((x + 1) / w)].map((f) => (f / RATE) * a.fftSize);
          let v = -140;
          for (let k = Math.floor(f0); k <= Math.ceil(f1); k++) v = Math.max(v, data[k] ?? -140);
          s.lineTo(x, h - clamp((v + 100) / 90, 0, 1) * h);
        }
        s.lineTo(w, h);
        s.globalAlpha = 0.35;
        s.fillStyle = accent;
        s.fill();
        s.globalAlpha = 1;
        s.strokeStyle = accent;
        s.stroke();
        const [l, r] = two.map((x) => {
          const d = new Float32Array(x.fftSize);
          x.getFloatTimeDomainData(d);
          return d;
        });
        const m = g.canvas.width;
        g.globalAlpha = 0.25;
        g.fillStyle = css.getPropertyValue('--panel-2');
        g.fillRect(0, 0, m, m);
        g.globalAlpha = 1;
        g.fillStyle = accent;
        let [lr, ll, rr] = [0, 1e-9, 1e-9];
        for (let i = 0; i < l.length; i++) {
          const [x, y] = [(l[i] - r[i]) * 0.7, (l[i] + r[i]) * 0.7];
          g.fillRect(m / 2 - x * m * 0.45, m / 2 - y * m * 0.45, 1.2, 1.2);
          lr += l[i] * r[i];
          ll += l[i] * l[i];
          rr += r[i] * r[i];
          top = Math.max(top, Math.abs(l[i]), Math.abs(r[i]));
        }
        if (++count % 12 === 0) {
          const both = new Float32Array(a.fftSize);
          a.getFloatTimeDomainData(both);
          const pitch = findPitch(both, a.context.sampleRate);
          const key = pitch && pitch.sure > 0.9 && pitch.hz > 30 && pitch.hz < 4200 ? 69 + 12 * Math.log2(pitch.hz / 440) : null;
          const cents = key === null ? 0 : Math.round((key - Math.round(key)) * 100);
          setSaid({
            peak: `${(20 * Math.log10(Math.max(1e-5, top))).toFixed(1)}`,
            rms: `${(10 * Math.log10((ll + rr) / l.length / 2)).toFixed(1)}`,
            note: key === null ? '' : `${pitchName(Math.round(key))} ${cents >= 0 ? '+' : ''}${cents} cents, ${pitch?.hz.toFixed(1)} Hz`,
            together: lr / Math.sqrt(ll * rr),
          });
          top = 0;
        }
      }
      requestAnimationFrame(step);
    };
    step();
    return () => {
      live = false;
    };
  }, [desk.player.playing]);
  return (
    <div class="as-look">
      <canvas ref={spectrum} width={640} height={190} role="img" aria-label="Spectrum of what plays" />
      <canvas ref={phase} width={190} height={190} class="as-phase" role="img" aria-label="Left against right: an upright line is one channel, a wide cloud is wide, a level line cancels out" />
      <dl class="as-said">
        <dt>Peak</dt>
        <dd>{said.peak} dB</dd>
        <dt>Average</dt>
        <dd>{said.rms} dB</dd>
        <dt>Left and right alike</dt>
        <dd class={said.together < -0.2 ? 'tone-bad' : ''}>{said.together.toFixed(2)}</dd>
        <dt>Note</dt>
        <dd>{said.note || '–'}</dd>
      </dl>
      {!desk.player.playing && <p class="tone-muted">Press Space: what plays is measured here.</p>}
    </div>
  );
}

/* -------------------------------------------------------------------------- clip -- */

const CURVES: readonly (readonly [FadeCurve, string])[] = [
  ['round', 'Round (even loudness)'],
  ['line', 'Straight'],
  ['soft', 'Soft at both ends'],
  ['slow', 'Late'],
  ['fast', 'Early'],
];
function Time({ label, desk, value, onChange }: { label: string; desk: Desk; value: number; onChange: (f: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const done = () => {
    const f = typed === null ? null : readClock(desk.project, typed);
    setTyped(null);
    if (f !== null) onChange(f);
  };
  return (
    <label class="as-time">
      <span>{label}</span>
      <input class="input input-mono" value={typed ?? clock(value)} onInput={(e) => setTyped(e.currentTarget.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
    </label>
  );
}
export function ClipPanel({ desk }: { desk: Desk }) {
  const ids = [...desk.chosen];
  const got = ids.length ? findClip(desk.project, ids[0]) : null;
  const marks = desk.project.marks;
  if (!got)
    return (
      <div class="as-clip">
        <p class="tone-muted">Click on a clip to see what can be set for it.</p>
        {marks.length > 0 && (
          <>
            <h2 class="is-title">Marks</h2>
            <ul class="is-list as-marks">
              {marks.map((m) => (
                <li key={m.id}>
                  <button type="button" class="button button-small button-quiet" onClick={() => desk.goTo(m.at)}>
                    {clock(m.at, 1)}
                  </button>
                  <input
                    class="input"
                    aria-label="Name of the mark"
                    value={m.name}
                    onChange={(e) => desk.edit('Rename mark', (p) => ({ ...p, marks: p.marks.map((x) => (x.id === m.id ? { ...x, name: e.currentTarget.value } : x)) }))}
                  />
                  <button type="button" class="button button-small button-quiet" onClick={() => desk.edit('Remove mark', (p) => ({ ...p, marks: p.marks.filter((x) => x.id !== m.id) }))}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    );
  const c = got.clip;
  const each = (name: string, change: Partial<Clip>, key = '') => {
    if (ids.length === 1) desk.setClip(c.id, name, change as Partial<SoundClip>, key);
    else desk.eachClip(name, (x) => ({ ...x, ...change }) as Clip);
  };
  return (
    <div class="as-clip">
      <div class="is-row">
        <label class="as-time">
          <span>Name</span>
          <input class="input" value={c.name} onChange={(e) => each('Rename clip', { name: e.currentTarget.value })} />
        </label>
        {ids.length > 1 && <span class="tone-muted">and {ids.length - 1} more; changes go to all of them</span>}
      </div>
      {c.kind === 'sound' ? (
        <>
          <div class="is-row">
            <Time label="Begins at" desk={desk} value={c.at} onChange={(at) => desk.setClip(c.id, 'Move clip', { at })} />
            <Time
              label="Length"
              desk={desk}
              value={c.length}
              onChange={(length) => desk.setClip(c.id, 'Trim', { length: clamp(length, 64, c.loop ? Infinity : (desk.sounds[c.sound]?.frames ?? length) - c.from) })}
            />
            <Time label="From in the sound" desk={desk} value={c.from} onChange={(from) => desk.setClip(c.id, 'Slip', { from: clamp(from, 0, (desk.sounds[c.sound]?.frames ?? 0) - c.length) })} />
          </div>
          <div class="is-row">
            <Num label="Volume" value={c.gain} min={-60} max={36} step={0.5} unit="dB" onChange={(gain) => each('Clip volume', { gain }, 'gain')} width={50} />
            <Time label="Fade in" desk={desk} value={c.fadeIn} onChange={(fadeIn) => each('Fade', { fadeIn: Math.min(fadeIn, c.length) })} />
            <Pick label="Its form" value={c.curveIn} options={CURVES} onChange={(curveIn) => each('Fade', { curveIn })} />
            <Time label="Fade out" desk={desk} value={c.fadeOut} onChange={(fadeOut) => each('Fade', { fadeOut: Math.min(fadeOut, c.length) })} />
            <Pick label="Its form" value={c.curveOut} options={CURVES} onChange={(curveOut) => each('Fade', { curveOut })} />
          </div>
          <div class="is-row">
            <Check label="Muted" on={c.muted} onChange={(muted) => each('Mute clip', { muted })} />
            <Check label="Backwards" on={c.reverse} onChange={(reverse) => each('Reverse', { reverse })} />
            <Check label="Repeats" on={c.loop > 0} onChange={(on) => desk.setClip(c.id, 'Repeat', { loop: on ? c.length : 0 })} />
            {c.loop > 0 && <Time label="Every" desk={desk} value={c.loop} onChange={(loop) => desk.setClip(c.id, 'Repeat', { loop: Math.max(64, loop) })} />}
            <span class="tone-muted">
              {desk.sounds[c.sound] ? `${desk.sounds[c.sound].name}, ${desk.sounds[c.sound].channels === 1 ? 'one channel' : 'stereo'}, ${clock(desk.sounds[c.sound].frames, 1)}` : ''}
            </span>
          </div>
        </>
      ) : (
        <div class="is-row">
          <Num label="Begins at beat" value={Math.round(c.at * 1000) / 1000 + 1} min={1} step={0.25} onChange={(v) => desk.setClip(c.id, 'Move clip', { at: v - 1 })} width={56} />
          <Num label="Beats" value={c.length} min={0.25} step={0.25} onChange={(length) => desk.setClip(c.id, 'Trim', { length })} width={50} />
          <Check label="Repeats" on={c.loop > 0} onChange={(on) => desk.setClip(c.id, 'Repeat', { loop: on ? c.length : 0 })} />
          {c.loop > 0 && <Num label="after" value={c.loop} min={0.25} step={0.25} unit="beats" onChange={(loop) => desk.setClip(c.id, 'Repeat', { loop })} width={50} />}
          <Check label="Muted" on={c.muted} onChange={(muted) => each('Mute clip', { muted })} />
          <span class="tone-muted">{c.notes.length} notes</span>
        </div>
      )}
    </div>
  );
}
export type { FxSlot };
