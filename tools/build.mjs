// Bundles src/ into two self-contained pages: dist/index.html (the landing page)
// and dist/play.html (the game). With --serve, also serves them on
// http://localhost:5173 and rebuilds on every page load.
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);

const PAGES = { 'index.html': 'src/landing.ts', 'play.html': 'src/main.ts' };

async function bundle(name) {
  const { outputFiles } = await build({
    entryPoints: [new URL(PAGES[name], root).pathname],
    bundle: true, format: 'iife', target: 'es2022', charset: 'utf8', write: false,
  });
  const js = outputFiles[0].text.replaceAll('</script', '<\\/script');
  const page = (await readFile(new URL(name, root), 'utf8'))
    .replace('<!-- app -->', () => `<script>\n${js}</script>`);
  await mkdir(new URL('dist/', root), { recursive: true });
  await writeFile(new URL(`dist/${name}`, root), page);
  return page;
}

if (process.argv.includes('--serve')) {
  const port = Number(process.env.PORT ?? 5173);
  createServer(async (req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
    if (!Object.hasOwn(PAGES, name)) return void res.writeHead(404).end();
    try {
      const page = await bundle(name);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain' }).end(String(err));
    }
  }).listen(port, () => console.log(`Drone Control: http://localhost:${port}`));
} else {
  for (const name of Object.keys(PAGES)) await bundle(name);
  console.log('Built dist/index.html and dist/play.html');
}
