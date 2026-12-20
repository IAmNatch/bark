/**
 * Arc's link preview: the link under the pointer, in a dark capsule at the page's bottom left, drawn as a
 * shade of the space's colour. Its words are `linkPreviewWords`: the address without its scheme, or while
 * ⇧, ⌥ or ⌘ is held what a click will do ("Open <the address> in Peek"), the address bright and the rest
 * dim. The shell says which link (`BrowserState.linkPreview`) and fits the overlay's view just around the
 * capsule (`linkPreviewBounds` in `apps/shell/src/layout.ts`), so the page keeps the pointer everywhere
 * else. On macOS the host draws the capsule itself (`nativeToasts`), beside its toasts, and lets the pointer
 * through to the page under it, so this one is not drawn there.
 */
import { BrowserState, linkPreviewFill, linkPreviewWords } from "@bark/protocol"
import { Subscription, UiSchema } from "@effect/ui"
import { Legacy as UI } from "@mapletechlabs/tessera/ui"
import { Schema, Stream } from "effect"
import { ShellBridge } from "./ShellBridge.ts"
import { LinkCapsule } from "./tessera/extensions.ts"
import { blendedColors, shownTheme } from "./theme.ts"

const LinkPreviewMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
})

const LinkPreviewDef = UI.core({
	name: "LinkPreview",
	model: Schema.Struct({ browser: Schema.NullOr(BrowserState) }),
	message: LinkPreviewMessage,
})

/** The capsule's fill: the space's first colour as its theme shows it, darkened (`linkPreviewFill`). */
const linkPreviewFillOf = (browser: BrowserState) =>
	linkPreviewFill(blendedColors(shownTheme(browser).backdrop)[0])

export const LinkPreview = LinkPreviewDef.make({
	init: () => ({ browser: null }),
	update: {
		ChangedBrowserState: ($, { state }) => $.evolve({ browser: state }),
	},
	subscriptions: () => [
		Subscription.make(
			"browserState",
			Stream.unwrap(
				ShellBridge.useSync((bridge) => bridge.statesWhen((state) => state.linkPreview !== null)),
			).pipe(Stream.map((state) => LinkPreviewMessage.ChangedBrowserState({ state }))),
		),
	],
	view: (h, { browser }) => {
		const preview = browser?.linkPreview ?? null
		if (browser === null || preview === null) return h.stack
		const { lead, emphasis, trail } = linkPreviewWords(preview)
		return h.stack.children(
			h.extension(LinkCapsule, {
				fill: linkPreviewFillOf(browser),
				lead,
				emphasis,
				trail,
			}),
		)
	},
})
