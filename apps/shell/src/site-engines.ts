/**
 * Which engine a site's pages open in when Bark runs Chromium and WebKit in one window (`engine/hybrid.ts`).
 * Chromium is the default. Streaming services whose DRM plays at full quality only through FairPlay open in
 * WebKit, and the person can move any site either way; their choices are kept in `site-engines.json`.
 * Pure, so it is tested without either engine.
 */
import { EngineName } from "@bark/engine"
import { Option, Schema } from "effect"
import { wholly } from "./recovery.ts"

/**
 * Sites that limit Chromium builds without a hardware Widevine module to low resolutions, or refuse them,
 * and play in full through Safari's FairPlay. A subdomain counts as its site.
 */
const DRM_SITES: ReadonlyArray<string> = [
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
	// Music and anime players that refuse a Chromium with no Widevine module at all, as Bark's is.
	"spotify.com",
	"tidal.com",
	"crunchyroll.com",
]

const SiteEnginesJson = Schema.fromJsonString(
	Schema.Struct({
		sites: Schema.Record(Schema.String, EngineName),
	}),
)
const decodeSiteEngines = Schema.decodeUnknownOption(SiteEnginesJson)

/** The person's choices, by site (`siteOf`), over the defaults. */
export type SiteEngineChoices = ReadonlyMap<string, EngineName>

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

/** Both engines, Chromium the browser's: a platform that moves a site between them has both. */
export const bothEngines = ["Chromium", "WebKit"] as const

const hostOf = (origin: string) => (URL.canParse(origin) ? new URL(origin).hostname : "")

/** The engine Bark picks for the origin before the person chooses. */
export const defaultEngineOf = (origin: string): EngineName => {
	const host = hostOf(origin)
	return DRM_SITES.some((site) => host === site || host.endsWith(`.${site}`)) ? "WebKit" : "Chromium"
}

/** What a choice is kept under: the host, with `www.` and `netflix.com` one site. */
const siteOf = (origin: string) => hostOf(origin).replace(/^www\./, "")

/**
 * The engine the origin's pages open in, of those the platform has (`available`, the browser's own first):
 * the site's rule, or the browser's engine where the rule names one the platform lacks.
 */
export const engineOf = (
	choices: SiteEngineChoices,
	origin: string,
	available: readonly [EngineName, ...Array<EngineName>],
): EngineName => {
	const wanted = choices.get(siteOf(origin)) ?? defaultEngineOf(origin)
	return available.includes(wanted) ? wanted : available[0]
}

/** The choices with the origin's site moved to the other engine. A choice back to the default is forgotten. */
export const toggledEngine = (choices: SiteEngineChoices, origin: string): SiteEngineChoices => {
	const next = new Map(choices)
	const site = siteOf(origin)
	if (site === "") return choices
	const chosen: EngineName = engineOf(choices, origin, bothEngines) === "WebKit" ? "Chromium" : "WebKit"
	if (chosen === defaultEngineOf(origin)) next.delete(site)
	else next.set(site, chosen)
	return next
}
