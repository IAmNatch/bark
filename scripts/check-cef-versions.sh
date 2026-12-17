#!/usr/bin/env bash
# Checks that every place naming Bark's CEF agrees, so a bump of one is caught before a build rather than
# after (scripts/fetch-cef.sh only finds out when it packs):
#
#   - the `cef` crate's exact version in each Cargo.toml that depends on it, and in each Cargo.lock;
#   - the CEF version the crate is built for (its +metadata, and CEF_VERSION in its bindings) and
#     chromium/cef-build.json's `cef`, `chromium` and `tag`;
#   - scripts/build-cef.sh's CEF_BRANCH (Chromium's build number) and CEF_COMMIT (the commit in the
#     crate's CEF_VERSION, g<short hash>).
#
#   scripts/check-cef-versions.sh
#
# Reads the crate's bindings through `cargo metadata`, which downloads the crate when it is not cached.
# Runs on Linux and macOS (CI runs it on Linux); needs bash, jq and cargo.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
MANIFEST=$ROOT/chromium/cef-build.json
BUILD_CEF=$ROOT/scripts/build-cef.sh
# The crates that depend on `cef` (the Rune host takes it through bark-chromium).
CRATES=(apps/shell/native/chromium apps/shell/native/chromium/helper)

failures=0
fail() {
	if [[ -n ${GITHUB_ACTIONS:-} ]]; then echo "::error::$1" >&2; else echo "error: $1" >&2; fi
	failures=$((failures + 1))
}

CEF=$(jq -r .cef "$MANIFEST")
CHROMIUM=$(jq -r .chromium "$MANIFEST")
TAG=$(jq -r .tag "$MANIFEST")
[[ $TAG == "cef-$CEF-"* ]] || fail "chromium/cef-build.json: tag $TAG is not for CEF $CEF (cef-$CEF-…)"

BRANCH=$(sed -n 's/^CEF_BRANCH=\([0-9]*\)$/\1/p' "$BUILD_CEF")
COMMIT=$(sed -n 's/^CEF_COMMIT=\([0-9a-f]*\)$/\1/p' "$BUILD_CEF")
[[ -n $BRANCH && -n $COMMIT ]] || fail "scripts/build-cef.sh: no CEF_BRANCH=<number> and CEF_COMMIT=<hash> lines"
CHROMIUM_BUILD=$(cut -d. -f3 <<<"$CHROMIUM")
[[ $BRANCH == "$CHROMIUM_BUILD" ]] ||
	fail "scripts/build-cef.sh builds CEF branch $BRANCH, but chromium/cef-build.json is for Chromium $CHROMIUM (branch $CHROMIUM_BUILD)"

# The exact `cef` version each crate asks for: cef = "=X" or cef = { version = "=X", … }.
CRATE=
for crate in "${CRATES[@]}"; do
	toml=$ROOT/$crate/Cargo.toml
	version=$(sed -nE 's/^cef[[:space:]]*=[[:space:]]*(\{[^}]*version[[:space:]]*=[[:space:]]*)?"=([^"]+)".*/\2/p' "$toml")
	if [[ -z $version ]]; then
		fail "$crate/Cargo.toml: no exact (=x.y.z) version for the cef crate"
		continue
	fi
	if [[ -z $CRATE ]]; then
		CRATE=$version
	elif [[ $version != "$CRATE" ]]; then
		fail "$crate/Cargo.toml asks for cef =$version, ${CRATES[0]}/Cargo.toml for =$CRATE"
	fi
done
[[ -n $CRATE ]] || { echo "error: no Cargo.toml names the cef crate" >&2; exit 1; }

# Each lockfile that has the crate locks it, and cef-dll-sys, at that version, built for CEF $CEF.
while IFS= read -r lock; do
	for package in cef cef-dll-sys; do
		locked=$(awk -v name="$package" '
			$0 == "[[package]]" { inside = 0 }
			$0 == "name = \"" name "\"" { inside = 1; next }
			inside && /^version = / { gsub(/"/, "", $3); print $3; inside = 0 }
		' "$lock")
		[[ -z $locked ]] && continue
		while IFS= read -r version; do
			[[ $version == "$CRATE+$CEF" ]] ||
				fail "${lock#"$ROOT"/}: $package $version, not $CRATE+$CEF (Cargo.toml's =$CRATE, chromium/cef-build.json's CEF $CEF)"
		done <<<"$locked"
	done
done < <(find "$ROOT/apps" -name Cargo.lock -not -path '*/target/*' -not -path '*/node_modules/*')

# The CEF the crate's bindings were generated from: "<cef>+g<short commit>+chromium-<chromium>". Cargo
# cannot resolve the crate while the checks above fail, so this waits for them.
if ((failures > 0)); then
	echo "$failures CEF version mismatch(es); the cef crate's bindings were not checked" >&2
	exit 1
fi
SYS_TOML=$(cargo metadata --format-version 1 --locked --manifest-path "$ROOT/${CRATES[0]}/Cargo.toml" |
	jq -r --arg v "$CRATE+$CEF" '.packages[] | select(.name == "cef-dll-sys" and .version == $v) | .manifest_path')
if [[ -z $SYS_TOML ]]; then
	fail "cargo metadata has no cef-dll-sys $CRATE+$CEF"
else
	BINDINGS=$(dirname "$SYS_TOML")/src/bindings/aarch64_apple_darwin.rs
	CEF_VERSION=$(sed -n 's/^pub const CEF_VERSION: [^=]*= b"\([^"\\]*\).*/\1/p' "$BINDINGS")
	expected_prefix="$CEF+g"
	if [[ $CEF_VERSION != "$expected_prefix"*"+chromium-$CHROMIUM" ]]; then
		fail "the cef crate $CRATE is built for CEF ${CEF_VERSION:-?}, chromium/cef-build.json says $CEF on Chromium $CHROMIUM"
	else
		short=${CEF_VERSION#"$expected_prefix"}
		short=${short%%+*}
		[[ $COMMIT == "$short"* ]] ||
			fail "scripts/build-cef.sh builds CEF commit $COMMIT, but the cef crate $CRATE is built from $short (bump CEF_COMMIT)"
	fi
fi

if ((failures > 0)); then
	echo "$failures CEF version mismatch(es)" >&2
	exit 1
fi
echo "CEF versions agree: cef crate =$CRATE, CEF $CEF (${COMMIT:0:7}, branch $BRANCH), Chromium $CHROMIUM, build $TAG"
