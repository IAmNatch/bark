// The overlay owns a monotonic presentation clock. State publications and resizes
// can change the scene, but only a new phase or keyed step starts a new track.
use super::contract::cls;
use super::{DrawEnv, Id, Item, TILE, Tree, paint};
use rune::{
    Anim, Color, Curve, Easing, El, ImageCache, LoopSpec, Pixels, Shadow, Spring,
    TextStyle, col, color::hex, text,
};
use rune::time::Instant;

const MARK: f32 = 144.;
const EYE_X: f32 = 20.29 / 64.;
const EYE_Y: f32 = 17.45 / 64.;
const EYE_R: f32 = 2.21 / 64.;
const RISE: f32 = 0.46;
const STAGGER: f32 = 0.05;
// `.ob-dots` waits for the mark to step up, then fades in. It fades out as the mark steps back.
const DOTS_WAIT: f32 = 0.3;
const DOTS_IN: f32 = 0.4;
const DOTS_OUT: f32 = 0.16;
// How long `Intro.swift` fades the cover for when motion is reduced.
const FADE: f32 = 0.3;
const DOG: &str = include_str!("../../../../../assets/brand/mark-color.svg");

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
// CSS `ease-out`, which the plain fades run on.
fn fade(t: f32) -> f32 {
    bezier(t, 0., 0., 0.58, 1.)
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
    size: [f32; 2],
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
    // A fixture has no system setting to read.
    pub reduced: bool,
    // Reduce Motion as the last frame knew it.
    calm: bool,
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
            size: [0.; 2],
            first_beat: num(item, "dot"),
            start: now,
            phase_at: now,
            step: 0,
            step_at: now,
            step_delay: 0.,
            step_duration: 0.,
            leaving: false,
            art: Art::new(cache, item.class(cls::DARK)),
            ticking: true,
            ready: false,
            reduced: false,
            calm: false,
        }
    }
    pub fn observe(&mut self, item: &Item, cache: Option<&ImageCache>) {
        if item.id == self.id {
            self.size = [num(item, "width"), num(item, "height")];
            self.reveal_radius = 0.8 * self.size[0].max(self.size[1]);
            let Some(phase) = item.attrs.get("phase") else {
                return;
            };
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
            if self.art.dark != item.class(cls::DARK) {
                self.art = Art::new(cache, !self.art.dark);
            }
        }
        if item.class(cls::OB_STEP) {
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
        if item.class(cls::OB) && self.leaving != item.class(cls::LEAVING) {
            self.leaving = item.class(cls::LEAVING);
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
    //
    // It is still again once the clear middle of the mask has passed the farthest corner of
    // the enlarged mark, and all through the fade that stands in for the reveal. Core
    // Animation finishes either alone, and Rune wakes once to take the cover away.
    pub fn idle_delay(&self) -> Option<f64> {
        if self.phase == "Opening" {
            return self.clears_in().map(f64::from);
        }
        let delay = self.first_beat - self.elapsed(self.start) - 0.1;
        (self.phase == "Building" && delay > 0.).then_some(f64::from(delay))
    }
    // How long the cover has left once nothing on it moves, if it is that far along.
    fn clears_in(&self) -> Option<f32> {
        let p = self.elapsed(self.phase_at);
        if self.opened(p, self.calm) {
            return None;
        }
        if self.calm || self.reveal_length <= 0. {
            return Some(FADE - p);
        }
        if self.clear(p) < MARK * 1.22 {
            return None;
        }
        let (mut still, mut gone) = (p, self.reveal_length);
        for _ in 0..12 {
            let mid = (still + gone) / 2.;
            if self.opened(mid, false) {
                gone = mid
            } else {
                still = mid
            }
        }
        Some(gone - p)
    }
    pub fn advance(&mut self, reduced: bool, lead: f32) {
        let reduced = reduced || self.reduced;
        self.calm = reduced;
        // Sample every track once at the expected presentation time. Uneven
        // main-queue wakeups must not change the spacing between poses.
        self.frame_at = Instant::now() + std::time::Duration::from_secs_f32(lead.clamp(0., 0.05));
        let duration = match self.phase.as_str() {
            "Building" if reduced => self.first_beat + 0.4,
            "Building" => self.build_duration,
            "Onboarding" => DOTS_WAIT + DOTS_IN,
            "Returning" => 0.48,
            // Until the frame after the window is clear, which draws nothing: whenever the
            // mask comes off after that, there is no cover under it to show for a frame.
            // `idle_delay` rests most of the way there.
            "Opening" if !self.opened(self.elapsed(self.phase_at), reduced) => f32::INFINITY,
            _ => 0.,
        };
        let entering = self.phase == "Onboarding"
            && self.step > 0
            && self.elapsed(self.step_at) < if reduced { 0.2 } else { self.step_duration };
        let leaving = self.leaving && self.elapsed(self.leave_at) < 0.15;
        self.ticking = self.elapsed(self.phase_at) < duration
            || (if self.leaving { leaving } else { entering });
    }
    // Whether the opening has left none of the cover in the window: the clear middle of the
    // mask has passed the corner farthest from the eye (`reveal` in `Intro.swift`), or the
    // fade that stands in for it has run out.
    fn opened(&self, p: f32, reduced: bool) -> bool {
        if reduced || self.reveal_length <= 0. {
            return p >= FADE;
        }
        let [w, h] = self.size;
        let corner = (w / 2. + MARK * (0.5 - EYE_X)).hypot(h / 2. + MARK * (0.5 - EYE_Y));
        p >= self.reveal_length || self.clear(p) >= corner
    }
    // The radius of the mask's clear middle, which starts as the eye.
    fn clear(&self, p: f32) -> f32 {
        let hole = MARK * EYE_R;
        hole + (self.reveal_radius - hole) * bezier(p / self.reveal_length, 0.7, 0., 0.25, 1.)
    }
    fn elapsed(&self, at: Instant) -> f32 {
        self.frame_at.saturating_duration_since(at).as_secs_f32()
    }
    // What the `.ob-*` parts draw beyond a box, a fill and a font: the paper's
    // own shadows, rings and washes, and how each thing on a step comes and goes.
    pub fn dress(&self, item: &Item, mut el: El, reduced: bool) -> El {
        let Some(welcome) = item.attrs.get("welcome") else {
            return el;
        };
        let reduced = reduced || self.reduced;
        let dark = welcome == "dark";
        let attr = |k: &str| item.attrs.get(k).map(String::as_str);
        let tint = |k: &str| attr(k).and_then(hex);
        let ink = hex(ink(dark)).unwrap();
        // `.ob :focus-visible`.
        let ring = ink.alpha(0.7);
        let drop = |y: f32, blur: f32, alpha: f32| Shadow {
            y,
            blur,
            color: Color::BLACK.alpha(alpha),
            ..Shadow::default()
        };
        let inset = |y: f32, spread: f32, color: Color| Shadow {
            y,
            spread,
            color,
            inset: true,
            ..Shadow::default()
        };
        let slides = if reduced {
            Anim::INSTANT
        } else {
            Curve::tween(0.32, Easing::cubic(0.32, 0.72, 0., 1.)).into()
        };
        if item.class(cls::OB) {
            // The step takes the keyboard so Tab starts from it. It shows no ring for that.
            el = el.no_focus_ring();
        }
        if item.class(cls::OB_PART) {
            el = el
                .box_shadow(drop(1., 2., 0.05))
                .focus_ring(2., -2., ring)
                .press_scale(0.985)
                .checked(attr("checked") == Some("1"));
            if item.class(cls::OB_PART_USAGE) {
                el = el.role("switch");
            }
            // While its things are brought over, a row is only a line of the list.
            if attr("still").is_some() {
                el = el.inert();
            }
        }
        if let Some((start, end)) = attr("wash").and_then(|v| v.split_once(' '))
            && let (Some(start), Some(end)) = (hex(start), hex(end))
        {
            el = el
                .linear_gradient(150f32.to_radians(), [(0., start), (1., end)])
                .box_shadow(inset(1., 0., Color::WHITE.alpha(0.28)))
                .box_shadow(inset(0., 0.5, Color::BLACK.alpha(0.12)));
        }
        if let Some(light) = tint("shimmer") {
            el = el.clip_rounded(num(item, "radius"));
            // With motion reduced the light waits outside the bone and never crosses it.
            if !reduced {
                el = el.child(
                    col()
                        .absolute(0., 0.)
                        .w_full()
                        .h_full()
                        .inert()
                        .linear_gradient(
                            100f32.to_radians(),
                            [(0.3, light.alpha(0.)), (0.5, light), (0.7, light.alpha(0.))],
                        )
                        .looping(LoopSpec::slide(1.1, [-1., 0.], [1., 0.]).easing(Easing::LINEAR)),
                );
            }
        }
        if item.class(cls::OB_BAR) {
            el = el
                .role("progressbar")
                .label(attr("label").unwrap_or_default());
        }
        if let Some(part) = attr("fraction").and_then(|v| v.parse::<f32>().ok()) {
            el = el.w_frac(part.clamp(0., 1.)).h_full();
            if !reduced {
                el = el.animate_layout().motion(Spring::new(0.42, 0.));
            }
        }
        if let Some(dot) = tint("bullet") {
            // Where a browser hangs a disc: two thirds of the letters' height out from the
            // words, half that across, in the middle of the first line.
            let font = paint::font(item);
            let out = font.size * 0.64;
            let across = out / 2.;
            el = el.child(
                col()
                    .absolute(-out - 2., (font.line_px() - across) / 2.)
                    .w(across)
                    .h(across)
                    .radius(across / 2.)
                    .fill(dot)
                    .inert(),
            );
        }
        if item.class(cls::OB_BUTTON) {
            el = el.focus_ring(2., 2., ring);
            if attr("disabled").is_none() {
                el = el.press_scale(0.97);
                if item.class(cls::PRIMARY) {
                    el = el
                        .box_shadow(drop(1., 2., 0.14))
                        .box_shadow(drop(6., 16., 0.14));
                }
            }
        }
        if item.class(cls::OB_WINDOW) {
            el = preview(el, item)
                .box_shadow(Shadow {
                    spread: 0.5,
                    ..drop(0., 0., 0.2)
                })
                .box_shadow(drop(2., 4., 0.06))
                .box_shadow(drop(18., 44., 0.2));
        }
        if item.class(cls::OB_SWATCH) {
            // The web draws the ring of the chosen theme and the keyboard's in one place, so
            // the chosen one cannot show that it has the keyboard. Here the chosen theme's ring
            // is a part of its own, two points out and two wide, and the keyboard's goes round it.
            let picked = tint("picked");
            if let Some(line) = picked {
                let side = num(item, "width") + 2. * 4.;
                el = el.child(
                    col()
                        .absolute(-4., -4.)
                        .w(side)
                        .h(side)
                        .radius(side / 2.)
                        .border(2., line)
                        .inert(),
                );
            }
            el = el
                .focus_ring(2., if picked.is_some() { 5. } else { 2. }, ring)
                .press_scale(0.94);
        }
        if let Some(x) = attr("slide").and_then(|v| v.parse::<f32>().ok()) {
            el = el.offset(x, 0.).offset_motion(slides);
        }
        if item.class(cls::OB_DOTS) {
            let p = self.elapsed(self.phase_at);
            el = el.opacity(match self.phase.as_str() {
                "Onboarding" => fade((p - DOTS_WAIT) / DOTS_IN),
                "Returning" => 1. - fade(p / DOTS_OUT),
                _ => 1.,
            });
        }
        let t = self.elapsed(self.step_at);
        if self.leaving && item.class(cls::OB) {
            let v = fade(self.elapsed(self.leave_at) / 0.15);
            return el
                .inert()
                .opacity(1. - v)
                .offset(0., if reduced { 0. } else { -8. * v });
        }
        if item.attrs.contains_key("stagger") {
            // With motion reduced everything on a step fades in at once.
            let v = if reduced {
                fade(t / 0.2)
            } else {
                ease((t - self.step_delay - num(item, "stagger") * STAGGER) / RISE)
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
        // From the first step on the dog is whole, however much of its build was skipped.
        // Opened with no steps to come, the build plays on under the opening.
        let settled = item.class(cls::SETTLED);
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
            // It fades from what it had come to: skipped before its beat, it never shows.
            let was = t - p;
            let shown = if reduced {
                bezier((was - num(item, "dot")) / 0.4, 0., 0., 0.58, 1.)
            } else {
                ease((was - num(item, "wordmark")) / 0.7)
            };
            shown * (1. - bezier(p / 0.24, 0.25, 0.1, 0.25, 1.))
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
        let reduced = env.reduced_motion || self.reduced;
        if self.phase == "Opening" && self.opened(p, reduced) {
            return col().key(id.to_string()).w_full().h_full().inert();
        }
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
            if tree.nodes[key].class(cls::OB_LAYER) {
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

// `.ob-window`: the browser in small, in the theme the item carries the roles of. Its sidebar
// has the field, Favorites and rows down the left, and the page it frames is on the right.
fn preview(mut el: El, item: &Item) -> El {
    let role = |name: &str| item.attrs.get(name).and_then(|v| hex(v));
    let dark = item.attrs.get("scheme").is_some_and(|s| s == "dark");
    let text = role("ink-text").unwrap_or(Color::BLACK);
    let hover = role("ink-hover").unwrap_or(Color::WHITE.alpha(0.38));
    let block = |x: f32, y: f32, w: f32, h: f32, r: f32, fill: Color| {
        paint::Corner::of(r, Some(w.min(h)), false)
            .on(col().absolute(x, y).w(w).h(h))
            .fill(fill)
            .inert()
    };
    // The window's padding, then the sidebar's.
    let (left, top, side) = (6. + 4., 6. + 4., 80. - 4. - 8.);
    for i in 0..3 {
        // The window's three buttons, as dots of the theme's text.
        el = el.child(block(
            left + 0.4 + 10. * i as f32,
            top + 0.4,
            5.2,
            5.2,
            2.6,
            text.alpha(text.a * 0.3),
        ));
    }
    let mut y = top + 6. + 4. + 5.;
    el = el.child(block(
        left,
        y,
        side,
        13.,
        5.,
        role("ink-field").unwrap_or(hover),
    ));
    y += 13. + 5.;
    let tile = (side - 2. * 4.) / 3.;
    for i in 0..3 {
        el = el.child(block(
            left + (tile + 4.) * i as f32,
            y,
            tile,
            16.,
            5.,
            hover,
        ));
    }
    y += 16. + 3. + 5.;
    for i in 0..3 {
        let mut row = block(
            left,
            y,
            if i == 2 { side * 0.64 } else { side },
            11.,
            4.,
            hover,
        );
        if i == 1 {
            let card = row.fill(role("ink-card").unwrap_or(hover));
            row = paint::elevate(card, "card", dark, &|_| None);
        }
        el = el.child(row);
        y += 11. + 5.;
    }
    let line = if dark {
        Color::WHITE.alpha(0.12)
    } else {
        Color::BLACK.alpha(0.09)
    };
    let width = 272. - 6. - 80. - 6.;
    let inner = width - 2. * 16.;
    let accent = role("ink-accent").unwrap_or(text);
    el.child(
        block(
            6. + 80.,
            6.,
            width,
            156. - 2. * 6.,
            8.,
            hex(if dark { "#1d1d1f" } else { "#ffffff" }).unwrap(),
        )
        .box_shadow(Shadow {
            spread: 0.5,
            color: Color::BLACK.alpha(0.12),
            ..Shadow::default()
        })
        .box_shadow(Shadow {
            y: 1.,
            blur: 3.,
            color: Color::BLACK.alpha(0.1),
            ..Shadow::default()
        })
        .child(block(
            16.,
            18.,
            inner * 0.48,
            9.,
            4.,
            accent.alpha(accent.a * 0.85),
        ))
        .child(block(16., 18. + 9. + 5. + 7., inner * 0.82, 6., 3., line))
        .child(block(
            16.,
            18. + 9. + 5. + 7. + 6. + 7.,
            inner * 0.58,
            6.,
            3.,
            line,
        )),
    )
}

// Snapshots and hit tests consume complete patch logs in one turn. Sample the
// requested instant without sleeping or depending on shader compilation time:
// `build` seconds after the first frame of the build, `phase` into the phase.
impl Scene {
    // The offscreen tools' alone (`--fixture`, `--stream`), and the tests'.
    #[cfg_attr(not(feature = "offscreen"), allow(dead_code))]
    pub fn sample_at(&mut self, build: f32, phase: f32) {
        let now = Instant::now();
        let ago = |seconds: f32| {
            now.checked_sub(std::time::Duration::from_secs_f32(seconds.clamp(0., 10.)))
                .unwrap_or(now)
        };
        self.frame_at = now;
        self.start = ago(build);
        self.phase_at = ago(phase);
        // A step comes in with the steps and is long gone by the time the mark steps back.
        self.step_at = if self.phase == "Onboarding" {
            self.phase_at
        } else {
            self.start
        };
        self.leave_at = self.step_at;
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
            key: String::new(),
            parsed: None,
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
        scene.sample_at(0.8, 0.8);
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
        // It draws every frame while any of the mark is still under the mask.
        scene.sample_at(5., 0.2);
        scene.advance(false, 0.);
        assert!(scene.ticking && scene.idle_delay().is_none());
        // Once the mask has passed the mark it rests, and wakes as the window clears.
        scene.sample_at(5., 0.4);
        scene.advance(false, 0.);
        let rest = scene.idle_delay().unwrap() as f32;
        assert!(
            scene.ticking
                && !scene.opened(0.399 + rest, false)
                && scene.opened(0.401 + rest, false)
        );
        scene.sample_at(5., 0.401 + rest);
        scene.advance(false, 0.);
        assert!(!scene.ticking && scene.idle_delay().is_none());
        // The fade that stands in for the reveal is shorter, and still from its start.
        assert!(!scene.opened(0.25, true) && scene.opened(0.3, true));
        scene.sample_at(5., 0.1);
        scene.advance(true, 0.);
        assert!(scene.ticking && (scene.idle_delay().unwrap() - 0.2).abs() < 0.001);
        scene.sample_at(5., 0.35);
        scene.advance(true, 0.);
        assert!(!scene.ticking && scene.idle_delay().is_none());
    }

    #[test]
    fn a_skipped_build_never_pops() {
        let mut item: Item = serde_json::from_value(serde_json::json!({
            "id": 1, "tag": "div", "children": [],
            "attrs": {
                "class": "intro replay opening", "phase": "Building", "dot": "0.3", "eye": "0.72",
                "ear": "1.15", "bloom": "1.57", "wordmark": "1.9", "lift": "196", "reveal": "2.6",
                "revealLength": "0.8", "width": "1440", "height": "900"
            }
        }))
        .unwrap();
        let mut scene = Scene::new(&item, None);
        scene.observe(&item, None);
        let building = scene.pose(&item, 0.4, 0.4, false);
        // A replay opened a tenth of a second after its first beat: the dot goes on growing
        // under the opening, with no dog, colour or name before their beats.
        scene.phase = "Opening".into();
        let opening = scene.pose(&item, 0.4, 0., false);
        assert_eq!(
            (opening.w, opening.whole, opening.name),
            (building.w, 0., 0.)
        );
        assert_eq!((opening.body, opening.bloom), (1., 0.));
        let later = scene.pose(&item, 0.5, 0.1, false);
        assert!(later.w > opening.w && later.whole == 0.);
        // Skipped into the steps, the dog is whole at once. The name was not there to fade.
        item.attrs
            .insert("class".into(), "intro settled onboarding".into());
        scene.phase = "Onboarding".into();
        let stepping = scene.pose(&item, 0.4, 0., false);
        assert_eq!((stepping.whole, stepping.body, stepping.name), (1., 0., 0.));
        assert_eq!(scene.pose(&item, 0.5, 0.1, false).name, 0.);
        // After the whole build it fades from full.
        assert_eq!(scene.pose(&item, 3., 0., false).name, 1.);
        assert!(scene.pose(&item, 3.12, 0.12, false).name < 0.6);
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
        scene.sample_at(0.75, 0.75);
        scene.advance(false, 0.);
        assert!(scene.ticking);
        step.id = 9;
        step.attrs.remove("welcomeDelay");
        step.children.truncate(3);
        scene.observe(&step, None);
        assert!((scene.step_duration - 0.56).abs() < 0.001);
        // The step has settled, but the dots at the window's foot are still fading in.
        scene.sample_at(0.6, 0.6);
        scene.advance(false, 0.);
        assert!(scene.ticking);
        scene.sample_at(0.75, 0.75);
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
