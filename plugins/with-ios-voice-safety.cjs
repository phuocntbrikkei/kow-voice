// Source-pinned CNG patch: no generated ios/ edits and no changes to the shared pnpm inode.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PACKAGE_VERSION = '144.2.0';
const PODSPEC_SHA256 = 'd732d38299793c65f7356d2128b93eaa3136ede35c6d03dc977a0336307542c0';
const NATIVE_FILES = ['KowSafetyLease.h', 'WebRTCModule+KowVoiceSafety.h', 'WebRTCModule+KowVoiceSafety.m'];
const SAFETY_IMPORT = '#import "WebRTCModule+KowVoiceSafety.h"\n';
const rejectCapture = '    if (![self kowSafetyAllowsCapture]) {\n' +
  '        reject(@"kow_voice_safety", @"Microphone requires a fresh position lease and explicit intent", nil);\n' +
  '        return;\n    }\n';
const engineGate = '    // KOW: native engine reactivation is gated without a JS/worker-queue round trip.\n' +
  '    if ((isPlayoutEnabled && ![self.module kowSafetyAllowsPlayout]) ||\n' +
  '        (isRecordingEnabled && ![self.module kowSafetyAllowsCapture])) return -4101;\n';

const PATCHES = [
  {
    file: 'WebRTCModule.m',
    before: 'a717da75eed15be900b9352e563e04d5b9d36c01b4f9ea0adeff364d96af2118',
    after: '867a692d7f3e136b22c26ac475999cf73e0da7995b2e2e96d6789c592c88aeb9',
    edits: [
      ['#import "WebRTCModule.h"\n', '#import "WebRTCModule.h"\n' + SAFETY_IMPORT],
      ['- (void)dealloc {\n', '- (void)dealloc {\n    [self kowSafetyInvalidate];\n'],
      ['        _workerQueue = dispatch_queue_create("WebRTCModule.queue", attributes);',
        '        _workerQueue = dispatch_queue_create("WebRTCModule.queue", attributes);\n        [self kowSafetyInitialize];'],
      ['    return @[\n        kEventPeerConnectionSignalingStateChanged,',
        '    return @[\n        @"KowVoiceSafety",\n        kEventPeerConnectionSignalingStateChanged,'],
    ],
  },
  {
    file: 'WebRTCModule+RTCPeerConnection.m',
    before: 'd7a60b2ae316ab3228402feb4a453f90e0ae605031bf3914f186e7d7c3480086',
    after: 'ada7071fca68ea6ea2bd5e3be40a93855c0bffef6381399e4f30cd8f9160ed6e',
    edits: [
      ['#import "WebRTCModule.h"\n', '#import "WebRTCModule.h"\n' + SAFETY_IMPORT],
      ['    dispatch_sync(self.workerQueue, ^{\n        LKRTCMediaConstraints *constraints =',
        '    dispatch_sync(self.workerQueue, ^{\n' +
        '        if (![self kowSafetyAllowsPeerConnection]) { ret = NO; return; }\n' +
        '        LKRTCMediaConstraints *constraints ='],
    ],
  },
  {
    file: 'WebRTCModule+RTCMediaStream.m',
    before: '1b54be794380bd960d180aa2c6f90276e5369b6152773dd36a8a9d9b05a6089c',
    after: '6214c29ed8b5a70b63dd648584791219d2c930e04580d42724c3698307fdc8ff',
    edits: [
      ['#import "WebRTCModule+RTCMediaStream.h"\n', '#import "WebRTCModule+RTCMediaStream.h"\n' + SAFETY_IMPORT],
      ['    if (constraints[@"audio"]) {\n        audioTrack = [self createAudioTrack:constraints];',
        '    if (constraints[@"audio"]) {\n' +
        '        if (![self kowSafetyAllowsCapture]) {\n' +
        '            errorCallback(@[ @"DOMException", @"NotAllowedError" ]);\n            return;\n        }\n' +
        '        audioTrack = [self createAudioTrack:constraints];'],
      ['    track.isEnabled = enabled;\n#if !TARGET_OS_TV',
        '    if (enabled && [track.kind isEqualToString:@"audio"]) {\n' +
        '        BOOL local = self.localTracks[trackID] == track;\n' +
        '        if ((local && ![self kowSafetyAllowsCapture]) || (!local && ![self kowSafetyAllowsPlayout])) enabled = NO;\n' +
        '    }\n    track.isEnabled = enabled;\n#if !TARGET_OS_TV'],
    ],
  },
  {
    file: 'WebRTCModule+RTCAudioDeviceModule.m',
    before: '5f3d6837b3a3f08c89cc7dd88dd8b8aefc54c2ff865a86d8680516f940bd46d0',
    after: '130751ad7697425b0f8374c781e98704715bbe4970e4206156b2f4f36d8cfb2f',
    edits: [
      ['#import "WebRTCModule.h"\n', '#import "WebRTCModule.h"\n' + SAFETY_IMPORT],
      ['    NSInteger result = [self.audioDeviceModule startPlayout];',
        '    if (![self kowSafetyAllowsPlayout]) {\n' +
        '        reject(@"kow_voice_safety", @"Playout requires a fresh KOW voice lease", nil);\n        return;\n    }\n' +
        '    NSInteger result = [self.audioDeviceModule startPlayout];'],
      ['    NSInteger result = [self.audioDeviceModule startRecording];',
        rejectCapture + '    NSInteger result = [self.audioDeviceModule startRecording];'],
      ['    NSInteger result = [self.audioDeviceModule initAndStartRecording];',
        rejectCapture + '    NSInteger result = [self.audioDeviceModule initAndStartRecording];'],
      ['    NSInteger result = [self.audioDeviceModule setMicrophoneMuted:muted];',
        '    if (!muted && ![self kowSafetyAllowsCapture]) {\n' +
        '        reject(@"kow_voice_safety", @"Unmute requires a fresh position lease and explicit intent", nil);\n        return;\n    }\n' +
        '    NSInteger result = [self.audioDeviceModule setMicrophoneMuted:muted];'],
      ['    NSInteger result = [self.audioDeviceModule setRecordingAlwaysPreparedMode:enabled];',
        '    if (enabled) {\n' +
        '        reject(@"kow_voice_safety", @"Always-prepared recording is disabled for KOW", nil);\n        return;\n    }\n' +
        '    NSInteger result = [self.audioDeviceModule setRecordingAlwaysPreparedMode:enabled];'],
    ],
  },
  {
    file: 'AudioDeviceModuleObserver.m',
    before: '5038fd9e44405b9fdb00495fd666e3b44d02fa68ff3ace2d49ae83e82486e1eb',
    after: '6e04453843eddfb41f75e40cab5b8c117203903cd52bacf9a6fd0c2bf1f5549a',
    edits: [
      ['#import "AudioDeviceModuleObserver.h"\n', '#import "AudioDeviceModuleObserver.h"\n' + SAFETY_IMPORT],
      ['      isVoiceProcessingEnabled:(BOOL)isVoiceProcessingEnabled {\n    self.lastVoiceProcessingEnabled',
        '      isVoiceProcessingEnabled:(BOOL)isVoiceProcessingEnabled {\n' + engineGate + '    self.lastVoiceProcessingEnabled'],
      ['            isRecordingEnabled:(BOOL)isRecordingEnabled {\n    BOOL isActive = self.isWillStartEngineActive;',
        '            isRecordingEnabled:(BOOL)isRecordingEnabled {\n' + engineGate + '    BOOL isActive = self.isWillStartEngineActive;'],
    ],
  },
];

function sha256(content) { return crypto.createHash('sha256').update(content).digest('hex'); }
function replaceExactlyOnce(source, from, to, name) {
  const index = source.indexOf(from);
  if (index < 0 || source.indexOf(from, index + from.length) >= 0) {
    throw new Error(`KOW iOS safety: expected exactly one source anchor in ${name}; refusing unknown SDK source`);
  }
  return source.slice(0, index) + to + source.slice(index + from.length);
}
function patchedSource(source, spec) {
  return spec.edits.reduce((value, [from, to]) => replaceExactlyOnce(value, from, to, spec.file), source);
}
function isInside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}
function assertInside(root, target) {
  if (!isInside(root, target)) throw new Error('KOW iOS safety: dependency path escapes this source package; reinstall locally');
}
function atomicReplace(target, bytes, mode) {
  // rename replaces the directory entry with a fresh inode. writeFile(target) would corrupt pnpm's
  // shared hardlink and potentially modify the released Android/mobile source or global package store.
  const temp = path.join(path.dirname(target), `.kow-safety-${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, bytes, { flag: 'wx', mode: mode & 0o777 });
    fs.renameSync(temp, target);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function applyNativeSafetyPatch(projectRoot) {
  const realRoot = fs.realpathSync(projectRoot);
  const modulesRoot = fs.realpathSync(path.join(realRoot, 'node_modules'));
  assertInside(realRoot, modulesRoot);
  const packageRoot = fs.realpathSync(path.join(modulesRoot, '@livekit', 'react-native-webrtc'));
  assertInside(modulesRoot, packageRoot);
  const packageInfo = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
  if (packageInfo.name !== '@livekit/react-native-webrtc' || packageInfo.version !== PACKAGE_VERSION) {
    throw new Error(`KOW iOS safety: requires locked react-native-webrtc ${PACKAGE_VERSION}`);
  }
  const podspec = fs.readFileSync(path.join(packageRoot, 'livekit-react-native-webrtc.podspec'));
  if (sha256(podspec) !== PODSPEC_SHA256) throw new Error('KOW iOS safety: unknown podspec; native source inclusion not verified');
  const nativeRoot = fs.realpathSync(path.join(packageRoot, 'ios', 'RCTWebRTC'));
  assertInside(packageRoot, nativeRoot);
  const changes = [];

  // Validate EVERY target before any write. Mixed known baseline/patched files safely converge.
  for (const spec of PATCHES) {
    const target = path.join(nativeRoot, spec.file);
    if (fs.lstatSync(target).isSymbolicLink()) throw new Error('KOW iOS safety: source file symlinks are not permitted');
    assertInside(nativeRoot, fs.realpathSync(target));
    const current = fs.readFileSync(target);
    const hash = sha256(current);
    if (!spec.after) throw new Error('KOW iOS safety: incomplete reviewed patch digest');
    if (hash === spec.after) continue;
    if (hash !== spec.before) throw new Error(`KOW iOS safety: unexpected ${spec.file} checksum; reinstall locked dependencies`);
    const next = Buffer.from(patchedSource(current.toString('utf8'), spec));
    if (sha256(next) !== spec.after) throw new Error(`KOW iOS safety: reviewed patch digest mismatch in ${spec.file}`);
    changes.push({ target, bytes: next, mode: fs.statSync(target).mode });
  }
  for (const name of NATIVE_FILES) {
    const target = path.join(nativeRoot, name);
    const bytes = fs.readFileSync(path.join(__dirname, 'ios-voice-safety', name));
    if (fs.existsSync(target)) {
      if (fs.lstatSync(target).isSymbolicLink()) throw new Error('KOW iOS safety: native addition symlink refused');
      if (!fs.readFileSync(target).equals(bytes)) throw new Error(`KOW iOS safety: conflicting ${name}; reinstall locked dependencies`);
      continue;
    }
    changes.push({ target, bytes, mode: 0o644 });
  }
  for (const change of changes) atomicReplace(change.target, change.bytes, change.mode);
  return { version: 1, filesChanged: changes.length, sdkVersion: PACKAGE_VERSION };
}

module.exports = function withIOSVoiceSafety(config) {
  const { withDangerousMod } = require('expo/config-plugins');
  return withDangerousMod(config, ['ios', async (mod) => {
    applyNativeSafetyPatch(mod.modRequest.projectRoot);
    return mod;
  }]);
};
module.exports.applyNativeSafetyPatch = applyNativeSafetyPatch;
module.exports.review = { PATCHES, NATIVE_FILES, patchedSource, sha256, isInside };
