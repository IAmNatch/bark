/**
 * Which engine a site's pages open in when the browser has more than one (`registry.ts`). The primary is the
 * default. Streaming services whose DRM plays at full quality only through FairPlay prefer an engine that
 * declares it, and the person can set any site to any engine; their choices are kept in `site-engines.json`.
 * A choice is a preference: the router opens the page where it can when the engine chosen is unavailable.
 * Pure, so it is tested without any engine.
 */
import type { EngineCapability } from "@bark/engine"
import { EngineId } from "@bark/protocol"
import { Option, Schema } from "effect"
import { wholly } from "../recovery.ts"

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
	Schema.Struct({ sites: Schema.Record(Schema.String, EngineId) }),
)
const decodeSiteEngines = Schema.decodeUnknownOption(SiteEnginesJson)

/**
 * The person's choices, by site (`siteOf`), over the defaults. A choice of an engine not registered now is
 * kept, so it holds again once that engine is back.
 */
export type SiteEngineChoices = ReadonlyMap<string, EngineId>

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

/** An engine as the defaults weigh it: its id and what it declares. */
interface Candidate {
	readonly id: EngineId
	readonly capabilities: ReadonlySet<EngineCapability>
}

/**
 * The engine Bark picks for the origin before the person chooses: for a DRM site the first of `engines`
 * that plays FairPlay, else the first, the primary.
 */
export const defaultEngineOf = (engines: ReadonlyArray<Candidate>, origin: string): EngineId | undefined => {
	const host = hostOf(origin)
	const drm = DRM_SITES.some((site) => host === site || host.endsWith(`.${site}`))
	return ((drm && engines.find((engine) => engine.capabilities.has("FairPlay"))) || engines[0])?.id
}

/** What a choice is kept under: the host, with `www.` and `netflix.com` one site. */
const siteOf = (origin: string) => hostOf(origin).replace(/^www\./, "")

/** The engine the origin's pages open in: the person's choice, or the default. */
export const engineOf = (
	choices: SiteEngineChoices,
	engines: ReadonlyArray<Candidate>,
	origin: string,
): EngineId | undefined => choices.get(siteOf(origin)) ?? defaultEngineOf(engines, origin)

/** The choices with the origin's site set to `engine`. A choice of the default is forgotten. */
export const withSiteEngine = (
	choices: SiteEngineChoices,
	engines: ReadonlyArray<Candidate>,
	origin: string,
	engine: EngineId,
): SiteEngineChoices => {
	const site = siteOf(origin)
	if (site === "") return choices
	const next = new Map(choices)
	if (engine === defaultEngineOf(engines, origin)) next.delete(site)
	else next.set(site, engine)
	return next
}
