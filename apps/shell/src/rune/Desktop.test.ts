import { Deferred, Effect, Fiber, Option } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import type { HostWindow } from "@bark/engine"
import {
	memorySampler,
	NATIVE_REQUEST_TIMEOUT,
	nativeDesktop,
	nativeSync,
	nativeTexture,
	webPicture,
} from "./Desktop.ts"

// SAFETY: the native desktop never reads the window it is asked about: there is one, and AppKit has it.
const window = {} as HostWindow

/** A native side that answers each request with `answer`, and keeps what it was sent. */
const native = (answer: (request: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, unknown>) => {
	const lines: Array<unknown> = []
	const requests: Array<Readonly<Record<string, unknown>>> = []
	const desktop = nativeDesktop(
		(command) => lines.push(command),
		(request) => {
			requests.push(request)
			return answer(request)
		},
	)
	return { desktop, lines, requests }
}

const box = {
	kind: "Warning",
	message: "Delete “Work”?",
	detail: "Its tabs close.",
	buttons: ["Delete", "Cancel"],
	defaultButton: 0,
	cancelButton: 1,
} as const

describe("nativeTexture", () => {
	const shader = "fn shade(p: vec2f, t: f32, aspect: f32) -> vec2f { return p; }"
	const backdrop = {
		colors: ["#f2a0c0", "#a0c8f2"],
		intensity: 1,
		grain: 0.4,
		scheme: "Light",
		texture: "Custom",
		shader,
	} as const

	it("asks for a shader's check, and for a picture with what the window is told of the theme", async () => {
		const requests: Array<unknown> = []
		const texture = nativeTexture((request) => {
			requests.push(request)
			return Effect.succeed({ problem: null, png: "look" in request ? "AQI=" : null })
		})
		expect(await Effect.runPromise(texture(backdrop, false))).toEqual({
			problem: null,
			picture: Option.none(),
		})
		const { picture } = await Effect.runPromise(texture(backdrop, true))
		expect([...Option.getOrThrow(picture)]).toEqual([1, 2])
		expect(requests).toEqual([
			{ op: "texture", id: 0, shader },
			{
				op: "texture",
				id: 0,
				shader,
				look: expect.objectContaining({ texture: "custom", shader, scheme: "light" }),
			},
		])
	})

	it("passes a problem on, and fails on an answer it cannot read", async () => {
		const problem = { line: 2, message: "no definition: `b`" }
		const answers = (answer: unknown) => nativeTexture(() => Effect.succeed(answer))(backdrop, false)
		expect(await Effect.runPromise(answers({ problem, png: null }))).toMatchObject({ problem })
		expect(await Effect.runPromise(Effect.flip(answers({ problem: "no" })))).toMatchObject({
			_tag: "DesktopFailed",
		})
	})
})

describe("nativeDesktop", () => {
	it("asks AppKit and answers with the button pressed", async () => {
		const { desktop, requests } = native(() => Effect.succeed({ button: 0, checked: false }))
		expect(await Effect.runPromise(desktop.ask(window, box))).toBe(0)
		expect(requests).toEqual([
			{
				op: "ask",
				id: 0,
				token: 1,
				kind: "Warning",
				message: "Delete “Work”?",
				detail: "Its tabs close.",
				buttons: ["Delete", "Cancel"],
				defaultButton: 0,
				cancelButton: 1,
				checkbox: null,
			},
		])
	})

	it("says whether the box was ticked, and asks with its label", async () => {
		const { desktop, requests } = native(() => Effect.succeed({ button: 0, checked: true }))
		expect(await Effect.runPromise(desktop.askWithCheckbox(window, box, "Don’t ask again"))).toEqual({
			button: 0,
			checked: true,
		})
		expect(requests[0]).toMatchObject({ op: "ask", checkbox: "Don’t ask again" })
	})

	it("asks at once in a process of its own, and answers Cancel when that fails", () => {
		const asked: Array<unknown> = []
		const answering = (printed: string | undefined) =>
			nativeDesktop(
				() => {},
				() => Effect.never,
				(alert) => {
					asked.push(JSON.parse(alert))
					return printed
				},
			)
		expect(answering("0\n").askNow(window, box)).toBe(0)
		expect(asked).toEqual([
			{
				kind: "Warning",
				message: "Delete “Work”?",
				detail: "Its tabs close.",
				buttons: ["Delete", "Cancel"],
				defaultButton: 0,
				cancelButton: 1,
				checkbox: null,
			},
		])
		for (const printed of [undefined, "-1", "7", "nonsense"])
			expect(answering(printed).askNow(window, box)).toBe(1)
	})

	it("asks which one with a native menu, and chooses nothing when it is dismissed or gone", async () => {
		const sections = [{ title: "Share Your Screen", choices: [{ id: "screen:1", label: "Built-in" }] }]
		const chosen = native(() => Effect.succeed("screen:1"))
		expect(await Effect.runPromise(chosen.desktop.choose(window, sections))).toEqual(
			Option.some("screen:1"),
		)
		expect(chosen.requests).toEqual([{ op: "choose", id: 0, sections }])
		const dismissed = native(() => Effect.succeed(null))
		expect(await Effect.runPromise(dismissed.desktop.choose(window, sections))).toEqual(Option.none())
		const gone = native(() => Effect.fail("WebKit stopped"))
		expect(await Effect.runPromise(gone.desktop.choose(window, sections))).toEqual(Option.none())
	})

	it("answers as Cancel when the native side is gone or says something else", async () => {
		const gone = native(() => Effect.fail("WebKit stopped"))
		expect(await Effect.runPromise(gone.desktop.ask(window, box))).toBe(1)
		const odd = native(() => Effect.succeed("yes"))
		expect(await Effect.runPromise(odd.desktop.askWithCheckbox(window, box, "Again"))).toEqual({
			button: 1,
			checked: false,
		})
	})

	it("takes the alert down when nobody waits for its answer any more", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const asked = yield* Deferred.make<void>()
				const { desktop, lines } = native(() =>
					Effect.andThen(Deferred.succeed(asked, undefined), Effect.never),
				)
				const waiting = yield* Effect.forkChild(desktop.ask(window, box))
				yield* Deferred.await(asked)
				expect(lines).toEqual([])
				yield* Fiber.interrupt(waiting)
				expect(lines).toEqual([{ op: "dismiss", id: 0, token: 1 }])
			}),
		))

	it("picks a file of the kinds asked for, or none", async () => {
		const picker = {
			title: "Import Arc Themes",
			message: "Choose Arc’s sidebar file.",
			button: "Import",
			filter: { name: "Arc sidebar", extensions: ["json"] },
		}
		const chosen = native(() => Effect.succeed("/tmp/StorableSidebar.json"))
		expect(await Effect.runPromise(chosen.desktop.pickFile(window, picker))).toEqual(
			Option.some("/tmp/StorableSidebar.json"),
		)
		expect(chosen.requests).toEqual([
			{
				op: "pickFile",
				id: 0,
				title: "Import Arc Themes",
				message: "Choose Arc’s sidebar file.",
				button: "Import",
				extensions: ["json"],
			},
		])
		const cancelled = native(() => Effect.succeed(null))
		expect(await Effect.runPromise(cancelled.desktop.pickFile(window, picker))).toEqual(Option.none())
	})

	it("sends the Finder, the share sheet and the clipboard what they are to act on", async () => {
		const { desktop, lines, requests } = native(() => Effect.succeed(null))
		desktop.share(window, "https://example.com/", 120, 48)
		desktop.openPath("/tmp/report.pdf")
		desktop.reveal("/tmp/report.pdf")
		expect(lines).toEqual([
			{ op: "share", id: 0, value: "https://example.com/", x: 120, y: 48 },
			{ op: "openPath", id: 0, value: "/tmp/report.pdf" },
			{ op: "reveal", id: 0, value: "/tmp/report.pdf" },
		])
		await Effect.runPromise(desktop.trash("/tmp/report.pdf"))
		await Effect.runPromise(desktop.writePng(new Uint8Array([137, 80, 78, 71])))
		expect(requests).toEqual([
			{ op: "trash", id: 0, value: "/tmp/report.pdf" },
			{ op: "clipboardPng", id: 0, value: "iVBORw==" },
		])
	})

	it("asks for a file's picture at a size, and has none when Quick Look and the Finder have none", async () => {
		const drawn = native(() => Effect.succeed("iVBORw=="))
		expect(await Effect.runPromise(drawn.desktop.thumbnail("/tmp/report.pdf", 64))).toEqual(
			Option.some(new Uint8Array([137, 80, 78, 71])),
		)
		expect(drawn.requests).toEqual([{ op: "thumbnail", id: 0, value: "/tmp/report.pdf", size: 64 }])
		const none = native(() => Effect.succeed(null))
		expect(await Effect.runPromise(none.desktop.thumbnail("/tmp/gone", 64))).toEqual(Option.none())
		const gone = native(() => Effect.fail("WebKit stopped"))
		expect(await Effect.runPromise(gone.desktop.thumbnail("/tmp/gone", 64))).toEqual(Option.none())
	})

	it("tells the Dock of a file that arrived in Downloads", () => {
		const { desktop, lines } = native(() => Effect.succeed(null))
		desktop.downloadFinished("/Users/someone/Downloads/report.pdf")
		expect(lines).toEqual([
			{ op: "downloadFinished", id: 0, value: "/Users/someone/Downloads/report.pdf" },
		])
	})

	it("fails a move to the Trash the Finder refused", async () => {
		const { desktop } = native(() => Effect.fail("The file doesn’t exist."))
		expect(await Effect.runPromise(Effect.flip(desktop.trash("/tmp/gone")))).toMatchObject({
			_tag: "DesktopFailed",
			cause: "The file doesn’t exist.",
		})
	})

	it("gives up on a native side that never answers what asks nobody, but waits for a person", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const { desktop } = native(() => Effect.never)
				const thumbnail = yield* Effect.forkChild(desktop.thumbnail("/tmp/report.pdf", 64))
				const trash = yield* Effect.forkChild(Effect.flip(desktop.trash("/tmp/report.pdf")))
				const picture = yield* Effect.forkChild(
					webPicture(() => Effect.never, "https://a.test/i.png", 64),
				)
				const asked = yield* Effect.forkChild(desktop.ask(window, box))
				yield* TestClock.adjust(NATIVE_REQUEST_TIMEOUT)
				expect(yield* Fiber.join(thumbnail)).toEqual(Option.none())
				expect(yield* Fiber.join(trash)).toMatchObject({ _tag: "DesktopFailed" })
				expect(yield* Fiber.join(picture)).toEqual(Option.none())
				yield* TestClock.adjust("1 hour")
				expect(asked.pollUnsafe()).toBeUndefined()
				yield* Fiber.interrupt(asked)
			}).pipe(Effect.provide(TestClock.layer())),
		))
})

describe("Pictures as pixels under Rune", () => {
	it("are decoded by the native side at the size asked, and none when it cannot", async () => {
		const square = Buffer.alloc(2 * 2 * 4, 7).toString("base64")
		const { desktop, requests } = native((request) =>
			Effect.succeed(request.size === 2 ? square : Buffer.alloc(3).toString("base64")),
		)
		const png = new Uint8Array([137, 80, 78, 71])
		const pixels = await Effect.runPromise(desktop.pixels(png, 2))
		expect(Option.getOrThrow(pixels)).toEqual(new Uint8Array(16).fill(7))
		expect(requests).toEqual([
			{ op: "pixels", id: 0, value: Buffer.from(png).toString("base64"), size: 2 },
		])
		// Bytes of the wrong size are no picture of that size.
		expect(Option.isNone(await Effect.runPromise(desktop.pixels(png, 3)))).toBe(true)
		const failing = native(() => Effect.fail("gone"))
		expect(Option.isNone(await Effect.runPromise(failing.desktop.pixels(png, 2)))).toBe(true)
	})
})

describe("Memory under Rune", () => {
	it("is the last sample, asked for again once it is ten seconds old", async () => {
		let now = 0
		let samples = 0
		const sampler = memorySampler(
			() => {
				samples++
				return Effect.succeed({
					total: 16e9,
					available: 4e9 * samples,
					processes: { "501": 3e8, "502": 1e8 },
				})
			},
			() => now,
		)
		// The first read asks, and sees an answer that came at once.
		expect(sampler.memory()).toEqual({ total: 16e9, available: 4e9 })
		expect(sampler.processMemory()).toEqual(
			new Map([
				[501, 3e8],
				[502, 1e8],
			]),
		)
		expect(samples).toBe(1)
		now = 10_000
		sampler.memory()
		await Effect.runPromise(Effect.yieldNow)
		expect(samples).toBe(2)
		expect(sampler.memory()).toEqual({ total: 16e9, available: 8e9 })
	})

	it("is none until an answer that comes later, and none from a native side that cannot say", async () => {
		const answer = Deferred.makeUnsafe<unknown>()
		const later = memorySampler(() => Deferred.await(answer))
		expect(later.memory()).toBeUndefined()
		Deferred.doneUnsafe(answer, Effect.succeed({ total: 8e9, processes: {} }))
		await Effect.runPromise(Effect.yieldNow)
		expect(later.memory()).toEqual({ total: 8e9 })

		const sampler = memorySampler(() => Effect.succeed({ nonsense: true }))
		sampler.memory()
		await Effect.runPromise(Effect.yieldNow)
		expect(sampler.memory()).toBeUndefined()
		expect(sampler.processMemory().size).toBe(0)
	})
})

describe("nativeSync", () => {
	/** A Mac that seals by reversing, as the Keychain's key would, and keeps what it was asked. */
	const mac = (folder: string | null) => {
		const requests: Array<Readonly<Record<string, unknown>>> = []
		const sync = nativeSync((request) => {
			requests.push(request)
			const value = String(request.value ?? "")
			if (request.op === "chooseFolder") return Effect.succeed(folder)
			if (request.op === "syncProtect")
				return Effect.succeed(Buffer.from([...value].toReversed().join("")).toString("base64"))
			if (request.op === "syncUnlock")
				return Effect.succeed([...Buffer.from(value, "base64").toString()].toReversed().join(""))
			return Effect.fail("Unknown request")
		})
		return { sync, requests }
	}

	it("asks AppKit for a folder to create Bark Sync in, or the one to join", async () => {
		const { sync, requests } = mac("/Users/me/Dropbox")
		expect(await sync.choose(true)).toBe("/Users/me/Dropbox")
		expect(await mac(null).sync.choose(false)).toBeUndefined()
		expect(requests).toEqual([
			{
				op: "chooseFolder",
				id: 0,
				title: "Create Bark Sync inside this folder",
				message: "Create Bark Sync inside this folder",
				button: "Create Bark Sync",
				create: true,
			},
		])
	})

	it("seals the vault's key with the Mac's, and opens it again", async () => {
		const { sync, requests } = mac(null)
		const sealed = await sync.protect("secret settings")
		expect(sealed.toString()).toBe("sgnittes terces")
		expect(await sync.unlock(sealed)).toBe("secret settings")
		expect(requests.map(({ op }) => op)).toEqual(["syncProtect", "syncUnlock"])
	})

	it("fails when the Keychain refuses or the answer is no text", async () => {
		const refused = nativeSync(() =>
			Effect.fail("The user name or passphrase you entered is not correct."),
		)
		await expect(refused.protect("secret")).rejects.toBe(
			"The user name or passphrase you entered is not correct.",
		)
		const garbled = nativeSync(() => Effect.succeed(42))
		await expect(garbled.unlock(Buffer.from("x"))).rejects.toMatchObject({ _tag: "SchemaError" })
	})
})
