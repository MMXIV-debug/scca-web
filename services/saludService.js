// El monitor externo comprueba procesos y base de datos, sin exponer credenciales.
function crearSalud(pool, solicitar = fetch) {
  return async (_req, res) => {
    const comprobarHttp = async url => (await solicitar(url, { signal: AbortSignal.timeout(3000) })).ok;
    const resultados = await Promise.allSettled([
      pool.query({ text: 'SELECT 1', query_timeout: 3000 }),
      comprobarHttp(process.env.SALUD_API_URL || `http://127.0.0.1:${process.env.API_PORT || 5051}/api/estado`),
      comprobarHttp(process.env.SALUD_ML_URL || `http://127.0.0.1:${process.env.ML_PORT || 8000}/openapi.json`),
    ]);
    const componentes = Object.fromEntries(['postgresql', 'api', 'ml'].map((k, i) =>
      [k, resultados[i].status === 'fulfilled' && resultados[i].value !== false]));
    const disponible = Object.values(componentes).every(Boolean);
    res.set('Cache-Control', 'no-store').status(disponible ? 200 : 503)
      .json({ estado: disponible ? 'disponible' : 'degradado', componentes });
  };
}
module.exports = { crearSalud };
