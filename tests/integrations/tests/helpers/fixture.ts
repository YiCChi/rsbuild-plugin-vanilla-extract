// Fixture projects for the integration tests. Each test copies a fixture from
// `fixtures/<name>` into a fresh temp directory outside the workspace and links the
// packages it needs into its node_modules (junctions, which Windows creates without
// privileges), so the tools resolve like they would in a user's project. Every tool
// runs through its real CLI in a child process.
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The long, real path of the temp directory. GitHub's Windows runners report an 8.3 TEMP
// (C:\Users\RUNNER~1\...): the same directory in two spellings does not compare equal.
const TMP = fs.realpathSync.native(os.tmpdir());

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

// pnpm runs scripts with NODE_PATH pointing at its virtual store, which makes every
// package resolvable from anywhere and hides resolution bugs, and Rstest sets
// NODE_ENV=test, which the tools would take as the mode. Child processes get neither.
export function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.NODE_PATH;
  delete env.NODE_ENV;
  // A child Rstest would read these from the parent Rstest worker.
  for (const k of Object.keys(env)) if (k.startsWith('RSTEST')) delete env[k];
  env.NO_COLOR = '1';
  env.FORCE_COLOR = '0';
  return Object.assign(env, extra);
}

const created: string[] = [];
const live = new Set<ChildProcess>();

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

function removeFixtures(): void {
  for (const p of live) p.kill('SIGKILL');
  live.clear();
  for (const dir of created.splice(0))
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/**
 * Kill every child process still running, remove the fixtures, and fail when a test wrote
 * into the repository instead of its fixture. For afterAll().
 */
export function cleanup(): void {
  removeFixtures();
  const leaked = [...knownDirs].flatMap(([d, known]) =>
    dirsOf(d)
      .filter((n) => !known.has(n))
      .map((n) => path.join(d, n)),
  );
  if (leaked.length) throw new Error(`a test wrote into the repository: ${leaked.join(', ')}`);
}
process.once('exit', removeFixtures);

function track<T extends ChildProcess>(p: T): T {
  live.add(p);
  p.once('exit', () => live.delete(p));
  return p;
}

/** Link a directory at `at` (absolute paths). */
export function link(at: string, target: string): void {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, 'junction');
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
  const base = parent ?? fs.mkdtempSync(path.join(TMP, `ve-int-${name}-`));
  if (!parent) created.push(base);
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
export function run(
  bin: string,
  args: readonly string[],
  cwd: string,
  env: Record<string, string> = {},
): Promise<RunResult> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const p = track(spawn(process.execPath, [bin, ...args], { cwd, env: childEnv(env) }));
    let log = '';
    p.stdout.on('data', (d) => {
      log += d;
    });
    p.stderr.on('data', (d) => {
      log += d;
    });
    p.on('error', reject);
    p.on('close', (code) => resolve({ ok: code === 0, code, log, seconds: (Date.now() - start) / 1000 }));
  });
}

/** A long-running CLI process (dev server) with a log to wait on. */
export interface Server {
  readonly log: string;
  /** Resolves true once `re` matches the log; false on timeout or when the process exits first. */
  waitFor: (re: RegExp, timeout?: number) => Promise<boolean>;
  stop: () => Promise<void>;
}

export function startServer(bin: string, args: string[], cwd: string, env: Record<string, string> = {}): Server {
  const p = track(spawn(process.execPath, [bin, ...args], { cwd, env: childEnv(env) }));
  let log = '';
  p.stdout.on('data', (d) => {
    log += d;
  });
  p.stderr.on('data', (d) => {
    log += d;
  });
  return {
    get log() {
      return log;
    },
    async waitFor(re, timeout = 60_000) {
      const t = Date.now();
      while (Date.now() - t < timeout) {
        if (re.test(log)) return true;
        if (p.exitCode !== null) return re.test(log);
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    },
    stop: () =>
      new Promise((resolve) => {
        if (p.exitCode !== null) return resolve();
        p.once('exit', () => resolve());
        p.kill('SIGKILL');
      }),
  };
}

/** A TCP port that was free a moment ago. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

/** Paths of the files under `dir` whose name ends with `ext`, relative to `dir`, posix separators. */
export function list(dir: string, ext: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(ext))
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort();
}

/** Contents of every file under `dir` whose name ends with `ext`, joined. */
export const readAll = (dir: string, ext: string): string =>
  list(dir, ext)
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
    .join('\n');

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
