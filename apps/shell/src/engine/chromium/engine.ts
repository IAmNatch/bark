/**
 * Chromium as an engine of a portable host (`docs/rune-chromium.md`): its pages are on the native
 * process's line, where every line of theirs carries the engine's tag (`apps/shell/native/chromium`), and
 * everything the shell sends them carries the tag and the folder Chromium keeps its data in (`fields`).
 * It knows nothing of the other engines a platform has.
 */
import type { EngineCapabilities } from "@bark/engine"
import { Option, Schema } from "effect"
import { join } from "node:path"
import { installMedia } from "../media-page.ts"
import type { NativeEngine } from "../portable/native.ts"
import type { EngineHooks } from "../portable/platform.ts"

/** Where Chromium keeps its profiles' data, in the browser's folder. */
const chromiumRoot = (root: string) => join(root, "Chromium")

/**
 * Where Widevine is, as `bark-chromium` last said (`widevine` there): Chromium's component updater
 * fetches its CDM, and nothing else, the first time Chromium starts, and updates it after. Until Chromium
 * has said, it is on its way.
 */
let widevine: EngineCapabilities["widevine"] = "Pending"

/** BOUNDARY: a line of Chromium's that is no page's event, which may say where Widevine is. */
const decodeWidevine = Schema.decodeUnknownOption(
	Schema.fromJsonString(
		Schema.TaggedStruct("Widevine", { state: Schema.Literals(["Unsupported", "Pending", "Ready"]) }),
	),
)

/** What Chromium is as an engine of a portable host: whether it plays Widevine's protected media now. */
const chromiumHooks: EngineHooks = {
	get widevine() {
		return widevine
	},
}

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
export const chromium: NativeEngine<"Chromium"> = {
	name: "Chromium",
	isolatedWorlds: true,
	keepsPages: false,
	hooks: chromiumHooks,
	features: ["DevTools", "SitePermissions", "PictureInPicture", "ViewSource"],
	// Every command and request names the folder Chromium keeps its data in (`bark-chromium`).
	fields: (root) => ({ root: chromiumRoot(root) }),
	// Every page runs the media player's script (`bark-chromium` installs it as it makes the page).
	connect: () => ({
		create: () => ({ mediaScript }),
		extra: (line) => {
			const said = decodeWidevine(line)
			if (Option.isSome(said)) widevine = said.value.state
			return Option.isSome(said)
		},
	}),
}
