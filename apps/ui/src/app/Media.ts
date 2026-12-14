/**
 * The media players at the sidebar's foot (`App.ts`), as Arc's: one card for each tab off screen that is
 * playing, stacked, with its artwork and controls.
 */
import { web, webStyle } from "../presentation.ts"
import { type NowPlaying } from "@bark/protocol"
import { type Glyph, Icon } from "../Icon.ts"
import { AppMessage, type H } from "./def.ts"

/** `transport` skips tracks, `primary` plays and pauses, `sound` mutes: each has its place in the row. */
const MediaButton = (
	h: H,
	glyph: Glyph,
	label: string,
	message: AppMessage,
	role: "transport" | "primary" | "sound" = "transport",
) =>
	h.button
		.class("media-button", role)
		.attrs({ "aria-label": label, title: label })
		.on("click", message)
		.children(Icon(h, glyph))

/** Three bars that bounce on the artwork's corner while the tab plays. */
const MediaBars = (h: H) => h.span.class("media-bars").attr("aria-hidden", "true").children(h.i, h.i, h.i)

/**
 * The player's picture. The session's artwork fills the tile. Under it is the tab's icon at its own size,
 * on a blur of itself: an icon is a few pixels across and stretched over the tile it would smear, so it is
 * what shows for a page with no artwork, and for one whose artwork does not load. The web paints the blur
 * and the artwork from the tile's own style; a host without CSS is given each as a picture.
 */
const MediaArtwork = (h: H, media: NowPlaying) =>
	h.span
		.class("media-artwork")
		.children(
			webStyle(h.span.class("media-tile"), (paint) =>
				paint.artwork(media.artwork, media.favicon),
			).children(
				!web &&
					media.favicon !== null &&
					h.img.class("media-haze").attrs({ src: media.favicon, alt: "", draggable: "false" }),
				media.favicon === null
					? Icon(h, "sound")
					: h.img.class("media-icon").attrs({ src: media.favicon, alt: "", draggable: "false" }),
				!web &&
					media.artwork !== null &&
					h.img.class("media-art").attrs({ src: media.artwork, alt: "", draggable: "false" }),
			),
			media.playing && MediaBars(h),
		)

/**
 * One media player, as Arc's: what a tab off screen is playing, with its artwork, title and site, and its
 * controls: the track buttons together under the card's middle, mute at its edge. Clicking the artwork or
 * the title goes to the tab; the close button, shown on hover, pauses it and hides the player. `depth` is
 * its place in the stack, 0 in front.
 */
const MediaPlayer = (h: H, media: NowPlaying, depth: number) => {
	const id = media.tabId
	const byline = media.artist === "" ? media.site : `${media.artist} · ${media.site}`
	return webStyle(
		h.div.key(media.tabId).class("media-player", media.playing && "playing", depth > 0 && "behind"),
		(paint) => paint.depth(depth),
	)
		.attrs({ role: "group", "aria-label": media.title })
		.children(
			h.button
				.class("media-close")
				.attrs({ "aria-label": "Close Player", title: "Close Player" })
				.on("click", AppMessage.ClickedMediaClose({ id }))
				.children(Icon(h, "close")),
			h.button
				.class("media-open")
				.attr("title", `Go to ${media.title}`)
				.on("click", AppMessage.ClickedMediaPlayer({ id }))
				.children(
					MediaArtwork(h, media),
					h.span
						.class("media-text")
						.children(
							h.span.class("media-title").children(media.title),
							h.span.class("media-byline").children(byline),
						),
				),
			h.div
				.class("media-controls")
				.children(
					MediaButton(
						h,
						"previous",
						"Previous Track",
						AppMessage.ClickedMediaPrevious({ id }),
					).disabled(!media.canPrevious),
					media.playing
						? MediaButton(
								h,
								"pause-solid",
								"Pause",
								AppMessage.ClickedMediaPause({ id }),
								"primary",
							)
						: MediaButton(
								h,
								"play-solid",
								"Play",
								AppMessage.ClickedMediaPlay({ id }),
								"primary",
							),
					MediaButton(h, "next", "Next Track", AppMessage.ClickedMediaNext({ id })).disabled(
						!media.canNext,
					),
					MediaButton(
						h,
						media.muted ? "muted" : "sound",
						media.muted ? "Unmute" : "Mute",
						AppMessage.ClickedMediaSound({ id }),
						"sound",
					),
				),
		)
}

/**
 * The media players at the sidebar's foot: one card per tab off screen with media, the front one on top
 * and the rest peeking out above it. Pointed at or focused, the stack fans out over the tabs so each can
 * be played, paused or gone to.
 */
export const MediaStack = (h: H, players: ReadonlyArray<NowPlaying>) =>
	webStyle(h.div.class("media-stack", players.length > 1 && "stacked"), (paint) =>
		paint.count(players.length),
	)
		.attrs({
			role: "group",
			"aria-label": players.length > 1 ? `Now Playing, ${players.length} tabs` : "Now Playing",
		})
		.children(players.map((media, depth) => MediaPlayer(h, media, depth)))
