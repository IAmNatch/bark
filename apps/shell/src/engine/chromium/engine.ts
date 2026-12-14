/**
 * Chromium as an engine of the Rune host (`docs/rune-chromium.md`): its pages are on the native process's
 * line beside WebKit's, where every line of theirs names the engine (`apps/shell/native/chromium`), and the
 * shell stamps everything it sends them with the tag and the folder Chromium keeps its data in.
 */
import { join } from "node:path"
import { installMedia } from "../media-page.ts"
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
 * The sidebar's media player in the page (`media-page.ts`), told through the binding Chromium gives the
 * page's world (`Runtime.addBinding`), with the binding taken before the page's own scripts run.
 */
const mediaScript = `(() => { const send = window.__barkMedia; (${installMedia.toString()})()((channel, payload) => send(JSON.stringify({ channel, payload }))) })()`

/**
 * Chromium's pages: its DevTools, the site's camera, microphone and location asked of the browser, Picture
 * in Picture, and `view-source:` pages, which Chromium shows itself. It keeps nothing of a page that
 * closes, and agent control does not drive it.
 */
export const chromium: NativeEngine = {
	name: "Chromium",
	isolatedWorlds: true,
	keepsPages: false,
	hooks: chromiumHooks,
	features: ["DevTools", "SitePermissions", "PictureInPicture", "ViewSource"],
	// Every page runs the media player's script (`bark-chromium` installs it as it makes the page).
	connect: () => ({ create: () => ({ mediaScript }) }),
}

/** Chromium beside another engine on the native process's line, told apart by `CHROMIUM_TAG`. */
export const taggedChromium: TaggedEngine = { tag: CHROMIUM_TAG, engine: chromium }
