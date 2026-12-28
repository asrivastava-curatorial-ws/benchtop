//! LanguageTool, the open-source grammar, style and spelling checker, as a server for this
//! computer or the local network.
//!
//! Benchtop downloads LanguageTool from Maven Central a language at a time (manifest.json, written
//! by scripts/languagetool-manifest.py, lists the files with their sizes and SHA-256), finds or
//! downloads a Java runtime, and runs LanguageTool's own HTTP server. Anything that speaks
//! LanguageTool's API can then use it: LibreOffice, the browser extensions, editor plugins,
//! scripts, other computers. The server runs as `benchtop languagetool serve`, a process of its
//! own, so it keeps going after the window closes and can start when you log in.

use crate::daemon::{background, now_ms, port_free, terminate, Daemon};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

pub const DEFAULT_PORT: u16 = 8081;
const EVENT: &str = "languagetool-download";

/* ------------------------------------------------------------------ manifest -- */

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub version: String,
    pub repositories: Vec<String>,
    pub main_class: String,
    pub java_version: u32,
    pub java: JavaRuntimes,
    /// Languages LanguageTool cannot start without (its language detector loads Spanish,
    /// Catalan and Portuguese, and some rules need English): installed with the first language.
    pub required: Vec<String>,
    pub core: Vec<String>,
    pub languages: Vec<Language>,
    /// Repository path: (size, SHA-256).
    pub files: BTreeMap<String, (u64, String)>,
}

#[derive(Deserialize, Debug)]
pub struct JavaRuntimes {
    pub version: String,
    pub licence: String,
    pub downloads: BTreeMap<String, JavaDownload>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct JavaDownload {
    pub file: String,
    pub url: String,
    pub size: u64,
    pub sha256: String,
    pub archive: String,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Language {
    pub code: String,
    pub name: String,
    pub variants: Vec<String>,
    pub variant_names: BTreeMap<String, String>,
    pub files: Vec<String>,
}

pub fn manifest() -> &'static Manifest {
    static MANIFEST: OnceLock<Manifest> = OnceLock::new();
    MANIFEST.get_or_init(|| {
        serde_json::from_str(include_str!("manifest.json")).expect("languagetool/manifest.json")
    })
}

impl Manifest {
    pub fn language(&self, code: &str) -> Option<&Language> {
        self.languages.iter().find(|l| l.code == code)
    }

    /// The languages to install for those chosen: them and the required ones (none for none).
    pub fn effective(&self, chosen: &[String]) -> Vec<String> {
        if chosen.is_empty() {
            return Vec::new();
        }
        let mut all: BTreeSet<String> = chosen.iter().cloned().collect();
        all.extend(self.required.iter().cloned());
        all.into_iter().collect()
    }

    /// The files LanguageTool needs for these languages: the core and each language's own.
    pub fn needed(&self, languages: &[String]) -> BTreeSet<&str> {
        let mut files: BTreeSet<&str> = self.core.iter().map(String::as_str).collect();
        for code in languages {
            if let Some(language) = self.language(code) {
                files.extend(language.files.iter().map(String::as_str));
            }
        }
        files
    }

    pub fn size(&self, files: &[String]) -> u64 {
        files
            .iter()
            .filter_map(|f| self.files.get(f))
            .map(|(size, _)| size)
            .sum()
    }
}

/// A jar's name in Benchtop's folder: its group, then its file name (unique even when two
/// groups publish an artifact of the same name and version).
pub fn local_name(repo_path: &str) -> String {
    let parts: Vec<&str> = repo_path.split('/').collect();
    let file = parts.last().copied().unwrap_or(repo_path);
    let group = parts[..parts.len().saturating_sub(3)].join(".");
    format!("{group}_{file}")
}

/// The computer, as manifest.json names Java downloads.
pub fn platform() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") => Some("linux-x86_64"),
        ("linux", "aarch64") => Some("linux-aarch64"),
        ("windows", "x86_64") => Some("windows-x86_64"),
        ("macos", "x86_64") => Some("macos-x86_64"),
        ("macos", "aarch64") => Some("macos-aarch64"),
        _ => None,
    }
}

/* --------------------------------------------------------------------- files -- */

/// Benchtop's LanguageTool folder: the same for the window and the command line.
pub fn base_dir() -> PathBuf {
    dirs::data_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join(crate::cli::IDENTIFIER)
        .join("languagetool")
}

#[derive(Clone, Debug)]
pub struct Paths {
    pub base: PathBuf,
}

impl Paths {
    pub fn new(base: PathBuf) -> Self {
        Paths { base }
    }
    pub fn lib(&self) -> PathBuf {
        self.base.join("lib")
    }
    pub fn java(&self) -> PathBuf {
        self.base.join("java")
    }
    fn config(&self) -> PathBuf {
        self.base.join("config.json")
    }
    fn installed(&self) -> PathBuf {
        self.base.join("installed.json")
    }
    fn state(&self) -> PathBuf {
        self.base.join("server.json")
    }
    pub fn log(&self) -> PathBuf {
        self.base.join("server.log")
    }
    fn properties(&self) -> PathBuf {
        self.base.join("server.properties")
    }
}

/// How the server runs; kept in config.json so the window, the command line and the server
/// started at login agree.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub port: u16,
    /// Answer other computers on the local network too (LanguageTool's --public).
    pub lan: bool,
    /// Web pages allowed to call the server from a browser (LanguageTool's --allow-origin).
    pub origins: String,
    pub memory_mb: u32,
    /// A folder of LanguageTool n-gram data (with en, de… folders inside), or "".
    pub ngrams: String,
    /// A Java program to use, or "" to find one.
    pub java: String,
    /// A LanguageTool folder of your own (with languagetool-server.jar) to run instead, or "".
    pub folder: String,
    /// A Maven repository (a mirror on your network) to download from first, or "".
    pub mirror: String,
    /// Stop a server started from the window when Benchtop closes.
    pub stop_on_exit: bool,
    /// The longest text the server checks, in characters; 0 keeps LanguageTool's limit.
    pub max_text_length: u32,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            port: DEFAULT_PORT,
            lan: false,
            origins: "*".into(),
            memory_mb: 1024,
            ngrams: String::new(),
            java: String::new(),
            folder: String::new(),
            mirror: String::new(),
            stop_on_exit: false,
            max_text_length: 0,
        }
    }
}

impl Config {
    pub fn check(&self) -> Result<(), String> {
        if self.port < 1024 {
            return Err("Choose a port from 1024 to 65535.".into());
        }
        if !(256..=32768).contains(&self.memory_mb) {
            return Err("Choose a memory limit from 256 MB to 32768 MB.".into());
        }
        if self.origins.chars().any(char::is_whitespace) {
            return Err(
                "Allowed web pages: one origin, such as * or https://example.org, without spaces."
                    .into(),
            );
        }
        if !self.ngrams.is_empty() && !Path::new(&self.ngrams).is_dir() {
            return Err(format!("The n-gram folder {} was not found.", self.ngrams));
        }
        if !self.folder.is_empty()
            && !Path::new(&self.folder)
                .join("languagetool-server.jar")
                .is_file()
        {
            return Err(format!("{} has no languagetool-server.jar: choose the folder of an unpacked LanguageTool download.", self.folder));
        }
        if !self.java.is_empty() && !Path::new(&self.java).is_file() {
            return Err(format!("The Java program {} was not found.", self.java));
        }
        if !self.mirror.is_empty()
            && !(self.mirror.starts_with("https://") || self.mirror.starts_with("http://"))
        {
            return Err("The download mirror must be an http:// or https:// address.".into());
        }
        Ok(())
    }
}

pub fn read_config(paths: &Paths) -> Config {
    fs::read_to_string(paths.config())
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

pub fn write_config(paths: &Paths, config: &Config) -> Result<(), String> {
    config.check()?;
    fs::create_dir_all(&paths.base).map_err(|e| e.to_string())?;
    write_json(&paths.config(), config)
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    let partial = path.with_extension("tmp");
    fs::write(&partial, text).map_err(|e| format!("Cannot write {}: {e}", partial.display()))?;
    fs::rename(&partial, path).map_err(|e| format!("Cannot write {}: {e}", path.display()))
}

/// The languages installed, and the LanguageTool version their files belong to.
#[derive(Serialize, Deserialize, Default, Debug, Clone)]
pub struct Installed {
    pub version: String,
    pub languages: Vec<String>,
}

pub fn read_installed(paths: &Paths) -> Installed {
    let installed: Installed = fs::read_to_string(paths.installed())
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();
    let m = manifest();
    Installed {
        languages: installed
            .languages
            .into_iter()
            .filter(|code| m.language(code).is_some())
            .collect(),
        ..installed
    }
}

/// Whether a file is in Benchtop's folder at the size manifest.json gives (each was checked
/// against its SHA-256 when it was downloaded).
fn present(paths: &Paths, m: &Manifest, file: &str) -> bool {
    let size = m.files.get(file).map(|(size, _)| *size);
    fs::metadata(paths.lib().join(local_name(file))).is_ok_and(|meta| Some(meta.len()) == size)
}

/// Removes files no installed language needs (and those of an older LanguageTool version, which
/// would clash with the new ones on Java's class path).
fn prune(paths: &Paths, m: &Manifest, languages: &[String]) -> Result<(), String> {
    let keep: BTreeSet<String> = if languages.is_empty() {
        BTreeSet::new()
    } else {
        m.needed(&m.effective(languages))
            .into_iter()
            .map(local_name)
            .collect()
    };
    let Ok(entries) = fs::read_dir(paths.lib()) else {
        return Ok(());
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !keep.contains(&name) {
            fs::remove_file(entry.path()).map_err(|e| {
                format!("Cannot remove {name}: {e} (stop the LanguageTool server first)")
            })?;
        }
    }
    Ok(())
}

/* ---------------------------------------------------------------------- Java -- */

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct JavaInfo {
    pub path: String,
    pub version: u32,
    /// chosen, Benchtop, JAVA_HOME, PATH or this computer.
    pub source: String,
}

/// The major version in `java -version` output ("21.0.5" → 21, "1.8.0_402" → 8).
pub fn parse_java_version(text: &str) -> Option<u32> {
    let start = text.find("version \"")? + "version \"".len();
    let version: String = text[start..].chars().take_while(|c| *c != '"').collect();
    let mut parts = version.split(['.', '_', '-', '+']);
    let first: u32 = parts.next()?.parse().ok()?;
    if first == 1 {
        parts.next()?.parse().ok()
    } else {
        Some(first)
    }
}

fn java_version(path: &Path) -> Option<u32> {
    let output = background(path)
        .arg("-version")
        .stdin(Stdio::null())
        .output()
        .ok()?;
    let text = format!(
        "{}{}",
        String::from_utf8_lossy(&output.stderr),
        String::from_utf8_lossy(&output.stdout)
    );
    parse_java_version(&text)
}

const JAVA_EXE: &str = if cfg!(windows) { "java.exe" } else { "java" };

/// A `bin/java` under a folder (an unpacked runtime: `jdk-21…-jre/bin/java`, or on macOS
/// `jdk-21…-jre/Contents/Home/bin/java`).
fn java_in(folder: &Path) -> Option<PathBuf> {
    let mut queue = vec![(folder.to_path_buf(), 0)];
    while let Some((dir, depth)) = queue.pop() {
        let candidate = dir.join("bin").join(JAVA_EXE);
        if candidate.is_file() {
            return Some(candidate);
        }
        if depth < 4 {
            if let Ok(entries) = fs::read_dir(&dir) {
                let mut dirs: Vec<PathBuf> = entries
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| p.is_dir())
                    .collect();
                dirs.sort();
                queue.extend(dirs.into_iter().rev().map(|d| (d, depth + 1)));
            }
        }
    }
    None
}

fn java_candidates(paths: &Paths, config: &Config) -> Vec<(PathBuf, &'static str)> {
    let mut places = Vec::new();
    if !config.java.is_empty() {
        places.push((PathBuf::from(&config.java), "chosen"));
    }
    if let Some(java) = java_in(&paths.java()) {
        places.push((java, "Benchtop"));
    }
    if let Some(home) = std::env::var_os("JAVA_HOME") {
        places.push((PathBuf::from(home).join("bin").join(JAVA_EXE), "JAVA_HOME"));
    }
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            places.push((dir.join(JAVA_EXE), "PATH"));
        }
    }
    let mut roots: Vec<PathBuf> = Vec::new();
    if cfg!(target_os = "linux") {
        roots.push("/usr/lib/jvm".into());
    }
    if cfg!(target_os = "macos") {
        roots.push("/Library/Java/JavaVirtualMachines".into());
        roots.push("/opt/homebrew/opt".into());
        roots.push("/usr/local/opt".into());
    }
    if cfg!(windows) {
        for base in ["ProgramFiles", "ProgramW6432"] {
            if let Some(dir) = std::env::var_os(base) {
                for vendor in [
                    "Eclipse Adoptium",
                    "Java",
                    "Microsoft",
                    "Zulu",
                    "BellSoft",
                    "Amazon Corretto",
                ] {
                    roots.push(PathBuf::from(&dir).join(vendor));
                }
            }
        }
    }
    for root in roots {
        if let Ok(entries) = fs::read_dir(&root) {
            let mut found: Vec<PathBuf> = entries
                .flatten()
                .filter_map(|e| java_in(&e.path()))
                .collect();
            found.sort();
            found.reverse();
            places.extend(found.into_iter().map(|p| (p, "this computer")));
        }
    }
    places
}

/// The first Java of the version LanguageTool needs, or why none would do.
pub fn find_java(paths: &Paths, config: &Config) -> Result<JavaInfo, String> {
    let need = manifest().java_version;
    let mut old = Vec::new();
    let mut seen = BTreeSet::new();
    for (path, source) in java_candidates(paths, config) {
        if !path.is_file() || !seen.insert(path.clone()) {
            continue;
        }
        match java_version(&path) {
            Some(version) if version >= need => {
                return Ok(JavaInfo {
                    path: path.display().to_string(),
                    version,
                    source: source.into(),
                })
            }
            Some(version) => old.push(format!("Java {version} at {}", path.display())),
            None => {}
        }
        if source == "chosen" {
            return Err(format!("{} is not Java {need} or later.", path.display()));
        }
    }
    Err(if old.is_empty() {
        format!("No Java {need} or later was found.")
    } else {
        format!(
            "LanguageTool needs Java {need} or later; found only {}.",
            old.join(", ")
        )
    })
}

/* ----------------------------------------------------------------- downloads -- */

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// downloading, unpacking, done, error or cancelled.
    pub stage: &'static str,
    pub received: u64,
    pub total: u64,
    pub file: String,
    pub message: Option<String>,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Milliseconds in one second of waiting between download attempts (a few in unit tests).
static SECOND_MS: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(if cfg!(test) { 5 } else { 1000 });

fn second() -> Duration {
    Duration::from_millis(SECOND_MS.load(Ordering::Relaxed))
}

enum Failure {
    /// Try again after a pause (busy server, dropped connection).
    Later(Duration, String),
    /// Try the next address.
    Next(String),
    Cancelled,
}

async fn fetch_once(
    client: &reqwest::Client,
    url: &str,
    partial: &Path,
    size: u64,
    sha256: &str,
    cancel: &AtomicBool,
    report: &(dyn Fn(u64) + Sync),
) -> Result<(), Failure> {
    use tokio::io::AsyncWriteExt;
    let host = reqwest::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .unwrap_or_else(|| url.to_owned());
    let mut response =
        client.get(url).send().await.map_err(|e| {
            Failure::Later(second() * 3, format!("{host} could not be reached ({e})"))
        })?;
    let status = response.status().as_u16();
    if status == 429 || status >= 500 {
        let wait = response
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.trim().parse::<u64>().ok())
            .unwrap_or(5)
            .clamp(1, 60);
        return Err(Failure::Later(
            second() * wait as u32,
            format!("{host} answered HTTP {status}"),
        ));
    }
    if !(200..300).contains(&status) {
        return Err(Failure::Next(format!("{host} answered HTTP {status}")));
    }
    let mut file = tokio::fs::File::create(partial)
        .await
        .map_err(|e| Failure::Next(format!("Cannot write {}: {e}", partial.display())))?;
    let mut hasher = Sha256::new();
    let mut received = 0u64;
    while let Some(chunk) = response.chunk().await.map_err(|e| {
        Failure::Later(
            second() * 3,
            format!("the download from {host} stopped ({e})"),
        )
    })? {
        if cancel.load(Ordering::SeqCst) {
            return Err(Failure::Cancelled);
        }
        received += chunk.len() as u64;
        if received > size {
            return Err(Failure::Next(format!(
                "{host} sent a different file (larger than expected)"
            )));
        }
        hasher.update(&chunk);
        file.write_all(&chunk)
            .await
            .map_err(|e| Failure::Next(format!("Cannot write the download: {e}")))?;
        report(received);
    }
    file.flush()
        .await
        .map_err(|e| Failure::Next(format!("Cannot write the download: {e}")))?;
    if received != size || hex(&hasher.finalize()) != sha256 {
        return Err(Failure::Next(format!(
            "the file from {host} did not match its checksum and was discarded"
        )));
    }
    Ok(())
}

/// Downloads a file to `dest`, checking its size and SHA-256, trying each address and waiting
/// out busy servers (Maven Central answers busy callers with HTTP 429).
async fn fetch_verified(
    client: &reqwest::Client,
    urls: &[String],
    dest: &Path,
    size: u64,
    sha256: &str,
    cancel: &AtomicBool,
    report: &(dyn Fn(u64) + Sync),
) -> Result<(), String> {
    let partial = dest.with_extension("partial");
    let mut last = String::new();
    for round in 0..5u32 {
        for url in urls {
            if cancel.load(Ordering::SeqCst) {
                let _ = fs::remove_file(&partial);
                return Err("cancelled".into());
            }
            match fetch_once(client, url, &partial, size, sha256, cancel, report).await {
                Ok(()) => {
                    return fs::rename(&partial, dest)
                        .map_err(|e| format!("Cannot write {}: {e}", dest.display()));
                }
                Err(Failure::Cancelled) => {
                    let _ = fs::remove_file(&partial);
                    return Err("cancelled".into());
                }
                Err(Failure::Later(wait, why)) => {
                    last = why;
                    tokio::time::sleep(wait).await;
                }
                Err(Failure::Next(why)) => last = why,
            }
        }
        tokio::time::sleep(second() * 2u32.pow(round + 1).min(30)).await;
    }
    let _ = fs::remove_file(&partial);
    let name = dest
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    Err(format!("{name} could not be downloaded: {last}"))
}

fn urls(m: &Manifest, config: &Config, file: &str) -> Vec<String> {
    let mut bases: Vec<String> = Vec::new();
    if !config.mirror.is_empty() {
        bases.push(config.mirror.clone());
    }
    bases.extend(m.repositories.iter().cloned());
    bases
        .into_iter()
        .map(|base| format!("{}/{file}", base.trim_end_matches('/')))
        .collect()
}

/// Unpacks a Java runtime archive into `into` (which must not exist yet).
fn unpack_java(archive: &Path, kind: &str, into: &Path) -> Result<(), String> {
    fs::create_dir_all(into).map_err(|e| e.to_string())?;
    let file = fs::File::open(archive).map_err(|e| e.to_string())?;
    if kind == "zip" {
        let mut zip =
            zip::ZipArchive::new(file).map_err(|e| format!("The Java download is damaged: {e}"))?;
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
            let Some(name) = entry.enclosed_name() else {
                continue;
            };
            let target = into.join(name);
            if entry.is_dir() {
                fs::create_dir_all(&target).map_err(|e| e.to_string())?;
            } else {
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let mut out = fs::File::create(&target).map_err(|e| e.to_string())?;
                std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
                #[cfg(unix)]
                if let Some(mode) = entry.unix_mode() {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = fs::set_permissions(&target, fs::Permissions::from_mode(mode));
                }
            }
        }
    } else {
        let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(file));
        tar.set_preserve_permissions(true);
        tar.unpack(into)
            .map_err(|e| format!("The Java download could not be unpacked: {e}"))?;
    }
    Ok(())
}

/// Downloads the Java runtime manifest.json names for this computer into Benchtop's folder.
async fn install_java(
    paths: &Paths,
    client: &reqwest::Client,
    cancel: &AtomicBool,
    report: &(dyn Fn(Progress) + Sync),
    done: u64,
    total: u64,
) -> Result<(), String> {
    let m = manifest();
    let download = platform()
        .and_then(|p| m.java.downloads.get(p))
        .ok_or("Benchtop has no Java download for this kind of computer: install Java 17 or later yourself.")?;
    let folder = paths.java();
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let archive = folder.join(&download.file);
    let name = format!("Java runtime ({})", m.java.version);
    fetch_verified(
        client,
        std::slice::from_ref(&download.url),
        &archive,
        download.size,
        &download.sha256,
        cancel,
        &|got| {
            report(Progress {
                stage: "downloading",
                received: done + got,
                total,
                file: name.clone(),
                message: None,
            })
        },
    )
    .await?;
    report(Progress {
        stage: "unpacking",
        received: done + download.size,
        total,
        file: name.clone(),
        message: None,
    });
    let staging = folder.join(".unpacking");
    let _ = fs::remove_dir_all(&staging);
    let result = unpack_java(&archive, &download.archive, &staging);
    let _ = fs::remove_file(&archive);
    result?;
    let target = folder.join(&m.java.version);
    let _ = fs::remove_dir_all(&target);
    fs::rename(&staging, &target).map_err(|e| e.to_string())?;
    // Older runtimes Benchtop downloaded are no longer needed.
    if let Ok(entries) = fs::read_dir(&folder) {
        for entry in entries.flatten() {
            if entry.path() != target && entry.path().is_dir() {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
    java_in(&target)
        .map(|_| ())
        .ok_or_else(|| "The Java download has no java program in it.".into())
}

/// Adds languages (downloading what they need), and Java when none is found and `java` is set.
pub async fn install(
    paths: &Paths,
    add: &[String],
    java: bool,
    client: &reqwest::Client,
    cancel: &AtomicBool,
    report: &(dyn Fn(Progress) + Sync),
) -> Result<(), String> {
    let m = manifest();
    for code in add {
        if m.language(code).is_none() {
            return Err(format!("LanguageTool has no language \"{code}\" (benchtop languagetool languages lists them)."));
        }
    }
    cancel.store(false, Ordering::SeqCst);
    let config = read_config(paths);
    // Languages installed for an older LanguageTool are downloaded again for this one.
    let mut languages: BTreeSet<String> = read_installed(paths).languages.into_iter().collect();
    languages.extend(add.iter().cloned());
    if languages.is_empty() {
        return Err("Choose a language to install.".into());
    }
    let languages: Vec<String> = languages.into_iter().collect();
    fs::create_dir_all(paths.lib())
        .map_err(|e| format!("Cannot create {}: {e}", paths.lib().display()))?;
    let missing: Vec<&str> = m
        .needed(&m.effective(&languages))
        .into_iter()
        .filter(|file| !present(paths, m, file))
        .collect();
    let need_java = java && find_java(paths, &config).is_err();
    let java_size = if need_java {
        platform()
            .and_then(|p| m.java.downloads.get(p))
            .map_or(0, |d| d.size)
    } else {
        0
    };
    let total = missing.iter().map(|f| m.files[*f].0).sum::<u64>() + java_size;
    let mut done = 0u64;
    let outcome: Result<(), String> = async {
        if need_java {
            install_java(paths, client, cancel, report, done, total).await?;
            done += java_size;
        }
        for file in &missing {
            let (size, sha256) = &m.files[*file];
            let name = local_name(file);
            let shown = file.rsplit('/').next().unwrap_or(file).to_string();
            let start = done;
            fetch_verified(
                client,
                &urls(m, &config, file),
                &paths.lib().join(&name),
                *size,
                sha256,
                cancel,
                &|got| {
                    report(Progress {
                        stage: "downloading",
                        received: start + got,
                        total,
                        file: shown.clone(),
                        message: None,
                    })
                },
            )
            .await?;
            done += size;
        }
        Ok(())
    }
    .await;
    if let Err(error) = outcome {
        let cancelled = error == "cancelled";
        report(Progress {
            stage: if cancelled { "cancelled" } else { "error" },
            received: done,
            total,
            file: String::new(),
            message: Some(if cancelled {
                "Download cancelled.".into()
            } else {
                error.clone()
            }),
        });
        return Err(if cancelled {
            "Download cancelled.".into()
        } else {
            error
        });
    }
    write_json(
        &paths.installed(),
        &Installed {
            version: m.version.clone(),
            languages: languages.clone(),
        },
    )?;
    prune(paths, m, &languages)?;
    report(Progress {
        stage: "done",
        received: total,
        total,
        file: String::new(),
        message: None,
    });
    Ok(())
}

/// Removes languages (and the core with the last of them).
pub fn remove(paths: &Paths, codes: &[String]) -> Result<(), String> {
    let m = manifest();
    let mut installed = read_installed(paths);
    installed.languages.retain(|code| !codes.contains(code));
    installed.version = m.version.clone();
    write_json(&paths.installed(), &installed)?;
    prune(paths, m, &installed.languages)
}

/* -------------------------------------------------------------------- server -- */

/// What a running `benchtop languagetool serve` writes about itself (server.json).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ServerState {
    pub pid: u32,
    pub java_pid: u32,
    pub port: u16,
    pub lan: bool,
    /// Milliseconds since 1970.
    pub started: u64,
    /// window, login or command.
    pub by: String,
    pub version: String,
}

fn read_state(paths: &Paths) -> Option<ServerState> {
    serde_json::from_str(&fs::read_to_string(paths.state()).ok()?).ok()
}

/// Whether LanguageTool answers on this port of this computer (on 127.0.0.1, or ::1 where
/// "localhost" means IPv6).
pub fn healthy(port: u16) -> bool {
    [
        SocketAddr::from(([127, 0, 0, 1], port)),
        SocketAddr::from((std::net::Ipv6Addr::LOCALHOST, port)),
    ]
    .iter()
    .any(answers_languages)
}

fn answers_languages(address: &SocketAddr) -> bool {
    let Ok(mut stream) = TcpStream::connect_timeout(address, Duration::from_millis(800)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    if stream
        .write_all(b"GET /v2/languages HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
        .is_err()
    {
        return false;
    }
    let mut head = [0u8; 16];
    let mut got = 0;
    while got < head.len() {
        match stream.read(&mut head[got..]) {
            Ok(0) | Err(_) => break,
            Ok(n) => got += n,
        }
    }
    let line = String::from_utf8_lossy(&head[..got]);
    line.starts_with("HTTP/1.")
        && line
            .get(8..)
            .is_some_and(|rest| rest.trim_start().starts_with("200"))
}

fn is_ours(state: &ServerState) -> bool {
    DAEMON.owns(state.pid)
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    #[serde(flatten)]
    pub state: ServerState,
    /// It answers (false while LanguageTool is still loading).
    pub ready: bool,
}

/// The server Benchtop runs, if it is running (stale records are removed).
pub fn running(paths: &Paths) -> Option<ServerInfo> {
    let state = read_state(paths)?;
    if healthy(state.port) {
        return Some(ServerInfo { state, ready: true });
    }
    if is_ours(&state) {
        return Some(ServerInfo {
            state,
            ready: false,
        });
    }
    let _ = fs::remove_file(paths.state());
    None
}

/// Java property files are Latin-1 with \uXXXX for anything else, and \ starts an escape.
fn property_value(value: &str) -> String {
    let mut out = String::new();
    for unit in value.encode_utf16() {
        match unit {
            0x5c => out.push_str("\\\\"),
            0x20..=0x7e => out.push(char::from(unit as u8)),
            _ => out.push_str(&format!("\\u{unit:04x}")),
        }
    }
    out
}

/// LanguageTool's server settings file, when any setting needs one.
pub fn properties(config: &Config) -> Option<String> {
    let mut lines = Vec::new();
    if config.max_text_length > 0 {
        lines.push(format!("maxTextLength={}", config.max_text_length));
    }
    if !config.ngrams.is_empty() {
        lines.push(format!("languageModel={}", property_value(&config.ngrams)));
    }
    (!lines.is_empty()).then(|| {
        format!(
            "# LanguageTool server settings, written by Benchtop\n{}\n",
            lines.join("\n")
        )
    })
}

/// Java's arguments for LanguageTool's server.
pub fn java_args(paths: &Paths, config: &Config, properties_file: Option<&Path>) -> Vec<String> {
    let m = manifest();
    let class_path = if config.folder.is_empty() {
        paths.lib().join("*")
    } else {
        Path::new(&config.folder).join("languagetool-server.jar")
    };
    let mut args = vec![
        format!("-Xmx{}m", config.memory_mb),
        "-Dfile.encoding=UTF-8".to_string(),
        "-cp".to_string(),
        class_path.display().to_string(),
        m.main_class.clone(),
        "--port".to_string(),
        config.port.to_string(),
    ];
    if config.lan {
        args.push("--public".into());
    }
    if !config.origins.is_empty() {
        args.push("--allow-origin".into());
        args.push(config.origins.clone());
    }
    if let Some(file) = properties_file {
        args.push("--config".into());
        args.push(file.display().to_string());
    }
    args
}

/// Why the server cannot start, before Java is started.
fn ready_to_serve(paths: &Paths, config: &Config) -> Result<JavaInfo, String> {
    config.check()?;
    if let Some(server) = running(paths) {
        return Err(format!(
            "A LanguageTool server is already running on port {}.",
            server.state.port
        ));
    }
    if config.folder.is_empty() && read_installed(paths).languages.is_empty() {
        return Err(
            "No language is installed yet: install one first (benchtop languagetool install en)."
                .into(),
        );
    }
    if config.folder.is_empty() {
        let m = manifest();
        let installed = read_installed(paths);
        if let Some(file) = m
            .needed(&m.effective(&installed.languages))
            .into_iter()
            .find(|f| !present(paths, m, f))
        {
            return Err(format!(
                "{} is missing: install the languages again.",
                local_name(file)
            ));
        }
    }
    if healthy(config.port) {
        return Err(format!(
            "Another LanguageTool server is already answering on port {}.",
            config.port
        ));
    }
    if !port_free(config.port, config.lan) {
        return Err(format!(
            "Port {} is in use by another program: choose another port.",
            config.port
        ));
    }
    find_java(paths, config)
}

#[cfg(unix)]
static STOP: AtomicBool = AtomicBool::new(false);

#[cfg(unix)]
extern "C" fn on_signal(_: libc::c_int) {
    STOP.store(true, Ordering::SeqCst);
}

/// Runs LanguageTool's server until it stops (or this process is told to stop), keeping
/// server.json up to date. `log` sends the server's output to server.log instead of here.
pub fn serve(paths: &Paths, config: &Config, by: &str, log: bool) -> Result<i32, String> {
    fs::create_dir_all(&paths.base).map_err(|e| e.to_string())?;
    let mut log_file = if log {
        Some(
            fs::File::create(paths.log())
                .map_err(|e| format!("Cannot write {}: {e}", paths.log().display()))?,
        )
    } else {
        None
    };
    let note = |log_file: &mut Option<fs::File>, message: &str| {
        if let Some(file) = log_file.as_mut() {
            let _ = writeln!(file, "benchtop: {message}");
        }
    };
    let java = match ready_to_serve(paths, config) {
        Ok(java) => java,
        Err(message) => {
            note(&mut log_file, &message);
            return Err(message);
        }
    };
    let properties_file = match properties(config) {
        Some(text) => {
            fs::write(paths.properties(), text).map_err(|e| e.to_string())?;
            Some(paths.properties())
        }
        None => None,
    };
    let mut command = background(&java.path);
    command
        .args(java_args(paths, config, properties_file.as_deref()))
        .current_dir(&paths.base)
        .stdin(Stdio::null());
    if let Some(file) = log_file.as_ref() {
        let out = file.try_clone().map_err(|e| e.to_string())?;
        let err = file.try_clone().map_err(|e| e.to_string())?;
        command.stdout(out).stderr(err);
    }
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: prctl is async-signal-safe; Java is stopped if this process dies.
        unsafe {
            command.pre_exec(|| {
                libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM);
                Ok(())
            });
        }
    }
    note(
        &mut log_file,
        &format!(
            "starting LanguageTool {} with Java {} ({})",
            manifest().version,
            java.version,
            java.path
        ),
    );
    let mut child = command
        .spawn()
        .map_err(|e| format!("Could not start Java ({}): {e}", java.path))?;
    let state = ServerState {
        pid: std::process::id(),
        java_pid: child.id(),
        port: config.port,
        lan: config.lan,
        started: now_ms(),
        by: by.to_string(),
        version: manifest().version.clone(),
    };
    write_json(&paths.state(), &state)?;
    #[cfg(unix)]
    // SAFETY: the handler only stores to an atomic.
    unsafe {
        let handler = on_signal as extern "C" fn(libc::c_int) as libc::sighandler_t;
        libc::signal(libc::SIGTERM, handler);
        libc::signal(libc::SIGINT, handler);
        libc::signal(libc::SIGHUP, handler);
    }
    let status = loop {
        #[cfg(unix)]
        if STOP.load(Ordering::SeqCst) {
            // SAFETY: plain kill(2) of our own child.
            unsafe {
                libc::kill(child.id() as libc::pid_t, libc::SIGTERM);
            }
            let asked = Instant::now();
            while matches!(child.try_wait(), Ok(None)) && asked.elapsed() < Duration::from_secs(10)
            {
                std::thread::sleep(Duration::from_millis(100));
            }
            let _ = child.kill();
            break child.wait().ok();
        }
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => std::thread::sleep(Duration::from_millis(200)),
            Err(_) => break None,
        }
    };
    if read_state(paths).is_some_and(|s| s.pid == state.pid) {
        let _ = fs::remove_file(paths.state());
    }
    let code = status.and_then(|s| s.code()).unwrap_or(0);
    note(
        &mut log_file,
        &format!("LanguageTool stopped (exit code {code})"),
    );
    Ok(code)
}

/// Starts `benchtop languagetool serve` as a process of its own, outliving this one.
pub fn spawn_server(paths: &Paths, by: &str) -> Result<Child, String> {
    fs::create_dir_all(&paths.base).map_err(|e| e.to_string())?;
    DAEMON.spawn(by)
}

/// The last lines of server.log.
pub fn log_tail(paths: &Paths, lines: usize) -> String {
    let text = fs::read_to_string(paths.log()).unwrap_or_default();
    let all: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    all[all.len().saturating_sub(lines)..].join("\n")
}

/// Waits until the server answers (LanguageTool takes a few seconds to load).
pub fn wait_until_ready(
    paths: &Paths,
    port: u16,
    mut child: Option<&mut Child>,
) -> Result<(), String> {
    let started = Instant::now();
    loop {
        if healthy(port) {
            return Ok(());
        }
        if let Some(child) = child.as_mut() {
            if let Ok(Some(_)) = child.try_wait() {
                let tail = log_tail(paths, 6);
                return Err(if tail.is_empty() {
                    "The LanguageTool server stopped.".into()
                } else {
                    format!("The LanguageTool server stopped:\n{tail}")
                });
            }
        }
        if started.elapsed() > Duration::from_secs(180) {
            return Err(format!(
                "LanguageTool did not answer within 3 minutes; see {}.",
                paths.log().display()
            ));
        }
        std::thread::sleep(Duration::from_millis(300));
    }
}

/// Stops the server Benchtop runs; false when none was running.
pub fn stop(paths: &Paths) -> Result<bool, String> {
    let Some(state) = read_state(paths) else {
        return Ok(false);
    };
    if !is_ours(&state) {
        let _ = fs::remove_file(paths.state());
        return Ok(false);
    }
    terminate(state.pid, Some(state.java_pid));
    let asked = Instant::now();
    while healthy(state.port) && asked.elapsed() < Duration::from_secs(10) {
        std::thread::sleep(Duration::from_millis(200));
    }
    let _ = fs::remove_file(paths.state());
    Ok(true)
}

/* ----------------------------------------------------------------- autostart -- */

const DAEMON: Daemon = Daemon {
    slug: "languagetool",
    title: "Benchtop LanguageTool",
    comment: "Grammar, style and spelling server for this computer and the local network",
    args: &["languagetool", "serve"],
};

pub fn autostart_enabled() -> bool {
    DAEMON.autostart_enabled()
}

/// Starts the server when you log in (or stops doing so).
pub fn set_autostart(paths: &Paths, on: bool) -> Result<(), String> {
    DAEMON.set_autostart(&paths.log(), on)
}

/* -------------------------------------------------------------------- status -- */

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LanguageInfo {
    pub code: String,
    pub name: String,
    /// (code, name) of each variant, such as ("en-GB", "English (GB)").
    pub variants: Vec<(String, String)>,
    /// Bytes its own files take (the core comes on top, once).
    pub size: u64,
    /// Chosen, or installed because LanguageTool needs it.
    pub installed: bool,
    /// Chosen by you (and so removable).
    pub chosen: bool,
    /// Installed with any language because LanguageTool needs it.
    pub required: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub version: String,
    pub languages: Vec<LanguageInfo>,
    /// The core and the required languages: what the first language brings with it.
    pub core_size: u64,
    pub installed: Vec<String>,
    pub java: Option<JavaInfo>,
    pub java_problem: Option<String>,
    /// The size of the Java runtime Benchtop can download for this computer, if it has one.
    pub java_download: Option<u64>,
    pub java_name: String,
    pub java_licence: String,
    pub server: Option<ServerInfo>,
    /// Bytes still to download for the languages installed (after Benchtop moves to a newer
    /// LanguageTool, say).
    pub missing: u64,
    /// Another program answers LanguageTool requests on the configured port.
    pub other_server: bool,
    pub config: Config,
    pub autostart: bool,
    pub lan_address: Option<String>,
    pub folder: String,
    pub log: String,
}

pub fn status(paths: &Paths, java: Result<JavaInfo, String>) -> Status {
    let m = manifest();
    let installed = read_installed(paths);
    let config = read_config(paths);
    let server = running(paths);
    let missing: u64 = if installed.languages.is_empty() {
        0
    } else {
        m.needed(&m.effective(&installed.languages))
            .into_iter()
            .filter(|f| !present(paths, m, f))
            .map(|f| m.files[f].0)
            .sum()
    };
    Status {
        version: m.version.clone(),
        languages: m
            .languages
            .iter()
            .map(|l| LanguageInfo {
                code: l.code.clone(),
                name: l.name.clone(),
                variants: l
                    .variants
                    .iter()
                    .map(|v| {
                        (
                            v.clone(),
                            l.variant_names.get(v).cloned().unwrap_or_else(|| v.clone()),
                        )
                    })
                    .collect(),
                size: m.size(&l.files),
                installed: installed.languages.contains(&l.code)
                    || (!installed.languages.is_empty() && m.required.contains(&l.code)),
                chosen: installed.languages.contains(&l.code),
                required: m.required.contains(&l.code),
            })
            .collect(),
        core_size: m.size(&m.core)
            + m.required
                .iter()
                .filter_map(|c| m.language(c))
                .map(|l| m.size(&l.files))
                .sum::<u64>(),
        installed: installed.languages,
        java_problem: java.as_ref().err().cloned(),
        java: java.ok(),
        java_download: platform()
            .and_then(|p| m.java.downloads.get(p))
            .map(|d| d.size),
        java_licence: m.java.licence.clone(),
        java_name: format!(
            "Eclipse Temurin {}",
            m.java.version.trim_start_matches("jdk-")
        ),
        missing,
        other_server: server.is_none() && healthy(config.port),
        server,
        autostart: autostart_enabled(),
        lan_address: crate::serve::lan_address().map(|ip| ip.to_string()),
        folder: paths.base.display().to_string(),
        log: log_tail(paths, 8),
        config,
    }
}

/* ------------------------------------------------------------ checking text -- */

/// `http://host:port`, from what someone typed ("localhost:8081", "http://pc:8081/v2/").
pub fn server_base(server: &str) -> Result<String, String> {
    let text = server.trim();
    let text = if text.contains("://") {
        text.to_string()
    } else {
        format!("http://{text}")
    };
    let mut url =
        reqwest::Url::parse(&text).map_err(|_| format!("\"{server}\" is not a server address."))?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err(format!(
            "\"{server}\" is not an http:// or https:// address."
        ));
    }
    let path = url
        .path()
        .trim_end_matches('/')
        .trim_end_matches("/v2")
        .to_string();
    url.set_path(&path);
    url.set_query(None);
    Ok(url.as_str().trim_end_matches('/').to_string())
}

async fn ask(server: &str, path: &str, body: Option<String>) -> Result<Value, String> {
    crate::net::ensure_crypto_provider();
    let base = server_base(server)?;
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("{base}/v2/{path}");
    let request = match body {
        Some(body) => client
            .post(&url)
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(body),
        None => client.get(&url),
    };
    let response = request
        .send()
        .await
        .map_err(|e| format!("No LanguageTool server answered at {base} ({e}). Is it running?"))?;
    let status = response.status();
    let text = response.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let reason = text
            .lines()
            .next()
            .unwrap_or("")
            .chars()
            .take(300)
            .collect::<String>();
        return Err(format!(
            "LanguageTool answered HTTP {}: {reason}",
            status.as_u16()
        ));
    }
    serde_json::from_str(&text)
        .map_err(|_| format!("{base} did not answer like a LanguageTool server."))
}

/// Checks text with a LanguageTool server (`params` are LanguageTool's /v2/check fields).
pub async fn check_text(server: &str, params: &BTreeMap<String, String>) -> Result<Value, String> {
    let body = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(params)
        .finish();
    ask(server, "check", Some(body)).await
}

pub async fn server_languages(server: &str) -> Result<Value, String> {
    ask(server, "languages", None).await
}

/* ------------------------------------------------------------ the window ------ */

#[derive(Default)]
pub struct LtState {
    cancel: Arc<AtomicBool>,
    /// A server process this window started, reaped when it stops.
    child: Mutex<Option<Child>>,
    java: Mutex<Option<Result<JavaInfo, String>>>,
}

fn paths() -> Paths {
    Paths::new(base_dir())
}

fn java_for(state: &LtState, refresh: bool) -> Result<JavaInfo, String> {
    let mut cached = state.java.lock().expect("java");
    if refresh || cached.is_none() {
        *cached = Some(find_java(&paths(), &read_config(&paths())));
    }
    cached.clone().expect("java")
}

fn reap(state: &LtState) {
    if let Ok(mut child) = state.child.lock() {
        if let Some(c) = child.as_mut() {
            if !matches!(c.try_wait(), Ok(None)) {
                *child = None;
            }
        }
    }
}

#[tauri::command(async)]
pub fn lt_status(refresh: bool, state: State<'_, LtState>) -> Status {
    reap(&state);
    status(&paths(), java_for(&state, refresh))
}

#[tauri::command(async)]
pub fn lt_configure(config: Config, state: State<'_, LtState>) -> Result<Status, String> {
    write_config(&paths(), &config)?;
    Ok(status(&paths(), java_for(&state, true)))
}

fn start_blocking(app: &AppHandle, by: &str) -> Result<(), String> {
    let paths = paths();
    let config = read_config(&paths);
    ready_to_serve(&paths, &config)?;
    let mut child = spawn_server(&paths, by)?;
    let result = wait_until_ready(&paths, config.port, Some(&mut child));
    if let Some(state) = app.try_state::<LtState>() {
        *state.child.lock().expect("child") = Some(child);
    }
    result
}

/// Stops the server for a change to its files, and says how to start it again.
fn pause(paths: &Paths) -> Result<Option<String>, String> {
    let by = running(paths).map(|s| s.state.by);
    if by.is_some() {
        stop(paths)?;
    }
    Ok(by)
}

fn resume(app: &AppHandle, by: Option<String>) -> Result<(), String> {
    match by {
        Some(by) => start_blocking(app, &by),
        None => Ok(()),
    }
}

#[tauri::command]
pub async fn lt_install(
    app: AppHandle,
    languages: Vec<String>,
    java: bool,
    state: State<'_, LtState>,
) -> Result<Status, String> {
    let paths = paths();
    let client = crate::ai::download_client()?;
    let cancel = state.cancel.clone();
    let report = |progress: Progress| {
        let _ = app.emit(EVENT, progress);
    };
    let restart = {
        let p = paths.clone();
        tauri::async_runtime::spawn_blocking(move || pause(&p))
            .await
            .map_err(|e| e.to_string())??
    };
    let result = install(&paths, &languages, java, &client, &cancel, &report).await;
    let app2 = app.clone();
    let resumed = tauri::async_runtime::spawn_blocking(move || resume(&app2, restart))
        .await
        .map_err(|e| e.to_string())?;
    result?;
    resumed?;
    Ok(status(&paths, java_for(&state, true)))
}

#[tauri::command]
pub fn lt_cancel(state: State<'_, LtState>) {
    state.cancel.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub async fn lt_remove(
    app: AppHandle,
    languages: Vec<String>,
    state: State<'_, LtState>,
) -> Result<Status, String> {
    let paths = paths();
    let p = paths.clone();
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let restart = pause(&p)?;
        remove(&p, &languages)?;
        let left = !read_installed(&p).languages.is_empty() || !read_config(&p).folder.is_empty();
        resume(&app2, if left { restart } else { None })
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(status(&paths, java_for(&state, false)))
}

#[tauri::command]
pub async fn lt_start(app: AppHandle, state: State<'_, LtState>) -> Result<Status, String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || start_blocking(&app2, "window"))
        .await
        .map_err(|e| e.to_string())??;
    Ok(status(&paths(), java_for(&state, false)))
}

#[tauri::command]
pub async fn lt_stop(state: State<'_, LtState>) -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(|| stop(&paths()))
        .await
        .map_err(|e| e.to_string())??;
    reap(&state);
    Ok(status(&paths(), java_for(&state, false)))
}

#[tauri::command(async)]
pub fn lt_autostart(on: bool, state: State<'_, LtState>) -> Result<Status, String> {
    set_autostart(&paths(), on)?;
    Ok(status(&paths(), java_for(&state, false)))
}

#[tauri::command]
pub async fn lt_check(server: String, params: BTreeMap<String, String>) -> Result<Value, String> {
    check_text(&server, &params).await
}

#[tauri::command]
pub async fn lt_languages(server: String) -> Result<Value, String> {
    server_languages(&server).await
}

/// Stops a server the window started when Benchtop closes, if asked to.
pub fn shutdown<R: tauri::Runtime>(_app: &AppHandle<R>) {
    let paths = paths();
    if read_config(&paths).stop_on_exit && read_state(&paths).is_some_and(|s| s.by == "window") {
        let _ = stop(&paths);
    }
}

/* -------------------------------------------------------------- command line -- */

pub const USAGE: &str = "  benchtop languagetool status            the server, Java and the languages installed
  benchtop languagetool languages         every language, with its download size
  benchtop languagetool install CODE...   download languages (en de fr ...), and Java if none is found;
                                          with no CODE, bring the installed ones up to date
  benchtop languagetool remove CODE...    remove languages
  benchtop languagetool serve [--port N] [--lan] [--memory MB] [--origin ORIGIN]
                                          run the server here until Ctrl+C
  benchtop languagetool start | stop      run the server in the background, or stop it
  benchtop languagetool autostart on|off  start the server when you log in
  benchtop languagetool check [FILE] [--lang CODE] [--server URL]
                                          check a text file (or standard input)";

fn mb(bytes: u64) -> String {
    format!("{:.1} MB", bytes as f64 / 1e6)
}

fn print_status(paths: &Paths) {
    let s = status(paths, find_java(paths, &read_config(paths)));
    println!("LanguageTool {}", s.version);
    match &s.java {
        Some(java) => println!("Java {} ({}): {}", java.version, java.source, java.path),
        None => println!("Java: {}", s.java_problem.unwrap_or_default()),
    }
    if s.config.folder.is_empty() {
        println!(
            "Languages: {}",
            if s.installed.is_empty() {
                "none (benchtop languagetool install en)".to_string()
            } else {
                s.installed.join(" ")
            }
        );
    } else {
        println!("LanguageTool from {}", s.config.folder);
    }
    match &s.server {
        Some(server) => {
            println!(
                "Server: {} on port {} ({}), started by the {}",
                if server.ready { "running" } else { "starting" },
                server.state.port,
                if server.state.lan {
                    "this computer and the local network"
                } else {
                    "this computer only"
                },
                server.state.by
            );
            println!("  http://localhost:{}/v2", server.state.port);
            if server.state.lan {
                if let Some(ip) = &s.lan_address {
                    println!("  http://{ip}:{}/v2", server.state.port);
                }
            }
        }
        None if s.other_server => {
            println!("Server: another program answers on port {}", s.config.port)
        }
        None => println!("Server: stopped"),
    }
    println!("Start at login: {}", if s.autostart { "on" } else { "off" });
    println!("Folder: {}", s.folder);
}

fn flag_value(args: &[String], name: &str) -> Result<Option<String>, String> {
    match args.iter().position(|a| a == name) {
        Some(i) => args
            .get(i + 1)
            .cloned()
            .map(Some)
            .ok_or(format!("{name} needs a value")),
        None => Ok(None),
    }
}

/// Line and column (from 1) of an offset in UTF-16 units, as LanguageTool counts.
pub fn line_column(text: &str, offset: usize) -> (usize, usize) {
    let units: Vec<u16> = text.encode_utf16().take(offset).collect();
    let prefix = String::from_utf16_lossy(&units);
    let line = prefix.matches('\n').count() + 1;
    let column = prefix.rsplit('\n').next().map_or(0, |l| l.chars().count()) + 1;
    (line, column)
}

fn runtime() -> Result<tokio::runtime::Runtime, String> {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())
}

pub fn cli(args: &[String]) -> Result<(), String> {
    let paths = paths();
    let rest: Vec<String> = args.iter().skip(1).cloned().collect();
    match args.first().map(String::as_str) {
        Some("help" | "--help" | "-h") => {
            println!("Benchtop's LanguageTool server\n\n{USAGE}");
            Ok(())
        }
        None | Some("status") => {
            print_status(&paths);
            Ok(())
        }
        Some("languages") => {
            let m = manifest();
            let installed = read_installed(&paths).languages;
            let base = m.size(&m.core)
                + m.required
                    .iter()
                    .filter_map(|c| m.language(c))
                    .map(|l| m.size(&l.files))
                    .sum::<u64>();
            println!(
                "LanguageTool {}: {} once (the core with {}, which it needs), then each language:",
                m.version,
                mb(base),
                m.required.join(" ")
            );
            for l in &m.languages {
                println!(
                    "  {:<4} {:<14} {:>9}  {}{}",
                    l.code,
                    l.name,
                    mb(m.size(&l.files)),
                    l.variants.join(" "),
                    if installed.contains(&l.code) {
                        "  (installed)"
                    } else {
                        ""
                    }
                );
            }
            Ok(())
        }
        Some("install") => {
            let codes: Vec<String> = rest
                .iter()
                .filter(|a| !a.starts_with("--"))
                .cloned()
                .collect();
            if codes.is_empty() && read_installed(&paths).languages.is_empty() {
                return Err(
                    "name the languages to install, such as: benchtop languagetool install en de"
                        .into(),
                );
            }
            let java = !rest.iter().any(|a| a == "--no-java");
            let restart = pause(&paths)?;
            let client = crate::ai::download_client()?;
            let cancel = AtomicBool::new(false);
            let last = Mutex::new((Instant::now(), String::new()));
            let report = |p: Progress| {
                let mut last = last.lock().expect("progress");
                if p.stage == "downloading"
                    && last.0.elapsed() < Duration::from_millis(700)
                    && last.1 == p.file
                {
                    return;
                }
                *last = (Instant::now(), p.file.clone());
                if p.total > 0 && !p.file.is_empty() {
                    eprintln!(
                        "{:>3}%  {}  {}",
                        p.received * 100 / p.total,
                        p.stage,
                        p.file
                    );
                }
            };
            let result =
                runtime()?.block_on(install(&paths, &codes, java, &client, &cancel, &report));
            if let Some(by) = restart {
                let mut child = spawn_server(&paths, &by)?;
                wait_until_ready(&paths, read_config(&paths).port, Some(&mut child))?;
            }
            result?;
            println!("Installed: {}", read_installed(&paths).languages.join(" "));
            Ok(())
        }
        Some("remove") => {
            let restart = pause(&paths)?;
            remove(&paths, &rest)?;
            if let Some(by) = restart.filter(|_| !read_installed(&paths).languages.is_empty()) {
                let mut child = spawn_server(&paths, &by)?;
                wait_until_ready(&paths, read_config(&paths).port, Some(&mut child))?;
            }
            println!("Installed: {}", read_installed(&paths).languages.join(" "));
            Ok(())
        }
        Some("serve") => {
            let mut config = read_config(&paths);
            if let Some(port) = flag_value(&rest, "--port")? {
                config.port = port
                    .parse()
                    .map_err(|_| format!("--port {port}: not a port number"))?;
            }
            if let Some(memory) = flag_value(&rest, "--memory")? {
                config.memory_mb = memory
                    .parse()
                    .map_err(|_| format!("--memory {memory}: give megabytes, such as 1024"))?;
            }
            if let Some(origin) = flag_value(&rest, "--origin")? {
                config.origins = origin;
            }
            if rest.iter().any(|a| a == "--lan") {
                config.lan = true;
            }
            let by = flag_value(&rest, "--by")?.unwrap_or_else(|| "command".into());
            let log = rest.iter().any(|a| a == "--log");
            if !log {
                eprintln!(
                    "LanguageTool server on http://localhost:{}/v2{} (Ctrl+C stops it)",
                    config.port,
                    if config.lan {
                        ", open to the local network"
                    } else {
                        ""
                    }
                );
            }
            let code = serve(&paths, &config, &by, log)?;
            if code == 0 || code == 143 || code == 130 {
                Ok(())
            } else {
                Err(format!("LanguageTool stopped with exit code {code}"))
            }
        }
        Some("start") => {
            let config = read_config(&paths);
            ready_to_serve(&paths, &config)?;
            let mut child = spawn_server(&paths, "command")?;
            wait_until_ready(&paths, config.port, Some(&mut child))?;
            println!(
                "LanguageTool server running: http://localhost:{}/v2",
                config.port
            );
            Ok(())
        }
        Some("stop") => {
            println!(
                "{}",
                if stop(&paths)? {
                    "Stopped."
                } else {
                    "No server was running."
                }
            );
            Ok(())
        }
        Some("autostart") => match rest.first().map(String::as_str) {
            Some("on") => set_autostart(&paths, true)
                .map(|()| println!("The server will start when you log in.")),
            Some("off") => set_autostart(&paths, false)
                .map(|()| println!("The server will not start at login.")),
            _ => Err("say on or off: benchtop languagetool autostart on".into()),
        },
        Some("check") => {
            let server = flag_value(&rest, "--server")?
                .unwrap_or_else(|| format!("localhost:{}", read_config(&paths).port));
            let language = flag_value(&rest, "--lang")?.unwrap_or_else(|| "auto".into());
            let mut skip = false;
            let file = rest.iter().find(|a| {
                if skip {
                    skip = false;
                    return false;
                }
                if *a == "--server" || *a == "--lang" {
                    skip = true;
                    return false;
                }
                !a.starts_with("--")
            });
            let text = match file.map(String::as_str) {
                None | Some("-") => {
                    let mut text = String::new();
                    std::io::stdin()
                        .read_to_string(&mut text)
                        .map_err(|e| e.to_string())?;
                    text
                }
                Some(path) => fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?,
            };
            let params = BTreeMap::from([
                ("text".to_string(), text.clone()),
                ("language".to_string(), language),
            ]);
            let answer = runtime()?.block_on(check_text(&server, &params))?;
            let matches = answer["matches"].as_array().cloned().unwrap_or_default();
            for found in &matches {
                let offset = found["offset"].as_u64().unwrap_or(0) as usize;
                let (line, column) = line_column(&text, offset);
                let fixes: Vec<&str> = found["replacements"]
                    .as_array()
                    .map(|r| {
                        r.iter()
                            .take(3)
                            .filter_map(|x| x["value"].as_str())
                            .collect()
                    })
                    .unwrap_or_default();
                println!(
                    "{line}:{column}: {} [{}]{}",
                    found["message"].as_str().unwrap_or(""),
                    found["rule"]["id"].as_str().unwrap_or(""),
                    if fixes.is_empty() {
                        String::new()
                    } else {
                        format!(" -> {}", fixes.join(", "))
                    }
                );
            }
            eprintln!(
                "{} issue{} ({})",
                matches.len(),
                if matches.len() == 1 { "" } else { "s" },
                answer["language"]["name"].as_str().unwrap_or("?")
            );
            Ok(())
        }
        Some(other) => Err(format!(
            "unknown languagetool command \"{other}\"; try benchtop --help"
        )),
    }
}

#[cfg(test)]
mod tests;
