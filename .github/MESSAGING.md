# Message API (content script / pages → service worker)

Every request is `chrome.runtime.sendMessage({ type, ...payload })` and is answered by the matching
entry of `HANDLERS` in [`extension/background.js`](../extension/background.js). Handlers that throw
reply `{ success: false, error }` and write a line to the local diagnostics log.

A unit test (`tests/sw.test.js`) fails if a handler is added without being listed here.

## Who may send what

The worker looks at the sender before it does anything (`senderKind` in `background.js`):

- **Extension pages** (popup, Settings, dashboard) may send every message.
- **The content script** on `https://store.playstation.com` may send only the types in `STORE_PAGE_MESSAGES`, marked
  **P** (page) below. Everything else, above all sign-in, erase, backup and diagnostics messages, is refused.
- **Anyone else** (another extension, another site, an unknown sender) is refused.

A refused message gets `{ ok: false, success: false, error: "forbidden" }` and a line in the diagnostics log.
`storage.local` itself is closed to content scripts with `setAccessLevel` where the browser supports it.

## Game data (CheapShark, one cached lookup per game)

| Type | Payload | Response |
|------|---------|----------|
| `FETCH_CROSS_PLATFORM` **P** | `gameName` | `{ success, data: { found: false } }` or `{ success, data: { found: true, title, edition, deals: [{ store, storeID, price, normalPrice, savings, dealLink }] } }` (max 5 deals, cheapest first) |
| `FETCH_REVIEW_SCORES` **P** | `gameName` | `{ success, data: { found, title, metacritic: { score, url } \| null, steam: { percent, text, count, url } \| null } }` |
| `FETCH_PRICE_INSIGHT` **P** | `gameName` | `{ success, data: { found, title, edition, cheapest, cheapestStore, cheapestEver: { price, date } \| null, low: "at" \| "near" \| null, trend: { direction, pct, from, to, spanDays } \| null, points: [[dayNumber, price], …] } }` — `points` are real prices recorded by this browser |
| `FETCH_SEARCH_SUGGESTIONS` **P** | `query` | `{ success, data: [{ title, thumb, cheapest }] }` (games only, max 6) |
| `GET_RATES` **P** | `target` (ISO currency) | `{ ok, base: "USD", rates: { USD: 1, [target]: n }, fromCache }` (Frankfurter, cached 24 h) |

## Trophies / PSN

| Type | Payload | Response |
|------|---------|----------|
| `FETCH_PSN_TROPHY` **P** | `gameName` | `{ success, data: { hasPlatinum, earnedPlatinum, totalTrophies, earnedTrophies, progress, npCommunicationId, npServiceName } }` — only when connected and the game is in the user's trophy list |
| `FETCH_TROPHY_RARITY` **P** | `gameName` | **Experimental** (setting `enableTrophyRarity`, off by default). `{ success, data: { rarestEarned, rarestRemaining, total } }` or `{ success: false, error: "disabled" }` |
| `PSN_AUTHENTICATE` | `npsso`, `stay?` (keep the connection after the browser closes) | `{ success, profile }` or `{ success: false, error: <i18n key>, detail? }` (e.g. `psnErrAuthCode`, `psnErrNeedsRedirectAccess`); `detail` is a short technical code such as `authorize/login-redirect` or `token/401-invalid_client`, shown in the UI so a bug report says which step failed |
| `PSN_AUTO_DETECT` | – | `{ found }` — whether this browser has a Sony sign-in; the token itself never leaves the worker |
| `PSN_CONNECT_DETECTED` | `stay?` | the same answer as `PSN_AUTHENTICATE`, using the sign-in found in the browser |
| `PSN_FETCH_LIBRARY` | – | `{ success, games, totalCount }` or `{ success: false, error }` (30 s cooldown → `psnWait30`) |
| `PSN_STATUS` | – | `{ connected, needsReconnect, sessionOnly, tokenValid, profile, libraryCount, gameCount, dlcCount, lastSync, needsSync }` |
| `PSN_DISCONNECT` | – | `{ success }` — removes everything that came from PSN, cached trophy data included; never the manual list |

## Owned games

| Type | Payload | Response |
|------|---------|----------|
| `GET_MERGED_OWNED` **P** | – | `{ list }` — PSN + manual, de-duplicated by normalized title |
| `ADD_MANUAL_OWNED` / `REMOVE_MANUAL_OWNED` **P** | `gameName` (add: or `gameNames`, many at once) | `{ ok, list, added? }`. Removing also works for a game that a sync reported; it then stays off the list |
| `PAGE_SAYS_OWNED` **P** | `gameName` | `{ ok }` — the store's page says the signed-in visitor has it. Not sent while `PSEStore.OWNED_FROM_PAGE` is `false` |
| `IS_GAME_OWNED` **P** | `gameName` | `{ owned }` |

## Wishlist

All writes are serialized, so a running price check never overwrites an edit.

| Type | Payload | Response |
|------|---------|----------|
| `ADD_WISHLIST` **P** | `gameName`, `storeUrl?`, `targetPrice?`, `targetPercent?` | `{ ok, list, currentPrice }` or `{ ok: false, error: "wishlistAlreadyAdded" }` |
| `REMOVE_WISHLIST` **P** | `gameName` | `{ ok, list }` |
| `GET_WISHLIST` **P** | – | `{ list }` |
| `OPEN_DASHBOARD` | `games?` (offered in the "Add games" panel) | `{ ok }` — opens `dashboard.html` |
| `GET_LIBRARY` | – | `{ ok, wishlist, owned: [{ name, manual }], history, hasPlus, dailyCheck, purchases, budget }` — wishlist entries with `series`, `low`, `ready` and `check` (and `priority`, `groups`, `release` when set); `history` is `PSELibrary.summarise` plus a name per series |
| `GET_SERIES` | `series` | `{ ok, points }` — one recorded price series |
| `TAKE_IMPORT` | – | `{ ok, games }` — the games passed to `OPEN_DASHBOARD`, once |
| `NAME_LINKS` | `games` (≤ 20, each with `storeUrl`) | `{ ok, games }` — names and prices read from those store pages, without cookies |
| `ADD_WISHES` | `games` (≤ 2,000) | `{ ok, added, known }` — no price lookup |
| `REMOVE_MANY` | `from` (`"wishlist"` or `"owned"`), `games` (`name`, `productId?`) | `{ ok, removed }` |
| `UNDO_REMOVE` | – | `{ ok }` — brings back what the last `REMOVE_MANY` or `ADD_PURCHASE` took off the wishlist, in its old place (and drops that purchase) |
| `ADD_PURCHASE` | `purchase` (`name`, `price` ≥ 0, `full?` ≥ `price`, `currency`, `day?`, `region?`, `productId?`, `conceptId?`), `fromWishlist?` (`name`, `productId?`, `region?`), `markOwned?` | `{ ok, purchase, removed }` or `{ ok: false, error: "purchaseInvalid" }` — kept locally; `fromWishlist` takes the entry off the wishlist (undoable), `markOwned` adds the name to the owned games |
| `REMOVE_PURCHASE` | `id` | `{ ok, removed }` |
| `SET_WISH_META` | `gameName`, `game?` + `priority?` (`"must"`, `"maybe"` or null), `groups?` (≤ 12 names of ≤ 40 chars) | `{ ok, priority, groups }` — only the fields in the message change |
| `SET_BUDGET` | `budget` (`amount`, `currency`) or null to remove it | `{ ok, budget }` |
| `SET_WISHLIST_TARGET` **P** | `gameName`, `game?` + any of `targets` (replaces all), `targetPrice`, `targetPercent` (that PC target only), `note` (≤ 200 chars) | `{ ok, list, met?, askDaily? }`: `met` is the price when a PlayStation target is already reached, `askDaily` says the daily-check question was never answered |
| `SET_DAILY_CHECK` **P** | `on` | `{ ok }`. The answer to the daily-check question; it is asked once |
| `IS_IN_WISHLIST` **P** | `gameName`, `game?` | `{ inWishlist, targets?, region?, hasPlus? }` |
| `CHECK_WISHLIST_NOW` | – | `{ ok }`. PC prices for the whole list, plus PlayStation pages within the 20-a-day limit |
| `RECORD_PS_PRICE` **P** | `gameName`, `game`, `amount`, `currency` (ISO), optional `orig`, `pct`, `ends` (UTC day number), `plus`, `editions` (the other editions on the page), `release` (`{ day, preOrder }` from the page's own data) | `{ ok }` — the price shown on the PS Store page (and its sale details), stored in the price history and on the wishlist item |
| `RECORD_PS_PRICES` **P** | `items: [{ gameName, id?, amount, currency, orig?, pct? }]` (max 60), `region`, `locale` | `{ ok, recorded }` — prices read from a search/category grid; only games whose history already exists or that are on the wishlist get a point |
| `TILE_BADGES` **P** | `items` (≤ 100: `gameName`, `id`, `amount`, `currency`, `orig?`, `pct?`), `region`, `locale` | `{ ok, badges }`: per item `"target"`, `"owned"`, `"low"`, `"wish"` or `null`. Local data only |
| `EXPORT_BACKUP` | — | `{ ok, backup }` — the backup file's content (format 2): settings, wishlist, owned games and price history; nothing about the PlayStation sign-in |
| `IMPORT_BACKUP` | `backup` (the parsed file), optional `apply`, `settings` | `{ ok, counts: { wishlist, owned, prices, settings, skipped } }` — checks every field; without `apply` it only says what the file would add. Nothing that is here now is changed, except the settings when `settings` is true. `ok: false` when it is not a backup of ours |
| `PS_PRICE_HISTORY` **P** | `gameName`, `game`, `currency` (ISO) | `{ ok, currency, points, stats, verdict, editionLows, offline? }` — `verdict` is `PSEVerdict.decide` on today's price (or `null`), `editionLows` the lowest recorded price per product id; recorded PS prices for that edition in that country; `offline` means the history database did not open; `stats` is `PSEHelpers.psHistoryStats` (`enough` is false below two days) |

## Housekeeping

| Type | Payload | Response |
|------|---------|----------|
| `GET_PAGE_STATE` **P** | – | `{ collapsed, tourPending, changelogUnseen, rate }` — the few small values the content script keeps in local storage |
| `SET_PAGE_STATE` **P** | any of `collapsed`, `rate`, `tourPending: false` | `{ ok }` — only these fields, each validated |
| `OPEN_CHANGELOG` **P** | – | `{ ok }`. Opens the changelog page in a new tab (a web page may not link to it) |
| `CHANGELOG_SEEN` **P** | – | `{ ok }` |
| `CACHE_STATS` | – | `{ totalEntries, expiredEntries, activeEntries, sizeKB }` |
| `PURGE_CACHE` / `CLEAR_CACHE` | – | `{ ok }` / `{ ok, removed }` |
| `DIAG_GET` | – | `{ entries: [{ t, s, e, d }] }` — last 120 local diagnostic events (secrets are never recorded) |
| `DIAG_LOG` **P** | `event`, optional `details` | `{ ok }` — a content-script event (feature failed, price not found, "Check this page" result) appended to the local diagnostics log; at most 20 per minute, secrets redacted |
| `DIAG_CLEAR` | – | `{ ok }` |
| `WIPE_ALL_DATA` | – | `{ ok }` — disconnects PSN and erases everything stored locally (settings in sync storage are kept) |

## Messages to the content script

Sent with `chrome.tabs.sendMessage` (not handled by the service worker, so not in `HANDLERS`).

| Type | Payload | Response |
|------|---------|----------|
| `PSE_DATA_CHANGED` | `keys` (of `manual_owned`, `psn_owned`, `wishlist`) | – sent to open store tabs, at most once per 300 ms, after one of these changed |
| `PSE_CHECK_PAGE` | – | `{ ok, result }` — `result` is `PSEStore.selfCheck`: `{ page: "product"\|"listing"\|"other", checks: [{ id, status: "ok"\|"warn"\|"fail", strategy?, detail? }], ok, total }` plus `features: [{ feature, ok, error }]` (features switched off on this page after an error). Used by the popup's **Check this page** button. |
| `PSE_PAGE_GAMES` | – | `{ ok, games: [{ name, storeUrl, amount?, currency?, orig? }] }` — the games of the open list, or the game of the open page |
