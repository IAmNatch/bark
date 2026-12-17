use super::contract::cls;
use super::{Item, Tree};
use serde_json::{Value, json};

impl Item {
    pub(super) fn drop_value(&self) -> Option<&'static str> {
        let value = if self.class(cls::SPLIT_PANES) {
            "split-panes"
        } else if self.tokens("events")("drop") {
            ""
        } else {
            return None;
        };
        if ["hidden", "disabled", "inert"]
            .iter()
            .any(|key| self.attrs.contains_key(*key))
        {
            return None;
        }
        Some(value)
    }
}

impl Tree {
    pub(super) fn drop_at(&self, kind: &str, point: [f32; 2]) {
        if let Some(event) = self.drop_event(kind, point) {
            println!("event {event}");
        }
    }

    fn drop_event(&self, kind: &str, [x, y]: [f32; 2]) -> Option<Value> {
        // Input can arrive after a patch but before the next layout. The old
        // bounds can still cover a live target underneath a removed row.
        for (id, bounds) in self.targets.borrow().iter().rev() {
            let rect @ [l, t, w, h] = bounds.get();
            if x >= l
                && x < l + w
                && y >= t
                && y < t + h
                && let Some(value) = self.nodes.get(id).and_then(Item::drop_value)
            {
                return Some(json!({
                    "kind":kind, "id":id, "x":x-l, "y":y-t, "rect":rect, "value":value
                }));
            }
        }
        // Leaving the last target clears the split preview.
        (kind == "dragover").then(|| json!({"kind":kind,"id":0}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Id, Live, Patch};

    fn item(id: Id, attrs: Value) -> Item {
        serde_json::from_value(json!({"id":id,"tag":"div","attrs":attrs,"children":[]})).unwrap()
    }

    #[test]
    fn drag_across_a_patch_that_removed_the_target() {
        let mut tree = Tree::default();
        tree.apply(Patch {
            put: vec![
                item(1, json!({"class":"split-panes"})),
                item(2, json!({"events":"dragover drop"})),
            ],
            drop: vec![],
        });
        tree.targets.get_mut().extend([
            (1, Live::new([10., 20., 80., 40.])),
            (2, Live::new([15., 22., 50., 30.])),
        ]);
        let point = [20., 25.];
        assert_eq!(tree.drop_event("dragover", point).unwrap()["id"], 2);
        tree.apply(Patch {
            put: vec![],
            drop: vec![2],
        });
        assert_eq!(
            tree.drop_event("drop", point),
            Some(json!({
                "kind":"drop", "id":1, "x":10., "y":5., "rect":[10.,20.,80.,40.], "value":"split-panes"
            }))
        );
        tree.apply(Patch {
            put: vec![],
            drop: vec![1],
        });
        assert_eq!(
            tree.drop_event("dragover", point),
            Some(json!({"kind":"dragover","id":0}))
        );
        assert_eq!(tree.drop_event("drop", point), None);
    }

    #[test]
    fn patch_can_revoke_a_drop_without_removing_the_node() {
        let mut tree = Tree::default();
        tree.targets
            .get_mut()
            .push((1, Live::new([0., 0., 50., 30.])));
        for attrs in [
            json!({"events":"dragover"}),
            json!({"events":"drop","disabled":"1"}),
            json!({"class":"split-panes","hidden":"1"}),
            json!({"class":"split-panes","inert":"1"}),
        ] {
            tree.apply(Patch {
                put: vec![item(1, attrs)],
                drop: vec![],
            });
            assert_eq!(tree.drop_event("drop", [2., 2.]), None);
        }
    }
}
