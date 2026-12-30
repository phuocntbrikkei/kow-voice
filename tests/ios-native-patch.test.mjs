import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const plugin = require('../plugins/with-ios-voice-safety.cjs');
const { PATCHES, NATIVE_FILES, patchedSource, sha256 } = plugin.review;
const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const installedPackage = path.join(sourceRoot, 'node_modules/@livekit/react-native-webrtc');

function baseline(spec) {
  let content = fs.readFileSync(path.join(installedPackage, 'ios/RCTWebRTC', spec.file), 'utf8');
  if (sha256(content) === spec.after) {
    for (const [from, to] of [...spec.edits].reverse()) {
      assert.equal(content.split(to).length, 2);
      content = content.replace(to, from);
    }
  }
  assert.equal(sha256(content), spec.before, `fixture must come from the locked SDK: ${spec.file}`);
  return content;
}

function fixture(t) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'kow-ios-native-test-'));
  t.after(() => {
    // The only recursive removal in this test is the exact fresh test directory.
    assert.equal(path.dirname(path.resolve(temporary)), path.resolve(os.tmpdir()));
    assert.match(path.basename(temporary), /^kow-ios-native-test-/);
    fs.rmSync(temporary, { recursive: true, force: true });
  });
  const root = path.join(temporary, 'source');
  const vendor = path.join(root, 'node_modules/@livekit/react-native-webrtc');
  const native = path.join(vendor, 'ios/RCTWebRTC');
  fs.mkdirSync(native, { recursive: true });
  fs.writeFileSync(path.join(vendor, 'package.json'), JSON.stringify({ name: '@livekit/react-native-webrtc', version: '144.2.0' }));
  fs.copyFileSync(path.join(installedPackage, 'livekit-react-native-webrtc.podspec'), path.join(vendor, 'livekit-react-native-webrtc.podspec'));
  for (const spec of PATCHES) fs.writeFileSync(path.join(native, spec.file), baseline(spec));
  return { temporary, root, vendor, native };
}

test('pinned native patch applies exactly once, with every output hash reviewed', (t) => {
  const { root, native } = fixture(t);
  assert.equal(plugin.applyNativeSafetyPatch(root).filesChanged, PATCHES.length + NATIVE_FILES.length);
  for (const spec of PATCHES) assert.equal(sha256(fs.readFileSync(path.join(native, spec.file))), spec.after);
  for (const name of NATIVE_FILES) assert.deepEqual(fs.readFileSync(path.join(native, name)), fs.readFileSync(path.join(sourceRoot, 'plugins/ios-voice-safety', name)));
  assert.equal(plugin.applyNativeSafetyPatch(root).filesChanged, 0);
});

test('validates every baseline before changing any source', (t) => {
  const { root, native } = fixture(t);
  const last = PATCHES.at(-1);
  fs.appendFileSync(path.join(native, last.file), '// unexpected SDK change\n');
  assert.throws(() => plugin.applyNativeSafetyPatch(root), /unexpected .*checksum/);
  for (const spec of PATCHES.slice(0, -1)) assert.equal(sha256(fs.readFileSync(path.join(native, spec.file))), spec.before);
});

test('atomic replacement does not edit a shared pnpm hardlink inode', (t) => {
  const { root, native, temporary } = fixture(t);
  const spec = PATCHES[0];
  const linked = path.join(temporary, 'unchanged-shared-store.m');
  fs.linkSync(path.join(native, spec.file), linked);
  plugin.applyNativeSafetyPatch(root);
  assert.equal(sha256(fs.readFileSync(linked)), spec.before);
  assert.equal(sha256(fs.readFileSync(path.join(native, spec.file))), spec.after);
});

test('rejects an unknown WebRTC version or podspec without edits', (t) => {
  const { root, vendor, native } = fixture(t);
  fs.writeFileSync(path.join(vendor, 'package.json'), JSON.stringify({ name: '@livekit/react-native-webrtc', version: '145.0.0' }));
  assert.throws(() => plugin.applyNativeSafetyPatch(root), /requires locked/);
  fs.writeFileSync(path.join(vendor, 'package.json'), JSON.stringify({ name: '@livekit/react-native-webrtc', version: '144.2.0' }));
  fs.appendFileSync(path.join(vendor, 'livekit-react-native-webrtc.podspec'), '\n# unexpected\n');
  assert.throws(() => plugin.applyNativeSafetyPatch(root), /unknown podspec/);
  assert.equal(sha256(fs.readFileSync(path.join(native, PATCHES[0].file))), PATCHES[0].before);
});

test('conflicting native addition blocks all writes', (t) => {
  const { root, native } = fixture(t);
  fs.writeFileSync(path.join(native, NATIVE_FILES[0]), 'unexpected');
  assert.throws(() => plugin.applyNativeSafetyPatch(root), /conflicting/);
  assert.equal(sha256(fs.readFileSync(path.join(native, PATCHES[0].file))), PATCHES[0].before);
});

test('dependency directory escaping the candidate node_modules is refused', (t) => {
  const { root, vendor, temporary } = fixture(t);
  const escaped = path.join(temporary, 'external-package');
  // Both move targets were allocated under this test's exact temporary directory.
  fs.renameSync(vendor, escaped);
  fs.symlinkSync(escaped, vendor, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => plugin.applyNativeSafetyPatch(root), /escapes/);
  assert.equal(sha256(fs.readFileSync(path.join(escaped, 'ios/RCTWebRTC', PATCHES[0].file))), PATCHES[0].before);
});

test('allows an internal pnpm directory link while preserving package-store files', (t) => {
  const { root, vendor } = fixture(t);
  const internal = path.join(root, 'node_modules/.pnpm/vendor-local');
  fs.mkdirSync(path.dirname(internal), { recursive: true });
  fs.renameSync(vendor, internal);
  fs.symlinkSync(internal, vendor, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(plugin.applyNativeSafetyPatch(root).filesChanged, PATCHES.length + NATIVE_FILES.length);
});

test('ambiguous SDK source anchors do not get blanket-replaced', () => {
  const spec = PATCHES[0];
  const text = baseline(spec) + spec.edits[0][0];
  assert.throws(() => patchedSource(text, spec), /exactly one source anchor/);
});

test('native bridge integration retains fail-closed hooks and unique remapped export names', () => {
  const source = fs.readFileSync(path.join(sourceRoot, 'plugins/ios-voice-safety/WebRTCModule+KowVoiceSafety.m'), 'utf8');
  for (const name of ['Prepare', 'Start', 'Renew', 'SetCapture', 'Stop', 'Status']) {
    assert.match(source, new RegExp(`RCT_REMAP_METHOD\\(kowSafety${name},`));
  }
  assert.match(source, /mach_continuous_time\(\)/);
  assert.match(source, /dispatch_source_set_event_handler/);
  assert.match(source, /capture && _captureRequested/);
  assert.match(source, /sendEventWithName:@"KowVoiceSafety"/);
  assert.doesNotMatch(source, /setActive:|beginBackgroundTask|PKPushRegistry|CXCallController|identifierForVendor|advertisingIdentifier|portName/);
  const observer = patchedSource(baseline(PATCHES[4]), PATCHES[4]);
  assert.equal(observer.match(/return -4101/g).length, 2);
  const streams = patchedSource(baseline(PATCHES[2]), PATCHES[2]);
  assert.match(streams, /BOOL local = self.localTracks\[trackID\] == track/);
  assert.match(streams, /errorCallback\(@\[ @"DOMException", @"NotAllowedError" \]\)/);
});

test('full native shutdown clears playout before capture without reopening closed engine gates', () => {
  const source = fs.readFileSync(path.join(sourceRoot, 'plugins/ios-voice-safety/WebRTCModule+KowVoiceSafety.m'), 'utf8');
  const body = source.match(/- \(void\)stopAllMedia \{([\s\S]*?)\n\}/)[1];
  const playout = body.indexOf('[module.audioDeviceModule stopPlayout]');
  const capture = body.indexOf('[self stopCapture]');
  const peers = body.indexOf('[peer close]');
  assert.ok(playout >= 0 && capture > playout && peers > capture);
  assert.doesNotMatch(body, /isPlaying|KowLeasePrepare|KowLeaseRenew|publishPermissions/);

  // Reduced transition model for the pinned 144.7559.15 device engine, not an iOS
  // runtime test. Input keeps output enabled; removing input while output remains
  // recreates/restarts the engine. A rejected willStart does not commit next state.
  // Source: webrtc-sdk/webrtc@30d5e63ae9, audio_engine_device.h EngineState/Update,
  // and audio_engine_device.mm ModifyEngineState/ApplyDeviceEngineState.
  function shutdown(operations) {
    let state = { input: true, output: true };
    const rejected = [];
    for (const operation of operations) {
      const next = { ...state, [operation]: false };
      const outputBefore = state.input || state.output;
      const outputAfter = next.input || next.output;
      const graphChanged = state.input !== next.input || outputBefore !== outputAfter;
      if (graphChanged && (next.input || next.output)) {
        rejected.push(operation); // closed lease refuses this restart
      } else state = next;
    }
    return { state, rejected };
  }
  assert.deepEqual(shutdown(['input', 'output']), {
    state: { input: true, output: false }, rejected: ['input'],
  });
  assert.deepEqual(shutdown(['output', 'input']), {
    state: { input: false, output: false }, rejected: [],
  });
});
