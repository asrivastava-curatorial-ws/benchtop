/**
 * LAN Chat: text, files, voice, video and screen sharing with other Benchtop users on the
 * same network — found automatically or added by address — with no server, account, STUN
 * or TURN.  Identities are checked with a safety number; every contact, file and call is
 * accepted by the person receiving it (src-tauri/src/lanchat.rs drops anything else).
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useDocument } from '../../lib/kv-store';
import { isDesktop } from '../../platform';
import { formatSize, pickPaths } from '../../platform/ai';
import * as chat from '../../platform/lanchat';
import { defineWorkspaceTool } from '../types';

type CallKind = 'voice' | 'video' | 'screen';

interface Line {
  readonly id: string;
  readonly mine: boolean;
  readonly text: string;
  readonly at: number;
}

interface Transfer {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly incoming: boolean;
  done: number;
  state: 'offered' | 'waiting' | 'moving' | 'done' | 'declined' | 'failed';
  note?: string;
}

interface Call {
  readonly stream: number;
  readonly kind: CallKind;
  readonly mime: string;
  readonly incoming: boolean;
  state: 'ringing' | 'live';
}

interface Session {
  readonly key: string;
  name: string;
  safety: string;
  accepted: boolean;
  remoteAccepted: boolean;
  known: boolean;
  initiator: boolean;
  open: boolean;
  lines: Line[];
  files: Transfer[];
  calls: Call[];
  unread: number;
}

/** Stream numbers: the side that opened the connection sends 1–2, the other 3–4, so the two directions never share one. */
const streamFor = (initiator: boolean, kind: CallKind): number => (initiator ? 0 : 2) + (kind === 'screen' ? 2 : 1);

const MIMES: Record<CallKind, readonly string[]> = {
  voice: ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'],
  video: ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'],
  screen: ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'],
};

function pickMime(kind: CallKind): string | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaSource === 'undefined') return null;
  return MIMES[kind].find((m) => MediaRecorder.isTypeSupported(m) && MediaSource.isTypeSupported(m)) ?? null;
}

/** Plays a peer's recording as it arrives, staying near the live edge. */
class LivePlayer {
  readonly element: HTMLVideoElement;
  private source = new MediaSource();
  private buffer: SourceBuffer | null = null;
  private queue: Uint8Array<ArrayBuffer>[] = [];
  constructor(mime: string) {
    this.element = document.createElement('video');
    this.element.autoplay = true;
    this.element.playsInline = true;
    this.element.className = 'lc-video';
    this.element.src = URL.createObjectURL(this.source);
    this.source.addEventListener('sourceopen', () => {
      this.buffer = this.source.addSourceBuffer(mime);
      this.buffer.mode = 'sequence';
      this.buffer.addEventListener('updateend', () => this.pump());
      this.pump();
    });
  }
  push(bytes: Uint8Array): void {
    this.queue.push(new Uint8Array(bytes));
    this.pump();
  }
  private pump(): void {
    const buffer = this.buffer;
    if (!buffer || buffer.updating) return;
    const ranges = buffer.buffered;
    if (ranges.length) {
      const end = ranges.end(ranges.length - 1);
      if (end - this.element.currentTime > 1.2) this.element.currentTime = Math.max(0, end - 0.25);
      // Keep the last half minute only.
      if (this.element.currentTime - ranges.start(0) > 40) {
        buffer.remove(ranges.start(0), this.element.currentTime - 30);
        return;
      }
    }
    const next = this.queue.shift();
    if (next) {
      try {
        buffer.appendBuffer(next);
      } catch {
        this.queue.length = 0;
      }
    }
    if (this.element.paused) void this.element.play().catch(() => undefined);
  }
  close(): void {
    URL.revokeObjectURL(this.element.src);
    this.element.remove();
  }
}

const shortKey = (key: string): string =>
  key
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 12)
    .replace(/(.{4})/g, '$1 ')
    .trim();

function LanChat() {
  const [profile, setProfile, ready] = useDocument<{ name: string }>(
    'lan-chat-profile',
    () => ({ name: '' }),
    (v) => (v && typeof (v as { name?: unknown }).name === 'string' ? (v as { name: string }) : null),
  );
  const [info, setInfo] = useState<chat.ChatInfo | null>(null);
  const [peers, setPeers] = useState<chat.Peer[]>([]);
  const [sessions, setSessions] = useState<Record<string, Session>>({});
  const [current, setCurrent] = useState('');
  const [draft, setDraft] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const players = useRef(new Map<string, LivePlayer>());
  const recorders = useRef(new Map<string, { recorder: MediaRecorder; stream: MediaStream; queue: Promise<void> }>());
  const local = useRef(new Map<string, MediaStream>());
  const stage = useRef<HTMLDivElement>(null);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const currentRef = useRef(current);
  currentRef.current = current;

  const patch = (key: string, change: (s: Session) => void): void =>
    setSessions((all) => {
      const s = all[key];
      if (!s) return all;
      const copy: Session = { ...s, lines: [...s.lines], files: s.files.map((f) => ({ ...f })), calls: s.calls.map((c) => ({ ...c })) };
      change(copy);
      return { ...all, [key]: copy };
    });

  const setFileState = (key: string, id: string, state: Transfer['state']): void =>
    patch(key, (x) => {
      for (const f of x.files) if (f.id === id) f.state = state;
    });

  const stopSending = (key: string, stream: number): void => {
    const id = `${key}/${stream}`;
    const r = recorders.current.get(id);
    if (r) {
      if (r.recorder.state !== 'inactive') r.recorder.stop();
      for (const t of r.stream.getTracks()) t.stop();
      recorders.current.delete(id);
    }
    const preview = local.current.get(id);
    if (preview) {
      for (const t of preview.getTracks()) t.stop();
      local.current.delete(id);
    }
  };
  const stopPlaying = (key: string, stream: number): void => {
    const id = `${key}/${stream}`;
    players.current.get(id)?.close();
    players.current.delete(id);
  };
  const endCall = (key: string, call: Call, tell: boolean): void => {
    if (tell) void chat.send(key, { type: 'call-end', stream: call.stream }).catch(() => undefined);
    if (call.incoming) stopPlaying(key, call.stream);
    else stopSending(key, call.stream);
    patch(key, (s) => {
      s.calls = s.calls.filter((c) => !(c.stream === call.stream && c.incoming === call.incoming));
    });
  };

  const startSending = async (key: string, call: Call): Promise<void> => {
    const id = `${key}/${call.stream}`;
    const media = local.current.get(id);
    if (!media) return;
    const recorder = new MediaRecorder(media, { mimeType: call.mime, videoBitsPerSecond: call.kind === 'screen' ? 1_500_000 : 800_000, audioBitsPerSecond: 48_000 });
    const entry = { recorder, stream: media, queue: Promise.resolve() };
    recorder.ondataavailable = (event) => {
      if (!event.data.size) return;
      entry.queue = entry.queue.then(async () => {
        await chat.sendMedia(key, call.stream, new Uint8Array(await event.data.arrayBuffer())).catch(() => undefined);
      });
    };
    recorders.current.set(id, entry);
    recorder.start(250);
  };

  useEffect(() => {
    if (!isDesktop) return;
    let unlisten: (() => void) | undefined;
    void chat
      .onEvent((event) => {
        switch (event.type) {
          case 'peers':
            setPeers(event.peers);
            break;
          case 'session':
            setSessions((all) => ({
              ...all,
              [event.key]: {
                key: event.key,
                name: event.name,
                safety: event.safety,
                accepted: event.accepted,
                remoteAccepted: all[event.key]?.remoteAccepted ?? false,
                known: event.known,
                initiator: event.initiator,
                open: true,
                lines: all[event.key]?.lines ?? [],
                files: [],
                calls: [],
                unread: 0,
              },
            }));
            setCurrent((c) => c || event.key);
            break;
          case 'hello':
            patch(event.key, (s) => {
              s.name = event.name;
              s.remoteAccepted = event.accepted;
            });
            break;
          case 'closed':
            for (const c of sessionsRef.current[event.key]?.calls ?? []) {
              if (c.incoming) stopPlaying(event.key, c.stream);
              else stopSending(event.key, c.stream);
            }
            patch(event.key, (s) => {
              s.open = false;
              s.calls = [];
              s.lines.push({ id: `closed${Date.now()}`, mine: false, text: `— ${event.reason || 'Disconnected.'}`, at: Date.now() });
            });
            break;
          case 'message': {
            const m = event.message;
            const kind = String(m.type ?? '');
            const stream = Number(m.stream ?? 0);
            if (kind === 'text') {
              patch(event.key, (s) => {
                s.lines.push({ id: String(m.id ?? Date.now()), mine: false, text: String(m.text ?? '').slice(0, 8000), at: Date.now() });
                s.unread += 1;
              });
            } else if (kind === 'call-offer') {
              const callKind = (['voice', 'video', 'screen'].includes(String(m.media)) ? m.media : 'voice') as CallKind;
              patch(event.key, (s) => {
                s.calls = s.calls.filter((c) => !(c.incoming && c.stream === stream));
                s.calls.push({ stream, kind: callKind, mime: String(m.mime ?? ''), incoming: true, state: 'ringing' });
              });
            } else if (kind === 'call-accept') {
              const call = sessionsRef.current[event.key]?.calls.find((c) => !c.incoming && c.stream === stream);
              if (call) {
                patch(event.key, (s) => {
                  for (const c of s.calls) if (!c.incoming && c.stream === stream) c.state = 'live';
                });
                void startSending(event.key, call);
              }
            } else if (kind === 'call-decline' || kind === 'call-end') {
              for (const c of sessionsRef.current[event.key]?.calls ?? []) if (c.stream === stream) endCall(event.key, c, false);
            }
            break;
          }
          case 'file-offer':
            patch(event.key, (s) => {
              s.files.push({ id: event.id, name: event.name, size: event.size, incoming: true, done: 0, state: 'offered' });
            });
            break;
          case 'file-offered':
            patch(event.key, (s) => {
              s.files.push({ id: event.id, name: event.name, size: event.size, incoming: false, done: 0, state: 'waiting' });
            });
            break;
          case 'file-progress':
            patch(event.key, (s) => {
              for (const f of s.files) if (f.id === event.id) Object.assign(f, { done: event.done, state: 'moving' });
            });
            break;
          case 'file-received':
            patch(event.key, (s) => {
              for (const f of s.files) if (f.id === event.id) Object.assign(f, { done: f.size, state: 'done', note: `Saved to ${event.path}` });
            });
            break;
          case 'file-sent':
            patch(event.key, (s) => {
              for (const f of s.files) if (f.id === event.id) Object.assign(f, { done: f.size, state: 'done', note: 'Delivered and checked.' });
            });
            break;
          case 'file-declined':
            patch(event.key, (s) => {
              for (const f of s.files) if (f.id === event.id) f.state = 'declined';
            });
            break;
          case 'file-failed':
            patch(event.key, (s) => {
              for (const f of s.files) if (f.id === event.id) Object.assign(f, { state: 'failed', note: event.message });
            });
            break;
          case 'error':
            setError(event.message);
            break;
        }
      })
      .then((u) => {
        unlisten = u;
      });
    return () => {
      unlisten?.();
      for (const p of players.current.values()) p.close();
      for (const [id] of recorders.current) {
        const [key, stream] = id.split('/');
        stopSending(key ?? '', Number(stream));
      }
      void chat.stop().catch(() => undefined);
    };
  }, []);

  // Keep the remote players inside the call area.
  useEffect(() => {
    const host = stage.current;
    if (!host) return;
    for (const [id, player] of players.current) if (id.startsWith(`${current}/`) && player.element.parentElement !== host) host.append(player.element);
  });

  if (!isDesktop) {
    return (
      <div class="tool">
        <p class="tool-note">LAN Chat talks to other computers directly over the local network, so it needs the Benchtop desktop app.</p>
      </div>
    );
  }
  if (!ready) return <p class="ws-muted">Opening…</p>;

  const begin = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      const started = await chat.start(profile.name.trim() || 'Benchtop user', (packet) => {
        const call = sessionsRef.current[packet.key]?.calls.find((c) => c.incoming && c.stream === packet.stream && c.state === 'live');
        if (!call) return;
        const id = `${packet.key}/${packet.stream}`;
        let player = players.current.get(id);
        if (!player) {
          player = new LivePlayer(call.mime);
          players.current.set(id, player);
          if (packet.key === currentRef.current) stage.current?.append(player.element);
        }
        player.push(packet.bytes);
      });
      setInfo(started);
      setPeers([...started.peers]);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  const end = async (): Promise<void> => {
    for (const s of Object.values(sessions)) for (const c of s.calls) endCall(s.key, c, true);
    await chat.stop().catch(() => undefined);
    setInfo(null);
    setPeers([]);
    setSessions((all) => Object.fromEntries(Object.entries(all).map(([k, s]) => [k, { ...s, open: false, calls: [] }])));
  };
  const act = (work: Promise<unknown>): void => {
    setError('');
    void work.catch((e: unknown) => setError(String(e)));
  };

  const s = sessions[current];
  const sendText = (): void => {
    const text = draft.trim();
    if (!s || !text) return;
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    act(
      chat.send(s.key, { type: 'text', text, id }).then(() => {
        patch(s.key, (x) => {
          x.lines.push({ id, mine: true, text, at: Date.now() });
        });
        setDraft('');
      }),
    );
  };
  const offerCall = async (kind: CallKind): Promise<void> => {
    if (!s) return;
    const mime = pickMime(kind);
    if (!mime) throw new Error('This system web view cannot record and play live media (MediaRecorder with Media Source Extensions is missing).');
    const stream = streamFor(s.initiator, kind);
    const media =
      kind === 'screen'
        ? await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false })
        : await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: kind === 'video' ? { width: 640, height: 360, frameRate: 20 } : false });
    local.current.set(`${s.key}/${stream}`, media);
    for (const track of media.getVideoTracks()) track.addEventListener('ended', () => endCall(s.key, { stream, kind, mime, incoming: false, state: 'live' }, true));
    await chat.send(s.key, { type: 'call-offer', stream, media: kind, mime });
    patch(s.key, (x) => {
      x.calls = x.calls.filter((c) => c.incoming || c.stream !== stream);
      x.calls.push({ stream, kind, mime, incoming: false, state: 'ringing' });
    });
  };
  const answerCall = (call: Call, yes: boolean): void => {
    if (!s) return;
    if (yes && !MediaSource.isTypeSupported(call.mime)) {
      setError(`This computer cannot play ${call.mime}; the call was declined.`);
      yes = false;
    }
    act(
      chat.send(s.key, { type: yes ? 'call-accept' : 'call-decline', stream: call.stream }).then(() => {
        if (!yes) return endCall(s.key, call, false);
        patch(s.key, (x) => {
          for (const c of x.calls) if (c.incoming && c.stream === call.stream) c.state = 'live';
        });
      }),
    );
  };
  const offerFile = async (): Promise<void> => {
    if (!s) return;
    const picked = await pickPaths(true);
    for (const file of picked) await chat.sendFile(s.key, file.token);
  };

  const label: Record<CallKind, string> = { voice: 'voice call', video: 'video call', screen: 'screen' };
  const ordered = Object.values(sessions).sort((a, b) => Number(b.open) - Number(a.open) || a.name.localeCompare(b.name));
  const connectedKeys = new Set(
    Object.values(sessions)
      .filter((x) => x.open)
      .map((x) => x.key),
  );

  return (
    <section class="ws" data-testid="lan-chat">
      <aside class="ws-side">
        {!info ? (
          <form
            class="ws-col"
            onSubmit={(e) => {
              e.preventDefault();
              void begin();
            }}
          >
            <label>
              Your name on this network
              <input value={profile.name} maxLength={64} placeholder="e.g. Workshop PC" onInput={(e) => setProfile({ name: e.currentTarget.value })} data-testid="lc-name" />
            </label>
            <button type="submit" class="button" disabled={busy}>
              {busy ? 'Starting…' : 'Go online'}
            </button>
            <p class="ws-muted">Others on the same network see your name and can ask to chat. Nothing is sent until someone accepts.</p>
          </form>
        ) : (
          <div class="ws-col">
            <p>
              <strong>{info.name}</strong>
              <br />
              <span class="ws-muted">
                {info.address ?? 'no network address'}:{info.port} · key {shortKey(info.key)}
              </span>
            </p>
            {!info.discovery && <p class="tool-note is-warning">Broadcasts are blocked here, so others must add you by address.</p>}
            <button type="button" class="button button-small button-quiet" onClick={() => void end()}>
              Go offline
            </button>
            <form
              class="ws-toolbar"
              onSubmit={(e) => {
                e.preventDefault();
                if (address.trim()) act(chat.connect(address.trim()).then(() => setAddress('')));
              }}
            >
              <input class="mono grow" value={address} placeholder="192.168.1.20 or host:port" aria-label="Address to connect to" onInput={(e) => setAddress(e.currentTarget.value)} />
              <button type="submit" class="button button-small">
                Add
              </button>
            </form>
            <strong>On this network</strong>
            {peers.length === 0 && <p class="ws-muted">Looking for others…</p>}
            <ul class="ws-tree">
              {peers.map((p) => (
                <li key={p.key}>
                  <button type="button" disabled={connectedKeys.has(p.key)} onClick={() => act(chat.connect(`${p.address}:${p.port}`))}>
                    {p.known ? '★ ' : ''}
                    {p.name} <span class="ws-muted">{p.address}</span>
                  </button>
                </li>
              ))}
            </ul>
            {info.contacts.length > 0 && (
              <details>
                <summary>Verified contacts ({info.contacts.length})</summary>
                <ul class="ws-tree">
                  {info.contacts.map(([key, name]) => (
                    <li key={key}>
                      {name} <span class="ws-muted">{shortKey(key)}</span>{' '}
                      <button type="button" class="button button-small button-quiet" onClick={() => act(chat.forget(key))}>
                        Forget
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <p class="ws-muted">Received files go to {info.folder}.</p>
          </div>
        )}
        {ordered.length > 0 && <strong>Chats</strong>}
        <ul class="ws-tree">
          {ordered.map((x) => (
            <li key={x.key}>
              <button
                type="button"
                class={x.key === current ? 'is-active' : ''}
                onClick={() => {
                  setCurrent(x.key);
                  patch(x.key, (y) => {
                    y.unread = 0;
                  });
                }}
              >
                {x.open ? '● ' : '○ '}
                {x.name}
                {x.unread > 0 && x.key !== current ? ` (${x.unread})` : ''}
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <div class="ws-main">
        {error && (
          <p class="tool-note is-warning" role="alert">
            {error}
          </p>
        )}
        {!s && <p class="ws-muted">{info ? 'Choose someone on the network, or add an address, to start a chat.' : 'Go online to find others on this network.'}</p>}
        {s && (
          <>
            <div class="ws-toolbar">
              <h3 class="grow">{s.name}</h3>
              {s.open && s.accepted && (
                <>
                  <button type="button" class="button button-small" onClick={() => act(offerFile())}>
                    Send files
                  </button>
                  <button type="button" class="button button-small" onClick={() => act(offerCall('voice'))}>
                    Voice
                  </button>
                  <button type="button" class="button button-small" onClick={() => act(offerCall('video'))}>
                    Video
                  </button>
                  <button type="button" class="button button-small" onClick={() => act(offerCall('screen'))}>
                    Share screen
                  </button>
                  <button type="button" class="button button-small button-quiet" onClick={() => act(chat.disconnect(s.key))}>
                    Disconnect
                  </button>
                </>
              )}
            </div>
            <p class={`tool-note${s.known ? '' : ' is-warning'}`} data-testid="lc-safety">
              Safety number <code>{s.safety}</code> —{' '}
              {s.known ? 'this contact was verified before and the key has not changed.' : 'compare it with the number on their screen (in person or by phone) before you share anything.'}
            </p>
            {s.open && !s.accepted && (
              <div class="ws-toolbar">
                <span class="grow">{s.name} wants to chat with you.</span>
                <button
                  type="button"
                  class="button button-small"
                  onClick={() =>
                    act(
                      chat.accept(s.key, true).then(() =>
                        patch(s.key, (x) => {
                          x.accepted = true;
                        }),
                      ),
                    )
                  }
                >
                  Accept
                </button>
                <button type="button" class="button button-small button-quiet" onClick={() => act(chat.accept(s.key, false))}>
                  Decline
                </button>
              </div>
            )}
            {s.open && s.accepted && !s.remoteAccepted && <p class="ws-muted">Waiting for {s.name} to accept…</p>}
            {s.calls.map((c) => (
              <div key={`${c.incoming}-${c.stream}`} class="ws-toolbar">
                <span class="grow">
                  {c.incoming
                    ? `${s.name} ${c.state === 'ringing' ? 'offers' : 'is sending'} a ${label[c.kind]}`
                    : `Your ${label[c.kind]} — ${c.state === 'ringing' ? 'waiting for an answer' : 'live'}`}
                </span>
                {c.incoming && c.state === 'ringing' && (
                  <>
                    <button type="button" class="button button-small" onClick={() => answerCall(c, true)}>
                      Accept
                    </button>
                    <button type="button" class="button button-small button-quiet" onClick={() => answerCall(c, false)}>
                      Decline
                    </button>
                  </>
                )}
                {(!c.incoming || c.state === 'live') && (
                  <button type="button" class="button button-small button-quiet" onClick={() => endCall(s.key, c, true)}>
                    {c.incoming ? 'Stop watching' : 'Stop'}
                  </button>
                )}
              </div>
            ))}
            <div ref={stage} class="lc-stage" />
            {s.files.map((f) => (
              <div key={f.id} class="ws-toolbar">
                <span class="grow">
                  {f.incoming ? '⬇' : '⬆'} {f.name} ({formatSize(f.size)}) — {f.state === 'moving' ? `${Math.round((100 * f.done) / Math.max(1, f.size))}%` : f.state}
                  {f.note ? ` · ${f.note}` : ''}
                </span>
                {f.incoming && f.state === 'offered' && (
                  <>
                    <button type="button" class="button button-small" onClick={() => act(chat.answerFile(s.key, f.id, true).then(() => setFileState(s.key, f.id, 'waiting')))}>
                      Accept
                    </button>
                    <button type="button" class="button button-small button-quiet" onClick={() => act(chat.answerFile(s.key, f.id, false).then(() => setFileState(s.key, f.id, 'declined')))}>
                      Decline
                    </button>
                  </>
                )}
              </div>
            ))}
            <div class="lc-lines" data-testid="lc-lines">
              {s.lines.map((l) => (
                <p key={l.id} class={l.mine ? 'lc-line is-mine' : 'lc-line'}>
                  <span class="ws-muted">{new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span> {l.text}
                </p>
              ))}
            </div>
            {s.open && s.accepted && (
              <form
                class="ws-toolbar"
                onSubmit={(e) => {
                  e.preventDefault();
                  sendText();
                }}
              >
                <input class="grow" value={draft} maxLength={8000} placeholder={`Message ${s.name}`} aria-label="Message" onInput={(e) => setDraft(e.currentTarget.value)} />
                <button type="submit" class="button button-small" disabled={!s.remoteAccepted}>
                  Send
                </button>
              </form>
            )}
            <p class="ws-muted">Messages are encrypted end to end and are not kept after you close Benchtop.</p>
          </>
        )}
      </div>
    </section>
  );
}

export default defineWorkspaceTool(LanChat);
