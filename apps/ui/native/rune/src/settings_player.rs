//! Opt-in pilot. Only the Settings document supplies bindings. Rune owns layout,
//! gradients, shadows, text, focus, scrolling, hit testing and the window palette.
//! The linked sheets own the indicator, tile poses and switches.
use crate::{HashMap, Id, Item, Patch, Tree, paint::Corner};
use rune::{Cx, El, Live, Tx};
use tessera_slice::{Facts, Paint, Scene};

const NAV: &str = include_str!(concat!(env!("OUT_DIR"), "/nav.json"));
const TILE: &str = include_str!(concat!(env!("OUT_DIR"), "/tile.json"));
const SWITCH: &str = include_str!(concat!(env!("OUT_DIR"), "/switch.json"));

#[derive(Clone, Copy, PartialEq)]
enum Part {
    Indicator(Id),
    Tile(Id),
    Switch,
}

#[derive(Clone, Copy, Default, PartialEq)]
struct Inputs {
    rect: Option<[f64; 4]>,
    viewport: [f64; 2],
    selected: bool,
    hover: bool,
    checked: bool,
    disabled: bool,
    reduce: bool,
}

impl Inputs {
    fn facts(self) -> Facts {
        let mut facts = Facts {
            palette: "settings".into(),
            reduce: self.reduce,
            ..Facts::default()
        };
        for (key, on) in [
            ("selected", self.selected),
            ("hover", self.hover),
            ("checked", self.checked),
            ("disabled", self.disabled),
            ("reduce", self.reduce),
        ] {
            if on {
                facts.flags.insert(key.into());
            }
        }
        facts
    }
}

struct Binding {
    part: Part,
    scene: Scene,
    // These are presentation bindings. Updating a knob or an indicator alone
    // should never rebuild the Settings document on each clock tick.
    knob: Option<Live<[f32; 2]>>,
    rect: Option<Live<[f32; 4]>>,
    last: Option<Inputs>,
    active: bool,
}

impl Binding {
    fn new(part: Part) -> Self {
        let scene = Scene::load(match part {
            Part::Indicator(_) => NAV,
            Part::Tile(_) => TILE,
            Part::Switch => SWITCH,
        });
        Self {
            part,
            scene,
            knob: matches!(part, Part::Switch).then(|| Live::new([0.; 2])),
            rect: matches!(part, Part::Indicator(_)).then(|| Live::new([0.; 4])),
            last: None,
            active: false,
        }
    }

    fn advance(&mut self, now: f64, next: Inputs) {
        if self.last == Some(next) && (!self.active || self.scene.time() == now) {
            return;
        }
        if let Some(rect) = next.rect {
            self.scene.measure("indicator", Some(rect));
        }
        let [w, h] = next.viewport;
        // Rune presents a newly committed motion one small step into its
        // trajectory. Prime only changed targets, at most one 120 Hz tick
        // back (Rune FrameClock's resume step), never the entire idle gap.
        if self.last.is_some() && self.last != Some(next) && !next.reduce {
            let start = (now - 1000. / 120.).max(self.scene.time());
            if start < now {
                self.scene.advance(start, w, h, next.facts(), false);
            }
        }
        self.active = self.scene.advance(now, w, h, next.facts(), false).more;
        if let Some(knob) = &self.knob {
            let n = self.scene.nodes().nth(1).expect("switch knob");
            knob.set([n.x as f32, n.y as f32]);
        }
        if let Some(rect) = &self.rect {
            let n = self.scene.nodes().next().expect("indicator");
            rect.set([n.x as f32, n.y as f32, n.w as f32, n.h as f32]);
        }
        self.last = Some(next);
    }
}

#[derive(Default)]
pub(super) struct Player {
    #[cfg(test)]
    views: usize,
    bindings: HashMap<Id, Binding>,
    knobs: HashMap<Id, Id>,
    now: f64,
    hot: Option<Id>,
    dirty: bool,
    active: bool,
}

impl Player {
    pub(super) fn bind(&mut self, mut patch: Patch) -> Patch {
        for id in &patch.drop {
            self.bindings.remove(id);
            self.knobs.remove(id);
        }
        for item in &mut patch.put {
            let id = item.id;
            let owner = item.attrs.get("settingsOwner").and_then(|v| v.parse().ok());
            self.knobs.remove(&id);
            // Retire the corresponding Rune motion writers before they can
            // interpolate the player's already sampled values a second time.
            let (part, remove): (Option<Part>, &[&str]) =
                match (item.attrs.get("settingsPlayer").map(String::as_str), owner) {
                    (Some("indicator"), Some(bar)) => (Some(Part::Indicator(bar)), &["shiftMs"]),
                    (Some("tile"), Some(row)) => {
                        (Some(Part::Tile(row)), &["hotPose", "turn", "scale"])
                    }
                    (Some("switch"), _) => (Some(Part::Switch), &["glidingSwitch", "justify"]),
                    (Some("knob"), Some(track)) => {
                        self.knobs.insert(id, track);
                        (None, &["glidingKnob"])
                    }
                    _ => (None, &[]),
                };
            for &key in remove {
                item.attrs.remove(key);
            }
            match part {
                Some(part) if self.bindings.get(&id).is_none_or(|b| b.part != part) => {
                    self.bindings.insert(id, Binding::new(part));
                }
                None => {
                    self.bindings.remove(&id);
                }
                _ => {}
            }
        }
        self.dirty = !self.bindings.is_empty();
        patch
    }

    pub(super) fn poll(&mut self, now: f64, hot: Option<Id>, tx: &mut Tx) -> bool {
        self.now = now * 1000.;
        let changed = !self.bindings.is_empty() && (self.dirty || self.hot != hot);
        self.dirty = false;
        self.hot = hot;
        // Rune has no live rotation binding. Only a tile spring needs a new
        // view on each sample. Re-read all targets when the document changes.
        let mut rebuild = changed;
        if self.active && !changed {
            self.active = false;
            for binding in self.bindings.values_mut().filter(|b| b.active) {
                if matches!(binding.part, Part::Tile(_)) {
                    rebuild = true;
                } else if let Some(input) = binding.last {
                    binding.advance(self.now, input);
                }
                self.active |= binding.active;
            }
        }
        if rebuild || self.active {
            tx.wake_after(std::time::Duration::ZERO);
        }
        rebuild
    }

    pub(super) fn sample(&mut self, tree: &Tree, cx: &Cx<Tree>) {
        #[cfg(test)]
        {
            self.views += 1;
        }
        self.active = false;
        for (&id, binding) in &mut self.bindings {
            let mut input = Inputs {
                reduce: cx.is_reduced_motion(),
                ..Inputs::default()
            };
            match binding.part {
                Part::Indicator(bar) => {
                    let Some(list) = tree.nodes.get(&bar) else {
                        continue;
                    };
                    let Some(row) = list
                        .children
                        .iter()
                        .filter_map(|id| tree.nodes.get(id))
                        .find(|row| row.tokens("aria")("selected"))
                    else {
                        continue;
                    };
                    // Read both targets before transforms or scroll. They share
                    // one coordinate space, including in the compact sidebar.
                    let (Some([left, top, width, height]), Some([x, y, w, h])) =
                        (cx.layout(&list.key), cx.layout(&row.key))
                    else {
                        continue;
                    };
                    input.viewport = [width.into(), height.into()];
                    input.rect = Some([x - left, y - top, w, h].map(f64::from));
                }
                Part::Tile(row) => {
                    let Some(tab) = tree.nodes.get(&row) else {
                        continue;
                    };
                    input.hover = !tree.dragging && tree.hot == Some(row);
                    input.selected = tab.tokens("aria")("selected");
                }
                Part::Switch => {
                    let track = &tree.nodes[&id];
                    input.checked = track.tokens("aria")("checked");
                    input.disabled =
                        track.attrs.contains_key("disabled") || track.tokens("aria")("disabled");
                }
            }
            binding.advance(self.now, input);
            self.active |= binding.active;
        }
    }

    pub(super) fn paint(&self, tree: &Tree, item: &Item, mut el: El) -> El {
        let (id, slot) = match self.knobs.get(&item.id) {
            Some(&track) => (track, 1),
            None => (item.id, 0),
        };
        let Some(binding) = self.bindings.get(&id) else {
            return el;
        };
        let Some(n) = binding.scene.nodes().nth(slot) else {
            return el;
        };
        // Keep the native artwork on the tile and Bark's live palette on
        // every role. No palette resolution or per-frame events cross IPC.
        let color = match &n.fill {
            Paint::Role(name) if name == "card" => tree.tint("ink-card"),
            Paint::Role(name) if name == "brand" => tree.tint("ink-accent"),
            Paint::Role(name) if name == "track" => {
                item.attrs.get("fill").and_then(|ink| tree.tint(ink))
            }
            Paint::Rgba(0xffffffff) => Some(rune::Color::WHITE),
            _ => None,
        };
        if let Some(color) = color {
            el = el.fill(color);
        }
        let (w, h) = (n.w as f32, n.h as f32);
        el = Corner::of(n.radius as f32, Some(w.min(h)), false).on(el);
        el = el.w(w).h(h).opacity(n.opacity as f32).instant_changes();
        match (&binding.rect, &binding.knob, slot) {
            (Some(rect), _, _) => el.offset(0., 0.).live_rect(rect),
            (_, Some(knob), 1) => el.live_offset(knob),
            _ => el
                .rotate((n.turn as f32).to_radians())
                .scale(n.scale as f32),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    fn patch(put: serde_json::Value) -> Patch {
        serde_json::from_value(serde_json::json!({"put":put,"drop":[]})).unwrap()
    }
    fn state(second: bool) -> serde_json::Value {
        serde_json::json!([
            {"id":3,"tag":"div","attrs":{"width":"136","height":"47","aria":if second {"unselected"} else {"selected"}},"children":[]},
            {"id":4,"tag":"div","attrs":{"width":"136","height":"37","hot":"1","aria":if second {"selected"} else {"unselected"}},"children":[5]},
            {"id":6,"tag":"div","attrs":{"width":"36","height":"21","axis":"row","settingsPlayer":"switch","glidingSwitch":"1","justify":if second {"end"} else {"start"},"aria":if second {"checked"} else {"unchecked"}},"children":[7]}
        ])
    }
    fn fixture(reduce: bool) -> Runtime<Tree> {
        let mut tree = Tree::default();
        tree.apply(patch(serde_json::json!([
            {"id":0,"tag":"root","attrs":{},"children":[1,6]},
            {"id":1,"tag":"div","attrs":{"width":"136","height":"87","gap":"3"},"children":[2,3,4]},
            {"id":2,"tag":"div","attrs":{"width":"100%","height":"40","absolute":"1","top":"0","left":"0","settingsPlayer":"indicator","settingsOwner":"1","shift":"0 42","shiftMs":"230"},"children":[]},
            {"id":5,"tag":"div","attrs":{"settingsPlayer":"tile","settingsOwner":"4","hotPose":"1.06 -4"},"children":[]},
            {"id":7,"tag":"div","attrs":{"width":"17","height":"17","settingsPlayer":"knob","settingsOwner":"6","glidingKnob":"1"},"children":[]}
        ])));
        tree.apply(patch(state(false)));
        let mut rt = Runtime::new(tree, crate::view, (320., 240.), Env::new(true, 2.));
        rt.poll = Some(crate::motion::poll);
        rt.set_system_reduced_motion(reduce);
        rt.frame(0.);
        advance(&mut rt, 70);
        rt
    }
    fn advance(rt: &mut Runtime<Tree>, frames: usize) {
        for _ in 0..frames {
            rt.frame(1. / 120.);
        }
    }
    fn get(rt: &Runtime<Tree>, key: &str) -> rune::ElementInfo {
        rt.elements()
            .into_iter()
            .find(|e| e.key.as_deref() == Some(key))
            .unwrap()
    }
    fn change(rt: &mut Runtime<Tree>, second: bool) {
        rt.update(move |tree, _| tree.receive(patch(state(second))));
        advance(rt, 5);
    }
    #[test]
    fn follows_measured_rows_and_checks_the_real_presented_knob() {
        for reduced in [false, true] {
            let mut rt = fixture(reduced);
            let start = get(&rt, "3").rect;
            let target = get(&rt, "4").rect;
            assert_eq!(get(&rt, "2").rect, start);
            assert_eq!(target[1] - start[1], 50.);
            let off = get(&rt, "7").rect[0];
            change(&mut rt, true);
            if !reduced {
                let y = get(&rt, "2").rect[1];
                assert!(start[1] < y && y < target[1], "indicator {y}");
                let dx = get(&rt, "7").rect[0] - off;
                assert!(0. < dx && dx < 15., "knob {dx}");
                advance(&mut rt, 100);
            }
            assert_eq!(get(&rt, "2").rect, target);
            assert_eq!(get(&rt, "7").rect[0] - off, 15.);
            assert!(!rt.state.settings.borrow().active);
        }
    }

    #[test]
    fn switch_ticks_without_a_view_rebuild_and_rests_without_a_timer() {
        let mut rt = fixture(false);
        let x = get(&rt, "7").rect[0];
        let track = state(true)[2].clone();
        rt.update(move |tree, _| tree.receive(patch(serde_json::json!([track]))));
        advance(&mut rt, 4);
        let mid = get(&rt, "7").rect[0];
        assert!(x < mid && mid < x + 15.);
        let views = rt.state.settings.borrow().views;
        advance(&mut rt, 60);
        assert_eq!(views, rt.state.settings.borrow().views);
        assert_eq!(get(&rt, "7").rect[0], x + 15.);
        assert!(!rt.state.settings.borrow().active);
        assert!(rt.wake_deadline().is_none());
    }

    #[test]
    fn first_frame_moves_even_after_idle_without_charging_the_idle_gap() {
        let mut rt = fixture(false);
        let x = get(&rt, "7").rect[0];
        let y = get(&rt, "2").rect[1];
        // Like a scheduled patch, commit on the next poll after a long rest.
        rt.state.replay.push_back((1., patch(state(true))));
        rt.frame(5.);
        let dx = get(&rt, "7").rect[0] - x;
        let dy = get(&rt, "2").rect[1] - y;
        assert!(0. < dx && dx < 4., "knob first frame {dx}");
        assert!(0. < dy && dy < 10., "indicator first frame {dy}");
    }

    #[test]
    fn enabling_reduce_motion_during_a_glide_lands_the_current_targets() {
        let mut rt = fixture(false);
        let x = get(&rt, "7").rect[0];
        change(&mut rt, true);
        rt.set_system_reduced_motion(true);
        advance(&mut rt, 2);
        assert_eq!(get(&rt, "2").rect, get(&rt, "4").rect);
        assert_eq!(get(&rt, "7").rect[0], x + 15.);
        assert!(!rt.state.settings.borrow().active);
    }

    #[test]
    fn retargets_without_jumping_and_clears_dropped_bindings() {
        let mut rt = fixture(false);
        change(&mut rt, true);
        let y = get(&rt, "2").rect[1];
        rt.update(|tree, _| tree.receive(patch(state(false))));
        advance(&mut rt, 1);
        assert!((get(&rt, "2").rect[1] - y).abs() < 12.);
        advance(&mut rt, 100);
        assert_eq!(get(&rt, "2").rect, get(&rt, "3").rect);
        rt.state.apply(Patch {
            put: vec![],
            drop: vec![1, 2, 3, 4, 5, 6, 7],
        });
        let player = rt.state.settings.borrow();
        assert!(player.bindings.is_empty() && player.knobs.is_empty());
    }
    #[test]
    fn hover_is_local_and_respects_the_system_setting() {
        for reduced in [true, false] {
            let mut rt = fixture(reduced);
            rt.update(|tree, tx| {
                tree.hot = Some(4);
                tx.instant()
            });
            advance(&mut rt, 100);
            let expected = if reduced { 1. } else { 1.06 };
            assert!((get(&rt, "5").scale - expected).abs() < 0.001);
            rt.update(|tree, tx| {
                tree.hot = None;
                tx.instant()
            });
            advance(&mut rt, 100);
            assert_eq!(get(&rt, "5").scale, 1.);
        }
    }
}
