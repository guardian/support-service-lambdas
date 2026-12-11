#!/usr/bin/env bash
set -euo pipefail

publisher="$(cd "$(dirname "$0")" && pwd)/publishBuildcheckDependencies.sh"
temp="$(mktemp -d)"
trap 'rm -r -- "$temp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0

gh() {
  printf '%s\n' "$*" >> "$GH_LOG"
  case "$1 $2" in
    'pr list')
      if [[ " $* " == *' --state merged '* ]]; then
        printf '[{"url":"https://github.com/example/repo/pull/1","isCrossRepository":false}]\n'
      elif [[ -n "${TEST_PR-}" ]]; then
        printf '[{"number":42,"url":"https://github.com/example/repo/pull/42","isCrossRepository":false}]\n'
      else
        printf '[]\n'
      fi
      ;;
    'pr create') printf 'https://github.com/example/repo/pull/42\n' ;;
    'pr edit'|'pr close'|'auth setup-git') ;;
    *) printf 'Unexpected gh call: %s\n' "$*" >&2; return 1 ;;
  esac
}
export -f gh

git init -q --bare --initial-branch=main "$temp/origin.git"
git clone -q "$temp/origin.git" "$temp/base"
(
  cd "$temp/base"
  mkdir -p buildcheck/data handlers/example modules/example
  printf 'pin 1\n' > buildcheck/data/dependencies.ts
  printf 'lock 1\n' > pnpm-lock.yaml
  printf '{}\n' > handlers/example/package.json
  printf '{}\n' > modules/example/package.json
  git add buildcheck/data/dependencies.ts pnpm-lock.yaml handlers/example/package.json modules/example/package.json
  git -c user.name=Fixture -c user.email=fixture@example.com commit -q -m Fixture
  git push -q origin main HEAD:refs/heads/test/baseline
)

publishFixture() {
  local run="$1" existing="$2" base="$3" branch=automation/buildcheck-dependencies
  if [[ "$base" != main ]]; then
    branch="automation/buildcheck-dependencies-for/$base"
  fi
  BASE_BRANCH="$base" DEFAULT_BRANCH=main UPDATE_BRANCH="$branch" \
    RUNNER_TEMP="$temp" GITHUB_REPOSITORY=example/repo GITHUB_RUN_ID=123 \
    GITHUB_OUTPUT="$temp/$run.outputs" GH_LOG="$temp/$run.log" TEST_PR="$existing" \
    bash "$publisher"
}

runPublisher() {
  local run="$1" pin="$2" lock="$3" existing="$4" base="${5-main}"
  git clone -q --branch "$base" "$temp/origin.git" "$temp/$run"
  (
    cd "$temp/$run"
    printf 'pin %s\n' "$pin" > buildcheck/data/dependencies.ts
    printf 'lock %s\n' "$lock" > pnpm-lock.yaml
    publishFixture "$run" "$existing" "$base"
  )
}

printf '> **Warning: uneven AWS SDK releases.**\n' > "$temp/buildcheckVersions.md"
runPublisher create 2 2 ''
grep -F 'pr create --base main --head automation/buildcheck-dependencies' "$temp/create.log"
grep -F 'Warning: uneven AWS SDK releases' "$temp/buildcheckUpdate.md"
grep -Fx 'Previous Buildcheck update: https://github.com/example/repo/pull/1' "$temp/buildcheckUpdate.md"
botRef=refs/heads/automation/buildcheck-dependencies
sha="$(git --git-dir="$temp/origin.git" rev-parse "$botRef")"

runPublisher same 2 2 42
grep -F 'pr edit 42' "$temp/same.log"
grep -Fx 'status=The update branch already contains the proposed changes.' "$temp/same.outputs"
[[ "$(git --git-dir="$temp/origin.git" rev-parse "$botRef")" == "$sha" ]]

runPublisher removeStale 2 1 42
[[ "$(git --git-dir="$temp/origin.git" show "$botRef:pnpm-lock.yaml")" == 'lock 1' ]]

runPublisher close 1 1 42
grep -F 'pr close 42' "$temp/close.log"
grep -Fx 'status=Closed obsolete update PR.' "$temp/close.outputs"

runPublisher branch 2 2 '' test/baseline
grep -F 'pr create --base test/baseline --head automation/buildcheck-dependencies-for/test/baseline' "$temp/branch.log"
grep -F '[TEST: test/baseline]' "$temp/branch.log"
grep -F 'Test run:' "$temp/buildcheckUpdate.md"

(
  cd "$temp/base"
  git -c user.name=Fixture -c user.email=fixture@example.com commit -q --allow-empty -m 'Advance main'
  git push -q origin main
)
(
  cd "$temp/close"
  if publishFixture stale 42 main; then
    echo 'Expected publication to fail for a stale checkout' >&2
    exit 1
  fi
)
[[ ! -e "$temp/stale.log" ]]
echo 'Buildcheck publisher tests passed'
