use super::Item;
use rune::{Pixels, color::hex};

// The backdrop is normalized to the window. Cache a single texture across frames, tab
// changes and resizing. Only editing the theme changes these inputs.
#[derive(PartialEq)]
pub struct Backdrop {
    start: [f32; 4],
    middle: Option<[f32; 4]>,
    end: [f32; 4],
    glow: f32,
}

impl Backdrop {
    pub fn from(item: &Item) -> Option<Self> {
        let rgb = |key: &str| Some(hex(item.attrs.get(key)?)?.premul_srgb(1.));
        Some(Self {
            start: rgb("fill")?,
            end: rgb("end")?,
            middle: rgb("middle"),
            glow: if item.attrs.get("scheme")?.as_str() == "light" {
                0.38
            } else {
                0.05
            },
        })
    }

    pub fn paint(&self) -> Pixels {
        self.raster(160, 100)
    }
    // A swatch is 32 points wide. Keep one small gradient per option instead
    // of uploading eighteen window textures on the first frame of the picker.
    pub fn swatch(&self) -> Pixels {
        self.raster(40, 40)
    }

    fn raster(&self, w: usize, h: usize) -> Pixels {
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
                    bytes.push((v * 255.).round() as u8)
                }
                bytes.push(255)
            }
        }
        let pixels = Pixels::new();
        pixels.set(w as u32, h as u32, bytes);
        pixels
    }
}

// Build one transparent texture from the same fine noise tile as the web renderer.
// Positive deviations lighten, negative ones darken. Only layer opacity changes on a drag.
// Group four 180-point tiles into one surface. Repeating the surface at a fixed
// size keeps the grain still when the window resizes and sharp on Retina.
pub const TILE: f32 = 360.;
pub fn grain() -> Pixels {
    static TILE_PIXELS: std::sync::OnceLock<Pixels> = std::sync::OnceLock::new();
    TILE_PIXELS.get_or_init(grain_tile).clone()
}

fn grain_tile() -> Pixels {
    let tile = image::load_from_memory(include_bytes!("../../../src/grain/noise.png"))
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

// Same hue angle and radial saturation as colorAtPad. The pad is independent
// of the selected colors, so a drag only moves handles over the cached texture.
pub fn color_pad(dark: bool) -> Pixels {
    static PADS: [std::sync::OnceLock<Pixels>; 2] = [const { std::sync::OnceLock::new() }; 2];
    PADS[usize::from(dark)]
        .get_or_init(|| paint_color_pad(dark))
        .clone()
}

fn paint_color_pad(dark: bool) -> Pixels {
    let (w, h) = (256, 144);
    let mut rgba = Vec::with_capacity(w * h * 4);
    let lightness: f32 = if dark { 0.37 } else { 0.72 };
    for j in 0..h {
        let dy = j as f32 / (h - 1) as f32 - 0.5;
        for i in 0..w {
            let dx = i as f32 / (w - 1) as f32 - 0.5;
            let hue = (dy.atan2(dx).to_degrees() + 450.) / 30.;
            let scale = lightness.min(1. - lightness) * (2. * dx.hypot(dy)).min(1.);
            for n in [0., 8., 4.] {
                let k = (hue + n) % 12.;
                let c = lightness - scale * (k - 3.).min(9. - k).clamp(-1., 1.);
                rgba.push((c * 255.).round() as u8);
            }
            rgba.push(255);
        }
    }
    let pixels = Pixels::new();
    pixels.set(w as u32, h as u32, rgba);
    pixels
}
