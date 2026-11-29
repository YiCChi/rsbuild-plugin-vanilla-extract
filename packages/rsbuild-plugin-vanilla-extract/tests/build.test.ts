// End-to-end through Rsbuild's JS API with the built plugin (dist/). Each case
// reproduces a defect found in review; see the comments for the item numbers.
import fs from 'node:fs';
import path from 'node:path';
import hash from '@emotion/hash';
import {
  createLogger,
  createRsbuild,
  type ModifyRspackConfigUtils,
  type RsbuildConfig,
  type RsbuildPlugin,
  type Rspack,
} from '@rsbuild/core';
import { afterAll, describe, expect, test } from '@rstest/core';
import { build, installed, loadPlugin, makeFixture, readAll, removeFixtures, veLinks } from './helpers/build';

afterAll(removeFixtures);

const COMP = `import { style, globalStyle } from '@vanilla-extract/css';
const a = style({ color: 'red' });
// composition without own rules, used in a selector: must stay in the export
export const usedInSelector = style([a]);
globalStyle(\`\${usedInSelector} span\`, { color: 'green' });
// composition without own rules, never used in a selector: stripped
export const neverUsed = style([a]);
export const parent = style({ selectors: { [\`\${usedInSelector} &\`]: { color: 'blue' } } });
`;
const expose = (key: string, mod: string) =>
  `import * as m from '${mod}';\n(globalThis as any)[${JSON.stringify(key)}] = JSON.parse(JSON.stringify(m));\n`;

describe('compositions used in selectors (review item 1, 5)', () => {
  test('prod: the export keeps the composition class that the CSS selector uses', async () => {
    const dir = makeFixture(
      'comp-prod',
      { 'src/comp.css.ts': COMP, 'src/index.ts': expose('COMP', './comp.css') },
      veLinks(),
    );
    const out = await build(dir, { mode: 'production' });
    const css = out.css();
    const used = /\.([\w-]+) span \{/.exec(css)?.[1];
    expect(used).toBeTruthy();
    expect(out.js()).toContain(used);
  });

  test('dev: unused compositions are stripped, used ones kept', async () => {
    const dir = makeFixture(
      'comp-dev',
      { 'src/comp.css.ts': COMP, 'src/index.ts': expose('COMP', './comp.css') },
      veLinks(),
    );
    const out = await build(dir, { mode: 'development' });
    expect(out.css()).toMatch(/\.comp_usedInSelector__\w+ span \{/);
    expect(out.js()).toMatch(/comp_usedInSelector__\w+ comp__\w+/);
    expect(out.js()).not.toMatch(/comp_neverUsed__/);
  });

  test('SSR: the node build exports the same class strings as the web build', async () => {
    const dir = makeFixture(
      'comp-ssr',
      {
        'src/comp.css.ts': COMP,
        'src/index.ts': expose('COMP_WEB', './comp.css'),
        'src/server.ts': expose('COMP_NODE', './comp.css'),
      },
      veLinks(),
    );
    const out = await build(dir, {
      mode: 'production',
      environments: {
        web: { source: { entry: { index: './src/index.ts' } } },
        node: {
          source: { entry: { server: './src/server.ts' } },
          output: { target: 'node', distPath: { root: 'dist/server' } },
        },
      },
    });
    const web = out.css();
    const used = /\.([\w-]+) span \{/.exec(web)?.[1] as string;
    expect(used).toBeTruthy();
    const node = (await out.run('dist/server/server.js', 'COMP_NODE')) as Record<string, string>;
    expect(node.usedInSelector?.split(' ')).toContain(used);
    expect(out.css('dist/server')).toBe('');
    expect(out.js('dist')).toContain(node.usedInSelector);
    expect(out.js('dist')).toContain(node.neverUsed);
  });
});

describe('workspace packages (review item 2)', () => {
  test('a workspace package using recipes builds when the app cannot resolve @vanilla-extract/recipes', async () => {
    const dir = makeFixture(
      'mono',
      {
        'ui/package.json': JSON.stringify({
          name: '@acme/ui',
          private: true,
          type: 'module',
          exports: { '.': './src/index.ts' },
        }),
        'ui/src/button.css.ts': `import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
export const root = style({ color: 'red' });
export const button = recipe({ base: { padding: 4 }, variants: { size: { sm: { fontSize: 12 } } } });
`,
        'ui/src/index.ts': `export { root, button } from './button.css';\n`,
        'app/package.json': JSON.stringify({ name: 'web', private: true, type: 'module' }),
        'app/src/index.ts': `import { root, button } from '@acme/ui';\n(globalThis as any).MONO = [root, button({ size: 'sm' })];\n`,
      },
      {
        'app/node_modules/@vanilla-extract/css': installed('@vanilla-extract/css'),
        'ui/node_modules/@vanilla-extract/css': installed('@vanilla-extract/css'),
        'ui/node_modules/@vanilla-extract/recipes': installed('@vanilla-extract/recipes'),
      },
    );
    makeFixture.link(`${dir}/app/node_modules/@acme/ui`, `${dir}/ui`);
    const out = await build(`${dir}/app`, { mode: 'production' });
    expect(out.css()).toMatch(/color: red/);
    expect(out.css()).toMatch(/font-size: 12px/);
    expect(out.js()).toContain('createRuntimeFn');
  });

  test('falls back to the plugin’s own @vanilla-extract/css when the project has none', async () => {
    const dir = makeFixture('no-ve', {
      'src/a.css.ts': `import { style } from '@vanilla-extract/css';\nexport const a = style({ color: 'teal' });\n`,
      'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n`,
    });
    const out = await build(dir, { mode: 'production' });
    expect(out.css()).toMatch(/color: teal/);
  });
});

describe('module syntax detection (review item 4)', () => {
  test('an ES module that mentions require() in a comment keeps its debug names', async () => {
    const dir = makeFixture(
      'mixed',
      {
        'src/mixed.css.ts': `import { style } from '@vanilla-extract/css';
// Note: do not use require() in this file.
export const box = style({ color: 'red' });
`,
        'src/index.ts': expose('MIXED', './mixed.css'),
      },
      veLinks(),
    );
    const out = await build(dir, { mode: 'development' });
    expect(out.css()).toMatch(/\.mixed_box__\w+ \{/);
    expect(out.js()).toMatch(/mixed_box__\w+/);
  });
});

describe('CommonJS style files (conformance: supplemental/cjs)', () => {
  // Upstream evaluates the file and serializes `module.exports`. `import * as ns` of a
  // CommonJS module also has `default` (= module.exports): it must not become an
  // `export default` of the compiled style module.
  test.each(['production', 'development'] as const)('%s: named exports only, as module.exports has', async (mode) => {
    const dir = makeFixture(
      `cjs-${mode}`,
      {
        'src/styles.css.js': `const { style } = require('@vanilla-extract/css');
exports.box = style({ color: 'red' });
exports.label = style({ color: 'blue' });
`,
        'src/index.ts': `import * as m from './styles.css.js';
(globalThis as any).CJS = { keys: Object.keys(m).sort(), box: m.box, label: (m as any).label };
`,
      },
      veLinks(),
    );
    const out = await build(dir, {
      mode,
      environments: { node: { output: { target: 'node', distPath: { root: 'dist/server' } } } },
    });
    const r = (await out.run('dist/server/index.js', 'CJS')) as { keys: string[]; box: string; label: string };
    expect(r.keys).toEqual(['box', 'label']);
    expect(r.box).toMatch(mode === 'development' ? /^styles_box__\w+$/ : /^_?\w+$/);
    expect(out.js('dist/server')).not.toContain('__default__');
  });

  test('a CommonJS module compiled from ESM keeps its `default`, as upstream serializes it', async () => {
    const dir = makeFixture(
      'cjs-esmodule',
      {
        'src/styles.css.js': `Object.defineProperty(exports, '__esModule', { value: true });
const { style } = require('@vanilla-extract/css');
exports.box = style({ color: 'red' });
exports.default = style({ color: 'blue' });
`,
        'src/index.ts': `import * as m from './styles.css.js';
(globalThis as any).CJS_ESM = { keys: Object.keys(m).sort(), def: (m as any).default };
`,
      },
      veLinks(),
    );
    const out = await build(dir, {
      mode: 'production',
      environments: { node: { output: { target: 'node', distPath: { root: 'dist/server' } } } },
    });
    const r = (await out.run('dist/server/index.js', 'CJS_ESM')) as { keys: string[]; def: string };
    expect(r.keys).toEqual(['box', 'default']);
    expect(typeof r.def).toBe('string');
  });
});

describe('exported values (review items 6, 7, 8)', () => {
  const KEYS = `import { style, createVar, createThemeContract, createGlobalTheme, assignVars } from '@vanilla-extract/css';
export const accent = createVar();
export const vars = createThemeContract({ color: null });
export const cls = style({ color: accent });
export const inlineVars = { [accent]: 'red', [vars.color]: 'blue' };
export const assigned = assignVars(vars, { color: 'black' });
export const byClass = { [cls]: 'meta' };
export const flat = createGlobalTheme(':root', { foo: 'bar' });
const shared = { a: 1 };
export const one = shared;
export const two = shared;
export const nested = { shared };
`;

  test('dev: object keys are renamed, contract vars keep their path, shared objects keep identity', async () => {
    const dir = makeFixture(
      'keys',
      {
        'src/keys.css.ts': KEYS,
        'src/index.ts': `import * as m from './keys.css';
(globalThis as any).KEYS = { ns: JSON.parse(JSON.stringify(m)), same: m.one === m.two, nested: m.nested.shared === m.one };
`,
      },
      veLinks(),
    );
    const out = await build(dir, {
      mode: 'development',
      environments: {
        web: {},
        node: { output: { target: 'node', distPath: { root: 'dist/server' } } },
      },
    });
    const css = out.css('dist/static');
    const r = (await out.run('dist/server/index.js', 'KEYS')) as {
      ns: Record<string, any>;
      same: boolean;
      nested: boolean;
    };
    const accent = /^var\(--([\w-]+)\)$/.exec(r.ns.accent)?.[1] as string;
    expect(accent).toMatch(/^accent__\w+$/);
    expect(Object.keys(r.ns.inlineVars)).toEqual([r.ns.accent, r.ns.vars.color]);
    expect(Object.keys(r.ns.byClass)).toEqual([r.ns.cls]);
    expect(css).toContain(`--${accent}`);
    expect(css).toContain(`.${r.ns.cls}`);
    // Contract vars keep the debugId VE gave them, single-level keys included.
    expect(r.ns.vars.color).toMatch(/^var\(--color__\w+\)$/);
    expect(r.ns.flat.foo).toMatch(/^var\(--foo__\w+\)$/);
    expect(css).toMatch(/--foo__\w+: bar/);
    expect(css).not.toMatch(/--flat_foo__|--vars_color__/);
    expect(r.same).toBe(true);
    expect(r.nested).toBe(true);
  });
});

describe('when CSS is emitted (review item 9: same rule as Rsbuild, emitCss ?? target === "web")', () => {
  const files = {
    'src/a.css.ts': `import { style } from '@vanilla-extract/css';\nexport const a = style({ color: 'olive' });\n`,
    'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n`,
  };

  test.each([
    ['web', {}, true],
    ['web, emitCss: false', { output: { emitCss: false } }, false],
    ['web-worker', { output: { target: 'web-worker' } }, false],
    ['node', { output: { target: 'node' } }, false],
    ['node, emitCss: true', { output: { target: 'node', emitCss: true } }, true],
  ] as const)('%s', async (_label, env, emits) => {
    const dir = makeFixture('emit', files, veLinks());
    const out = await build(dir, { mode: 'development', ...(env as object) });
    expect(/color: olive/.test(out.css())).toBe(emits);
    // No virtual CSS module is requested when no CSS is emitted.
    expect(out.js().includes('.vanilla.css')).toBe(emits);
  });
});

describe('resolving @vanilla-extract/css (review item 2)', () => {
  test('a readable error when neither the project nor the plugin can resolve it', async () => {
    const { resolveVanillaExtract } = await import('../src/store');
    const dir = makeFixture('nowhere', {});
    expect(() => resolveVanillaExtract(dir, `${dir}/fake-plugin/index.js`)).toThrow(
      /Cannot resolve "@vanilla-extract\/css" from .*Install it in your project/,
    );
  });
});

describe('externals of the output stay out of the eval layer (M2b: Rslib autoExternal)', () => {
  // Rslib externalizes the package's dependencies, Rstest externalizes node_modules.
  // Applied in the eval layer, such an external leaves a reference that nothing defines
  // ("__rspack_external__... is not defined", "require is not defined").
  const files = {
    'src/button.css.ts': `import { recipe } from '@vanilla-extract/recipes';
export const button = recipe({ base: { color: 'teal' }, variants: { size: { sm: { fontSize: 12 } } } });
`,
    'src/index.ts': `import { button } from './button.css';\nexport const cls = button({ size: 'sm' });\n`,
  };
  const recipes = '@vanilla-extract/recipes';
  const promised = async ({ request }: { request?: string }) =>
    request?.startsWith(recipes) ? `module ${request}` : undefined;
  const callback = ({ request }: { request?: string }, cb: (err?: Error, value?: string) => void) =>
    request?.startsWith(recipes) ? cb(undefined, `module ${request}`) : cb();

  test.each([
    ['string', [recipes, `${recipes}/createRuntimeFn`]],
    ['RegExp', /^@vanilla-extract\/recipes/],
    ['object', { [recipes]: `module ${recipes}`, [`${recipes}/createRuntimeFn`]: `module ${recipes}/createRuntimeFn` }],
    ['function (callback)', callback],
    ['function (promise)', promised],
    [
      'object with byLayer',
      {
        byLayer: {
          default: {
            [recipes]: `module ${recipes}`,
            [`${recipes}/createRuntimeFn`]: `module ${recipes}/createRuntimeFn`,
          },
        },
      },
    ],
  ] as const)('%s', async (_label, externals) => {
    const dir = makeFixture('externals', files, veLinks());
    const out = await build(dir, {
      mode: 'production',
      source: { entry: { index: './src/index.ts' } },
      output: { target: 'node', module: true, externals: externals as never },
    });
    // The output keeps the external; the layer bundled recipes to evaluate the style file.
    expect(out.js()).toMatch(/from ["']@vanilla-extract\/recipes\/createRuntimeFn["']/);
    expect(out.js()).toMatch(/defaultClassName":"\w+"/);
  });
});

describe('one plugin instance per environment (M2b: Rstest projects)', () => {
  // `environments.<name>.plugins` (Rstest registers each project's plugins that way):
  // every instance sees the rules of all environments' compilers, and used to fence the
  // other instance's rules off, its runtime rule included ("registry is not iterable").
  test('both environments evaluate their style files', async () => {
    const pluginVanillaExtract = await loadPlugin();
    const dir = makeFixture(
      'per-env',
      {
        'src/a.css.ts': `import { style } from '@vanilla-extract/css';\nexport const a = style({ color: 'plum' });\n`,
        'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n`,
      },
      veLinks(),
    );
    const rsbuild = await createRsbuild({
      cwd: dir,
      config: {
        mode: 'production',
        logLevel: 'error',
        output: { minify: false },
        environments: {
          one: { output: { distPath: { root: 'dist/one' } }, plugins: [pluginVanillaExtract()] },
          two: { output: { distPath: { root: 'dist/two' } }, plugins: [pluginVanillaExtract()] },
        },
      },
    });
    const result = await rsbuild.build();
    await result.close();
    for (const env of ['one', 'two']) {
      expect(readAll(path.join(dir, 'dist', env), '.css')).toMatch(/color: plum/);
      expect(readAll(path.join(dir, 'dist', env), '.js')).toMatch(/var a = "\w+";/);
    }
  });
});

describe('externals added after the plugin are fenced too (M2b review)', () => {
  // Rsbuild applies `tools.rspack` and later plugin hooks after the plugin's own
  // modifyRspackConfig; the plugin fences the final config (onBeforeCreateCompiler).
  const files = {
    'src/button.css.ts': `import { recipe } from '@vanilla-extract/recipes';
export const button = recipe({ base: { color: 'teal' } });
`,
    'src/index.ts': `import { button } from './button.css';\nexport const cls = button();\n`,
  };
  const late: RsbuildPlugin = {
    name: 'late-externals',
    setup(api) {
      api.modifyRspackConfig({
        order: 'post',
        handler: (config) => {
          config.externals = [/^@vanilla-extract\/recipes/];
        },
      });
    },
  };
  test.each([
    ['tools.rspack object', { tools: { rspack: { externals: [/^@vanilla-extract\/recipes/] } } }],
    [
      'tools.rspack function',
      {
        tools: {
          rspack: (c: Rspack.Configuration) => {
            c.externals = [{ '@vanilla-extract/recipes': '@vanilla-extract/recipes' }, /^@vanilla-extract\/recipes/];
          },
        },
      },
    ],
    ['a plugin after this one (modifyRspackConfig, order post)', { after: [late] }],
    [
      'new rspack.ExternalsPlugin in tools.rspack',
      {
        tools: {
          rspack: (c: Rspack.Configuration, { rspack }: ModifyRspackConfigUtils) => {
            c.plugins?.push(new rspack.ExternalsPlugin('module', [/^@vanilla-extract\/recipes/]));
          },
        },
      },
    ],
  ] as const)('%s', async (_label, extra) => {
    const dir = makeFixture('late-externals', files, veLinks());
    const { after, ...config } = extra as RsbuildConfig & { after?: RsbuildPlugin[] };
    const out = await build(
      dir,
      {
        mode: 'production',
        source: { entry: { index: './src/index.ts' } },
        output: { target: 'node', module: true },
        ...config,
      },
      undefined,
      after,
    );
    expect(out.js()).toMatch(/from ["']@vanilla-extract\/recipes\/createRuntimeFn["']/);
    expect(out.js()).toMatch(/defaultClassName":"\w+"/);
  });
});

describe('registration', () => {
  test('registering the plugin twice for one environment is an error', async () => {
    const pluginVanillaExtract = await loadPlugin();
    const dir = makeFixture('twice', { 'src/index.ts': 'export {};\n' }, veLinks());
    await expect(build(dir, { plugins: [pluginVanillaExtract({ identifiers: 'debug' })] })).rejects.toThrow(
      /registered more than once for environment "web"/,
    );
  });

  test('a symlinked project root gives the same class names (file scopes are real paths)', async () => {
    const files = {
      'src/a.css.ts': `import { style } from '@vanilla-extract/css';\nexport const a = style({ color: 'plum' });\n`,
      'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n`,
    };
    const real = makeFixture('root-real', files, veLinks());
    const viaLink = `${real}-link`;
    makeFixture.link(viaLink, real);
    try {
      const a = (await build(real, { mode: 'production' })).js();
      const b = (await build(viaLink, { mode: 'production' })).js();
      const cls = (js: string) => /var a = "(\w+)"/.exec(js)?.[1];
      expect(cls(a)).toBeTruthy();
      expect(cls(b)).toBe(cls(a));
    } finally {
      fs.rmSync(viaLink, { force: true });
    }
  });
});

describe('Module Federation shared modules in style files (M2b review)', () => {
  test('a shared package imported by a style file fails with the reason', async () => {
    const dir = makeFixture(
      'mf-shared',
      {
        'src/button.css.ts': `import { recipe } from '@vanilla-extract/recipes';\nexport const button = recipe({ base: { color: 'teal' } });\n`,
        'src/index.ts': `import { button } from './button.css';\nconsole.log(button());\n`,
      },
      veLinks(),
    );
    const errors: string[] = [];
    const capture: RsbuildPlugin = {
      name: 'capture',
      setup(api) {
        api.onAfterBuild(({ stats }) => {
          for (const e of stats?.toJson({ errors: true }).errors ?? []) errors.push(e.message);
        });
      },
    };
    await expect(
      build(dir, {
        mode: 'production',
        plugins: [capture],
        tools: {
          rspack: (c: Rspack.Configuration, { rspack }: ModifyRspackConfigUtils) => {
            c.plugins?.push(
              new rspack.sharing.ConsumeSharedPlugin({
                consumes: { '@vanilla-extract/recipes': { singleton: true, requiredVersion: false } },
              }),
            );
          },
        },
      }),
    ).rejects.toThrow();
    expect(errors.join('\n')).toMatch(
      /imports "@vanilla-extract\/recipes", which Module Federation shares \(shareScope "default"\)/,
    );
  });
});

// Milestone M3 (design §6.1): Rslib bundleless output, detected from Rslib's CSS rules.
describe('Rslib', () => {
  const files = {
    'src/theme.css.ts': `import { createTheme } from '@vanilla-extract/css';\nexport const [themeClass, vars] = createTheme({ brand: 'plum' });\n`,
    // An asset in CSS: Rslib gives JS-issued assets \`importMode: 'preserve'\`, which the
    // extracted CSS module must not get (it runs at build time).
    'src/ui/box.css.ts': `import { style } from '@vanilla-extract/css';\nimport { vars } from '../theme.css';\nimport dot from './dot.png';\nexport const box = style({ color: vars.brand, background: \`url(\${dot})\` });\n`,
    'src/ui/dot.png': 'not really a png',
    'src/index.ts': `export { box } from './ui/box.css';\nexport { themeClass } from './theme.css';\n`,
  };
  const rslib = async (dir: string, bundle: boolean) => {
    const { createRslib } = await import('@rslib/core');
    const pluginVanillaExtract = await loadPlugin();
    const instance = await createRslib({
      cwd: dir,
      config: {
        lib: [{ format: 'esm', bundle, dts: false, ...(bundle ? {} : { source: { entry: { index: ['./src/**'] } } }) }],
        output: { target: 'web', minify: false },
        performance: { buildCache: false },
        logLevel: 'error',
        plugins: [pluginVanillaExtract()],
      },
    });
    await (await instance.build()).close();
    const out = path.join(dir, 'dist');
    const list = fs
      .readdirSync(out, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.relative(out, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
      .sort();
    return { list, read: (f: string) => fs.readFileSync(path.join(out, f), 'utf8') };
  };
  const imports = (js: string) => js.match(/^import "[^"]+";$/gm);

  test('bundleless: a CSS file next to each style module, dependencies linked, no extra chunk', async () => {
    const out = await rslib(makeFixture('lib-bundleless', files, veLinks()), false);
    expect(out.list).toEqual([
      'index.js',
      'static/image/dot.png',
      'theme_css.css',
      'theme_css.js',
      'ui/box_css.css',
      'ui/box_css.js',
      'ui/dot.js',
    ]);
    expect(imports(out.read('ui/box_css.js'))).toEqual(['import "../theme_css.css";', 'import "./box_css.css";']);
    expect(imports(out.read('theme_css.js'))).toEqual(['import "./theme_css.css";']);
    // Each scope's CSS once, in the file of the entry that defines it.
    expect(out.read('theme_css.css')).toMatch(/--\w+: plum/);
    expect(out.read('ui/box_css.css')).toMatch(
      /color: var\(--\w+\);\s*background: url\(\.\.\/static\/image\/dot\.png\)/,
    );
    expect(out.read('ui/box_css.css')).not.toContain('plum');
    // `<name>.css.js` would be compiled again by a consumer's vanilla-extract integration.
    expect(out.read('index.js')).toContain('from "./ui/box_css.js"');
    expect(out.read('index.js')).toContain('from "./theme_css.js"');
  });

  test('output.cssModules.auto matching every .css file leaves vanilla-extract CSS alone', async () => {
    const dir = makeFixture('lib-css-modules', files, veLinks());
    const { createRslib } = await import('@rslib/core');
    const pluginVanillaExtract = await loadPlugin();
    for (const bundle of [true, false]) {
      const instance = await createRslib({
        cwd: dir,
        config: {
          lib: [
            { format: 'esm', bundle, dts: false, ...(bundle ? {} : { source: { entry: { index: ['./src/**'] } } }) },
          ],
          output: {
            target: 'web',
            minify: false,
            cssModules: { auto: /\.css$/ },
            distPath: { root: bundle ? 'dist-bundle' : 'dist' },
          },
          performance: { buildCache: false },
          logLevel: 'error',
          plugins: [pluginVanillaExtract()],
        },
      });
      await (await instance.build()).close();
      const out = path.join(dir, bundle ? 'dist-bundle' : 'dist');
      const css = readAll(out, '.css');
      const js = readAll(out, '.js');
      const themeClass = /themeClass = "(\w+)"/.exec(js)?.[1] as string;
      expect(themeClass).toBeTruthy();
      // Not hashed again by css-loader (`._abc-XyZ123`), not redirected to `.js` (Rslib's CSS Modules).
      expect(css).toContain(`.${themeClass} {`);
      if (!bundle)
        expect(fs.readFileSync(path.join(out, 'ui/box_css.js'), 'utf8')).toContain('import "../theme_css.css";');
    }
  });

  test('bundle mode keeps one CSS file, with the asset', async () => {
    const out = await rslib(makeFixture('lib-bundle', files, veLinks()), true);
    expect(out.list).toEqual(['index.css', 'index.js', 'static/image/dot.png']);
    expect(out.read('index.css')).toMatch(/--\w+: plum[\s\S]*background: url\(\.\/static\/image\/dot\.png\)/);
  });
});

describe('the externals option (M3b review: packages that cannot be bundled)', () => {
  // A package that reads a file next to its own code: bundled into the eval layer, its
  // __dirname is not its directory.
  const tokensPkg = {
    'node_modules/tokens-pkg/package.json': JSON.stringify({ name: 'tokens-pkg', version: '1.0.0', main: 'index.js' }),
    'node_modules/tokens-pkg/tokens.json': JSON.stringify({ brand: 'rgb(12, 34, 56)' }),
    'node_modules/tokens-pkg/index.js':
      "const fs = require('fs');\nconst path = require('path');\nmodule.exports = JSON.parse(fs.readFileSync(path.join(__dirname, 'tokens.json'), 'utf8'));\n",
  };
  // Like a native addon loader (bindings, node-gyp-build): loads a file by a path the
  // bundler cannot see, at run time.
  const addonPkg = {
    'node_modules/addon-like/package.json': JSON.stringify({ name: 'addon-like', version: '1.0.0', main: 'index.js' }),
    'node_modules/addon-like/build/Release/impl.cjs': 'module.exports = { size: 7 };\n',
    'node_modules/addon-like/index.js':
      "const { createRequire } = require('module');\nconst path = require('path');\nmodule.exports = createRequire(__filename)(path.join(__dirname, 'build', 'Release', 'impl.cjs'));\n",
  };
  const files = {
    ...tokensPkg,
    ...addonPkg,
    'src/a.css.ts': `import { style } from '@vanilla-extract/css';
import tokens from 'tokens-pkg';
import { size } from 'addon-like';
export const a = style({ color: tokens.brand, padding: size });
`,
    'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n`,
  };

  test('without it, such a package fails to evaluate', async () => {
    const dir = makeFixture('externals-none', files, veLinks());
    await expect(build(dir, { mode: 'production' })).rejects.toThrow();
  });

  test.each([
    ['strings', ['tokens-pkg', 'addon-like']],
    ['RegExps', [/^tokens-pkg$/, /^addon-/]],
  ] as const)('%s: loaded with Node require, from the project root; the output is unchanged', async (_, externals) => {
    const dir = makeFixture('externals-option', files, veLinks());
    const out = await build(dir, { mode: 'production' }, { externals: [...externals] });
    expect(out.css()).toMatch(/color: #0c2238;\s*padding: 7px/);
    // Evaluation only: nothing of the packages reaches the output.
    expect(out.js()).not.toMatch(/tokens-pkg|addon-like|requireExternal/);
  });
});

describe('package name of the file scopes (M3b review: as getPackageInfo finds it)', () => {
  const files = {
    'app/src/a.css.ts': `import { style } from '@vanilla-extract/css';\nexport const a = style({ color: 'plum' });\n`,
    'app/src/index.ts': `import { a } from './a.css';\n(globalThis as any).PKG_A = a;\n`,
  };
  const cls = (name: string) => `_${hash(`${name}src/a.css.ts`)}0`.replace(/^_(?=[a-z])/, '');

  test.each([
    ['no package.json at the root: the closest one above', {}],
    ['a package.json without a name at the root: the closest named one above', { 'app/package.json': '{}' }],
  ])('%s', async (_, extra) => {
    const dir = makeFixture('outer-pkg', { ...files, ...extra }, veLinks());
    // makeFixture writes <dir>/package.json named "outer-pkg"; the root is <dir>/app.
    const out = await build(`${dir}/app`, { mode: 'production' });
    expect(out.css()).toContain(`.${cls('outer-pkg')} {`);
  });
});

describe('tools.cssLoader.url: false (M3b review)', () => {
  const files = {
    'src/a.css.ts': `import { style } from '@vanilla-extract/css';\nexport const a = style({ color: 'plum' });\n`,
    'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n`,
  };
  const warnings = async (config: RsbuildConfig) => {
    const pluginVanillaExtract = await loadPlugin();
    const dir = makeFixture('url-false', files, veLinks());
    const logger = createLogger({ level: 'warn' });
    const seen: string[] = [];
    logger.override({ warn: (...args: unknown[]) => seen.push(args.map(String).join(' ')) });
    const rsbuild = await createRsbuild({
      cwd: dir,
      config: { ...config, customLogger: logger, plugins: [pluginVanillaExtract()] } as RsbuildConfig,
    });
    await rsbuild.initConfigs();
    await rsbuild.createCompiler();
    return seen.filter((w) => w.includes('[vanilla-extract]'));
  };

  test('warns, naming the environment', async () => {
    const seen = await warnings({ tools: { cssLoader: { url: false } } });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(/environment "web": css-loader has `url: false`/);
  });

  test('no warning with a filter, or for an environment without CSS', async () => {
    expect(await warnings({ tools: { cssLoader: { url: { filter: () => true } } } })).toEqual([]);
    expect(await warnings({ output: { target: 'node' }, tools: { cssLoader: { url: false } } })).toEqual([]);
  });
});
