// The docs (the plugin README, docs/*.md) are checked against the code:
// - a code block marked `fixture="<fixture>/<file>"` is written into a copy of that
//   fixture (replacing the fixture's own file of that name, in any extension) and the
//   tool's CLI builds or runs it; a JSON block must be part of the fixture's file;
// - a code block marked `file="<fixture>/<file>"` is that fixture file, verbatim (after
//   an optional first `// <name>` comment line); the fixtures it names are built here
//   (getting-started) and in migration.test.ts;
// - every `ts` / `tsx` block type-checks against the built plugin and the tools' types;
// - the README's options table lists every option of PluginVanillaExtractOptions with
//   its type and default, and the README names every export;
// - facts that drift are derived from the code: peer and Node ranges, the style file
//   pattern, which official options throw or warn;
// - relative links, links to files of this repository on GitHub, and their anchors
//   resolve, and no page links one destination twice.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import {
  BIN,
  cleanup,
  freePort,
  installed,
  link,
  list,
  makeFixture,
  type RunResult,
  read,
  readAll,
  run,
  startServer,
} from './helpers/fixture';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const FIXTURES = path.join(REPO, 'tests/integrations/fixtures');
const PLUGIN = 'packages/rsbuild-plugin-vanilla-extract';
const README = `${PLUGIN}/README.md`;
const GITHUB = /^https:\/\/github\.com\/YiCChi\/rsbuild-plugin-vanilla-extract\/(?:blob|tree)\/main\/([^#?]*)(#.*)?$/;

afterAll(cleanup);

const posix = (p: string) => p.split(path.sep).join('/');

/** The pages whose snippets are built: the plugin README and docs/*.md (relative to the repo). */
const SNIPPET_PAGES = [
  README,
  ...fs
    .readdirSync(path.join(REPO, 'docs'))
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => `docs/${f}`),
];
/** The pages whose links are checked. */
const LINK_PAGES = [
  ...SNIPPET_PAGES,
  'README.md',
  'CONTRIBUTING.md',
  `${PLUGIN}/CHANGELOG.md`,
  'tests/conformance/README.md',
];

const FENCE = /^```(\w*)([^\n]*)\n([\s\S]*?)^```$/gm;

interface Block {
  page: string;
  lang: string;
  meta: string;
  code: string;
}

/** Code blocks of the snippet pages, with their info string. */
function codeBlocks(): Block[] {
  return SNIPPET_PAGES.flatMap((page) =>
    [...read(REPO, page).matchAll(FENCE)].map((m) => ({
      page,
      lang: m[1] as string,
      meta: m[2] as string,
      code: m[3] as string,
    })),
  );
}

const attr = (meta: string, name: string) => new RegExp(`\\b${name}="([^"]+)"`).exec(meta)?.[1];

interface Snippet {
  lang: string;
  /** `<fixture>/<path in the fixture>` */
  target: string;
  code: string;
  page: string;
}

const SNIPPETS: Snippet[] = codeBlocks().flatMap((b) => {
  const target = attr(b.meta, 'fixture');
  return target ? [{ lang: b.lang, target, code: b.code, page: b.page }] : [];
});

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
  // The bundleless config of the Rslib page: `<name>_css.js` importing `<name>_css.css`, and
  // with `dts.autoExtension`, the `.d.cts` shim of each style module re-exports a `.d.cts`
  // file that exists (rslib-dts.test.ts type-checks it).
  'rslib-bundleless-dts': {
    packages: ['@rslib/core', 'rsbuild-plugin-vanilla-extract', '@vanilla-extract/css', 'typescript'],
    exec: (dir) => run(BIN.rslib(), ['build'], dir),
    check: (dir) => {
      expect(list(path.join(dir, 'dist/esm'), '')).toEqual(
        expect.arrayContaining(['plain_css.js', 'plain_css.css', 'plain.css.d.ts', 'plain_css.d.ts']),
      );
      expect(read(dir, 'dist/esm/plain_css.js')).toContain('./plain_css.css');
      expect(list(path.join(dir, 'dist/cjs'), '')).toEqual(expect.arrayContaining(['plain_css.cjs']));
      const from = JSON.stringify('./plain.css.cjs');
      expect(read(dir, 'dist/cjs/plain_css.d.cts')).toBe(`export * from ${from};\nexport { default } from ${from};\n`);
      expect(fs.existsSync(path.join(dir, 'dist/cjs/plain.css.d.cts'))).toBe(true);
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
    check: (dir) => {
      // The SSR bundle and the client CSS (not Rsbuild's "built in <time>" lines, whose time
      // can be negative when the clock moves during the build).
      expect(readAll(path.join(dir, 'dist/bundles'), '.js').length).toBeGreaterThan(0);
      expect(readAll(path.join(dir, 'dist/static/css'), '.css').length).toBeGreaterThan(0);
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

const CONFIGS = SNIPPETS.filter((s) => s.lang !== 'json');
const JSONS = SNIPPETS.filter((s) => s.lang === 'json');

describe('marked snippets', () => {
  test('the docs mark a snippet for every fixture with a spec, and only for those', () => {
    expect(new Set(CONFIGS.map((s) => s.target.split('/')[0]))).toEqual(new Set(Object.keys(SPECS)));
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

  test.each(CONFIGS.map((s, i) => [`${s.target} #${i + 1} (${s.page})`, s] as const))('%s builds as shown', (_, s) => {
    const { dir, r } = results.get(s) as { dir: string; r: RunResult };
    if (!r.ok) console.log(r.log);
    expect(r.ok).toBe(true);
    SPECS[s.target.split('/')[0] as string]?.check(dir, r);
  });
});

test('the Storybook claim holds: rsbuild.config and rsbuildFinal together are an error', async () => {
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

describe('fixture files shown verbatim', () => {
  const shown = codeBlocks().flatMap((b) => {
    const file = attr(b.meta, 'file');
    return file ? [{ ...b, file }] : [];
  });

  test('the README and the migration page show fixture files', () => {
    expect(shown.map((b) => `${b.page}: ${b.file}`)).toEqual([
      `${README}: getting-started/rsbuild.config.ts`,
      `${README}: getting-started/src/button.css.ts`,
      'docs/migration.md: migration/rsbuild.webpack-plugin.config.ts',
      'docs/migration.md: migration/rsbuild.config.ts',
    ]);
  });

  test.each(shown.map((b) => [`${b.page}: ${b.file}`, b] as const))('%s', (_, b) => {
    const fixture = read(FIXTURES, b.file);
    const code = fixture.startsWith('//') ? b.code : b.code.replace(/^\/\/ [^\n]*\n/, '');
    expect(code).toBe(fixture);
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
});

describe('the README documents the API', () => {
  const src = (file: string) => read(REPO, PLUGIN, 'src', file);
  const readme = read(REPO, README);
  const typeAlias = (file: string, name: string) =>
    new RegExp(`export type ${name} = (.*);`).exec(src(file))?.[1] as string;

  test('the options table lists every option of PluginVanillaExtractOptions, with its type', () => {
    const body = /export interface PluginVanillaExtractOptions \{([\s\S]*?)\n\}/.exec(src('index.ts'))?.[1] ?? '';
    const options = [...body.matchAll(/^\s+(\w+)\?: (.+);$/gm)].map((m) => [m[1] as string, m[2] as string] as const);
    expect(options.map(([name]) => name)).toEqual(['identifiers', 'externals', 'include', 'exclude']);
    const aliases: Record<string, string> = {
      IdentifierOption: typeAlias('types.ts', 'IdentifierOption'),
      LayerExternalsOption: typeAlias('externals.ts', 'LayerExternalsOption'),
    };

    const section = /^## Options\n([\s\S]*?)(?=^## )/m.exec(readme)?.[1] ?? '';
    const rows = section
      .split('\n')
      .filter((l) => /^\| `/.test(l))
      .map((l) =>
        l
          .split(/(?<!\\)\|/)
          .slice(1, -1)
          .map((c) => c.trim().replaceAll('\\|', '|')),
      );
    expect(rows.map((r) => r[0])).toEqual(options.map(([name]) => `\`${name}\``));
    for (const [name, type] of options) {
      const row = rows.find((r) => r[0] === `\`${name}\``) as string[];
      expect(row[1], name).toBe(`\`${aliases[type] ?? type}\``);
    }
  });

  test('the identifiers function arguments are those of IdentifierFunctionArgs', () => {
    const body = /export interface IdentifierFunctionArgs \{([\s\S]*?)\n\}/.exec(src('types.ts'))?.[1] ?? '';
    const args = [...body.matchAll(/^\s+(\w+\??: \w+;)$/gm)].map((m) => m[1] as string);
    expect(args.length).toBe(4);
    const shown = /^interface IdentifierFunctionArgs \{\n([\s\S]*?)^\}/m.exec(readme)?.[1] ?? '';
    expect(shown.split('\n').flatMap((l) => /^\s+(\w+\??: \w+;)/.exec(l)?.[1] ?? [])).toEqual(args);
  });

  test('every export of the package is named, and PLUGIN_NAME with its value', () => {
    const index = src('index.ts');
    const names = [
      ...[...index.matchAll(/^export (?:type )?\{([^}]+)\}/gm)].flatMap((m) =>
        (m[1] as string).split(',').map((n) => n.replace(/^\s*type\s+/, '').trim()),
      ),
      ...[...index.matchAll(/^export (?:function|interface) (\w+)/gm)].map((m) => m[1] as string),
    ];
    expect(names.sort()).toEqual([
      'IdentifierFunctionArgs',
      'IdentifierOption',
      'LayerExternalsOption',
      'PLUGIN_NAME',
      'PluginVanillaExtractOptions',
      'pluginVanillaExtract',
    ]);
    for (const name of names) expect(readme, name).toContain(`\`${name}`);
    const value = /PLUGIN_NAME = '([^']+)'/.exec(src('constants.ts'))?.[1];
    expect(readme).toContain(`\`PLUGIN_NAME\` (\`'${value}'\`)`);
  });
});

describe('code blocks type-check', () => {
  const blocks = codeBlocks().filter((b) => b.lang === 'ts' || b.lang === 'tsx');
  let dir: string;
  let result: RunResult;
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 've-int-docs-tsc-'));
    const packages = new Set(['typescript', '@types/node', 'rsbuild-plugin-vanilla-extract']);
    for (const b of blocks)
      for (const [, spec] of b.code.matchAll(/from '([^'.][^']*)'/g))
        packages.add(
          (spec as string)
            .split('/')
            .slice(0, (spec as string).startsWith('@') ? 2 : 1)
            .join('/'),
        );
    for (const pkg of packages) link(path.join(dir, 'node_modules', pkg), installed(pkg));
    blocks.forEach((b, i) => fs.writeFileSync(path.join(dir, `block${i}.${b.lang}`), b.code));
    fs.writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'bundler',
          moduleDetection: 'force',
          jsx: 'react-jsx',
          lib: ['ES2023', 'DOM'],
          types: ['node'],
          skipLibCheck: true,
        },
        include: ['*.ts', '*.tsx'],
      }),
    );
    result = await run(path.join(installed('typescript'), 'bin/tsc'), ['-p', dir], dir);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('every block of the README and docs/ compiles', () => {
    expect(blocks.length).toBeGreaterThan(15);
    // tsc names the file of each error: map it back to the page.
    const log = result.log.replace(/block(\d+)\.tsx?/g, (_, i) => {
      const b = blocks[Number(i)] as Block;
      return `${b.page} (block ${b.meta.trim() || b.code.split('\n')[0]})`;
    });
    expect(log).toBe('');
    expect(result.ok).toBe(true);
  });
});

describe('facts in the prose are those of the code', () => {
  const src = (file: string) => read(REPO, PLUGIN, 'src', file);
  const readme = read(REPO, README);
  const manifest = JSON.parse(read(REPO, PLUGIN, 'package.json')) as {
    peerDependencies: Record<string, string>;
    engines: { node: string };
  };

  test('peer dependency and Node.js ranges', () => {
    const peers = Object.entries(manifest.peerDependencies);
    expect(peers.length).toBe(2);
    const [[a, ra], [b, rb]] = peers as [[string, string], [string, string]];
    expect(readme).toContain(
      `Requires \`${a}\` \`${ra}\`, \`${b}\` \`${rb}\` and Node.js \`${manifest.engines.node}\`.`,
    );
  });

  test('the style file pattern', () => {
    const pattern = /export const CSS_TS: RegExp = (\/.*\/);/.exec(src('constants.ts'))?.[1] as string;
    expect(pattern).toBeTruthy();
    expect(readme).toContain(`Style files are the files matching \`${pattern}\`.`);
  });

  test('option defaults', () => {
    const index = src('index.ts');
    const [, prod, dev] = /options\.identifiers \?\? \(isProd \? '(\w+)' : '(\w+)'\)/.exec(index) ?? [];
    expect(prod && dev).toBeTruthy();
    // No default for the others: the plugin reads them only when they are set.
    expect(index).toMatch(/options\.include === undefined\s*\?\s*\{\}/);
    expect(index).toMatch(/options\.exclude === undefined\s*\?\s*\[\]/);
    expect(index).toMatch(/optionExternals\(key, options\.externals\)/);
    const cells = Object.fromEntries(
      readme
        .split('\n')
        .filter((l) => /^\| `\w+`/.test(l))
        .map((l) => l.split(/(?<!\\)\|/).map((c) => c.trim()))
        .map((c) => [c[1], c[3]]),
    );
    expect(cells['`identifiers`']).toBe(`\`'${dev}'\` in development, \`'${prod}'\` in production`);
    expect(cells['`externals`']).toBe('none');
    expect(cells['`exclude`']).toBe('none');
    expect(cells['`include`']).toBe('every style file, `node_modules` included');
  });

  test('which options of the official plugins throw and which warn', () => {
    const block = /const FOREIGN_OPTIONS\b[\s\S]*?> = \{\n([\s\S]*?)\n\};/.exec(src('index.ts'))?.[1] ?? '';
    const keys = [...block.matchAll(/^ {2}(\w+): \{/gm)].map((m) => ({ key: m[1] as string, at: m.index }));
    const entries = keys.map((k, i) => ({
      key: k.key,
      throws: /\berror:/.test(block.slice(k.at, keys[i + 1]?.at ?? block.length)),
    }));
    expect(entries.filter((e) => e.throws).map((e) => e.key)).toEqual(['outputCss', 'emitCssInSsr', 'test']);
    const paragraph = /^Options of the official plugins are checked\.[\s\S]*?\n\n/m.exec(readme)?.[0] ?? '';
    const [throwPart = '', warnPart = ''] = paragraph.split(/\bthrow\b/);
    for (const e of entries) expect(e.throws ? throwPart : warnPart, e.key).toContain(`\`${e.key}`);
    // The troubleshooting table names a replacement for each of them.
    const table = read(REPO, 'docs/troubleshooting.md');
    for (const e of entries) expect(table, e.key).toMatch(new RegExp(`^\\| [^|]*\`${e.key}\``, 'm'));
  });

  test('the count of supplemental conformance fixtures', () => {
    const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
    const n = fs
      .readdirSync(path.join(REPO, 'tests/conformance/supplemental'), { withFileTypes: true })
      .filter((e) => e.isDirectory()).length;
    expect(read(REPO, 'docs/differences.md')).toContain(`and ${words[n]} of its own`);
  });
});

// ---------------------------------------------------------------------------------------
// Links

/** The page without code blocks and inline code, where links and headings are read. */
const prose = (source: string) => source.replace(FENCE, '').replace(/`[^`\n]*`/g, (c) => c.replace(/[[\]()]/g, ' '));

/** GitHub's anchors for the headings of a page. */
function anchors(source: string): Set<string> {
  const seen = new Map<string, number>();
  const out = new Set<string>();
  for (const [, text] of source.replace(FENCE, '').matchAll(/^#{1,6} (.+)$/gm)) {
    const base = (text as string)
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[`*]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
      .replace(/\s/g, '-');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.add(n ? `${base}-${n}` : base);
  }
  return out;
}

describe('links', () => {
  test.each(LINK_PAGES)('%s: links resolve, one link per destination', (page) => {
    const source = read(REPO, page);
    const targets = [...prose(source).matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1] as string);
    const broken: string[] = [];
    for (const target of targets) {
      let file: string;
      let hash: string;
      const github = GITHUB.exec(target);
      if (github) {
        file = github[1] as string;
        hash = github[2] ?? '';
      } else if (/^[a-z]+:/i.test(target)) {
        continue;
      } else {
        const [rel = '', h = ''] = target.split('#');
        file = rel ? posix(path.join(path.dirname(page), rel)) : page;
        hash = h ? `#${h}` : '';
      }
      const abs = path.join(REPO, file);
      if (!fs.existsSync(abs)) {
        broken.push(`${target}: no ${file}`);
        continue;
      }
      if (hash && !anchors(fs.readFileSync(abs, 'utf8')).has(decodeURIComponent(hash.slice(1))))
        broken.push(`${target}: no heading for ${hash} in ${file}`);
    }
    expect(broken).toEqual([]);
    expect(targets.filter((t, i) => targets.indexOf(t) !== i)).toEqual([]);
  });

  test('the differences page links the conformance results', () => {
    expect(read(REPO, 'docs/differences.md')).toContain('](../tests/conformance/README.md)');
  });
});
