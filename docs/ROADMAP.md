# Roadmap

> 🇮🇱 מפת הדרכים של הפרויקט (באנגלית). רעיונות והצעות יתקבלו בשמחה ב-[Discussions](https://github.com/DrummingBird1/ps-store-enhancer/discussions) או ב-[Issues](https://github.com/DrummingBird1/ps-store-enhancer/issues).

What has shipped in **PS Store Enhancer**, what is partly done, and what is only an idea. This is a status list, not a commitment: there are no dates, and items can change or be dropped. The detailed history is in the [CHANGELOG](../CHANGELOG.md).

## Shipped

**v4.0.0 — Bullseye**
- Price targets on the PlayStation Store price, in the store's own currency: an amount, a "% off", the lowest price recorded, or any sale.
- A "buy now or wait" answer with visible rules and an honest "Not enough data yet".
- A full page for the wishlist, owned games and price history, adding many games at once, and first-run choices.
- A price history that is not trimmed, kept apart per game, edition and country.
- Background checks of wishlist pages only after you agree.
- Checked packages for Chrome, Firefox and Edge.

**v3.0.1 — More from Solvaris, and Firefox fixes**
- The first version on Firefox Add-ons was 3.0.0; 3.0.1 fixed its review link and asks for consent before connecting PSN.

**v3.0.0 — Checked against the real store**
- Four bugs found on real store pages are fixed: a wrongly recorded PlayStation price, the add-on / DLC / owned-games filters, cards placed below the editions list, and blank gaps where results were hidden.
- PlayStation price history in Price Insight: lowest price you have seen, sale details, PlayStation Plus price, the store's own 30-day low, trend and the gap to the cheapest PC price. Real recorded prices only, the latest 400 days with a price, included in the backup.
- Prices are also recorded from search results (for games you already track) and, once a day, from the saved page of each wishlisted game.
- "Check this page" in the popup tests every lookup on the current store page; a broken lookup switches off only its own card.
- Local network log in Settings, and a single allow-list for the hosts the extension may contact.
- Tests now run on saved real store pages.

**v2.7.1 — PSN connection fix**
- Connecting to PSN follows the documented sign-in flow of the open-source [psn-api](https://github.com/achievements-app/psn-api) project ([#1](https://github.com/DrummingBird1/ps-store-enhancer/issues/1)).
- Connection errors name the failing step, and the local Diagnostics log records Sony's short error name.

**v2.7.0 — Accuracy and trust**
- Exact cross-platform prices: the right game, never a DLC, map or sequel.
- Metacritic and Steam scores from CheapShark; no API key needed.
- Price Insight uses real data only: lowest PC price ever, today's cheapest, and the trend your own browser recorded. Also price per hour of play and hints about usual sale dates.
- Wishlist: "% off" targets, notes, sorting and filtering, weekly digest, read-only share link (nothing is uploaded).
- Product page: collapsible, reorderable and hideable cards, completionist effort score, "similar difficulty" picks, share-this-deal image, first-run tour.
- Search: ✓ / ★ markers for owned and wishlisted games, junk results filtered out, `/` to focus the search box.
- Local Diagnostics log and "Erase all my data".
- High-contrast theme, reduced-motion support, screen-reader announcements, visible keyboard focus.
- Six new languages, 16 in total: Italiano, Polski, Türkçe, Nederlands, 简体中文, 繁體中文.
- Community-editable trophy data in `extension/data/trophies.json`.
- Developer tooling: type check, inline-script guard and nightly API health check in CI, a mock-Chrome test harness, and a documented message API ([`.github/MESSAGING.md`](../.github/MESSAGING.md)).

## Partly done

- **PSN connection** — implemented against the reference flow and a strict test double of Sony's servers; more verification with real accounts is welcome (see Diagnostics in Settings when reporting a problem).
- **Per-trophy rarity** — available as an experimental setting.
- **Store of the all-time low** — the lowest PC price ever and its date are shown; which store held it is not.
- **Edge** — the package is built and was tested in Edge; it is not in the Edge store yet.
- **Accessibility** — focus and screen-reader support are in; a full tab-order audit is still to do.
- **Translations** — the newest languages have not yet been reviewed by native speakers.

## Planned

- Native-speaker review of translations, and a visual check of right-to-left layouts (Hebrew, Arabic) on the newest features.
- Refresh the PSN access token shortly before it expires instead of only after a 401.
- Visual regression snapshots for the injected cards.

## Ideas (need a reliable data source first)

- PSN wishlist import.
- PS Plus catalog badge.
- Active bundle detection (needs a bundle feed).
- "Similar games" recommendations (needs genre data).
- Opt-in supporters list on the website.

Contributions are welcome: see [CONTRIBUTING](../.github/CONTRIBUTING.md).
