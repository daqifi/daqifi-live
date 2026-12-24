// Builds dist/index.html: one file with the script, the style, the fonts and the simulated board in it.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const common = { bundle: true, minify: true, write: false, target: 'chrome120', logLevel: 'warning' };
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

const html = (await readFile('src/ui/index.html', 'utf8'))
  .replace('<!-- style -->', () => `<style>${text(page, '.css')}</style>`)
  .replace('<!-- script -->', () => `<script type="module">${text(page, '.js').replaceAll('</script', '<\\/script')}</script>`);
await mkdir('dist', { recursive: true });
await writeFile('dist/index.html', html);
const kb = (bytes) => `${(bytes / 1024).toFixed(0)} KB`;
console.log(`dist/index.html ${kb(html.length)} (${kb(gzipSync(html).length)} gzip), script ${kb(text(page, '.js').length)}, style and fonts ${kb(text(page, '.css').length)}`);
