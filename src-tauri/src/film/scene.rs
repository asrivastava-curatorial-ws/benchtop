//! One frame of a project: the page says what lies where, this puts it together.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use serde::Deserialize;

use super::effects;
use super::mix::mix;
use super::paint::{draw, draw_colour, each_row, grade, part, Blend, Draw, Mask, Picture, Table};
use super::source::{Pool, Shape, Want};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scene {
    pub width: usize,
    pub height: usize,
    #[serde(default)]
    pub back: [u8; 4],
    pub layers: Vec<Layer>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "t", rename_all = "camelCase")]
pub enum Source {
    Film {
        id: String,
        clip: String,
        at: f64,
        step: f64,
        size: [usize; 2],
    },
    Still {
        id: String,
    },
    Colour {
        c: [u8; 4],
    },
    /// Everything that lies below, to change it as a whole.
    Below,
    Group {
        layers: Vec<Layer>,
    },
    Mix {
        a: Vec<Layer>,
        b: Vec<Layer>,
        kind: String,
        p: f64,
        #[serde(default)]
        soft: f64,
    },
}

#[derive(Clone, Debug, Deserialize)]
pub struct Fx {
    /// Its name in effects.rs, or "table" for a table of colours.
    pub n: String,
    #[serde(default)]
    pub a: Vec<f64>,
    #[serde(default)]
    pub id: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Outline {
    /// Pixels of the frame.
    pub points: Vec<[f64; 2]>,
    #[serde(default)]
    pub feather: f64,
    #[serde(default)]
    pub invert: bool,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Shadow {
    pub dx: f64,
    pub dy: f64,
    pub blur: f64,
    pub c: [u8; 4],
}
#[derive(Clone, Debug, Deserialize)]
pub struct Border {
    pub width: f64,
    pub c: [u8; 4],
}

fn one() -> f64 {
    1.0
}
fn whole() -> [f64; 6] {
    [0.0; 6]
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Layer {
    pub from: Source,
    /// From the picture (0 to 1 across and down) to pixels of the frame; all zero covers the frame.
    #[serde(default = "whole")]
    pub m: [f64; 6],
    #[serde(default = "one")]
    pub opacity: f64,
    #[serde(default)]
    pub blend: Blend,
    #[serde(default)]
    pub crop: [f64; 4],
    /// Pixels of the frame.
    #[serde(default)]
    pub round: f64,
    #[serde(default)]
    pub fx: Vec<Fx>,
    pub mask: Option<Outline>,
    pub shadow: Option<Shadow>,
    pub border: Option<Border>,
}

/// What the scenes speak of by name.
#[derive(Default)]
pub struct Things {
    pub films: HashMap<String, (PathBuf, Shape)>,
    /// Smaller copies of films that are quick to jump about in, for the preview.
    pub light: HashMap<String, PathBuf>,
    pub stills: HashMap<String, Arc<Picture>>,
    pub tables: HashMap<String, Arc<Table>>,
}

const MOST: usize = 16_384;

pub fn render(
    scene: &Scene,
    things: &Things,
    pool: &mut Pool,
    seed: u64,
) -> Result<Picture, String> {
    let (w, h) = (scene.width, scene.height);
    if w == 0 || h == 0 || w > MOST || h > MOST {
        return Err("This size is not possible.".into());
    }
    wake(&scene.layers, things, pool);
    let mut canvas = Picture::filled(w, h, scene.back);
    lay_all(&mut canvas, &scene.layers, things, pool, seed, 0)?;
    Ok(canvas)
}

/// The wish that a layer's film stands for.
fn want<'a>(from: &'a Source, things: &'a Things, light: bool) -> Option<Want<'a>> {
    let Source::Film {
        id,
        clip,
        at,
        step,
        size,
    } = from
    else {
        return None;
    };
    let (path, shape) = things.films.get(id)?;
    let path = things.light.get(id).filter(|_| light).unwrap_or(path);
    let fit = |v: usize, own: usize| v.clamp(2, MOST.min(own.max(2) * 2));
    Some(Want {
        clip,
        path,
        shape,
        at: *at,
        step: *step,
        size: (fit(size[0], shape.width), fit(size[1], shape.height)),
    })
}
fn wake(layers: &[Layer], things: &Things, pool: &mut Pool) {
    for l in layers {
        match &l.from {
            Source::Group { layers } => wake(layers, things, pool),
            Source::Mix { a, b, .. } => {
                wake(a, things, pool);
                wake(b, things, pool);
            }
            from => {
                if let Some(w) = want(from, things, !pool.fine) {
                    pool.wake(&w);
                }
            }
        }
    }
}

fn lay_all(
    canvas: &mut Picture,
    layers: &[Layer],
    things: &Things,
    pool: &mut Pool,
    seed: u64,
    depth: usize,
) -> Result<(), String> {
    for layer in layers {
        lay(canvas, layer, things, pool, seed, depth)?;
    }
    Ok(())
}

fn lay(
    canvas: &mut Picture,
    l: &Layer,
    things: &Things,
    pool: &mut Pool,
    seed: u64,
    depth: usize,
) -> Result<(), String> {
    if l.opacity <= 0.0 || depth > 8 {
        return Ok(());
    }
    let (w, h) = (canvas.w, canvas.h);
    let mut inner = |list: &[Layer]| -> Result<Picture, String> {
        let mut c = Picture::empty(w, h);
        lay_all(&mut c, list, things, pool, seed, depth + 1)?;
        Ok(c)
    };
    let pic: Arc<Picture> = match &l.from {
        Source::Film { .. } => {
            let w =
                want(&l.from, things, !pool.fine).ok_or("A film of this project is missing.")?;
            pool.frame(&w)?
        }
        Source::Still { id } => match things.stills.get(id) {
            Some(p) => p.clone(),
            // It is on its way; the rest is shown meanwhile.
            None => return Ok(()),
        },
        Source::Colour { c } => {
            if l.fx.is_empty() && l.shadow.is_none() && l.border.is_none() {
                let m = placed(l, w, h);
                let (long, high) = (m[0].hypot(m[1]).max(1e-6), m[2].hypot(m[3]).max(1e-6));
                let mask = l.mask.as_ref().map(|o| outline(o, w, h));
                draw_colour(
                    canvas,
                    long,
                    high,
                    *c,
                    &Draw {
                        m: [
                            m[0] / long,
                            m[1] / long,
                            m[2] / high,
                            m[3] / high,
                            m[4],
                            m[5],
                        ],
                        crop: l.crop,
                        round: l.round,
                        opacity: l.opacity,
                        blend: l.blend,
                        mask: mask.as_ref(),
                    },
                );
                return Ok(());
            }
            // Effects need something to work on.
            Arc::new(Picture::filled(w, h, *c))
        }
        Source::Below => Arc::new(canvas.clone()),
        Source::Group { layers } => Arc::new(inner(layers)?),
        Source::Mix {
            a,
            b,
            kind,
            p,
            soft,
        } => {
            let (x, y) = (inner(a)?, inner(b)?);
            Arc::new(mix(&x, &y, kind, *p, *soft))
        }
    };
    let pic = if l.fx.is_empty() {
        pic
    } else {
        // Nobody else holds it: it is changed in place.
        let mut own = Arc::try_unwrap(pic).unwrap_or_else(|p| (*p).clone());
        for f in &l.fx {
            if f.n == "table" {
                if let Some(t) = things.tables.get(&f.id) {
                    grade(&mut own, t, f.a.first().copied().unwrap_or(1.0));
                }
            } else {
                effects::apply(&mut own, &f.n, &f.a, seed);
            }
        }
        Arc::new(own)
    };
    let m = placed(l, w, h);
    let (pw, ph) = (pic.w as f64, pic.h as f64);
    let (long, high) = (m[0].hypot(m[1]), m[2].hypot(m[3]));
    let mask = l.mask.as_ref().map(|o| outline(o, w, h));
    let base = Draw {
        m: [m[0] / pw, m[1] / pw, m[2] / ph, m[3] / ph, m[4], m[5]],
        crop: l.crop,
        round: l.round * pw / long.max(1e-6),
        opacity: l.opacity,
        blend: l.blend,
        mask: mask.as_ref(),
    };
    if l.shadow.is_none() && l.border.is_none() {
        draw(canvas, &pic, &base);
        return Ok(());
    }
    // With an edge or a shadow it is first put together by itself.
    let mut own = Picture::empty(w, h);
    if let Some(b) = l.border.as_ref().filter(|b| b.width > 0.0) {
        let (uw, uh) = (1.0 - l.crop[0] - l.crop[2], 1.0 - l.crop[1] - l.crop[3]);
        if uw > 0.0 && uh > 0.0 && long > 0.0 && high > 0.0 {
            let (du, dv) = (b.width / long, b.width / high);
            let (u0, v0) = (l.crop[0] - du, l.crop[1] - dv);
            let (lw, lh) = ((uw + 2.0 * du) * long, (uh + 2.0 * dv) * high);
            draw_colour(
                &mut own,
                lw,
                lh,
                b.c,
                &Draw {
                    m: [
                        m[0] / long,
                        m[1] / long,
                        m[2] / high,
                        m[3] / high,
                        m[4] + m[0] * u0 + m[2] * v0,
                        m[5] + m[1] * u0 + m[3] * v0,
                    ],
                    round: if l.round > 0.0 {
                        l.round + b.width
                    } else {
                        0.0
                    },
                    mask: mask.as_ref(),
                    ..Default::default()
                },
            );
        }
    }
    draw(
        &mut own,
        &pic,
        &Draw {
            opacity: 1.0,
            blend: Blend::Normal,
            ..base
        },
    );
    if let Some(s) = &l.shadow {
        // A soft shadow has no fine lines: a quarter of the size is enough for it.
        let less = if s.blur >= 8.0 { 4.0 } else { 1.0 };
        let mut dark = if less > 1.0 {
            own.half().half()
        } else {
            own.clone()
        };
        let stride = dark.w * 4;
        each_row(&mut dark.data, stride, |_, row| {
            for p in row.chunks_exact_mut(4) {
                let a = part(p[3].into(), s.c[3].into());
                for (v, c) in p.iter_mut().zip([s.c[0], s.c[1], s.c[2], 255]) {
                    *v = part(c.into(), a) as u8;
                }
            }
        });
        dark.solid = false;
        effects::blur(&mut dark, s.blur / 2.0 / less);
        let (sx, sy) = (w as f64 / dark.w as f64, h as f64 / dark.h as f64);
        draw(
            canvas,
            &dark,
            &Draw {
                m: [sx, 0.0, 0.0, sy, s.dx, s.dy],
                opacity: l.opacity,
                ..Default::default()
            },
        );
    }
    draw(
        canvas,
        &own,
        &Draw {
            opacity: l.opacity,
            blend: l.blend,
            ..Default::default()
        },
    );
    Ok(())
}

fn placed(l: &Layer, w: usize, h: usize) -> [f64; 6] {
    if l.m == [0.0; 6] {
        [w as f64, 0.0, 0.0, h as f64, 0.0, 0.0]
    } else {
        l.m
    }
}
fn outline(o: &Outline, w: usize, h: usize) -> Mask {
    Mask::outline(w, h, &o.points, o.feather, o.invert)
}
