/**
 * The permission prompt, after Arc's: a card hanging from the address bar when the shown tab's site, or a
 * frame in it, asks for a permission that is still Ask. The shell holds the request until it is answered
 * and opens this in the overlay's view while `BrowserState.overlay` is `PermissionPrompt`
 * (`apps/shell/src/browser.ts`); `BrowserState.prompt` says what is asked. Allow and Block are remembered
 * for the site, Allow Once is for this page, and Escape or a press outside refuses just this request.
 *
 * It is drawn as the site controls' popover is and leaves as it does: it keeps showing what it last
 * showed, with `leaving` on its layer, until Rune has animated it away (`SITE_EXIT_MS`), then tells the shell.
 *
 * Given a Little Arc (`littleArc`), it asks what that Little Arc's page waits on
 * (`BrowserState.littleArcs`), in the view the shell lays over the Little Arc while it waits
 * (`?view=little-prompt`), and the view goes as soon as it is answered.
 */
import {
	BrowserState,
	hasOverlay,
	LittleArcId,
	type PermissionPrompt as Prompt,
	type PromptAnswer,
	PromptId,
	promptWish,
	ShellCommand,
} from "@bark/protocol"
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { HtmlSubscription } from "@effect/ui/html"
import { Effect, Layer, Schema, Stream } from "effect"
import { barkScreen } from "./tessera/screen.ts"
import { barkThemes, popoverStyles } from "./design/index.ts"
import { finishExit, SITE_EXIT_MS, waitForExit, WaitForExit } from "./overlay-exit.ts"
import { send, SendShellCommand } from "./SendShellCommand.ts"
import { ShellBridge } from "./ShellBridge.ts"
import { PERMISSION_GLYPHS } from "./SiteControls.ts"
import { Glyph } from "./tessera/extensions.ts"

const PermissionPromptMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	PressedOutside: {},
	PressedEscape: {},
	ClickedAllow: {},
	ClickedAllowOnce: {},
	ClickedBlock: {},
	CompletedWaitForExit: {},
	CompletedWaitBeforeArming: { id: PromptId },
})

const PermissionPromptModel = Schema.Struct({
	browser: Schema.NullOr(BrowserState),
	/** What the prompt showed when it closed, which it keeps showing while it animates away. */
	leaving: Schema.NullOr(BrowserState),
	/**
	 * The request whose answers can be clicked. A new request is not armed for a moment, so a click meant
	 * for the last one, or one a page lured to where the card appears, cannot answer it.
	 */
	armed: Schema.NullOr(PromptId),
})
type PermissionPromptModel = typeof PermissionPromptModel.Type

const PermissionPromptProps = Schema.Struct({
	/** The Little Arc whose page it asks for, or none for the main window's shown tab. */
	littleArc: Schema.optional(LittleArcId),
})

const PermissionPromptDef = barkScreen({
	name: "PermissionPrompt",
	props: PermissionPromptProps,
	model: PermissionPromptModel,
	message: PermissionPromptMessage,
})

type H = Component.Helper<typeof PermissionPromptDef>

/** How long a request's answers wait before they take a click, as Chrome's prompts do. */
class WaitBeforeArming extends Command.Service<WaitBeforeArming>()("prompt/WaitBeforeArming", {
	args: { id: PromptId },
	success: PermissionPromptMessage,
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(({ id }) =>
			Effect.sleep("500 millis").pipe(
				Effect.as(PermissionPromptMessage.CompletedWaitBeforeArming({ id })),
			),
		),
	)
}

/** The request the prompt asks about while it is open: the shown tab's, or the Little Arc's page's. */
const promptOf = (browser: BrowserState | null, littleArc: LittleArcId | undefined): Prompt | null =>
	littleArc !== undefined
		? (browser?.littleArcs.find((each) => each.id === littleArc)?.prompt ?? null)
		: hasOverlay(browser, "PermissionPrompt")
			? browser.prompt
			: null

/**
 * An origin as the prompt names it: its host, with the port when it has one. Only https goes without its
 * scheme, since `http://x` and `https://x` are remembered apart.
 */
const originHost = (origin: string): string =>
	URL.canParse(origin) && new URL(origin).protocol === "https:" ? new URL(origin).host : origin

const Card = (h: H, prompt: Prompt, armed: boolean) =>
	h.stack.children(
		h.stack
			.style(popoverStyles.promptGlyphs)
			.axis("horizontal")
			.align("center")
			.children(
				...prompt.permissions.map((permission) =>
					h.frame
						.surface("tile")
						.children(h.extension(Glyph, { name: PERMISSION_GLYPHS[permission] })),
				),
			),
		h.text
			.style(popoverStyles.promptText)
			.children(
				h.text.strong().children(originHost(prompt.origin)),
				` wants to ${promptWish(prompt.permissions, prompt.link)}`,
			),
		prompt.embedder !== null &&
			h.text
				.style(popoverStyles.promptFrame)
				.tone("muted")
				.children(`In a frame on ${originHost(prompt.embedder)}`),
		h.grid
			.style(popoverStyles.promptButtons)
			.children(
				h.button
					.variant("secondary")
					.disabled(!armed)
					.label("Block")
					.on("press", PermissionPromptMessage.ClickedBlock()),
				h.button
					.variant("secondary")
					.disabled(!armed)
					.label("Allow Once")
					.on("press", PermissionPromptMessage.ClickedAllowOnce()),
				h.button
					.variant("primary")
					.disabled(!armed)
					.label("Allow")
					.on("press", PermissionPromptMessage.ClickedAllow()),
			),
	)

/**
 * Sends the answer to the request on screen; with none (it closed meanwhile) there is nothing to say. Only
 * Dismiss, which grants nothing, is taken before the request is armed.
 */
const answer = (model: PermissionPromptModel, littleArc: LittleArcId | undefined, reply: PromptAnswer) => {
	const prompt = promptOf(model.browser, littleArc)
	return prompt === null || (reply !== "Dismiss" && model.armed !== prompt.id)
		? null
		: send(ShellCommand.cases.AnswerPermissionPrompt.make({ id: prompt.id, answer: reply }))
}

const PermissionPromptNoDeps = PermissionPromptDef.make({
	init: () => ({ browser: null, leaving: null, armed: null }),
	update: {
		ChangedBrowserState: ($, { state }) => {
			const { littleArc } = $.props
			const prompt = promptOf(state, littleArc)
			if (prompt !== null) {
				const opened = $.evolve({ browser: state, leaving: null })
				// A request newly on screen, opened or swapped in for the last, waits before it takes a click.
				return prompt.id === promptOf($.model.browser, littleArc)?.id
					? opened
					: opened.evolve({ armed: null }).run(WaitBeforeArming.make({ id: prompt.id }))
			}
			// A Little Arc's prompt goes with its view, which the shell takes away once it is answered: it has
			// no overlay to hand back.
			return promptOf($.model.browser, littleArc) === null || littleArc !== undefined
				? $.evolve({ browser: state })
				: $.evolve({ browser: state, leaving: $.model.browser }).run(
						waitForExit(SITE_EXIT_MS, PermissionPromptMessage.CompletedWaitForExit()),
					)
		},
		PressedOutside: ($) => {
			const dismiss = answer($.model, $.props.littleArc, "Dismiss")
			if (dismiss !== null) return $.run(dismiss)
			// A press while it animates away is meant for the page: the exit ends now, so the next one lands.
			return $.model.leaving === null ? $.model : $.evolve({ leaving: null }).run(finishExit)
		},
		PressedEscape: ($) => {
			const dismiss = answer($.model, $.props.littleArc, "Dismiss")
			return dismiss === null ? $.model : $.run(dismiss)
		},
		ClickedAllow: ($) => {
			const allow = answer($.model, $.props.littleArc, "Allow")
			return allow === null ? $.model : $.run(allow)
		},
		ClickedAllowOnce: ($) => {
			const allow = answer($.model, $.props.littleArc, "AllowOnce")
			return allow === null ? $.model : $.run(allow)
		},
		ClickedBlock: ($) => {
			const block = answer($.model, $.props.littleArc, "Block")
			return block === null ? $.model : $.run(block)
		},
		CompletedWaitBeforeArming: ($, { id }) =>
			promptOf($.model.browser, $.props.littleArc)?.id === id ? $.evolve({ armed: id }) : $.model,
		CompletedWaitForExit: ($) =>
			$.model.leaving === null ? $.model : $.evolve({ leaving: null }).run(finishExit),
	},
	subscriptions: ({ model, props }) => [
		Subscription.make(
			"browserState",
			Stream.unwrap(
				ShellBridge.useSync((bridge) =>
					bridge.statesWhen((state) => promptOf(state, props.littleArc) !== null),
				),
			).pipe(Stream.map((state) => PermissionPromptMessage.ChangedBrowserState({ state }))),
		),
		promptOf(model.browser, props.littleArc) !== null &&
			HtmlSubscription.onDocument("keydown", ({ key }) =>
				key === "Escape" ? PermissionPromptMessage.PressedEscape() : undefined,
			),
	],
	view: (h, model) => {
		const { littleArc } = h.props
		const open = promptOf(model.browser, littleArc) !== null
		const browser = open ? model.browser : model.leaving
		const prompt = promptOf(browser, littleArc)
		if (browser === null || prompt === null) return h.stack
		return h.popover
			.theme(barkThemes.promptPopover)
			.open(open)
			.width("regular")
			.title("Permission Request")
			.on("dismiss", () => PermissionPromptMessage.PressedOutside())
			.children(Card(h, prompt, model.armed === prompt.id))
	},
})

export const PermissionPrompt = PermissionPromptNoDeps.pipe(
	Component.provide(Layer.mergeAll(WaitForExit.layer, WaitBeforeArming.layer, SendShellCommand.layer)),
)
