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

Electron's `autoUpdater` (Squirrel.Mac, `apps/shell/src/electron-updater.ts`) reads a static feed, so there is
no server: each release on [bark-releases](https://github.com/Makisuo/bark-releases) carries a feed in
Squirrel's JSON format and the app zipped, for each arch, and by default Bark reads the latest stable release's feed for its own
(`releases/latest/download/RELEASES.json` on Apple Silicon, `RELEASES-x64.json` on Intel). Windows and Linux
read electron-updater's `latest*.yml` from the same folder. Squirrel installs a zip only if its code signature matches the
running app's. Only a packaged Bark updates, and only from where it can replace itself: run from the disk
image (or where macOS runs a downloaded app it has not moved), it says to move Bark to Applications.
