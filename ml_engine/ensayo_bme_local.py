"""Evalúa el ensayo BME de historial reducido en un registro local nuevo.

No conecta a PostgreSQL, no modifica el dataset ni activa modelos del servidor.
La excepción de 14 pares pertenece a este ensayo, no a la política general.
"""
import argparse
import json
from pathlib import Path

from evaluacion import cargar_dataset, evaluar_dataset
from gobernanza import POLITICA


POLITICA_ENSAYO = {
    **POLITICA,
    'version': 'bme-local-historial-reducido-20261130',
    'pares_minimos': 14,
    'dias_minimos': 14 / 24,
    'arranque_demo': True,
    'anomalias': {'muestras_entrenamiento': 8},
    'descripcion': (
        'Excepcion aprobada para ensayo local BME680: referencia modelada, '
        'sin validacion fisica. Cobertura 75%, prueba temporal 30% y mejora RMSE 20%.'
    ),
}


def ejecutar(dataset, salida, sensor_id=3):
    dataset, salida = Path(dataset).resolve(), Path(salida).resolve()
    meta, _ = cargar_dataset(dataset, POLITICA_ENSAYO)
    if meta['perfil'] != 'bme680' or meta['sensor']['sensor_id'] != sensor_id:
        raise ValueError('El dataset debe pertenecer al sensor BME680 indicado.')
    if meta['sensor']['origen'] != 'real':
        raise ValueError('Este ensayo requiere originales de un sensor fisico.')
    if not meta.get('referencia_modelada') or meta.get('validacion_independiente'):
        raise ValueError('Preparar antes el dataset con referencia modelada Open-Meteo.')
    if salida == dataset or salida in dataset.parents or dataset in salida.parents:
        raise ValueError('La salida debe estar separada del dataset.')
    if salida == Path(__file__).resolve().parent / 'registro_modelos_demo':
        raise ValueError('No usar el registro predeterminado del servidor.')
    # No sobrescribir un registro ni repetir accidentalmente su prueba final.
    salida.mkdir(parents=True, exist_ok=False)
    (salida / 'politica-local.json').write_text(
        json.dumps(POLITICA_ENSAYO, ensure_ascii=False, indent=2), encoding='utf-8')
    resultados = []
    for proposito, variable in [('anomalias', 'TEMP'), ('calibracion', 'TEMP'),
                                ('calibracion', 'HUM'), ('calibracion', 'PRES')]:
        resultado = evaluar_dataset(dataset, salida / 'registro_ml', proposito,
                                     variable, 0, POLITICA_ENSAYO)
        resultados.append(resultado)
        (salida / 'resultados.json').write_text(
            json.dumps(resultados, ensure_ascii=False, indent=2, default=str), encoding='utf-8')
        print(f"{proposito}/{variable}: {resultado['estado']}; {resultado['razones']}")
    return resultados


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dataset', required=True)
    parser.add_argument('--salida', required=True, help='Directorio nuevo, separado del registro activo.')
    parser.add_argument('--sensor-id', type=int, default=3)
    args = parser.parse_args()
    try:
        ejecutar(args.dataset, args.salida, args.sensor_id)
    except (ValueError, FileExistsError) as error:
        parser.exit(2, f'Ensayo rechazado: {error}\n')
    except Exception as error:
        parser.exit(1, f'Ensayo interrumpido ({type(error).__name__}); revisar artefactos locales.\n')


if __name__ == '__main__':
    main()
