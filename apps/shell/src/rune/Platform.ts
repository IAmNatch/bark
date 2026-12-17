import type { linkInbox } from "../links.ts"
import { Context, type Effect, type Layer, type Option, type Scope } from "effect"
import type { BrowserState } from "@bark/protocol"
import type { NativeEngine } from "../engine/portable/native.ts"
import type { HostDesktop } from "../engine/portable/desktop.ts"
import type { developmentBrowser } from "../runtime.ts"
import type { SyncPlatform } from "../sync/host.ts"
import type { NativeBridgeDefinition } from "./NativeBridge.ts"
import type { CookieKey } from "../engine/cookie-store.ts"

type Ask = NativeBridgeDefinition["ask"]
type Write = NativeBridgeDefinition["write"]

/** Installed once per application. NativeBridge and the desktop it serves are fresh on each restart. */
export class RunePlatform extends Context.Service<
	RunePlatform,
	{
		readonly holdsQuit?: boolean
		readonly sidebarClock?: boolean
		readonly binary: string
		readonly incoming: ReturnType<typeof linkInbox>
		readonly profile: string
		/**
		 * Where an update's old Bark leaves its window's last frame (`macos/handoff.ts`), which the first native
		 * process of the new one opens behind (`RuneHandoff`). Only where the app updates itself.
		 */
		readonly handoff?: string
		readonly receiveLinks?: (root: string) => Effect.Effect<void, never, Scope.Scope>
		readonly checkProfile?: (root: string) => void
		readonly engines: readonly [NativeEngine, ...Array<NativeEngine>]
		readonly packaged?: HostDesktop["packaged"]
		readonly updater?: Parameters<typeof developmentBrowser>[3]
		readonly desktop: (
			bridge: NativeBridgeDefinition,
			attached: () => boolean,
			smoke: boolean,
		) => HostDesktop
		readonly sync?: (ask: Ask) => SyncPlatform
		/**
		 * The key the profiles' cookie stores in `root` are encrypted with: the login keychain's on macOS, a file the
		 * desktop's secret store seals on Windows and Linux. Without one, a key made for the run, which keeps nothing.
		 */
		readonly cookieKey?: (root: string) => Layer.Layer<CookieKey>
		readonly picture?: (ask: Ask, url: string, side: number) => Effect.Effect<Option.Option<string>>
		readonly menu?: (
			browser: { state: () => BrowserState; onChange: (listener: () => void) => () => void },
			write: Write,
		) => Effect.Effect<void, never, Scope.Scope>
		readonly alert?: (alert: string) => string | undefined
	}
>()("bark/rune/Platform") {}
