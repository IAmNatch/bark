import * as NodeServices from "@effect/platform-node/NodeServices"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { archivedFavicon, bringCookies, sidebarFavicon } from "./arc-import.ts"
import { ARC_KEY, ARC_PROFILES, writeArcCookies } from "./engine/trial/arc-fixture.ts"

describe("Arc's icons", () => {
	/** An Arc folder whose `cache` has an icon of `size` bytes for each id given. */
	const arcWith = (cache: string, icons: Record<string, number>) => {
		const dir = mkdtempSync(join(tmpdir(), "bark-arc-icons-"))
		mkdirSync(join(dir, cache))
		for (const [id, size] of Object.entries(icons))
			writeFileSync(join(dir, cache, createHash("md5").update(id).digest("hex")), Buffer.alloc(size, 1))
		return dir
	}

	it("keeps a pinned tab's big touch icon, and drops one past the sidebar's cap", () => {
		const dir = arcWith("SidebarItemsFaviconCache", {
			small: 600,
			touch: 16_500,
			huge: 32 * 1024 + 1,
		})
		try {
			const icon = sidebarFavicon(dir)
			expect(icon("small")).toMatch(/^data:image\/png;base64,/)
			expect(icon("touch")).toMatch(/^data:image\/png;base64,/)
			expect(icon("huge")).toBeNull()
			expect(icon("missing")).toBeNull()
		} finally {
			rmSync(dir, { recursive: true })
		}
	})

	it("keeps an archived tab's icon only up to the Archive's smaller cap", () => {
		const dir = arcWith("ArchiveItemsFaviconCache", {
			small: 8 * 1024,
			touch: 16_500,
		})
		try {
			const icon = archivedFavicon(dir)
			expect(icon("small")).toMatch(/^data:image\/png;base64,/)
			expect(icon("touch")).toBeNull()
		} finally {
			rmSync(dir, { recursive: true })
		}
	})
})

describe("bringCookies", () => {
	const HOME = { id: "home", title: "Home" }
	const WORK = { id: "work", title: "Work" }

	/** What `spaces` get of an Arc that keeps `cookies`, by its profiles' folders: `null` is Arc's own profile. */
	const broughtTo = async (
		cookies: Record<string, Record<string, string>>,
		spaces: ReadonlyArray<typeof HOME | null>,
		sidebar = readFileSync(ARC_PROFILES, "utf8"),
	) => {
		const dir = mkdtempSync(join(tmpdir(), "bark-arc-cookies-"))
		try {
			for (const [folder, sessions] of Object.entries(cookies)) writeArcCookies(dir, folder, sessions)
			const jars = spaces.map((): Record<string, string> => ({}))
			const result = await Effect.runPromise(
				bringCookies(
					dir,
					sidebar,
					ARC_KEY,
					spaces.map((space, at) => ({
						space,
						setCookie: ({ url, value }) =>
							Effect.sync(() => {
								jars[at]![new URL(url).host] = value
							}),
					})),
				).pipe(Effect.provide(NodeServices.layer)),
			)
			return { jars, ...result }
		} finally {
			rmSync(dir, { recursive: true })
		}
	}

	it("gives each space the sign-ins of its own Arc profile, and Default's where no space says", async () => {
		expect(
			await broughtTo(
				{
					Default: { "mail.example": "me", "news.example": "me" },
					"Profile 5": { "mail.example": "work" },
				},
				[HOME, WORK, null],
			),
		).toEqual({
			jars: [
				{ "mail.example": "me", "news.example": "me" },
				{ "mail.example": "work" },
				{ "mail.example": "me", "news.example": "me" },
			],
			cookies: 3,
			problems: [],
		})
	})

	it("says so for a space whose Arc profile isn't here, rather than sign it in as another", async () => {
		expect(await broughtTo({ Default: { "mail.example": "me" } }, [HOME, WORK])).toEqual({
			jars: [{ "mail.example": "me" }, {}],
			cookies: 1,
			problems: ["Work's sign-ins weren't imported: its Arc profile wasn't found on this Mac."],
		})
	})

	it("signs no space in as Default when Arc's sidebar cannot be read", async () => {
		expect(await broughtTo({ Default: { "mail.example": "me" } }, [WORK, null], "")).toEqual({
			jars: [{}, { "mail.example": "me" }],
			cookies: 1,
			problems: ["Work's sign-ins weren't imported: its Arc profile wasn't found on this Mac."],
		})
	})

	it("still brings the other profiles' when one cannot be read", async () => {
		const { jars, cookies, problems } = await broughtTo({ "Profile 5": { "mail.example": "work" } }, [
			HOME,
			WORK,
		])
		expect(jars).toEqual([{}, { "mail.example": "work" }])
		expect(cookies).toBe(1)
		expect(problems).toEqual([expect.stringMatching(/^Couldn't read Arc's cookies/)])
	})
})
