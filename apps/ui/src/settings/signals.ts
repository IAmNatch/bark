/**
 * What the Settings sheet tells the pages that keep drafts of their own (General, Profiles, Extensions, Privacy):
 * the sheet opening or closing, which saves or puts back what they hold, and an Escape it gives one of them.
 *
 * A page is kept alive while another section shows, so what is typed in it survives, and a kept page's props
 * are the last it was drawn with. A parent can't send a child a message, so the sheet forwards these on a
 * channel of its own (`SettingsSignals`, one per sheet), which each page hears in a Subscription of its own
 * and turns into its own message. A page says in turn what Escape would put back (`PutBack`, an event), so
 * the sheet gives Escape to the page that has something, in the order it always has, before it closes.
 */
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { HtmlCommand } from "@effect/ui/html"
import { Context, Effect, Layer, PubSub, Schema, Stream, SubscriptionRef } from "effect"
import { silent } from "../overlay-exit.ts"
import { SettingRow } from "./ts-parts.ts"

/** The pages that hold drafts of their own, in the order Escape puts their drafts back. */
export const DRAFT_PAGES = ["Profiles", "Extensions", "Privacy", "General"] as const
export const DraftPage = Schema.Literals(DRAFT_PAGES)
export type DraftPage = typeof DraftPage.Type

export const SheetSignal = UiSchema.TaggedEnum({
	/** The sheet opened, or opened again while it faded. */
	OpenedSheet: {},
	/** The sheet closed: what is being typed is saved, as leaving its field would. */
	ClosedSheet: {},
	/** Another profile became active while the sheet was open. */
	SwitchedProfile: {},
	/** A new state came while the sheet was open, with the ids of the extensions the profile has. */
	ReceivedExtensions: { ids: Schema.Array(Schema.String) },
	/** Escape, for the page that has something to put back. */
	PressedEscape: { page: DraftPage },
})
export type SheetSignal = typeof SheetSignal.Type

/**
 * What Escape would put back on a page: nothing, something it shows only while it is the section shown (an
 * open listing in Extensions), or something it puts back wherever the sheet is (a draft asked to confirm).
 */
export const PutBack = Schema.Literals(["Nothing", "WhenShown", "Always"])
export type PutBack = typeof PutBack.Type

/** What a page that keeps drafts tells the sheet. */
export const DraftEvents = UiSchema.TaggedEnum({ ChangedPutBack: { putBack: PutBack } })

/** The sheet's channel to its pages. */
export class SettingsSignals extends Context.Service<SettingsSignals, PubSub.PubSub<SheetSignal>>()(
	"settings/SettingsSignals",
) {
	static readonly layer = Layer.effect(SettingsSignals, PubSub.unbounded<SheetSignal>())
}

/** Tells the sheet's pages `signal`. */
export class ForwardSignal extends Command.Service<ForwardSignal>()("settings/ForwardSignal", {
	args: { signal: SheetSignal },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const signals = yield* SettingsSignals
			return ({ signal }) => PubSub.publish(signals, signal).pipe(Effect.as(Component.noop))
		}),
	)
}

export const forward = (signal: SheetSignal) => ForwardSignal.make({ signal })

/**
 * The setting the sheet's search is on, by its name, or `null`. It is held rather than sent, so a page the search
 * has just brought up hears it too.
 */
export class FoundSetting extends Context.Service<
	FoundSetting,
	SubscriptionRef.SubscriptionRef<string | null>
>()("settings/FoundSetting") {
	static readonly layer = Layer.effect(FoundSetting, SubscriptionRef.make<string | null>(null))
}

/** Tells the sheet's pages which setting the search is on. */
export class ShowFound extends Command.Service<ShowFound>()("settings/ShowFound", {
	args: { title: Schema.NullOr(Schema.String) },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const found = yield* FoundSetting
			return ({ title }) => SubscriptionRef.set(found, title).pipe(Effect.as(Component.noop))
		}),
	)
}

/** The channels and the Commands that write to them, built once for each sheet. */
export const signalsLayer = Layer.mergeAll(ForwardSignal.layer, ShowFound.layer).pipe(
	Layer.provideMerge(Layer.mergeAll(SettingsSignals.layer, FoundSetting.layer)),
)

/** A tall page's Subscription to the setting the search is on, as its own message, to scroll to (`scrolledTo`). */
export const foundSetting = <M>(message: (title: string) => M) =>
	Subscription.make(
		"foundSetting",
		Stream.unwrap(FoundSetting.useSync(SubscriptionRef.changes)).pipe(
			Stream.filter((title) => title !== null),
			Stream.map(message),
		),
	)

/** Scrolls the page to a setting on it. A ref is its own component's, so the page does this, not the sheet. */
export const scrolledTo = (title: string) =>
	Command.map(HtmlCommand.ScrollIntoView.make({ ref: SettingRow.at(title) }), silent)

/** A page's Subscription to what the sheet tells it, as its own message. */
export const sheetSignals = <M>(message: (signal: SheetSignal) => M) =>
	Subscription.make(
		"sheetSignals",
		Stream.unwrap(SettingsSignals.useSync((signals) => Stream.fromPubSub(signals))).pipe(
			Stream.map(message),
		),
	)
