/// <reference types="vite/client" />
import mail from "./icons/gmail.png?inline"
import calendar from "./icons/calendar.png?inline"
import figma from "./icons/figma.png?inline"
import sheets from "./icons/sheets.png?inline"
import journal from "./icons/dayone.png?inline"
import roadmap from "./icons/linear.png?inline"
import github from "./icons/github.png?inline"
import githubLight from "./icons/github-light.png?inline"
import flights from "./icons/flights.png?inline"
import rooms from "./icons/airbnb.png?inline"
import weather from "./icons/weather.png?inline"
import notes from "./icons/notion.png?inline"
import type { Site } from "./catalog.ts"
import { glyph } from "./extensions.ts"

// Rune decodes data URLs directly, without a desktop bark-icon: image resolver.
const icons = {
	mail,
	calendar,
	figma,
	sheets,
	journal,
	roadmap,
	pulls: github,
	flights,
	rooms,
	weather,
	notes,
	history: glyph("#4d837c", "M6 17a10 10 0 1 0 2-7l-3 3m0-7v7h7m4-3v7l4 2"),
	library: glyph("#e46445", "M10 25V7h12v18l-6-4Z"),
	extensions: glyph("#9773d9", "M7 7h6a3 3 0 1 1 6 0h6v6a3 3 0 1 0 0 6v6H7Z"),
	search: glyph("#196b59", "M19 19l7 7M21 14a7 7 0 1 1-14 0 7 7 0 1 1 14 0"),
	radio: glyph("#c94435", "M6 16h1m4-5v10m5-16v22m5-17v12m5-7v2"),
	space: glyph("#252660", "M16 5l3 8 8 3-8 3-3 8-3-8-8-3 8-3Z"),
	dog: glyph("#c7872d", "M12 9H8l-4 9 5-2q0 10 7 10t7-10l5 2-4-9H12M14 18h4l-2 2Z"),
} satisfies Record<Site, string>

export const favicon = (site: Site | undefined, dark: boolean) => {
	if (!site)
		return (
			"data:image/svg+xml," +
			encodeURIComponent(
				`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="${dark ? "#eee" : "#333"}" stroke-width="1.8" stroke-linecap="round"><circle cx="6.5" cy="6.5" r="5"/><path d="m10 10 4.5 4.5"/></svg>`,
			)
		)
	return site === "pulls" && dark ? githubLight : icons[site]
}
