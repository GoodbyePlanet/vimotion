// Builds dist/chrome and dist/firefox from the same sources.
import * as esbuild from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const watch = process.argv.includes('--watch');
// The Web Store rejects a manifest with "key"; dev builds keep it for a stable extension ID.
const store = process.argv.includes('--store');
const pkg = JSON.parse(await readFile('package.json', 'utf8'));

const entryPoints = {
  content: 'src/content/index.ts',
  background: 'src/background.ts',
  options: 'src/options/options.ts',
  popup: 'src/popup/popup.ts',
};

const staticFiles = [
  ['src/content/content.css', 'content.css'],
  ['src/options/options.html', 'options.html'],
  ['src/options/options.css', 'options.css'],
  ['src/popup/popup.html', 'popup.html'],
  ['src/popup/popup.css', 'popup.css'],
  ['icons', 'icons'],
];

function merge(a, b) {
  const out = { ...a };

  for (const [k, v] of Object.entries(b)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && typeof a[k] === 'object' ? merge(a[k], v) : v;
  }

  return out;
}

async function writeStatic(browser) {
  const out = `dist/${browser}`;

  await mkdir(out, { recursive: true });

  for (const [from, to] of staticFiles) {
    await cp(from, `${out}/${to}`, { recursive: true });
  }

  const base = JSON.parse(await readFile('manifest.base.json', 'utf8'));
  const overlay = JSON.parse(await readFile(`manifest.${browser}.json`, 'utf8'));
  const manifest = { ...merge(base, overlay), version: pkg.version };

  if (store) {
    delete manifest.key;
  }

  await writeFile(`${out}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
}

const options = (browser) => ({
  entryPoints,
  outdir: `dist/${browser}`,
  bundle: true,
  format: 'iife',
  target: ['chrome120', 'firefox128'],
  sourcemap: watch ? 'inline' : false,
  minify: false,
  logLevel: 'info',
});

await rm('dist', { recursive: true, force: true });

for (const browser of ['chrome', 'firefox']) {
  await writeStatic(browser);

  if (watch) {
    const ctx = await esbuild.context(options(browser));

    await ctx.watch();
  } else {
    await esbuild.build(options(browser));
  }
}

if (watch) {
  console.log('Watching TypeScript. Re-run the build after changing HTML, CSS or manifests.');
}
