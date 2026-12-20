/**
 * What the page offers for macOS (Apple Silicon), under the name the releases publish it as
 * (`scripts/pack-rune.sh`), or the stable name without the version (`ASSET_NAMES` in `release.ts`).
 */
import { Match } from "effect"
import { type AssetNames, RELEASES_URL, VERSION } from "./release.ts"

interface Download {
	readonly label: string
	readonly href: string
}

interface Downloads {
	/** What the big button downloads. */
	readonly primary: Download
	/** How to install it, a sentence. */
	readonly install: string
	/** What it runs on. */
	readonly requirements: string
}

/**
 * The link to a release's file, named as the packaging names it (`Bark-<version>-<rest>`) in this
 * version's release, or by its `stable` name, which the Release workflow gives the installer, in whichever
 * release is latest.
 */
const assetUrl = (names: AssetNames, rest: string, stable: string): string =>
	Match.value(names).pipe(
		Match.when("Stable", () => `${RELEASES_URL}/latest/download/${stable}`),
		Match.when("Versioned", () => `${RELEASES_URL}/download/v${VERSION}/Bark-${VERSION}-${rest}`),
		Match.exhaustive,
	)

/** The download for Mac (Apple Silicon only). */
export const macDownloads = (names: AssetNames): Downloads => ({
	primary: {
		label: "Disk image for Apple silicon",
		href: assetUrl(names, "arm64.dmg", "Bark-mac-arm64.dmg"),
	},
	install: "Open the disk image, drag Bark to Applications. It keeps itself up to date after that.",
	requirements: "Apple silicon · macOS 13 or later",
})
