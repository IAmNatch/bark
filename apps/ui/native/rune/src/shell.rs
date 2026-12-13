use super::{DrawEnv, Item, Tree};
use rune::{Beat, El, Sequence, col, color::hex};

const CLOSE: &[u8] = br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 14 14"><path d="M4.6 4.6L9.4 9.4M4.6 9.4L9.4 4.6" stroke="black" stroke-width="1.2" stroke-linecap="round"/></svg>"#;
const ZOOM: &[u8] = br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 14 14"><path d="M6.5 2.5V6.5H2.5ZM7.5 11.5V7.5H11.5Z"/></svg>"#;

pub(super) fn decorate(mut el: El, item: &Item, tree: &Tree, env: DrawEnv) -> El {
    let class = item.tokens("class");
    if class("favorites-zone") && !class("empty") {
        // Preserve room for New Tab and at least one row in short windows.
        el = el.shrink().min_h(48.);
    } else if class("tab-scroll") {
        el = el.min_h(108.);
    } else if class("spaces") {
        let room = item
            .attrs
            .get("room")
            .and_then(|v| v.parse::<f32>().ok())
            .unwrap_or_default();
        el = if (item.children.len() * 30).saturating_sub(2) as f32 > room {
            el.scroll_x()
        } else {
            el.justify_center()
        };
    } else if class("window-buttons") {
        el = el.hover_group()
    } else if class("window-button") {
        el = el.border(0.5, rune::Color::BLACK.alpha(0.18));
        if let Some(cache) = &tree.images
            && !class("minimize")
        {
            let icon = cache.svg(if class("close") { CLOSE } else { ZOOM }, 14., 2.);
            el = el.child(
                col()
                    .absolute(0., 0.)
                    .w(14.)
                    .h(14.)
                    .pixels(icon.pixels())
                    .group_opacity(0., 0.55)
                    .a11y_hidden(),
            );
        }
    } else if class("split-drop-preview") || (class("split-pane") && class("focused")) {
        if let Some(color) = tree.palette.get("focus").and_then(|v| hex(v)) {
            el = if class("split-drop-preview") {
                el.fill(color.alpha(0.22)).outline(2., -2., color)
            } else {
                el.outline(2., 1., color)
            };
        }
        if class("split-drop-preview") && !env.reduced_motion {
            const FADE: &[Beat] = &[Beat::new(0.).opacity(0.), Beat::new(0.14)];
            el = el.sequence(Sequence::new(FADE));
        }
    } else if class("empty-start") && !env.reduced_motion {
        const APPEAR: &[Beat] = &[Beat::new(0.).opacity(0.).scale(0.985), Beat::new(0.42)];
        el = el.sequence(Sequence::new(APPEAR));
    }
    el
}
