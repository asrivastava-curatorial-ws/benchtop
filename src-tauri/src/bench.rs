//! Storage speed test: sequential write and read, then random 4 KiB reads and writes, on a
//! temporary file in the folder chosen (deleted afterwards, even when the test fails).

use serde::{Deserialize, Serialize};
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskRequest {
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub size_mb: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskResult {
    pub folder: String,
    pub size_mb: u64,
    pub write_mb_s: f64,
    pub read_mb_s: f64,
    pub random_read_iops: f64,
    pub random_write_iops: f64,
    /// Whether the system's file cache may have served the reads.
    pub cached: bool,
    pub notes: Vec<String>,
}

struct TempFile(PathBuf);

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Fills `buffer` with bytes that do not compress (some drives compress what they store).
fn fill(buffer: &mut [u8], seed: &mut u64) {
    for chunk in buffer.chunks_mut(8) {
        *seed ^= *seed << 13;
        *seed ^= *seed >> 7;
        *seed ^= *seed << 17;
        let bytes = seed.to_le_bytes();
        chunk.copy_from_slice(&bytes[..chunk.len()]);
    }
}

/// Asks the system to forget the file's cached pages, so reads come from the drive.
fn drop_cache(file: &File) -> bool {
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::io::AsRawFd;
        // SAFETY: the descriptor is open for the whole call.
        unsafe { libc::posix_fadvise(file.as_raw_fd(), 0, 0, libc::POSIX_FADV_DONTNEED) == 0 }
    }
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::io::AsRawFd;
        // SAFETY: as above; F_NOCACHE turns caching off for this descriptor.
        unsafe { libc::fcntl(file.as_raw_fd(), libc::F_NOCACHE, 1) != -1 }
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        let _ = file;
        false
    }
}

pub fn measure(folder: &Path, size_mb: u64) -> Result<DiskResult, String> {
    if !folder.is_dir() {
        return Err(format!("{} is not a folder.", folder.display()));
    }
    let size_mb = size_mb.clamp(16, 8192);
    let total = size_mb * 1024 * 1024;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let path = folder.join(format!(
        ".benchtop-speed-{}-{nanos}.tmp",
        std::process::id()
    ));
    let guard = TempFile(path.clone());
    let io = |error: std::io::Error| format!("The test file could not be used: {error}");
    let mut seed = (nanos as u64) | 1;
    let mut buffer = vec![0u8; 8 * 1024 * 1024];
    fill(&mut buffer, &mut seed);

    // Sequential write, including the time to reach the drive.
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .read(true)
        .open(&path)
        .map_err(io)?;
    let started = Instant::now();
    let mut written = 0u64;
    while written < total {
        let part = (total - written).min(buffer.len() as u64) as usize;
        file.write_all(&buffer[..part]).map_err(io)?;
        written += part as u64;
    }
    file.sync_all().map_err(io)?;
    let write_secs = started.elapsed().as_secs_f64().max(1e-6);

    // Sequential read.
    let uncached = drop_cache(&file);
    file.seek(SeekFrom::Start(0)).map_err(io)?;
    let started = Instant::now();
    let mut read = 0u64;
    loop {
        let n = file.read(&mut buffer).map_err(io)?;
        if n == 0 {
            break;
        }
        read += n as u64;
    }
    let read_secs = started.elapsed().as_secs_f64().max(1e-6);

    // Random 4 KiB reads and writes for about two seconds each.
    let blocks = total / 4096;
    let mut block = vec![0u8; 4096];
    let position = |seed: &mut u64| {
        *seed ^= *seed << 13;
        *seed ^= *seed >> 7;
        *seed ^= *seed << 17;
        (*seed % blocks) * 4096
    };
    drop_cache(&file);
    let started = Instant::now();
    let mut reads = 0u64;
    while started.elapsed() < Duration::from_secs(2) && reads < 1_000_000 {
        file.seek(SeekFrom::Start(position(&mut seed)))
            .map_err(io)?;
        file.read_exact(&mut block).map_err(io)?;
        reads += 1;
    }
    let random_read_iops = reads as f64 / started.elapsed().as_secs_f64().max(1e-6);
    let started = Instant::now();
    let mut writes = 0u64;
    while started.elapsed() < Duration::from_secs(2) && writes < 1_000_000 {
        file.seek(SeekFrom::Start(position(&mut seed)))
            .map_err(io)?;
        file.write_all(&block).map_err(io)?;
        writes += 1;
        if writes % 64 == 0 {
            file.sync_data().map_err(io)?;
        }
    }
    file.sync_data().map_err(io)?;
    let random_write_iops = writes as f64 / started.elapsed().as_secs_f64().max(1e-6);
    drop(file);
    drop(guard);

    let mut notes = Vec::new();
    if !uncached {
        notes.push("Reads may have come from memory (the system's file cache), so they can look faster than the drive is. A test size larger than the computer's free memory avoids that.".into());
    }
    notes.push("Random writes are synced to the drive every 64 writes.".into());
    Ok(DiskResult {
        folder: folder.display().to_string(),
        size_mb,
        write_mb_s: written as f64 / 1_048_576.0 / write_secs,
        read_mb_s: read as f64 / 1_048_576.0 / read_secs,
        random_read_iops,
        random_write_iops,
        cached: !uncached,
        notes,
    })
}

#[tauri::command]
pub async fn disk_speed(request: DiskRequest) -> Result<DiskResult, String> {
    let folder = request
        .folder
        .filter(|folder| !folder.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let size = request.size_mb.unwrap_or(256);
    tauri::async_runtime::spawn_blocking(move || measure(&folder, size))
        .await
        .map_err(|error| error.to_string())?
}

/// The system's folder picker, for the folder to test.
#[tauri::command]
pub async fn disk_pick_folder(app: tauri::AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    app.dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|folder| folder.into_path().ok())
        .map(|path| path.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn measures_and_cleans_up() {
        let folder = std::env::temp_dir().join(format!("benchtop-disk-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let result = measure(&folder, 16).unwrap();
        assert!(result.write_mb_s > 0.0 && result.read_mb_s > 0.0);
        assert!(result.random_read_iops > 0.0 && result.random_write_iops > 0.0);
        assert_eq!(
            std::fs::read_dir(&folder).unwrap().count(),
            0,
            "the test file is deleted"
        );
        assert!(measure(&folder.join("missing"), 16).is_err());
        let _ = std::fs::remove_dir_all(&folder);
    }
}
