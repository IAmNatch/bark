import { describe, expect, it } from "vitest"
import { Effect, Fiber, Layer, Stream, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Desktop } from "@bark/engine/desktop"
import { Engine, PageEvent } from "@bark/engine"
import { savedHistory, savedTabs } from "../../saved.ts"
import { applyBrowserUpdate, BrowserUpdate, type BrowserSnapshot, TabId, ShellCommand } from "@bark/protocol"
import { Channel } from "@bark/protocol/channels"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs"
import { Browser } from "../../browser.ts"
import { developmentBrowser } from "../../runtime.ts"
import { memoryEngine } from "./memory.ts"
import { portablePlatform } from "./platform.ts"

const decode = Schema.decodeUnknownSync(BrowserUpdate)

const withBrowser = async (
	check: (
		browser: Browser["Service"],
		memory: ReturnType<typeof memoryEngine>,
		engine: Engine["Service"],
		root: string,
	) => Effect.Effect<void>,
	pins = 0,
	runtime = developmentBrowser(),
) => {
	const memory = memoryEngine()
	const root = mkdtempSync(join(tmpdir(), "bark-contract-"))
	writeFileSync(join(root, "intro.json"), JSON.stringify({ played: true }))
	if (pins)
		writeFileSync(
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
	const browserLayer = runtime.pipe(Layer.provideMerge(portablePlatform(memory.transport, root)))
	try {
		await Effect.runPromise(
			Effect.gen(function* () {
				const browser = yield* Browser
				yield* check(browser, memory, yield* Engine, root)
			}).pipe(Effect.provide(browserLayer), Effect.timeout("4 seconds")),
		)
		expect(memory.live.size).toBe(0)
	} finally {
		rmSync(root, { recursive: true, force: true })
	}
}

describe("Browser with no Electron runtime", () => {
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
			0,
			runtime,
		)
	})
	it("keeps all pins before a batch of removals, without Today or navigation history", () =>
		withBrowser(
			(browser, _memory, _engine, root) =>
				Effect.gen(function* () {
					const [first, second] = browser.state().tabs
					const page = browser.contentsOf(first!.id)!
					while (page.isLoading()) yield* Effect.sleep(1)
					yield* page.loadAndWait("https://changed.example/")
					// The transport has finished. Let the browser consume its navigation events before closing.
					yield* Effect.yieldNow
					expect(page.history().entries).toHaveLength(2)
					browser.openTab("https://unrelated.example/", true, "Today")
					browser.close(first!.id)
					browser.close(second!.id)
					browser.window.close()
					const visits = savedHistory.read(readFileSync(join(root, savedHistory.name), "utf8"))
					expect(visits.some((visit) => visit.url === "https://changed.example/")).toBe(true)
					const previous = savedTabs.read(readFileSync(join(root, "pinned-recovery.json"), "utf8"))
					expect(previous).toMatchObject([
						{ zone: "Pinned", url: "https://changed.example/" },
						{ zone: "Pinned", url: "https://example.org/1" },
					])
					expect(previous.some((entry) => "history" in entry)).toBe(false)
					expect(savedTabs.read(readFileSync(join(root, savedTabs.name), "utf8"))).toMatchObject([
						{ zone: "Today" },
					])
				}),
			2,
		))
	it("sends a bounded settings change with 1,000 pinned tabs and resyncs only the requesting view", () =>
		withBrowser(
			(browser, memory) =>
				Effect.gen(function* () {
					const messages = () =>
						memory.commands.flatMap((cmd) =>
							cmd.op === "message" && cmd.channel === Channel.state
								? [{ id: cmd.id, update: decode(cmd.payload) }]
								: [],
						)
					const view = memory.commands.find((cmd) => cmd.op === "ui")!
					// Wait for the restored document's title and loading status to reach both views.
					const settled = () => {
						const latest = new Map<number, BrowserSnapshot | undefined>()
						for (const { id, update } of messages())
							latest.set(id, applyBrowserUpdate(latest.get(id), update))
						return (
							latest.size === 2 &&
							[...latest.values()].every((item) => {
								const first = item?.state.tabs[0]
								return (
									item?.state.tabs.length === 1000 &&
									first?.title === "example.org" &&
									!first.loading &&
									!first.waking
								)
							})
						)
					}
					while (!settled()) yield* Effect.sleep(10)
					memory.commands.length = 0
					browser.runUserAction("ToggleSidebar", "Ui")
					while (messages().length < 2) yield* Effect.sleep(10)
					const sent = messages()
					expect(sent).toHaveLength(2)
					for (const { update } of sent) {
						expect(update).toMatchObject({
							_tag: "Changes",
							fields: { sidebarVisible: false },
							tabs: [],
						})
						expect(JSON.stringify(update).length).toBeLessThan(150)
					}
					memory.commands.length = 0
					memory.emit({ _tag: "Message", id: view.id, channel: Channel.ready, payload: null })
					while (!messages().length) yield* Effect.sleep(10)
					expect(messages().map((message) => message.id)).toEqual([view.id])
					const refreshed = messages()[0]!.update
					expect(refreshed._tag).toBe("Snapshot")
					expect(applyBrowserUpdate(undefined, refreshed)?.state).toEqual(browser.state())
				}),
			1000,
		))
	it("replays batches of tab edits and rejects gaps or unknown ordered ids", () =>
		withBrowser((browser, memory) =>
			Effect.gen(function* () {
				const ui = memory.commands.find((cmd) => cmd.op === "ui")!

				const updates = () =>
					memory.commands.flatMap((cmd) =>
						cmd.op === "message" && cmd.id === ui.id && cmd.channel === Channel.state
							? [decode(cmd.payload)]
							: [],
					)
				while (!updates().length) yield* Effect.sleep(5)
				let current = updates().reduce<BrowserSnapshot | undefined>(applyBrowserUpdate, undefined)
				memory.commands.length = 0
				const added = browser.openTab("https://new.example/", true, "Today")
				const ready = () => {
					const row = updates()
						.reduce(applyBrowserUpdate, current)
						?.state.tabs.find((tab) => tab.id === added)
					return row?.title === "new.example" && !row.loading && !row.waking
				}
				while (!ready()) yield* Effect.sleep(5)
				const batch = updates()
				expect(batch.length).toBeGreaterThan(0)
				expect(applyBrowserUpdate(undefined, batch[0]!)).toBeUndefined()
				current = batch.reduce(applyBrowserUpdate, current)
				expect(current?.state).toEqual(browser.state())
				const before = current!
				memory.commands.length = 0
				const page = browser.contentsOf(added)!
				memory.emit({ _tag: "Title", id: page.id, title: "updated" })
				while (!updates().length) yield* Effect.sleep(5)
				const edit = updates()[0]!
				expect(edit).toMatchObject({ _tag: "Changes", tabs: [{ id: added, title: "updated" }] })
				expect(applyBrowserUpdate(before, { ...edit, revision: before.revision + 2 })).toBeUndefined()
				current = updates().reduce(applyBrowserUpdate, current)
				expect(current?.state).toEqual(browser.state())
				expect(
					applyBrowserUpdate(current, {
						_tag: "Changes",
						revision: current!.revision + 1,
						fields: {},
						tabs: [],
						order: [TabId.make("missing")],
					}),
				).toBeUndefined()
				memory.commands.length = 0
				browser.close(added)
				while (!updates().length) yield* Effect.sleep(5)
				expect(updates().reduce(applyBrowserUpdate, current)?.state).toEqual(browser.state())
			}),
		))
	it("keeps driven pages behind split panes and ignores late snapshot completion after reselection", () =>
		withBrowser((browser) =>
			Effect.gen(function* () {
				const a = browser.openTab("https://a.example/", true, "Today")
				const b = browser.openTab("https://b.example/", false, "Today")
				const c = browser.openTab("https://c.example/", false, "Today")
				const ids = [a, b, c].map((id) => browser.contentsOf(id)!.id)
				const visible = () =>
					browser.window
						.views()
						.map((view) => view.page.id)
						.filter((id) => ids.includes(id))
				browser.setAgent({ clients: 1, driving: [c] })
				browser.run(ShellCommand.cases.SplitWithTab.make({ id: b, side: "Right" }))
				yield* Effect.sleep(20)
				expect(visible()).toEqual([ids[2], ids[0], ids[1]])
				browser.select(c)
				browser.select(a)
				browser.setAgent({ clients: 0, driving: [] })
				yield* Effect.sleep(20)
				expect(visible()).toEqual([ids[0], ids[1]])
				browser.close(a)
				expect(browser.activeTabId()).toBe(b)
				expect(visible()).toEqual([ids[1]])
			}),
		))
	it("keeps the rest of a group visible when its first tab closes", () =>
		withBrowser((browser) =>
			Effect.sync(() => {
				const first = browser.openTab("https://a.example/", true, "Today")
				const second = browser.openTab("https://b.example/", false, "Today")
				const id = browser.createGroup("Reading", "Blue", [first, second])
				browser.close(first)
				expect(browser.state().groups).toMatchObject([{ id, tabs: [second] }])
				browser.close(second)
				expect(browser.state().groups).toEqual([])
			}),
		))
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
