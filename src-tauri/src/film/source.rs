//! Films as a row of pictures.  FFmpeg reads the file and sends its frames through a pipe, at the
//! size and in the rhythm that the project wants; whoever asks for one frame after another gets
//! them without a new start.

use std::collections::VecDeque;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{sync_channel, Receiver};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::paint::{draw, Draw, Picture};

/// What is in a file.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Shape {
    /// film, picture or sound.
    pub kind: String,
    /// As it is seen: turned upright, with square pixels.
    pub width: usize,
    pub height: usize,
    pub seconds: f64,
    pub fps: f64,
    pub audio: bool,
    pub alpha: bool,
    pub hdr: bool,
    /// The decoder that FFmpeg has to be told to use, for films that let light through.
    pub decoder: String,
    pub codec: String,
    /// The file does not say how its colours are meant.
    pub plain_colours: bool,
}

pub const PICTURES: [&str; 12] = [
    "png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "gif", "avif", "heic", "jxl", "tga",
];

pub fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}

fn fraction(text: &str) -> Option<f64> {
    let (a, b) = text.split_once(['/', ':']).unwrap_or((text, "1"));
    let (a, b): (f64, f64) = (a.parse().ok()?, b.parse().ok()?);
    let v = a / b;
    (v.is_finite() && v > 0.0).then_some(v)
}

/// Reads what FFprobe says as JSON (`-show_streams -show_format`).
pub fn shape_from(info: &Value, ext: &str) -> Result<Shape, String> {
    let streams = info["streams"].as_array().cloned().unwrap_or_default();
    let number = |v: &Value| {
        v.as_f64()
            .or_else(|| v.as_str().and_then(|s| s.parse::<f64>().ok()))
    };
    let mut s = Shape {
        audio: streams.iter().any(|x| x["codec_type"] == "audio"),
        seconds: number(&info["format"]["duration"]).unwrap_or(0.0),
        ..Default::default()
    };
    // The cover of a song is no film.
    let film = streams.iter().find(|x| {
        x["codec_type"] == "video" && x["disposition"]["attached_pic"].as_i64() != Some(1)
    });
    let Some(v) = film else {
        if !s.audio {
            return Err("There is neither a picture nor sound in this file.".into());
        }
        s.kind = "sound".into();
        return Ok(s);
    };
    let (mut w, mut h) = (
        number(&v["width"]).unwrap_or(0.0),
        number(&v["height"]).unwrap_or(0.0),
    );
    if let Some(sar) = v["sample_aspect_ratio"].as_str().and_then(fraction) {
        if (0.1..10.0).contains(&sar) {
            w *= sar;
        }
    }
    let turned = v["side_data_list"]
        .as_array()
        .into_iter()
        .flatten()
        .find_map(|x| number(&x["rotation"]))
        .or_else(|| number(&v["tags"]["rotate"]))
        .unwrap_or(0.0);
    if (turned.rem_euclid(180.0) - 90.0).abs() < 1.0 {
        std::mem::swap(&mut w, &mut h);
    }
    if w < 1.0 || h < 1.0 {
        return Err("The size of this film could not be read.".into());
    }
    s.width = w.round() as usize;
    s.height = h.round() as usize;
    s.codec = v["codec_name"].as_str().unwrap_or_default().into();
    let format = v["pix_fmt"].as_str().unwrap_or_default();
    s.alpha = [
        "yuva", "rgba", "argb", "bgra", "abgr", "gbrap", "ya8", "ya16", "pal8",
    ]
    .iter()
    .any(|x| format.starts_with(x));
    if v["tags"]["alpha_mode"]
        .as_str()
        .or(v["tags"]["ALPHA_MODE"].as_str())
        == Some("1")
    {
        s.alpha = true;
        s.decoder = match s.codec.as_str() {
            "vp9" => "libvpx-vp9",
            "vp8" => "libvpx",
            _ => "",
        }
        .into();
    }
    let transfer = v["color_transfer"].as_str().unwrap_or_default();
    s.hdr = matches!(transfer, "smpte2084" | "arib-std-b67");
    s.plain_colours = matches!(v["color_space"].as_str(), None | Some("unknown"));
    s.fps = v["avg_frame_rate"]
        .as_str()
        .and_then(fraction)
        .or_else(|| v["r_frame_rate"].as_str().and_then(fraction))
        .filter(|f| *f < 1000.0)
        .unwrap_or(25.0);
    if let Some(d) = number(&v["duration"]).filter(|d| *d > 0.0) {
        s.seconds = if s.audio { s.seconds.max(d) } else { d };
    }
    let one = number(&v["nb_frames"]) == Some(1.0) || s.seconds < 1.5 / s.fps.max(1.0);
    s.kind = if PICTURES.contains(&ext) && one {
        "picture"
    } else {
        "film"
    }
    .into();
    Ok(s)
}

pub fn probe(ffprobe: &Path, path: &Path) -> Result<Shape, String> {
    let out = crate::convert::quiet_command(ffprobe)
        .args([
            "-v",
            "error",
            "-show_streams",
            "-show_format",
            "-of",
            "json",
        ])
        .arg(path)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Could not start FFprobe: {e}"))?;
    let info: Value = serde_json::from_slice(&out.stdout).unwrap_or_default();
    if info["streams"].as_array().map_or(0, Vec::len) == 0 {
        let why = String::from_utf8_lossy(&out.stderr);
        let line = why.lines().last().unwrap_or("").trim().to_string();
        return Err(if line.is_empty() {
            "FFmpeg cannot read this file.".into()
        } else {
            format!("FFmpeg cannot read this file: {line}")
        });
    }
    shape_from(&info, &extension(path))
}
/// A still picture, upright.
pub fn still(ffmpeg: Option<&Path>, path: &Path) -> Result<Picture, String> {
    use image::ImageDecoder;
    let known = image::ImageReader::open(path)
        .and_then(|r| r.with_guessed_format())
        .map_err(|e| e.to_string())
        .and_then(|r| r.into_decoder().map_err(|e| e.to_string()))
        .and_then(|mut d| {
            let turn = d
                .orientation()
                .unwrap_or(image::metadata::Orientation::NoTransforms);
            let mut pic = image::DynamicImage::from_decoder(d).map_err(|e| e.to_string())?;
            pic.apply_orientation(turn);
            Ok(pic.into_rgba8())
        });
    match (known, ffmpeg) {
        (Ok(p), _) => {
            let (w, h) = (p.width() as usize, p.height() as usize);
            Ok(Picture::from_straight(w, h, p.into_raw(), true))
        }
        (Err(e), None) => Err(e),
        (Err(e), Some(ffmpeg)) => {
            let probe = crate::convert::quiet_command(ffmpeg)
                .args(["-v", "error", "-nostdin", "-i"])
                .arg(path)
                .args([
                    "-frames:v",
                    "1",
                    "-f",
                    "image2pipe",
                    "-c:v",
                    "png",
                    "pipe:1",
                ])
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .output()
                .map_err(|x| format!("Could not start FFmpeg: {x}"))?;
            let p = image::load_from_memory(&probe.stdout)
                .map_err(|_| format!("This picture cannot be read: {e}"))?
                .into_rgba8();
            let (w, h) = (p.width() as usize, p.height() as usize);
            Ok(Picture::from_straight(w, h, p.into_raw(), true))
        }
    }
}

/* ----------------------------------------------------------------- reading -- */

/// The filters that give one frame for every step of the project, first the one that is seen
/// at `at` seconds.  Returns where to start reading, and the filters.
pub fn plan(
    shape: &Shape,
    at: f64,
    step: f64,
    (w, h): (usize, usize),
    fine: bool,
    zscale: bool,
) -> (f64, String) {
    let fps = if shape.fps > 0.0 { shape.fps } else { 25.0 };
    let at = at.max(0.0);
    // The frame that is on the screen at this time began a little earlier.
    let first = (at * fps + 0.01).floor();
    let seek = ((first - 0.5) / fps).max(0.0);
    let before = at - seek;
    let mut f = String::new();
    if shape.hdr && zscale {
        f += "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,";
    }
    // One frame alone is the first that comes.
    if step > 0.0 {
        f += &format!("setpts=(PTS-{before:.6}/TB)/{step:.9}-0.02/TB,fps=1:start_time=0:round=up,");
    }
    f += &format!(
        "scale={w}:{h}:flags={}",
        if fine {
            "bicubic+accurate_rnd+full_chroma_int"
        } else {
            "bilinear+full_chroma_int"
        }
    );
    // Files that say nothing about their colours are meant as their size suggests.
    if shape.plain_colours && !shape.hdr {
        f += if shape.height >= 720 {
            ":in_color_matrix=bt709"
        } else {
            ":in_color_matrix=bt601"
        };
    }
    f += ",setsar=1,format=rgba";
    (seek, f)
}

struct Reader {
    clip: String,
    path: PathBuf,
    size: (usize, usize),
    from: f64,
    step: f64,
    /// Number of the frame that comes next.
    next: u64,
    last: Option<(u64, Arc<Picture>)>,
    ended: bool,
    frames: Receiver<Vec<u8>>,
    child: Child,
    alpha: bool,
    used: u64,
}

impl Drop for Reader {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Reader {
    fn same(&self, w: &Want) -> bool {
        self.clip == w.clip
            && self.path == w.path
            && self.size == w.size
            && (self.step - w.step.max(1e-6)).abs() < 1e-7
    }
    /// The number of the frame at this time, if it is one of this reader's.
    fn number(&self, at: f64) -> Option<u64> {
        let n = (at - self.from) / self.step;
        ((n - n.round()).abs() < 0.2 && n > -0.5).then(|| n.round().max(0.0) as u64)
    }
    fn get(&mut self, n: u64) -> Option<Arc<Picture>> {
        if let Some((k, pic)) = &self.last {
            if *k == n || (self.ended && n > *k) {
                return Some(pic.clone());
            }
        }
        while self.next <= n && !self.ended {
            match self.frames.recv() {
                Ok(data) => {
                    let k = self.next;
                    self.next += 1;
                    // Frames that are passed over need no work.
                    if k == n || self.last.is_none() {
                        let pic =
                            Picture::from_straight(self.size.0, self.size.1, data, self.alpha);
                        self.last = Some((k, Arc::new(pic)));
                    } else {
                        self.last = Some((
                            k,
                            Arc::new(Picture {
                                w: self.size.0,
                                h: self.size.1,
                                data,
                                solid: !self.alpha,
                            }),
                        ));
                    }
                }
                Err(_) => self.ended = true,
            }
        }
        self.last.as_ref().map(|(_, p)| p.clone())
    }
}

/// One wish for a frame.
pub struct Want<'a> {
    /// Whose frame it is: every clip reads for itself.
    pub clip: &'a str,
    pub path: &'a Path,
    pub shape: &'a Shape,
    /// Seconds into the film.
    pub at: f64,
    /// Seconds of the film from one frame of the project to the next; below 0 it runs backwards,
    /// at 0 it stands still.
    pub step: f64,
    pub size: (usize, usize),
}

/// Frames of a clip that runs backwards, read ahead in forward order.
struct Ahead {
    clip: String,
    size: (usize, usize),
    row: Vec<(f64, Arc<Picture>)>,
}
/// A frame that was looked at lately.
struct Seen {
    path: PathBuf,
    size: (usize, usize),
    /// Thousandths of a second.
    moment: i64,
    pic: Arc<Picture>,
}

/// The films that are open.
pub struct Pool {
    pub ffmpeg: PathBuf,
    pub zscale: bool,
    /// Better scaling, for the finished film.
    pub fine: bool,
    readers: Vec<Reader>,
    back: Vec<Ahead>,
    seen: VecDeque<Seen>,
    /// Still pictures at the size they are needed in, the last used ones at the end.
    stills: Vec<(PathBuf, (usize, usize), Arc<Picture>)>,
    /// Frames of films that stand still, the last used ones at the end.
    ones: Vec<Seen>,
    /// Bytes that `seen` may hold.
    pub keep: usize,
    tick: u64,
}

const READERS: usize = 8;
/// So many frames are read over before a new start is quicker.
const SKIP: u64 = 45;
const BACK: usize = 160 << 20;
const STILLS: usize = 512 << 20;

impl Pool {
    pub fn new(ffmpeg: PathBuf, zscale: bool, fine: bool, keep: usize) -> Self {
        Self {
            ffmpeg,
            zscale,
            fine,
            readers: Vec::new(),
            back: Vec::new(),
            seen: VecDeque::new(),
            stills: Vec::new(),
            ones: Vec::new(),
            keep,
            tick: 0,
        }
    }
    /// Closes what was not used for the last frames.
    pub fn rest(&mut self) {
        let tick = self.tick;
        self.readers.retain(|r| r.used + 40 > tick);
    }

    fn start(&self, w: &Want, at: f64, step: f64) -> Result<Reader, String> {
        let (seek, filters) = plan(w.shape, at, step, w.size, self.fine, self.zscale);
        let mut c: Command = crate::convert::quiet_command(&self.ffmpeg);
        c.args(["-v", "error", "-nostdin"]);
        if !w.shape.decoder.is_empty() {
            c.args(["-c:v", &w.shape.decoder]);
        }
        if seek > 0.0 {
            c.args(["-ss", &format!("{seek:.6}")]);
        }
        c.arg("-i")
            .arg(w.path)
            .args(["-map", "0:v:0", "-an", "-sn", "-dn", "-vf", &filters]);
        if step == 0.0 {
            c.args(["-frames:v", "1"]);
        }
        c.args(["-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"]);
        let mut child = c
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Could not start FFmpeg: {e}"))?;
        let mut out = child.stdout.take().ok_or("FFmpeg gave no output.")?;
        let bytes = w.size.0 * w.size.1 * 4;
        let (send, frames) = sync_channel::<Vec<u8>>(3);
        std::thread::spawn(move || loop {
            let mut data = vec![0u8; bytes];
            if out.read_exact(&mut data).is_err() || send.send(data).is_err() {
                return;
            }
        });
        Ok(Reader {
            clip: w.clip.into(),
            path: w.path.into(),
            size: w.size,
            from: at,
            step,
            next: 0,
            last: None,
            ended: false,
            frames,
            child,
            alpha: w.shape.alpha,
            used: self.tick,
        })
    }

    /// The frame that is wanted; past the end of the film its last one.
    pub fn frame(&mut self, w: &Want) -> Result<Arc<Picture>, String> {
        self.tick += 1;
        if w.shape.kind == "picture" {
            return self.still(w);
        }
        if w.step == 0.0 {
            return self.one(w);
        }
        let moment = (w.at * 1000.0).round() as i64;
        if self.keep > 0 {
            if let Some(hit) = self
                .seen
                .iter()
                .find(|s| s.moment == moment && s.size == w.size && s.path == w.path)
            {
                return Ok(hit.pic.clone());
            }
        }
        let pic = if w.step < 0.0 {
            self.backwards(w)?
        } else {
            self.forwards(w)?
        };
        if self.keep > 0 {
            self.seen.push_back(Seen {
                path: w.path.into(),
                size: w.size,
                moment,
                pic: pic.clone(),
            });
            let mut size: usize = self.seen.iter().map(|s| s.pic.data.len()).sum();
            while size > self.keep {
                match self.seen.pop_front() {
                    Some(old) => size -= old.pic.data.len(),
                    None => break,
                }
            }
        }
        Ok(pic)
    }

    fn still(&mut self, w: &Want) -> Result<Arc<Picture>, String> {
        let same = |x: &(PathBuf, (usize, usize), Arc<Picture>)| x.0 == w.path && x.1 == w.size;
        if let Some(i) = self.stills.iter().position(same) {
            let hit = self.stills.remove(i);
            let pic = hit.2.clone();
            self.stills.push(hit);
            return Ok(pic);
        }
        let mut pic = still(Some(&self.ffmpeg), w.path)?;
        if (pic.w, pic.h) != w.size {
            let mut to = Picture::empty(w.size.0, w.size.1);
            let m = [
                w.size.0 as f64 / pic.w as f64,
                0.0,
                0.0,
                w.size.1 as f64 / pic.h as f64,
                0.0,
                0.0,
            ];
            draw(
                &mut to,
                &pic,
                &Draw {
                    m,
                    ..Default::default()
                },
            );
            to.solid = pic.solid;
            if to.solid {
                // The very edge is no softer than the rest.
                for p in to.data.chunks_exact_mut(4) {
                    if p[3] != 255 && p[3] != 0 {
                        let a = u32::from(p[3]);
                        for v in &mut p[..3] {
                            *v = (u32::from(*v) * 255 / a).min(255) as u8;
                        }
                    }
                    p[3] = 255;
                }
            }
            pic = to;
        }
        let pic = Arc::new(pic);
        self.stills.push((w.path.into(), w.size, pic.clone()));
        let mut size: usize = self.stills.iter().map(|x| x.2.data.len()).sum();
        while size > STILLS && self.stills.len() > 1 {
            size -= self.stills.remove(0).2.data.len();
        }
        Ok(pic)
    }

    /// One frame of a film that stands still, or a small picture for the time line.
    fn one(&mut self, w: &Want) -> Result<Arc<Picture>, String> {
        let moment = (w.at * 1000.0).round() as i64;
        let same = |s: &Seen| s.moment == moment && s.size == w.size && s.path == w.path;
        if let Some(i) = self.ones.iter().position(same) {
            let hit = self.ones.remove(i);
            let pic = hit.pic.clone();
            self.ones.push(hit);
            return Ok(pic);
        }
        // Behind the last frame: the end of the film is shown.
        let end = (w.shape.seconds - 1.5 / w.shape.fps.max(1.0)).max(0.0);
        for at in [
            w.at,
            end.min(w.at),
            (end - 0.5).clamp(0.0, w.at.max(0.0)),
            0.0,
        ] {
            if let Some(pic) = self.start(w, at, 0.0)?.get(0) {
                self.ones.push(Seen {
                    path: w.path.into(),
                    size: w.size,
                    moment,
                    pic: pic.clone(),
                });
                if self.ones.len() > 12 {
                    self.ones.remove(0);
                }
                return Ok(pic);
            }
        }
        Err("FFmpeg gave no picture for this film.".into())
    }

    /// Begins to read what will be wanted in a moment, so that several films start together.
    pub fn wake(&mut self, w: &Want) {
        if w.shape.kind == "picture" || w.step <= 0.0 || self.readers.len() >= READERS {
            return;
        }
        let ready = self.readers.iter().any(|r| {
            r.same(w)
                && r.number(w.at)
                    .is_some_and(|n| r.ended || n + 1 >= r.next && n <= r.next + SKIP)
        });
        if !ready {
            self.readers.retain(|r| !r.same(w));
            if let Ok(r) = self.start(w, w.at, w.step) {
                self.readers.push(r);
            }
        }
    }

    fn forwards(&mut self, w: &Want) -> Result<Arc<Picture>, String> {
        let step = w.step.max(1e-6);
        let tick = self.tick;
        let same = |r: &Reader| r.same(w);
        if let Some(r) = self.readers.iter_mut().find(|r| same(r)) {
            if let Some(n) = r.number(w.at) {
                let held = r.last.as_ref().is_some_and(|(k, _)| *k == n);
                if held || (n >= r.next && n - r.next <= SKIP) || (r.ended && n >= r.next) {
                    if let Some(pic) = r.get(n) {
                        r.used = tick;
                        return Ok(pic);
                    }
                }
            }
        }
        self.readers.retain(|r| !same(r));
        if self.readers.len() >= READERS {
            if let Some(i) = (0..self.readers.len()).min_by_key(|i| self.readers[*i].used) {
                self.readers.swap_remove(i);
            }
        }
        let mut r = self.start(w, w.at, step)?;
        let mut got = r.get(0);
        if got.is_none() && w.at > 0.0 {
            // Behind the last frame: the end of the film is shown.
            let back = (w.shape.seconds - 1.5 / w.shape.fps.max(1.0)).clamp(0.0, w.at);
            for at in [back, (back - 0.5).max(0.0), 0.0] {
                r = self.start(w, at, step)?;
                got = r.get(SKIP.max(40));
                if got.is_some() {
                    r.from = w.at - r.last.as_ref().map_or(0.0, |(k, _)| *k as f64) * step;
                    r.ended = true;
                    break;
                }
            }
        }
        let pic = got.ok_or("FFmpeg gave no picture for this film.")?;
        self.readers.push(r);
        Ok(pic)
    }

    fn backwards(&mut self, w: &Want) -> Result<Arc<Picture>, String> {
        let step = -w.step;
        let near = |t: f64| (t - w.at).abs() < step * 0.25;
        if let Some(a) = self
            .back
            .iter()
            .find(|a| a.clip == w.clip && a.size == w.size)
        {
            if let Some((_, pic)) = a.row.iter().find(|(t, _)| near(*t)) {
                return Ok(pic.clone());
            }
        }
        let count = (BACK / (w.size.0 * w.size.1 * 4).max(1)).clamp(4, 60);
        let before = ((w.at / step).floor() as usize).min(count - 1);
        let from = w.at - before as f64 * step;
        let mut r = self.start(w, from, step)?;
        let mut row = Vec::with_capacity(before + 1);
        for n in 0..=before as u64 {
            if let Some(pic) = r.get(n) {
                row.push((from + n as f64 * step, pic));
            }
        }
        let pic = row
            .last()
            .map(|(_, p)| p.clone())
            .ok_or("FFmpeg gave no picture for this film.")?;
        self.back
            .retain(|a| !(a.clip == w.clip && a.size == w.size));
        if self.back.len() >= 3 {
            self.back.remove(0);
        }
        self.back.push(Ahead {
            clip: w.clip.into(),
            size: w.size,
            row,
        });
        Ok(pic)
    }
}
