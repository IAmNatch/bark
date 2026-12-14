/**
 * The views of one application lifetime on a portable host, whoever draws them: the engine's pages and
 * the UI's own views share one count of ids with the windows (`nextId`), and each event of a view goes to
 * it from the line that draws it (`PageTransport` for a page, `ChromeTransport` for the UI's).
 */
import { Context, Effect, Layer } from "effect"
import type { PageMessage, View } from "@bark/engine"
import { ChromeTransport, events, type Event, PageTransport } from "./transport.ts"
import { makeView, type ViewHost } from "./view.ts"
import type { SiteZooms } from "./zoom.ts"

/** Where the platform keeps what it keeps, and how it counts its ids. */
export interface PortableHostDefinition {
	readonly root: string
	/**
	 * Whether a profile's persistent session keeps its website data on disk; otherwise every session's data
	 * is in memory, gone when the app quits.
	 */
	readonly persistent: boolean
	/** Which way ids count: two platforms on one host count apart. */
	readonly idStep: 1 | -1
}

export class PortableHost extends Context.Service<PortableHost, PortableHostDefinition>()(
	"bark/engine/portable/PortableHost",
) {}

/** A view and how the platform reaches it. */
type ViewEntry = ReturnType<typeof makeView>

/** The events that are no view's, though they carry an id: each is heard by the service it is for. */
const NOT_A_VIEWS: ReadonlySet<Event["_tag"]> = new Set([
	"Download",
	"DownloadProgress",
	"DownloadDone",
	"SignIn",
	"Certificate",
	"External",
	"Permission",
	"Resigned",
	"Resource",
])

/** A view's own event: one with its id that the view hears. */
export const isViewEvent = (event: Event) => !NOT_A_VIEWS.has(event._tag)

export interface PortableViewsDefinition {
	/** The next id, of a view or a window. */
	readonly nextId: () => number
	/**
	 * A new view: a page in `profile`'s session, kept in `store` and sized by `zooms`, or the UI's own for
	 * `null`. `forget` is told as it closes.
	 */
	readonly create: (
		profile: string | null,
		options?: {
			readonly store?: string | null
			readonly zooms?: SiteZooms
			readonly forget?: () => void
		},
	) => View
	readonly entry: (id: number) => ViewEntry | undefined
	readonly entries: () => IterableIterator<readonly [number, ViewEntry]>
	/** The profile of a page, or none for the UI's own view. */
	readonly profileOf: (id: number) => string | undefined
	readonly isUi: (id: number) => boolean
	/** What the pages say to the browser, on each channel. */
	readonly messages: ReturnType<typeof events<{ channel: string; message: PageMessage }>>
}

export class PortableViews extends Context.Service<PortableViews, PortableViewsDefinition>()(
	"bark/engine/portable/PortableViews",
) {
	static readonly layer = Layer.effect(
		PortableViews,
		Effect.gen(function* () {
			const pageLine = yield* PageTransport
			const chrome = yield* ChromeTransport
			const { idStep } = yield* PortableHost
			const pages = new Map<number, ViewEntry>()
			const profiles = new Map<number, string>()
			const uiPages = new Set<number>()
			const messages = events<{ channel: string; message: PageMessage }>()
			/** The UI's views are drawn by the chrome, keep nothing as they close, and are driven by nobody. */
			const uiHost: ViewHost = { send: chrome.send, request: pageLine.request }
			let next = 0
			const nextId = () => (next += idStep)
			const create: PortableViewsDefinition["create"] = (profile, options = {}) => {
				const id = nextId()
				const host = profile === null ? uiHost : pageLine
				const entry = makeView(
					host,
					id,
					profile,
					(channel, message) => messages.emit({ channel, message }),
					() => {
						pages.delete(id)
						profiles.delete(id)
						uiPages.delete(id)
						options.forget?.()
					},
					options.zooms,
				)
				pages.set(id, entry)
				if (profile === null) uiPages.add(id)
				else profiles.set(id, profile)
				host.send({ op: "create", id, profile, store: options.store ?? null })
				return entry.view
			}
			// Each line's events go to the views it draws.
			const stopPages = pageLine.listen((event) => {
				if (isViewEvent(event) && !uiPages.has(event.id)) pages.get(event.id)?.receive(event)
			})
			const stopChrome = chrome.listen((event) => {
				if (isViewEvent(event) && uiPages.has(event.id)) pages.get(event.id)?.receive(event)
			})
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					stopPages()
					stopChrome()
					for (const { view } of pages.values()) view.page.close()
					pageLine.quit()
					chrome.quit()
				}),
			)
			return PortableViews.of({
				nextId,
				create,
				entry: (id) => pages.get(id),
				entries: () => pages.entries(),
				profileOf: (id) => profiles.get(id),
				isUi: (id) => uiPages.has(id),
				messages,
			})
		}),
	)
}
