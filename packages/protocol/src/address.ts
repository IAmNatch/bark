/**
 * What the address field makes of what is typed or pasted in it: an address to open, or a search with the
 * search engine chosen in Settings ▸ General. The palette, the shell and agents' `open` all go through
 * `resolveInput`, so what a person types can never run script or draw a page out of the address itself.
 */
import { Schema } from "effect"

/**
 * Where a search goes. Each preset is a template with `%s` where the query goes, as a `Custom` engine's
 * is: Kagi needs its account signed in, the rest work without one.
 */
export const SearchEngine = Schema.TaggedUnion({
	Google: {},
	DuckDuckGo: {},
	Bing: {},
	Brave: {},
	Kagi: {},
	Ecosia: {},
	Perplexity: {},
	/** A search of the user's own: an http or https URL with `%s` where the query goes. */
	Custom: { template: Schema.String },
})
export type SearchEngine = typeof SearchEngine.Type
export type SearchEngineName = SearchEngine["_tag"]

/** Until another is chosen, as in Chrome and Arc. */
export const DEFAULT_SEARCH_ENGINE: SearchEngine = SearchEngine.cases.Google.make({})

/** The presets, in the order Settings lists them, each with its name as people know it. */
export const SEARCH_ENGINES: ReadonlyArray<{
	readonly name: Exclude<SearchEngineName, "Custom">
	readonly label: string
	readonly template: string
}> = [
	{ name: "Google", label: "Google", template: "https://www.google.com/search?q=%s" },
	{ name: "DuckDuckGo", label: "DuckDuckGo", template: "https://duckduckgo.com/?q=%s" },
	{ name: "Bing", label: "Bing", template: "https://www.bing.com/search?q=%s" },
	{ name: "Brave", label: "Brave Search", template: "https://search.brave.com/search?q=%s" },
	{ name: "Kagi", label: "Kagi", template: "https://kagi.com/search?q=%s" },
	{ name: "Ecosia", label: "Ecosia", template: "https://www.ecosia.org/search?q=%s" },
	{ name: "Perplexity", label: "Perplexity", template: "https://www.perplexity.ai/search?q=%s" },
]

/** An http or https URL's host, with no sign-in part (`user@`) that could make it read as another site's. */
const TEMPLATE = /^https?:\/\/([^\s/?#@]+)(?:[/?#]\S*)?$/i

/**
 * Whether `template` can be a custom search: an http or https URL, with `%s` where the query goes, after
 * its host. A template of another scheme (`javascript:`, `data:`, `file:`) would run or open what the
 * person searched for.
 */
export const isSearchTemplate = (template: string): boolean => {
	const host = TEMPLATE.exec(template.trim())?.[1]
	return host !== undefined && !host.includes("%s") && template.includes("%s")
}

const presetTemplate = (name: Exclude<SearchEngineName, "Custom">) =>
	SEARCH_ENGINES.find((each) => each.name === name)?.template ?? "https://www.google.com/search?q=%s"

/** The engine's template; a custom one that is not a search template searches Google instead. */
const templateOf = (engine: SearchEngine): string =>
	engine._tag === "Custom"
		? isSearchTemplate(engine.template)
			? engine.template.trim()
			: presetTemplate("Google")
		: presetTemplate(engine._tag)

/** The engine's name, as the palette says where it searches: a custom one by its host. */
export const searchEngineLabel = (engine: SearchEngine): string =>
	engine._tag === "Custom"
		? isSearchTemplate(engine.template)
			? (TEMPLATE.exec(engine.template.trim())?.[1]?.toLowerCase() ?? "Google")
			: "Google"
		: (SEARCH_ENGINES.find((each) => each.name === engine._tag)?.label ?? "Google")

/** Where a search for `text` goes with `engine`. */
export const searchUrl = (engine: SearchEngine, text: string): string =>
	templateOf(engine).replaceAll("%s", () => encodeURIComponent(wellFormed(text.trim())))

/** `text` with each lone surrogate, which `encodeURIComponent` throws on, as U+FFFD. */
export const wellFormed = (text: string): string =>
	text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD")

/**
 * Script in an address, which a typed or pasted one must never run: `javascript://x%0Aalert(1)` reads as
 * a URL with an authority, so it is looked for before anything else.
 */
const SCRIPT = /^(javascript|vbscript):/i

/** `https://…`, `chrome-extension://…`, or a scheme with no authority (`about:`, `data:`, `mailto:`). */
const SCHEME = /^([a-z][a-z0-9+.-]*:\/\/|(about|data|mailto|blob|view-source):)/i
/** An address with an authority but no host in it (`https://`, `http:///x`): `file:///` alone may have none. */
const NO_HOST = /^(?!file:)[a-z][a-z0-9+.-]*:\/\/([/?#]|$)/i
/**
 * A host with a port, and a path, query or fragment, or not: labels in any script (`münchen.de`, `例え.jp`),
 * a bracketed IPv6 address (`[::1]`), or a single name whose port says it is one (`macbook:3000`, and not
 * `John3:16`, `error:404` or `tel:5550100`).
 */
const HOST_LIKE =
	/^(localhost|[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+|\[[\da-f]*:[\da-f]*:[\da-f:.]*\]|(?!(?:https?|tel|sms):)[a-z][a-z\d-]*(?=:(?:80|\d{4,5})(?:[/?#]|$)))(?::(\d+))?(?:[/?#].*)?$/iu
/**
 * The names reached over `http://` when the scheme is left out, as in Chrome: a single name, IPv6 and the
 * endings kept for this computer and the local network, for which no public certificate is given. A name that
 * starts with an IP address (`192.168.0.1.nip.io`) leads to it, and is reached as it is.
 */
const LOCAL_NAME = /^[^.]+$|^\[|^(?:\d{1,3}\.){4}|\.(localhost|local|lan|test|internal|home\.arpa)$/i
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/
const MAX_PORT = 65_535
/**
 * What no domain ends in, so a name or a number with a dot is searched for: digits (`3.14`, `v1.2`), and the
 * files people look up that are no top-level domain (`node.js`, `package.json`). Those that are one, such as
 * `.rs`, `.md` and `.zip`, stay addresses.
 */
const NO_DOMAIN =
	/\.(\d+|[cm]?js|jsx|ts|tsx|json|vue|css|scss|html?|xml|ya?ml|toml|lock|ini|env|sql|lua|rb|php|kt|swift|cpp|txt|log|csv|pdf|docx?|xlsx?|pptx?|png|jpe?g|gif|svg|webp|mp[34]|wav|exe|dmg|pkg|jar|dll)$/i

/**
 * The types a typed or pasted `data:` URL may open as: pictures, sound, video, plain text and PDFs. A
 * page (`text/html`, XHTML, SVG, XML) is never drawn from the address itself, since a link to one pasted
 * from a message would show any page, a bank's sign-in say, with an address that says nothing of where it
 * came from. Chromium already refuses pages that open them.
 */
const SAFE_DATA =
	/^(image\/(?!svg)[\w.+-]+|audio\/[\w.+-]+|video\/[\w.+-]+|text\/plain|application\/pdf|application\/json)$/

/** A `data:` URL's media type, lowercased: `text/plain` when it names none, as the URL standard reads it. */
const dataTypeOf = (url: string) => {
	const header = url.slice("data:".length).split(",", 1)[0] ?? ""
	const type = (header.split(";", 1)[0] ?? "").trim().toLowerCase()
	return type === "" ? "text/plain" : type
}

/**
 * The text as the URL parser reads it: without the spaces and control characters at either end, and
 * without the tabs and line breaks it drops anywhere, so `java\nscript:` is caught as `javascript:` is.
 */
// oxlint-disable-next-line eslint/no-control-regex -- WHATWG URL trimming strips C0 controls (U+0000..U+0020).
const parsedText = (text: string) => text.replace(/^[\u0000- ]+|[\u0000- ]+$/g, "").replace(/[\t\n\r]/g, "")

/** Where a bare host leads (`example.com/a`, `localhost:3000`), or `null` for text that is none. */
const hostAddress = (text: string): string | null => {
	const [, host, port] = (text.includes(" ") ? null : HOST_LIKE.exec(text)) ?? []
	if (host === undefined || Number(port ?? 0) > MAX_PORT) return null
	const ip = IPV4.test(host) && host.split(".").every((part) => Number(part) <= 255)
	if (!ip && NO_DOMAIN.test(host)) return null
	return `${ip || LOCAL_NAME.test(host) ? "http" : "https"}://${text}`
}

/**
 * Turns what the user typed in the address field into a URL: a URL as is, a bare host gets `https://`
 * (`http://` for IP addresses and `LOCAL_NAME`s), and anything else is a search with `engine`. Typed or
 * pasted script (`javascript:`) and pages written into a `data:` URL are searched for instead, as text.
 */
export const resolveInput = (input: string, engine: SearchEngine): string => {
	const text = input.trim()
	if (text === "") return "about:blank"
	const url = parsedText(text)
	if (SCRIPT.test(url)) return searchUrl(engine, text)
	// A scheme with nothing a URL can be made of after it (`https://`) is text to search for.
	if (SCHEME.test(url) && !url.includes(" ") && !NO_HOST.test(url)) {
		const data = url.slice(0, "data:".length).toLowerCase() === "data:"
		if (!data || SAFE_DATA.test(dataTypeOf(url))) return url
		return searchUrl(engine, text)
	}
	return hostAddress(text) ?? searchUrl(engine, text)
}

/**
 * Whether what was typed opened as an address rather than a search: `linear.app pricing` is a search, even
 * though the search's own address has `linear.app` in it.
 */
export const resolvesToAddress = (input: string, engine: SearchEngine) =>
	resolveInput(input, engine) !== searchUrl(engine, input.trim())

/** The most links one paste opens: past this, the rest of the text is left. */
export const MAX_PASTED_LINKS = 50

/** An `http:` or `https:` address with a host: dotted labels, `localhost` or an IPv4 address, and a port. */
const WEB_LINK =
	/^https?:\/\/(?:[^\s/?#@]*@)?(?:localhost|(?:[a-z0-9\u00a1-\uffff-]+\.)+[a-z\u00a1-\uffff][a-z0-9\u00a1-\uffff-]*|\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?(?:[/?#]\S*)?$/i
/** What a link copied out of prose often starts with that is not part of it. */
const LEADING = /^[('"“‘[{<]+/
/** What a link copied out of prose often ends with that is not part of it. */
const TRAILING = /[,.;:!?'"”’>]$/
/** Closing brackets, which end a link only when it opened them (`…/Foo_(bar)`). */
const CLOSERS = new Map([
	[")", "("],
	["]", "["],
	["}", "{"],
])

/** Parameters that say only where a link was clicked, by whom or in which campaign: no page needs them. */
const TRACKING =
	/^(?:utm_[a-z_]+|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|srsltid|msclkid|twclid|ttclid|yclid|igshid|igsh|mc_cid|mc_eid|mkt_tok|_hsenc|_hsmi|vero_id|oly_anon_id|oly_enc_id)$/i

/** The address without the parameters that track who follows it; the rest is left as it is written. */
export const cleanUrl = (url: string): string => {
	const [, page, query, fragment = ""] = /^([^?#]*)\?([^#]*)(#.*)?$/s.exec(url) ?? []
	if (page === undefined || query === undefined) return url
	const given = query.split("&")
	const tracks = (each: string) => TRACKING.test(each.split("=", 1)[0] ?? "")
	if (!given.some(tracks)) return url
	const kept = given.filter((each) => each !== "" && !tracks(each))
	return page + (kept.length === 0 ? "" : "?" + kept.join("&")) + fragment
}

const count = (text: string, char: string) => text.split(char).length - 1

/** The word without the punctuation around it that a link in prose is wrapped in. */
const unwrapped = (word: string) => {
	let bare = word.replace(LEADING, "")
	for (;;) {
		const last = bare.at(-1) ?? ""
		const opener = CLOSERS.get(last)
		if (TRAILING.test(last) || (opener !== undefined && count(bare, last) > count(bare, opener)))
			bare = bare.slice(0, -1)
		else return bare
	}
}

/**
 * The web links in pasted text, in order and each once: words (split on whitespace) that are whole
 * `http:` or `https:` addresses, with the punctuation prose wraps them in taken off. Anything else, a bare
 * `example.com` too, is not counted, so a sentence that names a site is never taken for a list of links.
 */
export const linksIn = (text: string): ReadonlyArray<string> => {
	const links = new Set<string>()
	for (const word of text.split(/\s+/)) {
		if (links.size === MAX_PASTED_LINKS) break
		const bare = unwrapped(word)
		if (WEB_LINK.test(bare)) links.add(bare)
	}
	return [...links]
}
