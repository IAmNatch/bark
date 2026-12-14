import { describe, expect, it } from "vitest"
import { Context, Effect, Layer } from "effect"
import { Engine, type SessionHandlers } from "@bark/engine"
import { ProfileId } from "@bark/protocol"
import { EngineTrial } from "../trial.ts"
import { memoryEngine } from "../portable/memory.ts"
import { portablePlatform } from "../portable/platform.ts"
import { chromiumHybrid, chromiumRoot, chromiumTransport, withoutChromium } from "./hybrid.ts"

const handlers: SessionHandlers = {
	requestPermission: () => Effect.succeed(false),
	checkPermission: () => false,
	chooseDisplay: () => Effect.succeedNone,
	chooseDevice: () => Effect.succeedNone,
	confirmPairing: () => Effect.succeed(false),
	signIn: () => Effect.succeedNone,
	download: () => {},
	extensions: {
		createTab: () => {
			throw new Error("No tabs here")
		},
		selectTab: () => {},
		removeTab: () => {},
		createWindow: () => {},
		approveInstall: () => Effect.succeed(false),
	},
}

describe("Chromium beside WebKit", () => {
	it("names Chromium in what makes its pages and asks of its sessions, and hears only its own pages", () => {
		const memory = memoryEngine()
		const chromium = chromiumTransport(memory.transport, "/bark/Chromium")
		const heard: Array<number> = []
		chromium.listen((event) => heard.push(event.id))
		chromium.send({ op: "create", id: -1, profile: "default", store: null })
		chromium.send({ op: "bounds", id: -1, rect: { x: 0, y: 0, width: 10, height: 10 } })
		expect(memory.commands).toEqual([
			{
				op: "create",
				id: -1,
				profile: "default",
				store: null,
				engine: "chromium",
				root: "/bark/Chromium",
			},
			{ op: "bounds", id: -1, rect: { x: 0, y: 0, width: 10, height: 10 } },
		])
		// A WebKit page's, a window's and the app's are WebKit's platform's to hear.
		memory.emit({ _tag: "Focus", id: 1 })
		memory.emit({ _tag: "Resigned", id: 0 })
		memory.emit({ _tag: "Focus", id: -1 })
		expect(heard).toEqual([-1, -1])
		expect(chromium.name).toBe("Chromium")
	})

	it("names Chromium in a download the shell starts, and keeps Chromium's events from WebKit's pages", () => {
		const memory = memoryEngine()
		chromiumTransport(memory.transport, "/bark/Chromium").send({
			op: "download",
			id: 0,
			profile: "default",
			store: null,
			url: "https://example.com/file.zip",
		})
		expect(memory.commands).toEqual([
			{
				op: "download",
				id: 0,
				profile: "default",
				store: null,
				url: "https://example.com/file.zip",
				engine: "chromium",
				root: "/bark/Chromium",
			},
		])
		const heard: Array<number> = []
		withoutChromium(memory.transport).listen((event) => heard.push(event.id))
		memory.emit({ _tag: "Focus", id: 1 })
		memory.emit({ _tag: "Resigned", id: 0 })
		memory.emit({ _tag: "DownloadDone", id: -4, state: "Completed" })
		expect(heard).toEqual([1, 0])
	})

	it("opens a session's pages in Chromium, and in WebKit as the other engine", () =>
		Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const memory = memoryEngine()
					const root = "/bark"
					const context = yield* Layer.build(
						chromiumHybrid(memory.transport, root, false).pipe(
							Layer.provideMerge(portablePlatform(memory.transport, root, 1, false)),
						),
					)
					const engine = Context.get(context, Engine)
					const trial = Context.get(context, EngineTrial)
					if (trial?.current !== "Hybrid") return expect.fail("No hybrid engine trial")
					const session = yield* engine.createSession(
						{
							profile: ProfileId.make("default"),
							storage: "Persistent",
							extensionsPath: undefined,
							preinstall: [],
							borrowedExtensionsPath: undefined,
						},
						handlers,
					)
					const chromium = engine.createPageView(session)
					const webKit = trial.createWebKit(session)
					expect(chromium.page.id).toBeLessThan(0)
					expect(webKit.page.id).toBeGreaterThan(0)
					expect(trial.isChromium(chromium)).toBe(true)
					expect(trial.isChromium(webKit)).toBe(false)
					const creates = memory.commands.filter((command) => command.op === "create")
					expect(creates).toEqual([
						{
							op: "create",
							id: chromium.page.id,
							profile: "default",
							store: null,
							engine: "chromium",
							root: chromiumRoot(root),
						},
						{ op: "create", id: webKit.page.id, profile: "default", store: null },
					])
					yield* chromium.ready
					expect(engine.version).toBe("Chromium and Memory")
				}),
			),
		))
})
