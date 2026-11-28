// Regression harness for the spike: one case per design claim / review finding.
// usage: node verify.mjs [case-name ...]
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const RSBUILD = path.join(here, 'node_modules/@rsbuild/core/bin/rsbuild.js');
const WORK = path.join(here, '.verify');
const results = [];
// VE_PLUGIN=/abs/path/to/plugin/entry.js runs every case against another build of the plugin
// (e.g. packages/rsbuild-plugin-vanilla-extract/dist/index.js). Default: the spike.
const PLUGIN_ENTRY = process.env.VE_PLUGIN ? path.resolve(process.env.VE_PLUGIN) : path.join(here, 'plugin/index.mjs');
const PLUGIN_IMPORT = process.env.VE_PLUGIN ? pathToFileURL(PLUGIN_ENTRY).href : '../../plugin/index.mjs';

const check = (kase, name, ok, detail = '') => results.push({ kase, name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 400) });

function write(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    if (content === undefined) continue;
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
}

const CONFIG = (body = '{}', imports = '') => `import { defineConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from ${JSON.stringify(PLUGIN_IMPORT)};
${imports}
const extra = ${body};
export default defineConfig({ output: { minify: false }, ...extra, plugins: [...(extra.plugins ?? []), pluginVanillaExtract(extra.ve)] });
`;

function makeCase(name, files, { pkg = {}, config } = {}) {
  const dir = path.join(WORK, name);
  fs.rmSync(dir, { recursive: true, force: true });
  write(dir, {
    'package.json': JSON.stringify({ name, private: true, type: 'module', ...pkg }, null, 2),
    'rsbuild.config.mjs': config ?? CONFIG(),
    ...files,
  });
  return dir;
}

function build(dir, args = [], env = {}) {
  fs.rmSync(path.join(dir, 'dist'), { recursive: true, force: true });
  const r = spawnSync(process.execPath, [RSBUILD, 'build', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env } });
  return { ok: r.status === 0, log: r.stdout + r.stderr };
}

const readAll = (dir, ext) => {
  const out = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (p.endsWith(ext)) out.push(fs.readFileSync(p, 'utf8'));
    }
  };
  walk(dir);
  return out.join('\n');
};
const css = (dir) => readAll(path.join(dir, 'dist'), '.css');
const js = (dir, sub = 'dist') => readAll(path.join(dir, sub), '.js');
const count = (s, needle) => s.split(needle).length - 1;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Long-running process (watch / dev server) with a log we can wait on.
function startProc(dir, args) {
  const p = spawn(process.execPath, [RSBUILD, ...args], { cwd: dir, env: process.env });
  const proc = { log: '', p };
  p.stdout.on('data', (d) => (proc.log += d));
  p.stderr.on('data', (d) => (proc.log += d));
  proc.waitFor = async (re, n, timeout = 20000) => {
    const t = Date.now();
    while (Date.now() - t < timeout) {
      if ((proc.log.match(new RegExp(re, 'g')) ?? []).length >= n) return true;
      await sleep(100);
    }
    return false;
  };
  proc.stop = () => p.kill('SIGKILL');
  return proc;
}

const THEME = `import { createTheme, createVar } from '@vanilla-extract/css';
export const [themeClass, vars] = createTheme({ color: { brand: 'hotpink' }, space: { md: '12px' } });
export const themeVar = createVar();
`;
const BUTTON = `import { style, globalStyle } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars, themeClass } from './theme.css';
import { gap } from './tokens';
export const base = style({ padding: vars.space.md, color: vars.color.brand, margin: gap });
globalStyle(\`\${themeClass} \${base} > span\`, { fontWeight: 700 });
export const button = recipe({ base: [base], variants: { size: { sm: { fontSize: 12 }, lg: { fontSize: 20 } } }, defaultVariants: { size: 'sm' } });
`;
const APP = {
  'src/theme.css.ts': THEME,
  'src/button.css.ts': BUTTON,
  'src/tokens.ts': `export const gap = '3px';\n`,
  'src/index.ts': `import { themeClass } from './theme.css';
import { button } from './button.css';
document.body.className = themeClass;
document.body.innerHTML = \`<button class="\${button({ size: 'lg' })}"><span>hi</span></button>\`;
`,
};

const cases = {
  async 'basic-prod'() {
    const dir = makeCase('basic-prod', APP);
    const r = build(dir);
    check('basic-prod', 'build passes', r.ok, r.log);
    const c = css(dir);
    check('basic-prod', 'short ids, vars resolved', /\.[a-z0-9_]+ \{\n  --[a-z0-9_]+: hotpink/.test(c) && c.includes('margin: 3px'), c);
    check('basic-prod', 'recipe serialized via createRuntimeFn', js(dir).includes('createRuntimeFn'), '');
    check('basic-prod', 'theme rule emitted once (dedupe across importers)', count(c, 'hotpink') === 1, c);
    const pluginDir = path.dirname(PLUGIN_ENTRY);
    const plugin = fs.readdirSync(pluginDir).map((f) => /\.m?js$/.test(f) ? fs.readFileSync(path.join(pluginDir, f), 'utf8') : '').join('');
    check('basic-prod', 'plugin imports no @vanilla-extract/integration / babel / esbuild', !/integration|@babel|esbuild/.test(plugin.replace(/\/\/.*$/gm, '')), '');
  },

  async 'names-dev'() {
    const dir = makeCase('names-dev', {
      'src/theme.css.ts': THEME,
      'src/my.card.css.ts': `import { style, styleVariants, createVar, keyframes, fontFace } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars } from './theme.css';
const internal = style({ outline: 'none' });
export const accent = createVar();
export const spin = keyframes({ to: { transform: 'rotate(1turn)' } });
export const font = fontFace({ src: 'local("Arial")' });
export const root = style([internal, { vars: { [accent]: 'red' }, color: vars.color.brand, animation: \`\${spin} 1s\`, fontFamily: font }]);
export { root as alias };
export const explicit = style({ color: 'green' }, 'custom');
export const tone = styleVariants({ info: { color: 'blue' }, danger: [root, { color: accent }] });
export const width = styleVariants({ '1/2': { width: '50%' }, '0.5': { opacity: 0.5 } });
export const card = recipe({ base: [root], variants: { size: { sm: { fontSize: 12 } } }, compoundVariants: [{ variants: { size: 'sm' }, style: { letterSpacing: 1 } }] });
export default style({ color: 'black' });
`,
      'src/index.ts': `import * as s from './my.card.css';\nimport { themeVar } from './theme.css';\nconsole.log(s, themeVar);\n`,
    });
    const r = build(dir, ['--mode', 'development']);
    check('names-dev', 'build passes', r.ok, r.log);
    const c = css(dir);
    const j = js(dir);
    const expect = [
      ['root', /my_card_root__[0-9a-z]+/],
      ['spin', /my_card_spin__[0-9a-z]+/],
      ['font', /my_card_font__[0-9a-z]+/],
      ['explicit debugId kept', /my_card_custom__[0-9a-z]+/],
      ['styleVariants', /my_card_tone_info__[0-9a-z]+/],
      ['styleVariants special keys', /my_card_width_1_2__[0-9a-z]+/],
      ['styleVariants dotted key', /my_card_width_0_5__[0-9a-z]+/],
      ['recipe variant', /my_card_card_size_sm__[0-9a-z]+/],
      ['recipe compound', /my_card_card_compound_0__[0-9a-z]+/],
      ['createVar', /--accent__[0-9a-z]+/],
      ['theme contract var kept', /--color-brand__[0-9a-z]+/],
    ];
    for (const [label, re] of expect) {
      const m = c.match(re);
      const token = m?.[0].replace(/^--/, '');
      check('names-dev', `${label}: ${m?.[0] ?? re} in CSS and JS`, m && j.includes(token), `css match=${m?.[0]} js has=${token && j.includes(token)}`);
    }
    check('names-dev', 'createVar without declaration, letter-leading hash: var(--themeVar__…) in JS', /var\(--themeVar__[0-9a-z]+\)/.test(j), (j.match(/var\(--[^)]*\)/g) ?? []).join(' '));
    check('names-dev', 'alias does not steal the name (root, not alias)', !/my_card_alias__/.test(c + j), '');
    check('names-dev', 'unexported style keeps file prefix', /\.my_card__[0-9a-z]+ \{\n  outline: none/.test(c), c);
    check('names-dev', 'no escaped / dotted class names in CSS', !/\.[\w-]*\\/.test(c) && !/\.my\.card/.test(c), c);
    // Every debug class referenced from JS must exist in CSS, unless it is composition-only.
    const jsTokens = new Set((j.match(/my_card_[\w-]*__[0-9a-z]+/g) ?? []).filter((t) => !t.includes('_css_ts_') && !t.endsWith('__rspack')));
    const missing = [...jsTokens].filter((t) => !c.includes(t) && !/card_card__/.test(t));
    check('names-dev', 'JS class tokens all present in CSS', missing.length === 0, missing.join(' '));
  },

  async 'side-effects-false'() {
    const dir = makeCase(
      'side-effects-false',
      { ...APP, 'src/global.css.ts': `import { globalStyle } from '@vanilla-extract/css';\nglobalStyle('body', { margin: 0 });\n`, 'src/index.ts': `import './global.css';\n${APP['src/index.ts']}` },
      { pkg: { sideEffects: false } },
    );
    let pass = 0;
    let last = '';
    for (let i = 0; i < 5; i++) {
      const r = build(dir);
      if (r.ok) pass++;
      else last = r.log;
    }
    check('side-effects-false', '5/5 prod builds pass (no Rspack panic)', pass === 5, `${pass}/5 ${last}`);
    check('side-effects-false', 'side-effect-only globalStyle file kept', /body \{\n  margin: 0/.test(css(dir)), css(dir));
  },

  async watch() {
    const dir = makeCase('watch', APP);
    const w = startProc(dir, ['build', '--watch', '--mode', 'development']);
    const DONE = 'built in|build failed|Build errors';
    try {
      check('watch', 'initial build', await w.waitFor(DONE, 1), w.log);
      const steps = [
        ['edit .css.ts itself', 'src/button.css.ts', (s) => s.replace('fontSize: 20', 'fontSize: 22'), (c) => c.includes('font-size: 22px')],
        ['edit imported .css.ts', 'src/theme.css.ts', (s) => s.replace('hotpink', 'teal'), (c) => c.includes('teal') && !c.includes('hotpink')],
        ['edit plain ts dependency', 'src/tokens.ts', (s) => s.replace('3px', '7px'), (c) => c.includes('margin: 7px')],
        ['break .css.ts', 'src/button.css.ts', (s) => s.replace('export const base', 'export const base = ;\nexport const base2'), null],
        ['fix it again', 'src/button.css.ts', (s) => s.replace('export const base = ;\nexport const base2', 'export const base'), (c) => c.includes('font-size: 22px')],
      ];
      let n = 1;
      for (const [label, rel, edit, ok] of steps) {
        const p = path.join(dir, rel);
        fs.writeFileSync(p, edit(fs.readFileSync(p, 'utf8')));
        n++;
        const done = await w.waitFor(DONE, n);
        await sleep(300);
        const tail = w.log.split(/built in|build failed|Build errors/).slice(-2).join('|');
        if (ok) check('watch', label, done && ok(css(dir)) && !/importModule|Module executor stopped/.test(tail), tail);
        else check('watch', `${label} (reports an error)`, done && /error/i.test(tail), tail);
      }
    } finally {
      w.stop();
    }
  },

  async 'react-dev'() {
    const port = 30000 + Math.floor(Math.random() * 20000);
    const dir = makeCase(
      'react-dev',
      {
        ...APP,
        'src/index.tsx': `import { createRoot } from 'react-dom/client';
import { button } from './button.css';
createRoot(document.getElementById('root')!).render(<button className={button()}>hi</button>);
`,
        'src/index.ts': undefined,
      },
      { config: CONFIG(`{ plugins: [pluginReact()], server: { port: ${port} }, dev: { progressBar: false } }`, `import { pluginReact } from '@rsbuild/plugin-react';`) },
    );
    fs.rmSync(path.join(dir, 'src/index.ts'), { force: true });
    const d = startProc(dir, ['dev']);
    try {
      const ok = await d.waitFor('built in|Build errors|error', 1, 30000);
      check('react-dev', 'dev server compiles with plugin-react (no react-refresh in eval layer)', ok && !/error|react-refresh/i.test(d.log), d.log);
      const html = await fetch(`http://localhost:${port}/`).then((r) => r.text()).catch((e) => String(e));
      const href = html.match(/href="([^"]+\.css)"/)?.[1];
      const cssText = href ? await fetch(`http://localhost:${port}${href}`).then((r) => r.text()) : '';
      check('react-dev', 'served CSS contains debug class', /button_base__/.test(cssText), `${href} ${cssText.slice(0, 200)}`);
      fs.writeFileSync(path.join(dir, 'src/button.css.ts'), BUTTON.replace('fontSize: 20', 'fontSize: 24'));
      const again = await d.waitFor('built in|Build errors', 2, 20000);
      check('react-dev', 'rebuild after .css.ts edit', again && !/Build errors|importModule/.test(d.log), d.log.slice(-800));
    } finally {
      d.stop();
    }
  },

  // Rules added by other plugins (config time or from apply(), like ReactRefreshRspackPlugin)
  // must never run on modules evaluated in the eval layer (review B3).
  async 'layer-fence'() {
    const dir = makeCase(
      'layer-fence',
      {
        ...APP,
        'tripwire-loader.cjs': `module.exports = function (s) {
  if (this._module && this._module.layer) throw new Error('TRIPWIRE(' + this.getOptions().from + '): foreign rule ran in layer for ' + this.resourcePath);
  return s;
};`,
      },
      {
        config: CONFIG(`{ plugins: [pluginReact()], tools: { rspack: {
          module: { rules: [{ test: /\\.[jt]sx?$/, use: [{ loader: tripwire, options: { from: 'config' } }] }] },
          plugins: [{ apply(compiler) { compiler.options.module.rules.unshift({ test: /\\.[jt]sx?$/, use: [{ loader: tripwire, options: { from: 'apply' } }] }); } }],
        } } }`, `import { pluginReact } from '@rsbuild/plugin-react';\nimport path from 'node:path';\nconst tripwire = path.resolve('tripwire-loader.cjs');`),
      },
    );
    const r = build(dir, ['--mode', 'development']);
    check('layer-fence', 'config-time and apply()-time foreign rules stay out of the eval layer', r.ok && !/TRIPWIRE/.test(r.log), r.log);
  },

  async alias() {
    const dir = makeCase(
      'alias',
      {
        'tsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '~/*': ['./lib/*'] } } }),
        'lib/tokens2.ts': `export const radius = '5px';\n`,
        'src/tokens.ts': `export const gap = '9px';\n`,
        'src/box.css.ts': `import { style } from '@vanilla-extract/css';\nimport { gap } from '@/tokens';\nimport { radius } from '~/tokens2';\nexport const box = style({ margin: gap, borderRadius: radius });\n`,
        'src/index.ts': `import { box } from './box.css';\nconsole.log(box);\n`,
      },
      { config: CONFIG(`{ resolve: { alias: { '@': './src' } } }`) },
    );
    const r = build(dir);
    check('alias', 'source alias + tsconfig paths resolve inside the eval layer', r.ok && /margin: 9px/.test(css(dir)) && /border-radius: 5px/.test(css(dir)), r.log + css(dir));
  },

  async 'node-modules-lib'() {
    const dir = makeCase('node-modules-lib', {
      'node_modules/fake-ve-lib/package.json': JSON.stringify({ name: 'fake-ve-lib', type: 'module', sideEffects: false, exports: { './box.css.js': './box.css.js' } }),
      'node_modules/fake-ve-lib/box.css.js': `import { setFileScope, endFileScope } from '@vanilla-extract/css/fileScope';
import { style } from '@vanilla-extract/css';
setFileScope('src/box.css.ts', 'fake-ve-lib');
export const box = style({ color: 'rebeccapurple' });
endFileScope();
`,
      'src/panel.css.ts': `import { style } from '@vanilla-extract/css';\nimport { box } from 'fake-ve-lib/box.css.js';\nexport const panel = style([box, { padding: 1 }]);\n`,
      'src/index.ts': `import { panel } from './panel.css';\nimport { box } from 'fake-ve-lib/box.css.js';\nconsole.log(panel, box);\n`,
    });
    const w = startProc(dir, ['build', '--watch']);
    try {
      await w.waitFor('built in|Build errors', 1);
      check('node-modules-lib', 'library VE source evaluated (CSS present)', /#639/.test(css(dir)), w.log + css(dir));
      check('node-modules-lib', 'library rule emitted once', count(css(dir), '#639') === 1, css(dir));
      fs.writeFileSync(path.join(dir, 'src/panel.css.ts'), fs.readFileSync(path.join(dir, 'src/panel.css.ts'), 'utf8').replace('padding: 1', 'padding: 2'));
      await w.waitFor('built in|Build errors', 2);
      await sleep(300);
      check('node-modules-lib', 'library CSS survives editing its importer (review M2)', /#639/.test(css(dir)) && /padding: 2px/.test(css(dir)), css(dir));
    } finally {
      w.stop();
    }
  },

  async 'vendors-cachegroup'() {
    const dir = makeCase('vendors-cachegroup', APP, {
      config: CONFIG(`{ tools: { rspack: { optimization: { splitChunks: { chunks: 'all', cacheGroups: { vendors: { test: /[\\\\/]node_modules[\\\\/]/, name: 'vendors', enforce: true } } } } } } }`),
    });
    const r = build(dir);
    const cssDir = path.join(dir, 'dist/static/css');
    const files = fs.existsSync(cssDir) ? fs.readdirSync(cssDir) : [];
    const vendorCss = files.filter((f) => f.startsWith('vendors')).map((f) => fs.readFileSync(path.join(cssDir, f), 'utf8')).join('');
    check('vendors-cachegroup', 'VE CSS stays out of vendors.css (review M6)', r.ok && !/hotpink/.test(vendorCss) && /hotpink/.test(css(dir)), `${files.join(',')} ${r.log}`);
  },

  async assets() {
    const dir = makeCase('assets', {
      'assets/big.png': Buffer.alloc(9000, 7),
      'assets/small.png': Buffer.from('89504e470d0a1a0a', 'hex'),
      'src/styles/hero.css.ts': `import { style } from '@vanilla-extract/css';
import big from '../../assets/big.png';
import small from '../../assets/small.png';
export const hero = style({ backgroundImage: \`url(\${big}), url(\${small})\` });
export const bigUrl = big;
export const label = \`img:\${big}\`;
`,
      'src/index.ts': `import { hero, bigUrl, label } from './styles/hero.css';\nconsole.log(hero, bigUrl, label);\n`,
    });
    const r = build(dir);
    const c = css(dir);
    check('assets', 'asset above inline limit builds (review M5)', r.ok, r.log);
    check('assets', 'CSS url() points at emitted asset', /url\([^)]*static\/image\/big\.[0-9a-f]+\.png/.test(c), c);
    check('assets', 'small asset inlined as data URI', /url\("?data:image\/png;base64/.test(c), c);
    check('assets', 'JS export resolves to emitted asset URL', /static\/image\/big\.[0-9a-f]+\.png/.test(js(dir)) && !/__ve_asset_/.test(js(dir) + c), '');
  },

  async tla() {
    const dir = makeCase('tla', {
      'src/a.css.ts': `import { style } from '@vanilla-extract/css';\nawait Promise.resolve();\nexport const a = style({ color: 'red' });\n`,
      'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n`,
    });
    const r = build(dir);
    check('tla', 'top-level await fails with a clear message', !r.ok && /Top-level await is not supported/.test(r.log), r.log);
  },

  async 'build-cache'() {
    const dir = makeCase('build-cache', APP, { config: CONFIG(`{ performance: { buildCache: true }, ve: { identifiers: process.env.VE_IDENT } }`) });
    let r = build(dir, [], { VE_IDENT: 'short' });
    check('build-cache', 'cold build', r.ok, r.log);
    r = build(dir, [], { VE_IDENT: 'short' });
    check('build-cache', 'warm build', r.ok && /margin: 3px/.test(css(dir)), r.log);
    fs.writeFileSync(path.join(dir, 'src/tokens.ts'), `export const gap = '11px';\n`);
    r = build(dir, [], { VE_IDENT: 'short' });
    check('build-cache', 'tracked dependency edit invalidates', r.ok && /margin: 11px/.test(css(dir)), css(dir));
    r = build(dir, [], { VE_IDENT: 'debug' });
    check('build-cache', 'plugin option change invalidates (cacheDigest)', r.ok && /button_base__/.test(css(dir)), css(dir).slice(0, 300));
  },

  async circular() {
    const dir = makeCase('circular', {
      'src/styles/theme.css.ts': THEME,
      'src/styles/a.css.ts': `import { style } from '@vanilla-extract/css';\nimport { vars } from './index';\nexport const a = style({ color: vars.color.brand, zIndex: 3 });\n`,
      'src/styles/index.ts': `export * from './theme.css';\nexport * from './a.css';\n`,
      'src/index.ts': `import { a, themeClass } from './styles';\nconsole.log(a, themeClass);\n`,
    });
    const r = build(dir);
    check('circular', 'cycle through a barrel builds', r.ok, r.log);
    check('circular', 'no duplicated rules (review M4)', count(css(dir), 'z-index: 3') === 1 && count(css(dir), 'hotpink') === 1, css(dir));
  },

  async 'ssr-environments'() {
    const dir = makeCase(
      'ssr-environments',
      { ...APP, 'src/server.ts': `import { base } from './button.css';\nexport const cls = base;\n` },
      {
        config: CONFIG(`{ environments: {
          web: { source: { entry: { index: './src/index.ts' } } },
          node: { source: { entry: { server: './src/server.ts' } }, output: { target: 'node', distPath: { root: 'dist/server' } } },
        } }`),
      },
    );
    const r = build(dir);
    check('ssr-environments', 'web + node build', r.ok, r.log);
    const id = css(dir).match(/\.([a-z0-9_]+) \{\n  padding/)?.[1];
    const serverJs = js(dir, 'dist/server');
    check('ssr-environments', 'node bundle uses the same class name as web CSS', id && serverJs.includes(id), `id=${id}`);
    check('ssr-environments', 'node environment emits no CSS', !readAll(path.join(dir, 'dist/server'), '.css') && !/vanilla\.css/.test(serverJs), '');
  },

  // A composition without own rules that is used in a selector keeps its class in the export,
  // in web and node builds alike (review M1a #1).
  async 'selector-composition'() {
    const COMP = `import { style, globalStyle } from '@vanilla-extract/css';
const a = style({ color: 'red' });
export const usedInSelector = style([a]);
globalStyle(\`\${usedInSelector} span\`, { color: 'green' });
export const neverUsed = style([a]);
`;
    const dir = makeCase(
      'selector-composition',
      {
        'src/comp.css.ts': COMP,
        'src/index.ts': `import * as c from './comp.css';\nconsole.log(c);\n`,
        'src/server.ts': `import { usedInSelector } from './comp.css';\nexport const cls = usedInSelector;\n`,
      },
      {
        config: CONFIG(`{ environments: {
          web: { source: { entry: { index: './src/index.ts' } } },
          node: { source: { entry: { server: './src/server.ts' } }, output: { target: 'node', distPath: { root: 'dist/server' } } },
        } }`),
      },
    );
    const r = build(dir);
    check('selector-composition', 'build passes', r.ok, r.log);
    const used = css(dir).match(/\.([\w-]+) span \{/)?.[1];
    check('selector-composition', 'web JS keeps the class the selector uses', used && js(dir, 'dist/static').includes(used), `used=${used}`);
    check('selector-composition', 'node JS keeps it too', used && js(dir, 'dist/server').includes(used), `used=${used}`);
    const d = build(dir, ['--mode', 'development']);
    check('selector-composition', 'dev: used composition kept, unused one stripped', d.ok && /comp_usedInSelector__/.test(js(dir, 'dist/static')) && !/comp_neverUsed__/.test(js(dir, 'dist/static')), d.log);
  },

  // A workspace package (outside node_modules) whose style files use recipes and a
  // @vanilla-extract/* package the app itself cannot resolve (review M1a #2).
  async 'workspace-package'() {
    const dir = makeCase('workspace-package', {
      'packages/ui/package.json': JSON.stringify({ name: '@acme/ui', private: true, type: 'module', exports: { '.': './src/index.ts' } }),
      'packages/ui/node_modules/@vanilla-extract/private-tokens/package.json': JSON.stringify({ name: '@vanilla-extract/private-tokens', type: 'module', exports: './index.js' }),
      'packages/ui/node_modules/@vanilla-extract/private-tokens/index.js': `export const pad = 4;\n`,
      'packages/ui/src/button.css.ts': `import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { pad } from '@vanilla-extract/private-tokens';
export const root = style({ color: 'rebeccapurple' });
export const button = recipe({ base: { padding: pad }, variants: { size: { sm: { fontSize: 13 } } } });
`,
      'packages/ui/src/index.ts': `export { root, button } from './button.css';\n`,
      'src/index.ts': `import { root, button } from '@acme/ui';\nconsole.log(root, button({ size: 'sm' }));\n`,
    });
    fs.mkdirSync(path.join(dir, 'node_modules/@acme'), { recursive: true });
    fs.symlinkSync(path.join(dir, 'packages/ui'), path.join(dir, 'node_modules/@acme/ui'), 'dir');
    const r = build(dir);
    const c = css(dir);
    check('workspace-package', 'build passes', r.ok, r.log);
    check('workspace-package', 'package CSS present (recipes + package-local dependency)', /#639/.test(c) && /padding: 4px/.test(c) && /font-size: 13px/.test(c), c);
    check('workspace-package', 'recipe runtime serialized', js(dir).includes('createRuntimeFn'), '');
  },

  // An ES module that mentions require( in a comment is still treated as ESM (review M1a #4).
  async 'mixed-syntax'() {
    const dir = makeCase('mixed-syntax', {
      'src/mixed.css.ts': `import { style } from '@vanilla-extract/css';
// Note: do not use require() in this file. exports.foo is not a thing here.
export const box = style({ color: 'red' });
`,
      'src/index.ts': `import { box } from './mixed.css';\nconsole.log(box);\n`,
    });
    const r = build(dir, ['--mode', 'development']);
    check('mixed-syntax', 'debug names survive (ESM footer)', r.ok && /\.mixed_box__\w+ \{/.test(css(dir)) && /mixed_box__/.test(js(dir)), r.log + css(dir));
  },
};

const only = process.argv.slice(2);
for (const [name, fn] of Object.entries(cases)) {
  if (only.length && !only.includes(name)) continue;
  try {
    await fn();
  } catch (e) {
    check(name, 'harness error', false, e.stack);
  }
}
console.log(`plugin: ${PLUGIN_ENTRY}\n`);
let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.kase.padEnd(20)} ${r.name}${r.ok ? '' : `\n      ${r.detail.replace(/\n/g, '\n      ')}`}`);
}
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
