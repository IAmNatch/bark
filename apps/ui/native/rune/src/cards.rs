//! Controls a box, a fill and a font cannot draw, asked for by attribute from the recipes in
//! `apps/ui/src/rune/Cards.ts`: the theme editor's intensity wave and grain dial, and the ring
//! round a download in progress. Each follows the CSS rule named beside it.
//!
//! - `wave`: on a range input, the width of its track in points. Draws `.te-wave`.
//! - `dial`: on a slider, `light` or `dark`. Draws `.te-dial`.
//! - `arc`: how far round a ring `width` points across is drawn, from 0 to 1, in the part's
//!   colour. `spin` is the seconds one turn of it takes, `arcInset` how far in from the
//!   part's edge it is drawn.
//! - `hoverScale`: the part drawn that many times its size while the pointer is on it.
//! - `noise`: `<opacity> <tile> <#rrggbb>`, the theme's noise blended over the part as
//!   `mix-blend-mode: overlay` blends it and cut to the part's corners: a tile of it `tile`
//!   points across, over a fill of about that colour.
//! - `knobGrain`: the opacity of the same noise on a dial's knob.
//! - `focusFill`, `focusShadows`: a field's fill and its `box-shadow` list (as `shadows` in
//!   `dress.rs` writes one) while the keyboard is in it.
use super::{DrawEnv, Id, Item, Tree, paint};
use rune::{Color, El, LineCap, LoopSpec, Path, Pixels, Shadow, Shape, Spring, canvas, col};
use std::sync::{Mutex, OnceLock};

// `.te-swatch`: `transform 140ms cubic-bezier(0.2, 0.9, 0.3, 1.3)`, a short spring a touch past.
const LIFT: Spring = Spring::new(0.1, 0.25);

// `.te-wave`: `--thumb`, the track's and the wave's insets, and `waveMask`'s tile in `theme.ts`.
const THUMB: f32 = 20.;
const WAVE_START: f32 = 6.;
const WAVE_PERIOD: f32 = 36.;
const WAVE_HEIGHT: f32 = 8.5;

/// `#rrggbb` as its three bytes.
fn rgb(hex: &str) -> Option<[u8; 3]> {
    let byte = |at: usize| u8::from_str_radix(hex.get(at..at + 2)?, 16).ok();
    Some([byte(1)?, byte(3)?, byte(5)?])
}

/// What `mix-blend-mode: overlay` does to a fill of colour `base` with one sample of noise, as
/// an ink to draw over the fill and the ink's alpha. Overlay moves each channel away from the
/// nearer of black and white by twice the noise's distance from mid grey: an ink twice as far
/// from that end as the fill is, at that alpha, lands every channel on the same colour.
fn overlay(noise: f32, base: [u8; 3]) -> ([u8; 3], f32) {
    let away = noise - 0.5;
    let ink = |channel: u8| {
        let twice = 2. * f32::from(channel);
        if away > 0. { twice.min(255.) } else { (twice - 255.).max(0.) }.round() as u8
    };
    (base.map(ink), (2. * away.abs()).min(1.))
}

/// A square tile that repeats: for each pixel its grey times its alpha, and its alpha.
#[derive(Clone, PartialEq, Debug)]
struct Tile {
    side: u32,
    pixels: Vec<[f32; 2]>,
}

impl Tile {
    fn at(&self, x: u32, y: u32) -> [f32; 2] {
        self.pixels[((y % self.side) * self.side + x % self.side) as usize]
    }

    fn drawn(side: u32, pixel: impl Fn(u32, u32) -> [f32; 2]) -> Self {
        let pixels = (0..side * side).map(|i| pixel(i % side, i / side)).collect();
        Tile { side, pixels }
    }

    /// The tile `side` pixels across, as Chromium draws a picture smaller than it is: each
    /// pixel from the four nearest its middle, however many it covers. A filter that weighed
    /// them all would leave fine noise much fainter than the web shows it.
    fn scaled(&self, side: u32) -> Self {
        let step = self.side as f32 / side as f32;
        // The middle of each pixel among the middles of this tile's, which wrap as it repeats.
        let middle = |v: u32| ((v as f32 + 0.5) * step - 0.5).rem_euclid(self.side as f32);
        Tile::drawn(side, |x, y| {
            let (u, v) = (middle(x), middle(y));
            let (left, top) = (u.floor() as u32, v.floor() as u32);
            [0, 1].map(|channel| {
                let get = |dx: u32, dy: u32| self.at(left + dx, top + dy)[channel];
                let upper = get(0, 0) + (get(1, 0) - get(0, 0)) * u.fract();
                let lower = get(0, 1) + (get(1, 1) - get(0, 1)) * u.fract();
                upper + (lower - upper) * v.fract()
            })
        })
    }
}

// The noise scaled to a tile's size, and the tiles made of it: a few, since a theme being
// edited asks for a new one with each colour it passes.
#[derive(Default)]
struct Noise {
    scaled: Vec<Tile>,
    made: Vec<((u32, [u8; 3]), Pixels)>,
}
const NOISES: usize = 24;

/// `var(--noise) 0 0 / <tile>` under `mix-blend-mode: overlay`: the noise from the part's top
/// left, two tiles each way, over a fill of about `base`. The tile is scaled down before it is
/// blended, as the web scales the picture, so fine noise is as strong here as there.
fn noise(tile: f32, base: [u8; 3], opacity: f32) -> El {
    static SOURCE: OnceLock<Tile> = OnceLock::new();
    static NOISE: Mutex<Option<Noise>> = Mutex::new(None);
    // Two device pixels to a point, and 64 steps to a channel.
    let side = (tile * 2.).round().max(1.) as u32;
    let key = (side, base.map(|channel| channel & 0xfc | channel >> 6));
    let mut noise = NOISE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let noise = noise.get_or_insert_default();
    let pixels = match noise.made.iter().find(|(known, _)| *known == key) {
        Some((_, pixels)) => pixels.clone(),
        None => {
            if !noise.scaled.iter().any(|known| known.side == side) {
                let source = SOURCE.get_or_init(|| {
                    // The picture is grey noise whose alpha is noise too: both count.
                    let picture = image::load_from_memory(include_bytes!("../../../src/grain/noise.png"))
                        .expect("Bark grain tile")
                        .into_luma_alpha8();
                    Tile::drawn(picture.width().min(picture.height()), |x, y| {
                        let [grey, alpha] = picture.get_pixel(x, y).0.map(|v| f32::from(v) / 255.);
                        [grey * alpha, alpha]
                    })
                });
                noise.scaled.push(source.scaled(side));
            }
            let mut bytes = Vec::with_capacity((side * side * 16) as usize);
            if let Some(scaled) = noise.scaled.iter().find(|known| known.side == side) {
                for i in 0..side * side * 4 {
                    let [grey, alpha] = scaled.at(i % (side * 2), i / (side * 2));
                    let (ink, share) = overlay(if alpha > 0. { grey / alpha } else { 0.5 }, key.1);
                    bytes.extend_from_slice(&ink);
                    bytes.push((share * alpha * 255.).round() as u8);
                }
            }
            let pixels = Pixels::new();
            pixels.set(side * 2, side * 2, bytes);
            if noise.made.len() == NOISES {
                noise.made.remove(0);
            }
            noise.made.push((key, pixels.clone()));
            pixels
        }
    };
    col()
        .key("noise")
        .absolute(0., 0.)
        .w(tile * 2.)
        .h(tile * 2.)
        .pixels(&pixels)
        .opacity(opacity)
        .inert()
        .a11y_hidden()
}

/// One layer of a CSS `box-shadow` with no offset across.
fn shadow(y: f32, blur: f32, spread: f32, color: Color) -> Shadow {
    Shadow {
        y,
        blur,
        spread,
        color,
        ..Shadow::default()
    }
}

/// One layer of a `box-shadow` list: `x y blur spread colour`, then `inset` for an inner one.
fn layer_of(tree: &Tree, layer: &str) -> Option<Shadow> {
    let mut words = layer.split(' ');
    let mut number = || words.next()?.parse::<f32>().ok();
    let (x, y, blur, spread) = (number()?, number()?, number()?, number()?);
    Some(Shadow {
        x,
        y,
        blur,
        spread,
        color: tree.tint(words.next()?)?,
        inset: words.next() == Some("inset"),
    })
}

/// How wide the wave is drawn: from its start to the middle of the handle.
fn wave_length(value: f32, width: f32) -> f32 {
    (THUMB / 2. + value * (width - THUMB).max(0.) - WAVE_START).max(0.)
}

/// `.te-wave`: a faint track, a wave as tall as the value up to the handle, and the handle,
/// a tall white pill. `value` runs from 0 to 1.
pub(super) fn wave(value: f32, width: f32, ink: Color) -> El {
    let value = value.clamp(0., 1.);
    let length = wave_length(value, width);
    let crest = WAVE_HEIGHT * value;
    let (top, bottom, rise, fall) = (11. - crest, 11. + crest, 11. - crest * 0.59, 11. + crest * 0.59);
    let mut path = Path::new().move_to([0., 11.]);
    let mut x = 0.;
    while x < length {
        path = path
            .cubic_to([x + 3., rise], [x + 6., top], [x + 9., top])
            .cubic_to([x + 12., top], [x + 15., rise], [x + 18., 11.])
            .cubic_to([x + 21., fall], [x + 24., bottom], [x + 27., bottom])
            .cubic_to([x + 30., bottom], [x + 33., fall], [x + WAVE_PERIOD, 11.]);
        x += WAVE_PERIOD;
    }
    let line = Shape::new().stroke_path(&path, 2.6, LineCap::Round, ink);
    col()
        .key("wave")
        .absolute(0., 0.)
        .w(width)
        .h(52.)
        .inert()
        .a11y_hidden()
        .child(
            col()
                .key("wave-track")
                .absolute(0., 16.)
                .w(width)
                .h(20.)
                .radius(10.)
                .fill(ink.alpha(0.08)),
        )
        // The stroke's joints overlap, so the wave fades as one layer.
        .child(
            col()
                .key("wave-line")
                .absolute(WAVE_START, 15.)
                .w(length)
                .h(22.)
                .clip_rounded(0.)
                .opacity(0.6)
                .child(canvas(line).absolute(0., 0.).w(x.max(1.)).h(22.)),
        )
        .child(
            col()
                .key("wave-thumb")
                .absolute(value * (width - THUMB).max(0.), 3.)
                .w(THUMB)
                .h(46.)
                .radius(10.)
                .fill(Color::WHITE)
                .box_shadow(shadow(0., 0., 0.5, Color::BLACK.alpha(0.14)))
                .box_shadow(shadow(2., 8., 0., Color::BLACK.alpha(0.3))),
        )
}

/// Where a press at `x` along a wave `width` wide puts its handle's middle, from 0 to 1.
pub(super) fn wave_value(x: f32, width: f32) -> f32 {
    ((x - THUMB / 2.) / (width - THUMB).max(1.)).clamp(0., 1.)
}

// `.te-dial-ticks`: a tick every 13.5 degrees of the 270 the dial sweeps, 3 degrees wide.
const TICKS: usize = 20;

/// A point `radius` from the middle of a 60 point dial, `degrees` clockwise from its top.
fn on_dial(degrees: f32, radius: f32) -> [f32; 2] {
    let (sin, cos) = degrees.to_radians().sin_cos();
    [30. + radius * sin, 30. - radius * cos]
}

/// How many of the dial's ticks are lit at `value`.
fn lit_ticks(value: f32) -> usize {
    if value <= 0. {
        0
    } else {
        (value.min(1.) * TICKS as f32 + 0.001).floor() as usize + 1
    }
}

/// `.te-dial`: a knob in a ring of ticks lit up to where it points, with a mark on the ring.
pub(super) fn dial(value: f32, ink: Color, dark: bool, grain: Option<f32>) -> El {
    let value = value.clamp(0., 1.);
    let lit = lit_ticks(value);
    let mut ring = Shape::new();
    for tick in 0..=TICKS {
        let degrees = -135. + 270. * tick as f32 / TICKS as f32;
        let color = if tick < lit { ink } else { ink.alpha(0.3) };
        ring = ring.line(
            on_dial(degrees, 26.),
            on_dial(degrees, 30.),
            1.47,
            LineCap::Butt,
            color,
        );
    }
    // `.te-dial-pointer::before`: a pill 6 by 12 whose top is 2 past the ring.
    let points = -135. + 270. * value;
    let mark = if dark { Color::WHITE } else { ink };
    ring = ring.line(on_dial(points, 23.), on_dial(points, 29.), 6., LineCap::Round, mark);
    let (centre, edge, drop, rim) = if dark {
        ("#4a4a52", "#26262c", 0.3, Color::WHITE.alpha(0.12))
    } else {
        ("#ffffff", "#dcdce0", 0.18, Color::BLACK.alpha(0.1))
    };
    let stop = |hex: &str| rune::color::hex(hex).unwrap_or(Color::WHITE);
    col()
        .key("dial")
        .absolute(0., 0.)
        .w(60.)
        .h(60.)
        .inert()
        .a11y_hidden()
        .child(
            // The light sits at 35% 30% and reaches the knob's farthest corner.
            col()
                .key("dial-knob")
                .absolute(10., 10.)
                .w(40.)
                .h(40.)
                .radius(20.)
                .radial_gradient([0.35, 0.3], 38.2, [(0., stop(centre)), (1., stop(edge))])
                .box_shadow(shadow(2., 6., 0., Color::BLACK.alpha(drop)))
                .box_shadow(Shadow {
                    spread: 0.5,
                    color: rim,
                    inset: true,
                    ..Shadow::default()
                })
                // `.te-dial-knob::after`: 50 to a tile from `inset: -10px`, turned about the
                // knob's middle and cut to the knob, over the colour midway between its stops.
                .children(grain.zip(rgb(centre)).zip(rgb(edge)).map(|((opacity, from), to)| {
                    let between = [0, 1, 2].map(|at| from[at] / 2 + to[at] / 2);
                    let noise = noise(50., between, opacity);
                    col()
                        .key("dial-grain")
                        .pin(Some(0.), Some(0.), Some(0.), Some(0.))
                        .clip_rounded(20.)
                        .child(
                            col()
                                .absolute(-10., -10.)
                                .w(60.)
                                .h(60.)
                                .rotate((270. * value).to_radians())
                                .child(noise),
                        )
                })),
        )
        .child(canvas(ring).key("dial-ring").absolute(0., 0.).w(60.).h(60.))
}

/// The points of a circle's arc `radius` from the middle of a box `size` across, from its top
/// clockwise through `share` of the way round.
fn arc(size: f32, radius: f32, share: f32) -> Vec<[f32; 2]> {
    let steps = ((64. * share).ceil() as usize).max(1);
    (0..=steps)
        .map(|i| {
            let angle = std::f32::consts::TAU * share * i as f32 / steps as f32;
            [size / 2. + radius * angle.sin(), size / 2. - radius * angle.cos()]
        })
        .collect()
}

impl Item {
    /// What the recipes in `Cards.ts` ask for beyond the shared vocabulary.
    pub(super) fn carded(&self, tree: &Tree, id: Id, mut el: El, env: DrawEnv) -> El {
        let attr = |key: &str| self.attrs.get(key).map(String::as_str);
        let number = |key: &str| attr(key).and_then(|v| v.parse::<f32>().ok());
        let reduced = env.reduced_motion;
        let mut asked = attr("noise").into_iter().flat_map(|v| v.split(' '));
        let mut size = || asked.next().and_then(|v| v.parse::<f32>().ok());
        if let (Some(opacity), Some(tile)) = (size(), size())
            && let Some(base) = asked.next().and_then(rgb)
        {
            let noise = noise(tile, base, opacity * env.grain_scale);
            let corner = self.corner().unwrap_or(paint::Corner::of(0., None, false));
            el = el.child(
                corner
                    .clip(col().key("noise-clip").pin(Some(0.), Some(0.), Some(0.), Some(0.)))
                    .inert()
                    .a11y_hidden()
                    .child(noise),
            );
        }
        if let Some(scale) = number("hoverScale") {
            el = el.scale(if tree.hot == Some(id) { scale } else { 1. });
            if !reduced {
                el = el.scale_motion(LIFT);
            }
            // An ordinary commit, so the scale springs where an instant one would land it.
            el = el.on_hover_change(move |tree: &mut Tree, over, tx| {
                let next = match (over, tree.hot) {
                    (true, _) => Some(id),
                    (false, Some(hot)) if hot == id => None,
                    (false, hot) => hot,
                };
                if next == tree.hot {
                    tx.live_only();
                } else {
                    tree.hot = next;
                }
            });
        }
        // `.dl-ring`: a ring 2 points thick, the part done in the accent over a fifth of it.
        if let (Some(share), Some(across)) = (number("arc"), number("width")) {
            // `arcInset`: how far in from the part's edge the ring is drawn (`.bucket.busy::after`).
            let inset = number("arcInset").unwrap_or(0.);
            let size = across - 2. * inset;
            let ink = attr("color")
                .and_then(|v| tree.tint(v))
                .unwrap_or(Color::BLACK);
            let radius = size / 2. - 1.;
            let whole = Shape::new().stroke_with(arc(size, radius, 1.), true, 2., LineCap::Butt, ink);
            let done = Shape::new().stroke_with(
                arc(size, radius, share.clamp(0., 1.)),
                false,
                2.,
                LineCap::Butt,
                ink,
            );
            let mut ring = col()
                .key("arc")
                .absolute(inset, inset)
                .w(size)
                .h(size)
                .inert()
                .child(canvas(whole).absolute(0., 0.).w(size).h(size).opacity(0.2))
                .child(canvas(done).absolute(0., 0.).w(size).h(size));
            if !reduced && let Some(seconds) = number("spin") {
                ring = ring.looping(LoopSpec::rotation(f64::from(seconds)));
            }
            el = el.child(ring);
        }
        if tree.edits.get(&id).is_some_and(|edit| edit.focused) {
            if let Some(fill) = attr("focusFill").and_then(|v| tree.tint(v)) {
                el = el.fill(fill);
            }
            for layer in attr("focusShadows").into_iter().flat_map(|v| v.split(';')) {
                if let Some(layer) = layer_of(tree, layer) {
                    el = el.box_shadow(layer);
                }
            }
        }
        el
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_wave_ends_under_the_middle_of_its_handle() {
        // `--lit`: half a handle in at none, half a handle short of the end at full.
        assert_eq!(wave_length(0., 184.), 4.);
        assert_eq!(wave_length(1., 184.), 168.);
        assert_eq!(wave_length(0.5, 184.), 86.);
        // A press on the handle's middle is the value it shows.
        for value in [0., 0.25, 1.] {
            let middle = THUMB / 2. + value * (184. - THUMB);
            assert!((wave_value(middle, 184.) - value).abs() < 1e-6);
        }
        assert_eq!(wave_value(-40., 184.), 0.);
        assert_eq!(wave_value(400., 184.), 1.);
    }

    #[test]
    fn noise_drawn_over_a_fill_lands_where_overlay_blends_it() {
        // CSS `overlay`: `2bs` under mid grey, `1 - 2(1 - b)(1 - s)` from it up.
        let blended = |base: f32, noise: f32| {
            if base < 0.5 { 2. * base * noise } else { 1. - 2. * (1. - base) * (1. - noise) }
        };
        for base in [[0x3b, 0x26, 0x20], [0xf4, 0xe6, 0xd8], [0x10, 0x80, 0xf0], [0, 255, 127]] {
            for noise in [0., 0.2, 0.5, 0.65, 1.] {
                let (ink, alpha) = overlay(noise, base);
                for (ink, under) in ink.into_iter().zip(base) {
                    let under = f32::from(under) / 255.;
                    let drawn = under + alpha * (f32::from(ink) / 255. - under);
                    assert!((drawn - blended(under, noise)).abs() < 0.01, "{base:?} {noise}");
                }
            }
        }
        // Mid grey changes nothing, whatever is under it.
        assert_eq!(overlay(0.5, [10, 200, 90]).1, 0.);
        assert_eq!(rgb("#3b2620"), Some([0x3b, 0x26, 0x20]));
        assert_eq!(rgb("ink-text"), None);
    }

    #[test]
    fn a_noise_tile_is_sampled_between_its_nearest_pixels_and_wraps() {
        // A checkerboard of clear and solid white: its grey and its alpha are scaled together.
        let tile = Tile::drawn(4, |x, y| if (x + y) % 2 == 0 { [0., 0.] } else { [1., 1.] });
        assert!(tile.scaled(2).pixels.iter().all(|pixel| *pixel == [0.5, 0.5]));
        assert_eq!(tile.scaled(4), tile);
        // Four pixels as three: each is between the two its middle falls among.
        let ramp = Tile::drawn(4, |x, _| [x as f32, 1.]);
        let across: Vec<f32> = (0..3).map(|x| ramp.scaled(3).at(x, 0)[0]).collect();
        for (drawn, wanted) in across.iter().zip([1. / 6., 1.5, 17. / 6.]) {
            assert!((drawn - wanted).abs() < 1e-4, "{across:?}");
        }
        // Past the edge is the other edge: a quarter of the way from the last pixel to the first.
        assert!((ramp.scaled(8).at(0, 0)[0] - 0.75).abs() < 1e-4);
        assert_eq!(ramp.at(5, 6), ramp.at(1, 2));
    }

    #[test]
    fn the_dial_lights_its_ticks_up_to_where_it_points() {
        assert_eq!(lit_ticks(0.), 0);
        assert_eq!(lit_ticks(0.05), 2);
        assert_eq!(lit_ticks(0.5), 11);
        assert_eq!(lit_ticks(1.), TICKS + 1);
        // The sweep starts at the bottom left and ends at the bottom right.
        let [x, y] = on_dial(-135., 30.);
        assert!(x < 30. && y > 30.);
        let [x, y] = on_dial(135., 30.);
        assert!(x > 30. && y > 30.);
        let [x, y] = on_dial(0., 30.);
        assert!((x - 30.).abs() < 1e-4 && y.abs() < 1e-4);
    }

    #[test]
    fn a_ring_starts_at_its_top_and_runs_clockwise() {
        let quarter = arc(22., 10., 0.25);
        let first = quarter[0];
        let last = quarter[quarter.len() - 1];
        assert!((first[0] - 11.).abs() < 1e-4 && (first[1] - 1.).abs() < 1e-4);
        assert!((last[0] - 21.).abs() < 1e-4 && (last[1] - 11.).abs() < 1e-4);
        assert!(arc(22., 10., 0.).len() >= 2);
    }
}
