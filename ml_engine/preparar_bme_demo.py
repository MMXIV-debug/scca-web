"""Prepara y activa el detector de anomalías local para el nodo BME680 simulado.

Idempotente: si el detector ya está activo con su artefacto verificado en
registro.json, finaliza sin reentrenar. No escribe en PostgreSQL.
"""
import argparse
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import random
import sys

import pandas as pd

RAIZ_REPO = Path(__file__).resolve().parent.parent
if str(RAIZ_REPO / 'python') not in sys.path:
    sys.path.insert(0, str(RAIZ_REPO / 'python'))
if str(Path(__file__).resolve().parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from datasets import PERFILES, ventanas_horarias
from evaluacion import evaluar_dataset
from gobernanza import POLITICA, escribir_json, hash_archivo
from simulador_bme680 import muestra as muestra_bme


def detector_activo_valido(raiz: Path, clave: str) -> str | None:
    ruta = raiz / 'registro.json'
    if not ruta.exists():
        return None
    try:
        datos = json.loads(ruta.read_text(encoding='utf-8'))
        version = datos.get('activos', {}).get(clave)
        if not version:
            return None
        entrada = datos.get('modelos', {}).get(version)
        if not entrada or entrada.get('estado') != 'apto_demo' or not entrada.get('artefacto'):
            return None
        artefacto = (raiz / entrada['artefacto']).resolve()
        if not artefacto.is_relative_to(raiz.resolve()) or not artefacto.exists():
            return None
        if hash_archivo(artefacto) != entrada.get('sha256'):
            return None
        return version
    except (OSError, ValueError, KeyError, TypeError):
        return None


def preparar_detector_bme(nodo_id: int, sensor_id: int, raiz: Path, forzar: bool = False) -> dict:
    raiz = raiz.resolve()
    clave = f'nodo_{nodo_id}/sensor_{sensor_id}/bme680/anomalias/TEMP'
    if not forzar:
        vigente = detector_activo_valido(raiz, clave)
        if vigente:
            return {'clave': clave, 'version': vigente, 'estado': 'ya_activo'}

    perfil = PERFILES['bme680']
    # 72 horas a 1 muestra/min (4320 muestras) cubren todos los periodos senoidales
    # del simulador BME680 (3 h, 4 h, 5 h y 12 h) para un ajuste estable.
    inicio = datetime(2026, 11, 25, 0, 0, 0, tzinfo=timezone.utc)
    total_horas = 72
    fin = inicio + timedelta(hours=total_horas)
    rng = random.Random(42)

    filas = []
    for minuto in range(total_horas * 60):
        instante = inicio + timedelta(minutes=minuto)
        m = muestra_bme(sensor_id, instante, rng)
        for lectura in m['lecturas']:
            filas.append({
                'id': len(filas) + 1,
                'id_muestra': m['idMuestra'],
                'medido_en': m['medidoEn'],
                'valor': lectura['valor'],
                'calidad': 'valida',
                'codigo': lectura['variableCodigo'],
            })

    df = pd.DataFrame(filas)
    horas, cobertura = ventanas_horarias(df, perfil, inicio.isoformat(), fin.isoformat(), 60, 0.75)

    carpeta = raiz / 'datasets' / f'bme_sim_n{nodo_id}_s{sensor_id}'
    carpeta.mkdir(parents=True, exist_ok=True)
    df.to_csv(carpeta / 'originales.csv', index=False)
    horas.to_csv(carpeta / 'horas.csv', index_label='medido_en')
    cobertura.to_csv(carpeta / 'completitud.csv', index_label='medido_en')

    manifiesto = {
        'version_formato': 1,
        'perfil': perfil.nombre,
        'unidades': dict(perfil.unidades),
        'sensor': {
            'nodo_id': int(nodo_id),
            'sensor_id': int(sensor_id),
            'modelo': 'BME680',
            'origen': 'simulado',
        },
        'intervalo_s': 60,
        'completitud_minima': 0.75,
        'desde': inicio.isoformat(),
        'hasta': fin.isoformat(),
        'referencia_modelada': False,
        'validacion_independiente': False,
        'historial_fuente': False,
        'sha256': {
            nombre: hash_archivo(carpeta / nombre)
            for nombre in ('originales.csv', 'horas.csv', 'completitud.csv')
        },
    }
    escribir_json(carpeta / 'manifiesto.json', manifiesto)

    politica = {
        **POLITICA,
        'version': 'bme-sim-arranque-demo-1',
        'arranque_demo': True,
        'anomalias': {'muestras_entrenamiento': 200, 'fpr_maxima': 0.01},
        'descripcion': 'Detector de arranque no supervisado para nodo BME680 simulado.',
    }
    resultado = evaluar_dataset(carpeta, raiz, 'anomalias', 'TEMP', 0, politica)
    vigente = detector_activo_valido(raiz, clave)
    if not vigente:
        raise RuntimeError(f"No se pudo activar el detector BME680 ({resultado.get('estado')}: {resultado.get('razones')}).")
    return {'clave': clave, 'version': vigente, 'estado': resultado.get('estado'), 'pares': resultado.get('pares')}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--nodo-id', type=int, required=True)
    parser.add_argument('--sensor-id', type=int, required=True)
    parser.add_argument(
        '--registro',
        default=os.getenv('ML_REGISTRO_DIR', str(Path(__file__).resolve().parent / 'registro_modelos_demo')),
    )
    parser.add_argument('--forzar', action='store_true')
    args = parser.parse_args()
    res = preparar_detector_bme(args.nodo_id, args.sensor_id, Path(args.registro), forzar=args.forzar)
    print(json.dumps(res, ensure_ascii=False))


if __name__ == '__main__':
    main()
