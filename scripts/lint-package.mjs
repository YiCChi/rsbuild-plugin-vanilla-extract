// `pnpm lint:package`: packs the plugin as it would be published (into .pack/) and runs
// publint, strict, on the tarball. A script and not shell commands so that it runs on
// Windows too, where pnpm runs scripts with cmd.exe (no `rm -rf`, no glob expansion).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { pnpm } from './pnpm.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '.pack');

fs.rmSync(OUT, { recursive: true, force: true });
pnpm(['--filter', 'rsbuild-plugin-vanilla-extract', 'pack', '--pack-destination', OUT], ROOT);
const tarballs = fs.readdirSync(OUT).filter((f) => f.endsWith('.tgz'));
if (tarballs.length !== 1) throw new Error(`expected one tarball in ${OUT}, found ${tarballs.length}`);
pnpm(['exec', 'publint', 'run', '--strict', path.join(OUT, tarballs[0])], ROOT);
