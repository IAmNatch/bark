import { Legacy as Tessera } from "@mapletechlabs/tessera/ui"
import { WebHost } from "@mapletechlabs/tessera/web/host"
import { webIconsLayer } from "@mapletechlabs/tessera/ui/web/icons"
import { tablerIcons } from "@mapletechlabs/tessera/ui/web/tabler"
import { webPrimitivesLayer } from "@mapletechlabs/tessera/web/primitives"
import { primitive as badge } from "@mapletechlabs/tessera/ui/web/primitives/content/badge"
import { primitive as progress } from "@mapletechlabs/tessera/ui/web/primitives/content/progress"
import { primitive as text } from "@mapletechlabs/tessera/ui/web/primitives/content/text"
import { primitive as button } from "@mapletechlabs/tessera/ui/web/primitives/controls/button"
import { primitive as toggle } from "@mapletechlabs/tessera/ui/web/primitives/controls/toggle"
import { primitive as divider } from "@mapletechlabs/tessera/ui/web/primitives/layout/divider"
import { primitive as spacer } from "@mapletechlabs/tessera/ui/web/primitives/layout/spacer"
import { primitive as stack } from "@mapletechlabs/tessera/ui/web/primitives/layout/stack"
import { Layer } from "effect"

// One list defines the available builders, DOM renderers and generated theme.
const controls = [badge, progress, text, button, toggle, divider, spacer, stack]
export const keys = controls.map((control) => control.key)
type Key = (typeof keys)[number]
export const UI = {
	Presentation: Tessera.Presentation,
	component: Tessera.subset(keys),
	subset: <K extends Key>(names: readonly K[]) => Tessera.subset(names),
}
// A screen may require fewer controls than Bark provides.
export type Elements = Tessera.Requires<Key>
export const hostLayer = WebHost.layer().pipe(
	Layer.provide(Layer.merge(webPrimitivesLayer(controls).pipe(Layer.orDie), webIconsLayer(tablerIcons))),
)
