import { describe, expect, it } from "vitest"
import { Context, Effect, Fiber, Layer, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Desktop } from "@bark/engine/desktop"
import { type CookieDetails, Engine, PageEvent, SessionFailed } from "@bark/engine"
import { ShellCommand } from "@bark/protocol"
import { Channel } from "@bark/protocol/channels"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { Browser } from "../../browser.ts"
import { developmentBrowser } from "../../runtime.ts"
import { EngineTrial, trialUrl } from "../trial.ts"
import { memoryEngine } from "./memory.ts"
import { carryCookies, cookiesForUrl } from "../cookies.ts"
import { portablePlatform, storeIdOf } from "./platform.ts"

/** A memory engine's cookies for a profile, as a session reads and sets them. */
const jarOf = (engine: ReturnType<typeof memoryEngine>, profile: string) => ({
	cookiesFor: (url: string) => Effect.succeed(cookiesForUrl(engine.jars.get(profile) ?? [], url)),
	setCookie: (cookie: CookieDetails) =>
		engine.transport.request({ op: "setCookies", id: 0, profile, store: null, cookies: [cookie] }).pipe(
			Effect.asVoid,
			Effect.mapError((cause) => new SessionFailed({ cause })),
		),
})

const withBrowser = async (
	check: (
		browser: Browser["Service"],
		memory: ReturnType<typeof memoryEngine>,
		engine: Engine["Service"],
		webKit: ReturnType<typeof memoryEngine>,
	) => Effect.Effect<void>,
	options: {
		trial?: "Hybrid" | ((url: string) => void)
		runtime?: ReturnType<typeof developmentBrowser>
	} = {},
) => {
	const { trial, runtime = developmentBrowser() } = options
	const memory = memoryEngine()
	const root = mkdtempSync(join(tmpdir(), "bark-contract-"))
	writeFileSync(join(root, "intro.json"), JSON.stringify({ played: true }))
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
	try {
		await Effect.runPromise(
			Effect.gen(function* () {
				const browser = yield* Browser
				yield* check(browser, memory, yield* Engine, webKit)
			}).pipe(Effect.provide(browserLayer), Effect.timeout("4 seconds")),
		)
		expect(memory.live.size).toBe(0)
		expect(webKit.live.size).toBe(0)
	} finally {
		rmSync(root, { recursive: true, force: true })
	}
}

describe("Browser with no Electron runtime", () => {
	it("toggles the same sheet and replaces the palette when its mode changes", () =>
		withBrowser((browser) =>
			Effect.sync(() => {
				expect(browser.state().engineTrial).toBeUndefined()
				for (const action of [
					"ShowSettings",
					"ShowShortcuts",
					"ShowArchive",
					"SendFeedback",
				] as const) {
					browser.runUserAction(action, "Ui")
					expect(browser.state().overlay).not.toBeNull()
					browser.runUserAction(action, "Ui")
					expect(browser.state().overlay).toBeNull()
				}
				browser.runUserAction("NewTab", "Ui")
				expect(browser.state().overlay).toMatchObject({ _tag: "Palette", mode: "NewTab" })
				browser.runUserAction("OpenLocation", "Ui")
				expect(browser.state().overlay).toMatchObject({ _tag: "Palette", mode: "CurrentTab" })
				browser.runUserAction("OpenLocation", "Ui")
				expect(browser.state().overlay).toBeNull()
			}),
		))

	it("names one WebKit store per profile and browser folder", () => {
		const store = storeIdOf("/profiles/bark", "default")
		expect(store).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
		expect(storeIdOf("/profiles/bark", "default")).toBe(store)
		expect(storeIdOf("/profiles/dev", "default")).not.toBe(store)
		expect(storeIdOf("/profiles/bark", "work")).not.toBe(store)
	})

	it("only hands off web addresses without embedded credentials", () => {
		for (const url of [
			"file:///tmp/a",
			"bark://settings",
			"javascript:void(0)",
			"https://a:b@example.com",
			"data:text/html,test",
			"invalid",
		]) {
			expect(trialUrl(url)).toBeUndefined()
		}
		expect(trialUrl("http://localhost:3000/path?q=1#test")?.href).toBe(
			"http://localhost:3000/path?q=1#test",
		)
	})

	it("replaces only the active page and preserves navigable history in both directions", () =>
		withBrowser(
			(browser, memory) =>
				Effect.gen(function* () {
					const first = browser.openTab("https://first.example/", true, "Today")
					const id = browser.openTab("https://video.example/start", true, "Today")
					const original = browser.contentsOf(id)!
					const other = browser.contentsOf(first)
					yield* Effect.yieldNow
					const target = "https://video.example/watch?id=123#chapter"
					yield* original.loadAndWait(target)
					const order = browser.state().tabs.map((t) => t.id)
					expect(browser.state().engineTrial).toMatchObject({
						current: "Chromium",
						sameWindow: true,
					})
					expect(memory.live.has(original.id)).toBe(true)
					browser.runUserAction("ShowSettings", "Ui")
					expect(browser.state().overlay).toMatchObject({ _tag: "Settings" })
					browser.runUserAction("OpenInOtherEngine", "Ui")
					yield* Effect.yieldNow
					expect(browser.state().overlay).toBeNull()
					const webKit = browser.contentsOf(id)!
					expect(original.isDestroyed()).toBe(true)
					expect(memory.live.has(webKit.id)).toBe(false)
					expect(browser.state().engineTrial?.current).toBe("WebKit")
					expect(webKit.url()).toBe(target)
					expect(webKit.canGoBack()).toBe(true)
					browser.runUserAction("OpenInOtherEngine", "Ui")
					yield* Effect.yieldNow
					const back = browser.contentsOf(id)!
					expect(webKit.isDestroyed()).toBe(true)
					expect(memory.live.has(back.id)).toBe(true)
					expect(browser.activeTabId()).toBe(id)
					expect(browser.contentsOf(first)).toBe(other)
					expect(browser.state().tabs.map((t) => t.id)).toEqual(order)
					expect(back.url()).toBe(target)
					back.goBack()
					yield* Effect.yieldNow
					expect(back.url()).toBe("https://video.example/start")
				}),
			{ trial: "Hybrid" },
		))

	it("opens sites in Chromium, DRM sites in WebKit, and applies site rules to exact origins", () =>
		withBrowser(
			(browser, memory) =>
				Effect.gen(function* () {
					const streaming = browser.openTab("https://www.netflix.com/browse", true, "Today")
					yield* Effect.yieldNow
					expect(memory.live.has(browser.contentsOf(streaming)!.id)).toBe(false)
					expect(browser.state().engineTrial).toMatchObject({
						current: "WebKit",
						siteEngine: "WebKit",
					})
					const url = "https://video.example/watch"
					const first = browser.openTab(url, true, "Today")
					yield* Effect.yieldNow
					expect(memory.live.has(browser.contentsOf(first)!.id)).toBe(true)
					expect(browser.state().engineTrial).toMatchObject({
						current: "Chromium",
						siteEngine: "Chromium",
					})
					browser.runUserAction("ToggleSiteEngine", "Ui")
					yield* Effect.yieldNow
					expect(browser.activeTabId()).toBe(first)
					expect(browser.state().engineTrial).toMatchObject({
						current: "WebKit",
						siteEngine: "WebKit",
					})
					const other = browser.openTab("https://video.example:444/watch", true, "Today")
					yield* Effect.yieldNow
					expect(browser.state().engineTrial?.current).toBe("Chromium")
					browser.run({ _tag: "NavigateTab", id: other, input: url })
					yield* Effect.yieldNow
					expect(browser.state().engineTrial?.current).toBe("WebKit")
					expect(browser.activeTabId()).toBe(other)
					const routed = browser.contentsOf(other)!
					expect(routed.url()).toBe(url)
					expect(routed.canGoBack()).toBe(true)
					routed.goBack()
					yield* Effect.yieldNow
					expect(routed.url()).toBe("https://video.example:444/watch")
					const next = browser.openTab(url, true, "Today")
					yield* Effect.yieldNow
					expect(memory.live.has(browser.contentsOf(next)!.id)).toBe(false)
					browser.runUserAction("NewPrivateProfile", "Ui")
					while (!browser.privateOnScreen()) yield* Effect.sleep(1)
					browser.openTab("https://private.example/", true, "Today")
					yield* Effect.yieldNow
					const count = memory.commands.filter((c) => c.op === "create").length
					browser.runUserAction("OpenInOtherEngine", "Ui")
					browser.runUserAction("ToggleSiteEngine", "Ui")
					expect(browser.state().engineTrial).toMatchObject({ origin: null, siteEngine: null })
					expect(memory.commands.filter((c) => c.op === "create")).toHaveLength(count)
					browser.runUserAction("ClosePrivateProfile", "Ui")
					while (browser.privateOnScreen()) yield* Effect.sleep(1)
					expect(browser.state().engineTrial?.siteEngine).toBe("WebKit")
				}),
			{ trial: "Hybrid" },
		))

	it("carries a site's cookies into WebKit without undoing its sign-in, and back on a switch", () =>
		withBrowser(
			(browser, memory, _engine, webKit) =>
				Effect.gen(function* () {
					const login = (value: string, name = "login"): CookieDetails => ({
						url: "https://www.netflix.com/",
						name,
						value,
						domain: ".netflix.com",
						path: "/",
						secure: true,
						httpOnly: true,
						sameSite: "lax",
					})
					const valueIn = (engine: ReturnType<typeof memoryEngine>, name = "login") =>
						engine.jars.get("default")?.find((cookie) => cookie.name === name)?.value
					memory.jars.set("default", [login("chromium"), login("chromium", "locale")])
					webKit.jars.set("default", [login("webkit")])
					const id = browser.openTab("https://www.netflix.com/browse", true, "Today")
					while (browser.contentsOf(id)?.url() !== "https://www.netflix.com/browse")
						yield* Effect.sleep(1)
					expect(browser.state().engineTrial?.current).toBe("WebKit")
					expect(valueIn(webKit)).toBe("webkit")
					expect(valueIn(webKit, "locale")).toBe("chromium")
					browser.runUserAction("OpenInOtherEngine", "Ui")
					while (browser.state().engineTrial?.current !== "Chromium") yield* Effect.sleep(1)
					while (valueIn(memory) !== "webkit") yield* Effect.sleep(1)
				}),
			{ trial: "Hybrid" },
		))

	it("routes only opted-in origins and never hands off a private tab", async () => {
		const opened: string[] = []
		await withBrowser(
			(browser, memory) =>
				Effect.gen(function* () {
					const first = browser.openTab("https://video.example/watch", true, "Today")
					yield* Effect.yieldNow
					const page = browser.contentsOf(first)!
					memory.emit({ _tag: "InPage", id: page.id, url: "https://video.example/watch#2" })
					browser.runUserAction("OpenInOtherEngine", "Ui")
					expect(opened).toEqual(["https://video.example/watch#2"])
					browser.runUserAction("ToggleSiteEngine", "Ui")
					browser.run({ _tag: "NavigateTab", id: first, input: "https://video.example/next" })
					expect(opened.at(-1)).toBe("https://video.example/next")
					expect(page.url()).toBe("https://video.example/watch#2")
					browser.run({ _tag: "OpenTab", input: "https://video.example:444/next" })
					expect(browser.activeTabId()).not.toBe(first)
					browser.runUserAction("NewPrivateProfile", "Ui")
					while (!browser.privateOnScreen()) yield* Effect.sleep(1)
					browser.run({ _tag: "OpenTab", input: "https://video.example/private" })
					yield* Effect.yieldNow
					browser.runUserAction("OpenInOtherEngine", "Ui")
					expect(browser.state().engineTrial?.origin).toBeNull()
					browser.runUserAction("ClosePrivateProfile", "Ui")
					while (browser.privateOnScreen()) yield* Effect.sleep(1)
					browser.select(first)
					browser.runUserAction("ToggleSiteEngine", "Ui")
					browser.run({ _tag: "OpenTab", input: "https://video.example/reset" })
					expect(opened).toHaveLength(2)
				}),
			{ trial: (url) => opened.push(url) },
		)
	})

	it("opts in to beta updates and can return to stable", () =>
		withBrowser((browser) =>
			Effect.sync(() => {
				expect(browser.state().betaUpdates).toBe(false)
				browser.run(ShellCommand.cases.SetBetaUpdates.make({ enabled: true }))
				expect(browser.state().betaUpdates).toBe(true)
				browser.run(ShellCommand.cases.SetBetaUpdates.make({ enabled: false }))
				expect(browser.state().betaUpdates).toBe(false)
			}),
		))

	it("resamples memory, protects splits, agents and busy pages, then wakes with history", () => {
		let available = 4 * 1024 ** 3
		const frozen = new Set<number>()
		const runtime = developmentBrowser().pipe(
			Layer.updateService(Desktop, (desktop) => ({
				...desktop,
				memory: () => ({ total: 8 * 1024 ** 3, available }),
			})),
			Layer.updateService(Engine, (engine) => ({
				...engine,
				createPageView: (session) => {
					const view = engine.createPageView(session)
					const { page } = view
					return {
						...view,
						page: {
							...page,
							isInUse: () => page.url().includes("draft.example"),
							isDevToolsOpen: () => page.url().includes("inspect.example"),
							freezing: {
								isFrozen: () => frozen.has(page.id),
								freeze: () => frozen.add(page.id),
								resume: () => frozen.delete(page.id),
							},
						},
					}
				},
			})),
			Layer.provideMerge(TestClock.layer()),
		)
		return withBrowser(
			(browser) =>
				Effect.gen(function* () {
					const open = (site: string) =>
						browser.openTab("https://" + site + ".example/", true, "Today")
					const cold = open("first")
					const page = browser.contentsOf(cold)!
					yield* Effect.yieldNow
					yield* page.loadAndWait("https://second.example/")
					const draft = open("draft")
					const inspect = open("inspect")
					const driven = open("agent")
					browser.setAgent({ clients: 1, driving: [driven] })
					const left = open("left")
					const right = open("right")
					browser.run(ShellCommand.cases.SplitWithTab.make({ id: left, side: "Left" }))
					yield* Effect.yieldNow
					yield* TestClock.adjust("5 minutes")
					expect(frozen.has(page.id)).toBe(true)
					expect(page.isDestroyed()).toBe(false)
					browser.setAgent({ clients: 1, driving: [driven, cold] })
					expect(frozen.has(page.id)).toBe(false)
					browser.setAgent({ clients: 1, driving: [driven] })
					available = 0
					yield* TestClock.adjust("1 minute")
					expect(page.isDestroyed()).toBe(true)
					const tabs = browser.state().tabs
					for (const id of [draft, inspect, driven, left, right])
						expect(tabs.find((tab) => tab.id === id)?.asleep).toBe(false)
					expect(tabs.find((tab) => tab.id === cold)).toMatchObject({
						asleep: true,
						url: "https://second.example/",
						canGoBack: true,
					})
					browser.select(cold)
					expect(browser.state().tabs.find((tab) => tab.id === cold)).toMatchObject({
						asleep: false,
						waking: true,
					})
					const restored = browser.contentsOf(cold)!
					yield* Effect.yieldNow
					expect(restored.url()).toBe("https://second.example/")
					restored.goBack()
					yield* Effect.yieldNow
					expect(restored.url()).toBe("https://first.example/")
				}),
			{ runtime },
		)
	})
	it("keeps failed extension installs with the initiating profile", () =>
		withBrowser((browser) =>
			Effect.gen(function* () {
				const first = browser.state().activeProfileId
				browser.runUserAction("NewProfile", "Ui")
				while (browser.state().activeProfileId === first) yield* Effect.sleep(1)
				const second = browser.state().activeProfileId
				const id = "test-extension"
				// The portable engine always fails installation, without contacting the store.
				browser.run(ShellCommand.cases.InstallExtension.make({ id }))
				expect(browser.state().extensionInstall).toMatchObject({ _tag: "Failed", id })
				browser.run(ShellCommand.cases.SelectProfile.make({ id: first }))
				expect(browser.state().extensionInstall).toBeNull()
				browser.run(ShellCommand.cases.InstallExtension.make({ id: "another-extension" }))
				expect(browser.state().extensionInstall).toMatchObject({
					_tag: "Failed",
					id: "another-extension",
				})
				browser.run(ShellCommand.cases.SelectProfile.make({ id: second }))
				expect(browser.state().extensionInstall).toMatchObject({ _tag: "Failed", id })
			}),
		))
	it("queues work until ready, handles crashes, and never resurrects a closed page", () =>
		withBrowser((browser, memory, engine) =>
			Effect.gen(function* () {
				expect(browser.state().supportsExtensions).toBe(false)
				expect(engine.automation).toBeUndefined()
				memory.delayViews()
				const url = "https://first.example/"
				const id = browser.openTab(url, true, "Today")
				const page = browser.contentsOf(id)!
				expect(memory.commands.some((cmd) => cmd.id === page.id && cmd.op === "navigate")).toBe(false)
				memory.emit({ _tag: "Ready", id: page.id })
				yield* Effect.yieldNow
				expect(page.url()).toBe(url)
				memory.emit({ _tag: "Crash", id: page.id })
				yield* Effect.yieldNow
				expect(browser.state().tabs.find((t) => t.id === id)?.problem?._tag).toBe("Crashed")
				const late = browser.openTab("https://late.example/", true, "Today")
				const pending = browser.contentsOf(late)!
				browser.close(late)
				memory.emit({ _tag: "Ready", id: pending.id })
				expect(memory.commands.some((cmd) => cmd.id === pending.id && cmd.op === "navigate")).toBe(
					false,
				)
				expect(yield* Stream.runCollect(pending.events)).toEqual([PageEvent.Destroyed()])
			}),
		))
	it("fails queued queries when creation fails and drops a late acknowledgement", () =>
		withBrowser((browser, memory, engine) =>
			Effect.gen(function* () {
				memory.delayViews()
				const view = engine.createPageView(browser.session())
				const id = view.page.id
				view.page.load("https://pending.example/")
				const script = yield* Effect.forkChild(Effect.flip(view.page.run("1")).pipe(Effect.orDie))
				yield* Effect.yieldNow
				memory.emit({ _tag: "Failed", id, message: "Native view unavailable" })
				expect((yield* Effect.flip(view.ready).pipe(Effect.orDie))._tag).toBe("ViewFailed")
				expect((yield* Fiber.join(script))._tag).toBe("ScriptFailed")
				expect((yield* Effect.flip(view.page.capture).pipe(Effect.orDie))._tag).toBe("CaptureFailed")
				memory.emit({ _tag: "Ready", id })
				expect(
					memory.commands.some((command) => command.id === id && command.op === "navigate"),
				).toBe(false)
				expect(view.page.isLoading()).toBe(false)
				view.page.close()
			}),
		))
	it("isolates untrusted messages and restores history in a fresh view", () =>
		withBrowser((browser, memory, engine) =>
			Effect.gen(function* () {
				const id = browser.openTab("https://first.example/", true, "Today")
				const page = browser.contentsOf(id)!
				yield* Effect.yieldNow
				memory.emit({
					_tag: "Message",
					id: page.id,
					channel: Channel.command,
					payload: { _tag: "RemoveTab", id },
				})
				yield* page.loadAndWait("https://second.example/")
				expect(browser.contentsOf(id)).toBe(page)
				const saved = page.history()
				browser.close(id)
				const replacement = engine.createPageView(browser.session())
				replacement.page.restore(saved)
				yield* Effect.yieldNow
				expect(replacement.page.url()).toBe("https://second.example/")
				replacement.page.goBack()
				yield* Effect.yieldNow
				expect(replacement.page.url()).toBe("https://first.example/")
				expect(replacement.page.canGoForward()).toBe(true)
			}),
		))
	it("releases the private session and its pages on every retirement", () =>
		withBrowser((browser, memory) =>
			Effect.gen(function* () {
				const original = browser.session()
				for (let n = 0; n < 3; n++) {
					browser.runUserAction("NewPrivateProfile", "Ui")
					while (!browser.privateOnScreen()) yield* Effect.sleep(1)
					const session = browser.session()
					expect(session.profile).not.toBe(original.profile)
					const id = browser.openTab("https://private.example/", true, "Today")
					expect(browser.contentsOf(id)).toBeUndefined()
					const page = memory.commands.find(
						(cmd) => cmd.op === "create" && cmd.profile === session.profile,
					)!
					browser.runUserAction("ClosePrivateProfile", "Ui")
					while (
						!memory.commands.some((cmd) => cmd.op === "retire" && cmd.profile === session.profile)
					)
						yield* Effect.sleep(1)
					expect(memory.live.has(page.id)).toBe(false)
					expect(browser.session()).toBe(original)
				}
			}),
		))
})
