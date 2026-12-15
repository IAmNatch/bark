# Updates

As in Arc, Bark updates itself without asking. Half a minute after launch and every four hours it looks
for a newer release, quietly, and downloads it; then **Restart to Update**, with the new version, waits at
the sidebar's foot. Click it to relaunch into the update, or leave it: the update installs when Bark quits.
**Check for Updates…** (the Bark menu or the palette) looks at once and says at the sidebar's foot how it
went: checking, downloading, up to date (with the version running), or what went wrong. A quiet check that
fails says nothing and tries again later.

## Beta updates

**Settings → About → Beta updates** lets you try new features early. Beta versions can be less reliable.
The switch starts off and applies to all profiles on this installation. Changing it checks for updates
right away in a packaged app. Turn it off to receive the next newer stable version. Bark keeps your
current version until then. An update already downloaded still installs on restart.

When enabled, Bark reads the recent public releases on GitHub without signing in. If the newest build is
a prerelease it uses that tag's feeds. Otherwise it checks stable. If discovery fails, a background check
still tries stable and a manual check reports the error. Stable users and local test feeds skip discovery.

## Update feeds

There is no update server: each release on [bark-releases](https://github.com/Makisuo/bark-releases)
carries a feed and the app, zipped, and Bark reads the latest stable release's feed
(`releases/latest/download/RELEASES.json`). Bark is for Apple Silicon only; releases before the Rune app
also carried `RELEASES-x64.json` for Intel Macs, which no newer release has. The feed is
in Squirrel.Mac's JSON format: `currentRelease` names the newest version, and the release of that version
names its zip (`scripts/pack-rune.sh` writes it, with `apps/shell/scripts/update-feed.ts`).

`apps/shell/src/macos/Updater.ts` downloads the zip when its version is newer than the running one, into
`~/Library/Caches/dev.bark.browser/Updates`, unpacks it with `ditto`, and installs it only if:

- its code signature is valid, deep and strict, and meets the running app's designated requirement
  (`codesign -R`): Bark's identifier, `dev.bark.browser`, signed with the same team's Developer ID. An app
  signed ad hoc, or not at all, has no such requirement and cannot update.
- its `CFBundleShortVersionString` is the version the feed promised.
- the zip came over HTTPS (or, with a local feed, from this machine).

Installing waits for Bark's processes to exit, copies the new app beside the old one, swaps them with two
renames (putting the old one back if the second fails) and, for **Restart to Update**, opens the new one.
Only a packaged Bark updates, and only from where it can replace itself: run from the disk image (or where
macOS runs a downloaded app it has not moved), it says to move Bark to Applications, and in a folder it
cannot write to, it says so.

`BARK_UPDATE_URL` points Bark at a feed on this machine instead, to try an update
(`http://127.0.0.1:8000/RELEASES.json`); any other address is ignored. `BARK_UPDATES=0` turns updates off.

### From the Electron Bark

The Electron Bark (0.1.34 and earlier) reads the same `RELEASES.json`, and Squirrel.Mac's signature check
passes for the Rune app, which has the same identifier and team. So the first Rune release updates every
Electron install into the Rune app, in place. The Rune app keeps its profile in the same folder,
`~/Library/Application Support/Bark`, and reads the JSON files the Electron app wrote there with the same
shell code: the sidebar, profiles, themes, layout, boosts, history, the archive, closed tabs, downloads, live
folders and site permissions carry over.

**Sign-ins carry over too.** The Electron Bark kept each profile's cookies in a Chromium session in the same
folder: the default profile's in `Partitions/bark`, any other's in `Partitions/bark-<id>` (and the app's own
session, at the folder's top, with the default profile's). On the first launch, after the tabs are back,
the Rune app reads each of those `Cookies` databases from a copy, decrypts the cookies still good with the
key in the login keychain's "Bark Safe Storage" item (account "Bark Key", which Electron made), and sets
them in the profile of the same id, in Chromium, the browser's engine (its own cookies, under `Chromium/`,
encrypted with its own key, "Bark Chromium Safe Storage"). A Chromium page already open in such a profile
loads again, signed in. macOS asks once whether Bark may read the old item; the dialog names `security`,
the tool Bark asks with. It runs once (`electron-sign-ins.json` in the folder says how it went): when the
item is not there, macOS's question is refused, or its key opens none of the cookies, it ends with nothing
brought over and does not ask again. Cookies a site set inside another site's page (partitioned ones) are
left out, as in the Arc import. A site opened in WebKit takes its cookies from Chromium as it switches
engine, as any site's do (`EngineTrial.carryCookies`).

What sites kept in their own storage does not carry over: `Local Storage`, IndexedDB, service workers and
caches stay in the Electron sessions' folders, and a site that keeps its sign-in there rather than in a
cookie asks again. They would have to be in Chromium's profile folder before Chromium opens it, which it
does as the first tabs come back. The Electron Bark's files (`Cookies`, `Local Storage`, `Partitions`,
caches, `Extensions`) are neither changed nor removed. While an Electron Bark still runs on the folder (its
`SingletonLock` names a live Electron process), the Rune app refuses to open it and says why, rather than
both writing the same files.
