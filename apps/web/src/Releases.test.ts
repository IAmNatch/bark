import { HtmlServer } from "@effect/ui/html"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Page } from "./Page.ts"
import { releasePage } from "./Releases.ts"
import archive from "./releases.json" with { type: "json" }

it("links the homepage to the archive and the latest published stable version", async () => {
	const home = await Effect.runPromise(HtmlServer.renderToHtml(Page, {}, { static: true }))
	const index = await Effect.runPromise(HtmlServer.renderToHtml(releasePage(), {}, { static: true }))
	const stable = archive.releases.find((item) => !item.beta)!
	expect(home.html).toContain(`href="releases/${stable.version}"`)
	expect(home.html).toContain('href="releases"')
	expect(index.html).toContain(`href="releases/${stable.version}">Read release notes`)
	for (const release of archive.releases) {
		expect(index.html).toContain(`href="releases/${release.version}"`)
	}
})

it("keeps the release, its downloads and the adjacent versions together", async () => {
	const [newer, release, older] = archive.releases
	const detail = await Effect.runPromise(
		HtmlServer.renderToHtml(releasePage(release!), {}, { static: true }),
	)
	expect(detail.head).toContain(`href="https://barkbrowser.com/releases/${release!.version}"`)
	expect(detail.html).toContain(`<h1>Bark ${release!.version}</h1>`)
	expect(detail.html).toContain(
		`href="https://github.com/Makisuo/bark-releases/releases/tag/v${release!.version}"`,
	)
	for (const item of [newer!, older!]) expect(detail.html).toContain(`href="releases/${item.version}"`)
})

it("renders Markdown lists and emphasis without executing embedded HTML or script links", async () => {
	const release = {
		...archive.releases[0]!,
		notes: "## Changes\n\n- **Fixed** a bug in `Peek`.\n- [Bad](javascript:alert(1))\n\n<script>alert(1)</script>",
	}
	const detail = await Effect.runPromise(
		HtmlServer.renderToHtml(releasePage(release), {}, { static: true }),
	)
	expect(detail.html).toContain(
		"<h2>Changes</h2><ul><li><strong>Fixed</strong> a bug in <code>Peek</code>.",
	)
	expect(detail.html).not.toContain("<script>")
	expect(detail.html).not.toContain("javascript:")
})
