/**
 * Chromium as an engine of a portable host (`docs/rune-chromium.md`): its pages are on the native
 * process's line, where every line of theirs carries the engine's tag (`apps/shell/native/chromium`), and
 * everything the shell sends them carries the tag and the folder Chromium keeps its data in (`fields`).
 * It knows nothing of the other engines a platform has.
 */
import { Option, Schema } from "effect"
import { homedir } from "node:os"
import { join } from "node:path"
import { installMedia } from "../media-page.ts"
import type { NativeEngine } from "../portable/native.ts"
import type { EngineHooks } from "../portable/platform.ts"
import { chromiumExtensions } from "./extensions.ts"

/** Where Chromium keeps its profiles' data, in the browser's folder. */
const chromiumRoot = (root: string) => join(root, "Chromium")

/**
 * The Chrome version the Chrome Web Store is told when Bark downloads an extension, which is the one the
 * `cef` crate's framework is (`native/chromium/Cargo.toml`): the store sends the newest version that runs
 * on it.
 */
const CHROME_VERSION = "158.0.8127.108"

/**
 * The script the next page made runs before each document's own, beside the media player's: a popup's
 * (`createView` below). A page is made at once as its view is, so nothing else is made meanwhile.
 */
let nextScript: string | undefined

/** What each profile does with a tab an extension opened (`ExtensionTab` in `extensions.rs`). */
const openers = new Map<string, (url: string) => void>()

const ExtensionTab = Schema.TaggedStruct("ExtensionTab", {
	profile: Schema.String,
	url: Schema.String,
})
const decodeExtensionTab = Schema.decodeUnknownOption(Schema.fromJsonString(ExtensionTab))

/** The user data folders of the browsers whose native messaging hosts Bark's Chromium takes, on macOS. */
const OTHER_BROWSERS = [
	"Google/Chrome",
	"Chromium",
	"Arc/User Data",
	"BraveSoftware/Brave-Browser",
	"Microsoft Edge",
]

/**
 * What Chromium is as an engine of a portable host: no Widevine module (CEF's minimal build has none),
 * and Chrome's extensions, run by Chrome's own extension system in each profile (`extensions.ts`).
 */
const chromiumHooks: EngineHooks = {
	widevine: "Unsupported",
	extensions: ({ options, handlers, root, request, createView, runFork }) => {
		openers.set(options.profile, (url) => {
			handlers.createTab(url, true)
		})
		return chromiumExtensions({
			profile: options.profile,
			folder: options.extensionsPath ?? join(root, "Extensions"),
			borrowed: options.borrowedExtensionsPath,
			preinstall: options.preinstall,
			request,
			createView: (script) => {
				nextScript = script
				try {
					return createView()
				} finally {
					nextScript = undefined
				}
			},
			nativeHosts: {
				// Chrome's own place for them in its user data folder, which is Bark's Chromium folder.
				folder: join(chromiumRoot(root), "NativeMessagingHosts"),
				from: OTHER_BROWSERS.map((folder) =>
					join(homedir(), "Library", "Application Support", folder, "NativeMessagingHosts"),
				),
			},
			approveInstall: handlers.approveInstall,
			chromeVersion: CHROME_VERSION,
			locale: Intl.DateTimeFormat().resolvedOptions().locale,
			runFork,
		})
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
		create: () => ({
			mediaScript: nextScript === undefined ? mediaScript : `${nextScript}\n${mediaScript}`,
		}),
		// A tab an extension opened, which opens as a tab of Bark's in its profile.
		extra: (line) =>
			Option.match(decodeExtensionTab(line), {
				onNone: () => false,
				onSome: ({ profile, url }) => {
					openers.get(profile)?.(url)
					return true
				},
			}),
	}),
}
