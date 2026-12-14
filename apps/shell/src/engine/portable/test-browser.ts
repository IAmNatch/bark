import * as NodeServices from "@effect/platform-node/NodeServices"
import { Effect, FileSystem, Layer } from "effect"
import { Engine } from "@bark/engine"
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

/** Each contract gets fresh stores and pages. Close the engine before removing the profile. */
export const withBrowser = <E>(
	check: (
		browser: Browser["Service"],
		memory: ReturnType<typeof memoryEngine>,
		engine: Engine["Service"],
		root: string,
		desktop: Desktop["Service"],
	) => Effect.Effect<void, E>,
	options: {
		pins?: number
		firstRun?: boolean
		runtime?: ReturnType<typeof developmentBrowser>
		/** What the host's desktop does in place of the portable one's stand-ins, and what else it lacks. */
		desktop?: Parameters<typeof portablePlatform>[4]
		/** What the host's pages do of what the platform otherwise lacks (`Transport.features`). */
		features?: Transport["features"]
		uiDevTools?: boolean
	} = {},
) =>
	Effect.gen(function* () {
		const { pins, runtime = memoryBrowser() } = options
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
		const browserLayer = runtime.pipe(
			Layer.provideMerge(
				portablePlatform(
					{ ...memory.transport, features: options.features, uiDevTools: options.uiDevTools },
					root,
					1,
					false,
					options.desktop,
				),
			),
		)
		yield* Effect.gen(function* () {
			const browser = yield* Browser
			yield* check(browser, memory, yield* Engine, root, yield* Desktop)
		}).pipe(Effect.provide(browserLayer))
		if (memory.live.size || memory.subscriberCount())
			return yield* Effect.die(
				new Error(
					`After shutdown: ${memory.live.size} pages and ${memory.subscriberCount()} listeners still live`,
				),
			)
	}).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.timeout("4 seconds"), Effect.runPromise)
