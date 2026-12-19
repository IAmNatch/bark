import { Renderer } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { TestHtmlHost } from "@effect/ui/html/testing"
import { TestHost } from "@effect/ui/testing"
import { UI } from "@mapletechlabs/tessera"
import { Context, Effect, Layer, Option } from "effect"
import { wrapHost } from "./host.ts"

/**
 * `TestHost` with its host wrapped for Tessera, so a Tessera screen (the palette) draws the parts it draws
 * on Rune (`tessera/`). `HtmlPlay` renders with `TestHost`'s own host, so that is the one wrapped.
 */
export const tesseraTestHost = (flush?: TestHost.Flush) =>
	Layer.effectContext(
		Effect.gen(function* () {
			const context = yield* Layer.build(TestHost.layer({ flush }))
			const test = Context.get(context, TestHost.TestHost)
			const html = yield* Html.Host
			const tracker = Option.getOrUndefined(yield* Effect.serviceOption(TestHtmlHost.TestHtmlHost))
			const { host, commands } = wrapHost(test.host, html, (part, focused, range) =>
				Effect.sync(() => {
					// SAFETY: TestHtmlHost takes the elements built by TestHost.
					const element = part as unknown as Element
					if (focused) html.focus(element, { preventScroll: false })
					else html.blur(element)
					if (range) html.select(element, range)
					// HtmlPlay can observe focus. It has no selection readback.
					if (!tracker || range) return { kind: "refused", reason: "unsupported readback" }
					return { kind: "applied", observed: { focused: tracker.activeElement() === part } }
				}),
			)
			// SAFETY: `wrapHost` spreads the host it wraps, so the test host's own members (its commits, mounts
			// and commit listeners) are still there.
			const wrapped = host as typeof test.host
			return context.pipe(
				Context.add(TestHost.TestHost, { ...test, host: wrapped }),
				Context.add(Renderer.Renderer, { host: wrapped }),
				Context.add(UI.Host, commands),
			)
		}),
	)
