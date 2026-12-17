//! A profile's session: its cookies, clearing its data, the sweepers that reach it, and its known origins.

use super::*;

/// Waits for Chromium's context with `envelope`, when Chromium is starting: `true` when it waits.
pub(crate) fn hold(envelope: &Envelope) -> bool {
    let held = with(|state| {
        if !state.ready {
            state.held.push(envelope.clone());
        }
        !state.ready
    })
    .unwrap_or(false);
    if held {
        beat();
    }
    held
}

/// A profile's cookies, set or cleared, as `transport.ts` asks a session. Each is answered once Chromium
/// has done all of it, and never in part.
pub(crate) fn session(envelope: &Envelope, serial: i64) {
    let (Command::Cookies { profile } | Command::SetCookies { profile, .. } | Command::Clear { profile, .. }) =
        &envelope.command
    else {
        return reply(serial, Err("A session request needs a profile".into()));
    };
    let command::Profile { profile, store } = profile.clone();
    if !start(&envelope.root) {
        return reply(serial, Err("Chromium is unavailable".into()));
    }
    if hold(envelope) {
        return;
    }
    let everything = matches!(
        envelope.command,
        Command::Clear {
            origin: None,
            cache: false,
            ..
        }
    );
    if everything && with(|state| !state.contexts.contains_key(&profile)) == Some(true) {
        // Chromium has not opened the profile's data in this process: it is all removed from disk, what
        // no page could reach (a site's storage, its service workers) with the rest.
        return reply(serial, wipe(&profile, store.as_deref()));
    }
    let Some(manager) = with(|state| context(state, &profile, store.as_deref()))
        .flatten()
        .and_then(|context| context.cookie_manager(None))
    else {
        return reply(
            serial,
            Err("Chromium has no cookies for the profile".into()),
        );
    };
    let cmd = &envelope.raw;
    match &envelope.command {
        Command::Cookies { .. } => {
            let feed = cmd.get("after").and_then(|after| {
                let feed = with(|state| {
                    state
                        .cookie_feeds
                        .entry(profile.clone())
                        .or_default()
                        .clone()
                })?;
                Some((feed, after.as_str().map(str::to_owned)))
            });
            let visit = Rc::new(Visit {
                feed,
                expected: Cell::new(0),
                pending: Pending::new(serial),
                found: RefCell::new(Vec::new()),
            });
            let mut visitor = BarkCookies::new(visit.clone());
            if manager.visit_all_cookies(Some(&mut visitor)) != 1 {
                visit
                    .pending
                    .answer(Err("Chromium could not read the cookies".into()));
            }
        }
        Command::SetCookies { .. } => {
            let list = cmd
                .get("cookies")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            // Deduplicate by exact cookie key (last write wins) so a batch never issues conflicting
            // async set and remove operations for the same key.
            enum CookieOp {
                Set(String, Box<Cookie>),
                Remove,
            }
            let mut ops: HashMap<(String, String, String), CookieOp> = HashMap::new();
            let mut order: Vec<(String, String, String)> = Vec::new();
            let mut invalid = 0usize;
            for details in &list {
                let Some(key) = exact_cookie_key(details) else {
                    invalid += 1;
                    continue;
                };
                if expired(details) {
                    if !ops.contains_key(&key) {
                        order.push(key.clone());
                    }
                    ops.insert(key, CookieOp::Remove);
                    continue;
                }
                match cookie_of(details) {
                    Some((url, cookie)) => {
                        if !ops.contains_key(&key) {
                            order.push(key.clone());
                        }
                        ops.insert(key, CookieOp::Set(url, Box::new(cookie)));
                    }
                    None => invalid += 1,
                }
            }
            let mut sets = Vec::new();
            let mut removals = HashSet::new();
            for key in order {
                match ops.remove(&key) {
                    Some(CookieOp::Set(url, cookie)) => sets.push((url, *cookie)),
                    Some(CookieOp::Remove) => {
                        removals.insert(key);
                    }
                    None => {}
                }
            }
            let steps = sets.len() + invalid + usize::from(!removals.is_empty());
            let batch = Rc::new(Batch {
                pending: Pending::new(serial),
                left: Cell::new(steps),
                all: Cell::new(true),
            });
            if steps == 0 {
                batch.pending.answer(Ok(Value::Null));
            }
            for _ in 0..invalid {
                batch.one(false);
            }
            if !removals.is_empty() {
                // Delete only the exact `(name, domain, path)` keys via a cookie visitor rather than
                // `delete_cookies(url, name)`, which would wipe sibling cookies on parent domains or
                // other paths of the same host.
                let remove = Rc::new(RemoveExact {
                    targets: removals,
                    expected: Cell::new(0),
                    visited: Cell::new(0),
                    manager: manager.clone(),
                    batch: batch.clone(),
                    active: Cell::new(true),
                });
                let mut visitor = BarkCookieRemover::new(remove.clone());
                if manager.visit_all_cookies(Some(&mut visitor)) != 1 {
                    remove.active.set(false);
                    batch.one(false);
                }
            }
            for (url, cookie) in &sets {
                let mut done = BarkCookieSet::new(batch.clone());
                if manager.set_cookie(
                    Some(&CefString::from(url.as_str())),
                    Some(cookie),
                    Some(&mut done),
                ) != 1
                {
                    batch.one(false);
                }
            }
        }
        Command::Clear { origin, cache, .. } => clear(origin.clone(), *cache, serial, profile, &manager),
        _ => {}
    }
}

/// A profile's data cleared: its cookies (all, or those an origin is sent), then its cache or an origin's
/// storage, which the DevTools protocol clears through a page of the profile's.
pub(crate) fn clear(
    origin: Option<String>,
    cache: bool,
    serial: i64,
    profile: String,
    manager: &CookieManager,
) {
    let clearing = Rc::new(Clearing {
        pending: Pending::new(serial),
        cookies: Cell::new(true),
    });
    let rest = {
        let (clearing, origin) = (clearing.clone(), origin.clone());
        move || clear_storage(clearing, profile, origin, cache)
    };
    if cache {
        return rest();
    }
    match origin {
        Some(origin) => {
            let Some(host) = host_of(&origin) else {
                return clearing
                    .pending
                    .answer(Err("The origin has no host".into()));
            };
            // Every cookie that is sent to the origin's host is found, and once Chromium lets go of the
            // visitor each is deleted on its own, which Chromium confirms; the rest follows once it has
            // confirmed them all.
            let sweep = Rc::new(Sweep {
                host,
                found: RefCell::new(Vec::new()),
                manager: manager.clone(),
                clearing: clearing.clone(),
                then: RefCell::new(Some(Box::new(rest))),
            });
            let mut visitor = BarkSweep::new(sweep.clone());
            if manager.visit_all_cookies(Some(&mut visitor)) != 1 {
                clearing.cookies.set(false);
            }
            drop(sweep);
        }
        None => {
            let mut deleted = BarkCookiesDeleted::new(Rc::new(Then::new(rest)));
            if manager.delete_cookies(None, None, Some(&mut deleted)) != 1 {
                clearing.cookies.set(false);
            }
        }
    }
}

/// The second half of `clear`, through the DevTools protocol of a browser of the profile, which speaks for
/// the whole profile: its cache, an origin's storage, or the storage of every origin the profile knows
/// (`Known`). With no page of the profile open a sweeper does it (`with_target`).
pub(crate) fn clear_storage(clearing: Rc<Clearing>, profile: String, origin: Option<String>, cache: bool) {
    let everything = !cache && origin.is_none();
    let calls: Vec<(&'static str, Value)> = if cache {
        vec![("Network.clearBrowserCache", json!({}))]
    } else {
        let origins = match origin {
            Some(origin) => vec![origin],
            None => with(|state| known_origins(state, &profile)).unwrap_or_default(),
        };
        origins
            .into_iter()
            .map(|origin| {
                (
                    "Storage.clearDataForOrigin",
                    json!({ "origin": origin, "storageTypes": "all" }),
                )
            })
            .collect()
    };
    let swept = profile.clone();
    with_target(
        &profile,
        Box::new(move |target| {
            let target = match target {
                Ok(target) => target,
                Err(error) => return clearing.pending.answer(Err(error)),
            };
            let sweeper = target.sweeper;
            devtools_all(
                target,
                calls,
                Box::new(move |result| {
                    if let Some(sweeper) = sweeper {
                        retire_sweeper(sweeper);
                    }
                    if everything && result.is_ok() {
                        with(|state| forget_origins(state, &swept));
                    }
                    clearing.pending.answer(match result {
                        Ok(()) if clearing.cookies.get() => Ok(Value::Null),
                        Ok(()) => Err("Chromium could not clear the cookies".into()),
                        Err(error) => Err(error),
                    })
                }),
            )
        }),
    );
}

/// Removes a profile's data from disk, which Chromium has not opened in this process: its store's folder,
/// for a persistent profile. A private one keeps nothing until Chromium opens it.
pub(crate) fn wipe(profile: &str, store: Option<&str>) -> Result<Value, String> {
    let Some(store) = store else {
        return Ok(Value::Null);
    };
    let Some(folder) = with(|state| state.root.join(store)) else {
        return Err("Chromium is unavailable".into());
    };
    with(|state| state.known.remove(profile));
    match std::fs::remove_dir_all(&folder) {
        Ok(()) => Ok(Value::Null),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Value::Null),
        Err(error) => Err(format!(
            "Chromium's data for the profile was not removed: {error}"
        )),
    }
}

/// A browser whose DevTools protocol speaks for a profile: one of its pages, or a sweeper made for the
/// purpose, which goes once it is done (`retire_sweeper`).
pub(crate) struct Target {
    pub(crate) key: i32,
    pub(crate) id: i64,
    pub(crate) host: BrowserHost,
    pub(crate) sweeper: Option<i64>,
}

/// What waits for a browser of a profile's to speak the DevTools protocol through (`with_target`).
pub(crate) type Targeted = Box<dyn FnOnce(Result<Target, String>)>;

/// What waits for every one of several DevTools messages to be answered (`devtools_all`).
pub(crate) type AllDone = Box<dyn FnOnce(Result<(), String>)>;

/// Where the ids of sweepers start: far below any page's, which count down from -1.
pub(crate) const SWEEPERS: i64 = i64::MIN / 2;

pub(crate) fn is_sweeper(id: i64) -> bool {
    id <= SWEEPERS
}

/// A browser of a profile that has no page open, made at no address in a container that is in no window,
/// for the DevTools protocol to clear the profile's data through.
pub(crate) struct Sweeper {
    pub(crate) container: Container,
    pub(crate) browser: Option<Browser>,
    /// What waits for it to be made.
    pub(crate) then: Option<Targeted>,
    pub(crate) _observer: Option<Registration>,
}

/// Gives `then` a browser of the profile's to speak the DevTools protocol through: a page of it, the one
/// the shell sent somewhere first, or a sweeper made for it when it has none open.
pub(crate) fn with_target(profile: &str, then: Targeted) {
    let page = with(|state| {
        let mut pages: Vec<(&i64, &Page)> = state
            .pages
            .iter()
            .filter(|(_, page)| page.profile == profile)
            .collect();
        pages.sort_by_key(|(_, page)| !page.navigated);
        let (id, page) = pages.first()?;
        Some(Target {
            key: page.browser.identifier(),
            id: **id,
            host: page.browser.host()?,
            sweeper: None,
        })
    })
    .flatten();
    if let Some(target) = page {
        return then(Ok(target));
    }
    let context = with(|state| state.contexts.get(profile).cloned()).flatten();
    let Some(mut context) = context else {
        return then(Err("Chromium has no session for the profile".into()));
    };
    // SAFETY: on the main thread; Swift lends the container until it is given back (`release`).
    #[cfg(target_os = "macos")]
    let view = unsafe { bark_chromium_container() };
    #[cfg(not(target_os = "macos"))]
    let view = desktop::container();
    if view.is_null() {
        return then(Err(
            "Chromium has nowhere to clear the profile's data".into()
        ));
    }
    // SAFETY: Swift lent `view` with a reference of its own (`passRetained`), held by this `Container` alone.
    let container = unsafe { Container::lent(view) };
    let view = container.view();
    // Held here until the sweeper has it, so it goes back to Swift if Chromium is gone meanwhile.
    let mut held = Some(container);
    let mut then = Some(then);
    let id = with(|state| {
        let container = held.take()?;
        state.next_sweeper += 1;
        let id = SWEEPERS - state.next_sweeper;
        state.sweepers.insert(
            id,
            Sweeper {
                container,
                browser: None,
                then: then.take(),
                _observer: None,
            },
        );
        Some(id)
    })
    .flatten();
    let Some(id) = id else {
        if let Some(container) = held {
            release(0, container);
        }
        return;
    };
    let info = view.child();
    let mut client = BarkClient::make(id);
    if browser_host_create_browser(
        Some(&info),
        Some(&mut client),
        None,
        Some(&BrowserSettings::default()),
        None,
        Some(&mut context),
    ) != 1
    {
        let Some(sweeper) = with(|state| state.sweepers.remove(&id)).flatten() else {
            return;
        };
        release(id, sweeper.container);
        if let Some(then) = sweeper.then {
            then(Err(
                "Chromium could not make a sweeper for the profile".into()
            ));
        }
    }
}

/// The sweeper `id` was made: what waits for it is given it.
pub(crate) fn sweeper_made(id: i64, browser: Browser) {
    let observer = browser.host().and_then(|host| {
        let mut observer = BarkDevTools::new();
        host.add_dev_tools_message_observer(Some(&mut observer))
    });
    let then = with(|state| {
        let sweeper = state.sweepers.get_mut(&id)?;
        sweeper.browser = Some(browser.clone());
        sweeper._observer = observer;
        sweeper.then.take()
    })
    .flatten();
    let Some(then) = then else { return };
    let target = browser.host().map(|host| Target {
        key: browser.identifier(),
        id: 0,
        host,
        sweeper: Some(id),
    });
    later(
        0,
        Box::new(move || match target {
            Some(target) => then(Ok(target)),
            None => {
                retire_sweeper(id);
                then(Err("The sweeper has no host".into()))
            }
        }),
    );
}

/// The sweeper `id` is done: its browser closes, and its container goes back to Swift once it has.
pub(crate) fn retire_sweeper(id: i64) {
    let gone = with(|state| {
        let sweeper = state.sweepers.remove(&id)?;
        let browser = sweeper.browser?;
        let key = browser.identifier();
        let view = sweeper.container.view();
        state.closing.insert(key, (id, Some(sweeper.container)));
        Some((browser, key, view))
    })
    .flatten();
    if let Some((browser, key, view)) = gone {
        close(&browser, key, Some(view));
    }
}

/// Sends `target` each of `calls` at once, and `done` once all have answered: the first error, if any.
pub(crate) fn devtools_all(target: Target, calls: Vec<(&'static str, Value)>, done: AllDone) {
    struct All {
        failed: RefCell<Option<String>>,
        done: RefCell<Option<AllDone>>,
    }
    impl Drop for All {
        fn drop(&mut self) {
            if let Some(done) = self.done.take() {
                done(self.failed.take().map_or(Ok(()), Err));
            }
        }
    }
    let all = Rc::new(All {
        failed: RefCell::new(None),
        done: RefCell::new(Some(done)),
    });
    for (method, params) in calls {
        let all = all.clone();
        send_devtools(
            target.key,
            target.id,
            &target.host,
            method,
            params,
            Box::new(move |_, result| {
                if let Err(error) = result {
                    all.failed.borrow_mut().get_or_insert(error);
                }
            }),
        );
    }
}

/// The origins a profile's pages and their frames went to, which hold what it keeps of each site, and
/// which clearing the whole profile clears one by one: Chromium's protocol clears storage by origin, and
/// has no list of them. A persistent profile's are kept beside its data (`ORIGINS_FILE`), so they outlive
/// the process; a private profile's last as long as it.
#[derive(Default)]
pub(crate) struct Known {
    pub(crate) origins: BTreeSet<String>,
    pub(crate) file: Option<PathBuf>,
}

/// Where a persistent profile's known origins are kept, in its store's folder.
pub(crate) const ORIGINS_FILE: &str = "Bark Origins.json";

impl Known {
    pub(crate) fn load(file: Option<PathBuf>) -> Self {
        let origins = file
            .as_ref()
            .and_then(|file| std::fs::read(file).ok())
            .and_then(|bytes| serde_json::from_slice::<Vec<String>>(&bytes).ok())
            .unwrap_or_default();
        Known {
            origins: origins.into_iter().collect(),
            file,
        }
    }

    pub(crate) fn save(&self) {
        if let Some(file) = &self.file {
            let origins: Vec<&String> = self.origins.iter().collect();
            let _ = std::fs::write(file, json!(origins).to_string());
        }
    }
}

/// The page `id` or a frame in it goes to `url`: its origin is the profile's from now on.
pub(crate) fn remember(id: i64, url: &str) {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return;
    }
    let Some(origin) = origin_of(url) else { return };
    with(|state| {
        let profile = &state.pages.get(&id)?.profile;
        let known = state.known.get_mut(profile)?;
        if known.origins.insert(origin) {
            known.save();
        }
        Some(())
    });
}

/// Every origin the profile knows, with those its open pages show.
pub(crate) fn known_origins(state: &State, profile: &str) -> Vec<String> {
    let mut origins: BTreeSet<String> = state
        .known
        .get(profile)
        .map(|known| known.origins.clone())
        .unwrap_or_default();
    origins.extend(
        state
            .pages
            .values()
            .filter(|page| page.profile == profile)
            .filter_map(|page| origin_of(&page.url)),
    );
    origins.into_iter().collect()
}

/// The profile's data is cleared: it knows only the origins its open pages show, which may store again.
pub(crate) fn forget_origins(state: &mut State, profile: &str) {
    let showing: BTreeSet<String> = state
        .pages
        .values()
        .filter(|page| page.profile == profile)
        .filter_map(|page| origin_of(&page.url))
        .collect();
    if let Some(known) = state.known.get_mut(profile) {
        known.origins = showing;
        known.save();
    }
}
