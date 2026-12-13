import { Mount } from "@effect/ui"
import { Effect, Queue, Stream } from "effect"
import { ThemeEditorMessage, clampFraction } from "../ThemeEditor.ts"
/**
 * Follows a press and drag on the colour pad, in fractions of its box. The pad captures the pointer, so
 * a drag that leaves it keeps reporting, clamped to its edge.
 */
export const TrackPad = Mount.makeStream("TrackPad", { args: {} }, (node: HTMLDivElement) =>
	Stream.callback<ThemeEditorMessage>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				let pressed = false
				const at = (event: PointerEvent) => {
					const box = node.getBoundingClientRect()
					const clamp = (value: number) => Math.min(1, Math.max(0, value))
					return {
						x: clamp((event.clientX - box.left) / box.width),
						y: clamp((event.clientY - box.top) / box.height),
					}
				}
				const down = (event: PointerEvent) => {
					if (event.button !== 0 || event.target !== node) return
					node.setPointerCapture(event.pointerId)
					pressed = true
					Queue.offerUnsafe(queue, ThemeEditorMessage.PressedPad(at(event)))
				}
				const move = (event: PointerEvent) => {
					if (pressed) Queue.offerUnsafe(queue, ThemeEditorMessage.DraggedPad(at(event)))
				}
				const up = () => {
					if (!pressed) return
					pressed = false
					Queue.offerUnsafe(queue, ThemeEditorMessage.ReleasedPad())
				}
				node.addEventListener("pointerdown", down)
				node.addEventListener("pointermove", move)
				node.addEventListener("pointerup", up)
				node.addEventListener("lostpointercapture", up)
				return () => {
					node.removeEventListener("pointerdown", down)
					node.removeEventListener("pointermove", move)
					node.removeEventListener("pointerup", up)
					node.removeEventListener("lostpointercapture", up)
				}
			}),
			(remove) => Effect.sync(remove),
		),
	),
)

/** How far one arrow key turns the grain dial. */
const DIAL_STEP = 0.05

/** The dial's sweep, from its bottom left round to its bottom right, in degrees. */
const DIAL_SWEEP = 270

/** How far the wheel scrolls, in pixels, to turn the dial all the way round. */
const DIAL_WHEEL_RANGE = 600

/** A press this close to the dial's centre has no direction yet, so it turns nothing until it leaves. */
const DIAL_DEAD_ZONE = 6

/** A pause in scrolling or keys this long ends the turn: the next starts from the dial's value again. */
const DIAL_IDLE_MS = 400

/**
 * Turns the grain dial as a knob turns: a drag goes round its centre and turns it by as much as it
 * goes round, wherever on it the drag started; the wheel and the arrow keys turn it too. A turn keeps
 * its own value from the dial's `data-value` at its start, as the theme the shell sends back trails it.
 */
export const TurnDial = Mount.makeStream("TurnDial", { args: {} }, (node: HTMLDivElement) =>
	Stream.callback<ThemeEditorMessage>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				let value = 0
				let lastInput = 0
				let angle: number | null = null
				let dragging = false
				/** Starts a turn from the dial's value, unless one is still going. */
				const begin = () => {
					const now = performance.now()
					if (!dragging && now - lastInput > DIAL_IDLE_MS)
						value = Number(node.dataset["value"] ?? "0")
					lastInput = now
				}
				const turn = (by: number) => {
					const next = clampFraction(value + by)
					if (next === value) return
					value = next
					Queue.offerUnsafe(queue, ThemeEditorMessage.ChangedGrain({ value }))
				}
				/** The pointer's angle round the centre, in degrees; `null` too near the centre to tell. */
				const angleOf = (event: PointerEvent) => {
					const box = node.getBoundingClientRect()
					const dx = event.clientX - (box.left + box.width / 2)
					const dy = event.clientY - (box.top + box.height / 2)
					return Math.hypot(dx, dy) < DIAL_DEAD_ZONE ? null : (Math.atan2(dy, dx) * 180) / Math.PI
				}
				const down = (event: PointerEvent) => {
					if (event.button !== 0) return
					event.preventDefault()
					node.setPointerCapture(event.pointerId)
					node.focus()
					begin()
					dragging = true
					angle = angleOf(event)
				}
				const move = (event: PointerEvent) => {
					if (!dragging) return
					const next = angleOf(event)
					if (next === null) return
					if (angle !== null) {
						// The shorter way round, so crossing the left, where the angle wraps, turns on smoothly.
						const delta = ((next - angle + 540) % 360) - 180
						turn(delta / DIAL_SWEEP)
					}
					angle = next
				}
				const up = () => {
					dragging = false
					angle = null
					lastInput = 0
				}
				const key = (event: KeyboardEvent) => {
					const step =
						event.key === "ArrowUp" || event.key === "ArrowRight"
							? DIAL_STEP
							: event.key === "ArrowDown" || event.key === "ArrowLeft"
								? -DIAL_STEP
								: 0
					if (step === 0) return
					event.preventDefault()
					begin()
					turn(step)
				}
				const wheel = (event: WheelEvent) => {
					event.preventDefault()
					begin()
					// A mouse's notches come in lines; a trackpad's in pixels.
					const pixels =
						event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY
					turn(-pixels / DIAL_WHEEL_RANGE)
				}
				node.addEventListener("pointerdown", down)
				node.addEventListener("pointermove", move)
				node.addEventListener("pointerup", up)
				node.addEventListener("lostpointercapture", up)
				node.addEventListener("keydown", key)
				node.addEventListener("wheel", wheel, { passive: false })
				return () => {
					node.removeEventListener("pointerdown", down)
					node.removeEventListener("pointermove", move)
					node.removeEventListener("pointerup", up)
					node.removeEventListener("lostpointercapture", up)
					node.removeEventListener("keydown", key)
					node.removeEventListener("wheel", wheel)
				}
			}),
			(remove) => Effect.sync(remove),
		),
	),
)
