import { registerRuneMeta } from "./RuneMeta.ts"
import { barkDesign } from "./Tokens.ts"

const t = barkDesign.tokens
const sz = barkDesign.size
const op = barkDesign.opacity

export const peekStyles = barkDesign.createStyles({
	littleArcToolbar: {
		layout: "row",
		align: "center",
		gap: t.space[2],
		height: sz.littleArcToolbarH,
		paddingStart: t.space[4],
		paddingEnd: t.space[8],
	},
	littleArcSite: { layout: "row", align: "center", grow: true, paddingX: t.space[8], overflow: "clip" },
	littleArcPage: { layout: "row", align: "center", gap: t.space[8], grow: true },
	littleArcSaid: {
		layout: "row",
		align: "center",
		justify: "center",
		grow: true,
		pointerEvents: "none",
	},
	littleArcTitle: { fontWeight: t.weight.semibold, overflow: "clip" },
	littleArcAddress: { color: t.color.muted, shrink: true },
	littleArcOpen: {
		layout: "row",
		align: "center",
		gap: t.space[6],
		height: sz.controlSm,
		paddingStart: t.space[10],
		paddingEnd: t.space[4],
		marginStart: t.space[4],
		radius: t.radius.control,
		fontWeight: t.weight.semibold,
		background: t.color.field,
		ring: { color: t.color.line },
		hover: { background: t.color.hover },
		press: { background: t.color.pressed },
	},
	littleArcKeys: { layout: "row", align: "center", gap: t.space[2] },
	littleArcToast: {
		layout: "row",
		align: "center",
		gap: t.space[6],
		height: sz.controlXs,
		paddingStart: t.space[10],
		paddingEnd: t.space[12],
		radius: t.radius.tile,
		fontWeight: t.weight.semibold,
		background: t.color.field,
		ring: { color: t.color.line },
		shrink: true,
	},
	header: {
		layout: "row",
		align: "center",
		gap: t.space[6],
		height: sz.peekHeaderH,
		paddingStart: t.space[14],
		paddingEnd: t.space[6],
	},
	heading: { layout: "row", align: "center", gap: t.space[8], grow: true, overflow: "clip" },
	title: barkDesign.variants({
		base: { fontWeight: t.weight.semibold, overflow: "clip", shrink: true },
		variants: { loading: { true: { opacity: op.muted } } },
	}),
	address: { color: t.color.muted },
	open: {
		layout: "row",
		align: "center",
		gap: t.space[6],
		height: sz.controlSm,
		paddingX: t.space[10],
		radius: t.radius.control,
		fontWeight: t.weight.semibold,
		background: t.color.field,
		ring: { color: t.color.line },
		hover: { background: t.color.hover },
		press: { background: t.color.pressed },
	},
	close: {
		layout: "row",
		align: "center",
		justify: "center",
		size: sz.controlSm,
		radius: t.radius.control,
		color: t.color.muted,
		hover: { backgroundOverlay: t.color.hover, color: t.color.fg },
		press: { backgroundOverlay: t.color.pressed },
	},
	button: {
		layout: "row",
		align: "center",
		justify: "center",
		size: sz.controlSm,
		radius: t.radius.control,
		color: t.color.muted,
		hover: { backgroundOverlay: t.color.hover, color: t.color.fg },
		press: { backgroundOverlay: t.color.pressed },
	},
})

registerRuneMeta(peekStyles.littleArcToolbar, { drag: "drag" })
registerRuneMeta(peekStyles.littleArcTitle, { givesWay: true })
