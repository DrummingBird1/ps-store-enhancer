# PS Store Enhancer — Privacy Policy

Last updated: December 2026 · Formerly known as GameDeals+, then PS Store Insight

## Overview {#overview}

PS Store Enhancer (formerly GameDeals+, then PS Store Insight) is a browser extension that enhances the PlayStation Store website. Your privacy is important to us. This policy explains what data the extension accesses, how it's used, and how it's stored.

## Data We Collect {#data-we-collect}

<!-- table: Data the extension stores -->
| Data | Purpose | Storage |
|---|---|---|
| User preferences | Filter toggles, region, language settings | Local (chrome.storage.sync) |
| PSN access and renewal keys | Only if you connect PSN. They are what Sony returns after the sign-in, and are used to ask Sony for your library and trophies. | In memory (chrome.storage.session), gone when the browser closes. The renewal key is kept on this device (chrome.storage.local) only if you turn on *Keep me connected after the browser closes*. |
| Game library | Showing owned games, hiding them from search | Local (chrome.storage.local) |
| Manually added games | User's custom owned games list, and games the store's own page showed as owned | Local (chrome.storage.local) |
| Wishlist | Game titles and store addresses, your targets, optional notes, the priority and groups you give a game, the last prices seen (PlayStation Store price and cheapest PC price), and the release date and pre-order mark the game's own store page shows | Local (chrome.storage.local) |
| Purchases and budget | Only what you enter or confirm: the games you mark as bought, with the price paid, the full price, the currency and the day, and the monthly budget you set. Used to show your spending and savings and which wishlist games fit the budget. Included in the JSON backup you can export. Never uploaded. | Local (chrome.storage.local) |
| Recorded prices | One price per game, edition, country and day (price, and for PlayStation prices the sale details shown on the page: original price, percent off, end date, PlayStation Plus price) for games you view or wishlist, used to draw your own price history and for the buy-or-wait answer. They are not trimmed by age; at most 2,000 games are kept. Included in the JSON backup you can export. Never uploaded. | Local (the extension's own IndexedDB database) |
| Network log | The last 200 requests the extension made: host, path, status and duration. Never the query string, headers, tokens or any data sent or received. You can view, copy or clear it in Settings. | Local (chrome.storage.local) |
| Diagnostics log | The last 120 events of API calls and the PSN connection (host, path, status — never tokens, passwords or full URLs with parameters), to help you troubleshoot. You can copy or clear it in Settings. | Local (chrome.storage.local) |
| Alerts sent | Which wishlist game an alert was about, when it was sent and at what price | Local (the extension's own IndexedDB database) |
| Copy from before version 4.0 | Only if you updated from an older version: your wishlist, manually added games, recorded prices and settings as they were before the update, in case something went wrong with it. Nothing from PSN is in it. Deleted after 60 days. | Local (chrome.storage.local) |
| Small UI state | Which cards are collapsed, whether the first-run tour or the one-time review prompt was shown, and when each scheduled check last ran | Local (chrome.storage.local) |
| API response cache | Reduce API calls, improve performance | Local (chrome.storage.local) |

## Data We Do NOT Collect {#data-we-do-not-collect}

<!-- list: checks -->
- **No personal information** — we do not collect your name, email, address, or payment information.
- **No analytics or tracking** — we do not use Google Analytics, telemetry, or any tracking service.
- **No selling** — we do not sell your data or give it to advertisers. What the extension itself sends, to whom and why is listed under Third-Party APIs below.
- **No remote servers** — all data is stored locally on your device. We do not operate any backend servers.

## Third-Party APIs {#third-party-apis}

The extension communicates with the following external services to provide its features:

<!-- table: External services the extension uses -->
| Service | Data Sent | Purpose |
|---|---|---|
| Sony / PSN API | Authentication token (user-initiated) | Fetch game library and trophy data |
| CheapShark API | Game title, a CheapShark game ID or Steam app ID, or search text as you type (text only) | Exact-game lookup, cross-platform prices, the all-time low, Metacritic and Steam ratings; live search suggestions; a daily check of wishlisted games that have a PC price target, and of every wishlisted game when you press *Check prices now*. Turned off with the *Compare with PC prices* setting. |
| Frankfurter API | None (currency codes only, e.g. USD→EUR) | Daily exchange rates for price display |
| PlayStation Store (store.playstation.com) | None beyond the address of a game page you wishlisted or added by link (no cookies, no account) | Only if you agree (*Check wishlist pages once a day*, off by default): once a day, while the browser is open, the saved page of each wishlisted game (at most 20) is read to record its PlayStation price on this device. The same pages are read when you press *Check prices now*. Also, when you add games by links that carry no name, up to 20 of those pages are read once to get the names. |
| Image servers of the game shops (mostly Steam's, `steamstatic.com`) | Nothing from the extension. Your browser itself requests each thumbnail picture, so that server sees what any image request shows: your IP address, your browser version, which picture was asked for and, as the referrer, the address of the PlayStation Store site (unless the browser withholds it) | The small game thumbnails in the live search dropdown, at the picture address CheapShark returned. Turned off with the *Live Search Suggestions* setting. |
| Sony image server (PSN avatar) | Nothing from the extension. Your browser itself requests your avatar picture, at the address Sony's profile service returned | Show your PSN avatar on the settings page, only while PSN is connected |
| PSPrices / PSNProfiles / HowLongToBeat | None (link only) | External reference links |

The extension adds no personal or identifying information to these requests; as with any web request, the server still sees your IP address and your browser's details (see also “Pictures” below). When you open a game's page on the PlayStation Store, the game's name is sent to CheapShark to find its PC prices and scores. If you set a PC price target for a wishlisted game, its name is sent once per day in the background to check that price. When you press *Check prices now*, the names of all the games on your wishlist are sent. The *Compare with PC prices* setting turns all requests to CheapShark off, live search suggestions included. As you type in the PlayStation Store's own search box, the text you've typed so far (2+ characters) is sent to CheapShark to show enriched suggestions (thumbnail, title, cheapest PC price) in a dropdown; this happens only while the search box has focus and can be turned off in settings ("Live Search Suggestions").

**Pictures.** Two kinds of pictures are loaded by your browser itself, from the server that hosts them, as on any web page: the small game thumbnails in the live search dropdown (the picture address comes from CheapShark's answer; it is usually on Steam's image server, `steamstatic.com`, and for some games on the image server of another shop such as GOG, Green Man Gaming, GamersGate, Humble Bundle or WinGameStore) and, if you connected PSN, your PSN avatar on the settings page (the address comes from Sony's profile service). Those servers can see what any image request shows them, such as your IP address, your browser version, which picture was asked for and, as the browser's referrer information, the page it is shown on (unless the browser withholds it). Nothing from the extension (no token, no account detail, no search text) is added to these requests. Because the browser makes them, they need no host permission and do not appear in the extension's network log. Turn off *Live Search Suggestions* to stop the thumbnails; the avatar goes when you disconnect PSN.

## PSN Account Connection {#psn-account-connection}

Connecting your PSN account is **entirely optional**. If you choose to connect:

- Your NPSSO sign-in token is used once, to sign in with Sony, and is not stored. What Sony returns (an access key and a renewal key) stays in memory and is gone when the browser closes. If you turn on *Keep me connected after the browser closes*, the renewal key is stored on this device.
- This connection is unofficial: Sony offers no public sign-in for extensions, and Sony's terms may not allow it.
- Your game library data (game titles and categories) is stored locally for the owned-games filter.
- To sign in, the extension briefly places your token in the browser's cookie for Sony's sign-in domain and **restores whatever cookie was there before** (or removes it) as soon as the attempt finishes, so it never overwrites or leaves behind a Sony session.
- You can disconnect your PSN account at any time from the extension's settings page, which immediately deletes everything that came from PSN from local storage.
- No PSN credentials or data are ever sent to any server other than Sony's official API endpoints.

## Permissions {#permissions}

<!-- table: Browser permissions the extension requests | perm -->
| Permission | Why It's Needed |
|---|---|
| <span class="badge">storage</span> | Save your preferences, owned-games list, wishlist, and cached API data locally. Recorded prices are in the extension's own local database |
| <span class="badge">alarms</span> | Schedule the PSN library sync (only when connected), cache cleanup, the weekly digest and the daily wishlist check |
| <span class="badge">cookies</span> | Detect/set the PSN session cookie (npsso) on Sony's domain for optional PSN login |
| <span class="badge">notifications</span> | Show a local desktop notification when a wishlisted game's price reaches your target, on a wishlisted game's release day, and when a wishlisted pre-order's price drops |
| <span class="badge">contextMenus</span> | Add a right-click "Find on PS Store Enhancer" option on the PlayStation Store. Choosing it opens cheapshark.com in a new tab with the text you selected as the search. It is hidden while *Compare with PC prices* is off |
| <span class="badge">webRequest</span> *(optional)* | Only if you choose to connect PSN *and* Chrome hides Sony's sign-in redirect from extensions: lets the extension read that redirect while a connect is running, observation only. It is requested at that moment, never at install, and nothing else uses it. |
| <span class="badge">declarativeNetRequestWithHostAccess</span> | One rule that removes the extension's `Origin` header from its sign-in request to Sony's token address, which Sony rejects otherwise. It blocks and redirects nothing and applies to no other request. |

<!-- p: fine -->
Host access is limited to: `store.playstation.com` (UI injection, and reading the pages of games you wishlisted or added, as described above), `ca.account.sony.com` & `m.np.playstation.com` (optional PSN), `cheapshark.com` (prices, Metacritic and Steam ratings), and `api.frankfurter.dev` (currency rates). The extension requests no other site access (showing a picture from another server, see *Pictures* above, needs none).

## Reporting a problem {#reporting-a-problem}

"Report a problem" (popup and settings page) copies the extension version, your browser string and the local diagnostics log to your clipboard and opens the project's bug-report form on GitHub in a new tab. The log never contains tokens, codes or query strings. Nothing is sent by the extension itself: you decide whether to paste the text into the form.

## Fonts {#fonts}

The font used by the extension (Rubik, SIL Open Font License) is packaged with it and is never downloaded: the extension's pages and the cards on store pages read the font files from the extension's own package. No font, script or stylesheet is loaded from a server. The only things your browser loads from other servers are the pictures described under *Pictures* above.

## Sharing a wishlist {#sharing-a-wishlist}

"Copy share link" (settings page, your action only) builds a link to a static page on this website with your wishlist *encoded in the part of the URL after the `#`* — game names and last-seen PC prices only, no targets or notes. Browsers never send that part of a URL to a server, so nothing is uploaded or stored; anyone you give the link to can read the list.

## Data Retention {#data-retention}

- All data is stored locally on your device, in the browser's extension storage and the extension's own local database. Your preference settings are in the browser's synced storage, so if you turned on browser sync, the browser copies them to your other devices.
- Cached API responses expire automatically (20 minutes to 7 days depending on type).
- Uninstalling the extension removes all stored data.
- You can manually clear all cached data from the extension's settings page.
- **Erase all my data** (settings page and popup) disconnects PSN and deletes everything the extension stored locally — wishlist, owned games, caches, recorded prices and the diagnostics and network logs. Your preference settings are kept.

## Children's Privacy {#childrens-privacy}

This extension does not knowingly collect data from children under 13. The extension does not collect personal information from any user.

## Changes to This Policy {#changes}

We may update this privacy policy from time to time. Changes will be reflected by updating the "Last updated" date at the top of this page.

## Disclaimer {#disclaimer}

<!-- p: callout -->
**This extension is not affiliated with, endorsed by, or connected to Sony Interactive Entertainment, PlayStation, or any of their subsidiaries.** PlayStation is a registered trademark of Sony Interactive Entertainment. All product names, logos, and brands are property of their respective owners.

## Contact {#contact}

If you have questions about this privacy policy, you can open an issue on the extension's support page or contact the developer through the extension's page in your browser's extension store.
