#!/bin/zsh
# Builds the Chromium Embedded Framework from source with the codecs stock CEF leaves out (H.264, AAC),
# at exactly the CEF commit the `cef` crate ships, so the result is a drop-in for the framework it downloads.
#
#   scripts/build-cef.sh [automate-git flags…]
#
# For Apple Silicon, the only Mac Bark is for. Flags go to CEF's automate-git.py: --force-update after a
# sync that was cut short, say.
#
# BARK_CEF_ROOT (default ~/Developer/bark-chromium) holds depot_tools and the checkout: about 120 GB. The minimal distribution lands in $BARK_CEF_ROOT/cef/chromium/src/cef/binary_distrib.
# Bump CEF_COMMIT (from the crate's cef_version.h, CEF_COMMIT_HASH) whenever the `cef` crate moves.
# CHROMIUM_CHECKOUT builds that CEF on a newer Chromium tag of the same branch than the one CEF pins
# (CHROMIUM_BUILD_COMPATIBILITY.txt), for Chrome's security fixes before CEF releases them: CEF's API, so the
# crate, stays the same. Leave it empty to build CEF's own pin; drop it when CEF_COMMIT moves past it.
# CEF's own patches are made for its pin: where one no longer applies to CHROMIUM_CHECKOUT,
# chromium/patches/cef-chromium-<CHROMIUM_CHECKOUT's version>.patch rebases it in CEF's checkout first, so
# CEF's patcher finds it fitting.
#
# Bark's patches (chromium/patches) go on after CEF's own: cef-bark-tabs.patch to the CEF checkout, which
# makes Bark's pages Chrome's own tabs (docs/chromium-embedder.md), and the ones chromium/patches/series lists
# to Chromium, in its order. So CEF is first checked out and patched without building, then built as it stands.
#
# Codecs: proprietary_codecs + ffmpeg_branding=Chrome add H.264 and AAC. FFmpeg is linked into the
# framework, as in Chrome: is_component_ffmpeg (a separate libffmpeg.dylib) breaks CEF's build, whose V8
# snapshot generator then cannot find the library. What LGPL asks of that, and the patents behind H.264 and
# AAC, are licensing questions (docs/chromium-embedder.md).
set -euo pipefail

CEF_BRANCH=8127
CEF_COMMIT=89004482e7003e635a6178275ac8c294c1512103
CHROMIUM_CHECKOUT=refs/tags/158.0.8127.137
ROOT=${BARK_CEF_ROOT:-$HOME/Developer/bark-chromium}

ARCH_FLAG=--arm64-build

mkdir -p $ROOT/cef
[[ -d $ROOT/depot_tools ]] || git clone https://chromium.googlesource.com/chromium/tools/depot_tools.git $ROOT/depot_tools
curl -fsSL -o $ROOT/automate-git.py \
	https://raw.githubusercontent.com/chromiumembedded/cef/$CEF_COMMIT/tools/automate/automate-git.py

export PATH=$ROOT/depot_tools:$PATH
export CEF_USE_GN=1
export GN_DEFINES="is_official_build=true proprietary_codecs=true ffmpeg_branding=Chrome"
export CEF_ARCHIVE_FORMAT=tar.bz2

PATCHES=${0:A:h:h}/chromium/patches
SRC=$ROOT/cef/chromium/src

automate() {
	python3 $ROOT/automate-git.py \
		--download-dir=$ROOT/cef \
		--depot-tools-dir=$ROOT/depot_tools \
		--branch=$CEF_BRANCH \
		--checkout=$CEF_COMMIT \
		${CHROMIUM_CHECKOUT:+--chromium-checkout=$CHROMIUM_CHECKOUT} \
		$ARCH_FLAG \
		--minimal-distrib-only \
		--no-debug-build \
		--with-pgo-profiles \
		--no-chromium-history \
		--no-distrib-docs \
		--build-log-file \
		"$@"
}

# Applies `patch` in `dir` once: a patch already in is left as it is.
apply() {
	local dir=$1 patch=$2
	if git -C $dir apply --reverse --check $patch 2>/dev/null; then
		echo "Already applied: ${patch:t}"
	else
		git -C $dir apply $patch
		echo "Applied: ${patch:t}"
	fi
}

# With --no-chromium-history, automate-git moves a checkout to another Chromium by deleting src (and every
# build in src/out) and syncing it again. Build another Chromium in its own BARK_CEF_ROOT instead.
WANT=${CHROMIUM_CHECKOUT:t}
if [[ -n $WANT && -f $SRC/chrome/VERSION ]]; then
	HAVE=$(awk -F= '{ v[$1] = $2 } END { print v["MAJOR"] "." v["MINOR"] "." v["BUILD"] "." v["PATCH"] }' \
		$SRC/chrome/VERSION)
	[[ $HAVE == $WANT ]] || {
		echo "$SRC is Chromium $HAVE, not $WANT: moving it would delete it and its builds." >&2
		echo "Build in a new BARK_CEF_ROOT (about 120 GB), e.g. BARK_CEF_ROOT=~/Developer/bark-chromium-$WANT." >&2
		exit 1
	}
fi

# CEF's checkout is cloned and patched before automate-git applies CEF's patches to Chromium, so a CEF patch
# rebased for CHROMIUM_CHECKOUT is in place when they go on.
CEF_DIR=$ROOT/cef/cef
CEF_REBASE=$PATCHES/cef-chromium-${CHROMIUM_CHECKOUT:t}.patch
if [[ -n $CHROMIUM_CHECKOUT && -f $CEF_REBASE ]]; then
	[[ -d $CEF_DIR ]] || git clone https://github.com/chromiumembedded/cef.git $CEF_DIR
	git -C $CEF_DIR fetch --quiet origin
	git -C $CEF_DIR checkout --quiet $CEF_COMMIT
	apply $CEF_DIR $CEF_REBASE
	# The copy in Chromium's tree, from an earlier run, is the one CEF's patcher reads.
	[[ ! -d $SRC/cef ]] || apply $SRC/cef $CEF_REBASE
fi

automate --no-build "$@"
apply $SRC/cef $PATCHES/cef-bark-tabs.patch
# One patch a line (a name has no spaces): blank lines and `#` comments are skipped.
while IFS= read -r patch || [[ -n $patch ]]; do
	patch=${patch//[[:space:]]/}
	[[ -z $patch || $patch == \#* ]] && continue
	[[ -f $PATCHES/$patch ]] || { echo "chromium/patches/series names $patch, which is not there" >&2; exit 1; }
	apply $SRC $PATCHES/$patch
done < $PATCHES/series
automate --no-update --force-build "$@"
