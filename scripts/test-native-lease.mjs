// Compile the actual native lease header. This is NOT an Objective-C, Xcode, or device test.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'kow-native-lease-build-'));
const source = path.join(root, 'tests/native/kow_lease_test.c');
const executable = path.join(temporary, process.platform === 'win32' ? 'kow_lease_test.exe' : 'kow_lease_test');
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: temporary, encoding: 'utf8', ...options });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error || result.status !== 0) throw result.error || new Error(`native lease test command failed (${result.status})`);
  return result.stdout;
}
try {
  if (process.platform === 'win32') {
    const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft Visual Studio/Installer/vswhere.exe');
    const query = spawnSync(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], { encoding: 'utf8' });
    const installation = (query.stdout || '').trim();
    if (query.error || query.status !== 0 || !installation) throw new Error('C compiler unavailable: run this test on a Mac with Xcode command-line tools or Windows with Visual Studio C++ tools.');
    const vcvars = path.join(installation, 'VC/Auxiliary/Build/vcvars64.bat');
    const quoted = (value) => {
      if (/["%!&|<>\r\n]/.test(value)) throw new Error('Unsupported shell characters in test compiler path');
      return `"${value}"`;
    };
    const object = path.join(temporary, 'kow_lease_test.obj');
    run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `call ${quoted(vcvars)} >nul && cl /nologo /std:c11 /W4 /WX /TC ${quoted(source)} /Fe:${quoted(executable)} /Fo:${quoted(object)}`], { windowsVerbatimArguments: true });
  } else {
    run('cc', ['-std=c11', '-Wall', '-Wextra', '-Werror', '-pedantic', source, '-o', executable]);
  }
  run(executable, []);
} finally {
  // Remove only this exact freshly created test build directory, never a project/build root.
  if (path.dirname(path.resolve(temporary)) !== path.resolve(os.tmpdir()) || !path.basename(temporary).startsWith('kow-native-lease-build-')) {
    throw new Error('Refusing unexpected temporary cleanup path');
  }
  fs.rmSync(temporary, { recursive: true, force: true });
}
