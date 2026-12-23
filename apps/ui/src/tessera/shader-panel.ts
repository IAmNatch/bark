/**
 * The theme editor's shader panel, beside its popover while the theme is drawn by a shader of its own: a
 * few to start from, the one being written, what is wrong with it, and a slider for each number it
 * offers (`shaderSliders`). `ThemeEditorOverlay` (`panels.ts`) draws it.
 */
import { MAX_SHADER_LENGTH } from "@bark/protocol"
import { Schema } from "effect"
import { ariaFlag } from "../aria.ts"
import { NativeClass } from "../native-contract.ts"
import type { Fire } from "./overlays.ts"
import type { Kit } from "./primitives.ts"

export const ShaderPanelData = Schema.Struct({
	text: Schema.String,
	/** What is wrong with the last one drawn, or null. */
	problem: Schema.NullOr(Schema.String),
	starters: Schema.Array(
		Schema.Struct({ name: Schema.String, shader: Schema.String, selected: Schema.Boolean }),
	),
	sliders: Schema.Array(
		Schema.Struct({
			name: Schema.String,
			label: Schema.String,
			value: Schema.Finite,
			min: Schema.Finite,
			max: Schema.Finite,
		}),
	),
})
type ShaderPanelData = typeof ShaderPanelData.Type

export const shaderPanelEvents = {
	closeShader: Schema.Struct({}),
	pickShader: Schema.Struct({ shader: Schema.String }),
	changeShader: Schema.Struct({ value: Schema.String }),
	slideShader: Schema.Struct({ name: Schema.String, value: Schema.Finite }),
}

const decodeValue = Schema.decodeUnknownOption(Schema.Struct({ value: Schema.String }))

interface Panel<N> {
	readonly node: N
	readonly set: (data: ShaderPanelData, dark: boolean, leaving: boolean) => void
}

export const makeShaderPanel = <N>(kit: Kit<N>, fire: Fire): Panel<N> => {
	const node = kit.el("div", { role: "dialog", "aria-label": "Shader" })

	const header = kit.el("div", { class: "te-shader-header" })
	const title = kit.el("span", { class: "te-shader-title" })
	kit.append(title, kit.text("Shader"))
	const close = kit.el("button", {
		type: "button",
		class: "te-pad-button",
		"aria-label": "Close the shader",
		title: "Close",
	})
	kit.append(close, kit.el("span", { class: "icon icon-close", "aria-hidden": "true" }))
	kit.on(close, { click: (_payload, onMessage) => fire("closeShader", {}, onMessage) })
	const starters = kit.el("div", {
		class: "te-starters",
		role: "group",
		"aria-label": "Start from",
	})
	kit.append(header, title)
	kit.append(header, starters)
	kit.append(header, close)

	// One field for as long as the panel is open, so typing never loses the caret.
	const field = kit.el("textarea", {
		class: "te-shader-field",
		"aria-label": "Shader code",
		spellcheck: "false",
		autocomplete: "off",
		maxlength: String(MAX_SHADER_LENGTH),
		placeholder: "fn shade(p: vec2f, t: f32, aspect: f32) -> vec2f { … }",
	})
	kit.on(field, {
		input: (payload, onMessage) => {
			const input = decodeValue(payload)
			return input._tag === "Some"
				? fire("changeShader", { value: input.value.value }, onMessage)
				: false
		},
	})
	const status = kit.el("p", { role: "status" })
	const said = kit.text("")
	kit.append(status, said)
	const sliders = kit.el("div", { class: "te-knobs", role: "group", "aria-label": "Sliders" })
	for (const part of [header, field, status, sliders]) kit.append(node, part)

	const starterNodes: Array<N> = []
	let knobs: Array<{ readonly row: N; readonly input: N; readonly said: N }> = []
	/** The sliders drawn: a drag moves their values, so they are made again only when they are others. */
	let drawn = ""

	return {
		node,
		set: (data, dark, leaving) => {
			const classes = [NativeClass.tePopover, "te-shader"]
			if (dark) classes.push(NativeClass.dark)
			kit.attr(node, "class", classes.join(" "))
			kit.attr(node, "inert", leaving ? "" : undefined)
			kit.prop(field, "value", data.text)
			kit.attr(field, "aria-invalid", data.problem === null ? undefined : "true")
			kit.attr(status, "class", data.problem === null ? "te-shader-said" : "te-shader-said wrong")
			kit.setText(said, data.problem ?? "The window draws it as you type.")

			for (const each of starterNodes) kit.remove(each)
			starterNodes.length = 0
			for (const { name, shader, selected } of data.starters) {
				const button = kit.el("button", {
					type: "button",
					class: selected ? "te-texture selected" : "te-texture",
					"data-shader": shader,
					"aria-label": name,
					"aria-pressed": ariaFlag(selected),
					title: name,
				})
				kit.on(button, {
					click: (_payload, onMessage) => fire("pickShader", { shader }, onMessage),
				})
				starterNodes.push(button)
				kit.append(starters, button)
			}

			const offered = data.sliders.map(({ name, min, max }) => `${name} ${min} ${max}`).join("\n")
			if (offered !== drawn) {
				drawn = offered
				for (const { row } of knobs) kit.remove(row)
				knobs = data.sliders.map(({ name, label, min, max }) => {
					const row = kit.el("label", { class: "te-knob" })
					const words = kit.el("span", { class: "te-knob-label" })
					kit.append(words, kit.text(label))
					// The native slider runs to 100 whatever it sets, so this is how far along its range it is.
					const input = kit.el("input", {
						type: "range",
						min: "0",
						max: "100",
						step: "1",
						"aria-label": label,
					})
					kit.on(input, {
						input: (payload, onMessage) => {
							const at = decodeValue(payload)
							return at._tag === "Some"
								? fire(
										"slideShader",
										{ name, value: min + (Number(at.value.value) / 100) * (max - min) },
										onMessage,
									)
								: false
						},
					})
					const value = kit.el("span", { class: "te-knob-value" })
					const shown = kit.text("")
					kit.append(value, shown)
					for (const part of [words, input, value]) kit.append(row, part)
					kit.append(sliders, row)
					return { row, input, said: shown }
				})
			}
			data.sliders.forEach(({ value, min, max }, index) => {
				const knob = knobs[index]
				if (knob === undefined) return
				const at = String(
					Math.round((100 * (Math.min(max, Math.max(min, value)) - min)) / (max - min)),
				)
				kit.attr(knob.input, "value", at)
				kit.prop(knob.input, "value", at)
				kit.attr(knob.input, "aria-valuetext", String(value))
				kit.setText(knob.said, String(value))
			})
		},
	}
}
