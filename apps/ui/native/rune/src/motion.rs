use super::{Item, Patch, Tree};
use rune::{El, Spring, SpringPair, Transition, Vec2};

impl Item {
    fn presence(&self) -> bool {
        self.attrs.contains_key("layer")
            || self.attrs.contains_key("panel")
            || self.attrs.contains_key("actions")
            || self.class("little-arc-page")
            || self.class("little-arc-said")
            || self.class("little-arc-toast")
            || self.class("peek-card")
    }

    pub(super) fn with_motion(&self, el: El, reduced: bool) -> El {
        // The cover has its own AppKit fade and Rune scene clock. An
        // inherited presence transition here would fade it a second time.
        if reduced || self.class("intro-layer") {
            return el.transition(Transition::none()).instant_changes();
        }
        let has = self.tokens("class");
        if self.attrs.contains_key("widget") {
            return el.animated_changes().motion(Spring::new(0.16, 0.));
        }
        let enter = |scale, x, y, dy| {
            Transition::scale_anchor(scale, Vec2::new(x, y)).combined(Transition::offset(0., dy))
        };
        let (effect, duration, bounce, exit) = if has("new-menu") {
            (enter(0.94, 0.9, 1., 5.), 0.17, 0.04, 0.11)
        } else if has("bark-menu") || self.attrs.contains_key("actions") {
            (enter(0.96, 0., 0., -3.), 0.15, 0., 0.10)
        } else if let Some(tip) = self
            .attrs
            .get("siteCard")
            .and_then(|v| v.parse::<f32>().ok())
        {
            (enter(0.92, tip, 0., -1.), 0.22, 0., 0.15)
        } else if has("site-popover") || has("icon-picker") {
            (enter(0.955, 0.5, 0., -5.), 0.18, 0.04, 0.12)
        } else if has("te-popover") {
            (enter(0.96, 0.5, 0.5, 6.), 0.22, 0.14, 0.13)
        } else if has("dl-card") {
            (enter(0.95, 0., 1., 6.), 0.2, 0.06, 0.12)
        } else if has("little-arc-toast") {
            return el.animated_changes().transition(
                Transition::asymmetric(enter(0.92, 0.5, 0.5, 6.), enter(0.98, 0.5, 0.5, 2.))
                    .springs(SpringPair::new(
                        Spring::new(0.32, 0.14),
                        Spring::new(0.14, 0.),
                    )),
            );
        } else if has("little-arc-page")
            || has("little-arc-said")
            || has("palette-backdrop")
            || has("peek-scrim")
            || has("arc-scrim")
            || has("te-outside")
        {
            (Transition::opacity(), 0.14, 0., 0.11)
        } else if has("peek-card") || has("settings") || has("arc-sheet") {
            (enter(0.975, 0.5, 0.5, 7.), 0.22, 0.06, 0.13)
        } else if self.attrs.contains_key("panel") {
            (enter(0.97, 0.5, 0.12, -4.), 0.18, 0., 0.10)
        } else {
            return el;
        };
        el.transition(effect.springs(SpringPair::new(
            Spring::new(duration, bounce),
            Spring::new(exit, 0.),
        )))
        .instant_changes()
    }
}
impl Tree {
    // Draw only the panes under the fingers. The outgoing profile remains
    // mounted and inert while the target settles into its final position.
    pub(super) fn sliding_track(&self, item: &Item, env: super::DrawEnv, span: f32) -> El {
        let number = |key: &str| item.attrs.get(key).and_then(|v| v.parse::<f32>().ok());
        let origin = number("origin").unwrap_or_default();
        let position = number("position").unwrap_or(origin);
        let mut track = rune::col().clip_rounded(0.);
        for (i, &key) in item.children.iter().enumerate() {
            let i = i as f32;
            if (i - origin).abs() > 1. || (i - origin) * (position - origin) < 0. {
                continue;
            }
            let mut pane = self
                .element(key, env)
                .absolute(0., 0.)
                .w_full()
                .h_full()
                .offset((i - position) * span, 0.)
                .offset_motion(Spring::new(0.26, 0.));
            if self.nodes[&key].attrs.contains_key("hidden") {
                pane = pane.inert();
            }
            track = track.child(pane);
        }
        track
    }

    // Animate changes to surface visibility and live controls. Typing, scroll
    // and high-frequency data patches must not restart presence or ease layout.
    pub(super) fn moves(&self, patch: &Patch) -> bool {
        patch.put.iter().any(|next| {
            let prev = self.nodes.get(&next.id);
            next.attrs.contains_key("settle")
                || (next.presence()
                    && prev.is_none_or(|old| {
                        old.attrs.contains_key("hidden") != next.attrs.contains_key("hidden")
                    }))
                || ["switch", "progress", "stepOffset"].iter().any(|&key| {
                    next.attrs.contains_key(key)
                        && prev.is_some_and(|old| old.attrs.get(key) != next.attrs.get(key))
                })
        }) || patch
            .drop
            .iter()
            .any(|id| self.nodes.get(id).is_some_and(Item::presence))
    }
}

// Keep the rays together on Rune's presentation clock. Drawing the burst
// over the control leaves its measured size and hit rectangle unchanged.
pub(super) fn burst(ink: rune::Color, reduced: bool) -> El {
    let overlay = rune::col()
        .absolute(0., 0.)
        .w_full()
        .h_full()
        .items_center()
        .justify_center()
        .inert()
        .a11y_hidden();
    if reduced {
        return overlay;
    }
    const SPARK: &[rune::Beat] = &[
        rune::Beat::new(0.).scale(0.55).opacity(0.),
        rune::Beat::new(0.08).scale(0.72),
        rune::Beat::new(0.42).scale(1.12).opacity(0.),
    ];
    let mut rays = rune::col().w(20.).h(20.);
    for i in 0..8 {
        let angle = i as f32 * std::f32::consts::FRAC_PI_4;
        let (x, y) = angle.sin_cos();
        rays = rays.child(
            rune::col()
                .absolute(9. + x * 16., 7. + y * 16.)
                .w(2.)
                .h(6.)
                .radius(1.)
                .fill(ink)
                .rotate(-angle),
        );
    }
    overlay.child(rays.key("rays").sequence(rune::Sequence::new(SPARK)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    fn item(id: u64, attrs: &[(&str, &str)], children: &[u64]) -> Item {
        Item {
            id,
            attrs: attrs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
            tag: if id == 0 { "root" } else { "div" }.into(),
            text: None,
            children: children.to_vec(),
            version: 0,
            gradient: None,
        }
    }
    fn scene(put: Vec<Item>, reduced: bool) -> Runtime<Tree> {
        let mut tree = Tree::default();
        tree.apply(Patch { put, drop: vec![] });
        let mut rt = Runtime::new(tree, crate::view, (320., 240.), Env::new(true, 2.));
        rt.set_system_reduced_motion(reduced);
        rt.frame(0.);
        advance(&mut rt, 90);
        rt
    }
    fn advance(rt: &mut Runtime<Tree>, count: usize) {
        for _ in 0..count {
            rt.frame(1. / 144.);
        }
    }
    fn change(rt: &mut Runtime<Tree>, put: Vec<Item>) {
        rt.update(move |tree, tx| {
            let patch = Patch { put, drop: vec![] };
            assert!(tree.moves(&patch));
            tree.apply(patch);
            tx.animated()
        });
        advance(rt, 6)
    }
    #[test]
    fn virtual_rows_follow_child_patches_theme_changes_and_reordering() {
        let mut rows: Vec<_> = (3..48).collect();
        let list = |keys: &[u64]| item(2, &[("virtual", "1")], keys);
        let window = |ink: &str| {
            item(
                1,
                &[
                    ("class", "app tab-scroll"),
                    ("width", "300"),
                    ("height", "220"),
                    ("ink-text", ink),
                ],
                &[2],
            )
        };
        let title = |id, name: &str| {
            let mut label = item(id, &[("color", "ink-text")], &[]);
            label.text = Some(name.to_string());
            label
        };
        let mut put = vec![item(0, &[], &[1]), window("#111111"), list(&rows)];
        for &id in &rows {
            put.push(item(id, &[("height", "36")], &[id + 100]));
            put.push(title(id + 100, "Old"));
        }
        let mut rt = scene(put, false);
        let element = |rt: &Runtime<Tree>, key: &str| {
            rt.elements()
                .into_iter()
                .find(|e| e.key.as_deref() == Some(key))
                .unwrap()
        };
        let before = element(&rt, "103");
        assert!(before.rect[1] < element(&rt, "104").rect[1]);
        assert_eq!(before.text.as_deref(), Some("Old"));
        rt.update(|tree, tx| {
            tree.apply(Patch {
                put: vec![title(103, "New")],
                drop: vec![],
            });
            tx.instant();
        });
        advance(&mut rt, 2);
        assert_eq!(element(&rt, "103").text.as_deref(), Some("New"));
        rows.swap(0, 1);
        rt.update(|tree, tx| {
            tree.apply(Patch {
                put: vec![window("#eeeeee"), list(&rows)],
                drop: vec![],
            });
            tx.instant();
        });
        advance(&mut rt, 90);
        let after = element(&rt, "103");
        let other = element(&rt, "104");
        assert!(
            after.rect[1] > other.rect[1],
            "{:?} and {:?}, initially {:?}",
            after.rect,
            other.rect,
            before.rect
        );
        assert_ne!(before.text_color, after.text_color);
        assert_eq!(after.text.as_deref(), Some("New"));
    }

    #[test]
    fn menu_motion_does_not_override_keyboard_navigation() {
        let row = item(
            2,
            &[
                ("class", "new-menu-row"),
                ("events", "mouseenter mouseleave click"),
                ("width", "120"),
                ("height", "32"),
            ],
            &[],
        );
        let mut rt = scene(
            vec![
                item(0, &[], &[1]),
                item(1, &[("layer", "1"), ("hidden", "1")], &[2]),
                row,
            ],
            false,
        );
        rt.pointer_move(20., 10.);
        change(&mut rt, vec![item(1, &[("layer", "1")], &[2])]);
        advance(&mut rt, 40);
        assert!(rt.state.pointed_row.is_none());
        let (x, y) = rt.find("2").unwrap();
        rt.pointer_move(x, y);
        advance(&mut rt, 1);
        assert_eq!(rt.state.pointed_row, Some(2));
        rt.state.pointed_row = None;
        advance(&mut rt, 40);
        assert!(rt.state.pointed_row.is_none());
        rt.pointer_move(x + 1., y);
        advance(&mut rt, 1);
        assert_eq!(rt.state.pointed_row, Some(2));
    }

    #[test]
    fn panel_appears_and_exits_without_restarting_on_edits() {
        let layer = || item(1, &[("layer", "1")], &[2]);
        let hidden = || item(1, &[("layer", "1"), ("hidden", "1")], &[2]);
        let panel = || {
            item(
                2,
                &[
                    ("class", "te-popover"),
                    ("panel", "1"),
                    ("width", "200"),
                    ("height", "140"),
                ],
                &[],
            )
        };
        for reduced in [false, true] {
            let mut rt = scene(vec![item(0, &[], &[1]), hidden(), panel()], reduced);
            assert!(rt.find("2").is_none());
            change(&mut rt, vec![layer()]);
            let alpha = rt.presented("2").unwrap().1;
            if reduced {
                assert_eq!(alpha, 1.)
            } else {
                assert!(alpha > 0. && alpha < 1., "enter {alpha}")
            }
            assert!(!rt.state.moves(&Patch {
                put: vec![panel()],
                drop: vec![]
            }));
            advance(&mut rt, 80);
            assert_eq!(rt.presented("2").unwrap().1, 1.);
            change(&mut rt, vec![hidden()]);
            if !reduced {
                let alpha = rt.presented("2").unwrap().1;
                assert!(alpha > 0. && alpha < 1., "exit {alpha}");
            }
            advance(&mut rt, 80);
            assert!(rt.presented("2").is_none());
        }
    }

    #[test]
    fn little_arc_replays_confirmations_and_rests_without_rays() {
        for reduced in [false, true] {
            let parent = |key| item(1, &[("class", "little-arc-said")], &[key]);
            let toast = |id| item(id, &[("class", "little-arc-toast"), ("height", "26")], &[4]);
            let mut rt = scene(
                vec![
                    item(0, &[], &[1]),
                    parent(2),
                    toast(2),
                    item(4, &[("class", "spark")], &[]),
                ],
                reduced,
            );
            change(&mut rt, vec![parent(3), toast(3)]);
            let opacity = rt.presented("3").unwrap().1;
            if reduced {
                assert_eq!(opacity, 1.);
                assert!(rt.presented("rays").is_none());
            } else {
                assert!(opacity > 0. && opacity < 1., "replay {opacity}");
                advance(&mut rt, 10);
                assert!(rt.presented("rays").unwrap().1 > 0.);
                advance(&mut rt, 90);
                assert_eq!(rt.presented("rays").unwrap().1, 0.);
            }
        }
    }

    #[test]
    fn swiping_tracks_the_fingers_then_springs_to_the_neighbor() {
        let track = |p| {
            item(
                1,
                &[
                    ("class", "profile-track"),
                    ("span", "320"),
                    ("origin", "0"),
                    ("position", p),
                    ("grow", "1"),
                ],
                &[2, 3],
            )
        };
        let mut rt = scene(
            vec![
                item(0, &[], &[1]),
                track("0.25"),
                item(2, &[], &[]),
                item(3, &[("hidden", "1")], &[]),
            ],
            false,
        );
        let left = |rt: &Runtime<Tree>, id| rt.presented(id).unwrap().0[0];
        assert_eq!(left(&rt, "2"), -80.);
        assert_eq!(left(&rt, "3"), 240.);
        let mut land = track("1");
        land.attrs.insert("settle".into(), "1".into());
        change(&mut rt, vec![land]);
        assert!(left(&rt, "3") > 0. && left(&rt, "3") < 240.);
        advance(&mut rt, 90);
        assert_eq!(left(&rt, "3"), 0.);
    }

    #[test]
    fn progress_and_toggle_move_and_reverse_in_place() {
        let controls = |percent, mode| {
            vec![
                item(
                    2,
                    &[("progress", percent), ("width", "200"), ("height", "5")],
                    &[],
                ),
                item(
                    3,
                    &[("switch", mode), ("axis", "row"), ("height", "28")],
                    &[],
                ),
            ]
        };
        for reduced in [false, true] {
            let mut put = vec![
                item(0, &[], &[1]),
                item(1, &[("widget", "sidebar")], &[2, 3]),
            ];
            put.extend(controls("25", "off"));
            let mut rt = scene(put, reduced);
            let measure = |rt: &Runtime<Tree>| {
                (
                    rt.presented("progress-fill").unwrap().0[2],
                    rt.presented("switch-thumb").unwrap().0[0],
                )
            };
            let (width, x) = measure(&rt);
            assert_eq!(width, 50.);
            change(&mut rt, controls("75", "on"));
            let (w, y) = measure(&rt);
            if reduced {
                assert_eq!((w, y), (150., x + 12.))
            } else {
                assert!(
                    w > 50. && w < 150. && y > x && y < x + 12.,
                    "{w}, {x} to {y}"
                )
            }
            change(&mut rt, controls("25", "off"));
            advance(&mut rt, 90);
            assert_eq!(measure(&rt), (width, x));
        }
    }
}
