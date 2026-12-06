// Build di produzione: esbuild → dist/ (bundle JS+CSS, index.html, font). Uso: node scripts/build.mjs [--watch]
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'assets'), { recursive: true });

const result = await build({
  entryPoints: { app: join(root, 'src/ui/main.tsx') },
  bundle: true,
  outdir: join(dist, 'assets'),
  format: 'esm',
  target: 'es2022',
  minify: true,
  sourcemap: true,
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.css': 'css' },
  metafile: true,
  logLevel: 'warning',
});

cpSync(join(root, 'public'), dist, { recursive: true });
cpSync(join(root, 'src/ui/styles.css'), join(dist, 'assets/styles.css'));
writeFileSync(join(dist, 'index.html'), readFileSync(join(root, 'index.html'), 'utf8'));
const kb = (f) => (statSync(join(dist, f)).size / 1024).toFixed(0);
console.log(`Build completata in dist/: assets/app.js ${kb('assets/app.js')} kB, index.html, font.`);
