import { LITTLE_ARC_TOOLBAR_HEIGHT, PEEK_HEADER_HEIGHT } from "@bark/protocol"
import { px, ring } from "@mapletechlabs/tessera/style"
import { b } from "./Tokens.ts"
import { paletteButton } from "./Controls.ts"

export const peekLittleRoles = [
	b.role("littleArc.toolbar", {
		layout: "row",
		align: "center",
		gap: 2,
		height: LITTLE_ARC_TOOLBAR_HEIGHT,
		paddingStart: 4,
		paddingEnd: 8,
		host: { rune: { windowDrag: "drag" } },
	}),
	b.role("littleArc.site", { layout: "row", align: "center", grow: true, paddingX: 8, overflow: "clip" }),
	b.role("littleArc.page", { layout: "row", align: "center", gap: 8, grow: true }),
	b.role("littleArc.said", {
		layout: "row",
		align: "center",
		justify: "center",
		grow: true,
		pointerEvents: "none",
	}),
	b.role("littleArc.title", { weight: "semibold", overflow: "clip", host: { rune: { givesWay: true } } }),
	b.role("littleArc.address", { color: "muted", shrink: true }),
	b.role(
		"littleArc.open",
		{
			layout: "row",
			align: "center",
			gap: 6,
			height: 28,
			paddingStart: 10,
			paddingEnd: 4,
			marginStart: 4,
			radius: px(7),
			weight: "semibold",
			background: "field",
			ring: ring("line", 0.5),
		},
		{ hover: { background: "hover" }, pressed: { background: "pressed" } },
	),
	b.role("littleArc.keys", { layout: "row", align: "center", gap: 2 }),
	b.role("littleArc.toast", {
		layout: "row",
		align: "center",
		gap: 6,
		height: 26,
		paddingStart: 10,
		paddingEnd: 12,
		radius: px(8),
		weight: "semibold",
		background: "field",
		ring: ring("line", 0.5),
		shrink: true,
	}),
	b.role("peek.header", {
		layout: "row",
		align: "center",
		gap: 6,
		height: PEEK_HEADER_HEIGHT,
		paddingStart: 14,
		paddingEnd: 6,
	}),
	b.role("peek.heading", { layout: "row", align: "center", gap: 8, grow: true, overflow: "clip" }),
	b.defineRecipe({
		role: "peek.title",
		base: { root: { weight: "semibold", overflow: "clip", shrink: true } },
		states: { loading: { root: { opacity: 0.6 } } },
	}),
	b.role("peek.address", { color: "muted" }),
	b.role(
		"peek.open",
		{
			layout: "row",
			align: "center",
			gap: 6,
			height: 28,
			paddingX: 10,
			radius: px(7),
			weight: "semibold",
			background: "field",
			ring: ring("line", 0.5),
		},
		{ hover: { background: "hover" }, pressed: { background: "pressed" } },
	),
	b.role(
		"peek.close",
		{
			layout: "row",
			align: "center",
			justify: "center",
			size: 28,
			radius: px(7),
			color: "muted",
		},
		{ hover: { backgroundOverlay: "hover", color: "fg" }, pressed: { backgroundOverlay: "pressed" } },
	),
]

/** Surface 10: Peek Dialog (`Peek.ts`). */
export const peekSurface = b.defineSurface({
	name: "peek",
	recipes: [
		b.replaceRecipe(paletteButton, {
			base: {
				root: {
					layout: "row",
					align: "center",
					justify: "center",
					size: 28,
					radius: px(7),
					color: "muted",
				},
				states: {
					hover: { root: { backgroundOverlay: "hover", color: "fg" } },
					pressed: { root: { backgroundOverlay: "pressed" } },
				},
			},
		}),
	],
})

/** Surface 13: Little Arc toolbar. */
export const littleArcSurface = b.defineSurface({ name: "littleArc" })
