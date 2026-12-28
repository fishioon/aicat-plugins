#!/bin/sh
set -eu
project=$PWD
case "$1" in
  claude) export CLAUDE_PROJECT="$project"; test_name=TestExternalClaude ;;
  codebuddy) test_name=TestExternalCodeBuddy ;;
  agy) export AGY_PROJECT="$project"; test_name=TestExternalAGY ;;
  *) echo "Unknown plugin: $1" >&2; exit 2 ;;
esac
overlay_name=$1
shift
if [ "${1:-}" = --aicat ]; then shift; fi
aicat=$(cd "${1:-../../../aicat}" && pwd)
export AICAT_BUN="$aicat/bin/channel-host/bun"
test -x "$AICAT_BUN" || { echo "Missing $AICAT_BUN" >&2; exit 1; }
out=$(mktemp -d)
trap 'rm -r "$out"' EXIT
if [ "$overlay_name" = codebuddy ]; then
  archive=$(npm pack --ignore-scripts --silent --pack-destination "$out")
  export CODEBUDDY_PACKAGE="$out/$archive"
fi
mkdir "$out/channel-host"
ln -s "$AICAT_BUN" "$out/channel-host/bun"
# Each plugin's tests run against the host checkout without editing its files.
node -e 'console.log(JSON.stringify({Replace:{[process.argv[1]]:process.cwd()+"/e2e/host_test.go"}}))' \
  "$aicat/internal/extension/${overlay_name}_external_test.go" > "$out/overlay.json"
cd "$aicat"
go test -c -tags=e2e -overlay="$out/overlay.json" -o "$out/check" ./internal/extension
"$out/check" -test.v -test.run "^${test_name}$" -test.timeout 10m
