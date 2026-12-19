use crate::{Id, Tree, fields, write_line};
use rune::{Live, TextEdit};
use serde_json::json;

pub(crate) fn utf16_start(edit: &TextEdit) -> usize {
    edit.text[..edit.anchor.min(edit.focus)]
        .encode_utf16()
        .count()
}
pub(crate) fn utf16_end(edit: &TextEdit) -> usize {
    edit.text[..edit.anchor.max(edit.focus)]
        .encode_utf16()
        .count()
}

// AppKit and Tessera index UTF-16 code units. Rune uses UTF-8 byte offsets.
pub(super) fn byte_at_utf16(text: &str, units: usize) -> usize {
    let mut consumed = 0;
    for (offset, ch) in text.char_indices() {
        consumed += ch.len_utf16();
        if consumed > units {
            return offset;
        }
    }
    text.len()
}

// Checked controls append a request token and, for selection, two UTF-16 offsets.
// Plain IDs from HTML commands and widgets retain their select-all behavior.
pub(super) fn select_range(edit: &mut TextEdit, range: Option<&str>) {
    let Some(range) = range else {
        edit.set_selection(0, edit.text.len());
        return;
    };
    let Some((start, end)) = range.split_once(' ') else {
        return;
    };
    let (Ok(start), Ok(end)) = (start.parse::<usize>(), end.parse::<usize>()) else {
        return;
    };
    let a = byte_at_utf16(&edit.text, start);
    let b = byte_at_utf16(&edit.text, end);
    if a <= b && fields::units(&edit.text[..a]) == start && fields::units(&edit.text[..b]) == end {
        edit.set_selection(a, b);
    }
}

impl Tree {
    // A focus change can leave the window looking exactly as it did. In that case
    // there is no frame-drawn callback. Read Rune's keyboard on the next poll,
    // after it has reconciled the request with the controls still on screen.
    pub(crate) fn poll_field(&mut self, tx: &mut rune::Tx) {
        // Embedded AppKit surfaces read their editor immediately after stepping.
        let Some((id, _)) = &self.field_request else {
            return;
        };
        if cfg!(target_os = "macos") && self.surface != 0 {
            return;
        }
        let focused = tx.focused().and_then(|key| key.parse().ok());
        // A covered window can poll without laying out the pending editor. Wait
        // for its model and the runtime to agree, without asking for focus again.
        let unsettled = self
            .edits
            .get(id)
            .is_some_and(|e| e.focused != (focused == Some(*id)));
        if self.field_polled.is_none_or(|since| {
            unsettled && since.elapsed() < std::time::Duration::from_millis(2500)
        }) {
            self.field_polled
                .get_or_insert_with(std::time::Instant::now);
            tx.wake_after(std::time::Duration::ZERO);
            return;
        }
        self.report_field(focused);
    }

    // Reply only after Rune has stepped. Never echo the editor's contents.
    pub(crate) fn report_field(&mut self, focused: Option<Id>) {
        let Some((id, request)) = self.field_request.take() else {
            return;
        };
        let Some(edit) = self.edits.get(&id) else {
            return;
        };
        write_line(&format!(
            "event {}",
            json!({"surface":self.surface, "id":id, "kind":"fieldReply", "request":request,
                "focused":focused == Some(id), "start":utf16_start(edit), "end":utf16_end(edit)})
        ));
    }

    // Report a field's new text, and remember it to tell its echo from a real change.
    pub(crate) fn edited(&mut self, id: Id) {
        let Some(edit) = self.edits.get(&id) else {
            return;
        };
        let kind = fields::input_type(self.removal.take(), edit.text.len());
        self.echoes.entry(id).or_default().record(&edit.text);
        write_line(&format!(
            "event {}",
            json!({"surface":self.surface,"id":id,"kind":"input","value":edit.text,"inputType":kind,
                "start":utf16_start(edit),"end":utf16_end(edit)})
        ));
    }
    // A handler can outlive its node by one patch, so look the node up again.
    pub(crate) fn activate(&self, id: Id) {
        self.activate_with(id, rune::Mods::default());
    }

    // A press with the modifier keys held as it landed: ⌘- and ⇧-click pick sidebar tabs.
    pub(crate) fn activate_with(&self, id: Id, mods: rune::Mods) {
        let Some(node) = self.nodes.get(&id) else {
            return;
        };
        if node.attrs.contains_key("toggle") {
            self.event(id, "change");
        } else {
            self.event_with(id, "click", Some(mods));
        }
    }

    // What a component asks of one of its parts: focus, select, reveal or blur it.
    // A part reached while the keyboard is driving keeps its ring, as :focus-visible does.
    pub(crate) fn control(&mut self, tx: &mut rune::Tx, op: &str, key: &str) {
        let (key, range) = if let Some((key, data)) = key.split_once(' ') {
            let Ok(id) = key.parse::<Id>() else { return };
            let (request, range) = data
                .split_once(' ')
                .map_or((data, None), |(token, range)| (token, Some(range)));
            if !self.edits.contains_key(&id) || !request.starts_with('r') {
                return;
            }
            self.field_request = Some((id, request.to_owned()));
            self.field_polled = None;
            if op == "blur" && tx.focused() != Some(key) {
                return;
            }
            (key, range)
        } else {
            (key, None)
        };
        match op {
            "scroll" => tx.scroll_into_view(key),
            "blur" => tx.blur(),
            _ => {
                if op == "select"
                    && let Ok(node) = key.parse::<Id>()
                    && let Some(edit) = self.edits.get_mut(&node)
                {
                    select_range(edit, range);
                }
                tx.focus(key, tx.focus_visible());
            }
        }
    }

    // A key as the DOM reports it: to the focused part, or to the document (0)
    // when nothing in the tree took it. The host runs handlers, then defaults.
    pub(crate) fn key(&self, id: Id, name: &str, mods: rune::Mods) {
        let mut event = json!({"surface":self.surface,"id":id,"kind":"keydown","value":name,"shift":mods.shift,"meta":mods.cmd,"alt":mods.alt,"ctrl":mods.ctrl});
        #[cfg(test)]
        self.values
            .borrow_mut()
            .push(format!("keydown {id} {name}"));
        if let Some(rect) = self.anchors.get(&id) {
            event["rect"] = json!(rect.get())
        }
        write_line(&format!("event {event}"));
    }

    pub(crate) fn event_value(&self, id: Id, kind: &str, value: &str) {
        #[cfg(test)]
        self.values
            .borrow_mut()
            .push(format!("{kind} {id} {value}"));
        write_line(&format!(
            "event {}",
            json!({"surface":self.surface,"id":id,"kind":kind,"value":value})
        ));
    }
    pub(crate) fn event(&self, id: Id, kind: &str) {
        self.event_with(id, kind, None);
    }

    pub(crate) fn event_with(&self, id: Id, kind: &str, mods: Option<rune::Mods>) {
        let rect = self.anchors.get(&id).map(Live::get);
        let mut event = json!({"surface":self.surface,"id":id,"kind":kind});
        if let Some(mods) = mods {
            event["shift"] = json!(mods.shift);
            event["meta"] = json!(mods.cmd);
            event["alt"] = json!(mods.alt);
            event["ctrl"] = json!(mods.ctrl);
        }
        // While the sidebar is hidden, a leave says where the pointer went too (`edge-window`).
        if kind == "pointerenter" || kind == "pointerleave" {
            event["x"] = json!(self.pointer[0]);
            event["y"] = json!(self.pointer[1]);
        }
        if let Some(rect) = rect {
            event["rect"] = json!(rect)
        }
        #[cfg(test)]
        {
            let held = mods.unwrap_or_default();
            let meta = if held.cmd { " meta" } else { "" };
            let shift = if held.shift { " shift" } else { "" };
            self.sent.borrow_mut().push(format!("{kind} {id}{meta}{shift}"));
        }
        write_line(&format!("event {event}"));
    }
}

/// Hands the shell a link another app opened with Bark, as an `open-url` line, which it opens in a
/// Little Arc (`linkFromOtherApp` in `links.ts`). One line each: a link that would break it is no link.
#[cfg(target_os = "macos")]
pub(crate) fn open_url(_: &mut Tree, url: &str, _: &mut rune::Tx) {
    if !url.is_empty() && !url.contains(['\n', '\r']) {
        write_line(&format!("open-url {url}"));
    }
}

// A DOM keydown bubbles to the document whatever has focus. Report the keys nothing
// in the tree took and leave them unconsumed, so Rune still scrolls and moves focus.
/// The travel a wheel turn gives the sidebar's profile paging, or `None` for one that scrolls the list:
/// a sideways turn, or a notched wheel's vertical lines with Shift held, which page too even where macOS
/// left them vertical. `precise` tells a trackpad's swipe from a wheel's lines.
pub(crate) fn sideways(dx: f32, dy: f32, precise: bool, shift: bool) -> Option<(f32, f32)> {
    let shifted = !precise && shift && dx == 0. && dy != 0.;
    if dx.abs() <= dy.abs() && !shifted {
        return None;
    }
    Some(if shifted { (-dy, 0.) } else { (-dx, -dy) })
}

pub(crate) fn unhandled_key(tree: &mut Tree, e: &rune::KeyEvent, tx: &mut rune::Tx) -> bool {
    if let Some(name) = fields::document_key(e) {
        // A shortcut names the key as printed on it, as a page's key code does: Shift+Ctrl+2 is
        // ⇧⌘2 (Ctrl standing for ⌘ here), not the ⇧⌘@ the layout types.
        #[cfg(not(target_os = "macos"))]
        {
            let base = e.mods.shift.then(|| tx.key_base()).flatten().map(String::from);
            let key = base.as_deref().unwrap_or(name);
            if bark_desktop::shortcut(key, e.mods.ctrl, e.mods.shift, e.mods.alt) {
                return true;
            }
        }
        #[cfg(target_os = "macos")]
        let _ = tx;
        tree.key(0, name, e.mods);
    }
    false
}
