//! Windows' caption buttons as an overlay draws them. An overlay (the palette, Settings, the welcome) is an
//! opaque window of its own over the main one, whose buttons Rune draws and Windows presses. It lets the
//! pointer through to them (`bark_desktop::caption`) and draws the same three here, in ink that reads on what
//! it shows. The glyphs are Rune's (`window/titlebar/caption.rs`), which it keeps to its own titlebar.
use rune::{Color, El, LineCap, Shape, Titlebar, col, row};

/// Windows' own red, and Rune's washes of the ink under the pointer and a press.
const CLOSE_RED: Color = Color { r: 0.807_5, g: 0.005_8, b: 0.016_9, a: 1. };
const CLOSE_PRESSED: f32 = 0x98 as f32 / 255.;
const HOVERED: f32 = 0x1A as f32 / 255.;
const PRESSED: f32 = 0x33 as f32 / 255.;
/// How far down the buttons are pressed at most: where the page starts under a bar. On the bar over the page
/// they are drawn taller, under it (`captionOf` in `Styles.ts`).
pub(crate) const REACH: f32 = 42.;
/// How far a press may go and still be a click, as Rune and Windows have it.
const CLICK_SLOP: f32 = 4.;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Button {
    Minimize,
    Maximize,
    Close,
}
const BUTTONS: [Button; 3] = [Button::Minimize, Button::Maximize, Button::Close];

/// The main window's buttons as they are now.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Captions {
    /// How tall they are drawn, their glyphs in the middle.
    pub height: f32,
    pub maximized: bool,
    /// The one the pointer is on, and whether it is pressed.
    pub pointed: Option<(Button, bool)>,
}

impl Captions {
    /// Whether a view at `rect` (left, top, width and height) in a window `width` wide lies over them: one
    /// from the window's top. What is fitted to the page may touch their room, and leaves them in sight.
    pub fn under(&self, [x, y, w, _]: [f32; 4], width: f32) -> bool {
        y <= 0. && x + w > width - 3. * Titlebar::CAPTION_BUTTON_WIDTH
    }

    /// Whether a press at `y` in a view over them that has gone `by` moves the window: one that began in the
    /// title bar's place, and is no longer a click.
    pub fn moves(&self, y: f32, by: (f32, f32)) -> bool {
        y < self.height.min(REACH) && by.0.hypot(by.1) > CLICK_SLOP
    }

    /// The button's fill and its glyph's ink.
    fn paint(&self, button: Button, ink: Color) -> (Color, Color) {
        let pointed = self.pointed.filter(|(at, _)| *at == button).map(|(_, pressed)| pressed);
        match (button, pointed) {
            (_, None) => (Color::TRANSPARENT, ink),
            (Button::Close, Some(true)) => (CLOSE_RED.alpha(CLOSE_PRESSED), Color::WHITE),
            (Button::Close, Some(false)) => (CLOSE_RED, Color::WHITE),
            (_, Some(true)) => (ink.alpha(PRESSED), ink),
            (_, Some(false)) => (ink.alpha(HOVERED), ink),
        }
    }

    /// The three at the view's top right, out of flow, for the eye alone: the main window's are what is
    /// pressed and what a screen reader finds.
    pub fn view(&self, ink: Color, scale: f32) -> El {
        let buttons = BUTTONS.map(|button| {
            let (fill, ink) = self.paint(button, ink);
            col()
                .w(Titlebar::CAPTION_BUTTON_WIDTH)
                .h(self.height.min(REACH))
                .fill(fill)
                .child(self.glyph(button, ink, scale))
        });
        row()
            .key("captions")
            .pin(None, Some(0.), Some(0.), None)
            .children(buttons)
            .paint_order(i16::MAX)
            .inert()
            .a11y_hidden()
    }

    /// The glyph, laid out in device pixels so that its strokes land on whole ones.
    fn glyph(&self, button: Button, ink: Color, scale: f32) -> El {
        let side = (10. * scale).round();
        let stroke = scale.round().max(1.);
        let point = 1. / scale;
        let at = |all: f32| (((all * scale).round() - side) / 2.).floor() * point;
        let half = stroke / 2.;
        let line = |shape: Shape, points: &[[f32; 2]], closed: bool| {
            let points = points.iter().map(|[x, y]| [x * point, y * point]).collect::<Vec<_>>();
            shape.stroke_with(points, closed, stroke * point, LineCap::Butt, ink)
        };
        let square = |l: f32, t: f32, r: f32, b: f32| [[l, t], [r, t], [r, b], [l, b]];
        let shape = match button {
            Button::Minimize => {
                let y = (side / 2.).floor() + half;
                line(Shape::new(), &[[0., y], [side, y]], false)
            }
            Button::Maximize if self.maximized => {
                // The window, and behind it the top and right edges of another.
                let gap = (2. * scale).round();
                let far = side - half;
                let front = line(Shape::new(), &square(half, gap + half, far - gap, far), true);
                line(front, &[[gap + half, gap], [gap + half, half], [far, half], [far, far - gap], [far - gap, far - gap]], false)
            }
            Button::Maximize => {
                line(Shape::new(), &square(half, half, side - half, side - half), true)
            }
            Button::Close => {
                let one = line(Shape::new(), &[[0., 0.], [side, side]], false);
                line(one, &[[side, 0.], [0., side]], false)
            }
        };
        col()
            .absolute(at(Titlebar::CAPTION_BUTTON_WIDTH), at(self.height))
            .w(side * point)
            .h(side * point)
            .shape(shape)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const REST: Captions = Captions { height: 42., maximized: false, pointed: None };

    #[test]
    fn a_view_across_the_window_draws_them_and_one_on_the_page_does_not() {
        assert!(REST.under([0., 0., 1440., 900.], 1440.));
        // The find bar is fitted to the page, its shadow's room reaching 4 up beside the buttons.
        assert!(!REST.under([1064., 38., 372., 76.], 1440.));
        assert!(!REST.under([0., 0., 900., 900.], 1440.));
        // On the bar over the page they are drawn past its foot, where the page covers them.
        let tall = Captions { height: 50., ..REST };
        assert!(!tall.under([260., 42., 1172., 850.], 1440.));
    }

    #[test]
    fn a_drag_from_the_title_bar_s_place_moves_the_window_and_a_click_there_does_not() {
        assert!(REST.moves(20., (12., 3.)) && REST.moves(20., (0., -9.)));
        assert!(!REST.moves(20., (0., 0.)) && !REST.moves(20., (2., 2.)));
        assert!(!REST.moves(300., (80., 40.)));
    }

    #[test]
    fn only_the_button_under_the_pointer_lights_up_and_close_in_red() {
        let on = |button, pressed| Captions { pointed: Some((button, pressed)), ..REST };
        let ink = Color::WHITE;
        assert_eq!(REST.paint(Button::Close, ink), (Color::TRANSPARENT, ink));
        assert_eq!(on(Button::Close, false).paint(Button::Close, ink).0, CLOSE_RED);
        assert_eq!(on(Button::Close, false).paint(Button::Minimize, ink).0, Color::TRANSPARENT);
        let wash = |pressed| on(Button::Maximize, pressed).paint(Button::Maximize, ink).0.a;
        assert!(wash(true) > wash(false) && wash(false) > 0.);
    }
}
