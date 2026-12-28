#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export AGY_PROJECT="$PWD"
if [ "${1:-}" = --aicat ]; then shift; fi
aicat=$(cd "${1:-../../../aicat}" && pwd)
out=$(mktemp -d)
trap 'rm -r "$out"' EXIT
ln -s "$aicat/bin/channel-host" "$out/channel-host"
# Compile against the real host without writing test files to its checkout.
node -e 'console.log(JSON.stringify({Replace:{[process.argv[1]]:process.cwd()+"/e2e/host_test.go"}}))' \
  "$aicat/internal/extension/agy_external_test.go" > "$out/overlay.json"
cd "$aicat"
go test -c -tags=e2e -overlay="$out/overlay.json" -o "$out/check" ./internal/extension
"$out/check" -test.v -test.run '^TestExternalAGY$' -test.timeout 10m
