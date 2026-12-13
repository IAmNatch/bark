#!/bin/zsh
# Local macOS preview. No release identity, production profile, default browser registration
# or update feed. Stage the same Electron runtime and fuses as the release on this Mac.
set -euo pipefail
cd ${0:A:h:h}
FAIRPLAY=0
case "${1:-}" in
	--fairplay) FAIRPLAY=1 ;;
	"") ;;
	*) echo "Usage: $0 [--fairplay]" >&2; exit 1 ;;
esac
ARCH=$(uname -m)
[[ $ARCH != x86_64 ]] || ARCH=x64
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
OUT=$PWD/apps/shell/dist/preview
bun run --cwd apps/ui build:electron
(cd apps/shell && bun run build:electron && bun scripts/webkit.ts --package)
swiftc -O apps/shell/native/preview-cleanup.swift -o $WORK/preview-cleanup
mkdir -p $WORK/app/dist $WORK/ui
cp apps/shell/dist/{chromium.js,check.html,embedded-webkit.node,shot-stage.js,widget-runtime.js,*.cjs,haptics,bark-security-key,floating-pip.node} $WORK/app/dist/
cp -R apps/ui/dist $WORK/ui/dist
bun -e "
const shell = await Bun.file('apps/shell/package.json').json()
const keep = ['electron-chrome-extensions', 'electron-chrome-web-store']
await Bun.write('$WORK/app/package.json', JSON.stringify({
	name: 'bark-hybrid', productName: 'Bark Hybrid', version: shell.version, type: 'module', main: 'dist/chromium.js',
	dependencies: Object.fromEntries(keep.map((name) => [name, shell.dependencies[name]])),
}))
console.log((await Bun.file(Bun.resolveSync('electron/package.json', '$PWD/apps/shell')).json()).version)
" > $WORK/version
(cd $WORK/app && npm install --omit=dev --ignore-scripts --no-audit --no-fund)
bunx @electron/packager@18.4.4 $WORK/app "Bark Hybrid" \
	--platform=darwin --arch=$ARCH --electron-version=$(cat $WORK/version) \
	--download.mirrorOptions.mirror=https://github.com/castlabs/electron-releases/releases/download/ \
	--out=$OUT --overwrite --no-prune --asar.unpack='{*.node,haptics,bark-security-key}' \
	--extra-resource=$WORK/preview-cleanup --app-bundle-id=dev.bark.hybrid --extra-resource=$WORK/ui --extra-resource=apps/shell/dist/dock-icons
APP="$OUT/Bark Hybrid-darwin-$ARCH/Bark Hybrid.app"
bun apps/shell/scripts/fuses.ts "$APP"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"
bun apps/shell/scripts/fuses.ts --check "$APP"
BARK_TRIAL_SMOKE=1 BARK_TRIAL_FAIRPLAY=$FAIRPLAY "$APP/Contents/MacOS/Bark Hybrid" | tee $WORK/smoke.log
grep -q 'Both engines used the same native window' $WORK/smoke.log
PROFILE=$(sed -n 's/^Preview profile \(bark-preview-[[:alnum:]]\{6\}\)$/\1/p' $WORK/smoke.log)
[[ -n $PROFILE ]] || { echo 'No preview profile reported' >&2; exit 1; }
for attempt in {1..50}; do
	[[ -d ${TMPDIR:-/tmp}/$PROFILE ]] || break
	sleep 0.1
done
[[ ! -d ${TMPDIR:-/tmp}/$PROFILE ]] || { echo 'Preview profile was left on disk' >&2; exit 1; }
echo "Local preview: $APP"
