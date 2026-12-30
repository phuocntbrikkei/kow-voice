import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
test('builder callback setters survive iOS branch removal', () => {
  let source = fs.readFileSync(new URL('background.js',root),'utf8');
  source = source.replace(/import\s*\{[\s\S]*?\}\s*from\s*"react-native";/,'');
  source = source.replace(/export /g,'');
  const context = {Platform:{OS:'ios'},NativeModules:{},AppState:{currentState:'active'}};
  vm.runInNewContext(source + '\nsetOverlayAction(async()=>{});setBackgroundFailure(()=>{});',context);
  assert.match(source,/const callbacks =/);
  assert.doesNotMatch(source,/let failure|let overlayAction/);
});
test('builder scene plugin generates a single valid scene startup', async () => {
  const plugin = require('../plugins/with-ios-scene.cjs');
  const {assertAppDelegate,SCENE_MANIFEST} = require('../plugins/ios-launch/validate.cjs');
  const fixture = fs.readFileSync(new URL('tests/ios-launch.test.mjs',root),'utf8').match(/const legacyDelegate = `([\s\S]*?)`;/)[1];
  const config = plugin({name:'KOW Voice',slug:'kow-voice'});
  const result = await config.mods.ios.appDelegate({...config,modResults:{contents:fixture,language:'swift'},modRequest:{}});
  assertAppDelegate(result.modResults.contents);
  const second = await config.mods.ios.appDelegate({...config,modResults:result.modResults,modRequest:{}});
  assert.equal(second.modResults.contents,result.modResults.contents);
  const plist = await config.mods.ios.infoPlist({...config,modResults:{},modRequest:{}});
  assert.deepEqual(plist.modResults.UIApplicationSceneManifest,SCENE_MANIFEST);
});
