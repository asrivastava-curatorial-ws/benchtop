use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

use serde_json::json;

use super::paint::{Picture, Table};
use super::scene::{render, Scene, Things};
use super::source::{probe, shape_from, Pool, Shape, Want};

struct Room(PathBuf);
impl Room {
    fn new(name: &str) -> Self {
        let path =
            std::env::temp_dir().join(format!("benchtop-film-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}
impl Drop for Room {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn programs() -> Option<(PathBuf, PathBuf)> {
    let found = crate::convert::find_program("ffmpeg").zip(crate::convert::find_program("ffprobe"));
    if found.is_none() {
        eprintln!("skipped: FFmpeg is not installed");
    }
    found
}

/// A film of 100 frames, 25 a second; the grey of every frame tells its number.
fn counted(ffmpeg: &Path, room: &Path, name: &str, more: &[&str]) -> PathBuf {
    let path = room.join(name);
    let done = Command::new(ffmpeg)
        .args([
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=black:s=64x36:r=25:d=4,geq=lum='16+N*2':cb=128:cr=128",
        ])
        .args(more)
        .arg(&path)
        .status()
        .unwrap();
    assert!(done.success());
    path
}
const H264: [&str; 8] = [
    "-c:v", "libx264", "-crf", "4", "-g", "50", "-pix_fmt", "yuv420p",
];
/// The number of the frame, from its grey.
fn number(p: &Picture) -> f64 {
    f64::from(p.at(p.w / 2, p.h / 2)[0]) * 219.0 / 255.0 / 2.0
}

#[test]
fn reads_the_frame_that_is_on_the_screen_at_a_time() {
    let Some((ffmpeg, ffprobe)) = programs() else {
        return;
    };
    let room = Room::new("read");
    let path = counted(&ffmpeg, &room.0, "count.mp4", &H264);
    let shape = probe(&ffprobe, &path).unwrap();
    assert_eq!(
        (shape.kind.as_str(), shape.width, shape.height, shape.fps),
        ("film", 64, 36, 25.0)
    );
    assert!((shape.seconds - 4.0).abs() < 0.1 && !shape.audio && !shape.alpha);
    let mut pool = Pool::new(ffmpeg, false, true, 0);
    let mut look = |clip: &str, at: f64, step: f64| {
        let p = pool
            .frame(&Want {
                clip,
                path: &path,
                shape: &shape,
                at,
                step,
                size: (64, 36),
            })
            .unwrap();
        number(&p)
    };
    let mut check = |clip: &str, from: f64, step: f64, count: usize| {
        for n in 0..count {
            let at = from + n as f64 * step;
            let want = ((at * 25.0 + 0.02).floor()).min(99.0);
            let got = look(clip, at, step);
            assert!(
                (got - want).abs() < 0.6,
                "{clip}: at {at:.4} frame {want} was wanted, {got:.2} came"
            );
        }
    };
    // In step with the film, from its beginning and from the middle.
    check("same", 0.0, 0.04, 30);
    check("middle", 1.52, 0.04, 30);
    // A project with 30 and with 24 frames a second.
    check("thirty", 0.4, 1.0 / 30.0, 50);
    check("cinema", 1.0, 1.0 / 24.0, 40);
    // Twice as fast, and at a quarter of the speed.
    check("fast", 0.2, 0.08, 30);
    check("slow", 2.0, 0.01, 40);
    // Backwards.
    check("back", 3.0, -0.04, 60);
    // To and fro, and past the end.
    for at in [3.2, 0.4, 0.44, 2.0, 1.96, 3.96] {
        check("jump", at, 0.04, 1);
    }
    check("end", 3.8, 0.04, 20);
    check("beyond", 5.0, 0.04, 3);
}

#[test]
fn knows_what_is_in_a_file() {
    let turned = json!({
        "format": {"duration": "10.5"},
        "streams": [
            {"codec_type": "video", "codec_name": "hevc", "width": 1920, "height": 1080, "pix_fmt": "yuv420p10le",
             "avg_frame_rate": "30000/1001", "r_frame_rate": "60/1", "sample_aspect_ratio": "1:1", "color_transfer": "arib-std-b67",
             "color_space": "bt2020nc", "side_data_list": [{"rotation": -90}]},
            {"codec_type": "audio", "codec_name": "aac"}
        ]
    });
    let s = shape_from(&turned, "mov").unwrap();
    assert_eq!(
        (s.width, s.height, s.audio, s.hdr),
        (1080, 1920, true, true)
    );
    assert!((s.fps - 29.97).abs() < 0.001 && !s.plain_colours);
    let wide = json!({"format": {"duration": "3"}, "streams": [{"codec_type": "video", "width": 720, "height": 576,
        "pix_fmt": "yuv420p", "avg_frame_rate": "25/1", "sample_aspect_ratio": "64:45"}]});
    let s = shape_from(&wide, "mpg").unwrap();
    assert_eq!((s.width, s.height, s.plain_colours), (1024, 576, true));
    let song = json!({"format": {"duration": "200"}, "streams": [{"codec_type": "audio"},
        {"codec_type": "video", "width": 500, "height": 500, "disposition": {"attached_pic": 1}}]});
    assert_eq!(shape_from(&song, "mp3").unwrap().kind, "sound");
    let clear = json!({"format": {}, "streams": [{"codec_type": "video", "codec_name": "vp9", "width": 10, "height": 10,
        "duration": "4", "pix_fmt": "yuv420p", "avg_frame_rate": "25/1", "tags": {"alpha_mode": "1"}}]});
    let s = shape_from(&clear, "webm").unwrap();
    assert!(s.alpha);
    assert_eq!(s.decoder, "libvpx-vp9");
    assert!(shape_from(&json!({"format": {}, "streams": []}), "x").is_err());
}

fn scene(v: serde_json::Value) -> Scene {
    serde_json::from_value(v).unwrap()
}

#[test]
fn one_frame_stands_still() {
    let Some((ffmpeg, ffprobe)) = programs() else {
        return;
    };
    let room = Room::new("still");
    let path = counted(&ffmpeg, &room.0, "count.mp4", &H264);
    let shape = probe(&ffprobe, &path).unwrap();
    for fine in [true, false] {
        let mut pool = Pool::new(ffmpeg.clone(), false, fine, 0);
        let mut look = |at: f64| {
            pool.frame(&Want {
                clip: "still",
                path: &path,
                shape: &shape,
                at,
                step: 0.0,
                size: (64, 36),
            })
            .unwrap()
        };
        for n in [0, 1, 37, 50, 98] {
            let p = look(f64::from(n) / 25.0);
            assert!(
                (number(&p) - f64::from(n)).abs() < 0.8,
                "{n}: {}",
                number(&p)
            );
        }
        // Asked for again it is the same picture, not a new one.
        let (a, b) = (look(1.48), look(1.48));
        assert!(Arc::ptr_eq(&a, &b));
        assert!(number(&look(60.0)) > 96.0);
    }
}

#[test]
fn puts_a_frame_together() {
    let mut things = Things::default();
    things.stills.insert(
        "red".into(),
        Arc::new(Picture::filled(10, 10, [255, 0, 0, 255])),
    );
    let swap = {
        // Red and blue change places.
        let n = 2;
        let mut data = Vec::new();
        for b in 0..n {
            for g in 0..n {
                for r in 0..n {
                    data.extend([b as f32, g as f32, r as f32]);
                }
            }
        }
        Table::new(n, data).unwrap()
    };
    things.tables.insert("swap".into(), Arc::new(swap));
    let mut pool = Pool::new("ffmpeg".into(), false, false, 0);
    let mut make = |v: serde_json::Value| render(&scene(v), &things, &mut pool, 1).unwrap();
    let p = make(
        json!({"width": 100, "height": 50, "back": [0, 0, 0, 255], "layers": [
            {"from": {"t": "colour", "c": [0, 0, 255, 255]}, "m": [50, 0, 0, 50, 50, 0]},
            {"from": {"t": "still", "id": "red"}, "m": [20, 0, 0, 20, 10, 10]},
            {"from": {"t": "still", "id": "red"}, "m": [20, 0, 0, 20, 60, 10], "opacity": 0.5},
            {"from": {"t": "still", "id": "red"}, "m": [10, 0, 0, 10, 0, 40], "fx": [{"n": "table", "id": "swap", "a": [1]}]},
            {"from": {"t": "still", "id": "gone"}}
        ]}),
    );
    assert_eq!(p.at(5, 5), [0, 0, 0, 255]);
    assert_eq!(p.at(90, 5), [0, 0, 255, 255]);
    assert_eq!(p.at(20, 20), [255, 0, 0, 255]);
    assert_eq!(p.at(70, 20), [128, 0, 127, 255]);
    assert_eq!(p.at(5, 45), [0, 0, 255, 255]);
    // An adjustment works on all that is below it, within its mask.
    let p = make(
        json!({"width": 40, "height": 40, "back": [255, 0, 0, 255], "layers": [
            {"from": {"t": "below"}, "fx": [{"n": "table", "id": "swap", "a": [1]}],
             "mask": {"points": [[0, 0], [20, 0], [20, 40], [0, 40]]}}
        ]}),
    );
    assert_eq!(
        (p.at(5, 5), p.at(35, 5)),
        ([0, 0, 255, 255], [255, 0, 0, 255])
    );
    // A transition between two sides, half way.
    let p = make(
        json!({"width": 40, "height": 20, "back": [0, 0, 0, 255], "layers": [
            {"from": {"t": "mix", "kind": "wipe-right", "p": 0.5, "soft": 0.01,
                "a": [{"from": {"t": "colour", "c": [255, 255, 255, 255]}}],
                "b": [{"from": {"t": "colour", "c": [0, 255, 0, 255]}}]}}
        ]}),
    );
    assert_eq!(
        (p.at(5, 5), p.at(35, 5)),
        ([0, 255, 0, 255], [255, 255, 255, 255])
    );
    // A border outside the picture and a shadow behind it.
    let p = make(
        json!({"width": 60, "height": 60, "back": [255, 255, 255, 255], "layers": [
            {"from": {"t": "still", "id": "red"}, "m": [20, 0, 0, 20, 20, 20],
             "border": {"width": 4, "c": [0, 0, 255, 255]}, "shadow": {"dx": 10, "dy": 10, "blur": 0, "c": [0, 0, 0, 255]}}
        ]}),
    );
    assert_eq!(p.at(30, 30), [255, 0, 0, 255]);
    assert_eq!(p.at(17, 30), [0, 0, 255, 255]);
    assert_eq!(p.at(14, 30), [255, 255, 255, 255]);
    assert_eq!(p.at(50, 50), [0, 0, 0, 255]);
}

#[test]
fn photographs_come_upright_and_in_the_size_that_is_needed() {
    let room = Room::new("photo");
    let path = room.0.join("p.png");
    let mut data = vec![0u8; 200 * 100 * 4];
    for (i, p) in data.chunks_exact_mut(4).enumerate() {
        let v = if i % 200 < 100 {
            [250, 10, 10, 255]
        } else {
            [10, 10, 250, 255]
        };
        p.copy_from_slice(&v);
    }
    image::save_buffer(&path, &data, 200, 100, image::ColorType::Rgba8).unwrap();
    let mut pool = Pool::new("ffmpeg".into(), false, false, 0);
    let shape = Shape {
        kind: "picture".into(),
        width: 200,
        height: 100,
        ..Default::default()
    };
    let mut get = |size| {
        pool.frame(&Want {
            clip: "a",
            path: &path,
            shape: &shape,
            at: 0.0,
            step: 0.0,
            size,
        })
        .unwrap()
    };
    let p = get((40, 20));
    assert_eq!((p.w, p.h, p.solid), (40, 20, true));
    assert_eq!(
        (p.at(0, 0), p.at(39, 19)),
        ([250, 10, 10, 255], [10, 10, 250, 255])
    );
    assert!(Arc::ptr_eq(&p, &get((40, 20))));
    assert_eq!(get((200, 100)).at(99, 50), [250, 10, 10, 255]);
}

#[test]
fn films_keep_their_colours_and_their_holes() {
    let Some((ffmpeg, ffprobe)) = programs() else {
        return;
    };
    let room = Room::new("colours");
    let make = |name: &str, source: &str, more: &[&str]| {
        let path = room.0.join(name);
        let done = Command::new(&ffmpeg)
            .args(["-v", "error", "-y", "-f", "lavfi", "-i", source])
            .args(more)
            .arg(&path)
            .status()
            .unwrap();
        done.success().then_some(path)
    };
    let see = |path: &Path| {
        let shape: Shape = probe(&ffprobe, path).unwrap();
        let mut pool = Pool::new(ffmpeg.clone(), false, true, 0);
        let p = pool
            .frame(&Want {
                clip: "c",
                path,
                shape: &shape,
                at: 0.2,
                step: 0.04,
                size: (shape.width / 2, shape.height / 2),
            })
            .unwrap();
        (shape, p)
    };
    // High definition without a word about its colours is meant as BT.709.
    let hd = make(
        "hd.mp4",
        "color=0xC04020:s=1280x720:r=25:d=1",
        &[
            "-vf",
            "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
            "-c:v",
            "libx264",
            "-crf",
            "4",
        ],
    )
    .unwrap();
    let (shape, p) = see(&hd);
    assert_eq!((p.w, p.h), (640, 360), "{shape:?}");
    let px = p.at(100, 100);
    for (got, want) in px.iter().zip([0xC0, 0x40, 0x20, 255]) {
        assert!(got.abs_diff(want) <= 4, "{px:?}");
    }
    // ProRes 4444 lets the lower layer shine through.
    if let Some(clear) = make(
        "clear.mov",
        "color=0x00FF00@0.5:s=64x64:r=25:d=1,format=rgba",
        &[
            "-c:v",
            "prores_ks",
            "-profile:v",
            "4444",
            "-pix_fmt",
            "yuva444p10le",
        ],
    ) {
        let (shape, p) = see(&clear);
        assert!(shape.alpha);
        let px = p.at(10, 10);
        assert!(
            px[3].abs_diff(128) <= 3 && px[1].abs_diff(128) <= 5 && px[0] <= 4,
            "{px:?}"
        );
    }
}

#[test]
fn writes_films_that_can_be_read_again() {
    use super::out::{Job, Writer};
    let Some((ffmpeg, ffprobe)) = programs() else {
        return;
    };
    let room = Room::new("write");
    let make = |v: serde_json::Value, name: &str| -> Result<(PathBuf, u64), String> {
        let job: Job = serde_json::from_value(v).unwrap();
        let to = room.0.join(name);
        let mut w = Writer::start(&ffmpeg, &job, None, &to)?;
        for n in 0..job.frames {
            // The grey tells the number again; the lower half is empty where that can be kept.
            let g = 20 + n as u8 * 6;
            let mut p = Picture::filled(job.width, job.height, [g, g, g, 255]);
            if job.alpha {
                p.solid = false;
                let half = p.data.len() / 2;
                p.data[half..].fill(0);
            }
            w.push(p)?;
        }
        let size = w.finish()?;
        Ok((to, size))
    };
    let look = |path: &Path, at: f64| {
        let shape = probe(&ffprobe, path).unwrap();
        let mut pool = Pool::new(ffmpeg.clone(), false, true, 0);
        let pic = pool
            .frame(&Want {
                clip: "x",
                path,
                shape: &shape,
                at,
                step: 1.0 / 25.0,
                size: (shape.width, shape.height),
            })
            .unwrap();
        (shape, pic)
    };
    let base = json!({"width": 128, "height": 72, "rate": [25, 1], "frames": 30, "quality": 2, "format": "h264",
        "tags": [["title", "A test"]], "chapters": [{"start": 0, "end": 600, "title": "One"}, {"start": 600, "end": 1200, "title": "Two"}]});
    let with = |more: serde_json::Value| {
        let mut v = base.clone();
        for (k, x) in more.as_object().unwrap() {
            v[k] = x.clone();
        }
        v
    };
    let mut tried = 0;
    for (format, name) in [
        ("h264", "a.mp4"),
        ("h265", "b.mp4"),
        ("vp9", "c.webm"),
        ("av1", "d.mp4"),
        ("prores", "e.mov"),
        ("dnxhr", "f.mov"),
    ] {
        // DNxHR wants larger pictures.
        let size = if format == "dnxhr" {
            json!({"format": format, "width": 640, "height": 360})
        } else {
            json!({"format": format})
        };
        let (path, bytes) = match make(with(size), name) {
            Ok(x) => x,
            Err(e) if e.contains("cannot write this format") => continue,
            Err(e) => panic!("{format}: {e}"),
        };
        tried += 1;
        assert!(bytes > 500, "{format}");
        let (shape, pic) = look(&path, 0.4);
        assert_eq!(
            shape.width,
            if format == "dnxhr" { 640 } else { 128 },
            "{format}"
        );
        assert!(
            (shape.seconds - 1.2).abs() < 0.06,
            "{format}: {}",
            shape.seconds
        );
        let got = pic.at(60, 30)[0];
        assert!(
            got.abs_diff(80) <= 4,
            "{format}: frame 10 has the grey {got}, not 80"
        );
        assert!(!room
            .0
            .join(format!(".{}.benchtop-part.txt", &name[..1]))
            .exists());
    }
    assert!(tried >= 3);
    // Empty places stay empty.
    let (path, _) = make(
        with(json!({"format": "prores", "alpha": true})),
        "clear.mov",
    )
    .unwrap();
    let (shape, pic) = look(&path, 0.4);
    assert!(shape.alpha);
    assert!(pic.at(60, 10)[3] > 250 && pic.at(60, 60)[3] < 5);
    // A size that was asked for.
    let (_, small) = make(with(json!({"format": "h264", "bitrate": 100})), "small.mp4").unwrap();
    assert!(small < 40_000, "{small}");
    // An animated picture, and single pictures.
    let (path, _) = make(with(json!({"format": "gif"})), "g.gif").unwrap();
    assert_eq!(look(&path, 0.4).0.kind, "film");
    let (folder, _) = make(with(json!({"format": "png"})), "pictures 100%").unwrap();
    assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 30);
    let one = super::source::still(None, &folder.join("000010.png"))
        .unwrap_or_else(|_| super::source::still(None, &folder.join("000011.png")).unwrap());
    assert!(one.at(5, 5)[0] >= 74);
    // What was not finished leaves nothing behind.
    let job: Job = serde_json::from_value(with(json!({}))).unwrap();
    let mut w = Writer::start(&ffmpeg, &job, None, &room.0.join("never.mp4")).unwrap();
    w.push(Picture::filled(128, 72, [1, 2, 3, 255])).unwrap();
    drop(w);
    let left: Vec<_> = std::fs::read_dir(&room.0)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.contains("never"))
        .collect();
    assert!(left.is_empty(), "{left:?}");
}
