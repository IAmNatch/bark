# Releasing

Bark ships as one Mac app, `Bark.app`, for Apple Silicon and Intel, signed with the Developer ID of team
`S6GNBR7Z39`, notarized, and published on [bark-releases](https://github.com/Makisuo/bark-releases/releases)
with the update feeds Bark reads ([Updates](updates.md)). `release-repo/` holds that repo's README, license
and security policy.

## Cutting a release

```sh
BARK_RELEASE_NOTES_FILE=notes.md scripts/release.sh 0.2.0          # stable
BARK_RELEASE_NOTES_FILE=notes.md scripts/release.sh 0.2.0 --beta   # beta, a prerelease
```

`scripts/release.sh` checks the version is newer than every published release, stable and beta alike (one
sequence for both channels), then starts the Release workflow (`.github/workflows/release.yaml`) on `main`.
The workflow bumps `apps/shell/package.json` and tags the version (a stable release also pushes the bump to
`main`, which the website reads), packs, signs and notarizes the app for both arches on macOS runners, and
publishes the release with every file only once both builds are there:

| File                                     | What it is                                                      |
| ---------------------------------------- | --------------------------------------------------------------- |
| `Bark-<version>-arm64.dmg`, `…-x64.dmg`  | the notarized installer                                         |
| `Bark-mac-arm64.dmg`, `Bark-mac-x64.dmg` | the same, under names `releases/latest/download/` always serves |
| `Bark-<version>-arm64.zip`, `…-x64.zip`  | the notarized app, stapled, which updates download              |
| `RELEASES.json`, `RELEASES-x64.json`     | the update feed for each arch                                   |
| `SHA256SUMS`                             | every file's SHA-256                                            |

Deploy barkbrowser.com after a stable release (`bun run deploy` in `apps/web`): its downloads link there.

The workflow needs these repository secrets: `MAC_CERTIFICATE_P12` and `MAC_CERTIFICATE_PASSWORD` (the
Developer ID Application certificate with its key, exported as .p12 and base64-encoded), `ASC_KEY_P8`,
`ASC_KEY_ID` and `ASC_ISSUER_ID` (an App Store Connect API key, for notarizing) and `BARK_RELEASES_TOKEN`
(a token that can write releases on bark-releases).

## Packing on a Mac

```sh
scripts/release.sh 0.2.0 --dry-run [--arch x64]   # at a given version, signed, not notarized
scripts/pack-rune.sh [--arch arm64|x64] [--dry-run] # at apps/shell/package.json's version
```

Both leave in `release/` the installer, the update zip, the feed, and the app itself
(`Bark-<version>-<arch>.app`) to try. `--dry-run` signs everything with the keychain's Developer ID
Application identity (or `BARK_SIGN_IDENTITY`) and notarizes nothing. Without it the script notarizes with
`ASC_KEY_PATH`, `ASC_KEY_ID` and `ASC_ISSUER_ID` when they name an API key, and with the `asc` tool's saved
sign-in otherwise. It needs Xcode 26 or later (the icon is an Icon Composer document), Rust (with
`x86_64-apple-darwin` for `--arch x64`), Bun and Google Chrome (which renders the installer's background).

Try a packed app with a profile of its own, so it neither takes nor changes the one in Application Support,
and quit any installed Bark first (both are `dev.bark.browser` to macOS):

```sh
BARK_PROFILE_DIR=$(mktemp -d) release/Bark-0.2.0-arm64.app/Contents/MacOS/Bark
```

## What is in Bark.app

```
Contents/
  Info.plist                    dev.bark.browser; http and https links; HTML and XHTML files (Viewer);
                                what macOS says when a page asks for the camera, microphone or location
  MacOS/Bark                    the launcher (apps/shell/native/launcher.swift)
  MacOS/bark-node               Node 24, from nodejs.org, checked against its SHASUMS256
  MacOS/bark-rune               the native window (apps/ui/native/rune)
  Frameworks/libBarkWebKit.dylib  its Swift half
  Resources/app/main.js         the shell, with its helpers, the intro's sound and grain beside it
  Resources/bark                the command line tool (apps/cli), which Install Command Line Tool… links
  Resources/dock-icons/         the app icons' pictures for the Dock
  Resources/Assets.car, Bark.icns  the icon, for macOS 26 and for older macOS
```

Bark is two processes: the shell, in the Node the app carries, and the native window it starts and keeps
up, starting it again if it crashes. The launcher is what macOS opens. It takes the link or file that
opened Bark, which macOS sends only to the process it launched, hands it to the shell
(`BARK_LAUNCH_LINKS`) and leaves once the window's process is up. The shell knows it runs from an app when
it is `Bark.app/Contents/Resources/app/main.js`, and then reads the version `scripts/rune.ts` baked in,
reports usage when the person agreed to, keeps its profile in `~/Library/Application Support/Bark` and
updates itself.

Everything is signed inside out with the hardened runtime and a timestamp. `bark-rune` and the app carry
`apps/shell/macos/Bark.entitlements`: the camera, the microphone and the location, which pages ask for.
`bark-node` carries only `allow-jit`, which V8 needs (`apps/shell/macos/node.entitlements`), and `bark`
Bun's JIT entitlements (`apps/cli/entitlements.plist`). Pages run in WebKit's own processes, which need
nothing of the app. The Rune app keeps no passkeys of its own (WebKit's are Safari's, and USB security keys
go through `bark-security-key`), so it needs no keychain group, and with it no provisioning profile;
`apps/shell/macos/Bark.provisionprofile` is what one would embed if that changes.
