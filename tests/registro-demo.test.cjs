const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { prepararRegistro } = require('../ml_engine/preparar_registro_demo.cjs');

test('una copia nueva instala los siete modelos publicados y conserva el registro en reinicios', () => {
  const destino = fs.mkdtempSync(path.join(os.tmpdir(), 'scca-registro-demo-'));
  try {
    const primero = prepararRegistro(destino);
    assert.deepEqual(primero, { instalados: 7, activos: 7 });
    const archivo = path.join(destino, 'registro.json');
    const contenido = fs.readFileSync(archivo, 'utf8');
    const registro = JSON.parse(contenido);
    for (const [clave, version] of Object.entries(registro.activos)) {
      const modelo = registro.modelos[version];
      assert.equal(modelo.clave, clave);
      assert.equal(modelo.estado, 'apto_demo');
      const artefacto = path.join(destino, ...modelo.artefacto.split('/'));
      assert.equal(crypto.createHash('sha256').update(fs.readFileSync(artefacto)).digest('hex'), modelo.sha256);
    }
    assert.deepEqual(prepararRegistro(destino), { instalados: 0, activos: 7 });
    assert.equal(fs.readFileSync(archivo, 'utf8'), contenido);
  } finally {
    fs.rmSync(destino, { recursive: true, force: true });
  }
});

test('completa un registro parcial sin reemplazar su modelo válido', () => {
  const destino = fs.mkdtempSync(path.join(os.tmpdir(), 'scca-registro-parcial-'));
  try {
    prepararRegistro(destino);
    const archivo = path.join(destino, 'registro.json');
    const registro = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    const [clave, version] = Object.entries(registro.activos)[0];
    const conservado = registro.modelos[version];
    conservado.interpretacion = 'Modelo local conservado';
    registro.modelos = { [version]: conservado };
    registro.activos = { [clave]: version };
    fs.writeFileSync(archivo, JSON.stringify(registro));
    assert.deepEqual(prepararRegistro(destino), { instalados: 6, activos: 7 });
    const final = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    assert.equal(final.modelos[version].interpretacion, 'Modelo local conservado');
  } finally {
    fs.rmSync(destino, { recursive: true, force: true });
  }
});
