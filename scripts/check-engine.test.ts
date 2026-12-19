import { dirname, posix } from "node:path"
import { describe, expect, it } from "vitest"
import { checkBrowserServiceImport, checkBrowserServiceSource } from "./check-engine.ts"

const resolveRelative = (specifier: string, file: string) =>
	posix.normalize(posix.join(dirname(file), specifier))

const check = (file: string, source: string) => checkBrowserServiceSource(file, source, resolveRelative)

describe("browser service DAG enforcement", () => {
	it("keeps agent state independent of tabs, history and page lifetime", () => {
		const agent = "apps/shell/src/browser/AgentControl.ts"
		for (const service of ["TabStore", "BrowserHistory", "PageLifecycle", "TabMaintenance"]) {
			const consumer = "apps/shell/src/browser/" + service + ".ts"
			expect(checkBrowserServiceImport(consumer, agent)).toBeUndefined()
			expect(checkBrowserServiceImport(agent, consumer)).toContain("violates browser service DAG")
		}
	})
	it("keeps command handlers independent of dispatch and workspace state independent of delivery", () => {
		const service = (name: string) => "apps/shell/src/browser/" + name + ".ts"
		for (const [consumer, provider] of [
			["CommandDispatcher", "ApplicationCommands"],
			["CommandDispatcher", "NavigationCommands"],
			["StateProjection", "WorkspaceProjection"],
			["WorkspaceProjection", "TabStore"],
		] as const) {
			expect(checkBrowserServiceImport(service(consumer), service(provider))).toBeUndefined()
			expect(checkBrowserServiceImport(service(provider), service(consumer))).toContain(
				"violates browser service DAG",
			)
		}
		for (const [from, to] of [
			["NavigationCommands", "ApplicationCommands"],
			["ApplicationCommands", "NavigationCommands"],
		] as const)
			expect(checkBrowserServiceImport(service(from), service(to))).toContain(
				"violates browser service DAG",
			)
	})
	it("allows strictly-lower-rank imports and external imports of the Browser facade", () => {
		expect(
			check(
				"apps/shell/src/browser/TabStore.ts",
				`import { ProfileRegistry } from "./ProfileRegistry.ts"\nimport { WindowChrome } from "./WindowChrome.ts"\n`,
			),
		).toEqual([])
		expect(
			check(
				"apps/shell/src/browser.ts",
				`import { CommandDispatcher } from "./browser/CommandDispatcher.ts"\n`,
			),
		).toEqual([])
		expect(check("apps/shell/src/runtime.ts", `import { Browser } from "./browser.ts"\n`)).toEqual([])
	})

	it("rejects reversed imports from lower-rank services to higher-rank services or the facade", () => {
		expect(
			check("apps/shell/src/browser/ProfileRegistry.ts", `import { TabStore } from "./TabStore.ts"\n`),
		).toEqual([
			"apps/shell/src/browser/ProfileRegistry.ts violates browser service DAG by importing apps/shell/src/browser/TabStore.ts",
		])
		expect(
			check("apps/shell/src/browser/TabStore.ts", `import { Browser } from "../browser.ts"\n`),
		).toEqual([
			"apps/shell/src/browser/TabStore.ts violates browser service DAG by importing apps/shell/src/browser.ts",
		])
	})

	it("rejects same-rank sibling imports (SiteControls <-> ExtensionsAndMods) and self-imports", () => {
		expect(
			check(
				"apps/shell/src/browser/SiteControls.ts",
				`import { ExtensionsAndMods } from "./ExtensionsAndMods.ts"\n`,
			),
		).toEqual([
			"apps/shell/src/browser/SiteControls.ts violates browser service DAG by importing apps/shell/src/browser/ExtensionsAndMods.ts",
		])
		expect(
			check(
				"apps/shell/src/browser/ExtensionsAndMods.ts",
				`import { SiteControls } from "./SiteControls.ts"\n`,
			),
		).toEqual([
			"apps/shell/src/browser/ExtensionsAndMods.ts violates browser service DAG by importing apps/shell/src/browser/SiteControls.ts",
		])
		expect(
			checkBrowserServiceImport(
				"apps/shell/src/browser/TabStore.ts",
				"apps/shell/src/browser/TabStore.ts",
			),
		).toBe(
			"apps/shell/src/browser/TabStore.ts violates browser service DAG by importing apps/shell/src/browser/TabStore.ts",
		)
	})

	it("rejects type-only imports and inline import() types that violate the DAG", () => {
		expect(
			check(
				"apps/shell/src/browser/TabStore.ts",
				`import type { CommandDispatcher } from "./CommandDispatcher.ts"\n`,
			),
		).toEqual([
			"apps/shell/src/browser/TabStore.ts violates browser service DAG by importing apps/shell/src/browser/CommandDispatcher.ts",
		])
		expect(
			check(
				"apps/shell/src/browser/TabStore.ts",
				`type Dispatcher = import("./CommandDispatcher.ts").CommandDispatcher\n`,
			),
		).toEqual([
			"apps/shell/src/browser/TabStore.ts violates browser service DAG by importing apps/shell/src/browser/CommandDispatcher.ts",
		])
	})

	it("rejects re-exports that violate the DAG", () => {
		expect(
			check(
				"apps/shell/src/browser/TabStore.ts",
				`export { CommandDispatcher } from "./CommandDispatcher.ts"\n`,
			),
		).toEqual([
			"apps/shell/src/browser/TabStore.ts violates browser service DAG by importing apps/shell/src/browser/CommandDispatcher.ts",
		])
		expect(check("apps/shell/src/browser/TabStore.ts", `export * from "./StateProjection.ts"\n`)).toEqual(
			[
				"apps/shell/src/browser/TabStore.ts violates browser service DAG by importing apps/shell/src/browser/StateProjection.ts",
			],
		)
	})

	it("rejects literal and computed dynamic import() calls that violate the DAG", () => {
		expect(
			check(
				"apps/shell/src/browser/TabStore.ts",
				`export const load = () => import("./CommandDispatcher.ts")\n`,
			),
		).toEqual([
			"apps/shell/src/browser/TabStore.ts violates browser service DAG by importing apps/shell/src/browser/CommandDispatcher.ts",
		])
		expect(
			check("apps/shell/src/browser/TabStore.ts", `export const load = (p: string) => import(p)\n`),
		).toEqual(["apps/shell/src/browser/TabStore.ts has a computed import"])
	})

	it("rejects bypassing the DAG through an intermediate file outside browser/ or a helper inside browser/", () => {
		expect(
			check(
				"apps/shell/src/x.ts",
				`import { CommandDispatcher } from "./browser/CommandDispatcher.ts"\n`,
			),
		).toEqual([
			"apps/shell/src/x.ts imports internal browser service apps/shell/src/browser/CommandDispatcher.ts",
		])
		expect(
			check("apps/shell/src/macos/main.ts", `import { TabStore } from "../browser/TabStore.ts"\n`),
		).toEqual([
			"apps/shell/src/macos/main.ts imports internal browser service apps/shell/src/browser/TabStore.ts",
		])
		expect(
			check("apps/shell/src/browser/helper.ts", `import { TabStore } from "./TabStore.ts"\n`),
		).toEqual([
			"apps/shell/src/browser/helper.ts imports internal browser service apps/shell/src/browser/TabStore.ts",
		])
		expect(
			check("apps/shell/src/browser/helper.ts", `import type { Browser } from "../browser.ts"\n`),
		).toEqual([
			"apps/shell/src/browser/helper.ts helper imports browser facade apps/shell/src/browser.ts",
		])
	})
})
