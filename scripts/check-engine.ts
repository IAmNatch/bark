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
