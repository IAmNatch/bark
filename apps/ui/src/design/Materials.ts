import { createStyles } from "@mapletechlabs/tessera/style"
import { barkTokens as t, FIND_BAR_HEIGHT, FIND_BAR_WIDTH } from "./Tokens.ts"

const dark = { rune: { appearance: "dark" } } as const

export const panelStyles = createStyles({
	paletteCommandPanel: {
		material: t.material.elevated,
		radius: t.radius.xl,
		shadow: t.shadow.palette,
		overflow: "clip",
		host: { rune: { panel: true, surfaceMotion: "palette" } },
	},
	menuPanel: {
		material: t.material.floating,
		shadow: t.shadow.site,
		host: { rune: { fillEnd: "sheet-end" } },
	},
	sitePanel: {
		material: t.material.floating,
		shadow: t.shadow.site,
		radius: t.radius.xl,
		host: { rune: { fillEnd: "sheet-end" } },
	},
	menuDarkPanel: {
		material: t.material.menu,
		host: dark,
	},
	folderPreview: {
		material: t.material.preview,
		host: dark,
	},
	sidebarFloating: {
		material: t.material.elevated,
	},
	downloadsPanel: {
		material: t.material.elevated,
	},
	findBarBar: {
		layout: "row",
		align: "center",
		gap: 2,
		width: FIND_BAR_WIDTH,
		height: FIND_BAR_HEIGHT,
		paddingStart: 14,
		paddingEnd: 6,
		radius: t.radius.full,
		material: t.material.floating,
		shadow: t.shadow.bar,
		pin: { anchor: "topStart", offsetX: 16, offsetY: 16 },
		host: { rune: { fillEnd: "sheet-end" } },
	},
})
