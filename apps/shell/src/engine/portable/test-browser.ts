import * as NodeServices from "@effect/platform-node/NodeServices"
import { Context, Effect, FileSystem, Layer } from "effect"
import { type CookieDetails, Engine, SessionFailed } from "@bark/engine"
import { savedTabs } from "../../saved.ts"
import { join } from "node:path"
import { ArcImport, ChromiumImport } from "@bark/protocol"
import { Arc } from "../../arc-import.ts"
import { Chromium } from "../../chromium-import.ts"
import { CommandLineTool } from "../../cli-install.ts"
import { GitHub } from "../../github.ts"
import { Feedback } from "../../feedback.ts"
import { Haptics } from "../../haptics.ts"
import { Browser } from "../../browser.ts"
import { developmentBrowser } from "../../runtime.ts"
import { EngineTrial } from "../trial.ts"
import { memoryEngine } from "./memory.ts"
import { carryCookies, cookiesForUrl } from "../cookies.ts"
import { portablePlatform } from "./platform.ts"

/** A memory engine's cookies for a profile, as a session reads and sets them. */
const jarOf = (engine: ReturnType<typeof memoryEngine>, profile: string) => ({
	cookiesFor: (url: string) => Effect.succeed(cookiesForUrl(engine.jars.get(profile) ?? [], url)),
	setCookie: (cookie: CookieDetails) =>
		engine.transport.request({ op: "setCookies", id: 0, profile, store: null, cookies: [cookie] }).pipe(
			Effect.asVoid,
			Effect.mapError((cause) => new SessionFailed({ cause })),
		),
})

/** Keep local profiles, credentials and OS integrations out of portable tests. */
export const memoryBrowser = (services?: Parameters<typeof developmentBrowser>[1]) =>
	developmentBrowser("about:blank", {
		arc: Layer.succeed(Arc, {
			directory: Effect.succeedNone,
			sidebarFile: Effect.succeedNone,
			readLibrary: () => Effect.succeed(ArcImport.cases.NotFound.make({})),
			importCookies: () => Effect.succeed(0),
		}),
		chromium: Layer.succeed(Chromium, {
			scan: Effect.succeed(ChromiumImport.cases.Ready.make({ profiles: [] })),
			readBookmarks: () => Effect.succeed([]),
			readHistory: () => Effect.succeed([]),
		}),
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
	) => Effect.Effect<void, E>,
	options: {
		/** Reuse a test-owned directory to exercise startup after a previous window closed. */
		root?: string
		pins?: number
		trial?: "Hybrid" | ((url: string) => void)
		runtime?: ReturnType<typeof developmentBrowser>
	} = {},
) =>
	Effect.gen(function* () {
		const { pins, trial, runtime = memoryBrowser() } = options
		const memory = memoryEngine()
		const fs = yield* FileSystem.FileSystem
		const root = options.root ?? (yield* fs.makeTempDirectoryScoped({ prefix: "bark-contract-" }))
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
		const switching =
			trial === "Hybrid"
				? Layer.effect(
						EngineTrial,
						Effect.gen(function* () {
							const context = yield* Layer.build(portablePlatform(webKit.transport, root, -1))
							return {
								current: "Hybrid" as const,
								isChromium: (view) => memory.live.has(view.page.id),
								createWebKit: Context.get(context, Engine).createPageView,
								carryCookies: (session, url, to, mode) => {
									const [from, into] = to === "WebKit" ? [memory, webKit] : [webKit, memory]
									return carryCookies(
										jarOf(from, session.profile),
										jarOf(into, session.profile),
										url,
										mode,
									)
								},
							}
						}),
					)
				: Layer.succeed(EngineTrial, trial ? { current: "WebKit", open: trial } : undefined)
		const browserLayer = runtime.pipe(
			Layer.provideMerge(portablePlatform(memory.transport, root)),
			Layer.provide(switching),
		)
		yield* Effect.gen(function* () {
			const browser = yield* Browser
			yield* check(browser, memory, yield* Engine, webKit, root)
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
