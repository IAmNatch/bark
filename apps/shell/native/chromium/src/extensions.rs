//! Chrome extensions on Chromium's pages, through Chrome's own extension system.
//!
//! CEF 158 has no extension API of its own: `CefRequestContext::LoadExtension` and `CefExtension` went
//! with the Alloy runtime's extension support, and nothing replaced them in `include/`. Chrome's extension
//! system runs in every Chrome profile (each request context with its own folder is one), and what Chrome
//! exposes of it to its own `chrome://extensions` page (`chrome.developerPrivate` and `chrome.management`)
//! is how Bark drives it: each profile that has extensions gets a keeper, a Chrome-style browser at
//! `chrome://extensions` in a window that is never shown, and every request is a script run there through
//! the DevTools protocol. Loading an unpacked extension (`developerPrivate.loadUnpacked`) asks for its
//! folder in a file dialog, which the keeper's `CefDialogHandler` answers with the folder the shell named,
//! so no dialog is ever shown.
//!
//! The keeper is in a window of CEF's own (CEF Views) because on macOS a browser in a view of the app's
//! own, as every page of Bark's is, is always Alloy style, and Alloy style refuses `chrome://extensions`.
//! The DevTools protocol's own `Extensions` domain cannot be used: it is only on the browser's target,
//! which a page's session cannot attach to, and it loads into the default profile.

use super::*;

// Win32's window styles (`WinUser.h`), for the keeper's hidden window.
#[cfg(target_os = "windows")]
const WS_POPUP: u32 = 0x8000_0000;
#[cfg(target_os = "windows")]
const WS_EX_TOOLWINDOW: u32 = 0x0000_0080;
#[cfg(target_os = "windows")]
const WS_EX_NOACTIVATE: u32 = 0x0800_0000;

/// How often, and how many times, a keeper is asked whether `chrome://extensions` has its API yet.
const READY_POLL_MS: i64 = 100;
const READY_TRIES: u32 = 200;

/// What waits for a profile's keeper: the browser to run a script in, or why there is none.
type Kept = Box<dyn FnOnce(Result<(i32, BrowserHost), String>)>;

/// A profile's browser at `chrome://extensions`, made when the profile's extensions are first asked of.
struct Keeper {
    browser: Option<Browser>,
    ready: bool,
    waiting: Vec<Kept>,
    /// The folder the next folder picker the keeper opens is answered with (`loadUnpacked`).
    pick: Option<String>,
    _observer: Option<Registration>,
}

thread_local! {
    static KEEPERS: RefCell<HashMap<String, Keeper>> = RefCell::new(HashMap::new());
}

fn keepers<R>(f: impl FnOnce(&mut HashMap<String, Keeper>) -> R) -> R {
    KEEPERS.with(|keepers| f(&mut keepers.borrow_mut()))
}

fn profile_of_keeper(key: i32) -> Option<String> {
    keepers(|keepers| {
        keepers
            .iter()
            .find(|(_, keeper)| keeper.browser.as_ref().map(Browser::identifier) == Some(key))
            .map(|(profile, _)| profile.clone())
    })
}

/// The keeper's browser, to speak the DevTools protocol to.
fn target_of(profile: &str) -> Option<(i32, BrowserHost)> {
    keepers(|keepers| {
        let browser = keepers.get(profile)?.browser.as_ref()?;
        Some((browser.identifier(), browser.host()?))
    })
}

/// Gives `then` the profile's keeper once `chrome://extensions` has its API, making it the first time.
fn with_keeper(profile: &str, store: Option<&str>, then: Kept) {
    enum Found {
        Ready,
        Coming,
        Missing,
    }
    let found = keepers(|keepers| match keepers.get(profile) {
        Some(keeper) if keeper.ready => Found::Ready,
        Some(_) => Found::Coming,
        None => Found::Missing,
    });
    match found {
        Found::Ready => {
            return then(target_of(profile).ok_or_else(|| "The extensions keeper closed".into()));
        }
        Found::Coming => {
            return keepers(|keepers| {
                if let Some(keeper) = keepers.get_mut(profile) {
                    keeper.waiting.push(then)
                }
            });
        }
        Found::Missing => {}
    }
    let context = with(|state| context(state, profile, store)).flatten();
    let Some(mut context) = context else {
        return then(Err("Chromium has no session for the profile".into()));
    };
    keepers(|keepers| {
        keepers.insert(
            profile.to_owned(),
            Keeper {
                browser: None,
                ready: false,
                waiting: vec![then],
                pick: None,
                _observer: None,
            },
        )
    });
    let mut client = KeeperClient::new(
        KeeperLifeSpan::new(profile.to_owned()),
        KeeperDialogs::new(),
        KeeperDisplay::new(),
    );
    // A window of Chrome's own, hidden: with no view of the app's to go in, the browser is Chrome style.
    let info = WindowInfo {
        #[cfg(target_os = "macos")]
        hidden: 1,
        // Never shown (no `WS_VISIBLE`), and kept off the taskbar and the Alt+Tab list.
        #[cfg(target_os = "windows")]
        style: WS_POPUP,
        #[cfg(target_os = "windows")]
        ex_style: WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
        bounds: Rect {
            x: -10000,
            y: -10000,
            width: 800,
            height: 600,
        },
        runtime_style: RuntimeStyle::CHROME,
        ..Default::default()
    };
    if browser_host_create_browser(
        Some(&info),
        Some(&mut client),
        Some(&CefString::from("chrome://extensions/")),
        Some(&BrowserSettings::default()),
        None,
        Some(&mut context),
    ) != 1
    {
        fail(profile, "Chromium could not keep the profile's extensions");
    }
}

/// The profile's keeper was made: it is asked until its page has its API, which is then put in
/// developer mode, without which Chrome loads no unpacked extension.
fn keeper_made(profile: String, browser: Browser) {
    let observer = browser.host().and_then(|host| {
        let mut observer = BarkDevTools::new();
        host.add_dev_tools_message_observer(Some(&mut observer))
    });
    keepers(|keepers| {
        if let Some(keeper) = keepers.get_mut(&profile) {
            keeper.browser = Some(browser);
            keeper._observer = observer;
        }
    });
    poll_ready(profile, READY_TRIES);
}

const READY_CHECK: &str = "document.readyState === 'complete' && typeof chrome?.developerPrivate?.getExtensionsInfo === 'function' && typeof chrome?.management?.setEnabled === 'function'";

const DEVELOPER_MODE: &str = "new Promise((resolve) => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, () => resolve(chrome.runtime.lastError?.message ?? null)))";

fn poll_ready(profile: String, tries: u32) {
    let Some((key, host)) = target_of(&profile) else {
        return fail(&profile, "The extensions keeper closed");
    };
    run(
        key,
        &host,
        READY_CHECK,
        Box::new(move |result| match result {
            Ok(Value::Bool(true)) => {
                let Some((key, host)) = target_of(&profile) else {
                    return fail(&profile, "The extensions keeper closed");
                };
                run(
                    key,
                    &host,
                    DEVELOPER_MODE,
                    Box::new(move |_| {
                        let waiting = keepers(|keepers| {
                            let keeper = keepers.get_mut(&profile)?;
                            keeper.ready = true;
                            Some(std::mem::take(&mut keeper.waiting))
                        })
                        .unwrap_or_default();
                        for then in waiting {
                            then(
                                target_of(&profile)
                                    .ok_or_else(|| "The extensions keeper closed".into()),
                            );
                        }
                    }),
                );
            }
            _ if tries > 0 => later(
                READY_POLL_MS,
                Box::new(move || poll_ready(profile, tries - 1)),
            ),
            _ => fail(&profile, "chrome://extensions did not load"),
        }),
    );
}

/// The keeper could not be made, or closed: what waits for it fails, and the next request makes another.
fn fail(profile: &str, why: &str) {
    let gone = keepers(|keepers| keepers.remove(profile));
    let Some(keeper) = gone else { return };
    for then in keeper.waiting {
        then(Err(why.to_owned()));
    }
    if let Some(host) = keeper.browser.as_ref().and_then(Browser::host) {
        host.close_browser(1);
    }
}

/// Runs `expression` in the keeper's page, awaiting the promise it gives, as though the person did.
fn run(
    key: i32,
    host: &BrowserHost,
    expression: &str,
    then: Box<dyn FnOnce(Result<Value, String>)>,
) {
    send_devtools(
        key,
        0,
        host,
        "Runtime.evaluate",
        json!({
            "expression": expression,
            "awaitPromise": true,
            "returnByValue": true,
            "userGesture": true,
        }),
        Box::new(move |_, result| then(evaluated(result))),
    );
}

/// The script that lists the profile's extensions, as `chrome://extensions` has them.
const LIST: &str = "new Promise((resolve, reject) => chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true, includeTerminated: true }, (all) => chrome.runtime.lastError ? reject(new Error(chrome.runtime.lastError.message)) : resolve(all.map((each) => ({ id: each.id, name: each.name, version: each.version, enabled: each.state === 'ENABLED', location: each.location, path: each.prettifiedPath ?? null, type: each.type })))))";

/// A script that calls `chrome.<api>(…args, callback)` and settles as the callback is called.
fn call(api: &str, args: &[Value]) -> String {
    let args: String = args.iter().map(|arg| format!("{arg}, ")).collect();
    format!(
        "new Promise((resolve, reject) => chrome.{api}({args}(result) => chrome.runtime.lastError ? reject(new Error(chrome.runtime.lastError.message)) : resolve(result ?? null)))"
    )
}

/// What the shell asks of a profile's extensions (`op: "extensions"`), answered on `serial`:
/// - `list`: each extension, as `LIST` gives it;
/// - `load` with `path`: loads the unpacked extension in that folder (or reloads it), then lists them;
/// - `remove` with `extension`: uninstalls it, without Chrome's own question;
/// - `enable` with `extension` and `enabled`: turns it on or off.
///
/// Bark's build of CEF reads the request itself (`tabs::ask_extensions`), as the shell sent it.
pub(crate) fn request(envelope: Envelope, serial: i64) {
    use crate::command::Extensions;
    let Command::Extensions { profile, action } = &envelope.command else {
        return reply(serial, Err("An extensions request needs a profile".into()));
    };
    if !start(&envelope.root) {
        return reply(serial, Err("Chromium is unavailable".into()));
    }
    if hold(&envelope) {
        return;
    }
    let (profile, store) = (profile.profile.clone(), profile.store.clone());
    let cmd = &envelope.raw;
    let pending = Pending::new(serial);
    // With Bark's patch the profile is asked directly, with no keeper's window for extensions to see.
    let pending = match ask_directly(&profile, store.as_deref(), cmd, pending, 0) {
        Ok(()) => return,
        Err(pending) => pending,
    };
    let (script, pick) = match action {
        Extensions::List => (LIST.to_owned(), None),
        Extensions::Load { path } => {
            let load = format!(
                "new Promise((resolve, reject) => chrome.developerPrivate.loadUnpacked({{ failQuietly: true, populateError: true }}, (error) => chrome.runtime.lastError ? reject(new Error(chrome.runtime.lastError.message)) : error ? reject(new Error(error.error)) : resolve(null))).then(() => {LIST})"
            );
            (load, Some(path.clone()))
        }
        Extensions::Remove { extension: id } => (
            call(
                "management.uninstall",
                &[json!(id), json!({ "showConfirmDialog": false })],
            ),
            None,
        ),
        Extensions::Enable {
            extension: id,
            enabled,
        } => {
            (
                call("management.setEnabled", &[json!(id), json!(enabled)]),
                None,
            )
        }
        _ => {
            let action = cmd.get("action").and_then(Value::as_str).unwrap_or_default();
            return pending.answer(Err(format!("No such extensions request: {action}")));
        }
    };
    let named = profile.clone();
    with_keeper(
        &profile,
        store.as_deref(),
        Box::new(move |target| match target {
            Ok((key, host)) => {
                if pick.is_some() {
                    keepers(|keepers| {
                        if let Some(keeper) = keepers.get_mut(&named) {
                            keeper.pick = pick
                        }
                    });
                }
                run(
                    key,
                    &host,
                    &script,
                    Box::new(move |result| pending.answer(result)),
                )
            }
            Err(error) => pending.answer(Err(error)),
        }),
    );
}

/// How long, and how many times, a new profile is waited for before its keeper is asked instead.
const DIRECT_WAIT_MS: i64 = 100;
const DIRECT_TRIES: u32 = 100;

/// Asks the profile itself (`tabs::ask_extensions`) once its context is ready, waiting for a new one.
/// Gives `pending` back to ask the keeper with when the framework has no such API.
fn ask_directly(
    profile: &str,
    store: Option<&str>,
    cmd: &Value,
    pending: Pending,
    tries: u32,
) -> Result<(), Pending> {
    if !crate::tabs::can_ask_extensions() {
        return Err(pending);
    }
    let Some(context) = with(|state| context(state, profile, store)).flatten() else {
        pending.answer(Err("Chromium has no session for the profile".into()));
        return Ok(());
    };
    let pending = match crate::tabs::ask_extensions(profile, &context, cmd, pending) {
        Ok(()) => return Ok(()),
        Err(pending) => pending,
    };
    if tries >= DIRECT_TRIES {
        pending.answer(Err("The profile's extensions did not start".into()));
        return Ok(());
    }
    let (profile, store, cmd) = (profile.to_owned(), store.map(str::to_owned), cmd.clone());
    later(
        DIRECT_WAIT_MS,
        Box::new(move || {
            if let Err(pending) = ask_directly(&profile, store.as_deref(), &cmd, pending, tries + 1)
            {
                pending.answer(Err("Chromium cannot ask the profile's extensions".into()));
            }
        }),
    );
    Ok(())
}

/// The profile's keeper goes, with the profile's session (`retire`).
pub(crate) fn retire(profile: &str) {
    fail(profile, "The profile closed");
    crate::tabs::forget_asked(Some(profile));
}

/// Every keeper goes, as Chromium shuts down.
pub(crate) fn shutdown() {
    let profiles: Vec<String> = keepers(|keepers| keepers.keys().cloned().collect());
    for profile in profiles {
        retire(&profile);
    }
    crate::tabs::forget_asked(None);
}

thread_local! {
    /// Tabs Chrome made in a keeper's window, by their browser's id, with the profile: what an extension
    /// opened (`tabs.create`, `windows.create`, `runtime.openOptionsPage`, a welcome page on install). Each
    /// goes to the shell as a tab of Bark's once it has an address (`ExtensionTab`), and closes here.
    static STRAYS: RefCell<HashMap<i32, String>> = RefCell::new(HashMap::new());
}

/// Whether `url` is somewhere a stray tab was sent, and not the empty page it starts on.
pub(crate) fn sent_somewhere(url: &str) -> bool {
    !url.is_empty()
        && url != "about:blank"
        && !url.starts_with("chrome://newtab")
        // Developer Tools, which has a client of its own, but no stray is sent there.
        && !url.starts_with("devtools://")
}

/// Sends the stray tab's address to the shell, and closes it. Chrome's own pages (`chrome://`) stay here:
/// Bark's pages refuse them, and Chrome restores the keeper's last page as a tab of its window.
pub(crate) fn send_stray(browser: &Browser, profile: &str, url: &str) {
    if !url.starts_with("chrome://") {
        emit("ExtensionTab", 0, json!({ "profile": profile, "url": url }));
    }
    if let Some(host) = browser.host() {
        host.close_browser(1);
    }
}

wrap_client! {
    struct KeeperClient {
        life_span: LifeSpanHandler,
        dialogs: DialogHandler,
        display: DisplayHandler,
    }

    impl Client {
        fn life_span_handler(&self) -> Option<LifeSpanHandler> {
            Some(self.life_span.clone())
        }
        fn dialog_handler(&self) -> Option<DialogHandler> {
            Some(self.dialogs.clone())
        }
        fn display_handler(&self) -> Option<DisplayHandler> {
            Some(self.display.clone())
        }
    }
}

wrap_display_handler! {
    struct KeeperDisplay;

    impl DisplayHandler {
        fn on_address_change(
            &self,
            browser: Option<&mut Browser>,
            frame: Option<&mut Frame>,
            url: Option<&CefString>,
        ) {
            let (Some(browser), Some(url)) = (browser, url.map(text)) else { return };
            if frame.is_some_and(|frame| frame.is_main() != 1) || !sent_somewhere(&url) {
                return;
            }
            let key = browser.identifier();
            let Some(profile) = STRAYS.with(|strays| strays.borrow_mut().remove(&key)) else {
                return;
            };
            send_stray(browser, &profile, &url);
        }
    }
}

wrap_life_span_handler! {
    struct KeeperLifeSpan {
        profile: String,
    }

    impl LifeSpanHandler {
        fn on_after_created(&self, browser: Option<&mut Browser>) {
            let Some(browser) = browser else { return };
            enum Kept {
                First,
                Stray,
                Gone,
            }
            let kept = keepers(|keepers| match keepers.get(&self.profile) {
                Some(keeper) if keeper.browser.is_none() => Kept::First,
                Some(_) => Kept::Stray,
                None => Kept::Gone,
            });
            match kept {
                Kept::First => return keeper_made(self.profile.clone(), browser.clone()),
                Kept::Stray => {
                    // A tab an extension opened in the keeper's window: the shell opens its address.
                    let key = browser.identifier();
                    STRAYS.with(|strays| strays.borrow_mut().insert(key, self.profile.clone()));
                    let url = browser.main_frame().map(|frame| CefString::from(&frame.url()).to_string()).unwrap_or_default();
                    if sent_somewhere(&url) {
                        STRAYS.with(|strays| strays.borrow_mut().remove(&key));
                        send_stray(browser, &self.profile, &url);
                    }
                    return;
                }
                Kept::Gone => {}
            }
            if let Some(host) = browser.host() {
                // Its profile closed while it was made.
                host.close_browser(1);
            }
        }

        fn on_before_popup(
            &self,
            _browser: Option<&mut Browser>,
            _frame: Option<&mut Frame>,
            _popup_id: ::std::os::raw::c_int,
            _target_url: Option<&CefString>,
            _target_frame_name: Option<&CefString>,
            _target_disposition: WindowOpenDisposition,
            _user_gesture: ::std::os::raw::c_int,
            _popup_features: Option<&PopupFeatures>,
            _window_info: Option<&mut WindowInfo>,
            _client: Option<&mut Option<Client>>,
            _settings: Option<&mut BrowserSettings>,
            _extra_info: Option<&mut Option<DictionaryValue>>,
            _no_javascript_access: Option<&mut ::std::os::raw::c_int>,
        ) -> ::std::os::raw::c_int {
            1
        }

        fn on_before_close(&self, browser: Option<&mut Browser>) {
            let Some(browser) = browser else { return };
            let key = browser.identifier();
            if STRAYS.with(|strays| strays.borrow_mut().remove(&key)).is_some() {
                return;
            }
            for (asked, then) in take_answers(key) {
                then(asked, Err("The extensions keeper closed".into()));
            }
            // Closed by Chromium, not by the shell: the next request makes another.
            if let Some(profile) = profile_of_keeper(key) {
                fail(&profile, "The extensions keeper closed");
            }
        }
    }
}

wrap_dialog_handler! {
    struct KeeperDialogs;

    impl DialogHandler {
        fn on_file_dialog(
            &self,
            browser: Option<&mut Browser>,
            _mode: FileDialogMode,
            _title: Option<&CefString>,
            _default_file_path: Option<&CefString>,
            _accept_filters: Option<&mut CefStringList>,
            _accept_extensions: Option<&mut CefStringList>,
            _accept_descriptions: Option<&mut CefStringList>,
            callback: Option<&mut FileDialogCallback>,
        ) -> ::std::os::raw::c_int {
            let Some(callback) = callback else { return 1 };
            let key = browser.map(|browser| browser.identifier());
            let pick = key.and_then(profile_of_keeper).and_then(|profile| {
                keepers(|keepers| keepers.get_mut(&profile).and_then(|keeper| keeper.pick.take()))
            });
            // Only the folder the shell named: any other dialog is cancelled, never shown.
            match pick {
                Some(path) => {
                    let mut paths = CefStringList::new();
                    paths.append(&path);
                    callback.cont(Some(&mut paths));
                }
                None => callback.cancel(),
            }
            1
        }
    }
}
