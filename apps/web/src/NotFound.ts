/**
 * The pages an address the site has nothing for gets, with a 404 (`not_found_handling` in `wrangler.jsonc`):
 * the nav, a word on what happened and the pages a reader was most likely after. Before them, such an
 * address answered with an empty body, which a browser shows as a blank page.
 *
 * Cloudflare serves the `404.html` nearest the address. `NotFound` is the site's, and `MissingNotes` is the
 * one under `releases/`: Bark's What's new opens `releases/<version>`, and a release is out before the site
 * that lists it is deployed again, so a version's notes can be missing here while they are on GitHub.
 *
 * Both are static: `scripts/prerender.ts` renders them with no script. Each is served at whatever address was
 * asked for, so the template sets the base URL to the site's root.
 */
import { Head } from "@effect/ui"
import { Html, HtmlHead } from "@effect/ui/html"
import { Schema } from "effect"
import { PRIVACY_PATH, RELEASES_PATH, RELEASES_URL } from "./release.ts"
import { Footer, HOME_PATH, SiteNav, siteIcons } from "./Site.ts"

const Link = <M>(h: Html.H<M>, href: string, text: string) => h.a.attr("href", href).children(text)

const head = (title: string) => () => [
	Head.title(title),
	HtmlHead.lang("en"),
	HtmlHead.meta({ name: "robots", content: "noindex" }),
	...siteIcons(),
]

/** The page around what it says: its eyebrow, heading and lead, then where to go instead. */
const Missing = <M>(
	h: Html.H<M>,
	eyebrow: string,
	title: string,
	lead: string,
	...instead: ReadonlyArray<string | ReturnType<typeof Link<M>>>
) =>
	h.div
		.class("site")
		.children(
			SiteNav(h),
			h.main.children(
				h.article
					.class("policy wrap")
					.children(
						h.header
							.class("policy-head")
							.children(
								h.p.class("eyebrow").children(eyebrow),
								h.h1(title),
								h.p.class("lead").children(lead),
							),
						h.section.class("policy-section").children(h.p(...instead)),
					),
			),
			Footer(h, HOME_PATH),
		)

const NotFoundDef = Html.component({ name: "NotFound", model: Schema.Struct({}), message: Schema.Never })

export const NotFound = NotFoundDef.make({
	init: () => ({}),
	update: {},
	head: head("Page not found · Bark"),
	view: (h) =>
		Missing(
			h,
			"Not found",
			"There is no page here.",
			"The address may be mistyped, or the page it named has gone.",
			"Bark itself is on ",
			Link(h, HOME_PATH, "the landing page"),
			", what changed in each release in ",
			Link(h, RELEASES_PATH, "the changelog"),
			", and what it keeps and shares in ",
			Link(h, PRIVACY_PATH, "the privacy policy"),
			".",
		),
})

const MissingNotesDef = Html.component({
	name: "MissingNotes",
	model: Schema.Struct({}),
	message: Schema.Never,
})

export const MissingNotes = MissingNotesDef.make({
	init: () => ({}),
	update: {},
	head: head("Release notes not found · Bark"),
	view: (h) =>
		Missing(
			h,
			"Release notes",
			"These notes aren't here yet.",
			"A release reaches this site a little after it is out, and a version that was never released has no notes.",
			"Every release's notes are ",
			Link(h, RELEASES_URL, "on GitHub"),
			" as soon as it is out, and those this site has are in ",
			Link(h, RELEASES_PATH, "the changelog"),
			".",
		),
})
