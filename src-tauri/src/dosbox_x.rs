//! DOSBox-X: the full DOS emulator as a program of its own, in its own window.  The installers
//! carry it (Linux: built from its source by dosbox-x-helper/, Windows and macOS: its official
//! builds); otherwise the one installed on the computer is used.  Benchtop writes its settings
//! file and starts it, and nothing more.

use std::collections::HashMap;
#[cfg(any(windows, target_os = "macos"))]
use std::path::Path;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};

use crate::serve::safe_join;

const PROGRAM: &str = if cfg!(windows) {
    "dosbox-x.exe"
} else {
    "dosbox-x"
};
/// Stands in a settings file for the folder with the files that were put there for it.
const HERE: &str = "{{files}}";

#[derive(Default)]
pub struct DosXState {
    running: Mutex<HashMap<String, Child>>,
}

fn base() -> PathBuf {
    dirs::data_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("app.benchtop.desktop")
        .join("dosbox-x")
}
fn home(id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err("This setup has no usable name.".into());
    }
    Ok(base().join(id))
}

/// How to start it: the program, and what stands before its own arguments.
struct Found {
    program: PathBuf,
    before: Vec<String>,
    bundled: bool,
}
fn find(app: &AppHandle) -> Option<Found> {
    let own = |program: PathBuf, bundled| Found {
        program,
        before: Vec::new(),
        bundled,
    };
    if let Some(path) = std::env::var_os("BENCHTOP_DOSBOX_X").map(PathBuf::from) {
        if path.is_file() {
            return Some(own(path, false));
        }
    }
    if let Ok(resources) = app.path().resource_dir() {
        let folder = resources.join("dosbox-x");
        // On a Mac there is one for each kind of processor.
        let arch = if cfg!(target_arch = "aarch64") {
            "arm64"
        } else {
            "x86_64"
        };
        for path in [
            folder.join(PROGRAM),
            folder.join(format!("dosbox-x-{arch}.app/Contents/MacOS/dosbox-x")),
        ] {
            if path.is_file() {
                return Some(own(path, true));
            }
        }
    }
    if let Ok(path) = which::which(PROGRAM) {
        return Some(own(path, false));
    }
    #[cfg(target_os = "macos")]
    for path in [
        "/Applications/dosbox-x.app/Contents/MacOS/dosbox-x",
        "/opt/homebrew/bin/dosbox-x",
        "/usr/local/bin/dosbox-x",
    ] {
        if Path::new(path).is_file() {
            return Some(own(path.into(), false));
        }
    }
    #[cfg(windows)]
    for folder in ["C:\\DOSBox-X", "C:\\Program Files\\DOSBox-X"] {
        let path = Path::new(folder).join(PROGRAM);
        if path.is_file() {
            return Some(own(path, false));
        }
    }
    // The Flatpak is what most Linux users have.
    #[cfg(target_os = "linux")]
    if let Ok(flatpak) = which::which("flatpak") {
        const ID: &str = "com.dosbox_x.DOSBox-X";
        let there = [
            Some(PathBuf::from("/var/lib/flatpak/app")),
            dirs::data_dir().map(|d| d.join("flatpak/app")),
        ];
        if there.into_iter().flatten().any(|d| d.join(ID).is_dir()) {
            return Some(Found {
                program: flatpak,
                before: vec![
                    "run".into(),
                    format!("--filesystem={}", base().display()),
                    ID.into(),
                ],
                bundled: false,
            });
        }
    }
    None
}

/// Forgets those that have ended, and says which still run.
fn alive(state: &DosXState) -> Vec<String> {
    let mut running = state.running.lock().expect("dosbox-x");
    running.retain(|_, child| matches!(child.try_wait(), Ok(None)));
    let mut ids: Vec<String> = running.keys().cloned().collect();
    ids.sort();
    ids
}

#[tauri::command(async)]
pub fn dosx_status(app: AppHandle, state: State<'_, DosXState>) -> Value {
    let found = find(&app);
    json!({
        "path": found.as_ref().map(|f| f.program.display().to_string()),
        "bundled": found.as_ref().is_some_and(|f| f.bundled),
        "running": alive(&state),
        "folder": base().display().to_string(),
    })
}

/// The system's folder or file picker, for what a setup is about.
#[tauri::command]
pub async fn dosx_pick(app: AppHandle, folder: bool) -> Vec<String> {
    use tauri_plugin_dialog::DialogExt;
    let picker = app.dialog().file();
    let picked = if folder {
        picker
            .blocking_pick_folder()
            .map(|f| vec![f])
            .unwrap_or_default()
    } else {
        picker
            .add_filter(
                "Disks and discs",
                &[
                    "img", "ima", "vfd", "iso", "cue", "bin", "chd", "mdf", "vhd", "hdi", "qcow2",
                    "d88", "fdi",
                ],
            )
            .blocking_pick_files()
            .unwrap_or_default()
    };
    picked
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .map(|p| p.display().to_string())
        .collect()
}

/// One file of a program from the DOS Player's shelf: its bytes are the request body.
#[tauri::command(async)]
pub fn dosx_put(request: Request<'_>) -> Result<(), String> {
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
            .ok_or("Missing request.")
    };
    let folder = home(&header("x-id")?)?.join("files");
    let path = safe_join(&folder, &header("x-name")?.replace('%', "%25"))
        .filter(|p| *p != folder)
        .ok_or("That file name cannot be used.")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Missing file.".into());
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, bytes).map_err(|e| format!("Cannot write {}: {e}", path.display()))
}

#[tauri::command(async)]
pub fn dosx_start(
    app: AppHandle,
    id: String,
    conf: String,
    state: State<'_, DosXState>,
) -> Result<(), String> {
    if alive(&state).contains(&id) {
        return Err("It is running already: look for its window.".into());
    }
    let found = find(&app).ok_or("DOSBox-X is not on this computer.")?;
    let folder = home(&id)?;
    let files = folder.join("files");
    std::fs::create_dir_all(&files)
        .map_err(|e| format!("Cannot create {}: {e}", files.display()))?;
    let path = folder.join("dosbox-x.conf");
    std::fs::write(&path, conf.replace(HERE, &files.display().to_string()))
        .map_err(|e| format!("Cannot write {}: {e}", path.display()))?;
    let log = std::fs::File::create(folder.join("messages.txt")).map_err(|e| e.to_string())?;
    let mut command = Command::new(&found.program);
    command
        .args(&found.before)
        .args(["-nopromptfolder", "-conf"])
        .arg(&path)
        .current_dir(&folder)
        .stdin(Stdio::null())
        .stdout(log.try_clone().map_err(|e| e.to_string())?)
        .stderr(log);
    let child = command
        .spawn()
        .map_err(|e| format!("Cannot start {}: {e}", found.program.display()))?;
    state.running.lock().expect("dosbox-x").insert(id, child);
    Ok(())
}

#[tauri::command(async)]
pub fn dosx_stop(id: String, state: State<'_, DosXState>) -> Result<(), String> {
    if let Some(mut child) = state.running.lock().expect("dosbox-x").remove(&id) {
        child.kill().map_err(|e| e.to_string())?;
        let _ = child.wait();
    }
    Ok(())
}

/// What it said last, for when it does not start.
#[tauri::command(async)]
pub fn dosx_messages(id: String) -> Result<String, String> {
    let bytes = std::fs::read(home(&id)?.join("messages.txt")).unwrap_or_default();
    let text = String::from_utf8_lossy(&bytes);
    let start = text
        .char_indices()
        .rev()
        .nth(20_000)
        .map_or(0, |(at, _)| at);
    Ok(text[start..].to_string())
}

/// Deletes the folder a setup has in Benchtop's data: its settings file and the files put there.
#[tauri::command(async)]
pub fn dosx_remove(id: String, state: State<'_, DosXState>) -> Result<(), String> {
    dosx_stop(id.clone(), state)?;
    let folder = home(&id)?;
    if folder.is_dir() {
        std::fs::remove_dir_all(&folder).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_to_its_own_folders() {
        assert!(home("m3k9-a").unwrap().starts_with(base()));
        for bad in ["", "..", "a/b", "a\\b", "ä"] {
            assert!(home(bad).is_err(), "{bad}");
        }
        let folder = home("a").unwrap().join("files");
        assert_eq!(
            safe_join(&folder, "GAME/SAVE 1.DAT"),
            Some(folder.join("GAME/SAVE 1.DAT"))
        );
        assert!(safe_join(&folder, "../../x").is_none());
    }
}
