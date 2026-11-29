// `pnpm check:compat <rsbuild> <vanilla-extract-css>`: packs the plugin as it would be
// published and builds a small consumer project with it, on the given versions (or dist
// tags) of its peers, `@rsbuild/core` and `@vanilla-extract/css`. CI runs it at the lowest
// versions the peer ranges allow and at the latest releases:
//
//   pnpm check:compat 2.3.0 1.21.0
//   pnpm check:compat latest latest
//
// The consumer is built twice, for production and for development, each time with a web
// environment (the CSS) and a node one (the class names the JS exports, imported here).
// The checks: the build passes, the exported class names have the format of the mode
// (short or debug ids), each of them is a selector of the CSS, and the CSS holds the
// theme, the vars and the global style once. The project lives in a temporary directory,
// outside the workspace, so the lockfile, catalog and minimumReleaseAge of the repository
// do not apply to it.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { pnpm } from './pnpm.mjs';

const [rsbuildVersion, veVersion] = process.argv.slice(2);
if (!rsbuildVersion || !veVersion) {
  console.error('usage: node scripts/check-compat.mjs <@rsbuild/core version> <@vanilla-extract/css version>');
  process.exit(2);
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 've-compat-'));

const FILES = {
  'src/theme.css.ts': `import { createTheme } from '@vanilla-extract/css';
export const [themeClass, vars] = createTheme({ color: { brand: 'hotpink' }, space: { md: '12px' } });
`,
  'src/button.css.ts': `import { globalStyle, style } from '@vanilla-extract/css';
import { themeClass, vars } from './theme.css';
export const base = style({ padding: vars.space.md, color: vars.color.brand, margin: '3px' });
globalStyle(\`\${themeClass} \${base} > span\`, { fontWeight: 700 });
`,
  'src/index.ts': `import { base } from './button.css';
import { themeClass } from './theme.css';
document.body.className = themeClass;
document.body.innerHTML = \`<button class="\${base}"><span>hi</span></button>\`;
`,
  'src/server.ts': `export { base } from './button.css';
export { themeClass, vars } from './theme.css';
`,
  'rsbuild.config.mjs': `import { defineConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  plugins: [pluginVanillaExtract()],
  output: { minify: false },
  environments: {
    web: { source: { entry: { index: './src/index.ts' } } },
    node: {
      source: { entry: { index: './src/server.ts' } },
      output: { target: 'node', module: true, distPath: { root: 'dist/server' } },
    },
  },
});
`,
};

function fail(message, log = '') {
  console.error(`check-compat: ${message}`);
  if (log) console.error(log);
  process.exitCode = 1;
  throw new Error(message);
}

function check(condition, message, detail) {
  if (!condition) fail(message, detail);
}

const read = (rel) => fs.readFileSync(path.join(WORK, rel), 'utf8');
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function buildAndCheck(mode) {
  const bin = path.join(WORK, 'node_modules/@rsbuild/core/bin/rsbuild.js');
  fs.rmSync(path.join(WORK, 'dist'), { recursive: true, force: true });
  const r = spawnSync(process.execPath, [bin, 'build', '--mode', mode], { cwd: WORK, encoding: 'utf8' });
  const log = `${r.stdout}${r.stderr}`;
  check(r.status === 0, `${mode} build failed`, log);

  const cssDir = path.join(WORK, 'dist/static/css');
  const css = fs
    .readdirSync(cssDir)
    .filter((f) => f.endsWith('.css'))
    .map((f) => fs.readFileSync(path.join(cssDir, f), 'utf8'))
    .join('\n');
  const ns = await import(`${pathToFileURL(path.join(WORK, 'dist/server/index.js')).href}?${mode}`);

  // Short ids in production, `<file>_<export>__<hash>` (the debug ids) in development.
  const id = mode === 'production' ? /^[a-z0-9_]+$/ : /^button_base__[a-z0-9]+$/;
  check(id.test(ns.base), `${mode}: unexpected class name for \`base\`: ${ns.base}`);
  check(/^[\w-]+$/.test(ns.themeClass), `${mode}: unexpected theme class: ${ns.themeClass}`);
  const brand = /^var\(--([\w-]+)\)$/.exec(ns.vars?.color?.brand)?.[1];
  check(brand, `${mode}: unexpected theme var: ${ns.vars?.color?.brand}`);

  const expectations = [
    [new RegExp(`\\.${escape(ns.themeClass)} \\{[^}]*--${escape(brand)}: hotpink`), 'the theme class sets the var'],
    [new RegExp(`\\.${escape(ns.base)} \\{[^}]*color: var\\(--${escape(brand)}\\)`), 'the style reads the var'],
    [new RegExp(`\\.${escape(ns.base)} \\{[^}]*margin: 3px`), 'the style rule'],
    [
      new RegExp(`\\.${escape(ns.themeClass)} \\.${escape(ns.base)} > span \\{[^}]*font-weight: 700`),
      'the global style',
    ],
  ];
  for (const [re, what] of expectations) check(re.test(css), `${mode}: ${what} is missing from the CSS`, css);
  check(css.split('hotpink').length === 2, `${mode}: the theme is emitted more than once`, css);
  // The node environment emits no CSS of its own.
  check(!fs.existsSync(path.join(WORK, 'dist/server/static/css')), `${mode}: CSS emitted for the node build`);
  console.log(`check-compat: ${mode} OK (${ns.base}, ${ns.themeClass})`);
}

try {
  console.log(`check-compat: packing the plugin into ${WORK}`);
  pnpm(['--filter', 'rsbuild-plugin-vanilla-extract', 'pack', '--pack-destination', WORK], ROOT);
  const tarball = fs.readdirSync(WORK).find((f) => f.endsWith('.tgz'));
  check(tarball, 'no tarball packed');

  const { packageManager } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const [rel, content] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(WORK, rel)), { recursive: true });
    fs.writeFileSync(path.join(WORK, rel), content);
  }
  fs.writeFileSync(
    path.join(WORK, 'package.json'),
    `${JSON.stringify(
      {
        name: 've-compat',
        private: true,
        type: 'module',
        // The pnpm of the repository, so that pnpm does not resolve another one.
        packageManager,
        devDependencies: {
          '@rsbuild/core': rsbuildVersion,
          '@vanilla-extract/css': veVersion,
          'rsbuild-plugin-vanilla-extract': `file:./${tarball}`,
        },
      },
      null,
      2,
    )}\n`,
  );
  // A workspace of its own: the settings of the repository do not reach it. Latest means
  // latest here, also a release of today.
  fs.writeFileSync(path.join(WORK, 'pnpm-workspace.yaml'), 'minimumReleaseAge: 0\nallowBuilds:\n  core-js: false\n');
  pnpm(['install', '--no-frozen-lockfile'], WORK);

  const installed = (name) =>
    JSON.parse(fs.readFileSync(path.join(WORK, 'node_modules', name, 'package.json'), 'utf8')).version;
  console.log(
    `check-compat: @rsbuild/core@${installed('@rsbuild/core')}, @vanilla-extract/css@${installed('@vanilla-extract/css')}`,
  );

  await buildAndCheck('production');
  await buildAndCheck('development');
  console.log('check-compat: OK');
} catch (error) {
  if (!process.exitCode) {
    console.error(error);
    process.exitCode = 1;
  }
} finally {
  fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
