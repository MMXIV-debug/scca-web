const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function navegador() {
  const listeners = new Map(), timers = new Map(), solicitudes = [];
  const local = new Map([['token', 'sesion-prueba']]), sesion = new Map();
  let ahora = 1000000, secuencia = 0;
  const storage = mapa => ({ getItem: k => mapa.get(k), setItem: (k, v) => mapa.set(k, v), removeItem: k => mapa.delete(k) });
  const window = { location: {},
    addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(fn); },
    removeEventListener(ev, fn) { listeners.get(ev)?.delete(fn); } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/sesion-inactividad.js'), 'utf8'), {
    window, localStorage: storage(local), sessionStorage: storage(sesion),
    Date: { now: () => ahora },
    setTimeout(fn) { timers.set(++secuencia, fn); return secuencia; },
    clearTimeout(id) { timers.delete(id); },
    fetch(url) { solicitudes.push(url); return Promise.resolve({ status: 200 }); },
  });
  return { window, timers, solicitudes, local,
    avanzar(ms) { ahora += ms; },
    emitir(ev) { for (const fn of [...(listeners.get(ev) || [])]) fn(); },
    totalListeners() { return [...listeners.values()].reduce((n, v) => n + v.size, 0); } };
}

test('sesión: detener el control retira eventos y temporizadores', () => {
  const n = navegador();
  const detener = n.window.iniciarControlInactividad();
  assert.equal(n.totalListeners(), 5);
  detener();
  detener();
  assert.equal(n.totalListeners(), 0);
  assert.equal(n.timers.size, 0);
  n.emitir('mousemove');
  assert.equal(n.timers.size, 0);
  assert.equal(n.local.get('token'), 'sesion-prueba');
});

test('sesión: el vencimiento libera los eventos y cierra una sola vez', () => {
  const n = navegador();
  let cierres = 0;
  n.window.iniciarControlInactividad(() => cierres++);
  const vencer = [...n.timers.values()][0];
  vencer();
  vencer();
  assert.equal(cierres, 1);
  assert.equal(n.totalListeners(), 0);
  assert.equal(n.timers.size, 0);
  assert.equal(n.local.has('token'), false);
  assert.equal(n.solicitudes.filter(u => u === '/api/logout').length, 1);
});

test('sesión: la actividad no revive una sesión vencida durante la suspensión', () => {
  const n = navegador();
  let cierres = 0;
  n.window.iniciarControlInactividad(() => cierres++);
  n.avanzar(15 * 60 * 1000);
  n.emitir('pointerdown');
  assert.equal(cierres, 1);
  assert.equal(n.local.has('token'), false);
  assert.equal(n.timers.size, 0);
});

test('sesión: la actividad dentro del plazo renueva la espera', () => {
  const n = navegador();
  n.window.iniciarControlInactividad(() => assert.fail('La sesión sigue activa'));
  for (let i = 0; i < 3; i++) {
    n.avanzar(10 * 60 * 1000);
    n.emitir('keydown');
    assert.equal(n.timers.size, 1);
    assert.equal(n.local.has('token'), true);
  }
});
