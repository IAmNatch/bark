import { expect, it, vi } from "vitest"
import type { Patch } from "./Host.ts"
import { pictureResources } from "./Pictures.ts"

const image = (src: string, id = 1, width = "16") => ({
	tag: "img",
	id,
	children: [],
	attrs: { src, width },
})
const icon = "bark-icon://abcdef0123456789abcd"
const snapshot = "bark-snapshot://abcdef0123456789abcdef01/3"
const thumbnail = "bark-file://thumbnail/8?size=64"

it("resolves only shell-owned resources and leaves external URLs to the monogram fallback", () => {
	const request = vi.fn()
	const pictures = pictureResources(request)
	const sent: Patch[] = []
	const stream = pictures.stream((patch) => sent.push(patch))
	const urls = [
		icon,
		snapshot,
		thumbnail,
		"https://private.invalid/favicon.ico",
		"file:///tmp/secret",
		"bark-file://thumbnail/../../etc?size=16",
		"bark-snapshot://missing/3",
		"bark-icon://abcdef0123456789abcd@remote",
		"./app-icons/Default.webp",
		"data:image/png;base64,abc",
	]
	stream.patch({ put: urls.map((url, id) => image(url, id)), drop: [] })
	expect(request.mock.calls).toEqual([
		[-1, icon],
		[-2, snapshot],
		[-3, thumbnail],
	])
	expect(pictures.receive(1, "image/png", "abc")).toBe(false)
	expect(pictures.receive(-2, "image/jpeg", "abc")).toBe(true)
	expect(pictures.receive(-2, "image/jpeg", "abc")).toBe(false)
	pictures.receive(-3, "text/html", "not an image")
	pictures.receive(-1, "", "")
	expect(sent).toEqual([
		{
			put: [
				{
					...image(snapshot),
					attrs: { src: snapshot, width: "16", imageData: "data:image/jpeg;base64,abc" },
				},
			],
			drop: [],
		},
	])
})

it("applies a shared image to the latest layout without reviving changed, dropped or closed nodes", () => {
	const request = vi.fn()
	const pictures = pictureResources(request)
	const sent: Patch[] = []
	const send = (patch: Patch) => sent.push(patch)
	const first = pictures.stream(send)
	const second = pictures.stream(send)
	first.patch({ put: [image(icon), image(icon, 2), image(icon, 3)], drop: [] })
	second.patch({ put: [image(icon)], drop: [] })
	first.patch({ put: [image(icon, 1, "32"), image(snapshot, 2)], drop: [3] })
	second.dispose()
	expect(request.mock.calls).toEqual([
		[-1, icon],
		[-2, snapshot],
	])
	pictures.receive(-1, "image/png", "abc")
	expect(sent).toHaveLength(1)
	expect(sent[0]?.put[0]?.attrs).toEqual({ src: icon, width: "32", imageData: "data:image/png;base64,abc" })
	first.patch({ put: [image(icon, 1, "64")], drop: [2] })
	pictures.receive(-2, "image/jpeg", "new")
	expect(sent).toHaveLength(1)
	expect(request).toHaveBeenCalledTimes(2)
})
