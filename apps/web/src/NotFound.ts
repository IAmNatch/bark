/**
 * The page any address the site has nothing for gets, with a 404 (`not_found_handling` in `wrangler.jsonc`):
 * the nav, a word on what happened and the pages a reader was most likely after. Before it, such an address
 * answered with an empty body, which a browser shows as a blank page.
 *
 * It is static: `scripts/prerender.ts` renders it into `dist/404.html` with no script. It is served at
 * whatever address was asked for, so the template sets the base URL to the site's root.
 */
import { Head } from "@effect/ui"
import { Html, HtmlHead } from "@effect/ui/html"
import { Schema } from "effect"
import { PRIVACY_PATH, RELEASES_PATH } from "./release.ts"
import { Footer, HOME_PATH, SiteNav, siteIcons } from "./Site.ts"

const TITLE = "Page not found · Bark"

const NotFoundDef = Html.component({ name: "NotFound", model: Schema.Struct({}), message: Schema.Never })

const Link = <M>(h: Html.H<M>, href: string, text: string) => h.a.attr("href", href).children(text)

export const NotFound = NotFoundDef.make({
	init: () => ({}),
	update: {},
	head: () => [
		Head.title(TITLE),
		HtmlHead.lang("en"),
		HtmlHead.meta({ name: "robots", content: "noindex" }),
		...siteIcons(),
	],
	view: (h) =>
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
									h.p.class("eyebrow").children("Not found"),
									h.h1("There is no page here."),
									h.p
										.class("lead")
										.children(
											"The address may be mistyped, or the page it named has gone.",
										),
								),
							h.section
								.class("policy-section")
								.children(
									h.p(
										"Bark itself is on ",
										Link(h, HOME_PATH, "the landing page"),
										", what changed in each release in ",
										Link(h, RELEASES_PATH, "the changelog"),
										", and what it keeps and shares in ",
										Link(h, PRIVACY_PATH, "the privacy policy"),
										".",
									),
								),
						),
				),
				Footer(h, HOME_PATH),
			),
})
