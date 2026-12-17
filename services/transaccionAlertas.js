async function conBloqueoAlertas(pool, clave, omitirSiOcupado, revisar) {
  const cliente = await pool.connect();
  let falloConexion;
  try {
    await cliente.query('BEGIN');
    // PostgreSQL debe cancelar primero, antes de los 15 segundos del cliente Node.
    await cliente.query(`SET LOCAL statement_timeout = '12s';
      SET LOCAL idle_in_transaction_session_timeout = '30s'`);
    const { rows } = await cliente.query(
      'SELECT pg_try_advisory_xact_lock($1, 1) AS adquirido', [clave],
    );
    if (!rows[0].adquirido && !omitirSiOcupado) {
      throw Object.assign(new Error('Ya hay una revisión de alertas en curso. Volvé a intentar en unos segundos.'), { status: 409 });
    }

    const resultado = rows[0].adquirido ? await revisar(cliente) : null;
    await cliente.query('COMMIT');
    return resultado;
  } catch (error) {
    if (error.message === 'Query read timeout') {
      // La consulta puede seguir ocupando la conexión. Descartarla deshace la transacción.
      falloConexion = error;
    } else {
      try { await cliente.query('ROLLBACK'); }
      catch (errorRollback) { falloConexion = errorRollback; }
    }
    throw error;
  } finally {
    cliente.release(falloConexion);
  }
}

module.exports = { conBloqueoAlertas };
