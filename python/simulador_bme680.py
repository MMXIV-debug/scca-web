"""Fuente BME680 simulada para ensayos, registrada con origen=simulado.

No sustituye el sensor físico. Requiere un sensor propio con catálogo TEMP/HUM/PRES/GAS.
Se pausa automáticamente mientras un BME680 real del mismo sitio tenga lecturas recientes
y retoma el envío solo si el sensor físico deja de transmitir.
"""
import argparse
import json
import math
import os
import random
import time
from datetime import datetime, timezone

import psycopg2
import requests
from dotenv import load_dotenv

load_dotenv()
UNIDADES = {'TEMP': 3, 'HUM': 4, 'PRES': 5, 'GAS': 6}
ESPERA_REAL_DEFECTO_S = 1800  # 30 min (dos ciclos de envío de 15 min del firmware ESP32)


def muestra(sensor_id, instante, rng):
    t = instante.timestamp() / 3600
    valores = {
        'TEMP': round(24 + 1.8 * math.sin(t / 4) + rng.uniform(-.2, .2), 4),
        'HUM': round(48 + 4 * math.sin(t / 5) + rng.uniform(-.5, .5), 4),
        'PRES': round(968 + 1.1 * math.sin(t / 12) + rng.uniform(-.08, .08), 4),
        'GAS': round(17000 + 1800 * math.sin(t / 3) + rng.uniform(-200, 200), 4),
    }
    return {'sensorId': sensor_id, 'idMuestra': int(instante.timestamp() * 1000),
            'altitudAproximadaM': round(44330 * (1 - (valores['PRES'] / 1013.25) ** 0.1903), 2),
            'medidoEn': instante.isoformat().replace('+00:00', 'Z'),
            'lecturas': [{'variableCodigo': c, 'unidadId': UNIDADES[c], 'valor': v}
                         for c, v in valores.items()]}


def bme_real_activo(sensor_id, espera_real_s, database_url):
    """Devuelve datos del BME680 real si recibió lecturas válidas dentro de espera_real_s."""
    if espera_real_s <= 0 or not database_url:
        return None
    conn = psycopg2.connect(database_url, connect_timeout=5)
    try:
        conn.set_session(readonly=True, autocommit=True)
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT s.id, n.codigo, MAX(l.recibido_en) AS ultima_recepcion
                FROM sensor s
                JOIN nodo n ON n.id = s.nodo_id
                JOIN lectura_original l ON l.sensor_id = s.id
                WHERE s.activo = true
                  AND s.origen = 'real'
                  AND upper(trim(s.modelo)) = 'BME680'
                  AND s.id <> %s
                  AND n.sitio_id = (
                      SELECT n2.sitio_id
                      FROM sensor s2
                      JOIN nodo n2 ON n2.id = s2.nodo_id
                      WHERE s2.id = %s
                  )
                  AND l.calidad = 'valida'
                  AND l.recibido_en >= now() - make_interval(secs => %s)
                GROUP BY s.id, n.codigo
                ORDER BY ultima_recepcion DESC
                LIMIT 1
                """,
                (sensor_id, sensor_id, espera_real_s),
            )
            fila = cur.fetchone()
            if not fila:
                return None
            return {
                'sensorId': int(fila[0]),
                'nodo': fila[1],
                'ultimaRecepcion': fila[2].isoformat() if fila[2] else None,
            }
    finally:
        conn.close()


def ejecutar_ciclo(sensor_id, api, clave, rng, pausado, verificar_real, espera_real_s,
                   enviar_post=requests.post, imprimir=print):
    """Ejecuta una iteración del simulador y devuelve el nuevo estado pausado."""
    try:
        real = verificar_real()
    except Exception as error:
        imprimir(
            json.dumps(
                {'aviso': 'verificacion_real_no_disponible', 'detalle': type(error).__name__,
                 'pausado': pausado},
                ensure_ascii=False,
            ),
            flush=True,
        )
        real = {'mantenerPausa': True} if pausado else None

    if real:
        if not pausado:
            imprimir(
                json.dumps(
                    {
                        'estado': 'pausado_por_sensor_real',
                        'sensorId': sensor_id,
                        'sensorRealId': real.get('sensorId'),
                        'nodoReal': real.get('nodo'),
                        'ultimaRecepcion': real.get('ultimaRecepcion'),
                        'esperaRealS': espera_real_s,
                    },
                    ensure_ascii=False,
                ),
                flush=True,
            )
        return True

    if pausado:
        imprimir(
            json.dumps(
                {
                    'estado': 'reanudado_sin_sensor_real',
                    'sensorId': sensor_id,
                    'esperaRealS': espera_real_s,
                },
                ensure_ascii=False,
            ),
            flush=True,
        )

    dato = muestra(sensor_id, datetime.now(timezone.utc), rng)
    try:
        r = enviar_post(api.rstrip('/') + '/api/lecturas', json=dato,
                        headers={'X-Api-Key': clave}, timeout=30)
        respuesta = r.json()
        imprimir(json.dumps({'http': r.status_code, 'sensorId': sensor_id,
                             'estado': respuesta.get('estado'),
                             'esAnomalia': respuesta.get('esAnomalia')}, ensure_ascii=False), flush=True)
    except (requests.RequestException, ValueError) as error:
        imprimir(f'Envío no confirmado: {type(error).__name__}', flush=True)
    return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sensor-id', type=int, required=True)
    parser.add_argument('--api', default=os.getenv('SIMULADOR_BME_API_URL', 'http://127.0.0.1:5151'))
    parser.add_argument('--intervalo-s', type=int, default=60)
    parser.add_argument(
        '--espera-real-s',
        type=int,
        default=int(os.getenv('SIMULADOR_BME_ESPERA_REAL_S', str(ESPERA_REAL_DEFECTO_S))),
        help='Segundos de vigencia de lecturas reales del BME680 para mantener pausado el simulador (0 desactiva la pausa).',
    )
    parser.add_argument('--una-vez', action='store_true')
    args = parser.parse_args()
    if args.sensor_id <= 0 or args.intervalo_s < 10 or args.espera_real_s < 0:
        parser.error('Sensor positivo, intervalo mínimo de diez segundos y espera real no negativa.')
    clave = os.getenv('IOT_API_KEY')
    if not clave:
        parser.error('Configura IOT_API_KEY localmente.')
    if not args.api.startswith(('http://127.0.0.1:', 'http://localhost:')):
        parser.error('Este simulador de ensayo solo acepta una API local.')
    database_url = os.getenv('DATABASE_URL')
    rng = random.Random()
    pausado = False
    verificar_real = lambda: bme_real_activo(args.sensor_id, args.espera_real_s, database_url)
    while True:
        pausado = ejecutar_ciclo(
            args.sensor_id, args.api, clave, rng, pausado, verificar_real, args.espera_real_s
        )
        if args.una_vez:
            break
        time.sleep(args.intervalo_s)


if __name__ == '__main__':
    main()
