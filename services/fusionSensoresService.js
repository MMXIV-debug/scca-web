// Solo se fusionan temperatura y humedad de los perfiles físicos DHT11 y BME680.
const fisico = (r) =>
  ['real', 'simulado'].includes(r.origen) &&
  ['DHT11', 'BME680'].includes(r.modelo?.trim().toUpperCase()) &&
  ['TEMP', 'HUM'].includes(r.codigo);

function combinar(filas, { actual = false, ahora = Date.now() } = {}) {
  // Separa las fuentes por sitio, variable y hora; las demás mediciones se conservan.
  const grupos = new Map(),
    otras = [];
  for (const r of filas) {
    if (!fisico(r)) {
      otras.push(r);
      continue;
    }
    const key = `${r.sitio_id}/${r.codigo}/${actual ? '' : new Date(r.hora).toISOString()}`;
    if (!grupos.has(key)) grupos.set(key, []);
    grupos.get(key).push(r);
  }
  for (const fuentes of grupos.values()) {
    const base = fuentes[0];
    const candidatas = fuentes
      .filter((r) => {
        const fecha = new Date(r.ultima_fecha).getTime();
        const vigente =
          (!actual && r.hora_cerrada !== false) ||
          (Number.isFinite(fecha) &&
            fecha <= ahora &&
            ahora - fecha <= Math.max(1800, 3 * Number(r.intervalo || 60)) * 1000);
        return (
          r.sitio_id != null &&
          r.valor != null &&
          Number.isFinite(Number(r.valor)) &&
          r.unidad === (r.codigo === 'TEMP' ? '°C' : '%') &&
          (r.codigo === 'HUM'
            ? Number(r.valor) >= 0 && Number(r.valor) <= 100
            : Number(r.valor) >= (r.modelo.trim().toUpperCase() === 'DHT11' ? 0 : -40) &&
              Number(r.valor) <= (r.modelo.trim().toUpperCase() === 'DHT11' ? 50 : 85)) &&
          r.ml_utilizable === true &&
          vigente &&
          (actual || Number(r.cobertura) > 0)
        );
      })
      .sort(
        (a, b) =>
          Number(b.cobertura || 1) - Number(a.cobertura || 1) ||
          new Date(b.ultima_fecha) - new Date(a.ultima_fecha) ||
          a.sensor_id - b.sensor_id,
      );
    // Una fuente del mismo perfil puede compartir nodo con la mejor del otro perfil.
    // Buscar primero un par completo entre nodos, antes de activar el respaldo.
    const reales = candidatas.filter((r) => r.origen === 'real');
    const disponibles = reales.length ? reales : candidatas;
    let elegidas = disponibles.slice(0, 1);
    for (const primera of disponibles) {
      const segunda = disponibles.find(
        (r) =>
          r.nodo_id !== primera.nodo_id &&
          r.modelo.trim().toUpperCase() !== primera.modelo.trim().toUpperCase(),
      );
      if (segunda) {
        elegidas = [primera, segunda];
        break;
      }
    }
    // En tiempo real las fuentes pesan igual; en las series horarias pesa su cobertura.
    const pesos = elegidas.map((r) => (actual ? 1 : Math.min(1, Number(r.cobertura))));
    const total = pesos.reduce((a, b) => a + b, 0);
    const valor = total
      ? elegidas.reduce((s, r, i) => s + (Number(r.valor) * pesos[i]) / total, 0)
      : null;
    const componentes = elegidas.map((r, i) => ({
      sensor_id: r.sensor_id,
      nodo_id: r.nodo_id,
      modelo: r.modelo,
      origen: r.origen,
      porcentaje: Math.round((pesos[i] / total) * 10000) / 100,
      valor: Number(r.valor),
      fecha: r.ultima_fecha,
    }));
    otras.push({
      sitio_id: base.sitio_id,
      sensor_id: `fusion:${base.sitio_id}`,
      nodo_id: null,
      codigo: base.codigo,
      parametro: base.codigo === 'TEMP' ? 'Temperatura' : 'Humedad relativa',
      unidad: base.unidad,
      origen: elegidas.length && elegidas.every((r) => r.origen === 'simulado') ? 'simulado' : 'real',
      modelo: 'DHT11/BME680',
      fusion: true,
      hora: base.hora,
      hora_cerrada: base.hora_cerrada,
      valor: valor == null ? null : Math.round(valor * 100) / 100,
      ultima_medicion: valor == null ? null : Math.round(valor * 100) / 100,
      ultima_fecha: elegidas.length
        ? new Date(Math.max(...elegidas.map((r) => +new Date(r.ultima_fecha)))).toISOString()
        : null,
      cobertura: total
        ? elegidas.reduce((s, r, i) => s + (Number(r.cobertura ?? 1) * pesos[i]) / total, 0)
        : 0,
      parcial: !elegidas.length || elegidas.some((r) => r.parcial),
      componentes,
      estado_fusion:
        elegidas.length === 2
          ? 'ponderada'
          : elegidas.length === 1
            ? 'respaldo'
            : 'sin_datos_validos',
      calibracion_fisica_validada: false,
    });
  }
  return otras;
}

// Recupera la última lectura vigente y aceptada de cada fuente para la tabla actual.
async function mediciones(pool) {
  const { rows } = await pool.query(`
    SELECT s.id AS sensor_id,s.nodo_id,n.sitio_id,s.origen,upper(trim(s.modelo)) AS modelo,
      v.codigo,u.simbolo AS unidad,n.intervalo_muestreo_s AS intervalo,
      l.valor::float AS valor,l.medido_en AS ultima_fecha,true AS ml_utilizable
    FROM sensor s JOIN nodo n ON n.id=s.nodo_id
    JOIN sensor_variable sv ON sv.sensor_id=s.id JOIN variable v ON v.id=sv.variable_id
    JOIN unidad u ON u.id=v.unidad_id
    JOIN LATERAL (SELECT lo.valor,lo.medido_en FROM lectura_original lo
      JOIN evaluacion_muestra em ON em.sensor_id=lo.sensor_id AND em.id_muestra=lo.id_muestra
      WHERE lo.sensor_id=s.id AND lo.variable_id=v.id AND lo.calidad='valida'
        AND lo.medido_en BETWEEN now() - interval '30 minutes' AND now()
        AND em.estado='evaluado_demo' AND em.es_anomalia=false AND em.modelo_version IS NOT NULL
        AND em.nodo_id=s.nodo_id AND em.perfil=lower(trim(s.modelo))
      ORDER BY lo.medido_en DESC,lo.id DESC LIMIT 1) l ON true
    WHERE s.activo AND n.estado='activo' AND s.origen IN ('real','simulado')
      AND upper(trim(s.modelo)) IN ('DHT11','BME680')
      AND v.codigo IN ('TEMP','HUM')`);
  return combinar(rows, { actual: true }).filter(r => r.ultima_medicion != null);
}

module.exports = { combinar, mediciones, fisico };
