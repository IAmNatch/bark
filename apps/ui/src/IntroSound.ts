import { Command, Component } from "@effect/ui"
import { Context, Effect } from "effect"

export class IntroSound extends Context.Service<
	IntroSound,
	{
		readonly ready?: Effect.Effect<void>
		readonly play: Effect.Effect<void>
		readonly fade: Effect.Effect<void>
	}
>()("bark/IntroSound") {}
export class PlayIntroSound extends Command.Service<PlayIntroSound>()("intro/PlayIntroSound", {
	args: {},
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const sound = yield* IntroSound
			return () => sound.play.pipe(Effect.as(Component.noop))
		}),
	)
}

export class FadeIntroSound extends Command.Service<FadeIntroSound>()("intro/FadeIntroSound", {
	args: {},
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const sound = yield* IntroSound
			return () => sound.fade.pipe(Effect.as(Component.noop))
		}),
	)
}
