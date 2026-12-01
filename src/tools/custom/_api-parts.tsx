/** Pieces of the API Client: key/value tables, the auth editor and the body editor. */
import { useState } from 'preact/hooks';
import { codeFrom } from '../../lib/api/auth';
import type { Auth, AuthType, Body, BodyMode, FormPart, OAuthGrant, Pair } from '../../lib/api/model';
import { requestToken, startAuthorization } from '../../lib/api/send';
import type { Scopes } from '../../lib/api/vars';
import { toBase64 } from '../../lib/bytes';
import { errorMessage } from '../../lib/errors';
import { isDesktop, openLink, pickFile, readBinaryFile } from '../../platform';
import { netFor } from '../../platform/net';
import { CodeEditor, type CodeEditorProps } from '../../ui/CodeEditor';
import { attempt, notify } from '../../ui/toast';

/* ---------------------------------------------------------------- key/value -- */

/** The code editor in a box of its own size (it fills its box). */
export function Editor({ size, ...props }: CodeEditorProps & { size?: 'short' | 'tall' }) {
  return (
    <div class={`ac-editor${size ? ` ac-editor-${size}` : ''}`}>
      <CodeEditor {...props} />
    </div>
  );
}

/** A text box, or a password box (dots) for secrets. */
function MaybeSecret({
  secret,
  value,
  onInput,
  label,
  placeholder = '',
  testId,
  ...rest
}: {
  secret: boolean;
  value: string;
  onInput: (value: string) => void;
  label?: string;
  placeholder?: string;
  testId?: string;
  class: string;
}) {
  const common = {
    ...rest,
    value,
    placeholder,
    spellcheck: false,
    autocomplete: 'off',
    'aria-label': label,
    'data-testid': testId,
    onInput: (e: Event) => onInput((e.currentTarget as HTMLInputElement).value),
  };
  return secret ? <input type="password" {...common} /> : <input type="text" {...common} />;
}

export function PairTable<T extends Pair>({
  rows,
  onChange,
  label,
  keyLabel = 'Name',
  valueLabel = 'Value',
  secrets = false,
  make,
  testId,
  extra,
}: {
  rows: readonly T[];
  onChange: (rows: T[]) => void;
  label: string;
  keyLabel?: string;
  valueLabel?: string;
  /** Offer "hide value" for tokens and passwords. */
  secrets?: boolean;
  make: (pair: Pair) => T;
  testId: string;
  /** Extra cells after the value (the form table's file picker). */
  extra?: (row: T, index: number, set: (row: T) => void) => preact.ComponentChildren;
}) {
  const [shown, setShown] = useState<Set<number>>(new Set());
  const set = (index: number, row: T) => onChange(rows.map((r, i) => (i === index ? row : r)));
  // There is always one empty row at the end to type into.
  const all = [...rows, make({ key: '', value: '', enabled: true })];
  return (
    <table class="ac-pairs" aria-label={label} data-testid={testId}>
      <thead>
        <tr>
          <th class="ac-on">
            <span class="visually-hidden">On</span>
          </th>
          <th>{keyLabel}</th>
          <th>{valueLabel}</th>
          {extra && <th class="ac-extra" />}
          <th class="ac-del">
            <span class="visually-hidden">Remove</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {all.map((row, index) => {
          const last = index === rows.length;
          const update = (patch: Partial<Pair>) => {
            const next = { ...row, ...patch } as T;
            if (last) onChange([...rows, next]);
            else set(index, next);
          };
          const hidden = secrets && row.secret && !shown.has(index);
          return (
            <tr key={index} class={row.enabled || last ? '' : 'is-off'}>
              <td class="ac-on">
                {!last && <input type="checkbox" checked={row.enabled} aria-label={`Use ${row.key || 'this row'}`} onChange={(e) => update({ enabled: e.currentTarget.checked })} />}
              </td>
              <td>
                <input
                  class="input mono"
                  value={row.key}
                  placeholder={last ? `Add ${keyLabel.toLowerCase()}` : ''}
                  aria-label={keyLabel}
                  spellcheck={false}
                  onInput={(e) => update({ key: e.currentTarget.value })}
                />
              </td>
              <td>
                <div class="ac-value">
                  <MaybeSecret secret={!!hidden} class="input mono" value={row.value} label={`${valueLabel} of ${row.key || 'the new row'}`} onInput={(value) => update({ value })} />
                  {secrets && !last && (
                    <button
                      type="button"
                      class="button button-small button-quiet"
                      aria-pressed={!!row.secret}
                      title={row.secret ? 'Secret: shown as dots' : 'Mark as secret'}
                      onClick={() => {
                        if (row.secret && !shown.has(index)) setShown(new Set([...shown, index]));
                        else {
                          const next = new Set(shown);
                          next.delete(index);
                          setShown(next);
                          update({ secret: !row.secret });
                        }
                      }}
                    >
                      {row.secret ? (shown.has(index) ? 'Hide' : 'Show') : 'Secret'}
                    </button>
                  )}
                </div>
              </td>
              {extra && <td class="ac-extra">{!last && extra(row, index, (r) => set(index, r))}</td>}
              <td class="ac-del">
                {!last && (
                  <button type="button" class="button button-small button-quiet" aria-label={`Remove ${row.key || 'row'}`} onClick={() => onChange(rows.filter((_, i) => i !== index))}>
                    ×
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export const plainPair = (pair: Pair): Pair => pair;
export const formPart = (pair: Pair): FormPart => ({ ...pair, type: 'text' });

/* ---------------------------------------------------------------------- body -- */

const BODY_MODES: readonly [BodyMode, string][] = [
  ['none', 'None'],
  ['json', 'JSON'],
  ['text', 'Text'],
  ['xml', 'XML'],
  ['urlencoded', 'Form (URL-encoded)'],
  ['formdata', 'Multipart form'],
  ['binary', 'File'],
  ['graphql', 'GraphQL'],
];

export function BodyEditor({ body, onChange }: { body: Body; onChange: (body: Body) => void }) {
  const pickInto = async (done: (file: { name: string; base64: string; type: string }) => void) => {
    const file = await pickFile('');
    if (!file) return;
    const read = await readBinaryFile(file);
    done({ name: read.name, base64: toBase64(read.bytes), type: read.mime || 'application/octet-stream' });
  };
  return (
    <div class="ac-body">
      <label class="ac-inline">
        <span class="control-label">Body</span>
        <select class="input" value={body.mode} onChange={(e) => onChange({ ...body, mode: e.currentTarget.value as BodyMode })} data-testid="ac-body-mode">
          {BODY_MODES.map(([mode, name]) => (
            <option key={mode} value={mode}>
              {name}
            </option>
          ))}
        </select>
        {body.mode === 'json' && (
          <button
            type="button"
            class="button button-small button-quiet"
            onClick={() => {
              try {
                onChange({ ...body, text: `${JSON.stringify(JSON.parse(body.text), null, 2)}` });
              } catch {
                notify('The JSON has a mistake, or uses {{variables}} where a value goes; leave it as it is.', 'error');
              }
            }}
          >
            Beautify
          </button>
        )}
      </label>
      {(body.mode === 'json' || body.mode === 'text' || body.mode === 'xml') && (
        <Editor value={body.text} onChange={(text) => onChange({ ...body, text })} language={body.mode === 'text' ? 'text' : body.mode} label="Request body" testId="ac-body-text" wrap />
      )}
      {body.mode === 'urlencoded' && <PairTable rows={body.form} onChange={(form) => onChange({ ...body, form })} label="Form fields" keyLabel="Field" make={formPart} testId="ac-form" />}
      {body.mode === 'formdata' && (
        <PairTable
          rows={body.form}
          onChange={(form) => onChange({ ...body, form })}
          label="Multipart fields"
          keyLabel="Field"
          make={formPart}
          testId="ac-multipart"
          extra={(row, _index, set) => (
            <span class="ac-file">
              <select class="input" value={row.type} aria-label={`Kind of ${row.key}`} onChange={(e) => set({ ...row, type: e.currentTarget.value as FormPart['type'] })}>
                <option value="text">Text</option>
                <option value="file">File</option>
              </select>
              {row.type === 'file' && (
                <button type="button" class="button button-small" onClick={() => attempt(() => pickInto((f) => set({ ...row, fileName: f.name, fileBase64: f.base64, contentType: f.type })))}>
                  {row.fileName ? row.fileName : 'Choose…'}
                </button>
              )}
            </span>
          )}
        />
      )}
      {body.mode === 'binary' && (
        <div class="ws-toolbar">
          <button type="button" class="button" onClick={() => attempt(() => pickInto((file) => onChange({ ...body, file })))}>
            {body.file ? `Replace ${body.file.name}` : 'Choose a file…'}
          </button>
          {body.file && <span class="ws-muted">{`${body.file.type}, ${Math.round((body.file.base64.length * 3) / 4).toLocaleString()} bytes`}</span>}
        </div>
      )}
      {body.mode === 'graphql' && (
        <div class="ac-graphql">
          <Editor
            value={body.graphql.query}
            onChange={(query) => onChange({ ...body, graphql: { ...body.graphql, query } })}
            language="text"
            label="GraphQL query"
            testId="ac-graphql-query"
            placeholder="query { … }"
          />
          <Editor
            value={body.graphql.variables}
            onChange={(variables) => onChange({ ...body, graphql: { ...body.graphql, variables } })}
            language="json"
            label="GraphQL variables (JSON)"
            testId="ac-graphql-variables"
            placeholder='{ "id": 1 }'
          />
        </div>
      )}
      {body.mode === 'none' && <p class="ws-muted">This request sends no body.</p>}
    </div>
  );
}

/* ---------------------------------------------------------------------- auth -- */

const AUTH_TYPES: readonly [AuthType, string][] = [
  ['inherit', 'Inherit from parent'],
  ['none', 'No auth'],
  ['basic', 'Basic'],
  ['bearer', 'Bearer token'],
  ['apikey', 'API key'],
  ['digest', 'Digest'],
  ['oauth2', 'OAuth 2.0'],
  ['awsv4', 'AWS Signature'],
];

function Field({
  label,
  value,
  onChange,
  secret = false,
  placeholder = '',
  testId,
}: {
  label: string;
  value: string | undefined;
  onChange: (value: string) => void;
  secret?: boolean;
  placeholder?: string;
  testId?: string;
}) {
  return (
    <label class="ac-field">
      <span class="control-label">{label}</span>
      <MaybeSecret secret={secret} class="input mono" value={value ?? ''} placeholder={placeholder} onInput={onChange} testId={testId} />
    </label>
  );
}

export function AuthEditor({ auth, onChange, scopes, topLevel = false }: { auth: Auth; onChange: (auth: Auth) => void; scopes: Scopes; topLevel?: boolean }) {
  const set = (patch: Partial<Auth>) => onChange({ ...auth, ...patch });
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const token = async (extra: { code?: string; refresh?: boolean } = {}) => {
    setBusy(true);
    try {
      const answer = await requestToken(netFor(auth.tokenUrl ?? ''), auth, scopes, extra);
      onChange({ ...auth, accessToken: answer.accessToken, refreshToken: answer.refreshToken ?? auth.refreshToken, expiresAt: answer.expiresAt, verifier: undefined, state: undefined });
      notify('Got a new access token.');
    } catch (error) {
      notify(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="ac-auth" data-testid="ac-auth">
      <label class="ac-inline">
        <span class="control-label">Type</span>
        <select class="input" value={auth.type} onChange={(e) => onChange({ ...auth, type: e.currentTarget.value as AuthType })} data-testid="ac-auth-type">
          {AUTH_TYPES.filter(([type]) => !(topLevel && type === 'inherit')).map(([type, name]) => (
            <option key={type} value={type}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {auth.type === 'inherit' && <p class="ws-muted">Uses the auth of the folder or collection it is in.</p>}
      {auth.type === 'none' && <p class="ws-muted">No Authorization header is added.</p>}
      {(auth.type === 'basic' || auth.type === 'digest') && (
        <div class="ac-fields">
          <Field label="Username" value={auth.username} onChange={(username) => set({ username })} testId="ac-auth-username" />
          <Field label="Password" value={auth.password} onChange={(password) => set({ password })} secret testId="ac-auth-password" />
          {auth.type === 'digest' && <p class="ws-muted ac-wide">Sent after the server’s challenge (RFC 7616: MD5 or SHA-256, qop auth or auth-int).</p>}
        </div>
      )}
      {auth.type === 'bearer' && (
        <div class="ac-fields">
          <Field label="Token" value={auth.token} onChange={(t) => set({ token: t })} secret testId="ac-auth-token" />
          <Field label="Prefix" value={auth.prefix} onChange={(prefix) => set({ prefix })} placeholder="Bearer" />
        </div>
      )}
      {auth.type === 'apikey' && (
        <div class="ac-fields">
          <Field label="Key" value={auth.key} onChange={(key) => set({ key })} placeholder="X-API-Key" testId="ac-auth-key" />
          <Field label="Value" value={auth.value} onChange={(value) => set({ value })} secret testId="ac-auth-value" />
          <label class="ac-field">
            <span class="control-label">Add to</span>
            <select class="input" value={auth.in ?? 'header'} onChange={(e) => set({ in: e.currentTarget.value as 'header' | 'query' })}>
              <option value="header">Header</option>
              <option value="query">Query parameters</option>
            </select>
          </label>
        </div>
      )}
      {auth.type === 'awsv4' && (
        <div class="ac-fields">
          <Field label="Access key" value={auth.accessKey} onChange={(accessKey) => set({ accessKey })} />
          <Field label="Secret key" value={auth.secretKey} onChange={(secretKey) => set({ secretKey })} secret />
          <Field label="Region" value={auth.region} onChange={(region) => set({ region })} placeholder="us-east-1" />
          <Field label="Service" value={auth.service} onChange={(service) => set({ service })} placeholder="execute-api, s3…" />
          <Field label="Session token (optional)" value={auth.sessionToken} onChange={(sessionToken) => set({ sessionToken })} secret />
        </div>
      )}
      {auth.type === 'oauth2' && (
        <div class="ac-fields">
          <label class="ac-field">
            <span class="control-label">Grant</span>
            <select class="input" value={auth.grant ?? 'client_credentials'} onChange={(e) => set({ grant: e.currentTarget.value as OAuthGrant })} data-testid="ac-oauth-grant">
              <option value="client_credentials">Client credentials</option>
              <option value="password">Password</option>
              <option value="authorization_code">Authorization code (with PKCE)</option>
              <option value="manual">A token I already have</option>
            </select>
          </label>
          <Field label="Header prefix" value={auth.prefix} onChange={(prefix) => set({ prefix })} placeholder="Bearer" />
          {auth.grant !== 'manual' && (
            <>
              {auth.grant === 'authorization_code' && (
                <Field label="Sign-in address (authorize)" value={auth.authUrl} onChange={(authUrl) => set({ authUrl })} placeholder="https://id.example.org/oauth/authorize" />
              )}
              <Field label="Token address" value={auth.tokenUrl} onChange={(tokenUrl) => set({ tokenUrl })} placeholder="https://id.example.org/oauth/token" testId="ac-oauth-token-url" />
              <Field label="Client ID" value={auth.clientId} onChange={(clientId) => set({ clientId })} testId="ac-oauth-client" />
              <Field label="Client secret" value={auth.clientSecret} onChange={(clientSecret) => set({ clientSecret })} secret />
              <Field label="Scope" value={auth.scope} onChange={(scope) => set({ scope })} />
              <Field label="Audience (optional)" value={auth.audience} onChange={(audience) => set({ audience })} />
              {auth.grant === 'authorization_code' && (
                <Field label="Redirect address" value={auth.redirectUri} onChange={(redirectUri) => set({ redirectUri })} placeholder="https://localhost/callback" />
              )}
              {auth.grant === 'password' && (
                <>
                  <Field label="Username" value={auth.username} onChange={(username) => set({ username })} />
                  <Field label="Password" value={auth.password} onChange={(password) => set({ password })} secret />
                </>
              )}
              <label class="ac-field">
                <span class="control-label">Send client ID and secret</span>
                <select class="input" value={auth.clientAuth ?? 'header'} onChange={(e) => set({ clientAuth: e.currentTarget.value as 'header' | 'body' })}>
                  <option value="header">As Basic auth</option>
                  <option value="body">In the form</option>
                </select>
              </label>
            </>
          )}
          <Field label="Access token" value={auth.accessToken} onChange={(accessToken) => set({ accessToken })} secret testId="ac-oauth-access" />
          <div class="ws-toolbar ac-wide">
            {auth.grant === 'authorization_code' ? (
              <>
                <button
                  type="button"
                  class="button"
                  disabled={!isDesktop}
                  onClick={() =>
                    attempt(async () => {
                      const started = startAuthorization(auth, scopes);
                      onChange({ ...auth, verifier: started.verifier, state: started.state });
                      await openLink(started.url);
                    })
                  }
                >
                  Open the sign-in page
                </button>
                <input
                  class="input mono grow"
                  value={pasted}
                  placeholder="Paste the address the sign-in page sent you to (or the code)"
                  aria-label="Code from the sign-in page"
                  onInput={(e) => setPasted(e.currentTarget.value)}
                />
                <button
                  type="button"
                  class="button button-primary"
                  disabled={busy || !pasted.trim()}
                  onClick={() => {
                    const found = codeFrom(pasted);
                    if (found.error) return notify(`The sign-in page said: ${found.error}`, 'error');
                    if (found.state && auth.state && found.state !== auth.state)
                      return notify('That answer is for a different sign-in (its state does not match); open the sign-in page again.', 'error');
                    void token({ code: found.code }).then(() => setPasted(''));
                  }}
                >
                  Get token
                </button>
              </>
            ) : (
              auth.grant !== 'manual' && (
                <button type="button" class="button button-primary" disabled={busy || !isDesktop} onClick={() => void token()} data-testid="ac-oauth-get">
                  {busy ? 'Asking…' : 'Get new access token'}
                </button>
              )
            )}
            {auth.refreshToken && (
              <button type="button" class="button" disabled={busy} onClick={() => void token({ refresh: true })}>
                Refresh token
              </button>
            )}
            {auth.expiresAt && (
              <span class={`ws-muted${auth.expiresAt < Date.now() ? ' is-bad' : ''}`}>{auth.expiresAt < Date.now() ? 'Expired' : `Expires ${new Date(auth.expiresAt).toLocaleTimeString()}`}</span>
            )}
          </div>
        </div>
      )}
      {auth.type !== 'inherit' && auth.type !== 'none' && <p class="ws-muted">{'Fields can use {{variables}}; keep secrets in an environment marked secret.'}</p>}
    </div>
  );
}
