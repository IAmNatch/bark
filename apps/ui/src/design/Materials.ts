import { registerRuneMeta } from "./RuneMeta.ts"
import { barkDesign } from "./Tokens.ts"

const t = barkDesign.tokens
const sz = barkDesign.size

export const panelStyles = barkDesign.createStyles({
	paletteCommandPanel: {
		material: t.material.elevated,
		radius: t.radius.xl,
		shadow: t.shadow.palette,
		overflow: "clip",
	},
	menuPanel: {
		material: t.material.floating,
		shadow: t.shadow.site,
	},
	sitePanel: {
		material: t.material.floating,
		shadow: t.shadow.site,
		radius: t.radius.xl,
	},
	menuDarkPanel: {
		material: t.material.menu,
	},
	folderPreview: {
		material: t.material.preview,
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
		gap: t.space[2],
		width: sz.findBarW,
		height: sz.findBarH,
		paddingStart: t.space[14],
		paddingEnd: t.space[6],
		radius: t.radius.full,
		material: t.material.floating,
		shadow: t.shadow.bar,
		pin: { anchor: "topStart", offsetX: t.space[16], offsetY: t.space[16] },
	},
})

registerRuneMeta(panelStyles.paletteCommandPanel, { panel: true, surfaceMotion: "palette" })
registerRuneMeta(panelStyles.menuPanel, { fillEnd: "sheet-end" })
registerRuneMeta(panelStyles.sitePanel, { fillEnd: "sheet-end" })
registerRuneMeta(panelStyles.menuDarkPanel, { appearance: "dark" })
registerRuneMeta(panelStyles.folderPreview, { appearance: "dark" })
registerRuneMeta(panelStyles.findBarBar, { fillEnd: "sheet-end" })
