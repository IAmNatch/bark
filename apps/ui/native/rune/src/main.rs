mod backdrop;
mod fields;
mod images;
mod intro;
mod motion;
mod shell;
mod surface;
use backdrop::{Gradients, TILE};
use raw_window_handle::RawWindowHandle;
use rune::Live;
use rune::{
    App, AppSpec, Chrome, Cx, El, GrowthSpec, ScrollSpec, TextStyle, col, color::hex, row, text,
};
use rune::{Cursor, ImageCache, Phase};
use rune::{Key, Pixels, TextEdit, text_input};
use serde::Deserialize;
use serde_json::json;
use std::cell::RefCell;
// All keys are generated host IDs or a closed set of style and event names.
use rustc_hash::FxHashMap as HashMap;
type Rect = Live<[f32; 4]>;

use std::{
    ffi::{CString, c_char, c_void},
    io::{self, BufRead},
};

unsafe extern "C" {
    fn bark_click(surface: i32, x: f32, y: f32);
    fn bark_attach(view: *mut c_void, driver: surface::Driver);
    fn bark_command(json: *const c_char);
}

include!(concat!(env!("OUT_DIR"), "/glyphs.rs"));
type Id = u64;
fn utf16_start(edit: &TextEdit) -> usize {
    edit.text[..edit.anchor.min(edit.focus)]
        .encode_utf16()
        .count()
}
fn utf16_end(edit: &TextEdit) -> usize {
    edit.text[..edit.anchor.max(edit.focus)]
        .encode_utf16()
        .count()
}

#[derive(Deserialize)]
struct Item {
    id: Id,
    tag: String,
    text: Option<String>,
    attrs: HashMap<String, String>,
    children: Vec<Id>,
    #[serde(skip)]
    version: usize,
    #[serde(skip)]
    gradient: Option<std::sync::Arc<Pixels>>,
}

#[derive(Deserialize)]
struct Patch {
    put: Vec<Item>,
    drop: Vec<Id>,
}

#[derive(Clone, Copy)]
struct DrawEnv {
    tiles: (usize, usize),
    grain_scale: f32,
    reduced_motion: bool,
}

// Keep the most recent rendering of each bundled glyph. Looking up the pixels
// avoids allocating, recoloring and hashing the same SVG for every visible row.
struct Glyph {
    ink: String,
    width: f32,
    pixels: Pixels,
}

#[derive(Default)]
struct Tree {
    surface: i32,
    intro: Option<intro::Scene>,
    probe: Option<(String, bool)>,
    nodes: HashMap<Id, Item>,
    click: std::cell::Cell<Option<Id>>,
    patch_ms: std::cell::Cell<f64>,
    images: Option<ImageCache>,
    pictures: HashMap<Id, rune::Image>,
    echoes: HashMap<Id, fields::Echoes>,
    caret: std::cell::Cell<[f32; 4]>,
    glyphs: RefCell<HashMap<String, Glyph>>,
    palette: HashMap<String, String>,
    ink_version: usize,
    grain: Option<Pixels>,
    pad: Option<(bool, Pixels)>,
    address_hover: bool,
    sidebar_left: Option<f32>,
    pointer: [f32; 2],
    pointed_row: Option<Id>,
    dial: Option<(f32, Option<f32>)>,
    edits: HashMap<Id, TextEdit>,
    focused: std::cell::Cell<Option<Id>>,
    anchors: HashMap<Id, Rect>,
    dragging: bool,
    suppress_click: Option<Id>,
    targets: RefCell<Vec<(Id, Rect)>>,
    revision: usize,
}

impl Tree {
    fn apply(&mut self, patch: Patch) {
        self.revision += 1;
        for id in patch.drop {
            if self.intro.as_ref().is_some_and(|s| s.id == id) {
                self.intro = None;
            }
            if self.pointed_row == Some(id) {
                self.pointed_row = None;
            }
            self.nodes.remove(&id);
            self.pictures.remove(&id);
            self.edits.remove(&id);
            self.echoes.remove(&id);
            self.anchors.remove(&id);
        }
        for mut item in patch.put {
            if item.class("intro") && item.attrs.contains_key("hidden") {
                self.intro = None;
            } else if item.class("intro") && self.intro.as_ref().is_none_or(|s| s.id != item.id) {
                self.intro = Some(intro::Scene::new(&item, self.images.as_ref()))
            }
            if let Some(scene) = &mut self.intro {
                scene.observe(&item, self.images.as_ref())
            }
            if item.class("app")
                || item.class("overlay")
                || item.class("little-arc")
                || item.class("mod-window")
            {
                // Grain changes the window texture only. Tabs depend on the
                // colour roles, including those used for hover and selection.
                if item.attrs.len() != self.palette.len()
                    || item
                        .attrs
                        .iter()
                        .any(|(k, v)| k != "grain" && self.palette.get(k) != Some(v))
                {
                    self.ink_version = self.revision;
                }
                self.palette.clone_from(&item.attrs);
            }
            if item.class("te-pad") {
                let dark = item.class("dark");
                if self.pad.as_ref().is_none_or(|(was, _)| *was != dark) {
                    self.pad = Some((dark, backdrop::color_pad(dark)))
                }
            }
            if matches!(item.tag.as_str(), "input" | "textarea")
                && !item.attrs.contains_key("range")
                && !item.attrs.contains_key("toggle")
            {
                let edit = self.edits.entry(item.id).or_insert_with(|| {
                    let mut edit =
                        TextEdit::new(item.attrs.get("value").cloned().unwrap_or_default());
                    edit.anchor = 0;
                    edit
                });
                if self.nodes.get(&item.id).and_then(|n| n.attrs.get("value"))
                    != item.attrs.get("value")
                    && let Some(value) = item.attrs.get("value")
                    && !self
                        .echoes
                        .get_mut(&item.id)
                        .is_some_and(|queue| queue.accept(value))
                    && edit.text != *value
                    && !edit.is_composing()
                {
                    edit.replace_text(value);
                }
            }
            if item.attrs.contains_key("anchor")
                || item.attrs.contains_key("range")
                || item.class("te-pad")
                || item.class("new-button")
                || item.class("bucket")
                || item.class("address-button")
                || item.class("app-menu")
                || item.class("profile-header")
                || item.class("split-panes")
            {
                self.anchors
                    .entry(item.id)
                    .or_insert_with(|| Live::new([0.; 4]));
            }
            if item.tag == "img"
                && (!self.pictures.contains_key(&item.id)
                    || self.nodes.get(&item.id).and_then(|n| n.attrs.get("src"))
                        != item.attrs.get("src"))
            {
                images::update(&item, self.images.as_ref(), &mut self.pictures);
            }
            if item.tag == "img" {
                item.attrs.remove("imageData");
            }
            item.version = self.revision;
            self.nodes.insert(item.id, item);
        }
    }

    fn event_value(&self, id: Id, kind: &str, value: &str) {
        println!(
            "event {}",
            json!({"surface":self.surface,"id":id,"kind":kind,"value":value})
        );
    }
    fn event(&self, id: Id, kind: &str) {
        let rect = self.anchors.get(&id).map(Live::get);
        let mut event = json!({"surface":self.surface,"id":id,"kind":kind});
        if kind == "mouseenter" {
            event["x"] = json!(self.pointer[0]);
            event["y"] = json!(self.pointer[1]);
        }
        if let Some(rect) = rect {
            event["rect"] = json!(rect)
        }
        println!("event {event}");
    }

    fn drop_at(&self, kind: &str, [x, y]: [f32; 2]) {
        for (id, bounds) in self.targets.borrow().iter().rev() {
            let rect @ [l, t, w, h] = bounds.get();
            if x >= l && x < l + w && y >= t && y < t + h {
                println!(
                    "event {}",
                    json!({"kind":kind,"id":id,"x":x-l,"y":y-t,"rect":rect,"value":if self.nodes[id].class("split-panes") {"split-panes"} else {""}})
                );
                return;
            }
        }
        if kind == "dragover" {
            println!("event {}", json!({"kind":kind,"id":0}));
        }
    }

    // Effect can patch a title, favicon or close button without patching
    // its row. Inspect only mounted descendants, never the entire tab list.
    fn row_version(&self, id: Id) -> usize {
        let item = &self.nodes[&id];
        item.children.iter().fold(item.version, |latest, &child| {
            latest.max(self.row_version(child))
        })
    }

    fn element(&self, id: Id, env: DrawEnv) -> El {
        let item = &self.nodes[&id];
        let attr = |k: &str| item.attrs.get(k).map(String::as_str);
        let class = item.tokens("class");
        let handles = item.tokens("events");
        let number = |k: &str| attr(k).and_then(|v| v.parse::<f32>().ok());
        let ink = |k: &str| {
            attr(k).map(|name| self.palette.get(name).map(String::as_str).unwrap_or(name))
        };
        let color = |k: &str| ink(k).and_then(hex);
        let target = if self.dragging && (handles("drop") || class("split-panes")) {
            let bounds = self
                .anchors
                .get(&id)
                .cloned()
                .unwrap_or_else(|| Live::new([0.; 4]));
            self.targets.borrow_mut().push((id, bounds.clone()));
            Some(bounds)
        } else {
            None
        };
        if class("intro")
            && let Some(scene) = &self.intro
        {
            return scene.view(self, item, env);
        }
        if class("spark") {
            return motion::burst(
                color("color").unwrap_or(rune::Color::BLACK),
                env.reduced_motion,
            )
            .key(id.to_string());
        }
        let children = || {
            item.children
                .iter()
                .filter(|n| {
                    let child = &self.nodes[n];
                    !(item.attrs.contains_key("layer") && attr("hidden").is_some())
                        && (!child.attrs.contains_key("hidden")
                            || child.attrs.contains_key("layer")
                            || (self.sidebar_left.is_some() && child.class("sidebar")))
                        && !(if self.address_hover {
                            child.class("address-title")
                        } else {
                            child.class("address-path")
                        })
                })
                .map(|&n| self.element(n, env))
        };
        let picture = self
            .pictures
            .get(&id)
            .filter(|image| image.error().is_none());
        let mut el = if let Some(image) = picture {
            images::element(item, image)
        } else if let Some(initial) = attr("monogram") {
            col().child(
                text(initial.to_owned())
                    .font(TextStyle::new(10., 700.))
                    .color(color("color").unwrap_or(rune::Color::WHITE)),
            )
        } else if let Some(value) = &item.text {
            let mut font = TextStyle::new(number("size").unwrap_or(13.), number("weight").unwrap_or(500.))
                .tracking(number("tracking").unwrap_or(0.));
            match attr("family") {
                Some("font-serif") => font.family = rune::Family::Named("New York, Georgia"),
                Some("font-mono") => font.family = rune::Family::SystemMono,
                Some("font-rounded") => font.family = rune::Family::Named("SF Pro Rounded, Arial Rounded MT Bold"),
                Some("font-original") => font.italic = true,
                _ => {}
            }
            let label = text(value.clone());
            let label = if attr("wrap").is_some() { label.wrap() } else { label.truncate() };
            let label = if attr("centerText").is_some() { label.align(rune::Align::Center) } else {label};
            label.shrink().color(color("color").unwrap_or_else(|| hex("#222").unwrap())).font(font)
        } else if let Some(edit) = self.edits.get(&id) {
            let mut font = TextStyle::new(number("size").unwrap_or(13.),500.);
            if attr("family")==Some("font-mono") { font.family = rune::Family::SystemMono; }
            let mut field = text_input(edit, font);
            if item.tag!="textarea" { field=field.single_line(); }
            if attr("type")==Some("password") { field=field.secure(); }
            if (self.surface==0 && attr("widgetField").is_none()) || attr("autofocus").is_some(){ field=field.autofocus(); }
            let ink=color("color").unwrap_or(rune::Color::BLACK);
            field.placeholder(attr("placeholder").unwrap_or_default(),ink.alpha(0.5))
                .label(attr("label").unwrap_or_default())
                .color(ink)
                .on_edit(move |s: &mut Tree| s.edits.get_mut(&id).unwrap())
                .on_input_change(move |s: &mut Tree, _| {
                    let edit=&s.edits[&id];
                    s.echoes.entry(id).or_default().record(&edit.text);
                    println!("event {}",json!({"surface":s.surface,"id":id,"kind":"input","value":edit.text,"start":utf16_start(edit),"end":utf16_end(edit)}));
                })
                .on_input_key(move |s: &mut Tree, e, _| {
                    let edit=&s.edits[&id];
                    if edit.is_composing(){return false}
                    let node=&s.nodes[&id];
                    let Some(key) = fields::handled(node, edit, &e) else {return false};
                    println!("event {}",json!({"surface":s.surface,"id":id,"kind":"keydown","value":key,"shift":e.mods.shift,"meta":e.mods.cmd,"alt":e.mods.alt,"ctrl":e.mods.ctrl,"start":utf16_start(edit),"end":utf16_end(edit)}));
                    true
                })
        } else if let Some(svg) = attr("glyph")
            && let Some(cache) = &self.images
        {
            let ink = ink("color").unwrap_or("#222222");
            let width = number("width").unwrap_or(16.);
            let mut glyphs = self.glyphs.borrow_mut();
            if let Some(hit) = glyphs.get(svg)
                && hit.width == width
                && hit.ink == ink
            {
                col().pixels(&hit.pixels)
            } else {
                let source = glyph(svg).replace("black", ink);
                let image = cache.svg(source.as_bytes(), width, 2.);
                glyphs.insert(
                    svg.to_owned(),
                    Glyph {
                        ink: ink.to_owned(),
                        width,
                        pixels: image.pixels().clone(),
                    },
                );
                col().pixels(image.pixels())
            }
        } else if let Some(image) = &item.gradient && (class("ob-window") || class("ob-swatch")) {
            let mut preview = col().pixels(image);
            if class("ob-window") {
                preview = intro::preview(preview, attr("scheme") == Some("dark"));
            }
            if let Some(c) = color("selected") {
                preview = preview.outline(2., 3., c)
            }
            preview
        } else if class("ob-step") && let Some(max) = number("bodyHeight") {
            intro::step(self, item, env, max)
        } else if class("profile-track") && !env.reduced_motion && let Some(span) = number("span") {
            self.sliding_track(item, env, span)
        } else if attr("virtual").is_some() && item.children.len() > 40 {
            col()
                .w_full()
                .growth(GrowthSpec::default())
                .virtual_rows(
                    item.children.len(),
                    38.,
                    move |tree: &Tree, i| tree.nodes[&id].children[i].to_string().into(),
                    move |tree: &Tree, i| {
                        let row = tree.nodes[&id].children[i];
                        let build = || tree.element(row, env).mb(2.);
                        // Drag targets are collected during the build and text edits
                        // can update locally before the next Effect patch arrives.
                        if tree.dragging || !tree.edits.is_empty() {
                            build()
                        } else {
                            let version = (tree.row_version(row), tree.ink_version, env.reduced_motion, tree.address_hover);
                            rune::memo(row.to_string(), version, build)
                        }
                    },
                )
                .virtual_rows_version(item.version)
        } else {
            let mut wrap = if attr("axis") == Some("row") {
                row()
            } else {
                col()
            };
            if let Some(n) = number("columns") {
                wrap = wrap.equal_columns(n as usize)
            }
            if class("tab-scroll") || attr("scroll").is_some() {
                wrap = wrap
                    .scroll(ScrollSpec {
                        stick_bottom: false,
                    })
                    .min_h(0.)
            }
            if (class("app") || class("little-arc") || class("te-page-blank"))
                && let Some(grain) = &self.grain
                && let Some(alpha) = number("grain")
                && alpha > 0.
            {
                let (columns, rows) = env.tiles;
                for y in 0..rows {
                    for x in 0..columns {
                        wrap = wrap.child(
                            col()
                                .key(format!("grain-{x}-{y}"))
                                .absolute(x as f32 * TILE, y as f32 * TILE)
                                .w(TILE)
                                .h(TILE)
                                .pixels(grain)
                                .opacity(alpha * env.grain_scale)
                                .a11y_hidden(),
                        );
                    }
                }
            }
            wrap.children(children())
                .gap(number("gap").unwrap_or_default())
        }
        .key(id.to_string());
        if let Some(bounds) = target.as_ref().or_else(|| self.anchors.get(&id)) {
            el = el.drawn_rect_into(bounds);
        }
        if let Some(image) = &item.gradient {
            if !class("ob-window") && !class("ob-swatch") {
                el = el.pixels(image)
            }
        } else if let Some(fill) = color("fill")
            && !(picture.is_some() && class("favicon"))
        {
            el = el.fill(fill)
        }
        if class("te-page-blank") {
            let wash = if attr("scheme") == Some("dark") {
                0.09
            } else {
                0.34
            };
            el = el.clip_rounded(10.).child(
                col()
                    .absolute(0., 0.)
                    .w_full()
                    .h_full()
                    .fill(rune::Color::WHITE.alpha(wash)),
            );
        }
        if class("te-pad")
            && let Some((_, pad)) = &self.pad
        {
            el = el.pixels(pad)
        }
        if class("te-handle") || (class("te-swatch") && attr("selected").is_some()) {
            el = el.border(2., rune::Color::WHITE)
        }
        if class("site-scroll") || class("boost-code") {
            el = el.scroll_edge_fade(14.).scroll_margin(14.);
        }
        if attr("siteCard").is_some() {
            let surface = color("fill").unwrap_or(rune::Color::WHITE);
            let dark = self.palette.get("scheme").is_some_and(|s| s == "dark");
            el = el
                .gradient(
                    surface,
                    surface.mix(rune::Color::BLACK, if dark { 0.11 } else { 0.028 }),
                )
                .shadow(
                    10.,
                    28.,
                    rune::Color::BLACK.alpha(if dark { 0.28 } else { 0.17 }),
                )
                .border_gradient(
                    0.7,
                    rune::Color::WHITE.alpha(if dark { 0.18 } else { 0.9 }),
                    rune::Color::BLACK.alpha(0.12),
                );
        } else if attr("panel").is_some() {
            el = el
                .shadow(8., 30., hex("#00000028").unwrap())
                .border(1., hex("#88888830").unwrap());
        }
        el = item.with_motion(el, env.reduced_motion);
        if attr("clip").is_some() {
            el = el.clip_rounded(4.);
        }
        if attr("spinner").is_some() {
            let ink = color("color").unwrap_or(rune::Color::BLACK);
            let mut spinner = col()
                .w(14.)
                .h(14.)
                .radius(7.)
                .border(1.5, ink.alpha(0.25))
                .child(col().absolute(5., 0.).w(4.).h(2.).radius(1.).fill(ink));
            if !env.reduced_motion {
                spinner = spinner.looping(rune::LoopSpec::rotation(0.8));
            }
            el = el.child(spinner);
        }
        if let Some(caption) = attr("caption").filter(|c| !c.is_empty()) {
            el = el.child(
                text(caption.to_owned())
                    .truncate()
                    .shrink()
                    .color(color("color").unwrap_or(rune::Color::BLACK))
                    .font(TextStyle::new(
                        number("size").unwrap_or(12.),
                        number("weight").unwrap_or(500.),
                    )),
            );
        }
        let token = |name: &str| {
            self.palette
                .get(name)
                .and_then(|v| hex(v))
                .unwrap_or(rune::Color::BLACK)
        };
        if let Some(progress) = number("progress") {
            let waiting = attr("waiting").is_some();
            let mut fill = col()
                .key("progress-fill")
                .w_frac(if waiting {
                    0.4
                } else {
                    (progress / 100.).clamp(0., 1.)
                })
                .h_full()
                .radius(3.)
                .fill(token("ink-accent"));
            if waiting && !env.reduced_motion {
                fill = fill.looping(rune::LoopSpec::slide(1.25, [-1., 0.], [2.5, 0.]));
            } else if !env.reduced_motion {
                fill = fill.animate_layout().motion(rune::Spring::new(0.2, 0.));
            }
            el = el
                .role("progressbar")
                .label(attr("label").unwrap_or_default())
                .clip_rounded(3.)
                .child(fill);
        }
        if let Some(mode) = attr("switch") {
            let on = mode == "on";
            let boost = class("boost-switch");
            let (width, height, inset) = if boost {
                (36., 22., 3.)
            } else {
                (28., 16., 2.)
            };
            let size = height - 2. * inset;
            let thumb = col()
                .key("switch-thumb")
                .w(size)
                .h(size)
                .radius(size / 2.)
                .offset(if on { width - size - inset } else { inset }, inset)
                .fill(if boost {
                    token("ink-palette")
                } else {
                    rune::Color::WHITE
                });
            if !class("ob-part-usage") && !boost {
                el = el.child(col().grow(1.));
            }
            let track = match (boost, on) {
                (true, true) => "ink-text",
                (true, false) => "siteWellHover",
                (false, true) => "ink-accent",
                (false, false) => "ink-muted",
            };
            el = el.child(
                row()
                    .w(width)
                    .h(height)
                    .radius(height / 2.)
                    .fill(token(track))
                    .child(thumb),
            );
        }
        if let Some(w) = number("width") {
            el = el.w(w)
        }
        if let Some(h) = number("height") {
            el = el.h(h)
        }
        if attr("width") == Some("100%") {
            el = el.w_full()
        }
        if attr("height") == Some("100%") {
            el = el.h_full()
        }
        if attr("absolute").is_some() {
            el = el.absolute(number("left").unwrap_or(0.), number("top").unwrap_or(0.))
        }
        if let Some(h) = number("maxHeight") {
            el = el.max_h(h)
        }
        if let Some(h) = number("minHeight") {
            el = el.min_h(h)
        }
        if let Some(w) = number("maxWidth") {
            el = el.max_w(w)
        }
        if item.tag == "root" || class("app") {
            el = el.w_full().h_full()
        }
        if let Some(g) = number("grow") {
            el = el.grow(g).min_w(0.).min_h(0.)
        }
        if attr("shrink").is_some()
            || class("tab-title")
            || class("profile-header-name")
            || class("address-text")
            || class("address-title")
            || class("address-path")
            || class("pinned-folder-name")
            || class("media-text")
        {
            el = el.shrink().min_w(0.)
        }
        if class("top-bar") || class("sidebar-edge") || class("unified-bar") {
            let left = match self.sidebar_left {
                Some(x) if class("top-bar") => Some(x),
                Some(x) if class("sidebar-edge") => Some(x - 6.),
                _ => number("left"),
            };
            el = el.pin(left, number("top"), number("right"), None);
        }
        if let Some(opacity) = number("opacity") {
            el = el.opacity(opacity)
        }
        if let Some(r) = number("radius") {
            el = el.radius(r);
            if attr("round").is_none() {
                el = el.continuous_corners();
            }
        }
        if attr("shadow").is_some() {
            el = el.shadow(
                1.,
                3.,
                hex(if self.palette.get("scheme").is_some_and(|s| s == "dark") {
                    "#00000038"
                } else {
                    "#3b1a101a"
                })
                .unwrap(),
            );
        }
        if class("site-action") {
            el = el.border_gradient(
                0.7,
                rune::Color::WHITE.alpha(0.19),
                rune::Color::BLACK.alpha(0.13),
            );
        } else if class("site-footer")
            && let Some(line) = self.palette.get("ink-line").and_then(|v| hex(v))
        {
            el = el.border_sides([1., 0., 0., 0.], line);
        }
        if class("drop-before") || class("drop-after") || class("drop-onto") {
            let c = color("color").unwrap();
            el = if class("drop-onto") {
                el.outline(2., 0., c)
            } else if class("drop-before") {
                el.border_sides([2., 0., 0., 0.], c)
            } else {
                el.border_sides([0., 0., 2., 0.], c)
            };
        }
        if let Some(c) = color("hover") {
            el = el.hover(c)
        }
        if let Some(c) = color("press") {
            el = el.press(c)
        }
        if class("tab")
            || class("address")
            || class("tab-scroll")
            || class("media-player")
            || class("tab-group-header")
            || class("split-part")
        {
            el = el.hover_group()
        }
        if attr("reveal").is_some() {
            el = el.group_opacity(0., 1.)
        }
        if attr("drag") == Some("drag") {
            el = el.window_drag()
        }
        if !env.reduced_motion && attr("confirm").is_some() {
            const CHECK: &[rune::Beat] = &[
                rune::Beat::new(0.).scale(0.58).opacity(0.),
                rune::Beat::new(0.15).scale(1.12),
                rune::Beat::new(0.28).scale(0.98),
                rune::Beat::new(0.36),
            ];
            el = el.sequence(rune::Sequence::new(CHECK));
        }
        if !env.reduced_motion && attr("reload").is_some() {
            const RELOAD: &[rune::Beat] = &[rune::Beat::new(0.).scale(0.78), rune::Beat::new(0.16)];
            el = el.sequence(rune::Sequence::new(RELOAD));
        }
        if !env.reduced_motion && attr("pulse").is_some() {
            el = el.looping(rune::LoopSpec::opacity(1.2, 0., 0.4, 1.))
        }
        if attr("loading").is_some() && class("address") {
            el = el.border(1., color("color").unwrap_or(rune::Color::BLACK).alpha(0.25))
        }
        if attr("glyph").is_some() {
            el = el.a11y_hidden()
        }
        if let Some(title) = attr("title") {
            el = el.help(title)
        }
        if handles("pointerdown") && !class("te-pad") {
            el = el.press_on_down().on_press_tx(move |s: &mut Tree, tx| {
                s.event(id, "pointerdown");
                tx.live_only()
            })
        } else if item.tag == "button"
            || attr("option").is_some()
            || handles("click")
            || attr("toggle").is_some()
        {
            el = el
                .role("button")
                .disabled(attr("disabled").is_some())
                .label(attr("label").unwrap_or_default())
                .no_window_drag();
            if let Some(mode) = attr("switch") {
                el = el.role("switch").checked(mode == "on");
            }
            if attr("disabled").is_none() {
                el = el.focusable(true).on_press_tx(move |s: &mut Tree, tx| {
                    if s.suppress_click.take() != Some(id) {
                        if s.nodes[&id].attrs.contains_key("toggle") {
                            s.event(id, "change")
                        } else {
                            s.event(id, "click");
                        }
                    }
                    tx.live_only()
                });
                if !env.reduced_motion
                    && (class("favorite-select") || attr("widgetButton").is_some())
                {
                    el = el.press_scale(0.96)
                }
            }
        }
        if handles("dblclick") {
            el = el.on_double_press_tx(move |s: &mut Tree, tx| {
                s.event(id, "dblclick");
                tx.live_only()
            })
        }
        if handles("contextmenu") {
            el = el.on_secondary_press(move |s: &mut Tree, p, tx| {
                println!(
                    "event {}",
                    json!({"surface":s.surface,"id":id,"kind":"contextmenu","x":p.x,"y":p.y})
                );
                tx.live_only()
            })
        }
        if handles("mouseup") {
            el = el.on_middle_press(move |s: &mut Tree, tx| {
                s.event(id, "mouseup");
                tx.live_only()
            })
        }
        if class("address") {
            el = el.on_hover_change(|s: &mut Tree, over, tx| {
                s.address_hover = over;
                tx.instant()
            })
        }
        // The menu moves under a stationary pointer as it springs into place.
        // Only actual movement takes the selection back from the keyboard.
        if class("new-menu-row") || class("bark-menu-row") {
            el = el
                .on_pointer_move_local(move |s: &mut Tree, _, tx| {
                    if s.pointed_row != Some(id) {
                        s.pointed_row = Some(id);
                        s.event(id, "mouseenter");
                    }
                    tx.live_only();
                })
                .on_hover_change(move |s: &mut Tree, over, tx| {
                    if !over && s.pointed_row == Some(id) {
                        s.pointed_row = None;
                        s.event(id, "mouseleave");
                    }
                    tx.live_only();
                })
        } else if handles("mouseenter") || handles("mouseleave") {
            el = el.on_hover_change(move |s: &mut Tree, over, tx| {
                s.event(id, if over { "mouseenter" } else { "mouseleave" });
                tx.live_only()
            })
        }
        let minimum = number("min").unwrap_or(0.).clamp(0., 99.);
        let step = number("step").unwrap_or(5.).max(1.);
        if let Some(value) = number("range")
            && attr("disabled").is_none()
        {
            let percent = ((value - minimum) * 100. / (100. - minimum)).clamp(0., 100.);
            let ink = self
                .palette
                .get("ink-accent")
                .and_then(|v| hex(v))
                .unwrap_or(rune::Color::BLACK);
            let track = if class("te-dial") {
                let angle = |v: f32| (135. + 270. * v).to_radians();
                let mut dial = col().w(38.).h(38.).child(
                    col()
                        .absolute(6., 6.)
                        .w(26.)
                        .h(26.)
                        .radius(13.)
                        .fill(ink.alpha(0.17))
                        .border(1., ink.alpha(0.23)),
                );
                for i in 0..=20 {
                    let t = i as f32 / 20.;
                    let a = angle(t);
                    let tick = col()
                        .w(1.6)
                        .h(1.6)
                        .radius(0.8)
                        .absolute(18.2 + 17. * a.cos(), 18.2 + 17. * a.sin())
                        .fill(ink.alpha(if t <= percent / 100. { 1. } else { 0.25 }));
                    dial = dial.child(tick);
                }
                let a = angle(percent / 100.);
                dial.child(
                    col()
                        .w(4.)
                        .h(4.)
                        .radius(2.)
                        .absolute(17. + 8. * a.cos(), 17. + 8. * a.sin())
                        .fill(ink),
                )
            } else {
                row()
                    .h(5.)
                    .w_full()
                    .radius(3.)
                    .fill(ink.alpha(0.18))
                    .child(col().h(5.).grow(percent.max(0.01)).radius(3.).fill(ink))
                    .child(col().w(9.).h(9.).radius(4.5).mt(-2.).fill(ink))
                    .child(col().grow((100. - percent).max(0.01)))
            };
            el = el
                .label(attr("label").unwrap_or_default())
                .on_key(move |s: &mut Tree, e, tx| {
                    let by = match e.key {
                        Key::Up | Key::Right => step,
                        Key::Down | Key::Left => -step,
                        _ => return false,
                    };
                    s.event_value(id, "input", &(value + by).clamp(minimum, 100.).to_string());
                    tx.live_only();
                    true
                })
                .child(track)
                .focusable(true)
                .on_wheel(move |s: &mut Tree, w, tx| {
                    s.event_value(
                        id,
                        "input",
                        &(value + w.dy.signum() * step)
                            .clamp(minimum, 100.)
                            .to_string(),
                    );
                    tx.live_only();
                    true
                });
        }
        if class("profile-viewport") || class("tab-scroll") {
            el = el.on_wheel(move |_: &mut Tree, w, tx| {
                tx.live_only();
                if w.dx.abs() <= w.dy.abs() {
                    return false;
                }
                println!(
                    "event {}",
                    json!({"id":id,"kind":"swipe","x":-w.dx,"y":-w.dy})
                );
                true
            });
        }
        if class("split-divider")
            && let Some(panes) = attr("panes").and_then(|v| v.parse::<Id>().ok())
        {
            el = el.cursor(Cursor::ResizeColumn).no_window_drag().on_drag(
                move |tree: &mut Tree, d, tx| {
                    let kind = match d.phase {
                        Phase::Down => "splitStart",
                        Phase::Move => "split",
                        Phase::Up => "splitEnd",
                    };
                    if let Some(bounds) = tree.anchors.get(&panes) {
                        println!(
                            "event {}",
                            json!({"id":id,"kind":kind,"x":d.dx,"width":bounds.get()[2]})
                        )
                    }
                    tx.live_only()
                },
            )
        } else if (attr("range").is_some() && attr("disabled").is_none()) || class("te-pad") {
            let pad = class("te-pad");
            let dial = class("te-dial");
            let initial = number("range").unwrap_or_default();
            el = el.on_drag(move |s: &mut Tree, d, tx| {
                let [x, y] = d.window_point();
                let [left, top, w, h] = s.anchors[&id].get();
                let a = ((x - left) / w.max(1.)).clamp(0., 1.);
                let b = ((y - top) / h.max(1.)).clamp(0., 1.);
                if dial {
                    let dx = x - left - w / 2.;
                    let dy = y - top - h / 2.;
                    let angle = (dx.hypot(dy) >= 6.).then(|| dy.atan2(dx).to_degrees());
                    match d.phase {
                        Phase::Down => s.dial = Some((initial, angle)),
                        Phase::Move => {
                            if let Some((mut value, last)) = s.dial
                                && let Some(next) = angle
                            {
                                if let Some(prev) = last {
                                    let delta = (next - prev + 540.) % 360. - 180.;
                                    value = (value + 100. * delta / 270.).clamp(0., 100.);
                                    s.event_value(id, "input", &value.to_string());
                                }
                                s.dial = Some((value, angle));
                            }
                        }
                        Phase::Up => s.dial = None,
                    }
                } else if pad {
                    let kind = match d.phase {
                        Phase::Down => "padStart",
                        Phase::Move => "padMove",
                        Phase::Up => "padEnd",
                    };
                    println!(
                        "event {}",
                        json!({"surface":s.surface,"id":id,"kind":kind,"x":a,"y":b})
                    );
                } else {
                    let value = minimum + (((100. - minimum) * a) / step).round() * step;
                    s.event_value(id, "input", &value.min(100.).to_string())
                }
                tx.live_only()
            })
        } else if class("sidebar-edge") {
            el = el.cursor(Cursor::ResizeColumn).no_window_drag().on_drag(
                move |_: &mut Tree, d, tx| {
                    let kind = match d.phase {
                        Phase::Down => "resizeStart",
                        Phase::Move => "resize",
                        Phase::Up => "resizeEnd",
                    };
                    println!("event {}", json!({"id":id,"kind":kind,"x":d.dx}));
                    tx.live_only()
                },
            )
        } else if let Some(source) = attr("dragSource")
            .and_then(|id| id.parse().ok())
            .or_else(|| handles("dragstart").then_some(id))
        {
            // Rune captures the innermost press target. Forward a real drag to the row
            // that owns it, keeping short movements as clicks on its button.
            el = el.on_drag(move |s: &mut Tree, d, tx| match d.phase {
                Phase::Down => {
                    s.suppress_click = None;
                    tx.live_only()
                }
                Phase::Move if !s.dragging && d.dx.hypot(d.dy) < 4. => tx.live_only(),
                Phase::Move => {
                    if !s.dragging {
                        s.dragging = true;
                        s.event(source, "dragstart");
                        tx.instant()
                    } else {
                        s.drop_at("dragover", d.window_point());
                        tx.live_only()
                    }
                }
                Phase::Up if s.dragging => {
                    s.suppress_click = Some(id);
                    if !d.cancelled() {
                        s.drop_at("drop", d.window_point())
                    }
                    s.dragging = false;
                    s.event(source, "dragend");
                    tx.instant()
                }
                Phase::Up => tx.live_only(),
            })
        }
        el = match attr("align") {
            Some("center") => el.items_center(),
            Some("flex-start") => el.items_start(),
            Some("end") => el.items_end(),
            _ => el.items_stretch(),
        };
        el = match attr("justify") {
            Some("center") => el.justify_center(),
            Some("between") => el.justify_between(),
            Some("end") => el.justify_end(),
            _ => el,
        };
        if let Some(left) = self.sidebar_left
            && class("sidebar")
        {
            el = el
                .absolute(left - number("width").unwrap_or(left), 0.)
                .h_full();
        }
        if let Some(left) = self.sidebar_left
            && class("content")
        {
            el = el.pl(left)
        } else if let Some(x) = number("padding-left") {
            el = el.pl(x)
        }
        if let Some(x) = number("padding-right") {
            el = el.pr(x)
        }
        if let Some(x) = number("padding-top") {
            el = el.pt(x)
        }
        if let Some(x) = number("padding-bottom") {
            el = el.pb(x)
        }
        if let Some(x) = number("margin-left") {
            el = el.ml(x)
        }
        if let Some(x) = number("margin-right") {
            el = el.mr(x)
        }
        if let Some(x) = number("margin-top") {
            el = el.mt(x)
        }
        if let Some(x) = number("margin-bottom") {
            el = el.mb(x)
        }
        if class("ob-dot-here") {
            el = el
                .offset(number("stepOffset").unwrap_or_default(), 0.)
                .offset_motion(rune::Spring::new(0.28, 0.06))
        }
        if attr("inert").is_some() {
            el = el.inert().a11y_hidden();
        }
        el = shell::decorate(el, item, self, env);
        if let Some(scene) = &self.intro {
            el = scene.step_motion(item, el, env.reduced_motion)
        }
        el
    }
}

impl Item {
    // Resolve each attribute once for the many presence and event checks in
    // element(). Most nodes have one class, which needs no tokenization.
    fn tokens(&self, key: &'static str) -> impl Fn(&str) -> bool + '_ {
        let value = self.attrs.get(key).map_or("", String::as_str);
        move |name| {
            value == name
                || (value.len() > name.len()
                    && value.split_ascii_whitespace().any(|token| token == name))
        }
    }
    fn class(&self, c: &str) -> bool {
        self.tokens("class")(c)
    }
}

fn view(tree: &Tree, cx: &mut Cx<Tree>) -> El {
    if let Some(id) = tree.focused.get()
        && let Some(rect) = cx.caret(&id.to_string())
    {
        tree.caret.set(rect);
    }
    tree.targets.borrow_mut().clear();
    if let Some(root) = tree.nodes.get(&0) {
        if let Some(color) = root
            .children
            .first()
            .and_then(|id| tree.nodes[id].attrs.get("focus"))
            .and_then(|s| hex(s))
        {
            cx.focus_ring(2., -2., color)
        }
        let tiles = if tree.palette.get("grain").is_some_and(|v| v != "0") {
            cx.layout_with("0", |[_, _, w, h]| {
                ((w / TILE).ceil() as usize, (h / TILE).ceil() as usize)
            })
            .unwrap_or((4, 3))
        } else {
            (0, 0)
        };
        tree.element(
            0,
            DrawEnv {
                tiles,
                grain_scale: if cx.env().scale < 1.5 { 0.5 } else { 1. },
                reduced_motion: cx.is_reduced_motion(),
            },
        )
    } else {
        col()
    }
}

fn main() {
    if std::env::args()
        .nth(1)
        .is_some_and(|s| !s.starts_with("--"))
    {
        // Generate the shared noise and both immutable colour wheels while
        // Metal starts up, never during a live switch between theme modes.
        std::thread::spawn(|| {
            backdrop::grain();
            backdrop::color_pad(false);
            backdrop::color_pad(true);
        });
        rune::embed::prewarm();
    }
    let mut spec = AppSpec::new("Bark · Rune", (1440., 900.), Tree::default, view);
    spec.setup = Some(|tree, wake| {
        tree.images = Some(ImageCache::new(wake));
        tree.grain = Some(backdrop::grain());
        if std::env::args().nth(1).as_deref() == Some("--fixture") {
            let mut gradients = Gradients::default();
            for line in io::stdin().lock().lines().map_while(Result::ok) {
                tree.apply(gradients.decode(&line).expect("fixture patch"));
            }
            if let Some(scene) = &mut tree.intro {
                let seconds = std::env::args()
                    .skip_while(|a| a != "--intro-at")
                    .nth(1)
                    .and_then(|v| v.parse::<f32>().ok())
                    .unwrap_or(4.);
                scene.sample_at(std::time::Duration::from_secs_f32(seconds.clamp(0., 10.)));
            }
        }
    });
    let args = std::env::args().skip(1);
    let stream = std::env::args().nth(1).as_deref() == Some("--stream");
    let args = if stream || std::env::args().nth(1).as_deref() == Some("--fixture") {
        args.skip(1).collect()
    } else {
        Vec::new()
    };
    let app = App::new(spec).args(args).chrome(Chrome {
        traffic_lights: Some((18., 18.)),
        drag_regions: true,
        ..Chrome::DEFAULT
    });
    let handle = app.handle();
    let bench = std::env::args().nth(1).as_deref() == Some("--bench");
    let mut drawn = 0;
    let timings = std::rc::Rc::new(std::cell::Cell::new((0., 0., 0.)));
    let replay = std::env::var_os("BARK_RUNE_REPLAY").is_some();
    // A real-time headless run has no NSWindow or on_frame_drawn hook. Stamp each
    // submission with the last input applied on Rune's own thread.
    let revision = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let app = if stream {
        let handle = handle.clone();
        let latest = revision.clone();
        app.on_ready(move |_| {
            let handle = handle.clone();
            let latest = latest.clone();
            std::thread::spawn(move || {
                let mut gradients = Gradients::default();
                for line in io::stdin().lock().lines().map_while(Result::ok) {
                    let patch = gradients.decode(&line).expect("stream patch");
                    let latest = latest.clone();
                    handle.update(move |tree, tx| {
                        if tree.moves(&patch) {
                            tx.animated()
                        } else {
                            tx.instant()
                        }
                        tree.apply(patch);
                        latest.store(tree.revision, std::sync::atomic::Ordering::Relaxed);
                    });
                }
            });
        })
    } else {
        app
    };
    let mut previous = None;
    let app = if bench || replay || stream {
        let timings = timings.clone();
        app.on_frame_encoded(move |frame| {
            if let (Some(update), Some(encode)) = (frame.update_ms(), frame.encode_ms()) {
                timings.set((update, encode, frame.refresh_hz().unwrap_or_default()));
                if replay || stream {
                    let now = frame.at();
                    let gap = previous
                        .replace(now)
                        .map_or(0., |last| now.duration_since(last).as_secs_f64() * 1000.);
                    println!(
                        "frame {update} {encode} {gap} {}",
                        revision.load(std::sync::atomic::Ordering::Relaxed)
                    );
                }
            }
        })
    } else {
        app
    };
    app.on_frame_drawn(move |rt| {
        let focused = rt
            .state
            .edits
            .iter()
            .find_map(|(&id, edit)| edit.focused.then_some(id));
        if let Some(previous) = rt.state.focused.replace(focused)
            && Some(previous) != focused
            && rt.state.edits.contains_key(&previous)
        {
            rt.state.event(previous, "blur")
        }
        if bench && drawn != rt.state.revision {
            drawn = rt.state.revision;
            let (update, encode, hz) = timings.get();
            println!(
                "drawn {drawn} {update} {encode} {hz} {}",
                rt.state.patch_ms.take()
            );
        }
        if let Some(id) = rt.state.click.get()
            && let Some((x, y)) = rt.find(&id.to_string())
        {
            rt.state.click.set(None);
            // SAFETY: this hook runs on the main thread, with the window still alive.
            unsafe { bark_click(0, x, y) }
        }
    })
    .on_window(move |window| {
        window
            .with_raw_handle(|raw| {
                let RawWindowHandle::AppKit(mac) = raw.as_raw() else {
                    unreachable!()
                };
                // SAFETY: Rune lends its live AppKit content view on the main thread.
                unsafe { bark_attach(mac.ns_view.as_ptr(), surface::drive) };
            })
            .unwrap();
        let handle = handle.clone();
        std::thread::spawn(move || {
            let mut gradients = Gradients::default();
            for line in io::stdin().lock().lines().map_while(Result::ok) {
                if let Some(json) = line.strip_prefix("patch ") {
                    let start = bench.then(std::time::Instant::now);
                    let Ok(patch) = gradients.decode(json) else {
                        eprintln!("Invalid Rune patch");
                        std::process::exit(1)
                    };
                    let decode = start.map(|t| t.elapsed());
                    handle.update(move |tree, tx| {
                        let start = bench.then(std::time::Instant::now);
                        if tree.moves(&patch) {
                            tx.animated()
                        } else {
                            tx.instant()
                        }
                        tree.apply(patch);
                        if let (Some(decode), Some(start)) = (decode, start) {
                            tree.patch_ms.set(
                                tree.patch_ms.get()
                                    + (decode + start.elapsed()).as_secs_f64() * 1000.,
                            );
                        }
                    });
                } else if let Some(value) = line.strip_prefix("sidebar ") {
                    let left = value.parse::<f32>().ok();
                    handle.update(move |tree, tx| {
                        tx.instant();
                        tree.sidebar_left = left;
                    });
                } else if let Some(payload) = line.strip_prefix("surface ") {
                    let Some((id, data)) = payload.split_once(' ') else {
                        continue;
                    };
                    let (Ok(id), Ok(patch)) = (id.parse::<i32>(), gradients.decode(data)) else {
                        eprintln!("Invalid Rune surface patch");
                        continue;
                    };
                    handle.update_if(move |_, _| {
                        surface::patch(id, patch);
                        false
                    });
                } else if let Some(id) = line.strip_prefix("click ").and_then(|v| v.parse().ok()) {
                    handle.update(move |tree, _| tree.click.set(Some(id)));
                } else if let Ok(cmd) = CString::new(line) {
                    handle.update_if(move |_, _| {
                        // SAFETY: AppHandle runs on the main thread. Swift reads this string synchronously.
                        unsafe { bark_command(cmd.as_ptr()) };
                        false
                    });
                }
            }
            handle.quit();
        });
    })
    .run();
}
