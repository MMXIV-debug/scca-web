const { test } = require('node:test');
const assert = require('node:assert/strict');
const Validador = require('../services/validadorEstados');

test('estados: rechaza propiedades heredadas como estados desconocidos', () => {
  for (const entidad of ['usuario', 'modelo']) {
    for (const estado of ['constructor', '__proto__', 'toString', 'inexistente']) {
      assert.throws(() => Validador.verificarTransicion(entidad, estado, 'activo'), /desconocido o inválido/);
    }
  }
});

test('estados: conserva transiciones válidas y bloquea estados finales', () => {
  assert.equal(Validador.verificarTransicion('usuario', 'pendiente', 'aprobado'), true);
  assert.equal(Validador.verificarTransicion('modelo', 'apto', 'activo'), true);
  assert.throws(() => Validador.verificarTransicion('usuario', 'rechazado', 'aprobado'), /Transición ilegal/);
  assert.throws(() => Validador.verificarTransicion('modelo', 'retirado', 'activo'), /Transición ilegal/);
});
