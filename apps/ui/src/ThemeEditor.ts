/**
 * The theme editor, after Arc's: the page goes blank in the theme's colours while it is open, and a
 * popover sits over it by the sidebar, so the window behind changes as the theme does. A colour wheel in
 * the theme's light or dark tones with a handle for each of its colours (drag one to change its hue and
 * saturation; the first takes the others along, so they keep going together), `+` and `−` to add or drop
 * a colour, a shuffle for colours that go together, and Auto, Light and Dark along its top; a row of every theme to switch to, a page at a
 * time, ending with importing Arc's; the theme in each texture, to pick one; a wave to slide for intensity and a dial to turn for grain, which tap
 * the trackpad at each step they pass, as Arc's do. The last texture is a shader of the theme's own: choosing it
 * opens a panel beside the popover to write one in, and the window draws it as it is typed. It is
 * drawn in the overlay's view, over the page, while `BrowserState.overlay` is `ThemeEditor`; a press
 * outside it or Escape closes it.
 *
 * Closed, it fades back towards the sidebar's foot before it goes, as the site controls do: it keeps
 * drawing what it last showed, with `leaving` on its layer, then tells the shell (`FinishedOverlayExit`).
 */
import {
	DEFAULT_THEME_ID,
	type Backdrop,
	BrowserState,
	hasOverlay,
	type HapticPattern,
	MAX_SHADER_LENGTH,
	MAX_THEME_COLORS,
	modeOf,
	SHADER_STARTERS,
	shaderProblemText,
	shaderSliders,
	ShellCommand,
	ThemeId,
	ThemeMode,
	ThemeShader,
	ThemeTexture,
	backdropOf,
	pickableThemes,
	textureOf,
	withShaderSlider,
	withTexture,
} from "@bark/protocol"
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { HtmlSubscription } from "@effect/ui/html"
import { Effect, Layer, Random, Schema, Stream } from "effect"
import { barkScreen } from "./tessera/screen.ts"
import { closeOverlay, finishExit, THEME_EDITOR_EXIT_MS, WaitForExit, waitForExit } from "./overlay-exit.ts"
import { runAction, send, SendShellCommand } from "./SendShellCommand.ts"
import { ShellBridge } from "./ShellBridge.ts"
import {
	blendedColors,
	nearestHandle,
	hapticOf,
	movedColors,
	nextColor,
	shuffledColors,
	padPointOf,
	shownTheme,
} from "./theme.ts"
import { ThemeEditorOverlay } from "./tessera/panels.ts"

const isNativeControl = Schema.is(
	Schema.Struct({
		kind: Schema.Literals(["padStart", "padMove", "padEnd", "input"]),
		x: Schema.Finite,
		y: Schema.Finite,
		value: Schema.Finite,
	}),
)
const ThemeEditorMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	PressedOutside: {},
	PressedEscape: {},
	CompletedWaitForExit: {},
	PressedPad: { x: Schema.Finite, y: Schema.Finite },
	DraggedPad: { x: Schema.Finite, y: Schema.Finite },
	ReleasedPad: {},
	ClickedAddColor: {},
	ClickedShuffle: {},
	Rolled: { hue: Schema.Finite, spread: Schema.Finite, saturation: Schema.Finite },
	ClickedRemoveColor: {},
	ClickedMode: { mode: ThemeMode },
	ClickedTexture: { texture: ThemeTexture },
	ChangedIntensity: { value: Schema.Finite },
	ChangedGrain: { value: Schema.Finite },
	ClickedTheme: { id: ThemeId },
	ClickedPreviousThemes: {},
	ClickedNextThemes: {},
	ClickedDeleteTheme: { id: ThemeId },
	ClickedImportArcThemes: {},
	ClosedShader: {},
	PickedShader: { shader: Schema.String },
	ChangedShader: { value: Schema.String },
	SlidShader: { name: Schema.String, value: Schema.Finite },
})

const ThemeEditorModel = Schema.Struct({
	browser: Schema.NullOr(BrowserState),
	/** What the editor showed when it closed, which it keeps showing while it animates away. */
	leaving: Schema.NullOr(BrowserState),
	/** The colour whose handle is being dragged on the pad. */
	dragging: Schema.NullOr(Schema.Int),
	/** Which page of the themes' row shows. */
	page: Schema.Int,
	/**
	 * The intensity and grain last asked for, which a drag's next step is measured from: the theme the
	 * shell sends back trails a fast drag, so measuring from it would tap twice or not at all.
	 */
	intensity: Schema.NullOr(Schema.Finite),
	grain: Schema.NullOr(Schema.Finite),
	/** The shader in the panel, which is open while there is one. The window draws it once it is let in. */
	shader: Schema.NullOr(Schema.String),
	/** The last one the user wrote, kept beside the starters so that trying one loses nothing. */
	written: Schema.NullOr(Schema.String),
})
type ThemeEditorModel = typeof ThemeEditorModel.Type

const ThemeEditorDef = barkScreen({
	name: "ThemeEditor",
	model: ThemeEditorModel,
	message: ThemeEditorMessage,
})

/** Rolls the dice for the shuffle (`shuffledColors`). */
class RollDice extends Command.Service<RollDice>()("theme/RollDice", {
	args: {},
	success: ThemeEditorMessage,
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(() =>
			Effect.all([Random.next, Random.next, Random.next]).pipe(
				Effect.map(([hue, spread, saturation]) =>
					ThemeEditorMessage.Rolled({ hue, spread, saturation }),
				),
			),
		),
	)
}

/** How long typing pauses before the window tries what was typed. */
export const SHADER_WAIT_MS = 200

/**
 * Asks the shell to draw the theme with a shader after `wait`, unless another is asked for first. None asks
 * for nothing: the theme shows something else now. `id` is the theme the shader was written on.
 */
class DrawShader extends Command.Service<DrawShader>()("theme/DrawShader", {
	args: { id: ThemeId, shader: Schema.NullOr(ThemeShader), wait: Schema.Int },
	success: Component.Noop,
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const bridge = yield* ShellBridge
			return ({ id, shader, wait }) =>
				shader === null
					? Effect.succeed(Component.noop)
					: Effect.sleep(wait).pipe(
							Effect.andThen(
								bridge.send(ShellCommand.cases.EditThemeShader.make({ id, shader })),
							),
							Effect.as(Component.noop),
						)
		}),
	)
}

const isStarter = (shader: string) => SHADER_STARTERS.some((each) => each.shader === shader)

/** The shader of the theme the window shows, or null while it is drawn another way. */
const shaderOf = (browser: BrowserState | null) => {
	const { backdrop } = shownTheme(browser)
	return textureOf(backdrop) === "Custom" ? (backdrop.shader ?? null) : null
}

/** Draws the theme the window shows with `shader`; `wait` is for typing to pause. */
const drawShader = ({ browser }: ThemeEditorModel, shader: string | null, wait = 0) =>
	DrawShader.make({ id: browser?.themeId ?? DEFAULT_THEME_ID, shader, wait })

/** What the panel shows: the starters and what the user wrote, the shader and its sliders. */
const shaderPanel = (browser: BrowserState, shader: string, written: string | null) => {
	const checked = browser.overlay?._tag === "ThemeEditor" ? browser.overlay.checked : undefined
	return {
		text: shader,
		problem: checked?.problem ? shaderProblemText(checked.problem) : null,
		starters: [...SHADER_STARTERS, ...(written === null ? [] : [{ name: "Yours", shader: written }])].map(
			(each) => ({ ...each, selected: each.shader === shader }),
		),
		sliders: shaderSliders(shader),
	}
}

const isOpen = (browser: BrowserState | null) => hasOverlay(browser, "ThemeEditor")

const clampFraction = (value: number) => Math.min(1, Math.max(0, value))

/**
 * Asks the shell for the backdrop the window shows, changed by `change`. Nothing changes here: the edited
 * theme comes back with the next `BrowserState`.
 */
const editBackdrop = (model: ThemeEditorModel, change: (backdrop: Backdrop) => Backdrop) => {
	const changed = change(shownTheme(model.browser).backdrop)
	const backdrop = {
		...changed,
		intensity: clampFraction(changed.intensity),
		grain: clampFraction(changed.grain),
	}
	return send(ShellCommand.cases.EditTheme.make({ backdrop }))
}

/** Moves the handle of colour `index` to the point; the first one's move takes the others along. */
const moveHandle = (model: ThemeEditorModel, index: number, point: { x: number; y: number }) =>
	editBackdrop(model, (backdrop) => ({
		...backdrop,
		colors: movedColors(backdrop.colors, index, point, backdrop.scheme),
	}))

const playHaptic = (pattern: HapticPattern) => send(ShellCommand.cases.PlayHaptic.make({ pattern }))

/** How many places the themes' row has a page: the last place of all is the import. */
const PAGE_SIZE = 8

const pageCount = (browser: BrowserState) =>
	Math.ceil((pickableThemes(browser.themes).length + 1) / PAGE_SIZE)

const clampPage = (browser: BrowserState, page: number) => Math.min(pageCount(browser) - 1, Math.max(0, page))

/** The page of the row the selected theme is on, which the editor opens at. */
const pageOfSelected = (browser: BrowserState) =>
	Math.max(
		0,
		Math.floor(
			pickableThemes(browser.themes).findIndex((each) => each.id === browser.themeId) / PAGE_SIZE,
		),
	)

/**
 * The panel's shader as `state` comes in: an agent may give the theme another while the panel shows the
 * one it had, and then the panel shows that.
 */
const followed = ({ browser, shader }: ThemeEditorModel, state: BrowserState) => {
	const next = shaderOf(state)
	return shader !== null && next !== null && shader === shaderOf(browser) ? next : shader
}

const ThemeEditorNoDeps = ThemeEditorDef.make({
	init: () => ({
		browser: null,
		leaving: null,
		dragging: null,
		page: 0,
		intensity: null,
		grain: null,
		shader: null,
		written: null,
	}),
	update: {
		ChangedBrowserState: ($, { state }) => {
			// Open, or opened again mid-exit, which turns the exit around from wherever it got to.
			if (isOpen(state))
				return isOpen($.model.browser)
					? $.evolve({
							browser: state,
							leaving: null,
							page: clampPage(state, $.model.page),
							shader: followed($.model, state),
						})
					: // Opened, it shows the page with the selected theme, and the dials start from the theme's.
						$.evolve({
							browser: state,
							leaving: null,
							page: pageOfSelected(state),
							intensity: null,
							grain: null,
							shader: null,
						})
			return isOpen($.model.browser)
				? $.evolve({ browser: state, leaving: $.model.browser, dragging: null }).run(
						waitForExit(THEME_EDITOR_EXIT_MS, ThemeEditorMessage.CompletedWaitForExit()),
					)
				: $.evolve({ browser: state })
		},
		PressedOutside: ($) => {
			if (isOpen($.model.browser)) return $.run(closeOverlay)
			// A press while it animates away is meant for the page: the exit ends now, so the next one lands.
			return $.model.leaving === null ? $.model : $.evolve({ leaving: null }).run(finishExit)
		},
		CompletedWaitForExit: ($) =>
			$.model.leaving === null ? $.model : $.evolve({ leaving: null }).run(finishExit),
		// Escape takes away what opened last.
		PressedEscape: ($) => ($.model.shader === null ? $.run(closeOverlay) : $.evolve({ shader: null })),
		PressedPad: ($, point) => {
			const colors = shownTheme($.model.browser).backdrop.colors
			const index = nearestHandle(colors, point)
			return $.evolve({ dragging: index }).run(moveHandle($.model, index, point))
		},
		DraggedPad: ($, point) =>
			$.model.dragging === null ? $.model : $.run(moveHandle($.model, $.model.dragging, point)),
		ReleasedPad: ($) => $.evolve({ dragging: null }),
		ClickedAddColor: ($) =>
			$.run(
				editBackdrop($.model, (backdrop) => {
					const last = backdrop.colors.at(-1)
					return last === undefined || backdrop.colors.length >= MAX_THEME_COLORS
						? backdrop
						: { ...backdrop, colors: [...backdrop.colors, nextColor(last)] }
				}),
			),
		ClickedShuffle: ($) => $.run(RollDice.make({})),
		Rolled: ($, roll) =>
			$.run(
				editBackdrop($.model, (backdrop) => ({
					...backdrop,
					// A single colour has nothing to go with, so a shuffle makes at least two.
					colors: shuffledColors(Math.max(2, backdrop.colors.length), backdrop.scheme, roll),
				})),
			),
		ClickedRemoveColor: ($) =>
			$.run(
				editBackdrop($.model, (backdrop) =>
					backdrop.colors.length <= 1
						? backdrop
						: { ...backdrop, colors: backdrop.colors.slice(0, -1) },
				),
			),
		ClickedMode: ($, { mode }) => $.run(send(ShellCommand.cases.SetThemeMode.make({ mode }))),
		ClickedTexture: ($, { texture }) => {
			const { backdrop } = shownTheme($.model.browser)
			if (texture === "Custom") {
				// The theme's own, which it keeps while it shows another texture, or one to start from.
				const shader = backdrop.shader ?? SHADER_STARTERS[0].shader
				return $.model.shader === null
					? $.evolve({ shader }).run(drawShader($.model, shader))
					: $.evolve({ shader: null })
			}
			const closed = $.evolve({ shader: null }).run(drawShader($.model, null))
			return textureOf(backdrop) === texture
				? closed
				: closed.run(editBackdrop($.model, (each) => withTexture(each, texture)))
		},
		ClosedShader: ($) => $.evolve({ shader: null }),
		PickedShader: ($, { shader }) => {
			const last = $.model.shader
			return $.evolve({
				shader,
				written: last === null || isStarter(last) ? $.model.written : last,
			}).run(drawShader($.model, shader))
		},
		ChangedShader: ($, { value }) => {
			const shader = value.slice(0, MAX_SHADER_LENGTH)
			return $.model.shader === null || shader === $.model.shader
				? $.model
				: $.evolve({ shader, written: shader }).run(drawShader($.model, shader, SHADER_WAIT_MS))
		},
		SlidShader: ($, { name, value }) => {
			if ($.model.shader === null) return $.model
			const shader = withShaderSlider($.model.shader, name, value)
			// A longer number may be one the shader has no room for.
			return shader === $.model.shader || shader.length > MAX_SHADER_LENGTH
				? $.model
				: $.evolve({ shader, written: shader }).run(drawShader($.model, shader))
		},
		ChangedIntensity: ($, { value }) => {
			const from = $.model.intensity ?? shownTheme($.model.browser).backdrop.intensity
			const edited = $.evolve({ intensity: value }).run(
				editBackdrop($.model, (backdrop) => ({ ...backdrop, intensity: value })),
			)
			const haptic = hapticOf(from, value)
			return haptic === null ? edited : edited.run(playHaptic(haptic))
		},
		ChangedGrain: ($, { value }) => {
			const from = $.model.grain ?? shownTheme($.model.browser).backdrop.grain
			const edited = $.evolve({ grain: value }).run(
				editBackdrop($.model, (backdrop) => ({ ...backdrop, grain: value })),
			)
			const haptic = hapticOf(from, value)
			return haptic === null ? edited : edited.run(playHaptic(haptic))
		},
		ClickedPreviousThemes: ($) =>
			$.model.browser === null
				? $.model
				: $.evolve({ page: clampPage($.model.browser, $.model.page - 1) }),
		ClickedNextThemes: ($) =>
			$.model.browser === null
				? $.model
				: $.evolve({ page: clampPage($.model.browser, $.model.page + 1) }),
		ClickedTheme: ($, { id }) =>
			$.evolve({ shader: null })
				.run(drawShader($.model, null))
				.run(send(ShellCommand.cases.SelectTheme.make({ id }))),
		ClickedDeleteTheme: ($, { id }) => $.run(send(ShellCommand.cases.DeleteTheme.make({ id }))),
		ClickedImportArcThemes: ($) => $.run(runAction("ImportArcThemes")),
	},
	subscriptions: ({ model }) => [
		Subscription.make(
			"browserState",
			Stream.unwrap(ShellBridge.useSync((bridge) => bridge.statesWhen(isOpen))).pipe(
				Stream.map((state) => ThemeEditorMessage.ChangedBrowserState({ state })),
			),
		),
		isOpen(model.browser) &&
			HtmlSubscription.onCustomEvent("bark:theme", ({ detail }) => {
				if (!isNativeControl(detail)) return
				const { kind, x, y, value } = detail
				if (kind === "input") return ThemeEditorMessage.ChangedGrain({ value: value / 100 })
				if (kind === "padStart") return ThemeEditorMessage.PressedPad({ x, y })
				if (kind === "padMove") return ThemeEditorMessage.DraggedPad({ x, y })
				return ThemeEditorMessage.ReleasedPad()
			}),
		isOpen(model.browser) &&
			HtmlSubscription.onDocument("keydown", ({ key }) =>
				key === "Escape" ? ThemeEditorMessage.PressedEscape() : undefined,
			),
	],
	view: (h, model) => {
		const leaving = !isOpen(model.browser)
		const browser = leaving ? model.leaving : model.browser
		const open = browser !== null
		const shown = open ? shownTheme(browser) : null
		const page = open ? clampPage(browser, model.page) : 0
		const allPlaces = open
			? [
					...pickableThemes(browser.themes).map((theme) => ({
						_tag: "Theme" as const,
						id: theme.id,
						name: theme.name,
						color: blendedColors(backdropOf(theme, browser.appearance))[0] ?? "#888888",
						selected: theme.id === browser.themeId,
						deletable: theme.origin !== "Preset",
					})),
					{ _tag: "Import" as const },
				]
			: []
		return h
			.extension(ThemeEditorOverlay, {
				open,
				leaving: open && leaving,
				themeName: shown?.theme.name ?? "",
				dark: shown?.backdrop.scheme === "Dark",
				dragging: model.dragging !== null,
				glowCount: shown === null ? 0 : blendedColors(shown.backdrop).length,
				mode: shown === null ? "Auto" : modeOf(shown.theme),
				handles:
					shown === null
						? []
						: shown.backdrop.colors.map((color, index) => {
								const { x, y } = padPointOf(color)
								return {
									color,
									x,
									y,
									primary: index === 0,
									active: index === model.dragging,
								}
							}),
				canRemoveColor: (shown?.backdrop.colors.length ?? 0) > 1,
				canAddColor: (shown?.backdrop.colors.length ?? 0) < MAX_THEME_COLORS,
				places: allPlaces.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE),
				canPrevPage: page > 0,
				canNextPage: open && page < pageCount(browser) - 1,
				texture: shown === null ? "Smooth" : textureOf(shown.backdrop),
				intensity: shown?.backdrop.intensity ?? 0,
				grain: shown?.backdrop.grain ?? 0,
				shader:
					open && model.shader !== null ? shaderPanel(browser, model.shader, model.written) : null,
			})
			.on("dismiss", () => ThemeEditorMessage.PressedOutside())
			.on("selectMode", ({ mode }) => ThemeEditorMessage.ClickedMode({ mode }))
			.on("selectTexture", ({ texture }) => ThemeEditorMessage.ClickedTexture({ texture }))
			.on("removeColor", () => ThemeEditorMessage.ClickedRemoveColor())
			.on("addColor", () => ThemeEditorMessage.ClickedAddColor())
			.on("shuffleColors", () => ThemeEditorMessage.ClickedShuffle())
			.on("prevPage", () => ThemeEditorMessage.ClickedPreviousThemes())
			.on("nextPage", () => ThemeEditorMessage.ClickedNextThemes())
			.on("selectTheme", ({ id }) => ThemeEditorMessage.ClickedTheme({ id: ThemeId.make(id) }))
			.on("deleteTheme", ({ id }) => ThemeEditorMessage.ClickedDeleteTheme({ id: ThemeId.make(id) }))
			.on("importArcThemes", () => ThemeEditorMessage.ClickedImportArcThemes())
			.on("closeShader", () => ThemeEditorMessage.ClosedShader())
			.on("pickShader", ({ shader }) => ThemeEditorMessage.PickedShader({ shader }))
			.on("changeShader", ({ value }) => ThemeEditorMessage.ChangedShader({ value }))
			.on("slideShader", ({ name, value }) => ThemeEditorMessage.SlidShader({ name, value }))
			.on("changeIntensity", ({ value }) => ThemeEditorMessage.ChangedIntensity({ value }))
	},
})

export const ThemeEditor = ThemeEditorNoDeps.pipe(
	Component.provide(
		Layer.mergeAll(WaitForExit.layer, RollDice.layer, DrawShader.layer, SendShellCommand.layer),
	),
)
