import { TestHost } from "@effect/ui/testing"
import { UI } from "@mapletechlabs/tessera"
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

it("refuses an unavailable field action and tab reordering without changing the existing tab bar", () =>
	runPlay(
		Effect.gen(function* () {
			const { host } = yield* TestHost.TestHost
			expect(() => host.createElement("ts:textField", { copyable: true })).toThrow(/textField.copyable/)
			const field = host.createElement("ts:textField", {})
			expect(() => host.setProp(field, "copyable", true)).toThrow(/textField.copyable/)
			const tabs = host.createElement("ts:tabBar", {})
			host.setProp(tabs, "tabs", [{ id: "a", label: "General" }])
			host.setProp(tabs, UI.ANNOTATIONS_PROP, { [TabLayout.key]: "sidebar" })
			expect(() => host.setEvents(tabs, { move: "move" }, () => true, {})).toThrow(/tabBar.move/)
			if (tabs._tag !== "Element") throw new Error("Missing tab bar")
			expect(tabs.attrs["aria-orientation"]).toBe("vertical")
		}),
	))

it("raises checked from a mixed checkbox and ignores events while the control is parked", () =>
	runPlay(
		Effect.gen(function* () {
			const { host } = yield* TestHost.TestHost
			const root = host.createElement("div", {})
			const node = host.createElement("ts:toggle", { style: "checkbox" })
			if (node._tag !== "Element") throw new Error("Missing checkbox")
			const changes: unknown[] = []
			host.setEvents(
				node,
				{ change: "change" },
				(_, __, payload) => {
					changes.push(payload)
					return true
				},
				{},
			)
			host.insertBefore(root, node, undefined)
			host.setProp(node, "checked", true)
			host.setProp(node, "indeterminate", true)
			const press = () => node.dispatch?.("click", node.handlers.click!, {})
			expect(node.attrs["aria-checked"]).toBe("mixed")
			expect(press()).toBe(true)
			host.insertBefore(host.createContainer!(), node, undefined)
			expect(press()).toBe(false)
			host.setProp(node, "indeterminate", undefined)
			host.insertBefore(root, node, undefined)
			expect(node.attrs["aria-checked"]).toBe("true")
			expect(press()).toBe(true)
			expect(changes).toEqual([{ checked: true }, { checked: false }])
		}),
	))
