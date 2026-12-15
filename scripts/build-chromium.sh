#!/bin/zsh
# Checks out and builds plain Chromium (the `chrome` target) at the version CEF 8127 is built on: the base of
# the Chromium embedder spike (docs/chromium-embedder.md). No Bark patches yet.
#
#   scripts/build-chromium.sh [arm64|x64]     (default: this Mac's arch)
#
# BARK_CEF_ROOT (default ~/Developer/bark-chromium) holds depot_tools and the checkout ($ROOT/chromium/src).
# The build lands in out/Spike-<arch>. It runs at low priority, so a CEF build beside it keeps the CPU.
set -euo pipefail

ARCH=${1:-$(uname -m | sed 's/x86_64/x64/')}
CHROMIUM_VERSION=158.0.8127.108
ROOT=${BARK_CEF_ROOT:-$HOME/Developer/bark-chromium}
[[ $ARCH == arm64 || $ARCH == x64 ]] || { echo "usage: $0 [arm64|x64]" >&2; exit 2; }

[[ -d $ROOT/depot_tools ]] || git clone https://chromium.googlesource.com/chromium/tools/depot_tools.git $ROOT/depot_tools
export PATH=$ROOT/depot_tools:$PATH
export DEPOT_TOOLS_UPDATE=0

mkdir -p $ROOT/chromium
cd $ROOT/chromium
cat > .gclient <<EOF
solutions = [{
  "name": "src",
  "url": "https://chromium.googlesource.com/chromium/src.git@refs/tags/$CHROMIUM_VERSION",
  "managed": False,
  "custom_deps": {},
  "custom_vars": {"checkout_pgo_profiles": True},
}]
target_os = ["mac"]
EOF
gclient sync --no-history --shallow -D --nohooks
gclient runhooks

cd src
OUT=out/Spike-$ARCH
mkdir -p $OUT
cat > $OUT/args.gn <<EOF
target_cpu = "$ARCH"
is_debug = false
is_component_build = true
symbol_level = 0
proprietary_codecs = true
ffmpeg_branding = "Chrome"
enable_widevine = true
EOF
gn gen $OUT
nice -n 10 autoninja -C $OUT chrome
