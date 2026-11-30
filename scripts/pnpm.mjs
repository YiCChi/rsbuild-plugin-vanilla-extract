// Runs pnpm from a script (scripts/lint-package.mjs, scripts/check-compat.mjs,
// scripts/release.mjs, scripts/ensure-plugin-dist.mjs), on POSIX and on Windows.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WIN = process.platform === 'win32';

/**
 * How to start pnpm: the one running this script (`npm_execpath`), else the one on PATH.
 * pnpm 12 is a native executable (`pnpm` on POSIX, `pnpm.exe` on Windows, where
 * `npm_execpath` may name it without the extension); older ones are a JS file run by Node.
 * A `pnpm.cmd` shim (or pnpm from PATH on Windows) only runs through cmd.exe.
 */
export function pnpmCommand() {
  const exec = process.env.npm_execpath;
  if (exec && /\.[cm]?js$/i.test(exec) && fs.existsSync(exec)) return { file: process.execPath, args: [exec] };
  if (exec && /^pnpm(?:\.exe|\.cmd)?$/i.test(path.basename(exec))) {
    const native = WIN ? [exec, `${exec}.exe`].find((f) => /\.exe$/i.test(f) && fs.existsSync(f)) : exec;
    if (native && fs.existsSync(native)) return { file: native, args: [] };
    if (WIN && fs.existsSync(exec)) return { file: exec, args: [], shell: true };
  }
  return { file: 'pnpm', args: [], shell: WIN };
}

/** One argument for cmd.exe: quoted when it has anything but plain path characters. */
export const quote = (arg) => (/^[\w@.,/:\\=+-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`);

/** Run pnpm with `args` and `spawnSync` `options`, returning its result. */
export function spawnPnpm(args, options = {}) {
  const { file, args: prefix, shell = false } = pnpmCommand();
  const argv = [...prefix, ...args];
  // With a shell, Node joins the command and its arguments unquoted: quote them here.
  return shell
    ? spawnSync([file, ...argv].map(quote).join(' '), { ...options, shell: true })
    : spawnSync(file, argv, options);
}

/** Run pnpm with `args` in `cwd`; throws when pnpm fails. */
export function pnpm(args, cwd) {
  const r = spawnPnpm(args, { cwd, stdio: 'inherit' });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`pnpm ${args.join(' ')} failed with exit code ${r.status}`);
}
