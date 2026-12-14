import * as NodeServices from "@effect/platform-node/NodeServices"
import { Effect, FileSystem, Layer } from "effect"
import { Engine, EngineTrial } from "@bark/engine"
import { Desktop } from "@bark/engine/desktop"
import { savedTabs } from "../../saved.ts"
import { join } from "node:path"
import { emptyImports } from "../trial/empty-imports.ts"
import { CommandLineTool } from "../../cli-install.ts"
import { GitHub } from "../../github.ts"
import { Feedback } from "../../feedback.ts"
import { Haptics } from "../../haptics.ts"
import { Browser } from "../../browser.ts"
import { developmentBrowser } from "../../runtime.ts"
import { memoryEngine } from "./memory.ts"
import { portablePlatform } from "./platform.ts"
import { chromiumBesideWebKit } from "../hybrid.ts"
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
 * `memory` is the host's line: its windows, its UI and the pages of its engine. With `trial: "Hybrid"` that
 * engine is WebKit's, and Chromium's pages are on a line of their own beside it (`chromium`), composed as
 * the Rune host composes them (`chromiumBesideWebKit`); otherwise `chromium` carries nothing.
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
		/** Chromium beside WebKit (`Hybrid`), or a trial window of WebKit whose other engine `open`s a page. */
		trial?: "Hybrid" | ((url: string) => void)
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
		const browserLayer = runtime.pipe(
			Layer.provideMerge(
				portablePlatform(
					{ ...memory.transport, features: options.features, uiDevTools: options.uiDevTools },
					root,
					1,
					false,
					options.desktop,
					undefined,
					trial === "Hybrid" ? chromiumBesideWebKit({}, {}, chromium.transport) : undefined,
				),
			),
			// A trial window of WebKit, whose other engine is another app.
			Layer.provideMerge(
				typeof trial === "function"
					? Layer.succeed(EngineTrial, { current: "WebKit", open: trial })
					: Layer.empty,
			),
		)
		yield* Effect.gen(function* () {
			const browser = yield* Browser
			yield* check(browser, memory, yield* Engine, root, yield* Desktop, chromium)
		}).pipe(Effect.provide(browserLayer))
		for (const line of [memory, chromium])
			if (line.live.size || line.subscriberCount())
				return yield* Effect.die(
					new Error(
						`After shutdown: ${line.live.size} pages and ${line.subscriberCount()} listeners still live`,
					),
				)
	}).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.timeout("4 seconds"), Effect.runPromise)
