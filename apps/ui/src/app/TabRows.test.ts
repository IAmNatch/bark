import { FolderId, TabId } from "@bark/protocol"
import { describe, expect, it } from "vitest"
import { DropSlot } from "../pinned.ts"
import { carriedAs } from "./TabRows.ts"

describe("carriedAs", () => {
	it("keeps the look a tab was taken up in until the drag is over a place", () => {
		expect(carriedAs(null, "Favorite")).toBe("Tile")
		expect(carriedAs(null, "Pinned")).toBe("Row")
		expect(carriedAs(null, "Today")).toBe("Row")
	})

	it("is a tile over Favorites and a row over every other place", () => {
		expect(carriedAs(DropSlot.cases.Zone.make({ zone: "Favorite", index: 0 }), "Today")).toBe("Tile")
		expect(carriedAs(DropSlot.cases.Zone.make({ zone: "Today", index: 2 }), "Favorite")).toBe("Row")
		expect(carriedAs(DropSlot.cases.Pinned.make({ folder: null, index: 0 }), "Favorite")).toBe("Row")
		expect(carriedAs(DropSlot.cases.Onto.make({ tab: TabId.make("a") }), "Favorite")).toBe("Row")
		expect(carriedAs(DropSlot.cases.Into.make({ folder: FolderId.make("f") }), "Favorite")).toBe("Row")
	})
})
