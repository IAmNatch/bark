/**
 * Chromium and WebKit in one window on macOS. One Electron window owns the UI, the overlay and every page:
 * Chromium's are Electron's own views, WebKit's are WKWebViews the embedded host (`NativeHost`) puts over
 * them. Chromium is the primary engine; WebKit registers beside it as an adapter (`EngineSetup`), and each
 * of its views as a native surface, so the window stacks both engines' views in one order (`surfaces.ts`).
 * Which engine a page is in is the registry's to say, never a page's id. With a Ladybird host (experimental),
 * Ladybird registers the same way, as a third adapter on a host of its own (`ladybirdHost`).
 */
import { Engine, UiHost, type View, WindowHost } from "@bark/engine"
import { EngineId } from "@bark/protocol"
import { Context, Effect, Layer, Stream } from "effect"
import { EngineSetup } from "../registry.ts"
import { portableAdapter, portablePlatform } from "../portable/platform.ts"
import { nativeIdOf } from "../portable/view.ts"
import { composited, mixedWindow, registerSurface, Surface } from "../surfaces.ts"
import { type EmbeddedHost, ladybirdHost, NativeHost } from "../webkit/host.ts"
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
 * not load, for the caller to go on with Chromium alone. `ladybird` is the Ladybird host's executable, for
 * sites to open in Ladybird too; when it cannot start, Bark goes on without Ladybird.
 */
export const hybridPlatform = (root: string, persistent = false, ladybird?: string) =>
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
			const surfaceOn = (on: EmbeddedHost) => (view: View) => {
				const nativeId = nativeIdOf(view.page)
				if (nativeId === undefined) throw new Error(`A ${on.engine} view without its native id`)
				return Surface.Native({ host: on.surfaces, nativeId })
			}
			const nativeSurface = surfaceOn(host)
			const webKitAdapter = portableAdapter(
				kit,
				host.transport,
				{ id: host.engine, name: "WebKit", extra: ["FairPlay"] },
				nativeSurface,
			)
			const ladybirdAdapter =
				ladybird === undefined
					? undefined
					: yield* ladybirdHost(ladybird, root).pipe(
							Effect.flatMap((lady) =>
								Layer.build(portablePlatform(lady.transport, root, persistent)).pipe(
									Effect.map((built) =>
										portableAdapter(
											Context.get(built, Engine),
											lady.transport,
											{
												id: lady.engine,
												name: "Ladybird",
												extra: [],
												// The Hub runs no scripts of Bark's, reads no cookies, and clears only a whole store.
												capabilities: ["Find", "Zoom", "Mute", "ClearAll"],
											},
											surfaceOn(lady),
										),
									),
								),
							),
							Effect.catchTag("HostStartFailed", (error) =>
								Effect.logWarning(
									"Could not start Ladybird; its sites open elsewhere",
									error.cause,
								).pipe(Effect.as(undefined)),
							),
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
					others:
						ladybirdAdapter === undefined ? [webKitAdapter] : [webKitAdapter, ladybirdAdapter],
				}),
			)
		}),
	).pipe(Layer.provide(ElectronEngine), Layer.provideMerge(NativeHost.embeddedWebKit))
