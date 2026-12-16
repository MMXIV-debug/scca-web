const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const { once } = require('node:events');
const { Client } = require('pg');
const { prepararRegistro } = require('./ml_engine/preparar_registro_demo.cjs');

process.chdir(__dirname);
// Configuración privada de esta máquina; el entorno explícito tiene prioridad.
require('dotenv').config({ path: path.join(__dirname, '.env.inicio.local'), quiet: true });
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const procesos = new Set();
let cerrando = false;
const pausa = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Detiene los procesos iniciados aquí para no dejar servicios ocupando puertos.
function detener(codigo = 0) {
  if (cerrando) return;
  cerrando = true;
  process.exitCode = codigo;
  for (const hijo of procesos) {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(hijo.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      }).on('error', () => hijo.kill());
    } else {
      hijo.kill('SIGTERM');
    }
  }
}

function ejecutar(nombre, comando, argumentos, entorno, persistente = true, critico = true) {
  if (cerrando) throw new Error('Inicio cancelado.');
  console.log(`Iniciando ${nombre}...`);
  const hijo = spawn(comando, argumentos, {
    cwd: __dirname,
    env: entorno,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (hijo.pid) procesos.add(hijo);
  hijo.on('error', () => {
    console.error(`No se pudo ejecutar ${nombre}. Comprueba su instalación.`);
    if (critico) detener(1);
  });
  hijo.on('exit', (codigo) => {
    procesos.delete(hijo);
    if (!cerrando && persistente) {
      console.error(`${nombre} terminó inesperadamente (${codigo}).`);
      if (critico) detener(1);
    }
  });
  return hijo;
}

// Espera una respuesta válida antes de iniciar el siguiente componente.
async function esperar(url, validar) {
  const limite = Date.now() + 60000;
  while (!cerrando && Date.now() < limite) {
    try {
      const respuesta = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (respuesta.ok && (await validar(respuesta))) return;
    } catch {
      /* El servicio todavía puede estar arrancando. */
    }
    await pausa(500);
  }
  throw new Error(`El servicio no quedó listo: ${url}. Revisa los mensajes anteriores.`);
}

async function puertoLibre(puerto) {
  await new Promise((resolve, reject) => {
    const servidor = net.createServer();
    servidor.once('error', () =>
      reject(
        new Error(`Puerto ${puerto} ocupado. Cierra la ejecución anterior antes de iniciar todo.`),
      ),
    );
    servidor.listen(puerto, '0.0.0.0', () => servidor.close(resolve));
  });
}

// Revisa configuración y base de datos; después inicia ML, API y panel en ese orden.
async function iniciar() {
  const puertos = ['PORT', 'API_PORT', 'ML_PORT'].map((nombre, indice) => {
    const valor = Number(process.env[nombre] || [3000, 5051, 8000][indice]);
    if (!Number.isInteger(valor) || valor < 1 || valor > 65535)
      throw new Error(`Puerto inválido en ${nombre}.`);
    return valor;
  });
  if (new Set(puertos).size !== 3)
    throw new Error('Los tres servicios necesitan puertos diferentes.');
  const [web, api, ml] = puertos;
  const python = path.join(
    __dirname,
    '.venv',
    process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python',
  );
  if (!fs.existsSync(python))
    throw new Error(
      'Falta .venv. Ejecuta python -m venv .venv e instala requirements.txt en ese entorno.',
    );
  if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL en .env.');
  const clave = process.env.Iot__ApiKey || process.env.IOT_API_KEY;
  if (!clave) throw new Error('Configura IOT_API_KEY en .env con la misma API_KEY del ESP32.');
  if (!process.env.JWT_SECRET) throw new Error('Falta JWT_SECRET en .env.');
  const registroMl = prepararRegistro();
  console.log(`Registro ML listo: ${registroMl.activos} modelos activos.`);
  await Promise.all(puertos.map(puertoLibre));
  if (process.env.PG_LOCAL_DATA && process.env.PG_LOCAL_CTL) {
    const db = new URL(process.env.DATABASE_URL);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(db.hostname))
      throw new Error('El arranque PostgreSQL local requiere DATABASE_URL local.');
    const estado = ejecutar('comprobación de PostgreSQL local', process.env.PG_LOCAL_CTL,
      ['status', '-D', process.env.PG_LOCAL_DATA], process.env, false);
    const [codigoEstado] = await once(estado, 'exit');
    if (codigoEstado !== 0) {
      const pg = ejecutar('PostgreSQL local', process.env.PG_LOCAL_CTL,
        ['start', '-D', process.env.PG_LOCAL_DATA, '-l', path.join(process.env.PG_LOCAL_DATA, 'inicio.log'), '-w'], process.env, false);
      const [codigoPg] = await once(pg, 'exit');
      if (codigoPg !== 0) throw new Error('No se pudo iniciar PostgreSQL local.');
    }
  }
  const flags = new Set(process.argv.slice(2));
  const sinSimuladores = flags.has('--sin-simuladores');
  const sinDemostracion = flags.has('--sin-demostracion') || flags.has('--sin-bme');
  const idConfigurado = process.env.SIMULADOR_BME_SENSOR_ID;
  const contaminantesActivo = !sinSimuladores && !flags.has('--sin-simulador') &&
    process.env.SIMULADOR_HABILITADO !== 'false';
  for (let intento = 1; intento <= 3; intento++) {
    const cliente = new Client({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 10000,
    });
    try {
      await cliente.connect();
      await cliente.query('SELECT 1');
      break;
    } catch (error) {
      const codigo = error.code;
      const temporal =
        [
          'ECONNREFUSED',
          'ECONNRESET',
          'ETIMEDOUT',
          'EAI_AGAIN',
          'ENETUNREACH',
          'EHOSTUNREACH',
          '57P03',
          '53300',
        ].includes(codigo) || /timeout|timed out|connection terminated/i.test(error.message || '');
      if (!temporal || intento === 3) {
        const detalle =
          codigo === '28P01' || codigo === '28000'
            ? 'PostgreSQL rechazó las credenciales. Revisa el usuario y la contraseña de DATABASE_URL.'
            : codigo === '3D000'
              ? 'La base indicada en DATABASE_URL no existe.'
              : 'No se pudo conectar a PostgreSQL en la nube. Comprueba Internet, el acceso al servidor y DATABASE_URL.';
        throw new Error(
          `${detalle} (Código: ${codigo || (temporal ? 'TIMEOUT' : 'DESCONOCIDO')}).`,
        );
      }
      console.warn(`PostgreSQL aún no está disponible. Reintentando (${intento}/3)...`);
    } finally {
      await cliente.end().catch(() => {});
    }
    await pausa(2000);
  }

  const esquema = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });
  let catalogo;
  try {
    await esquema.connect();
    await esquema.query('SELECT admin_principal, administrador_desde FROM usuario LIMIT 0');
    ({ rows: catalogo } = await esquema.query(`SELECT s.id, s.nodo_id, s.codigo,
      (s.activo AND s.origen='simulado' AND upper(trim(s.modelo))='BME680'
       AND n.intervalo_muestreo_s=60 AND
       (SELECT count(DISTINCT v.codigo) FROM sensor_variable sv JOIN variable v ON v.id=sv.variable_id
        WHERE sv.sensor_id=s.id AND v.codigo IN ('TEMP','HUM','PRES','GAS'))=4) AS bme_valido
      FROM sensor s JOIN nodo n ON n.id=s.nodo_id
      WHERE s.codigo IN ('SENS-SIM','BME680-SIM-LOCAL','BME680-SUR')
      OR s.id::text=$1 OR s.id::text=$2`, [idConfigurado || '', process.env.SIMULADOR_SENSOR_ID || '']));
  } finally {
    await esquema.end();
  }

  const centro = catalogo.find(s => String(s.id) === process.env.SIMULADOR_SENSOR_ID) ||
    catalogo.find(s => s.codigo === 'SENS-SIM');
  const sur = catalogo.find(s => s.codigo === 'BME680-SUR');
  const demostracion = catalogo.find(s => s.codigo === 'BME680-SIM-LOCAL') ||
    catalogo.find(s => String(s.id) === idConfigurado && s.id !== sur?.id);
  const bmeActivos = sinSimuladores ? [] : [
    sur,
    !sinDemostracion && process.env.SIMULADOR_BME_HABILITADO !== 'false' ? demostracion : null,
  ].filter(Boolean);
  const omitidos = [
    !contaminantesActivo ? centro?.id : null,
    ...[sur, demostracion].filter(s => s && !bmeActivos.includes(s)).map(s => s.id),
  ].filter(Boolean);

  for (const { id: sensorBme, nodo_id: nodoBme, bme_valido } of bmeActivos) {
    if (!bme_valido) throw new Error(`Configuración BME680 incompleta para el sensor ${sensorBme}.`);
    const directorio = process.env.ML_REGISTRO_DIR || path.join(__dirname, 'ml_engine/registro_modelos_demo');
    const claveBme = `nodo_${nodoBme}/sensor_${sensorBme}/bme680/anomalias/TEMP`;
    const leerDetectorBme = () => {
      try {
        const reg = JSON.parse(fs.readFileSync(path.join(directorio, 'registro.json'), 'utf8'));
        const ver = reg.activos?.[claveBme];
        const mod = reg.modelos?.[ver];
        return mod?.artefacto && fs.existsSync(path.join(directorio, mod.artefacto)) ? mod : null;
      } catch {
        return null;
      }
    };
    if (!leerDetectorBme()) {
      const prep = ejecutar(
        'preparación del detector ML BME680',
        python,
        ['-u', 'ml_engine/preparar_bme_demo.py', '--nodo-id', String(nodoBme), '--sensor-id', String(sensorBme), '--registro', directorio],
        process.env,
        false,
        false,
      );
      const [codigoPrep] = await once(prep, 'exit');
      if (codigoPrep !== 0 || !leerDetectorBme())
        throw new Error('Falta un detector activo con su archivo para este nodo y sensor BME.');
    }
  }

  const entorno = {
    ...process.env,
    PORT: String(web),
    SCCA_SIMULADORES_OMITIDOS: omitidos.join(','),
    ASPNETCORE_ENVIRONMENT: 'Development',
    SIMULADOR_API_URL: `http://127.0.0.1:${api}/api/lecturas`,
    Iot__ApiKey: clave,
    IOT_API_KEY: clave,
    Ml__BaseUrl: `http://127.0.0.1:${ml}/`,
  };
  const salida = path.join(__dirname, `backend/Scca.Api/bin/iniciador-${api}`);
  const compilacion = ejecutar(
    'compilación de la API',
    'dotnet',
    ['build', 'backend/Scca.Api/Scca.Api.csproj', '-o', salida, '--nologo'],
    entorno,
    false,
  );
  const [codigo] = await once(compilacion, 'exit');
  if (codigo !== 0) throw new Error('Falló la compilación de la API.');
  ejecutar(
    'Python/ML',
    python,
    [
      '-m',
      'uvicorn',
      'inferencia:app',
      '--app-dir',
      'ml_engine',
      '--host',
      '127.0.0.1',
      '--port',
      String(ml),
    ],
    entorno,
    true,
    false,
  );
  ejecutar(
    'API',
    'dotnet',
    [path.join(salida, 'Scca.Api.dll'), '--urls', `http://0.0.0.0:${api}`],
    entorno,
  );
  await esperar(
    `http://127.0.0.1:${api}/api/estado`,
    async (r) => (await r.json()).postgresql === 'conectado',
  );
  ejecutar('página web', process.execPath, ['server.js'], entorno);
  await esperar(`http://127.0.0.1:${web}/`, async (r) =>
    (await r.text()).toLowerCase().includes('<html'),
  );
  const url = process.env.HTTPS_CERT_FILE
    ? `https://localhost:${process.env.HTTPS_PORT || 3443}/`
    : `http://localhost:${web}/`;
  console.log(
    `SCCA listo: ${url}\nSwagger: http://localhost:${api}/swagger\nMantén esta ventana abierta. Ctrl+C detiene los servicios iniciados aquí.`,
  );
  // El proveedor de demostración no determina la disponibilidad del sistema.
  // Su bucle maneja fallos y reintenta; no se exige una inserción para abrir la web.
  if (contaminantesActivo || bmeActivos.length) {
    try {
      await esperar(`http://127.0.0.1:${ml}/openapi.json`, async r => !!(await r.json()).paths);
    } catch {
      if (bmeActivos.length) throw new Error('ML no quedó disponible; se detiene el ensayo BME para evitar enviar muestras sin evaluación.');
      console.warn('ML todavía no está disponible; el simulador esperará al próximo arranque para evitar enviar sin evaluación.');
      return;
    }
    if (contaminantesActivo)
      ejecutar('simulador continuo', python, ['-u', 'python/simulador.py'], entorno, true, false);
    for (const { id: sensorBme, codigo } of bmeActivos)
      ejecutar(codigo, python,
        ['-u', 'python/simulador_bme680.py', '--sensor-id', String(sensorBme), '--api', `http://127.0.0.1:${api}`, '--intervalo-s', '60', '--espera-real-s', '0', '--anomalias-por-hora', '0'],
        entorno, true, false);
  }
  if (!process.argv.includes('--sin-navegador')) {
    const comando =
      process.platform === 'win32'
        ? 'explorer.exe'
        : process.platform === 'darwin'
          ? 'open'
          : 'xdg-open';
    spawn(comando, [url], { windowsHide: true, stdio: 'ignore' }).on('error', () =>
      console.log(`Abre ${url} en tu navegador.`),
    );
  }
}

process.on('SIGINT', () => detener());
process.on('SIGTERM', () => detener());
iniciar().catch((error) => {
  console.error(error.message);
  detener(1);
});
