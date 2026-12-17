/**
 * What the model fuzzer does to the browser: one step of a person's, a page's or the host's, in terms the
 * memory engines and the UI's Play can carry out. A sequence of them is generated and shrunk by Effect's
 * `Arbitrary`, so each step is plain data that prints as a repro (`model.ts` runs them).
 *
 * Indices pick among what is there when the step runs (the tabs on screen, the buttons in a document) and
 * wrap around, so every sequence is valid and shrinking never makes a step point at nothing.
 */
import { ActionId } from "@bark/protocol"
import { Arbitrary, Schema } from "effect"

/** The sites pages go to. `www.netflix.com` opens in WebKit by its rule; the rest in Chromium. */
const HOSTS = ["example.org", "docs.example", "www.netflix.com", "accounts.example"] as const
export type Host = (typeof HOSTS)[number]

const Host = Schema.Literals(HOSTS)
const Index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 }))
/** Wider than `Index`: a document holds many more controls than the sidebar holds tabs. */
const Pick = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 63 }))
const Zone = Schema.Literals(["Today", "Pinned", "Favorite"])
const Engine = Schema.Literals(["Chromium", "WebKit"])
const CookieName = Schema.Literals(["sid", "pref"])
const CookieValue = Schema.Literals(["one", "two"])
/** A box a click measured: a real button's, or the empty one a host sends for a part that is no anchor. */
const Anchor = Schema.Literals(["Button", "Empty", "Corner"])
/** The UI's two documents: the window's (sidebar, toolbar) and the overlay's (palette, menus, Settings). */
const Doc = Schema.Literals(["App", "Overlay"])

/**
 * Text a person types or a page names itself: the plain cases first, so a failure shrinks to them, then
 * what breaks parsers and layouts (blank, very long, scripts, other scripts and directions, a lone
 * surrogate, markup, addresses of every shape).
 */
export const WEIRD_TEXT = [
	"",
	"exa",
	"net",
	"docs.example",
	" ",
	"   \t ",
	"a".repeat(600),
	"https://",
	"http://localhost:3000/path?q=1#frag",
	"javascript:alert(1)",
	"data:text/html,<b>hi</b>",
	"file:///etc/hosts",
	"about:blank",
	"chrome://settings",
	"bark-ui://app/index.html",
	"192.168.0.1",
	"[::1]:8080",
	"münchen.de",
	"日本語のページ",
	"مرحبا بالعالم",
	"👩‍👩‍👧‍👦🏳️‍🌈",
	"\u0000\u0007\u001b[31m",
	"\ud800",
	"<img src=x onerror=alert(1)>",
	"%%%%%E0%A4%A",
	"?",
	"@",
	"/",
	"..",
	"a b c d e f g h i j k l m n o p",
	"\n\nnew\nlines\n",
	"‮reversed",
] as const
const WeirdText = Schema.Literals(WEIRD_TEXT)

/** The window's shortcuts, as AppKit hands them to the shell (`Shortcut`). */
const SHORTCUTS = [
	"⌘1",
	"⌘2",
	"⌘9",
	"⌃⇥",
	"⌃⇧⇥",
	"⌘D",
	"⌘W",
	"⇧⌘T",
	"⌘T",
	"⌘L",
	"⌘F",
	"⌘S",
	"⇧⌘N",
	"⌥⌘N",
	"⌘[",
	"⌘]",
	"⌘R",
	"⌘G",
	"⇧⌘G",
	"⌘+",
	"⌘-",
	"⌘0",
	"⌘,",
	"⌃`",
	"⇧⌘C",
	"⌥⌘C",
	"⌘E",
	"⌃⇧=",
	"⌃⇧-",
	"⌘/",
	"⌘O",
	"⌘M",
	"⌥⌘F",
	"⌥⌘←",
	"⌥⌘→",
	"⇧⌘E",
	"⇧⌘K",
	"⌘Y",
] as const

/**
 * The browser's actions the fuzzer runs as the menu bar, a shortcut or the palette would. Left out: the ones
 * that leave the app (a system dialog, the network, the shell, a restart) and so have no memory stand-in.
 */
const SKIPPED_ACTIONS: ReadonlySet<ActionId> = new Set([
	"Print",
	"OpenDevTools",
	"OpenUiDevTools",
	"InstallCommandLineTool",
	"MakeDefaultBrowser",
	"RestartToUpdate",
	"CheckForUpdates",
	"ImportFromArc",
	"ImportBookmarks",
	"ImportArcThemes",
	"SendFeedback",
	"TakeScreenshot",
	"ViewSource",
	"PlayIntro",
	"ToggleAgentControl",
	"AddExtension",
	"ManageExtensions",
	"ChangeAppIcon",
])
export const FUZZED_ACTIONS = ActionId.literals.filter((id) => !SKIPPED_ACTIONS.has(id))
const FuzzedAction = Schema.Literals(FUZZED_ACTIONS)

/** Keys pressed in a document: navigation in menus, lists and fields, and the ones that commit or cancel. */
const UI_KEYS = [
	"ArrowDown",
	"ArrowUp",
	"Enter",
	"Escape",
	"Tab",
	"ArrowLeft",
	"ArrowRight",
	"Home",
	"End",
	"PageDown",
	"PageUp",
	" ",
	"Backspace",
	"Delete",
	"a",
	"1",
] as const

/** What a page tells the shell about itself on its own: titles, icons, failures, prompts, sound, a download. */
const PAGE_EVENTS = [
	"Title",
	"Favicon",
	"Failed",
	"Unresponsive",
	"Responsive",
	"AudioOn",
	"AudioOff",
	"InPage",
	"Close",
	"Permission",
	"SignIn",
	"Certificate",
	"External",
	"Download",
	"Focus",
	"Pressed",
] as const

/** Commands the sidebar and a tab's menu send about one tab. */
const TAB_COMMANDS = ["RemoveTab", "GoToPinnedPage", "ReloadTab", "EditTabName", "DuplicateTab"] as const

export const Action = Schema.TaggedUnion({
	/** A tab opened by the shell (an agent, a link from another app), in front or behind. */
	OpenTab: { host: Host, zone: Zone, activate: Schema.Boolean },
	/** The sidebar's close button on a tab. */
	CloseTab: { index: Index },
	/** A press on a tab's row. */
	SelectTab: { index: Index },
	/** A drag of a tab to another zone and place. */
	MoveTab: { index: Index, zone: Zone, to: Index },
	/** The tab's page goes to another site, as a link or the address field sends it. */
	Navigate: { index: Index, host: Host },
	/** The address the person typed into the tab's address field, whatever it is. */
	NavigateTyped: { index: Index, input: WeirdText },
	Shortcut: { key: Schema.Literals(SHORTCUTS) },
	/** Back or Forward. */
	History: { back: Schema.Boolean },
	/** The palette, from the sidebar's New Tab or ⌘T. */
	OpenPalette: {},
	/** Text typed in the palette's field. */
	Type: { text: WeirdText },
	/** Enter, in the palette's field or wherever the keyboard is. */
	Enter: {},
	/** Escape, where the keyboard is: the overlay's document, or the page when nothing covers it. */
	Escape: {},
	/** Escape pressed in a page: Peek's, or the tab's. */
	PageEscape: {},
	OpenNewMenu: { anchor: Anchor },
	OpenSiteControls: { anchor: Anchor },
	/** The site controls' "…" menu over the popover, or a tab's menu over nothing. */
	OpenMenu: { index: Index, fromSite: Schema.Boolean },
	OpenSettings: {},
	Find: {},
	/** Text typed in the find bar, searched forward or back. */
	FindText: { text: WeirdText, forward: Schema.Boolean },
	/** A link pressed in the tab's page: Peek from a Favorite or Pinned tab, a tab otherwise. */
	PageLink: { host: Host, disposition: Schema.Literals(["ForegroundTab", "BackgroundTab", "NewWindow"]) },
	/** Something the tab's page (or a tab behind it) says on its own. */
	PageEvent: { index: Index, kind: Schema.Literals(PAGE_EVENTS), text: WeirdText },
	/** The page takes the keyboard (a press in it). */
	FocusPage: {},
	/** The window becomes key, or stops being key (another window or app is in front). */
	WindowKey: { active: Schema.Boolean },
	/** The window is resized, down to its smallest (AppKit keeps it at least 720 by 480). */
	Resize: {
		width: Schema.Literals([1280, 900, 720]),
		height: Schema.Literals([800, 600, 480]),
	},
	/** The sidebar's edge dragged, to any width, let go there or dragged past its edge to hide it. */
	DragSidebar: { width: Schema.Literals([260, 0, 120, 400, 700, 5000, -40]), hide: Schema.Boolean },
	FullScreen: { value: Schema.Boolean },
	Minimize: { value: Schema.Boolean },
	/** Bark stops being the active app. */
	Resign: {},
	NewProfile: {},
	SwitchProfile: { index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })) },
	/** The tab's site to the other engine (the site controls' switch), or the tab alone (Open in…). */
	SwitchEngine: { site: Schema.Boolean },
	/** A sign-in (or other cookie) made in an engine's jar, on one site. */
	SetCookie: { engine: Engine, host: Host, name: CookieName, value: CookieValue },
	/** A sign-out: the engine's jar loses the cookie. */
	DeleteCookie: { engine: Engine, host: Host, name: CookieName },
	/** The tab's renderer goes. */
	Crash: {},
	SplitView: {},
	ReopenClosed: {},
	/** Any of the browser's actions, as the menu bar or the palette runs it. */
	RunAction: { id: FuzzedAction },
	/** A command the sidebar or a tab's menu sends about one tab. */
	TabCommand: { index: Index, command: Schema.Literals(TAB_COMMANDS) },
	/** A Favorite or Pinned tab given a name in the sidebar, whatever it is. */
	RenameTab: { index: Index, name: WeirdText },
	/** A press on one of a document's controls, whichever it is: a button, a menu item, an option, a switch. */
	ClickUi: { doc: Doc, pick: Pick },
	/** A key pressed in a document, with or without ⇧ and ⌘. */
	KeyUi: {
		doc: Doc,
		key: Schema.Literals(UI_KEYS),
		shift: Schema.Boolean,
		meta: Schema.Boolean,
	},
	/** The UI's documents are hidden (the window on another Space) or shown, or go offline or online. */
	HostSignal: { signal: Schema.Literals(["Hidden", "Visible", "Offline", "Online"]) },
	/** Time passes: a frame, the cookies' settling moment, or a minute. */
	Wait: { ms: Schema.Literals([50, 1100, 61_000]) },
	/** The Mac sleeps for hours with no timer firing, then wakes. */
	Sleep: { hours: Schema.Literals([1, 13, 30 * 24]) },
})
export type Action = typeof Action.Type

/** Sequences of up to `maxLength` steps, which shrink by dropping steps and simplifying each. */
export const actions = (maxLength: number) =>
	Arbitrary.array(Arbitrary.schema(Action), { minLength: 1, maxLength })

/**
 * When Effect UI's test host runs a render among the scheduler's work (`TestHost.Flush`): a browser renders
 * on its own clock, so the outcome must not depend on it. Queued first, so a failure shrinks to the default.
 */
export const Flush = Schema.Union([
	Schema.Literals(["queued", "first", "last"]),
	Schema.Struct({ seed: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })) }),
])
export type Flush = typeof Flush.Type

/** A run: when renders flush, and the steps. */
export const runs = (maxLength: number) =>
	Arbitrary.all({ flush: Arbitrary.schema(Flush), steps: actions(maxLength) })
export interface Run {
	readonly flush: Flush
	readonly steps: ReadonlyArray<Action>
}

const shown = (value: unknown) => {
	const text = JSON.stringify(value)
	return text.length > 40 ? text.slice(0, 37) + '…"' : text
}

/** One step as a line of a repro. */
export const describe = (action: Action) => {
	const { _tag, ...fields } = action
	const rest = Object.entries(fields)
		.map(([key, value]) => key + "=" + shown(value))
		.join(" ")
	return rest ? _tag + " " + rest : _tag
}
