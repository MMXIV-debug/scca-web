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
                JOIN evaluacion_muestra muestra ON muestra.origen = 'real'
                JOIN sensor fisico ON fisico.id = muestra.sensor_id
                JOIN nodo nodo_real ON nodo_real.id = fisico.nodo_id
                WHERE simulado.id = %s AND simulado.origen = 'simulado'
                  AND fisico.activo AND fisico.origen = 'real'
                  AND muestra.estado <> 'dato_invalido'
                  AND (
                    nodo_real.id = nodo_simulado.id OR (
                      nodo_real.sitio_id = nodo_simulado.sitio_id
                      AND upper(trim(fisico.modelo)) = upper(trim(simulado.modelo))
                    )
                  )
                  AND muestra.evaluado_en >= now() - make_interval(secs => %s)
                  AND muestra.medido_en BETWEEN now() - make_interval(secs => %s) AND now()
                ORDER BY muestra.evaluado_en DESC
                LIMIT 1
            """, (sensor_id, espera_s, espera_s))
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
