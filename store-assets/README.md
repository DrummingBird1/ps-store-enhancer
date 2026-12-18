# Store assets

Everything used for the store listings (Chrome Web Store, Firefox Add-ons, Edge Add-ons) and social/community posts. The five screenshots per
language (and the website's copies) are real captures of the extension running in Chrome on the real
PlayStation Store (taken from the "Midnight Glass" build, scaled to 1280×800; the wishlist and the price
history in them are sample data). There is a full set for each of the 16 languages the extension speaks, each
taken with the extension and the store in that language. The promo tiles are composed per language around two more
captures in that language (the Price Insight card and the popup) by `scripts/generate-assets/capture/`; the icon and
the version badges are drawn by the other scripts in `scripts/generate-assets/`, from the extension's own colour
palette.

The sample text in the pictures (the wishlist's group names and note, the tile wording) is a machine translation in
every language but English and Hebrew; a native speaker has not checked it yet.

## Layout

```
icon.png                        Logo (128×128), referenced from the READMEs
store-icon-128.png              The Chrome Web Store "Store icon": 96×96 of art with 16 px of
                                 clear space, as the dashboard asks. Both come from
                                 scripts/generate-assets/capture/icon.js (no letters and no
                                 PlayStation logo, shapes or colours)
edge-logo-300.png               The same logo at 300×300, the size Edge Add-ons asks for
badges/                         One small graphic per released version — version number + a
                                 category label (RENAMED/SECURITY/MAJOR/…) + a color, used in
                                 CHANGELOG.md and the GitHub Release body
promo/<lang>/                   One folder per language code (en, he, ar, de, …, zh_TW), each with:
  small-tile-440x280.png        Small promo tile (optional, shown in search/category results)
  marquee-tile-1400x560.png     Marquee promo tile (optional, used only if featured)
promo/src/                      The older English-only captures used by the legacy gen_promo.py
screenshots/<lang>/             One folder per language code, the same 16 as `extension/_locales/`.
                                 Upload en/ as the default set and each other folder under its
                                 language in the dashboard (Store Listing → language dropdown)
STORE-LISTING.txt               English description + permission justifications, copy-paste ready
store-listing/                  The detailed description in all 16 languages, one .txt per language
REVIEWER-NOTES.md               Notes for the Chrome Web Store review team
```

Only store material lives here. The website is `site/` at the top of the repo (see below), the packages to upload are
`dist/<browser>/` (made by `scripts/build.py`), and pictures a newer version replaced go to `archive/<version>/`
(kept on the maintainer's machine, not in git).

Each screenshot language folder has the same five shots, same order:

1. `1-buy-or-wait.png` — a product page with the "buy now or wait" answer and its "Why?" open
2. `2-price-target.png` — setting a target on the PlayStation price, in the store's currency
3. `3-full-list.png` — the full list page with the wishlist
4. `4-search-badges.png` — a store search page with the badges on the games
5. `5-pc-comparison.png` — the PC price comparison on a product page

Chrome Web Store accepts 1280×800 or 640×400 for screenshots; all 80 here are 1280×800. Arabic and Hebrew are
right to left, as the extension shows them. Never put one language's picture in another language's folder: when a
screen changes, retake it in every language.

To retake them, use `scripts/generate-assets/capture/` (see its README): it loads the built extension in a fresh
Chromium profile, sets the language, opens the store in the matching region, adds the sample data and takes every
picture at 1.5×, then scales them to 1280×800. It never signs in and never connects a PSN account.

## Why the website (`site/`) has its own copies of a few images

`site/` (the website at the top of the repo, deployed by `.github/workflows/pages.yml`) is kept self-contained — its
icon, og-image, the feature screenshots (the four English ones and a Hebrew product page) and the bundled Rubik
font (`site/fonts/`, with its licence) live inside it rather than reaching up into
the folders above. That's a deliberate simplicity choice, not a hard constraint (the Pages deploy
uploads `site/` as its own artifact, so it could reference sibling folders): keeping the
site's asset set small and separate means a change to the store-listing screenshots doesn't
silently change what the website shows, and vice versa. If you update one of those images here,
copy the update into `site/assets/` too.

## Regenerating

Only the promo tiles (`capture/tiles.js`, from each language's captures), the version badges (`gen_badges.py`) and the icon
(`gen_icon.py`) are generated: see `scripts/generate-assets/README.md`. Output lands in `build/asset-drafts/`
(git-ignored) for review before you copy anything into this folder.

The screenshots are **not** generated. `gen_screenshots*.py` and `gen_popup.py` are legacy mockup tools (old
look, the popup at 640×400); running them and copying their output here would replace the real captures with
outdated drawings. Retake the screenshots as described above.

## Adding a language

When a language is added to `extension/_locales/`, add it to the capture script's language table and to
`capture/strings.json` (the tile wording), then take its full set: the five screenshots in `screenshots/<lang>/`
and the two tiles in `promo/<lang>/`.
