/**
 * A Little Arc's toolbar, after Arc's: a link another app opened in Bark comes up in a small window of
 * its own, and this is drawn across that window, under its page, in the profile's theme. Its toolbar has
 * Back, Forward and Reload, the page's title and site, Copy Link, and Open in Bark, which moves the page
 * into the main window as a Today tab. What a shortcut or Copy Link just did shows in place of the title
 * for a moment, as the main window's toast does, and the two fade across each other. The shell loads the
 * UI's build with `?view=little&id=…` for it (`apps/shell/src/browser.ts`), and it reads its window's page
 * from `BrowserState.littleArcs`.
 */
import {
	BrowserState,
	drawsOwnButtons,
	LittleArcId,
	type LittleArcNavigation,
	ShellCommand,
	shortcutOf,
	Toast,
} from "@bark/protocol"
import { Component, Subscription, UiSchema } from "@effect/ui"
import { Legacy as UI } from "@mapletechlabs/tessera/ui"
import { Schema, Stream } from "effect"
import { isMac, shortcutKeys } from "./keys.ts"
import { send, SendShellCommand } from "./SendShellCommand.ts"
import { ShellBridge } from "./ShellBridge.ts"
import { displayAddress, firstGlyph } from "./tabs.ts"
import { wordsOf } from "./Toast.ts"
import { LittleArcChrome } from "./tessera/overlays.ts"

const LittleArcProps = Schema.Struct({ id: LittleArcId })

const LittleArcMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	ClickedMod: { id: Schema.String, command: Schema.String },
	ClickedBack: {},
	ClickedForward: {},
	ClickedReload: {},
	ClickedCopyLink: {},
	ClickedOpenInBark: {},
	ClickedOpenIn: {},
})

const LittleArcModel = Schema.Struct({
	browser: Schema.NullOr(BrowserState),
	/** The last thing its toolbar said, which it keeps showing while that fades back to the title. */
	said: Schema.NullOr(Toast),
})

const LittleArcDef = UI.core({
	name: "LittleArc",
	props: LittleArcProps,
	model: LittleArcModel,
	message: LittleArcMessage,
})

const navigate = (id: LittleArcId, navigation: LittleArcNavigation) =>
	send(ShellCommand.cases.NavigateLittleArc.make({ id, navigation }))

export const LittleArc = LittleArcDef.make({
	init: () => ({ browser: null, said: null }),
	update: {
		ChangedBrowserState: ($, { state }) => {
			const toast = state.littleArcs.find((each) => each.id === $.props.id)?.toast ?? null
			return $.evolve({ browser: state, said: toast ?? $.model.said })
		},
		ClickedMod: ($, { id, command }) =>
			$.model.browser === null
				? $.model
				: $.run(
						send(
							ShellCommand.cases.OpenModCommand.make({
								profile: $.model.browser.activeProfileId,
								id,
								command,
								detach: true,
							}),
						),
					),
		ClickedBack: ($) => $.run(navigate($.props.id, "Back")),
		ClickedForward: ($) => $.run(navigate($.props.id, "Forward")),
		ClickedReload: ($) => $.run(navigate($.props.id, "Reload")),
		ClickedCopyLink: ($) => $.run(send(ShellCommand.cases.CopyLittleArcUrl.make({ id: $.props.id }))),
		ClickedOpenInBark: ($) =>
			$.run(send(ShellCommand.cases.OpenLittleArcInWindow.make({ id: $.props.id }))),
		ClickedOpenIn: ($) => {
			const page = $.model.browser?.littleArcs.find((each) => each.id === $.props.id)
			if (page === undefined) return $.model
			return $.run(
				send(
					ShellCommand.cases.ShowLittleArcMove.make({ id: $.props.id, shown: page.move === null }),
				),
			)
		},
	},
	subscriptions: () => [
		Subscription.make(
			"browserState",
			Stream.unwrap(ShellBridge.useSync((bridge) => bridge.states)).pipe(
				Stream.map((state) => LittleArcMessage.ChangedBrowserState({ state })),
			),
		),
	],
	view: (h, model) => {
		const { browser } = model
		const page = browser?.littleArcs.find((each) => each.id === h.props.id)
		const mac = browser === null ? true : isMac(browser)
		const said = model.said === null ? null : { id: model.said.id, ...wordsOf(model.said, mac) }
		const mods =
			browser === null
				? []
				: browser.mods
						.filter(
							(mod) =>
								mod.enabled &&
								!mod.hidden?.includes("littleArc") &&
								mod.manifest.ui?.littleArc,
						)
						.map((mod) => {
							const { name, id, ui } = mod.manifest
							const command = mod.hidden?.includes("commands") ? undefined : ui?.commands?.[0]
							const source = ui?.source ?? mod.manifest.sidebar?.widget?.source ?? ""
							return {
								id,
								name,
								profile: browser.activeProfileId,
								key: JSON.stringify([
									browser.activeProfileId,
									id,
									mod.instance ?? source,
									"littleArc",
									"",
								]),
								width: ui?.littleArc?.width ?? 28,
								commandId: command?.id ?? null,
								commandTitle: command?.title ?? null,
							}
						})
		const address = page === undefined ? "" : displayAddress(page.url)
		return h
			.extension(LittleArcChrome, {
				page:
					browser === null || page === undefined
						? null
						: {
								drawnOwnButtons: drawsOwnButtons(browser.windowButtons),
								canGoBack: page.canGoBack,
								canGoForward: page.canGoForward,
								loading: page.loading,
								favicon: page.favicon,
								letter: firstGlyph(page.title || address),
								title: page.title,
								address,
								saying: page.toast !== null,
								copied: page.toast?.kind === "CopiedUrl",
								moveOpen: page.move !== null,
								openInShortcut: mac ? "Shift+Meta+O" : "Shift+Control+O",
								openInBarkShortcut: mac ? "Meta+O" : "Control+O",
								openInBarkKeys: shortcutKeys(
									shortcutOf("OpenInTab", browser.keyBindings) ?? "",
									mac,
								),
								said,
								mods,
							},
			})
			.on("back", () => LittleArcMessage.ClickedBack())
			.on("forward", () => LittleArcMessage.ClickedForward())
			.on("reload", () => LittleArcMessage.ClickedReload())
			.on("copyLink", () => LittleArcMessage.ClickedCopyLink())
			.on("openIn", () => LittleArcMessage.ClickedOpenIn())
			.on("openInBark", () => LittleArcMessage.ClickedOpenInBark())
			.on("clickMod", ({ id, command }) => LittleArcMessage.ClickedMod({ id, command }))
	},
}).pipe(Component.provide(SendShellCommand.layer))
