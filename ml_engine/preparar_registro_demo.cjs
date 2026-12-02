// Instala los modelos de demostración publicados en un registro local escribible.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const raizProyecto = path.resolve(__dirname, '..');
const paquete = path.join(__dirname, 'modelos_demo_iniciales');
const destinoPredeterminado = path.join(__dirname, 'registro_modelos_demo');

function hash(archivo) {
  return crypto.createHash('sha256').update(fs.readFileSync(archivo)).digest('hex');
}

function rutaArtefacto(raiz, relativo) {
  if (typeof relativo !== 'string' || !/^versiones\/[a-f0-9]{32}\/modelo\.joblib$/.test(relativo)) {
    throw new Error('Ruta de artefacto ML inválida.');
  }
  const ruta = path.resolve(raiz, ...relativo.split('/'));
  if (!ruta.startsWith(path.resolve(raiz) + path.sep)) throw new Error('Artefacto fuera del registro.');
  return ruta;
}

function leerRegistro(ruta) {
  const registro = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  if (registro.version !== 1 || registro.ambito !== 'demostracion' ||
      !registro.modelos || !registro.activos || !registro.pruebas_consumidas || !Array.isArray(registro.eventos)) {
    throw new Error(`Registro ML incompatible: ${ruta}`);
  }
  return registro;
}

function entradaValida(raiz, entrada) {
  if (!entrada || !/^[a-f0-9]{64}$/.test(entrada.sha256 || '')) return false;
  const ruta = rutaArtefacto(raiz, entrada.artefacto);
  return fs.existsSync(ruta) && hash(ruta) === entrada.sha256;
}

function prepararRegistro(destino = process.env.ML_REGISTRO_DIR || destinoPredeterminado) {
  const origen = leerRegistro(path.join(paquete, 'registro.json'));
  const rutaDestino = path.resolve(raizProyecto, destino);
  const archivoDestino = path.join(rutaDestino, 'registro.json');
  const actual = fs.existsSync(archivoDestino) ? leerRegistro(archivoDestino) : {
    version: 1, ambito: 'demostracion', modelos: {}, activos: {}, pruebas_consumidas: {}, eventos: [],
  };
  const pendientes = [];
  for (const [clave, version] of Object.entries(origen.activos)) {
    const entrada = origen.modelos[version];
    if (!entrada || entrada.version !== version || entrada.clave !== clave ||
        entrada.estado !== 'apto_demo' || !entradaValida(paquete, entrada)) {
      throw new Error(`El paquete ML está incompleto o alterado: ${clave}`);
    }
    const vigente = actual.modelos[actual.activos[clave]];
    if (vigente && vigente.clave === clave && entradaValida(rutaDestino, vigente)) continue;
    if (actual.modelos[version] && JSON.stringify(actual.modelos[version]) !== JSON.stringify(entrada)) {
      throw new Error(`La versión ${version} ya existe con metadatos diferentes.`);
    }
    pendientes.push({ clave, version, entrada });
  }
  if (!pendientes.length) return { instalados: 0, activos: Object.keys(actual.activos).length };
  fs.mkdirSync(rutaDestino, { recursive: true });
  for (const { entrada } of pendientes) {
    const origenArchivo = rutaArtefacto(paquete, entrada.artefacto);
    const destinoArchivo = rutaArtefacto(rutaDestino, entrada.artefacto);
    fs.mkdirSync(path.dirname(destinoArchivo), { recursive: true });
    fs.copyFileSync(origenArchivo, destinoArchivo);
    if (hash(destinoArchivo) !== entrada.sha256) throw new Error('Falló la copia del artefacto ML.');
  }
  for (const { clave, version, entrada } of pendientes) {
    actual.modelos[version] = entrada;
    actual.activos[clave] = version;
  }
  actual.eventos.push({ fecha: new Date().toISOString(), accion: 'instalar_paquete_demo', versiones: pendientes.map(p => p.version) });
  const temporal = path.join(rutaDestino, `.registro-${process.pid}-${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporal, JSON.stringify(actual, null, 2), { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(temporal, archivoDestino);
  } finally {
    if (fs.existsSync(temporal)) fs.unlinkSync(temporal);
  }
  return { instalados: pendientes.length, activos: Object.keys(actual.activos).length };
}

if (require.main === module) {
  try {
    const resultado = prepararRegistro();
    console.log(`Registro ML listo: ${resultado.activos} activos (${resultado.instalados} instalados).`);
  } catch (error) {
    console.error(`No se pudo preparar el registro ML: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { prepararRegistro };
