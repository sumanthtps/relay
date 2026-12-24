#!/bin/sh
set -eu
[ "$(uname -s)" = Darwin ] || exit 0
mkdir -p out/native
for name in dia-listen dia-hand paste-files; do
  parse=""
  [ "$name" = dia-listen ] && parse="-parse-as-library"
  swiftc -module-cache-path "${TMPDIR:-/tmp}/relay-swift-cache" $parse -swift-version 5 -target "$(uname -m)-apple-macosx14.0" -O "native/$name.swift" -o "out/native/$name"
  codesign --force --sign - "out/native/$name"
done
clang -O2 -Wall -Wextra -target "$(uname -m)-apple-macosx14.0" native/term.c -o out/native/term
codesign --force --sign - out/native/term
