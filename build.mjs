// Builds dist/index.html: one file with the script, the style, the fonts and the simulated board in it.
// Its policy lets the browser load and send nothing else, except to count visits on the public page (src/ui/visits.ts).
// _headers and licenses.txt are for the host. The page does not need them.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const common = { bundle: true, minify: true, write: false, target: ['chrome120', 'firefox128', 'safari17.5'], logLevel: 'warning' };
const text = (result, ending) => result.outputFiles.find((file) => file.path.endsWith(ending)).text;

const worker = await build({ ...common, entryPoints: ['src/transport/board-worker.ts'], format: 'iife' });
const page = await build({
  ...common,
  entryPoints: ['src/ui/main.ts'],
  format: 'esm',
  outdir: 'out',
  loader: { '.woff2': 'dataurl' },
  define: { BOARD_WORKER_SOURCE: JSON.stringify(worker.outputFiles[0].text) },
});

const style = text(page, '.css');
const script = text(page, '.js').replaceAll('</script', '<\\/script');
const hash = (source) => `'sha256-${createHash('sha256').update(source).digest('base64')}'`;
const policy = [
  "default-src 'none'", `script-src ${hash(script)} https://static.cloudflareinsights.com/beacon.min.js`, `style-src ${hash(style)}`, 'connect-src https://cloudflareinsights.com/cdn-cgi/rum', 'worker-src blob:', 'font-src data:', 'img-src data:',
  "base-uri 'none'", "form-action 'none'",
].join('; ');
const html = (await readFile('src/ui/index.html', 'utf8'))
  .replace('<!-- policy -->', () => `<meta http-equiv="Content-Security-Policy" content="${policy}">`)
  .replace('<!-- style -->', () => `<style>${style}</style>`)
  .replace('<!-- script -->', () => `<script type="module">${script}</script>`);
await mkdir('dist', { recursive: true });
await writeFile('dist/index.html', html);
// Cloudflare reads this file, and serve.mjs too. The page has the policy too, but only a header can say that no other page may show it in a frame.
await writeFile('dist/_headers', `${[
  '/*', `Content-Security-Policy: ${policy}; frame-ancestors 'none'`, 'Permissions-Policy: serial=(self)', 'Referrer-Policy: no-referrer',
  'X-Content-Type-Options: nosniff', 'Cross-Origin-Opener-Policy: same-origin',
  // Without no-transform, Cloudflare adds its own scripts to the page. It would count each visit twice.
  'Cache-Control: public, max-age=0, must-revalidate, no-transform',
].join('\n  ')}\n`);
const license = async (name, path) => `${name}\n\n${(await readFile(path, 'utf8')).trim()}\n`;
await writeFile('dist/licenses.txt', (await Promise.all([
  license('DAQiFi Live', 'LICENSE'),
  license('The font IBM Plex Sans', 'node_modules/@fontsource/ibm-plex-sans/LICENSE'),
  license('The font IBM Plex Mono', 'node_modules/@fontsource/ibm-plex-mono/LICENSE'),
])).join(`\n${'-'.repeat(60)}\n\n`));
const kb = (bytes) => `${(bytes / 1024).toFixed(0)} KB`;
console.log(`dist/index.html ${kb(html.length)} (${kb(gzipSync(html).length)} gzip), script ${kb(text(page, '.js').length)}, style and fonts ${kb(text(page, '.css').length)}`);
