# Store listing descriptions

The detailed store description of PS Store Enhancer in all 16 languages the extension supports.
Each file is plain text and is meant to be pasted **as is** into the description field of that
language in the store dashboard. The files are named like the folders in `extension/_locales/`.

| File | Store language | Characters |
|------|----------------|-----------:|
| `en.txt` | English | 7,555 |
| `he.txt` | Hebrew | 6,544 |
| `ar.txt` | Arabic | 6,903 |
| `de.txt` | German | 8,844 |
| `es.txt` | Spanish | 8,805 |
| `fr.txt` | French | 9,238 |
| `it.txt` | Italian | 8,781 |
| `ja.txt` | Japanese | 4,254 |
| `ko.txt` | Korean | 4,483 |
| `nl.txt` | Dutch | 8,519 |
| `pl.txt` | Polish | 8,456 |
| `pt_BR.txt` | Portuguese (Brazil) | 8,595 |
| `ru.txt` | Russian | 8,501 |
| `tr.txt` | Turkish | 8,232 |
| `zh_CN.txt` | Chinese (Simplified) | 3,413 |
| `zh_TW.txt` | Chinese (Traditional) | 3,437 |

Characters are counted the way the dashboards count them (an emoji is two). Chrome Web Store allows
up to 16,000 characters and Microsoft Edge Add-ons up to 10,000; the longest file here is
9,238. Firefox Add-ons (AMO) takes the same plain text: it keeps the line breaks and turns the
addresses into links. No Markdown anywhere (`#`, `**`, `[]()`): the stores show it as typed.
Check the dashboards if those limits change.

Every file ends with one line, marked 🤖, that discloses that the extension was built with the help of
AI and reviewed by the developer. Keep it when a description changes.

## What every description holds (rule R-AI-39)

One opening line saying what it does and for whom; emoji-headed sections with `•` bullets; then
🔒 privacy, 🆕 "New in <version>" (3 to 5 lines), 🔗 links, the disclaimer and the 🤖 line. The links
block names, in every language: the extension's page on the Solvaris site (`/he/` for Hebrew), the
Solvaris site, the privacy policy, support (GitHub issues), and Ko-fi, Buy Me a Coffee and Patreon.
`tests/store-listing.test.js` fails when a language lacks its file, a link is missing, or Markdown
appears.

## Store form fields (Chrome Web Store, Microsoft Edge Add-ons, Firefox AMO)

| Field | URL |
|---|---|
| Website / homepage | https://drummingbird1.github.io/ps-store-enhancer/ (Hebrew listing: https://drummingbird1.github.io/ps-store-enhancer/he/) |
| Support | https://github.com/DrummingBird1/ps-store-enhancer/issues |
| Privacy policy | https://drummingbird1.github.io/ps-store-enhancer/privacy-policy.html |

## Where the other listing fields come from

- **Name and short description (132 characters):** `extName` / `extDesc` in
  `extension/_locales/<lang>/messages.json` — the stores read them from the extension, so they are
  translated already and validated by the tests.
- **Category, permission justifications, single purpose:** `../STORE-LISTING.txt` (English only; those
  fields are not localized in the dashboards).

## Updating a description

1. Change `en.txt` first and keep `../STORE-LISTING.txt` in sync (its detailed description is a copy
   of `en.txt`).
2. Apply the same change to every other file. All files share one structure: an intro paragraph,
   15 emoji-headed sections and 67 bullets, in the same order — keep it that way so a diff between
   two languages stays readable.
3. Reuse the wording of the extension's own UI (button, theme and setting names) from
   `extension/_locales/<lang>/messages.json`.
4. Recount the characters and update the table above.

Only claim what the extension does; if a feature depends on something that has not been verified
(for example a live PSN connection), say so in the pull request, not in the store text.

The "No servers of our own" bullet names every host the extension contacts and the pictures the browser
loads on its own (live-search thumbnails, the PSN avatar). Keep it equal to the third-party table and the
"Pictures" section of `docs/PRIVACY.md`: when a host or a picture source is added, change it
in all 16 files and recount the characters.

## Status

The 15 translations were drafted by Claude and have **not** been reviewed by native speakers. A
quick read by a speaker of each language before publishing is recommended, most of all for Arabic,
Japanese, Korean and Chinese.
