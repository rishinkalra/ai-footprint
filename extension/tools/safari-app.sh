#!/usr/bin/env bash
# Builds AI Footprint's Mac app, which carries the Safari extension (Xcode project in safari/).
#
#   bash tools/safari-app.sh local     Signed for this Mac only and installed to ~/Applications. Anyone can use
#                                      this; Safari needs "Allow unsigned extensions" (Settings > Developer).
#   bash tools/safari-app.sh dev       Signed with the AI Footprint team (Apple Development) and installed, so
#                                      Safari shows it like any other extension. Needs the team's signing access.
#   bash tools/safari-app.sh archive   Release archive for the Mac App Store, in build/safari/AI Footprint.xcarchive
#   bash tools/safari-app.sh upload    Archive, sign for the App Store and upload to App Store Connect
#
# The extension itself is built first from the same source as Chrome and Firefox (tools/build.js, dist/safari/),
# and the app's version is the extension's version from manifest.json. Raise CURRENT_PROJECT_VERSION in
# safari/AI Footprint.xcodeproj/project.xcproj before each upload.
# dev, archive and upload sign in with an App Store Connect API key when this Mac has one:
# ~/.windowside/asc.properties (key_id=, issuer_id=) and ~/.appstoreconnect/private_keys/AuthKey_<key_id>.p8.
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
MODE="${1:-local}"
PROJECT="$HERE/safari/AI Footprint.xcodeproj"
SCHEME="AI Footprint"
OUT="$HERE/build/safari"
TEAM="GAQ4N46VPX"

fail() { printf '\n\033[31m%s\033[0m\n' "$1" >&2; exit 1; }
step() { printf '\n\033[32m==>\033[0m %s\n' "$1"; }

[[ "$(uname)" == "Darwin" ]] || fail "The Safari app can only be built on a Mac."
command -v node >/dev/null || fail "Node.js is missing. Install it from https://nodejs.org (version 20 or later)."
command -v xcodebuild >/dev/null || fail "Xcode is missing. Install it from the Mac App Store, open it once, then run: sudo xcode-select -s /Applications/Xcode.app"

AUTH=()
ASC="$HOME/.windowside/asc.properties"
if [[ -f "$ASC" ]]; then
  KEY_ID=$(sed -n 's/^key_id=//p' "$ASC"); ISSUER=$(sed -n 's/^issuer_id=//p' "$ASC")
  KEY="$HOME/.appstoreconnect/private_keys/AuthKey_$KEY_ID.p8"
  [[ -f "$KEY" ]] && AUTH=(-authenticationKeyPath "$KEY" -authenticationKeyID "$KEY_ID" -authenticationKeyIssuerID "$ISSUER")
fi

step "Building the Safari version of the extension"
(cd "$HERE" && node tools/build.js >/dev/null)
VERSION="$(node -p "require('$HERE/manifest.json').version")"
mkdir -p "$OUT"

install_and_open() {
  local app
  app="$(find "$OUT/dd/Build/Products/Release" -name '*.app' -maxdepth 1 | head -n 1)"
  [[ -n "$app" ]] || fail "The build finished but no app was found. Details are in $OUT/build.log"
  step "Installing to ~/Applications and opening it, which registers the extension with Safari"
  mkdir -p "$HOME/Applications"
  rm -rf "$HOME/Applications/AI Footprint.app"
  cp -R "$app" "$HOME/Applications/AI Footprint.app"
  # Launched outside this shell's process tree, so a CI runner's cleanup doesn't close it.
  RUNNER_TRACKING_ID="" open "$HOME/Applications/AI Footprint.app"
}

case "$MODE" in
  local)
    step "Building the app (signed to run on this Mac only)"
    xcodebuild -project "$PROJECT" -scheme "$SCHEME" -configuration Release -derivedDataPath "$OUT/dd" \
      MARKETING_VERSION="$VERSION" CODE_SIGN_IDENTITY="-" CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM="" \
      build >"$OUT/build.log" 2>&1 || fail "The build failed. Details are in $OUT/build.log"
    install_and_open
    cat <<'DONE'

Done. In the AI Footprint window, click "Quit and Open Safari Settings". Because this copy isn't signed
with a developer team, first turn on Safari > Settings > Advanced > "Show features for web developers",
then Safari > Settings > Developer > "Allow unsigned extensions". Then tick "AI Footprint" in Extensions.
DONE
    ;;
  dev)
    step "Building the app, signed with team $TEAM"
    xcodebuild -project "$PROJECT" -scheme "$SCHEME" -configuration Release -derivedDataPath "$OUT/dd" \
      MARKETING_VERSION="$VERSION" -allowProvisioningUpdates ${AUTH[@]+"${AUTH[@]}"} \
      build >"$OUT/build.log" 2>&1 || fail "The build failed. Details are in $OUT/build.log"
    install_and_open
    echo; echo 'Done. Click "Quit and Open Safari Settings" and tick "AI Footprint" in Extensions.'
    ;;
  archive|upload)
    step "Archiving AI Footprint $VERSION for the Mac App Store"
    rm -rf "$OUT/AI Footprint.xcarchive"
    xcodebuild -project "$PROJECT" -scheme "$SCHEME" -configuration Release -destination 'generic/platform=macOS' \
      -archivePath "$OUT/AI Footprint.xcarchive" MARKETING_VERSION="$VERSION" \
      -allowProvisioningUpdates ${AUTH[@]+"${AUTH[@]}"} archive >"$OUT/archive.log" 2>&1 \
      || fail "The archive failed. Details are in $OUT/archive.log"
    [[ "$MODE" == archive ]] && { echo "Archive: $OUT/AI Footprint.xcarchive"; exit 0; }
    [[ ${#AUTH[@]} -gt 0 ]] || fail "Uploading needs the App Store Connect API key (see the top of this script)."
    cat > "$OUT/export.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>upload</string>
<key>signingStyle</key><string>automatic</string>
<key>teamID</key><string>$TEAM</string>
<key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST
    step "Signing for the App Store and uploading"
    xcodebuild -exportArchive -archivePath "$OUT/AI Footprint.xcarchive" -exportOptionsPlist "$OUT/export.plist" \
      -exportPath "$OUT/export" -allowProvisioningUpdates "${AUTH[@]}"
    echo "Uploaded. It shows in App Store Connect once Apple has processed it (usually 5 to 30 minutes)."
    ;;
  *) sed -n '2,15p' "$0"; exit 1 ;;
esac
