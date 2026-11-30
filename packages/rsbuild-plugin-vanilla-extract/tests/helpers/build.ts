// Builds small fixture projects with the real plugin (the built `dist/`, as users
// load it) through Rsbuild's JS API. Fixtures live in a fresh temp directory
// outside the workspace; their node_modules hold symlinks to the packages a
// test chooses, so resolution is explicit.
import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createRsbuild, type RsbuildConfig, type RsbuildPlugin } from '@rsbuild/core';

import type { PluginVanillaExtractOptions } from '../../src/index';

// The long, real path of the temp directory. GitHub's Windows runners report an 8.3 TEMP
// (C:\Users\RUNNER~1\...): the same directory in two spellings does not compare equal.
const TMP = fs.realpathSync.native(os.tmpdir());

// pnpm runs scripts with NODE_PATH pointing at its virtual store, which makes every
// package resolvable from anywhere and hides resolution bugs. Fixtures must resolve
// like a user's project does.
if (process.env.NODE_PATH) {
  delete process.env.NODE_PATH;
  (Module as unknown as { _initPaths: () => void })._initPaths();
}

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIST_ENTRY = path.join(PKG_DIR, 'dist/index.js');
const pkgRequire = createRequire(path.join(PKG_DIR, 'package.json'));

/** Real directory of a package installed for this package (dev dependency). */
export function installed(name: string): string {
  return path.dirname(fs.realpathSync(pkgRequire.resolve(`${name}/package.json`)));
}

type PluginFactory = (options?: PluginVanillaExtractOptions) => RsbuildPlugin;

let plugin: Promise<PluginFactory> | undefined;
export function loadPlugin(): Promise<PluginFactory> {
  if (!fs.existsSync(DIST_ENTRY)) throw new Error(`build the package first (missing ${DIST_ENTRY})`);
  plugin ??= import(/* webpackIgnore: true */ pathToFileURL(DIST_ENTRY).href).then(
    (m: { pluginVanillaExtract: PluginFactory }) => m.pluginVanillaExtract,
  );
  return plugin;
}

export type Files = Record<string, string>;

const created: string[] = [];

/** Remove every fixture directory created so far. */
export function removeFixtures(): void {
  for (const dir of created.splice(0))
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

// Also when the run is interrupted or the worker exits without running afterAll.
process.once('exit', removeFixtures);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    removeFixtures();
    process.kill(process.pid, signal);
  });
}

/** Write `files` into a new temp dir; `links` maps `node_modules/<name>` (or any path) to a real dir. */
export function makeFixture(name: string, files: Files, links: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(TMP, `ve-${name}-`));
  created.push(dir);
  for (const [rel, content] of Object.entries({
    'package.json': JSON.stringify({ name, private: true, type: 'module' }),
    ...files,
  })) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  for (const [rel, target] of Object.entries(links)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.symlinkSync(target, p, 'junction');
  }
  return dir;
}

/** Symlink the directory `target` at `at` (absolute paths): a junction on Windows, which needs no privilege. */
makeFixture.link = (at: string, target: string): void => {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, 'junction');
};

/** The usual links: @vanilla-extract/css and recipes at the fixture root. */
export const veLinks = (): Record<string, string> => ({
  'node_modules/@vanilla-extract/css': installed('@vanilla-extract/css'),
  'node_modules/@vanilla-extract/recipes': installed('@vanilla-extract/recipes'),
});

/**
 * Replace `file` the way an editor's atomic save does: a sibling temp file renamed over it.
 * `fs.writeFileSync` truncates first and writes after; a watcher may rebuild in between (a
 * loaded machine deschedules the writer) and see an empty or half-written file.
 */
export function writeFileAtomic(file: string, content: string): void {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

export interface WaitOptions {
  timeout?: number;
  /** A state that `check()` can no longer reach from: a message to fail with right away, else undefined. */
  fail?: () => string | undefined;
}

/**
 * Resolves once `check()` holds (polled); rejects as soon as `fail()` returns a message, or
 * after `timeout` ms, with `describe()` in the message.
 */
export async function waitUntil(
  check: () => boolean,
  describe: () => string,
  { timeout = 60_000, fail }: WaitOptions = {},
): Promise<void> {
  const start = Date.now();
  while (!check()) {
    const wrong = fail?.();
    if (wrong) throw new Error(`${wrong}, waiting for ${describe()}`);
    if (Date.now() - start > timeout) throw new Error(`timed out after ${timeout} ms waiting for ${describe()}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

export function readAll(dir: string, ext: string): string {
  if (!fs.existsSync(dir)) return '';
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(ext))
      out.push(fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8'));
  }
  return out.join('\n');
}

export interface BuildOutput {
  dir: string;
  css: (sub?: string) => string;
  js: (sub?: string) => string;
  /** Run a built JS file in this process (fresh copy) and return what it put on `globalThis[key]`. */
  run: (file: string, key: string) => Promise<unknown>;
}

export async function build(
  dir: string,
  config: RsbuildConfig,
  pluginOptions?: Parameters<PluginFactory>[0],
  /** Plugins registered after this plugin. */
  after: RsbuildPlugin[] = [],
): Promise<BuildOutput> {
  const pluginVanillaExtract = await loadPlugin();
  const rsbuild = await createRsbuild({
    cwd: dir,
    config: {
      ...config,
      output: { minify: false, ...config.output },
      logLevel: 'error',
      plugins: [...(config.plugins ?? []), pluginVanillaExtract(pluginOptions), ...after],
    } as RsbuildConfig,
  });
  const result = await rsbuild.build();
  await result.close();
  return {
    dir,
    css: (sub = 'dist') => readAll(path.join(dir, sub), '.css'),
    js: (sub = 'dist') => readAll(path.join(dir, sub), '.js'),
    run: async (file, key) => {
      const g = globalThis as Record<string, unknown>;
      delete g[key];
      await import(/* webpackIgnore: true */ `${pathToFileURL(path.join(dir, file)).href}?t=${Date.now()}`);
      return g[key];
    },
  };
}
