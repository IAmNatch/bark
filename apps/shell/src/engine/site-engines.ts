/**
 * Which engine a site's pages open in when Bark runs Chromium and WebKit in one window (`electron/hybrid.ts`).
 * Chromium is the default. Streaming services whose DRM plays at full quality only through FairPlay open in
 * WebKit, and the person can move any site either way; their choices are kept in `site-engines.json`.
 * Pure, so it is tested without either engine.
 */
import { Option, Schema } from "effect"
import { wholly } from "../recovery.ts"

export type SiteEngine = "Chromium" | "WebKit"

/**
 * Sites that limit Chromium builds without a hardware Widevine module to low resolutions, or refuse them,
 * and play in full through Safari's FairPlay. A subdomain counts as its site.
 */
export const DRM_SITES: ReadonlyArray<string> = [
	"netflix.com",
	"primevideo.com",
	"disneyplus.com",
	"max.com",
	"hbomax.com",
	"tv.apple.com",
	"music.apple.com",
	"hulu.com",
	"peacocktv.com",
	"paramountplus.com",
]

const SiteEnginesJson = Schema.fromJsonString(
	Schema.Struct({
		sites: Schema.Record(Schema.String, Schema.Literals(["Chromium", "WebKit"])),
	}),
)
const decodeSiteEngines = Schema.decodeUnknownOption(SiteEnginesJson)

/** The person's choices, by site (`siteOf`), over the defaults. */
export type SiteEngineChoices = ReadonlyMap<string, SiteEngine>

export const savedSiteEngines = {
	name: "site-engines.json",
	/** BOUNDARY: the file as read from disk, or `undefined` when there is none. */
	read: (text: string | undefined): SiteEngineChoices =>
		Option.match(decodeSiteEngines(text), {
			onNone: () => new Map(),
			onSome: ({ sites }) => new Map(Object.entries(sites)),
		}),
	readable: wholly(decodeSiteEngines),
	write: (choices: SiteEngineChoices) =>
		Schema.encodeSync(SiteEnginesJson)({ sites: Object.fromEntries(choices) }),
}

const hostOf = (origin: string) => (URL.canParse(origin) ? new URL(origin).hostname : "")

/** The engine Bark picks for the origin before the person chooses. */
export const defaultEngineOf = (origin: string): SiteEngine => {
	const host = hostOf(origin)
	return DRM_SITES.some((site) => host === site || host.endsWith(`.${site}`)) ? "WebKit" : "Chromium"
}

/** What a choice is kept under: the host, with `www.` and `netflix.com` one site. */
const siteOf = (origin: string) => hostOf(origin).replace(/^www\./, "")

export const engineOf = (choices: SiteEngineChoices, origin: string): SiteEngine =>
	choices.get(siteOf(origin)) ?? defaultEngineOf(origin)

/** The choices with the origin's site moved to the other engine. A choice back to the default is forgotten. */
export const toggledEngine = (choices: SiteEngineChoices, origin: string): SiteEngineChoices => {
	const next = new Map(choices)
	const site = siteOf(origin)
	if (site === "") return choices
	const chosen: SiteEngine = engineOf(choices, origin) === "WebKit" ? "Chromium" : "WebKit"
	if (chosen === defaultEngineOf(origin)) next.delete(site)
	else next.set(site, chosen)
	return next
}
