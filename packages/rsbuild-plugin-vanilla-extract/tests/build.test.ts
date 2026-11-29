// End-to-end through Rsbuild's JS API with the built plugin (dist/). Each case
// reproduces a defect found in review; see the comments for the item numbers.
import { afterAll, describe, expect, test } from '@rstest/core';
import { build, installed, makeFixture, removeFixtures, veLinks } from './helpers/build';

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
