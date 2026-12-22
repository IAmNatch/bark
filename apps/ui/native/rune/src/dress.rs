//! Paint and behaviour a recipe asks for by attribute, where a box, a fill and a font are not
//! enough. Every value comes from the recipe (`apps/ui/src/rune/*.ts`), which takes it from the
//! CSS rule for the same part, so nothing here names a class. A colour is a role, a literal or
//! a mix, as `Tree::tint` reads one.
//!
//! - `shadows`: a CSS `box-shadow` list, each `x y blur spread colour [inset]`, joined by `;`.
//! - `linear`: a `linear-gradient` over the fill: its angle in CSS degrees, then `colour stop` pairs.
//! - `lights`: radial lights joined by `;`, each `colour cx cy rx ry` (the centre as a share of
//!   the box, the radii in points) fading out at `lightsEnd` of its radius. They are drawn
//!   `lightsOutset` (`top right bottom left`) past the box and blurred by `lightsBlur` points.
//!   `lightsFall` is `offset strength` pairs, how a light fades along its radius where that
//!   is not a straight line: the shape a blur too wide for `lightsBlur` gives a disc.
//! - `fadeEdges`: `left top right bottom`, how far in from each side the part fades to nothing.
//! - `scrollFade`: `top bottom`, how far a scrolling part fades what has gone under its edges.
//! - `shimmer`: `colour from peak to seconds`, a light crossing the part at 100 degrees.
//! - `words`: JSON `[[text, strong]]`, set as one paragraph; `strong` is `weight colour`. A run
//!   whose second value is a part's id is a link among the words (`display: inline` on a
//!   button): strong, underlined, a Tab stop, and pressing it presses that part.
//! - `balance`: the room a text has, in points. It is set as narrow as takes no more lines
//!   than that room gives it (`text-wrap: balance`), and a single line is as wide as it is.
//! - `dot`: `colour size left top`, the bullet of a list item.
//! - `shift`: `x y`, the part drawn that far from its place, gliding there over `shiftMs`.
//! - `breathe`: `low seconds`, the part's opacity falling to `low` and back, `breatheDelay`
//!   seconds after it is drawn.
//! - `ripple`: seconds after it is drawn, the part grows by a third as it fades out, once.
//! - `bob`: a share of its height the part dips and comes back by, on Arc's update heart's arrow's
//!   curve: once as it is drawn, and while the pointer is on the `leans` part it is in.
//! - `tilt` (`main.rs`): degrees a part drawn anew is turned, settling upright on a spring.
//! - `hoverFill`, `pressFill`: the fill under the pointer and under a press, where it takes the
//!   place of the part's own (`:hover { background }`) and is not laid over it. `hoverFillEnd`
//!   is the foot of a fill that runs top to bottom, as `fillEnd` is of the part's own.
//! - `givesWay`: beside parts that shrink, this one gives up its room first (`flex-shrink: 1000`):
//!   it takes what the others leave, up to the width of its own words.
//! - `pressScale`, `focusRing` (`width offset colour`), `flexWrap`, `selectable`, `pop`.
use super::contract::{motion as m, rows as forms};
use std::cell::RefCell;
use super::{Item, Tree, paint, rows};
use rune::{
    Color, Curve, Easing, El, Link, LinkPaint, LoopSpec, ScrollFade, Sequence, Shadow, Span,
    TextStyle, col, rich, text::measure,
};

fn numbers<const N: usize>(value: &str) -> Option<[f32; N]> {
    let mut parts = value.split(' ').map(|v| v.parse::<f32>().ok());
    let all = std::array::from_fn(|_| parts.next().flatten());
    all.iter()
        .all(Option::is_some)
        .then(|| all.map(Option::unwrap_or_default))
}

/// How much of a part's opacity a breath may change from one frame to the next, on average: too little to
/// see it step.
const BREATH_STEP: f32 = 0.02;

/// `breathe`: from `low` to whole and back over `seconds`, easing at each end. It is stepped, at the pace
/// that keeps each step to `BREATH_STEP`, for every frame draws the whole window, and a download's
/// arrow breathes for as long as the download takes.
fn breathe(low: f32, seconds: f32, delay: f32) -> rune::Cycle {
    const STEPS: usize = 32;
    type Stops = &'static [(f32, f32)];
    thread_local! {
        /// The curve for each `low`, of which the styles name a handful: a cycle keeps its stops for good.
        static CURVES: RefCell<Vec<(f32, Stops)>> = const { RefCell::new(Vec::new()) };
    }
    let stops = CURVES.with_borrow_mut(|curves| {
        if let Some((_, stops)) = curves.iter().find(|(of, _)| *of == low) {
            return *stops;
        }
        let stops: Vec<(f32, f32)> = (0..=STEPS)
            .map(|step| {
                let at = step as f32 / STEPS as f32;
                let rise = if at < 0.5 { at * 2. } else { (1. - at) * 2. };
                (at, low + (1. - low) * Easing::EASE_IN_OUT.eval(rise))
            })
            .collect();
        let stops: Stops = Box::leak(stops.into_boxed_slice());
        curves.push((low, stops));
        stops
    });
    rune::Cycle {
        period: seconds,
        phase: delay / seconds,
        stops,
        still: 1.,
        fps: ((1. - low) / (seconds / 2.) / BREATH_STEP).clamp(10., 30.),
    }
}

/// One layer of a `box-shadow`: `x y blur spread colour`, then `inset` for an inner one.
fn shadow(tree: &Tree, layer: &str) -> Option<Shadow> {
    let mut parts = layer.split(' ');
    let mut number = || parts.next()?.parse::<f32>().ok();
    let (x, y, blur, spread) = (number()?, number()?, number()?, number()?);
    Some(Shadow {
        x,
        y,
        blur,
        spread,
        color: tree.tint(parts.next()?)?,
        inset: parts.next() == Some("inset"),
    })
}

/// A light's stops along its radius: `fall`'s `offset strength` pairs (at most the 16 a
/// gradient takes), or with none a straight fade to nothing at `end`.
fn falloff(color: Color, end: f32, fall: &[f32]) -> Vec<(f32, Color)> {
    if fall.len() < 4 {
        return vec![(0., color), (end, color.alpha(0.))];
    }
    fall.as_chunks::<2>()
        .0
        .iter()
        .take(16)
        .map(|pair| (pair[0], color.alpha(color.a * pair[1].clamp(0., 1.))))
        .collect()
}

/// `colour stop` pairs after the first `skip` words.
fn stops(tree: &Tree, value: &str, skip: usize) -> Vec<(f32, Color)> {
    let words: Vec<&str> = value.split(' ').skip(skip).collect();
    words
        .as_chunks::<2>()
        .0
        .iter()
        .filter_map(|pair| Some((pair[1].parse().ok()?, tree.tint(pair[0])?)))
        .collect()
}

// A CSS layout unit: a 64th of a point.
const UNIT: f32 = 1. / 64.;

/// `text-wrap: balance`: the narrowest width that sets `text` in as few lines as `room` does.
fn balanced(text: &str, spans: &[Span], font: TextStyle, room: f32) -> f32 {
    let (wide, _) = measure(text, spans, font, None);
    if wide <= room {
        return wide.ceil();
    }
    let (_, tall) = measure(text, spans, font, Some(room));
    // To a layout unit, as Chromium bisects: a whole point of slack is room for a short word
    // more on the first line, which then is not the line the web breaks.
    let (mut low, mut high) = (0., room);
    while high - low > UNIT {
        let mid = (low + high) / 2.;
        if measure(text, spans, font, Some(mid)).1 > tall + 0.5 {
            low = mid;
        } else {
            high = mid;
        }
    }
    (high / UNIT).ceil() * UNIT
}

/// What, laid over `from`, shows `to`: exact where `to` is more of the same colour.
fn over(from: Color, to: Color) -> Color {
    let same = (from.r, from.g, from.b) == (to.r, to.g, to.b);
    if same && to.a > from.a && from.a < 1. {
        to.alpha(1. - (1. - to.a) / (1. - from.a))
    } else {
        to
    }
}

impl Item {
    /// A crisp ring of shadow round a squircle (`box-shadow: 0 0 0 5px`) as a squircle `spread`
    /// larger, as the web draws it. Rune's shadows keep circular corners, which square off a
    /// squircle's halo and show as a box behind it.
    fn halo(&self, layer: &Shadow) -> Option<El> {
        let spread = layer.spread;
        let crisp = layer.x == 0. && layer.y == 0. && layer.blur == 0. && spread > 0. && !layer.inset;
        let radius = self.attrs.get("radius")?.parse::<f32>().ok()?;
        if !crisp || !self.corner()?.continuous {
            return None;
        }
        let edge = Some(-spread);
        let ring = col().pin(edge, edge, edge, edge).border(spread, layer.color);
        let ring = paint::Corner::of(radius + spread, None, false).on(ring);
        Some(ring.paint_order(-1).inert().a11y_hidden())
    }

    pub(super) fn dressed(&self, tree: &Tree, mut el: El, reduced: bool) -> El {
        let attr = |key: &str| self.attrs.get(key).map(String::as_str);
        let number = |key: &str| attr(key).and_then(|v| v.parse::<f32>().ok());
        // `orb`: a layer of the host's plays it over its place (`orb.rs`); where none does, its shadows do.
        let played = tree.plays_orbs && attr("orb").is_some();
        if let Some(layers) = attr("shadows").filter(|_| !played) {
            // CSS paints the first layer of the list on top, Rune the last one added.
            for (i, layer) in layers.rsplit(';').filter_map(|layer| shadow(tree, layer)).enumerate() {
                el = match self.halo(&layer) {
                    Some(ring) => el.child(ring.key(format!("halo-{i}"))),
                    None => el.box_shadow(layer),
                };
            }
        }
        if let Some(gradient) = attr("linear")
            && let Some(angle) = gradient.split(' ').next().and_then(|v| v.parse::<f32>().ok())
        {
            el = el.linear_gradient(angle.to_radians(), stops(tree, gradient, 1));
        }
        if let Some(lights) = attr("lights") {
            let [top, right, bottom, left] =
                attr("lightsOutset").and_then(numbers).unwrap_or([0.; 4]);
            let end = number("lightsEnd").unwrap_or(1.);
            let fall: Vec<f32> = attr("lightsFall")
                .into_iter()
                .flat_map(|v| v.split(' '))
                .filter_map(|v| v.parse().ok())
                .collect();
            let mut field = col()
                .key("lights")
                .pin(Some(-left), Some(-top), Some(-right), Some(-bottom))
                .blur(number("lightsBlur").unwrap_or(0.))
                .inert();
            for (i, light) in lights.split(';').enumerate() {
                let Some((color, place)) = light.split_once(' ') else {
                    continue;
                };
                let (Some(color), Some([cx, cy, rx, ry])) = (tree.tint(color), numbers(place))
                else {
                    continue;
                };
                field = field.child(
                    col()
                        .key(format!("light-{i}"))
                        .absolute(0., 0.)
                        .w_full()
                        .h_full()
                        .radial_gradient([cx, cy], [rx, ry], falloff(color, end, &fall)),
                );
            }
            el = el.child(field);
        }
        if let Some([left, top, right, bottom]) = attr("fadeEdges").and_then(numbers) {
            el = el.clip_fade_linear(left, top, right, bottom);
        }
        if let Some([top, bottom]) = attr("scrollFade").and_then(numbers) {
            el = el.scroll_fade(ScrollFade::feather(top).with_end(ScrollFade::feather(bottom)));
        }
        if let Some(light) = attr("shimmer")
            && !reduced
            && let Some((color, sweep)) = light.split_once(' ')
            && let (Some(color), Some([from, peak, to, seconds])) =
                (tree.tint(color), numbers(sweep))
        {
            // With motion reduced the light waits outside the part and never crosses it.
            el = el.child(
                col()
                    .key("shimmer")
                    .absolute(0., 0.)
                    .w_full()
                    .h_full()
                    .inert()
                    .a11y_hidden()
                    .linear_gradient(
                        100f32.to_radians(),
                        [(from, color.alpha(0.)), (peak, color), (to, color.alpha(0.))],
                    )
                    .looping(
                        LoopSpec::slide(f64::from(seconds), [-1., 0.], [1., 0.])
                            .easing(Easing::LINEAR),
                    ),
            );
        }
        // A paragraph with stronger words in it is one text, so it wraps as one.
        let cached_words = self
            .parsed
            .as_ref()
            .and_then(|parsed| parsed.words.as_deref());
        let fallback_words = if cached_words.is_none() {
            attr("words").and_then(super::parse_words)
        } else {
            None
        };
        if let Some(words) = cached_words.or(fallback_words.as_deref()) {
            let strong = attr("strong").and_then(|v| v.split_once(' '));
            let weight = strong.and_then(|(weight, _)| weight.parse::<f32>().ok());
            let ink = strong.and_then(|(_, color)| tree.tint(color));
            let mut content = String::new();
            let mut spans = Vec::new();
            let mut links = Vec::new();
            for (word, link, bold) in words {
                let start = content.len();
                content.push_str(word);
                if link.is_some() || *bold {
                    let mut span = Span::new(start, content.len()).weight(weight.unwrap_or(600.));
                    span.color = ink;
                    if link.is_some() {
                        span.underline = ink.or(Some(Color::BLACK));
                    }
                    spans.push(span);
                }
                if let Some(id) = *link {
                    links.push((start..content.len(), id));
                }
            }
            let room = number("balance").map(|room| balanced(&content, &spans, paint::font(self), room));
            let mut paragraph = super::fields::breaks(self, rich(content, spans)).key("words");
            let linked = !links.is_empty();
            for (range, id) in links {
                // The keyboard's ring goes round the link's own words, as `:focus-visible` does.
                let ring = ink.unwrap_or(Color::BLACK).alpha(0.7);
                // What the part it presses says of itself (`title`) is the link's own tip.
                let tip = (tree.nodes.get(&id))
                    .and_then(|part| part.attrs.get("title"))
                    .cloned();
                paragraph = paragraph.link(
                    Link::new(range, id.to_string())
                        .role("button")
                        .help(tip.unwrap_or_default())
                        .focused(LinkPaint::new().bg(Color::TRANSPARENT).ring(ring, 2.)),
                );
            }
            if linked {
                paragraph = paragraph.on_link(|tree: &mut Tree, id, tx| {
                    if let Ok(id) = id.parse() {
                        tree.activate(id);
                    }
                    tx.live_only()
                });
            }
            paragraph = match room {
                Some(width) => paragraph.w(width),
                None => paragraph.w_full(),
            };
            let mut paragraph = paragraph
                .font(paint::font(self))
                .color(attr("color").and_then(|v| tree.tint(v)).unwrap_or(Color::BLACK));
            if attr("selectable").is_some() {
                paragraph = paragraph.selectable(true);
            }
            el = el.child(paragraph);
        } else if let Some(text) = &self.text {
            if attr("selectable").is_some() {
                el = el.selectable(true);
            }
            if let Some(room) = number("balance") {
                el = el.w(balanced(text, &[], paint::font(self), room));
            }
        }
        if let Some((color, place)) = attr("dot").and_then(|v| v.split_once(' '))
            && let (Some(color), Some([size, left, top])) = (tree.tint(color), numbers(place))
        {
            el = el.child(
                col()
                    .key("dot")
                    .absolute(left, top)
                    .w(size)
                    .h(size)
                    .radius(size / 2.)
                    .fill(color)
                    .inert(),
            );
        }
        if let Some([x, y]) = attr("shift").and_then(numbers) {
            el = el.offset(x, y);
            if !reduced && let Some(ms) = number("shiftMs") {
                // It glides inside a sheet too, whose other changes land at once.
                el = el
                    .offset_motion(Curve::tween(ms / 1000., m::EASE_OUT))
                    .animated_changes();
            }
        }
        if !reduced && !played && let Some([low, seconds]) = attr("breathe").and_then(numbers) {
            // `breatheDelay`: seconds before it starts, so parts that breathe alike take turns.
            let delay = number("breatheDelay").unwrap_or(0.);
            el = el.cycle(breathe(low, seconds, delay));
        }
        // `bob`: the part slides down that share of its height and back on Arc's heart's arrow's
        // curve (`BOB`), a quarter second after it is drawn and while the pointer is on its card.
        // Taken away, it eases home from wherever it got.
        if !reduced
            && let Some(travel) = number("bob")
            && tree.bobbing(self.id)
        {
            let round = LoopSpec::slide(m::BOB_DURATION, [0., 0.], [0., travel]).easing(Easing::Piecewise(m::BOB));
            el = el.looping(LoopSpec { delay: m::BOB_DELAY, ..round });
        }
        // `ripple`: seconds after it is drawn, the part grows and fades out once (`RIPPLE`).
        if !reduced && let Some(delay) = number("ripple") {
            el = el.sequence(Sequence::new(m::RIPPLE).delay(f64::from(delay)));
        }
        if !reduced && attr("pop").is_some() {
            el = el.sequence(Sequence::new(m::POP));
        }
        if !reduced && let Some(scale) = number("pressScale") {
            el = el.press_scale(scale);
        }
        if let Some(ring) = rows::attr::<f32, 2>(forms::FOCUS_RING, attr("focusRing"))
            && let Some(color) = ring.words.first().and_then(|v| tree.tint(v))
        {
            let [width, offset] = ring.all();
            el = el.focus_ring(width, offset, color);
        }
        if let Some(hovered) = attr("hoverFill").and_then(|v| tree.tint(v)) {
            // The two fills lie under the part's content and trade places with the pointer.
            let tint = |key: &str| attr(key).and_then(|v| tree.tint(v));
            let rest = tint("fill");
            let layer = |key: &'static str, fill: Color, foot: Option<Color>, away: f32, under: f32| {
                let mut layer = col()
                    .key(key)
                    .pin(Some(0.), Some(0.), Some(0.), Some(0.))
                    .inert()
                    .paint_order(-1)
                    .group_opacity(away, under);
                layer = match foot {
                    Some(foot) => layer.gradient(fill, foot),
                    None => layer.fill(fill),
                };
                match self.corner() {
                    Some(corner) => corner.on(layer),
                    None => layer,
                }
            };
            // Its own fill is in the layers. What it casts still stays outside its box.
            let own = if self.casts() { paint::CLEAR } else { Color::TRANSPARENT };
            el = super::pseudo::pointer_group(el.fill(own), None);
            if let Some(rest) = rest {
                el = el.child(layer("fill", rest, tint("fillEnd"), 1., 0.));
            }
            el = el.child(layer("fill-hover", hovered, tint("hoverFillEnd"), 0., 1.));
            if let Some(pressed) = attr("pressFill").and_then(|v| tree.tint(v)) {
                el = el.press(over(hovered, pressed));
            }
        }
        if attr("givesWay").is_some() {
            let words = self.children.iter().filter_map(|id| tree.nodes.get(id));
            let wide: f32 = words
                .filter_map(|word| Some(measure(word.text.as_deref()?, &[], paint::font(word), None).0))
                .sum();
            el = el.grow(1.).min_w(0.).max_w(wide.ceil());
        }
        if attr("flexWrap").is_some() {
            el = el.flex_wrap();
        }
        el
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tree() -> Tree {
        let mut tree = Tree::default();
        tree.palette.insert("tile".into(), "#5c2c1412".into());
        tree
    }

    #[test]
    fn a_breath_eases_between_its_ends_and_steps_too_little_to_see() {
        // The agent's orb where no layer plays it, the update card's stars and a download's arrow.
        for (low, seconds) in [(0.72, 2.4), (0.55, 1.6), (0.35, 1.6)] {
            let breath = breathe(low, seconds, 0.);
            let at = |t: f32| breath.sample(f64::from(t));
            assert!((at(0.) - low).abs() < 1e-3 && (at(seconds / 2.) - 1.).abs() < 1e-3);
            assert!(breath.fps <= 30., "{} a second", breath.fps);
            let frame = 1. / breath.fps;
            let widest = (0..(seconds * breath.fps) as usize)
                .map(|n| (at((n + 1) as f32 * frame) - at(n as f32 * frame)).abs())
                .fold(0., f32::max);
            assert!(widest < 0.06, "a step of {widest}");
        }
        assert!(breathe(0.72, 2.4, 0.).fps < 12.);
        // One that starts later is as far behind.
        let (first, later) = (breathe(0.55, 1.6, 0.), breathe(0.55, 1.6, 0.4));
        assert!((first.sample(0.3) - later.sample(0.7)).abs() < 1e-3);
    }

    #[test]
    fn a_squircles_halo_is_a_squircle_and_a_circles_stays_a_shadow() {
        let item = |attrs: serde_json::Value| {
            serde_json::from_value::<Item>(serde_json::json!({"id":1,"tag":"div","children":[],"attrs":attrs}))
                .unwrap()
        };
        let halo = shadow(&tree(), "0 0 0 5 #3478f629").unwrap();
        // `.favorite.active .favorite-select`: 44 tall, `border-radius: 12px` under the root's squircle.
        let tile = item(serde_json::json!({"radius":"12","height":"44"}));
        assert!(tile.halo(&halo).is_some());
        // A blurred or offset shadow is still Rune's, as is a halo round a circle or a `round` part.
        assert!(tile.halo(&shadow(&tree(), "0 4 12 -2 #00000020").unwrap()).is_none());
        assert!(item(serde_json::json!({"radius":"22","height":"44"})).halo(&halo).is_none());
        assert!(item(serde_json::json!({"radius":"12","corners":"round"})).halo(&halo).is_none());
    }

    #[test]
    fn a_link_among_a_paragraphs_words_presses_its_own_part() {
        use super::super::{Patch, view};
        use rune::{Env, Key, KeyEvent, Mods, Runtime};
        let node = |value: serde_json::Value| serde_json::from_value::<Item>(value).unwrap();
        let mut tree = Tree::default();
        tree.apply(Patch {
            put: vec![
                node(serde_json::json!({"id":0,"tag":"root","attrs":{},"children":[1]})),
                node(serde_json::json!({"id":1,"tag":"span","children":[2,3],"attrs":{
                    "width":"300","size":"13","color":"#000000","strong":"600 #000000",
                    "words":"[[\"Read \",false],[\"the policy\",3]]"}})),
                node(serde_json::json!({"id":2,"tag":"text","text":"Read ","children":[],"attrs":{}})),
                node(serde_json::json!({"id":3,"tag":"button","children":[],
                    "attrs":{"events":"click keydown","title":"https://example.org"}})),
            ],
            drop: vec![],
        });
        let mut rt = Runtime::new(tree, view, (320., 240.), Env::new(false, 2.));
        rt.frame(1. / 60.);
        let sent = |rt: &mut Runtime<Tree>| std::mem::take(&mut *rt.state.sent.borrow_mut());
        // Its plain words take no press, its link does.
        for (x, pressed) in [(10., false), (60., true)] {
            rt.pointer_move(x, 8.);
            rt.pointer_down(x, 8.);
            rt.frame(1. / 60.);
            rt.pointer_up(x, 8.);
            rt.frame(1. / 60.);
            assert_eq!(sent(&mut rt), if pressed { vec!["click 3"] } else { vec![] });
        }
        // It is a Tab stop, and Return presses it as it does a button.
        let key = |key| KeyEvent { key, mods: Mods::default() };
        rt.key(key(Key::Tab));
        rt.frame(1. / 60.);
        rt.key(key(Key::Enter));
        rt.frame(1. / 60.);
        assert_eq!(sent(&mut rt), ["click 3"]);
    }

    #[test]
    fn a_light_fades_along_the_curve_it_is_given() {
        let ink = Color::WHITE.alpha(0.5);
        // With no curve it runs straight to nothing where it ends.
        let plain = falloff(ink, 0.7, &[]);
        assert_eq!(plain.len(), 2);
        assert_eq!((plain[1].0, plain[1].1.a), (0.7, 0.));
        let curved = falloff(ink, 1., &[0., 1., 0.5, 0.6, 1., 0.]);
        let shape: Vec<(f32, f32)> = curved.iter().map(|(at, color)| (*at, color.a)).collect();
        assert_eq!(shape, [(0., 0.5), (0.5, 0.3), (1., 0.)]);
    }

    #[test]
    fn a_shadow_layer_is_read_as_css_writes_it() {
        let tree = tree();
        let drop = shadow(&tree, "0 1 2 0 #421e0c12").unwrap();
        assert_eq!((drop.x, drop.y, drop.blur, drop.spread), (0., 1., 2., 0.));
        assert!(!drop.inset);
        let rim = shadow(&tree, "0 0 0 0.5 tile inset").unwrap();
        assert!(rim.inset && rim.spread == 0.5);
        assert_eq!(rim.color, tree.tint("tile").unwrap());
        // A layer that names no colour, or too few lengths, draws nothing.
        assert!(shadow(&tree, "0 1 2 0").is_none());
        assert!(shadow(&tree, "0 1 #000000").is_none());
        assert!(shadow(&tree, "0 1 2 0 ink-missing").is_none());
    }

    #[test]
    fn gradient_stops_follow_the_angle() {
        let tree = tree();
        let read = stops(&tree, "100 #ff000080 0 tile 0.5 #00000000 0.82", 1);
        assert_eq!(read.len(), 3);
        assert_eq!(read[1], (0.5, tree.tint("tile").unwrap()));
        assert_eq!(read[2].0, 0.82);
        // A stop whose colour is unknown is left out, not drawn black.
        assert_eq!(stops(&tree, "90 nothing 0 #ffffff 1", 1).len(), 1);
    }

    #[test]
    fn balanced_text_is_as_narrow_as_keeps_its_lines() {
        let font = TextStyle::new(14., 450.).lh(20.3);
        let text = "Bark looked for a sidebar and did not find one. Open Bark there to bring it over.";
        let (wide, line) = measure(text, &[], font, None);
        let room = wide * 0.6;
        let width = balanced(text, &[], font, room);
        assert!(width < room - 20., "{width} of {room}");
        assert_eq!(measure(text, &[], font, Some(width)).1, measure(text, &[], font, Some(room)).1);
        assert!(measure(text, &[], font, Some(width)).1 > line);
        // No wider than it has to be: a tenth of a point less and it takes a line more, so no
        // word the web keeps for the second line has room on the first.
        let narrower = measure(text, &[], font, Some(width - 0.1)).1;
        assert!(narrower > measure(text, &[], font, Some(width)).1);
        // One line keeps its own width and is never squeezed into two.
        assert_eq!(balanced(text, &[], font, wide + 80.), wide.ceil());
    }

    #[test]
    fn a_press_fill_is_what_turns_the_hover_fill_into_it() {
        let white = |alpha: f32| Color::WHITE.alpha(alpha);
        // 38% of white with this over it is 54% of white.
        let laid = over(white(0.38), white(0.54));
        assert!((1. - (1. - 0.38) * (1. - laid.a) - 0.54).abs() < 1e-6);
        // Another colour, or less of the same one, cannot be reached and is laid over as it is.
        assert_eq!(over(white(0.54), white(0.38)), white(0.38));
        assert_eq!(over(Color::BLACK.alpha(0.1), white(0.5)), white(0.5));
    }

    #[test]
    fn numbers_need_every_value() {
        assert_eq!(numbers::<2>("10 18"), Some([10., 18.]));
        assert_eq!(numbers::<4>("0 0 0 240"), Some([0., 0., 0., 240.]));
        assert_eq!(numbers::<3>("10 18"), None);
        assert_eq!(numbers::<2>("10 wide"), None);
    }
}
