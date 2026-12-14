/**
 * Chromium as an engine of the Rune host (`docs/rune-chromium.md`): its pages are on the native process's
 * line beside WebKit's, where every line of theirs names the engine (`apps/shell/native/chromium`), and the
 * shell stamps everything it sends them with the tag and the folder Chromium keeps its data in.
 */
import { join } from "node:path"
import type { NativeEngine, TaggedEngine } from "../portable/native.ts"
import type { EngineHooks } from "../portable/platform.ts"

/** What every Chromium line names, and every command and request sent to Chromium. */
export const CHROMIUM_TAG = "chromium"

/** Where Chromium keeps its profiles' data, in the browser's folder. */
export const chromiumRoot = (root: string) => join(root, "Chromium")

/**
 * What Chromium is as an engine of a portable host: no Widevine module (CEF's minimal build has none),
 * and the framework the native process loads, for diagnostics.
 */
const chromiumHooks: EngineHooks = { widevine: "Unsupported" }

/**
 * Chromium's pages: its DevTools, the site's camera, microphone and location asked of the browser, and
 * Picture in Picture. It keeps nothing of a page that closes, and agent control does not drive it.
 */
export const chromium: NativeEngine = {
	name: "Chromium",
	isolatedWorlds: true,
	keepsPages: false,
	hooks: chromiumHooks,
	features: ["DevTools", "SitePermissions", "PictureInPicture"],
}

/** Chromium beside another engine on the native process's line, told apart by `CHROMIUM_TAG`. */
export const taggedChromium: TaggedEngine = { tag: CHROMIUM_TAG, engine: chromium }
