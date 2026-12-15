//! Keep decoding and file reads off Rune's event thread. Only the clipboard write needs a Tx.
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::io::{Cursor, Read};
use std::sync::{OnceLock, mpsc};

const MAX_BYTES: usize = 8 * 1024 * 1024;
fn render(cmd: &Value) -> Option<String> {
    let side = u32::try_from(cmd["size"].as_u64()?)
        .ok()
        .filter(|n| (1..=2048).contains(n))?;
    let source = cmd["value"].as_str()?;
    let bytes = if cmd["op"] == "thumbnail" {
        let file = std::fs::File::open(source).ok()?;
        let meta = file.metadata().ok()?;
        if !meta.is_file() || meta.len() > MAX_BYTES as u64 {
            return None;
        }
        let mut bytes = Vec::new();
        file.take(MAX_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .ok()?;
        bytes
    } else {
        STANDARD.decode(source).ok()?
    };
    if bytes.len() > MAX_BYTES {
        return None;
    }
    let mut reader = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(96 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().ok()?;
    if cmd["op"] == "pixels" {
        let mut pixels = image.thumbnail_exact(side, side).into_rgba8().into_raw();
        for pixel in pixels.chunks_exact_mut(4) {
            pixel.swap(0, 2);
        }
        return Some(STANDARD.encode(pixels));
    }
    let mut png = Cursor::new(Vec::new());
    image
        .thumbnail(side.min(image.width()), side.min(image.height()))
        .write_to(&mut png, image::ImageFormat::Png)
        .ok()?;
    Some(STANDARD.encode(png.into_inner()))
}

pub(super) fn handle(cmd: Value, tx: &mut rune::Tx) {
    let Some(id) = cmd["serial"].as_i64() else {
        return;
    };
    if cmd["op"] == "clipboardPng" {
        let image = cmd["value"]
            .as_str()
            .and_then(|s| STANDARD.decode(s).ok())
            .and_then(rune::ClipboardImage::from_png);
        if let Some(image) = image {
            tx.copy_rich(rune::ClipboardContent::default().with_image(image));
            println!("{}", json!({"_tag":"Result","id":id,"value":null}));
        } else {
            println!(
                "{}",
                json!({"_tag":"Result","id":id,"value":null,"error":"Invalid PNG"})
            );
        }
        return;
    }
    static QUEUE: OnceLock<mpsc::SyncSender<Value>> = OnceLock::new();
    let queue = QUEUE.get_or_init(|| {
        let (send, recv) = mpsc::sync_channel::<Value>(16);
        std::thread::spawn(move || {
            for request in recv {
                let answer = render(&request);
                println!(
                    "{}",
                    json!({"_tag":"Result","id":request["serial"],"value":answer})
                );
            }
        });
        send
    });
    if queue.try_send(cmd).is_err() {
        println!("{}", json!({"_tag":"Result","id":id,"value":null}));
    }
}
