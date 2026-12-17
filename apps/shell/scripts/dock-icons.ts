import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs"
import { DOCK_ICONS_DIR } from "../src/app-icon.ts"

/**
 * The app icons' pictures for the Dock (`src/app-icon.ts`) in `dist/<into>/dock-icons`: Bark's own, light
 * and dark, and each alternate, rendered from their Icon Composer documents by Xcode 26's ictool, and
 * again only once a document changes. Run from `apps/shell`. Whether they all are: without them the
 * browser runs anyway, and the Dock keeps Bark's own icon.
 */
export const renderDockIcons = (into = "dist") => {
	const ok = (cmd: Array<string>) => Bun.spawnSync(cmd, { stderr: "inherit" }).exitCode === 0
	const ictool = `${Bun.spawnSync(["xcode-select", "-p"]).stdout.toString().trim()}/../Applications/Icon Composer.app/Contents/Executables/ictool`
	const icons = [
		{ source: "../../assets/brand/Bark.icon", name: "Default-Light", rendition: "Default" },
		{ source: "../../assets/brand/Bark.icon", name: "Default-Dark", rendition: "Dark" },
		...readdirSync("../../assets/brand/app-icons")
			.filter((entry) => entry.endsWith(".icon"))
			.map((entry) => ({
				source: `../../assets/brand/app-icons/${entry}`,
				name: entry.slice(0, -".icon".length),
				rendition: "Default",
			})),
	]
	const folder = `${into}/${DOCK_ICONS_DIR}`
	mkdirSync(folder, { recursive: true })
	const changedAt = (path: string): number =>
		statSync(path).isDirectory()
			? Math.max(
					statSync(path).mtimeMs,
					...readdirSync(path).map((entry) => changedAt(`${path}/${entry}`)),
				)
			: statSync(path).mtimeMs
	return (
		existsSync(ictool) &&
		icons.every(({ source, name, rendition }) => {
			const out = `${folder}/${name}.png`
			if (existsSync(out) && statSync(out).mtimeMs > changedAt(source)) return true
			// 256 pixels: the Dock at its largest (128 points), on a 2x screen. ictool draws the icon's
			// shape edge to edge, but a Mac app icon's shape fills only 824 of its 1024 points, centred, and the
			// Dock scales the whole picture to its tile: so draw the shape at 206 pixels and pad it, clear, to
			// 256, or Bark's icon stands bigger than its neighbours.
			return (
				ok([
					ictool,
					source,
					"--export-image",
					"--output-file",
					out,
					"--platform",
					"macOS",
					"--rendition",
					rendition,
					"--width",
					"206",
					"--height",
					"206",
					"--scale",
					"1",
				]) && ok(["sips", "--padToHeightWidth", "256", "256", out, "--out", out])
			)
		})
	)
}
