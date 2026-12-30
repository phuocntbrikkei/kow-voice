/* global __dirname */
// Source-generation audit only. Expo CLI does not support iOS prebuild on Windows.
// This runs the pinned CLI's local template copier and config-mod pipeline, without
// changing process.platform, installing Pods, signing, building or uploading.
// The builder must still run normal Expo prebuild + Xcode on macOS.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { getConfig } = require('expo/config');
const { verifyGeneratedLaunch } = require('../plugins/ios-launch/validate.cjs');

async function main() {
  const projectRoot = path.resolve(__dirname, '..');
  const expoRoot = path.dirname(require.resolve('expo/package.json'));
  const cliRoot = path.dirname(require.resolve('@expo/cli/package.json', { paths: [expoRoot] }));
  const cliVersion = JSON.parse(fs.readFileSync(path.join(cliRoot, 'package.json'), 'utf8')).version;
  if (cliVersion !== '57.0.27') {
    throw new Error(`Generation-audit harness requires reviewed Expo CLI 57.0.27; received ${cliVersion}. Use standard prebuild on macOS.`);
  }
  const appConfig = getConfig(projectRoot).exp;
  if (appConfig.ios?.bundleIdentifier !== 'kow-voice.chillscripts.net' || appConfig.platforms?.join(',') !== 'ios') {
    throw new Error('Generation audit is restricted to the iOS-only KOW candidate.');
  }
  process.env.EXPO_OFFLINE = '1';
  process.env.EXPO_NO_TELEMETRY = '1';
  const templateDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'kow-ios-template-'));
  const { cloneTemplateAndCopyToProjectAsync } = require(path.join(cliRoot, 'build/src/prebuild/updateFromTemplate.js'));
  const { configureProjectAsync } = require(path.join(cliRoot, 'build/src/prebuild/configureProjectAsync.js'));
  const { templateChecksum } = await cloneTemplateAndCopyToProjectAsync({
    projectRoot,
    templateDirectory,
    template: { type: 'file', uri: path.join(expoRoot, 'template.tgz') },
    exp: appConfig,
    platforms: ['ios'],
  });
  await configureProjectAsync(projectRoot, {
    platforms: ['ios'],
    exp: appConfig,
    templateChecksum,
  });
  console.log('IOS_GENERATION_AUDIT_OK', JSON.stringify(verifyGeneratedLaunch(projectRoot)));
  console.log('Source-generation audit only; native Xcode compilation and iPhone runtime are NOT validated.');
  console.log(`Local template audit files retained at ${templateDirectory}`);
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
