//! Where the main window was, for the next launch to open it there: `window.json` in the profile, whose
//! path the shell gives (`BARK_WINDOW_FILE`). The host keeps it rather than the shell, since the window is
//! there before the shell can say anything, and in physical pixels, which is what a window on a display of
//! another scale goes back to exactly.
use rune::WindowPlacement;
use serde::{Deserialize, Serialize};
use std::{io, path::Path};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct Place {
    /// The frame's top left while the window is not maximized.
    pub x: i32,
    pub y: i32,
    /// The size of what is in the frame then.
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

/// The room for windows on the display a place is on, or on the main one when it is on none.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Room {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    /// Whether the place's title bar is in reach there, so the window can be moved.
    pub reached: bool,
}

impl Place {
    /// Where the window is, or none while it is minimized or full screen, which it does not reopen as.
    pub fn of(window: &WindowPlacement) -> Option<Self> {
        if window.minimized || window.full_screen {
            return None;
        }
        // Maximized, what restoring it goes back to.
        let ((x, y), (width, height)) = window
            .restore
            .unwrap_or((window.position, window.content_size));
        Some(Self {
            x,
            y,
            width,
            height,
            maximized: window.maximized,
        })
    }

    /// The place, brought into `room`: no bigger than it, and in its middle when the display it was on is
    /// gone. One only partly past an edge stays, as Windows leaves it.
    pub fn within(self, room: Room) -> Self {
        let width = self.width.min(room.width);
        let height = self.height.min(room.height);
        let middle = |start: i32, all: u32, part: u32| start + ((all - part) / 2) as i32;
        let along = |at: i32, start: i32, all: u32, was: u32, now: u32| {
            if !room.reached {
                middle(start, all, now)
            } else if now < was {
                start
            } else {
                at
            }
        };
        Self {
            x: along(self.x, room.x, room.width, self.width, width),
            y: along(self.y, room.y, room.height, self.height, height),
            width,
            height,
            ..self
        }
    }

    /// The place kept at `path`; none before the first, or from a file that is not one.
    pub fn read(path: &Path) -> Option<Self> {
        serde_json::from_slice(&std::fs::read(path).ok()?).ok()
    }

    /// Writes it whole beside `path` and renames it there, so a crash leaves the last one.
    pub fn write(&self, path: &Path) -> io::Result<()> {
        let whole = path.with_extension("json.new");
        std::fs::write(&whole, serde_json::to_vec(self)?)?;
        std::fs::rename(whole, path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLACE: Place = Place {
        x: 300,
        y: 200,
        width: 1100,
        height: 800,
        maximized: false,
    };
    const ROOM: Room = Room {
        x: 0,
        y: 0,
        width: 1920,
        height: 1040,
        reached: true,
    };

    #[test]
    fn a_maximized_window_keeps_the_place_it_restores_to() {
        let window = WindowPlacement {
            position: (-8, -8),
            content_size: (1920, 1009),
            maximized: true,
            restore: Some(((300, 200), (1100, 800))),
            ..Default::default()
        };
        let maximized = Place {
            maximized: true,
            ..PLACE
        };
        assert_eq!(Place::of(&window), Some(maximized));
    }

    #[test]
    fn a_minimized_or_full_screen_window_has_no_place_to_keep() {
        let minimized = WindowPlacement {
            minimized: true,
            restore: Some(((300, 200), (1100, 800))),
            ..Default::default()
        };
        let full_screen = WindowPlacement {
            full_screen: true,
            ..Default::default()
        };
        assert_eq!(Place::of(&minimized), None);
        assert_eq!(Place::of(&full_screen), None);
    }

    #[test]
    fn a_place_in_reach_stays_even_partly_past_an_edge() {
        assert_eq!(PLACE.within(ROOM), PLACE);
        let past = Place { x: 1500, ..PLACE };
        assert_eq!(past.within(ROOM), past);
    }

    #[test]
    fn a_place_on_a_display_that_is_gone_opens_in_the_middle_of_the_main_one() {
        let gone = Place {
            x: 5000,
            y: -900,
            maximized: true,
            ..PLACE
        };
        let room = Room {
            reached: false,
            ..ROOM
        };
        let middle = Place {
            x: 410,
            y: 120,
            maximized: true,
            ..PLACE
        };
        assert_eq!(gone.within(room), middle);
    }

    #[test]
    fn a_window_bigger_than_its_display_is_brought_down_to_it() {
        let big = Place {
            width: 3000,
            ..PLACE
        };
        let fitted = Place {
            x: 0,
            width: 1920,
            ..PLACE
        };
        assert_eq!(big.within(ROOM), fitted);
    }

    #[test]
    fn a_place_is_read_as_it_was_written_and_a_file_that_is_not_one_is_none() {
        let path = std::env::temp_dir().join(format!("bark-place-{}.json", std::process::id()));
        assert_eq!(Place::read(&path), None);
        PLACE.write(&path).unwrap();
        assert_eq!(Place::read(&path), Some(PLACE));
        std::fs::write(&path, "{\"x\":1}").unwrap();
        assert_eq!(Place::read(&path), None);
        std::fs::remove_file(&path).unwrap();
    }
}
