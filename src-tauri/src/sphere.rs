//! FFmpeg filter graphs for Globe & 360 Studio: pictures and videos turned into equirectangular
//! (360° by 180°) frames for globes and 360° players, dual-fisheye 360° camera footage stitched,
//! and stereo 3D made from two videos.  Plain functions of their settings, so the graphs can be
//! checked without the app; convert.rs reads the settings and runs FFmpeg.
//!
//! Angles are the studio's: a placement is the longitude and latitude of a picture's centre and a
//! clockwise turn about it (src/lib/sphere/project.ts draws the same geometry in the page).

/// A placement in FFmpeg's v360 terms.  v360 turns the view rather than the picture, so every
/// angle changes sign, and the turns are made in the order roll, pitch, yaw.
pub fn turn(yaw: f64, pitch: f64, roll: f64) -> String {
    format!(
        "yaw={:.4}:pitch={:.4}:roll={:.4}:rorder=rpy",
        wrap(-yaw),
        -pitch.clamp(-90.0, 90.0),
        wrap(-roll)
    )
}

/// An angle brought into −180° to 180°.
pub fn wrap(a: f64) -> f64 {
    (a + 180.0).rem_euclid(360.0) - 180.0
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// A flat picture on a panel touching the globe (as seen from its centre).
    Flat,
    /// A picture bent round the globe: its width and height are spans of longitude and latitude.
    Curved,
    Equirect,
    Fisheye,
    DualFisheye,
    Cube3x2,
    Cube6x1,
    Eac,
}

impl Kind {
    pub fn parse(word: &str) -> Kind {
        match word {
            "curved" => Kind::Curved,
            "equirect" => Kind::Equirect,
            "fisheye" => Kind::Fisheye,
            "dfisheye" => Kind::DualFisheye,
            "c3x2" => Kind::Cube3x2,
            "c6x1" => Kind::Cube6x1,
            "eac" => Kind::Eac,
            _ => Kind::Flat,
        }
    }

    fn v360(self) -> &'static str {
        match self {
            Kind::Flat => "flat",
            Kind::Curved | Kind::Equirect => "e",
            Kind::Fisheye | Kind::DualFisheye => "fisheye",
            Kind::Cube3x2 => "c3x2",
            Kind::Cube6x1 => "c6x1",
            Kind::Eac => "eac",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Background {
    /// Six hex digits.
    Colour(String),
    /// A picture given as this input.
    Picture(usize),
}

/// The two lenses of a 360° camera.
#[derive(Clone, Debug, PartialEq)]
pub struct Lenses {
    /// Each lens's field of view, degrees (180 and up).
    pub fov: f64,
    /// Degrees over which the lenses are blended at the seam.
    pub blend: f64,
    /// The lens looking forward is in the left half of the frame (FFmpeg's layout has it on the right).
    pub swap: bool,
    /// Corrections to the back lens: yaw, pitch, roll.
    pub back: (f64, f64, f64),
}

impl Default for Lenses {
    fn default() -> Self {
        Lenses {
            fov: 195.0,
            blend: 10.0,
            swap: false,
            back: (0.0, 0.0, 0.0),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Equirect {
    pub kind: Kind,
    /// Width of the frame made; its height is half of it.
    pub width: u32,
    pub hfov: f64,
    pub vfov: f64,
    pub yaw: f64,
    pub pitch: f64,
    pub roll: f64,
    /// Copies of a panel spaced evenly round the globe.
    pub repeat: u32,
    pub lenses: Lenses,
    /// Dual fisheye: the front lens is input 0 and the back lens input 1.
    pub two_files: bool,
    pub background: Background,
    /// Frame rate of the result, as FFmpeg writes it ("30000/1001").
    pub fps: String,
}

/// An even width from 256 to 8192 and half of it.
pub fn frame_size(width: u32) -> (u32, u32) {
    let w = width.clamp(256, 8192) / 4 * 4;
    (w, w / 2)
}

fn background(g: &mut Vec<String>, b: &Background, w: u32, h: u32, fps: &str) {
    match b {
        Background::Colour(hex) => {
            g.push(format!("color=c=0x{hex}:s={w}x{h}:r={fps},format=rgba[bg]"))
        }
        Background::Picture(i) => g.push(format!(
            "[{i}:v]loop=loop=-1:size=1,fps={fps},scale={w}:{h},setsar=1,format=rgba[bg]"
        )),
    }
}

/// The seam between the two lenses of a 360° camera, blended: the front lens's share of each
/// point, by its angle from that lens's axis, smoothed over `band` degrees about 90°.
fn seam_mask(w: u32, h: u32, band: f64, label: &str) -> String {
    let band = band.max(0.5);
    format!(
        "color=c=black:s={w}x{h}:r=25:d=0.04,format=gray,geq=lum='st(0,clip((90+{half:.3}-acos(cos((0.5-(Y+0.5)/H)*PI)*cos(((X+0.5)/W-0.5)*2*PI))*180/PI)/{band:.3},0,1));255*ld(0)*ld(0)*(3-2*ld(0))',loop=loop=-1:size=1[{label}]",
        half = band / 2.0
    )
}

/// Stitches a dual-fisheye picture (input `single`) or two lens pictures (`front`, `back`) into
/// an equirectangular frame labelled `{prefix}st`, with the front lens at longitude 0.
fn stitch(
    g: &mut Vec<String>,
    prefix: &str,
    sources: (&str, Option<&str>),
    lenses: &Lenses,
    w: u32,
    h: u32,
) {
    let fov = lenses.fov.clamp(180.0, 240.0);
    let band = lenses.blend.clamp(0.5, (fov - 180.0).max(0.5));
    match sources {
        (front, Some(back)) => {
            g.push(format!("{front}format=rgba[{prefix}f0]"));
            g.push(format!("{back}format=rgba[{prefix}b0]"));
        }
        (both, None) => {
            let (fx, bx) = if lenses.swap {
                ("0", "iw/2")
            } else {
                ("iw/2", "0")
            };
            g.push(format!(
                "{both}format=rgba,split=2[{prefix}a][{prefix}b];[{prefix}a]crop=iw/2:ih:{fx}:0[{prefix}f0];[{prefix}b]crop=iw/2:ih:{bx}:0[{prefix}b0]"
            ));
        }
    }
    g.push(format!(
        "[{prefix}f0]v360=input=fisheye:output=e:ih_fov={fov:.3}:iv_fov={fov:.3}:w={w}:h={h}:interp=cubic[{prefix}front]"
    ));
    let (by, bp, br) = lenses.back;
    g.push(format!(
        "[{prefix}b0]v360=input=fisheye:output=e:ih_fov={fov:.3}:iv_fov={fov:.3}:{}:w={w}:h={h}:interp=cubic[{prefix}back]",
        turn(180.0 + by, bp, br)
    ));
    g.push(seam_mask(w, h, band, &format!("{prefix}mask")));
    g.push(format!(
        "[{prefix}front][{prefix}mask]alphamerge[{prefix}fm]"
    ));
    g.push(format!(
        "[{prefix}back][{prefix}fm]overlay=shortest=1:format=auto[{prefix}st]"
    ));
}

fn turned(yaw: f64, pitch: f64, roll: f64) -> bool {
    wrap(yaw).abs() > 1e-6 || pitch.abs() > 1e-6 || wrap(roll).abs() > 1e-6
}

/// The filter graph making an equirectangular frame; its result is labelled [out].
pub fn equirect_graph(e: &Equirect) -> String {
    let (w, h) = frame_size(e.width);
    let t = turn(e.yaw, e.pitch, e.roll);
    let mut g = Vec::new();
    match e.kind {
        Kind::Flat | Kind::Curved => {
            let n = e.repeat.clamp(1, 8);
            background(&mut g, &e.background, w, h, &e.fps);
            let mut split = format!("[0:v]format=rgba,split={n}");
            for k in 0..n {
                split.push_str(&format!("[f{k}]"));
            }
            g.push(split);
            for k in 0..n {
                let t = turn(e.yaw + 360.0 * f64::from(k) / f64::from(n), e.pitch, e.roll);
                if e.kind == Kind::Flat {
                    g.push(format!(
                        "[f{k}]v360=input=flat:output=e:ih_fov={:.3}:iv_fov={:.3}:{t}:w={w}:h={h}:interp=cubic:alpha_mask=1[p{k}]",
                        e.hfov.clamp(1.0, 179.0),
                        e.vfov.clamp(1.0, 179.0)
                    ));
                } else {
                    // Laid out as a patch of an equirectangular frame, then turned into place.
                    let pw = ((f64::from(w) * e.hfov.clamp(1.0, 360.0) / 360.0).round() as u32)
                        .clamp(2, w)
                        / 2
                        * 2;
                    let ph = ((f64::from(h) * e.vfov.clamp(1.0, 180.0) / 180.0).round() as u32)
                        .clamp(2, h)
                        / 2
                        * 2;
                    g.push(format!(
                        "[f{k}]scale={pw}:{ph},setsar=1,pad={w}:{h}:{}:{}:color=black@0,v360=input=e:output=e:{t}:w={w}:h={h}:interp=cubic[p{k}]",
                        (w - pw) / 2,
                        (h - ph) / 2
                    ));
                }
            }
            let mut last = "bg".to_string();
            for k in 0..n {
                let next = format!("o{k}");
                g.push(format!(
                    "[{last}][p{k}]overlay=shortest=1:format=auto[{next}]"
                ));
                last = next;
            }
            g.push(format!("[{last}]format=yuv420p[out]"));
        }
        Kind::Fisheye => {
            background(&mut g, &e.background, w, h, &e.fps);
            let fov = e.hfov.clamp(60.0, 360.0);
            g.push(format!(
                "[0:v]format=rgba,v360=input=fisheye:output=e:ih_fov={fov:.3}:iv_fov={fov:.3}:{t}:w={w}:h={h}:interp=cubic:alpha_mask=1[p0]"
            ));
            g.push("[bg][p0]overlay=shortest=1:format=auto,format=yuv420p[out]".into());
        }
        Kind::DualFisheye => {
            let sources = if e.two_files {
                ("[0:v]", Some("[1:v]"))
            } else {
                ("[0:v]", None)
            };
            stitch(&mut g, "", sources, &e.lenses, w, h);
            if turned(e.yaw, e.pitch, e.roll) {
                g.push(format!(
                    "[st]v360=input=e:output=e:{t}:w={w}:h={h}:interp=cubic,format=yuv420p[out]"
                ));
            } else {
                g.push("[st]format=yuv420p[out]".into());
            }
        }
        Kind::Equirect | Kind::Cube3x2 | Kind::Cube6x1 | Kind::Eac => {
            g.push(format!(
                "[0:v]v360=input={}:output=e:{t}:w={w}:h={h}:interp=cubic,format=yuv420p[out]",
                e.kind.v360()
            ));
        }
    }
    g.join(";")
}

/* ------------------------------------------------------------- stereo 3D -- */

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Layout {
    /// Side by side, each eye at full width.
    Sbs,
    /// Side by side in the width of one picture.
    SbsHalf,
    /// Top and bottom, each eye at full height.
    Tb,
    TbHalf,
    /// Red and cyan glasses (Dubois's colours).
    Anaglyph,
}

impl Layout {
    pub fn parse(word: &str) -> Layout {
        match word {
            "sbs-half" => Layout::SbsHalf,
            "tb" => Layout::Tb,
            "tb-half" => Layout::TbHalf,
            "anaglyph" => Layout::Anaglyph,
            _ => Layout::Sbs,
        }
    }

    /// The end of the file name that 3D players look for.
    pub fn suffix(self) -> &'static str {
        match self {
            Layout::Sbs => "_LR",
            Layout::SbsHalf => "_3dh",
            Layout::Tb => "_TB",
            Layout::TbHalf => "_3dv",
            Layout::Anaglyph => "_anaglyph",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Stereo {
    pub layout: Layout,
    /// Seconds skipped at the start of each video, so the two run in step.
    pub left_start: f64,
    pub right_start: f64,
    /// Pixels the right picture is moved: across (depth) and down (lining up the cameras).
    pub dx: i32,
    pub dy: i32,
    pub swap: bool,
    /// Size of each eye's picture.
    pub width: u32,
    pub height: u32,
    pub fps: String,
}

fn start(seconds: f64) -> String {
    if seconds > 0.0 {
        format!("trim=start={seconds:.3},setpts=PTS-STARTPTS,")
    } else {
        "setpts=PTS-STARTPTS,".into()
    }
}

/// Moves a picture by dx, dy pixels inside its own frame (what moves off is lost, black comes in).
fn shift(w: u32, h: u32, dx: i32, dy: i32) -> String {
    if dx == 0 && dy == 0 {
        return String::new();
    }
    let (ax, ay) = (dx.unsigned_abs().min(w - 2), dy.unsigned_abs().min(h - 2));
    let (cx, px) = if dx < 0 { (ax, 0) } else { (0, ax) };
    let (cy, py) = if dy < 0 { (ay, 0) } else { (0, ay) };
    format!(
        ",crop={}:{}:{cx}:{cy},pad={w}:{h}:{px}:{py}:color=black",
        w - ax,
        h - ay
    )
}

/// The filter graph putting two videos together as stereo 3D; its result is labelled [out].
pub fn stereo_graph(s: &Stereo) -> String {
    let (w, h) = (
        s.width.clamp(16, 8192) / 2 * 2,
        s.height.clamp(16, 8192) / 2 * 2,
    );
    let fps = &s.fps;
    let mut g = vec![
        format!(
            "[0:v]{}fps={fps},scale={w}:{h},setsar=1[l]",
            start(s.left_start)
        ),
        format!(
            "[1:v]{}fps={fps},scale={w}:{h},setsar=1{}[r]",
            start(s.right_start),
            shift(w, h, s.dx, s.dy)
        ),
    ];
    let (a, b) = if s.swap { ("r", "l") } else { ("l", "r") };
    g.push(match s.layout {
        Layout::Sbs => format!("[{a}][{b}]hstack=inputs=2:shortest=1,format=yuv420p[out]"),
        Layout::SbsHalf => format!(
            "[{a}][{b}]hstack=inputs=2:shortest=1,scale={w}:{h},setsar=1,format=yuv420p[out]"
        ),
        Layout::Tb => format!("[{a}][{b}]vstack=inputs=2:shortest=1,format=yuv420p[out]"),
        Layout::TbHalf => format!(
            "[{a}][{b}]vstack=inputs=2:shortest=1,scale={w}:{h},setsar=1,format=yuv420p[out]"
        ),
        Layout::Anaglyph => format!(
            "[{a}][{b}]hstack=inputs=2:shortest=1,stereo3d=in=sbsl:out=arcd,format=yuv420p[out]"
        ),
    });
    g.join(";")
}

/// The sound of one of the two videos, from the same moment as its picture; labelled [aout].
pub fn stereo_audio(input: usize, skip: f64) -> String {
    if skip > 0.0 {
        format!("[{input}:a]atrim=start={skip:.3},asetpts=PTS-STARTPTS[aout]")
    } else {
        format!("[{input}:a]asetpts=PTS-STARTPTS[aout]")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source360 {
    /// Each eye is already an equirectangular 360° video.
    Equirect,
    /// Each eye is a dual-fisheye video from a 360° camera.
    DualFisheye,
    /// Each eye is one fisheye lens looking forward (VR180).
    Fisheye180,
}

impl Source360 {
    pub fn parse(word: &str) -> Source360 {
        match word {
            "dfisheye" => Source360::DualFisheye,
            "vr180" => Source360::Fisheye180,
            _ => Source360::Equirect,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Stereo360 {
    pub source: Source360,
    pub lenses: Lenses,
    /// Width of each eye's 360° frame (VR180: each eye's square).
    pub width: u32,
    /// Corrections to the right eye: yaw, pitch, roll.
    pub right: (f64, f64, f64),
    /// Top and bottom (left eye on top), else side by side.
    pub top_bottom: bool,
    pub left_start: f64,
    pub right_start: f64,
    pub fps: String,
}

impl Stereo360 {
    pub fn suffix(&self) -> &'static str {
        match (self.source, self.top_bottom) {
            (Source360::Fisheye180, _) => "_180_LR",
            (_, true) => "_360_TB",
            (_, false) => "_360_LR",
        }
    }
}

/// The filter graph making a stereo 360° (or VR180) video from one video for each eye; [out].
pub fn stereo360_graph(s: &Stereo360) -> String {
    let fps = &s.fps;
    let mut g = Vec::new();
    let (ry, rp, rr) = s.right;
    if s.source == Source360::Fisheye180 {
        let size = s.width.clamp(256, 8192) / 2 * 2;
        let fov = s.lenses.fov.clamp(150.0, 240.0);
        for (i, eye) in ["l", "r"].iter().enumerate() {
            let skip = if i == 0 { s.left_start } else { s.right_start };
            let fix = if i == 1 {
                format!(":{}", turn(ry, rp, rr))
            } else {
                String::new()
            };
            g.push(format!(
                "[{i}:v]{}fps={fps},v360=input=fisheye:output=he:ih_fov={fov:.3}:iv_fov={fov:.3}{fix}:w={size}:h={size}:interp=cubic[{eye}]",
                start(skip)
            ));
        }
        g.push("[l][r]hstack=inputs=2:shortest=1,format=yuv420p[out]".into());
        return g.join(";");
    }
    let (w, h) = frame_size(s.width);
    for (i, eye) in ["l", "r"].iter().enumerate() {
        let skip = if i == 0 { s.left_start } else { s.right_start };
        let source = format!("[{i}:v]{}fps={fps},", start(skip));
        let fix = i == 1 && turned(ry, rp, rr);
        match s.source {
            Source360::Equirect => {
                if fix {
                    g.push(format!(
                        "{source}v360=input=e:output=e:{}:w={w}:h={h}:interp=cubic[{eye}]",
                        turn(ry, rp, rr)
                    ));
                } else {
                    g.push(format!("{source}scale={w}:{h},setsar=1[{eye}]"));
                }
            }
            Source360::DualFisheye => {
                stitch(&mut g, eye, (&source, None), &s.lenses, w, h);
                if fix {
                    g.push(format!(
                        "[{eye}st]v360=input=e:output=e:{}:w={w}:h={h}:interp=cubic[{eye}]",
                        turn(ry, rp, rr)
                    ));
                } else {
                    g.push(format!("[{eye}st]null[{eye}]"));
                }
            }
            Source360::Fisheye180 => unreachable!(),
        }
    }
    let stack = if s.top_bottom { "vstack" } else { "hstack" };
    g.push(format!(
        "[l][r]{stack}=inputs=2:shortest=1,format=yuv420p[out]"
    ));
    g.join(";")
}

/// Encoder arguments: H.264 for any player, or HEVC for smaller files at 8K.
pub fn codec(name: &str, crf: f64) -> Vec<String> {
    let crf = format!("{}", crf.round() as i64);
    if name == "h265" {
        [
            "-c:v", "libx265", "-preset", "medium", "-crf", &crf, "-pix_fmt", "yuv420p", "-tag:v",
            "hvc1",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect()
    } else {
        [
            "-c:v", "libx264", "-preset", "medium", "-crf", &crf, "-pix_fmt", "yuv420p",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn flat() -> Equirect {
        Equirect {
            kind: Kind::Flat,
            width: 1024,
            hfov: 80.0,
            vfov: 45.0,
            yaw: 30.0,
            pitch: 10.0,
            roll: 5.0,
            repeat: 1,
            lenses: Lenses::default(),
            two_files: false,
            background: Background::Colour("000000".into()),
            fps: "25".into(),
        }
    }

    #[test]
    fn turns_change_sign_for_v360() {
        assert_eq!(
            turn(30.0, 10.0, 5.0),
            "yaw=-30.0000:pitch=-10.0000:roll=-5.0000:rorder=rpy"
        );
        assert_eq!(
            turn(190.0, 100.0, -180.0),
            "yaw=170.0000:pitch=-90.0000:roll=-180.0000:rorder=rpy"
        );
        assert_eq!(wrap(540.0), -180.0);
        assert_eq!(frame_size(1000), (1000, 500));
        assert_eq!(frame_size(99_999), (8192, 4096));
    }

    #[test]
    fn panels_are_placed_and_repeated_round_the_globe() {
        let one = equirect_graph(&flat());
        assert!(one.contains("v360=input=flat:output=e:ih_fov=80.000:iv_fov=45.000:yaw=-30.0000"));
        assert!(one.ends_with("[o0]format=yuv420p[out]"));
        let four = equirect_graph(&Equirect {
            repeat: 4,
            ..flat()
        });
        assert!(four.contains("split=4[f0][f1][f2][f3]"));
        assert!(four.contains("yaw=-120.0000"));
        assert!(four.contains("[o2][p3]overlay"));
        let curved = equirect_graph(&Equirect {
            kind: Kind::Curved,
            hfov: 90.0,
            vfov: 45.0,
            ..flat()
        });
        assert!(curved.contains("scale=256:128,setsar=1,pad=1024:512:384:192:color=black@0"));
        let picture = equirect_graph(&Equirect {
            background: Background::Picture(1),
            ..flat()
        });
        assert!(picture.starts_with("[1:v]loop=loop=-1:size=1"));
    }

    #[test]
    fn dual_fisheye_is_stitched_with_a_soft_seam() {
        let g = equirect_graph(&Equirect {
            kind: Kind::DualFisheye,
            yaw: 0.0,
            pitch: 0.0,
            roll: 0.0,
            ..flat()
        });
        assert!(g.contains("crop=iw/2:ih:iw/2:0[f0]"));
        assert!(g.contains("yaw=180.0000") || g.contains("yaw=-180.0000"));
        assert!(g.contains("alphamerge"));
        assert!(g.ends_with("[st]format=yuv420p[out]"));
        let two = equirect_graph(&Equirect {
            kind: Kind::DualFisheye,
            two_files: true,
            ..flat()
        });
        assert!(two.starts_with("[0:v]format=rgba[f0];[1:v]format=rgba[b0]"));
        assert!(two.contains("[st]v360=input=e:output=e:yaw=-30.0000"));
    }

    #[test]
    fn stereo_layouts() {
        let s = Stereo {
            layout: Layout::Sbs,
            left_start: 0.0,
            right_start: 0.5,
            dx: -6,
            dy: 3,
            swap: false,
            width: 640,
            height: 360,
            fps: "30".into(),
        };
        let g = stereo_graph(&s);
        assert!(g.contains("[1:v]trim=start=0.500,setpts=PTS-STARTPTS,fps=30,scale=640:360,setsar=1,crop=634:357:6:0,pad=640:360:0:3:color=black[r]"));
        assert!(g.contains("[l][r]hstack"));
        assert!(stereo_graph(&Stereo {
            layout: Layout::Anaglyph,
            swap: true,
            ..s.clone()
        })
        .contains("[r][l]hstack=inputs=2:shortest=1,stereo3d=in=sbsl:out=arcd"));
        assert!(stereo_graph(&Stereo {
            layout: Layout::TbHalf,
            ..s.clone()
        })
        .contains("vstack=inputs=2:shortest=1,scale=640:360"));
        assert_eq!(Layout::parse("tb").suffix(), "_TB");
        assert_eq!(
            stereo_audio(1, 0.5),
            "[1:a]atrim=start=0.500,asetpts=PTS-STARTPTS[aout]"
        );
    }

    #[test]
    fn stereo_360_and_vr180() {
        let s = Stereo360 {
            source: Source360::DualFisheye,
            lenses: Lenses::default(),
            width: 1024,
            right: (1.0, 0.0, 0.0),
            top_bottom: true,
            left_start: 0.0,
            right_start: 0.0,
            fps: "30".into(),
        };
        let g = stereo360_graph(&s);
        assert!(g.contains("[lst]null[l]"));
        assert!(g.contains("[rst]v360=input=e:output=e:yaw=-1.0000"));
        assert!(g.ends_with("[l][r]vstack=inputs=2:shortest=1,format=yuv420p[out]"));
        assert_eq!(s.suffix(), "_360_TB");
        let vr = Stereo360 {
            source: Source360::Fisheye180,
            ..s
        };
        assert!(stereo360_graph(&vr).contains("output=he"));
        assert_eq!(vr.suffix(), "_180_LR");
    }

    /// Runs every graph through FFmpeg on made-up clips, when FFmpeg is installed.
    #[test]
    fn ffmpeg_accepts_the_graphs() {
        let ffmpeg = std::env::var("BENCHTOP_FFMPEG").unwrap_or_else(|_| "ffmpeg".into());
        if Command::new(&ffmpeg).arg("-version").output().is_err() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("benchtop-sphere-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let clip = |name: &str, size: &str| {
            let path = dir.join(name);
            let ok = Command::new(&ffmpeg)
                .args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-y",
                    "-f",
                    "lavfi",
                    "-i",
                    &format!("testsrc2=s={size}:r=25:d=1"),
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=d=1",
                    "-shortest",
                    "-pix_fmt",
                    "yuv420p",
                ])
                .arg(&path)
                .status()
                .unwrap()
                .success();
            assert!(ok, "making {name}");
            path
        };
        let video = clip("v.mp4", "320x240");
        let dual = clip("dual.mp4", "512x256");
        let picture = dir.join("bg.png");
        assert!(Command::new(&ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=navy:s=200x100:d=0.04",
                "-frames:v",
                "1"
            ])
            .arg(&picture)
            .status()
            .unwrap()
            .success());
        let run = |inputs: &[&std::path::Path], graph: &str, audio: Option<String>| {
            let mut cmd = Command::new(&ffmpeg);
            cmd.args(["-hide_banner", "-loglevel", "error", "-y"]);
            for i in inputs {
                cmd.arg("-i").arg(i);
            }
            let graph = match &audio {
                Some(a) => format!("{graph};{a}"),
                None => graph.to_string(),
            };
            cmd.args(["-filter_complex", &graph, "-map", "[out]"]);
            if audio.is_some() {
                cmd.args(["-map", "[aout]"]);
            }
            cmd.args([
                "-t",
                "0.4",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-f",
                "mp4",
            ])
            .arg(dir.join("out.mp4"));
            let out = cmd.output().unwrap();
            assert!(
                out.status.success(),
                "{graph}\n{}",
                String::from_utf8_lossy(&out.stderr)
            );
        };
        let small = |e: Equirect| Equirect { width: 512, ..e };
        run(
            &[&video],
            &equirect_graph(&small(Equirect {
                repeat: 3,
                ..flat()
            })),
            None,
        );
        run(
            &[&video, &picture],
            &equirect_graph(&small(Equirect {
                kind: Kind::Curved,
                background: Background::Picture(1),
                ..flat()
            })),
            None,
        );
        run(
            &[&video],
            &equirect_graph(&small(Equirect {
                kind: Kind::Fisheye,
                hfov: 190.0,
                ..flat()
            })),
            None,
        );
        run(
            &[&dual],
            &equirect_graph(&small(Equirect {
                kind: Kind::DualFisheye,
                ..flat()
            })),
            None,
        );
        run(
            &[&video, &video],
            &equirect_graph(&small(Equirect {
                kind: Kind::DualFisheye,
                two_files: true,
                yaw: 0.0,
                pitch: 0.0,
                roll: 0.0,
                ..flat()
            })),
            None,
        );
        run(
            &[&dual],
            &equirect_graph(&small(Equirect {
                kind: Kind::Equirect,
                ..flat()
            })),
            None,
        );
        let st = Stereo {
            layout: Layout::Anaglyph,
            left_start: 0.0,
            right_start: 0.2,
            dx: 4,
            dy: -2,
            swap: false,
            width: 320,
            height: 240,
            fps: "25".into(),
        };
        for layout in [
            Layout::Sbs,
            Layout::SbsHalf,
            Layout::Tb,
            Layout::TbHalf,
            Layout::Anaglyph,
        ] {
            run(
                &[&video, &video],
                &stereo_graph(&Stereo {
                    layout,
                    ..st.clone()
                }),
                Some(stereo_audio(1, 0.2)),
            );
        }
        let s3 = Stereo360 {
            source: Source360::DualFisheye,
            lenses: Lenses::default(),
            width: 512,
            right: (2.0, 1.0, 0.0),
            top_bottom: true,
            left_start: 0.0,
            right_start: 0.1,
            fps: "25".into(),
        };
        run(&[&dual, &dual], &stereo360_graph(&s3), None);
        run(
            &[&dual, &dual],
            &stereo360_graph(&Stereo360 {
                source: Source360::Equirect,
                top_bottom: false,
                ..s3.clone()
            }),
            None,
        );
        run(
            &[&video, &video],
            &stereo360_graph(&Stereo360 {
                source: Source360::Fisheye180,
                width: 256,
                ..s3
            }),
            None,
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
