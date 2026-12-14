import { type NowPlaying, TabId } from "@bark/protocol"
import { describe, expect, it } from "vitest"
import { clockTime, positionAt } from "./Media.ts"

const media: NowPlaying = {
	tabId: TabId.make("1"),
	title: "Song",
	artist: "",
	site: "music.example",
	artwork: null,
	favicon: null,
	playing: true,
	muted: false,
	canPrevious: false,
	canNext: false,
	position: 40,
	positionAt: 10_000,
	duration: 60,
	rate: 1,
	video: false,
}

describe("positionAt", () => {
	it("counts on from where the page said, at its rate, while it plays", () => {
		expect(positionAt(media, 12_000)).toBe(42)
		expect(positionAt({ ...media, rate: 2 }, 12_000)).toBe(44)
	})

	it("stands still while paused, and before the page said", () => {
		expect(positionAt({ ...media, playing: false }, 30_000)).toBe(40)
		expect(positionAt(media, 0)).toBe(40)
	})

	it("stops at the end, and runs on without one for a live stream", () => {
		expect(positionAt(media, 90_000)).toBe(60)
		expect(positionAt({ ...media, duration: null }, 90_000)).toBe(120)
	})
})

describe("clockTime", () => {
	it("counts minutes and seconds, and hours past one", () => {
		expect(clockTime(0)).toBe("0:00")
		expect(clockTime(65.9)).toBe("1:05")
		expect(clockTime(3725)).toBe("1:02:05")
		expect(clockTime(-3)).toBe("0:00")
	})
})
