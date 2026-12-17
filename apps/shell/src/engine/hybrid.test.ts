import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { Effect, Layer, Option, Stream } from "effect"
import { ShellCommand } from "@bark/protocol"
import { type CookieDetails, DevToolsEvent } from "@bark/engine"
import { webAddress } from "../web-address.ts"
import { chromium } from "./chromium/engine.ts"
import type { memoryEngine } from "./portable/memory.ts"
import { nativeLine } from "./portable/native.ts"
import { engines } from "./portable/platform.ts"
import { withBrowser } from "./portable/test-browser.ts"
import type { Event, PageTransportDefinition } from "./portable/transport.ts"
import { webKit } from "./webkit/bridge.ts"

const until = (ready: () => boolean) =>
	Effect.gen(function* () {
		while (!ready()) yield* Effect.sleep(1)
	})

/**
 * The native process's line as the Rune host has it, keeping what the shell wrote: the host's on its
 * untagged lines, and each engine's pages on a channel of their own, on the lines that carry its tag.
 */
const pipe = () => {
	const written: Array<Record<string, unknown>> = []
	// SAFETY: every line the shell writes is a JSON object; read back as the native side would.
	const line = nativeLine(
		(said) => void written.push(JSON.parse(said) as Record<string, unknown>),
		() => {},
	)
	const chromiumLine = line.pages(chromium, "/bark").transport
	const webKitLine = line.pages(webKit, "/bark").transport
	const heard = { webKit: [] as Array<Event>, chromium: [] as Array<Event>, host: [] as Array<Event> }
	webKitLine.listen((event) => heard.webKit.push(event))
	chromiumLine.listen((event) => heard.chromium.push(event))
	line.chromeEvents.listen((event) => heard.host.push(event))
	return {
		written,
		line,
		chromium: chromiumLine,
		webKit: webKitLine,
		heard,
		say: (said: Readonly<Record<string, unknown>>) => line.receive(JSON.stringify(said)),
	}
}

describe("one native line, a channel for each engine", () => {
	it("names each engine, and Chromium's folder, on everything sent on its channel, whatever it is", () => {
		const { written, chromium, webKit } = pipe()
		const named = { engine: "chromium", root: join("/bark", "Chromium") }
		chromium.send({ op: "bounds", id: 1, rect: { x: 0, y: 0, width: 10, height: 10 } })
		chromium.send({ op: "permission", id: 1, serial: 1, value: true })
		chromium.send({ op: "downloadCancel", id: 0, download: 3 })
		webKit.send({ op: "downloadCancel", id: 0, download: 3 })
		expect(written).toEqual([
			{ op: "bounds", id: 1, rect: { x: 0, y: 0, width: 10, height: 10 }, ...named },
			{ op: "permission", id: 1, serial: 1, value: true, ...named },
			{ op: "downloadCancel", id: 0, download: 3, ...named },
			{ op: "downloadCancel", id: 0, download: 3, engine: "webkit" },
		])
	})

	it("gives each event to the engine that names it, whatever its id, and an untagged one to the host", () => {
		const { heard, say } = pipe()
		say({ _tag: "Focus", id: 1, engine: "chromium" })
		say({
			_tag: "Download",
			id: 4,
			profile: "default",
			url: "https://a.example/f",
			name: "f",
			engine: "chromium",
		})
		// A window's event is the host's: a line that names an engine never speaks for one.
		say({ _tag: "Key", id: 1, active: true, engine: "chromium" })
		say({ _tag: "Key", id: 1, active: true, engine: "webkit" })
		say({ _tag: "Focus", id: 2, engine: "webkit" })
		say({
			_tag: "Download",
			id: 4,
			profile: "default",
			url: "https://a.example/g",
			name: "g",
			engine: "webkit",
		})
		// An untagged line is the host's: a page's event on it is nobody's, and an engine not here hears none.
		say({ _tag: "Focus", id: 3 })
		say({ _tag: "Focus", id: 3, engine: "gecko" })
		say({ _tag: "Key", id: 1, active: false })
		expect(heard.chromium.map((event) => `${event._tag} ${event.id}`)).toEqual(["Focus 1", "Download 4"])
		expect(heard.webKit.map((event) => `${event._tag} ${event.id}`)).toEqual(["Focus 2", "Download 4"])
		expect(heard.host.map((event) => `${event._tag} ${event.id}`)).toEqual(["Key 1"])
	})

	it("puts WebKit's words in the browser's only for WebKit's pages", () => {
		const { heard, say } = pipe()
		const untrusted = {
			_tag: "Certificate",
			serial: 1,
			url: "https://a.example/",
			fingerprint: "",
			mainFrame: true,
		}
		say({ ...untrusted, id: 2, error: "untrusted", code: -67843, engine: "webkit" })
		say({ ...untrusted, id: 1, error: "net::ERR_CERT_DATE_INVALID", engine: "chromium" })
		expect(heard.webKit).toMatchObject([{ error: "net::ERR_CERT_AUTHORITY_INVALID" }])
		expect(heard.chromium).toMatchObject([{ error: "net::ERR_CERT_DATE_INVALID" }])
	})

	it("answers each request from the line's one table, and only from a line of whoever asked", async () => {
		const { written, chromium, webKit, line, say } = pipe()
		const asked = Effect.runPromise(
			chromium.request({ op: "cookies", id: 0, profile: "default", store: null }),
		)
		const askedWebKit = Effect.runPromise(
			webKit.request({ op: "cookies", id: 0, profile: "default", store: null }),
		)
		const askedHost = Effect.runPromise(line.ask({ op: "isDefaultBrowser", id: 0 }))
		expect(written[0]).toMatchObject({
			op: "cookies",
			engine: "chromium",
			root: join("/bark", "Chromium"),
		})
		expect(written[1]).toMatchObject({ op: "cookies", engine: "webkit" })
		expect(written[2]).not.toHaveProperty("engine")
		const [chromiumSerial, webKitSerial, hostSerial] = written.map((each) => each.serial)
		expect(new Set([chromiumSerial, webKitSerial, hostSerial]).size).toBe(3)
		// Each answer said by another settles nothing.
		say({ _tag: "Result", id: chromiumSerial, value: ["wrong"] })
		say({ _tag: "Result", id: chromiumSerial, value: ["wrong"], engine: "webkit" })
		say({ _tag: "Result", id: webKitSerial, value: ["wrong"], engine: "chromium" })
		say({ _tag: "Result", id: hostSerial, value: "wrong", engine: "webkit" })
		say({ _tag: "Result", id: chromiumSerial, value: [], engine: "chromium" })
		say({ _tag: "Result", id: webKitSerial, value: [1], engine: "webkit" })
		say({ _tag: "Result", id: hostSerial, value: true })
		expect(await asked).toEqual([])
		expect(await askedWebKit).toEqual([1])
		expect(await askedHost).toBe(true)
	})

	it("gives a driven Chromium page's protocol events to Chromium's pages alone, never from the host", () => {
		const { heard, say } = pipe()
		const event = {
			_tag: "Protocol",
			id: 3,
			method: "Target.attachedToTarget",
			params: { sessionId: "S" },
			sessionId: "P",
		}
		say({ ...event, engine: "chromium" })
		say(event)
		expect(heard.chromium).toEqual([event])
		expect(heard.host).toEqual([])
		expect(heard.webKit).toEqual([])
	})

	it("has each engine on the line once", () => {
		const { line } = pipe()
		expect(() => line.pages(webKit, "/bark")).toThrow("WebKit is on the native line already")
	})
})

describe("a platform's engines", () => {
	// SAFETY: a line no engine is ever built over: only the names in the list are read.
	const page = { name: "WebKit", transport: {} as PageTransportDefinition }
	it("accepts independent adapters in any order and rejects missing or ambiguous identities", () => {
		expect(() => engines([])).toThrow("at least one")
		expect(() => engines([page, { ...page, name: "webkit" }])).toThrow("duplicate")
		expect(() => engines([{ ...page, name: "" }])).toThrow("Invalid")
		expect(Layer.isLayer(engines([page]))).toBe(true)
		expect(
			Layer.isLayer(engines([page, { ...page, name: "Gecko" }, { ...page, name: "Chromium" }])),
		).toBe(true)
	})

	it("opens every site in Chromium on a platform with Chromium alone, whatever its rule says", () =>
		withBrowser(
			(browser, memory, engine, _root, _desktop, chromium) =>
				Effect.gen(function* () {
					expect(engine.routes).toBeUndefined()
					expect(engine.version).toBe("Chromium")
					expect(browser.state().engineTrial).toBeUndefined()
					const tabs = [
						"https://a.example/",
						"https://www.netflix.com/",
						"https://webkit.example/",
					].map((url) => browser.openTab(url, true, "Today"))
					yield* until(() => tabs.every((tab) => browser.contentsOf(tab) !== undefined))
					for (const tab of tabs) expect(chromium.live.has(browser.contentsOf(tab)!.id)).toBe(true)
					// The host draws the windows and the UI, and no page.
					expect(memory.commands.filter((each) => each.op === "create")).toEqual([])
					browser.runUserAction("ToggleSiteEngine", "Ui")
					expect(browser.state().engineTrial).toBeUndefined()
				}),
			{ engines: ["Chromium"], siteEngines: { "webkit.example": "WebKit" } },
		))

	it("opens every site in WebKit on a platform with WebKit alone, on lines that name it", () =>
		withBrowser(
			(browser, memory, engine, _root, _desktop, chromium) =>
				Effect.gen(function* () {
					expect(engine.routes).toBeUndefined()
					expect(engine.version).toBe("WebKit")
					const tabs = ["https://a.example/", "https://chromium.example/"].map((url) =>
						browser.openTab(url, true, "Today"),
					)
					yield* until(() => tabs.every((tab) => browser.contentsOf(tab) !== undefined))
					for (const tab of tabs) expect(memory.live.has(browser.contentsOf(tab)!.id)).toBe(true)
					expect(chromium.commands).toEqual([])
				}),
			{ engines: ["WebKit"], siteEngines: { "chromium.example": "Chromium" } },
		))
})

describe("Chromium and WebKit in one browser", () => {
	it("opens a session's pages in Chromium, and a site whose rule says so in WebKit", () =>
		withBrowser(
			(browser, memory, engine, _root, _desktop, chromium) =>
				Effect.gen(function* () {
					const trial = engine.routes
					if (!trial) return yield* Effect.die("No hybrid engine trial")
					const inChromium = browser.openTab("https://a.example/", true, "Today")
					const inWebKit = browser.openTab("https://www.netflix.com/", true, "Today")
					yield* until(
						() =>
							browser.contentsOf(inChromium) !== undefined &&
							browser.contentsOf(inWebKit) !== undefined,
					)
					const chromiumPage = browser.contentsOf(inChromium)!.id
					expect(chromium.live.has(chromiumPage)).toBe(true)
					expect(memory.live.has(browser.contentsOf(inWebKit)!.id)).toBe(true)
					// Every page's id is the host's to give, so no page of one engine has another's, a window's or
					// the UI's: a window stacks pages of both by id.
					const ids = [...chromium.live, ...memory.live]
					expect(new Set(ids).size).toBe(ids.length)
					expect(ids).toContain(chromiumPage)
					// Chromium then WebKit on the memory host, by the same factory as the Rune host.
					expect(engine.version).toBe("Chromium and WebKit")
				}),
			{ engines: ["Chromium", "WebKit"] },
		))

	it("lets agent control drive a Chromium tab through the page's own protocol, on Chromium's line", () =>
		withBrowser(
			(browser, _memory, engine, _root, _desktop, chromium) =>
				Effect.gen(function* () {
					// Chromium's tabs are driven; the pages agent control makes are WebKit's, which here has none.
					expect(engine.capabilities.unsupported).not.toContain("AgentControl")
					expect(engine.automation).toBeUndefined()
					const tab = browser.openTab("https://a.example/", true, "Today")
					yield* until(() => browser.contentsOf(tab) !== undefined)
					const page = browser.contentsOf(tab)!
					if (Option.isNone(page.devTools))
						return yield* Effect.die("A Chromium tab cannot be driven")
					const client = page.devTools.value
					const heard: Array<DevToolsEvent> = []
					yield* Stream.runForEach(client.events, (event) =>
						Effect.sync(() => heard.push(event)),
					).pipe(Effect.forkScoped({ startImmediately: true }))
					yield* client.attach
					yield* client.send("Page.enable", {})
					chromium.emit({
						_tag: "Protocol",
						id: page.id,
						method: "Page.javascriptDialogOpening",
						params: { type: "alert", message: "Hi" },
					})
					yield* until(() => heard.length > 0)
					expect(heard).toEqual([
						DevToolsEvent.Message({
							method: "Page.javascriptDialogOpening",
							params: { type: "alert", message: "Hi" },
							sessionId: undefined,
						}),
					])
					client.detach()
					// Letting go is said to Chromium's pages, which show the page's dialogs again.
					expect(chromium.commands).toContainEqual({
						op: "agent",
						id: page.id,
						action: "watch",
						value: false,
					})
				}).pipe(Effect.scoped),
			{ engines: ["Chromium", "WebKit"] },
		))

	it("asks about an untrusted certificate in either engine, and answers each once on its own line", () => {
		let asked = 0
		return withBrowser(
			(browser, memory, _engine, _root, _desktop, chromium) =>
				Effect.gen(function* () {
					const inChromium = browser.openTab("https://bad.example/", true, "Today")
					const inWebKit = browser.openTab("https://www.netflix.com/", true, "Today")
					yield* until(
						() =>
							browser.contentsOf(inChromium) !== undefined &&
							browser.contentsOf(inWebKit) !== undefined,
					)
					const untrusted = (id: number, url: string) =>
						({
							_tag: "Certificate",
							id,
							serial: 1,
							url,
							error: "net::ERR_CERT_DATE_INVALID",
							fingerprint: "sha256/abc",
							mainFrame: true,
						}) as const
					chromium.emit(untrusted(browser.contentsOf(inChromium)!.id, "https://bad.example/"))
					memory.emit(untrusted(browser.contentsOf(inWebKit)!.id, "https://www.netflix.com/"))
					const trusts = (on: typeof memory) => on.commands.filter((each) => each.op === "trust")
					yield* until(() => trusts(chromium).length === 1 && trusts(memory).length === 1)
					expect(trusts(chromium)).toMatchObject([{ serial: 1, value: true }])
					expect(trusts(memory)).toMatchObject([{ serial: 1, value: true }])
					expect(asked).toBe(2)
				}),
			{
				engines: ["Chromium", "WebKit"],
				desktop: {
					ask: (_, box) => {
						asked += 1
						return Effect.succeed(box.buttons?.indexOf("Visit Anyway") ?? 0)
					},
				},
			},
		)
	})

	it("starts a download in Chromium while it has a page of the profile open, and in WebKit otherwise", () =>
		withBrowser(
			(browser, memory, _engine, _root, _desktop, chromium) =>
				Effect.gen(function* () {
					const session = browser.sessionOf(undefined)
					if (session === undefined) return yield* Effect.die("No session")
					const downloads = (on: typeof memory) =>
						on.commands.filter((each) => each.op === "download")
					const id = browser.openTab("https://a.example/", true, "Today")
					yield* until(() => browser.contentsOf(id) !== undefined)
					session.download("https://a.example/one.zip")
					expect(downloads(chromium)).toHaveLength(1)
					// With every Chromium page of the profile closed, Chromium has nothing to download in.
					for (const tab of browser.state().tabs) browser.contentsOf(tab.id)?.close()
					session.download("https://a.example/two.zip")
					expect(downloads(memory)).toHaveLength(1)
					expect(downloads(chromium)).toHaveLength(1)
				}),
			{ engines: ["Chromium", "WebKit"] },
		))

	it("has no engine trial with one engine", () =>
		withBrowser((browser) =>
			Effect.sync(() => {
				expect(browser.state().engineTrial).toBeUndefined()
			}),
		))

	it("only hands off web addresses without embedded credentials", () => {
		for (const url of [
			"file:///tmp/a",
			"bark://settings",
			"javascript:void(0)",
			"https://a:b@example.com",
			"data:text/html,test",
			"invalid",
		])
			expect(webAddress(url)).toBeUndefined()
		expect(webAddress("http://localhost:3000/path?q=1#test")?.href).toBe(
			"http://localhost:3000/path?q=1#test",
		)
	})

	it("replaces only the active page and preserves navigable history in both directions", () =>
		withBrowser(
			(browser, memory, _engine, _root, _desktop, chromium) =>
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
					expect(chromium.live.has(original.id)).toBe(true)
					browser.runUserAction("ShowSettings", "Ui")
					expect(browser.state().overlay).toMatchObject({ _tag: "Settings" })
					browser.runUserAction("OpenInOtherEngine", "Ui")
					yield* Effect.yieldNow
					expect(browser.state().overlay).toBeNull()
					const webKit = browser.contentsOf(id)!
					expect(original.isDestroyed()).toBe(true)
					expect(chromium.live.has(webKit.id)).toBe(false)
					expect(browser.state().engineTrial?.current).toBe("WebKit")
					expect(webKit.url()).toBe(target)
					expect(webKit.canGoBack()).toBe(true)
					browser.runUserAction("OpenInOtherEngine", "Ui")
					yield* Effect.yieldNow
					const back = browser.contentsOf(id)!
					expect(webKit.isDestroyed()).toBe(true)
					expect(chromium.live.has(back.id)).toBe(true)
					expect(browser.activeTabId()).toBe(id)
					expect(browser.contentsOf(first)).toBe(other)
					expect(browser.state().tabs.map((t) => t.id)).toEqual(order)
					expect(back.url()).toBe(target)
					back.goBack()
					yield* Effect.yieldNow
					expect(back.url()).toBe("https://video.example/start")
				}),
			{ engines: ["Chromium", "WebKit"] },
		))

	it("opens sites in Chromium, DRM sites in WebKit, and applies site rules by host", () =>
		withBrowser(
			(browser, memory, _engine, _root, _desktop, chromium) =>
				Effect.gen(function* () {
					const streaming = browser.openTab("https://www.netflix.com/browse", true, "Today")
					yield* Effect.yieldNow
					expect(chromium.live.has(browser.contentsOf(streaming)!.id)).toBe(false)
					expect(browser.state().engineTrial).toMatchObject({
						current: "WebKit",
						siteEngine: "WebKit",
					})
					const url = "https://video.example/watch"
					const first = browser.openTab(url, true, "Today")
					yield* Effect.yieldNow
					expect(chromium.live.has(browser.contentsOf(first)!.id)).toBe(true)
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
					const other = browser.openTab("https://player.example/watch", true, "Today")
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
					expect(routed.url()).toBe("https://player.example/watch")
					const next = browser.openTab(url, true, "Today")
					yield* Effect.yieldNow
					expect(chromium.live.has(browser.contentsOf(next)!.id)).toBe(false)
					browser.runUserAction("NewPrivateProfile", "Ui")
					while (!browser.privateOnScreen()) yield* Effect.sleep(1)
					browser.openTab("https://private.example/", true, "Today")
					yield* Effect.yieldNow
					const count = chromium.commands.filter((c) => c.op === "create").length
					browser.runUserAction("OpenInOtherEngine", "Ui")
					browser.runUserAction("ToggleSiteEngine", "Ui")
					expect(browser.state().engineTrial).toMatchObject({ origin: null, siteEngine: null })
					expect(chromium.commands.filter((c) => c.op === "create")).toHaveLength(count)
					browser.runUserAction("ClosePrivateProfile", "Ui")
					while (browser.privateOnScreen()) yield* Effect.sleep(1)
					expect(browser.state().engineTrial?.siteEngine).toBe("WebKit")
				}),
			{ engines: ["Chromium", "WebKit"] },
		))

	it("carries each engine's sign-in and sign-out to the other through the profile's cookie store", () =>
		withBrowser(
			(browser, memory, engine, _root, _desktop, chromium) =>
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
						expirationDate: Date.now() / 1000 + 86_400,
					})
					const valueIn = (engine: ReturnType<typeof memoryEngine>, name = "login") =>
						engine.jars.get("default")?.find((cookie) => cookie.name === name)?.value
					// A sign-in made in Chromium, and a cookie WebKit has of its own.
					chromium.jars.set("default", [login("chromium"), login("chromium", "locale")])
					memory.jars.set("default", [login("webkit", "theme")])
					const id = browser.openTab("https://www.netflix.com/browse", true, "Today")
					while (browser.contentsOf(id)?.url() !== "https://www.netflix.com/browse")
						yield* Effect.sleep(1)
					expect(browser.state().engineTrial?.current).toBe("WebKit")
					// The page loaded signed in, and WebKit's own cookie reached Chromium.
					expect(valueIn(memory)).toBe("chromium")
					expect(valueIn(memory, "locale")).toBe("chromium")
					yield* until(() => valueIn(chromium, "theme") === "webkit")
					// A sign-in made in WebKit goes with the tab to Chromium.
					memory.jars.set("default", [
						...(memory.jars.get("default") ?? []).filter((each) => each.name !== "login"),
						login("webkit again"),
					])
					browser.runUserAction("OpenInOtherEngine", "Ui")
					while (browser.state().engineTrial?.current !== "Chromium") yield* Effect.sleep(1)
					yield* until(() => valueIn(chromium) === "webkit again")
					// Signing out in Chromium signs WebKit out too, and nothing signs it back in.
					chromium.jars.set(
						"default",
						(chromium.jars.get("default") ?? []).filter((each) => each.name !== "login"),
					)
					const trial = engine.routes
					if (!trial) return yield* Effect.die("No hybrid engine trial")
					yield* trial.syncCookies(browser.session(), "https://www.netflix.com/", "Chromium")
					expect(valueIn(memory)).toBeUndefined()
					yield* trial.syncCookies(browser.session(), "https://www.netflix.com/", "WebKit")
					expect(valueIn(memory)).toBeUndefined()
					expect(valueIn(chromium)).toBeUndefined()
				}),
			{ engines: ["Chromium", "WebKit"] },
		))

	it("lets a WebKit navigation go on only once the site's cookies from the store are in WebKit", () =>
		withBrowser(
			(browser, memory, _engine, _root, _desktop, chromium) =>
				Effect.gen(function* () {
					const id = browser.openTab("https://www.netflix.com/browse", true, "Today")
					while (browser.contentsOf(id)?.url() !== "https://www.netflix.com/browse")
						yield* Effect.sleep(1)
					const page = browser.contentsOf(id)!
					// Signed in to another site in Chromium a moment ago; the WebKit page is sent there.
					chromium.jars.set("default", [
						{
							url: "https://accounts.example/",
							name: "SID",
							value: "signed-in",
							domain: ".accounts.example",
							path: "/",
							secure: true,
							httpOnly: true,
							sameSite: "no_restriction",
							expirationDate: Date.now() / 1000 + 86_400,
						},
					])
					memory.emit({
						_tag: "Navigating",
						id: page.id,
						serial: 7,
						url: "https://accounts.example/in",
					})
					const answered = () =>
						memory.commands.some((each) => each.op === "navigating" && each.serial === 7)
					yield* until(answered)
					expect(memory.commands.filter((each) => each.op === "navigating")).toEqual([
						{ op: "navigating", id: page.id, serial: 7 },
					])
					expect(memory.jars.get("default")?.find((each) => each.name === "SID")?.value).toBe(
						"signed-in",
					)
				}),
			{ engines: ["Chromium", "WebKit"] },
		))

	it("keeps each engine's downloads apart when both number one the same on the one native line", () =>
		withBrowser(
			(browser, memory, _engine, _root, _desktop, chromium) =>
				Effect.gen(function* () {
					const profile = browser.session().profile
					const inChromium = chromium.downloads.start({
						profile,
						url: "https://a.example/one.txt",
						content: "one",
					})
					const inWebKit = memory.downloads.start({
						profile,
						url: "https://www.netflix.com/two.txt",
						content: "two!",
					})
					// Each engine numbers its own downloads (Chromium's are CEF's ids), from the same number.
					expect(inChromium).toBe(inWebKit)
					const listed = (name: string) =>
						browser.state().downloads.find((each) => each.name === name)
					const ops = (on: typeof memory, op: string) =>
						on.commands.filter((each) => each.op === op)
					yield* until(() => listed("one.txt") !== undefined && listed("two.txt") !== undefined)
					// Each is placed by the engine it is in, under its own id, and in no other.
					expect(ops(chromium, "downloadTo")).toMatchObject([{ download: inChromium }])
					expect(ops(memory, "downloadTo")).toMatchObject([{ download: inWebKit }])
					const placed = chromium.commands.find((each) => each.op === "downloadTo")
					expect(placed?.op === "downloadTo" && placed.path).toMatch(/one\.txt\.part$/)
					chromium.downloads.arrive(inChromium)
					yield* until(() => listed("one.txt")?.state === "Completed")
					expect(listed("two.txt")?.state).toBe("Progressing")
					browser.run(ShellCommand.cases.CancelDownload.make({ id: listed("two.txt")!.id }))
					expect(ops(memory, "downloadCancel")).toEqual([
						{ op: "downloadCancel", id: 0, download: inWebKit },
					])
					expect(ops(chromium, "downloadCancel")).toEqual([])
					yield* until(() => listed("two.txt")?.state === "Cancelled")
					expect(listed("one.txt")?.state).toBe("Completed")
				}),
			{ engines: ["Chromium", "WebKit"] },
		))

	it("answers each engine's requests from the one table while both engines' are under way", () =>
		withBrowser(
			(browser, memory, engine, _root, _desktop, chromium) =>
				Effect.gen(function* () {
					const cookie = (name: string, value: string): CookieDetails => ({
						url: "https://a.example/",
						name,
						value,
						path: "/",
						secure: true,
						httpOnly: false,
						sameSite: "lax",
					})
					chromium.jars.set("default", [cookie("chromium", "1")])
					memory.jars.set("default", [cookie("webkit", "2")])
					const trial = engine.routes
					if (!trial) return yield* Effect.die("No hybrid engine trial")
					const session = browser.session()
					// Each sync asks both engines for their cookies at once, and sets what each lacks in it:
					// requests of both engines are under way on the line together, each with its own serial.
					yield* Effect.all(
						[
							trial.syncCookies(session, "https://a.example/", "WebKit"),
							trial.syncCookies(session, "https://b.example/", "Chromium"),
						],
						{ concurrency: "unbounded" },
					)
					const names = (on: typeof memory) =>
						(on.jars.get("default") ?? []).map((each) => each.name).toSorted()
					expect(names(chromium)).toEqual(["chromium", "webkit"])
					expect(names(memory)).toEqual(["chromium", "webkit"])
				}),
			{ engines: ["Chromium", "WebKit"] },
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
})

describe("adapter registration independent of Chromium", () => {
	it("cycles three page engines, honors an explicit destination and reads the profile across jars", () =>
		withBrowser(
			(browser, _memory, engine, _root, _desktop, _chromium, pages) =>
				Effect.gen(function* () {
					const names = ["Gecko", "Servo", "WebKit"]
					expect(engine.name).toBe("Gecko")
					expect(engine.routes?.names).toEqual(names)
					const url = "https://example.com/"
					const tab = browser.openTab(url, true, "Today")
					const inEngine = (name: string) => {
						const page = browser.contentsOf(tab)
						return page?.url() === url && pages.get(name)?.live.has(page.id) === true
					}
					yield* until(() => inEngine("Gecko"))
					const login = {
						url,
						name: "SID",
						value: "from-gecko",
						path: "/",
						httpOnly: true,
						secure: true,
						sameSite: "lax",
					} as const
					pages.get("Gecko")!.jars.set("default", [login])
					expect(browser.state().engineTrial).toMatchObject({
						current: "Gecko",
						next: "Servo",
						siteEngine: "Gecko",
					})
					for (const name of ["Servo", "WebKit", "Gecko"]) {
						browser.runUserAction("OpenInOtherEngine", "Ui")
						yield* until(() => inEngine(name))
						expect(browser.state().engineTrial?.current).toBe(name)
						expect(pages.get(name)!.jars.get("default")).toEqual([login])
					}
					// The site rule can target a different adapter than the next one in registration order.
					browser.runUserAction("OpenInOtherEngine", "Ui")
					yield* until(() => inEngine("Servo"))
					browser.runUserAction("OpenInOtherEngine", "Ui")
					yield* until(() => inEngine("WebKit"))
					browser.runUserAction("ToggleSiteEngine", "Ui")
					yield* until(() => inEngine("Servo"))
					expect(browser.state().engineTrial?.siteEngine).toBe("Servo")
					const changed = { ...login, value: "from-webkit" }
					pages.get("WebKit")!.jars.set("default", [changed])
					expect(yield* browser.session().cookiesFor(url)).toEqual([changed])
					yield* browser.session().clearSiteData
					expect(yield* browser.session().cookies).toEqual([])
					for (const adapter of pages.values())
						expect(adapter.jars.get("default") ?? []).toEqual([])
				}),
			{ engines: ["Gecko", "Servo", "WebKit"] },
		))

	it("uses the registered default when a saved adapter is absent", () =>
		withBrowser(
			(browser, _memory, engine, _root, _desktop, _chromium, pages) =>
				Effect.gen(function* () {
					expect(engine.routes?.extensionEngine).toBe("Chromium")
					const tab = browser.openTab("https://a.example/", true, "Today")
					yield* until(() => browser.contentsOf(tab)?.url() === "https://a.example/")
					expect(pages.get("Gecko")?.live.has(browser.contentsOf(tab)!.id)).toBe(true)
					expect(browser.state().engineTrial?.current).toBe("Gecko")
				}),
			{ engines: ["Gecko", "Chromium"], siteEngines: { "a.example": "Absent" } },
		))
})
