import { design, pinAnchor, px } from "@mapletechlabs/tessera/style"
import { baseFrame } from "./Controls.ts"
import { paletteSheet } from "./Palette.ts"
import { b, FIND_BAR_HEIGHT, FIND_BAR_WIDTH } from "./Tokens.ts"

const ui = design(b.defineSystem({ name: "bark-panels", recipes: [baseFrame, paletteSheet] }), {
	frame: baseFrame,
	sheet: paletteSheet,
})

const dark = { rune: { appearance: "dark" } } as const
export const panelStyles = [
	ui.styles("sheet", "palette.command", {
		parts: { panel: { material: "elevated" } },
	}),
	ui.styles("frame", "menu.panel", {
		root: { material: "floating", shadow: "site", host: { rune: { fillEnd: "sheet-end" } } },
	}),
	ui.styles("frame", "site.panel", {
		root: {
			material: "floating",
			shadow: "site",
			radius: "xl",
			host: { rune: { fillEnd: "sheet-end" } },
		},
	}),
	ui.styles("frame", "menu.darkPanel", { root: { material: "menu", host: dark } }),
	ui.styles("frame", "folder.preview", { root: { material: "preview", host: dark } }),
	ui.styles("frame", "sidebar.floating", { root: { material: "elevated" } }),
	ui.styles("frame", "downloads.panel", { root: { material: "elevated" } }),
	ui.styles("frame", "findBar.bar", {
		root: {
			layout: "row",
			align: "center",
			gap: 2,
			width: FIND_BAR_WIDTH,
			height: FIND_BAR_HEIGHT,
			paddingStart: 14,
			paddingEnd: 6,
			radius: "full",
			material: "floating",
			shadow: "bar",
			pin: pinAnchor("topStart", { offsetX: 16, offsetY: 16 }),
			host: { rune: { fillEnd: "sheet-end" } },
		},
	}),
] as const
