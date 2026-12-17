# Testing Rune

- Start at the state you are changing. Run one file or named test first, for example
  `bun run test:play Preferences -t "custom search"` or `bun run test:rune Styles -t "start page"`.
  Run `bun run test:play` for all Effect UI Play tests and `bun run test:rune` for all headless
  UI tests, including Play. Neither needs an app build.
- Write interaction tests in `apps/ui/src/*.play.test.ts` with Effect.gen and HtmlPlay.
  Use `runPlay` and `mountOverlay` from `test-play.ts` for a seeded component, or
  `withBrowserPlay` from `test-browser-play.ts` to exercise browser state and both views.
  Prefer accessible roles and names. Assert visible results and the command or browser state.
  Use TestClock for UI time and `publish` for browser updates. See [Contributing](CONTRIBUTING.md#testing-browser-interactions).
- For Rune paint and layout, seed `documentFixture` in `apps/ui/src/rune/fixture.ts`.
  Use `runeFlow` in `apps/ui/src/rune/flow.ts` for Rune input, patch assertions and named
  captures. See [Checking Rune](docs/engines.md#checking-rune).
- Keep UI iteration headless, and never show a window, take the Dock or take focus on the person's Mac:
  `bun run dev --smoke`, `bun run dev --headless` and the tests here are headless (see
  [Headless runs](README.md#headless-runs)); `--visible` is only for when you are asked to show a run.
  For native hit testing, use the offscreen gesture replay.
  Reserve the full `bun run test:rune:native` for changes that need actual AppKit or WebKit
  integration, release verification or an explicit request. CI already exercises that path.
