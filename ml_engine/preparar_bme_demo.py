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
    # Muestreamos 400 horas (> ciclo completo 120*pi ≈ 377 h de las 4 ondas senoidales)
    # más puntos uniformes dentro de la caja normal con un pequeño margen de seguridad,
    # de modo que las lecturas normales del simulador nunca generen falsos positivos
    # y solo los picos anómalos reales caigan en cuarentena.
    inicio = datetime(2026, 11, 1, 0, 0, 0, tzinfo=timezone.utc)
    total_horas = 120
    fin = inicio + timedelta(hours=total_horas)
    rng = random.Random(42)

    filas = []
    for minuto in range(total_horas * 60):
        instante = inicio + timedelta(minutes=minuto)
        if minuto % 2 == 0:
            # Muestra sobre la curva senoidal en fases repartidas a lo largo de 400 h
            instante_fase = inicio + timedelta(minutes=minuto * 4)
            m = muestra_bme(sensor_id, instante_fase, rng)
            lecturas = m['lecturas']
        else:
            # Cobertura uniforme de toda la caja operativa normal (con margen suave)
            lecturas = [
                {'variableCodigo': 'TEMP', 'unidadId': 3, 'valor': round(rng.uniform(21.4, 26.6), 4)},
                {'variableCodigo': 'HUM', 'unidadId': 4, 'valor': round(rng.uniform(42.5, 53.5), 4)},
                {'variableCodigo': 'PRES', 'unidadId': 5, 'valor': round(rng.uniform(966.4, 969.6), 4)},
                {'variableCodigo': 'GAS', 'unidadId': 6, 'valor': round(rng.uniform(14600.0, 19400.0), 4)},
            ]
        id_muestra = int(instante.timestamp() * 1000)
        medido_en = instante.isoformat().replace('+00:00', 'Z')
        for lectura in lecturas:
            filas.append({
                'id': len(filas) + 1,
                'id_muestra': id_muestra,
                'medido_en': medido_en,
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
