# Changelog

All notable changes to **PS Store Enhancer** (formerly GameDeals+, then PS Store Insight), in
plain language. This file is the readable version of the in-extension changelog — see
[`extension/changelog.html`](extension/changelog.html) for the same content as it appears inside
the popup/options pages.

---

<a id="v4-0-0"></a>
<img src="store-assets/badges/v4-0-0.png" width="120" align="right" alt="v4.0.0 — Bullseye">

## v4.0.0 — Bullseye

Price targets now follow the price you actually pay: the one on the PlayStation Store, in your store's
own currency.

**Changed**
- **A new icon**: a price tag with a target. It has no letters and nothing taken from PlayStation, and
  stays readable at the toolbar's 16 px.
- **Targets are on the PlayStation price.** A target can be an amount, a "% off", the lowest price
  recorded here, or any sale. If you say you have PlayStation Plus, Plus prices count too. Until now the
  alerts followed the cheapest PC price. The targets you already set stay as they are, marked as PC targets,
  and one click turns a game over to a PlayStation target.
- **Every price your browser reads is checked against your targets**: on a game's page, in lists and in the
  daily check. You get one alert per sale, not one per visit.
- **The daily check of wishlist pages is off until you say yes.** Then it reads up to 20 PlayStation Store
  pages a day while the browser is open, without cookies, and stops after three refusals. You
  are asked once, when you set a PlayStation target, and can change it in Settings.
- PC prices are looked up in the background only for games with a PC target. "Check prices now" still checks
  the whole list.
- The PlayStation connection ends when the browser closes, unless you turn on "Keep me connected after the
  browser closes".
- The review scores have their own row under the buy button, and the page no longer moves when the cards
  arrive.

**Added**
- **Buy now or wait**: one short answer on the game's page, with a "Why?" that lists the recorded prices and
  sales behind it. It never predicts a sale, and says "Not enough data yet" when that is the case.
- **A full page for your lists**: wishlist, owned games and price history, with sorting, filters, totals per
  currency, a price graph, and bulk removal with undo.
- **Add many games at once** from pasted store links or names, a CSV or JSON file, or the store page that is
  open.
- A price history for every edition on a game's page, and one small badge per game in the store's lists.
- **Purchases and savings**: mark a wishlist game as bought, or add a purchase by hand. The full page shows
  what you spent, what you saved against full prices, the average discount when you bought on sale, and your
  spending month by month. Each currency is counted on its own.
- **Must-haves, groups and a monthly budget**: give a wishlist game a priority and your own groups, then
  filter and sort by them. A monthly budget shows what is left this month, what the list costs today and at
  your targets, and which games fit, must-haves first.
- **Release dates and pre-orders**: the game's own store page says when it comes out and whether it is a
  pre-order. The list shows it, and you get an alert on release day and when a pre-order's price drops.
- The popup shows which wishlist games reached their target or are on sale, and has a search.
- First-run choices: store region, PlayStation Plus, the daily check, and what is sent to CheapShark.
- A "Compare with PC prices" switch. When it is off, nothing is sent to CheapShark.

**Fixed**
- The price history is no longer trimmed after 400 days, and two games with the same name, two editions or
  two countries are no longer mixed. What 3.0 recorded is moved over and checked before the old copy goes.
- Prices are read in the currency of the store's country, and PC prices are looked up by the game's English
  name on stores in other languages.
- The add-on and DLC filters know the labels of every store language. A label they do not know hides nothing.
- Buttons that the store removed while the page was still loading come back.
- Installing on a second computer no longer overwrites settings that were already synced.
- The update banner's link opens the changelog. Every update, a small fix too, opens the "What's new" page in a new tab and shows a short summary in the popup, with the support links and the Solvaris page.
- The backup file holds the settings, wishlist, owned games, purchases, budget and recorded prices, shows what is inside before
  anything is added, and never holds your PlayStation sign-in.

**Maintenance**
- Store pictures for all 16 languages: five screenshots and both promo tiles each, taken with the extension and the
  store in that language (Arabic and Hebrew right to left). The sample text in them is machine translated except in
  English and Hebrew. A test now fails if a language has no full set.
- Older versions' packages and pictures moved out of the repository: `archive/` is now ignored by git and kept on
  the maintainer's machine, one folder per version. Past commits are unchanged.
- The Ko-fi link (extension pages, website, READMEs) now goes to ko-fi.com/solvaris1, like the Solvaris site.

## v3.0.1 — More from Solvaris, and Firefox fixes

**Added**
- A "More from Solvaris" link at the bottom of the popup and in the support section of Settings.

**Fixed**
- In Firefox, the review prompt linked to a Chrome Web Store page that does not exist. It now opens the
  reviews on Firefox Add-ons.
- In Firefox, connecting PSN now asks for permission to send your sign-in token to Sony, and nothing is
  sent to Sony without it.

<a id="v3-0-0"></a>
<img src="store-assets/badges/v3-0-0.png" width="120" align="right" alt="v3.0.0 — checked against the real store">

## v3.0.0 — Checked against the real store

This release was built by opening real PlayStation Store pages and testing the extension's code
against them (the pages are saved, trimmed, in `tests/fixtures/ps-store/`). That found four bugs in
v2.7.1 that the old test pages could not show, and they are fixed here.

**Fixed**
- **A wrong PlayStation price could be recorded.** On pages with an edition list (for example a game
  with Standard and Ultimate editions) the extension could pick another edition's price, and a
  price printed right before more text ("$79.99" followed by "1-month…") could be read as 79,991. It
  now reads the page's own price from the buy box (with the page's JSON-LD as a backup), skips
  PlayStation Plus trial offers, and refuses implausible numbers.
- **The cards sat below the editions list** instead of below the buy button on those pages.
- **"Hide add-ons" and "Hide DLC" missed almost everything** on the live search page. They now use the
  store's own label on each tile (Add-on, Add-On Pack, Level, Episode…) and the clean title. A
  full game sold as a "Game Bundle" is no longer treated as DLC.
- **"Hide games I already own" hid the wrong games.** Owning "God of War" hid its sequels and kept
  the game itself. It now compares exact titles (a Deluxe Edition counts as the same game).
- **Hidden search results left blank gaps** in the grid. The whole grid cell is hidden now, so the
  next games move up.
- **Connecting PSN failed in Chrome, every time.** Two things were wrong, both found by signing in to
  a real account for the first time. Chrome only hands the sign-in redirect to the extension's
  listener if the listener exists when the background worker starts (it was attached in the middle of
  the connect, so it saw nothing: `redirect-not-observed`), and Sony's token endpoint answers 403 to a
  request that carries the extension's `Origin` header. The listener is now attached at start-up (and
  again when you accept the permission), and a rule removes the `Origin` header from that one request
  to Sony's token URL. This adds one permission, `declarativeNetRequestWithHostAccess`, which Chrome
  does not show a warning for and which the extension uses for nothing else.

**New**
- **Auto / Dark / Light in the popup.** Three small buttons in the popup header switch the colour theme (the
  same setting as Settings → Theme; high contrast stays in Settings). Cards already open on a store tab
  change at once, and Auto follows your system's light or dark setting as it changes.
- **Report a problem** (popup and Settings → Diagnostics): copies the version, the browser and the diagnostics
  log (already free of tokens) to the clipboard, then opens the GitHub bug-report form, where you paste it
  into the Diagnostics field. Settings says so if the copy failed. Nothing is put in the address.
- **How long the sale has left** next to its end date in the Price Insight card: "Offer ends Nov 21
  (in 14 days)", or "(tomorrow)" or "(today)", in the language the extension is shown in.
- **The Rubik font is bundled** (SIL Open Font License, about 110 KB, Latin, Hebrew, Cyrillic and Arabic), so
  the look no longer depends on the fonts installed on your computer. The font files are read from the
  extension itself and never downloaded.
- **Contrast checked.** The text colours of the cards, the popup, the settings page, the welcome page and
  this changelog are at least 4.5:1 against their flat backgrounds in dark and light, and in high contrast on
  the pages that have it (a few small captions that sit over the soft background glow measure between 4.2
  and 4.5:1, and the large gradient headlines at least 3:1). The welcome page has none: it follows your system's light or dark setting. Where
  a colour fell short it was adjusted: the light theme's accent, grey, green, amber and red text, the
  difficulty, trophy-tier and store badges, and the Ko-fi button.
- **A new look, "Midnight Glass".** The cards on store pages, the toolbar popup, the settings page, the
  welcome page and this changelog share one design: glass surfaces, a bigger headline number for the
  lowest price and one set of line icons in place of most emoji. Dark, light and high contrast are on the
  cards, the popup, the settings page and this changelog; the welcome page follows your system's light or
  dark setting. The settings page gets a side navigation (a bar across the top in narrow windows, where a
  section you pick is no longer hidden under it). Nothing was removed.
- **Hebrew and Arabic read right to left** on the cards, the popup, the settings page and the welcome
  page. That includes the card's collapse arrow, which pointed the wrong way, and the prices in the search
  suggestions and the cross-platform note, which came out scrambled.
- **Cards stay on the page.** The store re-renders its page a few seconds after it loads (for example
  once it knows you are signed in) and that removed the cards, or the box they sit in. They are now put
  back (up to three times per page) without starting the page over: the first-run tour keeps its step and
  the price is not recorded twice.
- **The popup and the welcome page can be used from the keyboard.** "Advanced settings" and "View changelog"
  in the popup and "Open Settings" on the welcome page were not reachable with Tab; they are buttons now.
  The NPSSO and "add a game" fields in Settings show the focus ring again, and so does the welcome page's
  button.
- **An off switch can be seen in the light theme and in Windows high-contrast mode.** In the popup and in
  Settings it is now an outlined pill with a dark knob in the light theme (it was almost the colour of the
  panel), and Windows high-contrast mode draws the switches with the system colours.
- **The wishlist, owned and share buttons were squashed.** The store resets padding, border and colour on
  every button with a rule the extension's own styles lost against, so they showed as thin pills with white
  text. They are styled with a stronger selector now, and the "click to remove" hover of an active one is
  readable in the light theme.
- **Prices looked wrong in a manually chosen language.** "$29.99" was shown as "209.99" in "Was $29.99 · 20% off"
  because the second argument was substituted into the first. Fixed, with a test in all 16 languages.
- **Support links work again.** The old Buy Me a Coffee and Patreon pages no longer exist; the popup, settings,
  welcome page, website and readmes now point to the current ones, next to Ko-fi.
- **PlayStation price history** in the Price Insight card: the lowest PlayStation price you have seen,
  today's price, the sale (was, % off, when it ends), the PlayStation Plus price when the page shows
  one, the store's own "lowest price in the last 30 days", a trend, and how far the price is from the
  cheapest PC price. It is built only from prices your browser recorded and says "not enough history
  yet" until there are two different days. History keeps the latest 400 days with a recorded price (it was
  120) and is included in the JSON backup.
- **Prices are recorded from more places.** Search results update the history of games you have
  already looked at or wishlisted, and once a day the saved page of each wishlisted game is read in
  the background (at most 20 pages, no cookies, `store.playstation.com` only, with longer lists taking
  turns). Turning off **Price insight** in Settings stops the search-result recording and the daily
  read.
- **Check this page** (toolbar popup): runs every lookup the extension depends on in the current store
  tab and shows which ones work, which work through a fallback and which are not found. If a store
  redesign breaks one lookup, only that card is switched off on that page and the Diagnostics log says
  why, instead of the whole page failing.
- **Network log** (Settings): every request the extension sends to a server — host, path, status and time,
  never the query, headers or data — kept on your device. Those requests can only go to the five
  documented hosts, and a test fails if that list and the privacy texts ever disagree. Pictures that your
  browser loads itself (the game thumbnails in live search and your PSN avatar) are not part of the log;
  the privacy policy describes them.

**Under the hood**
- One store adapter (`store-adapter.js`) replaces the scattered selectors.
- The automated tests now run the real content script against saved real store pages (product pages in
  two regions, a search grid) with `jsdom`.

**Please note:** the PSN sign-in was checked on one real account (connect, library sync of 2,034
games, token refresh, *Hide games I already own*). The injected cards were checked by tests against the
real page structure and by eye in Chrome with the extension loaded.

---

<a id="v2-7-1"></a>
<img src="store-assets/badges/v2-7-1.png" width="120" align="right" alt="v2.7.1 — PSN fix">

## v2.7.1 — PSN connection fix

v2.7.1 is the first published build of the 2.7 series: it also contains everything from v2.7.0
(summarized at the end of this section, in full below), which was never released on its own.

**Fixed**
- **Connecting to PSN could never succeed**
  ([#1](https://github.com/DrummingBird1/ps-store-enhancer/issues/1)). The extension identified
  itself to Sony with the wrong app identity and sent its token requests without the client
  authentication Sony requires, so every attempt ended in "Could not connect to PSN" — even with a
  valid NPSSO. Sign-in and token refresh now follow the same documented flow as the open-source
  [psn-api](https://github.com/achievements-app/psn-api) project. The automated tests now use a fake
  Sony that rejects anything else, so this cannot silently regress.
- **The library list asks Sony only for documented categories.** It lists games your account has
  played; add-ons are not part of it, so the DLC counter stays at 0.

**Better when something still goes wrong**
- Connection errors now name the failing step in brackets, e.g. `[authorize/login-redirect]` (the
  NPSSO is expired or wrong) or `[token/401-invalid_client]`, and the Diagnostics log records Sony's
  short error name. The bug-report form has a Diagnostics field.
- When Chrome hides Sony's sign-in redirect, the optional `webRequest` permission is now requested
  in the same click as **Connect** (one step instead of two), and the redirect is read from both the
  response headers and the redirect event.

**Please note:** this release was checked against the reference implementation and a strict fake of
Sony's servers, not yet against a live Sony account. If connecting still fails, copy Settings →
Diagnostics into a [bug report](https://github.com/DrummingBird1/ps-store-enhancer/issues/new/choose).

**Also in this release — everything new since v2.6.0 (v2.7.0)**
- Accurate cross-platform prices: exactly the right game, never a DLC, map or sequel.
- Metacritic and Steam scores from CheapShark (OpenCritic now needs an API key).
- Price Insight uses real data only: lowest PC price ever, today's cheapest, your own recorded trend.
- Diagnostics log, safer PSN sign-in, wishlist % targets, notes, sorting, weekly digest and an
  "Erase all my data" button.
- Reorder, hide or collapse the product-page cards; new high-contrast theme.
- Six new languages (16 in total): Italiano, Polski, Türkçe, Nederlands, 简体中文, 繁體中文.

<br clear="right">

---

<a id="v2-7-0"></a>
<img src="store-assets/badges/v2-7-0.png" width="120" align="right" alt="v2.7.0 — Accuracy">

## v2.7.0 — Accuracy & trust

**Fixed — data you can trust**
- **Cross-platform prices now show the exact game.** The table could list a DLC, a map or a
  spin-off instead (Elden Ring showed the $15 *Nightreign* add-on; Cyberpunk 2077 showed a $4.99
  map). The extension now resolves the exact CheapShark game first and reads that game's own deals.
- **Review scores work again.** OpenCritic's API now requires a key and had stopped returning
  anything; the badge silently fell back to a short built-in list that could even show the wrong
  game's score. Scores now come from CheapShark — Metacritic (PC) and the Steam user rating — with
  no API key, and the OpenCritic permission is gone from the manifest.
- **No more made-up price history.** The 12-month chart was synthesized from a single price.
  *Price Insight* now shows only real facts: the lowest PC price ever (with its date), today's
  cheapest, a "near the all-time low" flag and the trend of prices your own browser recorded.
- **"Owned" detection** ignores curly vs straight apostrophes, ™/®, punctuation and edition
  suffixes, so *hide owned* and the owned button work across typography differences.
- **Trophy matching** no longer mixes a game up with its sequel or spin-off.
- **Wishlist price checks** can no longer overwrite changes you make while they run, and go easier
  on CheapShark.

**Safer PSN**
- Your real Sony cookie is never overwritten any more — it is restored after every attempt.
- One automatic refresh-and-retry when Sony answers 401, and an optional `webRequest` permission
  fallback if Chrome hides Sony's sign-in redirect (asked for only when needed).
- New local **Diagnostics** log in Settings: the last API and PSN events, kept on your device;
  tokens and passwords are never recorded.
- **Erase all my data** in Settings and in the popup.

**New**
- **Wishlist:** "% off" targets, notes, sorting and filtering, a weekly-digest option, a
  read-only share link (names and last PC prices only — nothing is uploaded) and the PS Store
  price you saw on each game's page.
- **Product page:** collapsible, reorderable and hideable cards, a completionist effort score,
  price per hour, "similar difficulty" picks from your library, a share-this-deal image, hints
  about usual sale dates, a first-run tour and a one-time review prompt.
- **Search:** ✓ / ★ markers for games you own or wishlisted, junk (soundtracks, maps) filtered
  out, and `/` to focus the search box.
- **Settings:** high-contrast theme, experimental trophy rarity, country and currency names in
  your language, display currency auto-set from your store region.
- **6 new languages** — Italiano, Polski, Türkçe, Nederlands, 简体中文, 繁體中文 (16 in total).
- **Accessibility:** reduced-motion respected, screen-reader announcements when cards load,
  visible keyboard focus everywhere.

**Under the hood**
- Trophy data moved to a community-editable `extension/data/trophies.json`.
- The message API is documented in [`.github/MESSAGING.md`](.github/MESSAGING.md) and kept in
  sync by a test; 100+ unit tests now cover matching, the CheapShark layer, wishlist, PSN and i18n.
- CI gained an inline-script guard, a type check and a nightly external-API health check; the
  mock-Chrome browser harness lives in `tests/harness/`; an **experimental, untested** Firefox
  build target exists in `scripts/build.py`.

**Not included (and why):** importing your PSN wishlist and a PS Plus catalog badge need Sony data
with no public, verifiable source; "similar games" needs a genre data source; bundle detection
needs a bundle feed. They stay on the roadmap rather than shipping unverified.

<br clear="right">

---

<a id="v2-6-0"></a>
<img src="store-assets/badges/v2-6-0.png" width="120" align="right" alt="v2.6.0 — Renamed">

## v2.6.0 — Renamed, again (hopefully for the last time)

- **PS Store Insight is now PS Store Enhancer** — same extension, same developer. Shorter, and
  says exactly what it does: it enhances the PlayStation Store page you're already on. Nothing
  about your settings, PSN connection, wishlist, or owned-games list changes. Backups exported
  under any older name still import correctly.
- **GitHub repo renamed** to match.

**New look**
- **New icon** — cleaner mark, still recognizable at 16px in the toolbar.
- **Updated screenshots and promotional images** for the Chrome Web Store listing, including
  Hebrew-localized versions, all built from the extension's real UI and colors rather than
  generic mockups.
- **Expanded website** — the landing page now shows real screenshots of every major feature
  (product page cards, live search, the stats dashboard, the popup) instead of icon-only
  feature tiles.

**Docs & support links**
- **This file** — the full version history in plain, readable Markdown, linked from the README,
  the website, and the in-extension changelog page.
- **A unique badge per release** — every version here has its own small graphic (color +
  category + version number), so the history is easier to scan at a glance.
- **README overhaul** — added the extension's icon, fixed several stale details (locale key
  counts, project structure, a couple of missing APIs), and linked this changelog.
- **Support links updated** — added Ko-fi and Buy Me a Coffee alongside a corrected Patreon URL,
  replacing the old one everywhere it appeared.

No functional changes to the extension's PS Store features in this release.

<br clear="right">

---

<a id="v2-5-0"></a>
<img src="store-assets/badges/v2-5-0.png" width="120" align="right" alt="v2.5.0 — Renamed">

## v2.5.0 — Renamed, and a real feature drop

- **GameDeals+ is now PS Store Insight** — same extension, same developer, same free/open-source
  project. The new name better reflected what it actually does.

**New**
- 🔎 **Live search suggestions** — as you type in the PS Store search box, an enriched dropdown
  shows box art and the cheapest PC price for matching titles. Selecting one jumps straight to
  PS Store's own search results. No new permissions required.
- 🎉 **"What's new" surfaces automatically** — after any update, a highlight card appears in the
  popup and a dismissible banner appears on the store page.
- 📊 **Library & Wishlist stats** — a dashboard on the settings page shows games owned, wishlist
  size, total wishlist value, and deals ready to buy — all computed from data already fetched,
  no extra API calls.
- 🔔 **Toolbar badge** — the extension icon shows a live count of wishlist deals at or below
  your target price (green), or a dot when there's an unread "what's new" (red).
- 🎁 **Edition transparency** — cross-platform price rows are tagged when a listing is for a
  different bundle/edition (Deluxe, Ultimate, GOTY, etc.) than the page you're viewing.
- ♿ **Accessibility** — every settings toggle has a screen-reader label; the search-suggestions
  dropdown uses listbox/option roles with keyboard selection state.

**Deliberately not included, and why**
Importing your PSN wishlist automatically and per-trophy rarity percentages both need real
testing against Sony's private API, which can't be verified without a live PSN account in the
loop — shipping either blind risks the kind of reviewer-facing breakage this project hit before.
A Firefox port is parked for the same reason. Edge already works today since it's Chromium-based
— no code changes needed, just a separate store listing.

<br clear="right">

---

<a id="v2-4-0"></a>
<img src="store-assets/badges/v2-4-0.png" width="120" align="right" alt="v2.4.0 — Feature">

## v2.4.0

- **Wishlist notifications are now clickable** — clicking a price-drop alert opens that game's
  PlayStation Store page.
- **"Check prices now" button** — manually refresh all wishlist prices from the options page
  instead of waiting for the daily check.
- **Support the project** — added a donation link in the popup, options, welcome page, and
  landing page. The extension stays free and open-source either way.

<br clear="right">

---

<a id="v2-3-2"></a>
<img src="store-assets/badges/v2-3-2.png" width="120" align="right" alt="v2.3.2 — Security">

## v2.3.2 — Security & compliance

- **MV3 CSP fix** — moved the welcome page and changelog page scripts out of inline
  `<script>` blocks (which Manifest V3 blocks) into external files. The welcome page's
  "Open Settings" button and the changelog's theme detection actually work now.
- **Attribute-safe escaping** — `esc()` / `escapeHtml()` now escape quotes too, hardening
  against markup-breakout from unusual game titles.
- **Privacy policy refreshed** — now lists notifications, contextMenus, the currency-rate
  endpoint, and the daily wishlist price checks; removed a stale unused-permission entry.

<br clear="right">

---

<a id="v2-3-1"></a>
<img src="store-assets/badges/v2-3-1.png" width="120" align="right" alt="v2.3.1 — Polish">

## v2.3.1 — UX honesty & dev infrastructure

**UX honesty & clarifications**
- **Wishlist disclaimer** — the wishlist UI now clearly states alerts use cross-platform PC
  prices (Steam/Epic/GOG, USD). PSN-only prices aren't tracked.
- **HowLongToBeat link** — the trophy card now links out for accurate playtime data.
- **"What's new" popup on minor/major updates.**
- **Keyboard shortcut** — Alt+Shift+G opens the popup.
- **Import loading state** — the Import button spinner runs while JSON is parsed.

**Developer experience**
- Pure helpers (`slugify`, `fuzzyMatch`, `computeBasePrice`, `classifyTitle`) extracted for
  unit testing, with 21 Jest tests covering the matching/pricing/classification logic.
- ESLint + Prettier configs; CI runs lint + tests + locale validation on every PR.
- GitHub Actions release workflow — push a `v*` tag, get a Release with both zips attached.
- GitHub Pages live with a landing page + privacy policy.
- Hebrew README, CONTRIBUTING guide, issue templates.

<br clear="right">

---

<a id="v2-3-0"></a>
<img src="store-assets/badges/v2-3-0.png" width="120" align="right" alt="v2.3.0 — Major">

## v2.3.0

**New features**
- ⭐ **Wishlist with price alerts** — track games, get a desktop notification when the
  cross-platform cheapest price drops below your target.
- 💱 **Display currency** — convert cross-platform prices to your local currency (18 supported),
  powered by daily exchange rates.
- 🎨 **Light theme** — Auto / Dark / Light, applied consistently across the extension.
- 🌍 **Auto-detect region** — picked up from the PS Store URL on first visit.
- 🖱️ **Right-click search** — highlight any text, right-click to price-compare it.
- 📤 **Backup & Restore** — export owned games and wishlist to JSON, restore anytime.

**Improvements**
- Trophy database expanded with 50+ popular PS5 titles.
- Cross-platform card shows a currency tag and converts prices using daily rates.
- Search-grid filtering debounced and moved to `requestIdleCallback` — lower CPU on infinite
  scroll.
- Friendlier error messages when upstream APIs are temporarily down.
- Theme-aware injected cards.

<br clear="right">

---

<a id="v2-2-3"></a>
<img src="store-assets/badges/v2-2-3.png" width="120" align="right" alt="v2.2.3 — Compliance">

## v2.2.3 — Compliance & review-friction fixes

- De-emphasized PSN integration in the description and UI — clearly marked Optional/Advanced.
- Added NPSSO format validation to catch invalid tokens before hitting Sony's API.
- Friendlier error messaging for PSN auth failures.
- Shortened the extension description in 5 locales to fit the Chrome Web Store's character limit.
- Added reviewer notes for the Chrome Web Store review team.

<br clear="right">

---

<a id="v2-2-2"></a>
<img src="store-assets/badges/v2-2-2.png" width="120" align="right" alt="v2.2.2 — Compliance">

## v2.2.2

- Removed an unused permission that a Chrome Web Store automated review had flagged.
- Removed an unused host permission.

<br clear="right">

---

<a id="v2-2-1"></a>
<img src="store-assets/badges/v2-2-1.png" width="120" align="right" alt="v2.2.1 — Fixes">

## v2.2.1

- i18n: replaced hardcoded Hebrew error strings with proper locale keys.
- RTL: cards now respect the user's selected language direction (was hardcoded RTL).
- PSN: trophy lookup now paginates through up to 1500 titles (was capped at 50).
- PSN: library cap raised from 2000 to 5000 titles.
- PSN: owned-games list now excludes DLC, avoiding false filter matches.
- Price chart transparently tagged as "Estimated history."
- Better base-price formula for indie vs. AAA games.
- Stricter fuzzy-match threshold with a length-ratio check.
- Avatar URL XSS hardening.
- Background message handler now catches handler errors.

<br clear="right">

---

*PS Store Enhancer is not affiliated with, endorsed by, or connected to Sony Interactive
Entertainment, PlayStation, or any of their subsidiaries.*
