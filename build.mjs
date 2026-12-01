// Gera a pasta www/ (usada pelo navegador e pelo app Android).
// O JS e o CSS ganham um código no nome a cada versão (ex.: main-AB12CD.js),
// para o navegador nunca ficar preso numa cópia antiga.
import * as esbuild from 'esbuild';
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const watch = process.argv.includes('--watch');
rmSync('www', { recursive: true, force: true });
mkdirSync('www');
for (const f of ['manifest.json', 'icon.svg', 'icon-192.png', 'icon-512.png']) cpSync(`src/${f}`, `www/${f}`);

const opts = {
  entryPoints: ['src/main.js', 'src/style.css'],
  outdir: 'www',
  bundle: true,
  format: 'esm',
  splitting: true,
  minify: !watch,
  target: ['es2020', 'chrome89'],
  entryNames: watch ? '[name]' : '[name]-[hash]',
  chunkNames: 'chunks/[name]-[hash]',
  metafile: true,
  logLevel: 'info',
};

function writeHtml(meta) {
  const out = {};
  for (const [file, info] of Object.entries(meta.outputs)) {
    if (info.entryPoint) out[basename(info.entryPoint)] = basename(file);
  }
  const version = (out['main.js'] || 'dev').replace(/^main-|\.js$/g, '');
  writeFileSync('www/index.html', readFileSync('src/index.html', 'utf8')
    .replace('href="style.css"', `href="${out['style.css']}"`)
    .replace('src="main.js"', `src="${out['main.js']}"`));
  writeFileSync('www/sw.js', readFileSync('src/sw.js', 'utf8').replace('__VERSION__', version));
}

if (watch) {
  const ctx = await esbuild.context({
    ...opts,
    plugins: [{ name: 'html', setup: b => b.onEnd(r => r.metafile && writeHtml(r.metafile)) }],
  });
  await ctx.watch();
} else {
  writeHtml((await esbuild.build(opts)).metafile);
}
