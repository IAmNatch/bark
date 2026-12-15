#!/bin/zsh
# Usage: scripts/fetch-cef.sh <arm64|x64> <stock framework>
#
# Prints the Chromium Embedded Framework to pack for the arch: Bark's build of it (scripts/build-cef.sh,
# with the codecs and Bark's patches, which make Bark's pages Chrome's own tabs so extensions work in
# full), or, when chromium/cef-build.json has none for the arch, the stock framework the `cef` crate
# downloaded, with a warning. BARK_CEF=stock packs the stock one anyway.
#
# Bark's builds are assets of a release on this repo (the manifest's tag, made by scripts/package-cef.sh),
# each checked against the SHA-256 the manifest records and against the stock framework's version, since
# bark-rune is built against the crate's headers. They are kept in apps/shell/dist/cef-builds, by SHA-256.
set -euo pipefail

ARCH=${1:?usage: scripts/fetch-cef.sh <arm64|x64> <stock framework>}
STOCK=${2:?usage: scripts/fetch-cef.sh <arm64|x64> <stock framework>}
ROOT=${0:A:h:h}
MANIFEST=$ROOT/chromium/cef-build.json
REPO=${BARK_SOURCE_REPO:-Makisuo/bark}
FRAMEWORK="Chromium Embedded Framework.framework"

warn() {
	if [[ -n ${GITHUB_ACTIONS:-} ]]; then echo "::warning::$1" >&2; else print -P "%F{yellow}warning:%f $1" >&2; fi
}
stock() {
	warn "$1: packing stock CEF, without Bark's patches (extensions run in part) or H.264 and AAC"
	print -r -- $STOCK
	exit 0
}

[[ ${BARK_CEF:-} == stock ]] && stock "BARK_CEF=stock"
read -r CEF TAG SHA256 < <(bun -e '
	const manifest = await Bun.file(process.argv[1]).json()
	console.log(manifest.cef, manifest.tag, manifest[process.argv[2]]?.sha256 ?? "")
' $MANIFEST $ARCH)
[[ -n $SHA256 ]] || stock "chromium/cef-build.json has no build for $ARCH"

version() { plutil -extract CFBundleShortVersionString raw "$1/Resources/Info.plist" }
STOCK_VERSION=$(version $STOCK)
[[ $STOCK_VERSION == $CEF.* ]] || {
	echo "the cef crate downloaded CEF $STOCK_VERSION, but chromium/cef-build.json is for $CEF: build and package CEF $STOCK_VERSION (scripts/build-cef.sh, scripts/package-cef.sh)" >&2
	exit 1
}

CACHE=$ROOT/apps/shell/dist/cef-builds/$SHA256
if [[ ! -d "$CACHE/$FRAMEWORK" ]]; then
	ARCHIVE=bark-cef-$CEF-$ARCH.tar.xz
	WORK=$(mktemp -d)
	trap 'rm -rf $WORK' EXIT
	print -P "%F{yellow}==>%f Fetching Bark's CEF $CEF for $ARCH ($TAG)" >&2
	curl -fsSL --retry 3 -o $WORK/$ARCHIVE "https://github.com/$REPO/releases/download/$TAG/$ARCHIVE"
	actual=$(shasum -a 256 $WORK/$ARCHIVE | cut -d' ' -f1)
	[[ $actual == $SHA256 ]] || { echo "$ARCHIVE has SHA-256 $actual, not the $SHA256 chromium/cef-build.json records" >&2; exit 1; }
	mkdir -p $WORK/out
	tar -xJf $WORK/$ARCHIVE -C $WORK/out
	[[ -d "$WORK/out/$FRAMEWORK" ]] || { echo "$ARCHIVE holds no $FRAMEWORK" >&2; exit 1; }
	mkdir -p ${CACHE:h}
	rm -rf $CACHE
	mv $WORK/out $CACHE
fi
BUILT=$(version "$CACHE/$FRAMEWORK")
[[ $BUILT == $STOCK_VERSION ]] || { echo "Bark's CEF build is $BUILT, the stock framework $STOCK_VERSION" >&2; exit 1; }
[[ $(nm -gU "$CACHE/$FRAMEWORK/Chromium Embedded Framework") == *_bark_cef_tab_id* ]] ||
	{ echo "Bark's CEF build for $ARCH lacks Bark's patches (no bark_cef_tab_id)" >&2; exit 1; }
print -r -- "$CACHE/$FRAMEWORK"
