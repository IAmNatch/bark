/** Reject transitive dependencies on a concrete host, even through service definitions. */
const result = await Bun.build({
	entrypoints: [
		"apps/shell/src/runtime.ts",
		"apps/shell/src/control/Control.ts",
		"apps/shell/src/engine/portable/platform.ts",
		"apps/shell/src/engine/portable/memory.ts",
	],
	target: "node",
	write: false,
	plugins: [
		{
			name: "host-boundary",
			setup(build) {
				build.onResolve({ filter: /^(electron(?:$|\/|-)|.*\/engine\/electron\/)/ }, (args) => {
					throw new Error(args.importer + " depends on the Electron host through " + args.path)
				})
			},
		},
	],
})
if (!result.success) throw new AggregateError(result.logs)
console.log("Browser, control and the in-memory host built without Electron")

// The reducer and saved tab formats must also work outside the shell.
const state = await Bun.build({
	entrypoints: ["packages/browser-state/src/store.ts", "packages/browser-state/src/layout-prefs.ts"],
	target: "browser",
	write: false,
	plugins: [
		{
			name: "state-boundary",
			setup(build) {
				build.onResolve(
					{ filter: /^(node:|electron(?:$|\/|-)|@bark\/(engine|shell|ui)\b|.*\/apps\/)/ },
					(args) => {
						throw new Error(args.importer + " depends on a host through " + args.path)
					},
				)
			},
		},
	],
})
if (!state.success) throw new AggregateError(state.logs)
console.log("Browser state built without a native host")
