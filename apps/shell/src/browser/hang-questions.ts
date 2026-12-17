/**
 * The "isn't responding" question: a page on screen that stopped answering asks whether to wait for it or
 * kill it, as Chrome's "Page Unresponsive" does, one question a tab, gone once its page answers again.
 */
import type { HostWindow, Page } from "@bark/engine"
import { Desktop } from "@bark/engine/desktop"
import type { TabId } from "@bark/protocol"
import { Effect, type Fiber } from "effect"
import { type OpenTab, titleOf } from "../browser-model.ts"

export interface HangQuestionsOptions {
	/** The window the question shows over. */
	readonly window: () => HostWindow
	readonly isShown: (id: TabId) => boolean
	readonly tearingDown: () => boolean
	readonly runFork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>
}

export const makeHangQuestions = Effect.fn("Browser.makeHangQuestions")(function* (
	options: HangQuestionsOptions,
) {
	const desktop = yield* Desktop
	/** The question showing for a tab, by tab, which goes once its page answers again. */
	const questions = new Map<TabId, Fiber.Fiber<void>>()

	/**
	 * Asks about the tab's hung page. Chromium only notices a page hang when it is sent input, so a tab in
	 * the background is never asked about. Wait gives it longer, and it is asked about again if it still
	 * hangs; Kill Page ends its renderer, and the tab shows the page crashed, with Reload. A host that cannot
	 * end a renderer reloads the page in a new one instead.
	 */
	const ask = (open: OpenTab, contents: Page) => {
		if (questions.has(open.id) || options.tearingDown()) return
		// Gone from screen as it hung: Chromium is told to wait, and asks again if input finds it still stuck.
		if (!options.isShown(open.id)) return contents.answerHang("Wait")
		const title = titleOf(open)
		const question = desktop
			.ask(options.window(), {
				kind: "Warning",
				message: "This page isn't responding",
				detail: `${title === "" ? "The page" : `“${title}”`} has stopped responding. You can wait for it, or kill it.`,
				buttons: ["Wait", "Kill Page"],
				defaultButton: 0,
				cancelButton: 0,
			})
			.pipe(
				Effect.map((button) => {
					if (open.contents !== contents) return
					contents.answerHang(button === 1 ? "Kill" : "Wait")
				}),
				Effect.ensuring(Effect.sync(() => questions.delete(open.id))),
			)
		const asking = options.runFork(question)
		// One answered at once is over already, and must not keep the next hang from being asked about.
		if (asking.pollUnsafe() === undefined) questions.set(open.id, asking)
	}

	/** Takes the question away: the page answers again, crashed, or is gone. */
	const stop = (id: TabId) => questions.get(id)?.interruptUnsafe()

	return { ask, stop }
})
