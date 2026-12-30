// The preserved builder with-ios-scene plugin owns the scene migration.
// This plugin only checks the generated result; it never rewrites native startup.
const { withFinalizedMod } = require('expo/config-plugins');
const { assertLaunchConfig, verifyGeneratedLaunch } = require('./ios-launch/validate.cjs');

module.exports = function withIOSLaunch(config) {
  assertLaunchConfig(config);
  return withFinalizedMod(config, ['ios', (mod) => {
    verifyGeneratedLaunch(mod.modRequest.projectRoot);
    return mod;
  }]);
};
