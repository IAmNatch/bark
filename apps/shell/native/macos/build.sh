#!/bin/bash
# Called from the Rune crate. Only the final link can see both implementations.
set -euo pipefail
out=$1
target=$2
mac=$(dirname "$0")
engine="$mac/../webkit"
echo "cargo:rerun-if-changed=$engine"
mkdir -p "$out"/{host,desktop,pages,renderer}
compile() {
  local dir=$1 name=$2
  shift 2
  swiftc -O -target "$target" -parse-as-library -whole-module-optimization \
    -emit-object -emit-module -module-name "$name" -I "$out/host" \
    -emit-module-path "$out/$dir/$name.swiftmodule" -o "$out/$name.o" "$@"
}
compile host BarkHost "$mac/Host.swift"
compile pages BarkPages "$engine"/{Pages,PageEngine,Agent,Popups}.swift
compile desktop BarkDesktop "$mac"/{Desktop,Windows,Menu}.swift
compile renderer BarkRune -I "$out/desktop" Window.swift Intro.swift Toast.swift Surface.swift Frames.swift Reader.swift Pointer.swift
swiftc -O -target "$target" -emit-library -I "$out/host" -I "$out/desktop" -I "$out/pages" -I "$out/renderer" \
  "$mac/Compose.swift" "$out"/{BarkHost,BarkDesktop,BarkPages,BarkRune}.o -o "$out/libBarkNative.dylib"
