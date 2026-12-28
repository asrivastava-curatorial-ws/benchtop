//! Pictures, and how they are laid over each other: sampling, blending, masks and colour tables.
//!
//! Every picture is RGBA with 8 bits a channel, its colours already multiplied by its alpha.
//! Work is shared between the processor's cores by rows.

use std::sync::OnceLock;

#[derive(Clone, Debug, PartialEq)]
pub struct Picture {
    pub w: usize,
    pub h: usize,
    pub data: Vec<u8>,
    /// Nothing shines through anywhere.
    pub solid: bool,
}

fn threads() -> usize {
    static COUNT: OnceLock<usize> = OnceLock::new();
    *COUNT.get_or_init(|| {
        std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(2)
            .clamp(1, 16)
    })
}

/// Runs `work` on every row (its number and its bytes), on several cores when it pays.
pub fn each_row<T: Send>(data: &mut [T], stride: usize, work: impl Fn(usize, &mut [T]) + Sync) {
    if stride == 0 || data.is_empty() {
        return;
    }
    let rows = data.len() / stride;
    let count = threads().min(rows / 24).max(1);
    if count == 1 || data.len() < 60_000 {
        for (y, row) in data.chunks_exact_mut(stride).enumerate() {
            work(y, row);
        }
        return;
    }
    let band = rows.div_ceil(count);
    std::thread::scope(|s| {
        for (i, part) in data.chunks_mut(band * stride).enumerate() {
            let work = &work;
            s.spawn(move || {
                for (y, row) in part.chunks_exact_mut(stride).enumerate() {
                    work(i * band + y, row);
                }
            });
        }
    });
}

#[inline]
pub fn part(a: u32, b: u32) -> u32 {
    let x = a * b + 128;
    (x + (x >> 8)) >> 8
}

impl Picture {
    pub fn empty(w: usize, h: usize) -> Self {
        Self {
            w,
            h,
            data: vec![0; w * h * 4],
            solid: false,
        }
    }
    /// One colour, given as red, green, blue and alpha that are not multiplied yet.
    pub fn filled(w: usize, h: usize, colour: [u8; 4]) -> Self {
        let a = u32::from(colour[3]);
        let px = [
            part(colour[0].into(), a) as u8,
            part(colour[1].into(), a) as u8,
            part(colour[2].into(), a) as u8,
            colour[3],
        ];
        let mut data = vec![0; w * h * 4];
        each_row(&mut data, w * 4, |_, row| {
            for p in row.chunks_exact_mut(4) {
                p.copy_from_slice(&px);
            }
        });
        Self {
            w,
            h,
            data,
            solid: colour[3] == 255,
        }
    }
    /// From pixels whose colours are not multiplied by their alpha.
    pub fn from_straight(w: usize, h: usize, mut data: Vec<u8>, may_shine: bool) -> Self {
        let mut solid = true;
        if may_shine {
            solid = data.chunks_exact(4).all(|p| p[3] == 255);
            if !solid {
                each_row(&mut data, w * 4, |_, row| {
                    for p in row.chunks_exact_mut(4) {
                        let a = u32::from(p[3]);
                        for c in &mut p[..3] {
                            *c = part((*c).into(), a) as u8;
                        }
                    }
                });
            }
        }
        Self { w, h, data, solid }
    }
    /// Pixels as files and canvases want them.
    pub fn into_straight(mut self) -> Vec<u8> {
        if !self.solid {
            each_row(&mut self.data, self.w * 4, |_, row| {
                for p in row.chunks_exact_mut(4) {
                    let a = u32::from(p[3]);
                    if a != 0 && a != 255 {
                        for c in &mut p[..3] {
                            *c = ((u32::from(*c) * 255 + a / 2) / a).min(255) as u8;
                        }
                    }
                }
            });
        }
        self.data
    }
    pub fn at(&self, x: usize, y: usize) -> [u8; 4] {
        let i = (y * self.w + x) * 4;
        [
            self.data[i],
            self.data[i + 1],
            self.data[i + 2],
            self.data[i + 3],
        ]
    }
    /// Half as wide and high; every pixel is the mean of four.
    pub fn half(&self) -> Self {
        let (w, h) = ((self.w / 2).max(1), (self.h / 2).max(1));
        let mut data = vec![0; w * h * 4];
        each_row(&mut data, w * 4, |y, row| {
            let (y0, y1) = ((y * 2).min(self.h - 1), (y * 2 + 1).min(self.h - 1));
            for (x, p) in row.chunks_exact_mut(4).enumerate() {
                let (x0, x1) = ((x * 2).min(self.w - 1), (x * 2 + 1).min(self.w - 1));
                for (c, v) in p.iter_mut().enumerate() {
                    let at = |x: usize, y: usize| u32::from(self.data[(y * self.w + x) * 4 + c]);
                    *v = ((at(x0, y0) + at(x1, y0) + at(x0, y1) + at(x1, y1) + 2) / 4) as u8;
                }
            }
        });
        Self {
            w,
            h,
            data,
            solid: self.solid,
        }
    }
}

/* --------------------------------------------------------------- blending -- */

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default, serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Blend {
    #[default]
    Normal,
    Multiply,
    Screen,
    Overlay,
    Darken,
    Lighten,
    Add,
    Subtract,
    Difference,
    Exclusion,
    HardLight,
    SoftLight,
    ColourDodge,
    ColourBurn,
}

/// The colour that one full pixel makes of another; 0 to 1, below first.
fn mixed(mode: Blend, b: f32, s: f32) -> f32 {
    match mode {
        Blend::Normal => s,
        Blend::Multiply => b * s,
        Blend::Screen => b + s - b * s,
        Blend::Overlay => mixed(Blend::HardLight, s, b),
        Blend::Darken => b.min(s),
        Blend::Lighten => b.max(s),
        Blend::Add => (b + s).min(1.0),
        Blend::Subtract => (b - s).max(0.0),
        Blend::Difference => (b - s).abs(),
        Blend::Exclusion => b + s - 2.0 * b * s,
        Blend::HardLight => {
            if s <= 0.5 {
                2.0 * b * s
            } else {
                1.0 - 2.0 * (1.0 - b) * (1.0 - s)
            }
        }
        Blend::SoftLight => {
            if s <= 0.5 {
                b - (1.0 - 2.0 * s) * b * (1.0 - b)
            } else {
                let d = if b <= 0.25 {
                    ((16.0 * b - 12.0) * b + 4.0) * b
                } else {
                    b.sqrt()
                };
                b + (2.0 * s - 1.0) * (d - b)
            }
        }
        Blend::ColourDodge => {
            if b <= 0.0 {
                0.0
            } else if s >= 1.0 {
                1.0
            } else {
                (b / (1.0 - s)).min(1.0)
            }
        }
        Blend::ColourBurn => {
            if b >= 1.0 {
                1.0
            } else if s <= 0.0 {
                0.0
            } else {
                1.0 - ((1.0 - b) / s).min(1.0)
            }
        }
    }
}

/// Lays one pixel over another; `k` (0 to 255) makes the upper one weaker.
#[inline]
pub fn over(below: &mut [u8], px: [u8; 4], k: u32, mode: Blend) {
    if k == 0 || px[3] == 0 {
        return;
    }
    if mode == Blend::Normal {
        let a = part(px[3].into(), k);
        if a == 255 {
            below.copy_from_slice(&px);
            return;
        }
        let keep = 255 - a;
        for (b, s) in below.iter_mut().zip(px) {
            *b = (part(s.into(), k) + part((*b).into(), keep)).min(255) as u8;
        }
        return;
    }
    let sa = f32::from(px[3]) * k as f32 / 65025.0;
    let ba = f32::from(below[3]) / 255.0;
    let (ps, pb) = (f32::from(px[3]).max(1.0), f32::from(below[3]).max(1.0));
    for c in 0..3 {
        let s = (f32::from(px[c]) / ps).min(1.0);
        let b = (f32::from(below[c]) / pb).min(1.0);
        let v = s * sa * (1.0 - ba) + b * ba * (1.0 - sa) + sa * ba * mixed(mode, b, s);
        below[c] = (v * 255.0 + 0.5) as u8;
    }
    below[3] = ((sa + ba - sa * ba) * 255.0 + 0.5) as u8;
}

/* ------------------------------------------------------------------- masks -- */

/// How much of every pixel of the frame is let through.
pub struct Mask {
    pub w: usize,
    pub data: Vec<u8>,
}

impl Mask {
    /// A closed outline, given in pixels of the frame; `feather` softens its edge.
    pub fn outline(w: usize, h: usize, points: &[[f64; 2]], feather: f64, invert: bool) -> Self {
        let mut data = vec![0u8; w * h];
        const SUB: usize = 5;
        each_row(&mut data, w, |y, row| {
            let mut sums = vec![0f32; w + 1];
            for s in 0..SUB {
                let yy = y as f64 + (s as f64 + 0.5) / SUB as f64;
                let mut cuts: Vec<f64> = Vec::new();
                for i in 0..points.len() {
                    let (a, b) = (points[i], points[(i + 1) % points.len()]);
                    if (a[1] <= yy) != (b[1] <= yy) {
                        cuts.push(a[0] + (yy - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
                    }
                }
                cuts.sort_by(f64::total_cmp);
                for pair in cuts.chunks_exact(2) {
                    let (from, to) = (pair[0].clamp(0.0, w as f64), pair[1].clamp(0.0, w as f64));
                    let (i, j) = (from as usize, to as usize);
                    if i == j {
                        sums[i] += (to - from) as f32;
                        continue;
                    }
                    sums[i] += (i as f64 + 1.0 - from) as f32;
                    for v in &mut sums[i + 1..j] {
                        *v += 1.0;
                    }
                    sums[j] += (to - j as f64) as f32;
                }
            }
            for (v, sum) in row.iter_mut().zip(&sums) {
                *v = (sum / SUB as f32 * 255.0 + 0.5).min(255.0) as u8;
            }
        });
        if feather > 0.3 {
            soften(&mut data, w, h, feather);
        }
        if invert {
            each_row(&mut data, w, |_, row| {
                for v in row {
                    *v = 255 - *v;
                }
            });
        }
        Self { w, data }
    }
}

/// Three box blurs of one channel, close to a Gaussian; `radius` is where it has faded to little.
fn soften(data: &mut [u8], w: usize, h: usize, radius: f64) {
    for r in boxes(radius / 2.0) {
        if r == 0 {
            continue;
        }
        each_row(data, w, |_, row| {
            let src = row.to_vec();
            let n = (2 * r + 1) as u32;
            let mut sum: u32 = (0..=2 * r)
                .map(|i| u32::from(src[i.saturating_sub(r).min(w - 1)]))
                .sum();
            for (x, v) in row.iter_mut().enumerate() {
                *v = ((sum + n / 2) / n) as u8;
                sum += u32::from(src[(x + r + 1).min(w - 1)]);
                sum -= u32::from(src[x.saturating_sub(r)]);
            }
        });
        let src = data.to_vec();
        let mut turned = vec![0u8; w * h];
        each_row(&mut turned, h, |x, col| {
            let n = (2 * r + 1) as u32;
            let at = |y: usize| u32::from(src[y.min(h - 1) * w + x]);
            let mut sum: u32 = (0..=2 * r).map(|i| at(i.saturating_sub(r))).sum();
            for (y, v) in col.iter_mut().enumerate() {
                *v = ((sum + n / 2) / n) as u8;
                sum += at(y + r + 1);
                sum -= at(y.saturating_sub(r));
            }
        });
        each_row(data, w, |y, row| {
            for (x, v) in row.iter_mut().enumerate() {
                *v = turned[x * h + y];
            }
        });
    }
}

/// Radii of three box blurs that together have this standard deviation.
pub fn boxes(sigma: f64) -> [usize; 3] {
    if sigma < 0.3 {
        return [0; 3];
    }
    let ideal = (12.0 * sigma * sigma / 3.0 + 1.0).sqrt();
    let low = {
        let f = ideal.floor() as i64;
        if f % 2 == 0 {
            f - 1
        } else {
            f
        }
    }
    .max(1);
    let l = low as f64;
    let m = ((12.0 * sigma * sigma - 3.0 * l * l - 12.0 * l - 9.0) / (-4.0 * l - 4.0)).round();
    std::array::from_fn(|i| ((if (i as f64) < m { low } else { low + 2 }) as usize - 1) / 2)
}

/* ----------------------------------------------------------------- drawing -- */

pub struct Draw<'a> {
    /// From the picture's own pixels to those of the canvas: x' = a·x + c·y + e, y' = b·x + d·y + f.
    pub m: [f64; 6],
    /// Parts that are cut away at the left, top, right and bottom, 0 to 1.
    pub crop: [f64; 4],
    /// Radius of the corners, in pixels of the picture.
    pub round: f64,
    pub opacity: f64,
    pub blend: Blend,
    pub mask: Option<&'a Mask>,
}

impl Default for Draw<'_> {
    fn default() -> Self {
        Self {
            m: [1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
            crop: [0.0; 4],
            round: 0.0,
            opacity: 1.0,
            blend: Blend::Normal,
            mask: None,
        }
    }
}

/// The colour between four pixels; places outside take the nearest one.
#[inline]
pub fn sample(pic: &Picture, u: f64, v: f64) -> [u8; 4] {
    let (u, v) = (
        (u - 0.5).clamp(0.0, (pic.w - 1) as f64),
        (v - 0.5).clamp(0.0, (pic.h - 1) as f64),
    );
    let (x, y) = (u as usize, v as usize);
    let (fx, fy) = (
        ((u - x as f64) * 256.0) as u32,
        ((v - y as f64) * 256.0) as u32,
    );
    let i = (y * pic.w + x) * 4;
    if fx == 0 && fy == 0 {
        return [
            pic.data[i],
            pic.data[i + 1],
            pic.data[i + 2],
            pic.data[i + 3],
        ];
    }
    let j = if x + 1 < pic.w { i + 4 } else { i };
    let down = if y + 1 < pic.h { pic.w * 4 } else { 0 };
    let (a, b, c, d) = (
        &pic.data[i..i + 4],
        &pic.data[j..j + 4],
        &pic.data[i + down..i + down + 4],
        &pic.data[j + down..j + down + 4],
    );
    let (gx, gy) = (256 - fx, 256 - fy);
    std::array::from_fn(|k| {
        let top = u32::from(a[k]) * gx + u32::from(b[k]) * fx;
        let low = u32::from(c[k]) * gx + u32::from(d[k]) * fx;
        ((top * gy + low * fy + 32768) >> 16) as u8
    })
}

/// The turned back matrix and how fast the picture runs along a pixel of the canvas.
struct Back {
    i: [f64; 4],
    gu: f64,
    gv: f64,
}
fn back(m: &[f64; 6]) -> Option<Back> {
    let [a, b, c, e, ..] = *m;
    let det = a * e - b * c;
    if !det.is_finite() || det.abs() < 1e-9 {
        return None;
    }
    let i = [e / det, -b / det, -c / det, a / det];
    Some(Back {
        i,
        gu: i[0].hypot(i[2]).max(1e-9),
        gv: i[1].hypot(i[3]).max(1e-9),
    })
}

/// Lays anything that has a colour at every place of a `w` by `h` field on the canvas.
fn lay(
    canvas: &mut Picture,
    (w, h): (f64, f64),
    d: &Draw,
    t: &Back,
    colour: impl Fn(f64, f64) -> [u8; 4] + Sync,
) {
    let k = (d.opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
    let [a, b, c, e, tx, ty] = d.m;
    let (left, top, right, bottom) = (
        d.crop[0].clamp(0.0, 1.0) * w,
        d.crop[1].clamp(0.0, 1.0) * h,
        w - d.crop[2].clamp(0.0, 1.0) * w,
        h - d.crop[3].clamp(0.0, 1.0) * h,
    );
    if k == 0 || right <= left || bottom <= top {
        return;
    }
    let cw = canvas.w;
    let ([ia, ib, ic, id], gu, gv) = (t.i, t.gu, t.gv);
    let corners = [(left, top), (right, top), (left, bottom), (right, bottom)]
        .map(|(x, y)| (a * x + c * y + tx, b * x + e * y + ty));
    let span = |f: fn(&(f64, f64)) -> f64| {
        corners
            .iter()
            .map(f)
            .fold((f64::MAX, f64::MIN), |(l, h), v| (l.min(v), h.max(v)))
    };
    let (x0, x1) = span(|p| p.0);
    let (y0, y1) = span(|p| p.1);
    let (x0, x1) = (
        ((x0 - 1.0).max(0.0) as usize).min(cw),
        ((x1 + 1.0).ceil().max(0.0) as usize).min(cw),
    );
    let (y0, y1) = ((y0 - 1.0).floor(), (y1 + 1.0).ceil());
    let r = d
        .round
        .min((right - left) / 2.0)
        .min((bottom - top) / 2.0)
        .max(0.0);
    each_row(&mut canvas.data, cw * 4, |y, row| {
        if (y as f64) < y0 || (y as f64) >= y1 {
            return;
        }
        let py = y as f64 + 0.5 - ty;
        for x in x0..x1 {
            let px = x as f64 + 0.5 - tx;
            let (u, v) = (ia * px + ic * py, ib * px + id * py);
            let mut cover = ((u - left) / gu + 0.5).clamp(0.0, 1.0)
                * ((right - u) / gu + 0.5).clamp(0.0, 1.0)
                * ((v - top) / gv + 0.5).clamp(0.0, 1.0)
                * ((bottom - v) / gv + 0.5).clamp(0.0, 1.0);
            if cover <= 0.0 {
                continue;
            }
            if r > 0.0 {
                let (qx, qy) = (
                    (left + r - u).max(u - (right - r)),
                    (top + r - v).max(v - (bottom - r)),
                );
                if qx > 0.0 && qy > 0.0 {
                    cover *= ((r - qx.hypot(qy)) / gu.max(gv) + 0.5).clamp(0.0, 1.0);
                }
            }
            let mut kk = (f64::from(k) * cover + 0.5) as u32;
            if let Some(mask) = d.mask {
                kk = part(kk, mask.data[y * mask.w + x].into());
            }
            if kk != 0 {
                over(&mut row[x * 4..x * 4 + 4], colour(u, v), kk, d.blend);
            }
        }
    });
}

/// A field of one colour, `w` by `h`, that is laid on the canvas as a picture would be.
pub fn draw_colour(canvas: &mut Picture, w: f64, h: f64, colour: [u8; 4], d: &Draw) {
    let Some(t) = back(&d.m) else { return };
    let a = u32::from(colour[3]);
    let px = [
        part(colour[0].into(), a) as u8,
        part(colour[1].into(), a) as u8,
        part(colour[2].into(), a) as u8,
        colour[3],
    ];
    lay(canvas, (w, h), d, &t, |_, _| px);
}

/// Lays a picture on the canvas.
pub fn draw(canvas: &mut Picture, pic: &Picture, d: &Draw) {
    let k = (d.opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
    if k == 0 || pic.w == 0 || pic.h == 0 {
        return;
    }
    let Some(t) = back(&d.m) else { return };
    let [a, b, c, e, tx, ty] = d.m;
    let (w, h) = (pic.w as f64, pic.h as f64);
    // Same size, whole pixels, nothing special: rows are copied.
    let plain = (a - 1.0).abs() < 1e-7
        && b.abs() < 1e-7
        && c.abs() < 1e-7
        && (e - 1.0).abs() < 1e-7
        && (tx - tx.round()).abs() < 1e-4
        && (ty - ty.round()).abs() < 1e-4
        && d.crop == [0.0; 4]
        && d.round <= 0.0;
    let cw = canvas.w;
    if plain && d.mask.is_none() && pic.solid && k == 255 && d.blend == Blend::Normal {
        let (dx, dy) = (tx.round() as i64, ty.round() as i64);
        let (x0, x1) = (dx.max(0), (dx + pic.w as i64).min(cw as i64));
        if x1 <= x0 {
            return;
        }
        let whole = x0 == 0 && x1 as usize == cw && dy <= 0 && dy + pic.h as i64 >= canvas.h as i64;
        each_row(&mut canvas.data, cw * 4, |y, row| {
            let sy = y as i64 - dy;
            if sy < 0 || sy >= pic.h as i64 {
                return;
            }
            let from = (sy as usize * pic.w + (x0 - dx) as usize) * 4;
            let n = (x1 - x0) as usize * 4;
            let to = x0 as usize * 4;
            row[to..to + n].copy_from_slice(&pic.data[from..from + n]);
        });
        canvas.solid |= whole;
        return;
    }
    // Much smaller than it was: a halved picture is taken, so that nothing flickers.
    if t.gu.min(t.gv) > 2.0 && pic.w > 3 && pic.h > 3 {
        let less = pic.half();
        let (sx, sy) = (w / less.w as f64, h / less.h as f64);
        draw(
            canvas,
            &less,
            &Draw {
                m: [a * sx, b * sx, c * sy, e * sy, tx, ty],
                round: d.round / sx,
                ..*d
            },
        );
        return;
    }
    if t.gu.max(t.gv) > 1.25 {
        // Four places in every pixel.
        let [ia, ib, ic, id] = t.i.map(|v| v * 0.25);
        lay(canvas, (w, h), d, &t, |u, v| {
            let s = [
                sample(pic, u - ia - ic, v - ib - id),
                sample(pic, u + ia - ic, v + ib - id),
                sample(pic, u - ia + ic, v - ib + id),
                sample(pic, u + ia + ic, v + ib + id),
            ];
            std::array::from_fn(|i| {
                ((s.iter().map(|p| u32::from(p[i])).sum::<u32>() + 2) / 4) as u8
            })
        });
    } else {
        lay(canvas, (w, h), d, &t, |u, v| sample(pic, u, v));
    }
}

/* ----------------------------------------------------------- colour tables -- */

/// A table from colours to colours, `size` steps along each axis, red fastest.
#[derive(Clone, Debug)]
pub struct Table {
    pub size: usize,
    pub data: Vec<f32>,
}

impl Table {
    pub fn new(size: usize, data: Vec<f32>) -> Option<Self> {
        ((2..=129).contains(&size) && data.len() == size * size * size * 3)
            .then_some(Self { size, data })
    }
    /// Between the nearest entries, over four corners of a tetrahedron.
    fn look(&self, c: [f32; 3]) -> [f32; 3] {
        let n = self.size;
        let top = (n - 1) as f32;
        let p = c.map(|v| v.clamp(0.0, 1.0) * top);
        let i = p.map(|v| (v as usize).min(n - 2));
        let f: [f32; 3] = std::array::from_fn(|k| p[k] - i[k] as f32);
        let at = |r: usize, g: usize, b: usize| {
            let k = ((i[2] + b) * n * n + (i[1] + g) * n + i[0] + r) * 3;
            [self.data[k], self.data[k + 1], self.data[k + 2]]
        };
        let (a, z) = (at(0, 0, 0), at(1, 1, 1));
        let (fr, fg, fb) = (f[0], f[1], f[2]);
        let (m, n2, w): ([f32; 3], [f32; 3], [f32; 4]) = if fr >= fg {
            if fg >= fb {
                (at(1, 0, 0), at(1, 1, 0), [1.0 - fr, fr - fg, fg - fb, fb])
            } else if fr >= fb {
                (at(1, 0, 0), at(1, 0, 1), [1.0 - fr, fr - fb, fb - fg, fg])
            } else {
                (at(0, 0, 1), at(1, 0, 1), [1.0 - fb, fb - fr, fr - fg, fg])
            }
        } else if fr >= fb {
            (at(0, 1, 0), at(1, 1, 0), [1.0 - fg, fg - fr, fr - fb, fb])
        } else if fg >= fb {
            (at(0, 1, 0), at(0, 1, 1), [1.0 - fg, fg - fb, fb - fr, fr])
        } else {
            (at(0, 0, 1), at(0, 1, 1), [1.0 - fb, fb - fg, fg - fr, fr])
        };
        std::array::from_fn(|k| a[k] * w[0] + m[k] * w[1] + n2[k] * w[2] + z[k] * w[3])
    }
}

/// Changes a picture's colours by a table; `amount` 0 leaves them.
pub fn grade(pic: &mut Picture, table: &Table, amount: f64) {
    let k = amount.clamp(0.0, 1.0) as f32;
    if k == 0.0 {
        return;
    }
    let w = pic.w;
    each_row(&mut pic.data, w * 4, |_, row| {
        // Neighbours are often alike.
        let mut last = [0u8; 4];
        let mut made = [0u8; 4];
        let mut has = false;
        for p in row.chunks_exact_mut(4) {
            if has && *p == last {
                p.copy_from_slice(&made);
                continue;
            }
            last.copy_from_slice(p);
            has = true;
            let a = f32::from(p[3]);
            if a > 0.0 {
                let c = [0, 1, 2].map(|i| f32::from(p[i]) / a);
                let got = table.look(c);
                for i in 0..3 {
                    p[i] = ((c[i] + (got[i] - c[i]) * k).clamp(0.0, 1.0) * a + 0.5) as u8;
                }
            }
            made.copy_from_slice(p);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn steps(w: usize, h: usize) -> Picture {
        let data = (0..w * h)
            .flat_map(|i| [(i % w * 20) as u8, (i / w * 20) as u8, 7, 255])
            .collect();
        Picture {
            w,
            h,
            data,
            solid: true,
        }
    }

    #[test]
    fn lays_pictures_where_the_matrix_says() {
        let pic = steps(4, 4);
        let mut c = Picture::filled(8, 8, [0, 0, 0, 255]);
        draw(
            &mut c,
            &pic,
            &Draw {
                m: [1.0, 0.0, 0.0, 1.0, 2.0, 3.0],
                ..Default::default()
            },
        );
        assert_eq!(c.at(2, 3), [0, 0, 7, 255]);
        assert_eq!(c.at(5, 6), [60, 60, 7, 255]);
        assert_eq!(c.at(1, 3), [0, 0, 0, 255]);
        assert_eq!(c.at(6, 6), [0, 0, 0, 255]);
        // A quarter turn about the middle of the canvas.
        let mut t = Picture::filled(4, 4, [0, 0, 0, 255]);
        draw(
            &mut t,
            &pic,
            &Draw {
                m: [0.0, 1.0, -1.0, 0.0, 4.0, 0.0],
                ..Default::default()
            },
        );
        assert_eq!(t.at(3, 0), pic.at(0, 0));
        assert_eq!(t.at(0, 0), pic.at(0, 3));
        assert_eq!(t.at(0, 3), pic.at(3, 3));
        // Twice as large: the corners keep their colour, the middle is between.
        let mut b = Picture::filled(8, 8, [0, 0, 0, 255]);
        draw(
            &mut b,
            &pic,
            &Draw {
                m: [2.0, 0.0, 0.0, 2.0, 0.0, 0.0],
                ..Default::default()
            },
        );
        assert_eq!(b.at(0, 0), pic.at(0, 0));
        assert_eq!(b.at(1, 0)[0], 5);
        assert_eq!(b.at(2, 0)[0], 15);
    }

    #[test]
    fn edges_are_soft_and_cropping_cuts() {
        let white = Picture::filled(4, 4, [255, 255, 255, 255]);
        let mut c = Picture::filled(6, 4, [0, 0, 0, 255]);
        draw(
            &mut c,
            &white,
            &Draw {
                m: [1.0, 0.0, 0.0, 1.0, 0.5, 0.0],
                ..Default::default()
            },
        );
        assert!((127..=129).contains(&c.at(0, 1)[0]), "{:?}", c.at(0, 1));
        assert_eq!(c.at(1, 1)[0], 255);
        assert!((127..=129).contains(&c.at(4, 1)[0]));
        let mut c = Picture::filled(4, 4, [0, 0, 0, 255]);
        draw(
            &mut c,
            &white,
            &Draw {
                crop: [0.25, 0.0, 0.0, 0.5],
                ..Default::default()
            },
        );
        assert_eq!(
            [c.at(0, 0)[0], c.at(1, 0)[0], c.at(3, 1)[0], c.at(3, 2)[0]],
            [0, 255, 255, 0]
        );
        // Round corners leave the corner out and the middle in.
        let big = Picture::filled(40, 40, [255, 0, 0, 255]);
        let mut c = Picture::filled(40, 40, [0, 0, 0, 255]);
        draw(
            &mut c,
            &big,
            &Draw {
                round: 20.0,
                ..Default::default()
            },
        );
        assert_eq!(c.at(1, 1)[0], 0);
        assert_eq!(c.at(20, 1)[0], 255);
    }

    #[test]
    fn small_copies_keep_the_mean() {
        let mut pic = Picture::empty(64, 64);
        for (i, p) in pic.data.chunks_exact_mut(4).enumerate() {
            let v = if (i % 64 + i / 64) % 2 == 0 { 255 } else { 0 };
            p.copy_from_slice(&[v, v, v, 255]);
        }
        pic.solid = true;
        let mut c = Picture::filled(8, 8, [0, 0, 0, 255]);
        draw(
            &mut c,
            &pic,
            &Draw {
                m: [0.125, 0.0, 0.0, 0.125, 0.0, 0.0],
                ..Default::default()
            },
        );
        for y in 0..8 {
            for x in 0..8 {
                assert!((126..=129).contains(&c.at(x, y)[0]), "{:?}", c.at(x, y));
            }
        }
    }

    #[test]
    fn blends_as_the_formulas_say() {
        let one = |mode: Blend, below: [u8; 4], above: [u8; 4], k: u32| {
            let mut b = below;
            over(&mut b, above, k, mode);
            b
        };
        let (b, s) = ([100, 200, 50, 255], [200, 100, 50, 255]);
        assert_eq!(one(Blend::Normal, b, s, 255), s);
        assert_eq!(one(Blend::Normal, b, s, 128), [150, 150, 50, 255]);
        assert_eq!(one(Blend::Multiply, b, s, 255), [78, 78, 10, 255]);
        assert_eq!(one(Blend::Screen, b, s, 255), [222, 222, 90, 255]);
        assert_eq!(one(Blend::Add, b, s, 255), [255, 255, 100, 255]);
        assert_eq!(one(Blend::Difference, b, s, 255), [100, 100, 0, 255]);
        assert_eq!(one(Blend::Darken, b, s, 255), [100, 100, 50, 255]);
        // Half a white over nothing stays half a white.
        assert_eq!(
            one(Blend::Normal, [0; 4], [128, 128, 128, 128], 255),
            [128, 128, 128, 128]
        );
        assert_eq!(
            one(Blend::Multiply, [0; 4], [128, 128, 128, 128], 255),
            [128, 128, 128, 128]
        );
    }

    #[test]
    fn masks_cover_what_they_enclose() {
        let square = [[2.0, 2.0], [6.5, 2.0], [6.5, 6.0], [2.0, 6.0]];
        let m = Mask::outline(10, 10, &square, 0.0, false);
        let at = |x: usize, y: usize| m.data[y * 10 + x];
        assert_eq!([at(1, 3), at(2, 3), at(5, 5), at(7, 3)], [0, 255, 255, 0]);
        assert!((126..=129).contains(&at(6, 3)));
        assert_eq!([at(3, 1), at(3, 2), at(3, 6)], [0, 255, 0]);
        let sum = |m: &Mask| m.data.iter().map(|&v| u32::from(v)).sum::<u32>();
        assert!((sum(&m) as f64 / 255.0 - 18.0).abs() < 0.2);
        let soft = Mask::outline(10, 10, &square, 3.0, false);
        assert!(soft.data[3 * 10 + 1] > 10 && soft.data[3 * 10 + 2] < 250);
        let out = Mask::outline(10, 10, &square, 0.0, true);
        assert_eq!(out.data[0], 255);
        assert_eq!(out.data[4 * 10 + 4], 0);
    }

    #[test]
    fn tables_change_colours() {
        let n = 5;
        let make = |f: fn([f32; 3]) -> [f32; 3]| {
            let mut data = Vec::new();
            for b in 0..n {
                for g in 0..n {
                    for r in 0..n {
                        data.extend(f([r, g, b].map(|v| v as f32 / (n - 1) as f32)));
                    }
                }
            }
            Table::new(n, data).unwrap()
        };
        let same = make(|c| c);
        let mut pic = steps(9, 9);
        let before = pic.clone();
        grade(&mut pic, &same, 1.0);
        for (a, b) in pic.data.iter().zip(&before.data) {
            assert!(a.abs_diff(*b) <= 1);
        }
        let mut pic = steps(9, 9);
        grade(&mut pic, &make(|c| [1.0 - c[0], c[2], c[1]]), 1.0);
        let p = pic.at(3, 5);
        assert!(p[0].abs_diff(195) <= 1 && p[1].abs_diff(7) <= 1 && p[2].abs_diff(100) <= 1);
        let mut pic = Picture::filled(2, 2, [200, 100, 0, 255]);
        grade(&mut pic, &make(|c| [1.0 - c[0], c[1], c[2]]), 0.5);
        assert!(pic.at(0, 0)[0].abs_diff(127) <= 1);
    }

    #[test]
    fn straight_and_multiplied_agree() {
        let p = Picture::from_straight(1, 2, vec![200, 100, 50, 128, 10, 20, 30, 255], true);
        assert!(!p.solid);
        assert_eq!(p.at(0, 0), [100, 50, 25, 128]);
        let back = p.into_straight();
        assert!(back[0].abs_diff(200) <= 1 && back[1].abs_diff(100) <= 1);
        assert_eq!(&back[4..], &[10, 20, 30, 255]);
    }
}
