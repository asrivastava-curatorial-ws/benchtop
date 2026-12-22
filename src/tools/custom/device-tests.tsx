/**
 * Device tests (the offline half of infobyip.com's tools): keyboard, mouse, gamepad, monitor,
 * speakers, camera and microphone, touch and stylus, storage speed, the clock against a time
 * server, what WebRTC reveals, and processor and graphics.  Nothing leaves the computer
 * except the time-server question, which the person starts.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { findCamera, openCamera } from '../../lib/camera';
import { isDesktop, saveFile } from '../../platform';
import { type DiskResult, diskSpeed, type NtpResult, pickTestFolder, timeServer } from '../../platform/devices';
import { defineWorkspaceTool } from '../types';

const Desktop = ({ what }: { what: string }) => <p class="tool-note">{what} needs the Benchtop desktop app.</p>;

/* ------------------------------------------------------------ keyboard -- */

const ROWS: readonly (readonly [string, number?][])[] = [
  [['Escape'], ['F1'], ['F2'], ['F3'], ['F4'], ['F5'], ['F6'], ['F7'], ['F8'], ['F9'], ['F10'], ['F11'], ['F12']],
  [['Backquote'], ['Digit1'], ['Digit2'], ['Digit3'], ['Digit4'], ['Digit5'], ['Digit6'], ['Digit7'], ['Digit8'], ['Digit9'], ['Digit0'], ['Minus'], ['Equal'], ['Backspace', 2]],
  [['Tab', 1.5], ['KeyQ'], ['KeyW'], ['KeyE'], ['KeyR'], ['KeyT'], ['KeyY'], ['KeyU'], ['KeyI'], ['KeyO'], ['KeyP'], ['BracketLeft'], ['BracketRight'], ['Backslash', 1.5]],
  [['CapsLock', 1.75], ['KeyA'], ['KeyS'], ['KeyD'], ['KeyF'], ['KeyG'], ['KeyH'], ['KeyJ'], ['KeyK'], ['KeyL'], ['Semicolon'], ['Quote'], ['Enter', 2.25]],
  [['ShiftLeft', 2.25], ['KeyZ'], ['KeyX'], ['KeyC'], ['KeyV'], ['KeyB'], ['KeyN'], ['KeyM'], ['Comma'], ['Period'], ['Slash'], ['ShiftRight', 2.75]],
  [
    ['ControlLeft', 1.25],
    ['MetaLeft', 1.25],
    ['AltLeft', 1.25],
    ['Space', 6.25],
    ['AltRight', 1.25],
    ['MetaRight', 1.25],
    ['ContextMenu', 1.25],
    ['ControlRight', 1.25],
  ],
  [['ArrowLeft'], ['ArrowUp'], ['ArrowDown'], ['ArrowRight'], ['Insert'], ['Delete'], ['Home'], ['End'], ['PageUp'], ['PageDown'], ['PrintScreen'], ['NumLock']],
];
const label = (code: string): string =>
  code
    .replace(/^Key|^Digit/, '')
    .replace(/^Arrow(.*)/, (_, d: string) => ({ Left: '←', Right: '→', Up: '↑', Down: '↓' })[d] ?? d)
    .replace(/(Left|Right)$/, (m) => (m === 'Left' ? ' L' : ' R'))
    .replace('Backquote', '`')
    .replace('Minus', '-')
    .replace('Equal', '=')
    .replace('BracketLeft', '[')
    .replace('BracketRight', ']')
    .replace('Backslash', '\\')
    .replace('Semicolon', ';')
    .replace('Quote', "'")
    .replace('Comma', ',')
    .replace('Period', '.')
    .replace('Slash', '/');

function KeyboardTest() {
  const [down, setDown] = useState<Set<string>>(new Set());
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const [log, setLog] = useState<string[]>([]);
  const [most, setMost] = useState(0);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.code !== 'F5' && e.code !== 'F12') e.preventDefault();
      setDown((d) => {
        const next = new Set(d).add(e.code);
        setMost((m) => Math.max(m, next.size));
        return next;
      });
      setSeen((s) => new Set(s).add(e.code));
      setLog((l) => [`${e.repeat ? '↻ ' : ''}${e.code}  key="${e.key}"  location=${e.location}`, ...l].slice(0, 12));
    };
    const release = (e: KeyboardEvent) =>
      setDown((d) => {
        const next = new Set(d);
        next.delete(e.code);
        return next;
      });
    const blur = () => setDown(new Set());
    window.addEventListener('keydown', press);
    window.addEventListener('keyup', release);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', press);
      window.removeEventListener('keyup', release);
      window.removeEventListener('blur', blur);
    };
  }, []);
  return (
    <section class="ws-main" data-testid="keyboard-test">
      <p class="ws-muted">Press every key: keys turn green once they have worked and blue while held. Hold several at once to test rollover (ghosting).</p>
      <div class="kt-board">
        {ROWS.map((row, i) => (
          <div key={i} class="kt-row">
            {row.map(([code, w]) => (
              <span key={code} class={`kt-key${down.has(code) ? ' is-down' : seen.has(code) ? ' is-seen' : ''}`} style={{ flexGrow: w ?? 1 }}>
                {label(code)}
              </span>
            ))}
          </div>
        ))}
      </div>
      <p data-testid="kt-stats">
        {seen.size} keys work · {down.size} held now · most held at once: {most}
      </p>
      <pre class="mono kt-log">{log.join('\n')}</pre>
    </section>
  );
}

/* --------------------------------------------------------------- mouse -- */

function MouseTest() {
  const [buttons, setButtons] = useState(0);
  const [clicks, setClicks] = useState<Record<string, number>>({});
  const [wheel, setWheel] = useState({ x: 0, y: 0, events: 0 });
  const [rate, setRate] = useState(0);
  const [double, setDouble] = useState<number | null>(null);
  const last = useRef(0);
  const moves = useRef<number[]>([]);
  const names = ['Left', 'Right', 'Middle', 'Back', 'Forward'];
  const bit = [1, 2, 4, 8, 16];
  return (
    <section class="ws-main" data-testid="mouse-test">
      <div
        class="mt-pad"
        onPointerMove={(e) => {
          const now = performance.now();
          const list = moves.current;
          list.push(now);
          while (list.length && now - (list[0] as number) > 1000) list.shift();
          setRate(list.length);
          setButtons(e.buttons);
        }}
        onPointerDown={(e) => {
          setButtons(e.buttons);
          const name = names[e.button] ?? `Button ${e.button}`;
          setClicks((c) => ({ ...c, [name]: (c[name] ?? 0) + 1 }));
          if (e.button === 0) {
            const now = performance.now();
            if (now - last.current < 600) setDouble(Math.round(now - last.current));
            last.current = now;
          }
        }}
        onPointerUp={(e) => setButtons(e.buttons)}
        onContextMenu={(e) => e.preventDefault()}
        onAuxClick={(e) => e.preventDefault()}
        onWheel={(e) => {
          e.preventDefault();
          setWheel((w) => ({ x: w.x + e.deltaX, y: w.y + e.deltaY, events: w.events + 1 }));
        }}
      >
        Click, double-click, scroll and move the mouse here
      </div>
      <div class="ws-toolbar">
        {names.map((n, i) => (
          <span key={n} class={`ws-pill${buttons & (bit[i] as number) ? ' is-warn' : ''}`}>
            {n}: {clicks[n] ?? 0}
          </span>
        ))}
      </div>
      <p data-testid="mt-stats">
        Wheel: {wheel.events} steps ({Math.round(wheel.y)} px down, {Math.round(wheel.x)} px across) · Pointer reports: {rate}/s while moving (the polling rate is at least this; the screen refresh can
        cap it) · Last double-click gap: {double ?? '—'} ms
      </p>
    </section>
  );
}

/* ------------------------------------------------------------- gamepad -- */

function GamepadTest() {
  const [pads, setPads] = useState<(Gamepad | null)[]>([]);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setPads(navigator.getGamepads ? [...navigator.getGamepads()] : []);
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, []);
  const live = pads.filter((p): p is Gamepad => !!p);
  return (
    <section class="ws-main" data-testid="gamepad-test">
      {!live.length && <p class="ws-muted">Connect a gamepad and press any button on it (browsers only report a pad after a press).</p>}
      {live.map((p) => (
        <div key={p.index} class="ws-col">
          <strong>
            {p.index + 1}. {p.id}
          </strong>
          <span class="ws-muted">
            Mapping: {p.mapping || 'non-standard'} · {p.axes.length} axes · {p.buttons.length} buttons
          </span>
          <div class="gp-axes">
            {p.axes.map((a, i) => (
              <label key={i} class="ws-toolbar">
                Axis {i}
                <meter min={-1} max={1} value={a} />
                <span class="mono">{a.toFixed(2)}</span>
              </label>
            ))}
          </div>
          <div class="ws-toolbar">
            {p.buttons.map((b, i) => (
              <span key={i} class={`ws-pill${b.pressed ? ' is-warn' : ''}`}>
                {i}
                {b.value > 0 && b.value < 1 ? ` ${b.value.toFixed(2)}` : ''}
              </span>
            ))}
          </div>
          {(p as Gamepad & { vibrationActuator?: { playEffect: (t: string, o: object) => Promise<unknown> } }).vibrationActuator && (
            <button
              type="button"
              class="button button-small"
              onClick={() =>
                void (p as Gamepad & { vibrationActuator: { playEffect: (t: string, o: object) => Promise<unknown> } }).vibrationActuator
                  .playEffect('dual-rumble', { duration: 600, strongMagnitude: 1, weakMagnitude: 0.6 })
                  .catch(() => undefined)
              }
            >
              Rumble
            </button>
          )}
        </div>
      ))}
    </section>
  );
}

/* ------------------------------------------------------------- monitor -- */

const FILLS = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#808080', 'gradient', 'checker'];

function MonitorTest() {
  const [fill, setFill] = useState(-1);
  const [hz, setHz] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const times: number[] = [];
    const tick = (t: number) => {
      times.push(t);
      if (times.length > 120) times.shift();
      if (times.length > 10) setHz(Math.round((1000 * (times.length - 1)) / ((times[times.length - 1] as number) - (times[0] as number))));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const media = (q: string) => (typeof matchMedia === 'function' ? matchMedia(q).matches : false);
  const facts: [string, string][] = [
    ['Screen', `${screen.width} × ${screen.height} (available ${screen.availWidth} × ${screen.availHeight})`],
    ['Device pixels', `${Math.round(screen.width * devicePixelRatio)} × ${Math.round(screen.height * devicePixelRatio)} at ${devicePixelRatio}× scaling`],
    ['Colour depth', `${screen.colorDepth} bits`],
    ['Gamut', media('(color-gamut: rec2020)') ? 'Rec. 2020' : media('(color-gamut: p3)') ? 'Display P3' : 'sRGB'],
    ['HDR', media('(dynamic-range: high)') ? 'yes' : 'no'],
    ['Refresh (measured)', `${hz} Hz`],
  ];
  const style =
    FILLS[fill] === 'gradient'
      ? { background: 'linear-gradient(90deg, #000, #fff)' }
      : FILLS[fill] === 'checker'
        ? { background: 'repeating-conic-gradient(#000 0% 25%, #fff 0% 50%) 0 0 / 2px 2px' }
        : { background: FILLS[fill] };
  return (
    <section class="ws-main" data-testid="monitor-test">
      <table class="ws-table">
        <tbody>
          {facts.map(([k, v]) => (
            <tr key={k}>
              <th>{k}</th>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div class="ws-toolbar">
        <button
          type="button"
          class="button"
          data-testid="mon-start"
          onClick={() => {
            setFill(0);
            void box.current?.requestFullscreen?.().catch(() => undefined);
          }}
        >
          Start the full-screen test
        </button>
        <span class="ws-muted">
          Click or press Space for the next colour (black, white, red, green, blue, grey, gradient, 1-pixel checks); Esc ends. Look for stuck or dead pixels, banding and blur.
        </span>
      </div>
      <div
        ref={box}
        class="mon-fill"
        hidden={fill < 0}
        style={style}
        tabIndex={-1}
        onClick={() => setFill((f) => (f + 1) % FILLS.length)}
        onKeyDown={(e) => {
          if (e.key === ' ') setFill((f) => (f + 1) % FILLS.length);
          if (e.key === 'Escape') setFill(-1);
        }}
      />
    </section>
  );
}

/* ------------------------------------------------------------ speakers -- */

function SpeakerTest() {
  const ctx = useRef<AudioContext | null>(null);
  const [playing, setPlaying] = useState('');
  const play = (what: string, pan: number, kind: 'tone' | 'sweep' | 'noise' | 'phase') => {
    ctx.current ??= new AudioContext();
    const ac = ctx.current;
    void ac.resume();
    const out = ac.createGain();
    out.gain.value = 0.25;
    const panner = ac.createStereoPanner();
    panner.pan.value = pan;
    out.connect(panner).connect(ac.destination);
    const t = ac.currentTime;
    if (kind === 'noise') {
      const buffer = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
      const d = buffer.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + w * 0.099046;
        b1 = 0.963 * b1 + w * 0.2965164;
        b2 = 0.57 * b2 + w * 1.0526913;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
      }
      const src = ac.createBufferSource();
      src.buffer = buffer;
      src.connect(out);
      src.start(t);
    } else if (kind === 'phase') {
      // The same tone in both ears, then with the right channel inverted: bass thins if a speaker is wired backwards.
      const osc = ac.createOscillator();
      osc.frequency.value = 80;
      const split = ac.createChannelMerger(2);
      const inv = ac.createGain();
      inv.gain.setValueAtTime(1, t);
      inv.gain.setValueAtTime(-1, t + 1.5);
      osc.connect(split, 0, 0);
      osc.connect(inv).connect(split, 0, 1);
      split.connect(out);
      osc.start(t);
      osc.stop(t + 3);
    } else {
      const osc = ac.createOscillator();
      osc.frequency.setValueAtTime(kind === 'sweep' ? 20 : 440, t);
      if (kind === 'sweep') osc.frequency.exponentialRampToValueAtTime(20000, t + 8);
      osc.connect(out);
      osc.start(t);
      osc.stop(t + (kind === 'sweep' ? 8 : 1.5));
    }
    setPlaying(what);
    setTimeout(() => setPlaying(''), kind === 'sweep' ? 8000 : kind === 'noise' ? 2000 : 3000);
  };
  return (
    <section class="ws-main" data-testid="speaker-test">
      <p class="ws-muted">Turn the volume down first. Each test plays once.</p>
      <div class="ws-toolbar">
        <button type="button" class="button" onClick={() => play('Left', -1, 'tone')} data-testid="sp-left">
          Left
        </button>
        <button type="button" class="button" onClick={() => play('Both', 0, 'tone')}>
          Both
        </button>
        <button type="button" class="button" onClick={() => play('Right', 1, 'tone')}>
          Right
        </button>
        <button type="button" class="button" onClick={() => play('Sweep 20 Hz – 20 kHz', 0, 'sweep')}>
          Frequency sweep
        </button>
        <button type="button" class="button" onClick={() => play('Pink noise', 0, 'noise')}>
          Pink noise
        </button>
        <button type="button" class="button" onClick={() => play('Polarity', 0, 'phase')}>
          Polarity
        </button>
      </div>
      <p data-testid="sp-state">{playing ? `Playing: ${playing}` : 'Ready.'}</p>
      <p class="ws-muted">
        The sweep shows the range you (and your speakers) can hear. In the polarity test the bass should sound the same in both halves; if the second half is fuller, one speaker is wired backwards.
      </p>
    </section>
  );
}

/* ------------------------------------------------------ camera and mic -- */

function CameraTest() {
  const video = useRef<HTMLVideoElement>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [camera, setCamera] = useState('');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [info, setInfo] = useState('');
  const [level, setLevel] = useState(0);
  const [error, setError] = useState('');
  useEffect(
    () => () => {
      for (const t of stream?.getTracks() ?? []) t.stop();
    },
    [stream],
  );
  const start = async () => {
    setError('');
    try {
      for (const t of stream?.getTracks() ?? []) t.stop();
      const media = navigator.mediaDevices;
      const label = devices.find((d) => d.deviceId === camera)?.label;
      // The camera and the microphone are opened apart, so a missing microphone still leaves the picture.
      const cam = await openCamera(media, { id: camera, label }, { width: { ideal: 1920 } });
      const mic = await media.getUserMedia({ audio: true }).catch((e: unknown) => {
        setError(`Microphone: ${e instanceof Error ? e.message || e.name : String(e)}`);
        return null;
      });
      const s = new MediaStream([...cam.stream.getTracks(), ...(mic?.getTracks() ?? [])]);
      setStream(s);
      if (video.current) video.current.srcObject = s;
      const list = await media.enumerateDevices();
      setDevices(list);
      const now = camera
        ? findCamera(
            list.filter((d) => d.kind === 'videoinput'),
            { id: cam.id, label: cam.label },
          )
        : undefined;
      if (now && now.deviceId !== camera) setCamera(now.deviceId);
      const settings = s.getVideoTracks()[0]?.getSettings();
      const note = cam.same ? '' : ` (asked for ${label ?? 'another camera'})`;
      setInfo(settings ? `${settings.width} × ${settings.height} at ${Math.round(settings.frameRate ?? 0)} fps · ${s.getVideoTracks()[0]?.label}${note}` : 'No camera picture.');
      if (!mic) return;
      const ac = new AudioContext();
      const analyser = ac.createAnalyser();
      ac.createMediaStreamSource(s).connect(analyser);
      const data = new Float32Array(analyser.fftSize);
      const tick = () => {
        if (!s.active) return void ac.close();
        analyser.getFloatTimeDomainData(data);
        let peak = 0;
        for (const v of data) peak = Math.max(peak, Math.abs(v));
        setLevel(peak);
        requestAnimationFrame(tick);
      };
      tick();
    } catch (e) {
      setError(e instanceof Error ? (e.name && e.name !== 'Error' ? `${e.name}: ${e.message}` : e.message) : String(e));
    }
  };
  const snapshot = () => {
    const v = video.current;
    if (!v?.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')?.drawImage(v, 0, 0);
    c.toBlob((b) => b && void saveFile('camera.png', b, 'image/png'));
  };
  return (
    <section class="ws-main" data-testid="camera-test">
      <div class="ws-toolbar">
        <select value={camera} aria-label="Camera" onChange={(e) => setCamera(e.currentTarget.value)}>
          <option value="">Default camera</option>
          {devices
            .filter((d) => d.kind === 'videoinput')
            .map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || d.deviceId.slice(0, 8)}
              </option>
            ))}
        </select>
        <button type="button" class="button" onClick={() => void start()} data-testid="cam-start">
          {stream ? 'Restart' : 'Start camera and microphone'}
        </button>
        <button type="button" class="button button-quiet" disabled={!stream} onClick={snapshot}>
          Save a still
        </button>
        <button
          type="button"
          class="button button-quiet"
          disabled={!stream}
          onClick={() => {
            for (const t of stream?.getTracks() ?? []) t.stop();
            setStream(null);
          }}
        >
          Stop
        </button>
      </div>
      {error && <p class="tool-note is-warning">{error}</p>}
      <video ref={video} autoplay playsInline muted class="cam-view" />
      <p>{info}</p>
      <label class="ws-toolbar">
        Microphone
        <meter min={0} max={1} low={0.6} high={0.9} value={level} />
        <span class="mono">{level > 0 ? `${(20 * Math.log10(level)).toFixed(0)} dBFS` : '—'}</span>
      </label>
      <p class="ws-muted">Nothing is recorded or sent; the picture and sound stay in this window.</p>
    </section>
  );
}

/* ----------------------------------------------------- touch and stylus -- */

function TouchTest() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [active, setActive] = useState<Map<number, PointerEvent>>(new Map());
  const [most, setMost] = useState(0);
  const draw = (e: PointerEvent) => {
    const c = canvas.current;
    const g = c?.getContext('2d');
    if (!c || !g) return;
    const r = c.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * c.width;
    const y = ((e.clientY - r.top) / r.height) * c.height;
    g.fillStyle = `hsl(${(e.pointerId * 67) % 360} 80% 50% / 0.8)`;
    g.beginPath();
    g.arc(x, y, 2 + (e.pressure || 0.5) * 10, 0, Math.PI * 2);
    g.fill();
  };
  const update = (e: PointerEvent, gone = false) => {
    setActive((m) => {
      const next = new Map(m);
      if (gone) next.delete(e.pointerId);
      else next.set(e.pointerId, e);
      setMost((x) => Math.max(x, next.size));
      return next;
    });
  };
  return (
    <section class="ws-main" data-testid="touch-test">
      <canvas
        ref={canvas}
        width={1200}
        height={600}
        class="tt-canvas"
        onPointerDown={(e) => {
          (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
          update(e);
          draw(e);
        }}
        onPointerMove={(e) => {
          if (e.buttons || e.pointerType === 'touch') {
            update(e);
            draw(e);
          }
        }}
        onPointerUp={(e) => update(e, true)}
        onPointerCancel={(e) => update(e, true)}
      />
      <div class="ws-toolbar">
        <span>
          Touching now: {active.size} · most at once: {most}
        </span>
        <button type="button" class="button button-small button-quiet" onClick={() => canvas.current?.getContext('2d')?.clearRect(0, 0, 1200, 600)}>
          Clear
        </button>
      </div>
      <table class="ws-table">
        <tbody>
          {[...active.values()].map((e) => (
            <tr key={e.pointerId}>
              <th>
                {e.pointerType} {e.pointerId}
              </th>
              <td class="mono">
                pressure {e.pressure.toFixed(2)} · size {Math.round(e.width)}×{Math.round(e.height)} · tilt {e.tiltX}°/{e.tiltY}° · twist {e.twist}°
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/* ------------------------------------------------------- storage speed -- */

function StorageSpeed() {
  const [folder, setFolder] = useState('');
  const [size, setSize] = useState(256);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DiskResult | null>(null);
  const [error, setError] = useState('');
  if (!isDesktop) return <Desktop what="Measuring a drive" />;
  return (
    <section class="ws-main" data-testid="storage-speed">
      <div class="ws-toolbar">
        <button type="button" class="button" onClick={() => void pickTestFolder().then((f) => f && setFolder(f))}>
          Choose a folder on the drive…
        </button>
        <span class="mono grow">{folder || 'No folder chosen'}</span>
        <select value={size} aria-label="Test file size" onChange={(e) => setSize(Number(e.currentTarget.value))}>
          {[64, 256, 1024, 4096].map((n) => (
            <option key={n} value={n}>
              {n >= 1024 ? `${n / 1024} GB` : `${n} MB`}
            </option>
          ))}
        </select>
        <button
          type="button"
          class="button button-primary"
          disabled={!folder || busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              setResult(await diskSpeed(folder, size));
            } catch (e) {
              setError(String(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Measuring…' : 'Measure'}
        </button>
      </div>
      {error && <p class="tool-note is-warning">{error}</p>}
      {result && (
        <table class="ws-table">
          <tbody>
            <tr>
              <th>Sequential write</th>
              <td>{result.writeMbS.toFixed(0)} MB/s</td>
            </tr>
            <tr>
              <th>Sequential read</th>
              <td>
                {result.readMbS.toFixed(0)} MB/s{result.cached ? ' (partly from memory cache)' : ''}
              </td>
            </tr>
            <tr>
              <th>Random 4 KB read</th>
              <td>{Math.round(result.randomReadIops).toLocaleString()} IOPS</td>
            </tr>
            <tr>
              <th>Random 4 KB write</th>
              <td>{Math.round(result.randomWriteIops).toLocaleString()} IOPS</td>
            </tr>
          </tbody>
        </table>
      )}
      {result?.notes.map((n) => (
        <p key={n} class="ws-muted">
          {n}
        </p>
      ))}
      <p class="ws-muted">A temporary file of the chosen size is written and read, then deleted. Use a size larger than the drive's cache for honest numbers.</p>
    </section>
  );
}

/* --------------------------------------------------------------- clock -- */

function ClockCheck() {
  const [server, setServer] = useState('pool.ntp.org');
  const [result, setResult] = useState<NtpResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <section class="ws-main" data-testid="clock-check">
      <p class="dt-readout mono">{new Date(now).toLocaleTimeString()}</p>
      <p class="ws-muted">
        This computer: {new Date(now).toISOString()} UTC · zone {zone} (UTC{-new Date().getTimezoneOffset() >= 0 ? '+' : '−'}
        {String(Math.floor(Math.abs(new Date().getTimezoneOffset()) / 60)).padStart(2, '0')}:{String(Math.abs(new Date().getTimezoneOffset()) % 60).padStart(2, '0')})
      </p>
      {isDesktop ? (
        <>
          <div class="ws-toolbar">
            <input class="mono" value={server} aria-label="Time server" onInput={(e) => setServer(e.currentTarget.value)} list="ntp-servers" />
            <datalist id="ntp-servers">
              {['pool.ntp.org', 'time.google.com', 'time.cloudflare.com', 'time.nist.gov', 'samay1.nic.in', 'time.windows.com'].map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            <button
              type="button"
              class="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError('');
                try {
                  setResult(await timeServer(server.trim()));
                } catch (e) {
                  setError(String(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? 'Asking…' : 'Compare with the time server'}
            </button>
          </div>
          {error && <p class="tool-note is-warning">{error}</p>}
          {result && (
            <p class={`tool-note${Math.abs(result.offsetMs) > 1000 ? ' is-warning' : ''}`} data-testid="clock-result">
              This clock is {Math.abs(result.offsetMs) < 1 ? 'within a millisecond of' : `${Math.abs(result.offsetMs).toFixed(1)} ms ${result.offsetMs > 0 ? 'behind' : 'ahead of'}`} {result.server} (
              {result.address}, stratum {result.stratum}, round trip {result.delayMs.toFixed(1)} ms).
            </p>
          )}
        </>
      ) : (
        <Desktop what="Asking a time server (NTP)" />
      )}
    </section>
  );
}

/* -------------------------------------------------------------- WebRTC -- */

function WebRtcCheck() {
  const [found, setFound] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const run = async () => {
    setError('');
    if (typeof RTCPeerConnection === 'undefined') {
      setFound([]);
      setError('WebRTC is switched off in this web view, so pages here cannot use it to reveal addresses.');
      return;
    }
    const pc = new RTCPeerConnection({ iceServers: [] });
    const out = new Set<string>();
    pc.createDataChannel('probe');
    pc.onicecandidate = (e) => {
      const c = e.candidate?.candidate;
      const m = c ? /candidate:\S+ \d+ \S+ \d+ (\S+) \d+ typ (\S+)/.exec(c) : null;
      if (m) out.add(`${m[1]} (${m[2]})`);
    };
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((r) => setTimeout(r, 1500));
    pc.close();
    setFound([...out]);
  };
  return (
    <section class="ws-main" data-testid="webrtc-check">
      <p class="ws-muted">
        Websites can ask WebRTC for this computer's network addresses. This check does the same with no server involved, so it shows what is exposed locally; a STUN server would add the public
        address.
      </p>
      <button type="button" class="button" onClick={() => void run()} data-testid="rtc-run">
        Check
      </button>
      {error && <p class="tool-note">{error}</p>}
      {found &&
        !error &&
        (found.length ? (
          found.map((f) => (
            <p key={f} class="mono">
              {f}
            </p>
          ))
        ) : (
          <p class="tool-note">No addresses were offered.</p>
        ))}
      {found?.some((f) => /^\d+\.\d+\.\d+\.\d+ /.test(f)) && <p class="tool-note is-warning">Raw IP addresses are visible. Browsers that hide them show a random name ending in .local instead.</p>}
    </section>
  );
}

/* ------------------------------------------------- processor and graphics -- */

function CpuGpu() {
  const [score, setScore] = useState<{ single: number; multi: number; threads: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const gl = (() => {
    try {
      const c = document.createElement('canvas');
      const g = (c.getContext('webgl2') ?? c.getContext('webgl')) as WebGLRenderingContext | null;
      if (!g) return null;
      const dbg = g.getExtension('WEBGL_debug_renderer_info');
      return {
        version: g.getParameter(g.VERSION) as string,
        vendor: (dbg ? g.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : g.getParameter(g.VENDOR)) as string,
        renderer: (dbg ? g.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER)) as string,
        maxTexture: g.getParameter(g.MAX_TEXTURE_SIZE) as number,
      };
    } catch {
      return null;
    }
  })();
  const work = 'let n=0,x=0;const end=performance.now()+1500;while(performance.now()<end){for(let i=0;i<2e4;i++){x=(x*1103515245+12345)%2147483648;n+=Math.sqrt(x)}}postMessage(Math.round(n/1e6))';
  const bench = async () => {
    setBusy(true);
    const url = URL.createObjectURL(new Blob([work], { type: 'text/javascript' }));
    const once = () =>
      new Promise<number>((resolve) => {
        const w = new Worker(url);
        w.onmessage = (e) => {
          resolve(e.data as number);
          w.terminate();
        };
      });
    const single = await once();
    const threads = Math.max(1, navigator.hardwareConcurrency || 1);
    const multi = (await Promise.all(Array.from({ length: threads }, once))).reduce((a, b) => a + b, 0);
    URL.revokeObjectURL(url);
    setScore({ single, multi, threads });
    setBusy(false);
  };
  const facts: [string, string][] = [
    ['Logical processors', String(navigator.hardwareConcurrency || 'unknown')],
    ['Memory (rounded)', (navigator as Navigator & { deviceMemory?: number }).deviceMemory ? `${(navigator as Navigator & { deviceMemory?: number }).deviceMemory} GB or more` : 'not reported'],
    ['Platform', navigator.platform || 'unknown'],
    ['Graphics', gl ? `${gl.renderer} (${gl.vendor})` : 'WebGL not available'],
    ['WebGL', gl ? `${gl.version}, textures up to ${gl.maxTexture}px` : '—'],
    ['WebGPU', 'gpu' in navigator ? 'available' : 'not available'],
  ];
  return (
    <section class="ws-main" data-testid="cpu-gpu">
      <table class="ws-table">
        <tbody>
          {facts.map(([k, v]) => (
            <tr key={k}>
              <th>{k}</th>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" class="button" disabled={busy} onClick={() => void bench()} data-testid="cpu-run">
        {busy ? 'Running (about 3 s)…' : 'Run a quick speed test'}
      </button>
      {score && (
        <p class="tool-note" data-testid="cpu-score">
          One core: {score.single} · all {score.threads} threads: {score.multi} ({(score.multi / Math.max(1, score.single)).toFixed(1)}× one core). Higher is faster; compare runs on the same app
          version only.
        </p>
      )}
    </section>
  );
}

const TOOLS: Record<string, () => preact.JSX.Element> = {
  'keyboard-test': KeyboardTest,
  'mouse-test': MouseTest,
  'gamepad-test': GamepadTest,
  'monitor-test': MonitorTest,
  'speaker-test': SpeakerTest,
  'camera-test': CameraTest,
  'touch-test': TouchTest,
  'storage-speed': StorageSpeed,
  'clock-check': ClockCheck,
  'webrtc-check': WebRtcCheck,
  'cpu-gpu': CpuGpu,
};

function DeviceTests({ toolId }: { toolId: string }) {
  const Tool = TOOLS[toolId];
  return Tool ? <Tool /> : <p class="tool-note">Unknown device test.</p>;
}

export const DEVICE_TOOL_IDS = Object.keys(TOOLS);
export default defineWorkspaceTool(DeviceTests);
