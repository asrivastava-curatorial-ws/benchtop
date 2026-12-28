//! The recordings of the Audiobook & Podcast Studio, kept as ordinary WAV files in the app's own
//! data folder, one folder per project: recorded piece by piece, read back in pieces, brought in
//! from any file, and written out as finished books and episodes.
//!
//! The page names sounds by project and id only; both are checked, so it cannot reach other files.
//! Finished files go to a folder or file the person chose in the system's dialog, never outside it.

use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::convert::{ffmpeg_plan, find_program, reveal_path, run_plan, ConvertState};
use crate::files::{create_private_dir, PickedFile, PickedFiles};

/// Every sound is kept at this rate, as src/lib/audio/timeline.ts expects.
pub const RATE: u32 = 44_100;
/// RIFF, a JUNK chunk that turns into ds64 past 4 GB, fmt and data.
const HEADER: u64 = 80;
/// Frames per entry of a waveform picture (src/lib/audio/peaks.ts).
const PEAK_STEP: usize = 256;

#[derive(Default)]
pub struct SoundState {
    cancelled: Mutex<Option<String>>,
}

fn check(id: &str) -> Result<&str, String> {
    if (1..=64).contains(&id.len())
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        Ok(id)
    } else {
        Err("That is not the name of a recording.".into())
    }
}

pub fn root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("studio-sounds"))
}

fn folder(app: &AppHandle, project: &str) -> Result<PathBuf, String> {
    Ok(root(app)?.join(check(project)?))
}

pub fn wav_path(app: &AppHandle, project: &str, id: &str) -> Result<PathBuf, String> {
    Ok(folder(app, project)?.join(format!("{}.wav", check(id)?)))
}

fn cannot(what: &str, path: &Path, error: std::io::Error) -> String {
    if error.raw_os_error() == Some(28) {
        return "The disk is full. Free some space, then go on.".into();
    }
    format!("Cannot {what} {}: {error}", path.display())
}

/* ------------------------------------------------------------------ WAV -- */

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Shape {
    pub rate: u32,
    pub channels: u16,
    pub bits: u16,
    pub frames: u64,
}

impl Shape {
    fn align(&self) -> u64 {
        u64::from(self.channels) * u64::from(self.bits) / 8
    }
}

fn header(shape: Shape) -> Vec<u8> {
    let align = shape.align();
    let data = shape.frames * align;
    let long = data + HEADER > u64::from(u32::MAX);
    let mut out = Vec::with_capacity(HEADER as usize);
    out.extend(if long { b"RF64" } else { b"RIFF" });
    let size = |v: u64| if long { u32::MAX } else { v as u32 };
    out.extend(size(HEADER - 8 + data + data % 2).to_le_bytes());
    out.extend(b"WAVE");
    if long {
        out.extend(b"ds64");
        out.extend(28u32.to_le_bytes());
        out.extend((HEADER - 8 + data + data % 2).to_le_bytes());
        out.extend(data.to_le_bytes());
        out.extend(shape.frames.to_le_bytes());
        out.extend(0u32.to_le_bytes());
    } else {
        out.extend(b"JUNK");
        out.extend(28u32.to_le_bytes());
        out.extend([0u8; 28]);
    }
    out.extend(b"fmt ");
    out.extend(16u32.to_le_bytes());
    out.extend(1u16.to_le_bytes());
    out.extend(shape.channels.to_le_bytes());
    out.extend(shape.rate.to_le_bytes());
    out.extend((shape.rate * align as u32).to_le_bytes());
    out.extend((align as u16).to_le_bytes());
    out.extend(shape.bits.to_le_bytes());
    out.extend(b"data");
    out.extend(size(data).to_le_bytes());
    out
}

/// What a recording is, counted from the file itself, so one that was cut off by a crash is whole too.
fn shape_of(path: &Path) -> Result<Shape, String> {
    let mut file =
        File::open(path).map_err(|_| "This recording is no longer there.".to_string())?;
    let mut head = [0u8; HEADER as usize];
    file.read_exact(&mut head)
        .map_err(|_| "This recording is empty.".to_string())?;
    if &head[8..12] != b"WAVE" || &head[48..52] != b"fmt " || &head[72..76] != b"data" {
        return Err("This recording was not made by the studio.".into());
    }
    let word = |at: usize| u16::from_le_bytes([head[at], head[at + 1]]);
    let mut shape = Shape {
        rate: u32::from_le_bytes([head[60], head[61], head[62], head[63]]),
        channels: word(58),
        bits: word(70),
        frames: 0,
    };
    if shape.align() == 0 {
        return Err("This recording is damaged.".into());
    }
    let size = file.metadata().map(|m| m.len()).unwrap_or(HEADER);
    shape.frames = size.saturating_sub(HEADER) / shape.align();
    Ok(shape)
}

fn create(path: &Path, channels: u16, bits: u16) -> Result<(), String> {
    if !(1..=2).contains(&channels) || !matches!(bits, 16 | 24) {
        return Err("A recording has one or two channels of 16 or 24 bits.".into());
    }
    if let Some(parent) = path.parent() {
        create_private_dir(parent).map_err(|e| cannot("make", parent, e))?;
    }
    fs::write(
        path,
        header(Shape {
            rate: RATE,
            channels,
            bits,
            frames: 0,
        }),
    )
    .map_err(|e| cannot("write", path, e))
}

/// Writes the lengths into the header once the last piece is there.
fn finish(path: &Path) -> Result<Shape, String> {
    let shape = shape_of(path)?;
    let mut file = OpenOptions::new()
        .write(true)
        .open(path)
        .map_err(|e| cannot("write", path, e))?;
    file.write_all(&header(shape))
        .map_err(|e| cannot("write", path, e))?;
    // A half-written last frame would put the channels out of step.
    let whole = HEADER + shape.frames * shape.align();
    file.set_len(whole).map_err(|e| cannot("write", path, e))?;
    Ok(shape)
}

/* -------------------------------------------------------------- waveforms -- */

/// The waveform picture that peaks.ts reads: lowest, highest and average level per 256 frames.
#[derive(Default)]
struct Peaks {
    min: Vec<i8>,
    max: Vec<i8>,
    rms: Vec<u8>,
    low: f32,
    high: f32,
    sum: f64,
    count: usize,
    frames: u64,
}

impl Peaks {
    fn push(&mut self, frame: &[f32]) {
        for &s in frame {
            self.low = self.low.min(s);
            self.high = self.high.max(s);
            self.sum += f64::from(s) * f64::from(s);
        }
        self.frames += 1;
        self.count += 1;
        if self.count == PEAK_STEP {
            self.close(frame.len());
        }
    }
    fn close(&mut self, channels: usize) {
        self.min.push((self.low * 127.0).floor().max(-127.0) as i8);
        self.max.push((self.high * 127.0).ceil().min(127.0) as i8);
        let mean = self.sum / (self.count * channels) as f64;
        self.rms.push(if mean <= 0.0 {
            0
        } else {
            (255.0 + 20.0 * mean.log10()).round().clamp(0.0, 255.0) as u8
        });
        self.low = 0.0;
        self.high = 0.0;
        self.sum = 0.0;
        self.count = 0;
    }
    fn pack(mut self, channels: usize) -> Vec<u8> {
        if self.count > 0 {
            self.close(channels);
        }
        let mut out = Vec::with_capacity(16 + self.min.len() * 3);
        out.extend(0x314b_5042u32.to_le_bytes());
        out.extend((self.frames as f64).to_le_bytes());
        out.extend((self.min.len() as u32).to_le_bytes());
        out.extend(self.min.iter().map(|v| *v as u8));
        out.extend(self.max.iter().map(|v| *v as u8));
        out.extend(&self.rms);
        out
    }
}

/* ------------------------------------------------------- bringing sound in -- */

/// Takes sound in pieces, one slice per channel, and writes it as 24-bit WAV with its waveform picture.
struct Writer {
    file: BufWriter<File>,
    peaks: Peaks,
    channels: usize,
}

impl Writer {
    fn new(path: &Path, channels: usize) -> Result<Writer, String> {
        create(path, channels as u16, 24)?;
        let file = OpenOptions::new()
            .append(true)
            .open(path)
            .map_err(|e| cannot("write", path, e))?;
        Ok(Writer {
            file: BufWriter::with_capacity(1 << 18, file),
            peaks: Peaks::default(),
            channels,
        })
    }
    fn write(&mut self, data: &[Vec<f32>]) -> Result<(), String> {
        let left = &data[0];
        for (a, b) in left.iter().zip(data.get(1).unwrap_or(left)) {
            let frame = [a.clamp(-1.0, 1.0), b.clamp(-1.0, 1.0)];
            for s in &frame[..self.channels] {
                // The scale the studio reads with, so that a 24-bit file is kept bit for bit.
                let q = (f64::from(*s) * 8_388_608.0).round().min(8_388_607.0) as i32;
                self.file
                    .write_all(&q.to_le_bytes()[..3])
                    .map_err(|e| cannot("write", Path::new("the recording"), e))?;
            }
            self.peaks.push(&frame[..self.channels]);
        }
        Ok(())
    }
    fn end(mut self) -> Result<Vec<u8>, String> {
        self.file
            .flush()
            .map_err(|e| cannot("write", Path::new("the recording"), e))?;
        Ok(self.peaks.pack(self.channels))
    }
}

/// Changes the rate of sound that comes in pieces.
struct Rate {
    engine: Option<rubato::FftFixedIn<f32>>,
    waiting: Vec<Vec<f32>>,
    /// Frames still to leave out at the start (the filter's delay), and frames wanted in all.
    skip: usize,
    taken: u64,
    given: u64,
    from: u32,
}

const CHUNK: usize = 2048;

impl Rate {
    fn new(from: u32, channels: usize) -> Result<Rate, String> {
        use rubato::Resampler;
        let engine = if from == RATE {
            None
        } else {
            Some(
                rubato::FftFixedIn::<f32>::new(from as usize, RATE as usize, CHUNK, 2, channels)
                    .map_err(|e| e.to_string())?,
            )
        };
        let skip = engine.as_ref().map_or(0, Resampler::output_delay);
        Ok(Rate {
            engine,
            waiting: vec![Vec::new(); channels],
            skip,
            taken: 0,
            given: 0,
            from,
        })
    }
    fn push(&mut self, data: Vec<Vec<f32>>, out: &mut Writer) -> Result<(), String> {
        use rubato::Resampler;
        self.taken += data[0].len() as u64;
        let Some(engine) = self.engine.as_mut() else {
            return out.write(&data);
        };
        for (w, d) in self.waiting.iter_mut().zip(&data) {
            w.extend_from_slice(d);
        }
        let mut done = Vec::new();
        while self.waiting[0].len() >= engine.input_frames_next() {
            let n = engine.input_frames_next();
            let piece: Vec<Vec<f32>> = self
                .waiting
                .iter_mut()
                .map(|w| w.drain(..n).collect())
                .collect();
            done.push(engine.process(&piece, None).map_err(|e| e.to_string())?);
        }
        for piece in done {
            self.give(piece, out)?;
        }
        Ok(())
    }
    fn give(&mut self, mut piece: Vec<Vec<f32>>, out: &mut Writer) -> Result<(), String> {
        let wanted = self.taken * u64::from(RATE) / u64::from(self.from);
        let skip = self.skip.min(piece[0].len());
        self.skip -= skip;
        for c in &mut piece {
            c.drain(..skip);
            c.truncate((wanted - self.given.min(wanted)) as usize);
        }
        self.given += piece[0].len() as u64;
        out.write(&piece)
    }
    fn end(&mut self, out: &mut Writer) -> Result<(), String> {
        use rubato::Resampler;
        let rest = std::mem::take(&mut self.waiting);
        let Some(engine) = self.engine.as_mut() else {
            return Ok(());
        };
        // The resampler takes no empty piece: often nothing is left, as AAC comes in even pieces too.
        let last = if rest.first().is_some_and(|c| !c.is_empty()) {
            engine
                .process_partial(Some(&rest), None)
                .map_err(|e| e.to_string())?
        } else {
            Vec::new()
        };
        let flush = engine
            .process_partial::<Vec<f32>>(None, None)
            .map_err(|e| e.to_string())?;
        if !last.is_empty() {
            self.give(last, out)?;
        }
        self.give(flush, out)
    }
}

/// Reads a file with the decoders built into Benchtop: MP3, M4A, FLAC, WAV, OGG Vorbis and others.
fn read_builtin(path: &Path, to: &Path, progress: &dyn Fn(f64) -> bool) -> Result<Vec<u8>, String> {
    use symphonia::core::audio::SampleBuffer;
    use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
    use symphonia::core::errors::Error;
    use symphonia::core::formats::FormatOptions;
    use symphonia::core::io::MediaSourceStream;
    use symphonia::core::meta::MetadataOptions;
    use symphonia::core::probe::Hint;

    let file = File::open(path).map_err(|e| cannot("read", path, e))?;
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(&ext.to_ascii_lowercase());
    }
    let options = FormatOptions {
        enable_gapless: true,
        ..Default::default()
    };
    let mut format = symphonia::default::get_probe()
        .format(
            &hint,
            MediaSourceStream::new(Box::new(file), Default::default()),
            &options,
            &MetadataOptions::default(),
        )
        .map_err(|e| format!("its format is not known here ({e})"))?
        .format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL && t.codec_params.sample_rate.is_some())
        .ok_or("there is no sound in it")?;
    let id = track.id;
    let total = track.codec_params.n_frames.unwrap_or(0);
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("its codec is not known here ({e})"))?;
    let mut target: Option<(Writer, Rate, usize)> = None;
    let mut buffer: Option<SampleBuffer<f32>> = None;
    let mut seen = 0u64;
    let mut reported = 0u64;
    loop {
        let packet = match format.next_packet() {
            Ok(packet) => packet,
            Err(Error::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(Error::ResetRequired) => break,
            Err(e) => return Err(format!("it is damaged ({e})")),
        };
        if packet.track_id() != id {
            continue;
        }
        let decoded = match decoder.decode(&packet) {
            Ok(decoded) => decoded,
            Err(Error::DecodeError(_)) => continue,
            Err(e) => return Err(format!("it is damaged ({e})")),
        };
        let spec = *decoded.spec();
        let count = spec.channels.count().max(1);
        let samples =
            buffer.get_or_insert_with(|| SampleBuffer::new(decoded.capacity() as u64, spec));
        if samples.capacity() < decoded.capacity() * count {
            *samples = SampleBuffer::new(decoded.capacity() as u64, spec);
        }
        samples.copy_interleaved_ref(decoded);
        if target.is_none() {
            let keep = count.min(2);
            target = Some((Writer::new(to, keep)?, Rate::new(spec.rate, keep)?, count));
        }
        let (writer, rate, had) = target.as_mut().expect("just made");
        if *had != count {
            return Err("it changes its number of channels on the way".into());
        }
        rate.push(split(samples.samples(), count), writer)?;
        seen += (samples.samples().len() / count) as u64;
        if seen - reported > u64::from(spec.rate) * 5 {
            reported = seen;
            let part = if total > 0 {
                (seen as f64 / total as f64).min(1.0)
            } else {
                0.0
            };
            if !progress(part) {
                return Err("Stopped.".into());
            }
        }
    }
    let Some((mut writer, mut rate, _)) = target else {
        return Err("there is no sound in it".into());
    };
    rate.end(&mut writer)?;
    writer.end()
}

/// Interleaved samples to one list per channel: mono and stereo as they are, more folded into stereo.
fn split(samples: &[f32], count: usize) -> Vec<Vec<f32>> {
    let frames = samples.len() / count;
    match count {
        1 => vec![samples.to_vec()],
        2 => {
            let mut out = vec![Vec::with_capacity(frames), Vec::with_capacity(frames)];
            for f in samples.chunks_exact(2) {
                out[0].push(f[0]);
                out[1].push(f[1]);
            }
            out
        }
        _ => {
            let mut out = vec![Vec::with_capacity(frames), Vec::with_capacity(frames)];
            for f in samples.chunks_exact(count) {
                let centre = f[2] * 0.707;
                let (l, r) = if count > 5 {
                    (f[4] * 0.5, f[5] * 0.5)
                } else {
                    (0.0, 0.0)
                };
                out[0].push((f[0] + centre + l) * 0.6);
                out[1].push((f[1] + centre + r) * 0.6);
            }
            out
        }
    }
}

/// Reads any other sound or video with FFmpeg, when it is installed.
fn read_ffmpeg(path: &Path, to: &Path, progress: &dyn Fn(f64) -> bool) -> Result<Vec<u8>, String> {
    let ffmpeg =
        find_program("ffmpeg").ok_or("FFmpeg, which reads more formats, is not installed")?;
    let (channels, seconds) = find_program("ffprobe")
        .and_then(|probe| {
            crate::convert::quiet_command(&probe)
                .args(["-v", "error", "-select_streams", "a:0", "-show_entries"])
                .args(["stream=channels:format=duration", "-of", "json"])
                .arg(path)
                .output()
                .ok()
        })
        .and_then(|out| serde_json::from_slice::<Value>(&out.stdout).ok())
        .map(|v| {
            (
                v["streams"][0]["channels"].as_u64().unwrap_or(1),
                v["format"]["duration"]
                    .as_str()
                    .and_then(|d| d.parse::<f64>().ok())
                    .unwrap_or(0.0),
            )
        })
        .unwrap_or((1, 0.0));
    let keep = channels.clamp(1, 2) as usize;
    let mut child = crate::convert::quiet_command(&ffmpeg)
        .args(["-nostdin", "-hide_banner", "-loglevel", "error", "-i"])
        .arg(path)
        .args(["-map", "0:a:0", "-vn", "-ac", &keep.to_string()])
        .args(["-ar", &RATE.to_string(), "-f", "f32le", "-"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("FFmpeg could not start: {e}"))?;
    let mut stdout = child.stdout.take().ok_or("FFmpeg gave nothing")?;
    let mut stderr = child.stderr.take();
    let said = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(s) = stderr.as_mut() {
            let _ = s.read_to_string(&mut text);
        }
        text
    });
    let mut writer = Writer::new(to, keep)?;
    let mut bytes = vec![0u8; 4 * keep * 65_536];
    let mut frames = 0u64;
    loop {
        let mut have = 0;
        while have < bytes.len() {
            match stdout.read(&mut bytes[have..]) {
                Ok(0) => break,
                Ok(n) => have += n,
                Err(e) => return Err(format!("FFmpeg stopped: {e}")),
            }
        }
        let samples: Vec<f32> = bytes[..have]
            .chunks_exact(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect();
        writer.write(&split(&samples, keep))?;
        frames += (samples.len() / keep) as u64;
        let part = if seconds > 0.0 {
            (frames as f64 / f64::from(RATE) / seconds).min(1.0)
        } else {
            0.0
        };
        if !progress(part) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Stopped.".into());
        }
        if have < bytes.len() {
            break;
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let said = said.join().unwrap_or_default();
    if !status.success() || frames == 0 {
        let line = said.lines().last().unwrap_or("there is no sound in it");
        return Err(format!("FFmpeg says: {line}"));
    }
    writer.end()
}

/// Any file's sound as a recording of the studio, with its waveform picture beside it.
pub fn import(path: &Path, to: &Path, progress: &dyn Fn(f64) -> bool) -> Result<Shape, String> {
    let peaks = match read_builtin(path, to, progress) {
        Ok(peaks) => peaks,
        Err(first) if first == "Stopped." => {
            let _ = fs::remove_file(to);
            return Err(first);
        }
        Err(first) => read_ffmpeg(path, to, progress).map_err(|second| {
            let _ = fs::remove_file(to);
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            if second == "Stopped." {
                second
            } else {
                format!("{name} could not be read: {first}; {second}.")
            }
        })?,
    };
    let side = to.with_extension("peaks");
    fs::write(&side, peaks).map_err(|e| cannot("write", &side, e))?;
    finish(to)
}

/* --------------------------------------------------------------- commands -- */

fn raw<'a>(request: &'a Request<'_>) -> Result<&'a [u8], String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        InvokeBody::Json(_) => Err("The sound did not arrive.".into()),
    }
}
fn named(request: &Request<'_>, name: &str) -> Result<Value, String> {
    let text = request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .ok_or("The request is incomplete.")?;
    let text = percent_encoding::percent_decode_str(text).decode_utf8_lossy();
    serde_json::from_str(&text).map_err(|e| format!("The request is damaged: {e}"))
}
fn field<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or_default()
}
async fn off<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn sound_create(
    app: AppHandle,
    project: String,
    id: String,
    channels: u16,
    bits: u16,
) -> Result<(), String> {
    let path = wav_path(&app, &project, &id)?;
    if path.exists() {
        return Err("There is a recording with this name already.".into());
    }
    off(move || create(&path, channels, bits)).await
}

/// The next piece of a recording: interleaved samples in the request's body.
#[tauri::command]
pub fn sound_append(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let to = named(&request, "x-sound")?;
    let path = wav_path(&app, field(&to, "project"), field(&to, "id"))?;
    let mut file = OpenOptions::new()
        .append(true)
        .open(&path)
        .map_err(|e| cannot("write", &path, e))?;
    file.write_all(raw(&request)?)
        .map_err(|e| cannot("write", &path, e))
}

#[tauri::command]
pub async fn sound_finish(app: AppHandle, project: String, id: String) -> Result<Shape, String> {
    let path = wav_path(&app, &project, &id)?;
    off(move || finish(&path)).await
}

#[tauri::command]
pub fn sound_info(app: AppHandle, project: String, id: String) -> Result<Option<Shape>, String> {
    let path = wav_path(&app, &project, &id)?;
    if !path.is_file() {
        return Ok(None);
    }
    shape_of(&path).map(Some)
}

/// Samples from a recording, as they are kept; shorter than asked for at its end.
#[tauri::command]
pub async fn sound_read(
    app: AppHandle,
    project: String,
    id: String,
    from: u64,
    count: u64,
) -> Result<Response, String> {
    let path = wav_path(&app, &project, &id)?;
    off(move || {
        let shape = shape_of(&path)?;
        let from = from.min(shape.frames);
        let count = count.min(shape.frames - from).min(u64::from(RATE) * 600);
        let mut bytes = vec![0u8; (count * shape.align()) as usize];
        let mut file = File::open(&path).map_err(|e| cannot("read", &path, e))?;
        file.seek(SeekFrom::Start(HEADER + from * shape.align()))
            .and_then(|_| file.read_exact(&mut bytes))
            .map_err(|e| cannot("read", &path, e))?;
        Ok(Response::new(bytes))
    })
    .await
}

/// A small file kept beside a recording or a project (a waveform picture, a cover).
fn side(app: &AppHandle, project: &str, name: &str) -> Result<PathBuf, String> {
    let ok = name
        .rsplit_once('.')
        .is_some_and(|(stem, ext)| check(stem).is_ok() && check(ext).is_ok() && ext != "wav");
    if !ok {
        return Err("That is not the name of a file of the studio.".into());
    }
    Ok(folder(app, project)?.join(name))
}

#[tauri::command]
pub fn sound_side_put(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let to = named(&request, "x-sound")?;
    let path = side(&app, field(&to, "project"), field(&to, "name"))?;
    if let Some(parent) = path.parent() {
        create_private_dir(parent).map_err(|e| cannot("make", parent, e))?;
    }
    fs::write(&path, raw(&request)?).map_err(|e| cannot("write", &path, e))
}

#[tauri::command]
pub fn sound_side_get(app: AppHandle, project: String, name: String) -> Result<Response, String> {
    let path = side(&app, &project, &name)?;
    Ok(Response::new(fs::read(path).unwrap_or_default()))
}

#[derive(Serialize)]
pub struct Kept {
    pub id: String,
    pub bytes: u64,
    pub frames: u64,
    /// Seconds since 1970.
    pub made: u64,
}

fn list(folder: &Path) -> Vec<Kept> {
    let Ok(entries) = fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut out: Vec<Kept> = entries
        .flatten()
        .filter_map(|e| {
            let path = e.path();
            if path.extension().and_then(|x| x.to_str()) != Some("wav") {
                return None;
            }
            let meta = e.metadata().ok()?;
            Some(Kept {
                id: path.file_stem()?.to_str()?.to_string(),
                bytes: meta.len(),
                frames: shape_of(&path).map(|s| s.frames).unwrap_or(0),
                made: meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_secs()),
            })
        })
        .collect();
    out.sort_by_key(|k| k.made);
    out
}

#[tauri::command]
pub async fn sound_list(app: AppHandle, project: String) -> Result<Vec<Kept>, String> {
    let folder = folder(&app, &project)?;
    off(move || Ok(list(&folder))).await
}

#[tauri::command]
pub async fn sound_remove(app: AppHandle, project: String, ids: Vec<String>) -> Result<(), String> {
    let paths = ids
        .iter()
        .map(|id| wav_path(&app, &project, id))
        .collect::<Result<Vec<_>, _>>()?;
    off(move || {
        for path in paths {
            let _ = fs::remove_file(path.with_extension("peaks"));
            if path.exists() {
                fs::remove_file(&path).map_err(|e| cannot("remove", &path, e))?;
            }
        }
        Ok(())
    })
    .await
}

/// Forgets a whole project's recordings.
#[tauri::command]
pub async fn sound_forget(app: AppHandle, project: String) -> Result<(), String> {
    let folder = folder(&app, &project)?;
    off(move || {
        if folder.is_dir() {
            fs::remove_dir_all(&folder).map_err(|e| cannot("remove", &folder, e))?;
        }
        Ok(())
    })
    .await
}

/// Shows the project's recordings in the file manager.
#[tauri::command]
pub fn sound_reveal(app: AppHandle, project: String) -> Result<(), String> {
    let folder = folder(&app, &project)?;
    let first = list(&folder)
        .last()
        .map(|k| folder.join(format!("{}.wav", k.id)));
    match first {
        Some(path) => reveal_path(&path),
        None => Err("This project has no recordings yet.".into()),
    }
}

/// Brings in a file chosen in the system's dialog (or dropped on the window) as a recording.
#[tauri::command]
pub async fn sound_import(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    state: State<'_, SoundState>,
    token: String,
    project: String,
    id: String,
) -> Result<Shape, String> {
    let path = picked
        .path(&token)
        .ok_or("Choose the file again; this one is no longer available.")?;
    let to = wav_path(&app, &project, &id)?;
    if let Some(parent) = to.parent() {
        create_private_dir(parent).map_err(|e| cannot("make", parent, e))?;
    }
    state.cancelled.lock().expect("sounds").take();
    let shell = app.clone();
    off(move || {
        let report = |fraction: f64| {
            let _ = shell.emit("sound-progress", json!({"id": id, "fraction": fraction}));
            let state = shell.state::<SoundState>();
            let stop = state.cancelled.lock().expect("sounds");
            stop.as_deref() != Some(id.as_str())
        };
        import(&path, &to, &report)
    })
    .await
}

#[tauri::command]
pub fn sound_cancel(id: String, state: State<'_, SoundState>, convert: State<'_, ConvertState>) {
    *state.cancelled.lock().expect("sounds") = Some(id.clone());
    crate::convert::convert_cancel(id, convert);
}

/// A recording as a file for the tools that take files (the transcriber, for one).
#[tauri::command]
pub fn sound_token(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    project: String,
    id: String,
) -> Result<PickedFile, String> {
    let path = wav_path(&app, &project, &id)?;
    let size = fs::metadata(&path)
        .map(|m| m.len())
        .map_err(|_| "This recording is no longer there.".to_string())?;
    Ok(PickedFile {
        name: format!("{id}.wav"),
        size,
        folder: String::new(),
        token: picked.register(path),
    })
}

/* -------------------------------------------------------- finished files -- */

/// A name that every system accepts, for the folder or file of a finished book.
pub fn clean_name(name: &str) -> String {
    let text: String = name
        .chars()
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                ' '
            } else {
                c
            }
        })
        .collect();
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let text: String = text.trim_matches(['.', ' ']).chars().take(120).collect();
    if text.is_empty() {
        "Untitled".into()
    } else {
        text
    }
}

/// Where the finished files go: a folder (a new one with this name inside the one chosen), or one file.
#[tauri::command]
pub async fn sound_out_pick(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    name: String,
    file: bool,
) -> Result<Option<Value>, String> {
    let name = clean_name(&name);
    let test = std::env::var_os("BENCHTOP_TEST_FOLDER")
        .map(PathBuf::from)
        .filter(|path| path.is_dir());
    let path = if file {
        match test {
            Some(folder) => folder.join(&name),
            None => {
                let mut dialog = app.dialog().file().set_file_name(&name);
                if let Some(ext) = Path::new(&name).extension().and_then(|e| e.to_str()) {
                    dialog = dialog.add_filter(ext.to_uppercase(), &[ext]);
                }
                match dialog.blocking_save_file() {
                    Some(path) => path.into_path().map_err(|e| e.to_string())?,
                    None => return Ok(None),
                }
            }
        }
    } else {
        let base = match test {
            Some(folder) => folder,
            None => match app.dialog().file().blocking_pick_folder() {
                Some(folder) => folder.into_path().map_err(|e| e.to_string())?,
                None => return Ok(None),
            },
        };
        // Choosing last time's folder itself writes into it again, not into a second one inside.
        let path = if base.file_name().and_then(|n| n.to_str()) == Some(name.as_str()) {
            base
        } else {
            base.join(&name)
        };
        fs::create_dir_all(&path).map_err(|e| cannot("make", &path, e))?;
        path
    };
    let shown = path.to_string_lossy().into_owned();
    Ok(Some(json!({"token": picked.register(path), "path": shown})))
}

/// A place inside the chosen folder, or the chosen file itself when `rel` is empty.
fn inside(base: &Path, rel: &str) -> Result<PathBuf, String> {
    if rel.is_empty() {
        return Ok(base.to_path_buf());
    }
    let path = Path::new(rel);
    if rel.contains(['\\', ':'])
        || path
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err(format!("“{rel}” is not a place inside the folder."));
    }
    Ok(base.join(path))
}

/// Writes a finished file, whole or piece after piece.
#[tauri::command]
pub fn sound_out_write(request: Request<'_>, picked: State<'_, PickedFiles>) -> Result<(), String> {
    let to = named(&request, "x-out")?;
    let base = picked
        .path(field(&to, "token"))
        .ok_or("Choose the folder again.")?;
    let path = inside(&base, field(&to, "path"))?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| cannot("make", parent, e))?;
    }
    let bytes = raw(&request)?;
    let done = if to["append"].as_bool() == Some(true) {
        OpenOptions::new()
            .append(true)
            .create(true)
            .open(&path)
            .and_then(|mut f| f.write_all(bytes))
    } else {
        fs::write(&path, bytes)
    };
    done.map_err(|e| cannot("write", &path, e))
}

/// The size of a file that is in the chosen folder already, so that what has not changed is not made again.
#[tauri::command]
pub fn sound_out_size(
    token: String,
    path: String,
    picked: State<'_, PickedFiles>,
) -> Result<Option<u64>, String> {
    let base = picked.path(&token).ok_or("Choose the folder again.")?;
    Ok(fs::metadata(inside(&base, &path)?)
        .ok()
        .filter(|m| m.is_file())
        .map(|m| m.len()))
}

#[tauri::command]
pub fn sound_out_reveal(token: String, picked: State<'_, PickedFiles>) -> Result<(), String> {
    let path = picked.path(&token).ok_or("Choose the folder again.")?;
    reveal_path(&path)
}

#[derive(Clone, Debug, Deserialize)]
pub struct Chapter {
    /// Milliseconds.
    pub start: u64,
    pub end: u64,
    pub title: String,
}

#[derive(Debug, Deserialize)]
pub struct Encode {
    pub id: String,
    pub project: String,
    pub sound: String,
    pub token: String,
    #[serde(default)]
    pub path: String,
    pub format: String,
    /// kbit/s.
    pub bitrate: u32,
    #[serde(default)]
    pub tags: Vec<(String, String)>,
    #[serde(default)]
    pub chapters: Vec<Chapter>,
    /// Name of a JPEG or PNG kept with the project.
    #[serde(default)]
    pub cover: Option<String>,
}

/// Tags and chapters the way FFmpeg reads them.
pub fn metadata(tags: &[(String, String)], chapters: &[Chapter]) -> String {
    let escape = |text: &str| {
        let mut out = String::new();
        for c in text.chars() {
            if matches!(c, '=' | ';' | '#' | '\\' | '\n') {
                out.push('\\');
            }
            if c != '\r' && c != '\0' {
                out.push(c);
            }
        }
        out
    };
    let mut out = String::from(";FFMETADATA1\n");
    for (key, value) in tags {
        let known = !key.is_empty()
            && key
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | ' '));
        if known && !value.trim().is_empty() {
            out.push_str(&format!("{key}={}\n", escape(value)));
        }
    }
    for c in chapters {
        out.push_str(&format!(
            "[CHAPTER]\nTIMEBASE=1/1000\nSTART={}\nEND={}\ntitle={}\n",
            c.start,
            c.end.max(c.start + 1),
            escape(&c.title)
        ));
    }
    out
}

/// The file FFmpeg makes for each choice: its extension, codec and rate.
fn codec(format: &str, bitrate: u32) -> Result<(&'static str, Vec<OsString>), String> {
    let rate = format!("{}k", bitrate.clamp(16, 320));
    let list: (&str, Vec<&str>) = match format {
        "m4b" => (
            "m4b",
            vec!["-c:a", "aac", "-b:a", &rate, "-movflags", "+faststart"],
        ),
        "m4a" => (
            "m4a",
            vec!["-c:a", "aac", "-b:a", &rate, "-movflags", "+faststart"],
        ),
        "opus" => (
            "opus",
            vec!["-c:a", "libopus", "-b:a", &rate, "-ar", "48000"],
        ),
        "ogg" => ("ogg", vec!["-c:a", "libvorbis", "-b:a", &rate]),
        "flac" => ("flac", vec!["-c:a", "flac", "-sample_fmt", "s16"]),
        _ => return Err("That is not a format the studio writes.".into()),
    };
    Ok((list.0, list.1.into_iter().map(OsString::from).collect()))
}

fn encode(
    state: &ConvertState,
    job: &Encode,
    source: &Path,
    cover: Option<&Path>,
    output: &Path,
    progress: &dyn Fn(f64),
) -> Result<u64, String> {
    let shape = finish(source)?;
    let (ext, codec) = codec(&job.format, job.bitrate)?;
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let scratch = source.with_file_name(format!("meta-{nanos:x}.txt"));
    let mut tags = job.tags.clone();
    let own_chapters = !matches!(ext, "m4b" | "m4a");
    if own_chapters {
        // Players read these tags.  FFmpeg leaves chapters out of FLAC files, and in Ogg ones it
        // rounds a start such as 2.5 s up to 3.5 s.
        for (i, c) in job.chapters.iter().enumerate() {
            let t = c.start;
            let clock = format!(
                "{:02}:{:02}:{:02}.{:03}",
                t / 3_600_000,
                t / 60_000 % 60,
                t / 1000 % 60,
                t % 1000
            );
            tags.push((format!("CHAPTER{:03}", i + 1), clock));
            tags.push((format!("CHAPTER{:03}NAME", i + 1), c.title.clone()));
        }
    }
    fs::write(&scratch, metadata(&tags, &job.chapters))
        .map_err(|e| cannot("write", &scratch, e))?;
    let mut inputs = vec![source.to_path_buf(), scratch.clone()];
    let picture = cover.filter(|_| matches!(ext, "m4b" | "m4a" | "flac"));
    if let Some(picture) = picture {
        inputs.push(picture.to_path_buf());
    }
    let chapters = if own_chapters { "-1" } else { "1" };
    let mut args: Vec<OsString> = [
        "-map",
        "0:a",
        "-map_metadata",
        "1",
        "-map_chapters",
        chapters,
    ]
    .iter()
    .map(OsString::from)
    .collect();
    if picture.is_some() {
        args.extend(
            [
                "-map",
                "2:v",
                "-c:v",
                "copy",
                "-disposition:v:0",
                "attached_pic",
            ]
            .iter()
            .map(OsString::from),
        );
    }
    args.extend(codec);
    let seconds = shape.frames as f64 / f64::from(shape.rate);
    let result = ffmpeg_plan(&inputs, args, ext, Some(seconds)).and_then(|plan| {
        if let Some(parent) = output.parent() {
            fs::create_dir_all(parent).map_err(|e| cannot("make", parent, e))?;
        }
        run_plan(state, &job.id, &plan, output, progress)
    });
    let _ = fs::remove_file(&scratch);
    result?;
    Ok(fs::metadata(output).map(|m| m.len()).unwrap_or(0))
}

/// Encodes a finished mix kept as a recording with FFmpeg: M4B and M4A, Opus, Ogg Vorbis or FLAC,
/// with its tags, chapters and cover.  Returns the file's size.
#[tauri::command]
pub async fn sound_encode(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    job: Encode,
) -> Result<u64, String> {
    let base = picked.path(&job.token).ok_or("Choose the folder again.")?;
    let output = inside(&base, &job.path)?;
    let source = wav_path(&app, &job.project, &job.sound)?;
    let cover = job
        .cover
        .as_deref()
        .map(|name| side(&app, &job.project, name))
        .transpose()?
        .filter(|p| p.is_file());
    let shell = app.clone();
    off(move || {
        let report = |fraction: f64| {
            let _ = shell.emit(
                "sound-progress",
                json!({"id": job.id, "fraction": fraction}),
            );
        };
        let state = shell.state::<ConvertState>();
        encode(&state, &job, &source, cover.as_deref(), &output, &report)
    })
    .await
}

#[cfg(test)]
#[path = "sounds_tests.rs"]
mod tests;
