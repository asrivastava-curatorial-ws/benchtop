#!/usr/bin/env python3
"""Writes src-tauri/src/languagetool/manifest.json: the LanguageTool files Benchtop downloads.

Benchtop installs LanguageTool from Maven Central one language at a time: a core (the server and
what every language needs) and, for each language, the files only it needs. This script lets
Maven work out those sets for one LanguageTool version, records each file's size and SHA-256,
and asks a LanguageTool server started from the result for the languages' names and variants.

It also records the Java runtime (Eclipse Temurin JRE) Benchtop downloads for computers without
Java 17 or later. Run it when moving to a new LanguageTool or Temurin version (needs Maven and Java):

    python3 scripts/languagetool-manifest.py 6.8 jdk-21.0.13+9
"""

import hashlib
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'src-tauri' / 'src' / 'languagetool' / 'manifest.json'
REPOSITORIES = ['https://repo1.maven.org/maven2/', 'https://repo.maven.apache.org/maven2/']
GROUP = 'org.languagetool'
# Languages LanguageTool cannot run without, installed with the first language: its language
# detector (CommonWordsDetector) looks up Spanish, Catalan and Portuguese when it loads, and
# several rules (false friends, the English-word filter) need American English.
REQUIRED = ['ca', 'en', 'es', 'pt']
MAVEN = ['mvn', '-B', '-ntp', '-q',
         '-Daether.transport.http.retryHandler.count=12',
         '-Daether.transport.http.retryHandler.interval=6000']
LINE = re.compile(r'^\s*([^:\s]+):([^:]+):jar:(?:([^:]+):)?([^:]+):(compile|runtime):(\S+\.jar)')


def pom(artifacts, managed, version):
    # The server pulls in every language (language-all); each language is resolved on its own instead.
    alone = f'<exclusions><exclusion><groupId>{GROUP}</groupId><artifactId>language-all</artifactId></exclusion></exclusions>'
    deps = ''.join(
        f'<dependency><groupId>{GROUP}</groupId><artifactId>{a}</artifactId><version>{version}</version>'
        + (alone if a == 'languagetool-server' else '') + '</dependency>'
        for a in artifacts)
    pins = ''.join(
        f'<dependency><groupId>{g}</groupId><artifactId>{a}</artifactId><version>{v}</version>'
        + (f'<classifier>{c}</classifier>' if c else '') + '</dependency>'
        for (g, a, c), v in sorted(managed.items()))
    return ('<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion>'
            '<groupId>local.benchtop</groupId><artifactId>lt</artifactId><version>1</version><packaging>pom</packaging>'
            f'<dependencyManagement><dependencies>{pins}</dependencies></dependencyManagement>'
            f'<dependencies>{deps}</dependencies></project>')


def resolve(work, artifacts, version, managed=None, offline=False):
    """The runtime jars of the artifacts: {(group, artifact, classifier): (version, local path)}."""
    work.mkdir(parents=True, exist_ok=True)
    (work / 'pom.xml').write_text(pom(artifacts, managed or {}, version))
    out = work / 'deps.txt'
    subprocess.run(MAVEN + (['-o'] if offline else []) + [
        'dependency:list', '-DincludeScope=runtime', f'-DoutputFile={out}', '-DoutputAbsoluteArtifactFilename=true',
    ], cwd=work, check=True)
    jars = {}
    for line in out.read_text().splitlines():
        m = LINE.match(line)
        if m:
            g, a, c, v, _scope, path = m.groups()
            jars[(g, a, c or '')] = (v, path)
    return jars


def repo_path(key, version):
    g, a, c = key
    return f"{g.replace('.', '/')}/{a}/{version}/{a}-{version}{'-' + c if c else ''}.jar"


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()


def fetch(path):
    """A small file from Maven Central, retried: Central answers busy callers with 429 (or 404 through some proxies)."""
    last = None
    for attempt in range(12):
        try:
            with urllib.request.urlopen(REPOSITORIES[attempt % 2] + path, timeout=60) as r:
                return r.read().decode()
        except OSError as error:
            last = error
            time.sleep(min(30, 3 * (attempt + 1)))
    raise SystemExit(f'Could not fetch {path}: {last}')


JAVA_PLATFORMS = {
    # Benchtop's name for the platform: Temurin's name and archive type.
    'linux-x86_64': ('x64_linux', 'tar.gz'),
    'linux-aarch64': ('aarch64_linux', 'tar.gz'),
    'windows-x86_64': ('x64_windows', 'zip'),
    'macos-x86_64': ('x64_mac', 'tar.gz'),
    'macos-aarch64': ('aarch64_mac', 'tar.gz'),
}


def java_runtimes(tag):
    """Temurin JRE downloads for each platform, with their sizes and SHA-256 (from Temurin's .sha256.txt)."""
    major = tag.split('-')[1].split('.')[0]
    version = tag.split('-', 1)[1].replace('+', '_')
    out = {}
    for platform, (name, kind) in JAVA_PLATFORMS.items():
        file = f'OpenJDK{major}U-jre_{name}_hotspot_{version}.{kind}'
        url = f"https://github.com/adoptium/temurin{major}-binaries/releases/download/{tag.replace('+', '%2B')}/{file}"
        with urllib.request.urlopen(url + '.sha256.txt', timeout=60) as r:
            digest = r.read().decode().split()[0]
        with urllib.request.urlopen(urllib.request.Request(url, method='HEAD'), timeout=60) as r:
            size = int(r.headers['Content-Length'])
        out[platform] = {'file': file, 'url': url, 'size': size, 'sha256': digest, 'archive': kind}
    return {'version': tag, 'licence': 'GPL-2.0-with-classpath-exception', 'downloads': out}


def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


def server_languages(jars):
    """Starts LanguageTool with every jar and asks it for its languages."""
    with tempfile.TemporaryDirectory() as lib:
        for _key, (_v, path) in jars.items():
            shutil.copy(path, lib)
        port = free_port()
        env = {k: v for k, v in os.environ.items() if k != '_JAVA_OPTIONS'}
        proc = subprocess.Popen(
            ['java', '-Xmx1g', '-cp', os.path.join(lib, '*'), 'org.languagetool.server.HTTPServer', '--port', str(port)],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env)
        try:
            deadline = time.time() + 120
            while True:
                try:
                    with urllib.request.urlopen(f'http://127.0.0.1:{port}/v2/languages', timeout=5) as r:
                        return json.load(r)
                except OSError:
                    if proc.poll() is not None or time.time() > deadline:
                        raise SystemExit('LanguageTool did not start')
                    time.sleep(1)
        finally:
            proc.terminate()
            proc.wait(timeout=30)


def main():
    version = sys.argv[1] if len(sys.argv) > 1 else '6.8'
    java_tag = sys.argv[2] if len(sys.argv) > 2 else 'jdk-21.0.13+9'
    work = Path(tempfile.mkdtemp(prefix='lt-manifest-'))
    codes = sorted(set(re.findall(r'<artifactId>language-([a-z]{2,3})</artifactId>', fetch(f'org/languagetool/language-all/{version}/language-all-{version}.pom'))) - {'all'})
    everything = resolve(work / 'all', ['languagetool-server'] + [f'language-{c}' for c in codes], version)
    managed = {key: v for key, (v, _p) in everything.items()}
    core = resolve(work / 'core', ['languagetool-server'], version, managed, offline=True)
    files = {}

    def record(keys):
        paths = []
        for key in sorted(keys):
            v, local = everything[key]
            rel = repo_path(key, v)
            if rel not in files:
                files[rel] = [os.path.getsize(local), sha256(local)]
            paths.append(rel)
        return paths

    core_files = record(core.keys())
    found = server_languages(everything)
    languages = []
    for code in codes:
        own = resolve(work / code, ['languagetool-server', f'language-{code}'], version, managed, offline=True)
        variants = [x for x in found if x['code'] == code]
        plain = next((x for x in variants if x['longCode'] == code), variants[0] if variants else None)
        languages.append({
            'code': code,
            'name': re.sub(r'\s*\(.*\)$', '', plain['name']) if plain else code,
            'variants': sorted({x['longCode'] for x in variants if x['longCode'] != code}),
            'variantNames': {x['longCode']: x['name'] for x in variants if x['longCode'] != code},
            'files': record(set(own) - set(core)),
        })
    manifest = {
        'version': version,
        'repositories': REPOSITORIES,
        'mainClass': 'org.languagetool.server.HTTPServer',
        'javaVersion': 17,
        'java': java_runtimes(java_tag),
        'required': REQUIRED,
        'core': core_files,
        'languages': languages,
        'files': dict(sorted(files.items())),
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(manifest, indent=1, ensure_ascii=False) + '\n')
    total = sum(s for s, _ in files.values())
    print(f'{OUT.relative_to(ROOT)}: LanguageTool {version}, {len(languages)} languages, {len(files)} files, {total / 1e6:.0f} MB')
    shutil.rmtree(work, ignore_errors=True)


if __name__ == '__main__':
    main()
