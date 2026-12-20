import { TestHost } from "@effect/ui/testing"
import { Legacy as UI } from "@mapletechlabs/tessera/ui"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { runPlay } from "../test-play.ts"
import { TabLayout } from "./presentation.ts"

it("rejects required system controls on mount and update, and keeps optional hints off HTML", () =>
	runPlay(
		Effect.gen(function* () {
			const { host } = yield* TestHost.TestHost
			const required = { [UI.Presentation.key]: "system" }
			expect(() => host.createElement("ts:toggle", { annotations: required })).toThrow(
				/System presentation unavailable for ts:toggle/,
			)
			const node = host.createElement("ts:toggle", {})
			host.setProp(node, UI.ANNOTATIONS_PROP, {
				[UI.Presentation.key]: "adaptive",
				"apple.symbol": "bell",
			})
			if (node._tag !== "Element") throw new Error("Missing toggle")
			expect(node.attrs).not.toHaveProperty("data-annotations")
			expect(node.props).not.toHaveProperty("annotations")
			expect(() => host.setProp(node, UI.ANNOTATIONS_PROP, required)).toThrow(
				/System presentation unavailable for ts:toggle/,
			)
		}),
	))

it("uses the current tab layout independently of tint and restores a strip after removal", () =>
	runPlay(
		Effect.gen(function* () {
			const { host } = yield* TestHost.TestHost
			const node = host.createElement("ts:tabBar", {})
			if (node._tag !== "Element") throw new Error("Missing tab bar")
			const indicator = () =>
				node.children.find(
					(part) => part._tag === "Element" && part.attrs["data-ts-part"] === "indicator",
				)
			host.setProp(node, "tabs", [{ id: "a", label: "General", tint: "gray" }])
			expect(indicator()).toBeUndefined()
			host.setProp(node, "tabs", [{ id: "a", label: "General" }])
			host.setProp(node, UI.ANNOTATIONS_PROP, { [TabLayout.key]: "sidebar" })
			expect(node.attrs["aria-orientation"]).toBe("vertical")
			expect(indicator()).toBeDefined()
			host.setProp(node, UI.ANNOTATIONS_PROP, undefined)
			expect(node.attrs["aria-orientation"]).toBeUndefined()
			expect(indicator()).toBeUndefined()
		}),
	))
