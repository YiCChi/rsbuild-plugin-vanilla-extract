// `pnpm check:compat <rsbuild> <vanilla-extract-css> [rslib]`: packs the plugin as it would
// be published and builds consumer projects with it on the given versions (or dist tags)
// of its peers (`@rsbuild/core`, `@vanilla-extract/css`) and `@rslib/core`. CI runs it at
// the lowest versions the peer ranges allow and at the latest releases:
//
//   pnpm check:compat 2.3.0 1.17.1
//   pnpm check:compat latest latest
//
// Builds:
// 1. An Rsbuild app (production and development, web + node environments) exercising
//    createTheme, style, globalStyle, @vanilla-extract/recipes, and
//    @vanilla-extract/sprinkles.
// 2. An Rslib bundleless library (`bundle: false`) in a separate install so `@rslib/core`
//    cannot skew `@rsbuild/core` in the app check.
//
// Projects live in a temporary directory outside the workspace, so the lockfile, catalog,
// and minimumReleaseAge of the repository do not apply to them.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { pnpm } from './pnpm.mjs';

const [rsbuildVersion, veVersion, rslibVersionArg] = process.argv.slice(2);
if (!rsbuildVersion || !veVersion) {
  console.error(
    'usage: node scripts/check-compat.mjs <@rsbuild/core version> <@vanilla-extract/css version> [@rslib/core version]',
  );
  process.exit(2);
}
const rslibVersion = rslibVersionArg ?? (rsbuildVersion === 'latest' ? 'latest' : '1.1.0');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 've-compat-'));
const APP_DIR = path.join(WORK, 'app');
const RSLIB_DIR = path.join(WORK, 'rslib');

const APP_FILES = {
  'src/theme.css.ts': `import { createTheme } from '@vanilla-extract/css';
export const [themeClass, vars] = createTheme({ color: { brand: 'hotpink' }, space: { md: '12px' } });
`,
  'src/sprinkles.css.ts': `import { createSprinkles, defineProperties } from '@vanilla-extract/sprinkles';
const responsiveProperties = defineProperties({
  properties: { padding: { md: '12px', lg: '24px' } },
});
export const sprinkles = createSprinkles(responsiveProperties);
`,
  'src/button.css.ts': `import { globalStyle, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { sprinkles } from './sprinkles.css';
import { themeClass, vars } from './theme.css';
export const base = style({ padding: vars.space.md, color: vars.color.brand, margin: '3px' });
globalStyle(\`\${themeClass} \${base} > span\`, { fontWeight: 700 });
export const buttonRecipe = recipe({
  base: [base, sprinkles({ padding: 'md' })],
  variants: { size: { sm: { fontSize: 12 }, lg: { fontSize: 20 } } },
  defaultVariants: { size: 'sm' },
});
`,
  'src/index.ts': `import { buttonRecipe } from './button.css';
import { sprinkles } from './sprinkles.css';
import { themeClass } from './theme.css';
document.body.className = themeClass;
document.body.innerHTML = \`<button class="\${buttonRecipe({ size: 'lg' })} \${sprinkles({ padding: 'lg' })}"><span>hi</span></button>\`;
`,
  'src/server.ts': `export { base, buttonRecipe } from './button.css';
export { sprinkles } from './sprinkles.css';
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

const RSLIB_FILES = {
  'src/theme.css.ts': `import { createTheme } from '@vanilla-extract/css';
export const [themeClass, vars] = createTheme({ color: { brand: 'hotpink' }, space: { md: '12px' } });
`,
  'src/button.css.ts': `import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars } from './theme.css';
export const label = style({ color: vars.color.brand, padding: vars.space.md });
export const button = recipe({
  base: label,
  variants: { size: { sm: { fontSize: 12 }, lg: { fontSize: 20 } } },
});
`,
  'src/index.ts': `export { button, label } from './button.css';
export { themeClass, vars } from './theme.css';
`,
  'rslib.config.mjs': `import { defineConfig } from '@rslib/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';

export default defineConfig({
  lib: [{ format: 'esm', bundle: false, dts: false }],
  output: { target: 'web', minify: false },
  plugins: [pluginVanillaExtract()],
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

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function writeProject(dir, name, files, packageManager, devDependencies) {
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    `${JSON.stringify({ name, private: true, type: 'module', packageManager, devDependencies }, null, 2)}\n`,
  );
  // A workspace of its own: the settings of the repository do not reach it. Latest means
  // latest here, also a release of today.
  fs.writeFileSync(path.join(dir, 'pnpm-workspace.yaml'), 'minimumReleaseAge: 0\nallowBuilds:\n  core-js: false\n');
  pnpm(['install', '--no-frozen-lockfile'], dir);
}

const installed = (dir, name) =>
  JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', name, 'package.json'), 'utf8')).version;

async function buildAndCheckApp(mode) {
  const bin = path.join(APP_DIR, 'node_modules/@rsbuild/core/bin/rsbuild.js');
  fs.rmSync(path.join(APP_DIR, 'dist'), { recursive: true, force: true });
  const r = spawnSync(process.execPath, [bin, 'build', '--mode', mode], { cwd: APP_DIR, encoding: 'utf8' });
  const log = `${r.stdout}${r.stderr}`;
  check(r.status === 0, `${mode} build failed`, log);

  const cssDir = path.join(APP_DIR, 'dist/static/css');
  const css = fs
    .readdirSync(cssDir)
    .filter((f) => f.endsWith('.css'))
    .map((f) => fs.readFileSync(path.join(cssDir, f), 'utf8'))
    .join('\n');
  const ns = await import(`${pathToFileURL(path.join(APP_DIR, 'dist/server/index.js')).href}?${mode}`);

  // Short ids in production, `<file>_<export>__<hash>` (the debug ids) in development.
  const id = mode === 'production' ? /^[a-z0-9_]+$/ : /^button_base__[a-z0-9]+$/;
  check(id.test(ns.base), `${mode}: unexpected class name for \`base\`: ${ns.base}`);
  check(/^[\w-]+$/.test(ns.themeClass), `${mode}: unexpected theme class: ${ns.themeClass}`);
  const brand = /^var\(--([\w-]+)\)$/.exec(ns.vars?.color?.brand)?.[1];
  check(brand, `${mode}: unexpected theme var: ${ns.vars?.color?.brand}`);

  check(typeof ns.buttonRecipe === 'function', `${mode}: buttonRecipe is not a function`);
  const lgClasses = ns.buttonRecipe({ size: 'lg' }).split(' ').filter(Boolean);
  const lgVariant = lgClasses.at(-1);
  check(lgVariant, `${mode}: buttonRecipe({ size: 'lg' }) returned empty classes`);

  check(typeof ns.sprinkles === 'function', `${mode}: sprinkles is not a function`);
  const sprinkleClass = ns.sprinkles({ padding: 'lg' }).trim();
  check(sprinkleClass, `${mode}: sprinkles({ padding: 'lg' }) returned empty class`);

  const expectations = [
    [new RegExp(`\\.${escape(ns.themeClass)} \\{[^}]*--${escape(brand)}: hotpink`), 'the theme class sets the var'],
    [new RegExp(`\\.${escape(ns.base)} \\{[^}]*color: var\\(--${escape(brand)}\\)`), 'the style reads the var'],
    [new RegExp(`\\.${escape(ns.base)} \\{[^}]*margin: 3px`), 'the style rule'],
    [
      new RegExp(`\\.${escape(ns.themeClass)} \\.${escape(ns.base)} > span \\{[^}]*font-weight: 700`),
      'the global style',
    ],
    [new RegExp(`\\.${escape(lgVariant)} \\{[^}]*font-size: 20px`), 'the recipe variant rule'],
    [new RegExp(`\\.${escape(sprinkleClass)} \\{[^}]*padding: 24px`), 'the sprinkles rule'],
  ];
  for (const [re, what] of expectations) check(re.test(css), `${mode}: ${what} is missing from the CSS`, css);
  check(css.split('hotpink').length === 2, `${mode}: the theme is emitted more than once`, css);
  // The node environment emits no CSS of its own.
  check(!fs.existsSync(path.join(APP_DIR, 'dist/server/static/css')), `${mode}: CSS emitted for the node build`);
  console.log(`check-compat: app ${mode} OK (${ns.base}, ${ns.themeClass})`);
}

function buildAndCheckRslib() {
  const bin = path.join(RSLIB_DIR, 'node_modules/@rslib/core/bin/rslib.js');
  fs.rmSync(path.join(RSLIB_DIR, 'dist'), { recursive: true, force: true });
  const r = spawnSync(process.execPath, [bin, 'build'], { cwd: RSLIB_DIR, encoding: 'utf8' });
  const log = `${r.stdout}${r.stderr}`;
  check(r.status === 0, 'rslib bundleless build failed', log);

  const readDist = (rel) => {
    const p = path.join(RSLIB_DIR, 'dist', rel);
    check(fs.existsSync(p), `rslib: missing dist/${rel}`, log);
    return fs.readFileSync(p, 'utf8');
  };
  const themeCss = readDist('theme_css.css');
  const buttonCss = readDist('button_css.css');
  const buttonJs = readDist('button_css.js');
  const indexJs = readDist('index.js');

  const themeImportAt = buttonJs.indexOf('./theme_css.css');
  const buttonImportAt = buttonJs.indexOf('./button_css.css');
  check(
    themeImportAt !== -1 && buttonImportAt !== -1 && themeImportAt < buttonImportAt,
    'rslib: button_css.js must import ./theme_css.css before ./button_css.css',
    buttonJs,
  );
  check(indexJs.includes('./button_css.js'), 'rslib: index.js does not import ./button_css.js', indexJs);
  check(!indexJs.includes('button.css.js'), 'rslib: index.js still imports button.css.js', indexJs);
  check(themeCss.split('hotpink').length === 2, 'rslib: theme_css.css does not define hotpink once', themeCss);
  check(!buttonCss.includes('hotpink'), 'rslib: button_css.css duplicated theme CSS', buttonCss);
  check(/font-size:\s*20px/.test(buttonCss), 'rslib: button_css.css is missing recipe variant CSS', buttonCss);
  console.log('check-compat: rslib bundleless OK');
}

try {
  console.log(`check-compat: packing the plugin into ${WORK}`);
  pnpm(['--filter', 'rsbuild-plugin-vanilla-extract', 'pack', '--pack-destination', WORK], ROOT);
  const tarball = fs.readdirSync(WORK).find((f) => f.endsWith('.tgz'));
  check(tarball, 'no tarball packed');

  const { packageManager } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

  writeProject(APP_DIR, 've-compat-app', APP_FILES, packageManager, {
    '@rsbuild/core': rsbuildVersion,
    '@vanilla-extract/css': veVersion,
    '@vanilla-extract/recipes': 'latest',
    '@vanilla-extract/sprinkles': 'latest',
    'rsbuild-plugin-vanilla-extract': `file:../${tarball}`,
  });
  console.log(
    `check-compat: app @rsbuild/core@${installed(APP_DIR, '@rsbuild/core')}, @vanilla-extract/css@${installed(APP_DIR, '@vanilla-extract/css')}, recipes@${installed(APP_DIR, '@vanilla-extract/recipes')}, sprinkles@${installed(APP_DIR, '@vanilla-extract/sprinkles')}`,
  );
  await buildAndCheckApp('production');
  await buildAndCheckApp('development');

  writeProject(RSLIB_DIR, 've-compat-rslib', RSLIB_FILES, packageManager, {
    '@rslib/core': rslibVersion,
    '@vanilla-extract/css': veVersion,
    '@vanilla-extract/recipes': 'latest',
    'rsbuild-plugin-vanilla-extract': `file:../${tarball}`,
  });
  console.log(
    `check-compat: rslib @rslib/core@${installed(RSLIB_DIR, '@rslib/core')}, @vanilla-extract/css@${installed(RSLIB_DIR, '@vanilla-extract/css')}`,
  );
  buildAndCheckRslib();

  console.log('check-compat: OK');
} catch (error) {
  if (!process.exitCode) {
    console.error(error);
    process.exitCode = 1;
  }
} finally {
  fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
