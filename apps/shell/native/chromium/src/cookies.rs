//! Cookies as the shell names them, and CEF's callbacks for reading, setting and deleting them.

use super::*;

/// Chromium's names for a cookie's `SameSite`, as `CookieDetails` (`packages/engine`) gives them.
pub(crate) const SAME_SITE: [(&str, sys::cef_cookie_same_site_t); 4] = [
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
pub(crate) const WINDOWS_EPOCH: i64 = 11_644_473_600_000_000;

/// A cookie as `CookieDetails` gives it, and the address it is set for. Without a domain it is the
/// address's host's alone.
pub(crate) fn cookie_of(details: &Value) -> Option<(String, Cookie)> {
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

/// Whether the cookie `details` describe has expired: one with no expiry, a session cookie, has not.
pub(crate) fn expired(details: &Value) -> bool {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0., |since| since.as_secs_f64());
    details
        .get("expirationDate")
        .and_then(Value::as_f64)
        .is_some_and(|seconds| seconds <= now)
}

/// A cookie as `CookieDetails` names it, with the address it is sent to.
pub(crate) fn details_of(cookie: &Cookie) -> Value {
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

/// The address a cookie is sent to, by which Chromium deletes it with others of its name sent there.
pub(crate) fn sent_address(cookie: &Cookie) -> String {
    let domain = text(&cookie.domain);
    let scheme = if cookie.secure == 1 { "https" } else { "http" };
    let path = text(&cookie.path);
    let path = if path.is_empty() { "/".into() } else { path };
    format!("{scheme}://{}{path}", domain.trim_start_matches('.'))
}

pub(crate) fn text(value: &CefString) -> String {
    value.to_string()
}

/// CEF enumerates a jar. Keep the last acknowledged base local to that
/// profile and send only changed keys over the shell line.
#[derive(Default)]
pub(crate) struct CookieFeed {
    revision: u64,
    previous: HashMap<String, Value>,
}

impl CookieFeed {
    fn read(&mut self, after: Option<&str>, cookies: Vec<Value>) -> Value {
        let base = after.filter(|value| self.revision != 0 && *value == self.revision.to_string());
        let mut next = HashMap::new();
        let mut changes = Vec::new();
        for cookie in cookies {
            let key = json!([
                cookie["name"],
                cookie["domain"],
                cookie["path"],
                host_of(cookie["url"].as_str().unwrap_or_default())
            ])
            .to_string();
            if base.is_none() || self.previous.get(&key) != Some(&cookie) {
                changes.push(cookie.clone());
            }
            next.insert(key, cookie);
        }
        if base.is_some() {
            for (key, mut cookie) in self.previous.drain() {
                if !next.contains_key(&key) {
                    cookie["value"] = json!("");
                    cookie["expirationDate"] = json!(1);
                    changes.push(cookie);
                }
            }
        }
        self.previous = next;
        self.revision += 1;
        json!({"base":base,"cursor":self.revision.to_string(),"cookies":changes})
    }
}

/// The cookies a visit found, answered once: as the last is visited, or when Chromium lets go of the
/// visitor, which it does without visiting a store that has none.
pub(crate) struct Visit {
    pub(crate) feed: Option<(Rc<RefCell<CookieFeed>>, Option<String>)>,
    pub(crate) expected: Cell<usize>,
    pub(crate) pending: Pending,
    pub(crate) found: RefCell<Vec<Value>>,
}

impl Drop for Visit {
    fn drop(&mut self) {
        if self.pending.answered.get() {
            return;
        }
        let found = self.found.take();
        if self.expected.get() != found.len() {
            return self.pending.answer(Err("Incomplete cookie visit".into()));
        }
        let value = match &self.feed {
            Some((feed, after)) => feed.borrow_mut().read(after.as_deref(), found),
            None => Value::Array(found),
        };
        self.pending.answer(Ok(value));
    }
}

wrap_cookie_visitor! {
    pub(crate) struct BarkCookies {
        visit: Rc<Visit>,
    }

    impl CookieVisitor {
        fn visit(
            &self,
            cookie: Option<&Cookie>,
            _count: ::std::os::raw::c_int,
            total: ::std::os::raw::c_int,
            _delete_cookie: Option<&mut ::std::os::raw::c_int>,
        ) -> ::std::os::raw::c_int {
            self.visit.expected.set(total as usize);
            if let Some(cookie) = cookie {
                self.visit.found.borrow_mut().push(details_of(cookie));
            }
            1
        }
    }
}

/// Cookies set together, answered once Chromium has set the last: an error if any was not.
pub(crate) struct Batch {
    pub(crate) pending: Pending,
    pub(crate) left: Cell<usize>,
    pub(crate) all: Cell<bool>,
}

impl Batch {
    pub(crate) fn one(&self, set: bool) {
        if !set {
            self.all.set(false);
        }
        let left = self.left.get().saturating_sub(1);
        self.left.set(left);
        if left == 0 {
            self.pending.answer(if self.all.get() {
                Ok(Value::Null)
            } else {
                Err("A cookie was not set".into())
            });
        }
    }
}

wrap_set_cookie_callback! {
    pub(crate) struct BarkCookieSet {
        batch: Rc<Batch>,
    }

    impl SetCookieCallback {
        fn on_complete(&self, success: ::std::os::raw::c_int) {
            self.batch.one(success == 1);
        }
    }
}

/// Exact cookie identity `(name, domain, path)` matching `cookieKey` in `cookies.ts`: domain cookies carry
/// a leading `.`, host-only cookies carry their bare host, so deleting one never removes a sibling cookie
/// of the same name on a parent domain or another path.
pub(crate) fn exact_cookie_key(details: &Value) -> Option<(String, String, String)> {
    let field = |key: &str| details.get(key).and_then(Value::as_str).unwrap_or_default();
    let (name, url) = (field("name"), field("url"));
    if name.is_empty() || url.is_empty() {
        return None;
    }
    let domain = match details
        .get("domain")
        .and_then(Value::as_str)
        .filter(|d| !d.is_empty())
    {
        Some(domain) => format!(".{}", domain.trim_start_matches('.').to_ascii_lowercase()),
        None => host_of(url)?.to_ascii_lowercase(),
    };
    let path = field("path");
    let path = if path.is_empty() { "/" } else { path };
    Some((name.to_owned(), domain, path.to_owned()))
}

pub(crate) fn cef_cookie_key(cookie: &Cookie) -> (String, String, String) {
    let path = text(&cookie.path);
    (
        text(&cookie.name),
        text(&cookie.domain).to_ascii_lowercase(),
        if path.is_empty() { "/".into() } else { path },
    )
}

/// Deletes only cookies whose exact `(name, domain, path)` matches `targets`, verifies the cookie
/// visit completed whole, and flushes the store so the batch completes only after CEF commits every removal.
pub(crate) struct RemoveExact {
    pub(crate) targets: HashSet<(String, String, String)>,
    pub(crate) expected: Cell<usize>,
    pub(crate) visited: Cell<usize>,
    pub(crate) manager: CookieManager,
    pub(crate) batch: Rc<Batch>,
    pub(crate) active: Cell<bool>,
}

impl Drop for RemoveExact {
    fn drop(&mut self) {
        if !self.active.get() {
            return;
        }
        if self.expected.get() != self.visited.get() {
            self.batch.one(false);
            return;
        }
        let manager = self.manager.clone();
        let batch = self.batch.clone();
        later(
            0,
            Box::new(move || {
                let mut flushed = BarkRemovalFlushed::new(batch.clone());
                if manager.flush_store(Some(&mut flushed)) != 1 {
                    batch.one(false);
                }
            }),
        );
    }
}

wrap_cookie_visitor! {
    pub(crate) struct BarkCookieRemover {
        remove: Rc<RemoveExact>,
    }

    impl CookieVisitor {
        fn visit(
            &self,
            cookie: Option<&Cookie>,
            _count: ::std::os::raw::c_int,
            total: ::std::os::raw::c_int,
            delete_cookie: Option<&mut ::std::os::raw::c_int>,
        ) -> ::std::os::raw::c_int {
            self.remove.expected.set(total as usize);
            if let Some(cookie) = cookie {
                self.remove.visited.set(self.remove.visited.get() + 1);
                if let Some(delete) = delete_cookie
                    && self.remove.targets.contains(&cef_cookie_key(cookie))
                {
                    *delete = 1;
                }
            }
            1
        }
    }
}

wrap_completion_callback! {
    pub(crate) struct BarkRemovalFlushed {
        batch: Rc<Batch>,
    }

    impl CompletionCallback {
        fn on_complete(&self) {
            self.batch.one(true);
        }
    }
}

/// A `clear` under way: whether its cookies went, and its answer.
pub(crate) struct Clearing {
    pub(crate) pending: Pending,
    pub(crate) cookies: Cell<bool>,
}

/// The cookies sent to `host`, found as they are visited (each as the address it is sent to and its
/// name). Once Chromium lets go of the visitor each is deleted, and `then` runs once Chromium has said
/// each deletion is done: a visitor's own deletion is never confirmed, and a page could still read a
/// cookie Chromium had not yet deleted.
pub(crate) struct Sweep {
    pub(crate) host: String,
    pub(crate) found: RefCell<Vec<(String, String)>>,
    pub(crate) manager: CookieManager,
    pub(crate) clearing: Rc<Clearing>,
    pub(crate) then: RefCell<Option<Box<dyn FnOnce()>>>,
}

impl Drop for Sweep {
    fn drop(&mut self) {
        let Some(then) = self.then.take() else { return };
        let (found, manager, clearing) = (
            self.found.take(),
            self.manager.clone(),
            self.clearing.clone(),
        );
        // Outside CEF's call, which lets go of the visitor.
        later(
            0,
            Box::new(move || {
                let deleting = Rc::new(Deleting {
                    clearing,
                    all: Cell::new(true),
                    then: RefCell::new(Some(then)),
                });
                for (url, name) in found {
                    let mut done = BarkCookieDeleted::new(deleting.clone());
                    let url = CefString::from(url.as_str());
                    let name = CefString::from(name.as_str());
                    if manager.delete_cookies(Some(&url), Some(&name), Some(&mut done)) != 1 {
                        deleting.all.set(false);
                    }
                }
            }),
        );
    }
}

/// Cookies being deleted one by one: once Chromium has let go of the last deletion's callback, each
/// having said it is done, `then` runs, with the clearing told whether every one was.
pub(crate) struct Deleting {
    pub(crate) clearing: Rc<Clearing>,
    pub(crate) all: Cell<bool>,
    pub(crate) then: RefCell<Option<Box<dyn FnOnce()>>>,
}

impl Drop for Deleting {
    fn drop(&mut self) {
        if !self.all.get() {
            self.clearing.cookies.set(false);
        }
        if let Some(then) = self.then.take() {
            later(0, then);
        }
    }
}

wrap_delete_cookies_callback! {
    pub(crate) struct BarkCookieDeleted {
        deleting: Rc<Deleting>,
    }

    impl DeleteCookiesCallback {
        fn on_complete(&self, _num_deleted: ::std::os::raw::c_int) {
            // Done, whether or not it found the cookie: one deleted with another of its name is gone.
        }
    }
}

wrap_cookie_visitor! {
    pub(crate) struct BarkSweep {
        sweep: Rc<Sweep>,
    }

    impl CookieVisitor {
        fn visit(
            &self,
            cookie: Option<&Cookie>,
            _count: ::std::os::raw::c_int,
            _total: ::std::os::raw::c_int,
            _delete_cookie: Option<&mut ::std::os::raw::c_int>,
        ) -> ::std::os::raw::c_int {
            if let Some(cookie) = cookie
                && sent_to(&text(&cookie.domain), &self.sweep.host)
            {
                self.sweep.found.borrow_mut().push((sent_address(cookie), text(&cookie.name)));
            }
            1
        }
    }
}

wrap_delete_cookies_callback! {
    pub(crate) struct BarkCookiesDeleted {
        then: Rc<Then>,
    }

    impl DeleteCookiesCallback {
        fn on_complete(&self, _num_deleted: ::std::os::raw::c_int) {
            self.then.run();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cookie_feed_resets_on_gaps_and_redacts_deleted_values() {
        let mut feed = CookieFeed::default();
        let a = json!({"url":"https://a.test/","name":"sid","path":"/","value":"secret"});
        let b = json!({"url":"https://b.test/","name":"sid","path":"/","value":"kept"});
        let first = feed.read(None, vec![a.clone(), b.clone()]);
        assert!(first["base"].is_null());
        assert_eq!(first["cookies"], json!([a, b]));
        let same = feed.read(first["cursor"].as_str(), vec![b.clone(), a]);
        assert_eq!(same["cookies"], json!([]));
        let changed = feed.read(same["cursor"].as_str(), vec![b.clone()]);
        assert_eq!(changed["base"], same["cursor"]);
        assert_eq!(
            changed["cookies"],
            json!([{"url":"https://a.test/","name":"sid","path":"/","value":"","expirationDate":1}])
        );
        let reset = feed.read(first["cursor"].as_str(), vec![b.clone()]);
        assert!(reset["base"].is_null());
        assert_eq!(reset["cookies"], json!([b]));
    }

    #[test]
    fn exact_cookie_key_distinguishes_host_domain_and_path() {
        let host = exact_cookie_key(&json!({
            "url": "https://App.Example.com/admin",
            "name": "SID",
            "path": "/admin"
        }));
        let domain = exact_cookie_key(&json!({
            "url": "https://app.example.com/",
            "name": "SID",
            "domain": ".Example.com",
            "path": "/"
        }));
        let root_host = exact_cookie_key(&json!({
            "url": "https://app.example.com/",
            "name": "SID",
            "path": "/"
        }));
        assert_eq!(
            host,
            Some(("SID".into(), "app.example.com".into(), "/admin".into()))
        );
        assert_eq!(
            domain,
            Some(("SID".into(), ".example.com".into(), "/".into()))
        );
        assert_eq!(
            root_host,
            Some(("SID".into(), "app.example.com".into(), "/".into()))
        );
        assert_ne!(host, domain);
        assert_ne!(host, root_host);
        assert_ne!(domain, root_host);
    }
}
