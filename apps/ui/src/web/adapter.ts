export { TrackPad, TurnDial } from "./theme-controls.ts"
export {
	TrackSidebarEdge,
	TrackSplitDivider,
	SwipeProfiles,
	TrackOffScreenTabs,
	SelectAtOnce,
} from "./mounts.ts"
export { Widget } from "./Widget.ts"
export { ExtensionButton } from "./ExtensionButton.ts"
export { FollowSelection } from "./selection.ts"
export { AgentOrb } from "./AgentOrb.ts"
export { IntroPaper } from "./IntroPaper.ts"
export { Backdrops } from "./Backdrops.ts"
export { steadyFrames } from "./frames.ts"
export { styled } from "@bark/mod-ui/html-style"
export { styles } from "./styles.ts"

import type { Html } from "@effect/ui/html"
export function decorate<E extends { style: (style: Html.Style) => E }>(node: E, style: Html.Style): E {
	return node.style(style)
}
