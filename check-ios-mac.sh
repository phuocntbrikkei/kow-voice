#!/usr/bin/env bash
# Test a fresh checkout before signing. Never upload or increment the build number.
set -euo pipefail
cd "$(dirname "$0")"
[[ "$(uname -s)" == Darwin ]] || { echo 'Requires macOS with Xcode.' >&2; exit 1; }
for tool in node pnpm xcodebuild xcrun pod sips; do
  command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done
[[ ! -e ios ]] || { echo "Run in a fresh copy without an ios directory." >&2; exit 1; }
export CI=1 EXPO_NO_TELEMETRY=1
node scripts/verify-source.mjs
node -e 'const [major,minor]=process.versions.node.split(".").map(Number); if(major<22 || major>=25 || (major===22 && minor<13))throw Error("Use Node >=22.13 and <25");'
[[ "$(pnpm --version)" == 11.25.0 ]] || { echo 'Use pnpm 11.25.0' >&2; exit 1; }
xcodebuild -version
xcrun --sdk iphoneos --show-sdk-version
pnpm install --frozen-lockfile
node --test tests/*.test.mjs
node node_modules/typescript/bin/tsc --noEmit
node node_modules/eslint/bin/eslint.js .
node scripts/test-native-lease.mjs
node node_modules/expo/bin/cli prebuild --platform ios --no-install
node scripts/verify-ios-launch.cjs
(cd ios && pod install)
mkdir -p build
xcodebuild -workspace ios/KOWVoice.xcworkspace -scheme KOWVoice -configuration Release \
  -destination 'generic/platform=iOS' -derivedDataPath "$PWD/build/qa-derived" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO build 2>&1 | tee build/qa-release.log
echo "Unsigned iOS Release build passed. This did not sign or upload an IPA."

