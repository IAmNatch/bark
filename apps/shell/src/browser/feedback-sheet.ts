/**
 * The feedback sheet's send: the report, with what Bark runs on and a picture of the tab under the sheet
 * for a bug if the user let them go, sent through `Feedback`, the sheet showing it sending, then closing
 * with a toast, or staying open, with what was written, to try again.
 */
import type { Page } from "@bark/engine"
import {
	type FeedbackDiagnostics,
	type FeedbackKind,
	MAX_FEEDBACK_DETAILS,
	MAX_FEEDBACK_TITLE,
	MAX_RUNTIME_VERSIONS,
	Overlay,
} from "@bark/protocol"
import { Effect, type Fiber, Option } from "effect"
import { release } from "node:os"
import { Feedback } from "../feedback.ts"

/** How wide a bug report's picture of the tab is at most: enough to read, small enough to send. */
const FEEDBACK_SCREENSHOT_WIDTH = 1600

export interface FeedbackSheetOptions {
	/** What Bark runs on, but for the OS version and its extensions and profiles, which change. */
	readonly about: {
		readonly version: string
		readonly platform: string
		readonly engine: string
		readonly runtimeVersions: Readonly<Record<string, string>>
	}
	/** How many extensions the profile on screen has. */
	readonly extensions: () => number
	/** How many profiles there are, but the Private one. */
	readonly profiles: () => number
	/** The tab under the sheet, as the user saw it while they wrote. */
	readonly active: () => Page | undefined
	readonly overlays: {
		readonly current: () => Overlay | null
		readonly replace: (next: Overlay) => void
	}
	readonly closeOverlay: () => void
	readonly sent: () => void
	readonly runFork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>
}

export const makeFeedbackSheet = Effect.fn("Browser.makeFeedbackSheet")(function* (
	options: FeedbackSheetOptions,
) {
	const feedback = yield* Feedback
	const { overlays, about } = options

	/** What Bark runs on, for a bug report: never a page, a profile's name or anything typed. */
	const diagnostics = (): FeedbackDiagnostics => ({
		version: about.version,
		platform: about.platform,
		arch: process.arch,
		osVersion: release(),
		engine: about.engine,
		runtime: Object.fromEntries(Object.entries(about.runtimeVersions).slice(0, MAX_RUNTIME_VERSIONS)),
		extensions: options.extensions(),
		profiles: options.profiles(),
	})

	/**
	 * Sends the feedback sheet's report. The sheet shows it sending, and closes once it has gone, with a
	 * toast; one that did not go leaves the sheet open, with what was written, to try again.
	 */
	const submit = (submitted: {
		readonly kind: FeedbackKind
		readonly title: string
		readonly details: string
		readonly screenshot: boolean
		readonly diagnostics: boolean
	}) => {
		const title = submitted.title.trim().slice(0, MAX_FEEDBACK_TITLE)
		const shown = overlays.current()
		if (!Overlay.guards.Feedback(shown) || shown.sending || title === "") return
		// A later sheet can have the same tag, even another submission in flight.
		const submission = Overlay.cases.Feedback.make({ sending: true, failed: false })
		overlays.replace(submission)
		const bug = submitted.kind === "Bug"
		const contents = bug && submitted.screenshot ? options.active() : undefined
		const send = Effect.gen(function* () {
			const picture =
				contents === undefined
					? Option.none<Uint8Array>()
					: yield* contents
							.snapshot(FEEDBACK_SCREENSHOT_WIDTH)
							.pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>()))
			return yield* feedback.send({
				kind: submitted.kind,
				title,
				details: submitted.details.trim().slice(0, MAX_FEEDBACK_DETAILS),
				diagnostics: bug && submitted.diagnostics ? diagnostics() : null,
				screenshot: Option.match(picture, {
					onNone: () => null,
					onSome: (jpeg) => Buffer.from(jpeg).toString("base64"),
				}),
			})
		}).pipe(
			Effect.match({
				onSuccess: () => {
					if (overlays.current() === submission) options.closeOverlay()
					options.sent()
				},
				onFailure: () => {
					if (overlays.current() !== submission) return
					overlays.replace(Overlay.cases.Feedback.make({ sending: false, failed: true }))
				},
			}),
			Effect.withSpan("Browser.submitFeedback"),
		)
		void options.runFork(send)
	}

	return { submit }
})
