/**
 * The browser's own menus (a tab's and a folder's, from the sidebar, and the site controls' "…"), drawn in
 * Bark's look instead of as the system's menus: a card in the site controls' colours, at the point it
 * was opened from and kept inside the window, with its submenus beside it. It is drawn in the overlay's
 * view while `BrowserState.menu` is set, over the site controls when it was opened from them.
 *
 * The shell keeps what each row does (`apps/shell/src/bark-menus.ts`); a row chosen is sent back by its id
 * (`ChooseMenuItem`), and Escape, a press outside or the window losing focus dismiss it (`DismissMenu`).
 * The arrow keys, Home, End, Enter and Space work as in a system menu, and a typed character jumps to
 * the next row that starts with it (`menu-nav.ts`).
 *
 * It leaves as the plus menu does: it keeps drawing what it last showed, with `leaving` on its layer,
 * until its exit is over, then tells the shell (`FinishedOverlayExit`) when it was the overlay.
 */
import { BrowserState, hasOverlay, type MenuEntry, type OpenMenu, ShellCommand } from "@bark/protocol"
import { Component, Subscription, UiSchema } from "@effect/ui"
import { HtmlSubscription } from "@effect/ui/html"
import { Legacy as UI } from "@mapletechlabs/tessera/ui"
import { Layer, Match, Schema, Stream } from "effect"
import {
	columnHeight,
	columnOf,
	columnsOf,
	hover,
	isHighlighted,
	isMenuKey,
	isTyped,
	type MenuCursor,
	NO_CURSOR,
	pressKey,
	typeAhead,
} from "./menu-nav.ts"
import { finishExit, MENU_EXIT_MS, waitForExit, WaitForExit } from "./overlay-exit.ts"
import { send, SendShellCommand } from "./SendShellCommand.ts"
import { ShellBridge } from "./ShellBridge.ts"
import { BarkMenuOverlay } from "./tessera/overlays.ts"

const MenuMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	PressedOutside: {},
	BlurredWindow: {},
	PressedKey: { key: Schema.String },
	TypedCharacter: { typed: Schema.String },
	HoveredRow: { level: Schema.Int, index: Schema.Int },
	LeftRow: { level: Schema.Int },
	ClickedRow: { level: Schema.Int, index: Schema.Int },
	CompletedWaitForExit: {},
})

const MenuModel = Schema.Struct({
	browser: Schema.NullOr(BrowserState),
	/** What the menu showed when it closed, which it keeps showing while it animates away. */
	leaving: Schema.NullOr(BrowserState),
	/** The submenus open, a row's place at each level (`MenuCursor`). */
	trail: Schema.Array(Schema.Int),
	/** The highlighted row of the deepest open column. */
	highlighted: Schema.NullOr(Schema.Int),
	/** Row to scroll into view after keyboard navigation. */
	reveal: Schema.NullOr(Schema.Struct({ level: Schema.Int, index: Schema.Int, rev: Schema.Int })),
})
type MenuModel = typeof MenuModel.Type

const MenuDef = UI.core({ name: "Menu", model: MenuModel, message: MenuMessage })

const menuOf = (browser: BrowserState | null): OpenMenu | null => browser?.menu ?? null

const cursorOf = (model: MenuModel): MenuCursor => ({ trail: model.trail, highlighted: model.highlighted })

const choose = (menu: OpenMenu, item: number) =>
	send(ShellCommand.cases.ChooseMenuItem.make({ menu: menu.id, item }))

const dismiss = (menu: OpenMenu) => send(ShellCommand.cases.DismissMenu.make({ menu: menu.id }))

const rowData = (row: MenuEntry, level: number, index: number, cursor: MenuCursor | null) => {
	const highlighted = cursor !== null && isHighlighted(cursor, level, index)
	return Match.value(row).pipe(
		Match.tagsExhaustive({
			Action: ({ label, enabled, checked }) => ({
				_tag: "Action" as const,
				label,
				enabled,
				checked,
				highlighted,
			}),
			Submenu: ({ label, enabled }) => ({
				_tag: "Submenu" as const,
				label,
				enabled,
				highlighted,
			}),
			Header: ({ label }) => ({ _tag: "Header" as const, label }),
			Separator: () => ({ _tag: "Separator" as const }),
		}),
	)
}

/** The model's fields for `cursor`. */
const fieldsOf = (cursor: MenuCursor) => ({ trail: cursor.trail, highlighted: cursor.highlighted })

const MenuNoDeps = MenuDef.make({
	init: () => ({ browser: null, leaving: null, trail: [], highlighted: null, reveal: null }),
	update: {
		ChangedBrowserState: ($, { state }) => {
			const was = menuOf($.model.browser)
			const now = menuOf(state)
			if (now !== null)
				return now.id === was?.id
					? $.evolve({ browser: state, leaving: null })
					: $.evolve({ browser: state, leaving: null, ...NO_CURSOR, reveal: null })
			return was === null
				? $.evolve({ browser: state })
				: $.evolve({ browser: state, leaving: $.model.browser }).run(
						waitForExit(MENU_EXIT_MS, MenuMessage.CompletedWaitForExit()),
					)
		},
		PressedOutside: ($) => {
			const menu = menuOf($.model.browser)
			return menu === null ? $.model : $.run(dismiss(menu))
		},
		BlurredWindow: ($) => {
			const menu = menuOf($.model.browser)
			return menu === null ? $.model : $.run(dismiss(menu))
		},
		PressedKey: ($, { key }) => {
			const menu = menuOf($.model.browser)
			if (menu === null || !isMenuKey(key)) return $.model
			const outcome = pressKey(menu.items, cursorOf($.model), key)
			return Match.value(outcome).pipe(
				Match.tagsExhaustive({
					Move: ({ cursor }) =>
						$.evolve({
							...fieldsOf(cursor),
							reveal:
								cursor.highlighted === null
									? $.model.reveal
									: {
											level: cursor.trail.length,
											index: cursor.highlighted,
											rev: ($.model.reveal?.rev ?? 0) + 1,
										},
						}),
					Choose: ({ id }) => $.run(choose(menu, id)),
					Dismiss: () => $.run(dismiss(menu)),
				}),
			)
		},
		TypedCharacter: ($, { typed }) => {
			const menu = menuOf($.model.browser)
			if (menu === null) return $.model
			const cursor = typeAhead(menu.items, cursorOf($.model), typed)
			return $.evolve({
				...fieldsOf(cursor),
				reveal:
					cursor.highlighted === null
						? $.model.reveal
						: {
								level: cursor.trail.length,
								index: cursor.highlighted,
								rev: ($.model.reveal?.rev ?? 0) + 1,
							},
			})
		},
		HoveredRow: ($, { level, index }) => {
			const menu = menuOf($.model.browser)
			return menu === null
				? $.model
				: $.evolve(fieldsOf(hover(menu.items, cursorOf($.model), level, index)))
		},
		// Leaving a row of the deepest column takes its highlight; a submenu stays open for the pointer to reach.
		LeftRow: ($, { level }) =>
			level === $.model.trail.length ? $.evolve({ highlighted: null }) : $.model,
		ClickedRow: ($, { level, index }) => {
			const menu = menuOf($.model.browser)
			if (menu === null) return $.model
			const cursor = hover(menu.items, cursorOf($.model), level, index)
			const row =
				cursor.highlighted === null
					? undefined
					: columnOf(menu.items, cursor.trail)[cursor.highlighted]
			return row?._tag === "Action" && row.enabled
				? $.run(choose(menu, row.id))
				: $.evolve(fieldsOf(cursor))
		},
		CompletedWaitForExit: ($) => {
			if ($.model.leaving === null) return $.model
			// Only a menu that was the overlay ends its exit; one over the site controls leaves them to it.
			const wasOverlay = hasOverlay($.model.leaving, "Menu")
			const done = $.evolve({ leaving: null, ...NO_CURSOR, reveal: null })
			return wasOverlay ? done.run(finishExit) : done
		},
	},
	subscriptions: ({ model }) => [
		Subscription.make(
			"browserState",
			Stream.unwrap(
				ShellBridge.useSync((bridge) => bridge.statesWhen((state) => menuOf(state) !== null)),
			).pipe(Stream.map((state) => MenuMessage.ChangedBrowserState({ state }))),
		),
		menuOf(model.browser) !== null &&
			HtmlSubscription.onDocument(
				"keydown",
				(pressed) =>
					isMenuKey(pressed.key)
						? MenuMessage.PressedKey({ key: pressed.key })
						: isTyped(pressed)
							? MenuMessage.TypedCharacter({ typed: pressed.key })
							: undefined,
				{ preventDefault: true, capture: true },
			),
		menuOf(model.browser) !== null && HtmlSubscription.onWindow("blur", MenuMessage.BlurredWindow()),
	],
	view: (h, model) => {
		const leaving = menuOf(model.browser) === null
		const browser = leaving ? model.leaving : model.browser
		const menu = menuOf(browser)
		const open = browser !== null && menu !== null
		const cursor = leaving ? null : cursorOf(model)
		const columns = open
			? columnsOf(menu, leaving ? [] : model.trail).map((col) => ({
					level: col.level,
					left: col.left,
					top: col.top,
					height: columnHeight(col.rows),
					rows: col.rows.map((row, index) => rowData(row, col.level, index, cursor)),
				}))
			: []
		return h
			.extension(BarkMenuOverlay, {
				open,
				leaving: open && leaving,
				label: menu?.label ?? "",
				columns,
				reveal: open && !leaving ? model.reveal : null,
			})
			.on("dismiss", () => MenuMessage.PressedOutside())
			.on("hoverRow", ({ level, index }) => MenuMessage.HoveredRow({ level, index }))
			.on("leaveRow", ({ level }) => MenuMessage.LeftRow({ level }))
			.on("clickRow", ({ level, index }) => MenuMessage.ClickedRow({ level, index }))
	},
})

export const Menu = MenuNoDeps.pipe(
	Component.provide(Layer.mergeAll(WaitForExit.layer, SendShellCommand.layer)),
)
