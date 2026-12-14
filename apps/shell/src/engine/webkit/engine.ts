/**
 * What WebKit is as an engine of a portable host (`EngineHooks` in `portable/platform.ts`): how it names
 * a profile's store, what its pages do that a portable host's otherwise lack, and that it plays protected
 * media through FairPlay rather than Widevine.
 */
import type { PageTransportDefinition } from "../portable/transport.ts"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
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
export const WEBKIT_FEATURES: PageTransportDefinition["features"] = [
	"DevTools",
	"ViewSource",
	"SitePermissions",
	"PictureInPicture",
]

/** The system's WebKit, whose version is the engine's: pages are drawn by the one macOS carries. */
const WEBKIT_INFO = "/System/Library/Frameworks/WebKit.framework/Versions/A/Resources/Info.plist"

/** The build of WebKit an `Info.plist` names (`CFBundleVersion`), or none when it names none. */
export const webKitBuild = (plist: string): string | undefined =>
	/<key>CFBundleVersion<\/key>\s*<string>([^<]{1,64})<\/string>/.exec(plist)?.[1]

/** What the pages and the shell run on, for diagnostics: the system's WebKit, where it can be read, and Node. */
const runtimeVersions = (): Readonly<Record<string, string>> => {
	let webkit: string | undefined
	try {
		webkit = webKitBuild(readFileSync(WEBKIT_INFO, "utf8"))
	} catch {
		// Off macOS, or a system that keeps it elsewhere: the version is not known.
	}
	return { ...(webkit !== undefined && { webkit }), node: process.versions.node }
}

/**
 * WebKit's hooks: its own store names, the system's WebKit and Node for diagnostics, and no Widevine
 * (FairPlay needs no module of its own).
 */
export const webKitEngine: EngineHooks = {
	storeIdOf,
	widevine: "Unsupported",
	runtimeVersions: runtimeVersions(),
}
