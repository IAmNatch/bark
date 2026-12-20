import { Legacy as UI } from "@mapletechlabs/tessera/ui"
import { Schema } from "effect"

/**
 * `Starting` until the shell first says whether the intro plays. `Covering` while only the cover shows:
 * at launch while the window comes up, and before any onboarding while its steps are rehearsed unseen. `Building` while the dog is put together, `Built` once it is and the
 * shell was asked to close the overlay, and `Opening` while the window opens through it, whether the build
 * finished or was cut short. A first launch goes from `Building` to `Onboarding` instead, for as long as
 * its steps take, and then to `Returning` while the dog comes back to the middle to be opened through.
 */
export const IntroPhase = Schema.Literals([
	"Starting",
	"Idle",
	"Covering",
	"Building",
	"Built",
	"Onboarding",
	"Returning",
	"Opening",
])

export const isStepping = (phase: typeof IntroPhase.Type) => phase === "Onboarding" || phase === "Returning"

const Cover = Schema.Struct({
	phase: IntroPhase,
	dark: Schema.Boolean,
	replay: Schema.Boolean,
	onboarding: Schema.Boolean,
})
const Layout = Schema.Literals(["sidebar", "strip"])
export const IntroCover = UI.annotation("bark.introCover", ["dialog"], Cover)
export const TabLayout = UI.annotation("bark.tabLayout", ["tabBar"], Layout)
/** The command's visible frame height. Zero leaves just the header. Omitted on ordinary sheets. */
export const CommandHeight = UI.annotation("bark.commandHeight", ["sheet"], Schema.Finite)

// Hosts receive encoded maps. Ignore unrecognised keys and reset a missing hint on the next patch.
const isMap = Schema.is(Schema.Record(Schema.String, Schema.Unknown))
const reader = <A>(key: string, schema: Schema.Schema<A>) => {
	const matches = Schema.is(schema)
	return (annotations: unknown) => {
		if (!isMap(annotations) || !Object.hasOwn(annotations, key)) return undefined
		const value = annotations[key]
		return matches(value) ? value : undefined
	}
}
export const introCover = reader(IntroCover.key, Cover)
export const tabLayout = reader(TabLayout.key, Layout)
export const commandHeight = reader(CommandHeight.key, Schema.Finite)
