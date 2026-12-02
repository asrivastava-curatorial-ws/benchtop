/**
 * Adminer 5 (database manager in one PHP file) served on 127.0.0.1 by the PHP that comes with
 * Benchtop (or, in builds without one, this computer's), with every database driver Adminer
 * publishes and a set of its plugins.
 */
import { useEffect, useState } from 'preact/hooks';
import { copyText, isDesktop, openLink } from '../../platform';
import { type AdminerInfo, adminerCheck, adminerStart, adminerStop, adminerWindow, type PhpInfo } from '../../platform/apps';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { Section } from './_shared';

/** Databases Adminer can open, and the PHP extension each needs. */
const DRIVERS: readonly (readonly [string, readonly string[]])[] = [
  ['MySQL and MariaDB', ['mysqli', 'pdo_mysql']],
  ['PostgreSQL', ['pgsql', 'pdo_pgsql']],
  ['SQLite', ['sqlite3', 'pdo_sqlite']],
  ['MS SQL Server', ['sqlsrv', 'pdo_sqlsrv', 'pdo_dblib']],
  ['Oracle', ['oci8', 'pdo_oci']],
  ['MongoDB', ['mongodb']],
  ['Firebird', ['interbase']],
  ['ClickHouse, Elasticsearch, SimpleDB and others over HTTP', ['curl']],
  ['IMAP mailboxes', ['imap']],
];

const PLUGINS = [
  'login without a password for SQLite files (a session password instead)',
  'table filter',
  'export to JSON, XML and ZIP, with the date in the file name',
  'JSON columns shown formatted',
  'row numbers',
  'dark mode switch',
  'larger text boxes for editing',
  'drop-downs for enum columns',
  'foreign keys: links back, system tables, and choosing related rows',
  'index and structure views',
  'a warning before leaving unsaved edits',
];

const INSTALL = [
  ['Ubuntu or Kubuntu', 'sudo apt install php-cli php-mysql php-pgsql php-sqlite3'],
  ['Fedora', 'sudo dnf install php-cli php-mysqlnd php-pgsql php-pdo'],
  ['macOS (Homebrew)', 'brew install php'],
  ['Windows', 'winget install PHP.PHP.8.4  (then enable the extensions in php.ini)'],
] as const;

function AdminerTool() {
  const [php, setPhp] = useState<PhpInfo | null>(null);
  const [running, setRunning] = useState<AdminerInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const refresh = () =>
    adminerCheck()
      .then((info) => {
        setPhp(info);
        setRunning(info.running);
      })
      .catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error)));

  useEffect(() => {
    if (isDesktop) void refresh();
  }, []);

  if (!isDesktop) {
    return (
      <div class="tool">
        <p class="tool-note">Adminer runs a PHP program on this computer, so it needs the Benchtop desktop app. The SQLite Browser and Data Playground work here.</p>
      </div>
    );
  }

  const loaded = new Set((php?.extensions ?? []).filter(([, on]) => on).map(([name]) => name));
  const start = () => {
    setBusy(true);
    setProblem('');
    adminerStart()
      .then((info) => {
        setRunning(info);
        return adminerWindow();
      })
      .catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(false));
  };

  return (
    <div class="tool adminer-tool">
      <Section title="Adminer">
        {php === null && !problem && <p class="tool-loading">Looking for PHP…</p>}
        {php && !php.bundled && <p class="tool-note is-warning">Adminer is not part of this build (run pnpm vendor before building).</p>}
        {php && !php.php && (
          <div class="tool-note is-warning">
            <p>PHP was not found. Install it, then press Check again (or set BENCHTOP_PHP to the php program):</p>
            <table class="kv-table">
              <tbody>
                {INSTALL.map(([system, command]) => (
                  <tr key={system}>
                    <th>{system}</th>
                    <td>
                      <code>{command}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {php?.php && (
          <p data-testid="adminer-php">
            PHP {php.version ?? '?'}, {php.source === 'bundled' ? "Benchtop's own" : php.source === 'BENCHTOP_PHP' ? 'from BENCHTOP_PHP' : "this computer's"}, at <code>{php.php}</code>
          </p>
        )}
        <div class="button-row">
          {running ? (
            <>
              <button type="button" class="button button-primary" onClick={() => attempt(adminerWindow)}>
                <Icon name="open" size={14} /> Open Adminer
              </button>
              <button type="button" class="button" onClick={() => attempt(() => openLink(running.url))}>
                Open in the web browser
              </button>
              <button
                type="button"
                class="button"
                onClick={() =>
                  attempt(async () => {
                    await adminerStop();
                    setRunning(null);
                  })
                }
              >
                Stop
              </button>
            </>
          ) : (
            <button type="button" class="button button-primary" disabled={busy || !php?.php || !php.bundled} onClick={start}>
              <Icon name="play" size={14} /> {busy ? 'Starting…' : 'Start Adminer'}
            </button>
          )}
          <button type="button" class="button" onClick={() => void refresh()}>
            <Icon name="refresh" size={14} /> Check again
          </button>
        </div>
        {problem && (
          <p class="tool-note is-error" role="alert">
            {problem}
          </p>
        )}
        {running && (
          <p class="tool-note">
            Serving at <code>{running.url}</code> (this computer only). For an SQLite file, choose SQLite as the system, type the file’s full path as the database and use this password:{' '}
            <code data-testid="adminer-password">{running.password}</code>{' '}
            <button
              type="button"
              class="button button-small"
              onClick={() =>
                attempt(async () => {
                  await copyText(running.password);
                  notify('Copied');
                })
              }
            >
              <Icon name="copy" size={12} /> Copy
            </button>
          </p>
        )}
      </Section>
      <Section title="Databases">
        <table class="kv-table" data-testid="adminer-drivers">
          <tbody>
            {DRIVERS.map(([name, extensions]) => {
              const ready = extensions.some((extension) => loaded.has(extension));
              return (
                <tr key={name}>
                  <th>{name}</th>
                  <td class={ready ? 'is-ok' : 'is-muted'}>{ready ? 'ready' : `needs the PHP extension ${extensions.join(' or ')}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {loaded.has('sqlsrv') && <p class="tool-note">SQL Server also needs Microsoft's ODBC Driver for SQL Server (17 or 18) installed on this computer.</p>}
        <p class="tool-note">Plugins included: {PLUGINS.join('; ')}.</p>
      </Section>
    </div>
  );
}

export default defineWorkspaceTool(AdminerTool);
