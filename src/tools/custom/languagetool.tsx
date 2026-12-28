/**
 * LanguageTool, the open-source grammar, style and spelling checker, as a server for this
 * computer or the local network. Languages are downloaded as needed, Java is found or downloaded,
 * and LanguageTool's own server answers LibreOffice, the browser extensions, editor plugins,
 * scripts and other computers. It runs as a process of its own, so it keeps going after Benchtop
 * closes and can start at login. Desktop app.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { applyReplacement, checkParams, clientSetups, isMisspelling, type LtMatch, matchedText, megabytes, parseAnswer, serverAddresses, visibleMatches } from '../../lib/languagetool';
import { copyText, isDesktop } from '../../platform';
import { pickTestFolder } from '../../platform/devices';
import {
  type LtConfig,
  type LtProgress,
  type LtStatus,
  ltAutostart,
  ltCancel,
  ltCheck,
  ltConfigure,
  ltInstall,
  ltLanguages,
  ltRemove,
  ltStart,
  ltStatus,
  ltStop,
  onLtProgress,
} from '../../platform/languagetool';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool, type Values } from '../types';
import { Section, Segmented, usePersistentState } from './_shared';

const TOOL = 'languagetool';
const SAMPLE = 'LanguageTool checks grammar, style and spelling. This are an example with a eror or two, wich it will find.';

interface CheckerOptions {
  /** '' for this computer's server. */
  server: string;
  language: string;
  motherTongue: string;
  picky: boolean;
  dictionary: string[];
  disabledRules: string[];
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
const text = (value: unknown, fallback: string) => (typeof value === 'string' ? value : fallback);

const readOptions = (stored: Values | undefined): CheckerOptions => ({
  server: text(stored?.server, ''),
  language: text(stored?.language, 'auto'),
  motherTongue: text(stored?.motherTongue, ''),
  picky: stored?.picky === true,
  dictionary: strings(stored?.dictionary),
  disabledRules: strings(stored?.disabledRules),
});

const writeOptions = (options: CheckerOptions): Values => ({ ...options });

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function CopyButton({ value, label }: { value: string; label: string }) {
  return (
    <button
      type="button"
      class="button button-small"
      aria-label={`Copy ${label}`}
      onClick={() =>
        attempt(async () => {
          await copyText(value);
          notify('Copied');
        })
      }
    >
      <Icon name="copy" size={12} /> Copy
    </button>
  );
}

function FolderField({ label, value, onChange, testid }: { label: string; value: string; onChange: (value: string) => void; testid: string }) {
  return (
    <div class="control lgt-wide">
      <span class="control-label">{label}</span>
      <div class="lgt-inline">
        <input class="input input-mono" value={value} aria-label={label} onInput={(e) => onChange(e.currentTarget.value)} data-testid={testid} />
        <button
          type="button"
          class="button button-small"
          onClick={() =>
            attempt(async () => {
              const folder = await pickTestFolder();
              if (folder) onChange(folder);
            })
          }
        >
          Choose…
        </button>
      </div>
    </div>
  );
}

function Checker({ status }: { status: LtStatus }) {
  const [options, setOptions] = usePersistentState(TOOL, readOptions, writeOptions);
  const [value, setValue] = useState(SAMPLE);
  const [matches, setMatches] = useState<LtMatch[] | null>(null);
  const [found, setFound] = useState('');
  const [checking, setChecking] = useState(false);
  const [remote, setRemote] = useState<{ code: string; name: string }[] | null>(null);
  const server = options.server.trim() || `localhost:${status.server?.port ?? status.config.port}`;
  const set = (patch: Partial<CheckerOptions>) => setOptions((o) => ({ ...o, ...patch }));

  const local = useMemo(
    () => status.languages.filter((l) => l.installed).flatMap((l) => (l.variants.length ? l.variants.map(([code, name]) => ({ code, name })) : [{ code: l.code, name: l.name }])),
    [status],
  );
  const choices = options.server.trim() ? (remote ?? []) : local;
  const tongues = useMemo(() => [...new Map(choices.map((c) => [c.code.split('-')[0], c.name.replace(/\s*\(.*\)$/, '')])).entries()], [choices]);

  const check = async () => {
    setChecking(true);
    try {
      if (options.server.trim() && !remote) {
        const list = await ltLanguages(server);
        setRemote(list.filter((l) => l.longCode).map((l) => ({ code: l.longCode, name: l.name })));
      }
      const answer = parseAnswer(
        await ltCheck(server, checkParams(value, { language: options.language, motherTongue: options.motherTongue, picky: options.picky, disabledRules: options.disabledRules })),
      );
      setMatches(answer.matches);
      const detected = answer.language?.detectedLanguage;
      setFound(answer.language ? `${answer.language.name}${options.language === 'auto' && detected ? `, detected as ${detected.name}` : ''}` : '');
    } catch (error) {
      notify(message(error), 'error');
    } finally {
      setChecking(false);
    }
  };

  const shown = matches ? visibleMatches(value, matches, options.dictionary) : [];
  const apply = (match: LtMatch, replacement: string) => {
    if (!matches) return;
    const next = applyReplacement(value, matches, matches.indexOf(match), replacement);
    setValue(next.text);
    setMatches(next.matches);
  };
  const drop = (match: LtMatch) => setMatches((ms) => (ms ? ms.filter((m) => m !== match) : ms));

  return (
    <Section title="Check text">
      <div class="tool-options">
        <label class="control">
          <span class="control-label">Server</span>
          <input
            class="input input-mono lgt-server-input"
            value={options.server}
            placeholder={`localhost:${status.config.port} (this computer)`}
            onInput={(e) => {
              set({ server: e.currentTarget.value });
              setRemote(null);
            }}
            data-testid="lt-check-server"
          />
        </label>
        <label class="control">
          <span class="control-label">Language</span>
          <select class="select" value={options.language} onChange={(e) => set({ language: e.currentTarget.value })} data-testid="lt-check-language">
            <option value="auto">Find it out</option>
            {choices.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label class="control">
          <span class="control-label">Your mother tongue</span>
          <select class="select" value={options.motherTongue} onChange={(e) => set({ motherTongue: e.currentTarget.value })}>
            <option value="">Not given</option>
            {tongues.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label class="check">
          <input type="checkbox" checked={options.picky} onChange={(e) => set({ picky: e.currentTarget.checked })} /> Picky (more style advice)
        </label>
      </div>
      <textarea
        class="input lgt-text"
        rows={7}
        value={value}
        aria-label="Text to check"
        onInput={(e) => {
          setValue(e.currentTarget.value);
          setMatches(null);
        }}
        data-testid="lt-text"
      />
      <div class="button-row">
        <button type="button" class="button button-primary" disabled={checking || !value.trim()} onClick={() => void check()} data-testid="lt-check">
          <Icon name="check" size={14} /> {checking ? 'Checking…' : 'Check'}
        </button>
        <CopyButton value={value} label="the text" />
      </div>
      {matches && (
        <div class="lgt-results" data-testid="lt-results">
          <p class="lgt-summary">
            {shown.length === 0 ? 'No issues found.' : `${shown.length} issue${shown.length === 1 ? '' : 's'}`}
            {found ? ` (${found})` : ''}
          </p>
          <ol class="lgt-issues">
            {shown.map((m) => {
              const start = Math.max(0, m.offset - 40);
              const end = Math.min(value.length, m.offset + m.length + 40);
              return (
                <li key={`${m.offset}:${m.rule.id}`} class="lgt-issue">
                  <p class="lgt-message">
                    {m.rule.category?.name && <span class="lgt-category">{m.rule.category.name}</span>}
                    {m.message}
                  </p>
                  <p class="lgt-context">
                    {start > 0 ? '…' : ''}
                    {value.slice(start, m.offset)}
                    <mark>{matchedText(value, m) || ' '}</mark>
                    {value.slice(m.offset + m.length, end)}
                    {end < value.length ? '…' : ''}
                  </p>
                  <div class="button-row">
                    {m.replacements.slice(0, 5).map((r) => (
                      <button key={r.value} type="button" class="button button-small lgt-fix" onClick={() => apply(m, r.value)}>
                        {r.value || '(delete)'}
                      </button>
                    ))}
                    <button type="button" class="button button-small button-quiet" onClick={() => drop(m)}>
                      Ignore
                    </button>
                    {isMisspelling(m) && (
                      <button type="button" class="button button-small button-quiet" onClick={() => set({ dictionary: [...new Set([...options.dictionary, matchedText(value, m)])] })}>
                        Add to dictionary
                      </button>
                    )}
                    <button
                      type="button"
                      class="button button-small button-quiet"
                      onClick={() => {
                        set({ disabledRules: [...new Set([...options.disabledRules, m.rule.id])] });
                        setMatches((ms) => (ms ? ms.filter((x) => x.rule.id !== m.rule.id) : ms));
                      }}
                    >
                      Turn off this rule
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}
      {(options.dictionary.length > 0 || options.disabledRules.length > 0) && (
        <div class="lgt-lists">
          {options.dictionary.length > 0 && (
            <p>
              Your dictionary:{' '}
              {options.dictionary.map((word) => (
                <button key={word} type="button" class="chip" aria-label={`Remove ${word} from the dictionary`} onClick={() => set({ dictionary: options.dictionary.filter((w) => w !== word) })}>
                  {word} ×
                </button>
              ))}
            </p>
          )}
          {options.disabledRules.length > 0 && (
            <p>
              Rules turned off:{' '}
              {options.disabledRules.map((rule) => (
                <button key={rule} type="button" class="chip" aria-label={`Turn ${rule} on again`} onClick={() => set({ disabledRules: options.disabledRules.filter((r) => r !== rule) })}>
                  {rule} ×
                </button>
              ))}
            </p>
          )}
        </div>
      )}
    </Section>
  );
}

function ServerTool() {
  const [status, setStatus] = useState<LtStatus | null>(null);
  const [draft, setDraft] = useState<LtConfig | null>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [progress, setProgress] = useState<LtProgress | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const working = useRef(false);

  const run = async (what: string, job: () => Promise<LtStatus>) => {
    setBusy(what);
    working.current = true;
    setProblem('');
    try {
      const next = await job();
      setStatus(next);
      setDraft(next.config);
      return next;
    } catch (error) {
      setProblem(message(error));
      // What changed before the failure (a language installed, a server stopped) still shows.
      void ltStatus().then(setStatus, () => undefined);
      return null;
    } finally {
      working.current = false;
      setBusy('');
      setProgress(null);
    }
  };

  useEffect(() => {
    void run('load', () => ltStatus(true));
    let unlisten: (() => void) | undefined;
    void onLtProgress(setProgress).then((stop) => {
      unlisten = stop;
    });
    const timer = setInterval(() => {
      if (!working.current) void ltStatus().then(setStatus, () => undefined);
    }, 4000);
    return () => {
      unlisten?.();
      clearInterval(timer);
    };
  }, []);

  if (!status || !draft) {
    return <div class="tool">{problem ? <p class="tool-note is-error">{problem}</p> : <p class="tool-loading">Looking for LanguageTool and Java…</p>}</div>;
  }

  const server = status.server;
  const addresses = serverAddresses(server?.port ?? status.config.port, server?.lan ?? status.config.lan, status.lanAddress);
  const ownFolder = status.config.folder !== '';
  const canServe = (status.installed.length > 0 || ownFolder) && status.java !== null && status.missing === 0;
  const pickedSize = status.languages.filter((l) => picked.includes(l.code) && !(l.required && !status.installed.length)).reduce((sum, l) => sum + l.size, 0);
  const always = status.languages.filter((l) => l.required).map((l) => l.name);
  const download = pickedSize + (status.installed.length ? 0 : status.coreSize) + (status.java ? 0 : (status.javaDownload ?? 0));
  const changed = JSON.stringify(draft) !== JSON.stringify(status.config);
  const edit = (patch: Partial<LtConfig>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const save = (restart: boolean) =>
    run('save', async () => {
      const saved = await ltConfigure(draft);
      if (!restart || !saved.server) return saved;
      await ltStop();
      return ltStart();
    });

  return (
    <div class="tool lgt-tool">
      {problem && (
        <div class="tool-note is-error" role="alert">
          <p class="lgt-problem">{problem}</p>
          {status.log && (
            <details>
              <summary>Server log</summary>
              <pre class="lgt-log">{status.log}</pre>
            </details>
          )}
        </div>
      )}

      <Section title="Server">
        <p class="lgt-state" data-testid="lt-server-state">
          {server
            ? server.ready
              ? `Running LanguageTool ${server.version} on port ${server.port}, for ${server.lan ? 'this computer and the local network' : 'this computer only'}.`
              : 'Starting (LanguageTool takes a few seconds to load)…'
            : status.otherServer
              ? `Stopped. Another program answers LanguageTool requests on port ${status.config.port}.`
              : 'Stopped.'}
          {server && server.by !== 'window' ? ` Started ${server.by === 'login' ? 'at login' : 'from the command line'}.` : ''}
        </p>
        {server?.ready && (
          <table class="kv-table" data-testid="lt-addresses">
            <tbody>
              <tr>
                <th>This computer</th>
                <td>
                  <code>{addresses.local}</code> <CopyButton value={addresses.local} label="this computer's address" />
                </td>
              </tr>
              {addresses.network && (
                <tr>
                  <th>Local network</th>
                  <td>
                    <code>{addresses.network}</code> <CopyButton value={addresses.network} label="the network address" />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
        <div class="button-row">
          {server ? (
            <button type="button" class="button" disabled={busy !== ''} onClick={() => void run('stop', ltStop)} data-testid="lt-stop">
              {busy === 'stop' ? 'Stopping…' : 'Stop the server'}
            </button>
          ) : (
            <button type="button" class="button button-primary" disabled={busy !== '' || !canServe || status.otherServer} onClick={() => void run('start', ltStart)} data-testid="lt-start">
              <Icon name="play" size={14} /> {busy === 'start' ? 'Starting…' : 'Start the server'}
            </button>
          )}
          <button type="button" class="button button-quiet" disabled={busy !== ''} onClick={() => void run('load', () => ltStatus(true))}>
            <Icon name="refresh" size={14} /> Check again
          </button>
        </div>
        {!canServe && !server && (
          <p class="tool-note">
            {status.java === null ? 'Install a language below; Benchtop downloads Java with it. ' : status.missing > 0 ? 'Update the languages below first. ' : 'Install a language below first. '}
          </p>
        )}
        <div class="tool-options">
          <label class="control">
            <span class="control-label">Port</span>
            <input class="input input-mono lgt-port" type="number" min={1024} max={65535} value={draft.port} onInput={(e) => edit({ port: Number(e.currentTarget.value) })} data-testid="lt-port" />
          </label>
          <div class="control">
            <span class="control-label">Who can use it</span>
            <Segmented
              label="Who can use it"
              value={draft.lan ? 'lan' : 'local'}
              onChange={(v) => edit({ lan: v === 'lan' })}
              choices={[
                { value: 'local', label: 'This computer' },
                { value: 'lan', label: 'Local network too' },
              ]}
            />
          </div>
          <label class="check">
            <input type="checkbox" checked={draft.stopOnExit} onChange={(e) => edit({ stopOnExit: e.currentTarget.checked })} /> Stop it when Benchtop closes
          </label>
          <label class="check">
            <input
              type="checkbox"
              checked={status.autostart}
              disabled={busy !== ''}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                void run('autostart', () => ltAutostart(on));
              }}
              data-testid="lt-autostart"
            />{' '}
            Start it when I log in
          </label>
        </div>
        {draft.lan && <p class="tool-note">Anyone on your network can then send it text to check. Your firewall may ask whether Java may accept connections.</p>}
        <details class="lgt-more">
          <summary>More settings</summary>
          <div class="tool-options">
            <label class="control">
              <span class="control-label">Memory (MB)</span>
              <input class="input input-mono" type="number" min={256} max={32768} step={256} value={draft.memoryMb} onInput={(e) => edit({ memoryMb: Number(e.currentTarget.value) })} />
            </label>
            <label class="control">
              <span class="control-label">Web pages allowed to use it</span>
              <input class="input input-mono" value={draft.origins} placeholder="* (any)" onInput={(e) => edit({ origins: e.currentTarget.value.trim() })} />
            </label>
            <label class="control">
              <span class="control-label">Longest text (characters, 0 for no change)</span>
              <input class="input input-mono" type="number" min={0} value={draft.maxTextLength} onInput={(e) => edit({ maxTextLength: Number(e.currentTarget.value) })} />
            </label>
            <FolderField label="n-gram data folder (optional, for commonly confused words)" value={draft.ngrams} onChange={(ngrams) => edit({ ngrams })} testid="lt-ngrams" />
            <label class="control lgt-wide">
              <span class="control-label">Java program (empty: find one)</span>
              <input class="input input-mono" value={draft.java} placeholder={status.java?.path ?? ''} onInput={(e) => edit({ java: e.currentTarget.value.trim() })} />
            </label>
            <FolderField label="A LanguageTool folder of your own (empty: Benchtop's downloads)" value={draft.folder} onChange={(folder) => edit({ folder })} testid="lt-own-folder" />
            <label class="control lgt-wide">
              <span class="control-label">Download from a Maven mirror first (empty: Maven Central)</span>
              <input class="input input-mono" value={draft.mirror} placeholder="https://repo.example.org/maven2" onInput={(e) => edit({ mirror: e.currentTarget.value.trim() })} />
            </label>
          </div>
          <p class="tool-note">Benchtop keeps LanguageTool in {status.folder}.</p>
        </details>
        {changed && (
          <div class="button-row">
            <button type="button" class="button button-primary" disabled={busy !== ''} onClick={() => void save(!!server)} data-testid="lt-save">
              <Icon name="save" size={14} /> {server ? 'Save and restart the server' : 'Save settings'}
            </button>
            <button type="button" class="button button-quiet" onClick={() => setDraft(status.config)}>
              Undo changes
            </button>
          </div>
        )}
      </Section>

      <Section title="Languages">
        <p data-testid="lt-java">
          {status.java ? (
            <>
              Java {status.java.version} ({status.java.source === 'Benchtop' ? "Benchtop's own" : status.java.source === 'chosen' ? 'the one you chose' : status.java.source}) at{' '}
              <code>{status.java.path}</code>
            </>
          ) : (
            `${status.javaProblem ?? 'No Java was found.'} ${status.javaDownload ? `Installing a language also downloads Java (${status.javaName}, ${megabytes(status.javaDownload)}).` : 'Install Java 17 or later, then check again.'}`
          )}
        </p>
        {ownFolder ? (
          <p class="tool-note">The server runs the LanguageTool in {status.config.folder}, with its own languages.</p>
        ) : (
          <>
            {status.missing > 0 && (
              <p class="tool-note is-warning">
                Benchtop now uses LanguageTool {status.version}: {megabytes(status.missing)} to download for your languages.{' '}
                <button type="button" class="button button-small" disabled={busy !== ''} onClick={() => void run('install', () => ltInstall([], true))}>
                  Update
                </button>
              </p>
            )}
            <p class="tool-note">
              {`LanguageTool ${status.version} (LGPL 2.1 or later), downloaded from Maven Central and checked against its SHA-256. The first language also brings what LanguageTool always needs (${megabytes(status.coreSize)}, with ${always.join(', ')}).`}
              {status.java?.source === 'Benchtop' || !status.java ? ` Java comes from ${status.javaName} (${status.javaLicence}).` : ''}
            </p>
            <ul class="lgt-languages" data-testid="lt-languages">
              {status.languages.map((l) => (
                <li key={l.code} class={l.installed ? 'is-installed' : ''}>
                  <label class="check">
                    <input
                      type="checkbox"
                      checked={l.installed || picked.includes(l.code)}
                      disabled={l.installed || busy !== ''}
                      onChange={(e) => {
                        const on = e.currentTarget.checked;
                        setPicked((p) => (on ? [...p, l.code] : p.filter((c) => c !== l.code)));
                      }}
                    />{' '}
                    {l.name}
                  </label>
                  <span class="lgt-size">
                    {l.installed ? (l.chosen ? 'installed' : 'needed by LanguageTool') : l.required && !status.installed.length ? 'comes with any language' : megabytes(l.size)}
                  </span>
                  {l.chosen && (
                    <button type="button" class="button button-small button-quiet" disabled={busy !== ''} aria-label={`Remove ${l.name}`} onClick={() => void run('remove', () => ltRemove([l.code]))}>
                      <Icon name="trash" size={12} /> Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <div class="button-row">
              <button
                type="button"
                class="button button-primary"
                disabled={busy !== '' || picked.length === 0}
                onClick={() =>
                  void run('install', async () => {
                    const next = await ltInstall(picked, true);
                    setPicked([]);
                    return next;
                  })
                }
                data-testid="lt-install"
              >
                {busy === 'install' ? 'Installing…' : picked.length ? `Install ${picked.length === 1 ? 'the language' : `${picked.length} languages`} (${megabytes(download)})` : 'Install'}
              </button>
              {busy === 'install' && (
                <button type="button" class="button" onClick={() => void ltCancel()}>
                  Cancel
                </button>
              )}
            </div>
            {progress && progress.stage !== 'done' && progress.total > 0 && (
              <div class="lgt-progress" data-testid="lt-progress">
                <progress max={progress.total} value={progress.received} aria-label="Download progress" />
                <span>
                  {megabytes(progress.received)} of {megabytes(progress.total)} {progress.file ? `(${progress.file})` : ''}
                </span>
              </div>
            )}
          </>
        )}
      </Section>

      <Section title="Use it from other programs">
        <table class="kv-table lgt-clients" data-testid="lt-clients">
          <tbody>
            {clientSetups(addresses.network ?? addresses.local).map((c) => (
              <tr key={c.program}>
                <th>{c.program}</th>
                <td>{c.how}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p class="tool-note">
          From a terminal: <code>benchtop languagetool start</code>, <code>stop</code>, <code>status</code>, <code>install de fr</code> and <code>check file.txt</code>.
        </p>
      </Section>

      <Checker status={status} />
    </div>
  );
}

function LanguageTool() {
  if (!isDesktop) {
    return (
      <div class="tool">
        <p class="tool-note">
          The LanguageTool server runs Java on this computer, so it needs the Benchtop desktop app. There, LibreOffice, the browser extensions, editor plugins and other computers on your network can
          use it.
        </p>
      </div>
    );
  }
  return <ServerTool />;
}

export default defineWorkspaceTool(LanguageTool);
