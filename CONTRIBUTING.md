# Contributing to Bark

Thanks for wanting to help. Bark is a Chromium browser in the spirit of Arc, built on Electron with its UI in
[Effect UI](https://github.com/Effect-TS/ui).

## Bugs and ideas

Report bugs and ask for features on [bark-releases](https://github.com/Makisuo/bark-releases/issues/new/choose),
where Bark's users do, or from Bark itself with Help ▸ Send Feedback…. Issues here are for the code: a
problem building Bark, a bug you have tracked down to a line, or a change you would like to discuss before
making it.

Found a security problem? Don't open an issue: report it privately, as [SECURITY.md](SECURITY.md) explains.

## Making a change

1. Read the [README](README.md) for the layout and how to run the browser, and [CLAUDE.md](CLAUDE.md) for the
   conventions the code follows (it is written for coding agents, but holds for people too). How each feature
   behaves is in [`docs/`](docs); change the doc with the behaviour.
2. For anything bigger than a fix, open an issue first so we can agree on the shape before you build it.
3. Before opening a pull request, run the checks CI runs:

    ```sh
    bun run typecheck
    bun run lint
    bun run format:check
    bun run test:once
    bun run knip
    ```

4. Keep a pull request to one change, and say in it what it changes for someone using Bark and how you tried
   it.

## Testing browser interactions

Run `bun run test:once apps/ui/src/*.play.test.ts` for the Play suite. The regular Vitest run includes it.

- For a component or sheet, follow [Overlay.play.test.ts](apps/ui/src/Overlay.play.test.ts). Mount the
  real tree with `HtmlPlay`, select controls by accessible name, and publish state through `TestShell`.
  Check the command and what the person sees after the reply. Advance `TestClock` for delayed actions.
- For a journey that changes browser state, follow [Browser.play.test.ts](apps/ui/src/Browser.play.test.ts).
  The sidebar and overlay have separate bridges. The portable engine handles their messages and returns
  snapshots and changes. Use `publish` to advance the frame clock and settle both views.
- For a delayed or failed service, supply a layer to `memoryBrowser`. The
  [feedback tests](apps/shell/src/engine/portable/feedback.test.ts) hold a response with `Deferred`
  and wait for the submission fiber to finish before checking the result.
- Run `bun run test:rune` for headless Rune tests. Use [runeFlow](apps/ui/src/rune/flow.ts) to
  exercise both Rune surfaces with the browser and memory engine. See [Checking Rune](docs/engines.md#checking-rune)
  for focused runs, visual captures and example flows.
- For AppKit event routing and native page behavior, extend the Rune smoke run
  ([`macos/Rune.ts`](apps/shell/src/macos/Rune.ts) and [`engine/trial`](apps/shell/src/engine/trial)). Run
  `bun run test:rune:native` on macOS. It uses a disposable profile.

## License

Bark is [MIT licensed](LICENSE). By contributing, you agree that your contributions are licensed under the
same license.
