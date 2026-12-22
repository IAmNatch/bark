/**
 * A toast, after Arc's: a pill that rises at the bottom of the page for a moment to say what a shortcut
 * did, such as ⇧⌘C copying the page's URL. The shell says which one (`BrowserState.toast`) and lays the
 * overlay's view just around it (`toastBounds` in `apps/shell/src/layout.ts`), so the page keeps the
 * pointer everywhere else; `.toast` fills that view less the room for its shadow.
 *
 * Gone, it sinks and fades as the find bar does, while the shell keeps its view in place a moment longer.
 * An overlay that takes the view takes the toast with it at once.
 *
 * `Zoomed` is Arc's zoom readout: the page's zoom alone, in the tab's top right corner (`zoomToastBounds`),
 * dropping down rather than rising. Zoomed again while it shows, it keeps its id and only its number changes:
 * its digits turn like an odometer's wheels.
 */
import { BrowserState, type ScreenshotResult, type Toast as ToastState } from "@bark/protocol"
import { Component, Subscription, UiSchema } from "@effect/ui"
import { Match, Schema, Stream } from "effect"
import { barkScreen } from "./tessera/screen.ts"
import type { Glyph } from "./Icon.ts"
import { TOAST_EXIT_MS, WaitForExit, waitForExit } from "./overlay-exit.ts"
import { isMac, shortcutText } from "./keys.ts"
import { ShellBridge } from "./ShellBridge.ts"
import { ToastPill } from "./tessera/extensions.ts"

const ToastMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	CompletedWaitForExit: {},
})

const ToastModel = Schema.Struct({
	browser: Schema.NullOr(BrowserState),
	/** What showed when the toast went, which it keeps showing while it fades. */
	leaving: Schema.NullOr(BrowserState),
})
type ToastModel = typeof ToastModel.Type

const ToastDef = barkScreen({ name: "Toast", model: ToastModel, message: ToastMessage })

export const toastHasCheck = (kind: ToastState["kind"]) =>
	kind !== "PressAgain" &&
	kind !== "WindowFailed" &&
	kind !== "DownloadMissing" &&
	kind !== "ScreenshotFailed" &&
	kind !== "ScreenshotClipboardOnly" &&
	kind !== "ScreenshotFileOnly"

export const screenshotText = {
	CopiedScreenshot: "Copied and Saved Screenshot",
	ScreenshotClipboardOnly: "Copied, but couldn’t save",
	ScreenshotFileOnly: "Saved, but couldn’t copy",
	ScreenshotFailed: "Screenshot failed",
} satisfies Record<ScreenshotResult, string>

/** What Pause All Media says it did. */
const pausedText = (count: number) =>
	count === 0 ? "Nothing Is Playing" : count === 1 ? "Paused 1 Tab" : `Paused ${count} Tabs`

/**
 * What a toast says, and its glyph; a Little Arc's toolbar says the same (`LittleArc.ts`). Keys are written as
 * the platform writes them (`mac`): ⌘W on macOS, Ctrl+W elsewhere.
 */
export const wordsOf = (
	{ kind, zoom, keys, title, count }: ToastState,
	mac = true,
): { readonly glyph: Glyph; readonly text: string } =>
	Match.value(kind).pipe(
		Match.when("OpeningChromium", () => ({ glyph: "expand" as const, text: "Opening in Chromium…" })),
		Match.when("OpeningWebKit", () => ({ glyph: "expand" as const, text: "Opening in WebKit…" })),
		Match.when("CopiedUrl", () => ({ glyph: "link" as const, text: "Copied URL" })),
		Match.when("CopiedMarkdownUrl", () => ({ glyph: "link" as const, text: "Copied URL as Markdown" })),
		Match.when("CopiedCleanUrl", () => ({ glyph: "link" as const, text: "Copied Clean URL" })),
		Match.when("CopiedLinks", () => ({ glyph: "link" as const, text: "Copied Links" })),
		Match.whenOr(
			"CopiedScreenshot",
			"ScreenshotClipboardOnly",
			"ScreenshotFileOnly",
			"ScreenshotFailed",
			(result) => ({
				glyph: "camera" as const,
				text: screenshotText[result],
			}),
		),
		Match.when("ClearedCache", () => ({ glyph: "clear" as const, text: "Cleared Cache" })),
		Match.when("DownloadMissing", () => ({
			glyph: "downloads" as const,
			text: "File was moved or deleted",
		})),
		Match.when("SentFeedback", () => ({ glyph: "chat" as const, text: "Thanks, Feedback Sent" })),
		Match.when("PausedMedia", () => ({ glyph: "pause-solid" as const, text: pausedText(count ?? 0) })),
		Match.when("HidSidebar", () => ({
			glyph: "sidebar" as const,
			// Arc says "You can use ⌘S to easily show and hide your Sidebar!", which overflows the toast. The
			// keys are Toggle Sidebar's as bound (`keys`); with none bound, its menu still has it.
			text:
				keys === undefined
					? "The View menu shows the Sidebar"
					: `${shortcutText(keys, mac)} shows and hides the Sidebar`,
		})),
		Match.when("Zoomed", () => ({ glyph: "zoom" as const, text: `${zoom ?? 100}%` })),
		// A Use Both shortcut the page kept: its next press is Bark's while this shows.
		Match.when("PressAgain", () => ({
			glyph: "key" as const,
			text: `Press ${shortcutText(keys ?? "", mac)} again to ${title ?? ""}`,
		})),
		Match.when("RoutedTab", () => ({
			glyph: "new-tab" as const,
			text: `New Tab Created in ${title ?? ""}`,
		})),
		Match.when("WindowFailed", () => ({
			glyph: "reload" as const,
			text: "Something went wrong. Restart Bark to fix it",
		})),
		Match.exhaustive,
	)

const changedBrowserState = ToastDef.update("ChangedBrowserState", ($, { state }) => {
	const before = $.model.browser?.toast ?? null
	// An overlay over the window takes the view, so the toast goes without its exit.
	if (state.toast === null && state.overlay !== null) return $.evolve({ browser: state, leaving: null })
	if (state.toast === null && before !== null)
		return $.evolve({ browser: state, leaving: $.model.browser }).run(
			waitForExit(TOAST_EXIT_MS, ToastMessage.CompletedWaitForExit()),
		)
	if (state.toast !== null) return $.evolve({ browser: state, leaving: null })
	return $.evolve({ browser: state })
})

const ToastNoDeps = ToastDef.make({
	init: () => ({ browser: null, leaving: null }),
	update: {
		ChangedBrowserState: changedBrowserState,
		CompletedWaitForExit: ($) => $.evolve({ leaving: null }),
	},
	subscriptions: () => [
		Subscription.make(
			"browserState",
			Stream.unwrap(ShellBridge.useSync((bridge) => bridge.states)).pipe(
				Stream.map((state) => ToastMessage.ChangedBrowserState({ state })),
			),
		),
	],
	view: (h, model) => {
		const open = model.browser?.toast != null
		const browser = open ? model.browser : model.leaving
		const toast: ToastState | null = browser?.toast ?? null
		if (browser === null || toast === null) return h.stack
		const { glyph, text } = wordsOf(toast, isMac(browser))
		const zoom = toast.kind === "Zoomed"
		// Zoom says a state and Press Again asks for a key, rather than saying a deed: neither has the check.
		const deed = !zoom && toastHasCheck(toast.kind)
		return h.stack.children(
			h.extension(ToastPill, {
				id: toast.id,
				glyph,
				text,
				zoom: zoom ? (toast.zoom ?? 100) : null,
				deed,
				leaving: !open,
			}),
		)
	},
})

export const Toast = ToastNoDeps.pipe(Component.provide(WaitForExit.layer))
