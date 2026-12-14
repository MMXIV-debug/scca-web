# Requerimientos no funcionales: operación y verificación

Cambios puntuales realizados el 14 de diciembre de 2026. El estado «implementado» describe un mecanismo disponible; cada criterio de aceptación conserva sus mediciones pendientes.

| Requisito | Implementación disponible | Aceptación pendiente |
| --- | --- | --- |
| RNF-01 | SSE existente y refresco de respaldo de cinco segundos en ambos paneles. El entrenamiento sigue en otro proceso. | Una hora con veinte nodos y seis variables por minuto, midiendo recepción, persistencia del resultado y aparición en el navegador en diez segundos. El intervalo de refresco no acredita esa latencia. |
| RNF-02 | `/api/salud` comprueba PostgreSQL, API y ML. Un proceso externo registra una muestra por minuto y calcula disponibilidad UTC, penalizando huecos. | Un mes completo con al menos 99 %. La programación local necesita un equipo encendido y una sesión habilitada para ejecutar las tareas. Los mantenimientos no se excluyen automáticamente. |
| RNF-03 | El umbral efectivo de falta de recepción nunca supera 300 segundos. Se revisa cada diez segundos; también se supervisan sensores simulados. Las alertas técnicas abiertas se muestran al Visualizador. Se conservan las exclusiones por mantenimiento/inactividad y la cuarentena existente. | Ensayo del nodo físico: detección en la primera revisión posterior al umbral, hasta unos diez segundos después. |
| RNF-04 | Sesión de quince minutos existente. HTTPS configurable con TLS mínimo 1.2, sin sustitución silenciosa por HTTP. El ESP32 valida la CA cuando usa HTTPS. | Instalar certificado válido para el dominio, configurar también el acceso HTTPS de la API y cargar firmware con URL HTTPS y CA. Hasta entonces el entorno HTTP de desarrollo sigue disponible. |
| RNF-05 | Se conservan controles de rol, inmutabilidad, auditoría y permisos SQL existentes. Los respaldos añaden comprobaciones SHA-256. | Comprobar permisos y trazabilidad en cada despliegue. |
| RNF-06 | No se altera la interfaz para simular una prueba de usuarios. | Cinco participantes por rol, inducción de hasta dos horas y tres tareas por usuario; cuatro de cinco deben completar cada tarea sin ayuda en tres minutos. |
| RNF-07 | Se conserva la interfaz y sus bibliotecas actuales. | Registrar flujos y resultados en dos versiones recientes de Chrome y dos de Edge a 1366 × 768. |
| RNF-08 | Respaldo PostgreSQL y modelos, integridad SHA-256 y restauración exclusivamente en una base local nueva `scca_restore_*`. Tarea diaria a las 02:00 del equipo. Respaldo real restaurado: 25 tablas, 9.110 lecturas, 1.062 registros de auditoría y modelos idénticos en 25,202 segundos. | Verificar diariamente ejecución exitosa y antigüedad menor de 24 horas. Conservar una copia fuera del mismo equipo. |
| RNF-09 | Se conservan políticas versionadas y auditadas, y la edición de parámetros sin cambiar código. | La edición del intervalo del nodo en el panel no reprograma el ESP32. El dispositivo conserva sus comandos Serial y su configuración NVS. No se presenta como sincronización remota. |

## Respaldo y restauración

`npm run operacion:respaldo` genera una carpeta en `backups/` con `postgres.dump`, modelos y `manifest.json`. Puede configurarse `SCCA_BACKUP_DIR` a un volumen protegido diferente del disco de la aplicación. No incluye `.env`, contraseñas ni certificados. Las credenciales se recuperan por un canal separado al reinstalar.

Se requieren `pg_dump` y `pg_restore` de una versión compatible con el servidor. `PG_BIN` permite indicar su carpeta. En este equipo se prepararon herramientas portátiles 18.7 en `.tools/postgresql-18.7`, con firma válida de EnterpriseDB, y se configuró únicamente `PG_BIN` en `.env.inicio.local`. No se reemplazó PostgreSQL del sistema. La restauración del dump de 18.7 en el servidor local 18.6 falló por `pg_attver`: el ensayo debe usar una versión compatible. Los binarios oficiales están disponibles en [EDB](https://www.enterprisedb.com/download-postgresql-binaries).

El usuario de la base necesita lectura de todas las tablas que se respaldarán. Si falla el dump, un hash o cambia el registro ML, la carpeta queda `.incompleto-*`; nunca se publica como respaldo completo. No se borran respaldos automáticamente.

La restauración exige una URL distinta, `RESTORE_DATABASE_URL`, con host local y nombre nuevo `scca_restore_*`. Ese usuario debe poder crear bases locales. `RESTORE_MODELOS_DIR` debe señalar una carpeta nueva. No sobrescribe una base existente ni los modelos activos.

```powershell
$env:RESTORE_DATABASE_URL = 'postgresql://USUARIO:CLAVE@127.0.0.1:5432/scca_restore_ensayo'
$env:RESTORE_MODELOS_DIR = 'C:\ruta\nueva\modelos-recuperados'
npm run operacion:restaurar -- 'C:\ruta\del\respaldo'
```

Al terminar, `resultado-restauracion.json` informa duración, tablas recuperadas y antigüedad del respaldo. El ensayo comprueba datos y archivos de modelos; todavía se debe iniciar una instalación aislada con esa recuperación para acreditar todos los flujos de la aplicación.

## Monitor y programación de Windows

```powershell
npm run operacion:monitor
npm run operacion:disponibilidad -- 2026-12
powershell -NoProfile -File scripts/programar-operacion.ps1
```

La programación crea `SCCA-RespaldoDiario` y `SCCA-MonitorDisponibilidad` para el usuario del equipo. La primera ejecuta el respaldo a las 02:00, con recuperación de ejecuciones omitidas. La segunda consulta cada minuto. Las tareas no reinician ni detienen la aplicación. La programación usa la zona horaria de Windows. Si el equipo está apagado o la sesión no permite ejecutar las tareas, no existe garantía de respaldo diario ni disponibilidad mensual.

Para retirar únicamente esas tareas: `powershell -NoProfile -File scripts/programar-operacion.ps1 -Quitar`.

`SCCA_HEALTH_URL` cambia el destino del monitor y `SCCA_MONITOR_FILE` su archivo JSONL. Por defecto consulta el puerto web local y guarda en `logs/operacion/disponibilidad.jsonl`. El endpoint devuelve 503 si falla cualquier componente. Una respuesta HTTP 200 de una página estática no equivale a salud del sistema. Conservar el registro para mediciones mensuales.

## Transporte y frecuencia de envío

Configurar `HTTPS_CERT_FILE`, `HTTPS_KEY_FILE` y, opcionalmente, `HTTPS_PORT` (3443) en el entorno del proceso. El arranque abre el panel HTTPS y limita el puerto HTTP interno a `127.0.0.1`, para no romper las llamadas locales de .NET. No se instala un certificado de prueba como certificado de producción.

La API ASP.NET Core admite su configuración estándar de HTTPS/Kestrel. El ESP32 necesita apuntar a ese endpoint o a su proxy HTTPS y tener `API_TLS_CA_CERT` con la CA en PEM. Si falta esa CA para una URL HTTPS, conserva la cola y rechaza el envío. No usa `setInsecure`.

Los valores por defecto del firmware envían cada 60 segundos. Una placa ya programada conserva su NVS: debe ejecutarse `SET_ENV 60` y `STATUS` por Serial, o reconfigurarse al cargar firmware. Un envío cada quince minutos genera legítimamente una alerta de falta de recepción a los cinco minutos. La frecuencia del simulador y las políticas históricas deben ajustarse mediante su configuración autorizada, sin reetiquetar el historial anterior.
