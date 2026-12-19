import { MenuId, PromptId, type BrowserState } from "@bark/protocol"
import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { MENU_EXIT_MS, PEEK_EXIT_MS } from "./overlay-exit.ts"
import { mountOverlay, runPlay } from "./test-play.ts"
import { testBrowser } from "./test-shell.ts"

const button = (name: string) => HtmlLocator.role("button", { name })
const menu = (id: number): BrowserState => ({
	...testBrowser,
	overlay: { _tag: "Menu" },
	menu: {
		id: MenuId.make(id),
		label: "Tab",
		x: 100,
		y: 120,
		viewport: { width: 900, height: 600 },
		items: [
			{ _tag: "Action", id: 1, label: "Unavailable", checked: null, enabled: false },
			{ _tag: "Separator" },
			{
				_tag: "Submenu",
				label: "Move to Profile",
				enabled: true,
				items: [
					{ _tag: "Action", id: 2, label: "Personal", checked: true, enabled: true },
					{ _tag: "Action", id: 3, label: "Work", checked: false, enabled: true },
				],
			},
		],
	},
})

it("skips disabled rows, opens a submenu and commits the highlighted profile", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(menu(1))
			const move = HtmlLocator.role("menuitem", { name: "Move to Profile" })
			yield* play.expect(move).toHaveAttribute("aria-expanded", "false")
			yield* play.press("ArrowDown")
			yield* play.press("ArrowRight")
			yield* play.expect(move).toHaveAttribute("aria-expanded", "true")
			yield* play
				.expect(HtmlLocator.role("menuitemradio", { name: "Personal" }))
				.toHaveAttribute("aria-checked", "true")
			yield* play.press("ArrowDown")
			yield* play.press("Enter")
			expect(shell.sent).toEqual([{ _tag: "ChooseMenuItem", menu: 1, item: 3 }])
		}),
	))

it("discards the open submenu when a different menu replaces it", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(menu(7))
			yield* play.click(HtmlLocator.role("menuitem", { name: "Move to Profile" }))
			const work = HtmlLocator.role("menuitemradio", { name: "Work" })
			yield* play.expect(work).toExist()
			yield* shell.state(menu(8))
			yield* play.expect(work).toBeAbsent()
			yield* play.press("Escape")
			expect(shell.sent).toEqual([{ _tag: "DismissMenu", menu: 8 }])
		}),
	))

const peek = (title: string): BrowserState => ({
	...testBrowser,
	overlay: { _tag: "Peek" },
	peek: {
		title,
		url: "https://example.org/" + title,
		loading: false,
		frame: { x: 150, y: 40, width: 700, height: 620 },
	},
})

it("keeps a replacement Peek open past the old exit and promotes it to a tab", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(peek("First"))
			yield* play.press("Escape")
			yield* shell.state(testBrowser)
			yield* TestHost.settle
			yield* shell.state(peek("Second"))
			yield* TestHost.settle
			yield* TestClock.adjust(PEEK_EXIT_MS)
			yield* play.expect(HtmlLocator.role("dialog", { name: "First" })).toBeAbsent()
			yield* play.expect(HtmlLocator.role("dialog", { name: "Second" })).toExist()
			yield* play.click(button("Open in Tab"))
			expect(shell.sent).toEqual([{ _tag: "CloseOverlay" }, { _tag: "OpenPeekInTab" }])
		}),
	))

const request: BrowserState = {
	...testBrowser,
	overlay: { _tag: "PermissionPrompt" },
	prompt: {
		id: PromptId.make("mic"),
		origin: "https://call.example",
		embedder: "https://app.example",
		permissions: ["Microphone"],
		link: null,
	},
}

it.each(["Allow", "Block"] as const)("enables %s only after the permission delay", (answer) =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(request)
			yield* TestHost.settle
			yield* TestClock.adjust(499)
			yield* play.expect(button(answer)).toHaveAttribute("disabled")
			yield* TestClock.adjust(1)
			yield* play.click(button(answer))
			expect(shell.sent).toEqual([{ _tag: "AnswerPermissionPrompt", id: "mic", answer }])
		}),
	),
)

it("asks before a public sign-in page reaches a command line tool on the computer", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state({
				...testBrowser,
				overlay: { _tag: "PermissionPrompt" },
				prompt: {
					id: PromptId.make("cli"),
					origin: "https://signin.aws.amazon.com",
					embedder: null,
					permissions: ["LocalNetwork"],
					link: null,
				},
			})
			yield* TestHost.settle
			yield* play
				.expect(Locator.text("wants to connect to apps and devices on your computer and network"))
				.toExist()
			yield* TestClock.adjust(500)
			yield* play.click(button("Allow"))
			expect(shell.sent).toEqual([{ _tag: "AnswerPermissionPrompt", id: "cli", answer: "Allow" }])
		}),
	))

it("dismisses a permission prompt before it arms and ignores its delayed timer", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(request)
			yield* play.press("Escape")
			yield* shell.state(testBrowser)
			yield* TestHost.settle
			yield* TestClock.adjust(500)
			yield* play.expect(button("Allow")).toBeAbsent()
			expect(shell.sent.filter((c) => c._tag === "AnswerPermissionPrompt")).toEqual([
				{ _tag: "AnswerPermissionPrompt", id: "mic", answer: "Dismiss" },
			])
		}),
	))

it("gives Escape to the menu over Downloads and keeps the bucket open through menu exit", () =>
	runPlay(
		Effect.gen(function* () {
			const { shell, play } = yield* mountOverlay
			const bucket: BrowserState = {
				...testBrowser,
				overlay: { _tag: "Downloads", expanded: true, anchor: null },
			}
			yield* shell.state({ ...bucket, menu: menu(9).menu })
			yield* play.press("Escape")
			yield* shell.state(bucket)
			yield* TestHost.settle
			yield* TestClock.adjust(MENU_EXIT_MS)
			yield* play.expect(HtmlLocator.role("dialog", { name: "Downloads" })).toExist()
			expect(shell.sent).toEqual([{ _tag: "DismissMenu", menu: 9 }])
			yield* play.press("Escape")
			expect(shell.sent.at(-1)).toEqual({ _tag: "CloseOverlay" })
		}),
	))
