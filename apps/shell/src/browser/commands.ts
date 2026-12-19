/**
 * A feature's share of what the UI asks the browser (`ShellCommand`): its handlers, by tag, which `run` in
 * `CommandDispatcher.ts` spreads into its one exhaustive match, so a feature that owns its commands keeps them.
 */
import type { Page } from "@bark/engine"
import type { ActionId, ShellCommand } from "@bark/protocol"

export type CommandHandlers<Tag extends ShellCommand["_tag"]> = {
	readonly [T in Tag]: (command: Extract<ShellCommand, { readonly _tag: T }>) => void
}

/** Each feature checks its own handlers. Only the dispatcher can require all tags. */
export type FeatureCommands = Partial<CommandHandlers<ShellCommand["_tag"]>>
export type ActionHandlers = Record<ActionId, (tab: Page | undefined, reopenable: boolean) => void>
