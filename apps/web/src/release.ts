/**
 * The release the page offers, and where Bark's public releases are. Each platform's files are named in
 * `downloads.ts`.
 *
 * Versioned installer names use the shell version. The website links to the stable installer and shows
 * the latest published stable version from releases.json so a failed tag never creates a broken link.
 */
import shell from "@bark/shell/package.json" with { type: "json" }

export const VERSION = shell.version

export const RELEASES_REPO = "Makisuo/bark-releases"
const RELEASES_REPO_URL = `https://github.com/${RELEASES_REPO}`

export const RELEASES_PATH = "releases"
export const releasePath = (version: string) => `${RELEASES_PATH}/${version}`

/** Every release, each with what changed in it: the changelog. */
export const RELEASES_URL = `${RELEASES_REPO_URL}/releases`

/** Where to report a problem or ask a question, in public. */
export const ISSUES_URL = `${RELEASES_REPO_URL}/issues`

/** The names a release's files go by: with the version in them, or without. */
export type AssetNames = "Versioned" | "Stable"

/**
 * Which names the download links use. `Versioned` until the Release workflow uploads each file a second
 * time without its version (`Bark-mac-arm64.dmg`, `Bark-windows-x64.exe`…; see docs/releasing.md),
 * from the first release the current Release workflow publishes, then `Stable`, which links to whichever
 * release is latest.
 */
export const ASSET_NAMES: AssetNames = "Stable"

/** Where the page lives, which its head names as canonical and the picture shared with a link is under. */
export const SITE_URL = "https://barkbrowser.com/"

/** The privacy policy, as `@bark/protocol`'s `PRIVACY_URL` names it for the app. */
export const PRIVACY_PATH = "privacy"
