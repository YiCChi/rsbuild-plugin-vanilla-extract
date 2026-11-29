// `pnpm lint:package`: packs the plugin as it would be published (into .pack/) and runs
// publint, strict, on the tarball. A script and not shell commands so that it runs on
// Windows too, where pnpm runs scripts with cmd.exe (no `rm -rf`, no glob expansion).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '.pack');

/** Runs pnpm: the one running this script (npm_execpath), else the one on PATH. */
function pnpm(args) {
  const exec = process.env.npm_execpath;
  const [command, argv, shell] =
    exec && /\.[cm]?js$/.test(exec)
      ? [process.execPath, [exec, ...args], false]
      : exec && /^pnpm(?:\.exe)?$/i.test(path.basename(exec))
        ? [exec, args, false]
        : // pnpm is pnpm.cmd on Windows, which only a shell runs.
          ['pnpm', args, process.platform === 'win32'];
  const r = spawnSync(command, argv, { cwd: ROOT, stdio: 'inherit', shell });
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status ?? 1);
}

fs.rmSync(OUT, { recursive: true, force: true });
pnpm(['--filter', 'rsbuild-plugin-vanilla-extract', 'pack', '--pack-destination', OUT]);
const tarballs = fs.readdirSync(OUT).filter((f) => f.endsWith('.tgz'));
if (tarballs.length !== 1) throw new Error(`expected one tarball in ${OUT}, found ${tarballs.length}`);
pnpm(['exec', 'publint', 'run', '--strict', path.join(OUT, tarballs[0])]);
