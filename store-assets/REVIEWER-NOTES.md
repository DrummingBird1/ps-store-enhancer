# Notes for store reviewers (Chrome Web Store, Firefox Add-ons, Edge Add-ons)

Copy/paste the block below into the **"Notes for reviewer"** field in the Chrome Web Store Developer Dashboard (Privacy practices tab → Permissions justification → there's a "Notes" field at the bottom of the page, or under "Account → Notes for review").

---

## How to fully test PS Store Enhancer (formerly GameDeals+)

### Quick test (no account needed — covers ~90% of functionality)

1. Install the extension.
2. Open https://store.playstation.com (any region).
3. Navigate to any game page, e.g. https://store.playstation.com/en-us/concept/10000091 (God of War Ragnarök).
4. Verify on the product page:
   - **Metacritic (PC) and Steam rating badges** appear in a row under the buy button (colored: green/yellow/red) when CheapShark has scores for the game.
   - **Price Insight card** is injected below the buy button: a "buy now or wait" line (on a first visit: "Not enough data yet"), the PlayStation price of this page, and the lowest PC price ever (with its date) and today's cheapest, both from CheapShark. It contains no estimated or generated data.
   - **Cross-platform comparison** table appears showing Steam/Epic/GOG prices for the exact game (USD, fetched from the CheapShark API, converted to the chosen currency).
   - **Trophy / completionist info** card appears for known titles (difficulty, hours, playthroughs).
   - **"Mark as owned" button** is visible.
5. Press **Add to Wishlist**, then **Set a price target** and choose "it goes on sale, at any price" or an amount
   above the current price. The target is saved and the extension says it is already met. With a lower amount, the
   local notification appears when a later reading of the price reaches it.
6. Open the extension popup → **Open the full list**: the wishlist, owned games and price history page. Paste a few
   store links under "add games" to add several at once.
7. Open the extension popup → toggle "Hide DLC & Expansions" → reload the page → DLC items in search are hidden.
8. Open the extension options page → verify the settings panel loads in your browser language.

All of the above works **without any account or sign-in**.

### Optional: PSN Library Sync (Advanced — not required for review)

The PSN integration is an **opt-in advanced feature**, clearly labeled "Optional" throughout the UI. **Reviewers do NOT need to test this** to verify the extension works.

If you want to test it, it requires:
1. An active Sony PlayStation Network account.
2. Manually obtaining an NPSSO token by signing in to PSN and visiting `https://ca.account.sony.com/api/v1/ssocookie`.
3. Pasting that 64-character token into the extension's settings.

If you enter an invalid/expired NPSSO, the extension shows a friendly error:
> "Could not connect to PSN. Make sure your NPSSO token is fresh (they expire after ~60 days). All other extension features still work normally."

This error is **expected behavior** when no valid PSN session exists — it is NOT a broken feature.

### Why we use `cookies` permission

The optional PlayStation connection needs three cookie operations, all on one cookie (`npsso`, Sony's sign-in token), and only after the user presses a connect button in Settings:

1. **Read** it, when the user presses "Auto-detect" (on `ca.account.sony.com` and `store.playstation.com`), and before step 2 to remember the user's own value.
2. **Set** it on `ca.account.sony.com` for the moment of the sign-in request, because Sony's authorization endpoint reads it from there.
3. **Put the user's own cookie back** (or remove ours when there was none) as soon as the request ends. If the browser stops the worker in between, the next start does it.

The token is never written to disk, never shown to a page and never logged. What remains afterwards is Sony's access and refresh tokens, in `storage.session` (memory), so the connection ends when the browser closes. Only if the user turns on "Keep me connected after the browser closes" is the refresh token kept in `storage.local`, which is closed to content scripts (`setAccessLevel`); where a browser cannot close it, it stays in memory. "Disconnect" deletes all of it. No other cookie is read or changed.

**App identity (v2.7.1):** Sony offers no client registration for third-party extensions, so the sign-in and token requests are made with the same public OAuth client identifiers that Sony's own PlayStation mobile app uses — the identifiers published by the open-source [psn-api](https://github.com/achievements-app/psn-api) project (MIT). They identify the app, not the user, and no user credential is embedded in the extension. Versions up to 2.7.0 used a wrong client id and could never complete the sign-in; v2.7.1 fixes that.

### Why we use these host permissions

| Host | Use |
|------|-----|
| `store.playstation.com` | Content-script injection (UI enhancements on product pages). Also, only after the user says yes to "Check your wishlist pages once a day?" (off by default), the service worker fetches once a day the saved page of each wishlisted game (no cookies, `credentials: omit`, at most 20 pages a day) and reads its price. "Check prices now" reads the same pages once, on the user's click. When the user adds games by link without a name, the same request reads the game's name. |
| `ca.account.sony.com` | Optional PSN OAuth authorization (only when user opts in) |
| `m.np.playstation.com` | Optional PSN library/trophy API (only when user opts in) |
| `cheapshark.com` | Public REST API for cross-platform game prices, the all-time low and Metacritic/Steam ratings (no auth) |
| `api.frankfurter.dev` | Daily currency exchange rates (no auth, public ECB-backed API) |

**Pictures are the one other thing the browser loads from other servers.** They are plain `<img>` loads, not `fetch()` calls, so
their servers are neither in `host_permissions` nor in the network log, and the loads need no permission: (1) the thumbnails in the
live-search dropdown on store pages, whose address is the `thumb` field of CheapShark's answer (mostly Steam's image CDN,
`shared.fastly.steamstatic.com`; for some games another shop's image server), only while *Live Search Suggestions* is on;
(2) the PSN avatar on the Settings page, at the address Sony's profile API returns, only while PSN is connected. The extension
adds nothing to these requests (no token, no account detail, no search text). The privacy policy discloses both under "Pictures".

### Optional permission: `webRequest` (new in v2.7)

Declared under `optional_permissions`, so it is **not granted at install and triggers no install warning**. It is requested at runtime, from the **Connect** button click, when a user connects PSN, because Chrome hides Sony's sign-in redirect from extensions (`fetch(..., {redirect: "manual"})` returns an opaque response). When granted, non-blocking `onHeadersReceived` and `onBeforeRedirect` listeners restricted to `https://ca.account.sony.com/*` read the authorization code from that one redirect (the `Location` header of Sony's response). Chrome only delivers these events for the service worker's own requests to listeners that exist when the worker starts, so the listeners are attached at start-up (and when the permission is granted); they ignore everything except the extension's own request (`tabId` -1) while a PSN connect is running, keep the code in memory only until the connect ends, and never log it. Reviewers do not need to exercise it.

### Permission: `declarativeNetRequestWithHostAccess` (new in v3.0.0)

Chrome shows no install warning for this permission (it only works on hosts the extension already has access to). It is used for exactly one session rule: remove the `Origin` request header from the extension's own (non-tab) POST requests to `https://ca.account.sony.com/api/authz/v3/oauth/token`. Sony's token endpoint answers 403 to any request that carries the extension's `Origin: chrome-extension://…` header and works without it (this is how Sony's own PlayStation app and the open-source psn-api client call it), and `fetch()` does not let a script omit that header. The rule blocks nothing, redirects nothing and changes no other header or URL. It is only used when a user connects PSN or when the saved sign-in is refreshed.

Also new in v2.7: the PSN sign-in now **restores the user's previous `npsso` cookie** after every attempt (it used to leave the pasted token behind).

### Why we use `storage` and `alarms`

- **`storage`** — everything the extension remembers stays on the device: settings, the owned-games list, the wishlist (with the priority, groups and release date the user or the game's page gave it), the purchases and monthly budget the user enters, cached API answers, and the diagnostics and network logs (host and path only). Recorded prices are in the extension's own IndexedDB database. Nothing is synced to a server of ours.
- **`alarms`** — four background timers: the PSN library sync (every 2 hours, only when PSN is connected), expired-cache cleanup (every 6 hours), the weekly digest (only if chosen) and the daily wishlist check. The daily check asks CheapShark only about games with a PC target (the user's own "Check prices now" asks about every wishlisted game), and reads PlayStation Store pages only after the user agreed.

### Why we added `notifications` and `contextMenus` (new in v2.3)

- **`notifications`** — used solely by the Wishlist feature: when a price the browser reads (on a store page, or in the optional daily check) reaches the target the user set, a single local desktop notification is shown. The same local notification also tells of a wishlisted game's release day and of a drop in a wishlisted pre-order's price; the release date and the pre-order mark are read from the game's own store page. No remote push, no analytics, no third-party services.
- **`contextMenus`** — adds a single right-click menu item ("Find on PS Store Enhancer price compare") that only appears on `store.playstation.com` and only when text is selected. Selecting it opens CheapShark with the selected text as a search query. The item is hidden while "Compare with PC prices" is off.

### Bundled font, `web_accessible_resources`, "Report a problem" (v3.0.0)

- **Font.** Rubik (SIL Open Font License 1.1, licence text in `fonts/OFL.txt`) ships inside the package as five
  `woff2` subsets (about 110 KB). The pages load them with `fonts.css`; the cards on store pages load them with
  `fonts-content.css`, which names the files by the extension's own URL and needs `fonts/*.woff2` in
  `web_accessible_resources` for `https://store.playstation.com/*` (the existing entry for `styles.css`,
  `data/trophies.json` and the locale files). The font is read from the package and is never downloaded: no font,
  script or stylesheet is requested from a server.
- **Report a problem.** A button in the popup and in Settings → Diagnostics. On a click it copies the version, the
  browser string and the local diagnostics log (tokens and codes are redacted when written) to the clipboard and
  opens `https://github.com/DrummingBird1/ps-store-enhancer/issues/new?template=bug_report.yml` in a new tab. The
  user pastes the text into the form; nothing from the log is put in the address and nothing is sent by the extension.

### Single purpose

The extension's single purpose is enhancing the PlayStation Store website with price intelligence, review scores, trophy information, and search filters to help users make informed purchasing decisions. (Wishlist alerts, the share link, collapsible cards and the diagnostics log all serve that same purpose; none sends user data anywhere.)

### Firefox Add-ons (AMO)

- The code in the package is the source: plain JavaScript, no bundler, no minified files, no libraries.
- `python scripts/build.py --target firefox` makes the package from `extension/`. It only changes the manifest (event page
  instead of a service worker, the Gecko id, the data collection permissions); the script lists every change.
- The data collection permissions match what is described above: the names of opened games and store search text for
  CheapShark, and the optional Sony sign-in, which is asked for when the user connects.

### Compliance summary

- ✅ Manifest V3
- ✅ No remote code execution (no `eval`, no `Function()`, no external script injection)
- ✅ No analytics, no tracking, no ads. Game names and store search text go to CheapShark to find prices; one setting ("Compare with PC prices") turns that off
- ✅ All user data stored locally (`chrome.storage` and IndexedDB)
- ✅ Privacy policy hosted at: https://drummingbird1.github.io/ps-store-enhancer/privacy-policy.html
- ✅ All declared permissions are actually used in the code
- ✅ Source code available on request

Thank you for reviewing!
