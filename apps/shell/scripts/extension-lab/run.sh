#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"
if (( $# > 1 )) || [[ $# == 1 && $1 != --test-only ]]; then
    echo "Usage: $0 [--test-only]" >&2
    exit 2
fi
if [[ $(uname) != Darwin ]]; then
    echo "The extension lab needs macOS 15.4 or newer and the Xcode SDK." >&2
    exit 1
fi
if [[ ! -x ../../dist/rune/release/bark-rune ]]; then
    (cd ../../../.. && bun run dev:rune --build-only)
fi
out="$(cd ../.. && pwd)/dist/extension-lab/$(date +%Y%m%d-%H%M%S)"
work="$(mktemp -d /tmp/bark-lab.XXXXXXXX)"
trap 'rm -rf "$work"' EXIT
export PYTHONDONTWRITEBYTECODE=1
swiftc -parse-as-library -target "$(uname -m)-apple-macos15.4" WebKit.swift ../../native/webkit/ExtensionPolicy.swift ../../native/webkit/WebKitIdentity.swift -o "$work/webkit-probe"
BARK_WEBKIT_PROBE="$work/webkit-probe" python3 -m unittest -q test_webkit.py test_lab.py
if [[ ${1:-} == --test-only ]]; then exit 0; fi
bun fetch.ts "$work"
python3 lab.py "$work"
python3 lab.py "$work" --scripts
python3 lab.py "$work" --confirm
python3 lab.py "$work" --trace
python3 lab.py "$work" --compat
python3 lab.py "$work" --compat-confirm
python3 lab.py "$work" --compat-trace
python3 lab.py "$work" --page-trace
python3 lab.py "$work" --block-confirm --jobs 1
python3 report.py "$work" "$out"
