const { readdirSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const archivos = readdirSync(__dirname)
  .filter(nombre => nombre.endsWith('.test.cjs'))
  .sort()
  .map(nombre => path.join(__dirname, nombre));

if (!archivos.length) {
  console.error('No se encontraron pruebas de contratos.');
  process.exitCode = 1;
} else {
  const resultado = spawnSync(process.execPath, ['--test', ...archivos], {
    cwd: path.resolve(__dirname, '..'), stdio: 'inherit', windowsHide: true,
  });
  if (resultado.error) console.error('No se pudieron iniciar las pruebas:', resultado.error.message);
  process.exitCode = resultado.status ?? 1;
}
