/** State delivery through Effect UI, the pipe and Rune's on_frame_drawn acknowledgment. */
import { helperProcess } from "./HelperProcess.ts"
import { encodeLine } from "./Wire.ts"
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { spawnSync, spawn } from "node:child_process"
import { createInterface } from "node:readline"

import { ModManifest, type BrowserState, backdropOf, ProfileId, TabId } from "@bark/protocol"
import { Effect, Queue, Schema } from "effect"
import { TestShell, testShell } from "../test-shell.ts"
import { sidebar, selected, documentFixture, littleState } from "./fixture.ts"
import type { Patch } from "./Host.ts"
import { mountShell } from "./Shell.ts"

const budget = 1000 / 144
const summarize = (name: string, values: number[]) => {
	values.sort((a, b) => a - b)
	const at = (p: number) => values[Math.ceil(p * values.length) - 1]?.toFixed(2)
	console.log(
		`${name} (ms) p50 ${at(0.5)}, p95 ${at(0.95)}, p99 ${at(0.99)}, worst ${at(1)}, >6.94ms ${values.filter((v) => v > budget).length}/${values.length}`,
	)
}
const executable = "apps/shell/dist/rune/release/bark-rune"
const manifest = Schema.decodeSync(Schema.fromJsonString(ModManifest))(
	readFileSync("packages/mod-ui/examples/focus/bark.focus.bark.json", "utf8"),
)
// A new tab at the front shifts every Today row. Move the last tab there repeatedly so the
// workload measures the UI work for those shifts without adding mount or page-loading time.
const reorder = Effect.gen(function* () {
	const shell = yield* TestShell
	const patches = yield* Queue.unbounded<Patch>()
	yield* mountShell((patch) => Queue.offerUnsafe(patches, patch))
	yield* Queue.take(patches)
	const state = sidebar(1000)
	let tabs = state.tabs
	yield* shell.state(state)
	yield* Queue.take(patches)
	const durations: number[] = []
	for (let i = 0; i < 110; i++) {
		tabs = [...tabs.slice(-1), ...tabs.slice(0, -1)]
		const next = selected({ ...state, tabs }, "0")
		const start = performance.now()
		yield* shell.state(next)
		const patch = yield* Queue.take(patches)
		if (i >= 10) durations.push(performance.now() - start)
		if (!patch.put.some((item) => item.attrs.virtual && item.children.length === tabs.length))
			throw new Error("Missing reordered tab list")
	}
	summarize("1,000 tabs • last tab to front, state to UI patch", durations)
}).pipe(Effect.scoped, Effect.provide(testShell()), Effect.timeout("30 seconds"))
await Effect.runPromise(reorder)

const scene = Effect.gen(function* () {
	const shell = yield* TestShell
	const patches = yield* Queue.unbounded<Patch>()
	yield* mountShell((p) => Queue.offerUnsafe(patches, p), helperProcess("apps/shell/dist/rune"))
	const state = sidebar(1000)
	const base = {
		...state,
		themes: state.themes.map((t) => ({
			...t,
			look: { _tag: "Fixed" as const, backdrop: { ...backdropOf(t, "Dark"), grain: 0.6 } },
		})),
	}
	const sample = (n: number) =>
		shell.state({
			...base,
			mods: [
				{ manifest, enabled: true, instance: "bench", shared: String(n), rows: [], status: "Ready" },
			],
		})
	const input: string[] = []
	const durations: number[] = []
	for (let i = 0; i < 105; i++) {
		const n = i % 5
		const start = performance.now()
		yield* sample(n)
		let progress = false,
			compact = false
		while (!progress || !compact) {
			const patch = yield* Queue.take(patches)
			if (i === 0) input.push(JSON.stringify(patch))
			progress ||= patch.put.some((item) => item.attrs.progress === String(n * 25))
			compact ||= patch.put.some((item) => item.attrs.label === "Log focus session, " + n + " / 4")
		}
		if (i >= 5) durations.push(performance.now() - start)
	}
	summarize("Focus shared state through both JSCore helpers to both native patches", durations)
	return input.join("\n") + "\n"
}).pipe(Effect.scoped, Effect.provide(testShell()), Effect.timeout("8 seconds"))

const replay = (input: string, panel?: { name: string; key?: string }) => {
	const dir = mkdtempSync(join(tmpdir(), "bark-frames-"))
	try {
		const script = join(dir, "scroll.json")
		writeFileSync(
			script,
			JSON.stringify(
				panel
					? panel.key === undefined
						? []
						: [
								{ t: 0.1, type: "drag", key: panel.key, dx: 65, dy: 8, dur: 1.75 },
								{ t: 2, type: "drag", key: panel.key, dx: -65, dy: -8, dur: 1.75 },
							]
					: [
							{ t: 0.1, type: "scroll", x: 128, y: 525, dy: -5600, dur: 1.75 },
							{ t: 2, type: "scroll", x: 128, y: 525, dy: 4200, dur: 1.75 },
							{ t: 3.9, type: "tap", x: 128, y: 525 },
						],
			),
		)
		const result = spawnSync(
			executable,
			[
				"--fixture",
				"--script",
				script,
				"--size",
				"1440x900",
				"--scale",
				"2",
				"--fps",
				"144",
				"--at",
				"4",
				"--tree",
				join(dir, "scene.json"),
				"--realtime",
			],
			{ env: { ...process.env, BARK_RUNE_REPLAY: "1" }, input, encoding: "utf8" },
		)
		if (result.status !== 0) throw new Error(result.stderr)
		const frames = result.stdout
			.split("\n")
			.filter((l) => l.startsWith("frame "))
			.map((l) => l.slice(6).split(" ").map(Number))
		if (frames.length < 576)
			throw new Error("Missing frame samples: " + frames.length + " " + result.stderr)
		const samples = frames.slice(12)
		console.log(
			panel
				? panel.name + " • offscreen at 144 Hz, 2880 × 1800"
				: "1,000 tabs and two Focus widgets • offscreen scroll at 144 Hz, 2880 × 1800, dark theme with grain",
		)
		console.log(result.stderr.trim())
		summarize(
			"Rune update and encode after 12 warmup frames",
			samples.map(([a = 0, b = 0]) => a + b),
		)
		const gaps = samples.map(([, , gap = 0]) => gap)
		console.log(
			`Intervals over 1.5 frame periods: ${gaps.filter((g) => g > budget * 1.5).length}/${gaps.length}, worst ${Math.max(...gaps).toFixed(2)} ms (offscreen submissions, no display present)`,
		)
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
}
replay(await Effect.runPromise(scene))
// Replay actual component trees and Rune input with no page or display compositor.
// This isolates render cost. The live smoke test covers the command round trip.
for (const [search, state, name, key] of [
	["view=overlay", { ...littleState, overlay: { _tag: "ThemeEditor" } }, "Theme editor", "te-pad"],
	["view=little&id=second", littleState, "Little Arc", "Reload"],
] as const) {
	const { doc, patches } = documentFixture(search, state)
	try {
		const start = performance.now()
		while (doc.find(key) === undefined && performance.now() - start < 3000)
			await new Promise((resolve) => setTimeout(resolve, 5))
		const id = doc.find(key)
		if (id === undefined) throw new Error("Missing " + key)
		replay(patches.join("\n") + "\n", { name, key: String(id) })
	} finally {
		doc.dispose()
	}
}
// Switch between three profiles of 1,000 tabs each, every other switch before the last has settled.
const switches = Effect.gen(function* () {
	const shell = yield* TestShell
	const patches = yield* Queue.unbounded<Patch>()
	yield* mountShell((p) => Queue.offerUnsafe(patches, p))
	const input = [JSON.stringify(yield* Queue.take(patches))]
	const base = sidebar(1000)
	const [profile] = base.profiles
	if (!profile) throw new Error("Missing the fixture's profile")
	const profiles = ["one", "two", "three"].map((name) => ({
		...profile,
		id: ProfileId.make(name),
		name,
		tabs: base.tabs.map((tab) => ({
			...tab,
			id: TabId.make(`${name}-${tab.id}`),
			title: `${name} ${tab.title}`,
		})),
		activeTabId: TabId.make(`${name}-0`),
	}))
	const states = profiles.map(({ id, tabs, activeTabId }): BrowserState => ({
		...base,
		profiles,
		activeProfileId: id,
		tabs,
		activeTabId,
	}))
	const show = (index: number) =>
		Effect.gen(function* () {
			const state = states[index % states.length]
			if (state) yield* shell.state(state)
			return yield* Queue.take(patches)
		})
	const durations: number[] = []
	input.push(JSON.stringify(yield* show(0)))
	let at = 0.2
	for (let i = 1; i <= 12; i++) {
		const start = performance.now()
		const patch = yield* show(i)
		durations.push(performance.now() - start)
		if (!patch.put.some((item) => item.attrs.settle)) throw new Error("Missing profile slide")
		input.push(`at ${at}`, JSON.stringify(patch))
		at += i % 2 ? 0.1 : 0.5
		if (i % 2 === 0) input.push(`at ${at - 0.1}`, JSON.stringify(yield* Queue.take(patches)))
	}
	summarize("Three profiles of 1,000 tabs • switch, state to UI patch", durations)
	return input.join("\n") + "\n"
}).pipe(Effect.scoped, Effect.provide(testShell()), Effect.timeout("20 seconds"))
replay(await Effect.runPromise(switches), { name: "Three profiles of 1,000 tabs, sliding" })
// Feed a new state at every submission. A skipped patch revision means that Rune
// coalesced inputs, even if its own update and encode time stayed below budget.
const paced = Effect.gen(function* () {
	const shell = yield* TestShell
	const dir = mkdtempSync(join(tmpdir(), "bark-stream-"))
	const proc = spawn(
		executable,
		[
			"--stream",
			"--fps",
			"144",
			"--at",
			"3",
			"--realtime",
			"--tree",
			join(dir, "scene.json"),
			"--size",
			"1440x900",
			"--scale",
			"2",
		],
		{ stdio: ["pipe", "pipe", "inherit"] },
	)
	const stopped = new Promise<number>((resolve) => {
		proc.once("exit", (code) => resolve(code ?? 1))
		proc.once("error", () => resolve(1))
	})
	yield* Effect.addFinalizer(() =>
		Effect.promise(async () => {
			proc.stdin.end()
			await stopped
			rmSync(dir, { recursive: true, force: true })
		}),
	)
	const frames = yield* Queue.unbounded<{ revision: number; ms: number; gap: number }>()
	createInterface({ input: proc.stdout }).on("line", (line) => {
		if (!line.startsWith("frame ")) return
		const [update = 0, encode = 0, gap = 0, revision = 0] = line.slice(6).split(" ").map(Number)
		Queue.offerUnsafe(frames, { revision, ms: update + encode, gap })
	})
	const state = sidebar(1000)
	const themes = state.themes.map((t) => ({
		...t,
		look: { _tag: "Fixed" as const, backdrop: backdropOf(t, "Dark") },
	}))
	let sent = 0
	const writes: number[] = []
	let start = 0
	yield* mountShell((p) => {
		proc.stdin.write(JSON.stringify(p) + "\n")
		sent++
		if (start) writes.push(performance.now() - start)
	})
	yield* shell.state(state)
	let frame = yield* Queue.take(frames)
	while (frame.revision < 2) frame = yield* Queue.take(frames)
	const native: number[] = [],
		gaps: number[] = []
	let missed = 0,
		merged = 0
	const first = sent
	for (let i = 0; i < 360; i++) {
		const next = selected(
			{
				...state,
				sidebarWidth: 280 + Math.round(30 * Math.sin(i / 30)),
				themes: themes.map((t) => ({
					...t,
					look: { ...t.look, backdrop: { ...t.look.backdrop, grain: (1 + Math.sin(i / 55)) / 2 } },
				})),
			},
			String(i % 12),
		)
		start = performance.now()
		yield* shell.state(next)
		const previous = frame.revision
		frame = yield* Queue.take(frames)
		if (frame.revision < first + i + 1) missed++
		merged += Math.max(0, frame.revision - previous - 1)
		native.push(frame.ms)
		gaps.push(frame.gap)
	}
	if (sent < first + 360) throw new Error("Missing state updates in paced benchmark")
	if (yield* Effect.promise(() => stopped)) throw new Error("Paced renderer failed")
	console.log("1,000 tabs • 360 continuous selections with simultaneous grain and width changes at 144 Hz")
	summarize("Effect UI and pipe write", writes)
	summarize("Rune update and encode including patch application", native)
	console.log(
		`States missing from next offscreen submission: ${missed}/360, coalesced patches: ${merged}, intervals over 1.5 periods: ${gaps.filter((g) => g > budget * 1.5).length}/360`,
	)
}).pipe(Effect.scoped, Effect.provide(testShell()), Effect.timeout("8 seconds"))
await Effect.runPromise(paced)
if (process.argv.includes("--offscreen")) process.exit(0)
// The rest shows a window, at the display's refresh rate: for a person at a terminal, or one who asks
// with `--visible`. An agent's or a script's run stops here, as with `--offscreen`.
if (!process.argv.includes("--visible") && (!process.stdin.isTTY || process.env.BARK_HEADLESS === "1")) {
	console.log("Skipped the visible window's run: pass --visible to show it")
	process.exit(0)
}

const child = spawn(executable, ["--bench"], {
	stdio: ["pipe", "pipe", "inherit"],
})
const exited = new Promise<number>((resolve) => {
	child.once("exit", (code) => resolve(code ?? 1))
	child.once("error", () => resolve(1))
})
interface Frame {
	revision: number
	update: number
	encode: number
	hz: number
	patch: number
}
const bench = Effect.gen(function* () {
	const frames = yield* Queue.unbounded<Frame>()
	createInterface({ input: child.stdout }).on("line", (line) => {
		if (!line.startsWith("drawn ")) return
		const [revision = 0, update = 0, encode = 0, hz = 0, patch = 0] = line.slice(6).split(" ").map(Number)
		Queue.offerUnsafe(frames, { revision, update, encode, hz, patch })
	})
	const shell = yield* TestShell
	const state = sidebar(1000)
	let sent = 0
	let written = 0
	let bytes = 0
	let nodes = 0
	yield* mountShell((patch) => {
		const line = encodeLine({ _tag: "Patch", patch }) + "\n"
		bytes = Buffer.byteLength(line)
		nodes = patch.put.length
		sent++
		child.stdin.write(line)
		written = performance.now()
	})
	const run = (label: string, count: number, change: (i: number) => BrowserState) =>
		Effect.gen(function* () {
			const endToEnd: number[] = [],
				ui: number[] = [],
				native: number[] = [],
				decode: number[] = [],
				work: number[] = []
			let hz = 0
			for (let i = 0; i < count + 10; i++) {
				const target = sent + 1
				const next = change(i)
				const start = performance.now()
				yield* shell.state(next)
				let frame = yield* Queue.take(frames)
				while (frame.revision < target) frame = yield* Queue.take(frames)
				const elapsed = performance.now() - start
				if (i === 0 && target === 2) console.log(`Initial sidebar ${nodes} nodes, ${bytes} bytes`)
				if (i < 10) continue
				hz = frame.hz || hz
				endToEnd.push(elapsed)
				ui.push(written - start)
				decode.push(frame.patch)
				native.push(frame.update + frame.encode)
				work.push(written - start + frame.patch + frame.update + frame.encode)
			}
			console.log(`
${label}, last patch ${nodes} nodes, ${bytes} bytes, display ${Math.round(hz) || "unknown"} Hz`)
			summarize("Effect UI and pipe write", ui)
			summarize("Rust decode and apply", decode)
			summarize("Rune update and encode", native)
			summarize("Combined measured CPU stages", work)
			summarize("State to drawn acknowledgment", endToEnd)
		})
	yield* run("1,000 tabs • selection", 100, (i) => selected(state, String(i % 2)))
	yield* run("1,000 tabs • resize", 60, (i) => ({ ...state, sidebarWidth: 280 + i }))
	const themes = state.themes.map((t) => ({
		...t,
		look: { _tag: "Fixed" as const, backdrop: backdropOf(t, "Light") },
	}))
	yield* run("1,000 tabs • grain drag", 50, (i) => ({
		...state,
		themes: themes.map((t) => ({
			...t,
			look: { ...t.look, backdrop: { ...t.look.backdrop, grain: (i + 1) / 61 } },
		})),
	}))
}).pipe(Effect.scoped, Effect.provide(testShell()), Effect.timeout("30 seconds"))

try {
	await Effect.runPromise(bench)
} finally {
	child.stdin.end()
	if (await exited) process.exitCode = 1
}
