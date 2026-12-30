// Launch screen without the expo-splash-screen package: prebuild leaves the storyboard on a
// white system background with no image, which flashes white before the dark UI. Use the
// app.json `splash` image/background instead (no new dependency, lockfile untouched).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { withDangerousMod } = require('expo/config-plugins');

const POINTS = 200; // logo width on screen

function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (v / 255).toFixed(4));
}

module.exports = function withIosSplash(config) {
  return withDangerousMod(config, [
    'ios',
    (cfg) => {
      const splash = cfg.splash;
      if (!splash?.image || !splash?.backgroundColor) return cfg;

      const root = cfg.modRequest.projectRoot;
      const appDir = path.join(cfg.modRequest.platformProjectRoot, cfg.modRequest.projectName);

      // Image set "SplashScreen" (the name the template storyboard's imageView uses).
      const set = path.join(appDir, 'Images.xcassets', 'SplashScreen.imageset');
      fs.mkdirSync(set, { recursive: true });
      const images = [1, 2, 3].map((scale) => {
        const filename = `splash@${scale}x.png`;
        const px = String(POINTS * scale);
        execFileSync('sips', ['-z', px, px, path.join(root, splash.image), '--out', path.join(set, filename)], {
          stdio: 'ignore',
        });
        return { idiom: 'universal', filename, scale: `${scale}x` };
      });
      fs.writeFileSync(
        path.join(set, 'Contents.json'),
        JSON.stringify({ images, info: { version: 1, author: 'expo' } }, null, 2)
      );

      const sbPath = path.join(appDir, 'SplashScreen.storyboard');
      let sb = fs.readFileSync(sbPath, 'utf8');
      const [r, g, b] = hexToRgb(splash.backgroundColor);
      const color = `<color key="backgroundColor" red="${r}" green="${g}" blue="${b}" alpha="1" colorSpace="custom" customColorSpace="sRGB"/>`;
      const before = sb;
      sb = sb.replace(/<color key="backgroundColor" systemColor="systemBackgroundColor"\/>/, color);
      sb = sb.replace(/<image name="SplashScreenLogo" width="[^"]*" height="[^"]*"\/>/,
        `<image name="SplashScreen" width="${POINTS}" height="${POINTS}"/>`);
      if (sb === before) throw new Error('[with-ios-splash] SplashScreen.storyboard template changed; update the plugin.');
      fs.writeFileSync(sbPath, sb);
      return cfg;
    },
  ]);
};
