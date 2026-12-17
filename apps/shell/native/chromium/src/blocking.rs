//! Chromium network filtering. The bundled hosts are available before the first navigation.
//! Optional subscriptions keep their ABP syntax, including exceptions to the bundled hosts.
use adblock::{
    Engine,
    lists::{FilterSet, ParseOptions, RuleTypes},
    request::Request,
};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fmt::Write;
use std::sync::{Arc, Mutex, RwLock};

struct Rules {
    bundled: Arc<Engine>,
    subscriptions: Option<Arc<Subscriptions>>,
}

struct Subscriptions {
    engine: Engine,
    documents: HashSet<String>,
}

fn compile(text: String) -> Engine {
    let mut filters = FilterSet::new(false);
    filters.add_filter_list(
        text,
        ParseOptions {
            rule_types: RuleTypes::NetworkOnly,
            ..Default::default()
        },
    );
    Engine::new_with_filter_set(filters)
}

fn bundled(hosts: &[Value]) -> Arc<Engine> {
    // The shell resends the same hosts at first page creation and on every subscription change.
    static CACHE: Mutex<Option<(Vec<Value>, Arc<Engine>)>> = Mutex::new(None);
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((known, engine)) = cache.as_ref()
        && known == hosts
    {
        return engine.clone();
    }
    let mut text = String::new();
    for host in hosts.iter().filter_map(Value::as_str) {
        // Preserve Bark's hosts-file policy. A listed site can load its own subdomains.
        writeln!(text, "||{host}^$domain=~{host}").unwrap();
    }
    let engine = Arc::new(compile(text));
    *cache = Some((hosts.to_vec(), engine.clone()));
    engine
}

/// The rules in force, read on the network thread and replaced on the main thread.
static RULES: RwLock<Option<Arc<Rules>>> = RwLock::new(None);
/// The sites each profile paused blocking on, by profile, which changes without the rules
/// (`op: "blockingPaused"`).
static PAUSED: RwLock<Option<Arc<Paused>>> = RwLock::new(None);
type Paused = HashMap<String, HashSet<String>>;

fn strings(value: Option<&Value>) -> HashSet<String> {
    value
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(Value::as_str)
                .map(str::to_ascii_lowercase)
                .collect()
        })
        .unwrap_or_default()
}

/// Replaces what `held` holds, letting the old value go once the lock is let go, so a reader on the
/// network thread waits no longer than the swap.
fn replace<T>(held: &RwLock<Option<Arc<T>>>, next: Option<Arc<T>>) {
    let old = match held.write() {
        Ok(mut held) => std::mem::replace(&mut *held, next),
        Err(_) => return,
    };
    drop(old);
}

/// Keep the previous matcher live during a refresh. A newer command replaces the pending
/// policy, so a slow compile cannot restore an older list or turn blocking back on.
pub fn set(cmd: &Value) {
    set_paused(cmd);
    let hosts = cmd["blocked"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let filters = cmd["filters"].as_str().unwrap_or_default();
    if hosts.is_empty() && filters.is_empty() {
        replace(&RULES, None);
        return;
    }
    let bundled = bundled(hosts);
    let documents = strings(cmd.get("documents"));
    // The bundled policy and small changes are ready before the next navigation.
    if filters.len() <= 16 * 1024 {
        let subscriptions = (!filters.is_empty() || !documents.is_empty()).then(|| {
            Arc::new(Subscriptions {
                engine: compile(filters.to_owned()),
                documents,
            })
        });
        replace(
            &RULES,
            Some(Arc::new(Rules {
                bundled,
                subscriptions,
            })),
        );
        return;
    }
    let subscriptions = RULES
        .read()
        .ok()
        .and_then(|held| held.as_ref()?.subscriptions.clone());
    let pending = Arc::new(Rules {
        bundled,
        subscriptions,
    });
    let target = Arc::downgrade(&pending);
    replace(&RULES, Some(pending));
    let text = filters.to_owned();
    std::thread::spawn(move || {
        // Only compile the latest waiting update, away from both the UI and CEF IO threads.
        static COMPILING: Mutex<()> = Mutex::new(());
        let _guard = COMPILING.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(target) = target.upgrade() {
            publish(
                &target,
                Subscriptions {
                    engine: compile(text),
                    documents,
                },
            );
        }
    });
}

fn publish(target: &Arc<Rules>, compiled: Subscriptions) {
    let mut held = RULES.write().unwrap_or_else(|e| e.into_inner());
    if held
        .as_ref()
        .is_some_and(|current| Arc::ptr_eq(current, target))
    {
        *held = Some(Arc::new(Rules {
            bundled: target.bundled.clone(),
            subscriptions: Some(Arc::new(compiled)),
        }));
    }
}

/// Takes the sites each profile paused blocking on (`paused`, by profile id).
pub fn set_paused(cmd: &Value) {
    let paused: Paused = cmd
        .get("paused")
        .and_then(Value::as_object)
        .map(|profiles| {
            profiles
                .iter()
                .map(|(profile, sites)| (profile.clone(), strings(Some(sites))))
                .collect()
        })
        .unwrap_or_default();
    replace(&PAUSED, Some(Arc::new(paused)));
}

/// Whether any request may be blocked, so a page asks no handler of each request while blocking is off.
pub fn active() -> bool {
    RULES.read().map(|held| held.is_some()).unwrap_or(false)
}

/// Whether the profile paused blocking on the site of `url`, or a site it is under.
pub fn paused(profile: &str, url: &str) -> bool {
    let Some(host) = host_of(url) else {
        return false;
    };
    let Ok(held) = PAUSED.read() else {
        return false;
    };
    held.as_ref()
        .and_then(|paused| paused.get(profile))
        .is_some_and(|sites| listed(sites, &host).is_some())
}

/// The sites the profile paused blocking on, in order: what its pages' blocking scripts are made to skip
/// (`lib.rs`, `blocking_scripts`).
pub fn paused_sites(profile: &str) -> Vec<String> {
    let Ok(held) = PAUSED.read() else {
        return Vec::new();
    };
    let mut sites: Vec<String> = held
        .as_ref()
        .and_then(|paused| paused.get(profile))
        .map(|sites| sites.iter().cloned().collect())
        .unwrap_or_default();
    sites.sort();
    sites
}

/// The host of a web address, lower case, or none for any other.
fn host_of(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    if !matches!(scheme.to_ascii_lowercase().as_str(), "http" | "https") {
        return None;
    }
    let authority = rest.split(['/', '?', '#']).next()?;
    let authority = authority.rsplit('@').next()?;
    let host = if authority.starts_with('[') {
        authority.split(']').next()?.trim_start_matches('[')
    } else {
        authority.split(':').next()?
    };
    (!host.is_empty()).then(|| host.trim_end_matches('.').to_ascii_lowercase())
}

/// The domain of `domains` that `host` is, or is under.
fn listed<'a>(domains: &'a HashSet<String>, host: &str) -> Option<&'a str> {
    let mut at = host;
    loop {
        if let Some(found) = domains.get(at) {
            return Some(found.as_str());
        }
        at = at.split_once('.')?.1;
    }
}

/// A site pause and a document exception apply to the entire tab. For subscription filters the
/// requesting frame determines domain and third-party matches. Workers have only their initiator.
pub fn blocks(
    url: &str,
    page: &str,
    profile: &str,
    initiator: &str,
    kind: &str,
    method: &str,
) -> bool {
    if page.starts_with("chrome-extension://")
        || !(url.starts_with("http://") || url.starts_with("https://"))
    {
        return false;
    }
    let Some(rules) = RULES.read().ok().and_then(|held| held.clone()) else {
        return false;
    };
    if paused(profile, page) {
        return false;
    }
    let Ok(request) = Request::new(url, page, kind, method) else {
        return false;
    };
    let blocked = rules.bundled.check_network_request(&request).should_block();
    let Some(subscriptions) = &rules.subscriptions else {
        return blocked;
    };
    if !subscriptions.documents.is_empty()
        && host_of(page).is_some_and(|host| listed(&subscriptions.documents, &host).is_some())
    {
        return false;
    }
    let frame = if initiator != page
        && (initiator.starts_with("https://") || initiator.starts_with("http://"))
    {
        Request::new(url, initiator, kind, method).ok()
    } else {
        None
    };
    subscriptions
        .engine
        .check_network_request_subset(frame.as_ref().unwrap_or(&request), blocked, false)
        .should_block()
}

/// The rules are the process's: a test that sets them holds this while it does.
#[cfg(test)]
pub static TEST_RULES: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn blocks(url: &str, page: &str, profile: &str) -> bool {
        super::blocks(url, page, profile, page, "script", "GET")
    }

    #[test]
    fn hosts_exceptions_and_profile_pauses() {
        let _rules = TEST_RULES.lock().unwrap_or_else(|held| held.into_inner());
        set(&json!({
            "blocked": ["tracker.test", "ads.test"],
            "filters": "@@||safe.tracker.test^\n@@||ads.test/player^$domain=video.example|~sport.video.example\n@@|https://ads.test/*/consent.js|",
            "documents": ["exempt.example"],
            "paused": { "default": ["paused.example"], "private-1": ["other.example"] },
        }));
        let page = "https://news.example/";
        assert!(blocks("https://tracker.test/p.gif", page, "default"));
        assert!(blocks(
            "https://a.b.tracker.test:8443/p.js",
            page,
            "default"
        ));
        assert!(!blocks("wss://user@tracker.test/socket", page, "default"));
        assert!(!blocks("https://safe.tracker.test/p.js", page, "default"));
        assert!(!blocks("https://notatracker.test/p.js", page, "default"));
        assert!(!blocks(
            "https://tracker.test.example/p.js",
            page,
            "default"
        ));
        assert!(!blocks("data:text/plain,tracker.test", page, "default"));
        assert!(!blocks(
            "https://cdn.tracker.test/a.js",
            "https://www.tracker.test/",
            "default"
        ));
        // A pause is the profile's, and covers the site's subdomains.
        assert!(!blocks(
            "https://tracker.test/p.gif",
            "https://www.paused.example/",
            "default"
        ));
        assert!(blocks(
            "https://tracker.test/p.gif",
            "https://paused.example/",
            "private-1"
        ));
        assert!(!blocks(
            "https://tracker.test/p.gif",
            "https://other.example/",
            "private-1"
        ));
        // Exceptions, on the sites they name.
        assert!(!blocks(
            "https://cdn.ads.test/player?v=1",
            "https://www.video.example/",
            "default"
        ));
        assert!(blocks(
            "https://cdn.ads.test/player?v=1",
            "https://sport.video.example/",
            "default"
        ));
        assert!(blocks("https://cdn.ads.test/player?v=1", page, "default"));
        assert!(blocks(
            "https://cdn.ads.test/players",
            "https://video.example/",
            "default"
        ));
        assert!(!blocks(
            "https://tracker.test/p.gif",
            "https://exempt.example/",
            "default"
        ));
        assert!(!blocks("https://ads.test/v2/consent.js", page, "default"));
        assert!(blocks("https://ads.test/v2/consent.js?x", page, "default"));
        // An extension's pages, and a Service Worker's (its origin for its page).
        assert!(!blocks(
            "https://tracker.test/p.gif",
            "chrome-extension://abc/popup.html",
            "default"
        ));
        assert!(blocks(
            "https://tracker.test/p.gif",
            "https://news.example",
            "default"
        ));
        set_paused(&json!({ "paused": { "default": [] } }));
        assert!(blocks(
            "https://tracker.test/p.gif",
            "https://paused.example/",
            "default"
        ));
        assert!(!paused("private-1", "https://other.example/"));
        set(&json!({ "blocked": [] }));
        assert!(!active());
        assert!(!blocks("https://tracker.test/p.gif", page, "default"));
    }

    #[test]
    fn a_late_compile_cannot_replace_a_new_policy_or_reenable_blocking() {
        let _rules = TEST_RULES.lock().unwrap_or_else(|held| held.into_inner());
        set(&json!({"blocked": ["tracker.test"], "filters": "/old.js$script"}));
        let old = RULES.read().unwrap().clone().unwrap();
        let stale = || Subscriptions {
            engine: compile("/old.js$script".into()),
            documents: HashSet::new(),
        };
        set(&json!({"blocked": ["tracker.test"], "filters": "/new.js$script"}));
        publish(&old, stale());
        assert!(blocks(
            "https://news.test/new.js",
            "https://news.test",
            "main"
        ));
        assert!(!blocks(
            "https://news.test/old.js",
            "https://news.test",
            "main"
        ));
        set(&json!({"blocked": []}));
        publish(&old, stale());
        assert!(!active());
    }

    #[test]
    fn subscriptions_keep_paths_types_methods_and_frame_origins() {
        let _rules = TEST_RULES.lock().unwrap_or_else(|held| held.into_inner());
        set(&json!({
            "blocked": ["tracker.test"],
            "filters": "/ads/cbr.js$script\n@@||tracker.test^$image\n||api.test^$xhr,method=POST,third-party,domain=frame.test\n||ignore.test^\n||ignore.test^$badfilter",
            "paused": {"private": ["news.test"]},
        }));
        let check = |url, source, kind, method| {
            super::blocks(url, "https://news.test", "main", source, kind, method)
        };
        let ad = "https://news.test/ads/cbr.js";
        let frame = "https://frame.test";
        assert!(check(ad, frame, "script", "GET"));
        assert!(!check(ad, frame, "image", "GET"));
        assert!(!check(
            "https://news.test/article.js",
            frame,
            "script",
            "GET"
        ));
        assert!(!check("https://tracker.test/a", frame, "image", "GET"));
        assert!(check("https://tracker.test/a", frame, "script", "GET"));
        assert!(!check("https://ignore.test/a", frame, "script", "GET"));
        assert!(check("https://api.test/", frame, "xhr", "POST"));
        assert!(!check("https://api.test/", frame, "xhr", "GET"));
        assert!(!check(
            "https://api.test/",
            "https://news.test",
            "xhr",
            "POST"
        ));
        assert!(!super::blocks(
            ad,
            "https://news.test",
            "private",
            frame,
            "script",
            "GET"
        ));
        set(&json!({ "blocked": [] }));
    }
}
