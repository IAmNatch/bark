import type { ExtensionAction, ExtensionPopup, View } from "@bark/engine"
import { Effect, Option, Schema } from "effect"

const Measured = Schema.Struct({ width: Schema.Finite, height: Schema.Finite })
const decodeMeasured = Schema.decodeUnknownOption(Measured)
/** Chrome's bounds for a popup: it is sized to its content, within these. */
export const POPUP_MIN = 25
export const POPUP_MAX = { width: 800, height: 600 }

/** The size the popup's content asks for, measured as it would lay out with nothing to fill. */
const MEASURE = `(() => {
	const root = document.documentElement
	const width = root.style.width
	root.style.width = "fit-content"
	const size = { width: Math.ceil(root.getBoundingClientRect().width), height: Math.ceil(Math.max(root.scrollHeight, document.body?.scrollHeight ?? 0)) }
	root.style.width = width
	return size
})()`

const clamp = (value: number, max: number) => Math.min(max, Math.max(POPUP_MIN, Math.round(value)))

/** Both engines give the browser a view in the same position, with the same dismissal rules. */
export const extensionPopup = (
	view: View,
	action: ExtensionAction,
	close: () => void,
): Effect.Effect<ExtensionPopup> =>
	Effect.gen(function* () {
		const measure = () =>
			view.page.run(MEASURE).pipe(
				Effect.orElseSucceed(() => undefined),
				Effect.map((value) =>
					Option.getOrUndefined(
						Option.map(decodeMeasured(value), (size) => ({
							width: clamp(size.width, POPUP_MAX.width),
							height: clamp(size.height, POPUP_MAX.height),
						})),
					),
				),
			)
		const measured = yield* measure()
		let held = false
		return {
			extension: action.id,
			page: view.page,
			shown: {
				view,
				anchor: action.anchor,
				alignment: action.alignment,
				size: measured ?? POPUP_MAX,
				measure,
				dismiss: () => {
					if (!held) close()
				},
			},
			hold: () => {
				held = true
			},
			close,
			isOpen: () => !view.page.isDestroyed(),
		}
	})
