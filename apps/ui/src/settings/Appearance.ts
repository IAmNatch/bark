/** Settings ▸ Appearance: light or dark, the window's opacity, the app icon and the profile's theme. */
import {
	ActionId,
	APP_ICONS,
	AppIcon,
	BrowserState,
	MIN_WINDOW_OPACITY,
	modeOf,
	pickableThemes,
	ShellCommand,
	supports,
	type Theme,
	ThemeId,
	ThemeMode,
} from "@bark/protocol"
import { Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Match, Schema } from "effect"
import { type Glyph, Icon } from "../Icon.ts"
import { isMac } from "../keys.ts"
import { runAction, send, SendShellCommand } from "../SendShellCommand.ts"
import { RadioButton } from "../SheetControls.ts"
import { shownTheme } from "../theme.ts"
import { ActionButton, activeProfileOf, Group, Page, Row, Segmented, Switch } from "./parts.ts"
import { settingsPart } from "./part.ts"
import { ariaFlag } from "../aria.ts"

const AppearanceMessage = UiSchema.TaggedEnum({
	ClickedAction: { id: ActionId },
	ClickedTheme: { id: ThemeId },
	ClickedDeleteTheme: { id: ThemeId },
	ClickedThemeMode: { mode: ThemeMode },
	ClickedAppIcon: { icon: AppIcon },
	ChangedWindowOpacity: { opacity: Schema.Finite },
	ClickedDarkenInDarkAppearance: { enabled: Schema.Boolean },
})

const AppearanceDef = Html.component({
	name: "AppearanceSettings",
	props: BrowserState,
	model: Schema.Struct({}),
	message: AppearanceMessage,
})
type H = Component.Helper<typeof AppearanceDef>

const clicked = (id: ActionId) => AppearanceMessage.ClickedAction({ id })

const MODES: ReadonlyArray<{ readonly value: ThemeMode; readonly label: string; readonly glyph: Glyph }> = [
	{ value: "Auto", label: "Auto", glyph: "auto" },
	{ value: "Light", label: "Light", glyph: "sun" },
	{ value: "Dark", label: "Dark", glyph: "moon" },
]

const ThemeCard = (h: H, theme: Theme, browser: BrowserState) => {
	const selected = theme.id === browser.themeId
	return h.li.attrs(settingsPart("settings-theme", { selected })).children(
		h.button
			.attrs(settingsPart("settings-theme-pick"))
			.attrs({ "aria-pressed": ariaFlag(selected), title: theme.name })
			.on("click", AppearanceMessage.ClickedTheme({ id: theme.id }))
			.children(
				h.span.attrs(settingsPart("settings-theme-swatch")).attr("data-theme", theme.id),
				h.span.attrs(settingsPart("settings-theme-name")).children(theme.name),
			),
		theme.origin !== "Preset" &&
			h.button
				.attrs(settingsPart("settings-theme-delete"))
				.attrs({ "aria-label": `Delete ${theme.name}`, title: `Delete ${theme.name}` })
				.on("click", AppearanceMessage.ClickedDeleteTheme({ id: theme.id }))
				.children(Icon(h, "close")),
	)
}

/** What the window opacity's row says: what it does, or why the desktop does not show through yet. */
const windowOpacityDetail = (browser: BrowserState) =>
	Match.value(browser.windowTranslucency).pipe(
		Match.when("Unsupported", () =>
			browser.platform !== "win32"
				? "This build of Bark cannot show the desktop through its window yet."
				: "Seeing through the window needs Windows 11, version 22H2 or later.",
		),
		Match.when("AfterRestart", () =>
			browser.windowOpacity < 1
				? "Quit and open Bark again to see through the window."
				: "How much of the desktop shows behind the sidebar. Takes effect when Bark next opens.",
		),
		Match.when("Live", () => "Adjust how much of your desktop shows through the sidebar."),
		Match.exhaustive,
	)

const WindowOpacity = (h: H, browser: BrowserState) => {
	const percent = Math.round(browser.windowOpacity * 100)
	const unsupported = browser.windowTranslucency === "Unsupported"
	return h.div.attrs(settingsPart("settings-range")).children(
		h.input
			.attrs({
				type: "range",
				min: String(Math.round(MIN_WINDOW_OPACITY * 100)),
				max: "100",
				step: "5",
				"aria-label": "Window opacity",
				"aria-valuetext": `${percent}%`,
				disabled: unsupported ? "" : undefined,
			})
			.value(String(percent))
			.on("input", ({ value }) =>
				AppearanceMessage.ChangedWindowOpacity({ opacity: Number(value) / 100 }),
			),
		h.span
			.attrs(settingsPart("settings-range-value"))
			.attr("aria-hidden", "true")
			.children(`${percent}%`),
	)
}

/**
 * The picture of an app icon in Settings: the alternates' renders, and Bark's own in the system's light or
 * dark, as the Dock shows it. Rendered from the Icon Composer documents by `scripts/app-icons.sh`.
 */
export const appIconPicture = (icon: AppIcon, appearance: BrowserState["appearance"]) =>
	`./app-icons/${icon === "Default" && appearance === "Dark" ? "Default-Dark" : icon}.webp`

/** What the chosen icon is called: Bark's own is plain Bark, the others Bark and their name. */
export const appIconTitle = (icon: AppIcon) => {
	const name = APP_ICONS.find((each) => each.id === icon)?.name ?? "Bark"
	return icon === "Default" ? name : `Bark ${name}`
}

/** On macOS, which icon the Dock shows: the chosen one large, and every one to pick from beneath it. */
const AppIconGroup = (h: H, browser: BrowserState) => {
	if (!supports(browser, "AppIcon")) return null
	const chosen = browser.appIcon
	const icons = APP_ICONS.map(({ id }) => id)
	return h.section.attrs(settingsPart("settings-group")).children(
		h.h3.attrs(settingsPart("settings-group-title")).children("App icon"),
		h.div.attrs(settingsPart("settings-card")).children(
			h.div.attrs(settingsPart("settings-row", { "icon-chosen": true })).children(
				h.img
					.key(chosen)
					.attrs(settingsPart("settings-app-icon-hero"))
					.attrs({ src: appIconPicture(chosen, browser.appearance), alt: "", draggable: "false" }),
				h.div
					.attrs(settingsPart("settings-row-text"))
					.children(
						h.span.attrs(settingsPart("settings-row-label")).children(appIconTitle(chosen)),
						h.span
							.attrs(settingsPart("settings-row-detail"))
							.children("Shown in the Dock and app switcher."),
					),
				h.div.attrs(settingsPart("settings-row-control")).children(
					h.button
						.attrs(settingsPart("settings-button"))
						.attrs({ disabled: chosen === "Default" ? "" : undefined })
						.on("click", AppearanceMessage.ClickedAppIcon({ icon: "Default" }))
						.children("Use default"),
				),
			),
			h.div
				.attrs(settingsPart("settings-app-icons"))
				.attrs({ role: "radiogroup", "aria-label": "App icon" })
				.children(
					APP_ICONS.map(({ id, name }) =>
						RadioButton(h, icons, id, chosen, (icon) =>
							AppearanceMessage.ClickedAppIcon({ icon }),
						)
							.attrs(settingsPart("settings-app-icon", { selected: id === chosen }))
							.attr("title", name)
							.children(
								h.span.attrs(settingsPart("settings-app-icon-picture")).children(
									h.img.attrs({
										src: appIconPicture(id, browser.appearance),
										alt: "",
										draggable: "false",
									}),
									id === chosen &&
										h.span
											.attrs(settingsPart("settings-app-icon-check"))
											.children(Icon(h, "check")),
								),
								h.span.attrs(settingsPart("settings-app-icon-name")).children(name),
							),
					),
				),
		),
	)
}

export const AppearanceSettings = AppearanceDef.make({
	init: () => ({}),
	update: {
		ClickedAction: ($, { id }) => $.run(runAction(id)),
		ClickedTheme: ($, { id }) => $.run(send(ShellCommand.cases.SelectTheme.make({ id }))),
		ClickedDeleteTheme: ($, { id }) => $.run(send(ShellCommand.cases.DeleteTheme.make({ id }))),
		ClickedThemeMode: ($, { mode }) => $.run(send(ShellCommand.cases.SetThemeMode.make({ mode }))),
		ClickedAppIcon: ($, { icon }) =>
			$.props.appIcon === icon ? $.model : $.run(send(ShellCommand.cases.SetAppIcon.make({ icon }))),
		ChangedWindowOpacity: ($, { opacity }) =>
			$.run(send(ShellCommand.cases.SetWindowOpacity.make({ opacity }))),
		ClickedDarkenInDarkAppearance: ($, { enabled }) =>
			$.run(send(ShellCommand.cases.SetDarkenInDarkAppearance.make({ enabled }))),
	},
	view: (h) => {
		const browser = h.props
		const { theme } = shownTheme(browser)
		const profile = activeProfileOf(browser)
		return Page(h).children(
			Group(h, null, [
				Row(
					h,
					"Mode",
					"Auto follows your system settings.",
					Segmented(h, "Mode", MODES, modeOf(theme), (mode) =>
						AppearanceMessage.ClickedThemeMode({ mode }),
					),
				),
				Row(h, "Window opacity", windowOpacityDetail(browser), WindowOpacity(h, browser)),
				supports(browser, "AutoDarkMode") &&
					Row(
						h,
						"Darken sites in Dark appearance",
						`While your ${isMac(browser) ? "Mac" : "system"} is in Dark appearance, draws dark the sites you have not set in their site controls.`,
						Switch(
							h,
							"Darken sites in Dark appearance",
							browser.darkenInDarkAppearance,
							AppearanceMessage.ClickedDarkenInDarkAppearance({
								enabled: !browser.darkenInDarkAppearance,
							}),
						),
					),
				Row(
					h,
					"Edit theme",
					"Adjust colours, intensity and grain.",
					ActionButton(h, browser, "EditTheme", clicked, "Edit…"),
				),
			]),
			AppIconGroup(h, browser),
			profile?.private === true
				? h.p
						.attrs(settingsPart("settings-intro"))
						.children("Private browsing always uses its own dark theme.")
				: h.section.attrs(settingsPart("settings-group")).children(
						h.h3
							.attrs(settingsPart("settings-group-title"))
							.children(`Theme for ${profile?.name ?? "this profile"}`),
						h.ul
							.attrs(settingsPart("settings-themes"))
							.attrs({ role: "list", "aria-label": "Themes" })
							.children(
								pickableThemes(browser.themes).map((each) => ThemeCard(h, each, browser)),
							),
						h.div
							.attrs(settingsPart("settings-group-foot"))
							.children(
								ActionButton(
									h,
									browser,
									"ImportArcThemes",
									clicked,
									"Import themes from Arc…",
								),
							),
					),
		)
	},
}).pipe(Component.provide(SendShellCommand.layer))
