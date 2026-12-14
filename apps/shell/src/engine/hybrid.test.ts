import { describe, expect, it } from "vitest"
import { Effect } from "effect"
import { ShellCommand } from "@bark/protocol"
import { type CookieDetails, EngineTrial } from "@bark/engine"
import { webAddress } from "../web-address.ts"
import { CHROMIUM_TAG, chromium } from "./chromium/engine.ts"
import type { memoryEngine } from "./portable/memory.ts"
import { nativeTransport } from "./portable/native.ts"
import { withBrowser } from "./portable/test-browser.ts"
import type { Event } from "./portable/transport.ts"
import { webKit } from "./webkit/bridge.ts"

const until = (ready: () => boolean) =>
	Effect.gen(function* () {
		while (!ready()) yield* Effect.sleep(1)
	})

/**
 * The native process's line as the Rune host has it, keeping what the shell wrote: WebKit's pages and the
 * host's on its untagged lines, and Chromium's beside them on the lines that name it.
 */
const pipe = () => {
	const written: Array<Record<string, unknown>> = []
	const connection = nativeTransport(
		webKit,
		// SAFETY: every line the shell writes is a JSON object; read back as the native side would.
		(line) => void written.push(JSON.parse(line) as Record<string, unknown>),
		() => {},
		{ tag: CHROMIUM_TAG, engine: chromium },
	)
	const heard = { webKit: [] as Array<Event>, chromium: [] as Array<Event> }
	connection.transport.listen((event) => heard.webKit.push(event))
	const besideLine = connection.beside({ root: "/bark/Chromium" })
	if (besideLine === undefined) throw new Error("No line beside")
	besideLine.listen((event) => heard.chromium.push(event))
	return {
		written,
		connection,
		chromium: besideLine,
		heard,
		say: (line: Readonly<Record<string, unknown>>) => connection.receive(JSON.stringify(line)),
	}
}

describe("one native line, a page line for each engine", () => {
	it("names Chromium and its folder on everything sent on Chromium's line, whatever it is", () => {
		const { written, chromium } = pipe()
		const named = { engine: "chromium", root: "/bark/Chromium" }
		chromium.send({ op: "bounds", id: -1, rect: { x: 0, y: 0, width: 10, height: 10 } })
		chromium.send({ op: "permission", id: -1, serial: 1, value: true })
		chromium.send({ op: "downloadCancel", id: 0, download: 3 })
		expect(written).toEqual([
			{ op: "bounds", id: -1, rect: { x: 0, y: 0, width: 10, height: 10 }, ...named },
			{ op: "permission", id: -1, serial: 1, value: true, ...named },
			{ op: "downloadCancel", id: 0, download: 3, ...named },
		])
	})

	it("gives each event to the engine that names it, whatever its id", () => {
		const { heard, say } = pipe()
		say({ _tag: "Focus", id: -1, engine: "chromium" })
		say({
			_tag: "Download",
			id: 4,
			profile: "default",
			url: "https://a.example/f",
			name: "f",
			engine: "chromium",
		})
		// A window's or the UI's event is the host's: a line that names Chromium never speaks for one.
		say({ _tag: "Key", id: 1, active: true, engine: "chromium" })
		say({ _tag: "Focus", id: 2 })
		say({ _tag: "Download", id: 4, profile: "default", url: "https://a.example/g", name: "g" })
		expect(heard.chromium.map((event) => `${event._tag} ${event.id}`)).toEqual(["Focus -1", "Download 4"])
		expect(heard.webKit.map((event) => `${event._tag} ${event.id}`)).toEqual(["Focus 2", "Download 4"])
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
		say({ ...untrusted, id: 2, error: "untrusted", code: -67843 })
		say({ ...untrusted, id: -1, error: "net::ERR_CERT_DATE_INVALID", engine: "chromium" })
		expect(heard.webKit).toMatchObject([{ error: "net::ERR_CERT_AUTHORITY_INVALID" }])
		expect(heard.chromium).toMatchObject([{ error: "net::ERR_CERT_DATE_INVALID" }])
	})

	it("answers each request from the line's one table, and only from a line of the engine it asked", async () => {
		const { written, chromium, connection, say } = pipe()
		const asked = Effect.runPromise(
			chromium.request({ op: "cookies", id: 0, profile: "default", store: null }),
		)
		const askedWebKit = Effect.runPromise(
			connection.transport.request({ op: "cookies", id: 0, profile: "default", store: null }),
		)
		expect(written[0]).toMatchObject({ op: "cookies", engine: "chromium", root: "/bark/Chromium" })
		expect(written[1]).not.toHaveProperty("engine")
		const [chromiumSerial, webKitSerial] = [written[0]?.serial, written[1]?.serial]
		expect(chromiumSerial).not.toBe(webKitSerial)
		// Each answer said by the other engine settles nothing.
		say({ _tag: "Result", id: chromiumSerial, value: ["wrong"] })
		say({ _tag: "Result", id: webKitSerial, value: ["wrong"], engine: "chromium" })
		say({ _tag: "Result", id: chromiumSerial, value: [], engine: "chromium" })
		say({ _tag: "Result", id: webKitSerial, value: [1] })
		expect(await asked).toEqual([])
		expect(await askedWebKit).toEqual([1])
	})
})

describe("Chromium beside WebKit", () => {
	it("opens a session's pages in Chromium, and a site whose rule says so in WebKit", () =>
		withBrowser(
			(browser, memory, engine, _root, _desktop, chromium) =>
				Effect.gen(function* () {
					const trial = yield* EngineTrial
					if (trial?.current !== "Hybrid") return yield* Effect.die("No hybrid engine trial")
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
					// Chromium's pages count down, so a window stacks pages of both by id.
					expect(chromiumPage).toBeLessThan(0)
					// Chromium beside the memory host, by the same factory as the Rune host.
					expect(engine.version).toBe("Chromium and Memory")
				}),
			{ trial: "Hybrid" },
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
				trial: "Hybrid",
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
			{ trial: "Hybrid" },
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
			{ trial: "Hybrid" },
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
			{ trial: "Hybrid" },
		))

	it("carries a site's cookies into WebKit without undoing its sign-in, and back on a switch", () =>
		withBrowser(
			(browser, memory, _engine, _root, _desktop, chromium) =>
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
					chromium.jars.set("default", [login("chromium"), login("chromium", "locale")])
					memory.jars.set("default", [login("webkit")])
					const id = browser.openTab("https://www.netflix.com/browse", true, "Today")
					while (browser.contentsOf(id)?.url() !== "https://www.netflix.com/browse")
						yield* Effect.sleep(1)
					expect(browser.state().engineTrial?.current).toBe("WebKit")
					expect(valueIn(memory)).toBe("webkit")
					expect(valueIn(memory, "locale")).toBe("chromium")
					browser.runUserAction("OpenInOtherEngine", "Ui")
					while (browser.state().engineTrial?.current !== "Chromium") yield* Effect.sleep(1)
					while (valueIn(chromium) !== "webkit") yield* Effect.sleep(1)
				}),
			{ trial: "Hybrid" },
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
			{ trial: "Hybrid" },
		))

	it("answers each engine's requests from the one table while both engines' are under way", () =>
		withBrowser(
			(browser, memory, _engine, _root, _desktop, chromium) =>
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
					const trial = yield* EngineTrial
					if (trial?.current !== "Hybrid") return yield* Effect.die("No hybrid engine trial")
					const session = browser.session()
					// Each carry asks both engines for their cookies and sets them in the other, at once:
					// requests of both engines are under way on the line together, each with its own serial.
					yield* Effect.all(
						[
							trial.carryCookies(session, "https://a.example/", "WebKit", "Fill"),
							trial.carryCookies(session, "https://a.example/", "Chromium", "Fill"),
						],
						{ concurrency: "unbounded" },
					)
					const names = (on: typeof memory) =>
						(on.jars.get("default") ?? []).map((each) => each.name).toSorted()
					expect(names(chromium)).toEqual(["chromium", "webkit"])
					expect(names(memory)).toEqual(["chromium", "webkit"])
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
})
