# Chrome extensions

Chrome extensions run on Bark's Chromium pages. WebKit pages run none: a site that `site-engines.ts`
sends to WebKit gets no content scripts and no blocking, and an extension's popup cannot see it.

Chromium in Bark is CEF 158 (Chromium 158.0.8127.108). What follows is what CEF gives, what Bark builds
on it, and what it cannot do.

## What CEF 158 has

CEF removed its own extension API (`CefRequestContext::LoadExtension`, `cef_extension.h`) when it went
to Chrome's runtime. Its headers and the `cef` crate have nothing for extensions now. Chrome's own
extension system still runs inside it, once per Chrome profile (a request context with a `cache_path`):
it loads extensions, runs their service workers and content scripts, and keeps them across launches.
Nothing in CEF reaches it, so Bark goes through Chrome's own pages.

Every Bark page is a CEF browser inside a view of Bark's window. On macOS a browser given a parent view
is always Alloy-style (`cef_types_mac.h`), and Chrome's extension system treats an Alloy browser as half
a tab:

- Content scripts run in it, `declarativeNetRequest` rules apply to it, and an extension's messages
  from it carry a tab id (`sender.tab.id`). `tabs.get`, `tabs.update` and `tabs.sendMessage` work with
  that id.
- It is in no window (`windowId` -1). `tabs.query`, `windows.*` and the tab events
  (`tabs.onActivated`, `onUpdated`, `onCreated`) never see it.
- Chrome's UI for extensions is a Chrome window's: its toolbar, its popups, its install prompt, its
  context menu items and its side panel. An Alloy browser has none of it, and Alloy pages refuse
  `chrome://extensions`.

The DevTools protocol's `Extensions` domain (`loadUnpacked`, `uninstall`, `triggerAction`) only runs on
the browser target, which a page's session cannot reach, and it loads into the default profile only.

## How Bark runs them

`apps/shell/native/chromium/src/extensions.rs` keeps one hidden Chrome-style browser per profile, open on
`chrome://extensions` (a top-level window at -10000,-10000, `hidden`). Its page has
`chrome.developerPrivate` and `chrome.management`, which list, load, turn on or off and remove
extensions. `developerPrivate.loadUnpacked` asks for a folder with a file dialog, which the keeper
answers itself (`on_file_dialog`). The shell asks with `op: "extensions"` and one of `list`, `load`,
`remove` or `enable`. A profile without extensions makes no keeper.

`apps/shell/src/engine/chromium/extensions.ts` is the `Extensions` contract on top of it:

- **Installing from the Chrome Web Store.** The shell downloads the package from the store's update
  service, reads the CRX (`crx.ts`) and checks its signatures as Chrome does for the store (every
  proof holds, the developer's RSA key makes the id, and the store's own ECDSA key signed it; CRX2 is
  refused), shows the person what it asks for (`approveInstall`), unpacks it
  into `<profile>/Extensions/<id>/<version>_0` with the store's public key in the manifest's `key`, and
  loads that folder. The key keeps the store's id, which native messaging hosts and the sites that
  talk to an extension know it by. The store's signatures (`_metadata/`) are left out, as Chrome
  refuses them in an unpacked folder. Settings installs by id or store address; the Arc import installs
  Arc's store extensions this way.
- **Starting.** Chrome remembers what it loaded. As a profile starts, the shell loads any folder in
  its `Extensions` that Chrome lost, and the lender's for the Private profile.
- **Listing, turning on or off, removing.** Read from Chrome each time something changes; removing an
  extension removes its folder too.
- **Toolbar buttons and popups.** A click opens the extension's popup page in a Chromium view of the
  profile that the browser puts over its window, hanging from the button, sized to its content
  within Chrome's 25–800 by 25–600. It closes on a press in a page, another tab, another profile, a
  second click of its button or `window.close()`. Before its own scripts run, the popup is given
  `tabs.query`, `windows.getCurrent` and `windows.getLastFocused` answered from Bark's tabs
  (`popup-script.ts`), with the tab it was opened over active. An extension that declares `activeTab`
  is also told that tab's address and title, as Chrome's grant would show them; one that does not is
  told only what `tabs.get` gives it, as in Chrome.
- **Tab ids.** CEF does not say which id Chrome's extensions know a Bark tab by. Bark's own small
  extension (`tab-ids.ts`) is written into each profile with extensions and left out of the list. As a
  popup opens, Bark gives each tab's page a fresh random token; the extension's content script hands it
  to its service worker, and Chrome tells the worker which tab sent it. The popup asks the worker which
  tab each token came from. The id never comes from the page itself: a page can keep its token back and
  have no id, but cannot take another site's tab's, whose token it never sees.
- **Tabs an extension opens.** `tabs.create`, `windows.create`, `runtime.openOptionsPage` and a welcome
  page on install open in the keeper's hidden window. The keeper sends each address to the shell, which
  opens it as a tab of Bark's, and closes Chrome's.
- **Native messaging.** Chrome looks for host manifests in `NativeMessagingHosts` in its user data
  folder, which is Bark's `Chromium` folder. As extensions start, and as one is installed or removed,
  the shell copies there the manifests in Chrome's, Chromium's, Arc's, Brave's and Edge's folders that
  name an extension the person installed in Bark (`allowed_origins`), so a host an app installed for
  them starts for the same extension in Bark. One naming none is not copied, and a copy whose extension
  has gone is removed.

## Checked

In a dev run of the Rune app (CEF 158.0.7):

- uBlock Origin Lite (`ddkjiahejlhfcafbddmgiahcphecmpfh`) installed from the store, with its store id,
  and was enabled after a restart. Its rules blocked `pagead2.googlesyndication.com` in a Bark tab while
  `example.com` loaded. Its welcome page opened as a Bark tab.
- Its popup opened at 273 by 223, showed `example.org`, filtering mode "optimal" and its controls, and
  its `tabs.query({ active: true, currentWindow: true })` gave the Bark tab's id and address.
- An unpacked extension in the profile's `Extensions` folder loaded as the profile started, and its
  `runtime.sendNativeMessage` reached a test host through a manifest in `Chromium/NativeMessagingHosts`
  and got its answer back.

## What does not work

- **Extensions on WebKit pages.** None run there.
- **A button without a popup.** `action.onClicked` is sent by Chrome's toolbar, and there is no API to
  send it; such a button says so when clicked. So do the extension's own toolbar menu and its keyboard
  shortcuts (`commands`).
- **`activeTab`.** Bark's button grants nothing. A popup that declares it is told the active tab's address and title, but
  an extension that scripts the page or reads its contents through `activeTab` alone is refused, unless
  it has host permission for the site.
- **What Chrome draws.** Badges, `action.setIcon`, `action.setPopup` (the manifest's popup is shown),
  `contextMenus` items, the side panel (`chrome.sidePanel`), install prompts from the Web Store's own
  "Add to Chrome" button and Chrome's extension error log. Bark lists no menu items, no side panels and no
  logs for Chromium.
- **`tabs.query` outside a popup.** A service worker that queries tabs sees only the keeper's hidden
  page; tab events never fire for Bark's tabs. Extensions that track tabs from their worker (tab
  managers, session savers) do not work.
- **Updates.** Chrome does not update an unpacked extension. Installing it again takes the store's
  latest version.
- **Hosts that check the browser.** Some native hosts accept only browsers they know by their code
  signature (1Password's does); those refuse Bark's Chromium.
- **A tab loaded before its profile's extensions.** It has no id for a popup until it loads again.
