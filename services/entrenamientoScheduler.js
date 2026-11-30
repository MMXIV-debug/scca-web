const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

// America/La_Paz, UTC-4: lunes a las 10:00 = 14:00 UTC.
function semanaVigente(fecha = new Date()) {
  const local = new Date(+fecha - 4 * 3600000),
    dias = (local.getUTCDay() + 6) % 7;
  let lunes = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - dias, 14);
  if (lunes > +fecha) lunes -= 7 * 86400000;
  return lunes;
}
// El entrenamiento se programa solo cuando está habilitado en la configuración.
function iniciarEntrenamientoAutomatico() {
  if (process.env.ML_ENTRENAMIENTO_AUTO !== 'true') return;
  const root = path.resolve(__dirname, '..'),
    registro = path.resolve(
      process.env.ML_REGISTRO_DIR || path.join(root, 'ml_engine/registro_modelos_demo'),
    );
  const ciclos = path.join(registro, 'ciclos');
  let ocupado = false,
    ultimoIntento = 0;
  function revisar() {
    // Evita solapar entrenamientos y deja una hora entre intentos.
    if (ocupado || Date.now() - ultimoIntento < 3600000) return;
    try {
      // Un .lock reciente indica un ciclo en curso; uno antiguo puede ser de un cierre abrupto
      // y Python lo recupera solo si su proceso propietario ya no existe.
      const bloqueo = path.join(ciclos, '.lock');
      if (fs.existsSync(bloqueo) && Date.now() - fs.statSync(bloqueo).mtimeMs < 900000) return;
      const limite =
        process.env.ML_ARRANQUE_DEMO === 'true' ? Date.now() - 3600000 : semanaVigente();
      if (
        fs.existsSync(ciclos) &&
        fs
          .readdirSync(ciclos)
          .filter((n) => n.endsWith('.json'))
          .some((n) => {
            const r = JSON.parse(fs.readFileSync(path.join(ciclos, n), 'utf8'));
            return new Date(r.inicio) >= limite && r.estado === 'completado';
          })
      )
        return;
      ocupado = true;
      ultimoIntento = Date.now();
      // El ciclo se ejecuta en Python; Node solo coordina su inicio y su finalización.
      const child = spawn(
        path.join(
          root,
          '.venv',
          process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python',
        ),
        ['-u', path.join(root, 'ml_engine/ciclo_automatico.py')],
        { cwd: root, env: process.env, windowsHide: true, stdio: 'ignore' },
      );
      child.on('error', () => {
        ocupado = false;
        console.error('No se pudo iniciar la evaluación semanal. Se reintentará.');
      });
      child.on('exit', () => {
        ocupado = false;
      });
    } catch {
      ocupado = false;
      console.error('No se pudo revisar el historial semanal de ML.');
    }
  }
  const timer = setInterval(revisar, 300000);
  timer.unref();
  revisar();
  return timer;
}
module.exports = { semanaVigente, iniciarEntrenamientoAutomatico };
