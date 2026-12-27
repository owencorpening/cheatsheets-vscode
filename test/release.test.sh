#!/usr/bin/env bash
# Tests bin/release and scripts/check-private-names.sh in temporary clones, with
# a local folder as origin and stand-ins for gh and npx. Run: npm run test:release
# (Not part of npm test, because bin/release runs npm test.)
#
# Nothing here can reach GitHub or a store: git may only use local folders, the
# stand-ins never call the real programs, and a tag that is pushed, a release or
# a store command fails the test it happens in.
# RELEASE_SCRIPT and NAMES_SCRIPT test other copies of the two scripts.
set -uo pipefail
SRC=$(cd "$(dirname "$0")/.." && pwd)
RELEASE_SCRIPT=${RELEASE_SCRIPT:-$SRC/bin/release} NAMES_SCRIPT=${NAMES_SCRIPT:-$SRC/scripts/check-private-names.sh}
W=$(mktemp -d); W=$(cd "$W" && pwd -P); trap 'chmod -R u+rw "$W"; rm -rf "$W"' EXIT
unset "${!GIT_@}" "${!GH_@}" GITHUB_TOKEN VSCE_PAT OVSX_PAT PRIVATE_NAMES PRIVATE_NAMES_SINCE PRIVATE_NAMES_ALL
export GIT_ALLOW_PROTOCOL=file GIT_CONFIG_GLOBAL=$W/gitconfig GIT_CONFIG_NOSYSTEM=1 TMPDIR=$W/tmp HOME=$W/home
export npm_config_update_notifier=false npm_config_offline=true RELEASE_POLLS=1 LANG=C.UTF-8 BAD=$W/bad LOG=$W/log
mkdir "$W/tmp" "$W/home" "$W/fake"
printf '[user]\nname = Test\nemail = test@example.com\n[init]\ndefaultBranch = master\n[advice]\ndetachedHead = false\n' > "$GIT_CONFIG_GLOBAL"

# --- the stand-ins ---

cat > "$W/fake/gh" <<'GH'
#!/usr/bin/env bash
echo "$*" >> "$CALLS"
case "$1 $2" in
  "pr list") [ ! -f "$ORIGIN.pr" ] || echo https://github.test/pull/9 ;;
  "pr create") touch "$ORIGIN.pr"; echo https://github.test/pull/9
    while [ $# -gt 0 ]; do [ "$1" != --body-file ] || cp "$2" "$ORIGIN.body"; shift; done ;;
  "pr checks") [ -z "${CHECKS_WAIT:-}" ] || { touch "$ORIGIN.waiting"; sleep 30; }
    [ -z "${CHECKS_FAIL:-}" ] || { echo "a check says BROKEN"; exit 1; } ;;
  "pr merge") [ -z "${MERGE_FAILS:-}" ] || { echo "merge refused"; exit 1; }
    t=$(mktemp -d); git clone -q "$ORIGIN" "$t" && cd "$t" && git merge -q --no-ff -m "Merge pull request #9" "origin/$(git for-each-ref --format='%(refname:lstrip=3)' 'refs/remotes/origin/release-*')" && git push -q origin HEAD
    rm -rf "$t" "$ORIGIN.pr" ;;
  "pr view") git -C "$ORIGIN" rev-parse master ;;
  *) echo "gh $*" >> "$BAD"; exit 1 ;;
esac
GH
# Packs what bin/release expects, and what a test adds, leaves out or changes.
cat > "$W/fake/npx" <<'NPX'
#!/usr/bin/env bash
case "$*" in "--yes @vscode/vsce@"[0-9]*" package --out "*.vsix) ;; *) echo "npx $*" >> "$BAD"; exit 1 ;; esac
t=$(mktemp -d); here=$PWD out=${!#}
sed -n "/^VSIX_FILES='/,/^'/p" bin/release | sed '1d;$d' | while read -r f; do mkdir -p "$t/$(dirname "$f")"; echo x > "$t/$f"; done
cp "$here/package.json" "$t/extension/"; cd "$t"
[ -z "${PACK:-}" ] || eval "$PACK"
zip -qrD "$out" . ; rm -rf "$t"
NPX
for f in vsce ovsx curl; do printf '#!/bin/sh\necho "%s $*" >> "$BAD"; exit 1\n' $f > "$W/fake/$f"; done
chmod +x "$W"/fake/*; export PATH="$W/fake:$PATH"

# --- the tests' own tools ---

fails=0 n=0
# check <what it shows> <condition>
check() {
  if [ -s "$BAD" ]; then echo "  FAIL  $1: it called $(cat "$BAD")"; fails=$((fails + 1)); : > "$BAD"
  elif eval "$2"; then echo "  ok    $1"
  else echo "  FAIL  $1"; fails=$((fails + 1)); tail -15 "$LOG" | sed 's/^/          /'; fi
}
said() { grep -qF -- "$1" "$LOG"; }
leftover() { ls "$TMPDIR" | grep "^release"; }
# Everything in the clone that a stopped release must leave alone. dist/ is git-ignored and may hold a package.
state() { git rev-parse HEAD; git branch --show-current; git for-each-ref refs/heads refs/tags refs/stash; git status --porcelain; git worktree list; leftover; }
remote() { git ls-remote "$ORIGIN"; }
rel() { BEFORE=$(state) REMOTE=$(remote); : > "$CALLS"; bin/release "$@" > "$LOG" 2>&1 < /dev/null; code=$?; }
# stops <what it shows> <what the message says>: refused, and the clone and origin are as they were.
stops() { check "$1" '[ $code != 0 ] && said "'"$2"'" && [ "$(state)" = "$BEFORE" ] && [ "$(remote)" = "$REMOTE" ] && ! grep -q "pr create" "$CALLS"'; }
commit() { git add -A; git commit -qm "$1"; git push -q origin master; }
npm_test() { sed -i "s|\"test\": \"[^\"]*\"|\"test\": \"$1\"|" package.json; }

# A clone on master whose origin is a folder that refuses tags. npm test is a stub.
fresh() {
  n=$((n + 1)); R=$W/$n ORIGIN=$W/$n.git CALLS=$W/$n.calls; export ORIGIN CALLS; : > "$CALLS"
  mkdir "$R"; (cd "$SRC" && git ls-files -co --exclude-standard -z | xargs -0 tar cf -) | tar xf - -C "$R"
  cd "$R" || exit 1
  cat "$RELEASE_SCRIPT" > bin/release; cat "$NAMES_SCRIPT" > scripts/check-private-names.sh; rm scripts/private-names-floor
  rm -f test/release.test.sh # it has the made-up names
  printf '# Changelog\n\n## Unreleased\n\n- Something new.\n\n## %s\n\n- Something old.\n' "$NOW" > CHANGELOG.md
  npm_test true
  git init -q; git add -A; git commit -qm start; git tag "v$NOW"; git clone -q --bare . "$ORIGIN"
  printf '#!/bin/sh\ncase $1 in refs/tags/*) echo "a pushed tag, $1" >> "$BAD"; exit 1 ;; esac\n' > "$ORIGIN/hooks/update"; chmod +x "$ORIGIN/hooks/update"
  git remote add origin "$ORIGIN"; git fetch -q; git branch -qu origin/master; git remote set-head origin master
}
NOW=$(sed -n 's/^  "version": "\([^"]*\)".*/\1/p' "$SRC/package.json")
NEXT=$(awk -F. '{print $1"."$2+1".0"}' <<< "$NOW") LATER=$(awk -F. '{print $1"."$2+2".0"}' <<< "$NOW")

echo "The tests themselves"
fresh; : > "$LOG"
check "origin is a folder, and git refuses any other kind" '[ "$(git remote -v | grep -vc "$ORIGIN")" = 0 ] && ! git ls-remote https://github.com/owencorpening/cheatsheets-vscode > "$LOG" 2>&1 && said "not allowed"'
check "gh and npx are the stand-ins" '[ "$(command -v gh)$(command -v npx)" = "$W/fake/gh$W/fake/npx" ]'
git tag try; git push -q origin try 2> /dev/null; git tag -d try > /dev/null
if grep -q "refs/tags/try" "$BAD"; then : > "$BAD"; check "a pushed tag is noticed" true; else check "a pushed tag is noticed" false; fi

echo "A release"
fresh; rel --dry-run "$NEXT"
check "a dry run finishes and changes nothing, here or in origin" '[ $code = 0 ] && [ "$(state)" = "$BEFORE" ] && [ "$(remote)" = "$REMOTE" ] && [ ! -s "$CALLS" ]'
check "a dry run shows the changelog entry and builds the package" 'said "Dry run: nothing committed" && said "- Something new." && [ -f "dist/cheatsheets-$NEXT.vsix" ]'
DAY=$(date +%F); rel "$NEXT"; DAYS="$DAY|$(date +%F)" M=$(git rev-parse HEAD)
check "a full run finishes, merges and tidies up" '[ $code = 0 ] && [ -z "$(git status --porcelain)" ] && [ "$(git branch | wc -l)" = 1 ] && [ "$(git worktree list | wc -l)" = 1 ] && [ -z "$(leftover)" ] && [ "$(git ls-remote --heads origin | wc -l)" = 1 ] && [ "$(git -C "$ORIGIN" rev-parse master)" = "$M" ]'
# There is no lock file, as the extension has no dependencies.
check "only package.json and the changelog changed, and in package.json only the version" '[ "$(git diff --name-only "v$NOW" HEAD | xargs)" = "CHANGELOG.md package.json" ] && [ "$(git diff "v$NOW" HEAD -- package.json | grep "^+ ")" = "+  \"version\": \"$NEXT\"," ]'
check "the changelog has a dated section under an empty Unreleased" 'tr "\n" "~" < CHANGELOG.md | grep -qE "^# Changelog~~## Unreleased~~## $NEXT \(($DAYS)\)~~- Something new.~~## $NOW~~- Something old.~$"'
check "the pull request has the version and the entry" 'grep -q -- "pr create --base master --head release-$NEXT --title Release $NEXT " "$CALLS" && [ "$(cat "$ORIGIN.body")" = "- Something new." ]'
check "the steps have the tag command with the merge commit" 'said "git tag v$NEXT $M" && said "git push origin v$NEXT" && said "THIS PUBLISHES AT ONCE" && said "README is the same"'
check "no tag was made" '[ "$(git tag)" = "v$NOW" ] && [ "$(git ls-remote --tags origin | wc -l)" = 1 ]'
rel "$NEXT"
check "run again: the same steps, with no second pull request" '[ $code = 0 ] && said "is merged already" && said "git tag v$NEXT $M" && [ "$(state)" = "$BEFORE" ] && ! grep -q "pr create" "$CALLS"'

echo "Refusals"
rel "$LATER"; stops "an empty Unreleased" "so there is nothing to release"
git tag "v$NEXT"; rel "$NEXT"; stops "a tag that exists here" "already tagged"
git tag -d "v$NEXT" > /dev/null; git -C "$ORIGIN" tag "v$NEXT"; rel "$NEXT"
check "a tag that exists only in origin" '[ $code != 0 ] && said "already tagged" && [ "$(remote)" = "$REMOTE" ] && [ "$(git rev-parse HEAD)" = "$M" ] && [ -z "$(git status --porcelain)" ]'
fresh; rel 0.0.9; stops "a lower version" "lower than the present version"
for v in 1.4 1.4.0.1 1.04.0 1.4.0-beta x ""; do rel ${v:+"$v"}; check "not a version: \"$v\"" '[ $code != 0 ] && { said "isn'"'"'t a version like" || said Usage; } && [ "$(state)" = "$BEFORE" ]'; done
rel "$NEXT" "$LATER"; stops "two versions" "Usage"
rel --dryrun "$NEXT"; stops "a misspelt option" "Usage"
echo x >> README.md; rel "$NEXT"; stops "uncommitted changes" "uncommitted changes"; git checkout -q README.md
echo x > new.txt; rel "$NEXT"; stops "a file that isn't committed" "uncommitted changes"; rm new.txt
git switch -qc other; rel "$NEXT"; stops "the wrong branch" "releases are made from master"; git switch -q master; git branch -qD other
git branch "release-$NEXT"; rel "$NEXT"; stops "a release branch that is already here" "already a local branch"; git branch -qD "release-$NEXT"
git commit -q --allow-empty -m mine; rel "$NEXT"; stops "ahead of origin" "aren't on GitHub yet"; git reset -q --hard HEAD~1
git clone -q "$ORIGIN" "$W/elsewhere"; git -C "$W/elsewhere" commit -q --allow-empty -m theirs; git -C "$W/elsewhere" push -q
rel --dry-run "$NEXT"; check "behind origin: brought up to date first, a dry run too" '[ $code = 0 ] && [ "$(git log -1 --format=%s)" = theirs ] && [ "$(remote)" = "$REMOTE" ]'
git reset -q --hard HEAD~1; git commit -q --allow-empty -m mine; rel "$NEXT"
check "neither ahead nor behind but apart" '[ $code != 0 ] && said "couldn'"'"'t fast-forward" && [ "$(git log -1 --format=%s)" = mine ] && [ -z "$(git status --porcelain)" ]'

fresh; npm_test "echo BROKEN; false"; commit broken; rel "$NEXT"; stops "a failing test, with its output" "BROKEN"
fresh
PACK='echo x > extension/notes.txt' rel "$NEXT"; stops "a package with an unexpected file" "extension/notes.txt"
PACK='rm extension/src/find.js' rel "$NEXT"; stops "a package with a file missing" "extension/src/find.js"
PACK='head -c 300000 /dev/urandom > extension/readme.md' rel "$NEXT"; stops "a package that is too big" "over the limit of"
PACK='sed -i "s/\"version\": \"[^\"]*/\"version\": \"9.9.9/" extension/package.json' rel "$NEXT"; stops "a package with another version inside" "says version 9.9.9"
export PRIVATE_NAMES=zorblat; rel --dry-run "$NEXT"; check "private names are checked when they are set" '[ $code = 0 ] && said "private names ("'
echo "for Zorblat" > docs/note.md; commit note; rel "$NEXT"; stops "a private name" "docs/note.md: line(s) 1"; unset PRIVATE_NAMES
fresh; printf '#!/bin/sh\necho "hook says NO"; exit 1\n' > "$ORIGIN/hooks/pre-receive"; chmod +x "$ORIGIN/hooks/pre-receive"; rel "$NEXT"; stops "a push that is refused" "hook says NO"

echo "Stopped halfway"
# after <file that shows it is under way> <version>: starts a release and presses Ctrl+C then.
after() {
  BEFORE=$(state) REMOTE=$(remote); set -m; bin/release "$2" > "$LOG" 2>&1 < /dev/null & p=$!; set +m
  for _ in $(seq 100); do [ ! -e "$1" ] || break; sleep 0.1; done
  kill -INT -- "-$p"; wait "$p"; code=$?
}
fresh; npm_test "touch $W/testing; sleep 30"; commit slow
after "$W/testing" "$NEXT" 2> /dev/null; stops "Ctrl+C during the tests" "Nothing was changed."
fresh; same='[ $code != 0 ] && said "open and not merged: https://github.test/pull/9" && [ "$(state)" = "$BEFORE" ] && [ "$(git -C "$ORIGIN" rev-parse master)" = "$(git rev-parse HEAD)" ]'
export CHECKS_WAIT=1; after "$ORIGIN.waiting" "$NEXT" 2> /dev/null; unset CHECKS_WAIT
check "Ctrl+C while waiting for the checks: says the pull request is open" "$same"
CHECKS_FAIL=1 rel "$NEXT"; check "a failed check: not merged" "$same"' && said BROKEN && ! grep -q "pr merge" "$CALLS"'
MERGE_FAILS=1 rel "$NEXT"; check "a refused merge" "$same"' && said "merge refused"'
rel "$NEXT"; check "then it carries on from the open pull request" '[ $code = 0 ] && ! grep -q "pr create" "$CALLS" && said "git tag v$NEXT $(git rev-parse HEAD)" && [ -z "$(git status --porcelain)" ]'

echo "check-private-names.sh, with a made-up name"
names() { PRIVATE_NAMES=$'  zorblat\r\n\nquux(corp|ltd)' scripts/check-private-names.sh > "$LOG" 2>&1; code=$?; }
found() { check "$1" '[ $code = 1 ] && said "'"$2"'" && ! grep -qi "zorblat\|quux" "$LOG"'; }
fresh; names; check "a clean run" '[ $code = 0 ] && said "no private names found"'
printf 'one\ntwo ZorBlat\nQuuxLtd\n' > note.md; names; found "in a file that isn't committed yet, whatever the case" "note.md: line(s) 2,3"
git add -A; git commit -qm note; names; found "in a committed file" "note.md: line(s) 2,3"
printf 'one\ncaf\351 zorblat\n' > note.md; names; found "in a file that isn't UTF-8" "note.md: line(s) 2"
# On macOS, cut stops at a line that isn't UTF-8. This stand-in does too, so that Linux tests it as well.
mkdir "$W/cut"; printf '#!/usr/bin/env bash\n[[ "${LC_ALL:-}" = C ]] || { echo "cut: stdin: Illegal byte sequence" >&2; exit 1; }\nexec "%s" "$@"\n' "$(command -v cut)" > "$W/cut/cut"; chmod +x "$W/cut/cut"
PATH="$W/cut:$PATH" LC_ALL=C.UTF-8 names; found "in a file that isn't UTF-8, where cut stops at such a line" "note.md: line(s) 2"
echo fine > note.md; ln -s ../zorblat/x link; names; found "in what a link points to" "link: "; rm link
echo x > Zorblat.txt; names; found "in a file name, without showing it" "a file path matches"; rm Zorblat.txt
if [ "$(id -u)" != 0 ]; then chmod 000 note.md; names; check "a file that can't be read is no clean run" '[ $code = 2 ] && ! said "no private names found"'; chmod 644 note.md; fi
git add -A; git commit -qm "Thanks to zorblat"; names; found "in a new commit message" ": message"
{ echo zorblat; seq 60000; } > "$W/long"; git commit -q --amend -F "$W/long"; names; found "at the start of a very long message" ": message"
git push -q origin master; names; check "a message that is already published is left alone" '[ $code = 0 ]'
PRIVATE_NAMES_ALL=1 names; found "unless every message is asked for" ": message"
PRIVATE_NAMES='(' scripts/check-private-names.sh > "$LOG" 2>&1; code=$?; check "a pattern that isn't valid" '[ $code = 2 ] && said "not a valid"'
PRIVATE_NAMES=' ' scripts/check-private-names.sh > "$LOG" 2>&1; code=$?; check "no names at all" '[ $code = 2 ] && said "nothing to check against"'

echo
if [ $fails = 0 ]; then echo "All passed."; else echo "$fails failed."; exit 1; fi
