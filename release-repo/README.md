<!--
	The README of the public releases repo, Makisuo/bark-releases. Kept in Bark's own repo, under
	release-repo/, with the rest of that repo's files; copy them over when they change.
-->

# Bark

Bark is a web browser in the spirit of Arc, built on Chromium: your tabs in a sidebar, sorted into
Favorites, Pinned and Today, with folders, Split View, Peek, profiles, boosts, themes and Chrome extensions
from the Chrome Web Store. It can import your spaces, tabs and sign-ins from Arc, and it has a command line
tool and MCP server, `bark`, that lets AI agents browse in tabs of their own while you watch.

This repository holds Bark's releases: the installers, the files Bark updates itself from, and the place to
report bugs and ask for features. Bark's source code is at
[github.com/Makisuo/bark](https://github.com/Makisuo/bark), under the MIT License.

Website: [barkbrowser.com](https://barkbrowser.com)

## Download

These links always reach the latest release. Every release, with its notes and older versions, is under
[Releases](https://github.com/Makisuo/bark-releases/releases).

| Platform                     | Download                                                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| macOS, Apple Silicon (M1 on) | [Bark-mac-arm64.dmg](https://github.com/Makisuo/bark-releases/releases/latest/download/Bark-mac-arm64.dmg) |

- **macOS:** open the disk image and drag Bark to Applications. Bark is signed and notarized by Apple.

Once installed, Bark updates itself: it checks for a new version in the background, downloads it, and
installs it the next time you restart Bark (or at once, from **Restart to Update** at the foot of the
sidebar).

Bark is now a native macOS app for Apple Silicon. The last Electron build for Windows, Linux and Intel Macs
is [v0.1.32](https://github.com/Makisuo/bark-releases/releases/tag/v0.1.32).

### Checking a download

Every release lists the SHA-256 of each of its files in `SHA256SUMS`. To check a download, put it in the
same folder as `SHA256SUMS` and run:

```sh
shasum -a 256 --check --ignore-missing SHA256SUMS
```

## System requirements

- **macOS** 13 (Ventura) or later, on Apple Silicon. There is no Intel Mac app.

## Reporting a bug or asking for a feature

[Open an issue](https://github.com/Makisuo/bark-releases/issues/new/choose) and pick a template. For a bug,
say which version of Bark you run (Settings ▸ About), on which system, and what you did before it went
wrong. Search the open issues first: someone may have reported it already, and a 👍 on theirs helps too.

**Found a security problem?** Please don't open an issue. Report it privately, as
[SECURITY.md](SECURITY.md) explains.

## Usage data

Bark can send anonymous usage data: which features are used, how the browser is set up at launch (counts of
tabs, profiles and extensions, never which), and its own errors, with every path, address and name scrubbed
from them before they leave. It never sends the pages you visit, what you type or anything that identifies
you; each install is known only by a random id. Bark asks before it shares any, on its first launch, and
Settings ▸ Privacy ▸ Share anonymous usage turns it off. With sharing off, Bark still sends one anonymous
daily count under a fresh random id made for that event alone, so nothing ties one day to the next (setting
`BARK_TELEMETRY=0` turns even that off).
[barkbrowser.com/privacy](https://barkbrowser.com/privacy) says exactly what is sent, where to, and why.

## Licenses

Bark is open source under the [MIT License](LICENSE.md). It includes Chromium and other
open-source software, whose licenses come with the app.
