//! The Video Studio's engine: it reads films with FFmpeg, puts every frame together itself, shows
//! it, and hands the finished frames to FFmpeg again.
//!
//! The page describes a frame as a list of layers (scene.rs) and never sees a path: films are
//! known by an id, given to files that were chosen in the system's own dialog.  No words for
//! FFmpeg come from the page; its choices are numbers and names from fixed lists.

mod effects;
mod mix;
mod out;
mod paint;
mod scene;
mod source;
mod work;

#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State};

use self::paint::{Picture, Table};
use self::scene::{render, Scene, Things};
use self::source::{Pool, Shape, Want};
use crate::convert::{find_program, ConvertState};
use crate::files::{create_private_dir, PickedFile, PickedFiles};

/// A file that a project uses.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Known {
    path: PathBuf,
    shape: Shape,
}

#[derive(Default)]
pub struct FilmState {
    known: Mutex<Option<HashMap<String, Known>>>,
    things: Arc<RwLock<Things>>,
    pool: Arc<Mutex<Option<Pool>>>,
    /// Small pictures for the time line are read on their own.
    small: Arc<Mutex<Option<Pool>>>,
    exports: Mutex<HashMap<String, Arc<Mutex<Export>>>>,
    stopped: Mutex<HashSet<String>>,
}
struct Export {
    writer: Option<out::Writer>,
    pool: Pool,
    size: (usize, usize),
}

fn held<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
fn need(name: &str) -> Result<PathBuf, String> {
    find_program(name).ok_or_else(|| {
        "The Video Studio needs FFmpeg on this computer. The Converter tool says how to install it."
            .into()
    })
}
fn new_id() -> String {
    use sha2::{Digest, Sha256};
    static COUNT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let mut h = Sha256::new();
    h.update(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or_default()
            .to_le_bytes(),
    );
    h.update(std::process::id().to_le_bytes());
    h.update(
        COUNT
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed)
            .to_le_bytes(),
    );
    h.finalize()
        .iter()
        .take(10)
        .map(|b| format!("{b:02x}"))
        .collect()
}
/// Filters this FFmpeg has, as it lists them.
fn filters(ffmpeg: &Path) -> &'static str {
    static LIST: OnceLock<String> = OnceLock::new();
    LIST.get_or_init(|| {
        crate::convert::quiet_command(ffmpeg)
            .args(["-hide_banner", "-filters"])
            .stdin(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
            .unwrap_or_default()
    })
}
fn has_zscale(ffmpeg: &Path) -> bool {
    filters(ffmpeg).contains(" zscale ") && filters(ffmpeg).contains(" tonemap ")
}

/* ----------------------------------------------------------------- library -- */

fn room(app: &AppHandle) -> Result<PathBuf, String> {
    let path = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("video-studio");
    create_private_dir(&path).map_err(|e| format!("Cannot make {}: {e}", path.display()))?;
    Ok(path)
}

impl FilmState {
    fn library<T>(
        &self,
        app: &AppHandle,
        work: impl FnOnce(&mut HashMap<String, Known>) -> T,
    ) -> Result<T, String> {
        let file = room(app)?.join("files.json");
        let mut known = held(&self.known);
        let map = known.get_or_insert_with(|| {
            std::fs::read(&file)
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok())
                .unwrap_or_default()
        });
        let before = map.len();
        let result = work(map);
        if map.len() != before {
            Self::keep(&file, map)?;
        }
        Ok(result)
    }
    fn keep(file: &Path, map: &HashMap<String, Known>) -> Result<(), String> {
        let text = serde_json::to_vec_pretty(map).map_err(|e| e.to_string())?;
        let part = file.with_extension("part");
        std::fs::write(&part, text)
            .and_then(|()| std::fs::rename(&part, file))
            .map_err(|e| format!("Cannot write {}: {e}", file.display()))
    }
    fn find(&self, app: &AppHandle, id: &str) -> Result<Known, String> {
        self.library(app, |m| m.get(id).cloned())?
            .ok_or_else(|| "This file does not belong to the project any more.".into())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Film {
    id: String,
    name: String,
    folder: String,
    missing: bool,
    light: bool,
    shape: Shape,
}
fn told(app: &AppHandle, id: &str, k: &Known) -> Film {
    Film {
        id: id.into(),
        name: k
            .path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        folder: k
            .path
            .parent()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default(),
        missing: !k.path.is_file(),
        light: light_path(app, id).is_ok_and(|p| p.is_file()),
        shape: k.shape.clone(),
    }
}
fn light_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("That is not the name of a film.".into());
    }
    Ok(room(app)?.join("light").join(format!("{id}.mov")))
}

/// Files that were dropped on the window or came out of another tool are copies that would be
/// cleared away: they move into a folder of the studio's own.
fn housed(room: &Path, id: &str, path: PathBuf) -> Result<PathBuf, String> {
    if !crate::files::is_staged(&path) {
        return Ok(path);
    }
    let folder = room.join("files").join(id);
    create_private_dir(&folder).map_err(|e| format!("Cannot make {}: {e}", folder.display()))?;
    let own = folder.join(path.file_name().unwrap_or_default());
    std::fs::rename(&path, &own)
        .or_else(|_| std::fs::copy(&path, &own).map(|_| ()))
        .map_err(|e| format!("Cannot write {}: {e}", own.display()))?;
    Ok(own)
}

async fn off<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

/// Takes chosen files into the library.  What cannot be read comes back with the reason.
#[tauri::command]
pub async fn film_add(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    tokens: Vec<String>,
) -> Result<Vec<Value>, String> {
    let paths: Vec<Option<PathBuf>> = tokens.iter().map(|t| picked.path(t)).collect();
    off(move || {
        let ffprobe = need("ffprobe")?;
        let state = app.state::<FilmState>();
        paths
            .into_iter()
            .map(|path| {
                let Some(path) = path else {
                    return Ok(json!({"error": "Choose this file again."}));
                };
                let shape = match source::probe(&ffprobe, &path) {
                    Ok(s) => s,
                    Err(error) => {
                        let name = path.file_name().unwrap_or_default().to_string_lossy();
                        return Ok(json!({"error": format!("{name}: {error}")}));
                    }
                };
                let fresh = new_id();
                let known = Known {
                    path: housed(&room(&app)?, &fresh, path)?,
                    shape,
                };
                let id = state.library(&app, |m| {
                    // The same file keeps its id.
                    if let Some((id, k)) = m.iter_mut().find(|(_, k)| k.path == known.path) {
                        k.shape = known.shape.clone();
                        return id.clone();
                    }
                    m.insert(fresh.clone(), known.clone());
                    fresh
                })?;
                serde_json::to_value(told(&app, &id, &known)).map_err(|e| e.to_string())
            })
            .collect()
    })
    .await
}

/// The files of a project as they are now, made ready to be shown.
#[tauri::command]
pub fn film_open(
    app: AppHandle,
    state: State<'_, FilmState>,
    ids: Vec<String>,
) -> Result<Vec<Film>, String> {
    let mut list = Vec::new();
    for id in ids {
        let Ok(k) = state.find(&app, &id) else {
            continue;
        };
        let film = told(&app, &id, &k);
        let mut things = state.things.write().unwrap_or_else(|e| e.into_inner());
        if film.light {
            things.light.insert(id.clone(), light_path(&app, &id)?);
        } else {
            things.light.remove(&id);
        }
        things.films.insert(id, (k.path, k.shape));
        list.push(film);
    }
    Ok(list)
}

/// A file that was moved is found again: the same id, another place.
#[tauri::command]
pub async fn film_find(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    id: String,
    token: String,
) -> Result<Film, String> {
    let path = picked.path(&token).ok_or("Choose this file again.")?;
    off(move || {
        let shape = source::probe(&need("ffprobe")?, &path)?;
        let state = app.state::<FilmState>();
        let known = Known { path, shape };
        let file = room(&app)?.join("files.json");
        state.library(&app, |m| {
            m.insert(id.clone(), known.clone());
            FilmState::keep(&file, m)
        })??;
        let _ = std::fs::remove_file(light_path(&app, &id)?);
        Ok(told(&app, &id, &known))
    })
    .await
}

/// No project uses these any more: their entry, their light copy and a copy of the studio's own
/// go.  Files that were chosen in their folders stay as they are.
#[tauri::command]
pub fn film_drop(
    app: AppHandle,
    state: State<'_, FilmState>,
    ids: Vec<String>,
) -> Result<(), String> {
    let files = room(&app)?.join("files");
    for id in ids {
        let light = light_path(&app, &id)?;
        state.library(&app, |m| m.remove(&id))?;
        let mut things = state.things.write().unwrap_or_else(|e| e.into_inner());
        things.films.remove(&id);
        things.light.remove(&id);
        drop(things);
        let _ = std::fs::remove_file(light);
        let _ = std::fs::remove_dir_all(files.join(&id));
    }
    Ok(())
}

/// A film as a file for tools that take files (its sound is read that way).
#[tauri::command]
pub fn film_token(
    app: AppHandle,
    state: State<'_, FilmState>,
    picked: State<'_, PickedFiles>,
    id: String,
) -> Result<PickedFile, String> {
    let k = state.find(&app, &id)?;
    let size = std::fs::metadata(&k.path)
        .map(|m| m.len())
        .map_err(|_| "This file is no longer where it was.".to_string())?;
    Ok(PickedFile {
        name: k
            .path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        folder: String::new(),
        size,
        token: picked.register(k.path),
    })
}

/* ------------------------------------------------------------------ frames -- */

#[derive(Deserialize)]
struct Upload {
    id: String,
    kind: String,
    #[serde(default)]
    width: usize,
    #[serde(default)]
    height: usize,
}

/// A picture the page has drawn (a title), or a table of colours.
#[tauri::command]
pub fn film_thing(state: State<'_, FilmState>, request: Request<'_>) -> Result<(), String> {
    let head = request
        .headers()
        .get("x-thing")
        .and_then(|v| v.to_str().ok())
        .ok_or("The page sent no name.")?;
    let head = percent_encoding::percent_decode_str(head).decode_utf8_lossy();
    let up: Upload = serde_json::from_str(&head).map_err(|e| e.to_string())?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("The page sent no picture.".into());
    };
    let mut things = state.things.write().unwrap_or_else(|e| e.into_inner());
    match up.kind.as_str() {
        "still" => {
            if up.width == 0 || up.height == 0 || bytes.len() != up.width * up.height * 4 {
                return Err("The picture has another size than it says.".into());
            }
            let pic = Picture::from_straight(up.width, up.height, bytes.clone(), true);
            things.stills.insert(up.id, Arc::new(pic));
        }
        "table" => {
            let data: Vec<f32> = bytes
                .chunks_exact(4)
                .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
                .collect();
            let table = Table::new(up.width, data).ok_or("This is no table of colours.")?;
            things.tables.insert(up.id, Arc::new(table));
        }
        _ => return Err("The page sent something unknown.".into()),
    }
    Ok(())
}

#[tauri::command]
pub fn film_forget(state: State<'_, FilmState>, ids: Vec<String>) {
    let mut things = state.things.write().unwrap_or_else(|e| e.into_inner());
    for id in &ids {
        things.stills.remove(id);
        things.tables.remove(id);
    }
}

/// Closes all films; what was drawn stays.
#[tauri::command]
pub fn film_rest(state: State<'_, FilmState>) {
    *held(&state.pool) = None;
    *held(&state.small) = None;
}

/// One frame for the screen: its pixels, row by row, as red, green, blue and alpha.
#[tauri::command]
pub async fn film_frame(
    state: State<'_, FilmState>,
    scene: Scene,
    seed: u64,
) -> Result<Response, String> {
    let (things, pool) = (state.things.clone(), state.pool.clone());
    off(move || {
        let mut pool = held(&pool);
        if pool.is_none() {
            let ffmpeg = need("ffmpeg")?;
            let zscale = has_zscale(&ffmpeg);
            *pool = Some(Pool::new(ffmpeg, zscale, false, 160 << 20));
        }
        let pool = pool.as_mut().ok_or("The films are closed.")?;
        let things = things.read().unwrap_or_else(|e| e.into_inner());
        let pic = render(&scene, &things, pool, seed)?;
        pool.rest();
        Ok(Response::new(pic.into_straight()))
    })
    .await
}

/// A small JPEG of a film at a time, for the time line and the list of files.
#[tauri::command]
pub async fn film_thumb(
    app: AppHandle,
    state: State<'_, FilmState>,
    id: String,
    at: f64,
    height: usize,
) -> Result<Response, String> {
    let k = state.find(&app, &id)?;
    let light = light_path(&app, &id)?;
    let small = state.small.clone();
    off(move || {
        let mut pool = held(&small);
        if pool.is_none() {
            let ffmpeg = need("ffmpeg")?;
            let zscale = has_zscale(&ffmpeg);
            *pool = Some(Pool::new(ffmpeg, zscale, false, 0));
        }
        let pool = pool.as_mut().ok_or("The films are closed.")?;
        let h = height.clamp(24, 400);
        let w = (h as f64 * k.shape.width as f64 / k.shape.height.max(1) as f64)
            .round()
            .clamp(2.0, 1600.0) as usize;
        let path = if light.is_file() { &light } else { &k.path };
        let pic = pool.frame(&Want {
            clip: "small",
            path,
            shape: &k.shape,
            at,
            step: 0.0,
            size: (w, h),
        })?;
        let grey = Picture::filled(w, h, [96, 96, 96, 255]);
        let mut under = grey;
        paint::draw(&mut under, &pic, &paint::Draw::default());
        let rgb: Vec<u8> = under
            .data
            .chunks_exact(4)
            .flat_map(|p| [p[0], p[1], p[2]])
            .collect();
        let mut out = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 78)
            .encode(&rgb, w as u32, h as u32, image::ExtendedColorType::Rgb8)
            .map_err(|e| e.to_string())?;
        Ok(Response::new(out))
    })
    .await
}

/* ------------------------------------------------------------- longer work -- */

fn report(app: &AppHandle, id: &str, fraction: f64) {
    let _ = app.emit("film-progress", json!({"id": id, "fraction": fraction}));
}

/// Makes the light copy of a film that is used while editing.
#[tauri::command]
pub async fn film_light(app: AppHandle, id: String, on: bool) -> Result<bool, String> {
    let to = light_path(&app, &id)?;
    off(move || {
        let state = app.state::<FilmState>();
        let k = state.find(&app, &id)?;
        if !on {
            state
                .things
                .write()
                .unwrap_or_else(|e| e.into_inner())
                .light
                .remove(&id);
            *held(&state.pool) = None;
            *held(&state.small) = None;
            let _ = std::fs::remove_file(&to);
            return Ok(false);
        }
        if k.shape.kind != "film" {
            return Ok(false);
        }
        if let Some(parent) = to.parent() {
            create_private_dir(parent).map_err(|e| e.to_string())?;
        }
        if !to.is_file() {
            let convert = app.state::<ConvertState>();
            work::light(&convert, &id, &k.path, &k.shape, &to, &|f| {
                report(&app, &id, f);
            })?;
        }
        state
            .things
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .light
            .insert(id, to);
        Ok(true)
    })
    .await
}

/// Makes a steadier or smoother copy and takes it into the library.
#[tauri::command]
pub async fn film_make(app: AppHandle, id: String, how: work::Making) -> Result<Film, String> {
    off(move || {
        let state = app.state::<FilmState>();
        let k = state.find(&app, &id)?;
        let folder = room(&app)?.join("made");
        create_private_dir(&folder).map_err(|e| e.to_string())?;
        let to = work::made_name(&k.path, &how, &folder);
        let convert = app.state::<ConvertState>();
        let list = filters(&need("ffmpeg")?);
        work::make(&convert, &id, &k.path, &k.shape, &how, list, &to, &|f| {
            report(&app, &id, f);
        })?;
        let known = Known {
            shape: source::probe(&need("ffprobe")?, &to)?,
            path: to,
        };
        let made = new_id();
        state.library(&app, |m| m.insert(made.clone(), known.clone()))?;
        Ok(told(&app, &made, &known))
    })
    .await
}

#[tauri::command]
pub async fn film_cuts(
    app: AppHandle,
    id: String,
    from: f64,
    to: f64,
    sharp: f64,
) -> Result<Vec<f64>, String> {
    off(move || {
        let k = app.state::<FilmState>().find(&app, &id)?;
        work::cuts(&need("ffmpeg")?, &k.path, from, to, sharp)
    })
    .await
}

/// Follows a spot of a film from frame to frame.
#[tauri::command]
pub async fn film_follow(
    app: AppHandle,
    job: String,
    id: String,
    spot: work::Follow,
) -> Result<Vec<[f64; 3]>, String> {
    off(move || {
        let state = app.state::<FilmState>();
        let k = state.find(&app, &id)?;
        let light = light_path(&app, &id)?;
        let path = if light.is_file() { light } else { k.path };
        work::follow(&need("ffmpeg")?, &path, &k.shape, &spot, &|f| {
            report(&app, &job, f);
            !held(&state.stopped).remove(&job)
        })
    })
    .await
}

#[tauri::command]
pub fn film_stop(id: String, state: State<'_, FilmState>, convert: State<'_, ConvertState>) {
    if held(&state.exports).remove(&id).is_none() {
        held(&state.stopped).insert(id.clone());
    }
    crate::convert::convert_cancel(id, convert);
}

/* ---------------------------------------------------------------- finished -- */

/// Formats that can be written here, and encoders of the graphics card that work.
#[tauri::command]
pub async fn film_ways() -> Result<out::Ways, String> {
    off(|| Ok(out::ways(&need("ffmpeg")?))).await
}

#[derive(Deserialize)]
pub struct Place {
    token: String,
    /// A recording with the finished sound: project and id.
    #[serde(default)]
    sound: Option<(String, String)>,
}

/// Opens the finished film; its frames follow in order.
#[tauri::command]
pub async fn film_export_begin(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    job: out::Job,
    place: Place,
) -> Result<String, String> {
    let to = picked.path(&place.token).ok_or("Choose the place again.")?;
    let sound = place
        .sound
        .map(|(project, id)| crate::sounds::wav_path(&app, &project, &id))
        .transpose()?;
    off(move || {
        let ffmpeg = need("ffmpeg")?;
        let writer = out::Writer::start(&ffmpeg, &job, sound.as_deref(), &to)?;
        let zscale = has_zscale(&ffmpeg);
        let id = new_id();
        let export = Export {
            writer: Some(writer),
            pool: Pool::new(ffmpeg, zscale, true, 0),
            size: (job.width, job.height),
        };
        held(&app.state::<FilmState>().exports).insert(id.clone(), Arc::new(Mutex::new(export)));
        Ok(id)
    })
    .await
}

/// Makes the next frames.
#[tauri::command]
pub async fn film_export_frames(
    app: AppHandle,
    id: String,
    first: u64,
    scenes: Vec<Scene>,
) -> Result<(), String> {
    off(move || {
        let state = app.state::<FilmState>();
        let find = || held(&state.exports).get(&id).cloned();
        let export = find().ok_or("Stopped.")?;
        let mut export = held(&export);
        for (n, scene) in scenes.iter().enumerate() {
            if find().is_none() {
                return Err("Stopped.".into());
            }
            if (scene.width, scene.height) != export.size {
                return Err("A frame has another size than the film.".into());
            }
            let pic = {
                let things = state.things.read().unwrap_or_else(|e| e.into_inner());
                render(scene, &things, &mut export.pool, first + n as u64)?
            };
            export.pool.rest();
            export.writer.as_mut().ok_or("Stopped.")?.push(pic)?;
        }
        Ok(())
    })
    .await
}

/// Closes the finished film; returns its size.
#[tauri::command]
pub async fn film_export_end(app: AppHandle, id: String) -> Result<u64, String> {
    off(move || {
        let export = held(&app.state::<FilmState>().exports)
            .remove(&id)
            .ok_or("Stopped.")?;
        let writer = held(&export).writer.take().ok_or("Stopped.")?;
        writer.finish()
    })
    .await
}
