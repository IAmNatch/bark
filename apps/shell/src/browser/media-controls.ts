/**
 * The media player's buttons, as the sidebar's player and the tab's speaker send them, and Pause All Media:
 * what a tab plays, played, paused, skipped, sought, floated or dismissed through the page's own Media
 * Session where it has one, and on its media in every frame where it has not (`media.ts`).
 */
import type { Page, View } from "@bark/engine"
import { Channel, type MediaAction, type TabId } from "@bark/protocol"
import { Effect, type Fiber, Match } from "effect"
import { live, type OpenTab, thaw } from "../browser-model.ts"
import { pauseMedia, playMedia, togglePictureInPicture } from "../media.ts"
import { isPlaying } from "../now-playing.ts"
import type { CommandHandlers } from "./commands.ts"

export interface MediaControlsOptions {
	readonly tabs: ReadonlyMap<TabId, OpenTab>
	/** The views that play outside any tab: the Little Arcs', then Peek's. */
	readonly looseViews: () => ReadonlyArray<View>
	/** Whether the engine can float a page's video. */
	readonly pictureInPicture: boolean
	/** The tab's video was floated or landed by hand: leaving the tab no longer floats it on its own. */
	readonly pictureInPicturedByHand: (id: TabId) => void
	readonly setMuted: (contents: Page, muted: boolean) => void
	/** Says, in a toast, how many pages Pause All Media paused. */
	readonly paused: (count: number) => void
	readonly runFork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>
	readonly publish: () => void
}

export const makeMediaControls = (options: MediaControlsOptions) => {
	const { tabs, runFork } = options
	/** The tab and its live page, if it has one. */
	const tabPage = (id: TabId) => {
		const open = tabs.get(id)
		const contents = open === undefined ? undefined : live(open)
		return { open, contents }
	}

	/**
	 * One of the media player's buttons, through the handler the page gave its Media Session for it.
	 * Without one, play and pause go both to the preload, for media elements it saw play outside the
	 * document (`new Audio()`), and to the elements in every frame, for media in another site's frame.
	 */
	const control = (id: TabId, action: MediaAction) => {
		const { open, contents } = tabPage(id)
		if (open === undefined || contents === undefined) return
		thaw(contents)
		const media = open.media
		const handled = Match.value(action).pipe(
			Match.when("Play", () => media?.canPlay === true),
			Match.when("Pause", () => media?.canPause === true),
			Match.when("PreviousTrack", () => media?.canPrevious === true),
			Match.when("NextTrack", () => media?.canNext === true),
			Match.exhaustive,
		)
		if (handled) return contents.send(Channel.mediaAction, action)
		Match.value(action).pipe(
			Match.whenOr("Play", "Pause", () => {
				if (media !== null) contents.send(Channel.mediaAction, action)
			}),
			Match.whenOr("PreviousTrack", "NextTrack", () => undefined),
			Match.exhaustive,
		)
		Match.value(action).pipe(
			Match.when("Play", () => void runFork(playMedia(contents, media === null))),
			Match.when("Pause", () => void runFork(pauseMedia(contents))),
			Match.whenOr("PreviousTrack", "NextTrack", () => undefined),
			Match.exhaustive,
		)
	}

	/**
	 * Pause All Media (not in Arc): pauses what plays in every tab Bark has loaded, in every
	 * profile, and in the Little Arcs and Peek, through the page's own pause where it has one and in every
	 * frame of it. It pauses and never plays: nothing resumes later, sleeping tabs are not woken to be
	 * paused, and no tab is selected. The toast counts the pages that had something to pause: a game's Web
	 * Audio has nothing a pause reaches. It shows once every page answered, or `FRAMES_WAIT` passed (`media.ts`),
	 * and, as every toast, not under an overlay such as Peek, whose page is paused all the same.
	 */
	const pauseAll = () => {
		const reported = [...tabs.values()].flatMap((open) => {
			const contents = live(open)
			return contents !== undefined && isPlaying({ audible: contents.isAudible(), media: open.media })
				? [{ contents, media: open.media }]
				: []
		})
		const loose = options
			.looseViews()
			.flatMap(({ page }) =>
				!page.isDestroyed() && page.isAudible() ? [{ contents: page, media: null }] : [],
			)
		void runFork(
			Effect.forEach(
				[...reported, ...loose],
				({ contents, media }) => {
					thaw(contents)
					// Each frame's media first, so what the main frame plays is counted before the page's own
					// pause stops it; then that pause, or its script's, which reaches media out of the document
					// too. A page whose frames never answer (it hangs) paused nothing the toast can count.
					return pauseMedia(contents).pipe(
						Effect.map((inFrames) => inFrames || media?.playing === true),
						Effect.ensuring(Effect.sync(() => contents.send(Channel.mediaAction, "Pause"))),
					)
				},
				{ concurrency: "unbounded" },
			).pipe(Effect.map((paused) => options.paused(paused.filter(Boolean).length))),
		)
	}

	/** The media player's progress bar and skips: through the page's `seekto` handler, or on its media. */
	const seek = (id: TabId, position: number) => {
		const { open, contents } = tabPage(id)
		if (open?.media == null || contents === undefined) return
		thaw(contents)
		const { duration } = open.media
		contents.send(
			Channel.mediaSeek,
			Math.max(0, duration === null ? position : Math.min(position, duration)),
		)
	}

	const commands: CommandHandlers<
		"ToggleTabMuted" | "ControlMedia" | "SeekMedia" | "PictureInPictureMedia" | "DismissMedia"
	> = {
		ToggleTabMuted: ({ id }) => {
			const { contents } = tabPage(id)
			if (contents !== undefined) options.setMuted(contents, !contents.isMuted())
		},
		ControlMedia: ({ id, action }) => control(id, action),
		SeekMedia: ({ id, position }) => seek(id, position),
		// The media player's Picture in Picture button, for a tab off screen: floats its video, or puts it back.
		PictureInPictureMedia: ({ id }) => {
			const { contents } = tabPage(id)
			if (!options.pictureInPicture || contents === undefined) return
			thaw(contents)
			options.pictureInPicturedByHand(id)
			void runFork(togglePictureInPicture(contents))
		},
		// The media player's close button: pauses what the tab plays and forgets it was heard, so the player
		// goes until the page makes sound again.
		DismissMedia: ({ id }) => {
			const open = tabs.get(id)
			if (open === undefined) return
			control(id, "Pause")
			open.heardAt = null
			options.publish()
		},
	}

	return { pauseAll, seek, commands }
}
