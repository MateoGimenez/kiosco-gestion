/* global process */
// Hijo falso del modo de ejemplo para los tests: responde /api/health y /env (las variables que recibió).
// Se apaga con el mensaje IPC `shutdown` y si se cierra el canal IPC.
import { createServer } from 'node:http';

const port = Number(process.env.LOCAL_PORT);
const server = createServer((req, res) => {
  if (req.url === '/api/health') {
    if (req.headers.host !== `localhost:${port}`) {
      res.statusCode = 403;
      res.end('host');
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end('{"status":"ok"}');
    return;
  }
  if (req.url === '/env') {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(process.env));
    return;
  }
  res.statusCode = 404;
  res.end();
});
server.listen(port, '127.0.0.1');
const bye = () => server.close(() => process.exit(0)) && server.closeAllConnections();
process.on('message', (m) => m && m.type === 'shutdown' && bye());
process.on('disconnect', bye);
