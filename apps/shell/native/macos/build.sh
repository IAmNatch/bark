#!/bin/bash
# Called from the Rune crate. Only the final link can see both implementations.
set -euo pipefail
out=$1
target=$2
mac=$(cd "$(dirname "$0")" && pwd)
renderer=$3
engine="$mac/../webkit"
echo "cargo:rerun-if-changed=$engine"
# Use a fresh module search path. A previous build may have compiled a different adapter.
modules=$(mktemp -d "$out/modules.XXXXXX")
trap 'rm -rf "$modules"' EXIT
mkdir -p "$modules"/{host,desktop,pages,renderer}
compile() {
  local dir=$1 name=$2
  shift 2
  swiftc -O -target "$target" -parse-as-library -whole-module-optimization \
    -emit-object -emit-module -module-name "$name" -I "$modules/host" \
    -emit-module-path "$modules/$dir/$name.swiftmodule" -o "$out/$name.o" "$@"
}
compile host BarkHost "$mac/Host.swift"
compile pages BarkPages "$engine"/{Pages,PageEngine,Agent,Popups}.swift
compile desktop BarkDesktop "$mac"/{AppHost,Desktop,Windows,Menu}.swift
compile renderer BarkRune "$renderer"/{Window,Intro,Toast,Surface,Frames,Reader,Pointer}.swift
swiftc -O -target "$target" -emit-library -I "$modules/host" -I "$modules/desktop" -I "$modules/pages" -I "$modules/renderer" \
  "$mac/Compose.swift" "$out"/{BarkHost,BarkDesktop,BarkPages,BarkRune}.o -o "$out/libBarkNative.dylib"
