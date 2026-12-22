import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { profileNamed } from "./profiles.ts"

const profile = (id: string, name: string, hidden = false) => ({ id, name, private: hidden })
const profiles = [
	profile("default", "Personal"),
	profile("p2", "Work"),
	profile("p3", "Client"),
	profile("p4", "client"),
	profile("private-1", "Private", true),
]
const idOf = (named: string) => Result.getOrThrow(profileNamed(profiles, named)).id
const whyNot = (named: string) => Result.getOrThrow(Result.flip(profileNamed(profiles, named)))

describe("profileNamed", () => {
	it("finds a profile by its name in any case, or by its id", () => {
		expect([idOf("Work"), idOf(" work "), idOf("p2")]).toEqual(["p2", "p2", "p2"])
	})

	it("names the profiles there are when none is called that, and never the Private one", () => {
		expect(whyNot("Wrok")).toBe("No profile Wrok. There is Personal, Work, Client, client")
		expect(whyNot("Private")).not.toContain("client, Private")
		expect(Result.isFailure(profileNamed(profiles, "private-1"))).toBe(true)
	})

	it("asks for an id when two profiles share the name", () => {
		expect(whyNot("Client")).toBe("2 profiles are called Client: pass the id state gives")
		expect(idOf("p4")).toBe("p4")
	})
})
