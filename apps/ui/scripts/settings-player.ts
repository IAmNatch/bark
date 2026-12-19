// Build-time link step. The pinned Tessera repository includes the experimental
// sheet helpers outside its package exports. Keep them out of Bark's application bundle.
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import {
	box,
	full,
	link,
	spring,
	style,
	time,
	when,
	type Slot,
} from "../node_modules/@mapletechlabs/tessera/prototype/app/skin.ts"

const output = process.argv[2]
if (!output) throw new Error("Provide the Settings sheet output directory")

const emit = (name: string, value: unknown) =>
	writeFileSync(join(output, name + ".json"), JSON.stringify(value))

// Extract the tile's fixed transform springs at link time. Tessera still selects
// each pose, and Rune interpolates both properties on its own frame clock.
function nativeTile(slot: Slot): Slot {
	const [base, ...states] = slot.rules
	if (!base || base.all.length || states.some((rule) => rule.set.motion))
		throw new Error("Expected one unconditional tile motion")
	const { motion, ...set } = base.set
	const { scale, turn } = motion ?? {}
	if (!scale || !turn || !("k" in scale) || !("k" in turn) || Object.keys(motion ?? {}).length !== 2)
		throw new Error("Expected tile scale and turn springs")
	emit("tile-springs", { scale, turn })
	return { ...slot, rules: [{ ...base, set }, ...states] }
}

// Rune supplies measured row rectangles and resolves palette roles at paint time.
function sheet(name: string, ...parts: Slot[]) {
	const { version, slots } = link(parts, {})
	const program = {
		version,
		layouts: [{ minHeight: 0, shortBelow: 0, flags: [] }],
		palettes: { settings: {} },
		slots,
	}
	emit(name, program)
}

const glide = (ms: number) => time(ms, [0.32, 0.72, 0, 1])
sheet("nav", {
	id: "indicator",
	rules: style({ box: box(0, 0, full, 40), radius: 11, fill: "card", motion: { bounds: glide(230) } }),
})

// Match the row's 120 ms hover highlight. Scaling stiffness by 3.5² and
// damping by 3.5 preserves the original 420/30 spring's damping ratio.
const tilt = spring(5145, 105)
const raised = { scale: 1.06, turn: -4 }
sheet(
	"tile",
	nativeTile({
		id: "tile",
		rules: style(
			{ box: box(0, 0, 28, 28), radius: 8, motion: { scale: tilt, turn: tilt } },
			when(["hover", "!reduce"], raised),
			when("selected", raised),
		),
	}),
)

const width = 36
const height = 21
const inset = 2
const knob = height - 2 * inset
sheet(
	"switch",
	{
		id: "track",
		rules: style(
			{ box: box(0, 0, width, height), radius: height / 2, fill: "track" },
			when("checked", { fill: "brand" }),
			when("disabled", { opacity: 0.45 }),
		),
	},
	{
		id: "knob",
		rules: style(
			{ box: box(0, 0, knob, knob), radius: knob / 2, fill: "#ffffff", motion: { bounds: glide(200) } },
			when("checked", { box: box(width - 2 * inset - knob, 0, knob, knob) }),
		),
	},
)
