const { spawnSync } = require('node:child_process'),
  path = require('node:path');
const root = path.resolve(__dirname, '..');
for (const [comando, args] of [
  [process.execPath, ['tests/contratos.cjs']],
  [
    path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
    ['-m', 'unittest', 'discover', '-s', 'ml_engine', '-p', 'test_*.py', '-v'],
  ],
  [
    path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
    ['-m', 'unittest', 'discover', '-s', 'python', '-p', 'test_*.py', '-v'],
  ],
]) {
  const r = spawnSync(comando, args, { cwd: root, stdio: 'inherit', windowsHide: true });
  if (r.error || r.status !== 0) {
    if (r.error) console.error(`No se pudo ejecutar ${comando}: ${r.error.message}`);
    process.exitCode = r.status || 1;
    break;
  }
}
