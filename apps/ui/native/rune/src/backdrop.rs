use super::contract::cls;
use super::{Item, Patch};
use rune::{
    Color, Pixels,
    color::{hex, srgb_decode, srgb_encode},
};
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex, OnceLock},
};

// Owned by the pipe reader. Keep raster work off the AppKit thread and share
// immutable textures across documents. Colour drags produce unbounded keys,
// so retain at most 32 gradients (2 MB of RGBA at full preview size).
#[derive(Default)]
pub struct Gradients(VecDeque<(Backdrop, bool, Arc<Pixels>)>);

impl Gradients {
    pub fn decode(&mut self, json: &str) -> serde_json::Result<Patch> {
        let mut patch: Patch = serde_json::from_str(json)?;
        for item in &mut patch.put {
            super::images::prepare(item);
            item.prepare();
            // A texture is drawn on the GPU (`texture.rs`), with its own grain.
            if !item.attrs.contains_key("end") || item.texture().is_some() {
                continue;
            }
            // A part that names its `backdrop` shows a theme at the size of a swatch too.
            let swatch = item.class(cls::OB_SWATCH)
                || item.class(cls::TE_SWATCH)
                || item.attrs.contains_key("backdrop");
            if !swatch
                && ![
                    cls::APP,
                    cls::LITTLE_ARC,
                    cls::MOD_WINDOW,
                    cls::TE_PAGE_BLANK,
                    cls::OB_WINDOW,
                ]
                .iter()
                .any(|name| item.class(name))
            {
                continue;
            }
            // Under its grain a part shows the picture that grain was worked out for, at
            // each strength a screen draws it.
            let mut pictures = [1., 0.5].map(|scale| {
                let theme = Backdrop::from(item, item.film(scale))?;
                Some(self.picture(theme, swatch))
            });
            if let (Some(full), Some(half)) = (pictures[0].take(), pictures[1].take()) {
                item.gradient = Some(Picture { full, half });
            }
        }
        Ok(patch)
    }

    fn picture(&mut self, theme: Backdrop, swatch: bool) -> Arc<Pixels> {
        let entry = if let Some(i) = self
            .0
            .iter()
            .position(|(key, small, _)| *key == theme && *small == swatch)
        {
            self.0.remove(i).unwrap()
        } else {
            if self.0.len() == 32 {
                self.0.pop_back();
            }
            let image = if swatch {
                theme.raster(40, 40)
            } else {
                theme.raster(160, 100)
            };
            (theme, swatch, Arc::new(image))
        };
        let picture = entry.2.clone();
        self.0.push_front(entry);
        picture
    }
}

/// A theme's picture as a part draws it. Under grain it is the one that grain was worked out
/// for: `full` on a Retina screen, `half` where the grain is drawn at half strength. With no
/// grain they are one picture.
#[derive(Clone)]
pub struct Picture {
    full: Arc<Pixels>,
    half: Arc<Pixels>,
}

impl Picture {
    pub fn at(&self, grain_scale: f32) -> &Pixels {
        if grain_scale < 1. { &self.half } else { &self.full }
    }
}

/// A plain theme's picture as the window shows it, less its grain: its size and its pixels.
pub fn plain(item: &Item) -> Option<(u32, u32, Vec<u8>)> {
    let (w, h, bytes) = Backdrop::from(item, None)?.bytes(160, 100);
    Some((w as u32, h as u32, bytes))
}

#[derive(PartialEq)]
struct Backdrop {
    start: [f32; 4],
    middle: Option<[f32; 4]>,
    end: [f32; 4],
    glow: f32,
    film: Option<Film>,
}

impl Backdrop {
    fn from(item: &Item, film: Option<Film>) -> Option<Self> {
        let rgb = |key: &str| Some(hex(item.attrs.get(key)?)?.premul_srgb(1.));
        Some(Self {
            film,
            start: rgb("fill")?,
            end: rgb("end")?,
            middle: rgb("middle"),
            // The window has a light from above (`.backdrop::before`). A part that shows the
            // fill alone, as `backdropFill` paints it, asks for it `flat`.
            glow: if item.attrs.contains_key("flat") {
                0.
            } else if item.attrs.get("scheme")?.as_str() == "light" {
                0.38
            } else {
                0.05
            },
        })
    }

    fn raster(&self, w: usize, h: usize) -> Pixels {
        let (w, h, bytes) = self.bytes(w, h);
        let pixels = Pixels::new();
        pixels.set(w as u32, h as u32, bytes);
        pixels
    }

    fn bytes(&self, w: usize, h: usize) -> (usize, usize, Vec<u8>) {
        let mut bytes = Vec::with_capacity(w * h * 4);

        let (rx, ry) = if self.middle.is_some() {
            (0.975, 0.6)
        } else {
            (0.98, 0.63)
        };
        let fade = |x: f32, y: f32| (1. - ((x / rx).powi(2) + (y / ry).powi(2)).sqrt()).max(0.);
        let mix = |a: f32, b: f32, t: f32| a + (b - a) * t;
        for j in 0..h {
            let y = j as f32 / h as f32;
            for i in 0..w {
                let x = i as f32 / w as f32;
                let top = fade(x, y);
                let bottom = fade(1. - x, 1. - y);
                let shine = self.glow
                    * (1. - (((x - 0.5) / 0.84).powi(2) + ((y + 0.08) / 0.385).powi(2)).sqrt())
                        .max(0.);
                for k in 0..3 {
                    let a = self.start[k];
                    let b = self.end[k];
                    let base = self
                        .middle
                        .map_or_else(|| mix(a, b, 0.43 * x + 0.57 * y), |mid| mid[k]);
                    let v = mix(mix(mix(base, b, bottom), a, top), 1., shine);
                    let v = self.film.map_or(v, |film| film.under(v, k));
                    bytes.push((v * 255.).round() as u8)
                }
                bytes.push(255)
            }
        }
        (w, h, bytes)
    }
}

// The web's noise tile, as it acts on what is under it. The web lays it over a backdrop with
// `mix-blend-mode: overlay`: a texel of grey `v` and alpha `a` moves a channel `c` of the
// backdrop by `opacity * s * min(c, 1 - c)`, where `s = a * (2v - 1)`. So grain is faint on a
// dark or a light colour and strongest on a middling one, and it never lifts a dark theme
// the way white specks laid over it would.
struct Noise {
    side: usize,
    strength: Vec<f32>,
    least: f32,
    most: f32,
    mean: f32,
}

/// The grain's noise, grey with an alpha of its own. One static, so the binary holds it once.
pub static NOISE_TILE: &[u8] = include_bytes!("../../../src/grain/noise.webp");

fn noise() -> &'static Noise {
    static NOISE: OnceLock<Noise> = OnceLock::new();
    NOISE.get_or_init(|| {
        let tile = image::load_from_memory(NOISE_TILE)
            .expect("Bark grain tile")
            .into_rgba8();
        let strength: Vec<f32> = tile
            .pixels()
            .map(|texel| f32::from(texel[3]) / 255. * (f32::from(texel[0]) / 127.5 - 1.))
            .collect();
        Noise {
            side: tile.width() as usize,
            least: strength.iter().copied().fold(f32::MAX, f32::min),
            most: strength.iter().copied().fold(f32::MIN, f32::max),
            mean: strength.iter().sum::<f32>() / strength.len() as f32,
            strength,
        }
    })
}

/// The grain over a backdrop, drawn without a blend mode. Rune lays one layer over another
/// and no more, so the overlay is taken apart: the backdrop is drawn a little off
/// ([`Film::under`]) and a tile of one colour veils it by an amount that follows the noise
/// ([`Film::tile`] at [`Film::layer`]). Over a dark theme the backdrop is drawn lighter under
/// a black veil, thinnest where the noise is brightest; over a light one, darker under a
/// white veil. Together they are the web's picture, exactly where every channel of the
/// theme is on the scheme's side of the middle, and on the average everywhere else.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Film {
    light: bool,
    /// The opacity the web draws its noise at.
    opacity: f32,
    /// The veil's colour: black or white, but for a channel that is past the middle.
    tint: [f32; 3],
}

impl Film {
    /// `mean` is the theme's colour, in sRGB as it is written.
    fn new(light: bool, opacity: f32, mean: [f32; 3]) -> Option<Self> {
        let tint = mean.map(|c| if light { (2. * c).min(1.) } else { (2. * c - 1.).max(0.) });
        (opacity > 0.).then_some(Self { light, opacity: opacity.min(1.), tint })
    }

    /// How far the veil follows the noise: its alpha is this times the tile's.
    fn reach(&self) -> f32 {
        let noise = noise();
        if self.light {
            self.opacity / (1. - self.opacity * noise.least)
        } else {
            self.opacity / (1. + self.opacity * noise.most)
        }
    }

    /// The tile's alpha where the noise has strength `s`, from 0 to 1.
    fn cover(&self, s: f32) -> f32 {
        let noise = noise();
        let span = noise.most - noise.least;
        if self.light { (s - noise.least) / span } else { (noise.most - s) / span }
    }

    /// The opacity its tiles are drawn at.
    pub fn layer(&self) -> f32 {
        let noise = noise();
        self.reach() * (noise.most - noise.least)
    }

    /// Channel `k` of what to draw under the tiles for the backdrop to read as `c` under the
    /// web's grain.
    pub fn under(&self, c: f32, k: usize) -> f32 {
        let noise = noise();
        let veil = self.layer() * self.cover(noise.mean);
        let seen = c + self.opacity * noise.mean * c.min(1. - c);
        ((seen - veil * self.tint[k]) / (1. - veil)).clamp(0., 1.)
    }

    /// A flat colour as [`Film::under`] draws each of its channels, which are sRGB's.
    pub fn beneath(&self, color: Color) -> Color {
        let [r, g, b] = [color.r, color.g, color.b].map(srgb_encode);
        Color {
            r: srgb_decode(self.under(r, 0)),
            g: srgb_decode(self.under(g, 1)),
            b: srgb_decode(self.under(b, 2)),
            a: color.a,
        }
    }

    /// The opacity the web draws its noise at, for where the noise is laid as it is
    /// ([`specks`]).
    pub fn opacity(&self) -> f32 {
        self.opacity
    }

    /// The veil: four of the web's 180 point tiles in one surface, so a window takes few of
    /// them. Its alpha is the noise and never changes with the grain's strength, so a drag
    /// of the grain only moves the layer's opacity and the picture under it.
    pub fn tile(&self) -> Pixels {
        static TILES: Mutex<Vec<(bool, [u8; 3], Pixels)>> = Mutex::new(Vec::new());
        let tint = self.tint.map(|c| (c * 255.).round() as u8);
        let mut tiles = TILES.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(i) = tiles.iter().position(|(light, ink, _)| *light == self.light && *ink == tint) {
            let found = tiles.remove(i);
            tiles.insert(0, found);
        } else {
            // Black and white serve every theme but the most vivid: a colour drag over one
            // of those makes a tile a step.
            tiles.truncate(5);
            tiles.insert(0, (self.light, tint, self.paint(tint)));
        }
        tiles[0].2.clone()
    }

    fn paint(&self, tint: [u8; 3]) -> Pixels {
        let noise = noise();
        let side = noise.side;
        let mut row = Vec::with_capacity(side * 8);
        let mut bytes = Vec::with_capacity(side * side * 16);
        for y in 0..side * 2 {
            row.clear();
            for x in 0..side {
                let cover = self.cover(noise.strength[(y % side) * side + x]);
                row.extend_from_slice(&[tint[0], tint[1], tint[2], (cover * 255.).round() as u8]);
            }
            for _ in 0..2 {
                bytes.extend_from_slice(&row)
            }
        }
        let pixels = Pixels::new();
        pixels.set(side as u32 * 2, side as u32 * 2, bytes);
        pixels
    }
}

/// The web's noise as it is, for where it has nothing of the part's to be overlaid on: its own
/// greys at its own alpha, four tiles to a surface.
pub fn specks() -> Pixels {
    static SPECKS: OnceLock<Pixels> = OnceLock::new();
    SPECKS
        .get_or_init(|| {
            let tile = image::load_from_memory(NOISE_TILE)
                .expect("Bark grain tile")
                .into_rgba8();
            let (w, h) = tile.dimensions();
            let mut bytes = Vec::with_capacity((w * h * 16) as usize);
            for y in 0..h * 2 {
                let row = &tile.as_raw()[((y % h) * w * 4) as usize..][..(w * 4) as usize];
                for _ in 0..2 {
                    bytes.extend_from_slice(row)
                }
            }
            let pixels = Pixels::new();
            pixels.set(w * 2, h * 2, bytes);
            pixels
        })
        .clone()
}

impl Item {
    /// The grain this part lays over the theme it shows, on a screen that draws grain at
    /// `scale` of its strength: the window, the page the theme editor empties, and a part
    /// that washes the theme over what is behind it.
    pub(super) fn film(&self, scale: f32) -> Option<Film> {
        if self.attrs.contains_key("texture") {
            return None;
        }
        let opacity = self.attrs.get("grain")?.parse::<f32>().ok()?;
        let washed = |strength: &String| strength.parse::<f32>().is_ok_and(|strength| strength < 1.);
        if ![cls::APP, cls::LITTLE_ARC, cls::TE_PAGE_BLANK].iter().any(|name| self.class(name))
            && !self.attrs.get("backdrop").is_some_and(washed)
        {
            return None;
        }
        let stops: Vec<[f32; 4]> = ["fill", "middle", "end"]
            .iter()
            .filter_map(|key| Some(hex(self.attrs.get(*key)?)?.premul_srgb(1.)))
            .collect();
        let mean = std::array::from_fn(|k| stops.iter().map(|stop| stop[k]).sum::<f32>() / stops.len().max(1) as f32);
        Film::new(self.attrs.get("scheme")? == "light", opacity * scale, mean)
    }
}

// The intro's paper keeps its own grain: white and black specks from the same noise, laid
// straight over it. Group four 180-point tiles into one surface. Repeating the surface at a
// fixed size keeps the grain still when the window resizes and sharp on Retina.
pub const TILE: f32 = 360.;
pub fn grain() -> Pixels {
    static TILE_PIXELS: std::sync::OnceLock<Pixels> = std::sync::OnceLock::new();
    TILE_PIXELS.get_or_init(grain_tile).clone()
}

fn grain_tile() -> Pixels {
    let tile = image::load_from_memory(NOISE_TILE)
        .expect("Bark grain tile")
        .into_luma8();
    let (w, h) = tile.dimensions();
    let (width, height) = (w * 2, h * 2);
    let mut bytes = Vec::with_capacity((width * height * 4) as usize);
    let mut row = Vec::with_capacity((w * 4) as usize);
    for y in 0..height {
        row.clear();
        for x in 0..w {
            let v = tile.get_pixel(x, y % h)[0];
            let c = if v < 128 { 0 } else { 255 };
            row.extend_from_slice(&[c, c, c, v.abs_diff(128)]);
        }
        for _ in 0..2 {
            bytes.extend_from_slice(&row)
        }
    }
    let pixels = Pixels::new();
    pixels.set(width, height, bytes);
    pixels
}

// `.te-pad`: a wheel in the tones the theme takes, grey in the middle, under a grid of dots.
// It is independent of the selected colours, so a drag only moves handles over the texture.
pub fn color_pad(dark: bool) -> Pixels {
    static PADS: [std::sync::OnceLock<Pixels>; 2] = [const { std::sync::OnceLock::new() }; 2];
    PADS[usize::from(dark)]
        .get_or_init(|| paint_color_pad(dark))
        .clone()
}

// The pad is 280 by 278 points. Two texels a point keep its dots round on a Retina display.
const PAD: (usize, usize) = (560, 556);

fn hsl(hue: f32, saturation: f32, lightness: f32) -> [f32; 3] {
    let chroma = saturation * lightness.min(1. - lightness);
    [0., 8., 4.].map(|n| {
        let k = (n + hue / 30.) % 12.;
        lightness - chroma * (k - 3.).min(9. - k).clamp(-1., 1.)
    })
}

// What `.te-pad` paints at a point `(x, y)` of a pad `w` by `h` points: its conic gradient,
// the radial grey over the middle of it, then the dot of the 7 point tile the point is in.
fn pad_color(dark: bool, x: f32, y: f32, w: f32, h: f32) -> [f32; 3] {
    let (vivid, soft, lightness) = if dark { (0.44, 0.32, 0.26) } else { (0.75, 0.55, 0.8) };
    let (middle, dot, dots) = if dark {
        (hsl(230., 0.06, 0.19), 1., 0.12)
    } else {
        (hsl(30., 0.1, 0.9), 0., 0.14)
    };
    // A stop every 30 degrees from the top, clockwise; the greens and yellows are softer.
    let stop = |index: usize| {
        let hue = (index % 12) as f32 * 30.;
        let saturation = if (60. ..=180.).contains(&hue) { soft } else { vivid };
        hsl(hue, saturation, lightness)
    };
    let (dx, dy) = (x - w / 2., y - h / 2.);
    let turn = (dx.atan2(-dy).to_degrees() + 360.) % 360. / 30.;
    let (from, to, share) = (stop(turn as usize), stop(turn as usize + 1), turn.fract());
    // `closest-side`: an ellipse out to the pad's edges, whole in the middle.
    let grey = (1. - (dx / (w / 2.)).hypot(dy / (h / 2.))).max(0.);
    let (tx, ty) = (x.rem_euclid(7.) - 3.5, y.rem_euclid(7.) - 3.5);
    let speck = dots * ((1.2 - tx.hypot(ty)) / 0.4).clamp(0., 1.);
    std::array::from_fn(|k| {
        let wheel = from[k] + (to[k] - from[k]) * share;
        let toned = wheel + (middle[k] - wheel) * grey;
        toned + (dot - toned) * speck
    })
}

fn paint_color_pad(dark: bool) -> Pixels {
    let (w, h) = PAD;
    let mut rgba = Vec::with_capacity(w * h * 4);
    for j in 0..h {
        for i in 0..w {
            let at = pad_color(dark, (i as f32 + 0.5) / 2., (j as f32 + 0.5) / 2., 280., 278.);
            rgba.extend(at.map(|c| (c * 255.).round() as u8));
            rgba.push(255);
        }
    }
    let pixels = Pixels::new();
    pixels.set(w as u32, h as u32, rgba);
    pixels
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn share_only_matching_gradients_across_documents() {
        let mut cache = Gradients::default();
        let mut load = |class: &str, grain: &str, scheme: &str, end: &str| {
            let input = json!({"put": [{"tag":"div","id":1,"children":[], "attrs":{
                "class":class,"grain":grain,"scheme":scheme,"fill":"#ffeecc","end":end
            }}], "drop":[]});
            cache
                .decode(&input.to_string())
                .unwrap()
                .put
                .pop()
                .unwrap()
                .gradient
                .unwrap()
        };
        let window = load("app", "0", "light", "#000000").full;
        let preview = load("ob-window", "0.1", "light", "#000000").full;
        assert!(Arc::ptr_eq(&window, &preview));
        assert_eq!(window.size(), (160, 100));
        assert_eq!(load("ob-swatch", "0", "light", "#000000").full.size(), (40, 40));
        assert!(!Arc::ptr_eq(&window, &load("app", "0", "dark", "#000000").full));
        // Under grain the window has a picture of its own, one for each strength a screen
        // draws the grain at. A part that draws no grain keeps the plain one.
        let grained = load("app", "0.1", "light", "#000000");
        assert!(!Arc::ptr_eq(&grained.full, &window) && !Arc::ptr_eq(&grained.full, &grained.half));
        assert!(Arc::ptr_eq(&load("ob-window", "0.1", "light", "#000000").half, &window));
        for i in 1..40 {
            load("te-page-blank", "0", "light", &format!("#{i:06x}"));
        }
        assert_eq!(cache.0.len(), 32);
        assert_eq!(preview.size(), (160, 100));
    }

    // What the web's `mix-blend-mode: overlay` makes of a channel `c` under a texel of
    // strength `s`, with the noise at `opacity`.
    fn overlaid(c: f32, s: f32, opacity: f32) -> f32 {
        c + opacity * s * c.min(1. - c)
    }

    #[test]
    fn a_film_over_its_backdrop_is_the_webs_overlay() {
        let noise = noise();
        // The tile as the stylesheet's own numbers describe it: mostly lighter than grey.
        assert_eq!(noise.side, 360);
        assert!((noise.mean - 0.214).abs() < 0.002, "{}", noise.mean);
        assert!(noise.least < -0.8 && noise.most > 0.8);
        let strengths = [noise.least, -0.3, 0., noise.mean, 0.5, noise.most];
        for (light, colors) in [(false, [0.04, 0.16, 0.5]), (true, [0.5, 0.86, 0.97])] {
            for opacity in [0.05, 0.1375, 0.55] {
                let film = Film::new(light, opacity, [colors[1]; 3]).unwrap();
                assert!(film.layer() > 0. && film.layer() < 1.);
                assert_eq!(film.tint, if light { [1.; 3] } else { [0.; 3] });
                for c in colors {
                    for s in strengths {
                        let veil = film.layer() * film.cover(s);
                        let drawn = film.under(c, 0) * (1. - veil) + veil * film.tint[0];
                        let want = overlaid(c, s, opacity);
                        assert!((drawn - want).abs() < 1e-5, "{light} {opacity} {c} {s}: {drawn} {want}");
                    }
                }
            }
        }
        assert!(Film::new(false, 0., [0.2; 3]).is_none());
    }

    #[test]
    fn a_flat_colour_under_the_film_is_drawn_as_the_picture_is() {
        let film = Film::new(false, 0.1375, [0.16; 3]).unwrap();
        let sheet = hex("#2a1f1c80").unwrap();
        let drawn = film.beneath(sheet);
        assert!((srgb_encode(drawn.g) - film.under(srgb_encode(sheet.g), 1)).abs() < 1e-5);
        assert!(drawn.r > sheet.r && drawn.a == sheet.a);
        // Where a wash leaves the noise nothing to be overlaid on, it is laid as it is.
        assert_eq!(film.opacity(), 0.1375);
        assert_eq!(specks().size(), (720, 720));
    }

    #[test]
    fn a_channel_past_the_middle_keeps_its_colour_under_the_film() {
        // A dark theme with a vivid blue: the veil is tinted there, and that channel comes
        // out at the web's on the average, without the picture under it running out of room.
        let noise = noise();
        let film = Film::new(false, 0.55, [0.3, 0.05, 0.8]).unwrap();
        assert_eq!(film.tint[0], 0.);
        assert!((film.tint[2] - 0.6).abs() < 1e-6);
        let veil = film.layer() * film.cover(noise.mean);
        for c in [0.7, 0.8, 0.85] {
            let under = film.under(c, 2);
            assert!(under > 0. && under < 1.);
            let seen = under * (1. - veil) + veil * film.tint[2];
            assert!((seen - overlaid(c, noise.mean, 0.55)).abs() < 1e-5);
        }
    }

    #[test]
    fn only_a_part_that_draws_grain_has_a_film() {
        let part = |attrs: serde_json::Value| -> Item {
            serde_json::from_value(json!({"tag": "div", "id": 1, "children": [], "attrs": attrs})).unwrap()
        };
        let theme = json!({"class": "app", "grain": "0.1375", "scheme": "dark", "fill": "#3b2620", "end": "#1e1513"});
        let film = part(theme.clone()).film(1.).unwrap();
        assert!(!film.light && (film.opacity - 0.1375).abs() < 1e-6);
        // A screen under 1.5x draws it at half strength, as `--grain-scale` does.
        assert!((part(theme).film(0.5).unwrap().opacity - 0.06875).abs() < 1e-6);
        let with = |class: &str, grain: &str, backdrop: Option<&str>| {
            let mut attrs = json!({"class": class, "grain": grain, "scheme": "light", "fill": "#f4e6d8", "end": "#ead2bf"});
            if let Some(strength) = backdrop {
                attrs["backdrop"] = json!(strength);
            }
            part(attrs).film(1.)
        };
        assert!(with("app", "0", None).is_none());
        assert!(with("mod-window", "0.11", None).is_none());
        assert!(with("ob-window", "0.11", None).is_none());
        // Settings' navigation, in its theme at 0.4, and a theme swatch, at full strength.
        assert!(with("", "0.11", Some("0.4")).is_some_and(|film| film.light));
        assert!(with("", "0.11", Some("1")).is_none());
    }

    #[test]
    fn the_colour_pad_is_the_web_wheel_under_its_dots() {
        let near = |a: [f32; 3], b: [f32; 3]| a.iter().zip(b).all(|(a, b)| (a - b).abs() < 0.02);
        // Between dots, the middle is the grey the wheel fades into.
        assert!(near(pad_color(false, 140., 140.5, 280., 280.), hsl(30., 0.1, 0.9)));
        assert!(near(pad_color(true, 140., 140.5, 280., 280.), hsl(230., 0.06, 0.19)));
        // The corners are past the grey: red at the top turns through blue at the bottom left.
        assert!(near(pad_color(false, 140., 0., 280., 280.), hsl(0., 0.75, 0.8)));
        assert!(near(pad_color(false, 280., 140., 280., 280.), hsl(90., 0.55, 0.8)));
        assert!(near(pad_color(false, 0., 280., 280., 280.), hsl(225., 0.75, 0.8)));
        // A dot darkens a light pad and lightens a dark one, at the middle of each 7 point tile.
        let (plain, dotted) = (pad_color(false, 7., 0., 280., 280.), pad_color(false, 3.5, 3.5, 280., 280.));
        assert!(dotted[0] < plain[0] - 0.05);
        let (plain, dotted) = (pad_color(true, 7., 0., 280., 280.), pad_color(true, 3.5, 3.5, 280., 280.));
        assert!(dotted[0] > plain[0] + 0.05);
        assert_eq!(color_pad(false).size(), (560, 556));
    }
}
