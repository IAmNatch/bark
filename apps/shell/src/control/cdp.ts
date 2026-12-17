/**
 * The DevTools protocol, as agent control speaks it to a page's client (`Page.devTools`): commands sent,
 * failing as `ControlError`s, and a picture of an offscreen page.
 */
import { Effect, Schema } from "effect"
import type { DevTools, DevToolsMethod, DevToolsParams, Page } from "@bark/engine"
import { fail } from "./errors.ts"

/** How long one try at a picture may wait for the page's frame, and how many tries it gets. */
const CAPTURE_TRY_MS = 3_000
const CAPTURE_TRIES = 3

/**
 * A DevTools protocol command, in a frame's session or, without one, the page's own, with its answer as
 * the engine decoded it (`DevToolsProtocol.ts`).
 */
export const send = <M extends DevToolsMethod>(
	client: DevTools,
	method: M,
	params: DevToolsParams<M>,
	session?: string,
) =>
	client
		.send(method, params, session)
		.pipe(Effect.mapError(({ message }) => fail("PageError", `${method} failed: ${message}`)))

/** BOUNDARY: decodes what a page script gave; `what` names it in the error. */
export const decode = <T>(schema: Schema.Decoder<T>, raw: unknown, what: string) =>
	Schema.decodeUnknownEffect(schema)(raw).pipe(
		Effect.mapError(() => fail("PageError", `Unexpected answer from ${what}`)),
	)

/**
 * A picture of an offscreen page, as `Page.captureScreenshot` takes it with `params`. The picture is
 * taken from the page's next frame, and an offscreen page draws only when something in it changes: one
 * that has settled may never draw again, and the picture waits for good. Each try asks for a frame first,
 * and one that still gets none asks again.
 */
export const pictureFrame = (
	page: Page,
	client: DevTools,
	params: DevToolsParams<"Page.captureScreenshot">,
	what: string,
) =>
	Effect.suspend(() => {
		page.invalidate()
		return send(client, "Page.captureScreenshot", params)
	}).pipe(
		Effect.timeoutOrElse({
			duration: CAPTURE_TRY_MS,
			orElse: () => Effect.fail(fail("Timeout", `${what} drew no frame to picture`)),
		}),
		Effect.retry({ times: CAPTURE_TRIES - 1, while: (error) => error.reason === "Timeout" }),
		Effect.map((shot) => new Uint8Array(Buffer.from(shot.data, "base64"))),
	)
