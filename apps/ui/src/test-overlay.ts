import { TestHost } from "@effect/ui/testing"
import { Effect, Layer } from "effect"
import { IntroSound } from "./IntroSound.ts"
import { TestHtmlHost } from "./test-shell.ts"

export const overlayHost = Layer.mergeAll(
	TestHost.layer(),
	TestHtmlHost,
	Layer.succeed(IntroSound, { play: Effect.void, fade: Effect.void }),
)
