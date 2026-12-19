import { type BrowserState, LittleArcId, PromptId } from "@bark/protocol"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { PermissionPrompt } from "./PermissionPrompt.ts"
import { runPlay } from "./test-play.ts"
import { TestShell, testBrowser } from "./test-shell.ts"

const id = LittleArcId.make("1")
const button = (name: string) => HtmlLocator.role("button", { name })

/** A Little Arc a command line tool's sign-in opened, whose page waits on `prompt`. */
const littleArc = (prompt: NonNullable<BrowserState["littleArcs"][number]["prompt"]> | null) => ({
	...testBrowser,
	littleArcs: [
		{
			id,
			title: "Sign in",
			profile: testBrowser.profiles[0]!.id,
			url: "https://signin.aws.amazon.com/oauth",
			favicon: null,
			loading: false,
			canGoBack: false,
			canGoForward: false,
			toast: null,
			move: null,
			prompt,
		},
	],
})

const loopback = {
	id: PromptId.make("7"),
	origin: "https://signin.aws.amazon.com",
	embedder: null,
	permissions: ["LocalNetwork" as const],
	link: null,
}

it("asks over a Little Arc's page what the page waits on, and answers for it", () =>
	runPlay(
		Effect.gen(function* () {
			const shell = yield* TestShell
			const play = yield* HtmlPlay.make(PermissionPrompt, { littleArc: id })
			yield* shell.state(littleArc(loopback))
			yield* TestHost.settle
			yield* play
				.expect(Locator.text("wants to connect to apps and devices on your computer and network"))
				.toExist()
			yield* play.expect(button("Allow")).toHaveAttribute("disabled")
			yield* TestClock.adjust(500)
			yield* play.click(button("Allow"))
			expect(shell.sent).toEqual([{ _tag: "AnswerPermissionPrompt", id: "7", answer: "Allow" }])
			// Answered, it goes with its view: the main window's overlay is not told it went.
			yield* shell.state(littleArc(null))
			yield* TestHost.settle
			yield* TestClock.adjust(1000)
			yield* play.expect(button("Allow")).toBeAbsent()
			expect(shell.sent.filter((command) => command._tag === "FinishedOverlayExit")).toEqual([])
		}),
	))

it("leaves the main window's prompt to the main window", () =>
	runPlay(
		Effect.gen(function* () {
			const shell = yield* TestShell
			const play = yield* HtmlPlay.make(PermissionPrompt, { littleArc: id })
			yield* shell.state({
				...littleArc(null),
				overlay: { _tag: "PermissionPrompt" },
				prompt: { ...loopback, permissions: ["Camera"] },
			})
			yield* TestHost.settle
			yield* play.expect(button("Allow")).toBeAbsent()
		}),
	))
