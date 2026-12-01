/** Servo choreography: keyframes for several servos on one timeline, a live preview, and an Arduino sketch (Servo library or PCA9685 board) that plays it. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useDocument } from '../../lib/kv-store';
import { saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { Segmented } from './_shared';

export type Ease = 'linear' | 'smooth' | 'step';
export interface Key {
  t: number;
  angle: number;
  ease: Ease;
}
export interface Channel {
  name: string;
  pin: number;
  min: number;
  max: number;
  keys: Key[];
}
export interface Show {
  length: number;
  loop: boolean;
  channels: Channel[];
}

const STARTER: Show = {
  length: 6,
  loop: true,
  channels: [
    {
      name: 'Head pan',
      pin: 9,
      min: 20,
      max: 160,
      keys: [
        { t: 0, angle: 90, ease: 'smooth' },
        { t: 1.5, angle: 40, ease: 'smooth' },
        { t: 3, angle: 140, ease: 'smooth' },
        { t: 4.5, angle: 90, ease: 'linear' },
      ],
    },
    {
      name: 'Jaw',
      pin: 10,
      min: 60,
      max: 110,
      keys: [
        { t: 0, angle: 60, ease: 'step' },
        { t: 2, angle: 100, ease: 'step' },
        { t: 2.4, angle: 60, ease: 'step' },
        { t: 2.8, angle: 100, ease: 'step' },
        { t: 3.2, angle: 60, ease: 'linear' },
      ],
    },
    {
      name: 'Arm',
      pin: 11,
      min: 0,
      max: 180,
      keys: [
        { t: 0, angle: 10, ease: 'smooth' },
        { t: 3, angle: 170, ease: 'smooth' },
        { t: 6, angle: 10, ease: 'linear' },
      ],
    },
  ],
};

/** The angle of a channel at time t: keys are sorted; each segment uses the ease of its starting key. */
export function angleAt(ch: Channel, t: number): number {
  const keys = [...ch.keys].sort((a, b) => a.t - b.t);
  if (!keys.length) return (ch.min + ch.max) / 2;
  const first = keys[0] as Key;
  if (t <= first.t) return first.angle;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i] as Key;
    const b = keys[i + 1] as Key;
    if (t < b.t) {
      const f = (t - a.t) / (b.t - a.t || 1);
      const g = a.ease === 'step' ? 0 : a.ease === 'smooth' ? f * f * (3 - 2 * f) : f;
      return Math.max(ch.min, Math.min(ch.max, a.angle + (b.angle - a.angle) * g));
    }
  }
  return (keys[keys.length - 1] as Key).angle;
}

export function arduinoSketch(show: Show, board: 'servo' | 'pca9685'): string {
  const n = show.channels.length;
  const easeCode = (e: Ease) => (e === 'step' ? 2 : e === 'smooth' ? 1 : 0);
  const tables = show.channels
    .map((ch, i) => {
      const keys = [...ch.keys].sort((a, b) => a.t - b.t);
      return `// ${ch.name}\nconst Key keys${i}[] PROGMEM = {${keys.map((k) => `{${Math.round(k.t * 1000)}, ${Math.round(k.angle)}, ${easeCode(k.ease)}}`).join(', ')}};`;
    })
    .join('\n');
  const header =
    board === 'servo'
      ? `#include <Servo.h>\nServo servos[${n}];\nconst uint8_t PINS[${n}] = {${show.channels.map((c) => c.pin).join(', ')}};`
      : `#include <Wire.h>\n#include <Adafruit_PWMServoDriver.h>\nAdafruit_PWMServoDriver pwm = Adafruit_PWMServoDriver();\nconst uint8_t PINS[${n}] = {${show.channels.map((c) => c.pin).join(', ')}};  // PCA9685 channels\nconst uint16_t PULSE_MIN = 500, PULSE_MAX = 2500;  // microseconds for 0 and 180 degrees`;
  const write =
    board === 'servo'
      ? '  servos[i].write(constrain(angle, MIN_ANGLE[i], MAX_ANGLE[i]));'
      : '  angle = constrain(angle, MIN_ANGLE[i], MAX_ANGLE[i]);\n  pwm.writeMicroseconds(PINS[i], PULSE_MIN + (uint32_t)(PULSE_MAX - PULSE_MIN) * angle / 180);';
  const setup = board === 'servo' ? '  for (uint8_t i = 0; i < CHANNELS; i++) servos[i].attach(PINS[i]);' : '  pwm.begin();\n  pwm.setOscillatorFrequency(27000000);\n  pwm.setPWMFreq(50);';
  return `// Servo choreography made with Benchtop: ${n} servos, ${show.length} s${show.loop ? ', looping' : ''}.
${header}

struct Key { uint16_t ms; uint8_t angle; uint8_t ease; };  // ease: 0 linear, 1 smooth, 2 step
${tables}

const uint8_t CHANNELS = ${n};
const Key* const KEYS[CHANNELS] = {${show.channels.map((_, i) => `keys${i}`).join(', ')}};
const uint8_t COUNTS[CHANNELS] = {${show.channels.map((c) => c.keys.length).join(', ')}};
const uint8_t MIN_ANGLE[CHANNELS] = {${show.channels.map((c) => Math.round(c.min)).join(', ')}};
const uint8_t MAX_ANGLE[CHANNELS] = {${show.channels.map((c) => Math.round(c.max)).join(', ')}};
const uint32_t LENGTH_MS = ${Math.round(show.length * 1000)};
const bool LOOP = ${show.loop ? 'true' : 'false'};
uint32_t started;

float angleAt(uint8_t c, uint32_t ms) {
  Key a, b;
  memcpy_P(&a, &KEYS[c][0], sizeof(Key));
  if (ms <= a.ms) return a.angle;
  for (uint8_t i = 0; i + 1 < COUNTS[c]; i++) {
    memcpy_P(&a, &KEYS[c][i], sizeof(Key));
    memcpy_P(&b, &KEYS[c][i + 1], sizeof(Key));
    if (ms < b.ms) {
      float f = (float)(ms - a.ms) / (float)(b.ms - a.ms);
      if (a.ease == 2) f = 0;
      else if (a.ease == 1) f = f * f * (3 - 2 * f);
      return a.angle + (b.angle - (float)a.angle) * f;
    }
  }
  memcpy_P(&b, &KEYS[c][COUNTS[c] - 1], sizeof(Key));
  return b.angle;
}

void setup() {
${setup}
  started = millis();
}

void loop() {
  uint32_t ms = millis() - started;
  if (ms > LENGTH_MS) {
    if (!LOOP) return;
    started = millis();
    ms = 0;
  }
  for (uint8_t i = 0; i < CHANNELS; i++) {
    int angle = (int)(angleAt(i, ms) + 0.5);
  ${write.replace(/\n/g, '\n  ')}
  }
  delay(10);
}
`;
}

const W = 760;
const ROW = 70;

function ServoChoreo() {
  const [show, setShow, ready] = useDocument<Show>(
    'servo-choreo',
    () => STARTER,
    (v) => (v && Array.isArray((v as Show).channels) ? (v as Show) : null),
  );
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [sel, setSel] = useState<{ c: number; k: number } | null>(null);
  const [board, setBoard] = useState<'servo' | 'pca9685'>('servo');
  const svg = useRef<SVGSVGElement>(null);
  const showRef = useRef(show);
  showRef.current = show;
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (time: number) => {
      const dt = (time - last) / 1000;
      last = time;
      setNow((t) => {
        const next = t + dt;
        if (next <= showRef.current.length) return next;
        if (showRef.current.loop) return next - showRef.current.length;
        setPlaying(false);
        return showRef.current.length;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  if (!ready) return <p class="ws-muted">Opening…</p>;
  const x = (t: number) => 40 + (t / show.length) * (W - 60);
  const y = (_ch: Channel, i: number, a: number) => i * ROW + ROW - 10 - ((a - 0) / 180) * (ROW - 20);
  const setChannel = (i: number, patch: Partial<Channel>) => setShow({ ...show, channels: show.channels.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const selKey = sel ? show.channels[sel.c]?.keys[sel.k] : undefined;
  return (
    <section class="ws-main" data-testid="servo-choreo">
      <div class="ws-toolbar">
        <button type="button" class="button button-small" data-testid="sc-play" onClick={() => setPlaying(!playing)}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <input type="range" min={0} max={show.length} step={0.01} value={now} aria-label="Time" onInput={(e) => setNow(Number(e.currentTarget.value))} />
        <span class="mono">{now.toFixed(2)} s</span>
        <label class="ws-toolbar">
          Length
          <input
            class="mono"
            type="number"
            min={0.5}
            step={0.5}
            value={show.length}
            style={{ width: '5em' }}
            onInput={(e) => setShow({ ...show, length: Math.max(0.5, Number(e.currentTarget.value) || 1) })}
          />
          s
        </label>
        <label class="ws-toolbar">
          <input type="checkbox" checked={show.loop} onChange={(e) => setShow({ ...show, loop: e.currentTarget.checked })} /> Loop
        </label>
        <button
          type="button"
          class="button button-small button-quiet"
          onClick={() =>
            setShow({
              ...show,
              channels: [...show.channels, { name: `Servo ${show.channels.length + 1}`, pin: 3 + show.channels.length, min: 0, max: 180, keys: [{ t: 0, angle: 90, ease: 'linear' }] }],
            })
          }
        >
          Add servo
        </button>
        <span class="grow" />
        <Segmented
          value={board}
          onChange={setBoard}
          label="Driver"
          choices={[
            { value: 'servo', label: 'Servo.h' },
            { value: 'pca9685', label: 'PCA9685' },
          ]}
        />
        <button type="button" class="button button-small" data-testid="sc-export" onClick={() => void saveFile('choreography.ino', arduinoSketch(show, board), 'text/x-c')}>
          Arduino sketch
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('choreography.json', JSON.stringify(show, null, 2), 'application/json')}>
          Save
        </button>
      </div>
      <svg
        ref={svg}
        width={W}
        height={show.channels.length * ROW + 20}
        viewBox={`0 0 ${W} ${show.channels.length * ROW + 20}`}
        class="sc-timeline"
        data-testid="sc-timeline"
        role="img"
        aria-label="Timeline; double-click a row to add a keyframe, drag keyframes to move them"
      >
        {show.channels.map((ch, i) => {
          const pts = Array.from({ length: 121 }, (_, k) => {
            const t = (k / 120) * show.length;
            return `${x(t)},${y(ch, i, angleAt(ch, t))}`;
          }).join(' ');
          return (
            <g
              key={i}
              onDblClick={(e) => {
                const box = (svg.current as SVGSVGElement).getBoundingClientRect();
                const px = ((e.clientX - box.left) / box.width) * W;
                const py = ((e.clientY - box.top) / box.height) * (show.channels.length * ROW + 20);
                const t = Math.max(0, Math.min(show.length, ((px - 40) / (W - 60)) * show.length));
                const angle = Math.max(ch.min, Math.min(ch.max, ((i * ROW + ROW - 10 - py) / (ROW - 20)) * 180));
                const keys = [...ch.keys, { t: Math.round(t * 20) / 20, angle: Math.round(angle), ease: 'smooth' as Ease }].sort((a, b) => a.t - b.t);
                setChannel(i, { keys });
              }}
            >
              <rect x={0} y={i * ROW} width={W} height={ROW} fill={i % 2 ? 'rgba(127,127,127,0.06)' : 'transparent'} />
              <text x={4} y={i * ROW + 14} font-size="11" fill="currentColor">
                {ch.name}
              </text>
              <polyline points={pts} fill="none" stroke="#2f81f7" stroke-width="1.6" />
              {ch.keys.map((k, j) => (
                <circle
                  key={j}
                  cx={x(k.t)}
                  cy={y(ch, i, k.angle)}
                  r={sel?.c === i && sel.k === j ? 6 : 4.5}
                  fill={sel?.c === i && sel.k === j ? '#f0883e' : '#2f81f7'}
                  style={{ cursor: 'grab' }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSel({ c: i, k: j });
                    const target = e.currentTarget as SVGCircleElement;
                    target.setPointerCapture(e.pointerId);
                    const box = (svg.current as SVGSVGElement).getBoundingClientRect();
                    const move = (ev: PointerEvent) => {
                      const px = ((ev.clientX - box.left) / box.width) * W;
                      const py = ((ev.clientY - box.top) / box.height) * (show.channels.length * ROW + 20);
                      const t = Math.max(0, Math.min(showRef.current.length, ((px - 40) / (W - 60)) * showRef.current.length));
                      const angle = Math.max(ch.min, Math.min(ch.max, ((i * ROW + ROW - 10 - py) / (ROW - 20)) * 180));
                      setShow((s) => ({
                        ...s,
                        channels: s.channels.map((c, ci) => (ci === i ? { ...c, keys: c.keys.map((kk, kj) => (kj === j ? { ...kk, t: Math.round(t * 20) / 20, angle: Math.round(angle) } : kk)) } : c)),
                      }));
                    };
                    const up = () => {
                      target.removeEventListener('pointermove', move);
                      target.removeEventListener('pointerup', up);
                    };
                    target.addEventListener('pointermove', move);
                    target.addEventListener('pointerup', up);
                  }}
                />
              ))}
            </g>
          );
        })}
        <line x1={x(now)} x2={x(now)} y1={0} y2={show.channels.length * ROW} stroke="#f85149" stroke-width="1.5" />
      </svg>
      <div class="ws-grid2">
        <div class="sc-dials">
          {show.channels.map((ch, i) => {
            const a = angleAt(ch, now);
            const r = (Math.PI * a) / 180;
            return (
              <figure key={i} class="sc-dial">
                <svg width="110" height="64" viewBox="0 0 110 64" role="img" aria-label={`${ch.name} at ${Math.round(a)} degrees`}>
                  <path d="M10 58 A45 45 0 0 1 100 58" fill="none" stroke="var(--border, #d0d7de)" stroke-width="3" />
                  <line x1="55" y1="58" x2={55 - 42 * Math.cos(r)} y2={58 - 42 * Math.sin(r)} stroke="#f0883e" stroke-width="5" stroke-linecap="round" />
                  <circle cx="55" cy="58" r="5" fill="currentColor" />
                </svg>
                <figcaption>
                  {ch.name} <span class="mono">{Math.round(a)}°</span>
                </figcaption>
              </figure>
            );
          })}
        </div>
        <div class="ws-col">
          {sel && selKey && (
            <div class="ws-toolbar">
              <strong>{show.channels[sel.c]?.name} key</strong>
              <input
                class="mono"
                type="number"
                step={0.05}
                value={selKey.t}
                aria-label="Time (s)"
                style={{ width: '5em' }}
                onInput={(e) => setChannel(sel.c, { keys: (show.channels[sel.c] as Channel).keys.map((k, j) => (j === sel.k ? { ...k, t: Number(e.currentTarget.value) } : k)) })}
              />
              s
              <input
                class="mono"
                type="number"
                value={selKey.angle}
                aria-label="Angle (degrees)"
                style={{ width: '4.5em' }}
                onInput={(e) => setChannel(sel.c, { keys: (show.channels[sel.c] as Channel).keys.map((k, j) => (j === sel.k ? { ...k, angle: Number(e.currentTarget.value) } : k)) })}
              />
              °
              <select
                value={selKey.ease}
                aria-label="Ease to the next key"
                onChange={(e) => setChannel(sel.c, { keys: (show.channels[sel.c] as Channel).keys.map((k, j) => (j === sel.k ? { ...k, ease: e.currentTarget.value as Ease } : k)) })}
              >
                <option value="linear">linear</option>
                <option value="smooth">smooth</option>
                <option value="step">step</option>
              </select>
              <button
                type="button"
                class="button button-small button-quiet"
                onClick={() => {
                  setChannel(sel.c, { keys: (show.channels[sel.c] as Channel).keys.filter((_, j) => j !== sel.k) });
                  setSel(null);
                }}
              >
                Delete key
              </button>
            </div>
          )}
          {show.channels.map((ch, i) => (
            <div key={i} class="ws-toolbar">
              <input value={ch.name} aria-label="Servo name" onInput={(e) => setChannel(i, { name: e.currentTarget.value })} />
              pin
              <input class="mono" type="number" value={ch.pin} style={{ width: '4em' }} aria-label="Pin or channel" onInput={(e) => setChannel(i, { pin: Number(e.currentTarget.value) })} />
              limits
              <input class="mono" type="number" value={ch.min} style={{ width: '4em' }} aria-label="Minimum angle" onInput={(e) => setChannel(i, { min: Number(e.currentTarget.value) })} />–
              <input class="mono" type="number" value={ch.max} style={{ width: '4em' }} aria-label="Maximum angle" onInput={(e) => setChannel(i, { max: Number(e.currentTarget.value) })} />
              <button type="button" class="button button-small button-quiet" aria-label={`Remove ${ch.name}`} onClick={() => setShow({ ...show, channels: show.channels.filter((_, j) => j !== i) })}>
                ✕
              </button>
            </div>
          ))}
          <p class="ws-muted">
            Double-click a row to add a keyframe; drag keyframes to move them. Each keyframe's ease shapes the move to the next one. Limits clamp every angle, here and in the sketch.
          </p>
        </div>
      </div>
    </section>
  );
}

export default defineWorkspaceTool(ServoChoreo);
