// Serves the page on localhost, with the headers that the host will send.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 4173);
const server = createServer(async (request, response) => {
  if (new URL(request.url, 'http://localhost').pathname !== '/') return response.writeHead(404).end();
  const lines = (await readFile(new URL('dist/_headers', import.meta.url), 'utf8')).split('\n').slice(1).filter((line) => line !== '');
  const headers = Object.fromEntries(lines.map((line) => line.trim().split(/: (.*)/)));
  response.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  response.end(await readFile(new URL('dist/index.html', import.meta.url)));
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${server.address().port}/`));
