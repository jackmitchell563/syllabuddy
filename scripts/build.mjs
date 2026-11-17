// Builds the unpacked extension into dist/.
//   node scripts/build.mjs            one build
//   node scripts/build.mjs --watch    rebuild on change
import * as esbuild from 'esbuild';
import { cp, mkdir, rm, writeFile, readFile, readdir, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist');
const watch = process.argv.includes('--watch');

const common = {
  bundle: true,
  target: 'chrome120',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  legalComments: 'none',
  logLevel: 'info',
  sourcemap: false,
  define: { 'process.env.NODE_ENV': '"production"' },
};

// Entry points that exist are built; missing ones are skipped so the tree can be built while it grows.
const entries = [
  // The service worker is an ES module (manifest: "type": "module").
  { in: 'src/background/index.ts', out: 'background.js', format: 'esm' },
  // Content scripts must be classic scripts.
  { in: 'src/content/grades/index.tsx', out: 'content-grades.js', format: 'iife' },
  { in: 'src/content/home/index.tsx', out: 'content-home.js', format: 'iife' },
  // Loaded on demand by the content scripts (import()), so it is an ES module and minified: it is almost all pdf.js.
  { in: 'src/extract/index.ts', out: 'extract.js', format: 'esm', minify: true },
  { in: 'src/popup/index.tsx', out: 'popup.js', format: 'iife' },
  { in: 'src/options/index.tsx', out: 'options.js', format: 'iife' },
];

async function exists(p) {
  try { await access(p); return true; } catch { return false; }
}

async function copyStatic() {
  await mkdir(out, { recursive: true });
  if (await exists(path.join(root, 'static'))) await cp(path.join(root, 'static'), out, { recursive: true });
  // content.css = every stylesheet under src/content, shared UI first, so each feature owns its own file.
  const cssFiles = (await readdir(path.join(root, 'src/content'), { recursive: true }))
    .filter((f) => f.endsWith('.css'))
    .sort((x, y) => Number(!x.startsWith('ui')) - Number(!y.startsWith('ui')) || x.localeCompare(y));
  const css = await Promise.all(cssFiles.map(async (f) => `/* ${f} */\n${await readFile(path.join(root, 'src/content', f), 'utf8')}`));
  await writeFile(path.join(out, 'content.css'), css.join('\n\n'));
  // manifest.json is the single source; only include scripts that were actually built.
  const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
  await writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

async function main() {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const configs = [];
  for (const e of entries) {
    if (!(await exists(path.join(root, e.in)))) { console.log(`skip ${e.in} (not there yet)`); continue; }
    configs.push({ ...common, entryPoints: [path.join(root, e.in)], outfile: path.join(out, e.out), format: e.format, platform: 'browser', minify: !!e.minify });
  }
  await copyStatic();
  if (watch) {
    const ctxs = await Promise.all(configs.map((c) => esbuild.context(c)));
    await Promise.all(ctxs.map((c) => c.watch()));
    console.log('watching…');
  } else {
    await Promise.all(configs.map((c) => esbuild.build(c)));
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
