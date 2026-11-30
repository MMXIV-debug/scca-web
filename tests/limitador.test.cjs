const { test } = require('node:test');
const assert = require('node:assert/strict');
const { crearLimitador, limitarPorIp } = require('../services/limitador');

test('limitador: rechaza configuraciones que deshabilitan el control de intentos', () => {
  for (const campo of ['ventanaMs', 'max', 'maxClaves']) {
    for (const valor of [0, -1, 1.5, NaN, Infinity, '10']) {
      assert.throws(() => crearLimitador({ ventanaMs: 1000, max: 2, maxClaves: 10, [campo]: valor }), RangeError);
    }
  }
});

test('limitador: respeta el cupo, separa claves y permite reiniciar', () => {
  const limite = crearLimitador({ ventanaMs: 1000, max: 2 });
  assert.equal(limite.consumir('a').permitido, true);
  assert.equal(limite.consumir('a').permitido, true);
  assert.equal(limite.revisar('a').permitido, false);
  assert.equal(limite.consumir('a').permitido, false);
  assert.equal(limite.consumir('b').permitido, true);
  limite.reiniciar('a');
  assert.equal(limite.consumir('a').permitido, true);
});

test('limitador: devuelve 429 y el tiempo de espera al agotar el cupo', () => {
  const middleware = limitarPorIp(crearLimitador({ ventanaMs: 2000, max: 1 }), 'Espera');
  let siguientes = 0;
  const res = { set(k, v) { this[k] = v; }, status(n) { this.codigo = n; return this; }, json(v) { this.body = v; } };
  middleware({ ip: 'local' }, res, () => siguientes++);
  middleware({ ip: 'local' }, res, () => siguientes++);
  assert.equal(siguientes, 1);
  assert.equal(res.codigo, 429);
  assert.equal(res['Retry-After'], String(res.body.reintentar_en_s));
  assert.ok(res.body.reintentar_en_s > 0);
});
