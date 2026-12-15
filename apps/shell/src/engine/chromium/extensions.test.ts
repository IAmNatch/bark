import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import { afterEach, describe, expect, it } from "vitest"
import type { ExtensionsRequest } from "../portable/transport.ts"
import { chromiumExtensions, declaresActiveTab, popupOf } from "./extensions.ts"
import { TAB_IDS_ID, TAB_IDS_VERSION } from "./tab-ids.ts"

const folders: Array<string> = []
const folder = () => {
	const made = mkdtempSync(join(tmpdir(), "bark-extensions-"))
	folders.push(made)
	return made
}
afterEach(() => {
	for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true })
})

/** An extension's folder as an install leaves it: `<id>/<version>` with its manifest. */
const unpacked = (
	root: string,
	id: string,
	manifest: { readonly name: string; readonly version: string },
) => {
	const path = join(root, id, "1.0_0")
	mkdirSync(path, { recursive: true })
	writeFileSync(join(path, "manifest.json"), JSON.stringify(manifest))
	return path
}

/** Chrome behind the keeper: what it has loaded, by folder, as `extensions.rs` lists it. */
const fakeChrome = () => {
	const loaded = new Map<string, { id: string; enabled: boolean }>()
	const asked: Array<ExtensionsRequest> = []
	const listed = () =>
		[...loaded].map(([path, { id, enabled }]) => ({
			id,
			name: id === TAB_IDS_ID ? "Bark tabs" : `Extension ${id.slice(0, 4)}`,
			version: "1",
			enabled,
			path,
		}))
	const request = (request: ExtensionsRequest) =>
		Effect.sync(() => {
			asked.push(request)
			if (request.action === "load")
				loaded.set(request.path, {
					// Bark's own extension has its key's id; the others are named by their folder here.
					id: request.path.includes(TAB_IDS_ID)
						? TAB_IDS_ID
						: (request.path.split("/").at(-2) ?? ""),
					enabled: true,
				})
			if (request.action === "remove")
				for (const [path, each] of loaded) if (each.id === request.extension) loaded.delete(path)
			return listed()
		})
	return { request, asked, loaded }
}

const hostOf = (
	root: string,
	chrome: ReturnType<typeof fakeChrome>,
	nativeFrom: ReadonlyArray<string> = [],
) => ({
	profile: "work",
	folder: join(root, "Extensions"),
	borrowed: undefined,
	preinstall: [],
	request: chrome.request,
	createView: () => {
		throw new Error("No popup in this test")
	},
	approveInstall: () => Effect.succeed(true),
	chromeVersion: "158.0.8127.108",
	locale: "en-US",
	nativeHosts: { folder: join(root, "Chromium", "NativeMessagingHosts"), from: nativeFrom },
	runFork: Effect.runFork,
})

const ublock = "ddkjiahejlhfcafbddmgiahcphecmpfh"

describe("chromiumExtensions", () => {
	it("asks nothing of Chrome for a profile without extensions", async () => {
		const chrome = fakeChrome()
		const { ready } = chromiumExtensions(hostOf(folder(), chrome))
		await Effect.runPromise(ready)
		expect(chrome.asked).toEqual([])
	})

	it("loads the extensions Chrome lost from the profile's folder, with Bark's own unlisted", async () => {
		const root = folder()
		const chrome = fakeChrome()
		const path = unpacked(join(root, "Extensions"), ublock, { name: "uBlock Origin Lite", version: "1" })
		const { extensions, ready } = chromiumExtensions(hostOf(root, chrome))
		await Effect.runPromise(ready)
		expect(chrome.asked.map((each) => each.action)).toEqual(["list", "load", "load"])
		// Bark's own extension, which finds its tabs' ids, is written beside the person's.
		const tabIds = join(root, "Extensions", TAB_IDS_ID, TAB_IDS_VERSION)
		expect(readdirSync(tabIds).toSorted()).toEqual(["content.js", "manifest.json", "worker.js"])
		expect(chrome.asked).toContainEqual({ action: "load", path })
		expect(extensions.list().map((each) => each.id)).toEqual([ublock])
		expect(extensions.has(TAB_IDS_ID)).toBe(false)
	})

	it("takes the native messaging hosts other browsers have for its extensions alone, and keeps its own", async () => {
		const root = folder()
		const chrome = fakeChrome()
		const other = join(root, "Chrome", "NativeMessagingHosts")
		mkdirSync(other, { recursive: true })
		const forUblock = JSON.stringify({
			name: "com.example.app",
			allowed_origins: [`chrome-extension://${ublock}/`],
		})
		const forAnother = JSON.stringify({
			name: "com.example.other",
			allowed_origins: ["chrome-extension://abc/"],
		})
		writeFileSync(join(other, "com.example.app.json"), forUblock)
		writeFileSync(join(other, "com.example.other.json"), forAnother)
		writeFileSync(join(other, "notes.txt"), "not a host")
		const own = join(root, "Chromium", "NativeMessagingHosts")
		mkdirSync(own, { recursive: true })
		writeFileSync(join(own, "com.bark.own.json"), "{}")
		// A copy taken when an extension it names was installed, which has since gone.
		writeFileSync(join(own, "com.example.other.json"), forAnother)
		unpacked(join(root, "Extensions"), ublock, { name: "uBlock Origin Lite", version: "1" })
		const { ready } = chromiumExtensions(hostOf(root, chrome, [other, join(root, "Missing")]))
		await Effect.runPromise(ready)
		expect(readdirSync(own).toSorted()).toEqual(["com.bark.own.json", "com.example.app.json"])
	})

	it("replaces an older Bark extension of tab ids Chrome still has, and its files", async () => {
		const root = folder()
		const chrome = fakeChrome()
		const old = join(root, "Extensions", TAB_IDS_ID, "1_0")
		mkdirSync(old, { recursive: true })
		chrome.loaded.set(old, { id: TAB_IDS_ID, enabled: true })
		unpacked(join(root, "Extensions"), ublock, { name: "uBlock Origin Lite", version: "1" })
		const { ready } = chromiumExtensions(hostOf(root, chrome))
		await Effect.runPromise(ready)
		expect(chrome.asked).toContainEqual({
			action: "load",
			path: join(root, "Extensions", TAB_IDS_ID, TAB_IDS_VERSION),
		})
		expect(readdirSync(join(root, "Extensions", TAB_IDS_ID))).toEqual([TAB_IDS_VERSION])
	})

	it("removes an extension from Chrome and its files from the folder", async () => {
		const root = folder()
		const chrome = fakeChrome()
		unpacked(join(root, "Extensions"), ublock, { name: "uBlock Origin Lite", version: "1" })
		const { extensions, ready } = chromiumExtensions(hostOf(root, chrome))
		await Effect.runPromise(ready)
		extensions.uninstall(ublock)
		await Effect.runPromise(Effect.sleep("50 millis"))
		expect(extensions.has(ublock)).toBe(false)
		expect(readdirSync(join(root, "Extensions"))).toEqual([TAB_IDS_ID])
	})
})

describe("declaresActiveTab", () => {
	it("is whether the manifest asks for activeTab, which Chrome grants on the button's click", () => {
		expect(declaresActiveTab({ permissions: ["storage", "activeTab"] })).toBe(true)
		expect(declaresActiveTab({ permissions: ["tabs"] })).toBe(false)
		expect(declaresActiveTab({ optional_permissions: ["activeTab"] })).toBe(false)
		expect(declaresActiveTab(undefined)).toBe(false)
	})
})

describe("popupOf", () => {
	it("is the page a toolbar button opens, of any version of the manifest", () => {
		expect(popupOf({ action: { default_popup: "/popup.html" } })).toBe("popup.html")
		expect(popupOf({ browser_action: { default_popup: "ui/menu.html" } })).toBe("ui/menu.html")
		expect(popupOf({ page_action: { default_popup: "page.html" } })).toBe("page.html")
	})

	it("is none for a button that only hears its click", () => {
		expect(popupOf({ action: {} })).toBeUndefined()
		expect(popupOf({ action: { default_popup: "" } })).toBeUndefined()
		expect(popupOf(undefined)).toBeUndefined()
	})
})
