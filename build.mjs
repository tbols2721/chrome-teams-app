// Builds the extension into dist/. Usage: node build.mjs [--watch]
import { build, context } from 'esbuild';
import { cp, mkdir, readdir, readFile, rm } from 'node:fs/promises';

const watch = process.argv.includes('--watch');
const outdir = 'dist';

// esbuild keeps the comments of a package, and some have Unicode characters
// (the Claude SDK). A \uXXXX escape means the same in code and is plain ASCII.
const asciiPackages = {
  name: 'ascii-packages',
  setup(build) {
    build.onLoad({ filter: /[\\/]node_modules[\\/].*\.m?js$/ }, async (args) => {
      const text = await readFile(args.path, 'utf8');
      const contents = text.replace(/[^\x00-\x7f]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
      return { contents, loader: 'js' };
    });
  },
};

const common = {
  bundle: true,
  plugins: [asciiPackages],
  target: 'chrome116',
  // Chrome refuses a content script that has some Unicode characters, so the output is ASCII.
  charset: 'ascii',
  // The output is not minified, so that a reviewer can read it.
  minify: false,
  legalComments: 'none',
  logLevel: 'info',
};

// Content scripts cannot be ES modules, so they are single-file IIFE bundles.
const scripts = {
  ...common,
  format: 'iife',
  entryPoints: { 'content/main': 'src/content/main.ts', 'injected/observer': 'src/injected/observer.ts' },
  outdir,
};

const pages = {
  ...common,
  format: 'esm',
  // The side panel and the options page share one copy of the Claude SDK.
  splitting: true,
  chunkNames: 'chunks/[name]-[hash]',
  entryPoints: {
    'background/worker': 'src/background/worker.ts',
    'sidepanel/panel': 'src/sidepanel/panel.ts',
    'popup/popup': 'src/popup/popup.ts',
    'options/options': 'src/options/options.ts',
  },
  outdir,
};

const statics = [
  ['src/manifest.json', 'manifest.json'],
  ['LICENSE', 'licenses/Recap-Export-LICENSE'],
  ['node_modules/@anthropic-ai/sdk/LICENSE', 'licenses/anthropic-sdk-LICENSE'],
  ['node_modules/@anthropic-ai/sdk/LICENSE-MIT', 'licenses/anthropic-sdk-LICENSE-MIT'],
  ['node_modules/openai/LICENSE', 'licenses/openai-LICENSE'],
  ['node_modules/@opentelemetry/api/LICENSE', 'licenses/opentelemetry-api-LICENSE'],
  ['node_modules/@stablelib/base64/LICENSE', 'licenses/stablelib-base64-LICENSE'],
  ['node_modules/fast-sha256/LICENSE', 'licenses/fast-sha256-LICENSE'],
  ['third-party/standardwebhooks-1.3.0-LICENSE', 'licenses/standardwebhooks-LICENSE'],
  ['third-party/README.md', 'licenses/README.md'],
  ['src/managed-schema.json', 'managed-schema.json'],
  ['src/ui.css', 'ui.css'],
  ['src/icons', 'icons'],
  ['src/sidepanel/index.html', 'sidepanel/index.html'],
  ['src/popup/index.html', 'popup/index.html'],
  ['src/options/index.html', 'options/index.html'],
];

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });
await mkdir(`${outdir}/licenses`, { recursive: true });
for (const [from, to] of statics) await cp(from, `${outdir}/${to}`, { recursive: true });

if (watch) {
  for (const options of [scripts, pages]) await (await context(options)).watch();
  console.log('Watching. Static files are copied one time at the start.');
} else {
  await Promise.all([build(scripts), build(pages)]);
  // A guard: Chrome does not load a script that is not plain UTF-8 text.
  for (const file of await readdir(outdir, { recursive: true })) {
    if (!file.endsWith('.js')) continue;
    const text = await readFile(`${outdir}/${file}`, 'utf8');
    if (/[^\x00-\x7f]/.test(text)) throw new Error(`${file} has non-ASCII characters`);
  }
}
