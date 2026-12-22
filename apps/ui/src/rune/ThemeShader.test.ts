/**
 * Writing a theme's own shader in the theme editor, as Rune draws it: each starter on the window, one with a
 * mistake in it, and the result over the desktop and in the floating sidebar. With `BARK_RUNE_CAPTURE` set,
 * each step is rendered offscreen.
 */
import { backdropOf, SHADER_STARTERS } from "@bark/protocol"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { runeFlow, waitForPatch } from "./flow.ts"

it(
	"draws the window with each shader to start from, and keeps the last good one through a mistake",
	() =>
		runeFlow(({ browser, shell, overlay, action, click, fill, capture, captureShell }) =>
			Effect.gen(function* () {
				browser.openTab("https://example.com/", true, "Today")
				const drawing = () =>
					[...shell.nodes.values()].find((node) => node.attrs.texture === "custom")?.attrs.shader
				const field = () =>
					[...overlay.nodes.values()].find((node) => node.attrs.class === "te-shader-field")
				action("EditTheme")
				yield* click("Custom")
				for (const { name, shader } of SHADER_STARTERS) {
					yield* click(name)
					yield* waitForPatch(() => expect(drawing()).toBe(shader))
					yield* waitForPatch(() => expect(field()?.attrs.value).toBe(shader))
					capture(`theme-shader-${name.toLowerCase()}`)
				}
				// A slider for each number, wherever its range starts.
				const sliders = [...overlay.nodes.values()].filter((node) => node.attrs.slider !== undefined)
				expect(sliders.map((node) => [node.attrs.label, node.attrs.min])).toEqual([
					["Hills", "0"],
					["Levels", "0"],
					["Lines", "0"],
				])
				const last = SHADER_STARTERS.at(-1)?.shader ?? ""
				// The memory host lets in whatever has a `shade`.
				yield* fill("Shader code", last.replace("fn shade", "fn shad"))
				yield* waitForPatch(() => {
					const said = [...overlay.nodes.values()].find((node) =>
						node.attrs.class?.includes("wrong"),
					)
					expect(said).toBeDefined()
				})
				expect(drawing()).toBe(last)
				capture("theme-shader-mistake")

				yield* click("Marble")
				yield* waitForPatch(() => expect(drawing()).toBe(SHADER_STARTERS[0].shader))
				const theme = browser.state().themes.find((each) => each.id === browser.state().themeId)
				// A preset is left as it is: the shader goes on a copy, in its light and dark versions.
				expect(theme?.origin).toBe("Custom")
				expect(theme && backdropOf(theme, "Dark").shader).toBe(SHADER_STARTERS[0].shader)

				action("EditTheme")
				browser.run({ _tag: "SetWindowOpacity", opacity: 0.5 })
				const opacity = () =>
					[...shell.nodes.values()].find((node) => node.attrs.class === "app")?.attrs.windowOpacity
				yield* waitForPatch(() => expect(opacity()).toBe("0.5"))
				captureShell("theme-shader-see-through", [])
				browser.run({ _tag: "SetWindowOpacity", opacity: 1 })
				yield* waitForPatch(() => expect(opacity()).toBe("1"))
				action("ToggleSidebar")
				yield* waitForPatch(() => expect(browser.state().sidebarVisible).toBe(false))
				browser.run({ _tag: "ShowFloatingSidebar" })
				yield* waitForPatch(() => expect(browser.state().sidebarFloating).toBe(true))
				yield* waitForPatch(() =>
					expect([...shell.nodes.values()].some((node) => node.attrs.floating !== undefined)).toBe(
						true,
					),
				)
				captureShell("theme-shader-floating", [])
			}),
		),
	// Each capture renders two frames with the Rune binary, when `BARK_RUNE_CAPTURE` asks for them.
	120_000,
)
