use super::Item;
use rune::{Key, KeyEvent, TextEdit};
use std::collections::VecDeque;
use std::hash::{BuildHasher, RandomState};

// Effect can acknowledge a keystroke after Rune has already drawn the next
// one. Ignore echoes without keeping copies of text (including passwords).
#[derive(Default)]
pub(super) struct Echoes {
    hash: RandomState,
    pending: VecDeque<u64>,
}

impl Echoes {
    pub fn record(&mut self, value: &str) {
        if self.pending.len() == 32 {
            self.pending.pop_front();
        }
        self.pending.push_back(self.hash.hash_one(value));
    }

    pub fn accept(&mut self, value: &str) -> bool {
        let key = self.hash.hash_one(value);
        while let Some(pending) = self.pending.pop_front() {
            if pending == key {
                return true;
            }
        }
        false
    }
}

pub(super) fn handled(node: &Item, edit: &TextEdit, e: &KeyEvent) -> Option<&'static str> {
    let plain = !e.mods.shift && !e.mods.cmd && !e.mods.ctrl && !e.mods.alt;
    let complete = plain && node.attrs.contains_key("completion");
    let navigate = plain && node.attrs.contains_key("navigate");
    match e.key {
        Key::Up if navigate => Some("ArrowUp"),
        Key::Down if navigate => Some("ArrowDown"),
        Key::Tab if complete => Some("Tab"),
        Key::Right if complete && edit.focus == edit.text.len() && edit.anchor == edit.focus => {
            Some("ArrowRight")
        }
        Key::Enter if node.tag != "textarea" || e.mods.cmd || e.mods.ctrl => Some("Enter"),
        Key::Escape => Some("Escape"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_edits_can_outrun_or_coalesce_their_acknowledgements() {
        let mut echoes = Echoes::default();
        for word in ["a", "ap", "app"] {
            echoes.record(word)
        }
        assert!(echoes.accept("a"));
        assert!(echoes.accept("app"));
        assert!(!echoes.accept("ap"));
        echoes.record("appl");
        assert!(!echoes.accept("apple.com"));
        assert!(!echoes.accept("appl"));
    }
}
