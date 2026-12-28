//! The Benchtop server: what the studios publish, for this computer or the local network.
//!
//! - RSS Studio's feeds (feeds.rs): fetched, filtered and joined here, so any reader can use them.
//! - Sites: folders of files a studio made (a form, a library catalogue, podcast episodes), each
//!   with an optional inbox that keeps what visitors send (answers, reservations).
//!
//! It runs as `benchtop server serve`, a process of its own, so it keeps answering after the
//! window closes and can start at login. The window and the server share a folder: the window
//! writes recipes and sites there and reads the inboxes; the server notices changes by itself.

pub mod feeds;

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Child;
#[cfg(unix)]
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use bytes::Bytes;
use http_body_util::{BodyExt, Limited};
use hyper::body::Incoming;
use hyper::header;
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};

use crate::daemon::{now_ms, port_free, terminate, Daemon};
use crate::files::PickedFiles;
use crate::serve::{full, safe_join, send_file, Body};
use feeds::{Built, Recipe};

pub const DEFAULT_PORT: u16 = 8090;

const DAEMON: Daemon = Daemon {
    slug: "server",
    title: "Benchtop Server",
    comment:
        "Feeds, forms and catalogues made with Benchtop, for this computer and the local network",
    args: &["server", "serve"],
};

/* --------------------------------------------------------------------- files -- */

#[derive(Clone, Debug)]
pub struct Paths {
    pub base: PathBuf,
}

/// The server's folder: the same for the window, the command line and the server.
pub fn base_dir() -> PathBuf {
    dirs::data_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join(crate::cli::IDENTIFIER)
        .join("server")
}

impl Paths {
    pub fn new(base: PathBuf) -> Self {
        Paths { base }
    }
    fn config(&self) -> PathBuf {
        self.base.join("config.json")
    }
    fn state(&self) -> PathBuf {
        self.base.join("server.json")
    }
    pub fn log(&self) -> PathBuf {
        self.base.join("server.log")
    }
    fn recipes(&self) -> PathBuf {
        self.base.join("feeds.json")
    }
    fn built(&self, slug: &str) -> PathBuf {
        self.base.join("cache").join(format!("{slug}.json"))
    }
    fn written(&self, slug: &str, kind: &str) -> PathBuf {
        self.base.join("written").join(format!("{slug}.{kind}"))
    }
    fn site(&self, slug: &str) -> PathBuf {
        self.base.join("sites").join(slug)
    }
    fn inbox(&self, slug: &str) -> PathBuf {
        self.site(slug).join("inbox")
    }
}

fn read_json<T: for<'a> Deserialize<'a>>(path: &Path) -> Option<T> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

/// Writes a file whole or not at all: a reader never sees half of it.
fn write_whole(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Cannot create {}: {e}", parent.display()))?;
    }
    let partial = path.with_extension(format!("tmp{}", std::process::id()));
    fs::write(&partial, bytes).map_err(|e| format!("Cannot write {}: {e}", partial.display()))?;
    fs::rename(&partial, path).map_err(|e| format!("Cannot write {}: {e}", path.display()))
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    write_whole(
        path,
        &serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?,
    )
}

/// Names used in addresses and folder names: small letters, digits and hyphens.
pub fn good_slug(slug: &str) -> bool {
    !slug.is_empty()
        && slug.len() <= 80
        && !slug.starts_with('-')
        && slug
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn random_id() -> String {
    let mut bytes = [0u8; 12];
    let _ = getrandom::fill(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub port: u16,
    /// Answer other computers and phones on the local network too.
    pub lan: bool,
    /// Shown on the server's front page.
    pub title: String,
    /// Stop a server started from the window when Benchtop closes.
    pub stop_on_exit: bool,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            port: DEFAULT_PORT,
            lan: false,
            title: "Benchtop".into(),
            stop_on_exit: false,
        }
    }
}

impl Config {
    fn check(&self) -> Result<(), String> {
        if self.port < 1024 {
            return Err("Choose a port from 1024 to 65535.".into());
        }
        Ok(())
    }
}

fn read_config(paths: &Paths) -> Config {
    read_json(&paths.config()).unwrap_or_default()
}

/// A folder of files a studio published, and how its inbox takes what visitors send.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Site {
    pub slug: String,
    /// form, catalogue or files.
    pub kind: String,
    pub title: String,
    pub description: String,
    /// Shown on the server's front page.
    pub listed: bool,
    /// Visitors can send something (answers, reservations).
    pub inbox: bool,
    /// The inbox takes nothing new while this is off.
    pub open: bool,
    /// Milliseconds since 1970; 0 for no limit.
    pub opens: u64,
    pub closes: u64,
    /// The most entries the inbox takes; 0 for no limit.
    pub limit: u32,
    /// A code visitors must give, or "".
    pub code: String,
    /// The largest entry, with its files.
    pub max_mb: u32,
    /// When it was published.
    pub at: u64,
}

fn read_site(paths: &Paths, slug: &str) -> Option<Site> {
    if !good_slug(slug) {
        return None;
    }
    read_json(&paths.site(slug).join("site.json"))
}

fn sites(paths: &Paths) -> Vec<Site> {
    let mut all: Vec<Site> = fs::read_dir(paths.base.join("sites"))
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|e| read_site(paths, &e.file_name().to_string_lossy()))
                .collect()
        })
        .unwrap_or_default();
    all.sort_by_key(|s| s.title.to_lowercase());
    all
}

fn read_recipes(paths: &Paths) -> Vec<Recipe> {
    read_json(&paths.recipes()).unwrap_or_default()
}

/* --------------------------------------------------------------------- inbox -- */

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Entry {
    pub id: String,
    /// Milliseconds since 1970.
    pub received: u64,
    /// What the page gave to recognise a repeat (a phone sending again after losing the network).
    pub token: String,
    pub data: Value,
    pub files: Vec<EntryFile>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct EntryFile {
    pub field: String,
    pub name: String,
    pub kind: String,
    pub size: u64,
}

fn read_entries(paths: &Paths, slug: &str) -> Vec<Entry> {
    let Ok(text) = fs::read_to_string(paths.inbox(slug).join("entries.jsonl")) else {
        return Vec::new();
    };
    text.lines()
        .filter_map(|line| serde_json::from_str(line).ok())
        .collect()
}

fn refuse_entry(
    site: &Site,
    count: usize,
    now: u64,
    code: &str,
) -> Option<(StatusCode, &'static str)> {
    if !site.inbox {
        return Some((
            StatusCode::METHOD_NOT_ALLOWED,
            "This page takes no answers.",
        ));
    }
    if !site.open || (site.closes > 0 && now > site.closes) {
        return Some((StatusCode::GONE, "This is closed now."));
    }
    if site.opens > 0 && now < site.opens {
        return Some((StatusCode::FORBIDDEN, "This is not open yet."));
    }
    if site.limit > 0 && count >= site.limit as usize {
        return Some((StatusCode::GONE, "This has all the answers it can take."));
    }
    if !site.code.is_empty() && site.code.trim() != code.trim() {
        return Some((StatusCode::UNAUTHORIZED, "The code is not right."));
    }
    None
}

/// Keeps what a visitor sent: the entry in entries.jsonl, its files beside it.
fn keep_entry(
    paths: &Paths,
    site: &Site,
    body: Value,
    now: u64,
) -> Result<Entry, (StatusCode, String)> {
    use base64::Engine as _;
    let bad = |text: &str| (StatusCode::BAD_REQUEST, text.to_string());
    let entries = read_entries(paths, &site.slug);
    let token: String = body["token"]
        .as_str()
        .unwrap_or_default()
        .chars()
        .take(80)
        .collect();
    if !token.is_empty() {
        if let Some(same) = entries.iter().find(|e| e.token == token) {
            return Ok(same.clone());
        }
    }
    if let Some((status, why)) = refuse_entry(
        site,
        entries.len(),
        now,
        body["code"].as_str().unwrap_or_default(),
    ) {
        return Err((status, why.to_string()));
    }
    if !body["data"].is_object() {
        return Err(bad("There is nothing in it."));
    }
    let id = random_id();
    let folder = paths.inbox(&site.slug);
    let trouble = |e: std::io::Error| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("It could not be saved: {e}"),
        )
    };
    let mut files = Vec::new();
    for (n, file) in body["files"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .take(30)
        .enumerate()
    {
        let data = file["data"].as_str().unwrap_or_default();
        let data = data.split_once("base64,").map_or(data, |(_, d)| d);
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data)
            .map_err(|_| bad("A file did not arrive whole."))?;
        let place = folder.join("files").join(&id);
        fs::create_dir_all(&place).map_err(trouble)?;
        fs::write(place.join(n.to_string()), &bytes).map_err(trouble)?;
        let text = |key: &str, most: usize| {
            file[key]
                .as_str()
                .unwrap_or_default()
                .chars()
                .take(most)
                .collect::<String>()
        };
        files.push(EntryFile {
            field: text("field", 100),
            name: text("name", 200),
            kind: text("type", 100),
            size: bytes.len() as u64,
        });
    }
    let entry = Entry {
        id,
        received: now,
        token,
        data: body["data"].clone(),
        files,
    };
    fs::create_dir_all(&folder).map_err(trouble)?;
    let mut line = serde_json::to_vec(&entry).map_err(|e| bad(&e.to_string()))?;
    line.push(b'\n');
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(folder.join("entries.jsonl"))
        .map_err(trouble)?;
    file.write_all(&line).map_err(trouble)?;
    file.sync_data().map_err(trouble)?;
    Ok(entry)
}

/* -------------------------------------------------------------------- server -- */

/// What a running `benchtop server serve` writes about itself (server.json).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ServerState {
    pub pid: u32,
    pub port: u16,
    pub lan: bool,
    pub started: u64,
    /// window, login or command.
    pub by: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    #[serde(flatten)]
    pub state: ServerState,
    pub ready: bool,
}

/// Whether the Benchtop server answers on this port of this computer.
pub fn healthy(port: u16) -> bool {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&address, Duration::from_millis(500)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    if stream
        .write_all(b"GET /benchtop.json HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
        .is_err()
    {
        return false;
    }
    let mut answer = Vec::new();
    let _ = stream.take(4096).read_to_end(&mut answer);
    let answer = String::from_utf8_lossy(&answer);
    answer.starts_with("HTTP/1.1 200") && answer.contains("\"benchtop\"")
}

/// The server, if it runs (a stale record is removed).
pub fn running(paths: &Paths) -> Option<ServerInfo> {
    let state: ServerState = read_json(&paths.state())?;
    if healthy(state.port) {
        return Some(ServerInfo { state, ready: true });
    }
    if DAEMON.owns(state.pid) {
        return Some(ServerInfo {
            state,
            ready: false,
        });
    }
    let _ = fs::remove_file(paths.state());
    None
}

pub fn stop(paths: &Paths) -> Result<bool, String> {
    let Some(state) = read_json::<ServerState>(&paths.state()) else {
        return Ok(false);
    };
    let ours = DAEMON.owns(state.pid);
    if ours {
        terminate(state.pid, None);
    }
    let _ = fs::remove_file(paths.state());
    Ok(ours)
}

fn log_tail(paths: &Paths, lines: usize) -> String {
    let text = fs::read_to_string(paths.log()).unwrap_or_default();
    let all: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    all[all.len().saturating_sub(lines)..].join("\n")
}

struct Cached {
    built: Arc<Built>,
    /// When the file it was read from (or written to) changed.
    seen: Option<SystemTime>,
}

struct Hub {
    paths: Paths,
    config: Config,
    client: reqwest::Client,
    built: Mutex<HashMap<String, Cached>>,
    /// Recipes being made now, and when each failed last.
    busy: Mutex<HashSet<String>>,
    failed: Mutex<HashMap<String, u64>>,
    inbox: Mutex<()>,
    posts: Mutex<HashMap<IpAddr, (Instant, u32)>>,
    log: Option<Mutex<fs::File>>,
}

fn changed(path: &Path) -> Option<SystemTime> {
    fs::metadata(path).and_then(|m| m.modified()).ok()
}

impl Hub {
    fn note(&self, text: &str) {
        match &self.log {
            Some(file) => {
                let _ = writeln!(
                    file.lock().expect("log"),
                    "{} {text}",
                    feeds::iso(now_ms() as i64)
                );
            }
            None => eprintln!("{text}"),
        }
    }

    /// A feed's last result, from memory or the file the window or an earlier run wrote.
    fn last(&self, slug: &str) -> Option<Arc<Built>> {
        let path = self.paths.built(slug);
        let seen = changed(&path)?;
        let mut built = self.built.lock().expect("built");
        if let Some(have) = built.get(slug).filter(|c| c.seen == Some(seen)) {
            return Some(have.built.clone());
        }
        let fresh: Arc<Built> = Arc::new(read_json(&path)?);
        built.insert(
            slug.to_string(),
            Cached {
                built: fresh.clone(),
                seen: Some(seen),
            },
        );
        Some(fresh)
    }

    fn due(&self, recipe: &Recipe, now: u64) -> bool {
        let every = u64::from(recipe.every.max(5)) * 60_000;
        let tried = self
            .failed
            .lock()
            .expect("failed")
            .get(&recipe.slug)
            .copied()
            .unwrap_or(0);
        if tried > 0 && now < tried + every.min(600_000) {
            return false;
        }
        self.last(&recipe.slug)
            .map_or(true, |b| now >= b.at + every)
    }

    async fn refresh(self: &Arc<Self>, recipe: &Recipe) {
        if !self.busy.lock().expect("busy").insert(recipe.slug.clone()) {
            return;
        }
        let before = self.last(&recipe.slug);
        let now = now_ms();
        match feeds::build(&self.client, recipe, before.as_deref(), now).await {
            Ok(built) => {
                if !built.problems.is_empty() {
                    self.note(&format!("{}: {}", recipe.slug, built.problems.join("; ")));
                }
                self.failed.lock().expect("failed").remove(&recipe.slug);
                if let Err(e) = write_json(&self.paths.built(&recipe.slug), &built) {
                    self.note(&e);
                }
            }
            Err(e) => {
                self.failed
                    .lock()
                    .expect("failed")
                    .insert(recipe.slug.clone(), now);
                self.note(&format!("{}: {e}", recipe.slug));
            }
        }
        self.busy.lock().expect("busy").remove(&recipe.slug);
    }

    /// Whether this address has sent more than a person would in a minute.
    fn too_many(&self, from: IpAddr) -> bool {
        let mut posts = self.posts.lock().expect("posts");
        if posts.len() > 5000 {
            posts.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(60));
        }
        let entry = posts.entry(from).or_insert((Instant::now(), 0));
        if entry.0.elapsed() > Duration::from_secs(60) {
            *entry = (Instant::now(), 0);
        }
        entry.1 += 1;
        entry.1 > 60
    }
}

fn reply(status: StatusCode, kind: &str, body: impl Into<Bytes>) -> Response<Body> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, kind)
        .header("X-Content-Type-Options", "nosniff")
        .header(header::REFERRER_POLICY, "no-referrer")
        .body(full(body))
        .unwrap_or_default()
}

fn say(status: StatusCode, text: &str) -> Response<Body> {
    reply(
        status,
        "application/json",
        json!({"ok": status.is_success(), "message": text}).to_string(),
    )
}

const STYLE: &str = "body{font:16px/1.5 system-ui,sans-serif;max-width:720px;margin:0 auto;padding:32px 20px;color:#1f2328;background:#fff}h1{font-size:26px;margin:0 0 20px}h2{font-size:17px;margin:28px 0 8px}ul{list-style:none;padding:0;margin:0}li{padding:10px 0;border-top:1px solid #d1d9e0}a{color:#0969da}small{color:#59636e;display:block}@media(prefers-color-scheme:dark){body{color:#e6edf3;background:#0d1117}li{border-color:#30363d}a{color:#4493f8}small{color:#9198a1}}";

fn front_page(hub: &Hub) -> String {
    let e = feeds::escape;
    let mut out = format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>{0}</title><style>{STYLE}</style></head><body><h1>{0}</h1>",
        e(&hub.config.title)
    );
    let shown: Vec<Site> = sites(&hub.paths).into_iter().filter(|s| s.listed).collect();
    for (kind, heading) in [
        ("catalogue", "Catalogues"),
        ("form", "Forms"),
        ("files", "Pages"),
    ] {
        let group: Vec<&Site> = shown.iter().filter(|s| s.kind == kind).collect();
        if !group.is_empty() {
            out.push_str(&format!("<h2>{heading}</h2><ul>"));
            for s in group {
                out.push_str(&format!(
                    "<li><a href=\"/s/{}/\">{}</a><small>{}</small></li>",
                    s.slug,
                    e(&s.title),
                    e(&s.description)
                ));
            }
            out.push_str("</ul>");
        }
    }
    let recipes: Vec<Recipe> = read_recipes(&hub.paths)
        .into_iter()
        .filter(|r| r.listed)
        .collect();
    if !recipes.is_empty() {
        out.push_str("<h2>Feeds</h2><ul>");
        for r in recipes {
            out.push_str(&format!(
                "<li>{0}<small>{1}</small><small><a href=\"/feeds/{2}.xml\">RSS</a> &nbsp; <a href=\"/feeds/{2}.atom\">Atom</a> &nbsp; <a href=\"/feeds/{2}.json\">JSON Feed</a></small></li>",
                e(&r.title),
                e(&r.description),
                r.slug
            ));
        }
        out.push_str("</ul><p><a href=\"/feeds.opml\">All feeds as OPML</a></p>");
    }
    if !out.contains("<ul>") {
        out.push_str("<p>Nothing is published here yet.</p>");
    }
    out.push_str("</body></html>");
    out
}

const FEED_KINDS: [(&str, &str); 4] = [
    ("xml", "application/rss+xml; charset=utf-8"),
    ("rss", "application/rss+xml; charset=utf-8"),
    ("atom", "application/atom+xml; charset=utf-8"),
    ("json", "application/feed+json; charset=utf-8"),
];

async fn feed(hub: &Arc<Hub>, name: &str, base: &str, asked: Option<&str>) -> Response<Body> {
    let (slug, kind) = name.rsplit_once('.').unwrap_or((name, "xml"));
    let Some((_, mime)) = FEED_KINDS.iter().find(|(k, _)| *k == kind) else {
        return say(StatusCode::NOT_FOUND, "Feeds end in .xml, .atom or .json.");
    };
    let Some(recipe) = read_recipes(&hub.paths)
        .into_iter()
        .find(|r| r.slug == slug)
    else {
        return say(StatusCode::NOT_FOUND, "There is no such feed.");
    };
    let own = format!("{base}/feeds/{slug}.{kind}");
    let text = if recipe.kind == "written" {
        let file = hub
            .paths
            .written(slug, if kind == "rss" { "xml" } else { kind });
        match fs::read_to_string(file) {
            Ok(text) => text.replace("{{base}}", base),
            Err(_) => {
                return say(
                    StatusCode::NOT_FOUND,
                    "This feed has not been published in this format.",
                )
            }
        }
    } else {
        if hub.last(slug).is_none() {
            hub.refresh(&recipe).await;
            // Another request may be making it: wait for that one.
            for _ in 0..200 {
                if hub.last(slug).is_some() || !hub.busy.lock().expect("busy").contains(slug) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        }
        let Some(built) = hub.last(slug) else {
            return say(
                StatusCode::BAD_GATEWAY,
                "None of this feed's sources could be read; see the server's log.",
            );
        };
        match kind {
            "atom" => feeds::to_atom(&recipe, &built, &own),
            "json" => feeds::to_json(&recipe, &built, &own),
            _ => feeds::to_rss(&recipe, &built, &own),
        }
    };
    let etag = format!("\"{}\"", &blake3::hash(text.as_bytes()).to_hex()[..24]);
    if asked.is_some_and(|a| a.contains(&etag)) {
        return Response::builder()
            .status(StatusCode::NOT_MODIFIED)
            .header(header::ETAG, etag)
            .body(full(""))
            .unwrap_or_default();
    }
    let mut response = reply(StatusCode::OK, mime, text);
    if let Ok(value) = etag.parse() {
        response.headers_mut().insert(header::ETAG, value);
    }
    // Feeds are for any reader, web ones included.
    response.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        header::HeaderValue::from_static("*"),
    );
    response
}

/// Pages a studio made: their own scripts and styles run, nothing comes from or goes to the internet.
const PAGE_POLICY: &str = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

async fn site_file(hub: &Hub, slug: &str, file: &str, range: Option<&str>) -> Response<Body> {
    let Some(site) = read_site(&hub.paths, slug) else {
        return say(StatusCode::NOT_FOUND, "There is no such page.");
    };
    let root = hub.paths.site(slug).join("public");
    let path = match safe_join(&root, file) {
        Some(path) if file.is_empty() || file.ends_with('/') => path.join("index.html"),
        Some(path) => path,
        None => return say(StatusCode::NOT_FOUND, "There is no such page."),
    };
    if !path.is_file() {
        return say(StatusCode::NOT_FOUND, "There is no such page.");
    }
    let page = path.extension().is_some_and(|e| e == "html");
    match send_file(&path, range).await {
        Ok(mut response) => {
            let headers = response.headers_mut();
            headers.insert(
                "X-Content-Type-Options",
                header::HeaderValue::from_static("nosniff"),
            );
            headers.insert(
                header::REFERRER_POLICY,
                header::HeaderValue::from_static("no-referrer"),
            );
            headers.insert(
                header::CACHE_CONTROL,
                header::HeaderValue::from_static("no-cache"),
            );
            headers.insert(
                header::CONTENT_SECURITY_POLICY,
                header::HeaderValue::from_static(if page { PAGE_POLICY } else { "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox" }),
            );
            if site.kind == "files" {
                headers.insert(
                    header::ACCESS_CONTROL_ALLOW_ORIGIN,
                    header::HeaderValue::from_static("*"),
                );
            }
            response
        }
        Err(_) => say(StatusCode::NOT_FOUND, "There is no such page."),
    }
}

async fn receive(
    hub: &Arc<Hub>,
    slug: &str,
    req: Request<Incoming>,
    from: IpAddr,
) -> Response<Body> {
    let Some(site) = read_site(&hub.paths, slug) else {
        return say(StatusCode::NOT_FOUND, "There is no such page.");
    };
    if hub.too_many(from) {
        return say(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many at once: wait a minute and send again.",
        );
    }
    let most = (site.max_mb.clamp(1, 200) as usize) << 20;
    // Files travel as Base64, a third larger.
    let body = match Limited::new(req.into_body(), most * 4 / 3 + 65_536)
        .collect()
        .await
    {
        Ok(body) => body.to_bytes(),
        Err(_) => {
            return say(
                StatusCode::PAYLOAD_TOO_LARGE,
                &format!(
                    "That is too large: at most {} MB with its files.",
                    site.max_mb.max(1)
                ),
            )
        }
    };
    let Ok(value) = serde_json::from_slice::<Value>(&body) else {
        return say(
            StatusCode::BAD_REQUEST,
            "It did not arrive whole; send it again.",
        );
    };
    let hub = hub.clone();
    let kept = tokio::task::spawn_blocking(move || {
        let _one = hub.inbox.lock().expect("inbox");
        keep_entry(&hub.paths, &site, value, now_ms())
    })
    .await;
    match kept {
        Ok(Ok(entry)) => reply(
            StatusCode::OK,
            "application/json",
            json!({"ok": true, "id": entry.id, "received": entry.received}).to_string(),
        ),
        Ok(Err((status, why))) => say(status, &why),
        Err(_) => say(StatusCode::INTERNAL_SERVER_ERROR, "It could not be saved."),
    }
}

/// Names this server answers to: numbers, localhost, .local names and names without a dot (which
/// only the local network can give), so a page on the internet cannot reach it under its own name.
fn own_host(host: &str) -> bool {
    let name = host.rsplit_once(':').map_or(host, |(n, _)| n);
    crate::quiz::plain_host(host) || (!name.is_empty() && !name.contains(['.', '[', ']']))
}

async fn handle(
    req: Request<Incoming>,
    hub: Arc<Hub>,
    from: SocketAddr,
) -> Result<Response<Body>, std::convert::Infallible> {
    let text = |name: header::HeaderName| {
        req.headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned)
    };
    let host = text(header::HOST).unwrap_or_default();
    if !own_host(&host) {
        return Ok(say(
            StatusCode::MISDIRECTED_REQUEST,
            "Open this server by its number (such as 192.168.1.20) or its name on this network.",
        ));
    }
    let base = format!("http://{host}");
    let path = req.uri().path().to_string();
    let get = matches!(*req.method(), Method::GET | Method::HEAD);
    let parts: Vec<&str> = path.trim_start_matches('/').splitn(3, '/').collect();
    let response = match parts.as_slice() {
        [""] if get => {
            let mut page = reply(StatusCode::OK, "text/html; charset=utf-8", front_page(&hub));
            page.headers_mut().insert(
                header::CONTENT_SECURITY_POLICY,
                header::HeaderValue::from_static(PAGE_POLICY),
            );
            page
        }
        ["benchtop.json"] if get => reply(
            StatusCode::OK,
            "application/json",
            json!({"app": "benchtop", "version": env!("CARGO_PKG_VERSION")}).to_string(),
        ),
        ["feeds.opml"] if get => reply(
            StatusCode::OK,
            "text/x-opml; charset=utf-8",
            feeds::to_opml(&hub.config.title, &base, &read_recipes(&hub.paths)),
        ),
        ["feeds", name] if get && !name.is_empty() => {
            feed(&hub, name, &base, text(header::IF_NONE_MATCH).as_deref()).await
        }
        ["feeds", ""] | ["feeds"] if get => redirect("/"),
        ["s", slug] if get => redirect(&format!("/s/{slug}/")),
        ["s", slug, "send"] if req.method() == Method::POST => {
            if crate::quiz::own_post(
                &host,
                text(header::ORIGIN).as_deref(),
                text(header::CONTENT_TYPE).as_deref(),
            ) {
                let slug = slug.to_string();
                receive(&hub, &slug, req, from.ip()).await
            } else {
                say(StatusCode::FORBIDDEN, "Only the page itself may send this.")
            }
        }
        ["s", slug, file] if get => {
            site_file(&hub, slug, file, text(header::RANGE).as_deref()).await
        }
        _ => say(StatusCode::NOT_FOUND, "Nothing here."),
    };
    Ok(response)
}

fn redirect(to: &str) -> Response<Body> {
    Response::builder()
        .status(StatusCode::FOUND)
        .header(header::LOCATION, to)
        .body(full(""))
        .unwrap_or_default()
}

#[cfg(unix)]
static STOP: AtomicBool = AtomicBool::new(false);

#[cfg(unix)]
extern "C" fn on_signal(_: libc::c_int) {
    STOP.store(true, Ordering::SeqCst);
}

async fn run(hub: Arc<Hub>, listener: tokio::net::TcpListener, stopped: impl Fn() -> bool) {
    let mut tick = tokio::time::interval(Duration::from_millis(250));
    let mut looked = Instant::now() - Duration::from_secs(60);
    loop {
        tokio::select! {
            accepted = listener.accept() => {
                let Ok((stream, from)) = accepted else { continue };
                let hub = hub.clone();
                tokio::spawn(async move {
                    let service = service_fn(move |req| handle(req, hub.clone(), from));
                    let _ = http1::Builder::new().serve_connection(TokioIo::new(stream), service).await;
                });
            }
            _ = tick.tick() => {
                if stopped() {
                    break;
                }
                if looked.elapsed() > Duration::from_secs(15) {
                    looked = Instant::now();
                    let now = now_ms();
                    for recipe in read_recipes(&hub.paths) {
                        if recipe.kind != "written" && hub.due(&recipe, now) {
                            let hub = hub.clone();
                            tokio::spawn(async move { hub.refresh(&recipe).await });
                        }
                    }
                }
            }
        }
    }
}

fn runtime() -> Result<tokio::runtime::Runtime, String> {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())
}

fn ready_to_serve(paths: &Paths, config: &Config) -> Result<(), String> {
    config.check()?;
    if let Some(server) = running(paths) {
        return Err(format!(
            "The Benchtop server is already running on port {}.",
            server.state.port
        ));
    }
    if !port_free(config.port, config.lan) {
        return Err(format!(
            "Port {} is in use by another program: choose another port.",
            config.port
        ));
    }
    Ok(())
}

/// Runs the server until it is told to stop, keeping server.json up to date.
pub fn serve(paths: &Paths, config: &Config, by: &str, log: bool) -> Result<(), String> {
    fs::create_dir_all(&paths.base).map_err(|e| e.to_string())?;
    let log = if log {
        Some(Mutex::new(fs::File::create(paths.log()).map_err(|e| {
            format!("Cannot write {}: {e}", paths.log().display())
        })?))
    } else {
        None
    };
    if let Err(e) = ready_to_serve(paths, config) {
        if let Some(file) = &log {
            let _ = writeln!(file.lock().expect("log"), "{e}");
        }
        return Err(e);
    }
    let hub = Arc::new(Hub {
        paths: paths.clone(),
        config: config.clone(),
        client: feeds::client()?,
        built: Mutex::default(),
        busy: Mutex::default(),
        failed: Mutex::default(),
        inbox: Mutex::default(),
        posts: Mutex::default(),
        log,
    });
    #[cfg(unix)]
    // SAFETY: the handler only stores to an atomic.
    unsafe {
        let handler = on_signal as extern "C" fn(libc::c_int) as libc::sighandler_t;
        libc::signal(libc::SIGTERM, handler);
        libc::signal(libc::SIGINT, handler);
        libc::signal(libc::SIGHUP, handler);
    }
    let state = ServerState {
        pid: std::process::id(),
        port: config.port,
        lan: config.lan,
        started: now_ms(),
        by: by.to_string(),
    };
    let result = runtime()?.block_on(async {
        let host: IpAddr = if config.lan {
            [0, 0, 0, 0].into()
        } else {
            [127, 0, 0, 1].into()
        };
        let listener = tokio::net::TcpListener::bind(SocketAddr::new(host, config.port))
            .await
            .map_err(|e| format!("Port {} cannot be opened: {e}", config.port))?;
        write_json(&paths.state(), &state)?;
        hub.note(&format!(
            "Benchtop server on port {}{}",
            config.port,
            if config.lan {
                ", open to the local network"
            } else {
                ""
            }
        ));
        run(hub.clone(), listener, || {
            #[cfg(unix)]
            {
                STOP.load(Ordering::SeqCst)
            }
            #[cfg(not(unix))]
            {
                false
            }
        })
        .await;
        Ok::<(), String>(())
    });
    if read_json::<ServerState>(&paths.state()).is_some_and(|s| s.pid == state.pid) {
        let _ = fs::remove_file(paths.state());
    }
    result
}

fn wait_until_ready(paths: &Paths, port: u16, child: &mut Child) -> Result<(), String> {
    let started = Instant::now();
    loop {
        if healthy(port) {
            return Ok(());
        }
        if let Ok(Some(_)) = child.try_wait() {
            let tail = log_tail(paths, 4);
            return Err(if tail.is_empty() {
                "The Benchtop server stopped.".into()
            } else {
                tail
            });
        }
        if started.elapsed() > Duration::from_secs(30) {
            return Err(format!(
                "The Benchtop server did not answer; see {}.",
                paths.log().display()
            ));
        }
        std::thread::sleep(Duration::from_millis(150));
    }
}

/* ------------------------------------------------------------ the window ------ */

#[derive(Default)]
pub struct HubState {
    child: Mutex<Option<Child>>,
    /// Sites being published: their folder until they are complete.
    staged: Mutex<HashMap<String, (Site, PathBuf)>>,
}

fn paths() -> Paths {
    Paths::new(base_dir())
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FeedInfo {
    pub slug: String,
    pub at: u64,
    pub items: usize,
    pub problems: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SiteInfo {
    #[serde(flatten)]
    pub site: Site,
    pub entries: usize,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub config: Config,
    pub server: Option<ServerInfo>,
    pub autostart: bool,
    pub lan_address: Option<String>,
    pub sites: Vec<SiteInfo>,
    pub feeds: Vec<FeedInfo>,
    pub log: String,
    pub folder: String,
}

fn status(paths: &Paths) -> Status {
    Status {
        config: read_config(paths),
        server: running(paths),
        autostart: DAEMON.autostart_enabled(),
        lan_address: crate::serve::lan_address().map(|ip| ip.to_string()),
        sites: sites(paths)
            .into_iter()
            .map(|site| SiteInfo {
                entries: read_entries(paths, &site.slug).len(),
                site,
            })
            .collect(),
        feeds: read_recipes(paths)
            .iter()
            .filter_map(|r| {
                let built: Built = read_json(&paths.built(&r.slug))?;
                Some(FeedInfo {
                    slug: r.slug.clone(),
                    at: built.at,
                    items: built.feed.items.len(),
                    problems: built.problems,
                })
            })
            .collect(),
        log: log_tail(paths, 8),
        folder: paths.base.display().to_string(),
    }
}

fn reap(state: &HubState) {
    if let Ok(mut child) = state.child.lock() {
        if child
            .as_mut()
            .is_some_and(|c| !matches!(c.try_wait(), Ok(None)))
        {
            *child = None;
        }
    }
}

fn start_blocking(app: &AppHandle, by: &str) -> Result<(), String> {
    let paths = paths();
    let config = read_config(&paths);
    ready_to_serve(&paths, &config)?;
    fs::create_dir_all(&paths.base).map_err(|e| e.to_string())?;
    let mut child = DAEMON.spawn(by)?;
    let result = wait_until_ready(&paths, config.port, &mut child);
    if let Some(state) = app.try_state::<HubState>() {
        *state.child.lock().expect("child") = Some(child);
    }
    result
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command(async)]
pub fn hub_status(state: State<'_, HubState>) -> Status {
    reap(&state);
    status(&paths())
}

/// Saves the settings, restarting the server when it runs with others.
#[tauri::command]
pub async fn hub_configure(app: AppHandle, config: Config) -> Result<Status, String> {
    config.check()?;
    blocking(move || {
        let paths = paths();
        write_json(&paths.config(), &config)?;
        if let Some(server) = running(&paths) {
            if server.state.port != config.port || server.state.lan != config.lan {
                stop(&paths)?;
                start_blocking(&app, &server.state.by)?;
            }
        }
        Ok(status(&paths))
    })
    .await
}

#[tauri::command]
pub async fn hub_start(app: AppHandle) -> Result<Status, String> {
    blocking(move || {
        start_blocking(&app, "window")?;
        Ok(status(&paths()))
    })
    .await
}

#[tauri::command]
pub async fn hub_stop(state: State<'_, HubState>) -> Result<Status, String> {
    blocking(|| stop(&paths())).await?;
    reap(&state);
    Ok(status(&paths()))
}

#[tauri::command(async)]
pub fn hub_autostart(on: bool) -> Result<Status, String> {
    let paths = paths();
    fs::create_dir_all(&paths.base).map_err(|e| e.to_string())?;
    DAEMON.set_autostart(&paths.log(), on)?;
    Ok(status(&paths))
}

#[tauri::command(async)]
pub fn hub_recipes() -> Vec<Recipe> {
    read_recipes(&paths())
}

/// Saves the feeds the server makes; results of feeds that are gone or changed are dropped.
#[tauri::command(async)]
pub fn hub_save_recipes(recipes: Vec<Recipe>) -> Result<(), String> {
    feeds::check(&recipes)?;
    let paths = paths();
    for old in read_recipes(&paths) {
        let same = recipes.iter().any(|r| {
            r.slug == old.slug
                && r.sources == old.sources
                && r.rules == old.rules
                && r.kind == old.kind
        });
        if !same && good_slug(&old.slug) {
            let _ = fs::remove_file(paths.built(&old.slug));
        }
        if !recipes.iter().any(|r| r.slug == old.slug) && good_slug(&old.slug) {
            for (kind, _) in FEED_KINDS {
                let _ = fs::remove_file(paths.written(&old.slug, kind));
            }
        }
    }
    write_json(&paths.recipes(), &recipes)
}

/// Makes a feed now, as the server would (and keeps the result for it when the recipe is saved).
#[tauri::command]
pub async fn hub_make(recipe: Recipe, keep: bool) -> Result<Built, String> {
    let client = feeds::client()?;
    let paths = paths();
    let before = if keep && good_slug(&recipe.slug) {
        read_json::<Built>(&paths.built(&recipe.slug))
    } else {
        None
    };
    let built = feeds::build(&client, &recipe, before.as_ref(), now_ms()).await?;
    if keep && good_slug(&recipe.slug) {
        write_json(&paths.built(&recipe.slug), &built)?;
    }
    Ok(built)
}

/// The text of a feed a person wrote, by format; {{base}} stands for the server's address.
#[tauri::command(async)]
pub fn hub_write_feed(slug: String, files: HashMap<String, String>) -> Result<(), String> {
    if !good_slug(&slug) {
        return Err(
            "The feed needs a name for its address: small letters, digits and hyphens.".into(),
        );
    }
    for (kind, text) in files {
        if FEED_KINDS.iter().any(|(k, _)| *k == kind) {
            write_whole(&paths().written(&slug, &kind), text.as_bytes())?;
        }
    }
    Ok(())
}

/// A web address's text (a feed or a page), decoded, for the reader and the checker.
#[tauri::command]
pub async fn hub_fetch(
    url: String,
    etag: String,
    modified: String,
) -> Result<feeds::Fetched, String> {
    feeds::fetch(&feeds::client()?, &url, &etag, &modified).await
}

/// Starts publishing a site: its files follow with hub_put, then hub_publish shows it.
#[tauri::command(async)]
pub fn hub_stage(site: Site, state: State<'_, HubState>) -> Result<String, String> {
    if !good_slug(&site.slug) {
        return Err(
            "The page needs a name for its address: small letters, digits and hyphens.".into(),
        );
    }
    let id = random_id();
    let folder = paths().base.join("staged").join(&id);
    fs::create_dir_all(&folder).map_err(|e| format!("Cannot create {}: {e}", folder.display()))?;
    state
        .staged
        .lock()
        .expect("staged")
        .insert(id.clone(), (site, folder));
    Ok(id)
}

fn staged_path(state: &HubState, id: &str, name: &str) -> Result<PathBuf, String> {
    let staged = state.staged.lock().expect("staged");
    let (_, folder) = staged.get(id).ok_or("Publish it again from the start.")?;
    let path = safe_join(folder, name)
        .filter(|p| p != folder)
        .ok_or("That file name cannot be used.")?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    Ok(path)
}

/// One file of a staged site: its bytes are the request body, `x-token` names a chosen file, or
/// `x-same` takes the file of that name from what is published now.
#[tauri::command]
pub async fn hub_put(
    request: tauri::ipc::Request<'_>,
    state: State<'_, HubState>,
    picked: State<'_, PickedFiles>,
) -> Result<(), String> {
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(|v| {
                percent_encoding::percent_decode_str(v)
                    .decode_utf8_lossy()
                    .into_owned()
            })
    };
    let id = header("x-id").ok_or("Missing request.")?;
    let name = header("x-name").ok_or("Missing request.")?;
    let path = staged_path(&state, &id, &name)?;
    if header("x-same").is_some() {
        let slug = {
            let staged = state.staged.lock().expect("staged");
            staged.get(&id).map(|(site, _)| site.slug.clone())
        }
        .ok_or("Publish it again from the start.")?;
        let from = safe_join(&paths().site(&slug).join("public"), &name)
            .filter(|p| p.is_file())
            .ok_or("It is not published yet.")?;
        return blocking(move || {
            fs::copy(&from, &path)
                .map(|_| ())
                .map_err(|e| e.to_string())
        })
        .await;
    }
    if let Some(token) = header("x-token") {
        let from = picked
            .path(&token)
            .ok_or("Choose the file again; this one is no longer available.")?;
        return blocking(move || {
            fs::copy(&from, &path)
                .map(|_| ())
                .map_err(|e| format!("Cannot copy {}: {e}", from.display()))
        })
        .await;
    }
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("The file did not arrive.".into());
    };
    fs::write(&path, bytes).map_err(|e| format!("Cannot write {}: {e}", path.display()))
}

/// Shows a staged site in place of the one published before; its inbox stays.
#[tauri::command(async)]
pub fn hub_publish(id: String, state: State<'_, HubState>) -> Result<Status, String> {
    let (mut site, folder) = state
        .staged
        .lock()
        .expect("staged")
        .remove(&id)
        .ok_or("Publish it again from the start.")?;
    let paths = paths();
    site.at = now_ms();
    let home = paths.site(&site.slug);
    fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    let (public, old) = (home.join("public"), home.join(".old"));
    let _ = fs::remove_dir_all(&old);
    if public.exists() {
        fs::rename(&public, &old)
            .map_err(|e| format!("Cannot replace the published files: {e}"))?;
    }
    fs::rename(&folder, &public).map_err(|e| format!("Cannot publish the files: {e}"))?;
    let _ = fs::remove_dir_all(&old);
    write_json(&home.join("site.json"), &site)?;
    Ok(status(&paths))
}

/// Changes how a published site is listed or takes entries, without sending its files again.
#[tauri::command(async)]
pub fn hub_set_site(site: Site) -> Result<Status, String> {
    let paths = paths();
    let old = read_site(&paths, &site.slug).ok_or("This is not published.")?;
    write_json(
        &paths.site(&site.slug).join("site.json"),
        &Site { at: old.at, ..site },
    )?;
    Ok(status(&paths))
}

/// Takes a site down; with `entries`, what its inbox kept goes too.
#[tauri::command(async)]
pub fn hub_unpublish(slug: String, entries: bool) -> Result<Status, String> {
    let paths = paths();
    if read_site(&paths, &slug).is_none() {
        return Err("This is not published.".into());
    }
    let home = paths.site(&slug);
    if entries {
        fs::remove_dir_all(&home).map_err(|e| format!("Cannot remove it: {e}"))?;
    } else {
        fs::remove_dir_all(home.join("public")).map_err(|e| format!("Cannot remove it: {e}"))?;
        fs::remove_file(home.join("site.json")).map_err(|e| format!("Cannot remove it: {e}"))?;
    }
    Ok(status(&paths))
}

#[tauri::command(async)]
pub fn hub_inbox(slug: String) -> Result<Vec<Entry>, String> {
    if !good_slug(&slug) {
        return Err("There is no such page.".into());
    }
    Ok(read_entries(&paths(), &slug))
}

#[tauri::command(async)]
pub fn hub_inbox_file(
    slug: String,
    id: String,
    index: usize,
) -> Result<tauri::ipc::Response, String> {
    if !good_slug(&slug) || !good_slug(&id) {
        return Err("There is no such file.".into());
    }
    fs::read(
        paths()
            .inbox(&slug)
            .join("files")
            .join(id)
            .join(index.to_string()),
    )
    .map(tauri::ipc::Response::new)
    .map_err(|e| format!("The file could not be read: {e}"))
}

/// Removes entries from an inbox, with their files.
#[tauri::command(async)]
pub fn hub_inbox_remove(slug: String, ids: Vec<String>) -> Result<usize, String> {
    if !good_slug(&slug) {
        return Err("There is no such page.".into());
    }
    remove_entries(&paths(), &slug, &ids)
}

fn remove_entries(paths: &Paths, slug: &str, ids: &[String]) -> Result<usize, String> {
    let entries = read_entries(paths, slug);
    let kept: Vec<&Entry> = entries.iter().filter(|e| !ids.contains(&e.id)).collect();
    let mut text = Vec::new();
    for entry in &kept {
        serde_json::to_writer(&mut text, entry).map_err(|e| e.to_string())?;
        text.push(b'\n');
    }
    write_whole(&paths.inbox(slug).join("entries.jsonl"), &text)?;
    for id in ids.iter().filter(|id| good_slug(id)) {
        let _ = fs::remove_dir_all(paths.inbox(slug).join("files").join(id));
    }
    Ok(entries.len() - kept.len())
}

/// Stops a server the window started when Benchtop closes, if asked to.
pub fn shutdown<R: tauri::Runtime>(_app: &AppHandle<R>) {
    let paths = paths();
    if read_config(&paths).stop_on_exit
        && read_json::<ServerState>(&paths.state()).is_some_and(|s| s.by == "window")
    {
        let _ = stop(&paths);
    }
    let _ = fs::remove_dir_all(paths.base.join("staged"));
}

/* -------------------------------------------------------------- command line -- */

pub const USAGE: &str =
    "  benchtop server status            whether it runs, its addresses and what it shows
  benchtop server serve [--port N] [--lan]
                                    run it here until Ctrl+C
  benchtop server start | stop      run it in the background, or stop it
  benchtop server autostart on|off  start it when you log in
  benchtop server feeds             the feeds it makes, when each was updated and any trouble
  benchtop server make SLUG         update one feed now";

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

fn addresses(port: u16, lan: bool) -> Vec<String> {
    let mut out = vec![format!("http://localhost:{port}/")];
    if lan {
        if let Some(ip) = crate::serve::lan_address() {
            out.push(format!("http://{ip}:{port}/"));
        }
    }
    out
}

pub fn cli(args: &[String]) -> Result<(), String> {
    let paths = paths();
    let rest: Vec<String> = args.iter().skip(1).cloned().collect();
    match args.first().map(String::as_str) {
        Some("help" | "--help" | "-h") => {
            println!(
                "The Benchtop server: feeds, forms and catalogues made in the studios\n\n{USAGE}"
            );
            Ok(())
        }
        None | Some("status") => {
            let s = status(&paths);
            match &s.server {
                Some(server) => {
                    println!(
                        "Server: running on port {} (started by the {})",
                        server.state.port, server.state.by
                    );
                    for a in addresses(server.state.port, server.state.lan) {
                        println!("  {a}");
                    }
                }
                None => println!("Server: stopped"),
            }
            println!("Start at login: {}", if s.autostart { "on" } else { "off" });
            for r in read_recipes(&paths) {
                println!("Feed: {}  /feeds/{}.xml", r.title, r.slug);
            }
            for site in &s.sites {
                println!(
                    "{}: {}  /s/{}/  ({} received)",
                    if site.site.kind == "form" {
                        "Form"
                    } else {
                        "Page"
                    },
                    site.site.title,
                    site.site.slug,
                    site.entries
                );
            }
            println!("Folder: {}", s.folder);
            Ok(())
        }
        Some("serve") => {
            let mut config = read_config(&paths);
            if let Some(port) = flag_value(&rest, "--port")? {
                config.port = port
                    .parse()
                    .map_err(|_| format!("--port {port}: not a port number"))?;
            }
            if rest.iter().any(|a| a == "--lan") {
                config.lan = true;
            }
            let by = flag_value(&rest, "--by")?.unwrap_or_else(|| "command".into());
            let log = rest.iter().any(|a| a == "--log");
            if !log {
                for a in addresses(config.port, config.lan) {
                    eprintln!("{a}");
                }
                eprintln!("(Ctrl+C stops it)");
            }
            serve(&paths, &config, &by, log)
        }
        Some("start") => {
            let config = read_config(&paths);
            ready_to_serve(&paths, &config)?;
            fs::create_dir_all(&paths.base).map_err(|e| e.to_string())?;
            let mut child = DAEMON.spawn("command")?;
            wait_until_ready(&paths, config.port, &mut child)?;
            for a in addresses(config.port, config.lan) {
                println!("{a}");
            }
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
        Some("autostart") => {
            let on = match rest.first().map(String::as_str) {
                Some("on") => true,
                Some("off") => false,
                _ => return Err("say on or off: benchtop server autostart on".into()),
            };
            fs::create_dir_all(&paths.base).map_err(|e| e.to_string())?;
            DAEMON.set_autostart(&paths.log(), on)?;
            println!(
                "The server will {}start when you log in.",
                if on { "" } else { "not " }
            );
            Ok(())
        }
        Some("feeds") => {
            for r in read_recipes(&paths) {
                let built: Option<Built> = read_json(&paths.built(&r.slug));
                match built {
                    Some(b) => println!(
                        "{:<24} {:>4} items  {}  {}",
                        r.slug,
                        b.feed.items.len(),
                        feeds::iso(b.at as i64),
                        b.problems.join("; ")
                    ),
                    None => println!(
                        "{:<24} {}",
                        r.slug,
                        if r.kind == "written" {
                            "written by hand"
                        } else {
                            "not made yet"
                        }
                    ),
                }
            }
            Ok(())
        }
        Some("make") => {
            let slug = rest.first().ok_or(
                "say which feed: benchtop server make SLUG (benchtop server feeds lists them)",
            )?;
            let recipe = read_recipes(&paths)
                .into_iter()
                .find(|r| r.slug == *slug)
                .ok_or(format!("there is no feed \"{slug}\""))?;
            let before: Option<Built> = read_json(&paths.built(slug));
            let built = runtime()?.block_on(async {
                feeds::build(&feeds::client()?, &recipe, before.as_ref(), now_ms()).await
            })?;
            write_json(&paths.built(slug), &built)?;
            println!("{} items", built.feed.items.len());
            for p in &built.problems {
                eprintln!("{p}");
            }
            Ok(())
        }
        Some(other) => Err(format!(
            "unknown server command \"{other}\"; try benchtop server help"
        )),
    }
}

#[cfg(test)]
mod tests;
