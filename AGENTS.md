# Testing Rune

- Start at the state you are changing. Run the relevant file or named test first, for example
  `bun run test:rune Styles -t "start page"` or `bun run test:rune Flows -t "switches profiles"`.
  Run `bun run test:rune` for the whole headless Rune suite. Neither command needs an app build.
- For rendering a state directly, use `documentFixture` in `apps/ui/src/rune/fixture.ts`.
  For interactions that should change browser state, use `runeFlow` in `apps/ui/src/rune/flow.ts`.
  Start each flow independently, seed what it needs and wait for observable changes.
  Add a named capture for visual checks. See [Checking Rune](docs/engines.md#checking-rune).
- Keep UI iteration headless. For native hit testing, use the offscreen gesture replay.
  Reserve the full `bun run test:rune:native` for changes that need actual AppKit or WebKit
  integration, release verification or an explicit request. CI already exercises that path.
