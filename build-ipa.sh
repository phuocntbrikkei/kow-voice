#!/usr/bin/env bash
# Build a signed App Store / TestFlight IPA locally.
# Every run increments ios.buildNumber in app.json (only kept if the build succeeds).
#
# Usage:
#   ./build-ipa.sh                 # bump buildNumber, build
#   ./build-ipa.sh --bump-version  # also bump patch of "version" (1.0.7 -> 1.0.8)
#   ./build-ipa.sh --no-clean      # reuse existing ios/ folder (faster)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

BUNDLE_ID="kow-voice.chillscripts.net"
TEAM_ID="6JAD8MNW5H"
PROFILE_PATH="$ROOT/keys/kowvoice.mobileprovision"
SIGN_IDENTITY="${KOW_SIGN_IDENTITY:-iPhone Distribution}"
OUT_DIR="$ROOT/build"

BUMP_VERSION=0
CLEAN=1
for arg in "$@"; do
  case "$arg" in
    --bump-version) BUMP_VERSION=1 ;;
    --no-clean) CLEAN=0 ;;
    *) echo "Unknown option: $arg" >&2; exit 1 ;;
  esac
done

if command -v pnpm >/dev/null 2>&1; then PNPM=(pnpm); else PNPM=(npx --yes pnpm@11.25.0); fi

# --- Provisioning profile -----------------------------------------------------
[[ -r "$PROFILE_PATH" ]] || { echo "Missing local signing profile: keys/kowvoice.mobileprovision" >&2; exit 1; }
ruby -rxcodeproj -e 'exit 0'
PROFILE_PLIST="$(mktemp)"
trap 'rm -f "$PROFILE_PLIST"' EXIT
security cms -D -i "$PROFILE_PATH" > "$PROFILE_PLIST"
PROFILE_UUID="$(/usr/libexec/PlistBuddy -c 'Print :UUID' "$PROFILE_PLIST")"
PROFILE_NAME="$(/usr/libexec/PlistBuddy -c 'Print :Name' "$PROFILE_PLIST")"
PROFILE_TEAM="$(/usr/libexec/PlistBuddy -c 'Print :TeamIdentifier:0' "$PROFILE_PLIST")"
PROFILE_APP="$(/usr/libexec/PlistBuddy -c 'Print :Entitlements:application-identifier' "$PROFILE_PLIST")"
[[ "$PROFILE_TEAM" == "$TEAM_ID" && "${PROFILE_APP#*.}" == "$BUNDLE_ID" ]] || { echo "Signing profile does not match the KOW team or bundle ID." >&2; exit 1; }
rm -f "$PROFILE_PLIST"
trap - EXIT
for dir in "$HOME/Library/MobileDevice/Provisioning Profiles" \
           "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"; do
  mkdir -p "$dir"
  cp "$PROFILE_PATH" "$dir/$PROFILE_UUID.mobileprovision"
done
echo "==> Profile: $PROFILE_NAME ($PROFILE_UUID)"

# --- Version bump (reverted if the build fails) -------------------------------
mkdir -p "$OUT_DIR"
cp app.json "$OUT_DIR/app.json.bak"
restore_on_fail() {
  if [ $? -ne 0 ]; then
    echo "!! Build failed - restoring app.json version" >&2
    mv "$OUT_DIR/app.json.bak" app.json
  else
    rm -f "$OUT_DIR/app.json.bak"
  fi
}
trap restore_on_fail EXIT

read -r VERSION BUILD_NUMBER < <(BUMP_VERSION=$BUMP_VERSION BUNDLE_ID=$BUNDLE_ID node -e '
  const fs = require("fs");
  const raw = fs.readFileSync("app.json", "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n"; // keep the file line endings
  const cfg = JSON.parse(raw);
  const e = cfg.expo;
  e.ios.bundleIdentifier = process.env.BUNDLE_ID;
  e.ios.buildNumber = String((parseInt(e.ios.buildNumber || "0", 10) || 0) + 1);
  if (process.env.BUMP_VERSION === "1") {
    const p = e.version.split(".").map(Number);
    p[p.length - 1] += 1;
    e.version = p.join(".");
  }
  fs.writeFileSync("app.json", (JSON.stringify(cfg, null, 2) + "\n").replace(/\n/g, eol));
  console.log(e.version, e.ios.buildNumber);
')
echo "==> Version $VERSION ($BUILD_NUMBER)"

# --- Dependencies & native project --------------------------------------------
[ -d node_modules ] || "${PNPM[@]}" install --frozen-lockfile

if [ "$CLEAN" = 1 ] && [ -d ios ]; then
  CI=1 node node_modules/expo/bin/cli prebuild --platform ios --clean --no-install
else
  CI=1 node node_modules/expo/bin/cli prebuild --platform ios --no-install
fi
node scripts/verify-ios-launch.cjs
(cd ios && pod install)

# Manual signing on the app target only (Pods stay unsigned).
WORKSPACE="$(ls -d ios/*.xcworkspace | head -1)"
PROJECT="$(ls -d ios/*.xcodeproj | head -1)"
SCHEME="$(basename "$PROJECT" .xcodeproj)"
ruby -rxcodeproj -e '
  proj = Xcodeproj::Project.open(ARGV[0])
  proj.targets.select { |t| t.product_type == "com.apple.product-type.application" }.each do |t|
    t.build_configurations.each do |c|
      s = c.build_settings
      s["CODE_SIGN_STYLE"] = "Manual"
      s["DEVELOPMENT_TEAM"] = ARGV[1]
      s["CODE_SIGN_IDENTITY"] = ARGV[2]
      s["CODE_SIGN_IDENTITY[sdk=iphoneos*]"] = ARGV[2]
      s["PROVISIONING_PROFILE_SPECIFIER"] = ARGV[3]
      s["PRODUCT_BUNDLE_IDENTIFIER"] = ARGV[4]
    end
  end
  proj.save
' "$PROJECT" "$TEAM_ID" "$SIGN_IDENTITY" "$PROFILE_NAME" "$BUNDLE_ID"

# --- Archive & export ---------------------------------------------------------
NAME="KOWVoice-$VERSION-$BUILD_NUMBER"
ARCHIVE="$OUT_DIR/$NAME.xcarchive"
EXPORT_DIR="$OUT_DIR/$NAME"

FINAL_IPA="$OUT_DIR/$NAME.ipa"
for artifact in "$ARCHIVE" "$EXPORT_DIR" "$FINAL_IPA"; do
  if [[ -e "$artifact" ]]; then
    echo "Previous output exists. Move it aside or select another build number: $artifact" >&2
    exit 1
  fi
done
if ! xcodebuild archive \
  -workspace "$WORKSPACE" \
  -scheme "$SCHEME" \
  -configuration Release \
  -destination "generic/platform=iOS" \
  -archivePath "$ARCHIVE" \
  MARKETING_VERSION="$VERSION" \
  CURRENT_PROJECT_VERSION="$BUILD_NUMBER" \
  > "$OUT_DIR/$NAME-archive.log" 2>&1; then
  tail -60 "$OUT_DIR/$NAME-archive.log" >&2
  echo "Archive failed. Export cancelled." >&2
  exit 1
fi
apps=("$ARCHIVE"/Products/Applications/*.app)
[[ ${#apps[@]} -eq 1 && -f "${apps[0]}/Info.plist" ]] || { echo "Archive missing app" >&2; exit 1; }
check_version() {
  local p="$1"
  [[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$p")" == "$BUNDLE_ID" &&
     "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$p")" == "$VERSION" &&
     "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$p")" == "$BUILD_NUMBER" ]] ||
    { echo "Wrong app ID, version or build number" >&2; exit 1; }
}
check_version "${apps[0]}/Info.plist"

EXPORT_PLIST="$OUT_DIR/ExportOptions.plist"
PROFILE_XML="$(ruby -rcgi -e 'print CGI.escapeHTML(ARGV.fetch(0))' -- "$PROFILE_NAME")"
cat > "$EXPORT_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>export</string>
  <key>teamID</key><string>$TEAM_ID</string>
  <key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>$SIGN_IDENTITY</string>
  <key>provisioningProfiles</key>
  <dict><key>$BUNDLE_ID</key><string>$PROFILE_XML</string></dict>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>uploadSymbols</key><true/>
  <key>stripSwiftSymbols</key><true/>
</dict>
</plist>
EOF

xcodebuild -exportArchive \
  -archivePath "$ARCHIVE" \
  -exportPath "$EXPORT_DIR" \
  -exportOptionsPlist "$EXPORT_PLIST" \
  > "$OUT_DIR/$NAME-export.log" 2>&1 \
  || { tail -30 "$OUT_DIR/$NAME-export.log" >&2; exit 1; }

ipas=("$EXPORT_DIR"/*.ipa)
[[ ${#ipas[@]} -eq 1 && -s "${ipas[0]}" ]] || { echo "Missing or ambiguous exported IPA" >&2; exit 1; }
unzip -tq "${ipas[0]}" >/dev/null
unzip -p "${ipas[0]}" 'Payload/*.app/Info.plist' > "$EXPORT_DIR/VerifyInfo.plist"
check_version "$EXPORT_DIR/VerifyInfo.plist"
mv "${ipas[0]}" "$FINAL_IPA"
echo "==> Done: $OUT_DIR/$NAME.ipa"
