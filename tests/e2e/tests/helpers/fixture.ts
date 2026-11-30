// Fixture projects for the end-to-end tests. Each fixture is a fresh temp directory
// outside the workspace; its node_modules holds symlinks to the packages installed
// for this package, the plugin included (its workspace dependency, so the built
// `dist/` is what runs). Builds go through the real `rsbuild` CLI in a child process
// with the fixture's own `rsbuild.config.mjs`, as a user project would run them.
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The long, real path of the temp directory. GitHub's Windows runners report an 8.3 TEMP
// (C:\Users\RUNNER~1\...): the same directory in two spellings does not compare equal.
const TMP = fs.realpathSync.native(os.tmpdir());

const E2E_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Real directory of a package installed for the e2e package (a direct dependency). */
export function installed(name: string): string {
  return fs.realpathSync(path.join(E2E_DIR, 'node_modules', name));
}

export const PLUGIN_DIR: string = installed('rsbuild-plugin-vanilla-extract');
const RSBUILD_BIN = path.join(installed('@rsbuild/core'), 'bin/rsbuild.js');

if (!fs.existsSync(path.join(PLUGIN_DIR, 'dist/index.js'))) {
  throw new Error(`build the plugin first: ${path.join(PLUGIN_DIR, 'dist/index.js')} is missing (run pnpm build)`);
}

// Packages a fixture can import, linked at <fixture>/node_modules/<name>.
const LINKED = [
  '@rsbuild/core',
  '@rsbuild/plugin-react',
  '@vanilla-extract/css',
  '@vanilla-extract/recipes',
  'react',
  'react-dom',
  'rsbuild-plugin-vanilla-extract',
];

// pnpm runs scripts with NODE_PATH pointing at its virtual store, which makes every
// package resolvable from anywhere and hides resolution bugs. Child processes must
// resolve like a user's project does.
export function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.NODE_PATH;
  // Rstest sets NODE_ENV=test, which Rsbuild would take as the build mode.
  delete env.NODE_ENV;
  // Rsbuild prints the progress bar and colors only on a TTY; keep the log parseable.
  env.NO_COLOR = '1';
  env.FORCE_COLOR = '0';
  return Object.assign(env, extra);
}

export type Files = Record<string, string | Buffer>;

/** `rsbuild.config.mjs` with the plugin last. `body` is an expression for the rest of the config. */
export const CONFIG = (body = '{}', imports = ''): string => `import { defineConfig } from '@rsbuild/core';
import { pluginVanillaExtract } from 'rsbuild-plugin-vanilla-extract';
${imports}
const extra = ${body};
export default defineConfig({ output: { minify: false }, ...extra, plugins: [...(extra.plugins ?? []), pluginVanillaExtract(extra.ve)] });
`;

export interface FixtureOptions {
  /** Extra package.json fields. */
  pkg?: Record<string, unknown>;
  /** Content of rsbuild.config.mjs (default: CONFIG()). */
  config?: string;
}

const created: string[] = [];
const live = new Set<ChildProcess>();

/** Remove every fixture directory created by this test file. */
export function removeFixtures(): void {
  for (const dir of created.splice(0))
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/** Kill every child process still running, then remove the fixtures. For afterAll(). */
export function cleanup(): void {
  for (const p of live) p.kill('SIGKILL');
  live.clear();
  removeFixtures();
}

// Also when the run is interrupted or the worker exits without running afterAll.
process.once('exit', cleanup);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    cleanup();
    process.kill(process.pid, signal);
  });
}

function track<T extends ChildProcess>(p: T): T {
  live.add(p);
  p.once('exit', () => live.delete(p));
  return p;
}

export function writeFiles(dir: string, files: Files): void {
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
}

export function makeFixture(name: string, files: Files, { pkg = {}, config }: FixtureOptions = {}): string {
  const dir = fs.mkdtempSync(path.join(TMP, `ve-e2e-${name}-`));
  created.push(dir);
  writeFiles(dir, {
    'package.json': JSON.stringify({ name, private: true, type: 'module', ...pkg }, null, 2),
    'rsbuild.config.mjs': config ?? CONFIG(),
    ...files,
  });
  for (const name of LINKED) link(path.join(dir, 'node_modules', name), installed(name));
  return dir;
}

/** Symlink a directory at `at` (absolute paths): a junction on Windows, which needs no privilege. */
export function link(at: string, target: string): void {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, 'junction');
}

// Shrinking writes (`data.length < prevLen`) write before `ftruncateSync`, leaving trailing
// old bytes briefly visible; callers asserting zero intermediate errors on a shrinking edit
// should pass `{ atomic: true }`.
function writeInPlace(file: string, data: Buffer): void {
  const prevLen = fs.statSync(file).size;
  const fd = fs.openSync(file, 'r+');
  try {
    let offset = 0;
    while (offset < data.length) {
      offset += fs.writeSync(fd, data, offset, data.length - offset, offset);
    }
    if (data.length < prevLen) fs.ftruncateSync(fd, data.length);
    if (data.length === 0) {
      const now = new Date();
      fs.futimesSync(fd, now, now);
    }
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Rewrite a file of the fixture through `fn`. `atomic` saves like many editors do:
 * write a temp file, then rename it over the original (the temp file lives outside
 * the watched sources, so that only the rename is seen). In-place writes (`atomic: false`)
 * overwrite without `O_TRUNC` so concurrent readers never observe a 0-byte truncated file
 * (for shrinking edits where zero intermediate errors are required, pass `{ atomic: true }`).
 */
export function edit(dir: string, rel: string, fn: (s: string) => string, { atomic = false } = {}): void {
  const p = path.join(dir, rel);
  const before = fs.readFileSync(p, 'utf8');
  const after = fn(before);
  if (after === before) throw new Error(`edit of ${rel} changed nothing`);
  if (!atomic) {
    writeInPlace(p, Buffer.from(after));
    return;
  }
  const tmp = path.join(dir, '.edits', `${path.basename(p)}.${process.pid}.tmp`);
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  fs.writeFileSync(tmp, after);
  fs.renameSync(tmp, p);
}

/** Save a file of the fixture without changing it (in place, without truncating to 0 bytes). */
export function touch(dir: string, rel: string): void {
  const p = path.join(dir, rel);
  writeInPlace(p, fs.readFileSync(p));
}

/** One line per finished build (Rsbuild logs `built in` or `build failed in`). */
export const BUILD_DONE = /built in|build failed in/;
export const BUILD_FAILED = /build failed in/;
/** Outcome of the most recent finished build of a watch / dev process. */
export const lastBuild = (p: Proc): 'ok' | 'failed' | undefined => {
  const line = p.log.match(new RegExp(BUILD_DONE, 'g'))?.pop();
  return line ? (BUILD_FAILED.test(line) ? 'failed' : 'ok') : undefined;
};

export interface BuildResult {
  ok: boolean;
  log: string;
}

/** `rsbuild build` in a child process, after removing dist/. */
export function build(dir: string, args: string[] = [], env: Record<string, string> = {}): Promise<BuildResult> {
  fs.rmSync(path.join(dir, 'dist'), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  return new Promise((resolve, reject) => {
    const p = track(spawn(process.execPath, [RSBUILD_BIN, 'build', ...args], { cwd: dir, env: childEnv(env) }));
    let log = '';
    p.stdout.on('data', (d) => {
      log += d;
    });
    p.stderr.on('data', (d) => {
      log += d;
    });
    p.on('error', reject);
    p.on('close', (code) => resolve({ ok: code === 0, log }));
  });
}

/** Run a Node script of the fixture (resolving from the fixture's node_modules). */
export function runNode(dir: string, script: string, env: Record<string, string> = {}): Promise<BuildResult> {
  return new Promise((resolve, reject) => {
    const p = track(spawn(process.execPath, [script], { cwd: dir, env: childEnv(env) }));
    let log = '';
    p.stdout.on('data', (d) => {
      log += d;
    });
    p.stderr.on('data', (d) => {
      log += d;
    });
    p.on('error', reject);
    p.on('close', (code) => resolve({ ok: code === 0, log }));
  });
}

function readAll(dir: string, ext: string): string {
  if (!fs.existsSync(dir)) return '';
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(ext))
      out.push(fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8'));
  }
  return out.join('\n');
}

/** All emitted CSS under `<dir>/<sub>`. */
export const css = (dir: string, sub = 'dist'): string => readAll(path.join(dir, sub), '.css');
/** All emitted JS under `<dir>/<sub>`. */
export const js = (dir: string, sub = 'dist'): string => readAll(path.join(dir, sub), '.js');
export const count = (s: string, needle: string): number => s.split(needle).length - 1;
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A long-running `rsbuild` process (watch or dev server) with a log to wait on. */
export interface Proc {
  readonly log: string;
  /** Resolves true once `re` matched at least `n` times in the whole log. */
  waitFor: (re: RegExp | string, n: number, timeout?: number) => Promise<boolean>;
  /** Number of matches of `re` in the log so far. */
  count: (re: RegExp | string) => number;
  stop: () => Promise<void>;
}

export function startProc(dir: string, args: string[], env: Record<string, string> = {}): Proc {
  const p = track(spawn(process.execPath, [RSBUILD_BIN, ...args], { cwd: dir, env: childEnv(env) }));
  let log = '';
  p.stdout.on('data', (d) => {
    log += d;
  });
  p.stderr.on('data', (d) => {
    log += d;
  });
  const matches = (re: RegExp | string) => (log.match(new RegExp(re, 'g')) ?? []).length;
  return {
    get log() {
      return log;
    },
    count: matches,
    async waitFor(re, n, timeout = 30_000) {
      const t = Date.now();
      while (Date.now() - t < timeout) {
        if (matches(re) >= n) return true;
        if (p.exitCode !== null) return matches(re) >= n;
        await sleep(50);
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
