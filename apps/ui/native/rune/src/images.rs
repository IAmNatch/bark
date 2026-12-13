use super::{HashMap, Id, Item};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use rune::{El, Image, ImageCache, SurfaceFit, col};

include!(concat!(env!("OUT_DIR"), "/app_icons.rs"));

// Scheme-backed images are resolved by the owning browser session in the
// host. The renderer never opens a URL or a file named by document content.
fn raster(src: &str) -> Option<Vec<u8>> {
    let (meta, data) = src.strip_prefix("data:image/")?.split_once(',')?;
    if !meta.ends_with(";base64") || data.len() > 16 << 20 {
        return None;
    }
    let bytes = STANDARD.decode(data).ok()?;
    // Check magic before handing these bytes to Rune, which also accepts SVG.
    image::guess_format(&bytes).ok()?;
    Some(bytes)
}

pub(super) fn update(item: &Item, cache: Option<&ImageCache>, pictures: &mut HashMap<Id, Image>) {
    let image = cache.and_then(|cache| {
        let src = item.attrs.get("src")?;
        if let Some(icon) = bundled(src) {
            Some(cache.load(icon))
        } else {
            let data = item.attrs.get("imageData").unwrap_or(src);
            raster(data).map(|bytes| cache.load(bytes))
        }
    });
    if let Some(image) = image {
        pictures.insert(item.id, image);
    } else {
        pictures.remove(&item.id);
    }
}

pub(super) fn element(item: &Item, image: &Image) -> El {
    let fit = if item.class("page-waking-snapshot") {
        SurfaceFit::Fill
    } else {
        SurfaceFit::Fit
    };
    col().pixels_fit(image.pixels(), fit)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn loads_bundled_and_inline_images_but_never_files_or_urls() {
        let cache = ImageCache::new(Arc::new(|| {}));
        for src in ["./app-icons/Default.webp", "./app-icons/Default-Dark.webp"] {
            let bytes = bundled(src).unwrap();
            let [w, h] = cache.load(bytes).wait().unwrap();
            assert!(w > 0 && w == h);
            let data = format!("data:image/webp;base64,{}", STANDARD.encode(bytes));
            assert_eq!(raster(&data).unwrap(), bytes);
        }
        for src in [
            "./app-icons/../../Default.webp",
            "file:///tmp/icon.png",
            "https://example.org/favicon.png",
            "data:image/png;base64,PHN2Zy8+",
            "data:image/png;base64,!",
        ] {
            assert!(bundled(src).is_none());
            assert!(raster(src).is_none());
        }
    }
}
