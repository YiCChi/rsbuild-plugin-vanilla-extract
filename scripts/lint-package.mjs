// `pnpm lint:package`: packs the plugin as it would be published (into .pack/) and runs
// publint, strict, on the tarball. A script and not shell commands so that it runs on
// Windows too, where pnpm runs scripts with cmd.exe (no `rm -rf`, no glob expansion).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '.pack');
const WIN = process.platform === 'win32';

/**
 * How to start pnpm: the one running this script (`npm_execpath`), else the one on PATH.
 * pnpm 12 is a native executable (`pnpm` on POSIX, `pnpm.exe` on Windows, where
 * `npm_execpath` may name it without the extension); older ones are a JS file run by Node.
 * A `pnpm.cmd` shim (or pnpm from PATH on Windows) only runs through cmd.exe.
 */
function pnpmCommand() {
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
const quote = (arg) => (/^[\w@.,/:\\=+-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`);

function pnpm(args) {
  const { file, args: prefix, shell = false } = pnpmCommand();
  const argv = [...prefix, ...args];
  // With a shell, Node joins the command and its arguments unquoted: quote them here.
  const r = shell
    ? spawnSync([file, ...argv].map(quote).join(' '), { cwd: ROOT, stdio: 'inherit', shell: true })
    : spawnSync(file, argv, { cwd: ROOT, stdio: 'inherit' });
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status ?? 1);
}

fs.rmSync(OUT, { recursive: true, force: true });
pnpm(['--filter', 'rsbuild-plugin-vanilla-extract', 'pack', '--pack-destination', OUT]);
const tarballs = fs.readdirSync(OUT).filter((f) => f.endsWith('.tgz'));
if (tarballs.length !== 1) throw new Error(`expected one tarball in ${OUT}, found ${tarballs.length}`);
pnpm(['exec', 'publint', 'run', '--strict', path.join(OUT, tarballs[0])]);
