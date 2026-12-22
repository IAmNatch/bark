import {
	DEFAULT_THEME_ID,
	PRESET_THEMES,
	type ShaderProblem,
	ShellCommand,
	type ThemeId,
	textureOf,
} from "@bark/protocol"
import { Deferred, Effect, Option } from "effect"
import { expect, it } from "vitest"
import type { Browser } from "../browser.ts"
import { withBrowser } from "../engine/portable/test-browser.ts"
import { DesktopFailed } from "@bark/engine/desktop"

const shader = (n: number) => `fn shade(p: vec2f, t: f32, aspect: f32) -> vec2f { return p * ${n}.; }`
const write = (n: number, id = DEFAULT_THEME_ID) =>
	ShellCommand.cases.EditThemeShader.make({ id, shader: shader(n) })
const wear = (id: ThemeId) => ShellCommand.cases.SelectTheme.make({ id })
const made = (browser: Browser["Service"]) =>
	browser.state().themes.filter((theme) => theme.origin === "Custom")
const shaderOf = (theme: ReturnType<typeof made>[number] | undefined) =>
	theme?.look._tag === "Adaptive" ? theme.look.light.shader : theme?.look.backdrop.shader

/** A browser whose native side answers each check when the test says so. */
const withChecks = <E>(
	steps: (
		browser: Browser["Service"],
		answer: (problem?: ShaderProblem) => Effect.Effect<void>,
	) => Effect.Effect<void, E>,
) => {
	const asked: Array<Deferred.Deferred<ShaderProblem | null>> = []
	return withBrowser(
		(browser) =>
			steps(browser, (problem) =>
				Effect.gen(function* () {
					while (asked.length === 0) yield* Effect.sleep(1)
					yield* Deferred.succeed(asked.shift()!, problem ?? null)
					yield* Effect.sleep(5)
				}),
			),
		{
			desktop: {
				texture: () =>
					Effect.gen(function* () {
						const answer = Deferred.makeUnsafe<ShaderProblem | null>()
						asked.push(answer)
						return { problem: yield* Deferred.await(answer), picture: Option.none() }
					}),
			},
		},
	)
}

it("draws a preset's copy with the shaders written for it, one after the other", () =>
	withChecks((browser, answer) =>
		Effect.gen(function* () {
			browser.run(write(1))
			browser.run(write(2))
			yield* answer()
			yield* answer()
			expect(made(browser).map(shaderOf)).toEqual([shader(2)])
			expect(browser.state().themeId).toBe(made(browser)[0]!.id)
			// The preset again: another copy, and the first stays.
			browser.run(wear(DEFAULT_THEME_ID))
			browser.run(write(3))
			yield* answer()
			expect(made(browser).map(shaderOf)).toEqual([shader(2), shader(3)])
			// Written on the preset once more, it is not for a copy that is then chosen.
			browser.run(wear(DEFAULT_THEME_ID))
			browser.run(write(4))
			browser.run(wear(made(browser)[1]!.id))
			yield* answer()
			expect(made(browser).map(shaderOf)).toEqual([shader(2), shader(3)])
		}),
	))

it("draws no other theme with a shader, however late the check comes back", () =>
	withChecks((browser, answer) =>
		Effect.gen(function* () {
			browser.run(write(1))
			browser.run(write(2))
			const other = PRESET_THEMES[1]!.id
			browser.run(wear(other))
			yield* answer()
			expect(made(browser)).toEqual([])
			// The second was not for this theme either, nor one still on its way: nothing asks about them.
			browser.run(write(2))
			browser.run(write(3, other))
			yield* answer()
			expect(made(browser).map(shaderOf)).toEqual([shader(3)])
			expect(made(browser)[0]!.name).toBe(`${PRESET_THEMES[1]!.name} Custom`)
		}),
	))

it("says in the editor what is wrong, and when it could not find out", () =>
	withBrowser(
		(browser) =>
			Effect.gen(function* () {
				browser.runUserAction("EditTheme", "Ui")
				browser.run(write(1))
				while (!("checked" in (browser.state().overlay ?? {}))) yield* Effect.sleep(1)
				expect(browser.state().overlay).toMatchObject({
					checked: {
						shader: shader(1),
						problem: { line: null, message: expect.stringContaining("Try again") },
					},
				})
				expect(made(browser)).toEqual([])
				const worn = browser.state().themes.find((theme) => theme.id === browser.state().themeId)
				expect(worn?.look._tag === "Adaptive" && textureOf(worn.look.light)).toBe("Smooth")
			}),
		{ desktop: { texture: () => Effect.fail(new DesktopFailed({ cause: "gone" })) } },
	))
