import { BoostId, emptyBoost, type BrowserState } from "@bark/protocol"
import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { publish, withBrowserPlay } from "./test-browser-play.ts"
import { mountOverlay, runPlay } from "./test-play.ts"
import { sidebar } from "./rune/fixture.ts"

const anchor = { x: 120, y: 20, width: 28, height: 28 }
const button = (name: string | RegExp) => HtmlLocator.role("button", { name })

it("cycles the external-app permission for one origin without changing another", () =>
	withBrowserPlay(({ play }, browser) =>
		Effect.gen(function* () {
			const open = (url: string) =>
				Effect.gen(function* () {
					browser.openTab(url, true, "Today")
					yield* publish
					browser.run({ _tag: "OpenSiteControls", anchor })
					yield* publish
				})
			yield* open("https://first.example/")
			const apps = button(/^Apps/)
			for (const setting of ["Allow", "Block", "Ask", "Allow"] as const) {
				yield* play.click(apps)
				yield* publish
				expect(browser.state().site?.permissions.Apps).toBe(setting)
			}
			yield* play.expect(button(/^Apps.*Allowed/)).toExist()
			yield* play.keydown("document", "Escape")
			yield* publish
			yield* open("https://second.example/")
			yield* play.expect(button(/^Apps.*Ask/)).toExist()
			yield* play.keydown("document", "Escape")
			yield* publish
			yield* open("https://first.example/other")
			yield* play.expect(button(/^Apps.*Allowed/)).toExist()
		}),
	))

const boost = emptyBoost(BoostId.make("reading"), "example.org")
const site = {
	origin: "https://example.org",
	permissions: { Camera: "Ask", Microphone: "Ask", Location: "Ask", Notifications: "Ask", Apps: "Ask" },
	muted: false,
	zoom: 100,
	boostHost: boost.host,
	boost,
} satisfies NonNullable<BrowserState["site"]>
const controls: BrowserState = { ...sidebar(1), overlay: { _tag: "SiteControls", anchor }, site }

it("turns a disabled boost back on when picking a colour and reflects the browser reply", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state({ ...controls, site: { ...site, boost: { ...boost, enabled: false } } })
			const toggle = HtmlLocator.role("switch", { name: "Boost example.org" })
			yield* play.expect(toggle).toHaveAttribute("aria-checked", "false")
			yield* play.click(button("Sepia"))
			const change = { colors: "Sepia", enabled: true } as const
			expect(shell.sent).toEqual([{ _tag: "ChangeBoost", id: boost.id, change }])
			yield* shell.state({ ...controls, site: { ...site, boost: { ...boost, ...change } } })
			yield* play.expect(button("Sepia")).toHaveAttribute("aria-pressed", "true")
			yield* play.expect(toggle).toHaveAttribute("aria-checked", "true")
			yield* play.click(toggle)
			expect(shell.sent.at(-1)).toEqual({
				_tag: "ChangeBoost",
				id: boost.id,
				change: { enabled: false },
			})
		}),
	))

it("discards unsaved boost CSS on Back and sends only the changed field on Save", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(controls)
			const field = Locator.attr("placeholder", "body { … }")
			yield* play.click(button(/^Code/))
			yield* play.expect(button("Save")).toHaveAttribute("disabled")
			yield* play.type(field, "body { color: red }")
			yield* play.click(button("Back"))
			yield* play.click(button(/^Code/))
			yield* play.expect(field).toHaveValue("")
			expect(shell.sent).toEqual([])
			const css = "body { color: teal }"
			yield* play.type(field, css)
			yield* play.click(button("Save"))
			expect(shell.sent).toEqual([{ _tag: "ChangeBoost", id: boost.id, change: { css } }])
			yield* play.expect(field).toBeAbsent()
		}),
	))

it("pins and activates an extension for the current profile and hides installation in private browsing", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			const reader = { id: "reader", name: "Reader", version: "1", pinned: false }
			yield* shell.state({ ...controls, extensions: [reader] })
			const pin = button("Show Reader in the Address Bar")
			yield* play.expect(pin).toHaveAttribute("aria-pressed", "false")
			yield* play.click(pin)
			yield* shell.state({ ...controls, extensions: [{ ...reader, pinned: true }] })
			yield* play.expect(pin).toHaveAttribute("aria-pressed", "true")
			yield* play.click(button("Reader"))
			expect(shell.sent).toEqual([
				{ _tag: "ToggleExtensionPinned", id: reader.id },
				{
					_tag: "ActivateExtension",
					id: reader.id,
					profile: controls.activeProfileId,
					menu: false,
					anchor,
					alignment: "bottom right",
				},
			])
			yield* play.expect(button("Add Extension")).toExist()
			yield* shell.state({
				...controls,
				profiles: controls.profiles.map((p) => ({ ...p, private: true })),
			})
			yield* play.expect(button("Add Extension")).toBeAbsent()
		}),
	))
