//! First-run artwork. Rune decodes each photo once, off the render thread. All movement follows
//! the intro clock, including the gallery sliding to reveal the selected browser theme.
use super::Item;
use rune::{Color, El, ImageCache, Pixels, SurfaceFit, TextStyle, col, color::hex, text};

pub(super) struct Artwork {
    pub mark: Pixels,
    photos: [Pixels; 5],
}

impl Artwork {
    pub fn new(cache: Option<&ImageCache>, dog: &str) -> Self {
        // Only change the paint. Keep the brand SVG's even-odd eye, ear and leg paths intact.
        let gradient = dog.replacen(
            "<path fill=\"#1C1C1E\"",
            r##"<defs>
            <linearGradient id="warm" x1="0%" y1="0%" x2="95%" y2="100%">
            <stop stop-color="#fff5ce"/><stop offset=".35" stop-color="#ffb571"/>
            <stop offset=".68" stop-color="#ff86a7"/><stop offset="1" stop-color="#b39bff"/>
            </linearGradient></defs><path fill="url(#warm)""##,
            1,
        );
        let mark = cache.map_or_else(Pixels::new, |c| {
            c.svg(gradient.into_bytes(), 320., 2.).pixels().clone()
        });
        let load = |bytes: &'static [u8]| {
            cache.map_or_else(Pixels::new, |c| c.load(bytes).pixels().clone())
        };
        Self {
            mark,
            photos: [
                load(include_bytes!(
                    "../../../public/onboarding/photo-1519451241324-20b4ea2c4220.webp"
                )),
                load(include_bytes!(
                    "../../../public/onboarding/photo-1500530855697-b586d89ba3ee.webp"
                )),
                load(include_bytes!(
                    "../../../public/onboarding/photo-1518837695005-2083093ee35b.webp"
                )),
                load(include_bytes!(
                    "../../../public/onboarding/photo-1613490493576-7fde63acd811.webp"
                )),
                load(include_bytes!(
                    "../../../public/onboarding/photo-1507525428034-b723cf961d3e.webp"
                )),
            ],
        }
    }

    pub fn preview(&self, mut el: El, item: &Item, progress: f32) -> El {
        let role = |name: &str| item.attrs.get(name).and_then(|v| hex(v));
        let dark = item.attrs.get("scheme").is_some_and(|s| s == "dark");
        let ink = role("ink-text").unwrap_or(Color::BLACK);
        let hover = role("ink-hover").unwrap_or(Color::WHITE.alpha(0.38));
        let h = super::num(item, "height");
        let s = (h / 720.).clamp(0.7, 1.3);
        let block = |x: f32, y: f32, w: f32, h: f32, r: f32| {
            col()
                .absolute(x * s, y * s)
                .w(w * s)
                .h(h * s)
                .radius(r * s)
                .inert()
        };
        let label = |x: f32, y: f32, words: &'static str, size: f32, color: Color| {
            text(words)
                .absolute(x * s, y * s)
                .font(TextStyle::new(size * s, 500.))
                .color(color)
                .inert()
        };
        for (i, c) in ["#ff6059", "#ffbd44", "#28c840"].iter().enumerate() {
            el = el.child(block(22. + i as f32 * 17., 18., 11., 11., 5.5).fill(hex(c).unwrap()));
        }
        el = el
            .child(label(83., 11., "◫      ←   →   ↻", 19., ink))
            .child(block(10., 45., 218., 38., 6.).fill(role("ink-field").unwrap_or(hover)))
            .child(label(22., 54., "⌕   gallery.example", 15., ink));
        for (i, (glyph, color)) in [
            ("◎", "#00a458"),
            ("▷", "#ff4435"),
            ("▣", "#eb3498"),
            ("⊕", "#3984ff"),
        ]
        .into_iter()
        .enumerate()
        {
            let x = 10. + i as f32 * 56.;
            el = el
                .child(block(x, 89., 50., 45., 7.).fill(hover))
                .child(label(x + 15., 98., glyph, 20., hex(color).unwrap()));
        }
        for (i, name) in ["Travel", "Work", "Reading list"].into_iter().enumerate() {
            let y = 165. + i as f32 * 46.;
            el = el
                .child(block(23., y + 6., 15., 12., 3.).border(1.3 * s, ink))
                .child(block(24., y + 4., 7., 3., 1.).fill(ink))
                .child(label(50., y, name, 16., ink));
        }
        el = el
            .child(block(12., 302., 214., 1., 0.).fill(ink.alpha(0.1)))
            .child(label(22., 317., "＋   New Tab", 16., ink.alpha(0.72)))
            .child(block(10., 355., 218., 42., 6.).fill(role("ink-card").unwrap_or(hover)))
            .child(label(22., 365., "◉    Gallery", 16., ink));
        let height = h - 16. * s;
        let width = (h * 0.375).max(170.);
        let gap = 11. * s;
        let mut gallery = col()
            .absolute((8. + 230. * progress) * s, 8. * s)
            .w(width * 3.)
            .h(height)
            .clip_rounded(6. * s)
            .fill(hex(if dark { "#171616" } else { "#f5eee4" }).unwrap())
            .inert();
        let left = (height - gap) * 0.43;
        let right = (height - gap * 2.) * 0.27;
        for (img, (x, y, tall)) in self.photos.iter().zip([
            (0., 0., left),
            (0., left + gap, height - left - gap),
            (width + gap, 0., right),
            (width + gap, right + gap, height - 2. * right - 2. * gap),
            (width + gap, height - right, right),
        ]) {
            gallery = gallery.child(
                col()
                    .absolute(x, y)
                    .w(width)
                    .h(tall)
                    .pixels_fit(img, SurfaceFit::Fill)
                    .inert(),
            );
        }
        el.child(gallery).inert()
    }
}
