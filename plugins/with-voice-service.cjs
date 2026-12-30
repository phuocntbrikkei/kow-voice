const {withAndroidManifest, withMainApplication, withDangerousMod, AndroidConfig} = require('expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');
module.exports = config => {
config = withAndroidManifest(config, mod => {
  // Camera is blocked by app.json. Also explicitly mark camera hardware optional:
  // Android lint checks the source permission-removal marker, not only merged XML.
  const manifest = mod.modResults.manifest;
  manifest['uses-feature'] ||= [];
  for (const name of ['android.hardware.camera', 'android.hardware.camera.autofocus']) {
    let feature = manifest['uses-feature'].find(f => f.$['android:name'] === name);
    if (!feature) { feature = {$:{'android:name':name}}; manifest['uses-feature'].push(feature); }
    feature.$['android:required'] = 'false';
  }
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
  app.service ||= [];
  app.service = app.service.filter(s => !s.$['android:name'].startsWith('com.supersami.foregroundservice.'));
  for (const name of ['KowVoiceService']) {
    const fullName = `vn.kow.voice.${name}`;
    let service = app.service.find(s => s.$['android:name'] === fullName);
    if (!service) { service = {$:{'android:name':fullName}};app.service.push(service); }
    Object.assign(service.$,{'android:exported':'false','android:foregroundServiceType':'microphone|mediaPlayback','android:stopWithTask':'false'});
  }
  return mod;
});
config = withMainApplication(config, mod => {
  const anchor = 'PackageList(this).packages.apply {';
  if (!mod.modResults.contents.includes('add(KowVoicePackage())')) {
    if (!mod.modResults.contents.includes(anchor)) throw Error('Unknown MainApplication format');
    mod.modResults.contents = mod.modResults.contents.replace(anchor, `${anchor}\n          add(KowVoicePackage())`);
  }
  return mod;
});
return withDangerousMod(config, ['android', async mod => {
  const target = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/java/vn/kow/voice');
  await fs.mkdir(target, {recursive:true});
  for (const name of ['KowVoiceService.java','KowVoiceModule.java','KowVoicePackage.java','KowVoiceOverlay.java'])
    await fs.copyFile(path.join(__dirname,'voice-native',name), path.join(target,name));
  return mod;
}]);
};
