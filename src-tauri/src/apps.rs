//! Bundled web apps (editors, studios and players), served on an origin of their own:
//! benchtopapp://localhost/<id>/… (http://benchtopapp.localhost/… on Windows), from the
//! vendor-dist/apps folder the installers ship as resources.  Nothing is fetched from the
//! network: every page carries a policy that forbids it, added again here as a header.
//!
//! Also here: the app's windows (an app in a window of its own), saving downloads started
//! by any page, camera, microphone and screen permissions, WebRTC on Linux, and Adminer
//! served by this computer's PHP on 127.0.0.1.

use serde::Serialize;
use std::io::Read;
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::http::{header, Request, Response, StatusCode};
use tauri::webview::{DownloadEvent, PermissionKind, PermissionResponse};
use tauri::{AppHandle, Emitter, Manager, Runtime, State, Url, WebviewUrl, WebviewWindowBuilder};

pub const SCHEME: &str = "benchtopapp";

/// What a bundled page may load: its own files and what it makes itself, never the network.
/// The same policy as scripts/vendor-apps.mjs writes into each page.
pub const POLICY: &str = "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline' blob: data:; img-src 'self' blob: data:; font-src 'self' blob: data:; media-src 'self' blob: data:; connect-src 'self' blob: data:; worker-src 'self' blob:; frame-src 'self' blob: data:; form-action 'none'; base-uri 'self'";

/// Where the bundled apps are: BENCHTOP_APPS_DIR, the installed resources, beside the
/// executable, or (debug builds) the source tree.
pub fn root<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(path) = std::env::var_os("BENCHTOP_APPS_DIR") {
        candidates.push(PathBuf::from(path));
    }
    if let Ok(resources) = app.path().resource_dir() {
        candidates.push(resources.join("apps"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("apps"));
        }
    }
    if cfg!(debug_assertions) {
        candidates.push(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("..")
                .join("vendor-dist")
                .join("apps"),
        );
    }
    candidates
        .into_iter()
        .find(|dir| dir.join("index.json").is_file())
        .and_then(|dir| dir.canonicalize().ok())
}

/// The content type for a file name.
pub fn mime(path: &Path) -> &'static str {
    let extension = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    match extension.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" | "cjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "bmp" => "image/bmp",
        "hdr" => "image/vnd.radiance",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "eot" => "application/vnd.ms-fontobject",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" | "oga" => "audio/ogg",
        "flac" => "audio/flac",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "txt" | "md" | "glsl" | "wgsl" => "text/plain; charset=utf-8",
        "xml" => "application/xml",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "swf" => "application/x-shockwave-flash",
        _ => "application/octet-stream",
    }
}

/// The file a request path names inside `root`, or None for anything outside it.
pub fn resolve(root: &Path, path: &str) -> Option<PathBuf> {
    let decoded = percent_encoding::percent_decode_str(path)
        .decode_utf8()
        .ok()?
        .into_owned();
    let mut target = root.to_path_buf();
    for component in Path::new(decoded.trim_start_matches('/')).components() {
        match component {
            Component::Normal(part) => target.push(part),
            Component::CurDir => {}
            _ => return None,
        }
    }
    if target.is_dir() {
        target.push("index.html");
    }
    let real = target.canonicalize().ok()?;
    (real.starts_with(root) && real.is_file()).then_some(real)
}

fn reply(status: StatusCode, kind: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, kind)
        .header("Content-Security-Policy", POLICY)
        .header("X-Content-Type-Options", "nosniff")
        .header(header::REFERRER_POLICY, "no-referrer")
        .header(header::CACHE_CONTROL, "no-cache")
        .body(body)
        .unwrap_or_default()
}

/// Answers one request for a bundled app's file.
pub fn respond(root: Option<&Path>, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    if request.method() != "GET" && request.method() != "HEAD" {
        return reply(
            StatusCode::METHOD_NOT_ALLOWED,
            "text/plain",
            b"Not allowed.".to_vec(),
        );
    }
    let Some(root) = root else {
        return reply(
            StatusCode::NOT_FOUND,
            "text/plain",
            b"The bundled apps are not installed.".to_vec(),
        );
    };
    let Some(file) = resolve(root, request.uri().path()) else {
        return reply(
            StatusCode::NOT_FOUND,
            "text/plain",
            b"Nothing here.".to_vec(),
        );
    };
    match std::fs::read(&file) {
        Ok(bytes) => reply(
            StatusCode::OK,
            mime(&file),
            if request.method() == "HEAD" {
                Vec::new()
            } else {
                bytes
            },
        ),
        Err(_) => reply(
            StatusCode::INTERNAL_SERVER_ERROR,
            "text/plain",
            b"Could not read the file.".to_vec(),
        ),
    }
}

/// Whether a page belongs to the bundled apps' origin.
pub fn is_app_origin(url: &Url) -> bool {
    match url.scheme() {
        SCHEME => url.host_str() == Some("localhost"),
        "http" | "https" => url.host_str() == Some(&format!("{SCHEME}.localhost")),
        _ => false,
    }
}

/* ---------------------------------------------------------------- downloads -- */

/// A file name that does not overwrite anything already in `folder`.
pub fn unique_path(folder: &Path, name: &str) -> PathBuf {
    let candidate = folder.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let stem = Path::new(name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("download");
    let extension = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{e}"))
        .unwrap_or_default();
    (2..10_000)
        .map(|n| folder.join(format!("{stem} ({n}){extension}")))
        .find(|path| !path.exists())
        .unwrap_or(candidate)
}

#[derive(Clone, Serialize)]
struct Downloaded {
    path: Option<String>,
    success: bool,
}

/// Saves what a page downloads (a bundled editor's "Save" or "Export") to the Downloads
/// folder, under a name that overwrites nothing, and tells the page where it went.
pub fn on_download<R: Runtime>(webview: tauri::Webview<R>, event: DownloadEvent<'_>) -> bool {
    match event {
        DownloadEvent::Requested { url, destination } => {
            let suggested = destination
                .file_name()
                .and_then(|n| n.to_str())
                .filter(|n| !n.is_empty())
                .map(str::to_string)
                .or_else(|| {
                    url.path_segments()
                        .and_then(|mut s| s.next_back().map(str::to_string))
                })
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| "download".into());
            let name = crate::safe_file_name(&suggested);
            let folder = webview
                .app_handle()
                .path()
                .download_dir()
                .unwrap_or_else(|_| std::env::temp_dir());
            let _ = std::fs::create_dir_all(&folder);
            *destination = unique_path(&folder, &name);
            true
        }
        DownloadEvent::Finished { path, success, .. } => {
            let _ = webview.app_handle().emit(
                "app-download",
                Downloaded {
                    path: path.map(|p| p.display().to_string()),
                    success,
                },
            );
            true
        }
        _ => true,
    }
}

/// Camera, microphone and screen are allowed for Benchtop's own pages and bundled apps
/// (the system may still ask, for example before sharing the screen); the rest are left
/// to the web view's defaults.
pub fn on_permission<R: Runtime>(
    _webview: tauri::Webview<R>,
    kind: PermissionKind,
) -> PermissionResponse {
    match kind {
        PermissionKind::Microphone
        | PermissionKind::Camera
        | PermissionKind::DisplayCapture
        | PermissionKind::ClipboardRead => PermissionResponse::Allow,
        _ => PermissionResponse::Default,
    }
}

/// Turns on what WebKitGTK leaves off by default: WebRTC (LAN Chat, device tests), and the
/// Storage API with the origin-private file system behind it (Graphite keeps its documents
/// and fonts there).
pub fn enable_media<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    let _ = window.with_webview(|_view| {
        #[cfg(target_os = "linux")]
        {
            use webkit2gtk::{SettingsExt, WebViewExt};
            if let Some(settings) = WebViewExt::settings(&_view.inner()) {
                settings.set_enable_webrtc(true);
                settings.set_enable_media_stream(true);
                settings.set_enable_mediasource(true);
                enable_webkit_features(
                    &settings,
                    &[
                        "StorageAPI",
                        "StorageAPIEstimate",
                        "FileSystem",
                        "FileSystemWritableStream",
                    ],
                );
            }
        }
    });
}

/// Switches on WebKitGTK features by their identifiers.  The functions for it arrived in
/// WebKitGTK 2.42, after the bindings Benchtop uses, so they are looked up when the window
/// opens: an older WebKitGTK still starts, without the features.
#[cfg(target_os = "linux")]
fn enable_webkit_features(settings: &webkit2gtk::Settings, wanted: &[&str]) {
    use std::ffi::{c_char, c_int, c_void, CStr};
    use webkit2gtk::glib::object::ObjectType;
    type GetAll = unsafe extern "C" fn() -> *mut c_void;
    type Length = unsafe extern "C" fn(*mut c_void) -> usize;
    type Get = unsafe extern "C" fn(*mut c_void, usize) -> *mut c_void;
    type Identifier = unsafe extern "C" fn(*mut c_void) -> *const c_char;
    type Set = unsafe extern "C" fn(*mut c_void, *mut c_void, c_int);
    type Unref = unsafe extern "C" fn(*mut c_void);
    // SAFETY: each symbol, when present, is the WebKitGTK function of that name, called with
    // the arguments its documented C signature takes; the feature list is released once read.
    unsafe {
        let find = |name: &CStr| libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr());
        let symbols = [
            find(c"webkit_settings_get_all_features"),
            find(c"webkit_feature_list_get_length"),
            find(c"webkit_feature_list_get"),
            find(c"webkit_feature_get_identifier"),
            find(c"webkit_settings_set_feature_enabled"),
            find(c"webkit_feature_list_unref"),
        ];
        if symbols.iter().any(|symbol| symbol.is_null()) {
            return;
        }
        let get_all: GetAll = std::mem::transmute(symbols[0]);
        let length: Length = std::mem::transmute(symbols[1]);
        let get: Get = std::mem::transmute(symbols[2]);
        let identifier: Identifier = std::mem::transmute(symbols[3]);
        let set: Set = std::mem::transmute(symbols[4]);
        let unref: Unref = std::mem::transmute(symbols[5]);
        let list = get_all();
        if list.is_null() {
            return;
        }
        for index in 0..length(list) {
            let feature = get(list, index);
            if feature.is_null() {
                continue;
            }
            let id = identifier(feature);
            if !id.is_null()
                && wanted
                    .iter()
                    .any(|w| CStr::from_ptr(id).to_bytes() == w.as_bytes())
            {
                set(settings.as_ptr() as *mut c_void, feature, 1);
            }
        }
        unref(list);
    }
}

/// Opens a tool in a window of its own (labelled by the tool, so a second request brings
/// the existing window forward).  The window shows Benchtop's own page, which holds a
/// bundled app in a frame of another origin: a bundled app is never the top page of a
/// window, so it never sees the bridge to the Rust side.
#[tauri::command]
pub fn tool_window(
    app: AppHandle,
    tool: String,
    title: String,
    maximized: Option<bool>,
) -> Result<(), String> {
    if tool.is_empty()
        || tool.len() > 80
        || !tool.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return Err("That is not a tool.".into());
    }
    let label = format!("tool-{tool}");
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.unminimize();
        let _ = window.set_focus();
        return Ok(());
    }
    let title = title
        .chars()
        .filter(|c| !c.is_control())
        .take(80)
        .collect::<String>();
    let window = crate::page_window(&app, &label, Some(&format!("#/window/{tool}")))
        .title(format!("{title} \u{2014} Benchtop"))
        .inner_size(1280.0, 820.0)
        .min_inner_size(640.0, 420.0)
        // Workspaces such as NURBS Studio ask for the whole screen.
        .maximized(maximized.unwrap_or(false))
        .build()
        .map_err(|error| format!("Could not open the window: {error}"))?;
    enable_media(&window);
    Ok(())
}

/// The bundled apps' list (vendor-dist/apps/index.json), or null when none are installed.
#[tauri::command]
pub fn apps_index(app: AppHandle) -> serde_json::Value {
    root(&app)
        .and_then(|dir| std::fs::read(dir.join("index.json")).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(serde_json::Value::Null)
}

/* ------------------------------------------------------------------ Adminer -- */

#[derive(Default)]
pub struct AdminerState(Mutex<Option<Adminer>>);

struct Adminer {
    child: Child,
    port: u16,
    password: String,
}

impl Drop for Adminer {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PhpInfo {
    /// The PHP program found, if any.
    pub php: Option<String>,
    /// Where that PHP comes from: "bundled", "system" or "BENCHTOP_PHP".
    pub source: Option<String>,
    pub version: Option<String>,
    /// PHP extensions that matter to Adminer's drivers, loaded or not.
    pub extensions: Vec<(String, bool)>,
    pub bundled: bool,
    pub running: Option<AdminerInfo>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AdminerInfo {
    pub url: String,
    /// The password Adminer accepts for SQLite in this session (SQLite has none of its own).
    pub password: String,
}

/// A PHP to run Adminer with, and the arguments that go first.
struct Php {
    path: PathBuf,
    /// "bundled", "system" or "BENCHTOP_PHP".
    source: &'static str,
    args: Vec<std::ffi::OsString>,
}

/// Where Benchtop's own PHP is (built for each platform with the database extensions).
fn php_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("BENCHTOP_PHP_DIR") {
        return Some(PathBuf::from(path));
    }
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(resources) = app.path().resource_dir() {
        candidates.push(resources.join("php"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("php"));
        }
    }
    candidates.into_iter().find(|dir| dir.is_dir())
}

/// The bundled PHP program: php(.exe), or on macOS the one for this processor.
fn bundled_php<R: Runtime>(app: &AppHandle<R>) -> Option<Php> {
    let dir = php_dir(app)?;
    let names: Vec<String> = if cfg!(windows) {
        vec!["php.exe".into()]
    } else {
        vec!["php".into(), format!("php-{}", std::env::consts::ARCH)]
    };
    let path = names
        .iter()
        .map(|name| dir.join(name))
        .find(|p| p.is_file())?;
    let path = runnable(app, path)?;
    // Its own settings only: a php.ini on this computer may load extensions built for another PHP.
    let mut args: Vec<std::ffi::OsString> = vec!["-n".into()];
    if cfg!(windows) {
        args.push("-d".into());
        args.push(format!("extension_dir={}", dir.join("ext").display()).into());
        let list = std::fs::read_to_string(dir.join("extensions.txt")).unwrap_or_default();
        for name in list.split_whitespace() {
            args.push("-d".into());
            args.push(format!("extension={name}").into());
        }
    }
    Some(Php {
        path,
        source: "bundled",
        args,
    })
}

/// A program that may run: on Linux and macOS a packaged file can lose its executable bit, so
/// a copy with one is kept in Benchtop's data folder.
#[cfg(unix)]
fn runnable<R: Runtime>(app: &AppHandle<R>, path: PathBuf) -> Option<PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    let meta = std::fs::metadata(&path).ok()?;
    if meta.permissions().mode() & 0o111 != 0 {
        return Some(path);
    }
    let dir = app.path().app_data_dir().ok()?.join("php");
    std::fs::create_dir_all(&dir).ok()?;
    let copy = dir.join(path.file_name()?);
    let current = std::fs::metadata(&copy).is_ok_and(|m| {
        m.len() == meta.len()
            && m.modified()
                .ok()
                .zip(meta.modified().ok())
                .is_some_and(|(c, s)| c >= s)
    });
    if !current {
        std::fs::copy(&path, &copy).ok()?;
    }
    std::fs::set_permissions(&copy, std::fs::Permissions::from_mode(0o755)).ok()?;
    Some(copy)
}

#[cfg(not(unix))]
fn runnable<R: Runtime>(_app: &AppHandle<R>, path: PathBuf) -> Option<PathBuf> {
    Some(path)
}

/// Which PHP runs Adminer: BENCHTOP_PHP, Benchtop's own, then this computer's (PATH, then the
/// usual install places).
fn find_php<R: Runtime>(app: &AppHandle<R>) -> Option<Php> {
    if let Some(path) = std::env::var_os("BENCHTOP_PHP").map(PathBuf::from) {
        if path.is_file() {
            return Some(Php {
                path,
                source: "BENCHTOP_PHP",
                args: Vec::new(),
            });
        }
    }
    // Benchtop's own, if it starts here (the system can stop an unsigned program, for one).
    if let Some(php) = bundled_php(app).filter(starts) {
        return Some(php);
    }
    system_php().map(|path| Php {
        path,
        source: "system",
        args: Vec::new(),
    })
}

/// Whether a PHP runs a line of code.
fn starts(php: &Php) -> bool {
    command(&php.path)
        .args(&php.args)
        .args(["-r", "echo 1;"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}

fn system_php() -> Option<PathBuf> {
    if let Ok(path) = which::which("php") {
        return Some(path);
    }
    let mut places: Vec<PathBuf> = Vec::new();
    if cfg!(windows) {
        for root in [
            "C:\\php",
            "C:\\xampp\\php",
            "C:\\tools\\php",
            "C:\\laragon\\bin\\php",
        ] {
            places.push(Path::new(root).join("php.exe"));
        }
    } else {
        for path in [
            "/opt/homebrew/bin/php",
            "/usr/local/bin/php",
            "/usr/bin/php",
        ] {
            places.push(PathBuf::from(path));
        }
    }
    places.into_iter().find(|p| p.is_file())
}

fn command(program: &Path) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    command
}

/// The extensions Adminer's database drivers use.
const EXTENSIONS: &[&str] = &[
    "pdo_mysql",
    "mysqli",
    "pdo_pgsql",
    "pgsql",
    "pdo_sqlite",
    "sqlite3",
    "pdo_sqlsrv",
    "sqlsrv",
    "pdo_dblib",
    "oci8",
    "pdo_oci",
    "mongodb",
    "interbase",
    "imap",
    "curl",
    "zip",
    "bz2",
];

fn php_details(php: &Php) -> (Option<String>, Vec<(String, bool)>) {
    let version = command(&php.path)
        .args(&php.args)
        .args(["-r", "echo PHP_VERSION;"])
        .stdin(Stdio::null())
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
    let modules = command(&php.path)
        .args(&php.args)
        .arg("-m")
        .stdin(Stdio::null())
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_lowercase())
        .unwrap_or_default();
    let loaded: Vec<&str> = modules.lines().map(str::trim).collect();
    let extensions = EXTENSIONS
        .iter()
        .map(|name| (name.to_string(), loaded.contains(name)))
        .collect();
    (version, extensions)
}

#[tauri::command]
pub fn adminer_check(app: AppHandle, state: State<'_, AdminerState>) -> PhpInfo {
    let php = find_php(&app);
    let (version, extensions) = php.as_ref().map(php_details).unwrap_or_default();
    let running = state.0.lock().ok().and_then(|guard| {
        guard.as_ref().map(|a| AdminerInfo {
            url: format!("http://127.0.0.1:{}/", a.port),
            password: a.password.clone(),
        })
    });
    PhpInfo {
        source: php.as_ref().map(|p| p.source.to_string()),
        php: php.map(|p| p.path.display().to_string()),
        version,
        extensions,
        bundled: root(&app).is_some_and(|r| r.join("adminer").join("adminer.php").is_file()),
        running,
    }
}

fn free_port() -> Result<u16, String> {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|listener| listener.local_addr())
        .map(|address| address.port())
        .map_err(|error| format!("No free port: {error}"))
}

fn random_password() -> String {
    let mut bytes = [0u8; 12];
    if getrandom::fill(&mut bytes).is_err() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or_default();
        bytes[..8].copy_from_slice(&(nanos as u64 ^ u64::from(std::process::id())).to_le_bytes());
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Starts Adminer with Benchtop's PHP (or this computer's) on 127.0.0.1 (or returns the running one).
#[tauri::command]
pub fn adminer_start(
    app: AppHandle,
    state: State<'_, AdminerState>,
) -> Result<AdminerInfo, String> {
    let mut guard = state.0.lock().map_err(|_| "busy")?;
    if let Some(running) = guard.as_mut() {
        if matches!(running.child.try_wait(), Ok(None)) {
            return Ok(AdminerInfo {
                url: format!("http://127.0.0.1:{}/", running.port),
                password: running.password.clone(),
            });
        }
        *guard = None;
    }
    let php = find_php(&app).ok_or(
        "PHP was not found: this build of Benchtop has no PHP of its own. On Ubuntu or Kubuntu: sudo apt install php-cli php-mysql php-pgsql php-sqlite3 php-mongodb (then press Start again).",
    )?;
    let adminer = root(&app)
        .map(|r| r.join("adminer"))
        .filter(|dir| dir.join("adminer.php").is_file())
        .ok_or("Adminer is not bundled with this build of Benchtop.")?;
    let data = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("adminer");
    let sessions = data.join("sessions");
    crate::files::create_private_dir(&sessions).map_err(|error| error.to_string())?;
    let log = std::fs::File::create(data.join("server.log")).map_err(|error| error.to_string())?;
    let port = free_port()?;
    let password = random_password();
    let child = command(&php.path)
        .args(&php.args)
        .arg("-d")
        .arg(format!("session.save_path={}", sessions.display()))
        .args([
            "-d",
            "display_errors=stderr",
            "-d",
            "upload_max_filesize=512M",
            "-d",
            "post_max_size=512M",
            "-d",
            "memory_limit=1024M",
            "-d",
            "max_execution_time=0",
            "-S",
        ])
        .arg(format!("127.0.0.1:{port}"))
        .arg("-t")
        .arg(&adminer)
        .current_dir(&adminer)
        .env("BENCHTOP_ADMINER_PASSWORD", &password)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::from(log))
        .spawn()
        .map_err(|error| format!("Could not start PHP ({}): {error}", php.path.display()))?;
    let mut running = Adminer {
        child,
        port,
        password: password.clone(),
    };
    let started = Instant::now();
    loop {
        if TcpStream::connect_timeout(
            &SocketAddr::from(([127, 0, 0, 1], port)),
            Duration::from_millis(300),
        )
        .is_ok()
        {
            break;
        }
        if let Ok(Some(status)) = running.child.try_wait() {
            let mut text = String::new();
            let _ = std::fs::File::open(data.join("server.log"))
                .and_then(|mut f| f.read_to_string(&mut text));
            return Err(format!(
                "PHP stopped ({status}): {}",
                text.lines()
                    .rev()
                    .find(|l| !l.trim().is_empty())
                    .unwrap_or("see adminer/server.log")
            ));
        }
        if started.elapsed() > Duration::from_secs(10) {
            return Err("PHP did not start serving Adminer within 10 seconds.".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let info = AdminerInfo {
        url: format!("http://127.0.0.1:{port}/"),
        password,
    };
    *guard = Some(running);
    Ok(info)
}

#[tauri::command]
pub fn adminer_stop(state: State<'_, AdminerState>) {
    if let Ok(mut guard) = state.0.lock() {
        *guard = None;
    }
}

/// Opens the running Adminer in a window of its own, which may only show Adminer's pages.
#[tauri::command]
pub fn adminer_window(app: AppHandle, state: State<'_, AdminerState>) -> Result<(), String> {
    let port = state
        .0
        .lock()
        .map_err(|_| "busy")?
        .as_ref()
        .map(|a| a.port)
        .ok_or("Start Adminer first.")?;
    if let Some(window) = app.get_webview_window("adminer") {
        let _ = window.set_focus();
        return Ok(());
    }
    let address = Url::parse(&format!("http://127.0.0.1:{port}/")).map_err(|e| e.to_string())?;
    let origin = address.origin();
    WebviewWindowBuilder::new(&app, "adminer", WebviewUrl::External(address))
        .title("Adminer \u{2014} Benchtop")
        .inner_size(1280.0, 820.0)
        .zoom_hotkeys_enabled(true)
        .on_navigation(move |url| url.origin() == origin)
        .on_download(on_download)
        .build()
        .map_err(|error| format!("Could not open the window: {error}"))?;
    Ok(())
}

/// Stops Adminer when Benchtop quits.
pub fn shutdown<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = app.try_state::<AdminerState>() {
        if let Ok(mut guard) = state.0.lock() {
            *guard = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_stay_inside_the_apps_folder() {
        let root = std::env::temp_dir().join(format!("benchtop-apps-{}", std::process::id()));
        std::fs::create_dir_all(root.join("editor").join("js")).unwrap();
        std::fs::write(root.join("editor").join("index.html"), "<p>hi</p>").unwrap();
        std::fs::write(root.join("editor").join("js").join("app.js"), "1").unwrap();
        std::fs::write(root.join("secret.txt"), "no").unwrap();
        let root = root.canonicalize().unwrap();
        assert!(resolve(&root, "/editor/js/app.js").is_some());
        assert_eq!(
            resolve(&root, "/editor/").unwrap(),
            root.join("editor").join("index.html")
        );
        assert!(resolve(&root, "/editor/../secret.txt").is_none());
        assert!(resolve(&root, "/editor/%2e%2e/secret.txt").is_none());
        assert!(resolve(&root, "/missing.js").is_none());
        let get = |path: &str| {
            respond(
                Some(&root),
                &Request::builder()
                    .uri(format!("benchtopapp://localhost{path}"))
                    .body(Vec::new())
                    .unwrap(),
            )
        };
        let page = get("/editor/index.html");
        assert_eq!(page.status(), StatusCode::OK);
        assert_eq!(
            page.headers()[header::CONTENT_TYPE],
            "text/html; charset=utf-8"
        );
        assert!(page.headers()["Content-Security-Policy"]
            .to_str()
            .unwrap()
            .contains("connect-src 'self' blob: data:"));
        assert_eq!(get("/editor/../secret.txt").status(), StatusCode::NOT_FOUND);
        let post = respond(
            Some(&root),
            &Request::builder()
                .method("POST")
                .uri("benchtopapp://localhost/editor/")
                .body(Vec::new())
                .unwrap(),
        );
        assert_eq!(post.status(), StatusCode::METHOD_NOT_ALLOWED);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn app_origin_is_recognised() {
        assert!(is_app_origin(
            &Url::parse("benchtopapp://localhost/sculptgl/index.html").unwrap()
        ));
        assert!(is_app_origin(
            &Url::parse("http://benchtopapp.localhost/sculptgl/").unwrap()
        ));
        assert!(!is_app_origin(
            &Url::parse("benchtopapp://evil.example/").unwrap()
        ));
        assert!(!is_app_origin(&Url::parse("https://example.org/").unwrap()));
        assert!(!is_app_origin(&Url::parse("tauri://localhost/").unwrap()));
        assert_eq!(mime(Path::new("a.wasm")), "application/wasm");
        assert_eq!(mime(Path::new("A.HTML")), "text/html; charset=utf-8");
    }

    #[test]
    fn downloads_never_overwrite() {
        let folder = std::env::temp_dir().join(format!("benchtop-dl-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        assert_eq!(
            unique_path(&folder, "scene.json"),
            folder.join("scene.json")
        );
        std::fs::write(folder.join("scene.json"), "1").unwrap();
        assert_eq!(
            unique_path(&folder, "scene.json"),
            folder.join("scene (2).json")
        );
        let _ = std::fs::remove_dir_all(&folder);
    }
}
