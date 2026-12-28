#!/bin/sh
set -eu
if [ "${1:-}" = --aicat ]; then shift; fi
plugin="$PWD/plugins/deepseek"
aicat=$(cd "${1:-../aicat}" && pwd)
out=$(mktemp -d)
trap 'rm -r "$out"' EXIT
ln -s "$aicat/bin/channel-host" "$out/channel-host"
cd "$aicat"
# Exercise this working tree without changing the host's pinned dependency.
cp go.mod "$out/test.mod"
cp go.sum "$out/test.sum"
go mod edit -modfile="$out/test.mod" -replace="github.com/fishioon/aicat-plugins/plugins/deepseek=$plugin"
go test -modfile="$out/test.mod" -c -tags=e2e -o "$out/check" ./internal/extension
AICAT_TEST_DSH_LIVE=1 "$out/check" -test.v -test.run '^TestLiveDSH$' -test.timeout 12m
