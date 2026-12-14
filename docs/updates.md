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
carries a feed and the app, zipped, for each arch, and Bark reads the latest stable release's feed for its
own (`releases/latest/download/RELEASES.json` on Apple Silicon, `RELEASES-x64.json` on Intel). The feed is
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
folders and site permissions carry over. What Chromium kept beside them (`Cookies`, `Local Storage`,
`Partitions`, caches, `Extensions`) is neither read nor removed. **Sites are signed out after the update**:
WebKit keeps its own cookies and site data, and cannot read Chromium's. While an Electron Bark still runs on
the folder (its `SingletonLock` names a live Electron process), the Rune app refuses to open it and says
why, rather than both writing the same files.
