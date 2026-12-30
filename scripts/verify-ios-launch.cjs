/* global __dirname */
const path = require('node:path');
const { verifyGeneratedLaunch } = require('../plugins/ios-launch/validate.cjs');

try {
  const result = verifyGeneratedLaunch(path.resolve(__dirname, '..'));
  console.log('IOS_LAUNCH_GENERATION_OK', JSON.stringify(result));
  console.log('This checks generated sources only. Xcode compilation and physical iPhone testing are still required.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
