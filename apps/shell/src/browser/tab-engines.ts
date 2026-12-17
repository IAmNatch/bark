/**
 * Which engine a page of the browser's is drawn by, in one place. With both engines in the window
 * (`EngineTrial` `Hybrid`), a tab's page is Chromium's or WebKit's by its site's rule (`site-engines.ts`)
 * and the tab says which (`OpenTab.engine`); otherwise every page is the browser's `Engine`'s. Whatever makes
 * a page for a tab, Peek or a Little Arc goes through `createView` with the engine it chose, so a new kind of
 * page cannot forget the other engine.
 */
import type { Effect } from "effect"
import { type EngineDefinition, type EngineName, EngineTrial, type Session, type View } from "@bark/engine"
import { webAddress } from "../web-address.ts"
import { bothEngines, engineOf } from "../site-engines.ts"
import type { Profile } from "../browser-model.ts"

/** The hybrid form of `EngineTrial`: WebKit's pages beside Chromium's in one window. */
export type HybridEngines = Extract<NonNullable<typeof EngineTrial.Service>, { readonly current: "Hybrid" }>

export interface TabEngines {
	/** Whether both engines are in the window, and a tab can move between them. */
	readonly hybrid: boolean
	/**
	 * The engine a page of `owner`'s at `input` opens in: by its site's rule with both engines in the
	 * window, and Chromium for all but web pages; the browser's own engine otherwise, named Chromium.
	 */
	readonly forAddress: (owner: Profile, input: string) => EngineName
	/** A page view of `session`'s in `engine`. Without both engines in the window, always the browser's. */
	readonly createView: (session: Session, engine: EngineName) => View
	/** The engine `view`'s page is in. */
	readonly engineOfView: (view: View) => EngineName
	/**
	 * With both engines in the window, syncs the site's cookies with the profile's store before a page of
	 * `last`'s loads `url`, `last` winning a cookie both changed (`cookie-sync.ts`). `undefined` for nothing
	 * to sync: one engine, or not a web address.
	 */
	readonly syncCookies: (session: Session, url: string, last: EngineName) => Effect.Effect<void> | undefined
	/** Whether the page `view` shows says each request it blocks (`PageEvent.RequestBlocked`). */
	readonly countsBlocked: (view: View | null | undefined) => boolean
}

/** The other engine than `engine`, which a tab switching engine goes to. */
export const otherEngine = (engine: EngineName): EngineName => (engine === "WebKit" ? "Chromium" : "WebKit")

export const makeTabEngines = (engine: EngineDefinition, hybrid: HybridEngines | undefined): TabEngines =>
	hybrid === undefined
		? {
				hybrid: false,
				forAddress: () => "Chromium",
				createView: (session) => engine.createPageView(session),
				engineOfView: () => "Chromium",
				syncCookies: () => undefined,
				countsBlocked: () => engine.capabilities.countsBlocked,
			}
		: {
				hybrid: true,
				forAddress: (owner, input) => {
					const url = webAddress(input)
					return url ? engineOf(owner.siteEngines.choices, url.href, bothEngines) : "Chromium"
				},
				createView: (session, name) =>
					name === "WebKit" ? hybrid.createWebKit(session) : engine.createPageView(session),
				engineOfView: (view) => (hybrid.isChromium(view) ? "Chromium" : "WebKit"),
				syncCookies: (session, url, last) =>
					webAddress(url) ? hybrid.syncCookies(session, url, last) : undefined,
				// Chromium's pages count what they block; WebKit's do not.
				countsBlocked: (view) => view !== null && view !== undefined && hybrid.isChromium(view),
			}
