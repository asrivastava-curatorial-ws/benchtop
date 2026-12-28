//! Longer work on films: light copies for editing, steadier or smoother copies, finding cuts,
//! and following a spot.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde::Deserialize;

use super::source::{Pool, Shape, Want};
use crate::convert::{ffmpeg_plan, run_plan, ConvertState};

fn words(list: &[&str]) -> Vec<OsString> {
    list.iter().map(OsString::from).collect()
}

/// A copy whose every frame stands for itself, small enough to jump about in.
pub fn light(
    state: &ConvertState,
    id: &str,
    film: &Path,
    shape: &Shape,
    to: &Path,
    progress: &dyn Fn(f64),
) -> Result<(), String> {
    let height = (shape.height.min(540) / 2 * 2).max(2);
    let scale = format!("scale=-2:{height}:flags=bilinear,setsar=1");
    let mut args = words(&["-map", "0:v:0", "-an", "-sn", "-dn", "-vf", &scale]);
    args.extend(words(if shape.alpha {
        &[
            "-c:v",
            "prores_ks",
            "-profile:v",
            "4444",
            "-pix_fmt",
            "yuva444p10le",
            "-qscale:v",
            "12",
        ]
    } else {
        &["-pix_fmt", "yuvj420p", "-c:v", "mjpeg", "-q:v", "5"]
    }));
    args.extend(words(&[
        "-fps_mode",
        "passthrough",
        "-video_track_timescale",
        "90000",
    ]));
    let plan = ffmpeg_plan(&[film.into()], args, "mov", Some(shape.seconds))?;
    run_plan(state, id, &plan, to, progress)
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Making {
    /// Takes the shake of a hand out; 1 to 100.
    Steady { smooth: u32 },
    /// Frames in between, for slow motion: twice or four times as many.
    Smooth { times: u32 },
}

fn master() -> Vec<OsString> {
    words(&[
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "14",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "copy",
        "-movflags",
        "+faststart",
    ])
}

/// Makes a changed copy of a film.
#[allow(clippy::too_many_arguments)]
pub fn make(
    state: &ConvertState,
    id: &str,
    film: &Path,
    shape: &Shape,
    how: &Making,
    filters: &str,
    to: &Path,
    progress: &dyn Fn(f64),
) -> Result<(), String> {
    match how {
        Making::Steady { smooth } if filters.contains("vidstabtransform") => {
            let room =
                std::env::temp_dir().join(format!("benchtop-steady-{}-{id}", std::process::id()));
            crate::files::create_private_dir(&room).map_err(|e| e.to_string())?;
            let run = || {
                let film = std::fs::canonicalize(film).map_err(|e| e.to_string())?;
                let mut look = ffmpeg_plan(
                    std::slice::from_ref(&film),
                    words(&[
                        "-an",
                        "-vf",
                        "vidstabdetect=shakiness=6:accuracy=12:result=shake.trf",
                        "-f",
                        "null",
                    ]),
                    "null",
                    Some(shape.seconds),
                )?;
                look.cwd = Some(room.clone());
                // The first look writes nothing but the notes; its empty output does not matter.
                let _ = run_plan(state, id, &look, &room.join("nothing"), &|f| {
                    progress(f * 0.45)
                });
                if !room.join("shake.trf").is_file() {
                    return Err(
                        "The shake of this film could not be measured, or it was stopped."
                            .to_string(),
                    );
                }
                let filter = format!(
                    "vidstabtransform=input=shake.trf:smoothing={}:optzoom=1:interpol=bicubic,unsharp=5:5:0.4:3:3:0.2",
                    (smooth.clamp(&1, &100) * 6 / 10).max(3)
                );
                let mut args = words(&["-vf", &filter]);
                args.extend(master());
                let mut plan = ffmpeg_plan(&[film], args, "mp4", Some(shape.seconds))?;
                plan.cwd = Some(room.clone());
                run_plan(state, id, &plan, to, &|f| progress(0.45 + f * 0.55))
            };
            let result = run();
            let _ = std::fs::remove_dir_all(&room);
            result
        }
        Making::Steady { .. } => {
            let mut args = words(&["-vf", "deshake=rx=32:ry=32"]);
            args.extend(master());
            run_plan(
                state,
                id,
                &ffmpeg_plan(&[film.into()], args, "mp4", Some(shape.seconds))?,
                to,
                progress,
            )
        }
        Making::Smooth { times } => {
            let fps = shape.fps * f64::from((*times).clamp(2, 4));
            let filter = format!(
                "minterpolate=fps={fps:.4}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1"
            );
            let mut args = words(&["-vf", &filter]);
            args.extend(master());
            run_plan(
                state,
                id,
                &ffmpeg_plan(&[film.into()], args, "mp4", Some(shape.seconds))?,
                to,
                progress,
            )
        }
    }
}

/// Times at which the picture changes all at once.
pub fn cuts(
    ffmpeg: &Path,
    film: &Path,
    from: f64,
    to: f64,
    sharp: f64,
) -> Result<Vec<f64>, String> {
    let filter = format!(
        "scale=320:-2:flags=bilinear,select='gt(scene,{:.3})',metadata=print:file=-",
        sharp.clamp(0.05, 0.95)
    );
    let out = crate::convert::quiet_command(ffmpeg)
        .args([
            "-v",
            "error",
            "-nostdin",
            "-ss",
            &format!("{:.4}", from.max(0.0)),
        ])
        .args(["-t", &format!("{:.4}", (to - from).max(0.0))])
        .arg("-i")
        .arg(film)
        .args(["-an", "-vf", &filter, "-f", "null", "-"])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Could not start FFmpeg: {e}"))?;
    Ok(times_in(&String::from_utf8_lossy(&out.stdout))
        .into_iter()
        .map(|t| t + from.max(0.0))
        .collect())
}
fn times_in(text: &str) -> Vec<f64> {
    text.lines()
        .filter_map(|l| l.split("pts_time:").nth(1))
        .filter_map(|t| t.split_whitespace().next()?.parse().ok())
        .collect()
}

/// What the follower sees.  Colours count, not only light: a red thing on a green one of the same
/// brightness would have no edges otherwise.
struct Seen<'a>(&'a super::paint::Picture);
impl Seen<'_> {
    fn at(&self, x: f64, y: f64) -> [f32; 3] {
        let p = self.0;
        let (x, y) = (
            x.clamp(0.0, (p.w - 1) as f64),
            y.clamp(0.0, (p.h - 1) as f64),
        );
        let (i, j) = (x as usize, y as usize);
        let (fx, fy) = ((x - i as f64) as f32, (y - j as f64) as f32);
        let (right, below) = (
            if i + 1 < p.w { 4 } else { 0 },
            if j + 1 < p.h { p.w * 4 } else { 0 },
        );
        let k = (j * p.w + i) * 4;
        std::array::from_fn(|c| {
            let get = |o: usize| f32::from(p.data[k + o + c]);
            (get(0) * (1.0 - fx) + get(right) * fx) * (1.0 - fy)
                + (get(below) * (1.0 - fx) + get(below + right) * fx) * fy
        })
    }
    /// A square of `n` by `n` places about a middle.
    fn patch(&self, x: f64, y: f64, size: (f64, f64), n: usize) -> Patch {
        let mut out = Vec::with_capacity(n * n);
        for j in 0..n {
            for i in 0..n {
                let (u, v) = (
                    (i as f64 + 0.5) / n as f64 - 0.5,
                    (j as f64 + 0.5) / n as f64 - 0.5,
                );
                out.push(self.at(x + u * size.0, y + v * size.1));
            }
        }
        out
    }
}
type Patch = Vec<[f32; 3]>;
/// How alike two patches are, whatever the light: 1 is the same.
fn alike(a: &Patch, b: &Patch) -> f64 {
    let n = a.len() as f32;
    let mean = |l: &Patch| {
        let mut m = [0f32; 3];
        for p in l {
            for (m, v) in m.iter_mut().zip(p) {
                *m += v;
            }
        }
        m.map(|v| v / n)
    };
    let (ma, mb) = (mean(a), mean(b));
    let (mut ab, mut aa, mut bb) = (0f32, 0f32, 0f32);
    for (x, y) in a.iter().zip(b) {
        for c in 0..3 {
            let (p, q) = (x[c] - ma[c], y[c] - mb[c]);
            ab += p * q;
            aa += p * p;
            bb += q * q;
        }
    }
    f64::from(ab) / (f64::from(aa) * f64::from(bb)).sqrt().max(1e-3)
}

#[derive(Debug, Deserialize)]
pub struct Follow {
    /// Seconds into the film, and from one frame of the project to the next.
    pub at: f64,
    pub step: f64,
    pub count: usize,
    /// Middle and size of the spot, as parts of the picture.
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}
/// From a place to the best one near it, in ever smaller steps.
fn uphill(
    from: (f64, f64, f64),
    first: f64,
    last: f64,
    worth: &dyn Fn(f64, f64) -> f64,
) -> (f64, f64, f64) {
    let mut here = from;
    let mut step = first;
    while step > last {
        let middle = here;
        for (i, j) in [
            (-1, -1),
            (0, -1),
            (1, -1),
            (-1, 0),
            (1, 0),
            (-1, 1),
            (0, 1),
            (1, 1),
        ] {
            let (x, y) = (
                middle.0 + f64::from(i) * step,
                middle.1 + f64::from(j) * step,
            );
            let s = worth(x, y);
            if s > here.2 {
                here = (x, y, s);
            }
        }
        if here == middle {
            step /= 2.0;
        }
    }
    here
}

/// Where the spot is in every frame: across, down, and how sure it is.
pub fn follow(
    ffmpeg: &Path,
    film: &Path,
    shape: &Shape,
    f: &Follow,
    go_on: &dyn Fn(f64) -> bool,
) -> Result<Vec<[f64; 3]>, String> {
    let w = shape.width.clamp(64, 640);
    let h = (w as f64 * shape.height as f64 / shape.width.max(1) as f64)
        .round()
        .max(16.0) as usize;
    let mut pool = Pool::new(ffmpeg.into(), false, false, 0);
    let (fw, fh) = (w as f64, h as f64);
    let size = ((f.w * fw).clamp(8.0, fw), (f.h * fh).clamp(8.0, fh));
    const N: usize = 17;
    const ROUGH: usize = 9;
    let mut out: Vec<[f64; 3]> = Vec::new();
    let mut spot = (f.x * fw, f.y * fh);
    let mut speed = (0.0, 0.0);
    let mut model = Patch::new();
    let mut first = Patch::new();
    // The wide search looks at fewer places.
    let (mut rough_model, mut rough_first) = (Patch::new(), Patch::new());
    let mut lost = 0;
    for n in 0..f.count.min(200_000) {
        if n % 8 == 0 && !go_on(n as f64 / f.count.max(1) as f64) {
            return Err("Stopped.".into());
        }
        let at = f.at + n as f64 * f.step;
        let pic = pool.frame(&Want {
            clip: "follow",
            path: film,
            shape,
            at,
            step: f.step,
            size: (w, h),
        })?;
        let g = Seen(&pic);
        if n == 0 {
            model = g.patch(spot.0, spot.1, size, N);
            first.clone_from(&model);
            rough_model = g.patch(spot.0, spot.1, size, ROUGH);
            rough_first.clone_from(&rough_model);
            out.push([f.x, f.y, 1.0]);
            continue;
        }
        let guess = (spot.0 + speed.0, spot.1 + speed.1);
        let reach = (size.0.max(size.1) * 0.6).clamp(12.0, 60.0) * if lost > 0 { 1.6 } else { 1.0 };
        // How well the spot fits at a place; further away counts a little less.
        let worth = |x: f64, y: f64, n: usize, model: &Patch, first: &Patch| {
            if x < 0.0 || y < 0.0 || x > fw || y > fh {
                return -1.0;
            }
            let p = g.patch(x, y, size, n);
            let far = (x - guess.0).hypot(y - guess.1) / reach.max(8.0);
            alike(model, &p).max(alike(first, &p) - 0.02) - 0.03 * far.min(2.0)
        };
        let fits = |x: f64, y: f64| worth(x, y, N, &model, &first);
        // Far steps find the likely places, fine ones the best of them.
        let wide = (size.0.min(size.1) / 11.0).clamp(1.0, 6.0);
        let turns = (reach / wide).round() as i64;
        let mut likely: Vec<(f64, f64, f64)> = Vec::new();
        for j in -turns..=turns {
            for i in -turns..=turns {
                let (x, y) = (guess.0 + i as f64 * wide, guess.1 + j as f64 * wide);
                likely.push((x, y, worth(x, y, ROUGH, &rough_model, &rough_first)));
            }
        }
        likely.sort_by(|a, b| b.2.total_cmp(&a.2));
        let mut best = (guess.0, guess.1, -1.0);
        let mut tried: Vec<(f64, f64)> = Vec::new();
        for (x, y, _) in likely {
            if tried.len() == 7 {
                break;
            }
            if tried.iter().any(|t| (t.0 - x).hypot(t.1 - y) < wide * 1.5) {
                continue;
            }
            tried.push((x, y));
            let here = uphill((x, y, fits(x, y)), wide / 2.0, 0.1, &fits);
            if here.2 > best.2 {
                best = here;
            }
        }
        if best.2 > 0.55 {
            // The model changes a little with every frame, and small errors would add up.  As long
            // as the spot looks as it did at first, that tells where it is.
            let room = (size.0.min(size.1) * 0.15).max(3.0);
            let as_first = |x: f64, y: f64| {
                if (x - best.0).hypot(y - best.1) > room {
                    return -1.0;
                }
                alike(&first, &g.patch(x, y, size, N))
            };
            let start = (best.0, best.1, as_first(best.0, best.1));
            let anchor = uphill(start, 1.0, 0.04, &as_first);
            if anchor.2 > 0.8 {
                best = (anchor.0, anchor.1, best.2.max(anchor.2));
            }
            speed = (
                speed.0 * 0.4 + (best.0 - spot.0) * 0.6,
                speed.1 * 0.4 + (best.1 - spot.1) * 0.6,
            );
            spot = (best.0, best.1);
            lost = 0;
            if best.2 > 0.8 {
                // It may turn or change its light: the model follows slowly.
                for (model, n) in [(&mut model, N), (&mut rough_model, ROUGH)] {
                    let now = g.patch(spot.0, spot.1, size, n);
                    for (m, v) in model.iter_mut().flatten().zip(now.iter().flatten()) {
                        *m += (v - *m) * 0.12;
                    }
                }
            }
        } else {
            lost += 1;
            speed = (speed.0 * 0.7, speed.1 * 0.7);
            if lost > 24 {
                break;
            }
        }
        out.push([spot.0 / fw, spot.1 / fh, best.2.clamp(0.0, 1.0)]);
    }
    Ok(out)
}

/// The name for a changed copy, beside nothing: it goes into the app's own folder.
pub fn made_name(film: &Path, how: &Making, folder: &Path) -> PathBuf {
    let stem = film.file_stem().and_then(|s| s.to_str()).unwrap_or("film");
    let what = match how {
        Making::Steady { .. } => "steady",
        Making::Smooth { .. } => "smooth",
    };
    crate::convert::unique(folder.join(format!("{} {what}.mp4", crate::sounds::clean_name(stem))))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_times_in_what_ffmpeg_prints() {
        let text = "frame:0    pts:51200   pts_time:2.04\nlavfi.scene_score=0.61\nframe:1 pts:1 pts_time:4.5\n";
        assert_eq!(times_in(text), [2.04, 4.5]);
    }

    #[test]
    fn follows_a_spot_that_moves() {
        let Some((ffmpeg, ffprobe)) =
            crate::convert::find_program("ffmpeg").zip(crate::convert::find_program("ffprobe"))
        else {
            eprintln!("skipped: FFmpeg is not installed");
            return;
        };
        let path = std::env::temp_dir().join(format!("benchtop-follow-{}.mp4", std::process::id()));
        // A checkered square runs over a grey field with noise.
        let done = std::process::Command::new(&ffmpeg)
            .args(["-v", "error", "-y", "-f", "lavfi", "-i"])
            .arg("color=gray:s=320x180:r=25:d=3,format=gray,noise=alls=12:allf=t,geq=lum='if(between(X-40-N*2.4,0,24)*between(Y-50-20*sin(N/12),0,24),if(mod(floor((X-40-N*2.4)/8)+floor((Y-50-20*sin(N/12))/8),2),230,20),lum(X,Y))'")
            .args(["-c:v", "libx264", "-crf", "12", "-pix_fmt", "yuv420p"])
            .arg(&path)
            .status()
            .unwrap();
        assert!(done.success());
        let shape = super::super::source::probe(&ffprobe, &path).unwrap();
        let got = follow(
            &ffmpeg,
            &path,
            &shape,
            &Follow {
                at: 0.0,
                step: 0.04,
                count: 70,
                x: 52.0 / 320.0,
                y: 62.0 / 180.0,
                w: 0.1,
                h: 0.18,
            },
            &|_| true,
        )
        .unwrap();
        let _ = std::fs::remove_file(&path);
        assert_eq!(got.len(), 70);
        for (n, p) in got.iter().enumerate() {
            let n = n as f64;
            let (x, y) = (52.0 + n * 2.4, 62.0 + 20.0 * (n / 12.0).sin());
            let off = (p[0] * 320.0 - x).hypot(p[1] * 180.0 - y);
            assert!(
                off < 2.5,
                "frame {n}: {off:.2} pixels away, sure {:.2}",
                p[2]
            );
        }
    }

    /// A plain square has only its edges, and what lies behind it changes: no error may add up.
    #[test]
    fn does_not_drift_away() {
        let Some((ffmpeg, ffprobe)) =
            crate::convert::find_program("ffmpeg").zip(crate::convert::find_program("ffprobe"))
        else {
            eprintln!("skipped: FFmpeg is not installed");
            return;
        };
        let path = std::env::temp_dir().join(format!("benchtop-drift-{}.mp4", std::process::id()));
        let done = std::process::Command::new(&ffmpeg)
            .args(["-v", "error", "-y"])
            .args([
                "-f",
                "lavfi",
                "-i",
                "mandelbrot=s=640x360:r=25:start_scale=0.02:end_scale=0.018",
            ])
            .args(["-f", "lavfi", "-i", "color=c=red:s=30x30:r=25"])
            .args([
                "-filter_complex",
                "[0][1]overlay=x='100+n*2':y='20+2*floor((n+0.5)/3)'",
            ])
            .args([
                "-t", "6", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p",
            ])
            .arg(&path)
            .status()
            .unwrap();
        assert!(done.success());
        let shape = super::super::source::probe(&ffprobe, &path).unwrap();
        let f = Follow {
            at: 0.0,
            step: 0.04,
            count: 150,
            x: 117.0 / 640.0,
            y: 35.0 / 360.0,
            w: 36.0 / 640.0,
            h: 36.0 / 360.0,
        };
        let got = follow(&ffmpeg, &path, &shape, &f, &|_| true).unwrap();
        let _ = std::fs::remove_file(&path);
        assert_eq!(got.len(), 150);
        for (n, p) in got.iter().enumerate() {
            let n = n as f64;
            // FFmpeg counts from 1.  Even places, as the film has one colour for four pixels.
            let x = 115.0 + (n + 1.0) * 2.0;
            let y = 35.0 + 2.0 * ((n + 1.5) / 3.0).floor();
            let off = (p[0] * 640.0 - x).hypot(p[1] * 360.0 - y);
            assert!(
                off < 2.0,
                "frame {n}: {off:.2} pixels away, sure {:.2}",
                p[2]
            );
        }
    }
}
