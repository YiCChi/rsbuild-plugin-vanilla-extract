// Fixture projects for the integration tests. Each test copies a fixture from
// `fixtures/<name>` into a fresh temp directory outside the workspace and links the
// packages it needs into its node_modules (junctions, which Windows creates without
// privileges), so the tools resolve like they would in a user's project. Every tool
// runs through its real CLI in a child process.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  childEnv,
  cleanup as harnessCleanup,
  freePort,
  link,
  listFiles as list,
  makeTempDir,
  readAll,
  runNode,
  startNode,
} from '@rsbuild-plugin-vanilla-extract/harness';

export { childEnv, freePort, link, list, readAll };

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURES = path.join(PKG_DIR, 'fixtures');

/** Real directory of a package installed for this package (a direct dependency). */
export function installed(name: string): string {
  return fs.realpathSync(path.join(PKG_DIR, 'node_modules', name));
}

const PLUGIN_DIR = installed('rsbuild-plugin-vanilla-extract');
if (!fs.existsSync(path.join(PLUGIN_DIR, 'dist/index.js'))) {
  throw new Error(`build the plugin first: ${path.join(PLUGIN_DIR, 'dist/index.js')} is missing (run pnpm build)`);
}

/** CLI entry points, run with the current Node. */
export const BIN = {
  rsbuild: () => path.join(installed('@rsbuild/core'), 'bin/rsbuild.js'),
  rslib: () => path.join(installed('@rslib/core'), 'bin/rslib.js'),
  rstest: () => path.join(installed('@rstest/core'), 'bin/rstest.js'),
  rspress: () => path.join(installed('@rspress/core'), 'bin/rspress.js'),
  storybook: () => path.join(installed('storybook'), 'dist/bin/dispatcher.js'),
  modern: () => path.join(installed('@modern-js/app-tools'), 'bin/modern.js'),
};

// Every tool must write into its fixture copy. A tool that resolves its root from the
// process instead (the cwd is this package, its parent is the repository) would leave build
// output next to the sources: directories that were not there when this module loaded.
const REPO = path.resolve(PKG_DIR, '../..');
const dirsOf = (dir: string): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name);
const knownDirs = new Map([REPO, PKG_DIR].map((d) => [d, new Set(dirsOf(d))]));
for (const d of knownDirs.keys()) {
  if (fs.existsSync(path.join(d, 'dist')))
    throw new Error(`${path.join(d, 'dist')} is build output a test leaked earlier: delete it`);
}

/**
 * Kill every child process still running, remove the fixtures, and fail when a test wrote
 * into the repository instead of its fixture. For afterAll().
 */
export function cleanup(): void {
  harnessCleanup();
  const leaked = [...knownDirs].flatMap(([d, known]) =>
    dirsOf(d)
      .filter((n) => !known.has(n))
      .map((n) => path.join(d, n)),
  );
  if (leaked.length) throw new Error(`a test wrote into the repository: ${leaked.join(', ')}`);
}

const REACT = ['react', 'react-dom', '@types/react'] as const;

/** Shared package lists per fixture (used across tool tests and `docs.test.ts`). */
export const FIXTURE_PACKAGES = {
  'getting-started': ['@rsbuild/core', 'rsbuild-plugin-vanilla-extract', '@vanilla-extract/css'],
  'rslib-lib': ['@rslib/core', 'rsbuild-plugin-vanilla-extract', '@vanilla-extract/css', '@vanilla-extract/recipes'],
  'rslib-bundleless-dts': ['@rslib/core', 'rsbuild-plugin-vanilla-extract', '@vanilla-extract/css', 'typescript'],
  'rstest-project': [
    '@rstest/core',
    'rsbuild-plugin-vanilla-extract',
    '@vanilla-extract/css',
    '@vanilla-extract/recipes',
    'jsdom',
    'happy-dom',
  ],
  'rspress-site': [
    '@rspress/core',
    'rsbuild-plugin-vanilla-extract',
    '@vanilla-extract/css',
    '@vanilla-extract/recipes',
    ...REACT,
  ],
  storybook: [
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
  'modern-app': [
    '@modern-js/app-tools',
    '@modern-js/runtime',
    'rsbuild-plugin-vanilla-extract',
    '@vanilla-extract/css',
    '@vanilla-extract/recipes',
    ...REACT,
    'typescript',
  ],
  'rollup-lib': ['@vanilla-extract/css', '@vanilla-extract/recipes', '@vanilla-extract/rollup-plugin', 'rollup'],
  'rslib-bundleless-ve-consumer': [
    '@rsbuild/core',
    'rsbuild-plugin-vanilla-extract',
    '@vanilla-extract/css',
    '@vanilla-extract/vite-plugin',
    '@vanilla-extract/webpack-plugin',
    'vite',
    'webpack',
    'css-loader',
    'mini-css-extract-plugin',
  ],
} as const satisfies Record<string, readonly string[]>;

export const STORYBOOK_ENV = { STORYBOOK_DISABLE_TELEMETRY: '1' };
export const STORYBOOK_BUILD_ARGS = ['build', '--output-dir', 'storybook-static', '--disable-telemetry'] as const;

export interface FixtureOptions {
  /** Packages installed for this package to link into `<fixture>/node_modules`. */
  packages: readonly string[];
  /** Extra links: `node_modules/<name>` (or any relative path) to an absolute directory. */
  links?: Record<string, string>;
  /** Parent directory (default: a new temp directory). */
  parent?: string;
}

/** Copy `fixtures/<name>` into a new temp directory and link its packages. */
export function makeFixture(name: string, { packages, links = {}, parent }: FixtureOptions): string {
  const base = parent ?? makeTempDir(`ve-int-${name}-`);
  const dir = path.join(base, name);
  fs.cpSync(path.join(FIXTURES, name), dir, { recursive: true });
  for (const pkg of packages) link(path.join(dir, 'node_modules', pkg), installed(pkg));
  for (const [rel, target] of Object.entries(links)) link(path.join(dir, rel), target);
  return dir;
}

export interface RunResult {
  ok: boolean;
  code: number | null;
  log: string;
  /** Wall time in seconds. */
  seconds: number;
}

/** Run `node <bin> ...args` in `cwd` and collect its output. */
export async function run(
  bin: string,
  args: readonly string[],
  cwd: string,
  env: Record<string, string> = {},
): Promise<RunResult> {
  const { ok, code, log, ms } = await runNode([bin, ...args], cwd, env);
  return { ok, code, log, seconds: ms / 1000 };
}

/** A long-running CLI process (dev server) with a log to wait on. */
export interface Server {
  readonly log: string;
  /** Resolves true once `re` matches the log; false on timeout or when the process exits first. */
  waitFor: (re: RegExp, timeout?: number) => Promise<boolean>;
  stop: () => Promise<void>;
}

export function startServer(bin: string, args: string[], cwd: string, env: Record<string, string> = {}): Server {
  const proc = startNode([bin, ...args], cwd, env);
  return {
    get log() {
      return proc.log;
    },
    waitFor: (re, timeout = 60_000) => proc.waitFor(re, { count: 1, timeout, interval: 100 }),
    stop: proc.stop,
  };
}

export const read = (...parts: string[]): string => fs.readFileSync(path.join(...parts), 'utf8');

/**
 * The selector block of the rule whose selector is exactly `.${className}` in `css`
 * (minified or not), with no space around `:` and `;`, e.g. `color:red;border:1px solid`;
 * undefined when there is none.
 */
export function ruleOf(css: string, className: string): string | undefined {
  const esc = className.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|[}\\s,])\\.${esc}\\s*\\{([^}]*)\\}`).exec(css);
  return m?.[1]
    ?.replace(/\s*([:;])\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The rules of a CSS text, comments stripped, one string each, sorted. */
export const rules = (css: string): string[] =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('}')
    .map((r) => r.trim())
    .filter(Boolean)
    .sort();

/** Classes of the element with `data-testid` in `html`. */
export const classOf = (html: string, testId: string): string[] =>
  (new RegExp(`<\\w+ class="([^"]+)" data-testid="${testId}"`).exec(html)?.[1] ?? '').split(' ').filter(Boolean);

/** Top-level selectors of a stylesheet (unminified or not), whitespace collapsed. */
export const selectors = (css: string): string[] =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?:^|})\s*([^{}@][^{}]*?)\s*\{/g)].map((m) =>
    (m[1] as string).replace(/\s+/g, ' '),
  );

/** The side-effect imports (`import "x"` / `require("x")`) of a built module, in order. */
export const cssImports = (js: string): string[] =>
  [...js.matchAll(/\bimport\s*"([^"]+\.css)"|\brequire\("([^"]+\.css)"\)/g)].map((m) => (m[1] ?? m[2]) as string);
