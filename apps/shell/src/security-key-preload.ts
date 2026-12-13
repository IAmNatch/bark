import { Channel } from "@bark/protocol/channels"
import { contextBridge, ipcRenderer } from "electron"
import { installSecurityKeys } from "./engine/webauthn/page.ts"

if (process.isMainFrame && location.protocol === "https:") {
	// SAFETY: Electron proxies the installer returned by the self-contained function in the main world.
	const install = contextBridge.executeInMainWorld({ func: installSecurityKeys }) as ReturnType<
		typeof installSecurityKeys
	>
	install((request) => ipcRenderer.invoke(Channel.securityKey, request))
}
