// Fixture projects for the end-to-end tests. Each fixture is a fresh temp directory
// outside the workspace; its node_modules holds symlinks to the packages installed
// for this package, the plugin included (its workspace dependency, so the built
// `dist/` is what runs). Builds go through the real `rsbuild` CLI in a child process
// with the fixture's own `rsbuild.config.mjs`, as a user project would run them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  childEnv,
  cleanup,
  freePort,
  link,
  makeTempDir,
  readAll,
  removeTempDirs as removeFixtures,
  rmDir,
  runNode as harnessRunNode,
  sleep,
  startNode,
} from '@rsbuild-plugin-vanilla-extract/harness';

export { childEnv, cleanup, freePort, link, removeFixtures, sleep };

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

export function writeFiles(dir: string, files: Files): void {
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
}

export function makeFixture(name: string, files: Files, { pkg = {}, config }: FixtureOptions = {}): string {
  const dir = makeTempDir(`ve-e2e-${name}-`);
  writeFiles(dir, {
    'package.json': JSON.stringify({ name, private: true, type: 'module', ...pkg }, null, 2),
    'rsbuild.config.mjs': config ?? CONFIG(),
    ...files,
  });
  for (const name of LINKED) link(path.join(dir, 'node_modules', name), installed(name));
  return dir;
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
export async function build(dir: string, args: string[] = [], env: Record<string, string> = {}): Promise<BuildResult> {
  rmDir(path.join(dir, 'dist'));
  const { ok, log } = await harnessRunNode([RSBUILD_BIN, 'build', ...args], dir, env);
  return { ok, log };
}

/** Run a Node script of the fixture (resolving from the fixture's node_modules). */
export async function runNode(dir: string, script: string, env: Record<string, string> = {}): Promise<BuildResult> {
  const { ok, log } = await harnessRunNode([script], dir, env);
  return { ok, log };
}

/** All emitted CSS under `<dir>/<sub>`. */
export const css = (dir: string, sub = 'dist'): string => readAll(path.join(dir, sub), '.css');
/** All emitted JS under `<dir>/<sub>`. */
export const js = (dir: string, sub = 'dist'): string => readAll(path.join(dir, sub), '.js');
export const count = (s: string, needle: string): number => s.split(needle).length - 1;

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
  const proc = startNode([RSBUILD_BIN, ...args], dir, env);
  return {
    get log() {
      return proc.log;
    },
    count: proc.count,
    waitFor: (re, n, timeout = 30_000) => proc.waitFor(re, { count: n, timeout, interval: 50 }),
    stop: proc.stop,
  };
}
