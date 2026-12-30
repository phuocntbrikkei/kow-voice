import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { withBuildProperties } = require('expo-build-properties');
const {
  SCENE_MANIFEST,
  assertLaunchConfig,
  assertAppDelegate,
  assertInfoPlist,
  assertXcodeProject,
  assertRuntime,
} = require('../plugins/ios-launch/validate.cjs');
const app = JSON.parse(readFileSync(path.join(root, 'app.json'), 'utf8')).expo;
const eas = JSON.parse(readFileSync(path.join(root, 'eas.json'), 'utf8'));

// Standard SDK 57 template structure. The official plugin, not this fixture,
// transforms it; the full generated project is checked after prebuild as well.
const legacyDelegate = `internal import Expo
import React
import ReactAppDependencyProvider

@main
class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?
  var reactNativeDelegate: ExpoReactNativeFactoryDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    let factory = ExpoReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()
    reactNativeDelegate = delegate
    reactNativeFactory = factory

#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}
`;

function sceneConfig() {
  return withBuildProperties({
    name: 'KOW Voice',
    slug: 'kow-voice',
    _internal: { projectRoot: root },
  }, { ios: { enableSceneSupport: true } });
}

async function migrateDelegate(source, language = 'swift') {
  const config = sceneConfig();
  const result = await config.mods.ios.appDelegate({
    ...config,
    modRequest: { projectRoot: root },
    modResults: { contents: source, language },
  });
  return result.modResults.contents;
}

async function migratePlist(plist) {
  const config = sceneConfig();
  const result = await config.mods.ios.infoPlist({
    ...config,
    modRequest: { projectRoot: root },
    modResults: plist,
  });
  return result.modResults;
}

test('iOS candidate uses official SDK 57 scene support and minimum iOS 16.4', () => {
  assertLaunchConfig(app);
  assert.deepEqual(app.platforms, ['ios']);
  assert.equal(app.version, '2.0.0');
  assert.equal(assertRuntime(root).version, '57.0.25');
  assert.equal(app.plugins.includes('./plugins/with-voice-service.cjs'), false);
});

test('official scene migration removes legacy launch and is idempotent', async () => {
  const migrated = await migrateDelegate(legacyDelegate);
  assertAppDelegate(migrated);
  assert.equal(await migrateDelegate(migrated), migrated);
  assert.equal(migrated.includes('factory.startReactNative('), false);
  assert.equal(migrated.includes('UIWindow(frame:'), false);
});

test('official scene migration rejects unknown delegates instead of guessing', async () => {
  await assert.rejects(migrateDelegate('class CustomDelegate {}'), /standard Expo SDK 57 Swift AppDelegate/);
  await assert.rejects(migrateDelegate(legacyDelegate, 'objc'), /standard Expo SDK 57 Swift AppDelegate/);
  assert.throws(() => withBuildProperties({ sdkVersion: '57.0.22' }, {
    ios: { enableSceneSupport: true },
  }), /requires Expo SDK 57.0.23/);
});

test('scene manifest uses the linked Objective-C runtime class and cannot overwrite foreign scenes', async () => {
  const info = await migratePlist({});
  assert.deepEqual(info.UIApplicationSceneManifest, SCENE_MANIFEST);
  assert.deepEqual(await migratePlist(structuredClone(info)), info);
  await assert.rejects(migratePlist({
    UIApplicationSceneManifest: { UIApplicationSupportsMultipleScenes: true },
  }), /already declared by the app/);
});

test('launch validator detects duplicate startup even in already scene-enabled projects', async () => {
  const source = await migrateDelegate(legacyDelegate);
  assert.throws(() => assertAppDelegate(`${source}\nfactory.startReactNative()`), /Legacy app-based/);
  assert.throws(() => assertAppDelegate(`${source}\nreactNativeFactory = factory`), /exactly one React Native factory/);
  assert.throws(() => assertAppDelegate(source.replace('return super.application', 'return other.application')), /forwarding is missing/);
});

test('launch validator requires a real scene, audio capability and microphone disclosure', () => {
  const plist = {
    UIApplicationSceneManifest: structuredClone(SCENE_MANIFEST),
    UILaunchStoryboardName: 'SplashScreen',
    UIBackgroundModes: ['audio'],
    NSMicrophoneUsageDescription: 'Voice microphone',
  };
  assertInfoPlist(plist);
  const parsedManifest = Object.assign(Object.create(null), structuredClone(SCENE_MANIFEST));
  assertInfoPlist({ ...plist, UIApplicationSceneManifest: parsedManifest });
  assert.throws(() => assertInfoPlist({ ...plist, UIApplicationSceneManifest: undefined }), /SceneManifest/);
  assert.throws(() => assertInfoPlist({ ...plist, UILaunchStoryboardName: undefined }), /launch screen/);
  assert.throws(() => assertInfoPlist({ ...plist, UIBackgroundModes: [] }), /background voice mode/);
  assert.throws(() => assertInfoPlist({ ...plist, NSMicrophoneUsageDescription: '' }), /disclosure/);
});

test('launch validator requires storyboard membership and deployment target in the native project', () => {
  const project = `IPHONEOS_DEPLOYMENT_TARGET = 16.4;
/* Begin PBXResourcesBuildPhase section */
files = (1234 /* SplashScreen.storyboard in Resources */);
/* End PBXResourcesBuildPhase section */`;
  assertXcodeProject(project);
  assert.throws(() => assertXcodeProject(project.replace('16.4', '27.0')), /deployment target/);
  assert.throws(() => assertXcodeProject(project.replace('SplashScreen.storyboard in Resources', 'Other.storyboard')), /Resources build phase/);
});

test('source config cannot silently disable scenes, change identity or lower minimum OS', () => {
  assert.throws(() => assertLaunchConfig({ ...app, plugins: [] }), /enableSceneSupport/);
  assert.throws(() => assertLaunchConfig({ ...app, ios: { ...app.ios, deploymentTarget: '15.0' } }), /minimum iOS/);
  assert.throws(() => assertLaunchConfig({ ...app, ios: { ...app.ios, bundleIdentifier: 'different.app' } }), /bundle identifier/);
  const reasons = app.ios.privacyManifests.NSPrivacyAccessedAPITypes;
  assert.ok(reasons.some((entry) => entry.NSPrivacyAccessedAPIType === 'NSPrivacyAccessedAPICategorySystemBootTime'
    && entry.NSPrivacyAccessedAPITypeReasons.includes('35F9.1')));
});

test('EAS images are pinned with an explicit independent Xcode 27 compilation gate', () => {
  assert.equal(eas.build['ios-base'].ios.image, 'macos-tahoe-26.5-xcode-26.6');
  assert.equal(eas.build['ios-base'].pnpm, '11.25.0');
  assert.equal(eas.build['ios-base'].ios.buildConfiguration, 'Release');
  assert.equal(eas.build['ios-preview'].extends, 'ios-base');
  assert.equal(eas.build['ios-testflight'].extends, 'ios-base');
  assert.equal(eas.build['ios-xcode27-validation'].extends, 'ios-preview');
  assert.equal(eas.build['ios-xcode27-validation'].ios.image, 'macos-tahoe-26.6-xcode-27.0');
});
