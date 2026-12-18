//! Drawing that only mod widgets ask for. The widget host chooses every value;
//! a mod's own tree never reaches these attributes directly.
use super::contract::rows as forms;
use super::{Item, Tree, rows};
use rune::color::{srgb_decode, srgb_encode};
use std::collections::HashMap;
use std::hash::BuildHasher;
use rune::{Color, El, TextStyle, col, color::hex, row, text};

#[cfg(test)]
fn tint<S: BuildHasher>(palette: &HashMap<String, String, S>, value: &str) -> Option<Color> {
    tint_with(palette, None, value)
}

/// A role or a literal, `a+b@0.86` (that share of `a` in `b`, as CSS
/// `color-mix` in sRGB) or `a@0.15` (`a` at that share of its alpha). `light|dark` is one
/// of those for each scheme, as CSS `light-dark()`.
fn tint_with<S: BuildHasher>(
    palette: &HashMap<String, String, S>,
    colors: Option<&HashMap<String, Color, S>>,
    value: &str,
) -> Option<Color> {
    if let Some((light, dark)) = value.split_once('|') {
        let dark_scheme = palette.get("scheme").is_some_and(|scheme| scheme == "dark");
        return tint_with(palette, colors, if dark_scheme { dark } else { light });
    }
    let one = |name: &str| {
        colors
            .and_then(|map| map.get(name).copied())
            .or_else(|| hex(palette.get(name).map_or(name, String::as_str)))
    };
    let Some((colors_part, amount)) = value.split_once('@') else {
        return one(value);
    };
    let share = amount.parse::<f32>().ok()?.clamp(0., 1.);
    let Some((a, b)) = colors_part.split_once('+') else {
        let color = one(colors_part)?;
        return Some(color.alpha(color.a * share));
    };
    let (a, b) = (one(a)?, one(b)?);
    let mix =
        |a: f32, b: f32| srgb_decode(srgb_encode(b) + (srgb_encode(a) - srgb_encode(b)) * share);
    Some(Color {
        r: mix(a.r, b.r),
        g: mix(a.g, b.g),
        b: mix(a.b, b.b),
        a: b.a + (a.a - b.a) * share,
    })
}

/// `switchSize`, "width height inset": the shell's own switch when a part names none.
fn switch_size(value: Option<&str>) -> (f32, f32, f32) {
    let mut sizes = value
        .into_iter()
        .flat_map(|v| v.split(' '))
        .filter_map(|v| v.parse::<f32>().ok());
    (
        sizes.next().unwrap_or(28.),
        sizes.next().unwrap_or(16.),
        sizes.next().unwrap_or(2.),
    )
}

/// `slider`, "track thumb".
fn slider_size(value: &str) -> Option<(f32, f32)> {
    let [track, thumb] = rows::attr::<f32, 2>(forms::SLIDER, Some(value))?.all();
    Some((track, thumb))
}

/// What share of a slider `width` wide a pointer `x` from its start asks for, when its thumb
/// is `thumb` wide and stays inside it.
pub(super) fn slider_share(x: f32, width: f32, thumb: f32) -> f32 {
    ((x - thumb / 2.) / (width - thumb).max(1.)).clamp(0., 1.)
}

impl Item {
    /// The side of the thumb of a `slider`, 0 for a range input drawn another way.
    pub(super) fn slider_thumb(&self) -> f32 {
        self.attrs
            .get("slider")
            .and_then(|v| slider_size(v))
            .map_or(0., |(_, thumb)| thumb)
    }
}

/// `pin`, "left top right bottom": a distance to each edge of the parent, `-` for a free one.
fn pin_sides(value: &str) -> [Option<f32>; 4] {
    rows::attr::<f32, 4>(forms::PIN, Some(value)).map_or([None; 4], |row| row.numbers)
}

impl Tree {
    /// Looks up a pre-parsed palette color, falling back to hex parsing for unit tests that mutate `palette`.
    pub(super) fn palette_color(&self, name: &str) -> Option<Color> {
        self.palette_colors
            .get(name)
            .copied()
            .or_else(|| self.palette.get(name).and_then(|v| hex(v)))
    }

    pub(super) fn tint(&self, value: &str) -> Option<Color> {
        tint_with(&self.palette, Some(&self.palette_colors), value)
    }

    /// A glyph's ink as its drawing is written in: a role's colour or a literal as it is, and a
    /// share or a mix (`ink-accent@0.6`, `ink-accent+#ffffff@0.6`) as the `#rrggbbaa` it makes.
    pub(super) fn glyph_ink(&self, value: &str) -> String {
        if let Some(named) = self.palette.get(value) {
            return named.clone();
        }
        if !value.contains(['@', '+', '|']) {
            return value.to_owned();
        }
        self.tint(value).map_or_else(|| value.to_owned(), |color| {
            let byte = |v: f32| (v.clamp(0., 1.) * 255.).round() as u8;
            format!(
                "#{:02x}{:02x}{:02x}{:02x}",
                byte(srgb_encode(color.r)),
                byte(srgb_encode(color.g)),
                byte(srgb_encode(color.b)),
                byte(color.a)
            )
        })
    }
}

impl Item {
    fn number(&self, key: &str) -> Option<f32> {
        self.attrs.get(key).and_then(|v| v.parse().ok())
    }

    /// Line clamp, long-word breaks and case for one run of text.
    pub(super) fn text_layout(&self, mut label: El) -> El {
        if let Some(lines) = self.number("lines") {
            label = label.max_lines(lines.max(1.) as usize);
        }
        if self.attrs.contains_key("anywhere") {
            label = label.wrap_anywhere();
        }
        if self.attrs.contains_key("upper") {
            label = label.text_case(rune::TextCase::Uppercase);
        }
        label
    }

    /// A hairline round the box or along one side, a row's number, and `pin`: the
    /// distances "left top right bottom" to the parent's edges, `-` for a free one
    /// (a menu that opens upward from its trigger, a spinner over a label).
    pub(super) fn outlined(&self, tree: &Tree, mut el: El) -> El {
        let color = |key: &str| self.attrs.get(key).and_then(|v| tree.tint(v));
        if let Some(c) = color("border") {
            el = el.border(1., c);
        } else if let Some(c) = color("ruleTop") {
            el = el.border_sides([1., 0., 0., 0.], c);
        } else if let Some(c) = color("ruleBottom") {
            el = el.border_sides([0., 0., 1., 0.], c);
        }
        if let Some(sides) = self.attrs.get("pin") {
            let [left, top, right, bottom] = pin_sides(sides);
            el = el.pin(left, top, right, bottom);
        }
        // `.bk-menu`: `0 8px 24px #0002`.
        if self.attrs.contains_key("lift") {
            el = el.shadow(8., 24., Color::BLACK.alpha(0.133));
        }
        // `.mod-list .mod-row::before`: the row's number, on its first line.
        if let Some(marker) = self.attrs.get("marker") {
            el = el.child(
                text(marker.clone())
                    .font(TextStyle::new(11., 550.).lh(18.))
                    .color(tree.tint("ink-muted").unwrap_or(Color::BLACK))
                    .absolute(7., self.number("padding-top").unwrap_or(0.))
                    .a11y_hidden(),
            );
        }
        el
    }

    /// `slider`, "track thumb": the height of a range input's track and the side of its thumb,
    /// as a browser draws one. The thumb stays inside the control, so its middle runs between
    /// half a thumb from each end, and the track is filled up to it. `sliderFill` is the colour
    /// of that part and of the thumb (the accent unless set), `sliderTrack` and `sliderEdge`
    /// the fill and the rim of the rest. `sliderFade` is the opacity of the whole of it, as one
    /// layer: a disabled one, whose thumb still hides the track under it.
    pub(super) fn slider_track(&self, tree: &Tree, share: f32) -> Option<El> {
        let (track, thumb) = slider_size(self.attrs.get("slider")?)?;
        let color = |key: &str| self.attrs.get(key).and_then(|v| tree.tint(v));
        let ink = color("sliderFill")
            .or_else(|| tree.tint("ink-accent"))
            .unwrap_or(Color::BLACK);
        let mut rail = col()
            .pin(Some(0.), Some((thumb - track) / 2.), Some(0.), None)
            .h(track)
            .radius(track / 2.);
        if let Some(fill) = color("sliderTrack") {
            rail = rail.fill(fill);
        }
        if let Some(edge) = color("sliderEdge") {
            rail = rail.border(1., edge);
        }
        let share = share.clamp(0., 1.);
        let drawn = row()
            .w_full()
            .h(thumb)
            .items_center()
            .child(rail)
            .child(
                col()
                    .h(track)
                    .pl(thumb / 2.)
                    .grow(share.max(0.0001))
                    .radius(track / 2.)
                    .fill(ink),
            )
            .child(
                col()
                    .key("slider-thumb")
                    .a11y_hidden()
                    .w(thumb)
                    .h(thumb)
                    .mx(-thumb / 2.)
                    .radius(thumb / 2.)
                    .fill(ink),
            )
            .child(col().grow((1. - share).max(0.0001)))
            .child(col().w(thumb / 2.));
        Some(match self.number("sliderFade") {
            Some(fade) => drawn.layer_opacity(fade),
            None => drawn,
        })
    }

    /// The track and thumb of a switch. `switchSize` is "width height inset";
    /// `switchTrack` is the colour of the track while off and `switchEdge` its rim.
    /// `switchOn` is the track while on (the accent unless set) and `switchKnob` the thumb.
    pub(super) fn switch_track(&self, tree: &Tree, on: bool) -> El {
        let (width, height, inset) =
            switch_size(self.attrs.get("switchSize").map(String::as_str));
        let thumb = height - 2. * inset;
        let off = self.attrs.get("switchTrack").map_or("ink-muted", String::as_str);
        let lit = self.attrs.get("switchOn").map_or("ink-accent", String::as_str);
        let fill = tree.tint(if on { lit } else { off }).unwrap_or(Color::BLACK);
        let thumb_ink = self.attrs.get("switchKnob").and_then(|v| tree.tint(v));
        let mut knob = col()
            .key("switch-thumb")
            .w(thumb)
            .h(thumb)
            .radius(thumb / 2.)
            .offset(if on { width - thumb - inset } else { inset }, inset)
            .fill(thumb_ink.unwrap_or(Color::WHITE));
        // `.bk-track::after` and Tessera's thumb both lift off the track.
        if self.attrs.contains_key("switchSize") {
            knob = knob.shadow(1., 3., Color::BLACK.alpha(0.2));
        }
        let mut track = row().w(width).h(height).radius(height / 2.).fill(fill);
        if !on && let Some(edge) = self.attrs.get("switchEdge").and_then(|v| tree.tint(v)) {
            track = track.border(1., edge);
        }
        track.child(knob)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_slider_thumb_stays_inside_its_track() {
        assert_eq!(slider_size("8 16"), Some((8., 16.)));
        assert_eq!(slider_size("8"), None);
        // The middle of the thumb is half a thumb in at either end.
        assert_eq!(slider_share(8., 140., 16.), 0.);
        assert_eq!(slider_share(70., 140., 16.), 0.5);
        assert_eq!(slider_share(140., 140., 16.), 1.);
        // With no thumb to keep inside, the share is the pointer's place along the width.
        assert_eq!(slider_share(35., 140., 0.), 0.25);
    }

    fn palette() -> HashMap<String, String> {
        [("ink-text", "#000000"), ("ink-palette", "#ffffff"), ("ink-accent", "#804020")]
            .map(|(k, v)| (k.to_owned(), v.to_owned()))
            .into()
    }

    #[test]
    fn a_tint_is_a_role_a_literal_a_mix_or_a_share_of_alpha() {
        let palette = palette();
        let close = |a: f32, b: f32| (a - b).abs() < 0.002;
        assert_eq!(tint(&palette, "ink-accent"), hex("#804020"));
        assert_eq!(tint(&palette, "#10b981"), hex("#10b981"));
        // `color-mix(in srgb, black 86%, white)` is 14% white in encoded sRGB, not in linear light.
        let mixed = tint(&palette, "ink-text+ink-palette@0.86").unwrap();
        assert!(close(srgb_encode(mixed.r), 0.14) && close(srgb_encode(mixed.b), 0.14));
        assert!(close(mixed.a, 1.));
        let washed = tint(&palette, "ink-accent@0.15").unwrap();
        assert!(close(washed.a, 0.15));
        assert_eq!(washed.alpha(1.), hex("#804020").unwrap());
        // A share past the ends is the nearer end, never an extrapolated colour.
        assert_eq!(tint(&palette, "ink-text+ink-palette@7"), hex("#000000"));
    }

    #[test]
    fn a_tint_follows_the_scheme_as_light_dark_does() {
        let mut palette = palette();
        assert_eq!(tint(&palette, "#ffffff|ink-accent@0.5"), hex("#ffffff"));
        palette.insert("scheme".to_owned(), "dark".to_owned());
        let dark = tint(&palette, "#ffffff|ink-accent@0.5").unwrap();
        assert!((dark.a - 0.5).abs() < 0.002);
        assert_eq!(dark.alpha(1.), hex("#804020").unwrap());
    }

    #[test]
    fn a_glyph_takes_a_mix_as_the_colour_it_makes() {
        let mut tree = Tree::default();
        tree.palette.extend(palette());
        assert_eq!(tree.glyph_ink("ink-accent"), "#804020");
        assert_eq!(tree.glyph_ink("#123456"), "#123456");
        assert_eq!(tree.glyph_ink("ink-accent@0.5"), "#80402080");
        assert_eq!(tree.glyph_ink("ink-accent+#804020@0.3"), "#804020ff");
        assert_eq!(tree.glyph_ink("ink-text+ink-palette@0.5"), "#7f7f7fff");
    }

    #[test]
    fn a_tint_that_names_nothing_draws_nothing() {
        let palette = palette();
        for value in ["ink-missing", "ink-text@much", "ink-text+ink-missing@0.5", ""] {
            assert_eq!(tint(&palette, value), None, "{value}");
        }
    }

    #[test]
    fn a_switch_takes_its_size_from_the_part_or_the_shell() {
        assert_eq!(switch_size(None), (28., 16., 2.));
        assert_eq!(switch_size(Some("40 24 3")), (40., 24., 3.));
        assert_eq!(switch_size(Some("30 x")), (30., 16., 2.));
    }

    #[test]
    fn a_pin_leaves_unnamed_edges_free() {
        assert_eq!(pin_sides("- - 0 32"), [None, None, Some(0.), Some(32.)]);
        assert_eq!(pin_sides("0 0 0 0"), [Some(0.); 4]);
        assert_eq!(pin_sides("4"), [Some(4.), None, None, None]);
    }
}
