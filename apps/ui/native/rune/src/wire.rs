use crate::backdrop::{self, Gradients};
use crate::contract::{self, cls};
use crate::{HashMap, Id, paint, rows};
use rune::{Pixels, TextStyle};
use serde::Deserialize;
use std::ffi::CString;

/// What a line from the host asks of the window.
pub(crate) enum Line {
    /// A patch of the window's own tree, and whether it is a whole snapshot of it.
    Patch(Patch, bool),
    /// A patch of a surface's tree, and whether it is a whole snapshot of it.
    Surface(i32, Patch, bool),
    /// A patch that could not be read, so the tree it was for has fallen behind the host's: the
    /// line that asks the host for a snapshot of it (`patch-lost`, `surface-lost <id>`).
    Lost(String),
    Sidebar(Option<f32>),
    /// Where the floating sidebar's left edge is while it slides (`floating <x>`).
    Floating(f32),
    Click(Id),
    #[cfg(all(feature = "chromium", target_os = "macos"))]
    Chromium(bark_chromium::DirectCommand),
    /// A theme's shader to check or window to picture (`theme_pictures.rs`).
    #[cfg(not(target_arch = "wasm32"))]
    Texture(serde_json::Value),
    Command(CString),
    Skip,
}

/// Reads a line of the host's. A patch that does not decode is left out rather than ending the
/// browser: the host is told, and sends the whole tree again.
pub(crate) fn read(line: String, gradients: &mut Gradients) -> Line {
    let (json, snapshot) = match (line.strip_prefix("patch "), line.strip_prefix("snapshot ")) {
        (Some(json), _) => (Some(json), false),
        (_, Some(json)) => (Some(json), true),
        _ => (None, false),
    };
    if let Some(json) = json {
        return match gradients.decode(json) {
            Ok(patch) => Line::Patch(patch, snapshot),
            Err(error) => {
                eprintln!("Invalid Rune patch, asking for a snapshot: {error}");
                Line::Lost("patch-lost".into())
            }
        };
    }
    let surface = match (
        line.strip_prefix("surface "),
        line.strip_prefix("surface-snapshot "),
    ) {
        (Some(payload), _) => Some((payload, false)),
        (_, Some(payload)) => Some((payload, true)),
        _ => None,
    };
    if let Some((payload, snapshot)) = surface {
        let Some((id, data)) = payload.split_once(' ') else {
            eprintln!("Invalid Rune surface line");
            return Line::Skip;
        };
        let Ok(id) = id.parse::<i32>() else {
            eprintln!("Invalid Rune surface id");
            return Line::Skip;
        };
        return match gradients.decode(data) {
            Ok(patch) => Line::Surface(id, patch, snapshot),
            Err(error) => {
                eprintln!("Invalid Rune surface patch, asking for a snapshot: {error}");
                Line::Lost(format!("surface-lost {id}"))
            }
        };
    }
    if let Some(value) = line.strip_prefix("sidebar ") {
        return Line::Sidebar(value.parse::<f32>().ok());
    }
    if let Some(value) = line.strip_prefix("floating ") {
        return value.parse::<f32>().map_or(Line::Skip, Line::Floating);
    }
    if let Some(id) = line.strip_prefix("click ").and_then(|v| v.parse().ok()) {
        return Line::Click(id);
    }
    #[cfg(all(feature = "chromium", target_os = "macos"))]
    if let Some(direct) = bark_chromium::parse_direct(&line) {
        return Line::Chromium(direct);
    }
    #[cfg(not(target_arch = "wasm32"))]
    if let Some(cmd) = super::theme_pictures::parse(&line) {
        return Line::Texture(cmd);
    }
    CString::new(line).map_or(Line::Skip, Line::Command)
}

/// Pre-parsed layout, typography, and structured attributes computed once on patch decode/apply
/// instead of re-parsing strings out of `Item.attrs` on every frame in `Tree::element()`.
pub(crate) struct Parsed {
    pub(crate) font: TextStyle,
    pub(crate) corner: Option<paint::Corner>,
    pub(crate) radii: Option<[f32; 4]>,
    pub(crate) width: Option<f32>,
    pub(crate) height: Option<f32>,
    pub(crate) min_width: Option<f32>,
    pub(crate) max_width: Option<f32>,
    pub(crate) min_height: Option<f32>,
    pub(crate) max_height: Option<f32>,
    pub(crate) gap: f32,
    pub(crate) grow: Option<f32>,
    pub(crate) opacity: Option<f32>,
    pub(crate) hover_opacity: Option<f32>,
    pub(crate) blur: Option<f32>,
    pub(crate) order: Option<i16>,
    pub(crate) ring_width: f32,
    pub(crate) casts: bool,
    pub(crate) words: Option<Vec<(String, Option<Id>, bool)>>,
}

pub(crate) fn parse_words(raw: &str) -> Option<Vec<(String, Option<Id>, bool)>> {
    let parsed = serde_json::from_str::<Vec<(String, serde_json::Value)>>(raw).ok()?;
    Some(
        parsed
            .into_iter()
            .map(|(word, kind)| {
                let link = kind.as_u64().and_then(|id| Id::try_from(id).ok());
                let bold = kind == serde_json::Value::Bool(true);
                (word, link, bold)
            })
            .collect(),
    )
}

#[derive(Deserialize)]
pub(crate) struct Item {
    pub(crate) id: Id,
    pub(crate) tag: String,
    pub(crate) text: Option<String>,
    pub(crate) attrs: HashMap<String, String>,
    pub(crate) children: Vec<Id>,
    #[serde(skip)]
    pub(crate) version: usize,
    #[serde(skip)]
    pub(crate) gradient: Option<backdrop::Picture>,
    #[serde(skip)]
    pub(crate) key: String,
    #[serde(skip)]
    pub(crate) parsed: Option<Box<Parsed>>,
}

#[derive(Deserialize)]
pub(crate) struct Patch {
    pub(crate) put: Vec<Item>,
    pub(crate) drop: Vec<Id>,
}

impl Item {
    /// Pre-parses hot-path attributes and caches the node's string key once per patch.
    pub(crate) fn prepare(&mut self) {
        if self.key.is_empty() {
            self.key = self.id.to_string();
        }
        let number = |key: &str| self.attrs.get(key).and_then(|v| v.parse::<f32>().ok());
        let width = number("width");
        let height = number("height");
        let side = match (width, height) {
            (Some(w), Some(h)) => Some(w.min(h)),
            (w, h) => w.or(h),
        };
        let corner = number("radius").map(|r| paint::Corner::of(r, side, self.round()));
        let radii = rows::attr::<f32, 4>(
            contract::rows::RADII,
            self.attrs.get("radii").map(String::as_str),
        )
        .map(|row| row.all());
        let outer = |layers: &String| layers.split(';').any(|layer| !layer.ends_with(" inset"));
        let casts = self.attrs.contains_key("shadow") || self.attrs.get("shadows").is_some_and(outer);
        let words = self.attrs.get("words").and_then(|raw| parse_words(raw));
        self.parsed = Some(Box::new(Parsed {
            font: paint::compute_font(self),
            corner,
            radii,
            width,
            height,
            min_width: number("minWidth"),
            max_width: number("maxWidth"),
            min_height: number("minHeight"),
            max_height: number("maxHeight"),
            gap: number("gap").unwrap_or_default(),
            grow: number("grow"),
            opacity: number("opacity"),
            hover_opacity: number("hoverOpacity"),
            blur: number("blur"),
            order: number("order").map(|v| v as i16),
            ring_width: number("ringWidth").unwrap_or(0.5),
            casts,
            words,
        }));
    }
    // Resolve each attribute once for the many presence and event checks in
    // element(). Most nodes have one class, which needs no tokenization.
    pub(crate) fn tokens(&self, key: &'static str) -> impl Fn(&str) -> bool + '_ {
        let value = self.attrs.get(key).map_or("", String::as_str);
        move |name| {
            value == name
                || (value.len() > name.len()
                    && value.split_ascii_whitespace().any(|token| token == name))
        }
    }
    pub(crate) fn native_material(&self) -> bool {
        self.attrs.get("material").is_some_and(|kind| kind == "glass")
            && self.attrs.get("materialVariant").is_some_and(|variant| variant == "regular")
    }

    pub(crate) fn class(&self, c: &str) -> bool {
        self.tokens("class")(c)
    }
    // How strongly the part shows its theme: a part's `backdrop`, or the window's own opacity
    // (`windowOpacity`, Settings ▸ Appearance), under which the desktop shows through the
    // window's clear Metal layer.
    pub(crate) fn strength(&self) -> Option<f32> {
        let named = |key: &str| self.attrs.get(key)?.parse::<f32>().ok();
        named("backdrop").or_else(|| named("windowOpacity").filter(|_| self.class(cls::APP)))
    }
    // The theme's picture when the part shows it as a wash (its `strength` under 1) over what
    // is behind it, and not as its own opaque fill.
    pub(crate) fn wash(&self, grain_scale: f32) -> Option<&Pixels> {
        let strength = self.strength()?;
        let picture = self.gradient.as_ref().filter(|_| strength < 1.)?;
        Some(picture.at(grain_scale))
    }
}
