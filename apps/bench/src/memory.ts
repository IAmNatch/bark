#!/usr/bin/env bun
/**
 * `bun run bench:memory`: what running WebKit beside Chromium costs in memory. Starts this workspace's
 * build in a fresh profile once per configuration and run, opens the same tabs in each, and adds up the
 * physical footprint (Activity Monitor's Memory column) of every Bark process: Electron's tree, and the
 * WebKit processes macOS starts for it outside that tree (`com.apple.WebKit.*`, children of launchd).
 *
 *     bun run bench:memory                   10 local pages, 3 runs of each configuration
 *     bun run bench:memory --tabs 20 --runs 5
 *     bun run bench:memory --real            10 real sites instead (the network counts too)
 *     bun run bench:memory --out memory.json
 *
 * macOS 14 or later only, with the WebKit addon built (`bun run build` in apps/shell).
 */
import { ShellCommand } from "@bark/protocol"
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient"
import * as NodeRuntime from "@effect/platform-node/NodeRuntime"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { dlopen, FFIType } from "bun:ffi"
import { Console, Effect, FileSystem, Layer, Option, Schema } from "effect"
import { Command, Flag } from "effect/cli"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as Socket from "effect/socket/Socket"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { BenchError, launch, type ProcessRow, processRows, SHELL_DIR, subtree } from "./bark.ts"
import { closeStrays, openToday } from "./scenarios.ts"
import { TestSite } from "./site.ts"
import { percentile } from "./stats.ts"

type Engine = "Chromium" | "WebKit"

interface Config {
	readonly name: string
	readonly description: string
	readonly hybrid: boolean
	/** The engine the tab at `index` opens in. */
	readonly engineOf: (index: number) => Engine
}

const CONFIGS: ReadonlyArray<Config> = [
	{
		name: "chromium",
		description: "Chromium alone (BARK_HYBRID=0), as release builds run",
		hybrid: false,
		engineOf: () => "Chromium",
	},
	{
		name: "hybrid",
		description: "WebKit beside Chromium, every tab in Chromium",
		hybrid: true,
		engineOf: () => "Chromium",
	},
	{
		name: "hybrid-split",
		description: "WebKit beside Chromium, every other tab in WebKit",
		hybrid: true,
		engineOf: (index) => (index % 2 === 1 ? "WebKit" : "Chromium"),
	},
	{
		name: "hybrid-webkit",
		description: "WebKit beside Chromium, every tab in WebKit",
		hybrid: true,
		engineOf: () => "WebKit",
	},
]

/** Pages that load without signing in and change little from day to day. */
const REAL_SITES = [
	"https://en.wikipedia.org/wiki/Web_browser",
	"https://github.com/WebKit/WebKit",
	"https://developer.mozilla.org/en-US/docs/Web/JavaScript",
	"https://news.ycombinator.com/",
	"https://www.bbc.com/news",
	"https://www.youtube.com/",
	"https://stackoverflow.com/questions",
	"https://www.theverge.com/",
	"https://docs.github.com/en",
	"https://www.apple.com/",
]

/** How long the tabs are left once open before measuring: pages finish their work and caches settle. */
const SETTLE = "10 seconds"
/** How long real sites get to load: their URLs redirect and some never stop loading, so it is not awaited. */
const REAL_LOAD = "20 seconds"

// BOUNDARY: libSystem's responsibility API, which Activity Monitor uses to give an app's WebKit processes
// to it. A process started from a terminal is the terminal app's, so this tells Bark's WebKit processes
// from other apps' but not from the terminal's: those running before Bark started are left out as well.
const libSystem = dlopen("/usr/lib/libSystem.B.dylib", {
	responsibility_get_pid_responsible_for_pid: { args: [FFIType.i32], returns: FFIType.i32 },
})
const responsibleFor = (pid: number): number =>
	libSystem.symbols.responsibility_get_pid_responsible_for_pid(pid)

const isWebKit = (row: ProcessRow) => row.command.includes("/com.apple.WebKit.")

/** BOUNDARY: what `footprint --json` writes, in bytes. */
const FootprintJson = Schema.fromJsonString(
	Schema.Struct({
		"total footprint": Schema.Finite,
		processes: Schema.Array(
			Schema.Struct({ name: Schema.String, pid: Schema.Finite, footprint: Schema.Finite }),
		),
	}),
)
const decodeFootprint = Schema.decodeUnknownEffect(FootprintJson)

const MB = 1024 * 1024

/** What one measurement found, in MB. */
interface Sample {
	/** Every process together, shared memory counted once. */
	readonly totalMb: number
	readonly chromiumMb: number
	readonly webkitMb: number
	readonly processes: number
	readonly webkitProcesses: number
}

const listing = Effect.gen(function* () {
	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
	return processRows(
		yield* spawner.string(ChildProcess.make("ps", ["-A", "-o", "pid=,ppid=,rss=,command="])),
	)
})

/** The physical footprint of Electron's tree under `root` and the WebKit processes started for it since. */
const measure = Effect.fn("Memory.measure")(function* (root: number, before: ReadonlySet<number>) {
	const fs = yield* FileSystem.FileSystem
	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
	const rows = yield* listing
	const owner = responsibleFor(root)
	const electron = subtree(rows, root)
	const webkit = rows.filter(
		(row) => isWebKit(row) && !before.has(row.pid) && responsibleFor(row.pid) === owner,
	)
	const file = yield* fs.makeTempFileScoped({ suffix: ".json" })
	const pids = [...electron, ...webkit].flatMap((row) => ["-p", String(row.pid)])
	yield* spawner.exitCode(
		ChildProcess.make("footprint", ["-j", file, ...pids], { stdout: "ignore", stderr: "ignore" }),
	)
	const report = yield* fs.readFileString(file).pipe(Effect.flatMap(decodeFootprint))
	const webkitPids = new Set(webkit.map((row) => row.pid))
	const sum = (engine: Engine) =>
		report.processes
			.filter((each) => webkitPids.has(each.pid) === (engine === "WebKit"))
			.reduce((total, each) => total + each.footprint, 0) / MB
	return {
		totalMb: report["total footprint"] / MB,
		chromiumMb: sum("Chromium"),
		webkitMb: sum("WebKit"),
		processes: report.processes.length,
		webkitProcesses: webkit.length,
	} satisfies Sample
})

/** The key `site-engines.json` keeps a URL's site under: its host without `www.`. */
const siteOf = (url: string) => new URL(url).hostname.replace(/^www\./, "")

interface Run {
	readonly empty: Sample
	readonly tabs: Sample
}

const runOnce = (config: Config, urls: ReadonlyArray<string>, real: boolean) =>
	Effect.gen(function* () {
		const site = yield* TestSite
		const before = new Set((yield* listing).filter(isWebKit).map((row) => row.pid))
		const sites = Object.fromEntries(urls.map((url, index) => [siteOf(url), config.engineOf(index)]))
		const bark = yield* launch([{ name: "Bench", favorites: [], pinned: [] }], {
			env: { BARK_HYBRID: config.hybrid ? "1" : "0" },
			files: { "site-engines.json": JSON.stringify({ sites }) },
		})
		yield* closeStrays(bark, new URL(site.url(0)).port)
		yield* Effect.sleep(SETTLE)
		const empty = yield* measure(bark.pid, before)
		if (real) {
			yield* Effect.forEach(urls, (input) => bark.send(ShellCommand.cases.OpenTab.make({ input })), {
				discard: true,
			})
			yield* Effect.sleep(REAL_LOAD)
		} else yield* openToday(bark, urls)
		yield* Effect.sleep(SETTLE)
		const tabs = yield* measure(bark.pid, before)
		return { empty, tabs } satisfies Run
	}).pipe(Effect.scoped)

const median = (values: ReadonlyArray<number>) =>
	percentile(
		[...values].sort((a, b) => a - b),
		0.5,
	)

/** Each figure of a sample, the median over the runs. */
const medianOf = (samples: ReadonlyArray<Sample>): Sample => ({
	totalMb: median(samples.map((each) => each.totalMb)),
	chromiumMb: median(samples.map((each) => each.chromiumMb)),
	webkitMb: median(samples.map((each) => each.webkitMb)),
	processes: median(samples.map((each) => each.processes)),
	webkitProcesses: median(samples.map((each) => each.webkitProcesses)),
})

const mb = (value: number) => `${Math.round(value)}`.padStart(7)
const spread = (values: ReadonlyArray<number>) =>
	`${Math.round(Math.min(...values))}–${Math.round(Math.max(...values))}`.padStart(11)

const memory = Command.make(
	"bench:memory",
	{
		tabs: Flag.Int("tabs").pipe(Flag.withDescription("How many tabs to open"), Flag.withDefault(10)),
		runs: Flag.Int("runs").pipe(Flag.withDescription("Runs of each configuration"), Flag.withDefault(3)),
		real: Flag.Boolean("real").pipe(
			Flag.withDescription(`Open ${REAL_SITES.length} real sites instead of the local pages`),
			Flag.withDefault(false),
		),
		out: Flag.String("out").pipe(
			Flag.withDescription("Save every sample to this JSON file"),
			Flag.optional,
		),
	},
	({ tabs, runs, real, out }) =>
		Effect.gen(function* () {
			if (process.platform !== "darwin" || !existsSync(join(SHELL_DIR, "dist/embedded-webkit.node")))
				return yield* new BenchError({
					message:
						"Needs macOS 14 or later and the WebKit addon: run `bun run build` in apps/shell",
				})
			const site = yield* TestSite
			const urls = real ? REAL_SITES : Array.from({ length: tabs }, (_, index) => site.url(index + 1))
			yield* Console.log(
				`${urls.length} ${real ? "real sites" : "local pages"}, ${runs} runs of each configuration, the median shown (MB of physical footprint)\n`,
			)
			const results: Array<{ config: Config; runs: ReadonlyArray<Run> }> = []
			for (const config of CONFIGS) {
				const done: Array<Run> = []
				for (let run = 0; run < runs; run++) done.push(yield* runOnce(config, urls, real))
				results.push({ config, runs: done })
				yield* Console.log(`  ${config.name}: done`)
			}

			const baseline = medianOf((results[0]?.runs ?? []).map((run) => run.tabs)).totalMb
			const baselineEmpty = medianOf((results[0]?.runs ?? []).map((run) => run.empty)).totalMb
			yield* Console.log(
				`\n${"config".padEnd(15)}${"no tabs".padStart(8)}${"+".padStart(7)}${`${urls.length} tabs`.padStart(8)}${"range".padStart(11)}${"+".padStart(7)}${"Chromium".padStart(9)}${"WebKit".padStart(7)}${"WK procs".padStart(9)}  description`,
			)
			for (const { config, runs: done } of results) {
				const empty = medianOf(done.map((run) => run.empty))
				const full = medianOf(done.map((run) => run.tabs))
				const plus = (value: number, base: number) =>
					config === results[0]?.config
						? "".padStart(7)
						: `${value >= base ? "+" : ""}${Math.round(value - base)}`.padStart(7)
				yield* Console.log(
					`${config.name.padEnd(15)} ${mb(empty.totalMb)}${plus(empty.totalMb, baselineEmpty)} ${mb(full.totalMb)}${spread(done.map((run) => run.tabs.totalMb))}${plus(full.totalMb, baseline)}  ${mb(full.chromiumMb)}${mb(full.webkitMb)}${`${full.webkitProcesses}`.padStart(9)}  ${config.description}`,
				)
			}
			yield* Console.log(
				"\n“+” is against chromium. Chromium and WebKit are each engine's processes added up, so shared memory counts in each; the totals count it once.",
			)
			if (Option.isSome(out)) {
				const fs = yield* FileSystem.FileSystem
				yield* fs.writeFileString(
					out.value,
					JSON.stringify(
						{
							date: new Date().toISOString(),
							pages: real ? "real" : "local",
							urls,
							results: results.map(({ config, runs: done }) => ({
								name: config.name,
								runs: done,
							})),
						},
						null,
						"\t",
					),
				)
				yield* Console.log(`Saved to ${out.value}`)
			}
		}),
).pipe(Command.withDescription("Benchmark the memory of running WebKit beside Chromium"))

Command.run(memory, { version: "0.0.0" }).pipe(
	Effect.provide(
		TestSite.layer.pipe(
			Layer.provideMerge(
				Layer.mergeAll(
					NodeServices.layer,
					NodeHttpClient.layerFetch,
					Socket.layerWebSocketConstructorGlobal,
				),
			),
		),
	),
	NodeRuntime.runMain,
)
