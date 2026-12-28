/** Web services: requests made from a WSDL file, sent, and their replies checked. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { bodyBytes } from '../../lib/net/http';
import { readXml, type XElement } from '../../lib/xj/dom';
import { startJob } from '../../lib/xj/jobs';
import { serializeXml } from '../../lib/xj/serialize';
import { curlFor, httpHeaders, type Operation, type Reply, readReply, readWsdl, requestFor, type Service, withSecurity } from '../../lib/xj/wsdl';
import { saveFile } from '../../platform';
import { netFor } from '../../platform/net';
import { CodeEditor } from '../../ui/CodeEditor';
import { attempt } from '../../ui/toast';
import { Segmented } from './_shared';
import { Broken, copyOut, type StudioApi, useParsed } from './_xj-state';

interface Answer {
  status: string;
  ms: number;
  size: number;
  headers: readonly (readonly [string, string])[];
  reply: Reply | null;
  raw: string;
  /** Whether the body fits the schema in the WSDL. */
  fits: string;
}

const keyOf = (o: Operation) => `${o.port}/${o.name}`;

export function ServiceView({ api }: { api: StudioApi }) {
  const p = useParsed(api.file);
  const service = useMemo((): Service | Error => {
    try {
      return readWsdl(
        api.project.files.map(({ name, text }) => ({ name, text })),
        api.file.name,
      );
    } catch (error) {
      return error as Error;
    }
  }, [api.project.files, api.file.id]);
  const [chosen, setChosen] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [address, setAddress] = useState<Record<string, string>>({});
  const [login, setLogin] = useState({ way: 'none' as 'none' | 'basic' | 'wsse', user: '', password: '' });
  const [more, setMore] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [wrong, setWrong] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'reply' | 'headers' | 'raw'>('reply');
  const list = service instanceof Error ? [] : service.operations;
  const op = list.find((o) => keyOf(o) === chosen) ?? list[0];
  const key = op ? keyOf(op) : '';
  useEffect(() => {
    setAnswer(null);
    setWrong('');
  }, [key]);
  if (!p.read) return <Broken api={api} />;
  if (service instanceof Error) return <p class="tool-note is-error">{service.message}</p>;
  const draft = drafts[key] ?? (op ? requestFor(service, op) : '');
  const url = address[key] ?? op?.address ?? '';
  const extra = more
    .split('\n')
    .map((l) => /^([^:]+):\s*(.*)$/.exec(l.trim()))
    .filter((m) => m !== null)
    .map((m) => [m[1].trim(), m[2]] as [string, string]);
  const headers = (): [string, string][] => {
    if (!op) return [];
    const all = [...httpHeaders(op), ...extra];
    if (login.way === 'basic') all.push(['Authorization', `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${login.user}:${login.password}`)))}`]);
    return all;
  };
  const body = () => (login.way === 'wsse' ? withSecurity(draft, login) : draft);
  const send = async () => {
    if (!op) return;
    setBusy(true);
    setWrong('');
    setAnswer(null);
    try {
      const text = body();
      readXml(text);
      const r = await netFor(url).http({ url, method: 'POST', headers: headers(), body: text, timeoutMs: 60_000 });
      const charset = /charset\s*=\s*"?([\w-]+)/i.exec(r.headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '')?.[1];
      const raw = decodeText(bodyBytes(r), charset);
      let reply: Reply | null = null;
      let fits = '';
      try {
        reply = readReply(raw);
      } catch {
        // Not XML: shown as it came.
      }
      if (reply?.body && !reply.fault && service.schema) {
        const root = readXml(reply.body).doc.documentElement as XElement;
        if (service.schema.globalElement(root.namespaceURI ?? '', root.localName)) {
          const files = service.files.map((f) => ({ ...f, text: withLocations(f.text, service) }));
          const own = files.find((f) => targetOf(f.text) === (root.namespaceURI ?? ''));
          if (own) {
            const check = await startJob({ task: 'check', file: { name: 'reply.xml', text: serializeXml(root) }, kind: 'xsd', schema: own.name, files });
            fits = check.schemaBroken ? '' : check.problems.length ? `The reply does not fit its schema: ${check.problems[0].message}` : 'The reply fits its schema.';
          }
        }
      }
      setAnswer({ status: `${r.status} ${r.reason}`.trim(), ms: r.elapsedMs, size: r.bodySize, headers: r.headers, reply, raw, fits });
    } catch (error) {
      setWrong((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const ports = [...new Set(list.map((o) => o.port))];
  return (
    <div class="xj-service">
      <aside class="xj-options" aria-label="Operations">
        <h3>{service.name}</h3>
        {service.doc && <p class="is-muted">{service.doc}</p>}
        {ports.map((port) => (
          <div key={port}>
            <h4>
              {port} <span class="is-muted">SOAP {list.find((o) => o.port === port)?.version}</span>
            </h4>
            <div class="xj-tasks" role="radiogroup" aria-label={`Operations of ${port}`}>
              {list
                .filter((o) => o.port === port)
                .map((o) => (
                  <button key={o.name} type="button" role="radio" aria-checked={keyOf(o) === key} class={keyOf(o) === key ? 'is-active' : ''} title={o.doc} onClick={() => setChosen(keyOf(o))}>
                    {o.name}
                  </button>
                ))}
            </div>
          </div>
        ))}
        {service.problems.map((x) => (
          <p key={x} class="tool-note is-warning">
            {x}
          </p>
        ))}
      </aside>
      {op && (
        <div class="xj-result">
          {op.doc && <p>{op.doc}</p>}
          <div class="xj-bar">
            <input class="input input-mono xj-url" type="url" aria-label="Address" value={url} onInput={(e) => setAddress({ ...address, [key]: e.currentTarget.value })} />
            <button type="button" class="button button-primary" disabled={busy} onClick={() => void send()}>
              {busy ? 'Sending…' : 'Send'}
            </button>
          </div>
          <div class="xj-bar">
            <label class="xj-field">
              Sign in
              <select class="input" value={login.way} onChange={(e) => setLogin({ ...login, way: e.currentTarget.value as 'none' })}>
                <option value="none">not needed</option>
                <option value="basic">with HTTP Basic</option>
                <option value="wsse">with WS-Security</option>
              </select>
            </label>
            {login.way !== 'none' && (
              <>
                <input
                  class="input"
                  type="text"
                  aria-label="User name"
                  placeholder="User name"
                  autocomplete="off"
                  value={login.user}
                  onInput={(e) => setLogin({ ...login, user: e.currentTarget.value })}
                />
                <input
                  class="input"
                  type="password"
                  aria-label="Password"
                  placeholder="Password"
                  autocomplete="off"
                  value={login.password}
                  onInput={(e) => setLogin({ ...login, password: e.currentTarget.value })}
                />
              </>
            )}
            <span class="xj-gap" />
            <button type="button" class="button button-small" onClick={() => setDrafts({ ...drafts, [key]: requestFor(service, op) })}>
              Start again
            </button>
            <button type="button" class="button button-small" onClick={() => copyOut(curlFor(url, headers()), 'Copied. Save the request as request.xml beside it.')}>
              Copy as curl
            </button>
            <button type="button" class="button button-small" onClick={() => attempt(async () => void (await saveFile(`${op.name}-request.xml`, body(), 'text/xml')))}>
              Save request
            </button>
          </div>
          <details class="xj-limits">
            <summary>More headers</summary>
            <textarea class="input input-mono" rows={3} aria-label="More headers, one on each line" placeholder="X-Api-Key: …" value={more} onInput={(e) => setMore(e.currentTarget.value)} />
          </details>
          <div class="xj-two">
            <CodeEditor key={key} value={draft} onChange={(t) => setDrafts((d) => ({ ...d, [key]: t }))} language="xml" label="Request" testId="xj-request" />
            <div class="xj-out" aria-live="polite">
              {wrong && (
                <p class="tool-note is-error" role="alert">
                  {wrong}
                </p>
              )}
              {!answer && !wrong && <p class="is-muted">{busy ? 'Waiting for the service…' : 'The reply will be here.'}</p>}
              {answer && (
                <>
                  <div class="xj-bar">
                    <strong class={/^2/.test(answer.status) ? 'is-ok' : 'is-bad'}>{answer.status}</strong>
                    <span class="is-muted">
                      {Math.round(answer.ms)} ms, {answer.size} bytes
                    </span>
                    <span class="xj-gap" />
                    <Segmented
                      label="Show"
                      value={tab}
                      choices={[
                        { value: 'reply', label: 'Reply' },
                        { value: 'headers', label: 'Headers' },
                        { value: 'raw', label: 'As it came' },
                      ]}
                      onChange={setTab}
                    />
                  </div>
                  {answer.reply?.fault && (
                    <p class="tool-note is-error">
                      The service refused: {answer.reply.fault.text} ({answer.reply.fault.code}) {answer.reply.fault.detail}
                    </p>
                  )}
                  {answer.fits && <p class={answer.fits.includes('not') ? 'is-bad' : 'is-ok'}>{answer.fits}</p>}
                  {tab === 'headers' ? (
                    <pre>{answer.headers.map(([k, v]) => `${k}: ${v}`).join('\n')}</pre>
                  ) : (
                    <CodeEditor value={tab === 'raw' ? answer.raw : (answer.reply?.text ?? answer.raw)} language="xml" readOnly label="Reply" testId="xj-reply" />
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Bytes as text, by the character set the reply names. */
function decodeText(bytes: Uint8Array, charset = 'utf-8'): string {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}
const targetOf = (text: string) => /\btargetNamespace\s*=\s*["']([^"']*)/.exec(text)?.[1] ?? '';
/** Imports between the schemas of one WSDL name no file; the checker needs one. */
function withLocations(text: string, service: Service): string {
  return text.replace(/<((?:[\w.-]+:)?import)\b([^>]*?)\/?>/g, (whole, name: string, rest: string) => {
    if (/schemaLocation/.test(rest)) return whole;
    const ns = /\bnamespace\s*=\s*["']([^"']*)/.exec(rest)?.[1] ?? '';
    const file = service.files.find((f) => targetOf(f.text) === ns && f.name.endsWith('.xsd'));
    return file ? `<${name}${rest.trimEnd()} schemaLocation="${file.name}"${whole.endsWith('/>') ? '/>' : '>'}` : whole;
  });
}
