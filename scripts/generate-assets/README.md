# Asset generators

Python/Pillow scripts for the parts of the store listing that are drawn, not captured: the icon and the
per-version release badges. Two scripts are still **sources of shipped assets**. The store pictures and the promo
tiles are made by `capture/` (below), in every language.

| Script | Writes (into `build/asset-drafts/`) | Ships as |
|--------|-----------------------------------|----------|
| `gen_badges.py` | `badges/vX-Y-Z.png`, one per version | `store-assets/badges/` |
| `capture/icon.js` (Node, Chromium) | the icon at 16, 32, 48, 128, 300 and 512 px, and the 128 px store icon with 96 px of art | `extension/icons/`, `store-assets/icon.png`, `store-assets/store-icon-128.png`, `store-assets/edge-logo-300.png`, `site/assets/icon.png`; the 512 master to `build/asset-drafts/icons/` for the tiles |

Run any of them from the **repo root**:

```bash
node scripts/generate-assets/capture/icon.js .      # the icon, every size (drawn as SVG)
python scripts/generate-assets/gen_badges.py       # one badge per released version
```

Needs `Pillow` (`pip install Pillow`) and Windows' bundled Segoe UI / Arial fonts.
`mockkit.py` is the shared drawing toolkit that `gen_badges.py` imports. `gen_promo.py` is the older, English-only
Pillow version of the promo tiles (it cannot lay out Arabic or CJK text); kept for reference.

Everything is written to `build/asset-drafts/` (git-ignored, safe to regenerate anytime) — review
the output, then copy whatever you're keeping into `store-assets/` (and `extension/icons/` for a new
icon, and `site/assets/` for anything the website embeds — see `store-assets/README.md` for why
that's a separate copy). Move whatever you're replacing into `archive/` instead of deleting it.

## The store screenshots are real captures, not generator output

The five screenshots per language in `store-assets/screenshots/<lang>/` (and the website's copies of the
English set in `site/assets/screenshot-*.png`) are **real 1280×800 captures** of the extension
running in Chrome on the real PlayStation Store, with sample data. The scripts below are **legacy
mockup tools** from before that: they draw the old, pre-"Midnight Glass" look with `mockkit.py`
(`gen_popup.py` even at 640×400) and write to `build/asset-drafts/screenshots/`. Kept for reference
only. **Do not use them for the store screenshots**: copying their output into `store-assets/` would
replace the real captures with outdated drawings.

```bash
python scripts/generate-assets/gen_screenshots.py  # LEGACY mockup: product page (EN + HE)
python scripts/generate-assets/gen_screenshots2.py # LEGACY mockup: live search suggestions (EN + HE)
python scripts/generate-assets/gen_screenshots3.py # LEGACY mockup: library & wishlist stats (EN + HE)
python scripts/generate-assets/gen_popup.py        # LEGACY mockup: toolbar popup (EN + HE, 640×400)
```

(Hebrew in these mockups goes through `mockkit.rtl_visual()` / `rtl_fix()`, because Pillow does no bidi
reordering; `rtl_visual()` needs `python-bidi`.)

### Retaking the store pictures (`capture/`)

`capture/` drives a fresh Chromium profile over the DevTools protocol (Node 22+, a Chromium installed by Playwright).
It never signs in and never connects a PSN account; it only opens public store pages.

```bash
python scripts/build.py                                     # builds build/chrome (unpacked)
node scripts/generate-assets/capture/icon.js .               # the icon the tiles use
node scripts/generate-assets/capture/shots.js build/chrome <raw dir> <lang> [game title]
node scripts/generate-assets/capture/tiles.js <raw dir> <tile dir> . <lang> ...
python scripts/generate-assets/capture/place.py <raw dir> <tile dir> . <lang> ...
```

`shots.js` sets the extension's language, opens the store in that language's region, adds sample data (a wishlist
with priorities and groups, a pre-order, a budget, two purchases, an owned game and a price history) and takes the
five pictures plus the card and popup for the tiles, at 1.5×. Pass the game's title as that store spells it when it
differs (Japan lists Stray as ストレイ). `tiles.js` lays out both tiles in HTML, in the language's own direction and
wording (`strings.json`), and `place.py` scales everything into `store-assets/screenshots/<lang>/` and
`store-assets/promo/<lang>/`. Copy the website's pictures over `site/assets/` afterwards (English, plus the Hebrew
product page and the English marquee tile as `og-image.png`).

If a run stops before the popup (it happens on slow store pages), set `ONLY_POPUP=1` and run `shots.js` again: it
skips the store pages and takes only the list page and the popup.

Look at every picture before committing it: a store region can show a different game list, and a slow page can be
captured half drawn.

To add a new version's badge: add a row to `gen_badges.py`'s `VERSIONS` list (version, a short
category label describing what actually shipped, and a color).
