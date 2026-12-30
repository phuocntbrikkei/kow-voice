// iOS 27 kills apps at launch unless they adopt the UIScene life cycle.
// The prebuild template still creates the window in the AppDelegate, so switch it to
// Expo's ExpoAppSceneDelegate: the scene delegate creates the window and starts React Native.
const { withAppDelegate, withInfoPlist } = require('expo/config-plugins');

function patchAppDelegate(src) {
  if (src.includes('ExpoReactNativeFactoryProvider')) return src;

  src = src.replace(
    'class AppDelegate: ExpoAppDelegate {',
    'class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {'
  );

  const windowBlock =
    /#if os\(iOS\) \|\| os\(tvOS\)\s*window = UIWindow\(frame: UIScreen\.main\.bounds\)\s*factory\.startReactNative\([\s\S]*?\)\s*#endif\s*/;
  if (!windowBlock.test(src)) {
    throw new Error('[with-ios-scene] AppDelegate template changed; update the plugin.');
  }
  return src.replace(windowBlock, '    // Window + React Native are started by ExpoAppSceneDelegate (UIScene life cycle).\n\n    ');
}

module.exports = function withIosScene(config) {
  config = withAppDelegate(config, (cfg) => {
    if (cfg.modResults.language !== 'swift') {
      throw new Error('[with-ios-scene] Expected a Swift AppDelegate.');
    }
    cfg.modResults.contents = patchAppDelegate(cfg.modResults.contents);
    return cfg;
  });

  config = withInfoPlist(config, (cfg) => {
    cfg.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: 'Default Configuration',
            UISceneDelegateClassName: 'EXExpoAppSceneDelegate',
          },
        ],
      },
    };
    return cfg;
  });

  return config;
};
