/**
 * What the model fuzzer does to the browser: one step of a person's, a page's or the host's, in terms the
 * memory engines and the UI's Play can carry out. A sequence of them is generated and shrunk by Effect's
 * `Arbitrary`, so each step is plain data that prints as a repro (`model.ts` runs them).
 *
 * Indices pick among what is there when the step runs (the tabs on screen, say) and wrap around, so every
 * sequence is valid and shrinking never makes a step point at nothing.
 */
import { Arbitrary, Schema } from "effect"

/** The sites pages go to. `www.netflix.com` opens in WebKit by its rule; the rest in Chromium. */
const HOSTS = ["example.org", "docs.example", "www.netflix.com", "accounts.example"] as const
export type Host = (typeof HOSTS)[number]

const Host = Schema.Literals(HOSTS)
const Index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 }))
const Zone = Schema.Literals(["Today", "Pinned", "Favorite"])
const Engine = Schema.Literals(["Chromium", "WebKit"])
const CookieName = Schema.Literals(["sid", "pref"])
const CookieValue = Schema.Literals(["one", "two"])
/** A box a click measured: a real button's, or the empty one a host sends for a part that is no anchor. */
const Anchor = Schema.Literals(["Button", "Empty", "Corner"])

/** The window's shortcuts, as AppKit hands them to the shell (`Shortcut`). */
const SHORTCUTS = ["⌘1", "⌘2", "⌘9", "⌃⇥", "⌃⇧⇥", "⌘D", "⌘W", "⇧⌘T", "⌘T", "⌘L", "⌘F", "⌘S"] as const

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
	Shortcut: { key: Schema.Literals(SHORTCUTS) },
	/** Back or Forward. */
	History: { back: Schema.Boolean },
	/** The palette, from the sidebar's New Tab or ⌘T. */
	OpenPalette: {},
	/** Text typed in the palette's field. */
	Type: { text: Schema.Literals(["exa", "net", "docs.example", ""]) },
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
	/** A link pressed in the tab's page: Peek from a Favorite or Pinned tab, a tab otherwise. */
	PageLink: { host: Host, disposition: Schema.Literals(["ForegroundTab", "BackgroundTab"]) },
	/** The page takes the keyboard (a press in it). */
	FocusPage: {},
	/** The window becomes key, or stops being key (another window or app is in front). */
	WindowKey: { active: Schema.Boolean },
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
	/** Time passes: a frame, the cookies' settling moment, or a minute. */
	Wait: { ms: Schema.Literals([50, 1100, 61_000]) },
})
export type Action = typeof Action.Type

/** Sequences of up to `maxLength` steps, which shrink by dropping steps and simplifying each. */
export const actions = (maxLength: number) =>
	Arbitrary.array(Arbitrary.schema(Action), { minLength: 1, maxLength })

/** One step as a line of a repro. */
export const describe = (action: Action) => {
	const { _tag, ...fields } = action
	const rest = Object.entries(fields)
		.map(([key, value]) => key + "=" + JSON.stringify(value))
		.join(" ")
	return rest ? _tag + " " + rest : _tag
}
