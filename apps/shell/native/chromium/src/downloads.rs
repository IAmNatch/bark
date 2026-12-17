//! Downloads the shell starts, and its commands for them.

use super::*;

/// Downloads `url` in the profile, as a link to it would, in a page of the profile's (`download` in
/// `transport.ts`). With none open there is nothing to download in: it starts, and is cut off.
pub(crate) fn start_download(cmd: &Value) {
    let (Some(profile), Some(url)) = (string(cmd, "profile"), string(cmd, "url")) else {
        return;
    };
    let started = string(cmd, "root").is_some_and(|root| start(&root))
        || STATE.with(|state| state.borrow().is_some());
    if started && hold(cmd) {
        return;
    }
    let browser = with(|state| {
        let mut pages: Vec<&Page> = state
            .pages
            .values()
            .filter(|page| page.profile == profile)
            .collect();
        pages.sort_by_key(|page| !page.navigated);
        pages.first().map(|page| page.browser.clone())
    })
    .flatten();
    let Some((browser, host)) =
        browser.and_then(|browser| browser.host().map(|host| (browser, host)))
    else {
        let id = with(|state| {
            state.refused += 1;
            state.refused - 1
        })
        .unwrap_or(REFUSED_DOWNLOADS);
        let name = url
            .rsplit('/')
            .next()
            .filter(|name| !name.is_empty())
            .unwrap_or("download");
        emit(
            "Download",
            id,
            json!({ "profile": profile, "name": name, "url": url }),
        );
        return emit(
            "DownloadDone",
            id,
            json!({ "state": "Interrupted", "message": "No Chromium page of the profile is open." }),
        );
    };
    let key = browser.identifier();
    with(|state| state.starting.push((key, url.clone())));
    host.start_download(Some(&CefString::from(url.as_str())));
}

/// Where the ids of downloads that never began start: past every id Chromium gives one, which counts up
/// from 1 for the process.
pub(crate) const REFUSED_DOWNLOADS: i64 = 1 << 31;

/// Cancels the download `key`, as the shell asked or its profile went. One that was never placed, and that
/// Chromium has said nothing of since it waited to hear where it goes, is cancelled by letting that wait
/// go, after which Chromium may say nothing more: it is ended here. One that was placed is writing: it
/// stays, flagged, until Chromium gives what cancels it (`on_download_updated`), which then does.
pub(crate) fn cancel_download(key: u32) {
    let found = with(|state| {
        let download = state.downloads.get_mut(&key)?;
        let steps = download.flow.cancel();
        let unheard = !download.flow.placed && download.flow.item.is_none();
        let announced = download.announced;
        let browser = download.browser;
        if unheard {
            state.downloads.remove(&key);
            state.ended.insert(key);
        }
        Some((steps, unheard && announced, browser.filter(|_| unheard)))
    })
    .flatten();
    let Some((steps, ended, browser)) = found else { return };
    run_steps(steps);
    if let Some(browser) = browser {
        unpark(browser, false);
    }
    if ended {
        emit(
            "DownloadDone",
            i64::from(key),
            json!({ "state": "Cancelled" }),
        );
    }
}

pub(crate) fn download_command(op: &str, cmd: &Value, download: i64) {
    let Ok(key) = u32::try_from(download) else {
        return;
    };
    if op == "downloadCancel" {
        return cancel_download(key);
    }
    let steps = with(|state| {
        let found = state.downloads.get_mut(&key)?;
        Some(match op {
            "downloadTo" => found.flow.to(string(cmd, "path").unwrap_or_default()),
            "downloadPause" => found.flow.pause(true),
            _ => found.flow.pause(false),
        })
    })
    .flatten()
    .unwrap_or_default();
    run_steps(steps);
}
