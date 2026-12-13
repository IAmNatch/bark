/**
 * Chromium and WebKit in one window on macOS. One Electron window owns the UI, the overlay and every page:
 * Chromium's are Electron's own views, WebKit's are WKWebViews the embedded host (`NativeHost`) puts over
 * them. Chromium is the primary engine; WebKit registers beside it as an adapter (`EngineSetup`), and each
 * of its views as a native surface, so the window stacks both engines' views in one order (`surfaces.ts`).
 * Which engine a page is in is the registry's to say, never a page's id.
 */
import { Engine, UiHost, type View, WindowHost } from "@bark/engine"
import { EngineId } from "@bark/protocol"
import { Context, Effect, Layer, Stream } from "effect"
import { EngineSetup } from "../registry.ts"
import { portableAdapter, portablePlatform } from "../portable/platform.ts"
import { nativeIdOf } from "../portable/view.ts"
import { composited, mixedWindow, registerSurface, Surface } from "../surfaces.ts"
import { NativeHost } from "../webkit/host.ts"
import { ElectronEngine } from "./ElectronEngine.ts"
import { nativeView, nativeWindow, registerView, registerWindow } from "./natives.ts"

/** A Chromium view, its placement kept for the native surfaces under it, still Electron's own view. */
const tracked = (view: View): View => {
	const wrapped = composited(view)
	registerView(wrapped, nativeView(view))
	return wrapped
}

/**
 * `root` is the browser's folder. With `persistent`, WebKit keeps each persistent profile's website data
 * on disk, as Chromium does; the trials keep it in memory. Fails with `HostStartFailed` when the addon will
 * not load, for the caller to go on with Chromium alone.
 */
export const hybridPlatform = (root: string, persistent = false) =>
	Layer.effectContext(
		Effect.gen(function* () {
			const host = yield* NativeHost
			const chrome = yield* Engine
			const ui = yield* UiHost
			const windows = yield* WindowHost
			const webKit = yield* Layer.build(portablePlatform(host.transport, root, persistent))
			const kit = Context.get(webKit, Engine)
			// Chromium draws all its views in one compositor below AppKit's WKWebViews. The transparent overlay
			// is a WKWebView, so it can cover either engine.
			const overlay = Context.get(webKit, UiHost)
			const overlayViews = new WeakSet<View>()
			const nativeSurface = (view: View) => {
				const nativeId = nativeIdOf(view.page)
				if (nativeId === undefined) throw new Error("A WebKit view without its native id")
				return Surface.Native({ host: host.surfaces, nativeId })
			}
			const webKitAdapter = portableAdapter(
				kit,
				host.transport,
				{ id: host.engine, name: "WebKit", extra: ["FairPlay"] },
				nativeSurface,
			)
			const engine = Engine.of({
				...chrome,
				createPageView: (session) => tracked(chrome.createPageView(session)),
			})
			return Context.make(Engine, engine).pipe(
				Context.add(UiHost, {
					createUiView: (role) => {
						if (role !== "overlay") return tracked(ui.createUiView())
						const view = overlay.createUiView()
						overlayViews.add(view)
						return registerSurface(view, nativeSurface(view))
					},
					loadUi: (view, query) => (overlayViews.has(view) ? overlay : ui).loadUi(view, query),
					serveUi: (scheme, handler) => {
						ui.serveUi(scheme, handler)
						overlay.serveUi(scheme, handler)
					},
					messages: (channel) => Stream.merge(ui.messages(channel), overlay.messages(channel)),
				}),
				Context.add(WindowHost, {
					...windows,
					createWindow: (options) => {
						const base = windows.createWindow(options)
						const mixed = mixedWindow(base)
						registerWindow(mixed, nativeWindow(base))
						return mixed
					},
				}),
				Context.add(EngineSetup, {
					primary: { id: EngineId.make("Chromium"), name: "Chromium" },
					others: [webKitAdapter],
				}),
			)
		}),
	).pipe(Layer.provide(ElectronEngine), Layer.provideMerge(NativeHost.embeddedWebKit))
