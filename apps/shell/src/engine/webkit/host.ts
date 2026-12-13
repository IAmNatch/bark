/**
 * The native host an engine beside Chromium runs in, held for as long as its layer is: the WebKit addon in
 * Electron's own process, which draws WKWebViews in Bark's window. Acquiring it loads and connects the
 * addon; releasing it closes every page and window the host has and stops its transport, so nothing it
 * made outlives the layer. Another engine's host (a process of its own) is acquired the same way, with a
 * transport that speaks the same protocol (`portable/transport.ts`).
 */
import { type HostWindow, HostStartFailed } from "@bark/engine"
import { EngineId } from "@bark/protocol"
import { Context, Effect, Layer } from "effect"
import { createRequire } from "node:module"
import { join } from "node:path"
import type { Transport } from "../portable/transport.ts"
import type { NativeSurfaceHost } from "../surfaces.ts"
import { nativeWindow } from "../electron/natives.ts"
import { webKitTransport } from "./bridge.ts"

type Send = (command: string, parent?: Buffer) => number
/** The addon's entry: WebKit's channel, or another engine's it hosts in the same views (`"ladybird"`). */
type Connect = (receive: (line: string) => void, channel?: "ladybird") => Send

const loadAddon = (engine: EngineId) =>
	Effect.try({
		// SAFETY: the addon's module is the `connect` function `native/embedded-webkit.c` exports.
		try: () => createRequire(import.meta.url)("./embedded-webkit.node") as Connect,
		catch: (cause) => new HostStartFailed({ engine, cause }),
	})

const handleOf = (window: HostWindow) => nativeWindow(window).getNativeWindowHandle()

/** A host on the portable protocol whose views the addon puts in Bark's windows. */
export interface EmbeddedHost {
	readonly engine: EngineId
	readonly transport: Transport
	/** Where the host's views go in a window shared with other engines (`surfaces.ts`). */
	readonly surfaces: NativeSurfaceHost
}

/**
 * Ladybird (experimental): Bark's host for Ladybird's Hub (`native/ladybird`), a process for each website
 * data store that the addon starts with the store's first page, under `root`'s `Ladybird` folder. The addon
 * shows each page's CoreAnimation layer in Bark's window and talks to the hosts on a channel of its own.
 * Releasing it ends every host.
 */
export const ladybirdHost = (executable: string, root: string) =>
	Effect.acquireRelease(
		Effect.gen(function* () {
			const engine = EngineId.make("Ladybird")
			const connect = yield* loadAddon(engine)
			let send: Send | undefined
			const { transport, receive } = webKitTransport(
				(line) => void send?.(line),
				() => void send?.(JSON.stringify({ op: "shutdown", id: 0 })),
				{ engine, isolatedWorlds: false },
			)
			const connected = yield* Effect.try({
				try: () => connect(receive, "ladybird"),
				catch: (cause) => new HostStartFailed({ engine, cause }),
			})
			send = connected
			connected(JSON.stringify({ op: "start", id: 0, executable, profile: join(root, "Ladybird") }))
			const host: EmbeddedHost = {
				engine,
				transport,
				surfaces: {
					stack: (window, surfaces) =>
						void connected(
							JSON.stringify({
								op: "stack",
								pages: surfaces.map(({ nativeId }) => nativeId),
								holes: surfaces.map(({ holes }) => holes),
							}),
							handleOf(window),
						),
				},
			}
			return host
		}).pipe(Effect.withSpan("NativeHost.acquire", { attributes: { engine: "Ladybird" } })),
		(host) => Effect.sync(() => host.transport.quit()),
	)

export class NativeHost extends Context.Service<
	NativeHost,
	{
		readonly engine: EngineId
		readonly transport: Transport
		/** Where the host's views go in a window shared with other engines (`surfaces.ts`). */
		readonly surfaces: NativeSurfaceHost
		/**
		 * For the window's smoke test: clicks the window at the point, its middle without one, and gives the
		 * host's id for the view hit when the window is covered, 1 for Chromium's compositor, or 0.
		 */
		readonly clickAt: (window: HostWindow, x?: number, y?: number) => number
		/** For the window's smoke test: presses Escape in the window. */
		readonly pressEscape: (window: HostWindow) => void
	}
>()("bark/NativeHost") {
	/** The WebKit addon, built beside the shell (`embedded-webkit.node`), serving the UI's build to its views. */
	static readonly embeddedWebKit = Layer.effect(
		this,
		Effect.acquireRelease(
			Effect.gen(function* () {
				const engine = EngineId.make("WebKit")
				const connect = yield* loadAddon(engine)
				let send: Send | undefined
				const { transport, receive } = webKitTransport(
					(line) => void send?.(line),
					// Stopping closes the host's pages and windows: the addon stays loaded, with nothing in it.
					() => void send?.(JSON.stringify({ op: "shutdown", id: 0 })),
				)
				const connected = yield* Effect.try({
					try: () => connect(receive),
					catch: (cause) => new HostStartFailed({ engine, cause }),
				})
				send = connected
				connected(JSON.stringify({ op: "assets", path: join(import.meta.dirname, "../../ui/dist") }))
				const handle = handleOf
				return NativeHost.of({
					engine,
					transport,
					surfaces: {
						stack: (window, surfaces) =>
							void connected(
								JSON.stringify({
									op: "stack",
									pages: surfaces.map(({ nativeId }) => nativeId),
									holes: surfaces.map(({ holes }) => holes),
								}),
								handle(window),
							),
					},
					clickAt: (window, x, y) =>
						connected(JSON.stringify({ op: "clickAt", x, y }), handle(window)),
					pressEscape: (window) =>
						void connected(JSON.stringify({ op: "pressEscape" }), handle(window)),
				})
			}).pipe(Effect.withSpan("NativeHost.acquire", { attributes: { engine: "WebKit" } })),
			(host) => Effect.sync(() => host.transport.quit()),
		),
	)
}
