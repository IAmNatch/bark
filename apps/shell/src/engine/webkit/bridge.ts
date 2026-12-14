import { readFileSync } from "node:fs"
import { Option, Schema } from "effect"
import { securityKeyDevice, securityKeys, securityKeysAvailable } from "../webauthn/host.ts"
import { installSecurityKeys } from "../webauthn/page.ts"
import { installMedia } from "./media-page.ts"
import type { NativeEngine } from "../portable/native.ts"
import { webKitDevTools } from "./devtools.ts"
import { certificateError, netError } from "./errors.ts"

const keyRequest = Schema.TaggedStruct("SecurityKey", {
	id: Schema.Int,
	serial: Schema.Int,
	origin: Schema.String,
	request: Schema.String,
})
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(keyRequest))
const keyScript = `(${installSecurityKeys.toString()})()(request => window.webkit.messageHandlers.securityKey.postMessage(request))`
/** The page's own handle on its handler, taken before the page's scripts can replace `window.webkit`. */
const mediaScript = `(() => { const handler = window.webkit.messageHandlers.barkMedia; (${installMedia.toString()})()((channel, payload) => handler.postMessage({ channel, payload })) })()`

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

/** Only this adapter knows what WebKit implements and how it reports native failures. */
export const webKit: NativeEngine = {
	name: "WebKit",
	isolatedWorlds: true,
	keepsPages: true,
	runtimeVersions: runtimeVersions(),
	features: ["DevTools", "ViewSource", "SitePermissions", "PictureInPicture"],
	drive: webKitDevTools,
	connect(write) {
		const device = securityKeyDevice()
		const readers = new Map<number, ReturnType<typeof securityKeys>>()
		return {
			create(id): Readonly<Record<string, string>> {
				if (!securityKeysAvailable) return { mediaScript }
				readers.set(id, securityKeys(device))
				return { keyScript, mediaScript }
			},
			dispose(id) {
				readers.get(id)?.cancel()
				readers.delete(id)
			},
			close() {
				for (const reader of readers.values()) reader.cancel()
				readers.clear()
			},
			extra(line) {
				const event = decode(line)
				if (Option.isNone(event)) return false
				const { id, serial, origin, request } = event.value
				const reader = readers.get(id)
				if (reader)
					void reader.request(origin, request).then((value) => {
						if (readers.get(id) === reader)
							write(JSON.stringify({ op: "securityKey", id, serial, value }))
					})
				return true
			},
			translate(event) {
				if (event._tag === "Start" || event._tag === "Commit" || event._tag === "Crash")
					readers.get(event.id)?.cancel()
				if (event._tag === "Failed") {
					const { code, message } = netError(event.message, event.domain, event.code)
					return { _tag: "Failed", id: event.id, message, code }
				}
				if (event._tag === "Certificate") {
					const { code, ...asked } = event
					return { ...asked, error: certificateError(code) }
				}
				return event
			},
		}
	},
}
