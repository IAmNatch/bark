/**
 * Chromium and WebKit in one window on macOS. One Electron window owns the UI, overlay, WebContentsViews
 * and WKWebViews. Chromium pages have positive ids and WebKit pages negative ones.
 */
import {
	Engine,
	type Extensions,
	type HostWindow,
	type Session,
	UiHost,
	type View,
	WindowHost,
} from "@bark/engine"
import { Context, Effect, Exit, Layer, Stream } from "effect"
import { join } from "node:path"
import { createRequire } from "node:module"
import { EngineTrial } from "../trial.ts"
import { carryCookies } from "../cookies.ts"
import { portablePlatform } from "../portable/platform.ts"
import { webKitTransport } from "../webkit/bridge.ts"
import { ElectronEngine } from "./ElectronEngine.ts"
import { holesOf, type Placement } from "../webkit/holes.ts"
import { nativeView, nativeWindow, registerView, registerWindow } from "./natives.ts"

type Send = (command: string, parent?: Buffer) => number

/** The placements of the Chromium views Bark lays out, and what to tell when one changes. */
const placements = new WeakMap<View, Placement>()
const placementListeners = new Set<(view: View) => void>()

/**
 * The Chromium view, keeping its placement: AppKit draws every WKWebView over Chromium's one compositor, so a
 * WKWebView under a Chromium view in the window's order needs a hole where it is (`holesOf`).
 */
const tracked = (view: View): View => {
	const placement: Placement = { x: 0, y: 0, width: 0, height: 0, radius: 0, visible: true }
	const changed = () => {
		for (const tell of placementListeners) tell(wrapped)
	}
	const wrapped: View = {
		...view,
		setBounds: (bounds) => {
			view.setBounds(bounds)
			Object.assign(placement, bounds)
			changed()
		},
		setVisible: (visible) => {
			view.setVisible(visible)
			placement.visible = visible
			changed()
		},
		setBorderRadius: (radius) => {
			view.setBorderRadius(radius)
			placement.radius = radius
			changed()
		},
	}
	placements.set(wrapped, placement)
	registerView(wrapped, nativeView(view))
	return wrapped
}

/** Keep the native sibling order, and the holes it needs, in step with the single stack Browser lays out. */
const mixedWindow = (base: HostWindow, send: Send) => {
	const window = nativeWindow(base)
	const views: View[] = []
	const sync = () => {
		if (window.isDestroyed()) return void placementListeners.delete(resyncLater)
		const pages = views.map((view) => ({ id: view.page.id, placement: placements.get(view) }))
		send(
			JSON.stringify({ op: "stack", pages: pages.map(({ id }) => id), holes: holesOf(pages) }),
			window.getNativeWindowHandle(),
		)
	}
	// A layout moves several views at once: their holes follow once it is done.
	let pending = false
	const resyncLater = (view: View) => {
		if (pending || !views.includes(view)) return
		pending = true
		queueMicrotask(() => {
			pending = false
			sync()
		})
	}
	placementListeners.add(resyncLater)
	const host: HostWindow = {
		...base,
		views: () => [...views],
		addView: (view, index) => {
			const at = views.indexOf(view)
			if (at >= 0 && at === (index ?? views.length - 1)) return
			if (at >= 0) views.splice(at, 1)
			const target = index ?? views.length
			views.splice(target, 0, view)
			if (view.page.id > 0)
				base.addView(view, views.slice(0, target).filter((v) => v.page.id > 0).length)
			sync()
		},
		removeView: (view) => {
			const at = views.indexOf(view)
			if (at < 0) return
			views.splice(at, 1)
			if (view.page.id > 0) base.removeView(view)
			sync()
		},
	}
	registerWindow(host, window)
	return host
}

/** Runs both, and fails with the first failure once both are done. */
const both = <E>(first: Effect.Effect<void, E>, second: Effect.Effect<void, E>) =>
	Effect.gen(function* () {
		const ran = yield* Effect.exit(first)
		const then = yield* Effect.exit(second)
		return yield* Exit.isFailure(ran) ? ran : then
	})

/** Chromium's extensions, told only of Chromium's pages: their callbacks cannot act on a WKWebView. */
const chromiumExtensions = (native: Extensions): Extensions => ({
	...native,
	tabAdded: (page, window) => {
		if (page.id > 0) native.tabAdded(page, window)
	},
	tabSelected: (page) => {
		if (page.id > 0) native.tabSelected(page)
	},
	tabRemoved: (page) => {
		if (page.id > 0) native.tabRemoved(page)
	},
	menuItems: (page, request) => (page.id > 0 ? native.menuItems(page, request) : []),
})

/**
 * `root` is the browser's folder. With `persistent`, WebKit keeps each persistent profile's website data
 * on disk, as Chromium does; the trials keep it in memory.
 */
export const connectWebKit = (root: string, persistent = false) => {
	const connect: (receive: (line: string) => void) => Send = createRequire(import.meta.url)(
		"./embedded-webkit.node",
	)
	const { transport, receive } = webKitTransport(
		(line) => send(line),
		() => {},
	)
	const send = connect(receive)
	send(JSON.stringify({ op: "assets", path: join(import.meta.dirname, "../../ui/dist") }))
	const clickAt = (host: HostWindow, x?: number, y?: number) =>
		send(JSON.stringify({ op: "clickAt", x, y }), nativeWindow(host).getNativeWindowHandle())
	const platform = Layer.effectContext(
		Effect.gen(function* () {
			const chrome = yield* Engine
			const ui = yield* UiHost
			const windows = yield* WindowHost
			// Negative ids cannot collide with Electron's positive WebContents ids.
			const webKit = yield* Layer.build(portablePlatform(transport, root, -1, persistent))
			const kit = Context.get(webKit, Engine)
			// Chromium draws all WebContentsViews in one compositor below AppKit's WKWebViews.
			// Put the transparent overlay in a native WKWebView so it can cover either engine.
			const overlay = Context.get(webKit, UiHost)
			const sessions = new WeakMap<Session, { readonly native: Session; readonly web: Session }>()
			const pairOf = (session: Session) => {
				const pair = sessions.get(session)
				if (!pair) throw new Error("Missing Chromium session")
				return pair
			}
			const nativeSession = (session: Session) => pairOf(session).native
			const { automation, ...base } = chrome
			const engine = Engine.of({
				...base,
				...(automation && {
					automation: {
						...automation,
						createOffscreenPage: (session, size) =>
							automation.createOffscreenPage(nativeSession(session), size),
					},
				}),
				capabilities: {
					...chrome.capabilities,
					get widevine() {
						return chrome.capabilities.widevine
					},
				},
				createSession: (options, handlers) =>
					Effect.gen(function* () {
						const native = yield* chrome.createSession(options, handlers)
						const web = yield* kit.createSession(options, handlers)
						const session: Session = {
							...native,
							extensions: chromiumExtensions(native.extensions),
							// Both engines clear, whichever fails: data left in one would outlive the other's.
							clearData: (origin) => both(native.clearData(origin), web.clearData(origin)),
							clearCache: both(native.clearCache, web.clearCache),
							clearSiteData: both(native.clearSiteData, web.clearSiteData),
						}
						sessions.set(session, { native, web })
						return session
					}),
				createPageView: (session) => tracked(chrome.createPageView(nativeSession(session))),
			})
			return Context.make(Engine, engine).pipe(
				Context.add(UiHost, {
					createUiView: (role) =>
						role === "overlay" ? overlay.createUiView() : tracked(ui.createUiView()),
					loadUi: (view, query) => (view.page.id < 0 ? overlay : ui).loadUi(view, query),
					serveUi: (scheme, handler) => {
						ui.serveUi(scheme, handler)
						overlay.serveUi(scheme, handler)
					},
					messages: (channel) => Stream.merge(ui.messages(channel), overlay.messages(channel)),
				}),
				Context.add(WindowHost, {
					...windows,
					createWindow: (options) => mixedWindow(windows.createWindow(options), send),
				}),
				Context.add(EngineTrial, {
					current: "Hybrid",
					isChromium: (view) => view.page.id > 0,
					createWebKit: kit.createPageView,
					carryCookies: (session, url, to, mode) => {
						const { native, web } = pairOf(session)
						return to === "WebKit"
							? carryCookies(native, web, url, mode)
							: carryCookies(web, native, url, mode)
					},
				}),
			)
		}),
	).pipe(Layer.provide(ElectronEngine))
	const pressEscape = (host: HostWindow) =>
		send(JSON.stringify({ op: "pressEscape" }), nativeWindow(host).getNativeWindowHandle())
	return { platform, clickAt, pressEscape }
}
