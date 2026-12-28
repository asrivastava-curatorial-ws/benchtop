//! Transitions: one whole frame turns into another.

use super::effects::blur;
use super::paint::{draw, each_row, part, Draw, Picture};

/// When the new frame reaches a place, from 0 (first) to 1 (last); `u` and `v` run over the frame.
fn turn_of(kind: &str, u: f64, v: f64, wide: f64) -> Option<f64> {
    let (x, y) = ((u - 0.5) * wide, v - 0.5);
    let far = (wide / 2.0).hypot(0.5);
    Some(match kind {
        "wipe-right" => u,
        "wipe-left" => 1.0 - u,
        "wipe-down" => v,
        "wipe-up" => 1.0 - v,
        "diagonal" => (u + v) / 2.0,
        "iris" => x.hypot(y) / far,
        "iris-in" => 1.0 - x.hypot(y) / far,
        "box" => (u - 0.5).abs().max((v - 0.5).abs()) * 2.0,
        "diamond" => (x.abs() + y.abs()) / (wide / 2.0 + 0.5),
        "doors" => (u - 0.5).abs() * 2.0,
        "clock" => (x.atan2(-y) / std::f64::consts::TAU).rem_euclid(1.0),
        "blinds" => (v * 8.0).fract(),
        "blinds-up" => (u * 8.0 * wide).fract(),
        "checker" => {
            let (i, j) = ((u * 8.0 * wide).floor(), (v * 8.0).floor());
            (u * 8.0 * wide).fract() / 2.0 + if (i + j) % 2.0 == 0.0 { 0.0 } else { 0.5 }
        }
        "crumbs" => {
            let (i, j) = ((u * 32.0 * wide) as u64, (v * 32.0) as u64);
            let mut x = i.wrapping_mul(0x9E37_79B9) ^ j.wrapping_mul(0x85EB_CA6B);
            x ^= x >> 13;
            x = x.wrapping_mul(0xC2B2_AE35);
            x ^= x >> 16;
            (x & 0xffff) as f64 / 65535.0
        }
        _ => return None,
    })
}

/// How far a movement has come: slow at both ends.
fn ease(p: f64) -> f64 {
    p * p * (3.0 - 2.0 * p)
}

fn fade(a: &Picture, b: &Picture, p: f64) -> Picture {
    let k = (p.clamp(0.0, 1.0) * 255.0).round() as u32;
    let mut data = vec![0u8; a.data.len()];
    let stride = a.w * 4;
    each_row(&mut data, stride, |y, row| {
        let (ra, rb) = (&a.data[y * stride..], &b.data[y * stride..]);
        for (i, v) in row.iter_mut().enumerate() {
            *v = (part(ra[i].into(), 255 - k) + part(rb[i].into(), k)).min(255) as u8;
        }
    });
    Picture {
        w: a.w,
        h: a.h,
        data,
        solid: a.solid && b.solid,
    }
}

/// The frame between two frames of the same size; `p` runs from 0 to 1.
pub fn mix(a: &Picture, b: &Picture, kind: &str, p: f64, soft: f64) -> Picture {
    let p = p.clamp(0.0, 1.0);
    let (w, h) = (a.w, a.h);
    if (b.w, b.h) != (w, h) || w == 0 || h == 0 {
        return a.clone();
    }
    let (fw, fh) = (w as f64, h as f64);
    if turn_of(kind, 0.5, 0.5, 1.0).is_some() {
        let s = soft.clamp(0.001, 1.0);
        let wide = fw / fh;
        let mut out = a.clone();
        out.solid &= b.solid;
        each_row(&mut out.data, w * 4, |y, row| {
            let v = (y as f64 + 0.5) / fh;
            for (x, px) in row.chunks_exact_mut(4).enumerate() {
                let t = turn_of(kind, (x as f64 + 0.5) / fw, v, wide).unwrap_or(0.0);
                let k = ((p * (1.0 + s) - t) / s).clamp(0.0, 1.0);
                let k = (k * 255.0 + 0.5) as u32;
                if k == 0 {
                    continue;
                }
                let i = (y * w + x) * 4;
                for (c, o) in px.iter_mut().enumerate() {
                    *o =
                        (part((*o).into(), 255 - k) + part(b.data[i + c].into(), k)).min(255) as u8;
                }
            }
        });
        return out;
    }
    let place = |onto: &mut Picture, pic: &Picture, m: [f64; 6], opacity: f64| {
        draw(
            onto,
            pic,
            &Draw {
                m,
                opacity,
                ..Default::default()
            },
        );
    };
    let shift = |dx: f64, dy: f64| [1.0, 0.0, 0.0, 1.0, (dx * fw).round(), (dy * fh).round()];
    // About the middle, larger or smaller, and turned.
    let about = |s: f64, sx: f64, angle: f64| {
        let (sin, cos) = angle.sin_cos();
        let m = [cos * s * sx, sin * s * sx, -sin * s, cos * s];
        [
            m[0],
            m[1],
            m[2],
            m[3],
            fw / 2.0 - m[0] * fw / 2.0 - m[2] * fh / 2.0,
            fh / 2.0 - m[1] * fw / 2.0 - m[3] * fh / 2.0,
        ]
    };
    let e = ease(p);
    match kind {
        "black" | "white" => {
            let v = if kind == "white" { 255 } else { 0 };
            let through = Picture::filled(w, h, [v, v, v, 255]);
            if p < 0.5 {
                fade(a, &through, p * 2.0)
            } else {
                fade(&through, b, p * 2.0 - 1.0)
            }
        }
        "slide-left" | "slide-right" | "slide-up" | "slide-down" | "push-left" | "push-right"
        | "push-up" | "push-down" => {
            let (how, to) = kind.split_once('-').unwrap_or(("slide", "left"));
            let (dx, dy) = match to {
                "left" => (-1.0, 0.0),
                "right" => (1.0, 0.0),
                "up" => (0.0, -1.0),
                _ => (0.0, 1.0),
            };
            let mut out = if how == "push" {
                let mut out = Picture::empty(w, h);
                place(&mut out, a, shift(dx * e, dy * e), 1.0);
                out
            } else {
                a.clone()
            };
            place(&mut out, b, shift(-dx * (1.0 - e), -dy * (1.0 - e)), 1.0);
            out
        }
        "zoom" => {
            let mut out = Picture::empty(w, h);
            place(&mut out, a, about(1.0 + e * 1.5, 1.0, 0.0), 1.0);
            let mut other = Picture::empty(w, h);
            place(&mut other, b, about(0.6 + 0.4 * e, 1.0, 0.0), 1.0);
            // Where the new one does not reach yet, the old one is seen.
            let mut below = out.clone();
            place(&mut below, &other, about(1.0, 1.0, 0.0), 1.0);
            fade(&out, &below, ((p - 0.25) * 2.0).clamp(0.0, 1.0))
        }
        "spin" => {
            let turn = std::f64::consts::PI;
            // Just as much larger as keeps the corners filled.
            let cover = |angle: f64| angle.cos().abs() + angle.sin().abs() * (fw / fh).max(fh / fw);
            let (ta, tb) = (turn * e, turn * (e - 1.0));
            let mut x = Picture::empty(w, h);
            place(&mut x, a, about(cover(ta) + 0.01 * e, 1.0, ta), 1.0);
            let mut y = Picture::empty(w, h);
            place(&mut y, b, about(cover(tb) + 0.01 * (1.0 - e), 1.0, tb), 1.0);
            fade(&x, &y, ((p - 0.3) * 2.5).clamp(0.0, 1.0))
        }
        "flip" => {
            let mut out = Picture::empty(w, h);
            let half = (e * std::f64::consts::PI).cos();
            place(
                &mut out,
                if e < 0.5 { a } else { b },
                about(1.0, half.abs().max(0.002), 0.0),
                1.0,
            );
            out
        }
        "blur" => {
            let near = 1.0 - (p * 2.0 - 1.0).abs();
            let mut out = fade(a, b, ((p - 0.25) * 2.0).clamp(0.0, 1.0));
            blur(&mut out, near * fh * 0.04);
            out
        }
        "flash" => {
            let mut out = if p < 0.5 { a.clone() } else { b.clone() };
            let k = ((1.0 - (p * 2.0 - 1.0).abs()) * 255.0) as u32;
            each_row(&mut out.data, w * 4, |_, row| {
                for px in row.chunks_exact_mut(4) {
                    let al = px[3];
                    for v in &mut px[..3] {
                        *v = (u32::from(*v) + part(u32::from(al - *v), k)).min(al.into()) as u8;
                    }
                }
            });
            out
        }
        _ => fade(a, b, p),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [&str; 31] = [
        "dissolve",
        "black",
        "white",
        "wipe-right",
        "wipe-left",
        "wipe-down",
        "wipe-up",
        "diagonal",
        "iris",
        "iris-in",
        "box",
        "diamond",
        "doors",
        "clock",
        "blinds",
        "blinds-up",
        "checker",
        "crumbs",
        "slide-left",
        "slide-right",
        "slide-up",
        "slide-down",
        "push-left",
        "push-right",
        "push-up",
        "push-down",
        "zoom",
        "spin",
        "flip",
        "blur",
        "flash",
    ];

    #[test]
    fn every_transition_begins_with_the_one_and_ends_with_the_other() {
        let a = Picture::filled(64, 36, [200, 30, 40, 255]);
        let b = Picture::filled(64, 36, [20, 90, 220, 255]);
        for kind in ALL {
            let close = |got: &Picture, want: &Picture, at: &str| {
                let worst = got
                    .data
                    .iter()
                    .zip(&want.data)
                    .map(|(x, y)| x.abs_diff(*y))
                    .max()
                    .unwrap();
                assert!(worst <= 2, "{kind} at its {at}: {worst}");
            };
            close(&mix(&a, &b, kind, 0.0, 0.05), &a, "start");
            close(&mix(&a, &b, kind, 1.0, 0.05), &b, "end");
            let middle = mix(&a, &b, kind, 0.5, 0.05);
            assert_ne!(middle.data, a.data, "{kind}");
            if kind != "flip" {
                assert!(middle.data.chunks_exact(4).all(|p| p[3] >= 254), "{kind}");
            }
        }
    }

    #[test]
    fn wipes_have_come_half_way_in_the_middle() {
        let a = Picture::filled(100, 50, [0, 0, 0, 255]);
        let b = Picture::filled(100, 50, [255, 255, 255, 255]);
        for kind in [
            "wipe-right",
            "wipe-down",
            "blinds",
            "clock",
            "doors",
            "crumbs",
            "diagonal",
        ] {
            let m = mix(&a, &b, kind, 0.5, 0.01);
            let part =
                m.data.chunks_exact(4).map(|p| f64::from(p[0])).sum::<f64>() / 255.0 / 5000.0;
            assert!((part - 0.5).abs() < 0.04, "{kind}: {part}");
        }
        let r = mix(&a, &b, "wipe-right", 0.5, 0.01);
        assert_eq!((r.at(10, 5)[0], r.at(90, 5)[0]), (255, 0));
        let s = mix(&a, &b, "push-left", 0.5, 0.0);
        assert_eq!((s.at(10, 5)[0], s.at(90, 5)[0]), (0, 255));
    }
}
