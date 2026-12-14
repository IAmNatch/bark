import { Context, Effect, Layer } from "effect"
import { isAbsolute } from "node:path"
import { createInterface } from "node:readline"
import type { Readable } from "node:stream"
import { pathToFileURL } from "node:url"
import { isWebLink } from "./link-sites.ts"

/** The links from outside, kept until the browser takes them, then handed to it as they come. */
export interface LinkInbox {
	/** Gives every link that came so far to `handle`, and each one after it. */
	readonly take: (handle: (url: string) => void) => void
}

/** The links from outside, for the browser. */
export class IncomingLinks extends Context.Service<IncomingLinks, LinkInbox>()("bark/IncomingLinks") {
	static readonly layer = (inbox: LinkInbox) => Layer.effect(this, Effect.succeed(inbox))
}

/**
 * An inbox a host fills as links arrive (`deliver`), which may be before the browser exists: macOS sends
 * the link that launched the app as it finishes launching. They wait until the browser takes them.
 */
export const linkInbox = (): LinkInbox & { readonly deliver: (url: string) => void } => {
	const waiting: Array<string> = []
	let handler: ((url: string) => void) | null = null
	return {
		deliver: (url) => {
			if (handler === null) waiting.push(url)
			else handler(url)
		},
		take: (handle) => {
			handler = handle
			for (const url of waiting.splice(0)) handle(url)
		},
	}
}

/**
 * The link another app handed a native host, from the line it says so with: `open-url` and an address,
 * when Bark is the default browser (only a web link is taken), or `open-file` and a path, a web page on
 * disk the system opens with the browser. `undefined` for any other line, or a link that is neither.
 */
export const linkFromOtherApp = (line: string): string | undefined => {
	if (line.startsWith("open-url ")) {
		const url = line.slice("open-url ".length)
		return isWebLink(url) ? url : undefined
	}
	if (line.startsWith("open-file ")) {
		const path = line.slice("open-file ".length)
		return isAbsolute(path) ? pathToFileURL(path).href : undefined
	}
	return undefined
}

/**
 * Hands on each link `input` gives, one `open-url` or `open-file` line each as `linkFromOtherApp` reads
 * them, until it ends: the app's launcher's, which heard them after the shell had started
 * (`native/launcher.swift`).
 */
export const followLaunchLinks = (input: Readable, deliver: (url: string) => void) =>
	createInterface({ input }).on("line", (line) => {
		const link = linkFromOtherApp(line)
		if (link !== undefined) deliver(link)
	})
