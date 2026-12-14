import * as NodeServices from "@effect/platform-node/NodeServices"
import { Effect, FileSystem, Layer } from "effect"
import { Engine } from "@bark/engine"
import { Desktop } from "@bark/engine/desktop"
import type { History } from "@bark/protocol"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { savedHistory, savedTabs } from "../../saved.ts"
import { Storage, isInside } from "../../storage.ts"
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

/**
 * A fresh overlay for profile documents in a single browser session. Read seeded files
 * from the temporary directory and keep subsequent saves in memory. Downloads, snapshots
 * and other file operations still use the real filesystem.
 */
export const volatileProfiles = Layer.effect(
	Storage,
	Storage.useSync((disk) => {
		const documents = new Map<string, string>()
		const sealed = new Set<string>()
		const saveNow = (path: string, text: string) => {
			for (const dir of sealed) if (isInside(path, dir)) return false
			documents.set(path, text)
			return true
		}
		const forget = (dir: string) => {
			for (const path of documents.keys()) if (isInside(path, dir)) documents.delete(path)
		}
		return Storage.of({
			...disk,
			load: (path, readable) =>
				Effect.suspend(() => {
					const text = documents.get(path)
					return text === undefined && existsSync(path)
						? disk.load(path, readable)
						: Effect.succeed(text)
				}),
			saveNow,
			save: (path, text) => Effect.sync(() => saveNow(path, text)),
			read: (path) =>
				Effect.suspend(() =>
					documents.has(path) ? Effect.succeed(documents.get(path)) : disk.read(path),
				),
			seal: (dir) => {
				sealed.add(dir)
				disk.seal(dir)
			},
			remove: (path) =>
				Effect.sync(() => documents.delete(path)).pipe(Effect.andThen(disk.remove(path))),
			removeDirectory: (dir) =>
				Effect.sync(() => forget(dir)).pipe(Effect.andThen(disk.removeDirectory(dir))),
		})
	}),
).pipe(Layer.provide(Storage.layer))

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

type BrowserCheck<E> = (
	browser: Browser["Service"],
	memory: ReturnType<typeof memoryEngine>,
	engine: Engine["Service"],
	root: string,
	desktop: Desktop["Service"],
) => Effect.Effect<void, E>

/** Each contract gets fresh stores and pages. Close the engine before removing the profile. */
export const withBrowser = <E>(
	check: BrowserCheck<E>,
	options: {
		/** Rebuild the engine and browser over the same files after the first scope closes. */
		afterRestart?: BrowserCheck<E>
		pins?: number
		history?: History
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
		const fs = yield* FileSystem.FileSystem
		const root = yield* fs.makeTempDirectoryScoped({ prefix: "bark-contract-" })
		if (!options.firstRun)
			yield* fs.writeFileString(join(root, "intro.json"), JSON.stringify({ played: true }))
		if (options.history)
			yield* fs.writeFileString(join(root, savedHistory.name), savedHistory.write(options.history))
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
		for (const run of [check, options.afterRestart]) {
			if (!run) continue
			const memory = memoryEngine()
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
				const desktop = yield* Desktop
				yield* run(browser, memory, yield* Engine, root, desktop)
				if (run === check && options.afterRestart) {
					desktop.quit()
					yield* desktop.quitGone
				}
			}).pipe(Effect.provide(browserLayer))
			if (memory.live.size || memory.subscriberCount())
				return yield* Effect.die(
					new Error(
						`After shutdown: ${memory.live.size} pages and ${memory.subscriberCount()} listeners still live`,
					),
				)
		}
	}).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.timeout("4 seconds"), Effect.runPromise)
