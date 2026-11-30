# Ensayo BME680 con historial reducido — 30/11/2026

Ensayo aprobado para desarrollo local. No cambia la política compartida ni activa
modelos al iniciar la web. No modifica el DHT11 ni sustituye modelos existentes.

## Preparación y ejecución

Desde la raíz del proyecto, con las dependencias de `.venv` instaladas:

```powershell
.venv/Scripts/python.exe ml_engine/preparar_datasets.py --sensor-id 3 --desde 2026-11-28T00:00:00Z --hasta 2026-11-30T04:00:00Z --intervalo-s 60 --completitud 0.75 --referencia-open-meteo --salida ml_engine/ensayos_locales/datasets
```

Este primer comando lee la conexión configurada en DATABASE_URL mediante una
transacción de solo lectura, consulta Open-Meteo y guarda archivos locales. Los
IDs y fechas son los del ensayo; comprobarlos en la instalación de destino.
Si la referencia no está disponible, no reemplazarla por datos inventados.

Usar la carpeta exacta `Dataset:` que devuelve el comando anterior:

```powershell
.venv/Scripts/python.exe ml_engine/ensayo_bme_local.py --dataset RUTA_DEL_DATASET --salida ml_engine/ensayos_locales/bme-30nov --sensor-id 3
```

El segundo comando solo usa archivos. La salida debe ser nueva; guarda política,
informes y registro de modelos separados. No volver a evaluar el mismo período
en otra carpeta para intentar obtener una aprobación distinta. Conservar los
resultados rechazados y las pruebas finales consumidas.

Para probar la inferencia, configurar **solo el proceso de laboratorio** con
`ML_REGISTRO_DIR` apuntando al `registro_ml` generado. La API y el panel de ese
laboratorio deben usar PostgreSQL local y puertos distintos de la instalación
habitual. Para guardar reportes locales se necesita el esquema existente de
`ml_demo_version`/`ml_demo_resultado` y `Ml__PersistenciaDemoHabilitada=true`.
No se incluyen iniciadores personales, credenciales, copias de datos ni modelos
entrenados en Git. Descargar este commit no habilita el ensayo automáticamente.

## Política excepcional

- Solo BME680; detector conjunto TEMP, HUM, PRES y GAS.
- Calibración de demostración para TEMP, HUM y PRES; GAS sin referencia, ALT derivada.
- Mínimo 14 pares horarios y 14/24 días, conservando cobertura del 75%.
- Separación temporal 70/30 y selección interna; mejora RMSE mínima 20%, sin
  empeorar MAE ni sesgo según el evaluador existente.
- Detector inicial no supervisado: mínimo ocho muestras. Una anomalía indica
  una lectura inusual, no un diagnóstico de avería.
- Referencia Open-Meteo modelada: no acredita calibración física independiente.

La excepción queda en los metadatos de los modelos, no modifica `politica_ml`
global ni los criterios predeterminados de los demás perfiles.

## Evidencia y límite actual

Se evaluaron 936 muestras completas y 14 pares horarios por variable. Las tres
calibraciones resultaron `apto_demo`: nueve horas de entrenamiento (siete de
ajuste y dos de selección) y cinco de prueba final. El detector inicial también
resultó `apto_demo`, sin validación etiquetada de fallos.

La API Python respondió a una muestra histórica y a 42 consultas horarias.
La API .NET guardó y consultó tres resultados de calibración en PostgreSQL local.
Ambos paneles cargaron sin errores JavaScript y mostraron presión y gas históricos.

La prueba física confirmó cuatro muestras nuevas: Wi-Fi/NTP correctos, captura
cada 60 segundos, envío cada 900 segundos y cola vaciada con FLUSH. Las cuatro
fueron a cuarentena por el detector. Ejemplo: 27,62 °C, 46,01% HR, 968,51 hPa y
14025 ohm. El entrenamiento contenía TEMP 28,35–36,25 °C y HUM 52,01–70,91%:
las condiciones nuevas difieren del historial disponible.

**Pendiente:** revisar esas muestras y la representatividad del detector en el
nuevo entorno, y verificar TEMP/HUM en el panel con muestras admitidas. No se
forzó la aprobación ni se declara terminado el flujo de visualización normal.
La prueba simultánea con DHT11 sigue pendiente. Nada de este ensayo se activó
en la base compartida.

## Firmware

La plantilla BME incorpora los ajustes probados: reconexión Wi-Fi sin la espera
bloqueante anterior, reintento NTP, lotes de dos muestras y timeout HTTP de 60 s.
Se revisa si corresponde capturar entre tandas. Una solicitud HTTP lenta todavía
puede retrasar una captura: no es una garantía de temporización en tiempo real.
Se conservan los intervalos 60/900 s y la cola persistente. `config.h` mantiene
marcadores de ejemplo; cada responsable configura su red, API e identidad local.

Verificación previa a publicación: tres pruebas de test_bme680.py correctas; el firmware compiló y se cargó en la prueba física. En test_anomalias.py pasaron dos pruebas y fallaron otras dos al cargar fixtures de contaminantes por unidades incompatibles con el perfil actual. Esos archivos y el evaluador no se modificaron en esta entrega; se registra el pendiente sin afirmar que toda la batería ML está aprobada.
