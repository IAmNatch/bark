//! The orb of an agent at work, which AppKit plays on a layer over the window (`Orb.swift`), so that its
//! motion draws no frame of the window. Rune lays it out, and says after each frame where it is. The landing
//! page does the same with a layer over its canvas (`apps/web/src/demo/orb.ts`).

use super::{Id, Tree, contract::cls};

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn bark_orb(
        key: u64, ball: *const f32, cut: *const f32, alpha: f32, size: f32, accent: u32, light: bool,
    );
}

/// An orb of the document's. Its key outlives its node, which fades away once it is dropped.
pub(crate) struct Orb {
    pub(crate) id: Id,
    /// The ball's width as it is laid out, whatever scale it is drawn at.
    pub(crate) size: f32,
    /// The parts it is cut to, as of the document's `revision`.
    cuts: Vec<Id>,
    revision: Option<usize>,
}

type Rect = [f32; 4];

fn overlap(a: Rect, b: Rect) -> Rect {
    let (x, y) = (a[0].max(b[0]), a[1].max(b[1]));
    let (right, bottom) = ((a[0] + a[2]).min(b[0] + b[2]), (a[1] + a[3]).min(b[1] + b[3]));
    [x, y, (right - x).max(0.), (bottom - y).max(0.)]
}

impl Orb {
    pub(crate) fn new(id: Id, size: f32) -> Self {
        Self { id, size, cuts: Vec::new(), revision: None }
    }

    /// Where the ball is drawn, what it is cut to, and how opaque it is.
    fn pose(&mut self, rt: &rune::Runtime<Tree>) -> Option<(Rect, Rect, f32)> {
        let tree = &rt.state;
        // A dropped node keeps what it was cut to.
        if self.revision != Some(tree.revision) && tree.nodes.contains_key(&self.id) {
            self.revision = Some(tree.revision);
            self.cuts = cuts(tree, self.id);
        }
        let (ball, alpha) = rt.presented(&self.id.to_string())?;
        let window = [0., 0., f32::MAX, f32::MAX];
        let cut = self
            .cuts
            .iter()
            .filter_map(|id| rt.presented(&id.to_string()))
            .fold(window, |cut, (rect, _)| overlap(cut, rect));
        // No wider than its glow, so the layer is small.
        let glow = [ball[0] - ball[2], ball[1] - ball[3], ball[2] * 3., ball[3] * 3.];
        Some((ball, overlap(cut, glow), alpha.clamp(0., 1.)))
    }
}

/// The parts above `id` that hide what is outside them: its list, and the strip of profiles.
fn cuts(tree: &Tree, id: Id) -> Vec<Id> {
    let mut cuts = Vec::new();
    let mut at = id;
    while let Some(parent) = tree.nodes.values().find(|item| item.children.contains(&at)) {
        if parent.class(cls::TAB_SCROLL)
            || parent.attrs.contains_key("scroll")
            || parent.attrs.contains_key("clip")
            || parent.class(cls::PROFILE_VIEWPORT)
        {
            cuts.push(parent.id);
        }
        at = parent.id;
    }
    cuts
}

/// The theme's accent as `0xRRGGBB`.
fn accent(tree: &Tree) -> u32 {
    tree.palette
        .get("ink-accent")
        .and_then(|hex| u32::from_str_radix(hex.trim_start_matches('#').get(..6)?, 16).ok())
        .unwrap_or(0x9478ff)
}

pub(super) fn present(rt: &rune::Runtime<Tree>) {
    let tree = &rt.state;
    if tree.orbs.borrow().is_empty() {
        return;
    }
    let (accent, light) = (accent(tree), tree.palette.get("scheme").is_none_or(|s| s != "dark"));
    tree.orbs.borrow_mut().retain_mut(|orb| {
        let pose = orb.pose(rt);
        let (ball, cut, alpha) = pose.unwrap_or_default();
        #[cfg(target_arch = "wasm32")]
        super::write_line(&format!(
            "orb {} {} {} {alpha} {} {accent} {light}",
            orb.id,
            ball.map(|v| v.to_string()).join(" "),
            cut.map(|v| v.to_string()).join(" "),
            orb.size
        ));
        #[cfg(target_os = "macos")]
        // SAFETY: the frame hook runs on AppKit's main thread. The view reads both rectangles before it returns.
        unsafe { bark_orb(orb.id, ball.as_ptr(), cut.as_ptr(), alpha, orb.size, accent, light) }
        // One out of its list's sight for now is drawn again without being laid out anew.
        pose.is_some() || tree.nodes.contains_key(&orb.id)
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};
    use serde_json::json;

    /// A list 120 points tall with an orb 110 down it, whose ball goes 6 points past the list's end.
    fn window(plays_orbs: bool) -> Runtime<Tree> {
        let tree = Tree { plays_orbs, ..Tree::default() };
        let mut rt = Runtime::new(tree, crate::view, (320., 240.), Env::new(false, 2.));
        let patch = json!({"drop": [], "put": [
            {"id": 0, "tag": "root", "attrs": {}, "children": [1]},
            {"id": 1, "tag": "div", "attrs": {"class": "tab-scroll", "width": "200", "height": "120"}, "children": [2, 3]},
            {"id": 2, "tag": "div", "attrs": {"width": "200", "height": "110", "rigid": "1"}, "children": []},
            {"id": 3, "tag": "span", "attrs": {"class": "agent-orb", "orb": "1", "width": "16", "height": "16",
                "rigid": "1", "radius": "8", "breathe": "0.72 2.4", "shadows": "0 0 0 0.75 #ffffff"}, "children": []},
        ]});
        rt.update(|tree, _| tree.apply(serde_json::from_value(patch).unwrap()));
        for _ in 0..120 {
            rt.frame(1. / 60.);
        }
        rt
    }

    #[test]
    fn an_orb_that_appkit_plays_leaves_the_window_at_rest() {
        assert_eq!(window(true).wake_deadline(), None, "the window goes on drawing");
        // Where nothing plays it, Rune breathes its ring of light.
        assert!(window(false).wake_deadline().is_some());
        assert!(window(false).state.orbs.borrow().is_empty());
    }

    #[test]
    fn an_orb_is_cut_to_its_list_and_goes_with_its_tab() {
        let mut rt = window(true);
        let mut orb = Orb::new(3, 16.);
        let (ball, cut, alpha) = orb.pose(&rt).unwrap();
        assert_eq!((ball, alpha), ([ball[0], 110., 16., 16.], 1.));
        assert_eq!(cut[1] + cut[3], 120., "it shows past its list's end");
        assert!(cut[1] < ball[1] - 5. && cut[2] > ball[2] + 5., "its glow is cut: {cut:?}");
        assert_eq!(rt.state.orbs.borrow().len(), 1);
        let gone = json!({"drop": [3], "put": [
            {"id": 1, "tag": "div", "attrs": {"class": "tab-scroll", "width": "200", "height": "120"}, "children": [2]},
        ]});
        rt.update(|tree, _| tree.receive(serde_json::from_value(gone).unwrap()));
        for _ in 0..120 {
            rt.frame(1. / 60.);
        }
        assert!(orb.pose(&rt).is_none());
    }
}
