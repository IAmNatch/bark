/**
 * A feature's share of what the UI asks the browser (`ShellCommand`): its handlers, by tag, which `run` in
 * `browser.ts` spreads into its one exhaustive match, so a feature that owns its commands keeps them.
 */
import type { ShellCommand } from "@bark/protocol"

export type CommandHandlers<Tag extends ShellCommand["_tag"]> = {
	readonly [T in Tag]: (command: Extract<ShellCommand, { readonly _tag: T }>) => void
}
