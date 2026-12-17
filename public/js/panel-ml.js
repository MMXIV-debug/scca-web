document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-panel-ml]').forEach(inicializarPanelMl);
});

async function inicializarPanelMl(root) {
  const $ = (id) => document.getElementById(root.id + '-' + id),
    token = localStorage.getItem('token');
  const tab = root.dataset.panelMl;
  let cursor = '0',
    next = '0',
    sensores = [],
    pagina = [],
    ultimaCarga = 0;
  const configuracion = {
    politicas: {
      titulo: 'Políticas',
      descripcion:
        'Cada cambio crea una versión inmutable y conserva el motivo, la referencia, los rangos y el administrador. Los modelos conservan la política con la que fueron evaluados.',
      columnas: [
        'version',
        'referencia_nombre',
        'completitud_min_pct',
        'colocacion_dias',
        'pares_minimos',
        'test_pct',
        'mejora_rmse_min_pct',
        'sin_datos_seg',
        'vigente_desde',
        'vigente_hasta',
        'rangos_variables',
        'configuracion',
      ],
    },
    modelos: {
      titulo: 'Machine Learning',
      descripcion:
        'Estos son los modelos que se están usando. Los intentos anteriores se conservan en el historial. Son de demostración y no acreditan calibración física ni precisión validada de fallos.',
      columnas: [
        'sensor',
        'proposito',
        'variable',
        'horizonte_h',
        'estado',
        'razones',
        'algoritmo',
        'detalles',
      ],
    },
    reportes: {
      titulo: 'Reportes ML',
      descripcion:
        'Consultá resultados horarios de pronóstico y calibración o evaluaciones por muestra del detector. El CSV exporta el tipo de reporte seleccionado, hasta 10000 registros.',
      columnas: [
        'id',
        'sensor_id',
        'perfil',
        'version',
        'proposito',
        'horizonte_h',
        'periodo_inicio',
        'periodo_fin',
        'resultado',
      ],
    },
  };
  const cfg = configuracion[tab];
  const tipoReporte = $('tipo');
  const esReporteMuestras = () => tipoReporte?.value === 'muestras';
  const columnas = () => esReporteMuestras()
    ? ['id_muestra', 'sensor_id', 'perfil', 'origen', 'medido_en', 'estado', 'es_anomalia', 'modelo_version']
    : cfg.columnas;
  if (!cfg) {
    $('mensaje').textContent = 'Sección inválida.';
    return;
  }
  async function api(ruta, body) {
    const r = await fetch(ruta, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const d = await r.json();
    if (!r.ok) throw Error(d.error || 'No se pudo completar la operación.');
    return d;
  }
  const local = (d) => new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const texto = (v) => (v == null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  function campo(form, label, tipo = 'number', valor = '', ayuda = '') {
    if (tipo === 'checkbox') {
      const box = document.createElement('label');
      box.className = 'form-check-ayuda';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'form-check-input';
      const textoBox = document.createElement('span');
      const titulo = document.createElement('span');
      titulo.className = 'form-etiqueta';
      titulo.textContent = label;
      textoBox.append(titulo);
      if (ayuda) {
        const hint = document.createElement('small');
        hint.className = 'form-ayuda mb-0';
        hint.textContent = ayuda;
        textoBox.append(hint);
      }
      box.append(input, textoBox);
      form.append(box);
      return input;
    }
    const wrapper = document.createElement('div');
    wrapper.className = 'form-campo';
    const lbl = document.createElement('label');
    lbl.className = 'form-etiqueta';
    lbl.textContent = label;
    wrapper.append(lbl);
    if (ayuda) {
      const hint = document.createElement('small');
      hint.className = 'form-ayuda';
      hint.textContent = ayuda;
      wrapper.append(hint);
    }
    const input = document.createElement(
      tipo === 'select' ? 'select' : tipo === 'textarea' ? 'textarea' : 'input',
    );
    if (!['select', 'textarea'].includes(tipo)) input.type = tipo;
    input.className = tipo === 'select' ? 'form-select form-select-sm' : 'form-control form-control-sm';
    input.value = valor;
    wrapper.append(input);
    form.append(wrapper);
    return input;
  }
  function seccionForm(form, titulo, subtitulo = '') {
    const h = document.createElement('div');
    h.className = 'form-seccion-titulo';
    h.textContent = titulo;
    form.append(h);
    if (subtitulo) {
      const p = document.createElement('p');
      p.className = 'form-ayuda mb-2';
      p.textContent = subtitulo;
      form.append(p);
    }
  }
  const modalRevEl = document.getElementById('modal-revertir-modelo');
  const formRev = document.getElementById('form-revertir-modelo');
  const resumenRev = document.getElementById('modal-revertir-resumen');
  const motRev = document.getElementById('revertir-motivo');
  const errRev = document.getElementById('modal-revertir-error');
  const btnRevConfirm = document.getElementById('btn-confirmar-revertir');
  let reversionActual = null;
  if (tab === 'modelos' && formRev && modalRevEl && !formRev.dataset.vinculado) {
    formRev.dataset.vinculado = '1';
    formRev.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!reversionActual) return;
      const motivo = motRev.value.trim();
      if (motivo.length < 10) {
        errRev.textContent = 'Escribí al menos 10 caracteres explicando el motivo.';
        errRev.classList.remove('d-none');
        return;
      }
      errRev.classList.add('d-none');
      btnRevConfirm.disabled = true;
      try {
        await reversionActual.ejecutar(motivo);
        window.bootstrap?.Modal.getOrCreateInstance(modalRevEl).hide();
        reversionActual = null;
      } catch (err) {
        errRev.textContent = err.message;
        errRev.classList.remove('d-none');
      } finally {
        btnRevConfirm.disabled = false;
      }
    });
  }
  function opciones(input, values) {
    input.replaceChildren();
    for (const [v, label] of values) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = label;
      input.append(o);
    }
  }
  function boton(parent, label, fn) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-outline-primary me-2 my-2';
    b.textContent = label;
    b.onclick = async () => {
      b.disabled = true;
      $('mensaje').textContent = '';
      try {
        await fn();
      } catch (e) {
        $('mensaje').textContent = e.message;
      } finally {
        b.disabled = false;
      }
    };
    parent.append(b);
    return b;
  }
  const acciones = document.createElement('div');
  acciones.className = 'mb-3';
  $('descripcion').after(acciones);
  function dibujar(items, filas = $('filas')) {
    filas.replaceChildren();
    const razones = {
      pares_o_periodo_insuficientes: 'Historial o pares insuficientes',
      arranque_sin_validacion_etiquetada: 'Detector de arranque: lectura inusual, sin validación con etiquetas',
      respaldo_persistencia_sin_mejora_demostrada: 'Respaldo: conserva el último valor; sin mejora demostrada',
      muestras_insuficientes_arranque: 'Faltan muestras completas para el arranque',
      sin_datos_nuevos: 'No hay datos nuevos para entrenar; se conserva el modelo activo',
      reentrenamiento_manual_mismas_muestras: 'Reentrenado para demostración con las mismas muestras',
      reentrenamiento_con_historial: 'Entrenado para demostración con lecturas históricas',
      sin_referencia: 'Falta una referencia compatible',
      sin_pares_de_referencia_validos: 'No hay pares de referencia válidos',
      sin_etiquetas_y_politica_especifica_para_anomalias:
        'Faltan etiquetas y criterios de anomalías',
      prueba_final_consumida_se_requiere_periodo_posterior:
        'Este periodo ya se evaluó. Espera datos posteriores para volver a entrenar',
    };
    for (const item of items) {
      const tr = document.createElement('tr');
      for (const col of columnas()) {
        const td = document.createElement('td');
        if (col === 'detalles') {
          const details = document.createElement('details'), summary = document.createElement('summary'), pre = document.createElement('pre');
          summary.textContent = 'Ver detalles';
          pre.textContent = JSON.stringify({ version: item.version, perfil: item.perfil,
            modo_evaluacion: item.modo_evaluacion, tipo_pronostico: item.tipo_pronostico,
            muestras_o_pares: item.pares, metricas: item.metricas, creado_en: item.creado_en }, null, 2);
          details.append(summary, pre);
          td.append(details);
        } else if (tab === 'modelos' && col === 'estado')
          td.textContent = item.activo ? 'En uso' : ({ pendiente: 'Pendiente', apto_demo: 'Apto para demostración', rechazado: 'No aprobado', error: 'Error' }[item.estado] || texto(item.estado));
        else if (tab === 'modelos' && col === 'algoritmo')
          td.textContent = ({ isolation_forest: 'Isolation Forest', random_forest: 'Random Forest', persistencia: 'Último valor (respaldo)', linear_regression: 'Regresión lineal' }[item.algoritmo] || item.algoritmo || 'Sin entrenar');
        else if (tab === 'modelos' && col === 'proposito')
          td.textContent = ({ anomalias: 'Anomalías', calibracion: 'Calibración', pronostico: 'Pronóstico' }[item.proposito] || texto(item.proposito));
        else if (tab === 'modelos' && col === 'horizonte_h')
          td.textContent = item.horizonte_h ? `${item.horizonte_h} h` : '—';
        else if (esReporteMuestras() && col === 'estado')
          td.textContent = ({
            evaluado_demo: 'Evaluada', evaluado_legacy: 'Evaluada',
            dato_invalido: 'Dato inválido', sin_modelo: 'Sin modelo',
            ml_no_disponible: 'ML no disponible', respuesta_invalida: 'Respuesta inválida',
          }[item.estado] || texto(item.estado));
        else if (col === 'es_anomalia')
          td.textContent = item.es_anomalia == null ? '—' : item.es_anomalia ? 'Sí' : 'No';
        else if (col === 'medido_en')
          td.textContent = new Date(item.medido_en).toLocaleString('es-BO', { timeZone: 'America/La_Paz' });
        else if (col === 'razones' && Array.isArray(item[col]))
          td.textContent = item[col].length ? item[col].map((r) => razones[r] || r.replaceAll('_', ' ')).join('; ') : 'Sin observaciones';
        else if (col === 'sensor' && item[col])
          td.textContent = `Nodo ${item[col].nodo_id}, sensor ${item[col].sensor_id}`;
        else if (item[col] && typeof item[col] === 'object') {
          const details = document.createElement('details'),
            summary = document.createElement('summary'),
            pre = document.createElement('pre');
          summary.textContent = 'Ver detalles';
          pre.textContent = JSON.stringify(item[col], null, 2);
          details.append(summary, pre);
          td.append(details);
        } else td.textContent = col === 'activo' ? (item[col] ? 'Sí' : 'No') : texto(item[col]);
        tr.append(td);
      }
      if (tab === 'modelos') {
        const td = document.createElement('td');
        if (item.activo)
          boton(td, 'Revertir', async () => {
            if (modalRevEl && window.bootstrap?.Modal) {
              reversionActual = {
                ejecutar: async (motivo) => {
                  await api('/api/admin/ml/revertir', { clave: item.clave, motivo });
                  await cargar();
                },
              };
              resumenRev.textContent = `Vas a revertir el modelo activo "${item.clave}" (versión ${String(item.version || '').slice(0, 10)}). Se restaurará la versión anterior apta o quedará sin modelo activo.`;
              motRev.value = '';
              errRev.classList.add('d-none');
              window.bootstrap.Modal.getOrCreateInstance(modalRevEl).show();
              setTimeout(() => motRev.focus(), 200);
              return;
            }
            const motivo = prompt(
              'Motivo de reversión (mínimo 10 caracteres). Se restaurará el modelo anterior o quedará sin modelo activo.',
            );
            if (motivo == null) return;
            await api('/api/admin/ml/revertir', { clave: item.clave, motivo });
            await cargar();
          });
        tr.append(td);
      }
      filas.append(tr);
    }
    if (!items.length) {
      const tr = document.createElement('tr'), td = document.createElement('td');
      td.colSpan = columnas().length + (tab === 'modelos' ? 1 : 0);
      td.textContent = tab === 'modelos' ? (filas === $('filas') ? 'Todavía no hay modelos activos.' : 'No hay intentos anteriores.') : 'Sin registros.';
      tr.append(td);
      filas.append(tr);
    }
  }
  let desde, hasta;
  function urlReportes(csv = false) {
    if (!$('sensor').checkValidity()) throw Error('Indica un sensor válido.');
    return (
      '/api/admin/ml/reportes' +
      (csv ? '.csv' : '') +
      '?' +
      new URLSearchParams({
        sensorId: $('sensor').value,
        tipo: tipoReporte.value,
        despuesDe: cursor,
        desde: new Date(desde.value).toISOString(),
        hasta: new Date(hasta.value).toISOString(),
      })
    );
  }
  async function cargar() {
    const solicitud = ++ultimaCarga;
    try {
      const d = await api(tab === 'reportes' ? urlReportes() : '/api/admin/ml/' + tab);
      if (solicitud !== ultimaCarga) return;
      pagina = d.items;
      next = d.siguiente_despues_de || '0';
      if (tab === 'modelos') {
        const activos = d.activos || pagina.filter((m) => m.activo);
        dibujar(activos);
        const historial = pagina.filter((m) => !m.activo);
        dibujar(historial, $('historial-filas'));
        $('historial-resumen').textContent = `Historial de evaluaciones (${historial.length})`;
        mostrarDatosSensores(d.datos_sensores || []);
      } else dibujar(pagina);
      $('siguiente').hidden = tab !== 'reportes' || pagina.length < 100;
      $('exportar').disabled = tab !== 'reportes' || !pagina.length;
      $('mensaje').textContent = pagina.length
        ? `${pagina.length} registros mostrados.`
        : tab === 'reportes' && !esReporteMuestras()
          ? 'Sin resultados horarios en este periodo. Elegí «Evaluaciones por muestra» para consultar el detector.'
          : 'Sin registros en este periodo.';
      if (tab === 'modelos') $('mensaje').textContent = `${(d.activos || pagina.filter((m) => m.activo)).length} modelos en uso. Un intento pendiente no reemplaza al modelo activo.`;
      if (tab === 'politicas') editarPolitica(pagina.find((p) => !p.vigente_hasta), d.referencias || [], d.variables || []);
      if (tab === 'modelos') {
        const anteriores = $('ciclos');
        anteriores.textContent = d.ciclos?.length
          ? JSON.stringify(d.ciclos[0], null, 2)
          : 'Todavía no se ejecutó un ciclo. Evalúa candidatos para conocer si hay datos suficientes.';
      }
    } catch (e) {
      if (solicitud !== ultimaCarga) return;
      pagina = [];
      dibujar([]);
      if (tab === 'modelos') {
        dibujar([], $('historial-filas'));
        $('historial-resumen').textContent = 'Historial de evaluaciones';
        $('datos-sensores').replaceChildren();
      }
      $('exportar').disabled = true;
      $('mensaje').textContent = e.message;
    }
  }
  function mostrarDatosSensores(items) {
    const box = $('datos-sensores');
    box.replaceChildren();
    for (const s of items) {
      const p = document.createElement('p');
      const ultima = s.ultima_lectura ? new Date(s.ultima_lectura).toLocaleString('es-BO', { timeZone: 'America/La_Paz' }) : 'sin lecturas';
      const modelo = s.modelo || 'DHT11';
      p.textContent = `${modelo} · sensor ${s.id}: última lectura válida: ${ultima}. Muestras completas en las últimas 48 horas cerradas: ${s.muestras_completas_48h}. `;
      if (!s.muestras_completas_48h) p.textContent += 'Revisa que el ESP32 esté encendido, conectado a la red y enviando temperatura y humedad a la API. Después, vuelve a evaluar candidatos.';
      else p.textContent += 'El entrenamiento comprobará si alcanzan las muestras exigidas por la política.';
      box.append(p);
    }
  }
  function editarPolitica(p, referencias = [], variablesCatalogo = []) {
    acciones.replaceChildren();
    if (!p) {
      acciones.textContent = 'Falta inicializar la política vigente.';
      return;
    }
    const details = document.createElement('details'),
      summary = document.createElement('summary');
    summary.textContent = 'Crear una nueva versión de política';
    details.append(summary);
    acciones.append(details);
    const form = document.createElement('form');
    form.className = 'border rounded p-3 mt-2';
    details.append(form);
    const guiaPol = document.createElement('p');
    guiaPol.className = 'small text-secondary mb-3';
    guiaPol.textContent = 'Modificá solo los valores que necesites. Al guardar se crea una nueva versión de política sin borrar las anteriores.';
    form.append(guiaPol);

    seccionForm(form, '1. Parámetros generales de calidad y evaluación', 'Definen cuánta información mínima se exige antes de aceptar un modelo ML y cuándo avisar falta de datos.');
    const refSelect = campo(
      form,
      'Fuente de referencia para calibración',
      'select',
      '',
      'Estación o fuente patrón contra la que se comparan las lecturas de los sensores al entrenar modelos.',
    );
    opciones(
      refSelect,
      referencias.length
        ? referencias.map((r) => [String(r.id), `#${r.id} · ${r.nombre}`])
        : [[String(p.referencia_fuente_id), `Referencia #${p.referencia_fuente_id}`]],
    );
    refSelect.value = String(p.referencia_fuente_id);
    const arranque = campo(
      form,
      'Arranque de demostración con historial corto',
      'checkbox',
      '',
      'Activá esta casilla en entorno piloto/demo para entrenar detectores de anomalías sin etiquetas previas y pronóstico de respaldo.',
    );
    arranque.checked = p.configuracion.arranque_demo === true;
    const fields = {};
    for (const [key, label, min, max, ayuda] of [
      ['completitud_min_pct', 'Completitud mínima por hora (%)', 75, 100, 'Porcentaje mínimo de muestras válidas dentro de cada hora para considerarla completa (recomendado: 75 %).'],
      ['colocacion_dias', 'Duración mínima del conjunto (días)', 1, 365, 'Cantidad mínima de días de historial exigidos antes de aprobar un modelo de calibración.'],
      ['pares_minimos', 'Pares mínimos de comparación', 24, 100000, 'Número mínimo de horas coincidentes entre sensor y referencia para validar un modelo.'],
      ['test_pct', 'Porcentaje de prueba temporal final (%)', 10, 40, 'Parte final del historial que se reserva solo para evaluar el modelo (ej. 30 % para prueba, 70 % para entrenamiento).'],
      ['mejora_rmse_min_pct', 'Mejora mínima de error RMSE (%)', 20, 100, 'Porcentaje mínimo que el modelo candidato debe reducir el error frente al dato crudo para ser aprobado.'],
      ['sin_datos_seg', 'Espera mínima sin recepción (segundos)', 60, 300, 'Espera configurada. El umbral efectivo nunca supera 300 segundos (RNF-03).'],
    ]) {
      fields[key] = campo(form, label, 'number', p[key], ayuda);
      fields[key].min = min;
      fields[key].max = max;
      fields[key].required = true;
    }
    const factor = campo(
      form,
      'Margen de recepción (veces el intervalo del sensor)',
      'number',
      p.configuracion.factor_sin_datos || 2,
      'Margen por intervalo (mínimo 2), con un límite efectivo de 300 segundos para detectar falta de datos.',
    );
    factor.min = 2;
    factor.max = 100;
    factor.step = 'any';

    seccionForm(form, '2. Frecuencia esperada por sensor', 'Indicá cada cuántos segundos envía datos cada sensor para calcular correctamente la cobertura horaria.');
    const intervalos = {};
    for (const s of sensores) {
      const input = campo(
        form,
        `Intervalo del sensor #${s.id} · ${s.modelo} (${origenPresentado(s)})`,
        'number',
        p.configuracion.intervalos_sensor?.[s.id] ||
          (s.origen === 'simulado' ? 900 : s.intervalo_muestreo_s),
        'Segundos entre lecturas de este sensor (ej. 60 = cada 1 minuto, 900 = cada 15 minutos).',
      );
      input.min = 1;
      input.max = 3600;
      input.required = true;
      intervalos[s.id] = input;
    }

    seccionForm(form, '3. Umbrales de alertas ambientales', 'Generan una alerta cuando el promedio de horas completas supera el valor configurado. No sustituyen una norma oficial.');
    const reglas = document.createElement('div');
    form.append(reglas);
    const entradas = [];
    function regla(
      r = { perfil: 'contaminantes_simulados', variable: 'PM25', periodo_h: 24, umbral: '' },
    ) {
      const box = document.createElement('fieldset');
      box.className = 'border rounded p-2 mb-2';
      const perfil = campo(box, 'Perfil del sensor', 'select', '', 'Tipo de sensor al que aplica esta regla de alerta.');
      opciones(perfil, [
        ['contaminantes_simulados', 'Contaminantes simulados'],
        ['dht11', 'DHT11'],
        ['bme680', 'BME680'],
      ]);
      perfil.value = r.perfil;
      const variable = campo(box, 'Variable monitoreada', 'select', '', 'Parámetro que se comparará contra el umbral.');
      opciones(
        variable,
        ['PM25', 'PM10', 'PM1', 'CO', 'TEMP', 'HUM', 'PRES', 'GAS'].map((x) => [x, x]),
      );
      variable.value = r.variable;
      const periodo = campo(box, 'Periodo del promedio (horas completas)', 'number', r.periodo_h, 'Ventana de horas usadas para calcular el promedio (ej. 24 para promedio diario).');
      periodo.min = 1;
      periodo.max = 168;
      periodo.required = true;
      const umbral = campo(box, 'Valor umbral de alerta', 'number', r.umbral, 'Si el promedio supera este valor (en la unidad de la variable), se abre una alerta ambiental.');
      umbral.required = true;
      umbral.step = 'any';
      const entrada = { box, perfil, variable, periodo, umbral };
      entradas.push(entrada);
      boton(box, 'Quitar regla', () => {
        entradas.splice(entradas.indexOf(entrada), 1);
        box.remove();
      });
      reglas.append(box);
    }
    for (const r of p.configuracion.alertas_ambientales || []) regla(r);
    boton(form, 'Añadir umbral ambiental', () => regla());

    seccionForm(form, '4. Alertas predictivas (opcional)', 'Si completás un valor, se avisará cuando el pronóstico de PM2.5 a ese plazo lo supere. Dejalo vacío para desactivarlo.');
    const predictivas = {};
    for (const h of [1, 3, 6]) {
      const v = p.configuracion.alertas_predictivas?.find((r) => r.horizonte_h === h)?.umbral ?? '';
      predictivas[h] = campo(
        form,
        `Umbral de PM2.5 pronosticado a ${h} h (µg/m³)`,
        'number',
        v,
        `Valor en µg/m³ para alertar si la proyección a ${h} hora${h > 1 ? 's' : ''} lo supera (vacío = desactivado).`,
      );
      predictivas[h].min = 0;
      predictivas[h].step = 'any';
    }

    seccionForm(form, '5. Criterios del detector de anomalías', 'Controlan cuándo se aprueba un detector de anomalías. En modo arranque solo se exige el mínimo de muestras.');
    const aInputs = {},
      aValores = {
        muestras_entrenamiento: 200,
        dias_minimos: 7,
        normales_prueba: 50,
        fallos_prueba: 20,
        precision_minima: 0.9,
        recall_minimo: 0.9,
        fpr_maxima: 0.05,
        ...p.configuracion.anomalias,
      };
    for (const [k, label, pct, ayuda] of [
      ['muestras_entrenamiento', 'Muestras distintas para entrenar el detector', false, 'Cantidad mínima de lecturas completas necesarias para ajustar el detector.'],
      ['dias_minimos', 'Días mínimos de historial', false, 'Días cubiertos requeridos fuera del modo arranque.'],
      ['normales_prueba', 'Lecturas normales revisadas para prueba', false, 'Cantidad mínima de casos normales etiquetados por un humano para validar.'],
      ['fallos_prueba', 'Fallos confirmados para prueba', false, 'Cantidad mínima de fallos reales etiquetados para comprobar detección.'],
      ['precision_minima', 'Precisión mínima de fallos (%)', true, 'Porcentaje mínimo de aciertos entre las alertas que el detector marca como fallo.'],
      ['recall_minimo', 'Detección mínima de fallos / Recall (%)', true, 'Porcentaje mínimo de fallos reales que el detector debe lograr detectar.'],
      ['fpr_maxima', 'Falsos positivos máximos (%)', true, 'Porcentaje máximo permitido de lecturas normales enviadas por error a cuarentena (ej. 5 %).'],
    ]) {
      const input = campo(form, label, 'number', aValores[k] * (pct ? 100 : 1), ayuda);
      input.required = true;
      input.step = 'any';
      aInputs[k] = { input, pct };
    }

    seccionForm(form, '6. Rangos válidos por variable', 'Cualquier lectura por debajo del mínimo o por encima del máximo se retiene automáticamente en cuarentena.');
    const rangosPrevios = new Map((p.rangos_variables || []).map((r) => [r.codigo, r]));
    const rangosInputs = [];
    const listaVars = variablesCatalogo.length
      ? variablesCatalogo
      : (p.rangos_variables || []).map((r) => ({ id: r.variable_id, codigo: r.codigo, nombre: r.nombre, unidad: r.unidad }));
    for (const v of listaVars) {
      const actual = rangosPrevios.get(v.codigo);
      const fs = document.createElement('fieldset');
      fs.className = 'border rounded p-2 mb-2 d-flex flex-wrap gap-3 align-items-end';
      const leg = document.createElement('legend');
      leg.className = 'float-none w-auto px-1 small fw-bold mb-0';
      leg.textContent = `${v.codigo} (${v.unidad})`;
      fs.append(leg);
      const minIn = campo(fs, 'Mínimo aceptado', 'number', actual ? actual.rango_min : '', 'Menor valor físico válido.');
      minIn.step = 'any';
      const maxIn = campo(fs, 'Máximo aceptado', 'number', actual ? actual.rango_max : '', 'Mayor valor físico válido.');
      maxIn.step = 'any';
      const umbIn = campo(fs, 'Umbral de alerta (opcional)', 'number', actual?.umbral_alerta ?? '', 'Valor de referencia para aviso.');
      umbIn.step = 'any';
      form.append(fs);
      rangosInputs.push({ variable_id: v.id, codigo: v.codigo, minIn, maxIn, umbIn });
    }

    seccionForm(form, '7. Confirmación del cambio', 'Todo cambio de política queda versionado y auditado con tu usuario.');
    const motivo = campo(
      form,
      'Motivo del cambio',
      'textarea',
      '',
      'Explicá brevemente por qué creás esta nueva versión de política (mínimo 10 caracteres).',
    );
    motivo.minLength = 10;
    motivo.maxLength = 1000;
    motivo.required = true;
    motivo.placeholder = 'Ej: Ajuste de umbrales de PM2.5 y actualización de intervalos del sensor BME680.';
    const guardar = document.createElement('button');
    guardar.className = 'btn btn-primary';
    guardar.textContent = 'Guardar nueva versión';
    form.append(guardar);
    form.onsubmit = async (e) => {
      e.preventDefault();
      guardar.disabled = true;
      try {
        const rangosPayload = rangosInputs
          .filter((r) => r.minIn.value !== '' && r.maxIn.value !== '')
          .map((r) => ({
            variable_id: r.variable_id,
            codigo: r.codigo,
            rango_min: Number(r.minIn.value),
            rango_max: Number(r.maxIn.value),
            umbral_alerta: r.umbIn.value !== '' ? Number(r.umbIn.value) : null,
          }));
        await api('/api/admin/ml/politicas', {
          version_anterior: p.version,
          referencia_fuente_id: Number(refSelect.value),
          rangos_variables: rangosPayload,
          motivo: motivo.value,
          ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, Number(v.value)])),
          configuracion: {
            arranque_demo: arranque.checked,
            factor_sin_datos: Number(factor.value),
            intervalos_sensor: Object.fromEntries(
              Object.entries(intervalos).map(([k, v]) => [k, Number(v.value)]),
            ),
            alertas_ambientales: entradas.map((r) => ({
              perfil: r.perfil.value,
              variable: r.variable.value,
              periodo_h: Number(r.periodo.value),
              umbral: Number(r.umbral.value),
            })),
            alertas_predictivas: Object.entries(predictivas)
              .filter(([, v]) => v.value !== '')
              .map(([h, v]) => ({ horizonte_h: Number(h), umbral: Number(v.value) })),
            anomalias: Object.fromEntries(
              Object.entries(aInputs).map(([k, v]) => [
                k,
                Number(v.input.value) / (v.pct ? 100 : 1),
              ]),
            ),
          },
        });
        await cargar();
      } catch (err) {
        $('mensaje').textContent = err.message;
      } finally {
        guardar.disabled = false;
      }
    };
  }
  function controlesModelos() {
    boton(acciones, 'Evaluar candidatos', async () => {
      await api('/api/admin/ml/entrenar', {});
      $('mensaje').textContent =
        'Evaluación iniciada. Los modelos activos se conservan si el candidato no es apto.';
      const t = setInterval(async () => {
        try {
          const o = await api('/api/admin/ml/operacion');
          if (o.entrenamiento?.estado !== 'ejecutando') {
            clearInterval(t);
            await cargar();
            $('mensaje').textContent =
              'Ciclo ' +
              (o.entrenamiento?.estado || 'finalizado') +
              '. Consulta los motivos de los candidatos.';
          }
        } catch (e) {
          clearInterval(t);
          $('mensaje').textContent = e.message;
        }
      }, 3000);
    });
    boton(acciones, 'Calcular última hora', async () => {
      const r = await api('/api/admin/ml/procesar', {});
      salida.textContent = JSON.stringify(r, null, 2);
    });
    boton(acciones, 'Comprobar umbrales', async () => {
      salida.textContent = JSON.stringify(
        await api('/api/admin/ml/comprobar-alertas', {}),
        null,
        2,
      );
    });
    const form = document.createElement('form');
    form.className = 'border rounded p-3 mt-2';
    acciones.append(form);
    const hEval = document.createElement('div');
    hEval.className = 'fw-semibold small mb-1';
    hEval.textContent = 'Probar un modelo ML sobre una hora puntual';
    const pEval = document.createElement('p');
    pEval.className = 'form-ayuda mb-3';
    pEval.textContent = 'Elegí el sensor, qué tipo de análisis querés correr y la fecha/hora cerrada a evaluar.';
    form.append(hEval, pEval);
    const sensor = campo(form, 'Sensor a evaluar', 'select', '', 'Seleccioná el sensor activo cuyas lecturas querés pasar por el modelo.');
    opciones(
      sensor,
      sensores.filter((s) => s.activo).map((s) => [s.id, `${s.id} · ${s.modelo} · ${origenPresentado(s)}`]),
    );
    const proposito = campo(form, 'Tipo de análisis (propósito)', 'select', '', 'Calibración ajusta valores, Pronóstico estima PM2.5 a futuro y Anomalías revisa el estado del detector.');
    opciones(proposito, [
      ['calibracion', 'Calibración de demostración'],
      ['pronostico', 'Pronóstico PM2.5'],
      ['anomalias', 'Estado de anomalías por perfil'],
    ]);
    const variable = campo(form, 'Variable', 'select', '', 'Parámetro medido por ese sensor (se actualiza automáticamente según el propósito).'),
      horizonte = campo(form, 'Horizonte de pronóstico', 'select', '', 'Solo aplica a Pronóstico (1, 3 o 6 horas hacia adelante).');
    const fecha = campo(
      form,
      'Hora a evaluar (hora local)',
      'datetime-local',
      local(new Date(Math.floor(Date.now() / 3600000) * 3600000 - 3600000)),
      'Debe ser una hora completa ya cerrada (por defecto se sugiere la última hora terminada).',
    );
    fecha.required = true;
    const guardar = campo(
      form,
      'Guardar el resultado de demostración',
      'checkbox',
      '',
      'Si queda marcado, el resultado se almacena en la base para verlo luego en Reportes ML.',
    );
    guardar.checked = true;
    function actualizar() {
      const s = sensores.find((x) => String(x.id) === sensor.value);
      opciones(
        variable,
        (proposito.value === 'pronostico'
          ? s?.variables.includes('PM25')
            ? ['PM25']
            : []
          : proposito.value === 'anomalias'
            ? s?.variables.includes('PM25')
              ? ['PM25']
              : s?.variables.includes('TEMP')
                ? ['TEMP']
                : []
            : s?.variables || []
        ).map((x) => [x, proposito.value === 'anomalias' ? 'Perfil completo' : x]),
      );
      opciones(
        horizonte,
        (proposito.value === 'pronostico' ? [1, 3, 6] : [0]).map((x) => [
          x,
          x ? x + ' horas' : 'Sin horizonte',
        ]),
      );
    }
    sensor.onchange = proposito.onchange = actualizar;
    actualizar();
    const evaluar = document.createElement('button');
    evaluar.className = 'btn btn-primary';
    evaluar.textContent = 'Evaluar hora';
    form.append(evaluar);
    form.onsubmit = async (e) => {
      e.preventDefault();
      evaluar.disabled = true;
      try {
        if (!variable.value) throw Error('El sensor no admite ese propósito.');
        const r = await api('/api/admin/ml/evaluar', {
          sensorId: Number(sensor.value),
          proposito: proposito.value,
          variable: variable.value,
          horizonteH: Number(horizonte.value),
          horaInicio: new Date(fecha.value).toISOString(),
          guardarResultado: guardar.checked,
        });
        salida.textContent = JSON.stringify(r, null, 2);
        $('mensaje').textContent = 'Evaluación completada: ' + r.estado.replaceAll('_', ' ') + '.';
      } catch (err) {
        $('mensaje').textContent = err.message;
      } finally {
        evaluar.disabled = false;
      }
    };
    const salida = document.createElement('pre');
    salida.setAttribute('aria-live', 'polite');
    salida.className = 'mt-3';
    acciones.append(salida);
    const details = document.createElement('details'),
      sum = document.createElement('summary'),
      ciclos = document.createElement('pre');
    sum.textContent = 'Último ciclo de entrenamiento';
    ciclos.id = root.id + '-ciclos';
    details.append(sum, ciclos);
    acciones.append(details);
  }
  $('titulo').textContent = cfg.titulo;
  $('descripcion').textContent = cfg.descripcion;
  function actualizarCabecera() {
    const tr = document.createElement('tr');
    for (const c of [...columnas(), ...(tab === 'modelos' ? ['acciones'] : [])]) {
      const th = document.createElement('th');
      th.textContent = ({
        horizonte_h: 'Plazo', razones: 'Motivo / observación', proposito: 'Propósito',
        id_muestra: 'ID de muestra', medido_en: 'Medido en (Bolivia)',
        es_anomalia: '¿Anomalía?', modelo_version: 'Versión del modelo',
      }[c] || c.replaceAll('_', ' '));
      tr.append(th);
    }
    $('cabecera').replaceChildren(tr);
    if (tab === 'modelos') $('historial-cabecera').replaceChildren(tr.cloneNode(true));
  }
  actualizarCabecera();
  $('filtro').hidden = tab !== 'reportes';
  $('exportar').textContent = 'Descargar CSV del periodo';
  $('actualizar').onclick = () => {
    cursor = '0';
    cargar();
  };
  $('filtro').onsubmit = (e) => {
    e.preventDefault();
    cursor = '0';
    cargar();
  };
  if (tipoReporte) tipoReporte.onchange = () => {
    cursor = '0';
    actualizarCabecera();
    dibujar([]);
    $('exportar').disabled = true;
    $('siguiente').hidden = true;
    cargar();
  };
  $('siguiente').onclick = () => {
    cursor = next;
    cargar();
  };
  $('exportar').onclick = async () => {
    try {
      const r = await fetch(urlReportes(true), { headers: { Authorization: 'Bearer ' + token } });
      if (!r.ok) throw Error((await r.json()).error);
      const url = URL.createObjectURL(await r.blob()),
        a = document.createElement('a');
      a.href = url;
      a.download = esReporteMuestras() ? 'evaluaciones-ml.csv' : 'reporte-ml.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      $('mensaje').textContent = e.message;
    }
  };
  try {
    const me = await api('/api/me');
    if (me.rol !== 'Administrador') throw Error('Se requiere sesión de Administrador.');
    sensores = (await api('/api/admin/ml/sensores')).items;
    $('contenido').hidden = false;
    if (tab === 'modelos') controlesModelos();
    if (tab === 'reportes') {
      desde = campo(
        $('filtro'),
        'Desde (hora local)',
        'datetime-local',
        local(new Date(Date.now() - 30 * 86400000)),
        'Fecha y hora de inicio del periodo a consultar o exportar.',
      );
      hasta = campo(
        $('filtro'),
        'Hasta (hora local)',
        'datetime-local',
        local(new Date()),
        'Fecha y hora final del periodo.',
      );
      desde.required = hasta.required = true;
      for (const sensor of sensores.filter((s) => s.activo)) {
        $('sensor').value = String(sensor.id);
        await cargar();
        if (pagina.length) break;
      }
      if (!sensores.some((s) => s.activo)) $('mensaje').textContent = 'No hay sensores activos para consultar.';
    } else await cargar();
  } catch (e) {
    $('mensaje').textContent = e.message;
  }
}
