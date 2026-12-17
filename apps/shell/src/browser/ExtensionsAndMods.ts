/**
 * Chrome extensions, Bark mods, Boosts, and live folders: owns `makeBoostPages`, `makeLiveFolderSync`,
 * extension pinning/install/approval/activation, and mod page context menus.
 */
import type { ExtensionAction, ExtensionInstallRequest, PageMenu } from "@bark/engine"
import { Desktop } from "@bark/engine/desktop"
import { installWarnings } from "@bark/engine/extension-manifest"
import { boostFor, ExtensionInstall, modCommand } from "@bark/protocol"
import { Context, Effect, Layer, Option, Predicate } from "effect"
import { makeBoostPages } from "../boost-pages.ts"
import { pageMods } from "../boosts.ts"
import { pinnedExtensionsFile, type Profile } from "../browser-model.ts"
import { GitHub } from "../github.ts"
import { makeLiveFolderSync } from "../live-folder-sync.ts"
import { savedPinnedExtensions } from "../saved.ts"
import { BrowserRuntime } from "./BrowserRuntime.ts"
import { PageLifecycle } from "./PageLifecycle.ts"
import { ProfileRegistry } from "./ProfileRegistry.ts"
import { SecondaryWindows } from "./SecondaryWindows.ts"
import { TabStore } from "./TabStore.ts"
import { WindowChrome } from "./WindowChrome.ts"

const MOD_MENU = "Bark mods"

export class ExtensionsAndMods extends Context.Service<ExtensionsAndMods>()(
	"bark/browser/ExtensionsAndMods",
	{
		make: Effect.gen(function* () {
			const runtime = yield* BrowserRuntime
			const chrome = yield* WindowChrome
			const profileRegistry = yield* ProfileRegistry
			const tabStore = yield* TabStore
			const pageLifecycle = yield* PageLifecycle
			const secondaryWindows = yield* SecondaryWindows
			const desktop = yield* Desktop
			// Ensure GitHub is present in layer context for makeLiveFolderSync.
			yield* GitHub

			const { runFork, write, tearingDown, publish } = runtime
			const { window, ui, overlays, menus } = chrome
			const { profiles, current } = profileRegistry
			const { tabs, active, ownerOf, select, openTab } = tabStore
			const { popOutMod } = secondaryWindows

			const boostPages = yield* makeBoostPages({
				tabs,
				active,
				ownerOf,
				write,
				publish,
				closeOverlay: overlays.close,
			})

			const liveFolderSync = yield* makeLiveFolderSync({
				window,
				profiles,
				tabs,
				currentProfile: current,
				write,
				publish,
				select,
				openTab,
				showMenu: menus.show,
				tearingDown,
			})

			const modMenuOf = (owner: Profile): PageMenu => ({
				label: MOD_MENU,
				items: owner.mods.views().flatMap((mod) => {
					const { id, name, ui: modUi } = mod.manifest
					return (modUi?.commands ?? []).flatMap((entry) =>
						entry.contextMenu === undefined || !modCommand(mod, entry.id)
							? []
							: [
									{
										label: name + " · " + entry.title,
										context: entry.contextMenu,
										run: () => {
											const next = owner.mods.find(id)
											if (next?.instance === mod.instance && modCommand(next, entry.id))
												popOutMod(owner, id, entry.id, entry.height)
										},
									},
								],
					)
				}),
			})

			const pageMenusSent = new WeakMap<Profile, string>()
			const sendPageMenus = () => {
				for (const owner of profiles) {
					const setPageMenu = Option.getOrUndefined(owner.session.setPageMenu)
					if (setPageMenu === undefined) continue
					const menu = modMenuOf(owner)
					const key = JSON.stringify([
						owner.mods.views().map((mod) => mod.instance),
						menu.items.map(({ label, context }) => [label, context]),
					])
					if (pageMenusSent.get(owner) === key) continue
					pageMenusSent.set(owner, key)
					setPageMenu(menu)
				}
			}

			const activateExtension = (action: ExtensionAction) =>
				current().session.extensions.activate(ui.page, action)

			const approveExtensionInstall = ({ name, manifest }: ExtensionInstallRequest) => {
				const warnings = installWarnings(manifest)
				return desktop
					.ask(window, {
						kind: "Question",
						message: `Add “${name}”?`,
						detail:
							warnings.length === 0
								? ""
								: `It can:\n${warnings.map((line) => `• ${line}`).join("\n")}`,
						buttons: ["Add Extension", "Cancel"],
						defaultButton: 0,
						cancelButton: 1,
					})
					.pipe(Effect.map((response) => response === 0))
			}

			const setExtensionPinned = (id: string, pin: boolean) => {
				const cur = current()
				const { pinned } = cur
				cur.pinned = new Set(pin ? [...pinned, id] : [...pinned].filter((each) => each !== id))
				if (!cur.private) write(pinnedExtensionsFile(cur), savedPinnedExtensions.write(cur.pinned))
				publish()
			}

			const toggleExtensionPinned = (id: string) => setExtensionPinned(id, !current().pinned.has(id))

			const installExtensionFromSettings = (id: string) => {
				const owner = current()
				if (
					Predicate.isTagged(owner.extensionInstall, "Installing") ||
					owner.session.extensions.has(id)
				)
					return
				owner.extensionInstall = ExtensionInstall.cases.Installing.make({ id })
				publish()
				void runFork(
					owner.session.extensions.install(id, { ask: true }).pipe(
						Effect.match({
							onSuccess: (): ExtensionInstall | null => null,
							onFailure: ({ cause }): ExtensionInstall | null =>
								ExtensionInstall.cases.Failed.make({
									id,
									message: cause instanceof Error ? cause.message : String(cause),
								}),
						}),
						Effect.map((next) => {
							owner.extensionInstall = next
							if (!tearingDown()) publish()
						}),
					),
				)
			}

			// Register hooks into PageLifecycle and ProfileRegistry.
			pageLifecycle.registerHooks({
				boostFrame: boostPages.boostFrame,
				hasPageModsOrBoost: (owner, url) =>
					boostFor(owner.boosts, url) !== undefined || pageMods(owner.mods.views(), url).length > 0,
				modMenuOf,
			})

			profileRegistry.registerHooks({
				onModsContentChanged: boostPages.updatePages,
				approveExtensionInstall,
			})

			return {
				boostPages,
				liveFolderSync,
				modMenuOf,
				sendPageMenus,
				activateExtension,
				approveExtensionInstall,
				setExtensionPinned,
				toggleExtensionPinned,
				installExtensionFromSettings,
			}
		}),
	},
) {
	static readonly layer = Layer.effect(this, this.make)
}
