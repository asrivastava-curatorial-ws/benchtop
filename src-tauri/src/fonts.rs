//! The fonts installed on this computer: their names, and their files by a token (never a path from the page).
use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;

#[derive(Clone, Serialize)]
pub struct Installed {
    family: String,
    style: String,
    token: String,
}
struct Known {
    list: Vec<Installed>,
    files: BTreeMap<String, PathBuf>,
}

fn folders() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    let home =
        std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    if cfg!(target_os = "linux") {
        out.push("/usr/share/fonts".into());
        out.push("/usr/local/share/fonts".into());
        // Inside a Flatpak the system's own fonts are here.
        out.push("/run/host/fonts".into());
        out.push("/run/host/user-fonts".into());
        if let Some(h) = &home {
            out.push(h.join(".fonts"));
            out.push(h.join(".local/share/fonts"));
        }
    } else if cfg!(target_os = "macos") {
        out.push("/System/Library/Fonts".into());
        out.push("/Library/Fonts".into());
        if let Some(h) = &home {
            out.push(h.join("Library/Fonts"));
        }
    } else {
        let windows =
            std::env::var_os("WINDIR").map_or_else(|| PathBuf::from("C:\\Windows"), PathBuf::from);
        out.push(windows.join("Fonts"));
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            out.push(PathBuf::from(local).join("Microsoft\\Windows\\Fonts"));
        }
    }
    out
}

fn gather(folder: &Path, deep: u8, out: &mut Vec<PathBuf>) {
    let Ok(list) = std::fs::read_dir(folder) else {
        return;
    };
    for entry in list.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if deep > 0 {
                gather(&path, deep - 1, out);
            }
        } else if path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
            matches!(
                e.to_ascii_lowercase().as_str(),
                "ttf" | "otf" | "ttc" | "otc"
            )
        }) {
            out.push(path);
        }
        if out.len() > 20_000 {
            return;
        }
    }
}

fn u16_at(b: &[u8], i: usize) -> Option<usize> {
    Some(usize::from(u16::from_be_bytes([
        *b.get(i)?,
        *b.get(i + 1)?,
    ])))
}
fn u32_at(b: &[u8], i: usize) -> Option<u64> {
    Some(u64::from(u32::from_be_bytes([
        *b.get(i)?,
        *b.get(i + 1)?,
        *b.get(i + 2)?,
        *b.get(i + 3)?,
    ])))
}

/// Family and style from the file's own name table; only that part of the file is read.
fn names(file: &mut (impl Read + Seek)) -> Option<(String, String)> {
    let mut head = [0u8; 12];
    file.read_exact(&mut head).ok()?;
    let mut start = 0;
    if &head[..4] == b"ttcf" {
        let mut first = [0u8; 4];
        file.read_exact(&mut first).ok()?;
        start = u32_at(&first, 0)?;
        file.seek(SeekFrom::Start(start)).ok()?;
        file.read_exact(&mut head).ok()?;
    }
    let count = u16_at(&head, 4)?.min(200);
    let mut tables = vec![0u8; count * 16];
    file.seek(SeekFrom::Start(start + 12)).ok()?;
    file.read_exact(&mut tables).ok()?;
    let entry = tables.chunks(16).find(|t| &t[..4] == b"name")?;
    let (offset, length) = (u32_at(entry, 8)?, u32_at(entry, 12)?.min(2_000_000));
    let mut table = vec![0u8; usize::try_from(length).ok()?];
    file.seek(SeekFrom::Start(offset)).ok()?;
    file.read_exact(&mut table).ok()?;
    let (n, texts) = (u16_at(&table, 2)?, u16_at(&table, 4)?);
    let mut found: BTreeMap<usize, (u8, String)> = BTreeMap::new();
    for i in 0..n {
        let at = 6 + i * 12;
        let (platform, language, id) = (
            u16_at(&table, at)?,
            u16_at(&table, at + 4)?,
            u16_at(&table, at + 6)?,
        );
        if !matches!(id, 1 | 2 | 16 | 17) {
            continue;
        }
        let (size, from) = (u16_at(&table, at + 8)?, texts + u16_at(&table, at + 10)?);
        let Some(raw) = table.get(from..from + size) else {
            continue;
        };
        let text = if platform == 1 {
            raw.iter()
                .map(|&b| if b < 128 { char::from(b) } else { '?' })
                .collect()
        } else {
            let units: Vec<u16> = raw
                .chunks_exact(2)
                .map(|c| u16::from_be_bytes([c[0], c[1]]))
                .collect();
            String::from_utf16_lossy(&units)
        };
        // English first, as programs name fonts.
        let rank = if platform == 3 && language == 0x409 {
            3
        } else if platform == 0 {
            2
        } else {
            1
        };
        if !text.trim().is_empty() && found.get(&id).map_or(true, |(r, _)| *r < rank) {
            found.insert(id, (rank, text.trim().to_owned()));
        }
    }
    let get = |a: usize, b: usize| {
        found
            .get(&a)
            .or_else(|| found.get(&b))
            .map(|(_, t)| t.clone())
    };
    Some((get(16, 1)?, get(17, 2).unwrap_or_else(|| "Regular".into())))
}

fn known() -> &'static Mutex<Option<Known>> {
    static KNOWN: OnceLock<Mutex<Option<Known>>> = OnceLock::new();
    KNOWN.get_or_init(|| Mutex::new(None))
}

fn with<T>(use_it: impl FnOnce(&Known) -> T) -> T {
    let mut lock = known()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let list = lock.get_or_insert_with(|| {
        let mut paths = Vec::new();
        for f in folders() {
            gather(&f, 6, &mut paths);
        }
        paths.sort();
        let mut made = Known {
            list: Vec::new(),
            files: BTreeMap::new(),
        };
        for (i, path) in paths.into_iter().enumerate() {
            let Some((family, style)) = File::open(&path).ok().and_then(|mut f| names(&mut f))
            else {
                continue;
            };
            // Names that begin with a dot are the system's own.
            if family.starts_with('.') {
                continue;
            }
            let token = format!("font-{i}");
            made.list.push(Installed {
                family,
                style,
                token: token.clone(),
            });
            made.files.insert(token, path);
        }
        made.list.sort_by(|a, b| {
            (a.family.to_lowercase(), &a.style).cmp(&(b.family.to_lowercase(), &b.style))
        });
        made
    });
    use_it(list)
}

#[tauri::command(async)]
pub fn font_families() -> Vec<String> {
    with(|k| {
        k.list
            .iter()
            .map(|f| f.family.clone())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    })
}
#[tauri::command(async)]
pub fn font_list() -> Vec<Installed> {
    with(|k| k.list.clone())
}
#[tauri::command(async)]
pub fn font_file(token: String) -> Result<tauri::ipc::Response, String> {
    let path = with(|k| k.files.get(&token).cloned()).ok_or("This font is not known.")?;
    let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if size > 200_000_000 {
        return Err("This font file is too large.".into());
    }
    std::fs::read(&path)
        .map(tauri::ipc::Response::new)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::names;
    use std::io::Cursor;

    #[test]
    fn a_font_tells_its_own_name() {
        let bytes = include_bytes!("../../public/fonts/BenchtopSans-Bold.ttf");
        let (family, style) = names(&mut Cursor::new(&bytes[..])).expect("a name");
        assert_eq!((family.as_str(), style.as_str()), ("Benchtop Sans", "Bold"));
        assert!(names(&mut Cursor::new(b"not a font at all, but text")).is_none());
        assert!(names(&mut Cursor::new(&bytes[..40])).is_none());
    }
}
