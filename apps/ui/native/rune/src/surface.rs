// One Rune runtime per native document. AppKit owns the layers and calls the driver only
// on its main thread. The image loader can ask for a new frame from a worker.
use super::{AppSpec, HashMap, ImageCache, RefCell, Tree, backdrop, c_char, c_void, view};
use rune::{Key, KeyEvent, Mods, embed::LayerHost};
use std::ffi::CStr;
use std::sync::Arc;

pub type Driver =
    unsafe extern "C" fn(i32, *mut c_void, *const c_char, f32, f32, f32, *const c_char) -> f64;
unsafe extern "C" {
    fn bark_wake(id: i32);
}

thread_local! {
    static SURFACES: RefCell<HashMap<i32,LayerHost<Tree>>> = RefCell::default();
}

// The pipe reader decodes patches off the main thread. Apply them in the
// same queue as create, focus and disposal, coalescing redraws in SurfaceView.
pub fn patch(id: i32, patch: super::Patch) {
    SURFACES.with_borrow_mut(|hosts| {
        if let Some(host) = hosts.get_mut(&id) {
            let rt = host.runtime_mut();
            let first_pad = rt.state.pad.is_none();
            rt.update(move |tree, tx| {
                let composited = patch.put.iter().any(|item| {
                    item.class("intro-layer")
                        || item.class("intro")
                        || (item.class("palette-layer") && item.class("leaving"))
                });
                if !composited && tree.moves(&patch) {
                    tx.animated()
                } else {
                    tx.instant()
                }
                tree.apply(patch);
            });
            // Upload both colour wheels at first open, before switching modes.
            if first_pad && let Some((dark, _)) = rt.state.pad.as_ref() {
                rt.images.place(&backdrop::color_pad(!dark), [256., 144.]);
            }
            // SAFETY: bark_wake schedules an invalidation on the main queue.
            unsafe { bark_wake(id) }
        }
    })
}

fn key_event(name: &str, flags: u32) -> KeyEvent {
    let cmd = flags & 1 != 0;
    let mods = Mods {
        cmd,
        logo: cmd,
        shift: flags & 2 != 0,
        alt: flags & 4 != 0,
        ctrl: flags & 8 != 0,
    };
    let key = match name {
        "Enter" => Key::Enter,
        "Escape" => Key::Escape,
        "Backspace" => Key::Backspace,
        "Tab" => Key::Tab,
        "ArrowUp" => Key::Up,
        "ArrowDown" => Key::Down,
        "ArrowLeft" => Key::Left,
        "ArrowRight" => Key::Right,
        "Delete" => Key::Delete,
        "Home" => Key::Home,
        "End" => Key::End,
        text if cmd => Key::Command(text.chars().next().unwrap_or_default().to_ascii_lowercase()),
        text => Key::Text(text.to_owned()),
    };
    KeyEvent { key, mods }
}

// AppKit indexes UTF-16 code units. Rune uses UTF-8 byte offsets.
fn byte_at_utf16(text: &str, units: usize) -> usize {
    let mut consumed = 0;
    for (offset, ch) in text.char_indices() {
        consumed += ch.len_utf16();
        if consumed > units {
            return offset;
        }
    }
    text.len()
}

// The two C strings are borrowed for this call. The layer remains alive until "dispose".
pub unsafe extern "C" fn drive(
    id: i32,
    layer: *mut c_void,
    op: *const c_char,
    x: f32,
    y: f32,
    scale: f32,
    data: *const c_char,
) -> f64 {
    let op = unsafe { CStr::from_ptr(op) }.to_str().unwrap_or_default();
    let data = unsafe { CStr::from_ptr(data) }.to_str().unwrap_or_default();
    SURFACES.with_borrow_mut(|hosts| {
        if op == "dispose" {
            hosts.remove(&id);
            return -1.;
        }
        if op == "create" {
            let wake: rune::Waker = Arc::new(move || unsafe { bark_wake(id) });
            let spec = AppSpec::new("Bark surface", (x, y), Tree::default, view);
            let tree = Tree {
                surface: id,
                images: Some(ImageCache::new(wake.clone())),
                grain: Some(backdrop::grain()),
                ..Tree::default()
            };
            // SAFETY: SurfaceView creates and disposes its host around the CAMetalLayer lifetime.
            let mut host = unsafe {
                LayerHost::from_core_animation_layer(layer, &spec, tree, (x, y), scale, false, wake)
            }
            .expect("Rune Metal surface");
            host.runtime_mut().transparent = true;
            // The first embedded runtime is the long-lived overlay. Resolve
            // common fallback families before a user's first composed edit.
            if hosts.is_empty() {
                let start = std::time::Instant::now();
                host.runtime_mut().text.measure(
                    "あ漢 한 🙂",
                    rune::TextStyle::new(13., 500.),
                    scale,
                );
                if std::env::var_os("BARK_RUNE_MOTION_RUNS").is_some() {
                    eprintln!(
                        "Rune overlay fallback fonts {:.3} ms",
                        start.elapsed().as_secs_f64() * 1000.
                    );
                }
            }
            hosts.insert(id, host);
            return -1.;
        }
        let Some(host) = hosts.get_mut(&id) else {
            return -1.;
        };
        if op == "resize" {
            host.resize((x, y), scale);
            return -1.;
        }
        if op == "frame" {
            let rt = host.runtime_mut();
            let reduced = rt.system_reduced_motion();
            if let Some(scene) = &mut rt.state.intro
                && scene.ticking
            {
                scene.advance(reduced, x);
                // Stage the decoded mark and bloom on the still paper. SVGs
                // can finish decoding after the initial cover was submitted.
                if scene.phase == "Covering" || scene.idle_delay().is_some() {
                    for texture in scene.textures() {
                        let (w, h) = texture.size();
                        rt.images.place(texture, [w as f32, h as f32]);
                    }
                }
                rt.invalidate()
            }

            let frame = host.frame();
            let rt = host.runtime_mut();
            let focused =
                rt.state.edits.iter().find_map(|(&k, e)| {
                    (e.focused && rt.find(&k.to_string()).is_some()).then_some(k)
                });
            if let Some(last) = rt.state.focused.replace(focused)
                && Some(last) != focused
                && rt.state.edits.contains_key(&last)
            {
                rt.state.event(last, "blur")
            }
            if !frame.drew {
                return 0.05;
            }
            if let Some(scene) = &mut rt.state.intro
                && scene.phase == "Covering"
                && !scene.ready
            {
                scene.ready = true;
                println!("cover-drawn {id}");
            }
            // AppKit smoke input can arrive in the same pipe batch as the
            // mount. Hit test the presented target once it is visible.
            if let Some((key, step)) = &rt.state.probe
                && let Some((x, y)) = rt.find(key)
                && let Some((_, alpha)) = rt.presented(key)
                && alpha >= 0.85
            {
                let step = *step;
                rt.state.probe = None;
                if step {
                    rt.wheel_event(rune::WheelEvent::new(0., 30.).at(x, y));
                } else {
                    // SAFETY: this queues events after the runtime borrow ends.
                    unsafe { super::bark_click(id, x, y) }
                }
            }
            if !frame.animating
                && let Some(scene) = &rt.state.intro
                && let Some(delay) = scene.idle_delay()
            {
                return frame.wake_after_secs.map_or(delay, |wake| wake.min(delay));
            }
            return if frame.animating || rt.state.intro.as_ref().is_some_and(|s| s.ticking) {
                0.
            } else {
                frame.wake_after_secs.unwrap_or(-1.)
            };
        }
        let rt = host.runtime_mut();
        match op {
            "focus" | "select" | "scroll" | "blur" => {
                rt.update(|tree, tx| match op {
                    "scroll" => tx.scroll_into_view(data),
                    "blur" => tx.blur(),
                    "select" => {
                        if let Ok(node) = data.parse::<u64>()
                            && let Some(edit) = tree.edits.get_mut(&node)
                        {
                            edit.set_selection(0, edit.text.len())
                        }
                        tx.focus(data, false);
                    }
                    _ => tx.focus(data, false),
                });
            }
            "motion" => rt.set_system_reduced_motion(data == "reduce"),
            "rightDown" => rt.secondary_down(x, y),
            "rightUp" => rt.secondary_up(x, y),
            "move" => {
                rt.state.pointer = [x, y];
                rt.pointer_move(x, y)
            }
            "down" => {
                rt.pointer_down(x, y);
                if rt.take_titlebar_action().is_some() {
                    return 1.;
                }
            }
            "up" => rt.pointer_up(x, y),
            "leave" => rt.pointer_leave(),
            "wheel" => rt.wheel_event(rune::WheelEvent::new(0., scale).precise(true).at(x, y)),
            "hasField" | "start" | "end" => {
                let Some(edit) = rt
                    .state
                    .focused
                    .get()
                    .and_then(|id| rt.state.edits.get(&id))
                else {
                    return 0.;
                };
                return match op {
                    "start" => super::utf16_start(edit) as f64,
                    "end" => super::utf16_end(edit) as f64,
                    _ => 1.,
                };
            }
            "caretX" => return rt.state.caret.get()[0] as f64,
            "caretY" => return rt.state.caret.get()[1] as f64,
            "caretHeight" => return rt.state.caret.get()[3] as f64,
            "replace" => {
                if let Some(edit) = rt
                    .state
                    .focused
                    .get()
                    .and_then(|id| rt.state.edits.get(&id))
                {
                    let range = byte_at_utf16(&edit.text, x as usize)
                        ..byte_at_utf16(&edit.text, y as usize);
                    rt.ime(rune::Ime::Select(range));
                }
            }
            "mark" => {
                let selection = (x >= 0.).then(|| {
                    (
                        byte_at_utf16(data, x as usize),
                        byte_at_utf16(data, y as usize),
                    )
                });
                rt.ime(rune::Ime::Preedit(data.to_owned(), selection, vec![]));
            }
            "commit" => rt.ime(rune::Ime::Commit(data.to_owned())),
            "unmark" => rt.finish_composition(),
            "paste" => rt.paste(data),
            "key" => {
                let ev = key_event(data, x as u32);
                rt.state.pointed_row = None;
                if let Some(scene) = &rt.state.intro
                    && (scene.building()
                        || (scene.phase == "Onboarding" && data == "Enter" && !rt.has_focus()))
                {
                    rt.state.event_value(0, "keydown", data);
                    return -1.;
                }

                let field = rt
                    .state
                    .edits
                    .iter()
                    .any(|(id, e)| e.focused && rt.find(&id.to_string()).is_some());
                let menu = rt.state.nodes.values().any(|n| {
                    !n.attrs.contains_key("hidden")
                        && (n.class("new-menu-layer") || n.class("bark-menu-layer"))
                });

                let command = rt.state.nodes.values().any(|n| {
                    matches!(
                        n.attrs.get("widget").map(String::as_str),
                        Some("command" | "window")
                    )
                });
                let actions = command
                    && rt.state.nodes.values().any(|n| {
                        n.attrs.contains_key("actions") && !n.attrs.contains_key("hidden")
                    });
                if command && x as u32 & 9 != 0 && data.eq_ignore_ascii_case("k") {
                    rt.state.event_value(0, "keydown", "ModActions");
                    return -1.;
                }
                if (!field
                    && (data == "Escape"
                        || (command && !rt.has_focus() && data == "Enter")
                        || (actions && matches!(data, "ArrowDown" | "ArrowUp" | "Enter"))
                        || (command && data == "ModActions")))
                    || (menu
                        && matches!(
                            data,
                            "Escape"
                                | "ArrowDown"
                                | "ArrowUp"
                                | "ArrowLeft"
                                | "ArrowRight"
                                | "Enter"
                                | "Home"
                                | "End"
                                | " "
                        ))
                {
                    rt.state.event_value(0, "keydown", data);
                    return -1.;
                }
                rt.key(ev);
            }
            "step" | "click" => {
                rt.state.probe = Some((data.to_owned(), op == "step"));
            }
            _ => {}
        }
        -1.
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reconversion_and_marked_selection_preserve_surrogate_pairs() {
        use rune::{Ime, TextEdit};
        let mut edit = TextEdit::new("🌲かな!");
        let target = byte_at_utf16(&edit.text, 2)..byte_at_utf16(&edit.text, 4);
        edit.ime(&Ime::Select(target));
        edit.ime(&Ime::Preedit("仮名".into(), Some((0, 6)), vec![]));
        assert!(edit.is_composing());
        assert_eq!(edit.text, "🌲かな!");
        edit.ime(&Ime::Commit("仮名".into()));
        assert_eq!(edit.text, "🌲仮名!");
        assert_eq!(super::super::utf16_start(&edit), 4);
        assert_eq!(super::super::utf16_end(&edit), 4);
    }
}
