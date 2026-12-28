//! Effects on one picture.  Lengths come as parts of the picture's height, so that the small
//! preview and the finished film look alike; chance comes from a seed, so that a frame is the
//! same every time it is made.

use super::paint::{boxes, each_row, part, sample, Picture};

fn arg(a: &[f64], i: usize, otherwise: f64) -> f64 {
    a.get(i)
        .copied()
        .filter(|v| v.is_finite())
        .unwrap_or(otherwise)
}

/// A number from 0 to 1 that only depends on what is put in.
fn chance(a: u64, b: u64, c: u64) -> f64 {
    let mut x = a.wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ b.wrapping_mul(0xC2B2_AE3D_27D4_EB4F)
        ^ c.wrapping_mul(0x1656_67B1_9E37_79F9);
    x ^= x >> 30;
    x = x.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x ^= x >> 27;
    x = x.wrapping_mul(0x94D0_49BB_1331_11EB);
    x ^= x >> 31;
    (x >> 11) as f64 / (1u64 << 53) as f64
}

/// A blur close to a Gaussian; `sigma` in pixels.
pub fn blur(pic: &mut Picture, sigma: f64) {
    // A wide blur is made on a smaller copy: nobody can see the difference.
    if sigma > 4.0 && pic.w > 400 && pic.h > 200 || sigma > 12.0 && pic.w > 64 && pic.h > 64 {
        let mut less = pic.half();
        blur(&mut less, sigma / 2.0);
        let (w, h) = (pic.w, pic.h);
        let (sx, sy) = (less.w as f64 / w as f64, less.h as f64 / h as f64);
        each_row(&mut pic.data, w * 4, |y, row| {
            for (x, p) in row.chunks_exact_mut(4).enumerate() {
                p.copy_from_slice(&sample(&less, (x as f64 + 0.5) * sx, (y as f64 + 0.5) * sy));
            }
        });
        return;
    }
    let (w, h) = (pic.w, pic.h);
    let radii = boxes(sigma);
    if radii[2] == 0 {
        return;
    }
    let mut turned = vec![0u8; w * h * 4];
    let lines = |data: &mut [u8], n: usize| {
        each_row(data, n * 4, |_, row| {
            let mut src = vec![0u8; n * 4];
            for r in radii {
                if r == 0 {
                    continue;
                }
                src.copy_from_slice(row);
                let size = (2 * r + 1) as u32;
                // Dividing by multiplying: this is the innermost loop.
                let k = (1u64 << 32) / u64::from(size) + 1;
                let at = |i: usize| -> [u32; 4] {
                    let j = i.min(n - 1) * 4;
                    [src[j], src[j + 1], src[j + 2], src[j + 3]].map(u32::from)
                };
                let mut sum = [size / 2; 4];
                for i in 0..=2 * r {
                    let v = at(i.saturating_sub(r));
                    for c in 0..4 {
                        sum[c] += v[c];
                    }
                }
                for (i, p) in row.chunks_exact_mut(4).enumerate() {
                    let (new, old) = (at(i + r + 1), at(i.saturating_sub(r)));
                    for c in 0..4 {
                        p[c] = ((u64::from(sum[c]) * k) >> 32) as u8;
                        sum[c] = sum[c] + new[c] - old[c];
                    }
                }
            }
        });
    };
    lines(&mut pic.data, w);
    turn(&pic.data, &mut turned, w, h);
    lines(&mut turned, h);
    turn(&turned, &mut pic.data, h, w);
}

/// Rows become columns.
fn turn(from: &[u8], to: &mut [u8], w: usize, h: usize) {
    each_row(to, h * 4, |x, col| {
        for (y, p) in col.chunks_exact_mut(4).enumerate() {
            let i = (y * w + x) * 4;
            p.copy_from_slice(&from[i..i + 4]);
        }
    });
}

/// Every pixel anew from the picture as it was.
fn redraw(pic: &mut Picture, work: impl Fn(&Picture, usize, usize) -> [u8; 4] + Sync) {
    let was = std::mem::replace(pic, Picture::empty(0, 0));
    let mut data = vec![0u8; was.data.len()];
    each_row(&mut data, was.w * 4, |y, row| {
        for (x, p) in row.chunks_exact_mut(4).enumerate() {
            p.copy_from_slice(&work(&was, x, y));
        }
    });
    *pic = Picture { data, ..was };
}

/// The mean of the pixels on a way through the picture.
fn along(pic: &Picture, n: usize, at: impl Fn(f64) -> (f64, f64)) -> [u8; 4] {
    let mut sum = [0u32; 4];
    for i in 0..n {
        let (x, y) = at((i as f64 + 0.5) / n as f64);
        for (s, v) in sum.iter_mut().zip(sample(pic, x, y)) {
            *s += u32::from(v);
        }
    }
    sum.map(|s| ((s + n as u32 / 2) / n as u32) as u8)
}

fn light(p: &[u8]) -> f64 {
    0.2126 * f64::from(p[0]) + 0.7152 * f64::from(p[1]) + 0.0722 * f64::from(p[2])
}

/// A pixel with other colours, within what its alpha allows.
fn put(p: &mut [u8], c: [f64; 3]) {
    let a = f64::from(p[3]);
    for (v, new) in p.iter_mut().zip(c) {
        *v = (new + 0.5).clamp(0.0, a) as u8;
    }
}

pub fn apply(pic: &mut Picture, name: &str, a: &[f64], seed: u64) {
    if pic.w == 0 || pic.h == 0 {
        return;
    }
    let (w, h) = (pic.w, pic.h);
    let (fw, fh) = (w as f64, h as f64);
    match name {
        "blur" => blur(pic, arg(a, 0, 0.0) * fh / 2.0),
        "streak" => {
            let (long, angle) = (arg(a, 0, 0.05) * fh, arg(a, 1, 0.0).to_radians());
            if long < 0.7 {
                return;
            }
            let (dx, dy) = (angle.cos() * long, angle.sin() * long);
            let n = (long.ceil() as usize).clamp(3, 40);
            redraw(pic, |p, x, y| {
                along(p, n, |t| {
                    (
                        x as f64 + 0.5 + dx * (t - 0.5),
                        y as f64 + 0.5 + dy * (t - 0.5),
                    )
                })
            });
        }
        "rush" => {
            let k = arg(a, 0, 0.1);
            let (cx, cy) = (arg(a, 1, 0.5) * fw, arg(a, 2, 0.5) * fh);
            if k.abs() < 1e-3 {
                return;
            }
            redraw(pic, |p, x, y| {
                let (dx, dy) = (x as f64 + 0.5 - cx, y as f64 + 0.5 - cy);
                along(p, 24, |t| {
                    let s = 1.0 - k * t;
                    (cx + dx * s, cy + dy * s)
                })
            });
        }
        "sharpen" => {
            let (k, r) = (arg(a, 0, 0.5), (arg(a, 1, 0.002) * fh).max(0.6));
            let mut soft = pic.clone();
            blur(&mut soft, r);
            each_row(&mut pic.data, w * 4, |y, row| {
                for (x, p) in row.chunks_exact_mut(4).enumerate() {
                    let i = (y * w + x) * 4;
                    let c = [0, 1, 2].map(|k2| {
                        let v = f64::from(p[k2]);
                        v + (v - f64::from(soft.data[i + k2])) * k
                    });
                    put(p, c);
                }
            });
        }
        "glow" => {
            let (k, r, from) = (arg(a, 0, 0.6), arg(a, 1, 0.03) * fh, arg(a, 2, 0.6) * 255.0);
            let mut bright = pic.clone();
            each_row(&mut bright.data, w * 4, |_, row| {
                for p in row.chunks_exact_mut(4) {
                    let m = ((light(p) - from) / (255.0 - from).max(1.0)).clamp(0.0, 1.0);
                    let c = [0, 1, 2].map(|i| f64::from(p[i]) * m);
                    put(p, c);
                }
            });
            blur(&mut bright, r / 2.0);
            each_row(&mut pic.data, w * 4, |y, row| {
                for (x, p) in row.chunks_exact_mut(4).enumerate() {
                    let i = (y * w + x) * 4;
                    let c = [0, 1, 2].map(|c| {
                        let (b, s) = (
                            f64::from(p[c]),
                            (f64::from(bright.data[i + c]) * k).min(255.0),
                        );
                        b + s - b * s / 255.0
                    });
                    put(p, c);
                }
            });
        }
        "mosaic" => {
            let size = ((arg(a, 0, 0.03) * fh).round() as usize).max(1);
            if size < 2 {
                return;
            }
            let was = pic.clone();
            each_row(&mut pic.data, w * 4, |y, row| {
                let y0 = y / size * size;
                let y1 = (y0 + size).min(h);
                for (i, block) in row.chunks_mut(size * 4).enumerate() {
                    let x0 = i * size;
                    let n = block.len() / 4;
                    // A few places in every block are enough for its mean.
                    let step = (size / 8).max(1);
                    let mut sum = [0u32; 4];
                    let mut count = 0;
                    for yy in (y0..y1).step_by(step) {
                        for xx in (x0..x0 + n).step_by(step) {
                            let j = (yy * w + xx) * 4;
                            for (s, v) in sum.iter_mut().zip(&was.data[j..j + 4]) {
                                *s += u32::from(*v);
                            }
                            count += 1;
                        }
                    }
                    let px = sum.map(|s| (s / count) as u8);
                    for p in block.chunks_exact_mut(4) {
                        p.copy_from_slice(&px);
                    }
                }
            });
        }
        "grain" => {
            let (k, size) = (
                arg(a, 0, 0.15) * 255.0,
                (arg(a, 1, 0.0015) * fh).round().max(1.0) as usize,
            );
            each_row(&mut pic.data, w * 4, |y, row| {
                for (x, p) in row.chunks_exact_mut(4).enumerate() {
                    let n = chance((x / size) as u64, (y / size) as u64, seed) - 0.5;
                    // Middle tones show most of it.
                    let l = light(p) / 255.0;
                    let m = n * k * (0.35 + 2.6 * l * (1.0 - l));
                    let c = [0, 1, 2].map(|i| f64::from(p[i]) + m);
                    put(p, c);
                }
            });
        }
        "vignette" => {
            let (k, size, soft) = (arg(a, 0, 0.5), arg(a, 1, 0.6), arg(a, 2, 0.6).max(0.01));
            each_row(&mut pic.data, w * 4, |y, row| {
                let dy = (y as f64 + 0.5) / fh * 2.0 - 1.0;
                for (x, p) in row.chunks_exact_mut(4).enumerate() {
                    let dx = (x as f64 + 0.5) / fw * 2.0 - 1.0;
                    let t = ((dx.hypot(dy) - size) / soft).clamp(0.0, 1.0);
                    let m = 1.0 - k * t * t * (3.0 - 2.0 * t);
                    let c = [0, 1, 2].map(|i| {
                        if m <= 1.0 {
                            f64::from(p[i]) * m
                        } else {
                            // A negative strength makes the edges lighter.
                            let v = f64::from(p[i]);
                            v + (255.0 - v) * (m - 1.0)
                        }
                    });
                    put(p, c);
                }
            });
        }
        "split" => {
            let (dx, dy) = (arg(a, 0, 0.005) * fh, arg(a, 1, 0.0) * fh);
            redraw(pic, |p, x, y| {
                let (u, v) = (x as f64 + 0.5, y as f64 + 0.5);
                let (r, g, b) = (
                    sample(p, u - dx, v - dy),
                    sample(p, u, v),
                    sample(p, u + dx, v + dy),
                );
                [r[0], g[1], b[2], r[3].max(g[3]).max(b[3])]
            });
        }
        "mirror" => {
            let kind = arg(a, 0, 0.0) as u8;
            redraw(pic, |p, x, y| {
                let (fx, fy) = (w - 1 - x, h - 1 - y);
                let (sx, sy) = match kind {
                    0 => (x.min(fx), y),
                    1 => (x.max(fx), y),
                    2 => (x, y.min(fy)),
                    3 => (x, y.max(fy)),
                    _ => (x.min(fx), y.min(fy)),
                };
                p.at(sx, sy)
            });
        }
        "lens" => {
            let k = arg(a, 0, 0.3).clamp(-0.9, 2.0);
            // Bent outward or inward about the middle; the corners stay on the picture.
            let (cx, cy) = (fw / 2.0, fh / 2.0);
            let r2 = cx * cx + cy * cy;
            let full = if k > 0.0 { 1.0 + k } else { 1.0 };
            redraw(pic, |p, x, y| {
                let (dx, dy) = (x as f64 + 0.5 - cx, y as f64 + 0.5 - cy);
                let s = (1.0 + k * (dx * dx + dy * dy) / r2) / full;
                sample(p, cx + dx * s, cy + dy * s)
            });
        }
        "wave" => {
            let (high, long, phase, down) = (
                arg(a, 0, 0.01) * fh,
                (arg(a, 1, 0.2) * fh).max(1.0),
                arg(a, 2, 0.0) * std::f64::consts::TAU,
                arg(a, 3, 0.0) > 0.5,
            );
            redraw(pic, |p, x, y| {
                let (u, v) = (x as f64 + 0.5, y as f64 + 0.5);
                let turn = std::f64::consts::TAU / long;
                if down {
                    sample(p, u, v + high * (u * turn + phase).sin())
                } else {
                    sample(p, u + high * (v * turn + phase).sin(), v)
                }
            });
        }
        "ripple" => {
            let (high, long, phase) = (
                arg(a, 0, 0.01) * fh,
                (arg(a, 1, 0.1) * fh).max(1.0),
                arg(a, 2, 0.0) * std::f64::consts::TAU,
            );
            let (cx, cy) = (arg(a, 3, 0.5) * fw, arg(a, 4, 0.5) * fh);
            redraw(pic, |p, x, y| {
                let (dx, dy) = (x as f64 + 0.5 - cx, y as f64 + 0.5 - cy);
                let r = dx.hypot(dy).max(1e-6);
                let by = high * (r / long * std::f64::consts::TAU - phase).sin();
                sample(p, cx + dx + dx / r * by, cy + dy + dy / r * by)
            });
        }
        "kaleidoscope" => {
            let (n, start) = (
                arg(a, 0, 6.0).clamp(2.0, 32.0).round(),
                arg(a, 1, 0.0).to_radians(),
            );
            let (cx, cy) = (fw / 2.0, fh / 2.0);
            let slice = std::f64::consts::TAU / n;
            redraw(pic, |p, x, y| {
                let (dx, dy) = (x as f64 + 0.5 - cx, y as f64 + 0.5 - cy);
                let r = dx.hypot(dy);
                let t = (dy.atan2(dx) - start).rem_euclid(slice);
                let t = t.min(slice - t) + start;
                // What would lie outside comes back from the edge.
                let fold = |v: f64, n: f64| {
                    let m = v.rem_euclid(2.0 * n);
                    if m > n {
                        2.0 * n - m
                    } else {
                        m
                    }
                };
                sample(p, fold(cx + r * t.cos(), fw), fold(cy + r * t.sin(), fh))
            });
        }
        "edges" => {
            let (k, paper) = (arg(a, 0, 1.0), arg(a, 1, 0.0) > 0.5);
            redraw(pic, |p, x, y| {
                let at = |dx: i64, dy: i64| {
                    let i = ((y as i64 + dy).clamp(0, h as i64 - 1) as usize * w
                        + (x as i64 + dx).clamp(0, w as i64 - 1) as usize)
                        * 4;
                    light(&p.data[i..i + 4])
                };
                let gx = at(1, -1) + 2.0 * at(1, 0) + at(1, 1)
                    - at(-1, -1)
                    - 2.0 * at(-1, 0)
                    - at(-1, 1);
                let gy = at(-1, 1) + 2.0 * at(0, 1) + at(1, 1)
                    - at(-1, -1)
                    - 2.0 * at(0, -1)
                    - at(1, -1);
                let g = gx.hypot(gy).min(255.0);
                let was = p.at(x, y);
                let mut px = was;
                let c = [0, 1, 2].map(|i| {
                    let v = f64::from(was[i]);
                    let to = if paper {
                        255.0 - g
                    } else {
                        g * (0.35 + 0.65 * v / 255.0)
                    };
                    v + (to - v) * k
                });
                put(&mut px, c);
                px
            });
        }
        "steps" => {
            let n = arg(a, 0, 5.0).clamp(2.0, 64.0).round() - 1.0;
            each_row(&mut pic.data, w * 4, |_, row| {
                for p in row.chunks_exact_mut(4) {
                    let al = f64::from(p[3]).max(1.0);
                    let c = [0, 1, 2].map(|i| (f64::from(p[i]) / al * n).round() / n * al);
                    put(p, c);
                }
            });
        }
        "dots" => {
            let (size, k) = ((arg(a, 0, 0.012) * fh).max(2.0), arg(a, 1, 1.0));
            let (c, s) = (0.5f64.sqrt(), 0.5f64.sqrt());
            redraw(pic, |p, x, y| {
                let (u, v) = (x as f64 + 0.5, y as f64 + 0.5);
                let (a1, b1) = ((u * c + v * s) / size, (v * c - u * s) / size);
                let (ca, cb) = (a1.floor() + 0.5, b1.floor() + 0.5);
                let got = sample(p, (ca * c - cb * s) * size, (ca * s + cb * c) * size);
                let r = ((light(&got) / 255.0) * 0.64).sqrt();
                let d = (a1 - ca).hypot(b1 - cb);
                let m = ((r - d) * size + 0.5).clamp(0.0, 1.0);
                let was = p.at(x, y);
                let mut px = was;
                let c3 = [0, 1, 2].map(|i| {
                    let v = f64::from(was[i]);
                    v + (f64::from(got[i]) * m - v) * k
                });
                put(&mut px, c3);
                px
            });
        }
        "lines" => {
            let (size, k) = ((arg(a, 0, 0.006) * fh).max(2.0), arg(a, 1, 0.4));
            each_row(&mut pic.data, w * 4, |y, row| {
                let m = 1.0 - k * (0.5 - 0.5 * (y as f64 / size * std::f64::consts::TAU).cos());
                let m = (m * 256.0) as u32;
                for p in row.chunks_exact_mut(4) {
                    for v in &mut p[..3] {
                        *v = ((u32::from(*v) * m) >> 8) as u8;
                    }
                }
            });
        }
        "glitch" => {
            let k = arg(a, 0, 0.4);
            // The disturbance holds for a few frames, then jumps.
            let tick = seed / 3;
            if chance(tick, 1, 7) > 0.25 + k * 0.75 {
                return;
            }
            redraw(pic, |p, x, y| {
                let band = (y as f64 / fh * 18.0) as u64;
                let shift = |s: u64| {
                    if chance(tick, band, s) < k * 0.6 {
                        (chance(tick, band, s + 1) - 0.5) * k * 0.25 * fw
                    } else {
                        0.0
                    }
                };
                let (u, v) = (x as f64 + 0.5, y as f64 + 0.5);
                let by = shift(3);
                let off = k * 0.012 * fw;
                let (r, g, b) = (
                    sample(p, u + by - off, v),
                    sample(p, u + by, v),
                    sample(p, u + by + off, v),
                );
                [r[0], g[1], b[2], g[3]]
            });
        }
        "old" => {
            let k = arg(a, 0, 0.6);
            let flicker = 1.0 - k * 0.18 * chance(seed, 2, 5);
            let marks: Vec<(f64, f64, f64)> = (0..4)
                .filter(|i| chance(seed / 6, *i, 11) < k * 0.5)
                .map(|i| {
                    (
                        chance(seed / 6, i, 12) * fw + (chance(seed, i, 13) - 0.5) * 3.0,
                        chance(seed / 6, i, 14),
                        chance(seed / 6, i, 15) * 0.6 + 0.2,
                    )
                })
                .collect();
            let dust: Vec<(f64, f64, f64)> = (0..14)
                .filter(|i| chance(seed, *i, 21) < k * 0.35)
                .map(|i| {
                    (
                        chance(seed, i, 22) * fw,
                        chance(seed, i, 23) * fh,
                        (chance(seed, i, 24) * 0.006 + 0.0015) * fh,
                    )
                })
                .collect();
            each_row(&mut pic.data, w * 4, |y, row| {
                let v = y as f64 + 0.5;
                for (x, p) in row.chunks_exact_mut(4).enumerate() {
                    let u = x as f64 + 0.5;
                    let l = light(p);
                    let warm = [l * 1.07 + 6.0, l * 0.98 + 3.0, l * 0.8];
                    let n = (chance(x as u64, y as u64, seed) - 0.5) * 34.0 * k;
                    let mut c = [0, 1, 2]
                        .map(|i| (f64::from(p[i]) * (1.0 - k) + warm[i] * k) * flicker + n);
                    for (mx, dark, strong) in &marks {
                        let d = (u - mx).abs();
                        if d < 1.0 {
                            let to = if *dark < 0.5 { 20.0 } else { 235.0 };
                            c = c.map(|v| v + (to - v) * (1.0 - d) * strong);
                        }
                    }
                    for (dx, dy, r) in &dust {
                        let d = (u - dx).hypot((v - dy) * 1.6);
                        if d < *r {
                            c = [18.0, 15.0, 12.0];
                        }
                    }
                    put(p, c);
                }
            });
        }
        "tilt" => {
            let (middle, wide, r) = (
                arg(a, 0, 0.5) * fh,
                arg(a, 1, 0.2) * fh / 2.0,
                arg(a, 2, 0.03) * fh / 2.0,
            );
            let mut soft = pic.clone();
            blur(&mut soft, r);
            let fade = (0.18 * fh).max(1.0);
            each_row(&mut pic.data, w * 4, |y, row| {
                let d = (y as f64 + 0.5 - middle).abs() - wide;
                let k = ((d / fade).clamp(0.0, 1.0) * 256.0) as u32;
                let from = &soft.data[y * w * 4..(y + 1) * w * 4];
                for (v, s) in row.iter_mut().zip(from) {
                    *v = ((u32::from(*v) * (256 - k) + u32::from(*s) * k) >> 8) as u8;
                }
            });
        }
        "key" => key(pic, a),
        "lightkey" => {
            let (low, high, soft) = (
                arg(a, 0, 0.0) * 255.0,
                arg(a, 1, 1.0) * 255.0,
                (arg(a, 2, 0.1) * 255.0).max(1.0),
            );
            pic.solid = false;
            each_row(&mut pic.data, w * 4, |_, row| {
                for p in row.chunks_exact_mut(4) {
                    let l = light(p) * 255.0 / f64::from(p[3]).max(1.0);
                    let m = (((l - low) / soft + 1.0).clamp(0.0, 1.0)
                        * ((high - l) / soft + 1.0).clamp(0.0, 1.0)
                        * 255.0) as u32;
                    for v in p {
                        *v = part((*v).into(), m) as u8;
                    }
                }
            });
        }
        _ => {}
    }
}

/// Takes a colour away, as of a green screen: what is near it lets everything through, and its
/// tint is taken out of what stays.
fn key(pic: &mut Picture, a: &[f64]) {
    let want = [arg(a, 0, 0.0), arg(a, 1, 255.0), arg(a, 2, 0.0)];
    let (near, soft, spill) = (
        arg(a, 3, 0.25) * 255.0,
        (arg(a, 4, 0.12) * 255.0).max(1.0),
        arg(a, 5, 0.6).clamp(0.0, 1.0),
    );
    let chroma = |r: f64, g: f64, b: f64| {
        (
            -0.1146 * r - 0.3854 * g + 0.5 * b,
            0.5 * r - 0.4542 * g - 0.0458 * b,
        )
    };
    let (kb, kr) = chroma(want[0], want[1], want[2]);
    let strong = kb.hypot(kr).max(1.0);
    // Which channel the colour is made of most.
    let main = if want[1] >= want[0] && want[1] >= want[2] {
        1
    } else if want[2] >= want[0] {
        2
    } else {
        0
    };
    pic.solid = false;
    let w = pic.w;
    each_row(&mut pic.data, w * 4, |_, row| {
        for p in row.chunks_exact_mut(4) {
            if p[3] == 0 {
                continue;
            }
            let al = f64::from(p[3]);
            let mut c = [0, 1, 2].map(|i| f64::from(p[i]) * 255.0 / al);
            let (cb, cr) = chroma(c[0], c[1], c[2]);
            // Along the key's own direction darker and paler shades of it count as near as well.
            let on = (cb * kb + cr * kr) / strong;
            let off = (cb * kr - cr * kb).abs() / strong;
            let d = if on <= 0.0 {
                strong + off
            } else {
                (strong - on).max(0.0) * 0.55 + off * 1.3
            };
            let m = ((d - near) / soft).clamp(0.0, 1.0);
            if spill > 0.0 {
                let (x, y) = ((main + 1) % 3, (main + 2) % 3);
                let most = c[x].max(c[y]);
                if c[main] > most {
                    c[main] -= (c[main] - most) * spill;
                }
            }
            let to = al * m;
            for i in 0..3 {
                p[i] = (c[i] * to / 255.0 + 0.5) as u8;
            }
            p[3] = (to + 0.5) as u8;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn half_and_half() -> Picture {
        let mut p = Picture::filled(80, 60, [20, 20, 20, 255]);
        for y in 0..60 {
            for x in 40..80 {
                let i = (y * 80 + x) * 4;
                p.data[i..i + 4].copy_from_slice(&[220, 200, 180, 255]);
            }
        }
        p
    }
    const ALL: [(&str, &[f64]); 24] = [
        ("blur", &[0.05]),
        ("streak", &[0.1, 30.0]),
        ("rush", &[0.2, 0.5, 0.5]),
        ("sharpen", &[1.0, 0.01]),
        ("glow", &[0.8, 0.05, 0.5]),
        ("mosaic", &[0.1]),
        ("grain", &[0.3, 0.01]),
        ("vignette", &[0.8, 0.4, 0.6]),
        ("split", &[0.05, 0.0]),
        ("mirror", &[0.0]),
        ("lens", &[0.4]),
        ("wave", &[0.05, 0.3, 0.2, 0.0]),
        ("ripple", &[0.03, 0.2, 0.1, 0.5, 0.5]),
        ("kaleidoscope", &[6.0, 0.0]),
        ("edges", &[1.0, 0.0]),
        ("steps", &[4.0]),
        ("dots", &[0.1, 1.0]),
        ("lines", &[0.1, 0.5]),
        ("glitch", &[1.0]),
        ("old", &[1.0]),
        ("tilt", &[0.5, 0.2, 0.1]),
        ("key", &[220.0, 200.0, 180.0, 0.2, 0.1, 0.0]),
        ("lightkey", &[0.5, 1.0, 0.1]),
        ("nothing of the kind", &[]),
    ];

    #[test]
    fn every_effect_does_something_and_keeps_the_shape() {
        for (name, a) in ALL {
            let mut p = half_and_half();
            apply(&mut p, name, a, 5);
            assert_eq!((p.w, p.h, p.data.len()), (80, 60, 80 * 60 * 4), "{name}");
            let same = p == half_and_half();
            assert_eq!(same, name.starts_with("nothing"), "{name}");
            // Colours never exceed their alpha.
            for q in p.data.chunks_exact(4) {
                assert!(q[..3].iter().all(|v| *v <= q[3]), "{name}: {q:?}");
            }
            // The same frame comes out the same.
            let mut again = half_and_half();
            apply(&mut again, name, a, 5);
            assert!(again == p, "{name}");
        }
    }

    #[test]
    fn a_blur_spreads_as_it_should() {
        let mut p = Picture::filled(201, 201, [0, 0, 0, 255]);
        for y in 90..111 {
            for x in 90..111 {
                let i = (y * 201 + x) * 4;
                p.data[i..i + 3].copy_from_slice(&[255, 255, 255]);
            }
        }
        let total = |p: &Picture| p.data.chunks_exact(4).map(|q| f64::from(q[0])).sum::<f64>();
        let before = total(&p);
        blur(&mut p, 6.0);
        assert!(
            (total(&p) / before - 1.0).abs() < 0.03,
            "{}",
            total(&p) / before
        );
        // The standard deviation of what was a square of 21: its own and the blur's together.
        let (mut sum, mut square) = (0.0, 0.0);
        for q in 0..201 * 201 {
            let (x, v) = ((q % 201) as f64 - 100.0, f64::from(p.data[q * 4]));
            sum += v;
            square += v * x * x;
        }
        let sigma = (square / sum - (21.0 * 21.0 - 1.0) / 12.0).sqrt();
        assert!((sigma - 6.0).abs() < 0.5, "{sigma}");
        // A wide one, over a smaller copy, keeps the light too.
        let mut q = half_and_half();
        let mean = |p: &Picture| total(p) / (p.w * p.h) as f64;
        let m = mean(&q);
        blur(&mut q, 20.0);
        assert!((mean(&q) - m).abs() < 3.0);
        assert!(q.at(39, 30)[0].abs_diff(q.at(40, 30)[0]) < 12);
    }

    #[test]
    fn a_green_screen_goes_and_the_person_stays() {
        let mut p = Picture::filled(4, 1, [30, 200, 60, 255]);
        // Skin, a white shirt, and a shadow on the screen.
        p.data[4..8].copy_from_slice(&[224, 172, 140, 255]);
        p.data[8..12].copy_from_slice(&[245, 245, 245, 255]);
        p.data[12..16].copy_from_slice(&[18, 130, 38, 255]);
        apply(&mut p, "key", &[30.0, 200.0, 60.0, 0.18, 0.1, 0.7], 0);
        assert_eq!(p.at(0, 0)[3], 0);
        assert_eq!(p.at(1, 0)[3], 255);
        assert_eq!(p.at(2, 0)[3], 255);
        assert!(p.at(3, 0)[3] < 90, "{:?}", p.at(3, 0));
        assert_eq!(p.at(1, 0)[0], 224);
    }

    #[test]
    fn a_vignette_darkens_corners_only() {
        let mut p = Picture::filled(100, 60, [200, 200, 200, 255]);
        apply(&mut p, "vignette", &[1.0, 0.7, 0.7], 0);
        assert_eq!(p.at(50, 30)[0], 200);
        assert!(p.at(0, 0)[0] < 5);
        assert!(p.at(0, 30)[0] > 120);
    }
}
