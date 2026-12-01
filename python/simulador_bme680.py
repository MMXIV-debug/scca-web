"""Fuente BME680 simulada para ensayos, registrada con origen=simulado.

No sustituye el sensor físico. Requiere un sensor propio con catálogo TEMP/HUM/PRES/GAS.
"""
import argparse
import json
import math
import os
import random
import time
from datetime import datetime, timezone

import requests
from dotenv import load_dotenv

load_dotenv()
UNIDADES = {'TEMP': 3, 'HUM': 4, 'PRES': 5, 'GAS': 6}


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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sensor-id', type=int, required=True)
    parser.add_argument('--api', default=os.getenv('SIMULADOR_BME_API_URL', 'http://127.0.0.1:5151'))
    parser.add_argument('--intervalo-s', type=int, default=60)
    parser.add_argument('--una-vez', action='store_true')
    args = parser.parse_args()
    if args.sensor_id <= 0 or args.intervalo_s < 10:
        parser.error('Sensor positivo e intervalo mínimo de diez segundos.')
    clave = os.getenv('IOT_API_KEY')
    if not clave:
        parser.error('Configura IOT_API_KEY localmente.')
    if not args.api.startswith(('http://127.0.0.1:', 'http://localhost:')):
        parser.error('Este simulador de ensayo solo acepta una API local.')
    rng = random.Random()
    while True:
        dato = muestra(args.sensor_id, datetime.now(timezone.utc), rng)
        try:
            r = requests.post(args.api.rstrip('/') + '/api/lecturas', json=dato,
                              headers={'X-Api-Key': clave}, timeout=30)
            respuesta = r.json()
            print(json.dumps({'http': r.status_code, 'sensorId': args.sensor_id,
                              'estado': respuesta.get('estado'),
                              'esAnomalia': respuesta.get('esAnomalia')}, ensure_ascii=False), flush=True)
        except (requests.RequestException, ValueError) as error:
            print(f'Envío no confirmado: {type(error).__name__}', flush=True)
        if args.una_vez:
            break
        time.sleep(args.intervalo_s)


if __name__ == '__main__':
    main()
