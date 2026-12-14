/**
 * The views of one application lifetime on a portable host, whoever draws them: the engine's pages and
 * the UI's own views share one count of ids with the windows (`nextId`), and each event of a view goes to
 * it from the line that draws it (`PageTransport` for a page, `ChromeTransport` for the UI's).
 */
import { Context, Effect, Layer } from "effect"
import type { PageMessage, View, UiRole } from "@bark/engine"
import {
	ChromeTransport,
	type ChromeTransportDefinition,
	events,
	type Event,
	PageTransport,
	type PageTransportDefinition,
	RequestFailed,
} from "./transport.ts"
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
	 * A new view: a page in `profile`'s session, kept in `store` and sized by `zooms`, or a UI surface with
	 * an explicit role. `forget` is told as it closes.
	 */
	readonly create: (
		target: string | { role: UiRole },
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
	/** What the pages say to the browser, on each channel. */
	readonly messages: ReturnType<typeof events<{ channel: string; message: PageMessage }>>
}

/**
 * The views on `pageLine` and, with a `chrome`, the UI's; ids counting by `idStep`, and what the pages say
 * told on `messages`.
 */
const makeViews = (
	pageLine: PageTransportDefinition,
	chrome: ChromeTransportDefinition | undefined,
	idStep: 1 | -1,
	messages = events<{ channel: string; message: PageMessage }>(),
) =>
	Effect.gen(function* () {
		const pages = new Map<number, ViewEntry>()
		const profiles = new Map<number, string>()
		const uiPages = new Set<number>()
		/** The UI's views are drawn by the chrome, keep nothing as they close, and are driven by nobody. */
		const uiHost: ViewHost | undefined = chrome && {
			send: chrome.send,
			uiDevTools: chrome.uiDevTools,
			request: () => Effect.fail(new RequestFailed({ cause: "UI surfaces cannot run page requests" })),
		}
		let next = 0
		const nextId = () => (next += idStep)
		const create: PortableViewsDefinition["create"] = (target, options = {}) => {
			const profile = typeof target === "string" ? target : null
			if (profile === null && (chrome === undefined || uiHost === undefined))
				throw new Error("UI views are the host's")
			const id = nextId()
			const host = profile === null && uiHost !== undefined ? uiHost : pageLine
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
			if (typeof target === "string")
				pageLine.send({ op: "create", id, profile: target, store: options.store ?? null })
			else chrome?.send({ op: "createUi", id, role: target.role })
			return entry.view
		}
		// Each line's events go to the views it draws.
		const stopPages = pageLine.listen((event) => {
			if (isViewEvent(event) && !uiPages.has(event.id)) pages.get(event.id)?.receive(event)
		})
		const stopChrome = chrome?.listen((event) => {
			if (isViewEvent(event) && uiPages.has(event.id)) pages.get(event.id)?.receive(event)
		})
		yield* Effect.addFinalizer(() =>
			Effect.sync(() => {
				stopPages()
				stopChrome?.()
				for (const { view } of pages.values()) view.page.close()
				pageLine.quit()
				chrome?.quit()
			}),
		)
		return PortableViews.of({
			nextId,
			create,
			entry: (id) => pages.get(id),
			entries: () => pages.entries(),
			profileOf: (id) => profiles.get(id),
			messages,
		})
	})

export class PortableViews extends Context.Service<PortableViews, PortableViewsDefinition>()(
	"bark/engine/portable/PortableViews",
) {
	/** The views of the host: its page line's pages, and the UI's own views on its chrome. */
	static readonly layer = Layer.effect(
		PortableViews,
		Effect.gen(function* () {
			const { idStep } = yield* PortableHost
			const chrome = yield* ChromeTransport
			return yield* makeViews(yield* PageTransport, chrome, idStep)
		}),
	)

	/**
	 * The views of an engine on a line of its own beside the host's (`besideEngine`): its pages only, with
	 * ids counting the other way from the host's, and what they say to the browser said through the host's.
	 * Closing it closes its pages, and leaves the lines to the host.
	 */
	static readonly beside = Layer.effect(
		PortableViews,
		Effect.gen(function* () {
			const host = yield* PortableViews
			const { idStep } = yield* PortableHost
			// A page line beside never quits the process, and nothing here draws UI.
			return yield* makeViews(yield* PageTransport, undefined, idStep === 1 ? -1 : 1, host.messages)
		}),
	)
}
