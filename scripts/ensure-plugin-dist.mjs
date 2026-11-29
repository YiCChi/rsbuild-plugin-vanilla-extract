// Builds the plugin when its dist/ is missing or older than its sources. The workspace
// packages load the plugin from dist/ (its package.json `exports`): the test suites
// run it, the website type-checks against dist/index.d.ts. Every script that needs it
// runs this first (each suite's `test`, the website's `typecheck`, the root `lint`
// before the parallel typecheck), so any of them works on a clean checkout, in any
// order, and never tests stale code. When dist/ is current it does nothing: one build
// per change, whichever script comes first.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../packages/rsbuild-plugin-vanilla-extract');
const INPUTS = ['src', 'package.json', 'rslib.config.ts', 'tsconfig.build.json'];

const files = (p) => {
  const abs = path.join(PKG, p);
  if (!fs.existsSync(abs)) return [];
  if (!fs.statSync(abs).isDirectory()) return [abs];
  return fs
    .readdirSync(abs, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name));
};
const newestInput = Math.max(...INPUTS.flatMap(files).map((f) => fs.statSync(f).mtimeMs));
const outputs = files('dist').filter((f) => f.endsWith('.js'));
const oldestOutput = outputs.length ? Math.min(...outputs.map((f) => fs.statSync(f).mtimeMs)) : 0;

const missing = ['dist/index.js', 'dist/index.d.ts'].some((f) => !fs.existsSync(path.join(PKG, f)));

if (missing || oldestOutput < newestInput) {
  console.log('[ensure-plugin-dist] dist/ is missing or older than src/: building rsbuild-plugin-vanilla-extract');
  const r = spawnSync('pnpm', ['--filter', 'rsbuild-plugin-vanilla-extract', 'run', 'build'], {
    cwd: path.join(PKG, '../..'),
    stdio: 'inherit',
    // pnpm is pnpm.cmd on Windows, which only a shell runs.
    shell: process.platform === 'win32',
  });
  process.exit(r.status ?? 1);
}
