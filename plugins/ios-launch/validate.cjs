const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { IOSConfig } = require('expo/config-plugins');

const MINIMUM_IOS_VERSION = '16.4';
const SCENE_MANIFEST = {
  UIApplicationSupportsMultipleScenes: false,
  UISceneConfigurations: {
    UIWindowSceneSessionRoleApplication: [{
      UISceneConfigurationName: 'Default Configuration',
      UISceneDelegateClassName: 'EXExpoAppSceneDelegate',
    }],
  },
};

function fail(message) {
  throw new Error(`KOW_IOS_LAUNCH_CHECK: ${message}`);
}

function read(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function count(source, pattern) {
  return [...source.matchAll(pattern)].length;
}

function assertLaunchConfig(config) {
  if (config.ios?.deploymentTarget !== MINIMUM_IOS_VERSION) {
    fail('The reviewed minimum iOS version is 16.4; changing it requires native revalidation.');
  }
  const scenePlugins = (config.plugins || []).filter((entry) =>
    (Array.isArray(entry) ? entry[0] : entry) === './plugins/with-ios-scene.cjs');
  if (scenePlugins.length !== 1 || (config.plugins || []).some(entry => Array.isArray(entry) && entry[0] === 'expo-build-properties' && entry[1]?.ios?.enableSceneSupport)) {
    fail('Configure the builder scene plugin exactly once; do not enableSceneSupport a second time.');
  }
  if (config.ios?.bundleIdentifier !== 'kow-voice.chillscripts.net') {
    fail('Unexpected bundle identifier. Confirm ownership before changing the app identity.');
  }
}

function assertAppDelegate(source) {
  if (count(source, /class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider\s*\{/g) !== 1) {
    fail('The official SDK 57 scene-aware AppDelegate was not generated exactly once.');
  }
  if (count(source, /reactNativeFactory = factory/g) !== 1 || !/var window:\s*UIWindow\?/.test(source)) {
    fail('The AppDelegate must expose exactly one React Native factory and its UIWindow.');
  }
  if (/factory\.startReactNative\s*\(|UIWindow\(frame:\s*UIScreen\.main\.bounds\)/.test(source)) {
    fail('Legacy app-based React Native startup remains; scenes must own window startup.');
  }
  if (!source.includes('return super.application(application, didFinishLaunchingWithOptions: launchOptions)')) {
    fail('Expo application-launch forwarding is missing.');
  }
}

function assertInfoPlist(plist) {
  try {
    // @expo/plist intentionally parses dictionaries with a null prototype.
    assert.deepEqual(JSON.parse(JSON.stringify(plist.UIApplicationSceneManifest)), SCENE_MANIFEST);
  } catch {
    fail('UIApplicationSceneManifest must use the official single EXExpoAppSceneDelegate.');
  }
  if (plist.UILaunchStoryboardName !== 'SplashScreen') {
    fail('The generated launch screen must reference the SplashScreen storyboard.');
  }
  if (!Array.isArray(plist.UIBackgroundModes) || !plist.UIBackgroundModes.includes('audio')) {
    fail('The user-requested background voice mode is missing.');
  }
  if (typeof plist.NSMicrophoneUsageDescription !== 'string' || !plist.NSMicrophoneUsageDescription.trim()) {
    fail('Microphone usage disclosure is required.');
  }
}

function assertXcodeProject(source) {
  const deploymentTargets = [...source.matchAll(/IPHONEOS_DEPLOYMENT_TARGET\s*=\s*"?([\d.]+)"?\s*;/g)];
  if (!deploymentTargets.length || deploymentTargets.some((match) => match[1] !== MINIMUM_IOS_VERSION)) {
    fail('Every generated app/project deployment target must remain iOS 16.4.');
  }
  const resources = source.match(/\/\* Begin PBXResourcesBuildPhase section \*\/([\s\S]*?)\/\* End PBXResourcesBuildPhase section \*\//)?.[1];
  if (!resources?.includes('SplashScreen.storyboard in Resources')) {
    fail('SplashScreen.storyboard is not in the Xcode Resources build phase.');
  }
}

function assertRuntime(projectRoot) {
  const projectRequire = createRequire(path.join(projectRoot, 'package.json'));
  const expoPackage = projectRequire.resolve('expo/package.json');
  const version = JSON.parse(read(expoPackage)).version;
  const parts = /^57\.0\.(\d+)$/.exec(version);
  if (!parts || Number(parts[1]) < 23) {
    fail(`Only the reviewed Expo 57 scene runtime (>=57.0.23) is supported, received ${version}.`);
  }
  const nativeRoot = path.join(path.dirname(expoPackage), 'ios', 'AppDelegates');
  const sceneSource = read(path.join(nativeRoot, 'ExpoAppSceneDelegate.swift'));
  const providerSource = read(path.join(nativeRoot, 'ExpoReactNativeFactoryProvider.swift'));
  if (!sceneSource.includes('@objc(EXExpoAppSceneDelegate)') || !sceneSource.includes('UIWindowSceneDelegate')) {
    fail('The linked Expo native scene delegate runtime is missing.');
  }
  if (!providerSource.includes('ExpoReactNativeFactoryProvider')) {
    fail('The linked Expo factory-provider protocol is missing.');
  }
  return { version, projectRequire };
}

function verifyGeneratedLaunch(projectRoot) {
  const { version, projectRequire } = assertRuntime(projectRoot);
  const configPluginsPath = projectRequire.resolve('@expo/config-plugins', {
    paths: [path.dirname(projectRequire.resolve('expo/package.json'))],
  });
  const plistModule = projectRequire(projectRequire.resolve('@expo/plist', {
    paths: [path.dirname(configPluginsPath)],
  }));
  const plistParser = plistModule.default || plistModule;
  const appDelegate = IOSConfig.Paths.getAppDelegate(projectRoot);
  if (appDelegate.language !== 'swift') fail('Only the standard SDK 57 Swift AppDelegate is reviewed.');
  assertAppDelegate(appDelegate.contents);
  assertInfoPlist(plistParser.parse(read(IOSConfig.Paths.getInfoPlistPath(projectRoot))));
  assertXcodeProject(read(IOSConfig.Paths.getPBXProjectPath(projectRoot)));
  const sourceRoot = path.dirname(appDelegate.path);
  const storyboard = path.join(sourceRoot, 'SplashScreen.storyboard');
  if (!fs.existsSync(storyboard) || !read(storyboard).includes('launchScreen="YES"')) {
    fail('The actual launch-screen storyboard resource is missing or is not a launch screen.');
  }
  const podProperties = JSON.parse(read(path.join(projectRoot, 'ios', 'Podfile.properties.json')));
  if (podProperties['ios.deploymentTarget'] !== MINIMUM_IOS_VERSION) {
    fail('CocoaPods minimum deployment target must remain iOS 16.4.');
  }
  const privacy = plistParser.parse(read(path.join(sourceRoot, 'PrivacyInfo.xcprivacy')));
  const bootTime = privacy.NSPrivacyAccessedAPITypes?.find((item) =>
    item.NSPrivacyAccessedAPIType === 'NSPrivacyAccessedAPICategorySystemBootTime');
  if (!bootTime?.NSPrivacyAccessedAPITypeReasons?.includes('35F9.1')) {
    fail('Native safety timers must disclose SystemBootTime reason 35F9.1.');
  }
  return {
    expoVersion: version,
    minimumIOS: MINIMUM_IOS_VERSION,
    sceneDelegate: 'EXExpoAppSceneDelegate',
    nativeCompilation: 'NOT_RUN',
    deviceRuntime: 'NOT_RUN',
  };
}

module.exports = {
  MINIMUM_IOS_VERSION,
  SCENE_MANIFEST,
  assertLaunchConfig,
  assertAppDelegate,
  assertInfoPlist,
  assertXcodeProject,
  assertRuntime,
  verifyGeneratedLaunch,
};
