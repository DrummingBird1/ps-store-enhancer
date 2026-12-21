# PS Store Enhancer

Chrome extension (Manifest V3, 16 languages) that adds lowest-ever prices and cross-platform comparison to the PlayStation Store. Formerly GameDeals+ and PS Store Insight; the repository is `ps-store-enhancer`.

<!-- BEGIN core-rules v2 (generated from the shared core-rules.md; do not edit by hand) -->

## Core rules (apply to every agent)

- Read this file first. If `HANDOFF.local.md` or `NOTES.local.md` exist next to it, read them too (local only, not in git).
- Never push, force-push or create remotes unless the owner explicitly asks. Work on a branch named `agent/<tool>-<topic>`; merge to `main` only through a pull request.
- Never commit or print secrets (`.env`, keys, tokens). Keep personal paths, emails and private repo names out of tracked files.
- Package managers: JavaScript uses the one the repo's lockfile shows (`npm` for `package-lock.json`, otherwise `pnpm`), Python uses `uv`. Do not switch without being asked.
- Dev servers listen on `127.0.0.1` only, unless the owner asks otherwise.
- Do not delete or overwrite user data. Move it to an archive folder or ask first, and do a dry run before bulk changes.
- Make the smallest change that solves the task. Run this project's own check and test commands (see Run and Test in this file) and say what you ran and what you could not verify.
- If you have no access to the repository (a chat-only agent), return a unified diff or complete files, and list what the owner should verify.

<!-- END core-rules -->

## Layout

- `extension/`: the shippable extension. Translations are `extension/_locales/<lang>/messages.json`; English is the reference set.
- `store-assets/`: everything for the store listings (screenshots and promo tiles per language, icons, listing texts, reviewer notes, version badges). `site/`: the GitHub Pages website source; `npm run build:site` builds it into `build/site/` with the privacy policy from `docs/PRIVACY.md` (Hebrew: `docs/PRIVACY.he.md`), the changelog from `CHANGELOG.md` and the pictures from `store-assets/`, so `site/` holds no pictures.
- `dist/<browser>/` (`chrome/`, `edge/`, `firefox/`) holds only the packages to upload; `build/` is scratch (unpacked builds, asset drafts). Both are git-ignored. Replaced assets and older packages go to `archive/<version>/` (local, git-ignored); never delete or overwrite them.
- `scripts/build.py` builds `dist/<browser>/`. `tests/` holds the Jest suites. `CHANGELOG.md` records user-visible changes.
- `docs/`: every document except `README.md`, `CHANGELOG.md`, `LICENSE` and the agent files (`ROADMAP.md`, `SECURITY.md`, `CONTRIBUTORS.md`); translated READMEs are in `docs/readme/`. `.github/` keeps `CONTRIBUTING.md`, `TESTING.md` and `MESSAGING.md`.
- The root keeps only `README.md`, `LICENSE`, `CHANGELOG.md`, the agent files, `package.json` with its lockfile and the tool configs that must sit there. Local working files go to `.artifacts/` (git-ignored).
- `.github/workflows`: `ci.yml` (lint + tests on pull requests), `release.yml` (build and publish on a tag), `pages.yml` (landing page), `api-health.yml`.

## Commands

- `npm install`
- `npm test` (Jest), `npm run lint`, `npm run format:check`, `npm run validate-locales`
- `python scripts/build.py` builds the store zips into `dist/<browser>/`

## Rules

- User-visible strings go through `_locales`: add the key to every locale, then run `npm run validate-locales`.
- Do not commit `dist/`, `build/`, `.env` files, store credentials or API keys.
- Changes go through a branch and a pull request; do not push to `main` and do not force-push. CI must pass.
- Do not tag a release or publish to a store without the owner's approval.
