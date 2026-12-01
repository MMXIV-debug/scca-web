import copy
from datetime import datetime, timezone
from decimal import Decimal
import json
import random
import unittest

from simulador import verificar_guardado
from simulador_bme680 import ejecutar_ciclo


class VerificacionIngestaTests(unittest.TestCase):
    def setUp(self):
        self.muestra = {'sensorId': 1, 'idMuestra': 123456, 'medidoEn': '2026-11-24T15:00:00+00:00',
                        'lecturas': [{'variableCodigo': 'PM25', 'unidadId': 1, 'valor': 0}]}
        self.filas = [{'sensor_id': 1, 'id_muestra': 123456, 'codigo': 'PM25', 'unidad_id': 1,
                       'valor': Decimal('0.0000'), 'medido_en': datetime(2026, 11, 24, 15, tzinfo=timezone.utc)}]

    def test_comprueba_valor_cero_sin_modificar_datos(self):
        anterior = copy.deepcopy(self.filas)
        verificar_guardado(self.muestra, self.filas)
        self.assertEqual(self.filas, anterior)

    def test_no_declara_exito_si_cambia_identidad_valor_unidad_o_fecha(self):
        cambios = {'sensor_id': 2, 'id_muestra': 999, 'unidad_id': 2, 'valor': Decimal('1'),
                   'medido_en': datetime(2026, 11, 24, 16, tzinfo=timezone.utc)}
        for campo, valor in cambios.items():
            with self.subTest(campo=campo), self.assertRaises(RuntimeError):
                verificar_guardado(self.muestra, [{**self.filas[0], campo: valor}])

    def test_no_declara_exito_con_variables_ausentes_duplicadas_o_distintas(self):
        for filas in ([], self.filas * 2, [{**self.filas[0], 'codigo': 'CO'}]):
            with self.subTest(filas=filas), self.assertRaises(RuntimeError):
                verificar_guardado(self.muestra, filas)


class PausaAutomaticaBme680Tests(unittest.TestCase):
    def _post_ok(self, envios):
        class Resp:
            status_code = 201
            def json(self):
                return {'estado': 'guardada', 'esAnomalia': False}
        def _post(url, json=None, headers=None, timeout=None):
            envios.append((url, json))
            return Resp()
        return _post

    def test_pausa_cuando_bme_real_transmite_y_retoma_al_detenerse(self):
        envios = []
        logs = []
        rng = random.Random(1)
        real_activo = {'sensorId': 3, 'nodo': 'ESP32-BME680', 'ultimaRecepcion': '2026-12-01T15:00:00+00:00'}

        # 1. Sensor real transmitiendo -> se pausa y NO envía
        pausado = ejecutar_ciclo(
            6, 'http://127.0.0.1:5051', 'k', rng, False,
            lambda: real_activo, 1800,
            enviar_post=self._post_ok(envios), imprimir=lambda msg, **_: logs.append(msg),
        )
        self.assertTrue(pausado)
        self.assertEqual(len(envios), 0)
        self.assertEqual(json.loads(logs[-1])['estado'], 'pausado_por_sensor_real')

        # 2. Segundo ciclo aún con real transmitiendo -> sigue pausado sin repetir log ni enviar
        n_logs = len(logs)
        pausado = ejecutar_ciclo(
            6, 'http://127.0.0.1:5051', 'k', rng, pausado,
            lambda: real_activo, 1800,
            enviar_post=self._post_ok(envios), imprimir=lambda msg, **_: logs.append(msg),
        )
        self.assertTrue(pausado)
        self.assertEqual(len(envios), 0)
        self.assertEqual(len(logs), n_logs)

        # 3. Sensor real dejó de enviar -> reanuda y envía muestra simulada
        pausado = ejecutar_ciclo(
            6, 'http://127.0.0.1:5051', 'k', rng, pausado,
            lambda: None, 1800,
            enviar_post=self._post_ok(envios), imprimir=lambda msg, **_: logs.append(msg),
        )
        self.assertFalse(pausado)
        self.assertEqual(len(envios), 1)
        self.assertEqual(json.loads(logs[-2])['estado'], 'reanudado_sin_sensor_real')
        self.assertEqual(json.loads(logs[-1])['estado'], 'guardada')

    def test_error_transitorio_de_bd_mantiene_estado_pausado(self):
        envios = []
        logs = []
        def _fallo():
            raise RuntimeError('BD temporalmente inaccesible')

        pausado = ejecutar_ciclo(
            6, 'http://127.0.0.1:5051', 'k', random.Random(1), True,
            _fallo, 1800,
            enviar_post=self._post_ok(envios), imprimir=lambda msg, **_: logs.append(msg),
        )
        self.assertTrue(pausado)
        self.assertEqual(len(envios), 0)


if __name__ == '__main__':
    unittest.main()
