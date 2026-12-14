import { isBuiltin } from "node:module"
import { dirname, relative, resolve } from "node:path"
import { parseSync } from "oxc-parser"

// Check every source file, including type-only dependencies that disappear from the bundle.
// The macOS entry point wires the renderer, engine and desktop together.
const roots = [
	"apps/ui/src",
	"apps/shell/src",
	"packages/browser-state/src",
	"packages/protocol/src",
	"packages/engine/src",
	"packages/mod-ui/src",
	"packages/control/src",
]
const layer = (file: string) => {
	if (file === "apps/shell/src/macos/main.ts") return "entry"
	if (file === "apps/ui/src/rune/flow.ts") return "integration-test"
	if (
		file === "apps/shell/src/macos/Rune.ts" ||
		file === "apps/shell/src/macos/NativeBridge.ts" ||
		file === "apps/shell/src/macos/Updater.ts"
	)
		return "host"
	if (file === "apps/shell/src/sync/host.ts") return "sync-host"
	if (file.startsWith("apps/shell/src/macos/")) return "desktop"
	if (file.startsWith("apps/shell/src/engine/trial/") || file.endsWith("/test-browser.ts")) return "trial"
	if (file.startsWith("apps/shell/src/engine/")) {
		const adapter = file.split("/")[4]
		return !adapter || adapter.endsWith(".ts") || adapter === "portable" || adapter === "webauthn"
			? "portable"
			: "adapter/" + adapter
	}
	if (file.startsWith("apps/shell/")) return "browser"
	if (file.startsWith("apps/ui/src/rune/")) return "rune"
	if (file.startsWith("apps/ui/")) return "ui"
	if (file.startsWith("packages/")) return file.split("/")[1]
	return undefined
}
const allowed = new Map<string, ReadonlyArray<string>>([
	["browser", ["browser-state", "engine", "control", "sync-host"]],
	["ui", ["mod-ui"]],
	["rune", ["ui", "mod-ui"]],
	["portable", ["engine"]],
	["adapter", ["portable", "engine"]],
	["desktop", ["portable", "engine", "sync-host"]],
	["host", ["sync-host", "browser", "desktop", "portable", "engine", "ui", "rune", "trial"]],
	["trial", ["browser", "portable", "engine"]],
	["integration-test", ["browser", "portable", "trial", "ui", "rune"]],
])
const errors: string[] = []
const scan = new Bun.Transpiler({ loader: "ts" })
for (const root of roots) {
	for await (const name of new Bun.Glob("**/*.ts").scan(root)) {
		if (name.endsWith(".test.ts")) continue
		const file = root + "/" + name
		const from = layer(file)
		if (!from || from === "entry") continue
		const source = await Bun.file(file).text()
		const parsed = parseSync(file, source)
		if (parsed.errors.length) throw new AggregateError(parsed.errors, file)
		const imports = new Set([
			...parsed.module.staticImports.map((entry) => entry.moduleRequest.value),
			...parsed.module.staticExports.flatMap(({ entries }) =>
				entries.flatMap(({ moduleRequest }) => (moduleRequest ? [moduleRequest.value] : [])),
			),
			...scan.scanImports(source).map((entry) => entry.path),
		])
		for (const specifier of imports) {
			if (
				specifier === "electron" ||
				(isBuiltin(specifier) && ["ui", "browser-state", "protocol", "engine"].includes(from))
			) {
				errors.push(file + " imports " + specifier)
				continue
			}
			if (!specifier.startsWith(".") && !specifier.startsWith("@bark/")) continue
			const target = relative(process.cwd(), Bun.resolveSync(specifier, resolve(dirname(file))))
			const to = layer(target)
			if (
				!to ||
				to === from ||
				to === "protocol" ||
				allowed.get(from.startsWith("adapter/") ? "adapter" : from)?.includes(to)
			)
				continue
			errors.push(file + " imports " + target)
		}
	}
}

// Swift modules are compiled separately on the Mac. Also catch a direct framework import on Linux.
for (const [root, forbidden] of [
	["apps/ui/native/rune", ["WebKit", "BarkPages"]],
	["apps/shell/native/macos", ["WebKit", "BarkPages", "BarkRune"]],
	["apps/shell/native/webkit", ["BarkRune", "BarkDesktop"]],
] as const) {
	for await (const name of new Bun.Glob("**/*.swift").scan(root)) {
		const file = root + "/" + name
		if (file === "apps/shell/native/macos/Compose.swift") continue
		const source = await Bun.file(file).text()
		for (const module of forbidden) {
			if (new RegExp(`\\bimport\\s+${module}\\b`).test(source)) errors.push(file + " imports " + module)
		}
	}
}
if (errors.length) throw new Error("Host boundary violations\n" + errors.join("\n"))
console.log("Browser, renderer and page engine imports checked")

/** The reducer and saved tab formats must work outside the shell, without a native host. */
const state = await Bun.build({
	entrypoints: ["packages/browser-state/src/store.ts", "packages/browser-state/src/layout-prefs.ts"],
	target: "browser",
	write: false,
	plugins: [
		{
			name: "state-boundary",
			setup(build) {
				build.onResolve({ filter: /^(node:|@bark\/(engine|shell|ui)\b|.*\/apps\/)/ }, (args) => {
					throw new Error(args.importer + " depends on a host through " + args.path)
				})
			},
		},
	],
})
if (!state.success) throw new AggregateError(state.logs)
console.log("Browser state built without a native host")
