# Publishing to Microsoft Edge Add-ons

Edge is Chromium-based, so the **Chrome build is submitted unchanged** — no code or manifest
differences are needed. This is a manual, parallel store submission.

1. Build: `python scripts/build.py` → `dist/edge/ps-store-enhancer-vX.Y.Z-edge.zip` (the same content as the Chrome one).
2. Sign in to the [Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview)
   (free developer account) → **Edge Add-ons** → **Create new extension** → upload the zip.
   The publisher display name is **Solvaris** (the same in every store); check it in the account
   settings before submitting.
3. **Availability**: all markets, public.
4. **Properties**: category *Shopping*; the privacy policy URL is
   `https://drummingbird1.github.io/ps-store-enhancer/privacy-policy.html`; website
   `https://drummingbird1.github.io/ps-store-enhancer/` (Hebrew listing: `…/he/`); support URL `…/issues`.
5. **Store listings**: reuse `store-assets/STORE-LISTING.txt` (description, ≤132-char short description,
   permission justifications), the logo `store-assets/edge-logo-300.png`, the screenshots in `store-assets/screenshots/<lang>/` and the tiles in
   `store-assets/promo/<lang>/`. One listing per language is optional — the 16 UI languages are built in.
6. **Notes for certification**: paste `store-assets/REVIEWER-NOTES.md`.
7. Submit. Edge review usually takes a few business days.

Things worth knowing:

* Edge ignores Chrome-only extras gracefully; the optional `webRequest` permission and the
  `_execute_action` shortcut (`Alt+Shift+G`) work the same way.
* Keep the two listings' version numbers in step — publish both on every release.
* Link the Edge listing from the README and the website once it is live.
