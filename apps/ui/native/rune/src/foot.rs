//! What the sidebar's foot and the page's own parts ask for by attribute, where a box is not
//! enough. Every value comes from the recipes (`apps/ui/src/rune/Foot.ts`, `Page.ts`), which
//! take it from the CSS rule for the same part, so nothing here names a class.
//!
//! - `pile`: `card peek gap`. The part's children lie on one another at its foot, each `card`
//!   high: the first in front, the next two showing `peek` of their top edge, the rest out of
//!   sight. While the pointer is on the pile they fan out upward, `gap` apart. `pileFill` is
//!   `top under`, a card's colour and the solid one it lies on; a card behind fades into it by
//!   `pileFade` for each card in front. `pileLift` is `y blur colour`, the shadow of a fanned card.
//! - `room`: the width a row of equal children has. They are centred while they fit and scroll
//!   once they do not. `offCentre` is how much wider what comes before the row is than what
//!   comes after, which the row gives up at its end to stay under the middle of both.
//! - `grip`: `width height colour`, a bar shown in the part while the pointer is on it.
//! - `rise`: hundredths of the window's height kept clear under the part, as `margin-bottom: 8vh`.
//! - `turns`: the seconds one turn of the part takes, for as long as it is shown.
//! - `pretty`: the room a text has, in points. It wraps as `text-wrap: pretty` does, a little
//!   narrower where that keeps its last word from a line of its own. A word in place of the
//!   room leaves its width to the layout: the text only breaks so (`fields::breaks`).
use super::contract::rows as forms;
use super::{Id, Item, Tree, paint, rows};
use rune::color::{srgb_decode, srgb_encode};
use rune::text::measure;
use rune::{AnimExt, Color, Curve, Easing, El, LoopSpec, Shadow, Spring, TextStyle, col};

// `--media-spring` over 440ms: critically damped, so a card never passes its place.
const FAN: Spring = Spring::new(0.26, 0.);
// `translate 240ms var(--ease-out)`: folding back is quicker than fanning out.
const FOLD: Curve = Curve::tween(0.24, Easing::cubic(0.32, 0.72, 0., 1.));
// `.media-player > *`: `opacity 180ms`, and the card's own `opacity 200ms`.
const SHOW: Curve = Curve::tween(0.18, Easing::EASE);
const APPEAR: Curve = Curve::tween(0.2, Easing::EASE);
// How many cards show an edge behind the front one.
const PEEKING: usize = 2;

fn numbers<const N: usize>(value: &str) -> Option<[f32; N]> {
    let mut parts = value.split(' ').map(|v| v.parse::<f32>().ok());
    let all = std::array::from_fn(|_| parts.next().flatten());
    all.iter()
        .all(Option::is_some)
        .then(|| all.map(Option::unwrap_or_default))
}

/// How tall a pile of `count` cards is while it is not fanned out.
fn pile_height(card: f32, peek: f32, count: usize) -> f32 {
    card + count.saturating_sub(1).min(PEEKING) as f32 * peek
}

/// How far up from the pile's foot the card `depth` from the front is drawn, and its scale.
fn place(depth: usize, fanned: bool, card: f32, peek: f32, gap: f32) -> (f32, f32) {
    let depth = depth as f32;
    if fanned {
        (depth * (card + gap), 1.)
    } else {
        (depth * peek, 1. - depth * 0.06)
    }
}

/// `top` laid over the opaque `under`, as CSS composites one background layer on another.
fn over(top: Color, under: Color) -> Color {
    let mix =
        |a: f32, b: f32| srgb_decode(srgb_encode(b) + (srgb_encode(a) - srgb_encode(b)) * top.a);
    Color {
        r: mix(top.r, under.r),
        g: mix(top.g, under.g),
        b: mix(top.b, under.b),
        a: 1.,
    }
}

/// What a centred row of `count` children `each` wide has left of `room`.
fn spare(room: f32, count: usize, each: f32, gap: f32) -> f32 {
    room - (count as f32 * each + count.saturating_sub(1) as f32 * gap)
}

/// `text-wrap: pretty`: the widest measure within `room` that leaves no word alone on the
/// last line, or `room` where no narrower one does without another line.
fn pretty(text: &str, font: TextStyle, room: f32) -> f32 {
    let tall = |text: &str, width: f32| measure(text, &[], font, Some(width)).1;
    let lines = tall(text, room);
    let Some((before, _)) = text.trim_end().rsplit_once(' ') else {
        return room;
    };
    // The last word already has company on its line, or the text is one line.
    if tall(before, room) + 0.5 > lines {
        return room;
    }
    let (mut low, mut high) = (0., room);
    while high - low > 0.5 {
        let mid = (low + high) / 2.;
        if tall(before, mid) + 0.5 > lines {
            low = mid;
        } else {
            high = mid;
        }
    }
    if low > 0. && tall(text, low) < lines + 0.5 {
        low.floor()
    } else {
        room
    }
}

impl Tree {
    fn fanned(&self, pile: &Item) -> bool {
        pile.children.len() > 1 && self.hot == Some(pile.id)
    }

    /// A child of a `pile`, put in its place in the stack.
    pub(super) fn piled(&self, el: El, pile: &Item, child: Id) -> El {
        let pile_row =
            rows::attr::<f32, 3>(forms::PILE, pile.attrs.get("pile").map(String::as_str));
        let Some([card, peek, gap]) = pile_row.map(|row| row.all()) else {
            return el;
        };
        let count = pile.children.len();
        let depth = pile.children.iter().position(|&c| c == child).unwrap_or(0);
        let fanned = self.fanned(pile);
        let (up, scale) = place(depth, fanned, card, peek, gap);
        // Each card fans out a beat after the one below it, and folds back in the other order.
        let (moves, scales) = if fanned {
            let wait = depth as f32 * 0.016;
            (FAN.delay(wait), FAN.delay(wait))
        } else {
            let wait = (count - 1 - depth) as f32 * 0.012 + 0.08;
            (FOLD.delay(wait), FOLD.delay(wait))
        };
        let behind = depth > 0 && !fanned;
        let mut el = el
            .pin(Some(0.), None, Some(0.), Some(0.))
            .h(card)
            .origin(0.5, 0.)
            .offset(0., -up)
            .offset_motion(moves)
            .scale(scale)
            .scale_motion(scales)
            .paint_order(10 - depth.min(9) as i16)
            .opacity(if behind && depth > PEEKING { 0. } else { 1. })
            .opacity_motion(APPEAR);
        let fill = pile.attrs.get("pileFill").and_then(|v| v.split_once(' ')).and_then(
            |(top, under)| {
                let (top, under) = (self.tint(top)?, self.tint(under)?);
                let fade = pile.attrs.get("pileFade").and_then(|v| v.parse::<f32>().ok());
                let kept = if behind { 1. - depth as f32 * fade.unwrap_or(0.) } else { 1. };
                Some(over(top.alpha(top.a * kept.max(0.)), under))
            },
        );
        if let Some(fill) = fill {
            let corner = self.nodes.get(&child).and_then(Item::corner);
            // Behind, a card shows only its edge: what is on it comes back as it fans out.
            let cover = col()
                .key(format!("{child}-cover"))
                .pin(Some(0.), Some(0.), Some(0.), Some(0.))
                .fill(fill)
                .opacity(if behind { 1. } else { 0. })
                .opacity_motion(SHOW)
                .paint_order(20)
                .inert()
                .a11y_hidden();
            el = el.fill(fill).child(match corner {
                Some(corner) => corner.on(cover),
                None => cover,
            });
        }
        if fanned
            && let Some((sizes, color)) = pile.attrs.get("pileLift").and_then(|v| v.rsplit_once(' '))
            && let (Some([y, blur]), Some(color)) = (numbers(sizes), self.tint(color))
        {
            el = el.box_shadow(Shadow {
                y,
                blur,
                color,
                ..Shadow::default()
            });
        }
        if behind { el.inert() } else { el }
    }

    pub(super) fn footed(&self, mut el: El, item: &Item, reduced: bool) -> El {
        let id = item.id;
        let attr = |key: &str| item.attrs.get(key).map(String::as_str);
        let number = |key: &str| attr(key).and_then(|v| v.parse::<f32>().ok());
        if let Some([card, peek, gap]) =
            rows::attr::<f32, 3>(forms::PILE, attr("pile")).map(|row| row.all())
        {
            let count = item.children.len();
            let rest = pile_height(card, peek, count);
            el = el.h(rest);
            if count > 1 {
                // Fanned out, the pointer stays on the pile in the gaps between the cards.
                let reach = if self.fanned(item) {
                    count as f32 * (card + gap)
                } else {
                    rest
                };
                el = el.child(
                    col()
                        .key(format!("{id}-reach"))
                        .pin(Some(0.), None, Some(0.), Some(0.))
                        .h(reach)
                        .paint_order(-1)
                        .a11y_hidden()
                        // An ordinary commit, so the cards move on their curves.
                        .on_hover_change(move |tree: &mut Tree, over, tx| {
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
                        }),
                );
            }
        }
        if let Some(room) = number("room") {
            let each = item
                .children
                .first()
                .and_then(|child| self.nodes.get(child)?.attrs.get("width")?.parse::<f32>().ok())
                .unwrap_or(0.);
            let left = spare(room, item.children.len(), each, number("gap").unwrap_or(0.));
            el = if left < 0. {
                el.scroll_x()
            } else {
                el.justify_center().mr(left.min(number("offCentre").unwrap_or(0.)))
            };
        }
        if let Some((sizes, color)) = attr("grip").and_then(|v| v.rsplit_once(' '))
            && let (Some([width, height]), Some(color)) = (numbers(sizes), self.tint(color))
        {
            el = el.hover_group().child(
                col()
                    .key(format!("{id}-grip"))
                    .w(width)
                    .h(height)
                    .radius(width / 2.)
                    .fill(color)
                    .group_opacity(0., 1.)
                    .inert()
                    .a11y_hidden(),
            );
        }
        if let Some(share) = number("rise") {
            // Whole points, so the view is built again only when the margin itself changes.
            let clear = rune::memo::layout_with("0", move |[_, _, _, height]| {
                (height * share / 100.).round()
            });
            el = el.mb(clear.unwrap_or(0.));
        }
        if let (Some(room), Some(text)) = (number("pretty"), &item.text) {
            el = el.max_w(pretty(text, paint::font(item), room));
        }
        if !reduced && let Some(seconds) = number("turns") {
            el = el.looping(LoopSpec::rotation(f64::from(seconds)));
        }
        el
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pile_shows_two_edges_behind_its_front_card() {
        assert_eq!(pile_height(90., 8., 1), 90.);
        assert_eq!(pile_height(90., 8., 2), 98.);
        assert_eq!(pile_height(90., 8., 3), 106.);
        // A fourth card and those after it wait out of sight.
        assert_eq!(pile_height(90., 8., 7), 106.);
        assert_eq!(place(0, false, 90., 8., 6.), (0., 1.));
        let (up, scale) = place(2, false, 90., 8., 6.);
        assert!(up == 16. && (scale - 0.88).abs() < 1e-6);
    }

    #[test]
    fn a_fanned_pile_puts_each_card_clear_of_the_one_below() {
        assert_eq!(place(0, true, 90., 8., 6.), (0., 1.));
        assert_eq!(place(1, true, 90., 8., 6.), (96., 1.));
        assert_eq!(place(3, true, 90., 8., 6.), (288., 1.));
    }

    #[test]
    fn a_card_over_a_solid_colour_is_opaque() {
        let white = Color::WHITE;
        let under = rune::color::hex("#804020").unwrap();
        let close = |a: Color, b: Color| {
            (a.r - b.r).abs() < 1e-4 && (a.g - b.g).abs() < 1e-4 && (a.b - b.b).abs() < 1e-4
        };
        assert!(close(over(white.alpha(0.), under), under));
        assert!(close(over(white, under), white));
        let half = over(white.alpha(0.5), under);
        assert!(half.a == 1. && half.r > under.r && half.r < 1.);
    }

    #[test]
    fn pretty_text_keeps_its_last_word_company() {
        let font = TextStyle::new(13., 400.);
        let text = "Check your connection to the internet, then try again.";
        let (wide, line) = measure(text, &[], font, None);
        // Room for all but the last word leaves it alone on the second line.
        let room = measure("Check your connection to the internet, then try", &[], font, None).0 + 2.;
        let width = pretty(text, font, room);
        assert!(width < room);
        assert_eq!(measure(text, &[], font, Some(width)).1, measure(text, &[], font, Some(room)).1);
        let last = "Check your connection to the internet, then";
        assert!(measure(last, &[], font, Some(width)).1 == line);
        // One line, or a last line with two words on it, is left as it is.
        assert_eq!(pretty(text, font, wide + 40.), wide + 40.);
        assert_eq!(pretty("again", font, 10.), 10.);
    }

    #[test]
    fn a_row_scrolls_once_its_children_outgrow_its_room() {
        // Five profiles 28 wide, 2 apart, in a 240 point sidebar's 128.
        assert_eq!(spare(128., 5, 28., 2.), -20.);
        assert_eq!(spare(188., 5, 28., 2.), 40.);
        assert_eq!(spare(100., 0, 28., 2.), 100.);
    }
}
