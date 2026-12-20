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

it("distinguishes a requested scroll from verified row placement", () =>
	runPlay(
		Effect.gen(function* () {
			const { host } = yield* TestHost.TestHost
			const commands = yield* UI.Host
			const list = host.createElement("ts:list", {})
			const row = host.createElement("ts:item", {})
			host.setProp(row, UI.KEY_PROP, "match")
			host.insertBefore(list, row, undefined)
			yield* commands.scrollTo(list, { to: "start" })
			yield* commands.scrollTo(list, { key: "match" })
			expect(yield* Effect.flip(commands.scrollTo(list, { key: "missing" }))).toMatchObject({
				command: "scrollTo",
			})
			expect(
				yield* Effect.flip(commands.revealRow(list, { key: "match", center: true })),
			).toMatchObject({
				command: "revealRow",
				reason: "post-scroll measurements unavailable",
			})
		}),
	))
