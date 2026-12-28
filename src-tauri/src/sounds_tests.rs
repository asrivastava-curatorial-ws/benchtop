use super::*;

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("benchtop-sounds-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn tone(rate: u32, hz: f64, seconds: f64, channels: u16) -> Vec<u8> {
    let frames = (f64::from(rate) * seconds) as u32;
    let mut out = Vec::new();
    let data = frames * u32::from(channels) * 2;
    out.extend(b"RIFF");
    out.extend((36 + data).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    out.extend(1u16.to_le_bytes());
    out.extend(channels.to_le_bytes());
    out.extend(rate.to_le_bytes());
    out.extend((rate * u32::from(channels) * 2).to_le_bytes());
    out.extend((channels * 2).to_le_bytes());
    out.extend(16u16.to_le_bytes());
    out.extend(b"data");
    out.extend(data.to_le_bytes());
    for i in 0..frames {
        let s = (f64::from(i) * hz * std::f64::consts::TAU / f64::from(rate)).sin() * 0.5;
        for c in 0..channels {
            let v = if c == 0 { s } else { s * 0.5 };
            out.extend(((v * 32767.0) as i16).to_le_bytes());
        }
    }
    out
}

fn samples(path: &Path) -> Vec<f32> {
    let shape = shape_of(path).unwrap();
    let bytes = fs::read(path).unwrap();
    bytes[HEADER as usize..]
        .chunks_exact(shape.align() as usize)
        .map(|f| i32::from_le_bytes([0, f[0], f[1], f[2]]) as f32 / 2_147_483_648.0)
        .collect()
}

#[test]
fn records_in_pieces_and_counts_them() {
    let dir = scratch("pieces");
    let path = dir.join("a.wav");
    create(&path, 1, 24).unwrap();
    assert_eq!(shape_of(&path).unwrap().frames, 0);
    let mut file = OpenOptions::new().append(true).open(&path).unwrap();
    file.write_all(&[1, 0, 0, 2, 0, 0, 3]).unwrap();
    // A crash may leave a frame half written; the rest is still good.
    assert_eq!(shape_of(&path).unwrap().frames, 2);
    let shape = finish(&path).unwrap();
    assert_eq!((shape.frames, shape.rate, shape.bits), (2, RATE, 24));
    assert_eq!(fs::metadata(&path).unwrap().len(), HEADER + 6);
    let head = fs::read(&path).unwrap();
    assert_eq!(u32::from_le_bytes(head[76..80].try_into().unwrap()), 6);
    assert!(create(&path, 3, 24).is_err());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn headers_grow_past_four_gigabytes() {
    let long = header(Shape {
        rate: RATE,
        channels: 2,
        bits: 24,
        frames: 1_000_000_000,
    });
    assert_eq!(long.len() as u64, HEADER);
    assert_eq!(&long[..4], b"RF64");
    assert_eq!(
        u64::from_le_bytes(long[28..36].try_into().unwrap()),
        6_000_000_000
    );
}

#[test]
fn brings_files_in_at_the_studios_rate() {
    let dir = scratch("import");
    let source = dir.join("tone.wav");
    fs::write(&source, tone(48_000, 1000.0, 2.0, 2)).unwrap();
    let to = dir.join("in.wav");
    let shape = import(&source, &to, &|_| true).unwrap();
    assert_eq!(shape.channels, 2);
    assert!((shape.frames as i64 - 88_200).abs() <= 1, "{shape:?}");
    let x = samples(&to);
    // In tune, at its level and not late: compare with the tone itself.
    let worst = (2000..80_000)
        .map(|i| {
            let want =
                (f64::from(i) * 1000.0 * std::f64::consts::TAU / f64::from(RATE)).sin() * 0.5;
            (f64::from(x[i as usize]) - want).abs()
        })
        .fold(0.0, f64::max);
    // The rate converter may sit half a sample off, which nobody hears.
    assert!(worst < 0.04, "{worst}");
    let peaks = fs::read(to.with_extension("peaks")).unwrap();
    let entries = u32::from_le_bytes(peaks[12..16].try_into().unwrap()) as usize;
    assert_eq!(entries, (shape.frames as usize).div_ceil(PEAK_STEP));
    assert_eq!(peaks.len(), 16 + entries * 3);
    // Highest sample 0.5 is 64 of 127; the level of both channels together is about -11 dB.
    assert_eq!(peaks[16 + entries + 50], 64);
    let level = (f64::from(peaks[16 + entries * 2 + 50]) - 255.0) / 2.0;
    assert!((level + 11.0).abs() < 0.6, "{level}");
    // Stopping leaves nothing behind.
    let long = dir.join("long.wav");
    fs::write(&long, tone(16_000, 300.0, 20.0, 1)).unwrap();
    let half = dir.join("half.wav");
    assert_eq!(import(&long, &half, &|_| false).unwrap_err(), "Stopped.");
    assert!(!half.exists());
    fs::remove_dir_all(dir).unwrap();
}

/// AAC comes in pieces of 1,024 samples, and so its length is often an exact number of the pieces
/// that are resampled together: nothing is left over at the end.
#[test]
fn brings_in_sound_without_a_rest() {
    let dir = scratch("even");
    let source = dir.join("even.wav");
    fs::write(&source, tone(48_000, 440.0, 20.0 * 2048.0 / 48_000.0, 2)).unwrap();
    let to = dir.join("to.wav");
    read_builtin(&source, &to, &|_| true).unwrap();
    let frames = shape_of(&to).unwrap().frames;
    assert_eq!(frames, 20 * 2048 * u64::from(RATE) / 48_000);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn folds_surround_into_stereo() {
    let out = split(&[0.1, 0.2, 0.3, 0.0, 0.1, 0.2], 6);
    assert_eq!(out.len(), 2);
    assert!((out[0][0] - (0.1 + 0.2121 + 0.05) * 0.6).abs() < 1e-3);
}

#[test]
fn keeps_to_its_own_folders() {
    assert!(check("../x").is_err());
    assert!(check("").is_err());
    assert!(check("a-1_b").is_ok());
    let base = Path::new("/tmp/book");
    assert_eq!(inside(base, "a/b.mp3").unwrap(), base.join("a/b.mp3"));
    assert_eq!(inside(base, "").unwrap(), base);
    for bad in ["../x", "/etc/passwd", "a/../../b", "C:\\x", "a\\b", "c:x"] {
        assert!(inside(base, bad).is_err(), "{bad}");
    }
    assert_eq!(clean_name(" A/B: the \"end\"? "), "A B the end");
    assert_eq!(clean_name("..."), "Untitled");
}

#[test]
fn writes_tags_ffmpeg_can_read() {
    let text = metadata(
        &[
            ("title".into(), "Salt; Fat = #1\nof \\ all".into()),
            ("empty".into(), " ".into()),
            ("bad\nkey".into(), "x".into()),
        ],
        &[Chapter {
            start: 0,
            end: 0,
            title: "One".into(),
        }],
    );
    assert_eq!(
        text,
        ";FFMETADATA1\ntitle=Salt\\; Fat \\= \\#1\\\nof \\\\ all\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1\ntitle=One\n"
    );
}

#[test]
fn makes_books_with_chapters_and_cover() {
    let Some(probe) = find_program("ffprobe").filter(|_| find_program("ffmpeg").is_some()) else {
        return;
    };
    let dir = scratch("encode");
    let source = dir.join("tone.wav");
    fs::write(&source, tone(44_100, 440.0, 6.0, 1)).unwrap();
    let mix = dir.join("mix.wav");
    import(&source, &mix, &|_| true).unwrap();
    let cover = dir.join("cover.png");
    image::RgbImage::from_pixel(64, 64, image::Rgb([200, 60, 40]))
        .save(&cover)
        .unwrap();
    let job = |format: &str| Encode {
        id: "t".into(),
        project: "p".into(),
        sound: "mix".into(),
        token: String::new(),
        path: String::new(),
        format: format.into(),
        bitrate: 96,
        tags: vec![
            ("title".into(), "ಬೆಳಕು and = Light".into()),
            ("artist".into(), "A. Writer".into()),
            ("genre".into(), "Audiobook".into()),
        ],
        chapters: vec![
            Chapter {
                start: 0,
                end: 2500,
                title: "Opening; credits".into(),
            },
            Chapter {
                start: 2500,
                end: 6000,
                title: "Chapter 1".into(),
            },
        ],
        cover: None,
    };
    let state = ConvertState::default();
    for format in ["m4b", "flac", "opus"] {
        let out = dir.join(format!("book.{format}"));
        let size = encode(&state, &job(format), &mix, Some(&cover), &out, &|_| {}).unwrap();
        assert!(size > 10_000, "{format} {size}");
        let said = std::process::Command::new(&probe)
            .args([
                "-v",
                "error",
                "-show_chapters",
                "-show_format",
                "-show_streams",
            ])
            .args(["-of", "json"])
            .arg(&out)
            .output()
            .unwrap();
        let v: Value = serde_json::from_slice(&said.stdout).unwrap();
        assert_eq!(v["chapters"].as_array().unwrap().len(), 2, "{format}");
        assert_eq!(v["chapters"][0]["tags"]["title"], "Opening; credits");
        assert_eq!(v["chapters"][1]["start_time"], "2.500000");
        if format == "m4b" {
            assert_eq!(v["format"]["tags"]["title"], "ಬೆಳಕು and = Light");
            assert_eq!(
                v["streams"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter(|s| s["codec_type"] == "video")
                    .count(),
                1
            );
        }
    }
    assert!(encode(&state, &job("exe"), &mix, None, &dir.join("x.exe"), &|_| {}).is_err());
    let left: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("meta-"))
        .collect();
    assert!(left.is_empty());
    fs::remove_dir_all(dir).unwrap();
}
