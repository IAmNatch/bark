// The overlay owns a monotonic presentation clock. State publications and resizes
// can change the scene, but only a new phase or keyed step starts a new track.
use super::{DrawEnv, Id, Item, TILE, Tree};
use rune::{El, ImageCache, Pixels, TextStyle, col, color::hex, text};
use std::time::Instant;

const MARK: f32 = 144.;
const EYE_X: f32 = 20.29 / 64.;
const EYE_Y: f32 = 17.45 / 64.;
const EYE_R: f32 = 2.21 / 64.;
const RISE: f32 = 0.46;
const STAGGER: f32 = 0.05;
const DOG: &str = include_str!("../../../../../assets/brand/mark-color.svg");

// Keep the actions outside the scrolling region. Long profile lists and
// import problems must still leave a way to continue or skip the step.
pub(super) fn step(tree: &Tree, item: &Item, env: DrawEnv, max: f32) -> El {
    let gap = item
        .attrs
        .get("gap")
        .and_then(|v| v.parse().ok())
        .unwrap_or(12.);
    let mut body = col()
        .key("onboarding-body")
        .w_full()
        .items_center()
        .gap(gap)
        .scroll(rune::ScrollSpec {
            stick_bottom: false,
        })
        .min_h(0.)
        .max_h(max);
    let mut footer = None;
    for &id in &item.children {
        let child = &tree.nodes[&id];
        if !child.attrs.contains_key("hidden") {
            if child.class("ob-footer") {
                footer = Some(tree.element(id, env));
            } else {
                body = body.child(tree.element(id, env));
            }
        }
    }
    col().gap(gap).child(body).children(footer)
}

// The elapsed fraction is the x coordinate of the curve, not its parameter.
// Leave y unclamped so both the ink and the blink can overshoot.
fn bezier(t: f32, x1: f32, y1: f32, x2: f32, y2: f32) -> f32 {
    if t <= 0. || t >= 1. {
        return t.clamp(0., 1.);
    }
    let at = |u: f32, a: f32, b: f32| {
        let v = 1. - u;
        u * (3. * v * (v * a + u * b) + u * u)
    };
    let (mut lo, mut hi) = (0., 1.);
    for _ in 0..18 {
        let mid = (lo + hi) * 0.5;
        if at(mid, x1, x2) < t {
            lo = mid
        } else {
            hi = mid
        }
    }
    at((lo + hi) * 0.5, y1, y2)
}
fn ease(t: f32) -> f32 {
    bezier(t, 0.32, 0.72, 0., 1.)
}
fn pop(t: f32) -> f32 {
    bezier(t, 0.34, 1.56, 0.64, 1.)
}
fn num(n: &Item, k: &str) -> f32 {
    n.attrs
        .get(k)
        .and_then(|v| v.parse().ok())
        .unwrap_or_default()
}
fn ink(dark: bool) -> &'static str {
    if dark { "#fbf7f2" } else { "#1c1c1e" }
}
fn paper(dark: bool) -> &'static str {
    if dark { "#161413" } else { "#f6eee4" }
}

// A small filtered field beneath a separate Retina grain layer. The four corners
// retain their own hue. All animation happens on cached textures.
fn fields(dark: bool) -> (Pixels, Pixels) {
    let colors = if dark {
        [
            [226., 96., 28.],
            [210., 56., 122.],
            [219., 163., 28.],
            [90., 68., 230.],
        ]
    } else {
        [
            [255., 171., 115.],
            [249., 138., 164.],
            [255., 208., 113.],
            [179., 161., 255.],
        ]
    };
    let (w, h) = (192, 120);
    let mut bytes = Vec::with_capacity(w * h * 4);
    let mut wave = Vec::with_capacity(w * h * 4);
    for j in 0..h {
        for i in 0..w {
            let (x, y) = (i as f32 / w as f32, j as f32 / h as f32);
            let weights = [(0.06, 0.07), (1.02, 0.04), (0.96, 1.05), (-0.02, 0.94)]
                .map(|(u, v)| (-1.55 * ((1.6 * (x - u)).powi(2) + (y - v).powi(2))).exp());
            let sum = weights.iter().sum::<f32>();
            let mut rgb = [0.; 3];
            for (color, k) in colors.iter().zip(weights) {
                for c in 0..3 {
                    rgb[c] += color[c] * k / sum;
                }
            }
            let grey = rgb.iter().sum::<f32>() / 3.;
            let alpha = 1. - (-1.6 * sum).exp();
            for v in rgb {
                bytes.push(
                    (v + (v - grey) * 0.28 + 9. * (1. - y))
                        .clamp(0., 255.)
                        .round() as u8,
                )
            }
            wave.extend_from_slice(&bytes[bytes.len() - 3..]);
            let edge = ((1. - 2. * (x - 0.5).hypot(y - 0.5)) / 0.42).clamp(0., 1.);
            wave.push((alpha * 255. * edge * edge * (3. - 2. * edge)) as u8);
            bytes.push((alpha * 255.) as u8);
        }
    }
    let out = Pixels::new();
    out.set(w as u32, h as u32, bytes);
    let front = Pixels::new();
    front.set(w as u32, h as u32, wave);
    (out, front)
}

struct Art {
    dark: bool,
    bloom: Pixels,
    wave: Pixels,
    body: Pixels,
    dog: Pixels,
}
impl Art {
    fn new(cache: Option<&ImageCache>, dark: bool) -> Self {
        let svg = |source: &str, fill: &str| {
            cache.map_or_else(Pixels::new, |c| {
                c.svg(source.replace(fill, ink(dark)).into_bytes(), 180., 2.)
                    .pixels()
                    .clone()
            })
        };
        static FIELDS: [std::sync::OnceLock<(Pixels, Pixels)>; 2] =
            [const { std::sync::OnceLock::new() }; 2];
        let (bloom, wave) = FIELDS[dark as usize].get_or_init(|| fields(dark)).clone();
        Self {
            dark,
            bloom,
            wave,
            body: svg(include_str!("../body.svg"), "currentColor"),
            dog: svg(DOG, "#1C1C1E"),
        }
    }
}

pub(super) struct Scene {
    pub id: Id,
    pub phase: String,
    frame_at: Instant,
    leave_at: Instant,
    build_duration: f32,
    reveal_length: f32,
    reveal_radius: f32,
    first_beat: f32,
    start: Instant,
    phase_at: Instant,
    step: Id,
    step_at: Instant,
    step_delay: f32,
    step_duration: f32,
    leaving: bool,
    art: Art,
    pub ticking: bool,
    pub ready: bool,
}
impl Scene {
    pub fn new(item: &Item, cache: Option<&ImageCache>) -> Self {
        let now = Instant::now();
        Self {
            id: item.id,
            phase: String::new(),
            frame_at: now,
            leave_at: now,
            build_duration: num(item, "reveal"),
            reveal_length: num(item, "revealLength"),
            reveal_radius: 0.,
            first_beat: num(item, "dot"),
            start: now,
            phase_at: now,
            step: 0,
            step_at: now,
            step_delay: 0.,
            step_duration: 0.,
            leaving: false,
            art: Art::new(cache, item.class("dark")),
            ticking: true,
            ready: false,
        }
    }
    pub fn observe(&mut self, item: &Item, cache: Option<&ImageCache>) {
        if item.id == self.id {
            self.reveal_radius = 0.8 * num(item, "width").max(num(item, "height"));
            let phase = &item.attrs["phase"];
            if phase != &self.phase {
                self.phase = phase.clone();
                self.ready = false;
                self.phase_at = Instant::now();
                self.ticking = true;
                if self.building() {
                    self.start = self.phase_at;
                    self.step = 0;
                    self.leaving = false;
                }
            }
            if self.art.dark != item.class("dark") {
                self.art = Art::new(cache, !self.art.dark);
            }
        }
        if item.class("ob-step") {
            if self.step != item.id {
                self.step = item.id;
                self.step_at = Instant::now();
                self.ticking = true;
            }
            // Only the welcome waits for the mark to lift. Stop submitting
            // once the last staggered child settles on each subsequent step.
            self.step_delay = if item.attrs.contains_key("welcomeDelay") {
                0.22
            } else {
                0.
            };
            let last = item.children.len().saturating_sub(1).min(4);
            self.step_duration = self.step_delay + last as f32 * STAGGER + RISE;
        }
        if item.class("ob") && self.leaving != item.class("leaving") {
            self.leaving = item.class("leaving");
            self.leave_at = Instant::now();
            self.ticking = true;
        }
    }
    pub fn textures(&self) -> [&Pixels; 4] {
        [
            &self.art.bloom,
            &self.art.wave,
            &self.art.body,
            &self.art.dog,
        ]
    }
    pub fn building(&self) -> bool {
        matches!(self.phase.as_str(), "Building" | "Covering")
    }
    // The paper is still until the first note. Core Animation handles the
    // replay fade. Give variable refresh displays time to ramp up before motion.
    pub fn idle_delay(&self) -> Option<f64> {
        let delay = self.first_beat - self.elapsed(self.start) - 0.1;
        (self.phase == "Building" && delay > 0.).then_some(f64::from(delay))
    }
    pub fn advance(&mut self, reduced: bool, lead: f32) {
        // Sample every track once at the expected presentation time. Uneven
        // main-queue wakeups must not change the spacing between poses.
        self.frame_at = Instant::now() + std::time::Duration::from_secs_f32(lead.clamp(0., 0.05));
        let duration = match self.phase.as_str() {
            "Building" if reduced => self.first_beat + 0.4,
            "Building" => self.build_duration,
            "Onboarding" if reduced => 0.24,
            "Onboarding" | "Returning" => 0.48,
            "Opening" if !reduced && self.reveal_length > 0. => {
                // Once the clear part of the compositor mask covers even
                // the farthest corner of the enlarged mark, nothing moves
                // under it. Let Core Animation finish the reveal alone.
                let t = self.elapsed(self.phase_at) / self.reveal_length;
                let clear = self.reveal_radius * bezier(t, 0.7, 0., 0.25, 1.);
                if clear >= MARK * 1.22 {
                    0.
                } else {
                    self.reveal_length
                }
            }
            _ => 0.,
        };
        let entering = self.phase == "Onboarding"
            && self.step > 0
            && self.elapsed(self.step_at) < if reduced { 0.15 } else { self.step_duration };
        let leaving = self.leaving && self.elapsed(self.leave_at) < 0.15;
        self.ticking = self.elapsed(self.phase_at) < duration
            || (if self.leaving { leaving } else { entering });
    }
    fn elapsed(&self, at: Instant) -> f32 {
        self.frame_at.saturating_duration_since(at).as_secs_f32()
    }
    pub fn step_motion(&self, item: &Item, el: El, reduced: bool) -> El {
        let t = self.elapsed(self.step_at);
        if self.leaving && item.class("ob") {
            let v = ease(self.elapsed(self.leave_at) / 0.15);
            return el
                .inert()
                .opacity(1. - v)
                .offset(0., if reduced { 0. } else { -8. * v });
        }
        if item.attrs.contains_key("rise") {
            let v = if reduced {
                ease(t / 0.15)
            } else {
                ease((t - self.step_delay - num(item, "rise") * STAGGER) / RISE)
            };
            return el
                .opacity(v)
                .offset(0., if reduced { 0. } else { 10. * (1. - v) });
        }
        el
    }
    // Pose is a pure function of the two clocks so input can skip the build and
    // delayed/dropped frames always land on the correct note.
    fn pose(&self, item: &Item, t: f32, p: f32, reduced: bool) -> Pose {
        let onboard = self.phase == "Onboarding";
        let returning = self.phase == "Returning";
        let opening = self.phase == "Opening";
        let settled = onboard || returning || opening || self.phase == "Built";
        let lift = if onboard {
            ease(p / 0.48)
        } else if returning {
            1. - ease(p / 0.48)
        } else {
            0.
        };
        let lift = if reduced {
            if onboard { 1. } else { 0. }
        } else {
            lift
        };
        let whole = if settled {
            1.
        } else if reduced {
            bezier((t - num(item, "dot")) / 0.4, 0., 0., 0.58, 1.)
        } else {
            ((t - num(item, "ear") - 0.09) / 0.10).clamp(0., 1.)
        };
        let scale = if settled || reduced {
            1.
        } else {
            pop((t - num(item, "dot")) / 0.52)
        };
        let hop = if settled || reduced {
            0.
        } else {
            ((t - num(item, "ear")) / 0.56).clamp(0., 1.)
        };
        let (sx, sy, dy) = hop_pose(hop);
        // Ink grows from 60% down the body. The parent hop pivots at
        // the paws (85%). Translate only during flight, after the squash.
        let dy = MARK * (dy + 0.35 * (1. - sy) + sy * 0.1 * (1. - scale));
        let compact = num(item, "height") <= 560.;
        let small = if compact { 0.36 } else { 0.5 };
        let lean = if opening && !reduced && self.reveal_length > 0. {
            0.22 * bezier(p / self.reveal_length, 0.3, 0., 0.6, 1.)
        } else {
            0.
        };
        let size = MARK * (1. - (1. - small) * lift + lean) * scale;
        let rise = if reduced || settled {
            1.
        } else {
            ease((t - num(item, "wordmark")) / 0.7)
        };
        let name = if onboard {
            1. - bezier(p / 0.24, 0.25, 0.1, 0.25, 1.)
        } else if returning {
            bezier((p - 0.2) / 0.24, 0.25, 0.1, 0.25, 1.)
        } else if reduced {
            whole
        } else {
            rise
        };
        let bloom = if reduced {
            whole
        } else if settled {
            1.
        } else {
            ease((t - num(item, "bloom")) / (self.build_duration - num(item, "bloom")).max(0.01))
        };
        Pose {
            w: size * sx,
            h: size * sy,
            x: MARK * (0.5 - EYE_X) * lean,
            y: dy - num(item, "lift") * lift + MARK * (0.5 - EYE_Y) * lean,
            whole,
            body: if settled || reduced {
                0.
            } else {
                1. - ((t - num(item, "ear") - 0.19) / 0.12).clamp(0., 1.)
            },
            eye: pop((t - num(item, "eye")) / 0.46),
            name,
            rise,
            bloom,
        }
    }
    pub fn view(&self, tree: &Tree, item: &Item, env: DrawEnv) -> El {
        let id = item.id;
        let (w, h) = (num(item, "width"), num(item, "height"));
        let t = if self.phase == "Covering" {
            0.
        } else {
            self.elapsed(self.start)
        };
        let p = self.elapsed(self.phase_at);
        let reduced = env.reduced_motion;
        let pose = self.pose(item, t, p, reduced);
        let dark = self.art.dark;
        let base = hex(paper(dark)).unwrap();
        let mut page = col()
            .key(id.to_string())
            .w_full()
            .h_full()
            .fill(base)
            .clip_rounded(0.)
            .instant_changes();
        // Shape the wordmark and compile the blur pipeline on the still
        // cover, in the paper colour under the grain, before the first note.
        let wordmark = |rise: f32| {
            text("Bark")
                .key("intro-wordmark")
                .absolute(
                    (w - 120.) / 2.,
                    h / 2. + MARK * 0.35 + 26. + 10. * (1. - rise),
                )
                .w(120.)
                .align(rune::Align::Center)
                .font(TextStyle::new(28., 600.).tracking(-0.28))
                .blur(6. * (1. - rise))
                .inert()
        };
        if !reduced && self.building() && t == 0. {
            page = page.child(wordmark(0.).color(base));
        }
        if pose.bloom > 0. {
            let fade = if reduced {
                pose.bloom
            } else {
                pose.bloom.powi(3)
            };
            page = page.child(
                col()
                    .absolute(0., 0.)
                    .w(w)
                    .h(h)
                    .pixels(&self.art.bloom)
                    .opacity(fade)
                    .inert(),
            );
            if !reduced && pose.bloom < 1. {
                let grow = 0.28 + 1.25 * pose.bloom;
                page = page.child(
                    col()
                        .absolute(w * (1. - grow) * 0.5, h * (1. - grow) * 0.5)
                        .w(w * grow)
                        .h(h * grow)
                        .pixels(&self.art.wave)
                        .opacity(pose.bloom * (1. - fade))
                        .inert(),
                );
            }
        }
        if let Some(grain) = &tree.grain {
            for y in 0..(h / TILE).ceil() as usize {
                for x in 0..(w / TILE).ceil() as usize {
                    page = page.child(
                        col()
                            .absolute(x as f32 * TILE, y as f32 * TILE)
                            .w(TILE)
                            .h(TILE)
                            .pixels(grain)
                            .opacity(0.38 * env.grain_scale)
                            .inert(),
                    );
                }
            }
        }
        if pose.w > 0.01 {
            let mark = || {
                col()
                    .absolute((w - pose.w) / 2. + pose.x, (h - pose.h) / 2. + pose.y)
                    .w(pose.w)
                    .h(pose.h)
                    .inert()
            };
            if pose.body > 0. {
                // Ink surrounds a transparent aperture in the body SVG.
                // Reveal the actual paper grain, including while squashing.
                let ink = hex(ink(dark)).unwrap();
                let radius = EYE_R * pose.eye;
                let half = 0.05;
                let edge = 0.5 / MARK;
                let eye = col()
                    .absolute(pose.w * (EYE_X - half), pose.h * (EYE_Y - half))
                    .w(2. * half * pose.w)
                    .h(2. * half * pose.h)
                    .inert();
                let eye = if radius <= 0. {
                    eye.fill(ink)
                } else {
                    eye.radial_gradient(
                        [0.5, 0.5],
                        [half * pose.w, half * pose.h],
                        [
                            (((radius - edge) / half).max(0.), ink.alpha(0.)),
                            ((radius + edge) / half, ink),
                        ],
                    )
                };
                page = page.child(
                    mark()
                        .key("intro-body")
                        .pixels(&self.art.body)
                        .child(eye)
                        .layer_opacity(pose.body),
                );
            }
            if pose.whole > 0. {
                page = page.child(
                    mark()
                        .key("intro-dog")
                        .pixels(&self.art.dog)
                        .opacity(pose.whole),
                )
            }
        }
        if pose.name > 0. {
            page = page.child(
                wordmark(pose.rise)
                    .color(hex(ink(dark)).unwrap())
                    .opacity(pose.name),
            );
        }
        if self.building() {
            page = page.press_on_down().on_press_tx(move |s: &mut Tree, tx| {
                s.event(id, "pointerdown");
                tx.live_only()
            })
        }
        for key in &item.children {
            if tree.nodes[key].class("ob-layer") {
                page = page.child(tree.element(*key, env))
            }
        }
        page
    }
}
struct Pose {
    w: f32,
    h: f32,
    x: f32,
    y: f32,
    whole: f32,
    body: f32,
    eye: f32,
    name: f32,
    rise: f32,
    bloom: f32,
}

fn hop_pose(t: f32) -> (f32, f32, f32) {
    let mut last = (0., 1., 1., 0.);
    for next in [
        (0.22, 1.07, 0.90, 0.),
        (0.55, 0.96, 1.05, -0.09),
        (0.80, 1.03, 0.97, 0.),
        (1., 1., 1., 0.),
    ] {
        if t <= next.0 {
            let v = (t - last.0) / (next.0 - last.0);
            let v = bezier(v, 0.3, 0., 0.3, 1.);
            let mix = |a: f32, b: f32| a + (b - a) * v;
            return (
                mix(last.1, next.1),
                mix(last.2, next.2),
                mix(last.3, next.3),
            );
        }
        last = next
    }
    (1., 1., 0.)
}

pub fn preview(mut el: El, dark: bool) -> El {
    let ink = if dark {
        rune::Color::WHITE
    } else {
        rune::Color::BLACK
    };
    let block = |x, y, w, h, r| {
        col()
            .absolute(x, y)
            .w(w)
            .h(h)
            .radius(r)
            .fill(ink.alpha(0.13))
    };
    for i in 0..3 {
        el = el
            .child(block(9. + 9. * i as f32, 9., 5., 5., 2.5))
            .child(block(8. + 21. * i as f32, 45., 18., 17., 4.));
    }
    el = el
        .child(block(8., 23., 60., 15., 4.))
        .child(block(7., 83., 62., 16., 4.).fill(rune::Color::WHITE.alpha(0.32)));
    for i in 0..3 {
        el = el.child(block(
            12.,
            72. + 17. * i as f32,
            if i == 2 { 27. } else { 42. },
            4.,
            2.,
        ));
    }
    el.child(
        col()
            .absolute(76., 6.)
            .w(156.)
            .h(122.)
            .radius(8.)
            .fill(hex(if dark { "#242426" } else { "#ffffff" }).unwrap())
            .child(block(15., 18., 84., 7., 3.))
            .child(block(15., 35., 126., 4., 2.))
            .child(block(15., 45., 98., 4., 2.)),
    )
}

// Snapshots and hit tests consume complete patch logs in one turn. Sample the
// requested instant without sleeping or depending on shader compilation time.
impl Scene {
    pub fn sample_at(&mut self, elapsed: std::time::Duration) {
        if let Some(at) = Instant::now().checked_sub(elapsed) {
            self.frame_at = Instant::now();
            self.leave_at = at;
            self.start = at;
            self.step_at = at;
            self.phase_at = at;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn beats_lift_and_reveal_keep_the_eye_anchored() {
        let mut item = Item {
            id: 1,
            tag: "div".into(),
            text: None,
            version: 0,
            gradient: None,
            children: vec![],
            attrs: [
                ("phase", "Building"),
                ("dot", "0.3"),
                ("eye", "0.72"),
                ("ear", "1.15"),
                ("bloom", "1.57"),
                ("wordmark", "1.9"),
                ("lift", "196"),
                ("reveal", "2.6"),
                ("revealLength", "0.8"),
                ("width", "1440"),
                ("height", "900"),
            ]
            .into_iter()
            .map(|(k, v)| (k.into(), v.into()))
            .collect(),
        };
        let mut scene = Scene::new(&item, None);
        scene.observe(&item, None);
        assert!((scene.idle_delay().unwrap() - 0.2).abs() < 0.001);
        scene.sample_at(std::time::Duration::from_millis(800));
        assert!(scene.idle_delay().is_none());
        scene.advance(true, 0.);
        assert!(!scene.ticking);
        scene.advance(false, 0.);
        assert!(scene.ticking);
        let sample = |t| scene.pose(&item, t, t, false);
        assert!(sample(0.2).w.abs() < 0.001);
        let growing = sample(0.56);
        assert!((growing.w / MARK - 1.087401).abs() < 0.0001);
        assert!((growing.y + 0.1 * growing.h - 0.1 * MARK).abs() < 0.001);
        assert!(sample(0.65).eye.abs() < 0.001);
        assert!((sample(0.95).eye - 1.087401).abs() < 0.0001);
        assert!(sample(1.13).eye > 0.99);
        let crouch = sample(1.15 + 0.56 * 0.22);
        assert!((crouch.w - 1.07 * MARK).abs() < 0.001);
        assert!((crouch.y + 0.35 * crouch.h - 0.35 * MARK).abs() < 0.001);
        let apex = sample(1.15 + 0.56 * 0.55);
        assert!((apex.y + 0.35 * apex.h - 0.26 * MARK).abs() < 0.001);
        assert!((sample(1.29).whole - 0.5).abs() < 0.001);
        assert!((sample(1.40).body - 0.5).abs() < 0.001);
        assert_eq!(sample(1.48).body, 0.);
        assert!((sample(2.25).rise - 0.95481).abs() < 0.0001);
        assert_eq!(sample(1.46).bloom, 0.);
        assert!(sample(2.6).name > 0.99);
        assert_eq!(scene.pose(&item, 1.46, 1.46, true).y, 0.);
        scene.phase = "Onboarding".into();
        let mut y = 0.;
        for frame in 0..=72 {
            let pose = scene.pose(&item, 3., frame as f32 / 144., false);
            assert!(pose.y <= y && pose.y >= -196.);
            y = pose.y;
        }
        assert_eq!(y, -196.);
        assert_eq!(scene.pose(&item, 3., 0., true).w, 72.);
        item.attrs.insert("height".into(), "520".into());
        assert!((scene.pose(&item, 3., 0.48, false).w - MARK * 0.36).abs() < 0.001);
        item.attrs.insert("height".into(), "900".into());
        scene.phase = "Returning".into();
        assert_eq!(scene.pose(&item, 4., 0., false).y, y);
        assert_eq!(scene.pose(&item, 4., 0.5, false).y, 0.);
        item.attrs.insert("phase".into(), "Opening".into());
        scene.observe(&item, None);
        scene.advance(false, 0.);
        assert!(scene.ticking);
        for frame in 0..=116 {
            let p = frame as f32 / 144.;
            let pose = scene.pose(&item, 5., p, false);
            assert!((pose.x + (EYE_X - 0.5) * pose.w + 26.3475).abs() < 0.001);
            assert!((pose.y + (EYE_Y - 0.5) * pose.h + 32.7375).abs() < 0.001);
            assert_eq!(pose.rise, 1.);
        }
        assert!((scene.pose(&item, 5., 0.8, false).w - 1.22 * MARK).abs() < 0.001);
        assert_eq!(scene.pose(&item, 5., 0.5, true).w, MARK);
        scene.sample_at(std::time::Duration::from_millis(500));
        scene.advance(false, 0.);
        assert!(!scene.ticking);
    }

    #[test]
    fn onboarding_rests_after_the_last_child() {
        let mut step: Item = serde_json::from_value(serde_json::json!({
            "id": 2, "tag":"div", "attrs":{"class":"ob-step","welcomeDelay":"1"}, "children":[3,4,5,6,7,8]
        })).unwrap();
        let mut scene = Scene::new(&step, None);
        scene.id = 1;
        scene.phase = "Onboarding".into();
        scene.observe(&step, None);
        scene.sample_at(std::time::Duration::from_millis(750));
        scene.advance(false, 0.);
        assert!(scene.ticking);
        step.id = 9;
        step.attrs.remove("welcomeDelay");
        step.children.truncate(3);
        scene.observe(&step, None);
        assert!((scene.step_duration - 0.56).abs() < 0.001);
        scene.sample_at(std::time::Duration::from_millis(600));
        scene.advance(false, 0.);
        assert!(!scene.ticking);
    }

    #[test]
    fn full_cut_keeps_the_ear_and_hind_leg_open() {
        let pixels = rune::image::svg_rgba_cover(DOG.as_bytes(), 256).unwrap();
        let alpha = |x: usize, y: usize| pixels[4 * (y * 256 + x) + 3];
        assert_eq!(alpha(81, 70), 0, "eye");
        assert_eq!(alpha(129, 90), 255, "ear");
        assert_eq!(alpha(110, 90), 0, "gap around ear");
        assert_eq!(alpha(128, 198), 0, "hind leg");
    }
}
