/**
 * What WebKit is as an engine of a portable host (`EngineHooks` in `portable/platform.ts`): how it names
 * a profile's store, what its pages do that a portable host's otherwise lack, and that it plays protected
 * media through FairPlay rather than Widevine.
 */
import type { HostFeature } from "@bark/protocol"
import { createHash } from "node:crypto"
import type { EngineHooks } from "../portable/platform.ts"

/**
 * The native website data store a profile keeps on disk: a UUID, as WebKit names its stores, the same each
 * launch for the profile in this browser's folder, and different in another's (a development profile).
 */
export const storeIdOf = (root: string, profile: string) => {
	const hex = createHash("sha256").update(`${root}\0${profile}`).digest("hex")
	// Version 4 and the RFC 4122 variant, so it parses as any other UUID.
	const variant = ((Number.parseInt(hex[16] ?? "0", 16) & 0x3) | 0x8).toString(16)
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * What the native host's WebKit pages do of what a portable host otherwise lacks (`PageEngine.swift`):
 * WebKit's inspector, `view-source:` pages, the site's camera, microphone and location asked of the
 * browser, and WebKit's Picture in Picture.
 */
export const WEBKIT_FEATURES: ReadonlyArray<HostFeature> = [
	"DevTools",
	"ViewSource",
	"SitePermissions",
	"PictureInPicture",
]

/** WebKit's hooks: its own store names, and no Widevine (FairPlay needs no module of its own). */
export const webKitEngine: EngineHooks = {
	storeIdOf,
	widevine: "Unsupported",
}
