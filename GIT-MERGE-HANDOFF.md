# Git-based iOS 1.0.8 candidate

Base: user-provided kowvoice-master.zip, corresponding to the displayed iOS 27 fix.
This is a merged source candidate, not a verified IPA.

Preserved byte-for-byte: background.js callback-object fix, with-ios-scene.cjs,
build-ipa.sh, Android plugin sources, assets, Git ignore rules, and original
BAN-GIAO-IOS.md (historical builder instructions).
App identity remains kow-voice.chillscripts.net. Build number starts at 4; the
builder's existing script increments it to 5. If App Store Connect already used
5, the builder must choose a higher number before building.

Added from the reviewed candidate: voice session fencing, freshness checks,
native microphone/playout safety gate, teardown handling, diagnostics and tests.
Only the builder scene plugin performs scene migration. The added launch plugin
validates the output; official enableSceneSupport is not configured in parallel.

Use the locked dependencies: pnpm install --frozen-lockfile before every build.
Do not reuse old node_modules or an old generated ios folder. For this integration,
run bash build-ipa.sh without --no-clean. Do not use --bump-version unless intended.
Existing signing credentials stay on the builder's Mac; do not commit keys.

Checks: pnpm test; pnpm run lint; pnpm run typecheck; pnpm run verify.
Native Release compilation, signing, TestFlight and physical devices are still
required. Test iOS 26 and 27, minimum supported iOS 16.4, background microphone
with the game for 30–60 minutes, silent/background listening, network switches,
Bluetooth, calls/interruption, mute, reconnect and permission denial.
Fail-closed media shutdown is not evidence of uninterrupted background audio.
No claim of support for all future iOS releases.

Git upload: changed files must keep their exact relative paths, including nested
plugins/, scripts/ and tests/. Uploading the ZIP itself does not update source.
The update ZIP contains only added/changed files. Extract it into the root of a
clone of the received baseline, retaining subdirectories. Review git diff, then
commit and push with the owner's authenticated Git account. If the remote has
advanced since the supplied ZIP, compare those changes before applying.
