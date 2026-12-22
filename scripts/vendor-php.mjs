#!/usr/bin/env node
/**
 * Benchtop's own PHP for Adminer, with the extensions its database drivers use, for one
 * platform, into vendor-dist/php/ (the installers bundle that folder; Benchtop runs this PHP
 * before looking for one on the computer).
 *
 *   node scripts/vendor-php.mjs linux-x86_64 | macos-aarch64 | macos-x86_64 | windows-x64
 *
 * Linux and macOS: a static PHP 8.3 built from source by static-php-cli (its program pinned
 * below by checksum), which downloads PHP and the libraries it needs and checks the build
 * tools. Windows: the PHP team's own 8.3 build, checked against the checksum their download site
 * publishes, with the MongoDB and SQL Server extensions from their makers' GitHub releases,
 * pinned by checksum, and Visual Studio's redistributable Visual C++ runtime files beside php.exe.
 *
 * Databases: MySQL and MariaDB, PostgreSQL, SQLite, MongoDB, and mailboxes over IMAP; Redis,
 * Elasticsearch, ClickHouse and SimpleDB need no extension. On Windows also SQL Server, through
 * Microsoft's ODBC Driver for SQL Server, which must be installed on the computer. Not Oracle
 * or Firebird: their client libraries cannot be built in.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'vendor-dist', 'php');
const TARGETS = ['linux-x86_64', 'macos-aarch64', 'macos-x86_64', 'windows-x64'];
const PHP_SERIES = '8.3';

/** Built into the static PHP of Linux and macOS. */
export const UNIX_EXTENSIONS = [
  'bz2',
  'ctype',
  'curl',
  'dom',
  'fileinfo',
  'filter',
  'iconv',
  'imap',
  'mbstring',
  'mongodb',
  'mysqli',
  'mysqlnd',
  'openssl',
  'pdo',
  'pdo_mysql',
  'pdo_pgsql',
  'pdo_sqlite',
  'pgsql',
  'session',
  'simplexml',
  'sockets',
  'sqlite3',
  'tokenizer',
  'xml',
  'xmlreader',
  'xmlwriter',
  'zip',
  'zlib',
];

/** Loaded from ext/ on Windows, where they are separate files (those not built into php8.dll). */
export const WINDOWS_EXTENSIONS = [
  'bz2',
  'curl',
  'fileinfo',
  'imap',
  'mbstring',
  'mysqli',
  'openssl',
  'pdo_mysql',
  'pdo_pgsql',
  'pdo_sqlite',
  'pgsql',
  'sockets',
  'sqlite3',
  'zip',
  'mongodb',
  'sqlsrv',
  'pdo_sqlsrv',
];

/** What each build must have: the drivers, and IMAP. */
export const REQUIRED = ['mysqli', 'pdo_mysql', 'pgsql', 'pdo_pgsql', 'pdo_sqlite', 'mongodb', 'imap', 'openssl', 'mbstring'];

/** Sent with each download, so the sites can tell who is asking. */
const HEADERS = { 'user-agent': 'Benchtop release build (https://github.com/asrivastava-curatorial-ws/benchtop)' };

/** The PHP team's Windows builds: their download site, then the same files on php.net. */
const WINDOWS_SITES = ['https://windows.php.net/downloads/releases', 'https://www.php.net/~windows/releases'];

const SPC_VERSION = '2.8.5';
const SPC = {
  'linux-x86_64': ['spc-linux-x86_64.tar.gz', 'sha512-7c6AD03k8IefEUQdfeBMk1ZtXo9V9DGOSE+sWoULIi45aFjes322N2mfTefxFC8muCmkaXPfxPBopzIjHtTHEw=='],
  'macos-aarch64': ['spc-macos-aarch64.tar.gz', 'sha512-/1agej6tARYTzAxu8mnybC3HLcHnrSOsBKD+7pjW1NfMrx0Zl/811R6ZGh3YvloqhJnQTiGAPGqMCseOEsFeRg=='],
  'macos-x86_64': ['spc-macos-x86_64.tar.gz', 'sha512-/kLqu1PJrVwT/fVFxdhCPTPj8vvLfkMxgB1joTSr0cdSDApnSoVa6sW7Z6pnWyrNhmul2HUgPYLLPr2lakT1WA=='],
};

const MONGODB = {
  url: 'https://github.com/mongodb/mongo-php-driver/releases/download/2.5.9/php_mongodb-2.5.9-8.3-nts-vs16-x86_64.zip',
  integrity: 'sha512-JaAndsjGpLdu77l7DrFJJQXQJ3ViSks3bbVkuopRB4Nb2V0ZZxFUkUBgMBZFml06pCHYgXm87cWNagud5hpK2Q==',
};
const SQLSRV = {
  url: 'https://github.com/microsoft/msphpsql/releases/download/v5.13.3/Windows_5.13.3RTW.zip',
  integrity: 'sha512-EM4lbLP1oYuWjMifJ6Lpk2LqzC2TBZps7iTeWEPBZTQpvh9F174MSS9BildQ5AOJ+dziPHnISLtMVDERdvHBSw==',
  // The zip has no licence file; this is the MIT licence of the same release.
  licence: 'https://raw.githubusercontent.com/microsoft/msphpsql/v5.13.3/LICENSE',
  licenceSha256: '9ca1bd2760fe7b188673c11f87fefb70a0a001e37811c67cffc0861722fbc9e6',
};

/**
 * The Visual C++ runtime that php8.dll and the SQL Server extensions use, kept next to php.exe:
 * Benchtop has its own copy built in, so a computer need not have it installed.
 */
const CRT = ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll'];

function list(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Visual Studio's folder of redistributable runtime files (the newest), or else System32. */
function crtFolder() {
  const found = [];
  for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
    const studio = join(root, 'Microsoft Visual Studio');
    for (const year of list(studio)) {
      for (const edition of list(join(studio, year))) {
        const msvc = join(studio, year, edition, 'VC', 'Redist', 'MSVC');
        for (const version of list(msvc)) {
          for (const name of list(join(msvc, version, 'x64'))) {
            if (/^Microsoft\.VC\d+\.CRT$/i.test(name)) found.push(join(msvc, version, 'x64', name));
          }
        }
      }
    }
  }
  const complete = found.filter((dir) => CRT.every((name) => existsSync(join(dir, name))));
  complete.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return complete.at(-1) ?? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
}

function run(command, argv, options = {}) {
  console.log(`$ ${command} ${argv.join(' ')}`);
  execFileSync(command, argv, { stdio: 'inherit', ...options });
}

function digest(bytes, algorithm) {
  return createHash(algorithm)
    .update(bytes)
    .digest(algorithm === 'sha256' ? 'hex' : 'base64');
}

/** Downloads a file and checks it: `sha512-…` (Subresource Integrity form) or a SHA-256 in hex. */
async function download(url, expected, to) {
  console.log(`Downloading ${url}`);
  const response = await fetch(url, { redirect: 'follow', headers: HEADERS });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = expected.startsWith('sha512-') ? `sha512-${digest(bytes, 'sha512')}` : digest(bytes, 'sha256');
  if (actual.toLowerCase() !== expected.toLowerCase()) throw new Error(`${url}: checksum ${actual} is not the expected ${expected}`);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, bytes);
  return to;
}

/** Unpacks a zip with the system's bsdtar (on Windows, by its full path: Git's GNU tar cannot read zips). */
function unzip(file, into) {
  mkdirSync(into, { recursive: true });
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  run(tar, ['-xf', file, '-C', into]);
}

/** The PHP program and the extensions it has. */
function modules(php, args = []) {
  const version = execFileSync(php, [...args, '-r', 'echo PHP_VERSION;'], { encoding: 'utf8' }).trim();
  const loaded = execFileSync(php, [...args, '-m'], { encoding: 'utf8' })
    .toLowerCase()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const missing = REQUIRED.filter((name) => !loaded.includes(name));
  if (missing.length) throw new Error(`PHP ${version} lacks ${missing.join(', ')}`);
  return { version, loaded };
}

async function unix(target) {
  const work = join(ROOT, '.vendor-cache', 'php', target);
  mkdirSync(work, { recursive: true });
  const [asset, integrity] = SPC[target];
  const archive = await download(`https://github.com/crazywhalecc/static-php-cli/releases/download/${SPC_VERSION}/${asset}`, integrity, join(work, asset));
  run('tar', ['-xzf', archive, '-C', work]);
  const spc = join(work, 'spc');
  chmodSync(spc, 0o755);
  writeFileSync(join(work, 'craft.yml'), [`php-version: '${PHP_SERIES}'`, `extensions: '${UNIX_EXTENSIONS.join(',')}'`, 'sapi: cli', 'download-options:', '  prefer-pre-built: true', ''].join('\n'));
  // Source sites (musl.libc.org, GitHub) sometimes time out; downloads already made are kept, so a retry is cheap.
  for (let attempt = 1; ; attempt++) {
    try {
      run(spc, ['craft'], { cwd: work });
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      console.warn(`spc craft failed (attempt ${attempt} of 3); trying again in a minute.`);
      await new Promise((resolve) => setTimeout(resolve, 60_000));
    }
  }
  const built = join(work, 'buildroot', 'bin', 'php');
  const name = target === 'linux-x86_64' ? 'php' : `php-${target.split('-')[1]}`;
  cpSync(built, join(OUT, name));
  chmodSync(join(OUT, name), 0o755);
  const licences = join(OUT, 'licenses', target);
  try {
    run(spc, ['dump-license', `--for-extensions=${UNIX_EXTENSIONS.join(',')}`, `--dump-dir=${licences}`], { cwd: work });
  } catch (error) {
    console.warn(`Could not collect the licences: ${error.message}`);
  }
  return { program: name, ...modules(join(OUT, name), ['-n']) };
}

async function windows() {
  const work = join(ROOT, '.vendor-cache', 'php', 'windows-x64');
  mkdirSync(work, { recursive: true });
  // The current 8.3 release and its checksum, as the PHP team's download site lists them.
  let releases;
  let site;
  for (const base of WINDOWS_SITES) {
    try {
      const response = await fetch(`${base}/releases.json`, { headers: HEADERS });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      releases = await response.json();
      site = base;
      break;
    } catch (error) {
      console.warn(`${base}/releases.json: ${error.message}`);
    }
  }
  const build = releases?.[PHP_SERIES]?.['nts-vs16-x64']?.zip;
  if (!build?.path || !build?.sha256) throw new Error(`The PHP team's download sites list no ${PHP_SERIES} NTS x64 build`);
  const zip = await download(`${site}/${build.path}`, build.sha256, join(work, build.path));
  unzip(zip, OUT);
  // Not needed here (and large): ICU for intl, the CGI and debugger programs, development files.
  for (const name of readdirSync(OUT)) {
    if (/^icu.*\.dll$/i.test(name) || /^(php-cgi|phpdbg)\.exe$/i.test(name) || /phpdbg\.dll$/i.test(name) || /\.pdb$/i.test(name)) rmSync(join(OUT, name));
  }
  for (const name of ['dev', 'extras']) rmSync(join(OUT, name), { recursive: true, force: true });
  rmSync(join(OUT, 'ext', 'php_intl.dll'), { force: true });
  const mongo = await download(MONGODB.url, MONGODB.integrity, join(work, 'mongodb.zip'));
  unzip(mongo, join(work, 'mongodb'));
  const mongoDll = readdirSync(join(work, 'mongodb')).find((name) => name.endsWith('.dll'));
  cpSync(join(work, 'mongodb', mongoDll), join(OUT, 'ext', 'php_mongodb.dll'));
  cpSync(join(work, 'mongodb', 'LICENSE'), join(OUT, 'licenses', 'mongodb-LICENSE.txt'));
  const sqlsrv = await download(SQLSRV.url, SQLSRV.integrity, join(work, 'sqlsrv.zip'));
  unzip(sqlsrv, join(work, 'sqlsrv'));
  const series = PHP_SERIES.replace('.', '');
  cpSync(join(work, 'sqlsrv', 'Windows', `php_sqlsrv_${series}_nts_x64.dll`), join(OUT, 'ext', 'php_sqlsrv.dll'));
  cpSync(join(work, 'sqlsrv', 'Windows', `php_pdo_sqlsrv_${series}_nts_x64.dll`), join(OUT, 'ext', 'php_pdo_sqlsrv.dll'));
  await download(SQLSRV.licence, SQLSRV.licenceSha256, join(OUT, 'licenses', 'msphpsql-LICENSE.txt'));
  const crt = crtFolder();
  for (const name of CRT) {
    if (existsSync(join(crt, name))) cpSync(join(crt, name), join(OUT, name));
    else console.warn(`No ${name} in ${crt}: PHP will need the Visual C++ runtime installed.`);
  }
  writeFileSync(
    join(OUT, 'licenses', 'vcruntime-NOTICE.txt'),
    `${CRT.join(', ')}: the Microsoft Visual C++ runtime (from ${crt}), which the PHP team's build and the SQL Server extensions need, distributed next to php.exe as Microsoft's redistributable files: https://learn.microsoft.com/cpp/windows/redistributing-visual-cpp-files\n`,
  );
  // Only the extensions whose files are there (some are built into php8.dll).
  const present = WINDOWS_EXTENSIONS.filter((name) => existsSync(join(OUT, 'ext', `php_${name}.dll`)));
  writeFileSync(join(OUT, 'extensions.txt'), `${present.join('\n')}\n`);
  const args = ['-n', '-d', `extension_dir=${join(OUT, 'ext')}`, ...present.flatMap((name) => ['-d', `extension=${name}`])];
  return { program: 'php.exe', release: build.path, ...modules(join(OUT, 'php.exe'), args) };
}

async function main() {
  const target = process.argv[2];
  if (!TARGETS.includes(target)) {
    console.error(`Usage: node scripts/vendor-php.mjs ${TARGETS.join(' | ')}`);
    process.exit(2);
  }
  const fingerprint = digest(readFileSync(fileURLToPath(import.meta.url)), 'sha256').slice(0, 16);
  const manifest = join(OUT, `php-${target}.json`);
  if (existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).fingerprint === fingerprint) {
    console.log(`PHP for ${target} is already built.`);
    return;
  }
  mkdirSync(join(OUT, 'licenses'), { recursive: true });
  const result = target === 'windows-x64' ? await windows() : await unix(target);
  writeFileSync(manifest, `${JSON.stringify({ target, fingerprint, ...result, built: new Date().toISOString() }, null, 2)}\n`);
  console.log(`PHP ${result.version} for ${target}: ${result.loaded.length} modules.`);
}

// Run as a script (the tests import the lists above).
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
