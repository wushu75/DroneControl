// Bundles src/ into one self-contained dist/index.html. With --serve, also
// serves it on http://localhost:5173 and rebuilds on every page load.
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);

async function bundle() {
  const { outputFiles } = await build({
    entryPoints: [new URL('src/main.ts', root).pathname],
    bundle: true, format: 'iife', target: 'es2022', charset: 'utf8', write: false,
  });
  const js = outputFiles[0].text.replaceAll('</script', '<\\/script');
  const page = (await readFile(new URL('index.html', root), 'utf8'))
    .replace('<!-- app -->', () => `<script>\n${js}</script>`);
  await mkdir(new URL('dist/', root), { recursive: true });
  await writeFile(new URL('dist/index.html', root), page);
  return page;
}

if (process.argv.includes('--serve')) {
  const port = Number(process.env.PORT ?? 5173);
  createServer(async (_req, res) => {
    try {
      const page = await bundle();
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain' }).end(String(err));
    }
  }).listen(port, () => console.log(`Drone Control: http://localhost:${port}`));
} else {
  await bundle();
  console.log('Built dist/index.html');
}
