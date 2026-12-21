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
import type { Site } from "./shell.ts"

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
