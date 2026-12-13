/**
 * Shared intro timeline. Rune draws the cover, dog and reveal natively. The web renderer supplies
 * its paper and mark below. Each host runs its own frame clock between these phase changes.
 * First launch continues into onboarding even when the user skips the build. Replay Intro opens
 * straight onto the browser. The overlay stays mounted through the eye reveal while the page
 * regains keyboard focus.
 */
import { webStyle, web } from "./presentation.ts"
import { BrowserState, hasOverlay, Scheme, ShellCommand } from "@bark/protocol"
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Effect, Layer, Match, Schema, Stream } from "effect"
import { INTRO_BEATS } from "./introBeats.ts"
import { IntroSound, FadeIntroSound, PlayIntroSound } from "./IntroSound.ts"
import { Onboarding } from "./Onboarding.ts"
import { closeOverlay, finishExit } from "./overlay-exit.ts"
import { send, SendShellCommand } from "./SendShellCommand.ts"
import { ShellBridge } from "./ShellBridge.ts"
import { shownTheme } from "./theme.ts"

const IntroMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	/** A press on the cover or any key, while it builds. */
	RequestedSkip: {},
	CompletedWaitForWindow: {},
	CompletedWaitForFirstBeat: {},
	CompletedWaitForBuild: {},
	/** The onboarding's last step is done. */
	FinishedOnboarding: {},
	CompletedWaitForReturn: {},
	CompletedWaitForOpening: {},
})

/**
 * `Starting` until the shell first says whether the intro plays. `Covering` while only the cover shows:
 * at launch while the window comes up, and before any onboarding while its steps are rehearsed unseen. `Building` while the dog is put together, `Built` once it is and the
 * shell was asked to close the overlay, and `Opening` while the window opens through it, whether the build
 * finished or was cut short. A first launch goes from `Building` to `Onboarding` instead, for as long as
 * its steps take, and then to `Returning` while the dog comes back to the middle to be opened through.
 */
const IntroPhase = Schema.Literals([
	"Starting",
	"Idle",
	"Covering",
	"Building",
	"Built",
	"Onboarding",
	"Returning",
	"Opening",
])

const IntroModel = Schema.Struct({
	phase: IntroPhase,
	/**
	 * Whether it was asked for with the browser already showing, so the cover fades in over it. At launch
	 * the cover is the first thing the window shows.
	 */
	replay: Schema.Boolean,
	/** Whether this one goes on into the onboarding once the dog is built. */
	onboarding: Schema.Boolean,
	/** Whether the window it opens onto is light or dark, which its paper and ink follow. */
	scheme: Scheme,
})

const IntroDef = Html.component({ name: "Intro", model: IntroModel, message: IntroMessage })

/** Rune signals its first cover frame. The web host waits for steady frames after rehearsal. */
class WaitForWindow extends Command.Service<WaitForWindow>()("intro/WaitForWindow", {
	args: {},
	success: IntroMessage,
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		IntroSound.useSync(
			(sound) => () =>
				(web?.steadyFrames ?? sound.ready ?? Effect.void).pipe(
					Effect.as(IntroMessage.CompletedWaitForWindow()),
				),
		),
	)
}

/** The sound starts on the first beat, which is a moment after the build does. */
class WaitForFirstBeat extends Command.Service<WaitForFirstBeat>()("intro/WaitForFirstBeat", {
	args: {},
	success: IntroMessage,
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(() =>
			Effect.sleep(`${INTRO_BEATS.dot} seconds`).pipe(
				Effect.as(IntroMessage.CompletedWaitForFirstBeat()),
			),
		),
	)
}

class WaitForBuild extends Command.Service<WaitForBuild>()("intro/WaitForBuild", {
	args: {},
	success: IntroMessage,
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(() =>
			Effect.sleep(`${INTRO_BEATS.reveal} seconds`).pipe(
				Effect.as(IntroMessage.CompletedWaitForBuild()),
			),
		),
	)
}

/** A moment longer than the dog takes to come back to the middle (`.intro-mark` in `styles.css`). */
class WaitForReturn extends Command.Service<WaitForReturn>()("intro/WaitForReturn", {
	args: {},
	success: IntroMessage,
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(() =>
			Effect.sleep("520 millis").pipe(Effect.as(IntroMessage.CompletedWaitForReturn())),
		),
	)
}

/** A moment longer than `intro-open` in `styles.css` takes, so its last frame is drawn before the view goes. */
class WaitForOpening extends Command.Service<WaitForOpening>()("intro/WaitForOpening", {
	args: {},
	success: IntroMessage,
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(() =>
			Effect.sleep(`${INTRO_BEATS.revealLength + 0.05} seconds`).pipe(
				Effect.as(IntroMessage.CompletedWaitForOpening()),
			),
		),
	)
}

const started = send(ShellCommand.cases.StartedIntro.make({}))

const changedBrowserState = IntroDef.update("ChangedBrowserState", ($, { state }) => {
	const asked = hasOverlay(state, "Intro")
	const onboarding = asked && state.overlay.onboarding
	const scheme = shownTheme(state).backdrop.scheme
	// Asked for with the browser showing: the window is up, so it builds at once.
	const rebuild = () =>
		$.evolve({ phase: "Building", replay: true, onboarding, scheme })
			.run(WaitForBuild.make({}))
			.run(WaitForFirstBeat.make({}))
			.run(started)
	// With steps to follow, the cover fades in first and holds still while they are rehearsed, as at launch.
	const recover = () =>
		$.evolve({ phase: "Covering", replay: true, onboarding, scheme })
			.run(started)
			.run(WaitForWindow.make({}))
	return Match.value($.model.phase).pipe(
		Match.when("Starting", () =>
			// The shell hears that the cover is drawn, shows the window, and the build waits for it.
			asked
				? $.evolve({ phase: "Covering", replay: false, onboarding, scheme })
						.run(started)
						.run(WaitForWindow.make({}))
				: $.evolve({ phase: "Idle" }),
		),
		Match.when("Idle", () => (!asked ? $.model : onboarding ? recover() : rebuild())),
		Match.when("Covering", () =>
			asked ? $.model : $.evolve({ phase: "Opening" }).run(WaitForOpening.make({})),
		),
		Match.when("Building", () =>
			// Closed before it was built: skipped, or another overlay opened over it. Its sound goes with it.
			asked
				? $.model
				: $.evolve({ phase: "Opening" }).run(FadeIntroSound.make({})).run(WaitForOpening.make({})),
		),
		Match.when("Built", () =>
			asked ? $.model : $.evolve({ phase: "Opening" }).run(WaitForOpening.make({})),
		),
		Match.when("Onboarding", () =>
			// The paper follows the theme picked on it. Another overlay opened over the steps ends them.
			asked ? $.evolve({ scheme }) : $.evolve({ phase: "Opening" }).run(WaitForOpening.make({})),
		),
		Match.when("Returning", () =>
			asked ? $.model : $.evolve({ phase: "Opening" }).run(WaitForOpening.make({})),
		),
		// Asked for again while it opens: it starts over, and what is left of its sound makes way.
		Match.when("Opening", () =>
			!asked
				? $.model
				: onboarding
					? recover().run(FadeIntroSound.make({}))
					: rebuild().run(FadeIntroSound.make({})),
		),
		Match.exhaustive,
	)
})

const IntroNoDeps = IntroDef.make({
	init: () => ({ phase: "Starting", replay: false, onboarding: false, scheme: "Light" }),
	update: {
		ChangedBrowserState: changedBrowserState,
		RequestedSkip: ($) =>
			$.model.phase !== "Building" && $.model.phase !== "Covering"
				? $.model
				: $.model.onboarding
					? $.evolve({ phase: "Onboarding" }).run(FadeIntroSound.make({}))
					: $.run(closeOverlay),
		CompletedWaitForWindow: ($) =>
			$.model.phase === "Covering"
				? $.evolve({ phase: "Building" }).run(WaitForBuild.make({})).run(WaitForFirstBeat.make({}))
				: $.model,
		// Skipped before its first beat, it stays silent.
		CompletedWaitForFirstBeat: ($) =>
			$.model.phase === "Building" ? $.run(PlayIntroSound.make({})) : $.model,
		CompletedWaitForBuild: ($) =>
			$.model.phase !== "Building"
				? $.model
				: $.model.onboarding
					? $.evolve({ phase: "Onboarding" })
					: $.evolve({ phase: "Built" }).run(closeOverlay),
		FinishedOnboarding: ($) =>
			$.model.phase === "Onboarding"
				? $.evolve({ phase: "Returning" }).run(WaitForReturn.make({}))
				: $.model,
		// The shell closes the overlay, and what it says then starts the opening, as after any build.
		CompletedWaitForReturn: ($) => ($.model.phase === "Returning" ? $.run(closeOverlay) : $.model),
		CompletedWaitForOpening: ($) =>
			$.model.phase === "Opening" ? $.evolve({ phase: "Idle" }).run(finishExit) : $.model,
	},
	subscriptions: ({ model }) => [
		Subscription.make(
			"browserState",
			Stream.unwrap(ShellBridge.useSync((bridge) => bridge.states)).pipe(
				Stream.map((state) => IntroMessage.ChangedBrowserState({ state })),
			),
		),
		(model.phase === "Building" || model.phase === "Covering") &&
			HtmlSubscription.onDocument("keydown", () => IntroMessage.RequestedSkip()),
	],
	view: (h, model) => {
		// The cover alone while the window comes up; the pieces start to move as they are drawn.
		const built = model.phase !== "Covering"
		const stepping = model.phase === "Onboarding" || model.phase === "Returning"
		// From the first step on the dog is whole, however much of its build was skipped.
		const settled = model.onboarding && (stepping || model.phase === "Opening")
		const mark = () =>
			h.span
				.class("intro-mark")
				.children(
					h.span
						.class("intro-dog")
						.children(h.span.class("intro-body"), h.span.class("intro-whole")),
				)
		const name = () => h.span.class("intro-name").children("Bark")
		return h.div.class("intro-layer").children(
			model.phase !== "Starting" &&
				model.phase !== "Idle" &&
				webStyle(
					h.div.class(
						"intro",
						model.scheme === "Dark" && "dark",
						model.replay && "replay",
						settled && "settled",
						model.phase === "Onboarding" && "onboarding",
						model.phase === "Returning" && "returning",
						model.phase === "Opening" && "opening",
					),
					(paint) => paint.intro,
				)
					// A picture of the mark while that is all there is; with steps on it, they speak for it.
					.attr("data-phase", model.phase)
					.attrs(stepping ? {} : { role: "img", "aria-label": "Bark" })
					.on("pointerdown", IntroMessage.RequestedSkip())
					.children(
						// The paper, its colour and its grain. First, so it stays one canvas from the still cover to
						// the opening: its colour floods in as the dog is built, or is all there once it is settled.
						web?.IntroPaper(h, {
							scheme: model.scheme,
							bloom: !built ? "Hidden" : settled ? "Full" : "Blooming",
						}),
						// While only the still cover shows, the steps draw once unseen, so none stutters later.
						web &&
							model.onboarding &&
							model.phase === "Covering" &&
							Onboarding(h, { key: "rehearsal", props: { rehearsing: true } }),
						// And so do the build and the opening, all at once (`.intro-rehearsal` in `styles.css`).
						web &&
							model.phase === "Covering" &&
							h.span
								.class("intro-rehearsal")
								.attr("aria-hidden", "true")
								.children(mark(), name(), h.span.class("intro-rehearsal-opening")),
						web && built && mark(),
						web && built && name(),
						stepping &&
							Onboarding(h, {
								key: "steps",
								props: { rehearsing: false },
								onEmit: { Finished: () => IntroMessage.FinishedOnboarding() },
							}),
					),
		)
	},
})

export const Intro = IntroNoDeps.pipe(
	Component.provide(
		Layer.mergeAll(
			WaitForWindow.layer,
			WaitForFirstBeat.layer,
			WaitForBuild.layer,
			WaitForReturn.layer,
			WaitForOpening.layer,
			PlayIntroSound.layer,
			FadeIntroSound.layer,
			SendShellCommand.layer,
		),
	),
)
