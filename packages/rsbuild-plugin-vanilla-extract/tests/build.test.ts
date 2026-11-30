// End-to-end through Rsbuild's JS API with the built plugin (dist/). Each case
// reproduces a defect that an earlier version had.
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
import { afterAll, describe, expect, rs, test } from '@rstest/core';

import { build, installed, loadPlugin, makeFixture, readAll, removeFixtures, veLinks } from './helpers/build';

afterAll(removeFixtures);

// These tests run Rsbuild (builds, watchers, dev servers): a loaded runner (Windows CI)
// takes well over the 5 s default. Waits inside tests fail first, with their own message.
rs.setConfig({ testTimeout: 120_000 });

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

describe('compositions used in selectors', () => {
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

describe('workspace packages', () => {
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

describe('module syntax detection', () => {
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

  // Upstream serializes `Object.entries(module.exports)` of a function
  // export too (checked against @vanilla-extract/integration 8.0.11 processVanillaFile):
  // its own enumerable properties are the exports, the function itself is not exported,
  // and a recipe() (whose `variants` is a plain function) is an invalid export.
  test('module.exports = a function: its own properties are the exports, as upstream', async () => {
    const dir = makeFixture(
      'cjs-function',
      {
        'src/styles.css.js': `const { style } = require('@vanilla-extract/css');
module.exports = Object.assign(function f() {}, { box: style({ color: 'red' }) });
`,
        'src/index.ts': `import * as m from './styles.css.js';
(globalThis as any).CJS_FN = { keys: Object.keys(m).sort(), box: (m as any).box };
`,
      },
      veLinks(),
    );
    const out = await build(dir, {
      mode: 'production',
      environments: { node: { output: { target: 'node', distPath: { root: 'dist/server' } } } },
    });
    const r = (await out.run('dist/server/index.js', 'CJS_FN')) as { keys: string[]; box: string };
    expect(r.keys).toEqual(['box']);
    expect(r.box).toMatch(/^_?\w+$/);
  });

  test('module.exports = recipe(...): an invalid export, as upstream', async () => {
    const dir = makeFixture(
      'cjs-recipe',
      {
        'src/styles.css.js': `const { recipe } = require('@vanilla-extract/recipes');
module.exports = recipe({ base: { color: 'red' } });
`,
        'src/index.ts': `import * as m from './styles.css.js';\nconsole.log(m);\n`,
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
    await expect(build(dir, { mode: 'production', plugins: [capture] })).rejects.toThrow();
    expect(errors.join('\n')).toContain('Invalid export at "variants"');
  });
});

describe('exported values', () => {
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
      ns: {
        accent: string;
        cls: string;
        inlineVars: Record<string, string>;
        byClass: Record<string, unknown>;
        vars: { color: string };
        flat: { foo: string };
      };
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

describe('when CSS is emitted (same rule as Rsbuild, emitCss ?? target === "web")', () => {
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

describe('resolving @vanilla-extract/css', () => {
  test('a readable error when neither the project nor the plugin can resolve it', async () => {
    const { resolveVanillaExtract } = await import('../src/store');
    const dir = makeFixture('nowhere', {});
    expect(() => resolveVanillaExtract(dir, `${dir}/fake-plugin/index.js`)).toThrow(
      /Cannot resolve "@vanilla-extract\/css" from .*Install it in your project/,
    );
  });
});

describe('externals of the output stay out of the eval layer (Rslib autoExternal)', () => {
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

describe('one plugin instance per environment (Rstest projects)', () => {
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

describe('rules copied by another plugin before the compiler is created (Rsdoctor)', () => {
  // Rsdoctor (`RSDOCTOR=true`) maps the rules in afterPlugins: every rule with `use`,
  // `loaders`, `oneOf` or `rules` becomes a copy. The plugin took the copies of its own
  // rules for foreign ones and fenced them off the eval layer and the runtime modules: the
  // evaluation ran the placeholder entry ("Cannot read properties of undefined (reading 'css')").
  const files = {
    'src/a.css.ts': `import { style, globalStyle } from '@vanilla-extract/css';
export const a = style({ color: 'plum', ':hover': { color: 'teal' } });
globalStyle(\`\${a} span\`, { margin: 2 });
`,
    'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n`,
    'pass-through-loader.cjs': `module.exports = function (source, map, meta) {
  this.callback(null, source, map, meta);
};
`,
  };
  /** Copies every rule (spread, or a deep copy of string keys only) and wraps its loaders in pass-through ones. */
  const copyRules = (dir: string, deep = false): Rspack.RspackPluginInstance => ({
    apply(compiler) {
      const loader = path.join(dir, 'pass-through-loader.cjs');
      const wrap = (use: unknown): unknown =>
        Array.isArray(use) ? use.flatMap((u: unknown) => [{ loader }, u, { loader }]) : use;
      const copy = (rules: unknown[]): unknown[] =>
        rules.map((r) => {
          if (!r || typeof r !== 'object') return r;
          const { use, oneOf, rules: nested, ...rest } = r as Rspack.RuleSetRule;
          return {
            ...(deep ? Object.fromEntries(Object.entries(rest)) : rest),
            ...(use === undefined ? {} : { use: wrap(use) }),
            ...(oneOf ? { oneOf: copy(oneOf) } : {}),
            ...(nested ? { rules: copy(nested) } : {}),
          };
        });
      compiler.hooks.afterPlugins.tap('copy-rules', () => {
        compiler.options.module.rules = copy(compiler.options.module.rules) as Rspack.RuleSetRules;
      });
    },
  });
  test.each(['production', 'development'] as const)('%s: the same output as without the copies', async (mode) => {
    const plain = await build(makeFixture('copied-rules', files, veLinks()), { mode });
    const dir = makeFixture('copied-rules', files, veLinks());
    const copied = await build(dir, { mode, tools: { rspack: { plugins: [copyRules(dir)] } } });
    expect(plain.css()).toMatch(/color: plum/);
    expect(copied.css()).toBe(plain.css());
    expect(copied.js()).toMatch(mode === 'production' ? /var a = "\w+";/ : /var a = "a_a__\w+";/);
  });
  test('copies without the marker fail with the reason', async () => {
    const dir = makeFixture('copied-rules', files, veLinks());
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
      build(dir, { mode: 'production', plugins: [capture], tools: { rspack: { plugins: [copyRules(dir, true)] } } }),
    ).rejects.toThrow();
    expect(errors.join('\n')).toMatch(/RuntimeRuleNotAppliedError: \[vanilla-extract\] src\/a\.css\.ts was evaluated/);
  });
});

describe('externals added after the plugin are fenced too', () => {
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

describe('Module Federation shared modules in style files', () => {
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

// Rslib bundleless output, detected from Rslib's CSS rules.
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

  test('bundleless mode warns when output.injectStyles is true', async () => {
    const { createRslib } = await import('@rslib/core');
    const pluginVanillaExtract = await loadPlugin();
    const warningsFor = async (bundle: boolean, injectStyles: boolean) => {
      const dir = makeFixture('lib-inject-warn', files, veLinks());
      const seen: string[] = [];
      const captureWarnings: RsbuildPlugin = {
        name: 'test:capture-warnings',
        setup(api) {
          api.logger.override({ warn: (...args: unknown[]) => seen.push(args.map(String).join(' ')) });
        },
      };
      const instance = await createRslib({
        cwd: dir,
        config: {
          lib: [
            { format: 'esm', bundle, dts: false, ...(bundle ? {} : { source: { entry: { index: ['./src/**'] } } }) },
          ],
          output: { target: 'web', injectStyles },
          performance: { buildCache: false },
          logLevel: 'warn',
          plugins: [captureWarnings, pluginVanillaExtract()],
        },
      });
      await (await instance.build()).close();
      return seen.filter((w) => w.includes('[vanilla-extract]'));
    };

    const warned = await warningsFor(false, true);
    expect(warned).toHaveLength(1);
    expect(warned[0]).toMatch(/output\.injectStyles: true/);
    expect(await warningsFor(true, true)).toEqual([]);
    expect(await warningsFor(false, false)).toEqual([]);
  });
});

describe('the externals option (packages that cannot be bundled)', () => {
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

describe('package name of the file scopes (as getPackageInfo finds it)', () => {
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

describe('tools.cssLoader.url: false', () => {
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

// The guard on css-loader's `modules.auto` runs on the final config, so it
// also covers css-loader options that `tools.rspack` (or a later plugin) sets.
describe('output.cssModules.auto set through tools.rspack', () => {
  /** Every css-loader of `rules` treats each file under `src/` as a CSS Module. */
  const cssModulesEverywhere = (rules: unknown): void => {
    if (!Array.isArray(rules)) return;
    for (const rule of rules) {
      if (!rule || typeof rule !== 'object') continue;
      const r = rule as { use?: unknown; oneOf?: unknown; rules?: unknown };
      for (const u of Array.isArray(r.use) ? r.use : []) {
        const use = u as { loader?: unknown; options?: Record<string, unknown> };
        if (typeof use?.loader === 'string' && /[\\/]css-loader[\\/]/.test(use.loader))
          use.options = {
            ...use.options,
            modules: { auto: /[\\/]src[\\/]/, namedExport: false, exportGlobals: false },
          };
      }
      cssModulesEverywhere(r.oneOf);
      cssModulesEverywhere(r.rules);
    }
  };

  test.each([
    ['a function', { rspack: (c: Rspack.Configuration) => cssModulesEverywhere(c.module?.rules) }],
    [
      'a css rule it adds',
      {
        rspack: (c: Rspack.Configuration) => {
          const css = (c.module?.rules ?? []).find(
            (r) => !!r && typeof r === 'object' && String((r as { test?: unknown }).test) === String(/\.css$/),
          );
          const copy = structuredClone(css) as Rspack.RuleSetRule;
          cssModulesEverywhere([copy]);
          c.module?.rules?.splice(c.module.rules.indexOf(css as Rspack.RuleSetRule), 1, copy);
        },
      },
    ],
  ])('%s: vanilla-extract CSS keeps its class names', async (_, tools) => {
    const dir = makeFixture(
      'css-modules-late',
      {
        'src/a.css.ts': `import { style } from '@vanilla-extract/css';\nexport const a = style({ color: 'plum' });\n`,
        'src/index.ts': `import { a } from './a.css';\n(globalThis as any).LATE = a;\n`,
      },
      veLinks(),
    );
    const out = await build(dir, { mode: 'production', tools });
    const cls = /var a = "(\w+)"/.exec(out.js())?.[1] as string;
    expect(cls).toBeTruthy();
    expect(out.css()).toContain(`.${cls} {`);
  });

  test.each([
    ['tools.cssLoader modules: true', { cssLoader: { modules: true } }],
    ['tools.cssLoader modules: "local"', { cssLoader: { modules: 'local' as const } }],
    [
      'tools.cssLoader modules: { auto: undefined }',
      { cssLoader: { modules: { auto: undefined, localIdentName: '[local]_[hash:base64:4]' } } },
    ],
    [
      'tools.rspack modules without auto',
      {
        rspack: (c: Rspack.Configuration) => {
          for (const rule of c.module?.rules ?? []) {
            if (!rule || typeof rule !== 'object') continue;
            const oneOf = (rule as { oneOf?: unknown }).oneOf;
            if (!Array.isArray(oneOf)) continue;
            for (const sub of oneOf) {
              if (!sub || typeof sub !== 'object') continue;
              const use = (sub as { use?: unknown }).use;
              for (const u of Array.isArray(use) ? use : []) {
                const entry = u as { loader?: unknown; options?: Record<string, unknown> };
                if (typeof entry?.loader === 'string' && /[\\/]css-loader[\\/]/.test(entry.loader)) {
                  entry.options = { ...entry.options, modules: { localIdentName: '[local]_[hash:base64:4]' } };
                }
              }
            }
          }
        },
      },
    ],
  ])('%s: vanilla-extract CSS keeps its class names', async (_, tools) => {
    const dir = makeFixture(
      'css-modules-all',
      {
        'src/a.css.ts': `import { style } from '@vanilla-extract/css';\nexport const a = style({ color: 'plum' });\n`,
        'src/plain.css': `.plain { color: navy; }\n`,
        'src/index.ts': `import './plain.css';\nimport { a } from './a.css';\n(globalThis as any).LATE = a;\n`,
      },
      veLinks(),
    );
    const out = await build(dir, { mode: 'production', tools });
    const cls = /var a = "(\w+)"/.exec(out.js())?.[1] as string;
    expect(cls).toBeTruthy();
    expect(out.css()).toContain(`.${cls} {`);
    expect(out.css()).not.toContain('.plain {');
  });
});

// The environment store (globalThis) is keyed by package, environment,
// identifiers, and what else changes evaluation: two builds of one project in one process
// must not share an entry when they differ, and a closed compiler releases its own.
describe('the environment store', () => {
  const STORE = '__RSBUILD_VANILLA_EXTRACT__';
  const storeKeys = () => Object.keys((globalThis as unknown as Record<string, object | undefined>)[STORE] ?? {});
  const files = {
    'src/a.css.ts': `import { style } from '@vanilla-extract/css';\nexport const a = style({ color: 'plum' });\n`,
    'src/index.ts': `export { a } from './a.css';\n`,
  };

  test('an Rslib bundleless build and an Rsbuild build of one project, same environment name', async () => {
    const { createRslib } = await import('@rslib/core');
    const pluginVanillaExtract = await loadPlugin();
    const dir = makeFixture('store-two-builds', files, veLinks());
    const app = await createRsbuild({
      cwd: dir,
      config: {
        mode: 'production',
        logLevel: 'error',
        output: { minify: false, distPath: { root: 'dist-app' } },
        environments: { esm: { source: { entry: { index: './src/index.ts' } } } },
        plugins: [pluginVanillaExtract()],
      },
    });
    const lib = await createRslib({
      cwd: dir,
      config: {
        lib: [{ format: 'esm', bundle: false, dts: false, source: { entry: { index: ['./src/**'] } } }],
        output: { target: 'web', minify: false },
        performance: { buildCache: false },
        logLevel: 'error',
        plugins: [pluginVanillaExtract()],
      },
    });
    // Both configured before either compiles.
    await Promise.all([lib.build().then((r) => r.close()), app.build().then((r) => r.close())]);
    expect(fs.existsSync(path.join(dir, 'dist/a_css.css'))).toBe(true);
    const js = readAll(path.join(dir, 'dist-app'), '.js');
    const cls = /a = "(\w+)"/.exec(js)?.[1] as string;
    expect(cls).toBeTruthy();
    expect(readAll(path.join(dir, 'dist-app'), '.css')).toContain(`.${cls} {`);
    expect(js).not.toContain('_css.css');
  });

  test('a closed compiler releases its entry', async () => {
    const dir = makeFixture('store-release', files, veLinks());
    const before = storeKeys();
    await build(dir, { mode: 'production' });
    expect(storeKeys().filter((k) => !before.includes(k))).toEqual([]);
  });
});

// Style files run through the main compilation's module pipeline, so
// `source.define` applies to them and to what they import.
describe('source.define', () => {
  test.each(['production', 'development'] as const)('%s: a style file gets the defined values', async (mode) => {
    const dir = makeFixture(
      `define-${mode}`,
      {
        'src/tokens.ts': `declare const __BRAND__: string;\nexport const brand = __BRAND__;\n`,
        'src/a.css.ts': `import { style } from '@vanilla-extract/css';
import { brand } from './tokens';
export const a = style({ color: brand, padding: process.env.VE_PAD });
`,
        'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n`,
      },
      veLinks(),
    );
    const out = await build(dir, {
      mode,
      source: { define: { __BRAND__: JSON.stringify('rgb(1, 2, 3)'), 'process.env.VE_PAD': JSON.stringify('7px') } },
    });
    expect(out.css()).toMatch(/color: (?:rgb\(1, 2, 3\)|#010203);\s*padding: 7px/);
  });
});

// Which style files are compiled, and options of other integrations.
describe('include / exclude', () => {
  const files = {
    'src/in/a.css.ts': `export const where = typeof window === 'undefined' ? 'build' : 'runtime';\n`,
    'src/out/b.css.ts': `export const where = typeof window === 'undefined' ? 'build' : 'runtime';\n`,
    'src/index.ts': `import { where as a } from './in/a.css';\nimport { where as b } from './out/b.css';\nconsole.log(a, b);\n`,
  };
  // A compiled style module keeps its code; an evaluated one becomes its exports.
  const compiled = (js: string) => (js.match(/typeof window/g) ?? []).length;

  test.each([
    ['exclude', { exclude: /[\\/]out[\\/]/ }],
    ['include', { include: /[\\/]in[\\/]/ }],
  ] as const)('%s: the other style files are left to the JS pipeline', async (_, options) => {
    const dir = makeFixture('include-exclude', files, veLinks());
    const out = await build(dir, { mode: 'production' }, options);
    expect(compiled(out.js())).toBe(1);
    expect(out.js()).toContain('"build"');
  });

  test('without them, both are evaluated', async () => {
    const dir = makeFixture('include-exclude-none', files, veLinks());
    expect(compiled((await build(dir, { mode: 'production' })).js())).toBe(0);
  });

  test('compiled output of another integration is left alone (it imports a .vanilla.css file)', async () => {
    const dir = makeFixture(
      'compiled-lib',
      {
        'node_modules/kit/package.json': JSON.stringify({ name: 'kit', type: 'module', sideEffects: ['*.css'] }),
        'node_modules/kit/button.css.js.vanilla.css': '.kit_button__abc0 { color: rgb(9, 8, 7); }\n',
        'node_modules/kit/button.css.js': `import './button.css.js.vanilla.css';\nvar button = 'kit_button__abc0';\nexport { button };\n`,
        'src/index.ts': `import { button } from 'kit/button.css.js';\nconsole.log(button);\n`,
      },
      veLinks(),
    );
    const out = await build(dir, { mode: 'production' });
    expect(out.css()).toMatch(/\.kit_button__abc0\s*\{\s*color: #090807/);
    expect(out.js()).toContain('kit_button__abc0');
  });

  // The app's JS imports only its own style file, which composes a class of
  // the compiled library; the library's CSS comes with it, before the app's own.
  test.each(['production', 'development'] as const)(
    '%s: a style file composing a class of compiled output brings that CSS along',
    async (mode) => {
      const dir = makeFixture(
        `compiled-compose-${mode}`,
        {
          'node_modules/kit/package.json': JSON.stringify({ name: 'kit', type: 'module', sideEffects: ['*.css'] }),
          'node_modules/kit/assets/button.css.js.vanilla-Ab12.css': '.kit_button__abc0 { color: rgb(9, 8, 7); }\n',
          'node_modules/kit/button.css.js': `import './assets/button.css.js.vanilla-Ab12.css';\nvar button = 'kit_button__abc0';\nexport { button };\n`,
          'src/app.css.ts': `import { style } from '@vanilla-extract/css';\nimport { button } from 'kit/button.css.js';\nexport const app = style([button, { padding: 3 }]);\n`,
          'src/index.ts': `import { app } from './app.css';\nconsole.log(app);\n`,
        },
        veLinks(),
      );
      const out = await build(dir, { mode });
      const css = out.css();
      expect(css).toMatch(/\.kit_button__abc0\s*\{\s*color: (?:#090807|rgb\(9, 8, 7\))/);
      expect(css.indexOf('kit_button__abc0')).toBeLessThan(css.indexOf('padding: 3px'));
      expect(out.js()).toMatch(/kit_button__abc0/);
    },
  );

  // `include` / `exclude` decide what the main compilation compiles;
  // in the eval layer every style file is still run with its file scope, and the ones
  // `exclude` names are compiled output, whose CSS comes along.
  const composing = (lib: Record<string, string>) => ({
    ...lib,
    'src/app.css.ts': `import { style } from '@vanilla-extract/css';\nimport { btn } from 'legacy-ui/button.css.js';\nexport const app = style([btn, { padding: 3 }]);\n`,
    'src/index.ts': `import { app } from './app.css';\nconsole.log(app);\n`,
  });
  const legacyUi = (code: string) => ({
    'node_modules/legacy-ui/package.json': JSON.stringify({
      name: 'legacy-ui',
      type: 'module',
      sideEffects: ['*.css'],
    }),
    'node_modules/legacy-ui/assets/8f9a1b.css': '.legacy_btn__x0 { color: rgb(9, 8, 7); }\n',
    'node_modules/legacy-ui/button.css.js': code,
  });

  test.each(['production', 'development'] as const)(
    '%s: exclude, and a style file composing a class of the excluded library: its CSS comes along',
    async (mode) => {
      const dir = makeFixture(
        `exclude-compose-${mode}`,
        composing(legacyUi(`import './assets/8f9a1b.css';\nvar btn = 'legacy_btn__x0';\nexport { btn };\n`)),
        veLinks(),
      );
      const out = await build(dir, { mode }, { exclude: /[\\/]node_modules[\\/]legacy-ui[\\/]/ });
      const css = out.css();
      expect(css).toMatch(/\.legacy_btn__x0\s*\{\s*color: (?:#090807|rgb\(9, 8, 7\))/);
      expect(css.indexOf('legacy_btn__x0')).toBeLessThan(css.indexOf('padding: 3px'));
      expect(out.js()).toMatch(/legacy_btn__x0/);
    },
  );

  test('compiled output found by its recipe runtime: a CSS file without `.vanilla` in its name comes along', async () => {
    const dir = makeFixture(
      'compiled-runtime-hash-css',
      composing(
        legacyUi(
          `import './assets/8f9a1b.css';\nimport { createRuntimeFn as _a } from '@vanilla-extract/recipes/createRuntimeFn';\nvar btn = 'legacy_btn__x0';\nvar r = _a({ defaultClassName: 'r', variantClassNames: {}, defaultVariants: {}, compoundVariants: [] });\nexport { btn, r };\n`,
        ),
      ),
      veLinks(),
    );
    const out = await build(dir, { mode: 'production' });
    expect(out.css()).toMatch(/\.legacy_btn__x0\s*\{\s*color: #090807/);
  });

  test('include: a style file outside it that an included one imports still gets its file scope', async () => {
    const dir = makeFixture(
      'include-shared-theme',
      {
        'shared/theme.css.ts': `import { createTheme, style } from '@vanilla-extract/css';\nexport const [theme, vars] = createTheme({ brand: 'rgb(1, 2, 3)' });\nexport const base = style({ margin: 5 });\n`,
        'src/app.css.ts': `import { style } from '@vanilla-extract/css';\nimport { vars, base } from '../shared/theme.css';\nexport const app = style([base, { color: vars.brand }]);\n`,
        'src/index.ts': `import { app } from './app.css';\nconsole.log(app);\n`,
      },
      veLinks(),
    );
    const out = await build(dir, { mode: 'production' }, { include: /[\\/]src[\\/]/ });
    const css = out.css();
    expect(css).toMatch(/--\w+: #010203/);
    expect(css).toContain('margin: 5px');
  });
});

describe('options of the official plugins', () => {
  const warningsOf = async (options: object) => {
    const pluginVanillaExtract = await loadPlugin();
    const logger = createLogger({ level: 'warn' });
    const seen: string[] = [];
    logger.override({ warn: (...args: unknown[]) => seen.push(args.map(String).join(' ')) });
    const dir = makeFixture('foreign-options', { 'src/index.ts': 'export {};\n' }, veLinks());
    const rsbuild = await createRsbuild({
      cwd: dir,
      config: { customLogger: logger, plugins: [pluginVanillaExtract(options as never)] } as RsbuildConfig,
    });
    await rsbuild.initConfigs();
    return seen.filter((w) => w.includes('[vanilla-extract]'));
  };

  // An error only for a value that asks for another build than this one.
  test.each([
    ['outputCss: false', { outputCss: false }, /`outputCss`.*`output\.emitCss`/],
    ['test', { test: /\.css\.ts$/ }, /`test`.*`include` \/ `exclude`.*narrow that set.*cannot add/],
    ['emitCssInSsr: true', { emitCssInSsr: true }, /`emitCssInSsr`.*`output\.emitCss`/],
  ])('%s: an error with the Rsbuild equivalent', async (_, options, message) => {
    const pluginVanillaExtract = await loadPlugin();
    expect(() => pluginVanillaExtract(options as never)).toThrow(message);
  });

  test.each([
    ['esbuildOptions', { esbuildOptions: { define: {} } }, /`esbuildOptions`.*`source\.define`/],
    ['allowRuntime', { allowRuntime: true }, /`allowRuntime`.*no equivalent/],
    ['outputCss: true (what this plugin does for web)', { outputCss: true }, /`outputCss`.*ignored/],
    ['emitCssInSsr: false (what this plugin does)', { emitCssInSsr: false }, /`emitCssInSsr`.*ignored/],
    ['test: the official plugins’ default filter', { test: /\.css\.(js|cjs|mjs|jsx|ts|tsx)$/ }, /`test`.*ignored/],
    [
      'an unknown key',
      { identifier: 'short' },
      /no `identifier` option; it takes `identifiers`, `externals`, `include`, `exclude`/,
    ],
  ])('%s: a warning', async (_, options, message) => {
    const seen = await warningsOf(options);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(message);
  });

  test('known options: no warning', async () => {
    expect(await warningsOf({ identifiers: 'short', externals: [], include: /x/, exclude: /y/ })).toEqual([]);
  });

  test('options set to undefined: nothing', async () => {
    expect(
      await warningsOf({ outputCss: undefined, test: undefined, esbuildOptions: undefined, foo: undefined }),
    ).toEqual([]);
  });
});

// The eval layer parses and transforms modules with the parser-relevant
// settings of Rsbuild's own SWC options (decorators, import attributes), not with its
// plugins or client transforms.
describe('decorators in modules that style files import', () => {
  // A legacy property decorator receives the prototype; a 2023-11 field decorator gets undefined.
  const files = {
    'src/tokens.ts': `function key(target: any, name: string) { target.constructor.keys = [...(target.constructor.keys ?? []), name]; }
export class Tokens {
  static keys: string[];
  @key brand = 'x';
}
`,
    'src/a.css.ts': `import { style } from '@vanilla-extract/css';
import { Tokens } from './tokens';
new Tokens();
export const a = style({ color: Tokens.keys.join('') === 'brand' ? 'rgb(1, 2, 3)' : 'red' });
`,
    'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n`,
  };

  test.each(['production', 'development'] as const)('%s: source.decorators legacy', async (mode) => {
    const dir = makeFixture(`decorators-${mode}`, files, veLinks());
    const out = await build(dir, { mode, source: { decorators: { version: 'legacy' } } });
    expect(out.css()).toMatch(/color: (?:rgb\(1, 2, 3\)|#010203)/);
  });

  test('2022-03 decorators (class decorators see the class)', async () => {
    const dir = makeFixture(
      'decorators-2022',
      {
        'src/tokens.ts': `function brand(value: any, context: ClassDecoratorContext) { value.brand = String(context.name); }
@brand export class Tokens {}
`,
        'src/a.css.ts': `import { style } from '@vanilla-extract/css';
import { Tokens } from './tokens';
export const a = style({ color: (Tokens as any).brand === 'Tokens' ? 'rgb(1, 2, 3)' : 'red' });
`,
        'src/index.ts': `import { a } from './a.css';\nconsole.log(a);\n`,
      },
      veLinks(),
    );
    const out = await build(dir, { mode: 'production', source: { decorators: { version: '2022-03' } } });
    expect(out.css()).toMatch(/color: #010203/);
  });
});
