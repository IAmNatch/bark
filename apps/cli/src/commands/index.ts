import type { ControlTag } from "@bark/control"
import { stateCommands } from "./state.ts"
import { tabCommands } from "./tabs.ts"
import { browserCommands } from "./browser.ts"
import { extensionCommands } from "./extensions.ts"
import { modCommands } from "./mods.ts"
import { boostCommands } from "./boosts.ts"
import { themeCommands } from "./themes.ts"
import { pageCommands } from "./page.ts"
import { shotCommands } from "./shots.ts"
import { codeCommands } from "./code.ts"
/** One command per request: the CLI half of the contract `COMMANDS` is for MCP. */
export const COMMAND_FOR = {
	...stateCommands,
	...tabCommands,
	...browserCommands,
	...extensionCommands,
	...modCommands,
	...boostCommands,
	...themeCommands,
	...pageCommands,
	...shotCommands,
	...codeCommands,
} satisfies { readonly [Tag in ControlTag]: unknown }
