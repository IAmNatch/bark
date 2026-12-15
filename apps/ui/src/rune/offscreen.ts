import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Schema } from "effect"
import { Input, type Patch } from "./Host.ts"

const scene = Schema.decodeUnknownSync(
	Schema.fromJsonString(
		Schema.Struct({
			elements: Schema.Array(
				Schema.Struct({
					key: Schema.optional(Schema.NullOr(Schema.String)),
					rect: Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]),
				}),
			),
		}),
	),
)
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Input))

// Run the same Rune layout and hit testing when the window server isn't presenting.
// Keep only live nodes, so even long playtests don't have to replay the patch history.
export const offscreenInput = (binary: string) => {
	const nodes = new Map<number, Patch["put"][number]>()
	const runFixture = (id: number, { width, height }: { width: number; height: number }, tap: boolean) => {
		const dir = mkdtempSync(join(tmpdir(), "bark-hit-"))
		try {
			const script = join(dir, "input.json")
			writeFileSync(script, JSON.stringify(tap ? [{ t: 0.1, type: "tap", key: String(id) }] : []))
			const run = spawnSync(
				binary,
				[
					"--fixture",
					"--script",
					script,
					// The tap starts at 100 ms and releases at 180 ms. Capture after
					// release instead of rendering Rune's extra second of idle frames.
					...(tap ? ["--at", "0.25"] : []),
					"--size",
					width + "x" + height,
					"--scale",
					"2",
					"--tree",
					join(dir, "scene.json"),
				],
				{
					input: JSON.stringify({ put: [...nodes.values()], drop: [] }) + "\n",
					encoding: "utf8",
					timeout: 5000,
				},
			)
			if (run.status !== 0) {
				const reason = run.error?.message ?? run.signal ?? "exit " + run.status
				throw new Error(`Rune fixture for node ${id} failed (${reason})\n${run.stderr}`, {
					cause: run.error,
				})
			}
			const rect = scene(readFileSync(join(dir, "scene.json"), "utf8")).elements.find(
				(el) => el.key === String(id),
			)?.rect
			if (
				!rect ||
				rect[2] <= 0 ||
				rect[3] <= 0 ||
				rect[0] < -1 ||
				rect[1] < -1 ||
				rect[0] + rect[2] > width + 1 ||
				rect[1] + rect[3] > height + 1
			)
				throw new Error(
					"Missing or clipped " +
						nodes.get(id)?.attrs.class +
						" " +
						JSON.stringify(rect) +
						" in " +
						width +
						"x" +
						height,
				)
			return run.stdout
		} finally {
			rmSync(dir, { recursive: true, force: true })
		}
	}
	return {
		update(patch: Patch) {
			for (const id of patch.drop) nodes.delete(id)
			for (const node of patch.put) nodes.set(node.id, node)
		},
		check: (id: number, size: { width: number; height: number }) => {
			runFixture(id, size, false)
		},
		click(id: number, size: { width: number; height: number }) {
			const stdout = runFixture(id, size, true)
			const events = stdout
				.split("\n")
				.filter((l) => l.startsWith("event "))
				.map((l) => decode(l.slice(6)))
			const hit = events.find(
				(e) => e.kind === "click" || e.kind === "input" || e.kind === "pointerdown",
			)
			if (!hit || hit.id !== id) throw new Error("Rune missed " + id + ": " + stdout)
			return hit
		},
	}
}
