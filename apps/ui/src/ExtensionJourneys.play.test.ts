import type { BrowserState } from "@bark/protocol"
import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { mountOverlay, runPlay } from "./test-play.ts"
import { testBrowser } from "./test-shell.ts"

const id = "abcdefghijklmnopabcdefghijklmnop"
const chrome = HtmlLocator.role("radio", { name: "Chrome" })
const field = HtmlLocator.role("textbox", { name: "Chrome Web Store link or id" })
const button = (name: string) => HtmlLocator.role("button", { name })
const install = button("Install")
// The portable engine has no Chrome extension provider, so supply host replies at the UI boundary.
const state: BrowserState = { ...testBrowser, overlay: { _tag: "Settings", section: "Extensions" } }

it("rejects an invalid Store link and allows retry after the host rejects installation", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(state)
			yield* play.click(chrome)
			yield* play.type(field, "https://example.org/reader")
			yield* play.expect(install).toHaveAttribute("disabled")
			yield* play
				.expect(Locator.text("Paste a link to an extension's page in the Chrome Web Store."))
				.toExist()
			yield* play.keydown(field, "Enter")
			expect(shell.sent).toEqual([])
			const link = "https://chromewebstore.google.com/detail/reader/" + id
			yield* play.type(field, link)
			yield* play.expect(Locator.text("Ready to install. Press Enter.")).toExist()
			yield* play.keydown(field, "Enter")
			const request = { _tag: "InstallExtension", id }
			expect(shell.sent).toEqual([request])
			yield* shell.state({
				...state,
				extensionInstall: { _tag: "Failed", id, message: "Store unavailable" },
			})
			const error = Locator.text("Could not install it: Store unavailable")
			yield* play.expect(error).toExist()
			yield* play.expect(field).toHaveValue(link)
			yield* play.click(install)
			expect(shell.sent).toEqual([request, request])
			yield* shell.state({ ...state, extensionInstall: { _tag: "Installing", id } })
			yield* play.expect(error).toBeAbsent()
			yield* play.expect(button("Installing…")).toHaveAttribute("disabled")
		}),
	))

it("shows a pending install, clears the installed link, rejects duplicates and confirms removal", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(state)
			yield* play.click(chrome)
			yield* play.type(field, id)
			yield* play.click(install)
			const request = { _tag: "InstallExtension", id }
			expect(shell.sent).toEqual([request])
			yield* shell.state({ ...state, extensionInstall: { _tag: "Installing", id } })
			yield* play.expect(button("Installing…")).toHaveAttribute("disabled")
			yield* play.expect(Locator.text("Installing from the Chrome Web Store…")).toExist()
			yield* shell.state({
				...state,
				extensions: [{ id, name: "Reader", version: "2", pinned: false }],
			})
			yield* play.expect(field).toHaveValue("")
			yield* play.expect(Locator.text("Version 2")).toExist()
			for (const [webKit, label] of [
				["Loading", "Chromium only · Starting in WebKit…"],
				["Available", "Chromium and WebKit"],
				["Failed", "Chromium only · WebKit failed to load"],
				["Unavailable", "Chromium only"],
			] as const) {
				yield* shell.state({
					...state,
					extensions: [
						{
							id,
							name: "Reader",
							version: "2",
							pinned: false,
							runtimes: [
								{ engine: "Chromium", status: "Available" },
								{ engine: "WebKit", status: webKit },
							],
						},
					],
				})
				yield* play.expect(Locator.text(`Version 2 · ${label}`)).toExist()
			}
			yield* shell.state({
				...state,
				extensions: [
					{
						id,
						name: "Reader",
						version: "2",
						pinned: false,
						runtimes: [{ engine: "Servo", status: "Available" }],
					},
				],
			})
			yield* play.expect(Locator.text("Version 2 · Servo")).toExist()
			yield* play.type(field, id)
			yield* play.expect(install).toHaveAttribute("disabled")
			yield* play.expect(Locator.text("This extension is already installed.")).toExist()
			yield* play.keydown(field, "Enter")
			const remove = button("Remove Reader")
			yield* play.click(remove)
			yield* play.click(button("Keep"))
			yield* play.expect(button("Keep")).toBeAbsent()
			expect(shell.sent).toEqual([request])
			yield* play.click(remove)
			yield* play.click(button("Remove"))
			expect(shell.sent).toEqual([request, { _tag: "UninstallExtension", id }])
			yield* shell.state(state)
			yield* play.expect(remove).toBeAbsent()
			yield* play.expect(Locator.text("Extensions you install will appear here.")).toExist()
		}),
	))
