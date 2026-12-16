#!/bin/sh
set -eu
[ "$(uname -s)" = Darwin ] || exit 0
mkdir -p out/native
swiftc -module-cache-path "${TMPDIR:-/tmp}/relay-swift-cache" -parse-as-library -swift-version 5 -target "$(uname -m)-apple-macosx14.0" -O native/dia-listen.swift -o out/native/dia-listen
codesign --force --sign - out/native/dia-listen
