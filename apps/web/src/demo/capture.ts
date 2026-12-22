import type { ScreenshotResult } from "@bark/protocol"
import { css } from "./styles.ts"

/** Render just the visible, local document. Never request screen capture or include the host page. */
async function pagePng(page: HTMLElement, boosts: CSSStyleSheet) {
	const width = page.clientWidth
	const height = page.clientHeight
	const copy = page.cloneNode(true) as HTMLElement
	copy.removeAttribute("style")
	copy.style.inset = "0"
	copy.style.overflow = "hidden"
	if (copy.firstElementChild instanceof HTMLElement)
		copy.firstElementChild.style.translate = `0 -${page.scrollTop}px`
	for (const box of copy.querySelectorAll("input")) {
		box.defaultChecked = box.checked
		box.defaultValue = box.value
	}
	for (const text of copy.querySelectorAll("textarea")) text.defaultValue = text.value
	for (const option of copy.querySelectorAll("option")) option.defaultSelected = option.selected
	const style = document.createElement("style")
	style.textContent =
		css.replaceAll(":host", ".page") + Array.from(boosts.cssRules, (r) => r.cssText).join("\n")
	copy.append(style)
	const html = new XMLSerializer().serializeToString(copy)
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${html}</foreignObject></svg>`
	const image = new Image()
	image.src = "data:image/svg+xml," + encodeURIComponent(svg)
	await image.decode()
	const canvas = document.createElement("canvas")
	const scale = Math.min(2, devicePixelRatio)
	canvas.width = width * scale
	canvas.height = height * scale
	const context = canvas.getContext("2d")
	if (!context) throw new Error("Cannot draw the page")
	context.drawImage(image, 0, 0, canvas.width, canvas.height)
	return new Promise<Blob>((resolve, reject) =>
		canvas.toBlob(
			(blob) => (blob ? resolve(blob) : reject(new Error("Cannot encode the page"))),
			"image/png",
		),
	)
}

export async function capture(page: HTMLElement, boosts: CSSStyleSheet): Promise<ScreenshotResult> {
	const png = pagePng(page, boosts)
	// Pass the pending image to the clipboard during the click, before user activation expires.
	const copy = async () => navigator.clipboard.write([new ClipboardItem({ "image/png": png })])
	const save = async () => {
		const link = document.createElement("a")
		link.href = URL.createObjectURL(await png)
		link.download = "Bark Screenshot.png"
		link.click()
		setTimeout(() => URL.revokeObjectURL(link.href), 1000)
	}
	const [clipboard, file] = await Promise.allSettled([copy(), save()])
	if (file.status === "fulfilled")
		return clipboard.status === "fulfilled" ? "CopiedScreenshot" : "ScreenshotFileOnly"
	return clipboard.status === "fulfilled" ? "ScreenshotClipboardOnly" : "ScreenshotFailed"
}
