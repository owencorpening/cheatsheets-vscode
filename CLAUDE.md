# CLAUDE.md — cheatsheets-vscode

## Status
- **State:** 0.2.0 is live on the VS Code Marketplace and Open VSX as owencorpening.oat-cheatsheets (display name "OAT Cheatsheets"). CI and a tag-driven release workflow are in .github/workflows.
- **Next action:** Release cleanup is done. Both stores use trusted publishing: the Marketplace through vsce `--oidc`, and Open VSX through its trusted publisher (repo owencorpening/cheatsheets-vscode, workflow release.yml). The OVSX_PAT repo secret and the Open VSX token "Cheatsheets release" are deleted. The next release, 0.2.1, is the first Open VSX trusted-publishing run: check that its "Publish to Open VSX" step logs "No OVSX_PAT secret: publishing with Trusted Publishing" and succeeds. Plan: the "Cheatsheets product plan" Claude Doc.
- **Last updated:** 2026-12-01

## What this is

VS Code extension that renders local markdown and HTML cheatsheets in the secondary sidebar. List panel on the left, content on the right. One keypress to show/hide.

- Supports `.md` and `.html` files from a user-configured folder
- Retains state when hidden — no re-loading on toggle
- Fully local, no internet required

## Install (dev)

```bash
npm test                  # node --test with a small vscode mock (test/vscode-mock.js)
npm run test:vscode       # the panel in a real VS Code, driven over its debugging port (test/vscode/); with Docker on Linux, in a dev container too
npx @vscode/vsce package  # builds cheatsheets-<version>.vsix
code --install-extension cheatsheets-0.2.0.vsix
```

- Markdown is rendered by vendored marked (media/marked.cjs, MIT). Update it by copying lib/marked.cjs from the marked npm package.
- The icons come unchanged from the Cheatsheets brand kit, which lives in a private repo outside this one: the kit's neon/exports/vscode-marketplace-icon-128.png is images/icon.png (neon since 2026-11-29), and its exports/vscode-view-icon.svg is media/icon.svg (no neon SVG yet). Change them in the kit, then copy again, following the OAT repo-branding standard. Don't name private repos here: this repo is public, and the private names check reads this file.
- README images must use absolute raw.githubusercontent.com URLs so they show on the Marketplace.

## Deploy

```bash
bash deploy.sh
```

## Release

Pushing a tag `v<version>` runs .github/workflows/release.yml: it checks the tag against package.json, runs the tests, builds one .vsix and publishes it to the Visual Studio Marketplace and Open VSX. Nothing else publishes.

To release, run `bin/release <version>` (README, "Releasing"). It does everything up to the tag; pushing the tag is Owen's. New entries go under "Unreleased" in CHANGELOG.md. A new file that ships must be added to `VSIX_FILES` in bin/release. The lower half of the script is the same in seven repos; change them together.

One-time setup, all Owen's:
- Marketplace: add a trusted publisher on publisher `owencorpening` for repository owencorpening/cheatsheets-vscode, workflow release.yml (same as Draftsman).
- Open VSX: the `owencorpening` namespace, and an `OVSX_PAT` repository secret for the first release. After it, register the trusted publisher on open-vsx.org (owencorpening.oat-cheatsheets, this repo, release.yml) and delete the secret.
- The extension ID is `owencorpening.oat-cheatsheets`: the Marketplace refuses a new extension whose `name` another publisher already uses, and `CrazyCheatsheets.cheatsheets` has `cheatsheets` (v0.2.0's first release failed on it, 2026-12-01). The display name is OAT Cheatsheets; inside VS Code it's still Cheatsheets.
- Optional: a `PRIVATE_NAMES` repository secret (one pattern per line) turns on scripts/check-private-names.sh in CI and release.

## Repo
- owencorpening/cheatsheets-vscode
- First version April 2026
