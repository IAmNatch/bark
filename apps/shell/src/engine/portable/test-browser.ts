import * as NodeServices from "@effect/platform-node/NodeServices"
import { Effect, FileSystem, Layer } from "effect"
import { Engine } from "@bark/engine"
import { Desktop } from "@bark/engine/desktop"
import { savedTabs } from "../../saved.ts"
import { join } from "node:path"
import { emptyImports } from "./empty-imports.ts"
import { CommandLineTool } from "../../cli-install.ts"
import { GitHub } from "../../github.ts"
import { Feedback } from "../../feedback.ts"
import { Haptics } from "../../haptics.ts"
import { Browser } from "../../browser.ts"
import { developmentBrowser } from "../../runtime.ts"
import { EngineTrial } from "../trial.ts"
import { memoryEngine } from "./memory.ts"
import { type HostAppearance, PageIds, pageIds, portableEngine, portableHost } from "./platform.ts"
import { chromiumFrom, hybridEngine, webKitFrom } from "../chromium/hybrid.ts"
import type { Transport } from "./transport.ts"

/** Keep local profiles, credentials and OS integrations out of portable tests. */
export const memoryBrowser = (services?: Parameters<typeof developmentBrowser>[1]) =>
	developmentBrowser("about:blank", {
		...emptyImports,
		gitHub: Layer.succeed(GitHub, { pullRequests: Effect.succeed([]), lookAgain: Effect.succeed(false) }),
		commandLineTool: Layer.succeed(CommandLineTool, {
			install: () => Effect.die(new Error("Provide a test CLI installer")),
		}),
		haptics: Layer.succeed(Haptics, { play: () => {} }),
		feedback: Layer.succeed(Feedback, {
			send: () => Effect.die(new Error("Provide a test feedback transport")),
		}),
		...services,
	})

/** Each contract gets fresh stores and pages. Close both engines before removing the profile. */
export const withBrowser = <E>(
	check: (
		browser: Browser["Service"],
		memory: ReturnType<typeof memoryEngine>,
		engine: Engine["Service"],
		webKit: ReturnType<typeof memoryEngine>,
		root: string,
		desktop: Desktop["Service"],
	) => Effect.Effect<void, E>,
	options: {
		pins?: number
		firstRun?: boolean
		trial?: "Hybrid" | ((url: string) => void)
		runtime?: ReturnType<typeof developmentBrowser>
		/** What the host's desktop does in place of the portable one's stand-ins, and what else it lacks. */
		desktop?: HostAppearance
		/** What the host's pages do of what the platform otherwise lacks (`Transport.features`). */
		features?: Transport["features"]
	} = {},
) =>
	Effect.gen(function* () {
		const { pins, trial, runtime = memoryBrowser() } = options
		const memory = memoryEngine()
		const fs = yield* FileSystem.FileSystem
		const root = yield* fs.makeTempDirectoryScoped({ prefix: "bark-contract-" })
		if (!options.firstRun)
			yield* fs.writeFileString(join(root, "intro.json"), JSON.stringify({ played: true }))
		if (pins)
			yield* fs.writeFileString(
				join(root, savedTabs.name),
				savedTabs.write(
					Array.from({ length: pins }, (_, i) => ({
						zone: "Pinned",
						url: "https://example.org/" + i,
						title: "Example " + i,
						favicon: null,
					})),
				),
			)
		const webKit = memoryEngine()
		const transport = options.features
			? { ...memory.transport, features: options.features }
			: memory.transport
		const host = portableHost(transport, root, false, options.desktop)
		// Chromium is the memory engine on the host's channel, and WebKit the other on a channel of its own,
		// composed as the Rune host composes them (`hybridEngine`).
		const engines =
			trial === "Hybrid"
				? hybridEngine.pipe(
						Layer.provide(
							Layer.merge(
								chromiumFrom(portableEngine(transport, root)),
								webKitFrom(
									portableEngine(webKit.transport, root).pipe(
										Layer.provide(Layer.succeed(PageIds, pageIds(-1))),
									),
								),
							),
						),
					)
				: portableEngine(transport, root).pipe(
						Layer.merge(
							Layer.succeed(
								EngineTrial,
								trial ? { current: "WebKit", open: trial } : undefined,
							),
						),
					)
		const browserLayer = runtime.pipe(Layer.provideMerge(engines.pipe(Layer.provideMerge(host))))
		yield* Effect.gen(function* () {
			const browser = yield* Browser
			yield* check(browser, memory, yield* Engine, webKit, root, yield* Desktop)
		}).pipe(Effect.provide(browserLayer))
		for (const engine of [memory, webKit]) {
			if (engine.live.size || engine.subscriberCount())
				return yield* Effect.die(
					new Error(
						`After shutdown: ${engine.live.size} pages and ${engine.subscriberCount()} listeners still live`,
					),
				)
		}
	}).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.timeout("4 seconds"), Effect.runPromise)
