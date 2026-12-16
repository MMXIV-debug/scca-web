BEGIN;

INSERT INTO sitio (codigo,nombre,latitud,longitud)
SELECT codigo,nombre,latitud,longitud
FROM (VALUES
  ('SCZ-SUR','Santa Cruz - Sur',-17.829487,-63.185928),
  ('SCZ-NORTE','Santa Cruz - Norte',-17.749372,-63.175630),
  ('SCZ-DEMO','Santa Cruz - Demostración',-17.7234147,-63.1744605)
) AS nuevo(codigo,nombre,latitud,longitud)
WHERE NOT EXISTS (SELECT 1 FROM sitio WHERE sitio.codigo=nuevo.codigo);

UPDATE nodo SET sitio_id=(SELECT id FROM sitio WHERE codigo='SCZ-NORTE'), estado='inactivo'
WHERE codigo='ESP32-BME680';
UPDATE nodo SET sitio_id=(SELECT id FROM sitio WHERE codigo='SCZ-DEMO')
WHERE codigo='BME680-SIM-LOCAL';

INSERT INTO nodo (codigo,sitio_id,intervalo_muestreo_s)
SELECT 'BME680-SUR',id,60 FROM sitio WHERE codigo='SCZ-SUR'
AND NOT EXISTS (SELECT 1 FROM nodo WHERE codigo='BME680-SUR');

INSERT INTO sensor (nodo_id,codigo,modelo,numero_serie,origen)
SELECT id,'BME680-SUR','BME680','SIM-BME-SUR','simulado' FROM nodo WHERE codigo='BME680-SUR'
AND NOT EXISTS (SELECT 1 FROM sensor WHERE codigo='BME680-SUR');

INSERT INTO sensor_variable (sensor_id,variable_id)
SELECT s.id,v.id FROM sensor s CROSS JOIN variable v
WHERE s.codigo='BME680-SUR' AND v.codigo IN ('TEMP','HUM','PRES','GAS')
ON CONFLICT DO NOTHING;

COMMIT;
