#!/usr/bin/env bash
# Rebuilds media/prism.cjs: Prism's tokenizer and the languages listed below, in one file.
# Run it only to change the languages or the Prism version. Needs npm and a network connection.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="$PWD/media/prism.cjs"
PRISM=1.30.0
ESBUILD=0.25.12
# In dependency order: a language comes after the ones it builds on.
LANGUAGES='markup css clike javascript typescript bash shell-session powershell python json yaml toml ini sql diff git ignore docker makefile go rust java c'

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cd "$WORK"
echo '{"private":true}' > package.json
npm install --silent --no-audit --no-fund "prismjs@$PRISM" "esbuild@$ESBUILD"
# The language files expect a global called Prism. This hands them the module instead, so
# nothing is added to the globals this extension shares with others.
echo "export { default as Prism } from 'prismjs/components/prism-core.js';" > shim.js
{
  for language in $LANGUAGES; do echo "import 'prismjs/components/prism-$language.js';"; done
  echo "export const tokenize = Prism.tokenize, languages = Prism.languages;"
} > entry.js
npx esbuild entry.js --bundle --minify --charset=utf8 --platform=node --format=cjs --inject:./shim.js \
  --define:global=undefined --legal-comments=none --log-level=warning --outfile=out.cjs \
  --banner:js="// Prism $PRISM, https://prismjs.com, MIT licence: see prism-LICENSE.md. Built by scripts/build-prism.sh; don't edit."
cp out.cjs "$OUT"
{ printf '# Prism %s\n\nhttps://github.com/PrismJS/prism\n\n' "$PRISM"; cat node_modules/prismjs/LICENSE; } > "${OUT%.cjs}-LICENSE.md"
wc -c "$OUT"
