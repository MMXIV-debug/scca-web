const fs = require('node:fs');
const https = require('node:https');
function escuchar(app, port, env = process.env) {
  const certificado = env.HTTPS_CERT_FILE, clave = env.HTTPS_KEY_FILE;
  if (Boolean(certificado) !== Boolean(clave)) throw Error('HTTPS requiere certificado y clave.');
  if (!certificado) return app.listen(port, () => console.log(`Servidor iniciado en http://localhost:${port}`));
  // Un certificado mal configurado impide arrancar; nunca degrada silenciosamente a HTTP.
  const tlsPort = Number(env.HTTPS_PORT || 3443);
  if (!Number.isInteger(tlsPort) || tlsPort < 1 || tlsPort > 65535 || tlsPort === Number(port))
    throw Error('HTTPS_PORT debe ser válido y diferente del puerto HTTP interno.');
  const seguro = https.createServer({ cert: fs.readFileSync(certificado), key: fs.readFileSync(clave), minVersion: 'TLSv1.2' }, app);
  // .NET y el monitor conservan su conexión interna. HTTP no se expone a la red con TLS activo.
  const interno = app.listen(port, '127.0.0.1');
  seguro.once('close', () => interno.close());
  interno.on('error', error => seguro.emit('error', error));
  return seguro.listen(tlsPort, () => console.log(`Servidor iniciado en https://localhost:${tlsPort}`));
}
module.exports = { escuchar };
