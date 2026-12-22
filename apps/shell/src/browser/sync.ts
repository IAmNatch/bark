/**
 * Sync as the browser has it: the controller (`sync/controller.ts`) over the browser's profiles, tabs,
 * themes and settings, what another device's changes do here once they are planned, the status Settings
 * shows, the requests Settings sends, and a sync every minute.
 */
import type { Page, PageMessage } from "@bark/engine"
import type { LayoutPrefs } from "@bark/browser-state/layout-prefs"
import { type ProfileId, SyncRequest, type SyncStatus, type ThemeId } from "@bark/protocol"
import { Effect, type Fiber, Option, Schedule, Schema } from "effect"
import type { OpenTab, Profile } from "../browser-model.ts"
import type { ProfileMeta } from "../profiles.ts"
import { makeSync } from "../sync/controller.ts"
import { applySidebar, type Model, withLocalTexture } from "../sync/model.ts"
import { addThemes, normalize, type SavedThemes } from "../themes.ts"

const decodeSync = Schema.decodeUnknownOption(SyncRequest)

export interface BrowserSyncOptions {
	readonly root: string
	/** Which of the files sync checks against came back whole at launch (`sync/controller.ts`). */
	readonly restored: Parameters<typeof makeSync>[0]["restored"]
	readonly tearingDown: () => boolean
	readonly model: () => Model
	readonly profileOf: (id: ProfileId) => Profile | undefined
	readonly tabs: Model["tabs"]
	/** Pins `url` in `owner`'s sidebar, as another device pinned it. */
	readonly pin: (owner: Profile, url: string) => OpenTab
	/** Starts a profile another device made. */
	readonly addProfile: (meta: ProfileMeta) => Effect.Effect<void>
	readonly themes: {
		readonly current: () => SavedThemes
		readonly replace: (next: SavedThemes) => void
	}
	/** The theme of the profile on screen, which stays chosen as the synced themes come in. */
	readonly activeThemeId: () => ThemeId
	readonly setAddressBar: (addressBar: NonNullable<LayoutPrefs["addressBar"]>) => void
	readonly setConfirmQuit: (confirmQuit: boolean) => void
	/** Writes what sync is about to record as synced, so a crash after it loses nothing. */
	readonly persist: Effect.Effect<boolean>
	readonly settingsOpen: () => boolean
	/** The overlay's view, the one page that may ask for a sync. */
	readonly overlayPage: () => Page
	readonly runFork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>
	readonly publish: () => void
}

/**
 * Sync's status, which the browser's state shows from the first publish, and `start`, which begins syncing
 * once the browser has restored what sync compares (until then, Settings shows no status). `isPrivate` is
 * whether the profile on screen is private: sync neither runs for it nor shows it.
 */
export const makeBrowserSync = (isPrivate: () => boolean) => {
	let status: SyncStatus | undefined

	const start = Effect.fn("Browser.startSync")(function* (options: BrowserSyncOptions) {
		const { profileOf, tabs, themes, publish } = options

		const sync = yield* makeSync({
			root: options.root,
			restored: options.restored,
			available: () => !isPrivate() && !options.tearingDown(),
			model: options.model,
			addProfile: options.addProfile,
			apply: ({ metas, themes: custom, sidebars, prefs: settings }) => {
				for (const meta of metas) {
					const owner = profileOf(meta.id)
					if (!owner || owner.private) continue
					owner.name = meta.name
					owner.icon = meta.icon
					owner.themeId = meta.themeId
					applySidebar(owner, tabs, sidebars.get(meta.id), (url) => options.pin(owner, url))
				}
				const local = themes.current().themes
				const retained = new Set(custom.map((theme) => theme.id))
				themes.replace(
					normalize(
						addThemes(
							{
								themeId: options.activeThemeId(),
								themes: local.filter((theme) => retained.has(theme.id)),
							},
							custom.map((theme) =>
								withLocalTexture(
									theme,
									local.find((each) => each.id === theme.id),
								),
							),
						),
					),
				)
				if (settings.addressBar !== undefined) options.setAddressBar(settings.addressBar)
				if (settings.confirmQuit !== undefined) options.setConfirmQuit(settings.confirmQuit)
				// A profile's name, icon and theme are plain fields, which no cell publishes.
				publish()
			},
			persist: () => options.persist,
			publish: (next) => {
				status = next
				if (options.settingsOpen()) publish()
			},
		})

		yield* sync({ _tag: "Now" }).pipe(Effect.repeat(Schedule.spaced("1 minute")), Effect.forkScoped)

		/** A request from Settings, open in the overlay's view of a profile that is not private. */
		return ({ page, fromUiDocument, fromMainFrame, payload }: PageMessage) => {
			if (page !== options.overlayPage() || !fromUiDocument || !fromMainFrame || isPrivate()) return
			if (!options.settingsOpen()) return
			const request = decodeSync(payload)
			if (Option.isSome(request)) options.runFork(sync(request.value))
		}
	})

	return {
		/** What Settings shows of sync; nothing for a private profile. */
		status: () => (isPrivate() ? undefined : status),
		start,
	}
}
