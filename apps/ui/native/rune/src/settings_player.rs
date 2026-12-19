//! Only the Settings document supplies bindings. Rune owns layout,
//! gradients, shadows, text, focus, scrolling, hit testing and the window palette.
//! The linked sheets own the indicator, tile poses and switches.
use crate::{HashMap, Id, Item, Patch, Tree, paint::Corner};
use rune::{Curve, Cx, Easing, El, Live, Spring, Tx};
use std::sync::LazyLock;
use tessera_slice::{Facts, Paint, Scene};

const NAV: &str = include_str!(concat!(env!("OUT_DIR"), "/nav.json"));
const TILE: &str = include_str!(concat!(env!("OUT_DIR"), "/tile.json"));
const SWITCH: &str = include_str!(concat!(env!("OUT_DIR"), "/switch.json"));

// These 28pt tiles move less than 1.5pt at a corner per property. Rune's
// default 1e-5 transform tolerance keeps the window drawing long past that
// movement's visible end. Bake one unit response per authored spring. The
// 2% position envelope bounds the remaining travel to 0.03pt per property.
struct TileCurve {
    seconds: f32,
    stops: Vec<[f32; 2]>,
}

impl TileCurve {
    fn new(spring: Spring) -> Self {
        let seconds = spring.settling_duration(0.02);
        // Keep interpolation error low even for springs that finish in 120 ms.
        let steps = (seconds * 360.).ceil().max(1.) as usize;
        let mut stops = Vec::with_capacity(steps + 1);
        for i in 0..steps {
            let t = i as f32 / steps as f32;
            stops.push([t, spring.sample(0., 0., 1., t * seconds).0]);
        }
        stops.push([1., 1.]);
        Self { seconds, stops }
    }

    fn animation(&'static self) -> Curve {
        // Rune adds overlapping target deltas, preserving the previous
        // response on a reversal. The tile scene itself has no second clock.
        Curve::tween(self.seconds, Easing::Piecewise(&self.stops))
    }
}

static SPRINGS: LazyLock<(TileCurve, TileCurve)> = LazyLock::new(|| {
    #[derive(serde::Deserialize)]
    struct Physics {
        k: f32,
        c: f32,
    }
    #[derive(serde::Deserialize)]
    struct Motion {
        scale: Physics,
        turn: Physics,
    }
    let spec: Motion =
        serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/tile-springs.json")))
            .expect("linked tile springs");
    let spring = |p: Physics| TileCurve::new(Spring::from_stiffness_damping(p.k, p.c, 1.));
    (spring(spec.scale), spring(spec.turn))
});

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
    scale: Option<Live<f32>>,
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
            scale: matches!(part, Part::Tile(_)).then(|| Live::new(1.)),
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
        if !matches!(self.part, Part::Tile(_))
            && self.last.is_some()
            && self.last != Some(next)
            && !next.reduce
        {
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
        if let Some(scale) = &self.scale {
            let target = self.scene.nodes().next().expect("tile").scale as f32;
            if self.last.is_none() || next.reduce {
                scale.snap(target);
            } else {
                scale.set(target);
            }
        }
        self.last = Some(next);
    }
}

#[derive(Default)]
pub(super) struct Player {
    bindings: HashMap<Id, Binding>,
    knobs: HashMap<Id, Id>,
    now: f64,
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
            // The linked sheet replaces these fallback motion writers. A
            // property must be interpolated exactly once.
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

    pub(super) fn has_tile(&self, row: &Item) -> bool {
        !self.bindings.is_empty()
            && row.children.iter().any(|id| {
                self.bindings
                    .get(id)
                    .is_some_and(|b| b.part == Part::Tile(row.id))
            })
    }

    pub(super) fn poll(&mut self, now: f64, tx: &mut Tx) {
        self.now = now * 1000.;
        // The document already requests a view for a patch. Only an active
        // live binding needs to be sampled between commits.
        if self.active && !self.dirty {
            self.active = false;
            for binding in self.bindings.values_mut().filter(|b| b.active) {
                if let Some(input) = binding.last {
                    binding.advance(self.now, input);
                }
                self.active |= binding.active;
            }
        }
        if self.active || self.dirty {
            tx.wake_after(std::time::Duration::ZERO);
        }
        self.dirty = false;
    }

    pub(super) fn sample(&mut self, tree: &Tree, cx: &Cx<Tree>) {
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
        el = el.w(w).h(h).opacity(n.opacity as f32);
        // A changing static scale keeps Rune rasterizing for an extra 100 ms.
        // A live scale uses the same native curve and rests with its last sample.
        if let Some(target) = &binding.scale {
            let (scale, turn) = &*SPRINGS;
            return el
                .animated_changes()
                .rotate((n.turn as f32).to_radians())
                .rotate_motion(turn.animation())
                .live_scale(target.smooth_with(scale.animation()));
        }
        el = el.instant_changes();
        match (&binding.rect, &binding.knob, slot) {
            (Some(rect), _, _) => el.offset(0., 0.).live_rect(rect),
            (_, Some(knob), 1) => el.live_offset(knob),
            _ => el,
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
        rt.update(move |tree, _| {
            tree.receive(patch(serde_json::json!([track])));
            // A fallback switch would start a second, longer color animation.
            assert_eq!(tree.moving, Some(crate::motion::Pace::Still));
        });
        advance(&mut rt, 4);
        let mid = get(&rt, "7").rect[0];
        assert!(x < mid && mid < x + 15.);
        let commits = rt.stats.commits;
        // Allow 250 ms in total for the 200 ms glide and its last wake.
        advance(&mut rt, 26);
        assert!(!rt.animating);
        assert_eq!(commits, rt.stats.commits);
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
        assert!((turn(&rt) + 4.).abs() < 0.001);
        assert!(!rt.presented_pose("5").unwrap().moving());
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

    fn turn(rt: &Runtime<Tree>) -> f32 {
        rt.presented_pose("5").unwrap().rotation().to_degrees()
    }

    #[test]
    fn bounded_spring_preserves_the_authored_overshoot_and_settles() {
        let spring = Spring::from_stiffness_damping(5145., 105., 1.);
        let mut peak: f32 = 0.;
        let curve = &SPRINGS.1;
        let easing = Easing::Piecewise(&curve.stops);
        for frame in 0..240 {
            let t = frame as f32 / 240.;
            let expected = spring.sample(0., 0., 1., t).0;
            let actual = easing.eval((t / curve.seconds).min(1.));
            peak = peak.max(actual);
            assert!((expected - actual).abs() < 0.01, "response at {t}s");
        }
        assert!(peak > 1.03 && curve.seconds < 0.125);
    }

    #[test]
    fn selection_runs_native_springs_and_measured_glide_without_rebuilding() {
        let mut rt = fixture(false);
        // Only change the rows. A simultaneous switch or fallback indicator
        // change could otherwise mask a missing selection trigger.
        let mut rows = patch(state(true));
        rows.put.retain(|row| matches!(row.id, 3 | 4));
        rt.update(move |tree, _| tree.receive(rows));
        advance(&mut rt, 5);
        let commits = rt.stats.commits;
        let scale = get(&rt, "5").scale;
        assert!(scale > 1. && scale < 1.06, "scale {scale}");
        assert!((-4.0..0.).contains(&turn(&rt)), "turn {}", turn(&rt));
        advance(&mut rt, 8);
        assert!(get(&rt, "5").scale > scale);
        advance(&mut rt, 35);
        assert!(!rt.presented_pose("5").unwrap().moving());
        assert!((turn(&rt) + 4.).abs() < 0.001);
        assert_eq!(get(&rt, "2").rect, get(&rt, "4").rect);
        assert_eq!(commits, rt.stats.commits);
        assert!(rt.wake_deadline().is_none());
    }

    #[test]
    fn hover_and_leave_rest_with_the_highlight_at_60_and_120_hz() {
        for hz in [60, 120] {
            let mut rt = fixture(false);
            let (x, y) = rt.find("4").unwrap();
            for (px, py, raised) in [(x + 24., y, true), (300., 200., false)] {
                rt.pointer_move(px, py);
                rt.frame(1. / f64::from(hz));
                let commits = rt.stats.commits;
                let mut peak = 0_f32;
                // Allow one frame after the 120 ms highlight, including rounding.
                for _ in 0..(hz * 120 + 999) / 1000 {
                    let rotation = turn(&rt) / -4.;
                    let scale = (get(&rt, "5").scale - 1.) / 0.06;
                    assert!(
                        (scale - rotation).abs() < 0.001,
                        "scale {scale}, turn {rotation}"
                    );
                    peak = peak.max(if raised { rotation } else { 1. - rotation });
                    rt.frame(1. / f64::from(hz));
                }
                assert!(peak > 1.02, "lost overshoot at {hz} Hz");
                assert_eq!(commits, rt.stats.commits);
                assert!(!rt.animating, "extra frames at {hz} Hz");
                assert!(rt.wake_deadline().is_none());
                assert_eq!(get(&rt, "5").scale, if raised { 1.06 } else { 1. });
                assert_eq!(turn(&rt), if raised { -4. } else { 0. });
            }
        }
    }

    #[test]
    fn pointer_hover_springs_locally_and_reverses_without_sampling_the_document() {
        for reduced in [true, false] {
            let mut rt = fixture(reduced);
            // Hover the row away from its tile, as on a Settings label.
            let (x, y) = rt.find("4").unwrap();
            rt.pointer_move(x + 24., y);
            advance(&mut rt, 5);
            assert_eq!(rt.state.hot, Some(4));
            let commits = rt.stats.commits;
            let angle = turn(&rt);
            if reduced {
                assert_eq!(angle, 0.);
                assert_eq!(get(&rt, "5").scale, 1.);
            } else {
                assert!((-4.0..0.).contains(&angle), "turn {angle}");
                assert!(get(&rt, "5").scale > 1.);
            }
            assert!(!rt.state.settings.borrow().active);
            advance(&mut rt, 1);
            assert_eq!(commits, rt.stats.commits);
            let current = turn(&rt);
            if !reduced {
                assert!(current < angle);
            }
            rt.pointer_move(300., 200.);
            advance(&mut rt, 1);
            assert!((current - turn(&rt)).abs() < 1.);
            let commits = rt.stats.commits;
            advance(&mut rt, 16);
            assert!(!rt.animating);
            assert_eq!(get(&rt, "5").scale, 1.);
            assert_eq!(turn(&rt), 0.);
            assert_eq!(commits, rt.stats.commits);
            assert!(rt.wake_deadline().is_none());
        }
    }

    // The corresponding document test records the actual incremental overlay,
    // including the Settings sheet's instant subtree and the application palette.
    #[test]
    #[ignore = "requires BARK_SETTINGS_REPLAY from the Settings document test"]
    fn replay_settings_without_motion_only_commits() {
        let dir = std::path::PathBuf::from(std::env::var_os("BARK_SETTINGS_REPLAY").unwrap());
        for (width, height) in [(1440, 900), (640, 720)] {
            let file = dir.join(format!("{width}x{height}.patch"));
            let mut tree = Tree::default();
            let mut gradients = crate::Gradients::default();
            let mut at = None;
            for line in std::fs::read_to_string(file).unwrap().lines() {
                if let Some(t) = line.strip_prefix("at ") {
                    at = Some(t.parse::<f64>().unwrap());
                } else {
                    let patch = gradients.decode(line).unwrap();
                    if let Some(t) = at {
                        tree.replay.push_back((t, patch));
                    } else {
                        tree.apply(patch);
                    }
                }
            }
            let tile = tree
                .settings
                .borrow()
                .bindings
                .iter()
                .find_map(|(&id, b)| {
                    let Part::Tile(row) = b.part else { return None };
                    (tree.nodes[&row].attrs.get("label")? == "Profiles").then(|| id.to_string())
                })
                .expect("Profiles tile");
            let mut rt = Runtime::new(
                tree,
                crate::view,
                (width as f32, height as f32),
                Env::new(false, 1.),
            );
            rt.poll = Some(crate::motion::poll);
            rt.frame(0.);
            let mut extra = 0;
            let mut animating = usize::from(rt.animating);
            let mut moving = false;
            let mut selected = false;
            for _ in 1..432 {
                let revision = rt.state.revision;
                let commits = rt.stats.commits;
                rt.frame(1. / 120.);
                animating += usize::from(rt.animating);
                if rt.state.revision == revision {
                    extra += rt.stats.commits - commits;
                }
                let angle = rt.presented_pose(&tile).unwrap().rotation().to_degrees();
                moving |= (-3.9..-0.1).contains(&angle);
                selected |= (angle + 4.).abs() < 0.001;
            }
            eprintln!(
                "{width}x{height}: {} commits, {extra} between patches, {animating} animating frames",
                rt.stats.commits
            );
            assert!(moving && selected && rt.state.replay.is_empty());
            assert_eq!(extra, 0, "a motion sample rebuilt the Settings document");
            assert!(
                !rt.animating,
                "the document should be at rest after the final patch"
            );
        }
    }
}
