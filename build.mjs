// Gera a pasta www/ (usada pelo navegador e pelo app Android).
import * as esbuild from 'esbuild';
import { cpSync, rmSync, mkdirSync } from 'node:fs';

const watch = process.argv.includes('--watch');
rmSync('www', { recursive: true, force: true });
mkdirSync('www');
for (const f of ['index.html', 'style.css', 'manifest.json', 'icon.svg', 'icon-192.png', 'icon-512.png', 'sw.js']) cpSync(`src/${f}`, `www/${f}`);

const opts = {
  entryPoints: ['src/main.js'],
  outdir: 'www',
  bundle: true,
  format: 'esm',
  splitting: true,
  minify: !watch,
  target: ['es2020', 'chrome89'],
  chunkNames: 'chunks/[name]-[hash]',
  logLevel: 'info',
};
if (watch) await (await esbuild.context(opts)).watch();
else await esbuild.build(opts);
