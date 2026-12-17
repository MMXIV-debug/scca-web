"""Detecta actividad física reciente para dar prioridad al nodo real."""

import psycopg2


def sensor_real_activo(sensor_id, espera_s, database_url, conexion=None):
    if espera_s <= 0 or not database_url:
        return None
    propia = conexion is None
    if propia:
        conexion = psycopg2.connect(database_url, connect_timeout=5)
    try:
        with conexion.cursor() as cursor:
            cursor.execute("""
                SELECT fisico.id, nodo_real.codigo, muestra.evaluado_en
                FROM sensor simulado
                JOIN nodo nodo_simulado ON nodo_simulado.id = simulado.nodo_id
                JOIN nodo nodo_real ON (
                  nodo_real.id = nodo_simulado.id OR nodo_real.sitio_id = nodo_simulado.sitio_id
                )
                JOIN sensor fisico ON fisico.nodo_id = nodo_real.id
                JOIN LATERAL (
                    SELECT e.id_muestra, e.evaluado_en
                    FROM evaluacion_muestra e
                    WHERE e.sensor_id = fisico.id AND e.origen = 'real'
                      AND (upper(trim(fisico.modelo)) = 'DHT11' OR e.estado <> 'dato_invalido')
                      AND e.evaluado_en >= now() - make_interval(secs => %s)
                      AND e.medido_en BETWEEN now() - make_interval(secs => %s) AND now()
                    ORDER BY e.medido_en DESC, e.evaluado_en DESC, e.id_muestra DESC
                    LIMIT 1
                ) muestra ON true
                WHERE simulado.id = %s AND simulado.origen = 'simulado'
                  AND fisico.activo AND fisico.origen = 'real'
                  AND (
                    nodo_real.id = nodo_simulado.id OR (
                      nodo_real.sitio_id = nodo_simulado.sitio_id
                      AND upper(trim(fisico.modelo)) = upper(trim(simulado.modelo))
                    )
                  )
                  AND (upper(trim(fisico.modelo)) <> 'DHT11' OR NOT EXISTS (
                    SELECT 1
                    FROM lectura_cuarentena c
                    CROSS JOIN LATERAL jsonb_array_elements(
                      CASE WHEN jsonb_typeof(c.payload->'lecturas') = 'array'
                           THEN c.payload->'lecturas' ELSE '[]'::jsonb END
                    ) AS lectura(dato)
                    WHERE c.payload->>'sensorId' = fisico.id::text
                      AND c.payload->>'idMuestra' = muestra.id_muestra::text
                      AND lectura.dato->>'variableCodigo' = 'TEMP'
                      AND CASE WHEN jsonb_typeof(lectura.dato->'valor') = 'number'
                               THEN (lectura.dato->>'valor')::numeric < 0 ELSE false END
                  ))
                ORDER BY muestra.evaluado_en DESC
                LIMIT 1
            """, (espera_s, espera_s, sensor_id))
            fila = cursor.fetchone()
            if fila:
                return {
                    'sensorId': fila[0],
                    'nodo': fila[1],
                    'ultimaRecepcion': fila[2].isoformat(),
                }
    finally:
        if propia:
            conexion.close()
