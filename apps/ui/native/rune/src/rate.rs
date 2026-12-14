//! `BARK_RUNE_FPS=1`: how many frames the window and each surface drew in every second, on
//! stderr, to show what redraws at rest. A surface also counts the frames AppKit asked it for
//! that drew nothing (no drawable).
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU32, Ordering::Relaxed};
use std::sync::{Mutex, OnceLock};

static WINDOW: AtomicU32 = AtomicU32::new(0);
/// Per surface: frames drawn, and frames asked for that drew nothing.
static SURFACES: Mutex<BTreeMap<i32, (u32, u32)>> = Mutex::new(BTreeMap::new());

fn on() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| {
        let on = std::env::var_os("BARK_RUNE_FPS").is_some();
        if on {
            std::thread::spawn(report);
        }
        on
    })
}

fn report() {
    loop {
        std::thread::sleep(std::time::Duration::from_secs(1));
        let window = WINDOW.swap(0, Relaxed);
        let mut line = format!("rune-fps window {window}");
        if let Ok(mut surfaces) = SURFACES.lock() {
            for (id, (drew, missed)) in surfaces.iter_mut() {
                line += &format!(" surface-{id} {drew}+{missed}");
                (*drew, *missed) = (0, 0);
            }
        }
        eprintln!("{line}");
    }
}

/// The window drew a frame.
pub(super) fn window() {
    if on() {
        WINDOW.fetch_add(1, Relaxed);
    }
}

/// AppKit asked surface `id` for a frame, and it drew one or not.
pub(super) fn surface(id: i32, drew: bool) {
    if on()
        && let Ok(mut surfaces) = SURFACES.lock()
    {
        let counts = surfaces.entry(id).or_default();
        if drew {
            counts.0 += 1
        } else {
            counts.1 += 1
        }
    }
}
