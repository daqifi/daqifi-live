// Serves dist/ on localhost, which browsers accept as secure enough for Web Serial.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 4173);
createServer(async (request, response) => {
  if (new URL(request.url, 'http://localhost').pathname !== '/') return response.writeHead(404).end();
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  response.end(await readFile(new URL('dist/index.html', import.meta.url)));
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/`));
