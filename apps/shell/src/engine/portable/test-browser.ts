import * as NodeServices from "@effect/platform-node/NodeServices"
import { Effect, FileSystem, Layer } from "effect"
import { Engine, type EngineName, EngineTrial } from "@bark/engine"
import { Desktop } from "@bark/engine/desktop"
import { savedTabs } from "../../saved.ts"
import { savedSiteEngines } from "../../site-engines.ts"
import { join } from "node:path"
import { emptyImports } from "../trial/empty-imports.ts"
import { CommandLineTool } from "../../cli-install.ts"
import { GitHub } from "../../github.ts"
import { Feedback } from "../../feedback.ts"
import { Haptics } from "../../haptics.ts"
import { Browser } from "../../browser.ts"
import { developmentBrowser } from "../../runtime.ts"
import { memoryEngine } from "./memory.ts"
import { memoryNative } from "./memory-native.ts"
import { nativeLayers, portablePlatform } from "./platform.ts"
import { chromium as chromiumEngine } from "../chromium/engine.ts"
import type { NativeEngine } from "./native.ts"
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

/**
 * Each contract gets fresh stores and pages. Close the engines before removing the profile.
 *
 * `memory` is the host's: its windows and its UI, and the pages of its one engine. With `engines`, the
 * platform has those engines in that order, made as the Rune host makes them (`nativeLayers`), each on a
 * channel of one native line with one table of serials (`memoryNative`): Chromium's pages on `chromium`,
 * through Chromium's own adapter, and WebKit's on `memory`, as one native process draws both its windows
 * and WebKit's pages. Otherwise `chromium` carries nothing.
 */
export const withBrowser = <E>(
	check: (
		browser: Browser["Service"],
		memory: ReturnType<typeof memoryEngine>,
		engine: Engine["Service"],
		root: string,
		desktop: Desktop["Service"],
		chromium: ReturnType<typeof memoryEngine>,
	) => Effect.Effect<void, E>,
	options: {
		pins?: number
		firstRun?: boolean
		/** The engines the platform has, the browser's first: one, or Chromium then WebKit. */
		engines?: readonly [EngineName] | readonly ["Chromium", "WebKit"]
		/** The engine each site's rule names, as the person chose it (`site-engines.json`). */
		siteEngines?: Readonly<Record<string, EngineName>>
		/** A trial window of WebKit whose other engine `open`s a page. */
		trial?: (url: string) => void
		runtime?: ReturnType<typeof developmentBrowser>
		/** What the host's desktop does in place of the portable one's stand-ins, and what else it lacks. */
		desktop?: Parameters<typeof portablePlatform>[4]
		/** What the host's pages do of what the platform otherwise lacks (`Transport.features`). */
		features?: Transport["features"]
		uiDevTools?: boolean
	} = {},
) =>
	Effect.gen(function* () {
		const { pins, trial, runtime = memoryBrowser() } = options
		const memory = memoryEngine()
		const chromium = memoryEngine()
		const fs = yield* FileSystem.FileSystem
		const root = yield* fs.makeTempDirectoryScoped({ prefix: "bark-contract-" })
		if (!options.firstRun)
			yield* fs.writeFileString(join(root, "intro.json"), JSON.stringify({ played: true }))
		if (options.siteEngines)
			yield* fs.writeFileString(
				join(root, savedSiteEngines.name),
				savedSiteEngines.write(new Map(Object.entries(options.siteEngines))),
			)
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
		const host = { ...memory.transport, features: options.features, uiDevTools: options.uiDevTools }
		/** WebKit's adapter on the memory host: what its pages do is what the host's do. */
		const webKitEngine: NativeEngine<"WebKit"> = {
			name: "WebKit",
			isolatedWorlds: host.isolatedWorlds,
			features: host.features,
		}
		const adapters = (options.engines ?? []).map((name) =>
			name === "Chromium"
				? { engine: chromiumEngine, pages: chromium }
				: { engine: webKitEngine, pages: memory },
		)
		const line = options.engines && memoryNative(memory, adapters)
		const platform = line
			? nativeLayers({
					chrome: host,
					host: { root, persistent: false, idStep: 1 },
					engines: adapters.map(({ engine }) => line.pages(engine, root)),
					desktop: options.desktop,
				})
			: portablePlatform(host, root, 1, false, options.desktop)
		const browserLayer = runtime.pipe(
			Layer.provideMerge(platform),
			// A trial window of WebKit, whose other engine is another app.
			Layer.provideMerge(
				trial ? Layer.succeed(EngineTrial, { current: "WebKit", open: trial }) : Layer.empty,
			),
		)
		yield* Effect.gen(function* () {
			const browser = yield* Browser
			yield* check(browser, memory, yield* Engine, root, yield* Desktop, chromium)
		}).pipe(Effect.provide(browserLayer))
		line?.close()
		for (const line of [memory, chromium])
			if (line.live.size || line.subscriberCount())
				return yield* Effect.die(
					new Error(
						`After shutdown: ${line.live.size} pages and ${line.subscriberCount()} listeners still live`,
					),
				)
	}).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.timeout("4 seconds"), Effect.runPromise)
