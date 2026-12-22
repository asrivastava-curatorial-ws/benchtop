//! Briefcase: copies of files and folders kept in a briefcase folder (on a pen
//! drive, say) and linked to their originals, as Windows Briefcase did.  The
//! front end works out what to update; these commands look at both sides,
//! hash files and copy them across.
//!
//! The briefcase side is limited to the folder the person chose.  The original
//! side is limited to the files and folders the person chose on this computer
//! for this briefcase, which the app remembers in its own data folder, so a
//! briefcase made somewhere else cannot reach anything else.  Symbolic links
//! are resolved before every check.  Nothing is deleted outright: unwanted
//! files go to the system's trash.

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use walkdir::WalkDir;

use crate::files::PickedFiles;

/// The hidden folder inside a briefcase that holds its list of links.
pub const FOLDER: &str = ".benchtop-briefcase";
const DATABASE: &str = "briefcase.json";
const README: &str = "README.txt";
/// The list of links is a few megabytes at most; anything larger is not one.
const LIMIT: u64 = 32 * 1024 * 1024;
const TEMP_PREFIX: &str = ".~briefcase-";

/// Files that systems write by themselves; syncing them only makes conflicts.
fn ignored(name: &str) -> bool {
    name.starts_with(TEMP_PREFIX)
        || matches!(
            name.to_ascii_lowercase().as_str(),
            ".ds_store" | "thumbs.db" | "desktop.ini"
        )
}

fn modified_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or_default()
}

fn check_id(id: &str) -> Result<(), String> {
    if (8..=64).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        Ok(())
    } else {
        Err("This briefcase's list is damaged (its id is not valid).".into())
    }
}

/// A relative path with "/" separators that stays where it starts.
fn relative(base: &Path, rel: &str) -> Result<PathBuf, String> {
    if rel.is_empty() {
        return Ok(base.to_path_buf());
    }
    let path = Path::new(rel);
    if rel.contains('\\')
        || path
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err(format!("“{rel}” is not a path inside the briefcase."));
    }
    Ok(base.join(path))
}

fn rel_string(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

/// Where a path really is: its longest existing beginning with symbolic links
/// resolved, and the rest (which does not exist yet) added back.
pub fn real(path: &Path) -> Result<PathBuf, String> {
    let mut existing = path.to_path_buf();
    let mut rest: Vec<OsString> = Vec::new();
    while fs::symlink_metadata(&existing).is_err() {
        match existing.file_name() {
            Some(name) => rest.push(name.to_owned()),
            None => return Err(format!("{} cannot be reached.", path.display())),
        }
        if !existing.pop() {
            return Err(format!("{} cannot be reached.", path.display()));
        }
    }
    let mut out = existing
        .canonicalize()
        .map_err(|_| format!("{} is a link that leads nowhere.", existing.display()))?;
    for name in rest.iter().rev() {
        out.push(name);
    }
    Ok(out)
}

/* ------------------------------------------------------------- grants -- */

/// The originals the person chose on this computer, by briefcase.
#[derive(Serialize, Deserialize, Default)]
struct Grants {
    version: u32,
    grants: BTreeMap<String, Vec<PathBuf>>,
}

fn grants_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("briefcase-grants.json"))
}

fn load_grants(file: &Path) -> Grants {
    fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn granted(file: &Path, id: &str) -> Vec<PathBuf> {
    load_grants(file).grants.remove(id).unwrap_or_default()
}

/// Remembers that the person chose `path` for briefcase `id` on this computer.
fn grant(file: &Path, id: &str, path: &Path) -> Result<(), String> {
    let mut all = load_grants(file);
    all.version = 1;
    let list = all.grants.entry(id.to_string()).or_default();
    if !list.iter().any(|p| path.starts_with(p)) {
        list.retain(|p| !p.starts_with(path));
        list.push(path.to_path_buf());
    }
    write_atomically(
        file,
        &serde_json::to_vec_pretty(&all).map_err(|e| e.to_string())?,
    )
}

fn write_atomically(file: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = file.parent().ok_or("No folder to write in.")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let tmp = parent.join(format!("{TEMP_PREFIX}{}.tmp", unique()));
    let result = (|| -> std::io::Result<()> {
        let mut out = File::create(&tmp)?;
        out.write_all(bytes)?;
        out.sync_all()?;
        drop(out);
        fs::rename(&tmp, file)
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Could not save {}: {e}", file.display()));
    }
    Ok(())
}

fn unique() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    format!("{:x}{:x}", nanos, std::process::id())
}

/* -------------------------------------------------------------- sides -- */

/// The briefcase folder the person chose, resolved.
fn briefcase_root(picked: &PickedFiles, token: &str) -> Result<PathBuf, String> {
    let path = picked.path(token).ok_or("Choose the briefcase again.")?;
    if !path.is_dir() {
        return Err(format!("{} is not a folder.", path.display()));
    }
    path.canonicalize().map_err(|e| e.to_string())
}

/// A copy in the briefcase: item `name` (a top-level name), file `rel` inside it.
fn copy_path(root: &Path, name: &str, rel: &str) -> Result<PathBuf, String> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name == FOLDER {
        return Err(format!("“{name}” is not an item of the briefcase."));
    }
    let path = relative(&relative(root, name)?, rel)?;
    let resolved = real(&path)?;
    if !resolved.starts_with(root) {
        return Err(format!("{} leads outside the briefcase.", path.display()));
    }
    Ok(resolved)
}

/// An original on this computer: allowed only inside what the person chose for this briefcase.
fn original_path(grants: &[PathBuf], original: &str, rel: &str) -> Result<PathBuf, String> {
    let base = PathBuf::from(original);
    if !base.is_absolute()
        || base
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
    {
        return Err(format!("“{original}” is not a full path."));
    }
    let path = relative(&base, rel)?;
    let resolved = real(&path)?;
    if !grants.iter().any(|g| resolved.starts_with(g)) {
        return Err(format!(
            "Benchtop may not change {} on this computer. Use “Find the original…” to choose it.",
            path.display()
        ));
    }
    Ok(resolved)
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Stat {
    pub size: u64,
    pub modified: u64,
}

fn files_of(path: &Path, kind: &str) -> Option<BTreeMap<String, Stat>> {
    let meta = fs::metadata(path).ok()?;
    let mut files = BTreeMap::new();
    if kind == "file" {
        if !meta.is_file() {
            return None;
        }
        files.insert(
            String::new(),
            Stat {
                size: meta.len(),
                modified: modified_ms(&meta),
            },
        );
        return Some(files);
    }
    if !meta.is_dir() {
        return None;
    }
    for entry in WalkDir::new(path)
        .min_depth(1)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| !(e.depth() == 1 && e.file_name() == FOLDER))
        .flatten()
    {
        if !entry.file_type().is_file() || ignored(&entry.file_name().to_string_lossy()) {
            continue;
        }
        if let Ok(m) = entry.metadata() {
            files.insert(
                rel_string(path, entry.path()),
                Stat {
                    size: m.len(),
                    modified: modified_ms(&m),
                },
            );
        }
    }
    Some(files)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemRef {
    pub name: String,
    pub original: String,
    pub kind: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Side {
    pub exists: bool,
    pub files: BTreeMap<String, Stat>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OriginalSide {
    /// The person chose it (or a folder around it) for this briefcase on this computer.
    pub allowed: bool,
    /// Its folder is here (the drive is connected, this is the right computer).
    pub available: bool,
    pub exists: bool,
    pub files: BTreeMap<String, Stat>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scan {
    pub copy: Side,
    pub original: OriginalSide,
}

fn scan_one(root: &Path, grants: &[PathBuf], item: &ItemRef) -> Scan {
    let copy = copy_path(root, &item.name, "")
        .ok()
        .and_then(|p| files_of(&p, &item.kind));
    let copy = Side {
        exists: copy.is_some(),
        files: copy.unwrap_or_default(),
    };
    let base = PathBuf::from(&item.original);
    let available = base.parent().is_some_and(Path::is_dir);
    let original = match original_path(grants, &item.original, "") {
        Ok(path) => {
            let files = files_of(&path, &item.kind);
            OriginalSide {
                allowed: true,
                available,
                exists: files.is_some(),
                files: files.unwrap_or_default(),
            }
        }
        Err(_) => OriginalSide {
            allowed: false,
            available,
            exists: false,
            files: BTreeMap::new(),
        },
    };
    Scan { copy, original }
}

/* ------------------------------------------------------------ copying -- */

/// Copies a file through a temporary file beside the target (so a failed copy
/// leaves the old file whole), keeping its modified time; returns its size,
/// BLAKE3 hash, and the target's modified time as its file system keeps it.
pub fn copy_file(src: &Path, dst: &Path) -> Result<(u64, String, u64, u64), String> {
    let meta = fs::metadata(src).map_err(|e| format!("{}: {e}", src.display()))?;
    if !meta.is_file() {
        return Err(format!("{} is not a file.", src.display()));
    }
    let parent = dst.parent().ok_or("No folder to copy into.")?;
    fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    let tmp = parent.join(format!("{TEMP_PREFIX}{}.tmp", unique()));
    let result = (|| -> std::io::Result<(u64, String)> {
        let mut input = File::open(src)?;
        let mut out = File::create(&tmp)?;
        let mut hasher = blake3::Hasher::new();
        let mut buf = vec![0u8; 1 << 20];
        let mut size = 0u64;
        loop {
            let n = input.read(&mut buf)?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            out.write_all(&buf[..n])?;
            size += n as u64;
        }
        out.flush()?;
        if let Ok(time) = meta.modified() {
            out.set_modified(time)?;
        }
        out.sync_all()?;
        drop(out);
        // A replaced file keeps its own permissions.
        if let Ok(old) = fs::metadata(dst) {
            let _ = fs::set_permissions(&tmp, old.permissions());
        }
        fs::rename(&tmp, dst)?;
        Ok((size, hasher.finalize().to_hex().to_string()))
    })();
    match result {
        Ok((size, hash)) => {
            let copied = fs::metadata(dst)
                .map(|m| modified_ms(&m))
                .unwrap_or_default();
            Ok((size, hash, modified_ms(&meta), copied))
        }
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(format!("{}: {e}", dst.display()))
        }
    }
}

fn hash_of(path: &Path) -> Result<String, String> {
    let mut input = File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut hasher = blake3::Hasher::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = input.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize().to_hex().to_string())
}

/// A name for a new item in the briefcase that is not taken: "Report (2).docx".
fn free_name(root: &Path, wanted: &str) -> String {
    let wanted = if wanted.is_empty() || wanted == FOLDER {
        "item"
    } else {
        wanted
    };
    if fs::symlink_metadata(root.join(wanted)).is_err() {
        return wanted.to_string();
    }
    let (stem, ext) = match wanted.rfind('.') {
        Some(i) if i > 0 => (&wanted[..i], &wanted[i..]),
        _ => (wanted, ""),
    };
    (2..)
        .map(|n| format!("{stem} ({n}){ext}"))
        .find(|name| fs::symlink_metadata(root.join(name)).is_err())
        .unwrap_or_else(|| format!("{stem} ({}){ext}", unique()))
}

/* ----------------------------------------------------------- commands -- */

/// The briefcase's list of links, if the folder is a briefcase.
#[tauri::command]
pub fn briefcase_load(
    token: String,
    picked: State<'_, PickedFiles>,
) -> Result<Option<String>, String> {
    let root = briefcase_root(&picked, &token)?;
    let file = root.join(FOLDER).join(DATABASE);
    let Ok(meta) = fs::metadata(&file) else {
        return Ok(None);
    };
    if meta.len() > LIMIT {
        return Err("This briefcase's list is too large to be one.".into());
    }
    fs::read_to_string(&file)
        .map(Some)
        .map_err(|e| e.to_string())
}

/// Saves the briefcase's list of links (keeping the one before as a backup).
#[tauri::command]
pub fn briefcase_save(
    token: String,
    json: String,
    picked: State<'_, PickedFiles>,
) -> Result<(), String> {
    let root = briefcase_root(&picked, &token)?;
    if json.len() as u64 > LIMIT {
        return Err("The briefcase's list is too large.".into());
    }
    let value: serde_json::Value = serde_json::from_str(&json).map_err(|e| e.to_string())?;
    if value.get("format").and_then(|f| f.as_str()) != Some("benchtop-briefcase") {
        return Err("That is not a briefcase's list.".into());
    }
    let folder = root.join(FOLDER);
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let file = folder.join(DATABASE);
    if file.is_file() {
        let _ = fs::copy(&file, folder.join(format!("{DATABASE}.bak")));
    }
    let readme = folder.join(README);
    if !readme.exists() {
        let _ = fs::write(
            &readme,
            "This folder is a Benchtop briefcase. briefcase.json lists each copy in the briefcase\n\
             with where its original is and how both were the last time they were updated.\n\
             Open the briefcase's folder in Benchtop's Briefcase tool to update the copies and\n\
             their originals. Deleting this folder turns the copies into ordinary files.\n",
        );
    }
    write_atomically(&file, json.as_bytes())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub size: u64,
    pub modified: u64,
    pub copy_modified: u64,
    pub hash: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Added {
    pub name: String,
    pub original: String,
    pub kind: &'static str,
    pub files: BTreeMap<String, Record>,
}

/// The desktop tests name what the dialog "chooses" (paths separated as in PATH).
fn test_choice() -> Option<Vec<PathBuf>> {
    std::env::var_os("BENCHTOP_TEST_BRIEFCASE")
        .map(|v| std::env::split_paths(&v).filter(|p| p.exists()).collect())
}

fn choose(app: &AppHandle, folder: bool, many: bool) -> Vec<PathBuf> {
    if let Some(paths) = test_choice() {
        return paths.into_iter().filter(|p| p.is_dir() == folder).collect();
    }
    let dialog = app.dialog().file();
    if folder {
        dialog
            .blocking_pick_folder()
            .and_then(|p| p.into_path().ok())
            .into_iter()
            .collect()
    } else if many {
        dialog
            .blocking_pick_files()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|p| p.into_path().ok())
            .collect()
    } else {
        dialog
            .blocking_pick_file()
            .and_then(|p| p.into_path().ok())
            .into_iter()
            .collect()
    }
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AddReport {
    pub added: Vec<Added>,
    /// What could not be added or copied, and why.
    pub failed: Vec<(String, String)>,
}

/// Adds files (or a folder) chosen in the system dialog: copies them into the
/// briefcase and remembers on this computer that their originals may be updated.
/// A file that cannot be copied is reported and the rest carry on.
#[tauri::command]
pub async fn briefcase_add(
    app: AppHandle,
    token: String,
    id: String,
    folder: bool,
    picked: State<'_, PickedFiles>,
) -> Result<AddReport, String> {
    check_id(&id)?;
    let root = briefcase_root(&picked, &token)?;
    let chosen = choose(&app, folder, true);
    let file = grants_file(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut report = AddReport::default();
        for path in chosen {
            let shown = path.display().to_string();
            let path = match path.canonicalize() {
                Ok(p) => p,
                Err(e) => {
                    report.failed.push((shown, e.to_string()));
                    continue;
                }
            };
            if path.starts_with(&root) {
                report
                    .failed
                    .push((shown, "It is inside the briefcase already.".into()));
                continue;
            }
            if root.starts_with(&path) {
                report.failed.push((
                    shown,
                    "The briefcase is inside it, so it cannot hold a copy of it.".into(),
                ));
                continue;
            }
            if let Err(e) = grant(&file, &id, &path) {
                report.failed.push((shown, e));
                continue;
            }
            let wanted = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let name = free_name(&root, &wanted);
            let target = root.join(&name);
            let mut files = BTreeMap::new();
            let kind = if path.is_dir() {
                if let Err(e) = fs::create_dir_all(&target) {
                    report.failed.push((shown, e.to_string()));
                    continue;
                }
                let list: Vec<PathBuf> = WalkDir::new(&path)
                    .min_depth(1)
                    .follow_links(false)
                    .into_iter()
                    .flatten()
                    .filter(|e| {
                        e.file_type().is_file() && !ignored(&e.file_name().to_string_lossy())
                    })
                    .map(|e| e.into_path())
                    .collect();
                let total = list.len();
                for (i, src) in list.iter().enumerate() {
                    let rel = rel_string(&path, src);
                    match relative(&target, &rel).and_then(|dst| copy_file(src, &dst)) {
                        Ok((size, hash, modified, copy_modified)) => {
                            files.insert(
                                rel,
                                Record {
                                    size,
                                    modified,
                                    copy_modified,
                                    hash,
                                },
                            );
                        }
                        Err(e) => report.failed.push((format!("{name}/{rel}"), e)),
                    }
                    if i % 20 == 0 {
                        let _ = app.emit(
                            "briefcase-progress",
                            json!({ "done": i, "total": total, "name": wanted }),
                        );
                    }
                }
                "folder"
            } else {
                match copy_file(&path, &target) {
                    Ok((size, hash, modified, copy_modified)) => {
                        files.insert(
                            String::new(),
                            Record {
                                size,
                                modified,
                                copy_modified,
                                hash,
                            },
                        );
                    }
                    Err(e) => {
                        report.failed.push((shown, e));
                        continue;
                    }
                }
                "file"
            };
            report.added.push(Added {
                name,
                original: path.to_string_lossy().into_owned(),
                kind,
                files,
            });
        }
        Ok(report)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Lets this computer update an original: the person chooses it (or a folder
/// around it) in the system dialog.  Returns what they chose.
#[tauri::command]
pub async fn briefcase_grant(
    app: AppHandle,
    id: String,
    folder: bool,
) -> Result<Option<String>, String> {
    check_id(&id)?;
    let Some(path) = choose(&app, folder, false).into_iter().next() else {
        return Ok(None);
    };
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    grant(&grants_file(&app)?, &id, &path)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// How each item's copy and original are now: their files' sizes and modified times.
#[tauri::command]
pub async fn briefcase_scan(
    app: AppHandle,
    token: String,
    id: String,
    items: Vec<ItemRef>,
    picked: State<'_, PickedFiles>,
) -> Result<Vec<Scan>, String> {
    check_id(&id)?;
    let root = briefcase_root(&picked, &token)?;
    let grants = granted(&grants_file(&app)?, &id);
    tauri::async_runtime::spawn_blocking(move || {
        Ok(items
            .iter()
            .map(|item| scan_one(&root, &grants, item))
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileRef {
    /// "copy" or "original".
    pub side: String,
    pub name: String,
    pub original: String,
    pub rel: String,
}

fn side_path(root: &Path, grants: &[PathBuf], f: &FileRef) -> Result<PathBuf, String> {
    match f.side.as_str() {
        "copy" => copy_path(root, &f.name, &f.rel),
        "original" => original_path(grants, &f.original, &f.rel),
        other => Err(format!("“{other}” is not a side of a briefcase.")),
    }
}

/// BLAKE3 hashes of files, to tell a real change from a touched modified time.
#[tauri::command]
pub async fn briefcase_hash(
    app: AppHandle,
    token: String,
    id: String,
    files: Vec<FileRef>,
    picked: State<'_, PickedFiles>,
) -> Result<Vec<Option<String>>, String> {
    check_id(&id)?;
    let root = briefcase_root(&picked, &token)?;
    let grants = granted(&grants_file(&app)?, &id);
    tauri::async_runtime::spawn_blocking(move || {
        Ok(files
            .iter()
            .map(|f| side_path(&root, &grants, f).and_then(|p| hash_of(&p)).ok())
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Op {
    /// "toOriginal", "toCopy", "trashOriginal", "trashCopy" or "trashCopyItem".
    pub kind: String,
    pub name: String,
    pub original: String,
    pub rel: String,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Done {
    pub ok: bool,
    pub error: Option<String>,
    pub size: u64,
    pub modified: u64,
    pub copy_modified: u64,
    pub hash: String,
}

fn apply_one(root: &Path, grants: &[PathBuf], op: &Op) -> Result<Done, String> {
    let copy = || copy_path(root, &op.name, &op.rel);
    let original = || original_path(grants, &op.original, &op.rel);
    match op.kind.as_str() {
        "toOriginal" => {
            let (size, hash, copy_modified, modified) = copy_file(&copy()?, &original()?)?;
            Ok(Done {
                ok: true,
                size,
                modified,
                copy_modified,
                hash,
                error: None,
            })
        }
        "toCopy" => {
            let (size, hash, modified, copy_modified) = copy_file(&original()?, &copy()?)?;
            Ok(Done {
                ok: true,
                size,
                modified,
                copy_modified,
                hash,
                error: None,
            })
        }
        "trashCopyItem" => {
            // A whole item leaves the briefcase: its copy (file or folder) goes to the trash.
            let path = copy_path(root, &op.name, "")?;
            if !path.exists() {
                return Err(format!("{} is no longer there.", path.display()));
            }
            trash::delete(&path).map_err(|e| format!("{}: {e}", path.display()))?;
            Ok(Done {
                ok: true,
                ..Done::default()
            })
        }
        "trashOriginal" | "trashCopy" => {
            let path = if op.kind == "trashCopy" {
                copy()?
            } else {
                original()?
            };
            if !path.is_file() {
                return Err(format!("{} is no longer there.", path.display()));
            }
            trash::delete(&path).map_err(|e| format!("{}: {e}", path.display()))?;
            Ok(Done {
                ok: true,
                ..Done::default()
            })
        }
        other => Err(format!("“{other}” is not something a briefcase does.")),
    }
}

/// Carries out the updates, one by one; a failure stops only its own file.
#[tauri::command]
pub async fn briefcase_apply(
    app: AppHandle,
    token: String,
    id: String,
    ops: Vec<Op>,
    picked: State<'_, PickedFiles>,
) -> Result<Vec<Done>, String> {
    check_id(&id)?;
    let root = briefcase_root(&picked, &token)?;
    let grants = granted(&grants_file(&app)?, &id);
    tauri::async_runtime::spawn_blocking(move || {
        let total = ops.len();
        Ok(ops
            .iter()
            .enumerate()
            .map(|(i, op)| {
                if i % 20 == 0 {
                    let _ = app.emit(
                        "briefcase-progress",
                        json!({ "done": i, "total": total, "name": op.name }),
                    );
                }
                apply_one(&root, &grants, op).unwrap_or_else(|e| Done {
                    ok: false,
                    error: Some(e),
                    ..Done::default()
                })
            })
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Shows a copy or its original in the system's file manager.
#[tauri::command]
pub fn briefcase_reveal(
    app: AppHandle,
    token: String,
    id: String,
    file: FileRef,
    picked: State<'_, PickedFiles>,
) -> Result<(), String> {
    check_id(&id)?;
    let root = briefcase_root(&picked, &token)?;
    let grants = granted(&grants_file(&app)?, &id);
    crate::convert::reveal_path(&side_path(&root, &grants, &file)?)
}

/// This computer's name, so a briefcase can say where its originals are.
#[tauri::command]
pub fn briefcase_host() -> String {
    let from_env = std::env::var("COMPUTERNAME").ok();
    let from_file = || {
        ["/proc/sys/kernel/hostname", "/etc/hostname"]
            .iter()
            .find_map(|f| fs::read_to_string(f).ok())
            .map(|s| s.trim().to_string())
    };
    let from_command = || {
        std::process::Command::new("hostname")
            .output()
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
    };
    from_env
        .or_else(from_file)
        .filter(|s| !s.is_empty())
        .or_else(from_command)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "this computer".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("benchtop-briefcase-{name}-{}", unique()));
        fs::create_dir_all(&dir).unwrap();
        dir.canonicalize().unwrap()
    }

    #[test]
    fn copies_keep_contents_and_times_and_replace_whole() {
        let dir = temp("copy");
        let src = dir.join("a.txt");
        fs::write(&src, b"hello briefcase").unwrap();
        let old = SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
        File::options()
            .write(true)
            .open(&src)
            .unwrap()
            .set_modified(old)
            .unwrap();
        let dst = dir.join("deep/er/b.txt");
        let (size, hash, src_time, dst_time) = copy_file(&src, &dst).unwrap();
        assert_eq!(size, 15);
        assert_eq!(hash, blake3::hash(b"hello briefcase").to_hex().to_string());
        assert_eq!(src_time, 1_700_000_000_000);
        assert_eq!(dst_time, src_time);
        assert_eq!(fs::read(&dst).unwrap(), b"hello briefcase");
        fs::write(&src, b"changed").unwrap();
        copy_file(&src, &dst).unwrap();
        assert_eq!(fs::read(&dst).unwrap(), b"changed");
        // No temporary files are left behind.
        let leftovers: Vec<_> = fs::read_dir(dir.join("deep/er"))
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with(TEMP_PREFIX))
            .collect();
        assert!(leftovers.is_empty());
        assert_eq!(
            hash_of(&dst).unwrap(),
            blake3::hash(b"changed").to_hex().to_string()
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn originals_are_limited_to_what_was_chosen() {
        let dir = temp("grants");
        let chosen = dir.join("Documents");
        fs::create_dir_all(chosen.join("Reports")).unwrap();
        fs::write(chosen.join("Reports/q1.txt"), b"x").unwrap();
        fs::create_dir_all(dir.join("Private")).unwrap();
        let grants = vec![chosen.clone()];
        let inside = chosen.join("Reports").to_string_lossy().into_owned();
        assert!(original_path(&grants, &inside, "q1.txt").is_ok());
        // A file that does not exist yet, inside what was chosen, may be written.
        assert!(original_path(&grants, &inside, "new/q2.txt").is_ok());
        assert!(original_path(&grants, &dir.join("Private").to_string_lossy(), "").is_err());
        assert!(original_path(&grants, &inside, "../../Private/x").is_err());
        assert!(original_path(&grants, "Reports/q1.txt", "").is_err());
        assert!(original_path(&grants, &format!("{}/../Private", chosen.display()), "").is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn links_cannot_lead_out_of_the_briefcase_or_the_originals() {
        let dir = temp("links");
        let root = dir.join("Briefcase");
        let outside = dir.join("Elsewhere");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.txt"), b"s").unwrap();
        std::os::unix::fs::symlink(outside.join("secret.txt"), root.join("Report.txt")).unwrap();
        std::os::unix::fs::symlink(&outside, root.join("Folder")).unwrap();
        assert!(copy_path(&root, "Report.txt", "").is_err());
        assert!(copy_path(&root, "Folder", "secret.txt").is_err());
        assert!(copy_path(&root, FOLDER, "").is_err());
        assert!(copy_path(&root, "a/b", "").is_err());
        let chosen = dir.join("Chosen");
        fs::create_dir_all(&chosen).unwrap();
        std::os::unix::fs::symlink(&outside, chosen.join("Out")).unwrap();
        assert!(original_path(
            std::slice::from_ref(&chosen),
            &chosen.join("Out").to_string_lossy(),
            "secret.txt"
        )
        .is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn folders_list_their_files_without_system_files_or_the_list() {
        let dir = temp("walk");
        fs::create_dir_all(dir.join("sub")).unwrap();
        fs::create_dir_all(dir.join(FOLDER)).unwrap();
        fs::write(dir.join("a.txt"), b"aa").unwrap();
        fs::write(dir.join("sub/b.txt"), b"bbb").unwrap();
        fs::write(dir.join("sub/Thumbs.db"), b"x").unwrap();
        fs::write(dir.join(".DS_Store"), b"x").unwrap();
        fs::write(dir.join(format!("{TEMP_PREFIX}1.tmp")), b"x").unwrap();
        fs::write(dir.join(FOLDER).join(DATABASE), b"{}").unwrap();
        let files = files_of(&dir, "folder").unwrap();
        assert_eq!(
            files.keys().cloned().collect::<Vec<_>>(),
            vec!["a.txt".to_string(), "sub/b.txt".to_string()]
        );
        assert_eq!(files["sub/b.txt"].size, 3);
        assert!(files_of(&dir.join("a.txt"), "folder").is_none());
        assert_eq!(files_of(&dir.join("a.txt"), "file").unwrap()[""].size, 2);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn grants_remember_the_widest_choice_and_new_names_do_not_clash() {
        let dir = temp("names");
        let file = dir.join("grants.json");
        grant(&file, "abcdefgh-1", &dir.join("Documents/Reports")).unwrap();
        grant(&file, "abcdefgh-1", &dir.join("Documents")).unwrap();
        grant(&file, "abcdefgh-1", &dir.join("Documents/Other")).unwrap();
        assert_eq!(granted(&file, "abcdefgh-1"), vec![dir.join("Documents")]);
        assert!(granted(&file, "someone-else").is_empty());
        fs::write(dir.join("Report.docx"), b"x").unwrap();
        fs::write(dir.join("Report (2).docx"), b"x").unwrap();
        assert_eq!(free_name(&dir, "Report.docx"), "Report (3).docx");
        assert_eq!(free_name(&dir, "Notes"), "Notes");
        assert_eq!(free_name(&dir, FOLDER), "item");
        assert!(check_id("../../etc").is_err());
        assert!(check_id("3f2a9c1e-7b2d-4c1a-9e0f-0123456789ab").is_ok());
        fs::remove_dir_all(dir).unwrap();
    }
}
