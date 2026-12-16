document.addEventListener('DOMContentLoaded', () => {
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const token = localStorage.getItem('token');
  if (!token) {
    window.location.href = '/';
    return;
  }

  const H = {
    'Authorization': 'Bearer ' + token,
    'Content-Type': 'application/json'
  };

  const graf = crearGraficosMonitoreo(H);
  const quienEl = document.getElementById('quien');
  const btnSalir = document.getElementById('btn-salir');

  const salir = () => {
    const t = localStorage.getItem('token');
    if (t) fetch('/api/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + t }, keepalive: true }).catch(() => {});
    localStorage.removeItem('token');
    window.location.href = '/';
  };

  if (btnSalir) btnSalir.addEventListener('click', salir);
  if (typeof window.iniciarControlInactividad === 'function') {
    window.iniciarControlInactividad(() => {
      localStorage.removeItem('token');
      window.location.href = '/';
    });
  }

  async function init() {
    try {
      const r = await fetch('/api/me', { headers: H });
      if (!r.ok) return salir();

      const me = await r.json();
      quienEl.textContent = `${me.nombre} (${me.rol})`;

      if (me.rol !== 'Administrador') {
        window.location.href = '/visualizador.html';
        return;
      }

      await cargarTodo();
      configurarNavegacion();
      let actualizando = false, refrescoPendiente = false;
      async function actualizarMonitoreo() {
        if (document.hidden) return;
        refrescoPendiente = true;
        if (actualizando) return;
        actualizando = true;
        try {
          do {
            refrescoPendiente = false;
            await Promise.all([cargarMetricasMonitoreo(), cargarSitios(), cargarParametros(), graf.cargar()]);
          } while (refrescoPendiente && !document.hidden);
        } finally {
          actualizando = false;
        }
      }
      setInterval(actualizarMonitoreo, 5000);
      window.observarLecturas(token, actualizarMonitoreo);
    } catch (err) {
      console.error(err);
      salir();
    }
  }

window.cargarTodo = async function() {
    await Promise.all([
      cargarSolicitudes(), 
      cargarUsuarios(), 
      cargarMetricasMonitoreo(),
      cargarSitios(),
      cargarParametros(), graf.cargar()
    ]);
  };
  // 1. Solicitudes pendientes
  async function cargarSolicitudes() {
    try {
      const r = await fetch('/api/admin/solicitudes', { headers: H });
      if (!r.ok) return;

      const lista = await r.json();
      const tb = document.getElementById('filas-solicitudes');
      const nada = document.getElementById('nada-solicitudes');
      const kpi = document.getElementById('kpi-solicitudes');
      const tag = document.getElementById('tag-pendientes');

      tb.innerHTML = '';
      kpi.textContent = `${lista.length} pendientes`;
      tag.textContent = `${lista.length} por revisar`;

      if (lista.length === 0) {
        nada.classList.remove('d-none');
        return;
      }
      nada.classList.add('d-none');

      lista.forEach(s => {
        const tr = document.createElement('tr');

        agregarCelda(tr, s.username, 'fw-bold');
        agregarCelda(tr, s.nombre_completo);
        const tdRol = agregarCelda(tr, '');
        const badge = document.createElement('span');
        badge.className = 'badge bg-light text-dark border';
        badge.textContent = s.rol_solicitado;
        tdRol.appendChild(badge);

        const tdSel = document.createElement('td');
        const sel = document.createElement('select');
        sel.className = 'form-select form-select-sm';
        ['Visualizador', 'Administrador'].forEach(opt => {
          const o = new Option(opt, opt);
          if (opt === s.rol_solicitado) o.selected = true;
          sel.add(o);
        });
        tdSel.appendChild(sel);
        tr.appendChild(tdSel);

        const tdAcc = document.createElement('td');
        tdAcc.className = 'text-end text-nowrap';

        const btnAprobar = document.createElement('button');
        btnAprobar.className = 'btn-aprobar me-2';
        btnAprobar.textContent = 'Aprobar';
        btnAprobar.onclick = () => resolver(s.id, 'aprobar', { rol: sel.value });

        const btnRechazar = document.createElement('button');
        btnRechazar.className = 'btn-rechazar';
        btnRechazar.textContent = 'Rechazar';
        btnRechazar.onclick = () => resolver(s.id, 'rechazar', {});

        tdAcc.append(btnAprobar, btnRechazar);
        tr.appendChild(tdAcc);

        tb.appendChild(tr);
      });
    } catch (e) {
      console.error(e);
    }
  }

  function agregarCelda(fila, texto, clase = '') {
    const celda = document.createElement('td');
    celda.className = clase;
    celda.textContent = texto;
    fila.appendChild(celda);
    return celda;
  }

  function agregarRol(fila, usuario) {
    const celda = agregarCelda(fila, '');
    const badge = document.createElement('span');
    badge.className = 'badge-rol ' + (usuario.rol === 'Administrador' ? 'badge-admin' : 'badge-vis');
    badge.textContent = usuario.rol;
    celda.appendChild(badge);
    if (usuario.admin_principal || usuario.administrador_desde) {
      const detalle = document.createElement('small');
      detalle.className = 'd-block text-muted mt-1';
      detalle.textContent = usuario.admin_principal ? 'Principal' :
        'Desde ' + new Date(usuario.administrador_desde).toLocaleDateString('es-BO');
      celda.appendChild(detalle);
    }
    if (!usuario.puede_cambiar_rol) return;

    const controles = document.createElement('div');
    controles.className = 'd-flex flex-wrap align-items-center gap-2 mt-2';
    const selector = document.createElement('select');
    selector.className = 'form-select form-select-sm selector-rol';
    selector.setAttribute('aria-label', 'Cambiar rol de ' + usuario.username);
    ['Visualizador', 'Administrador'].forEach(rol => {
      selector.add(new Option(rol, rol, false, rol === usuario.rol));
    });
    const guardar = document.createElement('button');
    guardar.type = 'button';
    guardar.className = 'btn-aprobar';
    guardar.textContent = 'Guardar';
    guardar.setAttribute('aria-label', 'Guardar rol de ' + usuario.username);
    guardar.disabled = true;
    selector.onchange = () => { guardar.disabled = selector.value === usuario.rol; };
    guardar.onclick = async () => {
      if (!confirm(`¿Cambiar el rol de "${usuario.username}" a ${selector.value}?`)) return;
      selector.disabled = true;
      guardar.disabled = true;
      try {
        const r = await fetch(`/api/admin/usuarios/${usuario.id}/rol`, {
          method: 'PATCH', headers: H, body: JSON.stringify({ rol: selector.value })
        });
        const datos = await r.json();
        if (!r.ok) {
          if (r.status === 401) return salir();
          alert(datos.error || 'No se pudo cambiar el rol');
        }
        await cargarTodo();
      } catch {
        alert('No se pudo conectar con el servidor');
      } finally {
        selector.disabled = false;
        guardar.disabled = selector.value === usuario.rol;
      }
    };
    controles.append(selector, guardar);
    celda.appendChild(controles);
  }

  // 2. Usuarios activos e inactivos separados
  async function cargarUsuarios() {
    try {
      const r = await fetch('/api/admin/usuarios', { headers: H });
      if (!r.ok) return;

      const todos = await r.json();

      const activos = todos.filter(u => u.estado === 'aprobado' && u.activo === true);
      const inactivos = todos.filter(u => u.estado === 'inactivo' || u.activo === false);

      // Tabla: Activos
      const tbActivos = document.getElementById('filas-usuarios');
      const nadaActivos = document.getElementById('nada-usuarios');
      const kpi = document.getElementById('kpi-usuarios-activos');

      tbActivos.innerHTML = '';
      if (kpi) kpi.textContent = `${activos.length} cuentas activas`;

      if (activos.length === 0) {
        nadaActivos.classList.remove('d-none');
      } else {
        nadaActivos.classList.add('d-none');
        activos.forEach(u => {
          const tr = document.createElement('tr');
          agregarCelda(tr, u.username, 'fw-bold');
          agregarCelda(tr, u.nombre_completo);
          agregarCelda(tr, u.email || '—', 'text-muted small');
          agregarRol(tr, u);
          const estado = agregarCelda(tr, '');
          estado.innerHTML = '<span class="badge bg-success-subtle text-success border border-success-subtle">Activo</span>';
          const acciones = agregarCelda(tr, '', 'text-end');
          if (u.puede_inhabilitar) {
            const boton = document.createElement('button');
            boton.className = 'btn-inhabilitar';
            boton.textContent = 'Inhabilitar';
            boton.onclick = () => inhabilitarUsuario(u.id, u.username);
            acciones.appendChild(boton);
          } else {
            acciones.classList.add('text-muted', 'small');
            acciones.textContent = u.motivo_proteccion || 'Sin permiso';
          }
          tbActivos.appendChild(tr);
        });
      }

      // Tabla: Inactivos (difuminados)
      const tbInactivos = document.getElementById('filas-inactivos');
      const nadaInactivos = document.getElementById('nada-inactivos');
      const tagInactivos = document.getElementById('tag-inactivos');

      tbInactivos.innerHTML = '';
      if (tagInactivos) tagInactivos.textContent = `${inactivos.length} inactivos`;

      if (inactivos.length === 0) {
        nadaInactivos.classList.remove('d-none');
      } else {
        nadaInactivos.classList.add('d-none');
        inactivos.forEach(u => {
          const tr = document.createElement('tr');
          agregarCelda(tr, u.username, 'fw-semibold text-secondary text-decoration-line-through');
          agregarCelda(tr, u.nombre_completo);
          agregarCelda(tr, u.email || '—', 'small');
          agregarRol(tr, u);
          const estado = agregarCelda(tr, '');
          estado.innerHTML = '<span class="badge bg-danger-subtle text-danger border border-danger-subtle">Inactivo</span>';
          const acciones = agregarCelda(tr, '', 'text-end');
          if (u.puede_reactivar) {
            const boton = document.createElement('button');
            boton.className = 'btn-reactivar';
            boton.textContent = 'Reactivar';
            boton.onclick = () => reactivarUsuario(u.id);
            acciones.appendChild(boton);
          } else {
            acciones.classList.add('text-muted', 'small');
            acciones.textContent = u.motivo_proteccion || 'Sin permiso';
          }
          tbInactivos.appendChild(tr);
        });
      }

    } catch (e) {
      console.error('Error cargando usuarios:', e);
    }
  }

  // 3. Métricas operativas de nodos y sensores
  async function cargarMetricasMonitoreo() {
    try {
      const r = await fetch('/api/admin/metricas-monitoreo', { headers: H });
      if (!r.ok) return;

      const d = await r.json();
      const kpiFuentes = document.getElementById('kpi-fuentes-fisicas');
      const kpiSim = document.getElementById('kpi-simulaciones');

      if (kpiFuentes) {
        const nodosFisicos = d.nodos_fisicos ?? d.nodos_activos ?? 0;
        const textoNodo = nodosFisicos === 1 ? 'nodo' : 'nodos';
        const textoSensor = d.sensores_reales === 1 ? 'sensor' : 'sensores';
        kpiFuentes.textContent = `${nodosFisicos} ${textoNodo} / ${d.sensores_reales} ${textoSensor}`;
      }

      if (kpiSim) {
        if (d.sensores_simulados > 0) {
          const textoFuente = d.sensores_simulados === 1 ? 'fuente registrada' : 'fuentes registradas';
          kpiSim.textContent = `${d.sensores_simulados} ${textoFuente}`;
        } else {
          kpiSim.textContent = '0 fuentes registradas';
        }
      }
    } catch (err) {
      console.error('Error cargando métricas de monitoreo:', err);
    }
  }

  async function resolver(id, accion, body) {
    try {
      const r = await fetch(`/api/admin/solicitudes/${id}/${accion}`, {
        method: 'POST',
        headers: H,
        body: JSON.stringify(body)
      });
      const datos = await r.json();
      if (!r.ok) return alert(datos.error || 'No se pudo resolver la solicitud');
      cargarTodo();
    } catch (e) {
      console.error(e);
    }
  }

  const modalInhabEl = document.getElementById('modal-inhabilitar-usuario');
  const formInhab = document.getElementById('form-inhabilitar-usuario');
  const resumenInhab = document.getElementById('modal-inhabilitar-resumen');
  const motivoInhab = document.getElementById('inhabilitar-motivo');
  const errorInhab = document.getElementById('modal-inhabilitar-error');
  const btnInhabConfirm = document.getElementById('btn-confirmar-inhabilitar');
  let usuarioInhabActual = null;

  if (formInhab && modalInhabEl) {
    formInhab.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!usuarioInhabActual) return;
      const motivo = motivoInhab.value.trim();
      if (motivo.length < 3) {
        errorInhab.textContent = 'Escribí un motivo breve (mínimo 3 caracteres).';
        errorInhab.classList.remove('d-none');
        return;
      }
      errorInhab.classList.add('d-none');
      btnInhabConfirm.disabled = true;
      try {
        const r = await fetch(`/api/admin/usuarios/${usuarioInhabActual.id}/inhabilitar`, {
          method: 'POST',
          headers: H,
          body: JSON.stringify({ motivo })
        });
        const d = await r.json();
        if (!r.ok) {
          errorInhab.textContent = d.error || 'No se pudo inhabilitar la cuenta.';
          errorInhab.classList.remove('d-none');
          return;
        }
        window.bootstrap?.Modal.getOrCreateInstance(modalInhabEl).hide();
        usuarioInhabActual = null;
        await cargarTodo();
      } catch {
        errorInhab.textContent = 'No se pudo conectar con el servidor.';
        errorInhab.classList.remove('d-none');
      } finally {
        btnInhabConfirm.disabled = false;
      }
    });
  }

  window.inhabilitarUsuario = async function(id, username) {
    if (modalInhabEl && window.bootstrap?.Modal) {
      usuarioInhabActual = { id, username };
      resumenInhab.textContent = `Vas a inhabilitar la cuenta "${username}". No podrá iniciar sesión, pero su historial se conserva y podrás reactivarla desde «Cuentas inhabilitadas».`;
      motivoInhab.value = '';
      errorInhab.classList.add('d-none');
      window.bootstrap.Modal.getOrCreateInstance(modalInhabEl).show();
      setTimeout(() => motivoInhab.focus(), 200);
      return;
    }
    const motivo = prompt(`¿Por qué motivo deseas inhabilitar al usuario "${username}"?`, 'Fin de gestión / suspensión');
    if (motivo === null) return;

    try {
      const r = await fetch(`/api/admin/usuarios/${id}/inhabilitar`, {
        method: 'POST',
        headers: H,
        body: JSON.stringify({ motivo })
      });
      const d = await r.json();
      if (!r.ok) return alert(d.error || 'No se pudo inhabilitar');
      cargarTodo();
    } catch (e) {
      console.error(e);
    }
  };

  window.reactivarUsuario = async function(id) {
    if (!confirm('¿Deseas restaurar el acceso para esta cuenta?')) return;

    try {
      const r = await fetch(`/api/admin/usuarios/${id}/reactivar`, {
        method: 'POST',
        headers: H
      });
      const d = await r.json();
      if (!r.ok) return alert(d.error || 'No se pudo reactivar');
      cargarTodo();
    } catch (e) {
      console.error(e);
    }
  };


  // Desplazar el contenedor de contenido, también al repetir una pestaña.
  function configurarNavegacion() {
    const contenido = document.querySelector('.dashboard-content');
    const enlaces = [...document.querySelectorAll('.sidebar-link')].filter(a => (a.getAttribute('href') || '').startsWith('#'));
    function marcar(hash) {
      enlaces.forEach(enlace => {
        const destinoEnlace = enlace.getAttribute('href');
        const activo = destinoEnlace === hash || (destinoEnlace === '#seccion-usuarios' && hash === '#seccion-inactivos') || (destinoEnlace === '#seccion-politicas-cuarentena' && ['#seccion-politicas', '#seccion-cuarentena'].includes(hash));
        enlace.classList.toggle('active', activo);
        if (activo) enlace.setAttribute('aria-current', 'location');
        else enlace.removeAttribute('aria-current');
      });
    }
    function mostrar(hash, animar = true) {
      const destino = document.getElementById(hash.slice(1));
      if (!destino || !contenido.contains(destino)) return;
      marcar(hash);
      const margen = parseFloat(getComputedStyle(contenido).scrollPaddingTop) || 0;
      const top = destino.getBoundingClientRect().top - contenido.getBoundingClientRect().top + contenido.scrollTop - margen;
      contenido.scrollTo({ top: Math.max(0, top), behavior: animar && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' });
      destino.setAttribute('tabindex', '-1');
      destino.focus({ preventScroll: true });
    }
    enlaces.forEach(enlace => enlace.addEventListener('click', event => {
      event.preventDefault();
      const hash = enlace.getAttribute('href');
      history.pushState(null, '', hash);
      mostrar(hash);
    }));
    window.addEventListener('hashchange', () => mostrar(location.hash || '#seccion-resumen'));
    const secciones = enlaces.map(e => document.getElementById(e.hash.slice(1))).filter(Boolean);
    let pendiente = false;
    function actualizarSeccion() {
      pendiente = false;
      const limite = contenido.getBoundingClientRect().top + (parseFloat(getComputedStyle(contenido).scrollPaddingTop) || 0) + 80;
      const ordenadas = [...secciones].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      let actual = ordenadas[0];
      for (const seccion of ordenadas) {
        if (seccion.getBoundingClientRect().top <= limite) actual = seccion;
      }
      if (contenido.scrollHeight - contenido.clientHeight - contenido.scrollTop <= 2) actual = ordenadas.at(-1);
      if (actual) marcar('#' + actual.id);
    }
    contenido.addEventListener('scroll', () => {
      if (!pendiente) { pendiente = true; requestAnimationFrame(actualizarSeccion); }
    }, { passive: true });
    window.addEventListener('resize', actualizarSeccion);
    mostrar(location.hash || '#seccion-resumen', false);
    actualizarSeccion();
  }


  async function cargarSitios() {
    const tb = document.getElementById('filas-sitios');
    if (!tb) return;
    try {
      const r = await fetch('/api/admin/sitios-fuentes', { headers: H });
      if (!r.ok) throw new Error('Sitios y fuentes: HTTP ' + r.status);
      const datos = await r.json();
      document.getElementById('badge-sitios').textContent = `${new Set(datos.map(d=>d.nodo_id || d.nodo).filter(Boolean)).size} nodos ubicados`;
      
      tb.innerHTML = '';
      if(datos.length === 0) {
        tb.innerHTML = '<tr><td colspan="5" class="text-center">No hay nodos definidos todavía.</td></tr>';
        return;
      }

      datos.forEach(d => {
        const badgeEstado = d.estado === 'activo' ? 'bg-success-subtle text-success'
          : d.estado === 'sin_datos' ? 'bg-danger-subtle text-danger'
            : 'bg-warning-subtle text-warning-emphasis';
        tb.innerHTML += `
          <tr>
            <td class="fw-bold">${esc(d.sitio)}</td>
            <td>Lat: ${d.latitud}, Lon: ${d.longitud}</td>
            <td>${esc(nombrePresentado(d.nodo || '—',d))}</td>
            <td>${d.fusion ? esc(describirFusion(d)) : nombreFuenteMonitoreo(d)}</td>
            <td><span class="badge ${badgeEstado}">${esc(d.estado === 'sin_datos' ? 'Sin datos recientes' : d.estado === 'apagado' ? 'Apagado' : d.estado)}</span></td>
          </tr>
        `;
      });
    } catch (e) {
      console.error(e);
      if (!tb.querySelector('td:not([colspan])')) {
        tb.innerHTML = '<tr><td colspan="5" class="text-center">No se pudieron cargar los nodos. Recarga la página para reintentar.</td></tr>';
      }
    }
  }

  async function cargarParametros() {
    try {
      const r = await fetch('/api/visualizador/parametros', { headers: H });
      if (!r.ok) return;
      const datos = await r.json();
      
      // Asume que tienes un <tbody> con id="filas-parametros"
      const tb = document.getElementById('filas-parametros');
      if(!tb) return;

      tb.innerHTML = '';
      parametrosParaPanel(datos).forEach(d => {
        const valor = d.ultima_medicion != null ? parseFloat(d.ultima_medicion).toFixed(2)
          : d.fusion ? 'Sin datos recientes' : 'Sin datos';
        const edad = Date.now() - Date.parse(d.ultima_fecha || '');
        const reciente = Number.isFinite(edad) && edad >= 0 && edad <= 30 * 60 * 1000;
        const fecha = d.ultima_fecha
          ? new Date(d.ultima_fecha).toLocaleString('es-BO', { timeZone: 'America/La_Paz' })
            + (reciente ? '' : ' · lectura desactualizada')
          : '';
        tb.innerHTML += `
          <tr>
            <td class="fw-bold">${esc(d.parametro)}</td>
            <td>${esc(d.unidad)}</td>
            <td>${d.fusion ? esc(describirFusion(d)) : esBmePresentadoComoReal(d) ? 'Real' : d.origen === 'simulado' ? (d.codigo === 'PM1' ? 'Estimado · 70 % de PM2.5' : 'Simulado · Open-Meteo') : origenFisico(d)}</td>
            <td class="${d.ultima_medicion != null && reciente ? 'text-success fw-bold' : 'text-muted'}">${valor}<small class="d-block text-secondary">${fecha}</small></td>
          </tr>
        `;
      });
    } catch (e) { console.error(e); }
  }

  init();
});
