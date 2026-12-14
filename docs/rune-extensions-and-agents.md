# Extensions and agent control on Rune (design)

The Electron build had both. Its extensions came from `electron-chrome-extensions` on Chromium, and agent
control spoke the DevTools protocol to Chromium pages. Rune's pages are WKWebViews, so neither carries over.
This is the plan to bring both back on WebKit. Neither exists yet: `platform.ts` answers "Extensions
unavailable", and `HOST_LIMITS` in `apps/ui/src/rune/main.ts` leaves out `AgentControl`.

## Agent control

### What it needs

Agent control (`packages/control`, and `apps/shell/src/control/*`, which went with the Electron shell in
`f037b2f` and comes back from `f037b2f^`) does most of its work in an injected page
script (`control/page-script.ts`: the snapshot, refs, filling, waiting). It reaches the page through
`Page.devTools` (`packages/engine`, the `DevTools` interface) with a narrow set of commands:

| Protocol command                                                   | Used for                         | WebKit equivalent                                                                                                                         |
| ------------------------------------------------------------------ | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `Page.createIsolatedWorld`, `Runtime.evaluate`, `DOM.describeNode` | run the page script apart        | `callAsyncJavaScript(_:arguments:in:in:)` in a `WKContentWorld` of Bark's own; `WKFrameInfo` per frame                                    |
| `Page.getFrameTree`, `Target.setAutoAttach` / attached / detached  | frames and popups                | `WKNavigationDelegate` frame info; popups through `WKUIDelegate.createWebViewWith`, which Bark already turns into tabs                    |
| `Page.captureScreenshot`, `Page.getLayoutMetrics`                  | pictures                         | `WKWebView.takeSnapshot(with:)` (a rect, a scale, `afterScreenUpdates`); sizes from the page script                                       |
| `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`, `insertText` | trusted clicks and typing        | synthesized `NSEvent`s sent to the web view (trusted, as a person's); `insertText` through `NSTextInputClient`                            |
| `Page.javascriptDialogOpening` / `handleJavaScriptDialog`          | alerts, confirms, prompts        | `WKUIDelegate` `runJavaScriptAlertPanel…`, `…ConfirmPanel…`, `…TextInputPanel…`: answer from a queued agent decision                      |
| `DOM.setFileInputFiles`                                            | uploads                          | `WKUIDelegate.runOpenPanelWith`: hand over files the agent staged for that tab, instead of showing the panel                              |
| `Emulation.setDeviceMetricsOverride`, `setUserAgentOverride`       | device screenshots, styled shots | a hidden offscreen `WKWebView` of the device's size with `customUserAgent`; `pageZoom` for the pixel ratio                                |
| `Emulation.setTouchEmulationEnabled`, `setScrollbarsHidden`, focus | device fidelity                  | no touch emulation in WebKit: inject `ontouchstart` and the `pointer: coarse` media override in the page script; scrollbars hidden by CSS |

### Plan

1. **Implement `DevTools` for WebKit pages** in the portable engine (`engine/webkit`). Expose one native
   call per row of the table through the WebKit bridge, and map the protocol method names the control code
   sends onto them. This lets `control/pages.ts` stay unchanged, and the same tests run against both.
   Anything without an equivalent should fail with a `ControlError` naming it, not hang.
2. **Serve the control socket from the Rune shell.** `browser.ts`' `toggleAgentControl` and the socket in
   `packages/control` are engine-free already. Drop `AgentControl` from `HOST_LIMITS` once step 1 passes
   `control`'s tests.
3. **Ship `bark` in the bundle.** Put the CLI in the Rune `.app` at `Contents/Resources/bark`, as the
   Electron app did, so **Install Command Line Tool…** and `bark launch` work unchanged.
4. **Verify with the CLI end to end:** `snapshot -i`, `click`, `fill`, `fill-form`, dialogs, uploads,
   background-tab screenshots, `screenshots -d mobile,laptop` and `shot`. Check the timings in
   `docs/agents.md` (four devices in about 400 ms) against WebKit.

### Risks

- **Background tabs.** WebKit may throttle a hidden web view's timers and rendering. Screenshots of
  background tabs need `afterScreenUpdates: true` on a view kept attached offscreen, as Bark already does
  for snapshots.
- **Cross-origin iframes.** These run in other processes. `callAsyncJavaScript(in: frame)` reaches them,
  but they have to be enumerated as navigations report them.
- **Trusted input.** Synthesized `NSEvent`s go through the window. A tab that isn't front-most needs
  `WKWebView` event methods called directly. Test it on sites that check `isTrusted`.

## Extensions

### The platform

WebKit has run WebExtensions since macOS 15.4 through `WKWebExtension`, `WKWebExtensionContext` and
`WKWebExtensionController`: the same API Safari uses. It takes Manifest V2 and V3 with service workers,
content scripts, the `action` popup, `storage`, `tabs`, `windows`, `scripting`, `declarativeNetRequest`,
`webNavigation`, `contextMenus`, `commands`, `alarms` and `cookies`. The host provides tabs and windows by
adopting `WKWebExtensionTab` and `WKWebExtensionWindow`, and controls permissions through the controller's
delegate.

### Plan

1. **Load an unpacked extension.** Create a `WKWebExtensionController` per profile, matching Bark's
   per-profile data store. Give every Bark page's configuration that controller, and load an extension
   directory through `WKWebExtension(resourceBaseURL:)` into a context. Make Bark tabs and windows adopt
   `WKWebExtensionTab` and `WKWebExtensionWindow`: active state, URL, title, index, and open, close, select
   and reload. Fire `didActivateTab`, `didOpenTab` and `didCloseTab` from Bark's tab model. These are the
   same moments the `Extensions` interface's `tabAdded`, `tabSelected` and `tabRemoved` already mark.
2. **Install from the Chrome Web Store.** The Electron build downloads a CRX
   (`engine/electron/extension-install.ts`). Keep its download and approval flow (`approveInstall`), then
   unpack the CRX to the profile's extensions folder and load it as in step 1. Each permission request
   goes to `webExtensionController(_:promptForPermissions:…)` and is answered with Bark's existing install
   prompt.
3. **Implement the `Extensions` contract** (`packages/engine`, `Engine.ts:557`): `list`, `has`, `icon`
   (from `WKWebExtension.icon(for:)`), `install`, `uninstall`, `changes`, `activate` (the action, with
   `WKWebExtensionAction`'s popup web view shown in Bark's popover), and `menuItems` (`menuItems(for:)` on
   the context).
4. **Native messaging.** WebKit sends `runtime.sendNativeMessage` and `connectNative` to the host's
   delegate, not to Chrome's host manifests. Implement the delegate to read Chrome's `NativeMessagingHosts`
   manifests (`~/Library/Application Support/Google/Chrome/NativeMessagingHosts` and Chromium's), spawn
   the named host, and frame messages with a 4-byte length. Carry over the lessons in
   `docs/extensions.md`: frame by bytes, keep the worker alive while a port is open, and close the host
   with its port. This is what 1Password and Bitwarden desktop pairing need.
5. **Side panels.** `WKWebExtension` has no `sidePanel` API. Options:
    - Inject a `chrome.sidePanel` polyfill as a main-world script in extension pages, as the Electron
      `side-panel-preload.ts` did, talking to the host over `runtime.sendNativeMessage` to a reserved
      Bark-internal host name.
    - Leave side-panel extensions unsupported at launch.

    Decide after step 3, by testing which of Settings' one-click extensions need it.

6. **Check the extension table again.** Re-run the matrix in `docs/extensions.md`: uBlock Origin Lite,
   1Password, Bitwarden, Dark Reader, Grammarly, React Developer Tools and Vimium. Record what WebKit
   changes.

### Risks

- **macOS 15.4 or later.** On anything older, extensions are unavailable: say so in Settings, don't fail
  silently.
- **API gaps.** Chrome-only APIs (`chrome.debugger`, `sidePanel`, `offscreen`, parts of `identity`) aren't
  in WebKit. Extensions that need them will break, as they do in Safari.
- **Content blockers.** These can use `declarativeNetRequest`, or `WKContentRuleList` compiled once per
  profile, which is faster for uBlock-style lists.

## Order

Do agent control first. It is self-contained, needs no new OS version, and its CLI tests already exist.
Then extensions, steps 1 to 3 (load, install and the contract), then native messaging, then side panels.
