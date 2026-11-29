// Builds the plugin when its dist/ is missing or older than its sources, so that the
// e2e and conformance suites never test stale code when run on their own
// (`pnpm --filter ... test`). Under the root `pnpm test`, which builds first, it finds
// dist/ current and does nothing.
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

if (!fs.existsSync(path.join(PKG, 'dist/index.js')) || oldestOutput < newestInput) {
  console.log('[ensure-plugin-dist] dist/ is missing or older than src/: building rsbuild-plugin-vanilla-extract');
  const r = spawnSync('pnpm', ['--filter', 'rsbuild-plugin-vanilla-extract', 'run', 'build'], {
    cwd: path.join(PKG, '../..'),
    stdio: 'inherit',
    // pnpm is pnpm.cmd on Windows, which only a shell runs.
    shell: process.platform === 'win32',
  });
  process.exit(r.status ?? 1);
}
