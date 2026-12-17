/**
 * Sites drawn dark: what each profile has a site set to in its site controls (`SiteDarkMode`), whether a
 * site set to Auto is drawn dark now, each page told of it (`setAutoDarkMode`), and the controls' toggle
 * and Settings' switch for Auto.
 */
import type { Page } from "@bark/engine"
import { boostHostOf, type SiteDarkMode } from "@bark/protocol"
import { Match, Option } from "effect"
import type { Profile } from "../browser-model.ts"
import type { DarkSiteSetting } from "../saved.ts"
import type { CommandHandlers } from "./commands.ts"

export interface SiteDarkModeOptions {
	/** Whether Settings draws sites set to Auto dark in Dark appearance. */
	readonly darkenInDarkAppearance: () => boolean
	/** Turns that on or off; whether it changed. */
	readonly setDarkenInDarkAppearance: (enabled: boolean) => boolean
	/** Whether the system's appearance is Dark. */
	readonly darkAppearance: () => boolean
	readonly active: () => Page | undefined
	/** The profile a page belongs to. */
	readonly ownerOf: (contents: Page) => Profile
	/** Every page open now, with its profile: tabs (split panes among them), Little Arcs and Peek. */
	readonly openPages: () => ReadonlyArray<{ readonly owner: Profile; readonly page: Page }>
	/** Writes `owner`'s sites drawn dark or light. */
	readonly save: (owner: Profile, next: ReadonlyMap<string, DarkSiteSetting>) => void
	readonly publish: () => void
}

export const makeSiteDarkMode = (options: SiteDarkModeOptions) => {
	const { ownerOf } = options

	/** What `owner` has the site of `url` set to in its site controls (`SiteDarkMode`). */
	const settingOf = (owner: Profile, site: string): SiteDarkMode => owner.darkSites.get(site) ?? "Auto"
	/** Whether a site set to Auto is drawn dark now: in Dark appearance, unless Settings turned it off. */
	const autoIsDark = () => options.darkenInDarkAppearance() && options.darkAppearance()

	/** Whether `owner` has the site of `url` drawn dark now: never a page that is no site's. */
	const isDark = (owner: Profile, url: string) => {
		const site = boostHostOf(url)
		if (site === null) return false
		return Match.value(settingOf(owner, site)).pipe(
			Match.when("Dark", () => true),
			Match.when("Light", () => false),
			Match.when("Auto", autoIsDark),
			Match.exhaustive,
		)
	}

	/**
	 * Gives the page `owner`'s sites drawn dark, which it is told of before each load it is sent on (so a
	 * dark site's first frame is dark) and at each commit, and is told again of where it is now.
	 */
	const darken = (owner: Profile, contents: Page) => {
		if (Option.isSome(contents.setAutoDarkMode))
			contents.setAutoDarkMode.value((address) => isDark(owner, address))
	}

	/** Tells every open page again whether it is drawn dark: what Auto draws changed. */
	const darkenAll = () => {
		for (const { owner, page } of options.openPages()) darken(owner, page)
	}

	/**
	 * Whether the page is drawn dark, and what its site is set to, or `null` for both when it cannot be: it
	 * has no site, or its engine cannot.
	 */
	const of = (contents: Page) => {
		const site = boostHostOf(contents.url())
		return Option.isNone(contents.setAutoDarkMode) || site === null
			? { darkMode: null, darkModeSetting: null }
			: {
					darkMode: isDark(ownerOf(contents), contents.url()),
					darkModeSetting: settingOf(ownerOf(contents), site),
				}
	}

	const commands: CommandHandlers<"ToggleSiteDarkMode" | "SetDarkenInDarkAppearance"> = {
		/**
		 * Sets the active tab's site to the next of Auto, the opposite of what Auto draws now, and the other,
		 * in every page of the profile that shows it now. Every other page asks the profile's sites (`darken`)
		 * before each load and as each commits.
		 */
		ToggleSiteDarkMode: () => {
			const contents = options.active()
			const site = contents === undefined ? null : boostHostOf(contents.url())
			if (contents === undefined || Option.isNone(contents.setAutoDarkMode) || site === null) return
			const owner = ownerOf(contents)
			const against: DarkSiteSetting = autoIsDark() ? "Light" : "Dark"
			// Auto, then `against`, then the other one, then Auto again.
			const setting: SiteDarkMode = Match.value(settingOf(owner, site)).pipe(
				Match.when("Auto", () => against),
				Match.when("Dark", () => (against === "Dark" ? "Light" : "Auto")),
				Match.when("Light", () => (against === "Light" ? "Dark" : "Auto")),
				Match.exhaustive,
			)
			const next = new Map(owner.darkSites)
			if (setting === "Auto") next.delete(site)
			else next.set(site, setting)
			owner.darkSites = next
			if (!owner.private) options.save(owner, next)
			for (const each of options.openPages())
				if (each.owner === owner && boostHostOf(each.page.url()) === site) darken(owner, each.page)
			options.publish()
		},
		SetDarkenInDarkAppearance: ({ enabled }) => {
			if (options.setDarkenInDarkAppearance(enabled)) darkenAll()
		},
	}

	return { darken, darkenAll, of, commands }
}
