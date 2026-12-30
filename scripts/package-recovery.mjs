// Rebuild candidate metadata and source ZIP from the existing explicit allowlist.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const old=JSON.parse(fs.readFileSync(path.join(root,'SOURCE-MANIFEST.json')));
const names=[...new Set([...old.files.map(f=>f.path), 'voice-recovery.mjs',
  'check-ios-mac.sh','VoiceControls.js','voice-v2.mjs','KOW-VOICE-2.0.md','tests/v2-continuity.test.mjs','tests/voice-recovery.test.mjs','VOICE-RECOVERY-1.0.9.md','scripts/package-recovery.mjs',
  'VOICE-SIMPLE-ENTRY-1.1.0.md','plugins/with-ios-splash.cjs'])]
  .filter(n=>n!=='build-info.json').sort();
const files=names.map(name=>{
  const p=path.join(root,name);
  if(name.includes('..')||path.isAbsolute(name)||fs.lstatSync(p).isSymbolicLink()||!fs.lstatSync(p).isFile())throw Error('Unsafe package entry');
  const data=fs.readFileSync(p);
  return {path:name,sha256:sha(data),bytes:data.length};
});
const sourceDigest=sha(files.map(f=>`${f.sha256}  ${f.path}\n`).join(''));
const version=JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version;
if(version!==JSON.parse(fs.readFileSync(path.join(root,'app.json'))).expo.version)throw Error('App/package versions differ');
const info={version,channel:'ios-source-candidate',sourceDigest,nativeBuildVerified:false,deviceTestsVerified:false};
fs.writeFileSync(path.join(root,'build-info.json'),JSON.stringify(info,null,2)+'\n');
const data=fs.readFileSync(path.join(root,'build-info.json'));
files.push({path:'build-info.json',sha256:sha(data),bytes:data.length});
fs.writeFileSync(path.join(root,'SOURCE-MANIFEST.json'),JSON.stringify({format:1,...info,files},null,2)+'\n');
console.log(`SOURCE_METADATA_UPDATED ${sourceDigest} files=${files.length}`);
