//! Chromium pages beside WebKit's, through the Chromium Embedded Framework (CEF), in a build with the
//! `chromium` feature.
//!
//! A Chromium page is a windowed CEF browser: an `NSView` of Chromium's own inside the container
//! `Chromium.swift` makes, so AppKit stacks, clips and focuses it as it does a `WKWebView`. The shell
//! speaks to it with the commands and events every page has (`transport.ts`); a command reaches here
//! when it names `engine: "chromium"`, or a page made so. What a page is asked that only its renderer
//! knows (a script's value, a picture of it) goes through the DevTools protocol, which the browser
//! process speaks without code of ours in the renderer.
//!
//! The framework is loaded from `Frameworks/` beside the executable's folder, as in an app bundle, and
//! the same executable runs Chromium's helper processes (`child`). CEF shares the main thread's run
//! loop: it asks for its work to be done (`on_schedule_message_pump_work`) and the main queue does it.

use cef::*;
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    ffi::{CStr, CString, c_char, c_void},
    io::Write,
    path::PathBuf,
    rc::Rc,
};

/// Where the framework is: `Frameworks` beside the folder of the executable, as in an app bundle.
fn framework() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?.canonicalize().ok()?;
    let path = exe
        .parent()?
        .join("../Frameworks/Chromium Embedded Framework.framework");
    path.exists().then(|| path.canonicalize().ok()).flatten()
}

/// Loads the framework, once. `false` when this build has none beside it.
fn load() -> bool {
    thread_local!(static LOADED: Cell<Option<bool>> = const { Cell::new(None) });
    LOADED.with(|loaded| {
        if let Some(done) = loaded.get() {
            return done;
        }
        let done = framework().is_some_and(|path| {
            let Ok(path) = CString::new(
                path.join("Chromium Embedded Framework")
                    .to_string_lossy()
                    .as_bytes(),
            ) else {
                return false;
            };
            // SAFETY: the path is a C string that lives through the call.
            load_library(Some(unsafe { &*path.as_ptr() })) == 1
        });
        if done {
            let _ = api_hash(sys::CEF_API_VERSION_LAST, 0);
        }
        loaded.set(Some(done));
        done
    })
}

/// Runs Chromium's helper process this is, when it is one (`--type=…`), and gives its exit code.
pub fn child() -> Option<i32> {
    if !std::env::args().any(|arg| arg.starts_with("--type=")) {
        return None;
    }
    if !load() {
        return Some(1);
    }
    let args = args::Args::new();
    let mut app = BarkApp::new();
    Some(execute_process(
        Some(args.as_main_args()),
        Some(&mut app),
        std::ptr::null_mut(),
    ))
}

unsafe extern "C" {
    /// Gives the app the methods Chromium asks of `NSApp` (`CrAppControlProtocol`), in `Chromium.swift`.
    fn bark_chromium_app();
    /// Hands Swift the function it sends Chromium's commands to.
    fn bark_chromium_install(command: extern "C" fn(*const c_char, *mut c_void));
    static _dispatch_main_q: c_void;
    fn dispatch_async_f(
        queue: *const c_void,
        context: *mut c_void,
        work: extern "C" fn(*mut c_void),
    );
    fn dispatch_after_f(
        when: u64,
        queue: *const c_void,
        context: *mut c_void,
        work: extern "C" fn(*mut c_void),
    );
    fn dispatch_time(when: u64, delta: i64) -> u64;
    /// Whether the app says what it uses a permission for (`Chromium.swift`).
    fn bark_chromium_described(permission: *const c_char) -> bool;
    /// The name of the app that opens a link, copied with `strdup`, or null.
    fn bark_chromium_app_for(url: *const c_char) -> *mut c_char;
    /// Opens a link in the app the system opens it in.
    fn bark_chromium_open(url: *const c_char);
    fn CC_SHA256(data: *const c_void, len: u32, digest: *mut u8) -> *mut u8;
    fn free(pointer: *mut c_void);
}

/// Offers Chromium pages to Swift when this build has the framework beside it.
pub fn install() {
    if framework().is_some() {
        // SAFETY: called on the main thread once the window is up; Swift keeps the function.
        unsafe { bark_chromium_install(command) };
    }
}

/// Runs `work` on the main thread, after `delay_ms` (0: as soon as the queue gets to it).
fn later(delay_ms: i64, work: Box<dyn FnOnce()>) {
    extern "C" fn run(context: *mut c_void) {
        // SAFETY: `context` is the box `later` leaked, run once.
        let work = unsafe { Box::from_raw(context.cast::<Box<dyn FnOnce()>>()) };
        work();
    }
    let context = Box::into_raw(Box::new(work)).cast::<c_void>();
    // SAFETY: the main queue lives as long as the process; `run` frees the context.
    unsafe {
        let queue = &raw const _dispatch_main_q;
        if delay_ms <= 0 {
            dispatch_async_f(queue, context, run);
        } else {
            dispatch_after_f(dispatch_time(0, delay_ms * 1_000_000), queue, context, run);
        }
    }
}

/// The work CEF asked for, done on the main thread, and never inside itself.
fn pump() {
    thread_local!(static PUMPING: Cell<bool> = const { Cell::new(false) });
    if PUMPING.with(|pumping| pumping.replace(true)) {
        return;
    }
    do_message_loop_work();
    PUMPING.with(|pumping| pumping.set(false));
}

/// The longest CEF waits for its work while a page is open, as `cefclient`'s pump does.
const PUMP_MS: i64 = 1000 / 30;

/// Keeps the pump going while there are pages, at `PUMP_MS`, beside the work CEF schedules.
fn heartbeat() {
    if !STATE.with(|state| state.borrow().as_ref().is_some_and(|s| !s.pages.is_empty())) {
        BEATING.with(|beating| beating.set(false));
        return;
    }
    pump();
    later(PUMP_MS, Box::new(heartbeat));
}
thread_local!(static BEATING: Cell<bool> = const { Cell::new(false) });

fn emit(tag: &str, id: i64, mut fields: Value) {
    if let Value::Object(map) = &mut fields {
        map.insert("_tag".into(), tag.into());
        map.insert("id".into(), id.into());
    }
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{fields}");
    let _ = out.flush();
}

fn reply(serial: i64, result: Result<Value, String>) {
    match result {
        Ok(value) => emit("Result", serial, json!({ "value": value })),
        Err(error) => emit("Result", serial, json!({ "value": null, "error": error })),
    }
}

/// How a page got where it is among its Back and Forward (`step` in `transport.ts`).
#[derive(Default, Clone, Copy)]
struct Trail {
    index: i32,
    total: i32,
}

/// What to do with the DevTools protocol's answer to a message a page sent.
type Answer = Box<dyn FnOnce(i64, Result<Value, String>)>;

struct Page {
    browser: Browser,
    /// Its Back and Forward as last told.
    trail: Trail,
    loading: bool,
    /// Its load failed: the end of it is said as that, not as a finish.
    failed: bool,
    /// How many documents it has committed, to tell an address change of a new document from one in it.
    commits: u64,
    url: String,
    /// Its search: the text, the shell's number for the request, and the match it is on, which Chromium
    /// may say before its last word on the search.
    find: (String, i64, i32),
    /// The isolated worlds made in its document, by the shell's number for each.
    worlds: HashMap<i64, i64>,
    answers: HashMap<i32, Answer>,
    /// The profile it is in, whose downloads and data are its.
    profile: String,
    /// When the person last answered its question about another app: until `EXTERNAL_QUIET_MS` after,
    /// it asks none, as a page that asks again as soon as it hears no would ask forever.
    external_answered: Option<std::time::Instant>,
    _observer: Option<Registration>,
}

/// A question a page waits on, until the shell answers it with its serial (`transport.ts`).
enum Question {
    SignIn(AuthCallback),
    Trust(Callback),
    Media(MediaAccessCallback, u32),
    Prompt(PermissionPromptCallback),
    External(String),
}

/// A download, by Chromium's id for it, from when it starts until it ends.
#[derive(Default)]
struct Download {
    /// Waits to hear where the download goes (`downloadTo`): nothing arrives before.
    before: Option<BeforeDownloadCallback>,
    /// What pauses, resumes and cancels it, as Chromium last gave it.
    item: Option<DownloadItemCallback>,
    /// The shell let it go before Chromium gave what cancels it.
    cancelled: bool,
}

#[derive(Default)]
struct State {
    pages: HashMap<i64, Page>,
    /// Each browser's page, by CEF's identifier for it.
    ids: HashMap<i32, i64>,
    /// Each profile's request context: its cookies, cache and storage.
    contexts: HashMap<String, RequestContext>,
    /// Where persistent profiles keep their data, under the folder CEF was started with.
    root: PathBuf,
    next_message: i32,
    /// Whether Chromium's context is up: a browser made before is not made (`on_context_initialized`).
    ready: bool,
    /// The pages asked for before then, made as it is.
    waiting: Vec<(Value, usize)>,
    /// Pages the shell let go of before Chromium had made them: closed as they are made.
    dropped: std::collections::HashSet<i64>,
    /// Each page's profile, from when the shell asks for it.
    profiles: HashMap<i64, String>,
    /// The questions pages wait on, by serial, with the page that asked.
    questions: HashMap<i64, (i64, Question)>,
    last_question: i64,
    downloads: HashMap<u32, Download>,
    /// Downloads the shell started (`download`), by the browser and address they started in: those are
    /// no page's.
    starting: Vec<(i32, String)>,
    /// The ids of downloads that never began, below every id Chromium gives one.
    refused: i64,
}

thread_local!(static STATE: RefCell<Option<State>> = const { RefCell::new(None) });

fn with<R>(f: impl FnOnce(&mut State) -> R) -> Option<R> {
    STATE.with(|state| state.borrow_mut().as_mut().map(f))
}

fn page_of(browser: Option<&mut Browser>) -> Option<i64> {
    let id = browser?.identifier();
    with(|state| state.ids.get(&id).copied()).flatten()
}

/// Starts CEF on first use, with its data in `root` (the profile folder's `Chromium`).
fn start(root: &str) -> bool {
    if STATE.with(|state| state.borrow().is_some()) {
        return true;
    }
    if !load() {
        return false;
    }
    // SAFETY: on the main thread, before CEF reads `NSApp`.
    unsafe { bark_chromium_app() };
    let Some(framework) = framework() else {
        return false;
    };
    let exe = std::env::current_exe().unwrap_or_default();
    let root = PathBuf::from(root);
    let settings = Settings {
        no_sandbox: 1,
        external_message_pump: 1,
        command_line_args_disabled: 1,
        browser_subprocess_path: CefString::from(exe.to_string_lossy().as_ref()),
        framework_dir_path: CefString::from(framework.to_string_lossy().as_ref()),
        root_cache_path: CefString::from(root.to_string_lossy().as_ref()),
        persist_session_cookies: 1,
        log_severity: LogSeverity::WARNING,
        keychain_service_name: CefString::from("Bark Chromium Safe Storage"),
        keychain_account_name: CefString::from("Bark"),
        ..Default::default()
    };
    // Before CEF starts, which may say its context is up while it does (`on_context_initialized`).
    STATE.with(|state| {
        *state.borrow_mut() = Some(State {
            root,
            ..Default::default()
        })
    });
    let args = args::Args::new();
    let mut app = BarkApp::new();
    if initialize(
        Some(args.as_main_args()),
        Some(&settings),
        Some(&mut app),
        std::ptr::null_mut(),
    ) != 1
    {
        eprintln!("Chromium did not start");
        STATE.with(|state| state.borrow_mut().take());
        return false;
    }
    true
}

/// The profile's request context: on disk under its `store` for a persistent profile, in memory otherwise.
fn context(state: &mut State, profile: &str, store: Option<&str>) -> Option<RequestContext> {
    if let Some(found) = state.contexts.get(profile) {
        return Some(found.clone());
    }
    let cache = store
        .map(|store| state.root.join(store).to_string_lossy().into_owned())
        .unwrap_or_default();
    let settings = RequestContextSettings {
        cache_path: CefString::from(cache.as_str()),
        persist_session_cookies: 1,
        ..Default::default()
    };
    let made = request_context_create_context(Some(&settings), None)?;
    state.contexts.insert(profile.into(), made.clone());
    Some(made)
}

/// Gives a Chromium command to its page, from Swift. `view` is the container a new page goes into.
extern "C" fn command(json: *const c_char, view: *mut c_void) {
    // SAFETY: Swift passes a C string that lives through this synchronous call.
    let Ok(text) = unsafe { CStr::from_ptr(json) }.to_str() else {
        return;
    };
    let Ok(cmd) = serde_json::from_str::<Value>(text) else {
        return;
    };
    apply(&cmd, view);
}

fn string(cmd: &Value, key: &str) -> Option<String> {
    cmd.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn apply(cmd: &Value, view: *mut c_void) {
    let op = cmd.get("op").and_then(Value::as_str).unwrap_or_default();
    let id = cmd.get("id").and_then(Value::as_i64).unwrap_or_default();
    let serial = cmd.get("serial").and_then(Value::as_i64);
    match op {
        "create" => create(cmd, id, view),
        "cookies" | "setCookies" | "clear" => {
            let Some(serial) = serial else { return };
            session(op, cmd, serial)
        }
        "download" => start_download(cmd),
        "downloadTo" | "downloadPause" | "downloadResume" | "downloadCancel" => {
            let Some(download) = cmd.get("download").and_then(Value::as_i64) else {
                return;
            };
            download_command(op, cmd, download)
        }
        "credentials" | "trust" | "external" | "permission" => {
            if let Some(serial) = serial {
                answer(op, cmd, serial)
            }
        }
        "retire" => {
            if let Some(profile) = string(cmd, "profile") {
                with(|state| state.contexts.remove(&profile));
            }
        }
        "dispose" if with(|state| !state.pages.contains_key(&id)) == Some(true) => {
            with(|state| {
                state.waiting.retain(|(cmd, _)| cmd["id"] != id);
                state.dropped.insert(id);
            });
        }
        _ => {
            let Some(browser) =
                with(|state| state.pages.get(&id).map(|page| page.browser.clone())).flatten()
            else {
                if let Some(serial) = serial {
                    reply(serial, Err("No such page".into()));
                }
                return;
            };
            page_command(op, cmd, id, serial, &browser);
        }
    }
}

fn create(cmd: &Value, id: i64, view: *mut c_void) {
    let (Some(profile), Some(root)) = (string(cmd, "profile"), string(cmd, "root")) else {
        return emit(
            "Failed",
            id,
            json!({ "message": "A Chromium page needs a profile" }),
        );
    };
    if view.is_null() || !start(&root) {
        return emit(
            "Failed",
            id,
            json!({ "message": "Chromium is unavailable" }),
        );
    }
    let waits = with(|state| {
        state.profiles.insert(id, profile.clone());
        if !state.ready {
            state.waiting.push((cmd.clone(), view as usize));
        }
        !state.ready
    })
    .unwrap_or(false);
    if waits {
        return;
    }
    let store = string(cmd, "store");
    let Some(mut context) = with(|state| context(state, &profile, store.as_deref())).flatten()
    else {
        return emit(
            "Failed",
            id,
            json!({ "message": "Chromium has no session for the profile" }),
        );
    };
    let info = WindowInfo::default().set_as_child(
        view.cast(),
        &Rect {
            x: 0,
            y: 0,
            width: 1,
            height: 1,
        },
    );
    let mut client = BarkClient::new(id);
    let settings = BrowserSettings::default();
    // Made on Chromium's turn: the page is the shell's once it is (`on_after_created`).
    if browser_host_create_browser(
        Some(&info),
        Some(&mut client),
        Some(&CefString::from("about:blank")),
        Some(&settings),
        None,
        Some(&mut context),
    ) != 1
    {
        emit(
            "Failed",
            id,
            json!({ "message": "Chromium could not make the page" }),
        );
    }
}

/// The page Chromium made for the shell's `id`, which commands reach from now on.
fn made(id: i64, browser: Browser) {
    if with(|state| state.dropped.remove(&id)) == Some(true) {
        if let Some(host) = browser.host() {
            host.close_browser(1);
        }
        return;
    }
    let observer = browser.host().and_then(|host| {
        let mut observer = BarkDevTools::new();
        host.add_dev_tools_message_observer(Some(&mut observer))
    });
    with(|state| {
        state.ids.insert(browser.identifier(), id);
        let profile = state.profiles.get(&id).cloned().unwrap_or_default();
        state.pages.insert(
            id,
            Page {
                browser,
                trail: Trail::default(),
                loading: false,
                failed: false,
                commits: 0,
                url: String::new(),
                find: (String::new(), 0, 0),
                worlds: HashMap::new(),
                answers: HashMap::new(),
                profile,
                external_answered: None,
                _observer: observer,
            },
        );
    });
    if !BEATING.with(|beating| beating.replace(true)) {
        later(0, Box::new(heartbeat));
    }
    emit("Ready", id, json!({}));
}

/// Chromium's zoom level for a factor: each level is 20% larger than the one before.
fn level(factor: f64) -> f64 {
    if factor > 0. {
        factor.ln() / 1.2f64.ln()
    } else {
        0.
    }
}

fn page_command(op: &str, cmd: &Value, id: i64, serial: Option<i64>, browser: &Browser) {
    let host = browser.host();
    match op {
        "dispose" => {
            if let Some(host) = host {
                host.close_browser(1);
            }
        }
        "navigate" => {
            let url = string(cmd, "url").unwrap_or_default();
            let offset = cmd.get("offset").and_then(Value::as_i64).unwrap_or(0);
            // A step along its own Back and Forward, where the entry is the one the shell means.
            if offset == -1 && browser.can_go_back() == 1 {
                browser.go_back()
            } else if offset == 1 && browser.can_go_forward() == 1 {
                browser.go_forward()
            } else if let Some(frame) = browser.main_frame() {
                frame.load_url(Some(&CefString::from(url.as_str())))
            }
        }
        "reload" => {
            if cmd.get("fromOrigin").and_then(Value::as_bool) == Some(true) {
                browser.reload_ignore_cache()
            } else {
                browser.reload()
            }
        }
        "focus" => {
            if let Some(host) = host {
                host.set_focus(1)
            }
        }
        "zoom" => {
            let factor = cmd.get("value").and_then(Value::as_f64).unwrap_or(1.);
            if let Some(host) = host {
                host.set_zoom_level(level(factor))
            }
        }
        "mute" => {
            let muted = cmd.get("value").and_then(Value::as_bool) == Some(true);
            if let Some(host) = host {
                host.set_audio_muted(muted.into())
            }
        }
        "devtools" => {
            if let Some(host) = host {
                host.show_dev_tools(Some(&WindowInfo::default()), None, None, None)
            }
        }
        "print" => {
            if let Some(host) = host {
                host.print()
            }
        }
        "find" => {
            let text = string(cmd, "text").unwrap_or_default();
            let request = cmd.get("request").and_then(Value::as_i64).unwrap_or(0);
            let backwards = cmd.get("backwards").and_then(Value::as_bool) == Some(true);
            let next = with(|state| {
                state.pages.get_mut(&id).is_some_and(|page| {
                    let again = page.find.0 == text;
                    page.find = (text.clone(), request, 0);
                    again
                })
            })
            .unwrap_or(false);
            if let Some(host) = host {
                host.find(
                    Some(&CefString::from(text.as_str())),
                    (!backwards).into(),
                    0,
                    next.into(),
                )
            }
        }
        "stopFind" => {
            let clear = cmd.get("clear").and_then(Value::as_bool) == Some(true);
            with(|state| {
                state
                    .pages
                    .get_mut(&id)
                    .map(|page| page.find = (String::new(), 0, 0))
            });
            if let Some(host) = host {
                host.stop_finding(clear.into())
            }
        }
        "script" => {
            if let Some(serial) = serial {
                script(id, serial, cmd)
            }
        }
        "capture" => {
            if let Some(serial) = serial {
                capture(id, serial, cmd.get("maxWidth").and_then(Value::as_f64))
            }
        }
        _ => {
            if let Some(serial) = serial {
                reply(serial, Err(format!("Chromium pages do not do {op} yet")))
            }
        }
    }
}

/// Sends the page's renderer a DevTools protocol message, and gives what it answers to `then`.
fn devtools(id: i64, method: &str, params: Value, then: Answer) {
    let sent = with(|state| {
        state.next_message += 1;
        let message = state.next_message;
        let page = state.pages.get_mut(&id)?;
        page.answers.insert(message, then);
        let text = json!({ "id": message, "method": method, "params": params }).to_string();
        let host = page.browser.host()?;
        Some((message, host, text))
    })
    .flatten();
    let Some((message, host, text)) = sent else {
        return;
    };
    if host.send_dev_tools_message(Some(text.as_bytes())) != 1 {
        let then = with(|state| {
            state
                .pages
                .get_mut(&id)
                .and_then(|page| page.answers.remove(&message))
        })
        .flatten();
        if let Some(then) = then {
            then(id, Err("The page did not take the message".into()));
        }
    }
}

/// What `Runtime.evaluate` gave: the value, or the exception the script threw.
fn evaluated(result: Result<Value, String>) -> Result<Value, String> {
    let result = result?;
    if let Some(details) = result.get("exceptionDetails") {
        let text = details
            .pointer("/exception/description")
            .or_else(|| details.get("text"))
            .and_then(Value::as_str)
            .unwrap_or("Script failed");
        return Err(text.to_owned());
    }
    Ok(result
        .pointer("/result/value")
        .cloned()
        .unwrap_or(Value::Null))
}

/// Runs a script in the page's main world, or in the isolated world the shell numbers `world`, which is
/// made in the page's document the first time it is asked for.
fn script(id: i64, serial: i64, cmd: &Value) {
    let code = string(cmd, "code").unwrap_or_default();
    let gesture = cmd.get("gesture").and_then(Value::as_bool) == Some(true);
    let world = cmd.get("world").and_then(Value::as_i64);
    let run = move |id: i64, context: Option<i64>| {
        let mut params = json!({
            "expression": code,
            "returnByValue": true,
            "userGesture": gesture,
            "awaitPromise": gesture,
        });
        if let Some(context) = context {
            params["contextId"] = context.into();
        }
        devtools(
            id,
            "Runtime.evaluate",
            params,
            Box::new(move |_, result| reply(serial, evaluated(result))),
        );
    };
    let Some(world) = world else {
        return run(id, None);
    };
    if let Some(context) = with(|state| {
        state
            .pages
            .get(&id)
            .and_then(|page| page.worlds.get(&world).copied())
    })
    .flatten()
    {
        return run(id, Some(context));
    }
    devtools(
        id,
        "Page.getFrameTree",
        json!({}),
        Box::new(move |id, tree| {
            let Some(frame) = tree
                .ok()
                .and_then(|tree| tree.pointer("/frameTree/frame/id").cloned())
            else {
                return reply(serial, Err("The page has no frame".into()));
            };
            devtools(
                id,
                "Page.createIsolatedWorld",
                json!({ "frameId": frame, "worldName": format!("bark-{world}") }),
                Box::new(move |id, made| {
                    let Some(context) = made
                        .ok()
                        .and_then(|made| made.get("executionContextId").and_then(Value::as_i64))
                    else {
                        return reply(serial, Err("Chromium made no isolated world".into()));
                    };
                    with(|state| {
                        state
                            .pages
                            .get_mut(&id)
                            .map(|page| page.worlds.insert(world, context))
                    });
                    run(id, Some(context));
                }),
            );
        }),
    );
}

/// A picture of the page as base64: a PNG, or a JPEG no wider than `max_width` pixels when one is given.
fn capture(id: i64, serial: i64, max_width: Option<f64>) {
    let shot = move |id: i64, params: Value| {
        devtools(
            id,
            "Page.captureScreenshot",
            params,
            Box::new(move |_, result| {
                reply(
                    serial,
                    result.map(|shot| shot.get("data").cloned().unwrap_or(Value::Null)),
                )
            }),
        )
    };
    let Some(max_width) = max_width.filter(|width| *width > 0.) else {
        return shot(id, json!({ "format": "png" }));
    };
    devtools(
        id,
        "Page.getLayoutMetrics",
        json!({}),
        Box::new(move |id, metrics| {
            let metrics = metrics.unwrap_or_default();
            let viewport = metrics
                .get("cssVisualViewport")
                .cloned()
                .unwrap_or_default();
            let number = |key: &str| viewport.get(key).and_then(Value::as_f64).unwrap_or(0.);
            let (width, height) = (number("clientWidth"), number("clientHeight"));
            if width <= 0. || height <= 0. {
                return shot(id, json!({ "format": "jpeg" }));
            }
            // A small page is never enlarged for a snapshot.
            let scale = (max_width / width).min(1.);
            shot(
                id,
                json!({
                    "format": "jpeg",
                    "quality": 80,
                    "clip": {
                        "x": number("pageX"), "y": number("pageY"),
                        "width": width, "height": height, "scale": scale,
                    },
                }),
            )
        }),
    );
}

/// A profile's cookies, set or cleared, as `transport.ts` asks a session.
fn session(op: &str, cmd: &Value, serial: i64) {
    let (Some(profile), Some(root)) = (string(cmd, "profile"), string(cmd, "root")) else {
        return reply(serial, Err("A session request needs a profile".into()));
    };
    if !start(&root) {
        return reply(serial, Err("Chromium is unavailable".into()));
    }
    let store = string(cmd, "store");
    let Some(manager) = with(|state| context(state, &profile, store.as_deref()))
        .flatten()
        .and_then(|context| context.cookie_manager(None))
    else {
        return reply(
            serial,
            Err("Chromium has no cookies for the profile".into()),
        );
    };
    match op {
        "cookies" => {
            let visit = Rc::new(Visit {
                found: RefCell::new(Vec::new()),
                answered: Cell::new(false),
                serial,
            });
            let mut visitor = BarkCookies::new(visit.clone());
            if manager.visit_all_cookies(Some(&mut visitor)) != 1 {
                return reply(serial, Err("Chromium could not read the cookies".into()));
            }
            later(NO_COOKIES_MS, Box::new(move || visit.answer()));
        }
        "setCookies" => {
            let list = cmd
                .get("cookies")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let mut all = true;
            for details in &list {
                let Some((url, cookie)) = cookie_of(details) else {
                    all = false;
                    continue;
                };
                all &=
                    manager.set_cookie(Some(&CefString::from(url.as_str())), Some(&cookie), None)
                        == 1;
            }
            reply(
                serial,
                if all {
                    Ok(Value::Null)
                } else {
                    Err("A cookie was not set".into())
                },
            );
        }
        _ => {
            let origin = string(cmd, "origin");
            let cache = cmd.get("cache").and_then(Value::as_bool) == Some(true);
            // Every cookie of the profile's, or of the origin's.
            if !cache {
                let url = origin.clone().unwrap_or_default();
                manager.delete_cookies(Some(&CefString::from(url.as_str())), None, None);
            }
            // The cache and a site's storage are cleared by the DevTools protocol, which a page of the
            // profile speaks for the whole profile. With none open, Chromium holds none of it in memory,
            // and what is on disk stays until one is.
            let page = with(|state| {
                state
                    .pages
                    .iter()
                    .find(|(_, page)| page.profile == profile)
                    .map(|(id, _)| *id)
            })
            .flatten();
            let Some(page) = page else {
                return reply(serial, Ok(Value::Null));
            };
            let (method, params) = match origin.filter(|_| !cache) {
                Some(origin) => (
                    "Storage.clearDataForOrigin",
                    json!({ "origin": origin, "storageTypes": "all" }),
                ),
                None => ("Network.clearBrowserCache", json!({})),
            };
            devtools(
                page,
                method,
                params,
                Box::new(move |_, result| reply(serial, result.map(|_| Value::Null))),
            );
        }
    }
}

/// Asks the shell `tag` for the page `id`, which waits on `question` until it answers.
fn ask(tag: &str, id: i64, question: Question, mut fields: Value) {
    let Some(serial) = with(|state| {
        state.last_question += 1;
        state
            .questions
            .insert(state.last_question, (id, question));
        state.last_question
    }) else {
        return;
    };
    fields["serial"] = serial.into();
    emit(tag, id, fields);
}

/// The shell's answer to a question a page asked.
fn answer(op: &str, cmd: &Value, serial: i64) {
    let Some((id, question)) = with(|state| state.questions.remove(&serial)).flatten() else {
        return;
    };
    let allowed = cmd.get("value").and_then(Value::as_bool) == Some(true);
    match (op, question) {
        ("credentials", Question::SignIn(callback)) => {
            match (string(cmd, "username"), string(cmd, "password")) {
                (Some(name), Some(password)) => callback.cont(
                    Some(&CefString::from(name.as_str())),
                    Some(&CefString::from(password.as_str())),
                ),
                // Nobody signs in: the load goes on to the server's own page for that.
                _ => callback.cancel(),
            }
        }
        ("trust", Question::Trust(callback)) => {
            if allowed {
                callback.cont()
            } else {
                callback.cancel()
            }
        }
        ("permission", Question::Media(callback, asked)) => {
            if allowed {
                callback.cont(asked)
            } else {
                callback.cancel()
            }
        }
        ("permission", Question::Prompt(callback)) => callback.cont(if allowed {
            PermissionRequestResult::ACCEPT
        } else {
            PermissionRequestResult::DENY
        }),
        ("external", Question::External(url)) => {
            with(|state| {
                state
                    .pages
                    .get_mut(&id)
                    .map(|page| page.external_answered = Some(std::time::Instant::now()))
            });
            if allowed && let Ok(url) = CString::new(url) {
                // SAFETY: a C string that lives through the call, on the main thread.
                unsafe { bark_chromium_open(url.as_ptr()) }
            }
        }
        // An answer of another kind than the question: it stays asked.
        (_, question) => {
            with(|state| state.questions.insert(serial, (id, question)));
        }
    }
}

/// The page is gone: what it waited on is refused, since Chromium must hear an answer.
fn forget_questions(id: i64) {
    let asked = with(|state| {
        let serials: Vec<i64> = state
            .questions
            .iter()
            .filter(|(_, (page, _))| *page == id)
            .map(|(serial, _)| *serial)
            .collect();
        serials
            .into_iter()
            .filter_map(|serial| state.questions.remove(&serial))
            .map(|(_, question)| question)
            .collect::<Vec<_>>()
    })
    .unwrap_or_default();
    for question in asked {
        match question {
            Question::SignIn(callback) => callback.cancel(),
            Question::Trust(callback) => callback.cancel(),
            Question::Media(callback, _) => callback.cancel(),
            Question::Prompt(callback) => callback.cont(PermissionRequestResult::DENY),
            Question::External(_) => {}
        }
    }
}

/// Whether the app says what it uses `permission` for (its `Info.plist`), without which macOS ends it
/// when a page asks: a bare executable says nothing, so nobody is asked.
fn described(permission: &str) -> bool {
    let Ok(name) = CString::new(permission) else {
        return false;
    };
    // SAFETY: a C string that lives through the call, on the main thread.
    unsafe { bark_chromium_described(name.as_ptr()) }
}

/// The origin of `url` as the site controls name a site, `scheme://host[:port]`, or none for an address
/// that has no host.
fn origin_of(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let authority = authority.rsplit('@').next()?;
    if authority.is_empty() {
        return None;
    }
    let default = match scheme {
        "https" | "wss" => ":443",
        "http" | "ws" => ":80",
        _ => "",
    };
    let authority = authority.strip_suffix(default).unwrap_or(authority);
    Some(format!("{}://{}", scheme.to_lowercase(), authority.to_lowercase()))
}

/// Whether `origin` is the page's own, rather than that of a frame in it.
fn own_origin(id: i64, origin: &str) -> bool {
    with(|state| {
        state
            .pages
            .get(&id)
            .is_some_and(|page| origin_of(&page.url).as_deref() == Some(origin))
    })
    .unwrap_or(false)
}

/// What a page asks for, as the shell names it (`Permission` in `transport.ts`): none when it asks for
/// anything else, or anything the app cannot have.
fn permissions_of(asked: &[(bool, &'static str)]) -> Option<Vec<&'static str>> {
    let named: Vec<&'static str> = asked
        .iter()
        .filter(|(wanted, _)| *wanted)
        .map(|(_, name)| *name)
        .collect();
    (!named.is_empty() && named.iter().all(|name| described(name))).then_some(named)
}

/// Chromium's names for what is wrong with a certificate (`net/base/net_error_list.h`), which the
/// browser has words for.
fn certificate_error(code: i32) -> &'static str {
    match code {
        -200 => "net::ERR_CERT_COMMON_NAME_INVALID",
        -201 => "net::ERR_CERT_DATE_INVALID",
        -202 => "net::ERR_CERT_AUTHORITY_INVALID",
        -203 => "net::ERR_CERT_CONTAINS_ERRORS",
        -204 => "net::ERR_CERT_NO_REVOCATION_MECHANISM",
        -205 => "net::ERR_CERT_UNABLE_TO_CHECK_REVOCATION",
        -206 => "net::ERR_CERT_REVOKED",
        -208 => "net::ERR_CERT_WEAK_SIGNATURE_ALGORITHM",
        -210 => "net::ERR_CERT_NON_UNIQUE_NAME",
        -211 => "net::ERR_CERT_WEAK_KEY",
        -212 => "net::ERR_CERT_NAME_CONSTRAINT_VIOLATION",
        -213 => "net::ERR_CERT_VALIDITY_TOO_LONG",
        -214 => "net::ERR_CERTIFICATE_TRANSPARENCY_REQUIRED",
        -216 => "net::ERR_CERT_KNOWN_INTERCEPTION_BLOCKED",
        _ => "net::ERR_CERT_INVALID",
    }
}

/// The certificate's fingerprint as WebKit's pages give it: `sha256/` and the base64 of the SHA-256 of
/// its DER bytes.
fn fingerprint(info: &Sslinfo) -> String {
    use base64::Engine as _;
    let Some(der) = info.x509_certificate().and_then(|cert| cert.derencoded()) else {
        return String::new();
    };
    let mut bytes = vec![0; der.size()];
    der.data(Some(&mut bytes), 0);
    let mut digest = [0u8; 32];
    // SAFETY: the digest has the 32 bytes SHA-256 writes; the bytes live through the call.
    unsafe { CC_SHA256(bytes.as_ptr().cast(), bytes.len() as u32, digest.as_mut_ptr()) };
    format!(
        "sha256/{}",
        base64::engine::general_purpose::STANDARD.encode(digest)
    )
}

/// The schemes a page goes to itself; any other is a link another app opens.
const WEB_SCHEMES: [&str; 14] = [
    "http",
    "https",
    "about",
    "data",
    "blob",
    "file",
    "javascript",
    "ws",
    "wss",
    "filesystem",
    "chrome",
    "chrome-error",
    "devtools",
    "view-source",
];

/// The name of the app that opens `url`, when one does.
fn app_for(url: &str) -> Option<String> {
    let url = CString::new(url).ok()?;
    // SAFETY: a C string that lives through the call; Swift gives a copy of its own, or null.
    let name = unsafe { bark_chromium_app_for(url.as_ptr()) };
    if name.is_null() {
        return None;
    }
    // SAFETY: a C string Swift made with `strdup`, freed once read.
    let text = unsafe { CStr::from_ptr(name) }.to_string_lossy().into_owned();
    unsafe { free(name.cast()) };
    Some(text)
}

/// The page went to a link another app opens: it stays where it is, and the shell asks the person,
/// one question at a time, and none for a while after one is answered. A frame asks only when a
/// person pressed something in it.
fn external(id: i64, url: String, source: String, main_frame: bool, gesture: bool) {
    let quiet = with(|state| {
        let asking = state
            .questions
            .values()
            .any(|(page, question)| *page == id && matches!(question, Question::External(_)));
        let answered = state
            .pages
            .get(&id)
            .and_then(|page| page.external_answered)
            .is_some_and(|at| at.elapsed().as_millis() < EXTERNAL_QUIET_MS);
        asking || answered
    })
    .unwrap_or(true);
    if quiet || !(main_frame || gesture) {
        return;
    }
    let Some(app) = app_for(&url) else { return };
    ask(
        "External",
        id,
        Question::External(url.clone()),
        json!({ "url": url, "app": app, "source": source, "mainFrame": main_frame }),
    );
}

const EXTERNAL_QUIET_MS: u128 = 3000;

/// Downloads `url` in the profile, as a link to it would, in a page of the profile's (`download` in
/// `transport.ts`). With none open there is nothing to download in: it starts, and is cut off.
fn start_download(cmd: &Value) {
    let (Some(profile), Some(url)) = (string(cmd, "profile"), string(cmd, "url")) else {
        return;
    };
    let browser = with(|state| {
        state
            .pages
            .values()
            .find(|page| page.profile == profile)
            .map(|page| page.browser.clone())
    })
    .flatten();
    let Some(host) = browser.as_ref().and_then(Browser::host) else {
        let Some(id) = with(|state| {
            state.refused -= 1;
            state.refused
        }) else {
            return;
        };
        let name = url
            .rsplit('/')
            .next()
            .filter(|name| !name.is_empty())
            .unwrap_or("download");
        emit(
            "Download",
            REFUSED_DOWNLOADS + id,
            json!({ "profile": profile, "name": name, "url": url }),
        );
        return emit(
            "DownloadDone",
            REFUSED_DOWNLOADS + id,
            json!({ "state": "Interrupted", "message": "No Chromium page of the profile is open." }),
        );
    };
    if let Some(browser) = &browser {
        let key = browser.identifier();
        with(|state| state.starting.push((key, url.clone())));
    }
    host.start_download(Some(&CefString::from(url.as_str())));
}

/// Where the ids of downloads that never began start, below every one Chromium gives (`download_id`).
const REFUSED_DOWNLOADS: i64 = -(1 << 33);

/// The shell's id for Chromium's download: negative, as the shell's Chromium pages are.
fn download_id(id: u32) -> i64 {
    -i64::from(id) - 1
}

fn download_command(op: &str, cmd: &Value, download: i64) {
    let Ok(key) = u32::try_from(-download - 1) else {
        return;
    };
    let (before, item) = with(|state| {
        let Some(found) = state.downloads.get_mut(&key) else {
            return (None, None);
        };
        match op {
            "downloadTo" => (found.before.take(), None),
            "downloadCancel" => {
                found.cancelled = found.item.is_none();
                (None, found.item.clone())
            }
            _ => (None, found.item.clone()),
        }
    })
    .unwrap_or((None, None));
    match op {
        "downloadTo" => {
            let path = string(cmd, "path").unwrap_or_default();
            if let Some(before) = before {
                before.cont(Some(&CefString::from(path.as_str())), 0)
            }
        }
        "downloadPause" => {
            if let Some(item) = item {
                item.pause()
            }
        }
        "downloadResume" => {
            if let Some(item) = item {
                item.resume()
            }
        }
        _ => {
            if let Some(item) = item {
                item.cancel()
            }
        }
    }
}

/// Chromium's names for a cookie's `SameSite`, as `CookieDetails` (`packages/engine`) gives them.
const SAME_SITE: [(&str, sys::cef_cookie_same_site_t); 4] = [
    (
        "unspecified",
        sys::cef_cookie_same_site_t::CEF_COOKIE_SAME_SITE_UNSPECIFIED,
    ),
    (
        "no_restriction",
        sys::cef_cookie_same_site_t::CEF_COOKIE_SAME_SITE_NO_RESTRICTION,
    ),
    (
        "lax",
        sys::cef_cookie_same_site_t::CEF_COOKIE_SAME_SITE_LAX_MODE,
    ),
    (
        "strict",
        sys::cef_cookie_same_site_t::CEF_COOKIE_SAME_SITE_STRICT_MODE,
    ),
];

/// Microseconds between 1601, where Chromium counts time from, and 1970.
const WINDOWS_EPOCH: i64 = 11_644_473_600_000_000;

/// A cookie as `CookieDetails` gives it, and the address it is set for. Without a domain it is the
/// address's host's alone.
fn cookie_of(details: &Value) -> Option<(String, Cookie)> {
    let text = |key: &str| details.get(key).and_then(Value::as_str).unwrap_or_default();
    let (name, url) = (text("name"), text("url"));
    if name.is_empty() || url.is_empty() {
        return None;
    }
    let path = if text("path").is_empty() {
        "/"
    } else {
        text("path")
    };
    let expires = details.get("expirationDate").and_then(Value::as_f64);
    let same_site = SAME_SITE
        .iter()
        .find(|(named, _)| *named == text("sameSite"))
        .map_or(
            sys::cef_cookie_same_site_t::CEF_COOKIE_SAME_SITE_UNSPECIFIED,
            |(_, value)| *value,
        );
    let cookie = Cookie {
        name: CefString::from(name),
        value: CefString::from(text("value")),
        domain: CefString::from(text("domain")),
        path: CefString::from(path),
        secure: (details.get("secure").and_then(Value::as_bool) == Some(true)).into(),
        httponly: (details.get("httpOnly").and_then(Value::as_bool) == Some(true)).into(),
        has_expires: expires.is_some().into(),
        expires: expires
            .map(|seconds| Basetime {
                val: (seconds * 1_000_000.) as i64 + WINDOWS_EPOCH,
            })
            .unwrap_or_default(),
        same_site: same_site.into(),
        ..Default::default()
    };
    Some((url.to_owned(), cookie))
}

/// A cookie as `CookieDetails` names it, with the address it is sent to.
fn details_of(cookie: &Cookie) -> Value {
    let domain = text(&cookie.domain);
    let path = text(&cookie.path);
    let secure = cookie.secure == 1;
    // Chromium names a host's own cookie by its host, and a domain's with a dot first.
    let shared = domain.starts_with('.');
    let host = domain.trim_start_matches('.');
    let same_site = sys::cef_cookie_same_site_t::from(cookie.same_site);
    let mut details = json!({
        "url": format!("{}://{host}{path}", if secure { "https" } else { "http" }),
        "name": text(&cookie.name),
        "value": text(&cookie.value),
        "path": path,
        "secure": secure,
        "httpOnly": cookie.httponly == 1,
        "sameSite": SAME_SITE
            .iter()
            .find(|(_, value)| *value == same_site)
            .map_or("unspecified", |(named, _)| named),
    });
    if shared {
        details["domain"] = domain.into();
    }
    if cookie.has_expires == 1 {
        details["expirationDate"] =
            ((cookie.expires.val - WINDOWS_EPOCH) as f64 / 1_000_000.).into();
    }
    details
}

fn text(value: &CefString) -> String {
    value.to_string()
}

/// The cookies a visit found, answered once: as the last is visited, or empty when there were none.
struct Visit {
    found: RefCell<Vec<Value>>,
    answered: Cell<bool>,
    serial: i64,
}

impl Visit {
    fn answer(&self) {
        if !self.answered.replace(true) {
            reply(self.serial, Ok(Value::Array(self.found.take())));
        }
    }
}

/// How long a visit waits to hear of a first cookie before it is taken to have none: CEF never calls
/// the visitor of a store that has none.
const NO_COOKIES_MS: i64 = 500;

wrap_cookie_visitor! {
    struct BarkCookies {
        visit: Rc<Visit>,
    }

    impl CookieVisitor {
        fn visit(
            &self,
            cookie: Option<&Cookie>,
            count: ::std::os::raw::c_int,
            total: ::std::os::raw::c_int,
            _delete_cookie: Option<&mut ::std::os::raw::c_int>,
        ) -> ::std::os::raw::c_int {
            if let Some(cookie) = cookie {
                self.visit.found.borrow_mut().push(details_of(cookie));
            }
            if count + 1 >= total {
                self.visit.answer();
            }
            1
        }
    }
}

wrap_app! {
    struct BarkApp;

    impl App {
        fn on_before_command_line_processing(
            &self,
            _process_type: Option<&CefString>,
            command_line: Option<&mut CommandLine>,
        ) {
            let Some(line) = command_line else { return };
            // Chromium's calls to Google that a browser of Bark's does not make.
            for switch in [
                "disable-background-networking",
                "disable-component-update",
                "disable-domain-reliability",
                "disable-sync",
                "no-default-browser-check",
                "no-first-run",
                "metrics-recording-only",
                // Signing in to a server is asked of the shell (`auth_credentials`), not in Chrome's
                // own prompt, which a page in a view of Bark's has nowhere to show.
                "disable-chrome-login-prompt",
            ] {
                line.append_switch(Some(&CefString::from(switch)));
            }
            line.append_switch_with_value(
                Some(&CefString::from("disable-features")),
                Some(&CefString::from(
                    "Translate,OptimizationHints,MediaRouter,AutofillServerCommunication,CertificateTransparencyComponentUpdater",
                )),
            );
        }

        fn browser_process_handler(&self) -> Option<BrowserProcessHandler> {
            Some(BarkProcess::new())
        }
    }
}

wrap_browser_process_handler! {
    struct BarkProcess;

    impl BrowserProcessHandler {
        fn on_context_initialized(&self) {
            let waiting = with(|state| {
                state.ready = true;
                std::mem::take(&mut state.waiting)
            })
            .unwrap_or_default();
            for (cmd, view) in waiting {
                let id = cmd.get("id").and_then(Value::as_i64).unwrap_or_default();
                create(&cmd, id, view as *mut c_void);
            }
        }

        fn on_schedule_message_pump_work(&self, delay_ms: i64) {
            later(delay_ms, Box::new(pump));
        }
    }
}

wrap_client! {
    struct BarkClient {
        id: i64,
    }

    impl Client {
        fn display_handler(&self) -> Option<DisplayHandler> {
            Some(BarkDisplay::new())
        }
        fn life_span_handler(&self) -> Option<LifeSpanHandler> {
            Some(BarkLifeSpan::new(self.id))
        }
        fn load_handler(&self) -> Option<LoadHandler> {
            Some(BarkLoad::new())
        }
        fn focus_handler(&self) -> Option<FocusHandler> {
            Some(BarkFocus::new())
        }
        fn find_handler(&self) -> Option<FindHandler> {
            Some(BarkFind::new())
        }
        fn request_handler(&self) -> Option<RequestHandler> {
            Some(BarkRequests::new())
        }
        fn download_handler(&self) -> Option<DownloadHandler> {
            Some(BarkDownloads::new())
        }
        fn permission_handler(&self) -> Option<PermissionHandler> {
            Some(BarkPermissions::new())
        }
    }
}

/// Where the page is among its Back and Forward now.
fn trail(browser: &Browser) -> Trail {
    let found = Rc::new(Cell::new(Trail::default()));
    if let Some(host) = browser.host() {
        let mut visitor = BarkTrail::new(found.clone());
        host.navigation_entries(Some(&mut visitor), 0);
    }
    found.get()
}

wrap_navigation_entry_visitor! {
    struct BarkTrail {
        found: Rc<Cell<Trail>>,
    }

    impl NavigationEntryVisitor {
        fn visit(
            &self,
            _entry: Option<&mut NavigationEntry>,
            current: ::std::os::raw::c_int,
            index: ::std::os::raw::c_int,
            total: ::std::os::raw::c_int,
        ) -> ::std::os::raw::c_int {
            let mut found = self.found.get();
            found.total = total;
            if current == 1 {
                found.index = index;
            }
            self.found.set(found);
            1
        }
    }
}

/// How the page came from `before` to `now` (`step` in `transport.ts`); `moved` when Chromium says it
/// went Back or Forward.
fn step(before: Trail, now: Trail, moved: bool) -> Value {
    if before.total == 0 {
        json!({ "entry": "Push" })
    } else if moved {
        json!({ "entry": "Move", "by": now.index - before.index })
    } else if now.index == before.index && now.total <= before.total {
        json!({ "entry": "Replace" })
    } else if now.index == before.index + 1 {
        json!({ "entry": "Push" })
    } else {
        json!({ "entry": "Move", "by": now.index - before.index })
    }
}

/// The page's new place among its Back and Forward, with the step that took it there.
fn stepped(id: i64, browser: &Browser, moved: bool) -> Value {
    let now = trail(browser);
    with(|state| {
        let page = state.pages.get_mut(&id)?;
        let before = std::mem::replace(&mut page.trail, now);
        Some(step(before, now, moved))
    })
    .flatten()
    .unwrap_or_else(|| json!({}))
}

wrap_load_handler! {
    struct BarkLoad;

    impl LoadHandler {
        fn on_loading_state_change(
            &self,
            browser: Option<&mut Browser>,
            is_loading: ::std::os::raw::c_int,
            _can_go_back: ::std::os::raw::c_int,
            _can_go_forward: ::std::os::raw::c_int,
        ) {
            let Some(id) = page_of(browser) else { return };
            let loading = is_loading == 1;
            let (was, failed) = with(|state| {
                state.pages.get_mut(&id).map(|page| {
                    let was = std::mem::replace(&mut page.loading, loading);
                    let failed = loading.then(|| page.failed = false).is_none() && page.failed;
                    (was, failed)
                })
            })
            .flatten()
            .unwrap_or((loading, false));
            if loading && !was {
                emit("Start", id, json!({}));
            } else if !loading && was && !failed {
                emit("Finish", id, json!({}));
            }
        }

        fn on_load_start(
            &self,
            browser: Option<&mut Browser>,
            frame: Option<&mut Frame>,
            transition_type: TransitionType,
        ) {
            let Some(frame) = frame.filter(|frame| frame.is_main() == 1) else { return };
            let Some(browser) = browser.cloned() else { return };
            let Some(id) = page_of(Some(&mut browser.clone())) else { return };
            let url = CefString::from(&frame.url()).to_string();
            let kind = sys::cef_transition_type_t::from(transition_type) as u32;
            let moved = kind & sys::cef_transition_type_t::TT_FORWARD_BACK_FLAG as u32 != 0;
            let mut event = stepped(id, &browser, moved);
            with(|state| {
                state.pages.get_mut(&id).map(|page| {
                    page.commits += 1;
                    page.url = url.clone();
                    // A new document has none of the last one's worlds.
                    page.worlds.clear();
                })
            });
            event["url"] = url.into();
            emit("Commit", id, event);
            emit("Favicon", id, json!({ "icon": "" }));
        }

        fn on_load_error(
            &self,
            browser: Option<&mut Browser>,
            frame: Option<&mut Frame>,
            error_code: Errorcode,
            error_text: Option<&CefString>,
            _failed_url: Option<&CefString>,
        ) {
            if frame.is_none_or(|frame| frame.is_main() != 1) {
                return;
            }
            let Some(id) = page_of(browser) else { return };
            with(|state| state.pages.get_mut(&id).map(|page| page.failed = true));
            let code = sys::cef_errorcode_t::from(error_code) as i32;
            let message = error_text.map(text).unwrap_or_default();
            emit("Failed", id, json!({ "message": message, "code": code }));
        }
    }
}

wrap_display_handler! {
    struct BarkDisplay;

    impl DisplayHandler {
        fn on_address_change(
            &self,
            browser: Option<&mut Browser>,
            frame: Option<&mut Frame>,
            url: Option<&CefString>,
        ) {
            if frame.is_none_or(|frame| frame.is_main() != 1) {
                return;
            }
            let Some(browser) = browser.cloned() else { return };
            let Some(id) = page_of(Some(&mut browser.clone())) else { return };
            let url = url.map(text).unwrap_or_default();
            let commits = with(|state| state.pages.get(&id).map(|page| page.commits)).flatten();
            // A new document says its address as it commits (`on_load_start`), in the same turn: an
            // address said with no commit after it is a move within the document.
            later(0, Box::new(move || {
                let same = with(|state| {
                    state
                        .pages
                        .get(&id)
                        .map(|page| Some(page.commits) != commits || page.url == url)
                })
                .flatten()
                .unwrap_or(true);
                if same {
                    return;
                }
                let mut event = stepped(id, &browser, false);
                with(|state| state.pages.get_mut(&id).map(|page| page.url = url.clone()));
                event["url"] = url.into();
                emit("InPage", id, event);
            }));
        }

        fn on_title_change(&self, browser: Option<&mut Browser>, title: Option<&CefString>) {
            let Some(id) = page_of(browser) else { return };
            emit("Title", id, json!({ "title": title.map(text).unwrap_or_default() }));
        }

        fn on_favicon_urlchange(
            &self,
            browser: Option<&mut Browser>,
            icon_urls: Option<&mut CefStringList>,
        ) {
            let Some(browser) = browser.cloned() else { return };
            let Some(id) = page_of(Some(&mut browser.clone())) else { return };
            let Some(url) = icon_urls.and_then(|urls| urls.clone().into_iter().next()) else {
                return;
            };
            if let Some(host) = browser.host() {
                let mut icon = BarkIcon::new(id);
                host.download_image(Some(&CefString::from(url.as_str())), 1, 64, 0, Some(&mut icon));
            }
        }
    }
}

wrap_download_image_callback! {
    struct BarkIcon {
        id: i64,
    }

    impl DownloadImageCallback {
        fn on_download_image_finished(
            &self,
            _image_url: Option<&CefString>,
            _http_status_code: ::std::os::raw::c_int,
            image: Option<&mut Image>,
        ) {
            use base64::Engine as _;
            let png = image.and_then(|image| image.as_png(2., 1, None, None)).map(|binary| {
                let mut bytes = vec![0; binary.size()];
                binary.data(Some(&mut bytes), 0);
                bytes
            });
            let icon = png
                .filter(|bytes| !bytes.is_empty())
                .map(|bytes| {
                    format!(
                        "data:image/png;base64,{}",
                        base64::engine::general_purpose::STANDARD.encode(bytes)
                    )
                })
                .unwrap_or_default();
            emit("Favicon", self.id, json!({ "icon": icon }));
        }
    }
}

wrap_life_span_handler! {
    struct BarkLifeSpan {
        id: i64,
    }

    impl LifeSpanHandler {
        fn on_after_created(&self, browser: Option<&mut Browser>) {
            if let Some(browser) = browser {
                made(self.id, browser.clone());
            }
        }

        fn on_before_popup(
            &self,
            browser: Option<&mut Browser>,
            _frame: Option<&mut Frame>,
            _popup_id: ::std::os::raw::c_int,
            target_url: Option<&CefString>,
            _target_frame_name: Option<&CefString>,
            target_disposition: WindowOpenDisposition,
            _user_gesture: ::std::os::raw::c_int,
            _popup_features: Option<&PopupFeatures>,
            _window_info: Option<&mut WindowInfo>,
            _client: Option<&mut Option<Client>>,
            _settings: Option<&mut BrowserSettings>,
            _extra_info: Option<&mut Option<DictionaryValue>>,
            _no_javascript_access: Option<&mut ::std::os::raw::c_int>,
        ) -> ::std::os::raw::c_int {
            // The page stays where it is, and the shell opens the link in a tab (`Open` in `view.ts`).
            if let Some(id) = page_of(browser) {
                use sys::cef_window_open_disposition_t as D;
                let disposition = match sys::cef_window_open_disposition_t::from(target_disposition) {
                    D::CEF_WOD_NEW_BACKGROUND_TAB => "BackgroundTab",
                    _ => "ForegroundTab",
                };
                let url = target_url.map(text).unwrap_or_default();
                emit("Open", id, json!({ "url": url, "disposition": disposition }));
            }
            1
        }

        fn do_close(&self, _browser: Option<&mut Browser>) -> ::std::os::raw::c_int {
            // The shell closes its pages, and never their window.
            1
        }

        fn on_before_close(&self, browser: Option<&mut Browser>) {
            let Some(browser) = browser else { return };
            let key = browser.identifier();
            let id = with(|state| {
                let id = state.ids.remove(&key)?;
                state.pages.remove(&id);
                state.profiles.remove(&id);
                Some(id)
            })
            .flatten();
            if let Some(id) = id {
                forget_questions(id);
            }
        }
    }
}

wrap_focus_handler! {
    struct BarkFocus;

    impl FocusHandler {
        fn on_got_focus(&self, browser: Option<&mut Browser>) {
            if let Some(id) = page_of(browser) {
                emit("Focus", id, json!({}));
            }
        }
    }
}

wrap_find_handler! {
    struct BarkFind;

    impl FindHandler {
        fn on_find_result(
            &self,
            browser: Option<&mut Browser>,
            _identifier: ::std::os::raw::c_int,
            count: ::std::os::raw::c_int,
            _selection_rect: Option<&Rect>,
            active_match_ordinal: ::std::os::raw::c_int,
            final_update: ::std::os::raw::c_int,
        ) {
            let Some(id) = page_of(browser) else { return };
            let found = with(|state| {
                state.pages.get_mut(&id).map(|page| {
                    if active_match_ordinal > 0 {
                        page.find.2 = active_match_ordinal;
                    }
                    (page.find.1, page.find.2)
                })
            })
            .flatten();
            if final_update != 1 {
                return;
            }
            let (request, active) = found.unzip();
            let Some(request) = request.filter(|request| *request != 0) else { return };
            emit(
                "Found",
                id,
                json!({
                    "request": request,
                    "found": count > 0,
                    "matches": count,
                    "active": active.unwrap_or(0),
                }),
            );
        }
    }
}

wrap_request_handler! {
    struct BarkRequests;

    impl RequestHandler {
        fn on_render_process_terminated(
            &self,
            browser: Option<&mut Browser>,
            _status: TerminationStatus,
            _error_code: ::std::os::raw::c_int,
            _error_string: Option<&CefString>,
        ) {
            if let Some(id) = page_of(browser) {
                emit("Crash", id, json!({}));
            }
        }

        fn on_before_browse(
            &self,
            browser: Option<&mut Browser>,
            frame: Option<&mut Frame>,
            request: Option<&mut Request>,
            user_gesture: ::std::os::raw::c_int,
            _is_redirect: ::std::os::raw::c_int,
        ) -> ::std::os::raw::c_int {
            let Some(request) = request else { return 0 };
            let url = CefString::from(&request.url()).to_string();
            let scheme = url.split(':').next().unwrap_or_default().to_lowercase();
            if WEB_SCHEMES.contains(&scheme.as_str()) {
                return 0;
            }
            // A link another app opens never loads here, whether or not the person lets it open.
            let Some(id) = page_of(browser) else { return 1 };
            let main_frame = frame.as_ref().is_none_or(|frame| frame.is_main() == 1);
            let source = frame
                .filter(|frame| frame.is_main() != 1)
                .map(|frame| CefString::from(&frame.url()).to_string())
                .or_else(|| with(|state| state.pages.get(&id).map(|page| page.url.clone())).flatten())
                .unwrap_or_default();
            later(0, Box::new(move || external(id, url, source, main_frame, user_gesture == 1)));
            1
        }

        fn auth_credentials(
            &self,
            browser: Option<&mut Browser>,
            origin_url: Option<&CefString>,
            is_proxy: ::std::os::raw::c_int,
            host: Option<&CefString>,
            port: ::std::os::raw::c_int,
            realm: Option<&CefString>,
            _scheme: Option<&CefString>,
            callback: Option<&mut AuthCallback>,
        ) -> ::std::os::raw::c_int {
            let (Some(browser), Some(callback)) = (browser, callback) else { return 0 };
            let host = host.map(text).unwrap_or_default();
            let proxy = is_proxy == 1;
            let secure = origin_url.map(text).is_none_or(|url| !url.starts_with("http:"));
            let host = if proxy || port != if secure { 443 } else { 80 } {
                format!("{host}:{port}")
            } else {
                host
            };
            let realm = realm.map(text).unwrap_or_default();
            let (mut browser, callback) = (browser.clone(), callback.clone());
            // Chromium asks on its network thread; the pages are the main thread's.
            later(0, Box::new(move || {
                let Some(id) = page_of(Some(&mut browser)) else { return callback.cancel() };
                ask(
                    "SignIn",
                    id,
                    Question::SignIn(callback),
                    json!({ "host": host, "realm": realm, "proxy": proxy }),
                );
            }));
            1
        }

        fn on_certificate_error(
            &self,
            browser: Option<&mut Browser>,
            cert_error: Errorcode,
            request_url: Option<&CefString>,
            ssl_info: Option<&mut Sslinfo>,
            callback: Option<&mut Callback>,
        ) -> ::std::os::raw::c_int {
            let (Some(id), Some(callback)) = (page_of(browser), callback) else { return 0 };
            let code = sys::cef_errorcode_t::from(cert_error) as i32;
            // Chromium asks only of what a frame goes to.
            ask(
                "Certificate",
                id,
                Question::Trust(callback.clone()),
                json!({
                    "url": request_url.map(text).unwrap_or_default(),
                    "error": certificate_error(code),
                    "fingerprint": ssl_info.map(|info| fingerprint(info)).unwrap_or_default(),
                    "mainFrame": true,
                }),
            );
            1
        }
    }
}

wrap_permission_handler! {
    struct BarkPermissions;

    impl PermissionHandler {
        fn on_request_media_access_permission(
            &self,
            browser: Option<&mut Browser>,
            frame: Option<&mut Frame>,
            requesting_origin: Option<&CefString>,
            requested_permissions: u32,
            callback: Option<&mut MediaAccessCallback>,
        ) -> ::std::os::raw::c_int {
            let (Some(id), Some(callback)) = (page_of(browser), callback) else { return 0 };
            use sys::cef_media_access_permission_types_t as M;
            let audio = M::CEF_MEDIA_PERMISSION_DEVICE_AUDIO_CAPTURE as u32;
            let video = M::CEF_MEDIA_PERMISSION_DEVICE_VIDEO_CAPTURE as u32;
            // The screen, or what it plays, is never given.
            let asked = permissions_of(&[
                (requested_permissions & video != 0, "Camera"),
                (requested_permissions & audio != 0, "Microphone"),
            ]);
            let Some(permissions) = asked.filter(|_| requested_permissions & !(audio | video) == 0)
            else {
                callback.cancel();
                return 1;
            };
            let source = requesting_origin.map(text).and_then(|url| origin_of(&url)).unwrap_or_default();
            ask(
                "Permission",
                id,
                Question::Media(callback.clone(), requested_permissions),
                json!({
                    "permissions": permissions,
                    "source": source,
                    "mainFrame": frame.is_none_or(|frame| frame.is_main() == 1),
                }),
            );
            1
        }

        fn on_show_permission_prompt(
            &self,
            browser: Option<&mut Browser>,
            _prompt_id: u64,
            requesting_origin: Option<&CefString>,
            requested_permissions: u32,
            callback: Option<&mut PermissionPromptCallback>,
        ) -> ::std::os::raw::c_int {
            let (Some(id), Some(callback)) = (page_of(browser), callback) else { return 0 };
            use sys::cef_permission_request_types_t as P;
            let camera = P::CEF_PERMISSION_TYPE_CAMERA_STREAM as u32;
            let microphone = P::CEF_PERMISSION_TYPE_MIC_STREAM as u32;
            let location = P::CEF_PERMISSION_TYPE_GEOLOCATION as u32;
            // Anything else a site asks of Chromium (notifications, the clipboard, MIDI) is refused.
            let asked = permissions_of(&[
                (requested_permissions & camera != 0, "Camera"),
                (requested_permissions & microphone != 0, "Microphone"),
                (requested_permissions & location != 0, "Location"),
            ]);
            let Some(permissions) =
                asked.filter(|_| requested_permissions & !(camera | microphone | location) == 0)
            else {
                callback.cont(PermissionRequestResult::DENY);
                return 1;
            };
            let source = requesting_origin.map(text).and_then(|url| origin_of(&url)).unwrap_or_default();
            ask(
                "Permission",
                id,
                Question::Prompt(callback.clone()),
                json!({
                    "permissions": permissions,
                    "mainFrame": own_origin(id, &source),
                    "source": source,
                }),
            );
            1
        }
    }
}

wrap_download_handler! {
    struct BarkDownloads;

    impl DownloadHandler {
        fn can_download(
            &self,
            _browser: Option<&mut Browser>,
            _url: Option<&CefString>,
            _request_method: Option<&CefString>,
        ) -> ::std::os::raw::c_int {
            1
        }

        fn on_before_download(
            &self,
            browser: Option<&mut Browser>,
            download_item: Option<&mut DownloadItem>,
            suggested_name: Option<&CefString>,
            callback: Option<&mut BeforeDownloadCallback>,
        ) -> ::std::os::raw::c_int {
            let (Some(browser), Some(item), Some(callback)) = (browser, download_item, callback)
            else {
                return 0;
            };
            let key = browser.identifier();
            let url = CefString::from(&item.url()).to_string();
            let Some((page, profile, shell)) = with(|state| {
                let page = *state.ids.get(&key)?;
                let profile = state.pages.get(&page)?.profile.clone();
                let started = state.starting.iter().position(|(at, from)| *at == key && *from == url);
                let shell = started.map(|at| state.starting.remove(at)).is_some();
                state.downloads.insert(
                    item.id(),
                    Download { before: Some(callback.clone()), ..Default::default() },
                );
                Some((page, profile, shell))
            })
            .flatten() else {
                return 0;
            };
            let mut fields = json!({
                "profile": profile,
                "url": url,
                "name": suggested_name.map(text).unwrap_or_default(),
            });
            if !shell {
                fields["page"] = page.into();
            }
            if item.total_bytes() > 0 {
                fields["total"] = item.total_bytes().into();
            }
            emit("Download", download_id(item.id()), fields);
            1
        }

        fn on_download_updated(
            &self,
            _browser: Option<&mut Browser>,
            download_item: Option<&mut DownloadItem>,
            callback: Option<&mut DownloadItemCallback>,
        ) {
            let Some(item) = download_item else { return };
            let key = item.id();
            let id = download_id(key);
            let ended = if item.is_complete() == 1 {
                Some("Completed")
            } else if item.is_canceled() == 1 {
                Some("Cancelled")
            } else if item.is_interrupted() == 1 {
                Some("Interrupted")
            } else {
                None
            };
            let Some(cancel) = with(|state| {
                let found = state.downloads.get_mut(&key)?;
                if let Some(callback) = &callback {
                    found.item = Some((*callback).clone());
                }
                let cancel = std::mem::take(&mut found.cancelled);
                if ended.is_some() {
                    state.downloads.remove(&key);
                }
                Some(cancel)
            })
            .flatten() else {
                return;
            };
            if let Some(state) = ended {
                return emit("DownloadDone", id, json!({ "state": state }));
            }
            if cancel && let Some(callback) = callback {
                return callback.cancel();
            }
            emit(
                "DownloadProgress",
                id,
                json!({ "received": item.received_bytes(), "total": item.total_bytes().max(0) }),
            );
        }
    }
}

wrap_dev_tools_message_observer! {
    struct BarkDevTools;

    impl DevToolsMessageObserver {
        fn on_dev_tools_method_result(
            &self,
            browser: Option<&mut Browser>,
            message_id: ::std::os::raw::c_int,
            success: ::std::os::raw::c_int,
            result: Option<&[u8]>,
        ) {
            let Some(id) = page_of(browser) else { return };
            let then = with(|state| {
                state.pages.get_mut(&id).and_then(|page| page.answers.remove(&message_id))
            })
            .flatten();
            let Some(then) = then else { return };
            let value = result
                .and_then(|bytes| serde_json::from_slice::<Value>(bytes).ok())
                .unwrap_or(Value::Null);
            let answer = if success == 1 {
                Ok(value)
            } else {
                Err(value
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("DevTools method failed")
                    .to_owned())
            };
            // Answered outside CEF's call, so what follows may send the page another message.
            later(0, Box::new(move || then(id, answer)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{Trail, certificate_error, download_id, level, origin_of, step};
    use serde_json::json;

    #[test]
    fn a_zoom_factor_is_chromiums_level() {
        assert_eq!(level(1.), 0.);
        assert!((level(1.2) - 1.).abs() < 1e-9);
        assert!((level(1. / 1.44) + 2.).abs() < 1e-9);
    }

    #[test]
    fn an_origin_leaves_out_the_schemes_own_port() {
        assert_eq!(
            origin_of("https://Example.com:443/a?b").as_deref(),
            Some("https://example.com")
        );
        assert_eq!(
            origin_of("http://me:pw@127.0.0.1:8766/auth").as_deref(),
            Some("http://127.0.0.1:8766")
        );
        assert_eq!(origin_of("about:blank"), None);
    }

    #[test]
    fn a_certificate_error_has_chromiums_name() {
        assert_eq!(certificate_error(-202), "net::ERR_CERT_AUTHORITY_INVALID");
        assert_eq!(certificate_error(-999), "net::ERR_CERT_INVALID");
    }

    #[test]
    fn a_download_has_a_negative_id() {
        assert_eq!(download_id(0), -1);
        assert_eq!(download_id(41), -42);
    }

    #[test]
    fn a_step_says_how_the_page_moved_along_its_history() {
        let at = |index, total| Trail { index, total };
        assert_eq!(step(at(0, 0), at(0, 1), false), json!({ "entry": "Push" }));
        assert_eq!(step(at(0, 1), at(1, 2), false), json!({ "entry": "Push" }));
        // A new page after going Back drops what was ahead.
        assert_eq!(step(at(0, 3), at(1, 2), false), json!({ "entry": "Push" }));
        assert_eq!(
            step(at(1, 2), at(1, 2), false),
            json!({ "entry": "Replace" })
        );
        assert_eq!(
            step(at(2, 3), at(0, 3), true),
            json!({ "entry": "Move", "by": -2 })
        );
        assert_eq!(
            step(at(0, 3), at(1, 3), true),
            json!({ "entry": "Move", "by": 1 })
        );
    }
}
