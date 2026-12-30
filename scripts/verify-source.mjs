import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'SOURCE-MANIFEST.json'), 'utf8'));
if (manifest.format !== 1 || manifest.channel !== 'ios-source-candidate' || !Array.isArray(manifest.files))
  throw Error('Invalid source manifest');
const unique = new Set();
for (const entry of manifest.files) {
  if (!entry.path || entry.path.includes('\\') || path.isAbsolute(entry.path) ||
      entry.path.split('/').some(part => part === '..' || part === '.' || !part) || unique.has(entry.path))
    throw Error('Unsafe or duplicate manifest path');
  unique.add(entry.path);
  const file = path.join(root, entry.path);
  if (!fs.existsSync(file) || !fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink() ||
      sha(fs.readFileSync(file)) !== entry.sha256) throw Error(`Source checksum mismatch: ${entry.path}`);
}
const sourceFiles = manifest.files.filter(entry => entry.path !== 'build-info.json');
const digest = sha(sourceFiles.map(entry => `${entry.sha256}  ${entry.path}\n`).join(''));
if (digest !== manifest.sourceDigest) throw Error('Source digest mismatch');
const build = JSON.parse(fs.readFileSync(path.join(root, 'build-info.json'), 'utf8'));
if (build.sourceDigest !== digest || build.version !== manifest.version || build.nativeBuildVerified || build.deviceTestsVerified)
  throw Error('Candidate metadata mismatch');
console.log(`SOURCE_VERIFIED ${manifest.version} ${manifest.channel} files=${manifest.files.length}`);
console.log(`SOURCE_SHA256 ${digest}`);
console.log('Native Xcode build and physical iOS26/27 tests: NOT VERIFIED by this command.');
