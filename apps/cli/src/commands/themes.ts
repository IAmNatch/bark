/** Themes: how the window looks, and making one. */
import { MAX_THEME_NAME, themeLine } from "@bark/control"
import { ThemeColor, ThemeId, ThemeMode, ThemeTexture } from "@bark/protocol"
import { Console, Effect, FileSystem, Option, Schema } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { run, print, output, optional } from "./shared.ts"

const Colors = Schema.Array(ThemeColor)

const colorFlag = (name: string, description: string) =>
	Flag.String(name).pipe(
		Flag.withDescription(description),
		Flag.map((list) => list.split(",").map((color) => color.trim())),
		Flag.withSchema(Colors),
		Flag.optional,
	)

const design = {
	colors: colorFlag("colors", "One to three #rrggbb colors, comma separated"),
	darkColors: colorFlag("dark-colors", "Auto's colors in dark mode (default: made from --colors)"),
	mode: Flag.Literals("mode", ThemeMode.literals).pipe(Flag.optional),
	texture: Flag.Literals("texture", ThemeTexture.literals).pipe(Flag.optional),
	shader: Flag.String("shader").pipe(
		Flag.withDescription("A file of WGSL with fn shade, for the Custom texture"),
		Flag.optional,
	),
	grain: Flag.Finite("grain").pipe(Flag.withDescription("Film grain, 0 to 1"), Flag.optional),
	intensity: Flag.Finite("intensity").pipe(
		Flag.withDescription("How much of the colors shows, 0 to 1"),
		Flag.optional,
	),
}

/** What the flags design, with the shader read from its file. */
const designOf = (flags: Command.Command.Config.Infer<typeof design>) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const shader = Option.isNone(flags.shader)
			? undefined
			: yield* fs.readFileString(resolve(flags.shader.value))
		return {
			colors: optional(flags.colors),
			darkColors: optional(flags.darkColors),
			mode: optional(flags.mode),
			texture: optional(flags.texture),
			shader,
			grain: optional(flags.grain),
			intensity: optional(flags.intensity),
		}
	})

const themeId = Argument.String("id").pipe(Argument.withSchema(ThemeId))
const changed = Flag.String("id").pipe(
	Flag.withSchema(ThemeId),
	Flag.withDescription("The theme to start from (default: a new one)"),
	Flag.optional,
)

export const themeCommands = {
	theme_list: Command.make("themes", { id: themeId.pipe(Argument.optional) }, ({ id }) =>
		run((client) => client("theme_list", { id: optional(id) })).pipe(
			Effect.flatMap((list) =>
				print(list, () =>
					list.themes
						.map((theme) => `${theme.id === list.wearing ? "*" : " "} ${themeLine(theme)}`)
						.join("\n"),
				),
			),
		),
	).pipe(Command.withDescription("The themes ('*' is the one the window shows)")),

	theme_preview: Command.make(
		"theme-preview",
		{ id: changed, output, ...design },
		({ id, output: file, ...flags }) =>
			Effect.gen(function* () {
				const designed = yield* designOf(flags)
				const pictures = yield* run((client) =>
					client("theme_preview", { id: optional(id), ...designed }),
				)
				const fs = yield* FileSystem.FileSystem
				const base = Option.getOrElse(file, () => join(tmpdir(), `bark-theme-${Date.now()}.png`))
				for (const { scheme, image } of pictures) {
					const path =
						pictures.length === 1
							? base
							: base.replace(/(\.png)?$/i, `-${scheme.toLowerCase()}.png`)
					yield* fs.writeFile(path, image)
					yield* Console.log(resolve(path))
				}
			}),
	).pipe(Command.withDescription("Save pictures of a window in a theme, without keeping the theme")),

	theme_save: Command.make(
		"theme",
		{
			id: changed,
			name: Flag.String("name").pipe(
				Flag.withDescription(`What it is called, up to ${MAX_THEME_NAME} characters`),
				Flag.optional,
			),
			noWear: Flag.Boolean("no-wear").pipe(
				Flag.withDescription("Keep it without showing it"),
				Flag.withDefault(false),
			),
			...design,
		},
		({ id, name, noWear, ...flags }) =>
			Effect.gen(function* () {
				const designed = yield* designOf(flags)
				const theme = yield* run((client) =>
					client("theme_save", {
						id: optional(id),
						name: optional(name),
						wear: !noWear,
						...designed,
					}),
				)
				yield* print(theme, () => `Saved ${themeLine(theme)}`)
			}),
	).pipe(Command.withDescription("Make a theme, or change one (asks before changing one of the user's)")),

	theme_select: Command.make("wear", { id: themeId }, ({ id }) =>
		run((client) => client("theme_select", { id })),
	).pipe(Command.withDescription("Show a theme in the window")),

	theme_delete: Command.make("untheme", { id: themeId }, ({ id }) =>
		run((client) => client("theme_delete", { id })),
	).pipe(Command.withDescription("Delete a theme (asks unless an agent made it)")),
}
