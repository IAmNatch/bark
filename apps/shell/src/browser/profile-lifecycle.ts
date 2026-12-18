/**
 * Profiles coming and going: a new one (after the others, in the next theme), the Private one (⇧⌘N, one at
 * most, sealed on disk), a profile retired (its tabs, Peek, Little Arcs and windows going with it, its
 * session cleared), the Private one closed, one deleted after asking, renamed or given another icon, and
 * each profile's own menu. Making a profile and its session is the browser's (`makeProfile`); this only
 * says when.
 */
import { MenuItem } from "@bark/engine/desktop"
import {
	DEFAULT_PROFILE_ID,
	nextProfileIcon,
	nextProfileName,
	nextProfileTheme,
	Overlay,
	ProfileId,
	type ProfileIcon,
} from "@bark/protocol"
import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { Effect, Exit, type Fiber, Scope, Semaphore } from "effect"
import { NOTHING_SAVED, privateExtensionsRoot, type Profile, type SavedProfile } from "../browser-model.ts"
import { privateProfileId, privateProfileMeta } from "../private.ts"
import { profileDir, type ProfileMeta } from "../profiles.ts"
import { Storage } from "../storage.ts"

/** The longest name a profile can have: past it the bottom bar's tooltips and menus get unwieldy. */
const PROFILE_NAME_MAX = 40

/** A profile made, and what finishes starting it, which runs in its own scope. */
interface Started {
	readonly owner: Profile
	readonly ready: Effect.Effect<void>
}

export interface ProfileLifecycleOptions {
	/** Every profile, the Private one last. */
	readonly profiles: Array<Profile>
	/** The profile on screen. */
	readonly current: () => Profile
	/** The profile on screen, or while that is the Private one, the one shown before it. */
	readonly publicProfile: () => Profile
	readonly userData: string
	/** Makes the profile's directory, reads what it saved there, and starts it. */
	readonly start: (meta: ProfileMeta) => Effect.Effect<Started>
	/** Makes a profile from what it saved. */
	readonly make: (meta: ProfileMeta, saved: SavedProfile, isPrivate: boolean) => Effect.Effect<Started>
	readonly runFork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>
	readonly tearingDown: () => boolean
	/** Puts the profile on screen. */
	readonly select: (owner: Profile) => void
	/** Opens the palette for a new tab, as a new profile shows. */
	readonly openPalette: () => void
	readonly overlay: () => Overlay | null
	readonly openOverlay: (next: Overlay) => void
	readonly closeOverlay: () => void
	/** Closes the profile's tabs, Peek, side panel, Little Arcs and windows. */
	readonly leave: (target: Profile, reopenable: boolean) => void
	readonly saveProfiles: () => void
	readonly publish: () => void
	/** The Private profile's downloads and blocking counts are forgotten as it closes. */
	readonly forgetPrivate: (id: ProfileId) => void
	/** Closes the profile's Archive, as it is deleted. */
	readonly closeArchive: (id: ProfileId) => void
	/** Asks before deleting a profile: whether the person said Delete. */
	readonly confirmDelete: (target: Profile) => Effect.Effect<boolean>
	readonly popupMenu: (label: string, items: ReadonlyArray<MenuItem>, x: number, y: number) => void
	/** Opens the theme editor for the profile on screen. */
	readonly editTheme: () => void
}

export const makeProfileLifecycle = Effect.fn("Browser.makeProfileLifecycle")(function* ({
	profiles,
	current,
	publicProfile,
	userData,
	start,
	make,
	runFork,
	tearingDown,
	select,
	openPalette,
	overlay,
	openOverlay,
	closeOverlay,
	leave,
	saveProfiles,
	publish,
	forgetPrivate,
	closeArchive,
	confirmDelete,
	popupMenu,
	editTheme,
}: ProfileLifecycleOptions) {
	const storage = yield* Storage
	/** One profile is made at a time, so the next one's name, theme and icon follow from it. */
	const starts = yield* Semaphore.make(1)

	const profileOf = (id: ProfileId) => profiles.find((each) => each.id === id)
	/** How many profiles there are but the Private one. */
	const publicCount = () => profiles.filter((each) => !each.private).length
	/** The Private profile while it is open; there is one at most. */
	const privateProfile = () => profiles.find((each) => each.private)

	/** The new profile on screen, with the palette open, unless the window started to close meanwhile. */
	const shown = (owner: Profile) => {
		if (tearingDown()) return
		select(owner)
		openPalette()
	}

	/** A new profile, after the others, in the next theme: on screen at once, with the palette open. */
	const newProfile = () =>
		void runFork(
			Effect.suspend(() =>
				start({
					id: ProfileId.make(randomUUID()),
					name: nextProfileName(profiles.map((each) => each.name)),
					themeId: nextProfileTheme(profiles.map((each) => each.themeId)),
					icon: nextProfileIcon(profiles.map((each) => each.icon)),
				}),
			).pipe(
				Effect.map(({ owner, ready }) => {
					runFork(ready.pipe(Effect.forkIn(owner.scope)))
					// The window may have started to close while the profile's files were read.
					shown(owner)
				}),
				starts.withPermit,
			),
		)

	/**
	 * ⇧⌘N: the Private profile, after the others, on screen with the palette open; the one open already when
	 * there is one. Its directory is sealed before it starts, so nothing can be written there.
	 */
	const newPrivateProfile = () => {
		const open = privateProfile()
		if (open !== undefined) return select(open)
		void runFork(
			Effect.suspend(() => {
				// Another ⇧⌘N may have made it while this waited its turn.
				const made = privateProfile()
				if (made !== undefined) return Effect.succeed(made)
				const meta = privateProfileMeta(privateProfileId(randomUUID().slice(0, 8)))
				storage.seal(profileDir(userData, meta.id))
				return make(meta, NOTHING_SAVED, true).pipe(
					Effect.map(({ owner, ready }) => {
						runFork(ready.pipe(Effect.forkIn(owner.scope)))
						return owner
					}),
				)
			}).pipe(Effect.map(shown), starts.withPermit),
		)
	}

	/**
	 * Takes the profile out of the browser, putting `next` on screen in its place when it is the one on
	 * screen. Its tabs close, `reopenable` as `close` has it, and its Peek and Little Arcs go too: moved into
	 * the window later, they would bring it back. Its session's cookies, storage and cache are cleared, and
	 * its scope closes: Electron keeps the session itself for as long as the app runs, but nothing of the
	 * browser's listens to it any more.
	 */
	const retire = Effect.fn("Browser.retireProfile")(function* (
		target: Profile,
		next: Profile | undefined,
		reopenable: boolean,
	) {
		const editing = overlay()
		if (Overlay.guards.EditProfile(editing) && editing.id === target.id) closeOverlay()
		if (target === current() && next !== undefined) select(next)
		leave(target, reopenable)
		const at = profiles.indexOf(target)
		if (at >= 0) profiles.splice(at, 1)
		saveProfiles()
		publish()
		yield* target.session
			.clearData()
			.pipe(Effect.catch((error) => Effect.logWarning("Could not clear a profile's data", error)))
		yield* target.session.clearCache.pipe(
			Effect.catch((error) => Effect.logWarning("Could not clear a profile's cache", error)),
		)
		if (target.private)
			for (const { id } of target.session.extensions.list()) target.session.extensions.uninstall(id)
		yield* Scope.close(target.scope, Exit.void)
	})

	/**
	 * Closes the Private profile without asking: its tabs, Peek and Little Arcs close, its downloads leave
	 * the list, and its session's cookies, storage and cache are cleared, though they were only in memory.
	 * The profile shown before it comes back on screen.
	 */
	const closePrivateProfile = Effect.fn("Browser.closePrivateProfile")(function* () {
		yield* starts.withPermit(
			Effect.gen(function* () {
				const target = privateProfile()
				if (target === undefined || tearingDown()) return
				forgetPrivate(target.id)
				// What it did is not the user's to bring back with ⇧⌘T.
				yield* retire(target, publicProfile(), false)
				yield* storage.removeDirectory(join(privateExtensionsRoot(userData), target.id))
			}),
		)
	})

	/**
	 * Deletes the profile after asking: its tabs close, and its cookies, history and extensions are gone from
	 * disk. The default profile, whose files are the browser's own, stays, and so does the last profile but
	 * the Private one.
	 */
	const deleteProfile = Effect.fn("Browser.deleteProfile")(function* (target: Profile) {
		if (target.private) return yield* closePrivateProfile()
		if (target.id === DEFAULT_PROFILE_ID || publicCount() <= 1) return
		const confirmed = yield* confirmDelete(target)
		if (!confirmed) return
		yield* starts.withPermit(
			Effect.gen(function* () {
				if (tearingDown() || publicCount() <= 1) return
				const at = profiles.indexOf(target)
				if (at < 0) return
				closeArchive(target.id)
				yield* retire(target, profiles[at - 1] ?? profiles[at + 1], true)
				yield* storage.removeDirectory(target.dir)
			}),
		)
	})

	/** Opens the profile's name and icon editor over its icon at `x`, `y` in the bottom bar. */
	const edit = (id: ProfileId, x: number, y: number) => {
		// The Private profile is always called Private, with its own icon.
		if (profileOf(id)?.private !== false) return
		openOverlay(Overlay.cases.EditProfile.make({ id, anchor: { x, y, width: 0, height: 0 } }))
	}

	/** Changes a profile that is not the Private one, which keeps its name and icon. */
	const change = (id: ProfileId, apply: (target: Profile) => boolean) => {
		const target = profileOf(id)
		if (target === undefined || target.private || !apply(target)) return
		saveProfiles()
		publish()
	}

	return {
		starts,
		publicCount,
		privateProfile,
		newProfile,
		newPrivateProfile,
		closePrivateProfile,
		deleteProfile,
		edit,
		rename: (id: ProfileId, name: string) =>
			change(id, (target) => {
				const trimmed = name.trim().slice(0, PROFILE_NAME_MAX)
				if (trimmed === "" || trimmed === target.name) return false
				target.name = trimmed
				return true
			}),
		setIcon: (id: ProfileId, icon: ProfileIcon) =>
			change(id, (target) => {
				target.icon = icon
				return true
			}),
		/** A profile's own menu, from a right click on its icon: its icon and theme, and deleting it. */
		menu: (id: ProfileId, x: number, y: number) => {
			const target = profileOf(id)
			if (target === undefined) return
			if (target.private)
				return popupMenu(
					"Profile",
					[
						MenuItem.Header({ label: target.name }),
						MenuItem.Separator(),
						MenuItem.Action({
							label: "Close Private Profile",
							run: () => void runFork(closePrivateProfile()),
						}),
					],
					x,
					y,
				)
			popupMenu(
				"Profile",
				[
					MenuItem.Header({ label: target.name }),
					MenuItem.Separator(),
					MenuItem.Action({ label: "Edit Name and Icon…", run: () => edit(id, x, y) }),
					MenuItem.Separator(),
					MenuItem.Action({
						label: "Edit Theme…",
						run: () => {
							select(target)
							editTheme()
						},
					}),
					MenuItem.Separator(),
					MenuItem.Action({
						label: "Delete Profile…",
						enabled: target.id !== DEFAULT_PROFILE_ID && publicCount() > 1,
						run: () => void runFork(deleteProfile(target)),
					}),
				],
				x,
				y,
			)
		},
	}
})
