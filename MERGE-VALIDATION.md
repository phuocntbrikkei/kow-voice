# Validation — 2026-10-02 (Asia/Saigon)

- Independent pnpm 11.25.0 install from frozen lockfile: PASS (728 packages).
- Node tests: 90/90 PASS, including builder callback and scene regression tests.
- TypeScript noEmit: PASS. ESLint: PASS.
- iOS Metro/Hermes export: PASS.
- Pinned Expo generation audit: PASS, Expo 57.0.25, minimum iOS 16.4,
  EXExpoAppSceneDelegate. Standard Expo CLI iOS prebuild is not supported on
  Windows; the dedicated source-only audit invokes the same local template/mod
  pipeline and is NOT a native compilation.
- Builder background.js and with-ios-scene.cjs: unchanged byte-for-byte.
- Builder build-ipa.sh, signing identifiers, assets and Android plugin sources:
  retained; app bundle ID kow-voice.chillscripts.net.
- 8 existing files changed; additional files provide voice safety and tests.
- No repository push, no APK/PC/backend changes, no server deployment.

NOT RUN: Xcode Release compilation, CocoaPods compilation, code signing,
App Store/TestFlight upload, physical iOS 16.4/26/27 testing, background voice
continuity under actual game load. This is a source candidate, not a proven IPA.

The original ZIP is a snapshot without Git history. Before committing, compare
the live branch with that snapshot to avoid overwriting later builder commits.
