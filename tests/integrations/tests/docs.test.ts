// The configuration snippets of the documentation site (website/docs) are real:
// - a code block marked `fixture="<fixture>/<file>"` is written into a copy of that
//   fixture (replacing the fixture's own file of that name, in any extension) and the
//   tool's CLI builds or runs it; a JSON block must be part of the fixture's file;
// - code blocks that include a fixture file (`file="<root>/../tests/integrations/fixtures/..."`)
//   name files of fixtures this suite builds (getting-started here, migration in
//   migration.test.ts);
// - the snippets of the plugin README are the getting-started fixture's files.
// Both languages carry the same code blocks (website/tests/site.test.ts checks every block;
// here the marked ones are compared too).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import {
  BIN,
  cleanup,
  freePort,
  list,
  makeFixture,
  type RunResult,
  read,
  readAll,
  run,
  startServer,
} from './helpers/fixture';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const DOCS = path.join(REPO, 'website/docs');
const FIXTURES = path.join(REPO, 'tests/integrations/fixtures');

afterAll(cleanup);

interface Snippet {
  lang: string;
  /** `<fixture>/<path in the fixture>` */
  target: string;
  code: string;
  /** Pages (relative to website/docs) that show it. */
  pages: string[];
}

/** Code blocks of every page, with their info string. */
function codeBlocks(): Array<{ page: string; lang: string; meta: string; code: string }> {
  const out: Array<{ page: string; lang: string; meta: string; code: string }> = [];
  for (const e of fs.readdirSync(DOCS, { recursive: true, withFileTypes: true })) {
    if (!e.isFile() || !/\.mdx?$/.test(e.name)) continue;
    const page = path.relative(DOCS, path.join(e.parentPath, e.name)).split(path.sep).join('/');
    const source = fs.readFileSync(path.join(e.parentPath, e.name), 'utf8');
    for (const m of source.matchAll(/^```(\w*)([^\n]*)\n([\s\S]*?)^```$/gm))
      out.push({ page, lang: m[1] as string, meta: m[2] as string, code: m[3] as string });
  }
  return out;
}

const attr = (meta: string, name: string) => new RegExp(`\\b${name}="([^"]+)"`).exec(meta)?.[1];

function snippets(): Snippet[] {
  const byKey = new Map<string, Snippet>();
  for (const b of codeBlocks()) {
    const target = attr(b.meta, 'fixture');
    if (!target) continue;
    const key = `${target}\0${b.code}`;
    const s = byKey.get(key) ?? { lang: b.lang, target, code: b.code, pages: [] };
    s.pages.push(b.page);
    byKey.set(key, s);
  }
  return [...byKey.values()];
}

/** `a` is `b` or a part of it: every key of `a` has an equal value in `b` (arrays: equal). */
function isPart(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) return JSON.stringify(a) === JSON.stringify(b);
  if (a && typeof a === 'object')
    return (
      !!b && typeof b === 'object' && Object.entries(a).every(([k, v]) => isPart(v, (b as Record<string, unknown>)[k]))
    );
  return a === b;
}

interface Spec {
  packages: string[];
  /** Files of the fixture to remove besides those the snippet replaces. */
  remove?: (file: string) => string[];
  exec: (dir: string) => Promise<RunResult>;
  /** What the run must have produced. */
  check: (dir: string, r: RunResult) => void;
}

const REACT = ['react', 'react-dom', '@types/react'];
const STORYBOOK_ENV = { STORYBOOK_DISABLE_TELEMETRY: '1' };

const SPECS: Record<string, Spec> = {
  // A plain Rsbuild app: the migration page's `output.injectStyles` for the dev server only.
  'getting-started': {
    packages: ['@rsbuild/core', 'rsbuild-plugin-vanilla-extract', '@vanilla-extract/css'],
    exec: async (dir) => {
      const prod = await run(BIN.rsbuild(), ['build'], dir);
      if (!prod.ok) return prod;
      // The dev server: the page links no stylesheet, the CSS comes with the JavaScript.
      const port = await freePort();
      const server = startServer(BIN.rsbuild(), ['dev', '--port', String(port), '--host', '127.0.0.1'], dir);
      try {
        const ready = await server.waitFor(/ready\s+built in/);
        const base = `http://127.0.0.1:${port}`;
        const html = ready ? await (await fetch(`${base}/`)).text() : '';
        const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1] as string);
        const js = (await Promise.all(scripts.map(async (s) => (await fetch(new URL(s, base))).text()))).join('\n');
        fs.writeFileSync(path.join(dir, 'dev-server.json'), JSON.stringify({ ready, html, js }));
        return { ...prod, ok: ready, log: `${prod.log}\n${server.log}` };
      } finally {
        await server.stop();
      }
    },
    check: (dir) => {
      expect(readAll(path.join(dir, 'dist'), '.css')).toMatch(/background:(?:#639|rebeccapurple)/);
      const dev = JSON.parse(read(dir, 'dev-server.json')) as { html: string; js: string };
      expect(dev.html).not.toMatch(/rel="stylesheet"/);
      expect(dev.js).toMatch(/\.button_button__\w+ \{[^}]*background: (?:#639|rebeccapurple)/);
    },
  },
  'rslib-lib': {
    packages: ['@rslib/core', 'rsbuild-plugin-vanilla-extract', '@vanilla-extract/css', '@vanilla-extract/recipes'],
    exec: (dir) => run(BIN.rslib(), ['build'], dir),
    check: (dir) => {
      expect(list(path.join(dir, 'dist'), '')).toEqual(['index.css', 'index.js']);
      expect(read(dir, 'dist/index.css')).toMatch(/\.[_a-z0-9]+\s*\{[^}]*font-size:\s*20px/);
    },
  },
  'rslib-bundleless': {
    packages: [
      '@rslib/core',
      'rsbuild-plugin-vanilla-extract',
      '@vanilla-extract/css',
      '@vanilla-extract/recipes',
      'typescript',
    ],
    exec: (dir) => run(BIN.rslib(), ['build'], dir),
    check: (dir) => {
      const esm = list(path.join(dir, 'dist/esm'), '');
      expect(esm).toEqual(
        expect.arrayContaining(['button/button_css.js', 'button/button_css.css', 'button/button.css.d.ts']),
      );
      expect(list(path.join(dir, 'dist/cjs'), '')).toEqual(expect.arrayContaining(['button/button_css.cjs']));
      expect(read(dir, 'dist/esm/button/button_css.js')).toContain('./button_css.css');
    },
  },
  // The Rslib page's CommonJS declarations: with `dts.autoExtension`, the `.d.cts` shim of
  // each style module re-exports a `.d.cts` file that exists (rslib-dts.test.ts type-checks it).
  'rslib-bundleless-dts': {
    packages: ['@rslib/core', 'rsbuild-plugin-vanilla-extract', '@vanilla-extract/css', 'typescript'],
    exec: (dir) => run(BIN.rslib(), ['build'], dir),
    check: (dir) => {
      const from = JSON.stringify('./plain.css.cjs');
      expect(read(dir, 'dist/cjs/plain_css.d.cts')).toBe(`export * from ${from};\nexport { default } from ${from};\n`);
      expect(fs.existsSync(path.join(dir, 'dist/cjs/plain.css.d.cts'))).toBe(true);
      expect(fs.existsSync(path.join(dir, 'dist/esm/plain.css.d.ts'))).toBe(true);
    },
  },
  'rstest-project': {
    packages: [
      '@rstest/core',
      'rsbuild-plugin-vanilla-extract',
      '@vanilla-extract/css',
      '@vanilla-extract/recipes',
      'jsdom',
      'happy-dom',
    ],
    exec: (dir) => run(BIN.rstest(), ['run', '--reporter', 'verbose'], dir),
    check: (_dir, r) => {
      expect(r.log).toMatch(/Tests\s+1 passed/);
    },
  },
  'rspress-site': {
    packages: [
      '@rspress/core',
      'rsbuild-plugin-vanilla-extract',
      '@vanilla-extract/css',
      '@vanilla-extract/recipes',
      ...REACT,
    ],
    exec: (dir) => run(BIN.rspress(), ['build'], dir),
    check: (dir) => {
      expect(read(dir, 'doc_build/index.html')).toMatch(/<span class="_?[0-9a-z]+ _?[0-9a-z]+" data-testid="badge">/);
      expect(readAll(path.join(dir, 'doc_build/static/css'), '.css')).toContain('#dbeafe');
    },
  },
  storybook: {
    packages: [
      'storybook',
      'storybook-react-rsbuild',
      '@rsbuild/core',
      '@rsbuild/plugin-react',
      'rsbuild-plugin-vanilla-extract',
      '@vanilla-extract/css',
      '@vanilla-extract/recipes',
      'react',
      'react-dom',
      'typescript',
    ],
    // The plugin registered in .storybook/main.ts instead of rsbuild.config: one place only.
    remove: (file) => (file === '.storybook/main.ts' ? ['rsbuild.config.mjs'] : []),
    exec: (dir) =>
      run(BIN.storybook(), ['build', '--output-dir', 'storybook-static', '--disable-telemetry'], dir, STORYBOOK_ENV),
    check: (dir) => {
      expect(fs.existsSync(path.join(dir, 'storybook-static/iframe.html'))).toBe(true);
      expect(readAll(path.join(dir, 'storybook-static'), '.css')).toMatch(/\{font-size:20px\}/);
    },
  },
  'modern-app': {
    packages: [
      '@modern-js/app-tools',
      '@modern-js/runtime',
      'rsbuild-plugin-vanilla-extract',
      '@vanilla-extract/css',
      '@vanilla-extract/recipes',
      ...REACT,
      'typescript',
    ],
    exec: (dir) => run(BIN.modern(), ['build'], dir),
    check: (dir, r) => {
      expect(r.log).toMatch(/built in [\d.]+m?s \(server\)/);
      expect(readAll(path.join(dir, 'dist'), '.css').length).toBeGreaterThan(0);
    },
  },
};

/** The fixture's files that a snippet for `file` replaces: same name in any JS/TS extension. */
function replaced(dir: string, file: string): string[] {
  const stem = file.replace(/\.[cm]?[jt]s$/, '');
  const base = path.basename(stem);
  const parent = path.join(dir, path.dirname(file));
  if (!fs.existsSync(parent)) return [];
  return fs
    .readdirSync(parent)
    .filter((f) => f.startsWith(`${base}.`) && /\.[cm]?[jt]s$/.test(f))
    .map((f) => path.join(path.dirname(file), f));
}

const ALL = snippets();
const CONFIGS = ALL.filter((s) => s.lang !== 'json');
const JSONS = ALL.filter((s) => s.lang === 'json');

describe('marked snippets', () => {
  test('the docs mark snippets of every integration, the same in both languages', () => {
    expect(new Set(CONFIGS.map((s) => s.target.split('/')[0]))).toEqual(new Set(Object.keys(SPECS)));
    for (const s of ALL) {
      const langs = s.pages.map((p) => p.split('/')[0]).sort();
      const rest = new Set(s.pages.map((p) => p.split('/').slice(1).join('/')));
      expect(langs, `${s.target} in ${s.pages.join(', ')}`).toEqual(['en', 'zh']);
      expect(rest.size).toBe(1);
    }
  });

  test.each(JSONS.map((s) => [s.target, s] as const))('%s: the JSON shown is part of the fixture’s file', (_, s) => {
    const fixture = JSON.parse(read(FIXTURES, s.target));
    expect(isPart(JSON.parse(s.code), fixture)).toBe(true);
  });

  const results = new Map<Snippet, { dir: string; r: RunResult }>();
  beforeAll(async () => {
    const start = Date.now();
    await Promise.all(
      CONFIGS.map(async (s) => {
        const [fixture, ...rest] = s.target.split('/');
        const file = rest.join('/');
        const spec = SPECS[fixture as string] as Spec;
        const dir = makeFixture(fixture as string, { packages: spec.packages });
        for (const f of [...replaced(dir, file), ...(spec.remove?.(file) ?? [])]) fs.rmSync(path.join(dir, f));
        fs.writeFileSync(path.join(dir, file), s.code);
        results.set(s, { dir, r: await spec.exec(dir) });
      }),
    );
    console.log(`[docs] ${CONFIGS.length} snippets built in ${((Date.now() - start) / 1000).toFixed(1)}s`);
  });

  test.each(CONFIGS.map((s, i) => [`${s.target} #${i + 1}`, s] as const))('%s builds as shown', (_, s) => {
    const { dir, r } = results.get(s) as { dir: string; r: RunResult };
    if (!r.ok) console.log(r.log);
    expect(r.ok).toBe(true);
    SPECS[s.target.split('/')[0] as string]?.check(dir, r);
  });
});

test('the Storybook page’s warning holds: rsbuild.config and rsbuildFinal together are an error', async () => {
  const main = CONFIGS.find((s) => s.target === 'storybook/.storybook/main.ts') as Snippet;
  const dir = makeFixture('storybook', { packages: SPECS.storybook?.packages ?? [] });
  fs.writeFileSync(path.join(dir, '.storybook/main.ts'), main.code);
  const r = await run(
    BIN.storybook(),
    ['build', '--output-dir', 'storybook-static', '--disable-telemetry'],
    dir,
    STORYBOOK_ENV,
  );
  expect(r.ok).toBe(false);
  expect(r.log.replace(/[\s│]+/g, ' ')).toMatch(/pluginVanillaExtract\(\) is registered more than once/);
});

describe('included fixture files', () => {
  const INCLUDE = /^<root>\/\.\.\/tests\/integrations\/fixtures\/([^/]+)\/(.+)$/;

  test('every included file is a file of a fixture this suite builds', () => {
    const included = codeBlocks()
      .map((b) => attr(b.meta, 'file'))
      .filter((f): f is string => !!f);
    expect(included.length).toBeGreaterThan(0);
    for (const f of included) {
      const m = INCLUDE.exec(f);
      expect(m, f).toBeTruthy();
      expect(['getting-started', 'migration']).toContain(m?.[1]);
      expect(fs.existsSync(path.join(FIXTURES, m?.[1] as string, m?.[2] as string)), f).toBe(true);
    }
  });

  test('the getting-started fixture builds; development class names carry the export name', async () => {
    const dir = makeFixture('getting-started', {
      packages: ['@rsbuild/core', 'rsbuild-plugin-vanilla-extract', '@vanilla-extract/css'],
    });
    const prod = await run(BIN.rsbuild(), ['build'], dir);
    expect(prod.ok).toBe(true);
    expect(readAll(path.join(dir, 'dist'), '.css')).toMatch(/\._?[0-9a-z]+:hover\{background:indigo\}/);
    const dev = await run(BIN.rsbuild(), ['build', '--mode', 'development'], dir);
    expect(dev.ok).toBe(true);
    expect(readAll(path.join(dir, 'dist'), '.js')).toMatch(/"button_button__[0-9a-z]+"/);
  });

  test('the plugin README shows the getting-started fixture’s files', () => {
    const readme = read(REPO, 'packages/rsbuild-plugin-vanilla-extract/README.md');
    const blocks = [...readme.matchAll(/^```ts\n\/\/ (\S+)\n([\s\S]*?)^```$/gm)]
      .map((m) => [m[1] as string, m[2] as string] as const)
      .filter(([file]) => fs.existsSync(path.join(FIXTURES, 'getting-started', file)));
    expect(blocks.map(([file]) => file)).toEqual(['rsbuild.config.ts', 'src/button.css.ts']);
    for (const [file, code] of blocks) expect(code, file).toBe(read(FIXTURES, 'getting-started', file));
  });
});
