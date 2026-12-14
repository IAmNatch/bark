import { describe, expect, it } from "vitest"
import { Effect } from "effect"
import { EngineTrial } from "../trial.ts"
import type { Event } from "../portable/transport.ts"
import { withBrowser } from "../portable/test-browser.ts"
import { webKitTransport } from "../webkit/bridge.ts"

const until = (ready: () => boolean) =>
	Effect.gen(function* () {
		while (!ready()) yield* Effect.sleep(1)
	})

/** A native pipe that keeps what the shell wrote, and the two channels over it. */
const pipe = () => {
	const written: Array<Record<string, unknown>> = []
	const connection = webKitTransport(
		// BOUNDARY: what the shell wrote, read back as the native side would.
		(line) => void written.push(JSON.parse(line)),
		() => {},
	)
	const heard = { webKit: [] as Array<Event>, chromium: [] as Array<Event> }
	connection.transport.listen((event) => heard.webKit.push(event))
	const chromium = connection.chromium("/bark/Chromium")
	chromium.listen((event) => heard.chromium.push(event))
	return {
		written,
		chromium,
		heard,
		say: (line: Readonly<Record<string, unknown>>) => connection.receive(JSON.stringify(line)),
	}
}

describe("one native pipe, a channel for each engine", () => {
	it("names Chromium and its folder on everything sent on Chromium's channel, whatever it is", () => {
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
		// The host's picture requests count down too: they are the host's, and never Chromium's.
		say({ _tag: "Resource", id: -1, url: "bark-icon:tab" })
		say({ _tag: "Focus", id: 2 })
		expect(heard.chromium.map((event) => `${event._tag} ${event.id}`)).toEqual(["Focus -1", "Download 4"])
		expect(heard.webKit.map((event) => `${event._tag} ${event.id}`)).toEqual(["Resource -1", "Focus 2"])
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

	it("answers a request on Chromium's channel from the pipe's one table", async () => {
		const { written, chromium, say } = pipe()
		const asked = Effect.runPromise(
			chromium.request({ op: "cookies", id: 0, profile: "default", store: null }),
		)
		expect(written[0]).toMatchObject({ op: "cookies", engine: "chromium", root: "/bark/Chromium" })
		say({ _tag: "Result", id: written[0]?.serial, value: [], engine: "chromium" })
		expect(await asked).toEqual([])
	})
})

describe("Chromium beside WebKit", () => {
	it("opens a session's pages in Chromium, and a site whose rule says so in WebKit", () =>
		withBrowser(
			(browser, memory, engine, webKit) =>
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
					expect(memory.live.has(browser.contentsOf(inChromium)!.id)).toBe(true)
					expect(webKit.live.has(browser.contentsOf(inWebKit)!.id)).toBe(true)
					expect(engine.version).toBe("Memory and Memory")
				}),
			{ trial: "Hybrid" },
		))

	it("asks about an untrusted certificate in either engine, and answers each once on its own channel", () => {
		let asked = 0
		return withBrowser(
			(browser, memory, _engine, webKit) =>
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
					memory.emit(untrusted(browser.contentsOf(inChromium)!.id, "https://bad.example/"))
					webKit.emit(untrusted(browser.contentsOf(inWebKit)!.id, "https://www.netflix.com/"))
					const trusts = (on: typeof memory) => on.commands.filter((each) => each.op === "trust")
					yield* until(() => trusts(memory).length === 1 && trusts(webKit).length === 1)
					expect(trusts(memory)).toMatchObject([{ serial: 1, value: true }])
					expect(trusts(webKit)).toMatchObject([{ serial: 1, value: true }])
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
			(browser, memory, _engine, webKit) =>
				Effect.gen(function* () {
					const session = browser.sessionOf(undefined)
					if (session === undefined) return yield* Effect.die("No session")
					const downloads = (on: typeof memory) =>
						on.commands.filter((each) => each.op === "download")
					const id = browser.openTab("https://a.example/", true, "Today")
					yield* until(() => browser.contentsOf(id) !== undefined)
					session.download("https://a.example/one.zip")
					expect(downloads(memory)).toHaveLength(1)
					// With every Chromium page of the profile closed, Chromium has nothing to download in.
					for (const tab of browser.state().tabs) browser.contentsOf(tab.id)?.close()
					session.download("https://a.example/two.zip")
					expect(downloads(webKit)).toHaveLength(1)
					expect(downloads(memory)).toHaveLength(1)
				}),
			{ trial: "Hybrid" },
		))
})
