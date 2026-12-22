import { GroupId, ProfileIcon, ProfileId, TabId, ThemeId } from "@bark/protocol"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { PROTOCOL_VERSION } from "@bark/control"
import { discoveryFile } from "@bark/control/paths"
import { Deferred, Effect, Exit, Fiber, Layer, Queue, Result, Stdio, Stream } from "effect"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { mcpLayer, parseCaps, shownToAgent, slimState, statusLine } from "./mcp.ts"

describe("parseCaps", () => {
	it("always includes core, and adds the groups asked for", () => {
		const caps = Result.getOrThrow(parseCaps(" manage ,"))
		expect([...caps].sort()).toEqual(["core", "manage"])
	})

	it("reads all as every group an agent can be offered, but not the stream", () => {
		const caps = Result.getOrThrow(parseCaps("all"))
		expect(caps.has("eval")).toBe(true)
		expect(caps.has("manage")).toBe(true)
		expect(caps.has("stream")).toBe(false)
	})

	it("rejects a name it does not know, and names it", () => {
		const parsed = parseCaps("manage,evl")
		expect(Result.isFailure(parsed)).toBe(true)
		expect(Result.isFailure(parsed) && parsed.failure).toContain("evl")
	})

	it("rejects the stream group, which no MCP tool serves", () => {
		expect(Result.isFailure(parseCaps("stream"))).toBe(true)
	})
})

describe("slimState", () => {
	const tab = (id: string, title: string) => ({
		id: TabId.make(id),
		url: `https://example.com/${id}`,
		title,
		zone: "Today" as const,
		folder: null,
		favicon: null,
		tint: null,
		color: null,
		loading: false,
		canGoBack: false,
		canGoForward: false,
		audible: false,
		muted: false,
		problem: null,
		waking: false,
		asleep: false,
		snapshot: null,
		certificateError: false,
		name: null,
		pin: null,
		away: false,
	})
	const profile = (id: string, name: string, hidden = false) => ({
		id: ProfileId.make(id),
		name,
		themeId: ThemeId.make("bark"),
		icon: ProfileIcon.cases.Glyph.make({ name: "moon" }),
		tabs: [],
		activeTabId: null,
		private: hidden,
		pinnedCollapsed: false,
	})
	const state: Parameters<typeof slimState>[0] = {
		tabs: [tab("1", "One"), tab("2", "Two")],
		activeTabId: TabId.make("2"),
		groups: [
			{
				id: GroupId.make("g1"),
				name: "Research",
				color: "Blue",
				collapsed: false,
				tabs: [TabId.make("1")],
			},
			// Another profile's group, whose tab is not in `tabs`.
			{
				id: GroupId.make("g2"),
				name: "Elsewhere",
				color: "Red",
				collapsed: true,
				tabs: [TabId.make("9")],
			},
		],
		profiles: [
			profile("default", "Personal"),
			profile("p2", "Work"),
			profile("private-1", "Private", true),
		],
		activeProfileId: ProfileId.make("p2"),
		agent: { enabled: true, clients: 1, driving: [TabId.make("1")] },
	}

	it("names each tab's group and marks the active tab", () => {
		const slim = slimState(state)
		expect(slim.tabs.map((each) => [each.id, each.group, each.active])).toEqual([
			["1", "Research", false],
			["2", null, true],
		])
	})

	it("names the profiles a tab can open in, but not the Private one", () => {
		expect(slimState(state).profiles).toEqual([
			{ id: "default", name: "Personal", active: false },
			{ id: "p2", name: "Work", active: true },
		])
	})

	it("keeps only the groups of the tabs it lists", () => {
		expect(slimState(state).groups.map((group) => group.name)).toEqual(["Research"])
	})
})

describe("statusLine", () => {
	const status = {
		tab: TabId.make("4"),
		url: "https://example.com/",
		title: 'Say "hi"',
		loading: false,
		navigated: true,
		dialog: null,
	}

	it("quotes the page's title, since the page chose it", () => {
		expect(statusLine(status)).toBe('"Say \\"hi\\"" — https://example.com/ (tab 4) · navigated')
	})

	it("says a dialog is waiting, and how to answer it", () => {
		const line = statusLine({ ...status, navigated: false, dialog: "confirm: Leave?" })
		expect(line).toContain('dialog open: "confirm: Leave?"')
		expect(line).toContain("answer it with dialog")
	})

	it("calls an empty title untitled", () => {
		expect(statusLine({ ...status, title: "" }).startsWith("(untitled) — ")).toBe(true)
	})
})

describe("shownToAgent", () => {
	const labels = (...given: ReadonlyArray<string>) =>
		shownToAgent(given.map((label) => ({ label }))).map((image) => image.label)

	it("shows a styled shot's preview in place of its picture", () => {
		expect(labels("image", "preview")).toEqual(["preview"])
		expect(labels("shots[0].image", "shots[0].preview", "home")).toEqual(["shots[0].preview", "home"])
	})

	it("keeps a picture that has no preview beside it", () => {
		expect(labels("image", "mobile 393×852", "other.preview")).toEqual([
			"image",
			"mobile 393×852",
			"other.preview",
		])
	})
})

describe("mcpLayer", () => {
	it("hangs up on Bark when the client that started it goes", async () => {
		const profile = mkdtempSync(join(tmpdir(), "bark-mcp-"))
		const socket = join(profile, "s")
		writeFileSync(
			discoveryFile(profile),
			JSON.stringify({ protocolVersion: PROTOCOL_VERSION, socket, pid: process.pid }),
		)
		const asks = [
			{
				id: 1,
				method: "initialize",
				params: {
					protocolVersion: "2025-06-18",
					capabilities: {},
					clientInfo: { name: "test", version: "1" },
				},
			},
			{ method: "notifications/initialized" },
			{ id: 2, method: "tools/call", params: { name: "state", arguments: {} } },
		].map((ask) => `${JSON.stringify({ jsonrpc: "2.0", ...ask })}\n`)
		const run = Effect.gen(function* () {
			const connected = yield* Deferred.make<void>()
			const hungUp = yield* Deferred.make<void>()
			// A Bark that takes the connection and never answers.
			const server = createServer((client) => {
				Deferred.doneUnsafe(connected, Exit.void)
				client.resume().once("close", () => Deferred.doneUnsafe(hungUp, Exit.void))
			})
			yield* Effect.acquireRelease(
				Effect.callback<void>((resume) => void server.listen(socket, () => resume(Effect.void))),
				() => Effect.sync(() => server.close()),
			)
			const stdin = yield* Queue.make<Uint8Array>()
			yield* Queue.offerAll(
				stdin,
				asks.map((ask) => new TextEncoder().encode(ask)),
			)
			const serving = yield* Effect.forkScoped(
				Layer.launch(mcpLayer(profile, new Set(["core"]), false)).pipe(
					Effect.provide(Stdio.layerTest({ stdin: Stream.fromQueue(stdin) })),
				),
			)
			yield* Deferred.await(connected).pipe(Effect.timeout("2 seconds"))
			yield* Fiber.interrupt(serving)
			yield* Deferred.await(hungUp).pipe(Effect.timeout("2 seconds"))
		})
		await Effect.runPromise(run.pipe(Effect.scoped, Effect.provide(NodeServices.layer))).finally(() =>
			rmSync(profile, { recursive: true }),
		)
	})
})
