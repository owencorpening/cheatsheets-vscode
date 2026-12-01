# CLAUDE.md — cheatsheets-vscode

## Status
- **State:** 0.2.0 is Marketplace-ready (icon, license, README, metadata, fixes). CI and a tag-driven release workflow are in .github/workflows.
- **Next action:** Owen sets up Trusted Publishing for this repo on the Marketplace, makes the Open VSX namespace and OVSX_PAT secret, then pushes tag v0.2.0. Plan: the "Cheatsheets product plan" Claude Doc.
- **Last updated:** 2026-11-29

## What this is

VS Code extension that renders local markdown and HTML cheatsheets in the secondary sidebar. List panel on the left, content on the right. One keypress to show/hide.

- Supports `.md` and `.html` files from a user-configured folder
- Retains state when hidden — no re-loading on toggle
- Fully local, no internet required

## Install (dev)

```bash
npm test                  # node --test with a small vscode mock (test/vscode-mock.js)
npx @vscode/vsce package  # builds cheatsheets-<version>.vsix
code --install-extension cheatsheets-0.2.0.vsix
```

- Markdown is rendered by vendored marked (media/marked.cjs, MIT). Update it by copying lib/marked.cjs from the marked npm package.
- The icons come unchanged from the Cheatsheets kit in oat-assets: brand/cheatsheets/neon/exports/vscode-marketplace-icon-128.png is images/icon.png (neon since 2026-11-29), and brand/cheatsheets/exports/vscode-view-icon.svg is media/icon.svg (no neon SVG yet). Change them in the kit, then copy again (oat-standards standards/repo-branding.md).
- README images must use absolute raw.githubusercontent.com URLs so they show on the Marketplace.

## Deploy

```bash
bash deploy.sh
```

## Release

Pushing a tag `v<version>` runs .github/workflows/release.yml: it checks the tag against package.json, runs the tests, builds one .vsix and publishes it to the Visual Studio Marketplace and Open VSX. Nothing else publishes.

1. Bump `version` in package.json and add a CHANGELOG.md entry; merge to master.
2. `git tag v0.2.0 && git push origin v0.2.0`

One-time setup, all Owen's:
- Marketplace: add a trusted publisher on publisher `owencorpening` for repository owencorpening/cheatsheets-vscode, workflow release.yml (same as Draftsman).
- Open VSX: the `owencorpening` namespace, and an `OVSX_PAT` repository secret for the first release. After it, register the trusted publisher on open-vsx.org (owencorpening.oat-cheatsheets, this repo, release.yml) and delete the secret.
- The extension ID is `owencorpening.oat-cheatsheets`: the Marketplace refuses a new extension whose `name` another publisher already uses, and `CrazyCheatsheets.cheatsheets` has `cheatsheets` (v0.2.0's first release failed on it, 2026-12-01). The display name is OAT Cheatsheets; inside VS Code it's still Cheatsheets.
- Optional: a `PRIVATE_NAMES` repository secret (one pattern per line) turns on scripts/check-private-names.sh in CI and release.

## Repo
- owencorpening/cheatsheets-vscode
- First version April 2026
