<p align="center"><img src="store-assets/icon.png" width="96" height="96" alt="PS Store Enhancer icon"></p>

<h1 align="center">🎮 PS Store Enhancer</h1>

<p align="center">Formerly GameDeals+, then PS Store Insight. Price targets on the PlayStation™ Store price, your own price history, a buy-or-wait answer with its reasons, PC price comparison, scores, trophy info and smart filters — no invented data.</p>

<p align="center">
<img src="https://img.shields.io/badge/version-4.0.0-blue" alt="Version">
<img src="https://img.shields.io/badge/manifest-v3-green" alt="Manifest V3">
<img src="https://img.shields.io/badge/languages-16-orange" alt="16 languages">
<img src="https://img.shields.io/badge/license-MIT-brightgreen" alt="MIT License">
<a href="https://github.com/DrummingBird1/ps-store-enhancer/actions/workflows/ci.yml"><img src="https://github.com/DrummingBird1/ps-store-enhancer/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
</p>

<p align="center">
🌐 <a href="https://drummingbird1.github.io/ps-store-enhancer/"><b>Landing page</b></a> ·
📝 <a href="CHANGELOG.md">Changelog</a> ·
🔒 <a href="https://drummingbird1.github.io/ps-store-enhancer/privacy-policy.html">Privacy policy</a> ·
📖 <a href="docs/readme/README.he.md">README בעברית</a>
</p>

<p align="center">🗺️ <a href="docs/ROADMAP.md">Roadmap</a> — what shipped and what is planned</p>

<p align="center">🤖 This extension was built with the help of AI and reviewed by the developer.</p>

<p align="center">
❤️ Support this project — <a href="https://ko-fi.com/solvaris1">Ko-fi</a> · <a href="https://buymeacoffee.com/solvaris">Buy Me a Coffee</a> · <a href="https://www.patreon.com/c/Solvaris">Patreon</a>
</p>

---

## ✨ Features

| Feature | Description |
|---------|-------------|
| 🔎 **Live Search Suggestions** | Enriched dropdown (thumbnail + PC price) as you type in the store search box |
| 📉 **Price Insight** | Real lowest-ever PC price (with date), today's cheapest, "near the all-time low" flag, and a trend from prices your own browser recorded — never an invented chart. The **PlayStation Store** part shows the lowest PS price recorded, the sale (was / % off / ends), PlayStation Plus price, the store's own 30-day low, the trend and the gap to the cheapest PC price, for each edition |
| 🎯 **Buy now or wait** | One short answer with a "Why?" that lists the recorded prices and sales behind it. Never a prediction, and "Not enough data yet" when that is the case |
| 🔀 **Cross-Platform** | Price comparison for the **exact game** — Steam, Epic, GOG, Humble (CheapShark) — never a DLC, map or sequel; plus usual-sale hints |
| 🎁 **Edition Transparency** | Flags cross-platform prices that are for a different bundle/edition (Deluxe, GOTY, etc.) than the page you're on |
| 📊 **Review Scores** | Metacritic (PC) and Steam rating badges on the game's page, via CheapShark |
| 🏆 **Trophy Info** | Platinum, difficulty, time, completionist effort score, price per hour, "similar difficulty" picks + live PSN progress |
| 🧩 **Your page, your cards** | Collapse, reorder or hide the cards; share a deal as an image; high-contrast theme; first-run tour |
| 🔗 **PSN Sync** | Connect PSN account to auto-sync game library & DLCs |
| ✓ **Mark as Owned** | One-click button on product pages |
| 📈 **Library & Wishlist Stats** | Dashboard: games owned, wishlist size, total wishlist value, deals ready to buy |
| 🔔 **Toolbar Badge** | Live count of wishlist deals at/below target price on the extension icon |
| ⭐ **Wishlist** | Targets on the PlayStation price in your store's currency (an amount, % off, lowest recorded, any sale) or on the PC price; notes, weekly digest, read-only share link, and an optional daily check (off until you agree) |
| 🗂️ **Full list page** | Wishlist, owned games and price history in one page: sort, filter, totals, price graph, and adding many games at once from links, names, CSV or JSON |
| 🧾 **Purchases & budget** | Mark a game as bought to see what you spent and saved against full prices, month by month; must-haves, your own groups, and a monthly budget that shows which wishlist games fit |
| 📅 **Release dates & pre-orders** | The release date and pre-order mark from the game's own store page, shown in the list, with an alert on release day and when a pre-order's price drops |
| 🛠 **Diagnostics & privacy** | Local diagnostics log (no secrets), a local **network log** of every request the extension sends (host and path only), a **Check this page** button in the popup that tests every lookup on the current store page, and a one-click "Erase all my data" |
| 🧹 **Smart Filters** | Hide add-ons, DLC, currency packs, and owned games |
| 🗣️ **16 Languages** | EN, HE, AR, ES, FR, DE, IT, PT-BR, NL, PL, TR, RU, JA, KO, ZH-CN, ZH-TW + manual selector |
| 💾 **Smart Cache** | TTL-based caching (4h–7d) with cache management UI |

---

## 📁 Project Structure

```
gamedeals-plus/
├── extension/                  ← The extension (load this in developer mode — the source of truth)
│   ├── manifest.json           Manifest V3
│   ├── background.js           Service worker — message router, wishlist, alarms
│   ├── cheapshark.js           Exact-game lookup: deals, all-time low, Metacritic/Steam ratings
│   ├── store-adapter.js        The one place that knows the store's page structure: title, price, tiles, "Check this page"
│   ├── net.js                  Network layer — allow-listed hosts, timeout, local request log
│   ├── content.js              DOM injection — cards, badges, filters, live search
│   ├── content-extras.js       Share-deal image, first-run tour, one-time review prompt
│   ├── styles.css              "Midnight Glass" styles of the injected cards (dark, light, high contrast)
│   ├── fonts.css               @font-face for the bundled font on the extension's own pages
│   ├── fonts-content.css       The same for the cards on store pages (files named by the extension's URL)
│   ├── fonts/                  Rubik (SIL OFL 1.1): five woff2 subsets + OFL.txt — packaged, never downloaded
│   ├── psn.js                  PSN authentication & library API
│   ├── cache.js, diag.js       Smart cache with TTL; local diagnostics log
│   ├── match.js, helpers.js    Pure helpers (title matching, snapshots, scores, …), unit-tested
│   ├── alerts/engine.js        Price targets: which one is met, and when to tell
│   ├── data/                   Price database (IndexedDB), history, migrations, backup, verdict rules, list import,
│   │                           product types, and trophies.json (community-maintained)
│   ├── store/page-data.js      Reads the store page's own data: ids, editions, prices
│   ├── ui/                     Price graph and target editor, shared by the pages and the cards
│   ├── dashboard.html / .js    Full page: wishlist, owned games, price history, purchases, budget, adding many games
│   ├── i18n.js                 Multi-language support with manual override
│   ├── popup.html / .js        Quick controls popup (Auto / Dark / Light switch, Report a problem)
│   ├── options.html / .js      Full settings page + Library & Wishlist stats
│   ├── options.css             Styles of the settings page
│   ├── welcome.html            Onboarding page (shown on first install)
│   ├── changelog.html / .js    In-extension "what's new" page
│   ├── icons/                  Extension icons (16, 48, 128)
│   └── _locales/               16 language translations (the same keys in every language, checked by the `validate-locales` script)
│
├── store-assets/               ← Everything for the store listings (Chrome, Firefox, Edge) and social media
│   ├── README.md               What's here and why
│   ├── EDGE-LISTING.md         How to publish the same build to Microsoft Edge Add-ons
│   ├── STORE-LISTING.txt       Full description, privacy justifications
│   ├── store-listing/          The detailed store description in all 16 languages (one .txt each)
│   ├── REVIEWER-NOTES.md       Notes for Chrome Web Store reviewers
│   ├── icon.png, store-icon-128.png   Logo / store listing icon
│   ├── badges/                 One graphic per released version, used in CHANGELOG.md
│   ├── promo/<lang>/           Promotional tiles (440×280 small, 1400×560 marquee), one folder per language
│   └── screenshots/<lang>/     Five store screenshots (real 1280×800 captures) in each of the 16 languages
│
├── site/                       ← GitHub Pages site source; `npm run build:site` builds it into build/site
│   ├── index.html, he/         Landing page in English and Hebrew (feature tour + screenshots)
│   ├── wishlist.html           Read-only viewer for shared wishlist links (list lives in the URL #fragment)
│   ├── partials/, templates/   Shared header and footer per language; the privacy and changelog page template
│   └── (built in)              privacy-policy.html from docs/PRIVACY*.md, changelog.html from CHANGELOG.md,
│                               pictures from store-assets/ and fonts from extension/fonts/
│
├── dist/                       ← Only the packages to upload (git-ignored, regenerate with scripts/build.py)
│   └── <target>/ps-store-enhancer-vX.Y.Z-<target>.zip   One folder per store: chrome/, edge/, firefox/
│
├── build/                      ← Scratch output (git-ignored): build/<target>/ is the same package unpacked,
│                                 for "Load unpacked" testing; build/asset-drafts/ is the asset scripts' output
│
├── archive/                    ← Older versions (archive/<version>/), kept locally and not in git
│
├── scripts/
│   ├── build.py                Builds and checks the packages (`--target chrome|firefox|edge|all`)
│   ├── check-apis.py           Live check of CheapShark/Frankfurter (nightly in CI)
│   ├── check-csp.py            MV3 CSP guard (no inline scripts/handlers/eval)
│   └── generate-assets/        Pillow scripts for the promo tiles, icon and version badges (see its README)
│
├── docs/                       ROADMAP.md, SECURITY.md, CONTRIBUTORS.md; readme/ holds the translated READMEs
│
├── tests/                      Jest suites (matching, helpers, service worker, content script on saved store pages, network layer, i18n, theme contrast, trophy data) + fixtures
│   └── harness/                Browser harness: real pages + mocked chrome.* (see its README)
├── .github/
│   ├── workflows/              CI (lint+tests on PR) + Release (build + publish on tag)
│   ├── CONTRIBUTING.md         How to contribute
│   ├── TESTING.md              Automated + manual test plan
│   └── MESSAGING.md            The service-worker message API
├── CHANGELOG.md                Full version history, human-readable
├── .gitignore
├── LICENSE
└── README.md                   This file
```

---

## 🚀 Installation

### For Development / Testing

1. Clone this repo
2. Open `chrome://extensions`
3. Enable **Developer mode**
4. Click **Load unpacked** → select the `extension/` folder
5. Navigate to [store.playstation.com](https://store.playstation.com)

### From a store

- Chrome: [Chrome Web Store](https://chromewebstore.google.com/detail/ps-store-enhancer/ndlfmepkjifjbhdchbmhcifjnanhgfjk)
- Firefox 140 or later: [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/ps-store-enhancer/)

---

## 🔗 PSN Account Connection

Connecting your PSN account is **optional**. When connected:
- Your game library syncs automatically every 2 hours
- Games from your PSN played-games list are treated as owned and hidden from search results (Sony does not list DLC there)
- Trophy progress is shown on product pages

**How to connect:**
1. Sign in to [store.playstation.com](https://store.playstation.com)
2. Open extension settings (⚙)
3. Click "Auto-detect" or enter your NPSSO token manually
4. [How to get NPSSO token →](https://ca.account.sony.com/api/v1/ssocookie)

---

## 🌍 Supported Languages

| Language | Code | RTL |
|----------|------|-----|
| English | `en` | No |
| עברית (Hebrew) | `he` | Yes |
| العربية (Arabic) | `ar` | Yes |
| Español | `es` | No |
| Français | `fr` | No |
| Deutsch | `de` | No |
| Italiano | `it` | No |
| Português (BR) | `pt_BR` | No |
| Nederlands | `nl` | No |
| Polski | `pl` | No |
| Türkçe | `tr` | No |
| Русский | `ru` | No |
| 日本語 | `ja` | No |
| 한국어 | `ko` | No |
| 简体中文 | `zh_CN` | No |
| 繁體中文 | `zh_TW` | No |

Language can be set manually in Settings → Extension Language.

---

## 🔌 APIs Used

| API | Purpose | Auth |
|-----|---------|------|
| [CheapShark](https://apidocs.cheapshark.com/) | Exact-game lookup, cross-platform prices, all-time low, Metacritic & Steam ratings, live search suggestions | Free, no key (needs a real User-Agent — a browser provides one) |
| [Frankfurter](https://frankfurter.dev/) | Daily currency exchange rates | Free, no key |
| [PSN (Sony)](https://ca.account.sony.com/) | Library sync, trophies (optional) | NPSSO OAuth |
| [PSPrices](https://psprices.com/) | Price history link | Link only |
| [PSNProfiles](https://psnprofiles.com/) | Trophy guide link | Link only |
| [HowLongToBeat](https://howlongtobeat.com/) | Completion-time link | Link only |

Pictures are the one thing the browser loads straight from other servers: the live-search thumbnails (mostly Steam's image server) and, if PSN is connected, your PSN avatar in Settings. The extension adds nothing to those requests; see the [privacy policy](https://drummingbird1.github.io/ps-store-enhancer/privacy-policy.html).

---

## 📦 Publishing to Chrome Web Store

1. Register at [Chrome Developer Dashboard](https://chrome.google.com/webstore/devconsole) ($5 one-time)
2. The privacy policy (`docs/PRIVACY.md`) is already hosted via GitHub Pages as `privacy-policy.html`
3. Run `python scripts/build.py` → upload `dist/chrome/ps-store-enhancer-vX.Y.Z-chrome.zip`
4. Fill listing using `store-assets/STORE-LISTING.txt`
5. Upload screenshots from `store-assets/screenshots/<lang>/` (en is the default set; add each other language under it)
6. Upload promo images from `store-assets/promo/<lang>/`
7. Set privacy policy URL → submit for review

---

## 🛠 Development

```bash
# Install dependencies
pnpm install

# Unit tests (Jest) — matching, helpers, service worker with real API fixtures, i18n
pnpm test

# Lint + JSDoc type check + MV3 CSP guard
pnpm run lint && pnpm run typecheck && pnpm run check:csp

# Live check that CheapShark / Frankfurter still answer as expected
pnpm run check:apis

# Build the Chrome, Firefox and Edge packages into dist/<browser>/ (unpacked copies in build/)
python scripts/build.py

# See the UI without installing: real pages + mocked chrome.* in any browser tab
python tests/harness/server.py
```

See [.github/TESTING.md](.github/TESTING.md) for the automated + manual test plan before a release. Optional: `pnpm run hooks:install` runs the fast checks before every commit.

---

## 🤝 Contributing

Contributions welcome! See [.github/CONTRIBUTING.md](.github/CONTRIBUTING.md).

---

## ⚠️ Disclaimer

This extension is **not affiliated with, endorsed by, or connected to Sony Interactive Entertainment, PlayStation, or any of their subsidiaries**. PlayStation is a registered trademark of Sony Interactive Entertainment. All product names, logos, and brands are property of their respective owners.

---

## 📄 License

MIT License — see [LICENSE](LICENSE) for details.

Made by Solvaris · [More games, extensions and tools](https://solvaris-website.pages.dev)
