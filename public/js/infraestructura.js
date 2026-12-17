document.addEventListener('DOMContentLoaded', () => {
  const contenedor = document.getElementById('infra-paneles');
  const mensajeEl = document.getElementById('infra-mensaje');
  const token = localStorage.getItem('token');
  if (!contenedor || !token) return;

  const setMsg = (txt, esError = false) => {
    if (!mensajeEl) return;
    mensajeEl.className = `small fw-semibold mb-2 ${esError ? 'text-danger' : 'text-success'}`;
    mensajeEl.textContent = txt;
  };

  async function api(ruta, metodo = 'GET', body = null) {
    const r = await fetch('/api/admin/infraestructura' + ruta, {
      method: metodo,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'No se pudo completar la operación.');
    return d;
  }

  function crearDetalles(titulo) {
    const d = document.createElement('details');
    d.className = 'border rounded p-2';
    const s = document.createElement('summary');
    s.className = 'fw-semibold small';
    s.textContent = titulo;
    d.append(s);
    return d;
  }

  function campo(form, etiqueta, tipo = 'text', valor = '', ayuda = '') {
    const wrap = document.createElement('div');
    wrap.className = 'form-campo';
    const label = document.createElement('label');
    label.className = 'form-etiqueta';
    label.textContent = etiqueta;
    wrap.append(label);
    if (ayuda) {
      const hint = document.createElement('small');
      hint.className = 'form-ayuda';
      hint.textContent = ayuda;
      wrap.append(hint);
    }
    const el = document.createElement(tipo === 'select' ? 'select' : tipo === 'textarea' ? 'textarea' : 'input');
    if (tipo !== 'select' && tipo !== 'textarea') el.type = tipo;
    el.className = tipo === 'select' ? 'form-select form-select-sm' : 'form-control form-control-sm';
    el.value = valor;
    wrap.append(el);
    form.append(wrap);
    return el;
  }

  function tituloFormulario(form, titulo, subtitulo = '') {
    const h = document.createElement('div');
    h.className = 'fw-semibold small mb-1';
    h.textContent = titulo;
    form.append(h);
    if (subtitulo) {
      const p = document.createElement('p');
      p.className = 'form-ayuda mb-2';
      p.textContent = subtitulo;
      form.append(p);
    }
  }

  // Modal guiado para reemplazar / dar de baja un sensor
  const modalReempEl = document.getElementById('modal-reemplazar-sensor');
  const formReemp = document.getElementById('form-reemplazar-sensor');
  const resumenReemp = document.getElementById('modal-reemplazar-resumen');
  const codReemp = document.getElementById('reemplazar-codigo');
  const serReemp = document.getElementById('reemplazar-serie');
  const modReemp = document.getElementById('reemplazar-modelo');
  const motReemp = document.getElementById('reemplazar-motivo');
  const errReemp = document.getElementById('modal-reemplazar-error');
  const btnReempConfirm = document.getElementById('btn-confirmar-reemplazar');
  let sensorReempActual = null;

  if (formReemp && modalReempEl) {
    formReemp.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!sensorReempActual) return;
      errReemp.classList.add('d-none');
      btnReempConfirm.disabled = true;
      try {
        const res = await api(`/sensores/${sensorReempActual.id}/reemplazar`, 'POST', {
          codigo: codReemp.value.trim(),
          numero_serie: serReemp.value.trim(),
          modelo: modReemp.value,
          motivo: motReemp.value.trim(),
        });
        window.bootstrap?.Modal.getOrCreateInstance(modalReempEl).hide();
        setMsg(`Sensor #${sensorReempActual.id} dado de baja y reemplazado por #${res.sensor_nuevo.id}. Modelos retirados: ${res.modelos_retirados.length}.`);
        sensorReempActual = null;
        await cargar();
      } catch (err) {
        errReemp.textContent = err.message;
        errReemp.classList.remove('d-none');
      } finally {
        btnReempConfirm.disabled = false;
      }
    });
  }

  function abrirModalReemplazo(s) {
    if (modalReempEl && window.bootstrap?.Modal) {
      sensorReempActual = s;
      resumenReemp.textContent = `Vas a dar de baja el sensor #${s.id} (${s.codigo}) y reemplazarlo por uno nuevo. Se conservarán todas sus lecturas históricas y se retirarán sus modelos ML anteriores.`;
      codReemp.value = s.codigo + '-R';
      serReemp.value = '';
      if ([...modReemp.options].some((o) => o.value === s.modelo)) modReemp.value = s.modelo;
      motReemp.value = 'Reemplazo por desgaste o falla verificada';
      errReemp.classList.add('d-none');
      window.bootstrap.Modal.getOrCreateInstance(modalReempEl).show();
      setTimeout(() => serReemp.focus(), 200);
      return;
    }
    const nuevoCodigo = prompt(`Nuevo código para reemplazar "${s.codigo}":`, s.codigo + '-R');
    if (!nuevoCodigo) return;
    const nuevaSerie = prompt('Número de serie del sensor nuevo:');
    if (!nuevaSerie) return;
    const nuevoModelo = prompt('Modelo (DHT11, BME680 o igual al actual):', s.modelo) || s.modelo;
    const motivo = prompt('Motivo del reemplazo (mínimo 10 caracteres):', 'Reemplazo por desgaste o falla verificada');
    if (!motivo) return;
    api(`/sensores/${s.id}/reemplazar`, 'POST', {
      codigo: nuevoCodigo,
      numero_serie: nuevaSerie,
      modelo: nuevoModelo,
      motivo,
    }).then(async (res) => {
      setMsg(`Sensor #${s.id} reemplazado por #${res.sensor_nuevo.id}. Modelos retirados: ${res.modelos_retirados.length}.`);
      await cargar();
    }).catch((err) => setMsg(err.message, true));
  }

  function llenarSelect(select, opciones) {
    select.replaceChildren();
    for (const [val, txt] of opciones) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = txt;
      select.append(o);
    }
  }

  async function cargar() {
    try {
      const d = await api('/resumen');
      contenedor.replaceChildren();

      // 1. Sensores registrados (con historial y botón Reemplazar)
      const secSensores = crearDetalles(`Sensores y reemplazos (${d.sensores.length})`);
      const wrapS = document.createElement('div');
      wrapS.className = 'table-responsive mt-2';
      const tblS = document.createElement('table');
      tblS.className = 'table table-sm align-middle mb-2';
      tblS.innerHTML = '<thead><tr><th>ID / Código</th><th>Nodo</th><th>Modelo / Serie</th><th>Variables</th><th>Estado</th><th class="text-end">Acción</th></tr></thead>';
      const tbS = document.createElement('tbody');
      for (const s of d.sensores) {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td');
        td1.textContent = `#${s.id} · ${nombrePresentado(s.codigo,s)}` + (s.reemplaza_a ? ` (reemplaza #${s.reemplaza_a})` : '');
        const td2 = document.createElement('td');
        td2.textContent = nombrePresentado(s.nodo_codigo,s);
        const td3 = document.createElement('td');
        td3.textContent = `${s.modelo} · ${nombrePresentado(s.numero_serie,s)} (${origenPresentado(s)})`;
        const td4 = document.createElement('td');
        td4.textContent = (s.variables || []).map((v) => `${v.codigo} (${v.simbolo})`).join(', ') || '—';
        const td5 = document.createElement('td');
        td5.textContent = s.activo
          ? `Activo · ${s.total_lecturas} lecturas`
          : `Baja (${s.baja_en ? new Date(s.baja_en).toLocaleDateString('es-BO') : '—'}) · ${s.modelos_retirados} mod. retirados`;
        const td6 = document.createElement('td');
        td6.className = 'text-end';
        if (s.activo) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn btn-outline-warning btn-sm';
          btn.textContent = 'Reemplazar / Dar de baja';
          btn.onclick = () => abrirModalReemplazo(s);
          td6.append(btn);
        } else {
          td6.textContent = 'Histórico';
        }
        tr.append(td1, td2, td3, td4, td5, td6);
        tbS.append(tr);
      }
      tblS.append(tbS);
      wrapS.append(tblS);
      secSensores.append(wrapS);

      // Formulario alta de sensor
      const formSensor = document.createElement('form');
      formSensor.className = 'border-top pt-3 mt-2';
      tituloFormulario(
        formSensor,
        'Registrar un nuevo sensor',
        'Agregá un sensor físico (ESP32) o simulado a uno de tus nodos. Sus variables se asignan automáticamente según el modelo elegido.',
      );
      const sNodo = campo(
        formSensor,
        'Nodo donde irá conectado',
        'select',
        '',
        'Elegí el equipo (nodo) al que pertenece este sensor.',
      );
      llenarSelect(sNodo, d.nodos.map((n) => [String(n.id), `#${n.id} · ${n.codigo} (${n.sitio_nombre})`]));
      const sCod = campo(
        formSensor,
        'Código único del sensor',
        'text',
        '',
        'Nombre corto sin repetir para identificarlo fácil en tablas y gráficos (ej. BME680-02).',
      );
      sCod.required = true; sCod.placeholder = 'Ej: BME680-02';
      const sMod = campo(
        formSensor,
        'Modelo / Perfil de medición',
        'select',
        '',
        'Define qué variables va a medir este sensor (temperatura, humedad, presión, gas o partículas).',
      );
      llenarSelect(sMod, [['BME680', 'BME680 (TEMP, HUM, PRES, GAS)'], ['DHT11', 'DHT11 (TEMP, HUM)'], ['Python Script', 'Simulado (CO, PM1, PM10, PM25)']]);
      const sSer = campo(
        formSensor,
        'Número de serie',
        'text',
        '',
        'Identificador único de fábrica o etiqueta física del sensor (no puede repetirse con otro).',
      );
      sSer.required = true; sSer.placeholder = 'Ej: ESP32-BME680-02';
      const sOri = campo(
        formSensor,
        'Origen de los datos',
        'select',
        '',
        'Elegí «Real» si es un sensor físico conectado a un ESP32, o «Simulado» si envía datos de prueba.',
      );
      llenarSelect(sOri, [['real', 'Real (hardware físico)'], ['simulado', 'Simulado']]);
      const btnS = document.createElement('button');
      btnS.className = 'btn btn-primary btn-sm';
      btnS.textContent = 'Registrar sensor';
      formSensor.append(btnS);
      formSensor.onsubmit = async (e) => {
        e.preventDefault();
        try {
          const r = await api('/sensores', 'POST', {
            nodo_id: Number(sNodo.value),
            codigo: sCod.value,
            modelo: sMod.value,
            numero_serie: sSer.value,
            origen: sOri.value,
          });
          setMsg(`Sensor #${r.id} (${r.codigo}) registrado correctamente.`);
          await cargar();
        } catch (err) { setMsg(err.message, true); }
      };
      secSensores.append(formSensor);
      contenedor.append(secSensores);

      // 2. Alta de sitios y nodos + estado de nodos
      const secNodos = crearDetalles(`Gestión de sitios y nodos (${d.sitios.length} sitios · ${d.nodos.length} nodos)`);
      const formSitio = document.createElement('form');
      formSitio.className = 'mt-2 pb-3 border-bottom';
      tituloFormulario(
        formSitio,
        'Crear un nuevo sitio de monitoreo',
        'Un sitio es el lugar físico o zona (por ejemplo un campus o distrito) donde ubicarás tus nodos.',
      );
      const fSCod = campo(formSitio, 'Código de sitio', 'text', '', 'Clave corta única para identificar la ubicación (ej. SCZ-02).');
      fSCod.required = true; fSCod.placeholder = 'Ej: SCZ-02';
      const fSNom = campo(formSitio, 'Nombre del sitio', 'text', '', 'Nombre legible del lugar que verán los usuarios en el panel (ej. Santa Cruz - Norte).');
      fSNom.required = true; fSNom.placeholder = 'Ej: Santa Cruz - Norte';
      const fSLat = campo(formSitio, 'Latitud', 'number', '-17.7833', 'Coordenada norte/sur en grados decimales (en Santa Cruz suele estar cerca de -17.78).');
      fSLat.step = 'any'; fSLat.required = true;
      const fSLon = campo(formSitio, 'Longitud', 'number', '-63.1821', 'Coordenada este/oeste en grados decimales (en Santa Cruz suele estar cerca de -63.18).');
      fSLon.step = 'any'; fSLon.required = true;
      const btnSitio = document.createElement('button');
      btnSitio.className = 'btn btn-outline-primary btn-sm';
      btnSitio.textContent = 'Crear sitio';
      formSitio.append(btnSitio);
      formSitio.onsubmit = async (e) => {
        e.preventDefault();
        try {
          const r = await api('/sitios', 'POST', { codigo: fSCod.value, nombre: fSNom.value, latitud: Number(fSLat.value), longitud: Number(fSLon.value) });
          setMsg(`Sitio #${r.id} (${r.codigo}) creado.`);
          await cargar();
        } catch (err) { setMsg(err.message, true); }
      };
      secNodos.append(formSitio);

      const formNodo = document.createElement('form');
      formNodo.className = 'mt-3';
      tituloFormulario(
        formNodo,
        'Crear un nuevo nodo',
        'Un nodo representa un equipo ESP32 o punto de captura instalado dentro de un sitio.',
      );
      const fNSit = campo(formNodo, 'Sitio donde está ubicado', 'select', '', 'Seleccioná el sitio geográfico al que pertenecerá este nodo.');
      llenarSelect(fNSit, d.sitios.map((si) => [String(si.id), `#${si.id} · ${si.nombre}`]));
      const fNCod = campo(formNodo, 'Código de nodo', 'text', '', 'Identificador único del equipo (ej. NODO-ESP-02).');
      fNCod.required = true; fNCod.placeholder = 'Ej: NODO-ESP-02';
      const fNInt = campo(formNodo, 'Intervalo de muestreo (segundos)', 'number', '60', 'Cada cuántos segundos captura una lectura (debe dividir 3600: ej. 60 = cada minuto, 300 = cada 5 min, 900 = cada 15 min).');
      fNInt.required = true;
      const btnNodo = document.createElement('button');
      btnNodo.className = 'btn btn-primary btn-sm';
      btnNodo.textContent = 'Crear nodo';
      formNodo.append(btnNodo);
      formNodo.onsubmit = async (e) => {
        e.preventDefault();
        try {
          const r = await api('/nodos', 'POST', { sitio_id: Number(fNSit.value), codigo: fNCod.value, intervalo_muestreo_s: Number(fNInt.value) });
          setMsg(`Nodo #${r.id} (${r.codigo}) creado.`);
          await cargar();
        } catch (err) { setMsg(err.message, true); }
      };
      secNodos.append(formNodo);
      contenedor.append(secNodos);

      // 3. Mantenimientos y cambio de estado (activar / pausar / inhabilitar nodo)
      const secMant = crearDetalles(`Mantenimientos y estado de nodos (${d.mantenimientos.length})`);
      const formMant = document.createElement('form');
      formMant.className = 'mt-2 pb-3 border-bottom';
      tituloFormulario(
        formMant,
        'Registrar mantenimiento o inhabilitar/activar un nodo',
        'Usá este formulario para dejar constancia de un mantenimiento y, si lo necesitás, pasar el nodo a «En mantenimiento», «Inactivo» o devolverlo a «Activo».',
      );
      const mNodo = campo(formMant, 'Nodo', 'select', '', 'Elegí el equipo sobre el que realizaste el trabajo o querés cambiar de estado.');
      llenarSelect(mNodo, d.nodos.map((n) => [String(n.id), `#${n.id} · ${n.codigo} (${n.estado})`]));
      const mSens = campo(formMant, 'Sensor específico (opcional)', 'select', '', 'Dejalo en «Ninguno» si aplica a todo el nodo, o elegí un sensor puntual.');
      const actualizarSensoresMantenimiento = () => {
        const sensoresDelNodo = d.sensores.filter((sensor) => String(sensor.nodo_id) === mNodo.value);
        llenarSelect(mSens, [
          ['', '— Ninguno / todo el nodo —'],
          ...sensoresDelNodo.map((sensor) => [String(sensor.id), `#${sensor.id} · ${sensor.codigo} (${sensor.modelo})`]),
        ]);
      };
      mNodo.addEventListener('change', actualizarSensoresMantenimiento);
      actualizarSensoresMantenimiento();
      const mTipo = campo(formMant, 'Tipo de intervención', 'select', '', 'Indicá qué clase de tarea se realizó sobre el equipo.');
      llenarSelect(mTipo, [['limpieza', 'Limpieza'], ['calibracion', 'Calibración'], ['reparacion', 'Reparación'], ['instalacion', 'Instalación'], ['reemplazo', 'Reemplazo']]);
      const mEstado = campo(formMant, 'Cambiar estado del nodo (opcional)', 'select', '', 'Elegí «Inactivo» para inhabilitar el nodo, «En mantenimiento» para pausar alertas, o «Activo» para habilitarlo.');
      llenarSelect(mEstado, [['', '— Sin cambios —'], ['activo', 'Activo (operando)'], ['mantenimiento', 'En mantenimiento (pausado)'], ['inactivo', 'Inactivo (inhabilitado)']]);
      const mDesc = campo(formMant, 'Descripción de lo realizado', 'textarea', '', 'Explicá brevemente qué se hizo o por qué cambiás el estado (mínimo 5 caracteres).');
      mDesc.required = true; mDesc.minLength = 5; mDesc.placeholder = 'Ej: Limpieza del sensor y verificación de alimentación eléctrica.';
      const btnMant = document.createElement('button');
      btnMant.className = 'btn btn-primary btn-sm';
      btnMant.textContent = 'Registrar mantenimiento';
      const errorMant = document.createElement('p');
      errorMant.className = 'text-danger small mt-2 mb-0';
      errorMant.setAttribute('role', 'alert');
      errorMant.hidden = true;
      formMant.append(btnMant, errorMant);
      formMant.onsubmit = async (e) => {
        e.preventDefault();
        if (btnMant.disabled) return;
        errorMant.hidden = true;
        errorMant.textContent = '';
        btnMant.disabled = true;
        try {
          await api('/mantenimientos', 'POST', {
            nodo_id: Number(mNodo.value),
            sensor_id: mSens.value ? Number(mSens.value) : null,
            tipo: mTipo.value,
            descripcion: mDesc.value,
            estado_nodo: mEstado.value || null,
          });
          setMsg('Mantenimiento registrado correctamente.');
          await cargar();
        } catch (err) {
          errorMant.textContent = err.message;
          errorMant.hidden = false;
        } finally {
          btnMant.disabled = false;
        }
      };
      secMant.append(formMant);

      const ulM = document.createElement('ul');
      ulM.className = 'list-unstyled small mt-2 mb-0';
      for (const m of d.mantenimientos.slice(0, 10)) {
        const li = document.createElement('li');
        li.className = 'py-1 border-bottom';
        li.textContent = `${new Date(m.realizado_en).toLocaleString('es-BO', { timeZone: 'America/La_Paz' })} · [${m.tipo}] ${m.nodo_codigo}${m.sensor_codigo ? ' / ' + m.sensor_codigo : ''}: ${m.descripcion} (${m.registrado_por_usuario})`;
        ulM.append(li);
      }
      if (!d.mantenimientos.length) {
        const li = document.createElement('li');
        li.className = 'text-secondary';
        li.textContent = 'Sin registros de mantenimiento todavía.';
        ulM.append(li);
      }
      secMant.append(ulM);
      contenedor.append(secMant);

      // 4. Fuentes de referencia
      const secRef = crearDetalles(`Fuentes de referencia calibradas (${d.referencias.length})`);
      const ulR = document.createElement('ul');
      ulR.className = 'list-unstyled small mt-2 pb-2 border-bottom';
      for (const r of d.referencias) {
        const li = document.createElement('li');
        li.textContent = `#${r.id} · ${r.nombre}${r.sitio_nombre ? ' (' + r.sitio_nombre + ')' : ''} — ${r.calibracion_ref || 'Sin detalle'} · ${r.total_lecturas} lecturas`;
        ulR.append(li);
      }
      secRef.append(ulR);

      const formRef = document.createElement('form');
      formRef.className = 'mt-2';
      tituloFormulario(
        formRef,
        'Registrar una nueva fuente de referencia',
        'Agregá una estación oficial o instrumento certificado con el que luego se comparan y validan los modelos ML.',
      );
      const rNom = campo(formRef, 'Nombre de la fuente de referencia', 'text', '', 'Nombre descriptivo del instrumento o estación patrón (ej. Estación REMMCA Centro).');
      rNom.required = true; rNom.placeholder = 'Ej: Estación REMMCA Centro';
      const rSit = campo(formRef, 'Sitio asociado (opcional)', 'select', '', 'Elegí el sitio donde está ubicada la referencia, o dejalo en «General» si cubre toda la ciudad.');
      llenarSelect(rSit, [['', '— General —'], ...d.sitios.map((si) => [String(si.id), `#${si.id} · ${si.nombre}`])]);
      const rCal = campo(formRef, 'Detalle o certificado de calibración', 'textarea', '', 'Anotá el número de certificado, laboratorio, fecha de calibración o notas de trazabilidad.');
      rCal.placeholder = 'Ej: Certificado ISO-17025 #2026-04, vigente hasta diciembre 2026.';
      const btnRef = document.createElement('button');
      btnRef.className = 'btn btn-primary btn-sm';
      btnRef.textContent = 'Registrar referencia';
      formRef.append(btnRef);
      formRef.onsubmit = async (e) => {
        e.preventDefault();
        try {
          const res = await api('/referencias', 'POST', {
            nombre: rNom.value,
            sitio_id: rSit.value ? Number(rSit.value) : null,
            calibracion_ref: rCal.value,
          });
          setMsg(`Referencia #${res.id} (${res.nombre}) registrada.`);
          await cargar();
        } catch (err) { setMsg(err.message, true); }
      };
      secRef.append(formRef);
      contenedor.append(secRef);
    } catch (e) {
      setMsg(e.message, true);
    }
  }

  cargar();
});
