//! Whether a Chromium page is heard, for its tab's sound indicator (`Audio` in `transport.ts`), as WebKit's
//! pages say from `_isPlayingAudio`. CEF tells only an `AudioHandler` that a page plays, and one takes the
//! sound from the speakers, so the page says it instead: the shell's sound script (`sound-page.ts`), which
//! runs in every frame beside the media player's, tells through the media player's binding whether a
//! media element of the frame is playing with its sound on. A page is heard while any frame of its
//! document is.

use super::*;

thread_local! {
    /// The frames heard in each page's document, by the shell's page and the frame's own name for itself.
    static HEARD: RefCell<HashMap<i64, HashSet<String>>> = RefCell::new(HashMap::new());
}

/// The longest name a frame gives itself.
const FRAME_LIMIT: usize = 64;
/// The most frames of a page kept as heard.
const FRAMES_LIMIT: usize = 256;

/// What a frame of the page `id` said of its sound: `{ frame, audible }`. The page's own scripts can call
/// the binding too, and say only what a frame could.
pub(crate) fn said(id: i64, payload: Option<&Value>) {
    let Some(payload) = payload else { return };
    let (Some(frame), Some(audible)) = (
        payload.get("frame").and_then(Value::as_str),
        payload.get("audible").and_then(Value::as_bool),
    ) else {
        return;
    };
    if frame.is_empty() || frame.len() > FRAME_LIMIT {
        return;
    }
    let change = HEARD.with(|heard| {
        let mut heard = heard.borrow_mut();
        let frames = heard.entry(id).or_default();
        let was = !frames.is_empty();
        if audible {
            // A page that names more frames than it could have is heard already.
            if frames.len() < FRAMES_LIMIT {
                frames.insert(frame.to_owned());
            }
        } else {
            frames.remove(frame);
        }
        let now = !frames.is_empty();
        if !now {
            heard.remove(&id);
        }
        (was != now).then_some(now)
    });
    if let Some(audible) = change {
        emit("Audio", id, json!({ "audible": audible }));
    }
}

/// The page `id` has another document: nothing of the last one is heard any more.
pub(crate) fn reset(id: i64) {
    if HEARD.with(|heard| heard.borrow_mut().remove(&id)).is_some() {
        emit("Audio", id, json!({ "audible": false }));
    }
}

/// The page `id` is gone, or its renderer is: it is said of no more (the shell hears nothing after).
pub(crate) fn forget(id: i64) {
    HEARD.with(|heard| heard.borrow_mut().remove(&id));
}
