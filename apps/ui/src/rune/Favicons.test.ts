/**
 * A tab's icon as Rune draws it through a reload: the engine says "no icon" as the new document commits and
 * the page's own icon only once it has fetched it again, and the row keeps its picture in between. With
 * `BARK_RUNE_CAPTURE` set, each step is rendered offscreen.
 */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { capture, runeFlow, waitForPatch } from "./flow.ts"
import type { Patch } from "./Host.ts"

/** An orange disc, 32 pixels across. */
const icon =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAbElEQVR4nO3UsQ0AIAhEUTZ2/0oHUAkIBxq5hPq/CqLX1ht17lKiUMxp3Iywhk0Q77gKgYqLEakAdJxFRMW3iL8B0fEJUYACFCAdkP6IChCNWMajEGz8CgASIYqjEKq4J+Q47IFwiWsxkChyA03TyTdtGk9LAAAAAElFTkSuQmCC"

type Item = Patch["put"][number]

const isIcon = (item: Item) => item.attrs.src?.startsWith("bark-icon://") === true

it("keeps a tab's icon in the sidebar while its page reloads", () =>
	runeFlow(({ browser, memory, shell }) =>
		Effect.gen(function* () {
			/**
			 * The shell's surface as the window draws it: the host hands Rune the bytes of each `bark-icon:`
			 * picture it loads from the shell (`Pictures.ts`), which here are the icon's own.
			 */
			const shoot = (name: string) =>
				capture(
					name + "-shell",
					new Map(
						[...shell.nodes].map(([id, item]) => [
							id,
							isIcon(item) ? { ...item, attrs: { ...item.attrs, imageData: icon } } : item,
						]),
					),
				)
			const iconShown = () => [...shell.nodes.values()].some(isIcon)
			/**
			 * Waits until Rune draws the tab titled `title`. The engine's events are handled in order, so once
			 * the title it sent last is drawn, so is all it sent before.
			 */
			const drawn = (title: string) =>
				waitForPatch(() =>
					expect(
						[...shell.nodes.values()].some((item) =>
							JSON.stringify(item).includes(JSON.stringify(title)),
						),
					).toBe(true),
				)

			const id = browser.openTab("https://github.example/", true, "Today")
			const page = Number(browser.contentsOf(id)!.id)
			// The page's first load, which the engine titles by its host.
			yield* drawn("github.example")
			memory.emit({ _tag: "Favicon", id: page, icon })
			memory.emit({ _tag: "Title", id: page, title: "GitHub" })
			yield* drawn("GitHub")
			expect(iconShown()).toBe(true)
			shoot("01-loaded")

			// A reload: as every host does, it says "no icon" as the new document commits.
			memory.emit({ _tag: "Start", id: page })
			memory.emit({ _tag: "Commit", id: page, url: "https://github.example/" })
			memory.emit({ _tag: "Favicon", id: page, icon: "" })
			memory.emit({ _tag: "Title", id: page, title: "GitHub, reloading" })
			yield* drawn("GitHub, reloading")
			shoot("02-reloading")
			expect(iconShown()).toBe(true)

			// The page's own icon, once fetched again.
			memory.emit({ _tag: "Favicon", id: page, icon })
			memory.emit({ _tag: "Title", id: page, title: "GitHub" })
			memory.emit({ _tag: "Finish", id: page })
			yield* drawn("GitHub")
			shoot("03-reloaded")
			expect(iconShown()).toBe(true)
		}),
	))
